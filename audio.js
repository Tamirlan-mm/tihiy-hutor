/* =================================================================
   Тихий хутор — звук.
   Все записи: CC0 (OpenGameArt, Freesound, Kenney), см. CREDITS.md.

   Граф:  sfx ─┐
          ui  ─┤ (sfxTone: мягкий срез верхов)
          amb ─┼─ duck ── ambTone ─┐
          mus ─┘                   ├─ master → компрессор → лимитер → выход
   ================================================================= */

const DIR = 'assets/sfx/';
const KEY = 'tihiy-hutor-v1-audio';
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const N = (base, n) => Array.from({ length: n }, (_, i) => `${base}_${i + 1}`);

/* ---------------- банк звуков ----------------
   f: файлы-варианты (assets/sfx/<f>.mp3), v: громкость, r: разброс скорости,
   ref: дистанция, на которой звук слышен в полную силу (для звуков с позицией) */
export const BANK = {
  step_grass: { f: N('step_grass', 6), v: 0.34, r: [0.92, 1.08] },
  step_dirt:  { f: N('step_dirt', 6),  v: 0.3,  r: [0.92, 1.08] },
  step_wood:  { f: N('step_wood', 6),  v: 0.36, r: [0.94, 1.06] },
  water:      { f: N('water', 2), v: 1.0 },            // полив из лейки
  well:       { f: N('well', 2), v: 0.75 },            // ворот колодца + вода в ведро
  dig:        { f: N('dig', 3), v: 0.6 },             // мягкая земля, посадка
  harvest:    { f: N('harvest', 3), v: 0.6 },         // шорох листьев + выдернуть
  chop:       { f: N('chop', 4), v: 0.45, r: [0.95, 1.05] },
  feed:       { f: N('feed', 2), v: 0.55 },             // сено + хруст
  eat:        { f: ['eat_1'], v: 0.6 },
  collect:    { f: ['collect'], v: 0.55 },              // в корзину / в сумку
  wood_drop:  { f: N('wood', 2), v: 0.7 },
  coins:      { f: N('coins', 2), v: 0.75, r: [0.97, 1.03] },
  click:      { f: ['click'], v: 1.6, r: [0.96, 1.04] },
  door:       { f: ['door'], v: 1.2 },
  door_open:  { f: ['door_open'], v: 0.5 },
  door_close: { f: ['door_close'], v: 0.45 },
  cast:       { f: ['cast'], v: 0.5 },
  reel:       { f: ['reel'], v: 0.5 },
  fish_bite:  { f: ['fish_bite'], v: 0.8 },           // поплавок дёрнулся дважды
  plop:       { f: ['plop'], v: 0.45 },                // наживка упала в воду
  rustle:     { f: N('rustle', 3), v: 0.55 },          // листва, кусты
  splash:     { f: ['splash'], v: 0.6 },
  stove:      { f: ['stove'], v: 0.5 },
  bed:        { f: ['bed'], v: 0.55 },
  upgrade:    { f: ['upgrade'], v: 0.55 },
  pick_mushroom: { f: ['mushroom'], v: 0.55 },
  apple:      { f: ['apple'], v: 0.55 },
  cow:   { f: N('cow', 3), v: 0.45, ref: 5, r: [0.96, 1.03] },
  sheep: { f: N('sheep', 3), v: 0.45, ref: 4, r: [0.95, 1.05] },
  pig:   { f: N('pig', 4), v: 0.45, ref: 3.5, r: [0.94, 1.06] },
  horse: { f: N('horse', 3), v: 0.45, ref: 4, r: [0.95, 1.04] },
  horse_neigh: { f: ['horse_neigh'], v: 0.4, ref: 6 },
  bird:  { f: N('bird', 10), v: 0.4, ref: 7, r: [0.92, 1.08] },
  owl:   { f: N('owl', 3), v: 0.5, ref: 8, r: [0.97, 1.03] },
};
// старые имена из game.js и других веток → новые звуки
const ALIAS = {
  water_1: 'well', water_2: 'water', pop_1: 'harvest', pop_2: 'harvest', dig_1: 'dig', dig_2: 'dig',
  chop_1: 'chop', chop_2: 'chop', chop_3: 'chop', mushroom: 'pick_mushroom', step: 'step_grass',
  bite: 'fish_bite', fish_splash: 'splash', bucket: 'well', sprinkler: 'water', leaves: 'rustle', fireplace: 'stove',
};
const LOOPS = ['amb_day', 'amb_wind', 'amb_night', 'rain', 'fire'];
// музыка грузится по одной дорожке, когда приходит её очередь (экономит память)
const TRACKS = {
  mus_meadow:      { v: 0.9, when: ['day', 'eve'] },     // «Meadow Thoughts» — арфа
  mus_wooden_inn:  { v: 1.0, when: ['day'] },            // «Wooden Inn» — акустика
  mus_sunset:      { v: 0.95, when: ['day', 'eve'] },    // «Sunset Plains» — гитара и пэды
  mus_small_fire:  { v: 0.95, when: ['eve', 'night'] },  // «A Small Fire Will Do»
  mus_first_light: { v: 0.85, when: ['night'] },         // «First Light Particles» — фортепиано
};
const partOfDay = h => (h >= 5.5 && h < 17) ? 'day' : (h >= 17 && h < 21.5) ? 'eve' : 'night';

