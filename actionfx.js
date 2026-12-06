import * as THREE from 'three';

/* =================================================================
   Частицы действий героя: щепки, комья земли, вода из лейки, брызги,
   сердечки, молоко, клочки шерсти, пар. Всё из двух пулов:
   - «твёрдые» кусочки (InstancedMesh: кубик / шарик / сердечко), кувыркаются и падают;
   - «мягкие» (Points со своей текстурой): пыль, пар, брызги — растут и тают.
   ================================================================= */
let scene = null;
const rand = (a, b) => a + Math.random() * (b - a);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

function heartGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.5); s.bezierCurveTo(-0.15, -0.3, -0.55, -0.1, -0.5, 0.2); s.bezierCurveTo(-0.45, 0.5, -0.1, 0.55, 0, 0.3);
  s.bezierCurveTo(0.1, 0.55, 0.45, 0.5, 0.5, 0.2); s.bezierCurveTo(0.55, -0.1, 0.15, -0.3, 0, -0.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1, curveSegments: 6 });
  g.center(); return g;
}
function tuftGeo() { const g = new THREE.IcosahedronGeometry(0.5, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.8 + Math.random() * 0.35; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k); } g.computeVertexNormals(); return g; }

const SOLID = {};    // kind -> { mesh, items: [] }
const SOLID_DEF = {
  box:   { geo: () => new THREE.BoxGeometry(1, 1, 1), n: 120, mat: { roughness: 0.9, flatShading: true } },
  ball:  { geo: () => new THREE.IcosahedronGeometry(0.5, 0), n: 160, mat: { roughness: 0.4, flatShading: true } },
  heart: { geo: heartGeo, n: 24, mat: { roughness: 0.5, emissive: 0x5a0a14 } },
  tuft:  { geo: tuftGeo, n: 40, mat: { roughness: 1, flatShading: true } },
};
let soft = null;     // Points
const SOFT_N = 260;

