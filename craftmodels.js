import * as THREE from 'three';
import { mergeGeometries } from './lib/addons/utils/BufferGeometryUtils.js';

/* =================================================================
   Модели для ремёсел и украшений двора — процедурные, low-poly,
   плоские цвета, как у паков Quaternius.

   Чтобы не плодить вызовы отрисовки, неподвижные части каждой вещи
   «запекаются» в один меш с цветами в вершинах (bake): горшок с цветами,
   пугало или сыроварня — 1–2 вызова вместо десятка. Подвижные части
   (винт пресса, дверца коптильни, птичка) лежат в группах с userData.keep
   и остаются отдельными.

   Каждая вещь стоит на земле в начале координат, «лицом» в +Z.
   ================================================================= */

const VC = {
  front: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, flatShading: true }),
  double: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, flatShading: true, side: THREE.DoubleSide }),
  smooth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, flatShading: false }),
};
for (const k in VC) VC[k].userData.keepStyle = true;   // цвета уже приглушены при запекании (style.js их не трогает)

// материалы-«краски»: только носители цвета для запекания (и для частей, которые не запекаются)
const mats = {};
export function C(c, o = {}) {
  const k = c + (o.side ? 'd' : '') + (o.smooth ? 's' : '') + (o.m ? 'm' + o.m : '') + (o.e ? 'e' : '');
  if (mats[k]) return mats[k];
  const p = { color: c, roughness: o.r ?? 0.85, metalness: o.m ?? 0, flatShading: !o.smooth, side: o.side ? THREE.DoubleSide : THREE.FrontSide };
  if (o.e) p.emissive = new THREE.Color(o.e);
  return (mats[k] = new THREE.MeshStandardMaterial(p));
}
function part(g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
}
const box = (g, w, h, d, mat, x, y, z, rx, ry, rz) => part(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
const cyl = (g, r1, r2, h, seg, mat, x, y, z, rx, ry, rz) => part(g, new THREE.CylinderGeometry(r1, r2, h, seg), mat, x, y, z, rx, ry, rz);
const sph = (g, r, mat, x, y, z, sx = 1, sy = 1, sz = 1, ws = 7, hs = 5) => { const m = part(g, new THREE.SphereGeometry(r, ws, hs), mat, x, y, z); m.scale.set(sx, sy, sz); return m; };
const lathe = (pts, seg = 12) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
const keep = (g, name) => { const k = new THREE.Group(); k.userData.keep = true; if (name) k.name = name; g.add(k); return k; };
// детерминированный случайный ряд: одна и та же вещь всегда выглядит одинаково
export function rng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/* ---------- запекание ---------- */
const _hsl = {}, _col = new THREE.Color(), _inv = new THREE.Matrix4(), _mw = new THREE.Matrix4();
function tone(c) {   // как style.js: кислотное приглушаем, совсем тёмное чуть поднимаем
  c.getHSL(_hsl, THREE.SRGBColorSpace); let { h, s, l } = _hsl;
  if (s > 0.72) s = 0.72 + (s - 0.72) * 0.4;
  if (l < 0.1) l = 0.1 + (l - 0.1) * 0.5;
  return c.setHSL(h, s, l, THREE.SRGBColorSpace);
}
export function bake(root) {
  root.updateMatrixWorld(true); _inv.copy(root.matrixWorld).invert();
  const lists = { front: [], double: [], smooth: [] }, drop = [];
  root.traverse(o => {
    if (!o.isMesh || o.userData.keep || o.isInstancedMesh) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (p.userData.keep) return;
    const m = o.material; if (Array.isArray(m) || !m.color || m.map || m.transparent || m.vertexColors) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(_mw.multiplyMatrices(_inv, o.matrixWorld));
    tone(_col.copy(m.color));
    const n = g.attributes.position.count, ca = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { ca[i * 3] = _col.r; ca[i * 3 + 1] = _col.g; ca[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(ca, 3));
    lists[m.side === THREE.DoubleSide ? 'double' : !m.flatShading ? 'smooth' : 'front'].push(g); drop.push(o);
  });
  for (const o of drop) o.removeFromParent();
  for (const k in lists) {
    if (!lists[k].length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(lists[k]), VC[k]); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = 'baked_' + k;
    lists[k].forEach(g => g.dispose());
    root.add(mesh);
  }
  return root;
}

/* ---------- палитра ---------- */
const P = {
  wood: '#9b6a3c', woodD: '#6e4a2c', woodL: '#c79a62', plank: '#a8794a', bark: '#6b4528',
  iron: '#4a4d50', ironD: '#2f3133', stone: '#8d8a82', stoneD: '#6f6c66',
  straw: '#d9b74a', strawD: '#b8973a', cloth: '#efe9da', green: '#4f7a34', greenD: '#3c5f28', soil: '#4a3220',
  terra: '#c2643a', terraD: '#9c4b2a', red: '#b5452f', copper: '#c8743a',
};
const FLOWER_COLS = ['#d9473a', '#e87aa0', '#f0cf3c', '#f4f0e4', '#8a5ac8', '#5a8ad8', '#ee8a3a', '#d65a8a'];

/* ---------- мелкие части ---------- */
// цветок: стебель, пара листьев, венчик из лепестков вокруг серединки
function flower(g, x, z, h, col, R) {
  const stem = C(P.green), leaf = C(P.greenD);
  cyl(g, 0.007, 0.01, h, 4, stem, x, h / 2, z, (R() - 0.5) * 0.15, 0, (R() - 0.5) * 0.15);
  for (let i = 0; i < 2; i++) { const a = R() * 6.28, y = h * (0.25 + i * 0.25); const l = sph(g, 0.045, leaf, x + Math.cos(a) * 0.03, y, z + Math.sin(a) * 0.03, 0.35, 0.12, 1, 5, 3); l.rotation.set(0.4, a, 0); }
  const top = new THREE.Group(); top.position.set(x, h, z); top.rotation.set((R() - 0.5) * 0.6, R() * 6.28, (R() - 0.5) * 0.6); g.add(top);
  const n = 5 + (R() * 2 | 0), pr = 0.03 + R() * 0.012, pm = C(col);
  for (let i = 0; i < n; i++) { const a = i / n * 6.283; sph(top, pr, pm, Math.cos(a) * pr * 1.1, 0, Math.sin(a) * pr * 1.1, 1, 0.35, 0.65, 6, 4).rotation.y = -a; }
  sph(top, pr * 0.55, C(col === '#f0cf3c' ? '#8a5a2a' : '#f0cf3c'), 0, 0.008, 0, 1, 0.6, 1, 6, 4);
}
// пучок соломы
function straw(g, x, y, z, dir, n, R, len = 0.14) {
  const m = [C(P.straw), C(P.strawD)];
  for (let i = 0; i < n; i++) {
    const c = part(g, new THREE.ConeGeometry(0.014, len * (0.7 + R() * 0.6), 3), m[i % 2], x, y, z);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dir.x + (R() - 0.5) * 0.7, dir.y + (R() - 0.5) * 0.7, dir.z + (R() - 0.5) * 0.7).normalize());
    c.translateY(len * 0.45);
  }
}

