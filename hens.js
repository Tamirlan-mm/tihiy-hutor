/* =================================================================
   Куры: курятник у загона (насест на ножках, лесенка, гнездо с
   откидной крышкой, кормушка, поилка, флюгер-петушок) и стайка кур.

   Куры ходят, кивают головой в такт шагу, клюют, роют лапой, чистят
   перья, хлопают крыльями, оглядываются; от бегущего героя с криком
   разбегаются. Насыпал зерна — сбегаются клевать. Покормленная курица
   днём уходит в курятник и выходит с песней — в гнезде яйцо. Вечером
   все уходят на насест, утром выходят по одной.
   ================================================================= */
import * as THREE from 'three';
import { V, clamp, lerp, rand, angDiff, damp, piece, merged, blob, MAT, MAT2, MAT_STATIC, trs, ZERO, Flock } from './critterkit.js';
import { isGuest, keepRunning } from './coop.js';   // [fix:coop] яйца считает только хозяин

let G = null, K = null;
export const COOP = { x: 17.6, z: 0.6, r: -1.28 };     // дверца и лесенка смотрят на хутор (на запад)
const CS = Math.cos(COOP.r), SN = Math.sin(COOP.r);
export const cw = (lx, lz, out = { x: 0, z: 0 }) => { out.x = COOP.x + lx * CS + lz * SN; out.z = COOP.z - lx * SN + lz * CS; return out; };
export const AREA = { ...cw(-0.2, 2.6), r: 3.9 };       // где куры гуляют
export const FEEDER = cw(-0.55, 1.5), NEST = cw(1.16, 0), DOOR_Y = 0.54;
export const FEED_STAND = cw(-0.55, 2.4), NEST_STAND = cw(1.98, 0);
const RAMP = [cw(0.45, 1.85), cw(0.45, 0.74), cw(0.45, 0.3)];   // низ лесенки → дверца → внутрь
const RAMP_Y = [0, DOOR_Y + 0.02, DOOR_Y + 0.02];
export const COLORS = ['#f2eee4', '#b8622e', '#8e877a', '#34302d', '#d8b37a'];   // белая, рыжая, пеструшка, чёрная, палевая
export const COLOR_NAMES = ['Белая', 'Рыжая', 'Пеструшка', 'Чёрная', 'Палевая'];
export const MAX = 8;

