import { sustain } from './skills.js';
import { spendingSnapshot, spendingResult } from './spending.js';

export function expiredBlessings(game, blessings) {
  const list = game?.v?.bencaos?.lista;
  if (!Array.isArray(list)) return [];
  return blessings.filter(([, id]) => game?.e?.bencaos?.[id] === 0 &&
    list.find(item => item.id === id)?.resta_s === 0);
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
  const blessing = shop?.lista?.find(item => item.id === id);
  if (game?.parado || typeof game?.cmd !== 'function' || !shop?.aberta || blessing?.pode !== true) return false;
  const remaining = game.e?.bencaos?.[id];
  const balance = game.e?.conta?.moedas;
  if (!Number.isFinite(remaining) || remaining !== 0 || blessing.resta_s !== 0 ||
      !Number.isFinite(balance) || !Number.isFinite(blessing.preco) || blessing.preco < 0 ||
      balance < blessing.preco || !Number.isFinite(shop.dura_s) || shop.dura_s <= 0 ||
      !Number.isFinite(shop.teto_s) || shop.dura_s > shop.teto_s) return false;
  return true;
}

export async function buyBlessing(game, id) {
  if (!canBuyBlessing(game, id)) return null;
  const blessing = game.v.bencaos.lista.find(item => item.id === id);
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
    finances.spent.moedas = event?.moedas ?? blessing.preco;
    return { ok: true, seconds: event?.resta_s ?? game.e.bencaos[id], ...finances };
  } catch (error) {
    return { ok: false, uncertain: true, reason: error.message, balance: spendingSnapshot(game) };
  }
}

export async function buyAutomaticBlessing(watcher, game, key, id, frame) {
  watcher.purchasePending = true;
  const history = window.__rubiniClearHistory;
  const pending = { game, key, id, started: Date.now(),
    before: { seconds: game.e.bencaos?.[id], duration: game.v.bencaos?.dura_s },
    server: frame.contentWindow.SITE?.servidorDoJogo === true, syncCount: history?.syncCount ?? 0 };
  try {
    const result = await buyBlessing(game, id);
    if (result?.ok || result?.uncertain) watcher.confirmation = { ...pending, result };
    if (result) watcher.purchases.push({ key, ...result, awaitingConfirmation: !!watcher.confirmation });
    return result;
  } catch (error) {
    watcher.confirmation = { ...pending, result: { uncertain: true, reason: error.message } };
    watcher.purchases.push({ key, uncertain: true, reason: error.message });
    return { ok: false, uncertain: true };
  } finally {
    watcher.purchasePending = false;
  }
}
