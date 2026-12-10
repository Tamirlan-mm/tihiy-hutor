import * as THREE from 'three';
import * as CH from './character.js';
import * as FX from './actionfx.js';
import * as PR from './props.js';
import { makeMeal } from './meals.js';

/* =================================================================
   Слой действий героя. Клип библиотеки даёт основу (стойка, присед,
   дыхание), а здесь поверх него по ключам строится само движение:
   наклон корпуса, взгляд, руки через IK к точкам хвата реквизита.
   Реквизит живёт в мире (а не в кулаке) — его траекторию задаём
   сами, а кисти «приклеиваются» к рукояти. Так хват всегда точный.
   ================================================================= */
let G = null;          // контекст игры (scene, make, bedPos, ...)
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const rand = (a, b) => a + Math.random() * (b - a);

/* ---------- кривые ---------- */
export const EASE = {
  lin: t => t,
  io: t => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t),
  sio: t => 0.5 - 0.5 * Math.cos(Math.PI * t),
  in: t => t * t, in3: t => t * t * t,
  out: t => 1 - (1 - t) * (1 - t), out3: t => 1 - Math.pow(1 - t, 3),
  back: t => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  hold: () => 0,
};
// ключи: [[время, значение(число|массив), кривая подхода]]; возвращает значение в момент t
export function key(keys, t, out) {
  if (t <= keys[0][0]) return copyV(keys[0][1], out);
  for (let i = 1; i < keys.length; i++) {
    const k1 = keys[i]; if (t > k1[0]) continue;
    const k0 = keys[i - 1], u = (t - k0[0]) / Math.max(1e-6, k1[0] - k0[0]), e = (EASE[k1[2] || 'sio'])(u);
    return mixV(k0[1], k1[1], e, out);
  }
  return copyV(keys[keys.length - 1][1], out);
}
function copyV(a, out) { if (typeof a === 'number') return a; out = out || []; for (let i = 0; i < a.length; i++) out[i] = a[i]; return out; }
function mixV(a, b, e, out) { if (typeof a === 'number') return a + (b - a) * e; out = out || []; for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * e; return out; }

/* ---------- скелет игрока: наклоны и IK ---------- */
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _t = V(), _n = V(), _m4 = new THREE.Matrix4();
const BONES = ['Body', 'Hips', 'Abdomen', 'Torso', 'Neck', 'Head', 'ShoulderL', 'ShoulderR', 'UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'FistL', 'FistR', 'FistL_end', 'FistR_end'];
class Rig {
  constructor(inst) {
    this.i = inst; this.b = {};
    for (const n of BONES) this.b[n] = inst.obj.getObjectByName(n);
    this.o = V(); this.yaw = 0; this.cs = 1; this.sn = 0;
  }
  frame() { const g = this.i.g; this.o.copy(g.position); this.yaw = g.rotation.y; this.cs = Math.cos(this.yaw); this.sn = Math.sin(this.yaw); g.updateMatrixWorld(true); }
  // в начале кадра: если микшер не переписал кость (неподвижная дорожка) — вернуть его значение
  begin() { for (const n of BONES) { const b = this.b[n]; if (b) baseOf(b); } this.i.g.updateMatrixWorld(true); }
  seal() { for (const n of BONES) { const b = this.b[n]; if (b) (b.userData.set || (b.userData.set = new THREE.Quaternion())).copy(b.quaternion); } }
  // локальные координаты персонажа: x — вправо, y — вверх, z — вперёд
  W(x, y, z, out = V()) { return out.set(this.o.x - this.cs * x + this.sn * z, this.o.y + y, this.o.z + this.sn * x + this.cs * z); }
  dirW(x, y, z, out = V()) { return out.set(-this.cs * x + this.sn * z, y, this.sn * x + this.cs * z); }
  toL(p, out = V()) { const dx = p.x - this.o.x, dz = p.z - this.o.z; return out.set(-this.cs * dx + this.sn * dz, p.y - this.o.y, this.sn * dx + this.cs * dz); }
  get right() { return this.dirW(1, 0, 0, V()); }
  pos(n, out = V()) { return out.setFromMatrixPosition(this.b[n].matrixWorld); }
  // повернуть кость в мировой системе: Δ·Q
  rotW(bone, dq) {
    bone.parent.getWorldQuaternion(_q2);
    bone.getWorldQuaternion(_q3);
    _q3.premultiply(dq);
    bone.quaternion.copy(_q2.invert().multiply(_q3));
    bone.updateMatrixWorld(true);
  }
  setWorldQ(bone, q, w = 1) {
    bone.parent.getWorldQuaternion(_q2); bone.getWorldQuaternion(_q3);
    _q3.slerp(q, w); bone.quaternion.copy(_q2.invert().multiply(_q3)); bone.updateMatrixWorld(true);
  }
  // наклоны корпуса (рад): lean — вперёд, twist — влево, side — вправо
  spine(lean, twist, side, w = 1) {
    if (!w) return;
    const L = this.dirW(-1, 0, 0, _a), U = _b.set(0, 1, 0), F = this.dirW(0, 0, 1, _c);
    const parts = [['Hips', 0.25], ['Abdomen', 0.35], ['Torso', 0.4]];
    for (const [n, k] of parts) {
      _q.setFromAxisAngle(L, lean * k * w);
      if (twist) _q.multiply(_qi.setFromAxisAngle(U, twist * k * w));
      if (side) _q.multiply(_qi.setFromAxisAngle(F, side * k * w));
      this.rotW(this.b[n], _q);
    }
  }
  // голова смотрит на точку (доля w); шея берёт треть поворота
  look(p, w = 1, maxAng = 1.0) {
    if (!p || w <= 0) return;
    for (const [n, k] of [['Neck', 0.4], ['Head', 1]]) {
      const hp = this.pos('Head', _a), want = _b.copy(p).sub(hp).normalize();
      const cur = _c.copy(this.faceFwd).applyQuaternion(this.b.Head.getWorldQuaternion(_q2)).normalize();
      const ang = Math.acos(clamp(cur.dot(want), -1, 1)); if (ang < 1e-3) continue;
      const lim = Math.min(ang, maxAng) / ang;
      _q.setFromUnitVectors(cur, want); _q.slerp(_qi.identity(), 1 - clamp(w * k * lim * (n === 'Neck' ? 1 : 0.6), 0, 1));
      this.rotW(this.b[n], _q);
    }
  }
  // IK двух звеньев: запястье в точку T (мировые), локоть тянется к pole
  ik(side, T, pole, w = 1) {
    if (w <= 0) return;
    const U = this.b['UpperArm' + side], Lo = this.b['LowerArm' + side], F = this.b['Fist' + side];
    const A = this.pos('UpperArm' + side, _a), B = this.pos('LowerArm' + side, _b), C = this.pos('Fist' + side, _c);
    const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
    const tgt = _t.copy(T); const dv = _d.copy(tgt).sub(A); let dist = dv.length();
    const mx = (l1 + l2) * 0.999, mn = Math.abs(l1 - l2) + 1e-4;
    if (dist > mx) { dv.multiplyScalar(mx / dist); dist = mx; tgt.copy(A).add(dv); }
    if (dist < mn) { dv.multiplyScalar(mn / Math.max(dist, 1e-5)); dist = mn; tgt.copy(A).add(dv); }
    const dir = dv.normalize();
    const pl = _n.copy(pole).sub(A); pl.addScaledVector(dir, -pl.dot(dir));
    if (pl.lengthSq() < 1e-8) pl.set(0, -1, 0).addScaledVector(dir, -dir.y); pl.normalize();
    const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const E = _e.copy(A).addScaledVector(dir, a).addScaledVector(pl, h);
    // плечо
    _q.setFromUnitVectors(B.sub(A).normalize(), E.clone().sub(A).normalize());
    _q.slerp(_qi.identity(), 1 - w); this.rotW(U, _q);
    // предплечье
    const B2 = this.pos('LowerArm' + side, _b), C2 = this.pos('Fist' + side, _c);
    const tw = _d.copy(A).addScaledVector(tgt.clone().sub(A), 1);   // цель (с учётом обрезки по длине)
    const want = _a.copy(tw).sub(B2).normalize();
    _q.setFromUnitVectors(C2.sub(B2).normalize(), want);
    _q.slerp(_qi.identity(), 1 - w); this.rotW(Lo, _q);
    void F;
  }
  // кисть: «пальцы» (ось Y кости) вдоль fingers, ось хвата (gripAxis кости) вдоль рукояти axis
  hand(side, fingers, axis, w = 1) {
    if (w <= 0) return;
    const y = _a.copy(fingers).normalize(), z = _b.copy(axis); z.addScaledVector(y, -z.dot(y)).normalize();
    const x = _c.crossVectors(y, z);
    _m4.makeBasis(x, y, z); _q.setFromRotationMatrix(_m4);
    _q.multiply(this.gripFix);             // поправка: какая ось кулака идёт вдоль рукояти
    this.setWorldQ(this.b['Fist' + side], _q, w);
  }
}

// тот же скелет с IK рук и поворотом головы — для других персонажей (соседи, гармонист: npc.js)
export function makeRig(inst) { const r = new Rig(inst); calibrate(r); return r; }

/* ---------- состояние слоя ---------- */
let rig = null, rigInst = null;
// дополнительный клип-основа поверх текущего (присесть, согнуть колени): вес w, 0 — убрать
const mixes = new Map();
function mixClip(name, w) {
  const a = CH.action(rig.i, name); if (!a) return;
  if (w > 0.002) { if (!mixes.has(name)) { a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.play(); mixes.set(name, a); } a.enabled = true; a.setEffectiveWeight(w); }
  else if (mixes.has(name)) { a.stop(); mixes.delete(name); }
}
function clearMixes() { for (const a of mixes.values()) a.stop(); mixes.clear(); }
const pose = { w: 0 };
function ensureRig(PL) {
  if (rigInst !== PL.inst) {
    rigInst = PL.inst; rig = new Rig(PL.inst);
    calibrate(rig);
  }
  return rig;
}
// по позе покоя узнаём, куда у кости головы «лицо», и как повернуть кулак, чтобы рукоять шла сквозь него
function calibrate(r) {
  const inst = r.i, saved = inst.obj.position.clone();
  r.frame();
  const hq = r.b.Head.getWorldQuaternion(new THREE.Quaternion());
  r.faceFwd = r.dirW(0, 0, 1).applyQuaternion(hq.clone().invert()).normalize();
  // у кулака: ось Y — к костяшкам; ось хвата — та, что в позе покоя смотрит вперёд (большой палец)
  const fq = r.b.FistR.getWorldQuaternion(new THREE.Quaternion());
  const ax = { x: V(1, 0, 0).applyQuaternion(fq), z: V(0, 0, 1).applyQuaternion(fq) };
  const f = r.dirW(0, 0, 1);
  const kx = ax.x.dot(f), kz = ax.z.dot(f);
  // hand(): строим базис (x, y=пальцы, z=рукоять). Если ось хвата у кости — X, переставляем
  r.gripFix = Math.abs(kz) >= Math.abs(kx) ? new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), kz >= 0 ? 0 : Math.PI)
    : new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), kx >= 0 ? -Math.PI / 2 : Math.PI / 2);
  inst.obj.position.copy(saved);
}

