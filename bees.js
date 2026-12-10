/* =================================================================
   Пасека за садом: крашеные ульи на подставках (покупаются в лавке),
   клумба и подсолнухи. Пчёлы — одним InstancedMesh: днём летают от
   летка к цветам, к деревьям сада и обратно, у летка кружат сторожа;
   к вечеру и в дождь сидят дома. Крышка улья откидывается, когда
   герой достаёт рамку с мёдом.
   ================================================================= */
import * as THREE from 'three';
import { PLOTS } from './orchard.js';
import { V, clamp, lerp, rand, damp, piece, merged, join, blob, MAT, MAT_STATIC, trs, ZERO } from './critterkit.js';

let G = null, K = null;
export const SLOTS = [{ x: -19.7, z: 15.3 }, { x: -17.5, z: 15.6 }, { x: -15.3, z: 15.3 }];
export const APIARY = { x: -16.6, z: 15.3, hw: 4.6, hd: 1.9 };
const HIVE_R = Math.PI;                     // леток смотрит на север, к саду
const PAINT = ['#8fb7d0', '#e7cf6c', '#a3cfb2'];
const BED = { x: -13.1, z: 14.7, w: 1.3, d: 2.5 };
const SUNF = [[-21.2, 16.7], [-20.3, 16.95], [-18.6, 16.85], [-16.4, 16.9], [-14.6, 16.75], [-13.2, 16.2], [-12.7, 13.2]];

/* ---------- улей ---------- */
const box = (w, h, d, c, p, r, o = {}) => piece(new THREE.BoxGeometry(w, h, d), c, { p, r, ...o });
function hive(color) {
  const L = [], dark = '#5d3f27', wood = '#a8754a';
  for (const [x, z] of [[-0.2, -0.17], [0.2, -0.17], [-0.2, 0.17], [0.2, 0.17]]) L.push(box(0.05, 0.27, 0.05, dark, [x, 0.135, z]));
  L.push(box(0.58, 0.05, 0.52, wood, [0, 0.285, 0]));
  L.push(box(0.5, 0.3, 0.44, color, [0, 0.46, 0]), box(0.5, 0.28, 0.44, color, [0, 0.765, 0], null, { shade: () => 1.07 }));
  L.push(box(0.506, 0.014, 0.446, '#ffffff', [0, 0.612, 0], null, { shade: () => 0.85 }));
  for (const x of [-0.252, 0.252]) for (const y of [0.48, 0.78]) L.push(box(0.012, 0.03, 0.13, dark, [x, y, 0]));
  L.push(box(0.26, 0.028, 0.012, '#21170e', [0, 0.335, 0.222]), box(0.34, 0.018, 0.1, wood, [0, 0.318, 0.262]));
  // расписной цветочек на передней стенке
  for (let k = 0; k < 5; k++) { const a = k / 5 * 6.283; L.push(box(0.022, 0.022, 0.01, '#fbf6ea', [Math.cos(a) * 0.026, 0.77 + Math.sin(a) * 0.026, 0.222])); }
  L.push(box(0.018, 0.018, 0.012, '#e0a32c', [0, 0.77, 0.223]));
  for (const s of [-1, 1]) L.push(box(0.008, 0.06, 0.008, '#4f8a3a', [s * 0.06, 0.74, 0.222], [0, 0, s * 0.6]));
  // верх ящика с рамками (видно, когда крышка открыта)
  L.push(box(0.46, 0.006, 0.4, '#3a2a18', [0, 0.906, 0]));
  for (let i = 0; i < 8; i++) L.push(box(0.022, 0.014, 0.42, '#c9a76a', [-0.19 + i * 0.054, 0.912, 0]));
  const body = new THREE.Mesh(merged(L), MAT_STATIC /* [fix:core] снег */); body.castShadow = body.receiveShadow = true;
  const g = new THREE.Group(); g.add(body);
  // крышка: откидывается назад на петле у задней кромки
  const lid = new THREE.Group(); lid.position.set(0, 0.905, -0.235); g.add(lid);
  const ang = 0.22, RF = '#ece4d2';
  const lg = merged([box(0.58, 0.05, 0.52, RF, [0, 0.03, 0.235]), box(0.6, 0.035, 0.29, '#b9ad98', [0, 0.075, 0.235 - 0.13], [ang, 0, 0]), box(0.6, 0.035, 0.29, '#b9ad98', [0, 0.075, 0.235 + 0.13], [-ang, 0, 0]), box(0.62, 0.03, 0.04, '#8c8172', [0, 0.11, 0.235])]);
  const lm = new THREE.Mesh(lg, MAT_STATIC); lm.castShadow = true; lid.add(lm);
  g.userData.lid = lid;
  return g;
}

