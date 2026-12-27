import { planEpisodeRoute } from './bestiary-route.js';
// Planning uses completed, individually measured runs. The last phase is reserved for the boss.
export const SAMPLE_RUNS = 2;
export function validSampleRuns(n) { return Number.isSafeInteger(n) && n >= 1 && n <= 20; }

export function createBestiaryProgress(episode) {
  return { episode, samples: {}, active: null, bossWon: false };
}

// Pool elapsed time and kills so longer runs carry their proper weight.
export function phaseEfficiency(runs = []) {
  const kills = {};
  let seconds = 0, count = 0;
  for (const run of runs) {
    if (!Number.isFinite(run.seconds) || run.seconds <= 0) continue;
    seconds += run.seconds; count++;
    for (const [species, n] of Object.entries(run.kills || {}))
      if (Number.isFinite(n) && n > 0) kills[species] = (kills[species] || 0) + n;
  }
  return { seconds, count, kills,
    killsPerSecond: Object.fromEntries(Object.entries(kills).map(([id, n]) => [id, n / seconds])) };
}

export function bestiaryReport(progress) {
  return Object.entries(progress.samples).map(([phase, runs]) => {
    const stats = phaseEfficiency(runs);
    const rounded = (n, digits) => Number(n.toFixed(digits));
    return { phase: Number(phase), runs: stats.count,
      seconds: rounded(stats.seconds / Math.max(1, stats.count), 1),
      kills: Object.fromEntries(Object.entries(stats.kills).map(([id, n]) => [id, rounded(n / stats.count, 1)])),
      killsPerSecond: Object.fromEntries(Object.entries(stats.killsPerSecond).map(([id, n]) => [id, rounded(n, 3)])) };
  }).sort((a, b) => a.phase - b.phase);
}

export function applyBestiaryEvents(progress, events, phasesPerEpisode, sampleRuns = SAMPLE_RUNS) {
  if (!validSampleRuns(sampleRuns)) sampleRuns = SAMPLE_RUNS;
  for (const event of events) {
    if (Math.ceil(event.phase / phasesPerEpisode) !== progress.episode) continue;
    if (event.type === 'win' || event.type === 'switch' ||
        (event.type === 'start' && progress.deaths?.phase !== event.phase)) delete progress.deaths;
    if (event.type === 'start') {
      progress.active = { phase: event.phase, at: event.at, kills: {}, partial: !!event.partial };
    } else if (event.type === 'death') {
      const previous = progress.deaths;
      progress.deaths = { phase: event.phase, count: previous?.phase === event.phase ? previous.count + 1 : 1 };
      progress.active = null;
    } else if (event.type === 'kill' && progress.active?.phase === event.phase) {
      const kills = progress.active.kills;
      kills[event.species] = (kills[event.species] || 0) + 1;
    } else if (event.type === 'win') {
      if (progress.blockedPhase === event.phase) delete progress.blockedPhase;
      if (event.phase % phasesPerEpisode !== 0) {
        const cleared = progress.cleared ||= [];
        if (!cleared.includes(event.phase)) cleared.push(event.phase);
      }
      if (event.phase % phasesPerEpisode === 0 && progress.bossAuthorized) progress.bossWon = true;
      const active = progress.active;
      if (active?.phase === event.phase && !active.partial && event.phase % phasesPerEpisode !== 0) {
        const samples = progress.samples[event.phase] ||= [];
        // Keep the latest complete runs for both the report and the route planner.
        samples.push({
          kills: { ...active.kills }, seconds: Math.max(0.1, (event.at - active.at) / 1000)
        });
        if (samples.length > sampleRuns) samples.splice(0, samples.length - sampleRuns);
        progress.explorations = (progress.explorations || 0) + 1;
      }
      progress.active = { phase: event.phase, at: event.at, kills: {} };
    } else if (event.type === 'switch' && progress.active?.phase !== event.phase) {
      progress.active = { phase: event.phase, at: event.at, kills: {} };
    }
  }
}

function rankPhases(progress, missing, phases) {
  return phases.map(phase => {
    const stats = phaseEfficiency(progress.samples[phase] || []);
    const monsters = missing.map(monster => {
      const kills = stats.kills[monster.id] || 0;
      const averageKills = stats.count ? kills / stats.count : 0;
      const rate = stats.seconds ? kills / stats.seconds : 0;
      return { id: monster.id, remaining: monster.falta, rate, averageKills,
        usefulRate: stats.count ? Math.min(averageKills, monster.falta) / (stats.seconds / stats.count) : 0 };
    });
    return { phase, runs: stats.count, seconds: stats.count ? stats.seconds / stats.count : 0,
      score: monsters.reduce((sum, m) => sum + m.usefulRate, 0), monsters };
  }).sort((a, b) => b.score - a.score || a.phase - b.phase);
}

function remainingMonsters(region) {
  return region.monstros.filter(m => m.proxima_marca != null && m.falta > 0)
    .map(m => ({ ...m, falta: Number.isFinite(m.falta_total) ? Math.max(m.falta, m.falta_total) : m.falta }));
}

