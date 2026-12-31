import test from 'node:test';
import assert from 'node:assert/strict';
import { captureWordFrame, gameWord, wordImage } from '../src/live-word.js';
import { wordHeader } from '../src/live-word-template.js';
import { PNG } from 'pngjs';

test('localiza o painel em escala diferente e rejeita o mesmo painel sem palavra', () => {
  const frame = new PNG({ width: 684, height: 385 });
  const header = Buffer.from(wordHeader, 'base64');
  frame.data.fill(18);
  for (let y = 0; y < 385; y++) for (let x = 0; x < 684; x++) {
    const px = Math.floor((x - 100) / 1.25);
    const py = Math.floor((y - 50) / 1.25);
    const index = (y * frame.width + x) * 4;
    if (px >= 4 && px < 40 && py >= 2 && py < 10) {
      frame.data.fill(header[(py - 2) * 36 + px - 4], index, index + 3);
    }
  }
  assert.equal(wordImage(frame), null);
  for (let y = 74; y < 83; y++) for (let x = 138; x < 230; x++) {
    if (x % 6 < 3) frame.data.set([235, 175, 42, 255], (y * frame.width + x) * 4);
  }
  assert.ok(wordImage(frame));
});

test('prazo vencido não consome a tentativa e a rodada aceita apenas um envio', async t => {
  const storage = new Map();
  const sent = [];
  const api = {
    live: () => ({ palavra: { id: '12:4', tentativas: 1 } }),
    mandaAPalavra: async text => { sent.push(text); return { ok: true }; }
  };
  const field = { value: '', getBoundingClientRect: () => ({ width: 100 }) };
  const frame = { src: 'https://rubini.live/jogo/jogo.html', contentWindow: {
    SITE: { jogoNoServidor: api }, document: { querySelector: () => field }
  } };
  const globals = {
    location: { origin: 'https://rubini.live', pathname: '/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Teste' }) } },
    document: { querySelectorAll: () => [frame] },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  };
  for (const [key, value] of Object.entries(globals)) {
    globalThis[key] = value;
    t.after(() => { delete globalThis[key]; });
  }
  assert.equal(await gameWord('Teste'), '12:4');
  assert.equal(await gameWord('Teste', '12:4', 'Terra Amulet', Date.now()), null);
  assert.equal(await gameWord('Teste', '12:3', 'Terra Amulet', Infinity), null);
  assert.equal((await gameWord('Teste', '12:4', 'Terra Amulet', Infinity)).ok, true);
  assert.equal(await gameWord('Teste', '12:4', 'Terra Amulet', Infinity), null);
  assert.deepEqual(sent, ['Terra Amulet']);
});

test('prioriza pixels do vídeo quando o canvas está disponível', async () => {
  const frame = { isEmpty: () => false };
  const contents = {
    executeJavaScript: async () => ({ data: 'data:image/jpeg;base64,AA==' }),
    capturePage: async () => { throw new Error('captura desnecessária'); }
  };
  const result = await captureWordFrame(contents, {}, () => frame);
  assert.equal(result.frame, frame);
  assert.equal(result.source, 'vídeo');
});

test('usa captura da janela quando o vídeo bloqueia canvas', async () => {
  const frame = { isEmpty: () => false, resize: size => {
    assert.deepEqual(size, { width: 1368, height: 770 });
    return frame;
  } };
  const bounds = { x: 1, y: 2, width: 800, height: 450 };
  const contents = {
    executeJavaScript: async () => ({ error: 'SecurityError' }),
    capturePage: async rect => { assert.deepEqual(rect, bounds); return frame; }
  };
  const result = await captureWordFrame(contents, bounds, () => { throw new Error('sem imagem'); });
  assert.equal(result.frame, frame);
  assert.equal(result.source, 'janela');
});
