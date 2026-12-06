import * as THREE from 'three';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from './lib/addons/utils/SkeletonUtils.js';
import { FBXLoader } from './lib/addons/loaders/FBXLoader.js';
import * as CH from './character.js';
import * as X from './content.js';   // пруд и рыбалка, сад, дары леса, улучшения

/* =================================================================
   Тихий хутор — спокойная 3D-игра про домик и огород.
   Модели: Quaternius (CC0), звуки и музыка: OpenGameArt (CC0). См. CREDITS.md
   ================================================================= */

const $ = id => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const isTouch = matchMedia('(pointer:coarse)').matches;
const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; };
const coinsW = n => `${n} ${plural(n, 'монета', 'монеты', 'монет')}`;

/* ---------------- данные игры ---------------- */
const CROPS = {
  carrot:     { name: 'Морковь',   model: 'Carrot',     seed: 4,  sell: 12,  grow: 28, color: '#e8862a' },
  wheat:      { name: 'Пшеница',   model: 'Wheat',      seed: 3,  sell: 8,   grow: 24, color: '#d9b74a' },
  lettuce:    { name: 'Салат',     model: 'Lettuce',    seed: 7,  sell: 19,  grow: 34, color: '#7cbf4a' },
  tomato:     { name: 'Помидоры',  model: 'Tomato',     seed: 14, sell: 36,  grow: 44, color: '#d9473a' },
  corn:       { name: 'Кукуруза',  model: 'Corn',       seed: 22, sell: 56,  grow: 54, color: '#f0cf3c' },
  pumpkin:    { name: 'Тыква',     model: 'Pumpkin',    seed: 36, sell: 95,  grow: 66, color: '#e5862e' },
  watermelon: { name: 'Арбуз',     model: 'Watermelon', seed: 55, sell: 145, grow: 80, color: '#3f9a45' },
};
const CROP_IDS = Object.keys(CROPS);
const PRODUCTS = { milk: { name: 'Молоко', sell: 40 }, wool: { name: 'Шерсть', sell: 32 }, truffle: { name: 'Трюфель', sell: 70 }, wood: { name: 'Дрова', sell: 5 } };
const ANIMALS = {
  cow:   { name: 'Корова', price: 260, h: 1.45, product: 'milk',    verb: 'Подоить', time: 70 },
  sheep: { name: 'Овца',   price: 140, h: 1.0,  product: 'wool',    verb: 'Остричь', time: 60 },
  pig:   { name: 'Свинья', price: 200, h: 0.85, product: 'truffle', verb: 'Забрать трюфель', time: 80 },
  horse: { name: 'Лошадь', price: 650, h: 1.9,  product: null,      verb: '', time: 0 },
};
const BED_PRICES = [0, 0, 0, 0, 0, 0, 40, 60, 80, 110, 140, 180, 230, 290, 360];
const MAX_BEDS = BED_PRICES.length;
const DAY_START = 6 * 60, MIN_PER_SEC = 2;   // 1 секунда = 2 игровые минуты

const KEY = 'tihiy-hutor-v1';
const fresh = () => ({
  v: 1, day: 1, min: DAY_START, coins: 25, who: 'farmer', look: null,
  seeds: { carrot: 6, wheat: 4 }, crops: {}, prod: { wood: 0 }, feed: 2,
  water: 0, canCap: 8, beds: 6,
  bed: Array.from({ length: MAX_BEDS }, () => ({ c: null, st: 0, w: false, t: 0 })),
  animals: [{ k: 'cow', fed: false, ready: 0, petted: false }],
  fire: false, tasks: [], rain: 0, savedAt: 0, sel: 'carrot', chops: 0, help: false, earned: 0, totalDays: 0,
});
const SLOTS = 3, SLOT_KEY = n => `tihiy-hutor-slot-${n}`;
let S = fresh(), slot = 1, mode = 'menu';           // mode: menu | play | pause
function readSlot(n) { try { const d = JSON.parse(localStorage.getItem(SLOT_KEY(n)) || 'null'); return d && d.v === 1 ? Object.assign(fresh(), d) : null; } catch (e) { return null; } }
// старое одиночное сохранение переносим в ячейку 1
try { const old = localStorage.getItem(KEY); if (old && !localStorage.getItem(SLOT_KEY(1))) localStorage.setItem(SLOT_KEY(1), old); if (old) localStorage.removeItem(KEY); } catch (e) {}
function save() {
  if (mode === 'menu') return false;
  S.savedAt = Date.now();
  try { localStorage.setItem(SLOT_KEY(slot), JSON.stringify(S)); localStorage.setItem('tihiy-hutor-last', String(slot)); return true; } catch (e) { return false; }
}

/* ---------------- рендер ---------------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5b6b3a, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.castShadow = true; sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 120 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
scene.fog = new THREE.Fog(0xcfe8f5, 38, 95);

// небо: купол с градиентом
const skyU = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `uniform vec3 top, hor, sunDir, sunCol; varying vec3 vP;
    void main(){ float h = clamp(vP.y, -0.2, 1.); vec3 c = mix(hor, top, pow(max(h,0.), .55));
      float s = max(dot(normalize(vP), normalize(sunDir)), 0.); c += sunCol * (pow(s, 600.) * 2.5 + pow(s, 12.) * .25);
      gl_FragColor = vec4(c, 1.); }`,
}));
sky.renderOrder = -1; scene.add(sky);
const starGeo = new THREE.BufferGeometry(); { const p = []; for (let i = 0; i < 700; i++) { const a = Math.random() * 6.283, y = Math.random() * 0.9 + 0.08, r = Math.sqrt(1 - y * y); p.push(Math.cos(a) * r * 180, y * 180, Math.sin(a) * r * 180); } starGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); }
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
scene.add(stars);

// ветер: общий uniform для травы и листвы
const windU = { value: 0 };
function addWind(mat, strength, instanced) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 wp = (modelMatrix * ${instanced ? 'instanceMatrix * ' : ''}vec4(0.,0.,0.,1.)).xyz;
      float k = max(position.y, 0.) * ${strength.toFixed(3)};
      transformed.x += sin(uWind * 1.7 + wp.x * .35 + wp.z * .2) * k;
      transformed.z += cos(uWind * 1.3 + wp.z * .3) * k * .6;`);
  };
  mat.customProgramCacheKey = () => 'wind' + strength + instanced;
}

/* ---------------- земля ---------------- */
function noise2(x, z) { return Math.sin(x * 0.11 + Math.sin(z * 0.07) * 2) * 0.5 + Math.sin(z * 0.13 + x * 0.05) * 0.5; }
const groundGeo = new THREE.PlaneGeometry(260, 260, 130, 130); groundGeo.rotateX(-Math.PI / 2);
{
  const pos = groundGeo.attributes.position, col = [];
  const g1 = new THREE.Color('#6f9a45'), g2 = new THREE.Color('#8fae52'), g3 = new THREE.Color('#5a843c'), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z);
    const hill = r > 34 ? Math.pow((r - 34) / 40, 1.6) * 9 * (0.6 + 0.4 * noise2(x * 1.7, z * 1.7)) : 0;
    pos.setY(i, hill + noise2(x, z) * 0.06);
    const n = noise2(x * 2.3, z * 2.3) * 0.5 + 0.5;
    c.copy(g1).lerp(g2, n).lerp(g3, smooth(34, 70, r) * 0.6); col.push(c.r, c.g, c.b);
  }
  groundGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); groundGeo.computeVertexNormals();
}
const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
ground.receiveShadow = true; scene.add(ground);

// утоптанная тропинка (декаль)
function pathStrip(pts, w) {
  const shape = new THREE.Shape(); const g = new THREE.BufferGeometry(), v = [], idx = [];
  pts.forEach((p, i) => { const q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)]; const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz) || 1; const nx = -dz / l * w, nz = dx / l * w; v.push(p[0] + nx, 0.08, p[1] + nz, p[0] - nx, 0.08, p[1] - nz); if (i) { const a = i * 2; idx.push(a - 2, a - 1, a, a - 1, a + 1, a); } });
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#b39a6c', roughness: 1, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true; scene.add(m); void shape;
}

/* ---------------- загрузка ассетов ---------------- */
const loader = new GLTFLoader();
const T = {};          // статичные модели по имени
const A = {};          // анимированные gltf
let loaded = 0; const TOTAL = 10 + 18;
const tick = () => { loaded++; $('prog').style.width = Math.round(loaded / TOTAL * 100) + '%'; };
async function loadPack(url) {
  const g = await loader.loadAsync(url); tick();
  const root = g.scene.getObjectByName('pack') || g.scene; root.position.set(0, 0, 0); root.updateMatrixWorld(true);
  for (const ch of [...root.children]) {
    ch.position.set(0, 0, 0); ch.rotation.set(0, 0, 0); ch.scale.set(1, 1, 1); ch.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(ch); const s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    ch.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; const mats = [].concat(m.material); mats.forEach(mt => { if (!mt.userData.fixed) { mt.userData.fixed = 1; if (!mt.map) mt.color.convertLinearToSRGB(); } if (mt.map) mt.map.colorSpace = THREE.SRGBColorSpace; if (/Leav|Grass|Flower|Clover|Pine/i.test(mt.name)) { mt.alphaTest = 0.45; mt.transparent = false; mt.side = THREE.DoubleSide; addWind(mt, /Grass|Clover|Flower/i.test(mt.name) ? 0.08 : 0.012, false); } }); } });
    T[ch.name] = { obj: ch, sy: s.y || 1, sx: s.x, sz: s.z, cx: c.x, cz: c.z, minY: b.min.y };
  }
}
async function loadAnim(key, url) {
  const o = await new FBXLoader().loadAsync(url); tick();
  const human = key.startsWith('farmer');
  o.traverse(m => { if (m.isMesh) m.material = [].concat(m.material).map(mt => {
    let col = mt.color.clone().convertLinearToSRGB();
    if (human && mt.name === 'Skin') col = new THREE.Color('#f1c9a8');   // светлая кожа вместо стилизованной чёрной
    if (human && mt.name === 'Face') col = new THREE.Color('#2a1d16');   // глаза тёмные на светлом лице
    return new THREE.MeshStandardMaterial({ color: col, roughness: 0.9, metalness: 0, name: mt.name });
  }).reduce((a, b, i, arr) => arr.length === 1 ? b : arr, null); });
  A[key] = { scene: o, animations: o.animations, userData: {} };
}
// у овцы и свиньи в паке нет ходьбы: переносим шаг коровы (тот же скелет) через повороты относительно позы покоя
function borrowWalk(from, to, name) {
  const src = A[from], dst = A[to]; if (!src || !dst || dst.animations.some(c => c.name.split('|').pop() === name)) return;
  const clip = src.animations.find(c => c.name.split('|').pop() === name); if (!clip) return;
  const rest = sc => { const m = {}; sc.traverse(o => { if (o.isBone) m[o.name] = o; }); return m; };
  const rs = rest(src.scene), rd = rest(dst.scene);
  const len = r => r.Body ? r.Body.position.length() : 1, k = len(rd) / len(rs);
  const tracks = [], q = new THREE.Quaternion(), qs = new THREE.Quaternion(), qd = new THREE.Quaternion();
  for (const t of clip.tracks) {
    const [bone, prop] = t.name.split('.'); const s0 = rs[bone], d0 = rd[bone]; if (!s0 || !d0) continue;
    const v = t.values.slice();
    if (prop === 'quaternion') {
      qs.copy(s0.quaternion).invert(); qd.copy(d0.quaternion);
      for (let i = 0; i < v.length; i += 4) { q.fromArray(v, i); q.premultiply(qs).premultiply(qd); q.toArray(v, i); }
    } else if (prop === 'position') {
      for (let i = 0; i < v.length; i += 3) for (let j = 0; j < 3; j++) v[i + j] = d0.position.getComponent(j) + (v[i + j] - s0.position.getComponent(j)) * k;
    } else continue;
    tracks.push(new (t.constructor)(t.name, t.times, v));
  }
  const c = new THREE.AnimationClip('Borrowed|' + name, clip.duration, tracks); c.userData = { speedK: 1 / k };
  dst.animations.push(c);
}
const SND = {}; let actx = null;
async function loadSound(name, url) {
  try { const r = await fetch(url); const ab = await r.arrayBuffer(); SND[name] = await actx.decodeAudioData(ab); } catch (e) { console.warn('sound', name, e); }
  tick();
}

