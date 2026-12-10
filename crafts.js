import * as THREE from 'three';
import { RESERVED } from './world.js';
import { ROOM } from './interior.js';
import { KIT } from './actions.js';
import * as CH from './character.js';
import * as CM from './craftmodels.js';
import * as CA from './craftacts.js';
import * as Y from './yard.js';
import * as PH from './photo.js';
import { TREES } from './orchard.js';
import { isGuest, claim } from './coop.js';   // [fix:coop] игра вместе: мелочи у опушки раскладывает хозяин; сыр, рыбу и кучку берёт кто-то один

/* =================================================================
   Новые занятия: ремёсла, украшение двора, красивые мелочи, фото.

   • Мастерская во дворе (между домом и костром): сыроварня — из молока
     сыр, зреет за ночь на полке под прессом; коптильня — рыба и полено,
     к утру копчёная рыба; верстак — поделки из красивых мелочей.
   • Варенье — дома, в печи (в том же окне, что и блюда): медный таз,
     банки встают на полку у окна.
   • Красивые мелочи: шишки, гладкие камешки, пёрышки — каждое утро у опушки.
   • Украшения двора — yard.js (вкладка лавки «Двор», режим расстановки).
   • Фото-режим — photo.js (кнопка с фотоаппаратом или P).

   game.js зовёт крючки: init / build / migrate / applyState / update /
   newDay / taskPool / shopRows / barChips / camera. Всё состояние — в
   S.craft (значения по умолчанию — migrate, старые сохранения целы).
   ================================================================= */

let G = null;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rand = (a, b) => a + Math.random() * (b - a);

/* ---------------- товары, мелочи, поделки, дела ---------------- */
const NEW_PRODUCTS = {
  cheese:     { name: 'Сыр',               sell: 125 },
  jam_berry:  { name: 'Ягодное варенье',   sell: 45 },
  jam_apple:  { name: 'Яблочное варенье',  sell: 52 },
  jam_orange: { name: 'Апельсиновый джем', sell: 78 },
  smoked:     { name: 'Копчёная рыба',     sell: 34 },
};
const JAMS = {
  berry:  { name: 'Ягодное варенье',   need: { berry: 4 },  ing: 'ягоды' },
  apple:  { name: 'Яблочное варенье',  need: { apple: 3 },  ing: 'яблоки' },
  orange: { name: 'Апельсиновый джем', need: { orange: 3 }, ing: 'апельсины' },
};
const BITS = {
  cone:    { name: 'шишки',    one: 'шишку',    f: ['шишка', 'шишки', 'шишек'], label: 'Подобрать шишки', w: 4, n: [1, 3] },
  pebble:  { name: 'камешки',  one: 'камешек',  f: ['камешек', 'камешка', 'камешков'], label: 'Подобрать гладкие камешки', w: 3, n: [1, 3] },
  feather: { name: 'пёрышки',  one: 'пёрышко',  f: ['пёрышко', 'пёрышка', 'пёрышек'], label: 'Подобрать пёрышко', w: 2, n: [1, 2] },   // [fix:content] лесные пёрышки — не «утиные перья» (S.prod.feather)
};
const ING_NAME = { cone: 'шишки', pebble: 'камешки', feather: 'пёрышки', flower: 'полевые цветы' };
const CRAFTS = {
  wreath: { need: { cone: 4, flower: 3 }, core: CM.wreathCore, lay: true, sound: 'rustle', dust: '#8a6a4a', hint: 'венок на подставке для двора' },
  cairn:  { need: { pebble: 6 }, core: CM.cairnCore, lay: false, sound: 'click', dust: '#b8b0a0', hint: 'гладкие камни, сложенные горкой' },
  chime:  { need: { feather: 3, cone: 2, pebble: 1 }, core: CM.chimeCore, lay: true, sound: 'collect', dust: '#e8dcc8', hint: 'обруч с пёрышками на столбике, качается на ветру' },
};
const SMOKE_MAX_SELL = 30;   // коптим рыбу попроще: щуку, сома и золотого карася жалко
const NEW_TASKS = {
  cr_bits:   { t: n => `Подобрать мелочи у опушки (${n})`, n: () => 2 + (Math.random() * 2 | 0) },
  cr_cheese: { t: () => 'Заложить сыр в пресс', n: () => 1 },
  cr_jam:    { t: () => 'Сварить варенье в доме', n: () => 1 },
  cr_smoke:  { t: () => 'Закоптить рыбу', n: () => 1 },
  cr_craft:  { t: () => 'Сделать поделку на верстаке', n: () => 1 },
  cr_decor:  { t: () => 'Украсить двор', n: () => 1 },
  cr_photo:  { t: () => 'Сделать снимок хутора', n: () => 1 },
};

/* ---------------- мастерская: где стоит ---------------- */
// между домом и костром, к северу — тропинка, к югу — костёр; все три вещи смотрят на тропинку (−z)
const SHOP_AREA = { x: -7.55, z: 3.25, hw: 2.55, hd: 1.05 };
const ST = {
  press: { x: -9.3, z: 3.0, r: Math.PI - 0.2, stand: 0.78 },
  bench: { x: -7.55, z: 3.25, r: Math.PI, stand: 0.74 },
  smoke: { x: -5.85, z: 3.45, r: Math.PI + 0.2, stand: 0.9, side: 0.18 },
};
export const blocked = (x, z, pad = 0) => Math.abs(x - SHOP_AREA.x) < SHOP_AREA.hw + pad + 0.25 && Math.abs(z - SHOP_AREA.z) < SHOP_AREA.hd + pad + 0.35;

