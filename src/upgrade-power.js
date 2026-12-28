// Highest possible tier-zero drop and its minimum roll for the game's guarantee.
export function upgradePower(N, motor, phase) {
  if (!N?.equipamento || !Number.isSafeInteger(phase) || phase < 1 ||
      !motor?.regiaoDaFase || !motor?.forcaDoItem) return null;
  const region = motor.regiaoDaFase(N, phase)[0];
  const grades = N.equipamento.raridades.filter(g => g.escondida !== true &&
    g.chance_na_bag > 0 && !(g.regiao_minima > region));
  const values = grades.map(g => motor.forcaDoItem(N, phase, g)).filter(Number.isFinite);
  if (!values.length) return null;
  const base = Math.max(...values), variation = N.equipamento.variacao_da_forca;
  if (!Number.isFinite(variation)) return null;
  return { maximum: base * (1 + variation), guarantee: base * (1 - variation) };
}
