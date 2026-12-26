// Invoke the same action as the game's "pick up event" HUD button.
export async function collectGameEvent(expectedNickname) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { status: 'unavailable' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!expectedNickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== expectedNickname.toLowerCase()) return { status: 'unavailable' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const ri = frame?.contentWindow?.RI, game = ri?.jogo;
  if (!game?.v?.eventos || game.parado || typeof game.cmd !== 'function') return { status: 'unavailable' };
  const active = game.v.eventos.ativo;
  const key = '__rubiniEventCollection';
  let state = globalThis[key];
  if (!state || state.game !== game) state = globalThis[key] = { game };
  if (!active) return { status: 'waiting' };
  if (active.id == null || !(active.resta_s > 0)) return { status: 'waiting' };
  if (state.pending || (state.id === active.id && (state.done || state.uncertain ||
      state.attempts >= 3 || Date.now() < state.retryAt))) return { status: 'waiting' };
  if (state.id !== active.id) Object.assign(state, { id: active.id, attempts: 0, done: false, uncertain: false });
  state.pending = true;
  state.attempts++;
  let observed = null;
  const listener = (event, remote, current) => {
    if (current === game && event?.tipo === 'evento_pego' && event.id === active.id) observed = event;
  };
  const listeners = Array.isArray(ri.ouvintesDeEvento) ? ri.ouvintesDeEvento : null;
  listeners?.push(listener);
  try {
    let result = game.cmd({ tipo: 'clicar_evento' });
    if (result?.pendente && typeof result.quandoChegar === 'function') {
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Resposta incerta.')), 18000);
        result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
      });
    }
    if (result?.ok) {
      state.done = true;
      const credit = observed || result.eventos?.find(e => e.tipo === 'evento_pego' && e.id === active.id);
      return { status: 'collected', id: active.id, type: active.tipo, credit: credit ? {
        moedas: credit.moedas, po: credit.po, items: Array.isArray(credit.itens) ? credit.itens.length : 0,
        seconds: credit.dura_s, multiplier: credit.luta_x
      } : null };
    }
    state.retryAt = Date.now() + 3000;
    return { status: 'rejected', reason: result?.motivo || 'Coleta recusada.' };
  } catch (error) {
    // Do not repeat a command whose delivery is uncertain.
    state.uncertain = true;
    return { status: 'uncertain', reason: error.message };
  } finally {
    state.pending = false;
    if (listeners) { const index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); }
  }
}

export const collectEventExpression = nickname =>
  '(' + collectGameEvent.toString() + ')(' + JSON.stringify(nickname) + ')';

export function addEventCredit(previous = {}, credit) {
  const totals = { collected: previous.collected || 0, moedas: previous.moedas || 0,
    po: previous.po || 0, items: previous.items || 0, unconfirmed: previous.unconfirmed || 0,
    boosts: { ...previous.boosts } };
  totals.collected++;
  if (!credit) { totals.unconfirmed++; return totals; }
  const positive = n => Number.isFinite(n) && n > 0 ? n : 0;
  for (const key of ['moedas', 'po', 'items']) totals[key] += positive(credit[key]);
  const seconds = positive(credit.seconds), multiplier = positive(credit.multiplier);
  if (seconds && multiplier) totals.boosts[multiplier] = (totals.boosts[multiplier] || 0) + seconds;
  return totals;
}
