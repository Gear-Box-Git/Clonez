import * as THREE from 'three';
import { CREWS, PALETTE } from '../config';
import type { Sim } from '../sim/sim';
import type { Clone, Crew, Dir, Motion, SimEvent } from '../sim/types';
import { DX, DY } from '../sim/types';
import { Crowd } from './crowd';
import { Floor, clamp01, easeOut } from './floor';
import { columnMaterial, haloMaterial, ringMaterial } from './materials';
import { roundedBox, studioEnvironment } from './stage';
import { MYSTERY, Toy } from './toy';
import type { Pose } from './toy';

/** Yaw for each direction. Sideways is a little less than a quarter turn, so faces stay readable. */
const YAW: Record<Dir, number> = { 0: 0.98, 1: 0, 2: -0.98, 3: Math.PI };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Ring colours: the crew colour, strong enough to read on a pale tile. */
const RING = ['#0a86d0', '#e80d7c', '#ffae00', '#23232c'];
/** Room light. Low enough that the key light throws clear shadows. */
const AMBIENT = 0.5;
/** Everyone leans back a hair, so faces look up at the camera. */
const TILT = 0.08;
const SECRET_PAD = '#cdbff0';
const MAX_BITS = 420, MAX_PLATES = 24, MAX_PADS = 64, MAX_COLUMNS = 48;

type CrewPose = Pose & { bob: number; jump: number; droop: number };
interface Actor {
  toy: Toy;
  x: number; z: number; sx: number; sz: number;
  motion: Motion | null;
  /** When its motion began here on screen. */
  from: number;
  yaw: number;
  /** Squash spring: 0 at rest, negative is flat. */
  sq: number; sv: number;
  /** Lean spring, along the facing direction. */
  lean: number; lv: number;
  /** Cheek against a wall, 0..1. */
  squish: number;
  landed: boolean;
  seen: number;
  wasGhost: boolean;
}
interface Bit { life: number; max: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; spin: number; c: THREE.Color }
interface Pad { x: number; y: number; life: number; c: THREE.Color }
interface Plates { cells: { x: number; y: number }[]; age: number; height: number }

export interface ViewOptions { quality?: 'high' | 'low'; reducedMotion?: boolean }

