import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);
export const GAME_URL = 'https://rubini.live/jogos/?jogar=1';
export function isGamePage(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'https://rubini.live' && /^\/jogos\/?$/.test(parsed.pathname);
  } catch { return false; }
}

export async function findChrome() {
  const candidates = [process.env.CHROME_PATH,
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')];
  for (const candidate of candidates.filter(Boolean)) {
    try { await access(candidate); return candidate; } catch { /* next installation */ }
  }
  throw new Error('Chrome não encontrado. Configure CHROME_PATH com o caminho de chrome.exe.');
}

async function getJson(port, route) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error('DevTools indisponível.');
  return response.json();
}

// Read only the top-level Chrome processes. Command lines are never logged.
export function parseChromeProcess(commandLine) {
  if (typeof commandLine !== 'string' || /(?:^|\s)"?--type=/.test(commandLine)) return null;
  const profile = /(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))(?=\s|$)/i.exec(commandLine);
  const port = /(?:^|\s)"?--remote-debugging-port=(\d+)"?(?=\s|$)/i.exec(commandLine);
  if (!profile) return null;
  return { profile: profile[1] || profile[2] || profile[3], port: port ? Number(port[1]) : null };
}
let snapshot, snapshotAt = 0;
async function chromeProcesses() {
  if (process.platform !== 'win32') return [];
  if (!snapshot || Date.now() - snapshotAt > 5000) {
    snapshotAt = Date.now();
    snapshot = execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe' OR Name = 'brave.exe'\" -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.CommandLine }"],
      { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 })
      .then(({ stdout }) => stdout.split(/\r?\n/).filter(Boolean).filter(line => !/(?:^|\s)"?--type=/i.test(line))
        .map(line => ({ parsed: parseChromeProcess(line) })))
      .catch(() => null);
  }
  return snapshot;
}
function sameProfile(a, b) { return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); }
export async function isProfileRunning(profile) {
  const processes = await chromeProcesses();
  return processes ? processes.some(p => p.parsed && sameProfile(p.parsed.profile, profile)) : null;
}

export function profileKey(profile) { return path.resolve(profile).toLowerCase(); }

// Only inspect explicit Chrome profiles with a DevTools endpoint.
export async function discoverChromeProfiles() {
  const processes = await chromeProcesses();
  if (!processes) return { profiles: [], unavailable: true, normalCount: 0 };
  const profiles = new Map();
  let normalCount = 0;
  for (const { parsed } of processes) {
    if (!parsed?.port && parsed?.port !== 0) { normalCount++; continue; }
    profiles.set(profileKey(parsed.profile), parsed.profile);
  }
  return { profiles: [...profiles.values()], unavailable: false, normalCount };
}

async function activePort(profile) {
  try {
    const [portText, browserPath] = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    const port = Number(portText);
    if (Number.isInteger(port) && port > 0 && port <= 65535 && browserPath?.startsWith('/devtools/browser/'))
      return { port, browserPath };
  } catch { /* No active port file. */ }
  return null;
}
async function debugEndpoint(profile) {
  const active = await activePort(profile);
  async function verify(port, expectedPath) {
    if (!port || port > 65535) return null;
    try {
      const version = await getJson(port, '/json/version');
      const url = new URL(version.webSocketDebuggerUrl);
      if (url.protocol !== 'ws:' || Number(url.port) !== port || !url.pathname.startsWith('/devtools/browser/') ||
          (expectedPath && url.pathname !== expectedPath)) return null;
      return { port, browserPath: url.pathname };
    } catch { return null; }
  }
  if (active) {
    const endpoint = await verify(active.port, active.browserPath);
    if (endpoint) return endpoint;
  }
  // Fixed ports are accepted only when associated with this profile's process.
  const processes = await chromeProcesses();
  const browser = processes?.find(p => p.parsed && sameProfile(p.parsed.profile, profile) && p.parsed.port > 0)?.parsed;
  return browser ? verify(browser.port) : null;
}
export async function hasDebugProfile(profile) { return !!(await debugEndpoint(profile)); }
export async function inspectProfileTargets(profile) {
  const endpoint = await debugEndpoint(profile);
  if (!endpoint) return { pages: [], recoveryPages: [], baiak: false };
  try {
    const targets = await getJson(endpoint.port, '/json/list');
    const baiak = targets.some(target => {
      try { return target.type === 'page' && new URL(target.url).hostname === 'play.baiakidle.com'; }
      catch { return false; }
    });
    const recoveryPages = targets.flatMap(page => {
      if (page.type !== 'page' || !page.webSocketDebuggerUrl) return [];
      try {
        const url = new URL(page.url);
        if (url.origin !== 'https://rubini.live' ||
            !(isGamePage(page.url) || url.pathname === '/' || /manutencao|maintenance/i.test(url.pathname))) return [];
        const ws = new URL(page.webSocketDebuggerUrl);
        if (ws.protocol !== 'ws:' || Number(ws.port) !== endpoint.port ||
          !['127.0.0.1', 'localhost', '[::1]'].includes(ws.hostname) || !ws.pathname.startsWith('/devtools/page/')) return [];
        ws.hostname = '127.0.0.1';
        return [{ socket: ws.href, url: page.url }];
      } catch { return []; }
    });
    const pages = recoveryPages.filter(page => isGamePage(page.url)).map(page => page.socket);
    return { pages, recoveryPages, baiak };
  } catch { return { pages: [], recoveryPages: [], baiak: false }; }
}
export async function findProfilePages(profile) { return (await inspectProfileTargets(profile)).pages; }
export async function findProfilePage(profile) { return (await findProfilePages(profile))[0] ?? null; }

