// The live Stream Chest is rendered in the game iframe's HUD.
export async function collectStreamChest(nickname, streamEnabled = true) {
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
  const champion = game.v?.campeao;
  if (champion?.baus_prontos > 0 && typeof game.cmd === 'function') {
    if (state.pending || Date.now() < (state.championRetryAt || 0)) return { status: 'waiting' };
    state.pending = true;
    try {
      // The game's champion chest button invokes this exact command with true.
      let result = game.cmd({ tipo: 'abrir_bau_do_campeao' }, true);
      if (result?.pendente && typeof result.quandoChegar === 'function') {
        result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Resposta incerta do baú.')), 18000);
          result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
        });
      }
      state.championRetryAt = Date.now() + 5000;
      if (result?.ok === false) return { status: 'champion_rejected', reason: result.motivo || 'Coleta recusada.' };
      return { status: 'champion_requested' };
    } catch (error) {
      state.championRetryAt = Date.now() + 30000;
      return { status: 'champion_uncertain', reason: error.message };
    } finally { state.pending = false; }
  }
  state.championRetryAt = 0;
  if (!streamEnabled) return { status: 'waiting' };
  const buttons = [...(doc?.querySelectorAll('button.dalive-bau') || [])].filter(el =>
    el.matches('button.dalive-bau') &&
    !el.disabled && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
  const button = buttons[0];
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

export const streamChestExpression = (nickname, streamEnabled = true) =>
  '(' + collectStreamChest.toString() + ')(' + JSON.stringify(nickname) + ',' + JSON.stringify(streamEnabled) + ')';
