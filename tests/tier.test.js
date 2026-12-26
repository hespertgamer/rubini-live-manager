import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { tierExpression, tierAttemptKey, validTierSelections } from '../src/tier.js';
import { bagExpression } from '../src/bags.js';

function fixture() {
  const item = { id: 10, tier: 2, pode_subir_tier: true, proximo_tier: { tier: 3 },
    custo_do_tier: { po: 5, moedas: 20 }, chance_do_tier: 0.5 };
  const commands = [];
  const game = { N: { equipamento: { espacos: [{ nome: 'capacete' }] } },
    e: { herois: { Knight: { equip: [{ id: 10 }] } } },
    v: { herois: { Knight: { equip: [{ item }] } }, bolsa: [{ id: 20 }, { id: 21 }],
      bags: { fila: [] } },
    cmd(command) { commands.push(command); return { ok: true, eventos: [{ tipo: 'tier_falhou', id: 10 }] }; } };
  const motor = { gastosDoTier: () => [{ id: 20, marcado: true }, { id: 21, marcado: false }],
    trocasRecomendadas: () => ({ trocas: [] }) };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game,
    item: { tiraOLote() {}, recomenda() {} }, ouvintesDeComando: [] }, MotorRubiniIdle: motor },
    contentDocument: { querySelector: () => null } };
  const context = { URL, Date, setTimeout, clearTimeout,
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  return { game, item, commands, context };
}

test('valida seleções únicas e identifica cada tentativa', () => {
  assert.equal(validTierSelections([{ hero: 'Knight', slot: 0 }]), true);
  assert.equal(validTierSelections([{ hero: 'Knight', slot: 0 }, { hero: 'Knight', slot: 0 }]), false);
  assert.equal(validTierSelections([{ hero: 'Knight', slot: -1 }]), false);
  assert.notEqual(tierAttemptKey({ hero: 'Knight', slot: 0, id: 10, tier: 2, gasta: 21 }),
    tierAttemptKey({ hero: 'Knight', slot: 0, id: 10, tier: 2, gasta: 22 }));
});

test('forja usa apenas espaço selecionado e cópia não marcada', async () => {
  const f = fixture(), selections = [{ hero: 'Knight', slot: 0 }];
  const inspection = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(inspection.candidates.length, 1);
  const candidate = inspection.candidates[0];
  assert.equal(candidate.gasta, 21);
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Outra', selections, candidate), f.context)).ok, false);
  f.item.tier = 3;
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context)).ok, false);
  f.item.tier = 2;
  const result = await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context);
  assert.equal(result.outcome, 'tier_falhou');
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].tipo, 'subir_tier');
  assert.equal(f.commands[0].gasta, 21);
});

test('inventário reserva cópias de tier antes de vender ou desmontar', async () => {
  const f = fixture();
  const result = await vm.runInNewContext(bagExpression('inspect', [{ hero: 'Knight', slot: 0 }]), f.context);
  assert.equal(result.eligible, 0);
});

test('explica ausência de cópia e não registra envio quando a peça muda', async () => {
  const f = fixture(), selections = [{ hero: 'Knight', slot: 0 }];
  const inspect = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(inspect.diagnostics[0].reason, 'Cópia disponível');
  f.item.pode_subir_tier = false;
  const blocked = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(blocked.diagnostics[0].reason, 'Jogo não habilitou o próximo tier');
  const attempt = await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, inspect.candidates[0]), f.context);
  assert.equal(attempt.submitted, false);
  assert.equal(f.commands.length, 0);
});