/* ---------- сценарии ---------- */
const SCRIPTS = {}, CAN = {};
let cur = null;        // текущий сценарий
let lookT = null, lookW = 0;    // взгляд на цель вне действий
export const layer = {
  can(kind, opts) { return !!SCRIPTS[kind] && (!CAN[kind] || CAN[kind](opts || {})); },
  start(kind, act, opts) {
    const PL = CH.playerInternals(); ensureRig(PL);
    if (cur && cur.stop) cur.stop(true);
    const S = SCRIPTS[kind]; if (!S) { cur = null; return null; }
    rig.frame();
    cur = S(act, opts || {}, rig) || null;
    if (cur) { cur.kind = kind; cur.t = 0; cur.ownProps = true; cur.end = silent => { if (cur && cur.stop) cur.stop(silent); cur = null; }; }
    return cur;
  },
  update(dt, PL) {
    if (!PL.inst) return;
    const r = ensureRig(PL); r.begin(); r.frame();
    if (meal && PL.mode !== 'sit' && meal.t > 0.5) endMeal();   // встал из-за стола — посуду убираем
    if (cur && PL.mode === 'action') { cur.t += dt; cur.update(dt, r, cur.t); }
    else if (meal && PL.mode === 'sit') { meal.t += dt; meal.s.update(dt, r, meal.t); }
    else idleLook(dt, r, PL);
    if (POSE_HOOK) POSE_HOOK(dt, r, PL);   // [gfx] позы ожидания и наклоны на ходу (alive.js)
    r.seal();
    FX.update(dt, G && G.camera);
    for (let i = loose.length - 1; i >= 0; i--) if (loose[i](dt) === false) loose.splice(i, 1);
  },
};
// [gfx] крючки живости (alive.js): движения героя и животных поверх готовых
let POSE_HOOK = null, ANIMAL_HOOK = null;
export function setLifeHooks(pose, animal) { POSE_HOOK = pose; ANIMAL_HOOK = animal; }
// ужин за столом (meals.js): идёт, пока герой сидит
let meal = null;
export function startMeal(id, at, face, onEnd) { endMeal(); meal = { s: makeMeal(id, at, face, world), t: 0, onEnd }; }
export function endMeal() { if (!meal) return; const m = meal; meal = null; m.s.stop(); if (m.onEnd) m.onEnd(); }
// независимые «хвосты» анимаций (полено улетает в поленницу уже после действия)
const loose = [];
export const after = fn => loose.push(fn);

// вне действий: голова слегка поворачивается к ближайшей вещи, с которой можно что-то сделать
let around = 0;
function idleLook(dt, r, PL) {
  let want = PL.mode === 'loco' && G && G.target ? G.target() : null;
  // долго стоим без дела — неторопливо оглядываемся по сторонам
  if (!want && PL.mode === 'loco' && PL.idleT > 4 && !PL.variant) {
    around += dt; const a = Math.sin(around * 0.55) * 0.95 * Math.min(1, (PL.idleT - 4) / 1.5), up = Math.sin(around * 0.31) * 0.15;
    const f = r.dirW(Math.sin(a), 0, Math.cos(a)); want = { x: r.o.x + f.x * 3, y: 1.35 + up * 3, z: r.o.z + f.z * 3 };
  } else around = 0;
  lookW += ((want ? 0.55 : 0) - lookW) * Math.min(1, dt * 4);
  if (want) { lookT = lookT || V(); lookT.lerp(_e.set(want.x, want.y ?? 0.6, want.z), lookT.lengthSq() ? Math.min(1, dt * 6) : 1); }
  if (lookT && lookW > 0.01) {
    // только если цель перед героем (не выворачиваем шею)
    const l = r.toL(lookT, _d); const ang = Math.atan2(l.x, l.z);
    const k = lookW * clamp(1 - (Math.abs(ang) - 1.1) / 0.5, 0, 1);
    if (k > 0.01) r.look(lookT, k);
  }
}

/* ---------- инициализация ---------- */
export function initActions(ctx) {
  G = ctx; window.__AC = { TUNE, FX, layer, rotBoneW, bone };
  FX.init(ctx.scene);
  CH.setActionLayer(layer);
  ctx.scene.add(world);
  setupChop(); setupWell();
  FX.setPixelScale(ctx.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov / 2))));
}
export function resize(h) { if (G) FX.setPixelScale(h / (2 * Math.tan(THREE.MathUtils.degToRad(G.camera.fov / 2)))); }
const world = new THREE.Group(); world.name = 'actions';
// внешние сценарии (critters.js: куры, утки, пчёлы): addScript(kind, (act, opts, r, H) => сценарий, can(opts)) — как SCRIPTS выше; H — помощники слоя
const HELP = { key, EASE, mixClip, clearMixes, world, after, FX, PR };
export function addScript(kind, fn, can) { SCRIPTS[kind] = (act, opts, r) => fn(act, opts, r, HELP); if (can) CAN[kind] = can; }

/* =================================================================
   ДРОВА: топор в колоде → вынуть → поставить полено → замах над
   правым плечом → быстрый удар → полено раскалывается, щепки →
   топор остаётся в колоде, половинки улетают в поленницу
   ================================================================= */
let AXE = null, CHOP = null;
const axeRest = { p: V(), q: new THREE.Quaternion() };
function setupChop() {
  CHOP = G.CHOP; if (!CHOP) return;
  AXE = PR.axe(); world.add(AXE);
  // прячем топор из пака, ставим свой: лезвие в срезе колоды, рукоять вверх-наружу
  G.scene.traverse(o => { const c = o.children && o.children[0]; if (o.isGroup && c && /^Axe/.test(c.name) && Math.hypot(o.position.x - CHOP.x, o.position.z - CHOP.z) < 1.6) { o.visible = false; o.userData.replaced = true; } });
  const dirOut = V(1, 0, 0.35).normalize();   // в сторону тропинки
  placeAxeEmbedded(V(CHOP.x + 0.08, 0.47, CHOP.z + 0.03), dirOut, 0.62);
  // колода: подходим ближе (у чиби короткие руки)
  for (const c of G.colliders) if (Math.abs(c.x - CHOP.x) < 1e-3 && Math.abs(c.z - CHOP.z) < 1e-3) c.r = 0.34;
  const it = G.inter.find(i => i.id === 'chop');
  if (it) it.spot = (px, pz) => { const dx = px - CHOP.x, dz = pz - CHOP.z, l = Math.hypot(dx, dz) || 1, R = 0.74; return { x: CHOP.x + dx / l * R, z: CHOP.z + dz / l * R, fx: CHOP.x, fz: CHOP.z }; };
}
// топор воткнут в срез: точка кромки p, рукоять наклонена от вертикали к dirOut на угол tilt
function placeAxeEmbedded(p, dirOut, tilt) {
  // так же, как топор остаётся после удара (axeFromEdge с phi = −0.95): ось модели +Y (от торца к голове)
  // смотрит вниз в колоду, торец рукояти — вверх к тропинке, лезвие уходит в срез
  void tilt; const phi = -0.95, fwd = V().copy(dirOut).negate();
  const hd = V().copy(fwd).multiplyScalar(Math.cos(phi)).add(V(0, Math.sin(phi), 0)).normalize();
  const ed = V(0, -Math.cos(phi), 0).addScaledVector(fwd, Math.sin(phi));
  setAxe(AXE, p, hd, ed, 0);
  axeRest.p.copy(AXE.position); axeRest.q.copy(AXE.quaternion);
}
// поставить топор так, чтобы кромка была в точке p (с заглублением dig), рукоять вдоль up, лезвие вдоль edge
function setAxe(ax, p, up, edgeDir, dig = 0) {
  const y = _a.copy(up).normalize(), z = _b.copy(edgeDir); z.addScaledVector(y, -z.dot(y)).normalize(); const x = _c.crossVectors(y, z);
  ax.quaternion.setFromRotationMatrix(_m4.makeBasis(x, y, z));
  const e = ax.userData.edge; // кромка в системе топора
  ax.position.copy(p).addScaledVector(z, dig).sub(_d.copy(e).applyQuaternion(ax.quaternion));
}
// точка на рукояти топора (s — от торца, м) в мировых
const axePt = (s, out = V()) => out.set(0, s, 0).applyQuaternion(AXE.quaternion).add(AXE.position);

// топор в руках: середина хвата M (лок.), направление рукояти h (лок., к лезвию); лезвие смотрит на точку aim (мировые)
function axeInHands(r, M, h, aim) {
  const hd = r.dirW(h[0], h[1], h[2], V()).normalize();
  const ud = AXE.userData, mid = (ud.gripL + ud.gripR) / 2;
  const head = r.W(M[0], M[1], M[2]).addScaledVector(hd, ud.edge.y - mid);
  const ed = V().copy(aim).sub(head);
  const y = hd, z = ed.addScaledVector(y, -ed.dot(y)).normalize(), x = V().crossVectors(y, z);
  AXE.quaternion.setFromRotationMatrix(_m4.makeBasis(x, y, z));
  AXE.position.copy(r.W(M[0], M[1], M[2])).addScaledVector(y, -mid);
}

// топор по кромке: кромка в точке E (мировые), рукоять — угол phi от горизонта вперёд, yaw — вбок (лок. система героя)
function axeFromEdge(r, E, phi, yaw = 0) {
  const hd = r.dirW(Math.sin(yaw) * Math.cos(phi), Math.sin(phi), Math.cos(yaw) * Math.cos(phi), V()).normalize();
  const ed = r.dirW(Math.sin(yaw) * Math.sin(phi), -Math.cos(phi), Math.cos(yaw) * Math.sin(phi), V());
  setAxe(AXE, E, hd, ed, 0);
}

