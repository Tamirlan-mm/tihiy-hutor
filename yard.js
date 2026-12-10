import * as THREE from 'three';
import * as CM from './craftmodels.js';
import { claimTurn } from './coop.js';   // [fix4:coop2] игра вместе: двор меняют по очереди

/* =================================================================
   Украшения двора: покупаешь в лавке (вкладка «Двор») или делаешь на
   верстаке — и ставишь сам.

   Режим расстановки: предмет-призрак идёт за мышью (на телефоне —
   за касанием), колесо / R / кнопка — поворот, клик или «Поставить» —
   поставить. Зелёный — можно, красный — нельзя (на тропинке, у стены,
   на грядке, у места, где работают, вплотную к другой вещи).
   Режим «Переставить»: клик по уже стоящему украшению — поднять его.

   Сохранение: S.craft.yard = [{ id, x, z, r, s }] (s — зерно облика),
   S.craft.inv = { id: сколько ещё не поставлено }.
   ================================================================= */

export const YARD = {
  pot:       { name: 'Горшок с цветами', sub: 'у крыльца, у лавочки, вдоль тропинки', price: 30, make: CM.flowerPot, foot: [[0, 0, 0.24]], col: [[0, 0, 0.2]] },
  flowerbed: { name: 'Клумба', sub: 'круг из камней, а в нём цветы', price: 60, make: CM.flowerBed, foot: [[0, 0, 0.78]], col: [[0, 0, 0.66]] },
  birdhouse: { name: 'Скворечник', sub: 'на столбе; днём в гости прилетает птичка', price: 70, make: CM.birdhouse, foot: [[0, 0, 0.2]], col: [[0, 0, 0.1]] },
  bench:     { name: 'Лавочка', sub: 'со спинкой — на ней можно посидеть', price: 90, make: CM.bench, foot: [[-0.42, 0, 0.36], [0.42, 0, 0.36]], col: [[-0.42, 0.02, 0.3], [0.42, 0.02, 0.3]], sit: true },
  lantern:   { name: 'Фонарик', sub: 'на столбике, светит по вечерам', price: 85, make: CM.lantern, foot: [[0, 0, 0.2], [0, 0.29, 0.12]], col: [[0, 0, 0.1]] },
  scarecrow: { name: 'Пугало', sub: 'в соломенной шляпе, сторожит огород', price: 110, make: CM.scarecrow, foot: [[0, 0, 0.32]], col: [[0, 0, 0.14]] },
  garland:   { name: 'Гирлянда', sub: 'лампочки на двух столбиках; можно и над тропинкой', price: 140, make: CM.garland, foot: [[-1.2, 0, 0.18], [1.2, 0, 0.18]], col: [[-1.2, 0, 0.08], [1.2, 0, 0.08]] },
  wreath:    { name: 'Венок из шишек', sub: 'поделка с верстака', craft: true, make: CM.wreath, foot: [[0, 0, 0.3]], col: [[0, 0, 0.22]] },
  cairn:     { name: 'Горка из камешков', sub: 'поделка с верстака', craft: true, make: CM.cairn, foot: [[0, 0, 0.3]], col: [[0, 0, 0.24]] },
  chime:     { name: 'Подвеска из пёрышек', sub: 'поделка с верстака, качается на ветру', craft: true, make: CM.chime, foot: [[0, 0, 0.2], [0, 0.34, 0.14]], col: [[0, 0, 0.1]] },
};
export const SHOP_IDS = ['pot', 'flowerbed', 'birdhouse', 'bench', 'lantern', 'scarecrow', 'garland'];
// [fix:content] подарки соседей (events.js) тоже ставятся здесь: events.js добавляет в YARD свои виды (gift: true)
// и в blockers — места, куда ставить нельзя (ярмарка, дорога, ящик, место коробейника): blockers(x, z, r) → причина или ''
export const blockers = [];
const MAX_PLACED = 40;
const ROT_STEP = Math.PI / 12;