function phaseLabel(phase, perEpisode) {
  return 'Episódio ' + Math.ceil(phase / perEpisode) + ' · Fase ' + ((phase - 1) % perEpisode + 1);
}

const RETRY_DELAY = 2 * 60 * 60 * 1000;

function planLeveling(progress, snapshot, now) {
  const { current, perEpisode } = snapshot;
  const leveling = progress.leveling;
  const first = (progress.episode - 1) * perEpisode + 1;
  if (leveling.retryAt && now >= leveling.retryAt) {
    if (current === first) {
      delete progress.leveling;
      delete progress.deaths;
      delete progress.blockedPhase;
      return null;
    }
    return { action: 'go', phase: first, status: 'Duas horas de treino concluídas · tentando ' + phaseLabel(first, perEpisode) + '.' };
  }
  if (!leveling.target) {
    const previous = snapshot.bestiary?.find(r => r.regiao === progress.episode - 1);
    const bossAllowed = previous?.aberta && previous.monstros?.length &&
      previous.monstros.every(m => m.proxima_marca === null);
    const last = first - (bossAllowed ? 1 : 2);
    if (current >= first - perEpisode && current <= last && Number.isFinite(snapshot.xpPerMinute) &&
        snapshot.xpPerMinute >= 0) {
      leveling.rates[current] ??= snapshot.xpPerMinute;
    }
    for (let phase = first - perEpisode; phase <= last; phase++) {
      if (leveling.rates[phase] != null) continue;
      const status = 'Comparando XP/min · ' + phaseLabel(phase, perEpisode) + '.';
      return { action: current === phase ? 'wait' : 'go', phase, status };
    }
    const [best] = Object.entries(leveling.rates).sort((a, b) => b[1] - a[1]);
    leveling.target = Number(best[0]);
  }
  const phase = leveling.target;
  if (current === phase) leveling.retryAt ??= now + RETRY_DELAY;
  const minutes = Math.ceil(((leveling.retryAt ?? now + RETRY_DELAY) - now) / 60000);
  const xp = leveling.rates[phase].toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  return { action: current === phase ? 'wait' : 'go', phase,
    status: phaseLabel(phase, perEpisode) + ' · ' + xp + ' XP/min · nova tentativa em ' + minutes +
      ' min · ' + phaseLabel(first, perEpisode) + '.' };
}

function planAfterDeaths(progress, snapshot, now) {
  if (progress.leveling) return planLeveling(progress, snapshot, now);
  const { current, perEpisode, deaths } = snapshot;
  const first = (progress.episode - 1) * perEpisode + 1;
  const count = deaths ?? (progress.deaths?.phase === current ? progress.deaths.count : 0);
  if (count >= 2 && !progress.blockedPhase) progress.blockedPhase = current;
  if (!progress.blockedPhase) return null;
  const phases = [...new Set([...(progress.cleared || []), ...Object.keys(progress.samples).map(Number)])]
    .filter(phase => phase >= first && phase < first + perEpisode - 1 && phase <= snapshot.maximum);
  if (!phases.length) {
    if (progress.episode === 1 || progress.blockedPhase !== first) {
      delete progress.blockedPhase;
      return null;
    }
    progress.leveling = { rates: {} };
    return planLeveling(progress, snapshot, now);
  }
  const region = snapshot.bestiary?.find(r => r.regiao === progress.episode);
  if (progress.blockedPhase !== first + perEpisode - 1 && region?.monstros?.length &&
      region.monstros.every(m => m.proxima_marca === null)) {
    delete progress.blockedPhase;
    return null;
  }
  const missing = region?.monstros ? remainingMonsters(region) : [];
  const [best] = rankPhases(progress, missing, phases);
  return { action: 'go', phase: best.phase,
    status: 'Duas mortes em ' + phaseLabel(progress.blockedPhase, perEpisode) + ' · repetindo ' + phaseLabel(best.phase, perEpisode) +
      ' · ' + best.score.toFixed(3) + ' abates úteis/s.' };
}