CAN.chop = () => !!AXE;
SCRIPTS.chop = (act, opts, r) => {
  if (!AXE) return null;
  const D = act.D, c = V(CHOP.x, 0.5, CHOP.z);
  const logObj = PR.log(0.1, 0.3); world.add(logObj); logObj.visible = false;
  const lc = r.toL(c), dz = Math.hypot(lc.x, lc.z);     // центр колоды в системе героя
  const hitY = 0.5 + 0.3, embedY = 0.5 - 0.03;            // кромка: верх полена → в колоду
  // ключевые моменты (сек)
  const T = { reach: 0.32, grab: 0.45, out: 0.72, logIn: 0.62, logSet: 1.12, grip: 1.32, top: 1.72, holdEnd: 1.9, impact: 2.03, stop: 2.1, embed: 2.2, lever: 2.55, release: 2.62, end: D - 0.15 };
  const s = { split: false, axeFree: false, logPlaced: false, thunk: false };
  const startQ = AXE.quaternion.clone(), startP = AXE.position.clone();
  const handleGrip = axePt(AXE.userData.gripR);
  // поза удара: подбираем угол рукояти так, чтобы кисти были на удобной высоте
  const contactPose = (y, z) => {   // -> { M, phi, h }
    const ud = AXE.userData, mid = (ud.gripL + ud.gripR) / 2; let best = null;
    for (let phi = -1.0; phi <= 0.6; phi += 0.02) {
      const hd = V(0, Math.sin(phi), Math.cos(phi)), ed = V(0, -Math.cos(phi), Math.sin(phi));
      const M = V(0, y, z).addScaledVector(hd, -(ud.edge.y - mid)).addScaledVector(ed, -ud.edge.z);
      const sc = Math.abs(M.y - 0.88) + Math.abs(M.z - 0.33) * 1.5;
      if (!best || sc < best.s) best = { s: sc, M: [M.x, M.y, M.z], phi, h: [0, Math.sin(phi), Math.cos(phi)] };
    }
    return best;
  };
  const hitP = contactPose(hitY, dz);
  const EH = r.W(0, hitY, dz), EE = r.W(0, embedY, dz);
  const K = {
    // в руках: середина хвата (лок.), угол рукояти, разворот вбок, крен лезвия
    // замах — вверх и вправо над плечом, чтобы топор был виден из-за большой головы (и сзади, и сбоку)
    M: [[T.out, [0.26, 0.84, 0.26]], [T.grip, [0.12, 0.82, 0.32]], [T.top, [0.33, 1.27, 0.08], 'io'], [T.holdEnd, [0.35, 1.31, 0.05], 'out'], [T.impact, hitP.M, 'in3']],
    h: [[T.out, [0.15, 0.95, 0.25]], [T.grip, [0.1, 0.75, 0.65]], [T.top, [0.74, 0.64, -0.2], 'io'], [T.holdEnd, [0.78, 0.6, -0.26], 'out'], [T.impact, hitP.h, 'in3']],
    // после удара: кромка уходит в колоду, потом рукоять приподнимаем и оставляем
    phiE: [[T.impact, hitP.phi], [T.embed, hitP.phi - 0.08, 'out'], [T.lever, -0.95, 'io']],
    lean: [[0, 0], [T.reach, 0.32], [T.grab, 0.36], [T.out, 0.05, 'out'], [T.logIn, 0.12], [T.logSet, 0.4], [T.grip, 0.1], [T.top, -0.2, 'io'], [T.holdEnd, -0.24], [T.impact, 0.42, 'in3'], [T.embed, 0.5, 'out'], [T.lever, 0.3], [T.end, 0]],
    twist: [[0, 0], [T.reach, -0.2], [T.out, -0.1], [T.logSet, 0.15], [T.grip, 0], [T.top, -0.3, 'io'], [T.holdEnd, -0.34], [T.impact, 0.05, 'in3'], [T.release, 0], [T.end, 0]],
    crouch: [[0, 0], [T.reach, 0.25], [T.out, 0.05], [T.logSet, 0.2], [T.grip, 0.05], [T.top, 0], [T.holdEnd, 0], [T.impact, 0.55, 'in'], [T.embed, 0.7, 'out'], [T.lever, 0.35], [T.end, 0]],
    w: [[0, 0], [0.22, 1, 'out'], [T.release + 0.05, 1], [T.end, 0, 'io']],
    wR: [[0, 0], [0.25, 1, 'out'], [T.release, 1], [T.end - 0.1, 0, 'io']],
    wL: [[0, 0], [T.logIn - 0.1, 0.0], [T.logIn, 1, 'out'], [T.release, 1], [T.end - 0.1, 0, 'io']],
  };
  const tmp = [], tmp2 = [];
  const logP0 = [-0.32, 0.78, 0.3];
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t) * 0.6);
      r.spine(key(K.lean, t), key(K.twist, t), 0, w);
      // --- топор ---
      if (t < T.grab) { AXE.position.copy(startP); AXE.quaternion.copy(startQ); }
      else if (t < T.out) {
        // рывок: из колоды вверх
        const k = EASE.back(clamp((t - T.grab) / (T.out - T.grab), 0, 1));
        axeInHands(r, key(K.M, T.out, tmp), key(K.h, T.out, tmp2), EH);
        const q1 = AXE.quaternion.clone(), p1 = AXE.position.clone();
        AXE.quaternion.copy(startQ).slerp(q1, k); AXE.position.copy(startP).lerp(p1, k);
        if (!s.axeFree && t > T.grab + 0.06) { s.axeFree = true; FX.chips(axePt(AXE.userData.head, V()), V(0, 0, 0), 4); }
      } else if (t < T.impact) {
        axeInHands(r, key(K.M, t, tmp), key(K.h, t, tmp2), EH);
      } else {
        // удар → в колоду → приподнять рукоять
        const k = clamp((t - T.impact) / (T.embed - T.impact), 0, 1);
        const E = V().lerpVectors(EH, EE, EASE.out(k));
        axeFromEdge(r, E, key(K.phiE, t), 0);
        if (!s.thunk && k >= 1) { s.thunk = true; FX.chips(E, V(0, 0, 0), 4); }
      }
      // --- полено ---
      if (t >= T.logIn && !s.logPlaced) {
        logObj.visible = true;
        const k = clamp((t - T.logIn) / (T.logSet - T.logIn), 0, 1), e = EASE.sio(k);
        const a = r.W(logP0[0], logP0[1], logP0[2]), b = V(c.x, 0.5, c.z);
        logObj.position.lerpVectors(a, b, e); logObj.position.y += Math.sin(e * Math.PI) * 0.12;
        logObj.rotation.set(0, r.yaw, (1 - e) * 0.5);
        const pop = clamp((t - T.logIn) / 0.18, 0, 1); const sq = pop < 1 ? EASE.back(pop) : 1;
        logObj.scale.set(sq, sq * (1 + 0.15 * Math.sin(pop * Math.PI)), sq);
        if (k >= 1) { s.logPlaced = true; logObj.position.copy(b); logObj.rotation.set(0, r.yaw, 0); logObj.scale.setScalar(1); FX.dust(V(c.x, 0.52, c.z), 4, '#cbb08a', 0.1); G.sfx && G.sfx('wood_drop', 0.35); }
      }
      // --- удар: раскол ---
      if (!s.split && t >= T.impact) { s.split = true; splitLog(logObj, r, c); shake(0.05); }
      // --- руки ---
      const pole = side => r.W(side === 'R' ? 0.6 : -0.6, 0.4, -0.2);
      const wR = key(K.wR, t), wL = key(K.wL, t);
      const hd = V(0, 1, 0).applyQuaternion(AXE.quaternion);
      const pR = t < T.grab ? V().lerpVectors(r.W(0.25, 0.75, 0.25), handleGrip, EASE.sio(clamp(t / T.grab, 0, 1))) : axePt(AXE.userData.gripR, V());
      grip(r, 'R', pR, hd, pole('R'), wR * w, clamp((t - T.grab + 0.1) / 0.1, 0, 1));
      let pL;
      if (!s.logPlaced && t < T.logSet) pL = logObj.visible ? logObj.position.clone().add(r.dirW(-0.12, 0.17, -0.02)) : r.W(-0.3, 0.7, 0.2);
      else if (t < T.grip) { const k = EASE.sio(clamp((t - T.logSet) / (T.grip - T.logSet), 0, 1)); pL = V().lerpVectors(V(c.x, 0.5, c.z).add(r.dirW(-0.12, 0.25, -0.05)), axePt(AXE.userData.gripL), k); }
      else pL = axePt(AXE.userData.gripL, V());
      grip(r, 'L', pL, hd, pole('L'), wL * w, clamp((t - T.grip + 0.1) / 0.1, 0, 1));
      r.look(V(c.x, 0.7, c.z), w * 0.8);
      if (t >= T.lever) { axeRest.p.copy(AXE.position); axeRest.q.copy(AXE.quaternion); }
    },
    stop() {
      clearMixes();
      if (!s.split) splitLog(logObj, rig, c);
      AXE.position.copy(axeRest.p); AXE.quaternion.copy(axeRest.q);
    },
  };
};
// кисть обхватывает рукоять в точке g (мировые), ось рукояти hd. hold 0..1 — насколько «держит» (иначе просто тянется к точке)
const WRIST = 0.06;
function grip(r, side, g, hd, pole, w, hold = 1) {
  if (w <= 0.001) return;
  const sh = r.pos('UpperArm' + side, V());
  const f = V().copy(g).sub(sh); f.addScaledVector(hd, -f.dot(hd)); if (f.lengthSq() < 1e-6) f.set(0, -1, 0); f.normalize();
  const wrist = V().copy(g).addScaledVector(f, -WRIST * (0.4 + 0.6 * hold));
  r.ik(side, wrist, pole, w);
  if (hold > 0) r.hand(side, f, hd, w * hold);
}

function splitLog(logObj, r, c) {
  if (!logObj.visible) { logObj.removeFromParent(); return; }
  const halves = logObj.userData.halves, right = r.dirW(1, 0, 0);
  FX.chips(V(c.x, 0.8, c.z), V(0, 0, 0), 14);
  FX.dust(V(c.x, 0.55, c.z), 5, '#d6c09a', 0.14);
  logObj.updateMatrixWorld(true);
  const pile = V(CHOP.x - 1.15, 0.45, CHOP.z - 0.9);
  halves.forEach((h, i) => {
    const wp = h.getWorldPosition(V()), wq = h.getWorldQuaternion(new THREE.Quaternion());
    world.attach(h);
    const s = h.userData.s;             // +1 — половинка по +X лок. системы полена
    const out = V(1, 0, 0).applyQuaternion(wq).multiplyScalar(s);
    const st = { v: out.clone().multiplyScalar(1.1).add(V(0, 1.2, 0)), ax: V(0, 0, 1).applyQuaternion(wq), ang: 0, w: -s * 7, t: 0, land: false, q0: wq.clone(), p: wp.clone() };
    after(dt => {
      st.t += dt;
      if (!st.land) {
        st.v.y -= 9.8 * dt; st.p.addScaledVector(st.v, dt); st.ang += st.w * dt;
        const outR = Math.hypot(st.p.x - CHOP.x, st.p.z - CHOP.z), floor = outR < 0.48 ? 0.5 : 0;
        if (st.p.y < floor + 0.02 && st.v.y < 0) { if (floor > 0) { st.v.y *= -0.2; st.v.addScaledVector(out, 0.8); } else { st.p.y = 0.02; st.land = true; st.landT = st.t; FX.dust(st.p, 3, '#cbb894', 0.1); } }
        h.position.copy(st.p); h.quaternion.copy(_q.setFromAxisAngle(st.ax, Math.max(-1.55, Math.min(1.55, st.ang)))).multiply(st.q0);
      } else if (st.t - st.landT > 0.55 + i * 0.12) {
        // в поленницу: прыжок по дуге и «впитывание»
        if (!st.fly) st.fly = { t: 0, from: h.position.clone(), q: h.quaternion.clone() };
        st.fly.t += dt; const k = clamp(st.fly.t / 0.55, 0, 1), e = EASE.sio(k);
        h.position.lerpVectors(st.fly.from, pile, e); h.position.y += Math.sin(k * Math.PI) * 0.7;
        const sc = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2; h.scale.setScalar(Math.max(0.01, sc));
        if (k >= 1) { h.removeFromParent(); FX.dust(pile, 2, '#cbb894', 0.08); return false; }
      }
    });
  });
  logObj.removeFromParent();
}

/* ---------- лёгкая тряска камеры ---------- */
let shakeA = 0, shakeT = 0;
export function shake(a) { shakeA = Math.max(shakeA, a); shakeT = 0; }
export function cameraOffset(dt, out) {
  if (shakeA <= 0.001) return out.set(0, 0, 0);
  shakeT += dt; shakeA *= Math.exp(-dt * 14);
  return out.set(Math.sin(shakeT * 61) * shakeA, Math.sin(shakeT * 47 + 1) * shakeA, Math.sin(shakeT * 53 + 2) * shakeA * 0.6);
}

/* =================================================================
   ЖИВОТНЫЕ: точки на спине, реакция на ласку, разнообразие покоя,
   еда. animalPost() вызывается из game.js сразу после микшера животного.
   ================================================================= */