// Commands are sent only to a validated, loopback DevTools page socket.
export function pageCommand(socketUrl, method, params = {}) {
  const url = new URL(socketUrl);
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/devtools/page/') ||
      !['Page.reload', 'Page.navigate'].includes(method)) throw new Error('Comando de recuperação inválido.');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl);
    let done = false;
    const timer = setTimeout(() => finish(new Error('DevTools indisponível.')), 5000);
    function finish(error, result) {
      if (done) return;
      done = true; clearTimeout(timer); socket.close();
      if (error) reject(error); else resolve(result);
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(event.data);
        if (message.id === 1) finish(message.error || message.result?.errorText
          ? new Error('Falha ao recarregar a página.') : null, message.result);
      } catch (error) { finish(error); }
    });
    socket.addEventListener('error', () => finish(new Error('DevTools indisponível.')));
    socket.addEventListener('close', () => finish(new Error('DevTools encerrado.')));
  });
}

async function launch(profile, debug) {
  await mkdir(profile, { recursive: true });
  const executable = await findChrome();
  const args = [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check'];
  if (debug) args.push('--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1');
  args.push('--restore-last-session', GAME_URL);
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
// Close only the manager's Chrome profile through the normal window-close flow.
async function closeChromeProfile(profile) {
  if (process.platform !== 'win32') throw new Error('Reabertura disponível apenas no Windows.');
  const script = `
$ErrorActionPreference = 'Stop'
$expected = [IO.Path]::GetFullPath($env:RUBINI_CLOSE_PROFILE).TrimEnd('\\')
$matches = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
  $line = $_.CommandLine
  if (!$line -or $line -match '(?:^|\\s)"?--type=') { return $false }
  $m = [regex]::Match($line, '(?:^|\\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\\s"]+))(?=\\s|$)')
  if (!$m.Success) { return $false }
  $dir = $m.Groups[1].Value + $m.Groups[2].Value + $m.Groups[3].Value
  [string]::Equals([IO.Path]::GetFullPath($dir).TrimEnd('\\'), $expected, [StringComparison]::OrdinalIgnoreCase)
})
if ($matches.Count -ne 1) { throw 'Perfil Chrome não identificado de forma única.' }
$process = Get-Process -Id $matches[0].ProcessId -ErrorAction Stop
if (!$process.CloseMainWindow()) { throw 'Chrome não aceitou o fechamento normal.' }
if (!$process.WaitForExit(20000)) { throw 'Chrome ainda está aberto. Feche a janela normalmente e tente novamente.' }
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 25000, env: { ...process.env, RUBINI_CLOSE_PROFILE: path.resolve(profile) }
    });
  } catch { throw new Error('Não foi possível fechar este perfil Chrome normalmente. Feche a janela e tente novamente.'); }
  snapshot = null;
}
async function waitForDebugEndpoint(profile) {
  const deadline = Date.now() + 15000;
  do {
    const endpoint = await debugEndpoint(profile);
    if (endpoint) return endpoint;
    await new Promise(resolve => setTimeout(resolve, 700));
  } while (Date.now() < deadline);
  return null;
}

// Chrome forwards launch arguments to an existing profile. A forwarded launch
// cannot enable DevTools, so verify the endpoint before reporting success.
export async function openProfile(profile, restart = false, dependencies = {}) {
  const endpointFor = dependencies.endpoint || debugEndpoint;
  const waitForEndpoint = dependencies.wait || waitForDebugEndpoint;
  const running = dependencies.running || isProfileRunning;
  const close = dependencies.close || closeChromeProfile;
  const start = dependencies.start || launch;
  const pagesFor = dependencies.pages || findProfilePages;
  const focus = dependencies.focus || bringPageToFront;
  const create = dependencies.create || createGameTarget;
  const existing = await endpointFor(profile);
  if (existing) {
    const [page] = await pagesFor(profile);
    if (page) {
      try { await focus(page); return { ok: true }; }
      catch { /* Open a fresh game tab in the verified browser. */ }
    }
    await create(existing);
    return { ok: true };
  }
  const isRunning = await running(profile);
  if (isRunning && !restart) return { requiresRestart: true };
  if (restart && isRunning !== false) await close(profile);
  await start(profile, true);
  const ready = await waitForEndpoint(profile);
  if (!ready) {
    if (!restart) return { requiresRestart: true };
    throw new Error('Chrome abriu sem monitoramento. Feche todas as janelas deste perfil e tente novamente.');
  }
  return { ok: true };
}

function createGameTarget(endpoint) {
  if (!Number.isInteger(endpoint?.port) || !endpoint.browserPath?.startsWith('/devtools/browser/'))
    throw new Error('DevTools indisponível.');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${endpoint.port}${endpoint.browserPath}`);
    let done = false;
    const timer = setTimeout(() => finish(new Error('DevTools indisponível.')), 5000);
    function finish(error) {
      if (done) return;
      done = true; clearTimeout(timer); socket.close();
      if (error) reject(error); else resolve();
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({
      id: 1, method: 'Target.createTarget', params: { url: GAME_URL }
    })));
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(event.data);
        if (message.id === 1) finish(message.error ? new Error('Não foi possível abrir o jogo no Chrome.') : null);
      } catch (error) { finish(error); }
    });
    socket.addEventListener('error', () => finish(new Error('DevTools indisponível.')));
    socket.addEventListener('close', () => finish(new Error('DevTools encerrado.')));
  });
}