function make(name, opt = {}) {
  const t = T[name]; if (!t) { console.warn('no model', name); return new THREE.Group(); }
  const g = new THREE.Group(), c = t.obj.clone(true);
  c.position.set(-t.cx, -t.minY, -t.cz); g.add(c);
  const s = opt.s ?? (opt.h ? opt.h / t.sy : 1); g.scale.setScalar(s);
  g.position.set(opt.x || 0, opt.y || 0, opt.z || 0); g.rotation.y = opt.r || 0;
  if (opt.shadow === false) g.traverse(m => { if (m.isMesh) m.castShadow = false; });
  if (!opt.noAdd) scene.add(g);
  return g;
}
function makeAnimated(key, h) {
  const src = A[key]; const obj = SkeletonUtils.clone(src.scene);
  obj.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; } });
  obj.updateMatrixWorld(true);
  if (!src.userData.box) { const mx = new THREE.AnimationMixer(obj); const idle = src.animations.find(c => /Idle/.test(c.name)); if (idle) { mx.clipAction(idle).play(); mx.update(0); } obj.updateMatrixWorld(true); src.userData.box = new THREE.Box3().setFromObject(obj, true); mx.stopAllAction(); }
  const b = src.userData.box, s = b.getSize(new THREE.Vector3());
  const g = new THREE.Group(); obj.position.y = -b.min.y; g.add(obj); g.scale.setScalar(h / s.y);
  const mixer = new THREE.AnimationMixer(obj); const acts = {};
  for (const clip of src.animations) acts[clip.name.split('|').pop()] = mixer.clipAction(clip);
  scene.add(g);
  return { g, obj, src, mixer, acts, cur: null };
}
// нижняя точка модели по текущей смеси клипов — точно на землю (а не по рамке позы покоя)
function groundAnimated(a) { const y = CH.mixGround(a.acts, a.src); if (y !== null) a.obj.position.y = -y; }
function play(a, name, fade = 0.25, once = false) {
  const n = a.acts[name]; if (!n || a.cur === n) return;
  n.reset(); n.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat); n.clampWhenFinished = once; n.fadeIn(fade).play();
  if (a.cur) a.cur.fadeOut(fade); a.cur = n;
}

/* ---------------- мир ---------------- */
const colliders = [];   // {x,z,r}
const segs = [];        // {ax,az,bx,bz}
const inter = [];       // интерактивные точки
const HOUSE = { x: -9, z: -7 }, WELL = { x: -2.5, z: -9.5 }, SHOP = { x: 7, z: 5.5 }, FIRE = { x: -3, z: 6.5 }, CHOP = { x: -12, z: 1.5 };
const PEN = { x: 15.5, z: -8, hw: 4.5, hd: 3.6 };
const BEDS0 = { x: 1.2, z: -4.2, dx: 1.75, dz: 1.75, cols: 5 };
const bedPos = i => ({ x: BEDS0.x + (i % BEDS0.cols) * BEDS0.dx, z: BEDS0.z + Math.floor(i / BEDS0.cols) * BEDS0.dz });
const avoid = [];       // зоны без травы
const inAvoid = (x, z) => avoid.some(a => a.r ? Math.hypot(x - a.x, z - a.z) < a.r : (Math.abs(x - a.x) < a.hw && Math.abs(z - a.z) < a.hd));

let fireLight, fireMesh, fireUnlit, lantern, lanternGlow, bedObjs = [], soilMat = [], sparks;
const animals = [];

function buildWorld() {
  // домик
  make('House_1', { h: 5.6, x: HOUSE.x, z: HOUSE.z, r: 0 });
  colliders.push({ x: HOUSE.x, z: HOUSE.z, r: 2.9 });
  avoid.push({ x: HOUSE.x, z: HOUSE.z, r: 4.2 });
  inter.push({ id: 'house', x: HOUSE.x + 0.2, z: HOUSE.z + 3.4, r: 1.6,
    label: () => S.min >= 18 * 60 ? 'Лечь спать' : 'Отдохнуть (спать можно с 18:00)', ok: () => S.min >= 18 * 60, act: () => sleep() });
  // фонарь у двери
  lantern = new THREE.PointLight(0xffb45c, 0, 9, 1.6); lantern.position.set(HOUSE.x + 1.4, 2.1, HOUSE.z + 3.1); scene.add(lantern);
  lanternGlow = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
  lanternGlow.position.copy(lantern.position); scene.add(lanternGlow);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.1, 6), new THREE.MeshStandardMaterial({ color: '#5a4029', roughness: 1 }));
  post.position.set(HOUSE.x + 1.4, 1.05, HOUSE.z + 3.25); post.castShadow = true; scene.add(post);
  make('Barrel', { h: 0.95, x: HOUSE.x - 2.2, z: HOUSE.z + 2.6 });
  make('Bench_2', { h: 0.45, x: HOUSE.x - 1.2, z: HOUSE.z + 3.3, r: 0 });
  make('Mill', { h: 8, x: -26, z: -22, r: 0.6 });
  // тропинки
  pathStrip([[HOUSE.x + 0.2, HOUSE.z + 3], [HOUSE.x + 1.5, -2], [-1, 1], [3, 3], [SHOP.x - 1, SHOP.z - 1]], 0.75);
  pathStrip([[-1, 1], [FIRE.x, FIRE.z - 1.5]], 0.6);
  pathStrip([[HOUSE.x + 1.5, -2], [WELL.x, WELL.z + 1.2]], 0.55);
  pathStrip([[3, 3], [PEN.x - 2, PEN.z + PEN.hd + 0.3], [PEN.x, PEN.z + PEN.hd - 0.5]], 0.6);
  pathStrip([[HOUSE.x + 1.5, -2], [CHOP.x + 1.2, CHOP.z]], 0.55);
  // колодец
  make('Well', { h: 2.3, x: WELL.x, z: WELL.z, r: 0.3 });
  colliders.push({ x: WELL.x, z: WELL.z, r: 1.1 }); avoid.push({ x: WELL.x, z: WELL.z, r: 2 });
  inter.push({ id: 'well', x: WELL.x, z: WELL.z + 1.4, r: 1.5,
    label: () => S.water >= S.canCap ? 'Лейка полная' : 'Набрать воды', ok: () => S.water < S.canCap,
    act: () => doAction('PickUp', 0.9, () => { S.water = S.canCap; sfx('water_1', 0.6); toast('Лейка полная'); updateBar(); }) });
  // лавка
  make('MarketStand_1', { h: 2.6, x: SHOP.x, z: SHOP.z, r: -Math.PI / 2 + 0.3 });
  make('Crate', { h: 0.6, x: SHOP.x - 1.6, z: SHOP.z + 0.8 }); make('Bags', { h: 0.45, x: SHOP.x + 1.4, z: SHOP.z + 1.2 });
  make('Cart', { h: 1.5, x: SHOP.x + 3, z: SHOP.z - 1.5, r: 0.9 });
  colliders.push({ x: SHOP.x, z: SHOP.z, r: 1.6 }, { x: SHOP.x + 3, z: SHOP.z - 1.5, r: 1.1 }); avoid.push({ x: SHOP.x + 1, z: SHOP.z, r: 3.4 });
  inter.push({ id: 'shop', x: SHOP.x - 1.2, z: SHOP.z + 1.8, r: 1.8, label: () => 'Лавка: купить и продать', ok: () => true, act: () => openShop() });
  // костёр и скамейки
  fireUnlit = make('Bonfire', { s: 1.7, x: FIRE.x, z: FIRE.z });
  fireMesh = make('Bonfire_Lit', { s: 1.7, x: FIRE.x, z: FIRE.z, shadow: false });
  make('Bench_1', { h: 0.55, x: FIRE.x, z: FIRE.z + 2, r: 0 }); make('Bench_1', { h: 0.55, x: FIRE.x - 2, z: FIRE.z + 0.2, r: Math.PI / 2 });
  make('WoodLog', { s: 0.3, x: FIRE.x + 2.1, z: FIRE.z - 0.3, r: 0.4 });
  fireLight = new THREE.PointLight(0xff9a3c, 0, 14, 1.5); fireLight.position.set(FIRE.x, 1, FIRE.z); scene.add(fireLight);
  colliders.push({ x: FIRE.x, z: FIRE.z, r: 0.7 }); avoid.push({ x: FIRE.x, z: FIRE.z, r: 3.2 });
  inter.push({ id: 'fire', x: FIRE.x, z: FIRE.z + 1.3, r: 1.7,
    label: () => S.fire ? 'Посидеть у костра' : (S.prod.wood > 0 ? 'Разжечь костёр (1 полено)' : 'Нужны дрова для костра'),
    ok: () => S.fire || S.prod.wood > 0,
    act: () => { if (!S.fire) { S.prod.wood--; S.fire = true; sfx('wood_drop', 0.7); done('fire'); updateBar(); toast('Костёр разгорелся'); } else sitDown(); } });
  {
    const g = new THREE.BufferGeometry(), n = 40, p = new Float32Array(n * 3); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    sparks = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffb050, size: 0.09, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sparks.userData.life = Array.from({ length: n }, () => Math.random()); scene.add(sparks);
  }
  // колода для дров
  make('WoodLog', { s: 0.32, x: CHOP.x - 1, z: CHOP.z - 1.2, r: 0.2 }); make('WoodLog', { s: 0.32, x: CHOP.x - 1.1, z: CHOP.z - 0.6, r: 0.1 });
  make('WoodLog', { s: 0.32, x: CHOP.x - 1.05, z: CHOP.z - 0.9, y: 0.32, r: 0.15 });
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.45, 0.55, 12), new THREE.MeshStandardMaterial({ color: '#7a5636', roughness: 1 }));
  stump.position.set(CHOP.x, 0.27, CHOP.z); stump.castShadow = stump.receiveShadow = true; scene.add(stump);
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16), new THREE.MeshStandardMaterial({ color: '#c9a575', roughness: 1 }));
  top.rotation.x = -Math.PI / 2; top.position.set(CHOP.x, 0.552, CHOP.z); scene.add(top);
  make('Axe', { h: 0.85, x: CHOP.x + 0.15, z: CHOP.z, y: 0.3, r: 0.4 });
  colliders.push({ x: CHOP.x - 0.4, z: CHOP.z - 0.5, r: 1.2 }); avoid.push({ x: CHOP.x - 0.5, z: CHOP.z - 0.5, r: 2.4 });
  inter.push({ id: 'chop', x: CHOP.x + 1.1, z: CHOP.z + 0.4, r: 1.5, label: () => 'Наколоть дров', ok: () => true,
    act: () => doAction('Punch', 0.75, () => { sfx('chop_' + (1 + (Math.random() * 3 | 0)), 0.8); S.chops++; if (S.chops % 2 === 0) { S.prod.wood++; popAt(CHOP.x, 1.2, CHOP.z, '+1 полено'); progress('wood'); updateBar(); } }) });
  // загон
  const fenceH = 0.9;
  const fenceLine = (ax, az, bx, bz, gate) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.round(len / 2.1), ang = Math.atan2(bz - az, bx - ax);
    for (let i = 0; i < n; i++) {
      if (gate && i === Math.floor(n / 2)) continue;
      const t0 = i / n, t1 = (i + 1) / n, cx = lerp(ax, bx, (t0 + t1) / 2), cz = lerp(az, bz, (t0 + t1) / 2);
      const f = make('Fence', { h: fenceH, x: cx, z: cz, r: -ang }); f.scale.x *= (len / n) / (T.Fence.sx * f.scale.y);
      segs.push({ ax: lerp(ax, bx, t0), az: lerp(az, bz, t0), bx: lerp(ax, bx, t1), bz: lerp(az, bz, t1) });
    }
  };
  const { x: px, z: pz, hw, hd } = PEN;
  fenceLine(px - hw, pz - hd, px + hw, pz - hd); fenceLine(px + hw, pz - hd, px + hw, pz + hd);
  fenceLine(px + hw, pz + hd, px - hw, pz + hd, true); fenceLine(px - hw, pz + hd, px - hw, pz - hd);
  avoid.push({ x: px, z: pz, hw: hw + 0.5, hd: hd + 0.5 });
  make('Stable', { h: 3.3, x: px + 2, z: pz - hd - 3.6, r: Math.PI });
  colliders.push({ x: px + 0.5, z: pz - hd - 3.6, r: 2.4 }, { x: px + 3.5, z: pz - hd - 3.6, r: 2.4 });
  make('Hay', { h: 0.9, x: px - hw + 1, z: pz - hd + 0.9 }); make('Hay', { h: 0.8, x: px - hw + 1.9, z: pz - hd + 0.8, r: 1 });
  // грядки
  const soilTex = makeSoilTexture();
  for (let i = 0; i < MAX_BEDS; i++) {
    const p = bedPos(i);
    const mat = new THREE.MeshStandardMaterial({ color: '#8a6440', map: soilTex, roughness: 1 }); soilMat.push(mat);
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.16, 1.45), mat); m.position.set(p.x, 0.07, p.z); m.receiveShadow = true; scene.add(m);
    const holder = new THREE.Group(); holder.position.set(p.x, 0.15, p.z); scene.add(holder);
    bedObjs.push({ soil: m, holder, key: '', sparkle: 0 });
    const idx = i;
    inter.push({ id: 'bed' + i, bed: idx, x: p.x, z: p.z, r: 1.05, label: () => bedLabel(idx), ok: () => bedOk(idx), act: () => bedAct(idx) });
  }
  avoid.push({ x: BEDS0.x + BEDS0.dx * 2, z: BEDS0.z + BEDS0.dz, hw: 5.2, hd: 3.9 });
  // знак-табличка у огорода
  // деревья, камни, кусты
  const trees = ['CommonTree_3', 'CommonTree_4', 'CommonTree_5'], pines = ['Pine_2', 'Pine_5'];
  let placed = 0, tries = 0;
  while (placed < 70 && tries++ < 2000) {
    const a = Math.random() * Math.PI * 2, r = rand(17, 52), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (inAvoid(x, z) || colliders.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 2.2)) continue;
    const pine = r > 30 ? Math.random() < 0.6 : Math.random() < 0.25;
    const name = pine ? pines[Math.random() * 2 | 0] : trees[Math.random() * 3 | 0];
    make(name, { h: pine ? rand(7, 10) : rand(5.5, 8), x, z, r: Math.random() * 6.28, y: r > 34 ? groundY(x, z) - 0.1 : 0 });
    colliders.push({ x, z, r: 0.6 }); placed++;
  }
  // пара деревьев поближе для уюта
  [[-15, -10], [4, -14], [-17, 11], [16, 8], [-12, 17]].forEach(([x, z], i) => { make(trees[i % 3], { h: rand(6, 7.5), x, z, r: i }); colliders.push({ x, z, r: 0.6 }); avoid.push({ x, z, r: 1.2 }); });
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * 6.28, r = rand(9, 40), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (inAvoid(x, z)) continue;
    const kind = Math.random();
    if (kind < 0.35) { make('Rock_Medium_' + (1 + (Math.random() * 3 | 0)), { h: rand(0.6, 1.6), x, z, r: Math.random() * 6, y: groundY(x, z) - 0.1 }); colliders.push({ x, z, r: 0.9 }); }
    else make(Math.random() < 0.5 ? 'Bush_Common' : 'Bush_Common_Flowers', { h: rand(0.9, 1.4), x, z, r: Math.random() * 6, y: groundY(x, z) });
  }
  // камушки-ступеньки к костру
  for (let i = 0; i < 5; i++) make('RockPath_Round_Small_' + (1 + i % 2), { s: 0.55, x: -1.5 - i * 0.35, z: 2 + i * 0.85, r: i, shadow: false });
  scatterInstanced('Grass_Common_Short', isTouch ? 450 : 900, 0.32, 0.55, 46);
  scatterInstanced('Grass_Wispy_Short', isTouch ? 200 : 400, 0.35, 0.6, 46);
  scatterInstanced('Flower_3_Group', 70, 0.35, 0.55, 30);
  scatterInstanced('Flower_4_Group', 60, 0.35, 0.6, 30);
  scatterInstanced('Clover_2', 140, 0.18, 0.3, 30);
  scatterInstanced('Mushroom_Common', 18, 0.18, 0.3, 40, true);
  scatterInstanced('Pebble_Round_1', 60, 0.05, 0.1, 30);
  buildFireflies(); buildRain(); buildWater();
}
function groundY(x, z) { const r = Math.hypot(x, z); return r > 34 ? Math.pow((r - 34) / 40, 1.6) * 9 * (0.6 + 0.4 * noise2(x * 1.7, z * 1.7)) : 0; }

