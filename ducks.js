/* =================================================================
   Утки на пруду: селезень-кряква, утка и белые домашние.
   Плавают (за кормой — круги на воде), ныряют «свечкой» (хвост
   кверху, лапки гребут), иногда уходят под воду целиком и всплывают
   в другом месте, выходят на берег вразвалку, чистят перья, сидят,
   хлопают крыльями, крякают. Корм на воде — наперегонки к нему.
   Утка, что чистится на берегу, иногда роняет перо.
   ================================================================= */
import * as THREE from 'three';
import { POND, pondR } from './pond.js';
import { V, clamp, lerp, rand, angDiff, damp, piece, merged, blob, MAT, MAT2, trs, ZERO, Flock } from './critterkit.js';
import { iceOn, iceIn } from './seasons.js';   // [fix:content] зимой у берегов лёд: плавают только в открытой середине, по льду ходят

let G = null, K = null;
const WATER_Y = 0.1;
export const MAX = 8;
export const TYPES = {
  drake: { name: 'Селезень', body: '#b9b3a7', chest: '#6d3b27', head: '#2c6a3b', wing: '#8a8070' },
  hen:   { name: 'Утка',      body: '#8e6d4b', chest: '#9a7955', head: '#7a5c40', wing: '#715840' },
  white: { name: 'Белая утка', body: '#f3f0e8', chest: '#f6f3ec', head: '#f3f0e8', wing: '#e8e3d6' },
};
// берега, где утки выходят из воды (угол от центра пруда): север — к хутору, юг — дальний
const BEACHES = [4.95, 1.25];
export const FEED_A = 4.95;
const polar = (a, r) => ({ x: POND.x + Math.cos(a) * r, z: POND.z + Math.sin(a) * r });
export const FEED_STAND = polar(FEED_A, pondR(FEED_A) + 0.75);
export const FEED_WATER = polar(FEED_A, pondR(FEED_A) - 1.7);
const DOCK = { ax: 7.4, bx: 11.3, z: 10 };    // мостки: от берега к воде (см. pond.js)
// [fix:content] край открытой воды: зимой — внутренний край льда (seasons.js), лёд для уток — «берег» на высоте льда
let ice = false;
const ICE_Y = 0.122;
const edgeR = a => (ice ? iceIn(a) : pondR(a));
const onIce = (x, z) => { if (!ice) return false; const dx = x - POND.x, dz = z - POND.z; return Math.hypot(dx, dz) < pondR(Math.atan2(dz, dx)) + 0.08; };
// куда сыпать корм: зимой — за кромку льда, в открытую воду
export const feedWater = () => (ice ? polar(FEED_A, iceIn(FEED_A) - 0.5) : FEED_WATER);
const inWater = (x, z, m = 0) => { const dx = x - POND.x, dz = z - POND.z; return Math.hypot(dx, dz) < edgeR(Math.atan2(dz, dx)) - m; };

