import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts.js';
import { FuryMonitor } from '../src/monitor.js';
import { offlineBoard, readLegacy } from '../src/legacy.js';
import { planRedistribution, legacyExpression } from '../src/legacy-apply.js';

function session(points = 5) {
  const game = {
    N: { legacy: { teto_de_pontos: 80 } }, e: { conta: { moedas: 3000 } },
    v: { legacy: { pontos_ganhos: points, pontos_livres: points - 4, centro: offlineBoard.center,
      teto_de_forca: 0.15, preco_de_apagar: 100, preco_de_refazer_tudo: 300,
      casas: offlineBoard.tiles.map(tile => ({ i: tile.id, x: tile.x, y: tile.y, custo: tile.cost,
        efeito: tile.effects, acesa: [3, 15, 35].includes(tile.id) })) } }
  };
  const commands = [];
  const board = game.v.legacy;
  game.cmd = ({ tipo, i }) => {
    commands.push(tipo);
    if (tipo === 'refazer_legacy') {
      board.casas.forEach(tile => { tile.acesa = false; });
      board.pontos_livres = points;
      game.e.conta.moedas -= board.preco_de_refazer_tudo;
      return { ok: true, eventos: [{ tipo: 'legacy_refeito', moedas: board.preco_de_refazer_tudo }] };
    }
    const tile = board.casas[i];
    const remove = tipo === 'apagar_casa';
    assert.notEqual(tile.acesa, !remove);
    tile.acesa = !remove;
    board.pontos_livres += remove ? tile.custo : -tile.custo;
    assert.ok(board.pontos_livres >= 0);
    const moedas = remove ? board.preco_de_apagar : 0;
    game.e.conta.moedas -= moedas;
    const result = { ok: true, eventos: [{ tipo: remove ? 'casa_apagada' : 'casa_acesa', i, moedas }] };
    return { pendente: true, quandoChegar: callback => callback(result) };
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    document: { querySelectorAll: () => [frame] } };
  return { game, context, commands };
}

test('troca gratuitamente para uma montagem idêntica ao destino e rejeita uma troca de origem', async () => {
  const { game, commands, context } = session();
  const legacy = game.v.legacy;
  const target = [3, 13, 35];
  legacy.montagens = [
    { n: 0, em_uso: true, pode: true, casas: [3, 15, 35] },
    { n: 1, em_uso: false, pode: true, casas: target },
    { n: 2, em_uso: false, pode: true, casas: [3, 15, 35] }
  ];
  const board = readLegacy(game);
  const plan = planRedistribution(board, target, 100, 300, 0);
  assert.equal(plan.switchBoard.cost, 0);
  const request = { board, target, price: 100, resetPrice: 300, ...plan.switchBoard };
  const run = () => vm.runInNewContext(legacyExpression('Conta', request), context);
  legacy.montagens[0].em_uso = false;
  legacy.montagens[2].em_uso = true;
  assert.equal((await run()).ok, false);
  assert.equal(commands.length, 0);
  legacy.montagens[0].em_uso = true;
  legacy.montagens[2].em_uso = false;
  game.e.conta.moedas = 0;
  game.cmd = ({ tipo, n }) => {
    commands.push(tipo);
    legacy.montagens.forEach(m => { m.em_uso = m.n === n; });
    legacy.casas.forEach(tile => { tile.acesa = target.includes(tile.i); });
    legacy.pontos_livres = legacy.pontos_ganhos - legacy.casas.reduce((sum, tile) =>
      sum + (tile.acesa ? tile.custo : 0), 0);
    return { ok: true, eventos: [{ tipo: 'montagem_em_uso', n }] };
  };
  const result = await run();
  assert.equal(result.ok, true);
  assert.equal(result.charged, 0);
  assert.equal(result.board.montage, 1);
  assert.deepEqual(commands, ['usar_montagem']);
});

