import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccountStore, inventoryMode } from './accounts.js';
import { FuryMonitor } from './monitor.js';
import { HistoryStore } from './history.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let window;
let monitor;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(async () => {
    app.setAppUserModelId('live.rubini.manager');
    const directory = app.isPackaged ? path.join(app.getPath('userData'), 'data') : path.join(root, 'data');
    const store = await new AccountStore(directory).load();
    if (!store.accounts.length) await store.create('Conta 1');
    const history = new HistoryStore(path.join(directory, 'history'));
    monitor = new FuryMonitor(store, history);
    ipcMain.handle('manager:request', async (event, route, body) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Acesso negado.');
      if (route === 'accounts' && body === undefined)
        return store.accounts.map(({ bridgeToken, bestiaryProgress, bestiaryHistory, tierAttempts, tierLegacyRechecked, ...account }) => ({ ...account, ...monitor.state(account.id) }));
      if (route === 'discovery' && body === undefined) return monitor.discovery;
      if (route === 'history/live' && body === undefined) {
        const batches = await Promise.all(store.accounts.map(async account => {
          const entries = await history.recent(account.id, 120);
          return entries.map(entry => ({ ...entry, account: account.displayName, accountId: account.id }));
        }));
        return batches.flat().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 120).reverse();
      }
      if (route === 'discovery/scan' && body && typeof body === 'object') return monitor.discover();
      if (route === 'accounts' && body && typeof body === 'object') return store.create(body.displayName);
      const match = typeof route === 'string' && /^accounts\/([a-f0-9-]+)\/(open|login|update|remove|history|loot)$/.exec(route);
      if (!match || !body || typeof body !== 'object') throw new Error('Operação inválida.');
      const [, id, action] = match;
      if (action === 'loot') return monitor.searchLoot(id, body);
      if (action === 'history') { store.get(id); return history.list(id, body); }
      if (action === 'open') return monitor.open(id, body.restart === true);
      if (action === 'login') return monitor.login(id, body.restart === true);
      if (action === 'update') {
        const previous = inventoryMode(store.get(id));
        if (('inventoryMode' in body || 'bagsEnabled' in body) && monitor.bagBusy.has(id))
          throw new Error('Inventário em operação. Aguarde a conclusão para trocar o modo.');
        if (body.resetTierAttempts && monitor.bagBusy.has(id))
          throw new Error('Forja em operação. Aguarde antes de liberar novas tentativas.');
        if ((body.tierEnabled === true || 'tierSelections' in body) && monitor.bagBusy.has(id))
          throw new Error('Inventário em operação. Aguarde para alterar a seleção de tier.');
        await store.update(id, body);
        await monitor.logAction(id, 'settings', 'ok', { fields: Object.keys(body).filter(k =>
          ['furyEnabled', 'inventoryMode', 'bagThreshold', 'bestiaryEnabled', 'bestiarySamples', 'eventsEnabled', 'streamChestEnabled',
            'tierEnabled', 'tierSelections', 'recoveryEnabled', 'resetTierAttempts'].includes(k)) });
        if (previous !== inventoryMode(store.get(id))) monitor.resetBags(id);
        if (body.bestiaryEnabled === false && !monitor.bestiary.busy.has(id))
          await monitor.bestiary.tick(id, null, store.get(id), monitor.state(id));
      }
      if (action === 'remove') {
        if (monitor.busy.has(id) || monitor.bagBusy.has(id) || monitor.eventBusy.has(id) || monitor.chestBusy.has(id) || monitor.bestiary.busy.has(id) || monitor.busy.has(`open:${id}`)) throw new Error('Conta em operação. Tente novamente.');
        await store.update(id, { furyEnabled: false, bestiaryEnabled: false });
        await monitor.bestiary.tick(id, null, store.get(id), monitor.state(id));
        await store.remove(id);
        monitor.states.delete(id);
        monitor.eventPages.delete(id);
      }
      return { ok: true };
    });
    window = new BrowserWindow({ width: 1180, height: 820, minWidth: 600, minHeight: 450,
      icon: path.join(root, 'public/assets/rubini-icon.png'),
      title: 'Rubini Live Manager', backgroundColor: '#11131a',
      webPreferences: { preload: path.join(root, 'src/preload.cjs'), contextIsolation: true,
        nodeIntegration: false, sandbox: true } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    await window.loadFile(path.join(root, 'public/index.html'));
    monitor.start();
    if (process.argv.includes('--open-first') && store.accounts[0])
      await monitor.login(store.accounts[0].id).catch(console.error);
  }).catch((error) => { console.error(error); app.quit(); });
  app.on('before-quit', () => { monitor?.stop(); });
  app.on('window-all-closed', () => app.quit());
}
