import * as THREE from 'three';
import * as FX from './actionfx.js';
import * as CH from './character.js';
import { setLifeHooks } from './actions.js';
import { POND, pondR } from './pond.js';
import { isTouch } from './quality.js';

/* =================================================================
   Живой хутор (направление «Графика и анимации»). Только картинка
   и движения, без игровой логики:
   • трава и цветы приминаются под героем и животными и потом
     выпрямляются (позиции идут в шейдер ветра — см. addWind в game.js);
   • пыль из-под ног на бегу и на огороде, брызги по мокрой земле после дождя;
   • герой: позы ожидания (потянуться, почесать в затылке, посмотреть на
     небо — днём ладонь козырьком, оглянуться), наклон корпуса на поворотах и при разгоне,
     голова заранее смотрит туда, куда поворачиваем;
   • животные: ложатся отдохнуть (ночью — поспать) и встают, когда
     подходишь; овца подпрыгивает, свинья роется пятачком, головой
     и хвостом отгоняют мух;
   • птицы: стайки пролетают над поляной, над лесом кружат хищные птицы,
     в сумерках у дома носятся летучие мыши;
   • пруд: рыба выпрыгивает и плещется, по воде расходятся круги;
   • ночью вокруг окон дома мягкий ореол и тёплый отсвет на земле
     (камин топится — ярче и чуть мерцает, нет — тусклее);
   • облака разной формы, медленно «дышат».
   Дёшево: новых ламп нет, повторяющееся — одним вызовом отрисовки
   (InstancedMesh / Points), в кадре без выделения памяти.
   Подключение: initAlive(ctx) после сборки мира, update(dt, ENV) каждый кадр,
   grassPush(shader, strength, instanced) — из addWind.
   ================================================================= */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sio = x => x * x * (3 - 2 * x);
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

// настройки (для отладки — window.__alive.T)
// ?alive=0 — всё выключено, ?push=0 — без примятой травы (для замеров до/после)
const Q = typeof location !== 'undefined' ? location.search : '';
const T = {
  on: !/[?&]alive=0/.test(Q),
  push: { hero: 0.62, trail: 1.3, animal: 0.95 },
  lean: { side: 0.022, sideMax: 0.18, acc: 0.035, accMin: -0.12, accMax: 0.16, head: 0.28 },
  idle: { first: [6, 9], next: [9, 16] },
  lie: { dayEvery: [50, 110], dayLen: [18, 40], nightLen: [60, 140], wake: 3.4, D: 2.2, drop: 0.62, fu: -0.3, fl: 1.9, bu: 0.5, bl: -1.9, roll: 0.1 },
  birds: { every: [28, 75] },
  fish: { every: [9, 22], ring: [2.5, 6] },
};

let C = null;                 // контекст игры
let ENV = null;               // последний ENV из game.js
let time = 0;

/* =================================================================
   1. ТРАВА ПРИМИНАЕТСЯ: до PN точек «давления» (x, z, радиус, сила).
   Пучок наклоняется от точки на угол до ~65°, длина травинки сохраняется.
   ================================================================= */
// Цена — в вершинном шейдере всей мелкой зелени карты. Поэтому сначала одна проверка «пучок внутри рамки
// вокруг действующих точек» (uPushBox: minX, minZ, maxX, maxZ; пустая рамка — точек нет), и только в рамке
// цикл, где каждая точка отсекается по квадрату расстояния. Телефон: 3 точки (герой, след, ближнее животное).
const PN = isTouch ? 3 : 8;
const PUSH = { value: Array.from({ length: PN }, () => new THREE.Vector4(0, 0, 0, 0)) };
const PUSH_BOX = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
const pushSrc = (inst, base) => `{
  vec3 gpB = ${base};
  if (all(greaterThan(gpB.xz, uPushBox.xy)) && all(lessThan(gpB.xz, uPushBox.zw))) {
    vec2 gpD = vec2(0.);
    for (int i = 0; i < ${PN}; i++) {
      vec4 q = uPush[i]; vec2 d = gpB.xz - q.xy; float l2 = dot(d, d);
      if (l2 < q.z * q.z) { float l = sqrt(l2) + 1e-4; gpD += d / l * (q.w * (1. - smoothstep(q.z * .35, q.z, l))); }
    }
    float gpL = length(gpD);
    if (gpL > .002) {
      mat4 gpM = modelMatrix${inst ? ' * instanceMatrix' : ''};
      float gpY = clamp((gpM * vec4(transformed, 1.)).y, 0., 1.4), gpA = min(gpL, 1.) * 1.15;
      vec3 gpO = vec3(gpD.x / gpL * gpY * sin(gpA), gpY * (cos(gpA) - 1.), gpD.y / gpL * gpY * sin(gpA));
      mat3 gpR = mat3(gpM);
      transformed += transpose(gpR) * gpO / dot(gpR[0], gpR[0]);
    }
  }
}`;
// вызывается из onBeforeCompile материалов с ветром: только мелочь — трава, цветы, папоротник и низкие
// наземные кустики с листвой (сила ветра ≥ 0.04); деревья не трогает
export function grassPush(sh, strength, instanced) {
  if (!(strength >= 0.04) || /[?&](push|alive)=0/.test(Q) || !sh.vertexShader.includes('#include <project_vertex>')) return;
  sh.uniforms.uPush = PUSH; sh.uniforms.uPushBox = PUSH_BOX;
  // основание пучка уже посчитано кодом ветра (wp в addWind) — берём его, иначе считаем сами
  const base = sh.vertexShader.includes('vec3 wp = (modelMatrix') ? 'wp' : `(modelMatrix * ${instanced ? 'instanceMatrix[3]' : 'vec4(0., 0., 0., 1.)'}).xyz`;
  sh.vertexShader = `uniform vec4 uPush[${PN}];\nuniform vec4 uPushBox;\n` + sh.vertexShader.replace('#include <project_vertex>', pushSrc(instanced, base) + '\n#include <project_vertex>');
}
const trail = Array.from({ length: 3 }, () => ({ x: 0, z: 0, age: 99 }));
let trailT = 0, trailI = 0;
const _near = [], byD2 = (a, b) => a._d2 - b._d2;
const ANIMAL_FAR2 = 32 * 32;   // дальше от камеры примятая трава не видна — точку не тратим
function updatePush(dt) {
  const P = C.player(), U = PUSH.value, play = C.mode === 'play' && P && P.g.visible;
  let k = 0;
  if (play && T.on) {
    const g = P.g.position;
    U[k++].set(g.x, g.z, T.push.hero, g.y > 0.3 ? 0 : 1);
    // след: трава за спиной выпрямляется не сразу
    trailT += dt; const last = trail[(trailI + trail.length - 1) % trail.length];
    if (trailT > 0.22 && Math.hypot(g.x - last.x, g.z - last.z) > 0.25) { trailT = 0; const t = trail[trailI]; t.x = g.x; t.z = g.z; t.age = 0; trailI = (trailI + 1) % trail.length; }
    const nTrail = PN >= 8 ? 3 : 1;
    for (let i = 0; i < nTrail; i++) { const t = trail[(trailI + trail.length - 1 - i) % trail.length]; t.age += dt; U[k++].set(t.x, t.z, T.push.hero * 0.95, Math.max(0, 1 - t.age / T.push.trail) * 0.9); }
  }
  // животные — ближние к камере
  if (T.on) {
    const cam = C.camera.position; _near.length = 0;
    for (const an of C.animals) { const p = an.a.g.position; an._d2 = (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2; _near.push(an); }
    _near.sort(byD2);
    for (const an of _near) { if (k >= PN || an._d2 > ANIMAL_FAR2) break; const p = an.a.g.position, L = an._lf || 0; U[k++].set(p.x, p.z, Math.max(an.hw, an.hl) * T.push.animal * (1 + L * 0.25) + 0.15, 1); }
  }
  for (; k < PN; k++) U[k].set(0, 0, 0, 0);
  // рамка вокруг действующих точек; у выключенной точки радиус 0 — в шейдере она отсекается сразу
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < PN; i++) {
    const q = U[i]; if (!(q.w > 0)) { q.z = 0; continue; }
    x0 = Math.min(x0, q.x - q.z); z0 = Math.min(z0, q.y - q.z); x1 = Math.max(x1, q.x + q.z); z1 = Math.max(z1, q.y + q.z);
  }
  if (x0 > x1) PUSH_BOX.value.set(1e9, 1e9, -1e9, -1e9); else PUSH_BOX.value.set(x0, z0, x1, z1);
}