let G = null, root = null;
const objs = [];          // { rec, g, cols: [], inter }
const halos = [], birds = [], sways = [];
let place = null;         // режим расстановки
let pick = null;          // режим «переставить»
let panel = null, ghostOk = null, ghostBad = null;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export function init(ctx) {
  G = ctx;
  ghostOk = new THREE.MeshBasicMaterial({ color: 0x8fe07a, transparent: true, opacity: 0.55, depthWrite: false });
  ghostBad = new THREE.MeshBasicMaterial({ color: 0xff6a5a, transparent: true, opacity: 0.5, depthWrite: false });
  bindInput();
}
export function build() { root = new THREE.Group(); root.name = 'yard'; G.scene.add(root); buildPanel(); }

/* ---------------- состояние ---------------- */
const st = () => G.S.craft;
export const invCount = () => { const v = st().inv; let n = 0; for (const k in v) n += v[k] || 0; return n; };
export const placedCount = () => st().yard.length;
export const active = () => !!(place || pick);
// [fix:coop] игра вместе: двор по S.craft.yard и построенное расходятся — другой игрок поставил, переставил или убрал украшение
const keyOf = r => `${r.id}@${r.x},${r.z},${r.r},${r.s || 1}`;
export const stale = () => objs.map(o => o.key).sort().join(';') !== st().yard.filter(r => r && YARD[r.id]).map(keyOf).sort().join(';');
const W = (x, z, ry, lx, lz) => ({ x: x + lx * Math.cos(ry) + lz * Math.sin(ry), z: z - lx * Math.sin(ry) + lz * Math.cos(ry) });

export function applyState() {
  cancel(true);
  for (const o of objs) remove(o, true);
  objs.length = 0;
  for (const rec of st().yard) if (YARD[rec.id]) spawn(rec);
  G.shadowCache && G.shadowCache.invalidate();
}
function spawn(rec) {
  const d = YARD[rec.id], g = d.make(rec.s || 1);
  g.position.set(rec.x, G.groundY(rec.x, rec.z), rec.z); g.rotation.y = rec.r || 0;
  root.add(g); g.updateMatrixWorld(true);
  const o = { rec, g, cols: [], inter: null, key: keyOf(rec) };   // [fix:coop] key — каким поставили (запись общая и может поменяться по сети)
  for (const [lx, lz, r] of d.col) { const p = W(rec.x, rec.z, rec.r, lx, lz), c = { x: p.x, z: p.z, r, _yard: rec }; G.colliders.push(c); o.cols.push(c); }
  if (d.sit) {
    const s = W(rec.x, rec.z, rec.r, 0, 0.02), fx = Math.sin(rec.r), fz = Math.cos(rec.r);
    o.inter = { id: 'yd_bench', _yard: rec, x: s.x + fx * 0.55, z: s.z + fz * 0.55, r: 0.95, label: () => 'Посидеть на лавочке', ok: () => true,
      act: () => G.sitAt(s.x, s.z, rec.r, 'Хорошо посидеть на своей лавочке. Время течёт быстрее. Двинься, чтобы встать') };
    G.inter.push(o.inter);
  }
  if (g.userData.halo) for (const h of g.userData.halo) halos.push(h);
  if (g.userData.bird) birds.push({ g, b: g.userData.bird, inner: g.userData.inner, t: Math.random() * 20, seed: rec.s || 1, k: 0 });
  if (g.userData.sway) sways.push({ g, s: g.userData.sway, seed: rec.s || 1 });
  objs.push(o);
  return o;
}
function remove(o, keepList) {
  o.g.removeFromParent();
  for (const c of o.cols) { const i = G.colliders.indexOf(c); if (i >= 0) G.colliders.splice(i, 1); }
  if (o.inter) { const i = G.inter.indexOf(o.inter); if (i >= 0) G.inter.splice(i, 1); }
  for (const list of [halos]) for (let i = list.length - 1; i >= 0; i--) { let p = list[i]; while (p && p !== o.g) p = p.parent; if (p) list.splice(i, 1); }
  for (const list of [birds, sways]) for (let i = list.length - 1; i >= 0; i--) if (list[i].g === o.g) list.splice(i, 1);
  if (!keepList) { const i = objs.indexOf(o); if (i >= 0) objs.splice(i, 1); }
}

