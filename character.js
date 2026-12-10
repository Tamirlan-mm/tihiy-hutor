import * as THREE from 'three';
import * as SkeletonUtils from './lib/addons/utils/SkeletonUtils.js';

/* =================================================================
   Персонажи «Тихого хутора»: модели-шаблоны (Quaternius, Ultimate Animated
   Character Pack, CC0), анимации из Universal Animation Library 1 и 2
   (Quaternius, CC0), перенесённые на скелет персонажа прямо в браузере,
   и «приземление» стоп: таблица высоты подошвы по кадрам каждого клипа.
   ================================================================= */

const b64 = (s, T) => { const bin = atob(s); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new T(u8.buffer); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------------- шаблоны и палитры ---------------- */
export const TEMPLATES = [
  { id: 'cowgirl',  file: 'Cowboy_Female',  sex: 'f', name: 'Ковбойша' },
  { id: 'brownf',   file: 'Casual_Female',  sex: 'f', name: 'Каштановые пряди' },
  { id: 'redf',     file: 'Casual2_Female', sex: 'f', name: 'Рыжая чёлка' },
  { id: 'longf',    file: 'Casual3_Female', sex: 'f', name: 'Длинные волосы' },
  // герои из того же набора в другой одежде: roles — какие материалы красятся как «верх»/«низ», tint — рабочая одежда вместо костюма
  { id: 'braidf',   file: 'Chef_Female',         sex: 'f', name: 'Коса набок',      roles: { Clothes: 'top', DarkClothes: 'top2' }, tint: { Clothes: '#5f7d4c', DarkClothes: '#4b6540', Band: '#c9a227', Hat: '#e8dfcc' } },
  { id: 'bobf',     file: 'Doctor_Female_Young', sex: 'f', name: 'Каре с косичкой', roles: { Main: 'top', Brown: 'bottom' }, tint: { Main: '#a5553f', Black: '#e8dfcc', Brown: '#3d2a1d' } },
  { id: 'greyf',    file: 'Doctor_Female_Old',   sex: 'f', name: 'Седой хвост',     roles: { Main: 'top', Brown: 'bottom' }, tint: { Main: '#4f6b3a', Black: '#e8dfcc', Brown: '#3d2a1d' } },
  { id: 'brightf',  file: 'Kimono_Female',       sex: 'f', name: 'Яркое каре',      roles: { Clothes: 'top' }, tint: { Clothes: '#e8dfcc', Band: '#8a5a32' } },
  { id: 'neatf',    file: 'Suit_Female',         sex: 'f', name: 'Тёмный хвост',    roles: { Black: 'top' }, tint: { Black: '#4a5b77', Shirt: '#e8dfcc', Details: '#7c3b36' } },
  { id: 'cowboy',   file: 'Cowboy_Male',    sex: 'm', name: 'Ковбой с усами' },
  { id: 'spiky',    file: 'Casual2_Male',   sex: 'm', name: 'Короткий ёжик' },
  { id: 'wavy',     file: 'Casual3_Male',   sex: 'm', name: 'Тёмные волны' },
  { id: 'bald',     file: 'Casual_Bald',    sex: 'm', name: 'Бритый' },
  { id: 'beardm',   file: 'Casual_Male',       sex: 'm', name: 'С бородкой' },
  { id: 'sidem',    file: 'Suit_Male',         sex: 'm', name: 'Зачёс набок',   roles: { Black: 'top' }, tint: { Black: '#5a4632', Shirt: '#e8dfcc', Details: '#7c3b36' } },
  { id: 'grandpa',  file: 'OldClassy_Male',    sex: 'm', name: 'Дед в цилиндре' },
  { id: 'blondm',   file: 'Doctor_Male_Young', sex: 'm', name: 'Светлые волны', roles: { Main: 'top', Brown: 'bottom' }, tint: { Main: '#4a5b77', Black: '#e8dfcc', Brown: '#3d2a1d' } },
  { id: 'greym',    file: 'Chef_Male',         sex: 'm', name: 'Седой зачёс',   roles: { Clothes: 'top', DarkClothes: 'top2' }, tint: { Clothes: '#7c3b36', DarkClothes: '#63302c', Band: '#c9a227' } },
];
export const SKINS = ['#f1c9a8', '#e6b48e', '#cf9a73', '#a8714d', '#704a33'];
export const SKIN_NAMES = ['Светлая', 'Светло-бежевая', 'Смуглая', 'Тёмная', 'Очень тёмная'];
export const HAIRS = ['#2b1e17', '#5c3e2a', '#8b6a3e', '#d8b25e', '#a5482c', '#9c9c9c'];
export const TOPS = ['#4a5b77', '#7c3b36', '#4f6b3a', '#c9a227', '#e8dfcc', '#6b4f8a', '#834720'];
export const BOTTOMS = ['#3d2a1d', '#2a2e49', '#4b4e2f', '#3a3a3a', '#8a7a5a'];
const ROLE = { Skin: 'skin', Hair: 'hair', Shirt: 'top', Jacket: 'top', Pants: 'bottom' };

export function defaultLook(who) { return who === 'farmer2' ? { t: 'spiky', skin: 0, hair: null, top: null, bottom: null } : { t: 'cowgirl', skin: 0, hair: null, top: null, bottom: null }; }
export function normLook(look, who) {
  const d = defaultLook(who); const l = Object.assign({}, d, look || {});
  if (!TEMPLATES.some(t => t.id === l.t)) l.t = d.t;
  l.skin = clamp(l.skin | 0, 0, SKINS.length - 1);
  return l;
}
export const templateOf = id => TEMPLATES.find(t => t.id === id) || TEMPLATES[0];

/* ---------------- загрузка ---------------- */
let LIB = null;
const protos = {};          // file -> Promise<proto>
export async function loadAnimLib(url = 'assets/anim/ual.json') {
  if (!LIB) LIB = fetch(url).then(r => r.json());
  LIB = await LIB; return LIB;
}
export function loadTemplate(id) {
  const t = templateOf(id);
  if (!protos[t.file]) protos[t.file] = fetch(`assets/chars/${t.file}.json`).then(r => { if (!r.ok) throw new Error('char ' + r.status); return r.json(); }).then(d => {
    for (const m of d.mesh.mats) { if (t.tint && t.tint[m.n]) m.c = t.tint[m.n]; m.role = (t.roles && t.roles[m.n]) || ROLE[m.n] || null; }
    return buildProto(d);
  }).catch(e => { delete protos[t.file]; throw e; });   // сбой сети не запоминаем: следующий клик попробует снова
  return protos[t.file];
}

function buildProto(data) {
  const nodes = data.nodes.map(n => { const o = n.b ? new THREE.Bone() : new THREE.Object3D(); o.name = n.n; o.position.fromArray(n.p); o.quaternion.fromArray(n.q); o.scale.fromArray(n.s); return o; });
  data.nodes.forEach((n, i) => { if (n.pa >= 0) nodes[n.pa].add(nodes[i]); });
  const root = nodes[0]; root.name = 'chr';
  const m = data.mesh, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(b64(m.pos, Float32Array), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(b64(m.nrm, Int8Array), 3, true));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(b64(m.si, Uint8Array), 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(b64(m.sw, Uint8Array), 4, true));
  geo.setIndex(new THREE.BufferAttribute(b64(m.idx, Uint16Array), 1));
  for (const [s, c, mi] of m.groups) geo.addGroup(s, c, mi);
  const mats = m.mats.map(x => new THREE.MeshStandardMaterial({ color: new THREE.Color(x.c), roughness: 0.9, metalness: 0, name: x.n }));
  const mesh = new THREE.SkinnedMesh(geo, mats); mesh.name = 'BodyMesh';
  mesh.position.fromArray(m.p); mesh.quaternion.fromArray(m.q); mesh.scale.fromArray(m.s);
  nodes[m.pa].add(mesh);
  const inv = b64(m.inv, Float32Array), bones = m.bones.map(i => nodes[i]);
  const skel = new THREE.Skeleton(bones, bones.map((b, i) => new THREE.Matrix4().fromArray(inv, i * 16)));
  mesh.bind(skel, new THREE.Matrix4().fromArray(m.bind));
  mesh.frustumCulled = false; mesh.castShadow = true;
  root.updateMatrixWorld(true);
  const proto = { file: data.name, root, mesh, mats: m.mats, clips: {}, rig: null };
  proto.headTop = new THREE.Vector3().setFromMatrixPosition(root.getObjectByName('Head_end').matrixWorld).y;
  return proto;
}

/* ---------------- перенос анимаций (ретаргет) ---------------- */
// канонические кости библиотеки -> кости персонажа
const TMAP = { pelvis: 'Body', spine1: 'Hips', spine2: 'Abdomen', spine3: 'Torso', neck: 'Neck', head: 'Head',
  clav_l: 'ShoulderL', uparm_l: 'UpperArmL', loarm_l: 'LowerArmL', hand_l: 'FistL', clav_r: 'ShoulderR', uparm_r: 'UpperArmR', loarm_r: 'LowerArmR', hand_r: 'FistR',
  thigh_l: 'UpperLegL', calf_l: 'LowerLegL', thigh_r: 'UpperLegR', calf_r: 'LowerLegR', foot_l: 'FootL', foot_r: 'FootR' };
const TCHILD = { Hips: 'Abdomen', Abdomen: 'Torso', Torso: 'Neck', Neck: 'Head', Head: 'Head_end', ShoulderL: 'UpperArmL', UpperArmL: 'LowerArmL', LowerArmL: 'FistL', FistL: 'FistL_end',
  ShoulderR: 'UpperArmR', UpperArmR: 'LowerArmR', LowerArmR: 'FistR', FistR: 'FistR_end', UpperLegL: 'LowerLegL', LowerLegL: 'LowerLegL_end', UpperLegR: 'LowerLegR', LowerLegR: 'LowerLegR_end', FootL: 'FootL_end', FootR: 'FootR_end' };
const ORDER = ['pelvis', 'spine1', 'spine2', 'spine3', 'neck', 'head', 'clav_l', 'uparm_l', 'loarm_l', 'hand_l', 'clav_r', 'uparm_r', 'loarm_r', 'hand_r', 'thigh_l', 'calf_l', 'thigh_r', 'calf_r'];
const FEET = [['foot_l', 'FootL', 'LowerLegL'], ['foot_r', 'FootR', 'LowerLegR']];
const SOLE_BONES = ['FootL', 'FootR', 'LowerLegL', 'LowerLegR'];
// доля наклона корпуса, которую оставляем (1 — как в библиотеке)
const TILT = { pelvis: 0.5, spine1: 0.5, spine2: 0.5, spine3: 0.5, neck: 0.45, head: 0.45 };
const POSE_CLIPS = ['sit_idle', 'lay_to_idle'];
const CLIP_TILT = { lay_to_idle: {}, sit_enter: { spine1: 0.7, spine2: 0.7, spine3: 0.7, neck: 0.6, head: 0.6 }, sit_idle: { spine1: 0.7, spine2: 0.7, spine3: 0.7, neck: 0.6, head: 0.6 }, sit_exit: { spine1: 0.7, spine2: 0.7, spine3: 0.7, neck: 0.6, head: 0.6 } };
export const ANIM_FPS = 30;

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _m = new THREE.Matrix4();
function prepRig(proto) {
  if (proto.rig) return proto.rig;
  const root = SkeletonUtils.clone(proto.root); root.updateMatrixWorld(true);
  let mesh = null; root.traverse(o => { if (o.isSkinnedMesh) mesh = o; });
  const B = n => root.getObjectByName(n);
  const wpos = o => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
  const wq = o => o.getWorldQuaternion(new THREE.Quaternion());
  const rest = {};   // по каноническому имени: { bone, q0, dir }
  for (const c in TMAP) {
    const bone = B(TMAP[c]), ch = TCHILD[TMAP[c]] && B(TCHILD[TMAP[c]]);
    rest[c] = { bone, q0: wq(bone), dir: ch ? wpos(ch).sub(wpos(bone)).normalize() : null, p0: bone.position.clone(), lq0: bone.quaternion.clone() };
  }
  const restLocal = []; root.traverse(o => restLocal.push([o, o.position.clone(), o.quaternion.clone()]));
  // смещение стопы относительно конца голени
  const feetOff = FEET.map(([, fn, ln]) => { const f = B(fn), l = B(ln); return new THREE.Vector3().setFromMatrixPosition(f.matrixWorld).applyMatrix4(_m.copy(l.matrixWorld).invert()); });
  // вершины подошвы и коленей (по главной кости)
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight, pos = mesh.geometry.attributes.position;
  const soleIdx = mesh.skeleton.bones.map((b, i) => SOLE_BONES.includes(b.name) ? i : -1).filter(i => i >= 0);
  const buttIdx = mesh.skeleton.bones.map((b, i) => ['Body', 'Hips', 'UpperLegL', 'UpperLegR'].includes(b.name) ? i : -1).filter(i => i >= 0);
  const sole = [], butt = [];
  for (let i = 0; i < pos.count; i++) { let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } } if (soleIdx.includes(best)) sole.push(i); if (buttIdx.includes(best)) butt.push(i); }
  const restSole = (() => { let mn = 1e9; for (const i of sole) { mesh.getVertexPosition(i, _v); _v.applyMatrix4(mesh.matrixWorld); mn = Math.min(mn, _v.y); } return mn; })();
  const bodyW0 = wpos(rest.pelvis.bone), pelvisY = bodyW0.y - restSole;
  const bodyParentInv = rest.pelvis.bone.parent.matrixWorld.clone().invert();
  proto.restSole = restSole;
  proto.rig = { root, mesh, rest, restLocal, feetOff, sole, butt, vcount: pos.count, pelvisY, bodyW0, bodyParentInv, B, alignCache: {} };
  return proto.rig;
}
function alignFor(rig, srcKey) {
  if (rig.alignCache[srcKey]) return rig.alignCache[srcKey];
  const src = LIB.src[srcKey], out = {};
  for (const c in TMAP) {
    const i = LIB.bones.indexOf(c), r = rig.rest[c];
    const ds = new THREE.Vector3().fromArray(src.d, i * 3);
    const A = c === 'pelvis' || !r.dir ? new THREE.Quaternion() : new THREE.Quaternion().setFromUnitVectors(r.dir, ds);
    const qs0inv = new THREE.Quaternion().fromArray(src.q, i * 4).invert();
    out[c] = { Aq: A.multiply(r.q0), qs0inv };     // A·Qt0 и Qs0⁻¹
  }
  const pi = LIB.bones.indexOf('pelvis');
  out.hip0 = new THREE.Vector3().fromArray(src.p, pi * 3);
  out.ratio = rig.pelvisY / out.hip0.y;          // манекен стоит подошвами на y=0
  rig.alignCache[srcKey] = out; return out;
}
const decoded = {};
function decodeClip(name) {
  if (decoded[name]) return decoded[name];
  const c = LIB.clips[name]; if (!c) return null;
  const q = b64(c.q, Int16Array), hip = b64(c.hip, Float32Array);
  return (decoded[name] = { src: c.src, n: c.n, dur: c.dur, q, hip });
}

