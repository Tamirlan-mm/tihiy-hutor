import * as THREE from 'three';
import * as CH from './character.js';
import { KIT } from './actions.js';
import * as CM from './craftmodels.js';

/* =================================================================
   Движения героя в ремёслах — сценарии в том же слое, что и остальные
   дела (actions.js): клип даёт стойку и присед, руки идут по IK к
   реквизиту, реквизит живёт в мире и движется по ключам.

   gather      — подобрать шишку/камешек/перо, рассмотреть, в карман
   cheese      — налить молоко в сырницу, закрутить пресс, головку — на полку
   cheese_take — достать созревшую головку с полки
   smoke       — открыть коптильню, повесить рыбу, подбросить щепы, закрыть
   smoke_take  — снять копчёную рыбу
   craft       — собрать поделку на верстаке по деталям
   jam         — сварить варенье в медном тазу на шестке печи, разлить в банку

   Что именно делаем, crafts.js кладёт в job (setJob) перед actAnim.
   ================================================================= */
const { SCRIPTS, CAN, key, EASE, mixClip, clearMixes, popScale, grip, after, world, FX, V, clamp, rand } = KIT;

let job = null, C = null;
export function init(ctx) { C = ctx; }
export function setJob(j) { job = j; }
const snd = (n, v, fb) => { if (!C) return; if (C.hasSfx && !C.hasSfx(n) && fb) n = fb; C.sfx(n, v); };

// длительности: D — сценарий, hit — доля, в которую засчитывается результат (game.js зовёт fn)
Object.assign(CH.ACTIONS, {
  gather:      { clip: 'idle', D: 2.4, hit: 0.72, fb: { clip: 'harvest', speed: 1.45, to: 0.9, hit: 0.55 } },
  cheese:      { clip: 'idle', D: 6.4, hit: 0.88, fb: { clip: 'interact', speed: 0.8, hit: 0.6 } },
  cheese_take: { clip: 'idle', D: 2.8, hit: 0.68, fb: { clip: 'harvest', speed: 1.4, hit: 0.55 } },
  smoke:       { clip: 'idle', D: 5.6, hit: 0.8, fb: { clip: 'interact', speed: 0.8, hit: 0.6 } },
  smoke_take:  { clip: 'idle', D: 3.6, hit: 0.66, fb: { clip: 'interact', speed: 1, hit: 0.5 } },
  craft:       { clip: 'idle', D: 5.4, hit: 0.82, fb: { clip: 'interact', speed: 0.8, hit: 0.6 } },
  jam:         { clip: 'idle', D: 6.0, hit: 0.84, fb: { clip: 'interact', speed: 0.8, hit: 0.6 } },
});

const _v = V(), _w = V(), _q = new THREE.Quaternion(), UP = V(0, 1, 0);
const loc = (obj, x, y, z, out = V()) => obj.localToWorld(out.set(x, y, z));
// предмет «в карман»: дугой к бедру, сжимаясь
function pocket(r, it, dur = 0.35) {
  const from = it.position.clone(), s0 = it.scale.x, q = { t: 0 };
  FX.sparkle(from, 5);
  after(d => { q.t += d; const k = clamp(q.t / dur, 0, 1); it.position.lerpVectors(from, r.W(0.25, 0.75, -0.1), EASE.in(k)); it.position.y += Math.sin(k * Math.PI) * 0.22; it.scale.setScalar(s0 * (1 - EASE.in(k) * 0.95)); if (k >= 1) { it.removeFromParent(); return false; } });
}
const restR = r => r.W(0.2, 0.55, 0.15), restL = r => r.W(-0.2, 0.55, 0.15);
const poleR = r => r.W(0.6, 0.4, -0.2), poleL = r => r.W(-0.6, 0.4, -0.2);

/* =================================================================
   ПОДОБРАТЬ: присесть, взять двумя пальцами, поднять к глазам, в карман
   ================================================================= */