/* ---------- модель ---------- */
function duckParts() {
  const W = '#ffffff';
  const flat = p => { if (p.y < -0.05) p.y = -0.05 + (p.y + 0.05) * 0.35; };
  const body = merged([
    piece(blob(1), W, { s: [0.135, 0.1, 0.23], warp: flat, shade: (x, y) => 0.88 + 0.12 * clamp(y / 0.1, -1, 1) }),
    piece(new THREE.ConeGeometry(0.075, 0.16, 6), W, { p: [0, 0.035, -0.235], r: [-1.85, 0, 0], s: [1, 1, 0.45], shade: (x, y, z) => z < -0.28 ? 0.35 : 0.8 }),
  ]);
  const chest = merged([piece(blob(1), W, { s: [0.118, 0.092, 0.1], p: [0, 0.008, 0.125], warp: flat })]);
  const head = merged([
    piece(new THREE.CylinderGeometry(0.04, 0.05, 0.12, 6), W, { p: [0, 0.05, 0.008], r: [0.18, 0, 0] }),
    piece(blob(1), W, { s: [0.052, 0.056, 0.072], p: [0, 0.122, 0.032] }),
  ]);
  const face = merged([
    piece(new THREE.BoxGeometry(0.05, 0.02, 0.085), '#e6a83a', { p: [0, 0.108, 0.12], warp: p => { const k = 1 - (p.z + 0.0425) / 0.085 * 0.25; p.x *= k; if (p.z > 0.02 && p.y > 0) p.y -= 0.004; } }),
    piece(blob(0), '#141414', { s: 0.011, p: [0.046, 0.138, 0.06] }), piece(blob(0), '#141414', { s: 0.011, p: [-0.046, 0.138, 0.06] }),
  ]);
  const wing = merged([piece(blob(1), W, { s: [0.03, 0.066, 0.17], p: [0.004, -0.012, -0.088], r: [0.05, 0, 0], shade: (x, y, z) => z < -0.19 ? 0.6 : 0.93 })]);
  const LEG = '#ea8a2c';
  const leg = merged([
    piece(new THREE.CylinderGeometry(0.01, 0.011, 0.11, 5), LEG, { p: [0, -0.06, 0] }),
    piece(new THREE.ConeGeometry(0.042, 0.075, 3), LEG, { p: [0, -0.115, 0.03], r: [Math.PI / 2, 0, 0], s: [1, 1, 0.12] }),
  ]);
  return [
    { name: 'body', geo: body, tint: true }, { name: 'chest', geo: chest, tint: true, shadow: !G.isTouch }, { name: 'head', geo: head, tint: true, shadow: !G.isTouch },
    { name: 'face', geo: face, shadow: false }, { name: 'wing', geo: wing, tint: true, per: 2, mat: MAT2, shadow: !G.isTouch }, { name: 'leg', geo: leg, per: 2, mat: MAT2, shadow: false },
  ];
}

/* ---------- перья на берегу ---------- */
const feathers = [];   // меши по местам 0..2
function featherMesh() {
  const g = new THREE.Group();
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.quadraticCurveTo(0.035, 0.06, 0.012, 0.17); sh.lineTo(0, 0.18); sh.lineTo(-0.012, 0.17); sh.quadraticCurveTo(-0.03, 0.06, 0, 0);
  const vane = new THREE.Mesh(new THREE.ShapeGeometry(sh, 6), new THREE.MeshStandardMaterial({ color: '#f1ece0', roughness: 0.8, side: THREE.DoubleSide }));
  const quill = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.002, 0.21, 4), new THREE.MeshStandardMaterial({ color: '#e8dcc4', roughness: 0.6 })); quill.position.y = 0.095;
  g.add(vane, quill); g.userData.vane = vane;
  return g;
}
export const FCOL = { white: '#f2eee4', drake: '#5d5a52', hen: '#9b7a55', blue: '#3a5f9e' };

/* ---------- стая ---------- */
let flock = null, ripples = null;
const ducks = [];
const _root = new THREE.Matrix4(), _body = new THREE.Matrix4(), _loc = new THREE.Matrix4(), _m = new THREE.Matrix4(), _flip = new THREE.Vector3(-1, 1, 1);

