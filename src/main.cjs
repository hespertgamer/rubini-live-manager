// Windows may launch the desktop app with a pipe that later closes.
// Keep main-process diagnostics independent of inherited stdout/stderr.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
process.stdout?.on('error', () => {});
process.stderr?.on('error', () => {});
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => {
    try {
      const dir = path.join(app.getPath('userData'), 'logs');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'main.log'),
        new Date().toISOString() + ' ' + level + ' ' + require('node:util').format(...args) + '\n');
    } catch { /* Diagnostics must never interrupt the application. */ }
  };
}
import('./desktop.js').catch((error) => {
  console.error(error);
  require('electron').app.quit();
});
