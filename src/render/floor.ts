import * as THREE from 'three';
import type { Sim } from '../sim/sim';
import { DX, DY } from '../sim/types';
import type { Tile } from '../sim/types';
import { BESIDE, capMaterial, pillarMaterial } from './materials';
import { canvasTexture, roundedBox } from './stage';

const CAP = 0.24, PILLAR = 3.4, WALL = 0.68;
const TURN = [0, -Math.PI / 2, Math.PI, Math.PI / 2];
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

const TONE: Partial<Record<Tile['kind'], string>> = { crumble: '#dcb98c', belt: '#5b5f80', stripe: '#f4f1ff' };
/** Neutral off-white under the warm key light. */
const TILE = '#eff0ec';
const WARN = new THREE.Color('#ff8a3c');
/** Conveyor is orange all round: its walls are a deeper red and its warnings yellow, or both would melt into the background. */
const WARN_ON_ORANGE = new THREE.Color('#ffa800');

interface TileLook { y: number; vy: number; tilt: number }
interface Batch { mesh: THREE.InstancedMesh; tiles: number[] }

/** Pictures drawn once and shared by every match. */
class Art {
  readonly cap = roundedBox(0.965, CAP, 0.965, 0.065, 3);
  readonly pillar = new THREE.BoxGeometry(0.92, PILLAR, 0.92);
  readonly wall = roundedBox(0.92, WALL, 0.92, 0.1, 4);
  readonly plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  readonly belt = canvasTexture(128, (g, s) => {
    g.fillStyle = '#34374f'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#3f4360'; g.fillRect(0, 0, s * 0.06, s); g.fillRect(s * 0.5, 0, s * 0.06, s);
    g.strokeStyle = '#ffd21f'; g.lineWidth = s * 0.15; g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(s * 0.34, s * 0.2); g.lineTo(s * 0.66, s * 0.5); g.lineTo(s * 0.34, s * 0.8); g.stroke();
  });
  readonly stripe = canvasTexture(256, (g, s) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#7a3ff2'; g.lineWidth = s * 0.17;
    // Runs on seamlessly from tile to tile.
    for (let i = -3; i < 6; i++) { g.beginPath(); g.moveTo((i - 0.5) * s * 0.5, s * 1.25); g.lineTo((i + 2.5) * s * 0.5, -s * 0.25); g.stroke(); }
  });
  readonly ice = canvasTexture(256, (g, s) => {
    g.fillStyle = '#c4effd'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineCap = 'round';
    for (const [x, y, l, w] of [[0.16, 0.44, 0.27, 0.06], [0.28, 0.5, 0.36, 0.035], [0.58, 0.86, 0.26, 0.05]]) {
      g.lineWidth = s * w; g.beginPath(); g.moveTo(s * x, s * y); g.lineTo(s * (x + l), s * (y - l)); g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = s * 0.05; g.strokeRect(0, 0, s, s);
  });
  /** Crumble tiles look like crackers. Fresh ones only have the dots; then come wider and wider breaks. */
  readonly cracks = [0, 1, 2, 3].map((n) => canvasTexture(256, (g, s) => {
    g.lineCap = g.lineJoin = 'round';
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // The same breaks every time, so a tile gets worse instead of changing.
    const arms = 7, show = [0, 4, 6, 7][n], reach = [0.45, 0.75, 0.95, 1][n], width = [2.5, 6, 9, 14][n];
    const cx = s * 0.52, cy = s * 0.47;
    for (const pass of [0, 1]) {
      seed = 7;
      for (let i = 0; i < arms; i++) {
        let a = (i * 3 % arms) / arms * Math.PI * 2 + rnd() * 0.5, x = cx, y = cy;
        const pts: [number, number][] = [[x, y]];
        for (let k = 0; k < 4; k++) { a += (rnd() - 0.5) * 1.1; const l = s * 0.17 * reach; x += Math.cos(a) * l; y += Math.sin(a) * l; pts.push([x, y]); }
        if (i >= show) continue;
        for (let k = 1; k < pts.length; k++) {
          g.strokeStyle = pass ? `rgba(74,36,20,${n ? 0.92 : 0.5})` : 'rgba(255,244,220,.75)';
          g.lineWidth = width * (1.15 - k * 0.2);
          g.beginPath(); g.moveTo(pts[k - 1][0] + (pass ? 0 : 3), pts[k - 1][1] + (pass ? 0 : 4)); g.lineTo(pts[k][0] + (pass ? 0 : 3), pts[k][1] + (pass ? 0 : 4)); g.stroke();
        }
      }
    }
    g.fillStyle = 'rgba(140,86,44,.62)';
    for (const [x, y] of [[0.22, 0.22], [0.78, 0.22], [0.5, 0.5], [0.22, 0.78], [0.78, 0.78]]) { g.beginPath(); g.arc(s * x, s * y, s * 0.036, 0, 7); g.fill(); }
  }));
}
let art: Art | null = null;

