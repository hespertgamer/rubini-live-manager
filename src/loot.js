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

export function lootBridge(nickname, request, calculate) {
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
  if (!Array.isArray(items) || !Array.isArray(heroes) || !heroes.length ||
      !motor?.chancesDeGrade || !motor?.escolheItemDoCatalogo || !game?.N?.hunts)
    return { ok: false, reason: 'Catálogo ou formação indisponível.' };
  if (typeof request?.itemId === 'string') {
    const item = items.find(i => i.id === request.itemId);
    if (!item) return { ok: false, reason: 'Item não encontrado.' };
    return { ok: true, item: { id: item.id, name: item.nome },
      heroes: Array.from(heroes), luck: game.v.chances?.sorte ?? 0,
      rows: calculate(motor, game.N, game.config, heroes, game.v.chances?.sorte ?? 0,
        item.id, game.e?.fase?.maxima ?? 0) };
  }
  const query = String(request?.query || '').trim().toLowerCase();
  if (query.length < 2) return { ok: true, items: [] };
  return { ok: true, items: items.filter(i => String(i.nome || '').toLowerCase().includes(query) ||
    String(i.id || '').toLowerCase().includes(query)).slice(0, 40)
    .map(i => ({ id: i.id, name: i.nome, grade: i.grade, slot: i.espaco })) };
}

export const lootExpression = (nickname, request) => '(' + lootBridge.toString() + ')(' +
  JSON.stringify(nickname) + ',' + JSON.stringify(request) + ',(' + calculateLootOdds.toString() + '))';