export function init(ctx, kit) { G = ctx; K = kit; }
export function build(root) {
  flock = new Flock(root, duckParts(), MAX);
  ripples = K.ripples;
  for (let i = 0; i < 3; i++) { const f = featherMesh(); f.visible = false; G.scene.add(f); feathers.push(f); }
  for (const c of G.colliders) if (c.r < 2 && Math.hypot(c.x - POND.x, c.z - POND.z) < 7.5) near.push(c);   // камни на берегу
}
const near = [];
export function applyState() {
  ducks.length = 0;
  const list = G.S.cr.ducks;
  list.forEach((rec, i) => spawn(rec, i));
  for (let i = list.length; i < MAX; i++) flock.hide(i);
  flock.commit(list.length);
  refreshFeathers();
}
function tintDuck(i, c) {
  const t = TYPES[c] || TYPES.white;
  flock.tint('body', i, t.body); flock.tint('chest', i, t.chest); flock.tint('head', i, t.head); flock.tint('wing', i * 2, t.wing); flock.tint('wing', i * 2 + 1, t.wing);
}
function spawn(rec, i) {
  ice = iceOn();
  const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * (ice ? 0.9 : 2.2);   // [fix:content] зимой — в открытой воде
  const d = { rec, i, x: POND.x + (ice ? 0.6 : 0.8) + Math.cos(a) * r, z: POND.z + Math.sin(a) * r, y: WATER_Y, yaw: rand(0, 6.28), v: 0, st: 'float', t: rand(1, 4), tx: 0, tz: 0,
    ph: rand(0, 6), s: rec.c === 'white' ? 1.08 : 1, pitch: 0, roll: 0, hp: 0, hy: 0, sink: 0, land: 0, wing: 0, beat: 0, legL: 0, legR: 0,
    quack: rand(6, 25), rip: 0, lookT: 0, hyT: 0, peck: 0, peckT: 0, grain: -1, beach: 0, uw: 0 };
  ducks.push(d); tintDuck(i, rec.c);
  return d;
}
export function add(rec, i = G.S.cr.ducks.length - 1) {   // [fix:coop] i — место в стае (по сети приходят сразу несколько)
  const d = spawn(rec, i);
  // новая утка приходит с берега и плюхается в воду
  const p = polar(FEED_A + 0.3, pondR(FEED_A + 0.3) + 1.2); d.x = p.x; d.z = p.z; d.y = 0; d.land = 1; d.st = 'toWater'; d.beach = FEED_A + 0.3;
  flock.commit(ducks.length);
  return d;
}
export const list = () => ducks;

/* ---------- места ---------- */
const fishing = () => G.P && Math.abs(G.P.g.position.z - DOCK.z) < 0.9 && G.P.g.position.x > DOCK.ax + 1.5 && G.P.g.position.x < DOCK.bx + 0.3;
function okWater(x, z) {
  if (!inWater(x, z, ice ? 0.4 : 0.75)) return false;   // [fix:content] зимой открытая вода мала — отступ от льда меньше
  if (Math.abs(z - DOCK.z) < 1.3 && x < DOCK.bx + 0.8) return false;                 // у мостков не толкаемся
  if (fishing() && Math.hypot(x - (DOCK.bx + 1.3), z - DOCK.z) < (ice ? 1.2 : 2.3)) return false;  // не мешаем рыбаку
  return true;
}
function pickWater(d, far = 2.6) {
  for (let k = 0; k < 16; k++) {
    const a = rand(0, 6.28), L = rand(0.7, far), x = d.x + Math.cos(a) * L, z = d.z + Math.sin(a) * L;
    if (okWater(x, z)) { d.tx = x; d.tz = z; return; }
  }
  d.tx = POND.x + (ice ? 0.7 : 1.2); d.tz = POND.z + rand(-1, 1) * (ice ? 0.5 : 1);   // [fix:content] зимой — середина без льда
}
function pickLand(d) {
  const a = d.beach + rand(-0.22, 0.22), r = pondR(a) + rand(0.55, 1.4), p = polar(a, r);
  d.tx = p.x; d.tz = p.z;
}

/* ---------- поведение ---------- */
function setState(d, st, t) { d.st = st; d.t = t; }
function seekFood(d) {
  const i = K.grains.nearest(d.x, d.z, 7, true);
  if (i < 0) return false;
  d.grain = i; const p = K.grains.pos(i); d.tx = p.x; d.tz = p.z; setState(d, 'feed', 14); return true;
}
export function onScatter() { if (ducks.length) K.say('duck', POND.x, POND.z - 2, 0.85); for (const d of ducks) if (d.land < 0.5 && d.st !== 'dive') { d.st = 'float'; d.t = rand(0.2, 1.2); d.rush = true; } else if (d.land >= 0.5) { d.st = 'toWater'; d.t = 10; } }