test('acende uma ligação antes de remover o nó de dois pontos, cobrando por casa', () => {
  const { game } = session();
  const target = [3, 13, 35];
  const plan = planRedistribution(readLegacy(game), target, 100, 300, 1000);
  assert.equal(plan.reset.cost, 300);
  assert.equal(plan.nodes.cost, 100);
  assert.equal(plan.savings, 200);
  assert.deepEqual(plan.nodes.steps, [{ tipo: 'acender_casa', i: 13 }, { tipo: 'apagar_casa', i: 15 }]);
  const noFree = planRedistribution(readLegacy(session(4).game), target, 100, 300, 1000);
  assert.equal(noFree.nodes.cost, 200);
  assert.deepEqual(noFree.nodes.steps.map(step => step.i), [35, 15, 13, 35]);
});

test('não perde nós atrás de uma casa mantida e recusa um destino desconectado', () => {
  const board = structuredClone(offlineBoard);
  const initial = [1, 10, 3, 13, 27, 7, 35, 4, 22, 26, 46];
  board.tiles.forEach(tile => { tile.active = initial.includes(tile.id); });
  board.free = 0;
  board.points = 12;
  const target = [0, 7, 10, 5, 15, 17, 8, 20, 1];
  const plan = planRedistribution(board, target, 100, 1100, 1200);
  assert.equal(plan.nodes.removed, 8);
  assert.equal(plan.savings, 300);
  assert.throws(() => planRedistribution(board, [48], 100, 1100, 1200));
});

test('revalida o saldo, o preço, a conta e a configuração antes de qualquer comando', async () => {
  const { game, commands, context } = session();
  const board = readLegacy(game);
  const target = [3, 13, 35];
  const options = planRedistribution(board, target, 100, 300, 3000);
  const request = { board, target, price: 100, resetPrice: 300, ...options.nodes };
  const run = nickname => vm.runInNewContext(legacyExpression(nickname, request), context);
  assert.equal((await run('Outra')).ok, false);
  game.e.conta.moedas = 99;
  assert.equal((await run('Conta')).ok, false);
  game.e.conta.moedas = 1000;
  game.v.legacy.preco_de_apagar = 101;
  assert.equal((await run('Conta')).ok, false);
  game.v.legacy.preco_de_apagar = 100;
  game.v.legacy.pontos_livres++;
  assert.equal((await run('Conta')).ok, false);
  assert.equal(commands.length, 0);
});

test('com oito cobranças fracionárias conclui as ativações gratuitas sem ultrapassar o orçamento', async () => {
  const { game, context, commands } = session(42);
  const retained = [2, 3, 7, 8, 9, 10, 12, 13, 15, 18, 27, 31, 32, 35, 38, 39, 40, 46, 50, 59, 61, 70];
  const old = [...retained, 1, 4, 5, 6, 17, 19, 20, 22];
  const target = [...retained, 0, 11, 14, 16, 21, 23, 24, 25, 26];
  const legacy = game.v.legacy;
  const price = 6490.928477783132;
  legacy.preco_de_apagar = price;
  legacy.preco_de_refazer_tudo = old.length * price;
  legacy.casas.forEach(tile => { tile.acesa = old.includes(tile.i); });
  legacy.pontos_livres = 42 - legacy.casas.reduce((total, tile) => total + (tile.acesa ? tile.custo : 0), 0);
  game.e.conta.moedas = 1655109.7128770135;
  const board = readLegacy(game);
  const plan = planRedistribution(board, target, price, legacy.preco_de_refazer_tudo, game.e.conta.moedas);
  assert.equal(plan.nodes.removed, 8);
  assert.ok(Array(8).fill(price).reduce((a, b) => a + b) > plan.nodes.cost);
  const request = { board, target, price, resetPrice: plan.reset.cost, ...plan.nodes };
  const result = await vm.runInNewContext(legacyExpression('Conta', request), context);
  assert.equal(result.ok, true);
  assert.equal(result.charged, plan.nodes.cost);
  assert.equal(commands.filter(type => type === 'apagar_casa').length, 8);
  assert.equal(commands.filter(type => type === 'acender_casa').length, 9);
  assert.equal(legacy.pontos_livres, 0);
});

