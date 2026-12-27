import { evaluatePage } from './chrome.js';
import { bestiaryExpression } from './bestiary-bridge.js';
import { huntMode } from './accounts.js';
import { createBestiaryProgress, applyBestiaryEvents, planBestiary, bestiaryReport, validSampleRuns, SAMPLE_RUNS } from './bestiary.js';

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
      if (work.page && work.page !== page)
        await this.evaluate(work.page, bestiaryExpression('stop')).catch(() => {});
      work.page = page;
      const snapshot = await this.evaluate(page, bestiaryExpression('read'), { awaitPromise: true });
      if (!snapshot?.ok) { state.bestiary = { status: snapshot?.reason || 'Aguardando combate.' }; return; }
      if (snapshot.overflow) throw new Error('Eventos de combate excederam o limite. Desative e reative a feature.');
      const per = snapshot.perEpisode;
      if (!Number.isSafeInteger(per) || per < 2 || !Number.isSafeInteger(snapshot.current)) {
        state.bestiary = { status: 'Aguardando dados das fases.' }; return;
      }
      const limit = validSampleRuns(account.bestiarySamples) ? account.bestiarySamples : SAMPLE_RUNS;
      work.history ||= { ...(account.bestiaryHistory || {}) };
      const currentEpisode = Math.ceil(snapshot.current / per);
      let reconciled = false;
      const restore = episode => {
        const saved = account.bestiaryProgress?.episode === episode
          ? account.bestiaryProgress : work.history[episode];
        return saved?.samples ? { ...saved, active: null, bossAuthorized: false } : createBestiaryProgress(episode);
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
      for (const runs of Object.values(progress.samples)) {
        if (runs.length > limit) runs.splice(0, runs.length - limit);
      }
      delete progress.explorePhase;
      if (!training) applyBestiaryEvents(progress, snapshot.events || [], per, limit);
      const plan = planBestiary(progress, snapshot, limit);
      state.bestiary = { status: plan.status, episode: progress.episode, perEpisode: per,
        measured: Object.values(progress.samples).reduce((sum, runs) => sum + runs.length, 0),
        report: bestiaryReport(progress), decision: plan.decision };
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
    } catch (error) {
      if (work) { work.halted = true; work.error = 'Bestiário pausado · ' + error.message; }
      state.bestiary = { status: work?.error || error.message, halted: true };
    } finally { this.busy.delete(id); }
  }
}
