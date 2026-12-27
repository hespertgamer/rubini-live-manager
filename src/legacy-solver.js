import loadHighs from 'highs';
import { legacyAdjacent as adjacent, legacyTotals, validPriorities } from './legacy.js';

const variable = tile => 't' + tile.id;
const sum = terms => terms.join(' + ');
const units = value => Math.round(value * 1000);

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function scoreFor(board, stats, maxima, constraints) {
  // Use a common integer denominator so a tie between different units stays a tie.
  const parts = stats.map(stat => {
    const effects = board.tiles.filter(tile => tile.effects[stat]);
    const maximum = units(maxima[stat]);
    const step = effects.reduce((divisor, tile) => gcd(divisor, units(tile.effects[stat])), maximum);
    const gains = effects.map(tile => units(tile.effects[stat]) / step + ' ' + variable(tile));
    const score = 'bonus_' + stat;
    constraints.push(score + ' <= ' + maximum / step, score + ' - ' + gains.join(' - ') + ' <= 0');
    return { score, denominator: maximum / step };
  });
  const common = parts.reduce((n, part) => n / gcd(n, part.denominator) * part.denominator, 1);
  return sum(parts.map(part => common / part.denominator + ' ' + part.score));
}

function connectedOrder(board, selected, fixed) {
  const reached = [board.center];
  const remaining = new Set(selected);
  const order = [];
  for (const tile of reached) {
    for (const next of remaining) {
      if (!adjacent(tile, next)) continue;
      reached.push(next);
      remaining.delete(next);
      if (!fixed.has(next)) order.push(next);
    }
  }
  return { order, remaining };
}

// Complete a feasible plan with the remaining budget. The same fallback is
// used when the solver reaches its time limit before proving every priority.
function complete(board, selected, fixed, priorities, maxima, points, optimal) {
  let spent = selected.reduce((total, tile) => total + tile.cost, 0);
  const requested = new Set(priorities.flat());
  const groups = [...priorities, Object.keys(maxima).filter(stat => !requested.has(stat))];
  const chosen = new Set(selected);
  while (spent < points) {
    const totals = legacyTotals(board, [...chosen]);
    let best, bestScore;
    const connected = [board.center, ...chosen];
    for (const tile of board.tiles) {
      if (chosen.has(tile) || tile.cost + spent > points) continue;
      if (!connected.some(other => adjacent(tile, other))) continue;
      const score = groups.map(group => group.reduce((gain, stat) => {
        const available = maxima[stat] - (totals[stat] || 0);
        return gain + Math.min(available, tile.effects[stat] || 0) / maxima[stat] / tile.cost;
      }, 0));
      const comparison = bestScore && score.findIndex((value, index) => Math.abs(value - bestScore[index]) > 1e-9);
      if (!best || (comparison >= 0 && score[comparison] > bestScore[comparison])) {
        best = tile;
        bestScore = score;
      }
    }
    if (!best) break;
    chosen.add(best);
    spent += best.cost;
  }
  const { order, remaining } = connectedOrder(board, chosen, fixed);
  if (remaining.size) throw new Error('Há casas desconectadas do centro.');
  return { order: order.map(tile => tile.id), spent, totals: legacyTotals(board, chosen), maxima, optimal };
}

export async function simulateLegacy(board, { priorities, points, keep = false }) {
  if (!validPriorities(priorities, board)) throw new Error('Escolha os status do board uma vez cada.');
  const fixed = new Set(keep ? board.tiles.filter(tile => tile.active) : []);
  const spent = [...fixed].reduce((total, tile) => total + tile.cost, 0);
  if (!Number.isSafeInteger(points) || points < spent || points > board.limit)
    throw new Error('Quantidade de pontos inválida.');
  const maxima = legacyTotals(board, board.tiles);
  const cost = sum(board.tiles.map(tile => tile.cost + ' ' + variable(tile)));
  if (keep && Number.isSafeInteger(board.free)) points = Math.min(points, spent + board.free);
  const constraints = [cost + ' <= ' + points];
  const tieBreak = board.tiles.map(tile => tile.cost / (points + 1) + ' ' + variable(tile)).join(' - ');
  for (const tile of fixed) constraints.push(variable(tile) + ' = 1');
  const neighbors = new Map(board.tiles.map(tile => [tile, board.tiles.filter(other => adjacent(tile, other))]));
  for (const [tile, nearby] of neighbors) {
    if (!adjacent(tile, board.center)) constraints.push(variable(tile) + ' - ' + nearby.map(variable).join(' - ') + ' <= 0');
  }
  const scores = priorities.filter(group => group.length).map(group => scoreFor(board, group, maxima, constraints));
  const targetStats = new Set(priorities.flat());
  const targets = board.tiles.filter(tile => Object.keys(tile.effects).some(stat => targetStats.has(stat)));
  // Every path to a target must cross each intervening row or column.
  for (const tile of targets) {
    for (const axis of ['x', 'y']) {
      const delta = tile[axis] - board.center[axis];
      for (let d = 1; d < Math.abs(delta); d++) {
        const line = board.tiles.filter(other => other[axis] === board.center[axis] + Math.sign(delta) * d);
        if (line.length) constraints.push(variable(tile) + ' - ' + line.map(variable).join(' - ') + ' <= 0');
      }
    }
  }
  const solver = await loadHighs();
  const deadline = performance.now() + 4000;
  let best = [...fixed];
  for (const score of scores) {
    // Solve each priority to optimality and lock its score before optimizing the next.
    while (true) {
      const objective = score + ' - ' + tieBreak;
      const model = ['Maximize', objective, 'Subject To', ...constraints, 'Binary', board.tiles.map(variable).join(' '), 'End'].join('\n');
      const time = (deadline - performance.now()) / 1000;
      if (time <= 0) return complete(board, best, fixed, priorities, maxima, points, false);
      const solution = solver.solve(model, { output_flag: false, mip_rel_gap: 0, mip_abs_gap: 0, time_limit: time });
      if (solution.Status === 'Time limit reached')
        return complete(board, best, fixed, priorities, maxima, points, false);
      if (solution.Status !== 'Optimal') throw new Error('Não foi possível concluir a simulação.');
      const selected = board.tiles.filter(tile => solution.Columns[variable(tile)].Primal > 0.5);
      const { remaining } = connectedOrder(board, selected, fixed);
      if (!remaining.size) {
        const used = selected.reduce((n, tile) => n + tile.cost, 0);
        constraints.push(score + ' >= ' + Math.round(solution.ObjectiveValue + used / (points + 1)));
        best = selected;
        break;
      }
      // A disconnected island can only be selected if a tile on its boundary is lit.
      while (remaining.size) {
        const component = [remaining.values().next().value];
        remaining.delete(component[0]);
        const boundary = new Set();
        for (const tile of component) {
          for (const next of neighbors.get(tile)) {
            if (remaining.delete(next)) component.push(next);
            else if (!selected.includes(next)) boundary.add(next);
          }
        }
        const border = [...boundary].map(variable).join(' - ');
        for (const tile of component) {
          if (targets.includes(tile)) constraints.push(variable(tile) + ' - ' + border + ' <= 0');
        }
      }
    }
  }
  return complete(board, best, fixed, priorities, maxima, points, true);
}
