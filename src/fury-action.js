// Check the current fight immediately before spending Fury.
export function isBossOrRaidFight(game) {
  const fight = game?.e?.luta;
  const raid = game?.e?.raid?.aberta;
  return (fight?.fase === 'lutando' && fight.onda?.tipo === 'boss') ||
    (raid?.fase === 'luta' && raid.entrou === true);
}

// Invoke the same command as the HUD's rally button and wait for acknowledgement.
export async function activateFury(mode = 'all') {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  if (!game || game.parado || typeof game.cmd !== 'function') return { ok: false, reason: 'Jogo indisponível.' };
  if (mode === 'boss_raid' && !isBossOrRaidFight(game))
    return { ok: false, reason: 'Aguardando luta de boss ou raid.' };
  const golpe = game.v?.golpe;
  if (!golpe?.pronto || (golpe.ativo_s || 0) > 0) return { ok: false, reason: 'Fury em recarga.' };
  const result = game.cmd({ tipo: 'usar_golpe' });
  if (result?.pendente && typeof result.quandoChegar === 'function') {
    const final = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta Fury incerta.')), 20000);
      result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
    });
    return { ok: !!final?.ok, reason: final?.motivo };
  }
  return { ok: !!result?.ok, reason: result?.motivo };
}
export const furyActionExpression = mode =>
  '(() => { const isBossOrRaidFight = ' + isBossOrRaidFight.toString() +
  '; return (' + activateFury.toString() + ')(' + JSON.stringify(mode) + '); })()';
export const activateFuryExpression = furyActionExpression('all');