// Переносит клип библиотеки на скелет шаблона. Кэшируется в proto.clips
// [fix4:perfui] генератор: шаг — один кадр клипа (каждый кадр считается заново от позы покоя, поэтому между шагами
// можно считать и другие клипы того же шаблона). Целиком — getClip, по частям в паузах — warmClips (ниже)
function* clipGen(proto, name) {
  if (proto.clips[name]) return proto.clips[name];
  const d = decodeClip(name); if (!d) return null;
  const rig = prepRig(proto), al = alignFor(rig, d.src), nb = LIB.bones.length;
  yield;   // [fix4:perfui]
  for (const [o, p, q] of rig.restLocal) { o.position.copy(p); o.quaternion.copy(q); }
  rig.root.updateMatrixWorld(true);
  const times = new Float32Array(d.n), tracks = {};
  for (const c of [...ORDER, 'foot_l', 'foot_r']) tracks[c] = new Float32Array(d.n * 4);
  const bodyPos = new Float32Array(d.n * 3), footPos = [new Float32Array(d.n * 3), new Float32Array(d.n * 3)];
  const ground = new Float32Array(d.n), footZ = [new Float32Array(d.n), new Float32Array(d.n)], footY = [new Float32Array(d.n), new Float32Array(d.n)];
  const hipW = new Float32Array(d.n * 3), headW = new Float32Array(d.n * 3), allMin = new Float32Array(d.n), buttMin = new Float32Array(d.n);
  const body = rig.rest.pelvis.bone, bodyParent = body.parent;
  const W = new THREE.Quaternion(), D = new THREE.Quaternion(), pw = new THREE.Quaternion(), tw = new THREE.Quaternion(), I = new THREE.Quaternion();
  const tiltK = CLIP_TILT[name] ?? TILT;
  const setWorld = (c, f) => {
    const i = LIB.bones.indexOf(c), o = (f * nb + i) * 4, a = al[c];
    D.set(d.q[o] / 32767, d.q[o + 1] / 32767, d.q[o + 2] / 32767, d.q[o + 3] / 32767).normalize().multiply(a.qs0inv);
    // у «чиби» огромная голова: наклоны таза и спины смягчаем, поворот вокруг вертикали оставляем
    const k = tiltK[c];
    if (k != null && k < 1) { tw.set(0, D.y, 0, D.w).normalize(); D.multiply(tw.invert()); D.slerp(I, 1 - k); D.multiply(tw.invert()); }
    W.copy(D).multiply(a.Aq);
    const bone = rig.rest[c].bone; bone.parent.getWorldQuaternion(pw);
    bone.quaternion.copy(pw.invert().multiply(W));
    bone.updateWorldMatrix(false, false);
  };
  const tmpM = new THREE.Matrix4();
  for (let f = 0; f < d.n; f++) {
    times[f] = f / ANIM_FPS;
    // таз: вращение и сдвиг
    _v.set(d.hip[f * 3], d.hip[f * 3 + 1], d.hip[f * 3 + 2]).sub(al.hip0).multiplyScalar(al.ratio).add(rig.bodyW0);
    body.position.copy(_v.applyMatrix4(rig.bodyParentInv));
    for (const c of ORDER) { setWorld(c, f); }
    rig.root.updateMatrixWorld(true);
    // стопы: к концу голени, поворот из библиотеки
    FEET.forEach(([c, fn, ln], k) => {
      const foot = rig.B(fn), leg = rig.B(ln);
      _v.copy(rig.feetOff[k]).applyMatrix4(leg.matrixWorld);
      foot.parent.updateWorldMatrix(true, false);
      foot.position.copy(_v.applyMatrix4(tmpM.copy(foot.parent.matrixWorld).invert()));
      setWorld(c, f);
    });
    rig.root.updateMatrixWorld(true);
    for (const c of ORDER) rig.rest[c].bone.quaternion.toArray(tracks[c], f * 4);
    FEET.forEach(([c, fn], k) => { const b = rig.B(fn); b.quaternion.toArray(tracks[c], f * 4); b.position.toArray(footPos[k], f * 3); _v.setFromMatrixPosition(b.matrixWorld); footZ[k][f] = _v.z; footY[k][f] = _v.y; });
    body.position.toArray(bodyPos, f * 3);
    // нижняя точка подошвы/колен
    let mn = 1e9; for (const i of rig.sole) { rig.mesh.getVertexPosition(i, _v); _v.applyMatrix4(rig.mesh.matrixWorld); if (_v.y < mn) mn = _v.y; }
    ground[f] = mn;
    _v.setFromMatrixPosition(body.matrixWorld).toArray(hipW, f * 3);
    _v.setFromMatrixPosition(rig.B('Head').matrixWorld).toArray(headW, f * 3);
    if (POSE_CLIPS.includes(name)) {
      let a = 1e9, b = 1e9;
      for (const i of rig.butt) { rig.mesh.getVertexPosition(i, _v); _v.applyMatrix4(rig.mesh.matrixWorld); if (_v.y < b) b = _v.y; }
      for (let i = 0; i < rig.vcount; i += 2) { rig.mesh.getVertexPosition(i, _v); _v.applyMatrix4(rig.mesh.matrixWorld); if (_v.y < a) a = _v.y; }
      allMin[f] = a; buttMin[f] = b;
    }
    yield;   // [fix4:perfui]
  }
  // непрерывность кватернионов
  const tr = [];
  for (const c of [...ORDER, 'foot_l', 'foot_r']) {
    const a = tracks[c]; for (let f = 1; f < d.n; f++) { const o = f * 4; if (a[o] * a[o - 4] + a[o + 1] * a[o - 3] + a[o + 2] * a[o - 2] + a[o + 3] * a[o - 1] < 0) for (let k = 0; k < 4; k++) a[o + k] = -a[o + k]; }
    tr.push(new THREE.QuaternionKeyframeTrack(rig.rest[c].bone.name + '.quaternion', times, a));
  }
  tr.push(new THREE.VectorKeyframeTrack(body.name + '.position', times, bodyPos));
  FEET.forEach(([, fn], k) => tr.push(new THREE.VectorKeyframeTrack(fn + '.position', times, footPos[k])));
  const clip = new THREE.AnimationClip(name, (d.n - 1) / ANIM_FPS, tr);
  // скорость шага: опорная стопа (низко и едет назад относительно тела) — медиана скорости в этих кадрах
  const sp = [];
  for (let k = 0; k < 2; k++) {
    const z = footZ[k], y = footY[k], ymn = Math.min(...y), yr = Math.max(...y) - ymn;
    for (let f = 0; f < d.n - 1; f++) if (z[f + 1] < z[f] && y[f] < ymn + yr * 0.25) sp.push((z[f] - z[f + 1]) * ANIM_FPS);
  }
  sp.sort((a, b) => a - b);
  // моменты касания земли (для звука шагов)
  const steps = [];
  for (let k = 0; k < 2; k++) { const y = footY[k], ymn = Math.min(...y), yr = Math.max(...y) - ymn; if (yr < 3) continue; for (let f = 1; f < d.n - 1; f++) if (y[f] < ymn + yr * 0.12 && y[f - 1] >= ymn + yr * 0.12) steps.push({ t: f / ANIM_FPS, foot: k ? 'R' : 'L' }); }
  steps.sort((a, b) => a.t - b.t);
  clip.userData = { ground, speed: sp.length ? sp[sp.length >> 1] : 0, fps: ANIM_FPS, steps, hipW, headW, allMin, buttMin };
  proto.clips[name] = clip;
  for (const [o, p, q] of rig.restLocal) { o.position.copy(p); o.quaternion.copy(q); }
  return clip;
}
// [fix4:perfui] перенос, начатый в паузах, доделывается здесь же, а не заново
const jobs = new Map();   // proto -> { имя клипа: генератор }
const jobOf = (proto, name) => { let m = jobs.get(proto); if (!m) jobs.set(proto, m = {}); return m[name] || (m[name] = clipGen(proto, name)); };
const jobEnd = (proto, name) => { const m = jobs.get(proto); if (m) delete m[name]; };
export function getClip(proto, name) {
  if (proto.clips[name]) return proto.clips[name];
  const g = jobOf(proto, name); let r; try { while (!(r = g.next()).done); } finally { jobEnd(proto, name); }
  return r.value;
}
// [fix4:perfui] Заранее, в паузах между кадрами: перенос клипа — 50–290 мс, разом в кадре это рывок
// (соседи, ярмарка). Промис — когда все клипы готовы. urgent — человека ждут (скачок времени, загрузка): куски крупнее и чаще
const wq = [], wWait = []; let wOn = false;
const wUrgent = () => wWait.some(w => w.urgent);
const wIdle = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: wUrgent() ? 40 : 200 }) : setTimeout(f, 16));
const wDone = (proto, names) => names.every(n => proto.clips[n] || !hasClip(n));
function wPump(dl) {
  const t0 = performance.now(), ms = wUrgent() ? 12 : Math.min(8, Math.max(3, dl && dl.timeRemaining ? dl.timeRemaining() - 1 : 4));
  while (wq.length && performance.now() - t0 < ms) {
    const [proto, name] = wq[0];
    if (proto.clips[name] || !hasClip(name)) { wq.shift(); continue; }
    let done = true; try { done = jobOf(proto, name).next().done; } catch (e) { console.error(e); }
    if (done) { jobEnd(proto, name); wq.shift(); }
  }
  for (let i = wWait.length - 1; i >= 0; i--) if (wDone(wWait[i].proto, wWait[i].names)) { wWait[i].res(wWait[i].proto); wWait.splice(i, 1); }
  if (wq.length) wIdle(wPump); else wOn = false;
}
export function warmClips(proto, names, urgent = false) {
  if (!LIB || wDone(proto, names)) return Promise.resolve(proto);
  for (const n of names) if (!proto.clips[n] && hasClip(n) && !wq.some(x => x[0] === proto && x[1] === n)) wq.push([proto, n]);
  if (!wOn) { wOn = true; wIdle(wPump); }
  return new Promise(res => wWait.push({ proto, names, res, urgent }));
}
export const hasClip = name => !!(LIB && LIB.clips[name]);