/* ---------------- сохранение ---------------- */
const DEF = () => ({
  bits: { cone: 0, pebble: 0, feather: 0 },
  spots: [], spotsDay: 0,
  press: [],                 // дни, когда заложены головки (до 2-х): созрела, если день меньше текущего
  smoke: null,               // { n, d }
  yard: [], inv: {},
  made: { cheese: 0, jam: 0, smoke: 0, craft: 0, photo: 0 },
  seen: false,
});
export function migrate(S) {
  const d = DEF();
  if (!S.craft || typeof S.craft !== 'object') S.craft = d;
  const c = S.craft;
  for (const k in d) if (c[k] === undefined || c[k] === null && k !== 'smoke') c[k] = d[k];
  for (const k in d.bits) if (!(c.bits[k] >= 0)) c.bits[k] = 0;
  for (const k in d.made) if (!(c.made[k] >= 0)) c.made[k] = 0;
  if (!Array.isArray(c.spots)) c.spots = [];
  if (!Array.isArray(c.press)) c.press = [];
  c.press = c.press.filter(x => typeof x === 'number').slice(0, 2);
  if (!Array.isArray(c.yard)) c.yard = [];
  c.yard = c.yard.filter(r => r && Y.YARD[r.id] && isFinite(r.x) && isFinite(r.z));
  if (typeof c.inv !== 'object' || Array.isArray(c.inv)) c.inv = {};
  if (c.smoke && !(c.smoke.n > 0)) c.smoke = null;
  if (!S.prod) S.prod = { wood: 0 };
}

/* ---------------- инициализация (из game.js, до загрузки мира) ---------------- */
export function init(ctx) {
  G = ctx;
  Object.assign(G.PRODUCTS, NEW_PRODUCTS);
  Object.assign(G.TASKS, NEW_TASKS);
  // место под мастерскую: без деревьев, камней и травы; утоптанная земля и тропка от дорожки
  RESERVED.push({ x: SHOP_AREA.x, z: SHOP_AREA.z, hw: SHOP_AREA.hw + 0.6, hd: SHOP_AREA.hd + 0.9 }, { x: -7.4, z: 0.6, hw: 1.8, hd: 1.0 });   // и подход от тропинки
  G.avoid.push({ x: SHOP_AREA.x, z: SHOP_AREA.z, hw: SHOP_AREA.hw + 0.2, hd: SHOP_AREA.hd + 0.4 });
  G.pathStrip([[-9.8, 3.05], [-7.6, 2.35], [-5.4, 2.8]], 0.55);
  G.pathStrip([[-6.9, -0.6], [-7.3, 2.2]], 0.42);
  const yctx = Object.create(G);
  Object.assign(yctx, { blocked, isBedsZone, closeShop, ui: document.getElementById('ui'), fx: KIT.FX });
  Y.init(yctx);
  PH.init(Object.assign(Object.create(G), { ui: document.getElementById('ui'), yardActive: Y.active }));
  CA.init(G);
  injectUI();
}
function isBedsZone(a) {
  const p0 = G.bedPos(0), p1 = G.bedPos(G.MAX_BEDS - 1), cx = (p0.x + p1.x) / 2, cz = (p0.z + p1.z) / 2;
  return Math.abs(a.x - cx) < 0.6 && Math.abs(a.z - cz) < 0.6 && a.hw > 3;
}
function closeShop() { document.getElementById('shop').classList.remove('show'); }

/* ---------------- мир ---------------- */
const objs = {};   // press, bench, smoke — группы мастерской
let shelf = null, shelfJars = 0, pendingJars = 0, bitsMesh = null, bitsRoot = null, glints = null, stovePatched = false;
export function build() {
  const add = (k, model) => {
    const s = ST[k], g = model(); g.position.set(s.x, 0, s.z); g.rotation.y = s.r; G.scene.add(g); g.updateMatrixWorld(true);
    objs[k] = g; G.colliders.push({ x: s.x, z: s.z, r: k === 'bench' ? 0.42 : 0.5 });
    if (k === 'bench') G.colliders.push({ x: s.x + Math.cos(s.r) * 0.45, z: s.z - Math.sin(s.r) * 0.45, r: 0.3 }, { x: s.x - Math.cos(s.r) * 0.45, z: s.z + Math.sin(s.r) * 0.45, r: 0.3 });
    const fx = Math.sin(s.r), fz = Math.cos(s.r), sd = s.side || 0, rx = -Math.cos(s.r), rz = Math.sin(s.r);
    const sp = { x: s.x + fx * s.stand + rx * sd, z: s.z + fz * s.stand + rz * sd, fx: s.x + fx * 0.15, fz: s.z + fz * 0.15 };
    const it = { id: 'cr_' + k, x: sp.x, z: sp.z, r: 1.15, spot: () => sp, label: () => LABEL[k](), ok: () => OK[k](), act: () => ACT[k]() };
    G.inter.push(it); g.userData.inter = it;
  };
  add('press', CM.cheesePress); add('bench', CM.workbench); add('smoke', CM.smokehouse);
  // фонарик и пара мелочей у мастерской
  const lamp = CM.lantern(); lamp.name = 'cr_lamp'; lamp.position.set(-8.45, 0, 3.95); lamp.rotation.y = Math.PI; G.scene.add(lamp); lampHalo = lamp.userData.halo; G.colliders.push({ x: -8.45, z: 3.95, r: 0.12 });
  // красивые мелочи у опушки: по одному инстанс-мешу на вид и деталь
  // своя группа, а не прямо в сцене: LOD травы и деревьев (lod.js) берёт только прямых детей сцены — он запомнил бы
  // кучки по снимку и потом показывал бы уже подобранные. Отсечение по видимости остаётся (рамку пересчитывает rebuildSpots)
  bitsRoot = new THREE.Group(); bitsRoot.name = 'cr_bitsroot'; G.scene.add(bitsRoot);
  bitsMesh = {};
  for (const k in BITS) {
    const proto = CM.bake(CM.BIT[k](3)), parts = [];
    proto.updateMatrixWorld(true);
    proto.traverse(o => { if (o.isMesh) { const im = new THREE.InstancedMesh(o.geometry, o.material, 40); im.count = 0; im.name = 'cr_bits_' + k; im.castShadow = false; im.receiveShadow = true; im.userData.local = o.matrixWorld.clone(); bitsRoot.add(im); parts.push(im); } });
    bitsMesh[k] = parts;
  }
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(235,245,255,1)'); gr.addColorStop(0.25, 'rgba(190,220,255,.55)'); gr.addColorStop(1, 'rgba(180,210,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(30 * 3), 3)); gg.setDrawRange(0, 0);
  glints = new THREE.Points(gg, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.7, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
  glints.name = 'cr_glints'; bitsRoot.add(glints);   // рамку для отсечения пересчитывает rebuildSpots
  // полка для банок в доме (западная стена, у окна)
  shelf = new THREE.Group(); shelf.name = 'cr_shelfroot'; shelf.position.set(ROOM.x - 3.88, 1.35, ROOM.z + 2.62); shelf.visible = false; G.scene.add(shelf);
  Y.build();
}
let lampHalo = null;