const _ray = new THREE.Raycaster(), _up = V(0, 1, 0);
// мировая точка по локальным координатам животного (x вправо от морды, z — к морде), в долях полуширины/полудлины
function animalPt(an, fx, fz, out = V()) {
  const g = an.a.g, ry = g.rotation.y, lx = fx * an.hw, lz = fz * an.hl;
  return out.set(g.position.x + lx * Math.cos(ry) + lz * Math.sin(ry), 0, g.position.z - lx * Math.sin(ry) + lz * Math.cos(ry));
}
// высота поверхности животного над точкой (луч сверху по сетке со скинингом)
function animalTop(an, p) {
  const meshes = []; an.a.obj.traverse(o => { if (o.isMesh) meshes.push(o); });
  an.a.g.updateMatrixWorld(true);
  for (const m of meshes) if (m.isSkinnedMesh) { m.computeBoundingSphere(); m.computeBoundingBox && m.computeBoundingBox(); }
  _ray.set(V(p.x, 4, p.z), V(0, -1, 0)); _ray.far = 5;
  const hit = _ray.intersectObjects(meshes, false)[0];
  return hit ? hit.point.y : null;
}
// кость животного. Микшер three.js пишет в кость только когда значение клипа изменилось, поэтому
// на неподвижных дорожках наши повороты копились бы. Помним, что поставили сами, и откатываем
const touched = new Set();
function bone(an, n) {
  const c = an._b || (an._b = {});
  let b = c[n];
  if (b === undefined) b = c[n] = an.a.obj.getObjectByName(n) || null;
  if (!b) return null;
  baseOf(b); touched.add(b);
  return b;
}
function baseOf(b) {
  const u = b.userData;
  if (u.set && b.quaternion.equals(u.set)) b.quaternion.copy(u.base);    // микшер не трогал — вернуть его последнее значение
  else (u.base || (u.base = new THREE.Quaternion())).copy(b.quaternion);
}
function sealTouched() { for (const b of touched) (b.userData.set || (b.userData.set = new THREE.Quaternion())).copy(b.quaternion); touched.clear(); }
// поворот кости в мировой системе через матрицы (у FBX-скелетов бывает зеркальный масштаб — кватернионы тут врут)
const _M1 = new THREE.Matrix4(), _M2 = new THREE.Matrix4(), _M3 = new THREE.Matrix4(), _pp = V(), _ss = V();
function rotBoneW(b, axis, ang) {
  if (!b || !ang) return;
  _M1.copy(b.parent.matrixWorld).invert(); _M2.makeRotationAxis(axis, ang);
  _M3.multiplyMatrices(_M2, b.matrixWorld); _M3.premultiply(_M1);
  _M3.decompose(_pp, b.quaternion, _ss); b.updateMatrixWorld(true);
}
// кончик голени в её локальных осях — по позе привязки (где копыто стоит ровно на конце ноги)
const LEGS = ['FrontL', 'FrontR', 'BackL', 'BackR'];
const _la = V(), _lb = V(), _lc = V(), _lt = V(), _ln = V(), _lq = new THREE.Quaternion();
function legRest(an) {
  const src = an.a.src; if (src.userData.legTips !== undefined) return src.userData.legTips;
  let sk = null; an.a.obj.traverse(o => { if (!sk && o.isSkinnedMesh) sk = o.skeleton; });
  const tips = {};
  if (sk) for (const L of LEGS) {
    const side = L.slice(-1), part = L.slice(0, -1);
    const iLow = sk.bones.findIndex(b => b.name === part + 'LowLeg' + side), iFoot = sk.bones.findIndex(b => b.name === part + 'Foot' + side);
    if (iLow < 0 || iFoot < 0) continue;
    const lowBind = new THREE.Matrix4().copy(sk.boneInverses[iLow]).invert(), footBind = new THREE.Matrix4().copy(sk.boneInverses[iFoot]).invert();
    const fp = V().setFromMatrixPosition(footBind);
    tips[L] = fp.applyMatrix4(sk.boneInverses[iLow]);   // в осях голени
    void lowBind;
  }
  return (src.userData.legTips = Object.keys(tips).length ? tips : null);
}
function legIK(an) {
  const tips = legRest(an); if (!tips) return;
  for (const L in tips) {
    const side = L.slice(-1), part = L.slice(0, -1);
    const up = bone(an, part + 'UpLeg' + side), low = bone(an, part + 'LowLeg' + side), foot = an.a.obj.getObjectByName(part + 'Foot' + side);
    if (!up || !low || !foot) continue;
    _la.setFromMatrixPosition(up.matrixWorld); _lb.setFromMatrixPosition(low.matrixWorld);
    _lc.copy(tips[L]).applyMatrix4(low.matrixWorld); _lt.setFromMatrixPosition(foot.matrixWorld);
    const l1 = _la.distanceTo(_lb), l2 = _lb.distanceTo(_lc); if (l1 < 1e-5 || l2 < 1e-5) continue;
    const d = clamp(_la.distanceTo(_lt), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
    // 1) колено: угол так, чтобы от бедра до кончика было ровно d
    const ba = V().subVectors(_la, _lb).normalize(), bc = V().subVectors(_lc, _lb).normalize();
    const cur = Math.acos(clamp(ba.dot(bc), -1, 1)), want = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
    _ln.crossVectors(ba, bc); if (_ln.lengthSq() < 1e-10) _ln.set(1, 0, 0).transformDirection(an.a.g.matrixWorld); _ln.normalize();
    rotBoneW(low, _ln, want - cur);
    // 2) бедро: довернуть всю ногу, чтобы кончик смотрел на копыто
    _lc.copy(tips[L]).applyMatrix4(low.matrixWorld);
    const ac = V().subVectors(_lc, _la).normalize(), at = V().subVectors(_lt, _la).normalize();
    const ang = Math.acos(clamp(ac.dot(at), -1, 1));
    if (ang > 1e-4) { _ln.crossVectors(ac, at).normalize(); rotBoneW(up, _ln, ang); }
  }
}
const PRE_BONES = ['Body', 'FrontUpLegL', 'FrontLowLegL', 'FrontUpLegR', 'FrontLowLegR', 'BackUpLegL', 'BackLowLegL', 'BackUpLegR', 'BackLowLegR'];   // [gfx]
export const TUNE = { graze: { cow: 1.6, sheep: 1.3, pig: 0.9, horse: 1.6 }, parts: [0.35, 0.45, 0.2] };
const ANIM_LOOK = { cow: 1, sheep: 1, pig: 0.8, horse: 1 };
export function animalPost(an, dt, walking) {
  if (TUNE.off) return;
  const x = an._x || (an._x = { tail: Math.random() * 6, flick: rand(2, 6), flickA: 0, graze: 0, grazeW: 0, grazeT: rand(4, 14), look: 0, lookYaw: 0, pet: 0, eat: 0, chew: 0, ear: 0 });
  const g = an.a.g, P = G && G.P && G.P.g;
  const neck = bone(an, 'Neck'), head = bone(an, 'Head'), shoulders = bone(an, 'Shoulders'), tails = [1, 2, 3, 4].map(i => bone(an, 'Tail' + i));
  for (const n of PRE_BONES) bone(an, n);   // [gfx] корпус и ноги — тоже до мировых матриц, иначе IK ног считает от позы прошлого кадра и подгиб лёжа копится
  g.updateMatrixWorld(true);
  const ry = g.rotation.y, F = V(Math.sin(ry), 0, Math.cos(ry)), pitchAx = V().crossVectors(_up, F).normalize();
  // --- ноги: двухзвенный IK до кости-копыта (в исходной анимации копыта ведут «цели», а голени до них
  //     не дотягиваются — без этого копыта растягиваются в длинные полосы) ---
  legIK(an);
  // --- что делаем ---
  x.pet = Math.max(0, x.pet - dt); x.eat = Math.max(0, x.eat - dt); x.wag = Math.max(0, (x.wag || 0) - dt);
  if (!walking) { x.grazeT -= dt; if (x.grazeT <= 0) { x.graze = x.graze ? 0 : 1; x.grazeT = x.graze ? rand(4, 8) : rand(8, 18); } }
  else { x.graze = 0; }
  const near = P ? Math.hypot(P.position.x - g.position.x, P.position.z - g.position.z) : 99;
  const wantLook = (x.pet > 0 || (near < 3.2 && !walking && !x.eat && !x.wag)) ? 1 : 0;
  const wantGraze = x.eat > 0 ? 1 : (x.pet > 0 || wantLook ? 0 : x.graze);
  x.look += (wantLook - x.look) * Math.min(1, dt * 3);
  x.grazeW += (wantGraze - x.grazeW) * Math.min(1, dt * (wantGraze ? 1.6 : 2.4));
  // --- голова: опустить к траве / повернуть к игроку ---
  if (x.grazeW > 0.01) {
    const down = (TUNE.graze[an.rec.k] ?? 0.9) * EASE.sio(x.grazeW);
    x.chew += dt * 7;
    const [k0, k1, k2] = TUNE.parts;
    rotBoneW(shoulders, pitchAx, down * k0);
    rotBoneW(neck, pitchAx, down * k1);
    rotBoneW(head, pitchAx, down * k2 + Math.sin(x.chew) * 0.06 * x.grazeW);
  }
  if (x.look > 0.01 && P && head) {
    const hp = V().setFromMatrixPosition(head.matrixWorld);
    const to = V(P.position.x - hp.x, 0, P.position.z - hp.z);
    let ang = Math.atan2(to.x, to.z) - ry; ang = Math.atan2(Math.sin(ang), Math.cos(ang));
    // вплотную к герою голову почти не поворачиваем — иначе морда утыкается в него
    const hd = Math.hypot(to.x, to.z), close = clamp((hd - 0.5) / 0.7, 0.15, 1);
    ang = clamp(ang, -1.0, 1.0) * (ANIM_LOOK[an.rec.k] || 1) * (x.pet > 0 ? 0.6 : 1) * close;
    x.lookYaw += (ang - x.lookYaw) * Math.min(1, dt * 4);
    const k = EASE.sio(x.look);
    rotBoneW(neck, _up, x.lookYaw * 0.5 * k);
    rotBoneW(head, _up, x.lookYaw * 0.45 * k);
    if (x.pet > 0) { const nuzzle = Math.min(1, x.pet) * 0.22; rotBoneW(head, F, Math.sign(x.lookYaw || 1) * nuzzle * (0.7 + 0.3 * Math.sin(x.tail * 0.6))); rotBoneW(head, pitchAx, -0.12 * Math.min(1, x.pet)); }
  }
  // --- хвост: лёгкие взмахи, при ласке — виляет ---
  x.flick -= dt; if (x.flick <= 0) { x.flick = rand(2.5, 7); x.flickA = 1; }
  x.flickA = Math.max(0, x.flickA - dt * 1.2);
  const wag = Math.max(x.pet > 0 ? Math.min(1, x.pet * 2) : 0, x.wag > 0 ? Math.min(0.6, x.wag) : 0);
  x.tail += dt * (5 + wag * 9);
  const amp = 0.08 + x.flickA * 0.45 + wag * 0.5;
  for (let i = 0; i < 4; i++) rotBoneW(tails[i], _up, Math.sin(x.tail - i * 0.7) * amp * 0.35);
  // еда: сено под мордой тает
  if (x.hay) {
    const h = x.hay; h.userData.t += dt;
    const k = clamp(h.userData.t / h.userData.dur, 0, 1);
    if (Math.random() < dt * 2) FX.solid('box', h.position.clone().add(V(rand(-0.1, 0.1), 0.08, rand(-0.1, 0.1))), V(rand(-0.4, 0.4), rand(0.4, 0.9), rand(-0.4, 0.4)), V(0.006, 0.006, 0.07), '#d8bd58', { life: 0.7, floor: 0.01, spin: 6 });
    h.scale.setScalar(Math.max(0.05, 1 - k * 0.92));
    if (k >= 1) { h.removeFromParent(); x.hay = null; }
  }
  if (ANIMAL_HOOK) ANIMAL_HOOK(an, dt, walking, x, F, pitchAx, bone, rotBoneW);   // [gfx] лечь, подпрыгнуть, порыться, отогнать мух (alive.js)
  sealTouched();
}

/* ---------- погладить ---------- */
CAN.pet = o => !!(o.target && o.target.animal);
SCRIPTS.pet = (act, opts, r) => {
  const an = opts.target && opts.target.animal; if (!an) return null;
  const D = act.D, k = an.rec.k;
  const toHead = r.toL(animalPt(an, 0, 1)), side = toHead.x >= 0 ? 'R' : 'L', sg = side === 'R' ? 1 : -1;
  // ближняя к герою сторона спины
  const me = r.o, g = an.a.g, ry = g.rotation.y;
  const lxP = (me.x - g.position.x) * Math.cos(ry) - (me.z - g.position.z) * Math.sin(ry);
  const sx = Math.sign(lxP || 1) * 0.35;
  const pts = [0.42, 0.18, -0.06, -0.3].map(fz => { const p = animalPt(an, sx, fz); const y = animalTop(an, p); p.y = (y ?? (G.ANIMALS[k].h * 0.7)) + 0.03; return p; });
  const backY = pts[1].y, low = backY < 0.8;
  const headB = bone(an, 'Head'), headP = headB ? V().setFromMatrixPosition(headB.matrixWorld) : pts[0].clone().add(V(0, 0.3, 0));
  const T = { reach: 0.45, s0: 0.5, end: D - 0.15 };
  const strokes = 3, sd = 0.62;            // три поглаживания по спине от шеи к крупу
  const tStroke = t => (t - T.s0) / sd;    // номер и фаза
  const along = (u, out) => {             // точка на спине, u 0..1 от шеи
    const f = u * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), k2 = f - i;
    return out.lerpVectors(pts[i], pts[i + 1], k2);
  };
  const tEndStroke = T.s0 + strokes * sd;
  const K = {
    w: [[0, 0], [0.3, 1, 'out'], [tEndStroke + 0.25, 1], [T.end, 0, 'io']],
    lean: [[0, 0], [T.reach, low ? 0.45 : 0.18], [tEndStroke, low ? 0.45 : 0.2], [T.end, 0]],
    crouch: [[0, 0], [T.reach, low ? 0.75 : 0], [tEndStroke, low ? 0.75 : 0], [T.end, 0]],
  };
  let calls = 0; const s = { hearts: [0.9, 2.0] };
  an._x && (an._x.pet = D);
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), sg * 0.12 * w, 0, w);
      if (an._x) an._x.pet = Math.max(an._x.pet, 0.5);
      // рука
      const p = V();
      if (t < T.s0) { const k2 = EASE.sio(clamp(t / T.reach, 0, 1)); p.lerpVectors(r.W(sg * 0.2, 0.6, 0.15), along(0, V()).add(V(0, 0.12, 0)), k2); }
      else if (t < tEndStroke) {
        const u = tStroke(t), ph = u - Math.floor(u);
        if (ph < 0.62) { const k2 = EASE.sio(ph / 0.62); along(k2, p); p.y += 0.015 * Math.sin(k2 * Math.PI); }      // ведём по шерсти
        else { const k2 = EASE.sio((ph - 0.62) / 0.38); along(1 - k2, p); p.y += Math.sin(k2 * Math.PI) * 0.12; }   // поднять и вернуть к шее
      } else {
        // напоследок похлопать по шее
        const k2 = clamp((t - tEndStroke) / 0.5, 0, 1); along(0, p); p.y += 0.05 + Math.abs(Math.sin(k2 * Math.PI * 2)) * 0.07;
      }
      const pole = r.W(sg * 0.6, 0.3, -0.3);
      const fing = V().copy(along(1, V())).sub(along(0, V())).normalize().add(V(0, -0.6, 0)).normalize();
      r.ik(side, p.addScaledVector(fing, -0.05), pole, w);
      r.hand(side, fing, r.dirW(0, 0, 1), w * 0.8);
      r.look(V().lerpVectors(headP, pts[1], 0.4), w);
      // сердечки и голос
      for (let i = 0; i < s.hearts.length; i++) if (t >= s.hearts[i] && calls <= i) { calls++; FX.hearts(V().copy(headP).add(V(0, 0.25, 0)), 2 + i); }
    },
    stop() { clearMixes(); },
  };
};

