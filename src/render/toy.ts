import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CREWS, PALETTE } from '../config';

/** Look 4 is the plain look-alike everyone wears in Copycat. */
export const MYSTERY = 4;

export interface Pose {
  /** Arm angles: 0 hangs down, 1 straight up. */
  armUp: number;
  /** 0 at the sides, 1 stretched forward. */
  armForward: number;
  /** 0 small calm mouth, 1 big shocked O. */
  mouth: number;
  /** Eye size, 1 = normal. */
  eyes: number;
  /** Eyelids: 0 open, 1 shut. */
  blink: number;
}

const ell = (rx: number, ry: number, rz: number, x = 0, y = 0, z = 0, seg = 24): THREE.BufferGeometry => {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7));
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return g;
};
const tint = (g: THREE.BufferGeometry, color: string): THREE.BufferGeometry => {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const at = (g: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry => { g.applyMatrix4(m); return g; };
const mat4 = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
  new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);

const BODY_H = 0.98, BODY_Y = 0.12;

/** The shared egg: heavier at the bottom, like the concept pictures. */
function eggGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI;
    const y = (1 - Math.cos(a)) / 2;
    const r = Math.sin(a) * 0.405 * (1.1 - 0.26 * y);
    pts.push(new THREE.Vector2(Math.max(0, r), BODY_Y + y * BODY_H));
  }
  return new THREE.LatheGeometry(pts, 40);
}

function headgear(look: number): THREE.BufferGeometry[] {
  const top = BODY_Y + BODY_H;
  switch (look) {
    case 0: // one tall fin, a rounded paddle running front to back
      return [ell(0.045, 0.2, 0.15, 0, top + 0.14, -0.03, 28)];
    case 1: // rabbit ears
      return [-1, 1].map((s) => at(ell(0.062, 0.215, 0.05), mat4(s * 0.135, top + 0.13, 0, 0, 0, -s * 0.2)));
    case 2: { // ball antenna
      const stem = new THREE.CylinderGeometry(0.024, 0.03, 0.2, 12);
      stem.translate(0, top + 0.08, 0);
      return [stem, ell(0.088, 0.088, 0.088, 0, top + 0.23, 0)];
    }
    case 3: { // top hat
      const p = [[0, 0], [0.29, 0], [0.31, 0.02], [0.3, 0.045], [0.185, 0.05], [0.172, 0.08], [0.178, 0.29], [0.165, 0.315], [0, 0.32]];
      const hat = new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 36);
      hat.translate(0, top - 0.085, 0);
      return [hat];
    }
    default: // Copycat: a little button on top, the same for everyone
      return [ell(0.12, 0.06, 0.12, 0, top + 0.02, 0)];
  }
}

interface Kit { shell: THREE.BufferGeometry; arm: THREE.BufferGeometry; foot: THREE.BufferGeometry; face: THREE.BufferGeometry; mouth: THREE.BufferGeometry; lid: THREE.BufferGeometry }
const kits = new Map<number, Kit>();
let shared: Omit<Kit, 'shell'> | null = null;

function kit(look: number): Kit {
  const have = kits.get(look);
  if (have) return have;
  if (!shared) {
    const arm = ell(0.068, 0.165, 0.068);
    arm.translate(0, -0.13, 0);
    const parts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      parts.push(tint(ell(0.098, 0.118, 0.07, s * 0.128, 0, 0), '#ffffff'));
      parts.push(tint(ell(0.056, 0.07, 0.03, s * 0.118, -0.008, 0.056), '#0d0d14'));
      parts.push(tint(ell(0.02, 0.022, 0.014, s * 0.118 + 0.018, 0.024, 0.082, 12), '#ffffff'));
    }
    shared = {
      arm, foot: ell(0.125, 0.07, 0.15, 0, 0.07, 0.035), face: mergeGeometries(parts)!,
      mouth: ell(0.034, 0.038, 0.02, 0, 0, 0, 16), lid: ell(0.106, 0.126, 0.08),
    };
  }
  const shell = mergeGeometries([eggGeometry(), ...headgear(look)].map((g) => { const n = g.toNonIndexed(); n.deleteAttribute('uv'); return n; }))!;
  const k: Kit = { shell: mergeVertices(shell), ...shared };
  kits.set(look, k);
  return k;
}