/* =================================================================
   2. ШАГИ: пыль и брызги
   ================================================================= */
let wet = 0, lastHour = null;
const _fp = V(), _fc = new THREE.Color(), DUST = new THREE.Color('#cdbd94'), DIRT = new THREE.Color('#a88a62'), MUD = new THREE.Color('#9fb2bb');
function footstep(foot, gait) {
  const P = C.player(); if (!T.on || !P || C.mode !== 'play' || !ENV || ENV.inside) return;
  const b = P.a.obj.getObjectByName('Foot' + foot);
  if (b) b.getWorldPosition(_fp); else _fp.copy(P.g.position);
  _fp.y = P.g.position.y + 0.04;
  const run = gait === 'run', dirt = C.surfaceAt ? C.surfaceAt(_fp.x, _fp.z) === 'dirt' : false;
  const light = 0.3 + 0.7 * (ENV.dayF ?? 1);
  if (wet > 0.2) {
    // мокрая земля: брызги из-под подошвы (в дождь и ещё час после)
    _fc.copy(MUD).multiplyScalar(light);
    FX.splash(_fp, run ? 5 : 3, _fc);
    if (run) FX.puff(_fp, V(0, 0.15, 0), 0.12, _fc, { life: 0.4, alpha: 0.25 * wet, grow: 2 });
  } else if (run || dirt) {
    _fc.copy(dirt ? DIRT : DUST).multiplyScalar(light);
    const n = (run ? 2 : 1) + (dirt ? 1 : 0), dir = P.g.rotation.y;
    for (let i = 0; i < n; i++) FX.puff(_fp, V(-Math.sin(dir) * rand(0.2, 0.6) + rand(-0.25, 0.25), rand(0.12, 0.35), -Math.cos(dir) * rand(0.2, 0.6) + rand(-0.25, 0.25)), rand(0.1, 0.16) * (run ? 1.15 : 0.9), _fc, { life: rand(0.45, 0.75), alpha: dirt ? 0.42 : 0.3, grow: 2.2, drag: 2.5 });
  }
}
function updateWet(env) {
  const h = env.hour ?? 12;
  if (lastHour !== null) {
    let dm = (h - lastHour) * 60; if (dm < -720) dm += 1440;
    if (dm < 0 || dm > 30) wet = env.rainK > 0 ? 1 : 0;      // сон или скачок времени
    else wet = env.rainK > 0 ? 1 : Math.max(0, wet - dm / 70);
  }
  lastHour = h;
}

/* =================================================================
   3. ГЕРОЙ: наклоны на ходу и позы ожидания (поверх клипов, через IK рук)
   ================================================================= */
