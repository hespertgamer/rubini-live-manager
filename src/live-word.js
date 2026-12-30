import { createWorker, PSM } from 'tesseract.js';
import english from '@tesseract.js-data/eng';
import { PNG } from 'pngjs';
import { evaluatePage } from './chrome.js';
import { wordHeader } from './live-word-template.js';

export async function createReader() {
  const worker = await createWorker('eng', 1, { langPath: english.langPath, cacheMethod: 'none' });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 '
  });
  return worker;
}

const header = Buffer.from(wordHeader, 'base64');
// Sample contrasting edges in the title before comparing the entire header.
const anchors = [];
for (let y = 0; y < 8; y++) for (let x = 0; x < 34; x++) {
  const i = y * 36 + x;
  anchors.push({ x, y, value: header[i], contrast: Math.abs(header[i] - header[i + 2]) });
}
anchors.sort((a, b) => b.contrast - a.contrast);
anchors.length = 16;

// Locate the panel across the video in reference coordinates, then crop its text.
export function wordImage({ data, width, height }, bgra = false) {
  if (!width || !height) return null;
  const gray = new Uint8Array(684 * 385);
  for (let y = 0; y < 385; y++) {
    const row = Math.floor(y * height / 385) * width;
    for (let x = 0; x < 684; x++) {
      const i = (row + Math.floor(x * width / 684)) * 4;
      gray[y * 684 + x] = Math.round((data[i] + data[i + 1] + data[i + 2]) / 3);
    }
  }
  let best = null;
  for (const scale of [1, 0.85, 1.15]) {
    const maxX = Math.floor(684 - 142 * scale), maxY = Math.floor(385 - 47 * scale);
    const offset = (x, y) => Math.round(y * scale) * 684 + Math.round(x * scale);
    const samples = anchors.map(a => ({ index: offset(4 + a.x, 2 + a.y), value: a.value }));
    const positions = Array.from(header, (_, i) => offset(4 + i % 36, 2 + Math.floor(i / 36)));
    for (let top = 0; top <= maxY; top++) {
      for (let left = 0; left <= maxX; left++) {
        const base = top * 684 + left;
        let error = 0;
        for (const sample of samples) {
          error += Math.abs(gray[base + sample.index] - sample.value);
          if (error > 52 * samples.length) break;
        }
        if (error > 52 * samples.length) continue;
        error = 0;
        const limit = (best?.score ?? 28) * header.length;
        for (let i = 0; i < header.length && error < limit; i++)
          error += Math.abs(gray[base + positions[i]] - header[i]);
        if (error >= limit) continue;
        let dark = 0;
        for (let yy = 12; yy <= 32; yy += 5) for (let xx = 8; xx <= 132; xx += 8)
          if (gray[base + offset(xx, yy)] < 65) dark++;
        if (dark >= 55) best = { left, top, scale, score: error / header.length };
      }
    }
    if (best?.score === 0) break;
  }
  if (!best) return null;
  const { left, top, scale } = best;
  const crop = new PNG({ width: 520, height: 96 });
  let gold = 0, dark = 0;
  for (let y = 0; y < crop.height; y++) {
    const sourceY = (top + (11 + y / 4) * scale) * height / 385;
    const row = Math.floor(sourceY);
    const fy = sourceY - row;
    for (let x = 0; x < crop.width; x++) {
      const sourceX = (left + (5 + x / 4) * scale) * width / 684;
      const column = Math.floor(sourceX);
      const fx = sourceX - column;
      const offset = (row * width + column) * 4;
      const red = data[offset + (bgra ? 2 : 0)];
      const green = data[offset + 1], blue = data[offset + (bgra ? 0 : 2)];
      if (red > 145 && green > 65 && blue < 100 && red > green) gold++;
      if (red < 60 && green < 60 && blue < 60) dark++;
      // Interpolate the strokes to preserve the openings in letters at 4x.
      const channel = offset + (bgra ? 2 : 0);
      const below = channel + width * 4;
      const upper = red * (1 - fx) + data[channel + 4] * fx;
      const lower = data[below] * (1 - fx) + data[below + 4] * fx;
      const intensity = upper * (1 - fy) + lower * fy;
      const shade = 255 - Math.max(0, Math.min(255, (intensity - 35) * 1.6));
      const pixel = (y * crop.width + x) * 4;
      crop.data.fill(shade, pixel, pixel + 3);
      crop.data[pixel + 3] = 255;
    }
  }
  if (dark < 33000 || gold < 300) return null;
  return PNG.sync.write(crop, { deflateLevel: 1 });
}

