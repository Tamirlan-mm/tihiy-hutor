/* =================================================================
   Действия героя у кур, уток и пчёл — сценарии для слоя действий
   (actions.js: addScript) и реквизит к ним.

   grain   — мешочек зерна в левой руке, правой — горсть за горстью
             веером на землю (куры) или на воду (утки);
   eggs    — корзинка в левой, правая откидывает крышку гнезда,
             достаёт яйца по одному и кладёт в корзинку;
   honey   — дымарь: три клуба дыма в леток, отставить дымарь, снять
             крышку, вынуть рамку с сотами (мёд капает), вернуть,
             закрыть, в руке — банка мёда;
   feather — присесть, поднять перо, покрутить на свету, в карман.
   ================================================================= */
import * as THREE from 'three';
import * as CH from './character.js';
import * as AC from './actions.js';
import * as Hens from './hens.js';
import * as Bees from './bees.js';
import * as Ducks from './ducks.js';

let G = null, K = null;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

/* ---------- реквизит ---------- */
const mats = {};
const M = (c, o = {}) => mats[c + (o.k || '')] || (mats[c + (o.k || '')] = new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.85, metalness: o.m ?? 0, flatShading: o.flat ?? true, side: o.side ?? THREE.FrontSide, transparent: !!o.t, opacity: o.o ?? 1 }));
function part(g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); return m; }
const EGG = new THREE.SphereGeometry(0.03, 8, 6).scale(1, 1.3, 1);
export function egg() { const g = new THREE.Group(); part(g, EGG, M('#f3e6d0', { r: 0.55, flat: false })); return g; }
// мешочек с зерном: держим за горловину
function pouch(color) {
  const g = new THREE.Group(); g.name = 'prop_pouch';
  const b = part(g, new THREE.IcosahedronGeometry(0.075, 1), M('#b8956a'), 0, -0.07, 0); b.scale.set(1, 1.1, 0.85);
  part(g, new THREE.CylinderGeometry(0.03, 0.045, 0.04, 7), M('#a8855a'), 0, 0.005, 0);
  part(g, new THREE.TorusGeometry(0.032, 0.007, 4, 10), M('#7a5532'), 0, 0.0, 0, Math.PI / 2);
  part(g, new THREE.CylinderGeometry(0.028, 0.028, 0.01, 7), M(color), 0, 0.028, 0);
  return g;
}
// корзинка: дно в начале координат, ручка дугой; setEggs(n) — яйца внутри
function basket() {
  const g = new THREE.Group(); g.name = 'prop_basket';
  const wick = M('#b88a4e', { side: THREE.DoubleSide, k: 'w' }), dark = M('#8a6232');
  const wall = new THREE.CylinderGeometry(0.13, 0.1, 0.11, 12, 3, true);
  { const p = wall.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = (Math.round((p.getY(i) + 0.055) / 0.0367) % 2) ? 0.82 : 1; c.set([k, k, k], i * 3); } wall.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  part(g, wall, new THREE.MeshStandardMaterial({ color: '#b88a4e', vertexColors: true, roughness: 0.9, flatShading: true, side: THREE.DoubleSide }), 0, 0.055, 0);
  part(g, new THREE.CircleGeometry(0.1, 12), wick, 0, 0.004, 0, -Math.PI / 2);
  part(g, new THREE.TorusGeometry(0.13, 0.01, 4, 14), dark, 0, 0.11, 0, Math.PI / 2);
  part(g, new THREE.TorusGeometry(0.12, 0.011, 4, 12, Math.PI), dark, 0, 0.11, 0);
  part(g, new THREE.CircleGeometry(0.095, 10), M('#d9bd5e'), 0, 0.03, 0, -Math.PI / 2);   // солома на дне
  const eggs = [];
  for (let i = 0; i < 6; i++) { const e = egg(); const a = i / 6 * 6.28 + 0.3, r = i < 5 ? 0.055 : 0; e.position.set(Math.cos(a) * r, 0.055 + (i === 5 ? 0.025 : 0), Math.sin(a) * r); e.rotation.set(rand(-0.5, 0.5), 0, rand(-0.6, 0.6)); e.visible = false; g.add(e); eggs.push(e); }
  g.userData.setEggs = n => eggs.forEach((e, i) => { e.visible = i < n; });
  return g;
}
// дымарь: ведёрко с носиком и мехами сбоку; userData.tip — откуда идёт дым (лок.)
function smoker() {
  const g = new THREE.Group(); g.name = 'prop_smoker';
  const tin = M('#a9b0b5', { m: 0.4, r: 0.45 }), dark = M('#6d757a', { m: 0.4, r: 0.5 });
  part(g, new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10), tin, 0, 0.08, 0);
  part(g, new THREE.CylinderGeometry(0.02, 0.05, 0.06, 10), dark, 0, 0.19, 0);
  part(g, new THREE.CylinderGeometry(0.012, 0.018, 0.07, 6), dark, 0, 0.23, 0.02, 0.7);
  const bel = new THREE.Group(); bel.position.set(0, 0.08, -0.07); g.add(bel);
  part(bel, new THREE.BoxGeometry(0.06, 0.12, 0.01), M('#8a5a32'), 0, 0, 0.0);
  part(bel, new THREE.BoxGeometry(0.06, 0.12, 0.01), M('#8a5a32'), 0, 0, -0.05);
  part(bel, new THREE.BoxGeometry(0.055, 0.1, 0.04), M('#6b4630'), 0, 0, -0.025);
  g.userData = { tip: V(0, 0.26, 0.045), bel };
  return g;
}
// соты: шестиугольники, часть запечатана
let combTex = null;
function comb() {
  if (combTex) return combTex;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#c98a1c'; x.fillRect(0, 0, 256, 128);
  const r = 7, h = r * Math.sqrt(3);
  for (let row = 0; row < 128 / h + 1; row++) for (let col = 0; col < 256 / (r * 1.5) + 1; col++) {
    const cx = col * r * 1.5, cy = row * h + (col % 2 ? h / 2 : 0), capped = Math.random() < 0.55;
    x.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; x.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1)); } x.closePath();
    x.fillStyle = capped ? '#f2cf7a' : (Math.random() < 0.7 ? '#e9a826' : '#d18a14'); x.fill();
    x.strokeStyle = '#b57618'; x.lineWidth = 1.2; x.stroke();
  }
  combTex = new THREE.CanvasTexture(c); combTex.colorSpace = THREE.SRGBColorSpace;
  return combTex;
}
// рамка: держим за верхнюю планку; начало координат — середина верхней планки
function frame() {
  const g = new THREE.Group(); g.name = 'prop_frame';
  const w = M('#c9a76a');
  part(g, new THREE.BoxGeometry(0.5, 0.02, 0.025), w, 0, 0, 0);
  part(g, new THREE.BoxGeometry(0.02, 0.24, 0.022), w, -0.2, -0.12, 0); part(g, new THREE.BoxGeometry(0.02, 0.24, 0.022), w, 0.2, -0.12, 0);
  part(g, new THREE.BoxGeometry(0.42, 0.015, 0.022), w, 0, -0.24, 0);
  const cm = new THREE.MeshStandardMaterial({ map: comb(), roughness: 0.35, metalness: 0, emissive: new THREE.Color('#5a3200'), emissiveIntensity: 0.25 });
  const face = part(g, new THREE.BoxGeometry(0.38, 0.22, 0.016), cm, 0, -0.12, 0); face.castShadow = false;
  return g;
}
// банка мёда с тряпичной крышкой
function jar() {
  const g = new THREE.Group(); g.name = 'prop_jar';
  part(g, new THREE.CylinderGeometry(0.045, 0.045, 0.1, 12), new THREE.MeshStandardMaterial({ color: '#f0a92a', roughness: 0.2, emissive: new THREE.Color('#6a3a00'), emissiveIntensity: 0.35 }), 0, 0.05, 0);
  part(g, new THREE.CylinderGeometry(0.058, 0.05, 0.03, 12), M('#c0433a'), 0, 0.105, 0);
  part(g, new THREE.TorusGeometry(0.047, 0.005, 4, 12), M('#e7d6b0'), 0, 0.095, 0, Math.PI / 2);
  return g;
}
function featherProp(color) {
  const g = new THREE.Group();
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.quadraticCurveTo(0.035, 0.06, 0.012, 0.17); sh.lineTo(0, 0.18); sh.lineTo(-0.012, 0.17); sh.quadraticCurveTo(-0.03, 0.06, 0, 0);
  part(g, new THREE.ShapeGeometry(sh, 6), M(color, { side: THREE.DoubleSide, k: 'f' }));
  part(g, new THREE.CylinderGeometry(0.0025, 0.002, 0.21, 4), M('#e8dcc4'), 0, 0.095, 0);
  return g;
}