/* ---------------- экземпляр персонажа ---------------- */
export const BODY_H = 1.6;          // макушка (без волос и шляпы), метры
export function createCharacter(proto, look) {
  const obj = SkeletonUtils.clone(proto.root);
  let mesh = null; obj.traverse(o => { if (o.isSkinnedMesh) mesh = o; });
  mesh.material = mesh.material.map(m => m.clone());
  mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false;
  const g = new THREE.Group(); g.add(obj);
  const s = BODY_H / proto.headTop; g.scale.setScalar(s);
  const inst = { g, obj, mesh, proto, mixer: new THREE.AnimationMixer(obj), acts: {}, cur: null, scale: s, groundMode: 'feet', groundY: 0, look: null };
  inst.head = obj.getObjectByName('Head');
  inst.hand = { L: obj.getObjectByName('FistL'), R: obj.getObjectByName('FistR') };
  if (look) applyLook(inst, look);
  return inst;
}
const _tc = new THREE.Color();
export function applyLook(inst, look) {
  inst.look = look;
  inst.mesh.material.forEach((m, i) => {
    const def = inst.proto.mats[i].c, role = inst.proto.mats[i].role;
    let c = def;
    if (m.name === 'Skin') c = SKINS[look.skin] || SKINS[0];
    else if (m.name === 'Face') c = '#2a1d16';
    else if (role === 'hair' && look.hair) c = look.hair;
    else if (role === 'top' && look.top) c = look.top;
    else if (role === 'top2' && look.top) c = _tc.set(look.top).multiplyScalar(0.8).getStyle();   // отделка — чуть темнее верха
    else if (role === 'bottom' && look.bottom) c = look.bottom;
    m.color.set(c);
  });
}
export function disposeCharacter(inst) {
  inst.mixer.stopAllAction(); inst.mixer.uncacheRoot(inst.obj);
  inst.mesh.material.forEach(m => m.dispose());
  if (inst.g.parent) inst.g.parent.remove(inst.g);
}
export function action(inst, name) {
  if (inst.acts[name]) return inst.acts[name];
  const clip = getClip(inst.proto, name); if (!clip) return null;
  return (inst.acts[name] = inst.mixer.clipAction(clip));
}
// Включает клип с плавным переходом. opts: fade, loop, speed, from (сек), clamp
export function play(inst, name, opts = {}) {
  const a = action(inst, name); if (!a) return null;
  const fade = opts.fade ?? 0.25;
  if (inst.cur === a && !opts.restart) { if (opts.speed != null) a.timeScale = opts.speed; return a; }
  a.reset(); a.setLoop(opts.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = opts.loop === false;
  a.timeScale = opts.speed ?? 1; if (opts.from) a.time = opts.from;
  a.enabled = true; a.setEffectiveWeight(1);
  if (inst.cur && inst.cur !== a) { a.crossFadeFrom(inst.cur, fade, false); } else a.fadeIn(fade);
  a.play(); inst.cur = a; inst.curName = name;
  return a;
}
// Высота подошвы над нулём модели для текущей смеси клипов
function groundOf(inst) {
  let sw = 0, sy = 0;
  for (const n in inst.acts) {
    const a = inst.acts[n]; if (!a.isRunning() && !(a.clampWhenFinished && a.enabled && a.getEffectiveWeight() > 0)) continue;
    const w = a.getEffectiveWeight(); if (w <= 0.001) continue;
    const u = a.getClip().userData; if (!u || !u.ground) continue;
    const f = clamp(a.time * u.fps, 0, u.ground.length - 1), i = Math.floor(f), t = f - i;
    const g = u.ground[i] * (1 - t) + u.ground[Math.min(i + 1, u.ground.length - 1)] * t;
    sw += w; sy += g * w;
  }
  return sw > 0 ? sy / sw : inst.proto.restSole || 0;
}
export function updateCharacter(inst, dt) {
  inst.mixer.update(dt);
  if (inst.groundMode === 'feet') inst.obj.position.y = -groundOf(inst);
  else if (inst.groundMode === 'none') inst.obj.position.y = -(inst.proto.restSole || 0);
}

/* =================================================================
   Игрок: действия, ходьба, сидение, сон, реквизит, вид от первого лица
   ================================================================= */
// kind -> клип библиотеки. from/to — доли клипа, speed — скорость, hit — доля длительности,
// в которую срабатывает событие (посадка семени, удар топора…), prop — предмет в руке
export const ACTIONS = {
  plant:     { clip: 'idle', D: 2.9, hit: 0.76, fb: { clip: 'plant', speed: 1.5, to: 0.92, hit: 0.55 } },
  water:     { clip: 'idle', D: 2.7, hit: 0.7, fb: { clip: 'water', speed: 1.5, to: 0.86, hit: 0.5, prop: 'can' } },
  harvest:   { clip: 'idle', D: 2.3, hit: 0.56, fb: { clip: 'harvest', speed: 1.45, to: 0.9, hit: 0.55 } },
  chop:      { clip: 'idle', D: 3.0, hit: 0.677, fb: { clip: 'chop', speed: 0.9, from: 0.5, len: 1, hit: 0.72, prop: 'axe' } },
  feed:      { clip: 'idle', D: 2.6, hit: 0.615, fb: { clip: 'harvest', speed: 1.6, from: 0.15, to: 0.8, hit: 0.55, prop: 'hay' } },
  pet:       { clip: 'idle', D: 3.2, hit: 0.62, fb: { clip: 'interact', speed: 1.15, from: 0.1, to: 0.85, hit: 0.5 } },
  milk:      { clip: 'idle', D: 3.6, hit: 0.85, fb: { clip: 'kneel_fix', speed: 1.9, from: 0.05, to: 0.78, hit: 0.65, prop: 'bucket' } },
  collect:   { clip: 'idle', D: 2.6, hit: 0.62, fb: { clip: 'harvest', speed: 1.5, to: 0.9, hit: 0.55 } },
  fill:      { clip: 'idle', D: 3.5, hit: 0.85, fb: { clip: 'chest_open', speed: 1.1, to: 0.95, hit: 0.55, prop: 'can' } },
  pickup:    { clip: 'pickup_table', speed: 0.8,  hit: 0.5 },
  cook:      { clip: 'idle', D: 3.0, hit: 0.8, fb: { clip: 'interact', speed: 1.0, hit: 0.5 } },
  cheer:     { clip: 'yes',          speed: 1.25, to: 0.72, hit: 0.3 },
  dance:     { clip: 'dance',        loop: true },
  eat:       { clip: 'consume',      speed: 1.0,  hit: 0.5 },
  fish_cast: { clip: 'throw',        speed: 1.0,  to: 0.85, hit: 0.42, overlay: true },   // удочка — своя у pond.js
  fish_wait: { clip: 'idle_lantern', loop: true, overlay: true },
  fish_reel: { clip: 'push',         loop: true, speed: 1.8, overlay: true },
  sit: { special: true }, sleep: { special: true }, carry: { special: true },
};
// старые имена клипов из game.js -> kind
const OLD = { PickUp: 'pickup', Punch: 'chop', Idle: 'pet', Victory: 'cheer', SitDown: 'sit', Walk_Carry: 'carry' };
export const kindFromOld = name => ACTIONS[name] ? name : (OLD[name] || 'pickup');

// слой действий (actions.js): сценарии поз, IK рук, реквизит и эффекты поверх клипов
let LAYER = null;
export function setActionLayer(l) { LAYER = l; }
export const playerInternals = () => PL;
const PL = { inst: null, mode: 'loco', act: null, carry: false, idleT: 0, nextVar: 9, variant: null, fp: false, props: {}, propF: {}, onStep: null, stepT: -1, stepClip: null, seat: null, lie: null, turn: null };
export function setPlayer(inst) {
  PL.inst = inst; PL.mode = 'loco'; PL.act = null; PL.seat = PL.lie = null; PL.variant = null; PL.idleT = 0; PL.props = {};
  inst.groundMode = 'feet'; play(inst, 'idle', { fade: 0 });
  if (PL.fp) setFirstPerson(true);
}
export const playerMode = () => PL.mode;
export const isActing = () => PL.mode !== 'loco';
// Звук шагов: cb(foot 'L'|'R', gait 'walk'|'run'|'carry')
export function onFootstep(cb) { PL.onStep = cb; }

/* --- реквизит в руке --- */
export function registerProp(name, factory) { PL.propF[name] = factory; for (const k in PL.props) if (k === name) { PL.props[k].removeFromParent(); delete PL.props[k]; } }
// Предметы строятся в своей системе (Y — вверх/вдоль рукояти, Z — вперёд/лезвие/носик) и ставятся в кулак:
// up/fwd — куда в системе кости кулака смотрят оси Y и Z предмета (подобрано по позам действий), off — сдвиг, м.
// Свой предмет: registerProp(name, () => Object3D) и при необходимости PROP_POSE[name] = { hand, up, fwd, off }.
export const PROP_POSE = {
  axe:    { hand: 'R', up: [0.53, 0.85, -0.07], fwd: [0.66, -0.47, -0.58] },
  can:    { hand: 'R', up: [0.43, -0.14, 0.89], fwd: [0.27, 0.96, 0.04] },
  rod:    { hand: 'R', up: [0.58, 0.81, -0.1], fwd: [0.91, 0.04, 0.41] },
  hay:    { hand: 'R', off: [0, 0.08, 0.02] },
  bucket: { ground: [0.3, 0, 0.5] },     // ставится на землю рядом (вправо, вперёд от игрока)
};
function defaultProp(name) {
  const g = new THREE.Group(), M = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0 });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); return m; };
  if (name === 'axe') {
    add(new THREE.CylinderGeometry(0.017, 0.021, 0.66, 6), M('#8a5a32'), 0, 0.25, 0);
    add(new THREE.BoxGeometry(0.045, 0.13, 0.17), M('#9aa0a6'), 0, 0.5, 0.075);
  } else if (name === 'can') {
    const tin = M('#6f9fb8');
    add(new THREE.CylinderGeometry(0.085, 0.095, 0.17, 10), tin, 0, -0.13, 0);
    add(new THREE.CylinderGeometry(0.011, 0.02, 0.26, 6), tin, 0, -0.1, 0.17, 1.1);
    add(new THREE.CylinderGeometry(0.032, 0.012, 0.045, 8), tin, 0, -0.04, 0.29, 1.1);
    add(new THREE.BoxGeometry(0.018, 0.05, 0.12), tin, 0, -0.025, 0);
  } else if (name === 'rod') {
    add(new THREE.CylinderGeometry(0.007, 0.016, 1.5, 5), M('#7a5532'), 0, 0.6, 0);
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 8), M('#555'), 0, 0.06, 0.04, 0, 0, Math.PI / 2);
  } else if (name === 'hay') { add(new THREE.IcosahedronGeometry(0.1, 0), M('#d9bd55'), 0, 0, 0); }
  else if (name === 'bucket') { add(new THREE.CylinderGeometry(0.13, 0.11, 0.22, 12), M('#8d8f92'), 0, 0.11, 0); add(new THREE.CylinderGeometry(0.115, 0.115, 0.01, 12), M('#f4f1e8'), 0, 0.2, 0); }
  return g;
}
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bm = new THREE.Matrix4();
function showProp(name, on) {
  const inst = PL.inst; if (!inst) return;
  let p = PL.props[name];
  if (on && !p) {
    const obj = (PL.propF[name] || defaultProp)(name); if (!obj) return;
    const pose = PROP_POSE[name] || { hand: 'R' }, holder = new THREE.Group(); holder.add(obj);
    if (pose.ground) {   // на землю рядом с игроком (в системе модели игрока)
      holder.scale.setScalar(1 / inst.scale); holder.position.set(-pose.ground[0] / inst.scale, 0, pose.ground[2] / inst.scale);
      inst.obj.parent.add(holder);
    } else {
      const hand = inst.hand[pose.hand || 'R']; hand.updateWorldMatrix(true, false);
      const s = new THREE.Vector3().setFromMatrixScale(hand.matrixWorld).x / inst.g.scale.x;   // масштаб кости внутри модели
      holder.scale.setScalar(1 / (s * inst.scale));
      if (pose.up) {
        _by.fromArray(pose.up).normalize(); _bz.fromArray(pose.fwd); _bz.addScaledVector(_by, -_bz.dot(_by)).normalize(); _bx.crossVectors(_by, _bz);
        obj.quaternion.setFromRotationMatrix(_bm.makeBasis(_bx, _by, _bz));
      }
      if (pose.off) obj.position.fromArray(pose.off);
      hand.add(holder);
    }
    PL.props[name] = holder; p = holder;
  }
  if (p) p.visible = !!on;
}
function hideProps() { for (const k in PL.props) PL.props[k].visible = false; }

