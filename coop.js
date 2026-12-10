/* =================================================================
   Игра вместе: онлайн-кооператив по коду комнаты (от двух до четырёх).
   Связь — PeerJS (MIT, lib/peerjs.min.js; грузится, только когда нужна)
   через бесплатный публичный сервер 0.peerjs.com: он лишь знакомит
   браузеры, дальше данные идут напрямую между ними (WebRTC).

   Как устроено:
   • Хутор хозяина комнаты — общий мир. Хозяин ведёт время суток, ночь
     и сохранение. Сохранения гостя не трогаются (save() у гостя молчит).
   • Каждый делает свои дела у себя и 10 раз в секунду рассылает только
     изменившиеся места общего состояния S — пары [путь, значение].
     Счётчики (монеты, семена, урожай, запасы, дела…) идут приращениями,
     поэтому одновременные продажи и покупки складываются. Остальное —
     «последнее изменение побеждает», а порядок задаёт хозяин: он
     пересылает изменения всем, в том числе обратно автору.
   • Время, рост грядок и животные в загоне считает хозяин; гостям —
     часы раз в секунду и места животных 5 раз в секунду.
   • У каждого своё: вид героя, лейка, выбранные семена, дома ли он,
     сытость. Это не пересылается. Кроме имени и вида героя, никаких
     личных данных не передаётся.
   game.js зовёт отсюда init(ctx), update(dt) и несколько крючков
   (isGuest, keepRunning, timeSpeed, driveAnimal, menuStart).
   ================================================================= */
import * as THREE from 'three';
import * as Orchard from './orchard.js';
import * as Forage from './forage.js';
import * as Pond from './pond.js';
import { RECIPES } from './interior.js';

