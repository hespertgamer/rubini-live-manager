// The HUD opens the waiting chest with abrir_bau_de_espera.
export async function collectWaitingChest(nickname) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { status: 'unavailable' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return { status: 'unavailable' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  if (!game || game.parado || typeof game.cmd !== 'function') return { status: 'unavailable' };
  const chest = game.v?.bau_espera;
  const key = '__rubiniWaitingChest';
  let state = globalThis[key];
  if (!state || state.game !== game) state = globalThis[key] = { game };
  if (!chest?.pronto) { state.uncertain = false; return { status: 'waiting', seconds: chest?.falta_s }; }
  if (state.pending || state.uncertain || Date.now() < (state.retryAt || 0)) return { status: 'waiting' };
  state.pending = true;
  try {
    let result = game.cmd({ tipo: 'abrir_bau_de_espera' });
    if (result?.pendente && typeof result.quandoChegar === 'function') {
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Resposta incerta do baú.')), 18000);
        result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
      });
    }
    if (result?.ok) {
      state.retryAt = Date.now() + 3000;
      return { status: 'collected' };
    }
    if (result?.ok === false) {
      state.retryAt = Date.now() + 5000;
      return { status: 'rejected', reason: result.motivo || 'Coleta recusada.' };
    }
    state.uncertain = true;
    return { status: 'uncertain', reason: 'Resposta da coleta não confirmada.' };
  } catch (error) {
    state.uncertain = true;
    return { status: 'uncertain', reason: error.message };
  } finally { state.pending = false; }
}

export const waitingChestExpression = nickname =>
  '(' + collectWaitingChest.toString() + ')(' + JSON.stringify(nickname) + ')';
