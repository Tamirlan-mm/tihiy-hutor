/* =================================================================
   Набор для кур, уток и пчёл: процедурные модели в плоских цветах
   (как паки Quaternius) и «стая инстансами».

   Каждое существо собрано из частей (тело, голова, крылья, лапы).
   Одна часть у всей стаи — один InstancedMesh: шесть кур рисуются
   теми же пятью вызовами, что и одна. Матрицы частей считаются
   каждый кадр по цепочке «корень → тело → голова», без выделения
   памяти (временные объекты заранее).
   ================================================================= */
import * as THREE from 'three';
import { mergeGeometries } from './lib/addons/utils/BufferGeometryUtils.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
export const damp = (k, dt) => 1 - Math.exp(-k * dt);   // доля пути за кадр для плавного догоняния

/* ---------- геометрия ---------- */
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _c = new THREE.Color();
// кусок модели: геометрия, цвет (вершинный), сдвиг/поворот/масштаб; shade(x,y,z) → множитель цвета по месту
export function piece(geo, color, o = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  if (o.warp) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { _p.fromBufferAttribute(p, i); o.warp(_p); p.setXYZ(i, _p.x, _p.y, _p.z); } }
  _e.set(...(o.r || [0, 0, 0]), o.order || 'XYZ'); _q.setFromEuler(_e);
  const s = o.s === undefined ? [1, 1, 1] : typeof o.s === 'number' ? [o.s, o.s, o.s] : o.s;
  g.applyMatrix4(_m.compose(_p.set(...(o.p || [0, 0, 0])), _q, _s.set(...s)));
  const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) {
    const k = o.shade ? o.shade(p.getX(i), p.getY(i), p.getZ(i)) : 1;
    a[i * 3] = _c.r * k; a[i * 3 + 1] = _c.g * k; a[i * 3 + 2] = _c.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
export const join = list => mergeGeometries(list);   // без нормалей — чтобы потом снова склеить с кусками
export function merged(list) { const g = mergeGeometries(list); g.computeVertexNormals(); g.computeBoundingSphere(); return g; }
// низкополигональный эллипсоид (икосаэдр 1-го деления — 80 граней, как у паков)
export const blob = (detail = 1) => new THREE.IcosahedronGeometry(1, detail);

/* ---------- материалы ---------- */
export const MAT = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 });
export const MAT2 = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });   // зеркальные части (крылья, лапы)
// [fix:core] неподвижные постройки (курятник, ульи, камни пасеки) — свой материал: MAT у кур и пчёл seasons.js метит NO_SNOW, а крыши зимой должны быть в снегу
export const MAT_STATIC = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 });

/* ---------- матрицы ---------- */
export function trs(out, x, y, z, rx = 0, ry = 0, rz = 0, s = 1, order = 'YXZ') {
  _e.set(rx, ry, rz, order); _q.setFromEuler(_e); _p.set(x, y, z);
  if (typeof s === 'number') _s.set(s, s, s); else _s.copy(s);
  return out.compose(_p, _q, _s);
}
export const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/* ---------- стая инстансами ----------
   parts: [{ name, geo, per (частей на существо), tint (свой цвет у каждого), mat, shadow }] */
export class Flock {
  constructor(root, parts, max) {
    this.max = max; this.p = {}; this.n = 0; this.list = parts;
    for (const d of parts) {
      const per = d.per || 1, im = new THREE.InstancedMesh(d.geo, d.mat || MAT, max * per);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false;
      im.castShadow = d.shadow !== false; im.receiveShadow = !!d.receive;
      for (let i = 0; i < max * per; i++) im.setMatrixAt(i, ZERO);
      if (d.tint) { for (let i = 0; i < max * per; i++) im.setColorAt(i, _c.set(0xffffff)); }
      im.count = 0; im.name = 'flock_' + d.name; im.userData.per = per;
      root.add(im); this.p[d.name] = im;
    }
  }
  set(name, i, m) { this.p[name].setMatrixAt(i, m); }
  tint(name, i, color) { const im = this.p[name]; if (im.instanceColor) { im.setColorAt(i, _c.set(color)); im.instanceColor.needsUpdate = true; } }
  hide(i) { for (const k in this.p) { const im = this.p[k], per = im.userData.per; for (let j = 0; j < per; j++) im.setMatrixAt(i * per + j, ZERO); } }
  commit(n) { this.n = n; for (const k in this.p) { const im = this.p[k]; im.count = n * im.userData.per; im.instanceMatrix.needsUpdate = true; } }
}

/* ---------- круги на воде (утки, корм на пруду) ---------- */
export function makeRipples(scene, n = 18, y = 0.105) {
  const g = new THREE.RingGeometry(0.82, 1, 24); g.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending });   // цвет круга гаснет к чёрному = исчезает
  const im = new THREE.InstancedMesh(g, mat, n); im.frustumCulled = false; im.renderOrder = 3; im.name = 'critter_ripples';
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < n; i++) im.setMatrixAt(i, ZERO);
  im.setColorAt(0, _c.set(0xffffff)); im.visible = false; scene.add(im);   // виден, только пока есть круги (update)
  const L = Array.from({ length: n }, () => ({ t: 9, life: 1, s: 1, x: 0, z: 0 }));
  let k = 0;
  const M = new THREE.Matrix4();
  return {
    mesh: im,
    add(x, z, size = 0.4, life = 1.4) { const r = L[k]; k = (k + 1) % n; r.t = 0; r.life = life; r.s = size; r.x = x; r.z = z; },
    update(dt, show = true) {
      let any = false, live = false;
      for (let i = 0; i < n; i++) {
        const r = L[i]; if (r.t >= r.life) { if (r.t < 99) { im.setMatrixAt(i, ZERO); r.t = 99; any = true; } continue; }
        r.t += dt; const u = Math.min(1, r.t / r.life), s = r.s * (0.25 + u * 1.1);
        im.setMatrixAt(i, M.makeScale(s, 1, s).setPosition(r.x, y, r.z));
        im.setColorAt(i, _c.setScalar(1 - u)); any = live = true;
      }
      if (any) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
      im.visible = live && show;   // нет кругов — нет и вызова отрисовки
    },
  };
}
