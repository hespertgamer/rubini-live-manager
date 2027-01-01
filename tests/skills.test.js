import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { skillsExpression, planSkillBuild, sustain } from '../src/skills.js';
import { clearBuildSnapshot } from '../src/clear-build.js';

test('Sustain lê nós não enumeráveis e distribui pontos acima de 14 sem perder pontos', async () => {
  const f = fixture();
  const branches = {
    Knight: ['muralha', 'lamina', 'furia'],
    Druid: ['cura', 'terra', 'companheiro'],
    Sorcerer: ['fogo', 'energia', 'gelo']
  };
  f.game.e.elenco = f.game.v.em_campo = Object.keys(branches);
  for (const [hero, names] of Object.entries(branches)) {
    f.game.N.arvore.nos[hero] = Object.fromEntries(names.map(name => [name, Array(8).fill({})]));
    const nodes = {};
    for (const name of names) Object.defineProperty(nodes, name, { value: 0, writable: true });
    f.game.e.herois[hero] = { nos: nodes };
    f.game.v.herois[hero] = { pontos: hero === 'Sorcerer' ? 15 : 14 };
  }
  f.motor.juntaOTime = () => ({ dano: 1, area: 0, velocidade: 1, dano_com_frenesi: 0,
    vida: 100, passa: 1, cura: 0, cura_fora: 1, andar: 1, moedas: 0 });
  f.motor.timeDe = () => f.motor.juntaOTime();
  const response = await f.run({ action: 'simulate', build: 'sustain' });
  assert.equal(response.ok, true);
  assert.equal(Object.values(response.result.heroes[2].target).reduce((a, b) => a + b, 0), 15);
  assert.equal((await f.run({ action: 'quote', plan: response.result })).ok, true);
  assert.deepEqual(f.commands, []);
  f.game.cmd = command => {
    f.commands.push(command);
    const nodes = f.game.e.herois[command.vocacao].nos;
    if (command.tipo === 'refazer_arvore') {
      for (const name of Object.getOwnPropertyNames(nodes)) nodes[name] = 0;
    } else nodes[command.ramo]++;
    return { ok: true };
  };
  assert.equal((await f.run({ action: 'apply', plan: response.result })).ok, true);
  for (const { hero, target } of response.result.heroes) {
    for (const [name, count] of Object.entries(target)) assert.equal(f.game.e.herois[hero].nos[name], count);
  }
});

test('Sustain compara o rendimento dos pontos extras antes de aplicar', async () => {
  const f = fixture();
  const { game, motor } = f;
  game.e.elenco = game.v.em_campo = Object.keys(sustain);
  game.e.herois = {};
  for (const [hero, minimum] of Object.entries(sustain)) {
    game.e.herois[hero] = { nos: { ...minimum } };
    game.v.herois[hero] = { pontos: hero === 'Sorcerer' ? 18 : 14 };
    game.N.arvore.nos[hero] = Object.fromEntries(Object.keys(minimum).map(name => [name, Array(8).fill({})]));
  }
  motor.juntaOTime = (_n, sheets) => {
    const sorcerer = sheets[2] || {};
    return { dano: 100, area: (sorcerer.fogo >= 4 ? 0.18 : 0) +
      (sorcerer.energia >= 8 ? 0.15 : 0), velocidade: 1, dano_com_frenesi: 0,
      vida: 1000, passa: 1, cura: 0, cura_fora: 1, andar: 1, moedas: 0 };
  };
  motor.timeDe = (n, state) => motor.juntaOTime(n, state.elenco.map(hero => state.herois[hero].nos));
  game.e.herois.Sorcerer.nos = { fogo: 2, energia: 8, gelo: 8 };
  const { result } = await f.run({ action: 'simulate', build: 'sustain' });
  const target = result.heroes.find(item => item.hero === 'Sorcerer').target;
  assert.equal(target.fogo, 4);
  assert.equal(target.energia, 6);
  assert.equal(target.gelo, 8);
  assert.ok(result.after.clearSeconds < result.before.clearSeconds);
});

