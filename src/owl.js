// The shop uses "xp" for the Owl blessing. Only buy one extension per fresh shop snapshot.
export async function buyOwl(nickname) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname)) return null;
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.trim().toLowerCase() !== nickname.toLowerCase()) return null;
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  const shop = game?.v?.bencaos;
  const owl = shop?.lista?.find(item => item.id === 'xp');
  if (game?.parado || typeof game?.cmd !== 'function' || !shop?.aberta || owl?.pode !== true) return null;
  const remaining = game.e?.bencaos?.xp;
  const balance = game.e?.conta?.moedas;
  if (!Number.isFinite(remaining) || remaining < 0 || !Number.isFinite(owl.resta_s) || !Number.isFinite(balance) ||
      !Number.isFinite(owl.preco) || owl.preco < 0 || balance < owl.preco ||
      !Number.isFinite(shop.dura_s) || shop.dura_s <= 0 || !Number.isFinite(shop.teto_s) ||
      Math.max(remaining, owl.resta_s) + shop.dura_s > shop.teto_s) return null;
  let result = game.cmd({ tipo: 'comprar_bencao', id: 'xp' });
  if (result?.pendente && typeof result.quandoChegar === 'function')
    result = await new Promise(resolve => result.quandoChegar(resolve));
  if (!result?.ok) return { ok: false, reason: result?.motivo || 'Compra recusada.' };
  const event = result.eventos?.find(item => item.tipo === 'bencao_comprada' && item.id === 'xp');
  return { ok: true, moedas: event?.moedas ?? owl.preco, seconds: event?.resta_s ?? game.e.bencaos.xp };
}

export const owlExpression = nickname => '(' + buyOwl.toString() + ')(' + JSON.stringify(nickname) + ')';
