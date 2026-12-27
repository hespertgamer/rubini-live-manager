// The live Stream Chest is rendered in the game iframe's HUD.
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
  if (!game || game.parado) return { status: 'unavailable' };
  const key = '__rubiniStreamChest';
  let state = globalThis[key];
  if (!state || state.game !== game) state = globalThis[key] = { game, attempts: 0, remaining: 0 };
  const doc = frame?.contentDocument || frame?.contentWindow?.document;
  const button = [...(doc?.querySelectorAll('button.dalive-bau') || [])].find(el =>
    el.matches('button.dalive-bau') &&
    !el.disabled && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
  if (button) {
    if (state.hudButton === button || state.pending) return { status: 'waiting' };
    state.hudButton = button;
    state.pending = true;
    try {
      const previousSuccess = doc.querySelector('.dalive-bau.dalive-fim.abriu');
      const previousFailure = doc.querySelector('.dalive-bau.dalive-fim.recusado');
      button.click();
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        const success = doc.querySelector('.dalive-bau.dalive-fim.abriu');
        if (success && success !== previousSuccess) {
          const amount = success.textContent?.match(/\d+(?:[.,]\d+)*/)?.[0];
          return { status: 'collected', points: amount && /^\d+$/.test(amount) ? Number(amount) : null };
        }
        const failure = doc.querySelector('.dalive-bau.dalive-fim.recusado');
        if (failure && failure !== previousFailure)
          return { status: 'rejected', reason: 'O jogo recusou a coleta.' };
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      // A click alone does not prove that the server credited the reward.
      return { status: 'uncertain', reason: 'Botão acionado; crédito ainda não confirmado.' };
    } catch (error) {
      return { status: 'uncertain', reason: error.message };
    } finally {
      state.pending = false;
    }
  }
  state.hudButton = null;
  return { status: 'waiting' };
}

export const streamChestExpression = nickname =>
  '(' + collectStreamChest.toString() + ')(' + JSON.stringify(nickname) + ')';
