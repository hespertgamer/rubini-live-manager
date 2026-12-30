import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
export const GAME_URL = 'https://rubini.live/jogos/?jogar=1';
export function isGamePage(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'https://rubini.live' && /^\/jogos\/?$/.test(parsed.pathname);
  } catch { return false; }
}

const testExecutable = process.resourcesPath && import.meta.url.includes('/app.asar/')
  ? path.join(process.resourcesPath, 'chrome-win64', 'chrome.exe')
  : fileURLToPath(new URL('../dist/chrome-win64/chrome.exe', import.meta.url));
const browsers = {
  chrome: { name: 'Chrome', folder: 'Google/Chrome', exe: 'chrome.exe', env: 'CHROME_PATH' },
  'chrome-test': { name: 'Chrome Test', exe: 'chrome.exe', executable: testExecutable },
  edge: { name: 'Edge', folder: 'Microsoft/Edge', exe: 'msedge.exe', env: 'EDGE_PATH' }
};
export const browserIds = Object.keys(browsers);
export function browserName(browser = 'chrome') { return browserConfig(browser).name; }
function browserConfig(browser) {
  if (!Object.hasOwn(browsers, browser)) throw new Error('Navegador inválido.');
  return browsers[browser];
}
export async function findBrowser(browser = 'chrome') {
  const { name, folder, exe, env, executable } = browserConfig(browser);
  if (executable) {
    try { await access(executable); } catch { throw new Error('Chrome Test indisponível. Reinstale o Manager.'); }
    return executable;
  }
  const roots = [process.env.PROGRAMFILES || 'C:\\Program Files',
    process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', process.env.LOCALAPPDATA];
  const candidates = [process.env[env], ...roots.filter(Boolean).map(root => path.join(root, folder, 'Application', exe))];
  for (const candidate of candidates.filter(Boolean)) {
    try { await access(candidate); return candidate; } catch { /* next installation */ }
  }
  throw new Error(`${name} não encontrado. Configure ${env} com o caminho de ${exe}.`);
}
export const findChrome = () => findBrowser('chrome');

async function getJson(port, route) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error('DevTools indisponível.');
  return response.json();
}