function chooseBestiaryPlan(progress, snapshot, sampleRuns = SAMPLE_RUNS) {
  if (!validSampleRuns(sampleRuns)) sampleRuns = SAMPLE_RUNS;
  const { perEpisode, maximum, bestiary } = snapshot;
  if (!Number.isSafeInteger(perEpisode) || perEpisode < 2 || !bestiary)
    return { action: 'wait', status: 'Aguardando dados do bestiário.' };
  const first = (progress.episode - 1) * perEpisode + 1, boss = first + perEpisode - 1;
  const region = bestiary.find(r => r.regiao === progress.episode);
  if (!region?.aberta || !Array.isArray(region.monstros) || !region.monstros.length)
    return { action: 'wait', status: 'Aguardando bestiário do episódio.' };
  if (region.monstros.some(m => m.proxima_marca !== null &&
      (!Number.isFinite(m.proxima_marca) || !Number.isFinite(m.falta) || m.falta < 0)))
    return { action: 'wait', status: 'Dados incompletos do bestiário · boss bloqueado.' };
  const missing = remainingMonsters(region);
  // Measure every non-boss phase before choosing a farming route. The game's
  // inferred species map cannot replace observed kills or measured duration.
  const phases = Array.from({ length: perEpisode - 1 }, (_, i) => first + i);
  const pending = phases.filter(p => (progress.samples[p]?.length || 0) < sampleRuns);
  if (pending.length) {
    // Continue the current measurement after a restart or manual phase change.
    const target = pending.includes(snapshot.current) ? snapshot.current
      : pending.find(p => p > snapshot.current) ?? pending[0];
    const count = progress.samples[target]?.length || 0;
    if (target > maximum) {
      if (maximum < first) return { action: 'wait', status: 'Aguardando desbloqueio do episódio.' };
      return { action: 'go', phase: maximum,
        status: 'Liberando fases para medir ' + phaseLabel(target, perEpisode) + ' (' + count + '/' + sampleRuns + ').' };
    }
    return { action: 'go', phase: target,
      status: 'Medindo ' + phaseLabel(target, perEpisode) + ' (' + count + '/' + sampleRuns + ').' };
  }
  if (!missing.length && region.monstros.every(m => m.proxima_marca === null)) {
    if (progress.bossWon) return maximum > boss
      ? { action: 'next', episode: progress.episode + 1, status: 'Boss concluído · seguindo para ' + phaseLabel(boss + 1, perEpisode) + '.' }
      : { action: 'wait', status: 'Aguardando liberação do próximo episódio.' };
    if (maximum < boss) {
      if (maximum < first) return { action: 'wait', status: 'Aguardando desbloqueio do episódio.' };
      return { action: 'go', phase: maximum, status: 'Bestiário completo · liberando o boss em ' + phaseLabel(boss, perEpisode) + '.' };
    }
    return { action: 'go', phase: boss, boss: true, status: 'Bestiário completo · enfrentando o boss em ' + phaseLabel(boss, perEpisode) + '.' };
  }
  const available = phases.filter(p => p <= maximum);
  if (!available.length) return { action: 'wait', status: 'Aguardando fases disponíveis.' };
  const ranked = rankPhases(progress, missing, available);
  const routePlan = planEpisodeRoute(ranked, missing);
  if (!routePlan.route.length) {
    // A species was absent from the sample. Revisit phases to gather evidence.
    const index = (progress.explorations || 0) % available.length;
    return { action: 'go', phase: available[index], explore: true, routePlan,
      status: 'Explorando fases para localizar ' + (routePlan.unknown || []).join(', ') + '.' };
  }
  const phase = routePlan.route[0].phase;
  return { action: 'go', phase, routePlan,
    status: phaseLabel(phase, perEpisode) + ' faz parte da rota estimada para concluir todas as espécies pendentes.' };
}

export function planBestiary(progress, snapshot, sampleRuns = SAMPLE_RUNS, now = Date.now()) {
  if (!validSampleRuns(sampleRuns)) sampleRuns = SAMPLE_RUNS;
  const per = snapshot.perEpisode;
  const fallback = Number.isSafeInteger(per) && per >= 2 && planAfterDeaths(progress, snapshot, now);
  if (fallback) return { ...fallback, decision: {
    mode: progress.leveling ? 'leveling' : 'farming', reason: fallback.status,
    current: snapshot.current, target: fallback.phase, xpRates: progress.leveling?.rates
  } };
  const plan = chooseBestiaryPlan(progress, snapshot, sampleRuns);
  const region = snapshot.bestiary?.find(r => r.regiao === progress.episode);
  if (!Number.isSafeInteger(per) || per < 2 || !region?.aberta || !Array.isArray(region.monstros))
    return { ...plan, decision: { mode: 'wait', reason: plan.status } };
  const first = (progress.episode - 1) * per + 1;
  const phases = Array.from({ length: per - 1 }, (_, i) => first + i);
  const sampling = phases.map(phase => ({ phase, runs: progress.samples[phase]?.length || 0, target: sampleRuns }));
  const pending = sampling.some(p => p.runs < sampleRuns);
  const missing = remainingMonsters(region);
  const mode = plan.action === 'wait' ? 'wait' : pending ? 'sampling'
    : plan.boss || plan.action === 'next' || !missing.length ? 'boss' : plan.explore ? 'explore' : 'farming';
  const route = plan.routePlan?.route || [];
  const routeOrder = new Map(route.map((step, index) => [step.phase, index]));
  const target = plan.action === 'next' ? (plan.episode - 1) * per + 1 : plan.phase;
  return { ...plan, decision: { mode, reason: plan.status, target: target ?? null, current: snapshot.current,
    sampling, route, estimatedSeconds: plan.routePlan?.seconds ?? null,
    lowerBoundSeconds: plan.routePlan?.lowerBound ?? null, unknown: plan.routePlan?.unknown || [],
    ranking: !pending && missing.length
      ? rankPhases(progress, missing, phases.filter(p => p <= snapshot.maximum)).sort((a, b) =>
        (routeOrder.get(a.phase) ?? Infinity) - (routeOrder.get(b.phase) ?? Infinity) || a.phase - b.phase) : [] } };
}
