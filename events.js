import * as THREE from 'three';
import * as CH from './character.js';
import { RESERVED } from './world.js';
import { RECIPES } from './interior.js';
import * as AU from './audio.js';
import * as NPC from './npc.js';
import * as PR from './eventprops.js';
import * as SND from './eventsound.js';
import { DISHES } from './meals.js';
import { season, wxNow } from './seasons.js';   // [fix:content] сезон и погода: светлячки, гости, купец и ярмарка
import * as Y from './yard.js';   // [fix:content] подарки-украшения ставит сам игрок (yard.js), а места событий закрыты для расстановки
import { isGuest, keepRunning, claim } from './coop.js';   // [fix:coop] игра вместе: план дня, приход и уход людей, просьбы и товар решает хозяин; гость показывает по S.ev
import { claimTurn } from './coop.js';   // [fix4:coop2] покупка у купца и знакомство — по очереди

/* =================================================================
   Гости и события — чтобы дни отличались.

   • Соседи (Марья, дед Михей, Степан) приходят по дороге из леса,
     машут, садятся на лавочку у дома и ждут. Поговорить — E. Просьба
     («3 морковки») попадает в дела; принеси до вечера или оставь
     в почтовом ящике у дороги — отблагодарят монетами, редкими
     семенами, рецептом для печи или украшением двора.
   • Ярмарка каждый 7-й день: арка, флажки, гирлянды, гармонист,
     купец с редкими товарами, соседи пляшут; в лавке всё дороже на 25 %.
   • Коробейник иногда заходит днём со своим коробом.
   • Посылки от родни у крыльца; благодарности — в почтовом ящике.
   • Тихие ночи: падающая звезда (загадай желание — утром маленький
     подарок), тёплые ночи с роем светлячков.

   Всё состояние — в S.ev (migrate), люди и вещи — по нему же при загрузке.
   game.js зовёт: init (до buildWorld), build, migrate, applyState, update,
   newDay, onAct, shopRows. Отладка: window.__hutorEV.
   ================================================================= */

let G = null;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const pick = a => a[Math.random() * a.length | 0];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const round5 = v => Math.max(5, Math.round(v / 5) * 5);
const H = h => Math.round(h * 60);   // часы → игровые минуты

/* ---------------- люди ---------------- */
export const PEOPLE = {
  marya:  { id: 'marya', name: 'Соседка Марья', short: 'Марья', dat: 'Марье', gen: 'Марьи', f: true, about: 'живёт за лесом, держит корову Зорьку', color: '#a5553f',
    t: ['braidf', 'brownf'], look: { skin: 1, hair: '#5c3e2a', top: '#a5553f', bottom: '#3d2a1d' },
    wants: ['milk', 'carrot', 'wheat', 'berry', 'lettuce', 'bread', 'flower', 'tomato'],
    gifts: [{ recipe: 'blini' }, { decor: 'flowerbarrel' }, { rare: 'blacktomato', n: 2 }, { decor: 'samovar' }] },
  mikhey: { id: 'mikhey', name: 'Дед Михей', short: 'Дед Михей', dat: 'деду Михею', gen: 'деда Михея', about: 'старый рыбак и столяр, жил на хуторе до тебя', color: '#4f6b3a',
    t: ['grandpa', 'greym'], look: { skin: 1, hair: '#b9b4ad', top: '#4f6b3a', bottom: '#3d2a1d' }, speed: 0.95,
    wants: ['wood', 'fish', 'mushroom', 'corn', 'pumpkin', 'carrot'],
    gifts: [{ decor: 'birdhouse' }, { recipe: 'pirozhki' }, { rare: 'moonmelon', n: 1 }, { decor: 'weathervane' }] },
  stepan: { id: 'stepan', name: 'Сосед Степан', short: 'Степан', dat: 'Степану', gen: 'Степана', about: 'плотник с соседнего хутора', color: '#4a5b77',
    t: ['wavy', 'blondm'], look: { skin: 2, hair: '#2b1e17', top: '#4a5b77', bottom: '#2a2e49' },
    wants: ['wood', 'wheat', 'tomato', 'apple', 'wool', 'corn', 'milk'],
    gifts: [{ decor: 'scarecrow' }, { rare: 'goldpumpkin', n: 1 }, { decor: 'porchlights' }, { recipe: 'lepeshki' }] },
  yakov:  { id: 'yakov', name: 'Коробейник Яков', short: 'Коробейник Яков', about: 'ходит по сёлам с коробом', color: '#834720',
    t: ['beardm', 'cowboy'], look: { skin: 2, hair: '#5c3e2a', top: '#834720', bottom: '#4b4e2f' }, speed: 1.0 },
  savva:  { id: 'savva', name: 'Купец Савва', short: 'Купец Савва', about: 'возит товар по ярмаркам', color: '#7c3b36',
    t: ['sidem', 'blondm'], look: { skin: 1, hair: '#2b1e17', top: '#7c3b36', bottom: '#2a2e49' } },
  grisha: { id: 'grisha', name: 'Гармонист Гриша', short: 'Гармонист Гриша', about: 'играет на всех ярмарках округи', color: '#b5372c',
    t: ['spiky', 'bald'], look: { skin: 0, hair: '#8b6a3e', top: '#b5372c', bottom: '#3a3a3a' } },
};
const NEIGHBORS = ['marya', 'mikhey', 'stepan'];

/* ---------------- что просят ---------------- */
// f — винительный падеж: 1 / 2–4 / 5+ (принести «3 морковки»)
const ITEMS = {
  carrot:   { src: 'crop', f: ['морковку', 'морковки', 'морковок'], n: [2, 4], why: 'внуки приехали, хочу пирог с морковкой испечь' },
  wheat:    { src: 'crop', f: ['сноп пшеницы', 'снопа пшеницы', 'снопов пшеницы'], n: [3, 5], why: 'мука кончилась, а хлеб печь надо' },
  lettuce:  { src: 'crop', f: ['кочан салата', 'кочана салата', 'кочанов салата'], n: [1, 2], why: 'к обеду зелени бы свеженькой' },
  tomato:   { src: 'crop', f: ['помидор', 'помидора', 'помидоров'], n: [2, 3], why: 'засолить на зиму задумал', whyOf: { marya: 'засолить на зиму задумала' }, day: 2 },
  corn:     { src: 'crop', f: ['початок кукурузы', 'початка кукурузы', 'початков кукурузы'], n: [1, 2], why: 'курам на корм', day: 3 },
  pumpkin:  { src: 'crop', f: ['тыкву', 'тыквы', 'тыкв'], n: [1, 1], why: 'кашу тыквенную захотелось', day: 3 },
  milk:     { src: 'prod', f: ['кувшин молока', 'кувшина молока', 'кувшинов молока'], n: [1, 2], why: 'Зорька моя приболела, а без молока как?', whyOf: { stepan: 'дочка кашу на молоке просит, а своей коровы у меня нет' }, need: () => G.S.animals.some(a => a.k === 'cow') },
  wool:     { src: 'prod', f: ['моток шерсти', 'мотка шерсти', 'мотков шерсти'], n: [1, 1], why: 'носки внукам связать', need: () => G.S.animals.some(a => a.k === 'sheep') },
  wood:     { src: 'prod', f: ['полено', 'полена', 'поленьев'], n: [4, 6], why: 'баньку истопить нечем' },
  fish:     { src: 'fish', f: ['рыбу', 'рыбы', 'рыб'], n: [1, 2], why: 'кот третий день без рыбы ходит, обиделся' },
  mushroom: { src: 'prod', f: ['гриб', 'гриба', 'грибов'], n: [2, 4], why: 'насушить на зиму', need: () => notWinter() || have('mushroom') >= 2 },   // [fix:content] зимой грибов в лесу нет
  berry:    { src: 'prod', f: ['горсть ягод', 'горсти ягод', 'горстей ягод'], n: [3, 5], why: 'варенье варю, ягод не хватило' },
  flower:   { src: 'prod', f: ['букетик цветов', 'букетика цветов', 'букетиков цветов'], n: [2, 3], why: 'именины у сестры, хочу порадовать', need: () => notWinter() || have('flower') >= 2 },   // [fix:content] и цветов
  apple:    { src: 'prod', f: ['яблоко', 'яблока', 'яблок'], n: [2, 4], why: 'пирог яблочный обещал', need: () => have('apple') > 0 || (G.S.orchard || []).some(t => t && t.k === 'apple') },
  bread:    { src: 'dish', f: ['буханку хлеба', 'буханки хлеба', 'буханок хлеба'], n: [1, 1], why: 'гостей жду, а мой хлеб не поднялся', day: 4 },
};
const qty = (id, n) => `${n} ${G.plural(n, ...ITEMS[id].f)}`;
const notWinter = () => { const s = season(G.S); return !s || s.s !== 3; };   // [fix:content]

/* ---------------- награды ---------------- */
export const NEW_RECIPES = {
  blini:    { name: 'Оладьи',             need: { wheat: 2, milk: 1 } },   // [fix:content] не «Блины»: «Блины с мёдом» (bliny) уже есть в печи
  pirozhki: { name: 'Пирожки с грибами',  need: { mushroom: 2, wheat: 2 } },
  lepeshki: { name: 'Кукурузные лепёшки', need: { corn: 2, milk: 1 } },
  compot:   { name: 'Компот',             need: { apple: 2, berry: 3 } },
};
// [fix:content] украшения от соседей и купца. С yard — в запас двора, игрок ставит их сам (yard.js, вид — YARD[yard]);
// флюгер и огоньки крепятся к дому (крыша, крыльцо) и стоят на своих местах. Названия не совпадают с вещами лавки
// («Пугало», «Скворечник», «Гирлянда»); пугало и скворечник соседей купец не продаёт — их дарят Степан и дед Михей
export const DECOR = {
  scarecrow:    { name: 'Пугало от Степана', gift: 'своё пугало в красной рубахе', yard: 'evscarecrow' },
  birdhouse:    { name: 'Скворечник от деда Михея', gift: 'скворечник со скворцом', yard: 'evbirdhouse' },
  flowerbarrel: { name: 'Бочка с цветами', gift: 'бочку с цветами', yard: 'evbarrel', price: 110 },
  porchlights:  { name: 'Огоньки над крыльцом', gift: 'огоньки-гирлянду для крыльца', where: 'над крыльцом', price: 180 },
  weathervane:  { name: 'Флюгер-петушок', gift: 'флюгер-петушок на крышу', where: 'на крыше дома', price: 220 },
  samovar:      { name: 'Самовар на столике', gift: 'самовар со столиком', yard: 'evsamovar', price: 240 },
};
// где подарки стояли раньше (старые сохранения переносятся в расставленные на тех же местах; пугало — чуть в сторону от тропинки)
const OLD_SPOT = {
  scarecrow: () => [{ x: 10.8, z: -3.3, r: -Math.PI / 2 - 0.25 }, { x: 10.0, z: -2.3, r: -Math.PI / 2 - 0.25 }, { x: 11.4, z: -2.0, r: -Math.PI / 2 }],
  birdhouse: () => [{ x: G.WELL.x + 3.1, z: G.WELL.z - 1.4, r: 0.2 }, { x: G.WELL.x + 3.6, z: G.WELL.z - 1.9, r: 0.2 }],
  flowerbarrel: () => [{ x: 0.15, z: 4.2, r: 0 }, { x: -0.4, z: 4.6, r: 0 }],
  samovar: () => { const s = P.seat || { x: 0, z: 0 }; return [{ x: s.x + 0.15, z: s.z - 1.35, r: 0 }, { x: s.x + 0.6, z: s.z - 1.6, r: 0 }]; },
};
const isYardGift = id => !!(DECOR[id] && DECOR[id].yard);
// редкие семена: модели — перекрашенные тыква, помидор и арбуз
export const RARE = {
  blacktomato: { name: 'Чёрный принц', base: 'Tomato', model: 'EvBlackTomato', seed: 30, sell: 64, grow: 46, color: '#6b2a3a', tint: { Red: '#3d1220' },
    f: ['пакетик семян томата «Чёрный принц»', 'пакетика семян томата «Чёрный принц»', 'пакетиков семян томата «Чёрный принц»'], hint: 'томат цвета спелой вишни' },
  goldpumpkin: { name: 'Золотая тыква', base: 'Pumpkin', model: 'EvGoldPumpkin', seed: 60, sell: 200, grow: 70, color: '#e3b341', tint: { Orange: '#f0c23c' },
    f: ['семечко золотой тыквы', 'семечка золотой тыквы', 'семечек золотой тыквы'], hint: 'блестит, как самовар' },
  moonmelon:   { name: 'Лунный арбуз', base: 'Watermelon', model: 'EvMoonMelon', seed: 85, sell: 250, grow: 84, color: '#2f4f2f', tint: { DarkGreen2: '#e0c35a', Green: '#2c5a30' },
    f: ['семечко лунного арбуза', 'семечка лунного арбуза', 'семечек лунного арбуза'], hint: 'тёмный, в золотую полоску' },
};

/* ---------------- места ---------------- */
// дорога в село: из леса на юге к развилке у лавки
const ROAD_OUT = [[13.5, 68], [9.6, 57], [6.4, 47.5], [4.8, 39.5], [3.8, 31.5], [2.9, 24], [2.0, 17.6]];   // за поворотом в лесу — не видно, откуда пришли
const ROAD_IN = [[1.6, 12], [2.0, 7.6], [3, 3]];
const ROAD = [...ROAD_OUT, ...ROAD_IN];
const HOME = [[-1, 1], [-6.2, -1.2], [-7.1, -4.3]];          // от развилки к лавочке у дома
const MERCH = { x: 0.5, z: 8.3, rot: 2.7 };                   // где коробейник раскладывает товар (лицом к развилке)
const MAIL = { x: 0.95, z: 5.35, rot: Math.PI / 2 };          // почтовый ящик у дороги, дверцей к дороге
const FAIR = {
  posts: [[-2.4, 9.9], [4.5, 9.2], [-3.0, 15.4], [5.5, 15.6]],
  arch: { a: [0.15, 16.4], b: [3.65, 16.7], text: 'ЯРМАРКА' },
  stall: { x: -1.9, z: 12.9, r: Math.PI / 2 },
  table: { x: -0.4, z: 10.1, r: 0.15 },
  bench: { x: 4.6, z: 12.4, r: Math.PI / 2 },
  bales: [[3.9, 10.4, 0.25], [4.8, 14.7, -0.35], [-0.9, 15.0, 1.3]],
};
// кто на ярмарке, когда и где
const CAST = {
  savva:  { at: H(7), until: H(21.5), spot: [-2.35, 12.9], rot: Math.PI / 2, base: 'idle', via: [[0.3, 15.7], [-2.5, 15.7], [-3.0, 14.4], [-2.95, 13.3]] },   // за прилавок — в обход ящиков
  grisha: { at: H(7.3), until: H(21.5), seat: true, base: 'sit_idle' },
  marya:  { at: H(10.5), until: H(19.5), spot: [2.35, 11.4], look: [3.2, 13.2], base: 'dance', dance: true },
  stepan: { at: H(11.2), until: H(20), spot: [3.2, 13.2], look: [2.35, 11.4], base: 'dance', dance: true },
  mikhey: { at: H(12), until: H(19), spot: [0.2, 11.2], look: [4.6, 12.4], base: 'idle_fold' },
};
const isFair = d => d > 0 && d % 7 === 0;
// на телефоне на ярмарке на одного человека меньше (дед Михей сидит дома)
// список считается один раз в init — без новых массивов каждый кадр
let CAST_KEYS = Object.keys(CAST);
const castKeys = () => CAST_KEYS;