/** Draws a match. It only reads the Sim; nothing in here can change the game. */
export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(27, 16 / 9, 0.5, 120);
  private sim: Sim | null = null;
  private floor: Floor | null = null;
  private readonly crowd = new Crowd();
  private readonly actors = new Map<number, Actor>();
  private readonly ghosts = [0, 1, 2, 3].map((l) => new Toy(l));
  private readonly rings: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly plates = new Map<number, Plates>();
  private pads: Pad[] = [];
  private bits: Bit[] = [];
  private beams: { x: number; y: number; age: number }[] = [];
  private readonly landTimes = new Map<number, number>();
  private readonly poses: CrewPose[] = [];
  private readonly plateMesh: THREE.InstancedMesh;
  private readonly haloMesh: THREE.InstancedMesh;
  private readonly frameMesh: THREE.InstancedMesh;
  private readonly padMesh: THREE.InstancedMesh;
  private readonly columnMesh: THREE.InstancedMesh;
  private readonly columnInfo: THREE.InstancedBufferAttribute;
  private readonly arrowMesh: THREE.InstancedMesh;
  private readonly bitMesh: THREE.InstancedMesh;
  private readonly key: THREE.DirectionalLight;
  private env: THREE.WebGLRenderTarget;
  private readonly portraits = new Map<string, string>();
  private redraw = false;
  private shakeAmount = 0;
  private time = 0;
  private frameNo = 0;
  private confettiAt = 0;
  private readonly camBase = new THREE.Vector3(0, 14, 10);
  private readonly camLook = new THREE.Vector3();
  /** Seconds since the match ended. The sim has stopped, but whoever was falling must still land in the picture. */
  private after = 0;
  private readonly focus = new THREE.Vector3();
  private safe = { top: 0.79, bottom: -0.95, side: 0.95 };
  /** How far the picture has been simplified to keep up: 0 is full detail. */
  private easing = 0;
  private slow = { last: 0, sum: 0, n: 0, first: 0, done: false };

  constructor(readonly canvas: HTMLCanvasElement, private readonly opts: ViewOptions = {}) {
    this.opts = { ...opts };
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    // Flat, bold colours: no film curve.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.env = studioEnvironment(this.renderer);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = AMBIENT;
    canvas.addEventListener('webglcontextrestored', () => { this.env = studioEnvironment(this.renderer); this.scene.environment = this.env.texture; this.crowd.setLight(this.env.texture); this.floor?.setLight(this.env.texture); });
    this.crowd.setLight(this.env.texture);
    this.key = new THREE.DirectionalLight('#fff7ec', 2.2);
    this.key.castShadow = true;
    this.key.shadow.bias = -0.0005;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.intensity = 0.92;
    this.scene.add(this.key, this.key.target, this.crowd.group);

    const many = (g: THREE.BufferGeometry, m: THREE.Material, n: number, order: number, shadow = false): THREE.InstancedMesh => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      i.frustumCulled = false;
      i.count = 0;
      i.renderOrder = order;
      i.receiveShadow = shadow;
      this.scene.add(i);
      return i;
    };
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.plateMesh = many(roundedBox(0.74, 0.03, 0.74, 0.012, 1), new THREE.MeshStandardMaterial({ color: '#17e862', emissive: '#12d95a', emissiveIntensity: 0.32, roughness: 0.55 }), MAX_PLATES, 0, true);
    this.haloMesh = many(plane, haloMaterial('#00e05a'), MAX_PLATES, 1);
    this.padMesh = many(roundedBox(0.7, 0.024, 0.7, 0.01, 1), new THREE.MeshStandardMaterial({ roughness: 0.6 }), MAX_PADS, 0, true);
    // A plate behind a wall shows its outline through the wall. Toys are drawn later, so they still cover it.
    const rim = new THREE.Shape();
    rim.moveTo(-0.38, -0.38); rim.lineTo(0.38, -0.38); rim.lineTo(0.38, 0.38); rim.lineTo(-0.38, 0.38); rim.closePath();
    const inner = new THREE.Path();
    inner.moveTo(-0.3, -0.3); inner.lineTo(-0.3, 0.3); inner.lineTo(0.3, 0.3); inner.lineTo(0.3, -0.3); inner.closePath();
    rim.holes.push(inner);
    this.frameMesh = many(new THREE.ShapeGeometry(rim).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#8dffb4', depthFunc: THREE.GreaterDepth, depthWrite: false }), MAX_PLATES, 1);
    const box = new THREE.BoxGeometry(0.74, 1, 0.74).translate(0, 0.5, 0);
    this.columnInfo = new THREE.InstancedBufferAttribute(new Float32Array(MAX_COLUMNS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    box.setAttribute('info', this.columnInfo);
    this.columnMesh = many(box, columnMaterial('#6dffb0'), MAX_COLUMNS, 8);
    this.arrowMesh = many(arrowGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), 24, 9);
    this.bitMesh = many(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.4 }), MAX_BITS, 2);
    const ring = new THREE.RingGeometry(0.36, 0.5, 56, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(ring, ringMaterial());
      m.renderOrder = 3;
      m.visible = false;
      this.rings.push(m);
      this.scene.add(m);
      this.poses.push(calm());
    }
    this.applyQuality();
  }

  // ---- Setting up ---------------------------------------------------------------
  load(sim: Sim): void {
    this.sim = sim;
    this.floor?.dispose();
    this.actors.clear(); this.plates.clear(); this.landTimes.clear();
    this.pads = []; this.beams = []; this.bits = [];
    this.shakeAmount = 0;
    this.confettiAt = 0;
    this.after = 0;
    const back = new THREE.Color(sim.options.arena.background);
    this.scene.background = back;
    this.floor = new Floor(sim, back);
    this.floor.setLight(this.env.texture);
    this.scene.add(this.floor.group);
    this.poses.forEach((p) => Object.assign(p, calm()));
    for (const r of this.rings) r.visible = false;
    this.fitShadow();
    this.frame();
    this.advance(0, 0);
  }

  private wx(x: number): number { return x - (this.sim!.grid.w - 1) / 2; }
  private wz(y: number): number { return y - (this.sim!.grid.h - 1) / 2; }

  /** Wrap the shadow picture tightly around this board, so small boards get crisper shadows. */
  private fitShadow(): void {
    const g = this.sim!.grid, cam = this.key.shadow.camera;
    this.key.position.set(-6.4, 11.5, 4.6).multiplyScalar(1.4);
    this.key.updateMatrixWorld(); this.key.target.updateMatrixWorld();
    const view = new THREE.Matrix4().lookAt(this.key.position, this.key.target.position, new THREE.Vector3(0, 1, 0)).setPosition(this.key.position).invert();
    const box = new THREE.Box3();
    for (const x of [-g.w / 2, g.w / 2]) for (const z of [-g.h / 2, g.h / 2]) for (const y of [-0.5, 1.6]) box.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(view));
    Object.assign(cam, { left: box.min.x - 0.1, right: box.max.x + 0.1, bottom: box.min.y - 0.1, top: box.max.y + 0.1, near: Math.max(0.5, -box.max.z - 6), far: -box.min.z + 3 });
    cam.updateProjectionMatrix();
    this.key.shadow.radius = 0.05 * this.key.shadow.mapSize.x / Math.max(cam.right - cam.left, cam.top - cam.bottom);
  }

  // ---- Camera and quality ------------------------------------------------------------
  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    const most = this.opts.quality === 'low' ? 1 : 2;
    this.renderer.setPixelRatio(Math.max(0.55, Math.min(devicePixelRatio, most) * [1, 0.8, 0.66, 0.66, 0.55][this.easing]));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    if (this.sim) this.frame();
  }
  setQuality(q: 'high' | 'low'): void {
    this.opts.quality = q;
    this.easing = 0;
    this.slow = { last: 0, sum: 0, n: 0, first: 0, done: false };
    this.applyQuality();
  }
  private applyQuality(): void {
    const low = this.opts.quality === 'low' || this.easing >= 3;
    this.key.shadow.mapSize.setScalar(low ? 1024 : 2048);
    this.key.shadow.map?.dispose();
    (this.key.shadow as { map: unknown }).map = null;
    this.crowd.setQuality(low);
    if (this.sim) this.fitShadow();
    this.resize();
  }
  setReducedMotion(on: boolean): void { this.opts.reducedMotion = on; }

  /**
   * Which part of the screen the board may use, in screen halves from -1 (bottom, left) to 1 (top, right).
   * The default leaves the top tenth to the score bar.
   */
  setSafeArea(top = 0.79, bottom = -0.95, side = 0.95): void { this.safe = { top, bottom, side }; if (this.sim) this.frame(); }

  /** Draw fewer pixels, then simpler ones, when frames keep taking too long. */
  private watchSpeed(): void {
    if (navigator.webdriver || this.slow.done) return; // screenshots stay sharp
    const t = performance.now(), took = t - this.slow.last;
    this.slow.last = t;
    if (took > 400 || document.hidden) return;
    this.slow.sum += took;
    if (++this.slow.n < 75) return;
    const mean = this.slow.sum / this.slow.n;
    this.slow.sum = this.slow.n = 0;
    if (mean < 21 || this.easing >= 4) return;
    if (this.easing === 0) this.slow.first = mean;
    // Less than half the pixels and no faster: the screen itself is slow (30 Hz TVs). Go back to the sharp picture.
    if (this.easing === 2 && mean > this.slow.first * 0.92) { this.easing = 0; this.slow.done = true; this.resize(); return; }
    this.easing++;
    if (this.easing === 3) this.applyQuality(); else this.resize();
  }

  /** Fit the whole board, with room for the score bar on top. */
  private frame(): void {
    const g = this.sim!.grid;
    const look = new THREE.Vector3(0, 0.1, 0.1);
    const dir = new THREE.Vector3(0, 1.2, 1).normalize();
    // The camera stands a little to the left but looks straight ahead (like a shifted lens): blocks show a side, and
    // rows stay level, so left on the stick is left on the screen. Mirror Hall needs more, or its glass is a thin line.
    const slide = g.glassX !== null ? 0.3 : 0.06;
    const view = this.renderer.getSize(new THREE.Vector2());
    const shift = slide / (Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect);
    this.camera.setViewOffset(view.x, view.y, (shift * view.x) / 2, 0, view.x, view.y);
    const corners: THREE.Vector3[] = [];
    for (const x of [-g.w / 2, g.w / 2]) for (const z of [-g.h / 2, g.h / 2]) { corners.push(new THREE.Vector3(x, -0.24, z)); if (z < 0) corners.push(new THREE.Vector3(x * 0.96, 1.42, z + 0.5)); }
    const { top, bottom, side } = this.safe;
    const p = new THREE.Vector3();
    const fit = (dist: number) => {
      this.camera.position.copy(look).addScaledVector(dir, dist);
      this.camera.position.x -= slide * dist;
      this.camera.lookAt(this.camera.position.x, look.y, look.z);
      this.camera.updateMatrixWorld();
      let minY = 9, maxY = -9, minX = 9, maxX = -9;
      for (const c of corners) { p.copy(c).project(this.camera); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
      return { minY, maxY, minX, maxX };
    };
    for (let i = 0; i < 8; i++) {
      let lo = 4, hi = 90;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2, f = fit(mid);
        if (f.maxY - f.minY > top - bottom || f.maxX - f.minX > side * 2) lo = mid; else hi = mid;
      }
      const f = fit(hi), half = hi * Math.tan((this.camera.fov * Math.PI) / 360);
      look.z += ((top + bottom) / 2 - (f.maxY + f.minY) / 2) * half * 1.15;
      look.x += ((f.maxX + f.minX) / 2) * half * this.camera.aspect;
      fit(hi);
    }
    this.camBase.copy(this.camera.position);
    this.camLook.set(this.camBase.x, look.y, look.z);
  }

  // ---- Reacting --------------------------------------------------------------------
  onEvents(events: readonly SimEvent[]): void {
    const sim = this.sim;
    if (!sim) return;
    const dye = (crew: number) => (this.secret(sim) ? PALETTE.copycat : CREWS[sim.crews[crew].look].color);
    for (const e of events) {
      if (e.type === 'bump') { if (e.into !== 'own') this.burst(this.wx(e.x) - DX[e.dir] * 0.52, 0.5, this.wz(e.y) - DY[e.dir] * 0.52, 3, ['#ffffff'], 1.3, 0.045); }
      else if (e.type === 'shoved') {
        const b = this.findClone(e.clone);
        if (b) this.burst(this.wx(b.x) - DX[e.dir], 0.6, this.wz(b.y) - DY[e.dir], 9, ['#ffffff', PALETTE.yellow], 3.2, 0.07);
        this.kick(0.09);
      } else if (e.type === 'fall') this.kick(0.06);
      else if (e.type === 'clone') this.burst(this.wx(e.x), 0.15, this.wz(e.y), 8, [dye(e.crew), '#ffffff'], 1.9, 0.05);
      else if (e.type === 'slideHit') this.burst(this.wx(e.x), 0.4, this.wz(e.y), 5, ['#ffffff', '#c9f1ff'], 2, 0.05);
      else if (e.type === 'crack') this.burst(this.wx(e.x), 0.05, this.wz(e.y), 3, ['#c69a68', '#e9cfa6'], 1.2, 0.04);
      else if (e.type === 'drop') { this.burst(this.wx(e.x), 0, this.wz(e.y), 4, ['#d8d2c8'], 1.4, 0.05); this.kick(0.02); }
      else if (e.type === 'lock') {
        const col = CREWS[sim.crews[e.crew].look].color;
        for (const c of e.cells) {
          this.burst(this.wx(c.x), 1.5, this.wz(c.y), 6, [col, PALETTE.plate, '#ffffff'], 5, 0.06);
          this.beams.push({ x: c.x, y: c.y, age: 0 });
        }
        this.kick(0.12);
      }
    }
  }
  /** Copycat: nobody may be told apart yet. */
  private secret(sim: Sim): boolean { return sim.options.mode === 'copycat' && !sim.over; }
  private kick(a: number): void { if (!this.opts.reducedMotion) this.shakeAmount = Math.min(0.2, this.shakeAmount + a); }
  private findClone(id: number): Clone | null {
    for (const c of this.sim!.crews) { const b = c.clones.find((k) => k.id === id) ?? c.falling.find((k) => k.id === id); if (b) return b; }
    return null;
  }
  private burst(x: number, y: number, z: number, n: number, colors: string[], power: number, size: number): void {
    if (this.opts.reducedMotion) n = Math.ceil(n / 2);
    for (let i = 0; i < n && this.bits.length < MAX_BITS; i++) {
      const a = Math.random() * Math.PI * 2, p = power * (0.4 + Math.random() * 0.6);
      this.bits.push({ life: 0, max: 0.3 + Math.random() * 0.4, x, y, z, vx: Math.cos(a) * p * 0.7, vy: p * (0.5 + Math.random() * 0.7), vz: Math.sin(a) * p * 0.7, size: size * (0.6 + Math.random() * 0.8), spin: Math.random() * 6, c: new THREE.Color(colors[i % colors.length]) });
    }
  }

  // ---- Every frame --------------------------------------------------------------------
  /** `alpha` is how far we are between the last step and the next one (0..1). */
  render(alpha: number, dt: number): void {
    this.watchSpeed();
    this.advance(alpha, dt);
    this.draw();
  }
  draw(): void { this.renderer.render(this.scene, this.camera); }

  /** Animate without drawing. Play-tests use this to skip ahead quickly. */
  advance(alpha: number, dt: number): void {
    const sim = this.sim;
    if (!sim || !this.floor) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.frameNo++;
    if (sim.over) this.after += dt;
    const now = sim.over ? sim.tick + this.after * 60 : sim.tick + alpha;
    this.floor.update(dt, this.time, now);
    this.crowd.begin();
    this.updateActors(sim, now, dt);
    this.updateMarkers(sim);
    this.crowd.end();
    this.updatePads(sim, dt);
    this.updatePlates(sim, dt);
    this.updateArrows(sim);
    if (sim.over && sim.winners.length && this.time > this.confettiAt) {
      this.confettiAt = this.time + (this.opts.reducedMotion ? 1.6 : 0.42);
      for (const w of sim.winners) for (const b of sim.crews[w].clones) this.burst(this.wx(b.x), 1.7, this.wz(b.y), 5, [CREWS[sim.crews[w].look].color, '#ffffff', PALETTE.plate, PALETTE.yellow], 6, 0.075);
    }
    this.updateBits(dt);
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * (0.35 + this.shakeAmount * 6));
    const k = this.shakeAmount;
    this.camera.position.copy(this.camBase).add(this.v.set(Math.sin(this.time * 71) * k, Math.sin(this.time * 57 + 1) * k, 0));
    this.camera.lookAt(this.camLook);
    this.closeUp(sim);
  }

  /** When a match ends the camera glides in on the winners, dancing. */
  private closeUp(sim: Sim): void {
    const wait = sim.options.mode === 'copycat' ? 1.1 : 0.55;
    if (!sim.over || this.after < wait || sim.options.puzzle || this.opts.reducedMotion) return;
    const all = sim.winners.flatMap((w) => sim.crews[w].clones);
    if (!all.length) return;
    const xs = all.map((b) => this.wx(b.x)), zs = all.map((b) => this.wz(b.y));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const near = Math.min(1, Math.max(0.48, 0.3 + Math.max((x1 - x0) / sim.grid.w, (z1 - z0) / sim.grid.h * 1.15) * 0.85));
    // The spot a bit above the middle of the screen, on the floor, seen from the normal camera. Slide it onto the winners.
    this.camera.updateMatrixWorld();
    const ray = this.v.set(0, 0.12, 0.5).unproject(this.camera).sub(this.camera.position);
    this.focus.copy(ray).multiplyScalar((0.5 - this.camera.position.y) / ray.y).multiplyScalar(-near).add(this.s.set((x0 + x1) / 2, 0.5, (z0 + z1) / 2));
    const t = clamp01((this.after - wait) / 0.9);
    this.camera.position.lerp(this.focus, t * t * (3 - 2 * t));
  }

  private lookOf(c: Crew, now: number): number { return this.secret(this.sim!) && now >= c.revealUntil ? MYSTERY : c.look; }

  private updateActors(sim: Sim, now: number, dt: number): void {
    for (const c of sim.crews) {
      const want = this.crewPose(sim, c, now), pose = this.poses[c.index];
      // Quick, but never a jump cut. Everyone in the crew reads the same numbers.
      const k = dt > 0 ? 1 - Math.exp(-42 * dt) : 1;
      for (const f of ['armUp', 'armForward', 'mouth', 'eyes', 'droop'] as const) pose[f] = lerp(pose[f], want[f], k);
      pose.blink = want.blink; pose.bob = want.bob; pose.jump = want.jump;
      const look = this.lookOf(c, now);
      const doomed = now < c.teeterUntil ? sim.wouldFall(c.index) : [];
      for (const b of c.clones) this.updateActor(sim, c, b, pose, look, now, dt, doomed.includes(b.id));
      for (const b of c.falling) this.updateActor(sim, c, b, pose, look, now, dt, false);
    }
    for (const [id, a] of this.actors) if (a.seen !== this.frameNo) { this.actors.delete(id); this.landTimes.delete(id); }
  }

  /** One pose for the whole crew. Nobody in it ever thinks for themselves. */
  private crewPose(sim: Sim, c: Crew, now: number): CrewPose {
    const t = this.time;
    // In Copycat everyone breathes and blinks together, or the rhythm would give a crew away.
    const beat = this.secret(sim) ? 0 : c.index;
    const p = calm();
    p.armUp = 0.1 + Math.sin(t * 3 + beat) * 0.04;
    p.blink = (t + beat * 0.7) % 3.4 < 0.11 ? 1 : 0;
    p.bob = Math.sin(t * 4.6 + beat * 1.4);
    const newest = c.clones[c.clones.length - 1];
    if (now < c.cheerUntil) {
      p.armUp = 0.95 + Math.sin(t * 22) * 0.1; p.mouth = 0.75; p.blink = 0;
      p.jump = Math.abs(Math.sin(t * 7.5)) * (this.opts.reducedMotion ? 0.08 : 0.26);
    } else if (now < c.frozenUntil) { p.armUp = 0.9; p.mouth = 1; p.eyes = 1.2; p.blink = 0; p.bob = 0; }
    else if (now < c.shoveUntil + 4 && c.shoveStart > 0) { p.armForward = 1; p.mouth = 0.35; p.blink = 0; }
    else if (c.clones.some((b) => b.motion.kind === 'shoved' && now < b.motion.end + 5)) { p.armUp = 0.7; p.mouth = 0.9; p.eyes = 1.12; p.blink = 0; }
    else if (now < c.teeterUntil) { p.armUp = 0.62 + Math.sin(t * 36) * 0.38; p.mouth = 0.85; p.eyes = 1.12; p.blink = 0; }
    else if (sim.over && !sim.winners.includes(c.index) && sim.winners.length) { p.armUp = 0; p.droop = 1; p.mouth = 0.1; p.bob *= 0.4; }
    else if (c.aiming) { p.armUp = 0.82; p.mouth = 0.45; }
    else if (newest && now < newest.setAt && c.clones.length > 1) { p.armUp = 0.92; p.mouth = 0.6; p.blink = 0; }
    return p;
  }

  private updateActor(sim: Sim, c: Crew, b: Clone, pose: CrewPose, look: number, now: number, dt: number, doomed: boolean): void {
    let a = this.actors.get(b.id);
    const m = b.motion;
    if (!a) {
      a = { toy: new Toy(look), x: this.wx(m.fx), z: this.wz(m.fy), sx: 0, sz: 0, motion: null, from: 0, yaw: YAW[b.facing], sq: 0, sv: 0, lean: 0, lv: 0, squish: 0, landed: true, seen: 0, wasGhost: false };
      this.actors.set(b.id, a);
    }
    a.seen = this.frameNo;
    // Online the same motion comes again as a new object, sometimes a tick or two off.
    const was = a.motion;
    if (!was || (was !== m && (was.kind !== m.kind || was.tx !== m.tx || was.ty !== m.ty || Math.abs(was.start - m.start) > 5))) {
      // News from another machine arrives when the hop is already half over. Play it from here, a bit quicker, instead of jumping.
      a.from = now - m.start > 1.6 && m.kind !== 'idle' && a.motion ? now : m.start;
      a.motion = m; a.sx = a.x; a.sz = a.z; a.landed = false;
      if (m.kind === 'spawn' && m.fx === m.tx && m.fy === m.ty) { a.sx = this.wx(m.tx); a.sz = this.wz(m.ty); }
    }
    const from = Math.max(a.from, m.start), t = clamp01((now - from) / Math.max(1, m.end - from, a.from > m.start ? 5 : 1));
    const tx = this.wx(m.tx), tz = this.wz(m.ty), arc = Math.sin(Math.PI * t);
    let y = 0, grow = 1, roll = 0, spin = 0, turn = YAW[b.facing];
    const back = m.kind === 'spawn' && b.protectedUntil > 0;
    let ghost = now < b.setAt && !(m.kind === 'spawn' && b.born === 0);
    let ended = t >= 1;
    a.squish *= Math.exp(-16 * dt);
    if (m.kind === 'hop' || m.kind === 'shoved' || m.kind === 'slide' || m.kind === 'belt' || m.kind === 'spawn') {
      const k = m.kind === 'slide' || m.kind === 'belt' ? t : m.kind === 'spawn' ? easeOut(clamp01(t * 2)) : easeOut(t);
      a.x = lerp(a.sx, tx, k); a.z = lerp(a.sz, tz, k);
      if (m.kind === 'hop') y = arc * 0.36;
      else if (m.kind === 'shoved') { y = arc * 0.22; roll = -arc * 0.62; }
      else if (back) { const g = clamp01((now - from) / 17); y = 6 * (1 - g * g); ended = g >= 1; }
      else if (m.kind === 'spawn') {
        // Squeezed out of the parent like toothpaste, then plop.
        const g = clamp01((now - from) / 17);
        grow = g < 1 ? 0.3 + 0.7 * easeOut(g) * (1 + Math.sin(g * Math.PI) * 0.22) : 1;
        y = Math.sin(Math.PI * clamp01(g)) * (m.fx === m.tx && m.fy === m.ty ? 0.5 : 0.34);
        ended = g >= 1;
      }
      if (ended && !a.landed) {
        a.landed = true;
        if (m.kind === 'shoved') a.lv = -5;
        if (m.kind !== 'belt' && m.kind !== 'slide') {
          a.sv = back ? -7.5 : -5.4;
          this.floor!.press(b.x, b.y);
          if (back) this.burst(a.x, 0.1, a.z, 12, [this.secret(sim) ? PALETTE.copycat : CREWS[c.look].color, '#ffffff'], 2.8, 0.06);
        }
      }
    } else if (m.kind === 'bump') {
      const k = easeOut(clamp01(t * 2)), into = arc * 0.17;
      a.x = lerp(a.sx, tx, k) + DX[m.dir] * into;
      a.z = lerp(a.sz, tz, k) + DY[m.dir] * into;
      a.squish = Math.max(a.squish, arc);
      if (!a.landed && t > 0.4) { a.landed = true; a.sv = 2.6; }
    } else if (m.kind === 'fall') {
      // Hop out with everyone else, hang there for a moment, then go.
      const s = (now - from) / 60, hop = sim.rules.hopTime, hang = 0.24;
      const over = m.fx !== m.tx || m.fy !== m.ty;
      const k = over ? easeOut(clamp01(s / hop)) : 1;
      a.x = lerp(a.sx, tx, k); a.z = lerp(a.sz, tz, k);
      y = over ? Math.sin(Math.PI * clamp01(s / hop) * 0.6) * 0.36 : 0;
      const f = s - (over ? hop + hang : 0.09);
      if (f > 0) { y -= 0.5 * 26 * f * f; spin = f * 2.4; roll = f * 1.1; }
      else if (over && s > hop) { y += Math.sin((s - hop) * 34) * 0.015; roll = Math.sin(s * 52) * 0.05; }
    }
    if (a.wasGhost && !ghost && m.kind !== 'fall') { a.sv = 3.4; this.burst(a.x, 0.7, a.z, 6, ['#ffffff'], 2.4, 0.04); }
    a.wasGhost = ghost;
    if (ghost) this.crowd.ghostOpacity(look, 0.34 + 0.3 * clamp01((now - b.born) / Math.max(1, b.setAt - b.born)));
    // Freshly back and safe: flickers between see-through and solid.
    if (!ghost && now < b.protectedUntil && !back) ghost = Math.floor(now / 7) % 2 === 0;
    else if (back && ended && now < b.protectedUntil) ghost = this.opts.reducedMotion ? true : Math.floor(now / 7) % 2 === 0;
    const { inner, root } = a.toy;
    if (now < c.shoveUntil && c.shoveStart > 0 && m.kind !== 'fall') {
      const k = Math.sin(Math.PI * clamp01((now - c.shoveStart) / Math.max(1, c.shoveUntil - c.shoveStart)));
      inner.position.set(DX[b.facing] * k * 0.26, 0, DY[b.facing] * k * 0.26);
      roll += k * 0.2;
    } else inner.position.set(0, 0, 0);
    if (m.kind !== 'fall') y += pose.jump;
    // Squash and stretch.
    a.sv += (-a.sq * 520 - a.sv * 20) * dt;
    a.sq = Math.max(-0.32, Math.min(0.28, a.sq + a.sv * dt));
    const stretch = m.kind === 'hop' && t < 1 ? arc * 0.1 : pose.jump * 0.25;
    const tall = a.sq + stretch - pose.droop * 0.07;
    const sy = (1 + tall + pose.bob * 0.012 + a.squish * 0.1) * grow, sxz = (1 - tall * 0.55 - pose.bob * 0.007) * grow;
    inner.scale.set(sxz * (1 + a.squish * 0.13), sy, sxz * (1 - a.squish * 0.24));
    // Shock and joy are for the camera: a crew facing away turns round, all of it.
    if (now < c.cheerUntil || (now < c.frozenUntil && b.facing === 3)) turn = 0;
    let dy = turn - a.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    a.yaw += dy * (1 - Math.exp(-30 * dt));
    const lean = doomed ? 0.26 + Math.sin(this.time * 30) * 0.16 : pose.droop * 0.12;
    a.lv += ((lean - a.lean) * 420 - a.lv * (doomed ? 30 : 15)) * dt;
    a.lean += a.lv * dt;
    const tip = (m.kind === 'hop' && t < 1 ? 0.17 : m.kind === 'slide' ? -0.18 : 0) + a.lean + roll;
    const ground = m.kind === 'fall' ? null : this.floor!.height(b.x, b.y);
    root.position.set(a.x, y + (ground ?? 0), a.z);
    root.rotation.set(DY[b.facing] * tip - TILT, 0, -DX[b.facing] * tip);
    inner.rotation.set(0, a.yaw + spin, 0);
    a.toy.pose(pose);
    a.toy.step(m.kind === 'hop' && t < 1 ? arc * 0.9 : 0);
    if (root.position.y > -7) this.crowd.add(a.toy, look, ghost, ground);
  }

  private updatePlates(sim: Sim, dt: number): void {
    for (const p of sim.patterns) if (!this.plates.has(p.id)) this.plates.set(p.id, { cells: p.cells.map((c) => ({ x: c.x, y: c.y })), age: 0, height: 0 });
    let n = 0, k = 0;
    const column = (x: number, y: number, w: number, h: number, power: number, done: number) => {
      if (k >= MAX_COLUMNS) return;
      this.columnMesh.setMatrixAt(k, this.m4.makeScale(w, h, w).setPosition(this.wx(x), 0.03, this.wz(y)));
      this.columnInfo.setXYZ(k++, h, power, done);
    };
    for (const [id, v] of this.plates) {
      const p = sim.patterns.find((q) => q.id === id);
      if (!p) { this.plates.delete(id); continue; }
      v.age += dt;
      // Light climbs while the pattern is held, and drains fast when someone steps off.
      v.height = p.holder !== null ? Math.max(0.04, p.progress * 1.75) : Math.max(0, v.height - dt * 9);
      v.cells.forEach((c, i) => {
        if (n >= MAX_PLATES) return;
        const g = clamp01((v.age - i * 0.05) / 0.3), pop = g < 1 ? easeOut(g) * (1 + Math.sin(g * Math.PI) * 0.35) : 1;
        const beat = 1 + Math.sin(this.time * 4) * (p.holder === null ? 0.025 : 0);
        const s = Math.max(0.001, pop * beat), x = this.wx(c.x), z = this.wz(c.y), y = this.floor!.height(c.x, c.y) ?? 0;
        this.plateMesh.setMatrixAt(n, this.m4.makeScale(s, 1, s).setPosition(x, y + 0.015, z));
        this.frameMesh.setMatrixAt(n, this.m4.setPosition(x, y + 0.034, z));
        const halo = pop * (1.0 + 0.03 * Math.sin(this.time * 4));
        this.haloMesh.setMatrixAt(n++, this.m4.makeScale(halo, 1, halo).setPosition(x, y + 0.012, z));
        if (v.height > 0) column(c.x, c.y, 1, v.height, 1, 0);
      });
    }
    this.beams = this.beams.filter((b) => (b.age += dt) < 0.95);
    for (const b of this.beams) {
      const t = b.age / 0.95, up = easeOut(clamp01(b.age / 0.3)), thin = 1 - 0.55 * clamp01((t - 0.6) / 0.4);
      column(b.x, b.y, thin, 1.75 + up * 1.9 + t * 0.6, 1 - clamp01((t - 0.45) / 0.55), 1);
    }
    for (const m of [this.plateMesh, this.haloMesh, this.frameMesh]) { m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; }
    this.columnMesh.count = k;
    this.columnMesh.visible = k > 0;
    this.columnMesh.instanceMatrix.needsUpdate = this.columnInfo.needsUpdate = true;
  }

  /** Coloured pads show where each body just was: that is what makes a crew's move easy to read. */
  private updatePads(sim: Sim, dt: number): void {
    const hidden = this.secret(sim);
    for (const c of sim.crews) for (const b of c.clones) {
      const m = b.motion;
      if (this.landTimes.get(b.id) === m.start) continue;
      this.landTimes.set(b.id, m.start);
      const fresh = m.kind === 'spawn';
      if (!fresh && m.fx === m.tx && m.fy === m.ty) continue;
      if ((fresh && b.born === 0) || m.kind === 'belt') continue;
      // A new clone stands on its own pad until it has set; everyone else leaves one behind.
      const x = fresh ? m.tx : m.fx, y = fresh ? m.ty : m.fy;
      if (!sim.grid.isFloor(x, y)) continue;
      const old = this.pads.findIndex((p) => p.x === x && p.y === y);
      if (old >= 0) this.pads.splice(old, 1);
      if (this.pads.length >= MAX_PADS) this.pads.shift();
      this.pads.push({ x, y, life: fresh ? 0.62 : 0.34, c: new THREE.Color(hidden && this.sim!.tick >= c.revealUntil ? SECRET_PAD : CREWS[c.look].pad) });
    }
    let n = 0;
    this.pads = this.pads.filter((p) => (p.life -= dt) > 0);
    for (const p of this.pads) {
      const y = this.floor!.height(p.x, p.y);
      if (y === null || sim.patterns.some((q) => q.cells.some((c) => c.x === p.x && c.y === p.y))) continue;
      const s = easeOut(clamp01(p.life / 0.16));
      this.padMesh.setMatrixAt(n, this.m4.makeScale(s, 1, s).setPosition(this.wx(p.x), y + 0.012, this.wz(p.y)));
      this.padMesh.setColorAt(n++, p.c);
    }
    this.padMesh.count = n;
    this.padMesh.visible = n > 0;
    this.padMesh.instanceMatrix.needsUpdate = true;
    if (this.padMesh.instanceColor) this.padMesh.instanceColor.needsUpdate = true;
  }

  private updateMarkers(sim: Sim): void {
    const secret = this.secret(sim);
    sim.crews.forEach((c, i) => {
      const ring = this.rings[i], newest = c.clones[c.clones.length - 1], g = this.ghosts[i];
      if (!ring) return;
      const a = newest && this.actors.get(newest.id);
      const chargeable = sim.options.mode !== 'last' && c.budget > 0 && c.clones.length < sim.rules.maxClones;
      // The ring would tell who belongs together, so Copycat goes without.
      ring.visible = !!a && chargeable && !secret && !sim.over;
      if (a && ring.visible) {
        const beat = Math.sin(this.time * 9);
        ring.position.set(a.x, (this.floor!.height(newest.x, newest.y) ?? 0) + 0.04, a.z);
        const u = ring.material.uniforms;
        u.fill.value = c.charge;
        u.color.value.set(RING[c.look]);
        u.glow.value = c.ready ? 0.22 + 0.22 * beat : 0;
        ring.scale.setScalar(c.ready ? 1.04 + beat * 0.035 : 0.97);
      }
      if (!c.ghost || !c.aiming || !c.ready) return;
      const look = secret ? MYSTERY : c.look, s = 0.95 + Math.sin(this.time * 10) * 0.035;
      this.crowd.ghostOpacity(look, 0.42);
      g.root.position.set(this.wx(c.ghost.x), 0, this.wz(c.ghost.y));
      g.inner.rotation.y = YAW[c.facing];
      g.pose({ armUp: 0.9, armForward: 0, mouth: 0.45, eyes: 1, blink: 0 });
      g.inner.scale.setScalar(s);
      this.crowd.add(g, look, true, this.floor!.height(c.ghost.x, c.ghost.y));
    });
    for (let i = sim.crews.length; i < 4; i++) this.rings[i].visible = false;
  }

  /** Echo Deck: an arrow over the head tells which hop each late copier will do next. */
  private updateArrows(sim: Sim): void {
    let n = 0;
    for (const c of sim.crews) for (const b of c.clones) {
      const a = b.onStripe && b.echo !== null && !sim.over ? this.actors.get(b.id) : null;
      if (!a || n >= 24) continue;
      const d = b.echo!, bob = Math.sin(this.time * 7) * 0.05;
      this.arrowMesh.setMatrixAt(n++, this.m4.compose(
        this.v.set(a.x + DX[d] * bob, a.toy.root.position.y + 1.62, a.z + DY[d] * bob),
        this.q.setFromEuler(this.e.set(0, [0, -Math.PI / 2, Math.PI, Math.PI / 2][d], 0)), this.s.setScalar(1)));
    }
    this.arrowMesh.count = n;
    this.arrowMesh.visible = n > 0;
    this.arrowMesh.instanceMatrix.needsUpdate = true;
  }

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  private updateBits(dt: number): void {
    let n = 0;
    this.bits = this.bits.filter((b) => (b.life += dt) < b.max);
    for (const b of this.bits) {
      b.vy -= 14 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const k = 1 - b.life / b.max;
      this.bitMesh.setMatrixAt(n, this.m4.compose(this.v.set(b.x, b.y, b.z), this.q.setFromEuler(this.e.set(b.spin + b.life * 9, b.spin, 0)), this.s.setScalar(b.size * Math.min(1, k * 2))));
      this.bitMesh.setColorAt(n++, b.c);
    }
    this.bitMesh.count = n;
    this.bitMesh.visible = n > 0;
    this.bitMesh.instanceMatrix.needsUpdate = true;
    if (this.bitMesh.instanceColor) this.bitMesh.instanceColor.needsUpdate = true;
  }

  /** Where a tile is on the screen, in CSS pixels. For score pop-ups and tutorial pointers. */
  toScreen(x: number, y: number, height = 0.6): { x: number; y: number } {
    if (!this.sim) return { x: 0, y: 0 };
    const p = new THREE.Vector3(this.wx(x), height, this.wz(y)).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight };
  }

  /** A still of one toy for menus, as an image URL with a see-through background. Kept, so asking again is free. */
  portrait(look: number, size = 256, pose: Partial<Pose> = {}, yaw = 0.35): string {
    const key = JSON.stringify([look, size, pose, yaw]);
    const have = this.portraits.get(key);
    if (have) return have;
    const scene = new THREE.Scene();
    scene.environment = this.scene.environment;
    scene.environmentIntensity = AMBIENT;
    const light = new THREE.DirectionalLight('#fff3e2', 1.9);
    light.position.set(-3, 5, 3.4);
    const toy = new Toy(look);
    toy.pose({ armUp: 0.85, armForward: 0, mouth: 0.5, eyes: 1, blink: 0, ...pose });
    toy.inner.rotation.y = yaw;
    const meshes = toy.toMeshes(this.env.texture);
    scene.add(light, meshes);
    const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
    cam.position.set(0, 1.3, 4.1);
    cam.lookAt(0, 0.73, 0);
    const old = this.renderer.getSize(new THREE.Vector2()), ratio = this.renderer.getPixelRatio();
    // Drawn double and scaled down, for clean edges.
    const big = Math.min(2048, size * 2);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(big, big, false);
    this.renderer.setClearColor(0, 0);
    this.renderer.render(scene, cam);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.canvas, 0, 0, size, size);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(old.x, old.y, false);
    // Put the game picture back once, however many portraits were asked for in a row.
    if (this.sim && !this.redraw) { this.redraw = true; queueMicrotask(() => { this.redraw = false; this.draw(); }); }
    const url = c.toDataURL();
    this.portraits.set(key, url);
    return url;
  }
}

