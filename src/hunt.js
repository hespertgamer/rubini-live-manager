import { huntMode } from './accounts.js';
import { BestiaryMonitor } from './bestiary-monitor.js';
import { bestiaryExpression } from './bestiary-bridge.js';
import { evaluatePage } from './chrome.js';
import { HUNT_INTERVAL_MS } from './hunt-rates.js';
import { chestHuntExpression } from './chest-hunt.js';
import { legacyMontageFor, montageExpression } from './legacy-montage.js';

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
      if (mode === 'chests' && page) {
        const nickname = account.gameNickname || state.identity?.nickname;
        if (!nickname) return;
        const previous = state.hunt?.nickname === nickname ? state.hunt : null;
        if (previous?.nextAt > this.now()) return;
        const read = await this.evaluate(page, chestHuntExpression('read', { nickname }),
          { awaitPromise: true, timeout: 15000 });
        if (!read?.ok) {
          state.hunt = { mode, nickname, status: read?.reason || 'Aguardando combate.' };
          return;
        }
        const origin = previous?.origin ?? read.current;
        const target = read.chests.find(c => c.phase === previous?.target) || read.chests[0];
        const destination = target?.phase ?? origin;
        if (read.current !== destination || (target && read.auto)) {
          const moved = await this.evaluate(page, chestHuntExpression('move', {
            nickname, from: read.current, phase: destination, restore: !target
          }), { awaitPromise: true, timeout: 15000 });
          if (!moved?.ok) {
            state.hunt = { mode, nickname, origin, target: target?.phase,
              status: moved?.reason || 'Aguardando atualização da fase.' };
            return;
          }
          if (read.current !== destination)
            await this.onAction(id, 'hunt_chests', 'ok', { phase: destination, perEpisode: read.perEpisode });
        }
        state.hunt = { mode, nickname, origin, target: target?.phase ?? null, chests: read.chests,
          nextAt: target ? 0 : this.now() + 15000,
          status: !read.enabled ? 'Baús de boss desativados no jogo.' : target
            ? 'Baú do episódio ' + target.episode + ' · ' + target.charges + ' carga(s) disponível(is).'
            : 'Todos os baús prontos foram feitos. Aguardando recarga.' };
        return;
      }
      if (!['exp', 'gold', 'bag'].includes(mode) || !page) return;
      if (state.farmImprovement?.active) return;
      const nickname = account.gameNickname || state.identity?.nickname;
      if (!nickname) return;
      const previous = state.hunt;
      const projection = state.identity?.hunts;
      const sameBoosts = !projection || (previous?.berserk === projection.berserk &&
        previous?.furyDuration === projection.fury?.duration && previous?.furyCooldown === projection.fury?.cooldown);
      if (previous?.nickname === nickname && previous.nextAt > this.now() && sameBoosts) return;
      const montage = legacyMontageFor(null, mode);
      if (!account.huntKeepBuild && montage != null && state.identity?.legacy && state.identity.legacy.montage !== montage) {
        const switched = await this.evaluate(page, montageExpression(nickname, montage, account.legacyMontages),
          { awaitPromise: true, timeout: 15000 });
        if (!switched?.ok) {
          state.hunt = { mode, status: switched?.reason || 'Montagem do Legacy indisponível.' };
          return;
        }
      }
      const result = await this.evaluate(page, bestiaryExpression('hunt', { nickname, mode }),
        { awaitPromise: true, timeout: 15000 });
      if (!result?.ok) {
        state.hunt = { mode, status: result?.reason || 'Aguardando atualização da fase.' };
        return;
      }
      const { best, perEpisode } = result;
      state.hunt = { mode, nickname, nextAt: this.now() + HUNT_INTERVAL_MS, phase: best.phase, perEpisode,
        rate: best.rate, berserk: result.berserk, furyDuration: result.fury?.duration,
        furyCooldown: result.fury?.cooldown };
      if (result.changed)
        await this.onAction(id, 'hunt_' + mode, 'ok', { phase: best.phase, perEpisode, balance: result.balance });
    } catch (error) {
      state.hunt = { mode: huntMode(account), status: error.message };
    } finally {
      this.busy.delete(id);
    }
  }
}
