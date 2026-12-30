import { bestHunts } from './hunt-rates.js';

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
    const improvement = window.__rubiniUpgrade?.upgradeCycle;
    if (improvement?.game === game && improvement.settings?.farmMode && improvement.phase != null)
      return { ok: false, reason: 'Aguardando a bag de melhoria.' };
    const session = window.SITE?.estadoDaSessao?.();
    if (!session?.logado || !request.nickname || session.nick?.trim().toLowerCase() !== request.nickname.toLowerCase())
      return { ok: false, reason: 'Conta indisponível.' };
    if (game.parado || game.v.fase.atual !== phase.atual || !calculateHunts)
      return { ok: false, reason: 'Aguardando combate.' };
    const hunts = calculateHunts(game, frame.contentWindow.MotorRubiniIdle, ri);
    const best = hunts?.[request.mode];
    if (!best?.phase) return { ok: false, reason: 'Aguardando uma fase com previsão de vitória.' };
    const changed = best.phase !== hunts.current;
    const result = await setPhase(changed ? best.phase : null, hunts.current);
    return result.ok ? { ok: true, best, changed, perEpisode, berserk: hunts.berserk, fury: hunts.fury,
      balance: { moedas: game.e.conta?.moedas } } : result;
  }
  function phaseSpecies() {
    const result = {};
    const rule = game.N.fora_do_simulador_v4?.janela_de_monstros;
    for (const region of regions || []) {
      if (region.regiao !== Math.ceil(phase.atual / perEpisode) || !region.aberta || !region.monstros?.length)
        continue;
      const offset = (region.regiao - 1) * perEpisode;
      const monsters = region.monstros;
      const size = rule && (monsters.length >= rule.grande_a_partir ? rule.grande : rule.pequena);
      const width = Math.min(size, monsters.length);
      const windows = monsters.length - width + 1;
      for (const [index, monster] of monsters.entries()) {
        if (Array.isArray(monster.fases)) {
          for (const number of monster.fases) {
            if (!Number.isSafeInteger(number) || number < 1) continue;
            const target = number <= perEpisode ? offset + number : number;
            if (target > offset && target <= offset + perEpisode)
              (result[target] ||= []).push(monster.id);
          }
          continue;
        }
        // Invert the game's sliding monster window to find this species' phase range.
        if (!Number.isSafeInteger(width) || width < 1) continue;
        const start = Math.ceil(Math.max(0, index - width + 1) * perEpisode / windows);
        const end = Math.ceil(Math.min(index + 1, windows) * perEpisode / windows);
        for (let position = start; position < end; position++)
          (result[offset + position + 1] ||= []).push(monster.id);
      }
    }
    return result;
  }
  if (action === 'training') {
    const motor = frame.contentWindow.MotorRubiniIdle;
    const previous = regions?.find(r => r.regiao === request.episode - 1);
    const frenzy = game.e.frenesi / game.N.frenesi?.maximo;
    if (!motor?.ritmoDaFase || !game.v.time || !Number.isFinite(frenzy) || !previous?.aberta)
      return { ok: false };
    const bossAllowed = previous.monstros?.length && previous.monstros.every(m => m.proxima_marca === null);
    const first = (previous.regiao - 1) * perEpisode + 1;
    const last = first + perEpisode - (bossAllowed ? 1 : 2);
    const rates = {};
    for (let target = first; target <= last; target++) {
      const raw = motor.ritmoDaFase(game.N, game.v.time, target, frenzy);
      const xp = raw?.xp * (1 + (game.v.ritmo?.bonus_de_xp || 0));
      if (Number.isFinite(xp) && xp >= 0) rates[target] = xp;
    }
    return { ok: true, rates };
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
    phaseSpecies: phaseSpecies(),
    bestiary: Array.isArray(regions) ? regions.map(r => ({ regiao: r.regiao, aberta: r.aberta,
      monstros: (r.monstros || []).map(m => ({ id: m.id, falta: m.falta, proxima_marca: m.proxima_marca }))
    })) : null,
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