/* ---------------- настройки ---------------- */
let musicOn = true, soundOn = true, musVol = 0.7, sfxVol = 0.9;
try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); musicOn = o.m !== false; soundOn = o.s !== false; if (o.mv != null) musVol = o.mv; if (o.sv != null) sfxVol = o.sv; } catch (e) {}

/* ---------------- граф ---------------- */
export const SND = {};
let actx = null, master, comp, limiter, meter, musG, ambG, ambDuck, sfxG, sfxIn, ambIn, musIn, started = false;
const MUS_K = 0.6, AMB_K = 0.9;

function param(p, v, t, tc) { if (!p) return; if (tc) p.setTargetAtTime(v, t, tc); else p.value = v; }
export function initAudio() {
  if (actx) return actx;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  actx = new AC();
  master = actx.createGain(); master.gain.value = 0.62;
  comp = actx.createDynamicsCompressor();
  param(comp.threshold, -16); param(comp.knee, 10); param(comp.ratio, 2.2); param(comp.attack, 0.02); param(comp.release, 0.35);
  limiter = actx.createDynamicsCompressor();
  param(limiter.threshold, -2); param(limiter.knee, 0); param(limiter.ratio, 20); param(limiter.attack, 0.002); param(limiter.release, 0.12);
  master.connect(comp); comp.connect(limiter); limiter.connect(actx.destination);
  meter = actx.createAnalyser(); meter.fftSize = 2048; limiter.connect(meter);
  // шины
  musG = actx.createGain(); musG.connect(master); musIn = musG;
  const ambTone = actx.createBiquadFilter(); ambTone.type = 'lowpass'; ambTone.frequency.value = 9000; ambTone.Q.value = 0.5; ambTone.connect(master);
  ambG = actx.createGain(); ambDuck = actx.createGain(); ambG.connect(ambDuck); ambDuck.connect(ambTone); ambIn = ambG;
  const sfxTone = actx.createBiquadFilter(); sfxTone.type = 'highshelf'; sfxTone.frequency.value = 7000; sfxTone.gain.value = -3; sfxTone.connect(master);
  sfxG = actx.createGain(); sfxG.connect(sfxTone); sfxIn = sfxG;
  musG.gain.value = musicOn ? musVol * MUS_K : 0; sfxG.gain.value = soundOn ? sfxVol : 0; ambG.gain.value = soundOn ? sfxVol * AMB_K : 0;
  // разблокировка на первом жесте (iOS — touchend)
  const unlock = () => startAudio();
  ['pointerdown', 'touchend', 'keydown'].forEach(ev => addEventListener(ev, unlock, { once: true, capture: true }));
  document.addEventListener('visibilitychange', () => { if (!actx || !started) return; if (document.hidden) actx.suspend(); else actx.resume(); });
  return actx;
}
export const getCtx = () => actx;