const HS = { px: 0, pz: 0, yaw: 0, sp: 0, spPrev: 0, acc: 0, yr: 0, side: 0, lean: 0, look: 0, init: false };
const GS = { gest: null, next: rand(...T.idle.first), last: '' };
const _a = V(), _b = V(), _c = V(), _d = V(), _e = V();
const gestW = (t, D, tin, tout) => sio(clamp(t / tin, 0, 1)) * sio(clamp((D - t) / tout, 0, 1));
// Пропорции героев «чиби»: рука ~0,56 м от плеча (0,98 м), голова 1,2–1,65 м — над головой руки не сходятся,
// поэтому потягиваемся «галочкой», чешем голову сбоку, козырёк — ладонь у виска.
const GEST = {
  // потянуться: руки вверх-в стороны, корпус назад, голова запрокинута, покачаться
  stretch: { D: 3.6, run(t, w, r) {
    const hy = r.pos('Head', _a).y - r.o.y, sway = Math.sin(Math.max(0, t - 0.9) * 2.4) * 0.1 * w;
    r.spine(-0.22 * w, 0, sway, 1);
    r.look(r.W(0, hy + 2.6, 1.3, _b), 0.7 * w, 1.1);
    for (const s of PM) {
      const side = s > 0 ? 'R' : 'L', sh = r.pos(s > 0 ? 'UpperArmR' : 'UpperArmL', _c);
      _d.copy(sh).add(r.dirW(s * 0.38, 0.52, -0.05, _e));
      r.ik(side, _d, r.W(s * 0.7, sh.y - r.o.y - 0.05, -0.4, _e), w);
      r.hand(side, r.dirW(s * 0.5, 1, 0, _e).normalize(), r.dirW(0, 0, 1, _b), w * 0.7);
    }
  } },
  // почесать в затылке: голова клонится к руке
  scratch: { D: 2.4, run(t, w, r) {
    const hp = r.pos('Head', _a), hy = hp.y - r.o.y;
    const k = clamp((t - 0.6) / 1.1, 0, 1), sc = Math.sin(k * Math.PI * 7) * Math.sin(k * Math.PI);
    r.spine(0.04 * w, 0, 0.1 * w, 1);
    r.look(r.W(0.7, hy - 0.5, 2, _c), 0.35 * w);
    r.ik('R', _b.copy(hp).add(r.dirW(0.26, 0.13 + sc * 0.03, -0.05 + sc * 0.02, _c)), r.W(0.85, hy - 0.4, -0.15, _c), w);
    r.hand('R', r.dirW(-0.3, 1, -0.3, _d).normalize(), r.dirW(0, 0, 1, _e), w * 0.8);
  } },
  // посмотреть на небо (на стайку, если она перед глазами); днём — ладонь у виска козырьком
  sky: { D: 4.6, run(t, w, r, ctx) {
    const hp = r.pos('Head', _a), hy = hp.y - r.o.y;
    const look = ctx.skyPt || r.W(ctx.skySide * 1.5, hy + 4.5, 3.5, _b);
    r.spine(-0.14 * w, 0, 0, 1);
    r.look(look, w, 1.1);
    if (ctx.visor) {
      const wv = w * sio(clamp((t - 0.35) / 0.5, 0, 1)) * sio(clamp((ctx.D - 0.25 - t) / 0.6, 0, 1));
      r.ik('R', _c.copy(r.pos('Head', _a)).add(r.dirW(0.15, 0.2, 0.14, _d)), r.W(0.75, hy - 0.2, 0.2, _d), wv);
      r.hand('R', r.dirW(-1, 0.3, 0.2, _d).normalize(), r.dirW(0, 0, 1, _e), wv * 0.8);
    }
  } },
  // оглянуться через плечо
  back: { D: 3.0, run(t, w, r, ctx) {
    const s = ctx.skySide, hy = r.pos('Head', _a).y - r.o.y;
    r.spine(0, s * 0.42 * w, 0, 1);
    r.look(r.W(s * 3.5, hy - 0.2, -2.5, _b), w, 1.2);
  } },
};
const GEST_W = { stretch: 1, scratch: 1, sky: 1.2, back: 0.8 };
let forceGest = null;   // отладка: следующая поза
function pickGest() {
  if (forceGest && GEST[forceGest]) { const k = forceGest; forceGest = null; return k; }
  const keys = Object.keys(GEST).filter(k => k !== GS.last), tot = keys.reduce((a, k) => a + GEST_W[k], 0);
  let x = Math.random() * tot; for (const k of keys) { x -= GEST_W[k]; if (x <= 0) return k; } return keys[0];
}
function poseHook(dt, r, PL) {
  if (!T.on || !PL.inst || dt <= 0) return;
  // скорость, ускорение и разворот — по смещению героя от кадра к кадру
  if (!HS.init) { HS.init = true; HS.px = r.o.x; HS.pz = r.o.z; HS.yaw = r.yaw; }
  let sp = Math.hypot(r.o.x - HS.px, r.o.z - HS.pz) / dt; if (sp > 9) sp = 0;   // телепорт
  const dy = wrapA(r.yaw - HS.yaw); HS.px = r.o.x; HS.pz = r.o.z; HS.yaw = r.yaw;
  HS.sp += (sp - HS.sp) * Math.min(1, dt * 10);
  const acc = (HS.sp - HS.spPrev) / dt; HS.spPrev = HS.sp;
  HS.acc += (clamp(acc, -20, 20) - HS.acc) * Math.min(1, dt * 6);
  HS.yr += ((Math.abs(dy) < 0.8 ? dy / dt : 0) - HS.yr) * Math.min(1, dt * 8);
  const loco = PL.mode === 'loco' && !PL.fp;
  const moving = loco && HS.sp > 0.35, L = T.lean;
  // в поворот корпус клонится внутрь, при разгоне — вперёд, при остановке — чуть назад
  const wSide = moving ? clamp(-HS.yr * HS.sp * L.side, -L.sideMax, L.sideMax) : 0;   // рост yaw — поворот влево, клонимся влево (side < 0)
  const wLean = moving || Math.abs(HS.acc) > 1 ? clamp(HS.acc * L.acc, L.accMin, L.accMax) + clamp((HS.sp - 2.6) * 0.03, 0, 0.05) : 0;
  HS.side += (wSide - HS.side) * Math.min(1, dt * 6); HS.lean += (wLean - HS.lean) * Math.min(1, dt * 5);
  if (loco && Math.abs(HS.side) + Math.abs(HS.lean) > 0.004) r.spine(HS.lean, -HS.side * 0.5, HS.side, 1);
  // голова опережает поворот
  const wantLook = moving ? clamp(HS.yr * L.head, -0.7, 0.7) : 0;
  HS.look += (wantLook - HS.look) * Math.min(1, dt * 6);
  if (loco && Math.abs(HS.look) > 0.03) { const hy = r.pos('Head', _a).y - r.o.y; r.look(r.W(-Math.sin(HS.look) * 3, hy - 0.1, Math.cos(HS.look) * 3, _b), Math.min(1, Math.abs(HS.look) * 1.6) * 0.7); }
  // позы ожидания: стоим без дела, ничего не держим, клип-вариант (руки на груди, перекус) не идёт
  const idle = loco && PL.idleT > 1.2 && !PL.variant && !PL.carry && HS.sp < 0.2 && PL.inst.curName === 'idle';
  const g = GS.gest;
  if (g) {
    g.t += dt;
    if (!idle) g.fade = Math.max(0, (g.fade ?? 1) - dt * 5);   // пошли — поза быстро тает
    const w = gestW(g.t, g.D, 0.6, 0.7) * (g.fade ?? 1);
    if (w > 0.001) GEST[g.k].run(g.t, w, r, g);
    PL.nextVar = Math.max(g.nv, PL.idleT + 3);                 // клип-вариант не начнётся посреди позы
    if (g.t >= g.D || (g.fade ?? 1) <= 0) {
      // поза кончилась: стоим — вариант не раньше чем через 3 с; пошли — вернуть порог character.js как был
      PL.nextVar = idle ? Math.max(g.nv, PL.idleT + 3) : g.nv;
      GS.gest = null; GS.next = rand(...T.idle.next);
    }
  } else if (idle) {
    GS.next -= dt;
    if (GS.next <= 0) {
      const k = pickGest(); GS.last = k;
      const e = ENV || {}, sun = (e.dayF ?? 1) > 0.6 && !(e.rainK > 0);
      GS.gest = { k, t: 0, D: GEST[k].D, nv: PL.nextVar, skySide: Math.random() < 0.5 ? -1 : 1, visor: sun && Math.random() < 0.75, skyPt: k === 'sky' ? birdLookPoint(r) : null };
    }
  } else if (GS.next < 4) GS.next = rand(...T.idle.first);
}

/* =================================================================
   4. ЖИВОТНЫЕ: лечь и встать, прыжок овцы, свинья роется, отгоняют мух.
   Вызывается из animalPost (actions.js) после ног, головы и хвоста.
   ================================================================= */