/* ---------- курятник ---------- */
const C = { wood: '#a8754a', wood2: '#99683f', dark: '#5d3f27', trim: '#eadfc4', roof: '#3f6b73', roof2: '#34585f', straw: '#d9bd5e', hole: '#22170e', metal: '#8d969b', glass: '#2c3b42' };
let coop = null, lid = null, eggsIM = null, grainFill = null;
const box = (w, h, d, c, p, r, o = {}) => piece(new THREE.BoxGeometry(w, h, d), c, { p, r, ...o });
function buildCoop() {
  const L = [];
  for (const [x, z] of [[-0.82, -0.55], [0.82, -0.55], [-0.82, 0.55], [0.82, 0.55]]) L.push(box(0.09, 0.52, 0.09, C.dark, [x, 0.26, z]));
  L.push(box(1.88, 0.08, 1.38, C.wood2, [0, 0.52, 0]));
  // стены из досок
  for (let i = 0; i < 8; i++) for (const z of [-0.655, 0.655]) L.push(box(0.236, 1.0, 0.05, i % 2 ? C.wood : C.wood2, [-0.826 + i * 0.236, 1.06, z], null, { shade: (x, y) => 0.9 + (y - 0.56) * 0.1 }));
  for (let i = 0; i < 6; i++) for (const x of [-0.93, 0.93]) L.push(box(0.05, 1.0, 0.222, i % 2 ? C.wood2 : C.wood, [x, 1.06, -0.555 + i * 0.222]));
  for (const [x, z] of [[-0.93, -0.655], [0.93, -0.655], [-0.93, 0.655], [0.93, 0.655]]) L.push(box(0.075, 1.04, 0.075, C.trim, [x, 1.06, z]));
  // фронтоны (треугольники на боковых стенах)
  const tri = new THREE.Shape(); tri.moveTo(-0.68, 0); tri.lineTo(0.68, 0); tri.lineTo(0, 0.47); tri.lineTo(-0.68, 0);
  const tg = new THREE.ExtrudeGeometry(tri, { depth: 0.05, bevelEnabled: false });
  for (const x of [-0.955, 0.905]) L.push(piece(tg, C.wood, { p: [x, 1.56, 0], r: [0, Math.PI / 2, 0] }));
  // крыша: дранка полосами
  const ang = Math.atan2(0.48, 0.76);
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const d = 0.235, t = (k + 0.5) / 4, zc = s * 0.76 * t, yc = 2.03 - 0.48 * t + 0.03;
    L.push(box(2.2, 0.06, d + 0.03, k % 2 ? C.roof : C.roof2, [0, yc + (k % 2) * 0.006, zc], [s * ang, 0, 0]));
  }
  L.push(box(2.24, 0.08, 0.13, C.roof2, [0, 2.07, 0]));
  // дверца-лаз с задвижкой, окошко
  L.push(box(0.3, 0.36, 0.02, C.hole, [0.45, 0.75, 0.687]));
  L.push(box(0.36, 0.3, 0.025, C.wood2, [0.45, 1.13, 0.697]));
  for (const x of [0.25, 0.65]) L.push(box(0.03, 0.72, 0.03, C.trim, [x, 0.93, 0.7]));
  L.push(box(0.42, 0.36, 0.03, C.trim, [-0.4, 1.17, 0.685]), box(0.32, 0.27, 0.035, C.glass, [-0.4, 1.17, 0.69]), box(0.025, 0.27, 0.04, C.trim, [-0.4, 1.17, 0.692]), box(0.32, 0.025, 0.04, C.trim, [-0.4, 1.17, 0.692]));
  // лесенка с перекладинами
  const ra = Math.atan2(0.52, 1.0), rl = Math.hypot(0.52, 1.0);
  L.push(box(0.32, 0.035, rl, C.wood, [0.45, 0.28, 1.2], [ra, 0, 0]));
  for (let i = 0; i < 6; i++) { const t = (i + 0.5) / 6; L.push(box(0.3, 0.025, 0.03, C.dark, [0.45, 0.54 - 0.52 * t + 0.03, 0.7 + 1.0 * t], [ra, 0, 0])); }
  // гнездо сбоку: ящик из досок, перегородка, солома
  const nx = 1.16;
  // передняя стенка низкая, боковые — скосом от стены курятника: сверху видно солому и яйца
  L.push(box(0.46, 0.04, 0.96, C.wood2, [nx, 0.76, 0]), box(0.04, 0.24, 0.96, C.wood, [nx + 0.21, 0.86, 0]));
  const side = (y1, d) => { const sh = new THREE.Shape(); sh.moveTo(0.93, 0.74); sh.lineTo(1.39, 0.74); sh.lineTo(1.39, 0.98); sh.lineTo(0.93, y1); sh.lineTo(0.93, 0.74); return new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); };
  for (const z of [-0.48, 0.44]) L.push(piece(side(1.18, 0.04), C.wood, { p: [0, 0, z] }));
  L.push(piece(side(1.02, 0.03), C.wood2, { p: [0, -0.05, -0.015] }));
  for (const z of [-0.23, 0.23]) { L.push(box(0.36, 0.06, 0.38, C.straw, [nx, 0.8, z])); for (let k = 0; k < 6; k++) L.push(box(0.012, 0.012, rand(0.1, 0.16), C.straw, [nx + rand(-0.15, 0.15), 0.84, z + rand(-0.15, 0.15)], [0, rand(0, 3), rand(-0.3, 0.3)], { shade: () => rand(0.85, 1.1) })); }
  for (const z of [-0.36, 0.36]) L.push(box(0.05, 0.05, 0.42, C.dark, [nx + 0.06, 0.6, z], [0, 0, -0.75]));
  // кормушка-корытце
  const fx = -0.55, fz = 1.5;
  for (const s of [-1, 1]) L.push(box(0.9, 0.025, 0.17, C.wood, [fx, 0.22, fz + s * 0.06], [s * 0.6, 0, 0]));
  for (const x of [-0.45, 0.45]) { L.push(box(0.03, 0.14, 0.24, C.wood2, [fx + x, 0.24, fz])); L.push(box(0.05, 0.18, 0.05, C.dark, [fx + x, 0.09, fz])); }
  // поилка
  L.push(piece(new THREE.CylinderGeometry(0.2, 0.17, 0.07, 10), C.metal, { p: [1.18, 0.035, 1.32] }), piece(new THREE.CylinderGeometry(0.17, 0.17, 0.012, 10), '#7fb3c9', { p: [1.18, 0.066, 1.32] }));
  const g = new THREE.Group(); g.position.set(COOP.x, 0, COOP.z); g.rotation.y = COOP.r; G.scene.add(g);
  const vaneL = [];
  const strawL = () => { const st = []; for (let i = 0; i < 40; i++) { const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * 2.1; st.push(box(0.012, 0.006, rand(0.08, 0.15), i % 3 ? C.straw : '#c9a947', [0.1 + Math.cos(a) * r, 0.018, 1.0 + Math.sin(a) * r], [0, rand(0, 6), 0])); } return st; };   // соломинки на вытоптанной земле
  // крышка гнезда — отдельно: откидывается, когда собираем яйца
  lid = new THREE.Group(); lid.position.set(0.935, 1.18, 0); g.add(lid);
  const lm = new THREE.Mesh(merged([box(0.52, 0.04, 1.02, C.roof, [0.25, 0, 0]), box(0.04, 0.06, 0.2, C.dark, [0.47, -0.02, 0])]), MAT_STATIC /* [fix:core] снег */); lm.castShadow = true; lid.add(lm);
  lid.rotation.z = -0.41;
  // яйца в гнезде
  const eg = new THREE.SphereGeometry(0.03, 8, 6); eg.scale(1, 1.3, 1);
  eggsIM = new THREE.InstancedMesh(eg, new THREE.MeshStandardMaterial({ color: '#f3e6d0', roughness: 0.55 }), 12); eggsIM.count = 0; eggsIM.castShadow = false; eggsIM.frustumCulled = false; g.add(eggsIM);   // число яиц меняется — рамку не пересчитываем
  const m = new THREE.Matrix4();
  for (let i = 0; i < 12; i++) { const z = (i % 2 ? 0.23 : -0.23) + ((i >> 1) % 3 - 1) * 0.09, x = nx + ((i >> 1) % 2 ? 0.06 : -0.06) + (i > 5 ? 0.03 : 0); trs(m, x, 0.865 + (i > 5 ? 0.03 : 0), z + (i > 5 ? 0.04 : 0), rand(-0.3, 0.3), rand(0, 6), rand(-0.6, 0.6)); eggsIM.setMatrixAt(i, m); }
  eggsIM.instanceMatrix.needsUpdate = true;
  // зерно в корытце (видно, когда покормили)
  grainFill = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.03, 0.12), new THREE.MeshStandardMaterial({ color: '#e0c060', roughness: 1 })); grainFill.position.set(fx, 0.25, fz); grainFill.visible = false; g.add(grainFill);
  // флюгер-петушок на коньке (неподвижный — в общий меш, отдельно не рисуется)
  const VC = '#3a3632', vx = -0.75, vy = 2.1;
  const sh = new THREE.Shape(), P = [[-0.12, 0.02], [-0.16, 0.12], [-0.13, 0.2], [-0.08, 0.14], [-0.05, 0.08], [0.04, 0.08], [0.06, 0.15], [0.05, 0.2], [0.08, 0.23], [0.1, 0.2], [0.12, 0.19], [0.1, 0.16], [0.1, 0.12], [0.08, 0.05], [0.03, 0.0], [0.02, -0.03], [-0.04, -0.03], [-0.05, 0.0]];
  sh.moveTo(P[0][0], P[0][1]); for (const [x, y] of P.slice(1)) sh.lineTo(x, y);
  vaneL.push(piece(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 5), VC, { p: [vx, vy + 0.17, 0] }),
    piece(new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: false }), VC, { p: [vx, vy + 0.34, -0.008], s: 1.3 }),
    piece(new THREE.BoxGeometry(0.3, 0.012, 0.012), VC, { p: [vx, vy + 0.3, 0] }), piece(new THREE.BoxGeometry(0.012, 0.012, 0.22), VC, { p: [vx, vy + 0.3, 0] }));
  coop = new THREE.Mesh(merged([...L, ...vaneL, ...strawL()]), MAT_STATIC /* [fix:core] снег на крыше */); coop.castShadow = coop.receiveShadow = true; coop.name = 'coop'; g.add(coop);
  // вытоптанная земля вокруг с соломинками
  const R = 2.5, seg = 36, pos = [], col = [], idx = [];
  pos.push(0, 0, 0); col.push(0.42, 0.33, 0.22, 0.9);
  for (let k = 1; k <= 2; k++) for (let s = 0; s < seg; s++) { const a = s / seg * 6.283, r = R * (k === 1 ? 0.62 : 1) * (1 + 0.12 * Math.sin(a * 5 + k)); pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); col.push(0.45, 0.36, 0.24, k === 1 ? 0.75 : 0); }
  for (let s = 0; s < seg; s++) { idx.push(0, 1 + (s + 1) % seg, 1 + s); const a = 1 + s, b = 1 + (s + 1) % seg; idx.push(a, b, a + seg, b, b + seg, a + seg); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); dg.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); dg.setIndex(idx); dg.computeVertexNormals();
  const dirt = new THREE.Mesh(dg, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  dirt.position.set(0.1, 0.012, 1.0); dirt.receiveShadow = true; g.add(dirt);
  // коллайдеры героя и кур
  const col0 = [[-0.45, 0, 0.78], [0.45, 0, 0.78], [1.2, 0, 0.45], [-0.55, 1.5, 0.45], [1.18, 1.32, 0.24]];
  for (const [x, z, r] of col0) { const p = cw(x, z); G.colliders.push({ x: p.x, z: p.z, r }); HCOL.push({ x: p.x, z: p.z, r: r + 0.1 }); }
  const rp = cw(0.45, 1.2); G.colliders.push({ x: rp.x, z: rp.z, r: 0.3 });   // на лесенку герой не заходит
  for (const [x, z, r] of [[0.45, 1.05, 0.22], [0.45, 1.45, 0.2]]) { const q = cw(x, z); HCOL.push({ x: q.x, z: q.z, r }); }   // куры поднимаются по ней, а не проходят сквозь
}
const HCOL = [];   // от чего куры отходят (курятник и вещи у него; ближние коллайдеры мира — в build)

