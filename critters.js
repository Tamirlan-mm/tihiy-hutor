/* =================================================================
   Птичий двор и пасека: куры, утки, пчёлы.
   game.js зовёт отсюда короткие крючки (как у content.js):
     init(ctx) — до загрузки; build() — после мира; migrate(S) / applyState() — при загрузке;
     update(dt, gdt) — каждый кадр (и в меню); newDay() — утром; taskPool(), shopRows(), barChips().
   Состояние — S.cr (сохраняется), товары — S.prod.egg / feather / honey.
   Модели и голоса — процедурные (critterkit.js, crittersfx.js), без файлов.
   ================================================================= */
import * as THREE from 'three';
import * as FX from './actionfx.js';
import { sfx, setLoop } from './audio.js';
import { RESERVED } from './world.js';
import { POND } from './pond.js';
import * as Hens from './hens.js';
import * as Ducks from './ducks.js';
import * as Bees from './bees.js';
import * as Acts from './critteracts.js';
import { synthAll } from './crittersfx.js';
import { V, clamp, rand, trs, ZERO, makeRipples } from './critterkit.js';
import { season, seasonIdx, wxNow, iceOn, iceIn } from './seasons.js';   // [fix:content] пчёлы зимой и в снегопад дома, мёд зимой не копится
import { isGuest, claim } from './coop.js';   // [fix:coop] игра вместе: случайное решает хозяин, взять можно один раз

let G = null, built = false, root = null, hensG = null, duckG = null;

/* ---------- товары, дела ---------- */
const NEW_PRODUCTS = {
  egg:     { name: 'Яйца', sell: 9 },
  feather: { name: 'Утиные перья', sell: 15 },
  honey:   { name: 'Мёд', sell: 48 },
};
const NEW_TASKS = {
  hens:    { t: () => 'Насыпать зерна курам', n: () => 1 },
  eggs:    { t: () => 'Собрать яйца в курятнике', n: () => 1 },
  ducks:   { t: () => 'Покормить уток на пруду', n: () => 1 },
  feather: { t: () => 'Поднять утиное перо у пруда', n: () => 1 },
  honey:   { t: () => 'Собрать мёд на пасеке', n: () => 1 },
};
const PRICE = { grain: 8, hen: 70, rooster: 120, duck: 90, hive: 240 };

/* ---------- сохранение ---------- */
const newHen = c => ({ c, laid: false, rolled: false, layAt: Math.round(rand(8 * 60, 11 * 60)) });
const DEF = () => ({
  hens: [newHen(0), newHen(1)], nest: 0, henFed: false, grain: 4,
  ducks: [{ c: 'drake' }, { c: 'hen' }], duckFed: false,
  feathers: [], fBudget: 1,
  hives: [],
  news: false,
});
export function migrate(S) {
  const d = DEF();
  if (!S.cr || typeof S.cr !== 'object') S.cr = d;
  const c = S.cr;
  for (const k in d) if (c[k] === undefined || c[k] === null) c[k] = d[k];
  if (!Array.isArray(c.hens)) c.hens = d.hens;
  c.hens = c.hens.filter(h => h && typeof h === 'object').slice(0, Hens.MAX);
  for (const h of c.hens) { h.r = h.r ? 1 : 0; if (!(h.c >= 0 && h.c < Hens.COLORS.length)) h.c = 0; if (typeof h.layAt !== 'number') h.layAt = 600; h.laid = !!h.laid; h.rolled = !!h.rolled; }
  if (!Array.isArray(c.ducks)) c.ducks = d.ducks;
  c.ducks = c.ducks.filter(x => x && Ducks.TYPES[x.c]).slice(0, Ducks.MAX);
  if (!Array.isArray(c.feathers)) c.feathers = [];
  c.feathers = c.feathers.filter(f => f && isFinite(f.x) && isFinite(f.z)).slice(0, 3);
  if (!Array.isArray(c.hives)) c.hives = [];
  const seen = new Set(); c.hives = c.hives.filter(h => h && h.slot >= 0 && h.slot < Bees.SLOTS.length && !seen.has(h.slot) && seen.add(h.slot));
  for (const h of c.hives) if (!(h.fill >= 0)) h.fill = 0;
  if (!(c.nest >= 0)) c.nest = 0; if (!(c.grain >= 0)) c.grain = 0;
  if (!S.prod) S.prod = { wood: 0 };
}