export function applyState() {
  refreshPress(); refreshSmoke(); ensureSpots(); refreshShelf(true);
  Y.applyState();
}

/* ---------------- сыроварня ---------------- */
const C = () => G.S.craft;
const ripe = () => C().press.filter(d => d < G.S.day).length;
const milk = () => G.S.prod.milk || 0;
function refreshPress() {
  const U = objs.press.userData, pr = C().press, day = G.S.day;
  U.wheels.forEach((w, i) => { const has = i < pr.length; w.visible = has; if (has) { const r = pr[i] < day; w.getObjectByName('raw').visible = !r; w.getObjectByName('ripe').visible = r; } });
}
const LABEL = {
  press() {
    const n = ripe(); if (n) return `Забрать сыр (${n})`;
    if (C().press.length >= 2) return 'Сыр зреет на полке — готов будет утром';
    return milk() >= 2 ? `Сварить сыр (2 молока${C().press.length ? ', ещё одна головка' : ''})` : 'Сыроварня: нужно 2 молока';
  },
  bench: () => 'Верстак: поделки из шишек, камешков и пёрышек',
  smoke() {
    const s = C().smoke; if (s) return s.d < G.S.day ? `Забрать копчёную рыбу (${s.n})` : 'Рыба коптится — готова будет утром';
    return smokable().total >= 2 && (G.S.prod.wood || 0) >= 1 ? 'Закоптить рыбу (2 рыбы и полено)' : 'Коптильня: нужны 2 рыбы попроще и полено';
  },
};
const OK = {
  press: () => ripe() > 0 || (C().press.length < 2 && milk() >= 2),
  bench: () => true,
  smoke: () => { const s = C().smoke; if (s) return s.d < G.S.day; return smokable().total >= 2 && (G.S.prod.wood || 0) >= 1; },
};
const ACT = {
  press() {
    const n = ripe();
    if (n) {
      const first = C().press.findIndex(d => d < G.S.day);
      CA.setJob({ kind: 'cheese_take', press: objs.press, slot: first });
      return G.actAnim('cheese_take', CHD('cheese_take'), () => claim('cheese', () => {   // [fix:coop]
        const k = ripe(); if (!k) return;
        G.S.prod.cheese = (G.S.prod.cheese || 0) + k; C().press = C().press.filter(d => d >= G.S.day);
        const p = objs.press.position; G.popAt(p.x, 1.4, p.z, `+${k} ${G.plural(k, 'головка', 'головки', 'головок')} сыра`);
        G.sfx('coins', 0.25); refreshPress(); G.updateBar(); G.save();
      }));
    }
    if (C().press.length >= 2 || milk() < 2) return;
    CA.setJob({ kind: 'cheese', press: objs.press, slot: C().press.length });
    G.actAnim('cheese', CHD('cheese'), () => {
      if (milk() < 2 || C().press.length >= 2) return;
      G.S.prod.milk -= 2; C().press.push(G.S.day); C().made.cheese++;
      refreshPress(); G.progress('cr_cheese'); G.updateBar(); G.save();
      if (C().made.cheese === 1) setTimeout(() => G.toast('Головка зреет на полке под прессом — утром сыр готов. В лавке он дороже молока'), 700);
    });
  },
  bench() { openBench(); },
  smoke() {
    const s = C().smoke;
    if (s) {
      if (s.d >= G.S.day) return;
      CA.setJob({ kind: 'smoke_take', house: objs.smoke, n: s.n });
      return G.actAnim('smoke_take', CHD('smoke_take'), () => claim('smoke', () => {   // [fix:coop]
        const sm = C().smoke; if (!sm) return;
        G.S.prod.smoked = (G.S.prod.smoked || 0) + sm.n; C().smoke = null;
        const p = objs.smoke.position; G.popAt(p.x, 1.6, p.z, `+${sm.n} копчёной рыбы`);
        refreshSmoke(); G.updateBar(); G.save();
      }));
    }
    if (smokable().total < 2 || (G.S.prod.wood || 0) < 1) return;
    CA.setJob({ kind: 'smoke', house: objs.smoke, n: 2 });
    G.actAnim('smoke', CHD('smoke'), () => {
      const f = smokable(); if (f.total < 2 || (G.S.prod.wood || 0) < 1) return;
      takeFish(2); G.S.prod.wood--; C().smoke = { n: 2, d: G.S.day }; C().made.smoke++;
      refreshSmoke(); G.progress('cr_smoke'); G.updateBar(); G.save();
      if (C().made.smoke === 1) setTimeout(() => G.toast('Рыба коптится до утра. Копчёную в лавке берут дороже'), 700);
    });
  },
};
// длительность сценария (если слой действий не сработает — запасной клип)
const CHD = k => (CH.ACTIONS[k] && CH.ACTIONS[k].D) || 3;

