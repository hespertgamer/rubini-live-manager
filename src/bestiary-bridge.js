import { bestHunts } from './telemetry.js';

// Runs in the game page. Observe the game's events and use its normal commands.
export async function bestiaryBridge(action, request = {}, calculateHunts) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const ri = frame?.contentWindow?.RI, game = ri?.jogo;
  if (!game?.v?.fase || !game.e?.fase || !game.N?.fases || !Array.isArray(ri.ouvintesDeEvento))
    return { ok: false, reason: 'Combate indisponível.' };
  const perEpisode = game.N.fases.por_regiao;
  const phase = game.e.fase;
  const regions = game.v.bestiary?.regioes;
  async function command(payload) {
    const result = game.cmd(payload);
    if (result?.pendente && typeof result.quandoChegar === 'function')
      return new Promise(resolve => result.quandoChegar(resolve));
    return result;
  }
  async function setPhase(target, from) {
    if (phase.auto) {
      const locked = await command({ tipo: 'avancar_sozinho', ligado: false });
      if (!locked?.ok) return { ok: false, reason: 'Não foi possível bloquear avanço automático.' };
    }
    if (from != null && phase.atual !== from) return { ok: false, stale: true };
    if (target == null) return { ok: true };
    if (target > phase.maxima) return { ok: false, stale: true };
    const result = await command({ tipo: 'ir_para_fase', fase: target });
    if (!result?.ok) return { ok: false, reason: result?.motivo || 'Troca de fase recusada.' };
    return { ok: true };
  }
  if (action === 'hunt') {
    const session = window.SITE?.estadoDaSessao?.();
    if (!session?.logado || !request.nickname || session.nick?.trim().toLowerCase() !== request.nickname.toLowerCase())
      return { ok: false, reason: 'Conta indisponível.' };
    if (game.parado || game.v.fase.atual !== phase.atual || !calculateHunts)
      return { ok: false, reason: 'Aguardando combate.' };
    const hunts = calculateHunts(game, frame.contentWindow.MotorRubiniIdle);
    const best = hunts?.[request.mode];
    if (!best) return { ok: false, reason: 'Aguardando dados de rendimento.' };
    const changed = best.phase !== hunts.current;
    const result = await setPhase(changed ? best.phase : null, hunts.current);
    return result.ok ? { ok: true, best, changed, perEpisode } : result;
  }
  const key = '__rubiniBestiaryObserver';
  let observer = globalThis[key];
  if (action === 'stop') {
    if (observer) {
      clearTimeout(observer.expiry);
      const list = observer.listeners, index = list.indexOf(observer.listener);
      if (index >= 0) list.splice(index, 1);
      delete globalThis[key];
    }
    return { ok: true };
  }
  if (!observer || observer.game !== game) {
    if (observer) {
      clearTimeout(observer.expiry);
      const i = observer.listeners.indexOf(observer.listener);
      if (i >= 0) observer.listeners.splice(i, 1);
    }
    observer = { game, listeners: ri.ouvintesDeEvento, events: [], phase: game.e.fase.atual,
      session: Date.now() + '-' + Math.random(), overflow: false };
    observer.listener = (event, remote, current) => {
      if (remote || current !== game || !event) return;
      const at = Date.now();
      let entry;
      if (event.tipo === 'fase_trocou') {
        observer.phase = event.fase; entry = { type: 'switch', phase: event.fase, at };
      } else if (event.tipo === 'monstro_morreu' && event.especie &&
          !['boss', 'campeao'].includes(event.monstro)) {
        entry = { type: 'kill', phase: observer.phase, species: event.especie, at };
      } else if (event.tipo === 'fase_vencida') {
        entry = { type: 'win', phase: event.fase, at };
      } else if (event.tipo === 'caiu') {
        entry = { type: 'death', phase: event.fase, at };
      }
      if (entry) {
        if (observer.events.length >= 50000) observer.overflow = true;
        else observer.events.push(entry);
      }
    };
    observer.listeners.push(observer.listener);
    globalThis[key] = observer;
  }
  clearTimeout(observer.expiry);
  observer.expiry = setTimeout(() => {
    const i = observer.listeners.indexOf(observer.listener);
    if (i >= 0) observer.listeners.splice(i, 1);
    if (globalThis[key] === observer) delete globalThis[key];
  }, 30000);
  if (action === 'read') return { ok: true, session: observer.session, overflow: observer.overflow,
    current: phase.atual, maximum: phase.maxima, auto: phase.auto, perEpisode,
    deaths: phase.quedas_seguidas,
    xpPerMinute: game.v.fase.atual === phase.atual ? game.v.ritmo?.xp : null,
    bestiary: Array.isArray(regions) ? regions.map(r => ({ regiao: r.regiao, aberta: r.aberta,
      monstros: (r.monstros || []).map(m => {
        const marks = Array.from(m.mortes_das_etapas || []).filter(Number.isFinite);
        const final = marks.length ? Math.max(...marks) : null;
        return { id: m.id, falta: m.falta, proxima_marca: m.proxima_marca,
          falta_total: final != null && Number.isFinite(m.mortes) ? Math.max(0, final - m.mortes) : m.falta };
      }) })) : null,
    events: observer.events.splice(0) };
  if (action !== 'control' || game.parado) return { ok: false, reason: 'Controle indisponível.' };
  if (request.phase == null) return setPhase(null, request.from);
  if (request.from != null && phase.atual !== request.from) return { ok: false, stale: true };
  const target = request.phase, episode = request.episode;
  if (!Number.isSafeInteger(perEpisode) || !Number.isSafeInteger(target) ||
      !Number.isSafeInteger(episode) || target < 1 || target > phase.maxima ||
      Math.ceil(target / perEpisode) !== episode)
    return { ok: false, reason: 'Fase inválida ou bloqueada.' };
  if (target % perEpisode === 0) {
    const region = regions?.find(r => r.regiao === episode);
    if (!region?.aberta || !region.monstros?.length || !region.monstros.every(m => m.proxima_marca === null))
      return { ok: false, reason: 'Boss bloqueado até completar o bestiário.' };
  }
  if (request.trackOnly && target === phase.atual) {
    const result = await setPhase(null, target);
    if (!result.ok) return result;
    observer.events.push({ type: 'start', phase: target, at: Date.now(), partial: true });
    return { ok: true };
  }
  const result = await setPhase(target, request.from);
  if (!result.ok) return result;
  observer.phase = target;
  observer.events.push({ type: 'start', phase: target, at: Date.now() });
  return { ok: true };
}

export const bestiaryExpression = (action, request = {}) =>
  '(' + bestiaryBridge.toString() + ')(' + JSON.stringify(action) + ',' + JSON.stringify(request) +
  (action === 'hunt' ? ',(' + bestHunts.toString() + ')' : '') + ')';