// job.obj — готовая горсть, или job.make() — собрать её только сейчас, когда герой уже подошёл (кучка на земле прячется)
CAN.gather = () => !!(job && job.kind === 'gather' && (job.obj || job.make));
SCRIPTS.gather = (act, opts, r) => {
  const j = job; job = null; if (!j) return null;
  const it = j.obj || (j.make && j.make()); if (!it) return null;
  const D = act.D, p0 = it.position.clone();
  const T = { reach: 0.6, grab: 0.72, up: 1.25, look: 1.7, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.22, 1, 'out'], [T.look + 0.1, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [T.reach, 0.95, 'out'], [T.grab + 0.08, 0.95], [T.up, 0.15, 'io'], [T.end, 0, 'io']],
    lean: [[0, 0], [T.reach, 0.6, 'out'], [T.grab + 0.08, 0.6], [T.up, 0.05, 'io'], [T.look, 0.1], [T.end, 0]],
  };
  const s = { got: false, gone: false, rot: 0 };
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      const showP = r.W(0.3, 1.4, 0.3);
      let hp;
      if (t < T.grab) hp = V().lerpVectors(restR(r), V().copy(p0).add(V(0, 0.05, 0)), EASE.sio(clamp(t / T.reach, 0, 1)));
      else {
        if (!s.got) { s.got = true; FX.dust(p0, 2, '#b8a888', 0.07); snd('rustle', 0.35, 'pop_1'); }
        const k = EASE.sio(clamp((t - T.grab) / (T.up - T.grab), 0, 1));
        if (!s.gone) {
          it.position.lerpVectors(p0, showP, k); it.position.y += Math.sin(k * Math.PI) * 0.06;
          if (t > T.up) { s.rot += dt * 2.6; it.rotation.y = s.rot; it.rotation.x = Math.sin(t * 3) * 0.3; }
          const sc = 1 + 0.25 * Math.sin(clamp((t - T.up) / 0.3, 0, 1) * Math.PI); it.scale.setScalar(sc);
          if (t > T.look) { s.gone = true; pocket(r, it); }
        }
        hp = s.gone ? V().lerpVectors(showP, restR(r), EASE.sio(clamp((t - T.look) / 0.4, 0, 1))) : V().copy(it.position).add(V(0, 0.035, 0));
      }
      r.ik('R', hp, poleR(r), w); r.hand('R', V(0, -1, 0).addScaledVector(r.dirW(0, 0, 1), 0.5), r.dirW(1, 0, 0), w * 0.6);
      // левая подходит рассмотреть находку вместе
      r.look(s.got && !s.gone ? it.position : p0, w);
    },
    stop() { clearMixes(); if (!s.gone) it.removeFromParent(); },
  };
};

/* =================================================================
   СЫР: молоко из кринки в сырницу → вороток пресса → головку на полку
   ================================================================= */