/* ---------------- коптильня ---------------- */
const baseSell = p => (p.sell0 !== undefined ? p.sell0 : p.sell);   // [fix:content] без ярмарочной надбавки (events.js boost меняет .sell, обычная цена — в .sell0)
function smokable() {
  const S = G.S, list = Object.keys(S.prod).filter(k => k.startsWith('fish_') && (S.prod[k] || 0) > 0 && G.PRODUCTS[k] && baseSell(G.PRODUCTS[k]) <= SMOKE_MAX_SELL)
    .sort((a, b) => baseSell(G.PRODUCTS[a]) - baseSell(G.PRODUCTS[b]));
  return { list, total: list.reduce((a, k) => a + S.prod[k], 0) };
}
function takeFish(n) { const S = G.S; for (const k of smokable().list) { const t = Math.min(n, S.prod[k]); S.prod[k] -= t; n -= t; if (!n) break; } }
function refreshSmoke() {
  const U = objs.smoke.userData, s = C().smoke;
  U.door.rotation.y = 0;
  U.fish.forEach(f => { f.visible = false; });   // дверца закрыта — рыбы не видно (меньше работы видеокарте)
  U.glow.color.setRGB(0, 0, 0);
  void s;
}
let smokeT = 0;
function updateSmoke(dt) {
  const s = C().smoke, H = objs.smoke; if (!s || s.d < G.S.day) return;
  const cam = G.camera.position; if (Math.abs(cam.x - H.position.x) + Math.abs(cam.z - H.position.z) > 60) return;
  smokeT -= dt;
  const U = H.userData; U.glow.color.setRGB(1, 0.42, 0.1).multiplyScalar(0.55 + Math.sin(performance.now() / 260) * 0.15);
  if (smokeT < 0) { smokeT = 0.32; const p = H.localToWorld(U.pipe.clone()); KIT.FX.puff(p, V(rand(-0.08, 0.08) + 0.08, 0.5, rand(-0.08, 0.08)), 0.3, '#c9c4ba', { life: 2.6, alpha: 0.42, grow: 3.6, drag: 0.22 }); }
}

/* ---------------- верстак: поделки ---------------- */
function have(k) { return k === 'flower' ? (G.S.prod.flower || 0) : (C().bits[k] || 0); }
function take(k, n) { if (k === 'flower') G.S.prod.flower -= n; else C().bits[k] -= n; }
const canMake = id => Object.entries(CRAFTS[id].need).every(([k, n]) => have(k) >= n);
function openBench() {
  G.sfx('click', 0.3);
  const b = C().bits;
  let h = `<p>Из красивых мелочей с опушки здесь собираются поделки — их потом ставят во дворе. Сейчас у тебя: шишек ${b.cone}, камешков ${b.pebble}, пёрышек ${b.feather}, полевых цветов ${G.S.prod.flower || 0}.</p>`;
  for (const id in CRAFTS) {
    const r = CRAFTS[id], ok = canMake(id), Y0 = Y.YARD[id];
    const ings = Object.entries(r.need).map(([k, n]) => `<span class="ing${have(k) >= n ? '' : ' no'}">${ING_NAME[k]} ${Math.min(have(k), 99)}/${n}</span>`).join('');
    const own = (C().inv[id] || 0) + C().yard.filter(x => x.id === id).length;
    h += `<div class="row"><div class="n"><b>${Y0.name}${own ? ` <small class="have">есть ${own}</small>` : ''}</b><div class="ings">${ings}</div><small>${r.hint}</small></div><button class="btn${ok ? ' honey' : ''}" ${ok ? '' : 'disabled'} data-craft="${id}">Сделать</button></div>`;
  }
  h += '<p style="margin-top:10px">Шишки, камешки и пёрышки каждое утро появляются у опушки — там, где поблёскивает. Полевые цветы — там же, среди даров леса.</p>';
  document.getElementById('homeT').textContent = 'Верстак'; document.getElementById('homeB').innerHTML = h; document.getElementById('home').classList.add('show');
  document.getElementById('homeB').querySelectorAll('[data-craft]').forEach(btn => btn.onclick = () => { document.getElementById('home').classList.remove('show'); makeCraft(btn.dataset.craft); });
}
function makeCraft(id) {
  if (!canMake(id)) return;
  const r = CRAFTS[id], B = objs.bench, at = B.localToWorld(B.userData.work.clone());
  const core = r.core(1 + (Math.random() * 999 | 0));
  CA.setJob({ kind: 'craft', core, at, lay: r.lay, sound: r.sound, dust: r.dust });
  G.actAnim('craft', CHD('craft'), () => {
    if (!canMake(id)) return;
    for (const [k, n] of Object.entries(r.need)) take(k, n);
    C().inv[id] = (C().inv[id] || 0) + 1; C().made.craft++;
    G.progress('cr_craft'); G.updateBar(); G.save();
    setTimeout(() => G.toast(`Готово: ${Y.YARD[id].name.toLowerCase()}. Поставить во дворе — кнопка «Украшения» внизу`), 900);
  });
}

