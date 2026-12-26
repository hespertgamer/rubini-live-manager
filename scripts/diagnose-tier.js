import { AccountStore } from '../src/accounts.js';
import { findProfilePages, evaluatePage } from '../src/chrome.js';
import { tierExpression, tierAttemptKey } from '../src/tier.js';

// Read-only inspection of the manager's own Chrome profiles.
const store = await new AccountStore('./data').load();
for (const account of store.accounts) {
  const pages = await findProfilePages(store.profile(account));
  console.log(JSON.stringify({ account: account.displayName, enabled: account.tierEnabled,
    selections: account.tierSelections, pages: pages.length }));
  for (const page of pages) {
    const inspection = await evaluatePage(page, tierExpression('inspect', account.gameNickname,
      account.tierSelections || []), { awaitPromise: true });
    console.log(JSON.stringify({ inspection: inspection?.diagnostics, reason: inspection?.reason,
      candidates: inspection?.candidates?.map(c => ({ hero: c.hero, slot: c.slot, tier: c.tier,
        id: c.id, donor: c.gasta, attempted: (account.tierAttempts || []).includes(tierAttemptKey(c)) })) }));
    const details = await evaluatePage(page, `(() => {
      const frame = [...document.querySelectorAll('iframe')].find(f => {
        try { return new URL(f.src, location.href).pathname === '/jogo/jogo.html'; } catch { return false; }
      });
      const game = frame?.contentWindow?.RI?.jogo;
      if (!game) return null;
      const slots = game.N?.equipamento?.espacos?.map(s => s.nome) || [];
      return { slots, heroes: Object.entries(game.e?.herois || {}).filter(([, h]) => h.usada)
        .map(([hero, h]) => ({ hero, equipment: (h.equip || []).map((raw, slot) => {
          const item = game.v?.herois?.[hero]?.equip?.[slot]?.item;
          return { slot, id: raw?.id, name: item?.nome, tier: item?.tier,
            canUpgrade: item?.pode_subir_tier, hasNext: !!item?.proximo_tier };
        }) })) };
    })()`);
    console.log(JSON.stringify(details));
  }
}