test('Boss Dano desempata pelo tempo de hunt e aplica a distribuição escolhida', async () => {
  const f = fixture();
  f.motor.juntaOTime = (_n, sheets) => ({
    dano: 100, area: sheets.reduce((sum, item) => sum + item.grupo * 0.18, 0),
    velocidade: 1, dano_com_frenesi: 0, vida: 1000, passa: 1, cura: 0,
    cura_fora: 1, andar: 1, moedas: 0
  });
  const { result } = await f.run({ action: 'simulate', build: 'boss-damage' });
  assert.equal(result.heroes[0].target.grupo, 1);
  assert.equal(result.heroes[1].target.grupo, 1);
  assert.equal((await f.run({ action: 'apply', plan: result })).ok, true);
  assert.equal(f.game.e.herois.Knight.nos.grupo, 1);
  assert.equal(f.game.e.herois.Paladin.nos.grupo, 1);
});

test('a simulação aplica o bônus de posição uma única vez', async () => {
  const f = fixture();
  f.game.N.posicao = { frente_a_mais: 0.3 };
  f.motor.visao = (_n, _c, state) => ({ herois: Object.fromEntries(state.elenco.map((hero, index) =>
    [hero, { stats: { ...state.herois[hero].nos, frente: index === 0 ? 0.5 : 0.2 } }])) });
  f.motor.juntaOTime = (_n, sheets) => ({
    dano: 100, area: 0, velocidade: 1, dano_com_frenesi: 0, vida: 1000,
    passa: 1 - (sheets[0].frente + 0.3), cura: 0, cura_fora: 1, andar: 1, moedas: 0
  });
  f.motor.timeDe = () => f.motor.juntaOTime(null, [{ frente: 0.2 }, {}]);
  const { result } = await f.run({ action: 'simulate', build: 'boss-defense' });
  assert.ok(Math.abs(result.before.resistance - result.after.resistance) < 1e-8);
});

test('Hunt automático usa a mesma distribuição da simulação manual de Hunt Dano', async () => {
  const f = fixture();
  f.game.e.fase.maxima = 100;
  const phases = [];
  const rhythm = f.motor.ritmoDaFase;
  f.motor.ritmoDaFase = (n, time, phase) => { phases.push(phase); return rhythm(n, time); };
  const { result } = await f.run({ action: 'simulate', build: 'hunt-damage' });
  const manualPhases = [...phases];
  phases.length = 0;
  const automatic = await planSkillBuild(f.game, f.motor, { build: 'hunt-damage', automatic: true,
    targetPhase: 72, metric: 'exp' });
  assert.equal(automatic.referencePhase, result.referencePhase);
  assert.ok(phases.every(phase => phase === 72 || phase === result.referencePhase));
  assert.ok(manualPhases.includes(result.referencePhase));
  assert.ok(phases.includes(result.referencePhase));
  assert.equal(JSON.stringify(automatic.heroes.map(item => item.target)),
    JSON.stringify(result.heroes.map(item => item.target)));
});

test('Hunt Dano manual simula a montagem Legacy usada pela automação sem alterar o jogo', async () => {
  const f = fixture();
  f.game.e.legacy = { montagem: 1, acesas: [1], montagens: [[2], null, null] };
  f.game.v.legacy = { montagens: [{ n: 0, pode: true }, { n: 1, em_uso: true }] };
  const view = f.motor.visao;
  f.motor.ritmoDaFase = (_n, time) => ({ segundos_por_fase: 1000000 / time.dano, ondas: 1, fases: 1 });
  f.motor.visao = (n, c, state) => {
    const result = view(n, c, state);
    if (state.legacy.acesas.includes(2))
      for (const hero of Object.values(result.herois)) hero.stats = { ...hero.stats, solo: 0 };
    return result;
  };
  const manual = (await f.run({ action: 'simulate', build: 'hunt-damage', legacyMontage: 0 })).result;
  const projected = structuredClone({ ...f.game, cmd: undefined });
  projected.e.legacy = { montagem: 0, acesas: [2], montagens: [null, [1], null] };
  const automatic = await planSkillBuild(projected, f.motor, { build: 'hunt-damage', automatic: true });
  assert.equal(JSON.stringify(manual.heroes.map(item => item.target)),
    JSON.stringify(automatic.heroes.map(item => item.target)));
  assert.equal(manual.heroes[0].target.grupo, 1);
  assert.deepEqual(f.game.e.legacy.acesas, [1]);
  assert.equal((await f.run({ action: 'apply', plan: manual })).ok, true);
});