/* ---------- клумба и подсолнухи ---------- */
const FLOWERS = [];   // где цветы (цели пчёл)
function buildGarden() {
  const sc = G.scene;
  // клумба: земля, бортик из камушков, цветы инстансами (качаются на ветру)
  const soil = new THREE.Mesh(new THREE.BoxGeometry(BED.w, 0.08, BED.d), new THREE.MeshStandardMaterial({ color: '#5e412a', roughness: 1, map: G.makeSoilTexture() }));
  soil.position.set(BED.x, 0.03, BED.z); soil.receiveShadow = true; sc.add(soil);
  const stones = [];
  for (let i = 0; i < 26; i++) {
    const t = i / 26, per = 2 * (BED.w + BED.d), s = t * per;
    let x, z; if (s < BED.w) { x = -BED.w / 2 + s; z = -BED.d / 2; } else if (s < BED.w + BED.d) { x = BED.w / 2; z = -BED.d / 2 + s - BED.w; } else if (s < 2 * BED.w + BED.d) { x = BED.w / 2 - (s - BED.w - BED.d); z = BED.d / 2; } else { x = -BED.w / 2; z = BED.d / 2 - (s - 2 * BED.w - BED.d); }
    stones.push(piece(blob(0), i % 3 ? '#9a978e' : '#b3afa4', { s: [rand(0.07, 0.1), rand(0.05, 0.07), rand(0.07, 0.1)], p: [BED.x + x, 0.04, BED.z + z], r: [0, rand(0, 3), 0] }));
  }
  const st = new THREE.Mesh(merged(stones), MAT_STATIC); st.receiveShadow = true; st.castShadow = true; sc.add(st);
  const stemG = merged([piece(new THREE.CylinderGeometry(0.008, 0.01, 0.42, 4), '#4f8a3a', { p: [0, 0.21, 0] }), piece(blob(0), '#5a9a40', { s: [0.05, 0.008, 0.02], p: [0.03, 0.14, 0], r: [0, 0, 0.4] }), piece(blob(0), '#5a9a40', { s: [0.045, 0.008, 0.018], p: [-0.028, 0.22, 0], r: [0, 0, -0.4] })]);
  const petals = []; for (let k = 0; k < 6; k++) { const a = k / 6 * 6.283; petals.push(piece(blob(0), '#ffffff', { s: [0.03, 0.008, 0.014], p: [Math.cos(a) * 0.03, 0.43, Math.sin(a) * 0.03], r: [0, -a, 0.15] })); }
  petals.push(piece(blob(0), '#e8b830', { s: [0.016, 0.012, 0.016], p: [0, 0.436, 0], shade: () => 1 / 0.92 }));
  const headG = merged(petals);
  const sm = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide }), hm = sm.clone();
  G.addWind(sm, 0.08, true); G.addWind(hm, 0.08, true);
  const N = 30, stems = new THREE.InstancedMesh(stemG, sm, N), heads = new THREE.InstancedMesh(headG, hm, N);
  const COL = ['#a27fd6', '#f4f0e6', '#f0c93c', '#ea8bab', '#7c97e4', '#f08a4b'], m = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const x = BED.x + rand(-BED.w / 2 + 0.12, BED.w / 2 - 0.12), z = BED.z + rand(-BED.d / 2 + 0.12, BED.d / 2 - 0.12), s = rand(0.8, 1.3);
    trs(m, x, 0.06, z, rand(-0.1, 0.1), rand(0, 6), rand(-0.1, 0.1), s); stems.setMatrixAt(i, m); heads.setMatrixAt(i, m);
    heads.setColorAt(i, c.set(COL[i % COL.length]));
    FLOWERS.push(V(x, 0.06 + 0.44 * s, z));
  }
  stems.castShadow = heads.castShadow = true; sc.add(stems, heads); garden.heads = heads;
  G.colliders.push({ x: BED.x, z: BED.z - 0.8, r: 0.6 }, { x: BED.x, z: BED.z, r: 0.6 }, { x: BED.x, z: BED.z + 0.8, r: 0.6 });
  // подсолнухи за ульями
  const sf = [piece(new THREE.CylinderGeometry(0.022, 0.03, 1.7, 5), '#5c8f36', { p: [0, 0.85, 0] })];
  for (const [y, s] of [[0.55, 1], [0.95, -1], [1.3, 1]]) sf.push(piece(blob(0), '#5f9a3c', { s: [0.17, 0.012, 0.09], p: [s * 0.15, y, 0], r: [0, 0, s * 0.35] }));
  // корзинка: диск и лепестки по кругу (в плоскости xz), потом вся голова поворачивается лицом вперёд и чуть вверх
  const hp = [piece(new THREE.CylinderGeometry(0.11, 0.12, 0.05, 12), '#5b3a1e'), piece(new THREE.CylinderGeometry(0.07, 0.07, 0.054, 10), '#3e2714')];
  for (let k = 0; k < 14; k++) { const a = k / 14 * 6.283; hp.push(piece(new THREE.ConeGeometry(0.035, 0.12, 3), k % 2 ? '#f2c230' : '#e8b020', { p: [Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16], r: [0, -a, -Math.PI / 2], order: 'YXZ', s: [0.3, 1, 1] })); }
  sf.push(join(hp).rotateX(Math.PI / 2 - 0.35).translate(0, 1.74, 0.05));
  const sfm = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }); G.addWind(sfm, 0.03, true);
  const sun = new THREE.InstancedMesh(merged(sf), sfm, SUNF.length);
  SUNF.forEach(([x, z], i) => {
    const toApiary = Math.atan2(APIARY.x - x, APIARY.z - 5 - z), s = rand(0.85, 1.15);
    trs(m, x, 0, z, 0, toApiary + rand(-0.4, 0.4), 0, s); sun.setMatrixAt(i, m);
    FLOWERS.push(V(x + Math.sin(toApiary) * 0.05, 1.74 * s, z + Math.cos(toApiary) * 0.05));
    G.colliders.push({ x, z, r: 0.15 });
  });
  sun.castShadow = true; sc.add(sun); garden.sun = sun;
}
// [fix:content] зимой клумба и подсолнухи не цветут: цветков и подсолнухов нет, на клумбе — только стебли под снегом
const garden = { heads: null, sun: null, winter: false };
export function setWinter(on) {
  if (on === garden.winter || !garden.heads) return;
  garden.winter = on; garden.heads.visible = !on; garden.sun.visible = !on;
  if (G.shadowCache) G.shadowCache.invalidate();
}