/* --- ходьба и стояние --- */
export const GAIT_FIX = { walk: 0.88, jog: 0.92, sprint: 1.0, carry: 1.0 };   // по скорости опорной стопы в клипе (замер: шаг ≈0.55, трусца ≈3 м/с)
function gaitSpeed(name) { const c = getClip(PL.inst.proto, name); return Math.max(0.2, c.userData.speed * PL.inst.scale * (GAIT_FIX[name] || 1)); }
// Вызывать каждый кадр, когда игрок свободен. speed — м/с по земле
export function locomote(speed, dt) {
  const i = PL.inst; if (!i || PL.mode !== 'loco') return;
  // поворот на месте: не скользим на стопах, а переступаем
  const yaw = i.g ? i.g.rotation.y : 0, dy = PL.lastYaw == null ? 0 : Math.atan2(Math.sin(yaw - PL.lastYaw), Math.cos(yaw - PL.lastYaw));
  PL.lastYaw = yaw; PL.turnRate = (PL.turnRate || 0) + ((dt > 0 && Math.abs(dy) < 0.6 ? Math.abs(dy) / dt : 0) - (PL.turnRate || 0)) * Math.min(1, dt * 12);
  if (speed < 0.2 && PL.turnRate > 1.6 && !PL.carry && !PL.fp) {
    PL.idleT = 0; PL.variant = null;
    const a = play(i, 'walk', { fade: 0.15 });
    if (a) a.timeScale = clamp(PL.turnRate * 0.3, 0.7, 1.5);
    return;
  }
  if (speed < 0.2) {
    PL.idleT += dt;
    if (PL.carry) { const a = play(i, 'carry', { fade: 0.3 }); if (a) a.timeScale = 0; return; }
    if (PL.variant) {
      PL.variant.t -= dt;
      if (PL.variant.t <= 0) { PL.variant = null; play(i, 'idle', { fade: 0.5 }); PL.nextVar = 10 + Math.random() * 10; PL.idleT = 0; }
      return;
    }
    play(i, 'idle', { fade: 0.3 });
    if (PL.idleT > PL.nextVar && !PL.fp) {
      const v = Math.random() < 0.6 ? { n: 'idle_fold', t: 4 + Math.random() * 3, loop: true } : { n: 'consume', t: 1.3, loop: false };
      play(i, v.n, { fade: 0.5, loop: v.loop }); PL.variant = v;
    }
    return;
  }
  PL.idleT = 0; PL.variant = null;
  let name = PL.carry ? 'carry' : speed < 1.2 ? 'walk' : 'jog';      // бег трусцой и на Shift: у спринта стопы скользят
  const a = play(i, name, { fade: 0.2 });
  if (a) a.timeScale = clamp(speed / gaitSpeed(name), 0.5, 2.2);
  // шаги
  if (PL.onStep && a) {
    const u = a.getClip().userData, t = a.time;
    if (PL.stepClip !== name) { PL.stepClip = name; PL.stepT = t; }
    else { for (const s of u.steps) { const crossed = PL.stepT <= t ? (s.t > PL.stepT && s.t <= t) : (s.t > PL.stepT || s.t <= t); if (crossed) PL.onStep(s.foot, name === 'walk' ? 'walk' : name === 'carry' ? 'carry' : 'run'); } PL.stepT = t; }
  }
}
export function setCarry(on) { PL.carry = !!on; }

