import { legacyMontageFor, switchLegacyMontage } from './legacy-montage.js';

export function huntSkillKey(game, state, build, destination) {
  const lineup = game.v.em_campo;
  // Farm damage depends on the party and equipment, while defense uses the phase duration.
  return JSON.stringify([build, build === 'hunt-defense' ? state.fase.atual : null,
    lineup, game.v.frenesi?.ligado, game.v.frenesi?.multiplicador, game.v.frenesi?.do_presente,
    lineup.map(hero => game.v.herois[hero].pontos),
    partySignature(state, lineup, false)]);
}

export function updateHuntSkills(watcher, cycle, frame, build, destination) {
  // Preserve both skill trees and the active Legacy montage for the whole hunt.
  if (cycle.settings.keepBuild) return true;
  if (window.__rubiniManualSkills) return false;
  const revision = cycle.skillRevision ?? 0;
  // XP and Gold use only Hunt Dano and Sustain during the improvement cycle.
  if (['exp', 'gold'].includes(cycle.settings.farmMode) && !['hunt-damage', 'sustain'].includes(build)) return false;
  const { game } = cycle;
  const montage = legacyMontageFor(build, cycle.settings.farmMode || 'upgrade');
  const correctMontage = game.v.legacy?.montagens?.some(item => item.n === montage && item.em_uso);
  if (!correctMontage) {
    if (cycle.montageBusy || cycle.montageRetryAt > Date.now()) return false;
    const valid = () => !cycle.settings.keepBuild && (cycle.skillRevision ?? 0) === revision &&
      window.__rubiniUpgrade === watcher && watcher.upgradeCycle === cycle &&
      frame.contentWindow.RI.jogo === game && !game.parado && Date.now() < watcher.expires &&
      window.SITE?.estadoDaSessao?.()?.nick?.trim().toLowerCase() === watcher.nickname;
    if (!game.v.legacy?.montagens) {
      cycle.skillError = 'Legacy Board indisponível.';
      return false;
    }
    cycle.montageBusy = true;
    watcher.skillPending = true;
    switchLegacyMontage(game, montage, watcher.upgrade.unlocked, valid).then(result => {
      if (!result.ok) throw new Error(result.reason);
    }).catch(error => {
      if ((cycle.skillRevision ?? 0) !== revision) return;
      cycle.skillError = error.message;
      cycle.montageRetryAt = Date.now() + 10000;
    }).finally(() => { cycle.montageBusy = false; watcher.skillPending = false; });
    return false;
  }
  const motor = frame.contentWindow.MotorRubiniIdle;
  if (!motor?.visao || !motor?.juntaOTime || !motor?.timeDe) return !game.N?.arvore?.nos;
  const now = Date.now();
  const ready = cycle.skillBuild === build && cycle.skillReady === true;
  if (cycle.skillBusy || (cycle.skillBuild === build && cycle.skillRetryAt > now)) return ready;
  if (cycle.skillBuild === build && cycle.skillCheckAt > now) return ready;
  cycle.skillCheckAt = now + 1000;
  cycle.skillBuild = build;
  cycle.skillReady = false;
  cycle.skillError = null;
  const current = () => !window.__rubiniManualSkills && !cycle.settings.keepBuild && (cycle.skillRevision ?? 0) === revision &&
    window.__rubiniUpgrade === watcher && watcher.upgradeCycle === cycle &&
    frame.contentWindow.RI.jogo === game && !game.parado && Date.now() < watcher.expires &&
    window.SITE?.estadoDaSessao?.()?.nick?.trim().toLowerCase() === watcher.nickname;
  const active = () => current() && cycle.skillBuild === build && (cycle.settings.farmMode
    ? build === 'sustain' ? cycle.phase != null && !cycle.returning : cycle.returning || (cycle.phase == null && cycle.preparing)
    : build === 'hunt-defense' ? cycle.collecting && cycle.drop == null : cycle.phase == null);
  const cache = cycle.skillPlans ||= new Map();
  const key = huntSkillKey(game, game.e, build, destination);
  const prepare = async (snapshot, type, cacheKey) => {
    const cached = cache.get(cacheKey);
    // A manual application may have changed the trees since the cached plan
    // was applied. Recalculate from the current trees in that case.
    if (cached && cached.heroes.every(({ hero, target }) =>
      Object.entries(target).every(([name, count]) => snapshot.e.herois[hero].nos[name] === count))) return cached;
    // The Hunt has already confirmed the Legacy switch above. Utilities
    // projects that same montage on a detached state before calling this planner.
    const result = await planSkillBuild(snapshot, motor, { build: type, automatic: true, valid: active });
    if (result && active()) {
      for (const [id, plan] of cache) if (plan.build === type) cache.delete(id);
      cache.set(cacheKey, result);
    }
    return result;
  };
  const run = async () => {
    const plan = await prepare(game, build, key);
    if (!plan || !active() || huntSkillKey(game, game.e, build, destination) !== key) return;
    const heroes = plan.heroes.map(item => ({ ...item,
      current: readSkillCounts(game.e.herois[item.hero].nos, game.N.arvore.nos[item.hero]) }));
    const changed = heroes.some(item => Object.keys(item.target).some(name => item.current[name] !== item.target[name]));
    if (changed) {
      const shared = window.__rubiniGame;
      if (shared?.inventoryBusy || shared?.tierPending || shared?.purchasePending || watcher.upgradePending) return;
      watcher.skillPending = true;
      try {
        const result = await applySkillPlan(game, { action: 'apply', plan: {
          ...plan, heroes, phase: game.e.fase.atual,
          signature: partySignature(game.e, plan.lineup)
        } }, active);
        if (!result.ok && active()) throw new Error(result.reason);
        if (result.ok) cycle.pendingSkillLog = build;
      } finally {
        watcher.skillPending = false;
      }
    }
    if (!active() || huntSkillKey(game, game.e, build, destination) !== key) return;
    // Only release the farm selection after the game confirms every tree.
    cycle.skillReady = heroes.every(item => Object.entries(item.target).every(([name, count]) => {
      const nodes = game.v.herois[item.hero].nos?.[name];
      return game.e.herois[item.hero].nos[name] === count &&
        (!nodes || nodes.filter(node => node.ligado).length === count);
    }));
    if (cycle.skillReady && cycle.pendingSkillLog === build) {
      const history = window.__rubiniClearHistory;
      if (history?.game === game) {
        history.recordAction?.('skills', 'confirmada', { build, phase: plan.referencePhase,
          perEpisode: plan.perEpisode, targets: Object.fromEntries(heroes.map(item => [item.hero, item.target])) });
        cycle.pendingSkillLog = null;
      }
    }
    if (!cycle.skillReady || build !== 'hunt-damage' || cycle.settings.farmMode) return;
    // Prepare the defense tree with the destination gear on a detached state.
    const state = JSON.parse(JSON.stringify(game.e));
    for (const hero of game.v.em_campo)
      state.herois[hero].nos = readSkillCounts(game.e.herois[hero].nos, game.N.arvore.nos[hero]);
    const equip = state.herois[cycle.hero].equip;
    if (equip[cycle.slot]?.id !== cycle.pair.targetId) {
      const index = state.bolsa.findIndex(item => item.id === cycle.pair.targetId);
      if (index < 0) return;
      [equip[cycle.slot], state.bolsa[index]] = [state.bolsa[index], equip[cycle.slot]];
    }
    state.fase.atual = destination;
    const defenseKey = huntSkillKey(game, state, 'hunt-defense');
    await prepare({ N: game.N, config: game.config, e: state, v: game.v }, 'hunt-defense', defenseKey);
  };
  cycle.skillBusy = true;
  run().catch(error => {
    if ((cycle.skillRevision ?? 0) !== revision) return;
    cycle.skillError = error.message;
    cycle.skillRetryAt = Date.now() + 10000;
  }).finally(() => { cycle.skillBusy = false; });
  return false;
}
