import { createWorker, PSM } from 'tesseract.js';
import english from '@tesseract.js-data/eng';
import { PNG } from 'pngjs';
import { Worker } from 'node:worker_threads';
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
// Locate the panel across the video in reference coordinates, then crop its text.
export function wordImage({ data, width, height }, bgra = false, diagnose, preferred = null) {
  if (!width || !height) return null;
  let best = null, headerMatches = 0, strongestDark = 0;
  // Work in the reference image directly so each candidate can start at any
  // pixel. Resampling the whole image per scale loses the panel's pixel phase.
  const columns = 684, rows = 385;
  const gray = new Uint8Array(columns * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const i = (Math.floor((y + 0.5) * height / rows) * width + Math.floor((x + 0.5) * width / columns)) * 4;
    gray[y * columns + x] = Math.round((data[i] + data[i + 1] + data[i + 2]) / 3);
  }
  const scales = new Set([preferred?.scale ?? 1, 1, 0.9, 1.1, 0.8, 1.25, 0.7, 1.4, 0.6, 1.5, 1.75, 2]);
  for (const scale of scales) {
    if (best?.score === 0) break;
    const dx = x => Math.floor((x + 0.5) * scale);
    const dy = y => Math.floor((y + 0.5) * scale);
    // Project the template onto the video pixels, including at fractional scales.
    const projected = [];
    for (let y = Math.ceil(2 * scale); y < Math.ceil(10 * scale); y++)
      for (let x = Math.ceil(4 * scale); x < Math.ceil(40 * scale); x++) {
        const value = header[(Math.floor(y / scale) - 2) * 36 + Math.floor(x / scale) - 4];
        projected.push({ index: y * columns + x, value });
      }
    const samples = projected.slice().sort((a, b) => Math.abs(b.value - 75) - Math.abs(a.value - 75)).slice(0, 16);
    const minX = -Math.ceil(4 * scale), minY = -Math.ceil(2 * scale);
    const maxX = columns - Math.ceil(40 * scale), maxY = rows - Math.ceil(30 * scale);
    search: for (let top = minY; top <= maxY; top++) {
      for (let left = minX; left <= maxX; left++) {
        const base = top * columns + left;
        let error = 0;
        for (const sample of samples) {
          error += Math.abs(gray[base + sample.index] - sample.value);
          if (error > 52 * samples.length) break;
        }
        if (error > 52 * samples.length) continue;
        error = 0;
        const limit = (best?.score ?? 34) * projected.length;
        for (let i = 0; i < projected.length && error < limit; i++)
          error += Math.abs(gray[base + projected[i].index] - projected[i].value);
        if (error >= limit) continue;
        headerMatches++;
        let dark = 0;
        for (let yy = 12; yy <= 32; yy += 5) for (let xx = 8; xx <= 132; xx += 8) {
          const x = left + dx(xx), y = top + dy(yy);
          if (x >= 0 && x < columns && y >= 0 && y < rows && gray[y * columns + x] < 65) dark++;
        }
        strongestDark = Math.max(strongestDark, dark);
        if (dark < 48) continue;
        let letters = 0;
        for (let yy = 17; yy <= 28; yy += 2) for (let xx = 18; xx <= 124; xx += 2) {
          const x = left + dx(xx), y = top + dy(yy);
          if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
          const pixel = (Math.floor((y + 0.5) * height / rows) * width + Math.floor((x + 0.5) * width / columns)) * 4;
          const red = data[pixel + (bgra ? 2 : 0)], blue = data[pixel + (bgra ? 0 : 2)];
          if (red > 145 && data[pixel + 1] > 65 && blue < 100 && red > data[pixel + 1]) letters++;
        }
        if (letters >= 4) {
          best = { left, top, scale, score: error / projected.length };
          if (best.score === 0) break search;
        }
      }
    }
    if (best?.score <= 5) break;
    if (preferred && best?.scale === preferred.scale && best.score < 8 &&
        Math.abs(best.left - preferred.left) < 2 && Math.abs(best.top - preferred.top) < 2) break;
  }
  if (!best) {
    diagnose?.({ stage: 'cabeçalho', headerMatches, strongestDark });
    return null;
  }
  const { left, top, scale } = best;
  const crop = new PNG({ width: 520, height: 96 });
  let gold = 0, dark = 0;
  const goldRows = new Uint16Array(crop.height);
  for (let y = 0; y < crop.height; y++) {
    const sourceY = (top + (11 + y / 4) * scale) * height / 385;
    const row = Math.floor(sourceY);
    const fy = sourceY - row;
    for (let x = 0; x < crop.width; x++) {
      const sourceX = (left + (5 + x / 4) * scale) * width / 684;
      const column = Math.floor(sourceX);
      const fx = sourceX - column;
      if (column < 0 || column + 1 >= width || row < 0 || row + 1 >= height) {
        const pixel = (y * crop.width + x) * 4;
        crop.data.fill(255, pixel, pixel + 4);
        continue;
      }
      const offset = (row * width + column) * 4;
      const red = data[offset + (bgra ? 2 : 0)];
      const green = data[offset + 1], blue = data[offset + (bgra ? 0 : 2)];
      if (red > 145 && green > 65 && blue < 100 && red > green) {
        gold++;
        goldRows[y]++;
      }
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
  if (dark < 30000 || gold < 300) {
    diagnose?.({ stage: 'cores', dark, gold, score: best.score });
    return null;
  }
  // Exclude adjacent text when the video scales the panel between template sizes.
  const first = goldRows.findIndex(count => count >= 4);
  let last = first;
  for (let y = first + 1; y < crop.height && y - last <= 5; y++) {
    if (goldRows[y] >= 4) last = y;
  }
  if (first < 0 || last - first < 16) {
    diagnose?.({ stage: 'texto', gold, first, last });
    return null;
  }
  for (let y = 0; y < crop.height; y++) {
    if (y < first - 4 || y > last + 4) crop.data.fill(255, y * crop.width * 4, (y + 1) * crop.width * 4);
  }
  diagnose?.({ stage: 'painel', scale, left, top, score: best.score });
  return PNG.sync.write(crop, { deflateLevel: 1 });
}

export async function readWord(worker, image, onRead) {
  const { data } = await worker.recognize(image);
  const text = data.text.trim().replace(/\s+/g, ' ');
  onRead?.(text, data.confidence);
  return data.confidence >= 85 && /^[a-z0-9]+(?: [a-z0-9]+)?$/i.test(text) && text.length <= 29
    ? text : null;
}

export function wordReadIssue(text, confidence, diagnostic) {
  if (!diagnostic || diagnostic.stage !== 'painel') {
    return ({ 'cabeçalho': 'Painel da palavra não localizado.', cores: 'Cores do painel não reconhecidas.',
      texto: 'Área do texto não localizada.' })[diagnostic?.stage] || 'Imagem do painel indisponível.';
  }
  if (!Number.isFinite(confidence)) return 'OCR não informou confiança.';
  if (confidence < 85) return 'Confiança do OCR abaixo de 85%.';
  if (!text || !/^[a-z0-9]+(?: [a-z0-9]+)?$/i.test(text) || text.length > 29)
    return 'Formato da palavra não reconhecido.';
  return null;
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
  const sent = Date.now();
  if (sent >= deadline) return null;
  localStorage.setItem(key, id);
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

// Read the decoded video directly when its origin permits canvas access.
export function videoFrameExpression() {
  return `(() => {
    const video = document.querySelector('video');
    if (!video || video.readyState < 2 || !video.videoWidth) return { error: 'video indisponível' };
    try {
      const canvas = window.__rubiniWordCanvas ??= document.createElement('canvas');
      if (canvas.width !== 1368 || canvas.height !== 770) {
        canvas.width = 1368;
        canvas.height = 770;
      }
      const context = canvas.getContext('2d');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      return { data: canvas.toDataURL('image/jpeg', 0.97) };
    } catch (error) { return { error: error.name }; }
  })()`;
}

export async function captureWordFrame(contents, video, decode) {
  try {
    const direct = await contents.executeJavaScript(videoFrameExpression());
    if (direct?.data?.startsWith('data:image/')) {
      const frame = await decode(direct.data);
      if (!frame.isEmpty()) return { frame, source: 'vídeo' };
    }
  } catch { /* Fall back to the compositor when canvas is unavailable. */ }
  const { x, y, width, height } = video;
  const frame = await contents.capturePage({ x, y, width, height });
  return { frame: frame.isEmpty() ? frame : frame.resize({ width: 1368, height: 770 }), source: 'janela' };
}

// One frame at a time. Keep CPU-heavy matching off Electron's main thread.
export class WordReader {
  constructor() {
    this.worker = new Worker(new URL('./live-word-reader.js', import.meta.url));
    this.worker.on('message', result => {
      if (result.ready) return console.info('Palavra da live · OCR pronto');
      const pending = this.pending;
      clearTimeout(pending?.timer);
      this.pending = null;
      if (result.error) pending?.reject(new Error(result.error));
      else pending?.resolve(result);
    });
    this.worker.on('error', error => this.fail(error));
    this.worker.on('exit', () => this.fail(new Error('Leitor encerrado.')));
  }

  fail(error) {
    this.error = error;
    clearTimeout(this.pending?.timer);
    this.pending?.reject(error);
    this.pending = null;
  }

  read(frame) {
    if (this.error) throw this.error;
    if (this.pending) throw new Error('Leitura em andamento.');
    const data = Uint8Array.from(frame.toBitmap());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error('Tempo limite do leitor de palavras.'));
        this.terminate();
      }, 5000);
      this.pending = { resolve, reject, timer };
      this.worker.postMessage({ ...frame.getSize(), data }, [data.buffer]);
    });
  }

  terminate() {
    clearTimeout(this.pending?.timer);
    this.worker.terminate();
  }
}