/* ---------- сценарии ---------- */
const ACT = {
  grain:   { clip: 'idle', D: 3.0, hit: 0.34, fb: { clip: 'harvest', speed: 1.5, to: 0.9, hit: 0.5 } },
  eggs:    { clip: 'idle', D: 3.7, hit: 0.8,  fb: { clip: 'harvest', speed: 1.3, to: 0.9, hit: 0.6 } },
  honey:   { clip: 'idle', D: 6.6, hit: 0.86, fb: { clip: 'interact', speed: 0.8, hit: 0.6 } },
  feather: { clip: 'idle', D: 2.5, hit: 0.5,  fb: { clip: 'pickup_table', speed: 0.8, hit: 0.5 } },
};
const holds = t => t && t.crit;

export function init(ctx, kit) {
  G = ctx; K = kit;
  Object.assign(CH.ACTIONS, ACT);
  if (!AC.addScript) return;   // слой действий без крючка — будут обычные клипы (fb)
  AC.addScript('grain', grainScript, o => holds(o.target));
  AC.addScript('eggs', eggsScript, o => holds(o.target));
  AC.addScript('honey', honeyScript, o => holds(o.target) && o.target.slot !== undefined);
  AC.addScript('feather', featherScript, o => holds(o.target));
}

// зерно: три горсти веером
function grainScript(act, opts, r, H) {
  const { key, EASE, mixClip, clearMixes, world, after, FX } = H;
  const t0 = opts.target, D = act.D, water = t0.crit === 'ducks';
  const bread = t0.food && t0.food() === 'bread', col = bread ? '#ead3a2' : '#e3c35c';
  const bag = pouch(col); world.add(bag); bag.scale.setScalar(0.001);
  const aim = t0.aim();                      // куда сыпать (центр)
  const throws = [0.85, 1.5, 2.15], fan = [-0.55, 0.05, 0.6];
  const K_ = { w: [[0, 0], [0.25, 1, 'out'], [2.45, 1], [D - 0.15, 0, 'io']], lean: [[0, 0], [0.5, 0.12], [D - 0.5, 0.12], [D - 0.15, 0]] };
  const s = { done: [false, false, false] };
  const tmp = V();
  return {
    update(dt, r, t) {
      const w = key(K_.w, t);
      // мешочек у пояса слева
      const sc = t < 0.3 ? EASE.back(clamp(t / 0.3, 0, 1)) : t > D - 0.45 ? Math.max(0.001, 1 - EASE.in(clamp((t - D + 0.45) / 0.3, 0, 1))) : 1;
      const bp = r.W(-0.1, 1.0, 0.3); bag.position.copy(bp); bag.rotation.set(0, r.yaw, 0); bag.scale.setScalar(sc);
      r.ik('L', bp.clone().add(V(0, 0.02, 0)), r.W(-0.6, 0.3, -0.3), w);
      r.hand('L', V(0, -1, 0), r.dirW(1, 0, 0), w * 0.6);
      // правая: в мешочек → взмах вперёд-в сторону → назад
      let hp = r.W(0.15, 1.0, 0.25), lean = key(K_.lean, t), twist = 0;
      for (let i = 0; i < 3; i++) {
        const T = throws[i], u = t - T;
        if (u > -0.45 && u < 0.4) {
          const into = r.W(-0.07, 1.06, 0.3), out = r.W(0.15 + fan[i] * 0.45, 1.2, 0.62);
          if (u < -0.2) hp = hp.lerp(into, EASE.sio(clamp((u + 0.45) / 0.25, 0, 1)));
          else if (u < 0) hp = into.clone().lerp(out, EASE.in(clamp((u + 0.2) / 0.2, 0, 1)));
          else hp = out.clone().lerp(r.W(0.15, 1.0, 0.25), EASE.sio(clamp(u / 0.4, 0, 1)));
          twist = -fan[i] * 0.35 * Math.sin(clamp((u + 0.45) / 0.85, 0, 1) * Math.PI); lean += 0.12 * Math.sin(clamp((u + 0.2) / 0.5, 0, 1) * Math.PI);
          if (u >= 0 && !s.done[i]) {
            s.done[i] = true;
            const side = r.dirW(1, 0, 0), c = tmp.set(aim.x, 0, aim.z).addScaledVector(side, fan[i] * (water ? 0.9 : 0.7));
            K.grains.throwAt(hp, c.x, c.z, water ? 7 : 9, water ? 0.45 : 0.4, water, col);
            G.sfx('grain', 0.7);
          }
        }
      }
      r.spine(lean, twist, 0, w);
      r.ik('R', hp, r.W(0.6, 0.3, -0.3), w);
      r.hand('R', r.dirW(0, -0.3, 1).normalize(), r.dirW(1, 0, 0), w * 0.5);
      r.look(V(aim.x, water ? 0.1 : 0, aim.z), w * 0.7);
      void mixClip; void after; void FX;
    },
    stop() { clearMixes(); bag.removeFromParent(); },
  };
}

