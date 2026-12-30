// The game redraws an unavailable slot for the same hero and grade.
function lootMatch(motor, N, config, heroes, grade, region, itemId, forced) {
  const slots = N.equipamento.espacos;
  const catalog = config?.itens?.itens || [];
  const eligible = catalog.filter(item => item.grade === grade);
  const all = slots.map((_, index) => index);
  function chance(hero, fixedSlot) {
    const valid = new Set(eligible.filter(item => !Array.isArray(item.vocacoes) ||
      item.vocacoes.includes(hero)).map(item => item.espaco));
    const available = all.filter(index => valid.has(slots[index].nome));
    // With no compatible slot the motor falls back to its catalog selection.
    const choices = available.length ? available : all;
    const selected = fixedSlot != null && choices.includes(fixedSlot) ? [fixedSlot] : choices;
    const hits = selected.filter(espaco => motor.escolheItemDoCatalogo(N, config, {
      espaco, dono: hero, raridade: grade, regiao: region
    })?.id === itemId);
    return hits.length / selected.length;
  }
  const normal = heroes.reduce((sum, hero) => sum + chance(hero), 0) / heroes.length;
  return [normal, forced ? chance(forced.hero, forced.slot) : 0];
}

// Probability of a normal random item roll inside a bag. Special guarantees,
// forced weapons, purchased bags and other reward sources have different rules.
export function calculateLootOdds(motor, numbers, config, heroes, luck, itemId, maximum) {
  const slots = numbers.equipamento.espacos;
  const regions = numbers.hunts.length;
  const per = numbers.fases.por_regiao;
  if (!heroes.length || !slots.length || !regions || !Number.isSafeInteger(per)) return [];
  const rows = [];
  for (let region = 1; region <= regions; region++) {
    const weights = motor.chancesDeGrade(numbers, 'chance_na_bag', luck, null, region);
    const total = weights.reduce((sum, [, weight]) => sum + Math.max(0, weight || 0), 0);
    if (!total) continue;
    let probability = 0;
    for (const [grade, weight] of weights) {
      if (!(weight > 0)) continue;
      const [chance] = lootMatch(motor, numbers, config, heroes, grade.nome, region, itemId);
      probability += (weight / total) * chance;
    }
    rows.push({ region, first: (region - 1) * per + 1, last: region * per,
      unlocked: (region - 1) * per + 1 <= maximum, probability });
  }
  return rows.sort((a, b) => b.probability - a.probability || a.region - b.region);
}

