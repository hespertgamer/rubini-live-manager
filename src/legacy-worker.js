import { parentPort, workerData } from 'node:worker_threads';
import { simulateLegacy } from './legacy-solver.js';

try {
  parentPort.postMessage(await simulateLegacy(workerData.board, workerData.options));
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