/* --- действия --- */
// Проигрывает действие. Возвращает длительность в секундах (для зацикленных — длину одного цикла;
// они идут, пока не вызовут stopAction() или другое действие).
// opts: { onHit(), onDone(), face:{x,z}, dur (сек), loop, prop:false, seat/bed для sit/sleep }
export function playAction(kind, opts = {}) {
  const i = PL.inst; if (!i) return 0;
  kind = kindFromOld(kind);
  if (kind === 'sit') return sitOn(opts.seat || opts);
  if (kind === 'sleep') return lieDown(opts.bed || opts);
  if (kind === 'carry') { setCarry(opts.on !== false); return 0; }
  let def = ACTIONS[kind]; if (!def) return 0;
  if (PL.mode === 'sit' || PL.mode === 'lie') return 0;
  if (def.D && def.fb && !(LAYER && LAYER.can(kind, opts))) def = def.fb;   // сценарий не умеет эту цель — обычный клип
  endAction(true);
  const clip = getClip(i.proto, def.clip); if (!clip) return 0;
  const cd = clip.duration, from = (def.from || 0) * cd, len = (def.len ?? ((def.to ?? 1) - (def.from || 0))) * cd;
  let speed = def.speed || 1; if (opts.dur) speed = len / opts.dur;
  const loop = opts.loop ?? def.loop ?? false;
  // сценарные действия (def.D): клип — только основа (стойка, присед), движение рук и реквизит — в actions.js
  const D = def.D ? (opts.dur || def.D) : len / speed;
  if (def.D) play(i, def.clip, { fade: def.fade ?? 0.3, loop: true, speed: 1 });
  else play(i, def.clip, { fade: 0.18, restart: true, loop: loop || !!def.len, speed, from });
  PL.mode = 'action'; PL.variant = null;
  PL.act = { kind, loop, t: 0, D, hitAt: (def.hit ?? 0.5) * D, hit: false, onHit: opts.onHit, onDone: opts.onDone, prop: opts.prop === false ? null : def.prop };
  hideProps();
  if (opts.face) faceTo(opts.face.x, opts.face.z, def.D ? 0.25 : 0.18);
  if (LAYER && (def.D || def.overlay)) PL.act.dir = LAYER.start(kind, PL.act, opts) || null;
  if (PL.act.prop && !(PL.act.dir && PL.act.dir.ownProps)) showProp(PL.act.prop, true);
  return D;
}
export function stopAction() { if (PL.mode === 'action') endAction(false); }
function endAction(silent) {
  const a = PL.act; if (!a) return;
  PL.act = null; PL.mode = 'loco'; hideProps();
  if (a.dir && a.dir.end) a.dir.end(silent);
  if (!silent) play(PL.inst, PL.carry ? 'carry' : 'idle', { fade: 0.25 });
  if (a.onDone) a.onDone();
}
export function faceTo(x, z, time = 0.18) { const g = PL.inst.g; const want = Math.atan2(x - g.position.x, z - g.position.z); PL.turn = { want, t: time }; }