export function init(sc) {
  scene = sc;
  for (const k in SOLID_DEF) {
    const d = SOLID_DEF[k], mat = new THREE.MeshStandardMaterial({ color: 0xffffff, ...d.mat });
    const m = new THREE.InstancedMesh(d.geo(), mat, d.n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; m.frustumCulled = false; m.castShadow = k !== 'ball'; m.receiveShadow = false;
    m.setColorAt(0, _c.set(0xffffff)); m.name = 'actfx_' + k;
    scene.add(m); SOLID[k] = { mesh: m, items: [], n: d.n };
  }
  // мягкие частицы: размер и прозрачность у каждой своя
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SOFT_N * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SOFT_N * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(SOFT_N), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(SOFT_N), 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { scale: { value: 600 } }, transparent: true, depthWrite: false,
    vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying float vA; varying vec3 vC; uniform float scale;
      void main(){ vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; varying vec3 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float a = vA * smoothstep(0.5, 0.25, r); gl_FragColor = vec4(vC, a); }`,
  });
  soft = new THREE.Points(g, mat); soft.frustumCulled = false; soft.renderOrder = 5; soft.name = 'actfx_soft';
  soft.userData.items = []; scene.add(soft);
}

/* ---------- запуск ---------- */
// твёрдая частица: kind, позиция, скорость, размер (м), цвет, opts: { life, g (гравитация), spin, floor, bounce, drag, grow, float }
export function solid(kind, p, v, size, color, o = {}) {
  const S = SOLID[kind]; if (!S) return null;
  if (S.items.length >= S.n) S.items.shift();
  const it = { p: new THREE.Vector3().copy(p), v: new THREE.Vector3().copy(v), r: new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)), w: o.spin != null ? new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(o.spin) : new THREE.Vector3(rand(-8, 8), rand(-8, 8), rand(-8, 8)),
    size: typeof size === 'number' ? new THREE.Vector3(size, size, size) : new THREE.Vector3().copy(size), color: new THREE.Color(color), t: 0, life: o.life ?? 1.2,
    g: o.g ?? 9.8, floor: o.floor ?? 0, bounce: o.bounce ?? 0.25, drag: o.drag ?? 0.2, face: o.face || null, pop: o.pop ?? 0.08, rest: false };
  S.items.push(it); return it;
}
// мягкая частица: позиция, скорость, размер, цвет, opts: { life, g, grow, alpha, drag, floor }
export function puff(p, v, size, color, o = {}) {
  const L = soft.userData.items; if (L.length >= SOFT_N) L.shift();
  const it = { p: new THREE.Vector3().copy(p), v: new THREE.Vector3().copy(v), size, color: new THREE.Color(color), t: 0, life: o.life ?? 0.8, g: o.g ?? 0, grow: o.grow ?? 1.5, a: o.alpha ?? 0.6, drag: o.drag ?? 1.5, floor: o.floor ?? -1e9, onFloor: o.onFloor || null };
  L.push(it); return it;
}

/* ---------- готовые эффекты ---------- */
const WOOD = ['#c99a62', '#b07f4a', '#e0bb85', '#8a5a32'];
export function chips(p, dir, n = 12, colors = WOOD) {
  for (let i = 0; i < n; i++) {
    const s = rand(0.025, 0.06);
    solid('box', p, new THREE.Vector3(rand(-1.6, 1.6) + dir.x * 1.2, rand(1.4, 3.2), rand(-1.6, 1.6) + dir.z * 1.2), new THREE.Vector3(s, s * 0.35, s * rand(1, 2)), colors[i % colors.length], { life: rand(0.9, 1.6), floor: 0.005 });
  }
  for (let i = 0; i < 5; i++) puff(p, new THREE.Vector3(rand(-0.5, 0.5), rand(0.3, 0.8), rand(-0.5, 0.5)), rand(0.12, 0.2), '#d9c7a4', { life: 0.7, alpha: 0.45 });
}
export function soil(p, n = 8, power = 1) {
  for (let i = 0; i < n; i++) {
    const s = rand(0.025, 0.05);
    solid('box', p, new THREE.Vector3(rand(-0.7, 0.7) * power, rand(0.9, 1.8) * power, rand(-0.7, 0.7) * power), s, i % 2 ? '#5a3e26' : '#7a5636', { life: rand(0.6, 1.0), floor: p.y - 0.02, spin: 10 });
  }
  for (let i = 0; i < 4; i++) puff(p, new THREE.Vector3(rand(-0.3, 0.3), rand(0.2, 0.5), rand(-0.3, 0.3)), rand(0.1, 0.18), '#a68a66', { life: 0.6, alpha: 0.5 });
}
export function dust(p, n = 6, color = '#cbb894', size = 0.15) {
  for (let i = 0; i < n; i++) puff(p, new THREE.Vector3(rand(-0.6, 0.6), rand(0.05, 0.35), rand(-0.6, 0.6)), rand(size * 0.7, size * 1.2), color, { life: rand(0.5, 0.8), alpha: 0.45 });
}
export function drop(p, v, color = '#8fd0ff', size = 0.028, floor = 0, o = {}) {
  return solid('ball', p, v, size, color, { life: o.life ?? 1.2, floor, bounce: 0, spin: 0, g: o.g ?? 9.8, pop: 0, ...o });
}
export function splash(p, n = 6, color = '#a8dcff') {
  for (let i = 0; i < n; i++) solid('ball', p, new THREE.Vector3(rand(-0.6, 0.6), rand(0.6, 1.3), rand(-0.6, 0.6)), rand(0.015, 0.026), color, { life: 0.5, floor: p.y - 0.05, bounce: 0, spin: 0, pop: 0 });
}
export function hearts(p, n = 3) {
  for (let i = 0; i < n; i++) {
    const h = solid('heart', _p.copy(p).add(new THREE.Vector3(rand(-0.15, 0.15), rand(0, 0.1), rand(-0.15, 0.15))), new THREE.Vector3(rand(-0.15, 0.15), rand(0.45, 0.7), rand(-0.15, 0.15)), rand(0.1, 0.14), i % 2 ? '#ff5d7a' : '#ff7f95', { life: rand(1.2, 1.6), g: 0, spin: 0, floor: -1e9, face: 'cam', pop: 0.25 });
    if (h) { h.delay = i * 0.22; h.wob = rand(0, 6); }
  }
}
export function wool(p, n = 4) {
  for (let i = 0; i < n; i++) solid('tuft', p, new THREE.Vector3(rand(-0.5, 0.5), rand(0.5, 1.2), rand(-0.5, 0.5)), rand(0.08, 0.13), i % 2 ? '#f4f0e4' : '#e8e1cf', { life: rand(1.4, 2), g: 2.2, drag: 2.2, spin: 3, floor: 0.02, bounce: 0.1 });
}
export function steam(p, n = 2) {
  for (let i = 0; i < n; i++) puff(_p.copy(p).add(new THREE.Vector3(rand(-0.08, 0.08), 0, rand(-0.08, 0.08))), new THREE.Vector3(rand(-0.05, 0.05), rand(0.35, 0.6), rand(-0.05, 0.05)), rand(0.08, 0.13), '#f4f4f4', { life: rand(1.0, 1.5), alpha: 0.32, grow: 2.4, drag: 0.6 });
}
export function sparkle(p, n = 6, color = '#fff2a8') {
  for (let i = 0; i < n; i++) puff(p, new THREE.Vector3(rand(-0.6, 0.6), rand(0.4, 1.1), rand(-0.6, 0.6)), rand(0.05, 0.08), color, { life: 0.6, alpha: 0.9, grow: 0.2, drag: 2 });
}

/* ---------- кадр ---------- */
let camPos = new THREE.Vector3();
export function update(dt, camera) {
  if (!scene) return;
  if (camera) camPos.copy(camera.position);
  for (const k in SOLID) {
    const S = SOLID[k], m = S.mesh; let n = 0;
    for (let i = S.items.length - 1; i >= 0; i--) {
      const it = S.items[i];
      if (it.delay > 0) { it.delay -= dt; continue; }
      it.t += dt; if (it.t >= it.life) { S.items.splice(i, 1); continue; }
      if (!it.rest) {
        it.v.y -= it.g * dt; it.v.multiplyScalar(Math.max(0, 1 - it.drag * dt));
        it.p.addScaledVector(it.v, dt);
        if (it.p.y < it.floor) {
          it.p.y = it.floor;
          if (Math.abs(it.v.y) > 0.6 && it.bounce > 0) { it.v.y = -it.v.y * it.bounce; it.v.x *= 0.5; it.v.z *= 0.5; it.w.multiplyScalar(0.5); }
          else { it.rest = true; it.v.set(0, 0, 0); }
        }
        it.r.x += it.w.x * dt; it.r.y += it.w.y * dt; it.r.z += it.w.z * dt;
      }
    }
    // порядок отрисовки: от старых к новым
    for (const it of S.items) {
      if (it.delay > 0) continue;
      const k1 = it.t / it.life, popIn = it.pop > 0 ? Math.min(1, it.t / it.pop) : 1;
      const grow = popIn < 1 ? 1 + 2.70158 * Math.pow(popIn - 1, 3) + 1.70158 * Math.pow(popIn - 1, 2) : 1;   // easeOutBack
      const fade = k1 > 0.75 ? 1 - (k1 - 0.75) / 0.25 : 1;
      _s.copy(it.size).multiplyScalar(Math.max(0.001, grow * fade));
      if (it.face === 'cam') {
        _p.copy(it.p); _p.x += Math.sin(it.t * 3 + it.wob) * 0.04;
        _q.setFromEuler(_e.set(0, Math.atan2(camPos.x - it.p.x, camPos.z - it.p.z), Math.sin(it.t * 4 + it.wob) * 0.25));
        _m.compose(_p, _q, _s);
      } else _m.compose(it.p, _q.setFromEuler(it.r), _s);
      m.setMatrixAt(n, _m); m.setColorAt(n, it.color); n++;
    }
    m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  const L = soft.userData.items, g = soft.geometry, P = g.attributes.position.array, C = g.attributes.color.array, Z = g.attributes.size.array, A = g.attributes.alpha.array;
  let n = 0;
  for (let i = L.length - 1; i >= 0; i--) { const it = L[i]; it.t += dt; if (it.t >= it.life) { L.splice(i, 1); continue; } it.v.y -= it.g * dt; it.v.multiplyScalar(Math.max(0, 1 - it.drag * dt)); it.p.addScaledVector(it.v, dt); if (it.p.y < it.floor) { it.p.y = it.floor; if (it.onFloor) { it.onFloor(it); it.onFloor = null; } } }
  for (const it of L) {
    const k = it.t / it.life;
    P[n * 3] = it.p.x; P[n * 3 + 1] = it.p.y; P[n * 3 + 2] = it.p.z;
    C[n * 3] = it.color.r; C[n * 3 + 1] = it.color.g; C[n * 3 + 2] = it.color.b;
    Z[n] = it.size * (1 + (it.grow - 1) * k); A[n] = it.a * Math.min(1, it.t / 0.08) * (1 - k) * (1 - k * 0.3);
    n++;
  }
  g.setDrawRange(0, n);
  for (const a of ['position', 'color', 'size', 'alpha']) g.attributes[a].needsUpdate = true;
}
export function setPixelScale(h) { if (soft) soft.material.uniforms.scale.value = h * 0.6; }
