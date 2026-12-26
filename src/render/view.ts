import * as THREE from 'three';
import { CREWS, PALETTE } from '../config';
import type { Sim } from '../sim/sim';
import type { Clone, Crew, Dir, SimEvent, Tile } from '../sim/types';
import { DX, DY } from '../sim/types';
import { canvasTexture, roundedBox, studioEnvironment } from './stage';
import { MYSTERY, Toy } from './toy';
import type { Pose } from './toy';

const TILE_TOP = 0;
const CAP = 0.24;
const PILLAR = 2.6;
/** Yaw for each direction. Sideways is a little less than a quarter turn, so faces stay readable. */
const YAW: Record<Dir, number> = { 0: 1.18, 1: 0, 2: -1.18, 3: Math.PI };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));

interface Actor {
  toy: Toy;
  x: number; z: number; y: number;
  sx: number; sz: number;
  motion: unknown;
  yaw: number;
  /** Squash spring: 0 at rest, negative is flat. */
  sq: number; sv: number;
  landed: boolean;
  seen: number;
  lean: number;
}
interface Bit { life: number; max: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; g: number; spin: number; c: THREE.Color }
interface Beam { mesh: THREE.Mesh; age: number }
interface TileLook { y: number; vy: number; tilt: number; pop: number }

export interface ViewOptions { quality?: 'high' | 'low'; reducedMotion?: boolean }

