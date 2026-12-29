import { sustain } from './skills.js';

export function hasSustain(game) {
  const lineup = game.v?.em_campo;
  return lineup?.length === 3 && Object.entries(sustain).every(([hero, target]) =>
    lineup.includes(hero) && Object.entries(target).every(([branch, count]) =>
      game.e.herois?.[hero]?.nos?.[branch] === count));
}

export async function buyBlessing(cycle, id, hasSustain) {
  const game = cycle.game;
  if (!['xp', 'sorte', 'po'].includes(id)) return null;
  const shop = game?.v?.bencaos;
  const owl = shop?.lista?.find(item => item.id === id);
  if (game?.parado || typeof game?.cmd !== 'function' || !shop?.aberta || owl?.pode !== true) return null;
  const remaining = game.e?.bencaos?.[id];
  const balance = game.e?.conta?.moedas;
  if (!Number.isFinite(remaining) || remaining < 0 || !Number.isFinite(owl.resta_s) || !Number.isFinite(balance) ||
      !Number.isFinite(owl.preco) || owl.preco < 0 || balance < owl.preco ||
      !Number.isFinite(shop.dura_s) || shop.dura_s <= 0 || !Number.isFinite(shop.teto_s) ||
      Math.max(remaining, owl.resta_s) + shop.dura_s > shop.teto_s) return null;
  if (window.__rubiniGame?.spending !== cycle ||
      game.e.fase.atual !== cycle.phase || game.v.fase.atual !== cycle.phase || !hasSustain(game)) return null;
  let result = game.cmd({ tipo: 'comprar_bencao', id });
  if (result?.pendente && typeof result.quandoChegar === 'function')
    result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta da compra incerta.')), 20000);
      result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
    });
  if (!result?.ok) return { ok: false, reason: result?.motivo || 'Compra recusada.' };
  const event = result.eventos?.find(item => item.tipo === 'bencao_comprada' && item.id === id);
  return { ok: true, moedas: event?.moedas ?? owl.preco, seconds: event?.resta_s ?? game.e.bencaos[id] };
}

export async function buyAfterClear(watcher, cycle, key, id) {
  watcher.purchasePending = true;
  const before = cycle.game.e.bencaos?.[id];
  try {
    const result = await buyBlessing(cycle, id, hasSustain);
    if (result) watcher.purchases.push({ key, ...result });
    if (!result?.ok || !(cycle.game.e.bencaos?.[id] > before)) cycle.finishedBlessings.add(key);
  } catch (error) {
    watcher.purchases.push({ key, uncertain: true, reason: error.message });
    cycle.finishedBlessings.add(key);
  } finally {
    watcher.purchasePending = false;
  }
}