/* ---------------- загрузка ---------------- */
function decode(ab) { return new Promise((res, rej) => { const p = actx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); }); }
async function fetchBuf(name) {
  const r = await fetch(DIR + name + '.mp3'); if (!r.ok) throw new Error(r.status + ' ' + name);
  return decode(await r.arrayBuffer());
}
export async function loadAudio(onProgress) {
  if (!actx) initAudio(); if (!actx) return;
  const names = [...new Set([...LOOPS, ...Object.values(BANK).flatMap(b => b.f)])];
  let done = 0;
  await Promise.all(names.map(async n => {
    try { SND[n] = await fetchBuf(n); } catch (e) { console.warn('sound', n, e); }
    if (onProgress) onProgress(++done / names.length);
  }));
}

/* ---------------- громкость, кнопки ---------------- */
export function applyVol() {
  if (!actx) return; const t = actx.currentTime;
  musG.gain.setTargetAtTime(musicOn ? musVol * MUS_K : 0, t, 0.2);
  sfxG.gain.setTargetAtTime(soundOn ? sfxVol : 0, t, 0.1);
  ambG.gain.setTargetAtTime(soundOn ? sfxVol * AMB_K : 0, t, 0.3);
  if (!musicOn) musicStop(0.6); else if (!mus.src && mus.wait > 12) mus.wait = rand(4, 10);
}
const $ = id => document.getElementById(id);
export function paintAudio() {
  const bm = $('bMusic'), bs = $('bSound'), vm = $('vMusic'), vs = $('vSound');
  if (bm) bm.classList.toggle('off', !musicOn); if (bs) bs.classList.toggle('off', !soundOn);
  if (vm) vm.value = Math.round(musVol * 100); if (vs) vs.value = Math.round(sfxVol * 100);
  try { localStorage.setItem(KEY, JSON.stringify({ m: musicOn, s: soundOn, mv: musVol, sv: sfxVol })); } catch (e) {}
}
export function bindAudioUI() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
  on('bMusic', 'onclick', () => { musicOn = !musicOn; if (musicOn && musVol < 0.05) musVol = 0.5; applyVol(); paintAudio(); });
  on('bSound', 'onclick', () => { soundOn = !soundOn; if (soundOn && sfxVol < 0.05) sfxVol = 0.6; applyVol(); paintAudio(); sfx('click', 0.5); });
  on('vMusic', 'oninput', e => { musVol = e.target.value / 100; musicOn = musVol > 0; applyVol(); paintAudio(); });
  on('vSound', 'oninput', e => { sfxVol = e.target.value / 100; soundOn = sfxVol > 0; applyVol(); paintAudio(); });
  paintAudio();
}
export const audioSettings = () => ({ musicOn, soundOn, musVol, sfxVol });

/* ---------------- пространство ---------------- */
function setPos(n, x, y, z) { if (n.positionX) { n.positionX.value = x; n.positionY.value = y; n.positionZ.value = z; } else n.setPosition(x, y, z); }
function panner(x, y, z, ref = 4, roll = 1.15) {
  const p = actx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
  p.refDistance = ref; p.maxDistance = 120; p.rolloffFactor = roll; setPos(p, x, y, z); return p;
}
const lis = { x: 0, z: 0 };
function setListener(x, z, yaw) {
  lis.x = x; lis.z = z;
  const L = actx.listener, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  if (L.positionX) {
    L.positionX.value = x; L.positionY.value = 1.6; L.positionZ.value = z;
    L.forwardX.value = fx; L.forwardY.value = 0; L.forwardZ.value = fz; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
  } else { L.setPosition(x, 1.6, z); L.setOrientation(fx, 0, fz, 0, 1, 0); }
}

/* ---------------- одиночные звуки ---------------- */
const lastIdx = {};
/** sfx(name, vol = 1, opt = {x, y, z, ref, rate, delay, bus}) — старые имена тоже работают */
export function sfx(name, vol = 1, o = {}) {
  if (!actx || !soundOn || actx.state === 'closed') return null;
  const key = ALIAS[name] || name, b = BANK[key];
  const files = b ? b.f : [key];
  let i = (Math.random() * files.length) | 0;
  if (files.length > 1 && i === lastIdx[key]) i = (i + 1) % files.length;
  lastIdx[key] = i;
  const buf = SND[files[i]]; if (!buf) return null;
  const s = actx.createBufferSource(); s.buffer = buf;
  s.playbackRate.value = o.rate ?? (b && b.r ? rand(b.r[0], b.r[1]) : rand(0.97, 1.03));
  const g = actx.createGain(); g.gain.value = vol * (b ? b.v : 1);
  s.connect(g);
  let out = g, p = null;
  if (o.x !== undefined && o.z !== undefined) { p = panner(o.x, o.y ?? 1, o.z, o.ref ?? (b && b.ref) ?? 4); g.connect(p); out = p; }
  out.connect(o.bus === 'amb' ? ambIn : sfxIn);
  s.start(actx.currentTime + (o.delay || 0));
  s.onended = () => { s.disconnect(); g.disconnect(); if (p) p.disconnect(); };
  return s;
}