export async function readWord(worker, image, onRead) {
  const { data } = await worker.recognize(image);
  const text = data.text.trim().replace(/\s+/g, ' ');
  onRead?.(text, data.confidence);
  return data.confidence >= 85 && /^[a-z0-9]+(?: [a-z0-9]+)?$/i.test(text) && text.length <= 29
    ? text : null;
}

export async function gameWord(nickname, expected, text, deadline) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname)) return null;
  const session = window.SITE?.estadoDaSessao?.();
  if (!session?.logado || session.nick?.toLowerCase() !== nickname.toLowerCase()) return null;
  const frame = [...document.querySelectorAll('iframe')].find(f =>
    f.src.startsWith(location.origin + '/jogo/jogo.html'));
  const win = frame?.contentWindow;
  const api = win?.SITE?.jogoNoServidor;
  const word = api?.live?.()?.palavra;
  const field = win?.document.querySelector('.dalive-palavra input.dalive-campo');
  if (word?.id == null || word.acertou || word.tentativas === 0 || !field || field.disabled ||
      field.value || field.getBoundingClientRect().width <= 0 || typeof api.mandaAPalavra !== 'function') return null;
  const id = String(word.id);
  const key = 'rubini-word:' + nickname.toLowerCase();
  if (localStorage.getItem(key) === id) return null;
  if (!text) return id;
  if (id !== expected || Date.now() >= deadline) return null;
  localStorage.setItem(key, id);
  const sent = Date.now();
  if (sent >= deadline) return null;
  const result = await api.mandaAPalavra(text);
  return { sent, ok: result?.ok === true, reason: result?.motivo, points: result?.ganhou };
}

export function wordExpression(...args) {
  return '(' + gameWord.toString() + ')(...'+ JSON.stringify(args) + ')';
}

export async function submitWord(page, nickname, id, text, started) {
  return evaluatePage(page, wordExpression(nickname, id, text, started + 1000),
    { awaitPromise: true, timeout: 32000 });
}

export class LiveWord {
  constructor(monitor, BrowserWindow) {
    this.monitor = monitor;
    this.BrowserWindow = BrowserWindow;
    this.pending = new Set();
    this.events = new Map();
    this.attempts = new Map();
    this.nextCheck = new Map();
  }

  start() {
    this.timer = setInterval(() => this.tick(), 65);
  }

  stop() {
    clearInterval(this.timer);
    this.close();
  }