/* ---------- зерно и крошки: летят горстью, лежат на земле или плавают, их склёвывают ---------- */
const GN = 120;
const grains = (() => {
  const L = Array.from({ length: GN }, () => ({ st: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, w: false, t: 0, ry: 0 }));
  let im = null, k = 0, ground = 0, water = 0;
  const m = new THREE.Matrix4(), c = new THREE.Color(), out = { x: 0, z: 0 };
  return {
    build(scene) {
      im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.016, 0.01, 0.024), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), GN);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = false; im.name = 'critter_grains';
      for (let i = 0; i < GN; i++) { im.setMatrixAt(i, ZERO); im.setColorAt(i, c.set('#e3c35c')); }
      im.visible = false; scene.add(im);   // виден, только пока есть зёрна (update)
    },
    throwAt(from, cx, cz, n, spread, onWater, color) {
      for (let j = 0; j < n; j++) {
        let g = L[k]; k = (k + 1) % GN;
        let tx = cx + (Math.random() + Math.random() - 1) * spread, tz = cz + (Math.random() + Math.random() - 1) * spread;
        if (onWater) { const dx = tx - POND.x, dz = tz - POND.z, d = Math.hypot(dx, dz), lim = iceOn() ? iceIn(Math.atan2(dz, dx)) - 0.2 : 3.1; if (d > lim) { tx = POND.x + dx / d * lim; tz = POND.z + dz / d * lim; } }   // [fix:content] зимой — не на лёд, а в открытую воду
        const T = rand(0.42, 0.6), ty = onWater ? 0.11 : 0.012;
        Object.assign(g, { st: 1, w: onWater, t: 0, x: from.x + rand(-0.03, 0.03), y: from.y, z: from.z + rand(-0.03, 0.03), ry: rand(0, 6) });
        g.vx = (tx - g.x) / T; g.vz = (tz - g.z) / T; g.vy = (ty - g.y + 0.5 * 9.8 * T * T) / T;
        im.setColorAt((k + GN - 1) % GN, c.set(color || '#e3c35c').multiplyScalar(rand(0.85, 1.1)));
      }
      im.instanceColor.needsUpdate = true;
    },
    update(dt, show = true) {
      if (!im) return;
      let any = false; ground = 0; water = 0;
      for (let i = 0; i < GN; i++) {
        const g = L[i]; if (!g.st) continue;
        any = true; g.t += dt;
        if (g.st === 1) {
          g.vy -= 9.8 * dt; g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt; g.ry += dt * 9;
          const floor = g.w ? 0.11 : 0.012;
          if (g.y <= floor && g.vy < 0) { g.y = floor; g.st = 2; g.t = 0; if (g.w && Math.random() < 0.4) K.ripple(g.x, g.z, 0.18); }
        } else if (g.w) {   // плавает: медленно дрейфует, через минуту размокает
          g.x += Math.sin(g.t * 0.3 + i) * dt * 0.02; g.z += Math.cos(g.t * 0.27 + i) * dt * 0.02; g.y = 0.11 + Math.sin(g.t * 2 + i) * 0.004;
          if (g.t > 70) { g.st = 0; im.setMatrixAt(i, ZERO); continue; }
        }
        if (g.st === 2) { if (g.w) water++; else ground++; }
        trs(m, g.x, g.y, g.z, 0, g.ry, 0); im.setMatrixAt(i, m);
      }
      if (any) im.instanceMatrix.needsUpdate = true;
      im.visible = any && show;   // нет зерна или герой в доме — нет и вызова отрисовки
    },
    nearest(x, z, maxR, onWater) {
      let best = -1, bd = maxR * maxR;
      for (let i = 0; i < GN; i++) { const g = L[i]; if (g.st !== 2 || g.w !== onWater) continue; const d = (g.x - x) ** 2 + (g.z - z) ** 2; if (d < bd) { bd = d; best = i; } }
      return best;
    },
    pos(i) { out.x = L[i].x; out.z = L[i].z; return out; },
    alive: i => i >= 0 && L[i].st > 0,
    eat(i) { if (i < 0 || !L[i].st) return; L[i].st = 0; im.setMatrixAt(i, ZERO); im.instanceMatrix.needsUpdate = true; },
    clear() { for (let i = 0; i < GN; i++) { L[i].st = 0; if (im) im.setMatrixAt(i, ZERO); } if (im) im.instanceMatrix.needsUpdate = true; },
    get count() { return ground; }, get waterCount() { return water; },
  };
})();