/* ---------------- можно ли сюда поставить ---------------- */
const segDist = (s, x, z) => { const vx = s.bx - s.ax, vz = s.bz - s.az, l2 = vx * vx + vz * vz || 1; const t = Math.max(0, Math.min(1, ((x - s.ax) * vx + (z - s.az) * vz) / l2)); return Math.hypot(x - (s.ax + vx * t), z - (s.az + vz * t)); };
export function check(id, x, z, ry, ignore) {
  const d = YARD[id];
  for (const [lx, lz, fr] of d.foot) {
    const p = W(x, z, ry, lx, lz);
    if (Math.hypot(p.x, p.z) > 28.5) return 'это уже край поляны';
    if (G.blocked && G.blocked(p.x, p.z, fr)) return 'здесь мастерская';
    for (const f of blockers) { const w = f(p.x, p.z, fr); if (w) return w; }   // [fix:content]
    for (const it of G.inter) {
      if (it.animal || !(it.r > 0) || it._yard || it.x > 300 || /^(fg|crb)/.test(it.id)) continue;
      if (Math.hypot(it.x - p.x, it.z - p.z) < it.r * 0.7 + fr) return /^bed/.test(it.id) ? 'это грядка' : 'тут подходят к делу — не загораживай';
    }
    for (const o of objs) {
      if (o.rec === ignore) continue;
      for (const [ox, oz, or] of YARD[o.rec.id].foot) { const q = W(o.rec.x, o.rec.z, o.rec.r, ox, oz); if (Math.hypot(q.x - p.x, q.z - p.z) < or + fr - 0.05) return 'вплотную к другому украшению'; }
    }
    for (const c of G.colliders) { if (c._yard) continue; if (Math.hypot(c.x - p.x, c.z - p.z) < c.r + fr + 0.05) return 'мешает дерево или постройка'; }
    for (const s of G.segs) if (segDist(s, p.x, p.z) < fr + 0.12) return 'вплотную к стене или забору';
    for (const a of G.avoid) {
      if (a.r) {
        const dd = Math.hypot(p.x - a.x, p.z - a.z);
        if (a.r <= 0.95) { if (dd < a.r - 0.1 + fr * 0.6) return 'это тропинка'; }
        else if (a.r <= 1.3) { if (dd < a.r * 0.6 + fr) return 'слишком близко к дереву'; }
        else if (dd < a.r * 0.75 + fr * 0.5) return 'место занято';
      } else {
        if (G.isBedsZone && G.isBedsZone(a)) continue;   // огород: проверяют сами грядки (точки работы)
        if (Math.abs(p.x - a.x) < a.hw + fr * 0.5 && Math.abs(p.z - a.z) < a.hd + fr * 0.5) return 'это место занято постройкой';
      }
    }
  }
  return '';
}