// яйца: корзинка, крышка гнезда, яйцо за яйцом
function eggsScript(act, opts, r, H) {
  const { key, EASE, clearMixes, world, FX } = H;
  const D = act.D, n0 = Math.min(12, G.S.cr.nest), grabs = Math.max(1, Math.min(n0, 3));
  const bk = basket(); world.add(bk); bk.scale.setScalar(0.001);
  const lid = Hens.lidObj(), inHand = egg(); inHand.visible = false; world.add(inHand);
  const T = { o0: 0.35, o1: 0.85, g0: 0.95, g1: 2.75, c0: 2.8, c1: 3.2, end: D - 0.15 };
  const K_ = { w: [[0, 0], [0.25, 1, 'out'], [T.c1 + 0.1, 1], [T.end, 0, 'io']], lean: [[0, 0], [T.o1, 0.22, 'io'], [T.g0, 0.34], [T.g1, 0.34], [T.c1, 0.12], [T.end, 0]] };
  let shown = n0, inB = 0;
  const edge = V(), eggP = V();
  return {
    update(dt, r, t) {
      const w = key(K_.w, t);
      r.spine(key(K_.lean, t), 0, 0, w);
      // корзинка в левой руке, чуть впереди у бедра
      const sc = t < 0.3 ? EASE.back(clamp(t / 0.3, 0, 1)) : t > T.end - 0.25 ? Math.max(0.001, 1 - EASE.in(clamp((t - T.end + 0.25) / 0.25, 0, 1))) : 1;
      const bp = r.W(-0.22, 0.78, 0.3); bk.position.copy(bp); bk.rotation.set(0, r.yaw, 0); bk.scale.setScalar(sc);
      r.ik('L', bp.clone().add(V(0, 0.22, 0)), r.W(-0.6, 0.2, -0.3), w);
      r.hand('L', V(0, -1, 0), r.dirW(0, 0, 1), w * 0.6);
      // крышка
      const a = t < T.o0 ? 0 : t < T.o1 ? EASE.sio((t - T.o0) / (T.o1 - T.o0)) : t < T.c0 ? 1 : 1 - EASE.sio(clamp((t - T.c0) / (T.c1 - T.c0), 0, 1));
      Hens.setLid(a);
      lid.updateMatrixWorld(true); lid.localToWorld(edge.set(0.5, 0.03, 0));
      let hp;
      const rest = r.W(0.2, 0.95, 0.25);
      if (t < T.o0) hp = rest.clone().lerp(edge, EASE.sio(clamp(t / T.o0, 0, 1)));
      else if (t < T.g0) hp = edge.clone();
      else if (t < T.g1) {
        const d = (T.g1 - T.g0) / grabs, k = Math.min(grabs - 1, Math.floor((t - T.g0) / d)), u = (t - T.g0 - k * d) / d;
        Hens.nestEggWorld(Math.max(0, shown - 1), eggP); if (shown <= 0) eggP.set(Hens.NEST.x, 0.9, Hens.NEST.z);
        const top = V().copy(bp).add(V(0, 0.16, 0));
        if (u < 0.4) hp = top.clone().lerp(eggP.clone().add(V(0, 0.05, 0)), EASE.sio(u / 0.4));
        else hp = eggP.clone().add(V(0, 0.05, 0)).lerp(top, EASE.sio(clamp((u - 0.4) / 0.45, 0, 1)));
        if (u >= 0.4 && !inHand.visible && n0 > 0 && inB < n0) { inHand.visible = true; shown = k === grabs - 1 ? 0 : shown - 1; Hens.showEggs(shown); G.sfx('collect', 0.25); }
        if (u >= 0.85 && inHand.visible) { inHand.visible = false; inB = k === grabs - 1 ? n0 : inB + 1; bk.userData.setEggs(Math.min(6, inB)); FX.sparkle(top, 3, '#fff6d8'); }
        if (inHand.visible) inHand.position.copy(hp).add(V(0, -0.03, 0));
      } else if (t < T.c1) { hp = edge.clone(); }
      else hp = edge.clone().lerp(rest, EASE.sio(clamp((t - T.c1) / 0.3, 0, 1)));
      r.ik('R', hp, r.W(0.6, 0.3, -0.3), w);
      r.hand('R', V(0, -1, 0).addScaledVector(r.dirW(0, 0, 1), 0.4), r.dirW(1, 0, 0), w * 0.6);
      r.look(t < T.g1 + 0.2 ? V(Hens.NEST.x, 0.85, Hens.NEST.z) : bp, w * 0.8);
    },
    stop() { clearMixes(); bk.removeFromParent(); inHand.removeFromParent(); Hens.setLid(0); Hens.refreshNest(); },
  };
}