/* ---------- пчёлы ---------- */
let beesIM = null;
const bees = [];
function beeGeo() {
  const stripe = (x, y, z) => (Math.floor((z + 0.03) / 0.008) % 2 ? 0.22 : 1);
  return merged([
    piece(blob(1), '#e8b830', { s: [0.011, 0.011, 0.018], p: [0, 0, -0.004], shade: (x, y, z) => stripe(x, y, z) }),
    piece(blob(0), '#2a2016', { s: 0.008, p: [0, 0.001, 0.016] }),
    piece(new THREE.BoxGeometry(0.022, 0.002, 0.012), '#e6eef6', { p: [0.012, 0.009, 0.002], r: [0, 0.3, 0.5] }),
    piece(new THREE.BoxGeometry(0.022, 0.002, 0.012), '#e6eef6', { p: [-0.012, 0.009, 0.002], r: [0, -0.3, -0.5] }),
  ]);
}
const hives = [];   // по местам: { g, lid, on, pop }
export function init(ctx, kit) { G = ctx; K = kit; }
export function build() {
  buildGarden();
  SLOTS.forEach((p, i) => {
    const g = hive(PAINT[i]); g.position.set(p.x, 0, p.z); g.rotation.y = HIVE_R + (i - 1) * 0.12; g.visible = false; G.scene.add(g);
    hives.push({ g, lid: g.userData.lid, on: false, pop: 1, col: { x: p.x, z: p.z, r: 0.42 } });
  });
  const N = G.isTouch ? 6 : 9;
  beesIM = new THREE.InstancedMesh(beeGeo(), MAT, N * 3); beesIM.frustumCulled = false; beesIM.castShadow = false; beesIM.count = 0;
  beesIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage); G.scene.add(beesIM);
  for (let h = 0; h < 3; h++) for (let k = 0; k < N; k++) bees.push({ h, st: 0, t: rand(0, 6), u: 0, a: V(), b: V(), c: V(), p: V(), spd: rand(0.9, 1.4), guard: k < 2, ph: rand(0, 6), len: 1 });
}
export function applyState() {
  const own = new Set((G.S.cr.hives || []).map(h => h.slot));
  hives.forEach((h, i) => {
    h.on = own.has(i); h.g.visible = h.on;
    const ci = G.colliders.indexOf(h.col);
    if (h.on && ci < 0) G.colliders.push(h.col); else if (!h.on && ci >= 0) G.colliders.splice(ci, 1);
  });
}
export function popHive(i) { applyState(); hives[i].pop = 0; }
export const entrance = (i, out = V()) => { const g = hives[i].g, a = g.rotation.y; return out.set(g.position.x + Math.sin(a) * 0.27, 0.34, g.position.z + Math.cos(a) * 0.27); };
export const hiveObj = i => hives[i];
export function setLid(i, a) { const h = hives[i]; if (h) h.lid.rotation.x = -a * 1.95; }

