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

const ell = (rx: number, ry: number, rz: number, x = 0, y = 0, z = 0, seg = 20): THREE.BufferGeometry => {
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

const BODY_H = 0.95, BODY_Y = 0.11;
/** Radius of the egg at height t (0 bottom, 1 top). */
const eggR = (t: number): number => 2 * Math.sqrt(Math.max(0, t * (1 - t))) * 0.42 * (1.07 - 0.2 * t);
/** How far forward the skin is at a height above the floor, x to the side. */
const skinZ = (y: number, x = 0): number => Math.sqrt(Math.max(0, eggR((y - BODY_Y) / BODY_H) ** 2 - x * x));

/** The shared egg: heavier at the bottom, like the concept pictures. */
function eggGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 26; i++) {
    const t = (1 - Math.cos((i / 26) * Math.PI)) / 2;
    pts.push(new THREE.Vector2(eggR(t), BODY_Y + t * BODY_H));
  }
  return new THREE.LatheGeometry(pts, 36);
}

function headgear(look: number): THREE.BufferGeometry[] {
  const top = BODY_Y + BODY_H;
  switch (look) {
    case 0: // one tall fin, a rounded paddle running front to back
      return [at(ell(0.042, 0.215, 0.155), mat4(0, top + 0.13, -0.05, -0.3))];
    case 1: // rabbit ears
      return [-1, 1].map((s) => at(ell(0.066, 0.23, 0.052), mat4(s * 0.14, top + 0.13, 0, 0, 0, -s * 0.2)));
    case 2: { // ball antenna
      const stem = new THREE.CylinderGeometry(0.024, 0.03, 0.2, 12);
      stem.translate(0, top + 0.08, 0);
      return [stem, ell(0.088, 0.088, 0.088, 0, top + 0.23, 0)];
    }
    case 3: { // top hat
      const p = [[0, 0], [0.29, 0], [0.31, 0.02], [0.3, 0.045], [0.185, 0.05], [0.172, 0.08], [0.178, 0.29], [0.165, 0.315], [0, 0.32]];
      const hat = new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 32);
      hat.translate(0, top - 0.085, 0);
      return [hat];
    }
    default: // Copycat: a little button on top, the same for everyone
      return [ell(0.12, 0.06, 0.12, 0, top + 0.02, 0)];
  }
}

const EYE_Y = 0.72, EYE_X = 0.122, MOUTH_Y = 0.55;
const shells = new Map<number, THREE.BufferGeometry>();
/** Body and headgear in one piece. */
export function shellGeometry(look: number): THREE.BufferGeometry {
  let g = shells.get(look);
  if (!g) {
    const all = [eggGeometry(), ...headgear(look)].map((p) => { const n = p.toNonIndexed(); n.deleteAttribute('uv'); return n; });
    g = mergeVertices(mergeGeometries(all)!);
    shells.set(look, g);
  }
  return g;
}
/** Arms, feet and eyelids are all this ball, stretched. That keeps a full board of toys to a handful of draw calls. */
export const LIMB = new THREE.SphereGeometry(1, 18, 12);
export const FACE = mergeGeometries([-1, 1].flatMap((s) => [
  tint(ell(0.09, 0.112, 0.062, s * EYE_X, 0, 0), '#ffffff'),
  tint(ell(0.055, 0.071, 0.028, s * (EYE_X - 0.01), -0.006, 0.048, 16), '#0b0b12'),
  tint(ell(0.02, 0.023, 0.014, s * (EYE_X - 0.01) + 0.018, 0.026, 0.07, 10), '#ffffff'),
]))!;
export const MOUTH = ell(0.032, 0.036, 0.02, 0, 0, 0, 14);

export const lookColor = (look: number): string => (look === MYSTERY ? PALETTE.copycat : CREWS[look].color);
/** What the plastic is dyed. A touch deeper than the crew colour, because the studio lights brighten it. */
const DYE = ['#08aeea', '#f0128a', '#ffc208', '#19191f', '#ab96ee'];

export function makeSkin(look: number, ghost = false): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({ color: DYE[look], roughness: look === 3 ? 0.2 : 0.32, clearcoat: 1, clearcoatRoughness: 0.05 });
  if (ghost) { m.transparent = true; m.opacity = 0.4; m.depthWrite = false; }
  return m;
}
export function lightToy(m: THREE.MeshStandardMaterial, env: THREE.Texture): void { m.envMap = env; m.envMapIntensity = 0.82; }
export const makeFaceSkin = (): THREE.MeshStandardMaterial => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04 });
export const makeMouthSkin = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: '#121218', roughness: 0.35 });

