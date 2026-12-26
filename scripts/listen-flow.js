import { discoverChromeProfiles, inspectProfileTargets, evaluatePage } from '../src/chrome.js';

// Read-only snapshots. Never sends game commands or clicks.
function snapshot() {
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { return new URL(f.src, location.href).pathname === '/jogo/jogo.html'; } catch { return false; }
  });
  const win = frame?.contentWindow, doc = frame?.contentDocument, game = win?.RI?.jogo;
  if (!game || !doc) return { ready: false };
  const controls = [...doc.querySelectorAll('[data-k]')].filter(el =>
    /abrir-todas|abrir-bag|v10-vestir|v10-guardar|ach-melhor|troca-sim|certeza-sim|desmanch/i.test(el.getAttribute('data-k') || '')
  ).filter(el => el.getClientRects().length).map(el => ({
    key: el.getAttribute('data-k'), text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 100),
    disabled: !!el.disabled
  }));
  const dialogs = [...doc.querySelectorAll('.certeza-fundo, [role="alertdialog"]')].filter(el => el.getClientRects().length)
    .map(el => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 350));
  const items = game.v?.bolsa;
  return { ready: true, bags: game.v?.bags?.fila?.length ?? null, items: Array.isArray(items) ? items.length : null,
    recommended: Array.isArray(items) ? items.filter(i => i?.melhor_que_o_vestido || i?.melhor_para_o_dono ||
      i?.comparacao?.some?.(c => c?.melhor)).length : null,
    controls, dialogs };
}
const expression = '(' + snapshot.toString() + ')()';
const previous = new Map();
let ready = false;
console.log('Buscando páginas Rubini no Chrome com DevTools...');
while (true) {
  try {
    const { profiles } = await discoverChromeProfiles();
    let found = false;
    for (const profile of profiles) {
      const { pages } = await inspectProfileTargets(profile);
      for (const page of pages) {
        try {
          const value = await evaluatePage(page, expression);
          if (!value?.ready) continue;
          found = true;
          const key = JSON.stringify(value);
          if (previous.get(page) !== key) {
            previous.set(page, key);
            console.log(new Date().toISOString(), JSON.stringify(value));
          }
        } catch { /* Retry on next poll. */ }
      }
    }
    if (found && !ready) console.log('ESCUTANDO: página do jogo identificada. Pode executar o fluxo.');
    if (!found && ready) console.log('Página do jogo indisponível; aguardando reconexão.');
    ready = found;
  } catch (error) { console.log('Escuta:', error.message); }
  await new Promise(resolve => setTimeout(resolve, 500));
}