/* ---------- общий набор для кур, уток, пчёл ---------- */
let ripples = null;
const lis = { x: 0, z: 0 };
const K = {
  grains,
  say(name, x, z, vol = 1) { if (G.mode !== 'play') return; if (Math.hypot(x - lis.x, z - lis.z) > 24) return; sfx(name, vol, { x, y: 0.4, z }); },
  dust(x, z) { FX.dust(V(x, 0.03, z), 2, '#bfa77a', 0.07); },
  ripple(x, z, s = 0.4) { if (ripples) ripples.add(x, z, s); },
  splash(x, z, down) { if (ripples) { ripples.add(x, z, 0.5, 1.6); ripples.add(x, z, 0.3, 1.1); } FX.splash(V(x, 0.12, z), down ? 5 : 8, '#cfe8f5'); K.say(down ? 'plop' : 'splash', x, z, down ? 0.35 : 0.25); },
  sparkle(p, color) { FX.sparkle(p, 3, color); },
  featherReady() { const c = G.S.cr; return c.fBudget > 0 && c.feathers.length < 3; },
  dropFeather(x, z, kind) {
    const c = G.S.cr; if (!(c.fBudget > 0) || c.feathers.length >= 3 || isGuest()) return;   // [fix:coop] перо роняет утка хозяина
    c.fBudget--; c.feathers.push({ x: +x.toFixed(2), z: +z.toFixed(2), r: +rand(0, 6.28).toFixed(2), k: kind === 'drake' && Math.random() < 0.5 ? 'blue' : kind });
    Ducks.refreshFeathers(); FX.sparkle(V(x, 0.15, z), 4, '#ffffff');
  },
  get ripples() { return ripples; },
};

/* ---------- запуск ---------- */
export function init(ctx) {
  G = ctx;
  Object.assign(G.PRODUCTS, NEW_PRODUCTS);
  Object.assign(G.TASKS, NEW_TASKS);
  // места под курятник и пасеку: деревья, камни и кусты сюда не ставятся, трава — не под постройками
  RESERVED.push({ x: Hens.COOP.x - 0.6, z: Hens.COOP.z + 0.4, r: 3.2 }, { x: Hens.AREA.x, z: Hens.AREA.z, r: 2.6 }, { x: Bees.APIARY.x, z: Bees.APIARY.z, hw: Bees.APIARY.hw, hd: Bees.APIARY.hd });
  G.avoid.push({ x: Hens.COOP.x, z: Hens.COOP.z, r: 1.7 }, { x: -13.1, z: 14.7, hw: 0.8, hd: 1.4 });
  Hens.init(G, K); Ducks.init(G, K); Bees.init(G, K); Acts.init(G, K);
  window.__critters = { get S() { return G.S.cr; }, K, Hens, Ducks, Bees, grains };   // отладка
}
export function build() {
  root = new THREE.Group(); root.name = 'critters'; root.userData.dyn = true; G.scene.add(root);   // dyn: тени каждый кадр (shadowcache.js)
  ripples = makeRipples(G.scene, 20);
  grains.build(G.scene);
  hensG = new THREE.Group(); duckG = new THREE.Group(); root.add(hensG, duckG);
  Hens.build(hensG); Ducks.build(duckG); Bees.build();
  buildInter();
  // дары леса не вырастают на пасеке и в курином выгуле (трава уже посажена — проплешин не будет)
  G.avoid.push({ x: Bees.APIARY.x, z: Bees.APIARY.z, hw: Bees.APIARY.hw + 0.6, hd: Bees.APIARY.hd + 0.6 }, { x: Hens.AREA.x, z: Hens.AREA.z, r: Hens.AREA.r + 0.6 });
  built = true;
  synthAll();
}
export function applyState() {
  if (!built || !G.S.cr) return;
  grains.clear();
  Hens.applyState(); Ducks.applyState(); Bees.applyState();
}

