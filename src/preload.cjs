const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rubiniManager', {
  request: (path, body) => ipcRenderer.invoke('manager:request', path, body),
  canUpdate: () => ipcRenderer.invoke('updater:available'),
  update: () => ipcRenderer.send('updater:start'),
  onUpdate: callback => ipcRenderer.on('updater:status', (_, status) => callback(status))
});
