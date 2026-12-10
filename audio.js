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
  document.addEventListener('visibilitychange', () => { if (!actx || !started) return; if (document.hidden) { actx.suspend(); if (mus.src) mus.src.pause(); } else { actx.resume(); if (mus.src) mus.src.play().catch(() => {}); } });
  return actx;
}
export const getCtx = () => actx;

/* ---------------- загрузка: лениво и экономно ----------------
   Раньше все 89 файлов декодировались до меню (~87 МБ PCM), а дорожка музыки целиком (~40–80 МБ).
   Теперь:  • музыка — потоком через <audio> + MediaElementSource (в память не декодируется);
            • петли фона — при первом включении слоя (на телефоне моно 22 кГц);
            • короткие звуки — при первом вызове sfx() (моно, 32/22 кГц), частые прогреваются в простое после меню.
   SND остаётся «словарём»: SND[имя] истинно для любого известного файла, буфер появляется после декодирования. */
const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
// фон идёт через ФНЧ 9 кГц (ambTone), поэтому 24 кГц для петель на слух не отличить; на телефоне ещё и моно
const SFX_RATE = isTouch ? 22050 : 32000, LOOP_RATE = isTouch ? 22050 : 24000, LOOP_MONO = isTouch;
const LOOP_IDLE_FREE = 90;   // слой молчит дольше (с) — буфер отпускаем, при надобности декодируем снова
const FILES = new Set([...LOOPS, ...Object.values(BANK).flatMap(b => b.f)]);
const BUF = {};          // имя файла → AudioBuffer
const pending = {};      // имя файла → Promise<AudioBuffer|null>
export const SND = new Proxy(BUF, { get: (t, n) => t[n] || (FILES.has(n) ? true : undefined), has: (t, n) => FILES.has(n) });
// частые звуки — прогреть в простое после меню; остальные (сова, рыбалка, улучшения…) — по первому требованию
const WARM = ['amb_day', 'amb_wind', 'click', 'coins_1', 'coins_2', 'collect', ...N('step_grass', 6), ...N('step_dirt', 6),
  'dig_1', 'harvest_1', 'water_1', 'well_1', 'door', ...N('bird', 4)];

function decode(ctx, ab) { return new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); }); }
function toMono(b) {
  if (b.numberOfChannels === 1) return b;
  const n = b.length, out = actx.createBuffer(1, n, b.sampleRate), d = out.getChannelData(0), C = b.numberOfChannels;
  for (let c = 0; c < C; c++) { const s = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] += s[i] / C; }
  return out;
}
// декодирование сразу в нужную частоту: OfflineAudioContext пересэмплирует сам
async function decodeAt(ab, rate, mono) {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let b = null;
  if (rate && rate < actx.sampleRate && OC) { try { b = await decode(new OC(1, 1, rate), ab.slice(0)); } catch (e) { b = null; } }
  if (!b) b = await decode(actx, ab);
  return mono ? toMono(b) : b;
}
function need(n) {
  if (BUF[n]) return Promise.resolve(BUF[n]);
  if (SYNTH[n]) return Promise.resolve(BUF[n] = SYNTH[n]);   // синтезированный в коде (crittersfx.js)
  if (!actx || !FILES.has(n)) return Promise.resolve(null);
  return pending[n] || (pending[n] = fetch(DIR + n + '.mp3')
    .then(r => { if (!r.ok) throw new Error(r.status + ' ' + n); return r.arrayBuffer(); })
    .then(ab => LOOPS.includes(n) ? decodeAt(ab, LOOP_RATE, LOOP_MONO) : decodeAt(ab, SFX_RATE, true))
    .then(b => (BUF[n] = b), e => { console.warn('sound', n, e); return null; }));
}
let warmed = false;
function warm() {
  if (warmed || !actx) return; warmed = true;
  const list = WARM.filter(n => FILES.has(n)); let i = 0;
  const idle = window.requestIdleCallback || (f => setTimeout(f, 200));
  const next = () => { if (i >= list.length) return; need(list[i++]).then(() => idle(next, { timeout: 1500 })); };
  next();
}
/** Раньше ждала декодирования всех звуков; теперь только назначает прогрев на простой после меню и сразу возвращается. */
export async function loadAudio() {
  if (!actx) initAudio(); if (!actx) return;
  setTimeout(warm, 2500);
}
/* звуки, синтезированные в коде (crittersfx.js: куры, утки, пчёлы): буфер под «именем файла»,
   дальше как обычный — sfx() по записи в BANK, setLoop() по имени */
