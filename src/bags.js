import { gradeCatalog, itemGrade } from './loot.js';
import { itemName } from './upgrade-hunt.js';

export const DEFAULT_BAG_THRESHOLD = 20;
export const MAX_BAG_THRESHOLD = 9999;
export function validBagThreshold(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_BAG_THRESHOLD;
}

export function validInventoryRules(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return false;
  return Object.entries(rules).every(([mode, rule]) => {
    if (!['sell', 'dismantle'].includes(mode) || typeof rule?.tier10 !== 'boolean') return false;
    const ids = new Set();
    const grades = new Set();
    return [rule.allow, rule.deny].every(list => Array.isArray(list) && list.every(item => {
      if (item?.grade !== undefined) {
        if (item.id !== undefined || typeof item.grade !== 'string' || !item.grade ||
            item.grade !== itemGrade(item) || grades.has(item.grade)) return false;
        grades.add(item.grade);
        return true;
      }
      if (typeof item?.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
          typeof item.name !== 'string' || !item.name.trim()) return false;
      ids.add(item.id);
      return true;
    }));
  });
}

// Runs inside the same-origin game frame. All mutations use the game's own commands.
export async function bagOperation(operation, tierSelections = [], rules = null, gradeOf = itemGrade,
  catalogOf = gradeCatalog, upgrade = null, normalizeName = itemName) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const win = frame?.contentWindow, ri = win?.RI, game = ri?.jogo, motor = win?.MotorRubiniIdle, doc = frame?.contentDocument;
  if (!game?.v || !game.e || !doc || !motor?.trocasRecomendadas || !ri?.item?.tiraOLote ||
      !ri.item.recomenda || !Array.isArray(ri.ouvintesDeComando))
    return { ok: false, reason: 'Inventário ainda indisponível.' };
  const queue = game.v.bags?.fila, items = game.v.bolsa;
  if (!Array.isArray(queue) || !Array.isArray(items)) return { ok: false, reason: 'Bolsa ainda carregando.' };
  const currentItems = () => {
    if (!Array.isArray(game.v?.bolsa)) throw new Error('Bolsa indisponível.');
    return game.v.bolsa;
  };
  const recommendations = () => {
    const result = motor.trocasRecomendadas(game.N, game.config, game.e, null, false, []);
    if (!Array.isArray(result?.trocas)) throw new Error('Recomendações indisponíveis.');
    return result.trocas;
  };
  const improved = item => !!(item?.melhor_que_o_vestido || item?.melhor_para_o_dono ||
    (Array.isArray(item?.comparacao) && item.comparacao.some(c => c?.melhor === true)));
  function tierDonors() {
    const ids = new Set();
    if (!tierSelections.length) return ids;
    if (typeof motor.gastosDoTier !== 'function') throw new Error('Reserva de tier indisponível.');
    for (const { hero, slot } of tierSelections) {
      const item = game.e?.herois?.[hero]?.equip?.[slot];
      const current = game.v.herois?.[hero]?.equip?.[slot]?.item;
      if (current?.id === item?.id && current?.tier >= 10) continue;
      if (item) for (const donor of motor.gastosDoTier(game.N, game.config, game.e, item.id))
        ids.add(donor.id);
    }
    return ids;
  }
  function eligible() {
    const reserved = tierDonors();
    const names = [upgrade?.food, upgrade?.target].filter(Boolean).map(name => normalizeName(name).toLowerCase());
    if (upgrade) for (const change of recommendations()) reserved.add(change.entra?.id);
    const candidates = currentItems().filter(i => i && !i.travado && !i.unico && !i.escondida &&
      !improved(i) && !reserved.has(i.id) && !names.includes(normalizeName(i.nome).toLowerCase()));
    if (!rules) return candidates;

    const catalog = game.config?.itens?.itens;
    if (!catalog?.length || !game.v.herois) throw new Error('Catálogo ou equipamentos indisponíveis.');
    const byName = new Map(), byId = new Map();
    for (const item of catalog) {
      byId.set(item.id, item);
      byName.set(item.nome, byName.has(item.nome) ? null : item);
    }
    // The bag id identifies a single copy. Use the catalog for rules shared by copies.
    const model = item => {
      const type = byId.get(item.base ?? item.item_id ?? item.itemId ?? item.id);
      if (type && (!item.nome || item.nome === type.nome)) return type;
      return byName.get(item.nome);
    };
    const ranks = new Map();
    catalogOf(game).forEach(({ id, name }, index) => {
      ranks.set(id, index);
      ranks.set(name.toLowerCase(), index);
    });
    const allowed = new Set(rules.allow.map(entry => entry.id));
    const denied = new Set(rules.deny.map(entry => entry.id));
    const allowedGrades = new Set(rules.allow.filter(entry => entry.grade).map(entry => ranks.get(entry.grade)));
    // Older accounts may have several protected grades. The lowest one covers the rest.
    const minimum = Math.min(...rules.deny.filter(entry => entry.grade).map(entry => ranks.get(entry.grade) ?? -1));
    const protectedModels = new Set();
    for (const [hero, character] of Object.entries(game.v.herois)) {
      for (const [index, slot] of Object.entries(character?.equip || {})) {
        const item = slot?.item;
        if (!item) continue;
        const raw = game.e.herois?.[hero]?.equip?.[index];
        const selectedForTier = tierSelections.some(selection =>
          selection.hero === hero && String(selection.slot) === index);
        if ((rules.tier10 || selectedForTier) && item.tier >= 10 && raw?.id === item.id) continue;
        const type = model(item);
        if (type) protectedModels.add(type.id);
        else if (item.nome) protectedModels.add(item.nome);
        else throw new Error('Equipamento sem identificação.');
      }
    }
    return candidates.filter(item => {
      const type = model(item);
      if (!type || denied.has(type.id)) return false;
      const rank = ranks.get(gradeOf(item) || gradeOf(type));
      if (minimum !== Infinity && (rank === undefined || rank >= minimum)) return false;
      return allowed.has(type.id) || (rank !== undefined && allowedGrades.has(rank)) ||
        (!protectedModels.has(type.id) && !protectedModels.has(type.nome));
    });
  }
  // The game uses the same Yes button for selling and dismantling.
  // Identify the dialog by its title, including when no item needs a warning.
  function disposalConfirmation(expectedCount, mode = 'dismantle') {
    const dialog = doc.querySelector('.certeza-fundo[role="alertdialog"]');
    if (!dialog) return null;
    const button = dialog.querySelector('[data-k="certeza-sim"]');
    if (!button || button.disabled || button.isConnected === false) return null;
    const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const title = normalize(dialog.querySelector('#certeza-titulo')?.textContent);
    const match = title.match(/\d+/);
    const count = match ? Number(match[0]) : null;
    if (!count || (expectedCount != null && count !== expectedCount)) return null;
    const selling = mode === 'sell';
    const translated = typeof ri.tN === 'function'
      ? normalize(ri.tN('v27.venda.' + (selling ? 'vender' : 'desmanchar'), count, { n: count })) : '';
    const english = (selling ? /^sell \d+ items?\?/ : /^dismantle \d+ items?\?/).test(title);
    const portuguese = (selling ? /^vender \d+ itens?\?/ : /^desmanchar \d+ itens?\?/).test(title);
    return (title === translated || english || portuguese) ? button : null;
  }
  const pendingDismantle = !!disposalConfirmation();
  const cascadeSummary = doc.querySelector('[data-k="v10-vestir"], [data-k="v10-guardar"]');
  const skipButton = doc.querySelector('[data-k="abrir-pular"]');
  const canSkip = !!(skipButton && !skipButton.disabled && skipButton.isConnected !== false);
  const opening = canSkip || !!(ri.abrir?.agora?.() && !cascadeSummary && !game.ui?.achado);
  const summaryEquip = doc.querySelector('[data-k="v10-vestir"]') || doc.querySelector('[data-k="ach-melhor"]');
  const busy = !!(game.parado || game.v.bags?.bag_esperando || ri.abrir?.esperando?.() ||
    (ri.abrir?.agora?.() && !game.ui?.achado && !cascadeSummary) ||
    doc.querySelector('.certeza-fundo'));
  const space = game.v.espaco;
  const capacity = space && !space.sem_limite && Number.isSafeInteger(space.casas) && space.casas > 0
    ? space.casas : space && !space.sem_limite && Number.isSafeInteger(space.colunas) &&
      Number.isSafeInteger(space.linhas) && space.colunas > 0 && space.linhas > 0
      ? space.colunas * space.linhas : null;
  if (operation === 'inspect') return { ok: true, count: queue.length,
    items: Number.isSafeInteger(space?.usadas) ? space.usadas : items.length, full: game.v.bags.cheia,
    capacity,
    eligible: eligible().length, recommended: Math.max(recommendations().length, items.filter(improved).length,
      summaryEquip && !summaryEquip.disabled ? 1 : 0),
    busy, pendingDismantle, canSkip, opening };
  if (game.parado) return { ok: false, reason: 'O jogo está pausado.' };
  if (operation === 'skip') {
    if (canSkip) { skipButton.click(); return { ok: true }; }
    return { ok: !opening, reason: opening ? 'Aguardando controle de pular.' : null };
  }
  if (busy) return { ok: false, reason: 'O jogo está ocupado.' };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function closeSummary() {
    const save = doc.querySelector('[data-k="v10-guardar"]');
    if (save && !save.disabled) { await delay(600); save.click(); }
    if (ri.abrir?.agora?.()) ri.abrir.guarda?.();
    if (game.ui?.achado && typeof game.fechaAchado === 'function') game.fechaAchado();
  }
  async function control(key) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const button = doc.querySelector('[data-k="' + key + '"]');
      if (button && !button.disabled && button.isConnected !== false) return button;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return null;
  }

  // Observe the actual game command, including its server acknowledgement.
  function observe(type, trigger) {
    return new Promise((resolve, reject) => {
      const listeners = ri.ouvintesDeComando;
      const cleanup = () => { clearTimeout(timer); const i = listeners.indexOf(listener); if (i >= 0) listeners.splice(i, 1); };
      const listener = (command, result, current) => {
        if (current !== game || command?.tipo !== type) return;
        cleanup(); resolve(result);
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error('Resposta do servidor incerta.')); }, 25000);
      listeners.push(listener);
      try {
        Promise.resolve(trigger()).then(started => {
          if (!started) { cleanup(); resolve({ ok: false, motivo: 'controle_indisponivel' }); }
        }, error => { cleanup(); reject(error); });
      } catch (error) { cleanup(); reject(error); }
    });
  }
  async function confirmOwnDialog(selector, count, mode) {
    // The game suppresses rapid clicks immediately after opening a dialog.
    await delay(700);
    const button = selector === '[data-k="troca-sim"]'
      ? doc.querySelector(selector) : disposalConfirmation(count, mode);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }
  let result;
  if (operation === 'keep') {
    await closeSummary();
    return { ok: true };
  } else if (operation === 'open') {
    if (!queue.length) return { ok: false, reason: 'Sem bags.' };
    await closeSummary();
    const key = queue.length === 1 ? 'abrir-bag' : 'abrir-todas';
    if (!doc.querySelector('[data-k="' + key + '"]')) ri.janelas?.abre?.('bolsa', true);
    const button = await control(key);
    if (!button) return { ok: false, reason: 'Botão Abrir todas indisponível.' };
    result = await observe('abrir_bag', () => { button.click(); return true; });
  } else if (operation === 'equip') {
    if (upgrade) return { ok: false, reason: 'A hunt por melhoria usa apenas os itens informados.' };
    const evidence = recommendations().length || currentItems().some(improved) || (summaryEquip && !summaryEquip.disabled);
    let prepared = false;
    if (!summaryEquip || summaryEquip.disabled) {
      prepared = !!ri.item.recomenda(game, null);
      if (!prepared) {
        if (evidence) return { ok: false, reason: 'Há indicação de melhoria, mas a troca não abriu.' };
        const keep = doc.querySelector('[data-k="v10-guardar"]');
        if (keep && !keep.disabled) {
          await delay(600);
          keep.click();
        }
        return { ok: true, skipped: true, equipmentVerified: true };
      }
    }
    // The cascade ignores clicks during the first 450 ms of its summary.
    if (doc.querySelector('[data-k="v10-vestir"]')) await delay(600);
    result = await observe('vestir_recomendado', () => {
      // The opened-bags summary has its own Equip recommended button.
      const summaryButton = doc.querySelector('[data-k="v10-vestir"]') || doc.querySelector('[data-k="ach-melhor"]');
      if (summaryButton && !summaryButton.disabled) summaryButton.click();
      else if (!prepared) return false;
      return confirmOwnDialog('[data-k="troca-sim"]');
    });
  } else if (operation === 'dismantle' || operation === 'sell') {
    const selling = operation === 'sell';
    if (!upgrade && (recommendations().length || currentItems().some(improved) || (summaryEquip && !summaryEquip.disabled)))
      return { ok: false, reason: 'Ainda há equipamentos recomendados.' };
    await closeSummary();
    if (!upgrade && (recommendations().length || currentItems().some(improved)))
      return { ok: false, reason: 'As recomendações mudaram. Desmanche bloqueado.' };
    const selected = eligible().slice(0, 120);
    if (!selected.length) return { ok: true, skipped: true };
    const preview = motor.previaDaSelecao(game.N, game.config, game.e, {
      como: selling ? 'vender' : 'desmanchar', ids: selected.map(i => i.id), marcas: selected.map(i => i.marca)
    });
    if (!preview?.ok || !Array.isArray(preview.ids) || preview.ids.length !== selected.length ||
        selected.some(item => !preview.ids.includes(item.id)))
      return { ok: false, reason: 'A prévia do jogo não corresponde aos itens selecionados.' };
    result = await observe(selling ? 'vender_lista' : 'desmanchar_lista', async () => {
      ri.item.tiraOLote(game, selected, !selling, 0);
      const dialog = doc.querySelector('.certeza-fundo');
      return dialog ? await confirmOwnDialog('[data-k="certeza-sim"]', selected.length, operation) : true;
    });
  } else return { ok: false, reason: 'Operação inválida.' };
  return { ok: !!result?.ok, equipmentVerified: operation === 'equip' && !!result?.ok,
    reason: result?.motivo || (result?.ok ? null : 'Operação recusada.') };
}