function scatterInstanced(name, count, hMin, hMax, R, nearTrees) {
  const t = T[name]; if (!t) return;
  const tmp = new THREE.Object3D(), mats = [];
  for (let i = 0; i < count; i++) {
    let x, z, k = 0;
    do { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * R + 1; x = Math.cos(a) * r; z = Math.sin(a) * r; k++; } while (k < 20 && inAvoid(x, z));
    if (k >= 20) continue;
    const s = rand(hMin, hMax) / t.sy;
    tmp.position.set(x, groundY(x, z), z); tmp.rotation.set(0, Math.random() * 6.28, 0); tmp.scale.setScalar(s); tmp.updateMatrix();
    mats.push(tmp.matrix.clone());
  }
  t.obj.updateMatrixWorld(true);
  const off = new THREE.Matrix4().makeTranslation(-t.cx, -t.minY, -t.cz);
  t.obj.traverse(m => {
    if (!m.isMesh) return;
    const local = off.clone().multiply(m.matrixWorld);
    const mat = [].concat(m.material).map(x => { const c = x.clone(); if (c.alphaTest || /Grass|Flower|Clover/i.test(c.name)) addWind(c, 0.08, true); return c; });
    const im = new THREE.InstancedMesh(m.geometry, mat.length === 1 ? mat[0] : mat, mats.length);
    mats.forEach((M, i) => im.setMatrixAt(i, M.clone().multiply(local)));
    im.receiveShadow = true; im.castShadow = false; scene.add(im);
  });
  void nearTrees;
}
function makeSoilTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 5; i++) { const y = 12 + i * 26; const gr = g.createLinearGradient(0, y - 10, 0, y + 10); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(60,35,15,.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, y - 10, 128, 20); }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,25,10' : '255,240,220'},${Math.random() * 0.18})`; g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* --- светлячки, дождь, капли полива --- */
let flies, rain, drops;
function buildFireflies() {
  const n = 90, g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), base = [];
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = rand(6, 30); base.push([Math.cos(a) * r, rand(0.4, 2.2), Math.sin(a) * r, Math.random() * 6]); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  flies = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xd8ff7a, size: 0.13, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  flies.userData.base = base; scene.add(flies);
}
function buildRain() {
  const n = 2200, g = new THREE.BufferGeometry(), p = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) { const x = rand(-25, 25), y = rand(0, 22), z = rand(-25, 25); p.set([x, y, z, x + 0.05, y - 0.55, z], i * 6); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xb8c8d8, transparent: true, opacity: 0, depthWrite: false }));
  rain.frustumCulled = false; scene.add(rain);
}
function buildWater() {
  const n = 40, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  drops = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x7fc4ff, size: 0.08, transparent: true, opacity: 0.9, depthWrite: false }));
  drops.userData = { t: 9, v: Array.from({ length: n }, () => [0, 0, 0]), o: new THREE.Vector3() }; drops.visible = false; scene.add(drops);
}
function splash(x, z) {
  const d = drops.userData; d.t = 0; d.o.set(x, 0, z); drops.visible = true;
  const p = drops.geometry.attributes.position.array;
  for (let i = 0; i < d.v.length; i++) { p[i * 3] = x + rand(-0.4, 0.4); p[i * 3 + 1] = rand(1.1, 1.5); p[i * 3 + 2] = z + rand(-0.4, 0.4); d.v[i] = [rand(-0.4, 0.4), rand(-0.5, 0.5), rand(-0.4, 0.4)]; }
}

/* ---------------- грядки ---------------- */
function bedLabel(i) {
  if (i >= S.beds) return `Новая грядка — купить в лавке`;
  const b = S.bed[i];
  if (!b.c) { const id = S.sel; return (S.seeds[id] || 0) > 0 ? `Посадить: ${CROPS[id].name}` : 'Нет семян этого вида — купи в лавке'; }
  if (b.st >= 3) return `Собрать: ${CROPS[b.c].name}`;
  if (!b.w) return S.water > 0 ? 'Полить' : 'Лейка пуста — к колодцу';
  return `${CROPS[b.c].name} растёт…`;
}
function bedOk(i) {
  if (i >= S.beds) return false; const b = S.bed[i];
  if (!b.c) return (S.seeds[S.sel] || 0) > 0;
  if (b.st >= 3) return true;
  return !b.w && S.water > 0;
}
function bedAct(i) {
  const b = S.bed[i], p = bedPos(i);
  if (!b.c) return doAction('PickUp', 0.85, () => { S.seeds[S.sel]--; b.c = S.sel; b.st = 0; b.w = false; b.t = 0; sfx('dig_' + (1 + (Math.random() * 2 | 0)), 0.7); progress('plant'); refreshBed(i); updateBar(); });
  if (b.st >= 3) return doAction('PickUp', 0.85, () => {
    const id = b.c, n = (id === 'wheat' ? 2 : 1) * X.harvestMul(b); S.crops[id] = (S.crops[id] || 0) + n;
    b.c = null; b.st = 0; b.w = false; b.t = 0; sfx('pop_' + (1 + (Math.random() * 2 | 0)), 0.8);
    popAt(p.x, 1.3, p.z, `+${n} ${CROPS[id].name.toLowerCase()}`); flyProduce(id, p.x, p.z); progress('harvest'); refreshBed(i); updateBar();
  });
  if (!b.w) return doAction('PickUp', 0.8, () => { S.water--; b.w = true; X.watered(b); splash(p.x, p.z); sfx('water_2', 0.45); progress('water'); refreshBed(i); updateBar(); });
}
function refreshBed(i) {
  const o = bedObjs[i], b = S.bed[i]; const vis = i < S.beds;
  o.soil.visible = vis;
  const key = vis && b.c ? b.c + b.st : '';
  if (o.key !== key) {
    o.holder.clear(); o.key = key;
    if (key) { const m = make(CROPS[b.c].model + '_' + (b.st + 1), { s: 0.55, noAdd: true }); m.rotation.y = i * 1.3; o.holder.add(m); o.holder.userData.pop = 0; }
  }
  soilMat[i].color.set(b.w ? '#5a3e26' : '#8a6440');
  X.bedDeco(i);
}
function flyProduce(id, x, z) {
  const m = make(CROPS[id].model + '_Crop', { h: 0.35, x, z, y: 0.3, shadow: false });
  const t0 = performance.now();
  const step = () => { const t = (performance.now() - t0) / 900; if (t >= 1) { scene.remove(m); return; } m.position.y = 0.3 + Math.sin(t * Math.PI) * 1.3 + t * 0.5; m.rotation.y += 0.12; m.scale.setScalar(m.scale.x * (t > 0.7 ? 0.93 : 1)); requestAnimationFrame(step); };
  step();
}

/* ---------------- животные ---------------- */
function spawnAnimal(rec, idx) {
  const def = ANIMALS[rec.k]; const a = makeAnimated(rec.k, def.h);
  const x = PEN.x + rand(-PEN.hw + 1.2, PEN.hw - 1.2), z = PEN.z + rand(-PEN.hd + 1.2, PEN.hd - 1.2);
  a.g.position.set(x, 0, z); a.g.rotation.y = Math.random() * 6.28;
  play(a, 'Idle'); a.mixer.update(Math.random() * 5);
  const bs = A[rec.k].userData.box.getSize(new THREE.Vector3()).multiplyScalar(a.g.scale.x);
  const an = { rec, a, tx: x, tz: z, wait: rand(2, 6), idx, heart: 0, hold: 0, hw: bs.x / 2, hl: bs.z / 2 };
  animals.push(an);
  inter.push({ id: 'an' + idx, animal: an, get x() { return an.a.g.position.x; }, get z() { return an.a.g.position.z; }, r: def.h > 1.2 ? 1.8 : 1.4,
    label: () => animalLabel(an), ok: () => animalOk(an), act: () => animalAct(an) });
}
function animalLabel(an) {
  const d = ANIMALS[an.rec.k];
  if (!an.rec.fed && d.product) return S.feed > 0 || (S.crops.wheat || 0) > 0 ? `Покормить: ${d.name.toLowerCase()}` : `${d.name} голодная — нужен корм или пшеница`;
  if (d.product && an.rec.ready <= 0 && an.rec.fed === true) return `${d.verb}`;
  return `Погладить: ${d.name.toLowerCase()}`;
}
function animalOk(an) { const d = ANIMALS[an.rec.k]; if (!an.rec.fed && d.product) return S.feed > 0 || (S.crops.wheat || 0) > 0; return true; }
function animalAct(an) {
  const d = ANIMALS[an.rec.k], r = an.rec, g = an.a.g.position;
  if (!r.fed && d.product) return doAction('PickUp', 0.8, () => {
    if (S.feed > 0) S.feed--; else S.crops.wheat--;
    r.fed = true; r.ready = d.time; sfx('wood_drop', 0.35); popAt(g.x, 1.6, g.z, 'Ням'); progress('feed'); updateBar();
  });
  if (d.product && r.fed === true && r.ready <= 0) return doAction('PickUp', 0.9, () => {
    S.prod[d.product] = (S.prod[d.product] || 0) + 1; r.fed = 'done'; sfx('pop_1', 0.7);
    popAt(g.x, 1.6, g.z, `+1 ${PRODUCTS[d.product].name.toLowerCase()}`); progress('collect'); updateBar();
  });
  return doAction('Idle', 0.6, () => { an.heart = 1.2; popAt(g.x, 1.8, g.z, '♥'); r.petted = true; progress('pet'); });
}
function updateAnimals(dt, gdt) {
  for (const an of animals) {
    const { a, rec } = an; a.mixer.update(dt); groundAnimated(a);
    if (rec.fed === true && rec.ready > 0) rec.ready -= gdt;
    const g = a.g; const canWalk = !!a.acts.WalkSlow;
    an.wait -= dt;
    if (an.hold > 0) {   // с животным что-то делают: стоит спокойно, никуда не уходит
      an.hold -= dt; play(a, 'Idle'); an.tx = g.position.x; an.tz = g.position.z;
      continue;
    }
    const dx = an.tx - g.position.x, dz = an.tz - g.position.z, dist = Math.hypot(dx, dz);
    if (dist > 0.15 && canWalk) {
      play(a, 'WalkSlow'); a.acts.WalkSlow.timeScale = (a.acts.WalkSlow.getClip().userData || {}).speedK || 1; const sp = 0.55 * dt; g.position.x += dx / dist * sp; g.position.z += dz / dist * sp;
      const want = Math.atan2(dx, dz); g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * Math.min(1, dt * 3);
    } else {
      play(a, 'Idle');
      if (an.wait < 0) {
        an.wait = rand(5, 14);
        if (canWalk) { an.tx = PEN.x + rand(-PEN.hw + 1.3, PEN.hw - 1.3); an.tz = PEN.z + rand(-PEN.hd + 1.3, PEN.hd - 1.3); }
        else { g.rotation.y += rand(-1.2, 1.2); }
      }
    }
  }
}

