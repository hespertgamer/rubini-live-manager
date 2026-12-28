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
      let matches = 0;
      for (const hero of heroes) for (let slot = 0; slot < slots.length; slot++) {
        const item = motor.escolheItemDoCatalogo(numbers, config, {
          espaco: slot, dono: hero, raridade: grade.nome, regiao: region
        });
        if (item?.id === itemId) matches++;
      }
      probability += (weight / total) * matches / (heroes.length * slots.length);
    }
    rows.push({ region, first: (region - 1) * per + 1, last: region * per,
      unlocked: (region - 1) * per + 1 <= maximum, probability });
  }
  return rows.sort((a, b) => b.probability - a.probability || a.region - b.region);
}

export function itemGrade(item) {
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
  return order.map(id => {
    const entry = grades.find(row => row.id === id);
    const fallback = defaults.find(row => row.id === id);
    return { id, name: entry?.nome_en || fallback?.name || id, color: entry?.cor || fallback?.color };
  });
}

export function lootBridge(nickname, request, calculate, gradeOf = itemGrade, catalogOf = gradeCatalog) {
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
    const matches = items.filter(item => gradeOf(item) === request.grade && item.espaco === request.slot);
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
                  const bytes = new Uint8Array(await response.arrayBuffer());
                  if (bytes.length <= 262144) {
                    let binary = '';
                    for (const byte of bytes) binary += String.fromCharCode(byte);
                    image = 'data:image/png;base64,' + btoa(binary);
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
    return { ok: true, item: { id: item.id, name: item.nome },
      heroes: Array.from(heroes), luck: game.v.chances?.sorte ?? 0,
      rows: calculate(motor, game.N, game.config, heroes, game.v.chances?.sorte ?? 0,
        item.id, game.e?.fase?.maxima ?? 0) };
  }
  const query = String(request?.query || '').trim().toLowerCase();
  if (query.length < 2) return { ok: true, items: [] };
  const grades = catalogOf(game);
  return { ok: true, items: items.filter(i => String(i.nome || '').toLowerCase().includes(query) ||
    String(i.id || '').toLowerCase().includes(query)).slice(0, 40)
    .map(i => ({ id: i.id, name: i.nome, grade: grades.find(row => row.id === gradeOf(i))?.name || gradeOf(i), slot: i.espaco })) };
}

export const lootExpression = (nickname, request) => '(' + lootBridge.toString() + ')(' +
  JSON.stringify(nickname) + ',' + JSON.stringify(request) + ',(' + calculateLootOdds.toString() + '),(' +
  itemGrade.toString() + '),(' + gradeCatalog.toString() + '))';
