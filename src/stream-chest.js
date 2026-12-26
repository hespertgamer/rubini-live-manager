// Use the same command as the Stream Chest HUD button. Its position can change.
export async function collectStreamChest(nickname) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { status: 'unavailable' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return { status: 'unavailable' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const ri = frame?.contentWindow?.RI, game = ri?.jogo;
  if (!game?.v?.participacao || game.parado || typeof game.cmd !== 'function') return { status: 'unavailable' };
  const chest = game.v.participacao.bau;
  const key = '__rubiniStreamChest';
  let state = globalThis[key];
  if (!state || state.game !== game) state = globalThis[key] = { game, attempts: 0, remaining: 0 };
  if (!chest || !(chest.resta_s > 0)) {
    if (!state.pending) Object.assign(state, { done: false, uncertain: false, attempts: 0, remaining: 0 });
    return { status: 'waiting' };
  }
  if (chest.de_teste) return { status: 'waiting' };
  if (!state.pending && chest.resta_s > (state.remaining || 0) + 2)
    Object.assign(state, { done: false, uncertain: false, attempts: 0, retryAt: 0 });
  state.remaining = chest.resta_s;
  if (state.pending || state.done || state.uncertain || state.attempts >= 3 || Date.now() < state.retryAt)
    return { status: 'waiting' };
  state.pending = true; state.attempts++;
  let observed;
  const listener = (event, remote, current) => {
    if (!remote && current === game && event?.tipo === 'bau_pego' && !event.de_teste) observed = event;
  };
  const listeners = Array.isArray(ri.ouvintesDeEvento) ? ri.ouvintesDeEvento : null;
  listeners?.push(listener);
  try {
    let result = game.cmd({ tipo: 'pegar_bau' });
    if (result?.pendente && typeof result.quandoChegar === 'function') {
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Resposta da coleta incerta.')), 18000);
        result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
      });
    }
    if (!result?.ok) {
      state.retryAt = Date.now() + 3000;
      return { status: 'rejected', reason: result?.motivo || 'Coleta recusada.' };
    }
    state.done = true;
    const reward = observed || result.eventos?.find(e => e.tipo === 'bau_pego' && !e.de_teste);
    return { status: 'collected', points: Number.isFinite(reward?.pontos) ? reward.pontos : null };
  } catch (error) {
    state.uncertain = true;
    return { status: 'uncertain', reason: error.message };
  } finally {
    state.pending = false;
    if (listeners) { const i = listeners.indexOf(listener); if (i >= 0) listeners.splice(i, 1); }
  }
}

export const streamChestExpression = nickname =>
  '(' + collectStreamChest.toString() + ')(' + JSON.stringify(nickname) + ')';