// мёд: дымарь, крышка, рамка, банка
function honeyScript(act, opts, r, H) {
  const { key, EASE, mixClip, clearMixes, world, after, FX } = H;
  const D = act.D, slot = opts.target.slot, hv = Bees.hiveObj(slot);
  const sm = smoker(), fr = frame(), jr = jar();
  world.add(sm, fr, jr); sm.scale.setScalar(0.001); fr.visible = false; jr.visible = false;
  const ent = Bees.entrance(slot, V()), c = V(hv.g.position.x, 0, hv.g.position.z);
  const toMe = V().copy(r.o).sub(c).setY(0).normalize(), side = V(toMe.z, 0, -toMe.x);
  const ground = V().copy(r.o).addScaledVector(r.dirW(1, 0, 0), 0.45).addScaledVector(r.dirW(0, 0, 1), 0.15); ground.y = 0;
  const T = { s1: 0.35, p: [0.75, 1.2, 1.65], put: 2.15, l0: 2.25, l1: 2.85, f0: 3.0, f1: 3.8, show: 4.55, back: 5.15, c0: 5.25, c1: 5.65, jar: 5.7, end: D - 0.15 };
  const K_ = { w: [[0, 0], [0.25, 1, 'out'], [T.jar + 0.5, 1], [T.end, 0, 'io']],
    lean: [[0, 0], [T.s1, 0.15], [T.p[2], 0.2], [T.put, 0.45, 'io'], [T.l0, 0.3], [T.l1, 0.25], [T.f1, 0.05], [T.show, 0], [T.back, 0.2], [T.c1, 0.2], [T.jar + 0.3, 0], [T.end, 0]],
    crouch: [[0, 0], [T.s1, 0.25], [T.p[2] + 0.2, 0.25], [T.put, 0.6, 'io'], [T.l0 + 0.2, 0.15], [T.c1, 0.15], [T.jar, 0], [T.end, 0]] };
  const s = { puffs: 0, sound: false };
  const lidEdge = V(), pTop = V(), tmp = [];
  return {
    update(dt, r, t) {
      const w = key(K_.w, t);
      mixClip('crouch_idle', key(K_.crouch, t));
      r.spine(key(K_.lean, t), 0, 0, w);
      const dirH = r.dirW(1, 0, 0);
      // дымарь в правой: носик на леток, мехи сжимаются — клуб дыма
      let hpR = r.W(0.2, 0.95, 0.25), hpL = r.W(-0.2, 0.95, 0.25);
      if (t < T.put) {
        const k = clamp(t / T.s1, 0, 1), aim = V().copy(ent).addScaledVector(toMe, 0.32).add(V(0, 0.18, 0));
        const smP = V().lerpVectors(r.W(0.22, 0.9, 0.3), aim, EASE.sio(clamp((t - 0.2) / 0.4, 0, 1)));
        sm.position.copy(smP); sm.scale.setScalar(t < T.s1 ? EASE.back(k) : 1);
        sm.lookAt(V().copy(ent).add(V(0, 0.4, 0))); sm.rotateX(Math.PI / 2 - 0.5);
        let squeeze = 0;
        for (const tp of T.p) { const u = t - tp; if (u > -0.18 && u < 0.18) squeeze = Math.max(squeeze, 1 - Math.abs(u) / 0.18); }
        sm.userData.bel.scale.z = 1 - squeeze * 0.5;
        if (s.puffs < 3 && t >= T.p[s.puffs]) {
          s.puffs++; G.sfx('smoker', 0.8);
          const tip = sm.localToWorld(sm.userData.tip.clone()), dir = V().copy(ent).sub(tip).normalize();
          for (let i = 0; i < 6; i++) FX.puff(tip, dir.clone().multiplyScalar(rand(0.5, 0.9)).add(V(rand(-0.1, 0.1), rand(0.05, 0.25), rand(-0.1, 0.1))), rand(0.07, 0.12), i % 2 ? '#d8d6d0' : '#bdbab2', { life: rand(1.1, 1.6), alpha: 0.5, grow: 2.6, drag: 1.2 });
        }
        hpR = V().copy(smP).add(V(0, 0.08, 0)).addScaledVector(r.dirW(0, 0, 1), -0.04);
        if (t > T.p[2] + 0.15) { const k2 = EASE.sio(clamp((t - T.p[2] - 0.15) / (T.put - T.p[2] - 0.15), 0, 1)); sm.position.lerpVectors(smP, ground, k2); sm.rotation.set(0, r.yaw, 0); hpR = V().copy(sm.position).add(V(0, 0.12, 0)); }
      } else {
        sm.position.copy(ground); sm.rotation.set(0, r.yaw, 0);
        if (t > T.end - 0.3) sm.scale.setScalar(Math.max(0.001, 1 - (t - T.end + 0.3) / 0.3));
        // тонкая струйка дыма из стоящего дымаря
        if (Math.random() < dt * 3) FX.puff(sm.localToWorld(sm.userData.tip.clone()), V(0, 0.25, 0), 0.05, '#cfcdc6', { life: 1.4, alpha: 0.35, grow: 3, drag: 0.4 });
      }
      // крышка: обе руки на переднем краю, откидываем назад
      const la = t < T.l0 ? 0 : t < T.l1 ? EASE.sio((t - T.l0) / (T.l1 - T.l0)) : t < T.c0 ? 1 : 1 - EASE.sio(clamp((t - T.c0) / (T.c1 - T.c0), 0, 1));
      Bees.setLid(slot, la);
      hv.lid.updateMatrixWorld(true); hv.lid.localToWorld(lidEdge.set(0, 0.05, 0.5));
      if ((t >= T.put - 0.1 && t < T.l1 + 0.1) || (t >= T.back && t < T.c1 + 0.1)) {
        hpR = V().copy(lidEdge).addScaledVector(side, 0.17); hpL = V().copy(lidEdge).addScaledVector(side, -0.17);
      }
      // рамка: тянем вверх из улья, показываем, капли мёда, опускаем обратно
      if (t >= T.l1 + 0.1 && t < T.back) {
        fr.visible = true;
        const base = V(c.x, 0.92, c.z), up = V(c.x, 1.42, c.z).addScaledVector(toMe, 0.16);
        let fp, rot = 0;
        if (t < T.f0) fp = base.clone();
        else if (t < T.f1) fp = base.clone().lerp(up, EASE.sio((t - T.f0) / (T.f1 - T.f0)));
        else if (t < T.show) { fp = up.clone(); rot = Math.sin(clamp((t - T.f1) / (T.show - T.f1), 0, 1) * Math.PI) * 0.5; }
        else fp = up.clone().lerp(base, EASE.sio(clamp((t - T.show) / (T.back - T.show - 0.05), 0, 1)));
        fr.position.copy(fp); fr.rotation.set(0, Math.atan2(side.x, side.z) - Math.PI / 2 + rot, 0);
        hpR = V().copy(fp).addScaledVector(side, 0.23).add(V(0, 0.02, 0)); hpL = V().copy(fp).addScaledVector(side, -0.23).add(V(0, 0.02, 0));
        if (t > T.f1 - 0.3 && t < T.show + 0.2 && Math.random() < dt * 9) { const dp = V().copy(fp).add(V(rand(-0.16, 0.16), -0.24, 0)); FX.drop(dp, V(0, -0.2, 0), '#f0a92a', rand(0.012, 0.02), 0.92, { life: 0.8, g: 6 }); }
        if (!s.sound && t > T.f0 + 0.3) { s.sound = true; G.sfx('collect', 0.4); K.sparkle(V(c.x, 1.2, c.z), '#ffd66b'); }
      } else fr.visible = false;
      // банка мёда
      if (t >= T.jar) {
        jr.visible = true;
        const k = clamp((t - T.jar) / 0.25, 0, 1), sh = k < 1 ? EASE.back(k) : 1;
        const jp = r.W(0.12, 1.22, 0.38); jr.position.copy(jp); jr.rotation.set(0, r.yaw + t * 2, 0); jr.scale.setScalar(sh);
        if (!s.jarFx) { s.jarFx = true; FX.sparkle(jp, 6, '#ffd66b'); }
        hpR = V().copy(jp).add(V(0.0, 0.03, 0)).addScaledVector(r.dirW(0, 0, 1), -0.04);
        if (t > T.end - 0.35 && !s.gone) {
          s.gone = true; jr.visible = false; const it = jar(); world.add(it); it.position.copy(jp); const q = { t: 0 }, from = jp.clone();
          after(d => { q.t += d; const k2 = clamp(q.t / 0.3, 0, 1); it.position.lerpVectors(from, r.W(0.25, 0.75, -0.1), EASE.in(k2)); it.scale.setScalar(1 - k2 * 0.95); if (k2 >= 1) { it.removeFromParent(); return false; } });
        }
      }
      r.ik('R', hpR, r.W(0.6, 0.3, -0.3), w);
      r.ik('L', hpL, r.W(-0.6, 0.3, -0.3), w * (t > T.put - 0.2 && t < T.c1 + 0.2 ? 1 : 0.3));
      r.hand('R', V(0, -1, 0).addScaledVector(r.dirW(0, 0, 1), 0.5), dirH, w * 0.5);
      r.look(t < T.put ? ent : t < T.jar ? V(c.x, fr.visible ? fr.position.y - 0.1 : 0.95, c.z) : jr.position, w * 0.85);
      void tmp; void pTop;
    },
    stop() { clearMixes(); sm.removeFromParent(); fr.removeFromParent(); jr.removeFromParent(); Bees.setLid(slot, 0); },
  };
}

