import * as THREE from 'three';
import * as CH from './character.js';
import { makeRig } from './actions.js';
import { heightAt } from './world.js';
import { sfx } from './audio.js';

/* =================================================================
   Люди на хуторе: соседи, коробейник, купец и гармонист (events.js).
   Те же шаблоны и анимации, что у героя (character.js), свой «водитель»:
   ходьба по точкам с обходом героя, разворот на месте, сесть на скамью
   и встать, разовые жесты, помахать рукой (IK), смотреть на героя,
   облачко с репликой над головой, шаги, коллайдер для героя.
   ================================================================= */

let G = null;          // { scene, colliders, ui, camera, P(), inside(), playerTemplate() }
export const LIST = [];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const sm = x => x * x * (3 - 2 * x);
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3(), _p = new THREE.Vector3(), _T = new THREE.Vector3(), _P = new THREE.Vector3(), _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const WARM = ['walk', 'idle_talk', 'yes', 'sit_enter', 'sit_idle', 'sit_exit', 'sit_talk'];

export function initNPC(ctx) {
  G = ctx;
  const st = document.createElement('style');
  st.textContent = `#ui .evb{position:absolute;left:0;top:0;transform:translate(-50%,-100%);background:var(--paper);color:var(--ink);border-radius:14px;padding:5px 11px 6px;font-weight:700;font-size:14px;line-height:1.25;box-shadow:0 4px 14px rgba(20,30,10,.28);pointer-events:none;white-space:nowrap;transition:opacity .25s;opacity:0;max-width:72vw}
#ui .evb:after{content:'';position:absolute;left:50%;bottom:-6px;margin-left:-7px;border-width:7px 7px 0;border-style:solid;border-color:var(--paper) transparent transparent}
#ui .evb small{display:block;font-size:11px;font-weight:800;color:var(--dim);margin-bottom:1px}`;
  document.head.appendChild(st);
}

// шаблон: если герой игрока такой же — запасной
function templateFor(def) { const own = G.playerTemplate && G.playerTemplate(); return def.t.find(t => t !== own) || def.t[0]; }
// [fix4:perfui] клипы человека переносятся на скелет заранее, в паузах между кадрами (CH.warmClips):
// preload зовут за 40–160 игровых минут до прихода. EXTRA — свои клипы людей (events.js: CAST base, жест коробейника)
const EXTRA = { marya: ['dance'], stepan: ['dance'], mikhey: ['idle_fold'], yakov: ['pickup_table'] }, clipsOf = def => ['idle', ...WARM, ...(EXTRA[def.id] || [])];
export const preload = def => CH.loadTemplate(templateFor(def)).then(p => (CH.warmClips(p, clipsOf(def)), p)).catch(() => null);

