import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AccountStore, accountView, huntMode } from '../src/accounts.js';
import { HuntMonitor, HUNT_INTERVAL_MS } from '../src/hunt.js';
import { FuryMonitor } from '../src/monitor.js';
import { isGamePage, parseChromeProcess } from '../src/chrome.js';
import { furyExpression } from '../src/fury.js';
import { activateFuryExpression } from '../src/fury-action.js';
import { identityExpression } from '../src/telemetry.js';
import { buyBlessing, canBuyBlessing } from '../src/owl.js';
import { nextBagStep, bagExpression } from '../src/bags.js';
import { RecoveryMonitor, RECOVERY_INTERVAL_MS } from '../src/recovery.js';

test('registra mudanças e motivos de bloqueio da Hunt por Melhoria sem repetir', async () => {
  const events = [];
  const monitor = new FuryMonitor({}, { action: (...args) => events.push(args) });
  await monitor.logUpgradeStatus('a', 'Indo ao farm.');
  await monitor.logUpgradeStatus('a', 'Indo ao farm.');
  await monitor.logUpgradeStatus('a', 'Comando recusado pelo jogo. Confira o jogo e reative a hunt.');
  await monitor.logUpgradeStatus('b', 'Indo ao farm.');
  assert.deepEqual(events.map(([id, action, status]) => [id, action, status]), [
    ['a', 'hunt_upgrade', 'estado'], ['a', 'hunt_upgrade', 'bloqueada'], ['b', 'hunt_upgrade', 'estado']
  ]);
  assert.match(events[1][3].reason, /recusado pelo jogo/);
});

test('registra a leitura inicial e alterações do contador por conta, sem repetir a mesma leitura', async () => {
  const events = [];
  const monitor = new FuryMonitor({}, { action: (...args) => events.push(args) });
  const record = (id, remaining, phase) => monitor.recordImprovement(id, {
    improvement: { remaining, phase }, perEpisode: 10
  });
  await record('a', 9, 73);
  await record('a', 9, 114);
  await record('b', 9, 72);
  await record('a', 1, 114);
  await record('a', 19, 114);
  assert.deepEqual(events.map(([id, action, , details]) => [id, action, details.remaining, details.phase]), [
    ['a', 'bags_improvement', 9, 73], ['b', 'bags_improvement', 9, 72],
    ['a', 'bags_improvement', 1, 114], ['a', 'bags_improvement', 19, 114]
  ]);
  assert.equal(events.at(-1)[3].previous, 1);
  for (const count of [18, 19, 20, 20]) {
    await monitor.recordImprovement('c', { improvement: { remaining: 1, count, available: false } });
  }
  assert.deepEqual(events.slice(4).map(row => row[3].count), [18, 19, 20]);
});

