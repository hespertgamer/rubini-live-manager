import { furyFrame } from './fury-action.js';
import { findFuryButton } from './fury.js';
import { readLegacy } from './legacy.js';
import { lockedItems } from './upgrade-hunt.js';

// Use the same per-minute rates as the game stats, with the current party and bonuses.
export function bestHunts(game, motor) {
  const { N, e, v } = game || {};
  const current = v?.fase?.atual;
  const maximum = e?.fase?.maxima;
  const perEpisode = N?.fases?.por_regiao;
  const frenzy = e?.frenesi / N?.frenesi?.maximo;
  const stats = v?.ritmo;
  if (!motor?.ritmoDaFase || !v?.time || current !== e?.fase?.atual || !Number.isSafeInteger(perEpisode) || perEpisode < 1 ||
      !Number.isSafeInteger(maximum) || !Number.isSafeInteger(current) || current < 1 || current > maximum ||
      !Number.isFinite(e.frenesi) || !Number.isFinite(frenzy) || !stats) return null;

  const metrics = [
    ['exp', 'xp', 1 + stats.bonus_de_xp],
    ['gold', 'moedas', 1 + stats.bonus_de_moedas],
    ['bag', 'bags', 1]
  ];
  const hunts = { current };
  for (const [mode, field, multiplier] of metrics) {
    const rate = stats[field];
    if (Number.isFinite(rate) && Number.isFinite(multiplier))
      hunts[mode] = { phase: current, rate, currentRate: rate };
  }
  for (let phase = 1; phase <= maximum; phase++) {
    if (phase === current) continue;
    const raw = motor.ritmoDaFase(N, v.time, phase, frenzy);
    for (const [mode, field, multiplier] of metrics) {
      const best = hunts[mode];
      if (!best) continue;
      const rate = raw[field] * multiplier;
      if (!Number.isFinite(rate)) delete hunts[mode];
      else if (rate > best.rate) {
        best.phase = phase;
        best.rate = rate;
      }
    }
  }
  return hunts;
}

// Read-only snapshot of the public account label and heroes deployed in the game.
export function readGameIdentity(frame) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { connected: false, nickname: null, characters: [] };
  const session = window.SITE?.estadoDaSessao?.();
  const nickname = session?.logado && typeof session.nick === 'string' ? session.nick.trim() : '';
  if (!nickname) return { connected: false, nickname: null, characters: [] };
  frame ??= [...document.querySelectorAll('iframe')].find((item) => {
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
  const identity = { connected: true, nickname, characters, tierCatalog };
  const catalog = game?.config?.itens?.itens;
  if (Array.isArray(catalog)) {
    identity.equipment = catalog.filter(item => item?.nome && item.espaco != null)
      .map(item => ({ name: item.nome, family: slots?.[item.espaco]?.nome ?? item.espaco }));
  }
  const ri = frame?.contentWindow?.RI;
  const locked = lockedItems(game?.v).filter(item => item.nome);
  if (locked.length) identity.locked = locked.map(item => ({
    name: item.nome, power: ri?.poder?.(item.forca) ?? item.forca, hero: item.dono,
    family: item.espaco_nome || slots?.[item.espaco]?.nome
  }));
  const legacy = readLegacy(game);
  if (legacy) identity.legacy = legacy;
  const shop = game?.v?.bencaos;
  const owl = shop?.lista?.find(item => item.id === 'xp');
  if (owl) identity.owl = { available: shop.aberta && owl.pode === true, seconds: owl.resta_s,
    price: owl.preco, reason: owl.motivo };
  if (Number.isSafeInteger(game?.N?.fases?.por_regiao)) identity.perEpisode = game.N.fases.por_regiao;
  if (Number.isSafeInteger(game?.e?.fase?.maxima)) identity.maximum = game.e.fase.maxima;
  try {
    const hunts = bestHunts(game, frame?.contentWindow?.MotorRubiniIdle);
    if (hunts) identity.hunts = hunts;
  } catch { /* An unavailable estimate must not interrupt account monitoring. */ }
  return identity;
}

export const identityExpression = `(() => {
  const lockedItems = ${lockedItems.toString()};
  const bestHunts = ${bestHunts.toString()};
  const readLegacy = ${readLegacy.toString()};
  return (${readGameIdentity.toString()})();
})()`;

export function mapGameScreen(findFuryButton, frame) {
  frame ??= furyFrame();
  let game;
  try { game = frame?.contentWindow?.RI?.jogo; } catch { /* Unavailable frame. */ }
  return { session: !!window.SITE?.estadoDaSessao?.()?.logado, frame: !!frame?.contentDocument,
    game: !!game, roster: Array.isArray(game?.e?.elenco), fury: !!findFuryButton() };
}

export const gameTelemetryExpression = `(() => {
  const lockedItems = ${lockedItems.toString()};
  const bestHunts = ${bestHunts.toString()};
  const readLegacy = ${readLegacy.toString()};
  const frame = (${furyFrame.toString()})();
  const identity = (${readGameIdentity.toString()})(frame);
  const mapping = (${mapGameScreen.toString()})(${findFuryButton.toString()}, frame);
  return { identity, mapping };
})()`;