/* ---------------- состояние ---------------- */
const DEF = () => ({
  v: 1, plan: null, req: null, box: null, parcel: null, wish: null, purse: 0, wishGuest: false, last: '',
  rep: { marya: 0, mikhey: 0, stepan: 0 }, given: { marya: 0, mikhey: 0, stepan: 0 }, met: [],
  decor: [], recipes: [], stock: null, yardV: 0,
  stats: { guests: 0, requests: 0, parcels: 0, stars: 0, wishes: 0, fairs: 0, merchants: 0 },
});
export function migrate(S) {
  const d = DEF();
  if (!S.ev || typeof S.ev !== 'object') S.ev = d;
  const e = S.ev;
  for (const k in d) if (e[k] === undefined) e[k] = d[k];
  for (const o of ['rep', 'given', 'stats']) { if (!e[o] || typeof e[o] !== 'object') e[o] = d[o]; for (const k in d[o]) if (!(e[o][k] >= 0)) e[o][k] = 0; }
  for (const a of ['decor', 'recipes', 'met']) if (!Array.isArray(e[a])) e[a] = [];
  e.decor = e.decor.filter(id => DECOR[id]); e.recipes = e.recipes.filter(id => NEW_RECIPES[id]);
  if (e.req && (!ITEMS[e.req.id] || !PEOPLE[e.req.who])) e.req = null;
  if (e.plan && typeof e.plan !== 'object') e.plan = null;
  if (!S.seeds) S.seeds = {};
}
const EV = () => G.S.ev;
const plan = () => (G.S.ev && G.S.ev.plan && G.S.ev.plan.day === G.S.day ? G.S.ev.plan : null);
const g2 = (f, m) => (CH.templateOf((G.S.look || {}).t).sex === 'f' ? f : m);   // обращение к герою

/* =================================================================
   init — до постройки мира: редкие культуры, заказ мест под дорогу и ярмарку
   ================================================================= */
let root = null, ui = {};
export function init(ctx) {
  G = ctx;
  CAST_KEYS = Object.keys(CAST).filter(k => !(G.isTouch && k === 'mikhey'));
  for (const id in RARE) { const r = RARE[id]; G.CROPS[id] = { name: r.name, model: r.model, seed: r.seed, sell: r.sell, grow: r.grow, color: r.color, rare: true }; if (!G.CROP_IDS.includes(id)) G.CROP_IDS.push(id); }
  Object.assign(G.TASKS, {
    ask:  { t: () => 'Просьба соседа', n: () => 1 },
    fair: { t: () => 'Заглянуть на ярмарку', n: () => 1 },
  });
  // деревья, камни и кусты не растут на дороге и на ярмарке
  const pts = densify(ROAD, 2);
  for (const [x, z] of pts) { const r = Math.hypot(x, z); RESERVED.push({ x, z, r: r > 30 ? 1.7 : r > 16.5 ? 1.5 : 1.2 }); }
  RESERVED.push({ x: 1.1, z: 12.7, hw: 4.6, hd: 4.3 });                 // ярмарка
  RESERVED.push({ x: MERCH.x - 0.3, z: MERCH.z + 0.2, r: 1.8 }, { x: MAIL.x, z: MAIL.z, r: 0.9 });
  for (const [x, z] of densify([[3, 3], ...HOME], 2)) RESERVED.push({ x, z, r: 0.9 });
  for (const [x, z] of densify(ROAD, 0.8)) if (Math.hypot(x, z) < 31) G.avoid.push({ x, z, r: 1.05 });   // и трава
  Object.assign(DISHES, PR.eventDishes());   // ужин за столом: оладьи, пирожки, лепёшки, компот — своя подача
  // [fix:content] подарки-украшения — виды двора (yard.js): ставит игрок; места событий для расстановки закрыты
  Object.assign(Y.YARD, {
    evscarecrow: { name: DECOR.scarecrow.name, sub: 'подарок соседа: рубаха в клетку, соломенная шляпа', gift: true, make: () => { const g = PR.buildScarecrow(); PR.bakeStatic(g); return g; }, foot: [[0, 0, 0.3]], col: [[0, 0, 0.2]] },
    evbirdhouse: { name: DECOR.birdhouse.name, sub: 'подарок соседа: на столбе, у летка сидит скворец', gift: true, make: giftBirdhouse, foot: [[0, 0, 0.2]], col: [[0, 0, 0.12]] },
    evbarrel:    { name: DECOR.flowerbarrel.name, sub: 'дубовая бочка, полная цветов', gift: true, make: () => PR.buildFlowerBarrel(G.make, G.T), foot: [[0, 0, 0.42]], col: [[0, 0, 0.38]] },
    evsamovar:   { name: DECOR.samovar.name, sub: 'медный самовар и чашка на круглом столике', gift: true, make: samovarTable, foot: [[0, 0, 0.42]], col: [[0, 0, 0.38]] },
  });
  Y.blockers.push(reservedWhy);
  NPC.initNPC({ scene: G.scene, colliders: G.colliders, ui: document.getElementById('ui'), camera: G.camera, P: () => G.P, inside: () => !!(G.IN && G.IN.inside), mode: () => G.mode, playerTemplate: () => G.S && G.S.look && G.S.look.t });
  buildUI();
  window.__hutorEV = DBG;
}
function densify(pts, step) {
  const out = [];
  for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step)); for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); }
  return out;
}

/* =================================================================
   build — после мира: дорога, ящик, посылка, украшения (лениво), модели редких культур
   ================================================================= */
const P = {};    // вещи мира
let houseBench = null;
export function build() {
  root = new THREE.Group(); root.name = 'events'; G.scene.add(root);
  PR.buildRoad(G.scene, ROAD, 0.78);
  // перекрашенные модели редких культур (стадии 1–4 и урожай)
  for (const id in RARE) { const r = RARE[id]; for (const s of ['1', '2', '3', '4', 'Crop']) tintModel(`${r.base}_${s}`, `${r.model}_${s}`, r.tint); }
  // почтовый ящик
  P.mail = PR.buildMailbox(); P.mail.g.position.set(MAIL.x, 0, MAIL.z); P.mail.g.rotation.y = MAIL.rot; root.add(P.mail.g);
  G.colliders.push({ x: MAIL.x, z: MAIL.z, r: 0.18 });
  // точка у ящика — только когда с ним есть дело (просьба «в ящик», благодарность): пустой ящик на развилке не мешает лавке
  P.mailIt = { id: 'evMail', x: MAIL.x + 0.55, z: MAIL.z, r: 1.3, face: { x: MAIL.x, z: MAIL.z }, stand: 0.75, label: mailLabel, ok: mailOk, act: mailAct }; P.mailOn = false;
  // посылка и кошелёк — у крыльца
  const HS = G.HOUSE, K = G.K;
  P.parcelAt = { x: HS.x - 1.05, z: HS.z + 1.09 * K + 0.85 };
  P.purseAt = { x: HS.x + 0.75, z: HS.z + 1.09 * K + 0.32 };   // на краю крыльца, справа от двери
  P.parcel = PR.buildParcel(); P.parcel.g.position.set(P.parcelAt.x, 0, P.parcelAt.z); P.parcel.g.rotation.y = 0.35; P.parcel.g.visible = false; root.add(P.parcel.g);
  P.purse = PR.buildPurse(); P.purse.position.set(P.purseAt.x, 0, P.purseAt.z); P.purse.visible = false; root.add(P.purse);
  // точки взаимодействия — только пока вещь лежит (propsSync), иначе заслоняли бы дверь дома
  P.parcelIt = { id: 'evParcel', x: P.parcelAt.x, z: P.parcelAt.z, r: 1.2, face: P.parcelAt, stand: 0.75,
    label: () => EV().parcel ? `Открыть посылку: ${EV().parcel.from}` : 'Посылка', ok: () => !!EV().parcel && !P.parcelBusy, act: openParcel };
  P.purseIt = { id: 'evPurse', x: P.purseAt.x, z: P.purseAt.z, r: 1.0, face: P.purseAt, stand: 0.6,
    label: () => 'Поднять кошелёк', ok: () => EV().purse > 0, act: takePurse };
  // лавочка у дома — сюда садятся гости
  const bx = HS.x + 0.78 * K + 0.5, bz = HS.z + 0.6;
  for (const o of G.scene.children) { const c = o.children && o.children[0]; if (o.isGroup && c && c.name === 'Bench_2' && Math.hypot(o.position.x - bx, o.position.z - bz) < 1.5) { houseBench = o; break; } }
  P.seat = seatOf(houseBench, Math.PI / 2) || { x: bx, z: bz, y: 0.47, rot: Math.PI / 2 };
  // светлячки тёплых ночей и падающая звезда
  P.flies = PR.buildFireflySwarm(G.scene, [{ x: 12, z: 10, r: 7 }, { x: 2, z: 13, r: 6 }, { x: -17.5, z: 9.5, r: 6 }, { x: 18, z: 0, r: 8 }, { x: -6, z: 14, r: 7 }, { x: 4, z: 24, r: 6 }], G.isTouch ? 130 : 260);
  P.star = PR.buildShootingStar(G.scene);
  P.acc = SND.makeAccordion();
}
// сиденье скамьи: середина, высота, куда смотрит сидящий (если у скамьи нет спинки — face)
function seatOf(o, face) {
  if (!o || !G.benchSeat) return null;
  const b = G.benchSeat(o), ry = o.rotation.y;
  const x = o.position.x + b.cz * Math.sin(ry), z = o.position.z + b.cz * Math.cos(ry);
  const rot = b.dir ? ry + (b.dir < 0 ? Math.PI : 0) : face;
  return { x, z, y: o.position.y + b.seatY, rot };
}
const tintCache = new Map();
function tintModel(src, dst, map) {
  const t = G.T[src]; if (!t || G.T[dst]) return;
  const obj = t.obj.clone(true);
  const sw = mt => { const c = map[mt.name]; if (!c) return mt; const key = mt.uuid + c; if (!tintCache.has(key)) { const n = mt.clone(); n.color.set(c); if (dst.includes('Gold')) { n.metalness = 0.35; n.roughness = 0.4; n.userData.keepStyle = true; } tintCache.set(key, n); } return tintCache.get(key); };
  obj.traverse(m => { if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map(sw) : sw(m.material); });
  G.T[dst] = { ...t, obj };
}

/* ---------------- украшения двора (строятся при получении) ---------------- */
const decorObj = {};
function decorBuild(id) {
  if (decorObj[id]) return decorObj[id];
  const HS = G.HOUSE, K = G.K; let o = null;
  // [fix:content] пугало, скворечник, бочка и самовар — теперь вещи двора (yard.js): см. giftBirdhouse, samovarTable
  if (id === 'porchlights') {
    const LP = { x: HS.x + 1.6, z: HS.z + 0.86 * K + 1.1 }, fz = HS.z + 0.86 * K, px = HS.x - 1.75, pz = HS.z + 0.86 * K + 1.15;
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 2.55, 6), PR.MAT('#5a4029')); pole.position.set(px, 1.27, pz); pole.castShadow = true; g.add(pole);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const sl = PR.buildStringLights([V(HS.x - 0.78 * K + 0.1, 2.85, fz + 0.05), V(px, 2.5, pz), V(LP.x, 2.45, LP.z), V(HS.x + 0.78 * K - 0.1, 2.85, fz + 0.05)], 0.3);
    g.add(sl.g); o = { g, lights: sl, col: { x: px, z: pz, r: 0.1 } };
  } else if (id === 'weathervane') {
    const house = G.scene.children.find(c => c.isGroup && c.children[0] && c.children[0].name === 'House_1');
    let top = new THREE.Vector3(HS.x, 10.5, HS.z);
    if (house) { // самая высокая точка кровли (по вершинам черепицы)
      house.updateMatrixWorld(true); const v = new THREE.Vector3(); let best = -1e9, sx = 0, sz = 0, n = 0;
      house.traverse(m => {
        if (!m.isMesh) return; const mats = [].concat(m.material), geo = m.geometry, p = geo.attributes.position, idx = geo.index;
        const roof = new Set();
        if (!geo.groups.length) { if (/^RoofTiles/.test(mats[0].name)) for (let i = 0; i < p.count; i++) roof.add(i); }
        else for (const q of geo.groups) { const mt = mats[q.materialIndex]; if (mt && /^RoofTiles/.test(mt.name)) for (let k = q.start; k < Math.min(q.start + q.count, idx ? idx.count : p.count); k++) roof.add(idx ? idx.getX(k) : k); }
        for (const i of roof) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y > best + 0.05) { best = v.y; sx = v.x; sz = v.z; n = 1; } else if (v.y > best - 0.05) { sx += v.x; sz += v.z; n++; } }
      });
      if (n) top.set(sx / n, best, sz / n);
    }
    o = { g: PR.buildWeathervane() }; o.g.position.copy(top).add(new THREE.Vector3(0, -0.05, 0)); o.g.scale.setScalar(1.25);
  }
  if (!o) return null;
  if (!o.g.userData.baked) PR.bakeStatic(o.g);   // детали украшения — в один-два меша
  root.add(o.g); decorObj[id] = o;
  if (o.col) G.colliders.push(o.col);
  return o;
}
// [fix:content] вещи двора из подарков (yard.js)
function samovarTable() {
  const g = new THREE.Group(), wood = PR.MAT('#6e4b2e');
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 16), PR.MAT('#8a5f38')); top.position.y = 0.68; top.castShadow = top.receiveShadow = true; g.add(top);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.66, 8), wood); leg.position.y = 0.33; leg.castShadow = true; g.add(leg);
  const sv = PR.buildSamovar(); sv.position.y = 0.7; sv.scale.setScalar(0.8); g.add(sv);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.06, 10), PR.MAT('#f4f1e8', { flat: false })); cup.position.set(0.2, 0.73, 0.12); g.add(cup);
  PR.bakeStatic(g); return g;
}
// скворечник соседа: крупнее (как стоял раньше); скворец — для yard.js (bird — показать днём, inner — вертится и прыгает)
function giftBirdhouse() {
  const g = new THREE.Group(), b = PR.buildBirdhouse(); b.scale.setScalar(1.25); g.add(b);
  const bird = b.userData.bird, inner = new THREE.Group(); while (bird.children.length) inner.add(bird.children[0]); bird.add(inner);
  g.userData.bird = bird; g.userData.inner = inner;
  return g;
}
// куда украшения двора ставить нельзя: тут бывают ярмарка, дорога, гости, коробейник, ящик, посылки (yard.js check)
const segD = (ax, az, bx, bz, x, z) => { const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1, t = clamp(((x - ax) * vx + (z - az) * vz) / l2, 0, 1); return Math.hypot(x - ax - vx * t, z - az - vz * t); };
const nearPath = (pts, x, z, d) => { for (let i = 1; i < pts.length; i++) if (segD(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], x, z) < d) return true; return false; };
export function reservedWhy(x, z, r = 0) {
  if (Math.abs(x - 1.1) < 4.6 + r && Math.abs(z - 12.7) < 4.3 + r) return 'здесь бывает ярмарка';
  if (nearPath(ROAD, x, z, 0.66 + r)) return 'это дорога';
  if (nearPath([[3, 3], ...HOME], x, z, 0.35 + r)) return 'тут ходят гости к лавочке';
  if (Math.hypot(x - MERCH.x, z - MERCH.z) < 1.5 + r) return 'здесь раскладывает товар коробейник';
  if (Math.hypot(x - MAIL.x, z - MAIL.z) < 0.55 + r) return 'тут почтовый ящик';
  for (const p of [P.parcelAt, P.purseAt]) if (p && Math.hypot(x - p.x, z - p.z) < 0.45 + r) return 'сюда приносят посылки';
  const HS = G.HOUSE, K = G.K; if (HS && Math.hypot(x - (HS.x - 1.75), z - (HS.z + 0.86 * K + 1.15)) < 0.25 + r) return 'тут столб для огоньков у крыльца';
  return '';
}
// [fix:content] один раз для старых сохранений: подарки, что стояли на своих местах, — в расставленные (yard.js),
// а украшения двора с мест ярмарки, дороги и других событий — в запас
let yardFixDone = false;
function yardMigrate() {
  const ev = EV(), c = G.S.craft; yardFixDone = true;
  if (!c || !Array.isArray(c.yard) || ev.yardV >= 1) return;
  const moved = [], stored = [], nofit = [];
  for (const rec of [...c.yard]) {
    const f = Y.footOf(rec.id); let why = '';
    for (const [lx, lz, fr] of f) { const px = rec.x + lx * Math.cos(rec.r || 0) + lz * Math.sin(rec.r || 0), pz = rec.z - lx * Math.sin(rec.r || 0) + lz * Math.cos(rec.r || 0); why = why || reservedWhy(px, pz, fr); }
    if (why) { Y.unplace(rec); stored.push(Y.YARD[rec.id] ? Y.YARD[rec.id].name : rec.id); }
  }
  for (const id of ev.decor) {
    if (!isYardGift(id)) continue;
    const y = DECOR[id].yard, sp = OLD_SPOT[id] ? OLD_SPOT[id]() : [];
    // [fix:content] прежнее место бывает занято камнем или деревом (их раскладка своя при каждой загрузке) — ищем рядом, до 2 м
    const s0 = sp[0]; if (s0) for (const rr of [0.5, 0.9, 1.4, 2]) for (let k = 0; k < 8; k++) sp.push({ x: s0.x + Math.cos(k * Math.PI / 4) * rr, z: s0.z + Math.sin(k * Math.PI / 4) * rr, r: s0.r });
    if (Y.autoPlace(y, sp)) moved.push(DECOR[id].name);
    else { c.inv[y] = (c.inv[y] || 0) + 1; nofit.push(DECOR[id].name); }
  }
  ev.yardV = 1;
  if (moved.length || stored.length || nofit.length) {
    G.info('Украшения двора', `<p>Подарки соседей теперь можно переставлять, как и украшения из лавки: лавка → «Двор» или кнопка «Украшения» на поясе.</p>${moved.length ? `<p>Стоят на прежних местах (или совсем рядом): ${moved.join(', ')}.</p>` : ''}${stored.length ? `<p>Убраны в запас (тут бывают ярмарка, дорога или гости): ${stored.join(', ')}.</p>` : ''}${nofit.length ? `<p>Ждут в запасе — у прежнего места не нашлось свободного уголка: ${nofit.join(', ')}.</p>` : ''}`);
    G.updateBar(); G.save();
  }
}
function syncDecor() {
  const have = EV().decor;
  for (const id in DECOR) {
    if (isYardGift(id)) continue;   // [fix:content] вещи двора ставит yard.js
    const on = have.includes(id);
    if (on) { const o = decorBuild(id); if (o) o.g.visible = true; }
    else if (decorObj[id]) decorObj[id].g.visible = false;
    const o = decorObj[id]; if (o && o.col) { const i = G.colliders.indexOf(o.col); if (on && i < 0) G.colliders.push(o.col); if (!on && i >= 0) G.colliders.splice(i, 1); }
  }
  if (G.shadowCache) G.shadowCache.invalidate();
}
function syncRecipes() {
  for (const id in NEW_RECIPES) { if (EV().recipes.includes(id)) RECIPES[id] = NEW_RECIPES[id]; else delete RECIPES[id]; }
}

