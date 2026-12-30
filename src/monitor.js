import { randomUUID } from 'node:crypto';
import { skillsExpression } from './skills.js';
import { legacyExpression, planRedistribution } from './legacy-apply.js';
import { browserIds, browserName, findProfilePages, inspectProfileTargets, evaluatePage, openProfile, openLoginProfile, isProfileRunning, discoverBrowserProfiles } from './chrome.js';
import { BackgroundSessions } from './background-session.js';
import { gameWatcherExpression } from './fury-action.js';
import { upgradeWatcherExpression } from './upgrade-hunt.js';
import { identityExpression, gameTelemetryExpression } from './telemetry.js';
import { bagExpression, nextBagStep, DEFAULT_BAG_THRESHOLD } from './bags.js';
import { RecoveryMonitor } from './recovery.js';
import { inventoryMode, huntMode, farmImprovementEnabled } from './accounts.js';
import { HuntMonitor } from './hunt.js';
import { collectEventExpression } from './events.js';
import { streamChestExpression } from './stream-chest.js';
import { tierAttemptKey, tierResource } from './tier.js';
import { clearHistoryExpression } from './history.js';
import { gradeCatalog, lootExpression } from './loot.js';

// An open page may still have the combined watcher from a previous manager run.
function combatExpression(settings) {
  return `(() => {
    const watcher = window.__rubiniGame;
    if (watcher?.checks && !Array.isArray(watcher.checks)) {
      watcher.stopUpgrade?.();
      watcher.upgrade = null;
      watcher.checks = [];
    }
    return ${gameWatcherExpression(settings)};
  })()`;
}

