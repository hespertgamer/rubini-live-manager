import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createBestiaryProgress, applyBestiaryEvents, planBestiary, restoreBestiaryProgress } from '../src/bestiary.js';
import { bestiaryExpression } from '../src/bestiary-bridge.js';
import { BestiaryMonitor } from '../src/bestiary-monitor.js';

function snapshot(overrides = {}) {
  return { perEpisode: 10, current: 1, maximum: 10, auto: false,
    phaseSpecies: { 1: ['slime'], 2: ['wolf'], 3: ['slime', 'wolf'] },
    bestiary: [{ regiao: 1, aberta: true, monstros: [
      { id: 'slime', proxima_marca: 100, falta: 30 },
      { id: 'wolf', proxima_marca: 100, falta: 10 }
    ] }], ...overrides };
}

test('conclui todas as espécies da fase escolhida antes de comparar as fases restantes', () => {
  const progress = createBestiaryProgress(1);
  const view = snapshot({ current: 1, phaseSpecies: {
    1: ['slime'], 6: ['slime', 'wolf', 'bat'], 8: ['bat', 'rat'], 10: ['slime', 'wolf']
  } });
  const monsters = view.bestiary[0].monstros;
  monsters.push({ id: 'bat', proxima_marca: 100, falta: 10 }, { id: 'rat', proxima_marca: 100, falta: 5 });
  const plan = planBestiary(progress, view);
  assert.equal(plan.phase, 6);
  assert.deepEqual(plan.decision.candidates.map(row => row.phase), [6, 8, 1]);
  view.current = 6;
  monsters[0].proxima_marca = null;
  monsters[1].proxima_marca = null;
  const restored = restoreBestiaryProgress(JSON.parse(JSON.stringify(progress)));
  assert.equal(planBestiary(restored, view).phase, 6);
  monsters[2].proxima_marca = null;
  assert.equal(planBestiary(restored, view).phase, 8);
  monsters[3].proxima_marca = null;
  assert.equal(planBestiary(restored, view).boss, true);
});

test('respeita o episódio, o limite desbloqueado e a reserva do boss', () => {
  const progress = createBestiaryProgress(2);
  const view = snapshot({ current: 12, maximum: 14, phaseSpecies: {
    3: ['slime', 'wolf'], 15: ['slime', 'wolf'], 20: ['wolf']
  } });
  view.bestiary[0].regiao = 2;
  assert.equal(planBestiary(progress, { ...view, phaseSpecies: {} }).action, 'wait');
  assert.equal(planBestiary(progress, view).phase, 14);
  view.maximum = 15;
  assert.equal(planBestiary(progress, view).phase, 15);
  view.maximum = 20;
  view.phaseSpecies = { 20: ['wolf'] };
  assert.equal(planBestiary(progress, view).action, 'wait');
});

test('recupera abates e duração de contas antigas sem voltar a explorar fases', () => {
  const progress = restoreBestiaryProgress({ episode: 1, samples: {
    1: [{ kills: { slime: 4 }, seconds: 10 }, { kills: { slime: 2 }, seconds: 20 }]
  } });
  assert.deepEqual(progress.stats[1], { kills: { slime: 6 }, seconds: 30 });
  assert.equal(planBestiary(progress, snapshot()).phase, 3);
});

test('boss só é liberado com todos os monstros completos e próximo episódio após vitória', () => {
  const p = createBestiaryProgress(1);
  const complete = snapshot({ bestiary: [{ regiao: 1, aberta: true,
    monstros: [{ id: 'slime', proxima_marca: null, falta: 0 }] }] });
  assert.equal(planBestiary(p, complete).phase, 10);
  assert.equal(planBestiary(p, { ...complete, maximum: 9 }).phase, 9);
  applyBestiaryEvents(p, [{ type: 'win', phase: 10, at: 1000 }], 10);
  assert.equal(p.bossWon, false);
  p.bossAuthorized = true;
  applyBestiaryEvents(p, [{ type: 'win', phase: 10, at: 2000 }], 10);
  assert.equal(planBestiary(p, { ...complete, maximum: 11 }).episode, 2);
  assert.equal(planBestiary(p, snapshot()).boss, undefined);
  assert.equal(planBestiary(p, snapshot({ bestiary: [{ regiao: 1, aberta: true,
    monstros: [{ id: 'x' }] }] })).action, 'wait');
});

