import { huntMode } from './accounts.js';
import { BestiaryMonitor } from './bestiary-monitor.js';
import { bestiaryExpression } from './bestiary-bridge.js';
import { evaluatePage } from './chrome.js';
import { HUNT_INTERVAL_MS } from './hunt-rates.js';

export { HUNT_INTERVAL_MS };

export class HuntMonitor {
  constructor(store, evaluate = evaluatePage, onAction = async () => {}, now = Date.now) {
    this.bestiary = new BestiaryMonitor(store, evaluate, onAction);
    this.evaluate = evaluate;
    this.onAction = onAction;
    this.now = now;
    this.busy = new Set();
  }

  async tick(id, page, account, state) {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    try {
      const mode = huntMode(account);
      if (state.hunt?.mode !== mode) delete state.hunt;
      if ((mode === 'bestiary' && page) || (mode !== 'bestiary' && this.bestiary.work.has(id))) {
        await this.bestiary.tick(id, page, account, state);
      }
      if (!['exp', 'gold', 'bag'].includes(mode) || !page) return;
      const nickname = account.gameNickname || state.identity?.nickname;
      if (!nickname) return;
      if (state.hunt?.nickname === nickname && state.hunt.nextAt > this.now()) return;
      const result = await this.evaluate(page, bestiaryExpression('hunt', { nickname, mode }),
        { awaitPromise: true, timeout: 15000 });
      if (!result?.ok) {
        state.hunt = { mode, status: result?.reason || 'Aguardando atualização da fase.' };
        return;
      }
      const { best, perEpisode } = result;
      state.hunt = { mode, nickname, nextAt: this.now() + HUNT_INTERVAL_MS, phase: best.phase, perEpisode,
        rate: best.rate };
      if (result.changed)
        await this.onAction(id, 'hunt_' + mode, 'ok', { phase: best.phase, perEpisode });
    } catch (error) {
      state.hunt = { mode: huntMode(account), status: error.message };
    } finally {
      this.busy.delete(id);
    }
  }
}
