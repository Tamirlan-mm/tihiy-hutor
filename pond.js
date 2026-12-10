/* =================================================================
   Пруд и рыбалка: вода с волнами и бликами, камыш, кувшинки, мостки,
   поплавок, поклёвка, подсечка и спокойное вываживание.
   ================================================================= */
import * as THREE from 'three';
import { mergeGeometries } from './lib/addons/utils/BufferGeometryUtils.js';

let G = null;
const $ = id => document.getElementById(id);

/* ---------- место ---------- */
export const POND = { x: 12, z: 10 };
export const pondR = a => 3.95 + 0.25 * Math.sin(3 * a + 1) + 0.15 * Math.sin(5 * a + 2.3);
const WATER_Y = 0.1, DECK_Y = 0.22;
const DOCK_A = Math.PI;                                          // мостки с западной стороны, к хутору
const DD = { x: Math.cos(DOCK_A), z: Math.sin(DOCK_A) };          // направление от центра к берегу
const PERP = { x: -DD.z, z: DD.x };
const R_DOCK = pondR(DOCK_A), DOCK_W = 1.15, DOCK_LEN = 3.3;
const ROOT = { x: POND.x + DD.x * (R_DOCK + 0.95), z: POND.z + DD.z * (R_DOCK + 0.95) };   // на берегу
const TIP = { x: ROOT.x - DD.x * DOCK_LEN, z: ROOT.z - DD.z * DOCK_LEN };                 // над водой
const SPOT = { x: TIP.x + DD.x * 0.5, z: TIP.z + DD.z * 0.5 };                            // где стоим с удочкой
const FACE = Math.atan2(-DD.x, -DD.z);                                                     // лицом к пруду
const BUCKET = new THREE.Vector3(SPOT.x + PERP.x * 0.42 + DD.x * 0.6, DECK_Y, SPOT.z + PERP.z * 0.42 + DD.z * 0.6);   // ведёрко для улова
const waveH = (x, z, t) => 0.012 * (Math.sin(x * 1.4 + t * 1.2) + Math.sin(z * 1.7 - t * 0.9) + 0.5 * Math.sin((x + z) * 2.6 + t * 1.9));

/* ---------- рыба ---------- */
// w — вес по времени суток (день / сумерки / ночь); rain — множитель в дождь; rar — редкость (0..3)
export const FISH = [
  { id: 'roach',   name: 'Плотва',         sell: 10,  rar: 0, w: [10, 7, 2],     str: 0.20, len: 0.24, h: 0.30, back: '#5b6b72', body: '#b9c4cc', belly: '#eef0f0', fin: '#d0503a', hint: 'клюёт днём' },
  { id: 'crucian', name: 'Карась',         sell: 12,  rar: 0, w: [8, 8, 5],      str: 0.25, len: 0.24, h: 0.44, back: '#6b5a2a', body: '#c8a24a', belly: '#efe0a8', fin: '#a8782a', hint: 'клюёт в любое время' },
  { id: 'perch',   name: 'Окунь',          sell: 18,  rar: 1, w: [6, 3, 0.4],    str: 0.35, len: 0.27, h: 0.34, back: '#3f5a2a', body: '#9aae4a', belly: '#e8e2b0', fin: '#e0682a', hint: 'днём', stripes: true },
  { id: 'tench',   name: 'Линь',           sell: 24,  rar: 1, w: [1.2, 3, 2],    rain: 3, str: 0.40, len: 0.31, h: 0.34, back: '#2f3a18', body: '#6b7a2a', belly: '#c9c07a', fin: '#4a5222', hint: 'любит дождь' },
  { id: 'bream',   name: 'Лещ',            sell: 30,  rar: 1, w: [1.2, 4, 3],    str: 0.45, len: 0.36, h: 0.52, back: '#4a4232', body: '#a8946a', belly: '#e2d6b2', fin: '#5a5048', hint: 'вечером и ночью' },
  { id: 'pike',    name: 'Щука',           sell: 55,  rar: 2, w: [1.1, 0.9, 0.2], rain: 2, str: 0.70, len: 0.62, h: 0.2, back: '#34481f', body: '#6e8a48', belly: '#dfe2bf', fin: '#b0642a', hint: 'днём, особенно в дождь', spots: true },
  { id: 'catfish', name: 'Сом',            sell: 70,  rar: 2, w: [0, 0.35, 1.6], str: 0.80, len: 0.7,  h: 0.24, back: '#2a2924', body: '#4c4a40', belly: '#a9a48e', fin: '#3a382f', hint: 'только ночью', whiskers: true },
  { id: 'golden',  name: 'Золотой карась', sell: 150, rar: 3, w: [0.15, 0.25, 0.15], str: 0.5, len: 0.26, h: 0.44, back: '#d98a10', body: '#ffc02a', belly: '#fff0a0', fin: '#ff8a1a', hint: 'очень редкая удача', gold: true },
];
export const FISH_PRODUCTS = Object.fromEntries(FISH.map(f => ['fish_' + f.id, { name: f.name, sell: f.sell }]));
export const RODS = [null,
  { name: 'Простая удочка',    wait: 1,    win: 1.1, ten: 1,    reel: 1,    rare: 0 },
  { name: 'Бамбуковая удочка', wait: 0.75, win: 1.4, ten: 0.82, reel: 1.1,  rare: 0.4, price: 150, desc: 'клюёт чаще, подсекать легче' },
  { name: 'Удочка мастера',    wait: 0.6,  win: 1.7, ten: 0.66, reel: 1.25, rare: 0.9, price: 420, desc: 'редкая рыба чаще, тянуть легче' },
];
const rodP = () => RODS[Math.min(3, Math.max(1, G.S.rod || 1))];
function tod() { const h = (G.S.min / 60) % 24; return h >= 7 && h < 18 ? 0 : (h >= 5 && h < 7) || (h >= 18 && h < 21.5) ? 1 : 2; }
export function pickFish() {
  const t = tod(), rain = G.S.rain > 0, r = rodP();
  const ws = FISH.map(f => f.w[t] * (rain && f.rain ? f.rain : 1) * (1 + r.rare * f.rar));
  let x = Math.random() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < FISH.length; i++) { x -= ws[i]; if (x <= 0) return FISH[i]; }
  return FISH[0];
}

/* ---------- ввод: удержание кнопки для вываживания ---------- */
let hold = false, repeatKey = false;
const ACT_KEYS = new Set(['KeyE', 'Space', 'Enter']);
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
addEventListener('keydown', e => { if (!ACT_KEYS.has(e.code)) return; repeatKey = e.repeat; if (!e.repeat && !document.querySelector('.modal.show')) hold = true; });
addEventListener('keyup', e => { if (ACT_KEYS.has(e.code)) { hold = false; repeatKey = false; } });
addEventListener('blur', () => { hold = false; });
addEventListener('pointerup', () => { hold = false; });
addEventListener('pointercancel', () => { hold = false; });

export function init(ctx) {
  G = ctx;
  $('act').addEventListener('pointerdown', () => { hold = true; repeatKey = false; });
}

