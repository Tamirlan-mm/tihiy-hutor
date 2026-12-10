import * as THREE from 'three';
import { mergeGeometries } from './lib/addons/utils/BufferGeometryUtils.js';
import { heightAt, pathMaterial } from './world.js';

/* =================================================================
   Гости и события — вещи мира, всё процедурно, в стиле паков Quaternius
   (низкополигонально, плоские цвета):
   дорога в село, почтовый ящик с флажком, посылка, кошелёк, ярмарка
   (арка, флажки и гирлянды-лампочки, палатка купца, стол с самоваром,
   скамья гармониста), гармонь, украшения двора (пугало, скворечник,
   бочка с цветами, гирлянда у крыльца, флюгер-петушок, самовар),
   падающая звезда и рой светлячков для тёплых ночей.
   Лампочки светятся без источников света: яркий цвет ловит свечение (post.js).
   ================================================================= */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const mats = {};
export const MAT = (c, o = {}) => {
  const key = c + '|' + (o.k || '') + (o.flat === false ? 's' : '');
  return mats[key] || (mats[key] = new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.9, metalness: o.m ?? 0, flatShading: o.flat ?? true, side: o.side ?? THREE.FrontSide, name: o.name || 'ev' }));
};
function part(g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, shadow = true) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m;
}
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// провисающая верёвка между двумя точками (цепная линия, упрощённо — парабола)
function sag(a, b, s, t, out = V()) { return out.lerpVectors(a, b, t).add(V(0, -4 * s * t * (1 - t), 0)); }

/* ---------- склейка неподвижного: десятки мелких деталей → несколько мешей ----------
   Все меши под root (кроме поддеревьев keep, скрытых, инстансов, скелетных и тех,
   у кого свой шейдер — ветер и т. п.) переводятся в систему root и сливаются:
   простые цветные материалы — в один материал с цветом в вершинах (по шероховатости,
   металлу, гладкости и стороне), текстурные — по своему материалу; отдельно — что
   отбрасывает тень и что нет. Пугало было 20 вызовов отрисовки, стало 1–2. */
const VC = {};
const vcMat = s => { const k = `${s.flatShading ? 1 : 0}|${s.roughness.toFixed(2)}|${s.metalness.toFixed(2)}|${s.side}`; return VC[k] || (VC[k] = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: s.flatShading, roughness: s.roughness, metalness: s.metalness, side: s.side, name: 'evBaked' })); };
const ownShader = m => m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile || m.isShaderMaterial;
// копия материала без своего шейдера (ветра) — для склеенного неподвижного
const STILL = new Map();
const stillMat = m => { let c = STILL.get(m); if (!c) { c = m.clone(); c.onBeforeCompile = THREE.Material.prototype.onBeforeCompile; c.customProgramCacheKey = THREE.Material.prototype.customProgramCacheKey; c.userData = { ...m.userData };
  c.defines = Object.assign({}, m.defines); Object.defineProperty(c, 'visible', { get: () => m.visible, set() {} });   // [fix:core] сезоны: clone() сбрасывает define'ы (листва, цветение, снег), а цветы зимой seasons.js прячет у оригинала
  STILL.set(m, c); } return c; };
const isPlain = m => m.isMeshStandardMaterial && !m.map && !m.transparent && m.opacity === 1 && !m.vertexColors && !m.alphaTest && !m.normalMap && !m.emissiveMap && (!m.emissive || m.emissive.getHex() === 0) && !m.userData.winK;
// opt.still — и материалы со своим шейдером (ветер) склеить, уже без качания (копия материала без шейдера)
export function bakeStatic(root, keep = [], opt = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4(), N3 = new THREE.Matrix3(), v = V();
  const skip = new Set(keep), list = [];
  (function walk(o) { for (const c of o.children) { if (skip.has(c) || !c.visible || c.userData.dyn) continue; if (c.isMesh && !c.isInstancedMesh && !c.isSkinnedMesh && !c.morphTargetInfluences && [].concat(c.material).every(m => !ownShader(m) || (opt.still && !m.isShaderMaterial))) list.push(c); walk(c); } })(root);
  const B = new Map();
  for (const o of list) {
    const geo = o.geometry, P = geo.attributes.position, NA = geo.attributes.normal, UV = geo.attributes.uv, idx = geo.index; if (!P) continue;
    const mats = [].concat(o.material);
    const groups = Array.isArray(o.material) && geo.groups.length ? geo.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    M.multiplyMatrices(inv, o.matrixWorld); N3.getNormalMatrix(M);
    const flip = M.determinant() < 0;
    for (const gr of groups) {
      let mat = mats[gr.materialIndex]; if (!mat || (!mat.visible && !(opt.still && ownShader(mat)))) continue;   // [fix:core] цветы, спрятанные сезоном (бочку дарят зимой), — всё равно в склейку: копия видна вместе с оригиналом
      if (ownShader(mat)) mat = stillMat(mat);
      const end = Math.min(gr.start + gr.count, idx ? idx.count : P.count), n = end - gr.start; if (n < 3) continue;
      const plain = isPlain(mat);
      // текстурный материал с цветом в вершинах (модели GLB: цветы, листва) — переносим и их цвет, иначе шейдер возьмёт пустой атрибут и выйдет чёрное
      const vcol = !plain && !!mat.vertexColors, CA = vcol ? geo.attributes.color : null;
      const key = (plain ? 'vc|' + vcMat(mat).uuid : 'm|' + mat.uuid) + `|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}`;
      let b = B.get(key);
      if (!b) B.set(key, b = { mat: plain ? vcMat(mat) : mat, plain, col: plain || vcol, cast: o.castShadow, recv: o.receiveShadow, parts: [], uv: !plain, n: 0 });
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = UV && !plain ? new Float32Array(n * 2) : null, col = b.col ? new Float32Array(n * 3) : null;
      for (let k = 0; k < n; k++) {
        const kk = flip ? k - (k % 3) + [0, 2, 1][k % 3] : k;   // зеркальный масштаб — разворачиваем обход треугольника
        const vi = idx ? idx.getX(gr.start + kk) : gr.start + kk;
        v.fromBufferAttribute(P, vi).applyMatrix4(M); v.toArray(pos, k * 3);
        if (NA) { v.fromBufferAttribute(NA, vi).applyMatrix3(N3).normalize(); v.toArray(nor, k * 3); }
        if (uv) { uv[k * 2] = UV.getX(vi); uv[k * 2 + 1] = UV.getY(vi); }
        if (plain) mat.color.toArray(col, k * 3);
        else if (col) { col[k * 3] = CA ? CA.getX(vi) : 1; col[k * 3 + 1] = CA ? CA.getY(vi) : 1; col[k * 3 + 2] = CA ? CA.getZ(vi) : 1; }   // нет атрибута — белый (цвет не меняется)
      }
      if (!NA) { const t = new THREE.BufferGeometry(); t.setAttribute('position', new THREE.BufferAttribute(pos, 3)); t.computeVertexNormals(); nor.set(t.attributes.normal.array); }
      if (!uv) b.uv = false;
      b.parts.push({ pos, nor, uv, col, n }); b.n += n;
    }
  }
  for (const o of list) o.removeFromParent();
  (function prune(o) { for (let i = o.children.length - 1; i >= 0; i--) { const c = o.children[i]; if (skip.has(c)) continue; prune(c); if (!c.children.length && (c.type === 'Group' || c.type === 'Object3D')) c.removeFromParent(); } })(root);
  for (const b of B.values()) {
    const pos = new Float32Array(b.n * 3), nor = new Float32Array(b.n * 3), uv = b.uv ? new Float32Array(b.n * 2) : null, col = b.col ? new Float32Array(b.n * 3) : null;
    let off = 0; for (const p of b.parts) { pos.set(p.pos, off * 3); nor.set(p.nor, off * 3); if (uv) uv.set(p.uv, off * 2); if (col) col.set(p.col, off * 3); off += p.n; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.name = 'evBaked'; root.add(m);
  }
  return { meshes: list.length, draws: B.size };
}

/* ---------- дорога в село: лента по рельефу ---------- */
export function buildRoad(scene, pts, w = 0.8) {
  // делим на отрезки ~0.7 м, высота — по рельефу (на поляне 0)
  const P = [];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.7));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) P.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
  }
  const v = [], uv = [], idx = []; let run = 0;
  P.forEach((p, i) => {
    const q = P[Math.min(i + 1, P.length - 1)], o = P[Math.max(i - 1, 0)];
    const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz) || 1, wk = w * 1.25 * (1 + Math.max(0, Math.hypot(p[0], p[1]) - 31) * 0.01);
    const nx = -dz / l * wk, nz = dx / l * wk;
    if (i) run += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]);
    const lift = Math.hypot(p[0], p[1]) > 30.5 ? 0.07 : 0.013;
    v.push(p[0] + nx, heightAt(p[0] + nx, p[1] + nz) + lift, p[1] + nz, p[0] - nx, heightAt(p[0] - nx, p[1] - nz) + lift, p[1] - nz);
    uv.push(0, run / 3, 1, run / 3);
    if (i) { const a = i * 2; idx.push(a - 2, a, a - 1, a - 1, a, a + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, pathMaterial()); m.renderOrder = 1; m.receiveShadow = true; m.name = 'evRoad';
  scene.add(m);
  return m;
}