/* =================================================================
   КРАСИВЫЕ МЕЛОЧИ: шишка, камешек, перо
   ================================================================= */
let coneGeo = null;
export function cone(seed = 1) {
  if (!coneGeo) {   // зигзаг в профиле — кольца чешуек
    const p = [[0, 0], [0.025, 0.006], [0.02, 0.016], [0.036, 0.028], [0.026, 0.04], [0.038, 0.054], [0.026, 0.068], [0.032, 0.082], [0.016, 0.096], [0.003, 0.108], [0, 0.11]];
    coneGeo = lathe(p, 7);
  }
  const g = new THREE.Group(); const R = rng(seed);
  const m = part(g, coneGeo, C(R() < 0.5 ? '#7a4e2a' : '#8a5a32'), 0, 0.035, 0, Math.PI / 2 + (R() - 0.5) * 0.3, R() * 6.28, 0);
  m.rotation.order = 'YXZ'; g.userData.kind = 'cone';
  return g;
}
export function pebble(seed = 1) {
  const R = rng(seed + 7), g = new THREE.Group();
  const cols = ['#d9d4c8', '#9aa3a8', '#c9b8a0', '#7d8a8f', '#e8e2d6'];
  const geo = new THREE.IcosahedronGeometry(0.05, 1);
  const m = part(g, geo, C(cols[R() * cols.length | 0], { smooth: true, r: 0.45 }), 0, 0.018, 0);
  m.scale.set(1, 0.42, 0.72 + R() * 0.2); m.rotation.y = R() * 6.28; g.userData.kind = 'pebble';
  return g;
}
export function feather(seed = 1) {
  const R = rng(seed + 13), g = new THREE.Group();
  const cols = [['#f4f0e8', '#c9c2b4'], ['#c9a77a', '#7a5a3a'], ['#9aa3b0', '#4a5260'], ['#e8dcc8', '#a0462a']];
  const [c1, c2] = cols[R() * cols.length | 0];
  const s = new THREE.Shape(); s.moveTo(0, 0); s.bezierCurveTo(0.03, 0.04, 0.035, 0.12, 0.004, 0.2); s.bezierCurveTo(-0.02, 0.13, -0.028, 0.05, 0, 0);
  const vane = part(g, new THREE.ShapeGeometry(s, 4), C(c1, { side: true }), 0, 0.006, 0, -Math.PI / 2, 0, 0);
  const tip = new THREE.Shape(); tip.moveTo(0.002, 0.15); tip.bezierCurveTo(0.02, 0.17, 0.012, 0.19, 0.004, 0.2); tip.bezierCurveTo(-0.01, 0.18, -0.014, 0.165, 0.002, 0.15);
  part(g, new THREE.ShapeGeometry(tip, 3), C(c2, { side: true }), 0, 0.007, 0, -Math.PI / 2, 0, 0);
  cyl(g, 0.0025, 0.0035, 0.23, 3, C('#e8e0cc'), 0, 0.008, -0.095, Math.PI / 2, 0, 0);
  void vane; g.rotation.y = R() * 6.28; g.userData.kind = 'feather';
  const w = new THREE.Group(); w.add(g); w.userData.kind = 'feather'; return w;
}
export const BIT = { cone, pebble, feather };

/* =================================================================
   СЫРОВАРНЯ: стол-пресс. Винт с воротком опускает гнёт на сырницу,
   на нижней полке зреют головки сыра.
   ================================================================= */