const _ap = V();
const PM = [1, -1], LEGN = ['L', 'R'].map(s => ['FrontUpLeg' + s, 'FrontLowLeg' + s, 'BackUpLeg' + s, 'BackLowLeg' + s]);
// кость из кэша animalPost (уже взята в этом кадре) или, если её там нет, — через bone()
const boneOf = (an, bone, n) => { const B = an._b; return B && B[n] !== undefined ? B[n] : bone(an, n); };
function nightNow() { return ENV ? (ENV.night || 0) : 0; }
// Кости: animalPost уже «взял» шею, голову, плечи, хвост, корпус и ноги в этом кадре (до мировых матриц) —
// повторный bone() после наших поворотов испортил бы запомненное значение микшера (поворот копился бы). Их берём
// из кэша. Body до хука никто не поворачивает, поэтому bone() для него — безопасно и не зависит от вставки в animalPost.
function animalHook(an, dt, walking, x, F, pitchAx, bone, rotBoneW) {
  const body = bone(an, 'Body'), g = an.a.g;
  if (body) body.updateMatrixWorld(true);   // мировые матрицы корпуса и ног — от текущего значения корпуса
  if (!T.on) { if (g.position.y) g.position.y = 0; return; }
  const k = an.rec.k;
  const st = an._life || (an._life = { lie: 0, lieT: 0, want: 0, next: rand(...T.lie.dayEvery) * (0.5 + Math.random()), side: 1, hop: -1, hops: 0, hopNext: rand(8, 25), swat: -1, swatNext: rand(4, 12), swatK: 0, swatS: 1, root: 0, rootT: 0, legH: 0 });
  const P = C.player(), near = P && C.mode === 'play' ? Math.hypot(P.g.position.x - g.position.x, P.g.position.z - g.position.z) : 99;
  // высота плеча стоя — один раз
  if (!st.legH) { const sh = boneOf(an, bone, 'FrontUpLegL') || boneOf(an, bone, 'Shoulders'); if (sh) { g.updateMatrixWorld(true); st.legH = Math.max(0.2, _ap.setFromMatrixPosition(sh.matrixWorld).y - g.position.y); } }
  const busy = (x.pet > 0) || (x.eat > 0) || (an.hold > 1);
  // --- лечь / встать ---
  if (k !== 'horse') {
    const night = nightNow() > 0.6;
    if (st.want) {
      st.lieT -= dt;
      if (st.lieT <= 0 || busy || near < T.lie.wake) st.want = 0;
    } else {
      st.next -= dt * (night ? 6 : 1);
      if (st.next <= 0 && !walking && !busy && near > T.lie.wake + 1 && (an.v || 0) < 0.03) {
        st.want = 1; st.lieT = rand(...(night ? T.lie.nightLen : T.lie.dayLen)); st.next = rand(...T.lie.dayEvery); st.side = Math.random() < 0.5 ? -1 : 1;
      }
    }
    const spd = (st.want ? 1 : (near < T.lie.wake || busy ? 1.7 : 1)) / T.lie.D;
    st.lie = clamp(st.lie + (st.want ? dt : -dt) * spd, 0, 1);
    if (st.lie > 0) { an.hold = Math.max(an.hold || 0, 0.25); x.graze = 0; x.grazeT = Math.max(x.grazeT, 2); }
  }
  const u = st.lie, LT = T.lie;
  // передние колени подгибаются раньше задних; встаёт — сначала зад (обратный ход того же графика)
  const Lf = sio(clamp(u * 1.4, 0, 1)), Lb = sio(clamp(u * 1.4 - 0.4, 0, 1));
  an._lf = (Lf + Lb) / 2;
  let dy = 0;
  if (u > 0.001) {
    dy -= st.legH * LT.drop * (Lf * 0.5 + Lb * 0.5);
    if (body) { rotBoneW(body, pitchAx, (Lf - Lb) * 0.22); rotBoneW(body, F, LT.roll * st.side * Lb); }   // нос вниз, пока опускается перед; лёжа — чуть на боку
  }
  // --- овца: вдруг подпрыгнуть (иногда два-три раза подряд) ---
  if (k === 'sheep' && u < 0.01) {
    if (st.hop < 0) {
      st.hopNext -= dt;
      if (st.hopNext <= 0 && !walking && !busy) { st.hop = 0; st.hops = Math.random() < 0.45 ? 2 + (Math.random() < 0.4 ? 1 : 0) : 1; st.hopNext = rand(12, 35); }
    } else {
      st.hop += dt; const D = 0.42, kk = clamp(st.hop / D, 0, 1);
      if (kk < 1) { dy += Math.sin(kk * Math.PI) * 0.24; if (body) rotBoneW(body, pitchAx, -Math.sin(kk * Math.PI * 2) * 0.12); }
      else if (st.hop >= D + 0.1) { st.hops--; st.hop = st.hops > 0 ? 0 : -1; }   // приземлилась — следующий прыжок или хватит
    }
  }
  if (g.position.y !== dy) { g.position.y = dy; g.updateMatrixWorld(true); }
  // ноги лежащего: подогнуть
  if (u > 0.001) {
    for (const L of LEGN) {
      rotBoneW(boneOf(an, bone, L[0]), pitchAx, LT.fu * Lf); rotBoneW(boneOf(an, bone, L[1]), pitchAx, LT.fl * Lf);
      rotBoneW(boneOf(an, bone, L[2]), pitchAx, LT.bu * Lb); rotBoneW(boneOf(an, bone, L[3]), pitchAx, LT.bl * Lb);
    }
    const neck = boneOf(an, bone, 'Neck'); if (neck) rotBoneW(neck, pitchAx, -0.12 * Lb);
  }
  // --- свинья роется пятачком, когда «пасётся» ---
  if (k === 'pig' && x.grazeW > 0.5 && u < 0.01) {
    st.root += dt; const head = boneOf(an, bone, 'Head');
    if (head) { rotBoneW(head, pitchAx, Math.sin(st.root * 8.5) * 0.14 * x.grazeW); rotBoneW(head, UP, Math.sin(st.root * 4.3) * 0.16 * x.grazeW); }
    st.rootT -= dt;
    if (st.rootT <= 0 && head && near < 30) {
      st.rootT = rand(0.35, 0.8);
      _ap.setFromMatrixPosition(head.matrixWorld).addScaledVector(F, Math.max(an.hl * 0.35, 0.15)); _ap.y = 0.05;
      FX.soil(_ap, 2, 0.45);
    }
  }
  // --- отогнать мух: голова к боку или встряхнуть головой; хвост хлещет ---
  if (st.swat < 0) {
    st.swatNext -= dt;
    if (st.swatNext <= 0 && !walking && !busy && x.grazeW < 0.3 && (ENV ? (ENV.dayF ?? 1) > 0.3 : true)) {
      st.swat = 0; st.swatK = Math.random() < (k === 'sheep' ? 0.7 : 0.45) ? 1 : 0; st.swatS = Math.random() < 0.5 ? -1 : 1; st.swatNext = rand(6, 16); x.flickA = 1;
    }
  } else {
    st.swat += dt; const neck = boneOf(an, bone, 'Neck'), head = boneOf(an, bone, 'Head');
    if (st.swatK) {   // встряхнуть головой
      const D = 0.75, e = Math.sin(clamp(st.swat / D, 0, 1) * Math.PI);
      if (head) rotBoneW(head, F, Math.sin(st.swat * 28) * 0.32 * e);
      if (st.swat >= D) st.swat = -1;
    } else {          // мотнуть головой к боку
      const D = 1.1, t = st.swat, e = t < 0.28 ? sio(t / 0.28) : sio(clamp((D - t) / (D - 0.28), 0, 1));
      if (neck) rotBoneW(neck, UP, st.swatS * 0.5 * e * (1 - u * 0.5));
      if (head) { rotBoneW(head, UP, st.swatS * 0.38 * e); rotBoneW(head, pitchAx, 0.18 * e); }
      if (t >= D) st.swat = -1;
    }
  }
}

/* =================================================================
   5. ПТИЦЫ: стайка через поляну, кружащие над лесом, летучие мыши
   ================================================================= */