let G = null;
const VER = 2;                          // версия обмена: у хозяина и гостя должна совпадать (и отпечаток содержимого — fingerprint())
const MAX_GUESTS = 3;                   // вместе с хозяином — четверо
const ID_PREFIX = 'tihiy-hutor-';
// только знаки, которые одинаково выглядят в латинице и кириллице, и цифры без 0/1/8:
// код можно набрать в любой раскладке
const ABC = 'ABCEHKMPTXY2345679';
const CYR = { 'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'К': 'K', 'М': 'M', 'Р': 'P', 'Т': 'T', 'Х': 'X', 'У': 'Y', 'З': '3' };
const LS = 'tihiy-hutor-coop';
const DELAY = 120;                      // мс: аватары рисуются с небольшой задержкой — между двумя пришедшими точками
const LOST_MS = 20000;                  // столько молчания — связь потеряна
// личное у каждого игрока — не пересылается и не перезаписывается чужими изменениями
const LOCAL = new Set(['v', 'look', 'who', 'sel', 'sapSel', 'inHouse', 'help', 'savedAt', 'water', 'buff']);
// счётчики: приращениями
const ADD1 = new Set(['coins', 'earned', 'taskCoins', 'feed', 'chops']);
const ADD2 = new Set(['seeds', 'crops', 'prod', 'saplings', 'dishes', 'stats', 'fishLog']);
// [fix:coop] счётчики новых модулей: зерно и яйца в гнезде (S.cr), мелочи, поделки, «сделано» (S.craft), соседи и события (S.ev)
const ADD_CR = new Set(['grain', 'nest']), NO = new Set();
const ADD3 = Object.assign(Object.create(null), { craft: new Set(['bits', 'inv', 'made']), ev: new Set(['rep', 'given', 'stats']) });   // [fix:coop] без прототипа: путь «toString»/«valueOf» из сети не роняет проверку
const TOL = 3;                          // таймеры грядок и животных тикают у всех; пересылаем только скачки
const BAD = new Set(['__proto__', 'prototype', 'constructor']);
const HOST_ONLY = new Set(['day', 'totalDays', 'seaD0', 'wx', 'wxNext']);   // [fix:coop] ход времени и погода — только от хозяина
const KEY_RE = /^[\p{L}\p{N}_-]{1,48}$/u;          // ключи и имена полей из сети: без кавычек, пробелов и разметки
const BAD_STR = /[<>"'`\\\u0000-\u001f]/;          // в строках общего состояния разметки и кавычек не бывает

const C = {
  role: null,             // null | 'host' | 'guest'
  code: '', peer: null,
  host: null,             // гость: соединение с хозяином
  guests: new Map(),      // хозяин: id -> { id, conn, R, heard }
  remotes: new Map(),     // id -> аватар другого игрока
  myId: 0, myName: '', hostName: '',
  base: null,             // общее состояние, каким его знают все (с ним сравнивается S)
  ready: false, queue: [], anim: null, hostSpeed: 1, lastSpeed: 1,
  heard: 0, tickN: 0, actSeq: 0, lastAct: null, mySpeed: 0, lp: null,
  joining: null, joinMode: false, joinCode: '', joinLook: null, pendingHost: false, opening: false, lostMsg: '', away: false,
  list: [],               // те же аватары массивом — обход каждый кадр без итераторов
  paid: new WeakSet(),    // хозяин: дела, за которые награда уже выдана (платит только он)
  allDay: 0,              // день, за который уже показали «все дела сделаны»
  // [fix:coop] «кто первый» (claim): хозяин — замки key -> { who, until }; гость — ждущие ответа n -> { fn, no, t }
  locks: new Map(), clWait: new Map(), clSeq: 0,
  turnDone: new Set(),        // [fix4:coop2] ключи «по очереди» (claimTurn), сделанное по которым ещё не разослано
  clkNext: null, clkDay: 0,   // часы нового дня, пришедшие раньше изменений (гость); день последних разосланных часов (хозяин)
};

const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angD = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isBox = v => v !== null && typeof v === 'object';
const clone = v => (isBox(v) ? JSON.parse(JSON.stringify(v)) : v);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fem = look => !!(look && G.CH.templateOf(look.t).sex === 'f');
const verb = (look, f, m) => (fem(look) ? f : m);

/* ---------------- публичные крючки для game.js ---------------- */
export const isGuest = () => C.role === 'guest';
export const active = () => !!C.role;
// в паузе мир идёт дальше, если играем вместе (у других-то игра не стоит)
export const keepRunning = mode => mode === 'pause' && !!C.role;
// скорость времени: у гостя — как у хозяина; у костра ускоряется, только когда сидят все
export function timeSpeed(local) {
  let v = local;
  if (C.role === 'guest') v = C.hostSpeed;
  else if (C.role === 'host' && local > 1) for (const R of C.list) if (R.ml !== 2 && R.ml !== 3) { v = 1; break; }
  C.lastSpeed = v; return v;
}
// у гостя животными в загоне управляет хозяин: плавно ведём их к его точкам
export function driveAnimal(an, dt) {
  if (C.role !== 'guest') return false;
  const A = C.anim, i = an.idx * 5; if (!A || A.length < i + 5) return true;   // ждём данных — стоим
  const g = an.a.g, dx = A[i] - g.position.x, dz = A[i + 1] - g.position.z;
  if (dx * dx + dz * dz > 16) { g.position.x = A[i]; g.position.z = A[i + 1]; }
  else { const k = 1 - Math.exp(-dt * 5); g.position.x += dx * k; g.position.z += dz * k; }
  g.rotation.y += angD(A[i + 2], g.rotation.y) * (1 - Math.exp(-dt * 6));
  const walk = an.a.acts.WalkSlow;
  if (A[i + 3] && walk) { G.playAnim(an.a, 'WalkSlow', 0.45); walk.timeScale = A[i + 4] || 1; } else G.playAnim(an.a, 'Idle', 0.5);
  return true;
}
// «Начать» в окне героя: в режиме входа по коду — подключаемся к хутору друга
export function menuStart(look) {
  if (!C.joinMode) return false;
  if (G.goFull) G.goFull();   // полный экран — сразу по нажатию (позже браузер не разрешит)
  join(look); return true;
}
// шаг в деле дня (из progress). В игре вместе награду платит только хозяин и только один раз
// (payTasks): иначе двое, закрыв дело одновременно, получили бы её дважды или ни разу.
export function taskStep(t) {
  if (!C.role) return false;
  if (t.c >= t.n) { G.sfx('coins', 0.5); G.toast(`Дело сделано: ${t.text} · +10 монет`); }
  if (C.role === 'host') payTasks();
  allDoneToast();
  return true;
}
function payTasks() {
  const S = G.S; if (C.role !== 'host' || !Array.isArray(S.tasks)) return;
  let n = 0;
  for (const t of S.tasks) if (isObj(t) && t.c >= t.n && !C.paid.has(t)) { C.paid.add(t); n++; }
  if (!n) return;
  let add = 10 * n;
  if (S.tasks.every(t => C.paid.has(t))) add += 25;   // последнее из дел дня — бонус (ровно один раз: каждое дело оплачивается однажды)
  S.coins += add; S.earned = (S.earned || 0) + add; S.taskCoins = (S.taskCoins || 0) + add;
  G.updateBar();
}
// уже оплаченное до открытия комнаты (в одиночной игре награда выдаётся сразу)
function markPaid() { C.paid = new WeakSet(); for (const t of G.S.tasks || []) if (isObj(t) && t.c >= t.n) C.paid.add(t); }
function allDone() { const T = G.S.tasks; return Array.isArray(T) && T.length > 0 && T.every(x => isObj(x) && x.c >= x.n); }
function allDoneToast() {
  if (C.allDay === G.S.day || !allDone()) return;
  C.allDay = G.S.day;
  setTimeout(() => { G.sfx('coins', 0.7); G.toast('Все дела дня сделаны! Бонус +25 монет'); }, 1200);
}
/* [fix:coop] «кто первый»: то, что на хуторе берут один раз (подарок соседа, ящик, посылка, кошелёк, товар купца,
   сыр и копчёная рыба, мелочи у опушки, яйца, мёд, перо), — через замок у хозяина. Хозяин — единственный, кто решает:
   замок держит взявший 3 секунды (за это время его изменение доходит до всех), остальным — «уже берёт другой».
   Тот же игрок берёт подряд без ожидания (купить два пакетика). Один, без комнаты, — сразу.
   fn вызывается позже (у гостя — после ответа хозяина), поэтому внутри fn состояние надо проверить заново. */
const CLAIM_RE = /^[\w.:-]{1,64}$/, LOCK_MS = 3000;
function lockFor(key, who) {
  const now = performance.now(), L = C.locks.get(key);
  if (L && L.who !== who && L.until > now) return L.who;
  C.locks.set(key, { who, until: now + LOCK_MS });
  if (C.locks.size > 200) for (const [k, v] of C.locks) if (v.until < now) C.locks.delete(k);
  return -1;
}
function claimNo(who, no) {   // не досталось: подсказка, потом no() — вернуть вид (например, кучку на землю)
  const look = who === C.myId ? G.S.look : (C.remotes.get(who) || {}).look;
  G.toast(who >= 0 ? `${nameOf(who)} ${verb(look, 'успела', 'успел')} раньше` : 'Хутор друга не ответил — попробуй ещё раз');
  if (no) no(who);
}
export function claim(key, fn, no) {
  if (!C.role) { fn(); return; }
  key = String(key);
  if (C.role === 'host') { const w = lockFor(key, 0); if (w < 0) fn(); else claimNo(w, no); return; }
  if (!C.ready || !C.host) { claimNo(-1, no); return; }
  const n = ++C.clSeq; C.clWait.set(n, { fn, no, t: performance.now() });
  send(C.host, { t: 'cl', n, k: key });
}
function claimTimeouts(now) { for (const [n, w] of C.clWait) if (now - w.t > 4000) { C.clWait.delete(n); claimNo(-1, w.no); } }
/* [fix4:coop2] «по очереди» (claimTurn): то, что могут сделать оба, но не в один и тот же миг, — купить или продать в лавке и у купца,
   поставить или убрать вещь во дворе, собрать урожай, покормить, подоить. Списки (утки, животные, двор) по сети идут целиком,
   а монеты и запасы — приращениями: сделай двое это одновременно — вещь одного пропадёт, а заплатят оба (или урожай достанется дважды).
   Поэтому второй ждёт, пока изменение первого дойдёт до него (обычно доли секунды), и делает своё уже по новому состоянию:
   fn сама проверяет, хватает ли монет, мест и запаса, не собрали ли уже. Замок тот же, что у claim (у хозяина), только держится
   не 3 с, а пока изменения взявшего не разосланы: хозяин снимает свой после ближайшей рассылки (tick), гость шлёт «cu» следом
   за своими изменениями. Не дождались за TURN_MS — no() и подсказка. Один, без комнаты, — сразу, как раньше. */
const TURN_MS = 6000, TURN_RETRY = 120;
export function claimTurn(key, fn, no) {
  if (!C.role) { fn(); return; }
  key = String(key);
  const t0 = performance.now();
  const run = () => { C.turnDone.add(key); fn(); };
  const again = w => { if (!C.role) return; if (performance.now() - t0 < TURN_MS) setTimeout(attempt, TURN_RETRY); else claimNo(w, no); };
  const attempt = () => {
    if (!C.role) return;   // пока ждали, комната закрылась — в своём хуторе чужое не делаем
    if (C.role === 'host') { const w = lockFor(key, 0); if (w < 0) run(); else again(w); return; }
    if (!C.ready || !C.host) { claimNo(-1, no); return; }
    const n = ++C.clSeq; C.clWait.set(n, { fn: run, no, t: performance.now(), k: key, turn: again });
    send(C.host, { t: 'cl', n, k: key });
  };
  attempt();
}
// сделанное по очереди уже разослано (tick, сразу после flushOps) — замок свободен
function turnRelease() {
  if (C.role === 'host') { for (const k of C.turnDone) { const L = C.locks.get(k); if (L && L.who === 0) C.locks.delete(k); } C.turnDone.clear(); return; }
  const wait = new Set(); for (const w of C.clWait.values()) if (w.k) wait.add(w.k);   // по этому ключу ещё ждём ответа (двойной щелчок) — замок пока держим
  const ks = [...C.turnDone].filter(k => !wait.has(k)); if (!ks.length) return;
  for (const k of ks) C.turnDone.delete(k);
  send(C.host, { t: 'cu', k: ks });
}
/* [fix4:coop2] кнопка лавки в игре вместе: покупки и продажи — по очереди (claimTurn 'shop'). Пока ждали очереди, другой игрок мог купить
   или продать то же самое, а сам игрок — щёлкнуть дважды. Поэтому, если ждали, лавку рисуем заново по нынешнему S и жмём ту же кнопку
   свежей лавки (в ней числа и цены — на сейчас), если это тот же товар с той же ценой и кнопка не погасла; иначе — подсказка.
   Без ожидания (один, или хозяину никто не мешает) — сразу, как раньше. */
const btnSig = b => {
  const r = b && b.closest('.row'), n = r && r.querySelector('.n b'); let s = '';
  if (n) for (const x of n.childNodes) if (x.nodeType === 3) s += x.textContent;   // имя без мелкой приписки («есть 3»)
  return s.trim() + '|' + (b ? b.textContent.trim() : '');
};
export function shopClick(b, run, rerender) {
  const id = b.dataset.fn;
  if (!C.role) { run(id); return; }
  const sig = btnSig(b); let now = true;
  claimTurn('shop', () => {
    if (now) { run(id); return; }
    rerender();
    const bs = [...document.querySelectorAll('#shopBody [data-fn]')], nb = bs.find(x => x.dataset.fn === id && btnSig(x) === sig) || bs.find(x => btnSig(x) === sig);   // [fix4:coop2] строки могли сдвинуться (продана строка выше) — та же кнопка по имени и тексту
    if (nb && !nb.disabled) run(nb.dataset.fn);
    else G.toast(`Пока ты ${verb(G.S.look, 'выбирала', 'выбирал')}, в лавке всё поменялось — глянь ещё раз`);
  });
  now = false;
}

// пока шли к грядке или животному и делали дело, его мог сделать другой игрок: тогда второй раз не делаем
const GONE = { plant: 'Тут уже посадили — или семена этого вида кончились', water: 'Эту грядку уже полили', harvest: 'Урожай с этой грядки уже собрали',
  feed: 'Уже покормили — или корм кончился', milk: 'Уже подоили', collect: 'Уже забрали' };
function stillOk(kind, t) {
  const S = G.S;
  if (t.bed !== undefined) {
    const b = S.bed[t.bed]; if (!b) return false;
    if (kind === 'plant') return !b.c && S.seeds[S.sel] > 0;
    if (kind === 'water') return !!b.c && !b.w && b.st < 3;
    if (kind === 'harvest') return !!b.c && b.st >= 3;
    return true;
  }
  const r = t.animal.rec;
  if (kind === 'feed') return !r.fed && (S.feed > 0 || S.crops.wheat > 0);
  if (kind === 'milk' || kind === 'collect') return r.fed === true && !(r.ready > 0);
  return true;
}
export function guardAct(fn, kind, t) {
  if (!C.role || !fn || !t || !GONE[kind] || (t.bed === undefined && !t.animal)) return fn;
  // [fix4:coop2] по очереди: двое у одной грядки или коровы в один миг — второй проверяет уже после первого (урожай и молоко не дважды)
  const key = t.bed !== undefined ? 'bed' + t.bed : 'an' + t.animal.idx;
  return () => claimTurn(key, () => { if (stillOk(kind, t)) fn(); else G.toast(GONE[kind]); });
}

/* ---------------- состояние: снимок, разница, применение ---------------- */
function shared(S) { const o = {}; for (const k in S) if (!LOCAL.has(k)) o[k] = S[k]; return JSON.parse(JSON.stringify(o)); }
function isAdd(p) { const n = p.length, k = p[0]; return (n === 1 && ADD1.has(k)) || (n === 2 && ADD2.has(k)) || (n === 3 && k === 'tasks' && p[2] === 'c') || (n === 2 && k === 'cr' && ADD_CR.has(p[1])) || (n === 3 && (ADD3[k] || NO).has(p[1])); }
const noisy = p => p.length === 3 && ((p[0] === 'bed' && p[2] === 't') || (p[0] === 'animals' && p[2] === 'ready'));
// разница base → S: op = [путь, значение] | [путь, приращение, 1] | [путь, 0, 2] (удалить)
function walk(a, b, path, out) {
  if (a === b) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) { out.push([path.slice(), clone(b)]); return; }
    for (let i = 0; i < b.length; i++) {
      const x = a[i], y = b[i]; if (x === y) continue;
      path.push(i);
      // другая вещь на том же месте (новое дело, новое животное, саженец вместо пустой лунки) — целиком
      if (isObj(x) && isObj(y) && x.k !== y.k) out.push([path.slice(), clone(y)]); else walk(x, y, path, out);
      path.pop();
    }
    return;
  }
  if (isObj(a) && isObj(b)) {
    for (const k in b) { path.push(k); walk(a[k], b[k], path, out); path.pop(); }
    for (const k in a) if (!(k in b)) { path.push(k); walk(a[k], undefined, path, out); path.pop(); }
    return;
  }
  const na = typeof a === 'number' || a === undefined, nb = typeof b === 'number' || b === undefined;
  if (na && nb && isAdd(path)) { const d = (b || 0) - (a || 0); if (d) out.push([path.slice(), d, 1]); return; }
  if (typeof a === 'number' && typeof b === 'number') {
    if (a !== a && b !== b) return;   // NaN
    if (noisy(path) && (C.role === 'host' || Math.abs(b - a) <= TOL)) return;   // хозяин шлёт их с часами
  }
  out.push(b === undefined ? [path.slice(), 0, 2] : [path.slice(), clone(b)]);
}
function diffS() {
  const S = G.S, B = C.base, out = [], path = [];
  for (const k in S) {
    if (LOCAL.has(k) || k === 'min' || k === 'rain') continue;
    path.length = 0; path.push(k); walk(B[k], S[k], path, out);
  }
  return out;
}
// путь к родителю в S и в base (недостающие контейнеры создаём)
function parents(p) {
  let s = G.S, b = C.base;
  for (let i = 0; i < p.length - 1; i++) {
    const k = p[i], mk = () => (typeof p[i + 1] === 'number' ? [] : {});
    // число или строку контейнером не делаем; недостающий элемент списка (дело, грядка) по кусочку не создаём — рассинхрон, пропускаем
    if ((s[k] != null || Array.isArray(s) || s[k] === null) && !isBox(s[k])) throw new Error('path');   // [fix:coop] s[k] === null: запись уже убрали — поле по кусочку не воскрешаем
    if (!isBox(s[k])) s[k] = mk(); if (!isBox(b[k])) b[k] = mk();
    s = s[k]; b = b[k];
  }
  return [s, b];
}
// записать новое значение, не меняя сами объекты (на них держатся животные, дела и т. п.)
function assignIn(old, v) {
  if (Array.isArray(old) && Array.isArray(v)) { old.length = v.length; for (let i = 0; i < v.length; i++) old[i] = assignIn(old[i], v[i]); return old; }
  if (isObj(old) && isObj(v)) { for (const k in old) if (!(k in v)) delete old[k]; for (const k in v) old[k] = assignIn(old[k], v[k]); return old; }
  return v;
}
/* ---------- проверка всего, что пришло по сети (ops и снимок хозяина) ----------
   Общее состояние потом выводится в интерфейс, в том числе через innerHTML, и по id берутся записи
   из словарей игры (CROPS[id].grow…). Поэтому: только простые данные, строки без разметки и кавычек,
   ключи — простые слова, а id культур, животных, продуктов и т. п. — только известные этой сборке. */
