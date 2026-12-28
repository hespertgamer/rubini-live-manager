export function createBestiaryProgress(episode) {
  return { episode, cleared: [], stats: {}, active: null, bossWon: false };
}

export function restoreBestiaryProgress(saved) {
  const { samples, explorations, explorePhase, ...progress } = saved;
  progress.active = null;
  progress.bossAuthorized = false;
  progress.stats ||= {};
  progress.cleared ||= [];
  // Preserve combat data from accounts saved before direct phase selection.
  for (const [phase, runs] of Object.entries(samples || {})) {
    if (!progress.cleared.includes(Number(phase))) progress.cleared.push(Number(phase));
    for (const run of runs) recordClear(progress, phase, run);
  }
  return progress;
}

function recordClear(progress, phase, run) {
  if (!Number.isFinite(run.seconds) || run.seconds <= 0) return;
  const stats = progress.stats[phase] ||= { seconds: 0, kills: {} };
  stats.seconds += run.seconds;
  for (const [id, kills] of Object.entries(run.kills || {}))
    stats.kills[id] = (stats.kills[id] || 0) + kills;
}

export function applyBestiaryEvents(progress, events, phasesPerEpisode) {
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
        recordClear(progress, event.phase, {
          kills: active.kills, seconds: Math.max(0.1, (event.at - active.at) / 1000)
        });
      }
      progress.active = { phase: event.phase, at: event.at, kills: {} };
    } else if (event.type === 'switch' && progress.active?.phase !== event.phase) {
      progress.active = { phase: event.phase, at: event.at, kills: {} };
    }
  }
}

function usefulRate(progress, phase, missing) {
  const stats = progress.stats[phase];
  if (!stats?.seconds) return 0;
  return missing.reduce((sum, id) => sum + (stats.kills[id] || 0), 0) / stats.seconds;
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
    if (!Object.keys(snapshot.trainingRates || {}).length) return { action: 'wait', status: 'Aguardando XP/min do episódio anterior.' };
    leveling.rates = snapshot.trainingRates;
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
  const phases = progress.cleared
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
  const missing = region?.monstros?.filter(m => m.proxima_marca != null).map(m => m.id) || [];
  const [phase] = phases.sort((a, b) => usefulRate(progress, b, missing) - usefulRate(progress, a, missing));
  return { action: 'go', phase,
    status: 'Duas mortes em ' + phaseLabel(progress.blockedPhase, perEpisode) + ' · repetindo ' + phaseLabel(phase, perEpisode) +
      ' · ' + usefulRate(progress, phase, missing).toFixed(3) + ' abates úteis/s.' };
}

function chooseBestiaryPlan(progress, snapshot) {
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
  const missing = region.monstros.filter(m => m.proxima_marca !== null).map(m => m.id);
  const target = progress.targetPhase;
  if (target >= first && target < boss && target <= maximum && missing.length) {
    const species = snapshot.phaseSpecies?.[target];
    if (!Array.isArray(species))
      return { action: 'wait', status: 'Aguardando dados de ' + phaseLabel(target, perEpisode) + '.' };
    const monsters = missing.filter(id => species.includes(id));
    if (monsters.length) return {
      action: 'go', phase: target,
      status: phaseLabel(target, perEpisode) + ' · Concluindo: ' + monsters.join(', ') + '.'
    };
  }
  delete progress.targetPhase;
  if (!missing.length) {
    if (progress.bossWon) return maximum > boss
      ? { action: 'next', episode: progress.episode + 1, status: 'Boss concluído · seguindo para ' + phaseLabel(boss + 1, perEpisode) + '.' }
      : { action: 'wait', status: 'Aguardando liberação do próximo episódio.' };
    if (maximum < boss) {
      if (maximum < first) return { action: 'wait', status: 'Aguardando desbloqueio do episódio.' };
      return { action: 'go', phase: maximum, status: 'Bestiário completo · liberando o boss em ' + phaseLabel(boss, perEpisode) + '.' };
    }
    return { action: 'go', phase: boss, boss: true, status: 'Bestiário completo · enfrentando o boss em ' + phaseLabel(boss, perEpisode) + '.' };
  }
  const candidates = [];
  let locked = false;
  for (const [number, species] of Object.entries(snapshot.phaseSpecies || {})) {
    const phase = Number(number);
    if (!Number.isSafeInteger(phase) || phase < first || phase >= boss || !Array.isArray(species)) continue;
    const monsters = missing.filter(id => species.includes(id));
    if (!monsters.length) continue;
    if (phase > maximum) locked = true;
    else candidates.push({ phase, monsters });
  }
  candidates.sort((a, b) => b.monsters.length - a.monsters.length ||
    Number(b.phase === snapshot.current) - Number(a.phase === snapshot.current) || a.phase - b.phase);
  const best = candidates[0];
  if (best) {
    progress.targetPhase = best.phase;
    return { action: 'go', phase: best.phase, candidates,
      status: phaseLabel(best.phase, perEpisode) + ' · Concluindo: ' + best.monsters.join(', ') + '.' };
  }
  if (locked && maximum >= first)
    return { action: 'go', phase: maximum, status: 'Liberando fases para encontrar ' + missing.join(', ') + '.' };
  return { action: 'wait', status: 'Aguardando fases disponíveis para ' + missing.join(', ') + '.' };
}

export function planBestiary(progress, snapshot, now = Date.now()) {
  const per = snapshot.perEpisode;
  const fallback = Number.isSafeInteger(per) && per >= 2 && planAfterDeaths(progress, snapshot, now);
  const plan = fallback || chooseBestiaryPlan(progress, snapshot);
  const target = plan.action === 'next' ? (plan.episode - 1) * per + 1 : plan.phase;
  return { ...plan, decision: {
    mode: progress.leveling ? 'leveling' : plan.action === 'wait' ? 'wait'
      : plan.boss || plan.action === 'next' ? 'boss' : 'farming',
    reason: plan.status, current: snapshot.current, target: target ?? null,
    candidates: plan.candidates, xpRates: progress.leveling?.rates
  } };
}
