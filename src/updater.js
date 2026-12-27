import { app, ipcMain } from 'electron';
import updater from 'electron-updater';

export function registerUpdater(window) {
  const enabled = app.isPackaged && process.platform === 'win32';
  ipcMain.handle('updater:available', () => enabled);
  if (!enabled) return;
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  let busy = false;

  function report(message, percent) {
    if (window.isDestroyed()) return;
    window.webContents.send('updater:status', { message, percent, busy });
    window.setProgressBar(percent == null ? -1 : percent / 100);
  }

  function failed(error) {
    console.error(error);
    busy = false;
    report('Falha na atualização. Tente novamente.');
  }

  autoUpdater.on('error', failed);
  autoUpdater.on('download-progress', ({ percent }) => {
    report('Baixando', Math.max(0, Math.min(100, Math.floor(percent))));
  });

  ipcMain.on('updater:start', async event => {
    if (busy || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
    busy = true;
    report('Buscando atualização…');
    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        busy = false;
        report('Versão atualizada');
        return;
      }
      report('Baixando', 0);
      await autoUpdater.downloadUpdate();
      report('Instalando e reiniciando…', 100);
      autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      failed(error);
    }
  });
}