/** Draws a match. It only reads the Sim; nothing in here can change the game. */
export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(27, 16 / 9, 0.5, 120);
  private sim: Sim | null = null;
  private world = new THREE.Group();
  private actors = new Map<number, Actor>();
  private spare: Toy[] = [];
  private caps!: THREE.InstancedMesh;
  private pillars!: THREE.InstancedMesh;
  private walls!: THREE.InstancedMesh;
  private capIndex: number[] = [];
  private wallIndex: number[] = [];
  private tileLooks: TileLook[] = [];
  private decals = new Map<number, THREE.Mesh>();
  private bleeds: { mesh: THREE.Mesh; tile: number; wall: number }[] = [];
  private plates = new Map<number, { group: THREE.Group; fills: THREE.Mesh[]; age: number }>();
  private pads: { mesh: THREE.Mesh; life: number }[] = [];
  private beams: Beam[] = [];
  private bits: Bit[] = [];
  private bitMesh: THREE.InstancedMesh;
  private rings: THREE.Mesh[] = [];
  private ghosts: Toy[] = [];
  private arrows: THREE.Mesh[] = [];
  private beltTex: THREE.Texture;
  private crackTex: THREE.Texture[];
  private stripeTex: THREE.Texture;
  private bleedTex: THREE.Texture;
  private key: THREE.DirectionalLight;
  private shakeAmount = 0;
  private time = 0;
  private camBase = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private landTimes = new Map<number, number>();
  private geo = {
    cap: roundedBox(0.965, CAP, 0.965, 0.05), pillar: new THREE.BoxGeometry(0.87, PILLAR, 0.87), wall: roundedBox(0.93, 0.74, 0.93, 0.1, 5),
    plane: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), beam: new THREE.BoxGeometry(0.72, 1, 0.72).translate(0, 0.5, 0),
    bit: new THREE.IcosahedronGeometry(1, 1), ring: new THREE.RingGeometry(0.37, 0.46, 48, 1).rotateX(-Math.PI / 2),
    arrow: (() => {
      const s = new THREE.Shape();
      s.moveTo(-0.17, -0.1); s.lineTo(0.02, -0.1); s.lineTo(0.02, -0.22); s.lineTo(0.25, 0); s.lineTo(0.02, 0.22); s.lineTo(0.02, 0.1); s.lineTo(-0.17, 0.1); s.closePath();
      return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
    })(),
  };
  private mat = {
    cap: new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.4 }),
    pillar: new THREE.MeshStandardMaterial({ color: PALETTE.pillar, roughness: 0.75, envMapIntensity: 0.6 }),
    wall: new THREE.MeshPhysicalMaterial({ color: PALETTE.wall, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.6 }),
    plate: new THREE.MeshBasicMaterial({ color: PALETTE.plate, toneMapped: false }),
    beam: new THREE.MeshBasicMaterial({ color: '#7dffc0', transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }),
  };

  constructor(readonly canvas: HTMLCanvasElement, private opts: ViewOptions = {}) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.environment = studioEnvironment(this.renderer);
    this.key = new THREE.DirectionalLight('#fff4e4', 2.75);
    this.key.position.set(-7.5, 12, 5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 1, far: 32 });
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.025;
    this.key.shadow.radius = 5;
    this.scene.add(this.key, this.world);
    this.bitMesh = new THREE.InstancedMesh(this.geo.bit, new THREE.MeshStandardMaterial({ roughness: 0.35 }), 420);
    this.bitMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(420 * 3), 3);
    this.bitMesh.frustumCulled = false;
    this.bitMesh.count = 0;
    this.scene.add(this.bitMesh);
    this.beltTex = canvasTexture(128, (g, s) => {
      g.fillStyle = '#3a3d55'; g.fillRect(0, 0, s, s);
      g.strokeStyle = '#ffd21f'; g.lineWidth = s * 0.13; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s * 0.36, s * 0.24); g.lineTo(s * 0.64, s * 0.5); g.lineTo(s * 0.36, s * 0.76); g.stroke();
    });
    this.beltTex.wrapS = THREE.RepeatWrapping;
    this.stripeTex = canvasTexture(256, (g, s) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
      g.strokeStyle = '#7a4bff'; g.lineWidth = s * 0.125;
      for (let i = -4; i < 8; i++) { g.beginPath(); g.moveTo(i * s * 0.25, s * 1.1); g.lineTo((i + 1.2) * s * 0.25 + s * 0.9, -s * 0.1); g.stroke(); }
    });
    this.crackTex = [1, 2, 3].map((n) => canvasTexture(256, (g, s) => {
      g.strokeStyle = 'rgba(70,45,90,.8)'; g.lineCap = 'round';
      for (let i = 0; i < 2 + n * 3; i++) {
        let a = (i / (2 + n * 3)) * Math.PI * 2 + n, x = s / 2 + Math.cos(a) * 6, y = s / 2 + Math.sin(a) * 6;
        g.lineWidth = 3 + n * 2;
        g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 2 + n; k++) { a += Math.sin(i * 7.3 + k * 3.1) * 0.8; x += Math.cos(a) * s * 0.13; y += Math.sin(a) * s * 0.13; g.lineTo(x, y); }
        g.stroke();
      }
    }));
    this.bleedTex = canvasTexture(64, (g, s) => {
      const r = g.createLinearGradient(0, 0, s, 0);
      r.addColorStop(0, 'rgba(255,90,54,.26)'); r.addColorStop(0.45, 'rgba(255,90,54,.07)'); r.addColorStop(1, 'rgba(255,90,54,0)');
      g.fillStyle = r; g.fillRect(0, 0, s, s);
    });
    this.resize();
  }

  // ---- Setting up ---------------------------------------------------------------
  load(sim: Sim): void {
    this.sim = sim;
    for (const a of this.actors.values()) { a.toy.root.removeFromParent(); this.spare.push(a.toy); }
    this.actors.clear();
    for (const g of this.ghosts) g.root.removeFromParent();
    this.world.removeFromParent();
    this.world.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.plates.clear(); this.pads = []; this.beams = []; this.bits = []; this.decals.clear(); this.bleeds = []; this.arrows = []; this.landTimes.clear();
    this.scene.background = new THREE.Color(sim.options.arena.background);
    this.buildFloor(sim);
    this.rings = sim.crews.map((c) => {
      const m = new THREE.Mesh(this.geo.ring, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, toneMapped: false,
        uniforms: { fill: { value: 0 }, color: { value: new THREE.Color(CREWS[c.look].pad) }, glow: { value: 0 } },
        vertexShader: 'varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: `uniform float fill; uniform float glow; uniform vec3 color; varying vec2 p;
          void main(){ float a = atan(p.x, -p.y) / 6.28318 ; if (a < 0.) a += 1.;
            float on = step(a, fill); vec3 c = mix(vec3(.08,.09,.16), mix(color, vec3(1.), glow), on);
            gl_FragColor = vec4(c, mix(.22, 1., on));
            #include <colorspace_fragment>
          }`,
      }));
      m.renderOrder = 3;
      this.world.add(m);
      return m;
    });
    this.ghosts = sim.crews.map((c) => { const t = new Toy(c.look); t.setLook(c.look, true); t.root.visible = false; this.world.add(t.root); return t; });
    this.frame();
  }

  private wx(x: number): number { return x - (this.sim!.grid.w - 1) / 2; }
  private wz(y: number): number { return y - (this.sim!.grid.h - 1) / 2; }

  private buildFloor(sim: Sim): void {
    const g = sim.grid;
    const solid: number[] = [], walls: number[] = [];
    g.tiles.forEach((t, i) => { if (t.kind !== 'hole') solid.push(i); if (t.kind === 'wall') walls.push(i); });
    this.capIndex = solid;
    this.wallIndex = walls;
    this.tileLooks = g.tiles.map(() => ({ y: 0, vy: 0, tilt: 0, pop: 0 }));
    this.caps = new THREE.InstancedMesh(this.geo.cap, this.mat.cap, solid.length);
    this.pillars = new THREE.InstancedMesh(this.geo.pillar, this.mat.pillar, solid.length);
    this.walls = new THREE.InstancedMesh(this.geo.wall, this.mat.wall, walls.length);
    for (const m of [this.caps, this.pillars, this.walls]) { m.castShadow = m !== this.pillars; m.receiveShadow = true; m.frustumCulled = false; this.world.add(m); }
    const tone: Partial<Record<Tile['kind'], string>> = { ice: '#a5e4fb', crumble: '#e9d6bf', belt: '#8b8fae', stripe: '#ffffff' };
    solid.forEach((i, n) => this.caps.setColorAt(n, new THREE.Color(tone[g.tiles[i].kind] ?? PALETTE.tile)));
    const decal = (i: number, tex: THREE.Texture | null, size: number, extra: THREE.MeshPhysicalMaterialParameters = {}) => {
      const m = new THREE.Mesh(this.geo.plane, new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.4, clearcoat: 0.3, envMapIntensity: 0.42, ...extra }));
      m.scale.setScalar(size);
      m.receiveShadow = true;
      m.position.set(this.wx(i % g.w), 0.006, this.wz(Math.floor(i / g.w)));
      this.world.add(m);
      this.decals.set(i, m);
      return m;
    };
    g.tiles.forEach((t, i) => {
      if (t.kind === 'belt') decal(i, this.beltTex, 0.84).rotation.y = [0, -Math.PI / 2, Math.PI, Math.PI / 2][t.dir];
      if (t.kind === 'stripe') decal(i, this.stripeTex, 0.84);
      if (t.kind === 'ice') decal(i, null, 0.86, { color: '#d4f4ff', roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.1 });
      if (t.kind === 'crumble') { const m = decal(i, this.crackTex[0], 0.9, { transparent: true, depthWrite: false }); m.visible = false; }
    });
    // Orange walls tint the tiles beside them, as in the concept pictures.
    for (const i of walls) for (let d = 0; d < 4; d++) {
      const x = (i % g.w) + DX[d], y = Math.floor(i / g.w) + DY[d];
      const t = g.at(x, y);
      if (!t || t.kind === 'hole' || t.kind === 'wall') continue;
      const m = new THREE.Mesh(this.geo.plane, new THREE.MeshBasicMaterial({ map: this.bleedTex, transparent: true, depthWrite: false }));
      m.position.set(this.wx(x), 0.012, this.wz(y));
      m.rotation.y = [0, -Math.PI / 2, Math.PI, Math.PI / 2][d];
      m.scale.setScalar(0.95);
      this.world.add(m);
      this.bleeds.push({ mesh: m, tile: y * g.w + x, wall: i });
    }
    if (g.glassX !== null) this.buildGlass(sim);
    this.placeTiles(0);
  }

  private buildGlass(sim: Sim): void {
    const g = sim.grid, x = this.wx(g.glassX!) - 0.5;
    const frame = new THREE.MeshPhysicalMaterial({ color: '#f4f3f0', roughness: 0.3, clearcoat: 0.6, envMapIntensity: 0.7 });
    const pane = new THREE.MeshPhysicalMaterial({ color: '#b9ecfa', roughness: 0.02, transparent: true, opacity: 0.3, envMapIntensity: 1.6, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
    const H = 1.25;
    let y = 0;
    while (y < g.h) {
      if (!g.hasGlass(y)) { y++; continue; }
      let end = y;
      while (end < g.h && g.hasGlass(end)) end++;
      const len = end - y, z = this.wz(y) - 0.5 + len / 2;
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.03, H, len - 0.12), pane);
      p.position.set(x, H / 2, z);
      p.renderOrder = 4;
      this.world.add(p);
      const bar = (h: number, d: number, py: number, pz: number) => {
        const m = new THREE.Mesh(roundedBox(0.12, h, d, 0.04, 2), frame);
        m.position.set(x, py, pz);
        m.castShadow = m.receiveShadow = true;
        this.world.add(m);
      };
      bar(0.12, len, H, z);
      bar(H + 0.06, 0.12, H / 2 + 0.03, z - len / 2 + 0.06);
      bar(H + 0.06, 0.12, H / 2 + 0.03, z + len / 2 - 0.06);
      y = end;
    }
  }

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  private placeTiles(dt: number): void {
    const g = this.sim!.grid;
    const set = (m: THREE.InstancedMesh, n: number, i: number, dy: number) => {
      const l = this.tileLooks[i];
      const t = g.tiles[i];
      const shake = t.state === 'shaking' ? 0.035 : 0;
      this.e.set(l.tilt * 0.6 + Math.sin(this.time * 61 + i) * shake, 0, l.tilt + Math.cos(this.time * 53 + i * 2) * shake);
      this.v.set(this.wx(i % g.w), dy + l.y, this.wz(Math.floor(i / g.w)));
      m.setMatrixAt(n, this.m4.compose(this.v, this.q.setFromEuler(this.e), this.s.setScalar(l.y < -14 ? 0.0001 : 1)));
    };
    g.tiles.forEach((t, i) => {
      const l = this.tileLooks[i];
      if (t.kind === 'hole') return;
      if (t.state === 'gone') { l.vy -= 26 * dt; l.y = Math.max(-15, l.y + l.vy * dt); l.tilt += dt * 0.5; }
      else {
        if (l.y < -4) l.y = -4;
        l.tilt = 0;
        // Spring back to level; landings press a tile down a touch.
        l.vy += (-l.y * 420 - l.vy * 26) * dt;
        l.y += l.vy * dt;
      }
      const d = this.decals.get(i);
      if (d) {
        d.position.y = l.y + 0.006;
        d.visible = l.y > -6;
        if (t.kind === 'crumble') {
          const lost = this.sim!.rules.crumbleHits - t.hp;
          d.visible = lost > 0 && t.hp >= 0;
          if (d.visible) (d.material as THREE.MeshPhysicalMaterial).map = this.crackTex[Math.min(2, Math.ceil((lost / this.sim!.rules.crumbleHits) * 3) - 1)];
        }
      }
    });
    this.capIndex.forEach((i, n) => { set(this.caps, n, i, TILE_TOP - CAP / 2); set(this.pillars, n, i, -CAP - PILLAR / 2 + 0.02); });
    this.wallIndex.forEach((i, n) => set(this.walls, n, i, 0.37));
    for (const b of this.bleeds) { b.mesh.visible = this.tileLooks[b.tile].y > -0.3 && this.tileLooks[b.wall].y > -0.3; b.mesh.position.y = this.tileLooks[b.tile].y + 0.012; }
    this.caps.instanceMatrix.needsUpdate = this.pillars.instanceMatrix.needsUpdate = this.walls.instanceMatrix.needsUpdate = true;
  }

  // ---- Camera ---------------------------------------------------------------------
  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.opts.quality === 'low' ? 1 : 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.sim) this.frame();
  }
  setQuality(q: 'high' | 'low'): void {
    this.opts.quality = q;
    this.key.shadow.mapSize.setScalar(q === 'low' ? 1024 : 2048);
    this.key.shadow.map?.dispose();
    (this.key.shadow as any).map = null;
    this.resize();
  }
  setReducedMotion(on: boolean): void { this.opts.reducedMotion = on; }

  /** Fit the whole board, with room for the score bar on top. */
  private frame(): void {
    const g = this.sim!.grid;
    const look = new THREE.Vector3(0, 0.1, 0.1);
    const dir = new THREE.Vector3(-0.06, 1.5, 1).normalize();
    const corners: THREE.Vector3[] = [];
    for (const x of [-g.w / 2, g.w / 2]) for (const z of [-g.h / 2, g.h / 2]) for (const y of [-0.45, 1.35]) corners.push(new THREE.Vector3(x, y, z));
    // Usable part of the screen: the score bar takes the top, and a sliver stays free at the bottom.
    const top = 0.79, bottom = -0.94, side = 0.95;
    for (let i = 0; i < 6; i++) {
      let lo = 5, hi = 60;
      const fit = (dist: number) => {
        this.camera.position.copy(look).addScaledVector(dir, dist);
        this.camera.lookAt(look);
        this.camera.updateMatrixWorld();
        let minY = 9, maxY = -9, maxX = 0;
        for (const c of corners) { const p = c.clone().project(this.camera); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); maxX = Math.max(maxX, Math.abs(p.x)); }
        return { minY, maxY, maxX };
      };
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2, f = fit(mid);
        if (f.maxY - f.minY > top - bottom || f.maxX > side) lo = mid; else hi = mid;
      }
      const f = fit(hi);
      look.z += ((top + bottom) / 2 - (f.maxY + f.minY) / 2) * hi * 0.3;
    }
    this.camBase.copy(this.camera.position);
    this.camLook.copy(look);
  }

  // ---- Reacting --------------------------------------------------------------------
  onEvents(events: readonly SimEvent[]): void {
    const sim = this.sim!;
    const hide = sim.options.mode === 'copycat';
    for (const e of events) {
      if (e.type === 'bump') this.burst(this.wx(e.x) - DX[e.dir] * 0.52, 0.45, this.wz(e.y) - DY[e.dir] * 0.52, 3, ['#ffffff', '#ffffff'], 1.3, 0.05);
      else if (e.type === 'shoved') {
        const b = this.findClone(e.clone);
        if (b) this.burst(this.wx(b.x) - DX[e.dir], 0.6, this.wz(b.y) - DY[e.dir], 9, ['#ffffff', PALETTE.yellow], 3.2, 0.075);
        this.kick(0.09);
      } else if (e.type === 'fall') this.kick(0.07);
      else if (e.type === 'clone') this.burst(this.wx(e.x), 0.3, this.wz(e.y), 10, [hide ? PALETTE.copycat : CREWS[sim.crews[e.crew].look].color, '#ffffff'], 2.2, 0.06);
      else if (e.type === 'respawn') this.burst(this.wx(e.x), 0.4, this.wz(e.y), 14, [hide ? PALETTE.copycat : CREWS[sim.crews[e.crew].look].color, '#ffffff'], 2.8, 0.07);
      else if (e.type === 'slideHit') this.burst(this.wx(e.x), 0.4, this.wz(e.y), 5, ['#ffffff', '#c9f1ff'], 2, 0.05);
      else if (e.type === 'drop') this.kick(0.02);
      else if (e.type === 'lock') {
        const col = CREWS[sim.crews[e.crew].look].color;
        for (const c of e.cells) {
          this.burst(this.wx(c.x), 0.7, this.wz(c.y), 14, [col, PALETTE.plate, '#ffffff', col], 5, 0.075);
          const m = new THREE.Mesh(this.geo.beam, this.mat.beam.clone());
          m.position.set(this.wx(c.x), 0, this.wz(c.y));
          m.renderOrder = 5;
          this.world.add(m);
          this.beams.push({ mesh: m, age: 0 });
        }
        this.kick(0.14);
      } else if (e.type === 'end') for (const w of e.winners) for (const b of sim.crews[w].clones) this.burst(this.wx(b.x), 1, this.wz(b.y), 16, [CREWS[sim.crews[w].look].color, '#ffffff', PALETTE.plate, PALETTE.yellow], 6, 0.08);
    }
  }
  private kick(a: number): void { if (!this.opts.reducedMotion) this.shakeAmount = Math.min(0.22, this.shakeAmount + a); }
  private findClone(id: number): Clone | null {
    for (const c of this.sim!.crews) { const b = c.clones.find((k) => k.id === id) ?? c.falling.find((k) => k.id === id); if (b) return b; }
    return null;
  }
  private burst(x: number, y: number, z: number, n: number, colors: string[], power: number, size: number): void {
    for (let i = 0; i < n && this.bits.length < 420; i++) {
      const a = Math.random() * Math.PI * 2, p = power * (0.4 + Math.random() * 0.6);
      const b: Bit = { life: 0, max: 0.35 + Math.random() * 0.45, x, y, z, vx: Math.cos(a) * p * 0.7, vy: p * (0.5 + Math.random() * 0.7), vz: Math.sin(a) * p * 0.7, size: size * (0.6 + Math.random() * 0.8), g: 14, spin: Math.random() * 6, c: new THREE.Color(colors[i % colors.length]) };
      this.bits.push(b);
    }
  }

  // ---- Every frame --------------------------------------------------------------------
  /** `alpha` is how far we are between the last step and the next one (0..1). */
  render(alpha: number, dt: number): void {
    this.advance(alpha, dt);
    this.draw();
  }
  draw(): void { this.renderer.render(this.scene, this.camera); }
  /** Animate without drawing. Play-tests use this to skip ahead quickly. */
  advance(alpha: number, dt: number): void {
    const sim = this.sim;
    if (!sim) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const now = sim.tick + alpha;
    this.placeTiles(dt);
    // Belts creep, then lunge on the beat.
    const due = clamp01(1 - (sim.beltAt - now) / sim.ticks(sim.rules.beltEvery));
    const since = due * sim.rules.beltEvery / sim.rules.beltTime;
    this.beltTex.offset.x = -(since < 1 ? easeOut(since) : 0);
    this.updateActors(sim, now, dt);
    this.updatePlates(sim, dt);
    this.updateMarkers(sim, dt);
    this.updateBits(dt);
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * (0.35 + this.shakeAmount * 5));
    const k = this.shakeAmount;
    this.camera.position.copy(this.camBase).add(this.v.set(Math.sin(this.time * 71) * k, Math.sin(this.time * 57 + 1) * k, 0));
    this.camera.lookAt(this.camLook);
  }

  private lookOf(c: Crew, now: number): number { return this.sim!.options.mode === 'copycat' && now >= c.revealUntil && !this.sim!.over ? MYSTERY : c.look; }

  private updateActors(sim: Sim, now: number, dt: number): void {
    for (const c of sim.crews) {
      const pose = this.crewPose(c, now);
      const look = this.lookOf(c, now);
      for (const b of c.clones) this.updateActor(sim, c, b, pose, look, now, dt);
      for (const b of c.falling) this.updateActor(sim, c, b, pose, look, now, dt);
    }
    for (const [id, a] of this.actors) if (a.seen !== this.time) { a.toy.root.removeFromParent(); this.spare.push(a.toy); this.actors.delete(id); }
  }

  /** One pose for the whole crew. Nobody in it ever thinks for themselves. */
  private crewPose(c: Crew, now: number): Pose & { bob: number } {
    const t = this.time;
    const blink = (t + c.index * 0.7) % 3.4 < 0.11 ? 1 : 0;
    const p = { armUp: 0.12 + Math.sin(t * 3 + c.index) * 0.04, armForward: 0, mouth: 0, eyes: 1, blink, bob: Math.sin(t * 5.2 + c.index * 1.4) };
    if (now < c.cheerUntil) { p.armUp = 0.92 + Math.sin(t * 22) * 0.1; p.mouth = 0.7; p.blink = 0; }
    else if (now < c.frozenUntil) { p.armUp = 0.85; p.mouth = 1; p.eyes = 1.22; p.blink = 0; p.bob = 0; }
    else if (now < c.shoveUntil + 4) { const k = clamp01((now - c.shoveStart) / 3); p.armForward = k; p.mouth = 0.3; p.blink = 0; }
    else if (now < c.teeterUntil) { p.armUp = 0.6 + Math.sin(t * 34) * 0.35; p.mouth = 0.8; p.eyes = 1.12; p.blink = 0; }
    else if (c.aiming) { p.armUp = 0.8; p.mouth = 0.45; }
    const newest = c.clones[c.clones.length - 1];
    if (newest && now < newest.setAt && c.clones.length > 1) { p.armUp = 0.85; p.mouth = Math.max(p.mouth, 0.5); }
    return p;
  }

  private updateActor(sim: Sim, c: Crew, b: Clone, pose: Pose & { bob: number }, look: number, now: number, dt: number): void {
    let a = this.actors.get(b.id);
    if (!a) {
      const toy = this.spare.pop() ?? new Toy(look);
      this.world.add(toy.root);
      const p = b.motion;
      a = { toy, x: this.wx(p.fx), z: this.wz(p.fy), y: 0, sx: 0, sz: 0, motion: null, yaw: YAW[b.facing], sq: 0, sv: 0, landed: true, seen: 0, lean: 0 };
      this.actors.set(b.id, a);
    }
    a.seen = this.time;
    const m = b.motion;
    if (a.motion !== m) { a.motion = m; a.sx = a.x; a.sz = a.z; a.landed = false; if (m.kind === 'spawn' && m.fx === m.tx && m.fy === m.ty) { a.sx = this.wx(m.tx); a.sz = this.wz(m.ty); } }
    const t = clamp01((now - m.start) / Math.max(1, m.end - m.start));
    const tx = this.wx(m.tx), tz = this.wz(m.ty);
    let y = 0, grow = 1, roll = 0, spin = 0;
    const ghost = now < b.setAt && !(m.kind === 'spawn' && b.born === 0);
    if (m.kind === 'hop' || m.kind === 'shoved' || m.kind === 'slide' || m.kind === 'belt' || m.kind === 'spawn') {
      const k = m.kind === 'slide' || m.kind === 'belt' ? t : easeOut(t);
      a.x = lerp(a.sx, tx, k); a.z = lerp(a.sz, tz, k);
      if (m.kind === 'hop') y = Math.sin(Math.PI * t) * 0.34;
      if (m.kind === 'shoved') { y = Math.sin(Math.PI * t) * 0.18; roll = -Math.sin(Math.PI * t) * 0.45; }
      if (m.kind === 'spawn') { const g = clamp01((now - m.start) / 16); grow = g < 1 ? 0.25 + 0.75 * (1 + Math.sin(g * Math.PI * 2.4) * (1 - g) * 0.55) * easeOut(g) : 1; y = Math.sin(Math.PI * clamp01(t * 1.6)) * 0.4; }
      if (t >= 1 && !a.landed) { a.landed = true; if (m.kind !== 'belt' && m.kind !== 'slide') { a.sv = -5.2; this.press(b.x, b.y); } }
    } else if (m.kind === 'bump') {
      const push = Math.sin(Math.PI * Math.min(1, t)) * 0.17;
      a.x = lerp(a.sx, tx, easeOut(Math.min(1, t * 2))) + DX[m.dir] * push;
      a.z = lerp(a.sz, tz, easeOut(Math.min(1, t * 2))) + DY[m.dir] * push;
      if (!a.landed && t > 0.35) { a.landed = true; a.sv = 4.2; }
    } else if (m.kind === 'fall') {
      // Hop out with everyone else, hang there for a moment, then go.
      const s = (now - m.start) / 60, hop = sim.rules.hopTime, hang = 0.2;
      const over = m.fx !== m.tx || m.fy !== m.ty;
      const k = easeOut(clamp01(s / hop));
      a.x = lerp(a.sx, tx, over ? k : 0); a.z = lerp(a.sz, tz, over ? k : 0);
      y = over ? Math.sin(Math.PI * clamp01(s / hop) * 0.6) * 0.34 : 0;
      const f = s - (over ? hop + hang : 0.05);
      if (f > 0) { y -= 0.5 * 26 * f * f; spin = f * 2.2; roll = f * 1.4; }
      else if (s > hop) roll = Math.sin(s * 60) * 0.06;
    }
    if (now < c.shoveUntil && m.kind !== 'fall') {
      const k = Math.sin(Math.PI * clamp01((now - c.shoveStart) / Math.max(1, c.shoveUntil - c.shoveStart)));
      a.toy.inner.position.set(DX[b.facing] * k * 0.2, 0, DY[b.facing] * k * 0.2);
    } else a.toy.inner.position.set(0, 0, 0);
    // Squash and stretch.
    a.sv += (-a.sq * 520 - a.sv * 21) * dt;
    a.sq = Math.max(-0.35, Math.min(0.3, a.sq + a.sv * dt));
    const stretch = m.kind === 'hop' && t < 1 ? Math.sin(Math.PI * t) * 0.1 : 0;
    const sy = (1 + a.sq + stretch + pose.bob * 0.012) * grow, sxz = (1 - (a.sq + stretch) * 0.55 - pose.bob * 0.006) * grow;
    a.toy.inner.scale.set(sxz, sy, sxz);
    let target = YAW[b.facing];
    if (now < c.cheerUntil || (c.falling.length && m.kind === 'fall' && now - m.start > 9)) target = 0;
    let dy = target - a.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    a.yaw += dy * (1 - Math.exp(-30 * dt));
    const teeter = now < c.teeterUntil && this.doomed(sim, c, b) ? 0.2 + Math.sin(this.time * 30) * 0.12 : 0;
    a.lean = damp(a.lean, teeter, 22, dt);
    const lead = (m.kind === 'hop' && t < 1 ? 0.16 : m.kind === 'slide' ? -0.16 : 0) + a.lean;
    a.toy.root.position.set(a.x, y + this.floorY(b), a.z);
    a.toy.root.rotation.set(DY[b.facing] * (lead + roll), 0, -DX[b.facing] * (lead + roll));
    a.toy.inner.rotation.set(0, a.yaw + spin, 0);
    a.toy.setLook(look, ghost);
    a.toy.pose(pose);
    a.toy.step(m.kind === 'hop' && t < 1 ? Math.sin(Math.PI * t) * 0.9 : 0);
    if (now < b.protectedUntil && b.protectedUntil > 0) a.toy.root.visible = Math.floor(now / 5) % 2 === 0;
    else a.toy.root.visible = true;
  }

  private doomed(sim: Sim, c: Crew, b: Clone): boolean { return sim.wouldFall(c.index).includes(b.id); }
  private floorY(b: Clone): number { const i = b.y * this.sim!.grid.w + b.x; const l = this.sim!.grid.inside(b.x, b.y) ? this.tileLooks[i] : null; return l && l.y > -0.3 && b.motion.kind !== 'fall' ? l.y : 0; }
  private press(x: number, y: number): void { const g = this.sim!.grid; if (g.inside(x, y)) this.tileLooks[y * g.w + x].vy -= 0.9; }

  private updatePlates(sim: Sim, dt: number): void {
    for (const p of sim.patterns) if (!this.plates.has(p.id)) {
      const group = new THREE.Group();
      const fills: THREE.Mesh[] = [];
      for (const c of p.cells) {
        const base = new THREE.Mesh(this.geo.plane, this.mat.plate);
        base.position.set(this.wx(c.x), 0.016, this.wz(c.y));
        const fill = new THREE.Mesh(this.geo.beam, this.mat.beam);
        fill.position.copy(base.position);
        fill.renderOrder = 5;
        group.add(base, fill);
        fills.push(fill);
      }
      this.world.add(group);
      this.plates.set(p.id, { group, fills, age: 0 });
    }
    for (const [id, v] of this.plates) {
      const p = sim.patterns.find((q) => q.id === id);
      if (!p) { v.group.removeFromParent(); this.plates.delete(id); continue; }
      v.age += dt;
      p.cells.forEach((_, i) => {
        const base = v.group.children[i * 2] as THREE.Mesh;
        const g = clamp01((v.age - i * 0.05) / 0.3);
        const pulse = 1 + Math.sin(this.time * 4) * 0.03;
        base.scale.setScalar(Math.max(0.001, 0.72 * (g < 1 ? easeOut(g) * (1 + Math.sin(g * Math.PI) * 0.35) : pulse)));
        // Light climbs while the pattern is held; at the top it locks.
        const h = p.holder !== null ? Math.max(0.02, p.progress * 1.9) : 0;
        v.fills[i].visible = h > 0;
        v.fills[i].scale.set(1, h, 1);
      });
    }
    this.beams = this.beams.filter((b) => {
      b.age += dt;
      const t = b.age / 0.7;
      b.mesh.scale.set(1 - t * 0.6, 1.9 + easeOut(clamp01(t)) * 7, 1 - t * 0.6);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - t);
      if (t >= 1) { b.mesh.removeFromParent(); (b.mesh.material as THREE.Material).dispose(); return false; }
      return true;
    });
  }

  /** Coloured pads show where each body just was: that is what makes a crew's move easy to read. */
  private trail(x: number, y: number, color: string): void {
    let p = this.pads.find((q) => q.life <= 0);
    if (!p) {
      const mesh = new THREE.Mesh(this.geo.plane, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      mesh.renderOrder = 1;
      this.world.add(mesh);
      p = { mesh, life: 0 };
      this.pads.push(p);
    }
    p.life = 1;
    p.mesh.position.set(this.wx(x), 0.02, this.wz(y));
    (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
  }

  private updateMarkers(sim: Sim, dt: number): void {
    const secret = sim.options.mode === 'copycat' && !sim.over;
    for (const c of sim.crews) for (const b of c.clones) {
      const m = b.motion;
      if (this.landTimes.get(b.id) !== m.start) {
        this.landTimes.set(b.id, m.start);
        if ((m.fx !== m.tx || m.fy !== m.ty) && sim.grid.isFloor(m.fx, m.fy)) this.trail(m.fx, m.fy, secret ? '#cfc4ec' : CREWS[c.look].pad);
      }
    }
    for (const p of this.pads) {
      p.life -= dt * 2.2;
      p.mesh.visible = p.life > 0;
      p.mesh.scale.setScalar(0.45 + 0.25 * clamp01(p.life));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = clamp01(p.life * 1.4) * 0.85;
    }
    sim.crews.forEach((c, i) => {
      const ring = this.rings[i], newest = c.clones[c.clones.length - 1], g = this.ghosts[i];
      const a = newest && this.actors.get(newest.id);
      const chargeable = sim.options.mode !== 'last' && c.budget > 0 && c.clones.length < sim.rules.maxClones;
      ring.visible = !!a && chargeable && !secret && !sim.over;
      if (a && ring.visible) {
        ring.position.set(a.x, 0.026, a.z);
        const u = (ring.material as THREE.ShaderMaterial).uniforms;
        u.fill.value = c.charge;
        u.glow.value = c.ready ? 0.35 + 0.35 * Math.sin(this.time * 9) : 0;
        ring.scale.setScalar(c.ready ? 1.02 + Math.sin(this.time * 9) * 0.03 : 0.96);
      }
      g.root.visible = !!c.ghost && c.aiming && c.ready;
      if (g.root.visible) {
        g.setLook(secret ? MYSTERY : c.look, true);
        g.root.position.set(this.wx(c.ghost!.x), 0, this.wz(c.ghost!.y));
        g.inner.rotation.y = YAW[c.facing];
        g.pose({ armUp: 0.8, armForward: 0, mouth: 0.45, eyes: 1, blink: 0 });
        g.inner.scale.setScalar(0.94 + Math.sin(this.time * 12) * 0.04);
      }
    });
    // Echo Deck: an arrow on the floor tells which hop each late copier will do next.
    let n = 0;
    for (const c of sim.crews) for (const b of c.clones) {
      if (!b.onStripe || b.echo === null) continue;
      const a = this.actors.get(b.id);
      if (!a) continue;
      let m = this.arrows[n];
      if (!m) { m = new THREE.Mesh(this.geo.arrow, new THREE.MeshBasicMaterial({ color: '#15162a', transparent: true, opacity: 0.9, depthWrite: false })); m.renderOrder = 6; this.world.add(m); this.arrows.push(m); }
      n++;
      m.visible = true;
      const bob = Math.sin(this.time * 8) * 0.04;
      m.position.set(a.x + DX[b.echo] * (0.6 + bob), 0.05, a.z + DY[b.echo] * (0.6 + bob));
      m.rotation.y = [0, -Math.PI / 2, Math.PI, Math.PI / 2][b.echo];
    }
    for (; n < this.arrows.length; n++) this.arrows[n].visible = false;
  }

  private updateBits(dt: number): void {
    let n = 0;
    this.bits = this.bits.filter((b) => (b.life += dt) < b.max);
    for (const b of this.bits) {
      b.vy -= b.g * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const k = 1 - b.life / b.max;
      this.bitMesh.setMatrixAt(n, this.m4.compose(this.v.set(b.x, b.y, b.z), this.q.setFromEuler(this.e.set(b.spin + b.life * 9, b.spin, 0)), this.s.setScalar(b.size * Math.min(1, k * 2))));
      this.bitMesh.setColorAt(n, b.c);
      n++;
    }
    this.bitMesh.count = n;
    this.bitMesh.instanceMatrix.needsUpdate = true;
    if (this.bitMesh.instanceColor) this.bitMesh.instanceColor.needsUpdate = true;
  }

  /** Where a tile is on the screen, in CSS pixels. For score pop-ups and tutorial pointers. */
  toScreen(x: number, y: number, height = 0.6): { x: number; y: number } {
    const p = this.v.set(this.wx(x), height, this.wz(y)).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight };
  }

  /** A still of one toy for menus, as an image URL. */
  portrait(look: number, size = 256, pose: Partial<Pose> = {}, yaw = 0.35): string {
    const scene = new THREE.Scene();
    scene.environment = this.scene.environment;
    const light = new THREE.DirectionalLight('#fff6e8', 2.1);
    light.position.set(-3, 5, 4);
    const toy = new Toy(look);
    toy.pose({ armUp: 0.85, armForward: 0, mouth: 0.5, eyes: 1, blink: 0, ...pose });
    toy.inner.rotation.y = yaw;
    scene.add(light, toy.root);
    const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
    cam.position.set(0, 1.25, 4.5);
    cam.lookAt(0, 0.74, 0);
    const old = this.renderer.getSize(new THREE.Vector2()), ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.renderer.setClearColor(0, 0);
    this.renderer.render(scene, cam);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d')!.drawImage(this.canvas, 0, 0);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(old.x, old.y, false);
    return c.toDataURL();
  }
}
