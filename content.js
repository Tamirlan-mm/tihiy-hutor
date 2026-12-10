/* =================================================================
   Новые занятия хутора: пруд и рыбалка, сад, дары леса, улучшения.
   game.js вызывает отсюда небольшие «крючки» (init/build/update/newDay…),
   а всё состояние живёт в S (сохранение) — см. migrate().
   ================================================================= */
import * as THREE from 'three';
import * as Pond from './pond.js';
import * as Orchard from './orchard.js';
import * as Forage from './forage.js';

let G = null;

/* ---------- товары (продаются в лавке; рецепты кухни берут их же из S.prod) ---------- */
const NEW_PRODUCTS = {
  ...Pond.FISH_PRODUCTS,                         // fish_roach, fish_crucian, …
  apple:    { name: 'Яблоки',        sell: 10 },
  orange:   { name: 'Апельсины',     sell: 16 },
  mushroom: { name: 'Грибы',         sell: 9 },
  berry:    { name: 'Ягоды',         sell: 6 },
  flower:   { name: 'Полевые цветы', sell: 5 },
};

/* ---------- дела на день ---------- */
const NEW_TASKS = {
  fish:    { t: n => `Поймать рыбу (${n})`, n: () => 2 + (Math.random() * 2 | 0) },
  forage:  { t: n => `Собрать дары леса (${n})`, n: () => 2 + (Math.random() * 3 | 0) },
  fruit:   { t: () => 'Собрать фрукты в саду', n: () => 1 },
  tree:    { t: n => n > 1 ? `Полить деревца в саду (${n})` : 'Полить деревце в саду', n: () => Math.max(1, Math.min(3, Orchard.youngCount())) },
  upgrade: { t: () => 'Купить улучшение в лавке', n: () => 1 },
};

/* ---------- улучшения ---------- */
export const BED_LV = [null,
  { name: 'Обычная' },
  { name: 'Удобренная', price: 40, desc: 'растёт на треть быстрее' },
  { name: 'С капельным поливом', price: 85, desc: 'одного полива хватает на две стадии' },
  { name: 'Парник', price: 160, desc: 'урожай вдвое больше' },
];
const SPRINKLER = { x: 4.7, z: -5.75, price: 380 };
const TROUGH_PRICE = 240;

/* ---------- сохранение: значения по умолчанию, в том числе вложенные ---------- */
const DEF = () => ({
  rod: 1,                                    // 1 простая, 2 бамбуковая, 3 мастера
  fishLog: {},                               // id → сколько поймано
  orchard: Orchard.PLOTS.map(() => ({ k: null, st: 0, w: false, fr: false, cd: 0 })),
  saplings: { apple: 0, orange: 0 }, sapSel: 'apple',
  forage: [], forageDay: 0, rained: false,
  upg: { sprinkler: false, trough: false },
});
export function migrate(S) {
  const d = DEF();
  for (const k in d) if (S[k] === undefined || S[k] === null) S[k] = d[k];
  for (const k in d.upg) if (S.upg[k] === undefined) S.upg[k] = d.upg[k];
  for (const k in d.saplings) if (!(S.saplings[k] >= 0)) S.saplings[k] = 0;
  while (S.orchard.length < d.orchard.length) S.orchard.push(d.orchard[S.orchard.length]);
  for (const b of S.bed) { if (!(b.lv >= 1)) b.lv = 1; }
  if (!S.prod) S.prod = { wood: 0 };
}

// для отладки из консоли: (await import('./content.js')).dbg()
export const dbg = () => ({ G, Pond, Orchard, Forage });

/* ---------- инициализация (из game.js, до загрузки) ---------- */
export function init(ctx) {
  G = ctx;
  G.fly = fly;
  // новый звук, если звуковой модуль его уже добавил, иначе — похожий из имеющихся (или тишина)
  G.snd = (name, fallback, vol) => { const n = G.hasSfx && G.hasSfx(name) ? name : fallback; if (n) G.sfx(n, vol); };
  G.ru = ru;
  Object.assign(G.PRODUCTS, NEW_PRODUCTS);
  Object.assign(G.TASKS, NEW_TASKS);
  Pond.init(G); Orchard.init(G); Forage.init(G);
}

