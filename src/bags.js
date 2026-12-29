import { gradeCatalog, itemGrade } from './loot.js';
import { itemName } from './upgrade-hunt.js';

export const DEFAULT_BAG_THRESHOLD = 20;
export const DEFAULT_BAG_FILL_PERCENT = 50;
export const MAX_BAG_THRESHOLD = 9999;
export function validBagThreshold(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_BAG_THRESHOLD;
}
export function validBagFillPercent(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 100;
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
export async function bagOperation(operation, rules = null, gradeOf = itemGrade,
  catalogOf = gradeCatalog, upgrade = null, normalizeName = itemName, powerLimit = null) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const win = frame?.contentWindow, ri = win?.RI, game = ri?.jogo, motor = win?.MotorRubiniIdle, doc = frame?.contentDocument;
  const direct = typeof game?.cmd === 'function';
  if (!game?.v || !game.e || !doc || (!direct && (!ri?.item?.tiraOLote || !Array.isArray(ri.ouvintesDeComando))))
    return { ok: false, reason: 'Inventário ainda indisponível.' };
  // The hidden game advances its state without refreshing the HUD on each tick.
  const stale = (Array.isArray(game.e.bags) && game.e.bags.length !== game.v.bags?.fila?.length) ||
    (Array.isArray(game.e.bolsa) && game.e.bolsa.length !== game.v.bolsa?.length);
  const refreshed = stale && typeof motor?.visao === 'function' ? motor.visao(game.N, game.config, game.e) : null;
  const view = refreshed ?? game.v;
  const queue = view.bags?.fila, items = view.bolsa;
  if (!Array.isArray(queue) || !Array.isArray(items)) return { ok: false, reason: 'Bolsa ainda carregando.' };
  function eligible() {
    // Only copies confirmed as tier zero in both game snapshots may be removed.
    if (!Array.isArray(game.e.bolsa)) return [];
    const raw = new Map(game.e.bolsa.map(item => [item?.id, item]));
    const auxiliary = globalThis.window?.__rubiniUpgrade?.upgradeCycle?.aux;
    const removable = item => item?.tier === 0 && !item.travado && !item.unico &&
      (powerLimit == null || (Number.isFinite(item.forca) && item.forca <= powerLimit)) &&
      item.id !== auxiliary?.originalId && item.id !== auxiliary?.id;
    const ranks = new Map();
    catalogOf(game).forEach(({ id, name }, index) => {
      ranks.set(id, index);
      ranks.set(name.toLowerCase(), index);
    });
    const epic = ranks.get('epico') ?? ranks.get('epic');
    const strongest = new Map();
    const candidates = [];
    const twoSlots = [];
    for (const item of refreshed?.bolsa ?? game.v.bolsa) {
      const copy = raw.get(item?.id);
      if (!copy || item.tier !== 0 || copy.tier !== 0 || item.slots !== copy.slots) continue;
      const grade = ranks.get(gradeOf(item));
      const rawGrade = ranks.get(gradeOf(copy));
      if (grade !== rawGrade) continue;
      const canRemove = removable(item) && removable(copy);
      if (item.slots >= 2 && (grade === undefined || epic === undefined || grade >= epic)) {
        if (item.slots !== 2 || grade === undefined || epic === undefined) continue;
        const model = item.base ?? item.nome;
        if (!model || model !== (copy.base ?? copy.nome) ||
            !Number.isFinite(item.forca) || item.forca !== copy.forca) continue;
        strongest.set(model, Math.max(strongest.get(model) ?? -Infinity, item.forca));
        if (canRemove) twoSlots.push({ item, model });
      } else if (canRemove) candidates.push(item);
    }
    // A weaker copy is eligible only if a strictly stronger two-slot copy stays in the bag.
    for (const { item, model } of twoSlots) {
      if (item.forca < strongest.get(model)) candidates.push(item);
    }
    if (!rules?.deny?.length) return candidates;

    const catalog = game.config?.itens?.itens;
    if (!catalog?.length) throw new Error('Catálogo ou equipamentos indisponíveis.');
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
    const denied = new Set(rules.deny.map(entry => entry.id));
    // Older accounts may have several protected grades. The lowest one covers the rest.
    const minimum = Math.min(...rules.deny.filter(entry => entry.grade).map(entry => ranks.get(entry.grade) ?? -1));
    return candidates.filter(item => {
      const type = model(item);
      if (!type || denied.has(type.id)) return false;
      const rank = ranks.get(gradeOf(item) || gradeOf(type));
      if (minimum !== Infinity && (rank === undefined || rank >= minimum)) return false;
      return true;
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
  const hasSummary = () => !!(game.ui?.achado || doc.querySelector('[data-k="v10-vestir"], [data-k="v10-guardar"]'));
  const summaryOpen = hasSummary();
  const skipButton = doc.querySelector('[data-k="abrir-pular"]');
  const waiting = !!ri.abrir?.esperando?.();
  const opening = !!(ri.abrir?.agora?.() && !summaryOpen);
  const canSkip = !waiting && !summaryOpen && !!((opening && typeof ri.abrir?.pula === 'function') ||
    (skipButton && !skipButton.disabled && skipButton.isConnected !== false));
  // A bag waiting for free space blocks opening, but selling can free that space.
  const blocked = !!view.bags.bag_esperando;
  const busy = !!(game.parado || waiting || opening || doc.querySelector('.certeza-fundo'));
  const space = view.espaco;
  const capacity = space && !space.sem_limite && Number.isSafeInteger(space.casas) && space.casas > 0
    ? space.casas : space && !space.sem_limite && Number.isSafeInteger(space.colunas) &&
      Number.isSafeInteger(space.linhas) && space.colunas > 0 && space.linhas > 0
      ? space.colunas * space.linhas : null;
  if (operation === 'inspect') return { ok: true, count: queue.length, firstBagId: queue[0]?.id,
    items: Number.isSafeInteger(space?.usadas) ? space.usadas : items.length, full: view.bags.cheia, blocked,
    capacity,
    eligible: eligible().length,
    powerProtected: (() => {
      if (powerLimit == null) return 0;
      const raw = new Map((Array.isArray(game.e.bolsa) ? game.e.bolsa : []).map(item => [item?.id, item]));
      return items.filter(item => {
        const power = raw.get(item?.id)?.forca;
        return (Number.isFinite(item?.forca) && item.forca > powerLimit) ||
          (Number.isFinite(power) && power > powerLimit);
      }).length;
    })(),
    summaryOpen,
    busy, pendingDismantle, canSkip, opening: opening || canSkip };
  if (game.parado) return { ok: false, reason: 'O jogo está pausado.' };
  if (operation === 'skip') {
    if (canSkip) {
      return { ok: true, keepClicked: await skipAnimation() };
    }
    return { ok: !opening, reason: opening ? 'Aguardando controle de pular.' : null };
  }
  if ((busy || blocked) && operation === 'open') return { ok: true, waitingForBatch: true };
  if (busy) return { ok: false, reason: 'O jogo está ocupado.' };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function clickSave(button) {
    if (!button || button.disabled || button.isConnected === false) return false;
    button.click();
    // The game ignores clicks during the first 450 ms of the summary.
    for (let attempt = 0; attempt < 12 && button.isConnected === true; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 40));
      if (button.disabled || button.isConnected === false || doc.querySelector('[data-k="v10-guardar"]') !== button) break;
      button.click();
    }
    return button.isConnected !== true || doc.querySelector('[data-k="v10-guardar"]') !== button;
  }
  async function saveAfterSkip() {
    const key = '[data-k="v10-guardar"]';
    const current = doc.querySelector(key);
    if (current && !current.disabled) return clickSave(current);
    if (!win.MutationObserver) return false;
    const button = await new Promise(resolve => {
      const finish = value => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(value);
      };
      const observer = new win.MutationObserver(() => {
        const save = doc.querySelector(key);
        if (save && !save.disabled) finish(save);
      });
      const timer = setTimeout(() => finish(null), 2500);
      observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    });
    return clickSave(button);
  }
  async function skipAnimation() {
    if (ri.abrir?.agora?.() && typeof ri.abrir.pula === 'function') {
      ri.abrir.pula();
      return closeSummary();
    }
    skipButton.click();
    return saveAfterSkip();
  }
  async function closeSummary() {
    const saved = ri.abrir?.agora?.() && ri.abrir.guarda?.();
    if (!saved && await clickSave(doc.querySelector('[data-k="v10-guardar"]'))) return true;
    if (game.ui?.achado && typeof game.fechaAchado === 'function') {
      game.fechaAchado();
      return true;
    }
    return !!saved;
  }
  async function control(key) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const button = doc.querySelector('[data-k="' + key + '"]');
      if (button && !button.disabled && button.isConnected !== false) return button;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return null;
  }

  // The game returns either a completed command or a server acknowledgement callback.
  function waitForResult(result) {
    if (!result?.pendente) return result;
    if (typeof result.quandoChegar !== 'function') throw new Error('Resposta do servidor incerta.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta do servidor incerta.')), 25000);
      result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
    });
  }
  // Older clients expose only the controls and the command listener.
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
  function stillEligible(selected) {
    const allowed = new Set(eligible().map(item => item.id));
    return selected.every(item => allowed.has(item.id));
  }
  async function confirmOwnDialog(selected, mode) {
    // The game suppresses rapid clicks immediately after opening a dialog.
    await delay(700);
    const button = disposalConfirmation(selected.length, mode);
    if (!button || button.disabled) return false;
    if (!stillEligible(selected)) return false;
    button.click();
    return true;
  }
  let result;
  if (operation === 'keep') {
    await closeSummary();
    return { ok: true };
  } else if (operation === 'open') {
    if (!queue.length) return { ok: true, waitingForBatch: true };
    await closeSummary();
    if (direct) {
      result = await waitForResult(game.cmd({ tipo: 'abrir_bag', todas: true }));
    } else {
      const key = 'abrir-todas';
      if (!doc.querySelector('[data-k="' + key + '"]')) ri.janelas?.abre?.('bolsa', true);
      const button = await control(key);
      if (!button) return { ok: true, waitingForBatch: true };
      result = await observe('abrir_bag', () => { button.click(); return true; });
    }
    if (result?.ok) {
      if (direct) {
        const skipClicked = !!(ri.abrir?.agora?.() && !ri.abrir.esperando?.() &&
          typeof ri.abrir.pula === 'function' && !hasSummary());
        if (skipClicked) ri.abrir.pula();
        return { ok: true, skipClicked, keepClicked: await closeSummary() };
      }
      // The game renders Skip asynchronously after acknowledging the batch.
      const skip = await control('abrir-pular');
      if (skip) skip.click();
      return { ok: true, skipClicked: !!skip, keepClicked: skip ? await saveAfterSkip() : false };
    }
  } else if (operation === 'dismantle' || operation === 'sell') {
    const selling = operation === 'sell';
    await closeSummary();
    const selected = eligible().slice(0, 120);
    if (!selected.length) return { ok: true, skipped: true };
    const ids = selected.map(i => i.id), marcas = selected.map(i => i.marca);
    const preview = motor.previaDaSelecao(game.N, game.config, game.e, {
      como: selling ? 'vender' : 'desmanchar', ids, marcas
    });
    if (!preview?.ok || !Array.isArray(preview.ids) || preview.ids.length !== selected.length ||
        selected.some(item => !preview.ids.includes(item.id)))
      return { ok: false, reason: 'A prévia do jogo não corresponde aos itens selecionados.' };
    if (!stillEligible(selected)) return { ok: true, skipped: true };
    const tipo = selling ? 'vender_lista' : 'desmanchar_lista';
    if (direct) {
      result = await waitForResult(game.cmd({ tipo, ids, marcas, perguntou: true }, true));
    } else {
      result = await observe(tipo, async () => {
        ri.item.tiraOLote(game, selected, !selling, 0);
        const dialog = doc.querySelector('.certeza-fundo');
        return dialog ? await confirmOwnDialog(selected, operation) : true;
      });
    }
  } else return { ok: false, reason: 'Operação inválida.' };
  return { ok: !!result?.ok, reason: result?.motivo || (result?.ok ? null : 'Operação recusada.') };
}