CAN.cheese = () => !!(job && job.kind === 'cheese' && job.press);
SCRIPTS.cheese = (act, opts, r) => {
  const j = job; job = null; if (!j || !j.press) return null;
  const D = act.D, pr = j.press, U = pr.userData;
  const mold = loc(pr, U.moldTop.x, U.moldTop.y, U.moldTop.z);
  const toMe = V().copy(r.o).sub(mold).setY(0).normalize();
  const jg = CM.jug(); world.add(jg); jg.scale.setScalar(0.001);
  const wheel = CM.cheeseWheel(); wheel.children[0].material = CM.C('#f6f1e2'); wheel.visible = false; world.add(wheel);
  const slot = U.wheels[j.slot || 0], slotP = slot.getWorldPosition(V()).add(V(0, 0.05, 0));
  const T = { lift: 0.5, pour0: 1.0, pour1: 2.2, put: 2.6, press0: 2.8, press1: 4.5, up: 4.9, carry: 5.7, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.carry + 0.15, 1], [T.end, 0, 'io']],
    lean: [[0, 0], [T.lift, 0.15], [T.pour0, 0.25], [T.pour1, 0.25], [T.press0, 0.2], [T.press1, 0.3], [T.up, 0.25], [T.carry - 0.2, 0.45], [T.end, 0]],
    crouch: [[0, 0], [T.up + 0.2, 0], [T.carry - 0.25, 0.75, 'io'], [T.carry + 0.1, 0.75], [T.end, 0, 'io']],
    tilt: [[0, 0], [T.lift, 0.1], [T.pour0, 1.4, 'io'], [T.pour1 - 0.3, 1.75], [T.pour1, 0.2, 'io']],
  };
  const s = { fill: 0, emit: 0, whey: 0, spin: 0, creak: 0, placed: false };
  U.curd.visible = true; U.curd.scale.y = 0.001;
  const SY0 = U.screwUp, SY1 = U.screwDown, CB = U.curdBase;
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      // --- кринка: появилась в руке, поднялась над сырницей, наклон — льётся молоко
      if (t < T.put + 0.2) {
        const sc = t < T.put ? popScale(t, 0.05) : 1 - EASE.in(clamp((t - T.put) / 0.2, 0, 1));
        jg.scale.setScalar(Math.max(0.001, sc));
        const over = V().copy(mold).addScaledVector(toMe, 0.2).add(V(0, 0.28, 0));
        const kk = EASE.sio(clamp((t - 0.1) / (T.pour0 - 0.1), 0, 1)), kb = EASE.sio(clamp((t - T.pour1) / (T.put - T.pour1), 0, 1));
        jg.position.lerpVectors(r.W(0.22, 0.75, 0.28), over, kk).lerp(r.W(0.25, 0.7, 0.2), kb);
        const tilt = key(K.tilt, t);
        jg.quaternion.setFromAxisAngle(UP, Math.atan2(-toMe.x, -toMe.z));
        jg.quaternion.multiply(_q.setFromAxisAngle(V(1, 0, 0), tilt));
        jg.updateMatrixWorld(true);
        jg.userData.milk.visible = t < T.pour1 - 0.2;
        if (tilt > 1.2 && t < T.pour1 - 0.1) {
          const lip = jg.localToWorld(jg.userData.lip.clone());
          s.emit += dt * 70;
          while (s.emit > 1) { s.emit--; FX.drop(lip.clone().add(V(rand(-0.01, 0.01), 0, rand(-0.01, 0.01))), V().copy(mold).sub(lip).setY(0).multiplyScalar(1.6).add(V(rand(-0.05, 0.05), -0.2, rand(-0.05, 0.05))), '#fbf8ef', rand(0.014, 0.022), mold.y - 0.1 + s.fill * 0.09, { life: 0.5 }); }
          s.fill = Math.min(1, s.fill + dt / (T.pour1 - 0.4 - T.pour0));
          if (Math.random() < dt * 6) FX.splash(V().copy(mold).add(V(0, -0.1 + s.fill * 0.09, 0)), 1, '#fbf8ef');
        }
        // правая — за ручку кринки, левая придерживает дно
        const hd = V(0, 1, 0).applyQuaternion(jg.quaternion);
        grip(r, 'R', jg.localToWorld(V(0, 0.12, -0.1)), hd, poleR(r), w * clamp(t / 0.15, 0, 1), 1);
        r.ik('L', jg.localToWorld(V(0, 0.02, 0.03)), poleL(r), w * 0.85 * clamp((t - 0.25) / 0.3, 0, 1) * (1 - clamp((t - T.pour1) / 0.3, 0, 1)));
        r.look(mold, w);
      }
      // --- творог в сырнице: наливается, потом прижимается гнётом
      const sy = t < T.press0 ? SY0 : t < T.press1 ? SY0 + (SY1 - SY0) * EASE.sio((t - T.press0) / (T.press1 - T.press0)) : t < T.up ? SY1 + (SY0 - SY1) * EASE.sio((t - T.press1) / (T.up - T.press1)) : SY0;
      U.screw.position.y = sy;
      if (t >= T.press0 && t < T.up) { const sp = (t < T.press1 ? 1 : -1.6) * dt * 6.2; s.spin += sp; U.screw.rotation.y = s.spin; s.creak += Math.abs(sp); if (s.creak > 2.4) { s.creak = 0; snd('wood_drop', 0.12, 'click'); } }
      const curdH = Math.min(0.1 * s.fill, Math.max(0.045, (t < T.press1 ? sy : SY1) - CB));
      if (!s.placed) U.curd.scale.y = Math.max(0.001, curdH);
      // сыворотка: каплет из носика в мисочку
      if (t > T.press0 + 0.5 && t < T.press1 + 0.2) {
        if (Math.random() < dt * 14) { const sp = loc(pr, U.spout.x, U.spout.y, U.spout.z); FX.drop(sp, V(rand(-0.02, 0.02), -0.3, rand(-0.02, 0.02)), '#efe7b0', 0.014, loc(pr, U.bowl.x, U.bowl.y, U.bowl.z).y, { life: 0.8 }); }
        s.whey = Math.min(1, s.whey + dt * 0.6); U.whey.visible = true; U.whey.scale.setScalar(0.4 + s.whey * 0.6);
      }
      // --- руки на воротке: обе за концы, ходят по кругу
      if (t >= T.put && t < T.up + 0.1) {
        const k = clamp((t - T.put) / 0.25, 0, 1) * (1 - clamp((t - T.up) / 0.2, 0, 1));
        U.handle.updateMatrixWorld(true);
        const a = U.handle.localToWorld(V(-0.19, 0, 0)), b = U.handle.localToWorld(V(0.19, 0, 0));
        // правой — тот конец, что правее героя
        const ra = r.toL(a).x > r.toL(b).x;
        const pR = ra ? a : b, pL = ra ? b : a, hd = V().copy(b).sub(a).normalize();
        grip(r, 'R', pR, hd, poleR(r), w * k, 0.8); grip(r, 'L', pL, hd, poleL(r), w * k, 0.8);
        r.look(mold, w);
      }
      // --- снять головку из сырницы и положить на полку дозревать
      if (t >= T.up) {
        if (!wheel.visible) { wheel.visible = true; U.curd.visible = false; s.placed = true; wheel.scale.set(1, 0.6, 1); }
        const k = EASE.sio(clamp((t - T.up) / (T.carry - T.up), 0, 1));
        const p = V().lerpVectors(V().copy(mold).add(V(0, -0.06, 0)), slotP, k); p.y += Math.sin(k * Math.PI) * 0.25;
        wheel.position.copy(p); wheel.rotation.y = k * 1.2;
        if (t >= T.carry && wheel.parent) { wheel.removeFromParent(); FX.dust(slotP, 2, '#efe9da', 0.06); }
        const side = r.dirW(1, 0, 0);
        const wr = w * (1 - clamp((t - T.carry) / 0.3, 0, 1));
        r.ik('R', V().copy(p).addScaledVector(side, 0.13), poleR(r), wr); r.ik('L', V().copy(p).addScaledVector(side, -0.13), poleL(r), wr);
        r.hand('R', V().copy(side).negate().add(V(0, -0.5, 0)), r.dirW(0, 0, 1), wr * 0.7); r.hand('L', V().copy(side).add(V(0, -0.5, 0)), r.dirW(0, 0, 1), wr * 0.7);
        r.look(p, w);
      }
    },
    stop() {
      clearMixes(); jg.removeFromParent(); wheel.removeFromParent();
      U.curd.visible = false; U.screw.position.y = SY0; U.whey.visible = false;
    },
  };
};

