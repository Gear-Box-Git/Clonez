const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', { fullScreen: () => ipcRenderer.send('full-screen'), quit: () => ipcRenderer.send('quit') });