let birds = null;
function birdGeo() {
  // крылья из двух частей (кончик машет сильнее), туловище ромбиком, хвост веером; размах 1
  const p = [
    0, 0, 0.36, 0, 0.045, 0.05, 0, 0, -0.26, 0, -0.04, 0.05,          // туловище (вертикальный ромб)
    0, 0, 0.14, -0.26, 0, 0.06, -0.26, 0, -0.1, 0, 0, -0.1,           // левое крыло: внутренняя часть
    -0.26, 0, 0.06, -0.5, 0, -0.06, -0.26, 0, -0.1,                    // левое: кончик
    0, 0, 0.14, 0.26, 0, 0.06, 0.26, 0, -0.1, 0, 0, -0.1,             // правое
    0.26, 0, 0.06, 0.5, 0, -0.06, 0.26, 0, -0.1,
    0, 0, -0.2, -0.09, 0, -0.42, 0.09, 0, -0.42,                       // хвост
  ];
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 13, 12, 11, 14, 13, 15, 17, 16, 18, 19, 20];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx);
  return g;
}
function buildBirds(scene) {
  const NX = isTouch ? 6 : 9, NC = isTouch ? 2 : 4, NB = isTouch ? 2 : 3, N = NX + NC + NB;
  const geo = birdGeo();
  // на экземпляр: частота взмахов, доля планирования
  const fl = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const kind = i < NX ? 0 : i < NX + NC ? 1 : 2; fl[i * 2] = kind === 2 ? rand(15, 19) : kind === 1 ? rand(5, 6) : rand(8.5, 11); fl[i * 2 + 1] = kind === 1 ? 0.85 : kind === 0 ? 0.35 : 0; }
  geo.setAttribute('aFlap', new THREE.InstancedBufferAttribute(fl, 2));
  const U = { uTime: { value: 0 } };
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = 'uniform float uTime;\nattribute vec2 aFlap;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float id = float(gl_InstanceID);
      float glide = aFlap.y * smoothstep(-.2, .45, sin(uTime * .33 + id * 2.3));
      float fl = mix(sin(uTime * aFlap.x + id * 1.7) * .85 + .15, .1 + sin(uTime * 1.3 + id) * .05, glide);
      float ax = abs(transformed.x), sd = sign(transformed.x);
      float tip = max(ax - .26, 0.);
      transformed.y += sin(fl) * ax + sin(fl * 1.35) * tip * .6;
      transformed.x = sd * (ax * cos(fl) - tip * .15 * abs(sin(fl)));
      transformed.y += sin(uTime * aFlap.x + id * 1.7 + 1.6) * .03 * (1. - glide);   // тело чуть качается в такт`);
  };
  mat.customProgramCacheKey = () => 'alive-birds';
  const im = new THREE.InstancedMesh(geo, mat, N); im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false; im.name = 'alive_birds';
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const cBird = new THREE.Color('#2b2a2e'), cHawk = new THREE.Color('#3a2e26'), cBat = new THREE.Color('#141217');
  for (let i = 0; i < N; i++) im.setColorAt(i, i < NX ? cBird : i < NX + NC ? cHawk : cBat);
  scene.add(im);
  const flock = { on: false, t: 0, next: rand(8, 20), o: V(), d: V(), p: V(), h: 18, sp: 7.5, off: Array.from({ length: NX }, (_, i) => { const row = (i + 1) >> 1, s = i % 2 ? -1 : 1; return { r: row, s, ph: Math.random() * 6.28, dz: rand(-0.4, 0.4), dy: rand(-0.6, 0.6), sc: rand(0.85, 1.1) }; }) };
  const circ = { c: V(), to: V(), ch: 0, birds: Array.from({ length: NC }, (_, i) => ({ a: i / NC * 6.283 + rand(-0.3, 0.3), r: rand(9, 15), h: rand(24, 34), sp: rand(0.17, 0.25), ph: Math.random() * 6.28, sc: rand(1.5, 1.9) })) };
  const bats = Array.from({ length: NB }, (_, i) => ({ ph: i * 2.1 + Math.random(), px: 0, py: 0, pz: 0, sc: rand(0.32, 0.4) }));
  birds = { im, U, NX, NC, NB, N, flock, circ, bats, vis: { flock: 0, circ: 0, bats: 0 } };
  pickCircle(true);
}
// новое место над лесом: невидимых ставим сразу, видимые плавно перелетают туда (без скачка)
function pickCircle(jump) { const c = birds.circ, a = Math.random() * 6.283, d = rand(40, 58); c.to.set(Math.cos(a) * d, 0, Math.sin(a) * d); if (jump) c.c.copy(c.to); c.ch = rand(90, 200); }
const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _be = new THREE.Euler(0, 0, 0, 'YXZ'), _bs = V(), _bp = V(), _z = new THREE.Matrix4().makeScale(0, 0, 0);
function setBird(i, x, y, z, yaw, pitch, bank, s) { _be.set(pitch, yaw, bank); _bq.setFromEuler(_be); _bm.compose(_bp.set(x, y, z), _bq, _bs.setScalar(s)); birds.im.setMatrixAt(i, _bm); }
// куда смотреть герою, если птицы в небе перед ним (иначе null)
function birdLookPoint(r) {
  if (!birds) return null;
  const f = birds.flock, c = birds.circ; let p = null;
  if (f.on && f.t > 2 && f.t < f.dur - 6) p = f.p.clone().addScaledVector(f.d, f.sp * 2);
  else if (birds.vis.circ > 0.5) p = V(c.c.x, 28, c.c.z);
  if (!p) return null;
  const l = r.toL(p, _e);
  return l.z > 0 && Math.abs(Math.atan2(l.x, l.z)) < 0.9 ? p : null;
}
function updateBirds(dt, env) {
  const B = birds; if (!B) return;
  B.U.uTime.value = time;
  const h = env.hour ?? 12, rain = env.rainK > 0, focus = env.focus || C.camera.position, inside = !!env.inside;
  const day = !rain && !inside && h > 5.4 && h < 20.6, soar = !rain && !inside && h > 8 && h < 18.8;
  const bat = !rain && !inside && ((h > 19.9 && h < 23.6) || (h > 3.6 && h < 5.2));
  const f = B.flock;
  // стайка: раз в полминуты-минуту пролетает над поляной
  if (!f.on) {
    f.next -= dt;
    if (f.next <= 0 && day && T.on) {
      f.on = true; f.t = 0; const a = Math.random() * 6.283, lat = rand(-16, 16);
      f.d.set(Math.cos(a), 0, Math.sin(a)); f.h = rand(13, 22); f.sp = rand(6.5, 8.5); f.dur = 170 / f.sp;
      f.o.set(focus.x - f.d.x * 85 - f.d.z * lat, f.h, focus.z - f.d.z * 85 + f.d.x * lat);
    }
  }
  if (f.on) {
    f.t += dt; if (f.t > f.dur) { f.on = false; f.next = rand(...T.birds.every); }
    f.p.copy(f.o).addScaledVector(f.d, f.t * f.sp); f.p.y = f.h + Math.sin(f.t * 0.4) * 1.5;
    const yaw = Math.atan2(f.d.x, f.d.z);
    for (let i = 0; i < B.NX; i++) {
      const m = f.off[i], wob = Math.sin(time * 0.9 + m.ph);
      const bx = -f.d.x * (m.r * 1.7 + m.dz) + f.d.z * m.s * m.r * 1.35 + -f.d.z * wob * 0.35;
      const bz = -f.d.z * (m.r * 1.7 + m.dz) - f.d.x * m.s * m.r * 1.35 + f.d.x * wob * 0.35;
      setBird(i, f.p.x + bx, f.p.y + m.dy + Math.sin(time * 1.3 + m.ph) * 0.25, f.p.z + bz, yaw, Math.sin(time * 1.3 + m.ph + 1.6) * 0.08, wob * 0.15, m.sc * 0.95);
    }
  } else for (let i = 0; i < B.NX; i++) B.im.setMatrixAt(i, _z);
  // кружат над лесом (хищные птицы): днём; центр иногда переезжает
  B.vis.circ += ((soar && T.on ? 1 : 0) - B.vis.circ) * Math.min(1, dt * 0.5);
  const c = B.circ; c.ch -= dt; if (c.ch <= 0) pickCircle(B.vis.circ < 0.05);
  { const dx = c.to.x - c.c.x, dz = c.to.z - c.c.z, d = Math.hypot(dx, dz); if (d > 0.01) { const k = Math.min(1, dt * 1.2 / d); c.c.x += dx * k; c.c.z += dz * k; } }
  for (let j = 0; j < B.NC; j++) {
    const i = B.NX + j, b = c.birds[j];
    if (B.vis.circ < 0.02) { B.im.setMatrixAt(i, _z); continue; }
    b.a += dt * b.sp;
    const x = c.c.x + Math.cos(b.a) * b.r, z = c.c.z + Math.sin(b.a) * b.r, y = b.h + Math.sin(time * 0.21 + b.ph) * 2.5;
    // летит по касательной (против часовой), крен внутрь круга
    setBird(i, x, y, z, Math.atan2(-Math.sin(b.a), Math.cos(b.a)), 0, -0.38, b.sc * B.vis.circ);
  }
  // летучие мыши в сумерках: носятся у дома и над поляной
  B.vis.bats += ((bat && T.on ? 1 : 0) - B.vis.bats) * Math.min(1, dt * 0.6);
  for (let j = 0; j < B.NB; j++) {
    const i = B.NX + B.NC + j, b = B.bats[j];
    if (B.vis.bats < 0.02) { B.im.setMatrixAt(i, _z); continue; }
    const t = time * 0.85 + b.ph;
    const x = -5 + Math.sin(t * 0.9) * 8 + Math.sin(t * 2.7 + b.ph) * 1.6, z = -3 + Math.sin(t * 0.63 + b.ph * 1.3) * 7 + Math.cos(t * 3.1) * 1.2, y = 4.2 + Math.sin(t * 1.9 + b.ph) * 1.3;
    const vx = x - b.px, vz = z - b.pz; b.px = x; b.py = y; b.pz = z;
    setBird(i, x, y, z, Math.atan2(vx, vz), 0, Math.sin(t * 5) * 0.4, b.sc * B.vis.bats);
  }
  B.im.instanceMatrix.needsUpdate = true;
  B.im.visible = f.on || B.vis.circ > 0.02 || B.vis.bats > 0.02;
  // цвет: силуэты темнеют вместе с небом
  B.im.material.color.setScalar(0.55 + 0.45 * (env.dayF ?? 1));
}

