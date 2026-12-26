import * as THREE from 'three';
import { FACE, LIMB, MOUTH, makeFaceSkin, makeMouthSkin, lightToy, makeSkin, shellGeometry } from './toy';
import type { Toy } from './toy';
import { blobMaterial } from './materials';

const MAX = 40, LOOKS = 5;
interface Batch { shell: THREE.InstancedMesh; limb: THREE.InstancedMesh; skin: THREE.MeshPhysicalMaterial }

/** Draws every toy on the board in a few calls: one batch per colour, plus shared faces, mouths and floor shadows. */
export class Crowd {
  readonly group = new THREE.Group();
  private readonly solid: Batch[] = [];
  private readonly ghost: Batch[] = [];
  private readonly faces: THREE.InstancedMesh;
  private readonly mouths: THREE.InstancedMesh;
  private readonly blobs: THREE.InstancedMesh;
  private readonly dark: THREE.InstancedBufferAttribute;
  private readonly m = new THREE.Matrix4();
  private readonly all: THREE.InstancedMesh[] = [];

  constructor() {
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, n: number, cast: boolean, order: number) => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      i.frustumCulled = false;
      i.castShadow = i.receiveShadow = cast;
      i.renderOrder = order;
      i.count = 0;
      this.group.add(i);
      this.all.push(i);
      return i;
    };
    for (let l = 0; l < LOOKS; l++) {
      const s = makeSkin(l), g = makeSkin(l, true);
      this.solid.push({ shell: mesh(shellGeometry(l), s, MAX, true, 2), limb: mesh(LIMB, s, MAX * 6, true, 2), skin: s });
      this.ghost.push({ shell: mesh(shellGeometry(l), g, MAX, false, 7), limb: mesh(LIMB, g, MAX * 6, false, 7), skin: g });
    }
    this.faces = mesh(FACE, makeFaceSkin(), MAX, false, 2);
    this.mouths = mesh(MOUTH, makeMouthSkin(), MAX, false, 2);
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('dark', this.dark);
    this.blobs = mesh(plane, blobMaterial(), MAX, false, 2);
  }

  begin(): void { for (const i of this.all) i.count = 0; }

  /** `floor` is the height under the toy, or null when there is nothing to throw a shadow on. */
  add(toy: Toy, look: number, ghost: boolean, floor: number | null): void {
    if (this.faces.count >= MAX) return;
    toy.root.updateMatrixWorld(true);
    const put = (i: THREE.InstancedMesh, o: THREE.Object3D) => i.setMatrixAt(i.count++, o.matrixWorld);
    const b = (ghost ? this.ghost : this.solid)[look];
    put(b.shell, toy.shell);
    for (const l of toy.limbs) put(b.limb, l);
    if (toy.lidsShut) for (const l of toy.lids) put(b.limb, l);
    put(this.faces, toy.face);
    put(this.mouths, toy.mouth);
    if (floor === null) return;
    const p = toy.root.position, up = Math.max(0, p.y - floor);
    const n = this.blobs.count++, size = 1.02 * toy.inner.scale.x * (1 + up * 0.25);
    this.m.makeScale(size, 1, size).setPosition(p.x + 0.02, floor + 0.036, p.z);
    this.blobs.setMatrixAt(n, this.m);
    this.dark.setX(n, (ghost ? 0.22 : 0.62) / (1 + up * 2.4));
  }

  end(): void {
    for (const i of this.all) { i.visible = i.count > 0; if (i.visible) i.instanceMatrix.needsUpdate = true; }
    this.dark.needsUpdate = true;
  }

  /** See-through bodies get more solid as they set. */
  ghostOpacity(look: number, v: number): void { this.ghost[look].skin.opacity = v; }

  /** Toys get more room light than the floor: brighter colours, stronger reflections. */
  setLight(env: THREE.Texture): void {
    for (const i of this.all) if (i.material instanceof THREE.MeshStandardMaterial) lightToy(i.material, env);
  }

  setQuality(low: boolean): void {
    for (const b of [...this.solid, ...this.ghost]) { b.skin.clearcoat = low ? 0 : 1; b.skin.roughness = low ? 0.18 : 0.3; b.skin.needsUpdate = true; }
  }
}