function calm(): CrewPose { return { armUp: 0.1, armForward: 0, mouth: 0, eyes: 1, blink: 0, bob: 0, jump: 0, droop: 0 }; }

/** A chunky arrow lying flat, white rim around ink. */
function arrowGeometry(): THREE.BufferGeometry {
  const outline = (o: number): THREE.Shape => {
    const s = new THREE.Shape(), k = o * 1.5;
    s.moveTo(-0.24 - o, -0.095 - o); s.lineTo(0.0 - o * 0.2, -0.095 - o); s.lineTo(0.0 - o * 0.2, -0.24 - k); s.lineTo(0.28 + k, 0);
    s.lineTo(0.0 - o * 0.2, 0.24 + k); s.lineTo(0.0 - o * 0.2, 0.095 + o); s.lineTo(-0.24 - o, 0.095 + o); s.closePath();
    return s;
  };
  const parts = [new THREE.ShapeGeometry(outline(0.06)), new THREE.ShapeGeometry(outline(0)).translate(0, 0, 0.02)];
  const pos: number[] = [], col: number[] = [];
  parts.forEach((g, i) => {
    const p = g.toNonIndexed().rotateX(-Math.PI / 2).getAttribute('position'), c = new THREE.Color(i ? '#6a2ee6' : '#ffffff');
    for (let k = 0; k < p.count; k++) { pos.push(p.getX(k), p.getY(k), p.getZ(k)); col.push(c.r, c.g, c.b); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
