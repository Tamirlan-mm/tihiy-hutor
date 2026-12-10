import * as THREE from 'three';
import { mergeGeometries } from './lib/addons/utils/BufferGeometryUtils.js';
import { viewHour } from './photo.js';   // [fix:content] фото-режим: свет в окна по часу кадра

/* =================================================================
   Тихий хутор — дом изнутри.
   Комната стоит далеко от хутора (x = 500), поэтому внешний мир в кадр
   не попадает. Здесь: свет из окон по времени суток, камин, печь с
   рецептами, стол (ужин и письма), сундук с дневником, радио, кровать,
   покупной декор. Модели: assets/interior.glb (Quaternius, CC0).
   game.js даёт контекст G (см. initInterior там) и зовёт крючки:
   enter / frame / collide / newDay / wakeSpot / normalize / stat / ...
   ================================================================= */

export const ROOM = { x: 500, z: 0 };
const W = 8, D = 6.6, H = 2.9, TH = 0.2, hw = W / 2, hd = D / 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const mapMats = (m, f) => (Array.isArray(m) ? m.map(f) : f(m));
const CHAIR = { x: 0.15, z: -1.55, r: -2.3 };   // кресло у камина (покупное); r — куда смотрит сидящий

/* ---------------- рецепты ---------------- */
// ингредиенты: овощи — S.crops[id]; рыба — любая S.prod.fish_*; остальное — S.prod[id]
const ING = {
  carrot: 'морковь', wheat: 'пшеница', lettuce: 'салат', tomato: 'помидоры', corn: 'кукуруза', pumpkin: 'тыква', watermelon: 'арбуз',
  fish: 'рыба', apple: 'яблоки', orange: 'апельсины', mushroom: 'грибы', berry: 'ягоды', milk: 'молоко',
  egg: 'яйца', honey: 'мёд',   // critters.js
};
const ING_PRICE = { fish: 30, apple: 15, orange: 18, mushroom: 22, berry: 9, milk: 40, egg: 9, honey: 48 };   // если цены нет в PRODUCTS
export const RECIPES = {
  bread:    { name: 'Хлеб',           need: { wheat: 3 } },
  salad:    { name: 'Летний салат',   need: { lettuce: 1, tomato: 1, carrot: 1 } },
  stew:     { name: 'Овощное рагу',   need: { carrot: 2, tomato: 1, corn: 1 } },
  porridge: { name: 'Тыквенная каша', need: { pumpkin: 1, milk: 1, wheat: 1 } },
  ukha:     { name: 'Уха',            need: { fish: 2, carrot: 1 } },
  mushsoup: { name: 'Грибной суп',    need: { mushroom: 3, milk: 1 } },
  pie:      { name: 'Яблочный пирог', need: { apple: 3, wheat: 2, milk: 1 } },
  mors:     { name: 'Ягодный морс',   need: { berry: 4 } },
  // птичий двор и пасека (critters.js): яйца и мёд
  omelet:   { name: 'Омлет',          need: { egg: 3, milk: 1 } },
  bliny:    { name: 'Блины с мёдом',  need: { egg: 2, milk: 1, wheat: 2, honey: 1 } },
  medovik:  { name: 'Медовик',        need: { honey: 2, egg: 2, wheat: 2 } },
  sbiten:   { name: 'Сбитень',        need: { honey: 1, berry: 3 } },
};

/* ---------------- письма ---------------- */
const LETTERS = [
  { id: 'welcome', from: 'Бабушка Нина', title: 'Письмо от бабушки', gift: { seeds: { pumpkin: 2 } },
    text: g => `<p>${g('Внученька', 'Внучек')}, здравствуй! Слышала, ты обжил${g('а', '')} мой старый дом. Печь там добрая: положи в неё урожай — выйдет и хлеб, и рагу. Готовое в лавке берут дороже сырого, а после сытного ужина и шагается бодрее.</p><p>В сундуке лежит тетрадка, пусть будет дневником хутора. Посылаю пакетик тыквенных семян.</p><p>Обнимаю, твоя бабушка.</p>` },
  { id: 'stepan', from: 'Сосед Степан', title: 'Записка от соседа', gift: { coins: 30 },
    text: g => `<p>Здорово, сосед${g('ка', '')}! Видал, как у тебя грядки зазеленели. Старик Петрович, что жил тут до тебя, тоже всё с морковки начинал.</p><p>Держи пару монет — за то, что не даёшь дому пустовать.</p><p>Степан</p>` },
  { id: 'marya', from: 'Соседка Марья', title: 'Привет от Марьи', gift: { feed: 5 },
    text: () => `<p>Здравствуй! У меня сена в этом году — девать некуда, оставила тебе охапку у калитки. Корове передавай привет.</p><p>Если будешь печь хлеб — заходи на чай, хотя мне, конечно, далеко идти.</p><p>Марья</p>` },
  { id: 'ukha', from: 'Дед Михей', title: 'Как сварить уху', gift: { seeds: { corn: 2 } },
    text: () => `<p>Пишу тебе про уху, как обещал. Две рыбины и морковка — больше ничего не надо, остальное печь сама сделает. Рыбу лови с утра, пока тихо.</p><p>А семена кукурузы — это тебе на развод, у меня их мыши всё равно таскают.</p><p>Дед Михей</p>` },
  { id: 'pie', from: 'Бабушка Нина', title: 'Рецепт яблочного пирога', gift: { seeds: { watermelon: 1 } },
    text: g => `<p>${g('Внученька', 'Внучек')}, записывай: три яблока, две горсти пшеницы и кружка молока. В печь — и до румяной корочки. Пирог этот в лавке любят больше всего.</p><p>Кладу в конверт арбузное семечко, самое крупное.</p>` },
  { id: 'fair', from: 'Почтальон Федя', title: 'Новости из села', gift: { coins: 20 },
    text: () => `<p>Добрый день! В селе говорят, лавочник теперь охотно берёт домашнюю стряпню: суп, кашу, пироги. Платит щедро.</p><p>А это вам сдача с прошлой посылки, я её всё забывал отдать.</p><p>Федя, почтальон</p>` },
  { id: 'radio', from: 'Дед Михей', title: 'Про радио', gift: { wood: 3 },
    text: () => `<p>Радиоприёмник на тумбочке ещё мой. Покрути его вечером — по вечерам там играют хорошо, под костёр самое то.</p><p>Оставил тебе у крыльца пару поленьев.</p><p>Михей</p>` },
];

/* ---------------- декор (лавка, вкладка «Дом») ---------------- */
const DECOR = [
  { id: 'rug',    name: 'Круглый ковёр',     sub: 'перед камином',                 price: 60 },
  { id: 'plant',  name: 'Цветок в кадке',    sub: 'в угол у двери',                price: 45 },
  { id: 'vases',  name: 'Глиняные вазы',     sub: 'к камину',                      price: 40 },
  { id: 'runner', name: 'Дорожка',           sub: 'вдоль кровати',                 price: 50 },
  { id: 'apples', name: 'Бочка яблок',       sub: 'на кухню, пахнет летом',        price: 70 },
  { id: 'banner', name: 'Гобелен',           sub: 'над камином',                   price: 90 },
  { id: 'lamp',   name: 'Настенный фонарь',  sub: 'светит по вечерам',             price: 110 },
  { id: 'books',  name: 'Книжный шкаф',      sub: 'с книгами',                     price: 120 },
  { id: 'chair',  name: 'Кресло',            sub: 'у камина, можно посидеть',      price: 160 },
];