/* ---------- взаимодействия ---------- */
const S = () => G.S;
const haveFeed = () => S().cr.grain > 0 || (S().crops.wheat || 0) > 0;
const duckFood = () => S().cr.grain > 0 ? 'grain' : (S().crops.wheat || 0) > 0 ? 'wheat' : (S().dishes && S().dishes.bread > 0) ? 'bread' : null;
function useFeed(kind) {
  const s = S();
  if (kind === 'bread') { s.dishes.bread--; return 'хлебом'; }
  if (s.cr.grain > 0) { s.cr.grain--; return 'зерном'; }
  if ((s.crops.wheat || 0) > 0) { s.crops.wheat--; return 'пшеницей'; }
  return '';
}
function buildInter() {
  const inter = G.inter;
  // кормушка у курятника
  inter.push({ id: 'crFeed', crit: 'hens', x: Hens.FEEDER.x, z: Hens.FEEDER.z, r: 1.3,
    spot: () => ({ x: Hens.FEED_STAND.x, z: Hens.FEED_STAND.z, fx: Hens.FEEDER.x, fz: Hens.FEEDER.z }),
    aim: () => ({ x: Hens.FEEDER.x + (Hens.FEED_STAND.x - Hens.FEEDER.x) * 0.15, z: Hens.FEEDER.z + (Hens.FEED_STAND.z - Hens.FEEDER.z) * 0.15 }),
    food: () => 'grain',
    label: () => !S().cr.hens.length ? 'Курятник пуст — кур продают в лавке' : S().cr.henFed ? 'Куры накормлены — яйца к полудню' : haveFeed() ? 'Насыпать курам зерна' : 'Нужно зерно (лавка) или пшеница',
    ok: () => S().cr.hens.length > 0 && !S().cr.henFed && haveFeed(),
    act: () => G.actAnim('grain', 2.6, () => {
      const how = useFeed(); S().cr.henFed = true; Hens.fed(); Hens.onScatter();
      G.progress('hens'); G.updateBar(); G.toast(`Куры накормлены ${how}. Покормленные несутся каждый день`);
    }) });
  // гнездо
  inter.push({ id: 'crNest', crit: 'nest', x: Hens.NEST.x, z: Hens.NEST.z, r: 1.0,
    spot: () => ({ x: Hens.NEST_STAND.x, z: Hens.NEST_STAND.z, fx: Hens.NEST.x, fz: Hens.NEST.z }),
    label: () => { const c = S().cr; if (c.nest > 0) return `Собрать яйца (${c.nest})`; if (!c.hens.length) return 'Гнездо пустое'; return c.hens.every(h => h.laid) ? 'Гнездо пустое — завтра будут' : 'Гнездо пустое — куры несутся днём'; },
    ok: () => S().cr.nest > 0,
    act: () => G.actAnim('eggs', 3, () => claim('nest', () => {   // [fix:coop] яйца собирает кто-то один
      const c = S().cr, n = c.nest; if (!(n > 0)) return;
      S().prod.egg = (S().prod.egg || 0) + n; c.nest = 0; Hens.refreshNest();
      G.popAt(Hens.NEST.x, 1.5, Hens.NEST.z, `+${G.plural ? `${n} ${G.plural(n, 'яйцо', 'яйца', 'яиц')}` : n}`);
      G.progress('eggs'); G.updateBar();
    })) });
  // утки: кормить с северного берега
  const shore = { x: (Ducks.FEED_STAND.x + Ducks.FEED_WATER.x) / 2, z: (Ducks.FEED_STAND.z + Ducks.FEED_WATER.z) / 2 };
  inter.push({ id: 'crDuck', crit: 'ducks', x: shore.x, z: shore.z, r: 1.4,
    spot: () => { const w = Ducks.feedWater(); return { x: Ducks.FEED_STAND.x, z: Ducks.FEED_STAND.z, fx: w.x, fz: w.z }; },
    aim: () => Ducks.feedWater(), food: () => duckFood(),   // [fix:content] зимой корм — за кромку льда, в открытую воду
    label: () => !S().cr.ducks.length ? 'Уток пока нет — в лавке' : S().cr.duckFed ? 'Утки сыты' : duckFood() ? `Покормить уток${duckFood() === 'bread' ? ' хлебом' : ''}` : 'Нужно зерно, пшеница или хлеб',
    ok: () => S().cr.ducks.length > 0 && !S().cr.duckFed && !!duckFood(),
    act: () => { const kind = duckFood(); G.actAnim('grain', 2.6, () => {
      const how = useFeed(kind); S().cr.duckFed = true; if (S().cr.fBudget < 1) S().cr.fBudget = 1;
      Ducks.onScatter(); G.progress('ducks'); G.updateBar(); G.toast(`Утки накормлены ${how}. Сытая утка, бывает, роняет перо на берегу`);
    }); } });
  // перья на берегу
  for (let i = 0; i < 3; i++) {
    inter.push({ id: 'crFea' + i, crit: 'feather', fi: i,
      get x() { const f = S().cr && S().cr.feathers[i]; return f ? f.x : 1e5; }, get z() { const f = S().cr && S().cr.feathers[i]; return f ? f.z : 1e5; },
      r: 0.9, stand: 0.45, get face() { const f = S().cr.feathers[i]; return f ? { x: f.x, z: f.z } : null; },
      label: () => 'Поднять утиное перо', ok: () => !!S().cr.feathers[i],
      act: () => G.actAnim('feather', 2, () => {
        const f0 = S().cr.feathers[i]; if (!f0) return;
        const fx = f0.x, fz = f0.z;
        claim(`fea${fx}:${fz}`, () => {   // [fix:coop] перо поднимает кто-то один; место в списке могло сдвинуться — ищем по месту на берегу
          const L = S().cr.feathers, j = L.findIndex(q => q && q.x === fx && q.z === fz); if (j < 0) return;
          const f = L.splice(j, 1)[0]; S().prod.feather = (S().prod.feather || 0) + 1; Ducks.refreshFeathers();
          G.popAt(f.x, 1.2, f.z, '+1 утиное перо'); G.progress('feather'); G.updateBar();
        });
      }) });
  }
  // ульи
  Bees.SLOTS.forEach((p, i) => {
    const rec = () => S().cr && S().cr.hives.find(h => h.slot === i);
    inter.push({ id: 'crHive' + i, crit: 'hive', slot: i, x: p.x, z: p.z, get r() { return rec() ? 1.15 : -99; },
      spot: (px, pz) => {
        const g = Bees.hiveObj(i).g, a = g.rotation.y, sx = Math.cos(a), sz = -Math.sin(a), side = Math.sign((px - p.x) * sx + (pz - p.z) * sz) || 1;
        return { x: p.x + sx * side * 0.72 + Math.sin(a) * 0.05, z: p.z + sz * side * 0.72 + Math.cos(a) * 0.05, fx: p.x, fz: p.z };
      },
      label: () => { const h = rec(); if (!h) return ''; if (h.fill >= 3) return 'Собрать мёд'; const d = Math.ceil(3 - h.fill); return `Улей: мёд через ${d} ${G.plural(d, 'день', 'дня', 'дней')}`; },
      ok: () => { const h = rec(); return !!h && h.fill >= 3; },
      act: () => G.actAnim('honey', 5, () => claim('hive' + i, () => {   // [fix:coop] мёд из улья берёт кто-то один
        const h = rec(); if (!h || h.fill < 3) return;
        const trees = (S().orchard || []).some(o => o && o.k && o.st >= 2), n = 2 + (trees ? 1 : 0);
        h.fill = 0; S().prod.honey = (S().prod.honey || 0) + n;
        G.popAt(p.x, 1.6, p.z, `+${n} ${G.plural(n, 'банка', 'банки', 'банок')} мёда`); G.progress('honey'); G.updateBar();
        if (trees) setTimeout(() => G.toast('Пчёлы летают и в сад — мёда больше'), 900);
      })) });
  });
}

