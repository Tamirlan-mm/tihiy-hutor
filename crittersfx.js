/* =================================================================
   Голоса кур, уток и пчёл — синтез прямо в коде (без файлов).
   Кудахтанье и кряканье — «голос»: основной тон с гармониками,
   спектр которых проходит через резонансы (форманты), как у живого
   горла; плюс шероховатость и шумный щелчок в начале слога.
   Жужжание — несколько пил с плавающей высотой. Буферы создаются
   один раз, в простое после загрузки, и кладутся в общий банк
   звуков (audio.js: addSynth) — дальше работают sfx() и setLoop().
   ================================================================= */
import { getCtx, BANK, addSynth } from './audio.js';

const SR = 24000;
const TAB = new Float32Array(4096); for (let i = 0; i < 4096; i++) TAB[i] = Math.sin(i / 4096 * Math.PI * 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// резонансы: [частота, полоса, сила] — лоренцева «шапка»
const formant = (f, F) => { let a = 0; for (let i = 0; i < F.length; i++) { const d = (f - F[i][0]) / F[i][1]; a += F[i][2] / (1 + d * d); } return a; };

// RBJ-фильтр на месте: 'bp' | 'lp' | 'hp'
function biquad(x, type, f, q = 0.7) {
  const w = 2 * Math.PI * f / SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
  else { b0 = al; b1 = 0; b2 = -al; }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  return x;
}

/* ---------- слог «голосом» ----------
   o: { dur, f0(u) — тон по доле слога, F — форманты, tilt — спад верхов, K — число гармоник,
        att, rel — нарастание и затухание (с), decay — экспонента после пика (с, 0 — ровно),
        rough — шероховатость (субгармоника + дрожь), noise — доля шума, click — щелчок в начале, amp } */
function voice(out, t0, o) {
  const n0 = Math.floor(t0 * SR), N = Math.floor(o.dur * SR), K = o.K || 22;
  const amp = new Float32Array(K + 1), nz = new Float32Array(N);
  for (let i = 0; i < N; i++) nz[i] = Math.random() * 2 - 1;
  if (o.noise) biquad(nz, 'bp', o.noiseF || 2200, 0.8);
  let ph = 0, jit = 0;
  for (let i = 0; i < N && n0 + i < out.length; i++) {
    const u = i / N, t = i / SR;
    const f0 = o.f0(u);
    if ((i & 31) === 0) {
      for (let k = 1; k <= K; k++) { const f = k * f0; amp[k] = f < SR * 0.45 ? formant(f, o.F) * Math.pow(k, -(o.tilt ?? 0.5)) : 0; }
      jit = (Math.random() - 0.5) * (o.rough || 0) * 0.08;
    }
    ph += 4096 * f0 * (1 + jit) / SR; if (ph > 4096 * 64) ph -= 4096 * 64;
    let s = 0;
    for (let k = 1; k <= K; k++) if (amp[k]) s += amp[k] * TAB[(ph * k) & 4095];
    // шероховатость: модуляция на половине тона даёт хрип (субгармоники)
    if (o.rough) s *= 1 - o.rough * 0.5 * (1 + TAB[(ph * 0.5) & 4095]);
    // огибающая
    let e = Math.min(1, t / (o.att || 0.006));
    if (o.decay) e *= Math.exp(-Math.max(0, t - (o.att || 0.006)) / o.decay) * 0.75 + 0.25;
    e *= clamp((o.dur - t) / (o.rel || 0.03), 0, 1);
    let v = s * 0.12 + (o.noise || 0) * nz[i];
    if (o.click && t < 0.012) v += nz[i] * o.click * (1 - t / 0.012);
    out[n0 + i] += v * e * (o.amp ?? 1);
  }
}
function finish(x, peak = 0.9, lp = 0) {
  if (lp) biquad(x, 'lp', lp, 0.6);
  biquad(x, 'hp', 120, 0.6);
  let m = 1e-6; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  const k = peak / m; for (let i = 0; i < x.length; i++) x[i] *= k;
  const f = Math.min(x.length, SR * 0.004); for (let i = 0; i < f; i++) { x[i] *= i / f; x[x.length - 1 - i] *= i / f; }   // без щелчков на краях
  return x;
}

/* ---------- куры ---------- */
const HEN_F = [[720, 230, 1], [1450, 330, 0.75], [2700, 520, 0.32]];
function cluck(out, t0, p, amp = 1, dur = rnd(0.07, 0.1)) {
  voice(out, t0, { dur, f0: u => p * (u < 0.3 ? 0.9 + u * 0.5 : 1.05 - (u - 0.3) * 0.35), F: HEN_F, tilt: 0.35, att: 0.005, decay: 0.035, rel: 0.02, click: 0.25, noise: 0.03, noiseF: 2600, rough: 0.15, amp });
}
// спокойное «ко-ко»
function henTalk() {
  const n = 2 + (Math.random() * 3 | 0), x = new Float32Array(Math.ceil((0.25 + n * 0.22) * SR)), p = rnd(300, 380);
  let t = 0.02; for (let i = 0; i < n; i++) { cluck(x, t, p * rnd(0.94, 1.08), rnd(0.7, 1)); t += rnd(0.15, 0.24); }
  return finish(x, 0.85);
}
// песня снесённого яйца: «ко-ко-ко-ко-кудаах-тах-тах»
function henSong() {
  const x = new Float32Array(Math.ceil(1.9 * SR)), p = rnd(380, 430);
  let t = 0.02;
  for (let i = 0; i < 4; i++) { cluck(x, t, p * (1 + i * 0.03), 0.7 + i * 0.08, 0.07); t += 0.13; }
  voice(x, t + 0.04, { dur: 0.36, f0: u => p * (1.45 + Math.sin(Math.min(1, u * 1.6) * Math.PI) * 0.4 - u * 0.25), F: [[900, 280, 1], [1800, 380, 0.85], [3000, 600, 0.4]], tilt: 0.25, att: 0.012, decay: 0, rel: 0.08, rough: 0.45, noise: 0.05, click: 0.3, amp: 1.1 });
  t += 0.48;
  for (let i = 0; i < 2; i++) { cluck(x, t, p * 1.25, 0.85, 0.09); t += 0.16; }
  return finish(x, 0.9);
}
// тревога: «кудах! кудах!»
function henAlarm() {
  const x = new Float32Array(Math.ceil(0.9 * SR)), p = rnd(520, 600);
  let t = 0.01;
  for (let i = 0; i < 3; i++) { voice(x, t, { dur: 0.13, f0: u => p * (1.1 + Math.sin(u * Math.PI) * 0.35), F: [[950, 300, 1], [1900, 400, 0.8], [3100, 600, 0.45]], tilt: 0.25, att: 0.006, decay: 0.08, rel: 0.03, rough: 0.5, noise: 0.06, click: 0.35, amp: 1 - i * 0.12 }); t += rnd(0.15, 0.2); }
  return finish(x, 0.9);
}
// хлопанье крыльями
function flutter() {
  const d = rnd(0.45, 0.65), x = new Float32Array(Math.ceil(d * SR)), rate = rnd(13, 17);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, ph = (t * rate) % 1;
    x[i] = (Math.random() * 2 - 1) * Math.exp(-ph * 9) * Math.exp(-t * 3.2);
  }
  biquad(x, 'bp', 1100, 0.6); biquad(x, 'lp', 3200, 0.7);
  return finish(x, 0.8);
}