/* --- сидение --- */
// seat: { x, z, y (высота сиденья), rot (куда смотрит сидящий) }
function sitPose() {
  const i = PL.inst, c = getClip(i.proto, 'sit_idle'), u = c.userData, f = u.ground.length >> 1;
  // попа относительно точки опоры модели (в метрах)
  return { z: u.hipW[f * 3 + 2] * i.scale, seatH: (u.buttMin[f] - u.ground[f]) * i.scale };
}
// где встать перед сиденьем, чтобы сесть точно на него
export function seatStandPoint(seat) {
  if (!PL.inst) return { x: seat.x, z: seat.z };
  const sp = sitPose(), fx = Math.sin(seat.rot), fz = Math.cos(seat.rot);
  return { x: seat.x - fx * sp.z, z: seat.z - fz * sp.z };
}
export function sitOn(seat) {
  const i = PL.inst; if (!i || PL.mode === 'sit') return 0;
  endAction(true); hideProps();
  const sp = sitPose(), st = seatStandPoint(seat);
  i.g.position.x = st.x; i.g.position.z = st.z; i.g.rotation.y = seat.rot; PL.turn = null;
  const enter = getClip(i.proto, 'sit_enter');
  play(i, 'sit_enter', { fade: 0.2, loop: false, restart: true });
  PL.mode = 'sit'; PL.seat = { ...seat, lift: Math.max(0, (seat.y || 0) - sp.seatH), t: 0, D: enter.duration, phase: 'enter' };
  return enter.duration;
}
export function standUp() {
  const i = PL.inst; if (!i || PL.mode !== 'sit') return 0;
  const ex = getClip(i.proto, 'sit_exit');
  play(i, 'sit_exit', { fade: 0.2, loop: false, restart: true });
  PL.seat.phase = 'exit'; PL.seat.t = 0; PL.seat.D = ex.duration;
  return ex.duration;
}

