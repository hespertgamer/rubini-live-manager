const { app, BrowserWindow, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const directory = path.resolve(__dirname, '../data/word-observation');
fs.mkdirSync(directory, { recursive: true });
const profile = path.join(directory, 'profile');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.disableHardwareAcceleration();
const log = message => fs.appendFileSync(path.join(directory, 'observer.log'), new Date().toISOString() + ' ' + message + '\n');
process.on('uncaughtException', error => log(error.stack || error.message));
process.on('unhandledRejection', error => log(String(error)));

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, paintWhenInitiallyHidden: true,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  window.webContents.setAudioMuted(true);
  window.loadURL('https://www.twitch.tv/rubini').catch(error => log('Twitch ' + error.message));
  let event = null, until = 0, capturing = false, lastProgress = Date.now(), lastTime = -1, ready = false, lastSample = 0;
  const ring = [];
  const save = (folder, frame) => fs.writeFileSync(path.join(folder, frame.time + '.png'), frame.png);
  const poll = async () => {
    try {
      const response = await net.fetch('https://rubini.live/api/ext/live');
      if (!response.ok) { log('API HTTP ' + response.status); return; }
      const live = await response.json();
      const id = live.palavra?.id;
      if (id != null && id !== event) {
        event = id;
        until = Date.now() + 70000;
        const folder = path.join(directory, 'event-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '_'));
        fs.mkdirSync(folder, { recursive: true });
        for (const frame of ring) save(folder, frame);
        log('Palavra ativa ' + id);
      }
    } catch (error) { log('Consulta ' + error.message); }
  };
  const capture = async () => {
    if (capturing) return;
    capturing = true;
    try {
      const video = await window.webContents.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v || v.paused || v.readyState < 2 || !v.videoWidth) return null;
        const r = v.getBoundingClientRect(), scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
        const width = Math.round(v.videoWidth * scale), height = Math.round(v.videoHeight * scale);
        return { x: Math.round(r.x + (r.width - width) / 2), y: Math.round(r.y + (r.height - height) / 2), width, height, time: v.currentTime };
      })()`);
      if (!video || video.width < 400 || video.height < 220 || video.time === lastTime) {
        if (Date.now() - lastProgress > 30000) { lastProgress = Date.now(); ready = false; window.webContents.reload(); }
        return;
      }
      lastTime = video.time; lastProgress = Date.now();
      if (!ready) { ready = true; log('Vídeo ativo ' + JSON.stringify(video)); }
      const image = await window.webContents.capturePage({ x: video.x, y: video.y, width: video.width, height: video.height });
      if (image.isEmpty()) return;
      const frame = { time: Date.now(), png: image.toPNG() };
      if (frame.time - lastSample > 15000) {
        lastSample = frame.time;
        fs.writeFileSync(path.join(directory, 'latest-video.png'), frame.png);
        fs.writeFileSync(path.join(directory, 'status.json'), JSON.stringify({ time: frame.time, video, event }));
      }
      ring.push(frame);
      while (ring.length > 24) ring.shift();
      if (event != null && frame.time < until) {
        const folder = path.join(directory, 'event-' + String(event).replace(/[^a-zA-Z0-9_-]/g, '_'));
        save(folder, frame);
      }
    } catch (error) { log('Captura ' + error.message); }
    finally { capturing = false; }
  };
  log('Observador iniciado');
  await poll();
  setInterval(poll, 3000);
  setInterval(capture, 800);
});