export function setLid(a) { if (lid) lid.rotation.z = -0.41 + a * 2.0; }   // 0 — закрыта (скат наружу), 1 — откинута к стене
export const lidObj = () => lid;
export function showEggs(n) { if (eggsIM) eggsIM.count = clamp(n, 0, 12); }
export function refreshNest() {
  if (!eggsIM) return;
  const S = G.S, n = clamp((S.cr && S.cr.nest) || 0, 0, 12);   // [fix:coop] гнездо — приращениями: в гонке сборов не уходим в минус
  eggsIM.count = n;
  grainFill.visible = !!(S.cr && S.cr.henFed);
}
export const nestEggWorld = (i, out = V()) => { const m = new THREE.Matrix4(); eggsIM.getMatrixAt(Math.max(0, i), m); out.setFromMatrixPosition(m); return out.applyMatrix4(eggsIM.parent.matrixWorld); };

/* ---------- модель курицы ---------- */
function henParts() {
  const W = '#ffffff';
  const body = merged([
    piece(blob(1), W, { s: [0.15, 0.135, 0.19], p: [0, 0, -0.01], shade: (x, y) => 0.9 + 0.1 * clamp(y / 0.13, -1, 1) }),
    piece(blob(1), W, { s: [0.128, 0.122, 0.12], p: [0, -0.012, 0.09], shade: () => 0.97 }),
    // хвост — округлый веер торчком, кончики темнее
    piece(blob(1), W, { s: [0.045, 0.115, 0.085], p: [0, 0.095, -0.165], r: [-0.55, 0, 0], shade: (x, y) => y > 0.17 ? 0.66 : 0.9 }),
    piece(blob(1), W, { s: [0.035, 0.08, 0.06], p: [0, 0.12, -0.2], r: [-0.9, 0, 0], shade: (x, y) => y > 0.17 ? 0.6 : 0.84 }),
  ]);
  const head = merged([
    piece(new THREE.CylinderGeometry(0.052, 0.078, 0.12, 7), W, { p: [0, 0.055, 0.01], r: [0.25, 0, 0], shade: () => 0.97 }),
    piece(blob(1), W, { s: [0.07, 0.074, 0.08], p: [0, 0.14, 0.04] }),
  ]);
  const face = merged([
    piece(new THREE.ConeGeometry(0.021, 0.062, 4), '#e8b33c', { p: [0, 0.132, 0.134], r: [Math.PI / 2, 0, 0], s: [1, 1, 0.75] }),
    piece(blob(0), '#d63a2c', { s: [0.012, 0.027, 0.028], p: [0, 0.216, 0.008] }),
    piece(blob(0), '#d63a2c', { s: [0.013, 0.033, 0.03], p: [0, 0.222, 0.045] }),
    piece(blob(0), '#d63a2c', { s: [0.012, 0.026, 0.026], p: [0, 0.212, 0.08] }),
    piece(blob(0), '#d63a2c', { s: [0.014, 0.03, 0.013], p: [0, 0.09, 0.104] }),
    piece(blob(0), '#141414', { s: 0.0125, p: [0.06, 0.155, 0.085] }), piece(blob(0), '#141414', { s: 0.0125, p: [-0.06, 0.155, 0.085] }),
    piece(blob(0), '#c8402e', { s: [0.005, 0.012, 0.01], p: [0.068, 0.125, 0.045] }), piece(blob(0), '#c8402e', { s: [0.005, 0.012, 0.01], p: [-0.068, 0.125, 0.045] }),
  ]);
  const wing = merged([piece(blob(1), W, { s: [0.032, 0.09, 0.15], p: [0.014, -0.046, -0.078], r: [0.12, 0, 0], shade: (x, y, z) => z < -0.16 ? 0.66 : y > 0.02 ? 0.92 : 0.84 })]);
  const LEG = '#e2a640';
  const leg = merged([
    piece(new THREE.CylinderGeometry(0.011, 0.013, 0.2, 5), LEG, { p: [0, -0.075, 0] }),
    piece(new THREE.BoxGeometry(0.013, 0.01, 0.075), LEG, { p: [0, -0.178, 0.032] }),
    piece(new THREE.BoxGeometry(0.012, 0.01, 0.065), LEG, { p: [0.022, -0.178, 0.025], r: [0, 0.5, 0] }),
    piece(new THREE.BoxGeometry(0.012, 0.01, 0.065), LEG, { p: [-0.022, -0.178, 0.025], r: [0, -0.5, 0] }),
    piece(new THREE.BoxGeometry(0.01, 0.01, 0.04), LEG, { p: [0, -0.178, -0.022] }),
  ]);
  // петух: высокий гребень, длинные серёжки и косицы хвоста дугой (у кур эти части пустые); золотая грива — цветом шеи
  const R = '#d22f24', TL = ['#1d2a24', '#27403a', '#1a2320'];
  const comb2 = merged([
    piece(blob(0), R, { s: [0.014, 0.04, 0.03], p: [0, 0.235, -0.005] }), piece(blob(0), R, { s: [0.015, 0.05, 0.032], p: [0, 0.245, 0.035] }),
    piece(blob(0), R, { s: [0.014, 0.044, 0.03], p: [0, 0.238, 0.075] }), piece(blob(0), R, { s: [0.012, 0.03, 0.022], p: [0, 0.222, 0.105] }),
    piece(blob(0), R, { s: [0.012, 0.045, 0.014], p: [0.01, 0.075, 0.1] }), piece(blob(0), R, { s: [0.012, 0.045, 0.014], p: [-0.01, 0.075, 0.1] }),
  ]);
  const tl = [];
  for (let k = 0; k < 5; k++) {
    const a = -0.5 + k * 0.25, len = 0.26 + (k === 2 ? 0.06 : 0) - Math.abs(k - 2) * 0.02;
    tl.push(piece(new THREE.TorusGeometry(len * 0.55, 0.022, 3, 9, Math.PI * 0.85), TL[k % 3], { p: [Math.sin(a) * 0.03, 0.13, -0.16], r: [0, Math.PI / 2 + a * 0.6, 0.35], s: [1, 1, 0.6] }));
  }
  tl.push(piece(blob(1), TL[0], { s: [0.04, 0.1, 0.08], p: [0, 0.1, -0.17], r: [-0.6, 0, 0] }));
  const tail2 = merged(tl);
  return [
    // на телефоне тень отбрасывает только корпус (меньше работы в проходе теней)
    { name: 'body', geo: body, tint: true }, { name: 'head', geo: head, tint: true, shadow: !G.isTouch }, { name: 'face', geo: face, shadow: false },
    { name: 'wing', geo: wing, tint: true, per: 2, mat: MAT2, shadow: !G.isTouch }, { name: 'leg', geo: leg, per: 2, mat: MAT2, shadow: !G.isTouch },
    { name: 'comb2', geo: comb2, shadow: false }, { name: 'tail2', geo: tail2, mat: MAT2, shadow: !G.isTouch },
  ];
}