/* ---------------- варенье: в печи дома ---------------- */
function patchStove() {
  if (stovePatched) return;
  const it = G.inter.find(i => i.id === 'in_stove'); if (!it) return;
  stovePatched = true; const orig = it.act;
  it.act = () => { orig(); addJamRows(); };
}
const fruit = k => G.S.prod[k] || 0;
const canJam = id => Object.entries(JAMS[id].need).every(([k, n]) => fruit(k) >= n);
function addJamRows() {
  const body = document.getElementById('homeB'); if (!body || !document.getElementById('home').classList.contains('show')) return;
  let h = '<p style="margin-top:16px"><b style="color:var(--ink)">Варенье в медном тазу.</b> Банки встают на полку у окна, в лавке их берут дороже ягод и фруктов.</p>';
  for (const id in JAMS) {
    const j = JAMS[id], ok = canJam(id), pid = 'jam_' + id, n = G.S.prod[pid] || 0;
    const ings = Object.entries(j.need).map(([k, m]) => `<span class="ing${fruit(k) >= m ? '' : ' no'}">${j.ing} ${Math.min(fruit(k), 99)}/${m}</span>`).join('');
    h += `<div class="row"><div class="n"><b>${j.name}${n ? ` <small class="have">есть ${n}</small>` : ''}</b><div class="ings">${ings}</div><small>в лавке по ${G.coinsW(NEW_PRODUCTS[pid].sell)}</small></div><button class="btn${ok ? ' honey' : ''}" ${ok ? '' : 'disabled'} data-jam="${id}">Варить</button></div>`;
  }
  body.insertAdjacentHTML('beforeend', h);
  body.querySelectorAll('[data-jam]').forEach(b => b.onclick = () => { document.getElementById('home').classList.remove('show'); makeJam(b.dataset.jam); });
}
function makeJam(id) {
  if (!canJam(id)) return;
  const slot = Math.min(9, shelfJars + pendingJars);
  shelf.updateMatrixWorld(true);
  const sp = shelfSlots[slot] ? shelf.localToWorld(shelfSlots[slot].clone()).add(V(0, 0.06, 0)) : null;
  CA.setJob({ kind: 'jam', jam: id, shelf: sp, onShelf: () => { pendingJars = Math.max(0, pendingJars - 1); refreshShelf(); } });
  G.actAnim('jam', CHD('jam'), () => {
    if (!canJam(id)) return;
    for (const [k, n] of Object.entries(JAMS[id].need)) G.S.prod[k] -= n;
    const pid = 'jam_' + id; G.S.prod[pid] = (G.S.prod[pid] || 0) + 1; C().made.jam++; pendingJars++;
    G.progress('cr_jam'); G.updateBar(); G.save(); refreshShelf();
    G.toast(`${JAMS[id].name}: банка — на полку у окна. Продать можно в лавке`);
  });
}
// полка: банки по числу варенья в запасе (до 10), всё одним мешем
let shelfSlots = [], shelfKey = '';
function refreshShelf(force) {
  const S = G.S, list = [];
  for (const k of ['berry', 'apple', 'orange']) for (let i = 0; i < (S.prod['jam_' + k] || 0); i++) list.push(k);
  const n = Math.max(0, Math.min(10, list.length - pendingJars)), key = list.slice(0, n).join(',');
  if (key === shelfKey && !force) return; shelfKey = key; shelfJars = n;
  shelf.clear();
  const g = CM.jamShelf(); shelfSlots = g.userData.slots;
  // jamShelf уже запечён — банки кладём рядом и запекаем всё вместе
  const all = new THREE.Group(); all.add(g);
  for (let i = 0; i < n; i++) { const j = CM.jar(CM.JAM_COL[list[i]], CM.JAM_CAP[list[i]]); j.position.copy(shelfSlots[i]); j.rotation.y = i * 1.7; j.scale.setScalar(1.15); all.add(j); }
  CM.bake(all); shelf.add(all);
}
let shelfT = 0;
function updateShelf(dt) {
  const IN = G.IN; const vis = !!(IN && IN.inside && IN.ready);
  if (vis && (shelfT -= dt) < 0) { shelfT = 0.5; refreshShelf(); }   // продали варенье в лавке — банок на полке меньше
  // западная стена срезана (камера за ней) — полку тоже прячем
  shelf.visible = vis && G.camera.position.x - ROOM.x > -4.05;
}

