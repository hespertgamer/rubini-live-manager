import { findProfilePages, inspectProfileTargets, evaluatePage, openProfile, openLoginProfile, isProfileRunning, discoverBrowserProfiles } from './chrome.js';
import { findFuryButton } from './fury.js';
import { furyWatcherExpression } from './fury-action.js';
import { identityExpression, mapGameScreen } from './telemetry.js';
import { bagExpression, nextBagStep, DEFAULT_BAG_THRESHOLD } from './bags.js';
import { RecoveryMonitor } from './recovery.js';
import { inventoryMode } from './accounts.js';
import { BestiaryMonitor } from './bestiary-monitor.js';
import { collectEventExpression } from './events.js';
import { streamChestExpression } from './stream-chest.js';
import { tierExpression, tierAttemptKey } from './tier.js';
import { clearHistoryExpression } from './history.js';
import { lootExpression } from './loot.js';

export class FuryMonitor {
  constructor(store, history = null) {
    this.store = store;
    this.history = history;
    this.historyBusy = new Set();
    this.states = new Map();
    this.busy = new Set();
    this.bagBusy = new Set();
    this.bagCycles = new Map();
    this.recovery = new RecoveryMonitor({ onAttempt: (id, method, status) =>
      this.logAction(id, 'recovery', status, { method }) });
    this.bestiary = new BestiaryMonitor(store, evaluatePage, (...args) => this.logAction(...args));
    this.eventPages = new Map();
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
        this.bagBusy.has(id) || this.eventBusy.has(id) || this.chestBusy.has(id) ||
        this.bestiary.busy.has(id) || this.historyBusy.has(id);
      while (active()) {
        if (Date.now() >= deadline) throw new Error('Conta ainda em operação. Tente novamente.');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (this.discovering) await this.discovering;
      await this.store.update(id, { furyEnabled: false, bestiaryEnabled: false });
      await this.syncFury(id);
      await this.bestiary.tick(id, null, this.store.get(id), this.state(id));
      await this.store.remove(id);
      this.states.delete(id);
      this.eventPages.delete(id);
      this.bagCycles.delete(id);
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
      const browsers = ['chrome', 'edge'];
      const scans = await Promise.all(browsers.map(async browser => ({
        browser, ...await discoverBrowserProfiles(browser)
      })));
      if (scans.every(scan => scan.unavailable)) throw new Error('Não foi possível listar os processos do Chrome e do Edge.');
      let imported = 0, rubiniPages = 0;
      for (const { browser, profiles } of scans) {
        for (const profile of profiles) {
          const targets = await inspectProfileTargets(profile, browser);
          rubiniPages += targets.pages.length;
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
      this.discovery = { status: `Busca concluída · ${rubiniPages} aba(s) Rubini no Chrome e no Edge.`, imported };
    } catch (error) {
      this.discovery = { status: 'Falha na busca: ' + error.message, imported: 0 };
    }
    return this.discovery;
  }
  state(id) {
    if (!this.states.has(id)) this.states.set(id, { status: 'Aguardando navegador', clicks: 0, lastClick: null, identity: null });
    return this.states.get(id);
  }
  async logAction(id, action, status = 'ok', details = {}) {
    if (!this.history) return;
    try { await this.history.action(id, action, status, details); }
    catch (error) { this.state(id).historyError = 'Falha ao salvar histórico: ' + error.message; }
  }
  async searchLoot(id, request) {
    const account = this.store.get(id);
    const nickname = account.gameNickname || this.state(id).identity?.nickname;
    if (!nickname) throw new Error('Conecte a conta para consultar o catálogo.');
    const query = typeof request?.query === 'string' ? request.query.trim().slice(0, 80) : '';
    const itemId = typeof request?.itemId === 'string' ? request.itemId.slice(0, 120) : undefined;
    for (const page of await findProfilePages(this.profile(id), account.browser)) {
      const result = await evaluatePage(page, lootExpression(nickname, { query, itemId }), { timeout: 15000 });
      if (result?.ok) return result;
    }
    throw new Error('Sessão ou catálogo do jogo indisponível.');
  }
  async collectClears(id, page, nickname) {
    if (!this.history || !nickname || this.historyBusy.has(id)) return;
    this.historyBusy.add(id);
    try {
      const batch = await evaluatePage(page, clearHistoryExpression('peek', nickname));
      if (!batch?.entries?.length) return;
      await this.history.add(id, batch.entries);
      await evaluatePage(page, clearHistoryExpression('ack', nickname, {
        session: batch.session, seq: batch.entries.at(-1).seq
      }));
      this.state(id).historyError = null;
    } catch (error) { this.state(id).historyError = 'Falha ao registrar clears: ' + error.message; }
    finally { this.historyBusy.delete(id); }
  }
  resetBags(id) { this.bagCycles.delete(id); }
  async runTier(id, page, state) {
    const account = this.store.get(id);
    if (!account.tierEnabled || !account.tierSelections?.length) return;
    const previous = state.tier || {};
    const nickname = account.gameNickname || state.identity?.nickname;
    if (!nickname) return;
    let attempted = null;
    try {
      const selections = account.tierSelections;
      const inspection = await evaluatePage(page, tierExpression('inspect', nickname, selections), { awaitPromise: true });
      if (!inspection?.ok) { state.tier = { ...previous, status: inspection?.reason || 'Forja indisponível.' }; return; }
      // Older versions saved the attempt before submitting it, without recording
      // an outcome. Recheck a still-present donor once when no action was logged.
      const attempts = account.tierAttempts || [];
      const rechecked = account.tierLegacyRechecked || [];
      let priorActions = null;
      if (this.history && inspection.candidates.some(c => attempts.includes(tierAttemptKey(c)) &&
          !rechecked.includes(tierAttemptKey(c)))) {
        priorActions = (await this.history.list(id, { type: 'action', limit: 500 })).entries
          .filter(row => row.action === 'tier');
      }
      const canRetryLegacy = c => {
        const key = tierAttemptKey(c);
        return !!priorActions && !rechecked.includes(key) && !priorActions.some(row =>
          row.details?.hero === c.hero && row.details?.slot === c.slot && row.details?.tier === c.tier);
      };
      const candidate = inspection.candidates.find(c => !attempts.includes(tierAttemptKey(c)) || canRetryLegacy(c));
      if (!candidate) {
        const reasons = (inspection.diagnostics || []).map(d =>
          d.hero + ' · espaço ' + (d.slot + 1) + ': ' +
          (inspection.candidates.some(c => c.hero === d.hero && c.slot === d.slot)
            ? 'Cópias já tentadas' : d.reason));
        state.tier = { ...previous, status: reasons.join(' | ') || 'Aguardando cópia compatível.' }; return;
      }
      if (!this.store.get(id).tierEnabled) return;
      const key = tierAttemptKey(candidate);
      const retryLegacy = attempts.includes(key) && canRetryLegacy(candidate);
      if (!await this.store.recordTierAttempt(id, key, retryLegacy)) return;
      if (!this.store.get(id).tierEnabled) return;
      attempted = candidate;
      const result = await evaluatePage(page, tierExpression('attempt', nickname, selections, candidate),
        { awaitPromise: true, timeout: 28000 });
      if (result?.submitted === false && !retryLegacy) await this.store.releaseTierAttempt(id, key);
      const outcome = result?.outcome === 'tier_subiu' ? 'Tier aumentado'
        : result?.outcome === 'tier_falhou' ? 'Tentativa falhou'
        : result?.ok ? 'Tentativa enviada' : result?.reason || 'Tentativa recusada';
      state.tier = { status: outcome + ' · ' + candidate.hero + ' · espaço ' + (candidate.slot + 1),
        attempts: (previous.attempts || 0) + 1 };
      if (result?.submitted !== false) await this.logAction(id, 'tier', result?.ok ? (result.outcome || 'enviado') : 'recusado',
        { hero: candidate.hero, slot: candidate.slot, tier: candidate.tier, reason: result?.reason });
    } catch (error) {
      state.tier = { ...previous, status: 'Forja · ' + error.message };
      if (attempted) await this.logAction(id, 'tier', 'incerto', { hero: attempted.hero, slot: attempted.slot });
    }
  }
  async runBags(id, page, account, state) {
    const mode = inventoryMode(account);
    if (mode === 'off') {
      state.bags = { status: 'Automação de bags desativada.' };
      return;
    }
    let cycle = this.bagCycles.get(id);
    if (!cycle) { cycle = { phase: 'idle', equips: 0, halted: false }; this.bagCycles.set(id, cycle); }
    let attemptedAction = null;
    try {
      if (cycle.phase === 'animation' && cycle.animationDeadline < Date.now())
        throw new Error('A animação demorou além do esperado. Revise a abertura.');
      const tierSelections = account.tierEnabled ? account.tierSelections || [] : [];
      const inventory = await evaluatePage(page, bagExpression('inspect', tierSelections), { awaitPromise: true });
      if (cycle.halted) {
        state.bags = { status: cycle.error, halted: true }; return;
      }
      const step = nextBagStep(cycle, inventory, account.bagThreshold ?? DEFAULT_BAG_THRESHOLD, mode);
      state.bags = { status: step.status, count: inventory.count ?? null };
      if (step.action === 'advance') {
        cycle.phase = step.phase;
        if (cycle.phase === 'idle' || cycle.phase === 'equip') { cycle.equips = 0; cycle.equipmentVerified = false; }
        return;
      }
      if (step.action === 'wait') return;
      if (step.action === 'equip' && ++cycle.equips > 3)
        throw new Error('Recomendações persistem. Revise a bolsa antes de reativar.');
      if (inventoryMode(this.store.get(id)) !== mode) return;
      if (['dismantle', 'sell'].includes(step.action) && !cycle.equipmentVerified)
        throw new Error('Equipamento ainda não verificado. Desmanche bloqueado.');
      attemptedAction = step.action;
      const result = await evaluatePage(page, bagExpression(step.action, tierSelections), { awaitPromise: true, timeout: 32000 });
      if (!result?.ok) throw new Error(result?.reason || 'Operação recusada.');
      await this.logAction(id, 'bags_' + step.action, result.skipped ? 'sem alteração' : 'ok');
      if (step.action === 'open') {
        cycle.phase = 'animation'; cycle.equips = 0; cycle.equipmentVerified = false;
        cycle.animationDeadline = Date.now() + 45000;
      }
      if (step.action === 'equip') {
        if (!result.equipmentVerified) throw new Error('Equipamento não confirmado. Desmanche bloqueado.');
        cycle.equipmentVerified = true;
      }
    } catch (error) {
      if (attemptedAction) await this.logAction(id, 'bags_' + attemptedAction, 'falhou ou incerto');
      cycle.halted = true;
      cycle.error = 'Bags pausadas · ' + error.message + ' Desative e ative após revisar a bolsa.';
      state.bags = { status: cycle.error, halted: true };
    }
  }
  async syncFury(id) {
    const page = this.eventPages.get(id);
    if (!page) return;
    const account = this.store.get(id);
    const state = this.state(id);
    const settings = { enabled: account.furyEnabled && !this.removing.has(id),
      mode: account.furyMode || 'all', nickname: state.identity?.nickname?.toLowerCase() };
    try {
      const result = await evaluatePage(page, furyWatcherExpression(settings));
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
      state.status = 'Fury · ' + error.message;
    }
  }
  stopFury(id) {
    const page = this.eventPages.get(id);
    if (page) void evaluatePage(page, furyWatcherExpression({ enabled: false })).catch(() => {});
    this.eventPages.delete(id);
  }
  async runStreamChest(id) {
    if (this.removing.has(id)) return;
    if (this.chestBusy.has(id)) return;
    let account;
    try { account = this.store.get(id); } catch { return; }
    if (!account.streamChestEnabled) return;
    const state = this.state(id), page = this.eventPages.get(id);
    const nickname = account.gameNickname || state.identity?.nickname;
    if (!page || !nickname) { state.streamChest = { status: 'Aguardando sessão.' }; return; }
    this.chestBusy.add(id);
    try {
      const result = await evaluatePage(page, streamChestExpression(nickname), { awaitPromise: true, timeout: 22000 });
      if (result?.status === 'collected') {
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
    if (this.removing.has(id)) return;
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
    if (this.busy.has('open:' + id) || this.removing.has(id)) throw new Error('Aguarde a operação da conta terminar.');
    this.busy.add('open:' + id);
    try {
      if (this.busy.has(id) || this.bagBusy.has(id) || this.bestiary.busy.has(id) ||
          this.eventBusy.has(id) || this.chestBusy.has(id))
        throw new Error('Conta em operação. Tente novamente em instantes.');
      await this.store.update(id, { browser });
      this.stopFury(id);
      this.recovery.clear(id);
      this.resetBags(id);
      const state = this.state(id);
      this.states.set(id, { status: 'Aguardando navegador', identity: null, clicks: state.clicks, lastClick: state.lastClick });
    } finally { this.busy.delete('open:' + id); }
  }
  async open(id, restart = false, manual = false) {
    const account = this.store.get(id);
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
          this.stopFury(id);
          state.identity = null;
          state.mapping = null;
        }
        const name = account.browser === 'edge' ? 'Edge' : 'Chrome';
        state.status = manual ? 'Login manual · depois use Abrir ' + name : name + ' conectado · aguardando login';
        await this.logAction(id, manual ? 'login_browser' : 'open_browser');
      }
      return result;
    }
    finally { this.busy.delete('open:' + id); }
  }
  async tick(id) {
    if (this.removing.has(id)) return;
    if (this.busy.has(id) || this.busy.has('open:' + id)) return;
    this.busy.add(id);
    const state = this.state(id);
    try {
      const account = this.store.get(id);
      if (state.manualLogin) return;
      const { pages, connected } = await inspectProfileTargets(this.profile(id), account.browser);
      state.identity = null;
      state.mapping = null;
      let page, identity;
      for (const candidate of pages) {
        const result = await evaluatePage(candidate, identityExpression).catch(() => null);
        if (!result?.connected || !result.nickname) continue;
        if (account.gameNickname && result.nickname.toLowerCase() !== account.gameNickname.toLowerCase()) continue;
        page = candidate; identity = result; break;
      }
      if (!page) {
        this.stopFury(id);
        state.recovery = account.recoveryEnabled !== false
          ? await this.recovery.check(id, this.profile(id), account.browser) : null;
        if (account.recoveryEnabled === false) this.recovery.clear(id);
        if (state.recovery) { state.status = state.recovery; return; }
        if (pages.length) { state.status = 'Aguardando login da conta associada'; return; }
        const running = connected ? true : await isProfileRunning(this.profile(id), account.browser);
        const name = account.browser === 'edge' ? 'Edge' : 'Chrome';
        state.status = connected ? 'Aguardando página do jogo' : running === true
          ? 'Aguardando conexão · use Abrir ' + name + ' para reconectar' : 'Aguardando ' + name;
        return;
      }
      if (!account.gameNickname) await this.store.importSession(this.profile(id), identity.nickname, account.browser);
      state.identity = identity;
      if (this.eventPages.get(id) !== page) this.stopFury(id);
      this.eventPages.set(id, page);
      await this.syncFury(id);
      const mapping = await evaluatePage(page, `(${mapGameScreen})((${findFuryButton}))`);
      state.mapping = mapping;
      if (mapping?.game) { this.recovery.clear(id); state.recovery = null; }
      else if (account.recoveryEnabled !== false) state.recovery = await this.recovery.check(id, this.profile(id), account.browser);
      else { this.recovery.clear(id); state.recovery = null; }
      if (!identity?.connected) { state.status = 'Aguardando login'; return; }
      void this.collectClears(id, page, identity.nickname);
      void this.bestiary.tick(id, page, this.store.get(id), state);
      if (!this.bagBusy.has(id)) {
        this.bagBusy.add(id);
        void (async () => {
          await this.runTier(id, page, state);
          await this.runBags(id, page, this.store.get(id), state);
        })().catch(error => { state.tier = { status: error.message }; })
          .finally(() => this.bagBusy.delete(id));
      }
    } catch (error) { this.stopFury(id); state.identity = null; state.mapping = null; state.status = error.message; }
    finally { this.busy.delete(id); }
  }
  start() {
    const poll = () => { for (const account of this.store.accounts) void this.tick(account.id); };
    poll();
    this.timer = setInterval(poll, 3000);
    this.eventTimer = setInterval(() => {
      for (const account of this.store.accounts) {
        if (account.eventsEnabled) void this.runEvents(account.id);
        if (account.streamChestEnabled) void this.runStreamChest(account.id);
      }
    }, 1000);
    void this.discover();
    this.discoveryTimer = setInterval(() => void this.discover(), 20000);
  }
  stop() {
    clearInterval(this.timer);
    clearInterval(this.discoveryTimer);
    clearInterval(this.eventTimer);
    for (const id of this.eventPages.keys()) this.stopFury(id);
  }
}