/* ---------------- процедурные текстуры ---------------- */
function canvasTex(draw, size = 512) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}
function grain(g, x, y, len, h, n, a) {
  for (let k = 0; k < n; k++) {
    g.strokeStyle = `rgba(55,32,14,${a * (0.5 + Math.random())})`; g.lineWidth = 0.8 + Math.random() * 1.4; g.beginPath();
    const yy = y + 3 + Math.random() * (h - 6); g.moveTo(x, yy);
    g.bezierCurveTo(x + len * 0.33, yy + rand(-3, 3), x + len * 0.66, yy + rand(-3, 3), x + len, yy + rand(-2, 2)); g.stroke();
  }
}
const floorTex = () => canvasTex((g, s) => {
  const n = 8, bh = s / n;
  for (let i = 0; i < n; i++) {
    const y = i * bh; let x = -rand(40, 200);
    while (x < s) {
      const len = rand(170, 300), l = rand(0.85, 1.12);
      g.fillStyle = `hsl(${rand(26, 32)},${rand(34, 42)}%,${(rand(44, 50) * l).toFixed(1)}%)`; g.fillRect(x, y, len, bh);
      grain(g, x, y, len, bh, 6, 0.12);
      g.fillStyle = 'rgba(28,16,6,.6)'; g.fillRect(x, y, 2, bh);
      x += len;
    }
    g.fillStyle = 'rgba(28,16,6,.65)'; g.fillRect(0, y, s, 2);
  }
});
const logTex = () => canvasTex((g, s) => {
  const n = 6, lh = s / n;
  for (let i = 0; i < n; i++) {
    const y = i * lh, gr = g.createLinearGradient(0, y, 0, y + lh), b = rand(0.92, 1.06);
    const c = (r, gg, bb) => `rgb(${r * b | 0},${gg * b | 0},${bb * b | 0})`;
    gr.addColorStop(0, c(92, 58, 30)); gr.addColorStop(0.18, c(158, 108, 62)); gr.addColorStop(0.5, c(184, 132, 80)); gr.addColorStop(0.82, c(150, 100, 56)); gr.addColorStop(1, c(78, 48, 24));
    g.fillStyle = gr; g.fillRect(0, y, s, lh);
    grain(g, 0, y + lh * 0.15, s, lh * 0.7, 9, 0.1);
    for (let k = 0; k < 2; k++) { const kx = Math.random() * s, ky = y + lh * rand(0.35, 0.65); g.fillStyle = 'rgba(70,40,18,.45)'; g.beginPath(); g.ellipse(kx, ky, rand(5, 9), rand(3, 5), 0, 0, 6.3); g.fill(); }
    g.fillStyle = 'rgba(40,24,10,.85)'; g.fillRect(0, y, s, 3);
  }
});
const doorTex = () => canvasTex((g, s) => {
  const n = 5, bw = s / n;
  for (let i = 0; i < n; i++) {
    const x = i * bw; g.fillStyle = `hsl(${rand(22, 28)},${rand(38, 46)}%,${rand(22, 27)}%)`; g.fillRect(x, 0, bw, s);
    g.save(); g.translate(x, 0); g.rotate(Math.PI / 2); grain(g, 0, -bw, s, bw, 7, 0.14); g.restore();
    g.fillStyle = 'rgba(15,8,3,.7)'; g.fillRect(x, 0, 3, s);
  }
});
// UV по координатам: стены, пол и куски проёмов стыкуются без швов
function worldUV(geo, tile) {
  const p = geo.attributes.position, nrm = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
    let u, v; if (ny > 0.5) { u = p.getX(i); v = p.getZ(i); } else if (nx > 0.5) { u = p.getZ(i); v = p.getY(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
}
function wallRects(len, holes) {
  const r = []; let a = -len / 2;
  for (const h of [...holes].sort((p, q) => p.c - q.c)) {
    const h0 = h.c - h.w / 2, h1 = h.c + h.w / 2;
    if (h0 > a) r.push([a, h0, 0, H]);
    if (h.y0 > 0) r.push([h0, h1, 0, h.y0]);
    if (h.y1 < H) r.push([h0, h1, h.y1, H]);
    a = h1;
  }
  if (a < len / 2) r.push([a, len / 2, 0, H]);
  return r;
}

export function initInterior(G) {
  const room = new THREE.Group(); room.position.set(ROOM.x, 0, ROOM.z); room.visible = false; G.scene.add(room);
  const decorG = new THREE.Group(); room.add(decorG);
  const cols = [], decorCols = [];          // {x,z,r} или {x,z,hx,hz} в координатах комнаты
  const walls = [], hideWith = [];          // hideWith: крупные вещи у стен, которые прячутся при срезе
  let ready = false, loading = null, inside = false, moving = false;
  let saved = { yaw: 0.6, pitch: 0.5, dist: 10.5 };
  let stoveHeat = 0, noteT = 0, flick = 0;
  const S = () => G.S;
  const g2 = (f, m) => (S().who === 'farmer2' ? m : f);
  const L = (x, z) => ({ x: ROOM.x + x, z: ROOM.z + z });
  const snd = (a, b, v) => (G.SND[a] ? G.sfx(a, v) : G.sfx(b, v));
  const BG = new THREE.Color('#140e09');
  const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const parts = {};   // ссылки на объекты, которые меняются по ходу игры

  // мелочи (ниже 35 см) теней не отбрасывают — меньше работы для телефонов
  function put(name, opt, parent = room) { const o = G.make(name, { ...opt, noAdd: true, shadow: opt.shadow ?? !(opt.h && opt.h < 0.35) }); parent.add(o); return o; }
  function box(w, h, d, x, y, z, mat, parent = room, shadow = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
  }

  /* ---------- нормализация сохранения (вложенные значения по умолчанию) ---------- */
  function normalize(d) {
    d.dishes = Object.assign({}, d.dishes);
    d.house = Object.assign({ fire: false, decor: [], mail: null, read: [] }, d.house);
    if (!Array.isArray(d.house.decor)) d.house.decor = [];
    if (!Array.isArray(d.house.read)) d.house.read = [];
    d.stats = Object.assign({ harvest: 0, plant: 0, water: 0, wood: 0, cooked: 0, eaten: 0, earned: 0 }, d.stats);
    if (!Array.isArray(d.diary)) d.diary = [];
    if (typeof d.buff !== 'number') d.buff = 0;
    d.inHouse = !!d.inHouse;
    return d;
  }

  /* ---------- ингредиенты и блюда ---------- */
  const fishKeys = () => Object.keys(S().prod).filter(k => k.startsWith('fish_'));
  function haveIng(k) {
    const s = S(); if (G.CROPS[k]) return s.crops[k] || 0;
    if (k === 'fish') return fishKeys().reduce((a, f) => a + (s.prod[f] || 0), 0);
    return s.prod[k] || 0;
  }
  function takeIng(k, n) {
    const s = S(); if (G.CROPS[k]) { s.crops[k] -= n; return; }
    if (k === 'fish') { for (const f of fishKeys().sort((a, b) => (s.prod[b] || 0) - (s.prod[a] || 0))) { const t = Math.min(n, s.prod[f] || 0); s.prod[f] -= t; n -= t; if (!n) break; } return; }
    s.prod[k] -= n;
  }
  function ingPrice(k) {
    if (G.CROPS[k]) return G.CROPS[k].sell;
    if (k === 'fish') { const p = Object.keys(G.PRODUCTS).filter(x => x.startsWith('fish_')).map(x => G.PRODUCTS[x].sell); return p.length ? Math.min(...p) : ING_PRICE.fish; }
    return G.PRODUCTS[k]?.sell ?? ING_PRICE[k] ?? 15;
  }
  const dishPrice = id => Math.round((Object.entries(RECIPES[id].need).reduce((a, [k, n]) => a + ingPrice(k) * n, 0) * 1.5 + 10) / 5) * 5;
  const canCook = id => Object.entries(RECIPES[id].need).every(([k, n]) => haveIng(k) >= n);
  const dishCount = () => Object.values(S().dishes).reduce((a, b) => a + b, 0);

  /* ---------------- постройка комнаты ---------------- */
  function build() {
    const fT = floorTex(), lT = logTex(), dT = doorTex();
    const floorMat = new THREE.MeshStandardMaterial({ map: fT, roughness: 0.9 });
    const logMat = new THREE.MeshStandardMaterial({ map: lT, roughness: 1 });
    const beamMat = new THREE.MeshStandardMaterial({ color: '#4a2f1b', roughness: 1 });
    // пол
    const fg = worldUV(new THREE.BoxGeometry(W + TH * 2, 0.1, D + TH * 2).translate(0, -0.05, 0), 1.6);
    const floor = new THREE.Mesh(fg, floorMat); floor.receiveShadow = true; room.add(floor);
    // потолок: невидимый, только отбрасывает тень (свет солнца входит лишь через окна)
    const ceil = new THREE.Mesh(new THREE.BoxGeometry(W + 1, 0.2, D + 1), SHADOW_ONLY); ceil.position.y = H + 0.1; ceil.castShadow = true; room.add(ceil);

    // стены с проёмами: окна и дверь
    const WIN = { n: [{ c: 0.55, w: 0.95, y0: 1.0, y1: 2.15 }], e: [{ c: -2.0, w: 0.95, y0: 1.25, y1: 2.35 }], w: [{ c: 1.55, w: 0.85, y0: 1.3, y1: 2.35 }], s: [{ c: 1.8, w: 1.15, y0: 0, y1: 2.15, door: true }] };
    const defs = [
      { k: 'n', axis: 'x', pos: -hd - TH / 2, len: W + TH * 2, test: (cx, cz) => cz < -hd },
      { k: 's', axis: 'x', pos: hd + TH / 2, len: W + TH * 2, test: (cx, cz) => cz > hd },
      { k: 'w', axis: 'z', pos: -hw - TH / 2, len: D, test: cx => cx < -hw },
      { k: 'e', axis: 'z', pos: hw + TH / 2, len: D, test: cx => cx > hw },
    ];
    for (const d of defs) {
      const holes = WIN[d.k], geos = [];
      for (const [a0, a1, y0, y1] of wallRects(d.len, holes)) {
        const l = a1 - a0, h = y1 - y0, c = (a0 + a1) / 2;
        geos.push(d.axis === 'x' ? new THREE.BoxGeometry(l, h, TH).translate(c, y0 + h / 2, d.pos) : new THREE.BoxGeometry(TH, h, l).translate(d.pos, y0 + h / 2, c));
      }
      const mesh = new THREE.Mesh(worldUV(mergeGeometries(geos), 1.8), logMat); mesh.castShadow = mesh.receiveShadow = true; mesh.userData.mat = logMat; room.add(mesh);
      // верхний брус
      // верх бруса чуть выше стены (и у поперечных — на волос ниже продольных): иначе грани совпадают и мерцают
      const beam = d.axis === 'x' ? box(d.len, 0.16, TH + 0.08, 0, H - 0.068, d.pos, beamMat) : box(TH + 0.08, 0.16, d.len, d.pos, H - 0.074, 0, beamMat);
      // низкая полоса, которая остаётся, когда стена срезана
      const lg = []; for (const [a0, a1] of wallRects(d.len, holes.filter(h => h.door)).filter(r => r[2] === 0)) { const l = a1 - a0, c = (a0 + a1) / 2; lg.push(d.axis === 'x' ? new THREE.BoxGeometry(l, 0.34, TH).translate(c, 0.17, d.pos) : new THREE.BoxGeometry(TH, 0.34, l).translate(d.pos, 0.17, c)); }
      const low = new THREE.Mesh(worldUV(mergeGeometries(lg), 1.8), logMat); low.visible = false; low.receiveShadow = true; room.add(low);
      const deco = new THREE.Group(); room.add(deco);
      walls.push({ ...d, mesh, beam, low, deco, cut: false });
      // окна
      for (const h of holes.filter(x => !x.door)) {
        const w = put('I_Window_4', { s: (h.w + 0.3) / T('I_Window_4').sx }, deco);
        const wp = d.axis === 'x' ? [h.c, d.pos] : [d.pos, h.c];
        w.position.set(wp[0], (h.y0 + h.y1) / 2 - (h.w + 0.3) / T('I_Window_4').sx * T('I_Window_4').sy / 2, wp[1]);
        w.rotation.y = d.k === 'n' ? 0 : d.k === 's' ? Math.PI : d.k === 'w' ? Math.PI / 2 : -Math.PI / 2;
        w.traverse(m => { if (m.isMesh) { m.castShadow = false; m.material = mapMats(m.material, mt => { if (mt.name !== 'Windows') return mt; const c = mt.clone(); c.side = THREE.DoubleSide; (parts.glass ||= []).push(c); return c; }); } });
        // подоконник
        const sill = d.axis === 'x' ? box(h.w + 0.2, 0.06, 0.22, h.c, h.y0 - 0.03, d.pos + (d.k === 'n' ? TH / 2 + 0.08 : -TH / 2 - 0.08), beamMat, deco)
          : box(0.22, 0.06, h.w + 0.2, d.pos + (d.k === 'w' ? TH / 2 + 0.08 : -TH / 2 - 0.08), h.y0 - 0.03, h.c, beamMat, deco);
        void sill;
      }
    }
    const wall = k => walls.find(w => w.k === k);

    // дверь (южная стена)
    {
      const dg = new THREE.Group(); dg.position.set(1.8, 0, hd + TH / 2); wall('s').deco.add(dg);
      const leaf = box(1.05, 2.1, 0.07, 0, 1.05, 0, new THREE.MeshStandardMaterial({ map: dT, roughness: 1 }), dg);
      void leaf;
      box(0.12, 2.25, TH + 0.12, -0.63, 1.12, 0, beamMat, dg); box(0.12, 2.25, TH + 0.12, 0.63, 1.12, 0, beamMat, dg); box(1.38, 0.14, TH + 0.12, 0, 2.2, 0, beamMat, dg);
      const iron = new THREE.MeshStandardMaterial({ color: '#2b2622', roughness: 0.6, metalness: 0.3 });
      box(0.7, 0.06, 0.02, -0.15, 0.45, -0.05, iron, dg); box(0.7, 0.06, 0.02, -0.15, 1.65, -0.05, iron, dg);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.012, 6, 14), iron); ring.position.set(0.38, 1.0, -0.07); dg.add(ring);
      // коврик у двери — виден всегда, даже когда стена срезана
      const mat = box(1.0, 0.02, 0.6, 1.8, 0.01, hd - 0.4, new THREE.MeshStandardMaterial({ color: '#8a5a32', roughness: 1 }), room, false);
      const mat2 = box(0.84, 0.021, 0.44, 1.8, 0.012, hd - 0.4, new THREE.MeshStandardMaterial({ color: '#b98a4f', roughness: 1 }), room, false);
      void mat; void mat2;
    }

    // ---- камин (северная стена) ----
    const FP = { x: -1.45, z: -hd + 0.42 };
    const fpG = new THREE.Group(); room.add(fpG); hideWith.push({ o: fpG, k: ['n'] });   // при срезанной северной стене прячем и камин
    put('I_Fireplace', { h: 1.75, x: FP.x, z: FP.z, r: 0 }, fpG);
    cols.push({ x: FP.x, z: FP.z, hx: 1.15, hz: 0.45 });
    const hearth = 0.282 * 1.75;   // высота пода топки у этой модели камина
    parts.fireLit = put('Bonfire_Lit', { h: 0.5, x: FP.x, z: FP.z + 0.02, y: hearth }, fpG); parts.fireLit.traverse(m => { if (m.isMesh) m.castShadow = false; });
    parts.fireOff = put('Bonfire', { h: 0.22, x: FP.x, z: FP.z + 0.02, y: hearth }, fpG);
    parts.fireLight = new THREE.PointLight(0xff8a3c, 0, 9, 1.5); parts.fireLight.position.set(FP.x, 0.95, FP.z + 0.75); room.add(parts.fireLight);
    // табурет перед камином: на нём сидят, когда греются (сиденье на высоте 0,45 — как у позы героя)
    { const sx = FP.x + 0.1, sz = FP.z + 1.35, st = new THREE.Group(); st.position.set(sx, 0, sz); room.add(st);
      const dark = new THREE.MeshStandardMaterial({ color: '#7a5030', roughness: 1 }), light = new THREE.MeshStandardMaterial({ color: '#c79a62', roughness: 1 });
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.2, 0.06, 14), light); seat.position.y = 0.42; seat.castShadow = seat.receiveShadow = true; st.add(seat);
      for (let i = 0; i < 3; i++) { const a2 = i / 3 * Math.PI * 2 + 0.5, leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.42, 6), dark); leg.position.set(Math.cos(a2) * 0.14, 0.2, Math.sin(a2) * 0.14); leg.rotation.set(Math.sin(a2) * 0.16, 0, -Math.cos(a2) * 0.16); leg.castShadow = true; st.add(leg); }
      cols.push({ x: sx, z: sz, r: 0.2 }); }
    parts.FP = FP;

    // ---- печь (западная стена), устье смотрит в комнату ----
    const ST = { x: -hw + 0.68, z: -1.05 };
    buildStove(ST);
    cols.push({ x: ST.x, z: ST.z, hx: 0.75, hz: 0.9 });
    parts.ST = ST;
    put('I_Bucket_Wooden_1', { h: 0.3, x: ST.x + 0.95, z: ST.z - 0.75, r: 0.4 });
    put('WoodLog', { s: 0.22, x: -hw + 0.4, z: -hd + 0.35, r: 0.1 }); put('WoodLog', { s: 0.22, x: -hw + 0.45, z: -hd + 0.6, r: -0.1 });
    put('WoodLog', { s: 0.22, x: -hw + 0.42, z: -hd + 0.47, y: 0.2, r: 0.05 });
    cols.push({ x: -hw + 0.45, z: -hd + 0.45, r: 0.35 });

    // ---- кухонный шкаф + посуда (западная стена) ----
    put('I_Cabinet', { h: 0.95, x: -hw + 0.2, z: 1.55, r: Math.PI / 2 });
    cols.push({ x: -hw + 0.2, z: 1.55, hx: 0.25, hz: 0.68 });
    put('I_Pot_1_Lid', { h: 0.2, x: -hw + 0.22, z: 1.15, y: 0.95, r: 0.3 });
    put('I_Jar_Large', { h: 0.2, x: -hw + 0.2, z: 1.65, y: 0.95 });
    put('I_Bottle1', { h: 0.26, x: -hw + 0.22, z: 1.9, y: 0.95 });
    put('I_Houseplant_5', { h: 0.34, x: -hw + 0.12, z: 1.55, y: 1.3 }, wall('w').deco);
    put('Pumpkin_Crop', { h: 0.32, x: -hw + 0.4, z: 2.45, r: 0.6 });
    cols.push({ x: -hw + 0.4, z: 2.45, r: 0.25 });

    // ---- обеденный стол ----
    const TB = { x: -0.45, z: 1.15 };
    put('I_Table_Large', { h: 0.78, x: TB.x, z: TB.z, r: 0 });
    cols.push({ x: TB.x, z: TB.z, hx: 1.3, hz: 0.48 });
    put('I_Chair_1', { h: 1.05, x: TB.x - 0.6, z: TB.z + 0.78, r: Math.PI });
    put('I_Chair_1', { h: 1.05, x: TB.x + 0.55, z: TB.z + 0.78, r: Math.PI });
    cols.push({ x: TB.x - 0.6, z: TB.z + 0.8, r: 0.26 }, { x: TB.x + 0.55, z: TB.z + 0.8, r: 0.26 });
    put('I_Bench', { h: 0.48, x: TB.x, z: TB.z - 0.72, r: 0 });
    cols.push({ x: TB.x, z: TB.z - 0.72, hx: 1.2, hz: 0.2 });
    const ty = 0.78;
    put('I_CandleStick_Triple', { h: 0.42, x: TB.x + 0.05, z: TB.z - 0.05, y: ty, r: 0.2 });
    put('I_Table_Plate', { s: 0.9, x: TB.x - 0.6, z: TB.z + 0.25, y: ty });
    parts.breadDecor = put('I_Bread', { h: 0.16, x: TB.x - 0.6, z: TB.z + 0.25, y: ty + 0.015, r: 0.7 });
    put('I_Table_Plate', { s: 0.9, x: TB.x + 0.55, z: TB.z + 0.25, y: ty });
    put('I_Mug', { h: 0.16, x: TB.x + 0.85, z: TB.z + 0.05, y: ty, r: -0.6 });
    parts.pot = put('I_CookingPot_Soup', { h: 0.22, x: TB.x - 0.05, z: TB.z + 0.28, y: ty });
    parts.letter = put('I_Scroll_1', { h: 0.08, x: TB.x + 0.6, z: TB.z - 0.15, y: ty, r: 0.5 });
    parts.candle = new THREE.PointLight(0xffb060, 0, 7, 1.4); parts.candle.position.set(TB.x + 0.05, ty + 0.75, TB.z - 0.05); room.add(parts.candle);
    parts.flames = new THREE.Group(); room.add(parts.flames);
    parts.lampGlow = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 })); parts.lampGlow.visible = false; room.add(parts.lampGlow);
    const flameM = new THREE.MeshBasicMaterial({ color: 0xffc46a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    [[-0.17, 0.39], [0.0, 0.46], [0.17, 0.39]].forEach(([dx, dy]) => { const f = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.06, 8), flameM); f.position.set(TB.x + 0.05 + dx * Math.cos(0.2), ty + dy + 0.02, TB.z - 0.05 - dx * Math.sin(0.2)); parts.flames.add(f); });
    parts.TB = TB;

    // ---- кровать и сундук (северо-восток), тумбочка с радио (восток) ----
    const BD = { x: hw - 1.2, z: -hd + 0.95 };
    put('I_Bed_Twin1', { h: 0.78, x: BD.x, z: BD.z, r: -Math.PI / 2 });
    cols.push({ x: BD.x, z: BD.z, hx: 1.15, hz: 0.88 });
    put('I_Chest_Wood', { h: 0.62, x: BD.x - 1.75, z: -hd + 0.45, r: 0 });
    cols.push({ x: BD.x - 1.75, z: -hd + 0.45, hx: 0.55, hz: 0.35 });
    parts.BD = BD;
    const RD = { x: hw - 0.3, z: 0.25 };
    put('I_Nightstand_Shelf', { h: 0.9, x: RD.x, z: RD.z, r: -Math.PI / 2 });
    cols.push({ x: RD.x, z: RD.z, r: 0.35 });
    parts.radio = put('Radio', { h: 0.3, x: RD.x, z: RD.z - 0.05, y: 0.9, r: -Math.PI / 2 });
    put('I_CandleStick', { h: 0.12, x: RD.x + 0.02, z: RD.z + 0.17, y: 0.9 });
    parts.RD = RD;

    // ---- мелочи: вешалка у двери, растение, мешок ----
    put('I_Peg_Rack', { s: 0.7, x: 0.7, z: hd - 0.06, y: 1.55, r: Math.PI }, wall('s').deco);
    put('I_Houseplant_7', { h: 0.85, x: -hw + 0.55, z: hd - 0.55, r: 0.4 });
    cols.push({ x: -hw + 0.55, z: hd - 0.55, r: 0.45 });
    put('I_Bag', { h: 0.55, x: 0.7, z: hd - 0.38, r: 2.6 });
    cols.push({ x: 0.7, z: hd - 0.38, r: 0.3 });

    // ---- взаимодействия ----
    const I = (id, x, z, r, label, ok, act, extra = {}) => { const p = L(x, z); G.inter.push({ id, x: p.x, z: p.z, r, label, ok, act, ...extra }); };
    I('in_door', 1.8, hd - 0.75, 1.0, () => 'Выйти на улицу', () => true, () => exit());
    I('in_bed', BD.x - 0.5, BD.z + 1.2, 1.0, () => S().min >= 18 * 60 ? 'Лечь спать' : 'Вздремнуть пару часов', () => true, () => bedAct());
    I('in_stove', ST.x + 1.05, ST.z + 0.15, 0.9, () => 'Печь: готовить', () => true, () => openCook(),
      { spot: () => { const p = L(ST.x + 1.2, ST.z - 0.1), q = L(ST.x + 0.86, ST.z + 0.25); return { x: p.x, z: p.z, fx: q.x, fz: q.z }; } });   // стоим у печи лицом к котелку
    I('in_table', TB.x, TB.z + 1.05, 1.1, () => tableLabel(), () => tableOk(), () => tableAct());
    I('in_chest', BD.x - 1.75, -hd + 1.25, 0.8, () => 'Сундук: дневник и письма', () => true, () => openDiary());
    I('in_fire', FP.x, FP.z + 1.15, 1.0, () => S().house.fire ? 'Погреться у камина' : (S().prod.wood > 0 ? 'Разжечь камин (1 полено)' : 'Нужны дрова для камина'),
      () => S().house.fire || S().prod.wood > 0, () => fireAct());
    I('in_radio', RD.x - 0.7, RD.z, 0.8, () => G.radio.on ? 'Радио: выключить музыку' : 'Радио: включить музыку', () => true, () => radioAct());
    const chair = L(CHAIR.x, CHAIR.z);
    G.inter.push({ id: 'in_chair', x: chair.x, z: chair.z, get r() { return S().house.decor.includes('chair') ? 0.8 : -9; }, label: () => 'Посидеть в кресле', ok: () => true, act: () => G.sitAt(chair.x, chair.z, CHAIR.r, 'Тепло и тихо. Время в кресле течёт быстрее. Двинься, чтобы встать') });

    // пар над котелком
    {
      const n = 18, geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      parts.steam = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.5, depthWrite: false }));
      parts.steam.userData.life = Array.from({ length: n }, () => Math.random()); room.add(parts.steam);
    }
    applyDecor();
    ready = true;
  }
  const T = n => G.T[n] || { sx: 1, sy: 1 };

  function buildStove(ST) {
    const g = new THREE.Group(); g.position.set(ST.x, 0, ST.z); room.add(g);
    const white = new THREE.MeshStandardMaterial({ color: '#efe5d0', roughness: 0.95 });
    const shade = new THREE.MeshStandardMaterial({ color: '#d2c3a6', roughness: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: '#21160f', roughness: 1 });
    const blue = new THREE.MeshStandardMaterial({ color: '#4f74a8', roughness: 1 });
    const red = new THREE.MeshStandardMaterial({ color: '#b5452f', roughness: 1 });
    box(1.45, 0.14, 1.85, 0, 0.07, 0, shade, g);            // цоколь
    box(1.32, 1.18, 1.72, 0, 0.73, 0, white, g);            // тело
    box(1.44, 0.1, 1.84, 0, 1.37, 0, shade, g);             // карниз
    box(0.78, 0.5, 1.72, -0.27, 1.67, 0, white, g);         // лежанка
    const chim = new THREE.Group(); g.add(chim);
    box(0.5, 1.0, 0.56, -0.4, 2.4, -0.55, white, chim);     // труба до потолка
    box(0.56, 0.08, 0.62, -0.4, 1.96, -0.55, shade, chim);
    // роспись: синяя полоса под карнизом (выше устья) и цветок на свободной стенке над подпечьем
    box(0.012, 0.05, 1.6, 0.667, 1.27, 0, blue, g);
    { const fl = new THREE.Group(); fl.position.set(0.668, 0.86, -0.45); fl.rotation.y = Math.PI / 2; g.add(fl);
      const dot = (r, x, y, m) => { const c = new THREE.Mesh(new THREE.CircleGeometry(r, 14), m); c.position.set(x, y, 0); fl.add(c); };
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; dot(0.05, Math.cos(a) * 0.075, Math.sin(a) * 0.075, red); }
      const cen = new THREE.Mesh(new THREE.CircleGeometry(0.04, 14), blue); cen.position.z = 0.001; fl.add(cen); }
    // устье: тёмный полукруглый проём
    const mouth = new THREE.Group(); mouth.position.set(0.665, 0, 0.25); g.add(mouth);
    const archM = dark;
    // обводка устья — как побелённый кирпичный свод
    { const rim1 = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.32), shade); rim1.rotation.y = Math.PI / 2; rim1.position.set(0.001, 0.74, 0); mouth.add(rim1);
      const rim2 = new THREE.Mesh(new THREE.CircleGeometry(0.33, 20, 0, Math.PI), shade); rim2.rotation.y = Math.PI / 2; rim2.position.set(0.001, 0.9, 0); mouth.add(rim2); }
    const mrect = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.32), archM); mrect.rotation.y = Math.PI / 2; mrect.position.set(0.002, 0.74, 0); mouth.add(mrect);
    const marc = new THREE.Mesh(new THREE.CircleGeometry(0.28, 16, 0, Math.PI), archM); marc.rotation.y = Math.PI / 2; marc.position.set(0.002, 0.9, 0); mouth.add(marc);
    const glowM = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.22, 16), glowM); glow.rotation.y = Math.PI / 2; glow.position.set(0.004, 0.72, 0); mouth.add(glow);
    parts.stoveGlow = glowM;
    box(0.44, 0.06, 0.9, 0.88, 0.55, 0.25, shade, g);       // шесток — шире, посуда стоит на нём целиком
    // подпечье с поленьями
    const nich = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.28), dark); nich.rotation.y = Math.PI / 2; nich.position.set(0.667, 0.3, -0.45); g.add(nich);
    // чугунок на шестке, перед устьем
    parts.stovePot = put('I_Pot_1', { h: 0.2, x: 0.86, z: 0.25, y: 0.58, r: 0.3 }, g);
    // свет — прямо в комнате: скрытый вместе с печью источник сменил бы число ламп и пересобрал шейдеры
    parts.stoveLight = new THREE.PointLight(0xff7a2a, 0, 4.5, 1.5); parts.stoveLight.position.set(ST.x + 1.2, 0.8, ST.z + 0.25); room.add(parts.stoveLight);
    // печь прячется вместе с западной или северной стеной, чтобы не заслоняла комнату
    hideWith.push({ o: g, k: ['w', 'n'] });
  }

  /* ---------------- декор ---------------- */
  function applyDecor() {
    decorG.clear(); decorCols.length = 0;
    const has = id => S().house.decor.includes(id);
    const FP = parts.FP, BD = parts.BD;
    const wall = k => walls.find(w => w.k === k);
    for (const w of walls) for (const o of [...w.deco.children]) if (o.userData.decor) w.deco.remove(o);
    const wallPut = (k, name, opt) => { const o = put(name, opt, wall(k).deco); o.userData.decor = 1; return o; };
    if (has('rug')) put('I_Carpet_Round', { s: 0.62, x: FP.x, y: 0.006, z: FP.z + 1.45, shadow: false }, decorG).traverse(m => { if (m.isMesh) m.castShadow = false; });
    if (has('runner')) put('I_Carpet_1', { s: 0.42, x: BD.x - 0.1, y: 0.008, z: BD.z + 1.35, r: Math.PI / 2, shadow: false }, decorG).traverse(m => { if (m.isMesh) m.castShadow = false; });
    if (has('plant')) { put('I_Houseplant_1', { h: 0.85, x: hw - 0.5, z: hd - 0.5, r: 1 }, decorG); decorCols.push({ x: hw - 0.5, z: hd - 0.5, r: 0.4 }); }
    if (has('vases')) { put('I_Vase_2', { h: 0.42, x: FP.x + 1.4, z: -hd + 0.3 }, decorG); put('I_Vase_4', { h: 0.36, x: FP.x + 1.75, z: -hd + 0.5, r: 1 }, decorG); decorCols.push({ x: FP.x + 1.55, z: -hd + 0.4, r: 0.35 }); }
    if (has('apples')) { put('I_Barrel_Apples', { h: 0.8, x: -hw + 0.45, z: 0.4 }, decorG); decorCols.push({ x: -hw + 0.45, z: 0.4, r: 0.38 }); }
    if (has('banner')) wallPut('n', 'I_Banner_1_Cloth', { h: 1.0, x: FP.x, z: -hd + 0.04, y: 1.82 });
    parts.lampGlow.visible = false;
    if (has('lamp')) {
      const t = T('I_Lantern_Wall'), sc = 0.75 / t.sy; wallPut('w', 'I_Lantern_Wall', { s: sc, x: -hw + t.sz * sc / 2, z: 0.45, y: 1.3, r: Math.PI / 2 });
      parts.lampGlow.position.set(-hw + t.sz * sc - 0.16, 1.48, 0.45); parts.lampGlow.visible = true;
    }
    if (has('books')) {
      const b = wallPut('e', 'I_Bookcase_2', { h: 2.0, x: hw - 0.2, z: 1.75, r: -Math.PI / 2 });
      void b; decorCols.push({ x: hw - 0.2, z: 1.75, hx: 0.25, hz: 0.6 });
    }
    if (has('chair')) {
      const c = put('I_Couch_Small1', { h: 0.95, x: CHAIR.x, z: CHAIR.z, r: CHAIR.r }, decorG);
      c.traverse(m => { if (m.isMesh) m.material = mapMats(m.material, mt => { if (!/Couch/.test(mt.name)) return mt; const k = mt.clone(); k.color.set('#8b4a2e'); return k; }); });
      decorCols.push({ x: CHAIR.x, z: CHAIR.z, r: 0.55 });
    }
  }

  /* ---------------- вход и выход ---------------- */
  function snapCamera() {
    const pp = G.P.g.position, c = G.cam;
    G.camPos.set(pp.x + Math.sin(c.yaw) * Math.cos(c.pitch) * c.dist, pp.y + Math.sin(c.pitch) * c.dist + 1, pp.z + Math.cos(c.yaw) * Math.cos(c.pitch) * c.dist);
    G.camLook.set(pp.x, pp.y + 1.1, pp.z);
  }
  function transition(fn) {
    const f = G.fade; moving = true; G.lock(1.0);
    f.style.transition = 'opacity .35s'; f.style.opacity = '1';
    setTimeout(() => { try { fn(); } finally { setTimeout(() => { f.style.opacity = '0'; moving = false; setTimeout(() => { f.style.transition = ''; }, 400); }, 120); } }, 380);
  }
  function load() {
    if (!loading) loading = G.loadPack('assets/interior.glb').then(build).catch(e => { console.error(e); loading = null; throw e; });
    return loading;
  }
  function enter() {
    if (moving || inside) return;
    if (!ready) { G.toast('Открываю дверь…'); load().then(() => enter(), () => G.toast('Не получилось загрузить дом')); return; }
    snd('door_open', 'door', 0.5);
    transition(enterNow);
  }
  function setOutsideVisible(v) { G.sky.visible = v; G.stars.visible = v; G.rain.visible = v; G.scene.background = v ? null : BG; }
  function enterNow() {
    if (!ready || inside) return;
    inside = true; S().inHouse = true; room.visible = true; setOutsideVisible(false);
    saved = { yaw: G.cam.yaw, pitch: G.cam.pitch, dist: G.cam.dist };
    const p = L(1.8, hd - 0.85); G.P.g.position.set(p.x, 0, p.z); G.P.g.rotation.y = Math.PI;
    G.cam.yaw = G.camera.aspect < 1 ? 1.0 : 0.5; G.cam.pitch = Math.max(saved.pitch, 0.72); G.cam.dist = maxDist() * 0.96;
    refresh(); updateCut(true); snapCamera();
  }
  function exit() {
    if (moving || !inside) return;
    snd('door_open', 'door', 0.5);
    transition(exitNow);
  }
  function exitNow() {
    leaveInstant();
    S().inHouse = false;
    const h = G.inter.find(i => i.id === 'house');
    if (h) { G.P.g.position.set(h.x, 0, h.z + 0.2); G.P.g.rotation.y = 0; }
    G.cam.yaw = saved.yaw; G.cam.pitch = saved.pitch; G.cam.dist = saved.dist; snapCamera();
    G.save();
  }
  // выход без затемнения и без изменения сохранения (уход в главное меню)
  function leaveInstant() {
    if (!inside) return;
    inside = false; room.visible = false; setOutsideVisible(true);
  }

  /* ---------------- действия ---------------- */
  // кровать для героя: середина матраса, высота, куда смотрит голова (изголовье у стены, +x), где встать утром
  const bedSpot = () => { const c = L(parts.BD.x - 0.05, parts.BD.z), w = wakeSpot(); return { x: c.x, z: c.z, y: 0.2, rot: Math.PI / 2, standAt: { x: w.x, z: w.z } }; };
  function bedAct() {
    // сначала лечь под одеяло, потом уже затемнение
    const lay = G.lieDown && parts.BD ? G.lieDown(bedSpot()) : 0;
    if (S().min >= 18 * 60) { snd('bed', 'click', 0.4); G.lock(lay + 0.5); const d0 = S().totalDays; setTimeout(() => { if (S().totalDays === d0) G.sleep(); }, lay * 1000 + 350); return; }   // [fix:core] пока ложились, 26:00 уже сменило день — второй раз не спим
    snd('bed', 'click', 0.4);
    const f = G.fade; G.lock(lay + 2.2); setTimeout(() => { f.style.opacity = '1'; }, lay * 1000 + 200);
    setTimeout(() => {
      const s = S(), gsec = 60;   // 2 игровых часа = 60 секунд роста
      s.min += 120;
      for (let i = 0; i < s.beds; i++) { const b = s.bed[i]; if (b.c && b.w && b.st < 3) b.t += gsec; }
      for (const a of s.animals) if (a.fed === true && a.ready > 0) a.ready -= gsec;
      if (s.rain > 0) s.rain = Math.max(0, s.rain - gsec);
      if (lay && G.getUp) setTimeout(() => G.lock(G.getUp() + 0.1), 450);   // проснуться и встать с кровати
      else { const w = wakeSpot(); G.P.g.position.set(w.x, 0, w.z); G.P.g.rotation.y = w.r; }
      G.updateHud(); f.style.opacity = '0';
      G.toast(`Ты вздремнул${g2('а', '')} пару часов. Уже ${G.clockStr()}`);
    }, lay * 1000 + 1100);
  }
  function fireAct() {
    const s = S();
    if (!s.house.fire) { s.prod.wood--; s.house.fire = true; G.sfx('wood_drop', 0.7); G.updateBar(); G.toast('Камин разгорелся'); refresh(); return; }
    const p = L(parts.FP.x + 0.1, parts.FP.z + 1.35);
    G.sitAt(p.x, p.z, Math.PI, 'Тепло… У камина время течёт быстрее. Двинься, чтобы встать');
  }
  function radioAct() {
    G.radio.toggle(); G.sfx('click', 0.5);
    if (G.radio.on) { G.radio.playNow(); G.toast('Радио поймало тихую мелодию'); } else G.toast('Радио замолчало');
  }
  const unreadLetter = () => S().house.mail && LETTERS.find(l => l.id === S().house.mail);
  function tableLabel() {
    if (unreadLetter()) return dishCount() && S().buff !== S().day ? 'Прочитать письмо (потом — ужин)' : 'Прочитать письмо';
    if (!dishCount()) return 'Стол: сначала приготовь что-нибудь в печи';
    if (S().buff === S().day) return `Ты уже сыт${g2('а', '')} — до завтра`;
    return 'Поужинать';
  }
  const tableOk = () => !!unreadLetter() || (dishCount() > 0 && S().buff !== S().day);
  function tableAct() {
    const l = unreadLetter(); if (l) return readLetter(l, true);
    openEat();
  }
  function giftText(gift) {
    const a = [];
    if (gift.coins) a.push(G.coinsW(gift.coins));
    if (gift.feed) a.push(`сено ×${gift.feed}`);
    if (gift.wood) a.push(`дрова ×${gift.wood}`);
    if (gift.seeds) for (const k in gift.seeds) a.push(`семена: ${G.CROPS[k].name.toLowerCase()} ×${gift.seeds[k]}`);
    return a.join(', ');
  }
  function readLetter(l, fresh) {
    const s = S();
    if (fresh) {
      const gf = l.gift || {};
      if (gf.coins) { s.coins += gf.coins; }
      if (gf.feed) s.feed += gf.feed;
      if (gf.wood) s.prod.wood = (s.prod.wood || 0) + gf.wood;
      if (gf.seeds) for (const k in gf.seeds) s.seeds[k] = (s.seeds[k] || 0) + gf.seeds[k];
      s.house.mail = null; if (!s.house.read.includes(l.id)) s.house.read.push(l.id);
      G.sfx('pop_1', 0.6); refresh(); G.updateBar(); G.updateHud(); G.save();
    }
    G.info(l.title, `<p style="color:var(--ink);font-style:italic">${l.from}</p>${l.text(g2)}${l.gift ? `<p><b>В конверте:</b> ${giftText(l.gift)}</p>` : ''}`);
  }

  /* ---------------- окно печи / стола ---------------- */
  function modal(title, html) {
    G.$('homeT').textContent = title; G.$('homeB').innerHTML = html; G.$('home').classList.add('show');
  }
  function openCook() {
    G.sfx('click', 0.3);
    const s = S(); let h = '<p>Положи в печь урожай — выйдет блюдо. Готовое в лавке берут дороже, а сытный ужин за столом бодрит до конца дня.</p>';
    for (const id in RECIPES) {
      const r = RECIPES[id], ok = canCook(id), have = s.dishes[id] || 0;
      const ings = Object.entries(r.need).map(([k, n]) => { const v = haveIng(k); return `<span class="ing${v >= n ? '' : ' no'}">${ING[k]} ${Math.min(v, 99)}/${n}</span>`; }).join('');
      h += `<div class="row"><div class="n"><b>${r.name}${have ? ` <small class="have">есть ${have}</small>` : ''}</b><div class="ings">${ings}</div><small>в лавке по ${G.coinsW(dishPrice(id))}</small></div><button class="btn${ok ? ' honey' : ''}" ${ok ? '' : 'disabled'} data-cook="${id}">Готовить</button></div>`;
    }
    modal('Печь', h);
    G.$('homeB').querySelectorAll('[data-cook]').forEach(b => b.onclick = () => { G.$('home').classList.remove('show'); cook(b.dataset.cook); });
  }
  function cook(id) {
    if (!canCook(id)) return;
    G.actAnim('cook', 1.5, () => {
      const s = S(), r = RECIPES[id];
      for (const [k, n] of Object.entries(r.need)) takeIng(k, n);
      s.dishes[id] = (s.dishes[id] || 0) + 1; s.stats.cooked++; s.min += 20; stoveHeat = 1;
      snd('stove', 'pop_2', 0.7);
      const p = L(parts.ST.x + 0.85, parts.ST.z + 0.42); G.popAt(p.x, 1.2, p.z, `+1 ${r.name.toLowerCase()}`);
      G.toast(`Готово: ${r.name}. Поесть — нажми «Блюда» внизу или подойди к столу; продать — в лавке`);
      G.progress('cook'); refresh(); G.updateBar(); G.save();
    });
  }
  function openEat() {
    const s = S(); let h = '<p>Сытный ужин бодрит: до конца дня шаг быстрее.</p>';
    for (const id in s.dishes) if (s.dishes[id] > 0) h += `<div class="row"><div class="n"><b>${RECIPES[id]?.name || id}</b><small>есть ${s.dishes[id]} · в лавке по ${G.coinsW(dishPrice(id))}</small></div><button class="btn honey" data-eat="${id}">Съесть</button></div>`;
    modal('Ужин', h);
    G.$('homeB').querySelectorAll('[data-eat]').forEach(b => b.onclick = () => { G.$('home').classList.remove('show'); eat(b.dataset.eat); });
  }
  function eat(id) {
    const s = S(); if (!(s.dishes[id] > 0)) return;
    s.dishes[id]--; if (!s.dishes[id]) delete s.dishes[id];
    s.buff = s.day; s.stats.eaten++; s.min += 15;
    const c = L(parts.TB.x - 0.6, parts.TB.z + 0.72);
    G.sitAt(c.x, c.z, Math.PI, `${RECIPES[id].name}. Приятного аппетита! До конца дня шаг бодрее`);
    // на тарелку перед стулом — само блюдо; ест его герой по-своему (meals.js)
    const pl = L(parts.TB.x - 0.6, parts.TB.z + 0.27);
    if (G.startMeal) { parts.breadDecor.visible = false; G.startMeal(id, new THREE.Vector3(pl.x, 0.78 + 0.008, pl.z), Math.PI, () => { parts.breadDecor.visible = true; }); }
    G.sfx('pop_1', 0.5); refresh(); G.updateBar(); G.save();
  }

  /* ---------------- дневник ---------------- */
  function openDiary() {
    const s = S(), st = s.stats; G.sfx('click', 0.4);
    const earned = st.earned + s.earned;
    let h = `<p>Тетрадка в клетку, почерк то бабушкин, то твой.</p>
      <div class="dstats"><div><b>${s.day}</b><small>${G.plural(s.day, 'день', 'дня', 'дней')} на хуторе</small></div><div><b>${st.harvest}</b><small>${G.plural(st.harvest, 'раз', 'раза', 'раз')} собран урожай</small></div><div><b>${st.cooked}</b><small>${G.plural(st.cooked, 'блюдо', 'блюда', 'блюд')} из печи</small></div><div><b>${earned}</b><small>${G.plural(earned, 'монета', 'монеты', 'монет')} заработано</small></div></div>`;
    const last = s.diary.slice(-6).reverse();
    if (last.length) h += last.map(e => `<div class="row"><div class="n"><b>День ${e.d}</b><small>дел сделано ${e.ok} из ${e.n} · заработано ${G.coinsW(e.e)}${e.c ? ` · блюд: ${e.c}` : ''}</small></div></div>`).join('');
    else h += '<div class="row"><div class="n"><small>Записей пока нет: первая появится утром, после ночи в доме.</small></div></div>';
    const read = LETTERS.filter(l => s.house.read.includes(l.id));
    if (read.length) h += `<p style="margin-top:14px"><b>Письма</b></p>` + read.map(l => `<div class="row"><div class="n"><b>${l.title}</b><small>${l.from}</small></div><button class="btn ghost" data-letter="${l.id}">Перечитать</button></div>`).join('');
    G.info('Дневник хутора', h);
    G.$('infoB').querySelectorAll('[data-letter]').forEach(b => b.onclick = () => readLetter(LETTERS.find(l => l.id === b.dataset.letter), false));
  }

  /* ---------------- новый день ---------------- */
  let cookedToday = 0;
  function newDay(ok, earned) {
    const s = S();
    s.diary.push({ d: s.day, ok, n: s.tasks.length, e: earned, c: s.stats.cooked - cookedToday }); cookedToday = s.stats.cooked;
    if (s.diary.length > 40) s.diary.splice(0, s.diary.length - 40);
    s.stats.earned += earned;
    s.house.fire = false;
    let note = '';
    if (!s.house.mail) {
      const next = LETTERS.find(l => !s.house.read.includes(l.id));
      if (next && (next.id === 'welcome' || Math.random() < 0.4)) s.house.mail = next.id;
    }
    if (s.house.mail) note = '<p>На столе в доме ждёт письмо.</p>';
    refresh();
    return note;
  }
  const wakeSpot = () => { const p = L(parts.BD ? parts.BD.x - 0.3 : hw - 1.5, parts.BD ? parts.BD.z + 1.25 : -1); return { x: p.x, z: p.z, r: 0.2 }; };

  /* ---------------- состояние предметов ---------------- */
  function refresh() {
    if (!ready) return;
    const s = S();
    parts.letter.visible = !!s.house.mail;
    parts.pot.visible = dishCount() > 0;
    parts.fireLit.visible = !!s.house.fire; parts.fireOff.visible = !s.house.fire;
  }

  /* ---------------- кадр ---------------- */
  const sunDir = new THREE.Vector3(), center = new THREE.Vector3();
  function updateCut(force) {
    const c = G.camera.position, cx = c.x - ROOM.x, cz = c.z - ROOM.z;
    for (const w of walls) {
      const cut = w.test(cx, cz);
      if (cut === w.cut && !force) continue;
      w.cut = cut;
      w.mesh.material = cut ? SHADOW_ONLY : w.mesh.userData.mat;
      w.beam.visible = !cut; w.deco.visible = !cut; w.low.visible = cut;
    }
    for (const it of hideWith) it.o.visible = !it.k.some(k => walls.find(w => w.k === k).cut);
  }
  // в узком (портретном) окне камера отходит дальше, чтобы комната помещалась
  const maxDist = () => clamp(7.5 * Math.pow(1.6 / G.camera.aspect, 0.75), 7.5, 15);
  // кадр в доме: смещаем камеру и точку взгляда к центру комнаты, чтобы комната не уезжала за край
  const look = new THREE.Vector3(), off = new THREE.Vector3();
  function frameRoom() {
    const cam = G.camera, pp = G.P.g.position;
    if (cam.position.distanceTo(pp) < 2) return;   // вид от первого лица — не трогаем
    off.set((ROOM.x - pp.x) * 0.4, 0, (ROOM.z - 0.4 - pp.z) * 0.4);
    look.copy(G.camLook).add(off); cam.position.add(off); cam.lookAt(look);
  }
  function frame(dt) {
    const s = S();
    if (!inside) { if (s.inHouse && !moving) { if (ready) enterNow(); else load().catch(() => {}); } return; }
    if (G.cam.dist > maxDist()) G.cam.dist = maxDist();
    if (G.cam.pitch < 0.42) G.cam.pitch = 0.42;
    frameRoom();
    updateCut(false);
    // свет: солнце светит в окна (утро — восток, полдень — север, вечер — запад)
    const day = G.dayF, h = (viewHour() ?? s.min / 60) % 24, rainK = s.rain > 0 ? 1 : 0;   // [fix:content] фото-режим: час кадра
    const t = clamp((h - 5.5) / 15, 0, 1), az = Math.PI * t;
    sunDir.set(Math.cos(az), 0.42 + Math.sin(az) * 0.35, -Math.sin(az) * 0.9).normalize();
    center.set(ROOM.x, 0, ROOM.z);
    if (G.placeSun) G.placeSun(sunDir, center, 30);   // [perf] ступеньками: запечённая тень комнаты не обновляется каждый кадр
    else { G.sun.position.copy(center).addScaledVector(sunDir, 30); G.sun.target.position.copy(center); }
    G.sun.intensity = day * 2.6 * (1 - rainK * 0.6) + (1 - day) * 0.25;
    G.hemi.color.set('#ffe0b8'); G.hemi.groundColor.set('#4a3020');
    G.hemi.intensity = 0.36 + day * (0.95 - rainK * 0.3);
    flick += dt;
    const fl = Math.sin(flick * 13) * 0.6 + Math.sin(flick * 7.3) * 0.4;
    parts.fireLight.intensity = s.house.fire ? 6 + fl * 1.1 : 0;
    if (parts.fireLit.visible) { const k = 1 + Math.sin(flick * 9) * 0.04; parts.fireLit.scale.y = parts.fireLit.userData.sy ||= parts.fireLit.scale.y; parts.fireLit.scale.y *= k; }
    const dark = clamp((0.75 - day) / 0.5, 0, 1);
    const lamp = parts.lampGlow.visible ? 1 : 0;
    parts.candle.intensity = dark * (2.6 + fl * 0.25 + lamp * 2);
    parts.lampGlow.material.color.setRGB(1, 0.75, 0.42).multiplyScalar(0.25 + dark * 0.9);
    parts.flames.visible = dark > 0.05; parts.flames.children.forEach((f, i) => { f.scale.y = 1 + Math.sin(flick * 11 + i * 2) * 0.15; });
    stoveHeat = Math.max(0, stoveHeat - dt / 40);
    parts.stoveLight.intensity = stoveHeat * (3 + fl * 0.5);
    parts.stoveGlow.color.setRGB(1, 0.45, 0.12).multiplyScalar(stoveHeat * 0.9);
    // окна: днём светлое небо, ночью синева
    if (parts.glass) for (const m of parts.glass) m.emissive.setRGB(lerp(0.05, rainK ? 0.45 : 0.62, day), lerp(0.07, rainK ? 0.5 : 0.78, day), lerp(0.16, rainK ? 0.55 : 0.9, day));
    // пар
    const st = parts.steam; st.visible = stoveHeat > 0.02;
    if (st.visible) {
      const p = st.geometry.attributes.position.array, life = st.userData.life, o = parts.ST;
      for (let i = 0; i < life.length; i++) { life[i] += dt * 0.45; if (life[i] > 1) life[i] = 0; const l = life[i]; p[i * 3] = o.x + 0.84 + Math.sin(i * 5.1 + l * 5) * 0.08 * l; p[i * 3 + 1] = 0.8 + l * 0.9; p[i * 3 + 2] = o.z + 0.42 + Math.cos(i * 3.3 + l * 4) * 0.08 * l; }
      st.geometry.attributes.position.needsUpdate = true; st.material.opacity = 0.45 * stoveHeat;
    }
    // ноты над радио
    if (G.radio.playing) { noteT -= dt; if (noteT < 0) { noteT = 2.2; const p = L(parts.RD.x, parts.RD.z); G.popAt(p.x, 1.45, p.z, Math.random() < 0.5 ? '♪' : '♫'); } }
  }

  /* ---------------- столкновения в комнате ---------------- */
  function collide(p) {
    if (!inside) return false;
    let x = p.x - ROOM.x, z = p.z - ROOM.z; const pr = 0.3;
    for (const c of cols.concat(decorCols)) {
      if (c.r) { const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), r = c.r + pr; if (d < r && d > 1e-4) { x = c.x + dx / d * r; z = c.z + dz / d * r; } continue; }
      const qx = clamp(x, c.x - c.hx, c.x + c.hx), qz = clamp(z, c.z - c.hz, c.z + c.hz), dx = x - qx, dz = z - qz, d = Math.hypot(dx, dz);
      if (d > 1e-4) { if (d < pr) { x = qx + dx / d * pr; z = qz + dz / d * pr; } }
      else { // внутри прямоугольника — выталкиваем к ближней стороне
        const ex = c.hx - Math.abs(x - c.x), ez = c.hz - Math.abs(z - c.z);
        if (ex < ez) x = c.x + Math.sign(x - c.x || 1) * (c.hx + pr); else z = c.z + Math.sign(z - c.z || 1) * (c.hz + pr);
      }
    }
    x = clamp(x, -hw + pr, hw - pr); z = clamp(z, -hd + pr, hd - pr);
    p.x = x + ROOM.x; p.z = z + ROOM.z; return true;
  }

  /* ---------------- лавка и пояс ---------------- */
  function dishItems() {
    const s = S(), a = [];
    for (const id in s.dishes) if (s.dishes[id] > 0 && RECIPES[id]) a.push([RECIPES[id].name, s.dishes[id], dishPrice(id), () => { const d = S().dishes, n = Math.max(0, d[id] || 0); delete d[id]; return n; }]);   // [fix4:coop2] продаём, сколько есть сейчас, и возвращаем это число (game.js sellItems)
    return a;
  }
  const dishesValue = () => { const s = S(); let v = 0; for (const id in s.dishes) if (RECIPES[id]) v += (s.dishes[id] || 0) * dishPrice(id); return v; };
  function homeRows(row, reg) {
    const s = S(), rows = [{ html: '<p>Мебель и мелочи для дома. Купленное сразу появляется в комнате.</p>' }];
    for (const d of DECOR) {
      const has = s.house.decor.includes(d.id);
      rows.push(row(d.name, has ? 'уже дома' : d.sub, has ? 'Есть' : `${d.price}`, has || s.coins < d.price, reg(() => {
        if (s.house.decor.includes(d.id) || s.coins < d.price) return;
        s.coins -= d.price; s.house.decor.push(d.id); G.sfx('coins', 0.5); if (ready) applyDecor(); else load().catch(() => {});
        G.toast(`${d.name}: уже в доме`);
      })));
    }
    return rows;
  }
  // нажатие на «Блюда» внизу: дома — сразу меню ужина (герой сам сядет за стол), на улице — подсказка
  function dishesClick() {
    const s = S();
    if (!dishCount()) return G.toast('Блюд нет: приготовь что-нибудь в печи дома');
    if (!inside) return G.toast('Поесть можно дома, за столом. Зайди в дом и нажми «Блюда» ещё раз');
    if (s.buff === s.day) return G.toast(`Ты уже сыт${g2('а', '')} — поесть снова можно завтра`);
    openEat();
  }
  let barHooked = false;
  function hookBar() { if (barHooked) return; barHooked = true; G.$('bar').addEventListener('click', e => { if (e.target.closest('[data-dishes]')) { G.sfx('click', 0.3); dishesClick(); } }); }
  function barChips() {
    hookBar();
    const n = dishCount(); let h = '';
    if (n) h += `<button class="chip" data-dishes title="Поесть">Блюда <small>${n}</small></button>`;   // нажать — поесть (дома за столом)
    if (S().buff === S().day) h += `<div class="chip static">Сыт${g2('а', '')} <small>шаг бодрее</small></div>`;
    return h;
  }
  const STAT_KEYS = ['harvest', 'plant', 'water', 'wood', 'feed', 'collect', 'pet'];
  function stat(k, add) { if (add >= 99 || !STAT_KEYS.includes(k)) return; const st = S().stats; if (st) st[k] = (st[k] || 0) + add; }

  return {
    get inside() { return inside; }, get ready() { return ready; },
    load, enter, exit, frame, collide, newDay, wakeSpot, normalize, leaveInstant, refresh: () => { refresh(); if (ready) applyDecor(); },
    dishItems, dishesValue, homeRows, barChips, stat,
    walkMul: () => (S().buff === S().day ? 1.2 : 1),
    RECIPES, LETTERS, DECOR,
  };
}