/* ---------- мир: строим после buildWorld ---------- */
const ZONES = [{ x: Pond.POND.x, z: Pond.POND.z, r: 5.4 }, { x: -17.5, z: 9.5, hw: 4.9, hd: 4.9 }];
const inZone = (x, z, pad = 0) => ZONES.some(a => a.r ? Math.hypot(x - a.x, z - a.z) < a.r + pad : Math.abs(x - a.x) < a.hw + pad && Math.abs(z - a.z) < a.hd + pad);
// Пруд и сад — зарезервированные места. Если в них что-то случайно выросло (деревья, трава), убираем.
function clearZones() {
  const { scene, colliders } = G, m = new THREE.Matrix4(), p = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const ch of [...scene.children]) {
    if (ch.isInstancedMesh) {
      let hit = false;
      for (let i = 0; i < ch.count; i++) { ch.getMatrixAt(i, m); p.setFromMatrixPosition(m); if (inZone(p.x, p.z, 0.3)) { ch.setMatrixAt(i, zero); hit = true; } }
      if (hit) ch.instanceMatrix.needsUpdate = true;
    } else if (ch.isGroup && inZone(ch.position.x, ch.position.z, 0.6)) scene.remove(ch);
  }
  for (let i = colliders.length - 1; i >= 0; i--) if (inZone(colliders[i].x, colliders[i].z, 0.6)) colliders.splice(i, 1);
  for (const a of ZONES) G.avoid.push(a.r ? { x: a.x, z: a.z, r: a.r } : { x: a.x, z: a.z, hw: a.hw, hd: a.hd });
}
export function build() {
  clearZones();
  Pond.build(); Orchard.build(); Forage.build();
  buildUpgrades();
}
export function applyState() {
  Pond.reset(); Orchard.refreshAll(); Forage.ensureToday();
  refreshUpgrades();
}

/* ---------- каждый кадр (только в игре) ---------- */
export function update(dt, gdt) {
  if (G.S.rain > 0) G.S.rained = true;
  Pond.update(dt, gdt); Orchard.update(dt); Forage.update(dt);
  updateSprinkler(dt);
}

/* ---------- утро нового дня (из sleep) ---------- */
export function newDay() {
  const S = G.S, notes = [];
  Pond.reset();
  const o = Orchard.newDay(); if (o) notes.push(o);
  if (S.upg.sprinkler) {
    let n = 0;
    for (let i = 0; i < S.beds; i++) { const b = S.bed[i]; if (b.c && b.st < 3 && !b.w) { b.w = true; watered(b); n++; } }
    sprayT = 16; sprayHiss = true; if (n) notes.push('Дождеватель полил грядки.');
  }
  if (S.upg.trough) {
    let fed = 0, hungry = 0;
    for (const a of S.animals) { const d = G.ANIMALS[a.k]; if (!d.product || a.fed) continue; if (S.feed > 0) { S.feed--; a.fed = true; a.ready = d.time; fed++; } else hungry++; }
    if (fed) notes.push(`Кормушка накормила животных (сена осталось ${S.feed}).`);
    if (hungry) notes.push('В кормушке кончилось сено — купи в лавке.');
  }
  const f = Forage.newDay(); if (f) notes.push(f);
  S.rained = false;
  refreshUpgrades();
  return notes.length ? ' ' + notes.join(' ') : '';
}

/* ---------- действие (E / кнопка): рыбалка перехватывает ---------- */
export const onAct = () => Pond.onAct();
export const holdsPlayer = () => Pond.holdsPlayer();

/* ---------- грядки: уровни ---------- */
const lv = b => b.lv || 1;
export const growMul = b => lv(b) >= 2 ? 1.35 : 1;
export const harvestMul = b => lv(b) >= 4 ? 2 : 1;
export function watered(b) { b.wl = lv(b) >= 3 ? 2 : 1; }
// грядка подросла на стадию — остаётся ли она политой (капельный полив)
export function stageUp(b) { b.wl = (b.wl || 1) - 1; return b.wl > 0 && b.st < 3; }