// Read only the top-level browser processes. Command lines are never logged.
export function parseChromeProcess(commandLine) {
  if (typeof commandLine !== 'string' || /(?:^|\s)"?--type=/.test(commandLine)) return null;
  const profile = /(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir(?:=|\s+)(?:"([^"]+)"|([^\s"]+)))(?=\s|$)/i.exec(commandLine);
  const port = /(?:^|\s)"?--remote-debugging-port(?:=|\s+)"?(\d+)"?(?=\s|$)/i.exec(commandLine);
  if (!profile) return null;
  return { profile: profile[1] || profile[2] || profile[3], port: port ? Number(port[1]) : null };
}
const snapshots = new Map();
async function browserProcesses(browser) {
  if (process.platform !== 'win32') return [];
  const { exe } = browserConfig(browser);
  const processes = await processSnapshot(exe);
  return processes?.filter(p => p.isTest === (browser === 'chrome-test')) ?? null;
}
function processSnapshot(exe) {
  const cached = snapshots.get(exe);
  if (cached && Date.now() - cached.at <= 5000) return cached.result;
  const result = execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -Filter "Name = '${exe}'" -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ExecutablePath; $_.CommandLine }`],
      { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 })
      .then(({ stdout }) => {
        const lines = stdout.split(/\r?\n/);
        const processes = [];
        for (let i = 0; i + 1 < lines.length; i += 2) {
          const isTest = lines[i].toLowerCase() === testExecutable.toLowerCase();
          processes.push({ isTest, parsed: parseChromeProcess(lines[i + 1]) });
        }
        return processes;
      })
      .catch(() => null);
  snapshots.set(exe, { at: Date.now(), result });
  return result;
}
function sameProfile(a, b) { return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); }
export async function isProfileRunning(profile, browser = 'chrome') {
  const processes = await browserProcesses(browser);
  return processes ? processes.some(p => p.parsed && sameProfile(p.parsed.profile, profile)) : null;
}

export function profileKey(profile) { return path.resolve(profile).toLowerCase(); }

export async function discoverBrowserProfiles(browser, { processes = browserProcesses, readPort = activePort } = {}) {
  const entries = await processes(browser);
  if (!entries) return { profiles: [], unavailable: true };
  const profiles = new Map();
  for (const { parsed } of entries) {
    if (!parsed || (parsed.port == null && !await readPort(parsed.profile))) continue;
    profiles.set(profileKey(parsed.profile), parsed.profile);
  }
  return { profiles: [...profiles.values()], unavailable: false };
}
export const discoverChromeProfiles = dependencies => discoverBrowserProfiles('chrome', dependencies);

async function activePort(profile) {
  try {
    const [portText, browserPath] = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    const port = Number(portText);
    if (Number.isInteger(port) && port > 0 && port <= 65535 && browserPath?.startsWith('/devtools/browser/'))
      return { port, browserPath };
  } catch { /* No active port file. */ }
  return null;
}
async function debugEndpoint(profile, browser = 'chrome') {
  const active = await activePort(profile);
  async function verify(port, expectedPath) {
    if (!port || port > 65535) return null;
    try {
      const version = await getJson(port, '/json/version');
      const expected = browser === 'edge' ? /^(?:Edg|Microsoft Edge)\// : /^Chrome\//;
      if (!expected.test(version.Browser)) return null;
      const url = new URL(version.webSocketDebuggerUrl);
      if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
          Number(url.port) !== port || !url.pathname.startsWith('/devtools/browser/') ||
          (expectedPath && url.pathname !== expectedPath)) return null;
      return { port, browserPath: url.pathname };
    } catch { return null; }
  }
  if (active) {
    const endpoint = await verify(active.port, active.browserPath);
    if (endpoint) return endpoint;
  }
  // Fixed ports are accepted only when associated with this profile's process.
  const processes = await browserProcesses(browser);
  const match = processes?.find(p => p.parsed && sameProfile(p.parsed.profile, profile) && p.parsed.port > 0)?.parsed;
  return match ? verify(match.port) : null;
}
export async function inspectProfileTargets(profile, browser = 'chrome') {
  const endpoint = await debugEndpoint(profile, browser);
  if (!endpoint) return { pages: [], recoveryPages: [], connected: false };
  try {
    const targets = await getJson(endpoint.port, '/json/list');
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
    return { pages, recoveryPages, connected: true };
  } catch { return { pages: [], recoveryPages: [], connected: true }; }
}
export async function findProfilePages(profile, browser) { return (await inspectProfileTargets(profile, browser)).pages; }
export async function findProfilePage(profile, browser) { return (await findProfilePages(profile, browser))[0] ?? null; }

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

async function launch(profile, debug, browser) {
  await mkdir(profile, { recursive: true });
  const executable = await findBrowser(browser);
  const args = [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding'];
  if (debug) args.push('--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1');
  args.push('--restore-last-session', GAME_URL);
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { snapshots.delete(path.basename(executable)); child.unref(); resolve(); });
  });
}
// Close only the selected managed profile through the normal window-close flow.
async function closeBrowserProfile(profile, browser) {
  if (process.platform !== 'win32') throw new Error('Reabertura disponível apenas no Windows.');
  const { exe, name } = browserConfig(browser);
  const script = `
