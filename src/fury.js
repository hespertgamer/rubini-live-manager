// The public HUD creates button.hud-botao.rally for usar_golpe. Its `pronto`
// class and disabled property reflect availability in every supported language.
export function findFuryButton() {
  const roots = [document];
  for (const frame of document.querySelectorAll('iframe')) {
    try {
      const url = new URL(frame.src, location.href);
      const rect = frame.getBoundingClientRect();
      if (url.origin === location.origin && url.pathname === '/jogo/jogo.html' &&
          rect.width > 0 && rect.height > 0 && frame.contentDocument) roots.push(frame.contentDocument);
    } catch { /* Cross-origin frames cannot be inspected. */ }
  }
  const candidates = roots.flatMap(root => [...root.querySelectorAll('button.hud-botao.rally')]);
  for (const element of candidates) {
    if (!element.classList.contains('pronto')) continue;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (element.disabled || element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true' ||
        style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none' ||
        !element.getClientRects().length || rect.width <= 0 || rect.height <= 0) continue;
    return element;
  }
  return null;
}

export function clickFuryInPage() {
  return guardedDomClick(findFuryButton);
}

// Resolve twice immediately before dispatch. Never retry after dispatch is uncertain.
export function guardedDomClick(resolve) {
  const target = resolve();
  if (!target || resolve() !== target || target.isConnected === false || typeof target.click !== 'function') return false;
  target.click();
  return true;
}

export const furyExpression = `(() => { if (location.origin !== 'https://rubini.live' || !/^\\/jogos\\/?$/.test(location.pathname)) return false; const findFuryButton = ${findFuryButton.toString()}; const guardedDomClick = ${guardedDomClick.toString()}; return (${clickFuryInPage.toString()})(); })()`;
export const furyAvailableExpression = `(() => location.origin === 'https://rubini.live' && /^\\/jogos\\/?$/.test(location.pathname) && !!(${findFuryButton})())()`;