/* ---------------- ярмарка: вещи строятся в первый ярмарочный день ---------------- */
let fair = null;
function fairBuild() {
  if (fair) return fair;
  const F = FAIR, top = (x, z, y = 3.1) => [x, y, z];
  const A = F.arch, sp = [
    [top(...F.posts[0], 3.05), top(...F.posts[1], 3.2), 0.6],
    [top(...F.posts[0], 3.05), top(...F.posts[2], 3.05), 0.45],
    [top(...F.posts[1], 3.2), top(...F.posts[3], 3.2), 0.45],
    [top(...F.posts[2], 3.05), top(A.a[0], A.a[1], 3.55), 0.4],
    [top(...F.posts[3], 3.2), top(A.b[0], A.b[1], 3.55), 0.4],
    [top(...F.posts[0], 3.05), top(F.stall.x + 0.55, F.stall.z - 1.2, 2.5), 0.25],
  ];
  const f = PR.buildFair({ posts: F.posts, spans: sp, arch: A, stall: F.stall, table: F.table, bales: F.bales }, { make: G.make, T: G.T });
  root.add(f.g);
  // скамья гармониста
  const bench = G.make('Bench_1', { s: G.K, x: F.bench.x, z: F.bench.z, r: F.bench.r, noAdd: true }); f.g.add(bench); f.g.updateMatrixWorld(true);
  f.seat = seatOf(bench, -Math.PI / 2) || { x: F.bench.x, z: F.bench.z, y: 0.5, rot: -Math.PI / 2 };
  f.baked = PR.bakeStatic(f.g);   // ~80 деталей → полтора десятка мешей
  f.cols = [...F.posts.map(([x, z]) => ({ x, z, r: 0.12 })), { x: A.a[0], z: A.a[1], r: 0.15 }, { x: A.b[0], z: A.b[1], r: 0.15 },
    { x: F.stall.x, z: F.stall.z, r: 1.0 }, { x: F.stall.x, z: F.stall.z - 1.3, r: 0.5 }, { x: F.stall.x, z: F.stall.z + 1.4, r: 0.5 },
    { x: F.table.x - 0.45, z: F.table.z, r: 0.45 }, { x: F.table.x + 0.45, z: F.table.z, r: 0.45 },
    { x: F.bench.x, z: F.bench.z - 0.55, r: 0.35 }, { x: F.bench.x, z: F.bench.z + 0.55, r: 0.35 },
    ...F.bales.map(([x, z]) => ({ x, z, r: 0.5 }))];
  f.acc = PR.buildAccordion(); f.acc.g.visible = false; root.add(f.acc.g);
  f.g.visible = false;
  fair = f; return f;
}
// [fix:core] скрытые образцы для прекомпайла шейдеров при загрузке (warm.js): реквизит ярмарки, вещи купца, сосед
export function warmRoots() { fairBuild(); packEnsure(); return [fair.g, fair.acc.g, P.pack.back, P.pack.ground, NPC.shaderSample(), ...decorSamples()]; }
// [fix:core] образцы украшений-подарков (как в decorBuild, но не в сцене): бочка с цветами и пугало иначе собирали шейдеры в момент подарка и ещё раз в сумерках
const decorSamples = () => [PR.buildFlowerBarrel(G.make, G.T), PR.buildScarecrow(), PR.buildBirdhouse(), PR.buildWeathervane()].map(g => { if (!g.userData.baked) PR.bakeStatic(g); g.visible = false; return g; });
function fairShow(on) {
  if (!on && !fair) return;
  const f = fairBuild();
  if (f.g.visible === on) return;
  f.g.visible = on;
  for (const c of f.cols) { const i = G.colliders.indexOf(c); if (on && i < 0) G.colliders.push(c); if (!on && i >= 0) G.colliders.splice(i, 1); }
  if (G.shadowCache) G.shadowCache.invalidate();
}
// дело «Заглянуть на ярмарку» (если дня ещё не закрыты все дела — чтобы не было второго бонуса)
function fairTask() {
  const p = plan(), T = G.S.tasks;
  if (p && p.fair && T && T.length && !T.some(t => t.k === 'fair') && !T.every(t => t.c >= t.n)) { T.push({ k: 'fair', n: 1, c: 0, text: 'Заглянуть на ярмарку у лавки' }); G.renderTasks(); }
}
// в ярмарочный день в лавке всё дороже на четверть.
// Обычную цену запоминаем заново при каждом включении (sell0 живёт только в ярмарочный день),
// а возвращаем, только если цену за день никто не трогал (sell === sellF): если другой модуль
// переписал .sell, его цена остаётся. При слиянии веток лучше завести общий множитель цены.
let boosted = false;
function boost(on) {
  if (on === boosted) return; boosted = on;
  for (const tab of [G.CROPS, G.PRODUCTS]) for (const id in tab) {
    const c = tab[id]; if (typeof c.sell !== 'number') continue;
    if (on) { c.sell0 = c.sell; c.sell = c.sellF = Math.round(c.sell * 1.25); }
    else { if (c.sellF !== undefined && c.sell === c.sellF) c.sell = c.sell0; delete c.sell0; delete c.sellF; }
  }
}
const baseSell = c => (boosted && c.sellF !== undefined && c.sell === c.sellF ? c.sell0 : c.sell);

/* =================================================================
   день: план, утро, загрузка
   ================================================================= */