/* =================================================================
   6. ПРУД: рыба выпрыгивает, круги по воде
   ================================================================= */
let pond = null;
const WATER_Y = 0.1;
function fishGeo() {
  const g = new THREE.OctahedronGeometry(0.5, 0); g.scale(0.11, 0.07, 0.24);   // туловище вдоль z
  const tail = new THREE.BufferGeometry(); tail.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.1, 0, 0.06, -0.2, 0, -0.06, -0.2], 3));
  const pos = [...(g.index ? g.toNonIndexed() : g).attributes.position.array, ...tail.attributes.position.array];
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.computeVertexNormals();
  return out;
}
function buildPond(scene) {
  const NR = isTouch ? 5 : 8;
  // мягкое кольцо-волна: текстура с гребнем у края и слабым вторым кругом внутри
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g2 = cv.getContext('2d');
  const gr = g2.createRadialGradient(64, 64, 0, 64, 64, 64);
  [[0, 0], [0.5, 0], [0.6, 0.12], [0.66, 0], [0.8, 0.15], [0.9, 1], [0.95, 0.35], [1, 0]].forEach(([o, a]) => gr.addColorStop(o, `rgba(255,255,255,${a})`));
  g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128);
  const rtex = new THREE.CanvasTexture(cv);
  const ring = new THREE.PlaneGeometry(2, 2); ring.rotateX(-Math.PI / 2);
  const rmat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: rtex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const rings = new THREE.InstancedMesh(ring, rmat, NR); rings.frustumCulled = false; rings.renderOrder = 2; rings.name = 'alive_rings';
  rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rings.setColorAt(0, new THREE.Color(0)); scene.add(rings);
  const fish = new THREE.Mesh(fishGeo(), new THREE.MeshStandardMaterial({ color: '#7d8c80', roughness: 0.4, metalness: 0.15, flatShading: true }));
  fish.visible = false; fish.castShadow = false; fish.name = 'alive_fish'; fish.userData.noSnow = true; scene.add(fish);   // [fix:core] noSnow: рыба без снега (seasons.js)
  pond = { rings, R: Array.from({ length: NR }, () => ({ t: 9, D: 1, x: 0, z: 0, s: 1, a: 0 })), ri: 0, fish, jump: null, next: rand(4, 10), ringNext: rand(1, 3) };
}
function addRing(x, z, s, a, D) { const r = pond.R[pond.ri]; pond.ri = (pond.ri + 1) % pond.R.length; Object.assign(r, { t: 0, D, x, z, s, a }); }
function pondPoint(m) { for (let k = 0; k < 12; k++) { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * pondR(a) * m; if (r > 0.3) return [POND.x + Math.cos(a) * r, POND.z + Math.sin(a) * r]; } return [POND.x, POND.z]; }
// [fix:core] зимой у берегов лёд (seasons.js: внутренний край не ближе 0,35 радиуса) — рыба и круги только в открытой середине
const openWater = (x, z) => Math.hypot(x - POND.x, z - POND.z) < 0.32 * pondR(Math.atan2(z - POND.z, x - POND.x));
const _rc = new THREE.Color(), _fpos = V();
function updatePond(dt, env) {
  const Pd = pond; if (!Pd) return;
  const cam = C.camera.position, far = Math.hypot(cam.x - POND.x, cam.z - POND.z) > 60 || env.inside;
  const h = env.hour ?? 12, light = 0.25 + 0.75 * (env.dayF ?? 1);
  // круги: изредка сами по себе (рыба клюёт у поверхности), чаще в сумерки
  if (!far && T.on) {
    Pd.ringNext -= dt * (1 + smooth(17, 20, h) * (1 - smooth(22, 23, h)) + smooth(4.5, 6, h) * (1 - smooth(8, 9.5, h)));
    if (Pd.ringNext <= 0) { Pd.ringNext = rand(...T.fish.ring); const [x, z] = pondPoint(env.snow > 0.5 ? 0.3 : 0.8); addRing(x, z, rand(0.5, 0.8), 0.35, rand(1.6, 2.2)); if (Math.random() < 0.5) addRing(x, z, rand(0.25, 0.4), 0.3, 1.4); }
    // рыба выпрыгивает: днём реже, на заре и вечером чаще
    if (!Pd.jump) {
      Pd.next -= dt * (0.6 + smooth(17, 20, h) * 1.2 + smooth(4.5, 6, h) * (1 - smooth(8, 9.5, h)) * 1.2);
      if (Pd.next <= 0) {
        Pd.next = rand(...T.fish.every);
        const ice = env.snow > 0.5;   // [fix:core] зимой — в полынье: начало и конец прыжка в открытой воде
        let [x, z] = pondPoint(ice ? 0.3 : 0.62), a = Math.random() * 6.283, len = rand(0.5, 0.95);
        for (let k = 0; ice && k < 12 && !openWater(x + Math.cos(a) * len, z + Math.sin(a) * len); k++) { a = Math.atan2(POND.z - z, POND.x - x) + rand(-1, 1); len = rand(0.3, 0.6); }
        const x2 = x + Math.cos(a) * len, z2 = z + Math.sin(a) * len;
        Pd.jump = { t: 0, D: rand(0.5, 0.7), x, z, x2, z2, h: rand(0.22, 0.42), sc: rand(0.8, 1.25), yaw: Math.atan2(x2 - x, z2 - z), out: false, inn: false };
      }
    }
  }
  const J = Pd.jump;
  if (J) {
    J.t += dt; const k = clamp(J.t / J.D, 0, 1);
    if (!J.out) { J.out = true; addRing(J.x, J.z, 0.55, 0.5, 1.6); _fpos.set(J.x, WATER_Y + 0.02, J.z); FX.splash(_fpos, 6, '#d8eef6'); }
    const x = J.x + (J.x2 - J.x) * k, z = J.z + (J.z2 - J.z) * k, y = WATER_Y - 0.05 + Math.sin(k * Math.PI) * J.h;
    Pd.fish.visible = k > 0.03 && k < 0.97; Pd.fish.position.set(x, y, z);
    Pd.fish.rotation.set(-Math.cos(k * Math.PI) * 0.9, J.yaw + Math.sin(J.t * 30) * 0.2, 0, 'YXZ');   // нос вверх → вниз, хвост бьёт
    Pd.fish.scale.setScalar(J.sc);
    if (Math.random() < dt * 25) { _fpos.copy(Pd.fish.position); FX.drop(_fpos, V(rand(-0.3, 0.3), rand(-0.2, 0.4), rand(-0.3, 0.3)), '#d8eef6', 0.014, WATER_Y, { life: 0.5 }); }   // капли с хвоста
    if (k >= 1 && !J.inn) {
      J.inn = true; addRing(J.x2, J.z2, 0.8, 0.6, 2); addRing(J.x2, J.z2, 0.4, 0.45, 1.5); _fpos.set(J.x2, WATER_Y + 0.02, J.z2); FX.splash(_fpos, 9, '#d8eef6');
      if (C.sfx && C.mode === 'play' && Math.hypot(cam.x - J.x2, cam.z - J.z2) < 22) C.sfx('plop', 0.35, { x: J.x2, y: 0.2, z: J.z2 });
      Pd.fish.visible = false; Pd.jump = null;
    }
  }
  // кольца
  let any = false;
  for (let i = 0; i < Pd.R.length; i++) {
    const r = Pd.R[i]; r.t += dt; const k = r.t / r.D;
    if (k >= 1) { Pd.rings.setMatrixAt(i, _z); continue; }
    any = true; const s = r.s * (0.12 + Math.sqrt(k) * 0.88);
    _bm.makeScale(s, 1, s).setPosition(r.x, WATER_Y + 0.035, r.z); Pd.rings.setMatrixAt(i, _bm);
    Pd.rings.setColorAt(i, _rc.setRGB(0.75, 0.88, 0.95).multiplyScalar(r.a * (1 - k) * (1 - k) * light));
  }
  Pd.rings.visible = any; Pd.rings.instanceMatrix.needsUpdate = true; if (Pd.rings.instanceColor) Pd.rings.instanceColor.needsUpdate = true;
}