/** The board: tiles on pillars, walls, belts, stripes, ice, cracks and glass. One per match; dispose() gives everything back. */
export class Floor {
  readonly group = new THREE.Group();
  readonly looks: TileLook[];
  private readonly trash: { dispose(): void }[] = [];
  private readonly batches: (Batch & { height: number })[] = [];
  private readonly capSets: (Batch & { tone: THREE.Color[] })[] = [];
  private readonly decals: Batch[] = [];
  private readonly cracks: Batch[] = [];
  private readonly sides: { attr: THREE.InstancedBufferAttribute; tiles: number[] }[] = [];
  private readonly beltTex: THREE.Texture | null = null;
  private goneKey = -1;
  private hot = false;
  private settled = false;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly col = new THREE.Color();

  constructor(private readonly sim: Sim, background: THREE.Color) {
    const a = (art ??= new Art()), g = sim.grid;
    this.looks = g.tiles.map(() => ({ y: 0, vy: 0, tilt: 0 }));
    const solid: number[] = [], walls: number[] = [], ice: number[] = [], rest: number[] = [];
    g.tiles.forEach((t, i) => {
      if (t.kind === 'hole') return;
      solid.push(i);
      if (t.kind === 'wall') walls.push(i);
      (t.kind === 'ice' ? ice : rest).push(i);
    });
    const glow = new THREE.Color(1, 0.6, 0.47);
    const caps = (tiles: number[], mat: THREE.Material) => {
      if (!tiles.length) return;
      const mesh = this.batch(a.cap, mat, tiles, -CAP / 2, true);
      const tone = tiles.map((i) => new THREE.Color(g.tiles[i].kind === 'ice' ? '#9fe0f7' : TONE[g.tiles[i].kind] ?? TILE));
      tone.forEach((c, n) => mesh.setColorAt(n, c));
      this.capSets.push({ mesh, tiles, tone });
    };
    caps(rest, this.keep(capMaterial(CAP, glow, { roughness: 0.55 })));
    caps(ice, this.keep(capMaterial(CAP, glow, { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.03 })));
    this.batch(a.pillar, this.keep(pillarMaterial('#b4b1c4', PILLAR, background)), solid, -CAP - PILLAR / 2 + 0.03, true, false);
    if (walls.length) { this.wallMat = this.keep(new THREE.MeshPhysicalMaterial({ color: sim.options.arena.id === 'conveyor' ? '#dd2f0c' : '#ff5323', roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.12 })); this.batch(a.wall, this.wallMat, walls, WALL / 2, false); }

    const decal = (kind: Tile['kind'], tex: THREE.Texture, size: number, extra: THREE.MeshStandardMaterialParameters = {}) => {
      const tiles = solid.filter((i) => g.tiles[i].kind === kind);
      if (!tiles.length) return;
      const mesh = this.instanced(a.plane, this.keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, ...extra })), tiles.length);
      mesh.receiveShadow = true;
      mesh.userData.size = size;
      this.decals.push({ mesh, tiles });
    };
    if (g.tiles.some((t) => t.kind === 'belt')) {
      this.beltTex = this.keep(a.belt.clone());
      this.beltTex.wrapS = THREE.RepeatWrapping;
      decal('belt', this.beltTex, 0.86);
    }
    decal('stripe', a.stripe, 0.86);
    decal('ice', a.ice, 0.88, { roughness: 0.06 });
    const crumbly = solid.filter((i) => g.tiles[i].kind === 'crumble');
    if (crumbly.length) for (const tex of a.cracks) {
      const mesh = this.instanced(a.plane, this.keep(new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.7 })), crumbly.length);
      mesh.receiveShadow = true;
      mesh.userData.size = 0.93;
      this.cracks.push({ mesh, tiles: crumbly });
    }
    if (g.glassX !== null) this.buildGlass();
    this.update(0, 0, 0);
  }

  private wallMat: THREE.MeshPhysicalMaterial | null = null;
  setLight(env: THREE.Texture): void { if (this.wallMat) { this.wallMat.envMap = env; this.wallMat.envMapIntensity = 0.74; this.wallMat.needsUpdate = true; } }

  private keep<T extends { dispose(): void }>(x: T): T { this.trash.push(x); return x; }
  private instanced(g: THREE.BufferGeometry, m: THREE.Material, n: number): THREE.InstancedMesh {
    const mesh = this.keep(new THREE.InstancedMesh(g, m, n));
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }
  private batch(geo: THREE.BufferGeometry, mat: THREE.Material, tiles: number[], height: number, sided: boolean, cast = true): THREE.InstancedMesh {
    let g = geo;
    if (sided) {
      g = this.keep(geo.clone());
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(tiles.length * 4), 4);
      g.setAttribute('beside', attr);
      this.sides.push({ attr, tiles });
    }
    const mesh = this.instanced(g, mat, tiles.length);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    this.batches.push({ mesh, tiles, height });
    return mesh;
  }

  wx(x: number): number { return x - (this.sim.grid.w - 1) / 2; }
  wz(y: number): number { return y - (this.sim.grid.h - 1) / 2; }

  private buildGlass(): void {
    const g = this.sim.grid, x = this.wx(g.glassX!) - 0.5;
    const frame = this.keep(new THREE.MeshPhysicalMaterial({ color: '#efedf0', roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.1 }));
    const pane = this.keep(new THREE.MeshPhysicalMaterial({ color: '#8fe3fb', roughness: 0.03, transparent: true, opacity: 0.42, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false }));
    const H = 1.22, W = 0.14;
    for (let y = 0; y < g.h;) {
      if (!g.hasGlass(y)) { y++; continue; }
      let end = y;
      while (end < g.h && g.hasGlass(end)) end++;
      const len = end - y, z = this.wz(y) - 0.5 + len / 2;
      const box = (geo: THREE.BufferGeometry, m: THREE.Material, py: number, pz: number, order = 0) => {
        const mesh = new THREE.Mesh(this.keep(geo), m);
        mesh.position.set(x, py, pz);
        mesh.renderOrder = order;
        mesh.castShadow = mesh.receiveShadow = m === frame;
        this.group.add(mesh);
      };
      box(new THREE.BoxGeometry(0.035, H, len - 0.12), pane, H / 2, z, 6);
      box(roundedBox(W, W, len, 0.045, 2), frame, H, z);
      box(roundedBox(W * 0.8, 0.05, len, 0.02, 2), frame, 0.02, z);
      for (const s of [-1, 1]) box(roundedBox(W, H + W / 2, W, 0.045, 2), frame, H / 2 + W / 4, z + s * (len / 2 - W / 2));
      y = end;
    }
  }

  /** Which sides are open changes when tiles drop. */
  private updateSides(): void {
    const g = this.sim.grid;
    // Air that reaches the outside of the board counts as outside; the rest are holes.
    const air = new Set<number>(), todo: [number, number][] = [];
    const visit = (x: number, y: number) => { if (g.inside(x, y) && g.tiles[y * g.w + x].state === 'gone' && !air.has(y * g.w + x)) { air.add(y * g.w + x); todo.push([x, y]); } };
    for (let x = 0; x < g.w; x++) { visit(x, g.h - 1); }
    for (let k = todo.pop(); k; k = todo.pop()) for (let d = 0; d < 4; d++) visit(k[0] + DX[d], k[1] + DY[d]);
    for (const s of this.sides) {
      s.tiles.forEach((i, n) => {
        for (let d = 0; d < 4; d++) {
          const x = (i % g.w) + DX[d], y = Math.floor(i / g.w) + DY[d], t = g.at(x, y);
          s.attr.setComponent(n, d, !t ? BESIDE.outside : t.state === 'gone' ? (air.has(y * g.w + x) ? BESIDE.outside : BESIDE.hole) : t.kind === 'wall' && g.tiles[i].kind !== 'wall' ? BESIDE.wall : BESIDE.tile);
        }
      });
      s.attr.needsUpdate = true;
    }
  }

  press(x: number, y: number): void { const g = this.sim.grid; if (g.inside(x, y)) { this.looks[y * g.w + x].vy -= 0.9; this.settled = false; } }

  update(dt: number, time: number, now: number): void {
    const { sim } = this, g = sim.grid;
    const warn = sim.options.arena.id === 'conveyor' ? WARN_ON_ORANGE : WARN;
    let key = 0, hot = false, moving = false, wear = 0;
    g.tiles.forEach((t, i) => {
      const l = this.looks[i];
      if (t.kind === 'hole') return;
      if (t.state === 'gone') {
        key = (key * 31 + i + 1) | 0;
        if (l.y > -15) { l.vy -= 26 * dt; l.y = Math.max(-15, l.y + l.vy * dt); l.tilt += dt * 0.5; moving = true; }
      } else {
        if (t.state === 'shaking') hot = moving = true;
        wear = (wear * 7 + t.hp + 3) | 0;
        if (l.y < -4) { l.y = -4; l.vy = 0; }
        l.tilt = 0;
        // Spring back to level; landings press a tile down a touch.
        l.vy += (-l.y * 420 - l.vy * 26) * dt;
        l.y += l.vy * dt;
        if (Math.abs(l.y) > 0.0004 || Math.abs(l.vy) > 0.004) moving = true; else l.y = l.vy = 0;
      }
    });
    if (key !== this.goneKey) { this.goneKey = key; this.updateSides(); this.settled = false; }
    if (this.beltTex) {
      // Belts rest, then lunge exactly one tile on the beat, together with their cargo.
      const since = (now - (sim.beltAt - sim.ticks(sim.rules.beltEvery))) / sim.ticks(sim.rules.beltTime);
      this.beltTex.offset.x = -(sim.tick >= sim.ticks(sim.rules.beltEvery) && since < 1 ? clamp01(since) : 0);
    }
    if (hot || this.hot) for (const s of this.capSets) {
      s.tiles.forEach((i, n) => s.mesh.setColorAt(n, g.tiles[i].state === 'shaking' ? this.col.copy(s.tone[n]).lerp(warn, 0.7 + 0.3 * Math.sin(time * 26)) : s.tone[n]));
      s.mesh.instanceColor!.needsUpdate = true;
    }
    this.hot = hot;
    if (this.settled && !moving && this.wear === wear) return;
    this.settled = !moving;
    this.wear = wear;
    const place = (i: number, dy: number, size: number, turn: number): THREE.Matrix4 => {
      const l = this.looks[i], t = g.tiles[i];
      const shake = t.state === 'shaking' ? Math.min(0.055, 0.02 + (sim.tick - t.since) * 0.0009) : 0;
      this.e.set(l.tilt * 0.6 + Math.sin(time * 61 + i) * shake, turn, l.tilt + Math.cos(time * 53 + i * 2) * shake);
      this.v.set(this.wx(i % g.w) + Math.sin(time * 67 + i) * shake * 0.6, dy + l.y, this.wz(Math.floor(i / g.w)));
      return this.m.compose(this.v, this.q.setFromEuler(this.e), this.s.set(size, 1, size).multiplyScalar(l.y < -14 ? 0.0001 : 1));
    };
    for (const b of this.batches) { b.tiles.forEach((i, n) => b.mesh.setMatrixAt(n, place(i, b.height, 1, 0))); b.mesh.instanceMatrix.needsUpdate = true; }
    for (const b of this.decals) { b.tiles.forEach((i, n) => b.mesh.setMatrixAt(n, place(i, 0.006, b.mesh.userData.size, g.tiles[i].kind === 'belt' ? TURN[g.tiles[i].dir] : 0))); b.mesh.instanceMatrix.needsUpdate = true; }
    this.cracks.forEach((b, level) => {
      let n = 0;
      for (const i of b.tiles) {
        const lost = 1 - Math.max(0, g.tiles[i].hp) / sim.rules.crumbleHits;
        if (Math.min(3, Math.ceil(lost * 4 - 1e-6)) === level) b.mesh.setMatrixAt(n++, place(i, 0.007, b.mesh.userData.size, ((i * 7) % 4) * Math.PI / 2));
      }
      b.mesh.count = n;
      b.mesh.visible = n > 0;
      b.mesh.instanceMatrix.needsUpdate = true;
    });
  }
  private wear = 0;

  /** Height of the floor under a tile, or null if it is not there. */
  height(x: number, y: number): number | null {
    const g = this.sim.grid, t = g.at(x, y);
    if (!t || t.kind === 'hole') return null;
    const l = this.looks[y * g.w + x];
    return l.y > -0.3 ? l.y : null;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const t of this.trash) t.dispose();
    this.trash.length = 0;
  }
}
export { easeOut, clamp01 };
