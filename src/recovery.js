import { GAME_URL, inspectProfileTargets, evaluatePage, pageCommand, isGamePage } from './chrome.js';

export const RECOVERY_INTERVAL_MS = 5 * 60 * 1000;
const CHECK_INTERVAL_MS = 15000;

// Read headings and short error pages only. Avoid matching text inside the game UI.
export function readMaintenance() {
  const marker = /(?:em manutenção|em manutencao|manutenção programada|manutencao programada|under maintenance|scheduled maintenance|temporarily unavailable|service unavailable|503 service unavailable)/i;
  function inspect(doc) {
    if (!doc) return null;
    const title = doc.title || '';
    const headings = [...doc.querySelectorAll('h1, h2')].map(node => node.textContent || '');
    const body = (doc.body?.innerText || '').trim();
    if (marker.test(title) || headings.some(text => marker.test(text)) || (body.length < 2500 && marker.test(body)))
      return 'Manutenção';
    if (body.length < 2500 && /ERR_(?:CONNECTION_(?:REFUSED|RESET|TIMED_OUT)|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|TIMED_OUT)/i.test(body))
      return 'Falha de conexão';
    return null;
  }
  const main = inspect(document);
  if (main) return main;
  for (const frame of document.querySelectorAll('iframe')) {
    try {
      const url = new URL(frame.src, location.href);
      if (url.origin === 'https://rubini.live' && url.pathname === '/jogo/jogo.html' && !frame.contentWindow?.RI?.jogo?.v) {
        const reason = inspect(frame.contentDocument);
        if (reason) return reason;
      }
    } catch { /* Cross-origin frame. */ }
  }
  return null;
}
export const maintenanceExpression = '(' + readMaintenance.toString() + ')()';

export class RecoveryMonitor {
  constructor({ targets = inspectProfileTargets, read = evaluatePage, command = pageCommand, now = Date.now,
    onAttempt = async () => {} } = {}) {
    this.targets = targets; this.read = read; this.command = command; this.now = now;
    this.records = new Map();
    this.attempts = new Map();
    this.onAttempt = onAttempt;
  }
  clear(id) { this.records.delete(id); }
  async check(id, profile, browser) {
    const now = this.now();
    let record = this.records.get(id);
    if (record && now < record.checkAt) return record.status;
    if (!record) { record = { checkAt: 0, pending: new Map(), status: null }; this.records.set(id, record); }
    record.checkAt = now + CHECK_INTERVAL_MS;
    let pages;
    try { pages = (await this.targets(profile, browser)).recoveryPages; }
    catch { return record.status; }
    const messages = [];
    for (const page of pages || []) {
      let reason;
      try { reason = await this.read(page.socket, maintenanceExpression); }
      catch { continue; }
      let pending = record.pending.get(page.socket);
      if (reason && !pending) {
        pending = { nextAt: now + RECOVERY_INTERVAL_MS };
        record.pending.set(page.socket, pending);
      }
      if (!pending) continue;
      // A maintenance redirect may return to the home page. Resume the game URL
      // only for a tab previously observed in maintenance.
      if (!reason && isGamePage(page.url)) { record.pending.delete(page.socket); continue; }
      if (now >= pending.nextAt && now >= (this.attempts.get(page.socket) || 0)) {
        pending.nextAt = now + RECOVERY_INTERVAL_MS;
        this.attempts.set(page.socket, pending.nextAt);
        try {
          await this.command(page.socket, reason ? 'Page.reload' : 'Page.navigate',
            reason ? { ignoreCache: false } : { url: GAME_URL });
          await this.onAttempt(id, reason ? 'reload' : 'navigate', 'ok');
        } catch { await this.onAttempt(id, reason ? 'reload' : 'navigate', 'falhou'); }
      }
      const minutes = Math.max(1, Math.ceil((pending.nextAt - now) / 60000));
      messages.push((reason || 'Retomando jogo') + ' · próxima tentativa em até ' + minutes + ' min.');
    }
    record.status = messages.length ? messages.join(' ') : null;
    if (!record.status && !record.pending.size) this.records.delete(id);
    return record.status;
  }
}