  close() {
    const window = this.window;
    this.window = null;
    this.reader?.then(worker => worker.terminate()).catch(() => {});
    this.reader = null;
    this.events.clear();
    this.previous = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  async check(account) {
    const { id, gameNickname: nickname } = account;
    const page = this.monitor.eventPages.get(id);
    if (!page || !nickname || this.pending.has(id)) return;
    if (Date.now() < (this.nextCheck.get(id) || 0)) return;
    this.nextCheck.set(id, Date.now() + 180);
    this.pending.add(id);
    try {
      const event = await evaluatePage(page, wordExpression(nickname), { awaitPromise: true, timeout: 1800 });
      if (event && this.monitor.eventPages.get(id) === page && account.liveWordEnabled &&
          this.attempts.get(id) !== event) {
        if (this.events.get(id)?.event !== event) console.info('Palavra da live · rodada', event);
        this.events.set(id, { event, page, nickname, checked: Date.now() });
      } else this.events.delete(id);
    } catch (error) {
      if (this.events.has(id)) console.warn('Palavra da live · consulta', error.message);
      this.events.delete(id);
    } finally { this.pending.delete(id); }
  }

  async send(account, target, text, started) {
    const { id } = account;
    const { page, nickname, event } = target;
    if (!account.liveWordEnabled || this.monitor.eventPages.get(id) !== page ||
        this.monitor.removing.has(id) || this.attempts.get(id) === event) return;
    this.attempts.set(id, event);
    this.events.delete(id);
    const state = this.monitor.state(id);
    state.liveWord = 'Enviando ' + text;
    let result;
    try { result = await submitWord(page, nickname, event, text, started); }
    catch { state.liveWord = 'Envio incerto · ' + text; }
    const elapsed = result?.sent - started;
    if (result) state.liveWord = (result.ok ? 'Acertou' : 'Recusada') + ' · ' + text + ' · ' + elapsed + ' ms';
    else if (result === null) state.liveWord = 'Envio cancelado · campo ou prazo indisponível.';
    await this.monitor.logAction(id, 'live_word', result?.ok ? 'ok' : result?.reason || 'uncertain',
      { event, text, elapsed, points: result?.points });
  }

  async tick() {
    const accounts = this.monitor.store.accounts.filter(a => a.liveWordEnabled);
    if (!accounts.length) {
      if (this.window) this.close();
      return;
    }
    if (!this.window) {
      this.window = new this.BrowserWindow({
        width: 1280, height: 900, show: false, paintWhenInitiallyHidden: true,
        webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false,
          partition: 'live-word', autoplayPolicy: 'no-user-gesture-required' }
      });
      this.window.webContents.setAudioMuted(true);
      this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      this.window.loadURL('https://www.twitch.tv/rubini').catch(() => {});
      this.reader = createReader().then(worker => {
        console.info('Palavra da live · OCR pronto');
        return worker;
      });
      this.reader.catch(() => {});
      this.lastVideo = 0;
      this.lastProgress = Date.now();
      this.nextVideoCheck = 0;
      this.playing = false;
    }
    for (const account of accounts) void this.check(account);
    if (!this.events.size && Date.now() < this.nextVideoCheck) return;
    this.nextVideoCheck = Date.now() + 1000;
    if (this.busy) return;
    this.busy = true;
    try {
      const contents = this.window.webContents;
      const video = await contents.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v || v.paused || v.readyState < 2 || !v.videoWidth) return null;
        const r = v.getBoundingClientRect();
        const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
        const width = Math.round(v.videoWidth * scale), height = Math.round(v.videoHeight * scale);
        return { x: Math.round(r.x + (r.width - width) / 2), y: Math.round(r.y + (r.height - height) / 2),
          width, height, time: v.currentTime };
      })()`);
      if (this.window?.webContents !== contents || contents.isDestroyed()) return;
      if (!video || video.time === this.lastVideo || video.width < 400 || video.height < 220) {
        if (Date.now() - this.lastProgress > 30000) {
          this.playing = false;
          this.lastProgress = Date.now();
          contents.reload();
        }
        return;
      }
      this.lastProgress = Date.now();
      if (!this.playing && this.lastVideo > 0) {
        this.playing = true;
        console.info('Palavra da live · vídeo ativo', video.width, video.height);
      }
      this.lastVideo = video.time;
      const active = accounts.filter(a => Date.now() - this.events.get(a.id)?.checked < 600);
      if (!active.length) {
        this.previous = null;
        for (const account of accounts) {
          const state = this.monitor.state(account.id);
          if (!this.attempts.has(account.id)) state.liveWord = this.monitor.eventPages.has(account.id)
            ? 'Live conectada · aguardando palavra.' : 'Aguardando conexão com o jogo.';
        }
        return;
      }
      const started = Date.now();
      const { x, y, width, height } = video;
      const frame = await contents.capturePage({ x, y, width, height });
      if (this.window?.webContents !== contents) return;
      const image = wordImage({ ...frame.getSize(), data: frame.toBitmap() }, true);
      const text = image && await readWord(await this.reader, image, (value, confidence) => {
        if (Date.now() - (this.lastReadLog || 0) > 1000 || value !== this.lastRead) {
          console.info('Palavra da live · leitura', value, confidence, Date.now() - started, 'ms');
          this.lastReadLog = Date.now();
          this.lastRead = value;
        }
      });
      if (!image && Date.now() - (this.lastReadLog || 0) > 5000) {
        console.info('Palavra da live · aguardando moldura', video.time);
        this.lastReadLog = Date.now();
      }
      if (this.window?.webContents !== contents) return;
      const previous = this.previous;
      this.previous = text ? { text, started } : null;
      if (!text || previous?.text !== text || Date.now() - previous.started >= 1000) return;
      for (const account of active) {
        const target = this.events.get(account.id);
        if (target && Date.now() - target.checked < 600) void this.send(account, target, text, previous.started);
      }
    } catch (error) {
      if (this.lastError !== error.message) console.error('Palavra da live', error.message);
      this.lastError = error.message;
      for (const account of accounts) this.monitor.state(account.id).liveWord = 'Leitura · ' + error.message;
    } finally { this.busy = false; }
  }
}