function pickNeighbor(exclude) {
  const ev = EV(), list = NEIGHBORS.filter(w => w !== exclude);
  const w = list.map(id => (ev.met.includes(id) ? 1 : 2.2) * (id === ev.last ? 0.35 : 1));
  let s = w.reduce((a, b) => a + b, 0) * Math.random();
  for (let i = 0; i < list.length; i++) { s -= w[i]; if (s <= 0) return list[i]; }
  return list[0];
}
function planDay() {
  const S = G.S, ev = EV(), d = S.day, rainy = S.rain > 0;
  // [fix:content] дождь и гроза — по прогнозу на день (S.wx, seasons.js), а не только тот, что идёт в 6:00;
  // светлячки — только тёплыми ночами: летом чаще, в конце весны и начале осени реже, зимой и поздней осенью — нет
  const wx = S.wx || {}, wet = rainy || wx.k === 'rain' || wx.k === 'storm', sea = season(S);
  const warm = !sea || sea.s === 1 || (sea.s === 0 && sea.d >= 3) || (sea.s === 2 && sea.d < 3);
  const p = { day: d, fair: isFair(d), visit: null, merchant: null, cast: {}, star: !rainy && Math.random() < 0.5, flies: !rainy && warm && Math.random() < (sea && sea.s !== 1 ? 0.16 : 0.32), starN: 0, starAt: 0 };
  if (!ev.met.includes('marya') && d <= 2) p.visit = { who: 'marya', at: H(d === 1 ? 10.4 : 9), st: 'plan', welcome: true };
  else if (!p.fair) {
    if (ev.wishGuest || (d >= 2 && !ev.req && Math.random() < (wet ? 0.3 : 0.62))) { const who = pickNeighbor(); p.visit = { who, at: H(rand(8.5, 13.5)), st: 'plan', gift: !!ev.wishGuest }; }
    if (d >= 3 && !wet && (Math.random() < 0.3 || (ev.stats.merchants === 0 && d >= 5))) p.merchant = { at: H(rand(10, 14.5)), st: 'plan' };
  }
  if (p.fair) for (const k of castKeys()) p.cast[k] = 'plan';
  ev.wishGuest = false;
  ev.plan = p; ev.stock = null;
  return p;
}
let needRestore = true;
export function applyState() {
  if (!G.S.ev) migrate(G.S);
  syncRecipes(); syncDecor();
  NPC.removeAll(); clearTalk(); stopMusic(); hint(false); packHide(); P.parcelBusy = false; gen++;
  if (!plan() && !isGuest()) planDay();   // [fix:coop] план дня — у хозяина
  const p = plan(), fairOn = !!(p && p.fair);
  boost(fairOn); fairShow(fairOn);
  if (!isGuest()) { fairTask(); if (EV().req) addAskTask(); }   // [fix:coop] дела гостю приходят от хозяина
  propsSync();
  needRestore = true;   // людей расставим в первом кадре (и в меню, на фоне)
  yardFixDone = false;   // [fix:content] перенос подарков в украшения двора — в первом кадре игры (после yard.js)
}
// утро: вызывается из sleep() после newTasks(); возвращает строку для утренней сводки
export function newDay() {
  const S = G.S, ev = EV(), notes = [];
  NPC.removeAll(); clearTalk(); stopMusic(); hint(false); packHide(); P.parcelBusy = false; gen++;
  // просьба: отнесли в ящик — утром благодарность; не успели — уже не надо
  if (ev.req) {
    const r = ev.req, p = PEOPLE[r.who];
    if (r.where === 'npc' && !r.delivered) { r.where = 'box'; r.until = S.day; }   // лёг спать, пока сосед ждал, — просьба переходит в ящик
    if (r.delivered) { ev.box = { who: r.who, coins: r.coins, gift: takeSpecial(r.who) }; ev.req = null; notes.push(`В почтовом ящике у дороги — благодарность от ${p.gen}.`); }
    else if (r.until < S.day) { notes.push(`${p.short} справил${p.f ? 'ась' : 'ся'} без тебя — просьба больше не нужна.`); ev.req = null; }
  }
  // желание падающей звезды
  if (ev.wish) {
    const k = ev.wish.k; ev.wish = null;
    if (k === 'harvest') { let n = 0; S.bed.forEach((b, i) => { if (i < S.beds && b.c && b.st < 3 && !b.w) { b.w = true; G.X.watered(b); G.refreshBed(i); n++; } }); notes.push(n ? 'Ночью выпала обильная роса — все грядки политы. Звезда не обманула!' : 'Ночью выпала обильная роса. Посади что-нибудь — земля сегодня добрая.'); }
    else if (k === 'coins') { ev.purse = round5(rand(35, 60)); notes.push('У крыльца что-то поблёскивает…'); }
    else if (k === 'guest') { ev.wishGuest = true; }
  }
  const p = planDay();
  if (p.visit && p.visit.gift) notes.push('Говорят, сегодня к тебе собирается гость с подарком.');
  if (p.fair) {
    notes.push('Сегодня у лавки <b>ярмарка</b>! Купец с редкими товарами, гармонист, а в лавке всё дороже на четверть.'); ev.stats.fairs++; fairTask();
    const k = (S.wx || {}).k;   // [fix:content] ярмарка и погода
    if (k === 'storm') notes.push('Обещают грозу — в грозу ярмарка свернётся, а в лавке цены всё равно ярмарочные весь день.');
    else if (k === 'rain') notes.push('Обещают дождь — в дождь гармонист отдыхает, а как перестанет, снова заиграет.');
    else if (k === 'snow') notes.push('Обещают снег — ярмарка будет уютной: гармонист обещал играть погромче, чтобы никто не замёрз.');
  }
  else if (isFair(S.day + 1)) notes.push('Завтра у лавки ярмарка — прибереги урожай, продашь дороже.');
  if (p.merchant && Math.random() < 0.6) notes.push('Говорят, по дороге идёт коробейник — может, и к тебе заглянет.');
  // посылка от родни
  if (S.day >= 3 && !ev.parcel && !p.fair && Math.random() < 0.24) { ev.parcel = makeParcel(); notes.push(`Почтальон оставил у крыльца посылку от ${ev.parcel.fromGen}.`); }
  if (ev.req) addAskTask();
  boost(!!p.fair); fairShow(!!p.fair); propsSync();
  needRestore = true;
  ev.morn = { d: S.day, t: notes.map(s => String(s).replace(/<[^>]*>/g, '').replace(/[<>"'`\\]/g, '').slice(0, 160)) };   // [fix4:coop2] новости дня простым текстом — и гостю в утреннюю сводку (coop.js morning)
  return notes.length ? `<p>${notes.join(' ')}</p>` : '';
}
// люди — по плану и часам (после загрузки или в первом кадре)
// поколение людей: всё, что «в пути» из прошлой расстановки (загрузка шаблона ещё шла), при появлении уходит
let gen = 0;
function restore() {
  needRestore = false; gen++;
  NPC.removeAll(); clearTalk();
  if (isGuest()) return;   // [fix:coop] гость: люди придут по плану хозяина (follow)
  const p = plan(); if (!p) return;
  const m = G.S.min, v = p.visit, mc = p.merchant;
  if (v) {
    if (v.st === 'loading') v.st = 'plan';
    if (['come', 'wait'].includes(v.st)) { if (m < visitEnd(v)) spawnVisitor(v, true); else v.st = 'done'; }
    else if (['leave', 'thanked', 'declined'].includes(v.st)) v.st = 'done';
  }
  if (mc) {
    if (mc.st === 'loading') mc.st = 'plan';
    if (['come', 'here'].includes(mc.st)) { if (m < (mc.until || 0)) spawnMerchant(mc, true); else mc.st = 'done'; }
    else if (mc.st === 'leave') mc.st = 'done';
  }
  if (p.fair) for (const k of castKeys()) {
    const c = CAST[k];
    if (m >= c.until || ['leave', 'done'].includes(p.cast[k])) p.cast[k] = 'done';   // [fix:content] ушедшие раньше срока (от грозы) после загрузки не возвращаются
    else if ((m >= c.at + 40 || ['come', 'here'].includes(p.cast[k])) && wxNow() !== 'storm') { p.cast[k] = 'plan'; spawnCast(k, true); }   // [fix:content] в грозу на ярмарке никого
    else p.cast[k] = 'plan';
  }
}

/* =================================================================
   кадр
   ================================================================= */
const _v = new THREE.Vector3();
let fliesToast = false;
export function update(dt, gdt) {
  const S = G.S; if (!S || !S.ev || !root) return;
  const play = G.mode === 'play' || keepRunning(G.mode);   // [fix:coop] в игре вместе пауза мир не останавливает
  if (talking && !ui.dlg.classList.contains('show')) closeDlg();   // окно закрыли мимо кнопок (Esc, выход в меню)
  if (needRestore) restore();
  if (play && !yardFixDone && !isGuest()) yardMigrate();   // [fix:content] старые сохранения: подарки — в расставленные украшения двора
  if (!plan() && play && !isGuest()) { planDay(); boost(!!plan().fair); fairShow(!!plan().fair); fairTask(); }   // день сменился мимо сна (страховка) [fix:coop] у гостя план — от хозяина
  const p = plan();
  if (play && p) { runTimers(dt); if (isGuest()) follow(p, dt); else timeline(p, dt); starLogic(isGuest() ? myStar(p) : p, dt); }   // [fix:coop]
  NPC.update(dt);
  for (const n of NPC.LIST) if (n.inter) { n.inter.face.x = n.g.position.x; n.inter.face.z = n.g.position.z; }
  // вещи
  const night = G.ENV ? (G.ENV.night || 0) : 0;
  P.mail.update(dt); P.parcel.update(dt);
  const mOn = mailActive(); if (mOn !== P.mailOn) { P.mailOn = mOn; const i = G.inter.indexOf(P.mailIt); if (mOn && i < 0) G.inter.push(P.mailIt); else if (!mOn && i >= 0) G.inter.splice(i, 1); }
  if (fair && fair.g.visible) fair.update(dt, night);
  const pl = decorObj.porchlights; if (pl && pl.g.visible) pl.lights.update(night);
  const vane = decorObj.weathervane; if (vane && vane.g.visible) vane.g.userData.top && (vane.g.userData.top.rotation.y = 0.8 + Math.sin(G.windU.value * 0.13) * 0.9 + Math.sin(G.windU.value * 0.71) * 0.12);
  // светлячки тёплой ночи
  const fop = p && p.flies && !(S.rain > 0) && !(G.IN && G.IN.inside) && wxNow(S) !== 'snow' ? smooth(0.4, 0.85, night) * (G.ENV && G.ENV.bugK != null ? G.ENV.bugK : 1) : 0;   // [fix:content] bugK: зимой и поздней осенью светлячков нет (seasons.js)
  P.flies.m.visible = fop > 0.01;
  if (P.flies.m.visible) { P.flies.u.uOp.value = fop; P.flies.u.uTime.value += dt; P.flies.u.uScale.value = G.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(G.camera.fov) / 2)); }
  if (play && fop > 0.6 && !fliesToast) { fliesToast = true; G.toast('Тёплая ночь: светлячков сегодня — видимо-невидимо'); }
  if (fop === 0 && night < 0.2) fliesToast = false;
  P.star.update(dt, G.camera);
  if (play) musicLogic(dt); else P.acc.set(false);
  if (hintT > 0) { hintT -= dt; if (hintT <= 0) hint(false); }
}

/* ---------------- отложенные дела людей: по часам игры, а не браузера (пауза, отладочный шаг) ---------------- */
const timers = [];
const later = (sec, fn) => timers.push({ t: sec, fn });
function runTimers(dt) { for (let i = timers.length - 1; i >= 0; i--) { const k = timers[i]; if ((k.t -= dt) <= 0) { timers.splice(i, 1); k.fn(); } } }

/* ---------------- расписание ---------------- */
function timeline(p, dt) {
  const m = G.S.min;
  const v = p.visit;
  if (v) {
    // выходят заранее: дорога из села через лес — около полутора игровых часов
    if (v.st === 'plan') { if (m >= v.at - 160 && !v.pre) { v.pre = 1; NPC.preload(PEOPLE[v.who]); } if (m >= v.at - 120 && (v.welcome || v.gift || !wetNow())) spawnVisitor(v, false); else if (m >= visitEnd(v)) v.st = 'done'; }   // [fix:content] в дождь и грозу не выходят
    visitLogic(v, dt, m);
  }
  const mc = p.merchant;
  if (mc) {
    if (mc.st === 'plan') { if (m >= mc.at - 110 && !mc.pre) { mc.pre = 1; NPC.preload(PEOPLE.yakov); } if (m >= mc.at - 70 && !wetNow()) spawnMerchant(mc, false); }   // [fix:content] в дождь коробейник не идёт
    merchantLogic(mc, dt, m);
  }
  if (p.fair) for (const k of castKeys()) {
    const c = CAST[k], st = p.cast[k];
    if (st === 'plan' && m >= c.at - 40 && !c.pre) { c.pre = 1; NPC.preload(PEOPLE[k]); }
    if (st === 'plan' && m >= c.at && m < c.until && wxNow() !== 'storm') spawnCast(k, false);   // [fix:content] в грозу на ярмарку не идут
    castLogic(k, dt, m);
  }
}
const visitEnd = v => (v.accepted ? H(18) : Math.max(v.at + 330, H(16.5)));
// [fix:content] сейчас дождь или гроза (seasons.js) — гости уходят домой, коробейник сворачивается, гармонь молчит
const wetNow = () => { const w = wxNow(); return w === 'rain' || w === 'storm'; };
// [fix:coop] гость: люди приходят и уходят по плану хозяина (st в S.ev.plan) — без своих случайностей и своих часов
const ON_VISIT = ['loading', 'come', 'wait', 'thanked', 'declined'], ON_HERE = ['loading', 'come', 'here'], spawning = {};
function follow(p, dt) {
  const m = G.S.min, v = p.visit, mc = p.merchant;
  if (v && PEOPLE[v.who]) {
    let n = actors.visit;
    if (n && n.def.id !== v.who) { untalk(n); NPC.remove(n); actors.visit = n = null; }   // план переписан (запись та же, другой сосед) — прежнего убираем
    if (ON_VISIT.includes(v.st)) { if (!n && !spawning.visit) spawnVisitor(v, v.st !== 'loading' && v.st !== 'come'); }
    else if (n && !n._away) byeVisit(v);   // [fix4:coop2] с теми же словами, что у хозяина
    visitLogic(v, dt, m);
  }
  if (mc) {
    const n = actors.merchant;
    if (ON_HERE.includes(mc.st)) { if (!n && !spawning.merchant) spawnMerchant(mc, mc.st === 'here'); }
    else if (n && !n._away) merchantLeave(mc, n);
    merchantLogic(mc, dt, m);
  }
  if (p.fair && p.cast) for (const k of castKeys()) {
    const st = p.cast[k], n = actors[k];
    if (ON_HERE.includes(st)) { if (!n && !spawning[k]) spawnCast(k, st === 'here'); }
    else if (n && !n._away) castLeave(k, n);
    castLogic(k, dt, m);
  }
}
// [fix:coop] гость: падающие звёзды у каждого свои (их ждут, подняв взгляд), счёт и время — не в общем плане
const gStar = { day: -1, star: false, starN: 0, starAt: 0, starHint: false };
function myStar(p) { if (gStar.day !== G.S.day) Object.assign(gStar, { day: G.S.day, starN: 0, starAt: 0, starHint: false }); gStar.star = p.star; return gStar; }

/* ---------------- гость-сосед ---------------- */
const actors = {};    // кто сейчас на хуторе: ключ → npc
async function spawnVisitor(v, already) {
  const def = PEOPLE[v.who], lead = !isGuest(); if (lead) v.st = 'loading'; else spawning.visit = true;   // [fix:coop] st пишет только хозяин
  const my = gen;
  let n; try { n = await NPC.spawn(def, ...(already ? [P.seat.x, P.seat.z] : ROAD[0])); } catch (e) { if (lead) v.st = 'done'; spawning.visit = false; return; }
  spawning.visit = false;
  if (my !== gen || plan() !== G.S.ev.plan || G.S.ev.plan.visit !== v) { NPC.remove(n); return; }
  actors.visit = n; talkable(n, () => talkVisitor(v));
  if (lead && !v.req && !v.welcome && !v.gift) v.req = makeRequest(v.who);
  if (lead && v.gift && !v.gv) v.gv = wishGift(v.who);   // [fix:coop] подарок по желанию решает хозяин, один на всех
  if (already) { NPC.placeSitting(n, P.seat); if (lead) v.st = 'wait'; return; }
  if (lead) v.st = 'come';
  NPC.goSit(n, [...ROAD.slice(1), ...HOME], P.seat, () => {
    if (lead) v.st = 'wait';
    const pl = G.P && G.P.g.position, far = !pl || Math.hypot(pl.x - n.g.position.x, pl.z - n.g.position.z) > 9;
    if (far) G.toast(`${def.name} ${def.f ? 'зашла' : 'зашёл'} в гости — ждёт на лавочке у дома`);
    SND.chime('guest');
  });
}
function visitLogic(v, dt, m) {
  const n = actors.visit; if (!n || n.dead) return;
  const def = PEOPLE[v.who], pl = G.P && G.P.g.position;
  const d = pl ? Math.hypot(pl.x - n.g.position.x, pl.z - n.g.position.z) : 99;
  // увидел героя — помахал и поздоровался
  if (!n._gr && d < 9 && (v.st === 'come' || v.st === 'wait') && !(G.IN && G.IN.inside)) {   // [fix:coop] здоровается с каждым игроком; таймеры — у человека (n), а не в общем S
    n._gr = 1; NPC.wave(n, 2.4); NPC.say(n, greetLine(v), 4);
  }
  if (v.st === 'wait') {
    // скучает на лавочке: иногда что-то говорит, если герой рядом
    if (d < 7 && (n._ch = (n._ch ?? 8) - dt) <= 0) { n._ch = rand(14, 22); if (!talking) NPC.say(n, v.accepted ? pick(['Я тут посижу, подожду', 'Хорошо у тебя, тихо', 'Не торопись, я не спешу']) : pick(['Иди сюда, разговор есть!', 'Подойди-ка, соседушка', 'Есть к тебе просьба небольшая']), 3.2); }
    const wet = !v.welcome && !v.gift && wetNow();   // [fix:content] под дождём на лавке не сидят (кто пришёл с подарком — дождётся)
    if ((m >= visitEnd(v) || wet) && !isGuest()) {   // [fix:coop] уходит по часам и погоде хозяина
      v.bye = wet ? 'rain' : 'late';   // [fix4:coop2] почему ушёл — в плане: гость скажет и покажет то же (follow → byeVisit)
      if (v.accepted && EV().req && EV().req.who === v.who) { const r = EV().req; r.where = 'box'; r.until = G.S.day + 1; updateAskTask(); }
      byeVisit(v);
    }
  } else if ((v.st === 'thanked' || v.st === 'declined') && !isGuest()) {   // [fix:coop]
    n._lt = (n._lt ?? v.leaveT ?? 4) - dt;
    if (n._lt <= 0 && !talking) { v.bye = v.st; byeVisit(v); }   // [fix4:coop2]
  }
}
// [fix4:coop2] прощание соседа — одни слова у хозяина и у гостя (причину v.bye пишет хозяин). Ушёл с принятой просьбой — подсказка про ящик
function byeVisit(v) {
  const def = PEOPLE[v.who], b = v.bye, wet = b === 'rain', r = EV().req;
  if (b === 'thanked' || b === 'declined') return leaveVisit(v, b === 'thanked' ? 'Ну, пойду. Спасибо тебе!' : 'Ну, бывай!');
  if (b !== 'rain' && b !== 'late') return leaveVisit(v, '');
  if (v.accepted && r && r.who === v.who) {
    leaveVisit(v, wet ? 'Ой, дождь! Побегу домой. Если что — оставь в почтовом ящике у дороги' : 'Пора мне! Если что — оставь в почтовом ящике у дороги');
    G.toast(`${def.short} ${def.f ? 'ушла' : 'ушёл'} домой${wet ? ' от дождя' : ''}. Просьбу можно оставить в почтовом ящике у дороги до завтрашнего вечера`);
  } else leaveVisit(v, wet ? 'Ой, дождь собирается! Побегу-ка домой, загляну в другой раз' : def.f ? 'Не дождалась… Загляну в другой раз!' : 'Не дождался… Загляну в другой раз!');
}
// уйти назад по своему пути: от ближайшей к человеку точки — к началу дороги
function retreat(n, path, then) {
  const p = n.g.position; let bi = 0, bd = 1e9;
  path.forEach(([x, z], i) => { const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; bi = i; } });
  NPC.walk(n, path.slice(0, bi + 1).reverse(), { then });
}
function leaveVisit(v, line) {
  const n = actors.visit, lead = !isGuest(); if (lead) v.st = 'leave';   // [fix:coop] у гостя — только уход по пришедшему st
  if (!n) { if (lead) v.st = 'done'; return; }
  n._away = 1;
  if (line) NPC.say(n, line, 3.5);
  NPC.wave(n, 1.6);
  later(1.4, () => {
    if (n.dead) return;
    retreat(n, [...ROAD, ...HOME], () => { untalk(n); NPC.remove(n); if (actors.visit === n) actors.visit = null; if (lead) v.st = 'done'; });
  });
}
function greetLine(v) {
  const p = PEOPLE[v.who];
  if (v.welcome) return `Здравствуй, ${g2('соседушка', 'соседушка')}! Я Марья`;
  return pick([`Здравствуй, ${g2('хозяюшка', 'хозяин')}!`, 'Доброго денёчка!', `Эй, ${g2('соседка', 'сосед')}! Это я, ${p.short}`, 'Здорово живёшь!']);
}

/* ---------------- коробейник ---------------- */
async function spawnMerchant(mc, already) {
  const lead = !isGuest(); if (lead) mc.st = 'loading'; else spawning.merchant = true;   // [fix:coop] st пишет только хозяин
  const my = gen;
  let n; try { n = await NPC.spawn(PEOPLE.yakov, ...(already ? [MERCH.x, MERCH.z] : ROAD[0])); } catch (e) { if (lead) mc.st = 'done'; spawning.merchant = false; return; }
  spawning.merchant = false;
  if (my !== gen || plan() !== G.S.ev.plan || G.S.ev.plan.merchant !== mc) { NPC.remove(n); return; }
  actors.merchant = n; talkable(n, () => openTrade('merchant'));
  if (lead) stockOf('merchant');   // [fix:coop] товар раскладывает хозяин — сразу, а не первый открывший
  packEnsure(); P.pack.back.visible = true; P.pack.ground.visible = false;
  if (already) { n.g.rotation.y = MERCH.rot; packDown(); if (lead) mc.st = 'here'; return; }
  if (lead) mc.st = 'come';
  NPC.walk(n, [...ROAD_OUT.slice(1), [1.7, 12], [1.2, 9.6], [MERCH.x, MERCH.z]], { rot: MERCH.rot, then: () => {
    NPC.gesture(n, 'pickup_table', 0.9); later(0.5, packDown);
    if (lead) { mc.st = 'here'; mc.until = Math.min(G.S.min + 300, H(19)); EV().stats.merchants++; }
    NPC.say(n, 'Товары заморские! Подходи, не стесняйся!', 4); NPC.wave(n, 2);
    G.toast('Пришёл коробейник Яков — разложил товар у дороги, возле почтового ящика');
  } });
}
function merchantLogic(mc, dt, m) {
  const n = actors.merchant; if (!n || n.dead) return;
  const pl = G.P && G.P.g.position, d = pl ? Math.hypot(pl.x - n.g.position.x, pl.z - n.g.position.z) : 99;
  if (mc.st === 'here') {
    const lead = !isGuest();   // [fix:coop] уходит по часам хозяина; болтает у каждого своё (n._ch, не в S)
    if (lead && !mc.until) mc.until = Math.min(m + 300, H(19));
    if (lead && wetNow() && mc.until > m) mc.until = m;   // [fix:content] дождь — товар намокнет, сворачивается
    if (d < 9 && (n._ch = (n._ch ?? 3) - dt) <= 0 && !talking) { n._ch = rand(16, 26); NPC.say(n, pick(['Семена заморские, украшения!', 'Подходи, погляди товар!', 'Рецепты, семена, всякая всячина!', 'Для хорошего человека — скидка… в душе']), 3.4); }
    if (lead && m >= mc.until && !talking) merchantLeave(mc, n);
  }
  // короб за спиной (пока идёт)
  if (P.pack && P.pack.back.visible) {
    const b = n._torso || (n._torso = n.inst.obj.getObjectByName('Torso'));
    if (b) { b.getWorldPosition(_v); const ry = n.g.rotation.y; P.pack.back.position.set(_v.x - Math.sin(ry) * 0.24, _v.y - 0.12, _v.z - Math.cos(ry) * 0.24); P.pack.back.rotation.y = ry + Math.PI; }
  }
}
function merchantLeave(mc, n) {   // [fix:coop] у хозяина — по часам, у гостя — когда хозяин увёл (st)
  const lead = !isGuest(); if (lead) mc.st = 'leave';
  n._away = 1; NPC.say(n, 'Ну, пора мне дальше. Бывай!', 3); NPC.gesture(n, 'pickup_table', 0.9); later(0.6, packUp);
  later(1.6, () => { if (n.dead) return; retreat(n, [...ROAD_OUT, [1.7, 12], [1.2, 9.6], [MERCH.x, MERCH.z]], () => { untalk(n); NPC.remove(n); actors.merchant = null; if (lead) mc.st = 'done'; P.pack.back.visible = false; }); });
}
function packEnsure() {
  if (P.pack) return;
  const back = G.make('Backpack', { h: 0.62, noAdd: true }); back.traverse(m => { if (m.isMesh) m.castShadow = false; }); back.visible = false; root.add(back);
  const ground = new THREE.Group(); ground.position.set(MERCH.x, 0, MERCH.z); ground.rotation.y = MERCH.rot; root.add(ground);
  const rugT = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#b5372c'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#e3b341'; g.lineWidth = 6; g.strokeRect(8, 8, 112, 112); g.fillStyle = '#2f5d8a'; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) g.fillRect(24 + i * 20, 24 + j * 20, 20, 20); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.0), new THREE.MeshStandardMaterial({ map: rugT, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(0, 0.015, 0.95); rug.receiveShadow = true; ground.add(rug);
  const put = (name, o) => { if (G.T[name]) ground.add(G.make(name, { ...o, noAdd: true })); };
  put('Backpack', { h: 0.62, x: -0.75, z: 0.25, r: 0.4 });
  put('Bags', { h: 0.3, x: -0.3, z: 1.1, r: 0.5 }); put('Package_1', { h: 0.26, x: 0.25, z: 0.8, r: 2.2 }); put('Pumpkin_Crop', { h: 0.26, x: 0.35, z: 1.25 });
  put('Apple_Crop', { h: 0.13, x: -0.05, z: 0.7 }); put('Apple_Crop', { h: 0.13, x: 0.05, z: 0.62, r: 2 }); put('Pot', { h: 0.22, x: -0.35, z: 0.6 });
  PR.bakeStatic(ground);
  ground.visible = false;
  P.pack = { back, ground, col: { x: MERCH.x + Math.sin(MERCH.rot) * 0.95, z: MERCH.z + Math.cos(MERCH.rot) * 0.95, r: 0.55 } };
}
function packDown() { packEnsure(); P.pack.back.visible = false; P.pack.ground.visible = true; if (!G.colliders.includes(P.pack.col)) G.colliders.push(P.pack.col); if (G.shadowCache) G.shadowCache.invalidate(); }
function packHide() { if (!P.pack) return; P.pack.back.visible = P.pack.ground.visible = false; const i = G.colliders.indexOf(P.pack.col); if (i >= 0) G.colliders.splice(i, 1); }
function packUp() { if (!P.pack) return; P.pack.back.visible = true; P.pack.ground.visible = false; const i = G.colliders.indexOf(P.pack.col); if (i >= 0) G.colliders.splice(i, 1); if (G.shadowCache) G.shadowCache.invalidate(); }

/* ---------------- ярмарка: люди ---------------- */
async function spawnCast(k, already) {
  const p = plan(), c = CAST[k], lead = !isGuest(); if (lead) p.cast[k] = 'loading'; else spawning[k] = true;   // [fix:coop] st пишет только хозяин
  const f = fairBuild();
  const my = gen;
  let n; try { n = await NPC.spawn(PEOPLE[k], ...(already ? (c.spot || [f.seat.x, f.seat.z]) : ROAD[0])); } catch (e) { if (lead) p.cast[k] = 'done'; spawning[k] = false; return; }
  spawning[k] = false;
  if (my !== gen || plan() !== p || !p.fair || actors[k]) { NPC.remove(n); return; }
  actors[k] = n;
  if (lead && k === 'savva') stockOf('fair');   // [fix:coop] товар купца раскладывает хозяин
  NPC.setBase(n, c.dance ? 'idle' : c.base);
  talkable(n, () => talkCast(k));
  const arrived = () => {
    if (lead) p.cast[k] = 'here';
    if (k === 'grisha') { n.hold = holdAccordion; fair.acc.g.visible = true; }
    if (c.look) NPC.faceTo(n, c.look[0], c.look[1]);
    if (k === 'savva' && !already) NPC.say(n, 'Подходи, честной народ!', 3.5);
  };
  if (already) {
    if (c.seat) { NPC.placeSitting(n, f.seat); } else { n.g.rotation.y = c.rot ?? (c.look ? Math.atan2(c.look[0] - c.spot[0], c.look[1] - c.spot[1]) : 0); }
    arrived(); return;
  }
  if (lead) p.cast[k] = 'come';
  const path = castPath(k).slice(1);
  if (c.seat) NPC.goSit(n, path, f.seat, arrived);
  else NPC.walk(n, [...path, c.spot], { rot: c.rot, then: arrived });
}
function castLogic(k, dt, m) {
  const n = actors[k], p = plan(), c = CAST[k]; if (!n || n.dead) return;
  const st = p.cast[k];
  if (st === 'here') {
    if (c.dance) {   // пляшут, пока играет гармонь; в перерывах — болтают
      const want = P.acc.playing ? 'dance' : 'idle_talk';
      if (n.base !== want) NPC.setBase(n, want, want === 'dance' ? 0.85 : 1);
      if ((n._g = (n._g ?? rand(6, 12)) - dt) <= 0) { n._g = rand(9, 16); if (Math.random() < 0.5 && !talking) NPC.gesture(n, 'yes', 1.2); }
    }
    const pl = G.P && G.P.g.position, d = pl ? Math.hypot(pl.x - n.g.position.x, pl.z - n.g.position.z) : 99;
    if (d < 6 && !talking && (n._c = (n._c ?? rand(2, 6)) - dt) <= 0) { n._c = rand(18, 30); NPC.say(n, castLine(k), 3.4); }
    if ((m >= c.until || wxNow() === 'storm') && !talking && !isGuest()) castLeave(k, n);   // [fix:coop] по часам хозяина; [fix:content] гроза — ярмарка сворачивается
  }
}
function castLeave(k, n) {   // [fix:coop] у гостя — когда хозяин увёл (st)
  const p = plan(), c = CAST[k], lead = !isGuest(); if (lead) p.cast[k] = 'leave';
  n._away = 1; if (k === 'grisha') { n.hold = null; fair.acc.g.visible = false; }
  NPC.say(n, wxNow() === 'storm' ? (k === 'savva' ? 'Гроза! Сворачиваю товар!' : 'Гроза идёт — по домам!') : k === 'grisha' ? 'Всё, братцы, пальцы устали!' : k === 'savva' ? 'Сворачиваю торговлю, до встречи!' : 'Хорошо погуляли!', 3);   // [fix:content] в грозу — свои слова
  NPC.wave(n, 1.6);
  later(1.5, () => { if (n.dead) return; retreat(n, [...castPath(k), c.spot || [n.g.position.x, n.g.position.z]], () => { untalk(n); NPC.remove(n); if (actors[k] === n) actors[k] = null; if (lead && p) p.cast[k] = 'done'; }); });
}
// путь на ярмарку из леса: дорога, вход под аркой, свой обход
const castPath = k => [...ROAD_OUT, [1.8, 14.6], ...(CAST[k].via || [])];
function castLine(k) {
  const w = wxNow();   // [fix:content] на ярмарке в дождь и в снег — свои слова
  if (w === 'rain') return pick({ grisha: ['Переждём дождик — гармонь сырости боится', 'Дождь пройдёт — сыграю!'], savva: ['Товар под навесом, не промокнет!', 'Дождик — к урожаю!'] }[k] || ['Ну и дождь!', 'Сейчас пройдёт, гляди — светлеет']);
  if (w === 'snow') return pick({ grisha: ['Пальцы мёрзнут, а гармонь греет!', 'Под снежок — самая плясовая!'], marya: ['Пляшем, чтоб не замёрзнуть!', 'Снежок-то какой пушистый!'], stepan: ['Эх, по снежку плясать — самое оно!'], savva: ['Зимой семена дешевле… шучу!', 'Подходи, пока не замело!'], mikhey: ['Снег на ярмарку — к богатому году'] }[k] || ['Хорошо!']);
  return pick({
    savva: ['Семена редкие, украшения — всё для хутора!', 'Подходи, погляди товар!', 'Ярмарка раз в неделю, не упусти!'],
    grisha: ['Эх, раз, ещё раз!', 'Заказывай плясовую!', 'Гармонь у меня тульская, звонкая!'],
    marya: ['Ой, ноги сами пляшут!', 'Хороша ярмарка в этот раз!', 'Степан, не отставай!'],
    stepan: ['Эх, Марья, давай ещё!', 'Гриша, жги!', 'Вот это праздник!'],
    mikhey: ['В мои годы мы до утра плясали', 'Самовар-то какой, а?', 'Гриша играет — душа поёт'],
  }[k] || ['Хорошо!']);
}
function holdAccordion(r, dt, n) {
  const f = fair; if (!f) return;
  const b = P.acc.bellows(), w = 0.22 + 0.16 * b, S = 1.3;   // S — гармонь чуть крупнее «родного» размера
  f.acc.setWidth(w); f.acc.g.scale.setScalar(S);
  const neck = r.pos('Neck', _v), fwd = r.dirW(0, 0, 1, _a), right = r.dirW(1, 0, 0, _b);
  const c = _c.copy(neck).addScaledVector(fwd, 0.33).add(_up.set(0, -0.34, 0));
  f.acc.g.position.copy(c); f.acc.g.rotation.set(0, n.g.rotation.y + Math.PI, 0);
  r.spine(0.04, 0, Math.sin(n.t * 3.1) * 0.06 * (P.acc.playing ? 1 : 0.2));
  _t1.copy(c).addScaledVector(right, (w / 2 + 0.035) * S); _t2.copy(c).addScaledVector(right, -(w / 2 + 0.035) * S);
  r.ik('R', _t1, _p1.copy(c).addScaledVector(right, 0.5).add(_up.set(0, -0.35, 0)), 1);
  r.ik('L', _t2, _p2.copy(c).addScaledVector(right, -0.5).add(_up.set(0, -0.35, 0)), 1);
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _up = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3();
// гармонь: играет, пока гармонист на месте; рядом с ним фоновая музыка молчит
let holdT = 0;
function musicLogic(dt) {
  const n = actors.grisha, p = plan();
  const on = !!(n && !n.dead && p && p.fair && p.cast.grisha === 'here' && !(G.IN && G.IN.inside) && G.S.min < H(21.4)) && !wetNow();   // [fix:content] в дождь гармонь молчит, пляски — разговоры
  if (n) { P.acc.pos.x = n.g.position.x; P.acc.pos.z = n.g.position.z; P.acc.pos.y = 1.0; }
  P.acc.set(on); P.acc.update(dt);
  if (on && G.P && (holdT -= dt) <= 0) { holdT = 3; if (G.P.g.position.distanceTo(n.g.position) < 26 && AU.holdMusic) AU.holdMusic(20); }
}
function stopMusic() { if (P.acc) P.acc.stop(); if (fair) fair.acc.g.visible = false; }

/* ---------------- разговор с людьми ---------------- */
function talkable(n, fn) {
  const it = { id: 'npc_' + n.def.id, npc: true, r: 1.75, face: { x: n.g.position.x, z: n.g.position.z }, stand: 1.1,
    get x() { return n.g.position.x; }, get z() { return n.g.position.z; },
    label: () => talkLabel(n), ok: () => true, act: () => { CH.faceTo(n.g.position.x, n.g.position.z, 0.25); fn(); } };
  G.inter.push(it); n.inter = it;
}
function untalk(n) { if (!n || !n.inter) return; const i = G.inter.indexOf(n.inter); if (i >= 0) G.inter.splice(i, 1); n.inter = null; }
function clearTalk() { timers.length = 0; for (let i = G.inter.length - 1; i >= 0; i--) if (G.inter[i].npc) G.inter.splice(i, 1); for (const k in actors) actors[k] = null; closeDlg(); }
function talkLabel(n) {
  const id = n.def.id, ev = EV(), r = ev.req;
  if (r && r.who === id && have(r.id) >= r.n) return `Отдать ${PEOPLE[id].dat}: ${qty(r.id, r.n)}`;
  if (id === 'yakov' || id === 'savva') return `${n.def.short}: посмотреть товар`;
  if (id === 'grisha') return 'Послушать гармониста';
  return `Поговорить: ${n.def.short}`;
}

/* ---------------- окно разговора ---------------- */
let talking = false;
function buildUI() {
  const st = document.createElement('style');
  st.textContent = `#evDlg .card{width:min(470px,100%);display:flex;flex-direction:column;overflow:hidden}
#evBody{overflow:auto;min-height:0;flex:0 1 auto;overscroll-behavior:contain}
.evh,.evbtns{flex:none}
.evh{display:flex;gap:12px;align-items:center;margin-bottom:4px}
.evav{flex:none;width:48px;height:48px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:800;font-size:21px;box-shadow:inset 0 -4px 0 rgba(0,0,0,.18)}
.evh h2{margin:0!important;font-size:22px!important;line-height:1.15}
.evh small{color:var(--dim);font-weight:700;font-size:13px}
.evq{background:rgba(233,169,59,.15);border-radius:12px;padding:9px 12px;margin:10px 0}
.evq b{color:var(--ink)}
.evq small{display:block;color:var(--dim);font-weight:700;margin-top:2px}
.evbtns{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:14px}
.evsay{color:var(--ink)!important;font-size:16px;font-style:italic}
#evHint{position:absolute;left:50%;bottom:calc(max(12px,env(safe-area-inset-bottom)) + 216px);transform:translateX(-50%);padding:9px 16px;font-weight:800;font-size:15px;display:none;cursor:pointer;animation:evGlow 1.1s ease-in-out infinite alternate;white-space:nowrap;z-index:3}
#evHint kbd{display:inline-block;background:var(--ink);color:#fff;border-radius:6px;padding:0 7px;margin:0 4px;font:inherit;font-size:13px}
@media (max-width:600px){#evHint{white-space:normal;width:max-content;max-width:calc(100vw - 32px);text-align:center;bottom:calc(max(12px,env(safe-area-inset-bottom)) + 216px)}}
@keyframes evGlow{from{box-shadow:0 6px 24px rgba(20,30,10,.25)}to{box-shadow:0 0 0 3px rgba(233,169,59,.7),0 6px 24px rgba(20,30,10,.25)}}
.evfair{background:rgba(181,55,44,.1);border-radius:10px;padding:8px 11px;color:var(--ink)!important;font-weight:700}`;
  document.head.appendChild(st);
  const m = document.createElement('div'); m.className = 'modal'; m.id = 'evDlg';
  m.innerHTML = '<div class="card"><div class="evh"><span class="evav" id="evAv"></span><div><h2 id="evName"></h2><small id="evAbout"></small></div></div><div id="evBody"></div><div class="evbtns" id="evBtns"></div></div>';
  document.body.appendChild(m);
  ui.dlg = m; ui.av = m.querySelector('#evAv'); ui.name = m.querySelector('#evName'); ui.about = m.querySelector('#evAbout'); ui.body = m.querySelector('#evBody'); ui.btns = m.querySelector('#evBtns');
  m.addEventListener('pointerdown', e => { if (e.target === m) closeDlg(); });
  const h = document.createElement('div'); h.className = 'card'; h.id = 'evHint'; document.getElementById('ui').appendChild(h); ui.hint = h;
  h.addEventListener('pointerdown', e => { e.stopPropagation(); if (hintT > 0) openWish(); });
}
// person: PEOPLE-запись или {name, about, color, letter}; buttons: [{t, cls, fn, dis, keep}]
function dialog(person, html, buttons) {
  ui.av.textContent = person.letter || person.short[0]; ui.av.style.background = person.color || '#5c8a3c';
  ui.name.textContent = person.name; ui.about.textContent = person.about || '';
  ui.body.innerHTML = html; ui.btns.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button'); el.className = 'btn' + (b.cls ? ' ' + b.cls : ''); el.textContent = b.t; if (b.dis) el.disabled = true;
    el.onclick = () => { G.sfx('click', 0.3); if (!b.keep) closeDlg(); if (b.fn) b.fn(); };
    ui.btns.appendChild(el);
  }
  ui.dlg.classList.add('show'); talking = true;
}
function closeDlg() {
  if (ui.dlg) ui.dlg.classList.remove('show'); talking = false;
  for (const n of NPC.LIST) if (n._talk) {
    const was = n._talk; n._talk = null;
    if (n.mode === 'sit') { if (n.base === 'sit_talk') NPC.setBase(n, 'sit_idle'); }
    else if (n.base === 'idle_talk' || n.base === 'sit_talk') NPC.setBase(n, /^sit_|idle_talk/.test(was) ? 'idle' : was);
  }
}
// во время разговора человек жестикулирует
function talkPose(n) { if (n._talk) return; n._talk = n.base; if (n.mode === 'sit') NPC.setBase(n, 'sit_talk'); else if (n.base === 'idle' || n.base === 'idle_fold') NPC.setBase(n, 'idle_talk'); }
const say = t => `<p class="evsay">«${t}»</p>`;
const giftBox = (title, lines) => `<div class="evq"><b>${title}</b>${lines.map(l => `<small>${l}</small>`).join('')}</div>`;

function talkVisitor(v) {
  const n = actors.visit; if (!n) return;
  const p = PEOPLE[v.who], ev = EV();
  talkPose(n);
  if (!ev.met.includes(v.who)) claimTurn('met', () => { if (!ev.met.includes(v.who)) { ev.met.push(v.who); ev.stats.guests++; } });   // [fix4:coop2] знакомство считаем один раз, даже если разговор открыли оба
  // знакомство или подарок по желанию
  if ((v.welcome || v.gift) && !v.given) {
    const gift = v.welcome ? { seeds: { lettuce: 2, tomato: 1 }, coins: 15 } : (v.gv || (v.gv = wishGift(v.who)));   // [fix:coop] подарок решён заранее (spawnVisitor у хозяина) — один на всех
    const intro = v.welcome ? `Здравствуй, ${g2('соседушка', 'соседушка')}! Я Марья, живу за лесом, у меня корова Зорька. Увидала дымок над твоей трубой — дай, думаю, зайду познакомиться. Держи гостинец: семена у меня лишние.`
      : `Шла мимо, дай, думаю, занесу тебе гостинец. Мне звёздочка ночью подсказала, что тебе пригодится!`;
    dialog(p, say(intro) + giftBox('Гостинец', giftLines(gift)), [{ t: 'Спасибо!', cls: 'honey', fn: () => claim('gift' + v.who, () => {   // [fix:coop] гостинец — ровно один раз
      const pl = plan(); if (v.given || !pl || pl.visit !== v) return;   // пока окно было открыто, его мог принять другой игрок
      v.given = 1; applyGift(gift, n.g.position); NPC.gesture(n, 'yes', 1.2); NPC.say(n, v.welcome ? 'Заходи, если что! Я иногда заглядываю' : 'На здоровье!', 3.5);
      v.st = 'thanked'; v.leaveT = 5;
    }) }]);
    return;
  }
  const r = ev.req;
  if (r && r.who === v.who) {   // ждёт просьбу
    const h = have(r.id);
    dialog(p, say(h >= r.n ? pick(['Ой, принес' + g2('ла', '') + '? Вот спасибо!', 'Неужто уже?']) : pick(['Ну как, не нашлось ещё?', 'Я тут посижу, не спеши.'])) +
      giftBox(`Нужно: ${qty(r.id, r.n)}`, [`у тебя есть: ${h}`, `благодарность: ${rewardText(r)}`]),
      [h >= r.n ? { t: `Отдать ${qty(r.id, r.n)}`, cls: 'honey', fn: () => deliver(v) } : null, { t: h >= r.n ? 'Потом' : 'Ещё не готово', cls: 'ghost' }].filter(Boolean));
    return;
  }
  if (v.st === 'thanked' || v.st === 'declined' || !v.req) {
    dialog(p, say(pick(['Спасибо тебе ещё раз!', 'Хорошо у тебя на хуторе, уютно.', 'Пора мне потихоньку.'])), [{ t: 'Пока!', cls: 'ghost' }]);
    return;
  }
  // просьба
  const q = v.req, it = ITEMS[q.id], h = have(q.id);
  const hello = ev.rep[v.who] > 0 ? pick(['Снова я к тебе с просьбой, не серчай.', 'Опять выручай, соседушка!']) : pick(['Не выручишь ли?', 'Есть у меня к тебе дело.']);
  const why = (it.whyOf && it.whyOf[v.who]) || it.why;   // у кого-то своя причина; точку не ставим, если фраза уже кончается знаком
  dialog(p, say(`${hello} Нужно мне ${qty(q.id, q.n)} — ${why}${/[.!?…]$/.test(why) ? '' : '.'}`) +
    giftBox(`Принести: ${qty(q.id, q.n)}`, [`у тебя есть: ${h}`, `благодарность: ${rewardText(q)}`]),
    [h >= q.n ? { t: 'Отдать сейчас', cls: 'honey', fn: () => { accept(v, q); deliver(v); } } : null,
      { t: h >= q.n ? 'Принесу позже' : 'Принесу до вечера', cls: h >= q.n ? '' : 'honey', fn: () => accept(v, q, true) },
      { t: 'Не сейчас', cls: 'ghost', fn: () => { v.st = 'declined'; v.leaveT = 3; NPC.say(n, 'Ничего, в другой раз', 3); } }].filter(Boolean));
}
function accept(v, q, later) {
  const ev = EV();
  ev.req = { who: v.who, id: q.id, n: q.n, coins: q.coins, special: q.special, day: G.S.day, until: G.S.day, where: 'npc', delivered: false };
  v.accepted = true; ev.last = v.who;
  addAskTask();   // и когда отдаёшь сразу: если герой отвлечётся по дороге, просьба останется в делах
  if (later) {
    const n = actors.visit;
    if (n) NPC.say(n, `Я тут на лавочке посижу до вечера`, 3.5);
    G.toast(`Просьба в делах: принести ${PEOPLE[v.who].dat} ${qty(q.id, q.n)}`);
  }
}
function deliver(v) { deliverTo(v.who, actors.visit, () => { v.st = 'thanked'; v.leaveT = 6; }); }
// отдать просьбу из рук в руки (на лавочке или на ярмарке)
function deliverTo(who, n, after) {
  const ev = EV(), r = ev.req; if (!r || r.who !== who || have(r.id) < r.n) return;
  const p = PEOPLE[r.who];
  const done = () => claim('req' + r.who, () => {   // [fix:coop] просьбу отдаёт кто-то один
    if (!ev.req || ev.req.who !== r.who || have(r.id) < r.n) return;
    take(r.id, r.n);
    const gift = { coins: r.coins, ...takeSpecial(r.who) };
    ev.req = null; ev.rep[r.who]++; ev.stats.requests++;
    completeAskTask();
    applyGift(gift, n ? n.g.position : G.P.g.position);
    if (n) { NPC.gesture(n, 'yes', 1.2); NPC.say(n, pick(['Вот спасибо, выручил' + g2('а', '') + '!', 'Дай бог тебе здоровья!', 'Золото, а не сосед' + g2('ка', '') + '!']), 3.6); }
    if (after) after();
    G.info(`${p.short} благодарит`, `<p>Ты отдал${g2('а', '')} ${qty(r.id, r.n)}.</p>` + giftBox('Благодарность', giftLines(gift)) + specialNote(gift));
    G.updateBar(); G.updateHud(); G.save();
  });
  if (!G.actAnim || !G.actAnim('pickup', 0.9, done)) done();
}

/* ---------------- ярмарка и коробейник: разговор и товар ---------------- */
function talkCast(k) {
  const n = actors[k]; if (!n) return;
  if (k === 'savva') return openTrade('fair');
  const p = PEOPLE[k], ev = EV();
  talkPose(n);
  if (k === 'grisha') {
    dialog(p, say(pick(['Эх, хорошо сегодня народ пляшет! Монетку гармонисту — и сыграю веселей!', 'Гармонь у меня тульская, звонкая. Заказывай!'])),
      [{ t: 'Дать монетку (5)', cls: 'honey', dis: G.S.coins < 5, fn: () => { G.S.coins -= 5; G.sfx('coins', 0.4); G.popAt(n.g.position.x, 2.1, n.g.position.z, '♥'); NPC.say(n, 'Благодарствую! Эх, раз!', 3); G.updateHud(); } }, { t: 'Пока!', cls: 'ghost' }]);
    return;
  }
  if (!ev.met.includes(k)) claimTurn('met', () => { if (!ev.met.includes(k)) ev.met.push(k); });   // [fix4:coop2] список знакомых пополняют по очереди (по сети он идёт целиком)
  // просьба этого соседа ещё не выполнена — можно отдать прямо на ярмарке
  const r = ev.req;
  if (r && r.who === k && !r.delivered) {
    const h = have(r.id);
    dialog(p, say(h >= r.n ? 'Ой, и на ярмарку принес' + g2('ла', '') + '! Вот спасибо!' : 'Про мою просьбу не забыл' + g2('а', '') + '? Не к спеху.') +
      giftBox(`Нужно: ${qty(r.id, r.n)}`, [`у тебя есть: ${h}`, `благодарность: ${rewardText(r)}`]),
      [h >= r.n ? { t: `Отдать ${qty(r.id, r.n)}`, cls: 'honey', fn: () => deliverTo(k, n) } : null, { t: 'Пока!', cls: 'ghost' }].filter(Boolean));
    return;
  }
  dialog(p, say(pick({ marya: ['Ой, пляшу — не могу! Ярмарка раз в неделю, надо гулять!', 'Попробуй оладьи у купца… ой, нет, это я пекла!'],
    stepan: ['Гриша играет — ноги сами идут! Иди к нам!', 'Купец Савва редкие семена привёз — глянь, не пожалеешь.'],
    mikhey: ['Я своё отплясал, теперь гляжу да радуюсь.', 'В молодости я на этой ярмарке гармонь выиграл. Потом проиграл, правда.'] }[k] || ['Хорошо!'])),
    [{ t: 'Пока!', cls: 'ghost' }]);
}
function makeStock(kind) {
  const ev = EV(), out = [];
  for (const id of shuffle(Object.keys(RARE)).slice(0, kind === 'fair' ? 3 : 1 + (Math.random() < 0.5 ? 1 : 0))) out.push({ k: 'rare', id, n: kind === 'fair' ? 3 : 2, price: RARE[id].seed });
  const dec = shuffle(Object.keys(DECOR).filter(id => DECOR[id].price && !ev.decor.includes(id) && (kind === 'fair' || id !== 'samovar')));   // [fix:content] без цены — только в подарок
  if (kind === 'fair' && !ev.decor.includes('samovar')) { dec.splice(dec.indexOf('samovar'), 1); dec.unshift('samovar'); }
  for (const id of dec.slice(0, kind === 'fair' ? 2 : 1)) out.push({ k: 'decor', id, n: 1, price: DECOR[id].price });
  const rec = Object.keys(NEW_RECIPES).filter(id => !ev.recipes.includes(id)).sort((a, b) => (b === 'compot') - (a === 'compot'));
  if (rec.length && (kind === 'fair' || Math.random() < 0.6)) out.push({ k: 'recipe', id: rec[0], n: 1, price: 90 });
  out.push({ k: 'surprise', n: kind === 'fair' ? 4 : 2, price: 25 });
  if (kind === 'fair') out.push({ k: 'hay', n: 3, price: 18 });
  return out;
}
function stockOf(kind) {
  const ev = EV();
  if (!ev.stock || ev.stock.day !== G.S.day || ev.stock.kind !== kind || !Array.isArray(ev.stock.items)) { if (isGuest()) return []; ev.stock = { day: G.S.day, kind, items: makeStock(kind) }; }   // [fix:coop] товар раскладывает хозяин
  return ev.stock.items;
}
function itemTitle(it) {
  if (it.k === 'rare') return `Семена: ${RARE[it.id].name}`;
  if (it.k === 'decor') return DECOR[it.id].name;
  if (it.k === 'recipe') return `Рецепт «${NEW_RECIPES[it.id].name}»`;
  if (it.k === 'surprise') return 'Мешочек семян-сюрпризов';
  if (it.k === 'hay') return 'Сено ×10';
  return '';
}
function itemSub(it) {
  if (it.k === 'rare') { const r = RARE[it.id]; return `${r.hint} · в лавке по ${baseSell(G.CROPS[it.id])} · есть ${G.S.seeds[it.id] || 0}`; }
  if (it.k === 'decor') return isYardGift(it.id) ? 'украшение двора — поставишь сам, куда захочешь' : `украшение дома, встанет ${DECOR[it.id].where}`;   // [fix:content]
  if (it.k === 'recipe') { const r = NEW_RECIPES[it.id]; return 'для печи: ' + Object.entries(r.need).map(([k, n]) => `${ING_RU[k] || k} ×${n}`).join(', '); }
  if (it.k === 'surprise') return '3 пакетика разных семян, бывают и редкие';
  if (it.k === 'hay') return `корм животным, есть ${G.S.feed}`;
  return '';
}
const ING_RU = { wheat: 'пшеница', milk: 'молоко', mushroom: 'грибы', corn: 'кукуруза', apple: 'яблоки', berry: 'ягоды' };
function openTrade(kind, keepIntro) {
  const n = kind === 'fair' ? actors.savva : actors.merchant; if (!n) return;
  const p = kind === 'fair' ? PEOPLE.savva : PEOPLE.yakov, items = stockOf(kind);
  talkPose(n);
  if (kind === 'fair') G.done('fair');
  const rows = items.map((it, i) => {
    const sold = it.n <= 0, got = !sold && owned(it), dis = sold || got || G.S.coins < it.price;
    return `<div class="row"><div class="n"><b>${itemTitle(it)}${it.n > 1 ? ` <small style="font-weight:600;color:#6c7560">осталось ${it.n}</small>` : ''}</b><small>${itemSub(it)}</small></div><button class="btn${dis ? '' : ' honey'}" ${dis ? 'disabled' : ''} data-buy="${i}">${sold ? 'Продано' : got ? 'Уже есть' : it.price}</button></div>`;
  }).join('');
  const intro = keepIntro || (kind === 'fair' ? say(pick(['Товар редкий, с самой столицы! А урожай свой неси в лавку — сегодня там всё дороже на четверть.', 'Подходи, честной народ! Что глянется — бери, не стесняйся.']))
    : say(pick(['Семена заморские, украшения, рецепты — всё в коробе! Выбирай, пока не ушёл.', 'Иду из дальнего села, несу что получше. Гляди!'])));
  dialog(p, intro + `<div style="margin-top:6px">${rows}</div><p style="margin-top:10px">У тебя ${G.coinsW(G.S.coins)}.</p>`, [{ t: 'Пока!', cls: 'ghost' }]);
  ui.body.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => { const y = ui.body.scrollTop; buy(items[+b.dataset.buy], n, () => { if (!talking) return; openTrade(kind, intro); ui.body.scrollTop = y; }); });   // [fix:coop] у гостя покупка — после ответа хозяина
}
// украшение или рецепт уже есть (мог прийти подарком от соседа в тот же день) — второй раз не продаём
function owned(it) { const ev = EV(); return (it.k === 'decor' && ev.decor.includes(it.id)) || (it.k === 'recipe' && ev.recipes.includes(it.id)); }
function buy(it, n, then) {
  const S = G.S; if (!it || it.n <= 0 || owned(it) || S.coins < it.price) return;
  claimTurn('shop', () => {   // [fix4:coop2] по очереди (как лавка): второй покупает, если товар ещё остался, — без ложного «успел раньше»
    if (it.n <= 0 || owned(it)) G.toast('Этот товар уже купили'); else if (G.S.coins < it.price) G.toast('Монет уже не хватает'); else buyNow(it, n);
    if (then) then();
  }, then);
}
function buyNow(it, n) {
  const S = G.S; if (it.n <= 0 || owned(it) || S.coins < it.price) return;
  S.coins -= it.price; it.n--; G.sfx('coins', 0.5);
  const at = n ? n.g.position : G.P.g.position;
  if (it.k === 'rare') applyGift({ rare: it.id, n: 1 }, at, true);
  else if (it.k === 'decor') applyGift({ decor: it.id }, at, true);
  else if (it.k === 'recipe') applyGift({ recipe: it.id }, at, true);
  else if (it.k === 'hay') { S.feed += 10; G.popAt(at.x, 2, at.z, '+10 сена'); }
  else if (it.k === 'surprise') { const seeds = surpriseSeeds(); applyGift({ seeds }, at, true); G.toast('В мешочке: ' + seedsText(seeds)); }
  if (n) NPC.say(n, pick(['Носи на здоровье!', 'Хороший выбор!', 'Благодарствую!']), 2.6);
  G.updateBar(); G.updateHud(); G.save();
}
function surpriseSeeds() {
  const out = {}, pool = ['lettuce', 'tomato', 'corn', 'pumpkin', 'watermelon', 'tomato', 'corn'];
  for (let i = 0; i < 3; i++) { const id = Math.random() < 0.22 ? pick(Object.keys(RARE)) : pick(pool); out[id] = (out[id] || 0) + 1; }
  return out;
}

