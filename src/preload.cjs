const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rubiniManager', {
  request: (path, body) => ipcRenderer.invoke('manager:request', path, body),
  updateInfo: () => ipcRenderer.invoke('updater:info'),
  checkLocal: () => ipcRenderer.invoke('updater:check-local'),
  update: () => ipcRenderer.send('updater:start'),
  onUpdate: callback => ipcRenderer.on('updater:status', (_, status) => callback(status))
});
