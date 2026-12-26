const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rubiniManager', {
  request: (path, body) => ipcRenderer.invoke('manager:request', path, body)
});