const SYNTH = {};
export function addSynth(name, buf) { SYNTH[name] = buf; BUF[name] = buf; FILES.add(name); }
/** Сколько PCM держим в памяти (байты) — для отладки */
export function audioMemory() { let b = 0, n = 0; for (const k in BUF) { const x = BUF[k]; b += x.length * x.numberOfChannels * 4; n++; } return { buffers: n, pcmMB: +(b / 1e6).toFixed(1), music: 'stream' }; }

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
  const buf = BUF[files[i]];
  if (!buf) {   // ещё не декодирован: грузим и играем, если успели быстро (иначе звук уже не к месту)
    if (FILES.has(files[i])) { const t0 = performance.now(); need(files[i]).then(buf2 => { if (buf2 && performance.now() - t0 < 600) play(buf2, vol, o, b); }); }
    return null;
  }
  return play(buf, vol, o, b);
}
function play(buf, vol, o, b) {
  if (!actx || !soundOn) return null;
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
/** [сезоны] Свой готовый буфер (гром из seasons.js): playBuffer(buf, vol, {x, y, z, ref, rate, delay, bus}) */
export function playBuffer(buf, vol = 1, o = {}) { return buf ? play(buf, vol, o, null) : null; }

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
    const b = BUF[this.name]; if (!b) { if (this.level > 1e-4) need(this.name); return; }
    if (this.level > 1e-4 || this.live.size || this.used === undefined) this.used = actx.currentTime;
    else if (actx.currentTime - this.used > LOOP_IDLE_FREE && !loopBusy(this.name)) { delete BUF[this.name]; delete pending[this.name]; this.used = undefined; return; }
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
const loopBusy = n => [...Object.values(beds), ...Object.values(extra).map(e => e.bed)].some(b => b.name === n && (b.level > 1e-4 || b.live.size));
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

/* ---------------- музыка: потоком через <audio> ----------------
   Один элемент <audio> на всю игру (iOS разрешает ему играть после первого жеста),
   звук идёт через MediaElementSource → общая громкость музыки → шина musIn. */
const mus = { src: null, g: null, el: null, name: '', wait: 10, loading: false, recent: [], part: 'day', tok: 0, fading: false };
function silentWav() {   // 0.05 с тишины — «разблокировать» элемент в момент жеста
  const n = 1200, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
function musEl() {
  if (mus.el || !actx) return mus.el;
  const el = new Audio(); el.preload = 'auto'; el.loop = false;
  try {
    const node = actx.createMediaElementSource(el);
    mus.g = actx.createGain(); mus.g.gain.value = 0; node.connect(mus.g); mus.g.connect(musIn);
  } catch (e) { console.warn('music element', e); return null; }
  el.addEventListener('ended', () => { if (mus.src === el) { mus.src = null; mus.wait = rand(70, 150); } });
  el.addEventListener('timeupdate', () => {   // мягкий конец: за 6 с до финала уводим громкость
    if (mus.src !== el || mus.fading || !isFinite(el.duration)) return;
    const left = el.duration - el.currentTime;
    if (left < 6) { mus.fading = true; const g = mus.g.gain, t = actx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + Math.max(0.1, left - 0.05)); }
  });
  mus.el = el;
  return el;
}
function musicStop(sec = 2) {
  if (!mus.src) return; const t = actx.currentTime, g = mus.g.gain, el = mus.src, tok = mus.tok;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + sec);
  setTimeout(() => { if (mus.tok === tok && !mus.src) el.pause(); }, (sec + 0.1) * 1000);
  mus.src = null; mus.wait = rand(40, 80);
}
async function musicStart(part) {
  if (mus.src || mus.loading) return;
  const pool = Object.keys(TRACKS).filter(n => TRACKS[n].when.includes(part) && !mus.recent.includes(n));
  const list = pool.length ? pool : Object.keys(TRACKS).filter(n => TRACKS[n].when.includes(part));
  const name = list[(Math.random() * list.length) | 0];
  const el = musEl(); if (!el) { mus.wait = 60; return; }
  mus.loading = true; const tok = ++mus.tok;
  mus.g.gain.cancelScheduledValues(actx.currentTime); mus.g.gain.value = 0;
  el.src = DIR + name + '.mp3';
  try { await el.play(); } catch (e) { console.warn('music', name, e); mus.loading = false; mus.wait = 30; return; }
  mus.loading = false;
  if (tok !== mus.tok || !musicOn || mus.src) { if (tok === mus.tok) el.pause(); mus.wait = 30; return; }
  const t = actx.currentTime + 0.05, v = TRACKS[name].v, g = mus.g.gain;
  g.setValueAtTime(0, t); g.linearRampToValueAtTime(v, t + 4);          // мягкое начало
  Object.assign(mus, { src: el, name, part, fading: false });
  mus.recent = [name, ...mus.recent].slice(0, 2);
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
    const el = musEl(); if (el && !mus.src) { el.src = silentWav(); const p = el.play(); if (p && p.catch) p.catch(() => {}); }
    warm();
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

/* ---------------- для событий (events.js, eventsound.js) ---------------- */
// шина для своих звуков: 'sfx' | 'mus' | 'amb' (громкость и выключатели — общие)
export const audioBus = name => (name === 'mus' ? musIn : name === 'amb' ? ambIn : sfxIn);
// придержать фоновую музыку (рядом играет гармонист): текущая плавно стихнет, новая не начнётся sec секунд
export function holdMusic(sec) { if (!actx || !started) return; if (mus.src) musicStop(4); mus.wait = Math.max(mus.wait, sec); }

/* ---------------- отладка ---------------- */
export function audioDebug() {
  const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a);
  let pk = 0, ss = 0; for (const v of a) { pk = Math.max(pk, Math.abs(v)); ss += v * v; }
  return {
    state: actx && actx.state, started, music: mus.src ? mus.name : (mus.loading ? 'loading' : `wait ${mus.wait.toFixed(0)}s`),
    beds: Object.fromEntries(Object.entries(beds).map(([k, b]) => [k, +b.level.toFixed(3)])),
    peakDb: +(20 * Math.log10(pk + 1e-9)).toFixed(1), rmsDb: +(10 * Math.log10(ss / a.length + 1e-12)).toFixed(1),
    loaded: Object.keys(BUF).length, mem: audioMemory(), comp: comp.reduction && +(comp.reduction.value ?? comp.reduction).toFixed?.(1),
  };
}
if (typeof window !== 'undefined') window.__hutorAudio = { get actx() { return actx; }, SND, BUF, audioMemory, BANK, TRACKS, sfx, onFootstep, animalCall, setLoop, audioDebug, extra, get meter() { return meter; }, mus, beds, musicStart: p => musicStart(p || 'day'), musicStop };