test('cadastro persiste contas e preferências', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-test-'));
  try {
    const store = await new AccountStore(directory).load();
    const account = await store.create('Teste');
    await store.update(account.id, { furyEnabled: false, displayName: 'Renomeada' });
    await store.update(account.id, { bagThreshold: 35 });
    await store.update(account.id, { bagFillPercent: 75 });
    await store.update(account.id, { bagPowerLimit: 4500 });
    await store.update(account.id, { inventoryMode: 'sell' });
    const priorities = [['dano', 'xp'], [], ['sorte'], ['slot']];
    await store.saveLegacyPriorities(account.id, priorities);
    await assert.rejects(store.saveLegacyPriorities(account.id, [['xp'], ['xp'], [], []]));
    await assert.rejects(store.saveLegacyPriorities(account.id, [['invalid'], [], [], []]));
    const boots = { id: 'boots', name: 'Botas' };
    const inventoryRules = {
      sell: { allow: [boots], deny: [], tier10: true },
      dismantle: { allow: [], deny: [boots, { grade: 'legendary' }], tier10: false }
    };
    await store.update(account.id, { inventoryRules });
    await assert.rejects(store.update(account.id, {
      inventoryRules: { sell: { allow: [boots], deny: [boots], tier10: false } }
    }));
    const grade = { grade: 'legendary' };
    await assert.rejects(store.update(account.id, {
      inventoryRules: { sell: { allow: [grade], deny: [grade], tier10: false } }
    }));
    for (const huntMode of ['bag', 'gold', 'exp']) await store.update(account.id, { huntMode });
    await assert.rejects(store.update(account.id, { farmImprovement: 'true' }));
    await assert.rejects(store.update(account.id, { huntKeepBuild: 'true' }));
    await store.update(account.id, { huntKeepBuild: true });
    await assert.rejects(store.update(account.id, { clearPhase: 'both' }));
    await store.update(account.id, { farmImprovement: true, clearPhase: 'won', cloverEnabled: true });
    const farm = (await new AccountStore(directory).load()).get(account.id);
    assert.equal(farm.farmImprovement, true);
    assert.equal(farm.clearPhase, 'won');
    assert.equal(farm.cloverEnabled, true);
    const view = accountView({ ...farm, bridgeToken: 'secret' }, {
      farmImprovement: { active: true, status: 'Aguardando bag' }, identity: { connected: true }
    });
    assert.equal(view.farmImprovement, true);
    assert.equal(view.huntKeepBuild, true);
    assert.equal(view.clearPhase, 'won');
    assert.equal(view.farmImprovementRuntime.status, 'Aguardando bag');
    assert.equal(view.identity.connected, true);
    assert.equal('bridgeToken' in view, false);
    assert.equal(accountView({ ...farm, farmImprovement: false }, { farmImprovement: { active: true } }).farmImprovement, false);
    await assert.rejects(store.update(account.id, { huntMode: 'loot' }));
    await assert.rejects(store.update(account.id, { huntMode: 'upgrade' }));
    await assert.rejects(store.update(account.id, { upgrade: { food: 'Cobra Wand', target: ' ' } }));
    await store.update(account.id, { huntMode: 'upgrade', upgrade: { food: 'Cobra Wand', target: 'cobra wand ' } });
    assert.deepEqual(store.get(account.id).upgrade, { food: 'Cobra Wand', target: 'cobra wand' });
    await store.update(account.id, { huntMode: 'upgrade', upgrade: { food: ' Wand of Defiance ', target: 'Cobra Wand' } });
    const saved = (await new AccountStore(directory).load()).get(account.id);
    assert.equal(huntMode(saved), 'upgrade');
    assert.deepEqual(saved.upgrade, { food: 'Wand of Defiance', target: 'Cobra Wand' });
    await assert.rejects(store.update(account.id, { upgrade: { ...saved.upgrade, phase: '8-0' } }));
    await assert.rejects(store.update(account.id, { upgrade: { ...saved.upgrade, farmPhase: '6-0' } }));
    await store.update(account.id, { upgrade: { ...saved.upgrade, phase: ' 8-3 ', farmPhase: ' 6-4 ' } });
    const chosen = (await new AccountStore(directory).load()).get(account.id).upgrade;
    assert.equal(chosen.phase, '8-3');
    assert.equal(chosen.farmPhase, '6-4');
    await store.update(account.id, { huntMode: 'exp' });
    assert.equal(huntMode({ bestiaryEnabled: true }), 'bestiary');
    assert.equal(store.get(account.id).bagsEnabled, true);
    await assert.rejects(store.update(account.id, { inventoryMode: 'both' }));
    await assert.rejects(store.update(account.id, { bagThreshold: 0 }));
    await assert.rejects(store.update(account.id, { bagFillPercent: 0 }));
    await assert.rejects(store.update(account.id, { bagFillPercent: 101 }));
    await assert.rejects(store.update(account.id, { bagFillPercent: 50.5 }));
    for (const bagPowerLimit of [-1, 1.5, '4500'])
      await assert.rejects(store.update(account.id, { bagPowerLimit }));
    const restored = await new AccountStore(directory).load();
    assert.equal(restored.get(account.id).displayName, 'Renomeada');
    assert.equal(restored.get(account.id).furyEnabled, false);
    assert.equal(restored.get(account.id).bagThreshold, 35);
    assert.equal(restored.get(account.id).bagFillPercent, 75);
    assert.equal(restored.get(account.id).bagPowerLimit, 4500);
    await restored.update(account.id, { bagPowerLimit: null });
    assert.equal(restored.get(account.id).bagPowerLimit, null);
    assert.equal(restored.get(account.id).inventoryMode, 'sell');
    assert.deepEqual(restored.get(account.id).legacyPriorities, priorities);
    await restored.saveLegacyPriorities(account.id, [[], [], [], []]);
    assert.deepEqual((await new AccountStore(directory).load()).get(account.id).legacyPriorities, [[], [], [], []]);
    assert.deepEqual(restored.get(account.id).inventoryRules, inventoryRules);
    assert.equal(huntMode(restored.get(account.id)), 'exp');
    await restored.update(account.id, { inventoryMode: 'dismantle' });
    assert.equal(restored.get(account.id).inventoryMode, 'dismantle');
    await restored.remove(account.id);
    assert.equal((await new AccountStore(directory).load()).accounts.length, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('o monitor registra compras confirmadas das três bênçãos pelo ciclo de melhoria', async () => {
  const history = [];
  const monitor = new FuryMonitor({}, { action: (...args) => history.push(args) });
  const state = { identity: { owl: {}, clover: {}, mill: {} } };
  for (const key of ['owl', 'clover', 'mill']) {
    await monitor.recordBlessing('a', state, key, { ok: true, moedas: 56000, seconds: 14400 });
    assert.equal(state.identity[key].seconds, 14400);
  }
  assert.deepEqual(history.map(row => row[1]), ['owl', 'clover', 'mill']);
  assert.equal(history[0][3].moedas, 56000);
});

test('a compra exige um clear autorizado, a fase de destino e Sustain', async () => {
  const commands = [];
  const game = {
    e: { fase: { atual: 138 }, conta: { moedas: 900000 }, bencaos: { xp: 0, sorte: 0, po: 0 } },
    v: { fase: { atual: 138 }, bencaos: { aberta: true, dura_s: 3600, teto_s: 14400,
      lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, preco: 249546, resta_s: 0 })) } },
    cmd: command => { commands.push(command); return { ok: true }; }
  };
  const cycle = { game, phase: 138 };
  const context = { window: { __rubiniGame: { spending: cycle } }, cycle, sustain: true, canBuyBlessing };
  const buy = id => vm.runInNewContext('(' + buyBlessing + ')(cycle, "' + id + '", () => sustain)', context);
  for (const id of ['xp', 'sorte', 'po']) {
    context.window.__rubiniGame = null;
    await buy(id);
    context.window.__rubiniGame = { spending: cycle };
    game.e.fase.atual = 77;
    await buy(id);
    game.e.fase.atual = 138;
    context.sustain = false;
    await buy(id);
    context.sustain = true;
    game.e.bencaos[id] = 14400;
    await buy(id);
    game.e.bencaos[id] = 0;
  }
  assert.equal(commands.length, 0);
});

