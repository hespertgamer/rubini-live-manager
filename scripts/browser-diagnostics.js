import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { evaluatePage, isProfileRunning } from '../src/chrome.js';

const directory = path.resolve('data/profiles-chrome');
for (const id of await readdir(directory)) {
  try {
    console.log(id, 'Perfil aberto:', await isProfileRunning(path.join(directory, id)));
    const [port, browserPath] = (await readFile(path.join(directory, id, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    if (!/^\d+$/.test(port)) continue;
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    if (new URL(version.webSocketDebuggerUrl).pathname !== browserPath) continue;
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    for (const page of pages.filter(p => p.type === 'page' && /^https:\/\/(www\.twitch\.tv|rubini\.live)\//.test(p.url))) {
      const socket = new URL(page.webSocketDebuggerUrl);
      if (socket.hostname !== '127.0.0.1' || socket.port !== port) continue;
      const result = await evaluatePage(socket.href, `({ host: location.hostname, webdriver: navigator.webdriver,
        userAgent: navigator.userAgent, platform: navigator.platform })`);
      console.log(JSON.stringify({ browser: version.Browser, ...result }));
    }
  } catch { console.log(id, 'Sessão indisponível'); }
}