/* --- сон: лечь на кровать / встать --- */
// bed: { x, z, y (высота матраса), rot (куда смотрит голова), standAt:{x,z} (куда встать) }
export function lieDown(bed = {}) {
  const i = PL.inst; if (!i) return 0;
  endAction(true); hideProps();
  const c = getClip(i.proto, 'lay_to_idle'), u = c.userData;
  const hx = u.hipW[0] * i.scale, hz = u.hipW[2] * i.scale, ex = u.headW[0] * i.scale, ez = u.headW[2] * i.scale;
  // ось тела в лежачей позе (от таза к голове), в системе модели
  const ang = Math.atan2(ex - hx, ez - hz), rot = (bed.rot ?? i.g.rotation.y) - ang;
  const cx = (hx + ex) / 2, cz = (hz + ez) / 2, cs = Math.cos(rot), sn = Math.sin(rot);
  const bx = bed.x ?? i.g.position.x, bz = bed.z ?? i.g.position.z;
  const target = { x: bx - (cx * cs + cz * sn), z: bz - (-cx * sn + cz * cs), rot, y: (bed.y || 0) - (u.allMin[0] - i.proto.restSole) * i.scale };
  const from = { x: i.g.position.x, z: i.g.position.z, rot: i.g.rotation.y, y: i.g.position.y };
  const a = play(i, 'lay_to_idle', { fade: 0.25, loop: false, restart: true, speed: -1 });
  a.time = c.duration; a.paused = false;
  PL.mode = 'lie'; PL.turn = null;
  PL.lie = { phase: 'down', t: 0, D: c.duration, from, target, standAt: bed.standAt || null };
  i.groundMode = 'none';
  return c.duration;
}
export function getUp() {
  const i = PL.inst; if (!i || PL.mode !== 'lie') return 0;
  const c = getClip(i.proto, 'lay_to_idle');
  const a = play(i, 'lay_to_idle', { fade: 0, loop: false, restart: true, speed: 1 });   // тот же клип: без затухания, иначе на кадр проваливается
  const L = PL.lie; L.phase = 'up'; L.t = 0; L.D = c.duration;
  L.from = { x: i.g.position.x, z: i.g.position.z, rot: i.g.rotation.y, y: i.g.position.y };
  const st = L.standAt || { x: i.g.position.x, z: i.g.position.z };
  L.target = { x: st.x, z: st.z, rot: i.g.rotation.y, y: 0 };
  void a; return c.duration;
}

