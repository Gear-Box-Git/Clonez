import '@fontsource-variable/figtree/wght.css';
import './ui/style.css';
import { App } from './app/app';
import { titleScreen } from './app/menus';

const canvas = document.querySelector('canvas')!;
try {
  const app = new App(canvas);
  (window as any).clonez = app; // for play-tests
  void document.fonts.ready.then(() => { app.show(titleScreen(app)); app.start(); });
} catch (e) {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', '<p class="sorry">Clonez needs 3D graphics (WebGL) to run. Please open it in an up-to-date Chrome, Edge or Firefox, with hardware acceleration turned on.</p>');
}