/* ---------- почтовый ящик: столбик, ящик с круглой крышей, флажок ---------- */
export function buildMailbox() {
  const g = new THREE.Group(); g.name = 'evMailbox';
  const wood = MAT('#6b4a2c'), paint = MAT('#3f6a8c'), dark = MAT('#2b3b47'), brass = MAT('#c99a3a', { m: 0.4, r: 0.45 });
  part(g, new THREE.BoxGeometry(0.09, 1.05, 0.09), wood, 0, 0.52, 0);
  part(g, new THREE.BoxGeometry(0.32, 0.05, 0.16), wood, 0, 1.0, 0.02);            // полочка
  part(g, new THREE.BoxGeometry(0.26, 0.2, 0.44), paint, 0, 1.12, 0.04);
  const top = new THREE.CylinderGeometry(0.13, 0.13, 0.44, 12, 1, false, 0, Math.PI); top.rotateZ(Math.PI / 2); top.rotateX(Math.PI / 2);
  part(g, top, paint, 0, 1.22, 0.04, 0, 0, 0);
  part(g, new THREE.BoxGeometry(0.22, 0.26, 0.02), dark, 0, 1.16, 0.27);          // дверца спереди
  part(g, new THREE.BoxGeometry(0.06, 0.02, 0.03), brass, 0, 1.13, 0.29);         // ручка
  // флажок сбоку: вращается вокруг оси x (опущен — вдоль ящика, поднят — вверх)
  const flag = new THREE.Group(); flag.position.set(0.145, 1.12, -0.06);
  part(flag, new THREE.BoxGeometry(0.02, 0.025, 0.26), MAT('#8a1f18'), 0, 0, 0.13);
  part(flag, new THREE.BoxGeometry(0.02, 0.1, 0.09), MAT('#c8372d'), 0, 0.05, 0.24);
  g.add(flag);
  // табличка «ПОЧТА»
  const tex = canvasTex(128, 40, (c, w, h) => { c.fillStyle = '#e9dcc0'; c.fillRect(0, 0, w, h); c.fillStyle = '#2b3b47'; c.font = 'bold 26px Nunito, system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('ПОЧТА', w / 2, h / 2 + 1); });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.06), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
  plate.position.set(0.131, 1.11, 0.05); plate.rotation.y = Math.PI / 2; g.add(plate);
  bakeStatic(flag); bakeStatic(g, [flag]); g.userData.baked = true;
  let want = 0, cur = 0;
  return {
    g,
    setFlag(up) { want = up ? 1 : 0; },
    update(dt) {
      if (Math.abs(want - cur) < 0.001) return;
      cur += Math.sign(want - cur) * Math.min(Math.abs(want - cur), dt * 2.5);
      flag.rotation.x = -cur * Math.PI / 2;
    },
  };
}

/* ---------- посылка: коробка в бечёвке, крышка открывается ---------- */
export function buildParcel() {
  const g = new THREE.Group(); g.name = 'evParcel';
  const kraft = MAT('#c49a6c'), kraftD = MAT('#a97f55'), twine = MAT('#e6d6b0'), wax = MAT('#9b2a22');
  const W = 0.56, H = 0.36, D = 0.44;
  part(g, new THREE.BoxGeometry(W, H - 0.05, D), kraftD, 0, (H - 0.05) / 2, 0);
  part(g, new THREE.BoxGeometry(0.03, H - 0.04, D + 0.01), twine, 0, (H - 0.05) / 2, 0, 0, 0, 0, false);
  part(g, new THREE.BoxGeometry(W + 0.01, H - 0.04, 0.03), twine, 0, (H - 0.05) / 2, 0, 0, 0, 0, false);
  // крышка на петле сзади
  const lid = new THREE.Group(); lid.position.set(0, H - 0.05, -D / 2); g.add(lid);
  part(lid, new THREE.BoxGeometry(W + 0.02, 0.06, D + 0.02), kraft, 0, 0.03, D / 2);
  part(lid, new THREE.BoxGeometry(0.035, 0.065, D + 0.03), twine, 0, 0.03, D / 2, 0, 0, 0, false);
  part(lid, new THREE.BoxGeometry(W + 0.03, 0.065, 0.035), twine, 0, 0.03, D / 2, 0, 0, 0, false);
  part(lid, new THREE.CylinderGeometry(0.035, 0.035, 0.015, 10), wax, 0, 0.068, D / 2);   // сургуч
  // бирка
  const tex = canvasTex(96, 64, (c, w, h) => { c.fillStyle = '#f2e8d2'; c.fillRect(0, 0, w, h); c.strokeStyle = '#7a5a3a'; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6); c.fillStyle = '#4a3423'; c.font = 'bold 15px Nunito, sans-serif'; c.textAlign = 'center'; c.fillText('ХУТОР', w / 2, 26); c.font = '12px Nunito, sans-serif'; c.fillText('лично в руки', w / 2, 46); });
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.095), new THREE.MeshStandardMaterial({ map: tex, roughness: 1, side: THREE.DoubleSide }));
  tag.position.set(0.14, H * 0.55, D / 2 + 0.006); tag.rotation.z = -0.12; g.add(tag);
  // внутри — солома
  const hay = part(g, new THREE.BoxGeometry(W - 0.06, 0.04, D - 0.06), MAT('#d8bd6a'), 0, H - 0.09, 0, 0, 0, 0, false);
  void hay;
  bakeStatic(lid); bakeStatic(g, [lid]); g.userData.baked = true;
  let open = 0, want = 0;
  return {
    g, lid,
    open(v = true) { want = v ? 1 : 0; },
    reset() { open = want = 0; lid.rotation.x = 0; },
    update(dt) {
      if (open === want) return;
      open += Math.sign(want - open) * Math.min(Math.abs(want - open), dt * 2.2);
      const e = open < 1 ? 1 - Math.pow(1 - open, 3) : 1;
      lid.rotation.x = -e * 1.9;
    },
  };
}

