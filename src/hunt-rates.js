export const HUNT_INTERVAL_MS = 60 * 1000;

// All hunt rates use the game's per-minute units.
export function bestHunts(game, motor, ri, now = Date.now()) {
  const { N, e, v } = game || {};
  const current = v?.fase?.atual;
  const maximum = e?.fase?.maxima;
  const frenzy = e?.frenesi / N?.frenesi?.maximo;
  const stats = v?.ritmo;
  if (!motor?.ritmoDaFase || !v?.time || current !== e?.fase?.atual ||
      !Number.isSafeInteger(N?.fases?.por_regiao) || N.fases.por_regiao < 1 ||
      !Number.isSafeInteger(maximum) || !Number.isSafeInteger(current) || current < 1 || current > maximum ||
      !Number.isFinite(frenzy) || !stats) return null;

  const names = v.em_campo || [];
  const power = v.grupo?.forca;
  const metrics = [
    ['exp', 'xp', 1 + stats.bonus_de_xp],
    ['gold', 'moedas', 1 + stats.bonus_de_moedas],
    ['bag', 'bags', 1]
  ];
  const hunts = { current, power, berserk: v.frenesi?.multiplicador };
  const samples = new Map();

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
      observer.listener = (event, remote, source) => {
        if (remote || source !== game) return;
        if (event?.tipo === 'bag') observer.bags++;
        if (event?.tipo === 'caiu') observer.deaths++;
        if (event?.tipo === 'fase_trocou') {
          observer.switches++;
          observer.runStart = Date.now();
        }
        if (event?.tipo === 'caiu') observer.runStart = null;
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
      globalThis[key] = observer;
    }
    observer.storageKey ||= '__rubiniHuntSamples:' + (globalThis.SITE?.estadoDaSessao?.()?.nick || '');
    const build = JSON.stringify([v.frenesi?.multiplicador, game.velocidade,
      stats.bonus_de_xp, stats.bonus_de_moedas, names.map(name => {
        const hero = v.herois[name];
        return [name, hero.outfit_ativa, hero.equip?.map(slot => [slot.item?.id, slot.item?.tier]),
          Object.values(hero.nos || {}).map(tree => tree.map(node => node.ligado))];
      })]);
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
    if (last?.clock > point.clock) observer.rows = [];
    const seconds = (now - last?.now) / 1000;
    if (last?.build === build && last.current === current && last.switches === point.switches &&
        seconds > 0 && seconds <= 15 && point.clock > last.clock && v.luta?.cacando !== false && !game.parado) {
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
        observer.rows.push({ now, build, phase: current, seconds, gains, gold, clears,
          runSeconds: point.runSeconds - last.runSeconds, runs: point.runs - last.runs,
          bags: point.bags - last.bags, deaths: point.deaths - last.deaths });
      }
    }
    observer.last = point;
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
  hunts.seconds = Math.round(active?.seconds || 0);
  hunts.clears = active?.clears || 0;
  hunts.deaths = active?.deaths || 0;
  if (active?.runs) hunts.averageRunSeconds = active.runSeconds / active.runs;
  if (active?.seconds >= 60) hunts.heroes = active.heroes;
  const candidates = [];
  for (let phase = 1; phase <= maximum; phase++) {
    const raw = phase === current ? stats : motor.ritmoDaFase(N, v.time, phase, frenzy);
    const required = motor.forcaRecomendada?.(N, v.time, phase);
    const ratio = power > 0 && required > 0 ? power / required : 1;
    const sample = samples.get(phase);
    const failed = raw.vence === false || raw.quedas > 0 || raw.quedas_por_minuto > 0;
    const withinPower = typeof motor.forcaRecomendada !== 'function' ||
      (power > 0 && required > 0 && required <= power * 1.33);
    const safe = !sample?.deaths && withinPower;
    const rates = {};
    for (const [mode, field, multiplier] of metrics) {
      const value = raw[field] * (phase === current ? 1 : multiplier);
      if (Number.isFinite(value)) rates[mode] = value;
    }
    candidates.push({ phase, sample, safe: withinPower, ratio, required, rates, failed });
  }
  const origin = candidates[current - 1];
  hunts.required = origin.required;
  hunts.safe = origin.safe && !active?.deaths;
  for (const [mode] of metrics) {
    const field = metrics.find(metric => metric[0] === mode)[1];
    const base = stats[field];
    if (!Number.isFinite(base)) continue;
    const measured = active?.seconds >= 60 && (mode !== 'bag' || active.clears >= 2);
    const currentRate = measured ? active[mode] : base;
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
      top: distinct.map(({ score, ...item }) => item) };
  }
  return hunts;
}

export function improvementCounter(game, state, view) {
  const display = view?.bags?.melhora_garantida;
  const limit = game.N?.bag?.melhora_garantida_depois_de;
  const count = state?.bags_sem_melhora;
  // The game awards the guaranteed improvement on the bag after the limit.
  if (Number.isSafeInteger(limit) && limit > 0 && Number.isSafeInteger(count) && count >= 0)
    return { faltam: Math.max(1, limit - count + 1), vale: display?.vale };
  if (Number.isSafeInteger(display?.faltam) && display.faltam > 0) return display;
  return null;
}