/* ---------------- режим расстановки ---------------- */
function makeGhost(id, seed) {
  const g = YARD[id].make(seed);
  g.traverse(o => { if (o.isMesh) { o.material = ghostOk; o.castShadow = false; o.receiveShadow = false; } if (o.isSprite || o.isPoints) o.visible = false; });
  // круги следа на земле
  const ring = new THREE.Group();
  for (const [lx, lz, r] of YARD[id].foot) { const m = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.02, r - 0.05), r, 28), ghostOk); m.rotation.x = -Math.PI / 2; m.position.set(lx, 0.03, lz); ring.add(m); }
  g.add(ring); g.renderOrder = 3;
  return g;
}
export function startPlace(id, opt = {}) {
  if (!YARD[id] || !G.P) return;
  if (G.IN && G.IN.inside) { G.toast('Украшения ставятся во дворе — выйди из дома'); return; }
  cancel(true); endPick(true);
  if (!opt.moving && placedCount() >= MAX_PLACED) { G.toast('Двор уже полон украшений — убери что-нибудь'); return; }
  const seed = opt.moving ? opt.moving.rec.s : 1 + (Math.random() * 9999 | 0);
  const g = makeGhost(id, seed); root.add(g);
  const pp = G.P.g.position, fy = G.P.g.rotation.y;
  const x0 = opt.moving ? opt.moving.rec.x : pp.x + Math.sin(fy) * 2.2, z0 = opt.moving ? opt.moving.rec.z : pp.z + Math.cos(fy) * 2.2;
  place = { id, seed, g, x: x0, z: z0, tx: x0, tz: z0, r: opt.moving ? opt.moving.rec.r : Math.round((fy + Math.PI) / ROT_STEP) * ROT_STEP, ok: false, why: '', moving: opt.moving || null, haveMouse: false };
  if (opt.moving) { remove(opt.moving); G.shadowCache && G.shadowCache.invalidate(); }
  G.ui.classList.add('cr-placing');
  showPanel();
  update(0);
}
function confirm() {
  if (!place) return;
  if (!place.ok) { G.sfx('click', 0.3); G.toast(`Здесь нельзя: ${place.why}`); return; }
  const p0 = place, at = [p0.x, p0.z, p0.r];
  claimTurn('yard', () => { if (place === p0 && yardStill(p0)) { [p0.x, p0.z, p0.r] = at; confirmNow(); } });   // [fix4:coop2] по очереди: второй ставит, когда вещь первого уже в его S.craft.yard
}
// [fix4:coop2] пока ждали очереди, другой игрок мог поставить последнюю такую вещь из запаса или переставить / убрать эту
function yardStill(p) {
  const cur = p.moving && st().yard.find(r => r && keyOf(r) === p.moving.key);   // [fix4:coop2] список мог прийти по сети целиком (другой поставил своё) — эту же вещь ищем по ключу
  if (cur) p.moving.rec = cur;
  if (p.moving ? !!cur : (st().inv[p.id] || 0) > 0) return true;
  p.g.removeFromParent(); place = null; closePanel();
  G.toast(p.moving ? 'Это украшение уже переставили или убрали' : `${YARD[p.id].name}: в запасе больше нет — уже поставили`);
  G.updateBar(); return false;
}
function confirmNow() {
  const p = place, rec = p.moving ? p.moving.rec : { id: p.id, x: 0, z: 0, r: 0, s: p.seed };
  rec.x = +p.x.toFixed(2); rec.z = +p.z.toFixed(2); rec.r = +p.r.toFixed(3);
  if (!p.moving) { st().yard.push(rec); st().inv[p.id] = Math.max(0, (st().inv[p.id] || 0) - 1); }
  place.g.removeFromParent(); place = null; closePanel();
  const o = spawn(rec);
  // «вырасти» на месте: пружинка
  const t0 = performance.now(), g = o.g;
  const pop = () => { const k = Math.min(1, (performance.now() - t0) / 380), e = 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2); g.scale.set(1, Math.max(0.05, e), 1); if (k < 1) requestAnimationFrame(pop); else { g.scale.set(1, 1, 1); G.shadowCache && G.shadowCache.invalidate(); } };
  g.scale.set(1, 0.05, 1); pop();
  G.fx && G.fx.dust(new THREE.Vector3(rec.x, 0.05, rec.z), 5, '#cbb894', 0.18);
  G.sfx('wood_drop', 0.45); G.toast(`${YARD[rec.id].name}: ${p.moving ? 'переставлено' : 'стоит во дворе'}`);
  if (!p.moving) G.progress('cr_decor');
  G.updateBar(); G.save();
}
export function cancel(silent) {
  if (!place) return;
  const p = place; place = null; p.g.removeFromParent(); closePanel();
  if (p.moving) spawn(p.moving.rec);   // вернуть на старое место
  if (!silent) G.toast(p.moving ? 'Оставил на месте' : 'Украшение лежит в запасе — поставить можно в любой момент');
  G.updateBar();
}
function store() {   // убрать переставляемое в запас
  if (!place || !place.moving) return;
  const p0 = place; claimTurn('yard', () => { if (place === p0 && yardStill(p0)) storeNow(); });   // [fix4:coop2] по очереди, как и «Поставить»
}
function storeNow() {
  const rec = place.moving.rec, i = st().yard.indexOf(rec); if (i >= 0) st().yard.splice(i, 1);
  st().inv[rec.id] = (st().inv[rec.id] || 0) + 1;
  place.g.removeFromParent(); place = null; closePanel();
  G.sfx('collect', 0.4); G.toast(`${YARD[rec.id].name} — в запасе`); G.updateBar(); G.save();
}
const rotate = s => { if (place) { place.r += s * ROT_STEP; G.sfx('click', 0.15); } };

