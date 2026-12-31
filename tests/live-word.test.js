import test from 'node:test';
import assert from 'node:assert/strict';
import { captureWordFrame, createReader, gameWord, readWord, wordImage, wordReadIssue, LiveWord } from '../src/live-word.js';
import { wordHeader } from '../src/live-word-template.js';

test('explica falhas de leitura e confiança insuficiente', () => {
  assert.match(wordReadIssue(null, undefined, { stage: 'cabeçalho' }), /Painel/);
  assert.match(wordReadIssue(null, undefined, { stage: 'cores' }), /Cores/);
  assert.match(wordReadIssue(null, undefined, { stage: 'texto' }), /Área/);
  assert.match(wordReadIssue('Terra', 72, { stage: 'painel' }), /85%/);
  assert.match(wordReadIssue('Terra!', 95, { stage: 'painel' }), /Formato/);
  assert.equal(wordReadIssue('Terra Amulet', 94, { stage: 'painel' }), null);
});

test('registra identificação e erros sem repetir a mesma mensagem a cada quadro', () => {
  const rows = [];
  const monitor = { logAction: (...args) => rows.push(args) };
  const reader = new LiveWord(monitor);
  reader.logWord('a', '1', 'identificada', { text: 'Terra', confidence: 93 });
  reader.logWord('a', '1', 'identificada', { text: 'Terra', confidence: 96 });
  reader.logWord('a', '1', 'erro de leitura', { reason: 'Confiança baixa.', confidence: 70 });
  reader.logWord('a', '1', 'erro de leitura', { reason: 'Confiança baixa.', confidence: 71 });
  reader.logWord('a', '2', 'identificada', { text: 'Terra', confidence: 97 });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ['a', 'live_word', 'identificada', { event: '1', text: 'Terra', confidence: 93 }]);
  assert.equal(rows[1][3].reason, 'Confiança baixa.');
  assert.equal(rows[2][3].confidence, 97);
});
import { PNG } from 'pngjs';
import { Resvg } from '@resvg/resvg-js';

function streamScene(left, top, scale = 1, camera = { x: 0, y: 0 }) {
  const frame = new PNG({ width: 684, height: 385 });
  const header = Buffer.from(wordHeader, 'base64');
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    const i = (y * frame.width + x) * 4;
    const inCamera = camera.full === true ||
      (x >= camera.x && x < camera.x + 130 && y >= camera.y && y < camera.y + 85);
    frame.data.set(inCamera
      ? [90 + (x + camera.x) % 90, 65 + (y + camera.y) % 100, 135, 255]
      : [38, 48, 58, 255], i);
    const px = Math.floor((x - left) / scale), py = Math.floor((y - top) / scale);
    if (px < 0 || px >= 136 || py < 0 || py >= 35) continue;
    frame.data.set([18, 18, 18, 255], i);
    if (px >= 4 && px < 40 && py >= 2 && py < 10) {
      const shade = header[(py - 2) * 36 + px - 4];
      frame.data.set([shade, shade, shade, 255], i);
    } else if (px >= 18 && px < 125 && py >= 17 && py <= 26 && px % 6 < 3) {
      frame.data.set([235, 175, 42, 255], i);
    }
  }
  return frame;
}

test('localiza e lê a palavra em 150 posições com câmera pequena e webcam em tela cheia', async () => {
  const panel = PNG.sync.read(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="136" height="35">' +
    '<rect width="136" height="35" fill="#121212"/>' +
    '<text x="18" y="27" font-family="Arial" font-weight="bold" font-size="15" fill="#ebaf2a">Golden Boots</text></svg>')
    .render().asPng());
  const reader = await createReader();
  try {
    for (const full of [false, true]) for (let row = 0; row < 10; row++) for (let col = 0; col < 15; col++) {
      const left = Math.round(col * (684 - 136) / 14);
      const top = Math.round(row * (385 - 35) / 9);
      const camera = { x: Math.round((14 - col) * 554 / 14), y: Math.round((9 - row) * 300 / 9), full };
      const frame = streamScene(left, top, 1, camera);
      for (let y = 12; y < 35; y++) for (let x = 0; x < 136; x++) {
        const src = (y * 136 + x) * 4, dst = ((top + y) * frame.width + left + x) * 4;
        frame.data.set(panel.data.subarray(src, src + 4), dst);
      }
      let diagnostic;
      const image = wordImage(frame, false, d => { diagnostic = d; });
      const position = `painel ${left},${top} · câmera ${full ? 'tela cheia' : camera.x + ',' + camera.y}`;
      assert.ok(image, position);
      assert.equal(diagnostic.stage, 'painel');
      assert.ok(Math.abs(diagnostic.left - left) <= 1 && Math.abs(diagnostic.top - top) <= 1, position);
      assert.equal(await readWord(reader, image), 'Golden Boots', position);
    }
  } finally { await reader.terminate(); }
});

test('localiza a moldura em escalas diferentes perto das bordas', () => {
  for (const scale of [0.7, 0.8, 0.9, 1.1, 1.25, 1.4, 1.5, 1.75, 2]) {
    for (const [left, top] of [[3, 4], [Math.floor(684 - 136 * scale) - 3, Math.floor(385 - 35 * scale) - 3]]) {
      let diagnostic;
      const image = wordImage(streamScene(left, top, scale, { x: 550, y: 30 }), false, d => { diagnostic = d; });
      assert.ok(image, `escala ${scale} em ${left},${top}: ${JSON.stringify(diagnostic)}`);
      assert.ok(Math.abs(diagnostic.left - left) <= 2 && Math.abs(diagnostic.top - top) <= 2,
        `localização em escala ${scale}: ${JSON.stringify(diagnostic)}`);
    }
  }
});

test('localiza no quadro BGRA de 1368 × 770 com a moldura à direita', () => {
  const scene = streamScene(540, 250, 1, { x: 520, y: 40 });
  const frame = { width: 1368, height: 770, data: Buffer.alloc(1368 * 770 * 4) };
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    const src = (Math.floor(y / 2) * scene.width + Math.floor(x / 2)) * 4;
    const dst = (y * frame.width + x) * 4;
    frame.data.set([scene.data[src + 2], scene.data[src + 1], scene.data[src], 255], dst);
  }
  let diagnostic;
  assert.ok(wordImage(frame, true, d => { diagnostic = d; }));
  assert.equal(diagnostic.left, 540);
  assert.equal(diagnostic.top, 250);
});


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