/* --- вид от первого лица --- */
export function setFirstPerson(on) {
  PL.fp = !!on; const i = PL.inst; if (!i) return;
  i.head.scale.setScalar(on ? 0.001 : 1);
}
const _eye = new THREE.Vector3();
// Точка глаз в мировых координатах (для камеры от первого лица)
export function eyePosition(out = _eye) {
  const i = PL.inst; i.head.updateWorldMatrix(true, false);
  out.setFromMatrixPosition(i.head.matrixWorld);
  const fy = i.g.rotation.y; out.x += Math.sin(fy) * 0.1; out.z += Math.cos(fy) * 0.1; out.y += 0.12;
  return out;
}

/* --- кадр игрока --- */
const sm = x => x * x * (3 - 2 * x);
export function updatePlayer(dt) {
  const i = PL.inst; if (!i) return;
  if (PL.turn) {   // плавный поворот к цели
    const g = i.g, d = Math.atan2(Math.sin(PL.turn.want - g.rotation.y), Math.cos(PL.turn.want - g.rotation.y));
    const k = Math.min(1, dt / Math.max(0.01, PL.turn.t)); g.rotation.y += d * k; PL.turn.t -= dt; if (PL.turn.t <= 0 || Math.abs(d) < 0.01) { g.rotation.y = PL.turn.want; PL.turn = null; }
  }
  updateCharacter(i, dt);
  if (LAYER) LAYER.update(dt, PL);
  if (PL.mode === 'action') {
    const a = PL.act; a.t += dt;
    if (!a.hit && a.t >= a.hitAt) { a.hit = true; if (a.onHit) a.onHit(); }
    if (!a.loop && a.t >= a.D - 0.12) endAction(false);
  } else if (PL.mode === 'sit') {
    const s = PL.seat; s.t += dt; const k = sm(clamp(s.t / s.D, 0, 1));
    if (s.phase === 'enter') { i.g.position.y = s.lift * k; if (s.t >= s.D) { s.phase = 'idle'; play(i, 'sit_idle', { fade: 0.3 }); } }
    else if (s.phase === 'idle') i.g.position.y = s.lift;
    else if (s.phase === 'exit') { i.g.position.y = s.lift * (1 - k); if (s.t >= s.D - 0.1) { i.g.position.y = 0; PL.mode = 'loco'; PL.seat = null; play(i, 'idle', { fade: 0.25 }); } }
  } else if (PL.mode === 'lie') {
    const L = PL.lie; L.t += dt; const k = sm(clamp(L.t / L.D, 0, 1)), g = i.g;
    const dr = Math.atan2(Math.sin(L.target.rot - L.from.rot), Math.cos(L.target.rot - L.from.rot));
    if (L.phase !== 'still') {
      g.position.x = L.from.x + (L.target.x - L.from.x) * k; g.position.z = L.from.z + (L.target.z - L.from.z) * k;
      g.position.y = L.from.y + (L.target.y - L.from.y) * k; g.rotation.y = L.from.rot + dr * k;
    }
    if (L.phase === 'down' && L.t >= L.D) L.phase = 'still';
    if (L.phase === 'up' && L.t >= L.D - 0.1) { g.position.y = 0; i.groundMode = 'feet'; PL.mode = 'loco'; PL.lie = null; play(i, 'idle', { fade: 0.3 }); }
  }
}

/* =================================================================
   Животные (FBX): высота нижней точки по кадрам клипа — копыта на земле
   ================================================================= */
const _gv = new THREE.Vector3();
export function groundTable(src, clip, fps = 12) {
  const cache = src.userData.ground || (src.userData.ground = {});
  if (cache[clip.name]) return cache[clip.name];
  let rig = src.userData.gRig;
  if (!rig) {
    const root = SkeletonUtils.clone(src.scene); root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.updateMatrixWorld(true);
    const meshes = []; root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
    let mn = 1e9, mx = -1e9; const all = [];
    for (const m of meshes) { const n = m.geometry.attributes.position.count; for (let i = 0; i < n; i++) { m.getVertexPosition(i, _gv); _gv.applyMatrix4(m.matrixWorld); all.push([m, i, _gv.y]); if (_gv.y < mn) mn = _gv.y; if (_gv.y > mx) mx = _gv.y; } }
    const low = all.filter(a => a[2] < mn + (mx - mn) * 0.3).map(a => [a[0], a[1]]);
    rig = src.userData.gRig = { root, low, mixer: new THREE.AnimationMixer(root) };
  }
  const n = Math.max(2, Math.ceil(clip.duration * fps) + 1), g = new Float32Array(n);
  const a = rig.mixer.clipAction(clip); a.reset(); a.play();
  for (let f = 0; f < n; f++) {
    a.time = Math.min(clip.duration, f / fps); rig.mixer.update(0); rig.root.updateMatrixWorld(true);
    let m = 1e9; for (const [mesh, i] of rig.low) { mesh.getVertexPosition(i, _gv); _gv.applyMatrix4(mesh.matrixWorld); if (_gv.y < m) m = _gv.y; } g[f] = m;
  }
  a.stop(); rig.mixer.uncacheAction(clip);
  return (cache[clip.name] = { g, fps });
}
// смесь всех играющих клипов: на сколько поднять модель, чтобы нижняя точка была на y=0
export function mixGround(acts, src) {
  let sw = 0, sy = 0;
  for (const n in acts) {
    const a = acts[n]; if (!a.isRunning()) continue; const w = a.getEffectiveWeight(); if (w <= 0.001) continue;
    const tb = groundTable(src, a.getClip()), f = clamp(a.time * tb.fps, 0, tb.g.length - 1), i = Math.floor(f), k = f - i;
    sy += (tb.g[i] * (1 - k) + tb.g[Math.min(i + 1, tb.g.length - 1)] * k) * w; sw += w;
  }
  return sw > 0 ? sy / sw : null;
}