/* ---------- покормить: охапка сена в руках → положить у морды → животное ест ---------- */
CAN.feed = o => !!(o.target && o.target.animal);
SCRIPTS.feed = (act, opts, r) => {
  const an = opts.target && opts.target.animal; if (!an) return null;
  const D = act.D;
  const hay = PR.hay(); world.add(hay); hay.visible = false;
  // кладём перед мордой, чуть ближе к герою: животное ест, не опуская голову на охапку сверху
  const gA = an.a.g, lxH = (r.o.x - gA.position.x) * Math.cos(gA.rotation.y) - (r.o.z - gA.position.z) * Math.sin(gA.rotation.y);
  const drop = animalPt(an, Math.sign(lxH || 1) * 0.4, 1.13); drop.y = 0.06;
  if (an._x && an._x.hay) { an._x.hay.removeFromParent(); an._x.hay = null; }   // недоеденная прошлая охапка
  const dl = r.toL(drop);
  const T = { pop: 0.15, show: 0.65, bend: 1.35, put: 1.6, release: 1.8, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.2, 1, 'out'], [T.release + 0.15, 1], [T.end, 0, 'io']],
    // охапка в руках (лок.): у груди → чуть выше, «показать» → вниз к земле у морды
    p: [[T.pop, [0, 0.72, 0.3]], [T.show, [0, 0.86, 0.36], 'back'], [T.bend, [dl.x * 0.7, 0.4, Math.max(0.35, dl.z - 0.1)], 'io'], [T.put, [dl.x, 0.12, dl.z], 'out']],
    lean: [[0, 0], [T.show, -0.05], [T.bend, 0.35], [T.put, 0.55, 'out'], [T.release + 0.1, 0.5], [T.end, 0]],
    crouch: [[0, 0], [T.show, 0], [T.bend, 0.6], [T.put, 0.95, 'out'], [T.release + 0.1, 0.9], [T.end, 0]],
  };
  const s = { placed: false };
  const tmp = [];
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      if (!s.placed) {
        if (t >= T.pop) {
          hay.visible = true;
          const pp = key(K.p, t, tmp); hay.position.copy(r.W(pp[0], pp[1], pp[2])); hay.rotation.set(0, r.yaw, 0);
          const k = clamp((t - T.pop) / 0.2, 0, 1), sq = k < 1 ? EASE.back(k) : 1;
          hay.scale.set(sq * (1 + 0.15 * Math.sin(k * Math.PI)), sq * (1 - 0.1 * Math.sin(k * Math.PI)), sq);
          if (k < 1 && !s.popped) { s.popped = true; FX.sparkle(hay.position, 4, '#f3e3a0'); }
        }
        if (t >= T.put) {
          s.placed = true; hay.position.copy(drop); hay.scale.set(1.1, 0.8, 1.1);
          G.sfx && G.sfx('wood_drop', 0.2);
          for (let i = 0; i < 8; i++) FX.solid('box', drop.clone().add(V(0, 0.1, 0)), V(rand(-0.8, 0.8), rand(0.6, 1.4), rand(-0.8, 0.8)), V(0.006, 0.006, 0.08), i % 2 ? '#dcc061' : '#c9a947', { life: rand(0.8, 1.2), floor: 0.01, spin: 8 });
          FX.dust(drop, 3, '#e3d39a', 0.1);
          if (an._x) { an._x.eat = 7; hay.userData.t = 0; hay.userData.dur = 7; an._x.hay = hay; }
          an.hold = Math.max(an.hold || 0, 7.5);
        }
      } else {
        // охапка мягко оседает
        const k = clamp((t - T.put) / 0.25, 0, 1); if (!an._x || an._x.hay === hay) hay.scale.set(1.1 - 0.1 * k, 0.8 + 0.2 * EASE.back(k), 1.1 - 0.1 * k);
      }
      // руки — с боков охапки
      const hd = r.dirW(1, 0, 0);
      const c = hay.visible ? hay.position.clone() : r.W(0, 0.72, 0.3);
      const hold = t < T.release ? 1 : 0;
      const wh = w * (t < T.pop ? clamp(t / T.pop, 0, 1) : 1);
      const off = 0.2 + (1 - hold) * 0.08;
      r.ik('R', c.clone().addScaledVector(hd, off).add(V(0, 0.02, 0)), r.W(0.6, 0.4, -0.2), wh);
      r.ik('L', c.clone().addScaledVector(hd, -off).add(V(0, 0.02, 0)), r.W(-0.6, 0.4, -0.2), wh);
      r.hand('R', V().copy(hd).negate().add(V(0, -0.3, 0)), r.dirW(0, 0, 1), wh * hold);
      r.hand('L', V().copy(hd).add(V(0, -0.3, 0)), r.dirW(0, 0, 1), wh * hold);
      const hb = bone(an, 'Head'); r.look(hb ? V().setFromMatrixPosition(hb.matrixWorld) : drop, w * 0.7);
    },
    stop() { clearMixes(); if (!s.placed) hay.removeFromParent(); },
  };
};

/* =================================================================
   ОГОРОД: полить, посадить, собрать (грядки; деревья и дары леса —
   по точке цели)
   ================================================================= */
// где работаем: центр грядки (y — верх земли) или точка цели
function workSpot(opts) {
  const t = opts.target || {};
  if (t.bed !== undefined && G.bedPos) { const c = G.bedPos(t.bed); return { x: c.x, y: 0.15, z: c.z, bed: t.bed }; }
  const f = opts.spot ? { x: opts.spot.fx, z: opts.spot.fz } : t.face || t;
  if (f && f.x !== undefined) return { x: f.x, y: G.groundY ? G.groundY(f.x, f.z) : 0, z: f.z, bed: undefined };
  return null;
}
const DRY = new THREE.Color('#8a6440'), WET = new THREE.Color('#5a3e26');
function popScale(t, t0, dur = 0.18) { const k = clamp((t - t0) / dur, 0, 1); return k < 1 ? EASE.back(k) : 1; }

/* ---------- полить из лейки ---------- */
CAN.water = o => !!workSpot(o);
SCRIPTS.water = (act, opts, r) => {
  const ws = workSpot(opts); if (!ws) return null;
  const D = act.D, can = PR.can(); world.add(can); can.scale.setScalar(0.001);
  const tl = r.toL(V(ws.x, ws.y, ws.z)), dist = Math.hypot(tl.x, tl.z);
  const T = { up: 0.45, tilt: 0.75, pourEnd: 1.95, back: 2.25, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.2, 1, 'out'], [T.back, 1], [T.end, 0, 'io']],
    // кисть с лейкой (лок.): поднять и вынести вперёд к грядке
    p: [[0, [0.2, 0.62, 0.18]], [T.up, [0.12, 0.92, 0.38], 'out'], [T.tilt, [0.08, 0.95, 0.42]], [T.pourEnd, [0.08, 0.95, 0.42]], [T.back, [0.16, 0.8, 0.3], 'io'], [T.end, [0.2, 0.62, 0.18]]],
    tilt: [[0, 0], [T.up, -0.12, 'out'], [T.tilt, 0.85, 'io'], [T.pourEnd - 0.15, 0.9], [T.back, 0, 'io']],
    sweep: [[T.tilt, -0.25], [T.tilt + 0.4, 0.2, 'sio'], [T.tilt + 0.8, -0.2, 'sio'], [T.pourEnd, 0.1, 'sio']],
    lean: [[0, 0], [T.up, 0.08], [T.tilt, 0.22], [T.pourEnd, 0.22], [T.end, 0]],
  };
  const tmp = [], s = { wet: 0, emit: 0, splashT: 0 }; pour = true;
  const i = ws.bed, mat = i !== undefined && G.soilMat ? G.soilMat[i] : null, dry0 = mat ? mat.color.clone() : null;
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      r.spine(key(K.lean, t), key(K.sweep, t) * 0.5 * w, 0, w);
      // лейка: появляется с «пружинкой», в конце прячется
      const sc = t < T.back ? popScale(t, 0.05) : 1 - EASE.in(clamp((t - T.end + 0.25) / 0.25, 0, 1));
      can.scale.set(sc * (1 + 0.12 * Math.sin(clamp((t - 0.05) / 0.18, 0, 1) * Math.PI)), sc, sc);
      const pp = key(K.p, t, tmp), sw = key(K.sweep, t);
      can.position.copy(r.W(pp[0] + sw * 0.25, pp[1], pp[2]));
      can.quaternion.setFromAxisAngle(_up, r.yaw + sw * 0.6);
      can.quaternion.multiply(_q.setFromAxisAngle(V(1, 0, 0), key(K.tilt, t)));
      can.updateMatrixWorld(true);
      // струя: капли из носика, по дуге на грядку
      const tilt = key(K.tilt, t);
      if (tilt > 0.5) {
        const rose = can.localToWorld(can.userData.rose.clone()), dir = can.userData.roseDir.clone().transformDirection(can.matrixWorld);
        s.emit += dt * 90;
        while (s.emit > 1) { s.emit--; FX.drop(rose.clone().add(V(rand(-0.01, 0.01), 0, rand(-0.01, 0.01))), dir.clone().multiplyScalar(rand(1.1, 1.5)).add(V(rand(-0.12, 0.12), 0, rand(-0.12, 0.12))), rand(0.5, 1) < 0.8 ? '#8fd0ff' : '#cdeeff', rand(0.018, 0.03), ws.y + 0.01, { life: 0.9 }); }
        s.splashT -= dt;
        if (s.splashT <= 0) {
          s.splashT = 0.08;
          // куда падает струя: решаем баллистику от носика
          const v = dir.clone().multiplyScalar(1.3), h = rose.y - ws.y, tt = (v.y + Math.sqrt(v.y * v.y + 2 * 9.8 * h)) / 9.8;
          const land = V(rose.x + v.x * tt, ws.y + 0.02, rose.z + v.z * tt);
          FX.splash(land, 3); if (Math.random() < 0.4) FX.puff(land, V(0, 0.2, 0), 0.08, '#cfe8f5', { life: 0.35, alpha: 0.35 });
        }
        s.wet = Math.min(1, s.wet + dt / (T.pourEnd - T.tilt));
        if (mat) mat.color.copy(dry0).lerp(WET, EASE.out(s.wet));
      }
      // рука на ручке лейки; левая придерживает корпус снизу
      const gR = can.position.clone();
      const hd = V(0, 0, 1).transformDirection(can.matrixWorld);
      grip(r, 'R', gR, hd, r.W(0.6, 0.4, -0.2), w * clamp(t / 0.15, 0, 1), 1);
      // левая — ладонью под донышко, пальцы вдоль лейки к носику (а не кулаком в бок корпуса)
      const wL = w * 0.85 * clamp((t - 0.2) / 0.3, 0, 1) * (1 - clamp((t - T.pourEnd) / 0.3, 0, 1));
      const under = can.localToWorld(V(-0.03, -0.33, -0.07));
      r.ik('L', under, r.W(-0.6, 0.3, -0.2), wL);
      r.hand('L', V(0, 0, 1).transformDirection(can.matrixWorld), V(1, 0, 0).transformDirection(can.matrixWorld), wL * 0.9);
      r.look(V(ws.x, ws.y + 0.1, ws.z), w * 0.8);
    },
    stop() { can.removeFromParent(); pour = false; },
  };
};