function cleanVal(v, d) {
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= 160 && !BAD_STR.test(v);
  if (d > 6) return false;
  if (Array.isArray(v)) { if (v.length > 400) return false; for (let i = 0; i < v.length; i++) if (!cleanVal(v[i], d + 1)) return false; return true; }
  if (isObj(v)) { let n = 0; for (const k in v) if (++n > 200 || BAD.has(k) || !KEY_RE.test(k) || !cleanVal(v[k], d + 1)) return false; return true; }
  return false;
}
const has = (o, k) => !!o && (typeof k === 'string' || typeof k === 'number') && Object.prototype.hasOwnProperty.call(o, k);
const FISH_IDS = () => Object.fromEntries(Pond.FISH.map(f => [f.id, 1]));
// словари, по которым игра ищет ключи этих полей
// [fix:coop] блюда: RECIPES меняется по выученным рецептам (events.js, syncRecipes), поэтому — объединение с NEW_RECIPES, оно постоянное
let dishSet = null;
const DISH_IDS = () => dishSet || (dishSet = Object.fromEntries([...Object.keys(RECIPES), ...Object.keys((G.EV && G.EV.NEW_RECIPES) || {})].map(k => [k, 1])));
const KEYED = { seeds: () => G.CROPS, crops: () => G.CROPS, prod: () => G.PRODUCTS, saplings: () => Orchard.TREES, dishes: DISH_IDS, fishLog: FISH_IDS };
// [fix:coop] новые модули сами проверяют свои поля и id по своим словарям (validRemote): S.cr — critters.js, S.craft — crafts.js, S.ev — events.js, погода — seasons.js
const MODV = { cr: () => G.BY, craft: () => G.CR, ev: () => G.EV, wx: () => G.SEA, wxNext: () => G.SEA };
function known(p, v) {
  const n = p.length, a = p[0];
  if (n === 2 && has(KEYED, a) && !has(KEYED[a](), p[1])) return false;
  if (n === 3) {
    const f = p[2];
    if (a === 'bed' && f === 'c' && v !== null && !has(G.CROPS, v)) return false;
    if (a === 'animals' && f === 'k' && !has(G.ANIMALS, v)) return false;
    if (a === 'orchard' && f === 'k' && v !== null && !has(Orchard.TREES, v)) return false;
    if (a === 'forage' && f === 'k' && !has(Forage.KINDS, v)) return false;
    if (a === 'tasks' && f === 'k' && !has(G.TASKS, v)) return false;
  }
  if (n === 1 && a === 'beds' && !(Number.isInteger(v) && v >= 0 && v <= G.MAX_BEDS)) return false;
  const M = n && has(MODV, a) ? MODV[a]() : null;   // [fix:coop]
  if (M && M.validRemote && !M.validRemote(p, v)) return false;
  if ((n < 4 || (M && n < 8)) && isBox(v)) for (const k in v) if (!known(p.concat([Array.isArray(v) ? +k : k]), v[k])) return false;
  return true;
}
function validOp(op) {
  if (!Array.isArray(op) || !Array.isArray(op[0])) return false;
  const p = op[0]; if (!p.length || p.length > 8 || typeof p[0] !== 'string' || LOCAL.has(p[0])) return false;
  for (const k of p) {
    if (typeof k === 'number') { if (!(Number.isInteger(k) && k >= 0 && k < 1000)) return false; }
    else if (typeof k !== 'string' || BAD.has(k) || !KEY_RE.test(k)) return false;
  }
  if (op[2] === 1) return isAdd(p) && typeof op[1] === 'number' && Number.isFinite(op[1]) && known(p, 0);   // [fix:coop] и ключ приращения — из словаря
  if (op[2] === 2) return true;
  return op[2] === undefined && cleanVal(op[1], 0) && known(p, op[1]);
}
// снимок хозяина при входе
function validState(st) { return isObj(st) && cleanVal(st, 0) && known([], st); }
// вид значения не меняется: число остаётся числом, список — списком, запись — записью
const kindOf = v => (typeof v === 'number' ? 1 : Array.isArray(v) ? 2 : isObj(v) ? 3 : 0);
// [fix:coop] запись может стать null (посылку открыли, просьбу выполнили, рыбу забрали) — иначе у других она оставалась и награду брали дважды.
// Только там, где игра сама так убирает запись: грядка, запасы, курица, счётчики событий… из сети в null не превращаются (иначе чужой пакет роняет кадр)
const NULLABLE = new Set(['ev.req', 'ev.box', 'ev.parcel', 'ev.wish', 'ev.plan', 'ev.stock', 'ev.plan.visit', 'ev.plan.merchant', 'ev.plan.visit.req',
  'ev.req.special', 'ev.plan.visit.req.special', 'ev.box.gift', 'craft.smoke']);
const sameKind = (cur, v, p) => { const a = kindOf(cur); return !a || a === kindOf(v) || (v === null && a === 3 && NULLABLE.has(p.join('.'))); };
// своё изменение уже в S — запоминаем в base
function applyBase(op) {
  const p = op[0]; let b = C.base;
  for (let i = 0; i < p.length - 1; i++) { const k = p[i]; if (!isBox(b[k])) b[k] = typeof p[i + 1] === 'number' ? [] : {}; b = b[k]; }
  const k = p[p.length - 1];
  if (op[2] === 1) b[k] = (+b[k] || 0) + op[1]; else if (op[2] === 2) delete b[k]; else b[k] = clone(op[1]);
}
// чужое изменение: в S и в base. Если у нас самих тут ещё не отправленная правка простого значения — её не трогаем.
// Таймеры грядок и животных (noisy) тикают у каждого сами, поэтому разница с base там не «своя правка»:
// скачок от другого игрока (покормил, полил «в самый раз») принимаем всегда.
function applyRemote(op) {
  const p = op[0], [s, b] = parents(p), k = p[p.length - 1], v = op[1];
  if (op[2] === 1) { if (kindOf(s[k]) > 1) return; s[k] = (+s[k] || 0) + v; b[k] = (+b[k] || 0) + v; return; }
  if (op[2] !== 2 && !sameKind(s[k], v, p)) return;
  if (op[2] === 2 && (p.length < 2 || (p.length === 2 && isBox(s[k])))) return;   // [fix:coop] разделы (запасы, грядки) и их части (ev.rep, craft.bits, cr.hens) из сети не удаляются; поля записей (вчерашняя просьба гостя) — да
  if (typeof k === 'number' && Array.isArray(s) && k > s.length) return;   // списки растут только по одному
  const mine = !noisy(p) && !isBox(s[k]) && !isBox(b[k]) && s[k] !== b[k] && !(s[k] !== s[k] && b[k] !== b[k]);
  if (op[2] === 2) { if (!mine && !Array.isArray(s)) delete s[k]; if (!Array.isArray(b)) delete b[k]; return; }
  if (!mine || isBox(v)) s[k] = assignIn(s[k], clone(v));
  b[k] = clone(v);
}
function applyOps(ops, from) {
  const S = G.S, t = { keys: new Set(), beds: new Set(), allBeds: false };
  const day0 = S.day, tasks0 = (S.tasks || []).map(x => x.k + '|' + (x.c >= x.n ? 1 : 0));
  for (const op of ops) {
    if (!validOp(op)) continue;
    try { applyRemote(op); } catch (e) { continue; }
    const k = op[0][0]; t.keys.add(k);
    if (k === 'bed') { if (op[0].length > 1) t.beds.add(op[0][1]); else t.allBeds = true; }
    if (k === 'beds') t.allBeds = true;
  }
  if (t.keys.has('tasks') && Array.isArray(S.tasks)) {
    // двое закрыли одно дело одновременно: счётчик не выше нужного (у всех одинаково — каждый обрезает сам)
    const BT = C.base && C.base.tasks;
    S.tasks.forEach((x, i) => { if (isObj(x) && x.c > x.n) { x.c = x.n; if (Array.isArray(BT) && isObj(BT[i])) BT[i].c = x.n; } });
    if (C.role === 'host') payTasks();   // награду за дела платит только хозяин
  }
  const dayCh = S.day !== day0;   // [fix:coop] хозяин лёг спать: у гостя сразу время нового дня (часы пришли раньше изменений), потом вид
  if (C.role === 'guest' && dayCh) { const m = C.clkNext; C.clkNext = null; if (m && m.d === S.day) onClock(m); else S.min = G.DAY_START; }
  refreshViews(t, dayCh);
  // дело, закрытое другим игроком
  if (t.keys.has('tasks') && S.day === day0 && Array.isArray(S.tasks)) {
    S.tasks.forEach((x, i) => { if (tasks0[i] === x.k + '|0' && x.c >= x.n) G.toast(`${nameOf(from)}: дело сделано — ${x.text}`); });
    allDoneToast();
  }
  if (C.role === 'guest' && dayCh) morning();
}
function refreshViews(t, dayCh) {
  const K = t.keys, S = G.S;
  if (t.allBeds) for (let i = 0; i < G.MAX_BEDS; i++) G.refreshBed(i);
  else for (const i of t.beds) if (i >= 0 && i < G.MAX_BEDS) G.refreshBed(i);
  if (K.has('orchard')) Orchard.refreshAll();
  if (K.has('forage') || K.has('forageDay')) Forage.ensureToday();
  if ((K.has('upg') || K.has('feed')) && G.X.refreshUpgradesView) G.X.refreshUpgradesView();
  if (K.has('rod')) Pond.rodChanged();
  if (K.has('animals')) {   // новое животное из лавки — в загон; записи держим общими с S
    while (G.animals.length < S.animals.length) G.spawnAnimal(S.animals[G.animals.length], G.animals.length);
    for (const an of G.animals) if (S.animals[an.idx]) an.rec = S.animals[an.idx];
  }
  if (K.has('tasks')) G.renderTasks();
  if (K.has('house') || K.has('dishes')) G.IN.refresh();
  // [fix:coop] новые модули: перерисовать из S то, что изменил другой игрок (куры, утки, ульи, гнездо, перья; мелочи, двор, сыр, коптильня;
  // гости, ярмарка, посылка, украшения, рецепты). Только для пришедших путей, не каждый кадр; при смене дня — и утренний сброс вида
  if (K.has('cr') || dayCh) G.BY.syncRemote(dayCh);
  if (K.has('craft') || dayCh) G.CR.syncRemote(dayCh);
  if (K.has('ev') || dayCh) { G.EV.syncRemote(dayCh); if (K.has('ev')) G.IN.refresh(); }   // выученный рецепт — в печи и в лавке
  G.updateBar(); G.updateHud(); G.renderShop();
}

