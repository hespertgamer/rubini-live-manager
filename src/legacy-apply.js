import { legacyAdjacent, readLegacy } from './legacy.js';

function traversal(center, tiles) {
  const reached = [center];
  const remaining = new Set(tiles);
  for (const node of reached) {
    for (const tile of remaining) {
      if (legacyAdjacent(node, tile)) {
        reached.push(tile);
        remaining.delete(tile);
      }
    }
  }
  return reached.slice(1);
}

export function planRedistribution(board, targetIds, price, resetPrice, balance) {
  const current = board.tiles.filter(tile => tile.active);
  const target = new Set(board.tiles.filter(tile => targetIds.includes(tile.id)));
  const goal = traversal(board.center, target);
  const spent = current.reduce((n, tile) => n + tile.cost, 0);
  if (goal.length !== targetIds.length || traversal(board.center, current).length !== current.length ||
      spent + board.free !== board.points || goal.reduce((n, tile) => n + tile.cost, 0) > board.points)
    throw new Error('O tabuleiro mudou. Simule a distribuição novamente.');
  if (![price, resetPrice, balance].every(value => Number.isFinite(value) && value >= 0))
    throw new Error('Preços ou saldo indisponíveis no jogo.');

  const light = tile => ({ tipo: 'acender_casa', i: tile.id });
  const unlight = tile => ({ tipo: 'apagar_casa', i: tile.id });
  const minimum = current.filter(tile => !target.has(tile)).length;
  const reset = { cost: resetPrice, removed: current.length, added: goal.length,
    steps: [{ tipo: 'refazer_legacy' }, ...goal.map(light)] };

  // A connected core can be kept while peeling the rest in reverse traversal order.
  function finish(lit, steps) {
    const kept = traversal(board.center, [...lit].filter(tile => target.has(tile)));
    const keptSet = new Set(kept);
    const remove = traversal(board.center, lit).filter(tile => !keptSet.has(tile));
    const add = goal.filter(tile => !keptSet.has(tile));
    return [...steps, ...remove.reverse().map(unlight), ...add.map(light)];
  }
  let best = finish(new Set(current), []);
  const count = steps => steps.filter(step => step.tipo === 'apagar_casa').length;
  let bestCount = count(best);
  // Try to connect isolated shared tiles before paying to remove and relight them.
  const seen = new Map();
  function search(lit, free, steps, extra) {
    if (bestCount === minimum || minimum + extra >= bestCount || seen.size >= 2500) return;
    const key = [...lit].map(tile => tile.id).sort((a, b) => a - b).join(',');
    if (seen.has(key) && seen.get(key) <= extra) return;
    seen.set(key, extra);
    const core = traversal(board.center, [...lit].filter(tile => target.has(tile)));
    const isolated = [...lit].filter(tile => target.has(tile) && !core.includes(tile));
    if (!isolated.length) {
      best = finish(lit, steps);
      bestCount = count(best);
      return;
    }
    const removable = [...lit].filter(tile => !core.includes(tile) &&
      traversal(board.center, [...lit].filter(other => other !== tile)).length === lit.size - 1);
    const obsolete = removable.filter(tile => !target.has(tile));
    const add = goal.filter(tile => !lit.has(tile) && tile.cost <= free &&
      [board.center, ...lit].some(other => legacyAdjacent(tile, other)));
    add.sort((a, b) => Number(isolated.some(tile => legacyAdjacent(b, tile))) -
      Number(isolated.some(tile => legacyAdjacent(a, tile))) || a.cost - b.cost);
    for (const tile of obsolete) {
      const remaining = new Set(lit);
      remaining.delete(tile);
      search(remaining, free + tile.cost, [...steps, unlight(tile)], extra);
      if (bestCount === minimum) return;
    }
    for (const tile of add) {
      search(new Set([...lit, tile]), free - tile.cost, [...steps, light(tile)], extra);
      if (bestCount === minimum) return;
    }
    for (const tile of removable.filter(tile => target.has(tile))) {
      const remaining = new Set(lit);
      remaining.delete(tile);
      search(remaining, free + tile.cost, [...steps, unlight(tile)], extra + 1);
    }
  }
  if (bestCount > minimum) search(new Set(current), board.free, [], 0);
  const nodes = { cost: bestCount * price, removed: bestCount, added: best.length - bestCount, steps: best };
  const saved = board.savedBoards?.find(m => m.tiles.length === goal.length &&
    goal.every(tile => m.tiles.includes(tile.id)) && m.number !== board.montage);
  const switchBoard = saved && best.length ? {
    number: saved.number, cost: 0, steps: [{ tipo: 'usar_montagem', n: saved.number }]
  } : null;
  return { reset, nodes, switchBoard, balance, price, savings: Math.max(0, reset.cost - nodes.cost) };
}