/* ---------------- просьба в делах ---------------- */
function askText(r) { const p = PEOPLE[r.who]; return `Отнести ${p.dat}: ${qty(r.id, r.n)}${r.where === 'box' ? ' (в почтовый ящик)' : ''}`; }
function addAskTask() {
  const S = G.S, r = EV().req; if (!r || r.delivered || !S.tasks) return;
  if (S.tasks.some(t => t.k === 'ask')) return updateAskTask();
  const allDone = S.tasks.length > 0 && S.tasks.every(t => t.c >= t.n);   // бонус за день уже выдан — второго не будет
  S.tasks.push({ k: 'ask', n: 1, c: 0, text: askText(r), x: allDone ? 1 : 0 });
  G.renderTasks();
}
function updateAskTask() { const t = G.S.tasks.find(t => t.k === 'ask' && t.c < t.n), r = EV().req; if (t && r) { t.text = askText(r); G.renderTasks(); } }
function completeAskTask() {
  const S = G.S, t = S.tasks.find(t => t.k === 'ask' && t.c < t.n); if (!t) return;
  if (t.x) { t.c = t.n; S.coins += 10; S.earned += 10; S.taskCoins = (S.taskCoins || 0) + 10; G.sfx('coins', 0.5); G.toast(`Дело сделано: ${t.text} · +10 монет`); G.renderTasks(); }
  else G.progress('ask');
}