test('hunts por EXP, Gold e Bag reavaliam a cada minuto e trocam só quando necessário', async () => {
  assert.equal(HUNT_INTERVAL_MS, 60000);
  let clock = 1000, preferred = 12, goldPhase = 6, bagPhase = 9;
  const commands = [], logs = [];
  const account = { huntMode: 'exp', gameNickname: 'Conta' };
  const game = {
    N: { fases: { por_regiao: 10 }, frenesi: { maximo: 100 } },
    e: { fase: { atual: 1, maxima: 12, auto: true }, frenesi: 0 },
    v: { fase: { atual: 1 }, time: {}, ritmo: { xp: 100, bonus_de_xp: 0, moedas: 50, bonus_de_moedas: 0, bags: 1 } },
    cmd(command) {
      commands.push(command);
      if (command.tipo === 'avancar_sozinho') this.e.fase.auto = command.ligado;
      if (command.tipo === 'ir_para_fase') {
        this.e.fase.atual = this.v.fase.atual = command.fase;
        this.v.ritmo.xp = 200;
      }
      return { ok: true };
    }
  };
  const listeners = [];
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners },
    MotorRubiniIdle: { ritmoDaFase: (_n, _t, phase) => ({
      xp: phase === preferred ? 200 : 50, moedas: phase === goldPhase ? 500 : 20, bags: phase === bagPhase ? 4 : 0
    }) } } };
  const context = { URL, setTimeout: () => 1, clearTimeout() {},
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    document: { querySelectorAll: () => [frame] } };
  const state = {};
  const monitor = new HuntMonitor({ get: () => account, save: async () => {} }, (_page, expr) => vm.runInNewContext(expr, context),
    (...args) => logs.push(args), () => clock);
  const tick = () => monitor.tick('a', 'page', account, state);
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [
    { tipo: 'avancar_sozinho', ligado: false }, { tipo: 'ir_para_fase', fase: 12 }
  ]);
  assert.equal(listeners.length, 0);
  assert.equal(state.hunt.nextAt, clock + HUNT_INTERVAL_MS);
  clock += HUNT_INTERVAL_MS;
  await tick();
  assert.equal(commands.length, 2);
  preferred = 4;
  game.v.ritmo.xp = 50;
  clock += HUNT_INTERVAL_MS - 1;
  await tick();
  assert.equal(game.e.fase.atual, 12);
  clock++;
  state.farmImprovement = { active: true };
  await tick();
  assert.equal(game.e.fase.atual, 12);
  state.farmImprovement.active = false;
  await tick();
  assert.equal(game.e.fase.atual, 4);
  assert.equal(logs.length, 2);
  account.huntMode = 'off';
  await tick();
  assert.equal(state.hunt, undefined);
  account.huntMode = 'exp';
  account.gameNickname = 'Outra';
  await tick();
  assert.equal(state.hunt.nextAt, undefined);
  assert.equal(commands.length, 3);
  account.gameNickname = 'Conta';
  account.huntMode = 'bestiary';
  game.v.bestiary = { regioes: [{ regiao: 1, aberta: true, monstros: [
    { id: 'slime', proxima_marca: 10, falta: 5, fases: [4, 7] }
  ] }] };
  await tick();
  assert.equal(listeners.length, 1);
  assert.equal(state.hunt, undefined);
  assert.equal(state.bestiary.decision.target, 4);
  account.huntMode = 'exp';
  await tick();
  assert.equal(listeners.length, 0);
  assert.equal(state.bestiary, undefined);
  assert.equal(state.hunt.nextAt, clock + HUNT_INTERVAL_MS);
  assert.equal(commands.length, 3);
  for (const [mode, phase, rate] of [['gold', 6, 500], ['bag', 9, 4]]) {
    account.huntMode = mode;
    await tick();
    assert.equal(game.e.fase.atual, phase);
    assert.equal(state.hunt.rate, rate);
    assert.equal(logs.at(-1)[1], 'hunt_' + mode);
    assert.equal(state.hunt.nextAt, clock + HUNT_INTERVAL_MS, JSON.stringify(state.hunt));
    const field = mode === 'gold' ? 'moedas' : 'bags';
    game.v.ritmo[field] = rate;
    clock += HUNT_INTERVAL_MS;
    await tick();
    assert.equal(game.e.fase.atual, phase);
    assert.equal(state.hunt.nextAt, clock + HUNT_INTERVAL_MS);
    if (mode === 'gold') goldPhase = phase + 1;
    else bagPhase = phase + 1;
    game.v.ritmo[field] = 0;
    clock += HUNT_INTERVAL_MS - 1;
    await tick();
    assert.equal(game.e.fase.atual, phase);
    clock++;
    await tick();
    assert.equal(game.e.fase.atual, phase + 1);
  }
  assert.equal(commands.length, 7);

  // The ranking follows the full Fury cycle, even between activations.
  account.huntMode = 'exp';
  game.v.golpe = { dura_s: 13, espera_total_s: 80, x: 2, ativo_s: 0 };
  frame.contentWindow.MotorRubiniIdle.ritmoDaFase = (_n, _t, phase, frenzy, fury) => ({
    xp: phase === 3 ? 100 : phase === 7 ? 90 + 100 * fury : phase === 11 ? 150 * frenzy : 0
  });
  const refresh = async (berserk, cooldown) => {
    game.v.frenesi = { multiplicador: berserk, fracao: berserk - 1 };
    game.v.golpe.espera_total_s = 13 + cooldown;
    state.identity = { hunts: { berserk, fury: { duration: 13, cooldown } } };
    await tick();
  };
  await refresh(1, 67);
  assert.equal(game.e.fase.atual, 7);
  assert.equal(state.hunt.rate, 106.25);
  await refresh(2, 67);
  assert.equal(game.e.fase.atual, 11);
  game.v.golpe.ativo_s = 8;
  await refresh(2, 67);
  assert.equal(game.e.fase.atual, 11);
  await refresh(1, 67);
  assert.equal(game.e.fase.atual, 7);
  await refresh(1, 147);
  assert.equal(game.e.fase.atual, 3);
  account.huntKeepBuild = true;
  state.identity.legacy = { montage: 2 };
  frame.contentWindow.MotorRubiniIdle.ritmoDaFase = () => ({ xp: 100, moedas: 100 });
  const evaluate = monitor.evaluate;
  let montageCalls = 0;
  monitor.evaluate = (...args) => {
    if (args[1].includes('usar_montagem')) montageCalls++;
    return evaluate(...args);
  };
  clock += HUNT_INTERVAL_MS;
  for (const mode of ['exp', 'gold']) {
    account.huntMode = mode;
    await tick();
    assert.equal(state.hunt.nextAt, clock + HUNT_INTERVAL_MS, JSON.stringify(state.hunt));
  }
  assert.equal(montageCalls, 0);
});