/* ---------- стая ---------- */
let flock = null;
const hens = [];          // { rec, x, y, z, yaw, v, st, t, tx, tz, ph, pose…, inside, path }
const near = [];          // коллайдеры мира рядом с выгулом
const _root = new THREE.Matrix4(), _body = new THREE.Matrix4(), _loc = new THREE.Matrix4(), _m = new THREE.Matrix4(), _p = { x: 0, z: 0 };

export function init(ctx, kit) { G = ctx; K = kit; }
export function build(root) {
  buildCoop();
  flock = new Flock(root, henParts(), MAX);
  for (const c of G.colliders) if (Math.hypot(c.x - AREA.x, c.z - AREA.z) < AREA.r + 3 && !HCOL.some(h => Math.abs(h.x - c.x) < 0.01 && Math.abs(h.z - c.z) < 0.01) && c.r < 3) near.push(c);
}
const hourOf = () => (G.S.min / 60) % 24;
const isNight = h => h >= 20.5 || h < 5.9;
const nightNow = () => isNight(G.mode === 'menu' ? 18.75 : hourOf());

// стая по сохранению: кто есть, кто внутри
export function applyState() {
  hens.length = 0;
  const list = G.S.cr.hens;
  // по часам сохранения: applyState зовётся ещё в меню (до mode = 'play'), там nightNow() — вечер меню
  const inside = isNight(hourOf()) || G.S.rain > 0;
  list.forEach((rec, i) => spawn(rec, i, inside));
  for (let i = list.length; i < MAX; i++) flock.hide(i);
  flock.commit(list.length);
  for (let i = 0; i < list.length; i++) paint(i, list[i]);
  refreshNest();
}
export const ROOSTER = { body: '#8a3b1d', head: '#dc8e30', wing: '#7a3519' };
function paint(i, rec) {
  const c = COLORS[rec.c] || COLORS[0], R = rec.r ? ROOSTER : null;
  flock.tint('body', i, R ? R.body : c); flock.tint('head', i, R ? R.head : c);
  flock.tint('wing', i * 2, R ? R.wing : c); flock.tint('wing', i * 2 + 1, R ? R.wing : c);
}
function spawn(rec, i, inside) {
  const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * AREA.r * 0.8;
  const h = { rec, i, x: AREA.x + Math.cos(a) * r, y: 0, z: AREA.z + Math.sin(a) * r, yaw: rand(0, 6.28), v: 0, st: 'idle', t: rand(0.5, 3), tx: 0, tz: 0,
    ph: rand(0, 6), s: 0.86 + ((i * 37) % 10) / 70, pitch: 0, drop: 0, roll: 0, hp: 0, hy: 0, hf: 0, peck: 0, wing: 0, beat: 0, legL: 0, legR: 0,
    inside, path: null, pi: 0, why: '', outAt: 0, cluck: rand(4, 16), peckT: 0, peckOn: false, lookT: 0, hyT: 0, hpT: 0, scr: 0, grain: -1, flapT: 0,
    rooster: !!rec.r, crowT: rand(40, 120) };
  if (h.rooster) { h.s = 1.12; rec.laid = true; }
  flock.hide(i);
  if (inside) { h.x = RAMP[2].x; h.z = RAMP[2].z; h.y = RAMP_Y[2]; h.st = 'in'; h.why = 'night'; h.outAt = rand(0, 40); }
  hens.push(h);
  return h;
}
export function add(rec, i = G.S.cr.hens.length - 1) {   // [fix:coop] i — место в стае (по сети приходят сразу несколько)
  const h = spawn(rec, i, false);
  // новая курица выходит из-за курятника
  const p = cw(0.4, 2.2); h.x = p.x; h.z = p.z;
  flock.commit(hens.length); paint(i, rec);
  return h;
}
export const list = () => hens;
export const outside = () => hens.filter(h => !h.inside);