/* ---------- появиться ---------- */
export async function spawn(def, x, z, rot = 0) {
  const tid = templateFor(def);
  const proto = await CH.loadTemplate(tid);
  await CH.warmClips(proto, clipsOf(def), true);   // [fix4:perfui] обычно уже готово; при скачке времени — подождать пару секунд, но без рывков
  const inst = CH.createCharacter(proto, { t: tid, skin: 0, hair: null, top: null, bottom: null, ...def.look });
  bakeColors(inst, def.id + ':' + tid);
  const k = def.k || 1;
  inst.g.scale.setScalar(inst.scale * k);
  inst.g.position.set(x, heightAt(x, z), z); inst.g.rotation.y = rot;
  inst.g.userData.dyn = true;          // подвижная тень (shadowcache.js)
  inst.g.name = 'npc_' + def.id;
  G.scene.add(inst.g);
  CH.play(inst, 'idle', { fade: 0 }); CH.updateCharacter(inst, Math.random() * 2);
  // в кадр и в тень — только когда виден: сфера по позе покоя с запасом на шаги и жесты
  inst.g.updateMatrixWorld(true);
  try { inst.mesh.computeBoundingSphere(); inst.mesh.boundingSphere.radius *= 1.6; inst.mesh.frustumCulled = true; } catch (e) { inst.mesh.frustumCulled = false; }
  const n = {
    def, inst, g: inst.g, k, rig: null, mode: 'stand', path: null, pi: 0, v: 0, speed: def.speed || 1.15,
    then: null, faceRot: null, onTurned: null, base: 'idle', once: 0, wave: 0, waveW: 0, lookW: 0, lookOn: true,
    seat: null, bub: null, bubT: 0, col: { x, z, r: 0.3 }, stepT: -1, warm: WARM.slice(), hold: null, t: Math.random() * 10, dead: false,
  };
  G.colliders.push(n.col);
  LIST.push(n);
  return n;
}
export function remove(n) {
  if (!n || n.dead) return; n.dead = true;
  const i = LIST.indexOf(n); if (i >= 0) LIST.splice(i, 1);
  const c = G.colliders.indexOf(n.col); if (c >= 0) G.colliders.splice(c, 1);
  if (n.bub) n.bub.remove();
  n.inst.mesh.material = [];          // материал и геометрия с цветами — общие для этого человека (кэш), не выбрасываем
  CH.disposeCharacter(n.inst);
}
// Один материал на человека: цвета частей (кожа, рубаха, волосы…) — в вершинах.
// У шаблона 6–9 материалов = 6–9 вызовов отрисовки и столько же в тени; так — по одному.
// Геометрия с цветами и материал кэшируются на человека: позиции, нормали, кости — общие с шаблоном.
const baked = {};
function bakeColors(inst, key) {
  const mesh = inst.mesh;
  let b = baked[key];
  if (!b) {
    const src = mesh.geometry, mats = mesh.material, idx = src.index.array, n = src.attributes.position.count;
    const geo = new THREE.BufferGeometry();
    for (const a in src.attributes) geo.setAttribute(a, src.attributes[a]);
    geo.setIndex(src.index);
    const col = new Float32Array(n * 3);
    for (const gr of src.groups) { const c = mats[gr.materialIndex].color; for (let i = gr.start, e = Math.min(idx.length, gr.start + gr.count); i < e; i++) { const v = idx[i] * 3; col[v] = c.r; col[v + 1] = c.g; col[v + 2] = c.b; } }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.addGroup(0, idx.length, 0);
    const mat = npcMat();
    b = baked[key] = { geo, mat };
  }
  mesh.material.forEach(m => m.dispose());
  mesh.geometry = b.geo; mesh.material = [b.mat];
}
// [fix:core] материал человека и образец для прекомпайла шейдеров (warm.js): крошечный SkinnedMesh с тем же материалом —
// программа «сосед» собирается при загрузке, а не в момент прихода гостя
const npcMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, metalness: 0, name: 'npc' });
export function shaderSample() {
  const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
  g.setAttribute('position', f([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0], 3)); g.setAttribute('normal', f([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setAttribute('color', f([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(12).fill(0), 4)); g.setAttribute('skinWeight', f([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)); g.addGroup(0, 3, 0);
  const m = new THREE.SkinnedMesh(g, [npcMat()]), b = new THREE.Bone(); m.add(b); m.bind(new THREE.Skeleton([b])); m.visible = false; m.userData.dyn = true;
  return m;
}
export function removeAll() { while (LIST.length) remove(LIST[0]); }

/* ---------- команды ---------- */
// пройти по точкам [[x,z],…]; opt: { rot — куда повернуться в конце, then(), speed }
export function walk(n, pts, opt = {}) {
  if (n.mode === 'sit') { standUp(n, () => walk(n, pts, opt)); return; }
  n.path = pts; n.pi = 0; n.mode = 'walk'; n.then = opt.then || null; n.endRot = opt.rot ?? null; if (opt.speed) n.speed = opt.speed;
  n.once = 0;
}
export function face(n, rot, then) { n.faceRot = rot; n.onTurned = then || null; }
export function faceTo(n, x, z, then) { face(n, Math.atan2(x - n.g.position.x, z - n.g.position.z), then); }
// основной клип в покое: idle, idle_fold, dance, idle_talk…
export function setBase(n, clip, speed = 1) {
  n.base = clip; n.baseSpeed = speed;
  if (n.mode === 'stand' && !n.once) CH.play(n.inst, clip, { fade: 0.4, speed });
  if (n.mode === 'sit' && n.seat && n.seat.phase === 'idle' && !n.once) CH.play(n.inst, clip, { fade: 0.4, speed });
}
// разовый жест (yes, pickup_table, interact…), потом обратно к основному
export function gesture(n, clip, speed = 1) {
  if (n.mode === 'walk' || (n.mode === 'sit' && n.seat.phase !== 'idle')) return 0;
  const a = CH.play(n.inst, clip, { fade: 0.2, loop: false, restart: true, speed }); if (!a) return 0;
  n.once = Math.max(0.3, a.getClip().duration / speed - 0.2);
  return n.once;
}
export function wave(n, sec = 2.2) { n.wave = Math.max(n.wave, sec); }
export function say(n, text, sec = 3.6) {
  if (!n.bub) { n.bub = document.createElement('div'); n.bub.className = 'evb'; G.ui.appendChild(n.bub); }
  n.bub.innerHTML = `<small>${n.def.short || n.def.name}</small>${text}`;
  n.bubT = sec;
}
export function hush(n) { n.bubT = Math.min(n.bubT, 0.3); }

/* ---------- скамья ---------- */
function sitPose(n) {
  const c = CH.getClip(n.inst.proto, 'sit_idle'), u = c.userData, f = u.ground.length >> 1, s = n.inst.scale * n.k;
  return { z: u.hipW[f * 3 + 2] * s, seatH: (u.buttMin[f] - u.ground[f]) * s };
}
// где встать перед сиденьем seat {x,z,y,rot}
export function seatStand(n, seat) { const sp = sitPose(n); return { x: seat.x - Math.sin(seat.rot) * sp.z, z: seat.z - Math.cos(seat.rot) * sp.z }; }
// дойти (по точкам pts) и сесть
export function goSit(n, pts, seat, then) {
  const st = seatStand(n, seat);
  walk(n, [...pts, [st.x, st.z]], { rot: seat.rot, then: () => sitNow(n, seat, then) });
}
export function sitNow(n, seat, then) {
  const sp = sitPose(n), st = seatStand(n, seat), enter = CH.getClip(n.inst.proto, 'sit_enter');
  n.g.position.set(st.x, 0, st.z); n.g.rotation.y = seat.rot; n.faceRot = null; n.path = null;
  CH.play(n.inst, 'sit_enter', { fade: 0.2, loop: false, restart: true });
  n.mode = 'sit'; n.once = 0;
  n.seat = { ...seat, lift: Math.max(0, (seat.y || 0) - sp.seatH), t: 0, D: enter.duration, phase: 'enter', then };
  if (!/^sit_/.test(n.base)) n.base = 'sit_idle';
}
// сразу сидя (при загрузке)
export function placeSitting(n, seat) {
  sitNow(n, seat); n.seat.t = n.seat.D; n.seat.phase = 'idle'; n.g.position.y = n.seat.lift; CH.play(n.inst, n.base, { fade: 0 });
}
export function standUp(n, then) {
  if (n.mode !== 'sit' || !n.seat) { if (then) then(); return; }
  const ex = CH.getClip(n.inst.proto, 'sit_exit');
  CH.play(n.inst, 'sit_exit', { fade: 0.2, loop: false, restart: true });
  n.seat.phase = 'exit'; n.seat.t = 0; n.seat.D = ex.duration; n.seat.then = then || null; n.once = 0;
}

/* ---------- кадр ---------- */
// [fix:core] LOD анимации: вне кадра или дальше LOD_FAR — клипы раз в 3 кадра (накопленным dt) и без IK;
// сидит без дела (дальше 8 м) и не смотрит на героя — раз в 2 кадра; в доме — раз в 4. Вблизи в кадре — каждый кадр, как было
const LOD_FAR = 20, _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
let lodN = 0;
function lodEvery(n, camD, inside) {
  if (inside) return 4;
  const m = n.inst.mesh;
  if (camD > LOD_FAR || (m.boundingSphere && !_fr.intersectsSphere(_sph.copy(m.boundingSphere).applyMatrix4(m.matrixWorld)))) return 3;
  if (camD > 8 && n.mode === 'sit' && n.seat && n.seat.phase === 'idle' && !n.once && n.lookW < 0.05 && n.waveW < 0.01 && !n.hold) return 2;
  return 1;
}
export function update(dt) {
  const P = G.P(), inside = G.inside();
  lodN++; G.camera.updateMatrixWorld(); _fr.setFromProjectionMatrix(_pm.multiplyMatrices(G.camera.projectionMatrix, G.camera.matrixWorldInverse));
  for (let i = LIST.length - 1; i >= 0; i--) step(LIST[i], dt, P, inside);
}
function gait(n) { const c = CH.getClip(n.inst.proto, 'walk'); return Math.max(0.2, c.userData.speed * n.inst.scale * n.k * (CH.GAIT_FIX.walk || 1)); }
function step(n, dt, P, inside) {
  const g = n.g, p = g.position; n.t += dt;
  if (n.warm.length) CH.getClip(n.inst.proto, n.warm.shift());   // заранее, по клипу за кадр
  g.visible = !inside;
  if (n.mode === 'walk') stepWalk(n, dt, P);
  else if (n.mode === 'sit') stepSit(n, dt);
  else {
    if (n.faceRot != null) {
      const d = wrap(n.faceRot - g.rotation.y);
      if (Math.abs(d) > 0.04) {
        g.rotation.y += Math.sign(d) * Math.min(Math.abs(d), dt * 3.2);
        if (!n.once) { const a = CH.play(n.inst, 'walk', { fade: 0.2 }); if (a) a.timeScale = 0.75; }
      } else { n.faceRot = null; if (!n.once) CH.play(n.inst, n.base, { fade: 0.3, speed: n.baseSpeed || 1 }); const f = n.onTurned; n.onTurned = null; if (f) f(); }
    } else if (!n.once && n.inst.curName === 'walk') CH.play(n.inst, n.base, { fade: 0.3, speed: n.baseSpeed || 1 });
    p.y = heightAt(p.x, p.z);
  }
  if (n.once > 0) { n.once -= dt; if (n.once <= 0) { n.once = 0; const b = n.mode === 'sit' ? (n.seat && n.seat.phase === 'idle' ? n.base : null) : n.base; if (b) CH.play(n.inst, b, { fade: 0.35, speed: n.baseSpeed || 1 }); } }
  const camD = G.camera.position.distanceTo(p), every = lodEvery(n, camD, inside);   // [fix:core] LOD
  n.lodT = (n.lodT || 0) + dt; if (n.lodPh == null) n.lodPh = (Math.random() * 12) | 0;
  const full = every === 1 || (lodN + n.lodPh) % every === 0;
  if (inside) { if (full) { n.inst.mixer.update(n.lodT); n.lodT = 0; } if (n.bub) n.bub.style.opacity = '0'; return; }   // в доме: только часы клипов
  if (full) { CH.updateCharacter(n.inst, n.lodT); n.lodT = 0; }
  // поверх клипа: помахать, смотреть на героя, держать вещь
  n.wave = Math.max(0, n.wave - dt);
  n.waveW += ((n.wave > 0 ? 1 : 0) - n.waveW) * Math.min(1, dt * 5);
  const near = P && Math.hypot(P.g.position.x - p.x, P.g.position.z - p.z) < 7.5;
  n.lookW += ((near && n.lookOn ? 0.8 : 0) - n.lookW) * Math.min(1, dt * 3);
  if ((every === 1 || (full && n.hold)) && camD < 40 && (n.waveW > 0.01 || n.lookW > 0.01 || n.hold)) overlay(n, dt, P);   // вещь в руках (гармонь) — вместе с клипом
  n.col.x = p.x; n.col.z = p.z;
  bubble(n, dt, camD);
}
function stepWalk(n, dt, P) {
  const g = n.g, p = g.position;
  let tg = n.path[n.pi], dx = tg[0] - p.x, dz = tg[1] - p.z, d = Math.hypot(dx, dz);
  const last = n.pi === n.path.length - 1;
  if (d < (last ? 0.1 : 0.55)) {
    n.pi++;
    if (n.pi >= n.path.length) {
      n.mode = 'stand'; n.v = 0; n.path = null; p.y = heightAt(p.x, p.z);
      CH.play(n.inst, n.base === 'sit_idle' ? 'idle' : n.base, { fade: 0.3, speed: n.baseSpeed || 1 });
      const f = n.then; n.then = null;
      if (n.endRot != null) face(n, n.endRot, f); else if (f) f();
      return;
    }
    tg = n.path[n.pi]; dx = tg[0] - p.x; dz = tg[1] - p.z; d = Math.hypot(dx, dz);
  }
  let wx = dx / (d || 1), wz = dz / (d || 1), blocked = false;
  // герой на пути: обходим сбоку, вплотную — ждём
  if (P) {
    const ox = P.g.position.x - p.x, oz = P.g.position.z - p.z, od = Math.hypot(ox, oz);
    if (od < 1.7 && od > 1e-3) {
      const ahead = (ox * wx + oz * wz) / od;
      if (ahead > 0.15) {
        const side = (ox * wz - oz * wx) > 0 ? 1 : -1, push = (1.7 - od) / 1.7 * 1.6;
        const nx = wx + wz * side * push, nz = wz - wx * side * push, l = Math.hypot(nx, nz) || 1; wx = nx / l; wz = nz / l;
        if (od < 0.7 && ahead > 0.6) { n.blockT = (n.blockT || 0) + dt; blocked = n.blockT < 2.5; }   // стоит на пути — подождём, потом протиснемся
        else n.blockT = 0;
      }
    }
  }
  const want = Math.atan2(wx, wz), df = wrap(want - g.rotation.y);
  g.rotation.y += Math.sign(df) * Math.min(Math.abs(df), dt * 4.2);
  const align = Math.max(0, Math.cos(df)), slow = last ? Math.min(1, d / 0.8) : 1;
  const far = Math.hypot(p.x, p.z) > 34 ? 2.2 : 1;   // в лесу, где никто не видит, — шагом пошире
  const vt = blocked ? 0 : n.speed * far * align * align * (0.35 + 0.65 * slow);
  n.v += (vt - n.v) * Math.min(1, dt * 4);
  p.x += Math.sin(g.rotation.y) * n.v * dt; p.z += Math.cos(g.rotation.y) * n.v * dt; p.y = heightAt(p.x, p.z);
  const a = CH.play(n.inst, 'walk', { fade: 0.25 });
  if (a) {
    a.timeScale = n.v > 0.08 ? clamp(n.v / gait(n), 0.45, 1.7) : (Math.abs(df) > 0.2 ? 0.7 : 0.25);
    // шаги (тихо, только вблизи)
    if (n.v > 0.2 && G.camera.position.distanceTo(p) < 16) {
      const u = a.getClip().userData, t = a.time;
      if (n.stepT >= 0) for (const s of u.steps) { const crossed = n.stepT <= t ? (s.t > n.stepT && s.t <= t) : (s.t > n.stepT || s.t <= t); if (crossed) sfx('step_grass', 0.45, { x: p.x, y: 0, z: p.z }); }
      n.stepT = t;
    } else n.stepT = -1;
  }
}
function stepSit(n, dt) {
  const s = n.seat, g = n.g; s.t += dt; const k = sm(clamp(s.t / s.D, 0, 1));
  if (s.phase === 'enter') { g.position.y = s.lift * k; if (s.t >= s.D) { s.phase = 'idle'; CH.play(n.inst, n.base, { fade: 0.3, speed: n.baseSpeed || 1 }); const f = s.then; s.then = null; if (f) f(); } }
  else if (s.phase === 'idle') g.position.y = s.lift;
  else if (s.phase === 'exit') {
    g.position.y = s.lift * (1 - k);
    if (s.t >= s.D - 0.1) {
      g.position.y = 0; n.mode = 'stand'; const f = s.then; n.seat = null;
      if (n.base === 'sit_idle' || n.base === 'sit_talk') n.base = 'idle';
      CH.play(n.inst, n.base, { fade: 0.25 }); if (f) f();
    }
  }
}
function overlay(n, dt, P) {
  if (!n.rig) n.rig = makeRig(n.inst);
  const r = n.rig; r.begin(); r.frame();
  if (n.hold) n.hold(r, dt, n);
  if (n.waveW > 0.01) {
    // правая рука поднята и качается из стороны в сторону
    const sh = r.pos('UpperArmR', _a), el = r.pos('LowerArmR', _b), fi = r.pos('FistR', _c);
    const reach = sh.distanceTo(el) + el.distanceTo(fi);
    const right = r.dirW(1, 0, 0, _p), fwd = r.dirW(0, 0, 1, _t);
    const sway = Math.sin(n.t * 8.5) * 0.32;
    _v.set(0, 0.92, 0).addScaledVector(right, 0.42).addScaledVector(fwd, 0.18).normalize();
    _q.setFromAxisAngle(fwd, -sway); _v.applyQuaternion(_q);
    const T = _T.copy(sh).addScaledVector(_v, reach * 0.93);
    const pole = _P.copy(sh).addScaledVector(right, 0.7).addScaledVector(UP, -0.35).addScaledVector(fwd, -0.25);
    r.ik('R', T, pole, n.waveW);
  }
  if (n.lookW > 0.01 && P) {
    P.a.head.getWorldPosition(_v); _v.y += 0.05;
    // только если герой перед лицом (не выворачиваем шею)
    const l = r.toL(_v, _b), ang = Math.abs(Math.atan2(l.x, l.z));
    const w = n.lookW * clamp(1 - (ang - 1.2) / 0.5, 0, 1);
    if (w > 0.01) r.look(_v, w);
  }
  r.seal();
}
function bubble(n, dt, camD) {
  if (!n.bub) return;
  n.bubT -= dt;
  if (n.bubT <= -0.5) { n.bub.remove(); n.bub = null; return; }
  const vis = n.bubT > 0 && camD < 32 && G.mode() === 'play';
  n.inst.head.getWorldPosition(_v); _v.y += 0.62 * n.k;
  _v.project(G.camera);
  if (_v.z > 1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { n.bub.style.opacity = '0'; return; }
  n.bub.style.opacity = vis ? '1' : '0';
  n.bub.style.transform = `translate(${((_v.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px,${((-_v.y * 0.5 + 0.5) * innerHeight).toFixed(1)}px) translate(-50%,-100%)`;
}