/** Шаг. Вызывается из анимации ходьбы: surface = 'grass' | 'dirt' | 'wood' */
export function onFootstep(surface = 'grass', o = {}) {
  const k = 'step_' + surface;
  return sfx(BANK[k] ? k : 'step_grass', (o.run ? 1.2 : 1) * (o.vol ?? 1));
}

/** Голос животного: kind = 'cow' | 'sheep' | 'pig' | 'horse'. pet: тихо и близко (погладили). */
const lastCall = {};
export function animalCall(kind, x, z, o = {}) {
  if (!actx) return null;
  const now = actx.currentTime;
  if (!o.pet && now - (lastCall.any || -9) < 3) return null;  // не хором
  lastCall.any = now;
  let name = kind;
  if (kind === 'horse' && !o.pet && Math.random() < 0.3) name = 'horse_neigh';
  if (!BANK[name]) return null;
  return sfx(name, (o.pet ? 0.85 : 1) * (o.vol ?? 1), x !== undefined ? { x, y: 1, z } : {});
}

/* ---------------- петли с перекрёстным затуханием ----------------
   Каждый проход начинается за xf секунд до конца предыдущего, стыки равномощные:
   никаких щелчков на шве и mp3-паддинг не слышен. */
const CURVE_IN = new Float32Array(64).map((_, i) => Math.sin(i / 63 * Math.PI / 2));
const CURVE_OUT = new Float32Array(64).map((_, i) => Math.cos(i / 63 * Math.PI / 2));
class Bed {
  constructor(name, dest, xf = 3) { this.name = name; this.xf = xf; this.next = 0; this.out = actx.createGain(); this.out.gain.value = 0; this.out.connect(dest); this.level = 0; this.live = new Set(); }
  set(v, tc = 1) { if (Math.abs(v - this.level) < 1e-4) return; this.level = v; this.out.gain.setTargetAtTime(v, actx.currentTime, tc); }
  pump() {
    const b = SND[this.name]; if (!b) return;
    if (this.level < 1e-4) {   // слой затих — не держим лишних источников
      if (this.next && this.out.gain.value < 1e-3) { this.live.forEach(s => { try { s.stop(); } catch (e) {} }); this.live.clear(); this.next = 0; }
      if (!this.next) return;
    }
    const now = actx.currentTime, xf = Math.min(this.xf, b.duration / 4);
    if (this.next < now - 0.05) { // первый запуск или отстали (вкладка спала): с случайного места
      const off = Math.random() * (b.duration - 2 * xf);
      this.seg(b, now + 0.03, off, false, xf);
    }
    while (this.next < now + 3) this.seg(b, this.next, 0, true, xf);
  }
  seg(b, t, off, fadeIn, xf) {
    const s = actx.createBufferSource(), g = actx.createGain(); s.buffer = b; s.connect(g); g.connect(this.out);
    const len = b.duration - off, end = t + len;
    if (fadeIn) g.gain.setValueCurveAtTime(CURVE_IN, t, xf);
    g.gain.setValueCurveAtTime(CURVE_OUT, end - xf, xf);
    s.start(t, off); s.stop(end + 0.02);
    this.live.add(s); s.onended = () => { this.live.delete(s); s.disconnect(); g.disconnect(); };
    this.next = end - xf;
  }
}
const beds = {};
let fireP = null;
const extra = {};   // дополнительные петли: камин в доме и т.п.
/** Петля из точки: setLoop('fireplace', 'fire', { x, z, vol }) — включить/передвинуть; setLoop('fireplace', null) — выключить.
    name — любой из LOOPS ('fire', 'rain', 'amb_wind', ...). Без x/z звучит «везде». */