test('Hunt escolhe Fogo 4 em vez de Energia 8 quando o clear empata e a área aumenta', async () => {
  const f = fixture();
  const { game, motor } = f;
  game.e.elenco = game.v.em_campo = ['Sorcerer'];
  game.e.herois = { Sorcerer: { nos: { fogo: 3, energia: 8, gelo: 5 } } };
  game.v.herois = { Sorcerer: { pontos: 16 } };
  game.N.arvore.nos = { Sorcerer: { fogo: Array(4).fill({}), energia: Array(8).fill({}), gelo: Array(5).fill({}) } };
  motor.juntaOTime = (_n, [s]) => ({
    dano: s.gelo === 5 ? 110 : 100, area: 100 * ((s.fogo >= 4 ? 0.18 : 0) +
      (s.energia >= 5 ? 0.12 : 0) + (s.energia >= 8 ? 0.15 : 0)),
    velocidade: 1, dano_com_frenesi: 0, vida: 1000, passa: 1,
    cura: 0, cura_fora: 1, andar: 1, moedas: 0
  });
  motor.timeDe = (n, state) => motor.juntaOTime(n, [state.herois.Sorcerer.nos]);
  motor.ritmoDaFase = () => ({ segundos_por_fase: 20, ondas: 1, fases: 1 });
  const { result } = await f.run({ action: 'simulate', build: 'hunt-damage' });
  assert.equal(result.heroes[0].target.fogo, 4);
  assert.equal(result.heroes[0].target.energia, 7);
  assert.equal(result.heroes[0].target.gelo, 5);
});

function fixture() {
  const branches = { solo: [{ nome: 'Individual' }], grupo: [{ nome: 'Grupo' }], hunt: [{ nome: 'Viagem' }] };
  const nos = { solo: 1, grupo: 0, hunt: 0 };
  const commands = [];
  const game = {
    N: { arvore: { nos: { Knight: branches, Paladin: branches, Monk: branches }, teto_de_velocidade: 7, teto_de_andar: 2 },
      fases: { por_regiao: 10 }, frenesi: { maximo: 100, multiplicador_cheia: 2 },
      grupo: { vida_do_monstro_por_heroi_a_mais: 0.8 }, ondas: { andar_entre_ondas_s: 1 },
      heroi: { cura_fora_da_luta_por_s: 0.05 } },
    e: { herois: { Knight: { nos: { ...nos } }, Paladin: { nos: { ...nos } }, Monk: { nos: { ...nos }, usada: true } },
      elenco: ['Knight', 'Paladin'], fase: { atual: 72 }, frenesi: 0, conta: { moedas: 10 } },
    v: { em_campo: ['Knight', 'Paladin'], herois: { Knight: { pontos: 1 }, Paladin: { pontos: 1 }, Monk: { pontos: 1 } },
      ritmo: { bonus_de_moedas: 0 }, time: { moedas: 0 } },
    cmd(command) {
      commands.push(command);
      if (command.tipo === 'trocar_heroi') {
        this.e.elenco[command.espaco] = command.vocacao;
        this.v.em_campo = [...this.e.elenco];
        return { ok: true };
      }
      const nos = this.e.herois[command.vocacao].nos;
      if (command.tipo === 'refazer_arvore') nos.solo = nos.grupo = nos.hunt = 0;
      if (command.tipo === 'gastar_ponto') nos[command.ramo]++;
      return { ok: true };
    }
  };
  const motor = {
    statsDaFase: () => ({ vida_do_monstro: 100000 }), bossDaFase: () => [10, 2],
    ritmoDaFase: (_numbers, time) => ({
      segundos_por_fase: 20 * 100000 / (time.dano * (1 + (time.area || 0)) * time.andar),
      ondas: 10, fases: 1
    }),
    visao(_numbers, _config, state) {
      return { herois: Object.fromEntries(state.elenco.map(name => [name, { stats: state.herois[name].nos }])) };
    },
    juntaOTime(_numbers, sheets) {
      const sum = key => sheets.reduce((total, item) => total + item[key], 0);
      return { dano: 100000 + sum('solo') * 49000 + sum('grupo') * 50000, velocidade: 1, dano_com_frenesi: 0,
        vida: 100000, passa: 1 - sum('solo') * 0.1 - sum('grupo') * 0.2, cura: 0, cura_fora: 1,
        andar: 1 + sum('hunt') * 0.4, moedas: sum('hunt') * 0.3, herois: 2 };
    },
    timeDe(numbers, state) {
      const time = this.juntaOTime(numbers, state.elenco.map(name => state.herois[name].nos));
      if (state.elenco[1] === 'Monk') time.dano += 10000;
      return time;
    }
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game }, MotorRubiniIdle: motor } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } } };
  const run = request => vm.runInNewContext(skillsExpression('Conta', request), context);
  const simulate = async build => (await run({ action: 'simulate', build })).result;
  return { game, motor, commands, run, simulate, context };
}