/* ---------- кадр ---------- */
let loopT = 0, buzzOn = false, newsT = 2.5;
// видна ли область камере (по прошлому кадру): за кадром стая не рисуется и не считает позы
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
const inView = (x, z, r) => { _sph.center.set(x, 0.5, z); _sph.radius = r; return _fr.intersectsSphere(_sph); };
export function update(dt, gdt) {
  if (!built || !G.S.cr) return;
  const play = G.mode === 'play', P = play ? G.P : null;
  const inside = !!(P && P.g.position.x > 300);
  const f = P ? P.g.position : G.camera.position;
  lis.x = f.x; lis.z = f.z;
  root.visible = !inside;
  const cam = G.camera; _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm);
  const near = (x, z, r, vr) => !inside && Math.hypot(f.x - x, f.z - z) < r && inView(x, z, vr);
  const hour = play ? (G.S.min / 60) % 24 : 18.75;
  const sx = seasonIdx(); Bees.setWinter(sx === 3);   // [fix:content] зимой клумба и подсолнухи не цветут
  const active = hour >= 7 && hour < 19.6 && !(play && G.S.rain > 0) && sx !== 3 && !(play && wxNow() === 'snow');   // [fix:content] зимой и в снегопад пчёлы не летают
  const hv = near(Hens.AREA.x, Hens.AREA.z, 48, Hens.AREA.r + 2.5), dv = near(POND.x, POND.z, 48, 6.5);
  const hear = (x, z) => !inside && Math.hypot(f.x - x, f.z - z) < 26;   // голоса — по расстоянию, не по взгляду
  hensG.visible = hv; duckG.visible = dv;
  Hens.update(dt, gdt, P, hv, hear(Hens.AREA.x, Hens.AREA.z));
  Ducks.update(dt, P, dv, hear(POND.x, POND.z));
  const bv = near(Bees.APIARY.x, Bees.APIARY.z, 34, 6), bh = hear(Bees.APIARY.x, Bees.APIARY.z);
  Bees.update(dt, bv, active);
  grains.update(dt, !inside); ripples.update(dt, !inside);
  Ducks.featherSway(G.windU ? G.windU.value : 0);
  // жужжание у пасеки
  if ((loopT -= dt) <= 0) {
    loopT = 0.5;
    const on = play && bh && active && G.S.cr.hives.length > 0;
    if (on) { setLoop('crBees', 'syn_bees', { x: Bees.APIARY.x, z: Bees.APIARY.z, vol: Math.min(1, 0.45 + G.S.cr.hives.length * 0.25), ref: 2.2, roll: 1.5 }); buzzOn = true; }
    else if (buzzOn) { setLoop('crBees', null); buzzOn = false; }
  }
  // один раз — рассказать о новых жителях (в новой игре об этом уже говорит «Как тут жить»)
  if (play && !G.S.cr.news && (newsT -= dt) <= 0 && !document.querySelector('.modal.show')) {
    G.S.cr.news = true;
    if (G.S.day > 1) G.info('На хуторе новые жители', `<p><b>Куры.</b> У загона теперь курятник, в нём две несушки. Насыпь им зерна в кормушку — днём каждая снесёт яйцо, а гнездо сбоку курятника. Зерно продаётся в лавке, подойдёт и пшеница. Дарим ${G.S.cr.grain} ${G.plural(G.S.cr.grain, 'горсть', 'горсти', 'горстей')} зерна.</p>
      <p><b>Утки.</b> На пруд прилетела пара крякв. Корми их с северного берега зерном или хлебом — сытые утки иногда роняют перья.</p>
      <p><b>Пчёлы.</b> Улей продаётся в лавке на вкладке «Хозяйство» и встаёт на пасеке за садом. Мёд — раз в три дня.</p>
      <p>Из яиц и мёда в печи выходят омлет, блины с мёдом, медовик и сбитень.</p>`);
  }
}