export function setLoop(id, name, o = {}) {
  if (!actx || !started) return;
  let e = extra[id];
  if (!name) { if (e) e.bed.set(0, 0.5); return; }
  if (!e || e.name !== name) {
    if (e) e.bed.set(0, 0.3);
    const p = panner(0, 1, 0, o.ref ?? 2.5, o.roll ?? 1.4), bed = new Bed(name, p, 2);
    p.connect(ambIn); e = extra[id] = { name, bed, p, pos: o.x !== undefined };
    bed.out.disconnect(); bed.out.connect(e.pos ? p : ambIn);
  }
  if (o.x !== undefined) setPos(e.p, o.x, o.y ?? 0.8, o.z);
  e.bed.set(o.vol ?? 1, 0.8);
}
function pumpAll() { if (!actx || actx.state !== 'running') return; for (const n in beds) beds[n].pump(); for (const k in extra) extra[k].bed.pump(); }

/* ---------------- музыка ---------------- */
const mus = { src: null, g: null, name: '', wait: 10, loading: false, recent: [], part: 'day' };
function musicStop(sec = 2) {
  if (!mus.src) return; const t = actx.currentTime, g = mus.g.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + sec);
  try { mus.src.stop(t + sec + 0.05); } catch (e) {}
  mus.src = null; mus.wait = rand(40, 80);
}
async function musicStart(part) {
  const pool = Object.keys(TRACKS).filter(n => TRACKS[n].when.includes(part) && !mus.recent.includes(n));
  const list = pool.length ? pool : Object.keys(TRACKS).filter(n => TRACKS[n].when.includes(part));
  const name = list[(Math.random() * list.length) | 0];
  mus.loading = true;
  let buf = null;
  try { buf = await fetchBuf(name); } catch (e) { console.warn('music', name, e); }
  mus.loading = false;
  if (!buf || !musicOn || mus.src) { mus.wait = 30; return; }
  const s = actx.createBufferSource(), g = actx.createGain(); s.buffer = buf; s.connect(g); g.connect(musIn);
  const t = actx.currentTime + 0.05, v = TRACKS[name].v, end = t + buf.duration;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 4);          // мягкое начало
  g.gain.setValueAtTime(v, end - 6); g.gain.linearRampToValueAtTime(0, end - 0.05); // и мягкий конец
  s.start(t);
  Object.assign(mus, { src: s, g, name, part });
  mus.recent = [name, ...mus.recent].slice(0, 2);
  s.onended = () => { s.disconnect(); g.disconnect(); if (mus.src === s) { mus.src = null; mus.wait = rand(70, 150); } };
}
function updateMusic(dt, part) {
  if (mus.src) {
    // день сменился ночью посреди дневной мелодии — плавно уводим её
    if (!TRACKS[mus.name].when.includes(part) && part === 'night') musicStop(8);
    return;
  }
  if (!musicOn || mus.loading) return;
  mus.wait -= dt;
  if (mus.wait <= 0) musicStart(part);
}

/* ---------------- пуск ---------------- */
export function startAudio() {
  if (!actx) return;
  if (actx.state !== 'running') actx.resume();
  if (!started) {
    // iOS: короткий пустой буфер в момент жеста открывает вывод
    const b = actx.createBuffer(1, 1, 22050), s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0);
    started = true;
    for (const n of LOOPS) beds[n] = new Bed(n, ambIn, n === 'fire' ? 2 : 3.5);
    // костёр звучит из точки костра
    fireP = panner(0, 0.6, 0, 2.5, 1.3); beds.fire.out.disconnect(); beds.fire.out.connect(fireP); fireP.connect(ambIn);
    mus.wait = 8;
    setInterval(pumpAll, 500);   // петли не зависят от частоты кадров
  }
}

/* ---------------- каждый кадр ----------------
   st: { mode, dayF, hour, rain, fire, firePos:{x,z}, lx, lz, yaw, animals, day } */