/* ---------------- игрок ---------------- */
let P = null;          // {a: персонаж из character.js, g}
const input = { x: 0, z: 0 };
const keys = new Set();
let busy = 0, busyFn = null, sitting = false, camYaw = 0.6, camDist = 10.5, camPitch = 0.5, firstPerson = false, fpPitch = -0.15;
const PROTO = {};      // загруженные шаблоны персонажей
async function ensureProto(id) { return PROTO[id] || (PROTO[id] = await CH.loadTemplate(id)); }
function makePlayer() {
  S.look = CH.normLook(S.look, S.who); S.who = CH.templateOf(S.look.t).sex === 'm' ? 'farmer2' : 'farmer';
  const a = CH.createCharacter(PROTO[S.look.t], S.look); scene.add(a.g);
  a.g.position.set(HOUSE.x + 1, 0, HOUSE.z + 4.6); a.g.rotation.y = 0.3;
  CH.setPlayer(a);
  P = { a, g: a.g, vel: 0, approach: null };
}
// что делаем: по старому имени клипа и по цели (грядка, животное, колодец…)
function actionKind(anim, t) {
  if (CH.ACTIONS[anim] && !CH.ACTIONS[anim].special) return anim;
  if (t && t.bed !== undefined) { const b = S.bed[t.bed]; return !b.c ? 'plant' : b.st >= 3 ? 'harvest' : 'water'; }
  if (t && t.animal) { const r = t.animal.rec, d = ANIMALS[r.k]; if (anim === 'Idle' || !d.product) return 'pet'; if (!r.fed) return 'feed'; return r.k === 'cow' ? 'milk' : 'collect'; }
  if (t && t.id === 'well') return 'fill';
  return CH.kindFromOld(anim);
}
// куда встать и куда смотреть, чтобы работать у края вещи, а не стоять на ней.
// Другие модули могут задать у точки взаимодействия: spot(px,pz) -> {x,z,fx,fz}, или face:{x,z} + stand (радиус)
function standSpot(t, kind) {
  const px = P.g.position.x, pz = P.g.position.z;
  if (t.spot) return t.spot(px, pz);
  if (t.bed !== undefined) {
    const c = bedPos(t.bed), h = 0.725, m = 0.32, dx = px - c.x, dz = pz - c.z;
    if (Math.abs(dx) > Math.abs(dz)) return { x: c.x + Math.sign(dx || 1) * (h + m), z: c.z + clamp(dz, -h * 0.5, h * 0.5), fx: c.x, fz: c.z };
    return { x: c.x + clamp(dx, -h * 0.5, h * 0.5), z: c.z + Math.sign(dz || 1) * (h + m), fx: c.x, fz: c.z };
  }
  if (t.animal) {   // по эллипсу вокруг животного: сбоку ближе, спереди и сзади дальше
    const an = t.animal, g = an.a.g, ry = g.rotation.y, dx = px - g.position.x, dz = pz - g.position.z;
    let lx = dx * Math.cos(ry) - dz * Math.sin(ry), lz = dx * Math.sin(ry) + dz * Math.cos(ry);
    if (kind === 'feed') { lx = Math.sign(lx || 1) * 0.45; lz = 1; }            // кормим у морды
    else if (kind === 'milk' || kind === 'collect') { lx = Math.sign(lx || 1); lz = Math.sign(lz || 1) * 0.12; }   // доим сбоку, у вымени
    const l = Math.hypot(lx, lz) || 1;
    const a = an.hw + 0.38, b = an.hl + 0.3, ux = lx / l, uz = lz / l, r = 1 / Math.sqrt((ux / a) ** 2 + (uz / b) ** 2);
    const wx = ux * Math.cos(ry) + uz * Math.sin(ry), wz = -ux * Math.sin(ry) + uz * Math.cos(ry);
    const s = { x: g.position.x + wx * r, z: g.position.z + wz * r }; collide(s);
    return { x: s.x, z: s.z, fx: g.position.x, fz: g.position.z };
  }
  if (t.face && t.stand) {
    const dx = px - t.face.x, dz = pz - t.face.z, l = Math.hypot(dx, dz) || 1;
    const s = { x: t.face.x + dx / l * t.stand, z: t.face.z + dz / l * t.stand }; collide(s);
    return { x: s.x, z: s.z, fx: t.face.x, fz: t.face.z };
  }
  return null;
}
function doAction(anim, dur, fn) {
  if (busy > 0 || P.approach || sitting || CH.playerMode() === 'lie') return;
  const t = currentTarget, kind = actionKind(anim, t);
  if (t && t.animal) t.animal.hold = 6;
  const sp = t ? standSpot(t, kind) : null;
  const go = () => startAction(kind, dur, fn, t, sp);
  P.focus = sp ? { x: sp.fx, z: sp.fz } : t ? { x: t.x, z: t.z } : null;
  if (sp && Math.hypot(sp.x - P.g.position.x, sp.z - P.g.position.z) > 0.08) P.approach = { x: sp.x, z: sp.z, t: 0, then: go };
  else go();
}
function startAction(kind, dur, fn, t, sp) {
  const f = sp ? { x: sp.fx, z: sp.fz } : t ? { x: t.x, z: t.z } : null;
  // топор берём из колоды: пока рубим, тот, что воткнут, прячем
  const hidden = [];
  if (kind === 'chop' && f) scene.traverse(o => { const c = o.children && o.children[0]; if (o.isGroup && o.visible && c && /^Axe/.test(c.name) && Math.hypot(o.position.x - f.x, o.position.z - f.z) < 1.6) { o.visible = false; hidden.push(o); } });
  P.focus = f;
  const D = CH.playAction(kind, { face: f, onDone: () => hidden.forEach(o => { o.visible = true; }) });
  if (!D) { busy = dur; busyFn = fn; P.fnAt = dur * 0.45; return; }
  busy = D; busyFn = fn; P.fnAt = D * (1 - (CH.ACTIONS[kind].hit ?? 0.5));
  if (t && t.animal) t.animal.hold = D + 0.8;
}
// у вещей с точкой взаимодействия сбоку задаём, куда смотреть и на каком расстоянии от центра стоять
function annotateInter() {
  for (const it of inter) {
    if (it.id === 'well' && !it.face) { it.face = { x: WELL.x, z: WELL.z }; it.stand = 1.6; }
    if (it.id === 'chop' && !it.face) { it.face = { x: CHOP.x, z: CHOP.z }; it.stand = 0.95; }
  }
}
// скамейка: высота сиденья, его середина и куда смотрит сидящий (от спинки) — по вершинам модели
function benchSeat(o) {
  if (o.userData.seat) return o.userData.seat;
  o.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(o.matrixWorld).invert(), v = new THREE.Vector3(), pts = [], sc = o.scale.x;
  o.traverse(m => { if (m.isMesh) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv).multiplyScalar(sc); pts.push([v.x, v.y, v.z]); } } });
  const top = Math.max(...pts.map(p => p[1])), hist = {};
  for (const p of pts) if (p[1] > top * 0.35 && p[1] < top * 0.85) { const k = Math.round(p[1] * 100); hist[k] = (hist[k] || 0) + 1; }
  const best = Object.entries(hist).sort((a, b) => b[1] - a[1])[0];
  const seatY = best ? best[0] / 100 : top;
  const back = pts.filter(p => p[1] > seatY + 0.07), backZ = back.length > 8 ? back.reduce((a, p) => a + p[2], 0) / back.length : 0;
  const seatPts = pts.filter(p => Math.abs(p[1] - seatY) < 0.015 && (!back.length || Math.abs(p[2] - backZ) > 0.08));
  const cz = seatPts.length ? seatPts.reduce((a, p) => a + p[2], 0) / seatPts.length : 0;
  const dir = back.length > 8 ? (backZ > cz ? -1 : 1) : 0;      // -1: смотрит в -z модели
  return (o.userData.seat = { seatY, cz, dir });
}
// скамейки у костра: где сиденье и куда смотреть (вперёд от спинки; без спинки — на огонь)
function fireSeats() {
  const list = [];
  scene.traverse(o => {
    const c = o.children && o.children[0];
    if (o.isGroup && c && /^Bench/.test(c.name) && Math.hypot(o.position.x - FIRE.x, o.position.z - FIRE.z) < 4.5) {
      const b = benchSeat(o), ry = o.rotation.y, sn = Math.sin(ry), cs = Math.cos(ry);
      const x = o.position.x + b.cz * sn, z = o.position.z + b.cz * cs;
      const toFire = Math.atan2(FIRE.x - x, FIRE.z - z);
      const rot = b.dir ? ry + (b.dir < 0 ? Math.PI : 0) : toFire;
      const facesFire = Math.cos(rot - toFire) > 0.3;
      list.push({ x, z, y: o.position.y + b.seatY, rot, facesFire });
    }
  });
  return list;
}
function sitDown() {
  const seats = fireSeats(), px = P.g.position.x, pz = P.g.position.z;
  if (!seats.length) return;
  const score = st => Math.hypot(st.x - px, st.z - pz) + (st.facesFire ? 0 : 6);   // сначала скамейки лицом к огню
  const seat = seats.reduce((a, b) => score(a) <= score(b) ? a : b);
  const st = CH.seatStandPoint(seat);
  P.approach = { x: st.x, z: st.z, t: 0, rot: seat.rot, then: () => {
    const D = CH.sitOn(seat); sitting = true; busy = D; busyFn = null;
    toast('Время у костра течёт быстрее. Двинься, чтобы встать'); done('sit');
  } };
}
function standUp() { const D = CH.standUp(); sitting = false; busy = D; busyFn = null; }
// анимации новых занятий (пруд, сад, дары леса, дом) — через систему действий героя
function actAnim(kind, dur, fn) {
  if (!dur) { if (kind === 'fish_wait' || kind === 'fish_reel') CH.playAction(kind, { loop: true }); else if (CH.stopAction) CH.stopAction(); return 0; }
  if (busy > 0 || P.approach || sitting || CH.playerMode() === 'lie') return 0;
  if (/^fish|cheer/.test(kind)) { startAction(kind, dur, fn, null, null); return busy; }
  const t = currentTarget, sp = t ? standSpot(t, kind) : null;
  const go = () => startAction(kind, dur, fn, t, sp);
  P.focus = sp ? { x: sp.fx, z: sp.fz } : t ? { x: t.x, z: t.z } : null;
  if (sp && Math.hypot(sp.x - P.g.position.x, sp.z - P.g.position.z) > 0.08) P.approach = { x: sp.x, z: sp.z, t: 0, then: go };
  else go();
  return dur;
}
function collide(p) {
  for (const c of colliders) { const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), r = c.r + 0.35; if (d < r && d > 1e-4) { p.x = c.x + dx / d * r; p.z = c.z + dz / d * r; } }
  for (const s of segs) {
    const vx = s.bx - s.ax, vz = s.bz - s.az, l2 = vx * vx + vz * vz; let t = ((p.x - s.ax) * vx + (p.z - s.az) * vz) / l2; t = clamp(t, 0, 1);
    const qx = s.ax + vx * t, qz = s.az + vz * t, dx = p.x - qx, dz = p.z - qz, d = Math.hypot(dx, dz);
    if (d < 0.4 && d > 1e-4) { p.x = qx + dx / d * 0.4; p.z = qz + dz / d * 0.4; }
  }
  const r = Math.hypot(p.x, p.z); if (r > 30) { p.x *= 30 / r; p.z *= 30 / r; }
}
// высота того, на чём стоим: грядка чуть выше земли
function surfaceY(x, z) {
  for (let i = 0; i < S.beds; i++) { const b = bedPos(i); if (Math.abs(x - b.x) < 0.7 && Math.abs(z - b.z) < 0.7) return 0.15; }
  return 0;
}
const turnTo = (g, want, k) => { g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * Math.min(1, k); };
function updatePlayer(dt) {
  CH.updatePlayer(dt);
  if (busy > 0) {
    busy -= dt;
    if (busyFn && busy < P.fnAt) { const f = busyFn; busyFn = null; f(); }
    if (busy <= 0) busy = 0;
    return;
  }
  if (X.holdsPlayer()) return;   // рыбалка: стоим на мостках
  let ix = input.x, iz = input.z;
  if (keys.has('KeyW') || keys.has('ArrowUp')) iz -= 1; if (keys.has('KeyS') || keys.has('ArrowDown')) iz += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1; if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
  const m = Math.min(1, Math.hypot(ix, iz));
  if (CH.playerMode() === 'lie') return;
  if (sitting) { if (m > 0.2) standUp(); return; }
  // подходим к вещи сами, потом поворачиваемся и делаем
  if (P.approach) {
    const ap = P.approach;
    if (m > 0.2) P.approach = null;
    else {
      ap.t += dt;
      const dx = ap.x - P.g.position.x, dz = ap.z - P.g.position.z, d = Math.hypot(dx, dz);
      if (d < 0.05 || ap.t > 1.8) {
        if (ap.rot != null && Math.abs(Math.atan2(Math.sin(ap.rot - P.g.rotation.y), Math.cos(ap.rot - P.g.rotation.y))) > 0.08 && ap.t < 2.4) { turnTo(P.g, ap.rot, dt * 10); CH.locomote(0, dt); return; }
        P.approach = null; ap.then(); return;
      }
      const sp = Math.min(1.9, d / dt), ox = P.g.position.x, oz = P.g.position.z;
      const p = { x: ox + dx / d * sp * dt, z: oz + dz / d * sp * dt }; collide(p);
      P.g.position.x = p.x; P.g.position.z = p.z;
      if (d > 0.15) turnTo(P.g, Math.atan2(dx, dz), dt * 10);
      CH.locomote(Math.hypot(p.x - ox, p.z - oz) / dt, dt);
      return;
    }
  }
  let v = 0;
  if (m > 0.1) {
    if (CH.playerMode() === 'action') CH.stopAction();   // зацикленное действие (удочка) прерываем ходьбой
    // ввод относительно камеры: вперёд = от камеры к игроку
    const sy = Math.sin(camYaw), cy = Math.cos(camYaw);
    const wx = sy * iz + cy * ix, wz = cy * iz - sy * ix;
    const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || m > 0.95 && isTouch;
    const sp = (run ? 4.6 : 3.1) * m;
    const len = Math.hypot(wx, wz) || 1;
    const ox = P.g.position.x, oz = P.g.position.z;
    const p = { x: ox + wx / len * sp * dt, z: oz + wz / len * sp * dt }; collide(p);
    P.g.position.x = p.x; P.g.position.z = p.z;
    if (!firstPerson) turnTo(P.g, Math.atan2(wx, wz), dt * 12);
    v = Math.hypot(p.x - ox, p.z - oz) / dt;
  }
  if (firstPerson && CH.playerMode() === 'loco') turnTo(P.g, camYaw + Math.PI, dt * 14);
  P.vel += (v - P.vel) * Math.min(1, dt * 14);
  if (CH.playerMode() === 'loco') { CH.locomote(P.vel < 0.15 && m < 0.1 ? 0 : P.vel, dt); P.g.position.y += (surfaceY(P.g.position.x, P.g.position.z) - P.g.position.y) * Math.min(1, dt * 14); }
}