// Model the distinct reward paths in motor.js. Probabilities are conditional
// on receiving/opening the named container, except for phase and boss rewards.
export function calculateLootSources(motor, N, config, heroes, luck, itemId, maximum, state = {}) {
  const slots = N.equipamento.espacos, grades = N.equipamento.raridades;
  const catalog = config.itens.itens, per = N.fases.por_regiao;
  const item = catalog.find(i => i.id === itemId);
  if (!item || !heroes.length || !slots.length || !Number.isSafeInteger(per)) return [];
  const unique = N.unicos?.itens?.find(i => i.item === itemId);
  if (state.uniqueOnly && !unique) return [];
  const rank = name => grades.findIndex(g => g.nome === name);
  const sources = [];
  const forced = state.forced;
  const countDistribution = (min, max, extra = 0) => {
    const result = [];
    for (let n = min; n <= max; n++) {
      const base = 1 / (max - min + 1), whole = Math.floor(extra), fraction = extra - whole;
      result.push([n + whole, base * (1 - fraction)]);
      if (fraction) result.push([n + whole + 1, base * fraction]);
    }
    return result;
  };
  const definitions = [
    { id: 'bag', name: 'Mystic bag', column: 'chance_na_bag', min: N.bag.itens_min,
      max: N.bag.itens_max, extra: (N.bag.itens_por_heroi_a_mais || 0) * (heroes.length - 1),
      note: 'Bag de boss de fase. Pode incluir a garantia periódica de melhoria.' },
    { id: 'bossChest', name: 'Baú do boss', column: 'chance_no_bau_do_boss',
      min: N.bau_do_boss?.itens_min, max: N.bau_do_boss?.itens_max,
      extra: (N.bau_do_boss?.itens_por_heroi_a_mais || 0) * (heroes.length - 1),
      minimum: N.bau_do_boss?.grade_minima, lastStage: true,
      note: 'Última fase do episódio, com carga disponível. A primeira visita também pode elevar a grade mínima. O jogo pode substituir uma peça para garantir melhoria.' },
    { id: 'event', name: 'Baú perdido (evento)', column: 'chance_no_bau',
      min: N.eventos?.tipos?.find(t => t.id === 'bau_perdido')?.itens,
      max: N.eventos?.tipos?.find(t => t.id === 'bau_perdido')?.itens,
      note: 'Clique no evento Baú perdido durante a hunt. A chance abaixo é por evento coletado.' },
    { id: 'chest', name: 'Baú de espera', column: 'chance_no_bau', min: N.bau?.itens,
      max: N.bau?.itens, note: 'Baú disponível após acumular a espera exigida pelo jogo.' },
    { id: 'champion', name: 'Baú do campeão', column: 'chance_no_bau',
      min: N.ondas?.hordas?.campeao?.itens_do_bau, max: N.ondas?.hordas?.campeao?.itens_do_bau,
      note: 'Abra o baú com os fragmentos de campeões.' }
  ];
  for (const d of definitions) if (Number.isSafeInteger(d.min) && d.min > 0 && d.max >= d.min &&
      (d.id !== 'bossChest' || N.bau_do_boss?.ligado)) sources.push({ ...d, rows: [] });
  const boss = sources.find(s => s.id === 'bossChest');
  if (boss) boss.note += ' Recarga de ' + N.bau_do_boss.recarga_horas + ' h por episódio.';
  const event = sources.find(s => s.id === 'event');
  const eventTypes = N.eventos?.tipos || [];
  const eventWeight = eventTypes.reduce((n, t) => n + (t.peso || 0), 0);
  if (event && eventWeight > 0) {
    const weight = eventTypes.find(t => t.id === 'bau_perdido')?.peso || 0;
    event.note += ' O baú representa ' + (100 * weight / eventWeight).toFixed(1).replace(/\.0$/, '') +
      '% dos sorteios de evento, antes da coleta.';
  }
  const used = [...heroes, ...(state.used || []).filter(h => !heroes.includes(h))];
  const hidden = state.hidden || {};
  const sanguineOptions = catalog.filter(i => i.grade === 'sanguine').map(i => {
    const hero = used.find(h => !Array.isArray(i.vocacoes) || i.vocacoes.includes(h));
    return hero ? { id: i.id, free: !hidden[hero + '|' + i.espaco] } : null;
  }).filter(Boolean);
  const free = sanguineOptions.filter(i => i.free);
  const hiddenPool = free.length ? free : sanguineOptions;
  const hiddenShare = hiddenPool.length ? hiddenPool.filter(i => i.id === itemId).length / hiddenPool.length : 0;
  const special = [];
  if (item.grade === 'sanguine') special.push({ id: 'sanguine', name: 'Sanguine', rows: [],
    note: 'Sorteio oculto ao concluir uma fase não fácil. Considera classes usadas e espaços sem Sanguine.' });
  if (unique) special.push({ id: 'unique', name: 'Único do boss', rows: [],
    note: state.uniqueDropped ? 'Este único já foi obtido nesta conta.' :
      'Chance por boss final do mapa indicado, com proteção contra azar. Cada único cai uma vez.' });
  const transform = item.grade === 'grand_sanguine'
    ? catalog.find(i => i.vira === itemId) : null;
  const chancePity = (base, start, limit, misses) => {
    if (!(limit > start) || !Number.isFinite(misses)) return base;
    if (misses >= limit - 1) return 1;
    if (misses <= start) return base;
    return base + (1 - base) * (misses - start) / (limit - 1 - start);
  };
  for (let region = 1; region <= N.hunts.length; region++) {
    const row = (probability, extra = {}) => ({ region, first: (region - 1) * per + 1,
      last: region * per, unlocked: (region - 1) * per + 1 <= maximum, probability, ...extra });
    for (const source of special) {
      let probability = 0;
      if (source.id === 'sanguine' && region >= N.sanguine.regiao_minima)
        probability = hiddenShare * chancePity(N.sanguine.chance_base, N.sanguine.sobe_depois_de,
          N.sanguine.garantido_em, state.sanguineMisses || 0);
      if (source.id === 'unique' && region === unique.regiao_do_boss && !state.uniqueDropped)
        probability = chancePity(N.unicos.chance, N.unicos.sobe_depois_de,
          N.unicos.garantido_em, state.uniqueMisses || 0);
      source.rows.push(row(probability, { phase: source.id === 'unique' ? region * per : null }));
    }
    if (state.uniqueOnly) continue;
    const match = new Map();
    for (const grade of grades) {
      match.set(grade.nome, lootMatch(motor, N, config, heroes, grade.nome, region, itemId, forced));
    }
    for (const source of sources) {
      const weights = motor.chancesDeGrade(N, source.column, luck, null, region);
      const total = weights.reduce((n, [, w]) => n + Math.max(0, w || 0), 0);
      if (!total) continue;
      const outcomes = weights.filter(([, w]) => w > 0).map(([g, w]) => ({
        rank: rank(g.nome), p: w / total, hit: match.get(g.nome) || [0, 0]
      }));
      const roll = outcomes.reduce((n, o) => n + o.p * o.hit[0], 0);
      // Track the first lowest-grade roll and target count to reproduce the
      // boss chest's minimum-grade replacement. Improvement can alter it later.
      const minRank = rank(source.minimum);
      const container = count => {
        if (minRank < 0) {
          const first = forced && ['bag', 'bossChest'].includes(source.id)
            ? outcomes.reduce((n, o) => n + o.p * o.hit[1], 0) : roll;
          return 1 - (1 - first) * Math.pow(1 - roll, count - 1);
        }
        let states = [{ worst: Infinity, worstHit: false, firstWorst: false, hits: 0, p: 1 }];
        for (let index = 0; index < count; index++) {
          const fixed = index === 0 && forced && source.id === 'bossChest';
          const next = new Map();
          for (const s of states) for (const o of outcomes) for (const hit of [false, true]) {
            const p = s.p * o.p * (hit ? o.hit[fixed ? 1 : 0] : 1 - o.hit[fixed ? 1 : 0]);
            if (!p) continue;
            const lower = o.rank < s.worst;
            const v = { worst: lower ? o.rank : s.worst, worstHit: lower ? hit : s.worstHit,
              firstWorst: lower ? index === 0 : s.firstWorst, hits: Math.min(2, s.hits + Number(hit)), p };
            const key = JSON.stringify([v.worst, v.worstHit, v.firstWorst, v.hits]);
            if (next.has(key)) next.get(key).p += p; else next.set(key, v);
          }
          states = [...next.values()];
        }
        return states.reduce((sum, s) => {
          if (s.worst >= minRank) return sum + s.p * Number(s.hits > 0);
          if (s.hits > Number(s.worstHit)) return sum + s.p;
          const replacement = match.get(source.minimum)?.[forced && s.firstWorst ? 1 : 0] || 0;
          return sum + s.p * replacement;
        }, 0);
      };
      const probability = countDistribution(source.min, source.max, source.extra).reduce(
        (sum, [count, weight]) => sum + weight * container(count), 0);
      source.rows.push(row(probability, { perRoll: roll, phase: source.lastStage ? region * per : null }));
    }
  }
  if (state.uniqueOnly) return special.filter(source => source.id === 'unique');
  return [...sources.map(({ id, name, note, rows }) => ({ id, name, note, rows })), ...special,
    ...(transform ? [{ id: 'transform', name: 'Transformação Grand Sanguine', rows: [],
      note: 'Transforme ' + transform.nome + ' no tier ' + N.tiers.grand_sanguine.tier_pedido +
        ' usando ' + N.tiers.grand_sanguine.pecas + ' peça(s) do último boss. Não cai diretamente.' }] : [])];
}