let birdT = 4, owlT = 30, lastDay = null, lastMode = '';
const animT = new WeakMap();
export function updateAudio(dt, st) {
  if (!actx || !started || actx.state !== 'running') return;
  const dayF = st.dayF ?? 1, night = 1 - dayF, rain = st.rain ? 1 : 0, h = st.hour ?? 12;
  setListener(st.lx ?? 0, st.lz ?? 0, st.yaw ?? 0);
  // фоновые слои
  const dawn = smooth(4.5, 6, h) * (1 - smooth(8.5, 10.5, h));
  beds.amb_day.set(0.5 * smooth(0.2, 0.7, dayF) * (1 - 0.7 * rain), 1.5);
  beds.amb_wind.set((0.32 + 0.18 * night) * (1 - 0.4 * rain), 1.5);
  beds.amb_night.set(0.55 * smooth(0.35, 0.85, night) * (1 - 0.6 * rain), 2);
  beds.rain.set(0.55 * rain, 2.5);
  beds.fire.set(st.fire ? 0.8 : 0, st.fire ? 1.2 : 0.6);
  if (st.firePos) setPos(fireP, st.firePos.x, 0.6, st.firePos.z);
  pumpAll();
  // приглушить фон, пока играет музыка
  ambDuck.gain.setTargetAtTime(mus.src ? 0.72 : 1, actx.currentTime, 1.5);
  // птицы днём (на рассвете чаще), сова ночью
  birdT -= dt;
  if (birdT <= 0) {
    const k = smooth(0.25, 0.7, dayF) * (1 - 0.8 * rain);
    birdT = rand(3, 9) / Math.max(0.15, k * (1 + dawn));
    if (k > 0.05) {
      const a = Math.random() * 6.283, d = rand(12, 32);
      sfx('bird', rand(0.5, 1) * k, { x: lis.x + Math.cos(a) * d, y: rand(4, 9), z: lis.z + Math.sin(a) * d, bus: 'amb', rate: rand(0.9, 1.1) });
    }
  }
  owlT -= dt;
  if (owlT <= 0) {
    owlT = rand(35, 80);
    if (night > 0.7 && !rain) { const a = Math.random() * 6.283, d = rand(25, 45); sfx('owl', rand(0.6, 1), { x: lis.x + Math.cos(a) * d, y: 8, z: lis.z + Math.sin(a) * d, bus: 'amb' }); }
  }
  // животные изредка подают голос
  if (st.animals && st.mode !== 'menu') for (const an of st.animals) {
    const kind = an.k || (an.rec && an.rec.k), pos = an.pos || (an.a && an.a.g && an.a.g.position);
    if (!kind || !pos) continue;
    let t = animT.get(an); if (t === undefined) t = rand(8, 40);
    t -= dt;
    if (t <= 0) { t = rand(30, 80) * (night > 0.6 ? 2.5 : 1); animalCall(kind, pos.x, pos.z, { vol: rand(0.6, 0.95) }); }
    animT.set(an, t);
  }
  // новый день (после сна): музыку убрать, утром начнётся новая
  if (st.mode === 'play' && lastMode === 'play' && st.day !== lastDay) { musicStop(1.2); mus.wait = rand(12, 25); birdT = 1; }
  lastDay = st.day; lastMode = st.mode;
  updateMusic(dt, partOfDay(h));
}

/* ---------------- отладка ---------------- */
export function audioDebug() {
  const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a);
  let pk = 0, ss = 0; for (const v of a) { pk = Math.max(pk, Math.abs(v)); ss += v * v; }
  return {
    state: actx && actx.state, started, music: mus.src ? mus.name : (mus.loading ? 'loading' : `wait ${mus.wait.toFixed(0)}s`),
    beds: Object.fromEntries(Object.entries(beds).map(([k, b]) => [k, +b.level.toFixed(3)])),
    peakDb: +(20 * Math.log10(pk + 1e-9)).toFixed(1), rmsDb: +(10 * Math.log10(ss / a.length + 1e-12)).toFixed(1),
    loaded: Object.keys(SND).length, comp: comp.reduction && +(comp.reduction.value ?? comp.reduction).toFixed?.(1),
  };
}
if (typeof window !== 'undefined') window.__hutorAudio = { get actx() { return actx; }, SND, BANK, TRACKS, sfx, onFootstep, animalCall, setLoop, audioDebug, extra, get meter() { return meter; }, mus, beds, musicStart: p => musicStart(p || 'day'), musicStop };