/* ---------- посадить: присесть, копнуть совком, бросить семечко, прихлопнуть ---------- */
CAN.plant = o => !!workSpot(o);
SCRIPTS.plant = (act, opts, r) => {
  const ws = workSpot(opts); if (!ws) return null;
  const D = act.D, tr = PR.trowel(); world.add(tr); tr.scale.setScalar(0.001);
  const seed = PR.seed(); world.add(seed); seed.visible = false;
  const hole = V(ws.x, ws.y, ws.z);
  // если до центра далеко — копаем ближе к краю
  const hl = r.toL(hole); const dl = Math.hypot(hl.x, hl.z); if (dl > 0.8) { const k = 0.8 / dl; hole.copy(r.W(hl.x * k, hl.y, hl.z * k)); }
  const T = { down: 0.45, dig1: 0.7, dig2: 1.05, seed: 1.3, drop: 1.55, pat1: 1.8, pat2: 2.05, hit: 2.2, up: D - 0.5, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.up, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [T.down, 1, 'out'], [T.up, 1], [T.end, 0, 'io']],
    lean: [[0, 0], [T.down, 0.5, 'out'], [T.seed, 0.45], [T.pat1, 0.55], [T.up, 0.5], [T.end, 0]],
  };
  const s = { d1: false, d2: false, p1: false, p2: false, sd: false };
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      // совок: черпнуть дважды (вниз-вперёд, вверх с комком в сторону)
      const sc = t < T.up ? popScale(t, 0.1) : 1 - EASE.in(clamp((t - T.up) / 0.3, 0, 1));
      tr.scale.setScalar(Math.max(0.001, sc));
      const side = r.dirW(1, 0, 0), fwd = V().copy(hole).sub(r.o).setY(0).normalize();
      const digPhase = (t0) => { const k = clamp((t - t0 + 0.3) / 0.3, 0, 1); return k < 0.5 ? EASE.in(k / 0.5) : 1 - EASE.out((k - 0.5) / 0.5); };
      let dig = 0; if (t < T.dig1 + 0.05) dig = digPhase(T.dig1); else if (t < T.dig2 + 0.05) dig = digPhase(T.dig2);
      const tip = V().copy(hole).addScaledVector(side, 0.08).add(V(0, 0.12 - dig * 0.13, 0)).addScaledVector(fwd, -0.05 + dig * 0.06);
      if (t > T.dig2 + 0.1) tip.addScaledVector(side, 0.12).add(V(0, 0.08, 0)).addScaledVector(fwd, -0.1);   // отложить в сторону
      const hdT = V().copy(fwd).multiplyScalar(0.6).add(V(0, -0.8 + dig * 0.3, 0)).normalize();   // от ручки к кончику
      tr.position.copy(tip).addScaledVector(hdT, -tr.userData.tip.y);
      tr.quaternion.setFromUnitVectors(V(0, 1, 0), hdT);
      if (!s.d1 && t >= T.dig1) { s.d1 = true; FX.soil(V().copy(hole).add(V(0, 0.03, 0)), 8, 1); G.sfx && G.sfx('dig_1', 0.5); }
      if (!s.d2 && t >= T.dig2) { s.d2 = true; FX.soil(V().copy(hole).add(V(0, 0.03, 0)), 8, 1); G.sfx && G.sfx('dig_2', 0.5); }
      const hdTr = V(0, 1, 0).applyQuaternion(tr.quaternion);
      let wR = w * clamp((t - 0.05) / 0.2, 0, 1);
      const patting = t > T.pat1 - 0.2 && t < T.hit + 0.15;
      if (!patting) grip(r, 'R', tr.localToWorld(V(0, 0.05, 0)), hdTr, r.W(0.6, 0.4, -0.3), wR, 1);
      // семечко из левой руки
      const handL = V().copy(hole).addScaledVector(side, -0.06).add(V(0, 0.22, 0)).addScaledVector(fwd, -0.08);
      if (t >= T.seed && !s.sd) { seed.visible = true; seed.position.copy(handL).add(V(0, -0.03, 0)); seed.scale.setScalar(popScale(t, T.seed, 0.15)); }
      if (t >= T.drop && !s.sd) { s.sd = true; const sv = { p: seed.position.clone(), v: V(0, 0, 0) };
        after(dt2 => { sv.v.y -= 9.8 * dt2; sv.p.addScaledVector(sv.v, dt2); seed.position.copy(sv.p); if (sv.p.y <= hole.y + 0.01) { FX.dust(hole, 2, '#9a7a56', 0.06); seed.removeFromParent(); return false; } }); }
      // прихлопнуть землю двумя ладонями
      const pat = t0 => { const k = clamp((t - t0 + 0.22) / 0.3, 0, 1); return Math.sin(k * Math.PI); };
      const lift = t < T.pat1 + 0.08 ? pat(T.pat1) : pat(T.pat2);
      if (!s.p1 && t >= T.pat1) { s.p1 = true; FX.dust(hole, 3, '#9a7a56', 0.08); }
      if (!s.p2 && t >= T.pat2) { s.p2 = true; FX.dust(hole, 3, '#9a7a56', 0.08); }
      const pR = patting ? V().copy(hole).addScaledVector(side, 0.07).add(V(0, 0.06 + (1 - lift) * 0.14, 0)).addScaledVector(fwd, -0.06) : null;
      if (patting) { r.ik('R', pR, r.W(0.6, 0.4, -0.3), w); r.hand('R', V().copy(fwd).add(V(0, -1.2, 0)), side, w); }
      const wL = w * clamp((t - T.seed + 0.35) / 0.3, 0, 1);
      const pL = patting ? V().copy(hole).addScaledVector(side, -0.07).add(V(0, 0.06 + (1 - lift) * 0.14, 0)).addScaledVector(fwd, -0.06) : handL;
      r.ik('L', pL, r.W(-0.6, 0.4, -0.3), wL);
      if (patting) r.hand('L', V().copy(fwd).add(V(0, -1.2, 0)), side, wL);
      r.look(hole, w);
    },
    stop() { clearMixes(); tr.removeFromParent(); if (seed.parent && !s.sd) seed.removeFromParent(); },
  };
};

/* ---------- собрать: ухватить, потянуть с упором, выдернуть, плод — в карман ---------- */
let produceHeld = false, pour = false;
export const pouring = () => pour;
export const produceInHands = () => produceHeld;
CAN.harvest = o => !!workSpot(o);
SCRIPTS.harvest = (act, opts, r) => {
  const ws = workSpot(opts); if (!ws) return null;
  const D = act.D, isBed = ws.bed !== undefined;
  const t0 = opts.target || {};
  // высота, где брать: грядка — над землёй; кусты — по пояс; деревья — над головой; грибы — у земли
  let gy = ws.y + 0.24, crouch = 0.85, lean = 0.55;
  if (!isBed) {
    const fg = /^fg/.test(t0.id || '') && G.S.forage ? G.S.forage[+t0.id.slice(2)] : null;
    if (fg) { if (fg.k === 'berry') { gy = ws.y + 0.7; crouch = 0.3; lean = 0.3; } else { gy = ws.y + 0.12; } }
    else { gy = ws.y + 1.35; crouch = 0; lean = -0.15; }
  }
  const grabP = V(ws.x, gy, ws.z);
  const gl = r.toL(grabP); const dl = Math.hypot(gl.x, gl.z), reach = isBed ? 0.85 : 0.5; if (dl > reach) { const k = reach / dl; grabP.copy(r.W(gl.x * k, gl.y, gl.z * k)); }
  const holder = isBed && G.bedObjs ? G.bedObjs[ws.bed].holder : null;
  const T = { reach: 0.5, grab: 0.6, tug1: 0.85, tug2: 1.1, hit: D * 0.56, show: D * 0.56 + 0.35, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.show + 0.25, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [T.reach, crouch, 'out'], [T.hit, crouch], [T.show, crouch * 0.4, 'out'], [T.end, 0, 'io']],
    // тянем на себя: откинуться (сопротивление), рывок, после — чуть назад и выпрямиться
    lean: [[0, 0], [T.reach, lean, 'out'], [T.grab, lean], [T.tug1, lean - 0.18, 'io'], [T.tug1 + 0.12, lean - 0.08], [T.tug2, lean - 0.28, 'io'], [T.hit, lean - 0.32], [T.hit + 0.12, lean - 0.55, 'out'], [T.show, -0.12, 'io'], [T.end, 0]],
    pull: [[0, 0], [T.grab, 0], [T.tug1, 0.05, 'io'], [T.tug1 + 0.12, 0.02], [T.tug2, 0.08, 'io'], [T.hit, 0.09], [T.hit + 0.12, 0.3, 'out']],
  };
  const s = { popped: false, item: null };
  produceHeld = isBed;
  const id = isBed && G.S ? G.S.bed[ws.bed].c : null;
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      const pull = key(K.pull, t);
      const back = V().copy(r.o).sub(grabP).setY(0).normalize();
      // растение тянется за руками
      if (holder && !s.popped) { const st = t > T.grab ? pull * 1.6 : 0; holder.scale.set(1 - st * 0.3, 1 + st * 1.2, 1 - st * 0.3); holder.position.y = 0.15 + st * 0.05; holder.quaternion.setFromAxisAngle(r.dirW(1, 0, 0), st * 1.6); }
      if (!s.popped && t >= T.hit) {
        s.popped = true;
        if (holder) { holder.scale.setScalar(1); holder.position.y = 0.15; holder.quaternion.identity(); }
        FX.soil(V(ws.x, ws.y + 0.03, ws.z), isBed ? 12 : 4, isBed ? 1.2 : 0.6);
        if (!isBed) FX.sparkle(grabP, 6, '#fff2a8');
        if (id && G.CROPS && G.make) {
          const m = G.make(G.CROPS[id].model + '_Crop', { h: 0.32, noAdd: true }); world.add(m); s.item = m;
          m.traverse(o => { if (o.isMesh) o.castShadow = true; });
          m.userData.s0 = m.scale.x;
        }
      }
      const hp = V().copy(grabP).addScaledVector(back, pull * 1.0).add(V(0, pull * 0.6, 0));
      // плод в руках: поднять, показать, улетает «в карман» с пружинкой
      if (s.item) {
        const k = clamp((t - T.hit) / (T.show - T.hit), 0, 1);
        const showP = r.W(0.3, 1.28, 0.2);
        const p = V().lerpVectors(hp, showP, EASE.out(k));
        s.item.position.copy(p).add(V(0, -0.12, 0)); s.item.rotation.y = r.yaw + t * 2;
        const sq = 1 + 0.25 * Math.sin(clamp(k * 1.3, 0, 1) * Math.PI);
        const s0 = s.item.userData.s0; s.item.scale.set(s0 / sq, s0 * sq, s0 / sq);
        if (t > T.show + 0.05) {
          const it = s.item; s.item = null; const from = it.position.clone(), t1 = { t: 0 };
          FX.sparkle(from, 5);
          after(d => { t1.t += d; const k2 = clamp(t1.t / 0.35, 0, 1); const to = r.W(0.25, 0.75, -0.1); it.position.lerpVectors(from, to, EASE.in(k2)); it.position.y += Math.sin(k2 * Math.PI) * 0.25; it.scale.setScalar((it.userData.s0 || 1) * (1 - EASE.in(k2) * 0.95)); if (k2 >= 1) { it.removeFromParent(); return false; } });
        }
      }
      const kS = EASE.out(clamp((t - T.hit) / (T.show - T.hit), 0, 1));
      const handsP = s.popped && isBed ? V().lerpVectors(hp, r.W(0.3, 1.28, 0.2), t < T.show + 0.05 ? kS : 1) : hp;
      const side = r.dirW(1, 0, 0);
      const reachK = EASE.sio(clamp(t / T.reach, 0, 1));
      const rest = { R: r.W(0.2, 0.55, 0.15), L: r.W(-0.2, 0.55, 0.15) };
      for (const [sd, sg] of [['R', 1], ['L', -1]]) {
        const p = V().copy(handsP).addScaledVector(side, sg * (isBed ? 0.05 : 0.04) + (isBed ? 0 : 0)).add(V(0, sg > 0 ? 0.03 : 0, 0));
        const target = V().lerpVectors(rest[sd], p, reachK);
        const wh = w * (isBed || sd === 'R' ? 1 : 0.0) * (s.popped && sd === 'L' ? 1 - kS : 1);
        r.ik(sd, target.addScaledVector(V().copy(back).negate(), -0.04), r.W(sg * 0.6, 0.35, -0.3), wh);
        if (t > T.grab - 0.1) r.hand(sd, V(0, -1, 0).addScaledVector(back, -0.6), side, wh * 0.8);
      }
      r.look(grabP, w);
    },
    stop() { clearMixes(); produceHeld = false; if (s.item) s.item.removeFromParent(); if (holder) { holder.scale.setScalar(1); holder.position.y = 0.15; holder.quaternion.identity(); } },
  };
};

