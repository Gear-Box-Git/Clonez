// The Windows version: the same single-file game in its own full-screen window.
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('node:path');
const { createLan } = require('./lan.cjs');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
Menu.setApplicationMenu(null);
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 450, fullscreen: !process.argv.includes('--window'), backgroundColor: '#2438b5', title: 'Clonez',
    icon: path.join(__dirname, 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, 'Clonez.html'));
  // F11 or Alt+Enter: window or full screen.
  win.webContents.on('before-input-event', (e, k) => {
    if (k.type === 'keyDown' && (k.key === 'F11' || (k.key === 'Enter' && k.alt))) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  ipcMain.on('full-screen', () => win.setFullScreen(!win.isFullScreen()));
  ipcMain.on('quit', () => app.quit());
  const lan = createLan(path.join(__dirname, 'Clonez.html'), (e) => { if (!win.isDestroyed()) win.webContents.send('lan', e); });
  ipcMain.handle('lan-open', (_, info) => lan.open(info));
  ipcMain.on('lan', (_, what, ...a) => { if (['update', 'shut', 'send', 'kick', 'search'].includes(what)) lan[what](...a); });
  // A page that starts over has forgotten its game.
  win.webContents.on('did-start-loading', () => { lan.shut(); lan.search(false); });
  win.on('closed', () => { lan.shut(); lan.search(false); });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' }; });
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
});
app.on('window-all-closed', () => app.quit());