/* ---------------- взаимодействие ---------------- */
let currentTarget = null;
function findTarget() {
  if (!P || sitting) return null;
  const px = P.g.position.x, pz = P.g.position.z, fx = Math.sin(P.g.rotation.y), fz = Math.cos(P.g.rotation.y);
  let best = null, bd = 1e9;
  for (const it of inter) {
    if (it.bed !== undefined && it.bed >= S.beds) continue;
    const dx = it.x - px, dz = it.z - pz, d = Math.hypot(dx, dz);
    if (d > it.r + 0.6) continue;
    const facing = d > 0.3 ? (dx * fx + dz * fz) / d : 1;
    const score = d - facing * 0.5;
    if (score < bd) { bd = score; best = it; }
  }
  return best;
}
function act() { if (X.onAct()) return; if (busy > 0 || !P || P.approach) return; if (sitting) { standUp(); return; } const t = currentTarget; if (!t) return; if (!t.ok()) { sfx('click', 0.3); toast(t.label()); return; } t.act(); }

/* ---------------- время, погода, свет ---------------- */
const C = (h) => new THREE.Color(h);
const PAL = {
  day:   { top: C('#4f9fe3'), hor: C('#cfe7f3'), sun: C('#fff1d9'), hemiS: C('#cfe6ff'), hemiG: C('#5b6b3a') },
  dusk:  { top: C('#3b4d8a'), hor: C('#f2a96a'), sun: C('#ffb36b'), hemiS: C('#f5c49a'), hemiG: C('#4a4030') },
  night: { top: C('#060a1c'), hor: C('#1b2443'), sun: C('#8fa7ff'), hemiS: C('#2b3a6e'), hemiG: C('#151a14') },
};
const tmpA = new THREE.Color(), tmpB = new THREE.Color();
function mix3(key, d, n) { tmpA.copy(PAL.night[key]).lerp(PAL.dusk[key], d); return tmpB.copy(tmpA).lerp(PAL.day[key], n).clone(); }
let dayF = 1;
function updateLight(hOverride) {
  const h = hOverride ?? S.min / 60;
  const ang = Math.PI * (h - 5) / 15, elev = Math.sin(ang);
  dayF = smooth(-0.05, 0.3, elev);
  const duskF = smooth(-0.25, 0.05, elev);
  const rainK = S.rain > 0 ? 0.55 : 0;
  const top = mix3('top', duskF, dayF), hor = mix3('hor', duskF, dayF), sc = mix3('sun', duskF, dayF);
  if (rainK) { const grey = new THREE.Color('#8e979e').multiplyScalar(0.35 + 0.65 * dayF); top.lerp(grey, rainK); hor.lerp(grey, rainK); }
  skyU.top.value.copy(top); skyU.hor.value.copy(hor); skyU.sunCol.value.copy(sc).multiplyScalar(dayF * (1 - rainK));
  scene.fog.color.copy(hor); scene.fog.near = rainK ? 20 : 38; scene.fog.far = rainK ? 70 : 95;
  const sd = elev > -0.05 ? new THREE.Vector3(Math.cos(ang) * 0.9, Math.max(elev, 0.12), 0.45) : new THREE.Vector3(-0.4, 0.8, 0.35);
  sd.normalize(); skyU.sunDir.value.copy(sd);
  const center = P ? P.g.position : new THREE.Vector3();
  sun.position.copy(center).addScaledVector(sd, 50); sun.target.position.copy(center);
  sun.color.copy(sc); sun.intensity = (dayF * 2.6 + (1 - dayF) * 0.32) * (1 - rainK * 0.6);
  hemi.color.copy(mix3('hemiS', duskF, dayF)); hemi.groundColor.copy(mix3('hemiG', duskF, dayF)); hemi.intensity = 0.35 + dayF * 0.85;
  renderer.toneMappingExposure = 0.95 + (1 - dayF) * 0.35;
  stars.material.opacity = (1 - dayF) * (1 - rainK) * 0.9;
  const night = 1 - dayF;
  lantern.intensity = night * 9; lanternGlow.material.color.setRGB(1, 0.75, 0.4).multiplyScalar(0.4 + night * 0.8);
  flies.material.opacity = smooth(0.4, 0.9, night) * (1 - rainK) * 0.95;
}
function clockStr() { const m = Math.floor(S.min) % (24 * 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60 / 10) * 10).padStart(2, '0'); }

/* ---------------- дела на день ---------------- */
const TASKS = {
  water:   { t: n => `Полить грядки (${n})`, n: () => 3 + (Math.random() * 3 | 0) },
  plant:   { t: n => `Посадить семена (${n})`, n: () => 2 + (Math.random() * 3 | 0) },
  harvest: { t: n => `Собрать урожай (${n})`, n: () => 2 + (Math.random() * 3 | 0) },
  feed:    { t: n => n > 1 ? `Покормить животных (${n})` : 'Покормить животных', n: () => Math.max(1, S.animals.filter(a => ANIMALS[a.k].product).length) },
  collect: { t: () => 'Забрать продукцию у животных', n: () => 1 },
  wood:    { t: n => `Наколоть дров (${n})`, n: () => 2 + (Math.random() * 2 | 0) },
  sell:    { t: () => 'Отвезти товар в лавку', n: () => 1 },
  fire:    { t: () => 'Разжечь вечерний костёр', n: () => 1 },
  pet:     { t: () => 'Погладить животных', n: () => 1 },
  sit:     { t: () => 'Посидеть у костра', n: () => 1 },
};
function newTasks() {
  const pool = ['water', 'plant', 'harvest', 'wood', 'sell', 'pet', ...X.taskPool()];
  if (S.animals.some(a => ANIMALS[a.k].product)) pool.push('feed', 'collect');
  const pick = new Set(['water']);
  if (S.day === 1) { pick.add('plant'); pick.add('wood'); pick.add('fire'); }
  while (pick.size < 4) pick.add(pool[Math.random() * pool.length | 0]);
  if (Math.random() < 0.5 && !pick.has('fire')) pick.add('sit');
  S.tasks = [...pick].map(k => { const n = TASKS[k].n(); return { k, n, c: 0, text: TASKS[k].t(n) }; });
}
function progress(k, add = 1) {
  const t = S.tasks.find(x => x.k === k && x.c < x.n); if (!t) return;
  t.c = Math.min(t.n, t.c + add);
  if (t.c >= t.n) { S.coins += 10; S.earned += 10; sfx('coins', 0.5); toast(`Дело сделано: ${t.text} · +10 монет`); }
  renderTasks();
}
const done = k => progress(k, 99);
function renderTasks() {
  const ok = S.tasks.filter(t => t.c >= t.n).length;
  $('tasksN').textContent = `${ok}/${S.tasks.length}`;
  $('taskList').innerHTML = S.tasks.map(t => `<li class="${t.c >= t.n ? 'ok' : ''}"><i></i><span>${t.text}${t.n > 1 && t.c < t.n ? ` · ${t.c}/${t.n}` : ''}</span></li>`).join('');
}
$('tasksH').onclick = () => $('tasks').classList.toggle('min');

/* ---------------- сон, новый день ---------------- */
function sleep() {
  const fade = $('fade'); fade.style.opacity = '1'; busy = 2.2; busyFn = null;
  setTimeout(() => {
    const ok = S.tasks.filter(t => t.c >= t.n).length, earned = S.earned;
    S.day++; S.totalDays++; S.min = DAY_START; S.fire = false; S.earned = 0;
    for (const b of S.bed) { if (b.c && b.w && b.st < 3) { b.st++; b.w = X.stageUp(b); b.t = 0; } else b.w = false; }
    for (const a of S.animals) { a.fed = false; a.ready = 0; a.petted = false; }
    S.rain = Math.random() < 0.28 ? rand(90, 200) : 0;
    const note = X.newDay();
    newTasks(); renderTasks(); for (let i = 0; i < MAX_BEDS; i++) refreshBed(i);
    P.g.position.set(HOUSE.x + 1, 0, HOUSE.z + 4.6); P.g.rotation.y = 0.3; sitting = false; P.approach = null; CH.setPlayer(P.a);
    save(); updateBar(); updateHud();
    fade.style.opacity = '0';
    info(`Утро, день ${S.day}`, `<p>Вчера сделано дел: ${ok}. Заработано: ${coinsW(earned)}.</p><p>Политые грядки за ночь подросли.${S.rain ? ' Сегодня будет дождь: он польёт грядки сам.' : ''}${note}</p>`);
  }, 900);
}

