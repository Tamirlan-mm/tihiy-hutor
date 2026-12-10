/* =================================================================
   Дары леса: каждое утро у опушки вырастают грибы, ягоды и цветы.
   ================================================================= */
import * as THREE from 'three';
import { season, seasonIdx } from './seasons.js';   // [fix:content] дары леса по сезону: зимой ни грибов, ни цветов

let G = null;
export const KINDS = {
  mushroom: { label: 'Собрать грибы', model: null, n: [1, 3], w: 5, f: ['гриб', 'гриба', 'грибов'] },   // боровички — свои, чтобы не путать с травяной мелочью
  berry:    { label: 'Собрать ягоды', model: 'BushBerries_4', after: 'BushBerries_Harvested', h: 0.85, n: [2, 4], w: 3, f: ['ягода', 'ягоды', 'ягод'], fly: 'BushBerries_Crop' },
  flower:   { label: 'Нарвать цветов', model: 'Flower_4', h: 0.7, n: [1, 3], w: 2, f: ['цветок', 'цветка', 'цветов'], fly: 'Flowers_Crop', bunch: 6 },
};
const objs = [];          // по индексу S.forage: { g, inter }
let glints = null;

export function init(ctx) { G = ctx; }

export function build() {
  // мягкие искорки над находками, чтобы их было видно в траве
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(0.25, 'rgba(255,240,170,.6)'); gr.addColorStop(1, 'rgba(255,230,150,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(40 * 3), 3)); g.setDrawRange(0, 0);
  glints = new THREE.Points(g, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.9, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
  glints.frustumCulled = false; G.scene.add(glints);
}

// место у опушки: не в постройках, не в пруду, не в саду, не друг на друге
function spot(list) {
  for (let k = 0; k < 60; k++) {
    const a = Math.random() * Math.PI * 2, r = G.rand(17, 28), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (G.inAvoid(x, z)) continue;
    if (G.colliders.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 0.7)) continue;
    if (list.some(f => Math.hypot(f.x - x, f.z - z) < 3)) continue;
    return { x, z };
  }
  return null;
}
// [fix:content] доля по сезону: весной ягод мало, осенью грибов больше, а цветов почти нет; зимой — только мёрзлая калина
const SEA_W = [{ mushroom: 1, berry: 0.35, flower: 2 }, { mushroom: 1, berry: 1, flower: 1 }, { mushroom: 1.4, berry: 1, flower: 0.25 }, { mushroom: 0, berry: 1, flower: 0 }];
function pickKind(rained, sx = 1) {
  const w = Object.entries(KINDS).map(([k, d]) => [k, d.w * (k === 'mushroom' && rained ? 2 : 1) * (SEA_W[sx] ? SEA_W[sx][k] : 1)]);
  let s = Math.random() * w.reduce((a, b) => a + b[1], 0);
  for (const [k, v] of w) { s -= v; if (v > 0 && s <= 0) return k; }
  return sx === 3 ? 'berry' : 'mushroom';
}
function spawn(rained) {
  const sea = season(G.S), s = sea ? sea.s : 1;
  const list = [], n = s === 3 ? 3 + (Math.random() * 2 | 0) : 6 + (Math.random() * 3 | 0) + (rained ? 3 : 0);   // [fix:content] зимой находок меньше
  for (let i = 0; i < n; i++) { const p = spot(list); if (!p) continue; const k = pickKind(rained, s), d = KINDS[k]; list.push({ k, x: +p.x.toFixed(2), z: +p.z.toFixed(2), r: +(Math.random() * 6.28).toFixed(2), n: d.n[0] + (Math.random() * (d.n[1] - d.n[0] + 1) | 0), taken: false }); }
  G.S.forage = list; G.S.forageDay = G.S.day;
}
export function ensureToday() {
  if (!glints) return;
  if (G.S.forageDay !== G.S.day || !Array.isArray(G.S.forage)) spawn(false);
  rebuild();
}
export function newDay() {
  const rained = !!G.S.rained;
  spawn(rained); rebuild();
  const sea = season(G.S), s = sea ? sea.s : 1;   // [fix:content] утренняя сводка по сезону
  if (s === 3) return 'У опушки на голых кустах — мёрзлая калина. Грибы и цветы появятся весной.';
  if (rained) return 'После дождя у опушки полно грибов.';
  return s === 0 ? 'У опушки — первые цветы и грибы.' : s === 2 ? 'У опушки — грибы и поздние ягоды.' : 'У опушки выросли грибы и ягоды.';
}

function rebuild() {
  for (const o of objs) { if (o.g) G.scene.remove(o.g); const k = G.inter.indexOf(o.inter); if (k >= 0) G.inter.splice(k, 1); }
  objs.length = 0;
  G.S.forage.forEach((f, i) => {
    const d = KINDS[f.k]; if (!d) { objs.push({}); return; }
    let g = null;
    if (!f.taken || d.after) g = model(f, f.taken ? d.after : d.model, d);
    const it = { id: 'fg' + i, x: f.x, z: f.z, r: f.k === 'berry' ? 1.1 : 0.85, label: () => (f.k === 'berry' && seasonIdx() === 3 ? 'Собрать мёрзлую калину' : d.label), ok: () => true, act: () => pick(i) };   // [fix:content] зимой ягоды — калина
    if (!f.taken) G.inter.push(it);
    objs.push({ g, inter: it });
  });
  glintsUpdate();
}
function model(f, name, d) {
  const y = G.groundY(f.x, f.z);
  if (!name) { const g = porcini(f.n, f.r); g.position.set(f.x, y, f.z); G.scene.add(g); return g; }
  if (d.bunch) { const g = new THREE.Group(); g.position.set(f.x, y, f.z); for (let k = 0; k < d.bunch; k++) { const m = G.make(name, { h: d.h * G.rand(0.8, 1.15), x: Math.cos(k * 2.1 + f.r) * 0.22, z: Math.sin(k * 2.1 + f.r) * 0.22, r: k * 1.3, noAdd: true }); g.add(m); } G.scene.add(g); return g; }
  return G.make(name, { h: d.h, x: f.x, z: f.z, y, r: f.r });
}
function pick(i) {
  const f = G.S.forage[i]; if (!f || f.taken) return;
  const d = KINDS[f.k];
  G.actAnim('harvest', 0.85, () => {
    if (f.taken) return;
    f.taken = true; G.S.prod[f.k] = (G.S.prod[f.k] || 0) + f.n;
    G.snd('rustle', f.k === 'berry' ? 'pop_2' : 'pop_1', 0.7); G.popAt(f.x, 1.2, f.z, `+${G.ru(f.n, d.f)}`);
    G.fly(d.fly || porcini(1, 0), f.x, 0.4, f.z, f.k === 'mushroom' ? 0.3 : 0.22);
    G.progress('forage'); G.updateBar();
    rebuild();
  });
}
function glintsUpdate() {
  const p = glints.geometry.attributes.position.array; let n = 0;
  for (const f of G.S.forage) { if (f.taken || n >= 40) continue; p.set([f.x, G.groundY(f.x, f.z) + (f.k === 'berry' ? 1.05 : 0.65), f.z], n * 3); n++; }
  glints.geometry.setDrawRange(0, n); glints.geometry.attributes.position.needsUpdate = true;
}
export function update() {
  if (!glints) return;
  const t = G.windU.value;
  glints.material.opacity = 0.45 + Math.sin(t * 2.2) * 0.25;
  glints.material.size = 0.85 + Math.sin(t * 3.1) * 0.15;
}

// боровик: коричневая шляпка, светлая толстая ножка; n штук кучкой
const PM = {};
function porcini(n, seed) {
  if (!PM.cap) {
    PM.cap = new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2); PM.cap.scale(1, 0.62, 1);
    PM.under = new THREE.CircleGeometry(0.96, 14); PM.under.rotateX(Math.PI / 2);
    PM.stem = new THREE.CylinderGeometry(0.42, 0.6, 1, 10); PM.stem.translate(0, 0.5, 0);
    PM.mCap = [new THREE.MeshStandardMaterial({ color: '#7d4a22', roughness: 0.55 }), new THREE.MeshStandardMaterial({ color: '#94592a', roughness: 0.55 })];
    PM.mUnder = new THREE.MeshStandardMaterial({ color: '#e3d29a', roughness: 0.9 });
    PM.mStem = new THREE.MeshStandardMaterial({ color: '#efe6cf', roughness: 0.9 });
  }
  const g = new THREE.Group(), k = Math.max(1, Math.min(3, n));
  for (let i = 0; i < k; i++) {
    const r = 0.1 + ((seed * 7 + i * 3) % 5) * 0.012, h = r * 1.5, m = new THREE.Group();
    const stem = new THREE.Mesh(PM.stem, PM.mStem); stem.scale.set(r * 0.9, h, r * 0.9);
    const cap = new THREE.Mesh(PM.cap, PM.mCap[i % 2]); cap.scale.setScalar(r); cap.position.y = h;
    const und = new THREE.Mesh(PM.under, PM.mUnder); und.scale.setScalar(r); und.position.y = h + 0.002;
    m.add(stem, cap, und); m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const a = seed + i * 2.2; m.position.set(i ? Math.cos(a) * 0.2 : 0, 0, i ? Math.sin(a) * 0.2 : 0); m.rotation.set(i ? 0.15 : 0, a, i ? -0.1 : 0);
    g.add(m);
  }
  return g;
}
