export function huntSkillKey(game, state, build) {
  const lineup = game.v.em_campo;
  // Farm damage depends on the party and equipment, while defense uses the phase duration.
  return JSON.stringify([build, build === 'hunt-defense' ? state.fase.atual : null,
    lineup, game.v.frenesi?.ligado, game.v.frenesi?.multiplicador, game.v.frenesi?.do_presente,
    lineup.map(hero => game.v.herois[hero].pontos),
    partySignature(state, lineup, false)]);
}

export function updateHuntSkills(watcher, cycle, frame, build, destination) {
  // XP and Gold use only Hunt Dano and Sustain during the improvement cycle.
  if (['exp', 'gold'].includes(cycle.settings.farmMode) && !['hunt-damage', 'sustain'].includes(build)) return false;
  const { game } = cycle;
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
  const current = () => window.__rubiniUpgrade === watcher && watcher.upgradeCycle === cycle &&
    frame.contentWindow.RI.jogo === game && !game.parado && Date.now() < watcher.expires &&
    window.SITE?.estadoDaSessao?.()?.nick?.trim().toLowerCase() === watcher.nickname;
  const active = () => current() && cycle.skillBuild === build && (cycle.settings.farmMode
    ? cycle.phase != null && (build === 'sustain' ? !cycle.returning : cycle.returning)
    : build === 'hunt-defense' ? cycle.collecting && cycle.drop == null : cycle.phase == null);
  const cache = cycle.skillPlans ||= new Map();
  const key = huntSkillKey(game, game.e, build);
  const prepare = async (snapshot, type, cacheKey) => {
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const result = await simulateSkills(snapshot, motor, { build: type, automatic: true, valid: active });
    if (result && active()) {
      for (const [id, plan] of cache) if (plan.build === type) cache.delete(id);
      cache.set(cacheKey, result);
    }
    return result;
  };
  const run = async () => {
    const plan = await prepare(game, build, key);
    if (!plan || !active() || huntSkillKey(game, game.e, build) !== key) return;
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
      } finally {
        watcher.skillPending = false;
      }
    }
    if (!active() || huntSkillKey(game, game.e, build) !== key) return;
    // Only release the farm selection after the game confirms every tree.
    cycle.skillReady = heroes.every(item => Object.entries(item.target).every(([name, count]) => {
      const nodes = game.v.herois[item.hero].nos?.[name];
      return game.e.herois[item.hero].nos[name] === count &&
        (!nodes || nodes.filter(node => node.ligado).length === count);
    }));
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
    cycle.skillError = error.message;
    cycle.skillRetryAt = Date.now() + 10000;
  }).finally(() => { cycle.skillBusy = false; });
  return false;
}