/* ---------- [fix:coop] игра вместе ---------- */
// S.cr изменил другой игрок (пришло по сети): досоздать кур и уток, показать ульи, гнездо, перья.
// dayCh — у гостя наступило утро (его newDay не зовётся — случайное решил хозяин): только вид
export function syncRemote(dayCh) {
  if (!built || !G.S.cr) return;
  const c = G.S.cr, H = Hens.list(), D = Ducks.list();
  if (H.length > c.hens.length) Hens.applyState(); else while (H.length < c.hens.length) Hens.add(c.hens[H.length], H.length);
  if (D.length > c.ducks.length) Ducks.applyState(); else while (D.length < c.ducks.length) Ducks.add(c.ducks[D.length], D.length);
  for (let i = 0; i < H.length; i++) H[i].rec = c.hens[i];
  for (let i = 0; i < D.length; i++) D[i].rec = c.ducks[i];
  Bees.applyState(); Hens.refreshNest(); Ducks.refreshFeathers();
  if (dayCh) { grains.clear(); Hens.newDay(true); }
}
// пришедшее по сети (coop.js, known): сколько и каких кур, уток, ульев, перьев — в пределах того, что умеет игра
export function validRemote(p, v) {
  const n = p.length, a = p[1], f = p[n - 1], int = (lo, hi) => Number.isInteger(v) && v >= lo && v < hi, rec = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const max = { hens: Hens.MAX, ducks: Ducks.MAX, hives: Bees.SLOTS.length, feathers: 3 }[a];
  if (n === 1) return rec(v);
  if (n === 2 && max) return Array.isArray(v) && v.length <= max;
  if (n === 3 && max) return p[2] < max && rec(v);
  if (n === 4 && a === 'hens' && f === 'c') return int(0, Hens.COLORS.length);
  if (n === 4 && a === 'ducks' && f === 'c') return Object.prototype.hasOwnProperty.call(Ducks.TYPES, v);
  if (n === 4 && a === 'hives' && f === 'slot') return int(0, Bees.SLOTS.length);
  if (n === 4 && a === 'feathers' && (f === 'x' || f === 'z')) return typeof v === 'number' && Math.abs(v) < 200;
  return true;
}

