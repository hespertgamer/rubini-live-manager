import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createBestiaryProgress, applyBestiaryEvents, planBestiary, bestiaryReport, phaseEfficiency, SAMPLE_RUNS, validSampleRuns } from '../src/bestiary.js';
import { bestiaryExpression } from '../src/bestiary-bridge.js';
import { BestiaryMonitor } from '../src/bestiary-monitor.js';
import { planEpisodeRoute } from '../src/bestiary-route.js';

function snapshot(overrides = {}) {
  return { perEpisode: 10, current: 1, maximum: 10, auto: false,
    bestiary: [{ regiao: 1, aberta: true, monstros: [
      { id: 'slime', proxima_marca: 100, falta: 30 },
      { id: 'wolf', proxima_marca: 100, falta: 10 }
    ] }], ...overrides };
}

test('planeja o episódio inteiro e começa pela espécie restrita à fase 69', () => {
  const p = createBestiaryProgress(7);
  for (let phase = 61; phase <= 69; phase++) p.samples[phase] = [{ kills: {}, seconds: 60 }];
  p.samples[68] = [{ kills: { gravedigger: 20 }, seconds: 47.56 }];
  p.samples[69] = [{ kills: { gravedigger: 17.5, 'grim-reaper': 18 }, seconds: 51.52 }];
  const view = snapshot({ current: 68, maximum: 70, bestiary: [{ regiao: 7, aberta: true, monstros: [
    { id: 'gravedigger', proxima_marca: 1329, falta: 528 },
    { id: 'grim-reaper', proxima_marca: 1329, falta: 4 }
  ] }] });
  const plan = planBestiary(p, view, 1);
  assert.equal(plan.phase, 69);
  assert.ok(plan.decision.route.some(r => r.phase === 69));
  assert.ok(plan.decision.estimatedSeconds >= plan.decision.lowerBoundSeconds);
});

test('usa a meta final e identifica espécies sem amostras', () => {
  const p = createBestiaryProgress(1);
  for (let phase = 1; phase < 10; phase++) p.samples[phase] = [{ kills: { slime: 10 }, seconds: 5 }];
  const view = snapshot();
  view.bestiary[0].monstros[0].falta_total = 1000;
  const plan = planBestiary(p, view, 1);
  assert.equal(plan.explore, true);
  assert.deepEqual(plan.decision.unknown, ['wolf']);
  const route = planEpisodeRoute([{ phase: 1, seconds: 5, monsters: [{ id: 'slime', averageKills: 10 }] }],
    [{ id: 'slime', falta: 1000 }]);
  assert.equal(route.route[0].clears, 100);
});

test('calcula abates por segundo usando o tempo total de todas as passagens', () => {
  const runs = [{ kills: { rato: 10 }, seconds: 10 }, { kills: { rato: 10, lobo: 4 }, seconds: 30 }];
  const stats = phaseEfficiency(runs);
  assert.equal(stats.killsPerSecond.rato, 0.5);
  assert.equal(stats.killsPerSecond.lobo, 0.1);
  const report = bestiaryReport({ samples: { 1: runs } })[0];
  assert.equal(report.seconds, 20);
  assert.equal(report.killsPerSecond.rato, 0.5);
  assert.equal(phaseEfficiency([runs[0]]).killsPerSecond.rato, 1);
});

test('prefere maior taxa útil mesmo quando outra fase mata mais por passagem', () => {
  const p = createBestiaryProgress(1);
  for (let phase = 1; phase < 10; phase++) p.samples[phase] = [{ kills: {}, seconds: 10 }];
  p.samples[1] = [{ kills: { slime: 20 }, seconds: 40 }];
  p.samples[2] = [{ kills: { slime: 10 }, seconds: 10 }];
  const view = snapshot({ bestiary: [{ regiao: 1, aberta: true,
    monstros: [{ id: 'slime', proxima_marca: 100, falta: 30 }] }] });
  assert.equal(planBestiary(p, view, 1).phase, 2);
});

test('expõe a comparação e a razão usadas pelo planejador', () => {
  const p = createBestiaryProgress(1);
  const sampling = planBestiary(p, snapshot(), 2).decision;
  assert.equal(sampling.mode, 'sampling');
  assert.equal(sampling.sampling.length, 9);
  for (let phase = 1; phase < 10; phase++) p.samples[phase] = [{ kills: {}, seconds: 10 }];
  p.samples[1] = [{ kills: { slime: 20 }, seconds: 40 }];
  p.samples[2] = [{ kills: { slime: 10, wolf: 5 }, seconds: 10 }];
  const plan = planBestiary(p, snapshot(), 1);
  assert.equal(plan.decision.mode, 'farming');
  assert.equal(plan.decision.target, plan.phase);
  assert.equal(plan.decision.ranking[0].phase, 2);
  assert.equal(plan.decision.ranking[0].score, 1.5);
  assert.equal(plan.decision.ranking[0].monsters[0].rate, 1);
});