/* ---------------- красивые мелочи у опушки ---------------- */
function pickKind() { const w = Object.entries(BITS); let s = Math.random() * w.reduce((a, b) => a + b[1].w, 0); for (const [k, d] of w) { s -= d.w; if (s <= 0) return k; } return 'cone'; }
function spawnSpots() {
  const S = G.S, list = [], forage = Array.isArray(S.forage) ? S.forage : [], n = 6 + (Math.random() * 3 | 0);
  for (let i = 0; i < n; i++) {
    for (let t = 0; t < 60; t++) {
      const a = Math.random() * Math.PI * 2, r = rand(17.5, 28), x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (G.inAvoid(x, z) || blocked(x, z, 1)) continue;
      if (G.colliders.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 0.6)) continue;
      if (list.some(f => Math.hypot(f.x - x, f.z - z) < 3) || forage.some(f => Math.hypot(f.x - x, f.z - z) < 2.2)) continue;
      const k = pickKind(), d = BITS[k];
      list.push({ k, x: +x.toFixed(2), z: +z.toFixed(2), n: d.n[0] + (Math.random() * (d.n[1] - d.n[0] + 1) | 0), s: 1 + (Math.random() * 999 | 0), taken: false });
      break;
    }
  }
  C().spots = list; C().spotsDay = S.day;
}
function ensureSpots() { if (C().spotsDay !== G.S.day && !isGuest()) spawnSpots(); rebuildSpots(); }   // [fix:coop] у гостя — кучки хозяина
const spotInter = [];
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
// мелочи кучкой вокруг точки: детерминированно по зерну
const BIT_SCALE = { cone: 1.6, pebble: 2.0, feather: 1.5 };   // крупнее настоящих — чтобы их было видно в траве
function spotItems(f) { const out = [], k = BIT_SCALE[f.k] || 1.5; for (let i = 0; i < f.n; i++) { const a = f.s * 1.7 + i * 2.4, r = i ? 0.13 + (i % 2) * 0.06 : 0; out.push({ x: f.x + Math.cos(a) * r, z: f.z + Math.sin(a) * r, ry: f.s + i * 1.3, s: (1 - i * 0.08) * k }); } return out; }
function rebuildSpots() {
  for (const it of spotInter) { const i = G.inter.indexOf(it); if (i >= 0) G.inter.splice(i, 1); }
  spotInter.length = 0;
  const cnt = { cone: 0, pebble: 0, feather: 0 }, gp = glints.geometry.attributes.position.array; let gn = 0;
  C().spots.forEach((f, idx) => {
    if (f.taken || !BITS[f.k]) return;
    for (const p of spotItems(f)) {
      for (const im of bitsMesh[f.k]) {
        _m.compose(_p.set(p.x, G.groundY(p.x, p.z), p.z), _q.setFromEuler(_e.set(0, p.ry, 0)), _s.setScalar(p.s)).multiply(im.userData.local);
        if (cnt[f.k] < 40) im.setMatrixAt(cnt[f.k], _m);
      }
      cnt[f.k]++;
    }
    if (gn < 30) { gp[gn * 3] = f.x; gp[gn * 3 + 1] = G.groundY(f.x, f.z) + 0.45; gp[gn * 3 + 2] = f.z; gn++; }
    const d = BITS[f.k];
    const it = { id: 'crb' + idx, x: f.x, z: f.z, r: 0.85, face: { x: f.x, z: f.z }, stand: 0.42, label: () => d.label, ok: () => true, act: () => gather(idx) };
    G.inter.push(it); spotInter.push(it);
  });
  for (const k in bitsMesh) for (const im of bitsMesh[k]) { im.count = Math.min(40, cnt[k]); im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); }
  glints.geometry.setDrawRange(0, gn); glints.geometry.attributes.position.needsUpdate = true; glints.geometry.computeBoundingSphere();
}
function gather(idx) {
  const f = C().spots[idx]; if (!f || f.taken) return;
  const d = BITS[f.k];
  // make() зовёт сценарий подбора (craftacts.js), когда герой уже подошёл и присел
  CA.setJob({ kind: 'gather', make: () => {
    if (f.taken) return null;
    // горсть в руку: те же мелочи, что лежали; на земле их прячем
    const g = new THREE.Group(); g.position.set(f.x, G.groundY(f.x, f.z) + 0.01, f.z);
    spotItems(f).forEach((p, i) => { const m = CM.BIT[f.k](f.s + i); m.position.set(p.x - f.x, 0, p.z - f.z); m.rotation.y = p.ry; m.scale.setScalar(p.s); g.add(m); });
    KIT.world.add(g); hideSpot(idx);
    return g;
  } });
  const D = G.actAnim('gather', CHD('gather'), () => claim('spot' + idx, () => {   // [fix:coop] кучку подбирает кто-то один
    if (f.taken) return;
    f.taken = true; C().bits[f.k] = (C().bits[f.k] || 0) + f.n;
    G.popAt(f.x, 1.2, f.z, `+${G.ru ? G.ru(f.n, d.f) : f.n + ' ' + G.plural(f.n, d.f[0], d.f[1], d.f[2])}`);
    G.progress('cr_bits', 1); rebuildSpots(); G.updateBar();
    if (!C().gathered) { C().gathered = true; setTimeout(() => G.toast('Из шишек, камешков и пёрышек на верстаке во дворе собираются поделки'), 900); }
  }, () => rebuildSpots()));   // не досталось — кучка снова видна, пока не придёт, что её взяли
  if (!D) CA.setJob(null);   // герой занят — задание не должно ждать следующего раза
}
function hideSpot(idx) { const f = C().spots[idx]; const was = f.taken; f.taken = true; rebuildSpots(); f.taken = was; }