test('personalizar por fase informa quando nenhuma distribuição é segura sem usar previsão de vitória', async () => {
  const f = fixture();
  f.game.e.fase.maxima = 130;
  f.game.N.grupo.dano_do_monstro_por_heroi_a_mais = 0.5;
  f.game.N.ondas.ondas_ate_o_boss = 8;
  f.game.v.golpe = { dura_s: 13, espera_total_s: 78, x: 2 };
  f.motor.ritmoDaFase = () => { throw new Error('Previsão de vitória indisponível.'); };
  f.motor.statsDaFase = (_n, phase) => ({ vida_do_monstro: 100000, monstros_por_onda_max: 4,
    dano_do_monstro_por_s: phase === 130 ? 1000000 : 1 });
  const request = { action: 'simulate', build: 'hunt-hybrid', targetPhase: 130 };
  const failed = await f.run(request);
  assert.equal(failed.ok, true);
  assert.equal(failed.result.unavailable, true);
  assert.ok(failed.result.minimumLife < 0);
  const viable = await f.run({ ...request, targetPhase: 129 });
  assert.equal(viable.result.after.safe, true);
  assert.equal(viable.result.cooldown, 65);
  assert.equal(f.commands.length, 0);
});

test('clear medido com Sustain calibra a fase e limita o risco da build mais rápida', async () => {
  const f = fixture();
  const { game, motor } = f;
  game.e.elenco = game.v.em_campo = Object.keys(sustain);
  game.e.herois = {};
  game.e.fase = { atual: 160, maxima: 160 };
  game.N.grupo.dano_do_monstro_por_heroi_a_mais = 0.5;
  game.N.ondas.ondas_ate_o_boss = 8;
  game.v.golpe = { dura_s: 13, espera_total_s: 78, x: 2 };
  for (const [hero, branches] of Object.entries(sustain)) {
    game.e.herois[hero] = { nos: { ...branches } };
    game.v.herois[hero] = { pontos: 14 };
    game.N.arvore.nos[hero] = Object.fromEntries(Object.entries(branches).map(([name, count]) =>
      [name, Array(count + 1).fill({})]));
  }
  motor.statsDaFase = () => ({ vida_do_monstro: 5000000, dano_do_monstro_por_s: 3900, monstros_por_onda_max: 5 });
  motor.juntaOTime = (_n, sheets) => ({
    dano: 400000 + sheets[0].furia * 25000, velocidade: 1, dano_com_frenesi: 0, area: 300000,
    vida: 500000, passa: 0.22 + Math.max(0, 8 - sheets[0].muralha) * 0.2, cura: 1900, cura_fora: 1,
    andar: 1.3, moedas: 0, herois: 3
  });
  const request = { action: 'simulate', build: 'hunt-hybrid', targetPhase: 160 };
  assert.equal((await f.run(request)).result.unavailable, true);
  const { result } = await f.run({ ...request, clearTimes: [715.2] });
  assert.equal(result.calibration.seconds, 715.2);
  assert.ok(result.after.clearSeconds < result.before.clearSeconds);
  assert.ok(result.after.minimumLife > 0);
  assert.ok(result.after.exposure <= result.before.exposure);
  assert.equal(result.heroes[0].target.muralha, 8);
  const center = result.levels.find(item => item.level === 0);
  assert.deepEqual(center.targets, result.heroes.map(item => item.target));
  for (const choice of result.levels) {
    assert.ok(choice.after.minimumLife > 0);
    choice.targets.forEach((target, index) => {
      assert.equal(Object.values(target).reduce((sum, points) => sum + points, 0), result.heroes[index].points);
    });
    if (choice.level < 0) assert.ok(choice.after.exposure < center.after.exposure);
    if (choice.level > 0) assert.ok(choice.after.clearSeconds < center.after.clearSeconds);
  }
  const build = clearBuildSnapshot(game);
  game.e.herois.Knight.nos = { muralha: 7, lamina: 6, furia: 1 };
  const historical = (await f.run({ ...request, clearRecords: [{ build, durationSeconds: 715.2 }] })).result;
  assert.equal(historical.calibration.source, 'recorded-build');
  assert.equal(historical.calibration.seconds, 715.2);
  assert.equal(historical.after.safe, true);
  f.context.__rubiniClearHistory = { game, combat: { phase: 160, build: clearBuildSnapshot(game), deaths: 0,
    fury: { samples: 8, min: 0.98 }, cooldown: { samples: 30, min: 0.94 } } };
  const live = (await f.run(request)).result;
  assert.equal(live.calibration.source, 'live-combat');
  assert.equal(live.calibration.riskFactor, 1.48);
  assert.ok(live.after.clearSeconds <= live.before.clearSeconds + 1e-8);
  assert.equal(f.commands.length, 0);
});

