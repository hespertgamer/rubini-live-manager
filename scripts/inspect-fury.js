import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { findProfilePage, evaluatePage } from '../src/chrome.js';

const directory = path.resolve('data/profiles-chrome');
for (const id of await readdir(directory)) {
  const page = await findProfilePage(path.join(directory, id));
  if (!page) { console.log(id, 'Página do jogo indisponível'); continue; }
  const result = await evaluatePage(page, `(() => ({
    ready: document.readyState,
    frames: [...document.querySelectorAll('iframe')].map(e => ({id:e.id, src:(() => { try { const u = new URL(e.src); return u.origin + u.pathname; } catch { return ''; } })(), accessible:!!e.contentDocument})),
    frameControls: [...document.querySelectorAll('iframe')].filter(e => e.contentDocument).map(e => ({
      buttons: [...e.contentDocument.querySelectorAll('button, [role="button"], input[type="button"]')].slice(0,60).map(b => ({tag:b.tagName, id:b.id, cls:String(b.className), text:(b.innerText || b.value || b.textContent || '').trim().slice(0,60), visible:!!b.getClientRects().length})),
      fury: [...e.contentDocument.querySelectorAll('*')].filter(b => /^fury$/i.test((b.textContent || '').trim()) && b.children.length === 0).slice(0,12).map(b => ({tag:b.tagName,id:b.id,cls:String(b.className),parent:b.parentElement?.outerHTML.slice(0,400)}))
    })),
    buttons: [...document.querySelectorAll('button, [role="button"]')].slice(0,30).map(e => ({text:(e.innerText || e.textContent || '').trim().slice(0,50), visible:!!e.getClientRects().length})),
    matches: [...document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')]
      .filter(e => /fury/i.test(e.innerText || e.value || e.textContent || ''))
      .map(e => ({tag:e.tagName, id:e.id, className:String(e.className), text:(e.innerText || e.value || e.textContent).trim().slice(0,80),
        disabled:!!e.disabled, ariaDisabled:e.getAttribute('aria-disabled'), visible:!!e.getClientRects().length}))
  }))()`);
  console.log(id, JSON.stringify(result));
}