/* ---------- состояние рыбалки (не сохраняется) ---------- */
let st = 'off', stT = 0, biteAt = 0, nib = [], tension = 0, prog = 0, over = 0, fish = null, pullT = 0, pulling = false;
let rodPitch = 0.6, camAssist = 0, prevPos = null, dip = 0, reelTick = 0;
const castTo = new THREE.Vector3(), relFrom = new THREE.Vector3(), bob = new THREE.Vector3(), tip = new THREE.Vector3(), grip = new THREE.Vector3();
export const holdsPlayer = () => st === 'cast' || st === 'wait' || st === 'bite' || st === 'reel' || st === 'catch';

/* ---------- постройка ---------- */
let water, rod, rodMesh, reelMesh, line, bobber, pads = [], ripples = [], splashP, jumper, flies = [], handBone = null, handOwner = null;
let lamp = null, antMat = null;   // ночной фонарик на мостках и светящийся поплавок
export function build() {
  const { scene } = G;
  buildWater(); buildShore(); buildReeds(); buildPads(); buildDock();
  // поплавок
  bobber = new THREE.Group(); bobber.userData.dyn = true;
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#e8412c', roughness: 0.4 }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f4f1e8', roughness: 0.4 }));
  antMat = new THREE.MeshStandardMaterial({ color: '#e8412c', emissive: new THREE.Color('#9dff6a'), emissiveIntensity: 0, roughness: 0.4 });
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 5), antMat); ant.position.y = 0.075;
  bobber.add(top, bot, ant); bobber.visible = false; scene.add(bobber);
  // леска
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(17 * 3), 3));
  line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xf2f0e6, transparent: true, opacity: 0.75 })); line.frustumCulled = false; line.visible = false; scene.add(line);
  // удочка
  rod = new THREE.Group(); rod.visible = false; rod.userData.dyn = true; scene.add(rod); rodChanged();   // dyn: тень каждый кадр (shadowcache.js)
  // круги на воде
  const rg = new THREE.RingGeometry(0.86, 1, 28); rg.rotateX(-Math.PI / 2);
  for (let i = 0; i < 26; i++) { const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })); m.visible = false; m.renderOrder = 3; scene.add(m); ripples.push({ m, t: 1, life: 1, s: 1 }); }
  // брызги
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(30 * 3), 3));
  splashP = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xdff2ff, size: 0.06, transparent: true, opacity: 0.9, depthWrite: false }));
  splashP.userData = { t: 9, v: Array.from({ length: 30 }, () => [0, 0, 0]) }; splashP.visible = false; splashP.frustumCulled = false; scene.add(splashP);
  // рыбка, что иногда выпрыгивает, и стрекозы
  jumper = { m: fishMesh(FISH[1], '#5d5a3c'), t: 0, next: G.rand(6, 15), a: new THREE.Vector3(), b: new THREE.Vector3() };
  jumper.m.visible = false; scene.add(jumper.m);
  for (let i = 0; i < 2; i++) flies.push(dragonfly(i));
  // журнал рыбака у мостков
  buildSign();
  // тропинка от развилки к мосткам
  G.pathStrip([[3, 3], [5.4, 7.4], [ROOT.x - 0.5, ROOT.z - 0.2]], 0.55);
}