/* ---------------- вещи: есть ли у героя, забрать ---------------- */
const fishKeys = () => Object.keys(G.S.prod).filter(k => k.startsWith('fish_'));
function have(id) {
  const S = G.S, it = ITEMS[id]; if (!it) return 0;
  if (it.src === 'crop') return S.crops[id] || 0;
  if (it.src === 'fish') return fishKeys().reduce((a, k) => a + (S.prod[k] || 0), 0);
  if (it.src === 'dish') return (S.dishes && S.dishes[id]) || 0;
  return S.prod[id] || 0;
}
function take(id, n) {
  const S = G.S, it = ITEMS[id];
  if (it.src === 'crop') S.crops[id] -= n;
  else if (it.src === 'fish') { for (const f of fishKeys().sort((a, b) => (S.prod[b] || 0) - (S.prod[a] || 0))) { const t = Math.min(n, S.prod[f] || 0); S.prod[f] -= t; n -= t; if (!n) break; } }
  else if (it.src === 'dish') { S.dishes[id] -= n; if (!S.dishes[id]) delete S.dishes[id]; }
  else S.prod[id] -= n;
}
function unitValue(id) {
  const it = ITEMS[id];
  if (it.src === 'crop') return baseSell(G.CROPS[id]);
  if (it.src === 'fish') return 25;
  if (it.src === 'dish') return 45;
  const p = G.PRODUCTS[id]; return p ? baseSell(p) : 10;
}
function makeRequest(who) {
  const p = PEOPLE[who], S = G.S;
  const list = p.wants.filter(id => ITEMS[id] && (!ITEMS[id].need || ITEMS[id].need()) && (!ITEMS[id].day || S.day >= ITEMS[id].day));
  if (!list.length) list.push('wood');
  const w = list.map(id => { const h = have(id); return h >= ITEMS[id].n[0] ? 5 : h > 0 ? 2.5 : 1; });
  let s = w.reduce((a, b) => a + b, 0) * Math.random(), id = list[0];
  for (let i = 0; i < list.length; i++) { s -= w[i]; if (s <= 0) { id = list[i]; break; } }
  const it = ITEMS[id]; let n = it.n[0] + (Math.random() * (it.n[1] - it.n[0] + 1) | 0);
  const h = have(id); if (h >= it.n[0] && h < n) n = h;                // почти хватает — просим, сколько есть
  return { who, id, n, coins: round5(unitValue(id) * n * 1.15 + 12), special: peekSpecial(who) };   // чуть больше, чем выручишь в лавке, плюс подарок
}