// All commands go through the game's public controls. The quoted board and
// the price must still match in the same session when the user confirms.
export async function legacyBridge(nickname, request, readBoard = readLegacy) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const frame = [...document.querySelectorAll('iframe')].find(item => {
    try {
      const url = new URL(item.src, location.href);
      return url.origin === location.origin && url.pathname === '/jogo/jogo.html';
    } catch { return false; }
  });
  const game = frame?.contentWindow?.RI?.jogo;
  const connected = () => {
    const session = window.SITE?.estadoDaSessao?.();
    return session?.logado && session.nick?.trim().toLowerCase() === nickname.toLowerCase() &&
      frame.contentWindow?.RI?.jogo === game && !game?.parado;
  };
  const board = readBoard(game);
  if (!nickname || !board || !connected() || typeof game.cmd !== 'function')
    return { ok: false, reason: 'Conecte a conta ao jogo para aplicar o Legacy Board.' };
  if (JSON.stringify(board) !== JSON.stringify(request.board))
    return { ok: false, reason: 'O tabuleiro mudou. Simule novamente.' };
  const price = game.v.legacy.preco_de_apagar;
  const resetPrice = game.v.legacy.preco_de_refazer_tudo;
  const balance = game.e?.conta?.moedas;
  if (!request.steps) return { ok: true, price, resetPrice, balance };
  if (price !== request.price || resetPrice !== request.resetPrice)
    return { ok: false, reason: 'Os preços mudaram. Confira os novos valores antes de aplicar.' };
  // Rubini prices can be fractional. Count paid commands instead of repeatedly
  // adding the unit price, which can exceed the quoted total by a few ULPs.
  const reset = request.steps[0]?.tipo === 'refazer_legacy';
  const switching = request.steps[0]?.tipo === 'usar_montagem';
  if (request.steps.some(step => step.tipo === 'usar_montagem') && (!switching || request.steps.length !== 1 ||
      !board.savedBoards?.some(m => m.number === request.steps[0].n && m.tiles.length === request.target.length &&
        request.target.every(id => m.tiles.includes(id)))))
    return { ok: false, reason: 'A montagem não corresponde à simulação.' };
  const removals = request.steps.filter(step => step.tipo === 'apagar_casa').length;
  const quotedCost = reset ? resetPrice : removals * price;
  if (quotedCost !== request.cost || request.steps.some((step, index) =>
    step.tipo === 'refazer_legacy' && (index !== 0 || removals > 0)))
    return { ok: false, reason: 'A sequência diverge do custo confirmado.' };
  if (!Number.isFinite(balance) || balance < quotedCost)
    return { ok: false, reason: 'Saldo de gold insuficiente.' };

  const active = new Set(board.tiles.filter(tile => tile.active).map(tile => tile.id));
  let montage = board.montage;
  const costs = new Map(board.tiles.map(tile => [tile.id, tile.cost]));
  let free = board.free, paid = 0, completed = 0;
  const charged = () => reset ? (paid ? resetPrice : 0) : paid * price;
  const matches = () => {
    const current = game.v.legacy;
    return current.montagens?.find(m => m.em_uso)?.n === montage && current.casas.length === board.tiles.length &&
      current.pontos_ganhos === board.points && current.pontos_livres === free &&
      current.casas.every(tile => !!tile.acesa === active.has(tile.i));
  };
  const currentBalance = () => Number.isFinite(game.e?.conta?.moedas) ? { moedas: game.e.conta.moedas } : undefined;
  const stop = reason => ({ ok: false, reason, completed, charged: charged(), balance: currentBalance(), board: readBoard(game) });
  try {
    for (const step of request.steps) {
      if (!connected() || !matches()) return stop('A sessão ou o tabuleiro mudou durante a aplicação.');
      const resetStep = step.tipo === 'refazer_legacy';
      const remove = step.tipo === 'apagar_casa';
      const charge = resetStep ? resetPrice : remove ? price : 0;
      if (resetStep || remove) {
        if (game.v.legacy.preco_de_apagar !== price || (resetStep && game.v.legacy.preco_de_refazer_tudo !== resetPrice))
          return stop('O preço mudou durante a aplicação.');
        if (!Number.isFinite(game.e.conta.moedas) || game.e.conta.moedas < charge)
          return stop('Saldo insuficiente para remover a próxima casa.');
      }
      let result = game.cmd(step, true);
      if (result?.pendente && typeof result.quandoChegar === 'function') {
        result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Resposta do jogo incerta.')), 12000);
          result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
        });
      }
      if (!result?.ok) return stop('O jogo recusou a operação. ' + (result?.motivo || ''));
      if (switching) {
        if (!result.eventos?.some(entry => entry.tipo === 'montagem_em_uso' && entry.n === step.n))
          return stop('O jogo não confirmou a troca de montagem.');
        montage = step.n;
        active.clear();
        free = board.points;
        for (const id of request.target) {
          active.add(id);
          free -= costs.get(id);
        }
        if (!matches()) return stop('A montagem ativa diverge da simulação.');
        completed++;
        continue;
      }
      const type = resetStep ? 'legacy_refeito' : remove ? 'casa_apagada' : 'casa_acesa';
      const event = result.eventos?.find(entry => entry.tipo === type && (resetStep || entry.i === step.i));
      if (!event || ((remove || resetStep) && event.moedas !== charge)) return stop('O jogo não confirmou o custo ou a casa.');
      if (resetStep) {
        free = board.points;
        active.clear();
      } else if (remove) {
        free += costs.get(step.i);
        active.delete(step.i);
      } else {
        free -= costs.get(step.i);
        active.add(step.i);
      }
      completed++;
      if (resetStep || remove) paid++;
      if (!matches()) return stop('A alteração não foi confirmada no tabuleiro.');
    }
    if (charged() !== request.cost || active.size !== request.target.length ||
        !request.target.every(id => active.has(id))) return stop('O resultado divergiu da simulação.');
    return { ok: true, completed, charged: charged(), balance: currentBalance(), board: readBoard(game) };
  } catch (error) {
    return stop(error.message);
  }
}

export const legacyExpression = (nickname, request) =>
  '(' + legacyBridge.toString() + ')(' + JSON.stringify(nickname) + ',' + JSON.stringify(request) +
  ',(' + readLegacy.toString() + '))';