/* ---------------- связь ---------------- */
let peerLib = null;
function loadPeer() {
  if (window.peerjs) return Promise.resolve(window.peerjs.Peer);
  if (!peerLib) peerLib = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = './lib/peerjs.min.js'; s.async = true;
    s.onload = () => (window.peerjs ? res(window.peerjs.Peer) : rej(new Error('peerjs')));
    s.onerror = () => { peerLib = null; s.remove(); rej(new Error('peerjs')); };
    document.head.appendChild(s);
  });
  return peerLib;
}
function send(conn, m) { try { if (conn && conn.open) conn.send(m); } catch (e) { /* соединение закрывается */ } }
function bcast(m, except) {
  if (C.role === 'guest') { send(C.host, m); return; }
  for (const g of C.guests.values()) if (g.id !== except) send(g.conn, m);
}
const PEER_OPT = { debug: 0 };
const errText = type => ({
  'peer-unavailable': `Комната ${C.joinCode} не найдена. Проверь код и что друг не закрыл игру.`,
  'network': 'Нет связи с сервером комнат. Проверь интернет и попробуй ещё раз.',
  'server-error': 'Сервер комнат не отвечает. Попробуй чуть позже.',
  'socket-error': 'Нет связи с сервером комнат. Проверь интернет и попробуй ещё раз.',
  'socket-closed': 'Связь с сервером комнат оборвалась. Попробуй ещё раз.',
  'browser-incompatible': 'Этот браузер не умеет играть по сети. Попробуй Chrome, Edge, Firefox или Safari посвежее.',
  'webrtc': 'Не получилось соединиться напрямую. Иногда мешает сеть (рабочий Wi-Fi, VPN) — попробуйте другую.',
}[type] || 'Не получилось соединиться. Попробуй ещё раз.');
const noText = why => ({
  full: 'В комнате уже четверо — больше не помещается.',
  ver: 'У вас разные версии игры. Обновите страницу (Ctrl+F5) оба и попробуйте снова.',
  menu: 'Друг сейчас в главном меню — пусть вернётся в игру и откроет комнату заново.',
}[why] || 'Хозяин не пустил в комнату.');
function makeCode() { let s = ''; for (let i = 0; i < 4; i++) s += ABC[Math.random() * ABC.length | 0]; return s; }
export function normCode(s) { let o = ''; for (const ch of String(s || '').toUpperCase()) { const c = CYR[ch] || ch; if (ABC.includes(c)) o += c; } return o.slice(0, 5); }
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
function cleanLook(l) {
  const o = G.CH.normLook(isObj(l) ? l : null, 'farmer'), hex = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
  return { t: o.t, skin: o.skin, hair: hex(o.hair), top: hex(o.top), bottom: hex(o.bottom) };
}
const hostWho = () => verb(C.remotes.get(0) && C.remotes.get(0).look, 'хозяйка хутора', 'хозяин хутора');
const defName = (look, host) => (host ? verb(look, 'Хозяйка', 'Хозяин') : verb(look, 'Гостья', 'Гость'));
function nameOf(id) { if (id === C.myId) return C.myName; const R = C.remotes.get(id); return R ? R.name : 'Друг'; }
function loadPrefs() { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { return {}; } }
function savePrefs(p) { try { localStorage.setItem(LS, JSON.stringify(Object.assign(loadPrefs(), p))); } catch (e) { /* без памяти — не страшно */ } }

