import { upgradePower } from './upgrade-power.js';
import { furyFrame } from './fury-action.js';
import { findFuryButton } from './fury.js';
import { readLegacy } from './legacy.js';
import { lockedItems } from './upgrade-hunt.js';
import { bestHunts, improvementCounter } from './hunt-rates.js';

export { bestHunts };

// Read-only snapshot of the public account label and heroes deployed in the game.
export function readGameIdentity(frame, unlocked) {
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
  if (Number.isFinite(game?.v?.frenesi?.multiplicador))
    identity.berserk = game.v.frenesi.ligado ? game.v.frenesi.multiplicador : 1;
  const catalog = game?.config?.itens?.itens;
  if (Array.isArray(catalog)) {
    identity.equipment = catalog.filter(item => item?.nome && item.espaco != null)
      .map(item => ({ name: item.nome, family: slots?.[item.espaco]?.nome ?? item.espaco }));
  }
  const ri = frame?.contentWindow?.RI;
  const locked = lockedItems(game?.v).filter(item => item.nome);
  if (locked.length) identity.locked = locked.map(item => ({
    name: item.nome, power: ri?.poder?.(item.forca) ?? item.forca, strength: item.forca, hero: item.dono,
    family: item.espaco_nome || slots?.[item.espaco]?.nome
  }));
  const counter = improvementCounter(game || {}, game?.e, game?.v);
  if (counter) identity.improvement = { remaining: counter.faltam, phase: game.e?.fase?.atual,
    consumed: counter.consumed === true,
    count: game.e?.bags_sem_melhora, available: counter.vale,
    easy: game.v?.bags?.melhora_garantida?.fase_facil === true };
  const legacy = readLegacy(game, unlocked);
  if (legacy) identity.legacy = legacy;
  const shop = game?.v?.bencaos;
  for (const [key, id] of [['owl', 'xp'], ['clover', 'sorte'], ['mill', 'po']]) {
    const blessing = shop?.lista?.find(item => item.id === id);
    if (blessing) identity[key] = { available: shop.aberta && blessing.pode === true, seconds: blessing.resta_s,
      price: blessing.preco, reason: blessing.motivo };
  }
  if (Number.isSafeInteger(game?.N?.fases?.por_regiao)) identity.perEpisode = game.N.fases.por_regiao;
  if (Number.isSafeInteger(game?.e?.fase?.maxima)) identity.maximum = game.e.fase.maxima;
  if (Number.isSafeInteger(game?.e?.fase?.atual)) identity.currentPhase = game.e.fase.atual;
  const motor = frame?.contentWindow?.MotorRubiniIdle;
  if (identity.maximum && motor) {
    try {
      identity.upgradePower = Array.from({ length: identity.maximum }, (_, i) => {
        const power = upgradePower(game.N, motor, i + 1);
        return power && { ...power, label: ri?.poder?.(power.maximum) ?? power.maximum,
          guaranteeLabel: ri?.poder?.(power.guarantee) ?? power.guarantee };
      });
    } catch { /* The game may still be loading. */ }
  }
  try {
    const hunts = bestHunts(game, frame?.contentWindow?.MotorRubiniIdle, ri);
    if (hunts) identity.hunts = hunts;
  } catch { /* An unavailable estimate must not interrupt account monitoring. */ }
  return identity;
}

export const identityExpression = `(() => {
  const upgradePower = ${upgradePower.toString()};
  const lockedItems = ${lockedItems.toString()};
  const improvementCounter = ${improvementCounter.toString()};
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

export const gameTelemetryExpression = (unlocked = []) => `(() => {
  const upgradePower = ${upgradePower.toString()};
  const lockedItems = ${lockedItems.toString()};
  const improvementCounter = ${improvementCounter.toString()};
  const bestHunts = ${bestHunts.toString()};
  const readLegacy = ${readLegacy.toString()};
  const frame = (${furyFrame.toString()})();
  const identity = (${readGameIdentity.toString()})(frame, ${JSON.stringify(unlocked)});
  const mapping = (${mapGameScreen.toString()})(${findFuryButton.toString()}, frame);
  return { identity, mapping };
})()`;