// достать созревшую головку с полки
CAN.cheese_take = () => !!(job && job.kind === 'cheese_take' && job.press);
SCRIPTS.cheese_take = (act, opts, r) => {
  const j = job; job = null; if (!j || !j.press) return null;
  const D = act.D, U = j.press.userData, slot = U.wheels[j.slot || 0];
  const p0 = slot.getWorldPosition(V()).add(V(0, 0.05, 0));
  const wheel = CM.cheeseWheel(); world.add(wheel); wheel.visible = false;
  const T = { reach: 0.6, grab: 0.75, up: 1.4, show: 1.85, end: D - 0.15 };
  const K = {
    w: [[0, 0], [0.25, 1, 'out'], [T.show + 0.15, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [T.reach, 0.8, 'out'], [T.grab + 0.1, 0.8], [T.up, 0.05, 'io'], [T.end, 0]],
    lean: [[0, 0], [T.reach, 0.45, 'out'], [T.grab + 0.1, 0.45], [T.up, 0.05, 'io'], [T.end, 0]],
  };
  const s = { got: false, gone: false };
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      const showP = r.W(0.16, 1.32, 0.36), side = r.dirW(1, 0, 0);
      let p;
      if (t < T.grab) p = V().lerpVectors(r.W(0, 0.6, 0.2), p0, EASE.sio(clamp(t / T.reach, 0, 1)));
      else {
        if (!s.got) { s.got = true; slot.visible = false; wheel.visible = true; snd('collect', 0.4); }
        const k = EASE.sio(clamp((t - T.grab) / (T.up - T.grab), 0, 1));
        p = V().lerpVectors(p0, showP, k);
        if (!s.gone) { wheel.position.copy(p); wheel.rotation.set(Math.max(0, t - T.up) * 1.2, r.yaw + (t - T.grab) * 0.8, 0); }
        if (t > T.show && !s.gone) { s.gone = true; pocket(r, wheel, 0.4); }
      }
      const wr = w * (s.gone ? 1 - clamp((t - T.show) / 0.3, 0, 1) : 1);
      r.ik('R', V().copy(p).addScaledVector(side, 0.14), poleR(r), wr); r.ik('L', V().copy(p).addScaledVector(side, -0.14), poleL(r), wr);
      r.hand('R', V().copy(side).negate().add(V(0, -0.4, 0)), r.dirW(0, 0, 1), wr * 0.7); r.hand('L', V().copy(side).add(V(0, -0.4, 0)), r.dirW(0, 0, 1), wr * 0.7);
      r.look(s.gone ? p0 : wheel.position, w);
    },
    stop() { clearMixes(); if (!s.gone) wheel.removeFromParent(); },
  };
};

/* =================================================================
   КОПТИЛЬНЯ: дверца → рыба на крюки → щепа в топку → дверца
   ================================================================= */
function doorAt(t, t0, t1, open) { const k = EASE.sio(clamp((t - t0) / (t1 - t0), 0, 1)); return open ? k : 1 - k; }
const DOOR_OPEN = -2.2;
CAN.smoke = () => !!(job && job.kind === 'smoke' && job.house);
SCRIPTS.smoke = (act, opts, r) => {
  const j = job; job = null; if (!j || !j.house) return null;
  const D = act.D, H = j.house, U = H.userData, n = Math.min(j.n || 2, U.fish.length);
  const T = { open0: 0.25, open1: 0.75, hang0: 0.9, per: 0.85, chips0: 0, chips1: 0, close0: 0, close1: 0, end: D - 0.15 };
  T.chips0 = T.hang0 + n * T.per + 0.1; T.chips1 = T.chips0 + 0.9; T.close0 = T.chips1 + 0.15; T.close1 = T.close0 + 0.5;
  const K = {
    w: [[0, 0], [0.22, 1, 'out'], [T.close1 + 0.1, 1], [T.end, 0, 'io']],
    crouch: [[0, 0], [T.chips0 - 0.2, 0], [T.chips0 + 0.2, 0.85, 'io'], [T.chips1 - 0.1, 0.85], [T.close0 + 0.1, 0, 'io']],
    lean: [[0, 0], [T.open1, 0.1], [T.hang0, 0.18], [T.chips0 - 0.1, 0.18], [T.chips0 + 0.2, 0.4], [T.chips1, 0.4], [T.close0 + 0.1, 0.1], [T.end, 0]],
  };
  for (const f of U.fish) { f.visible = false; f.userData.smoke(0); }
  const hookW = U.fish.map(f => f.getWorldPosition(V()));
  const s = { hung: 0, chips: false, flying: null };
  const mouth = loc(H, U.mouth.x, U.mouth.y, U.mouth.z);
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      mixClip('crouch_idle', key(K.crouch, t));
      r.spine(key(K.lean, t), 0, 0, w);
      // дверца: открыть в начале, закрыть в конце; рука — на ручке
      const open = t < T.close0 ? doorAt(t, T.open0, T.open1, true) : doorAt(t, T.close0, T.close1, false);
      U.door.rotation.y = DOOR_OPEN * open;
      U.door.updateMatrixWorld(true);
      const hdl = U.door.localToWorld(U.handle.clone());
      const onDoor = (t < T.open1 + 0.1) || (t > T.close0 - 0.15 && t < T.close1 + 0.05);
      // рыба: из руки — на крюк, по одной
      let hand = null;
      for (let i = 0; i < n; i++) {
        const t0 = T.hang0 + i * T.per, t1 = t0 + T.per * 0.75, f = U.fish[i];
        if (t < t0) continue;
        const k = EASE.sio(clamp((t - t0) / (t1 - t0), 0, 1));
        const from = r.W(0.22, 0.95, 0.25), p = V().lerpVectors(from, hookW[i], k); p.y += Math.sin(k * Math.PI) * 0.12;
        f.visible = true; f.scale.setScalar(t - t0 < 0.15 ? Math.max(0.01, popScale(t, t0, 0.15)) : 1);
        f.position.copy(f.parent.worldToLocal(p.clone()));
        if (t < t1 + 0.05) hand = p;
        if (k >= 1 && s.hung <= i) { s.hung = i + 1; snd('collect', 0.25); }
      }
      // щепа в топку левой, топка разгорается
      if (t > T.chips0 && t < T.chips1 + 0.1) {
        const k = clamp((t - T.chips0) / (T.chips1 - T.chips0), 0, 1);
        if (!s.chips && k > 0.55) { s.chips = true; FX.chips(V().copy(mouth).add(r.dirW(0, 0.1, -0.15)), V().copy(mouth).sub(r.o).setY(0).normalize().multiplyScalar(0.3), 8); snd('wood_drop', 0.35); }
        const lp = V().lerpVectors(r.W(-0.18, 0.55, 0.3), V().copy(mouth).add(V(0, 0.12, 0)).addScaledVector(V().copy(r.o).sub(mouth).setY(0).normalize(), 0.12), Math.sin(k * Math.PI));
        r.ik('L', lp, poleL(r), w);
      }
      const glow = clamp((t - T.chips0 - 0.5) / 1.2, 0, 1);
      U.glow.color.setRGB(1, 0.45, 0.12).multiplyScalar(glow * 0.9);
      if (glow > 0.3 && Math.random() < dt * 5) { const pp = loc(H, U.pipe.x, U.pipe.y, U.pipe.z); FX.puff(pp, V(rand(-0.05, 0.05), 0.5, rand(-0.05, 0.05)), 0.18, '#b9b4aa', { life: 1.8, alpha: 0.4, grow: 3, drag: 0.3 }); }
      if (onDoor) grip(r, 'R', hdl, V(0, 1, 0), poleR(r), w, 0.7);
      else if (hand) { r.ik('R', V().copy(hand).add(V(0, 0.03, 0)), poleR(r), w); r.hand('R', V(0, 1, 0), r.dirW(1, 0, 0), w * 0.5); }
      else r.ik('R', restR(r), poleR(r), w * 0.3);
      r.look(hand || (t > T.chips0 && t < T.chips1 ? mouth : hdl), w);
    },
    stop() { clearMixes(); U.door.rotation.y = 0; },
  };
};