const _m = new THREE.Matrix4(), _t = V(), _e = V(), _tg = V();   // [fix:content] _tg — цель полёта: _e занят смещением внутри target()
function target(b, out) {
  // к цветам клумбы и подсолнухам, к цветущим деревьям сада
  const S = G.S, trees = S.orchard ? S.orchard.map((o, i) => o && o.k && o.st >= 2 ? i : -1).filter(i => i >= 0) : [];
  if (trees.length && Math.random() < 0.35) { const p = PLOTS[trees[Math.random() * trees.length | 0]]; return out.set(p[0] + rand(-0.9, 0.9), rand(1.8, 2.8), p[1] + rand(-0.9, 0.9)); }
  return out.copy(FLOWERS[Math.random() * FLOWERS.length | 0]).add(_e.set(rand(-0.04, 0.04), 0.05, rand(-0.04, 0.04)));
}
function bez(b, u, out) { const v = 1 - u; return out.set(v * v * b.a.x + 2 * v * u * b.c.x + u * u * b.b.x, v * v * b.a.y + 2 * v * u * b.c.y + u * u * b.b.y, v * v * b.a.z + 2 * v * u * b.c.z + u * u * b.b.z); }
function route(b, from, to) { b.a.copy(from); b.b.copy(to); b.c.copy(from).lerp(to, 0.5).add(_e.set(rand(-1.2, 1.2), rand(0.4, 1.4), rand(-1.2, 1.2))); b.u = 0; b.len = from.distanceTo(to) * 1.25 + 0.3; }