// перо: присесть, поднять, рассмотреть
function featherScript(act, opts, r, H) {
  const { key, EASE, mixClip, clearMixes, world, after, FX } = H;
  const D = act.D, i = opts.target.fi, d = G.S.cr.feathers[i];
  if (!d) return null;
  const src = Ducks.featherObj(i), fp = featherProp(Ducks.FCOL[d.k] || Ducks.FCOL.white); fp.visible = false; world.add(fp);
  const at = V(d.x, 0.03, d.z);
  const K_ = { w: [[0, 0], [0.2, 1, 'out'], [D - 0.45, 1], [D - 0.15, 0, 'io']], crouch: [[0, 0], [0.5, 1, 'out'], [0.8, 1], [1.2, 0, 'io']], lean: [[0, 0], [0.5, 0.45], [0.8, 0.45], [1.2, -0.05], [D - 0.4, 0], [D - 0.15, 0]] };
  const s = { got: false };
  return {
    update(dt, r, t) {
      const w = key(K_.w, t);
      mixClip('crouch_idle', key(K_.crouch, t));
      r.spine(key(K_.lean, t), 0, 0, w);
      const rest = r.W(0.2, 0.9, 0.25), look = r.W(0.08, 1.45, 0.38);
      let hp;
      if (t < 0.6) hp = rest.clone().lerp(V().copy(at).add(V(0, 0.04, 0)), EASE.sio(t / 0.6));
      else if (t < 1.3) hp = V().copy(at).add(V(0, 0.04, 0)).lerp(look, EASE.sio((t - 0.6) / 0.7));
      else if (t < D - 0.5) hp = look.clone().add(V(Math.sin(t * 3) * 0.03, Math.sin(t * 2) * 0.02, 0));
      else hp = look.clone().lerp(r.W(0.25, 0.85, -0.05), EASE.in(clamp((t - D + 0.5) / 0.35, 0, 1)));
      if (t >= 0.6 && !s.got) { s.got = true; if (src) src.visible = false; fp.visible = true; FX.sparkle(at, 4, '#ffffff'); G.sfx('rustle', 0.3); }
      if (fp.visible) {
        fp.position.copy(hp).add(V(0, 0.02, 0)); fp.rotation.set(0.3, r.yaw + (t > 1.3 ? (t - 1.3) * 4 : 0), -0.4);
        if (t > D - 0.2) fp.scale.setScalar(Math.max(0.001, 1 - (t - D + 0.2) / 0.2));
      }
      r.ik('R', hp, r.W(0.6, 0.3, -0.3), w);
      r.hand('R', V(0, 1, 0), r.dirW(1, 0, 0), w * 0.4);
      r.look(t < 0.7 ? at : fp.position, w * 0.8);
      void after;
    },
    stop() { clearMixes(); fp.removeFromParent(); Ducks.refreshFeathers(); },
  };
}