export const bagExpression = (operation, _tierSelections = [], rules = null, upgrade = null, powerLimit = null) => {
  const call = '(' + bagOperation.toString() + ')(' +
    [operation, rules].map(value => JSON.stringify(value)).join(',') + ',(' +
    itemGrade.toString() + '),(' + gradeCatalog.toString() + '),' + JSON.stringify(upgrade) +
    ',(' + itemName.toString() + '),' + JSON.stringify(powerLimit) + ')';
  if (operation === 'inspect') return call;
  return `(async () => {
    const watcher = globalThis.__rubiniGame || globalThis.window?.__rubiniGame;
    const upgrade = globalThis.window?.__rubiniUpgrade;
    if (watcher?.tierPending || watcher?.purchasePending || upgrade?.upgradePending || upgrade?.skillPending || watcher?.inventoryBusy ||
        (upgrade && !upgrade.upgrade?.farmMode && !${JSON.stringify(!!upgrade)}))
      return { tierPending: true };
    if (!watcher) return ${call};
    watcher.inventoryBusy = true;
    try { return await ${call}; }
    finally { watcher.inventoryBusy = false; }
  })()`;
};

// One operation per cycle. Failures require re-enabling the feature to avoid
// repeating a mutation whose delivery may be uncertain.
export function nextBagStep(cycle, inventory, threshold = DEFAULT_BAG_THRESHOLD, mode = 'dismantle', upgrade = false,
  fillPercent = DEFAULT_BAG_FILL_PERCENT) {
  if (!['sell', 'dismantle'].includes(mode)) return { action: 'wait', status: 'Inventário automático desativado.' };
  if (!validBagThreshold(threshold)) threshold = DEFAULT_BAG_THRESHOLD;
  if (!validBagFillPercent(fillPercent)) fillPercent = DEFAULT_BAG_FILL_PERCENT;
  if (!inventory.ok) return { action: 'wait', status: inventory.reason };
  if (inventory.pendingDismantle)
    return { action: 'wait', status: 'Desmanche pendente · revise a confirmação no jogo.' };
  if (cycle.phase === 'animation') {
    if (inventory.canSkip) return { action: 'skip', status: 'Pulando animação das bags.' };
    if (inventory.summaryOpen && !inventory.busy) return { action: 'keep', status: 'Guardando na bolsa.' };
    if (inventory.opening || inventory.busy) return { action: 'wait', status: 'Aguardando resumo das bags.' };
    return { action: 'advance', phase: 'dispose', status: 'Verificando itens elegíveis.' };
  }
  if (inventory.busy) return { action: 'wait', status: 'Aguardando o jogo.' };
  const dispose = mode === 'sell'
    ? { action: 'sell', status: 'Vendendo itens elegíveis da bolsa.' }
    : { action: 'dismantle', status: 'Desmontando itens elegíveis da bolsa.' };
  const reachedFill = Number.isSafeInteger(inventory.capacity) && inventory.capacity > 0 &&
    inventory.items * 100 >= inventory.capacity * fillPercent;
  if (inventory.blocked && !(reachedFill && inventory.eligible))
    return { action: 'wait', status: 'Aguardando espaço na bolsa para abrir as bags.' };
  if (cycle.phase === 'idle') {
    if (reachedFill && inventory.eligible) return dispose;
    if (inventory.count < threshold && !(upgrade && inventory.full && inventory.count > 0))
      return { action: 'wait', status: 'Aguardando ' + threshold + ' bags (' + inventory.count + '/' + threshold +
        '). Venda/desmanche a partir de ' + fillPercent + '% da bolsa.' };
    return { action: 'open', status: 'Abrindo bags.' };
  }
  if (cycle.phase === 'dispose') {
    if (reachedFill && inventory.eligible) return dispose;
    if (inventory.summaryOpen) return { action: 'keep', status: 'Guardando itens protegidos.' };
    if (inventory.count) return { action: 'open', status: 'Abrindo bags restantes.' };
    return { action: 'advance', phase: 'idle', status: inventory.eligible
      ? 'Itens elegíveis aguardam ' + fillPercent + '% de preenchimento da bolsa.'
      : 'Lote concluído. Itens protegidos foram preservados.' };
  }
  return { action: 'wait', status: 'Aguardando.' };
}