/* ---------- дела ---------- */
export function taskPool() {
  if (!G.S.orchard) return ['fish', 'forage'];
  const pool = ['fish', 'forage'];
  if (Orchard.fruitCount() > 0) pool.push('fruit');
  if (Orchard.youngCount() > 0) pool.push('tree');
  if (G.S.coins >= cheapestUpgrade()) pool.push('upgrade');
  return pool;
}

/* ---------- полоска снизу ---------- */
export function barChips() {
  const s = G.S.saplings; if (!s) return '';
  let h = '';
  const n = (s.apple || 0) + (s.orange || 0);
  if (n) h += `<div class="chip static">Саженцы <small>${n}</small></div>`;
  return h;
}

/* ---------- лавка ---------- */
const bought = (msg) => { G.sfx('coins', 0.5); G.snd('upgrade', null, 0.6); G.toast(msg); G.done('upgrade'); };
function cheapestUpgrade() {
  const S = G.S; let m = 1e9;
  for (let i = 0; i < S.beds; i++) { const L = lv(S.bed[i]); if (L < 4) m = Math.min(m, BED_LV[L + 1].price); }
  if (!S.upg.sprinkler) m = Math.min(m, SPRINKLER.price);
  if (!S.upg.trough) m = Math.min(m, TROUGH_PRICE);
  if (S.rod < 3) m = Math.min(m, Pond.RODS[S.rod + 1].price);
  return m;
}
export function shopRows(tab, rows, row, reg) {
  const S = G.S;
  if (tab === 'seeds') {
    rows.push({ html: '<p style="margin-top:14px">Саженцы для сада за поленницей. Поливай — за пару дней вырастет дерево и начнёт плодоносить.</p>' });
    for (const k in Orchard.TREES) {
      const t = Orchard.TREES[k];
      rows.push(row(`${t.sapName} <small style="font-weight:600;color:#6c7560">есть ${S.saplings[k] || 0}</small>`, `${t.fruitName} по ${G.PRODUCTS[t.fruit].sell} · ${t.hint}`, `${t.sap} ×1`, S.coins < t.sap,
        reg(() => { S.coins -= t.sap; S.saplings[k] = (S.saplings[k] || 0) + 1; S.sapSel = k; G.sfx('click', 0.4); })));
    }
  }
  if (tab !== 'up') return;
  rows.push({ html: '<p>Хозяйство становится уютнее и проще. Улучшения остаются навсегда.</p>' });
  // грядки по уровням
  const cnt = [0, 0, 0, 0, 0];
  for (let i = 0; i < S.beds; i++) cnt[lv(S.bed[i])]++;
  rows.push({ html: `<div class="row"><div class="n"><b>Грядки</b><small>${[1, 2, 3, 4].filter(L => cnt[L]).map(L => `ур.${L} «${BED_LV[L].name}» — ${cnt[L]}`).join(' · ')}</small></div></div>` });
  for (let L = 2; L <= 4; L++) {
    const c = cnt[L - 1]; if (!c) continue;
    const d = BED_LV[L], one = d.price, all = Math.round(d.price * c * 0.9);
    const up1 = reg(() => { const i = S.bed.findIndex((b, j) => j < S.beds && lv(b) === L - 1); if (i < 0) return; S.coins -= one; S.bed[i].lv = L; G.refreshBed(i); bedFlash(i); bought(`Грядка №${i + 1} теперь «${d.name}»`); });
    const upA = reg(() => { S.coins -= all; for (let i = 0; i < S.beds; i++) if (lv(S.bed[i]) === L - 1) { S.bed[i].lv = L; G.refreshBed(i); bedFlash(i); } bought(`Все грядки ур.${L - 1} стали «${d.name}»`); });
    rows.push({ html: `<div class="row"><div class="n"><b>Ур.${L} «${d.name}»</b><small>${d.desc}${L > 2 ? ` · для грядок ур.${L - 1}` : ''}</small></div><div class="two">`
      + `<button class="btn${S.coins < one ? '' : ' honey'}" ${S.coins < one ? 'disabled' : ''} data-fn="${up1}">1 · ${one}</button>`
      + (c > 1 ? `<button class="btn${S.coins < all ? '' : ' honey'}" ${S.coins < all ? 'disabled' : ''} data-fn="${upA}">все ${c} · ${all}</button>` : '')
      + `</div></div>` });
  }
  if (!S.upg.sprinkler) rows.push(row('Дождеватель', 'каждое утро сам поливает все грядки', `${SPRINKLER.price}`, S.coins < SPRINKLER.price,
    reg(() => { S.coins -= SPRINKLER.price; S.upg.sprinkler = true; refreshUpgrades(); sprayT = 10; for (let i = 0; i < S.beds; i++) { const b = S.bed[i]; if (b.c && b.st < 3 && !b.w) { b.w = true; watered(b); G.refreshBed(i); } } bought('Дождеватель поставлен у грядок и сразу их полил'); })));
  else rows.push({ html: '<div class="row"><div class="n"><b>Дождеватель</b><small>стоит у грядок, поливает по утрам</small></div></div>' });
  if (!S.upg.trough) rows.push(row('Кормушка в загоне', 'каждое утро сама кормит животных сеном из запаса', `${TROUGH_PRICE}`, S.coins < TROUGH_PRICE,
    reg(() => { S.coins -= TROUGH_PRICE; S.upg.trough = true; refreshUpgrades(); bought('Кормушка стоит в загоне. Не забывай про запас сена'); })));
  else rows.push({ html: `<div class="row"><div class="n"><b>Кормушка</b><small>кормит по утрам · сена в запасе ${S.feed}</small></div></div>` });
  if (S.rod < 3) { const r = Pond.RODS[S.rod + 1]; rows.push(row(r.name, r.desc, `${r.price}`, S.coins < r.price, reg(() => { S.coins -= r.price; S.rod++; Pond.rodChanged(); bought(`Теперь у тебя ${r.name.toLowerCase()}`); }))); }
  else rows.push({ html: `<div class="row"><div class="n"><b>${Pond.RODS[3].name}</b><small>лучшая удочка уже у тебя</small></div></div>` });
}

