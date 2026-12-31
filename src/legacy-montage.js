export function legacyMontageFor(build, mode) {
  if (['sustain', 'boss-damage', 'boss-defense'].includes(build)) return 2;
  if (mode === 'exp') return 0;
  if (mode === 'gold') return 1;
  if (mode === 'upgrade') return 2;
  return null;
}

// The game numbers montages from zero. Only the game's confirmed switch is accepted.
export async function switchLegacyMontage(game, number, unlocked, valid) {
  if (number == null) return { ok: true };
  const montages = game?.v?.legacy?.montagens;
  const destination = montages?.find(item => item.n === number);
  if (!valid() || !destination || (!unlocked?.includes(number) && !destination.pode))
    return { ok: false, reason: 'Montagem ' + (number + 1) + ' indisponível. Confira a compra no jogo.' };
  if (destination.em_uso) return { ok: true };
  let result = game.cmd({ tipo: 'usar_montagem', n: number }, true);
  if (result?.pendente && typeof result.quandoChegar === 'function') {
    result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Troca de montagem sem confirmação.')), 12000);
      result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
    });
  }
  if (!result?.ok || !result.eventos?.some(event => event.tipo === 'montagem_em_uso' && event.n === number) ||
      !valid() || !game.v.legacy.montagens.find(item => item.n === number)?.em_uso)
    return { ok: false, reason: 'O jogo não confirmou a montagem ' + (number + 1) + '.' };
  return { ok: true };
}

export const montageExpression = (nickname, number, unlocked) => `(async () => {
  const frame = [...document.querySelectorAll('iframe')].find(item => {
    try {
      const url = new URL(item.src, location.href);
      return url.origin === 'https://rubini.live' && url.pathname === '/jogo/jogo.html';
    } catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  const valid = () => location.origin === 'https://rubini.live' && /^\\/jogos\\/?$/.test(location.pathname) &&
    window.SITE?.estadoDaSessao?.()?.nick?.trim().toLowerCase() === ${JSON.stringify(nickname?.toLowerCase())} &&
    !!game && !game.parado && frame.contentWindow.RI.jogo === game;
  return (${switchLegacyMontage.toString()})(game, ${JSON.stringify(number)}, ${JSON.stringify(unlocked ?? [])}, valid);
})()`;
