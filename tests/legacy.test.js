import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { offlineBoard, readLegacy } from '../src/legacy.js';
import { simulateLegacy } from '../src/legacy-solver.js';
import { identityExpression } from '../src/telemetry.js';

test('lê os pontos totais e livres da conta e as casas do Legacy Board sem enviar comandos', () => {
  const game = {
    N: { legacy: { teto_de_pontos: 80 } },
    v: { legacy: { pontos_ganhos: 7, pontos_livres: 6, centro: { x: 4, y: 4 }, teto_de_forca: 0.15,
      casas: [{ i: 3, x: 3, y: 4, custo: 1, efeito: { dano: 0.012 }, acesa: true }] } },
    cmd: () => assert.fail('O simulador deve ser somente leitura')
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    document: { querySelectorAll: () => [frame] } };
  const identity = vm.runInNewContext(identityExpression, context);
  assert.deepEqual(JSON.parse(JSON.stringify(identity.legacy)), readLegacy(game));
  assert.equal(identity.legacy.points, 7);
  assert.equal(identity.legacy.free, 6);
  assert.equal(identity.legacy.tiles[0].active, true);
});

test('maximiza as prioridades na ordem e fornece uma sequência conectada dentro do orçamento', async () => {
  const priorities = [['dano'], ['xp'], ['sorte'], ['slot']];
  const plan = await simulateLegacy(offlineBoard, { priorities, points: 20 });
  assert.equal(plan.optimal, true);
  assert.equal(plan.spent, 20);
  assert.equal(plan.totals.dano, 0.15);
  assert.equal(plan.totals.xp, 0.1);
  assert.equal(plan.totals.sorte, 0.04);
  assert.equal(plan.totals.slot, 0.01);
  const reached = [offlineBoard.center];
  let cost = 0;
  for (const id of plan.order) {
    const tile = offlineBoard.tiles[id];
    assert.ok(!reached.includes(tile));
    assert.ok(reached.some(other => Math.max(Math.abs(tile.x - other.x), Math.abs(tile.y - other.y)) === 1));
    cost += tile.cost;
    reached.push(tile);
  }
  assert.equal(cost, plan.spent);
});

test('agrupa status, preserva casas existentes e respeita limites de pontos', async () => {
  const board = structuredClone(offlineBoard);
  board.tiles[0].active = true;
  const priorities = [['dano', 'vida'], ['xp', 'sorte']];
  const plan = await simulateLegacy(board, { priorities, points: 30, keep: true });
  assert.equal(plan.totals.moedas >= 0.01, true);
  assert.equal(plan.order.includes(0), false);
  assert.equal(plan.totals.dano, 0.15);
  assert.ok(Math.abs(plan.totals.vida - 0.132) < 1e-9);
  assert.equal(plan.order.reduce((cost, id) => cost + board.tiles[id].cost, 1), plan.spent);
  const empty = await simulateLegacy(board, { priorities, points: 0 });
  assert.deepEqual(empty.order, []);
  await assert.rejects(simulateLegacy(board, { priorities, points: 0, keep: true }));
  await assert.rejects(simulateLegacy(board, { priorities, points: 81 }));
  await assert.rejects(simulateLegacy(board, { priorities: [['xp'], ['xp']], points: 5 }));
});