/* ---------------- хозяин: открыть комнату ---------------- */
function tryOpen(Peer, code) {
  return new Promise(res => {
    let done = false, peer;
    const fin = v => { if (done) return; done = true; clearTimeout(to); if (v !== 'ok') { try { peer.destroy(); } catch (e) { /* уже */ } } res(v === 'ok' ? peer : v); };
    const to = setTimeout(() => fin('timeout'), 15000);
    try { peer = new Peer(ID_PREFIX + code, PEER_OPT); } catch (e) { fin('browser-incompatible'); return; }
    peer.on('open', () => fin('ok'));
    peer.on('error', e => fin(e && e.type === 'unavailable-id' ? 'taken' : (e && e.type) || 'network'));
  });
}
export async function openRoom() {
  if (C.role || C.opening || G.mode === 'menu') return;
  C.opening = true; G.toast('Открываю комнату…');
  try {
    let Peer; try { Peer = await loadPeer(); } catch (e) { G.toast('Не загрузилась библиотека связи — проверь интернет'); return; }
    for (let i = 0; i < 5; i++) {
      const code = makeCode(), r = await tryOpen(Peer, code);
      if (r === 'taken') continue;
      if (typeof r === 'string') { G.toast(r === 'timeout' ? 'Сервер комнат не отвечает — попробуй ещё раз' : errText(r)); return; }
      if (G.mode === 'menu' || C.role) { r.destroy(); return; }   // пока открывали, ушли в меню
      startHost(r, code); return;
    }
    G.toast('Не получилось подобрать код комнаты — попробуй ещё раз');
  } finally { C.opening = false; }
}
function startHost(peer, code) {
  const S = G.S;
  C.role = 'host'; C.peer = peer; C.code = code; C.myId = 0; C.ready = true;
  C.myName = cleanName(loadPrefs().name) || defName(S.look, true); C.hostName = C.myName;
  C.base = shared(S); C.heard = performance.now();
  markPaid(); C.allDay = allDone() ? S.day : 0;
  peer.on('connection', onConnection);
  peer.on('disconnected', () => setTimeout(() => { if (C.peer === peer && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch (e) { /* позже */ } }, 1500));
  peer.on('error', e => { if (e && (e.type === 'network' || e.type === 'socket-error' || e.type === 'server-error')) G.toast('Связь с сервером комнат пропала — новые гости пока не войдут; кто уже здесь, играет дальше'); });
  renderBadge(); renderPause(); showRoomInfo(true);
}
function showRoomInfo(fresh) {
  if (!C.role) return;
  const list = [`<li>${esc(C.myName)}${C.role === 'host' ? ' — ' + verb(G.S.look, 'хозяйка', 'хозяин') + ' хутора' : ''} (это ты)</li>`];
  for (const R of C.remotes.values()) list.push(`<li>${esc(R.name)}${R.id === 0 ? ' — ' + verb(R.look, 'хозяйка', 'хозяин') + ' хутора' : ''}</li>`);
  const head = C.role === 'host'
    ? `<p>${fresh ? 'Комната открыта. ' : ''}Скажи другу код — он вводит его в главном меню: «Играть вместе» → «Войти по коду». Можно до трёх гостей.</p>`
    : `<p>Ты в гостях, ${hostWho()} — ${esc(C.hostName)}. Хутор общий: монеты, запасы и дела — на всех, лейка у каждого своя. Ночь наступает, когда хозяин ложится спать. Твои сохранения не меняются.</p>`;
  G.info(C.role === 'host' ? 'Игра вместе' : 'В гостях',
    `${head}<div class="cocodeBig">${C.code}</div><div class="mrow" style="margin-bottom:8px"><button class="btn ghost" id="coCopy">Скопировать приглашение</button></div>`
    + `<p style="margin:4px 0 2px"><b>На хуторе:</b></p><ul class="colist">${list.join('')}</ul><p class="conote">Выйти — Esc (или кнопка меню) → «${C.role === 'host' ? 'Закрыть комнату' : 'Выйти из комнаты'}».</p>`);
  const b = G.$('coCopy');
  if (b) b.onclick = () => {
    const url = location.origin + location.pathname + '?room=' + C.code;
    const txt = `Заходи ко мне на «Тихий хутор»: ${url} (код комнаты ${C.code})`;
    const ok = () => { b.textContent = 'Скопировано'; }, bad = () => { b.textContent = `Ссылка: ${url}`; b.style.whiteSpace = 'normal'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, bad); else bad();
  };
}
function onConnection(conn) {
  const t0 = performance.now();
  conn.on('data', m => onGuestData(conn, m));
  conn.on('close', () => { if (conn.__gid) dropGuest(conn.__gid, 'left'); });
  conn.on('error', () => { if (conn.__gid) dropGuest(conn.__gid, 'lost'); });
  setTimeout(() => { if (!conn.__gid && performance.now() - t0 >= 9000) try { conn.close(); } catch (e) { /* уже */ } }, 9000);   // так и не поздоровался
}
function refuse(conn, why) { send(conn, { t: 'no', why }); setTimeout(() => { try { conn.close(); } catch (e) { /* уже */ } }, 600); }
function onHello(conn, m) {
  if (C.role !== 'host') return refuse(conn, 'menu');
  if (m.v !== VER || m.fp !== fingerprint()) return refuse(conn, 'ver');
  if (C.guests.size >= MAX_GUESTS) return refuse(conn, 'full');
  if (G.mode === 'menu') return refuse(conn, 'menu');
  let id = 1; while (C.guests.has(id)) id++;
  const look = cleanLook(m.look), name = cleanName(m.name) || defName(look, false);
  // всё, что уже изменилось, — сначала остальным, иначе новичок получит это дважды (в снимке и приращением)
  flushOps(); C.base = shared(G.S);
  const players = [{ i: 0, name: C.myName, look: cleanLook(G.S.look), p: myPose(performance.now()) }];
  for (const R of C.remotes.values()) players.push({ i: R.id, name: R.name, look: R.look, p: R.lastMsg || null });
  conn.__gid = id;
  const R = addRemote(id, name, look);
  C.guests.set(id, { id, conn, R, heard: performance.now() });
  send(conn, { t: 'welcome', v: VER, fp: fingerprint(), you: id, code: C.code, state: shared(G.S), players, sp: C.lastSpeed, an: animalsMsg() });
  bcast({ t: 'join', i: id, name, look }, id);
  G.toast(`${name} ${verb(look, 'пришла', 'пришёл')} на хутор`); G.sfx('door', 0.4);
  renderBadge(); renderPause();
}
function onGuestData(conn, m) {
  if (!isObj(m)) return;
  const g = conn.__gid ? C.guests.get(conn.__gid) : null;
  if (!g) { if (m.t === 'hello' && !conn.__gid) onHello(conn, m); return; }
  g.heard = performance.now();
  if (m.t === 'p') { m.i = g.id; pushPose(g.R, m); bcast(m, g.id); }
  else if (m.t === 'cl') { if (Number.isInteger(m.n) && typeof m.k === 'string' && CLAIM_RE.test(m.k)) { const w = lockFor(m.k, g.id); send(conn, { t: 'clr', n: m.n, ok: w < 0, w }); } }   // [fix:coop] «кто первый»
  else if (m.t === 'cu') { if (Array.isArray(m.k)) for (const k of m.k.slice(0, 20)) { const L = typeof k === 'string' ? C.locks.get(k) : null; if (L && L.who === g.id) C.locks.delete(k); } }   // [fix4:coop2] гость разослал сделанное по очереди — замок свободен (его ops пришли раньше)
  else if (m.t === 'ops' && Array.isArray(m.ops)) {
    const ops = m.ops.slice(0, 600).filter(o => validOp(o) && !HOST_ONLY.has(o[0][0])); if (!ops.length) return;   // [fix:coop] день и погоду ведёт только хозяин
    applyOps(ops, g.id);
    bcast({ t: 'ops', f: g.id, ops }, g.id);
    // «последнее побеждает» — по порядку хозяина: автору тоже, чтобы у всех было одинаково (приращения ему не нужны)
    const lww = ops.filter(o => o[2] !== 1); if (lww.length) send(g.conn, { t: 'ops', f: g.id, ops: lww });
  } else if (m.t === 'away') { g.R.away = !!m.v; tagText(g.R); bcast({ t: 'away', i: g.id, v: !!m.v }, g.id); }
  else if (m.t === 'bye') dropGuest(g.id, 'left');
}
function dropGuest(id, why) {
  const g = C.guests.get(id); if (!g) return;
  C.guests.delete(id); try { g.conn.close(); } catch (e) { /* уже */ }
  const R = g.R; removeRemote(id);
  bcast({ t: 'leave', i: id, why });
  if (C.role === 'host') G.toast(why === 'lost' ? `${R.name}: связь прервалась` : `${R.name} ${verb(R.look, 'ушла', 'ушёл')} с хутора`);
  renderBadge(); renderPause();
}

/* ---------------- гость: войти по коду ---------------- */
async function join(look) {
  if (C.joining || C.role) return;
  const code = C.joinCode, warn = G.$('newWarn'), btn = G.$('mStart'), token = {};
  C.joining = token; C.joinLook = cleanLook(look);
  C.myName = cleanName(loadPrefs().name) || defName(C.joinLook, false);
  savePrefs({ look: C.joinLook });
  warn.textContent = `Соединяюсь с хутором ${code}…`; btn.disabled = true;
  const fail = msg => {
    if (C.joining !== token) return;
    C.joining = null; clearTimeout(to);
    if (C.peer) { try { C.peer.destroy(); } catch (e) { /* уже */ } C.peer = null; }
    C.host = null; warn.textContent = msg; btn.disabled = false;
  };
  const to = setTimeout(() => fail('Хутор друга не отвечает. Проверьте интернет и код; иногда мешает сеть (рабочий Wi-Fi, VPN).'), 25000);
  let Peer; try { Peer = await loadPeer(); } catch (e) { fail('Не загрузилась библиотека связи — проверь интернет и обнови страницу.'); return; }
  if (C.joining !== token) return;
  let peer; try { peer = new Peer(PEER_OPT); } catch (e) { fail(errText('browser-incompatible')); return; }
  C.peer = peer;
  peer.on('error', e => { if (C.joining === token) fail(errText(e && e.type)); });
  peer.on('open', () => {
    if (C.joining !== token) return;
    const conn = peer.connect(ID_PREFIX + code, { reliable: true }); C.host = conn;
    conn.on('open', () => send(conn, { t: 'hello', v: VER, fp: fingerprint(), name: C.myName, look: C.joinLook }));
    conn.on('data', m => {
      if (!isObj(m)) return;
      C.heard = performance.now();
      if (C.joining === token) {
        if (m.t === 'welcome') {
          // другая сборка игры (не обновилась страница) или испорченный снимок — не входим, иначе чужие id уронят игру
          if (m.v !== VER || m.fp !== fingerprint() || !validState(m.state)) { fail(noText('ver')); return; }
          clearTimeout(to); C.joining = null; onWelcome(m);
        }
        else if (m.t === 'no') fail(noText(m.why));
        else C.queue.push(m);
        return;
      }
      onHostData(m);
    });
    const gone = () => { if (C.joining === token) fail('Хутор друга закрыл соединение. Попробуй ещё раз.'); else if (C.role === 'guest' && C.host === conn) lost('Связь с хутором прервалась.'); };
    conn.on('close', gone); conn.on('error', gone);
  });
}
async function onWelcome(m) {
  // общее — из снимка хозяина, личное — своё: свой герой, полная лейка
  const d = Object.assign(G.fresh(), pick(m.state), { look: C.joinLook, who: G.CH.templateOf(C.joinLook.t).sex === 'm' ? 'farmer2' : 'farmer', help: true, inHouse: false });
  d.water = d.canCap || 8;
  C.role = 'guest'; C.myId = m.you | 0; C.code = normCode(m.code); C.ready = false; C.hostSpeed = Number.isFinite(m.sp) ? clamp(m.sp, 0, 8) : 1; C.anim = Array.isArray(m.an) && m.an.every(Number.isFinite) ? m.an : null;
  setJoinMode(false);
  try { await G.startGame(0, d, false); } catch (e) { console.error(e); lost('Не получилось войти на хутор.'); return; }
  if (C.role !== 'guest') return;
  if (G.P) { const g = G.P.g; g.position.x += 1.1 * C.myId; g.position.z += 0.5 * C.myId; g.rotation.y -= 0.4; }   // у крыльца, рядом с хозяином, а не в нём
  C.base = shared(G.S); C.ready = true; C.heard = performance.now();
  C.allDay = allDone() ? G.S.day : 0;
  for (const p of Array.isArray(m.players) ? m.players : []) {
    const look = cleanLook(p.look), id = p.i | 0; if (id === C.myId) continue;
    const R = addRemote(id, cleanName(p.name) || defName(look, id === 0), look);
    if (id === 0) C.hostName = R.name;
    if (isObj(p.p)) pushPose(R, p.p);
  }
  const q = C.queue; C.queue = []; for (const x of q) onHostData(x);
  renderBadge(); renderPause();
  G.sfx('door', 0.4);
  setTimeout(() => showRoomInfo(false), 500);
}
// общие поля из снимка хозяина (кроме личных)
function pick(state) { const o = {}; if (isObj(state)) for (const k in state) if (!LOCAL.has(k) && !BAD.has(k)) o[k] = state[k]; return o; }
// отпечаток содержимого сборки: словари (культуры, продукты, животные, дела, рецепты, дары леса, деревья, рыбы)
// и устройство сохранения. Разные сборки (у друга закэширована старая страница) в одну комнату не пускаем.
let fpCache = '';
function fingerprint() {
  if (fpCache) return fpCache;
  const keys = o => Object.keys(o || {}).sort().join(',');
  const shape = v => (Array.isArray(v) ? '[' + (v.length ? shape(v[0]) : '') + ']'
    : isObj(v) ? '{' + Object.keys(v).sort().map(k => k + ':' + shape(v[k])).join(',') + '}' : typeof v);
  const d = G.fresh(); try { G.IN.normalize(d); G.X.migrate(d); } catch (e) { /* без нормализации — по одним полям fresh() */ }
  const s = [VER, keys(G.CROPS), keys(G.PRODUCTS), keys(G.ANIMALS), keys(G.TASKS), keys(DISH_IDS()), keys(Forage.KINDS), keys(Orchard.TREES),   // [fix:coop] рецепты — постоянный словарь: выученные у хозяина не делают «другую версию»
    Pond.FISH.map(f => f.id).join(','), shape(d)].join('|');
  let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }   // FNV-1a
  return (fpCache = (h >>> 0).toString(36) + '.' + s.length.toString(36));
}
function onHostData(m) {
  if (!C.ready) { C.queue.push(m); return; }
  switch (m.t) {
    case 'p': if (m.i !== C.myId) { const R = C.remotes.get(m.i); if (R) pushPose(R, m); } break;
    case 'ops': if (Array.isArray(m.ops)) applyOps(m.ops, m.f); break;
    case 'clk': onClock(m); break;
    case 'clr': { const w = C.clWait.get(m.n); if (w) { C.clWait.delete(m.n); if (m.ok === true) w.fn(); else if (w.turn && Number.isInteger(m.w) && m.w >= 0) w.turn(m.w); else claimNo(Number.isInteger(m.w) ? m.w : -1, w.no); } break; }   // [fix:coop]; [fix4:coop2] «по очереди» — ждём и спрашиваем снова
    case 'an': if (Array.isArray(m.a) && m.a.length <= 500 && m.a.every(Number.isFinite)) C.anim = m.a; break;
    case 'join': if (m.i !== C.myId) { const look = cleanLook(m.look), R = addRemote(m.i | 0, cleanName(m.name) || defName(look, false), look); G.toast(`${R.name} ${verb(look, 'пришла', 'пришёл')} на хутор`); renderBadge(); renderPause(); } break;
    case 'leave': { const R = C.remotes.get(m.i); if (R) { G.toast(m.why === 'lost' ? `${R.name}: связь прервалась` : `${R.name} ${verb(R.look, 'ушла', 'ушёл')} с хутора`); removeRemote(m.i); renderBadge(); renderPause(); } break; }
    case 'away': { const R = C.remotes.get(m.i); if (R) { R.away = !!m.v; tagText(R); } break; }
    case 'bye': { const hl = C.remotes.get(0) && C.remotes.get(0).look;
      lost(m.why === 'menu' ? `${C.hostName} ${verb(hl, 'ушла', 'ушёл')} в главное меню — комната закрыта.`
        : m.why === 'gone' ? `${C.hostName} ${verb(hl, 'закрыла', 'закрыл')} игру — комната закрыта.`
        : `${C.hostName} ${verb(hl, 'закрыла', 'закрыл')} комнату.`); break; }
  }
}
function onClock(m) {
  const S = G.S, B = C.base;
  if (Number.isFinite(m.d) && m.d !== S.day) { if (m.d > S.day) C.clkNext = m; return; }   // [fix:coop] часы нового дня пришли раньше изменений — применим вместе с ними (applyOps)
  if (Number.isFinite(m.min)) S.min = m.min;
  if (Number.isFinite(m.rain)) S.rain = m.rain;
  C.hostSpeed = Number.isFinite(m.sp) ? clamp(m.sp, 0, 8) : 1;
  const sync = (arr, list, blist, key) => {
    if (!Array.isArray(arr) || !Array.isArray(list) || !Array.isArray(blist)) return;
    for (let i = 0; i < arr.length && i < list.length; i++) {
      const s = list[i], b = blist[i]; if (!isObj(s) || !isObj(b) || !Number.isFinite(arr[i])) continue;
      if (Math.abs((+s[key] || 0) - (+b[key] || 0)) <= TOL) s[key] = arr[i];   // своё свежее (полил «в самый раз», покормил) не затираем
      b[key] = arr[i];
    }
  };
  sync(m.bt, S.bed, B.bed, 't'); sync(m.ar, S.animals, B.animals, 'ready');
}
// хозяин лёг спать: у гостя — утро
function morning() {
  const f = G.$('fade'); f.style.opacity = '1';
  setTimeout(() => {   // [fix:coop] время нового дня уже стоит (applyOps) — здесь только затемнение и сводка с погодой
    f.style.opacity = '0';
    let wx = ''; try { wx = G.SEA.morningNote(); } catch (e) { /* без прогноза */ }
    // [fix4:coop2] новости дня, как у хозяина: письмо в доме (S.house.mail) и события (ярмарка, посылка, гость, ящик — S.ev.morn, events.js newDay)
    const S = G.S, mo = S.ev && S.ev.morn, news = isObj(mo) && mo.d === S.day && Array.isArray(mo.t) ? mo.t.filter(x => typeof x === 'string').map(esc).join(' ') : '';
    const mail = S.house && S.house.mail ? '<p>На столе в доме ждёт письмо.</p>' : '';
    G.info(`Утро, день ${G.S.day}`, `<p>${esc(C.hostName)} ${verb(C.remotes.get(0) && C.remotes.get(0).look, 'легла', 'лёг')} спать — на хуторе наступило утро. Политые грядки за ночь подросли, дела на день — новые.</p>${mail}${wx}${news ? `<p>${news}</p>` : ''}`);
  }, 900);
}
// связь потеряна или хозяин закрыл комнату: гость — в главное меню
function lost(msg) {
  if (C.role !== 'guest') return;
  C.lostMsg = msg;
  const b = G.$('pMenu'); if (b && b.onclick) b.onclick(); else leave();
}

