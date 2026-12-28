export const HUNT_INTERVAL_MS = 60 * 1000;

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

export function improvementCounter(game, state, view) {
  const display = view?.bags?.melhora_garantida;
  const limit = game.N?.bag?.melhora_garantida_depois_de;
  const count = state?.bags_sem_melhora;
  // The game awards the guaranteed improvement on the bag after the limit.
  if (Number.isSafeInteger(limit) && limit > 0 && Number.isSafeInteger(count) && count >= 0)
    return { faltam: Math.max(1, limit - count + 1), vale: display?.vale };
  if (Number.isSafeInteger(display?.faltam) && display.faltam > 0) return display;
  return null;
}