test('tentativa antiga só pode ser reavaliada uma vez', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-tier-recheck-'));
  try {
    const store = await new AccountStore(directory).load();
    const account = await store.create('Teste');
    assert.equal(await store.recordTierAttempt(account.id, 'copy'), true);
    assert.equal(await store.recordTierAttempt(account.id, 'copy'), false);
    assert.equal(await store.recordTierAttempt(account.id, 'copy', true), true);
    const restored = await new AccountStore(directory).load();
    assert.equal(await restored.recordTierAttempt(account.id, 'copy', true), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reconhece somente a página do jogo', () => {
  assert.equal(isGamePage('https://rubini.live/jogos/?jogar=1'), true);
  assert.equal(isGamePage('https://rubini.live.evil.test/jogos/'), false);
  assert.equal(isGamePage('https://rubini.live/login'), false);
});

test('aciona somente Fury visível e habilitado na origem correta', () => {
  let clicks = 0;
  const button = (text, disabled = false) => ({ innerText: text, disabled,
    classList: { contains: name => name === 'pronto' && text.trim() === 'Fury' },
    matches: () => false, getAttribute: () => null, getBoundingClientRect: () => ({ width: 10, height: 10 }),
    getClientRects: () => [1], click: () => clicks++ });
  const candidates = [button('Fury', true), button('Fury rewards'), button(' Fury ')];
  const context = { location: { origin: 'https://rubini.live', pathname: '/jogos/' },
    document: { querySelectorAll: (selector) => selector === 'iframe' ? [] : candidates },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto' }) };
  assert.equal(vm.runInNewContext(furyExpression, context), true);
  assert.equal(clicks, 1);
  context.location.origin = 'https://example.com';
  assert.equal(vm.runInNewContext(furyExpression, context), false);
  assert.equal(clicks, 1);
});

test('Fury usa o comando do HUD apenas quando pronto e aguarda a resposta', async () => {
  const commands = [];
  const game = { v: { golpe: { pronto: true, ativo_s: 0 } }, cmd(command) {
    commands.push(command.tipo);
    return { pendente: true, quandoChegar: callback => callback({ ok: true }) };
  } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(activateFuryExpression, context)).ok, true);
  game.v.golpe.pronto = false;
  assert.equal((await vm.runInNewContext(activateFuryExpression, context)).ok, false);
  assert.deepEqual(commands, ['usar_golpe']);
});

test('identifica a conta e apenas os heróis nos espaços ativos', () => {
  const game = { e: { elenco: ['Knight', 'Druid', 'Paladin'] },
    v: { espacos: 2, herois: { Knight: { level: 42 }, Druid: { level: 31 }, Paladin: { level: 99 } } } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'ContaTeste' }) } },
    document: { querySelectorAll: () => [{ src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } }] } };
  const result = JSON.parse(JSON.stringify(vm.runInNewContext(identityExpression, context)));
  assert.deepEqual(result, { connected: true, nickname: 'ContaTeste', tierCatalog: [], characters: [
    { name: 'Knight', level: 42 }, { name: 'Druid', level: 31 }] });
  game.config = { itens: { itens: [
    { nome: 'Lion Spangenhelm', espaco: 'capacete', vocacoes: ['Paladin'] },
    { nome: 'Lion Plate', espaco: 'armadura' },
    { nome: 'Mystic Dust' }
  ] } };
  const catalog = JSON.parse(JSON.stringify(vm.runInNewContext(identityExpression, context).equipment));
  assert.deepEqual(catalog, [
    { name: 'Lion Spangenhelm', family: 'capacete' },
    { name: 'Lion Plate', family: 'armadura' }
  ]);
  context.window.SITE.estadoDaSessao = () => ({ logado: false, nick: 'Antiga' });
  assert.equal(vm.runInNewContext(identityExpression, context).connected, false);
});

