// Compara a peça simulada com a equipada usando a ficha do próprio jogo.
export function compareEquippedForge(game, motor, request) {
  const { itemId, power, current, target } = request || {};
  const N = game?.N, state = game?.e;
  const model = game?.config?.itens?.itens?.find(item => item.id === itemId);
  const slot = N?.equipamento?.espacos?.findIndex(entry => entry.nome === model?.espaco);
  const max = N?.tiers?.maximo_por_grade?.[model?.grade];
  if (!model || !state?.herois || slot == null || slot < 0 || !Number.isSafeInteger(max) ||
      !Number.isFinite(power) || power <= 0 || !Number.isInteger(current) || !Number.isInteger(target) ||
      current < 0 || target < 0 || current > max || target > max ||
      !motor?.forcaDoTier || !motor?.medidorDePower)
    return { ok: false, reason: 'Item ou tiers inválidos.' };
  const field = new Set(game.v?.em_campo || []);
  const heroes = Object.keys(state.herois).filter(hero =>
    (state.herois[hero]?.usada === true || field.has(hero)) &&
    (!Array.isArray(model.vocacoes) || model.vocacoes.includes(hero)) &&
    Array.isArray(state.herois[hero]?.equip));
  if (!heroes.length) return { ok: false, reason: 'Nenhuma classe compatível está disponível nesta conta.' };
  const base = power / 1000 / motor.forcaDoTier(N, current);
  const projected = base * motor.forcaDoTier(N, target);
  if (!Number.isFinite(projected) || projected <= 0) return { ok: false, reason: 'Poder inválido.' };
  const comparisons = heroes.map(hero => {
    const character = state.herois[hero];
    const equipped = character.equip[slot];
    // Cada ficha tem seu próprio equipamento e medidor, inclusive quando o espaço está vazio.
    function sheetWith(piece) {
      const equip = character.equip.slice();
      equip[slot] = piece;
      const snapshot = { ...state, herois: { ...state.herois, [hero]: { ...character, equip } } };
      return motor.medidorDePower(N, snapshot).deAgora(hero).ficha();
    }
    const candidate = { base: model.id, dono: hero, espaco: slot,
      raridade: model.grade, status: [], slots: 0,
      forca_base: base, tier: target, forca: projected };
    const before = sheetWith(equipped ? { ...equipped, status: [] } : null);
    const after = sheetWith(candidate);
    const changes = [];
    for (const [status, [value, unit]] of Object.entries(before)) {
      const next = after[status]?.[0];
      if (!Number.isFinite(value) || !Number.isFinite(next)) continue;
      if (status === 'dano_por_s' || status === 'resistencia' || value !== next)
        changes.push({ status, unit, before: value, after: next });
    }
    const equippedModel = game.config.itens.itens.find(item => item.id === equipped?.base);
    return { hero, equipped: equipped ? { name: equippedModel?.nome || equipped.nome || equipped.base,
      power: equipped.forca * 1000, tier: equipped.tier } : null, changes };
  });
  return { ok: true, comparisons };
}

export function forgeComparisonBridge(nickname, request, compare) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, reason: 'Origem inválida.' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return { ok: false, reason: 'Conta indisponível.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const win = frame?.contentWindow;
  return compare(win?.RI?.jogo, win?.MotorRubiniIdle, request);
}

export const forgeComparisonExpression = (nickname, request) =>
  '(' + forgeComparisonBridge.toString() + ')(' + JSON.stringify(nickname) + ',' +
  JSON.stringify(request) + ',(' + compareEquippedForge.toString() + '))';
