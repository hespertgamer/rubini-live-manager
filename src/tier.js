import { spendingSnapshot, spendingResult } from './spending.js';
import { inventoryProtection, protectionHelpers } from './inventory-protection.js';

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
  const { candidates, diagnostics } = inspectTier(game, motor, selections);
  if (action === 'inspect') return { ok: true, candidates, diagnostics };
  if (action !== 'attempt' || !expected) return { ok: false, submitted: false, reason: 'Operação inválida.' };
  const candidate = candidates.find(c => c.hero === expected.hero && c.slot === expected.slot &&
    c.id === expected.id && c.tier === expected.tier && c.gasta === expected.gasta);
  if (!candidate) return { ok: false, submitted: false, reason: 'A peça ou a cópia mudou; tentativa cancelada.' };
  return submitTier(game, candidate);
}

export function tierResource(reason) {
  const code = String(reason || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(moedas?|coins?|gold)\b/.test(code.replaceAll('_', ' '))) return 'moedas';
  if (/\b(po|dust)\b/.test(code.replaceAll('_', ' '))) return 'po';
  return null;
}

export function inspectTier(game, motor, selections, protection = globalThis.window?.__rubiniGame) {
  const candidates = [], diagnostics = [];
  const upgrade = globalThis.window?.__rubiniUpgrade;
  const rules = protection?.inventoryRules;
  const deny = [...(rules?.sell?.deny || []), ...(rules?.dismantle?.deny || [])];
  const bag = new Map((game.v.bolsa || []).map(item => [item?.id, item]));
  const rawBag = game.e.bolsa && new Map(game.e.bolsa.map(item => [item?.id, item]));
  const protectedItem = inventoryProtection(game, deny, protection?.bagPowerLimit, game.v.bolsa || [], rawBag);
  for (const selection of selections) {
    const { hero, slot } = selection;
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= (game.N?.equipamento?.espacos?.length || 0)) continue;
    const diagnostic = { hero, slot };
    diagnostics.push(diagnostic);
    const cycle = upgrade?.upgradeCycle;
    if (upgrade?.upgradePending || upgrade?.skillPending || (cycle?.game === game && cycle.hero === hero && cycle.slot === slot)) {
      diagnostic.reason = 'Espaço reservado para o ciclo de melhoria';
      continue;
    }
    const raw = game.e.herois[hero]?.equip?.[slot], item = game.v.herois[hero]?.equip?.[slot]?.item;
    if (!raw || !item || raw.id !== item.id) { diagnostic.reason = 'Equipamento indisponível'; continue; }
    const huntNames = [upgrade?.upgrade?.food, upgrade?.upgrade?.target];
    if (item.travado && item.tier === 0 && huntNames.some(name => name?.toLowerCase() === item.nome?.toLowerCase())) {
      diagnostic.reason = 'Peça reservada para a hunt por melhoria';
      continue;
    }
    diagnostic.tier = item.tier;
    diagnostic.name = item.nome;
    if (item.tier >= 10) { diagnostic.reason = 'Tier 10 atingido'; continue; }
    const cost = item.custo_do_tier;
    const missing = ['moedas', 'po'].filter(resource =>
      game.e.conta?.[resource] < cost?.[resource] ||
      item.falta_para_o_tier?.some(reason => tierResource(reason) === resource));
    if (missing.length) {
      diagnostic.reason = 'Aguardando ' + missing.map(resource => resource === 'po' ? 'pó' : resource).join(' e ');
      continue;
    }
    if (item.falta_para_o_tier?.includes('sem_igual')) { diagnostic.reason = 'Aguardando cópia compatível'; continue; }
    if (!item.pode_subir_tier || !item.proximo_tier) { diagnostic.reason = 'Jogo não habilitou o próximo tier'; continue; }
    const donors = motor.gastosDoTier(game.N, game.config, game.e, item.id) || [];
    diagnostic.copies = donors.length;
    diagnostic.reason = donors.length ? 'Cópias indisponíveis ou marcadas' : 'Jogo não reconheceu cópia compatível';
    for (const donor of donors) {
      if (donor?.marcado !== false || !bag.has(donor.id)) continue;
      if (protectedItem(bag.get(donor.id))) {
        if (diagnostic.reason !== 'Cópia disponível') diagnostic.reason = 'Cópias protegidas no inventário';
        continue;
      }
      diagnostic.reason = 'Cópia disponível';
      candidates.push({ hero, slot, id: item.id, tier: item.tier, gasta: donor.id, cost, chance: item.chance_do_tier });
    }
  }
  return { candidates, diagnostics };
}

export async function submitTier(game, candidate) {
  const before = spendingSnapshot(game);
  try {
  let result = game.cmd({ tipo: 'subir_tier', id: candidate.id, gasta: candidate.gasta });
  if (result?.pendente && typeof result.quandoChegar === 'function') {
    result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta da forja incerta.')), 22000);
      result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
    });
  }
  const event = result?.eventos?.find(e => e.id === candidate.id && ['tier_subiu', 'tier_falhou'].includes(e.tipo));
  const finances = spendingResult(before, game);
  if (event && candidate.cost) {
    for (const key of ['moedas', 'po'])
      if (Number.isFinite(candidate.cost[key])) finances.spent[key] = candidate.cost[key];
  }
  return { ok: !!result?.ok, submitted: true, outcome: event?.tipo || null, reason: result?.motivo, ...finances };
  } catch (error) {
    return { ok: false, submitted: true, uncertain: true, reason: error.message,
      balance: spendingSnapshot(game) };
  }
}

export const tierExpression = (action, nickname, selections, expected = null) =>
  '(() => { ' + [...protectionHelpers, spendingSnapshot, spendingResult, tierResource, inspectTier, submitTier]
    .map(fn => fn.toString()).join('\n') +
  '; return (' + tierBridge.toString() + ')(' + [action, nickname, selections, expected].map(v => JSON.stringify(v)).join(',') + '); })()';
