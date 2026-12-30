import { spendingSnapshot, spendingResult } from './spending.js';

export const skillBuilds = ['boss-damage', 'boss-defense', 'hunt-damage', 'hunt-defense', 'sustain'];
export const sustain = {
  Knight: { muralha: 8, lamina: 6, furia: 0 },
  Druid: { cura: 8, terra: 0, companheiro: 6 },
  Sorcerer: { fogo: 0, energia: 6, gelo: 8 }
};

// The game exposes skill counts as non-enumerable properties.
function readSkillCounts(nodes, branches) {
  return Object.fromEntries(Object.getOwnPropertyNames(branches || {}).sort().map(name => [name, nodes?.[name]]));
}

function sustainTarget(hero, points, current, branches) {
  const target = { ...sustain[hero] };
  const names = Object.keys(target);
  if (!Number.isSafeInteger(points) || points < 14 ||
      names.length !== Object.keys(branches).length ||
      names.some(name => !branches[name] || target[name] > branches[name].length))
    throw new Error('A build Sustain exige os três ramos originais e pelo menos 14 pontos por herói.');
  let remaining = points - 14;
  // Keep already invested surplus points where possible.
  for (const name of names) {
    const extra = Math.min(remaining, Math.max(0, current[name] - target[name]));
    target[name] += extra;
    remaining -= extra;
  }
  for (const name of names) {
    const extra = Math.min(remaining, branches[name].length - target[name]);
    target[name] += extra;
    remaining -= extra;
  }
  if (remaining) throw new Error('Os pontos excedem a capacidade da árvore de habilidades.');
  return target;
}

function partySignature(state, names, includeTrees = true) {
  return JSON.stringify([state.legacy, names.map(name => {
    const { level, equip, outfit_ativa, nos } = state.herois[name];
    return [level, equip, outfit_ativa, includeTrees ? readSkillCounts(nos, nos) : null];
  })]);
}

export function allocations(branches, points) {
  const names = Object.keys(branches);
  const capacity = names.reduce((sum, name) => sum + branches[name].length, 0);
  if (!Number.isSafeInteger(points) || points < 0 || points > capacity || !names.length)
    throw new Error('Quantidade de pontos inválida.');
  const choices = [], allocation = {};
  function visit(index, remaining) {
    if (index === names.length) {
      if (!remaining) choices.push({ ...allocation });
      return;
    }
    const name = names[index];
    for (let count = 0; count <= Math.min(remaining, branches[name].length); count++) {
      allocation[name] = count;
      visit(index + 1, remaining - count);
    }
  }
  visit(0, points);
  return choices;
}

