// Capture only the game state needed to identify a completed clear.
export function clearBuildSnapshot(game) {
  const { e, v, N } = game || {};
  if (!Array.isArray(v?.em_campo) || !v.em_campo.length || !N?.arvore?.nos || !e?.herois) return null;
  const skills = {};
  const context = [];
  for (const hero of v.em_campo) {
    const item = e.herois[hero], branches = N.arvore.nos[hero];
    if (!item || !branches) return null;
    const counts = Object.fromEntries(Object.keys(branches).sort().map(key => [key, item.nos?.[key]]));
    if (!Object.values(counts).every(Number.isSafeInteger)) return null;
    skills[hero] = counts;
    // Level-ups during a clear do not change the selected equipment or build.
    context.push([hero, item.equip, item.outfit_ativa]);
  }
  const board = v.legacy;
  const active = board?.montagens?.find(item => item.em_uso);
  const tiles = active?.casas ?? board?.casas?.filter(item => item.acesa).map(item => item.i);
  const legacy = { montage: active?.n ?? null, tiles: Array.isArray(tiles) ? [...tiles].sort((a, b) => a - b) : null };
  return { skills, legacy, context: JSON.stringify([context, legacy]) };
}