function bringPageToFront(socketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl);
    const timer = setTimeout(() => finish(new Error('DevTools indisponível.')), 3000);
    let done = false;
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error); else resolve();
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Page.bringToFront' })));
    socket.addEventListener('message', event => {
      try { const message = JSON.parse(event.data); if (message.id === 1) finish(message.error ? new Error('Falha ao focar a aba.') : null); }
      catch (error) { finish(error); }
    });
    socket.addEventListener('error', () => finish(new Error('DevTools indisponível.')));
    socket.addEventListener('close', () => finish(new Error('DevTools encerrado.')));
  });
}
export async function openLoginProfile(profile, restart = false) {
  if (await hasDebugProfile(profile)) {
    if (!restart) return { requiresRestart: true };
    await closeChromeProfile(profile);
  }
  // A normal instance forwards the URL to the existing profile.
  await launch(profile, false);
  return { ok: true };
}

export function evaluatePage(socketUrl, expression, { awaitPromise = false, timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl);
    const timer = setTimeout(() => finish(new Error('Tempo limite do DevTools.')), timeout);
    let done = false;
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error); else resolve(result);
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise } })));
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(event.data);
        if (message.id !== 1) return;
        if (message.error || message.result?.exceptionDetails) finish(new Error('Falha ao ler a página.'));
        else finish(null, message.result?.result?.value);
      } catch (error) { finish(error); }
    });
    socket.addEventListener('error', () => finish(new Error('Conexão DevTools indisponível.')));
    socket.addEventListener('close', () => finish(new Error('Conexão DevTools encerrada.')));
  });
}