/* ---------- поведение ---------- */
function pickSpot(h, far = 2.2) {
  for (let k = 0; k < 12; k++) {
    const a = rand(0, 6.28), d = rand(0.6, far), x = h.x + Math.cos(a) * d, z = h.z + Math.sin(a) * d;
    if (Math.hypot(x - AREA.x, z - AREA.z) > AREA.r) continue;
    if (HCOL.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 0.15) || near.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 0.25)) continue;
    h.tx = x; h.tz = z; return true;
  }
  h.tx = AREA.x + rand(-1, 1); h.tz = AREA.z + rand(-1, 1); return true;
}
function setState(h, st, t) { h.st = st; h.t = t; }
function goCoop(h, why) { h.st = 'toCoop'; h.why = why; h.path = RAMP; h.pi = 0; h.t = 30; }
function goOut(h) { h.inside = false; h.st = 'out'; h.path = RAMP; h.pi = 2; h.t = 20; h.x = RAMP[2].x; h.z = RAMP[2].z; h.y = RAMP_Y[2]; h.yaw = Math.atan2(RAMP[0].x - RAMP[2].x, RAMP[0].z - RAMP[2].z); }

// корм: курица ищет ближайшее зерно на земле
function seekGrain(h) {
  const i = K.grains.nearest(h.x, h.z, 6, false);
  if (i < 0) return false;
  h.grain = i; const p = K.grains.pos(i); h.tx = p.x; h.tz = p.z; setState(h, 'eat', 12); return true;
}
export function onScatter() { let n = 0; for (const h of hens) if (!h.inside && h.st !== 'toCoop' && h.st !== 'out') { h.st = 'idle'; h.t = rand(0.1, 0.9); h.rush = true; if (!n++) K.say('hen', h.x, h.z, 0.9); } }   // первая сбегается с радостным «ко-ко»

