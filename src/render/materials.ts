import * as THREE from 'three';

/**
 * What lies beside each tile, one number per side in the order right, down, left, up:
 * 0 another tile, 1 a wall block, 2 open air outside the board, 3 a hole inside the board.
 * The tile and pillar shaders turn it into soft corner shadows, so the floor needs no extra passes for that.
 */
export const BESIDE = { tile: 0, wall: 1, outside: 2, hole: 3 } as const;

const VARY = 'attribute vec4 beside; varying vec4 vBeside; varying vec3 vAt; varying vec3 vUpN;\n';
const patch = (m: THREE.MeshStandardMaterial, key: string, color: string, end = '', uniforms: Record<string, THREE.IUniform> = {}): void => {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = VARY + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vBeside = beside; vAt = position; vUpN = normal;');
    s.fragmentShader = `varying vec4 vBeside; varying vec3 vAt; varying vec3 vUpN; ${Object.keys(uniforms).map((u) => `uniform vec3 ${u};`).join(' ')}
      float sideCode() { vec2 n = vUpN.xz; return abs(n.x) > abs(n.y) ? (n.x > 0. ? vBeside.x : vBeside.z) : (n.y > 0. ? vBeside.y : vBeside.w); }
      ` + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${end}`);
  };
  m.customProgramCacheKey = () => key;
};

/** Tile tops: a soft dip at the rim, a dark foot and a warm glow beside walls, deep shade in the gaps. */
export function capMaterial(cap: number, glow: THREE.Color, extra: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshStandardMaterial {
  const m = extra.clearcoat ? new THREE.MeshPhysicalMaterial({ roughness: 0.5, ...extra }) : new THREE.MeshStandardMaterial({ roughness: 0.5, ...extra });
  patch(m, 'cap' + (extra.clearcoat ? 1 : 0), `{
    vec4 d = vec4(.5 - vAt.x, .5 - vAt.z, .5 + vAt.x, .5 + vAt.z);
    vec4 wall = step(.5, vBeside) * (1. - step(1.5, vBeside));
    float up = smoothstep(.35, .85, vUpN.y);
    float foot = dot(wall, exp(-d * 10.)), warm = min(1., dot(wall, exp(-d * 4.)));
    float rim = max(abs(vAt.x), abs(vAt.z));
    vec3 top = mix(diffuseColor.rgb, diffuseColor.rgb * glow, warm * .75) * (1. - .42 * min(1., foot)) * (1. - .1 * smoothstep(.39, .475, rim));
    float code = sideCode(), h = clamp((${(cap / 2).toFixed(3)} - vAt.y) / ${cap.toFixed(3)}, 0., 1.);
    float open = code < 1.5 ? .45 : code < 2.5 ? .98 : .8;
    diffuseColor.rgb = mix(diffuseColor.rgb * open * (1. - .22 * h), top, up);
  }`, '', { glow: { value: glow } });
  return m;
}

/** Pillars: dark right under the tile, darker inside holes, and they melt into the background far below. */
export function pillarMaterial(color: string, height: number, back: THREE.Color): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  patch(m, 'pillar', `{
    float code = sideCode(), d = ${(height / 2).toFixed(3)} - vAt.y;
    float lip = exp(-d * 5.);
    float k = code < 1.5 ? .4 : code < 2.5 ? 1. - .4 * lip : (.56 - .2 * lip) * mix(1., .55, smoothstep(0., 1.5, d));
    diffuseColor.rgb *= k;
  }`, `gl_FragColor.rgb = mix(gl_FragColor.rgb, back, smoothstep(${(height * 0.42).toFixed(3)}, ${(height * 0.96).toFixed(3)}, ${(height / 2).toFixed(3)} - vAt.y));`, { back: { value: back } });
  return m;
}

const flat = (vertex: string, fragment: string, uniforms: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms, vertexShader: vertex,
    fragmentShader: fragment.replace(/}\s*$/, '\n#include <colorspace_fragment>\n}'),
  });

/** The soft dark spot right under a toy. */
export const blobMaterial = (): THREE.ShaderMaterial => flat(
  'attribute float dark; varying vec2 p; varying float k; void main(){ p = position.xz * 2.; k = dark; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.); }',
  'varying vec2 p; varying float k; void main(){ float a = 1. - smoothstep(.18, 1., length(p)); gl_FragColor = vec4(.05, .04, .09, a * a * k); }');

/** Green light over plates: `info` is height, strength, and 1 for a finished lock. */
export const columnMaterial = (color: string): THREE.ShaderMaterial => flat(
  `attribute vec3 info; varying vec3 at; varying vec3 n; varying vec3 k; void main(){ at = position; n = normal; k = info;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.); }`,
  `uniform vec3 color; varying vec3 at; varying vec3 n; varying vec3 k; void main(){
    float left = (1. - at.y) * k.x;
    float line = 1. - smoothstep(.0, .07, left);
    float side = max(abs(at.x), abs(at.z)) * 2. , other = min(abs(at.x), abs(at.z)) / .37;
    float corner = smoothstep(.93, 1., other) * side;
    float a = n.y > .5 ? .2 + .5 * smoothstep(.88, .96, max(abs(at.x), abs(at.z)) / .37) : .08 + .75 * line + .25 * corner + .1 * at.y;
    a = mix(a, n.y > .5 ? .3 : .11 + .1 * at.y + .2 * corner, k.z);
    gl_FragColor = vec4(mix(color, vec3(1.), line * .35 * (1. - k.z)), min(1., a) * k.y); }`,
  { color: { value: new THREE.Color(color) } });

/** Halo on the floor around a lit plate. */
export const haloMaterial = (color: string): THREE.ShaderMaterial => flat(
  'varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.); }',
  'uniform vec3 color; varying vec2 p; void main(){ vec2 q = max(abs(p) - .27, 0.); float a = 1. - smoothstep(0., .22, length(q)); gl_FragColor = vec4(color, a * a * .7); }',
  { color: { value: new THREE.Color(color) } });

/** Charge ring: a pale track that fills up clockwise in the crew colour, then beats when a clone is ready. */
export const ringMaterial = (): THREE.ShaderMaterial => flat(
  'varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  `uniform float fill; uniform float glow; uniform vec3 color; varying vec2 p; void main(){
    float a = atan(p.x, -p.y) / 6.2831853; if (a < 0.) a += 1.;
    float r = length(p), w = fwidth(r) * 1.2, on = fill >= 1. ? 1. : step(a, fill);
    float band = smoothstep(.385 - w, .385 + w, r) * (1. - smoothstep(.475 - w, .475 + w, r));
    float rim = smoothstep(.365 - w, .365 + w, r) * (1. - smoothstep(.495 - w, .495 + w, r));
    vec3 c = mix(vec3(1.), mix(color, vec3(1.), glow), band * on);
    float al = mix(mix(.0, .9, on) * rim, mix(.34, 1., on), band);
    c = mix(c, vec3(.13, .14, .22), band * (1. - on));
    gl_FragColor = vec4(c, al * step(.01, rim)); }`,
  { fill: { value: 0 }, glow: { value: 0 }, color: { value: new THREE.Color() } });