export const bagExpression = (operation, tierSelections = [], rules = null, upgrade = null) => {
  const call = '(' + bagOperation.toString() + ')(' +
    [operation, tierSelections, rules].map(value => JSON.stringify(value)).join(',') + ',(' +
    itemGrade.toString() + '),(' + gradeCatalog.toString() + '),' + JSON.stringify(upgrade) +
    ',(' + itemName.toString() + '))';
  if (operation === 'inspect') return call;
  return `(async () => {
    const watcher = globalThis.__rubiniGame || globalThis.window?.__rubiniGame;
    const upgrade = globalThis.window?.__rubiniUpgrade;
    if (watcher?.tierPending || upgrade?.upgradePending || watcher?.inventoryBusy ||
        (upgrade && (${JSON.stringify(operation)} === 'equip' || !${JSON.stringify(!!upgrade)})))
      return { tierPending: true };
    if (!watcher) return ${call};
    watcher.inventoryBusy = true;
    try { return await ${call}; }
    finally { watcher.inventoryBusy = false; }
  })()`;
};

// One operation per cycle. Failures require re-enabling the feature to avoid
// repeating a mutation whose delivery may be uncertain.
export function nextBagStep(cycle, inventory, threshold = DEFAULT_BAG_THRESHOLD, mode = 'dismantle', upgrade = false) {
  if (!['sell', 'dismantle'].includes(mode)) return { action: 'wait', status: 'Inventário automático desativado.' };
  if (!validBagThreshold(threshold)) threshold = DEFAULT_BAG_THRESHOLD;
  if (!inventory.ok) return { action: 'wait', status: inventory.reason };
  if (inventory.pendingDismantle)
    return { action: 'wait', status: 'Desmanche pendente · revise a confirmação no jogo.' };
  if (cycle.phase === 'animation') {
    if (inventory.canSkip) return { action: 'skip', status: 'Pulando animação das bags.' };
    if (inventory.opening || inventory.busy) return { action: 'wait', status: 'Aguardando resumo das bags.' };
    return { action: 'advance', phase: 'equip', status: 'Verificando equipamentos.' };
  }
  if (inventory.busy) return { action: 'wait', status: 'Aguardando o jogo.' };
  if (upgrade && cycle.phase !== 'idle') return { action: 'keep', status: 'Guardando itens da hunt por melhoria.' };
  if (cycle.phase === 'idle') {
    const halfFull = Number.isSafeInteger(inventory.capacity) && inventory.capacity > 0 &&
      inventory.items * 2 >= inventory.capacity;
    if (upgrade && halfFull && inventory.eligible) return mode === 'sell'
      ? { action: 'sell', status: 'Vendendo itens elegíveis da bolsa.' }
      : { action: 'dismantle', status: 'Desmontando itens elegíveis da bolsa.' };
    if (!upgrade && inventory.count === 0 && halfFull && (inventory.eligible || inventory.recommended)) {
      return { action: 'advance', phase: 'equip', status: 'Bolsa com pelo menos 50% de ocupação · verificando equipamentos.' };
    }
    if (inventory.count < threshold && !(upgrade && inventory.full && inventory.count > 0))
      return { action: 'wait', status: 'Aguardando ' + threshold + ' bags (' + inventory.count + '/' + threshold + ').' };
    return { action: 'open', status: 'Abrindo bags.' };
  }
  if (cycle.phase === 'equip') return !cycle.equipmentVerified || inventory.recommended
    ? { action: 'equip', status: 'Equipando recomendados.' }
    : { action: 'advance', phase: 'dismantle', status: 'Sem recomendação pendente.' };
  if (cycle.phase === 'dismantle') {
    if (!cycle.equipmentVerified) return { action: 'advance', phase: 'equip', status: 'Verificando equipamentos.' };
    if (inventory.recommended) return { action: 'advance', phase: 'equip', status: 'Reavaliando recomendações.' };
    if (inventory.eligible) return mode === 'sell'
      ? { action: 'sell', status: 'Vendendo itens restantes.' }
      : { action: 'dismantle', status: 'Desmontando itens restantes.' };
    if (inventory.count) return { action: 'open', status: 'Abrindo bags restantes.' };
    return { action: 'advance', phase: 'idle', status: 'Lote concluído. Itens protegidos foram preservados.' };
  }
  return { action: 'wait', status: 'Aguardando.' };
}