CAN.smoke_take = () => !!(job && job.kind === 'smoke_take' && job.house);
SCRIPTS.smoke_take = (act, opts, r) => {
  const j = job; job = null; if (!j || !j.house) return null;
  const D = act.D, H = j.house, U = H.userData, n = Math.min(j.n || 2, U.fish.length);
  const T = { open0: 0.2, open1: 0.65, take0: 0.75, per: 0.6, close0: 0, close1: 0, end: D - 0.15 };
  T.close0 = T.take0 + n * T.per + 0.1; T.close1 = T.close0 + 0.45;
  const K = { w: [[0, 0], [0.22, 1, 'out'], [T.close1 + 0.1, 1], [T.end, 0, 'io']], lean: [[0, 0], [T.open1, 0.15], [T.close0, 0.15], [T.end, 0]] };
  const base = U.fish.map(f => f.position.clone());
  for (let i = 0; i < U.fish.length; i++) { U.fish[i].visible = i < n; U.fish[i].userData.smoke(1); }
  const s = { taken: 0 };
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      r.spine(key(K.lean, t), 0, 0, w);
      const open = t < T.close0 ? doorAt(t, T.open0, T.open1, true) : doorAt(t, T.close0, T.close1, false);
      U.door.rotation.y = DOOR_OPEN * open; U.door.updateMatrixWorld(true);
      const hdl = U.door.localToWorld(U.handle.clone());
      let hand = null;
      for (let i = 0; i < n; i++) {
        const t0 = T.take0 + i * T.per, f = U.fish[i];
        if (t < t0 || !f.visible) continue;
        const k = EASE.sio(clamp((t - t0) / (T.per * 0.8), 0, 1));
        const hook = f.parent.localToWorld(base[i].clone()), p = V().lerpVectors(hook, r.W(0.2, 1.1, 0.3), k);
        f.position.copy(f.parent.worldToLocal(p.clone())); hand = p;
        if (k >= 1 && s.taken <= i) {
          s.taken = i + 1; f.visible = false; f.position.copy(base[i]);
          const it = CM.fishModel(i); it.userData.smoke(1); it.position.copy(p); world.add(it); pocket(r, it, 0.3); snd('collect', 0.3);
        }
      }
      const onDoor = t < T.open1 + 0.1 || t > T.close0 - 0.15;
      if (onDoor) grip(r, 'R', hdl, V(0, 1, 0), poleR(r), w, 0.7);
      else if (hand) r.ik('R', V().copy(hand).add(V(0, 0.04, 0)), poleR(r), w);
      r.look(hand || hdl, w);
    },
    stop() { clearMixes(); U.door.rotation.y = 0; for (let i = 0; i < U.fish.length; i++) { U.fish[i].position.copy(base[i]); } },
  };
};

