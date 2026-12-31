// Fallback for simulations without a game session. Rubini, dados/numeros.js, legacy.casas.
const tiles = [
  [3, 3, 'moedas', 0.01, 1],
  [4, 3, 'po', 0.02, 1],
  [5, 3, 'xp', 0.01, 1],
  [3, 4, 'dano', 0.012, 1],
  [5, 4, 'andar', 0.02, 1],
  [3, 5, 'vida', 0.012, 1],
  [4, 5, 'bau', 0.01, 1],
  [5, 5, 'slot', 0.01, 1],
  [2, 2, 'valioso', 0.15, 2],
  [3, 2, 'sorte', 0.01, 1],
  [4, 2, 'bag_dupla', 0.02, 2],
  [5, 2, 'moedas', 0.01, 1],
  [6, 2, 'xp', 0.03, 2],
  [2, 3, 'dano', 0.012, 1],
  [6, 3, 'alcance', 0.1, 1],
  [2, 4, 'dano', 0.036, 2],
  [6, 4, 'andar', 0.05, 2],
  [2, 5, 'vida', 0.012, 1],
  [6, 5, 'xp', 0.01, 1],
  [2, 6, 'vida', 0.036, 2],
  [3, 6, 'po', 0.02, 1],
  [4, 6, 'bau', 0.03, 2],
  [5, 6, 'bau', 0.01, 1],
  [6, 6, 'lucky', 0.25, 2],
  [1, 1, 'moedas', 0.04, 2],
  [2, 1, 'moedas', 0.02, 1],
  [3, 1, 'po', 0.04, 1],
  [4, 1, 'sorte', 0.02, 1],
  [5, 1, 'moedas', 0.02, 1],
  [6, 1, 'po', 0.04, 1],
  [7, 1, 'fora', 0.15, 2],
  [1, 2, 'dano', 0.024, 1],
  [7, 2, 'xp', 0.02, 1],
  [1, 3, 'vida', 0.024, 1],
  [7, 3, 'andar', 0.03, 1],
  [1, 4, 'dano', 0.024, 1],
  [7, 4, 'fora', 0.1, 1],
  [1, 5, 'vida', 0.024, 1],
  [7, 5, 'xp', 0.02, 1],
  [1, 6, 'dano', 0.024, 1],
  [7, 6, 'andar', 0.03, 1],
  [1, 7, 'levanta', 0.1, 2],
  [2, 7, 'bau', 0.02, 1],
  [3, 7, 'slot', 0.02, 1],
  [4, 7, 'po', 0.03, 1],
  [5, 7, 'bau', 0.02, 1],
  [6, 7, 'slot', 0.02, 1],
  [7, 7, 'slot', 0.03, 2],
  [0, 0, 'bag_dupla', 0.05, 4],
  [2, 0, 'po', 0.02, 1],
  [3, 0, 'sorte', 0.01, 1],
  [4, 0, 'valioso_degrau', 1, 4],
  [5, 0, 'moedas', 0.01, 1],
  [6, 0, 'po', 0.02, 1],
  [8, 0, 'fora_horas', 2, 4],
  [0, 2, 'dano', 0.012, 1],
  [8, 2, 'andar', 0.02, 1],
  [0, 3, 'vida', 0.012, 1],
  [8, 3, 'alcance', 0.1, 1],
  [0, 4, 'rally_dura', 3, 4],
  [8, 4, 'alcance', 0.5, 4],
  [0, 5, 'dano', 0.012, 1],
  [8, 5, 'xp', 0.01, 1],
  [0, 6, 'vida', 0.012, 1],
  [8, 6, 'andar', 0.02, 1],
  [0, 8, 'levanta', 0.3, 4],
  [2, 8, 'slot', 0.01, 1],
  [3, 8, 'po', 0.02, 1],
  [4, 8, 'lucky', 1, 4],
  [5, 8, 'bau', 0.01, 1],
  [6, 8, 'slot', 0.01, 1],
  [8, 8, 'sorteio_barato', 0.2, 4]
];

export const offlineBoard = {
  center: { x: 4, y: 4 }, cap: 0.15, limit: 80,
  tiles: tiles.map(([x, y, stat, value, cost], id) => ({ id, x, y, cost, effects: { [stat]: value } }))
};

export const legacyAdjacent = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

export function legacyLayout(board, ids) {
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw new Error('Mapa inválido.');
  const remaining = new Set(board.tiles.filter(tile => ids.includes(tile.id)));
  if (remaining.size !== ids.length) throw new Error('Mapa inválido.');
  const reached = [board.center], order = [];
  for (const node of reached) {
    for (const tile of remaining) {
      if (!legacyAdjacent(node, tile)) continue;
      remaining.delete(tile);
      reached.push(tile);
      order.push(tile);
    }
  }
  const spent = order.reduce((sum, tile) => sum + tile.cost, 0);
  if (remaining.size || spent > (board.points ?? board.limit)) throw new Error('Mapa desconectado ou sem pontos suficientes.');
  return { order: order.map(tile => tile.id), spent, totals: legacyTotals(board, order),
    maxima: legacyTotals(board, board.tiles), optimal: false, manual: true };
}

export function readLegacy(game, unlocked = []) {
  const board = game?.v?.legacy;
  if (!board?.casas?.length || !Number.isSafeInteger(board.pontos_ganhos) ||
      !Number.isSafeInteger(board.pontos_livres)) return null;
  const montages = board.montagens;
  if (montages != null && (!Array.isArray(montages) ||
      montages.some(m => !Number.isSafeInteger(m?.n) || !Array.isArray(m.casas)))) return null;
  const active = montages?.filter(m => m.em_uso);
  if (active && active.length !== 1) return null;
  return {
    ...(active && { montage: active[0].n, savedBoards: montages.filter(m => !m.em_uso && (unlocked.includes(m.n) || m.pode))
      .map(m => ({ number: m.n, tiles: [...m.casas] })) }),
    points: board.pontos_ganhos, free: board.pontos_livres,
    center: board.centro, cap: board.teto_de_forca,
    limit: game.N?.legacy?.teto_de_pontos ?? board.pontos_ganhos,
    tiles: board.casas.map(({ i, x, y, custo, efeito, acesa }) =>
      ({ id: i, x, y, cost: custo, effects: efeito, active: !!acesa }))
  };
}

export function validPriorities(groups, board, allowEmpty = false) {
  if (!Array.isArray(groups) || !groups.length || groups.length > 4) return false;
  const available = new Set(board.tiles.flatMap(tile => Object.keys(tile.effects)));
  const chosen = new Set();
  return groups.every(group => Array.isArray(group) && group.every(stat => {
    if (!available.has(stat) || chosen.has(stat)) return false;
    chosen.add(stat);
    return true;
  })) && (allowEmpty || chosen.size > 0);
}

export function legacyTotals(board, tiles) {
  const totals = {};
  for (const tile of tiles) {
    for (const [stat, value] of Object.entries(tile.effects))
      totals[stat] = (totals[stat] || 0) + value;
  }
  for (const stat of ['dano', 'vida']) {
    if (stat in totals) totals[stat] = Math.min(board.cap, totals[stat]);
  }
  return totals;
}