export async function simulateSkills(game, motor, { build, automatic = false, valid = () => true }) {
  const { N, v, config } = game;
  const state = JSON.parse(JSON.stringify(game.e));
  const lineup = [...v.em_campo];
  const fixed = build === 'sustain';
  const bench = automatic || fixed ? [] : Object.keys(state.herois).filter(hero => !lineup.includes(hero) && state.herois[hero].usada);
  for (const hero of [...lineup, ...bench]) {
    state.herois[hero].nos = readSkillCounts(game.e.herois[hero].nos, N.arvore.nos[hero]);
  }
  const signature = partySignature(state, [...lineup, ...bench]);
  if (!skillBuilds.includes(build)) throw new Error('Escolha uma build válida.');
  if (fixed && (lineup.length !== 3 || !Object.keys(sustain).every(hero => lineup.includes(hero))))
    throw new Error('A build Sustain exige Knight, Druid e Sorcerer na party.');
  const trees = {};
  for (const hero of [...lineup, ...bench]) {
    const branches = N.arvore.nos[hero];
    const points = v.herois[hero].pontos;
    const current = { ...state.herois[hero].nos };
    if (Object.keys(branches).some(name => !Number.isSafeInteger(current[name]) ||
        current[name] < 0 || current[name] > branches[name].length))
      throw new Error('A árvore de habilidades ainda está carregando.');
    const rows = Object.entries(branches).map(([name, nodes]) => ({
      name, nodes: nodes.map(node => ({ name: node.nome, effects: node.efeitos ||
        (lineup.length > 1 ? node.em_grupo : node.sozinho) || {} }))
    }));
    trees[hero] = { hero, points, current, rows,
      choices: fixed ? [sustainTarget(hero, points, current, branches)] : allocations(branches, points) };
  }
  const phase = state.fase.atual;
  const huntReference = 12 * N.fases.por_regiao + 1;
  // Conditional bonuses only contribute while Berserker is active in the game.
  const frenzy = v.frenesi?.do_presente && N.frenesi.multiplicador_cheia > 1
    ? (v.frenesi.multiplicador - 1) / (N.frenesi.multiplicador_cheia - 1)
    : v.frenesi?.ligado ? (v.frenesi.fracao ?? 1) : 0;
  const boss = build.startsWith('boss-');
  const multiplier = boss ? N.frenesi.no_boss_cheia ?? N.frenesi.multiplicador_cheia : N.frenesi.multiplicador_cheia;
  const speed = 1 + frenzy * (multiplier - 1);
  const bonus = v.ritmo.bonus_de_moedas - v.time.moedas;
  const xpBonus = Number.isFinite(v.ritmo.bonus_de_xp) ? v.ritmo.bonus_de_xp - (v.time.xp ?? 0) : 0;
  const original = motor.timeDe(N, state);
  const dps = time => time.dano * (1 + time.dano_com_frenesi * frenzy) *
    Math.min(N.arvore.teto_de_velocidade, Math.max(speed, time.velocidade * speed));
  const baseline = motor.ritmoDaFase(N, original, phase, frenzy);
  const extra = original.engrossa ?? lineup.length - 1;
  const duration = boss ? motor.statsDaFase(N, phase).vida_do_monstro *
    (1 + N.grupo.vida_do_monstro_por_heroi_a_mais * extra) * motor.bossDaFase(N, phase)[0] / dps(original)
    : baseline.segundos_por_fase;
  const walkSpeed = (N.ondas.andar_sempre_x || 1) *
    (1 + frenzy * ((N.frenesi.andar_cheia ?? N.frenesi.multiplicador_cheia) - 1));
  const waves = baseline.fases > 0 ? baseline.ondas / baseline.fases : 1;
  const walkTime = boss ? 0 : Math.min(duration, waves * N.ondas.andar_entre_ondas_s /
    (walkSpeed * Math.min(original.andar, N.arvore.teto_de_andar ?? Infinity)));
  const assess = time => {
    const healing = time.cura * (duration - walkTime) +
      N.heroi.cura_fora_da_luta_por_s * time.cura_fora * time.vida * walkTime;
    return {
      ...(build === 'hunt-damage' && { clearSeconds: clearTime(time) }),
      dps: dps(time), area: Number.isFinite(time.area) ? time.area : 0,
      resistance: (time.vida + healing) / time.passa,
      life: time.vida, reduction: 1 - time.passa, healing: time.cura,
      walk: Math.min(time.andar, N.arvore.teto_de_andar ?? Infinity), coins: 1 + bonus + time.moedas,
      xp: 1 + xpBonus + (time.xp ?? 0),
      partyCoins: time.moedas, legacyCoins: v.legacy?.soma?.moedas ?? 0
    };
  };
  const before = assess(original);
  function clearTime(time) {
    const { dura_s: duration, espera_total_s: cycle } = v.golpe || {};
    const fury = duration > 0 && cycle >= duration ? duration / cycle : 0;
    return motor.ritmoDaFase(N, time, huntReference, frenzy, fury).segundos_por_fase;
  }
  const score = stats => {
    if (build.endsWith('defense')) return stats.resistance;
    if (boss) return stats.dps;
    return -stats.clearSeconds;
  };
  const include = (hero, target) => {
    const { points, rows, current } = trees[hero];
    return { hero, points, rows, current, target };
  };
  if (fixed) {
    const heroes = lineup.map(hero => include(hero, trees[hero].choices[0]));
    for (const { hero, target } of heroes) state.herois[hero].nos = target;
    return { build, lineup, heroes, before, after: assess(motor.timeDe(N, state)), tested: 1,
      suggestion: null, signature, bench, phase, perEpisode: N.fases.por_regiao };
  }
  // Cache each hero's stats once per distribution. The game combines these
  // sheets with the actual group auras, positions and attack speed.
  const options = [];
  for (const hero of lineup) {
    const { choices, current } = trees[hero];
    const candidates = [];
    for (const target of choices) {
      state.herois[hero].nos = target;
      const stats = motor.visao(N, config, state).herois[hero].stats;
      const changes = Object.keys(target).reduce((n, key) => n + Math.abs(current[key] - target[key]), 0);
      candidates.push({ stats, target, changes });
      if (candidates.length % 4 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!valid()) return null;
      }
    }
    state.herois[hero].nos = current;
    options.push(candidates);
  }
  const selected = [], sheets = [];
  let best, tested = 0;
  async function compare(index, changes) {
    for (const candidate of options[index]) {
      selected[index] = candidate.target;
      sheets[index] = candidate.stats;
      const total = changes + candidate.changes;
      if (index + 1 < options.length) {
        if (await compare(index + 1, total) === false) return false;
        continue;
      }
      const time = motor.juntaOTime(N, sheets);
      const after = assess(time);
      const value = score(after);
      if (!Number.isFinite(value)) throw new Error('Rendimento da party indisponível.');
      const conditional = !frenzy && build.endsWith('damage') ? (time.dano_com_frenesi ?? 0) : 0;
      const tolerance = 1e-10 * Math.max(1, Math.abs(value));
      const tied = best && Math.abs(value - best.value) <= tolerance;
      const damage = build === 'hunt-damage' ? after.dps : 0;
      if (!best || value > best.value + tolerance ||
          (tied && (conditional < best.conditional ||
            (conditional === best.conditional && (damage > best.damage ||
              (damage === best.damage && total < best.changes))))))
        best = { value, after, conditional, damage, changes: total, targets: [...selected] };
      if (++tested % 4000 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!valid()) return false;
      }
    }
  }
  if (await compare(0, 0) === false) return null;
  const heroes = lineup.map((hero, index) => include(hero, best.targets[index]));
  for (const { hero, target } of heroes) state.herois[hero].nos = target;
  // Compare one substitution at a time, retaining the other optimized trees.
  let suggestion = null;
  for (const incoming of bench) {
    for (const outgoing of lineup) {
      const slot = state.elenco.indexOf(outgoing);
      state.elenco[slot] = incoming;
      for (const target of trees[incoming].choices) {
        state.herois[incoming].nos = target;
        const after = assess(motor.timeDe(N, state));
        const value = score(after);
        if (value > (suggestion?.value ?? best.value) * (1 + 1e-10))
          suggestion = { incoming, outgoing, slot, after, value, improvement: value / best.value - 1,
            heroes: heroes.map(item => item.hero === outgoing ? include(incoming, target) : item) };
      }
      state.elenco[slot] = outgoing;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  return { build, lineup, heroes, before, after: best.after, tested, suggestion, signature, bench,
    phase, referencePhase: huntReference, perEpisode: N.fases.por_regiao };
}

export async function skillsBridge(nickname, request) {
  const frame = [...document.querySelectorAll('iframe')].find(item => {
    try {
      const url = new URL(item.src, location.href);
      return url.origin === 'https://rubini.live' && url.pathname === '/jogo/jogo.html';
    } catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  const motor = frame?.contentWindow?.MotorRubiniIdle;
  const connected = () => {
    const session = window.SITE?.estadoDaSessao?.();
    return location.origin === 'https://rubini.live' && /^\/jogos\/?$/.test(location.pathname) &&
      nickname && session?.logado && session.nick?.trim().toLowerCase() === nickname.toLowerCase() &&
      game && frame.contentWindow.RI.jogo === game && !game.parado;
  };
  if (!connected() || !motor?.timeDe || !game.v?.em_campo?.length)
    return { ok: false, reason: 'Conecte a conta ao jogo para simular as habilidades.' };
  if (request.action === 'simulate') {
    try { return { ok: true, result: await simulateSkills(game, motor, request) }; }
    catch (error) { return { ok: false, reason: error.message }; }
  }
  return applySkillPlan(game, request, connected);
}

async function applySkillPlan(game, request, connected) {
  const plan = request.plan;
  const swap = request.swap ? plan.suggestion : null;
  if (request.swap && !swap) return { ok: false, reason: 'Nenhuma troca disponível.' };
  const heroes = swap?.heroes || plan.heroes;
  const expected = new Map(heroes.map(item => [item.hero, { ...item.current }]));
  const lineup = [...plan.lineup];
  const matches = () => connected() && game.v.em_campo.length === lineup.length &&
    lineup.every((hero, index) => game.v.em_campo[index] === hero) &&
    heroes.every(({ hero, points }) => game.v.herois[hero].pontos === points &&
      Object.entries(expected.get(hero)).every(([name, count]) => game.e.herois[hero].nos[name] === count));
  if (!matches() || game.e.fase.atual !== plan.phase ||
      partySignature(game.e, [...plan.lineup, ...plan.bench]) !== plan.signature)
    return { ok: false, reason: 'A formação, a fase, o equipamento ou os pontos mudaram. Simule novamente.' };
  if (swap && (game.e.elenco[swap.slot] !== swap.outgoing || game.v.grupo?.pode_trocar === false))
    return { ok: false, reason: 'A troca está indisponível durante boss ou raid. Tente após o combate.' };
  const steps = [];
  if (swap) steps.push({ tipo: 'trocar_heroi', espaco: swap.slot, vocacao: swap.incoming });
  for (const { hero, current, target } of heroes) {
    const reset = Object.keys(target).some(name => target[name] < current[name]);
    if (reset) steps.push({ tipo: 'refazer_arvore', vocacao: hero });
    for (const [ramo, count] of Object.entries(target)) {
      for (let i = reset ? 0 : current[ramo]; i < count; i++)
        steps.push({ tipo: 'gastar_ponto', vocacao: hero, ramo });
    }
  }
  if (request.action === 'quote') return { ok: true, count: steps.length };
  if (request.action !== 'apply') return { ok: false, reason: 'Operação inválida.' };
  let completed = 0;
  const before = spendingSnapshot(game);
  try {
    for (const step of steps) {
      if (!matches()) throw new Error('A party mudou durante a aplicação.');
      let result = game.cmd(step, true);
      if (result?.pendente && typeof result.quandoChegar === 'function') {
        result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Resposta incerta do jogo.')), 12000);
          result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
        });
      }
      if (!result?.ok) throw new Error(result?.motivo || 'O jogo recusou a alteração.');
      const tree = expected.get(step.vocacao);
      if (step.tipo === 'trocar_heroi') lineup[lineup.indexOf(swap.outgoing)] = swap.incoming;
      else if (step.tipo === 'refazer_arvore') {
        for (const key of Object.keys(tree)) tree[key] = 0;
      } else tree[step.ramo]++;
      if (!matches()) throw new Error('O jogo ainda não confirmou a alteração.');
      completed++;
    }
    return { ok: true, completed, finances: spendingResult(before, game) };
  } catch (error) {
    return { ok: false, completed, finances: spendingResult(before, game), reason: error.message + ' Simule novamente para continuar.' };
  }
}

export const skillHelpers = `const spendingSnapshot = ${spendingSnapshot};
  const spendingResult = ${spendingResult};
  const skillBuilds = ${JSON.stringify(skillBuilds)};
  const sustain = ${JSON.stringify(sustain)};
  const readSkillCounts = ${readSkillCounts};
  const sustainTarget = ${sustainTarget};
  const partySignature = ${partySignature};
  const allocations = ${allocations};
  const simulateSkills = ${simulateSkills};
  const applySkillPlan = ${applySkillPlan};`;

export const skillsExpression = (nickname, request) => `(() => {
  ${skillHelpers}
  return (${skillsBridge})(${JSON.stringify(nickname)}, ${JSON.stringify(request)});
})()`;