// выйти из обоих режимов без вопросов (уход в главное меню)
export function stop() { cancel(true); endPick(true); }

// [fix:content] для переноса старых сохранений (events.js): поставить вещь на первое подходящее место из списка
// (без запаса: вещь новая) или вернуть false; убрать стоящую вещь в запас
export function autoPlace(id, spots) {
  if (!YARD[id]) return false;
  for (const sp of spots) {
    if (check(id, sp.x, sp.z, sp.r || 0)) continue;
    const rec = { id, x: +sp.x.toFixed(2), z: +sp.z.toFixed(2), r: +(sp.r || 0).toFixed(3), s: 1 + (Math.random() * 9999 | 0) };
    st().yard.push(rec); spawn(rec); G.shadowCache && G.shadowCache.invalidate();
    return true;
  }
  return false;
}
export function unplace(rec) {
  const o = objs.find(o => o.rec === rec); if (o) remove(o);
  const i = st().yard.indexOf(rec); if (i >= 0) st().yard.splice(i, 1);
  st().inv[rec.id] = (st().inv[rec.id] || 0) + 1;
  G.shadowCache && G.shadowCache.invalidate();
}
export const footOf = id => (YARD[id] ? YARD[id].foot : []);
export const placed = () => st().yard;

/* ---------------- режим «переставить» ---------------- */
export function startPick() {
  cancel(true);
  if (G.IN && G.IN.inside) { G.toast('Переставлять украшения можно во дворе — выйди из дома'); return; }
  if (!objs.length) { G.toast('Во дворе пока нет украшений'); return; }
  pick = { hover: null, ring: new THREE.Mesh(new THREE.RingGeometry(0.5, 0.58, 32), ghostOk) };
  pick.ring.rotation.x = -Math.PI / 2; pick.ring.visible = false; root.add(pick.ring);
  G.ui.classList.add('cr-placing'); showPanel();
}
function endPick(silent) { if (!pick) return; pick.ring.removeFromParent(); pick = null; if (!place) closePanel(); void silent; }
function pickAt(x, z) {
  let best = null, bd = 1e9;
  for (const o of objs) for (const [lx, lz, r] of YARD[o.rec.id].foot) { const q = W(o.rec.x, o.rec.z, o.rec.r, lx, lz), d = Math.hypot(q.x - x, q.z - z) - r; if (d < bd) { bd = d; best = o; } }
  return bd < 0.45 ? best : null;
}