$ErrorActionPreference = 'Stop'
$expected = [IO.Path]::GetFullPath($env:RUBINI_CLOSE_PROFILE).TrimEnd('\\')
$matches = @(Get-CimInstance Win32_Process -Filter "Name = '${exe}'" | Where-Object {
  if (($_.ExecutablePath -eq $env:RUBINI_TEST_EXE) -ne ${browser === 'chrome-test' ? '$true' : '$false'}) { return $false }
  $line = $_.CommandLine
  if (!$line -or $line -match '(?:^|\\s)"?--type=') { return $false }
  $m = [regex]::Match($line, '(?:^|\\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir(?:=|\\s+)(?:"([^"]+)"|([^\\s"]+)))(?=\\s|$)')
  if (!$m.Success) { return $false }
  $dir = $m.Groups[1].Value + $m.Groups[2].Value + $m.Groups[3].Value
  [string]::Equals([IO.Path]::GetFullPath($dir).TrimEnd('\\'), $expected, [StringComparison]::OrdinalIgnoreCase)
})
if ($matches.Count -ne 1) { throw 'Perfil não identificado de forma única.' }
$process = Get-Process -Id $matches[0].ProcessId -ErrorAction Stop
if (!$process.CloseMainWindow()) { throw 'Fechamento recusado.' }
if (!$process.WaitForExit(20000)) { throw 'O perfil ainda está aberto.' }
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 25000, env: { ...process.env, RUBINI_CLOSE_PROFILE: path.resolve(profile),
        RUBINI_TEST_EXE: testExecutable }
    });
  } catch { throw new Error(`Não foi possível fechar este perfil do ${name}. Feche a janela e tente novamente.`); }
  snapshots.delete(exe);
}
async function waitForDebugEndpoint(profile, browser) {
  const deadline = Date.now() + 15000;
  do {
    const endpoint = await debugEndpoint(profile, browser);
    if (endpoint) return endpoint;
    await new Promise(resolve => setTimeout(resolve, 700));
  } while (Date.now() < deadline);
  return null;
}

export async function openLoginProfile(profile, restart = false, dependencies = {}) {
  const browser = dependencies.browser || 'chrome';
  const endpointFor = dependencies.endpoint || debugEndpoint;
  const running = dependencies.running || isProfileRunning;
  const close = dependencies.close || closeBrowserProfile;
  const start = dependencies.start || launch;
  if (await endpointFor(profile, browser)) {
    if (!restart) return { requiresRestart: true };
    await close(profile, browser);
  } else if (await running(profile, browser) === null) {
    throw new Error('Não foi possível verificar o perfil. Feche as janelas dessa conta e tente novamente.');
  }
  await start(profile, false, browser);
  return { ok: true };
}

// Browsers forward launch arguments to an existing profile. A forwarded launch
// cannot enable DevTools, so verify the endpoint before reporting success.
export async function openProfile(profile, restart = false, dependencies = {}) {
  const browser = dependencies.browser || 'chrome';
  const endpointFor = dependencies.endpoint || debugEndpoint;
  const waitForEndpoint = dependencies.wait || waitForDebugEndpoint;
  const running = dependencies.running || isProfileRunning;
  const close = dependencies.close || closeBrowserProfile;
  const start = dependencies.start || launch;
  const pagesFor = dependencies.pages || findProfilePages;
  const focus = dependencies.focus || bringPageToFront;
  const create = dependencies.create || createGameTarget;
  const existing = await endpointFor(profile, browser);
  if (existing) {
    const [page] = await pagesFor(profile, browser);
    if (page) {
      try { await focus(page); return { ok: true }; }
      catch { /* Open a fresh game tab in the verified browser. */ }
    }
    await create(existing);
    return { ok: true };
  }
  const isRunning = await running(profile, browser);
  if (isRunning && !restart) return { requiresRestart: true };
  if (restart && isRunning !== false) await close(profile, browser);
  await start(profile, true, browser);
  const ready = await waitForEndpoint(profile, browser);
  if (!ready) {
    if (!restart) return { requiresRestart: true };
    throw new Error(`${browserConfig(browser).name} abriu sem monitoramento. Feche todas as janelas deste perfil e tente novamente.`);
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