/* =================================================================
   7. ОКНА НОЧЬЮ: ореол у стекла и тёплый отсвет на земле
   ================================================================= */
let wins = null;
function buildWindows(scene) {
  let house = null; scene.traverse(o => { const c = o.children && o.children[0]; if (!house && o.isGroup && c && c.name === 'House_1') house = o; });
  if (!house) return;
  let win = null; house.updateMatrixWorld(true);
  house.traverse(m => { if (!win && m.isMesh && /^Windows/.test([].concat(m.material)[0].name) && m.geometry.index) win = m; });
  if (!win) return;
  // окна — кучки треугольников с одной нормалью
  const P = win.geometry.attributes.position, I = win.geometry.index.array, M = win.matrixWorld, cl = [];
  const a = V(), b = V(), c = V(), n = V(), m = V();
  for (let i = 0; i < I.length; i += 3) {
    a.fromBufferAttribute(P, I[i]).applyMatrix4(M); b.fromBufferAttribute(P, I[i + 1]).applyMatrix4(M); c.fromBufferAttribute(P, I[i + 2]).applyMatrix4(M);
    n.subVectors(b, a).cross(m.subVectors(c, a)); const ar = n.length() / 2; if (ar < 1e-5) continue; n.normalize();
    m.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    let f = cl.find(k => k.c.distanceTo(m) < 0.9 && k.n.dot(n) > 0.8);
    if (!f) { f = { c: m.clone(), n: n.clone(), k: 0, mn: m.clone(), mx: m.clone() }; cl.push(f); }
    f.c.multiplyScalar(f.k).add(m).multiplyScalar(1 / (f.k + 1)); f.k++; f.mn.min(m); f.mx.max(m);
  }
  if (!cl.length) return;
  // ореолы: точки с мягким пятном (одна отрисовка)
  const hp = [], hs = [];
  for (const w of cl) { hp.push(w.c.x + w.n.x * 0.12, w.c.y + w.n.y * 0.12, w.c.z + w.n.z * 0.12); hs.push(Math.max(1.6, (w.mx.y - w.mn.y) * 3.4)); }
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute('size', new THREE.Float32BufferAttribute(hs, 1));
  const U = { uOp: { value: 0 }, uScale: { value: 600 }, uCol: { value: new THREE.Color('#ffb25e') } };
  const halo = new THREE.Points(hg, new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float size; uniform float uScale; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_PointSize = size * uScale / max(-mv.z, .5); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uOp; uniform vec3 uCol; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = exp(-r * r * 4.5) * (1. - smoothstep(.75, 1., r)); gl_FragColor = vec4(uCol * a * uOp, 1.); }`,
  }));
  halo.frustumCulled = false; halo.renderOrder = 6; halo.name = 'alive_winhalo'; scene.add(halo);
  // отсвет на земле: вытянутое пятно перед каждым окном (свет падает сверху наискосок)
  const gp = [], guv = [], gi = [];
  for (const w of cl) {
    if (Math.abs(w.n.y) > 0.5) continue;
    const nx = w.n.x, nz = w.n.z, tx = -nz, tz = nx, dist = clamp(w.c.y * 0.55, 1.6, 4.2), len = clamp(w.c.y * 0.5, 1.6, 3.6), wid = Math.max(w.mx.x - w.mn.x, w.mx.z - w.mn.z, 0.4) * 2.6 + 0.6;
    const cx = w.c.x + nx * dist, cz = w.c.z + nz * dist, base = gp.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const s = (u - 0.5) * wid * (1 + v * 0.5), l = (v - 0.5) * len;
      gp.push(cx + tx * s + nx * l, 0.035, cz + tz * s + nz * l); guv.push(u, v);
    }
    gi.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  let pool = null;
  if (gi.length) {
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(guv, 2)); gg.setIndex(gi);
    pool = new THREE.Mesh(gg, new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float uOp; uniform vec3 uCol; varying vec2 vUv;
        void main(){ float x = abs(vUv.x - .5) * 2., y = abs(vUv.y - .5) * 2.;
          float a = (1. - smoothstep(.35, 1., x)) * (1. - smoothstep(.3, 1., y));
          float bars = .82 + .18 * smoothstep(.04, .1, abs(vUv.x - .5));   // тень от переплёта
          gl_FragColor = vec4(uCol * a * bars * uOp * .3, 1.); }`,
    }));
    pool.frustumCulled = false; pool.renderOrder = 2; pool.name = 'alive_winpool'; scene.add(pool);
  }
  wins = { halo, pool, U, hk: 0 };
}
function updateWindows(dt, env) {
  if (!wins) return;
  const n = smooth(0.15, 0.8, env.night || 0) * (T.on ? 1 : 0), on = n > 0.01 && !env.inside;
  wins.halo.visible = on; if (wins.pool) wins.pool.visible = on;
  if (!on) return;
  // камин топится (ENV.hearth) — окна ярче и чуть мерцают; не топится — ровный тусклый свет
  wins.hk += ((env.hearth ? 1 : 0) - wins.hk) * Math.min(1, dt * 1.5);
  const fl = 1 + (Math.sin(time * 2.3) * 0.04 + Math.sin(time * 5.1) * 0.025) * wins.hk;
  wins.U.uOp.value = n * 0.42 * (0.55 + 0.45 * wins.hk) * fl * (env.rainK > 0 ? 1.15 : 1);
  wins.U.uScale.value = C.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(C.camera.fov) / 2));
}