/* ---------------- ввод: мышь, касание, клавиши (перехват до game.js) ---------------- */
let down = null;
function toGround(cx, cy, out) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, G.camera);
  return ray.ray.intersectPlane(plane, out);
}
function bindInput() {
  const canvas = () => G.renderer.domElement;
  addEventListener('pointermove', e => {
    if ((!place && !pick) || e.target !== canvas()) return;
    if (e.pointerType === 'mouse' && !e.buttons) { if (toGround(e.clientX, e.clientY, hit)) aimAt(hit.x, hit.z); if (place) place.haveMouse = true; }
  }, true);
  addEventListener('pointerdown', e => { if ((place || pick) && e.target === canvas()) down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }; }, true);
  addEventListener('pointerup', e => {
    if (!down || e.pointerId !== down.id) return;
    const d = down; down = null;
    if ((!place && !pick) || e.target !== canvas()) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 9 || performance.now() - d.t > 600) return;   // это было вращение камеры
    if (!toGround(e.clientX, e.clientY, hit)) return;
    if (pick) { const o = pickAt(hit.x, hit.z); if (o) { endPick(true); startPlace(o.rec.id, { moving: o }); } return; }
    aimAt(hit.x, hit.z, true);
    if (e.pointerType === 'mouse' && e.button === 0) { update(0); confirm(); }
  }, true);
  addEventListener('wheel', e => { if (!place || e.target !== canvas()) return; e.stopPropagation(); rotate(e.deltaY > 0 ? 1 : -1); }, { capture: true, passive: true });
  addEventListener('keydown', e => {
    if (!place && !pick) return;
    if (document.querySelector('.modal.show')) return;
    const c = e.code;
    if (c === 'Escape') { e.stopPropagation(); e.preventDefault(); if (place) cancel(); else endPick(); return; }
    if (!place) return;
    if (c === 'KeyR' || c === 'KeyQ') { e.stopPropagation(); rotate(e.shiftKey || c === 'KeyQ' ? -1 : 1); return; }
    if (c === 'KeyE' || c === 'Enter' || c === 'Space') { e.stopPropagation(); e.preventDefault(); if (!e.repeat) confirm(); return; }
    if ((c === 'Delete' || c === 'Backspace') && place.moving) { e.stopPropagation(); store(); }
  }, true);
}
function aimAt(x, z, snap) {
  const r = Math.hypot(x, z); if (r > 29) { x *= 29 / r; z *= 29 / r; }
  if (place) { place.tx = x; place.tz = z; if (snap) { place.x = x; place.z = z; } }
  if (pick) { const o = pickAt(x, z); pick.hover = o; }
}

/* ---------------- панель ---------------- */
function buildPanel() {
  panel = document.createElement('div'); panel.id = 'crPlace'; panel.className = 'card cr-panel';
  panel.innerHTML = `<div class="cr-ph"><b id="crPlT"></b><span id="crPlW"></span></div><div class="cr-pt" id="crPlH"></div>
    <div class="cr-pb"><button class="btn ghost" data-a="rot">Повернуть</button><button class="btn ghost" data-a="del">В запас</button><button class="btn ghost" data-a="cancel">Отмена</button><button class="btn honey" data-a="ok">Поставить</button></div>`;
  panel.addEventListener('pointerdown', e => e.stopPropagation());
  panel.onclick = e => { const a = e.target.dataset && e.target.dataset.a; if (!a) return; if (a === 'rot') rotate(2); if (a === 'ok') { if (place) confirm(); else endPick(); } if (a === 'cancel') { if (place) cancel(); else endPick(); } if (a === 'del') store(); };
  document.body.appendChild(panel);
}
function showPanel() {
  const touch = G.isTouch;
  panel.querySelector('#crPlT').textContent = place ? YARD[place.id].name : 'Переставить украшения';
  panel.querySelector('#crPlH').textContent = place
    ? (touch ? 'Коснись земли — туда встанет. «Повернуть» — поворот.' : 'Веди мышью · колесо или R — повернуть · клик — поставить · Esc — отмена')
    : (touch ? 'Коснись украшения, которое хочешь переставить или убрать.' : 'Щёлкни по украшению, которое хочешь переставить или убрать · Esc — готово');
  panel.querySelector('[data-a=rot]').style.display = place ? '' : 'none';
  panel.querySelector('[data-a=del]').style.display = place && place.moving ? '' : 'none';
  panel.querySelector('[data-a=cancel]').style.display = place ? '' : 'none';
  panel.querySelector('[data-a=ok]').textContent = place ? 'Поставить' : 'Готово';
  panel.classList.add('show');
}
function closePanel() { if (place || pick) return; panel.classList.remove('show'); G.ui.classList.remove('cr-placing'); }