function buildWater() {
  const SEG = 72, RINGS = 8, pos = [], edge = [], idx = [];
  pos.push(0, 0, 0); edge.push(0);
  for (let r = 1; r <= RINGS; r++) {
    const f = r / RINGS;
    for (let s = 0; s < SEG; s++) { const a = s / SEG * Math.PI * 2, R = pondR(a) * f; pos.push(Math.cos(a) * R, 0, Math.sin(a) * R); edge.push(f); }
  }
  for (let s = 0; s < SEG; s++) idx.push(0, 1 + (s + 1) % SEG, 1 + s);
  for (let r = 1; r < RINGS; r++) for (let s = 0; s < SEG; s++) {
    const a = 1 + (r - 1) * SEG + s, b = 1 + (r - 1) * SEG + (s + 1) % SEG, c = 1 + r * SEG + s, d = 1 + r * SEG + (s + 1) % SEG;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1)); g.setIndex(idx);
  g.computeVertexNormals(); g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uDeep: { value: new THREE.Color('#163f45') }, uShallow: { value: new THREE.Color('#4a7a5c') }, uMud: { value: new THREE.Color('#5b4632') } }]),
    fog: true, transparent: true,
    vertexShader: `uniform float uTime; attribute float edge; varying vec3 vW; varying float vEdge;
      #include <fog_pars_vertex>
      float waveH(vec2 p, float t){ return 0.012 * (sin(p.x*1.4 + t*1.2) + sin(p.y*1.7 - t*0.9) + 0.5*sin((p.x+p.y)*2.6 + t*1.9)); }
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        wp.y += waveH(wp.xz, uTime) * (1.0 - smoothstep(0.85, 1.0, edge));
        vW = wp.xyz; vEdge = edge;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uTime; uniform vec3 uDeep, uShallow, uMud, uTop, uHor, uSunDir, uSunCol; varying vec3 vW; varying float vEdge;
      #include <fog_pars_fragment>
      void main(){
        vec2 p = vW.xz; float t = uTime;
        float c0 = cos((p.x+p.y)*2.6 + t*1.9);
        float dx = 0.012*(1.4*cos(p.x*1.4 + t*1.2) + 1.3*c0);
        float dz = 0.012*(1.7*cos(p.y*1.7 - t*0.9) + 1.3*c0);
        float a1 = dot(p, vec2(5.3, 3.1)) + t*2.3, a2 = dot(p, vec2(-3.7, 6.4)) + t*2.9, a3 = dot(p, vec2(9.1, -7.3)) + t*3.7;
        dx += 0.004*(5.3*cos(a1) - 3.7*cos(a2)) + 0.0016*9.1*cos(a3);
        dz += 0.004*(3.1*cos(a1) + 6.4*cos(a2)) - 0.0016*7.3*cos(a3);
        vec3 n = normalize(vec3(-dx*2.2, 1.0, -dz*2.2));
        vec3 V = normalize(cameraPosition - vW);
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        vec3 R = reflect(-V, n);
        vec3 sky = mix(uHor, uTop, smoothstep(0.0, 0.5, R.y));
        float light = clamp(0.13 + dot(uSunCol, vec3(0.3, 0.55, 0.15)) * 0.95, 0.13, 1.0);   // как освещено всё вокруг: день, сумерки, ночь, дождь
        float deep = smoothstep(0.15, 0.85, 1.0 - vEdge);
        vec3 body = mix(uShallow, uDeep, deep) * light;
        vec3 col = mix(body, sky * (0.25 + 0.4 * light), clamp(fres, 0.0, 0.7));
        float spec = pow(max(dot(R, normalize(uSunDir)), 0.0), 500.0);
        col += uSunCol * spec * 1.4;
        float rim = smoothstep(0.84, 1.0, vEdge);
        col = mix(col, uMud * light, rim * 0.55);
        gl_FragColor = vec4(col, 1.0 - rim * 0.7);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  // небо и время — общие с остальной сценой (по ссылке)
  Object.assign(mat.uniforms, { uTime: G.windU, uTop: G.skyU.top, uHor: G.skyU.hor, uSunDir: G.skyU.sunDir, uSunCol: G.skyU.sunCol });
  water = new THREE.Mesh(g, mat); water.position.set(POND.x, WATER_Y, POND.z); water.renderOrder = 1; G.scene.add(water);
}

function buildShore() {
  const SEG = 72, pos = [], col = [], idx = [], rads = [-0.3, 0.2, 0.55, 0.95], cs = [[0.36, 0.27, 0.19, 1], [0.42, 0.33, 0.22, 1], [0.48, 0.42, 0.28, 0.7], [0.48, 0.45, 0.3, 0]];
  for (let k = 0; k < rads.length; k++) for (let s = 0; s < SEG; s++) {
    const a = s / SEG * Math.PI * 2, R = pondR(a) + rads[k] * (1 + 0.25 * Math.sin(a * 7 + k));
    pos.push(POND.x + Math.cos(a) * R, 0.07, POND.z + Math.sin(a) * R); col.push(...cs[k]);
  }
  for (let k = 0; k < rads.length - 1; k++) for (let s = 0; s < SEG; s++) { const a = k * SEG + s, b = k * SEG + (s + 1) % SEG, c = a + SEG, d = b + SEG; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true; G.scene.add(m);
  // камни и галька по берегу
  for (let i = 0; i < 22; i++) {
    const a = i / 22 * Math.PI * 2 + G.rand(-0.1, 0.1); if (Math.abs(Math.atan2(Math.sin(a - DOCK_A), Math.cos(a - DOCK_A))) < 0.45) continue;
    const R = pondR(a) + G.rand(0.05, 0.6), x = POND.x + Math.cos(a) * R, z = POND.z + Math.sin(a) * R;
    G.make(Math.random() < 0.5 ? 'Pebble_Round_1' : 'Pebble_Round_2', { s: G.rand(0.5, 0.9), x, z, y: 0.02, r: Math.random() * 6 });
  }
  for (const a of [0.5, 2.3, 4.1, 5.3]) {
    const R = pondR(a) + 0.45, x = POND.x + Math.cos(a) * R, z = POND.z + Math.sin(a) * R;
    G.make('Rock_Medium_' + (1 + (a * 10 | 0) % 3), { h: G.rand(0.35, 0.6), x, z, r: a * 3 }); G.colliders.push({ x, z, r: 0.45 });
  }
}

/* камыш и рогоз — инстансами, качаются на ветру */
function buildReeds() {
  const blade = new THREE.PlaneGeometry(0.06, 1, 1, 5); blade.translate(0, 0.5, 0);
  { const p = blade.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 - y * 0.92) + y * y * 0.16); } }
  const green = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), cc = new THREE.Color(c); for (let i = 0; i < n; i++) { const y = g.attributes.position.getY(i); a.set([cc.r * (0.65 + y * 0.4), cc.g * (0.65 + y * 0.4), cc.b * (0.65 + y * 0.4)], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  green(blade, '#6f9a3c');
  const stem = green(new THREE.CylinderGeometry(0.01, 0.014, 1.1, 5).translate(0, 0.55, 0), '#5f8a35');
  const head = new THREE.CylinderGeometry(0.034, 0.034, 0.2, 7).translate(0, 0.92, 0);
  { const n = head.attributes.position.count, c = new THREE.Color('#6b4426'), a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); head.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
  const tipG = green(new THREE.CylinderGeometry(0.003, 0.006, 0.12, 4).translate(0, 1.08, 0), '#7a8a4a');
  for (const g of [stem, head, tipG]) { g.deleteAttribute('uv'); g.deleteAttribute('normal'); }
  blade.deleteAttribute('uv'); blade.deleteAttribute('normal');
  const cat = mergeGeometries([stem.toNonIndexed(), head.toNonIndexed(), tipG.toNonIndexed()]); cat.computeVertexNormals();
  const bladeNI = blade.toNonIndexed(); bladeNI.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }); G.addWind(mat, 0.07, true);
  const bl = [], ct = [], tmp = new THREE.Object3D();
  const clumps = [0.25, 0.9, 1.6, 2.2, 2.75, 3.9, 4.6, 5.35, 5.9];
  for (const a0 of clumps) {
    if (Math.abs(Math.atan2(Math.sin(a0 - DOCK_A), Math.cos(a0 - DOCK_A))) < 0.6) continue;
    const R = pondR(a0) - 0.15, cx = POND.x + Math.cos(a0) * R, cz = POND.z + Math.sin(a0) * R;
    const nB = 12 + (Math.random() * 8 | 0), nC = 3 + (Math.random() * 4 | 0);
    for (let i = 0; i < nB + nC; i++) {
      const rr = Math.sqrt(Math.random()) * 0.65, aa = Math.random() * 6.28;
      tmp.position.set(cx + Math.cos(aa) * rr, WATER_Y - 0.12, cz + Math.sin(aa) * rr);
      tmp.rotation.set(G.rand(-0.12, 0.12), Math.random() * 6.28, G.rand(-0.12, 0.12));
      const h = i < nB ? G.rand(0.7, 1.35) : G.rand(1.0, 1.45); tmp.scale.set(1, h, 1); tmp.updateMatrix();
      (i < nB ? bl : ct).push(tmp.matrix.clone());
    }
  }
  for (const [geo, arr] of [[bladeNI, bl], [cat, ct]]) {
    const im = new THREE.InstancedMesh(geo, mat, arr.length); arr.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true; im.receiveShadow = true; G.scene.add(im);
  }
}

function buildPads() {
  const g = new THREE.CircleGeometry(0.26, 18, 0.35, Math.PI * 2 - 0.7); g.rotateX(-Math.PI / 2);
  const mats = [new THREE.MeshStandardMaterial({ color: '#4c8a3a', roughness: 0.6, side: THREE.DoubleSide }), new THREE.MeshStandardMaterial({ color: '#5f9c46', roughness: 0.6, side: THREE.DoubleSide })];
  const petal = new THREE.SphereGeometry(0.045, 8, 5); petal.scale(1, 0.45, 2.1); petal.translate(0, 0.03, 0.07);
  const pm = new THREE.MeshStandardMaterial({ color: '#fbeef2', roughness: 0.6 }), pc = new THREE.MeshStandardMaterial({ color: '#f3c94a', roughness: 0.6 });
  const spots = [[0.6, 0.62], [0.95, 0.7], [1.3, 0.55], [2.6, 0.72], [3.0, 0.6], [4.4, 0.7], [4.9, 0.5], [5.6, 0.66], [0.2, 0.45]];
  spots.forEach(([a, f], i) => {
    const R = pondR(a) * f, x = POND.x + Math.cos(a) * R, z = POND.z + Math.sin(a) * R;
    const m = new THREE.Group(); m.add(new THREE.Mesh(g, mats[i % 2])); m.position.set(x, WATER_Y + 0.01, z); m.rotation.y = Math.random() * 6.28; m.scale.setScalar(G.rand(0.8, 1.25));
    if (i % 3 === 0) { const fl = new THREE.Group(); for (let k = 0; k < 7; k++) { const p = new THREE.Mesh(petal, pm); p.rotation.set(-0.5, k / 7 * Math.PI * 2, 0); fl.add(p); } const c = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), pc); c.position.y = 0.04; fl.add(c); fl.position.set(0.05, 0, 0.04); m.add(fl); }
    m.traverse(o => { if (o.isMesh) o.receiveShadow = true; }); m.userData.noSnow = true;   // зимой без снега (seasons.js)
    G.scene.add(m); pads.push({ m, x, z, p: Math.random() * 6 });
  });
}

function buildDock() {
  const wood = ['#8a6239', '#7d5732', '#94683d', '#86603a'].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 1 }));
  const dark = new THREE.MeshStandardMaterial({ color: '#5a3f26', roughness: 1 });
  const g = new THREE.Group(); g.position.set(ROOT.x, 0, ROOT.z); g.rotation.y = Math.atan2(-DD.x, -DD.z);   // локальная +z — к воде
  const n = 14, step = DOCK_LEN / n;
  for (let i = 0; i < n; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(DOCK_W * G.rand(0.96, 1.04), 0.05, step - 0.035), wood[i % 4]);
    p.position.set(G.rand(-0.02, 0.02), DECK_Y - 0.025, step * (i + 0.5)); p.rotation.y = G.rand(-0.02, 0.02); g.add(p);
  }
  for (const x of [-0.38, 0.38]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, DOCK_LEN), dark); s.position.set(x, DECK_Y - 0.095, DOCK_LEN / 2); g.add(s); }
  for (const z of [0.25, DOCK_LEN * 0.5, DOCK_LEN - 0.12]) for (const x of [-DOCK_W / 2 + 0.03, DOCK_W / 2 - 0.03]) {
    const tall = z > DOCK_LEN - 0.5, h = tall ? DECK_Y + 0.55 : DECK_Y + 0.05;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, h + 0.2, 8), dark); post.position.set(x, h / 2 - 0.1, z); g.add(post);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  G.scene.add(g);
  // ведёрко для улова
  const bucket = new THREE.Group();
  const bm = new THREE.MeshStandardMaterial({ color: '#7f8c8f', roughness: 0.5, metalness: 0.4 });
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.26, 12, 1, true), bm); b.position.y = 0.13;
  const bb = new THREE.Mesh(new THREE.CircleGeometry(0.12, 12), bm); bb.rotation.x = -Math.PI / 2; bb.position.y = 0.01;
  const wtr = new THREE.Mesh(new THREE.CircleGeometry(0.14, 12), new THREE.MeshStandardMaterial({ color: '#3f6f74', roughness: 0.2 })); wtr.rotation.x = -Math.PI / 2; wtr.position.y = 0.2;
  const hdl = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.006, 4, 16, Math.PI), bm); hdl.position.y = 0.26;
  bucket.add(b, bb, wtr, hdl); bucket.traverse(o => { if (o.isMesh) o.castShadow = true; });
  // фонарик на крайнем столбике и тёплое пятно света на воде (без лишних источников света — дёшево для телефона)
  const LP = new THREE.Vector3(TIP.x + PERP.x * (DOCK_W / 2 - 0.03) + DD.x * 0.12, DECK_Y + 0.62, TIP.z + PERP.z * (DOCK_W / 2 - 0.03) + DD.z * 0.12);
  const frame = new THREE.MeshStandardMaterial({ color: '#2f2a24', roughness: 0.6, metalness: 0.4 });
  const glass = new THREE.MeshStandardMaterial({ color: '#ffe2a8', emissive: new THREE.Color('#ffb45c'), emissiveIntensity: 0.2, roughness: 0.3 });
  const lg = new THREE.Group(); lg.position.copy(LP);
  lg.add(box3(0.13, 0.02, 0.13, frame, 0, 0.1, 0), box3(0.13, 0.02, 0.13, frame, 0, -0.08, 0), box3(0.085, 0.15, 0.085, glass, 0, 0.01, 0));
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 4, 10), frame); hook.position.y = 0.14; lg.add(hook);
  const c = document.createElement('canvas'); c.width = c.height = 64; const x2 = c.getContext('2d'), gr = x2.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x2.fillStyle = gr; x2.fillRect(0, 0, 64, 64);
  const gt = new THREE.CanvasTexture(c);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: gt, color: 0xffb45c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(1.1); lg.add(halo);
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(5, 5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: gt, color: 0xffa24a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pool.position.set(LP.x, WATER_Y + 0.03, LP.z); pool.renderOrder = 4; G.scene.add(lg, pool);
  lamp = { glass, halo, pool };
  bucket.position.copy(BUCKET); G.scene.add(bucket);
  // место для рыбалки и доска с журналом
  G.inter.push({ id: 'fish', x: SPOT.x, z: SPOT.z, r: 0.9, label: fishLabel, ok: () => true, act: () => { if (!repeatKey) startCast(); } });
}

function buildSign() {
  const x = ROOT.x + PERP.x * 1.05 + DD.x * 0.2, z = ROOT.z + PERP.z * 1.05 + DD.z * 0.2;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = Math.atan2(DD.x, DD.z) + 0.35;
  const wood = new THREE.MeshStandardMaterial({ color: '#7a5636', roughness: 1 });
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.1, 0.09), wood); post.position.y = 0.55;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x2 = c.getContext('2d');
  x2.fillStyle = '#c9a575'; x2.fillRect(0, 0, 256, 128); x2.fillStyle = 'rgba(80,50,20,.25)'; for (let i = 0; i < 6; i++) x2.fillRect(0, 10 + i * 21, 256, 2);
  x2.fillStyle = '#3a2614'; x2.font = 'bold 50px Nunito, sans-serif'; x2.textAlign = 'center'; x2.textBaseline = 'middle'; x2.fillText('УЛОВ', 128, 66);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.32, 0.04), [wood, wood, wood, wood, new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }), wood]); board.position.set(0, 1.0, 0.05);
  g.add(post, board); g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); G.scene.add(g);
  G.colliders.push({ x, z, r: 0.15 });
  G.inter.push({ id: 'fishlog', x: x + DD.x * 0.2, z: z + DD.z * 0.2, r: 0.8, label: () => 'Журнал рыбака', ok: () => true, act: showLog });
}
function showLog() {
  const S = G.S, log = S.fishLog || {}; let total = 0;
  const rows = FISH.map(f => { const n = log[f.id] || 0; total += n; return n ? `<div class="row"><div class="n"><b>${f.name}</b><small>поймано ${n} · в лавке по ${G.coinsW(f.sell)}</small></div></div>` : `<div class="row"><div class="n"><b style="color:#9a9a8a">???</b><small>${f.hint}</small></div></div>`; }).join('');
  const kinds = FISH.filter(f => log[f.id]).length;
  G.info('Журнал рыбака', `<p>${rodP().name}. Поймано рыбы: ${total}, видов: ${kinds} из ${FISH.length}.</p>${rows}`);
}

/* ---------- удочка, поплавок, рыбы ---------- */
export function rodChanged() {
  if (!rod) return;
  rod.clear();
  const lv = Math.min(3, Math.max(1, (G.S && G.S.rod) || 1)), L = 1.9;
  const g = new THREE.CylinderGeometry(0.005, 0.018, L, 6, 8); g.translate(0, L / 2, 0);
  const col = ['#8a5a2e', '#cdb26a', '#2f3440'][lv - 1], c = new THREE.Color(col), ring = new THREE.Color(lv === 2 ? '#8a7434' : lv === 3 ? '#c99a3a' : '#6a4422');
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const y = g.attributes.position.getY(i); const band = lv === 2 ? Math.abs(((y / 0.32) % 1) - 0.5) > 0.45 : y < 0.4; const cc = band ? ring : c; a.set([cc.r, cc.g, cc.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  rodMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })); rodMesh.castShadow = true; rodMesh.frustumCulled = false;
  rodMesh.userData.base = Float32Array.from(g.attributes.position.array); bendCur = -1;
  reelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.035, 12), new THREE.MeshStandardMaterial({ color: lv === 3 ? '#c99a3a' : '#5d646a', roughness: 0.4, metalness: 0.5 }));
  reelMesh.rotation.z = Math.PI / 2; reelMesh.position.set(0, 0.3, 0.045);
  rod.add(rodMesh, reelMesh); rod.userData.L = L;
}
function fishMesh(f, tint) {
  const pts = [[0, 0], [0.08, 0.04], [0.26, 0.16], [0.42, 0.36], [0.45, 0.55], [0.38, 0.75], [0.22, 0.91], [0.06, 0.99], [0, 1]];
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r * 0.5, y - 0.5)), 10);
  g.rotateX(Math.PI / 2); g.scale(0.17 / 0.45, f.h / 0.45, 1);
  const back = new THREE.Color(tint || f.back), body = new THREE.Color(tint || f.body), belly = new THREE.Color(tint || f.belly), cc = new THREE.Color();
  const p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / (f.h / 2), z = p.getZ(i);
    cc.copy(body).lerp(back, clamp01(y * 1.6)).lerp(belly, clamp01(-y * 1.4));
    if (f.stripes && y > -0.3 && Math.sin(z * 30) > 0.35) cc.multiplyScalar(0.55);
    if (f.spots && y > -0.4 && Math.sin(z * 47 + y * 9) * Math.sin(p.getX(i) * 60 + z * 21) > 0.55) cc.lerp(belly, 0.6);
    a.set([cc.r, cc.g, cc.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: f.gold ? 0.55 : 0.12, emissive: f.gold ? new THREE.Color('#6a3a00') : new THREE.Color(0) });
  const fin = new THREE.MeshStandardMaterial({ color: tint || f.fin, roughness: 0.6, side: THREE.DoubleSide });
  const grp = new THREE.Group(), bodyM = new THREE.Mesh(g, mat); grp.add(bodyM);
  const ts = new THREE.Shape(); ts.moveTo(0, 0); ts.lineTo(0.24, f.h * 0.55); ts.lineTo(0.16, 0); ts.lineTo(0.24, -f.h * 0.55); ts.lineTo(0, 0);
  const tg = new THREE.ShapeGeometry(ts); tg.rotateY(Math.PI / 2); const tail = new THREE.Mesh(tg, fin); tail.position.z = -0.45; grp.add(tail); grp.userData.tail = tail;
  const ds = new THREE.Shape(); ds.moveTo(-0.16, 0); ds.lineTo(0.1, 0.13); ds.lineTo(0.18, 0); ds.lineTo(-0.16, 0);
  const dg = new THREE.ShapeGeometry(ds); dg.rotateY(-Math.PI / 2); const dor = new THREE.Mesh(dg, fin); dor.position.set(0, f.h * 0.44, -0.02); grp.add(dor);
  const eye = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.2 });
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 5), eye); e.position.set(s * 0.06, f.h * 0.1, 0.34); grp.add(e); }
  if (f.whiskers) for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.22, 3), fin); w.rotation.set(1.2, 0, s * 0.6); w.position.set(s * 0.07, -0.02, 0.5); grp.add(w); }
  grp.scale.setScalar(f.len * 1.35);   // чуть крупнее жизни, чтобы улов было видно
  grp.userData.dyn = true;
  grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return grp;
}
const clamp01 = v => Math.max(0, Math.min(1, v));
const box3 = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; return m; };
function dragonfly(i) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.13, 5), new THREE.MeshStandardMaterial({ color: i ? '#2f7fb8' : '#3aa07a', roughness: 0.3, metalness: 0.3 })); body.rotation.x = Math.PI / 2;
  const wm = new THREE.MeshBasicMaterial({ color: 0xe8f4ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
  const wg = new THREE.PlaneGeometry(0.1, 0.025); const wings = [];
  for (const [x, z] of [[0.055, 0.02], [-0.055, 0.02], [0.05, -0.01], [-0.05, -0.01]]) { const w = new THREE.Mesh(wg, wm); w.rotation.x = -Math.PI / 2; w.position.set(x, 0.01, z); g.add(w); wings.push(w); }
  g.add(body); g.visible = false; G.scene.add(g);
  return { g, wings, t: Math.random() * 10, ph: i * 3.1, to: new THREE.Vector3(), from: new THREE.Vector3(), k: 1, wait: 0 };
}

/* ---------- эффекты на воде ---------- */
function ripple(x, z, size = 0.6, life = 1.2) {
  const r = ripples.find(q => q.t >= q.life) || ripples[0];
  r.t = 0; r.life = life; r.s = size; r.m.position.set(x, WATER_Y + 0.012, z); r.m.visible = true;
}
function splash(x, z, n = 18, power = 1) {
  const d = splashP.userData, p = splashP.geometry.attributes.position.array; d.t = 0; splashP.visible = true;
  for (let i = 0; i < d.v.length; i++) {
    if (i >= n) { p[i * 3 + 1] = -10; d.v[i] = [0, -1, 0]; continue; }
    p[i * 3] = x; p[i * 3 + 1] = WATER_Y + 0.03; p[i * 3 + 2] = z;
    const a = Math.random() * 6.28, s = G.rand(0.3, 0.9) * power; d.v[i] = [Math.cos(a) * s, G.rand(1.2, 2.4) * power, Math.sin(a) * s];
  }
}
const inPond = (x, z, m = 0) => { const dx = x - POND.x, dz = z - POND.z; return Math.hypot(dx, dz) < pondR(Math.atan2(dz, dx)) - m; };
function randomPondPoint(m = 0.5) { for (let k = 0; k < 20; k++) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 4.2, x = POND.x + Math.cos(a) * r, z = POND.z + Math.sin(a) * r; if (inPond(x, z, m)) return [x, z]; } return [POND.x, POND.z]; }

/* ---------- мостки: где можно стоять ---------- */
function onDock(x, z) {
  const rx = x - ROOT.x, rz = z - ROOT.z, u = -(rx * DD.x + rz * DD.z), v = rx * PERP.x + rz * PERP.z;
  return u > -0.4 && u < DOCK_LEN - 0.2 && Math.abs(v) < DOCK_W / 2 - 0.1;
}
const validPos = (x, z) => !inPond(x, z, 0.3) || onDock(x, z);
function keepOutOfWater(dt) {
  const p = G.P.g.position;
  if (prevPos && !validPos(p.x, p.z)) {
    if (validPos(p.x, prevPos.z)) p.z = prevPos.z; else if (validPos(prevPos.x, p.z)) p.x = prevPos.x; else { p.x = prevPos.x; p.z = prevPos.z; }
  }
  prevPos = { x: p.x, z: p.z };
  // высоту трогаем только у самой воды и на мостках: иначе тянули бы к земле героя на лавке и в кровати
  const dock = onDock(p.x, p.z);
  if (!dock && !inPond(p.x, p.z, -1.2)) return;
  const want = dock ? DECK_Y : 0; p.y += (want - p.y) * Math.min(1, dt * 14);
}

/* ---------- рыбалка ---------- */
function startCast() {
  if (G.busy > 0 || st === 'cast') return;
  const P = G.P;
  G.actAnim('fish_cast', 1.0);
  P.g.rotation.y = FACE;
  st = 'cast'; stT = 0; rod.visible = true; line.visible = true; bobber.visible = false;
  const d = G.rand(2.0, 2.8), side = G.rand(-0.8, 0.8);
  castTo.set(TIP.x - DD.x * d + PERP.x * side, WATER_Y, TIP.z - DD.z * d + PERP.z * side);
  camAssist = 1.2;
  G.snd('cast', 'click', 0.3);
}
function waitTime(extra = 0) { return (G.rand(5, 13) * rodP().wait * (G.S.rain > 0 ? 0.7 : 1)) + extra; }
function startWait(extra = 0) {
  st = 'wait'; stT = 0; biteAt = waitTime(extra);
  nib = []; const k = Math.random() * 3 | 0; for (let i = 0; i < k; i++) nib.push(G.rand(1.5, Math.max(2, biteAt - 1)));
  G.actAnim('fish_wait', 0);
}
function bite() {
  st = 'bite'; stT = 0;
  ripple(bob.x, bob.z, 0.9, 1.0); splash(bob.x, bob.z, 10, 0.6);
  G.snd('bite', 'pop_2', 0.55); G.popAt(bob.x, 0.7, bob.z, '!');
}
function hook() {
  fish = pickFish(); st = 'reel'; stT = 0; tension = 0.3; prog = 0; over = 0; pulling = false; pullT = 0.8;
  G.sfx('water_2', 0.3); ripple(bob.x, bob.z, 0.7, 0.8);
  G.actAnim('fish_reel', 0); G.P.g.rotation.y = FACE;
  relFrom.copy(bob);
  $('fishUI').classList.add('show'); $('fishT').textContent = 'Кто-то клюнул!';
}
function scare() { G.toast('Рано подсёк — рыба испугалась. Подождём ещё'); G.sfx('click', 0.3); ripple(bob.x, bob.z, 0.4, 0.8); startWait(2); }
function endFishing(next) { st = next; stT = 0; bobber.visible = false; $('fishUI').classList.remove('show'); if (next === 'off') { rod.visible = false; line.visible = false; } }
function escape(msg) { G.toast(msg); G.sfx('water_2', 0.25); splash(bob.x, bob.z, 12, 0.7); ripple(bob.x, bob.z, 0.8, 1); endFishing('ready'); G.actAnim('idle', 0); }
function catchFish() {
  const f = fish, S = G.S, key = 'fish_' + f.id;
  st = 'catch'; stT = 0; $('fishUI').classList.remove('show');
  S.prod[key] = (S.prod[key] || 0) + 1;
  S.fishLog[f.id] = (S.fishLog[f.id] || 0) + 1;
  const first = S.fishLog[f.id] === 1;
  splash(bob.x, bob.z, 22, 1); ripple(bob.x, bob.z, 1, 1.2); bobber.visible = false;
  G.snd('fish_splash', 'water_2', 0.45); G.sfx('pop_1', 0.6);
  // рыба взлетает из воды к рукам
  // рыба выпрыгивает из воды, бьёт хвостом в воздухе и плюхается в ведёрко
  const m = fishMesh(f); G.scene.add(m); const from = bob.clone(), to = BUCKET.clone().add(new THREE.Vector3(0, 0.22, 0)), t0 = performance.now();
  const step = () => {
    const t = Math.min(1, (performance.now() - t0) / 1300), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    m.position.lerpVectors(from, to, e); m.position.y += Math.sin(t * Math.PI) * 1.9;
    const now = performance.now(), flap = (1 - t * 0.7) * (t < 0.12 ? t / 0.12 : 1);   // бьётся: хвост хлещет, тело изгибается
    m.rotation.set(-Math.cos(t * Math.PI) * 1.1, Math.atan2(to.x - from.x, to.z - from.z) + Math.sin(now / 38) * 0.35 * flap, Math.sin(now / 61) * 0.3 * flap);
    if (m.userData.tail) m.userData.tail.rotation.y = Math.sin(now / 38 + 1.2) * 0.9 * flap;
    if (t > 0.85) m.scale.setScalar(f.len * 1.35 * (1 - (t - 0.85) / 0.15 * 0.9));
    if (t < 1) requestAnimationFrame(step); else { G.scene.remove(m); G.snd('bucket', 'pop_2', 0.4); }
  };
  step();
  G.popAt(SPOT.x, 2.1, SPOT.z, `+1 ${f.name.toLowerCase()}`);
  if (first) setTimeout(() => G.toast(`Новый вид в журнале: ${f.name}!`), 700);
  else if (f.rar >= 2) G.toast(`${f.name}! Вот это улов`);
  G.progress('fish'); G.updateBar();
  setTimeout(() => { if (st === 'catch' && G.busy <= 0) { G.actAnim(f.rar >= 2 || first ? 'cheer' : 'harvest', f.rar >= 2 || first ? 1.4 : 0.8); G.P.g.rotation.y = FACE; } }, 500);
}
function fishLabel() {
  switch (st) {
    case 'cast': return 'Заброс…';
    case 'wait': return 'Ждём поклёвку…';
    case 'bite': return 'Подсекай!';
    case 'reel': return G.isTouch ? 'Держи — тяни!' : 'Держи E — тяни!';
    case 'catch': return 'Есть!';
    case 'ready': return 'Закинуть ещё';
    default: return 'Порыбачить';
  }
}
// нажатие действия: пока идёт рыбалка, оно наше
export function onAct() {
  if (!holdsPlayer()) return false;
  if (repeatKey) return true;
  if (st === 'wait') scare(); else if (st === 'bite') hook();
  return true;
}
export function reset() {
  if (rod) endFishing('off');
  prevPos = null; hold = false;
  rodChanged();
}

/* ---------- кадр ---------- */
export function update(dt) {
  const t = G.windU.value, P = G.P;
  ambient(dt, t);
  if (!P) return;
  keepOutOfWater(dt);
  // поиск кисти (модель героя может смениться)
  if (handOwner !== P.g) { handOwner = P.g; handBone = null; P.g.traverse(o => { if (!handBone && o.isBone && /^(Fist|Hand).?R$|RightHand|hand_r/i.test(o.name)) handBone = o; }); }
  if (st === 'off') { syncBite(); return; }
  stT += dt;
  const moving = MOVE_KEYS.some(k => G.keys.has(k)) || Math.hypot(G.input.x, G.input.z) > 0.35;
  if (holdsPlayer() && st !== 'cast' && st !== 'catch' && moving) { G.toast(st === 'reel' ? 'Отпустил рыбу и смотал удочку' : 'Смотал удочку'); endFishing('off'); G.actAnim('idle', 0); }
  const away = Math.hypot(P.g.position.x - SPOT.x, P.g.position.z - SPOT.z);
  if (away > 2.2) { endFishing('off'); syncBite(); return; }   // ушли или унесло с мостков (сон, телепорт) — сматываем
  if (st === 'cast' || st === 'wait' || st === 'bite' || st === 'reel') {
    // стоим на краю мостков, камера мягко за спиной
    P.g.position.x += (SPOT.x - P.g.position.x) * Math.min(1, dt * 6); P.g.position.z += (SPOT.z - P.g.position.z) * Math.min(1, dt * 6);
    if (camAssist > 0) { camAssist -= dt; const want = Math.atan2(DD.x, DD.z) + 0.6, d = Math.atan2(Math.sin(want - G.camYaw), Math.cos(want - G.camYaw)); G.camYaw += d * Math.min(1, dt * 3); }
  }
  const R = rodP(), wy = WATER_Y + waveH(bob.x, bob.z, t);
  let pitchWant = 0.6, yawOff = 0.12, sag = 0.3;
  switch (st) {
    case 'cast': {
      pitchWant = stT < 0.35 ? 1.95 : 0.35;
      if (stT >= 0.45) {
        if (!bobber.visible) { bobber.visible = true; relFrom.copy(tip); }
        const k = Math.min(1, (stT - 0.45) / 0.65);
        bob.lerpVectors(relFrom, castTo, k); bob.y += Math.sin(k * Math.PI) * 1.2;
        if (k >= 1) { bob.copy(castTo); ripple(bob.x, bob.z, 0.5, 1.1); splash(bob.x, bob.z, 8, 0.4); G.snd('plop', 'water_2', 0.25); startWait(); }
      } else bob.copy(tip);
      sag = 0.05; break;
    }
    case 'wait': {
      bob.y = wy + Math.sin(t * 2.1) * 0.006;
      for (let i = nib.length - 1; i >= 0; i--) if (stT >= nib[i]) { nib.splice(i, 1); ripple(bob.x, bob.z, 0.25, 0.7); dip = 0.3; }
      if (dip > 0) { dip -= dt; bob.y -= Math.sin(Math.max(0, dip) / 0.3 * Math.PI) * 0.035; }
      if (stT >= biteAt) bite();
      break;
    }
    case 'bite': {
      bob.y = wy - 0.075 + Math.sin(stT * 22) * 0.012; bob.x += Math.sin(stT * 9) * 0.002;
      pitchWant = 0.55;
      if (stT > R.win) { G.toast('Не успел подсечь. Ничего, клюнет ещё'); startWait(); }
      break;
    }
    case 'reel': reel(dt, R, wy); pitchWant = 0.95 - (pulling ? 0.3 + Math.sin(stT * 14) * 0.05 : 0); yawOff = 0.12 + (pulling ? Math.sin(stT * 3) * 0.15 : 0); sag = 0.02; break;
    case 'catch': pitchWant = 1.2; sag = 0.4; if (stT > 1.6) { endFishing('ready'); } break;
    case 'ready': pitchWant = 0.75; sag = 0; break;
  }
  rodPitch += (pitchWant - rodPitch) * Math.min(1, dt * (st === 'cast' ? 14 : 6));
  // изгиб удилища: тянет леска — гнётся к поплавку
  let bendWant = 0.04;
  if (st === 'cast') bendWant = stT < 0.35 ? -0.12 : stT < 0.6 ? 0.32 : 0.08;          // замах — хлыст вперёд
  else if (st === 'wait') bendWant = 0.06 + (dip > 0 ? 0.12 : 0);
  else if (st === 'bite') bendWant = 0.26 + Math.sin(stT * 22) * 0.08;
  else if (st === 'reel') bendWant = 0.3 + tension * 0.55 + (pulling ? 0.18 + Math.sin(stT * 14) * 0.06 : 0);
  else if (st === 'catch') bendWant = stT < 0.25 ? 0.7 : 0.05;
  if (bendCur < -0.5) bendCur = bendWant;
  bendCur += (bendWant - bendCur) * Math.min(1, dt * (st === 'catch' || st === 'cast' ? 16 : 7));
  placeRod(yawOff);
  bendRod(bobber.visible ? bob : null);
  bobber.position.copy(bob);
  // леска
  const pa = line.geometry.attributes.position.array;
  const end = bobber.visible ? bob : tip.clone().add(new THREE.Vector3(0, -0.55, 0));
  for (let i = 0; i <= 16; i++) { const s = i / 16; pa[i * 3] = tip.x + (end.x - tip.x) * s; pa[i * 3 + 1] = tip.y + (end.y + 0.04 - tip.y) * s - sag * 4 * s * (1 - s) * Math.min(1, tip.distanceTo(end) / 3); pa[i * 3 + 2] = tip.z + (end.z - tip.z) * s; }
  line.geometry.attributes.position.needsUpdate = true;
  syncBite();
}
function syncBite() {
  const b = st === 'bite';
  $('act').classList.toggle('bite', b); $('prompt').classList.toggle('bite', b);
}
function reel(dt, R, wy) {
  pullT -= dt;
  if (pullT <= 0) { pulling = !pulling; pullT = pulling ? G.rand(0.5, 1.0) + fish.str * 0.6 : G.rand(0.9, 2.2) * (1.2 - fish.str * 0.5); if (pulling) { ripple(bob.x, bob.z, 0.5, 0.7); G.sfx('water_2', 0.12); } }
  if (hold && (reelTick -= dt) < 0) { reelTick = 0.32; G.snd('reel', null, 0.25); }   // треск катушки — если звук появится
  let gain = hold ? 0.62 : -1.0;
  if (pulling) gain += fish.str * (hold ? 1.15 : 0.45);
  tension = Math.max(0, Math.min(1, tension + gain * dt * (gain > 0 ? R.ten : 1)));
  const red = tension >= 0.82;
  if (hold && !red) prog += dt * 0.28 * R.reel * (pulling ? 0.3 : 1) * (1.15 - fish.str * 0.5);
  else if (!hold) prog -= dt * (pulling ? 0.05 : 0.012);
  prog = Math.max(0, Math.min(1, prog));
  if (red) over += dt * (tension >= 0.99 ? 1.3 : 0.55); else over = Math.max(0, over - dt * 0.8);
  // поплавок подтягивается к мосткам, рыба водит его в стороны
  const near = { x: SPOT.x - DD.x * 0.9, z: SPOT.z - DD.z * 0.9 };
  bob.x = relFrom.x + (near.x - relFrom.x) * prog + PERP.x * Math.sin(stT * 1.7) * 0.35 * (1 - prog) * (pulling ? 1.6 : 0.6);
  bob.z = relFrom.z + (near.z - relFrom.z) * prog + PERP.z * Math.sin(stT * 1.7) * 0.35 * (1 - prog) * (pulling ? 1.6 : 0.6);
  bob.y = wy - (pulling ? 0.05 : 0.02);
  if (Math.random() < dt * (pulling ? 6 : 1.5)) ripple(bob.x, bob.z, 0.3, 0.6);
  // панель
  $('fishTen').style.left = (tension * 100).toFixed(1) + '%';
  $('fishProg').style.width = (prog * 100).toFixed(1) + '%';
  $('fishT').textContent = pulling ? 'Рыба тянет!' : 'Тянем…';
  $('fishH').textContent = red ? 'отпусти!' : hold ? 'держишь' : (G.isTouch ? 'держи кнопку' : 'держи E');
  if (over > 2.2) escape('Леска звенела слишком долго — рыба ушла. Бывает');
  else if (prog >= 1) catchFish();
}
const _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function placeRod(yawOff) {
  const P = G.P, ry = P.g.rotation.y;
  if (handBone) handBone.getWorldPosition(grip);
  else grip.set(P.g.position.x + Math.cos(ry) * -0.22 + Math.sin(ry) * 0.3, P.g.position.y + 1.0, P.g.position.z - Math.sin(ry) * -0.22 + Math.cos(ry) * 0.3);
  const yaw = ry + yawOff;
  _d.set(Math.sin(yaw) * Math.cos(rodPitch), Math.sin(rodPitch), Math.cos(yaw) * Math.cos(rodPitch)).normalize();
  rod.position.copy(grip).addScaledVector(_d, -0.3);
  rod.quaternion.copy(_q.setFromUnitVectors(_up, _d));
  tip.copy(rod.position).addScaledVector(_d, rod.userData.L);
}

// Гнём удилище по дуге (кончик сильнее, комель почти не гнётся) к точке end; кончик для лески — по изгибу
let bendCur = -1;
const _lb = new THREE.Vector3(), _inv = new THREE.Matrix4();
function bendRod(end) {
  if (!rodMesh || !rodMesh.userData.base) return;
  const L = rod.userData.L, base = rodMesh.userData.base, pos = rodMesh.geometry.attributes.position, a = pos.array;
  // направление изгиба в осях удилища: к поплавку, а без него — вниз
  rod.updateMatrixWorld(true);
  if (end) _lb.copy(end).applyMatrix4(_inv.copy(rod.matrixWorld).invert()); else _lb.set(0, -1, 0).applyQuaternion(_q.copy(rod.quaternion).invert());
  let bx = _lb.x, bz = _lb.z; const bl = Math.hypot(bx, bz) || 1; bx /= bl; bz /= bl;
  const k = bendCur;   // доля: на сколько радиан повёрнут кончик
  for (let i = 0; i < a.length; i += 3) {
    const y = base[i + 1], s = Math.max(0, y / L), ang = k * s * s * 1.6;
    // точка на дуге: смещение вбок ∝ s³, укорочение по высоте
    const off = k * L * s * s * s * 0.4;
    a[i] = base[i] + bx * off; a[i + 2] = base[i + 2] + bz * off;
    a[i + 1] = y - Math.abs(off) * Math.sin(Math.abs(ang)) * 0.5;
  }
  pos.needsUpdate = true; rodMesh.geometry.computeBoundingSphere();
  const off = k * L * 0.4;
  tip.set(bx * off, L - Math.abs(off) * Math.sin(Math.abs(k * 1.6)) * 0.5, bz * off).applyMatrix4(rod.matrixWorld);
}

/* ---------- жизнь пруда: волны под кувшинками, круги, рыбки, стрекозы ---------- */
let rainT = 0;
function ambient(dt, t) {
  const night = 1 - (G.dayF ?? 1);
  if (lamp) { const k = Math.max(0, (night - 0.25) / 0.75), fl = 1 + Math.sin(t * 7.3) * 0.04 + Math.sin(t * 13.1) * 0.03; lamp.glass.emissiveIntensity = 0.2 + k * 2.2 * fl; lamp.halo.material.opacity = k * 0.8 * fl; lamp.pool.material.opacity = k * 0.42 * fl; antMat.emissiveIntensity = k * 2.5; }
  for (const p of pads) { p.m.position.y = WATER_Y + 0.008 + waveH(p.x, p.z, t); p.m.rotation.y += Math.sin(t * 0.3 + p.p) * dt * 0.03; }
  for (const r of ripples) {
    if (r.t >= r.life) { r.m.visible = false; continue; }
    r.t += dt; const k = r.t / r.life; r.m.scale.setScalar(r.s * (0.15 + k)); r.m.material.opacity = (1 - k) * 0.55;
  }
  if (splashP.visible) {
    const d = splashP.userData, p = splashP.geometry.attributes.position.array; d.t += dt;
    for (let i = 0; i < d.v.length; i++) { d.v[i][1] -= dt * 7; p[i * 3] += d.v[i][0] * dt; p[i * 3 + 1] += d.v[i][1] * dt; p[i * 3 + 2] += d.v[i][2] * dt; if (p[i * 3 + 1] < WATER_Y) p[i * 3 + 1] = -10; }
    splashP.geometry.attributes.position.needsUpdate = true; if (d.t > 1) splashP.visible = false;
  }
  if (!G.S || G.mode !== 'play') return;
  // дождь рисует круги
  if (G.S.rain > 0) { rainT -= dt; while (rainT < 0) { rainT += 0.07; const [x, z] = randomPondPoint(0.2); ripple(x, z, G.rand(0.12, 0.25), 0.6); } }
  // иногда рыбка выпрыгивает
  const j = jumper;
  if (j.m.visible) {
    j.t += dt; const k = j.t / 0.7;
    if (k >= 1) { j.m.visible = false; ripple(j.b.x, j.b.z, 0.5, 1); splash(j.b.x, j.b.z, 8, 0.4); }
    else { j.m.position.lerpVectors(j.a, j.b, k); j.m.position.y = WATER_Y + Math.sin(k * Math.PI) * 0.45; j.m.rotation.x = -Math.cos(k * Math.PI) * 1.1; }
  } else if ((j.next -= dt) < 0) {
    j.next = G.rand(14, 40); const [x, z] = randomPondPoint(0.9), a = Math.random() * 6.28;
    j.a.set(x, WATER_Y, z); j.b.set(x + Math.cos(a) * 0.7, WATER_Y, z + Math.sin(a) * 0.7);
    if (inPond(j.b.x, j.b.z, 0.5)) { j.t = 0; j.m.visible = true; j.m.rotation.set(0, Math.atan2(j.b.x - j.a.x, j.b.z - j.a.z), 0); ripple(x, z, 0.4, 0.8); const P = G.P; if (P && P.g.position.distanceTo(j.a) < 16) G.sfx('water_2', 0.1); }
  }
  // стрекозы — днём, без дождя
  const show = G.dayF > 0.5 && G.S.rain <= 0;
  for (const f of flies) {
    f.g.visible = show; if (!show) continue;
    f.t += dt; for (const [i, w] of f.wings.entries()) w.rotation.y = Math.sin(f.t * 60 + i) * 0.5;
    if (f.k >= 1) {
      f.wait -= dt;
      if (f.wait <= 0) { f.from.copy(f.g.position); const [x, z] = randomPondPoint(-0.3); f.to.set(x, G.rand(0.35, 1.1), z); f.k = 0; f.g.rotation.y = Math.atan2(f.to.x - f.from.x, f.to.z - f.from.z); if (f.from.lengthSq() === 0) f.from.copy(f.to); }
      else f.g.position.y += Math.sin(f.t * 3 + f.ph) * dt * 0.05;
    } else { f.k = Math.min(1, f.k + dt * 1.4); const e = f.k * f.k * (3 - 2 * f.k); f.g.position.lerpVectors(f.from, f.to, e); if (f.k >= 1) f.wait = G.rand(0.6, 2.5); }
  }
}