export function cheesePress() {
  const g = new THREE.Group(); g.name = 'cr_press';
  const w = C(P.wood), wd = C(P.woodD), wl = C(P.woodL);
  // невысокий стол: столешница 0,72
  box(g, 1.0, 0.06, 0.6, wl, 0, 0.69, 0);
  for (const [x, z] of [[-0.44, -0.24], [0.44, -0.24], [-0.44, 0.24], [0.44, 0.24]]) box(g, 0.07, 0.69, 0.07, wd, x, 0.345, z);
  box(g, 0.92, 0.04, 0.5, w, 0, 0.24, 0);                      // нижняя полка (верх 0,26)
  box(g, 0.86, 0.05, 0.05, wd, 0, 0.1, -0.24); box(g, 0.86, 0.05, 0.05, wd, 0, 0.1, 0.24);
  // поддон с носиком
  const PX = 0.1;
  box(g, 0.46, 0.03, 0.4, w, PX, 0.735, 0);
  for (const [sx, sz, wx, wz] of [[0, -0.19, 0.46, 0.025], [0, 0.19, 0.46, 0.025], [-0.22, 0, 0.025, 0.4], [0.22, 0, 0.025, 0.4]]) box(g, wx, 0.04, wz, wd, PX + sx, 0.765, sz);
  box(g, 0.05, 0.025, 0.16, wd, PX + 0.15, 0.74, 0.25);         // носик к краю стола
  // рама: две стойки и поперечина
  box(g, 0.07, 0.46, 0.08, wd, PX - 0.27, 0.98, 0); box(g, 0.07, 0.46, 0.08, wd, PX + 0.27, 0.98, 0);
  box(g, 0.66, 0.09, 0.1, w, PX, 1.2, 0);
  cyl(g, 0.045, 0.045, 0.11, 8, C(P.iron), PX, 1.2, 0);        // гайка в поперечине
  // сырница: обруч на поддоне
  part(g, new THREE.CylinderGeometry(0.145, 0.145, 0.12, 14, 1, true), C(P.woodL, { side: true }), PX, 0.81, 0);
  for (const y of [0.775, 0.845]) part(g, new THREE.TorusGeometry(0.147, 0.008, 4, 14), C(P.iron), PX, y, 0, Math.PI / 2, 0, 0);
  // творог в сырнице (растёт при наливании) и подвижный винт с гнётом
  const curd = keep(g, 'curd'); curd.position.set(PX, 0.755, 0);
  const cm = part(curd, new THREE.CylinderGeometry(0.138, 0.138, 1, 14), C('#f6f1e2', { smooth: true }), 0, 0.5, 0); cm.castShadow = false;
  curd.scale.y = 0.001; curd.visible = false;
  const screw = keep(g, 'screw'); screw.position.set(PX, 1.04, 0);
  cyl(screw, 0.13, 0.13, 0.035, 14, wl, 0, 0.018, 0);            // гнёт
  cyl(screw, 0.022, 0.022, 0.47, 7, C('#7d8287', { m: 0.3 }), 0, 0.265, 0);   // винт
  for (let i = 0; i < 6; i++) part(screw, new THREE.TorusGeometry(0.024, 0.005, 3, 8), C('#5d6267', { m: 0.3 }), 0, 0.1 + i * 0.07, 0, Math.PI / 2, 0, 0.3);
  const handle = new THREE.Group(); handle.position.y = 0.52; screw.add(handle);
  cyl(handle, 0.016, 0.016, 0.42, 6, wd, 0, 0, 0, 0, 0, Math.PI / 2);
  sph(handle, 0.03, wl, -0.21, 0, 0); sph(handle, 0.03, wl, 0.21, 0, 0);
  // головки на полке: в тряпице зреют, жёлтые — готовы
  const wheels = keep(g, 'wheels');
  for (const x of [-0.22, 0.2]) {
    const wg = new THREE.Group(); wg.position.set(x, 0.26, 0.02); wheels.add(wg);
    const raw = new THREE.Group(), ripe = new THREE.Group(); wg.add(raw, ripe);
    part(raw, new THREE.CylinderGeometry(0.13, 0.13, 0.1, 14), C('#efe9da'), 0, 0.05, 0);
    part(raw, new THREE.TorusGeometry(0.1, 0.012, 3, 10), C('#c9b89a'), 0, 0.101, 0, Math.PI / 2, 0, 0);   // узелок тряпицы
    part(ripe, new THREE.CylinderGeometry(0.13, 0.13, 0.1, 14), C('#efc14e'), 0, 0.05, 0);
    part(ripe, new THREE.CylinderGeometry(0.131, 0.131, 0.02, 14), C('#d99a2a'), 0, 0.09, 0);
    bake(raw); bake(ripe);
    raw.name = 'raw'; ripe.name = 'ripe'; wg.visible = false;
  }
  // бидон у ножки стола и мисочка под носиком
  const can = new THREE.Group(); can.position.set(-0.68, 0, 0.12); g.add(can);
  part(can, lathe([[0, 0], [0.13, 0], [0.14, 0.04], [0.14, 0.34], [0.09, 0.42], [0.06, 0.46], [0.065, 0.5], [0, 0.5]], 12), C('#b8c0c4', { m: 0.3 }), 0, 0, 0);
  part(can, new THREE.TorusGeometry(0.06, 0.008, 4, 10, Math.PI), C(P.iron), 0, 0.5, 0);
  box(can, 0.29, 0.03, 0.03, C('#8d969b', { m: 0.3 }), 0, 0.22, 0, 0, 0, 0);
  const bowl = new THREE.Group(); bowl.position.set(PX + 0.15, 0, 0.47); g.add(bowl);
  part(bowl, lathe([[0, 0], [0.07, 0], [0.11, 0.05], [0.115, 0.07], [0.1, 0.07], [0.06, 0.02], [0, 0.02]], 12), C(P.woodL, { side: true }), 0, 0, 0);
  const whey = keep(bowl, 'whey'); part(whey, new THREE.CircleGeometry(0.095, 12), C('#f1ebc4', { smooth: true }), 0, 0.03, 0, -Math.PI / 2, 0, 0).castShadow = false; whey.visible = false;
  bake(screw);   // винт с гнётом и воротком — одним мешем (вороток остаётся группой для точек хвата)
  g.userData = { curd, screw, handle, wheels: wheels.children, whey, moldTop: new THREE.Vector3(PX, 0.87, 0), spout: new THREE.Vector3(PX + 0.15, 0.74, 0.33), bowl: new THREE.Vector3(PX + 0.15, 0.04, 0.47), curdBase: 0.755, screwUp: 1.04, screwDown: 0.8, can: new THREE.Vector3(-0.68, 0, 0.12) };
  bake(g);
  return g;
}

/* =================================================================
   ВЕРСТАК: стол с тисками, доска с инструментами, корзинка
   ================================================================= */
export function workbench() {
  const g = new THREE.Group(); g.name = 'cr_bench';
  const w = C(P.wood), wd = C(P.woodD), wl = C(P.woodL), iron = C(P.iron);
  box(g, 1.3, 0.07, 0.62, wl, 0, 0.82, 0);
  for (const [x, z] of [[-0.58, -0.25], [0.58, -0.25], [-0.58, 0.25], [0.58, 0.25]]) box(g, 0.08, 0.82, 0.08, wd, x, 0.41, z);
  box(g, 1.2, 0.04, 0.52, w, 0, 0.22, 0);
  // доска с инструментами
  box(g, 0.06, 0.62, 0.06, wd, -0.6, 1.16, -0.29); box(g, 0.06, 0.62, 0.06, wd, 0.6, 1.16, -0.29);
  box(g, 1.26, 0.5, 0.03, w, 0, 1.15, -0.3);
  box(g, 1.3, 0.05, 0.12, wd, 0, 1.42, -0.25);                     // полочка сверху
  // молоток, пила, клещи — висят на доске
  box(g, 0.03, 0.26, 0.025, wl, -0.42, 1.1, -0.27); box(g, 0.1, 0.035, 0.035, iron, -0.42, 1.23, -0.27);
  box(g, 0.22, 0.09, 0.01, C('#aeb4b8', { m: 0.3 }), -0.1, 1.15, -0.275, 0, 0, 0.1); box(g, 0.07, 0.06, 0.03, wd, 0.03, 1.13, -0.27, 0, 0, 0.1);
  box(g, 0.02, 0.2, 0.02, C(P.red), 0.25, 1.1, -0.27, 0, 0, 0.15); box(g, 0.02, 0.2, 0.02, C(P.red), 0.29, 1.1, -0.27, 0, 0, -0.15);
  box(g, 0.04, 0.24, 0.025, wl, 0.45, 1.12, -0.27); box(g, 0.025, 0.05, 0.025, iron, 0.45, 1.25, -0.27);
  // баночки с гвоздями на полочке
  for (let i = 0; i < 3; i++) cyl(g, 0.035, 0.035, 0.08, 8, C(['#7d8a8f', '#b08455', '#5a7a8a'][i]), -0.45 + i * 0.12, 1.485, -0.24);
  // тиски слева
  box(g, 0.12, 0.1, 0.1, iron, -0.52, 0.9, 0.22); box(g, 0.12, 0.1, 0.03, iron, -0.52, 0.9, 0.3);
  cyl(g, 0.012, 0.012, 0.14, 6, C('#8d969b', { m: 0.3 }), -0.52, 0.89, 0.35, Math.PI / 2, 0, 0);
  // корзинка с шишками на нижней полке и пара прутиков на столе
  const R = rng(5);
  part(g, lathe([[0, 0], [0.13, 0], [0.17, 0.12], [0.18, 0.13], [0.165, 0.13], [0.12, 0.02], [0, 0.02]], 10), C('#b08455', { side: true }), 0.32, 0.24, 0.02);
  for (let i = 0; i < 4; i++) { const c = cone(i + 3); c.scale.setScalar(0.9); c.position.set(0.32 + Math.cos(i * 1.6) * 0.07, 0.31, 0.02 + Math.sin(i * 1.6) * 0.07); c.rotation.y = R() * 6; g.add(c); }
  for (let i = 0; i < 3; i++) cyl(g, 0.006, 0.006, 0.42, 4, C(P.bark), 0.3 + i * 0.03, 0.865, -0.1 + i * 0.04, 0, 0.2 + i * 0.3, Math.PI / 2);
  g.userData = { work: new THREE.Vector3(0.02, 0.856, 0.06) };
  bake(g);
  return g;
}

