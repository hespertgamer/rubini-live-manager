import { sustain } from './skills.js';
import { spendingSnapshot, spendingResult } from './spending.js';

// Require both the raw and visible timers to agree before leaving the farm.
export function allBlessingsExpired(game) {
  const list = game?.v?.bencaos?.lista;
  const timers = game?.e?.bencaos;
  return Array.isArray(list) && ['xp', 'sorte', 'po'].every(id =>
    timers?.[id] === 0 && list.find(item => item.id === id)?.resta_s === 0) &&
    list.every(item => item.resta_s === 0 && timers?.[item.id] === 0);
}

export function hasSustain(game) {
  const lineup = game.v?.em_campo;
  return lineup?.length === 3 && Object.entries(sustain).every(([hero, target]) =>
    lineup.includes(hero) && Object.entries(target).every(([branch, count]) =>
      Number.isSafeInteger(game.e.herois?.[hero]?.nos?.[branch]) &&
      game.e.herois[hero].nos[branch] >= count));
}

export function canBuyBlessing(game, id) {
  if (!['xp', 'sorte', 'po'].includes(id)) return false;
  const shop = game?.v?.bencaos;
  const owl = shop?.lista?.find(item => item.id === id);
  if (game?.parado || typeof game?.cmd !== 'function' || !shop?.aberta || owl?.pode !== true) return false;
  const remaining = game.e?.bencaos?.[id];
  const balance = game.e?.conta?.moedas;
  if (!Number.isFinite(remaining) || remaining < 0 || !Number.isFinite(owl.resta_s) || !Number.isFinite(balance) ||
      !Number.isFinite(owl.preco) || owl.preco < 0 || balance < owl.preco ||
      !Number.isFinite(shop.dura_s) || shop.dura_s <= 0 || !Number.isFinite(shop.teto_s) ||
      Math.max(remaining, owl.resta_s) + shop.dura_s > shop.teto_s) return false;
  return true;
}

export async function buyBlessing(cycle, id, hasSustain) {
  const game = cycle.game;
  if (!canBuyBlessing(game, id)) return null;
  const owl = game.v.bencaos.lista.find(item => item.id === id);
  if (window.__rubiniGame?.spending !== cycle ||
      game.e.fase.atual !== cycle.phase || game.v.fase.atual !== cycle.phase || !hasSustain(game)) return null;
  const before = spendingSnapshot(game);
  try {
  let result = game.cmd({ tipo: 'comprar_bencao', id });
  if (result?.pendente && typeof result.quandoChegar === 'function')
    result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta da compra incerta.')), 20000);
      result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
    });
  const finances = spendingResult(before, game);
  if (!result?.ok) return { ok: false, reason: result?.motivo || 'Compra recusada.', ...finances };
  const event = result.eventos?.find(item => item.tipo === 'bencao_comprada' && item.id === id);
  finances.spent.moedas = event?.moedas ?? owl.preco;
  return { ok: true, seconds: event?.resta_s ?? game.e.bencaos[id], ...finances };
  } catch (error) {
    return { ok: false, uncertain: true, reason: error.message, balance: spendingSnapshot(game) };
  }
}

export async function buyAfterClear(watcher, cycle, key, id, frame) {
  watcher.purchasePending = true;
  const before = cycle.game.e.bencaos?.[id];
  const history = window.__rubiniClearHistory;
  const pending = { game: cycle.game, key, id, renewal: cycle.renewal, started: Date.now(),
    before: { seconds: before, duration: cycle.game.v.bencaos?.dura_s },
    server: frame.contentWindow.SITE?.servidorDoJogo === true, syncCount: history?.syncCount ?? 0 };
  try {
    const result = await buyBlessing(cycle, id, hasSustain);
    if (result?.ok || result?.uncertain) watcher.confirmation = { ...pending, result };
    if (result) watcher.purchases.push({ key, ...result, awaitingConfirmation: !!watcher.confirmation });
    if (!result?.ok || !(cycle.game.e.bencaos?.[id] > before)) cycle.finishedBlessings.add(key);
  } catch (error) {
    watcher.confirmation = { ...pending, result: { uncertain: true, reason: error.message } };
    watcher.purchases.push({ key, uncertain: true, reason: error.message });
    cycle.finishedBlessings.add(key);
  } finally {
    watcher.purchasePending = false;
  }
}
