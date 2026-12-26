import { beforeEach, describe, expect, it } from 'vitest';
import { Devices, keyNames, type DeviceId } from '../src/input/devices';
import { Sim } from '../src/sim/sim';
import { testArena } from './helpers';

let target = new EventTarget();
Object.assign(globalThis, { addEventListener: (...a: Parameters<EventTarget['addEventListener']>) => target.addEventListener(...a) });
let list: any[] = [];
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => list }, configurable: true });

const fire = (type: string, props: object) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
const down = (code: string, more = {}) => fire('keydown', { code, repeat: false, ...more });
const up = (code: string) => fire('keyup', { code });
const newPad = (index: number, more: object = {}): any => ({ index, id: 'Pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })), ...more });

const N = 9;
let dev: Devices, sim: Sim, frames: number;
/** One screen frame with `steps` game steps in it, like App.frame. Returns the hops made by crew 0. */
function frame(steps = 1, d: DeviceId = 'kb1', n = 1): string {
  let hops = '';
  for (let k = 0; k < n; k++) {
    dev.poll(++frames / 60);
    for (let i = 0; i < steps; i++) for (const e of sim.step([dev.read(d)])) if (e.type === 'hop') hops += 'RDLU'[e.dir]; else if (e.type === 'clone') hops += 'c';
    dev.consumed();
  }
  return hops;
}
beforeEach(() => {
  target = new EventTarget(); dev = new Devices(); list = []; frames = 0;
  sim = new Sim({ mode: 'classic', arena: testArena(Array(N).fill('.'.repeat(4) + '1' + '.'.repeat(4)).map((r, i) => (i === 4 ? r : '.'.repeat(N)))), looks: [0], seed: 1 });
});

describe('keyboard', () => {
  it('a push shows in the very next step', () => { down('KeyD'); expect(frame()).toBe('R'); });
  it('one tap is one hop, however short or long', () => {
    for (const hold of [0, 1, 2, 5, 9, 15]) { down('KeyA'); let h = hold ? frame(1, 'kb1', hold) : ''; up('KeyA'); h += frame(1, 'kb1', 30); expect(h, `${hold} frames`).toBe('L'); down('KeyD'); up('KeyD'); expect(frame(1, 'kb1', 30)).toBe('R'); }
  });
  it('keeps a tap for a frame without a game step', () => { down('KeyD'); up('KeyD'); expect(frame(0) + frame(0) + frame(1) + frame(1, 'kb1', 30)).toBe('R'); });
  it('two taps inside one slow frame are two hops', () => {
    down('KeyD'); up('KeyD'); down('KeyD'); up('KeyD'); expect(frame(6) + frame(6) + frame(6) + frame(6)).toBe('RR');
    down('KeyD'); up('KeyD'); down('KeyS'); up('KeyS'); expect(frame(6) + frame(6) + frame(6) + frame(6)).toBe('RD');
  });
  it('overlapping taps are two hops, not three', () => {
    down('KeyD'); let h = frame(1, 'kb1', 3); down('KeyW'); h += frame(1, 'kb1', 3); up('KeyW'); h += frame(1, 'kb1', 2); up('KeyD'); h += frame(1, 'kb1', 40);
    expect(h).toBe('RU');
  });
  it('a key that stays down takes over again', () => {
    down('KeyD'); let h = frame(1, 'kb1', 3); down('KeyW'); h += frame(1, 'kb1', 3); up('KeyW'); h += frame(1, 'kb1', 16); up('KeyD'); h += frame(1, 'kb1', 40);
    expect(h).toBe('RUR');
  });
  it('two people press at once', () => {
    down('KeyD'); down('ArrowLeft'); down('Period'); dev.poll(1);
    expect(dev.read('kb1')).toEqual({ dir: 0, clone: false, shove: false });
    expect(dev.read('kb2')).toEqual({ dir: 2, clone: true, shove: false });
  });
  it('losing the window lets every key go', () => { down('KeyD'); frame(); fire('blur', {}); expect(frame(1, 'kb1', 60)).toBe(''); });
  it('a key with Command never sticks', () => { down('KeyD', { metaKey: true }); expect(frame(1, 'kb1', 60)).toBe(''); });
  it('what was held for the old screen does nothing in the new one', () => {
    down('KeyF'); frame(1, 'kb1', 2); dev.letGo(); expect(dev.read('kb1').clone).toBe(false);
    up('KeyF'); down('KeyF'); expect(dev.read('kb1').clone).toBe(true);
  });
});

describe('controllers', () => {
  const push = (g: any, x: number, y: number) => { g.axes[0] = x; g.axes[1] = y; };
  const settle = () => { frame(1, 'pad0', 2); dev.takeNav(); };
  it('a push shows in the very next step, a tap is one hop', () => {
    const g = newPad(0); list = [g]; settle();
    push(g, 0.9, 0); expect(frame(1, 'pad0')).toBe('R'); push(g, 0, 0); expect(frame(1, 'pad0', 40)).toBe('');
  });
  it('drift and wobble do not hop', () => {
    const g = newPad(0); list = [g]; settle(); let h = '';
    for (let i = 0; i < 200; i++) { push(g, 0.22 * Math.sin(i), 0.22 * Math.cos(i * 1.7)); h += frame(1, 'pad0'); }
    expect(h).toBe('');
    for (let i = 0; i < 12; i++) { push(g, 0.7, 0.7 + 0.12 * Math.sin(i * 2)); h += frame(1, 'pad0'); }
    push(g, 0, 0); h += frame(1, 'pad0', 40);
    expect(h).toMatch(/^[RD]$/); // either side is right, but only one of them
  });
  it('a stick that springs past the middle does not hop back', () => {
    const g = newPad(0); list = [g]; settle();
    push(g, 1, 0); let h = frame(1, 'pad0', 3); push(g, 0.1, 0); h += frame(1, 'pad0'); push(g, -0.6, 0); h += frame(1, 'pad0', 2); push(g, 0, 0); h += frame(1, 'pad0', 40);
    expect(h).toBe('R');
    push(g, -1, 0); expect(frame(1, 'pad0')).toBe('L');
  });
  it('a tap on a corner of the cross is one hop', () => {
    const g = newPad(0); list = [g]; settle();
    g.buttons[12].pressed = g.buttons[15].pressed = true; let h = frame(1, 'pad0', 3); g.buttons[15].pressed = false; h += frame(1, 'pad0', 1); g.buttons[12].pressed = false; h += frame(1, 'pad0', 40);
    expect(h).toBe('R');
    g.buttons[12].pressed = true; h = frame(1, 'pad0', 3); g.buttons[15].pressed = true; h += frame(1, 'pad0', 3); g.buttons[12].pressed = false; h += frame(1, 'pad0', 5); g.buttons[15].pressed = false; h += frame(1, 'pad0', 40);
    expect(h).toBe('UR');
  });
  it('reads the one-axis cross of older pads, also before its first use', () => {
    const g = newPad(0, { mapping: '', axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], buttons: Array.from({ length: 12 }, () => ({ pressed: false })) }); list = [g]; settle();
    expect(frame(1, 'pad0', 10)).toBe('');
    g.axes[9] = 1.2857; expect(frame(1, 'pad0', 5)).toBe('');
    let h = ''; for (const v of [-1, -0.4286, 0.1429, 0.7143]) { g.axes[9] = v; h += frame(1, 'pad0'); g.axes[9] = 1.2857; h += frame(1, 'pad0', 20); }
    expect(h).toBe('URDL');
  });
  it('pedals that rest at one end do not steer', () => { const g = newPad(0, { axes: [-1, -1] }); list = [g]; expect(frame(1, 'pad0', 60)).toBe(''); expect(dev.takeNav()).toEqual([]); });
  it('says when a controller goes away, once, and finds it again', () => {
    const g = newPad(1), gone: string[] = []; dev.onUnplug = (d) => gone.push(d); list = [null, g]; frame();
    list = [null, null]; frame(); fire('gamepaddisconnected', { gamepad: { index: 1 } }); frame();
    expect(gone).toEqual(['pad1']); expect(dev.connected('pad1')).toBe(false);
    list = [null, g]; g.buttons[0].pressed = true; frame(); expect(dev.connected('pad1')).toBe(true); expect(dev.takeNav()).toEqual([{ kind: 'ok', device: 'pad1' }]);
  });
  it('button names fit the controller', () => {
    list = [newPad(0, { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' }), newPad(1), newPad(2, { id: 'Pro Controller (Vendor: 057e Product: 2009)' })];
    expect([0, 1, 2].map((i) => keyNames(`pad${i}` as DeviceId).clone)).toEqual(['✕', 'A', 'B']);
  });
});
