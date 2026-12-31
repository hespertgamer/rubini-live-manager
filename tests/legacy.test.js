import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { offlineBoard, readLegacy, legacyLayout } from '../src/legacy.js';
import { simulateLegacy, planFreeLegacy } from '../src/legacy-solver.js';
import { identityExpression } from '../src/telemetry.js';
import { legacyPreset } from '../src/legacy-presets.js';

test('pontos livres seguem as prioridades de cada montagem sem remover casas', () => {
  const board = { ...offlineBoard, points: 2, free: 1, montage: 2,
    tiles: offlineBoard.tiles.map(tile => ({ ...tile, active: tile.id === 3 })),
    savedBoards: [{ number: 0, tiles: [3] }, { number: 1, tiles: [3] }] };
  const plans = planFreeLegacy(board, { legacyPresets: {
    xp: [['xp'], []], gold: [['moedas'], [], [], []], boss: [['vida'], [], []]
  } });
  assert.deepEqual(plans.map(plan => [plan.number, plan.points, plan.target]), [
    [2, 1, [3, 5]], [0, 1, [3, 2]], [1, 1, [3, 0]]
  ]);
  assert.equal(board.tiles.filter(tile => tile.active).length, 1);
});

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

test('distribuições prontas preservam os bônus pedidos e deixam os extras opcionais', async () => {
  const board = structuredClone(offlineBoard);
  board.tiles[0].active = true;
  for (const [preset, spent] of Object.entries({ xp: 48, gold: 44, boss: 48 })) {
    for (const fill of [false, true]) {
      const result = await simulateLegacy(board, { preset, fill, points: 62, keep: true });
      assert.equal(result.spent, fill ? 62 : spent);
      for (const stat of result.priorities[0]) assert.equal(result.totals[stat], result.maxima[stat]);
      assert.equal(result.totals.moedas ?? 0, preset === 'gold' && fill ? 0.11 : 0);
      if (preset === 'gold' && !fill) assert.equal(result.totals.bau, 0.01);
    }
  }
  const small = await simulateLegacy(board, { preset: 'boss', fill: true, points: 15 });
  assert.ok(small.spent <= 15);
  assert.equal(small.totals.moedas, undefined);
});

test('simula alterações da sugestão sem modificar os padrões', async () => {
  const groups = legacyPreset('xp');
  groups[0] = ['xp', 'vida'];
  const result = await simulateLegacy(offlineBoard, { preset: 'xp', groups, points: 20 });
  assert.deepEqual(result.priorities, [['xp', 'vida']]);
  assert.equal(result.totals.vida, result.maxima.vida);
  assert.ok(legacyPreset('xp')[0].includes('dano'));
  await assert.rejects(simulateLegacy(offlineBoard, { preset: 'xp', groups: [['xp'], ['xp']], points: 20 }));
});

test('considera todos os atributos editados nas prioridades do preset', async () => {
  const groups = [['xp'], ['valioso_degrau', 'sorteio_barato', 'bag_dupla']];
  const result = await simulateLegacy(offlineBoard, { preset: 'xp', groups, fill: true, points: 62 });
  for (const stat of groups.flat()) assert.equal(result.totals[stat], result.maxima[stat], stat);
});

test('recalcula o mapa manual e recusa casas desconectadas ou fora do orçamento', () => {
  const board = { ...offlineBoard, points: 2 };
  const result = legacyLayout(board, [2, 3]);
  assert.equal(result.spent, 2);
  assert.equal(result.totals.xp, 0.01);
  assert.equal(result.totals.dano, 0.012);
  assert.throws(() => legacyLayout(board, [48]));
  assert.throws(() => legacyLayout(board, [2, 3, 4]));
  assert.throws(() => legacyLayout(board, [2, 2]));
});