export class LiveWord {
  constructor(monitor, BrowserWindow) {
    this.monitor = monitor;
    this.BrowserWindow = BrowserWindow;
    this.pending = new Set();
    this.events = new Map();
    this.attempts = new Map();
    this.nextCheck = new Map();
    this.wordLogs = new Map();
  }

  logWord(id, event, status, details = {}) {
    let logs = this.wordLogs.get(id);
    if (!logs || logs.event !== event) {
      logs = { event, entries: new Map() };
      this.wordLogs.set(id, logs);
    }
    const signature = JSON.stringify([status, details.reason, status === 'identificada' ? details.text : null]);
    const at = logs.entries.get(signature);
    if (at != null && (status === 'identificada' || Date.now() - at < 5000)) return;
    logs.entries.set(signature, Date.now());
    void this.monitor.logAction(id, 'live_word', status, { event, ...details });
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
    this.reader?.terminate();
    this.reader = null;
    this.events.clear();
    this.previous = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  async check(account) {
    const { id, gameNickname: nickname } = account;
    const page = this.monitor.eventPages.get(id);
    if (!page || !nickname) {
      this.events.delete(id);
      return;
    }
    if (this.pending.has(id)) return;
    if (Date.now() < (this.nextCheck.get(id) || 0)) return;
    this.nextCheck.set(id, Date.now() + 180);
    this.pending.add(id);
    try {
      const expression = wordExpression(nickname);
      const event = this.monitor.background?.sessions.has(page)
        ? await this.monitor.background.evaluate(page, expression, { awaitPromise: true })
        : await evaluatePage(page, expression, { awaitPromise: true, timeout: 1800 });
      if (event && this.monitor.eventPages.get(id) === page && account.liveWordEnabled &&
          this.attempts.get(id) !== event) {
        const previous = this.events.get(id);
        const checked = Date.now();
        const opened = previous?.event === event ? previous.opened : checked;
        if (previous?.event !== event) console.info('Palavra da live · rodada', event);
        this.events.set(id, { event, page, nickname, checked, opened });
      } else {
        const previous = this.events.get(id);
        if (previous) console.info('Palavra da live · campo indisponível', previous.event);
        this.events.delete(id);
      }
    } catch (error) {
      if (this.events.has(id)) console.warn('Palavra da live · consulta', error.message);
      const target = this.events.get(id);
      if (target) this.logWord(id, target.event, 'erro de consulta', { reason: error.message });
      this.events.delete(id);
    } finally { this.pending.delete(id); }
  }

  async send(account, target, text, started, confidence) {
    const { id } = account;
    const { page, nickname, event } = target;
    if (!account.liveWordEnabled || this.monitor.eventPages.get(id) !== page ||
        this.monitor.removing.has(id) || this.attempts.get(id) === event) return;
    this.attempts.set(id, event);
    this.events.delete(id);
    const state = this.monitor.state(id);
    state.liveWord = 'Enviando ' + text + ' · confiança ' + confidence + '%';
    let result;
    try { result = await submitWord(page, nickname, event, text, started); }
    catch (error) {
      state.liveWord = 'Envio incerto · ' + text + ' · ' + error.message;
      result = { reason: error.message, uncertain: true };
    }
    const elapsed = result?.sent - started;
    if (result && !result.uncertain) state.liveWord = (result.ok ? 'Acertou' : 'Recusada') + ' · ' + text +
      (Number.isFinite(elapsed) ? ' · ' + elapsed + ' ms' : '') + (result.reason ? ' · ' + result.reason : '');
    else if (result === null) {
      if (this.attempts.get(id) === event) this.attempts.delete(id);
      state.liveWord = 'Envio cancelado · campo ou prazo indisponível.';
      console.info('Palavra da live · envio cancelado antes da tentativa', event);
    }
    this.logWord(id, event, result?.ok ? 'ok' : result === null ? 'cancelado' : result?.uncertain ? 'incerto' : 'recusado',
      { text, confidence, elapsed, points: result?.points,
        reason: result?.reason || (result === null ? 'Campo indisponível ou prazo expirado.' :
          result?.ok ? undefined : 'O jogo não confirmou o envio.') });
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
      this.reader = new WordReader();
      this.lastVideo = 0;
      this.lastProgress = Date.now();
      this.nextVideoCheck = 0;
      this.playing = false;
    }
    for (const account of accounts) void this.check(account);
    if (this.busy || (!this.events.size && Date.now() < this.nextVideoCheck)) return;
    this.nextVideoCheck = Date.now() + 250;
    this.busy = true;
    try {
      const contents = this.window.webContents;
      const video = await contents.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v || v.paused || v.readyState < 2 || !v.videoWidth) return null;
        if (!document.getElementById('rubini-word-video-style')) {
          const style = document.createElement('style');
          style.id = 'rubini-word-video-style';
          style.textContent = 'video { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; }';
          document.head.appendChild(style);
        }
        const r = v.getBoundingClientRect();
        const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
        const width = Math.round(v.videoWidth * scale), height = Math.round(v.videoHeight * scale);
        return { x: Math.round(r.x + (r.width - width) / 2), y: Math.round(r.y + (r.height - height) / 2),
          width, height, sourceWidth: v.videoWidth, sourceHeight: v.videoHeight, time: v.currentTime };
      })()`);
      if (this.window?.webContents !== contents || contents.isDestroyed()) return;
      if (!video || video.time === this.lastVideo || video.width < 400 || video.height < 220) {
        if (!video || Date.now() - this.lastProgress > 1000) this.previous = null;
        const reason = !video ? 'Vídeo indisponível ou ainda carregando.'
          : video.width < 400 || video.height < 220 ? 'Resolução do vídeo insuficiente.'
          : 'Vídeo sem avanço de quadros.';
        for (const [id, target] of this.events) if (Date.now() - target.opened >= 5000 &&
            (!video || video.time !== this.lastVideo || Date.now() - this.lastProgress >= 5000))
          this.logWord(id, target.event, 'erro de leitura', { reason });
        if (Date.now() - this.lastProgress > 30000) {
          this.playing = false;
          this.lastProgress = Date.now();
          contents.reload();
        }
        return;
      }
      this.lastProgress = Date.now();
      if (!this.playing || this.sourceWidth !== video.sourceWidth || this.sourceHeight !== video.sourceHeight) {
        this.playing = true;
        this.sourceWidth = video.sourceWidth;
        this.sourceHeight = video.sourceHeight;
        console.info('Palavra da live · vídeo ativo', video.sourceWidth, video.sourceHeight, 'leitor 1368 × 770');
      }
      if (video.time < this.lastVideo) this.previous = null;
      this.lastVideo = video.time;
      for (const account of accounts) {
        if (this.events.has(account.id) || this.attempts.has(account.id)) continue;
        this.monitor.state(account.id).liveWord = this.monitor.eventPages.has(account.id)
          ? 'Live conectada · monitorando vídeo.' : 'Aguardando conexão com o jogo.';
      }
      if (this.reader.error) this.reader = new WordReader();
      const rounds = new Map([...this.events].map(([id, target]) => [id, target.event]));
      const started = Date.now();
      const { nativeImage } = await import('electron');
      const { frame, source } = await captureWordFrame(contents, video, url => nativeImage.createFromDataURL(url));
      if (this.window?.webContents !== contents) return;
      if (frame.isEmpty()) {
        if (Date.now() - (this.lastFrameLog || 0) > 5000) {
          console.warn('Palavra da live · captura vazia', source);
          this.lastFrameLog = Date.now();
        }
        this.previous = null;
        for (const [id, target] of this.events) if (Date.now() - target.opened >= 3000)
          this.logWord(id, target.event, 'erro de leitura', { reason: 'Captura do vídeo vazia.' });
        return;
      }
      const { text, value, confidence, diagnostic } = await this.reader.read(frame);
      if (this.window?.webContents !== contents) return;
      if (value !== undefined) {
        if (Date.now() - (this.lastReadLog || 0) > 1000 || value !== this.lastRead) {
          console.info('Palavra da live · leitura', value, confidence, Date.now() - started, 'ms');
          this.lastReadLog = Date.now();
          this.lastRead = value;
        }
      }
      if (this.events.size && !text && Date.now() - (this.lastReadLog || 0) > 5000) {
        console.info('Palavra da live · aguardando moldura', video.time, source,
          frame.getSize().width, frame.getSize().height, JSON.stringify(diagnostic));
        this.lastReadLog = Date.now();
      }
      const previous = this.previous;
      this.previous = text ? { text, started, rounds, confidence } : null;
      if (!text) {
        const reason = wordReadIssue(value, confidence, diagnostic);
        for (const [id, target] of this.events) if (Date.now() - target.opened >= 3000)
          this.logWord(id, target.event, 'erro de leitura', { reason,
            ...(Number.isFinite(confidence) ? { confidence } : {}) });
      }
      if (text && previous?.text && previous.text !== text) {
        for (const [id, target] of this.events) if (Date.now() - target.opened >= 3000)
          this.logWord(id, target.event, 'erro de leitura', { reason: 'Leituras consecutivas divergentes.',
            confidence });
      }
      if (!text || previous?.text !== text || Date.now() - previous.started >= 1000) return;
      for (const account of accounts) {
        const target = this.events.get(account.id);
        if (!target || Date.now() - target.checked >= 600 || started < target.opened) continue;
        if (rounds.get(account.id) !== target.event) continue;
        const priorRound = previous.rounds.get(account.id);
        if (priorRound && priorRound !== target.event) continue;
        const score = Math.min(confidence, previous.confidence);
        this.logWord(account.id, target.event, 'identificada', { text, confidence: score });
        void this.send(account, target, text, previous.started, score);
      }
    } catch (error) {
      if (this.lastError !== error.message) console.error('Palavra da live', error.message);
      this.lastError = error.message;
      for (const account of accounts) {
        this.monitor.state(account.id).liveWord = 'Leitura · ' + error.message;
        const target = this.events.get(account.id);
        if (target) this.logWord(account.id, target.event, 'erro de leitura', { reason: error.message });
      }
    } finally { this.busy = false; }
  }
}
