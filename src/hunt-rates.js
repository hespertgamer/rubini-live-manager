export const HUNT_INTERVAL_MS = 60 * 1000;

// All hunt rates use the game's per-minute units.
export function bestHunts(game, motor, ri, now = Date.now()) {
  const { N, e, v } = game || {};
  const current = v?.fase?.atual;
  const maximum = e?.fase?.maxima;
  const berserk = v?.frenesi?.ligado === false ? 1 : v?.frenesi?.multiplicador ?? 1;
  const fullSpeed = N?.frenesi?.multiplicador_cheia;
  const frenzy = v?.frenesi?.do_presente && fullSpeed > 1 ? (v.frenesi.multiplicador - 1) / (fullSpeed - 1)
    : v?.frenesi?.ligado ? 1 : v?.frenesi?.fracao ?? e?.frenesi / N?.frenesi?.maximo;
  const stats = v?.ritmo;
  if (!motor?.ritmoDaFase || !v?.time || current !== e?.fase?.atual ||
      !Number.isSafeInteger(N?.fases?.por_regiao) || N.fases.por_regiao < 1 ||
      !Number.isSafeInteger(maximum) || !Number.isSafeInteger(current) || current < 1 || current > maximum ||
      !Number.isFinite(frenzy) || !stats) return null;

  const names = v.em_campo || [];
  const power = v.grupo?.forca;
  // The cooldown starts on activation. The engine expects the active share of the full cycle.
  const { dura_s: duration, espera_total_s: cycle, x: damage = N.presenca?.golpe_x } = v.golpe || {};
  const fury = Number.isFinite(duration) && Number.isFinite(cycle) && duration > 0 && cycle >= duration
    ? duration / cycle : 0;
  const hunts = { current, power, berserk };
  if (berserk > 1 && v.frenesi.ligado) {
    const hud = ri?.campeao?.berserk?.(game);
    if (hud?.ligado && hud.estreito) hunts.berserkRemaining = hud.minimo;
  }
  let combined;
  if (fury) {
    hunts.fury = { duration, cooldown: cycle - duration };
    const speed = hunts.berserk ?? 1 + frenzy * (N.frenesi.multiplicador_cheia - 1);
    const cap = N.arvore?.teto_de_velocidade ?? Infinity;
    const attackRate = speed * Math.max(1, Math.min(v.time.velocidade, cap / speed));
    const dps = v.time.dano * attackRate * (1 + (v.time.dano_com_frenesi ?? 0) * frenzy);
    if (Number.isFinite(dps)) hunts.dps = dps * (1 + fury * (damage - 1));
    // A full-strength simulation describes the overlap, while the ranking uses the cycle average.
    if (berserk > 1 && v.golpe.ativo_s > 0) {
      combined = motor.ritmoDaFase(N, v.time, current, frenzy, 1);
      hunts.fury.remaining = v.golpe.ativo_s;
      if (Number.isFinite(dps)) hunts.fury.dps = dps * damage;
    }
  }
  // The current phase exposes both raw rewards and the totals including account bonuses.
  const rewardMultiplier = field => stats.bruto?.[field] > 0 && Number.isFinite(stats[field])
    ? stats[field] / stats.bruto[field] : 1 + stats['bonus_de_' + field];
  // The game's displayed rate applies the ordinary monster cap to all rewards.
  // Bosses and champions use the full Berserk speed as their cap instead.
  const gifts = e.presentes || [];
  const cap = N.bencao_do_painel?.teto_x;
  const speed = 1 + frenzy * (fullSpeed - 1);
  const timing = e.contadores?.presente;
  const measuredSpeed = timing?.passou_s > 0 && timing.sem_nada_s > 0 ? timing.sem_nada_s / timing.passou_s : 1;
  const giftCorrection = (field, raw, phase) => {
    if (!gifts.length || !Number.isFinite(cap) || !Number.isFinite(speed) || field === 'bags') return 1;
    const gift = Math.max(1, ...gifts.map(p => p.tipos?.[field] || 1));
    if (gift <= 1) return 1;
    const multiplier = limit => Math.max(1, Math.min(gift, cap / Math.min(speed, limit)));
    const normal = multiplier(Math.max(fullSpeed, measuredSpeed));
    const boss = multiplier(fullSpeed);
    const waves = raw['parte_das_ondas_' + field];
    if (boss === normal || !Number.isFinite(waves)) return 1;
    const champion = N.ondas?.hordas?.campeao;
    const share = (field === 'xp' ? champion?.parte_da_xp_do_boss : champion?.parte_das_moedas_do_boss) || 0;
    const finale = N.boss_fim_de_regiao;
    const extra = field === 'moedas' && phase % N.fases.por_regiao === 0 && finale?.so_na_primeira_vez === false
      ? finale.moedas_x || 1 : 1;
    const championShare = raw.fases > 0 && share < 1 ? (1 - waves) * share / ((1 - share) * extra) : 0;
    const special = Math.min(1, 1 - waves + championShare);
    return 1 + special * (boss / normal - 1);
  };
  const metrics = [
    ['exp', 'xp', rewardMultiplier('xp')],
    ['gold', 'moedas', rewardMultiplier('moedas')],
    ['bag', 'bags', 1]
  ];
  const samples = new Map();
  let sessionRates;

  // One observer per game session, shared by the panel and the automatic hunts.
  if (Array.isArray(ri?.ouvintesDeEvento) && names.length && Number.isFinite(e.contadores?.tempo_de_jogo_s)) {
    const key = '__rubiniHuntObservation';
    let observer = globalThis[key];
    if (observer?.game !== game || observer.listeners !== ri.ouvintesDeEvento) {
      if (observer) {
        const index = observer.listeners.indexOf(observer.listener);
        if (index >= 0) observer.listeners.splice(index, 1);
      }
      const storageKey = '__rubiniHuntSamples:' + (globalThis.SITE?.estadoDaSessao?.()?.nick || '');
      let rows = [];
      try {
        const saved = JSON.parse(globalThis.localStorage?.getItem(storageKey) || '[]');
        if (Array.isArray(saved)) rows = saved.filter(row => now - row.now <= 900000 && row.build);
      } catch { /* Storage may be unavailable in the game page. */ }
      observer = { game, listeners: ri.ouvintesDeEvento, rows, storageKey, bags: 0, deaths: 0, switches: 0,
        runSeconds: 0, runs: 0 };
      globalThis[key] = observer;
    }
    // Upgrade listeners retained by an already open game page.
    if (observer.listenerVersion !== 2) {
      const index = observer.listeners.indexOf(observer.listener);
      if (index >= 0) observer.listeners.splice(index, 1);
      observer.runSeconds ||= 0;
      observer.runs ||= 0;
      observer.runStart = null;
      observer.listener = (event, remote, source) => {
        if (remote || source !== game) return;
        if (event?.tipo === 'bag') observer.bags++;
        if (event?.tipo === 'caiu') observer.deaths++;
        if (event?.tipo === 'fase_trocou') {
          observer.switches++;
          observer.runStart = Date.now();
        }
        if (event?.tipo === 'caiu' || event?.tipo === 'fase_recomecou') observer.runStart = null;
        if (event?.tipo === 'fase_vencida') {
          const time = Date.now();
          if (observer.runStart && time > observer.runStart) {
            observer.runSeconds += (time - observer.runStart) / 1000;
            observer.runs++;
          }
          observer.runStart = time;
        }
      };
      observer.listeners.push(observer.listener);
      observer.listenerVersion = 2;
    }
    observer.storageKey ||= '__rubiniHuntSamples:' + (globalThis.SITE?.estadoDaSessao?.()?.nick || '');
    const build = JSON.stringify([v.frenesi?.multiplicador, game.velocidade,
      stats.bonus_de_xp, stats.bonus_de_moedas, gifts.map(p => p.tipos), names.map(name => {
        const hero = v.herois[name];
        return [name, hero.outfit_ativa, hero.equip?.map(slot => [slot.item?.id, slot.item?.tier]),
          Object.values(hero.nos || {}).map(tree => tree.map(node => node.ligado))];
      })]);
    // Keep the actual HP of an ordinary monster when the fight advances to a boss
    // or the account changes maps. The raw phase HP is not per monster in a horde.
    const wave = e.luta?.onda;
    const monster = wave?.tipo === 'comum' && wave.monstros?.find(item => item.vida_max > 0);
    if (monster && wave.fase === current) {
      observer.waveHealth ??= new Map();
      observer.waveHealth.set(current, { hp: monster.vida_max, extra: v.time.engrossa });
    }
    const point = {
      now, current, build, clock: e.contadores.tempo_de_jogo_s, clears: e.contadores.fases_vencidas,
      gold: e.medida?.moedas ?? e.conta?.moedas_ganhas, previousGold: e.medida?.ultimo?.moedas,
      bags: observer.bags, deaths: observer.deaths, switches: observer.switches,
      runSeconds: observer.runSeconds || 0, runs: observer.runs || 0,
      heroes: names.map(name => {
        const { level, xp, xp_do_level } = v.herois[name];
        return { level, xp, cap: xp_do_level };
      })
    };
    const last = observer.last;
    if (!observer.session || observer.session.phase !== current || observer.session.roster !== JSON.stringify(names) ||
        (last && (last.switches !== point.switches || last.clock > point.clock))) {
      observer.session = { phase: current, roster: JSON.stringify(names), seconds: 0, gains: names.map(() => 0), gold: 0, bags: 0,
        runSeconds: 0, runs: 0, clears: 0, deaths: 0,
        recent: [], startedAt: last?.current === current ? last.now : now };
    }
    const session = observer.session;
    // A page can retain the observer across manager updates.
    // Older sessions have cumulative totals but no rolling-window samples.
    if (!Array.isArray(session.recent)) session.recent = [];
    if (!Number.isFinite(session.startedAt)) session.startedAt = (last?.now ?? now) - (session.seconds || 0) * 1000;
    session.clears ??= 0;
    session.deaths ??= 0;
    if (last?.clock > point.clock) observer.rows = [];
    const seconds = (now - last?.now) / 1000;
    if (last?.build === build && last.current === current && last.switches === point.switches &&
        seconds > 0 && seconds <= 15 && point.clock > last.clock && !game.parado) {
      const gains = point.heroes.map((hero, i) => {
        const before = last.heroes[i];
        if (hero.level === before.level) return hero.xp - before.xp;
        if (hero.level === before.level + 1) return before.cap - before.xp + hero.xp;
        return NaN;
      });
      // The game's combat counter rolls over into "ultimo" each measurement period.
      const rolled = Number.isFinite(point.previousGold) &&
        (point.previousGold !== last.previousGold || point.gold < last.gold);
      const gold = point.gold - last.gold + (rolled ? point.previousGold : 0);
      const clears = point.clears - last.clears;
      if (gains.every(x => Number.isFinite(x) && x >= 0) && gold >= 0 && clears >= 0) {
        const bags = point.bags - last.bags;
        session.seconds += seconds;
        session.gold += gold;
        session.bags += bags;
        session.clears += clears;
        session.deaths += point.deaths - last.deaths;
        session.runSeconds += point.runSeconds - last.runSeconds;
        session.runs += point.runs - last.runs;
        gains.forEach((gain, i) => session.gains[i] += gain);
        session.recent.push({ start: last.now, end: now, exp: Math.min(...gains), gold, bag: bags });
        observer.rows.push({ now, build, phase: current, seconds, gains, gold, clears,
          runSeconds: point.runSeconds - last.runSeconds, runs: point.runs - last.runs,
          bags: point.bags - last.bags, deaths: point.deaths - last.deaths });
      }
    }
    observer.last = point;
    session.recent = session.recent.filter(sample => sample.end > now - 60000);
    const windowSeconds = Math.min(60, Math.max(0, (now - session.startedAt) / 1000));
    const recentTotals = { exp: 0, gold: 0, bag: 0 };
    for (const sample of session.recent) {
      const fraction = Math.max(0, sample.end - Math.max(sample.start, now - 60000)) / (sample.end - sample.start);
      for (const mode of Object.keys(recentTotals)) recentTotals[mode] += sample[mode] * fraction;
    }
    const instant = Object.fromEntries(Object.entries(recentTotals).map(([mode, total]) =>
      [mode, windowSeconds > 0 ? total * 60 / windowSeconds : 0]));
    const average = session.seconds > 0 ? {
      exp: Math.min(...session.gains) * 60 / session.seconds,
      gold: session.gold * 60 / session.seconds, bag: session.bags * 60 / session.seconds,
      clearSeconds: session.runs > 0 ? session.runSeconds / session.runs :
        session.clears > 0 ? session.seconds / session.clears : undefined,
      clearEstimated: session.runs === 0 && session.clears > 0
    } : null;
    sessionRates = { seconds: session.seconds, clears: session.clears, deaths: session.deaths,
      instant: session.seconds > 0 ? instant : undefined, average, recent: session.recent,
      startedAt: session.startedAt };
    observer.rows = observer.rows.filter(row => now - row.now <= 900000).slice(-600);
    if (now - (observer.savedAt || 0) >= 15000) {
      try {
        globalThis.localStorage?.setItem(observer.storageKey, JSON.stringify(observer.rows));
        observer.savedAt = now;
      } catch { /* Continue measuring in memory when storage is unavailable. */ }
    }
    for (const row of observer.rows) {
      if (row.build !== build) continue;
      if (!samples.has(row.phase)) samples.set(row.phase, {
        seconds: 0, clears: 0, deaths: 0, gold: 0, bags: 0, runSeconds: 0, runs: 0, gains: names.map(() => 0)
      });
      const sample = samples.get(row.phase);
      for (const field of ['seconds', 'clears', 'deaths', 'gold', 'bags']) sample[field] += row[field];
      sample.runSeconds += row.runSeconds || 0;
      sample.runs += row.runs || 0;
      row.gains.forEach((gain, i) => sample.gains[i] += gain);
    }
    for (const sample of samples.values()) {
      const perMinute = 60 / sample.seconds;
      sample.heroes = Object.fromEntries(names.map((name, i) => [name, sample.gains[i] * perMinute]));
      sample.exp = Math.min(...Object.values(sample.heroes));
      sample.gold *= perMinute;
      sample.bag = sample.bags * perMinute;
    }
  }

  const active = samples.get(current);
  hunts.session = sessionRates;
  hunts.seconds = Math.round(sessionRates?.seconds || 0);
  hunts.clears = sessionRates?.clears || 0;
  hunts.deaths = sessionRates?.deaths || 0;
  if (active?.runs) hunts.averageRunSeconds = active.runSeconds / active.runs;
  if (active?.seconds >= 60) hunts.heroes = active.heroes;
  const candidates = [];
  for (let phase = 1; phase <= maximum; phase++) {
    const useStats = phase === current && !fury;
    const raw = useStats ? stats : motor.ritmoDaFase(N, v.time, phase, frenzy, fury);
    const required = motor.forcaRecomendada?.(N, v.time, phase);
    const ratio = power > 0 && required > 0 ? power / required : 1;
    const sample = samples.get(phase);
    const failed = raw.vence === false || raw.quedas > 0 || raw.quedas_por_minuto > 0;
    const withinPower = typeof motor.forcaRecomendada !== 'function' ||
      (power > 0 && required > 0 && required <= power * 1.33);
    const rates = {};
    for (const [mode, field, multiplier] of metrics) {
      const value = raw[field] * (useStats ? 1 : multiplier) * giftCorrection(field, useStats ? stats.bruto || stats : raw, phase);
      if (Number.isFinite(value)) rates[mode] = value;
    }
    candidates.push({ phase, sample, safe: withinPower, ratio, required, rates, failed });
  }
  const origin = candidates[current - 1];
  hunts.required = origin.required;
  hunts.safe = origin.safe && !active?.deaths;
  for (const [mode, field, multiplier] of metrics) {
    const base = origin.rates[mode];
    if (!Number.isFinite(base)) continue;
    const measured = active?.seconds >= 60 && (mode !== 'bag' || active.clears >= 2);
    const currentRate = measured && !fury ? active[mode] : base;
    const top = [];
    for (const candidate of candidates) {
      const { phase, sample, safe, ratio, required, rates, failed } = candidate;
      if (!safe || !Number.isFinite(rates[mode])) continue;
      const observed = sample?.seconds >= 60 && (mode !== 'bag' || sample.clears >= 2);
      const rate = rates[mode];
      const margin = 0.15 + Math.max(0, 1 - ratio) + (failed ? 0.25 : 0);
      top.push({ phase, rate, margin, observed: !!observed, required, score: rate * Math.max(0, 1 - margin) });
    }
    top.sort((a, b) => b.score - a.score || (a.phase === current ? -1 : b.phase === current ? 1 : a.phase - b.phase));
    const episodes = new Set();
    const distinct = top.filter(item => {
      const episode = Math.floor((item.phase - 1) / N.fases.por_regiao);
      if (episodes.has(episode)) return false;
      episodes.add(episode);
      return true;
    }).slice(0, 3);
    const best = distinct[0];
    hunts[mode] = { phase: best?.phase, rate: best?.rate, currentRate, measured: !!measured,
      measuredRate: measured ? active[mode] : undefined,
      instantRate: sessionRates?.instant?.[mode],
      combinedRate: combined ? combined[field] * multiplier * giftCorrection(field, combined, current) : undefined,
      top: distinct.map(({ score, ...item }) => item) };
  }
  return hunts;
}

export function improvementCounter(game, state, view) {
  const display = view?.bags?.melhora_garantida;
  const limit = game.N?.bag?.melhora_garantida_depois_de;
  const count = state?.bags_sem_melhora;
  const cycle = globalThis.window?.__rubiniUpgrade?.upgradeCycle;
  const consumed = cycle?.game === game && cycle.consumedImprovement;
  // The game awards the guaranteed improvement on the bag after the limit.
  const counter = Number.isSafeInteger(limit) && limit > 0 && Number.isSafeInteger(count) && count >= 0
    ? { faltam: Math.max(1, limit - count + 1), vale: display?.vale } : display;
  if (!Number.isSafeInteger(counter?.faltam) || counter.faltam < 1) return null;
  if (!consumed) return counter;
  // A double boss drop can deliver the improvement while the counter still shows 17 or 18.
  if (counter.faltam <= 2 && count !== 0) return { ...counter, consumed: true };
  cycle.consumedImprovement = false;
  return counter;
}