test('fase já liberada usa Sustain como referência provisória sem inventar um tempo observado', async () => {
  const f = fixture();
  const { game, motor } = f;
  game.e.elenco = game.v.em_campo = Object.keys(sustain);
  game.e.herois = {};
  game.e.fase = { atual: 160, maxima: 172 };
  game.N.grupo.dano_do_monstro_por_heroi_a_mais = 0.5;
  game.N.ondas.ondas_ate_o_boss = 8;
  game.v.golpe = { dura_s: 13, espera_total_s: 78, x: 2 };
  for (const [hero, branches] of Object.entries(sustain)) {
    game.e.herois[hero] = { nos: { ...branches } };
    game.v.herois[hero] = { pontos: 14 };
    game.N.arvore.nos[hero] = Object.fromEntries(Object.entries(branches).map(([name, count]) =>
      [name, Array(count + 1).fill({})]));
  }
  motor.juntaOTime = () => ({ dano: 400000, velocidade: 1, dano_com_frenesi: 0, area: 300000,
    vida: 500000, passa: 0.22, cura: 1900, cura_fora: 1, andar: 1.3, moedas: 0, herois: 3 });
  motor.statsDaFase = () => ({ vida_do_monstro: 5000000, dano_do_monstro_por_s: 3900, monstros_por_onda_max: 5 });
  const { result } = await f.run({ action: 'simulate', build: 'hunt-hybrid', targetPhase: 160 });
  assert.equal(result.calibration.source, 'assumed-sustain');
  assert.equal(result.calibration.seconds, undefined);
  assert.equal(result.after.safe, true);
});