/* ---------------- кадр ---------------- */
let tAcc = 0;
export function update(dt) {
  tAcc += dt;
  if (place) {
    const p = place;
    // без мыши (телефон, или мышь ещё не двигали) — призрак перед героем, пока не коснутся земли
    p.x += (p.tx - p.x) * Math.min(1, dt * 16 || 1); p.z += (p.tz - p.z) * Math.min(1, dt * 16 || 1);
    p.why = check(p.id, p.x, p.z, p.r, p.moving && p.moving.rec); p.ok = !p.why;
    p.g.position.set(p.x, G.groundY(p.x, p.z) + 0.01, p.z); p.g.rotation.y = p.r;
    const mat = p.ok ? ghostOk : ghostBad;
    if (p.mat !== mat) { p.mat = mat; p.g.traverse(o => { if (o.isMesh) o.material = mat; }); }
    ghostOk.opacity = 0.45 + Math.sin(tAcc * 5) * 0.1;
    const wEl = panel.querySelector('#crPlW'); const txt = p.ok ? 'можно ставить' : `нельзя: ${p.why}`;
    if (wEl.textContent !== txt) { wEl.textContent = txt; wEl.className = p.ok ? 'ok' : 'no'; }
  }
  if (pick) {
    const o = pick.hover; pick.ring.visible = !!o;
    if (o) { const f = YARD[o.rec.id].foot, r = Math.max(...f.map(q => Math.hypot(q[0], q[1]) + q[2])) + 0.1; pick.ring.position.set(o.rec.x, 0.04, o.rec.z); pick.ring.scale.setScalar(r / 0.55); }
    const wEl = panel.querySelector('#crPlW'); const txt = o ? YARD[o.rec.id].name : ''; if (wEl.textContent !== txt) { wEl.textContent = txt; wEl.className = 'ok'; }
  }
  // вечером светятся фонарики и гирлянды
  const night = 1 - G.dayF;
  CM.GLOW.lamp.emissiveIntensity = 0.15 + night * 2.4;
  CM.GLOW.bulbs.color.setScalar(0.62 + night * 1.5);
  for (const h of halos) { h.material.opacity = night * (h.isPoints ? 0.85 : 0.6); h.visible = night > 0.04; }
  // птички и подвески — только рядом с камерой
  const cam = G.camera.position;
  for (const b of birds) {
    if (Math.abs(b.g.position.x - cam.x) + Math.abs(b.g.position.z - cam.z) > 40) continue;
    b.t += dt;
    const slot = Math.floor((b.t + b.seed * 7) / 18), home = G.dayF > 0.55 && ((slot * 7 + b.seed) % 10) < 7;   // днём птичка чаще дома
    b.k += ((home ? 1 : 0) - b.k) * Math.min(1, dt * 3);
    b.b.visible = b.k > 0.03; b.b.scale.setScalar(Math.max(0.01, b.k));
    if (b.b.visible) {
      const hop = Math.max(0, Math.sin(b.t * 9)) * (Math.sin(b.t * 0.7 + b.seed) > 0.6 ? 0.012 : 0);
      b.inner.position.y = hop; b.inner.rotation.y = Math.sin(b.t * 0.45 + b.seed) * 0.9 + (Math.sin(b.t * 2.3) > 0.85 ? 0.4 : 0);
      b.inner.rotation.x = Math.sin(b.t * 1.7) > 0.7 ? 0.35 : 0;
    }
  }
  const wind = G.windU ? G.windU.value : tAcc;
  for (const s of sways) {
    if (Math.abs(s.g.position.x - cam.x) + Math.abs(s.g.position.z - cam.z) > 40) continue;
    s.s.rotation.z = Math.sin(wind * 1.3 + s.seed) * 0.07 + Math.sin(wind * 3.1 + s.seed * 2) * 0.02;
    s.s.rotation.x = Math.sin(wind * 0.9 + s.seed) * 0.05;
    const c = s.s.children[0]; if (c) c.rotation.y = Math.sin(wind * 0.6 + s.seed) * 0.5;
  }
}