test('ponte observa eventos, bloqueia avanço e recusa boss incompleto', async () => {
  const listeners = [], commands = [];
  const game = { e: { fase: { atual: 1, maxima: 10, auto: true } }, N: { fases: { por_regiao: 10 } },
    v: { fase: {}, bestiary: { regioes: snapshot().bestiary } },
    cmd(command) {
      commands.push(command);
      if (command.tipo === 'avancar_sozinho') this.e.fase.auto = command.ligado;
      return { ok: true };
    } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date, Math, setTimeout: () => 1, clearTimeout() {},
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const run = (action, request) => vm.runInNewContext(bestiaryExpression(action, request), context);
  game.v.bestiary.regioes[0].monstros[0].fases = [2, 5];
  game.v.bestiary.regioes[0].monstros[1].fases = [5, 7];
  const initial = await run('read');
  assert.equal(initial.auto, true);
  assert.equal(planBestiary(createBestiaryProgress(1), initial).phase, 5);
  assert.deepEqual(commands, []);
  game.N.fora_do_simulador_v4 = { janela_de_monstros: { grande_a_partir: 6, grande: 3, pequena: 2 } };
  game.v.bestiary.regioes[0].monstros = ['a', 'b', 'c', 'd'].map(id => ({ id, proxima_marca: 10, falta: 5 }));
  const map = (await run('read')).phaseSpecies;
  assert.equal(map[4].join(','), 'a,b');
  assert.equal(map[5].join(','), 'b,c');
  assert.equal(map[7].join(','), 'b,c');
  assert.equal(map[8].join(','), 'c,d');
  game.v.bestiary.regioes[0].monstros[2].proxima_marca = null;
  const updated = await run('read');
  const decision = planBestiary(createBestiaryProgress(1), updated).decision;
  assert.deepEqual(decision.candidates.find(row => row.phase === 8).monsters, ['d']);
  game.N.frenesi = { maximo: 100 };
  game.e.frenesi = 0;
  game.v.time = {};
  frame.contentWindow.MotorRubiniIdle = { ritmoDaFase: (_n, _team, phase) => ({ xp: phase * 10 }) };
  const training = await run('training', { episode: 2 });
  assert.equal(training.rates[9], 90);
  assert.equal(training.rates[10], undefined);
  assert.deepEqual(commands, []);
  assert.equal((await run('control')).ok, true);
  assert.equal(commands[0].tipo, 'avancar_sozinho');
  assert.equal((await run('control', { phase: 10, episode: 1 })).ok, false);
  game.e.fase.quedas_seguidas = 2;
  for (const fn of listeners) fn({ tipo: 'caiu', fase: 1 }, false, game);
  const view = await run('read');
  assert.equal(view.deaths, 2);
  assert.equal(view.events[0].type, 'death');
  for (const fn of listeners) fn({ tipo: 'monstro_morreu', especie: 'slime', monstro: 'comum' }, false, game);
  assert.equal((await run('read')).events[0].species, 'slime');
  await run('stop');
  assert.equal(listeners.length, 0);
});

test('monitor espera bloqueio do avanço antes de selecionar uma fase', async () => {
  const account = { bestiaryEnabled: true };
  const store = { get: () => account, save: async () => {} };
  const calls = [];
  const monitor = new BestiaryMonitor(store, async (_page, expression) => {
    calls.push(expression);
    if (expression.endsWith('("read",{})')) return snapshot({ ok: true, auto: true, session: 'a', events: [] });
    return { ok: true };
  });
  const state = {};
  await monitor.tick('a', 'page', account, state);
  assert.equal(calls.length, 2);
  assert.match(state.bestiary.status, /bloqueado/);
});

test('retoma a troca de 12-1 para 12-3 após uma falha transitória sem reativar a hunt', async () => {
  const account = { huntMode: 'bestiary', bestiaryProgress: createBestiaryProgress(12) };
  account.bestiaryProgress.targetPhase = 111;
  const store = { get: () => account, save: async () => {} };
  let completed = false, fail = true;
  const moves = [];
  const monitor = new BestiaryMonitor(store, async (_page, expression) => {
    if (expression.endsWith('("read",{})')) return snapshot({
      ok: true, session: 'a', current: 111, maximum: 120,
      phaseSpecies: { 111: ['a', 'b'], 113: ['c'] },
      bestiary: [{ regiao: 12, aberta: true, monstros: [
        { id: 'a', proxima_marca: completed ? null : 10, falta: completed ? 0 : 2 },
        { id: 'b', proxima_marca: completed ? null : 10, falta: completed ? 0 : 2 },
        { id: 'c', proxima_marca: 10, falta: 2 }
      ] }]
    });
    if (expression.includes('"phase":113')) {
      moves.push(113);
      if (fail) { fail = false; throw new Error('Conexão temporariamente indisponível'); }
    }
    return { ok: true };
  });
  const state = {};
  await monitor.tick('a', 'page', account, state);
  completed = true;
  await monitor.tick('a', 'page', account, state);
  assert.equal(state.bestiary.halted, false);
  monitor.work.get('a').retryAt = 0;
  await monitor.tick('a', 'page', account, state);
  assert.deepEqual(moves, [113, 113]);
  assert.match(state.bestiary.status, /Fase 3/);
});

test('só contabiliza passagens completas durante o combate normal', () => {
  const p = createBestiaryProgress(1);
  applyBestiaryEvents(p, [
    { type: 'start', phase: 3, at: 0, partial: true }, { type: 'win', phase: 3, at: 1000 },
    { type: 'kill', phase: 3, species: 'wolf' }, { type: 'win', phase: 3, at: 3000 },
    { type: 'win', phase: 3, at: 5000 }
  ], 10);
  assert.deepEqual(p.stats[3], { kills: { wolf: 1 }, seconds: 4 });
});

test('duas mortes na mesma fase priorizam o clear com mais abates úteis por segundo', () => {
  const p = createBestiaryProgress(1);
  p.cleared = [1, 2];
  p.stats[1] = { kills: { slime: 4 }, seconds: 10 };
  p.stats[2] = { kills: { wolf: 3 }, seconds: 2 };
  const view = snapshot({ current: 3 });
  applyBestiaryEvents(p, [
    { type: 'death', phase: 2 }, { type: 'switch', phase: 3 }, { type: 'death', phase: 3 }
  ], 10);
  assert.equal(planBestiary(p, view).phase, 3);
  applyBestiaryEvents(p, [{ type: 'win', phase: 3, at: 1000 }, { type: 'death', phase: 3 }], 10);
  assert.equal(planBestiary(p, view).phase, 3);
  applyBestiaryEvents(p, [{ type: 'death', phase: 3 }], 10);
  assert.equal(planBestiary(p, view).phase, 2);
  view.current = 2;
  view.deaths = 0;
  assert.equal(planBestiary(p, view).phase, 2);
});

test('um clear parcial conta para escolher a fase sem entrar na média', () => {
  const p = createBestiaryProgress(1);
  applyBestiaryEvents(p, [
    { type: 'start', phase: 1, partial: true, at: 0 }, { type: 'win', phase: 1, at: 1000 }
  ], 10);
  assert.deepEqual(p.stats, {});
  assert.equal(planBestiary(p, snapshot({ current: 2, deaths: 2 })).phase, 1);
});

test('compara XP/min sem clears e retoma o episódio após duas horas, mesmo após reiniciar', async () => {
  const account = { bestiaryEnabled: true };
  const store = { get: () => account, save: async () => {} };
  const view = snapshot({ ok: true, current: 4, maximum: 4, perEpisode: 3, deaths: 2,
    phaseSpecies: { 4: ['b'] },
    bestiary: [{ regiao: 1, aberta: true, monstros: [{ id: 'a', proxima_marca: null }] },
      { regiao: 2, aberta: true, monstros: [{ id: 'b', proxima_marca: 10, falta: 5 }] }] });
  const visits = [];
  const evaluate = async (_page, expression) => {
    if (expression.endsWith('("read",{})')) return { ...view };
    if (expression.includes('("training",')) return { ok: true, rates: { 1: 50, 2: 90, 3: 60 } };
    const request = JSON.parse(expression.match(/\("control",(.*)\)$/)[1]);
    assert.equal(request.episode, Math.ceil(request.phase / 3));
    if (request.trackOnly) return { ok: true };
    visits.push(request.phase);
    view.current = request.phase;
    view.deaths = 0;
    return { ok: true };
  };
  let monitor = new BestiaryMonitor(store, evaluate);
  const tick = () => monitor.tick('a', 'page', account, {});
  await tick();
  monitor = new BestiaryMonitor(store, evaluate);
  for (let i = 0; i < 4; i++) await tick();
  assert.deepEqual(visits, [2]);
  const saved = account.bestiaryProgress;
  assert.equal(saved.episode, 2);
  assert.deepEqual(saved.leveling.rates, { 1: 50, 2: 90, 3: 60 });
  const deadline = saved.leveling.retryAt;
  assert.ok(deadline > Date.now() + 7190000);
  assert.equal(planBestiary(saved, view, deadline - 1).phase, 2);
  assert.equal(planBestiary(saved, view, deadline).phase, 4);
  saved.leveling.retryAt = Date.now() - 1;
  monitor = new BestiaryMonitor(store, evaluate);
  await tick();
  await tick();
  assert.deepEqual(visits, [2, 4]);
  assert.equal(account.bestiaryProgress.leveling, undefined);
});

test('reconcilia o episódio atual com o progresso salvo sem trocar a fase', async () => {
  const account = { bestiaryEnabled: true, bestiaryProgress: createBestiaryProgress(1) };
  const store = { get: () => account, save: async () => {} };
  const calls = [];
  const monitor = new BestiaryMonitor(store, async (_page, expression) => {
    calls.push(expression);
    if (expression.endsWith('("read",{})')) return snapshot({ ok: true, current: 14, maximum: 19,
      session: 's', events: [], phaseSpecies: { 11: ['slime'], 14: ['wolf'] },
      bestiary: [{ regiao: 2, aberta: true, monstros: [
        { id: 'slime', proxima_marca: 10, falta: 3 }, { id: 'wolf', proxima_marca: 10, falta: 2 }
      ] }] });
    return { ok: true };
  });
  await monitor.tick('a', 'page', account, {});
  assert.equal(account.bestiaryProgress.episode, 2);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /"phase":14/);
  assert.match(calls[1], /"trackOnly":true/);
});