/* =================================================================
   ВЕРСТАК: поделка собирается по деталям, руки прикладывают каждую
   ================================================================= */
CAN.craft = () => !!(job && job.kind === 'craft' && job.core && job.at);
SCRIPTS.craft = (act, opts, r) => {
  const j = job; job = null; if (!j || !j.core) return null;
  const D = act.D, core = j.core, parts = core.userData.parts || [], at = j.at.clone();
  world.add(core); core.position.copy(at); if (j.lay) core.rotation.x = -Math.PI / 2;
  core.rotation.y = 0; core.quaternion.premultiply(_q.setFromAxisAngle(UP, r.yaw));
  core.updateMatrixWorld(true);
  const ws = parts.map(p => p.getWorldPosition(V()));
  const sc0 = parts.map(p => p.scale.x);
  parts.forEach(p => p.scale.setScalar(0.001));
  const T = { a: 0.45, b: 3.7, lift: 4.3, show: 4.55, end: D - 0.15 };
  const per = (T.b - T.a) / Math.max(1, parts.length);
  const K = { w: [[0, 0], [0.22, 1, 'out'], [T.show + 0.2, 1], [T.end, 0, 'io']], lean: [[0, 0], [0.4, 0.42], [T.b, 0.42], [T.lift, 0.1, 'io'], [T.end, 0]] };
  const s = { shown: 0, gone: false, spin: 0 };
  const showP = () => r.W(0.2, 1.38, 0.36);
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      r.spine(key(K.lean, t), 0, 0, w);
      // детали появляются одна за другой
      while (s.shown < parts.length && t >= T.a + s.shown * per) {
        const i = s.shown++; FX.sparkle(ws[i], 2, '#fff2a8'); if (i % 2 === 0) snd(j.sound || 'collect', 0.18, 'click');
        if (j.dust) FX.dust(ws[i], 1, j.dust, 0.05);
      }
      for (let i = 0; i < s.shown; i++) { const t0 = T.a + i * per; parts[i].scale.setScalar(sc0[i] * Math.max(0.001, popScale(t, t0, 0.2))); }
      // правая прикладывает деталь (лёгкий «тук»), левая придерживает основу
      const cur = Math.min(parts.length - 1, Math.max(0, s.shown - 1));
      if (t < T.b + 0.1) {
        const t0 = T.a + cur * per, u = clamp((t - t0) / per, 0, 1), tap = Math.sin(u * Math.PI);
        const pR = V().copy(ws[cur]).add(V(0, 0.05 + tap * 0.06, 0)).addScaledVector(r.dirW(0, 0, -1), 0.03);
        r.ik('R', V().lerpVectors(restR(r), pR, clamp(t / 0.4, 0, 1)), poleR(r), w);
        r.hand('R', V(0, -1, 0).addScaledVector(r.dirW(0, 0, 1), 0.6), r.dirW(1, 0, 0), w * 0.6);
        r.ik('L', V().lerpVectors(restL(r), V().copy(at).add(r.dirW(-0.16, 0.05, -0.02)), clamp(t / 0.5, 0, 1)), poleL(r), w);
        r.look(ws[cur], w);
      } else {
        // готово: поднять двумя руками, покрутить, в сумку
        const k = EASE.sio(clamp((t - T.b - 0.1) / (T.lift - T.b - 0.1), 0, 1));
        if (!s.gone) {
          core.position.lerpVectors(at, showP(), k);
          if (t > T.lift) { s.spin += dt * 2.2; core.quaternion.setFromAxisAngle(UP, r.yaw + s.spin); if (j.lay) core.quaternion.multiply(_q.setFromAxisAngle(V(1, 0, 0), -Math.PI / 2 + Math.min(1.2, (t - T.lift) * 4))); }
          if (t > T.lift && !s.sp) { s.sp = true; FX.sparkle(core.position, 8); snd('upgrade', 0.35, 'pop_1'); }
          if (t > T.show + 0.25) { s.gone = true; pocket(r, core, 0.45); }
        }
        const side = r.dirW(1, 0, 0), c = s.gone ? showP() : core.position, wr = w * (s.gone ? 1 - clamp((t - T.show - 0.25) / 0.3, 0, 1) : 1);
        r.ik('R', V().copy(c).addScaledVector(side, 0.17), poleR(r), wr); r.ik('L', V().copy(c).addScaledVector(side, -0.17), poleL(r), wr);
        r.look(c, w);
      }
    },
    stop() { if (!s.gone) core.removeFromParent(); },
  };
};

/* =================================================================
   ВАРЕНЬЕ: таз на шестке → фрукты из миски → мешать, пена и пар →
   ложкой в банку → крышечка → банка на полку
   ================================================================= */