let alarmT = 0, songQ = [];
export function update(dt, gdt, P, vis, hear = vis) {
  const play = G.mode === 'play', night = nightNow() || (play && G.S.rain > 0);   // в дождь куры тоже прячутся в курятник
  alarmT -= dt;
  const pv = P ? (P.vel || 0) : 0;
  for (const h of hens) {
    h.t -= dt;
    // вечером — на насест; утром — наружу по одной
    if (h.inside) {
      if (h.why === 'lay') { if (h.t <= 0) { layEgg(h); if (night) { h.why = 'night'; } else goOut(h); } }
      else if (!night) { h.outAt -= dt; if (h.outAt <= 0) goOut(h); }
      continue;
    }
    if (night && h.st !== 'toCoop' && h.st !== 'out') goCoop(h, 'night');
    // яйцо: покормленная курица днём идёт в гнездо
    if ((play || keepRunning(G.mode)) && !isGuest() && !night && !h.rec.laid && G.S.min >= h.rec.layAt && h.st !== 'toCoop' && h.st !== 'out' && h.st !== 'flee') {   // [fix:coop] несётся только у хозяина (у гостя — то же гнездо по S.cr.nest)
      if (G.S.cr.henFed || (!h.rec.rolled && Math.random() < 0.4)) goCoop(h, 'lay');
      else { h.rec.rolled = true; h.rec.layAt = 1e9; }
    }
    // бегущий или идущий вплотную герой пугает
    if (P && h.st !== 'toCoop' && h.st !== 'out' && h.st !== 'flee') {
      const dx = h.x - P.g.position.x, dz = h.z - P.g.position.z, d = Math.hypot(dx, dz);
      const r = (pv > 3 ? 2.4 : pv > 0.6 ? (h.st === 'eat' ? 0.85 : 1.35) : 0.55) * (h.rooster ? 0.65 : 1);
      if (d < r) {
        const a = Math.atan2(dx, dz) + rand(-0.6, 0.6), L = rand(2, 3.2);
        h.tx = h.x + Math.sin(a) * L; h.tz = h.z + Math.cos(a) * L;
        const back = Math.hypot(h.tx - AREA.x, h.tz - AREA.z); if (back > AREA.r + 1) { h.tx = AREA.x + (h.tx - AREA.x) / back * (AREA.r + 0.5); h.tz = AREA.z + (h.tz - AREA.z) / back * (AREA.r + 0.5); }
        setState(h, 'flee', 1.8); h.flapT = 0.9;
        if (alarmT <= 0 && hear) { alarmT = 3.5; K.say('hen_alarm', h.x, h.z, 0.9); K.say('flutter', h.x, h.z, 0.7); }
        else if (hear && Math.random() < 0.3) K.say('flutter', h.x, h.z, 0.4);
      }
    }
    think(h, dt);
    move(h, dt, P);
    // голос
    if (play && hear && (h.cluck -= dt) <= 0) { h.cluck = rand(7, 20); if (h.st !== 'flee' && !h.rooster) K.say('hen', h.x, h.z, rand(0.5, 0.85)); }
    if (h.rooster && play && !night && (h.crowT -= dt) <= 0 && h.st !== 'flee' && h.st !== 'toCoop') crow(h, hear);
  }
  // поют по очереди (чтобы не хором)
  if (songQ.length && hear) { const s = songQ[0]; s.t -= dt; if (s.t <= 0) { songQ.shift(); K.say('hen_song', s.x, s.z, 0.95); } }
  else if (songQ.length && !hear) songQ.length = 0;
  if (vis) pose(dt);
}
// «кукареку»: петух встаёт повыше, вытягивает шею и хлопает крыльями
function crow(h, hear) {
  h.crowT = rand(110, 220);
  setState(h, 'crow', 1.7); h.v = 0;
  if (hear) K.say('rooster', h.x, h.z, 0.9);
}
function layEgg(h) {
  if (h.rec.laid) return;   // [fix:coop] уже снеслась (запись общая)
  const S = G.S; h.rec.laid = true;
  if (S.cr.nest < 12) S.cr.nest++;
  refreshNest();
  const p = NEST; songQ.push({ t: 0.4, x: p.x, z: p.z });
  if (G.mode === 'play' && G.P && Math.hypot(G.P.g.position.x - p.x, G.P.g.position.z - p.z) < 14) G.popAt(p.x, 1.4, p.z, 'Снесла яйцо!');
}

function think(h, dt) {
  switch (h.st) {
    case 'idle': if (h.t <= 0) {
      if (h.rush && seekGrain(h)) { h.rush = false; break; }
      h.rush = false;
      if (K.grains.count > 0 && Math.random() < 0.6 && seekGrain(h)) break;
      const r = Math.random();
      if (r < 0.42) { pickSpot(h); setState(h, 'walk', 9); }
      else if (r < 0.64) setState(h, 'peck', rand(1.4, 3.5));
      else if (r < 0.76) { setState(h, 'scratch', 1.3); h.scr = 0; }
      else if (r < 0.88) setState(h, 'look', rand(1.2, 2.6));
      else if (r < 0.95) setState(h, 'preen', rand(1.6, 2.8));
      else { setState(h, 'flap', 0.8); h.flapT = 0.8; if (Math.random() < 0.5) K.say('flutter', h.x, h.z, 0.35); }
    } break;
    case 'walk': if (Math.hypot(h.tx - h.x, h.tz - h.z) < 0.12 || h.t <= 0) setState(h, Math.random() < 0.6 ? 'peck' : 'idle', rand(0.6, 2.2)); break;
    case 'peck': case 'look': case 'preen': case 'flap': case 'crow': if (h.t <= 0) setState(h, 'idle', rand(0.2, 1.4)); break;
    case 'scratch': if (h.t <= 0) setState(h, 'peck', rand(1, 2)); break;
    case 'flee': if (h.t <= 0 || Math.hypot(h.tx - h.x, h.tz - h.z) < 0.2) setState(h, 'look', rand(1, 2)); break;
    case 'eat': {
      if (!K.grains.alive(h.grain)) { if (!seekGrain(h)) setState(h, 'look', rand(0.8, 1.6)); break; }
      const p = K.grains.pos(h.grain), d = Math.hypot(p.x - h.x, p.z - h.z);
      h.tx = p.x; h.tz = p.z;
      if (d < 0.2) { h.peckT -= dt; if (h.peckT <= 0) { h.peckT = rand(0.35, 0.7); K.grains.eat(h.grain); h.peckHit = 0.12; } }
      if (h.t <= 0) setState(h, 'idle', 0.5);
    } break;
    case 'toCoop': case 'out': {
      const tgt = h.path[h.pi]; h.tx = tgt.x; h.tz = tgt.z;
      if (Math.hypot(tgt.x - h.x, tgt.z - h.z) < 0.1) {
        if (h.st === 'toCoop') { if (h.pi < 2) h.pi++; else { h.inside = true; h.t = h.why === 'lay' ? rand(14, 24) : 0; h.outAt = rand(2, 45); flock.hide(h.i); } }
        else { if (h.pi > 0) h.pi--; else if (h.rooster && h.why === 'night' && hourOf() < 9) { h.why = ''; crow(h, Math.hypot(G.P ? G.P.g.position.x - h.x : 99, G.P ? G.P.g.position.z - h.z : 99) < 30); } else setState(h, 'idle', rand(0.3, 1)); }
      }
      if (h.t <= 0 && h.st === 'out') setState(h, 'idle', 1);
    } break;
  }
}