const skins = new Map<string, THREE.MeshPhysicalMaterial>();
export const lookColor = (look: number): string => (look === MYSTERY ? PALETTE.copycat : CREWS[look].color);

export function skin(look: number, ghost = false): THREE.MeshPhysicalMaterial {
  const key = look + (ghost ? 'g' : '');
  let m = skins.get(key);
  if (!m) {
    const black = look === 3;
    m = new THREE.MeshPhysicalMaterial({
      color: lookColor(look), roughness: black ? 0.22 : 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06,
      envMapIntensity: black ? 1.15 : 0.75,
    });
    if (ghost) { m.transparent = true; m.opacity = 0.42; m.depthWrite = false; }
    skins.set(key, m);
  }
  return m;
}
const faceMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.03 });
const mouthMat = new THREE.MeshStandardMaterial({ color: '#16161c', roughness: 0.3 });

/** One toy. Every part is posed by numbers, so a whole crew can share exactly the same pose. */
export class Toy {
  readonly root = new THREE.Group();
  /** Squash and lean go here, so the root stays a clean position. */
  readonly inner = new THREE.Group();
  private readonly shell: THREE.Mesh;
  private readonly arms: THREE.Mesh[] = [];
  private readonly feet: THREE.Mesh[] = [];
  private readonly face: THREE.Mesh;
  private readonly mouth: THREE.Mesh;
  private readonly lids: THREE.Mesh[] = [];
  private look: number;
  private ghost = false;

  constructor(look: number) {
    this.look = look;
    const k = kit(look), s = skin(look);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = cast;
      mesh.receiveShadow = cast;
      this.inner.add(mesh);
      return mesh;
    };
    this.shell = add(k.shell, s);
    for (const side of [-1, 1]) {
      const a = add(k.arm, s);
      a.position.set(side * 0.35, 0.64, 0);
      this.arms.push(a);
      const f = add(k.foot, s);
      f.position.set(side * 0.145, 0, 0.03);
      this.feet.push(f);
      const lid = add(k.lid, s, false);
      lid.position.set(side * 0.128, 0.735, 0.302);
      lid.visible = false;
      this.lids.push(lid);
    }
    this.face = add(k.face, faceMat, false);
    this.face.position.set(0, 0.735, 0.315);
    this.face.rotation.x = -0.12;
    this.mouth = add(k.mouth, mouthMat, false);
    this.mouth.position.set(0, 0.555, 0.382);
    this.root.add(this.inner);
    this.pose({ armUp: 0.1, armForward: 0, mouth: 0, eyes: 1, blink: 0 });
  }

  setLook(look: number, ghost = false): void {
    if (look === this.look && ghost === this.ghost) return;
    this.look = look;
    this.ghost = ghost;
    this.shell.geometry = kit(look).shell;
    const s = skin(look, ghost);
    for (const m of [this.shell, ...this.arms, ...this.feet, ...this.lids]) { m.material = s; m.castShadow = !ghost; }
  }

  pose(p: Pose): void {
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const a = this.arms[i];
      // Down at the sides, up in the air, or straight ahead for a shove.
      a.rotation.set(-p.armForward * 1.5, 0, side * (0.22 + p.armUp * 2.25) * (1 - p.armForward * 0.8));
      a.position.set(side * (0.355 - p.armForward * 0.05), 0.6 + p.armUp * 0.1, p.armForward * 0.16);
      this.lids[i].visible = p.blink > 0.5;
    }
    this.face.scale.setScalar(p.eyes);
    this.mouth.scale.set(0.95 + p.mouth * 0.9, 0.5 + p.mouth * 1.7, 1);
  }
  /** Little steps in the air. */
  step(v: number): void {
    this.feet[0].rotation.x = v;
    this.feet[1].rotation.x = -v * 0.6;
  }
}