/* =================================================================
   ДОЙКА, СТРИЖКА, ТРЮФЕЛЬ
   ================================================================= */
CAN.milk = o => !!(o.target && o.target.animal);
SCRIPTS.milk = (act, opts, r) => {
  const an = opts.target.animal, D = act.D, k = an.rec.k;
  const bk = PR.bucket(); world.add(bk); bk.scale.setScalar(0.001);
  // ведро — под вымя (задняя половина брюха), на нашей стороне чуть ближе
  const udder = animalPt(an, 0, -0.32); udder.y = 0;
  const toMe = V().copy(r.o).sub(udder).setY(0).normalize();
  const bp = V().copy(udder).addScaledVector(toMe, 0.12);
  const uy = G.ANIMALS[k].h * 0.36;           // высота сосков
  const teat = V(udder.x, uy, udder.z).addScaledVector(toMe, 0.06);
  const T = { put: 0.55, sq0: 0.85, sq1: 3.05, up: D - 0.55, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.up, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [0.4, 1, 'out'], [T.up, 1], [T.end, 0, 'io']],
    lean: [[0, 0], [0.4, 0.35, 'out'], [T.put, 0.5], [T.sq0, 0.4], [T.up, 0.4], [T.end, 0]],
  };
  const s = { fill: 0, n: 0, last: -1 };
  if (an._x) an._x.wag = D;
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      // ведро: из рук на землю под вымя, потом «в сумку»
      const side = r.dirW(1, 0, 0);
      if (t < T.put) {
        const kk = EASE.sio(clamp((t - 0.1) / (T.put - 0.1), 0, 1));
        bk.position.lerpVectors(r.W(0.05, 0.55, 0.3), bp, kk); bk.position.y += Math.sin(kk * Math.PI) * 0.08;
        const sc = popScale(t, 0.05); bk.scale.set(sc, sc * (1 + 0.15 * Math.sin(clamp((t - 0.05) / 0.18, 0, 1) * Math.PI)), sc);
        if (kk >= 1 && !s.thud) { s.thud = true; FX.dust(bp, 3, '#cbb894', 0.1); }
      } else { bk.position.copy(bp); bk.scale.setScalar(t > T.up ? Math.max(0.001, 1 - EASE.in(clamp((t - T.up - 0.15) / 0.25, 0, 1))) : 1); }
      bk.rotation.y = r.yaw;
      // доим: попеременно правой и левой, на каждое сжатие — струйка молока в ведро
      // дойка мышью (game.js → milkGame): руки тянут соски по ходу мыши, струйка — на каждую потяжку
      const mg = G.milkGame && G.milkGame();
      if (mg) {
        { const perp = V(toMe.z, 0, -toMe.x), cp = V().copy(teat).addScaledVector(toMe, 1.0).addScaledVector(perp, 0.7); cp.y = 1.0; mg.view = { pos: cp, look: V().copy(teat).add(V(0, -0.12, 0)) }; }   // сбоку-сверху: рука на вымени, ведро, бок коровы
        if (mg.squirt !== s.sq) { s.sq = mg.squirt; s.burst = { sd: mg.hand ? 1 : -1 }; }
      }
      const ph = (t - T.sq0) / 0.36, i = mg ? mg.strokes : Math.floor(ph), u = ph - Math.floor(ph);
      const squeezing = !mg && t >= T.sq0 && t < T.sq1;
      for (const [sd, sg] of [['R', 1], ['L', -1]]) {
        let p;
        if (t < T.put) p = V().copy(bk.position).addScaledVector(side, sg * 0.14).add(V(0, 0.2, 0));      // руки на ведре
        else {
          const base = V().copy(teat).addScaledVector(side, sg * 0.06);
          const mine = squeezing && (i % 2 === (sd === 'R' ? 0 : 1));
          const pull = mg ? ((mg.hand ? 'R' : 'L') === sd ? 0.15 : mg.pull) : mine ? Math.sin(u * Math.PI) : 0;
          p = base.add(V(0, -0.03 - pull * 0.07, 0));
          if (t > T.up) p.lerp(r.W(sg * 0.2, 0.55, 0.15), EASE.sio(clamp((t - T.up) / 0.3, 0, 1)));
        }
        r.ik(sd, p.addScaledVector(toMe, 0.05), r.W(sg * 0.6, 0.3, -0.2), w);
        r.hand(sd, V(0, -1, 0).addScaledVector(toMe, -0.4), side, w * 0.7);
      }
      if ((squeezing && i !== s.last && u > 0.35) || s.burst) {
        const sd = s.burst ? s.burst.sd : (i % 2 === 0 ? 1 : -1); s.last = i; if (s.burst) s.fill = Math.min(0.85, (mg ? mg.strokes / mg.n : 1) * 0.85) - 0.85 / 6; s.burst = null;
        const from = V().copy(teat).addScaledVector(side, sd * 0.06).add(V(0, -0.12, 0));
        for (let j = 0; j < 7; j++) FX.drop(from.clone().add(V(rand(-0.01, 0.01), -j * 0.02, rand(-0.01, 0.01))), V(rand(-0.05, 0.05), -1.2 - j * 0.15, rand(-0.05, 0.05)).addScaledVector(V().copy(bp).sub(from).setY(0), 1.2), '#fbf8ef', rand(0.016, 0.024), bp.y + 0.03 + s.fill * 0.18, { life: 0.6 });
        s.fill = Math.min(0.85, s.fill + 0.85 / 6);
        G.sfx && G.sfx('water_2', 0.12);
      }
      bk.userData.setFill(Math.max(0, s.fill - 0.05));
      r.look(teat, w);
    },
    stop() { clearMixes(); bk.removeFromParent(); },
  };
};

CAN.collect = o => !!(o.target && o.target.animal);
SCRIPTS.collect = (act, opts, r) => {
  const an = opts.target.animal, D = act.D, k = an.rec.k, sheep = k === 'sheep';
  const tool = sheep ? PR.shears() : null; if (tool) { world.add(tool); tool.scale.setScalar(0.001); }
  const TS = 1.5;   // ножницы крупнее — чтобы читались на фоне шерсти
  const g = an.a.g;
  // стрижём бок: три точки вдоль бока на нашей стороне; свинья — трюфель из земли у пятачка
  const ry = g.rotation.y, lxP = (r.o.x - g.position.x) * Math.cos(ry) - (r.o.z - g.position.z) * Math.sin(ry);
  const sx = Math.sign(lxP || 1);
  const pts = sheep ? [0.35, 0.05, -0.25].map(fz => { const p = animalPt(an, sx * 0.85, fz); p.y = G.ANIMALS[k].h * 0.55; return p; }) : [animalPt(an, sx * 0.4, 1.15)];
  if (!sheep) pts[0].y = 0.06;
  const T = { reach: 0.45, end: D - 0.15, hit: D * (ACT_HIT.collect || 0.6) };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [D - 0.45, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [0.4, sheep ? 0.45 : 1, 'out'], [D - 0.45, sheep ? 0.45 : 1], [T.end, 0, 'io']],
    lean: [[0, 0], [0.4, sheep ? 0.25 : 0.5, 'out'], [D - 0.45, sheep ? 0.25 : 0.45], [T.end, 0]],
  };
  const s = { snips: 0, item: null, dug: false };
  if (an._x) an._x.wag = D;
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      const side = r.dirW(1, 0, 0);
      if (sheep) {
        // ножницы: три прохода, на каждом — щёлк-щёлк и клочья шерсти
        const sc = t < D - 0.45 ? popScale(t, 0.05) : Math.max(0.001, 1 - EASE.in(clamp((t - D + 0.45) / 0.25, 0, 1)));
        tool.scale.setScalar(sc * TS);
        const seg = clamp((t - T.reach) / ((D - 0.6 - T.reach) / 3), 0, 2.999), i = Math.floor(seg), u = seg - i;
        const p = V().lerpVectors(pts[Math.min(i, 2)], pts[Math.min(i + 1, 2)], i < 2 ? EASE.sio(u) * 0.5 : 0);
        const reachK = EASE.sio(clamp(t / T.reach, 0, 1));
        const hp = V().lerpVectors(r.W(0.22, 0.6, 0.2), p, reachK);
        const open = 0.5 + 0.5 * Math.sin(t * 22);
        tool.userData.setOpen(open);
        tool.position.copy(hp); tool.quaternion.setFromUnitVectors(V(0, 1, 0), V().copy(p).sub(r.W(0, 0.9, 0)).normalize());
        if (t > T.reach && Math.floor(t * 22 / Math.PI) !== s.snips) { s.snips = Math.floor(t * 22 / Math.PI); if (s.snips % 2 === 0) FX.wool(V().copy(p).add(V(0, 0.02, 0)), 2); }
        r.ik('R', hp.clone().add(V(0, 0.03, 0)).addScaledVector(V().copy(r.o).sub(p).setY(0).normalize(), 0.05), r.W(0.6, 0.35, -0.2), w);
        r.hand('R', V().copy(p).sub(hp).add(V(0, -0.2, 0)), side, w * 0.6);
        // левая придерживает шерсть рядом
        const lp = V().copy(p).addScaledVector(V().copy(pts[2]).sub(pts[0]).normalize(), -0.12).add(V(0, 0.08, 0));
        r.ik('L', V().lerpVectors(r.W(-0.2, 0.55, 0.15), lp, reachK), r.W(-0.6, 0.35, -0.2), w);
        r.look(p, w);
      } else {
        // пятачок нашёл: копнуть ладонью и достать трюфель
        const p = pts[0], reachK = EASE.sio(clamp(t / T.reach, 0, 1));
        const dig = t > T.reach && t < T.hit ? Math.abs(Math.sin((t - T.reach) * 9)) : 0;
        if (t > T.reach && Math.random() < dt * 8 && t < T.hit) FX.soil(V().copy(p).add(V(0, 0.02, 0)), 2, 0.6);
        if (!s.item && t >= T.hit) {
          const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 0), PR.M('#4a3426')); m.castShadow = true; world.add(m); s.item = m; FX.sparkle(p, 6);
        }
        let hp = V().lerpVectors(r.W(0.2, 0.55, 0.2), V().copy(p).add(V(0, 0.06 + dig * 0.05, 0)), reachK);
        if (s.item) { const kk = EASE.out(clamp((t - T.hit) / 0.35, 0, 1)); hp = V().lerpVectors(V().copy(p).add(V(0, 0.06, 0)), r.W(0.3, 1.2, 0.2), kk); s.item.position.copy(hp).add(V(0, 0.05, 0)); s.item.rotation.y += dt * 4;
          if (t > T.hit + 0.5 && !s.gone) { s.gone = true; const it = s.item, from = it.position.clone(), q = { t: 0 }; after(d => { q.t += d; const k2 = clamp(q.t / 0.3, 0, 1); it.position.lerpVectors(from, r.W(0.25, 0.75, -0.1), EASE.in(k2)); it.scale.setScalar(1 - k2 * 0.95); if (k2 >= 1) { it.removeFromParent(); return false; } }); } }
        r.ik('R', hp, r.W(0.6, 0.35, -0.2), w); r.hand('R', V(0, -1, 0), side, w * 0.6);
        r.look(p, w);
      }
    },
    stop() { clearMixes(); if (tool) tool.removeFromParent(); if (s.item && !s.gone) s.item.removeFromParent(); },
  };
};
const ACT_HIT = { collect: 0.62 };

/* =================================================================
   КОЛОДЕЦ: крутить ворот — ведро поднимается — перелить в лейку
   ================================================================= */