async function monitoredSession(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'legacy-test-'));
  const { game, commands, context } = session();
  const original = globalThis.WebSocket;
  t.after(async () => {
    globalThis.WebSocket = original;
    await rm(dir, { recursive: true, force: true });
  });
  globalThis.WebSocket = class {
    handlers = {};
    addEventListener(type, fn) {
      this.handlers[type] = fn;
      if (type === 'open') queueMicrotask(fn);
    }
    async send(text) {
      const expression = JSON.parse(text).params.expression;
      const value = await vm.runInNewContext(expression, context);
      this.handlers.message({ data: JSON.stringify({ id: 1, result: { result: { value } } }) });
    }
    close() {}
  };
  const store = await new AccountStore(dir).load();
  const { id } = await store.create('Conta');
  store.get(id).gameNickname = 'Conta';
  const monitor = new FuryMonitor(store);
  monitor.tick = async () => {};
  monitor.eventPages.set(id, 'fixture');
  const quote = target => monitor.quoteLegacy(id, monitor.rememberLegacy(id, readLegacy(game), target, false));
  return { game, commands, monitor, id, quote, dir };
}

test('aplica uma vez por confirmação e acumula apenas a economia por nós concluídos', async t => {
  const { game, commands, monitor, id, quote, dir } = await monitoredSession(t);
  const first = await quote([3, 13, 35]);
  assert.equal(commands.length, 0);
  await assert.rejects(monitor.applyLegacy(id, first.quote, 'nodes'), /Confirme o gasto/);
  await assert.rejects(monitor.applyLegacy(id, first.quote, 'nodes', undefined, first.nodes.cost + 1), /Confirme o gasto/);
  assert.equal(commands.length, 0);
  const result = await monitor.applyLegacy(id, first.quote, 'nodes', undefined, first.nodes.cost);
  assert.deepEqual(result, { spent: 100, saved: 200, total: 200 });
  await assert.rejects(monitor.applyLegacy(id, first.quote, 'nodes'));
  const second = await quote([3, 15, 35]);
  assert.equal((await monitor.applyLegacy(id, second.quote, 'nodes', undefined, second.nodes.cost)).total, 400);
  const third = await quote([3, 13, 35]);
  assert.equal((await monitor.applyLegacy(id, third.quote, 'reset', undefined, third.reset.cost)).total, 400);
  assert.equal(commands.filter(type => type === 'refazer_legacy').length, 1);
  const interrupted = await quote([3, 15, 35]);
  const originalCmd = game.cmd;
  game.cmd = command => command.tipo === 'apagar_casa' ? { ok: false, motivo: 'sem_moedas' } : originalCmd(command);
  const partial = await monitor.applyLegacy(id, interrupted.quote, 'nodes', undefined, interrupted.nodes.cost);
  assert.match(partial.interrupted, /1 alteração confirmada/);
  const restored = await new AccountStore(dir).load();
  assert.equal(restored.get(id).legacySavings, 400);
  game.cmd = originalCmd;
  const remaining = await monitor.quoteLegacy(id, partial.simulation);
  assert.equal(remaining.nodes.added, 0);
  assert.equal(remaining.nodes.removed, 1);
  assert.equal(remaining.savings, 200);
  await assert.rejects(monitor.applyLegacy(id, remaining.quote, 'reset'));
  assert.deepEqual(await monitor.applyLegacy(id, remaining.quote, 'nodes', undefined, remaining.nodes.cost),
    { spent: 100, saved: 200, total: 600 });

});