/* =================================================================
   КОПТИЛЬНЯ: каменная топка, деревянный шкафчик с дверцей и крюками,
   жестяная труба. Рыба висит внутри.
   ================================================================= */
export function smokehouse() {
  const g = new THREE.Group(); g.name = 'cr_smoke';
  const st = C(P.stone), sd = C(P.stoneD), w = C(P.plank), wd = C(P.woodD);
  // топка
  box(g, 0.74, 0.34, 0.64, st, 0, 0.17, 0);
  for (let i = 0; i < 5; i++) box(g, 0.75, 0.012, 0.65, sd, 0, 0.06 + i * 0.065, 0);
  box(g, 0.3, 0.17, 0.02, C('#1f1712'), 0, 0.14, 0.321);
  const glowM = new THREE.MeshBasicMaterial({ color: 0x000000 }); const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.13), glowM); glow.position.set(0, 0.13, 0.333); glow.userData.keep = true; g.add(glow);
  // шкафчик
  box(g, 0.66, 0.86, 0.58, w, 0, 0.77, -0.01);
  for (let i = 0; i < 5; i++) box(g, 0.012, 0.86, 0.59, wd, -0.26 + i * 0.13, 0.77, -0.01);
  box(g, 0.56, 0.74, 0.02, C('#1f1712'), 0, 0.78, 0.285);       // тёмное нутро за дверцей
  // крыша двускатная
  box(g, 0.44, 0.035, 0.76, C('#6b4528'), -0.19, 1.29, -0.01, 0, 0, 0.55);
  box(g, 0.44, 0.035, 0.76, C('#6b4528'), 0.19, 1.29, -0.01, 0, 0, -0.55);
  box(g, 0.05, 0.05, 0.78, wd, 0, 1.4, -0.01);
  // труба
  cyl(g, 0.05, 0.05, 0.46, 8, C('#5d6267', { m: 0.3 }), 0.16, 1.48, -0.14);
  cyl(g, 0.085, 0.07, 0.05, 8, C('#4a4d50', { m: 0.3 }), 0.16, 1.73, -0.14);
  // перекладина с крюками и рыба (видна, когда дверца открыта)
  cyl(g, 0.012, 0.012, 0.5, 5, C(P.iron), 0, 1.07, 0.1, 0, 0, Math.PI / 2);
  const fish = keep(g, 'fish');
  for (let i = 0; i < 4; i++) { const f = fishModel(i); f.position.set(-0.18 + i * 0.12, 1.06, 0.1); f.visible = false; fish.add(f); }
  // дверца на петлях слева
  const door = keep(g, 'door'); door.position.set(-0.3, 0, 0.3);
  box(door, 0.58, 0.76, 0.03, w, 0.29, 0.78, 0);
  box(door, 0.5, 0.05, 0.035, wd, 0.29, 1.05, 0.006); box(door, 0.5, 0.05, 0.035, wd, 0.29, 0.5, 0.006);
  box(door, 0.05, 0.6, 0.035, wd, 0.29, 0.78, 0.006, 0, 0, 0.72);
  cyl(door, 0.015, 0.015, 0.08, 6, C(P.iron), 0.52, 0.8, 0.035, Math.PI / 2, 0, 0);
  // щепа для дыма у стенки
  for (let i = 0; i < 4; i++) box(g, 0.2, 0.06, 0.07, C(i % 2 ? '#c99a62' : '#b07f4a'), 0.5, 0.03 + (i > 1 ? 0.06 : 0), -0.1 + (i % 2) * 0.09, 0, 0.3 + i * 0.4, 0);
  bake(door);
  g.userData = { door, fish: fish.children, glow: glowM, pipe: new THREE.Vector3(0.16, 1.78, -0.14), mouth: new THREE.Vector3(0, 0.14, 0.34), handle: new THREE.Vector3(0.52, 0.8, 0.035) };
  bake(g);
  return g;
}
// рыбка, подвешенная за хвост (верх — хвост); цвет меняется при копчении
const FISH_RAW = new THREE.Color('#b9c4cc'), FISH_SMOKED = new THREE.Color('#b87a3a');
export function fishModel(i = 0) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: FISH_RAW.clone(), roughness: 0.5, flatShading: true });
  const bg = new THREE.SphereGeometry(0.05, 7, 5).toNonIndexed(); bg.scale(0.45, 1.7, 0.95); bg.translate(0, -0.1, 0);
  const tg = new THREE.ConeGeometry(0.035, 0.06, 4).toNonIndexed(); tg.scale(0.3, 1, 1); tg.rotateZ(Math.PI); tg.translate(0, -0.005, 0);
  for (const q of [bg, tg]) for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal') q.deleteAttribute(k);
  g.add(new THREE.Mesh(mergeGeometries([bg, tg]), mat));
  g.rotation.y = (i % 2 ? 0.3 : -0.2);
  g.userData.mat = mat;
  g.userData.smoke = k => mat.color.copy(FISH_RAW).lerp(FISH_SMOKED, k);
  g.traverse(o => { if (o.isMesh) o.castShadow = false; });   // видна, только пока дверца открыта
  return g;
}

/* =================================================================
   РЕКВИЗИТ ДЕЙСТВИЙ (живёт в мире, пока идёт действие)
   ================================================================= */