// петух: «ку-ка-ре-кууу» — четыре слога, последний долгий, с дрожью и хрипотцой
function crow() {
  const x = new Float32Array(Math.ceil(1.55 * SR)), p = rnd(0.95, 1.06);
  const SYL = [
    { d: 0.11, f: [470, 530], F: [[520, 200, 1], [1100, 260, 0.5], [2600, 500, 0.25]], a: 0.75 },
    { d: 0.12, f: [560, 640], F: [[880, 250, 1], [1500, 300, 0.7], [2700, 500, 0.3]], a: 0.9 },
    { d: 0.13, f: [640, 700], F: [[650, 220, 1], [1850, 300, 0.7], [2900, 500, 0.3]], a: 1 },
  ];
  let t = 0.02;
  for (const y of SYL) { voice(x, t, { dur: y.d, f0: u => p * lerp(y.f[0], y.f[1], u), F: y.F, K: 18, tilt: 0.3, att: 0.008, decay: 0, rel: 0.03, rough: 0.45, noise: 0.04, click: 0.35, amp: y.a }); t += y.d + 0.035; }
  const L = 0.78;
  voice(x, t, { dur: L, f0: u => p * (u < 0.3 ? lerp(700, 770, u / 0.3) : lerp(770, 560, (u - 0.3) / 0.7)) * (1 + 0.025 * Math.sin(u * L * 6.283 * 6)), F: [[560, 220, 1], [1150, 260, 0.55], [2700, 500, 0.3]], K: 18, tilt: 0.3, att: 0.02, decay: 0, rel: 0.22, rough: 0.55, noise: 0.05, click: 0.2, amp: 1 });
  return finish(x, 0.9, 5000);
}

