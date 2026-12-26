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

/** Big soft light panels in a white room: this is what makes the toys look glossy. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.51, 0.56), side: THREE.BackSide }));
  s.add(room);
  const panel = (w: number, h: number, x: number, y: number, z: number, power: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(5, 4, -5, 5.4, 3, 9);
  panel(2, 6, 8, 2.5, 3, 4);
  panel(7, 1.4, 0, 3.4, -8, 3);
  panel(9, 9, 0, 5.9, 0, 0.9);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.62, 0.61, 0.6) }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4;
  s.add(floor);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(s, 0.02).texture;
  pm.dispose();
  return tex;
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
