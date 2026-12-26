// Solve the continuous minimum-time covering problem through its dual.
// Round to whole clears and remove redundant clears to obtain an executable plan.
export function planEpisodeRoute(phases, monsters) {
  const eps = 1e-8;
  const usable = phases.filter(p => p.seconds > 0 && p.monsters.some(m => m.averageKills > 0));
  const unknown = monsters.filter(m => !usable.some(p =>
    p.monsters.some(x => x.id === m.id && x.averageKills > 0))).map(m => m.id);
  if (!monsters.length) return { route: [], seconds: 0, lowerBound: 0, unknown };
  if (unknown.length || !usable.length) return { route: [], unknown };
  const demand = monsters.map(m => m.falta);
  const yields = usable.map(p => monsters.map(m => p.monsters.find(x => x.id === m.id)?.averageKills || 0));
  const n = monsters.length, k = usable.length, rhs = n + k;
  // Dual variables are monster values. Slack coefficients at optimum give
  // the number of clears for each phase in the primal.
  const t = usable.map((p, i) => [
    ...yields[i], ...Array.from({ length: k }, (_, j) => +(i === j)), p.seconds
  ]);
  t.push([...demand.map(x => -x), ...Array(k).fill(0), 0]);
  const basis = Array.from({ length: k }, (_, i) => n + i);
  let solved = false;
  for (let iteration = 0; iteration < 1000; iteration++) {
    const enter = t[k].findIndex((v, j) => j < rhs && v < -eps);
    if (enter < 0) { solved = true; break; }
    let leave = -1, ratio = Infinity;
    for (let i = 0; i < k; i++) {
      if (t[i][enter] <= eps) continue;
      const r = t[i][rhs] / t[i][enter];
      if (r < ratio - eps || (Math.abs(r - ratio) <= eps && (leave < 0 || basis[i] < basis[leave]))) {
        ratio = r; leave = i;
      }
    }
    if (leave < 0) break;
    const pivot = t[leave][enter];
    for (let j = 0; j <= rhs; j++) t[leave][j] /= pivot;
    for (let i = 0; i <= k; i++) if (i !== leave) {
      const factor = t[i][enter];
      for (let j = 0; j <= rhs; j++) t[i][j] -= factor * t[leave][j];
    }
    basis[leave] = enter;
  }
  if (!solved) return { route: [], unknown: [], reason: 'Não foi possível estimar a rota.' };
  const counts = usable.map((_, i) => Math.max(0, Math.ceil(t[k][n + i] - eps)));
  const coverage = demand.map((_, j) => counts.reduce((sum, c, i) => sum + c * yields[i][j], 0));
  // Remove whole redundant clears, expensive phases first.
  const order = usable.map((_, i) => i).sort((a, b) => usable[b].seconds - usable[a].seconds);
  for (const i of order) {
    const removable = Math.min(counts[i], ...demand.map((d, j) => yields[i][j] > eps
      ? Math.floor((coverage[j] - d + eps) / yields[i][j]) : Infinity));
    const remove = Math.max(0, removable);
    counts[i] -= remove;
    for (let j = 0; j < n; j++) coverage[j] -= remove * yields[i][j];
  }
  const providers = monsters.map((_, j) => yields.filter(y => y[j] > eps).length);
  const route = usable.flatMap((p, i) => {
    if (!counts[i]) return [];
    // Start with scarce species so the plan does not leave a mandatory
    // specialist phase until after farming a generalist phase.
    const priority = demand.reduce((sum, d, j) => sum +
      Math.min(yields[i][j], d) / Math.max(1, d) / Math.max(1, providers[j]), 0);
    return [{ phase: p.phase, clears: counts[i], seconds: p.seconds, priority }];
  }).sort((a, b) => b.priority - a.priority || a.seconds - b.seconds || a.phase - b.phase);
  return { route, seconds: route.reduce((sum, r) => sum + r.clears * r.seconds, 0),
    lowerBound: Math.max(0, t[k][rhs]), unknown };
}