let sparkT = 0;
export function update(dt, vis, active) {
  // крышки и появление нового улья
  for (let i = 0; i < hives.length; i++) {
    const h = hives[i]; if (!h.on) continue;
    if (h.pop < 1) { h.pop = Math.min(1, h.pop + dt * 2.2); const k = h.pop, s = k < 1 ? 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2) : 1; h.g.scale.set(s, s * (1 + 0.15 * Math.sin(k * Math.PI)), s); }
  }
  if (!vis) { beesIM.count = 0; beesIM.visible = false; return; }
  // мёд созрел — над ульем изредка золотые искорки
  if ((sparkT -= dt) <= 0) { sparkT = 1.4; for (const r of G.S.cr.hives || []) if (r.fill >= 3 && hives[r.slot]) K.sparkle(entrance(r.slot, _t).setY(1.05), '#ffd66b'); }
  let n = 0;
  for (const b of bees) {
    const h = hives[b.h]; if (!h || !h.on) continue;
    const ent = entrance(b.h, _t);
    b.t -= dt; b.ph += dt;
    if (b.st === 0) {                              // дома
      if (active && b.t <= 0) { if (b.guard) { b.st = 4; b.t = rand(4, 9); } else { route(b, ent, target(b, _tg)); b.st = 1; } }
      else if (!active && b.t <= 0) b.t = rand(0.5, 8);   // вечером и в дождь — ждут дома; утром вылетят вразнобой, а не все разом
      continue;
    }
    if (b.st === 1 || b.st === 3) {               // лёт туда / обратно
      b.u += dt * b.spd / b.len;
      if (b.u >= 1) { if (b.st === 1) { b.st = 2; b.t = rand(1.5, 4); b.p.copy(b.b); } else { b.st = 0; b.t = rand(1, 5); continue; } }   // вылет и так закрыт условием active
      bez(b, Math.min(1, b.u), b.p);
      b.p.x += Math.sin(b.ph * 7.1) * 0.04; b.p.y += Math.sin(b.ph * 9.3) * 0.03; b.p.z += Math.cos(b.ph * 6.3) * 0.04;
    } else if (b.st === 2) {                      // у цветка: зависает, перелетает по цветку
      b.p.set(b.b.x + Math.sin(b.ph * 3.1) * 0.05, b.b.y + 0.02 + Math.sin(b.ph * 5.7) * 0.02, b.b.z + Math.cos(b.ph * 2.7) * 0.05);
      if (b.t <= 0 || !active) { route(b, b.p, ent); b.st = 3; }
    } else if (b.st === 4) {                      // сторож у летка: восьмёрки
      const r = 0.25 + Math.sin(b.ph * 0.7) * 0.08;
      b.p.set(ent.x + Math.sin(b.ph * 2.3) * r, ent.y + 0.12 + Math.sin(b.ph * 4.1) * 0.08, ent.z + Math.sin(b.ph * 4.6) * r * 0.6 + 0.12);
      if (b.t <= 0 || !active) { b.st = 0; b.t = rand(1, 4); continue; }
    }
    // направление полёта — по касательной
    const dx = b.p.x - (b.px ?? b.p.x), dz = b.p.z - (b.pz ?? b.p.z), dy = b.p.y - (b.py ?? b.p.y);
    if (Math.abs(dx) + Math.abs(dz) > 1e-4) b.yaw = Math.atan2(dx, dz);
    b.px = b.p.x; b.py = b.p.y; b.pz = b.p.z;
    trs(_m, b.p.x, b.p.y, b.p.z, clamp(-dy / Math.max(1e-3, dt) * 0.3, -0.6, 0.6), b.yaw || 0, Math.sin(b.ph * 40) * 0.25, 1.6);
    beesIM.setMatrixAt(n++, _m);
  }
  beesIM.count = n; beesIM.visible = n > 0; if (n) beesIM.instanceMatrix.needsUpdate = true;   // нет пчёл в воздухе — нет и вызова отрисовки
}
// сколько пчёл в воздухе (для громкости жужжания)
export const flying = () => beesIM ? beesIM.count : 0;
export const center = () => APIARY;