// кринка с молоком: горлышко вверх (+Y), носик в +Z
export function jug() {
  const g = new THREE.Group();
  part(g, lathe([[0, 0], [0.07, 0], [0.09, 0.05], [0.095, 0.12], [0.075, 0.18], [0.06, 0.2], [0.07, 0.23], [0.064, 0.235], [0.052, 0.21]], 12), C('#a0532e', { side: true }), 0, 0, 0);
  part(g, lathe([[0.072, 0.17], [0.062, 0.195], [0.072, 0.232], [0.064, 0.236]], 12), C('#efe6cf', { side: true }), 0, 0, 0);
  const milk = part(g, new THREE.CircleGeometry(0.05, 10), C('#fbf8ef'), 0, 0.2, 0, -Math.PI / 2, 0, 0); milk.castShadow = false;
  part(g, new THREE.TorusGeometry(0.05, 0.01, 4, 8, Math.PI), C('#a0532e'), 0, 0.12, -0.085, 0, Math.PI / 2, Math.PI / 2);
  g.userData = { lip: new THREE.Vector3(0, 0.235, 0.07), milk };
  return g;
}
// головка сыра
export function cheeseWheel() {
  const g = new THREE.Group();
  part(g, new THREE.CylinderGeometry(0.13, 0.13, 0.1, 14), C('#efc14e'), 0, 0, 0);
  part(g, new THREE.CylinderGeometry(0.131, 0.131, 0.02, 14), C('#d99a2a'), 0, -0.01, 0);
  return g;
}
// медный таз для варенья с ручками; уровень — setFill(0..1), цвет варенья — setColor
export function basin() {
  const g = new THREE.Group();
  part(g, lathe([[0, 0], [0.13, 0], [0.19, 0.06], [0.21, 0.085], [0.2, 0.09], [0.18, 0.065], [0.12, 0.01], [0, 0.01]], 16), C(P.copper, { side: true, m: 0.4, r: 0.35 }), 0, 0, 0);
  for (const s of [-1, 1]) part(g, new THREE.TorusGeometry(0.04, 0.008, 4, 8, Math.PI), C('#9a5a2a', { m: 0.4 }), s * 0.215, 0.075, 0, 0, Math.PI / 2 * s, Math.PI / 2 * -s);
  const mat = new THREE.MeshStandardMaterial({ color: '#9a1f2e', roughness: 0.25 });
  const jam = new THREE.Mesh(new THREE.CircleGeometry(1, 16), mat); jam.rotation.x = -Math.PI / 2; jam.castShadow = false; g.add(jam);
  g.userData = { setFill(k) { jam.visible = k > 0.01; jam.position.y = 0.012 + k * 0.06; const r = 0.125 + k * 0.06; jam.scale.set(r, r, 1); }, mat };
  g.userData.setFill(0);
  return g;
}
// длинная деревянная ложка: рукоять по +Y, черпачок на конце
export function spoon() {
  const g = new THREE.Group();
  part(g, new THREE.CylinderGeometry(0.011, 0.014, 0.44, 6), C('#d9b27a'), 0, 0.22, 0);
  const b = part(g, new THREE.SphereGeometry(0.038, 8, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), C('#d9b27a', { side: true }), 0, 0.46, 0.012, -Math.PI / 2, 0, 0);
  b.scale.set(1, 1, 0.5);
  g.userData = { tip: new THREE.Vector3(0, 0.47, 0.02) };
  return g;
}
// миска с ягодами/яблоками
export function fruitBowl(color, n = 7) {
  const g = new THREE.Group(), R = rng(n * 3);
  part(g, lathe([[0, 0], [0.06, 0], [0.11, 0.05], [0.12, 0.07], [0.105, 0.07], [0.055, 0.015], [0, 0.015]], 12), C(P.woodL, { side: true }), 0, 0, 0);
  const fr = new THREE.Group(); g.add(fr);
  for (let i = 0; i < n; i++) { const a = R() * 6.28, r = R() * 0.06; sph(fr, color.size, C(color.c), Math.cos(a) * r, 0.05 + R() * 0.02, Math.sin(a) * r, 1, 1, 1, 6, 4); }
  g.userData = { fruits: fr };
  return g;
}
// банка варенья: тело цвета варенья, «стекло» у горлышка, тряпичная крышечка с бечёвкой
export function jar(color = '#8a1f2a', cap = '#b5452f') {
  const g = new THREE.Group();
  part(g, lathe([[0, 0], [0.04, 0], [0.046, 0.01], [0.046, 0.085], [0.038, 0.1], [0.032, 0.105], [0, 0.105]], 10), C(color, { r: 0.3 }), 0, 0, 0);
  part(g, new THREE.CylinderGeometry(0.034, 0.038, 0.016, 10), C('#dfe8e4', { r: 0.3 }), 0, 0.104, 0);
  part(g, new THREE.CylinderGeometry(0.045, 0.05, 0.022, 10), C(cap), 0, 0.118, 0);
  part(g, new THREE.TorusGeometry(0.04, 0.004, 3, 10), C('#e8dcb8'), 0, 0.106, 0, Math.PI / 2, 0, 0);
  return g;
}
export const JAM_COL = { berry: '#7a1f2e', apple: '#d08a2a', orange: '#e0782a' };
export const JAM_CAP = { berry: '#b5452f', apple: '#e8dfcc', orange: '#4f74a8' };

/* =================================================================
   ПОЛКА ДЛЯ БАНОК в доме (на западной стене)
   ================================================================= */
export function jamShelf() {
  const g = new THREE.Group(); g.name = 'cr_shelf';
  const w = C(P.wood), wd = C(P.woodD);
  for (const y of [0, 0.37]) {
    box(g, 0.22, 0.035, 0.95, w, 0, y, 0);
    for (const z of [-0.4, 0.4]) { const b = box(g, 0.18, 0.12, 0.03, wd, -0.02, y - 0.07, z); b.scale.set(1, 1, 1); }
  }
  g.userData.slots = [];
  for (const y of [0.018, 0.388]) for (let i = 0; i < 5; i++) g.userData.slots.push(new THREE.Vector3(0.01, y, -0.36 + i * 0.18));
  bake(g);
  return g;
}

/* =================================================================
   УКРАШЕНИЯ ДВОРА
   ================================================================= */