let WELLX = null;
function setupWell() {
  const W0 = G.WELL; if (!W0) return;
  let wl = null; G.scene.traverse(o => { const c = o.children && o.children[0]; if (!wl && o.isGroup && c && /^Well/.test(c.name) && Math.hypot(o.position.x - W0.x, o.position.z - W0.z) < 1) wl = o; });
  if (!wl) return;
  wl.updateMatrixWorld(true);
  const a = -wl.rotation.y;           // локальная система колодца: ось ворота — локальная z
  const toLoc = v => { const dx = v.x - W0.x, dz = v.z - W0.z; return { x: dx * Math.cos(a) + dz * Math.sin(a), z: -dx * Math.sin(a) + dz * Math.cos(a) }; };
  const toW = (lx, y, lz) => V(W0.x + lx * Math.cos(-a) + lz * Math.sin(-a), y, W0.z - lx * Math.sin(-a) + lz * Math.cos(-a));
  // неподвижную ручку ворота из модели прячем (стягиваем её вершины в точку) — вместо неё своя, вращающаяся
  const v = V(), inv = new THREE.Matrix4();
  let hubY = 1.2, hubZ = 1.07, found = 0;
  wl.traverse(o => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position; inv.copy(o.matrixWorld).invert(); let changed = false;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); const l = toLoc(v);
      if (l.z > 1.03 && Math.abs(l.x) < 0.3 && v.y > 0.9 && v.y < 1.4) { found++; const c = toW(0, 1.2, 1.05).applyMatrix4(inv); p.setXYZ(i, c.x, c.y, c.z); changed = true; }
    }
    if (changed) { p.needsUpdate = true; o.geometry.computeBoundingSphere(); }
  });
  const crank = new THREE.Group(); crank.name = 'prop_crank';
  const wood = PR.M('#6e4b2e'), grip = PR.M('#8a6440');
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.06), wood); arm.position.set(0, -0.12, 0); arm.castShadow = true; crank.add(arm);
  const hg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.32, 7), grip); hg.rotation.x = Math.PI / 2; hg.position.set(0, -0.24, 0.16); hg.castShadow = true; crank.add(hg);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), wood); hub.rotation.x = Math.PI / 2; crank.add(hub);
  const piv = new THREE.Group(); piv.position.copy(toW(0, hubY, hubZ)); piv.rotation.y = -a; piv.add(crank); world.add(piv);
  // ведро на верёвке внутри сруба
  const bucket = PR.wellBucket(); bucket.visible = false; world.add(bucket);
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 4), PR.M('#b39a6a')); rope.visible = false; world.add(rope);
  WELLX = { piv, crank, bucket, rope, toW, center: V(W0.x, 0, W0.z), found, axleY: 1.72 };
  const it = G.inter.find(i => i.id === 'well');
  if (it) it.spot = () => { const p = toW(0.0, 0, 1.75), h = toW(0, 0, 1.05); return { x: p.x, z: p.z, fx: h.x, fz: h.z }; };
}
CAN.fill = () => !!WELLX;
SCRIPTS.fill = (act, opts, r) => {
  const X = WELLX; if (!X) return null;
  const D = act.D, turns = 2.25;
  const can = PR.can(); world.add(can); can.visible = false;
  const T = { reach: 0.35, crank1: 1.95, hop: 2.15, pour0: 2.45, pour1: 3.05, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.end - 0.3, 1], [T.end, 0, 'io']],
    turn: [[T.reach, 0], [T.crank1, turns, 'sio']],
    lean: [[0, 0], [T.reach, 0.15], [T.crank1, 0.15], [T.hop + 0.1, 0.05], [T.pour0, 0.2], [T.pour1, 0.25], [T.end, 0]],
  };
  const s = { landed: false, emit: 0 };
  const bucketTop = V().copy(X.center).setY(0.95);
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      const turn = key(K.turn, t), ang = turn * Math.PI * 2;
      X.crank.rotation.z = ang;
      X.piv.updateMatrixWorld(true);
      const gripW = X.crank.localToWorld(V(0, -0.24, 0.1));
      const gripOut = X.crank.localToWorld(V(0, -0.24, 0.24));
      // корпус покачивается в такт: на себя — от себя
      const sway = t > T.reach && t < T.crank1 ? Math.sin(ang) : 0;
      r.spine(key(K.lean, t) + sway * 0.1, sway * 0.08, 0, w);
      // ведро: из глубины к краю сруба, по пути капает
      const rise = clamp(turn / turns, 0, 1);
      if (t > T.reach) { X.bucket.visible = true; X.rope.visible = true; }
      if (t < T.hop) {
        X.bucket.position.copy(X.center).setY(lerp(-0.6, 0.78, EASE.sio(rise)));
        X.bucket.rotation.z = Math.sin(t * 5) * 0.06 * rise;
        if (rise > 0.3 && Math.random() < dt * 10) FX.drop(X.bucket.position.clone().add(V(rand(-0.08, 0.08), 0.02, rand(-0.08, 0.08))), V(0, -0.2, 0), '#8fd0ff', 0.018, -0.5, { life: 0.6 });
      }
      const ropeTop = V().copy(X.center).setY(X.axleY), ropeBot = X.bucket.position.clone().add(V(0, 0.2, 0));
      X.rope.position.lerpVectors(ropeTop, ropeBot, 0.5); X.rope.scale.y = Math.max(0.01, ropeTop.distanceTo(ropeBot));
      // руки на ручке ворота, потом — ведро в руки и перелить в лейку
      const side = r.dirW(1, 0, 0);
      if (t < T.hop) {
        const reachK = EASE.sio(clamp(t / T.reach, 0, 1));
        r.ik('R', V().lerpVectors(r.W(0.25, 0.6, 0.2), gripOut, reachK), r.W(0.6, 0.3, -0.2), w);
        r.ik('L', V().lerpVectors(r.W(-0.25, 0.6, 0.2), gripW, reachK), r.W(-0.6, 0.3, -0.2), w);
        const ax = V(0, 0, 1).transformDirection(X.crank.matrixWorld);
        r.hand('R', V(0, -1, 0), ax, w * reachK * 0.7); r.hand('L', V(0, -1, 0), ax, w * reachK * 0.7);
        r.look(X.bucket.position, w * 0.8);
      } else {
        // ведро «перепрыгивает» к нам в руки, лейка стоит у ног
        const holdP = r.W(0, 0.78, 0.38);
        const hk = EASE.sio(clamp((t - T.hop) / (T.pour0 - T.hop), 0, 1));
        if (!s.from) { s.from = X.bucket.position.clone(); X.rope.visible = false; }
        X.bucket.position.lerpVectors(s.from, holdP, hk); X.bucket.position.y += Math.sin(hk * Math.PI) * 0.4;
        X.bucket.rotation.set(0, r.yaw, 0);
        const canP = r.W(0.05, 0, 0.62);
        can.visible = t >= T.hop + 0.1; can.position.copy(canP).add(V(0, 0.2, 0)); can.rotation.set(0, r.yaw + Math.PI / 2, 0);
        const cs = popScale(t, T.hop + 0.1); can.scale.setScalar(t > T.end - 0.3 ? Math.max(0.001, 1 - EASE.in(clamp((t - T.end + 0.3) / 0.25, 0, 1))) : cs);
        // наклон ведра над лейкой
        const pk = clamp((t - T.pour0) / 0.25, 0, 1) * (1 - clamp((t - T.pour1) / 0.2, 0, 1));
        X.bucket.quaternion.setFromAxisAngle(_up, r.yaw).multiply(_q.setFromAxisAngle(V(1, 0, 0), EASE.sio(pk) * 1.1));
        X.bucket.updateMatrixWorld(true);
        if (pk > 0.6) {
          const lip = X.bucket.localToWorld(V(0, 0.18, 0.11));
          s.emit += dt * 110; while (s.emit > 1) { s.emit--; FX.drop(lip.clone().add(V(rand(-0.02, 0.02), 0, rand(-0.02, 0.02))), r.dirW(0, -0.5, 0.5).multiplyScalar(rand(0.5, 0.8)), '#8fd0ff', rand(0.02, 0.03), 0.24, { life: 0.6 }); }
          if (Math.random() < dt * 14) FX.splash(V().copy(canP).add(V(0, 0.24, 0)), 2);
        }
        if (t > T.pour1 + 0.15 && !s.gone) { s.gone = true; FX.sparkle(X.bucket.position, 4, '#bfe6ff'); }
        const bs = s.gone ? Math.max(0.001, 1 - EASE.in(clamp((t - T.pour1 - 0.15) / 0.25, 0, 1))) : 1; X.bucket.scale.setScalar(bs);
        const bl = X.bucket.localToWorld(V(-0.12, 0.12, 0)), br = X.bucket.localToWorld(V(0.12, 0.12, 0));
        const wb = w * (s.gone ? bs : 1);
        r.ik('L', bl, r.W(-0.6, 0.3, -0.2), wb); r.ik('R', br, r.W(0.6, 0.3, -0.2), wb);
        r.look(canP, w);
      }
    },
    stop() { can.removeFromParent(); X.bucket.visible = false; X.rope.visible = false; X.bucket.scale.setScalar(1); X.bucket.quaternion.identity(); X.crank.rotation.z = 0; },
  };
};

/* =================================================================
   ПЕЧЬ: помешать половником, пар из котелка
   ================================================================= */
CAN.cook = o => !!workSpot(o);
SCRIPTS.cook = (act, opts, r) => {
  const ws = workSpot(opts); if (!ws) return null;
  const D = act.D, ld = PR.ladle(); world.add(ld); ld.scale.setScalar(0.001);
  let pot = r.toL(V(ws.x, 0, ws.z)); const pd = Math.hypot(pot.x, pot.z), m = Math.min(pd, 0.52) / (pd || 1);
  pot = r.W(pot.x * m, 0.8, pot.z * m);
  const K = { w: [[0, 0], [0.25, 1, 'out'], [D - 0.45, 1], [D - 0.15, 0, 'io']], lean: [[0, 0], [0.4, 0.22], [D - 0.45, 0.22], [D - 0.15, 0]] };
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      r.spine(key(K.lean, t), 0, 0, w);
      const sc = t < D - 0.45 ? popScale(t, 0.05) : Math.max(0.001, 1 - EASE.in(clamp((t - D + 0.45) / 0.25, 0, 1)));
      ld.scale.setScalar(sc);
      // по кругу в котелке, в конце — постучать о край
      const a = (t - 0.3) * 6.5, stir = clamp((t - 0.3) / 0.3, 0, 1) * (1 - clamp((t - D + 0.6) / 0.3, 0, 1));
      const tipP = V().copy(pot).add(V(Math.cos(a) * 0.08 * stir, -0.02, Math.sin(a) * 0.08 * stir));
      const handP = V().copy(tipP).add(r.dirW(0.14, 0.36, -0.22));
      const dir = V().copy(tipP).sub(handP).normalize();
      ld.position.copy(handP).addScaledVector(dir, -0.1); ld.quaternion.setFromUnitVectors(V(0, 1, 0), dir);
      r.ik('R', handP, r.W(0.6, 0.35, -0.2), w * clamp(t / 0.25, 0, 1));
      r.hand('R', dir, r.dirW(0, 0, 1), w * 0.7);
      // левая — на краю котелка
      r.ik('L', V().copy(pot).add(r.dirW(-0.18, 0.04, -0.05)), r.W(-0.6, 0.35, -0.2), w * 0.8);
      if (Math.random() < dt * 9) FX.steam(V().copy(pot).add(V(0, 0.05, 0)), 1);
      if (Math.random() < dt * 4) FX.puff(V().copy(pot).add(V(rand(-0.06, 0.06), 0.01, rand(-0.06, 0.06))), V(0, 0.15, 0), 0.03, '#fff8e8', { life: 0.3, alpha: 0.8, grow: 1.6 });
      r.look(pot, w);
    },
    stop() { ld.removeFromParent(); },
  };
};

/* =================================================================
   РЫБАЛКА: удочку держим двумя руками (удочка и леска — pond.js)
   ================================================================= */
let ROD = null;
function findRod() { if (ROD && ROD.parent) return ROD; ROD = null; G.scene.traverse(o => { if (!ROD && o.isGroup && o.userData && o.userData.L && o.children.length) ROD = o; }); return ROD; }
const fishScript = (act, opts, r) => ({
  update(dt, r, t) {
    const rod = findRod(); if (!rod || !rod.visible) return;
    const w = clamp(t / 0.3, 0, 1);
    const d = V(0, 1, 0).applyQuaternion(rod.quaternion);
    const pL = V().copy(rod.position).addScaledVector(d, 0.52);
    r.ik('L', pL, r.W(-0.6, 0.3, -0.2), w * 0.9);
    r.hand('L', V().copy(pL).sub(r.pos('LowerArmL', V())).normalize(), d, w * 0.6);
  },
});
SCRIPTS.fish_wait = fishScript; SCRIPTS.fish_reel = fishScript; SCRIPTS.fish_cast = fishScript;


/* ---------- для модулей новых занятий (craftacts.js — ремёсла): свои сценарии в том же слое ---------- */
export const KIT = { SCRIPTS, CAN, key, EASE, mixClip, clearMixes, popScale, workSpot, grip, after, world, FX, PR, V, clamp, lerp, rand, get G() { return G; } };