test('reconsulta montagens bloqueadas, persiste a compra e aplica na montagem escolhida', async t => {
  const { game, commands, monitor, id, dir } = await monitoredSession(t);
  const originalCmd = game.cmd;
  const legacy = game.v.legacy;
  const original = [3, 15, 35];
  const target = [3, 13, 35];
  legacy.montagens = [
    { n: 0, em_uso: true, pode: true, casas: original },
    { n: 1, em_uso: false, pode: false, casas: [] },
    { n: 2, em_uso: false, pode: false, casas: target }
  ];
  const simulation = monitor.rememberLegacy(id, readLegacy(game), target, false);
  const locked = await monitor.quoteLegacy(id, simulation);
  assert.deepEqual(locked.destinations.map(m => m.number), [0]);
  await assert.rejects(monitor.applyLegacy(id, locked.quote, 'nodes', 1), /indisponível/);
  legacy.montagens[1].pode = legacy.montagens[2].pode = true;
  const purchased = await monitor.quoteLegacy(id, simulation);
  assert.deepEqual(purchased.destinations.map(m => m.number), [0, 1, 2]);
  assert.equal(purchased.destinations[1].nodes.cost, 0);
  assert.equal(purchased.destinations[2].switchBoard.cost, 0);
  const savedAccount = await new AccountStore(dir).load();
  assert.deepEqual(savedAccount.get(id).legacyMontages, [0, 1, 2]);
  monitor.store = savedAccount;
  for (const montage of legacy.montagens) {
    Object.defineProperty(montage, 'pode', { get: () => assert.fail('Compra já confirmada') });
  }
  game.cmd = command => {
    if (command.tipo !== 'usar_montagem') return originalCmd(command);
    commands.push(command.tipo);
    const destination = legacy.montagens[command.n];
    legacy.montagens.forEach(m => { m.em_uso = m === destination; });
    legacy.casas.forEach(tile => { tile.acesa = destination.casas.includes(tile.i); });
    legacy.preco_de_refazer_tudo = legacy.preco_de_apagar * destination.casas.length;
    legacy.pontos_livres = legacy.pontos_ganhos - legacy.casas.reduce((sum, tile) =>
      sum + (tile.acesa ? tile.custo : 0), 0);
    return { ok: true, eventos: [{ tipo: 'montagem_em_uso', n: command.n }] };
  };
  const cached = await monitor.quoteLegacy(id, simulation);
  const before = commands.length;
  legacy.montagens[1].casas = [3];
  await assert.rejects(monitor.applyLegacy(id, cached.quote, 'nodes', 1), /montagem/);
  assert.equal(commands.length, before);
  legacy.montagens[1].casas = [];
  const fresh = await monitor.quoteLegacy(id, monitor.rememberLegacy(id, readLegacy(game, [0, 1, 2]), target, false));
  const applied = await monitor.applyLegacy(id, fresh.quote, 'nodes', 1);
  assert.equal(applied.montage, 2);
  assert.equal(applied.spent, 0);
  assert.deepEqual(commands.slice(before), ['usar_montagem', 'acender_casa', 'acender_casa', 'acender_casa']);
  assert.deepEqual(legacy.casas.filter(tile => tile.acesa).map(tile => tile.i), target);
  assert.deepEqual(legacy.montagens[0].casas, original);
  legacy.montagens[1].casas = target;
  legacy.preco_de_refazer_tudo = 300;
  legacy.montagens[2].casas = [3];
  const reset = await monitor.quoteLegacy(id, monitor.rememberLegacy(id, readLegacy(game, [0, 1, 2]), target, false));
  assert.equal(reset.destinations.find(m => m.number === 2).reset.cost, 100);
  const result = await monitor.applyLegacy(id, reset.quote, 'reset', 2, 100);
  assert.equal(result.spent, 100);
  assert.equal(result.montage, 3);
  assert.deepEqual(legacy.casas.filter(tile => tile.acesa).map(tile => tile.i), target);
});