function move(h, dt, P) {
  const going = h.st === 'walk' || h.st === 'flee' || h.st === 'toCoop' || h.st === 'out' || (h.st === 'eat');
  let want = 0;
  if (going) {
    const dx = h.tx - h.x, dz = h.tz - h.z, d = Math.hypot(dx, dz);
    const ramp = h.st === 'toCoop' || h.st === 'out';
    const sp = h.st === 'flee' ? 1.9 : h.st === 'eat' ? (d > 0.6 ? 1.0 : 0.25) : ramp ? 0.45 : 0.3;
    if (d > (h.st === 'eat' ? 0.16 : 0.06)) {
      const ty = Math.atan2(dx, dz), da = angDiff(ty, h.yaw);
      h.yaw += clamp(da, -dt * (h.st === 'flee' ? 9 : 5), dt * (h.st === 'flee' ? 9 : 5));
      want = sp * Math.max(0, Math.cos(da)) * Math.min(1, d / 0.25 + 0.3);
    }
  }
  h.v += (want - h.v) * damp(h.st === 'flee' ? 10 : 6, dt);
  h.x += Math.sin(h.yaw) * h.v * dt; h.z += Math.cos(h.yaw) * h.v * dt;
  // высота: на лесенке поднимаемся к дверце
  if (h.st === 'toCoop' || h.st === 'out') {
    const a = RAMP[0], b = RAMP[1], vx = b.x - a.x, vz = b.z - a.z, l2 = vx * vx + vz * vz;
    const t = clamp(((h.x - a.x) * vx + (h.z - a.z) * vz) / l2, 0, 1), onRamp = Math.hypot(h.x - (a.x + vx * t), h.z - (a.z + vz * t)) < 0.3;
    h.y = h.pi === 2 || (h.st === 'out' && h.pi === 1 && t > 0.98) ? RAMP_Y[1] : onRamp ? t * RAMP_Y[1] : 0;
  } else {
    h.y = 0;
    // не налезаем на курятник, вещи и друг на друга
    for (const c of HCOL) push(h, c.x, c.z, c.r);
    for (const c of near) push(h, c.x, c.z, c.r + 0.12);
    for (const o of hens) if (o !== h && !o.inside) push(h, o.x, o.z, 0.26);
    if (P) push(h, P.g.position.x, P.g.position.z, 0.42);   // сквозь героя не ходим
  }
  h.ph += h.v * dt * 26;
}
function push(h, x, z, r) { const dx = h.x - x, dz = h.z - z, d = Math.hypot(dx, dz); if (d < r && d > 1e-4) { h.x = x + dx / d * r; h.z = z + dz / d * r; } }