export function itemGrade(item) {
  if (item?.unico === true) return 'unica';
  const value = item?.raridade ?? item?.grade;
  const grade = value?.nome ?? value;
  return typeof grade === 'string' ? grade.trim().toLowerCase() : '';
}

// Public Rubini catalog (dados/itens.js). Also available when the game is offline.
export function gradeCatalog(game) {
  const defaults = [
    { id: 'comum', name: 'Common', color: '#D0D0D0' },
    { id: 'incomum', name: 'Uncommon', color: '#7CD968' },
    { id: 'raro', name: 'Rare', color: '#6FB4FF' },
    { id: 'epico', name: 'Epic', color: '#CFA2FF' },
    { id: 'dourado', name: 'Legendary', color: '#F6D27A' },
    { id: 'sanguine', name: 'Sanguine', color: '#E5383B' },
    { id: 'grand_sanguine', name: 'Grand Sanguine', color: '#FF7A85' }
  ];
  const catalog = game?.config?.itens?.grades;
  const rarities = game?.N?.equipamento?.raridades;
  const ranks = Array.isArray(rarities) ? rarities : rarities?.linhas;
  const grades = Array.isArray(catalog) ? catalog : [];
  const order = ranks?.length ? ranks.map(row => row.nome) : grades.length ? grades.map(row => row.id) : defaults.map(row => row.id);
  const result = order.map(id => {
    const entry = grades.find(row => row.id === id);
    const fallback = defaults.find(row => row.id === id);
    return { id, name: entry?.nome_en || fallback?.name || id, color: entry?.cor || fallback?.color };
  });
  if (!order.includes('unica') && (game?.N?.unicos?.itens?.length || game?.config?.itens?.itens?.some(i => i.unico)))
    result.push({ id: 'unica', name: 'Única', color: '#35F0D0' });
  return result;
}

