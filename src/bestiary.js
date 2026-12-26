import { planEpisodeRoute } from './bestiary-route.js';
// Planning uses completed, individually measured runs. The last phase is reserved for the boss.
export const SAMPLE_RUNS = 5;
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
    if (event.type === 'start') {
      progress.active = { phase: event.phase, at: event.at, kills: {}, partial: !!event.partial };
    } else if (event.type === 'kill' && progress.active?.phase === event.phase) {
      const kills = progress.active.kills;
      kills[event.species] = (kills[event.species] || 0) + 1;
    } else if (event.type === 'win') {
      const region = Math.ceil(event.phase / phasesPerEpisode);
      if (region !== progress.episode) { progress.active = null; continue; }
      if (event.phase % phasesPerEpisode === 0 && progress.bossAuthorized) progress.bossWon = true;
      const active = progress.active;
      if (active?.phase === event.phase && !active.partial && event.phase % phasesPerEpisode !== 0) {
        const samples = progress.samples[event.phase] ||= [];
        if (samples.length < sampleRuns || progress.explorePhase === event.phase) {
          if (samples.length >= sampleRuns) samples.shift();
          samples.push({
          kills: { ...active.kills }, seconds: Math.max(0.1, (event.at - active.at) / 1000)
          });
        }
        if (progress.explorePhase === event.phase) delete progress.explorePhase;
        if (samples.length > sampleRuns) samples.length = sampleRuns;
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
        status: 'Liberando fases para medir ' + target + ' (' + count + '/' + sampleRuns + ').' };
    }
    return { action: 'go', phase: target,
      status: 'Medindo fase ' + target + ' (' + count + '/' + sampleRuns + ') · explorando episódio.' };
  }
  if (!missing.length && region.monstros.every(m => m.proxima_marca === null)) {
    if (progress.bossWon) return maximum > boss
      ? { action: 'next', episode: progress.episode + 1, status: 'Boss concluído. Próximo episódio liberado.' }
      : { action: 'wait', status: 'Aguardando liberação do próximo episódio.' };
    if (maximum < boss) {
      if (maximum < first) return { action: 'wait', status: 'Aguardando desbloqueio do episódio.' };
      return { action: 'go', phase: maximum, status: 'Bestiário completo · liberando a fase do boss.' };
    }
    return { action: 'go', phase: boss, boss: true, status: 'Bestiário completo · enfrentando boss.' };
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
    status: 'Fase ' + phase + ' faz parte da rota estimada para concluir todas as espécies pendentes.' };
}

export function planBestiary(progress, snapshot, sampleRuns = SAMPLE_RUNS) {
  if (!validSampleRuns(sampleRuns)) sampleRuns = SAMPLE_RUNS;
  const plan = chooseBestiaryPlan(progress, snapshot, sampleRuns);
  const per = snapshot.perEpisode;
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
  return { ...plan, decision: { mode, reason: plan.status, target: plan.phase ?? null, current: snapshot.current,
    sampling, route, estimatedSeconds: plan.routePlan?.seconds ?? null,
    lowerBoundSeconds: plan.routePlan?.lowerBound ?? null, unknown: plan.routePlan?.unknown || [],
    ranking: !pending && missing.length
      ? rankPhases(progress, missing, phases.filter(p => p <= snapshot.maximum)).sort((a, b) =>
        (routeOrder.get(a.phase) ?? Infinity) - (routeOrder.get(b.phase) ?? Infinity) || a.phase - b.phase) : [] } };
}