/* ---------- утро ---------- */
export function newDay() {
  if (!G.S.cr) return '';
  const c = G.S.cr, notes = [];
  // перо, которое утки так и не уронили, утром лежит у берега
  if (c.ducks.length && c.fBudget > 0 && c.feathers.length < 3) {
    const p = Ducks.beachSpot(), k = c.ducks[Math.random() * c.ducks.length | 0].c;
    c.feathers.push({ x: +p.x.toFixed(2), z: +p.z.toFixed(2), r: +rand(0, 6.28).toFixed(2), k });
    notes.push('У пруда лежит утиное перо.');
  }
  c.fBudget = c.duckFed ? 1 : (c.ducks.length && Math.random() < 0.25 ? 1 : 0);
  c.duckFed = false; c.henFed = false;
  let ready = 0;
  const sea = season(G.S), winter = sea && sea.s === 3;   // [fix:content] зимой пчёлы спят в ульях — мёд не копится
  if (!winter) for (const h of c.hives) { const was = h.fill >= 3; h.fill = Math.min(3, h.fill + 1); if (!was && h.fill >= 3) ready++; }
  else if (c.hives.length && sea.d === 0) notes.push('Пчёлы зимуют в ульях — нового мёда до весны не будет.');
  if (ready) notes.push('На пасеке созрел мёд.');
  if (c.nest > 0) notes.push(`В гнезде ${c.nest} ${G.plural(c.nest, 'яйцо', 'яйца', 'яиц')}.`);
  grains.clear();
  Hens.newDay(); Ducks.refreshFeathers();
  return notes.length ? ' ' + notes.join(' ') : '';
}