const FRUIT = { berry: { c: '#b02a3a', size: 0.02 }, apple: { c: '#d9a03a', size: 0.03 }, orange: { c: '#ee8a2a', size: 0.03 } };
CAN.jam = () => !!(job && job.kind === 'jam');
SCRIPTS.jam = (act, opts, r) => {
  const j = job; job = null; if (!j) return null;
  const D = act.D, kind = j.jam || 'berry', fr = FRUIT[kind] || FRUIT.berry;
  // где таз: на месте чугунка (точка цели у печи), высота шестка
  const f = opts.spot ? V(opts.spot.fx, 0, opts.spot.fz) : r.W(0, 0, 0.55);
  const bp = V(f.x, r.o.y + 0.585, f.z);
  const toMe = V().copy(r.o).sub(bp).setY(0).normalize();
  const leftW = r.dirW(-1, 0, 0);
  const jarP = V().copy(bp).addScaledVector(leftW, 0.3).addScaledVector(toMe, 0.06);
  // чугунок на шестке на время прячем
  const hid = [];
  C && C.scene.traverse(o => { const c = o.children && o.children[0]; if (o.isGroup && o.visible && c && /^I_Pot_1$/.test(c.name) && o.getWorldPosition(_w).distanceTo(bp) < 0.35) { o.visible = false; hid.push(o); } });
  const bs = CM.basin(); bs.position.copy(bp); world.add(bs); bs.scale.setScalar(0.001);
  const jamCol = new THREE.Color(CM.JAM_COL[kind] || CM.JAM_COL.berry);
  bs.userData.mat.color.set(fr.c);
  const bowl = CM.fruitBowl(fr, kind === 'berry' ? 9 : 5); world.add(bowl); bowl.scale.setScalar(0.001);
  const sp = CM.spoon(); world.add(sp); sp.scale.setScalar(0.001);
  const jr = CM.jar(CM.JAM_COL[kind], CM.JAM_CAP[kind]); world.add(jr); jr.scale.setScalar(0.001); jr.position.copy(jarP);
  const jarBody = jr.children[0], cap = [jr.children[2], jr.children[3]];
  jarBody.material = jarBody.material.clone(); const glass = new THREE.Color('#dfe8e4');
  cap.forEach(c => { c.visible = false; });
  const T = { bowl0: 0.35, tip0: 0.9, tip1: 1.6, stir0: 1.75, stir1: 3.4, jar: 3.45, sc1: 3.6, sc2: 4.2, lid: 4.85, fly: 5.15, end: D - 0.15 };
  const K = { w: [[0, 0], [0.22, 1, 'out'], [T.fly, 1], [T.end, 0, 'io']], lean: [[0, 0], [0.4, 0.22], [T.stir1, 0.25], [T.sc1, 0.3], [T.lid, 0.3], [T.end, 0]] };
  const s = { fill: 0, fallen: 0, jar: 0, emit: 0, flew: false };
  const spoonRest = () => V().copy(bp).addScaledVector(toMe, 0.06).add(V(0, 0.06, 0));
  return {
    update(dt, r, t) {
      const w = key(K.w, t);
      r.spine(key(K.lean, t), 0, 0, w);
      // таз
      const bsc = t < T.fly ? popScale(t, 0.05, 0.25) : Math.max(0.001, 1 - EASE.in(clamp((t - T.fly - 0.2) / 0.3, 0, 1)));
      bs.scale.setScalar(bsc);
      // миска с фруктами: левой — к тазу и наклонить, фрукты сыплются
      if (t < T.tip1 + 0.35) {
        const k = EASE.sio(clamp((t - T.bowl0) / (T.tip0 - T.bowl0), 0, 1)), tip = EASE.io(clamp((t - T.tip0) / 0.35, 0, 1)) * (1 - EASE.io(clamp((t - T.tip1) / 0.3, 0, 1)));
        bowl.scale.setScalar(t < T.tip1 ? Math.max(0.001, popScale(t, T.bowl0 - 0.1, 0.2)) : Math.max(0.001, 1 - (t - T.tip1) / 0.35));
        const over = V().copy(bp).addScaledVector(toMe, 0.16).add(V(0, 0.26, 0));
        bowl.position.lerpVectors(r.W(-0.22, 0.78, 0.3), over, k);
        bowl.quaternion.setFromAxisAngle(UP, Math.atan2(-toMe.x, -toMe.z)).multiply(_q.setFromAxisAngle(V(1, 0, 0), tip * 1.9));
        bowl.updateMatrixWorld(true);
        if (tip > 0.6 && s.fallen < 14) {
          s.emit += dt * 24;
          while (s.emit > 1 && s.fallen < 14) { s.emit--; s.fallen++; const p = bowl.localToWorld(V(rand(-0.04, 0.04), 0.07, 0.08)); FX.solid('ball', p, V().copy(bp).sub(p).setY(0).multiplyScalar(2).add(V(0, 0.4, 0)), fr.size * 1.6, fr.c, { life: 0.6, floor: bp.y + 0.03 + s.fill * 0.06, bounce: 0.1, spin: 6 }); }
          bowl.userData.fruits.visible = s.fallen < 12;
          s.fill = Math.min(0.55, s.fill + dt * 0.7);
        }
        r.ik('L', bowl.localToWorld(V(-0.02, 0.0, -0.1)), poleL(r), w * clamp((t - 0.25) / 0.3, 0, 1));
        r.hand('L', V(0, 1, 0).applyQuaternion(bowl.quaternion).negate(), V(1, 0, 0).applyQuaternion(bowl.quaternion), w * 0.5);
      }
      // ложка: мешать по кругу, потом черпать в банку
      const ssc = t < T.lid ? popScale(t, T.stir0 - 0.2, 0.2) : Math.max(0.001, 1 - (t - T.lid) / 0.25);
      sp.scale.setScalar(t < T.stir0 - 0.2 ? 0.001 : ssc);
      let tip = spoonRest();
      if (t >= T.stir0 - 0.2 && t < T.jar) {
        const a = (t - T.stir0) * 6, st = clamp((t - T.stir0) / 0.25, 0, 1) * (1 - clamp((t - T.stir1) / 0.25, 0, 1));
        tip = V().copy(bp).add(V(Math.cos(a) * 0.09 * st, 0.035 + s.fill * 0.05, Math.sin(a) * 0.09 * st));
        if (t > T.stir0) {
          s.fill = Math.min(0.8, s.fill + dt * 0.08);
          bs.userData.mat.color.lerp(jamCol, dt * 0.6);
          if (Math.random() < dt * 7) FX.steam(V().copy(bp).add(V(0, 0.08, 0)), 1);
          if (Math.random() < dt * 10) FX.puff(V().copy(bp).add(V(rand(-0.12, 0.12), 0.02 + s.fill * 0.06, rand(-0.12, 0.12))), V(0, 0.05, 0), 0.03, '#f6c8c8', { life: 0.35, alpha: 0.75, grow: 1.5 });
        }
      } else if (t >= T.jar) {
        // два черпка: из таза дугой в банку
        const scoop = t < T.sc2 ? 0 : 1, t0 = scoop ? T.sc2 : T.sc1, u = clamp((t - t0) / 0.6, 0, 1);
        const top = V().copy(jarP).add(V(0, 0.17, 0)), dip = V().copy(bp).add(V(0, 0.04 + s.fill * 0.05, 0));
        const go = u < 0.5 ? EASE.sio(u / 0.5) : 1 - EASE.sio((u - 0.5) / 0.5);
        tip = V().lerpVectors(dip, top, go); tip.y += Math.sin(go * Math.PI) * 0.1;
        if (t < T.sc1) tip = V().lerpVectors(spoonRest(), dip, clamp((t - T.jar) / 0.15, 0, 1));
        if (t > T.lid - 0.05) tip = spoonRest();
        if (go > 0.92 && Math.random() < dt * 30) FX.drop(V().copy(top).add(V(rand(-0.01, 0.01), -0.02, rand(-0.01, 0.01))), V(0, -0.4, 0), CM.JAM_COL[kind], 0.012, jarP.y + 0.02 + s.jar * 0.07, { life: 0.4 });
        if (go > 0.9) s.jar = Math.min(1, s.jar + dt * 1.4);
      }
      // ручка ложки — к герою и вверх
      const hd = V().copy(toMe).multiplyScalar(0.55).add(V(0, 0.85, 0)).normalize();
      sp.position.copy(tip).addScaledVector(hd, 0.47); sp.quaternion.setFromUnitVectors(UP, V().copy(hd).negate());
      const grabP = V().copy(tip).addScaledVector(hd, 0.36);
      if (t >= T.stir0 - 0.25 && t < T.lid) { grip(r, 'R', grabP, V().copy(hd).negate(), poleR(r), w * clamp((t - T.stir0 + 0.25) / 0.25, 0, 1), 1); }
      // банка: появилась, наполняется, крышечка, — и на полку
      if (t >= T.jar - 0.1) {
        if (!s.flew) jr.scale.setScalar(Math.max(0.001, popScale(t, T.jar - 0.1, 0.2)));
        jarBody.material.color.copy(glass).lerp(jamCol, s.jar);
        if (t >= T.lid && !cap[0].visible) { cap.forEach(c => { c.visible = true; }); FX.sparkle(V().copy(jarP).add(V(0, 0.13, 0)), 4); snd('pop_1', 0.35); }
        if (t > T.lid - 0.25 && t < T.fly) r.ik('L', V().copy(jarP).add(V(0, 0.17, 0)).addScaledVector(toMe, 0.03), poleL(r), w * Math.sin(clamp((t - T.lid + 0.25) / (T.fly - T.lid + 0.25), 0, 1) * Math.PI));
        if (t >= T.fly && !s.flew) {
          s.flew = true;
          const to = j.shelf ? j.shelf.clone() : r.W(0.25, 0.75, -0.1), from = jr.position.clone(), q = { t: 0 };
          FX.sparkle(from, 5);
          after(d => { q.t += d; const k = clamp(q.t / 0.7, 0, 1); jr.position.lerpVectors(from, to, EASE.sio(k)); jr.position.y += Math.sin(k * Math.PI) * 0.4; jr.rotation.y += d * 4; if (k >= 1) { jr.removeFromParent(); if (j.onShelf) j.onShelf(); return false; } });
        }
      }
      r.look(t < T.jar ? bp : t < T.fly ? (t < T.sc1 ? bp : jarP) : (j.shelf || bp), w);
    },
    stop() {
      bs.removeFromParent(); bowl.removeFromParent(); sp.removeFromParent();
      if (!s.flew) { jr.removeFromParent(); if (j.onShelf) j.onShelf(); }
      hid.forEach(o => { o.visible = true; });
    },
  };
};