/* ---------------- каждый кадр ---------------- */
let hintT = 0;
export function update(dt, gdt) {
  void gdt;
  patchStove();
  updateSmoke(dt); updateShelf(dt);
  if (bitsRoot) bitsRoot.visible = !(G.IN && G.IN.inside);   // в доме мелочей у опушки не видно — не рисуем
  // мелочи поблёскивают
  if (glints) { const t = G.windU.value; glints.material.opacity = 0.4 + Math.sin(t * 2.6 + 1) * 0.25; glints.material.size = 0.6 + Math.sin(t * 3.7) * 0.12; }
  const night = 1 - G.dayF; if (lampHalo) for (const h of lampHalo) { h.material.opacity = night * 0.6; h.visible = night > 0.04; }
  Y.update(dt); PH.update(dt);
  if (yardCheck && !Y.active()) { yardCheck = false; if (Y.stale()) Y.applyState(); }   // [fix:coop] двор изменил другой игрок (не посреди своей расстановки)
  // первая встреча с мастерской — подсказка
  if (!C().seen && G.P && (hintT -= dt) < 0) {
    hintT = 0.5; const p = G.P.g.position;
    if (Math.abs(p.x - SHOP_AREA.x) < SHOP_AREA.hw + 2 && Math.abs(p.z - SHOP_AREA.z) < SHOP_AREA.hd + 2.5) { C().seen = true; G.toast('Мастерская: сыроварня, верстак и коптильня. Подойди к любой и нажми ' + (G.isTouch ? 'кнопку' : 'E')); }
  }
}
// камера фото-режима (game.js: если вернула true — своя камера не нужна)
export const camera = dt => PH.camera(dt);
// фото-режим: игровое время стоит (game.js: gdt = 0) и вещи у камеры не растворяются
export const frozen = () => PH.active();
// фото-режим: точка перед камерой — центр карты теней и густоты травы/деревьев (null — как обычно, от героя)
export const focus = () => PH.focus();
export const viewHour = () => PH.viewHour();   // [fix:content] фото-режим: час только для света и неба (game.js updateLight)

/* ---------------- [fix:coop] игра вместе ---------------- */
// S.craft изменил другой игрок (пришло по сети): сыр, коптильня, полка варенья, мелочи у опушки; двор — в update, не посреди расстановки.
// dayCh — у гостя утро (его newDay не зовётся: кучки разложил хозяин)
let spotsKey = '', yardCheck = false;
export function syncRemote(dayCh) {
  if (!objs.press || !G.S.craft) return;
  refreshPress(); refreshSmoke(); refreshShelf();
  const c = C(), k = c.spotsDay + '|' + c.spots.map(f => (f.taken ? '-' : '') + f.k + f.x + ',' + f.z).join(';');
  if (k !== spotsKey || dayCh) { spotsKey = k; rebuildSpots(); }
  yardCheck = true;
}
// пришедшее по сети (coop.js, known): мелочи, поделки и украшения — только известные; сколько — в пределах игры
export function validRemote(p, v) {
  const n = p.length, a = p[1], f = p[n - 1], rec = x => !!x && typeof x === 'object' && !Array.isArray(x), has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const max = { spots: 30, yard: 60, press: 2 }[a];
  if (n === 1) return rec(v);
  if (n === 2 && max) return Array.isArray(v) && v.length <= max;
  if (n === 3 && a === 'bits') return has(BITS, f);
  if (n === 3 && a === 'inv') return has(Y.YARD, f);
  if (n === 3 && (a === 'spots' || a === 'yard')) return p[2] < max && rec(v);
  if (n === 4 && a === 'spots') return f === 'k' ? has(BITS, v) : f === 'n' ? Number.isInteger(v) && v >= 0 && v <= 12 : true;
  if (n === 4 && a === 'yard') return f === 'id' ? has(Y.YARD, v) : (f === 'x' || f === 'z') ? typeof v === 'number' && Math.abs(v) < 60 : true;
  if (n === 3 && a === 'smoke' && f === 'n') return typeof v === 'number' && v >= 0 && v <= 50;
  return true;
}

/* ---------------- утро ---------------- */
export function newDay() {
  const S = G.S, c = C(), notes = [];
  if (c.press.some(d => d < S.day)) notes.push('Сыр на полке под прессом созрел.');
  if (c.smoke && c.smoke.d < S.day) notes.push('Рыба в коптильне готова.');
  spawnSpots(); rebuildSpots(); refreshPress(); refreshSmoke();
  if (S.day <= 4 || Math.random() < 0.25) notes.push('У опушки поблёскивают шишки, камешки и пёрышки.');
  return notes.length ? ' ' + notes.join(' ') : '';
}

/* ---------------- дела дня ---------------- */
// сколько этого можно набрать сегодня: запас + мелочи у опушки + дары леса + спелые плоды в саду
function todayHave(k) {
  const S = G.S, c = C();
  let n = BITS[k] ? (c.bits[k] || 0) : (S.prod[k] || 0);
  if (BITS[k] && c.spotsDay === S.day) for (const f of c.spots) if (!f.taken && f.k === k) n += f.n || 0;
  if ((k === 'berry' || k === 'flower') && S.forageDay === S.day && Array.isArray(S.forage)) for (const f of S.forage) if (!f.taken && f.k === k) n += f.n || 0;
  if (TREES[k] && Array.isArray(S.orchard)) for (const t of S.orchard) if (t && t.k === k && t.fr) n += TREES[k].n[0];   // дерево даёт не меньше n[0]
  return n;
}
const doable = need => Object.entries(need).every(([k, n]) => todayHave(k) >= n);
export function taskPool() {
  const S = G.S, c = S.craft; if (!c) return [];
  const pool = ['cr_bits'];
  if (S.animals.some(a => a.k === 'cow')) pool.push('cr_cheese');
  if (S.day >= 2 && Object.values(JAMS).some(j => doable(j.need))) pool.push('cr_jam');   // только если есть из чего
  if (smokable().total >= 2) pool.push('cr_smoke');
  if (Object.values(CRAFTS).some(r => doable(r.need))) pool.push('cr_craft');   // хватит на какую-нибудь поделку
  if (S.coins >= 30 || Y.invCount() > 0) pool.push('cr_decor');
  if (Math.random() < 0.35) pool.push('cr_photo');
  return pool;
}