/* ---------------- подарки ---------------- */
function peekSpecial(who) { const g = PEOPLE[who].gifts, i = EV().given[who] || 0; return i < g.length ? g[i] : null; }
function takeSpecial(who) {
  const ev = EV(), g = PEOPLE[who].gifts;
  // пропускаем то, что уже есть (купил у купца)
  while ((ev.given[who] || 0) < g.length) {
    const s = g[ev.given[who]]; ev.given[who]++;
    if (s.recipe && ev.recipes.includes(s.recipe)) continue;
    if (s.decor && ev.decor.includes(s.decor)) continue;
    return { ...s };
  }
  return Math.random() < 0.45 ? { rare: pick(Object.keys(RARE)), n: 1 } : { seeds: surpriseSeeds() };
}
function wishGift(who) { const s = takeSpecial(who); return { coins: 30, ...s }; }
function rewardText(q) {
  const parts = [G.coinsW(q.coins)], s = q.special;
  if (s) parts.push(specialName(s)); else parts.push('и что-нибудь в придачу');
  return parts.join(' и ');
}
function specialName(s) {
  if (s.recipe) return `рецепт «${NEW_RECIPES[s.recipe].name}»`;
  if (s.decor) return DECOR[s.decor].gift;
  if (s.rare) return `${s.n || 1} ${G.plural(s.n || 1, ...RARE[s.rare].f)}`;
  if (s.seeds) return seedsText(s.seeds);
  return '';
}
function seedsText(seeds) { return Object.entries(seeds).map(([id, n]) => `${G.CROPS[id] ? G.CROPS[id].name.toLowerCase() : id} ×${n}`).join(', '); }
function giftLines(g) {
  const out = [];
  if (g.coins) out.push(G.coinsW(g.coins));
  if (g.recipe) out.push(`рецепт «${NEW_RECIPES[g.recipe].name}» — теперь его можно готовить в печи`);
  if (g.decor) out.push(isYardGift(g.decor) ? `${DECOR[g.decor].name} — в запасе двора, поставь, куда захочешь` : `${DECOR[g.decor].name} — уже ${DECOR[g.decor].where}`);   // [fix:content]
  if (g.rare) out.push(`${g.n || 1} ${G.plural(g.n || 1, ...RARE[g.rare].f)} (${RARE[g.rare].hint})`);
  if (g.seeds) out.push('семена: ' + seedsText(g.seeds));
  if (g.feed) out.push(`сено ×${g.feed}`);
  if (g.wood) out.push(`${g.wood} ${G.plural(g.wood, 'полено', 'полена', 'поленьев')}`);
  if (g.dish) out.push(`${RECIPES[g.dish] ? RECIPES[g.dish].name : g.dish} — готовое блюдо`);
  return out;
}
function specialNote(g) {
  if (g.rare) return '<p>Редкие семена — на поясе внизу, сажай как обычные. В лавке за урожай дают примерно вдвое больше обычного.</p>';
  if (g.recipe) return '<p>Рецепт — в печи, дома.</p>';
  if (g.decor) return isYardGift(g.decor) ? '<p>Украшение — в запасе: кнопка «Украшения» на поясе (или лавка → «Двор»), потом выбери место во дворе.</p>' : '<p>Загляни — украшение уже на месте.</p>';   // [fix:content]
  return '';
}
function applyGift(g, at, quiet) {
  const S = G.S, ev = EV(), pops = [];
  if (g.coins) { S.coins += g.coins; S.earned += g.coins; pops.push(`+${g.coins} мон.`); G.sfx('coins', 0.5); }
  if (g.recipe && !ev.recipes.includes(g.recipe)) { ev.recipes.push(g.recipe); syncRecipes(); pops.push('рецепт!'); }
  if (g.decor && !ev.decor.includes(g.decor)) {
    ev.decor.push(g.decor); pops.push(DECOR[g.decor].name);
    const y = DECOR[g.decor].yard, inv = S.craft && S.craft.inv;   // [fix:content] вещь двора — в запас, ставит игрок
    if (y && inv) inv[y] = (inv[y] || 0) + 1; else syncDecor();
  }
  if (g.rare) { S.seeds[g.rare] = (S.seeds[g.rare] || 0) + (g.n || 1); pops.push(`семена: ${RARE[g.rare].name}`); }
  if (g.seeds) for (const id in g.seeds) S.seeds[id] = (S.seeds[id] || 0) + g.seeds[id];
  if (g.feed) S.feed += g.feed;
  if (g.wood) S.prod.wood = (S.prod.wood || 0) + g.wood;
  if (g.dish) { S.dishes = S.dishes || {}; S.dishes[g.dish] = (S.dishes[g.dish] || 0) + (g.dn || 1); }
  if (at) pops.forEach((t, i) => setTimeout(() => G.popAt(at.x, 2.0 + i * 0.05, at.z, t), i * 450));
  if (!quiet) G.sfx('upgrade', 0.4);
  G.updateBar(); G.updateHud();
  if (G.IN && G.IN.refresh) G.IN.refresh();
}

