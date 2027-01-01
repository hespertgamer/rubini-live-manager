import { app, BrowserWindow, ipcMain, screen } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { offlineBoard, legacyLayout } from './legacy.js';
import { legacyPreset } from './legacy-presets.js';
import { AccountStore, accountView, inventoryMode, huntMode } from './accounts.js';
import { FuryMonitor } from './monitor.js';
import { HistoryStore } from './history.js';
import { TierHistoryStore } from './tier-history.js';
import { registerUpdater } from './updater.js';
import { LiveWord } from './live-word.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let window;
let monitor;
let liveWord;
const simulations = new Set();
async function simulateBoard(id, board, options) {
  if (simulations.has(id)) throw new Error('Já existe uma simulação em andamento.');
  simulations.add(id);
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./legacy-worker.js', import.meta.url), { workerData: { board, options } });
      worker.once('message', result => result.error ? reject(new Error(result.error)) : resolve(result));
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('A simulação foi interrompida.')));
    });
  } finally {
    simulations.delete(id);
  }
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    app.setAppUserModelId('live.rubini.manager');
    const directory = app.isPackaged ? path.join(app.getPath('userData'), 'data') : path.join(root, 'data');
    const store = await new AccountStore(directory).load();
    const history = new HistoryStore(path.join(directory, 'history'), () => {
      if (window && !window.isDestroyed()) window.webContents.send('history:changed');
    });
    const tierHistory = new TierHistoryStore(path.join(directory, 'tier-history'), () => {
      if (window && !window.isDestroyed()) window.webContents.send('history:changed');
    });
    monitor = new FuryMonitor(store, history, tierHistory);
    liveWord = new LiveWord(monitor, BrowserWindow);
    ipcMain.handle('manager:request', async (event, route, body) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Acesso negado.');
      if (route === 'accounts' && body === undefined)
        return store.accounts.map(account => accountView(account, monitor.state(account.id)));
      if (route === 'discovery' && body === undefined) return monitor.discovery;
      if (route === 'history/live' && body === undefined) return history.live(store.accounts);
      if (route === 'discovery/scan' && body && typeof body === 'object') return monitor.discover();
      if (route === 'accounts' && body && typeof body === 'object') return store.create(body.displayName);
      const match = typeof route === 'string' && /^accounts\/([a-f0-9-]+)\/(open|login|update|remove|history|tier-history|loot|legacy|skills|forge)$/.exec(route);
      if (!match || !body || typeof body !== 'object') throw new Error('Operação inválida.');
      const [, id, action] = match;
      if (action === 'tier-history') { store.get(id); return tierHistory.list(id); }
      if (action === 'loot') return monitor.searchLoot(id, body);
      if (action === 'forge') return monitor.compareForge(id, body);
      if (action === 'skills') return monitor.skills(id, body);
      if (action === 'legacy') {
        store.get(id);
        if (body.action === 'quote') return monitor.quoteLegacy(id, body.simulation);
        if (body.action === 'apply') return monitor.applyLegacy(id, body.quote, body.method, body.montage, body.confirmedCost);
        const board = monitor.state(id).identity?.legacy || offlineBoard;
        if (body.action === 'presetDefaults') return legacyPreset(body.preset);
        if (body.action === 'presetSave') return store.saveLegacyPreset(id, body.preset, body.groups, board);
        if (body.action === 'layoutSave') return store.saveLegacyLayout(id, body.preset, body.ids, board);
        if (body.action === 'priorities') {
          await store.saveLegacyPriorities(id, body.priorities, board);
          return { ok: true };
        }
        if (!body.priorities && !body.preset) return board;
        const keep = !body.preset && board.points != null && body.keep === true;
        const layout = body.preset && store.get(id).legacyLayouts?.[body.preset];
        const groups = body.preset ? store.get(id).legacyPresets?.[body.preset] ?? legacyPreset(body.preset) : undefined;
        const result = layout && !body.automatic ? legacyLayout(board, layout) : await simulateBoard(id, board, {
          preset: body.preset, groups,
          fill: body.fill === true, priorities: body.priorities, points: board.points ?? body.points,
          keep
        });
        if (layout && body.automatic) await store.saveLegacyLayout(id, body.preset, null, board);
        if (groups) {
          result.priorities = groups;
          result.requested = groups.flat();
        }
        if (board.points != null) result.simulation = monitor.rememberLegacy(id, board, result.order, keep);
        return result;
      }
      if (action === 'history') { store.get(id); return history.list(id, body); }
      if (action === 'open' || action === 'login') return monitor.open(id, body.restart === true, action === 'login');
      if (action === 'update') {
        if ('browser' in body) {
          await monitor.changeBrowser(id, body.browser);
          return { ok: true };
        }
        const previous = inventoryMode(store.get(id));
        const changingHunt = 'huntMode' in body || 'bestiaryEnabled' in body || 'upgrade' in body ||
          'farmImprovement' in body || 'clearPhase' in body;
        const changingUpgrade = changingHunt && (huntMode(store.get(id)) === 'upgrade' || body.huntMode === 'upgrade' ||
          store.get(id).farmImprovement || 'farmImprovement' in body || 'clearPhase' in body);
        const stoppingFarm = body.huntMode === 'off' && ['gold', 'exp', 'bag'].includes(huntMode(store.get(id)));
        if (changingUpgrade || stoppingFarm) {
          if (monitor.savingHunt.has(id)) throw new Error('Aguarde o salvamento da hunt.');
          monitor.savingHunt.add(id);
        }
        try {
          if (changingUpgrade || stoppingFarm) {
            while (monitor.busy.has(id) || monitor.bagBusy.has(id) || monitor.hunt.busy.has(id))
              await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (changingHunt && monitor.hunt.busy.has(id))
            throw new Error('Hunt em andamento. Tente novamente em instantes.');
          if (('inventoryMode' in body || 'bagsEnabled' in body) && monitor.bagBusy.has(id))
            throw new Error('Inventário em operação. Aguarde a conclusão para trocar o modo.');
          if (body.resetTierAttempts && monitor.bagBusy.has(id))
            throw new Error('Forja em operação. Aguarde antes de liberar novas tentativas.');
          if ((body.tierEnabled === true || 'tierSelections' in body) && monitor.bagBusy.has(id))
            throw new Error('Inventário em operação. Aguarde para alterar a seleção de tier.');
          await store.update(id, body);
          if (changingUpgrade || stoppingFarm || ['owlEnabled', 'cloverEnabled', 'millEnabled', 'raidEnabled', 'furyEnabled', 'furyMode', 'tierEnabled', 'tierSelections', 'resetTierAttempts', 'inventoryRules', 'bagPowerLimit'].some(key => key in body))
            await monitor.syncGame(id, body.resetTierAttempts === true);
          await monitor.logAction(id, 'settings', 'ok', { fields: Object.keys(body).filter(k =>
            ['furyEnabled', 'owlEnabled', 'cloverEnabled', 'millEnabled', 'furyMode', 'inventoryMode', 'inventoryRules', 'bagThreshold', 'bagFillPercent', 'bagPowerLimit', 'huntMode', 'upgrade', 'bestiaryEnabled', 'eventsEnabled', 'streamChestEnabled', 'waitingChestEnabled',
              'farmImprovement', 'clearPhase', 'raidEnabled', 'liveWordEnabled', 'tierEnabled', 'tierSelections', 'recoveryEnabled', 'resetTierAttempts'].includes(k)),
            values: Object.fromEntries(['huntMode', 'farmImprovement', 'clearPhase'].filter(k => k in body)
              .map(k => [k, body[k]])) });
          if (previous !== inventoryMode(store.get(id))) monitor.resetBags(id);
          if (changingHunt) {
            const state = monitor.state(id);
            await monitor.hunt.tick(id, null, store.get(id), state);
          }
        } finally {
          if (changingUpgrade || stoppingFarm) monitor.savingHunt.delete(id);
        }
        if (changingHunt) void monitor.tick(id);
      }
      if (action === 'remove') {
        return monitor.removeAccount(id);
      }
      return { ok: true };
    });
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    window = new BrowserWindow({ width: Math.min(1400, width), height: Math.min(900, height), minWidth: 600, minHeight: 450,
      show: false, autoHideMenuBar: true,
      icon: path.join(root, 'public/assets/rubini-icon.png'),
      title: 'Rubini Live Manager', backgroundColor: '#11131a',
      webPreferences: { preload: path.join(root, 'src/preload.cjs'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required' } });
    window.once('closed', () => {
      window = null;
      // The hidden Twitch window belongs to the manager and must not keep it alive.
      liveWord.stop();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    registerUpdater(window);
    await window.loadFile(path.join(root, 'public/index.html'));
    window.show();
    monitor.start();
    liveWord.start();
    if (process.argv.includes('--open-first') && store.accounts[0])
      await monitor.open(store.accounts[0].id).catch(console.error);
  }).catch((error) => { console.error(error); app.quit(); });
  app.on('before-quit', () => { liveWord?.stop(); monitor?.stop(); });
  app.on('window-all-closed', () => app.quit());
}