/* ---------------- лавка ---------------- */
let shopTab = 'sell';
function openShop() { $('shop').classList.add('show'); renderShop(); sfx('door', 0.4); }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.modal').classList.remove('show'));
$('shopTabs').onclick = e => { const t = e.target.dataset.t; if (!t) return; shopTab = t; [...$('shopTabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === t)); renderShop(); };
function sellValue() {
  let v = 0; for (const id in S.crops) v += (S.crops[id] || 0) * CROPS[id].sell;
  for (const id in S.prod) v += (S.prod[id] || 0) * PRODUCTS[id].sell; return v;
}
function row(name, sub, btn, dis, fn) { return { html: `<div class="row"><div class="n"><b>${name}</b><small>${sub}</small></div><button class="btn${dis ? '' : ' honey'}" ${dis ? 'disabled' : ''} data-fn="${fn}">${btn}</button></div>` }; }
const shopFns = {};
function renderShop() {
  const body = $('shopBody'); const rows = []; let k = 0; const reg = (fn) => { const id = 'f' + (k++); shopFns[id] = fn; return id; };
  if (shopTab === 'sell') {
    const items = [];
    for (const id in S.crops) if (S.crops[id] > 0) items.push([CROPS[id].name, S.crops[id], CROPS[id].sell, () => { S.crops[id] = 0; }]);
    for (const id in S.prod) if (S.prod[id] > 0) items.push([PRODUCTS[id].name, S.prod[id], PRODUCTS[id].sell, () => { S.prod[id] = 0; }]);
    if (!items.length) rows.push({ html: '<p>Пока нечего продать. Урожай, молоко, шерсть, дрова, рыбу, фрукты, грибы и ягоды принимают здесь.</p>' });
    items.forEach(([n, c, p, clear]) => rows.push(row(`${n} × ${c}`, `по ${coinsW(p)}`, `+${c * p}`, false, reg(() => { S.coins += c * p; S.earned += c * p; clear(); sfx('coins', 0.6); progress('sell'); }))));
    if (items.length > 1) rows.push(row('Продать всё', '', `+${sellValue()}`, false, reg(() => { const v = sellValue(); S.coins += v; S.earned += v; S.crops = {}; S.prod = { wood: 0 }; sfx('coins', 0.6); progress('sell'); })));
  } else if (shopTab === 'seeds') {
    rows.push({ html: '<p>Пакетик — 1 грядка. Полить можно раз в стадию; спелое собирай.</p>' });
    for (const id of CROP_IDS) { const c = CROPS[id]; rows.push(row(`${c.name} <small style="font-weight:600;color:#6c7560">есть ${S.seeds[id] || 0}</small>`, `продаётся по ${c.sell} · растёт ${Math.round(c.grow * 3 / 60 * 10) / 10} мин`, `${c.seed} ×1`, S.coins < c.seed, reg(() => { S.coins -= c.seed; S.seeds[id] = (S.seeds[id] || 0) + 1; sfx('click', 0.4); }))); }
  } else if (shopTab === 'farm') {
    if (S.beds < MAX_BEDS) { const pr = BED_PRICES[S.beds]; rows.push(row('Ещё одна грядка', `сейчас ${S.beds} из ${MAX_BEDS}`, `${pr}`, S.coins < pr, reg(() => { S.coins -= pr; S.beds++; refreshBed(S.beds - 1); sfx('dig_1', 0.6); }))); }
    rows.push(row('Сено ×5', `корм для животных, есть ${S.feed}`, '12', S.coins < 12, reg(() => { S.coins -= 12; S.feed += 5; sfx('wood_drop', 0.5); })));
    if (S.canCap < 20) { const pr = S.canCap < 14 ? 70 : 160; rows.push(row('Лейка побольше', `${S.canCap} → ${S.canCap < 14 ? 14 : 20} поливов`, `${pr}`, S.coins < pr, reg(() => { S.coins -= pr; S.canCap = S.canCap < 14 ? 14 : 20; S.water = S.canCap; }))); }
    for (const k in ANIMALS) { const d = ANIMALS[k], have = S.animals.filter(a => a.k === k).length; if (have >= 3) continue; rows.push(row(d.name, d.product ? `даёт: ${PRODUCTS[d.product].name.toLowerCase()} · есть ${have}` : `просто радует · есть ${have}`, `${d.price}`, S.coins < d.price || S.animals.length >= 8, reg(() => { S.coins -= d.price; const rec = { k, fed: false, ready: 0, petted: false }; S.animals.push(rec); spawnAnimal(rec, S.animals.length - 1); sfx('coins', 0.5); toast(`${d.name} уже в загоне`); }))); }
  }
  X.shopRows(shopTab, rows, row, reg);
  body.innerHTML = rows.map(r => r.html).join('');
  body.querySelectorAll('[data-fn]').forEach(b => b.onclick = () => { shopFns[b.dataset.fn](); updateBar(); updateHud(); renderShop(); save(); });
}
function info(title, html) { $('infoT').textContent = title; $('infoB').innerHTML = html; $('info').classList.add('show'); }
$('infoOk').onclick = () => $('info').classList.remove('show');


/* ---------------- HUD ---------------- */
function updateHud() { $('time').textContent = clockStr(); $('day').textContent = `День ${S.day}`; $('coins').textContent = coinsW(S.coins); }
function updateBar() {
  const bar = $('bar'); let h = '';
  CROP_IDS.forEach((id, i) => { const n = S.seeds[id] || 0; if (!n && S.sel !== id) return; h += `<button class="chip${S.sel === id ? ' sel' : ''}" data-s="${id}"><span class="dot" style="background:${CROPS[id].color}"></span>${CROPS[id].name} <small>${n}</small>${isTouch ? '' : `<small>${i + 1}</small>`}</button>`; });
  h += `<div class="chip static">Лейка <span class="can"><b style="width:${S.water / S.canCap * 100}%"></b></span><small>${S.water}</small></div>`;
  h += `<div class="chip static">Дрова <small>${S.prod.wood || 0}</small></div>`;
  if (S.feed) h += `<div class="chip static">Сено <small>${S.feed}</small></div>`;
  h += X.barChips();
  const goods = Object.values(S.crops).reduce((a, b) => a + b, 0) + Object.keys(S.prod).reduce((a, k) => a + (k !== 'wood' && PRODUCTS[k] ? S.prod[k] || 0 : 0), 0);
  if (goods) h += `<div class="chip static">В корзине <small>${goods}</small></div>`;
  bar.innerHTML = h;
  bar.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { S.sel = b.dataset.s; sfx('click', 0.3); updateBar(); });
}
function toast(t) {
  const el = document.createElement('div'); el.className = 'card toast'; el.textContent = t; $('toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .5s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 500); }, 2600);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
}
const pops = [];
function popAt(x, y, z, text) { const el = document.createElement('div'); el.className = 'pop'; el.textContent = text; $('ui').appendChild(el); pops.push({ el, p: new THREE.Vector3(x, y, z), t: 0 }); }
function updatePops(dt) {
  for (let i = pops.length - 1; i >= 0; i--) {
    const o = pops[i]; o.t += dt; if (o.t > 1.4) { o.el.remove(); pops.splice(i, 1); continue; }
    const v = o.p.clone(); v.y += o.t * 0.8; v.project(camera);
    o.el.style.left = (v.x * 0.5 + 0.5) * innerWidth + 'px'; o.el.style.top = (-v.y * 0.5 + 0.5) * innerHeight + 'px'; o.el.style.opacity = String(1 - Math.max(0, o.t - 0.9) / 0.5);
  }
}
let lastPrompt = '';
function updatePrompt() {
  const t = currentTarget; const pr = $('prompt'), ab = $('act');
  let label = sitting ? 'Встать' : t ? t.label() : '';
  const ok = sitting || (t && t.ok());
  const key = label + ok + isTouch;
  if (key === lastPrompt) return; lastPrompt = key;
  if (isTouch) { pr.style.display = 'none'; ab.style.display = label ? 'block' : 'none'; ab.textContent = label; ab.classList.toggle('dis', !ok); }
  else { ab.style.display = 'none'; pr.style.display = label ? 'block' : 'none'; pr.innerHTML = label ? `<kbd>E</kbd>${label}` : ''; pr.classList.toggle('dis', !ok); }
}

/* ---------------- звук ---------------- */
let master, sfxG, musG, ambG, loops = {}, musicOn = true, soundOn = true, musVol = 0.7, sfxVol = 0.9;
try { const o = JSON.parse(localStorage.getItem(KEY + '-audio') || '{}'); musicOn = o.m !== false; soundOn = o.s !== false; if (o.mv != null) musVol = o.mv; if (o.sv != null) sfxVol = o.sv; } catch (e) {}
function applyVol() {
  if (!actx) return; const t = actx.currentTime;
  musG.gain.setTargetAtTime(musicOn ? musVol * 0.6 : 0, t, 0.2);
  sfxG.gain.setTargetAtTime(soundOn ? sfxVol : 0, t, 0.1); ambG.gain.setTargetAtTime(soundOn ? sfxVol : 0, t, 0.2);
}
function initAudio() {
  actx = new (window.AudioContext || window.webkitAudioContext)();
  master = actx.createGain(); master.connect(actx.destination);
  sfxG = actx.createGain(); musG = actx.createGain(); ambG = actx.createGain();
  sfxG.gain.value = soundOn ? sfxVol : 0; ambG.gain.value = soundOn ? sfxVol : 0; musG.gain.value = musicOn ? musVol * 0.6 : 0;
  sfxG.connect(master); musG.connect(master); ambG.connect(master);
}
function sfx(name, vol = 1) {
  const b = SND[name]; if (!b || !actx) return;
  const s = actx.createBufferSource(), g = actx.createGain(); s.buffer = b; s.playbackRate.value = rand(0.94, 1.06); g.gain.value = vol;
  s.connect(g); g.connect(sfxG); s.start();
}
function loop(name, vol) {
  const b = SND[name]; if (!b) return null;
  const s = actx.createBufferSource(), g = actx.createGain(); s.buffer = b; s.loop = true; g.gain.value = vol; s.connect(g); g.connect(ambG); s.start();
  return g;
}
let musIdx = 0, musWait = 25;
function updateMusic(dt) {
  if (!actx || loops.musPlaying || !loops.day) return;
  musWait -= dt; if (musWait > 0) return;
  const name = ['music_1', 'music_2'][musIdx++ % 2], b = SND[name]; if (!b) return;
  const s = actx.createBufferSource(); s.buffer = b; s.connect(musG); s.start(); loops.musPlaying = true;
  s.onended = () => { loops.musPlaying = false; musWait = rand(40, 90); };
}
function updateAmbience() {
  if (!loops.day) return;
  const t = actx.currentTime, night = 1 - dayF, rk = mode !== 'menu' && S.rain > 0 ? 1 : 0;
  loops.day.gain.setTargetAtTime(0.5 * dayF * (1 - rk * 0.7), t, 0.8);
  loops.night.gain.setTargetAtTime(0.4 * smooth(0.3, 0.8, night) * (1 - rk * 0.7), t, 0.8);
  loops.rain.gain.setTargetAtTime(0.55 * rk, t, 1.2);
  const fd = P ? Math.hypot(P.g.position.x - FIRE.x, P.g.position.z - FIRE.z) : 99;
  loops.fire.gain.setTargetAtTime(mode !== 'menu' && S.fire ? clamp(1 - fd / 14, 0, 1) * 0.9 : 0, t, 0.3);
}
function paintAudio() {
  $('bMusic').classList.toggle('off', !musicOn); $('bSound').classList.toggle('off', !soundOn);
  $('vMusic').value = Math.round(musVol * 100); $('vSound').value = Math.round(sfxVol * 100);
  try { localStorage.setItem(KEY + '-audio', JSON.stringify({ m: musicOn, s: soundOn, mv: musVol, sv: sfxVol })); } catch (e) {}
}
$('bMusic').onclick = () => { musicOn = !musicOn; applyVol(); paintAudio(); };
$('bSound').onclick = () => { soundOn = !soundOn; applyVol(); paintAudio(); };
$('vMusic').oninput = e => { musVol = e.target.value / 100; musicOn = musVol > 0; applyVol(); paintAudio(); };
$('vSound').oninput = e => { sfxVol = e.target.value / 100; soundOn = sfxVol > 0; applyVol(); paintAudio(); };
paintAudio();

/* ---------------- управление ---------------- */
addEventListener('keydown', e => {
  if (mode === 'menu') return;
  if (e.code === 'Escape') { if (mode === 'pause') closePause(); else if (document.querySelector('.modal.show')) document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show')); else openPause(); return; }
  if (document.querySelector('.modal.show')) return;
  keys.add(e.code);
  if (e.code === 'KeyE' || e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); act(); }
  if (e.code === 'KeyV' && !e.repeat) setFirstPerson(!firstPerson);
  const d = parseInt(e.key, 10); if (d >= 1 && d <= 7) { const id = CROP_IDS[d - 1]; S.sel = id; updateBar(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
$('act').addEventListener('pointerdown', e => { e.stopPropagation(); act(); });
// мышь/тач: камера и джойстик
let drag = null, joyId = null, joyO = null;
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  if (isTouch && e.clientX < innerWidth * 0.5 && joyId === null) { joyId = e.pointerId; joyO = { x: e.clientX, y: e.clientY }; const j = $('joy'); j.style.display = 'block'; j.style.left = (e.clientX - 60) + 'px'; j.style.top = (e.clientY - 60) + 'px'; return; }
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId === joyId) {
    let dx = e.clientX - joyO.x, dy = e.clientY - joyO.y; const d = Math.hypot(dx, dy), m = 50; if (d > m) { dx *= m / d; dy *= m / d; }
    input.x = dx / m; input.z = dy / m; $('joy').firstElementChild.style.transform = `translate(${dx}px,${dy}px)`; return;
  }
  if (drag && e.pointerId === drag.id) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (firstPerson) { camYaw -= dx * 0.005; fpPitch = clamp(fpPitch - dy * 0.004, -1.25, 1.2); }
    else { camYaw -= dx * 0.006; camPitch = clamp(camPitch + dy * 0.004, CAM_PITCH_MIN, 1.3); }
    drag.x = e.clientX; drag.y = e.clientY;
  }
});
const endPtr = e => { if (e.pointerId === joyId) { joyId = null; input.x = input.z = 0; $('joy').style.display = 'none'; $('joy').firstElementChild.style.transform = ''; } if (drag && drag.id === e.pointerId) drag = null; };
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('wheel', e => { if (!firstPerson) camDist = clamp(camDist + e.deltaY * 0.01, 3.5, 22); }, { passive: true });
canvas.addEventListener('contextmenu', e => e.preventDefault());

/* ---------------- главный цикл ---------------- */
const clk = new THREE.Clock(); let hudT = 0, saveT = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
/* ---------------- камера: от третьего и от первого лица ---------------- */
const CAM_PITCH_MIN = -0.12;        // почти горизонтально; ниже не даёт земля
const _lookT = new THREE.Vector3();
function setFirstPerson(on) {
  firstPerson = !!on; CH.setFirstPerson(firstPerson);
  camera.near = firstPerson ? 0.04 : 0.1; camera.updateProjectionMatrix();
  $('bView').classList.toggle('on', firstPerson); $('xhair').style.display = firstPerson && mode === 'play' ? 'block' : 'none';
  if (firstPerson) fpPitch = -0.15;
}
function updateCamera(dt, pp) {
  if (firstPerson) {
    const e = CH.eyePosition(camPos);
    // во время дела взгляд сам опускается на то, с чем работаем
    if (P.focus && (CH.playerMode() === 'action' || P.approach)) {
      const dx = P.focus.x - e.x, dz = P.focus.z - e.z, h = Math.hypot(dx, dz);
      const k = 1 - Math.exp(-dt * 4), wantYaw = Math.atan2(-dx, -dz);
      camYaw += Math.atan2(Math.sin(wantYaw - camYaw), Math.cos(wantYaw - camYaw)) * k;
      fpPitch += (clamp(Math.atan2(0.25 - e.y, h), -1.2, 0.3) - fpPitch) * k;
    }
    camera.position.copy(e);
    camLook.set(e.x - Math.sin(camYaw) * Math.cos(fpPitch), e.y + Math.sin(fpPitch), e.z - Math.cos(camYaw) * Math.cos(fpPitch));
    camera.lookAt(camLook);
    return;
  }
  const want = _lookT.set(pp.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist, pp.y + Math.sin(camPitch) * camDist + 1, pp.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist);
  camPos.lerp(want, 1 - Math.exp(-dt * 5)); camLook.lerp(_lookT.set(pp.x, pp.y + 1.1, pp.z), 1 - Math.exp(-dt * 8));
  const gy = groundY(camPos.x, camPos.z) + 0.3; if (camPos.y < gy) camPos.y = gy;   // камера не уходит под землю
  camera.position.copy(camPos); camera.lookAt(camLook);
}
$('bView').onclick = () => { sfx('click', 0.3); setFirstPerson(!firstPerson); };

function frame() {
  try { frameInner(); } catch (e) { window.__err = String(e.stack || e); console.error(e); }
  requestAnimationFrame(frame);
}
let menuAng = 0.4;
let stepDt = null;     // для отладки: шаг с фиксированным dt
function frameInner() {
  const dt = stepDt ?? Math.min(0.05, clk.getDelta());
  if (mode !== 'play') {
    windU.value += dt;
    if (mode === 'menu') {
      menuAng += dt * 0.035;
      menuCamera(dt);
      sky.position.copy(camera.position); stars.position.copy(camera.position);
      updateLight(17.4); updateAnimals(dt, 0); updateMenuPreview(dt);
      fireMesh.visible = false; fireUnlit.visible = true; fireLight.intensity = 0; sparks.visible = false; rain.material.opacity = 0;
    }
    updateAmbience(); renderer.render(scene, camera); return;
  }
  const speed = sitting ? 8 : 1;
  const gdt = dt * speed;
  S.min += gdt * MIN_PER_SEC;
  if (S.min >= 26 * 60) { toast('Ты задремал(а) прямо на улице…'); sleep(); S.min = 26 * 60 - 1; }
  windU.value += dt;
  // рост
  for (let i = 0; i < S.beds; i++) {
    const b = S.bed[i]; if (!b.c) continue;
    if (S.rain > 0 && !b.w && b.st < 3) { b.w = true; X.watered(b); refreshBed(i); }
    if (b.w && b.st < 3) { b.t += gdt * X.growMul(b); if (b.t >= CROPS[b.c].grow) { b.st++; b.t = 0; b.w = X.stageUp(b); refreshBed(i); bedObjs[i].holder.userData.pop = 0; } }
    const h = bedObjs[i].holder; if (h.userData.pop !== undefined && h.userData.pop < 1) { h.userData.pop = Math.min(1, h.userData.pop + dt * 3); const k = h.userData.pop; h.scale.setScalar(0.6 + 0.4 * (1 - Math.pow(1 - k, 3)) + Math.sin(k * Math.PI) * 0.08); }
    if (b.st >= 3) h.rotation.y = Math.sin(windU.value * 2 + i) * 0.04;
  }
  if (S.rain > 0) S.rain -= gdt;
  updatePlayer(dt); updateAnimals(dt, gdt); X.update(dt, gdt);
  currentTarget = findTarget(); updatePrompt();
  // камера
  const pp = P.g.position;
  updateCamera(dt, pp);
  sky.position.copy(camera.position); stars.position.copy(camera.position);
  updateLight();
  // костёр
  fireMesh.visible = S.fire; fireUnlit.visible = !S.fire;
  fireLight.intensity = S.fire ? (6 + Math.sin(windU.value * 13) * 1.2 + Math.sin(windU.value * 7.3) * 0.8) * (0.5 + 0.5 * (1 - dayF)) : 0;
  {
    const p = sparks.geometry.attributes.position.array, life = sparks.userData.life; sparks.visible = S.fire;
    for (let i = 0; i < life.length; i++) { life[i] += dt * 0.5; if (life[i] > 1) life[i] = 0; const l = life[i]; p[i * 3] = FIRE.x + Math.sin(i * 7.1 + l * 4) * 0.25 * l; p[i * 3 + 1] = 0.4 + l * 2.2; p[i * 3 + 2] = FIRE.z + Math.cos(i * 3.7 + l * 3) * 0.25 * l; }
    sparks.geometry.attributes.position.needsUpdate = true;
  }
  // светлячки
  if (flies.material.opacity > 0.01) {
    const p = flies.geometry.attributes.position.array, base = flies.userData.base, t = windU.value;
    for (let i = 0; i < base.length; i++) { const b = base[i]; p[i * 3] = b[0] + Math.sin(t * 0.3 + b[3]) * 1.2; p[i * 3 + 1] = b[1] + Math.sin(t * 0.8 + b[3] * 2) * 0.3; p[i * 3 + 2] = b[2] + Math.cos(t * 0.25 + b[3]) * 1.2; }
    flies.geometry.attributes.position.needsUpdate = true;
  }
  // дождь
  rain.material.opacity = S.rain > 0 ? 0.45 : Math.max(0, rain.material.opacity - dt);
  if (rain.material.opacity > 0) {
    rain.position.set(pp.x, 0, pp.z); const p = rain.geometry.attributes.position.array;
    for (let i = 0; i < p.length; i += 6) { p[i + 1] -= dt * 16; p[i + 4] -= dt * 16; if (p[i + 4] < 0) { p[i + 1] += 22; p[i + 4] += 22; } }
    rain.geometry.attributes.position.needsUpdate = true;
  }
  // капли
  if (drops.visible) { const d = drops.userData; d.t += dt; const p = drops.geometry.attributes.position.array; for (let i = 0; i < d.v.length; i++) { d.v[i][1] -= dt * 6; p[i * 3] += d.v[i][0] * dt; p[i * 3 + 1] = Math.max(0.15, p[i * 3 + 1] + d.v[i][1] * dt); p[i * 3 + 2] += d.v[i][2] * dt; } drops.geometry.attributes.position.needsUpdate = true; if (d.t > 0.7) drops.visible = false; }
  updatePops(dt); updateAmbience(); updateMusic(dt);
  hudT -= dt; if (hudT < 0) { hudT = 0.25; updateHud(); }
  saveT -= dt; if (saveT < 0) { saveT = 8; save(); }
  renderer.render(scene, camera);
}
addEventListener('visibilitychange', () => { if (document.hidden) save(); });
addEventListener('pagehide', save);

/* ---------------- меню, ячейки сохранений ---------------- */
let newSlot = 1, newConfirm = false, menuView = 'main';
const fmtDate = ts => ts ? new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const whoName = w => w === 'farmer2' ? 'Фермер' : 'Фермерша';
const slotLine = d => `День ${d.day} · ${coinsW(d.coins)} · ${whoName(d.who)}${d.savedAt ? ' · ' + fmtDate(d.savedAt) : ''}`;
function showView(v) {
  document.querySelectorAll('#menu .mv').forEach(x => x.classList.toggle('on', x.id === 'mv-' + v));
  menuView = v; if (P) P.g.visible = v !== 'new';
  if (preview) preview.g.visible = v === 'new';
}
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { sfx('click', 0.3); renderMenu(); showView('main'); });
function latestSlot() { let best = null; for (let n = 1; n <= SLOTS; n++) { const d = readSlot(n); if (d && (!best || (d.savedAt || 0) > (best.d.savedAt || 0))) best = { n, d }; } return best; }
function renderMenu() {
  const l = latestSlot(), c = $('mContinue');
  c.style.display = l ? '' : 'none';
  if (l) { c.textContent = `Продолжить · день ${l.d.day}`; c.onclick = () => startGame(l.n, l.d); }
  $('mLoad').style.display = l ? '' : 'none';
  $('mNew').classList.toggle('honey', !l);
}
function renderNew() {
  const box = $('newSlots'); box.innerHTML = '';
  for (let n = 1; n <= SLOTS; n++) {
    const d = readSlot(n), b = document.createElement('button');
    b.className = 'slotb' + (n === newSlot ? ' on' : '');
    b.innerHTML = `Ячейка ${n}<small>${d ? slotLine(d) : 'пусто'}</small>`;
    b.onclick = () => { newSlot = n; newConfirm = false; renderNew(); };
    box.appendChild(b);
  }
  const busyS = readSlot(newSlot);
  $('newWarn').textContent = busyS ? (newConfirm ? 'Нажми ещё раз — старое сохранение в этой ячейке пропадёт.' : 'В этой ячейке есть сохранение, оно будет заменено.') : '';
  $('mStart').textContent = busyS ? (newConfirm ? 'Да, заменить' : 'Начать здесь') : 'Начать';
}
$('mNew').onclick = () => { sfx('click', 0.3); let n = 1; while (n <= SLOTS && readSlot(n)) n++; newSlot = n > SLOTS ? 1 : n; newConfirm = false; renderNew(); renderCreator(); showView('new'); refreshPreview(); };
$('mStart').onclick = () => {
  if (readSlot(newSlot) && !newConfirm) { newConfirm = true; renderNew(); return; }
  const d = fresh(); d.look = { ...look }; d.who = CH.templateOf(look.t).sex === 'm' ? 'farmer2' : 'farmer'; d.savedAt = Date.now(); startGame(newSlot, d, true);
};

/* ---------------- создание героя: шаблон, кожа, цвета одежды, живой предпросмотр ---------------- */
let look = CH.normLook(null, 'farmer'), preview = null, previewReq = 0;
const PREVIEW_AT = { x: -5.9, z: -1.25, r: 0.35 };     // на тропинке у дома
function swatches(box, list, cur, def, pick) {
  box.innerHTML = '';
  const all = def ? [null, ...list] : list;
  all.forEach((c, i) => {
    const b = document.createElement('button'); const v = def ? c : i;
    b.className = 'swb' + (v === cur ? ' on' : '') + (c === null ? ' def' : '');
    b.style.background = c || def; b.title = c === null ? 'Как у шаблона' : '';
    b.setAttribute('aria-label', c === null ? 'Цвет шаблона' : 'Цвет ' + (i + 1));
    b.onclick = () => { pick(v); sfx('click', 0.25); renderCreator(); refreshPreview(true); };
    box.appendChild(b);
  });
}
function renderCreator() {
  const tb = $('cTpl'); tb.innerHTML = '';
  for (const sex of ['f', 'm']) {
    const row = document.createElement('div'); row.className = 'tplrow';
    row.innerHTML = `<span>${sex === 'f' ? 'Она' : 'Он'}</span>`;
    CH.TEMPLATES.filter(t => t.sex === sex).forEach(t => {
      const b = document.createElement('button'); b.className = 'tplb' + (t.id === look.t ? ' on' : ''); b.textContent = t.name;
      b.onclick = () => { look.t = t.id; sfx('click', 0.3); renderCreator(); refreshPreview(true); };
      row.appendChild(b);
    });
    tb.appendChild(row);
  }
  const defOf = role => { const p = PROTO[look.t]; if (!p) return '#999'; const m = p.mats.find(x => role === 'hair' ? x.n === 'Hair' : role === 'top' ? (x.n === 'Shirt' || x.n === 'Jacket') : x.n === 'Pants'); return m ? m.c : '#999'; };
  swatches($('cSkin'), CH.SKINS, look.skin, null, v => look.skin = v);
  swatches($('cHair'), CH.HAIRS, look.hair, defOf('hair'), v => look.hair = v);
  swatches($('cTop'), CH.TOPS, look.top, defOf('top'), v => look.top = v);
  swatches($('cBottom'), CH.BOTTOMS, look.bottom, defOf('bottom'), v => look.bottom = v);
}
async function refreshPreview(cheer) {
  const my = ++previewReq; const proto = await ensureProto(look.t); if (my !== previewReq) return;
  renderCreator();
  if (!preview || preview.proto !== proto) {
    if (preview) CH.disposeCharacter(preview);
    preview = CH.createCharacter(proto, look); scene.add(preview.g);
    preview.g.position.set(PREVIEW_AT.x, 0, PREVIEW_AT.z); preview.g.rotation.y = PREVIEW_AT.r;
    CH.play(preview, 'idle', { fade: 0 }); preview.cheer = 0;
  } else CH.applyLook(preview, look);
  preview.g.visible = menuView === 'new';
  if (cheer && preview.cheer <= 0) { CH.play(preview, 'yes', { fade: 0.2, loop: false, speed: 1.3 }); preview.cheer = 1.4; }
}
function updateMenuPreview(dt) {
  if (P && CH.playerMode() !== undefined) CH.updatePlayer(dt);
  if (!preview) return;
  if (preview.cheer > 0) { preview.cheer -= dt; if (preview.cheer <= 0) CH.play(preview, 'idle', { fade: 0.4 }); }
  preview.g.rotation.y = PREVIEW_AT.r + Math.sin(performance.now() / 2600) * 0.45;
  CH.updateCharacter(preview, dt);
}
// камера в меню: облёт хутора, а при создании героя — крупный план справа от карточки
const mcPos = new THREE.Vector3(), mcLook = new THREE.Vector3(); let mcInit = false;
function menuCamera(dt) {
  const tp = _lookT, tl = new THREE.Vector3();
  if (menuView === 'new' && preview) {
    const wide = innerWidth > 700, fx = Math.sin(PREVIEW_AT.r), fz = Math.cos(PREVIEW_AT.r), rx = fz, rz = -fx;   // вправо от лица героя
    const d = (wide ? 3.9 : 4.6) * Math.max(1, 1.9 / Math.max(1.2, innerWidth / innerHeight) * (wide ? 1 : 0.6));
    tp.set(PREVIEW_AT.x + fx * d, 1.25, PREVIEW_AT.z + fz * d);
    const side = wide ? 0.95 * Math.min(1.6, innerWidth / innerHeight) / 1.6 : 0;
    tl.set(PREVIEW_AT.x - rx * side, wide ? 0.85 : 0.35, PREVIEW_AT.z - rz * side);
  } else { tp.set(Math.sin(menuAng) * 24 - 2, 9.5, Math.cos(menuAng) * 24 - 3); tl.set(1, 1.2, -3); }
  if (!mcInit) { mcPos.copy(tp); mcLook.copy(tl); mcInit = true; }
  const k = 1 - Math.exp(-dt * 3); mcPos.lerp(tp, k); mcLook.lerp(tl, k);
  camera.position.copy(mcPos); camera.lookAt(mcLook);
}
function renderLoad() {
  const box = $('loadList'); box.innerHTML = '';
  for (let n = 1; n <= SLOTS; n++) {
    const d = readSlot(n), row = document.createElement('div'); row.className = 'slot';
    row.innerHTML = `<div class="n"><b>Ячейка ${n}</b><small>${d ? slotLine(d) : 'пусто'}</small></div>`;
    if (d) {
      const play = document.createElement('button'); play.className = 'btn honey'; play.textContent = 'Играть'; play.onclick = () => startGame(n, readSlot(n));
      const del = document.createElement('button'); del.className = 'btn ghost'; del.textContent = 'Удалить';
      del.onclick = () => { if (del.dataset.sure) { localStorage.removeItem(SLOT_KEY(n)); sfx('click', 0.3); renderLoad(); renderMenu(); } else { del.dataset.sure = '1'; del.textContent = 'Точно?'; } };
      row.append(play, del);
    }
    box.appendChild(row);
  }
}
$('mLoad').onclick = () => { sfx('click', 0.3); renderLoad(); showView('load'); };
const HELP_HTML = `<p>Подходи к вещам и жми <b>E</b>, пробел или большую кнопку справа внизу.</p>
  <p><b>Огород.</b> Выбери семена внизу и посади. Набери воды у колодца и полей. Политая грядка подрастает на стадию, потом её снова надо полить. Спелое собери и продай в лавке.</p>
  <p><b>Животные.</b> Покорми сеном или пшеницей — через какое-то время можно подоить или остричь.</p>
  <p><b>Вечер.</b> Наколи дров, разожги костёр и посиди у огня. Спать можно с 18:00: за ночь политые грядки подрастут.</p>
  <p><b>Пруд.</b> Встань на край мостков и закинь удочку. Поплавок нырнул — жми сразу. Потом держи кнопку, чтобы тянуть, и отпускай, когда натяжение доходит до красного. Ночью и в дождь клюёт другая рыба.</p>
  <p><b>Сад.</b> Саженцы яблони и апельсина продаются в лавке. Сад — за поленницей. Посади и поливай: за пару дней вырастет дерево, потом оно даёт плоды. Полил — созреют быстрее.</p>
  <p><b>Дары леса.</b> Каждое утро у опушки вырастают грибы, ягоды и цветы. После дождя грибов больше.</p>
  <p><b>Улучшения.</b> В лавке можно удобрить грядки, провести капельный полив, поставить парники, дождеватель, кормушку и купить удочку получше.</p>
  <p><b>Сохранение.</b> Игра сохраняется сама каждые несколько секунд и когда ложишься спать. Сохранить вручную и выйти в меню — через Esc или кнопку меню.</p>`;
const CREDITS_HTML = `<p>Игра сделана для отдыха. Все готовые ресурсы — под лицензией CC0 (общественное достояние).</p>
  <p><b>3D-модели:</b> Quaternius — паки Crops (с апельсином и ягодным кустом), Medieval Village, Survival, Stylized Nature MegaKit, Farm Animals, Ultimate Animated Characters. Пруд, мостки, рыбы, удочка, парники и дождеватель собраны в коде игры.</p>
  <p><b>Анимации героев:</b> Quaternius — Universal Animation Library 1 и 2.</p>
  <p><b>Музыка:</b> «Etirwer» — Kistol; «A Small Fire Will Do» — Trex0n.</p>
  <p><b>Звуки:</b> OpenGameArt — Forest Ambience, Crickets, Rain loopable, Fire crackling, 100 CC0 SFX, 80 CC0 RPG SFX, 25 CC0 mud SFX.</p>
  <p><b>Движок:</b> three.js (MIT).</p>`;
$('mHelp').onclick = () => { $('textT').textContent = 'Как играть'; $('textB').innerHTML = HELP_HTML; showView('text'); };
$('mCredits').onclick = () => { $('textT').textContent = 'Авторы и лицензии'; $('textB').innerHTML = CREDITS_HTML; showView('text'); };
$('bHelp').onclick = () => info('Как тут жить', HELP_HTML);
if (isTouch) $('keys').textContent = 'Слева — джойстик, справа — кнопка действия. Камеру крути пальцем по правой половине экрана. Кнопка с глазом — вид от первого лица. Пауза и сохранение — кнопка меню вверху.';

function startAudio() {
  if (!actx) return; actx.resume();
  if (!loops.day) { loops.day = loop('amb_day', 0); loops.night = loop('amb_night', 0); loops.rain = loop('rain', 0); loops.fire = loop('fire', 0); musWait = 6; }
}
function applyState(d) {
  S = d; X.migrate(S);
  for (const an of animals) scene.remove(an.a.g);
  animals.length = 0;
  for (let i = inter.length - 1; i >= 0; i--) if (inter[i].animal) inter.splice(i, 1);
  S.animals.forEach((r, i) => spawnAnimal(r, i));
  for (let i = 0; i < MAX_BEDS; i++) { bedObjs[i].key = '#'; refreshBed(i); }
  if (!S.tasks.length) newTasks();
  if (P) scene.remove(P.g);
  makePlayer(); sitting = false; busy = 0; busyFn = null;
  camPos.set(P.g.position.x + Math.sin(camYaw) * 10, 7, P.g.position.z + Math.cos(camYaw) * 10); camLook.copy(P.g.position);
  X.applyState();
  lastPrompt = ''; updateBar(); renderTasks(); updateHud();
}
async function startGame(n, d, isNew) {
  if (!d) return;
  startAudio(); sfx('door', 0.4);
  d.look = CH.normLook(d.look, d.who); await ensureProto(d.look.t);
  slot = n; applyState(d); mode = 'play'; save();
  if (preview) preview.g.visible = false; P.g.visible = true; menuView = 'main'; setFirstPerson(firstPerson);
  $('menu').classList.add('hide'); $('ui').style.display = '';
  if (isNew || !S.help) { S.help = true; setTimeout(() => info('Как тут жить', HELP_HTML), 700); }
  else toast(`Ячейка ${n}: день ${S.day}`);
}
function openPause() {
  if (mode !== 'play') return;
  mode = 'pause'; keys.clear(); input.x = input.z = 0;
  $('pauseInfo').textContent = `Ячейка ${slot} · ${slotLine(S)}`;
  paintAudio(); $('pause').classList.add('show');
}
function closePause() { $('pause').classList.remove('show'); if (mode === 'pause') { mode = 'play'; clk.getDelta(); } }
$('bMenu').onclick = () => { sfx('click', 0.3); openPause(); };
$('pResume').onclick = closePause;
$('pSave').onclick = () => { const ok = save(); sfx(ok ? 'coins' : 'click', 0.4); $('pauseInfo').textContent = ok ? `Сохранено в ячейку ${slot} · ${fmtDate(S.savedAt)}` : 'Не удалось сохранить: хранилище браузера недоступно'; };
$('pHelp').onclick = () => { closePause(); info('Как тут жить', HELP_HTML); };
$('pMenu').onclick = () => {
  save(); $('pause').classList.remove('show'); document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show'));
  mode = 'menu'; $('ui').style.display = 'none'; renderMenu(); showView('main'); $('menu').classList.remove('hide'); $('xhair').style.display = 'none';
  CH.setFirstPerson(false); camera.near = 0.1; camera.updateProjectionMatrix();   // в меню герой виден целиком; режим вернётся при входе в игру
};
$('ui').style.display = 'none';

// контекст для модулей новых занятий (content.js и др.)
X.init({
  THREE, scene, camera, T, inter, colliders, avoid, inAvoid, groundY, make, pathStrip, addWind, makeSoilTexture, windU, skyU,
  CROPS, PRODUCTS, ANIMALS, TASKS, MAX_BEDS, bedPos, bedObjs, soilMat, refreshBed, PEN, SHOP, CHOP, isTouch, keys, input,
  actAnim, sfx, hasSfx: n => !!SND[n], toast, popAt, progress, done, updateBar, updateHud, info, splash, rand, clamp, lerp, smooth, plural, coinsW,
  get S() { return S; }, get P() { return P; }, get mode() { return mode; }, get dayF() { return dayF; }, get busy() { return busy; },
  get camYaw() { return camYaw; }, set camYaw(v) { camYaw = v; },
});
async function boot() {
  initAudio(); paintAudio();
  const sounds = ['amb_day.mp3', 'amb_night.mp3', 'rain.ogg', 'fire.ogg', 'music_1.ogg', 'music_2.mp3', 'dig_1.ogg', 'dig_2.ogg', 'water_1.ogg', 'water_2.ogg', 'pop_1.ogg', 'pop_2.ogg', 'chop_1.ogg', 'chop_2.ogg', 'chop_3.ogg', 'coins.ogg', 'door.ogg', 'click.ogg', 'wood_drop.ogg'];
  const l0 = latestSlot();
  const jobs = [
    loadPack('assets/village.glb'), loadPack('assets/crops.glb'), loadPack('assets/nature.glb'), loadPack('assets/content.glb'),
    CH.loadAnimLib().then(tick), ensureProto(CH.normLook(l0 && l0.d.look, l0 && l0.d.who).t).then(tick),
    loadAnim('cow', 'assets/cow.fbx'), loadAnim('sheep', 'assets/sheep.fbx'), loadAnim('pig', 'assets/pig.fbx'), loadAnim('horse', 'assets/horse.fbx'),
    ...sounds.map(f => loadSound(f.replace(/\.(mp3|ogg)$/, ''), 'assets/sfx/' + f)),
  ];
  await Promise.all(jobs); loaded = TOTAL - 1; tick();
  borrowWalk('cow', 'sheep', 'WalkSlow'); borrowWalk('cow', 'pig', 'WalkSlow');
  buildWorld(); annotateInter(); X.build();
  // в меню на фоне — хутор из последнего сохранения (или новый)
  const l = latestSlot(); if (l) { S = l.d; slot = l.n; }
  S.look = CH.normLook(S.look, S.who); await ensureProto(S.look.t);
  applyState(S);
  renderer.compile(scene, camera);
  $('progWrap').style.display = 'none';
  ['mContinue', 'mNew', 'mLoad'].forEach(id => $(id).disabled = false);
  renderMenu();
  document.addEventListener('pointerdown', startAudio, { once: true });
  clk.getDelta(); requestAnimationFrame(frame);
}
boot().catch(e => { console.error(e); $('mContinue').style.display = ''; $('mContinue').textContent = 'Ошибка загрузки: ' + e.message; });

// для отладки
window.__hutor = { get S() { return S; }, get mode() { return mode; }, get slot() { return slot; }, camera, scene, renderer, get cam() { return { yaw: camYaw, pitch: camPitch, dist: camDist }; }, get target() { return currentTarget && currentTarget.id; }, act, tp(x, z) { P.g.position.set(x, 0, z); }, setMin(m) { S.min = m; }, inter, sleep, P: () => P,
  CH, addAnimal(k) { const rec = { k, fed: false, ready: 0, petted: false }; S.animals.push(rec); spawnAnimal(rec, S.animals.length - 1); return animals[animals.length - 1]; },
  setCam(yaw, pitch, dist, fp) { if (fp != null) fpPitch = fp; if (yaw != null) camYaw = yaw; if (pitch != null) camPitch = pitch; if (dist != null) camDist = dist; }, setFirstPerson,
  step(n = 1, dt = 1 / 30) { stepDt = dt; try { for (let i = 0; i < n; i++) frameInner(); } finally { stepDt = null; } clk.getDelta(); },
  snap(q = 0.8) { renderer.render(scene, camera); return canvas.toDataURL('image/jpeg', q); } };