/* ---------------- лавка: вкладка «Двор» ---------------- */
export function shopRows(rows, row, reg) {
  const S = G.S, inv = st().inv;
  rows.push({ html: '<p>Украшения для двора. Купи — и сразу поставь, куда хочешь: колесо мыши или R поворачивают, клик ставит. Венок, горку из камешков и подвеску из пёрышек можно сделать самому на верстаке, а подарки соседей тоже ждут здесь своего места.</p>' });
  for (const id of SHOP_IDS) {
    const d = YARD[id], have = st().yard.filter(r => r.id === id).length + (inv[id] || 0);
    rows.push(row(`${d.name}${have ? ` <small style="font-weight:600;color:#6c7560">есть ${have}</small>` : ''}`, d.sub, `${d.price}`, S.coins < d.price, reg(() => {
      if (S.coins < d.price) return;
      S.coins -= d.price; inv[id] = (inv[id] || 0) + 1; G.sfx('coins', 0.5);
      G.closeShop(); setTimeout(() => startPlace(id), 60);
    })));
  }
  const waiting = Object.keys(inv).filter(k => inv[k] > 0 && YARD[k]);
  if (waiting.length) {
    rows.push({ html: '<p style="margin-top:14px"><b>Ждут своего места</b></p>' });
    for (const id of waiting) rows.push(row(`${YARD[id].name} × ${inv[id]}`, YARD[id].craft ? 'своими руками' : YARD[id].gift ? 'подарок' : 'куплено', 'Поставить', false, reg(() => { G.closeShop(); setTimeout(() => startPlace(id), 60); })));
  }
  if (objs.length) rows.push(row('Переставить или убрать', `во дворе ${objs.length} ${G.plural(objs.length, 'украшение', 'украшения', 'украшений')}`, 'Выбрать', false, reg(() => { G.closeShop(); setTimeout(startPick, 60); })));
}
// окошко «что поставить» (кнопка «Украшения» на поясе)
export function openInventory() {
  const inv = st().inv, ids = Object.keys(inv).filter(k => inv[k] > 0 && YARD[k]);
  let h = '<p>Выбери, что поставить во дворе. Потом веди его к месту и ставь.</p>';
  for (const id of ids) h += `<div class="row"><div class="n"><b>${YARD[id].name} × ${inv[id]}</b><small>${YARD[id].sub}</small></div><button class="btn honey" data-crput="${id}">Поставить</button></div>`;
  if (objs.length) h += `<div class="row"><div class="n"><b>Переставить или убрать</b><small>то, что уже стоит</small></div><button class="btn ghost" data-crpick>Выбрать</button></div>`;
  G.info('Украшения двора', h);
  const body = document.getElementById('infoB');
  body.querySelectorAll('[data-crput]').forEach(b => b.onclick = () => { document.getElementById('info').classList.remove('show'); startPlace(b.dataset.crput); });
  const pb = body.querySelector('[data-crpick]'); if (pb) pb.onclick = () => { document.getElementById('info').classList.remove('show'); startPick(); };
}
