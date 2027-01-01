import { spendingSnapshot, spendingResult } from './spending.js';
import { clearBuildSnapshot } from './clear-build.js';

export const skillBuilds = ['boss-damage', 'boss-defense', 'hunt-damage', 'hunt-defense', 'sustain', 'hunt-hybrid'];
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

// Shared planner for the Utilities panel and every automatic Hunt.
export async function planSkillBuild(game, motor, { build, targetPhase, legacyMontage, legacyUnlocked = [], clearTimes = [], clearRecords = [], automatic = false, valid = () => true }) {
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
  // Preview the same Legacy montage that automatic Hunt activates before simulating.
  // Keep the original signature for validation when applying the plan.
  if (legacyMontage != null) {
    const legacy = state.legacy;
    if (!legacy || !Array.isArray(game.v.legacy?.montagens) ||
        !game.v.legacy.montagens.some(item => item.n === legacyMontage &&
          (item.em_uso || item.pode || legacyUnlocked.includes(item.n))))
      throw new Error('Montagem do Legacy indisponível para a simulação.');
    if ((legacy.montagem ?? 0) !== legacyMontage) {
      const previous = legacy.montagem ?? 0;
      const montages = Array.from({ length: 3 }, (_, index) => legacy.montagens?.[index] ?? null);
      const selected = montages[legacyMontage] || [];
      montages[previous] = legacy.acesas?.length ? legacy.acesas : null;
      montages[legacyMontage] = null;
      legacy.montagem = legacyMontage;
      legacy.montagens = montages;
      legacy.acesas = selected;
    }
  }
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
    const minimum = fixed ? sustainTarget(hero, 14, current, branches) : null;
    if (fixed) sustainTarget(hero, points, current, branches);
    const choices = allocations(branches, points).filter(target =>
      !minimum || Object.entries(minimum).every(([name, count]) => target[name] >= count));
    trees[hero] = { hero, points, current, rows, choices };
  }
  const phase = state.fase.atual;
  const hybrid = build === 'hunt-hybrid';
  if (hybrid && (!Number.isSafeInteger(targetPhase) || targetPhase < 1 ||
      !Number.isSafeInteger(state.fase.maxima) || targetPhase > state.fase.maxima))
    throw new Error('Escolha uma fase liberada no jogo.');
  const huntReference = hybrid ? targetPhase : 12 * N.fases.por_regiao + 1;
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
  const baseline = hybrid ? null : motor.ritmoDaFase(N, original, phase, frenzy);
  const enemy = hybrid ? motor.statsDaFase(N, targetPhase) : null;
  const bossFactors = hybrid ? motor.bossDaFase(N, targetPhase) : null;
  const activeWave = hybrid ? game.e.luta?.onda : null;
  const liveMonster = activeWave?.fase === phase && activeWave.tipo === 'comum' &&
    activeWave.monstros?.find(item => item.vida_max > 0);
  const currentSustain = hybrid && lineup.length === 3 && Object.entries(sustain).every(([hero, target]) =>
    lineup.includes(hero) && Object.entries(target).every(([branch, count]) => trees[hero].current[branch] >= count));
  const observations = hybrid ? globalThis.__rubiniHuntObservation : null;
  if (observations?.game === game && liveMonster) {
    observations.waveHealth ??= new Map();
    observations.waveHealth.set(phase, { hp: liveMonster.vida_max, extra: v.time.engrossa });
  }
  const observedWave = observations?.game === game ? observations.waveHealth?.get(targetPhase) : null;
  const currentWave = observations?.game === game ? observations.waveHealth?.get(phase) : null;
  const phaseHp = hybrid && targetPhase !== phase && currentWave ? motor.statsDaFase(N, phase).vida_do_monstro : null;
  const waveRatio = phaseHp > 0 ? currentWave.hp / phaseHp : null;
  const measured = observations?.game === game && observations.last?.build
    ? observations.rows?.filter(row => row.phase === targetPhase && row.build === observations.last.build) ?? [] : [];
  const runs = measured.filter(row => row.runs > 0 && row.runSeconds > 0);
  const recorded = clearTimes.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const measuredSeconds = runs.length ? runs.reduce((sum, row) => sum + row.runSeconds, 0) /
    runs.reduce((sum, row) => sum + row.runs, 0) : recorded[Math.floor(recorded.length / 2)];
  // A completed clear supplies a time reference, not a measured life margin.
  // Compare cumulative exposure with Sustain and separately test the cooldown.
  const snapshot = hybrid ? clearBuildSnapshot(game) : null;
  const compatible = row => snapshot && row?.build?.context === snapshot.context &&
    lineup.every(hero => {
      const counts = row.build.skills?.[hero], branches = N.arvore.nos[hero];
      return counts && Object.keys(branches).every(key => Number.isSafeInteger(counts[key]) &&
        counts[key] >= 0 && counts[key] <= branches[key].length) &&
        Object.values(counts).reduce((a, b) => a + b, 0) <= trees[hero].points;
    });
  const groups = new Map();
  for (const row of clearRecords.filter(compatible)) {
    const key = JSON.stringify(row.build.skills);
    if (!groups.has(key)) groups.set(key, { build: row.build, times: [] });
    if (Number.isFinite(row.durationSeconds) && row.durationSeconds > 0) groups.get(key).times.push(row.durationSeconds);
  }
  const ranked = [...groups.values()].map(group => {
    group.times.sort((a, b) => a - b);
    return { ...group, median: group.times[Math.floor(group.times.length / 2)] ?? Infinity };
  }).sort((a, b) => a.median - b.median);
  const recordedBuild = ranked[0]?.build;
  const fallbackTimes = clearRecords.filter(row => !row.build).map(row => row.durationSeconds)
    .concat(recorded).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const observer = globalThis.__rubiniClearHistory;
  const liveCombat = hybrid && observer?.game === game && observer.combat?.phase === targetPhase &&
    JSON.stringify(observer.combat.build) === JSON.stringify(snapshot) ? observer.combat : null;
  const healthyCombat = combat => combat && !combat.deaths && combat.fury?.samples >= 4 &&
    combat.cooldown?.samples >= 12 && Number.isFinite(combat.fury.min) && Number.isFinite(combat.cooldown.min) &&
    Math.min(combat.fury.min, combat.cooldown.min) >= 0.7;
  const currentBuildMatches = build => build && lineup.every(hero =>
    JSON.stringify(build.skills?.[hero]) === JSON.stringify(snapshot?.skills?.[hero]));
  const liveHealthy = healthyCombat(liveCombat);
  let referenceTime, referenceSkills, referenceSource, referenceSeconds;
  let referenceCombat;
  if (liveHealthy) {
    referenceSkills = snapshot.skills;
    referenceSource = 'live-combat';
    referenceCombat = liveCombat;
    const times = clearRecords.filter(row => compatible(row) && currentBuildMatches(row.build))
      .map(row => row.durationSeconds).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    referenceSeconds = times[Math.floor(times.length / 2)];
  } else if (hybrid && recordedBuild) {
    referenceSkills = recordedBuild.skills;
    referenceSeconds = Number.isFinite(ranked[0].median) ? ranked[0].median : undefined;
    referenceSource = 'recorded-build';
    referenceCombat = clearRecords.find(row => compatible(row) &&
      JSON.stringify(row.build.skills) === JSON.stringify(recordedBuild.skills) && healthyCombat(row.combat))?.combat;
  } else if (currentSustain && measuredSeconds > 0 && !measured.some(row => row.deaths > 0)) {
    referenceSkills = Object.fromEntries(lineup.map(hero => [hero, trees[hero].current]));
    referenceSeconds = measuredSeconds;
    referenceSource = runs.length ? 'session' : 'history';
  } else if (hybrid && lineup.length === 3 && Object.keys(sustain).every(hero =>
    lineup.includes(hero) && trees[hero].points >= 14) && (fallbackTimes.length || targetPhase < state.fase.maxima)) {
    referenceSkills = Object.fromEntries(lineup.map(hero => [hero, sustainTarget(hero, trees[hero].points,
      trees[hero].current, N.arvore.nos[hero])]));
    referenceSeconds = fallbackTimes[Math.floor(fallbackTimes.length / 2)];
    referenceSource = 'assumed-sustain';
  }
  if (referenceSkills) {
    const saved = lineup.map(hero => state.herois[hero].nos);
    lineup.forEach(hero => { state.herois[hero].nos = referenceSkills[hero]; });
    referenceTime = motor.timeDe(N, state);
    lineup.forEach((hero, index) => { state.herois[hero].nos = saved[index]; });
  }
  let reference;
  const slots = hybrid && N.ondas.cabem_na_faixa?.find(row => row.tamanho === enemy.tamanho);
  const furyDuration = v.golpe?.dura_s;
  const furyCycle = v.golpe?.espera_total_s;
  const furyShare = furyDuration > 0 && furyCycle >= furyDuration ? furyDuration / furyCycle : 0;
  const furyBoost = 1 + furyShare * ((v.golpe?.x ?? N.presenca?.golpe_x ?? 1) - 1);
  const cooldown = furyShare ? furyCycle - furyDuration : 0;
  if (hybrid && ![enemy.vida_do_monstro, enemy.dano_do_monstro_por_s, enemy.monstros_por_onda_max,
    bossFactors[0], bossFactors[1], N.grupo.dano_do_monstro_por_heroi_a_mais].every(Number.isFinite))
    throw new Error('O jogo ainda não forneceu os dados de combate da fase selecionada.');
  const extra = original.engrossa ?? lineup.length - 1;
  const duration = boss ? motor.statsDaFase(N, phase).vida_do_monstro *
    (1 + N.grupo.vida_do_monstro_por_heroi_a_mais * extra) * motor.bossDaFase(N, phase)[0] / dps(original)
    : baseline?.segundos_por_fase;
  const walkSpeed = (N.ondas.andar_sempre_x || 1) *
    (1 + frenzy * ((N.frenesi.andar_cheia ?? N.frenesi.multiplicador_cheia) - 1));
  const waves = baseline?.fases > 0 ? baseline.ondas / baseline.fases : 1;
  const walkTime = boss || hybrid ? 0 : Math.min(duration, waves * N.ondas.andar_entre_ondas_s /
    (walkSpeed * Math.min(original.andar, N.arvore.teto_de_andar ?? Infinity)));
  const assess = time => {
    const estimate = hybrid ? hybridClear(time) : null;
    const healing = time.cura * (estimate?.combatSeconds ?? (duration - walkTime)) +
      N.heroi.cura_fora_da_luta_por_s * time.cura_fora * time.vida * (estimate?.walkSeconds ?? walkTime);
    return {
      ...(hybrid ? estimate : { clearSeconds: clearTime(time) }),
      dps: dps(time), area: Number.isFinite(time.area) ? time.area : 0,
      resistance: (time.vida + healing) / time.passa,
      life: time.vida, reduction: 1 - time.passa, healing: time.cura,
      walk: Math.min(time.andar, N.arvore.teto_de_andar ?? Infinity), coins: 1 + bonus + time.moedas,
      xp: 1 + xpBonus + (time.xp ?? 0),
      partyCoins: time.moedas, legacyCoins: v.legacy?.soma?.moedas ?? 0
    };
  };
  const before = assess(original);
  if (referenceTime) {
    const baseline = hybridClear(referenceTime);
    if (baseline.clearSeconds > 0 && Number.isFinite(baseline.exposure)) {
      reference = { exposure: baseline.exposure, cooldownRisk: baseline.cooldownRisk,
        scale: referenceSeconds > 0 ? referenceSeconds / baseline.clearSeconds : 1,
        seconds: referenceSeconds, source: referenceSource,
        // Measured health headroom allows a bounded increase in offensive risk.
        riskFactor: referenceCombat ? 1 + Math.min(0.5, Math.max(0, Math.min(
          referenceCombat.fury.min, referenceCombat.cooldown.min) - 0.7) * 2) : 1,
        combat: referenceCombat && { fury: referenceCombat.fury.min, cooldown: referenceCombat.cooldown.min } };
    }
    Object.assign(before, hybridClear(original));
  }
  function hybridClear(time) {
    const extra = time.engrossa ?? lineup.length - 1;
    const hp = enemy.vida_do_monstro * (1 + N.grupo.vida_do_monstro_por_heroi_a_mais * extra);
    const incoming = enemy.dano_do_monstro_por_s * (1 + N.grupo.dano_do_monstro_por_heroi_a_mais * extra) * time.passa;
    const count = enemy.monstros_por_onda_max;
    const visible = Math.min(count, (lineup.length > 1 ? slots?.grupo : slots?.um_heroi) ?? count);
    const monsterHp = observedWave?.extra === extra && observedWave.hp > 0 ? observedWave.hp :
      targetPhase === phase && liveMonster ? liveMonster.vida_max :
      waveRatio > 0 && currentWave.extra === extra ? enemy.vida_do_monstro * waveRatio : hp;
    const attack = dps(time);
    const area = Math.max(0, time.area || 0) * attack / time.dano;
    let waveSeconds = 0, waveLoss = 0, peakLoss = 0;
    for (let remaining = count; remaining > 0; remaining--) {
      const attackers = Math.min(remaining, visible);
      const seconds = monsterHp / (attack + area * (attackers - 1));
      waveSeconds += seconds;
      waveLoss += (incoming * attackers - time.cura) * seconds;
      peakLoss = Math.max(peakLoss, waveLoss);
    }
    const bossSpeed = 1 + frenzy * ((N.frenesi.no_boss_cheia ?? multiplier) - 1);
    const bossAttack = time.dano * (1 + time.dano_com_frenesi * frenzy) *
      Math.min(N.arvore.teto_de_velocidade, Math.max(bossSpeed, time.velocidade * bossSpeed));
    const bossSeconds = hp * bossFactors[0] / bossAttack;
    const ordinaryWaves = 2 * (N.ondas.hordas?.por_metade ?? N.ondas.ondas_ate_o_boss - 1);
    const walk = N.ondas.andar_entre_ondas_s / (walkSpeed * Math.min(time.andar, N.arvore.teto_de_andar ?? Infinity));
    const champion = N.ondas.hordas?.campeao;
    const championSeconds = champion ? bossSeconds * champion.vida_do_boss_x : 0;
    const walkSeconds = (ordinaryWaves + 1 + Number(!!champion)) * walk;
    const combatSeconds = ordinaryWaves * waveSeconds + championSeconds + bossSeconds;
    // Estimate the largest loss during a cooldown and the accumulated loss
    // over a clear with the normal Fury cycle. Walks recover life up to its cap.
    const recovery = N.heroi.cura_fora_da_luta_por_s * time.cura_fora * time.vida * walk;
    const championLoss = champion ? (incoming * bossFactors[1] * champion.dano_do_boss_x - time.cura) * championSeconds : 0;
    const bossLoss = (incoming * bossFactors[1] - time.cura) * bossSeconds;
    const window = furyShare ? cooldown : combatSeconds + walkSeconds;
    const wavesInWindow = Math.min(ordinaryWaves, Math.ceil(window / (waveSeconds + walk)));
    const wavePeak = Math.min(peakLoss, Math.max(0, incoming * visible - time.cura) * window);
    const waveRisk = wavePeak + Math.max(0, wavesInWindow - 1) * Math.max(0, waveLoss - recovery);
    const bossRisk = Math.max(0, bossLoss) * Math.min(1, window / bossSeconds);
    const championRisk = championSeconds ? Math.max(0, championLoss) * Math.min(1, window / championSeconds) : 0;
    const accumulated = (ordinaryWaves - 1) * Math.max(0, waveLoss / furyBoost - recovery);
    const beforeChampion = Math.max(0, accumulated + waveLoss / furyBoost - recovery);
    const beforeBoss = Math.max(0, beforeChampion + championLoss / furyBoost - recovery);
    const cycleRisk = Math.max(accumulated + peakLoss / furyBoost, beforeChampion + championLoss / furyBoost,
      beforeBoss + bossLoss / furyBoost);
    const cooldownRisk = Math.max(waveRisk, championRisk, bossRisk);
    const exposure = Math.max(cooldownRisk, cycleRisk) / time.vida;
    const rawLife = time.vida - (reference ? cooldownRisk : Math.max(cooldownRisk, cycleRisk));
    const minimumLife = reference && rawLife <= 0 ? null : rawLife;
    const clearSeconds = (walkSeconds + combatSeconds / furyBoost) * (reference?.scale ?? 1);
    const safe = Number.isFinite(clearSeconds) && clearSeconds > 0 && (reference
      ? exposure <= reference.exposure * reference.riskFactor + 1e-9 &&
        cooldownRisk <= reference.cooldownRisk * reference.riskFactor + 1e-9
      : minimumLife > 0);
    return { clearSeconds, cooldownSeconds: (walkSeconds + combatSeconds) * (reference?.scale ?? 1), minimumLife, combatSeconds, walkSeconds,
      exposure, cooldownRisk, safe };
  }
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
  // Cache each hero's stats once per distribution. The game combines these
  // sheets with the actual group auras, positions and attack speed.
  const options = [];
  for (const hero of lineup) {
    const { choices, current } = trees[hero];
    const candidates = [];
    for (const target of choices) {
      state.herois[hero].nos = target;
      const stats = { ...motor.visao(N, config, state).herois[hero].stats };
      // visao() already adds the front-position bonus to the first hero.
      // juntaOTime() adds it itself, so restore the raw combat sheet here.
      if (lineup.length > 1 && hero === lineup[0] && N.posicao && Number.isFinite(stats.frente))
        stats.frente -= N.posicao.frente_a_mais;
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
  // Retain only the fastest distribution per risk interval for the manual slider.
  const alternatives = hybrid && !automatic ? new Map() : null;
  let best, tested = 0, nearest = null;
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
      if (++tested % 4000 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!valid()) return false;
      }
      if (alternatives && after.minimumLife > 0 && after.clearSeconds > 0 &&
          Number.isFinite(after.clearSeconds) && Number.isFinite(after.exposure)) {
        // With no projected loss, distinguish defensive choices by resistance.
        const bucket = after.exposure === 0 ? -Math.floor(Math.log1p(after.resistance) * 100) :
          Math.floor(after.exposure * 100);
        const previous = alternatives.get(bucket);
        if (!previous || after.clearSeconds < previous.after.clearSeconds)
          alternatives.set(bucket, { after, targets: [...selected] });
      }
      if (hybrid && !after.safe) {
        if (Number.isFinite(after.minimumLife) && (!nearest || after.minimumLife > nearest.minimumLife)) nearest = after;
        continue;
      }
      const value = score(after);
      if (!Number.isFinite(value)) throw new Error('Rendimento da party indisponível.');
      const conditional = !frenzy && build.endsWith('damage') ? (time.dano_com_frenesi ?? 0) : 0;
      const tolerance = 1e-10 * Math.max(1, Math.abs(value));
      const tied = best && Math.abs(value - best.value) <= tolerance;
      // Equal primary scores still benefit from faster group clearing.
      const damage = hybrid ? -after.cooldownSeconds : build === 'hunt-damage' ? after.dps : -after.clearSeconds;
      const resistance = build === 'hunt-damage' ? after.resistance : 0;
      const area = build === 'hunt-damage' ? after.area : 0;
      const rank = [-conditional, damage, area, resistance, -total];
      const previousRank = best && [-best.conditional, best.damage, best.area, best.resistance, -best.changes];
      const different = previousRank && rank.findIndex((part, i) => part !== previousRank[i]);
      const betterTie = different >= 0 && rank[different] > previousRank[different];
      if (!best || value > best.value + tolerance || (tied && betterTie))
        best = { value, after, conditional, damage, area, resistance, changes: total, targets: [...selected] };
    }
  }
  if (await compare(0, 0) === false) return null;
  if (!best) return { build, lineup, tested, referencePhase: huntReference, perEpisode: N.fases.por_regiao,
    unavailable: true, cooldown, minimumLife: nearest?.minimumLife };
  const heroes = lineup.map((hero, index) => include(hero, best.targets[index]));
  let levels;
  if (alternatives) {
    const ordered = [...alternatives.values()].sort((a, b) => a.after.exposure - b.after.exposure);
    const defensive = [], offensive = [];
    for (const candidate of ordered) {
      const { exposure, clearSeconds, cooldownRisk } = candidate.after;
      const moreDefensive = exposure < best.after.exposure ||
        (exposure === 0 && best.after.exposure === 0 && candidate.after.resistance > best.after.resistance);
      if (moreDefensive && cooldownRisk <= best.after.cooldownRisk &&
          clearSeconds > best.after.clearSeconds && candidate.after.safe) {
        if (!defensive.length || clearSeconds < defensive.at(-1).after.clearSeconds) defensive.push(candidate);
      } else if (exposure > best.after.exposure && clearSeconds < best.after.clearSeconds &&
          (!offensive.length || clearSeconds < offensive.at(-1).after.clearSeconds)) {
        offensive.push(candidate);
      }
    }
    // Preserve the calibrated result at zero and space the remaining choices evenly.
    levels = [{ level: 0, after: best.after, targets: best.targets }];
    for (const [direction, choices] of [[-1, defensive.reverse()], [1, offensive]]) {
      const count = Math.min(5, choices.length);
      for (let step = 1; step <= count; step++) {
        const index = Math.ceil(step * choices.length / count) - 1;
        levels.push({ level: direction * step, ...choices[index] });
      }
    }
  }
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
        if (hybrid && !after.safe) continue;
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
    phase, referencePhase: huntReference, perEpisode: N.fases.por_regiao,
    ...(legacyMontage != null && { legacyMontage, legacyNeedsSwitch: (game.e.legacy?.montagem ?? 0) !== legacyMontage }),
    ...(hybrid && { cooldown }),
    ...(levels && { levels }),
    ...(reference && { calibration: { seconds: reference.seconds, source: reference.source,
      combat: reference.combat, riskFactor: reference.riskFactor,
      skills: referenceSkills, ...((referenceSource === 'recorded-build' || referenceSource === 'live-combat') &&
        { legacy: referenceSource === 'live-combat' ? snapshot.legacy : recordedBuild.legacy }) } }) };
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
    try { return { ok: true, result: await planSkillBuild(game, motor, request) }; }
    catch (error) { return { ok: false, reason: error.message }; }
  }
  if (request.action !== 'apply') return applySkillPlan(game, request, connected);
  if (window.__rubiniManualSkills) return { ok: false, reason: 'Já existe uma aplicação em andamento.' };
  window.__rubiniManualSkills = true;
  try {
    const deadline = Date.now() + 15000;
    while (window.__rubiniUpgrade?.skillPending && connected() && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 100));
    if (window.__rubiniUpgrade?.skillPending || !connected())
      return { ok: false, reason: 'Aguarde a automação de habilidades terminar e tente novamente.' };
    return await applySkillPlan(game, request, connected);
  } finally { delete window.__rubiniManualSkills; }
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
  const stale = reason => ({ ok: false, reason: reason + ' Simule novamente.' });
  if (game.v.em_campo.length !== lineup.length ||
      lineup.some((hero, index) => game.v.em_campo[index] !== hero))
    return stale('A formação mudou.');
  // Hunt Dano always optimizes the same reference phase. Only a proposed
  // substitution depends on a reserve hero's current build.
  const huntDamage = plan.build === 'hunt-damage';
  if (!huntDamage && game.e.fase.atual !== plan.phase) return stale('A fase mudou.');
  const names = [...plan.lineup, ...plan.bench];
  const [legacy, saved] = JSON.parse(plan.signature);
  const [liveLegacy, live] = JSON.parse(partySignature(game.e, names));
  if (JSON.stringify(legacy) !== JSON.stringify(liveLegacy)) return stale('O Legacy Board mudou.');
  for (const [index, hero] of names.entries()) {
    if (huntDamage && !lineup.includes(hero) && hero !== swap?.incoming) continue;
    const [level, equip, outfit, tree] = saved[index];
    const [newLevel, newEquip, newOutfit, newTree] = live[index];
    if (level !== newLevel) return stale('O nível de ' + hero + ' mudou.');
    if (JSON.stringify(equip) !== JSON.stringify(newEquip) || outfit !== newOutfit)
      return stale('O equipamento ou a aparência de ' + hero + ' mudou.');
    if (JSON.stringify(tree) !== JSON.stringify(newTree)) return stale('As habilidades de ' + hero + ' mudaram.');
  }
  if (!matches()) return stale('Os pontos disponíveis ou a conexão com a conta mudaram.');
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
  const clearBuildSnapshot = ${clearBuildSnapshot};
  const spendingResult = ${spendingResult};
  const skillBuilds = ${JSON.stringify(skillBuilds)};
  const sustain = ${JSON.stringify(sustain)};
  const readSkillCounts = ${readSkillCounts};
  const sustainTarget = ${sustainTarget};
  const partySignature = ${partySignature};
  const allocations = ${allocations};
  const planSkillBuild = ${planSkillBuild};
  const applySkillPlan = ${applySkillPlan};`;

export const skillsExpression = (nickname, request) => `(() => {
  ${skillHelpers}
  return (${skillsBridge})(${JSON.stringify(nickname)}, ${JSON.stringify(request)});
})()`;
