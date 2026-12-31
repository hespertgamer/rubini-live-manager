import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { compareEquippedForge, forgeComparisonExpression } from '../src/forge-comparison.js';

function fixture() {
  const game = { N: { equipamento: { espacos: [{ nome: 'arma' }] }, tiers: { maximo_por_grade: { epico: 10 } } },
    config: { itens: { itens: [
      { id: 'falcon-rod', nome: 'Falcon Rod', espaco: 'arma', grade: 'epico', vocacoes: ['Druid'] },
      { id: 'old', nome: 'Arma equipada', espaco: 'arma', grade: 'epico' }
    ] } }, v: { em_campo: ['Druid', 'Knight'] },
    e: { herois: { Druid: { usada: true, equip: [{ base: 'old', forca: 10.3, tier: 2 }] },
      Knight: { usada: true, equip: [] } } } };
  const sheet = item => ({ ficha: () => ({
    dano_por_s: [Math.round(item.forca * 100000 * (1 + (item.status?.[0]?.bonus || 0))), 'numero'],
    resistencia: [0.55, 'parte']
  }) });
  const motor = { forcaDoTier: (_n, tier) => 1 + 0.06 * tier,
    medidorDePower: (_n, state) => ({
      deAgora: hero => sheet(state.herois[hero].equip[0])
    }) };
  return { game, motor };
}

test('compara automaticamente com a arma equipada na classe compatível', () => {
  const { game, motor } = fixture(), original = structuredClone(game);
  const result = compareEquippedForge(game, motor, { itemId: 'falcon-rod', power: 5820, current: 0, target: 10 });
  assert.equal(result.ok, true);
  assert.equal(result.comparisons.length, 1);
  const comparison = result.comparisons[0];
  assert.equal(comparison.hero, 'Druid');
  assert.equal(comparison.equipped.name, 'Arma equipada');
  assert.equal(comparison.changes[0].before, 1030000);
  assert.ok(Math.abs(comparison.changes[0].after - 931200) < 1e-6);
  assert.deepEqual(comparison.changes[1], { status: 'resistencia', unit: 'parte', before: 0.55, after: 0.55 });
  assert.deepEqual(game, original);
});

test('mantém os dois valores de dano iguais e distingue uma ficha sem dano válido', () => {
  const { game, motor } = fixture();
  const request = { itemId: 'falcon-rod', power: 10300, current: 0, target: 0 };
  const compare = () => compareEquippedForge(game, motor, request).comparisons[0].changes;
  assert.deepEqual(compare()[0], { status: 'dano_por_s', unit: 'numero', before: 1030000, after: 1030000 });
  game.e.herois.Druid.equip[0].forca = NaN;
  assert.equal(compare().some(change => change.status === 'dano_por_s'), false);
});

test('o poder informado muda o dano projetado sem mudar a ficha equipada', () => {
  const { game, motor } = fixture();
  const compare = power => compareEquippedForge(game, motor, {
    itemId: 'falcon-rod', power, current: 0, target: 10
  }).comparisons[0].changes[0];
  const stronger = compare(5820);
  const weaker = compare(3200);
  assert.equal(stronger.before, weaker.before);
  assert.equal(stronger.after, 931200);
  assert.equal(weaker.after, 512000);
});

test('ignora os modificadores das duas peças mesmo ao simular o mesmo modelo', () => {
  const { game, motor } = fixture();
  const equipped = game.e.herois.Druid.equip[0];
  equipped.base = 'falcon-rod';
  equipped.raridade = 'epico';
  equipped.status = [{ stat: 'dano', bonus: 0.2 }];
  const result = compareEquippedForge(game, motor, { itemId: 'falcon-rod', power: 5820, current: 0, target: 10 });
  const damage = result.comparisons[0].changes[0];
  assert.equal(damage.before, 1030000);
  assert.equal(damage.after, 931200);
  assert.equal(equipped.status[0].bonus, 0.2);
});

test('rejeita tiers inválidos e verifica a sessão antes da leitura', () => {
  const { game, motor } = fixture();
  const request = { itemId: 'falcon-rod', power: 5820, current: 0, target: 10 };
  assert.equal(compareEquippedForge(game, motor, { ...request, target: 11 }).ok, false);
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game }, MotorRubiniIdle: motor } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    document: { querySelectorAll: () => [frame] } };
  assert.equal(vm.runInNewContext(forgeComparisonExpression('Outra', request), context).ok, false);
  assert.equal(vm.runInNewContext(forgeComparisonExpression('Conta', request), context).ok, true);
});