/* ---------------- выход ---------------- */
export function leave(why) {
  const role = C.role, peer = C.peer;
  if (role === 'host') for (const g of C.guests.values()) send(g.conn, { t: 'bye', why: why || 'closed' });
  if (role === 'guest' && C.host) send(C.host, { t: 'bye' });
  for (const id of [...C.remotes.keys()]) removeRemote(id);
  C.role = null; C.peer = null; C.host = null; C.guests.clear(); C.base = null; C.ready = false; C.queue = []; C.anim = null; C.code = ''; C.hostSpeed = 1; C.joining = null;
  C.locks.clear(); C.clWait.clear(); C.clkNext = null; C.turnDone.clear();   // [fix:coop], [fix4:coop2]
  if (peer) setTimeout(() => { try { peer.destroy(); } catch (e) { /* уже */ } }, 400);   // «до свидания» успеет уйти
  renderBadge(); renderPause();
  return role;
}
async function restoreLocal() {
  // в меню на фоне — снова свой хутор (из последнего сохранения)
  const l = G.latestSlot(), d = l ? l.d : G.fresh();
  d.look = G.CH.normLook(d.look, d.who);
  try { await G.ensureProto(d.look.t); } catch (e) { return; }
  if (G.mode === 'menu' && !C.role) G.applyState(d);
}

/* ---------------- обмен 10 раз в секунду ---------------- */
function myPose(now) {
  const P = G.P; if (!P) return null;
  const g = P.g, CH = G.CH, mode = CH.playerMode(), pi = CH.playerInternals();
  let m = 0, k = '';
  if (mode === 'action' && pi.act) { m = 1; k = pi.act.kind; if (pi.act !== C.lastAct) { C.lastAct = pi.act; C.actSeq++; } }
  else { C.lastAct = null; if (mode === 'sit') m = 2; else if (mode === 'lie') m = 3; }
  const tg = m === 1 || G.approaching ? G.target || '' : '';
  return { t: 'p', i: C.myId, ts: Math.round(now), x: r3(g.position.x), z: r3(g.position.z), y: r3(g.position.y), r: r3(g.rotation.y), s: r2(C.mySpeed), m, k, q: C.actSeq, in: G.IN.inside ? 1 : 0, tg };
}
function animalsMsg() {
  const a = [];
  for (const an of G.animals) {
    const g = an.a.g, w = an.a.cur && an.a.cur === an.a.acts.WalkSlow;
    a.push(r2(g.position.x), r2(g.position.z), r2(g.rotation.y), w ? 1 : 0, w ? r2(an.a.acts.WalkSlow.timeScale) : 0);
  }
  return a;
}
function flushOps() {
  if (!C.base || !G.S) return;
  const ops = diffS(); if (!ops.length) return;
  for (const op of ops) applyBase(op);
  bcast({ t: 'ops', f: C.myId, ops });
}
function tick() {
  if (!C.role || !C.ready || !G.S) return;
  const now = performance.now(), P = G.P; C.tickN++;
  // скорость героя — по смещению между отправками (для темпа шагов у других)
  if (P) {
    const g = P.g.position, lp = C.lp;
    if (lp) { const dt = (now - lp.t) / 1000; if (dt > 0.02) { const v = Math.hypot(g.x - lp.x, g.z - lp.z) / dt; C.mySpeed = v > 12 ? 0 : C.mySpeed * 0.35 + v * 0.65; } }
    C.lp = { x: g.x, z: g.z, t: now };
  }
  const alone = C.role === 'host' && !C.guests.size;
  if (!alone) {
    const pm = myPose(now); if (pm) bcast(pm);
    if (C.role === 'host' && G.S.day !== C.clkDay) sendClock();   // [fix:coop] новый день: часы — раньше изменений, гость не живёт вчерашним временем
    flushOps();
    if (C.role === 'host') {
      if (C.tickN % 2 === 0) bcast({ t: 'an', a: animalsMsg() });
      if (C.tickN % 10 === 0) sendClock();
    }
  }   // хозяин один: ничего не шлём (базу освежит приход гостя)
  if (C.turnDone.size) turnRelease();   // [fix4:coop2] после рассылки: сделанное по очереди у всех — замок свободен
  if (C.clWait.size) claimTimeouts(now);   // [fix:coop]
  // молчание — связь потеряна
  if (C.role === 'host') { for (const g of [...C.guests.values()]) if (now - g.heard > LOST_MS) dropGuest(g.id, 'lost'); }
  else if (now - C.heard > LOST_MS) lost('Хутор друга перестал отвечать — связь потеряна.');
  if (C.role === 'guest') guardGuest();
}
function sendClock() { const S = G.S; C.clkDay = S.day; bcast({ t: 'clk', d: S.day, min: r2(S.min), rain: r2(S.rain || 0), sp: C.lastSpeed, bt: S.bed.map(b => r2(b.t || 0)), ar: S.animals.map(a => r2(a.ready || 0)) }); }   // [fix:coop] d — чей это день

// у гостя кровать: спать ложится хозяин (ночь — общая), вздремнуть тоже нельзя — время у всех одно
let bedWrapped = false;
function guardGuest() {
  if (bedWrapped) return;
  const it = G.inter.find(i => i.id === 'in_bed'); if (!it) return;
  bedWrapped = true;
  const act = it.act, label = it.label;
  it.act = () => (C.role === 'guest' ? G.toast(`Время на хуторе общее: ночь наступит, когда ${C.hostName} ляжет спать`) : act());
  it.label = () => (C.role === 'guest' ? 'Кровать (спать ложится хозяин хутора)' : label());
}

