import { evaluatePage } from './chrome.js';
import { bestiaryExpression } from './bestiary-bridge.js';
import { huntMode } from './accounts.js';
import { createBestiaryProgress, applyBestiaryEvents, planBestiary, restoreBestiaryProgress } from './bestiary.js';

export class BestiaryMonitor {
  constructor(store, evaluate = evaluatePage, onAction = async () => {}) {
    this.store = store;
    this.evaluate = evaluate;
    this.onAction = onAction;
    this.work = new Map();
    this.busy = new Set();
  }
  async tick(id, page, account, state) {
    if (this.busy.has(id)) return;
    let work = this.work.get(id);
    if (huntMode(account) !== 'bestiary' && !work) return;
    this.busy.add(id);
    try {
      if (huntMode(account) !== 'bestiary') {
        if (work?.page) await this.evaluate(work.page, bestiaryExpression('stop')).catch(() => {});
        this.work.delete(id);
        delete state.bestiary;
        return;
      }
      if (!work) { work = {}; this.work.set(id, work); }
      if (work.halted) { state.bestiary = { status: work.error, halted: true }; return; }
      if (work.retryAt > Date.now()) {
        state.bestiary = { status: work.error }; return;
      }
      if (work.page && work.page !== page)
        await this.evaluate(work.page, bestiaryExpression('stop')).catch(() => {});
      work.page = page;
      const snapshot = await this.evaluate(page, bestiaryExpression('read'), { awaitPromise: true });
      if (!snapshot?.ok) { state.bestiary = { status: snapshot?.reason || 'Aguardando combate.' }; return; }
      if (snapshot.overflow) {
        work.halted = true;
        throw new Error('Eventos de combate excederam o limite. Desative e reative a hunt.');
      }
      const per = snapshot.perEpisode;
      if (!Number.isSafeInteger(per) || per < 2 || !Number.isSafeInteger(snapshot.current)) {
        state.bestiary = { status: 'Aguardando dados das fases.' }; return;
      }
      work.history ||= { ...(account.bestiaryHistory || {}) };
      const currentEpisode = Math.ceil(snapshot.current / per);
      let reconciled = false;
      const restore = episode => {
        const saved = account.bestiaryProgress?.episode === episode
          ? account.bestiaryProgress : work.history[episode];
        return saved ? restoreBestiaryProgress(saved) : createBestiaryProgress(episode);
      };
      if (!work.progress) {
        const saved = account.bestiaryProgress;
        work.progress = restore(saved?.leveling && saved.episode === currentEpisode + 1
          ? saved.episode : currentEpisode);
      }
      const training = work.progress.leveling && currentEpisode === work.progress.episode - 1;
      if (work.progress.episode !== currentEpisode && !training) {
        work.history[work.progress.episode] = { ...work.progress, active: null, bossAuthorized: false };
        work.progress = restore(currentEpisode);
        reconciled = true;
        work.dirty = true;
      }
      const progress = work.progress;
      if (work.session !== snapshot.session) {
        progress.active = null;
        delete progress.deaths;
        work.session = snapshot.session;
      }
      if (snapshot.auto) {
        progress.active = null;
        const locked = await this.evaluate(page, bestiaryExpression('control'), { awaitPromise: true });
        if (!locked?.ok) throw new Error(locked?.reason || 'Não foi possível bloquear o avanço.');
        await this.onAction(id, 'bestiary_lock');
        state.bestiary = { status: 'Avanço automático bloqueado.' };
        return;
      }
      const before = JSON.stringify({ ...progress, active: null });
      if (!training) applyBestiaryEvents(progress, snapshot.events || [], per);
      let plan = planBestiary(progress, snapshot);
      if (progress.leveling && !progress.leveling.target) {
        const training = await this.evaluate(page, bestiaryExpression('training', { episode: progress.episode }),
          { awaitPromise: true });
        if (training?.ok) plan = planBestiary(progress, { ...snapshot, trainingRates: training.rates });
      }
      state.bestiary = { status: plan.status, episode: progress.episode, perEpisode: per,
        decision: plan.decision };
      if (plan.action === 'next') {
        const result = await this.evaluate(page, bestiaryExpression('control', {
          phase: (plan.episode - 1) * per + 1, episode: plan.episode, from: snapshot.current
        }), { awaitPromise: true, timeout: 15000 });
        if (result?.stale) return;
        if (!result?.ok) throw new Error(result?.reason || 'Não foi possível avançar.');
        await this.onAction(id, 'bestiary_phase', 'ok', { phase: (plan.episode - 1) * per + 1, perEpisode: per });
        work.history[progress.episode] = { ...progress, active: null };
        work.progress = restore(plan.episode);
      } else if (plan.action === 'go') {
        const needsStart = snapshot.current !== plan.phase || progress.active?.phase !== plan.phase;
        if (needsStart) {
          const current = this.store.get(id);
          if (huntMode(current) !== 'bestiary') return;
          progress.bossAuthorized = !!plan.boss;
          const result = await this.evaluate(page, bestiaryExpression('control', {
            phase: plan.phase, episode: Math.ceil(plan.phase / per), from: snapshot.current,
            trackOnly: snapshot.current === plan.phase
          }), { awaitPromise: true, timeout: 15000 });
          if (result?.stale) { progress.active = null; return; }
          if (!result?.ok) throw new Error(result?.reason || 'Troca de fase recusada.');
          if (snapshot.current !== plan.phase)
            await this.onAction(id, 'bestiary_phase', 'ok', { phase: plan.phase, perEpisode: per });
          progress.active = null;
        }
      }
      const updated = work.progress;
      const saved = JSON.stringify({ ...updated, active: null });
      if (saved !== before || !account.bestiaryProgress || reconciled || work.dirty) {
        this.store.get(id).bestiaryProgress = { ...updated, active: null };
        this.store.get(id).bestiaryHistory = work.history;
        await this.store.save();
        work.dirty = false;
      }
      work.failures = 0;
      work.retryAt = 0;
    } catch (error) {
      if (work) {
        if (work.progress) work.progress.active = null;
        work.error = work.halted ? 'Bestiário pausado · ' + error.message
          : 'Bestiário aguardando nova tentativa · ' + error.message;
        if (!work.halted) {
          work.failures = (work.failures || 0) + 1;
          work.retryAt = Date.now() + Math.min(30000, 3000 * 2 ** Math.min(work.failures - 1, 4));
        }
      }
      state.bestiary = { status: work?.error || error.message, halted: !!work?.halted };
    } finally { this.busy.delete(id); }
  }
}
