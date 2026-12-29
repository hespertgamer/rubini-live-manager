const { app, BrowserWindow, net } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

app.disableHardwareAcceleration();
const directory = path.resolve(__dirname, '../data/live-observation');
const profile = path.join(directory, 'browser-profile');
require('node:fs').mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
if (!app.requestSingleInstanceLock()) app.quit();
const log = message => fs.appendFile(path.join(directory, 'observer.log'),
  new Date().toISOString() + ' ' + String(message) + '\n').catch(() => {});
process.stdout?.on('error', () => {});
process.stderr?.on('error', () => {});
process.on('uncaughtException', error => { if (error.code !== 'EPIPE') void log(error.stack || error.message); });
process.on('unhandledRejection', error => { void log(error?.stack || error); });
let window;
app.whenReady().then(async () => {
  await fs.mkdir(directory, { recursive: true });
  window = new BrowserWindow({
    width: 1280, height: 900, show: true,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
  });
  window.webContents.setAudioMuted(true);
  window.loadURL('https://www.twitch.tv/rubini').catch(error => log(error.message));
  let busy = false;
  let eventId = null;
  let recordingUntil = 0;
  const frames = [];
  const poll = async () => {
    try {
      const response = await net.fetch('https://rubini.live/api/ext/live');
      if (!response.ok) return;
      const live = await response.json();
      const id = live.palavra?.id;
      if (id && id !== eventId) {
        eventId = id;
        recordingUntil = Date.now() + 70000;
        const folder = path.join(directory, 'event-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '_'));
        await fs.mkdir(folder, { recursive: true });
        for (const frame of frames) await fs.writeFile(path.join(folder, frame.time + '.png'), frame.png);
        await fs.writeFile(path.join(directory, 'event.json'), JSON.stringify({ id, folder, detected: Date.now() }));
        await log('Palavra ativa: ' + id);
      }
    } catch (error) { await log('Consulta: ' + error.message); }
  };
  const capture = async () => {
    if (busy || !window || window.isDestroyed()) return;
    busy = true;
    try {
      const image = await window.webContents.capturePage();
      if (!image.isEmpty()) {
        const time = Date.now(), png = image.toPNG();
        frames.push({ time, png });
        while (frames.length > 20) frames.shift();
        if (time < recordingUntil && eventId) {
          const folder = path.join(directory, 'event-' + String(eventId).replace(/[^a-zA-Z0-9_-]/g, '_'));
          await fs.writeFile(path.join(folder, time + '.png'), png);
        }
        await fs.writeFile(path.join(directory, 'latest.png'), png);
      }
    } catch (error) { await log('Captura: ' + error.message); }
    finally { busy = false; }
  };
  await poll();
  setInterval(poll, 5000);
  setInterval(capture, 2000);
});
app.on('window-all-closed', () => app.quit());
