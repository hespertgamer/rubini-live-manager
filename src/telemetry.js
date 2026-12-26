// Read-only snapshot of the public account label and heroes deployed in the game.
export function readGameIdentity() {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { connected: false, nickname: null, characters: [] };
  const session = window.SITE?.estadoDaSessao?.();
  const nickname = session?.logado && typeof session.nick === 'string' ? session.nick.trim() : '';
  if (!nickname) return { connected: false, nickname: null, characters: [] };
  const frame = [...document.querySelectorAll('iframe')].find((item) => {
    try { const url = new URL(item.src, location.href); return url.origin === location.origin && url.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  let game;
  try { game = frame?.contentWindow?.RI?.jogo; } catch { /* Frame not ready. */ }
  const count = game?.v?.espacos;
  const deployed = Array.isArray(game?.v?.em_campo) && game.v.em_campo.length ? game.v.em_campo :
    Number.isInteger(count) && count > 0 && Array.isArray(game?.e?.elenco) ? game.e.elenco.slice(0, count) : [];
  const characters = deployed.filter((name) => typeof name === 'string' && name.length > 0)
      .map((name) => {
        const level = game.v.herois?.[name]?.level;
        return { name, level: Number.isFinite(level) ? level : null };
      });
  const slots = game?.N?.equipamento?.espacos;
  const tierCatalog = Array.isArray(slots) ? Object.keys(game?.e?.herois || {})
    .filter(hero => game.e.herois[hero]?.usada === true)
    .map(hero => ({ hero, slots: slots.map((slot, index) => ({ index, name: slot.nome })) })) : [];
  return { connected: true, nickname, characters, tierCatalog };
}

export const identityExpression = `(${readGameIdentity.toString()})()`;

export function mapGameScreen(findFuryButton) {
  const frame = [...document.querySelectorAll('iframe')].find(item => {
    try { const url = new URL(item.src, location.href); return url.origin === location.origin && url.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  let game;
  try { game = frame?.contentWindow?.RI?.jogo; } catch { /* Unavailable frame. */ }
  return { session: !!window.SITE?.estadoDaSessao?.()?.logado, frame: !!frame?.contentDocument,
    game: !!game, roster: Array.isArray(game?.e?.elenco), fury: !!findFuryButton() };
}