export function lootBridge(nickname, request, calculate, gradeOf = itemGrade, catalogOf = gradeCatalog,
  calculateSources = calculateLootSources) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return { ok: false, reason: 'Conta indisponível.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const win = frame?.contentWindow, game = win?.RI?.jogo, motor = win?.MotorRubiniIdle;
  const items = game?.config?.itens?.itens, heroes = game?.v?.em_campo;
  if (!Array.isArray(items)) return { ok: false, reason: 'Catálogo indisponível.' };
  const uniqueIds = new Set((game.N?.unicos?.itens || []).map(entry => entry.item));
  const displayGrade = item => uniqueIds.has(item.id) ? 'unica' : gradeOf(item);
  if (request?.grades === true) return { ok: true, grades: catalogOf(game) };
  if (request?.catalog === true) {
    const labels = { arma: 'Arma', amuleto: 'Amuleto', anel: 'Anel', capacete: 'Capacete',
      armadura: 'Armadura', calca: 'Calça', bota: 'Bota', escudo: 'Escudo' };
    const grades = catalogOf(game);
    const slots = (game.N?.equipamento?.espacos || []).map(slot =>
      ({ id: slot.nome, name: labels[slot.nome] || slot.nome }));
    if (!request.grade && !request.slot) return { ok: true, grades, slots };
    if (!grades.some(g => g.id === request.grade) || !slots.some(s => s.id === request.slot))
      return { ok: false, reason: 'Grau ou equipamento inválido.' };
    // A boss unique may share its model with a regular drop.
    const matches = items.filter(item => item.espaco === request.slot &&
      (gradeOf(item) === request.grade || displayGrade(item) === request.grade));
    // The game supplies the artwork path for each catalog entry.
    return (async () => {
      const art = win.RI_ARTE?.equipamentos?.icones || {};
      const rows = [];
      for (let start = 0; start < matches.length; start += 8) {
        const batch = await Promise.all(matches.slice(start, start + 8).map(async item => {
          let image = null;
          const path = art[item.peca]?.src;
          try {
            if (typeof path === 'string') {
              const url = new URL(path, win.location.href);
              if (url.origin === location.origin && /^\/assets\/rubinot-cliente\/equipamentos\/[a-z0-9_-]+\.png$/i.test(url.pathname)) {
                const response = await win.fetch(url.href);
                if (response.ok) {
                  const sprite = art[item.peca];
                  if (sprite.n > 1 && sprite.w > 0 && sprite.h > 0) {
                    const bitmap = await win.createImageBitmap(await response.blob());
                    const canvas = win.document.createElement('canvas');
                    canvas.width = sprite.w; canvas.height = sprite.h;
                    canvas.getContext('2d').drawImage(bitmap, 0, 0, sprite.w, sprite.h, 0, 0, sprite.w, sprite.h);
                    bitmap.close();
                    image = canvas.toDataURL('image/png');
                  } else {
                    const bytes = new Uint8Array(await response.arrayBuffer());
                    if (bytes.length <= 262144) {
                      let binary = '';
                      for (const byte of bytes) binary += String.fromCharCode(byte);
                      image = 'data:image/png;base64,' + btoa(binary);
                    }
                  }
                }
              }
            }
          } catch { /* Keep the item visible if its artwork is unavailable. */ }
          return { id: item.id, name: item.nome, grade: request.grade, slot: item.espaco, image };
        }));
        rows.push(...batch);
      }
      return { ok: true, items: rows };
    })();
  }
  if (typeof request?.itemId === 'string') {
    if (!Array.isArray(heroes) || !heroes.length || !motor?.chancesDeGrade ||
        !motor?.escolheItemDoCatalogo || !game?.N?.hunts)
      return { ok: false, reason: 'Formação indisponível.' };
    const item = items.find(i => i.id === request.itemId);
    if (!item) return { ok: false, reason: 'Item não encontrado.' };
    const N = game.N, raw = game.e;
    const used = Object.keys(raw.herois || {}).filter(h => raw.herois[h].usada);
    const hiddenGrades = new Set(N.equipamento.raridades.filter(g => g.escondida).map(g => g.nome));
    const hidden = {};
    for (const hero of used) (raw.herois[hero].equip || []).forEach((piece, slot) => {
      if (piece && hiddenGrades.has(piece.raridade)) hidden[hero + '|' + N.equipamento.espacos[slot]?.nome] = true;
    });
    let forced = null;
    const weapon = N.equipamento.espacos.findIndex(s => s.nome === 'arma');
    if (N.bag.arma_para_quem_nao_tem && weapon >= 0) {
      let unarmed = heroes.filter(h => !raw.herois[h].equip[weapon]);
      const weapons = [...(raw.bolsa || []), ...(raw.bags || []).flatMap(b => b.itens || [])].filter(i => i.espaco === weapon);
      for (const owned of [true, false]) unarmed = unarmed.filter(hero => {
        const index = weapons.findIndex(i => owned ? i.dono === hero :
          i.dono === hero || items.find(base => base.id === i.base)?.vocacoes?.includes(hero));
        if (index < 0) return true;
        weapons.splice(index, 1); return false;
      });
      if (unarmed.length) forced = { hero: unarmed[0], slot: weapon };
    }
    const uniqueMisses = raw.unicos?.sem_cair?.[item.id] || 0;
    const context = { used, hidden, forced, uniqueOnly: request.uniqueOnly === true && uniqueIds.has(item.id),
      sanguineMisses: raw.sanguine?.sem_cair || 0,
      uniqueMisses, uniqueDropped: !!raw.unicos?.caidos?.[item.id] };
    const luck = game.v.chances?.sorte ?? 0, maximum = raw.fase?.maxima ?? 0;
    const sources = calculateSources(motor, N, game.config, heroes, luck, item.id, maximum, context);
    const compatible = Array.isArray(item.vocacoes) ? Array.from(item.vocacoes) : [];
    let alternative = null;
    if (!context.uniqueOnly && compatible.length && !compatible.some(h => heroes.includes(h))) {
      const hero = compatible.find(h => used.includes(h)) || compatible[0];
      const party = Array.from(heroes); party[party.length - 1] = hero;
      alternative = { heroes: party, sources: calculateSources(motor, N, game.config, party, luck,
        item.id, maximum, { ...context, forced: null }) };
    }
    return { ok: true, item: { id: item.id, name: item.nome, uniqueOnly: context.uniqueOnly }, compatible, sources, alternative,
      heroes: Array.from(heroes), luck: game.v.chances?.sorte ?? 0,
      rows: sources.find(s => s.id === 'bag')?.rows.map(r => ({ ...r, probability: r.perRoll })) || [] };
  }
  const query = String(request?.query || '').trim().toLowerCase();
  if (query.length < 2) return { ok: true, items: [] };
  const grades = catalogOf(game);
  return { ok: true, items: items.filter(i => String(i.nome || '').toLowerCase().includes(query) ||
    String(i.id || '').toLowerCase().includes(query)).slice(0, 40)
    .map(i => ({ id: i.id, name: i.nome, grade: grades.find(row => row.id === displayGrade(i))?.name || displayGrade(i),
      uniqueOnly: uniqueIds.has(i.id), slot: i.espaco })) };
}

export const lootExpression = (nickname, request) => '(() => { const lootMatch = ' + lootMatch.toString() +
  '; return (' + lootBridge.toString() + ')(' +
  JSON.stringify(nickname) + ',' + JSON.stringify(request) + ',(' + calculateLootOdds.toString() + '),(' +
  itemGrade.toString() + '),(' + gradeCatalog.toString() + '),(' + calculateLootSources.toString() + ')); })()';