/* =================================================================
   8. ОБЛАКА: разные формы с тенью снизу, медленно дышат
   ================================================================= */
let clouds = null;
function cloudTex(seed) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  let s = seed; const R = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const blobs = 14 + (R() * 14 | 0), flat = 0.5 + R() * 0.5, span = 120 + R() * 90, x0 = 128 - span / 2;
  for (let pass = 0; pass < 2; pass++) {
    s = seed;   // те же клубы: первый проход — тень, второй — светлые верхушки
    for (let i = 0; i < blobs; i++) {
      const u = R(), x = x0 + u * span, arc = Math.sin(u * Math.PI), y = 88 - arc * 40 * (0.4 + R() * 0.6) * flat, r = 12 + R() * 24 * (0.5 + arc);
      const gr = g.createRadialGradient(x, y - (pass ? 5 : 0), 0, x, y, r);
      if (pass) { gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
      else { gr.addColorStop(0, 'rgba(178,186,204,0.9)'); gr.addColorStop(0.6, 'rgba(178,186,204,0.45)'); gr.addColorStop(1, 'rgba(178,186,204,0)'); }
      g.fillStyle = gr; g.beginPath(); g.arc(x, y + (pass ? -4 : 3), r, 0, 6.283); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function buildClouds(scene) {
  // облака мира (world.js): группа плоскостей без тумана и с renderOrder −0.5
  let grp = null;
  for (const o of scene.children) if (o.isGroup && o.children.length > 6 && o.children.every(m => m.isMesh && m.geometry.type === 'PlaneGeometry' && m.material.map && m.material.fog === false && m.renderOrder === -0.5)) { grp = o; break; }
  if (!grp) return;
  const base = grp.children[0].material, mats = [base];
  for (let i = 0; i < 3; i++) { const m = base.clone(); m.map = cloudTex(1000 + i * 7919); mats.push(m); }
  const list = grp.children.map((m, i) => { m.material = mats[i % mats.length]; return { m, s0: m.scale.clone(), ph: Math.random() * 6.28, sp: rand(0.025, 0.05), fx: Math.random() < 0.5 ? -1 : 1 }; });
  clouds = { base, mats, list };
}
function updateClouds() {
  if (!clouds) return;
  for (let i = 1; i < clouds.mats.length; i++) { clouds.mats[i].color.copy(clouds.base.color); clouds.mats[i].opacity = clouds.base.opacity; }
  for (const c of clouds.list) { const b = Math.sin(time * c.sp + c.ph); c.m.scale.set(c.s0.x * (1 + b * 0.07) * c.fx, c.s0.y * (1 - b * 0.05 + Math.sin(time * c.sp * 1.7 + c.ph) * 0.04), 1); }
}

/* =================================================================
   сборка и кадр
   ================================================================= */
export function initAlive(ctx) {
  C = ctx;
  setLifeHooks(poseHook, animalHook);
  // шаги: оборачиваем уже назначенный обработчик (звук в game.js)
  const PL = CH.playerInternals(), prev = PL.onStep;
  CH.onFootstep((foot, gait) => { if (prev) prev(foot, gait); footstep(foot, gait); });
  buildBirds(ctx.scene); buildPond(ctx.scene); buildWindows(ctx.scene); buildClouds(ctx.scene);
  if (typeof window !== 'undefined') window.__alive = { T, get birds() { return birds; }, get pond() { return pond; }, get wins() { return wins; }, HS, GS, PUSH, PUSH_BOX, get wet() { return wet; }, set wet(v) { wet = v; }, footstep,
    bench(n = 600) { const t0 = performance.now(); for (let i = 0; i < n; i++) update(1 / 60, ENV); return (performance.now() - t0) / n; },   // мс на кадр (птицы, рыба, окна, трава)
    flock() { if (birds) { birds.flock.next = 0; birds.flock.on = false; } }, jump() { if (pond) pond.next = 0; }, gest(k) { GS.next = 0; GS.last = ''; forceGest = k; }, lie(on = true) { for (const an of C.animals) if (an._life) { const s = an._life; s.want = on ? 1 : 0; s.lieT = on ? 60 : 0; s.side = s.side || 1; s.next = on ? 999 : rand(...T.lie.dayEvery); } } };
}
export function update(dt, env) {
  if (!C) return;
  ENV = env; time += dt;
  updateWet(env); updatePush(dt);
  updateBirds(dt, env); updatePond(dt, env); updateWindows(dt, env); updateClouds();
}
