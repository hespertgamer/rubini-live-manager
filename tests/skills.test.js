import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { skillsExpression } from '../src/skills.js';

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
  return { game, motor, commands, run, simulate };
}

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