test('compara os três rendimentos em uma passagem pelas fases desbloqueadas sem trocar de fase', () => {
  const game = {
    N: { fases: { por_regiao: 2 }, frenesi: { maximo: 100 } },
    e: { fase: { atual: 1, maxima: 3 }, frenesi: 40 },
    v: { fase: { atual: 1 }, time: { herois: 2 }, ritmo: {
      xp: 150, bonus_de_xp: 0.5, moedas: 50, bonus_de_moedas: 0.25, bags: 0.75
    } },
    cmd: () => assert.fail('A comparação deve ser somente leitura')
  };
  const visited = [];
  const motor = { ritmoDaFase(numbers, team, phase, frenzy) {
    assert.equal(numbers, game.N);
    assert.equal(team, game.v.time);
    assert.equal(frenzy, 0.4);
    visited.push(phase);
    return { xp: phase * 100, moedas: phase === 2 ? 200 : 50, bags: 0.5, vence: false };
  } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game }, MotorRubiniIdle: motor } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'ContaTeste' }) } },
    document: { querySelectorAll: () => [frame] } };
  const read = () => JSON.parse(JSON.stringify(vm.runInNewContext(identityExpression, context)));
  const hunts = read().hunts;
  assert.equal(hunts.current, 1);
  assert.equal(hunts.exp.currentRate, 150);
  assert.equal(hunts.gold.currentRate, 50);
  assert.equal(hunts.bag.currentRate, 0.75);
  assert.deepEqual(hunts.exp.top.map(item => item.phase), [3, 2]);
  assert.deepEqual(hunts.gold.top.map(item => item.phase), [2, 3]);
  assert.deepEqual(hunts.bag.top.map(item => item.phase), [1, 3]);
      assert.deepEqual(visited, [2, 3]);
  assert.equal(game.e.fase.atual, 1);
  game.v.ritmo.xp = 450;
  assert.equal(read().hunts.exp.phase, 1);
  delete game.v.ritmo.bags;
  assert.equal(read().hunts.bag, undefined);
  assert.equal(read().hunts.gold.phase, 2);
  motor.ritmoDaFase = () => { throw new Error('Dados indisponíveis'); };
  const identity = read();
  assert.equal(identity.connected, true);
  assert.equal(identity.hunts, undefined);
});

test('identifica perfil e porta apenas no processo principal do Chrome', () => {
  assert.deepEqual(parseChromeProcess('chrome.exe --user-data-dir="C:\\Users\\Nome Teste\\perfil" --remote-debugging-port=12345'),
    { profile: 'C:\\Users\\Nome Teste\\perfil', port: 12345 });
  assert.equal(parseChromeProcess('chrome.exe --type=renderer --user-data-dir=C:\\perfil'), null);
  assert.deepEqual(parseChromeProcess('chrome.exe "--user-data-dir=C:\\perfil teste"'),
    { profile: 'C:\\perfil teste', port: null });
});

test('migra navegadores antigos para Chrome preservando os cadastros e perfis no disco', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-browser-'));
  try {
    const store = await new AccountStore(directory).load();
    const account = await store.create('Teste');
    account.browser = 'chrome-test';
    const imported = await store.importSession(path.join(directory, 'perfil-edge'), 'Alice', 'edge');
    await store.save();
    const restored = await new AccountStore(directory).load();
    assert.equal(restored.get(account.id).browser, 'chrome');
    assert.equal(restored.profile(restored.get(account.id)), path.join(directory, 'profiles-chrome', account.id));
    assert.equal(restored.get(imported.id).browser, 'chrome');
    assert.equal(restored.get(imported.id).browserProfile, undefined);
    assert.notEqual(restored.get(imported.id).source, 'discovered');
    await assert.rejects(restored.update(account.id, { browser: 'edge' }));
    await assert.rejects(restored.update(account.id, { browser: 'chrome-test' }));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('importa sessões por perfil e nickname sem duplicar ou recriar removidas', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-import-'));
  try {
    const store = await new AccountStore(directory).load();
    const managed = await store.create('Conta 1');
    const managedProfile = store.profile(managed);
    assert.equal((await store.importSession(managedProfile, 'Alice')).id, managed.id);
    const external = path.join(directory, 'perfil-existente');
    const imported = await store.importSession(external, 'Bob');
    assert.equal(imported.source, 'discovered');
    assert.equal((await store.importSession(external, 'bob')).id, imported.id);
    assert.notEqual((await store.importSession(external, 'Carol')).id, imported.id);
    await store.remove(imported.id);
    const restored = await new AccountStore(directory).load();
    assert.equal(await restored.importSession(external, 'Bob'), null);
    assert.equal(restored.accounts.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('bags aguardam o limite e desmancham sem equipar recomendações', () => {
  const inventory = { ok: true, busy: false, count: 19, recommended: 0, eligible: 4, items: 4, capacity: 10 };
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'wait');
  inventory.count = 20;
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'open');
  assert.equal(nextBagStep({ phase: 'idle' }, inventory, 35).action, 'wait');
  inventory.count = 35;
  assert.equal(nextBagStep({ phase: 'idle' }, inventory, 35).action, 'open');
  inventory.recommended = 2;
  inventory.items = 5;
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory).action, 'dismantle');
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory, 20, 'sell').action, 'sell');
  inventory.eligible = 0; inventory.count = 3;
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory).action, 'open');
  inventory.count = 0;
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory).phase, 'idle');
  inventory.busy = true;
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory).action, 'wait');
});

