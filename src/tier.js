export function validTierSelections(value) {
  return Array.isArray(value) && value.length <= 256 && value.every(s =>
    s && typeof s.hero === 'string' && /^[\p{L}\p{N}_ -]{1,60}$/u.test(s.hero) &&
    Number.isSafeInteger(s.slot) && s.slot >= 0 && s.slot < 64) &&
    new Set(value.map(s => s.hero + ':' + s.slot)).size === value.length;
}

export function tierAttemptKey(candidate) {
  return JSON.stringify([candidate.hero, candidate.slot, candidate.id, candidate.tier, candidate.gasta]);
}

// Runs in the game page. Only an explicitly selected equipped slot may be upgraded.
export async function tierBridge(action, nickname, selections, expected = null) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return { ok: false, submitted: false, reason: 'Origem inválida.' };
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return { ok: false, submitted: false, reason: 'Conta indisponível.' };
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const win = frame?.contentWindow, game = win?.RI?.jogo, motor = win?.MotorRubiniIdle;
  if (!game?.v?.herois || !game.e?.herois || !motor?.gastosDoTier || typeof game.cmd !== 'function' ||
      !Array.isArray(selections) || game.parado) return { ok: false, submitted: false, reason: 'Forja indisponível.' };
  const candidates = [], diagnostics = [];
  for (const selection of selections) {
    const { hero, slot } = selection;
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= (game.N?.equipamento?.espacos?.length || 0)) continue;
    const diagnostic = { hero, slot };
    diagnostics.push(diagnostic);
    const raw = game.e.herois[hero]?.equip?.[slot], item = game.v.herois[hero]?.equip?.[slot]?.item;
    if (!raw || !item || raw.id !== item.id) { diagnostic.reason = 'Equipamento indisponível'; continue; }
    diagnostic.tier = item.tier;
    if (!item.pode_subir_tier || !item.proximo_tier) { diagnostic.reason = 'Jogo não habilitou o próximo tier'; continue; }
    const donors = motor.gastosDoTier(game.N, game.config, game.e, item.id) || [];
    const donor = donors.find(d => d && d.marcado === false);
    diagnostic.copies = donors.length;
    if (!donor) { diagnostic.reason = donors.length ? 'Cópias indisponíveis ou marcadas' : 'Jogo não reconheceu cópia compatível'; continue; }
    diagnostic.reason = 'Cópia disponível';
    candidates.push({ hero, slot, id: item.id, tier: item.tier, gasta: donor.id,
      cost: item.custo_do_tier, chance: item.chance_do_tier });
    // Include unmarked alternatives so a new copy can trigger a later attempt.
    for (const other of donors.filter(d => d && d.marcado === false && d.id !== donor.id))
      candidates.push({ hero, slot, id: item.id, tier: item.tier, gasta: other.id,
        cost: item.custo_do_tier, chance: item.chance_do_tier });
  }
  if (action === 'inspect') return { ok: true, candidates, diagnostics };
  if (action !== 'attempt' || !expected) return { ok: false, submitted: false, reason: 'Operação inválida.' };
  const candidate = candidates.find(c => c.hero === expected.hero && c.slot === expected.slot &&
    c.id === expected.id && c.tier === expected.tier && c.gasta === expected.gasta);
  if (!candidate) return { ok: false, submitted: false, reason: 'A peça ou a cópia mudou; tentativa cancelada.' };
  let result = game.cmd({ tipo: 'subir_tier', id: candidate.id, gasta: candidate.gasta });
  if (result?.pendente && typeof result.quandoChegar === 'function') {
    result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta da forja incerta.')), 22000);
      result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
    });
  }
  const event = result?.eventos?.find(e => e.id === candidate.id && ['tier_subiu', 'tier_falhou'].includes(e.tipo));
  return { ok: !!result?.ok, submitted: true, outcome: event?.tipo || null, reason: result?.motivo };
}

export const tierExpression = (action, nickname, selections, expected = null) =>
  '(' + tierBridge.toString() + ')(' + [action, nickname, selections, expected].map(v => JSON.stringify(v)).join(',') + ')';