// горшок с цветами
export function flowerPot(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 101);
  part(g, lathe([[0, 0], [0.12, 0], [0.13, 0.02], [0.17, 0.25], [0.19, 0.255], [0.195, 0.3], [0.17, 0.3], [0.16, 0.27], [0, 0.27]], 12), C(P.terra), 0, 0, 0);
  part(g, new THREE.TorusGeometry(0.19, 0.012, 4, 14), C(P.terraD), 0, 0.27, 0, Math.PI / 2, 0, 0);
  cyl(g, 0.165, 0.165, 0.02, 12, C(P.soil), 0, 0.28, 0);
  const col = FLOWER_COLS[R() * FLOWER_COLS.length | 0], col2 = FLOWER_COLS[R() * FLOWER_COLS.length | 0];
  const n = 4 + (R() * 2 | 0);
  for (let i = 0; i < n; i++) { const a = i / n * 6.28 + R(), r = i ? 0.09 : 0; const f = new THREE.Group(); f.position.y = 0.28; g.add(f); flower(f, Math.cos(a) * r, Math.sin(a) * r, 0.22 + R() * 0.16, i % 3 ? col : col2, R); }
  for (let i = 0; i < 5; i++) { const a = R() * 6.28; sph(g, 0.06, C(P.greenD), Math.cos(a) * 0.1, 0.33, Math.sin(a) * 0.1, 1, 0.45, 0.6, 5, 3).rotation.y = a; }
  return bake(g);
}
// клумба: кольцо камней, земля, много цветов
export function flowerBed(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 202);
  cyl(g, 0.68, 0.7, 0.07, 18, C('#5a3e26'), 0, 0.035, 0);
  const n = 13;
  for (let i = 0; i < n; i++) { const a = i / n * 6.283, s = 0.09 + R() * 0.04; const m = part(g, new THREE.IcosahedronGeometry(s, 0), C(R() < 0.5 ? '#a09a8e' : '#bdb6a6'), Math.cos(a) * 0.72, s * 0.45, Math.sin(a) * 0.72); m.scale.set(1.3, 0.75, 1); m.rotation.y = -a + R(); }
  const cols = [FLOWER_COLS[R() * 8 | 0], FLOWER_COLS[R() * 8 | 0], FLOWER_COLS[R() * 8 | 0]];
  for (let i = 0; i < 16; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 0.55; flower(g, Math.cos(a) * r, Math.sin(a) * r, 0.18 + R() * 0.22 + (r < 0.25 ? 0.1 : 0), cols[i % 3], R); }
  for (let i = 0; i < 9; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 0.55; sph(g, 0.07, C(i % 2 ? P.green : P.greenD), Math.cos(a) * r, 0.09, Math.sin(a) * r, 1, 0.5, 0.7, 5, 3).rotation.y = a; }
  return bake(g);
}
// скворечник на столбе; птичка — отдельная подвижная часть
export function birdhouse(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 303);
  const wd = C(P.woodD), wl = C(P.woodL);
  box(g, 0.07, 1.62, 0.07, wd, 0, 0.81, 0);
  box(g, 0.24, 0.3, 0.22, wl, 0, 1.78, 0);
  box(g, 0.2, 0.02, 0.2, wd, 0, 1.64, 0.02);
  const roof = C(R() < 0.5 ? '#4f6b3a' : '#7c3b36');
  box(g, 0.2, 0.025, 0.3, roof, -0.08, 1.98, 0, 0, 0, 0.6); box(g, 0.2, 0.025, 0.3, roof, 0.08, 1.98, 0, 0, 0, -0.6);
  part(g, new THREE.CircleGeometry(0.045, 10), C('#1f1712'), 0, 1.8, 0.111);
  cyl(g, 0.008, 0.008, 0.08, 4, wd, 0, 1.72, 0.14, Math.PI / 2, 0, 0);
  // подкос
  box(g, 0.04, 0.3, 0.04, wd, 0, 1.5, -0.08, 0.5, 0, 0);
  const bird = keep(g, 'bird'); bird.position.set(0, 1.73, 0.17);
  const inner = new THREE.Group(); bird.add(inner);
  const body = C('#7a6a5a'), chest = C('#e07a3a');
  sph(inner, 0.04, body, 0, 0.035, -0.01, 0.85, 0.85, 1.2, 7, 5);
  sph(inner, 0.032, chest, 0, 0.03, 0.02, 0.8, 0.9, 0.7, 7, 5);
  sph(inner, 0.026, body, 0, 0.08, 0.025, 1, 1, 1, 7, 5);
  part(inner, new THREE.ConeGeometry(0.008, 0.025, 4), C('#e0b03a'), 0, 0.078, 0.058, Math.PI / 2, 0, 0);
  box(inner, 0.04, 0.008, 0.06, body, 0, 0.04, -0.07, 0.4, 0, 0);
  for (const s of [-1, 1]) sph(inner, 0.005, C('#151515'), s * 0.017, 0.088, 0.04, 1, 1, 1, 4, 3);
  bake(inner); inner.traverse(o => { if (o.isMesh) o.castShadow = false; });
  g.userData = { bird, inner };
  return bake(g);
}
// лавочка со спинкой: сиденье на высоте 0,45, сидящий смотрит в +Z
export function bench() {
  const g = new THREE.Group();
  const pl = C(P.plank), fr = C(P.woodD);
  box(g, 1.25, 0.045, 0.17, pl, 0, 0.43, 0.09); box(g, 1.25, 0.045, 0.17, pl, 0, 0.43, -0.09);
  for (const x of [-0.52, 0.52]) {
    box(g, 0.06, 0.43, 0.06, fr, x, 0.215, 0.14);
    const back = box(g, 0.06, 0.92, 0.06, fr, x, 0.46, -0.16, -0.08, 0, 0); void back;
    box(g, 0.06, 0.05, 0.36, fr, x, 0.39, 0);
    box(g, 0.07, 0.04, 0.34, fr, x, 0.66, 0.0);                   // подлокотник
    box(g, 0.05, 0.24, 0.05, fr, x, 0.54, 0.14);
  }
  box(g, 1.25, 0.08, 0.03, pl, 0, 0.66, -0.185, -0.08, 0, 0); box(g, 1.25, 0.08, 0.03, pl, 0, 0.82, -0.2, -0.08, 0, 0);
  box(g, 1.04, 0.04, 0.04, fr, 0, 0.12, 0.0);
  g.userData.seat = { x: 0, z: 0.02 };
  return bake(g);
}
// фонарик на столбе с кронштейном; стёкла светятся вечером (материал общий — см. GLOW)
export const GLOW = {
  lamp: new THREE.MeshStandardMaterial({ color: '#f3dca8', emissive: new THREE.Color('#ffb85c'), emissiveIntensity: 0, roughness: 0.4 }),
  bulbs: new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(0.7, 0.7, 0.7) }),
};
GLOW.lamp.userData.keepStyle = true;
let haloTex = null;
function haloTexture() {
  if (!haloTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,230,180,1)'); gr.addColorStop(0.3, 'rgba(255,200,120,.45)'); gr.addColorStop(1, 'rgba(255,190,110,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); haloTex = new THREE.CanvasTexture(c); haloTex.colorSpace = THREE.SRGBColorSpace;
  }
  return haloTex;
}
export function halo(size = 0.9, color = 0xffc070) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
  s.scale.setScalar(size); s.userData.keep = true; s.castShadow = false;
  return s;
}
export function lantern() {
  const g = new THREE.Group();
  const wd = C(P.woodD), met = C('#3a3430', { m: 0.3 });
  box(g, 0.08, 1.7, 0.08, wd, 0, 0.85, 0);
  box(g, 0.05, 0.05, 0.34, wd, 0, 1.62, 0.15);
  box(g, 0.03, 0.22, 0.03, wd, 0, 1.52, 0.05, -0.8, 0, 0);
  cyl(g, 0.006, 0.006, 0.08, 4, met, 0, 1.56, 0.29);
  const L = new THREE.Group(); L.position.set(0, 1.36, 0.29); g.add(L);
  part(L, new THREE.ConeGeometry(0.11, 0.08, 4), met, 0, 0.15, 0, 0, Math.PI / 4, 0);
  box(L, 0.15, 0.02, 0.15, met, 0, 0.105, 0); box(L, 0.15, 0.025, 0.15, met, 0, -0.1, 0);
  for (const [x, z] of [[-0.07, -0.07], [0.07, -0.07], [-0.07, 0.07], [0.07, 0.07]]) box(L, 0.016, 0.2, 0.016, met, x, 0, z);
  sph(L, 0.018, met, 0, 0.2, 0);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.18, 0.125), GLOW.lamp); glass.userData.keep = true; glass.castShadow = false; L.add(glass);
  const h = halo(0.8); h.position.set(0, 1.36, 0.29); g.add(h);
  g.userData = { halo: [h] };
  return bake(g);
}
// пугало: крестовина, рубаха с заплаткой, штаны, мешковина с вышитым лицом, соломенная шляпа
export function scarecrow(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 404);
  const pole = C(P.bark);
  cyl(g, 0.035, 0.045, 1.95, 6, pole, 0, 0.975, -0.02);
  cyl(g, 0.03, 0.03, 1.15, 6, pole, 0, 1.4, -0.02, 0, 0, Math.PI / 2);
  const shirt = C(['#a8453a', '#4a6a9a', '#6b7a3a'][R() * 3 | 0]), patch = C('#d9b74a');
  box(g, 0.44, 0.52, 0.22, shirt, 0, 1.2, 0);
  box(g, 0.36, 0.14, 0.18, shirt, -0.36, 1.38, 0, 0, 0, 0.06); box(g, 0.36, 0.14, 0.18, shirt, 0.36, 1.38, 0, 0, 0, -0.06);
  box(g, 0.1, 0.1, 0.01, patch, 0.1, 1.12, 0.111, 0, 0, 0.2);
  for (const y of [1.33, 1.2, 1.07]) sph(g, 0.012, C('#2a1d16'), 0, y, 0.112, 1, 1, 0.5, 5, 3);
  box(g, 0.46, 0.05, 0.23, C('#5a3e26'), 0, 0.95, 0);
  const pants = C('#4a5b77');
  box(g, 0.17, 0.48, 0.17, pants, -0.11, 0.7, 0, 0, 0, 0.04); box(g, 0.17, 0.48, 0.17, pants, 0.11, 0.7, 0, 0, 0, -0.04);
  const s = (x, y, z, dx, dy, n) => straw(g, x, y, z, { x: dx, y: dy, z: 0 }, n, R);
  s(-0.54, 1.38, 0, -1, -0.3, 6); s(0.54, 1.38, 0, 1, -0.3, 6); s(-0.12, 0.47, 0, -0.2, -1, 5); s(0.12, 0.47, 0, 0.2, -1, 5); s(0, 1.47, 0, 0, 1, 4);
  // голова
  sph(g, 0.17, C('#d8c49a'), 0, 1.66, 0.01, 1, 1.05, 0.95, 9, 7);
  for (const sx of [-0.06, 0.06]) { box(g, 0.05, 0.012, 0.01, C('#2a1d16'), sx, 1.69, 0.165, 0, 0, 0.7); box(g, 0.05, 0.012, 0.01, C('#2a1d16'), sx, 1.69, 0.165, 0, 0, -0.7); }
  for (let i = 0; i < 4; i++) box(g, 0.025, 0.008, 0.01, C('#2a1d16'), -0.045 + i * 0.03, 1.6 - Math.abs(i - 1.5) * 0.008, 0.162);
  part(g, new THREE.ConeGeometry(0.02, 0.05, 4), C('#e8862a'), 0, 1.65, 0.18, Math.PI / 2, 0, 0);
  // шляпа
  cyl(g, 0.27, 0.27, 0.025, 14, C(P.straw), 0, 1.8, 0, 0.08, 0, 0.05);
  cyl(g, 0.12, 0.14, 0.15, 10, C(P.straw), 0, 1.88, 0, 0.08, 0, 0.05);
  cyl(g, 0.141, 0.141, 0.04, 10, C(P.red), 0, 1.83, 0, 0.08, 0, 0.05);
  return bake(g);
}
// гирлянда лампочек между двумя столбиками (пролёт 2,4 м)
export function garland(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 505);
  const wd = C(P.woodD);
  const HW = 1.2, H = 1.85;
  for (const x of [-HW, HW]) { box(g, 0.07, H + 0.05, 0.07, wd, x, (H + 0.05) / 2, 0); sph(g, 0.045, C(P.woodL), x, H + 0.07, 0); }
  const pts = []; for (let i = 0; i <= 16; i++) { const t = i / 16, x = -HW + t * HW * 2; pts.push(new THREE.Vector3(x, H - 0.05 - Math.sin(t * Math.PI) * 0.38, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  part(g, new THREE.TubeGeometry(curve, 24, 0.007, 3, false), C('#2f3133'), 0, 0, 0).castShadow = false;
  const cols = ['#fff2c8', '#ff7a5a', '#ffd25a', '#8ad87a', '#7ab4ff', '#ff9ad0'], bulbs = [], pos = [];
  const n = 13;
  for (let i = 1; i <= n; i++) {
    const p = curve.getPoint(i / (n + 1)), bg = new THREE.SphereGeometry(0.035, 6, 4); bg.scale(1, 1.25, 1); bg.translate(p.x, p.y - 0.04, p.z);
    const c = new THREE.Color(cols[(i + (R() * 2 | 0)) % cols.length]), cnt = bg.attributes.position.count, ca = new Float32Array(cnt * 3);
    for (let k = 0; k < cnt; k++) { ca[k * 3] = c.r; ca[k * 3 + 1] = c.g; ca[k * 3 + 2] = c.b; }
    bg.setAttribute('color', new THREE.BufferAttribute(ca, 3)); bg.deleteAttribute('uv'); bulbs.push(bg); pos.push(p.x, p.y - 0.04, p.z, c.r, c.g, c.b);
    cyl(g, 0.012, 0.012, 0.02, 5, C('#2f3133'), p.x, p.y - 0.005, p.z);
  }
  const bm = new THREE.Mesh(mergeGeometries(bulbs), GLOW.bulbs); bm.userData.keep = true; bm.castShadow = false; g.add(bm);
  // ореолы лампочек — одной точечной сеткой
  const hg = new THREE.BufferGeometry(), hp = [], hc = [];
  for (let i = 0; i < pos.length; i += 6) { hp.push(pos[i], pos[i + 1], pos[i + 2]); hc.push(pos[i + 3], pos[i + 4], pos[i + 5]); }
  hg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3));
  const pts2 = new THREE.Points(hg, new THREE.PointsMaterial({ size: 0.45, map: haloTexture(), vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts2.userData.keep = true; pts2.frustumCulled = true; g.add(pts2);
  g.userData = { halo: [pts2] };
  return bake(g);
}

/* ---------- поделки из красивых мелочей ---------- */
// венок: кольцо из прутьев, шишки, цветы, красная лента. parts — в порядке сборки
export function wreathCore(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 606), parts = [];
  const ring = new THREE.Group(); g.add(ring); parts.push(ring);
  for (let i = 0; i < 3; i++) part(ring, new THREE.TorusGeometry(0.2, 0.024 - i * 0.004, 4, 14), C(['#6b4a2c', '#7d5433', '#8a5a32'][i]), 0, 0, 0, 0, 0, i * 0.4);
  for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; const lf = new THREE.Group(); lf.position.set(Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.02); g.add(lf); sph(lf, 0.05, C(i % 2 ? P.green : P.greenD), 0, 0, 0, 0.4, 1, 0.3, 5, 3).rotation.z = a; parts.push(lf); }
  for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283 + 0.3, c = cone(seed + i); c.position.set(Math.cos(a) * 0.2, Math.sin(a) * 0.2 - 0.03, 0.04); c.rotation.set(Math.PI / 2, 0, a); g.add(c); parts.push(c); }
  for (let i = 0; i < 3; i++) { const a = i / 3 * 6.283 + 1.1, f = new THREE.Group(); f.position.set(Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.05); f.rotation.x = Math.PI / 2; g.add(f); flower(f, 0, 0, 0.02, FLOWER_COLS[(R() * 8) | 0], R); parts.push(f); }
  const bow = new THREE.Group(); bow.position.set(0, -0.22, 0.05); g.add(bow);
  for (const s of [-1, 1]) { sph(bow, 0.045, C(P.red), s * 0.045, 0, 0, 1, 0.55, 0.3, 6, 4); box(bow, 0.025, 0.09, 0.008, C(P.red), s * 0.025, -0.06, 0, 0, 0, s * 0.3); }
  sph(bow, 0.02, C('#8a2a1f'), 0, 0, 0.01); parts.push(bow);
  g.userData.parts = parts;
  return g;
}
export function wreath(seed = 1) {
  const g = new THREE.Group(), wd = C(P.woodD);
  // подставка-мольберт
  box(g, 0.05, 1.05, 0.05, wd, -0.2, 0.5, 0, 0.12, 0, 0.18); box(g, 0.05, 1.05, 0.05, wd, 0.2, 0.5, 0, 0.12, 0, -0.18);
  box(g, 0.05, 1.0, 0.05, wd, 0, 0.47, -0.2, -0.35, 0, 0);
  box(g, 0.5, 0.05, 0.06, wd, 0, 0.55, 0.06);
  cyl(g, 0.008, 0.008, 0.08, 4, wd, 0, 1.03, 0.0, Math.PI / 2, 0, 0);
  const w = wreathCore(seed); w.position.set(0, 0.8, 0.07); w.rotation.x = -0.12; g.add(w);
  return bake(g);
}
// горка из гладких камешков (как у ручья): от крупного к мелкому
export function cairnCore(seed = 1) {
  const g = new THREE.Group(), R = rng(seed + 707), parts = [];
  let y = 0;
  const sizes = [0.17, 0.14, 0.115, 0.095, 0.075, 0.06];
  sizes.forEach((s, i) => {
    const p = new THREE.Group(); const h = s * 0.42;
    const m = part(p, new THREE.IcosahedronGeometry(s, 1), C(['#cfc8ba', '#9aa3a8', '#b8ab96', '#7d8a8f', '#e3ddd0', '#a89880'][i], { smooth: true, r: 0.45 }), 0, 0, 0);
    m.scale.set(1, 0.42, 0.85); p.position.set((R() - 0.5) * 0.03, y + h, (R() - 0.5) * 0.03); p.rotation.y = R() * 6.28;
    y += h * 2 - 0.006; g.add(p); parts.push(p);
  });
  g.userData.parts = parts; g.userData.h = y;
  return g;
}
export function cairn(seed = 1) {
  const g = new THREE.Group();
  const base = part(g, new THREE.IcosahedronGeometry(0.26, 1), C('#8d8a82', { smooth: true }), 0, 0.02, 0); base.scale.set(1, 0.25, 0.8);
  const c = cairnCore(seed); c.position.y = 0.075; g.add(c);
  for (let i = 0; i < 5; i++) { const a = i * 1.3, f = new THREE.Group(); g.add(f); sph(f, 0.05, C(i % 2 ? P.green : P.greenD), Math.cos(a) * 0.27, 0.03, Math.sin(a) * 0.22, 1, 0.4, 0.6, 5, 3); }
  return bake(g);
}
// подвеска из перьев: обруч, три нити с перьями, шишкой и камешком-бусиной
export function chimeCore(seed = 1) {
  const g = new THREE.Group(), parts = [];
  const hoop = new THREE.Group(); g.add(hoop); parts.push(hoop);
  part(hoop, new THREE.TorusGeometry(0.13, 0.012, 4, 14), C('#8a5a32'), 0, 0, 0, Math.PI / 2, 0, 0);
  part(hoop, new THREE.TorusGeometry(0.13, 0.004, 3, 14), C('#e8dcb8'), 0, 0.012, 0, Math.PI / 2, 0, 0);
  const strings = [];
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * 6.283, s = new THREE.Group(); s.position.set(Math.cos(a) * 0.13, 0, Math.sin(a) * 0.13); g.add(s); strings.push(s);
    cyl(s, 0.003, 0.003, 0.3, 3, C('#e8dcb8'), 0, -0.15, 0); parts.push(s);
    const f = feather(seed + i * 5); f.rotation.set(Math.PI / 2 + 0.1, 0, 0); f.children[0].rotation.y = 0; f.position.set(0, -0.31, 0); f.scale.setScalar(1.1); s.add(f); parts.push(f);
    if (i === 0) { const c = cone(seed); c.position.set(0, -0.17, 0); c.rotation.set(0, 0, 0); s.add(c); parts.push(c); }
    if (i === 1) { const c = cone(seed + 9); c.position.set(0, -0.15, 0); s.add(c); parts.push(c); }
    if (i === 2) { const p = pebble(seed); p.position.set(0, -0.16, 0); s.add(p); parts.push(p); }
  }
  // три нити к крючку
  for (let i = 0; i < 3; i++) { const a = i / 3 * 6.283, m = part(g, new THREE.CylinderGeometry(0.002, 0.002, 0.2, 3), C('#e8dcb8'), Math.cos(a) * 0.065, 0.09, Math.sin(a) * 0.065); m.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6); }
  g.userData.parts = parts; g.userData.strings = strings;
  return g;
}
export function chime(seed = 1) {
  const g = new THREE.Group(), wd = C(P.woodD);
  box(g, 0.07, 1.75, 0.07, wd, 0, 0.875, 0);
  box(g, 0.05, 0.05, 0.42, wd, 0, 1.7, 0.18);
  box(g, 0.03, 0.24, 0.03, wd, 0, 1.6, 0.06, -0.8, 0, 0);
  const sw = new THREE.Group(); sw.userData.keep = true; sw.position.set(0, 1.68, 0.34); g.add(sw);
  const c = chimeCore(seed); c.position.y = -0.2; sw.add(c);
  bake(c);   // качающаяся часть — тоже одним мешем, но отдельно
  c.traverse(o => { if (o.isMesh) o.castShadow = false; });   // качается — в запечённую тень мира не идёт
  g.userData = { sway: sw };
  return bake(g);
}
