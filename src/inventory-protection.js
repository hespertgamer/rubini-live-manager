import { gradeCatalog, itemGrade } from './loot.js';

// Evaluate the actual copy, including pieces whose grade differs from the catalog.
export function inventoryProtection(game, deny, powerLimit, items, raw, gradeOf = itemGrade, catalogOf = gradeCatalog) {
  const denied = new Set(deny.filter(entry => entry.id).map(entry => entry.id));
  const ranks = new Map();
  catalogOf(game).forEach(({ id, name }, index) => {
    ranks.set(id, index);
    ranks.set(name.toLowerCase(), index);
  });
  const minimum = Math.min(...deny.filter(entry => entry.grade).map(entry => ranks.get(entry.grade) ?? -1));
  const byName = new Map(), byId = new Map();
  if (deny.length) {
    for (const item of game.config?.itens?.itens || []) {
      byId.set(item.id, item);
      byName.set(item.nome, byName.has(item.nome) ? null : item);
    }
  }
  function blocked(item) {
    if (!item || item.travado || item.unico || item.nunca_vende || item.tier > 0 ||
        (powerLimit != null && (!Number.isFinite(item.forca) || item.forca > powerLimit))) return true;
    if (!deny.length) return false;
    const id = item.base ?? item.item_id ?? item.itemId ?? item.id;
    const base = byId.get(id);
    const model = base && (!item.nome || item.nome === base.nome) ? base : byName.get(item.nome);
    if (!model || denied.has(model.id) || denied.has(id)) return true;
    const rank = ranks.get(gradeOf(item) || gradeOf(model));
    return minimum !== Infinity && (rank === undefined || rank >= minimum);
  }
  const epic = ranks.get('epico') ?? ranks.get('epic');
  const strongest = new Map();
  const twoSlots = new Map();
  const protectedSlots = new Set();
  for (const item of items) {
    if (!item) continue;
    const copy = raw?.get(item.id);
    const grade = ranks.get(gradeOf(item));
    if (raw && (!copy || item.slots !== copy.slots || grade !== ranks.get(gradeOf(copy)))) {
      protectedSlots.add(item.id);
      continue;
    }
    if (!(item.slots >= 2) || (grade !== undefined && epic !== undefined && grade < epic)) continue;
    const model = item.base ?? item.nome;
    if (item.slots !== 2 || grade === undefined || epic === undefined || !model ||
        !Number.isFinite(item.forca) || (copy && (model !== (copy.base ?? copy.nome) || item.forca !== copy.forca))) {
      protectedSlots.add(item.id);
      continue;
    }
    if (item.tier !== 0 || (copy && copy.tier !== 0)) continue;
    strongest.set(model, Math.max(strongest.get(model) ?? -Infinity, item.forca));
    twoSlots.set(item.id, model);
  }
  return item => {
    const model = twoSlots.get(item.id);
    return protectedSlots.has(item.id) || (model !== undefined && item.forca >= strongest.get(model)) ||
      blocked(item) || (raw != null && blocked(raw.get(item.id)));
  };
}

export const protectionHelpers = [gradeCatalog, itemGrade, inventoryProtection];