/** Materials for portraits, kept so the graphics card compiles them once. */
const stills: Record<string, THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial> = {};

/**
 * The bones of one toy. Every part is posed by numbers, so a whole crew can share exactly the same pose.
 * It owns nothing on the graphics card: Crowd draws many of these at once, and portraits build a mesh from it.
 */
export class Toy {
  readonly root = new THREE.Group();
  /** Squash and turn go here, so the root stays a clean position. */
  readonly inner = new THREE.Group();
  readonly shell = new THREE.Object3D();
  /** Arms and feet, then eyelids. */
  readonly limbs: THREE.Object3D[] = [];
  readonly lids: THREE.Object3D[] = [];
  readonly face = new THREE.Object3D();
  readonly mouth = new THREE.Object3D();
  private readonly shoulders: THREE.Object3D[] = [];
  private readonly ankles: THREE.Object3D[] = [];
  lidsShut = false;

  constructor(public look: number) {
    const ball = (list: THREE.Object3D[], parent: THREE.Object3D, sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
      const o = new THREE.Object3D();
      o.scale.set(sx, sy, sz);
      o.position.set(x, y, z);
      parent.add(o);
      list.push(o);
    };
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Object3D(), ankle = new THREE.Object3D();
      ball(this.limbs, shoulder, 0.07, 0.172, 0.07, 0, -0.135, 0);
      ball(this.limbs, ankle, 0.128, 0.076, 0.152, 0, 0.074, 0.035);
      ankle.position.set(side * 0.148, 0, 0.03);
      this.shoulders.push(shoulder);
      this.ankles.push(ankle);
      ball(this.lids, this.inner, 0.098, 0.12, 0.074, side * EYE_X, EYE_Y, skinZ(EYE_Y, EYE_X) - 0.012);
      this.inner.add(shoulder, ankle);
    }
    this.face.position.set(0, EYE_Y, skinZ(EYE_Y, EYE_X) - 0.004);
    this.face.rotation.x = -0.14;
    this.mouth.position.set(0, MOUTH_Y, skinZ(MOUTH_Y) - 0.004);
    this.inner.add(this.shell, this.face, this.mouth);
    this.root.add(this.inner);
    this.pose({ armUp: 0.1, armForward: 0, mouth: 0, eyes: 1, blink: 0 });
  }

  pose(p: Pose): void {
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, f = p.armForward;
      // Down at the sides, up in the air (hands meet a neighbour's), or straight ahead for a shove.
      this.shoulders[i].rotation.set(-f * 1.5, 0, side * (0.24 + p.armUp * 2.3) * (1 - f * 0.85));
      this.shoulders[i].position.set(side * (0.385 - f * 0.1 - p.armUp * 0.02), 0.6 + p.armUp * 0.06, f * 0.3);
    }
    this.lidsShut = p.blink > 0.5;
    this.face.scale.setScalar(p.eyes);
    this.mouth.scale.set(0.95 + p.mouth * 0.75, 0.45 + p.mouth * 1.35, 1);
  }
  /** Little steps in the air. */
  step(v: number): void {
    this.ankles[0].rotation.x = v;
    this.ankles[1].rotation.x = -v * 0.6;
  }

  /** Real meshes for a still. */
  toMeshes(env: THREE.Texture): THREE.Group {
    const g = new THREE.Group(), skin = (stills[this.look] ??= makeSkin(this.look));
    this.root.updateMatrixWorld(true);
    const add = (o: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.MeshStandardMaterial) => {
      lightToy(m, env);
      const mesh = new THREE.Mesh(geo, m);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(o.matrixWorld);
      g.add(mesh);
    };
    add(this.shell, shellGeometry(this.look), skin);
    for (const l of this.limbs) add(l, LIMB, skin);
    if (this.lidsShut) for (const l of this.lids) add(l, LIMB, skin);
    add(this.face, FACE, (stills.face ??= makeFaceSkin()));
    add(this.mouth, MOUTH, (stills.mouth ??= makeMouthSkin()));
    return g;
  }
}