/* ---------- дела ---------- */
export function taskPool() {
  const c = G.S.cr; if (!c) return [];
  const pool = [];
  if (c.hens.length) pool.push('hens', 'eggs');
  if (c.ducks.length) pool.push('ducks');
  if (c.feathers.length) pool.push('feather');
  if (c.hives.some(h => h.fill >= 3)) pool.push('honey');
  return pool;
}

/* ---------- полоска снизу ---------- */
export function barChips() {
  const c = G.S.cr; if (!c) return '';
  return c.grain ? `<div class="chip static">Зерно <small>${c.grain}</small></div>` : '';
}

/* ---------- лавка: вкладка «Хозяйство» ---------- */
export function shopRows(tab, rows, row, reg) {
  if (tab !== 'farm' || !G.S.cr) return;
  const s = G.S, c = s.cr;
  rows.push({ html: '<p style="margin-top:14px">Птичий двор и пасека. Кур и уток корми зерном или пшеницей, уток — ещё и хлебом.</p>' });
  rows.push(row(`Зерно ×5 <small style="font-weight:600;color:#6c7560">есть ${c.grain}</small>`, 'корм для кур и уток, одна горсть на день', `${PRICE.grain}`, s.coins < PRICE.grain,
    reg(() => { s.coins -= PRICE.grain; c.grain += 5; G.sfx('grain', 0.6); })));
  if (c.hens.length < Hens.MAX) {
    const col = c.hens.length % Hens.COLORS.length;
    rows.push(row(`Курица <small style="font-weight:600;color:#6c7560">${Hens.COLOR_NAMES[col].toLowerCase()}</small>`, `несёт яйцо в день, если покормить · кур ${c.hens.filter(h => !h.r).length} · свободных мест ${Hens.MAX - c.hens.length}`, `${PRICE.hen}`, s.coins < PRICE.hen,
      reg(() => { s.coins -= PRICE.hen; const rec = newHen(col); rec.laid = true; c.hens.push(rec); Hens.add(rec); G.sfx('coins', 0.5); G.toast(`${Hens.COLOR_NAMES[col]} курица уже у курятника. Нестись начнёт с завтрашнего дня`); })));
  }
  if (!c.hens.some(h => h.r) && c.hens.length < Hens.MAX) rows.push(row('Петух', 'будит хутор на рассвете; с ним куры несутся с утра', `${PRICE.rooster}`, s.coins < PRICE.rooster,
    reg(() => { s.coins -= PRICE.rooster; const rec = newHen(1); rec.r = 1; rec.laid = true; c.hens.push(rec); Hens.add(rec); G.sfx('coins', 0.5); G.toast('Петух важно вышел к курятнику. Утром запоёт'); })));
  if (c.ducks.length < 6) rows.push(row('Белая утка', `живёт на пруду, роняет перья · уток ${c.ducks.length} из 6`, `${PRICE.duck}`, s.coins < PRICE.duck,
    reg(() => { s.coins -= PRICE.duck; const rec = { c: 'white' }; c.ducks.push(rec); Ducks.add(rec); G.sfx('coins', 0.5); G.toast('Белая утка идёт к пруду'); })));
  if (c.hives.length < Bees.SLOTS.length) {
    const slot = [0, 1, 2].find(i => !c.hives.some(h => h.slot === i));
    rows.push(row('Улей с пчёлами', `мёд раз в три дня · ульев ${c.hives.length} из ${Bees.SLOTS.length} · пасека за садом`, `${PRICE.hive}`, s.coins < PRICE.hive,
      reg(() => { s.coins -= PRICE.hive; c.hives.push({ slot, fill: 0 }); Bees.popHive(slot); G.sfx('coins', 0.5); G.toast('Улей стоит на пасеке за садом. Первый мёд — через три дня'); })));
  } else rows.push({ html: '<div class="row"><div class="n"><b>Пасека</b><small>все три улья уже стоят за садом</small></div></div>' });
}

// для отладки из консоли: (await import('./critters.js')).dbg()
export const dbg = () => ({ G, K, Hens, Ducks, Bees, grains });
