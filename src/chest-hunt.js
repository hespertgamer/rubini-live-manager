// Mirrors cargasDoBau and bauDoBossCai in the game's motor.js.
export function readyBossChests(game) {
  const N = game?.N, phase = game?.e?.fase, config = N?.bau_do_boss;
  const per = N?.fases?.por_regiao;
  if (!config?.ligado || !phase || !Number.isSafeInteger(per) || per < 1 ||
      !Number.isSafeInteger(phase.maxima)) return [];
  const saved = game.e.bau_do_boss;
  const max = Number.isSafeInteger(config.cargas_maximas) && config.cargas_maximas >= 1 ? config.cargas_maximas : 1;
  const recharge = Number.isFinite(config.recarga_horas) ? Math.max(0, config.recarga_horas * 3600) : 0;
  const result = [];
  for (let episode = 1; episode * per <= phase.maxima; episode++) {
    const entry = saved?.regioes?.[String(episode)];
    const elapsed = Math.max(0, (saved?.relogio_s || 0) - (entry?.marca_s || 0));
    const charges = !entry || !recharge ? max :
      Math.max(entry.cargas, Math.min(max, entry.cargas + Math.floor(elapsed / recharge)));
    if (charges >= 1) result.push({ episode, phase: episode * per, charges });
  }
  return result.sort((a, b) => b.episode - a.episode);
}

export async function chestHuntBridge(action, request, ready) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!session?.logado || !request.nickname || session.nick?.trim().toLowerCase() !== request.nickname.toLowerCase())
    return { ok: false, reason: 'Conta indisponível.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo, phase = game?.e?.fase;
  if (!phase || !game.v?.fase || game.parado || game.v.fase.atual !== phase.atual)
    return { ok: false, reason: 'Aguardando combate.' };
  const chests = ready(game);
  if (action === 'read') return { ok: true, current: phase.atual, auto: phase.auto, chests,
    perEpisode: game.N.fases.por_regiao, enabled: !!game.N.bau_do_boss?.ligado };
  if (action !== 'move' || phase.atual !== request.from || !Number.isSafeInteger(request.phase) ||
      request.phase < 1 || request.phase > phase.maxima ||
      (request.restore && chests.length > 0) ||
      (!request.restore && !chests.some(c => c.phase === request.phase)))
    return { ok: false, stale: true };
  async function command(payload) {
    let result = game.cmd(payload);
    if (result?.pendente && typeof result.quandoChegar === 'function')
      result = await new Promise(resolve => result.quandoChegar(resolve));
    return result;
  }
  if (phase.auto) {
    const lock = await command({ tipo: 'avancar_sozinho', ligado: false });
    if (!lock?.ok) return { ok: false, reason: 'Não foi possível desligar o avanço automático.' };
  }
  const latest = ready(game);
  if (phase.atual !== request.from || (request.restore ? latest.length > 0 : !latest.some(c => c.phase === request.phase)))
    return { ok: false, stale: true };
  if (phase.atual !== request.phase) {
    const result = await command({ tipo: 'ir_para_fase', fase: request.phase });
    if (!result?.ok) return { ok: false, reason: result?.motivo || 'Troca de fase recusada.' };
  }
  return { ok: true };
}

export const chestHuntExpression = (action, request) => '(' + chestHuntBridge.toString() + ')(' +
  JSON.stringify(action) + ',' + JSON.stringify(request) + ',(' + readyBossChests.toString() + '))';
