import { parentPort } from 'node:worker_threads';
import { createReader, readWord, wordImage } from './live-word.js';

const reader = await createReader();
parentPort.postMessage({ ready: true });
let panel;
parentPort.on('message', async frame => {
  try {
    let diagnostic, value, confidence;
    const image = wordImage(frame, true, info => { diagnostic = info; }, panel);
    if (image) panel = diagnostic;
    const text = image && await readWord(reader, image, (raw, score) => {
      value = raw;
      confidence = score;
    });
    parentPort.postMessage({ text, value, confidence, diagnostic });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