/* ---------- кошелёк на счастье ---------- */
export function buildPurse() {
  const g = new THREE.Group(); g.name = 'evPurse';
  const leather = MAT('#8a4f2a'), tie = MAT('#d9b25a'), coin = MAT('#e3b341', { m: 0.5, r: 0.35 });
  const b = part(g, new THREE.SphereGeometry(0.13, 10, 8), leather, 0, 0.1, 0); b.scale.set(1, 0.8, 0.9);
  part(g, new THREE.CylinderGeometry(0.05, 0.08, 0.08, 9), leather, 0, 0.2, 0);
  part(g, new THREE.TorusGeometry(0.052, 0.012, 5, 12), tie, 0, 0.205, 0, Math.PI / 2);
  for (let i = 0; i < 4; i++) part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.01, 12), coin, 0.15 + i * 0.03, 0.008 + i * 0.002, 0.05 - i * 0.05, 0.1 * i, 0, 0.15);
  bakeStatic(g); g.userData.baked = true;
  return g;
}

/* ---------- гармонь (в руках гармониста; мехи растягиваются) ---------- */
export function buildAccordion() {
  const g = new THREE.Group(); g.name = 'evAccordion';
  // корпуса — по одному мешу на сторону, цвета деталей в вершинах (1 вызов отрисовки вместо 10)
  const side = parts => { const geos = parts.map(([geo, c, x, y, z]) => { geo.translate(x, y, z); const n = geo.attributes.position.count, col = new Float32Array(n * 3), cc = new THREE.Color(c); for (let i = 0; i < n; i++) cc.toArray(col, i * 3); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); return geo.index ? geo.toNonIndexed() : geo; }); return mergeGeometries(geos); };
  const vm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true, name: 'evAccordionBody' });
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const R = [[B(0.06, 0.24, 0.13), '#8c2a24', 0, 0, 0], [B(0.012, 0.22, 0.05), '#e8d9b0', 0.03, 0, 0.03]];
  for (let i = 0; i < 6; i++) R.push([B(0.008, 0.016, 0.016), '#f4f1e8', 0.038, -0.09 + i * 0.036, 0.03]);
  const Lp = [[B(0.06, 0.24, 0.13), '#8c2a24', 0, 0, 0]];
  for (let i = 0; i < 3; i++) Lp.push([B(0.008, 0.016, 0.016), '#f4f1e8', -0.034, -0.05 + i * 0.05, 0.02]);
  const L = new THREE.Mesh(side(Lp), vm), Rm = new THREE.Mesh(side(R), vm); g.add(L, Rm);
  // мехи: полосатая гармошка
  const tex = canvasTex(64, 16, (c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#3a2a22' : '#d9c79a'; c.fillRect(i * 8, 0, 8, h); } }, true);
  const bel = new THREE.Mesh(new THREE.BoxGeometry(1, 0.22, 0.12), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
  g.add(bel);
  for (const m of [L, Rm, bel]) m.castShadow = false;
  let w = 0.26;
  const set = width => { w = width; L.position.x = -w / 2; Rm.position.x = w / 2; bel.scale.x = Math.max(0.02, w - 0.06); tex.repeat.set(Math.max(1, w * 12), 1); };
  set(w);
  return { g, setWidth: set, get width() { return w; } };
}

/* ---------- ярмарка ---------- */
// spec: { posts:[[x,z],…], lines:[[i,j,sag],…] (между столбами), spans:[[[x,y,z],[x,y,z],sag],…], arch:{a:[x,z], b:[x,z], text},
//        stall:{x,z,r}, table:{x,z,r}, bales:[[x,z,r],…] }
export function buildFair(spec, { make, T }) {
  const g = new THREE.Group(); g.name = 'evFair';
  const wood = MAT('#6e4b2e'), woodL = MAT('#9a7046');
  const U = { uTime: { value: 0 } };
  const P = spec.posts.map(([x, z], i) => V(x, 3.05 + (i % 2) * 0.15, z));
  // столбы — одним инстансом
  const postG = new THREE.CylinderGeometry(0.06, 0.08, 3.3, 6); postG.translate(0, 1.65, 0);
  const posts = new THREE.InstancedMesh(postG, wood, P.length), M = new THREE.Matrix4();
  P.forEach((p, i) => { M.makeTranslation(p.x, 0, p.z); posts.setMatrixAt(i, M); });
  posts.castShadow = posts.receiveShadow = true; g.add(posts);
  // верёвки: по всем линиям одна склеенная геометрия
  const ropes = [], spans = [];
  const addSpan = (a, b, s) => { spans.push([a, b, s]); const pts = []; for (let k = 0; k <= 16; k++) pts.push(sag(a, b, s, k / 16)); ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.012, 4, false)); };
  for (const [i, j, s] of spec.lines || []) addSpan(P[i], P[j], s ?? 0.45);
  for (const [a, b, s] of spec.spans || []) addSpan(V(...a), V(...b), s ?? 0.45);   // произвольные точки [x,y,z]
  // арка «Ярмарка» над дорогой
  if (spec.arch) {
    const a = spec.arch, A = V(a.a[0], 0, a.a[1]), B = V(a.b[0], 0, a.b[1]), mid = A.clone().add(B).multiplyScalar(0.5), len = A.distanceTo(B), ang = Math.atan2(B.z - A.z, B.x - A.x);
    const arch = new THREE.Group(); arch.position.copy(mid); arch.rotation.y = -ang; g.add(arch);
    for (const s of [-1, 1]) { part(arch, new THREE.BoxGeometry(0.16, 3.7, 0.16), wood, s * len / 2, 1.85, 0); part(arch, new THREE.BoxGeometry(0.34, 0.1, 0.34), woodL, s * len / 2, 3.74, 0); }
    part(arch, new THREE.BoxGeometry(len + 0.5, 0.13, 0.13), wood, 0, 3.45, 0);
    const tex = canvasTex(512, 112, (c, w, h) => {
      c.fillStyle = '#b5372c'; c.fillRect(0, 0, w, h); c.fillStyle = '#e3b341'; c.fillRect(0, 6, w, 5); c.fillRect(0, h - 11, w, 5);
      for (let i = 0; i < 26; i++) { c.fillStyle = i % 2 ? '#2f5d8a' : '#e3b341'; c.beginPath(); c.arc(10 + i * 19.6, 20, 3, 0, 7); c.fill(); c.beginPath(); c.arc(10 + i * 19.6, h - 20, 3, 0, 7); c.fill(); }
      c.fillStyle = '#fff6dc'; c.font = 'bold 64px Nunito, system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(a.text || 'ЯРМАРКА', w / 2, h / 2 + 3);
    });
    const bw = Math.min(len - 0.2, 3.2), tm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    part(arch, new THREE.BoxGeometry(bw + 0.08, 0.74, 0.04), wood, 0, 3.0, 0);
    for (const s of [1, -1]) { const f = part(arch, new THREE.PlaneGeometry(bw, 0.68), tm, 0, 3.0, s * 0.022, 0, s < 0 ? Math.PI : 0, 0, false); void f; }   // надпись читается с обеих сторон
    // флажки свисают с перекладины
    const ax = arch.localToWorld.bind(arch); arch.updateMatrixWorld(true);
    addSpan(ax(V(-len / 2, 3.55, 0.05)), ax(V(len / 2, 3.55, 0.05)), 0.0);
  }
  g.add(new THREE.Mesh(mergeGeometries(ropes), MAT('#4a3a2a')));
  // флажки и лампочки вдоль верёвок
  const FLAG_COL = ['#c8372d', '#e3b341', '#2f6fa6', '#4f8f3f', '#f2ead8', '#d0602a'];
  const flagPts = [], bulbPts = [];
  for (const [a, b, s] of spans) {
    const L = a.distanceTo(b), nf = Math.max(2, Math.round(L / 0.42)), nb = Math.max(2, Math.round(L / 0.55));
    for (let k = 1; k < nf; k++) flagPts.push({ p: sag(a, b, s, k / nf), d: b.clone().sub(a).setY(0).normalize() });
    for (let k = 1; k < nb; k++) bulbPts.push(sag(a, b, s, (k - 0.5) / nb).add(V(0, -0.05, 0)));
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.13, 0, 0, 0.13, 0, 0, 0, -0.3, 0], 3));
  fg.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const fm = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, name: 'evFlag' });
  fm.onBeforeCompile = sh => {   // флажки колышутся: нижний угол сильнее
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 fw = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
      float k = -position.y;
      transformed.z += sin(uTime * 2.3 + fw.x * 1.7 + fw.z * 1.3) * k * 0.45;
      transformed.x += sin(uTime * 3.1 + fw.z * 2.1) * k * 0.08;`);
  };
  fm.customProgramCacheKey = () => 'evFlag';
  const flags = new THREE.InstancedMesh(fg, fm, flagPts.length), q = new THREE.Quaternion(), up = V(0, 1, 0), one = V(1, 1, 1), col = new THREE.Color();
  flagPts.forEach((f, i) => { q.setFromUnitVectors(V(1, 0, 0), f.d); M.compose(f.p, q, one); flags.setMatrixAt(i, M); flags.setColorAt(i, col.set(FLAG_COL[i % FLAG_COL.length])); });
  flags.castShadow = false; flags.receiveShadow = false; g.add(flags);
  // лампочки: цветное стекло днём, огоньки ночью
  const bm = new THREE.MeshBasicMaterial({ color: 0xffffff, name: 'evBulbs' }); bm.userData.keepStyle = true;
  const BULB = ['#ffd27a', '#ff8c5a', '#9fd36b', '#7ab8ff', '#ffe9b0', '#ff6f8a'];
  const bulbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.042, 1), bm, bulbPts.length);
  bulbPts.forEach((p, i) => { M.makeTranslation(p.x, p.y, p.z); bulbs.setMatrixAt(i, M); bulbs.setColorAt(i, col.set(BULB[(i * 7) % BULB.length])); });
  bulbs.castShadow = false; g.add(bulbs);
  // тёплые пятна света на земле под гирляндами (ночью) — вместо ламп: ничего не стоит
  const gc = document.createElement('canvas'); gc.width = gc.height = 64; { const c = gc.getContext('2d'), gr = c.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,176,96,1)'); gr.addColorStop(0.4, 'rgba(255,150,70,.4)'); gr.addColorStop(1, 'rgba(255,130,50,0)'); c.fillStyle = gr; c.fillRect(0, 0, 64, 64); }
  const glowM = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(gc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, name: 'evGlow' });
  glowM.userData.keepStyle = true;
  const gGeo = new THREE.PlaneGeometry(1, 1); gGeo.rotateX(-Math.PI / 2);
  const glowPts = []; for (const [a, b, s] of spans) { const L = a.distanceTo(b), n = Math.max(1, Math.round(L / 1.6)); for (let k = 0; k < n; k++) glowPts.push(sag(a, b, s, (k + 0.5) / n)); }
  const glow = new THREE.InstancedMesh(gGeo, glowM, glowPts.length);
  glowPts.forEach((p, i) => { M.compose(V(p.x, 0.03, p.z), q.identity(), V(2.6, 1, 2.6)); glow.setMatrixAt(i, M); });
  glow.renderOrder = 2; glow.castShadow = glow.receiveShadow = false; glow.visible = false; g.add(glow);
  // палатка купца: столбы, прилавок, полосатый навес, товары
  if (spec.stall) {
    const s = spec.stall, st = new THREE.Group(); st.position.set(s.x, 0, s.z); st.rotation.y = s.r || 0; g.add(st);
    const W = 2.4, D = 1.3;
    for (const [x, z, h] of [[-W / 2, D / 2, 2.2], [W / 2, D / 2, 2.2], [-W / 2, -D / 2, 2.55], [W / 2, -D / 2, 2.55]]) part(st, new THREE.BoxGeometry(0.1, h, 0.1), wood, x, h / 2, z);
    part(st, new THREE.BoxGeometry(W, 0.9, 0.5), woodL, 0, 0.45, D / 2 - 0.25);            // прилавок
    part(st, new THREE.BoxGeometry(W + 0.12, 0.06, 0.6), wood, 0, 0.92, D / 2 - 0.25);
    const stripes = canvasTex(256, 64, (c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#f2ead8' : '#2f6fa6'; c.fillRect(i * 32, 0, 32, h); } }, true);
    stripes.repeat.set(1.5, 1);
    const awn = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.4, D + 0.5), new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.95, side: THREE.DoubleSide }));
    awn.position.set(0, 2.42, 0); awn.rotation.x = -Math.PI / 2 + 0.26; awn.castShadow = true; st.add(awn);
    // фестончатый край навеса: два меша (по цвету) вместо девяти
    for (const odd of [0, 1]) { const gs = []; for (let i = odd; i < 9; i += 2) { const x = -W / 2 - 0.2 + (i + 0.5) * (W + 0.4) / 9, c = new THREE.CircleGeometry(0.14, 8, Math.PI, Math.PI); c.rotateX(-0.1); c.translate(x, 2.24, D / 2 + 0.24); gs.push(c); } part(st, mergeGeometries(gs), MAT(odd ? '#f2ead8' : '#2f6fa6', { side: THREE.DoubleSide, k: 'ds' })); }
    // товары на прилавке и у палатки
    const put = (name, opt) => { if (!T[name]) return null; const o = make(name, { ...opt, noAdd: true }); st.add(o); return o; };
    put('Pumpkin_Crop', { h: 0.32, x: -0.8, z: D / 2 - 0.28, y: 0.95 }); put('Apple_Crop', { h: 0.14, x: -0.35, z: D / 2 - 0.2, y: 0.95 }); put('Apple_Crop', { h: 0.14, x: -0.22, z: D / 2 - 0.32, y: 0.95, r: 1 });
    put('Bags', { s: 2.4, x: 0.25, z: D / 2 - 0.25, y: 0.95, r: 0.4 }); put('Package_1', { s: 2.2, x: 0.8, z: D / 2 - 0.3, y: 0.95, r: 2.6 });
    put('Crate', { s: 3.2, x: -W / 2 - 0.45, z: 0.3, r: 0.3 }); put('Crate', { s: 3.0, x: -W / 2 - 0.5, z: 0.32, y: 0.5, r: 0.9 }); put('Barrel', { s: 4.0, x: W / 2 + 0.45, z: 0.1 });
    put('Watermelon_Crop', { h: 0.3, x: W / 2 + 0.4, z: 0.85 }); put('Pumpkin_Crop', { h: 0.36, x: -W / 2 - 0.3, z: 1.0, r: 1.3 });
  }
  // стол с самоваром и пирогами
  if (spec.table) {
    const t = spec.table, tb = new THREE.Group(); tb.position.set(t.x, 0, t.z); tb.rotation.y = t.r || 0; g.add(tb);
    const cloth = canvasTex(128, 128, (c, w, h) => { c.fillStyle = '#f4eee0'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(190,50,40,.75)'; for (let i = 0; i < 8; i++) { c.fillRect(i * 16 + 4, 0, 6, h); c.fillRect(0, i * 16 + 4, w, 6); } }, true);
    part(tb, new THREE.BoxGeometry(1.7, 0.06, 0.85), new THREE.MeshStandardMaterial({ map: cloth, roughness: 0.95 }), 0, 0.78, 0);
    for (const [x, z] of [[-0.75, -0.35], [0.75, -0.35], [-0.75, 0.35], [0.75, 0.35]]) part(tb, new THREE.BoxGeometry(0.07, 0.76, 0.07), wood, x, 0.38, z);
    const sv = buildSamovar(); sv.position.set(-0.45, 0.81, 0); sv.scale.setScalar(0.85); tb.add(sv);
    const pie = MAT('#c8813f'), plate = MAT('#efe7d6', { flat: false });
    for (const [x, z] of [[0.15, -0.12], [0.55, 0.15]]) { part(tb, new THREE.CylinderGeometry(0.17, 0.14, 0.015, 18), plate, x, 0.82, z); for (let k = 0; k < 4; k++) { const b = part(tb, new THREE.SphereGeometry(0.055, 8, 6), pie, x + Math.cos(k * 1.6) * 0.07, 0.85, z + Math.sin(k * 1.6) * 0.07); b.scale.set(1.3, 0.6, 0.8); b.rotation.y = k; } }
    for (const [x, z] of [[0.05, 0.25], [-0.1, -0.28]]) { part(tb, new THREE.CylinderGeometry(0.04, 0.035, 0.08, 10), MAT('#f4f1e8', { flat: false }), x, 0.85, z); }
  }
  // тюки сена — сидеть и для вида
  for (const [x, z, r] of spec.bales || []) {
    const b = part(g, new THREE.BoxGeometry(1.0, 0.45, 0.55), MAT('#cfae55'), x, 0.225, z, 0, r || 0, 0);
    const band = MAT('#8a6b2e'); part(b, new THREE.BoxGeometry(0.04, 0.46, 0.56), band, -0.25, 0, 0); part(b, new THREE.BoxGeometry(0.04, 0.46, 0.56), band, 0.25, 0, 0);
  }
  g.traverse(o => { if (o.isMesh && o.material && o.material.name !== 'evBulbs' && o !== flags) o.receiveShadow = true; });
  const dayCol = new THREE.Color(0.55, 0.55, 0.55);
  return {
    g, U, tops: P,
    update(dt, night) {
      U.uTime.value += dt;
      const k = 0.55 + night * 2.9;   // ночью ярче 1 — ловит свечение
      if (Math.abs(bm.color.r - k) > 0.01) bm.color.copy(dayCol).setScalar(k);
      glowM.opacity = Math.max(0, night - 0.25) * 0.34; glow.visible = glowM.opacity > 0.01;
    },
  };
}

/* ---------- самовар (на столе ярмарки и украшение у дома) ---------- */
export function buildSamovar() {
  const g = new THREE.Group(); g.name = 'evSamovar';
  const brass = MAT('#c9973c', { m: 0.55, r: 0.35, flat: false, k: 'sv' }), dark = MAT('#3a2a1e'), wood = MAT('#5a3a22');
  const prof = [[0.07, 0], [0.1, 0.02], [0.06, 0.06], [0.07, 0.1], [0.16, 0.16], [0.17, 0.26], [0.15, 0.36], [0.09, 0.42], [0.06, 0.44]].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 16), brass); body.castShadow = true; g.add(body);
  part(g, new THREE.CylinderGeometry(0.03, 0.035, 0.08, 10), brass, 0, 0.48, 0);                         // труба
  part(g, new THREE.CylinderGeometry(0.05, 0.045, 0.02, 12), brass, 0, 0.525, 0);
  const pot = part(g, new THREE.SphereGeometry(0.07, 12, 8), MAT('#f1ece0', { flat: false }), 0, 0.59, 0); pot.scale.set(1, 0.75, 1);   // заварочный чайник
  part(g, new THREE.CylinderGeometry(0.01, 0.014, 0.08, 6), MAT('#f1ece0', { flat: false }), 0.07, 0.6, 0, 0, 0, -1.1);
  part(g, new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6), brass, 0.19, 0.18, 0, 0, 0, Math.PI / 2);   // краник
  part(g, new THREE.BoxGeometry(0.035, 0.02, 0.025), dark, 0.25, 0.2, 0);
  for (const s of [-1, 1]) part(g, new THREE.TorusGeometry(0.045, 0.01, 5, 10, Math.PI), wood, 0, 0.33, s * 0.175, 0, s * Math.PI / 2, 0);   // ручки
  return g;
}

/* ---------- украшения двора ---------- */
export function buildScarecrow() {
  const g = new THREE.Group(); g.name = 'evScarecrow';
  const wood = MAT('#6b4a2c'), straw = MAT('#d9bb5e'), sack = MAT('#d6c29a'), hat = MAT('#b8913f'), band = MAT('#7c3b36');
  part(g, new THREE.CylinderGeometry(0.045, 0.055, 2.1, 6), wood, 0, 1.05, 0);
  part(g, new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), wood, 0, 1.45, 0, 0, 0, Math.PI / 2);
  const shirt = canvasTex(64, 64, (c, w, h) => { c.fillStyle = '#b8443a'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(60,20,15,.5)'; for (let i = 0; i < 4; i++) { c.fillRect(i * 16 + 6, 0, 3, h); c.fillRect(0, i * 16 + 6, w, 3); } }, true);
  const sm = new THREE.MeshStandardMaterial({ map: shirt, roughness: 1, flatShading: true });
  part(g, new THREE.CylinderGeometry(0.2, 0.26, 0.62, 7), sm, 0, 1.25, 0);
  for (const s of [-1, 1]) { part(g, new THREE.CylinderGeometry(0.08, 0.1, 0.5, 6), sm, s * 0.42, 1.45, 0, 0, 0, Math.PI / 2); part(g, new THREE.ConeGeometry(0.07, 0.2, 5), straw, s * 0.74, 1.45, 0, 0, 0, s * Math.PI / 2); }
  part(g, new THREE.ConeGeometry(0.16, 0.24, 6), straw, 0, 0.86, 0, Math.PI);
  const head = part(g, new THREE.SphereGeometry(0.18, 9, 7), sack, 0, 1.74, 0); head.scale.set(1, 1.05, 0.95);
  for (const s of [-1, 1]) part(g, new THREE.BoxGeometry(0.04, 0.04, 0.02), MAT('#2a1d16'), s * 0.065, 1.77, 0.17);
  part(g, new THREE.BoxGeometry(0.12, 0.015, 0.02), MAT('#2a1d16'), 0, 1.68, 0.17, 0, 0, 0.1);
  part(g, new THREE.CylinderGeometry(0.34, 0.36, 0.03, 12), hat, 0, 1.88, 0);
  part(g, new THREE.CylinderGeometry(0.15, 0.18, 0.2, 10), hat, 0, 1.98, 0);
  part(g, new THREE.CylinderGeometry(0.182, 0.182, 0.05, 10), band, 0, 1.92, 0);
  return g;
}
export function buildBirdhouse() {
  const g = new THREE.Group(); g.name = 'evBirdhouse';
  const wood = MAT('#6b4a2c'), house = MAT('#a8794a'), roof = MAT('#7c3b36'), dark = MAT('#1e1510');
  part(g, new THREE.CylinderGeometry(0.045, 0.06, 2.4, 6), wood, 0, 1.2, 0);
  part(g, new THREE.BoxGeometry(0.3, 0.36, 0.28), house, 0, 2.55, 0);
  for (const s of [-1, 1]) part(g, new THREE.BoxGeometry(0.24, 0.025, 0.36), roof, s * 0.1, 2.8, 0, 0, 0, -s * 0.7);
  const hole = part(g, new THREE.CircleGeometry(0.05, 10), dark, 0, 2.6, 0.141, 0, 0, 0, false); void hole;
  part(g, new THREE.CylinderGeometry(0.01, 0.01, 0.1, 5), wood, 0, 2.48, 0.18, Math.PI / 2);
  // скворец на жёрдочке
  const bird = new THREE.Group(); bird.position.set(0.0, 2.5, 0.22); g.add(bird);
  const b = part(bird, new THREE.SphereGeometry(0.045, 8, 6), MAT('#2b2f3a'), 0, 0.03, 0); b.scale.set(0.8, 0.9, 1.3);
  part(bird, new THREE.ConeGeometry(0.012, 0.04, 5), MAT('#e3b341'), 0, 0.04, 0.065, Math.PI / 2);
  part(bird, new THREE.BoxGeometry(0.03, 0.01, 0.06), MAT('#2b2f3a'), 0, 0.03, -0.06, 0.4);
  g.userData.bird = bird;
  bakeStatic(bird); bakeStatic(g, [bird]); g.userData.baked = true;
  return g;
}
export function buildFlowerBarrel(make, T) {
  const g = new THREE.Group(); g.name = 'evFlowerBarrel';
  if (T.Barrel) g.add(make('Barrel', { s: 3.3, noAdd: true }));
  const top = T.Barrel ? T.Barrel.sy * 3.3 : 0.7;
  part(g, new THREE.CylinderGeometry(0.24, 0.24, 0.04, 12), MAT('#4a3220'), 0, top - 0.03, 0);
  // пышная шапка цветов: куст в середине, группы цветов по кругу
  if (T.Bush_Common_Flowers) g.add(make('Bush_Common_Flowers', { h: 0.5, y: top - 0.08, noAdd: true }));
  const fl = ['Flower_3_Group', 'Flower_4_Group', 'Flower_3_Single', 'Flower_4_Single', 'Flower_1', 'Flower_2'];
  for (let i = 0; i < 10; i++) { const n = fl[i % fl.length]; if (!T[n]) continue; const a = i * 0.63 * Math.PI, r = 0.12 + (i % 2) * 0.08; g.add(make(n, { h: 0.3 + (i % 3) * 0.07, x: Math.cos(a) * r, z: Math.sin(a) * r, y: top - 0.04, r: a, noAdd: true })); }
  bakeStatic(g, [], { still: true }); g.userData.baked = true;   // цветы в бочке не качаются — зато 2–3 вызова вместо 20
  return g;
}
export function buildWeathervane() {
  const g = new THREE.Group(); g.name = 'evVane';
  const iron = MAT('#2f3236', { m: 0.4, r: 0.5 }), gold = MAT('#c9973c', { m: 0.5, r: 0.4 });
  part(g, new THREE.CylinderGeometry(0.02, 0.025, 1.1, 6), iron, 0, 0.55, 0);
  // крестовина сторон света с шариками на концах
  part(g, new THREE.BoxGeometry(0.5, 0.012, 0.012), iron, 0, 0.7, 0);
  part(g, new THREE.BoxGeometry(0.012, 0.012, 0.5), iron, 0, 0.7, 0);
  for (const [x, z] of [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]]) part(g, new THREE.SphereGeometry(0.022, 6, 5), gold, x, 0.7, z);
  const top = new THREE.Group(); top.position.y = 1.05; g.add(top);
  part(top, new THREE.BoxGeometry(0.7, 0.012, 0.012), iron, 0, 0, 0);
  const tip = new THREE.ConeGeometry(0.035, 0.1, 4); tip.rotateZ(-Math.PI / 2);
  part(top, tip, iron, 0.38, 0, 0);
  // петушок — силуэт
  const s = new THREE.Shape();
  s.moveTo(-0.22, 0); s.lineTo(0.12, 0); s.quadraticCurveTo(0.2, 0.08, 0.16, 0.2); s.lineTo(0.2, 0.26); s.lineTo(0.15, 0.3); s.lineTo(0.12, 0.36); s.lineTo(0.08, 0.31);
  s.quadraticCurveTo(0.03, 0.2, -0.04, 0.16); s.quadraticCurveTo(-0.14, 0.2, -0.24, 0.42); s.quadraticCurveTo(-0.3, 0.2, -0.22, 0);
  const rg = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false }); rg.translate(0, 0.01, -0.006);
  part(top, rg, gold, 0, 0, 0);
  g.userData.top = top;
  bakeStatic(top); bakeStatic(g, [top]); g.userData.baked = true;
  return g;
}
// гирлянда-лампочки между точками (у крыльца)
export function buildStringLights(anchors, sagK = 0.35) {
  const g = new THREE.Group(); g.name = 'evStringLights';
  const ropes = [], pts = [];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1], b = anchors[i], c = []; for (let k = 0; k <= 12; k++) c.push(sag(a, b, sagK, k / 12));
    ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(c), 16, 0.01, 4, false));
    const n = Math.max(3, Math.round(a.distanceTo(b) / 0.32)); for (let k = 1; k < n; k++) pts.push(sag(a, b, sagK, k / n).add(V(0, -0.04, 0)));
  }
  g.add(new THREE.Mesh(mergeGeometries(ropes), MAT('#3a2c1e')));
  const bm = new THREE.MeshBasicMaterial({ color: 0xffffff, name: 'evBulbs' }); bm.userData.keepStyle = true;
  const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.035, 1), bm, pts.length), M = new THREE.Matrix4(), col = new THREE.Color();
  pts.forEach((p, i) => { M.makeTranslation(p.x, p.y, p.z); im.setMatrixAt(i, M); im.setColorAt(i, col.set(i % 2 ? '#ffd27a' : '#ffb35c')); });
  im.castShadow = false; g.add(im);
  const dayCol = new THREE.Color();
  return { g, update(night) { const k = 0.5 + night * 3.2; if (Math.abs(bm.color.r - k) > 0.01) bm.color.copy(dayCol.setScalar(k)); } };
}

/* ---------- блюда новых рецептов — для ужина за столом (meals.js: тот же сценарий, своя посуда и еда) ---------- */
export function eventDishes() {
  const mesh = (g, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const plate = (g, c = '#e9e2d0', r = 0.12) => mesh(g, new THREE.CylinderGeometry(r, r * 0.8, 0.012, 22), MAT(c, { flat: false }), 0, 0.006, 0);
  const smooth = c => MAT(c, { flat: false });
  return {
    // [fix:content] оладьи (id blini — ради сохранений): пышные кружочки горкой и розетка со сметаной, по одному в руку —
    // не стопка тонких блинов, как у «Блинов с мёдом» (meals.js bliny)
    blini(g) {
      plate(g, '#e9e2d0', 0.125);
      const cakes = [];
      [[0.025, 0], [-0.006, 0.043], [-0.056, 0.027], [-0.056, -0.027], [-0.006, -0.043], [-0.02, 0]].forEach(([x, z], i) => { const c = mesh(g, new THREE.SphereGeometry(0.031, 12, 6), smooth(i % 2 ? '#d99a44' : '#e2a852'), x, 0.017 + (i === 5 ? 0.015 : 0), z); c.scale.set(1, 0.36, 1); c.rotation.y = i; cakes.push(c); });
      mesh(g, new THREE.CylinderGeometry(0.03, 0.023, 0.022, 14), smooth('#7b9bb5'), 0.068, 0.017, 0.055);
      const cream = mesh(g, new THREE.SphereGeometry(0.026, 10, 6, 0, Math.PI * 2, 0, 1.6), smooth('#f6f1e2'), 0.068, 0.025, 0.055); cream.scale.y = 0.45;
      return {
        tool: 'hand', crumbs: '#e2a852', scoop: V(-0.02, 0.04, 0),
        piece: () => { const p = new THREE.Group(); const c = mesh(p, new THREE.SphereGeometry(0.029, 10, 6), smooth('#e2a852'), 0, 0.03, 0); c.scale.set(1, 0.36, 1); return p; },
        bite(k) { const left = Math.round(cakes.length * (1 - k)); cakes.forEach((c, i) => { c.visible = i < left; }); cream.scale.y = 0.45 * Math.max(0.25, 1 - k); },
      };
    },
    // пирожки горкой: по одному в руку
    pirozhki(g) {
      plate(g, '#a0794e', 0.13);   // доска
      const buns = [];
      for (let i = 0; i < 5; i++) { const a = i * 1.26, r = i < 4 ? 0.05 : 0; const b = mesh(g, new THREE.CapsuleGeometry(0.027, 0.03, 4, 10), smooth(i % 2 ? '#c9853f' : '#bd7a36'), Math.cos(a) * r, 0.03 + (i === 4 ? 0.026 : 0), Math.sin(a) * r); b.rotation.set(0, a + 1.4, Math.PI / 2); b.scale.set(0.72, 1, 1); buns.push(b); }   // пухлые, чуть приплюснутые
      return {
        tool: 'hand', crumbs: '#d9a861', scoop: V(0.04, 0.05, 0.02),
        piece: () => { const p = new THREE.Group(); const b = mesh(p, new THREE.CapsuleGeometry(0.024, 0.028, 4, 10), smooth('#c9853f'), 0, 0.03, 0); b.rotation.z = Math.PI / 2; b.scale.set(0.75, 1, 1); return p; },
        bite(k) { const left = Math.round(buns.length * (1 - k)); buns.forEach((b, i) => { b.visible = buns.length - 1 - i < left; }); },
      };
    },
    // кукурузные лепёшки: стопка из трёх, отламывает куски
    lepeshki(g) {
      plate(g, '#d9cdb4', 0.12);
      const cakes = [];
      for (let i = 0; i < 3; i++) { const c = mesh(g, new THREE.CylinderGeometry(0.075, 0.078, 0.014, 14), MAT(i % 2 ? '#e7c15a' : '#dcb24c'), (i - 1) * 0.006, 0.02 + i * 0.015, (1 - i) * 0.005); c.rotation.y = i * 0.9; cakes.push(c); }
      return {
        tool: 'hand', crumbs: '#e7c15a', scoop: V(0.05, 0.05, 0),
        piece: () => { const p = new THREE.Group(); const w = mesh(p, new THREE.CylinderGeometry(0.045, 0.045, 0.014, 6, 1, false, 0, 1.1), MAT('#e7c15a'), 0, 0.03, 0); w.rotation.x = Math.PI / 2; return p; },
        bite(k) { const a = 1 - k; cakes.forEach((c, i) => { const s = clamp01(a * 3 - (cakes.length - 1 - i)); c.visible = s > 0.05; c.scale.set(0.5 + 0.5 * s, 1, 0.5 + 0.5 * s); }); },
      };
    },
    // компот в кружке, рядом пара ягод и долька яблока
    compot(g) {
      plate(g, '#e9e2d0', 0.1);
      for (let i = 0; i < 4; i++) mesh(g, new THREE.SphereGeometry(0.009, 6, 5), smooth(i % 2 ? '#7a1f3a' : '#a8323e'), 0.05 + Math.cos(i * 1.7) * 0.018, 0.018, -0.03 + Math.sin(i * 2.3) * 0.018);
      const sl = mesh(g, new THREE.CylinderGeometry(0.024, 0.024, 0.01, 8, 1, false, 0, Math.PI), MAT('#f2e3b0'), 0.055, 0.016, 0.035); sl.rotation.x = Math.PI / 2;
      const mug = new THREE.Group(); g.add(mug); mug.position.set(-0.02, 0.012, 0.01);
      mesh(mug, new THREE.CylinderGeometry(0.036, 0.033, 0.1, 16, 1, true), MAT('#d9c7a2', { flat: false, side: THREE.DoubleSide, k: 'mugc' }), 0, 0.05, 0);
      mesh(mug, new THREE.CylinderGeometry(0.033, 0.033, 0.006, 16), smooth('#d9c7a2'), 0, 0.003, 0);
      const h = mesh(mug, new THREE.TorusGeometry(0.022, 0.006, 6, 12, Math.PI), smooth('#c4ae84'), 0.04, 0.055, 0); h.rotation.z = -Math.PI / 2;
      const drink = mesh(mug, new THREE.CircleGeometry(0.033, 16), new THREE.MeshStandardMaterial({ color: '#b5524a', roughness: 0.15 }), 0, 0.09, 0); drink.rotation.x = -Math.PI / 2; drink.castShadow = false;
      return { tool: 'mug', mug, scoop: V(-0.02, 0.07, 0.01), bite(k) { drink.position.y = 0.09 - 0.08 * k; drink.scale.setScalar(1 - 0.06 * k); drink.visible = k < 0.98; } };
    },
  };
}
const clamp01 = x => Math.max(0, Math.min(1, x));

/* ---------- падающая звезда: яркая голова и тающий хвост, всегда лицом к камере ---------- */
export function buildShootingStar(scene) {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(12), a = new Float32Array([1, 1, 0, 0]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aT', new THREE.BufferAttribute(a, 1));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uOp: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: 'attribute float aT; varying float vT; void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform float uOp; varying float vT; void main(){ float k = pow(vT, 2.2); gl_FragColor = vec4(vec3(1., .95, .82) * (k * 3.5 + .05) * uOp, 1.); }',
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false; mesh.name = 'evStar';
  // голова — мягкая точка
  const c = document.createElement('canvas'); c.width = c.height = 64; const g2 = c.getContext('2d'); const gr = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,240,210,.6)'); gr.addColorStop(1, 'rgba(255,230,200,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
  const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  head.renderOrder = 2; mesh.add(head);
  scene.add(mesh);
  const S = { t: 0, D: 1.3, from: V(), dir: V(), len: 30, on: false };
  const H = V(), Tl = V(), side = V(), view = V();
  return {
    mesh, get on() { return S.on; },
    // dir — направление полёта (в мире), from — начало (относительно камеры), D — длительность
    start(from, dir, D = 1.3) { S.from.copy(from); S.dir.copy(dir).normalize(); S.t = 0; S.D = D; S.on = true; mesh.visible = true; },
    update(dt, camera) {
      if (!S.on) return;
      S.t += dt; const u = S.t / S.D;
      if (u >= 1) { S.on = false; mesh.visible = false; return; }
      const fade = Math.min(1, u * 5) * Math.min(1, (1 - u) * 3);
      mat.uniforms.uOp.value = fade;
      const travel = 70 * u, tail = 26 * Math.min(1, u * 2.5);
      H.copy(S.from).addScaledVector(S.dir, travel).add(camera.position);
      Tl.copy(H).addScaledVector(S.dir, -tail);
      view.copy(H).sub(camera.position).normalize(); side.crossVectors(S.dir, view).normalize();
      const w = 0.5;
      pos[0] = H.x + side.x * w; pos[1] = H.y + side.y * w; pos[2] = H.z + side.z * w;
      pos[3] = H.x - side.x * w; pos[4] = H.y - side.y * w; pos[5] = H.z - side.z * w;
      pos[6] = Tl.x + side.x * w * 0.15; pos[7] = Tl.y + side.y * w * 0.15; pos[8] = Tl.z + side.z * w * 0.15;
      pos[9] = Tl.x - side.x * w * 0.15; pos[10] = Tl.y - side.y * w * 0.15; pos[11] = Tl.z - side.z * w * 0.15;
      geo.attributes.position.needsUpdate = true;
      head.position.copy(H); head.scale.setScalar(6 * (0.6 + 0.4 * fade)); head.material.opacity = fade;
    },
  };
}

/* ---------- светлячки тёплых ночей: свой рой, движение в шейдере ---------- */
export function buildFireflySwarm(scene, spots, n) {
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sp = spots[i % spots.length], a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * sp.r;
    p.set([sp.x + Math.cos(a) * r, 0.25 + Math.random() * 2.2, sp.z + Math.sin(a) * r], i * 3); s[i] = Math.random();
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
  const u = { uTime: { value: 0 }, uScale: { value: 800 }, uOp: { value: 0 } };
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uTime, uScale; attribute float seed; varying float vA; varying float vH;
      void main(){
        float t = uTime * (.5 + seed * .6);
        vec3 p = position + vec3(sin(t * .41 + seed * 29.) * 1.6 + sin(t * 1.3 + seed * 3.) * .3, sin(t * .9 + seed * 11.) * .45, cos(t * .33 + seed * 17.) * 1.6 + cos(t * 1.2 + seed * 7.) * .3);
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        vA = pow(max(0., sin(uTime * (.9 + seed * 1.1) + seed * 40.)), 2.5);
        vH = seed;
        gl_PointSize = clamp(.12 * uScale / max(-mv.z, .3), 1.5, 16.);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uOp; varying float vA; varying float vH;
      void main(){ float r = length(gl_PointCoord - .5); float core = 1. - smoothstep(.0, .17, r), halo = 1. - smoothstep(.1, .5, r);
        vec3 c = mix(vec3(.75, 1., .35), vec3(1., .9, .45), step(.8, vH)) * (core * 5. + halo * halo * .9);
        gl_FragColor = vec4(c * vA * uOp, 1.); }`,
  }));
  m.frustumCulled = false; m.renderOrder = 5; m.visible = false; m.name = 'evFireflies'; scene.add(m);
  return { m, u };
}
