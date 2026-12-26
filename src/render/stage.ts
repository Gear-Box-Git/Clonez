import * as THREE from 'three';

/** Rounded box with crisp, shiny edges. */
export function roundedBox(w: number, h: number, d: number, r: number, seg = 4): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, seg * 2 + 1, seg * 2 + 1, seg * 2 + 1);
  const p = g.attributes.position as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3(), core = new THREE.Vector3();
  const half = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  // Move the inner grid lines onto the rounded corners, so big faces stay flat.
  const snap = (x: number, size: number) => {
    const i = Math.round((x / size + 0.5) * (seg * 2 + 1));
    const inward = (i <= seg ? i : seg * 2 + 1 - i) / seg; // 0 at the outer edge, 1 where the flat part begins
    return (i <= seg ? -1 : 1) * (size / 2 - r * inward);
  };
  for (let i = 0; i < p.count; i++) {
    v.set(snap(p.getX(i), w), snap(p.getY(i), h), snap(p.getZ(i), d));
    core.copy(v).clamp(half.clone().negate(), half);
    const dir = v.clone().sub(core);
    if (dir.lengthSq() < 1e-9) dir.set(n.getX(i), n.getY(i), n.getZ(i));
    else dir.normalize();
    v.copy(core).addScaledVector(dir, r);
    p.setXYZ(i, v.x, v.y, v.z);
    n.setXYZ(i, dir.x, dir.y, dir.z);
  }
  return g;
}

/** Big soft light panels in a grey room: this is what makes the toys look glossy. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const s = new THREE.Scene();
  const flat = (r: number, g: number, b: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide });
  s.add(new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), flat(0.36, 0.37, 0.44)));
  const panel = (w: number, h: number, x: number, y: number, z: number, power: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), flat(power, power, power * 1.02));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(4.4, 3.4, -5, 5, 4, 9); // main softbox, same side as the key light
  panel(1.3, 6, 8.5, 2, 2, 4.5); // tall strip on the right: the long glint down each toy
  panel(6, 1.2, 0, 3, -8.5, 2.6); // rim from behind
  panel(8, 8, 0, 5.9, -1, 0.8);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), flat(0.5, 0.48, 0.47));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4;
  s.add(floor);
  const pm = new THREE.PMREMGenerator(renderer);
  const target = pm.fromScene(s, 0.015);
  pm.dispose();
  s.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  return target;
}

export function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