test('inventário preserva itens bloqueados e únicos e inclui recomendados', async () => {
  const game = { v: { bags: { fila: Array(20).fill({}) }, bolsa: [
    { id: 1 }, { id: 2, travado: true }, { id: 3, unico: true },
    { id: 4, melhor_que_o_vestido: true, melhor_para_o_dono: false }, { id: 5, escondida: true }
  ] }, e: {} };
  game.v.bolsa.forEach(item => { item.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  const ri = { jogo: game, item: { recomenda() {}, tiraOLote() {} }, ouvintesDeComando: [] };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } },
    contentDocument: { querySelector: () => null } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  const result = JSON.parse(JSON.stringify(await vm.runInNewContext(bagExpression('inspect'), context)));
  assert.equal(result.count, 20);
  assert.equal(result.eligible, 3);
});

test('hunt por melhoria abre a fila cheia e processa o lote sem equipar', () => {
  const inventory = { ok: true, count: 10, full: true, eligible: 1, items: 4, capacity: 10 };
  assert.equal(nextBagStep({ phase: 'idle' }, inventory, 20, 'sell', true).action, 'open');
  inventory.items = 5;
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory, 20, 'sell', true).action, 'sell');
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory, 20, 'dismantle', true).action, 'dismantle');
});

test('desmancha itens elegíveis na metade da bolsa durante a hunt por melhoria, mesmo com bags na fila', async () => {
  const upgrade = { food: 'Spangenhelm', target: 'lion spanhelm' };
  const items = [{ id: 1, nome: 'Lion Spangenhelm' }, { id: 2, nome: 'Spangenhelm', travado: true },
    { id: 3, nome: 'Terra Helmet', raridade: 'epico' }, { id: 4, nome: 'Outro elmo' }];
  const game = { v: { bags: { fila: [{}] }, bolsa: items, espaco: { casas: 8, usadas: 4 } }, e: {} };
  game.v.bolsa.forEach(item => { item.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  const selected = [];
  const ri = { jogo: game, ouvintesDeComando: [], item: {
    recomenda() { assert.fail('Não deve equipar recomendações'); },
    tiraOLote(_game, lot) {
      selected.push(...lot.map(item => item.id));
      for (const notify of [...ri.ouvintesDeComando]) notify({ tipo: 'desmanchar_lista' }, { ok: true }, game);
    }
  } };
  const frame = { src: '/jogo/jogo.html', contentDocument: { querySelector: () => null },
    contentWindow: { RI: ri, MotorRubiniIdle: {
      trocasRecomendadas: () => ({ trocas: [{ entra: items[2] }] }),
      previaDaSelecao: (_n, _config, _state, selection) => ({ ok: true, ids: selection.ids })
    } } };
  const context = { URL, setTimeout, clearTimeout, window: { __rubiniUpgrade: { upgrade }, __rubiniGame: {} },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const run = action => vm.runInNewContext(bagExpression(action, [], null, upgrade), context);
  const inventory = await run('inspect');
  assert.equal(inventory.eligible, 3);
  const step = nextBagStep({ phase: 'idle' }, inventory, 20, 'dismantle', true);
  assert.equal(step.action, 'dismantle');
  assert.equal((await run(step.action)).ok, true);
  assert.deepEqual(selected, [1, 3, 4]);
  assert.equal(nextBagStep({ phase: 'idle' }, { ...inventory, items: 3 }, 20, 'dismantle', true).action, 'wait');
});

test('animação é pulada antes de processar o lote', () => {
  const cycle = { phase: 'animation' };
  assert.equal(nextBagStep(cycle, { ok: true, canSkip: true, busy: true }).action, 'skip');
  assert.equal(nextBagStep(cycle, { ok: true, opening: true }).action, 'wait');
  assert.equal(nextBagStep(cycle, { ok: true, opening: false, busy: false }).phase, 'dispose');
});

test('processa o lote ao atingir metade da capacidade', () => {
  const cycle = { phase: 'idle' };
  const inventory = { ok: true, count: 0, items: 43, capacity: 88, eligible: 20, recommended: 0 };
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
  inventory.items = 44;
  assert.equal(nextBagStep(cycle, inventory).action, 'dismantle');
  inventory.recommended = 2;
  assert.equal(nextBagStep(cycle, inventory).action, 'dismantle');
  assert.equal(nextBagStep({ phase: 'dispose' }, inventory).action, 'dismantle');
  inventory.capacity = null;
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
  inventory.capacity = 88; inventory.eligible = 0; inventory.recommended = 0;
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
});

test('respeita o percentual configurado antes de vender ou desmanchar', () => {
  const inventory = { ok: true, count: 0, items: 59, capacity: 100, eligible: 4 };
  for (const phase of ['idle', 'dispose']) for (const mode of ['sell', 'dismantle']) {
    assert.notEqual(nextBagStep({ phase }, inventory, 20, mode, false, 60).action, mode);
    assert.equal(nextBagStep({ phase }, { ...inventory, items: 60 }, 20, mode, false, 60).action, mode);
    assert.equal(nextBagStep({ phase }, { ...inventory, items: 50 }, 20, mode, false, 0).action, mode);
  }
});

test('venda e desmanche são mutuamente exclusivos no planejamento', () => {
  const cycle = { phase: 'dispose' };
  const inventory = { ok: true, count: 0, eligible: 5, recommended: 0, items: 5, capacity: 10 };
  assert.equal(nextBagStep(cycle, inventory, 20, 'sell').action, 'sell');
  assert.equal(nextBagStep(cycle, inventory, 20, 'dismantle').action, 'dismantle');
  assert.equal(nextBagStep(cycle, inventory, 20, 'off').action, 'wait');
});

test('pula a animação e guarda o resumo de itens protegidos', async () => {
  const clicks = [];
  const game = { v: { bags: { fila: [] }, bolsa: [] }, e: {} };
  const doc = { querySelector: key => {
    if (key === '[data-k="abrir-pular"]') return { click: () => clicks.push('skip') };
    if (key === '[data-k="v10-guardar"]') return { click: () => clicks.push('keep') };
    return null;
  } };
  const ri = { jogo: game, ouvintesDeComando: [], item: { recomenda: () => false, tiraOLote() {} } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  const result = await vm.runInNewContext(bagExpression('skip'), context);
  assert.equal(result.ok, true);
  assert.equal(result.keepClicked, true);
  assert.deepEqual(clicks, ['skip', 'keep']);
});

test('confirma o desmanche de recomendados sem equipá-los', async () => {
  const items = [{ id: 1, marca: 'a', melhor_que_o_vestido: true }];
  const game = { v: { bags: { fila: [{}] }, bolsa: items }, e: {} };
  game.v.bolsa.forEach(item => { item.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  const listeners = [];
  let dialog = null, recommended = 1, clicks = [];
  const emit = tipo => [...listeners].forEach(fn => fn({ tipo }, { ok: true }, game));
  const dialogButton = { textContent: 'Yes, dismantle', click() {
    clicks.push(dialog);
    if (dialog.includes('troca-sim')) { dialog = null; recommended = 0; emit('vestir_recomendado'); }
    else { dialog = null; emit('desmanchar_lista'); }
  } };
  const doc = { querySelector: selector => {
    if (selector === '.certeza-fundo') return dialog;
    if (selector === '.certeza-fundo[role="alertdialog"]') return dialog?.includes('certeza-sim')
      ? { querySelector: key => key === '#certeza-titulo' ? { textContent: 'Dismantle 1 item?' } : dialogButton } : null;
    if (selector === '[data-k="abrir-todas"]') return { click() { clicks.push('abrir-todas'); emit('abrir_bag'); } };
    if (selector === '[data-k="abrir-pular"]' && clicks.at(-1) === 'abrir-todas')
      return { click() { clicks.push('skip'); } };
    if (selector === '[data-k="v10-guardar"]' && clicks.at(-1) === 'skip')
      return { click() { clicks.push('keep'); } };
    if (selector === '[data-k="v10-vestir"]' && recommended) return { click() { clicks.push('v10-vestir'); dialog = '[data-k="troca-sim"]'; } };
    if (!dialog || !selector.includes(dialog)) return null;
    return { click() {
      clicks.push(dialog);
      if (dialog.includes('troca-sim')) { dialog = null; recommended = 0; emit('vestir_recomendado'); }
      else { dialog = null; emit('desmanchar_lista'); }
    } };
  } };
  const ri = { jogo: game, ouvintesDeComando: listeners, item: {
    recomenda() { dialog = '[data-k="troca-sim"]'; return true; },
    tiraOLote() { dialog = '[data-k="certeza-sim"]'; }
  } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: Array(recommended).fill({}) }),
      previaDaSelecao: () => ({ ok: true, ids: [1] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  for (const action of ['open', 'dismantle'])
    assert.equal((await vm.runInNewContext(bagExpression(action), context)).ok, true);
  assert.deepEqual(clicks, ['abrir-todas', 'skip', 'keep', '[data-k="certeza-sim"]']);
  assert.equal(listeners.length, 0);
});

test('processa bags em segundo plano com a fila do HUD desatualizada e sem botões', async () => {
  const commands = [];
  let animation = false;
  const game = {
    v: { bags: { fila: [] }, bolsa: [] },
    e: { bags: [{ id: 1 }, { id: 2 }], bolsa: [] },
    cmd(command) {
      commands.push(command);
      return { pendente: true, quandoChegar(resolve) {
        setImmediate(() => {
          game.e.bags = [];
          animation = true;
          resolve({ ok: true });
        });
      } };
    }
  };
  const abrir = {
    agora: () => animation,
    pula() { animation = false; }
  };
  const motor = { visao: (_n, _c, e) => ({ bags: { fila: e.bags }, bolsa: e.bolsa }) };
  const frame = { src: '/jogo/jogo.html', contentDocument: { hidden: true, querySelector: () => null },
    contentWindow: { RI: { jogo: game, abrir }, MotorRubiniIdle: motor } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { hidden: true, querySelectorAll: () => [frame] } };
  const run = action => vm.runInNewContext(bagExpression(action), context);
  const step = nextBagStep({ phase: 'idle' }, await run('inspect'), 2);
  assert.equal(step.action, 'open');
  assert.equal((await run(step.action)).skipClicked, true);
  assert.equal(animation, false);
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{ tipo: 'abrir_bag', todas: true }]);
});

test('vende e desmancha em segundo plano mesmo com uma bag aguardando espaço', async () => {
  const items = [{ id: 1, tier: 0, marca: 'a' }, { id: 2, tier: 0, travado: true, marca: 'b' }];
  const commands = [];
  const game = {
    v: { bags: { fila: [{}], bag_esperando: true }, bolsa: items, espaco: { casas: 2, usadas: 2 } },
    e: { bolsa: items.map(item => ({ ...item })) },
    cmd(command) {
      commands.push(command);
      return { pendente: true, quandoChegar: resolve => setImmediate(() => resolve({ ok: true })) };
    }
  };
  const motor = { previaDaSelecao: (_n, _c, _e, { ids }) => ({ ok: true, ids }) };
  const frame = { src: '/jogo/jogo.html', contentDocument: { hidden: true, querySelector: () => null },
    contentWindow: { RI: { jogo: game }, MotorRubiniIdle: motor } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { hidden: true, querySelectorAll: () => [frame] } };
  const run = action => vm.runInNewContext(bagExpression(action), context);
  const inventory = await run('inspect');
  for (const mode of ['sell', 'dismantle']) {
    const step = nextBagStep({ phase: 'idle' }, inventory, 20, mode);
    assert.equal(step.action, mode);
    assert.equal((await run(step.action)).ok, true);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [
    { tipo: 'vender_lista', ids: [1], marcas: ['a'], perguntou: true },
    { tipo: 'desmanchar_lista', ids: [1], marcas: ['a'], perguntou: true }
  ]);
  assert.equal(nextBagStep({ phase: 'dispose' }, { ...inventory, eligible: 0 }).action, 'wait');
  game.cmd = () => ({ ok: false, motivo: 'mudou' });
  assert.equal((await run('sell')).reason, 'mudou');
});

test('reconhece desmanche simples pendente e ignora confirmação de venda', async () => {
  const game = { v: { bags: { fila: [] }, bolsa: [] }, e: {} };
  const listeners = [];
  let title = 'Dismantle 21 items? They won\'t come back.', clicks = 0;
  const button = { textContent: 'Yes', click() {
    clicks++;
    [...listeners].forEach(fn => fn({ tipo: 'desmanchar_lista' }, { ok: true }, game));
  } };
  const dialog = { querySelector: key => key === '#certeza-titulo' ? { textContent: title } : button };
  const doc = { querySelector: key => key.startsWith('.certeza-fundo') ? dialog : null };
  const ri = { jogo: game, ouvintesDeComando: listeners, t: () => 'Yes, dismantle',
    item: { recomenda() {}, tiraOLote() {} } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  let inventory = await vm.runInNewContext(bagExpression('inspect'), context);
  assert.equal(inventory.pendingDismantle, true);
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'wait');
  assert.equal((await vm.runInNewContext(bagExpression('dismantle'), context)).ok, false);
  title = 'Sell 21 items?';
  inventory = await vm.runInNewContext(bagExpression('inspect'), context);
  assert.equal(inventory.pendingDismantle, false);
  assert.equal((await vm.runInNewContext(bagExpression('confirm-dismantle'), context)).ok, false);
  assert.equal(clicks, 0);
});

test('venda usa a prévia e o comando de venda e confirma somente o título correspondente', async () => {
  const game = { v: { bags: { fila: [] }, bolsa: [{ id: 1, marca: 'a', melhor_para_o_dono: true }] }, e: {} };
  game.v.bolsa.forEach(item => { item.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  const listeners = [];
  let dialog = false, selling, previewMode;
  const button = { click() {
    dialog = false;
    [...listeners].forEach(fn => fn({ tipo: 'vender_lista' }, { ok: true }, game));
  } };
  const doc = { querySelector: key => {
    if (key === '.certeza-fundo') return dialog ? {} : null;
    if (key === '.certeza-fundo[role="alertdialog"]' && dialog)
      return { querySelector: k => k === '#certeza-titulo' ? { textContent: 'Sell 1 item?' } : button };
    return null;
  } };
  const ri = { jogo: game, ouvintesDeComando: listeners, item: { recomenda() {},
    tiraOLote(_game, _items, dismantle) { selling = !dismantle; dialog = true; } } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }),
      previaDaSelecao: (_n, _c, _e, selection) => { previewMode = selection.como; return { ok: true, ids: [1] }; } } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(bagExpression('sell'), context)).ok, true);
  assert.equal(selling, true);
  assert.equal(previewMode, 'vender');
  assert.equal(listeners.length, 0);
});

test('reconexão aguarda cinco minutos, repete e para quando o jogo volta', async () => {
  let now = 0, maintenance = 'Manutenção';
  const commands = [];
  const page = { socket: 'page-1', url: 'https://rubini.live/jogos/?jogar=1' };
  const recovery = new RecoveryMonitor({
    now: () => now, targets: async () => ({ recoveryPages: [page] }),
    read: async () => maintenance, command: async (...args) => commands.push(args)
  });
  assert.match(await recovery.check('a', 'profile'), /Manutenção/);
  now = RECOVERY_INTERVAL_MS - 1;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 0);
  now += 15000;
  await recovery.check('a', 'profile');
  assert.equal(commands[0][1], 'Page.reload');
  now += RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 2);
  maintenance = null; now += 15000;
  assert.equal(await recovery.check('a', 'profile'), null);
  now += RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 2);
});

test('retoma a rota do jogo após redirecionamento de manutenção', async () => {
  let now = 0, reason = 'Manutenção';
  const commands = [];
  const recovery = new RecoveryMonitor({
    now: () => now, targets: async () => ({ recoveryPages: [{ socket: 'p', url: 'https://rubini.live/manutencao' }] }),
    read: async () => reason, command: async (...args) => commands.push(args)
  });
  await recovery.check('a', 'profile');
  reason = null; now = RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands[0][1], 'Page.navigate');
  assert.match(commands[0][2].url, /rubini\.live\/jogos/);
});
