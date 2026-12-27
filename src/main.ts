import '@fontsource-variable/figtree/wght.css';
import './ui/style.css';
import { App } from './app/app';
import { titleScreen } from './app/menus';
import { onlineMenu, peek } from './app/online';

const canvas = document.querySelector('canvas')!;
/** This page was handed out by somebody's open game on the network. */
const fromGame = location.protocol === 'http:' && location.search === '?join';
try {
  const app = new App(canvas);
  (window as any).clonez = app; // for play-tests
  (window as any).clonezOnline = peek;
  void document.fonts.ready.then(() => { app.show(fromGame ? onlineMenu(app, 'Type your name, then Join.', location.host) : titleScreen(app)); app.start(); });
} catch (e) {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', '<p class="sorry">Clonez needs 3D graphics (WebGL) to run. Please open it in an up-to-date Chrome, Edge or Firefox, with hardware acceleration turned on.</p>');
}