/* ---------- вид улучшений: рамки, шланги, парники, дождеватель, кормушка ---------- */
const deco = [];          // по грядке: { g, key }
let sprinkler = null, sprayT = 0, spray = null, trough = null;
const sprCol = { x: SPRINKLER.x, z: SPRINKLER.z, r: 0.2 };
let sprayHiss = false;
const M = {};
function mats() {
  if (M.wood) return M;
  M.wood = new THREE.MeshStandardMaterial({ color: '#7d5433', roughness: 1 });
  M.wood4 = new THREE.MeshStandardMaterial({ color: '#b08455', roughness: 1 });
  M.hose = new THREE.MeshStandardMaterial({ color: '#2b2f2c', roughness: 0.7 });
  M.valve = new THREE.MeshStandardMaterial({ color: '#3f7fc4', roughness: 0.5 });
  M.hoop = new THREE.MeshStandardMaterial({ color: '#f2f2ea', roughness: 0.6 });
  M.film = new THREE.MeshStandardMaterial({ color: '#e8f4ff', roughness: 0.2, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });
  M.metal = new THREE.MeshStandardMaterial({ color: '#6f8389', roughness: 0.45, metalness: 0.5 });
  M.brass = new THREE.MeshStandardMaterial({ color: '#c99a3a', roughness: 0.35, metalness: 0.6 });
  M.hay = new THREE.MeshStandardMaterial({ color: '#d8b552', roughness: 1 });
  return M;
}
const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m; };
function buildUpgrades() {
  mats();
  for (let i = 0; i < G.MAX_BEDS; i++) { const p = G.bedPos(i), g = new THREE.Group(); g.position.set(p.x, 0, p.z); G.scene.add(g); deco[i] = { g, key: '' }; }
  // дождеватель: столбик с вращающейся головкой
  sprinkler = new THREE.Group(); sprinkler.position.set(SPRINKLER.x, 0, SPRINKLER.z);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.08, 10), M.metal); foot.position.y = 0.04;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.25, 8), M.metal); pole.position.y = 0.66;
  const head = new THREE.Group(); head.position.y = 1.3;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 10), M.brass);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.42, 6), M.brass); arm.rotation.z = Math.PI / 2;
  const n1 = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), M.brass); n1.position.x = 0.21; const n2 = n1.clone(); n2.position.x = -0.21;
  head.add(hub, arm, n1, n2); sprinkler.add(foot, pole, head); sprinkler.userData.head = head;
  sprinkler.traverse(m => { if (m.isMesh) m.castShadow = true; });
  sprinkler.visible = false; G.scene.add(sprinkler);
  const N = 160, sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  spray = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xa9d8ff, size: 0.07, transparent: true, opacity: 0.85, depthWrite: false }));
  spray.userData = { v: Array.from({ length: N }, () => [0, 0, 0, Math.random()]) }; spray.visible = false; spray.frustumCulled = false; G.scene.add(spray);
  // кормушка в загоне
  const P = G.PEN; trough = new THREE.Group(); trough.position.set(P.x + P.hw - 0.85, 0, P.z + 0.6); trough.rotation.y = Math.PI / 2;
  trough.add(box(1.7, 0.08, 0.6, M.wood, 0, 0.32, 0), box(1.7, 0.3, 0.07, M.wood, 0, 0.47, 0.27), box(1.7, 0.3, 0.07, M.wood, 0, 0.47, -0.27),
    box(0.07, 0.3, 0.6, M.wood, 0.82, 0.47, 0), box(0.07, 0.3, 0.6, M.wood, -0.82, 0.47, 0));
  for (const sx of [-0.7, 0.7]) trough.add(box(0.1, 0.32, 0.5, M.wood, sx, 0.16, 0));
  const hay = box(1.55, 0.14, 0.48, M.hay, 0, 0.5, 0); hay.name = 'hay'; trough.add(hay);
  trough.visible = false; G.scene.add(trough);
}
function bedDecoBuild(L) {
  const g = new THREE.Group(), w = L >= 4 ? M.wood4 : M.wood;
  // деревянная рамка
  g.add(box(1.62, 0.13, 0.08, w, 0, 0.07, 0.77), box(1.62, 0.13, 0.08, w, 0, 0.07, -0.77), box(0.08, 0.13, 1.46, w, 0.77, 0.07, 0), box(0.08, 0.13, 1.46, w, -0.77, 0.07, 0));
  if (L >= 3) {   // капельный шланг и краник
    for (const z of [-0.36, 0.36]) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.42, 6), M.hose); h.rotation.z = Math.PI / 2; h.position.set(0, 0.165, z); g.add(h); }
    const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.74, 6), M.hose); feed.rotation.x = Math.PI / 2; feed.position.set(-0.71, 0.165, 0); g.add(feed);
    g.add(box(0.09, 0.09, 0.09, M.valve, -0.84, 0.2, 0));
    const tap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 6), M.valve); tap.position.set(-0.84, 0.28, 0); g.add(tap);
  }
  if (L >= 4) {   // парник: дуги и плёнка
    for (const x of [-0.68, 0, 0.68]) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.018, 4, 18, Math.PI), M.hoop); t.rotation.y = Math.PI / 2; t.position.set(x, 0.12, 0); t.scale.set(1, 1.5, 1); t.castShadow = true; g.add(t); }
    const fg = new THREE.CylinderGeometry(0.75, 0.75, 1.42, 18, 1, true, 0, Math.PI); fg.rotateZ(Math.PI / 2);
    const film = new THREE.Mesh(fg, M.film); film.position.y = 0.12; film.scale.set(1, 1.5, 1); film.renderOrder = 2; g.add(film);
  }
  return g;
}
export function bedDeco(i) {
  const o = deco[i]; if (!o || !G.S.bed) return;
  const S = G.S, vis = i < S.beds, L = vis ? lv(S.bed[i]) : 1, key = String(L);
  if (o.key !== key) { o.g.clear(); o.key = key; if (L >= 2) o.g.add(bedDecoBuild(L)); }
  // удобренная земля темнее и сочнее
  if (vis && L >= 2) G.soilMat[i].color.set(S.bed[i].w ? '#3f2a18' : '#6a4a2c');
}
const flashes = [];
function bedFlash(i) { const p = G.bedPos(i); G.popAt(p.x, 1.1, p.z, `Ур.${lv(G.S.bed[i])}`); flashes.push({ i, t: 0 }); }
// coop: улучшение купил другой игрок — показать дождеватель и кормушку (coop.js)
export const refreshUpgradesView = () => refreshUpgrades();
function refreshUpgrades() {
  if (!sprinkler) return;
  const S = G.S;
  sprinkler.visible = !!S.upg.sprinkler; trough.visible = !!S.upg.trough;
  const ci = G.colliders.indexOf(sprCol);
  if (sprinkler.visible && ci < 0) G.colliders.push(sprCol); else if (!sprinkler.visible && ci >= 0) G.colliders.splice(ci, 1);
  const hay = trough.getObjectByName('hay'); if (hay) hay.visible = S.feed > 0;
  for (let i = 0; i < G.MAX_BEDS; i++) bedDeco(i);
}
function updateSprinkler(dt) {
  if (trough.visible) { const hay = trough.getObjectByName('hay'); hay.visible = G.S.feed > 0; }
  for (let k = flashes.length - 1; k >= 0; k--) { const f = flashes[k]; f.t += dt; const s = 1 + Math.sin(Math.min(1, f.t * 2) * Math.PI) * 0.12; deco[f.i].g.scale.set(s, 1, s); if (f.t > 0.5) { deco[f.i].g.scale.set(1, 1, 1); flashes.splice(k, 1); } }
  if (!sprinkler.visible) { spray.visible = false; return; }
  const head = sprinkler.userData.head;
  if (sprayHiss && sprayT > 0 && G.P && G.P.g.position.distanceTo(sprinkler.position) < 14) { sprayHiss = false; G.snd('sprinkler', null, 0.4); }
  if (sprayT > 0 || G.S.rain > 0) head.rotation.y += dt * (sprayT > 0 ? 3.2 : 0.6);
  sprayT = Math.max(0, sprayT - dt);
  spray.visible = sprayT > 0 || spray.userData.alive > 0;
  if (!spray.visible) return;
  const p = spray.geometry.attributes.position.array, v = spray.userData.v; let alive = 0;
  const hx = SPRINKLER.x, hz = SPRINKLER.z, hy = 1.32, a = head.rotation.y;
  for (let i = 0; i < v.length; i++) {
    const q = v[i]; q[3] += dt;
    if (q[3] > 1.1) {
      if (sprayT <= 0) { p[i * 3 + 1] = -10; continue; }
      const s = i % 2 ? 1 : -1, ang = a + (s < 0 ? Math.PI : 0) + G.rand(-0.15, 0.15), sp = G.rand(2.4, 4.2);
      q[0] = Math.cos(ang) * sp; q[2] = -Math.sin(ang) * sp; q[1] = G.rand(1.6, 2.6); q[3] = 0;
      p[i * 3] = hx; p[i * 3 + 1] = hy; p[i * 3 + 2] = hz;
    }
    q[1] -= dt * 6; p[i * 3] += q[0] * dt; p[i * 3 + 1] += q[1] * dt; p[i * 3 + 2] += q[2] * dt;
    if (p[i * 3 + 1] < 0.15) { p[i * 3 + 1] = -10; q[3] = 2; } else alive++;
  }
  spray.userData.alive = alive;
  spray.geometry.attributes.position.needsUpdate = true;
}

/* ---------- общие помощники ---------- */
// слово по числу: ru(3, ['гриб','гриба','грибов']) → '3 гриба'
function ru(n, f) { return `${n} ${G.plural(n, f[0], f[1], f[2])}`; }
// предмет взлетает и тает (как урожай с грядки)
function fly(name, x, y, z, h = 0.35) {
  const m = typeof name === 'string' ? G.make(name, { h, x, z, y, shadow: false }) : name, t0 = performance.now(), s0 = m.scale.x;
  if (m === name) { m.position.set(x, y, z); G.scene.add(m); }
  const step = () => { const t = (performance.now() - t0) / 900; if (t >= 1) { G.scene.remove(m); return; } m.position.y = y + Math.sin(t * Math.PI) * 1.3 + t * 0.5; m.rotation.y += 0.12; m.scale.setScalar(s0 * (t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1)); requestAnimationFrame(step); };
  step();
}
