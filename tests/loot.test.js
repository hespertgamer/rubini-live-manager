import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { calculateLootOdds, calculateLootSources, lootExpression } from '../src/loot.js';

test('ordena regiões pela chance conjunta de raridade, herói e espaço', () => {
  const numbers = { hunts: [{}, {}], fases: { por_regiao: 10 }, equipamento: { espacos: [{}, {}] } };
  const motor = {
    chancesDeGrade: () => [[{ nome: 'comum' }, 3], [{ nome: 'raro' }, 1]],
    escolheItemDoCatalogo: (_n, _c, p) => ({ id: p.regiao === 1
      ? (p.dono === 'A' && p.espaco === 0 && p.raridade === 'comum' ? 'target' : 'other')
      : (p.raridade === 'raro' ? 'target' : 'other') })
  };
  const rows = calculateLootOdds(motor, numbers, {}, ['A', 'B'], 0, 'target', 10);
  assert.equal(rows[0].region, 2);
  assert.equal(rows[0].probability, 0.25);
  assert.equal(rows[0].unlocked, false);
  assert.equal(rows[1].probability, 0.1875);
});

test('busca catálogo somente na conta conectada', () => {
  const game = { config: { itens: { itens: [{ id: 'boots', nome: 'Boots', grade: 'comum', espaco: 'bota' }] } },
    v: { em_campo: ['A'] }, N: { hunts: [] } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game },
    MotorRubiniIdle: { chancesDeGrade() {}, escolheItemDoCatalogo() {} } } };
  const context = { URL, window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const search = nick => vm.runInNewContext(lootExpression(nick, { query: 'boots' }), context);
  assert.equal(search('Conta').items[0].id, 'boots');
  assert.equal(search('Outra').ok, false);
  game.config.itens.itens.push({ id: 'soulbastion', nome: 'Soulbastion', grade: 'dourado' });
  game.config.itens.grades = [{ id: 'dourado', nome_en: 'Legendary', cor: '#F6D27A' }, { id: 'comum', nome_en: 'Common' }];
  game.N.equipamento = { raridades: [{ nome: 'comum' }, { nome: 'dourado' }] };
  game.v.em_campo = [];
  const grades = nick => vm.runInNewContext(lootExpression(nick, { grades: true }), context);
  assert.deepEqual(Array.from(grades('Conta').grades, row => row.id), ['comum', 'dourado']);
  assert.equal(grades('Conta').grades[1].color, '#F6D27A');
  assert.equal(vm.runInNewContext(lootExpression('Conta', { query: 'Soulbastion' }), context).items[0].grade, 'Legendary');
  assert.equal(grades('Outra').ok, false);
});

test('explora grades e partes com imagens locais do jogo e rejeita filtros inválidos', async () => {
  const game = {
    config: { itens: { itens: [
      { id: 'helmet', nome: 'Helmet', grade: 'epico', espaco: 'capacete', peca: 'equip-helmet' },
      { id: 'other', nome: 'Other', grade: 'epico', espaco: 'capacete', peca: 'external' },
      { id: 'boots', nome: 'Boots', grade: 'epico', espaco: 'bota' }
    ] } },
    N: { equipamento: { espacos: [{ nome: 'capacete' }, { nome: 'bota' }], raridades: [{ nome: 'epico' }] } }
  };
  const fetched = [];
  const win = { RI: { jogo: game }, location: { href: 'https://rubini.live/jogo/jogo.html' },
    RI_ARTE: { equipamentos: { icones: {
      'equip-helmet': { src: '../assets/rubinot-cliente/equipamentos/helmet.png' },
      external: { src: 'https://example.com/helmet.png' }
    } } },
    fetch: async url => { fetched.push(url); return { ok: true, arrayBuffer: async () => Uint8Array.of(1, 2).buffer }; }
  };
  const context = { URL, Uint8Array, btoa: value => Buffer.from(value, 'binary').toString('base64'),
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [{ src: '/jogo/jogo.html', contentWindow: win }] } };
  const call = request => vm.runInNewContext(lootExpression('Conta', request), context);
  const metadata = call({ catalog: true });
  assert.equal(metadata.slots.length, 2);
  const result = await call({ catalog: true, grade: 'epico', slot: 'capacete' });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].image, 'data:image/png;base64,AQI=');
  assert.equal(result.items[1].image, null);
  assert.equal(fetched.length, 1);
  assert.equal(call({ catalog: true, grade: 'inventado', slot: 'capacete' }).ok, false);
});

test('separa bags, baús e eventos e considera a grade mínima do baú do boss', () => {
  const N = {
    hunts: [{}], fases: { por_regiao: 10 },
    equipamento: { espacos: [{}], raridades: [{ nome: 'comum' }, { nome: 'epico' }] },
    bag: { itens_min: 1, itens_max: 1 },
    bau_do_boss: { ligado: true, itens_min: 2, itens_max: 2, grade_minima: 'epico', recarga_horas: 4 },
    bau: { itens: 1 }, eventos: { tipos: [{ id: 'bau_perdido', itens: 1, peso: 1 }] }
  };
  const config = { itens: { itens: [{ id: 'epic', grade: 'epico' }] } };
  const motor = {
    chancesDeGrade: () => [[{ nome: 'comum' }, 0.9], [{ nome: 'epico' }, 0.1]],
    escolheItemDoCatalogo: (_n, _c, p) => p.raridade === 'epico' ? { id: 'epic' } : null
  };
  const sources = calculateLootSources(motor, N, config, ['Knight'], 0, 'epic', 10);
  const chance = id => sources.find(s => s.id === id).rows[0].probability;
  assert.ok(Math.abs(chance('bag') - 0.1) < 1e-10);
  assert.equal(chance('bossChest'), 1);
  assert.ok(Math.abs(chance('event') - 0.1) < 1e-10);
  assert.equal(sources.find(s => s.id === 'bossChest').rows[0].phase, 10);
});

test('modela Sanguine por fase e Grand Sanguine como transformação', () => {
  const N = {
    hunts: [{}, {}], fases: { por_regiao: 10 },
    equipamento: { espacos: [{}], raridades: [{ nome: 'sanguine' }, { nome: 'grand_sanguine' }] },
    bag: { itens_min: 1, itens_max: 1 }, sanguine: {
      regiao_minima: 2, chance_base: 0.1, sobe_depois_de: 2, garantido_em: 10
    }, tiers: { grand_sanguine: { tier_pedido: 10, pecas: 1 } }
  };
  const config = { itens: { itens: [
    { id: 's', nome: 'S', grade: 'sanguine', espaco: 'anel', vocacoes: ['Knight'], vira: 'g' },
    { id: 'g', nome: 'G', grade: 'grand_sanguine' }
  ] } };
  const motor = { chancesDeGrade: () => [[{ nome: 'sanguine' }, 1]], escolheItemDoCatalogo: () => null };
  const sources = calculateLootSources(motor, N, config, ['Knight'], 0, 's', 20);
  assert.deepEqual(sources.find(s => s.id === 'sanguine').rows.map(r => r.probability), [0, 0.1]);
  assert.ok(calculateLootSources(motor, N, config, ['Knight'], 0, 'g', 20)
    .find(s => s.id === 'transform').note.includes('Transforme S'));
});