/* ---------------- лавка и пояс ---------------- */
export function shopRows(tab, rows, row, reg) {
  if (tab === 'yard') Y.shopRows(rows, row, reg);
}
export function barChips() {
  const c = G.S.craft; if (!c) return '';
  let h = '';
  const b = c.bits, n = (b.cone || 0) + (b.pebble || 0) + (b.feather || 0);
  if (n) h += `<div class="chip static" title="шишки ${b.cone}, камешки ${b.pebble}, пёрышки ${b.feather}">Мелочи <small>${n}</small></div>`;
  const inv = Y.invCount(); if (inv) h += `<button class="chip" data-crinv title="Поставить во дворе">Украшения <small>${inv}</small></button>`;
  return h;
}

/* ---------------- интерфейс: вкладка «Двор», кнопка фото, стили ---------------- */
function injectUI() {
  const tabs = document.getElementById('shopTabs');
  if (tabs && !tabs.querySelector('[data-t=yard]')) { const b = document.createElement('button'); b.dataset.t = 'yard'; b.textContent = 'Двор'; tabs.appendChild(b); }
  const btns = document.getElementById('btns');
  if (btns && !document.getElementById('bPhoto')) {
    const b = document.createElement('button'); b.className = 'ib'; b.id = 'bPhoto'; b.title = 'Фото-режим (P)'; b.setAttribute('aria-label', 'Фото-режим');
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 8h3.2l1.6-2.2h6.4L16.8 8H20v11H4z"/><circle cx="12" cy="13.2" r="3.4"/></svg>';
    b.onclick = () => { G.sfx('click', 0.3); if (Y.active()) Y.stop(); PH.enter(); };
    btns.insertBefore(b, document.getElementById('bHelp'));
  }
  const pm = document.getElementById('pMenu'); if (pm) pm.addEventListener('click', () => Y.stop(), true);   // в главное меню — без призрака на экране
  const bar = document.getElementById('bar');
  if (bar) bar.addEventListener('click', e => { if (e.target.closest('[data-crinv]')) { G.sfx('click', 0.3); Y.openInventory(); } });
  const st = document.createElement('style'); st.textContent = `
#ui.cr-placing #bar,#ui.cr-placing #prompt,#ui.cr-placing #act,#ui.cr-placing #skillUI,#ui.cr-placing #bPhoto{display:none!important}
#ui.cr-photo{display:none!important}
.cr-panel{position:fixed;left:50%;transform:translateX(-50%);bottom:max(12px,env(safe-area-inset-bottom));z-index:4;padding:10px 14px;display:none;width:min(560px,calc(100vw - 24px));font-size:14px}
.cr-panel.show{display:block}
.cr-ph{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.cr-ph b{font-size:16px}
#crPlW{font-weight:700;font-size:13px}#crPlW.ok{color:var(--leaf)}#crPlW.no{color:#a0461b}
.cr-pt{color:var(--dim);font-size:13px;margin:3px 0 8px}
.cr-pb{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.cr-pb .btn{padding:8px 13px}
.cr-sl{display:flex;align-items:center;gap:10px;margin:2px 0 6px}
.cr-sl span{flex:none;min-width:96px;font-weight:700;color:var(--dim);font-size:13px}
.cr-sl input{flex:1;accent-color:var(--leaf);height:24px}
.cr-sl b{min-width:54px;font-size:13px;text-align:right;white-space:nowrap}
.cr-x{border:0;background:rgba(44,58,38,.08);border-radius:8px;width:28px;height:24px;font:inherit;font-weight:800;cursor:pointer;color:var(--ink)}
#crPhoto.min{width:auto;padding:6px 10px}
#crPhoto.min .cr-pt,#crPhoto.min .cr-sl,#crPhoto.min .cr-pb .btn:not([data-p=snap]):not([data-p=exit]){display:none}
#crPhoto.min .cr-pb{margin-top:6px}
.cr-note{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);background:var(--paper);padding:6px 12px;border-radius:12px;font-weight:700;white-space:nowrap;opacity:0;transition:opacity .4s;pointer-events:none;box-shadow:0 4px 16px rgba(20,30,10,.2)}
#crFlash{position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:5}
#crFlash.go{animation:crflash .45s ease-out}
@keyframes crflash{0%{opacity:.85}100%{opacity:0}}
#crJoy{position:fixed;width:120px;height:120px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.4);display:none;pointer-events:none;z-index:4}
#crJoy b{position:absolute;left:35px;top:35px;width:50px;height:50px;border-radius:50%;background:rgba(255,255,255,.75)}
@media (max-width:600px){.cr-sl span{min-width:0;font-size:12.5px}.cr-sl b{min-width:44px}.cr-pb .btn{padding:8px 10px}}
`;
  document.head.appendChild(st);
}

// для отладки из консоли: (await import('./crafts.js')).dbg()
export const dbg = () => ({ G, objs, Y, PH, CA, CM, spots: () => G.S.craft.spots, shelf: () => shelf });