export class FuryMonitor {
  constructor(store, history = null) {
    this.store = store;
    this.history = history;
    this.historyBusy = new Set();
    this.states = new Map();
    this.busy = new Set();
    this.bagBusy = new Set();
    this.savingHunt = new Set();
    this.tierMigrated = new Set();
    this.legacyBusy = new Set();
    this.legacyPlans = new Map();
    this.skillPlans = new Map();
    this.bagCycles = new Map();
    this.recovery = new RecoveryMonitor({ onAttempt: (id, method, status) =>
      this.logAction(id, 'recovery', status, { method }) });
    this.hunt = new HuntMonitor(store, evaluatePage, (...args) => this.logAction(...args));
    this.eventPages = new Map();
    this.background = new BackgroundSessions();
    this.eventBusy = new Set();
    this.chestBusy = new Set();
    this.removing = new Set();
    this.discovery = { status: 'Aguardando busca', imported: 0 };
    this.discovering = null;
  }
  profile(id) { return this.store.profile(this.store.get(id)); }
  async removeAccount(id) {
    this.store.get(id);
    if (this.removing.has(id)) throw new Error('Exclusão já em andamento.');
    this.removing.add(id);
    try {
      const deadline = Date.now() + 30000;
      const active = () => this.busy.has(id) || this.busy.has('open:' + id) ||
        this.legacyBusy.has(id) || this.bagBusy.has(id) || this.eventBusy.has(id) || this.chestBusy.has(id) ||
        this.hunt.busy.has(id) || this.historyBusy.has(id);
      while (active()) {
        if (Date.now() >= deadline) throw new Error('Conta ainda em operação. Tente novamente.');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (this.discovering) await this.discovering;
      await this.store.update(id, { furyEnabled: false, huntMode: 'off' });
      await this.syncGame(id);
      await this.hunt.tick(id, null, this.store.get(id), this.state(id));
      await this.store.remove(id);
      this.states.delete(id);
      this.tierMigrated.delete(id);
      this.eventPages.delete(id);
      this.bagCycles.delete(id);
      this.legacyPlans.delete(id);
      this.skillPlans.delete(id);
      this.recovery.clear(id);
      return { ok: true };
    } finally { this.removing.delete(id); }
  }
  async discover() {
    if (this.discovering) return this.discovering;
    this.discovering = this.scan().finally(() => { this.discovering = null; });
    return this.discovering;
  }
  async scan() {
    try {
      const scans = await Promise.all(browserIds.map(async browser => ({
        browser, ...await discoverBrowserProfiles(browser)
      })));
      if (scans.every(scan => scan.unavailable)) throw new Error('Não foi possível listar os processos dos navegadores.');
      let imported = 0;
      for (const { browser, profiles } of scans) {
        for (const profile of profiles) {
          const targets = await inspectProfileTargets(profile, browser);
          for (const page of targets.pages) {
            let identity;
            try { identity = await evaluatePage(page, identityExpression); } catch { continue; }
            if (!identity?.connected || !identity.nickname) continue;
            const before = this.store.accounts.length;
            await this.store.importSession(profile, identity.nickname, browser);
            imported += this.store.accounts.length - before;
          }
        }
      }
      this.discovery = { status: 'Busca concluída.', imported };
    } catch (error) {
      this.discovery = { status: 'Falha na busca: ' + error.message, imported: 0 };
    }
    return this.discovery;
  }
  state(id) {
    if (!this.states.has(id)) this.states.set(id, { status: 'Aguardando navegador', clicks: 0, lastClick: null, identity: null });
    return this.states.get(id);
  }
  async recordImprovement(id, identity) {
    const remaining = identity.improvement?.remaining;
    if (!this.history || !Number.isSafeInteger(remaining) || remaining < 1) return;
    const state = this.state(id);
    const previous = state.lastImprovementCount;
    const { count, available, consumed } = identity.improvement;
    if (previous === remaining && count === state.lastImprovementRaw && available === state.lastImprovementAvailable &&
        consumed === state.lastImprovementConsumed) return;
    const details = { remaining, phase: identity.hunts?.current ?? identity.improvement.phase,
      perEpisode: identity.perEpisode, count, available, consumed };
    if (previous != null) details.previous = previous;
    try {
      await this.history.action(id, 'bags_improvement', previous == null ? 'leitura' : 'atualizado', details);
      state.lastImprovementCount = remaining;
      state.lastImprovementConsumed = consumed;
      state.lastImprovementRaw = count;
      state.lastImprovementAvailable = available;
    } catch (error) { state.historyError = 'Falha ao salvar histórico: ' + error.message; }
  }
  async logAction(id, action, status = 'ok', details = {}) {
    if (!this.history) return;
    try { await this.history.action(id, action, status, details); }
    catch (error) { this.state(id).historyError = 'Falha ao salvar histórico: ' + error.message; }
  }
  async skills(id, request) {
    const account = this.store.get(id);
    const page = this.eventPages.get(id);
    const nickname = account.gameNickname;
    if (!page || !nickname || this.removing.has(id) || this.legacyBusy.has(id) || this.busy.has('open:' + id))
      throw new Error('Conecte a conta e aguarde o término das operações em andamento.');
    const plan = this.skillPlans.get(id);
    const action = request.action;
    if (action === 'simulate') {
      const { build } = request;
      const response = await evaluatePage(page, skillsExpression(nickname, { action, build }),
        { awaitPromise: true, timeout: 45000 });
      if (!response?.ok) throw new Error(response?.reason || 'Simulação indisponível.');
      if (page !== this.eventPages.get(id)) throw new Error('A sessão mudou. Simule novamente.');
      const simulation = randomUUID();
      this.skillPlans.set(id, { simulation, page, nickname, result: response.result });
      const { signature, ...visible } = response.result;
      return { ...visible, simulation };
    }
    if (!plan || plan.page !== page || plan.nickname !== nickname || plan.simulation !== request.simulation ||
        !['quote', 'apply'].includes(action)) throw new Error('Simule novamente com a conta conectada.');
    const swap = request.swap === true;
    if (action === 'apply' && (!plan.quote || plan.quote !== request.quote || plan.swap !== swap))
      throw new Error('Confirmação expirada. Simule novamente.');
    const applying = action === 'apply';
    if (applying) {
      this.skillPlans.delete(id);
      this.legacyBusy.add(id);
    }
    try {
      if (applying) await this.waitForAccount(id, page);
      const response = await evaluatePage(page, skillsExpression(nickname, { action, plan: plan.result, swap }),
        { awaitPromise: true, timeout: applying ? 120000 : 15000 });
      if (applying) await this.logAction(id, 'skills', response?.ok ? 'ok' : 'interrompido',
        { build: plan.result.build, completed: response?.completed,
          ...response?.finances,
          ...(swap && { incoming: plan.result.suggestion.incoming, outgoing: plan.result.suggestion.outgoing }) });
      if (!response?.ok) throw new Error(response?.reason || 'Não foi possível confirmar a distribuição.');
      if (applying) return response;
      if (this.skillPlans.get(id) !== plan) throw new Error('A simulação mudou.');
      plan.swap = swap;
      plan.quote = randomUUID();
      return { ...response, quote: plan.quote };
    } finally {
      if (applying) this.legacyBusy.delete(id);
    }
  }
  async waitForAccount(id, page) {
    const deadline = Date.now() + 10000;
    while (this.busy.has(id) || this.bagBusy.has(id) || this.hunt.busy.has(id) ||
           this.eventBusy.has(id) || this.chestBusy.has(id)) {
      if (Date.now() >= deadline) throw new Error('Conta em operação. Simule novamente em instantes.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (this.eventPages.get(id) !== page) throw new Error('A sessão mudou. Simule novamente.');
  }
  rememberLegacy(id, board, order, keep) {
    const account = this.store.get(id);
    const page = this.eventPages.get(id);
    if (!page || !account.gameNickname || this.legacyBusy.has(id)) return null;
    const target = keep ? board.tiles.filter(tile => tile.active).map(tile => tile.id) : [];
    const simulation = randomUUID();
    this.legacyPlans.set(id, { simulation, page, nickname: account.gameNickname, board, target: [...target, ...order] });
    return simulation;
  }
  async quoteLegacy(id, simulation) {
    const plan = this.legacyPlans.get(id);
    if (!plan || plan.simulation !== simulation || this.eventPages.get(id) !== plan.page)
      throw new Error('Simule novamente com a conta conectada.');
    plan.quote = null;
    const snapshot = await evaluatePage(plan.page, legacyExpression(plan.nickname, { board: plan.board }), { awaitPromise: true });
    if (!snapshot?.ok) throw new Error(snapshot?.reason || 'Não foi possível consultar o tabuleiro.');
    const options = planRedistribution(plan.board, plan.target, snapshot.price, snapshot.resetPrice, snapshot.balance);
    if (plan.progress) {
      options.switchBoard = null;
      const { spent, resetCost, method } = plan.progress;
      options.savings = method === 'nodes' ? Math.max(0, resetCost - spent - options.nodes.cost) : 0;
    }
    if (this.legacyPlans.get(id) !== plan) throw new Error('A simulação mudou. Confira os valores novamente.');
    const quote = randomUUID();
    plan.quote = { quote, options };
    const { balance, price, savings, reset, nodes } = options;
    return { quote, balance, price, savings, previousSpend: plan.progress?.spent,
      montage: plan.board.montage, switchBoard: options.switchBoard && { number: options.switchBoard.number, cost: 0 },
      reset: { cost: reset.cost, removed: reset.removed, added: reset.added },
      nodes: { cost: nodes.cost, removed: nodes.removed, added: nodes.added } };
  }
  async applyLegacy(id, quote, method) {
    const plan = this.legacyPlans.get(id);
    if (!plan?.quote || plan.quote.quote !== quote || !['nodes', 'reset', 'switchBoard'].includes(method) ||
        this.eventPages.get(id) !== plan.page || this.removing.has(id) || this.legacyBusy.has(id) || this.busy.has('open:' + id))
      throw new Error('Confirmação inválida ou expirada. Confira a simulação.');
    const { options } = plan.quote;
    const choice = options[method];
    if (plan.progress && method === 'reset') throw new Error('A continuação usa apenas os nós restantes.');
    if (!choice || (method !== 'switchBoard' && !choice.removed && !choice.added) || (method === 'reset' && !choice.removed))
      throw new Error('Não há alterações para aplicar.');
    if (choice.cost > options.balance) throw new Error('Saldo de gold insuficiente.');
    this.legacyPlans.delete(id);
    this.legacyBusy.add(id);
    try {
      await this.waitForAccount(id, plan.page);
      const request = { board: plan.board, target: plan.target, steps: choice.steps, cost: choice.cost,
        price: options.price, resetPrice: options.reset.cost };
      let result;
      try {
        result = await evaluatePage(plan.page, legacyExpression(plan.nickname, request), { awaitPromise: true, timeout: 30000 });
      } catch {
        throw new Error('Resposta incerta. Confira o tabuleiro no jogo antes de simular novamente.');
      }
      const state = this.state(id);
      if (result?.board && state.identity) state.identity.legacy = result.board;
      const details = { method: method === 'switchBoard' ? 'Montagem ' + (choice.number + 1) :
        method === 'nodes' ? 'Por nós' : 'Reset completo',
        spent: Number.isFinite(result?.charged) ? { moedas: result.charged } : undefined,
        balance: result?.balance };
      if (!result?.ok) {
        const reason = result?.reason || 'Resposta incerta do jogo.';
        await this.logAction(id, 'legacy', 'interrompido', { ...details, reason });
        const progress = result?.completed === 1 ? '1 alteração confirmada. ' :
          result?.completed ? result.completed + ' alterações confirmadas. ' : '';
        if (!result?.completed || !result.board || result.board.montage !== plan.board.montage)
          throw new Error(progress + reason);
        // Keep the original target, but invalidate the consumed confirmation.
        // A continuation must be quoted against the newly confirmed board.
        const previous = plan.progress || { spent: 0, resetCost: options.reset.cost, method };
        const simulation = randomUUID();
        this.legacyPlans.set(id, { ...plan, simulation, board: result.board, quote: null,
          progress: { ...previous, spent: previous.spent + result.charged } });
        return { interrupted: progress + reason, simulation };
      }
      const saved = method === 'nodes' ? options.savings : 0;
      let total = this.store.get(id).legacySavings ?? 0;
      if (saved > 0) {
        try { total = await this.store.recordLegacySavings(id, saved); }
        catch { throw new Error('Board aplicado. Falha ao gravar a economia no disco.'); }
      }
      await this.logAction(id, 'legacy', 'ok', { ...details, saved });
      return { spent: (plan.progress?.spent ?? 0) + result.charged, saved, total };
    } finally {
      this.legacyBusy.delete(id);
      void this.tick(id);
    }
  }
  async searchLoot(id, request) {
    const account = this.store.get(id);
    const nickname = account.gameNickname || this.state(id).identity?.nickname;
    if (request?.grades === true && !nickname) return { ok: true, grades: gradeCatalog() };
    if (!nickname) throw new Error('Conecte a conta para consultar o catálogo.');
    const query = typeof request?.query === 'string' ? request.query.trim().slice(0, 80) : '';
    const itemId = typeof request?.itemId === 'string' ? request.itemId.slice(0, 120) : undefined;
    const catalog = request?.catalog === true;
    const grade = catalog && typeof request.grade === 'string' ? request.grade.slice(0, 80) : undefined;
    const slot = catalog && typeof request.slot === 'string' ? request.slot.slice(0, 80) : undefined;
    for (const page of await findProfilePages(this.profile(id), account.browser)) {
      const result = await evaluatePage(page, lootExpression(nickname, { query, itemId, uniqueOnly: request.uniqueOnly === true,
        grades: request?.grades === true, catalog, grade, slot }), { awaitPromise: true, timeout: 30000 });
      if (result?.ok) return result;
    }
    if (request?.grades === true) return { ok: true, grades: gradeCatalog() };
    throw new Error('Sessão ou catálogo do jogo indisponível.');
  }
  async collectClears(id, page, nickname) {
    if (!this.history || !nickname || this.historyBusy.has(id)) return;
    this.historyBusy.add(id);
    try {
      const batch = await evaluatePage(page, clearHistoryExpression('peek', nickname));
      if (!batch?.entries?.length) return;
      await this.history.add(id, batch.entries);
      const state = this.state(id);
      for (const entry of batch.entries) {
        if (entry.action === 'legendary_drop' &&
            (state.legendarySession !== batch.session || entry.seq > (state.legendarySequence ?? 0))) {
          state.legendarySession = batch.session;
          state.legendarySequence = entry.seq;
          state.legendaryAlerts = (state.legendaryAlerts || 0) + 1;
        }
      }
      await evaluatePage(page, clearHistoryExpression('ack', nickname, {
        session: batch.session, seq: batch.entries.at(-1).seq
      }));
      this.state(id).historyError = null;
    } catch (error) { this.state(id).historyError = 'Falha ao registrar clears: ' + error.message; }
    finally { this.historyBusy.delete(id); }
  }
  resetBags(id) { this.bagCycles.delete(id); }
  async recordBlessing(id, state, key, result) {
    if (result.ok) {
      if (state.identity?.[key]) state.identity[key].seconds = result.seconds;
      await this.logAction(id, key, result.awaitingConfirmation ? 'aguardando confirmação' : 'ok',
        { spent: result.spent, moedas: result.spent?.moedas ?? result.moedas,
          balance: result.balance, seconds: result.seconds });
    } else {
      await this.logAction(id, key, result.uncertain ? 'incerta' : 'recusada',
        { reason: result.reason, spent: result.spent, balance: result.balance });
    }
  }
  async runBags(id, page, account, state) {
    const mode = inventoryMode(account);
    const fillPercent = account.bagFillPercent;
    const powerLimit = account.bagPowerLimit;
    let cycle = this.bagCycles.get(id);
    if (!cycle) { cycle = { phase: 'idle', halted: false }; this.bagCycles.set(id, cycle); }
    let attemptedAction = null;
    let inventory;
    try {
      if (cycle.phase === 'animation' && cycle.animationDeadline < Date.now())
        throw new Error('A animação demorou além do esperado. Revise a abertura.');
      const rules = account.inventoryRules?.[mode];
      const upgrade = huntMode(account) === 'upgrade' ? account.upgrade : null;
      inventory = await evaluatePage(page, bagExpression('inspect', [], rules, upgrade, powerLimit), { awaitPromise: true });
      const counts = inventory?.ok ? { powerProtected: inventory.powerProtected, eligible: inventory.eligible } : {};
      if (mode === 'off') {
        state.bags = { status: 'Automação de bags desativada.', ...counts };
        return;
      }
      if (cycle.halted) {
        state.bags = { status: cycle.error, halted: true }; return;
      }
      if (cycle.retryOpen) {
        if (!inventory.ok || inventory.busy || Date.now() < cycle.retryOpen.at) return;
        if (inventory.firstBagId !== cycle.retryOpen.firstBagId || inventory.summaryOpen) {
          cycle.phase = 'dispose';
          cycle.retried = false;
        } else {
          cycle.retried = true;
        }
        delete cycle.retryOpen;
      }
      const step = nextBagStep(cycle, inventory, account.bagThreshold ?? DEFAULT_BAG_THRESHOLD, mode,
        !!upgrade || !!state.farmImprovement,
        fillPercent);
      state.bags = { status: step.status, count: inventory.count ?? null, ...counts };
      if (step.action === 'advance') {
        cycle.phase = step.phase;
        return;
      }
      if (step.action === 'wait') return;
      const current = this.store.get(id);
      if (inventoryMode(current) !== mode || current.inventoryRules?.[mode] !== rules ||
          current.bagFillPercent !== fillPercent || current.bagPowerLimit !== powerLimit ||
          (huntMode(current) === 'upgrade' ? current.upgrade : null) !== upgrade) return;
      attemptedAction = step.action;
      const result = await evaluatePage(page, bagExpression(step.action, [], rules, upgrade, powerLimit),
        { awaitPromise: true, timeout: 32000 });
      if (result?.tierPending) return;
      if (result?.waitingForBatch) {
        state.bags.status = 'Aguardando disponibilidade de Abrir todas.';
        cycle.phase = 'idle';
        return;
      }
      if (!result?.ok) throw new Error(result?.reason || 'Operação recusada.');
      await this.logAction(id, 'bags_' + step.action, result.skipped ? 'sem alteração' : 'ok');
      if (step.action === 'open') {
        cycle.retried = false;
        if (result.skipClicked) await this.logAction(id, 'bags_skip', 'ok');
        cycle.phase = 'animation';
        cycle.animationDeadline = Date.now() + 45000;
      }
      if (result.keepClicked) await this.logAction(id, 'bags_keep', 'ok');
      if (step.action === 'keep' || result.keepClicked) cycle.phase = 'dispose';
    } catch (error) {
      if (attemptedAction) await this.logAction(id, 'bags_' + attemptedAction, 'falhou ou incerto', { reason: error.message });
      if (attemptedAction === 'open' && !cycle.retried && inventory?.firstBagId != null) {
        cycle.retryOpen = { firstBagId: inventory.firstBagId, at: Date.now() + 3000 };
        state.bags = { status: 'Conferindo a fila após falha na abertura.' };
        return;
      }
      cycle.halted = true;
      cycle.error = 'Bags pausadas · ' + error.message + ' Desative e ative após revisar a bolsa.';
      state.bags = { status: cycle.error, halted: true };
    }
  }
  async migrateTierAttempts(id, account) {
    // The previous version saved the donor even after a confirmed failed roll.
    // Only the last recorded attempt for a slot can match that old history entry.
    if (account.tierAttempts?.length && this.history) {
      const history = await this.history.list(id, { type: 'action', limit: 500 });
      const latest = new Map();
      for (const key of account.tierAttempts) {
        let parsed;
        try { parsed = JSON.parse(key); } catch { continue; }
        if (!Array.isArray(parsed)) continue;
        const [hero, slot, , tier] = parsed;
        latest.set(JSON.stringify([hero, slot, tier]), key);
      }
      const reviewed = new Set();
      for (const row of history.entries) {
        if (row.action !== 'tier') continue;
        const { hero, slot, tier, key } = row.details || {};
        const target = JSON.stringify([hero, slot, tier]);
        const attempt = key || latest.get(target);
        latest.delete(target);
        if (!attempt || reviewed.has(attempt)) continue;
        reviewed.add(attempt);
        if (row.status === 'tier_falhou' || (row.status === 'recusado' && tierResource(row.details.reason)))
          await this.store.releaseTierAttempt(id, attempt);
      }
    }
  }
  async syncGame(id, reset = false) {
    const page = this.eventPages.get(id);
    if (!page) return;
    const account = this.store.get(id);
    const state = this.state(id);
    const selections = account.tierEnabled && !this.removing.has(id) ? account.tierSelections : [];
    const mode = huntMode(account);
    const farm = farmImprovementEnabled(account);
    const clearPhase = account.clearPhase ?? 'latest';
    const upgrade = this.removing.has(id) ? null : mode === 'upgrade' ? account.upgrade : farm ? { farmMode: mode, clearPhase } : null;
    const blessings = this.removing.has(id) ? [] : [['owl', 'xp'], ['clover', 'sorte'], ['mill', 'po']]
      .filter(([key]) => account[key + 'Enabled'] === true);
    const settings = { selections, blessings, clearPhase, reset, attempts: account.tierAttempts || [],
      enabled: account.furyEnabled && !this.removing.has(id),
      raidEnabled: account.raidEnabled && !this.removing.has(id),
      mode: account.furyMode || 'all', nickname: state.identity?.nickname?.toLowerCase() };
    try {
      if (selections?.length && !this.tierMigrated.has(id)) {
        await this.migrateTierAttempts(id, account);
        this.tierMigrated.add(id);
        settings.attempts = account.tierAttempts || [];
      }
      if (upgrade || state.hunt?.mode === 'upgrade' || state.farmImprovement) {
        const status = await evaluatePage(page, upgradeWatcherExpression(upgrade, settings.nickname))
          .catch(error => upgrade?.farmMode ? { active: true, status: error.message } : 'Melhoria · ' + error.message);
        if (upgrade?.farmMode) {
          state.farmImprovement = { active: status?.active, status: status?.status };
        } else {
          if (state.farmImprovement?.active) delete state.hunt;
          delete state.farmImprovement;
          if (upgrade) state.hunt = { mode: 'upgrade', status };
        }
      }
      // Read the current rules after the asynchronous hunt and migration checks.
      settings.inventoryRules = account.inventoryRules;
      settings.bagPowerLimit = account.bagPowerLimit;
      const result = await evaluatePage(page, combatExpression(settings));
      for (const purchase of result.purchases || [])
        await this.recordBlessing(id, state, purchase.key, purchase);
      state.raidStatus = settings.raidEnabled ? result.raidStatus : null;
      for (const entry of result.raidResults) {
        await this.logAction(id, 'raid', entry.confirmed ? 'confirmada' : 'sem confirmação', { raid: entry.id });
      }
      if (selections?.length) {
        state.tier = { ...state.tier, status: result.tierStatus || 'Aguardando equipamento.' };
      }
      for (const action of result.tierResults) {
        const { candidate, outcome, reason, uncertain, spent, balance } = action;
        const key = tierAttemptKey(candidate);
        if (outcome === 'tier_falhou' || action.resource)
          await this.store.releaseTierAttempt(id, key);
        else await this.store.recordTierAttempt(id, key);
        const status = outcome || (uncertain ? 'incerto' : action.ok ? 'enviado' : 'recusado');
        state.tier = { status: (outcome === 'tier_subiu' ? 'Tier aumentado' :
          outcome === 'tier_falhou' ? 'Tentativa falhou' : reason || status) + ' · ' + candidate.hero +
          ' · espaço ' + (candidate.slot + 1), attempts: (state.tier?.attempts || 0) + 1 };
        await this.logAction(id, 'tier', status, { hero: candidate.hero, slot: candidate.slot,
          tier: candidate.tier, key, reason, spent, balance });
      }
      state.status = result.status;
      for (const action of result.results) {
        if (action.ok) {
          state.clicks++;
          state.lastClick = action.at;
          await this.logAction(id, 'fury');
        } else {
          await this.logAction(id, 'fury', 'incerto', { reason: action.reason });
        }
      }
    } catch (error) {
      state.status = 'Monitor · ' + error.message;
      if (settings.raidEnabled) state.raidStatus = state.status;
      if (upgrade && !upgrade.farmMode) state.hunt = { mode: 'upgrade', status: state.status };
      if (selections?.length) state.tier = { ...state.tier, status: state.status };
    }
  }
  stopGame(id) {
    this.state(id).raidStatus = null;
    const page = this.eventPages.get(id);
    if (page) {
      this.background.release(page);
      void evaluatePage(page, combatExpression({ enabled: false })).catch(() => {});
      if (this.state(id).hunt?.mode === 'upgrade' || this.state(id).farmImprovement)
        void evaluatePage(page, upgradeWatcherExpression(null)).catch(() => {});
    }
    this.eventPages.delete(id);
  }
  async runStreamChest(id) {
    if (this.removing.has(id) || this.legacyBusy.has(id)) return;
    if (this.chestBusy.has(id)) return;
    let account;
    try { account = this.store.get(id); } catch { return; }
    const state = this.state(id), page = this.eventPages.get(id);
    const nickname = account.gameNickname || state.identity?.nickname;
    if (!page || !nickname) { state.streamChest = { status: 'Aguardando sessão.' }; return; }
    this.chestBusy.add(id);
    try {
      const result = await evaluatePage(page, streamChestExpression(nickname, !!account.streamChestEnabled), { awaitPromise: true, timeout: 22000 });
      if (result?.status === 'champion_requested') {
        state.championChest = { status: 'Baú do Campeão solicitado.' };
        await this.logAction(id, 'champion_chest', 'requested', {});
      } else if (result?.status === 'champion_rejected' || result?.status === 'champion_uncertain') {
        state.championChest = { status: 'Baú do Campeão · ' + result.reason };
        await this.logAction(id, 'champion_chest', result.status, { reason: result.reason });
      } else if (result?.status === 'collected') {
        await this.store.recordStreamChest(id, result.points);
        state.streamChest = { status: 'Stream Chest coletado.' };
        await this.logAction(id, 'stream_chest', 'ok', { points: result.points });
      } else if (result?.status === 'rejected' || result?.status === 'uncertain') {
        state.streamChest = { status: 'Stream Chest · ' + result.reason };
        await this.logAction(id, 'stream_chest', result.status, { reason: result.reason });
      } else if (result?.status === 'unavailable') state.streamChest = { status: 'Jogo indisponível.' };
      else if (!state.streamChest?.status?.includes('coletado')) state.streamChest = { status: 'Aguardando Stream Chest.' };
    } catch (error) { state.streamChest = { status: 'Stream Chest · ' + error.message }; }
    finally { this.chestBusy.delete(id); }
  }
  async runEvents(id) {
    if (this.removing.has(id) || this.legacyBusy.has(id)) return;
    if (this.eventBusy.has(id)) return;
    const page = this.eventPages.get(id);
    let account;
    try { account = this.store.get(id); } catch { this.eventPages.delete(id); return; }
    const state = this.state(id);
    if (!account.eventsEnabled) {
      state.eventos = { ...state.eventos, status: 'Coleta automática desativada.' }; return;
    }
    if (!page) { state.eventos = { ...state.eventos, status: 'Aguardando sessão.' }; return; }
    this.eventBusy.add(id);
    try {
      const nickname = account.gameNickname || state.identity?.nickname;
      if (!nickname) { state.eventos = { ...state.eventos, status: 'Aguardando identificação da conta.' }; return; }
      const result = await evaluatePage(page, collectEventExpression(nickname), { awaitPromise: true, timeout: 22000 });
      const previous = state.eventos || {};
      if (result?.status === 'collected') {
        await this.store.recordEventCredit(id, result.credit);
        state.eventos = { status: 'Evento coletado · ' + result.type };
        await this.logAction(id, 'event', 'ok', { type: result.type, credit: result.credit });
      } else state.eventos = { ...previous, status: result?.status === 'rejected' || result?.status === 'uncertain'
          ? 'Coleta · ' + result.reason : result?.status === 'unavailable' ? 'Jogo indisponível.' : 'Aguardando eventos.' };
      if (result?.status === 'rejected' || result?.status === 'uncertain')
        await this.logAction(id, 'event', result.status === 'uncertain' ? 'incerto' : 'recusado', { reason: result.reason });
    } catch (error) { state.eventos = { ...state.eventos, status: 'Coleta · ' + error.message }; }
    finally { this.eventBusy.delete(id); }
  }
  async changeBrowser(id, browser) {
    const account = this.store.get(id);
    if ((account.browser || 'chrome') === browser) return;
    if (this.busy.has('open:' + id) || this.removing.has(id) || this.legacyBusy.has(id)) throw new Error('Aguarde a operação da conta terminar.');
    this.busy.add('open:' + id);
    try {
      if (this.busy.has(id) || this.bagBusy.has(id) || this.hunt.busy.has(id) ||
          this.eventBusy.has(id) || this.chestBusy.has(id))
        throw new Error('Conta em operação. Tente novamente em instantes.');
      await this.store.update(id, { browser });
      this.stopGame(id);
      this.recovery.clear(id);
      this.resetBags(id);
      const state = this.state(id);
      this.states.set(id, { status: 'Aguardando navegador', identity: null, clicks: state.clicks, lastClick: state.lastClick });
    } finally { this.busy.delete('open:' + id); }
  }
  async open(id, restart = false, manual = false) {
    const account = this.store.get(id);
    if (this.legacyBusy.has(id)) throw new Error('Aguarde a aplicação do Legacy Board.');
    if (account.source === 'discovered') {
      if (manual) throw new Error('Faça login no perfil original.');
      if ((await findProfilePages(this.profile(id), account.browser)).length) return { ok: true };
      throw new Error('Abra o perfil original com DevTools para retomar a sessão importada.');
    }
    if (this.busy.has('open:' + id)) return;
    this.busy.add('open:' + id);
    try {
      const result = await (manual ? openLoginProfile : openProfile)(this.profile(id), restart, { browser: account.browser });
      if (!result.requiresRestart) {
        const state = this.state(id);
        state.manualLogin = manual;
        if (manual) {
          this.stopGame(id);
          state.identity = null;
          state.mapping = null;
        }
        const name = browserName(account.browser);
        state.status = manual ? 'Login manual · depois use Abrir ' + name : name + ' conectado · aguardando login';
        await this.logAction(id, manual ? 'login_browser' : 'open_browser');
      }
      return result;
    }
    finally { this.busy.delete('open:' + id); }
  }
  async tick(id) {
    if (this.removing.has(id) || this.legacyBusy.has(id) || this.savingHunt.has(id)) return;
    if (this.busy.has(id) || this.busy.has('open:' + id)) return;
    this.busy.add(id);
    const state = this.state(id);
    try {
      const account = this.store.get(id);
      if (state.manualLogin) return;
      const { pages, connected } = await inspectProfileTargets(this.profile(id), account.browser);
      let page, identity, mapping;
      for (const candidate of pages) {
        const telemetry = await evaluatePage(candidate, gameTelemetryExpression).catch(() => null);
        const result = telemetry?.identity;
        if (!result?.connected || !result.nickname) continue;
        if (account.gameNickname && result.nickname.toLowerCase() !== account.gameNickname.toLowerCase()) continue;
        page = candidate; identity = result; mapping = telemetry.mapping; break;
      }
      if (!page) {
        state.identity = null;
        state.mapping = null;
        this.stopGame(id);
        state.recovery = account.recoveryEnabled !== false
          ? await this.recovery.check(id, this.profile(id), account.browser) : null;
        if (account.recoveryEnabled === false) this.recovery.clear(id);
        if (state.recovery) { state.status = state.recovery; return; }
        if (pages.length) { state.status = 'Aguardando login da conta associada'; return; }
        const running = connected ? true : await isProfileRunning(this.profile(id), account.browser);
        const name = browserName(account.browser);
        state.status = connected ? 'Aguardando página do jogo' : running === true
          ? 'Aguardando conexão · use Abrir ' + name + ' para reconectar' : 'Aguardando ' + name;
        return;
      }
      if (!account.gameNickname) await this.store.importSession(this.profile(id), identity.nickname, account.browser);
      state.identity = identity;
      await this.recordImprovement(id, identity);
      if (this.eventPages.get(id) !== page) this.stopGame(id);
      this.eventPages.set(id, page);
      await this.background.ensure(page);
      if (identity?.connected) await this.collectClears(id, page, identity.nickname);
      await this.syncGame(id);
      state.mapping = mapping;
      if (mapping?.game) { this.recovery.clear(id); state.recovery = null; }
      else if (account.recoveryEnabled !== false) state.recovery = await this.recovery.check(id, this.profile(id), account.browser);
      else { this.recovery.clear(id); state.recovery = null; }
      if (!identity?.connected) { state.status = 'Aguardando login'; return; }
      if (!this.savingHunt.has(id)) void this.hunt.tick(id, page, this.store.get(id), state);
      if (!this.bagBusy.has(id)) {
        this.bagBusy.add(id);
        void this.runBags(id, page, this.store.get(id), state)
          .catch(error => { state.bags = { status: error.message }; })
          .finally(() => this.bagBusy.delete(id));
      }
    } catch (error) { this.stopGame(id); state.identity = null; state.mapping = null; state.status = error.message; }
    finally { this.busy.delete(id); }
  }
  start() {
    const poll = () => { for (const account of this.store.accounts) void this.tick(account.id); };
    poll();
    this.timer = setInterval(poll, 3000);
    this.eventTimer = setInterval(() => {
      for (const account of this.store.accounts) {
        if (account.eventsEnabled) void this.runEvents(account.id);
        void this.runStreamChest(account.id);
      }
    }, 1000);
    void this.discover();
    this.discoveryTimer = setInterval(() => void this.discover(), 20000);
  }
  stop() {
    clearInterval(this.timer);
    clearInterval(this.discoveryTimer);
    clearInterval(this.eventTimer);
    for (const id of this.eventPages.keys()) this.stopGame(id);
    this.background.close();
  }
}