test('mede passagens completas e prioriza abates úteis por segundo', () => {
  const p = createBestiaryProgress(1);
  assert.equal(planBestiary(p, snapshot()).phase, 1);
  applyBestiaryEvents(p, [
    { type: 'start', phase: 1, at: 0 },
    { type: 'kill', phase: 1, species: 'slime', at: 500 },
    { type: 'win', phase: 1, at: 1000 }
  ], 10);
  assert.deepEqual(p.samples[1], [{ kills: { slime: 1 }, seconds: 1 }]);
  for (let phase = 1; phase < 10; phase++) {
    p.samples[phase] = Array.from({ length: SAMPLE_RUNS }, () => ({
      kills: phase === 3 ? { wolf: 4 } : { slime: 1 }, seconds: 2
    }));
  }
  assert.equal(planBestiary(p, snapshot()).phase, 3);
  assert.equal(planBestiary(p, snapshot({ maximum: 1 })).phase, 1);
});

test('boss só é liberado com todos os monstros completos e próximo episódio após vitória', () => {
  const p = createBestiaryProgress(1);
  for (let phase = 1; phase < 10; phase++)
    p.samples[phase] = [{ kills: {}, seconds: 1 }];
  const complete = snapshot({ bestiary: [{ regiao: 1, aberta: true,
    monstros: [{ id: 'slime', proxima_marca: null, falta: 0 }] }] });
  assert.equal(planBestiary(p, complete, 1).phase, 10);
  assert.equal(planBestiary(p, { ...complete, maximum: 9 }, 1).phase, 9);
  applyBestiaryEvents(p, [{ type: 'win', phase: 10, at: 1000 }], 10);
  assert.equal(p.bossWon, false);
  p.bossAuthorized = true;
  applyBestiaryEvents(p, [{ type: 'win', phase: 10, at: 2000 }], 10);
  assert.equal(planBestiary(p, { ...complete, maximum: 11 }, 1).episode, 2);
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
  assert.equal((await run('read')).auto, true);
  assert.equal((await run('control')).ok, true);
  assert.equal(commands[0].tipo, 'avancar_sozinho');
  assert.equal((await run('control', { phase: 10, episode: 1 })).ok, false);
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

test('continua a exploração atual mesmo quando os monstros daquela fase já terminaram', () => {
  const p = createBestiaryProgress(1);
  const view = snapshot({ current: 4, phaseSpecies: { 1: ['slime'], 4: ['wolf'] } });
  assert.equal(planBestiary(p, view, 1).phase, 4);
  view.bestiary[0].monstros[1].proxima_marca = null;
  view.bestiary[0].monstros[1].falta = 0;
  assert.equal(planBestiary(p, view, 1).phase, 4);
  assert.equal(validSampleRuns(1), true);
  assert.equal(validSampleRuns(0), false);
});

test('mede duas vezes todas as fases desbloqueáveis antes de escolher a mais eficiente', () => {
  const progress = createBestiaryProgress(1);
  const view = snapshot({ maximum: 1, phaseSpecies: { 1: ['wolf'] } });
  const visited = [];
  let at = 0;
  for (let step = 0; step < 18; step++) {
    const plan = planBestiary(progress, view, 2);
    assert.match(plan.status, /Medindo|Liberando/);
    const phase = plan.phase;
    assert.ok(phase <= view.maximum && phase < 10);
    visited.push(phase);
    view.current = phase;
    applyBestiaryEvents(progress, [
      { type: 'start', phase, at },
      { type: 'kill', phase, species: phase === 3 ? 'wolf' : 'slime' },
      { type: 'win', phase, at: at + (phase === 3 ? 1000 : 5000) }
    ], 10, 2);
    at += 6000;
    view.maximum = Math.max(view.maximum, Math.min(phase + 1, 10));
  }
  assert.deepEqual(visited, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9]);
  assert.equal(planBestiary(progress, view, 2).phase, 3);
});

test('não usa passagem parcial e limita a média ao valor escolhido', () => {
  const p = createBestiaryProgress(1);
  applyBestiaryEvents(p, [
    { type: 'start', phase: 3, at: 0, partial: true }, { type: 'win', phase: 3, at: 1000 },
    { type: 'kill', phase: 3, species: 'wolf' }, { type: 'win', phase: 3, at: 3000 },
    { type: 'win', phase: 3, at: 5000 }
  ], 10, 1);
  assert.deepEqual(p.samples[3], [{ kills: { wolf: 1 }, seconds: 2 }]);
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