export function update(dt, P, vis, hear = vis) {
  ice = iceOn();   // [fix:content]
  const h = G.mode === 'play' ? (G.S.min / 60) % 24 : 18.75;
  night = h >= 21.3 || h < 5.3;
  for (const d of ducks) {
    d.t -= dt;
    think(d, dt, P);
    move(d, dt, P);
    if (G.mode === 'play' && hear && !night && (d.quack -= dt) <= 0) {
      d.quack = rand(10, 32);
      if (d.st !== 'dive' && d.st !== 'dabble') { K.say(d.rec.c === 'drake' ? 'drake' : 'duck', d.x, d.z, rand(0.55, 0.9)); d.quacking = 0.5; }
    }
  }
  if (vis) pose(dt);
}
let night = false;
function think(d, dt, P) {
  const water = d.land < 0.5;
  // ночью утки спят на воде, спрятав клюв под крыло
  if (night && d.st !== 'rest' && d.st !== 'dive') { if (water) setState(d, 'rest', rand(30, 90)); else if (d.st !== 'toWater') setState(d, 'toWater', 15); }
  // герой рядом на берегу — утка уходит в воду
  if (!water && P && d.st !== 'toWater' && Math.hypot(P.g.position.x - d.x, P.g.position.z - d.z) < 1.5 && (P.vel || 0) > 0.5) { setState(d, 'toWater', 10); K.say('flutter', d.x, d.z, 0.4); d.flapT = 0.6; }
  switch (d.st) {
    case 'float': if (d.t <= 0) {
      if (d.rush && seekFood(d)) { d.rush = false; break; }
      if (!water) { setState(d, Math.random() < 0.6 ? 'toWater' : 'stand', rand(8, 12)); break; }   // [fix:content] на льду или берегу не «плавают»
      d.rush = false;
      if (K.grains.waterCount > 0 && seekFood(d)) break;
      const r = Math.random();
      if (r < 0.45) { pickWater(d); setState(d, 'swim', 12); }
      else if (r < 0.62) setState(d, 'dabble', rand(2, 3.8));
      else if (r < 0.7) { setState(d, 'dive', rand(1.6, 2.6)); d.uw = 0; K.splash(d.x, d.z, true); }
      else if (r < 0.78) setState(d, 'preen', rand(1.6, 3));
      else if (r < 0.84) { setState(d, 'flapUp', 1.1); }
      else if (r < 0.94 || d.rec.c === 'white') { d.beach = BEACHES[Math.random() < 0.7 ? 0 : 1] + rand(-0.15, 0.15); setState(d, 'toShore', 25); const p = polar(d.beach, pondR(d.beach) - 0.35); d.tx = p.x; d.tz = p.z; }
      else setState(d, 'float', rand(2, 5));
    } break;
    case 'swim': if (Math.hypot(d.tx - d.x, d.tz - d.z) < 0.15 || d.t <= 0) setState(d, 'float', rand(1, 4)); else if (!okWater(d.tx, d.tz)) pickWater(d); break;
    case 'dabble': case 'preen': case 'flapUp': if (d.t <= 0) setState(d, 'float', rand(0.8, 3)); break;
    case 'dive': {
      // под водой проплываем пару метров и всплываем
      if (d.uw === 0 && d.t < 1.4) { d.uw = 1; pickWater(d, 3.2); }
      if (d.t <= 0) { setState(d, 'float', rand(1, 3)); K.splash(d.x, d.z, false); d.shake = 0.5; }
    } break;
    case 'toShore': {
      if (Math.hypot(d.tx - d.x, d.tz - d.z) < 0.2) { pickLand(d); setState(d, 'walk', 10); }
      if (d.t <= 0) setState(d, 'float', 1);
    } break;
    case 'walk': if (Math.hypot(d.tx - d.x, d.tz - d.z) < 0.12 || d.t <= 0) setState(d, Math.random() < 0.5 ? 'lpreen' : 'stand', rand(2.5, 6)); break;
    case 'stand': if (d.t <= 0) { const r = Math.random(); if (r < 0.3) { pickLand(d); setState(d, 'walk', 8); } else if (r < 0.55) setState(d, 'lpreen', rand(2.5, 5)); else if (r < 0.75) setState(d, 'rest', rand(8, 20)); else if (r < 0.82) setState(d, 'flapUp', 1); else { setState(d, 'toWater', 15); } } break;
    case 'lpreen': {
      // перо: из дневного запаса, если чистится на берегу ([fix:content] не на льду)
      if (d.t < 1 && !d.dropped && K.featherReady() && !onIce(d.x, d.z)) { d.dropped = true; K.dropFeather(d.x + Math.cos(d.yaw) * 0.15, d.z - Math.sin(d.yaw) * 0.15, d.rec.c); }
      if (d.t <= 0) { d.dropped = false; setState(d, 'stand', rand(1, 3)); }
    } break;
    case 'rest': if (d.t <= 0) setState(d, d.land < 0.5 ? 'float' : 'stand', rand(1, 2)); break;
    case 'toWater': {
      const a = Math.atan2(d.z - POND.z, d.x - POND.x), p = polar(a, Math.max(0.3, edgeR(a) - 0.9)); d.tx = p.x; d.tz = p.z;   // [fix:content] зимой — к открытой воде
      if (inWater(d.x, d.z, 0.5)) { setState(d, 'float', rand(1, 3)); K.ripple(d.x, d.z, 0.5); }
      if (d.t <= 0) { d.x = p.x; d.z = p.z; setState(d, 'float', 1); }
    } break;
    case 'feed': {
      if (!K.grains.alive(d.grain)) { if (!seekFood(d)) setState(d, 'float', rand(1, 2)); break; }
      const p = K.grains.pos(d.grain), dd = Math.hypot(p.x - d.x, p.z - d.z);
      d.tx = p.x; d.tz = p.z;
      if (dd < 0.22) { d.peckT -= dt; if (d.peckT <= 0) { d.peckT = rand(0.3, 0.6); K.grains.eat(d.grain); d.peck = 1; K.ripple(p.x, p.z, 0.25); } }
      if (d.t <= 0) setState(d, 'float', 1);
    } break;
  }
}
function move(d, dt, P) {
  const st = d.st, going = st === 'swim' || st === 'toShore' || st === 'walk' || st === 'toWater' || st === 'feed' || (st === 'dive' && d.uw);
  let want = 0;
  if (going) {
    const dx = d.tx - d.x, dz = d.tz - d.z, dist = Math.hypot(dx, dz);
    const sp = st === 'feed' ? (dist > 0.7 ? 0.75 : 0.25) : st === 'walk' || st === 'toWater' ? 0.32 : st === 'dive' ? 1.1 : 0.34;
    if (dist > 0.08) {
      const ty = Math.atan2(dx, dz), da = angDiff(ty, d.yaw);
      d.yaw += clamp(da, -dt * 2.6, dt * 2.6);
      want = sp * Math.max(0.15, Math.cos(da)) * Math.min(1, dist / 0.3 + 0.2);
    }
  } else if (st === 'float' || st === 'preen') want = 0.03;   // лёгкий дрейф
  d.v += (want - d.v) * damp(3, dt);
  d.x += Math.sin(d.yaw) * d.v * dt; d.z += Math.cos(d.yaw) * d.v * dt;
  // вода или берег: высота, лапы
  const wet = inWater(d.x, d.z, 0.12) ? 1 : 0;
  d.land += ((1 - wet) - d.land) * damp(5, dt);
  if (wet) {
    // держимся в пруду и подальше от мостков
    const dx = d.x - POND.x, dz = d.z - POND.z, a = Math.atan2(dz, dx), R = edgeR(a) - 0.3, L = Math.hypot(dx, dz);
    if (L > R && st !== 'toShore' && st !== 'walk' && !(ice && st === 'feed')) { d.x = POND.x + dx / L * R; d.z = POND.z + dz / L * R; }   // [fix:content] R — край открытой воды; зимой за кормом выходят на лёд
    if (Math.abs(d.z - DOCK.z) < 0.75 && d.x < DOCK.bx + 0.25 && d.x > DOCK.ax) d.z = DOCK.z + Math.sign(d.z - DOCK.z || 1) * 0.75;
  }
  if (!wet && P) { const dx = d.x - P.g.position.x, dz = d.z - P.g.position.z, L = Math.hypot(dx, dz); if (L < 0.45 && L > 1e-4) { d.x = P.g.position.x + dx / L * 0.45; d.z = P.g.position.z + dz / L * 0.45; } }
  if (!wet) for (const c of near) { const dx = d.x - c.x, dz = d.z - c.z, L = Math.hypot(dx, dz), r = c.r + 0.15; if (L < r && L > 1e-4) { d.x = c.x + dx / L * r; d.z = c.z + dz / L * r; } }
  for (const o of ducks) if (o !== d) { const dx = d.x - o.x, dz = d.z - o.z, L = Math.hypot(dx, dz); if (L < 0.4 && L > 1e-4) { d.x = o.x + dx / L * 0.4; d.z = o.z + dz / L * 0.4; } }
  d.y = lerp(WATER_Y, onIce(d.x, d.z) ? ICE_Y : 0, d.land);   // [fix:content] по льду — поверх льда
  d.ph += (d.land > 0.5 ? d.v * 22 : 3 + d.v * 10) * dt;
  // круги за кормой
  if (d.land < 0.5 && (d.rip -= dt) <= 0) { d.rip = d.v > 0.12 ? 0.45 : 2.2; if (d.st !== 'dive' || d.uw === 0) K.ripple(d.x - Math.sin(d.yaw) * 0.2, d.z - Math.cos(d.yaw) * 0.2, d.v > 0.12 ? 0.3 : 0.45); }
}

