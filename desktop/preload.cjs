const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  fullScreen: () => ipcRenderer.send('full-screen'), quit: () => ipcRenderer.send('quit'),
  lan: {
    open: (info) => ipcRenderer.invoke('lan-open', info), update: (info) => ipcRenderer.send('lan', 'update', info), shut: () => ipcRenderer.send('lan', 'shut'),
    send: (id, s) => ipcRenderer.send('lan', 'send', id, s), kick: (id) => ipcRenderer.send('lan', 'kick', id), search: (on) => ipcRenderer.send('lan', 'search', on),
    on: (f) => ipcRenderer.on('lan', (_, e) => f(e)),
  },
});