/* ---------- утки ---------- */
const DUCK_F = [[1050, 200, 1], [1650, 260, 0.6], [2550, 380, 0.55], [3500, 500, 0.25]];
function quack(out, t0, p, amp = 1, dur = rnd(0.17, 0.23)) {
  voice(out, t0, { dur, f0: u => p * (u < 0.25 ? 0.95 + u * 0.4 : 1.05 - (u - 0.25) * 0.28), F: DUCK_F, K: 26, tilt: 0.12, att: 0.012, decay: 0.12, rel: 0.06, rough: 0.7, noise: 0.07, noiseF: 1500, click: 0.12, amp });
}
// утка: «кря-кря-кря» с понижением
function duckSeries() {
  const n = 3 + (Math.random() * 3 | 0), x = new Float32Array(Math.ceil((0.3 + n * 0.27) * SR)), p = rnd(300, 340);
  let t = 0.02; for (let i = 0; i < n; i++) { quack(x, t, p * (1.12 - i * 0.05), 1 - i * 0.12); t += rnd(0.23, 0.28); }
  return finish(x, 0.85, 5200);
}
function duckOne() {
  const x = new Float32Array(Math.ceil(0.62 * SR)), p = rnd(290, 330), two = Math.random() < 0.6;
  quack(x, 0.02, p, 1); if (two) quack(x, 0.3, p * 0.95, 0.8);
  return finish(x, 0.8, 5200);
}
// селезень: тихое хриплое «рэб-рэб»
function drake() {
  const x = new Float32Array(Math.ceil(0.55 * SR)), p = rnd(180, 210);
  for (let i = 0; i < 2; i++) voice(x, 0.02 + i * 0.22, { dur: 0.15, f0: u => p * (1 - u * 0.15), F: [[700, 220, 1], [1300, 300, 0.7], [2300, 500, 0.4]], K: 26, tilt: 0.2, att: 0.01, decay: 0.08, rel: 0.05, rough: 0.9, noise: 0.12, noiseF: 1100, amp: 1 - i * 0.2 });
  return finish(x, 0.75, 4200);
}

/* ---------- пчёлы: петля жужжания ----------
   Генератор: по одному голосу за вызов (synthAll делит работу на несколько простоев — без рывка) */
const HARM = Float32Array.from({ length: 11 }, (_, k) => k ? Math.pow(k, -1.1) : 0);   // 1/k^1.1 — заранее, не в цикле
function* bees() {
  const d = 3.2, N = Math.ceil(d * SR), x = new Float32Array(N);
  for (let b = 0; b < 6; b++) {
    let f = rnd(200, 248), ph = Math.random() * 4096, drift = 0, amp = rnd(0.5, 1), am = 0, amT = rnd(0.4, 1.8);
    for (let i = 0; i < N; i++) {
      if ((i & 63) === 0) { drift += (Math.random() - 0.5) * 0.9 - drift * 0.01; am = 0.55 + 0.45 * Math.sin(i / SR * amT * 6.283 + b); }
      ph += 4096 * (f + drift) / SR;
      let s = 0; for (let k = 1; k <= 10; k++) s += TAB[(ph * k) & 4095] * HARM[k];
      x[i] += s * amp * am;
    }
    yield;
  }
  biquad(x, 'lp', 2400, 0.7); biquad(x, 'bp', 700, 0.4);
  return finish(x, 0.7);
}

/* ---------- дымарь, зерно ---------- */
function smoker() {
  const d = 0.42, x = new Float32Array(Math.ceil(d * SR));
  for (let i = 0; i < x.length; i++) { const t = i / SR; x[i] = (Math.random() * 2 - 1) * Math.min(1, t / 0.03) * Math.exp(-t / 0.13); }
  biquad(x, 'hp', 500, 0.6); biquad(x, 'lp', 3600, 0.6);
  return finish(x, 0.7);
}
function grain() {
  const d = 0.7, x = new Float32Array(Math.ceil(d * SR));
  for (let k = 0; k < 70; k++) {
    const t0 = Math.pow(Math.random(), 1.7) * (d - 0.05), n0 = t0 * SR | 0, a = rnd(0.3, 1) * (1 - t0 / d);
    for (let i = 0; i < 70 && n0 + i < x.length; i++) x[n0 + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / 14);
  }
  for (let i = 0; i < x.length; i++) x[i] += (Math.random() * 2 - 1) * 0.05 * Math.exp(-i / SR / 0.25);
  biquad(x, 'hp', 1800, 0.6); biquad(x, 'lp', 7000, 0.6);
  return finish(x, 0.6);
}