/* ---------- позы ---------- */
function pose(dt) {
  const now = performance.now() / 1000;
  for (const d of ducks) {
    const st = d.st, k = damp(8, dt), onLand = d.land;
    // корпус: свечка — нос в воду, хвост вверх; нырок — уходим под воду
    let pitchT = 0, sinkT = 0, rollT = 0;
    if (st === 'dabble') { const u = clamp((d.t) / 0.4, 0, 1); pitchT = 1.55 * Math.min(1, u * 3); sinkT = 0.05; }
    if (st === 'dive') sinkT = d.t > 0.25 ? 0.45 : 0;
    if (st === 'flapUp') pitchT = -0.75;
    if (st === 'rest') sinkT = 0.1 * onLand;
    if (onLand > 0.5 && d.v > 0.05) rollT = Math.sin(d.ph) * 0.13;   // вразвалочку
    d.pitch += (pitchT - d.pitch) * damp(st === 'dive' ? 12 : 5, dt);
    d.sink += (sinkT - d.sink) * damp(st === 'dive' ? 9 : 6, dt);
    d.roll += (rollT - d.roll) * k;
    // голова: оглядывается, клюёт корм, прячется под крыло во сне, чистит перья
    d.lookT -= dt; if (d.lookT <= 0) { d.lookT = rand(0.8, 2.6); d.hyT = rand(-0.6, 0.6); }
    let hyT = d.v > 0.15 ? 0 : d.hyT, hpT = -0.1;
    if (st === 'preen' || st === 'lpreen') { hyT = Math.sin(now * 1.3 + d.i) > 0 ? 2.3 : -2.3; hpT = 0.75 + Math.sin(now * 9) * 0.12; }
    if (st === 'rest') { hyT = 2.6; hpT = 0.55; }
    if (st === 'dabble' || st === 'dive') { hyT = 0; hpT = 0.5; }
    if (d.peck > 0) { d.peck = Math.max(0, d.peck - dt * 4); hpT = 0.9 * Math.sin(d.peck * Math.PI); }
    if (d.shake > 0) { d.shake -= dt; hyT = Math.sin(d.shake * 60) * 0.5; }
    if (d.quacking > 0) { d.quacking -= dt; hpT = -0.25 + Math.sin(d.quacking * 30) * 0.1; }
    d.hy += (hyT - d.hy) * damp(7, dt); d.hp += (hpT - d.hp) * damp(10, dt);
    // крылья
    if (d.flapT > 0) d.flapT -= dt;
    const wT = st === 'flapUp' || d.flapT > 0 ? 1 : 0;
    d.wing += (wT - d.wing) * damp(9, dt); d.beat += dt * 20;
    const flap = d.wing * (0.4 + 0.7 * (0.5 + 0.5 * Math.sin(d.beat)));
    // лапы: на берегу — шаг; в свечке — гребут в воздухе
    let lL = 0, lR = 0;
    if (onLand > 0.5 && d.v > 0.05) { lL = Math.sin(d.ph) * 0.55; lR = -lL; }
    if (st === 'dabble') { lL = Math.sin(now * 14) * 0.6; lR = -lL; }
    d.legL += (lL - d.legL) * damp(20, dt); d.legR += (lR - d.legR) * damp(20, dt);
    const legOn = Math.max(onLand > 0.3 ? 1 : 0, st === 'dabble' ? 1 : 0) && st !== 'rest';
    // покачивание на воде
    const bob = (1 - onLand) * Math.sin(d.ph * 1.3) * 0.008;
    const bodyH = lerp(0.04, 0.15, onLand) - d.sink + bob;
    const hide = st === 'dive' && d.sink > 0.3;
    if (hide) { flock.hide(d.i); continue; }
    trs(_root, d.x, d.y, d.z, 0, d.yaw, 0, d.s);
    trs(_loc, 0, bodyH, 0, d.pitch, 0, d.roll + (1 - onLand) * Math.sin(d.ph * 0.9) * 0.03); _body.multiplyMatrices(_root, _loc);
    flock.set('body', d.i, _body); flock.set('chest', d.i, _body);
    trs(_loc, 0, 0.07, 0.165, d.hp, d.hy, 0); _m.multiplyMatrices(_body, _loc); flock.set('head', d.i, _m); flock.set('face', d.i, _m);
    trs(_loc, 0.112, 0.045, 0.06, 0, 0, flap); _m.multiplyMatrices(_body, _loc); flock.set('wing', d.i * 2, _m);
    trs(_loc, -0.112, 0.045, 0.06, 0, 0, -flap); _loc.scale(_flip); _m.multiplyMatrices(_body, _loc); flock.set('wing', d.i * 2 + 1, _m);
    if (legOn) {
      // в свечке лапы торчат над водой у хвоста
      if (st === 'dabble') { trs(_loc, 0.05, -0.04, -0.1, -0.9 + d.legL, 0, 0); _m.multiplyMatrices(_body, _loc); flock.set('leg', d.i * 2, _m); trs(_loc, -0.05, -0.04, -0.1, -0.9 + d.legR, 0, 0); _m.multiplyMatrices(_body, _loc); flock.set('leg', d.i * 2 + 1, _m); }
      else { trs(_loc, 0.05, 0.12, 0.02, d.legL, 0, 0); _m.multiplyMatrices(_root, _loc); flock.set('leg', d.i * 2, _m); trs(_loc, -0.05, 0.12, 0.02, d.legR, 0, 0); _m.multiplyMatrices(_root, _loc); flock.set('leg', d.i * 2 + 1, _m); }
    } else { flock.set('leg', d.i * 2, ZERO); flock.set('leg', d.i * 2 + 1, ZERO); }
  }
  flock.commit(ducks.length);
}

/* ---------- перья ---------- */
export function refreshFeathers() {
  const L = (G.S.cr && G.S.cr.feathers) || [];
  for (let i = 0; i < feathers.length; i++) {
    const f = feathers[i], d = L[i];
    f.visible = !!d;
    if (!d) continue;
    f.position.set(d.x, 0.02, d.z); f.rotation.order = 'YXZ'; f.rotation.set(-Math.PI / 2 + 0.08, d.r, 0);
    f.userData.vane.material.color.set(FCOL[d.k] || FCOL.white);
  }
}
export const featherObj = i => feathers[i];
export function featherSway(t) { for (let i = 0; i < feathers.length; i++) if (feathers[i].visible) feathers[i].rotation.z = Math.sin(t * 1.7 + i) * 0.08; }
export function beachSpot() { const a = BEACHES[0] + rand(-0.25, 0.25); return polar(a, pondR(a) + rand(0.5, 1.2)); }
export const isFishing = fishing;