/* ---------------- аватары других игроков ---------------- */
const _v = new THREE.Vector3(), _s = { x: 0, z: 0, y: 0, r: 0, s: 0, m: 0, k: '', q: 0, in: 0 };
function addRemote(id, name, look) {
  let R = C.remotes.get(id); if (R) return R;
  R = { id, name, look, inst: null, buf: [], off: undefined, key: '', props: {}, hold: null, holdA: null, ml: 0, tg: '', tgA: -1, heard: performance.now(), away: false, lastMsg: null,
    tag: null, tagOn: false, tx: -1e9, ty: -1e9, top: -1 };
  C.remotes.set(id, R); C.list = [...C.remotes.values()];
  const tag = document.createElement('div'); tag.className = 'coTag'; tag.style.display = 'none'; G.$('ui').appendChild(tag); R.tag = tag; tagText(R);
  G.ensureProto(look.t).then(proto => {
    if (C.remotes.get(id) !== R) return;
    const inst = G.CH.createCharacter(proto, look);
    inst.g.userData.dyn = true; inst.g.name = 'coopAvatar'; inst.g.visible = false;   // подвижная тень (shadowcache.js)
    G.scene.add(inst.g); R.inst = inst; G.CH.play(inst, 'idle', { fade: 0 });
  }).catch(() => { /* модель не скачалась — останется только имя */ });
  return R;
}
function tagText(R) { if (R.tag) R.tag.textContent = R.name + (R.away ? ' · ' + verb(R.look, 'отошла', 'отошёл') : ''); }
function removeRemote(id) {
  const R = C.remotes.get(id); if (!R) return;
  C.remotes.delete(id); C.list = [...C.remotes.values()];
  if (R.inst) { for (const k in R.props) R.props[k].traverse(o => { if (o.isMesh) o.geometry.dispose(); }); G.CH.disposeCharacter(R.inst); }
  if (R.tag) R.tag.remove();
}
function pushPose(R, m) {
  if (!Number.isFinite(m.x) || !Number.isFinite(m.z) || !Number.isFinite(m.ts)) return;
  const now = performance.now(), o = now - m.ts, fin = v => (Number.isFinite(v) ? v : 0);
  R.off = R.off === undefined || o < R.off ? o : R.off + (o - R.off) * 0.02;   // наименьшая задержка, медленно подстраиваемся
  const b = R.buf; if (b.length && m.ts <= b[b.length - 1].t) return;
  const k = typeof m.k === 'string' && /^[a-z_]{1,24}$/i.test(m.k) ? m.k : '';
  b.push({ t: m.ts, x: m.x, z: m.z, y: fin(m.y), r: fin(m.r), s: fin(m.s), m: m.m | 0, k, q: m.q | 0, in: m.in ? 1 : 0 });
  if (b.length > 30) b.shift();
  const tg = typeof m.tg === 'string' && m.tg.length < 24 ? m.tg : '';
  if (tg !== R.tg) { R.tg = tg; R.tgA = /^an\d+$/.test(tg) ? parseInt(tg.slice(2), 10) : -1; }   // у какого животного стоит — разбираем раз, не каждый кадр
  R.ml = m.m | 0; R.heard = now; R.lastMsg = m;
}
function sampleAt(R, rt, o) {
  const b = R.buf, n = b.length;
  let a = b[n - 1], c = a, k = 0;
  if (rt <= b[0].t) a = c = b[0];
  else if (rt < b[n - 1].t) { let i = n - 1; while (i > 0 && b[i - 1].t > rt) i--; a = b[i - 1]; c = b[i]; k = (rt - a.t) / Math.max(1, c.t - a.t); }
  if (Math.abs(c.x - a.x) + Math.abs(c.z - a.z) > 6) { a = c; k = 0; }   // перенос (вошёл в дом) — без пролёта
  o.x = a.x + (c.x - a.x) * k; o.z = a.z + (c.z - a.z) * k; o.y = a.y + (c.y - a.y) * k;
  o.r = a.r + angD(c.r, a.r) * k; o.s = a.s + (c.s - a.s) * k;
  o.m = a.m; o.k = a.k; o.q = a.q; o.in = a.in;
}
const ACT_SND = { plant: 'dig_1', water: 'water_2', harvest: 'pop_1', chop: 'chop_1', feed: 'feed', fill: 'water_1', collect: 'collect', cook: 'pop_2', pickup: 'pop_2' };
function gait(inst, name) { const c = G.CH.getClip(inst.proto, name); return Math.max(0.2, ((c && c.userData.speed) || 1) * inst.scale * (G.CH.GAIT_FIX[name] || 1)); }
function startAct(R, kind, vis) {
  const CH = G.CH, inst = R.inst, d0 = CH.ACTIONS[kind];
  const d = d0 && d0.D && d0.fb ? d0.fb : d0;
  const clip = d && !d0.special && CH.getClip(inst.proto, d.clip);
  if (!clip) { CH.play(inst, 'idle', { fade: 0.25 }); return; }
  const dur = clip.duration, from = (d.from || 0) * dur, loop = !!(d.loop || d.len);
  R.holdA = CH.play(inst, d.clip, { fade: 0.2, restart: true, loop, speed: d.speed || 1, from });
  R.hold = loop ? null : Math.min(dur - 0.001, (d.to ?? 1) * dur);   // доиграли — замираем в рабочей позе, пока дело идёт
  const prop = d.prop || (/^fish/.test(kind) ? 'rod' : null); if (prop) showProp(R, prop, true);
  const snd = ACT_SND[kind];
  if (snd && vis && G.P && G.hasSfx(snd)) {
    const p = inst.g.position, far = Math.hypot(p.x - G.P.g.position.x, p.z - G.P.g.position.z);
    if (far < 26) G.sfx(snd, 0.6, { x: p.x, z: p.z, delay: d0.D ? d0.D * (d0.hit ?? 0.5) : (dur * 0.5) / (d.speed || 1) });
  }
}
function animate(R, s, dt, vis) {
  const inst = R.inst, CH = G.CH;
  let key, loco = null;
  if (s.m === 1 && s.k) key = 'a' + s.q + s.k;
  else if (s.m === 2) key = 'sit'; else if (s.m === 3) key = 'lie';
  else { loco = s.s < 0.2 ? 'idle' : s.s < 1.2 ? 'walk' : 'jog'; key = loco; }
  if (key !== R.key) {
    const prev = R.key; R.key = key; R.hold = null; R.holdA = null;
    for (const p in R.props) R.props[p].visible = false;
    if (prev === 'lie') inst.groundMode = 'feet';
    if (s.m === 1) startAct(R, s.k, vis);
    else if (s.m === 2) CH.play(inst, 'sit_idle', { fade: 0.35 });
    else if (s.m === 3) { const a = CH.play(inst, 'lay_to_idle', { fade: 0.25, loop: false, restart: true }); if (a) { a.time = 0; a.paused = true; } inst.groundMode = 'none'; }
    else CH.play(inst, loco, { fade: 0.25 });
  }
  if (loco && loco !== 'idle' && inst.cur) inst.cur.timeScale = clamp(s.s / gait(inst, loco), 0.5, 2.2);
  if (vis) CH.updateCharacter(inst, dt);
  if (R.hold != null && R.holdA && R.holdA.time >= R.hold) { R.holdA.time = R.hold; R.holdA.paused = true; R.hold = null; }
}
// реквизит в руке другого игрока (как у своего героя, character.js)
const PM = {};
const pmat = c => PM[c] || (PM[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0 }));
function makeProp(name) {
  const g = new THREE.Group();
  const add = (geo, c, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, pmat(c)); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); };
  if (name === 'axe') { add(new THREE.CylinderGeometry(0.017, 0.021, 0.66, 6), '#8a5a32', 0, 0.25, 0); add(new THREE.BoxGeometry(0.045, 0.13, 0.17), '#9aa0a6', 0, 0.5, 0.075); }
  else if (name === 'can') {
    add(new THREE.CylinderGeometry(0.085, 0.095, 0.17, 10), '#6f9fb8', 0, -0.13, 0); add(new THREE.CylinderGeometry(0.011, 0.02, 0.26, 6), '#6f9fb8', 0, -0.1, 0.17, 1.1);
    add(new THREE.CylinderGeometry(0.032, 0.012, 0.045, 8), '#6f9fb8', 0, -0.04, 0.29, 1.1); add(new THREE.BoxGeometry(0.018, 0.05, 0.12), '#6f9fb8', 0, -0.025, 0);
  } else if (name === 'rod') { add(new THREE.CylinderGeometry(0.007, 0.016, 1.5, 5), '#7a5532', 0, 0.6, 0); add(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 8), '#555555', 0, 0.06, 0.04, 0, 0, Math.PI / 2); }
  else if (name === 'hay') add(new THREE.IcosahedronGeometry(0.1, 0), '#d9bd55', 0, 0, 0);
  else if (name === 'bucket') { add(new THREE.CylinderGeometry(0.13, 0.11, 0.22, 12), '#8d8f92', 0, 0.11, 0); add(new THREE.CylinderGeometry(0.115, 0.115, 0.01, 12), '#f4f1e8', 0, 0.2, 0); }
  return g;
}
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bm = new THREE.Matrix4();
function showProp(R, name, on) {
  const inst = R.inst; let p = R.props[name];
  if (!p && on) {
    const pose = G.CH.PROP_POSE[name] || { hand: 'R' }, obj = makeProp(name); p = new THREE.Group(); p.add(obj);
    if (pose.ground) { p.scale.setScalar(1 / inst.scale); p.position.set(-pose.ground[0] / inst.scale, 0, pose.ground[2] / inst.scale); inst.obj.parent.add(p); }
    else {
      const hand = inst.hand[pose.hand || 'R']; if (!hand) return;
      hand.updateWorldMatrix(true, false);
      p.scale.setScalar(1 / ((_v.setFromMatrixScale(hand.matrixWorld).x / inst.g.scale.x) * inst.scale));
      if (pose.up) { _by.fromArray(pose.up).normalize(); _bz.fromArray(pose.fwd); _bz.addScaledVector(_by, -_bz.dot(_by)).normalize(); _bx.crossVectors(_by, _bz); obj.quaternion.setFromRotationMatrix(_bm.makeBasis(_bx, _by, _bz)); }
      if (pose.off) obj.position.fromArray(pose.off);
      hand.add(p);
    }
    R.props[name] = p;
  }
  if (p) p.visible = !!on;
}
function updateRemotes(dt) {
  const now = performance.now(), cam = G.camera, inside = !!G.IN.inside, W = innerWidth, H = innerHeight;
  cam.updateMatrixWorld();
  for (let i = 0; i < C.list.length; i++) {
    const R = C.list[i], inst = R.inst;
    if (!inst || !R.buf.length) { if (R.tagOn) { R.tag.style.display = 'none'; R.tagOn = false; } continue; }
    sampleAt(R, now - R.off - DELAY, _s);
    const g = inst.g, vis = !!_s.in === inside;
    g.visible = vis; g.position.set(_s.x, _s.y, _s.z); g.rotation.y = _s.r;
    animate(R, _s, dt, vis);
    // имя над головой
    let show = false;
    if (vis) {
      _v.set(_s.x, _s.y + (_s.m === 3 ? 0.9 : _s.m === 2 ? 1.6 : 2.05), _s.z);
      const dist = _v.distanceTo(cam.position); _v.project(cam);
      if (_v.z < 1 && dist < 48 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1) {
        show = true;
        // в стиль пишем только заметные изменения: стоящий друг не создаёт строк каждый кадр
        const x = (_v.x * 0.5 + 0.5) * W, y = (-_v.y * 0.5 + 0.5) * H, op = Math.round(clamp((48 - dist) / 12, 0.25, 1) * 20) / 20;
        if (Math.abs(x - R.tx) > 0.5 || Math.abs(y - R.ty) > 0.5) { R.tx = x; R.ty = y; R.tag.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`; }
        if (op !== R.top) { R.top = op; R.tag.style.opacity = String(op); }
      }
    }
    if (show !== R.tagOn) { R.tag.style.display = show ? '' : 'none'; R.tagOn = show; }
  }
}
// хозяин: животное, к которому подошёл гость, стоит смирно (как у своего героя)
function holdAnimals() {
  const now = performance.now();
  for (let i = 0; i < C.list.length; i++) {
    const R = C.list[i]; if (R.tgA < 0 || now - R.heard > 1500) continue;
    const an = G.animals[R.tgA];   // животные лежат по своему idx (spawnAnimal)
    if (an && an.idx === R.tgA) an.hold = Math.max(an.hold || 0, 0.8);
  }
}

/* ---------------- каждый кадр (из frameInner) ---------------- */
export function update(dt) {
  if (C.pendingHost && G.mode === 'play' && !C.role) { C.pendingHost = false; openRoom(); }
  if (!C.role) return;
  if (C.role === 'guest' && G.S.min >= 26 * 60) G.S.min = 26 * 60 - 1;   // ночь наступит у хозяина
  if (!C.remotes.size) return;   // хозяин ждёт гостей — считать нечего
  if (C.role === 'host') holdAnimals();
  updateRemotes(dt);
}

/* ---------------- интерфейс: меню, значок, пауза ---------------- */
const CSS = `
#menu .coin{width:100%;border:2px solid var(--line);border-radius:12px;padding:10px 12px;font:inherit;font-size:16px;font-weight:700;color:var(--ink);background:#fff;user-select:text;-webkit-user-select:text}
#menu .coin:focus{outline:none;border-color:var(--honey)}
#menu .cocode{font-size:30px;letter-spacing:.3em;text-align:center;text-transform:uppercase;padding:8px 8px 8px 18px}
.colab{font-weight:700;color:var(--dim);font-size:14px}
.cosub{color:var(--dim);margin:0 0 4px;font-size:15px}
.conote{font-size:12.5px;color:var(--dim);line-height:1.45;margin-top:2px}
.colist{margin:0 0 8px;padding-left:20px}
.cocodeBig{font-size:40px;font-weight:800;letter-spacing:.3em;text-align:center;margin:4px 0 8px;padding-left:.3em;color:var(--ink)}
#coBadge{padding:6px 12px;font-size:13.5px;font-weight:800;align-self:flex-start;pointer-events:auto;cursor:pointer;display:none;align-items:center;gap:8px;white-space:nowrap}
#coBadge.on{display:flex}
#coBadge i{flex:none;width:9px;height:9px;border-radius:50%;background:var(--leaf);box-shadow:0 0 0 3px rgba(92,138,60,.22)}
#coBadge.wait i{background:var(--honey);box-shadow:0 0 0 3px rgba(233,169,59,.25)}
#coBadge b{letter-spacing:.08em}
.coTag{position:absolute;left:0;top:0;padding:2px 9px 3px;border-radius:9px;background:rgba(252,247,234,.9);color:var(--ink);font-weight:800;font-size:13px;line-height:1.2;white-space:nowrap;pointer-events:none!important;box-shadow:0 2px 8px rgba(20,30,10,.22);will-change:transform}
#ui.hud-off .coTag{visibility:hidden}
#coPause{display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--line);padding-top:8px}
#coPause:empty{display:none}
#coPause small{color:var(--dim);font-weight:600;font-size:13.5px}
`;
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function buildUI() {
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  // главное меню
  const mb = el('<button class="btn ghost big" id="mCoop" disabled>Играть вместе</button>');
  G.$('mLoad').after(mb);
  const card = document.querySelector('#menu .mcard');
  card.append(
    el(`<div class="mv" id="mv-coop"><h3>Играть вместе</h3>
      <div class="cosub">Двое–четверо на одном хуторе по сети. Один создаёт комнату — его хутор становится общим, остальные входят по коду.</div>
      <label class="colab" for="coName">Твоё имя над головой</label>
      <input class="coin" id="coName" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Например, Аня">
      <button class="btn honey big" id="coHostB">Создать комнату</button>
      <button class="btn big" id="coJoinB">Войти по коду</button>
      <div class="mrow"><button class="btn ghost" id="coBack1">Назад</button></div>
      <div class="conote">Компьютеры находят друг друга через бесплатный сервер PeerJS, дальше игра идёт напрямую. Друзьям видны только имя и вид героя и то, что происходит на хуторе.</div></div>`),
    el(`<div class="mv" id="mv-cohost"><h3>Создать комнату</h3>
      <div class="cosub">Каким хутором поделиться? Игру ведёт и сохраняет хозяин — в эту же ячейку.</div>
      <div id="coSlots"></div>
      <div class="mrow"><button class="btn ghost" id="coBack2">Назад</button></div></div>`),
    el(`<div class="mv" id="mv-cojoin"><h3>Войти по коду</h3>
      <div class="cosub">Попроси у друга код комнаты — он виден у него вверху экрана.</div>
      <label class="colab" for="coName2">Твоё имя над головой</label>
      <input class="coin" id="coName2" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Например, Тимур">
      <label class="colab" for="coCode">Код комнаты</label>
      <input class="coin cocode" id="coCode" maxlength="5" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="КОД">
      <div class="warn" id="coJoinWarn"></div>
      <button class="btn honey big" id="coNext">Дальше: выбрать героя</button>
      <div class="mrow"><button class="btn ghost" id="coBack3">Назад</button></div></div>`));
  // значок в игре и строка в паузе
  const badge = el('<div class="card" id="coBadge" title="Игра вместе"></div>');
  G.$('clock').after(badge);
  badge.onclick = () => { G.sfx('click', 0.3); showRoomInfo(false); };
  G.$('pMenu').parentElement.before(el('<div id="coPause"></div>'));
  // обработчики меню
  const back = () => { G.sfx('click', 0.3); G.renderMenu(); G.showView('main'); };
  const nameIn = G.$('coName');
  const keepName = () => { savePrefs({ name: cleanName(nameIn.value) }); };
  mb.onclick = () => { G.sfx('click', 0.3); nameIn.value = loadPrefs().name || ''; G.showView('coop'); };
  G.$('coBack1').onclick = () => { keepName(); back(); };
  G.$('coBack2').onclick = () => { G.sfx('click', 0.3); G.showView('coop'); };
  G.$('coBack3').onclick = () => { G.sfx('click', 0.3); G.showView('coop'); };
  G.$('coHostB').onclick = () => { G.sfx('click', 0.3); keepName(); renderHostSlots(); G.showView('cohost'); };
  const name2 = G.$('coName2');
  G.$('coJoinB').onclick = () => { G.sfx('click', 0.3); keepName(); name2.value = nameIn.value; G.$('coJoinWarn').textContent = ''; G.showView('cojoin'); setTimeout(() => G.$('coCode').focus(), 50); };
  G.$('coBack3').addEventListener('click', () => { nameIn.value = name2.value; savePrefs({ name: cleanName(name2.value) }); });
  const code = G.$('coCode');
  code.addEventListener('input', () => { const v = normCode(code.value); if (v !== code.value) code.value = v; });
  code.addEventListener('keydown', e => { if (e.key === 'Enter') G.$('coNext').click(); });
  G.$('coNext').onclick = () => {
    const c = normCode(code.value);
    if (c.length < 4) { G.$('coJoinWarn').textContent = 'Код — четыре знака, например K7MC.'; return; }
    G.sfx('click', 0.3); C.joinCode = c; savePrefs({ name: cleanName(name2.value) });
    // в окно героя: вид — как в последний раз (или из своего сохранения)
    const p = loadPrefs(), l = G.latestSlot();
    const look = p.look || (l && l.d.look); if (look) G.setLook(cleanLook(look));
    G.$('mNew').onclick(); setJoinMode(true);
  };
  // «Назад» из окна героя: выходим из режима входа по коду
  const nb = document.querySelector('#mv-new [data-back]');
  if (nb) nb.addEventListener('click', () => { if (C.joining) { const pr = C.peer; C.joining = null; C.peer = null; C.host = null; if (pr) try { pr.destroy(); } catch (e) { /* уже */ } } setJoinMode(false); C.pendingHost = false; });
  // пауза: в гостях своё меню; «В главное меню» закрывает комнату
  const pm = G.$('pMenu'), orig = pm.onclick;
  pm.onclick = () => {
    const role = C.role;
    if (role === 'host') { orig(); leave('menu'); return; }
    if (role !== 'guest') { orig(); return; }
    orig(); leave();
    const msg = C.lostMsg; C.lostMsg = '';
    restoreLocal().then(() => { if (msg && G.mode === 'menu') { G.$('textT').textContent = 'Игра вместе'; G.$('textB').innerHTML = `<p>${esc(msg)}</p><p>Твой хутор и сохранения на месте.</p>`; G.showView('text'); } });
  };
  new MutationObserver(() => { if (G.$('pause').classList.contains('show')) onPauseShow(); }).observe(G.$('pause'), { attributes: true, attributeFilter: ['class'] });
  // кнопка меню доступна, когда игра загрузилась; ссылка-приглашение ?room=КОД сразу открывает вход
  const iv = setInterval(() => {
    if (G.$('mNew').disabled) return;
    clearInterval(iv); mb.disabled = false;
    const m = /[?&]room=([^&#]+)/.exec(location.search), c = m ? normCode(decodeURIComponent(m[1])) : '';
    if (m) try { history.replaceState(null, '', location.pathname + location.search.replace(/[?&]room=[^&#]*/, '').replace(/^&/, '?') + location.hash); } catch (e) { /* адрес не меняется — не страшно */ }
    if (c.length >= 4 && G.mode === 'menu') { name2.value = nameIn.value = loadPrefs().name || ''; code.value = c; G.$('coJoinWarn').textContent = 'Тебя позвали в гости — впиши имя и выбери героя.'; G.showView('cojoin'); }
  }, 300);
  addEventListener('pagehide', () => { if (C.role) leave(C.role === 'host' ? 'gone' : undefined); });
  document.addEventListener('visibilitychange', () => { if (!C.role) return; const v = document.hidden; if (v !== C.away) { C.away = v; bcast({ t: 'away', i: C.myId, v }); } });
}
function setJoinMode(on) {
  C.joinMode = on;
  const slots = G.$('newSlots'), lab = slots && slots.previousElementSibling, h3 = document.querySelector('#mv-new h3');
  if (slots) slots.style.display = on ? 'none' : '';
  if (lab) lab.style.display = on ? 'none' : '';
  if (h3) h3.textContent = on ? 'Твой герой' : 'Новая игра';
  G.$('mStart').disabled = false;   // вход удался или отменён — «Начать» в окне героя снова работает
  if (on) { G.$('newWarn').textContent = `Комната ${C.joinCode}: каким героем войдёшь?`; G.$('mStart').textContent = 'Войти на хутор'; }
  else G.$('newWarn').textContent = '';   // текст кнопки и подсказку вернёт renderNew при следующем открытии
}
function renderHostSlots() {
  const box = G.$('coSlots'); box.innerHTML = '';
  let any = false;
  for (let n = 1; n <= 3; n++) {
    const d = G.readSlot(n); if (!d) continue; any = true;
    const row = el(`<div class="slot"><div class="n"><b>Ячейка ${n}</b><small></small></div><button class="btn honey">Открыть</button></div>`);
    row.querySelector('small').textContent = G.slotLine(d);
    row.querySelector('button').onclick = async () => {
      G.sfx('click', 0.3); const dd = G.readSlot(n); if (!dd) return;
      await G.startGame(n, dd); openRoom();
    };
    box.appendChild(row);
  }
  const nw = el(`<div class="slot"><div class="n"><b>Новый хутор</b><small>${any ? 'начать заново в свободной ячейке' : 'сохранений пока нет — начни новую игру'}</small></div><button class="btn${any ? ' ghost' : ' honey'}">Создать</button></div>`);
  nw.querySelector('button').onclick = () => { G.sfx('click', 0.3); C.pendingHost = true; G.$('mNew').onclick(); };
  box.appendChild(nw);
}
function renderBadge() {
  const b = G.$('coBadge'); if (!b) return;
  if (!C.role) { b.classList.remove('on'); return; }
  const n = 1 + C.remotes.size;
  b.classList.add('on'); b.classList.toggle('wait', n === 1);
  b.innerHTML = n === 1 ? `<i></i><span>Комната <b>${C.code}</b> · ждём друзей</span>` : `<i></i><span>${['', '', 'Вдвоём', 'Втроём', 'Вчетвером'][n] || 'Вместе'} · код <b>${C.code}</b></span>`;
}
function renderPause() {
  const box = G.$('coPause'); if (!box) return;
  box.innerHTML = '';
  const ps = G.$('pSave'); if (ps) ps.style.display = C.role === 'guest' ? 'none' : '';
  const add = (html, fn) => { const e = el(html); if (fn) e.onclick = fn; box.appendChild(e); return e; };
  if (!C.role) {
    add('<button class="btn ghost big">Позвать друга: открыть комнату</button>', () => { G.sfx('click', 0.3); G.$('pResume').click(); openRoom(); });
    return;
  }
  const names = [...C.remotes.values()].map(R => R.name);
  if (C.role === 'host') {
    add('<small></small>').textContent = `Комната ${C.code} · ${names.length ? 'на хуторе: ' + names.join(', ') : 'гостей пока нет'}`;
    add('<button class="btn ghost big">Закрыть комнату</button>', () => { G.sfx('click', 0.3); leave('closed'); G.toast('Комната закрыта — играешь один'); });
  } else {
    add('<small></small>').textContent = `Ты в гостях, ${hostWho()} — ${C.hostName} (комната ${C.code}). Хутор сохраняет хозяин — твои сохранения не меняются.`;
    add('<button class="btn ghost big">Выйти из комнаты</button>', () => { G.sfx('click', 0.3); G.$('pMenu').onclick(); });
  }
}
function onPauseShow() {
  renderPause();
  if (C.role === 'guest') G.$('pauseInfo').textContent = `В гостях · день ${G.S.day} · ${G.coinsW(G.S.coins)} на всех`;
}

/* ---------------- инициализация ---------------- */
export function init(ctx) {
  G = ctx;
  buildUI();
  setInterval(tick, 100);
  // отладка: window.__coop
  window.__coop = {
    get role() { return C.role; }, get code() { return C.code; }, get ready() { return C.ready; }, C,
    players: () => [...C.remotes.values()].map(R => ({ id: R.id, name: R.name, loaded: !!R.inst, visible: !!(R.inst && R.inst.g.visible), key: R.key, x: R.inst ? r2(R.inst.g.position.x) : null, z: R.inst ? r2(R.inst.g.position.z) : null })),
    openRoom, leave, tick, diff: () => (C.base ? diffS() : null), normCode,
    fingerprint, validState, validOp, applyOps, payTasks: () => payTasks(), claim, claimTurn,   // [fix4:coop2] claimTurn
  };
}