/* ---------- позы и матрицы ---------- */
function pose(dt) {
  let any = false;
  for (const h of hens) {
    if (h.inside) continue;
    any = true;
    const k = damp(14, dt), st = h.st, moving = h.v > 0.05, run = h.v > 0.9;
    const crowing = st === 'crow', cu = crowing ? 1 - h.t / 1.7 : 0;
    // клевание: голова вниз-вверх рывками
    let peckW = 0;
    if (st === 'peck' || (st === 'eat' && h.v < 0.3)) {
      h.peckT -= dt; if (h.peckT <= 0) { h.peckOn = !h.peckOn; h.peckT = h.peckOn ? rand(0.09, 0.14) : rand(0.12, 0.5); }
      peckW = h.peckOn ? 1 : 0.35;
    }
    if (h.peckHit > 0) { h.peckHit -= dt; peckW = 1; }
    h.peck += (peckW - h.peck) * damp(h.peckOn || h.peckHit > 0 ? 30 : 16, dt);
    // оглядывание: голова поворачивается рывками
    h.lookT -= dt;
    if (h.lookT <= 0) { h.lookT = st === 'look' ? rand(0.3, 0.8) : rand(0.8, 2.5); h.hyT = st === 'look' ? rand(-0.9, 0.9) : st === 'preen' ? (Math.random() < 0.5 ? -2.2 : 2.2) : rand(-0.35, 0.35); h.hpT = st === 'look' ? rand(-0.35, 0.2) : 0; }
    const hyT = moving || peckW || crowing ? 0 : h.hyT, hpT = crowing ? (cu < 0.25 ? 0.3 : -0.75) : st === 'preen' ? 0.55 + Math.sin(performance.now() / 90) * 0.1 : (moving ? 0.05 : h.hpT);
    h.hy += (hyT - h.hy) * damp(st === 'look' ? 28 : 10, dt);
    h.hp += (hpT - h.hp) * damp(18, dt);
    // кивок в такт шагу: голова «стоит» в воздухе, потом рывком вперёд
    const sp = clamp(h.v / 0.3, 0, 1), f = ((h.ph / Math.PI) % 1 + 1) % 1;
    const hfT = moving && !run ? (f < 0.75 ? 0.5 - f / 0.75 : -0.5 + (f - 0.75) / 0.25) * 0.05 * sp : 0;
    h.hf += (hfT - h.hf) * damp(40, dt);
    // корпус
    const pitchT = h.peck * 0.55 + (run ? 0.3 : 0) + (st === 'flap' ? -0.35 : 0) + (st === 'scratch' ? 0.15 : 0) + (crowing ? (cu < 0.25 ? 0.25 : -0.4) : 0);
    h.pitch += (pitchT - h.pitch) * k; h.drop += (h.peck * 0.045 - h.drop) * k;
    h.roll = moving ? Math.sin(h.ph) * 0.06 * Math.min(1, h.v * 3) : h.roll * (1 - k);
    // крылья: на бегу и при потягивании — машут
    if (h.flapT > 0) h.flapT -= dt;
    const wT = st === 'flee' || run ? 0.55 : st === 'flap' || (crowing && cu < 0.3) ? 1 : st === 'preen' ? 0.15 : 0;
    h.wing += (wT - h.wing) * damp(10, dt);
    h.beat += dt * (st === 'flap' ? 26 : 22);
    const flap = h.wing * (0.25 + (h.wing > 0.3 ? 0.6 * (0.5 + 0.5 * Math.sin(h.beat)) : 0));
    // лапы: шаг или «рытьё»
    let lL = 0, lR = 0;
    if (moving) { const a = Math.min(0.8, 0.35 + h.v * 0.5); lL = Math.sin(h.ph) * a; lR = -lL; }
    if (st === 'scratch') { const u = (1.3 - h.t) / 1.3, s = Math.sin(u * Math.PI * 4); lR = s < 0 ? s * 0.9 : s * 0.2; if (u > 0.5 && !h.scr) { h.scr = 1; h.x -= Math.sin(h.yaw) * 0.06; h.z -= Math.cos(h.yaw) * 0.06; K.dust(h.x + Math.sin(h.yaw) * -0.15, h.z + Math.cos(h.yaw) * -0.15); } }
    h.legL += (lL - h.legL) * damp(25, dt); h.legR += (lR - h.legR) * damp(25, dt);
    const bob = moving ? Math.abs(Math.sin(h.ph)) * 0.012 : 0;
    // матрицы
    const s = h.s;
    trs(_root, h.x, h.y, h.z, 0, h.yaw, 0, s);
    trs(_loc, 0, 0.28 - h.drop + bob, 0, h.pitch, 0, h.roll); _body.multiplyMatrices(_root, _loc);
    flock.set('body', h.i, _body);
    trs(_loc, 0, 0.06 - h.peck * 0.07, 0.12 + h.peck * 0.05 + h.hf, h.hp + h.peck * 1.45, h.hy, 0); _m.multiplyMatrices(_body, _loc);
    flock.set('head', h.i, _m); flock.set('face', h.i, _m);
    trs(_loc, 0.135, 0.05, 0.06, 0, 0, flap); _m.multiplyMatrices(_body, _loc); flock.set('wing', h.i * 2, _m);
    trs(_loc, -0.135, 0.05, 0.06, 0, 0, -flap); _loc.scale(_flip); _m.multiplyMatrices(_body, _loc); flock.set('wing', h.i * 2 + 1, _m);
    if (h.rooster) { flock.set('tail2', h.i, _body); trs(_loc, 0, 0.06 - h.peck * 0.07, 0.12 + h.peck * 0.05 + h.hf, h.hp + h.peck * 1.45, h.hy, 0); _m.multiplyMatrices(_body, _loc); flock.set('comb2', h.i, _m); }
    trs(_loc, 0.055, 0.185, 0, h.legL, 0, 0); _m.multiplyMatrices(_root, _loc); flock.set('leg', h.i * 2, _m);
    trs(_loc, -0.055, 0.185, 0, h.legR, 0, 0); _m.multiplyMatrices(_root, _loc); flock.set('leg', h.i * 2 + 1, _m);
  }
  flock.commit(hens.length);
  void any;
}
const _flip = new THREE.Vector3(-1, 1, 1);

/* ---------- новый день ---------- */
export function newDay(view) {   // [fix:coop] view — у гостя утро: только вид (часы кладки решил хозяин)
  const early = G.S.cr.hens.some(r => r.r);   // с петухом куры встают и несутся раньше
  if (!view) for (const r of G.S.cr.hens) { r.laid = !!r.r; r.rolled = false; r.layAt = Math.round(rand(early ? 7 * 60 : 7.5 * 60, early ? 10.5 * 60 : 12 * 60)); }
  // после сна все внутри — выйдут по одной
  for (const h of hens) { if (!h.inside) { h.inside = true; flock.hide(h.i); } h.why = 'night'; h.outAt = rand(1, 30); h.st = 'in'; }
  refreshNest();
}
// покормили — кто ещё не снёсся, скоро пойдёт в гнездо
export function fed() {
  const now = G.S.min;
  for (const r of G.S.cr.hens) if (!r.laid && r.layAt > now + 60) r.layAt = now + Math.round(rand(15, 60));
  refreshNest();
}
export const flockObj = () => flock;