/* ---------- банк ---------- */
const RECIPES = [
  ['syn_hen_1', henTalk], ['syn_hen_2', henTalk], ['syn_hen_3', henTalk], ['syn_hen_4', henTalk],
  ['syn_hen_song_1', henSong], ['syn_hen_song_2', henSong],
  ['syn_hen_alarm_1', henAlarm], ['syn_hen_alarm_2', henAlarm],
  ['syn_flutter_1', flutter], ['syn_flutter_2', flutter], ['syn_rooster_1', crow], ['syn_rooster_2', crow],
  ['syn_duck_1', duckSeries], ['syn_duck_2', duckOne], ['syn_duck_3', duckOne], ['syn_duck_4', duckSeries],
  ['syn_drake_1', drake], ['syn_drake_2', drake],
  ['syn_smoker_1', smoker], ['syn_smoker_2', smoker], ['syn_grain_1', grain], ['syn_grain_2', grain],
  ['syn_bees', bees],
];
Object.assign(BANK, {
  hen:       { f: ['syn_hen_1', 'syn_hen_2', 'syn_hen_3', 'syn_hen_4'], v: 0.42, ref: 2.5, r: [0.93, 1.08] },
  hen_song:  { f: ['syn_hen_song_1', 'syn_hen_song_2'], v: 0.5, ref: 4, r: [0.95, 1.05] },
  hen_alarm: { f: ['syn_hen_alarm_1', 'syn_hen_alarm_2'], v: 0.5, ref: 3.5, r: [0.94, 1.06] },
  flutter:   { f: ['syn_flutter_1', 'syn_flutter_2'], v: 0.5, ref: 3, r: [0.9, 1.1] },
  rooster:   { f: ['syn_rooster_1', 'syn_rooster_2'], v: 0.45, ref: 6, r: [0.97, 1.03] },
  duck:      { f: ['syn_duck_1', 'syn_duck_2', 'syn_duck_3', 'syn_duck_4'], v: 0.42, ref: 4.5, r: [0.94, 1.06] },
  drake:     { f: ['syn_drake_1', 'syn_drake_2'], v: 0.4, ref: 3.5, r: [0.95, 1.05] },
  smoker:    { f: ['syn_smoker_1', 'syn_smoker_2'], v: 0.5, r: [0.9, 1.1] },
  grain:     { f: ['syn_grain_1', 'syn_grain_2'], v: 0.55, r: [0.95, 1.05] },
});

let started = false;
// синтез — по одному звуку за раз в простое: меню не подвисает
export function synthAll() {
  if (started) return; started = true;
  const idle = window.requestIdleCallback || (f => setTimeout(f, 60));
  let i = 0, gen = null;   // gen — долгий рецепт-генератор (жужжание): шаг за простой
  const next = () => {
    const ctx = getCtx(); if (!ctx) { setTimeout(next, 1000); return; }
    if (!gen && i >= RECIPES.length) return;
    const [name, fn] = RECIPES[gen ? i - 1 : i++];
    try {
      let data = gen ? gen.next() : fn();
      if (!gen && data && typeof data.next === 'function') { gen = data; data = gen.next(); }
      if (gen) { if (!data.done) { idle(next, { timeout: 500 }); return; } gen = null; data = data.value; }
      const b = ctx.createBuffer(1, data.length, SR); b.getChannelData(0).set(data); addSynth(name, b);
    } catch (e) { gen = null; console.warn('synth', name, e); }
    idle(next, { timeout: 500 });
  };
  setTimeout(next, 1500);
}
// для проверки на слух вне игры (node): имя → Float32Array, частота SR; рецепт-генератор прогоняй через _run
export const _recipes = RECIPES, _SR = SR;
export const _run = fn => { const r = fn(); if (!r || typeof r.next !== 'function') return r; let s; while (!(s = r.next()).done); return s.value; };