test('hunt por dano considera bônus de área ao comparar distribuições', async () => {
  const f = fixture();
  const combine = f.motor.juntaOTime.bind(f.motor);
  f.motor.juntaOTime = (numbers, sheets) => {
    const time = combine(numbers, sheets);
    const sum = key => sheets.reduce((total, sheet) => total + sheet[key], 0);
    return { ...time, dano: 100000 + sum('grupo') * 10000,
      area: sum('solo') * 0.5, andar: 1, moedas: 0 };
  };
  const hunt = await f.simulate('hunt-damage');
  assert.ok(hunt.heroes.every(hero => hero.target.solo === 1));
  assert.equal(hunt.after.area, 1);
  const boss = await f.simulate('boss-damage');
  assert.ok(boss.heroes.every(hero => hero.target.grupo === 1));
});

test('compara a party inteira e prioriza 50 mil de bônus coletivo sobre 49 mil individuais', async () => {
  const f = fixture();
  for (const build of ['boss-damage', 'boss-defense', 'hunt-defense']) {
    const result = await f.simulate(build);
    assert.equal(result.tested, 9);
    for (const item of result.heroes) assert.equal(item.target.grupo, 1, build);
    assert.equal(result.before.dps, 198000);
    assert.deepEqual(Array.from(result.lineup), ['Knight', 'Paladin']);
  }
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.game.e.elenco, ['Knight', 'Paladin']);
});

test('Hunt Dano aceita mudança de fase e do banco, mas identifica alterações na party ativa', async () => {
  const f = fixture();
  const plan = await f.simulate('hunt-damage');
  const quote = () => f.run({ action: 'quote', plan });
  f.game.e.fase.atual++;
  f.game.e.herois.Monk.level = 2;
  assert.equal((await quote()).ok, true);
  f.game.e.herois.Knight.equip = [1];
  assert.match((await quote()).reason, /equipamento.*Knight/);
  delete f.game.e.herois.Knight.equip;
  f.game.e.herois.Paladin.nos.solo = 0;
  assert.match((await f.run({ action: 'apply', plan })).reason, /habilidades de Paladin/);
  assert.deepEqual(f.commands, []);
});

test('refaz a party ativa, sem custo, e recusa uma simulação desatualizada', async () => {
  const f = fixture();
  const plan = await f.simulate('boss-damage');
  const quote = await f.run({ action: 'quote', plan });
  assert.equal(quote.count, 4);
  assert.equal(f.commands.length, 0);
  f.game.e.fase.atual++;
  assert.equal((await f.run({ action: 'apply', plan })).ok, false);
  assert.equal(f.commands.length, 0);
  f.game.e.fase.atual--;
  assert.equal((await f.run({ action: 'apply', plan })).ok, true);
  assert.deepEqual(f.commands.map(c => [c.tipo, c.vocacao, c.ramo]), [
    ['refazer_arvore', 'Knight', undefined], ['gastar_ponto', 'Knight', 'grupo'],
    ['refazer_arvore', 'Paladin', undefined], ['gastar_ponto', 'Paladin', 'grupo']
  ]);
  assert.equal(f.game.e.conta.moedas, 10);
  assert.deepEqual(f.game.e.elenco, ['Knight', 'Paladin']);
});

test('só troca pelo banco após confirmação e verifica a formação antes de distribuir pontos', async () => {
  const f = fixture();
  const plan = await f.simulate('boss-damage');
  assert.equal(plan.suggestion.incoming, 'Monk');
  assert.equal(plan.suggestion.outgoing, 'Paladin');
  const request = { plan, swap: true };
  assert.equal((await f.run({ action: 'quote', ...request })).ok, true);
  assert.deepEqual(f.commands, []);
  f.game.v.grupo = { pode_trocar: false };
  assert.equal((await f.run({ action: 'apply', ...request })).ok, false);
  assert.deepEqual(f.commands, []);
  f.game.v.grupo.pode_trocar = true;
  assert.equal((await f.run({ action: 'apply', ...request })).ok, true);
  assert.equal(f.commands[0].tipo, 'trocar_heroi');
  assert.deepEqual(f.game.e.elenco, ['Knight', 'Monk']);
  assert.equal(f.game.e.herois.Paladin.nos.solo, 1);
  assert.equal(f.game.e.herois.Monk.nos.grupo, 1);
});