/* ---------------- посылка, ящик, кошелёк ---------------- */
const KIN = [
  { from: 'бабушки Нины', name: 'Бабушка Нина', letter: g => `${g('Внученька', 'Внучек')}, здравствуй! Собрала тебе гостинцев: что с огорода, что из погреба. Кушай хорошо и не забывай поливать грядки. Обнимаю!` },
  { from: 'тёти Гали из города', name: 'Тётя Галя', letter: g => `Здравствуй, дорог${g('ая', 'ой')}! Как ты там, на хуторе? Посылаю всякого понемножку — в городе такого не сыщешь, а тебе пригодится. Пиши!` },
  { from: 'брата Вани', name: 'Брат Ваня', letter: () => 'Привет с большой стройки! Нашёл на рынке семена, говорят, редкие. Посади, потом расскажешь, что выросло. И монет пару — на хозяйство.' },
];
function makeParcel() {
  const k = pick(KIN), S = G.S, gifts = { coins: round5(rand(20, 45)) };
  const r = Math.random();
  if (r < 0.3) gifts.rare = pick(Object.keys(RARE)), gifts.n = 1;
  else if (r < 0.65) gifts.seeds = surpriseSeeds();
  else gifts.feed = 5;
  if (Math.random() < 0.5) gifts.wood = 3;
  if (S.day >= 4 && Math.random() < 0.35) { gifts.dish = pick(['bread', 'pie', 'porridge']); gifts.dn = 1; }
  return { from: k.name, fromGen: k.from, kin: KIN.indexOf(k), gifts, day: S.day };
}
function openParcel() {
  const ev = EV(), pc = ev.parcel; if (!pc || P.parcelBusy) return;
  // занято ставим только когда посылка уже открывается: если герой сошёл с подхода, then не вызовут — посылка остаётся доступной
  const go = () => claim('parcel', () => {   // [fix:coop] посылку открывает кто-то один
    if (P.parcelBusy || ev.parcel !== pc) return;
    P.parcelBusy = true;
    P.parcel.open(true); SND.chime('parcel'); G.sfx('collect', 0.6);
    const k = KIN[pc.kin] || KIN[0], gifts = { ...pc.gifts };
    if (gifts.dish && !RECIPES[gifts.dish]) delete gifts.dish;
    applyGift(gifts, { x: P.parcelAt.x, z: P.parcelAt.z });
    ev.parcel = null; ev.stats.parcels++;
    G.info(`Посылка: ${k.name}`, `<p style="color:var(--ink);font-style:italic">${k.letter(g2)}</p>` + giftBox('В посылке', giftLines(gifts)) + (gifts.rare ? specialNote(gifts) : ''));
    G.save();
    later(4.5, () => { P.parcelBusy = false; propsSync(); });
  });
  if (!G.actAnim || !G.actAnim('pickup', 0.9, go)) go();
}
function takePurse() {
  const ev = EV(), n = ev.purse; if (!n) return;
  const go = () => claim('purse', () => { if (!ev.purse) return; G.S.coins += n; G.S.earned += n; ev.purse = 0; G.popAt(P.purseAt.x, 1.4, P.purseAt.z, `+${n} мон.`); G.sfx('coins', 0.7); G.toast(`Кошелёк на счастье: ${G.coinsW(n)}. Звезда не обманула!`); propsSync(); G.updateHud(); G.save(); });   // [fix:coop] кошелёк поднимает кто-то один
  if (!G.actAnim || !G.actAnim('pickup', 0.85, go)) go();
}
function mailLabel() {
  const ev = EV(), r = ev.req;
  if (ev.box) return `Почтовый ящик: благодарность от ${PEOPLE[ev.box.who].gen}`;
  if (r && r.where === 'box' && !r.delivered) return have(r.id) >= r.n ? `Положить в ящик для ${PEOPLE[r.who].gen}: ${qty(r.id, r.n)}` : `Для ${PEOPLE[r.who].gen} нужно ${qty(r.id, r.n)} — есть ${have(r.id)}`;
  if (r && r.delivered) return `Почтовый ящик: ${PEOPLE[r.who].short} заберёт посылку вечером`;
  return 'Почтовый ящик · пусто';
}
function mailActive() { const ev = EV(), r = ev.req; return !!ev.box || !!(r && r.where === 'box'); }
function mailOk() { const ev = EV(), r = ev.req; return !!ev.box || !!(r && r.where === 'box' && !r.delivered && have(r.id) >= r.n); }
function mailAct() {
  const ev = EV();
  if (ev.box) {
    const b = ev.box, p = PEOPLE[b.who], gift = { coins: b.coins, ...(b.gift || {}) };
    const go = () => claim('box', () => {   // [fix:coop] благодарность из ящика забирает кто-то один
      if (!ev.box) return; ev.box = null; ev.rep[b.who]++; ev.stats.requests++;
      applyGift(gift, { x: MAIL.x, z: MAIL.z }); propsSync();
      G.info(`Записка от ${p.gen}`, `<p style="color:var(--ink);font-style:italic">«Спасибо тебе, ${g2('соседушка', 'соседушка')}! Всё забрал${p.f ? 'а' : ''}, выручил${g2('а', '')}. Оставляю тебе вот что.» — ${p.short}</p>` + giftBox('В ящике', giftLines(gift)) + specialNote(gift));
      G.save();
    });
    if (!G.actAnim || !G.actAnim('pickup', 0.8, go)) go();
    return;
  }
  const r = ev.req; if (!r || r.where !== 'box' || have(r.id) < r.n) return;
  const go = () => claim('put' + r.who, () => {   // [fix:coop] в ящик кладёт кто-то один
    if (!ev.req || r.delivered || have(r.id) < r.n) return;
    take(r.id, r.n); r.delivered = true; completeAskTask(); updateAskTask();
    G.sfx('collect', 0.5); G.toast(`Положено в ящик. ${PEOPLE[r.who].short} заберёт вечером — утром жди благодарность`);
    G.updateBar(); G.save();
  });
  if (!G.actAnim || !G.actAnim('pickup', 0.8, go)) go();
}
function propsSync() {
  const ev = EV(); if (!P.mail) return;
  P.mail.setFlag(!!ev.box);
  if (!P.parcelBusy) { P.parcel.g.visible = !!ev.parcel; if (ev.parcel) P.parcel.reset(); }
  P.purse.visible = ev.purse > 0;
  const has = (it, on) => { const i = G.inter.indexOf(it); if (on && i < 0) G.inter.push(it); if (!on && i >= 0) G.inter.splice(i, 1); };
  has(P.parcelIt, !!ev.parcel && !P.parcelBusy); has(P.purseIt, ev.purse > 0);
  if (G.shadowCache) G.shadowCache.invalidate();
}

/* ---------------- ночь: падающая звезда и желание ---------------- */
let hintT = 0;
function hint(on, html) {
  if (!ui.hint) return;
  if (on) { ui.hint.innerHTML = html; ui.hint.style.display = 'block'; } else { ui.hint.style.display = 'none'; hintT = 0; }
}
// Звезда падает только тогда, когда в кадре есть небо над кромкой леса: обычная камера
// смотрит на землю, и звезда пролетала бы выше кадра. Пока небо не видно, она ждёт;
// поднял взгляд — падает почти сразу, внутри кадра (на узком экране телефона — круче вниз).
const SKY = 0.3;   // на сколько радиан верх кадра выше горизонта — тогда над лесом видно небо
function starLogic(p, dt) {
  const S = G.S, m = S.min, inside = G.IN && G.IN.inside;
  if (!p.star || S.rain > 0 || m < H(21) || wxNow(S) === 'snow') return;   // [fix:content] в снегопад звёзд не видно
  // подсказка — в ясные ночи, пока герой не видел пары звёзд
  if (!p.starHint && !inside) { p.starHint = true; if (EV().stats.stars < 2) G.toast(`Ясная ночь — в такие ночи падают звёзды. Подними взгляд к небу: ${G.isTouch ? 'проведи пальцем вверх' : 'потяни мышью вверх'}`); }
  if (!p.starAt) p.starAt = m + rand(16, 60);
  const sky = camUp() > SKY;
  if (sky && p.starAt > m + 8) p.starAt = m + rand(3, 8);   // смотришь на небо — звезда не заставит себя ждать
  const night = G.ENV ? G.ENV.night || 0 : 1;
  if (m >= p.starAt && p.starN < 3 && !P.star.on && !inside && night > 0.6) {
    if (!sky) { p.starAt = m + 2; return; }   // ждём, пока поднимут взгляд
    p.starN++; p.starAt = m + rand(45, 110);
    launchStar();
    if (!EV().wish && !talking) { hintT = 8; hint(true, starHint()); }
  }
}
// насколько высоко над горизонтом верх кадра (рад)
function camUp() { const c = G.camera; return Math.asin(clamp(c.getWorldDirection(_a).y, -1, 1)) + THREE.MathUtils.degToRad(c.fov / 2); }
function launchStar() {
  const cam = G.camera, d = cam.getWorldDirection(_a), camEl = Math.asin(clamp(d.y, -1, 1));
  const hv = THREE.MathUtils.degToRad(cam.fov / 2), hh = Math.atan(Math.tan(hv) * cam.aspect), top = camEl + hv;
  const f = _b.copy(d).setY(0).normalize(), right = _c.set(-f.z, 0, f.x);
  // путь: дуга ~0,41 рад; на узком экране — круче вниз, чтобы не вылететь за бок кадра
  const R = 170, A = 70 / R, maxLat = Math.max(0.12, hh * 1.5);
  let al = rand(0.35, 0.6); if (A * Math.cos(al) > maxLat) al = Math.acos(maxLat / A);
  const lat = A * Math.cos(al), drop = A * Math.sin(al), side = Math.random() < 0.5 ? -1 : 1;
  const el = clamp(top - 0.06 - drop / 2, 0.16, 0.75);                     // середина пути: начало — у верха кадра, выше кромки леса
  const az = rand(-1, 1) * Math.max(0, hh - lat / 2 - 0.05) * 0.8;         // по горизонтали — внутри кадра
  const dirAt = (a, e, out) => out.copy(f).multiplyScalar(Math.cos(a)).addScaledVector(right, Math.sin(a)).multiplyScalar(Math.cos(e)).setY(Math.sin(e)).multiplyScalar(R);
  const from = dirAt(az - side * lat / 2, el + drop / 2, _t1), to = dirAt(az + side * lat / 2, el - drop / 2, _t2);
  P.star.start(from, _p1.copy(to).sub(from).normalize(), rand(1.1, 1.5));
  SND.chime('star'); EV().stats.stars++;
}
function openWish() {
  if (EV().wish) return;
  hint(false);
  const opts = [
    { k: 'harvest', t: 'Богатый урожай', s: 'утром все грядки будут политы росой' },
    { k: 'guest', t: 'Добрые гости', s: 'завтра зайдёт сосед с подарком' },
    { k: 'coins', t: 'Монетка на счастье', s: 'у крыльца найдётся кошелёк' },
  ];
  dialog({ name: 'Падающая звезда', short: '★', letter: '★', color: '#2c3a78', about: 'пока она не погасла — загадай желание' },
    opts.map(o => `<div class="row"><div class="n"><b>${o.t}</b><small>${o.s}</small></div><button class="btn honey" data-wish="${o.k}">Загадать</button></div>`).join(''),
    [{ t: 'Просто полюбоваться', cls: 'ghost' }]);
  ui.body.querySelectorAll('[data-wish]').forEach(b => b.onclick = () => { closeDlg(); claim('wish', () => {   // [fix:coop] желание за ночь одно на хутор
    if (EV().wish) return;
    EV().wish = { k: b.dataset.wish, day: G.S.day }; EV().stats.wishes++;
    SND.chime('wish'); G.toast('Желание загадано. Утро покажет…'); G.save();
  }); });
}
// E / пробел: пока видно подсказку звезды — загадать желание.
// [fix:content] game.js зовёт onAct, только когда у E нет другого дела (нет подписанного дела, мини-игры, занятости),
// и каждый кадр сообщает это через wishOn(free): тогда и подпись у E/кнопки действия — «Загадать желание»,
// а иначе подсказка просит щёлкнуть по ней самой (на телефоне — всегда по ней)
let actFree = true;
function starHint() {
  const how = G.isTouch ? 'Нажми сюда' : actFree ? '<kbd>E</kbd>' : 'Щёлкни сюда';
  return `Падающая звезда! ${how} — загадай желание`;
}
export function wishOn(free) {
  free = !!free;
  if (free !== actFree) { actFree = free; if (hintT > 0 && ui.hint) ui.hint.innerHTML = starHint(); }
  return free && hintT > 0 && !!G.S && !!G.S.ev && !EV().wish;
}
export function onAct() {
  if (hintT > 0 && !EV().wish) { openWish(); return true; }
  return false;
}

/* ---------------- [fix:coop] игра вместе ---------------- */
// S.ev изменил другой игрок (пришло по сети): рецепты, украшения, вещи у крыльца и ящика, ярмарка (прилавки, цены ×1,25).
// dayCh — у гостя утро (его newDay не зовётся — день решил хозяин): люди и разговоры заново, по плану хозяина
let decorKey = '', propsKey = '';
export function syncRemote(dayCh) {
  const S = G.S; if (!S || !S.ev || !root) return;
  syncRecipes();
  const dk = EV().decor.join(); if (dk !== decorKey) { decorKey = dk; syncDecor(); }
  if (dayCh) { NPC.removeAll(); clearTalk(); stopMusic(); hint(false); packHide(); P.parcelBusy = false; gen++; needRestore = true; }
  const p = plan(), on = !!(p && p.fair); boost(on); fairShow(on);
  const ev = EV(), pk = `${!!ev.box}|${!!ev.parcel}|${ev.purse > 0}`; if (pk !== propsKey || dayCh) { propsKey = pk; propsSync(); }
}
// пришедшее по сети (coop.js, known): люди, просьбы, подарки, украшения, рецепты, товар — только из словарей этого файла
export function validRemote(p, v) {
  const n = p.length, a = p[1], f = p[n - 1], str = typeof v === 'string', has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  if (n === 1) return !!v && typeof v === 'object' && !Array.isArray(v);
  if (f === 'who') return has(PEOPLE, v);
  if (n === 2 && (a === 'decor' || a === 'recipes' || a === 'met')) return Array.isArray(v) && v.length <= 12;
  if (n === 3 && a === 'decor') return has(DECOR, v);
  if (n === 3 && a === 'recipes') return has(NEW_RECIPES, v);
  if (n === 3 && a === 'met') return has(PEOPLE, v);
  if (n === 3 && (a === 'rep' || a === 'given')) return has(PEOPLE, f);
  if (f === 'id' && p[n - 2] === 'req') return has(ITEMS, v);
  if (f === 'id' && a === 'stock' && v != null) return has(RARE, v) || has(DECOR, v) || has(NEW_RECIPES, v);
  if (str && f === 'recipe') return has(NEW_RECIPES, v);
  if (str && f === 'decor') return has(DECOR, v);
  if (str && f === 'rare') return has(RARE, v);
  if (n > 3 && p[n - 2] === 'seeds') return has(G.CROPS, f);
  return true;
}

/* ---------------- лавка ---------------- */
export function shopRows(tab, rows) {
  const p = G.S && G.S.ev && plan();
  if (tab === 'sell' && p && p.fair) {
    // [fix:content] одна строка про цены: сезонная надбавка (seasons.js) с ярмарочной не складывается — её строку убираем
    for (let i = rows.length - 1; i >= 0; i--) if (/class="sea-note"/.test(rows[i].html || '')) rows.splice(i, 1);
    rows.unshift({ html: '<p class="evfair">Сегодня ярмарка: всё в лавке на четверть дороже. Сезонные надбавки сверху не добавляются.</p>' });
  }
}

/* ---------------- отладка ---------------- */
const DBG = {
  get state() { return G && G.S && G.S.ev; }, PEOPLE, NPC, get actors() { return actors; }, get fairObj() { return fair; }, P, get boosted() { return boosted; },
  // here — сразу на месте (как после загрузки)
  visit(who = 'stepan', gift = false, here = false) { const p = plan() || planDay(); p.visit = { who, at: G.S.min + 120, st: here ? 'come' : 'plan', gift }; if (here) needRestore = true; return p.visit; },
  merchant(here = false) { const p = plan() || planDay(); p.merchant = { at: G.S.min + 70, st: here ? 'come' : 'plan', until: G.S.min + 300 }; if (here) needRestore = true; return p.merchant; },
  fair() { const p = plan() || planDay(); p.fair = true; p.visit = null; p.merchant = null; for (const k of castKeys()) p.cast[k] = 'plan'; boost(true); fairShow(true); return p; },
  star() { launchStar(); if (!EV().wish) { hintT = 8; hint(true, starHint()); } },
  parcel() { EV().parcel = makeParcel(); propsSync(); return EV().parcel; },
  flies(on = true) { plan().flies = on; },
  decor(id) { applyGift({ decor: id }, null, true); },
  restore() { needRestore = true; },
  CAST, FAIR, ROAD, MERCH, MAIL,
};
