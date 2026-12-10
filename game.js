import * as THREE from 'three';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from './lib/addons/utils/SkeletonUtils.js';
import * as CH from './character.js';
import * as X from './content.js';   // пруд и рыбалка, сад, дары леса, улучшения
import * as SEA from './seasons.js';   // времена года и погода
import * as BY from './critters.js';   // куры, утки, пчёлы: птичий двор и пасека
import { SND, setLoop, initAudio, loadAudio, startAudio, sfx, onFootstep, animalCall, updateAudio, paintAudio, bindAudioUI } from './audio.js';
import { heightAt, buildTerrain, buildForest, buildClouds, updateWorld, spinMill, pathMaterial, pathGeometry, isReserved, RESERVED } from './world.js';
import { createFire } from './fire.js';
import { buildDecor } from './decor.js';
import * as AC from './actions.js';   // движения героя в действиях: IK рук, реквизит, эффекты
import { initInterior } from './interior.js';
import { initPost, QUALITY, QUALITY_NAME } from './post.js';
import { stylize, lightWindows, updateStyle, NEAR_FADE } from './style.js';
import { initAmbient } from './ambient.js';
import { buildMenuPath } from './menucam.js';
import { initShadowProxies } from './shadows.js';
import { initShadowCache } from './shadowcache.js';
import { initDetailLod, initTreeLod } from './lod.js';
import { initQuality, qualityFrame, getQuality, setQuality as setPerfQuality } from './quality.js';
import { initSunlight } from './sunlight.js';   // [perf] солнце/луна и тени без рывков
import { frameGate, getFps, capNow, setFps, FPS_CHOICES, unshareInstanced, autoLevel } from './perf.js';   // [perf] частота кадров, устройство
import * as LIFE from './alive.js';   // [gfx] живой хутор: трава под ногами, позы, животные, птицы, рыба, окна ночью
import * as CR from './crafts.js';   // ремёсла, украшения двора, красивые мелочи, фото-режим
import * as EV from './events.js';   // гости и события: соседи, ярмарка, коробейник, посылки, ночные чудеса
import * as CO from './coop.js';   // игра вместе по сети: комнаты по коду, аватары, общий хутор (coop.js)
import * as WARM from './warm.js';   // [fix:core] шейдеры заранее: в HDR-буфер post.js, с лампами и без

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
  cow:   { name: 'Корова', price: 260, h: 1.45, product: 'milk',    verb: 'Подоить', time: 20, perDay: 2 },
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
  if (CO.isGuest()) return false;   // coop: в гостях хутор сохраняет хозяин, свои ячейки не трогаем
  S.savedAt = Date.now();
  try { localStorage.setItem(SLOT_KEY(slot), JSON.stringify(S)); localStorage.setItem('tihiy-hutor-last', String(slot)); return true; } catch (e) { return false; }
}

/* ---------------- рендер ---------------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });   // сглаживание — MSAA в буфере пост-обработки (post.js)
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);   // далеко: горы до ~500 м, облака до ~800 м
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); AC.resize(renderer.domElement.height); }
addEventListener('resize', resize); resize();
const post = initPost({ renderer, scene, camera, isTouch });   // свечение, цвет, виньетка; качество графики

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5b6b3a, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.castShadow = true; sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 120 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
if (post.quality) { try { localStorage.setItem('tihiy-hutor-quality', post.quality); } catch (e) {} }
initQuality(renderer, sun);   // pixelRatio, тип/размер теней, адаптация — см. quality.js
const lowDetail = isTouch || getQuality().density < 1;   // меньше травы и деревьев (телефон или «средняя»/«низкая»)
const shadowProxies = initShadowProxies(renderer, scene, { cell: isTouch ? 20 : 24 });   // неподвижные тени — склеенными мешами по клеткам (shadows.js)
// тень неподвижного мира запекается редко, каждый кадр поверх — только подвижные (shadowcache.js)
let actionsRoot = null;
const shadowCache = initShadowCache(renderer, scene, sun, { dynamic: () => {
  const out = [];
  if (P) out.push(P.g); if (preview) out.push(preview.g);
  for (const an of animals) out.push(an.a.g);
  if (!actionsRoot) actionsRoot = scene.getObjectByName('actions'); if (actionsRoot) out.push(actionsRoot);
  for (const o of scene.children) if (o.userData.dyn) out.push(o);
  return out;   // всё прочее, что двигается, кэш находит сам
} });
const sunlight = initSunlight({ sun, shadowCache, fpsCap: () => capNow() || 60 });   // [perf] солнце/луна, шаг перезапекания тени — sunlight.js
scene.fog = new THREE.Fog(0xcfe8f5, 35, 470);   // радиальный (см. world.js): лес и горы уходят в дымку

// небо: купол с градиентом
const skyU = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() },
  uGold: { value: 0 }, moonDir: { value: new THREE.Vector3(-0.4, 0.8, 0.35).normalize() }, uMoon: { value: 0 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  // [perf] купол — на дальней плоскости и рисуется последним из непрозрачного: под домами, деревьями и землёй его шейдер не считается
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position.z = gl_Position.w; }',
  fragmentShader: `uniform vec3 top, hor, sunDir, sunCol, moonDir; uniform float uGold, uMoon; varying vec3 vP;
    void main(){ vec3 v = normalize(vP); float h = clamp(v.y, -1., 1.); vec3 c = mix(hor, top, pow(max(h, 0.), .5));
      float s = max(dot(v, normalize(sunDir)), 0.);
      c = mix(c, mix(hor, vec3(1.), .18), exp(-abs(h) * 14.) * .55);           // светлая дымка у горизонта
      // солнце: чёткий диск (его подхватывает свечение), ореол, а на закате — тёплое зарево над горизонтом
      float disc = smoothstep(.99955, .99975, s);
      c += sunCol * (disc * 9. + pow(s, 60.) * .5 + pow(s, 12.) * .22 + pow(s, 3.) * .08 * exp(-max(h, 0.) * 4.));
      c += sunCol * uGold * pow(s, 3.) * exp(-max(h, 0.) * 7.) * .7;
      // луна ночью
      float m = max(dot(v, moonDir), 0.);
      c += vec3(.85, .9, 1.) * uMoon * (smoothstep(.99935, .9996, m) * 1.6 + pow(m, 80.) * .12 + pow(m, 8.) * .04);
      c = mix(c, hor, 1. - smoothstep(-.08, 0., h));                                // ниже горизонта — цвет тумана
      gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.renderOrder = 1e6; scene.add(sky);   // [perf] после всего непрозрачного (было -1 — первым, на весь экран)
const starGeo = new THREE.BufferGeometry(); { const p = []; for (let i = 0; i < 700; i++) { const a = Math.random() * 6.283, y = Math.random() * 0.9 + 0.08, r = Math.sqrt(1 - y * y); p.push(Math.cos(a) * r * 900, y * 900, Math.sin(a) * r * 900); } starGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); }
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
stars.renderOrder = -1; scene.add(stars);   // дальше гор (900 м), рисуются раньше облаков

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
    LIFE.grassPush(sh, strength, instanced);   // [gfx] трава приминается под героем и животными
  };
  mat.customProgramCacheKey = () => 'wind' + strength + instanced;
}

/* ---------------- земля ---------------- */
// поляна строго на y = 0 (r < 31), дальше холмы, лес и горы — см. world.js
const ground = buildTerrain(scene, renderer);

// утоптанная тропинка (декаль)
function pathStrip(pts, w) {
  const m = new THREE.Mesh(pathGeometry(pts, w * 1.25), pathMaterial()); m.renderOrder = 1;
  m.receiveShadow = true; scene.add(m);
  // трава на тропинке не растёт
  for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.7); for (let k = 0; k <= n; k++) avoid.push({ x: lerp(ax, bx, k / n), z: lerp(az, bz, k / n), r: w + 0.15 }); }
}

/* ---------------- загрузка ассетов ---------------- */
const loader = new GLTFLoader();
const T = {};          // статичные модели по имени
const A = {};          // анимированные gltf
let loaded = 0; const TOTAL = 12;   // модели + анимации + звук
const tick = () => { loaded++; $('prog').style.width = Math.min(100, Math.round(loaded / TOTAL * 100)) + '%'; };
async function loadPack(url, prio = 0) {   // prio: модель из пака с большим prio заменяет одноимённую
  const g = await loader.loadAsync(url); tick();
  const root = g.scene.getObjectByName('pack') || g.scene; root.position.set(0, 0, 0); root.updateMatrixWorld(true);
  for (const ch of [...root.children]) {
    if (T[ch.name] && T[ch.name].prio > prio) continue;
    ch.position.set(0, 0, 0); ch.rotation.set(0, 0, 0); ch.scale.set(1, 1, 1); ch.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(ch); const s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    ch.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; const mats = [].concat(m.material); mats.forEach(mt => { if (!mt.userData.fixed) { mt.userData.fixed = 1; if (!mt.map) mt.color.convertLinearToSRGB(); } if (mt.map) mt.map.colorSpace = THREE.SRGBColorSpace; if (/Leav|Grass|Flower|Clover|Pine/i.test(mt.name)) { mt.alphaTest = 0.45; mt.transparent = false; mt.side = THREE.DoubleSide; addWind(mt, /Grass|Clover|Flower/i.test(mt.name) ? 0.08 : 0.012, false); } }); } });
    T[ch.name] = { obj: ch, sy: s.y || 1, sx: s.x, sz: s.z, cx: c.x, cz: c.z, minY: b.min.y, prio };
  }
}
// животные: GLB, сконвертированные из FBX Quaternius (только нужные клипы) — в 2.5 раза меньше и без долгого разбора FBX
async function loadAnim(key, url) {
  const gl = await loader.loadAsync(url); tick(); const o = gl.scene; o.animations = gl.animations;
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
// Масштаб построек и реквизита средневекового пака Quaternius. Герой — 1.75 м,
// при K = 3.2 дверь домика ≈ 2.3 м, забор ≈ 1 м, сиденье скамьи ≈ 0.5 м, колодец по пояс.
const K = 3.2;
const HOUSE = { x: -10.5, z: -8.5 }, WELL = { x: -2.5, z: -9.5 }, SHOP = { x: 6, z: 4.8 }, FIRE = { x: -3, z: 6.5 }, CHOP = { x: -12, z: 1.5 };
const PEN = { x: 15.5, z: -8, hw: 4.5, hd: 3.6 };
const MILL = { x: -36, z: -28 };   // на холме за опушкой, видна с поляны
const BEDS0 = { x: 1.2, z: -4.2, dx: 1.75, dz: 1.75, cols: 5 };
const bedPos = i => ({ x: BEDS0.x + (i % BEDS0.cols) * BEDS0.dx, z: BEDS0.z + Math.floor(i / BEDS0.cols) * BEDS0.dz });
const avoid = [];       // зоны без травы
const inAvoid = (x, z) => avoid.some(a => a.r ? Math.hypot(x - a.x, z - a.z) < a.r : (Math.abs(x - a.x) < a.hw && Math.abs(z - a.z) < a.hd));
// крупное (деревья, камни, постройки) не ставим у двери домика, в пруду, в саду, у мельницы
RESERVED.push({ x: HOUSE.x, z: HOUSE.z + 5.6, hw: 2.8, hd: 2.4 }, { x: MILL.x, z: MILL.z, r: 9 });
for (let i = 0; i < 4; i++) { const t = 0.68 + i * 0.1; RESERVED.push({ x: MILL.x * t, z: MILL.z * t, r: 3.5 + i * 0.8 }); }   // просвет на мельницу
const freeSpot = (x, z, pad = 0) => !isReserved(x, z, pad) && !colliders.some(c => Math.hypot(c.x - x, c.z - z) < c.r + pad)
  && !avoid.some(a => a.r ? Math.hypot(x - a.x, z - a.z) < a.r + pad * 0.6 : (Math.abs(x - a.x) < a.hw + pad && Math.abs(z - a.z) < a.hd + pad));
// прямоугольный коллайдер из отрезков (стены построек)
function rectSegs(cx, cz, x0, z0, x1, z1, rot = 0) {
  const c = Math.cos(rot), s = Math.sin(rot), P = (x, z) => [cx + x * c + z * s, cz - x * s + z * c];
  const p = [P(x0, z0), P(x1, z0), P(x1, z1), P(x0, z1)];
  for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1] }); }
}

const LOD_R = { high: 40, medium: 32, low: 26 };
let detailLod = null, treeLod = null;
const TREE_R = { high: 26, medium: 20, low: 15 };
let fireLight, fireMesh, fireUnlit, fire, decor, lantern, lanternGlow, amb, bedObjs = [], soilMat = [];
const animals = [];

function buildWorld() {
  // домик: стены первого этажа ±0.76 × ±0.83 модели, крыльцо до +1.07 (дверь смотрит на +z)
  make('House_1', { s: K, x: HOUSE.x, z: HOUSE.z, r: 0 });
  rectSegs(HOUSE.x, HOUSE.z, -0.78 * K, -0.82 * K, 0.78 * K, 0.86 * K);
  rectSegs(HOUSE.x, HOUSE.z, -0.27 * K, 0.86 * K, 0.27 * K, 1.09 * K);          // ступенька крыльца
  colliders.push({ x: HOUSE.x, z: HOUSE.z, r: 2.4 });
  avoid.push({ x: HOUSE.x, z: HOUSE.z + 0.2, hw: 0.95 * K, hd: 1.05 * K });
  inter.push({ id: 'house', x: HOUSE.x + 0.2, z: HOUSE.z + 3.4, r: 1.6,
    label: () => 'Войти в дом', ok: () => true, act: () => IN.enter() });
  // фонарь у двери
  const LP = { x: HOUSE.x + 1.6, z: HOUSE.z + 0.86 * K + 1.1 };
  lantern = new THREE.PointLight(0xffb45c, 0, 11, 1.6); lantern.position.set(LP.x, 2.45, LP.z); scene.add(lantern);
  lanternGlow = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
  lanternGlow.position.copy(lantern.position); scene.add(lanternGlow);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 2.5, 6), new THREE.MeshStandardMaterial({ color: '#5a4029', roughness: 1 }));
  post.position.set(LP.x, 1.25, LP.z + 0.02); post.castShadow = true; scene.add(post);
  colliders.push({ x: LP.x, z: LP.z, r: 0.12 });
  make('Barrel', { s: K * 1.3, x: HOUSE.x - 1.6, z: HOUSE.z + 0.86 * K + 0.55 }); colliders.push({ x: HOUSE.x - 1.6, z: HOUSE.z + 0.86 * K + 0.55, r: 0.4 });
  make('Bench_2', { s: K * 0.82, x: HOUSE.x + 0.78 * K + 0.5, z: HOUSE.z + 0.6, r: Math.PI / 2 });
  colliders.push({ x: HOUSE.x + 0.78 * K + 0.5, z: HOUSE.z - 0.2, r: 0.35 }, { x: HOUSE.x + 0.78 * K + 0.5, z: HOUSE.z + 1.4, r: 0.35 });
  // мельница на холме, крылья к хутору и медленно вращаются
  const mill = make('Mill', { s: K, x: MILL.x, z: MILL.z, r: Math.atan2(-MILL.x, -MILL.z), y: heightAt(MILL.x, MILL.z) - 0.4 });
  spinMill(mill, 0.3);
  // тропинки
  const door = [HOUSE.x, HOUSE.z + 1.09 * K + 0.1];
  pathStrip([door, [HOUSE.x + 1.2, -2.2], [-1, 1], [3, 3], [SHOP.x - 1.2, SHOP.z - 1.4]], 0.75);
  pathStrip([[-1, 1], [FIRE.x, FIRE.z - 1.5]], 0.6);
  pathStrip([[HOUSE.x + 1.2, -2.2], [WELL.x, WELL.z + 1.6]], 0.55);
  pathStrip([[3, 3], [PEN.x - 2, PEN.z + PEN.hd + 0.3], [PEN.x, PEN.z + PEN.hd - 0.5]], 0.6);
  pathStrip([[HOUSE.x + 1.2, -2.2], [CHOP.x + 1.2, CHOP.z]], 0.55);
  // колодец (модель уходит на 0.25 под землю — шахта)
  const wellObj = make('Well', { s: K, x: WELL.x, z: WELL.z, r: 0.3, y: -0.25 * K });
  { // ствол колодца: внутри кольца не трава, а уходящая вниз тёмная кладка и вода на дне (нарисованная глубина)
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 4, 128, 128, 128);
    gr.addColorStop(0, '#0c1a20'); gr.addColorStop(0.42, '#10222a'); gr.addColorStop(0.5, '#1d2a2c'); gr.addColorStop(0.62, '#2a2d2b'); gr.addColorStop(0.86, '#4a4a46'); gr.addColorStop(1, '#5d5c57');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2;   // швы кладки
    for (let r = 74; r < 128; r += 13) { g.beginPath(); g.arc(128, 128, r, 0, 6.283); g.stroke(); }
    for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283, r0 = 74 + (i % 2) * 13; g.beginPath(); g.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); g.lineTo(128 + Math.cos(a) * (r0 + 13), 128 + Math.sin(a) * (r0 + 13)); g.stroke(); }
    g.fillStyle = 'rgba(150,200,215,.22)'; g.beginPath(); g.ellipse(112, 116, 26, 9, -0.5, 0, 6.283); g.fill();   // отблеск воды
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    // центр и внутренний радиус каменного кольца — по самой модели (у неё кольцо смещено от точки опоры)
    wellObj.updateMatrixWorld(true); const v = new THREE.Vector3(), ring = [];
    wellObj.traverse(m => { if (!m.isMesh) return; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y > -0.05 && v.y < 0.2) ring.push(v.x, v.z); } });
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); z0 = Math.min(z0, ring[i + 1]); z1 = Math.max(z1, ring[i + 1]); }
    const cx = ring.length ? (x0 + x1) / 2 : WELL.x, cz = ring.length ? (z0 + z1) / 2 : WELL.z;
    let rin = 9; for (let i = 0; i < ring.length; i += 2) rin = Math.min(rin, Math.hypot(ring[i] - cx, ring[i + 1] - cz));
    if (!(rin > 0.3 && rin < 2)) rin = 0.6;
    const hole = new THREE.Mesh(new THREE.CircleGeometry(rin + 0.02, 40), new THREE.MeshBasicMaterial({ map: tex, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    hole.rotation.x = -Math.PI / 2; hole.position.set(cx, groundY(cx, cz) + 0.02, cz); hole.name = 'wellShaft'; scene.add(hole);
  }
  colliders.push({ x: WELL.x, z: WELL.z, r: 1.15 }); avoid.push({ x: WELL.x, z: WELL.z, r: 2.1 });
  inter.push({ id: 'well', x: WELL.x, z: WELL.z + 1.6, r: 1.5,
    label: () => S.water >= S.canCap ? 'Лейка полная' : 'Набрать воды', ok: () => S.water < S.canCap,
    act: () => doAction('PickUp', 0.9, () => { S.water = S.canCap; sfx('water_1', 0.6); toast('Лейка полная'); updateBar(); }) });
  // лавка
  make('MarketStand_1', { s: K, x: SHOP.x, z: SHOP.z, r: -Math.PI / 2 + 0.3 });
  make('Crate', { s: K * 1.15, x: SHOP.x - 2.2, z: SHOP.z + 1.1, r: 0.3 }); make('Crate', { s: K, x: SHOP.x - 2.35, z: SHOP.z + 1.15, y: 0.6, r: 0.9 });
  make('Bags', { s: K, x: SHOP.x + 1.9, z: SHOP.z + 1.7 });
  make('Cart', { s: K, x: SHOP.x + 3.6, z: SHOP.z - 1.8, r: 0.9 });
  colliders.push({ x: SHOP.x, z: SHOP.z, r: 1.9 }, { x: SHOP.x - 2.25, z: SHOP.z + 1.1, r: 0.45 }, { x: SHOP.x + 1.9, z: SHOP.z + 1.7, r: 0.4 },
    { x: SHOP.x + 3.6 - 0.6, z: SHOP.z - 1.8 - 0.48, r: 0.9 }, { x: SHOP.x + 3.6 + 0.6, z: SHOP.z - 1.8 + 0.48, r: 0.9 });
  avoid.push({ x: SHOP.x + 0.8, z: SHOP.z, r: 3.6 });
  inter.push({ id: 'shop', x: SHOP.x - 1.2, z: SHOP.z + 1.8, r: 1.8, label: () => 'Лавка: купить и продать', ok: () => true, act: () => openShop() });
  // костёр и скамейки
  fireUnlit = make('Bonfire', { s: 2.6, x: FIRE.x, z: FIRE.z });
  fireMesh = make('Bonfire_Lit', { s: 2.6, x: FIRE.x, z: FIRE.z, shadow: false });
  fireMesh.traverse(m => { if (m.isMesh) [].concat(m.material).forEach(mt => { if (mt.name === 'Fire') mt.visible = false; }); });   // белые «шипы» заменяет живое пламя
  fire = createFire(scene, FIRE.x, FIRE.z, { ash: 2.1 });
  make('Bench_1', { s: K, x: FIRE.x, z: FIRE.z + 2, r: 0 }); make('Bench_1', { s: K, x: FIRE.x - 2.1, z: FIRE.z + 0.2, r: -Math.PI / 2 });   // спинкой от огня: сидящий смотрит на костёр
  colliders.push({ x: FIRE.x - 0.55, z: FIRE.z + 2.05, r: 0.42 }, { x: FIRE.x + 0.55, z: FIRE.z + 2.05, r: 0.42 }, { x: FIRE.x - 2.15, z: FIRE.z - 0.35, r: 0.42 }, { x: FIRE.x - 2.15, z: FIRE.z + 0.75, r: 0.42 });
  make('WoodLog', { s: 0.3, x: FIRE.x + 2.1, z: FIRE.z - 0.3, r: 0.4 });
  fireLight = new THREE.PointLight(0xff9a3c, 0, 14, 1.5); fireLight.position.set(FIRE.x, 1.1, FIRE.z); scene.add(fireLight);
  colliders.push({ x: FIRE.x, z: FIRE.z, r: 0.75 }); avoid.push({ x: FIRE.x, z: FIRE.z, r: 3.2 });
  inter.push({ id: 'fire', x: FIRE.x, z: FIRE.z + 1.3, r: 1.7,
    label: () => S.fire ? 'Посидеть у костра' : (S.prod.wood > 0 ? 'Разжечь костёр (1 полено)' : 'Нужны дрова для костра'),
    ok: () => S.fire || S.prod.wood > 0,
    act: () => { if (!S.fire) { S.prod.wood--; S.fire = true; sfx('wood_drop', 0.7); done('fire'); updateBar(); toast('Костёр разгорелся'); } else sitDown(); } });
  // колода для дров: пень с кольцами, топор вбит лезвием в срез
  make('WoodLog', { s: 0.32, x: CHOP.x - 1.1, z: CHOP.z - 1.25, r: 0.2 }); make('WoodLog', { s: 0.32, x: CHOP.x - 1.2, z: CHOP.z - 0.6, r: 0.1 });
  make('WoodLog', { s: 0.32, x: CHOP.x - 1.15, z: CHOP.z - 0.92, y: 0.32, r: 0.15 });
  buildStump(CHOP.x, CHOP.z);
  colliders.push({ x: CHOP.x, z: CHOP.z, r: 0.55 }, { x: CHOP.x - 1.15, z: CHOP.z - 0.9, r: 0.85 }); avoid.push({ x: CHOP.x - 0.5, z: CHOP.z - 0.5, r: 2.4 });
  inter.push({ id: 'chop', x: CHOP.x + 1.1, z: CHOP.z + 0.4, r: 1.5, label: () => 'Наколоть дров', ok: () => true,
    act: () => doAction('Punch', 0.75, () => { sfx('chop_' + (1 + (Math.random() * 3 | 0)), 0.8); S.chops++; if (S.chops % 2 === 0) { S.prod.wood++; popAt(CHOP.x, 1.2, CHOP.z, '+1 полено'); progress('wood'); updateBar(); } }) });
  // загон
  const fenceH = 0.32 * K;
  const fenceLine = (ax, az, bx, bz, gate) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 2.4)), ang = Math.atan2(bz - az, bx - ax);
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
  // хлев за загоном (Г-образный: корпус и пристройка); K чуть меньше — дальний план
  const KS = 2.9, ST = { x: px + 2, z: pz - hd - 6 };
  make('Stable', { s: KS, x: ST.x, z: ST.z, r: Math.PI });
  // при r = π: мир = центр − (модель − центр_коробки) · KS; центр коробки (−1.31, 0.385)
  const sx = mx => ST.x - (mx + 1.31) * KS, sz = mz => ST.z - (mz - 0.385) * KS;
  rectSegs(0, 0, sx(0.77), sz(0.44), sx(-3.42), sz(-0.8)); rectSegs(0, 0, sx(0.77), sz(1.72), sx(-0.77), sz(0.44));
  colliders.push({ x: (sx(0.77) + sx(-3.42)) / 2, z: (sz(0.44) + sz(-0.8)) / 2, r: 1.6 });
  avoid.push({ x: (sx(1.04) + sx(-3.66)) / 2, z: (sz(2.05) + sz(-1.28)) / 2, hw: 2.4 * KS, hd: 1.7 * KS });
  RESERVED.push({ x: (sx(1.04) + sx(-3.66)) / 2, z: (sz(2.05) + sz(-1.28)) / 2, hw: 2.5 * KS, hd: 1.8 * KS });
  make('Hay', { s: K * 1.4, x: px - hw + 1, z: pz - hd + 0.9 }); make('Hay', { s: K * 1.3, x: px - hw + 1.9, z: pz - hd + 0.8, r: 1 });
  make('Hay', { s: K * 1.3, x: px - hw + 1.4, z: pz - hd + 0.85, y: 0.25 * K * 1.4 * 0.75, r: 0.5 });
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
  avoid.push({ x: 12, z: 10, r: 5.5 });   // пруд — без травы
  // деревья на поляне (с коллайдерами): несколько уютных и случайные ближе к опушке
  const trees = ['CommonTree_3', 'CommonTree_4', 'CommonTree_5'], pines = ['Pine_2', 'Pine_5'];
  [[-19, -15], [4, -15.5], [-7, 16.5], [22, 2.5], [-12.5, 17.5]].forEach(([x, z], i) => {
    if (!freeSpot(x, z, 1.5)) return;
    make(trees[i % 3], { h: rand(6.5, 8.5), x, z, r: i }); colliders.push({ x, z, r: 0.6 }); avoid.push({ x, z, r: 1.2 });
  });
  let placed = 0, tries = 0;
  while (placed < (lowDetail ? 16 : 24) && tries++ < 3000) {
    const a = Math.random() * Math.PI * 2, r = rand(16, 29.5), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!freeSpot(x, z, 2.6) || Math.abs(Math.hypot(x + 2, z + 3) - 24) < 3.2) continue;   // не на круге камеры меню
    const pine = Math.random() < 0.3 + (r - 16) / 30;
    const name = pine ? pines[Math.random() * 2 | 0] : trees[Math.random() * 3 | 0];
    make(name, { h: pine ? rand(8, 11.5) : rand(6.5, 9), x, z, r: Math.random() * 6.28 });
    colliders.push({ x, z, r: 0.6 }); placed++;
  }
  for (let i = 0; i < 30; i++) {
    const a = Math.random() * 6.28, r = rand(9, 29.5), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!freeSpot(x, z, 1.2)) continue;
    if (Math.random() < 0.35) { const h = rand(0.6, 1.5); make('Rock_Medium_' + (1 + (Math.random() * 3 | 0)), { h, x, z, r: Math.random() * 6, y: -0.1 }); colliders.push({ x, z, r: 0.35 + h * 0.45 }); }
    else make(Math.random() < 0.5 ? 'Bush_Common' : 'Bush_Common_Flowers', { h: rand(0.9, 1.4), x, z, r: Math.random() * 6 });
  }
  // жизнь на поляне: рощицы, берёзы, кусты, камни, брёвна, пни, стога, фонари, указатель, цветы
  decor = buildDecor({ scene, T, make, colliders, segs, freeSpot, inter, touch: lowDetail, wind: (m, k) => addWind(m, k, true), P: { HOUSE, WELL, SHOP, FIRE, CHOP, PEN, K } });
  // лес вокруг: опушка из настоящих деревьев, дальше — спрайты до самых гор
  buildForest({ scene, renderer, T, touch: lowDetail, wind: (m, k) => addWind(m, k, true), isFree: (x, z, pad) => !isReserved(x, z, pad) && !inAvoid(x, z) });
  buildClouds(scene);
  // камушки-ступеньки к костру
  for (let i = 0; i < 5; i++) make('RockPath_Round_Small_' + (1 + i % 2), { s: 0.55, x: -1.5 - i * 0.35, z: 2 + i * 0.85, r: i, shadow: false });
  // трава гуще на поляне и не тратится под деревьями за опушкой
  scatterInstanced('Grass_Common_Short', lowDetail ? 380 : 760, 0.32, 0.55, 35);
  scatterInstanced('Grass_Wispy_Short', lowDetail ? 120 : 230, 0.35, 0.6, 35);
  scatterInstanced('Grass_Common_Tall', lowDetail ? 50 : 100, 0.5, 0.85, 34);
  scatterInstanced('Flower_3_Group', 70, 0.35, 0.55, 30);
  scatterInstanced('Flower_4_Group', lowDetail ? 25 : 40, 0.35, 0.6, 30);
  scatterInstanced('Clover_2', lowDetail ? 70 : 110, 0.18, 0.3, 30);
  scatterInstanced('Mushroom_Common', 18, 0.18, 0.3, 40, true);
  scatterInstanced('Pebble_Round_1', 60, 0.05, 0.1, 30);
  buildFireflies(); buildRain(); buildWater();
}
// пень-колода с годовыми кольцами и вбитым топором
function buildStump(x, z) {
  const H = 0.5;
  const ring = document.createElement('canvas'); ring.width = ring.height = 128; {
    const g = ring.getContext('2d'); g.fillStyle = '#c9a272'; g.fillRect(0, 0, 128, 128);
    for (let r = 4; r < 62; r += 3 + Math.random() * 3) { g.strokeStyle = `rgba(120,80,45,${0.25 + Math.random() * 0.3})`; g.lineWidth = 1 + Math.random(); g.beginPath(); g.ellipse(64 + Math.random() * 2, 64, r, r * 0.97, 0, 0, 6.29); g.stroke(); }
    g.strokeStyle = 'rgba(60,40,25,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(64, 64); g.lineTo(118, 52); g.stroke();   // трещина
    g.strokeStyle = '#6b4a2c'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 60, 0, 6.29); g.stroke();
  }
  const topT = new THREE.CanvasTexture(ring); topT.colorSpace = THREE.SRGBColorSpace;
  const bark = new THREE.MeshStandardMaterial({ color: '#6e4b2e', roughness: 1, flatShading: true });
  const cut = new THREE.MeshStandardMaterial({ map: topT, roughness: 1 });
  const geo = new THREE.CylinderGeometry(0.44, 0.52, H, 14, 1);
  { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { const k = 1 + Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 5) * 0.07; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } geo.computeVertexNormals(); }
  const stump = new THREE.Mesh(geo, [bark, cut, bark]);
  stump.position.set(x, H / 2, z); stump.castShadow = stump.receiveShadow = true; scene.add(stump);
  // топор: рукоять вдоль +y модели (голова сверху), лезвие смотрит в −x. Поворот на 118° вокруг z:
  // лезвие уходит вниз в срез, рукоять торчит вверх-вбок под ~28°
  const axe = make('Axe', { h: 0.85, noAdd: true }), inner = axe.children[0];
  axe.rotation.set(0, 0.6, 2.06, 'YXZ'); axe.updateMatrixWorld(true);
  const edge = inner.localToWorld(new THREE.Vector3(-0.8, 2.02, 0));          // середина лезвия в координатах модели
  axe.position.set(x + 0.06, H - 0.07, z + 0.03).sub(edge);
  axe.traverse(m => { if (m.isMesh) { m.castShadow = true; } });
  scene.add(axe);
}
function groundY(x, z) { return heightAt(x, z); }   // 0 на всей поляне (r < 31)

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
    // на телефоне (узкий портретный кадр) — сетка 3×3, чтобы камера отсекала невидимые клетки; на ПК один меш (меньше вызовов)
    const G = isTouch ? 3 : 1, cells = Array.from({ length: G * G }, () => []), span = (R + 1) * 2 / G;
    mats.forEach(M => { const cx = Math.min(G - 1, Math.max(0, Math.floor((M.elements[12] + R + 1) / span))), cz = Math.min(G - 1, Math.max(0, Math.floor((M.elements[14] + R + 1) / span))); cells[cz * G + cx].push(M); });
    for (const list of cells) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(m.geometry, mat.length === 1 ? mat[0] : mat, list.length);
      list.forEach((M, i) => im.setMatrixAt(i, M.clone().multiply(local)));
      im.receiveShadow = true; im.castShadow = false; im.computeBoundingSphere(); scene.add(im);
    }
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
  if (AC.pouring()) return;   // из лейки уже льётся своя струя (actions.js)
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
    popAt(p.x, 1.3, p.z, `+${n} ${CROPS[id].name.toLowerCase()}`); if (!AC.produceInHands()) flyProduce(id, p.x, p.z); progress('harvest'); refreshBed(i); updateBar();
  });
  if (!b.w) return doAction('PickUp', 0.8, () => { S.water--; b.w = true; X.watered(b); splash(p.x, p.z); sfx('water_2', 0.45); progress('water'); refreshBed(i); updateBar(); });
}
const ROOT_SINK = { carrot: [0, 0.12, 0.3, 0.36] };   // доля высоты модели под землёй по стадиям
function refreshBed(i) {
  shadowCache.invalidate();   // грядка поменялась — запечь тень заново
  const o = bedObjs[i], b = S.bed[i]; const vis = i < S.beds;
  o.soil.visible = vis;
  const key = vis && b.c ? b.c + b.st : '';
  if (o.key !== key) {
    o.holder.clear(); o.key = key;
    if (key) {
      const name = CROPS[b.c].model + '_' + (b.st + 1), m = make(name, { s: 0.55, noAdd: true }); m.rotation.y = i * 1.3;
      // корнеплод сидит в земле: над грядкой — ботва и «плечики»
      const sink = (ROOT_SINK[b.c] || [])[b.st] || 0; if (sink && T[name]) m.position.y = -T[name].sy * 0.55 * sink;
      o.holder.add(m); o.holder.userData.pop = 0;
    }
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
  // понятно, когда можно доить: сколько ждать или что уже на сегодня всё
  if (d.product && an.rec.fed === true) return `Погладить · ${d.verb.toLowerCase()} через ${Math.max(1, Math.ceil(an.rec.ready))} мин`;
  if (d.product && an.rec.fed === 'done') return `Погладить · ${d.verb.toLowerCase()} — завтра`;
  return `Погладить: ${d.name.toLowerCase()}`;
}
function animalOk(an) { const d = ANIMALS[an.rec.k]; if (!an.rec.fed && d.product) return S.feed > 0 || (S.crops.wheat || 0) > 0; return true; }
function animalAct(an) {
  const d = ANIMALS[an.rec.k], r = an.rec, g = an.a.g.position;
  if (!r.fed && d.product) return doAction('PickUp', 0.8, () => {
    if (S.feed > 0) S.feed--; else S.crops.wheat--;
    r.fed = true; r.ready = d.time; sfx('feed', 1, { x: g.x, z: g.z }); sfx('eat', 0.8, { x: g.x, z: g.z, delay: 1.4 }); popAt(g.x, 1.6, g.z, 'Ням'); progress('feed'); updateBar();
  });
  if (d.product && r.fed === true && r.ready <= 0) return doAction('PickUp', 0.9, () => {
    S.prod[d.product] = (S.prod[d.product] || 0) + 1; r.milks = (r.milks || 0) + 1;
    r.fed = r.milks >= (d.perDay || 1) ? 'done' : false;   // корову можно снова покормить и подоить ещё раз за день
    sfx('collect'); if (r.fed === false) setTimeout(() => toast(`${d.name} снова проголодается — покорми, и через ${d.time} мин можно ${d.verb.toLowerCase()} ещё раз`), 900);
    popAt(g.x, 1.6, g.z, `+1 ${PRODUCTS[d.product].name.toLowerCase()}`); progress('collect'); updateBar();
  });
  return doAction('Idle', 0.6, () => { an.heart = 1.2; animalCall(an.rec.k, g.x, g.z, { pet: true }); popAt(g.x, 1.8, g.z, '♥'); r.petted = true; progress('pet'); });
}
const ANIMAL_WALK = 0.5;   // м/с — неспешный шаг по загону
// скорость опорного копыта в клипе WalkSlow (м/с при timeScale 1) — меряем один раз на вид животного
function walkGroundSpeed(a) {
  const src = a.src; if (src.userData.walkGS !== undefined) return src.userData.walkGS;
  const act = a.acts.WalkSlow; if (!act) return (src.userData.walkGS = 0);
  const g = a.g, prev = a.mixer._actions.map(x => [x, x.enabled, x.time, x.getEffectiveWeight(), x.isRunning()]);
  a.mixer.stopAllAction(); act.reset(); act.setEffectiveWeight(1); act.play();
  const dur = act.getClip().duration, N = 48, feet = ['FrontFootL', 'FrontFootR', 'BackFootL', 'BackFootR'], tr = {}, bones = {};
  a.obj.traverse(o => { if (o.isBone && feet.includes(o.name)) { bones[o.name] = o; tr[o.name] = []; } });
  const inv = new THREE.Matrix4(), v = new THREE.Vector3();
  for (let k = 0; k <= N; k++) { act.time = dur * k / N; a.mixer.update(0); g.updateMatrixWorld(true); inv.copy(g.matrixWorld).invert(); for (const f in bones) { bones[f].getWorldPosition(v).applyMatrix4(inv); tr[f].push([v.y, v.z]); } }
  const sp = [];
  for (const f in tr) { const ys = tr[f].map(p => p[0]), mn = Math.min(...ys), mx = Math.max(...ys); for (let k = 0; k < N; k++) if (tr[f][k][0] < mn + (mx - mn) * 0.2) sp.push((tr[f][k][1] - tr[f][k + 1][1]) / (dur / N)); }
  sp.sort((x, y) => x - y);
  a.mixer.stopAllAction(); a.cur = null;
  for (const [x, en, t, w, run] of prev) if (run) { x.reset(); x.time = t; x.setEffectiveWeight(w); x.enabled = en; x.play(); a.cur = x; }
  return (src.userData.walkGS = sp.length ? Math.max(0.1, sp[sp.length >> 1] * g.scale.x) : 0);
}
function updateAnimals(dt, gdt) {
  for (const an of animals) {
    const { a, rec } = an; a.mixer.update(dt); groundAnimated(a);
    if (rec.fed === true && rec.ready > 0) rec.ready -= gdt;
    if (CO.driveAnimal(an, dt)) continue;   // coop: у гостя животными в загоне управляет хозяин
    const g = a.g; const canWalk = !!a.acts.WalkSlow;
    an.wait -= dt;
    if (an.hold > 0) {   // с животным что-то делают: стоит спокойно, никуда не уходит
      an.hold -= dt; play(a, 'Idle', 0.4); an.tx = g.position.x; an.tz = g.position.z; an.v = 0;
      continue;
    }
    const dx = an.tx - g.position.x, dz = an.tz - g.position.z, dist = Math.hypot(dx, dz);
    // идём только вперёд, куда смотрим: сначала разворот на месте шагом, потом путь; разгон и остановка плавные,
    // темп шагов — по скорости, чтобы копыта не скользили
    const going = dist > 0.15 && canWalk;
    let turn = 0;
    if (going) {
      const want = Math.atan2(dx, dz), d = Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y));
      turn = Math.sign(d) * Math.min(Math.abs(d), dt * 1.1); g.rotation.y += turn;
      const align = Math.max(0, Math.cos(d)), slow = Math.min(1, dist / 0.8);
      an.vWant = ANIMAL_WALK * align * align * (0.35 + 0.65 * slow);
    } else an.vWant = 0;
    an.v = (an.v || 0) + ((an.vWant || 0) - (an.v || 0)) * Math.min(1, dt * 1.8);
    if (an.v > 0.004) { g.position.x += Math.sin(g.rotation.y) * an.v * dt; g.position.z += Math.cos(g.rotation.y) * an.v * dt; }
    g.position.x = clamp(g.position.x, PEN.x - PEN.hw + 0.9, PEN.x + PEN.hw - 0.9); g.position.z = clamp(g.position.z, PEN.z - PEN.hd + 0.9, PEN.z + PEN.hd - 0.9);
    const stepping = canWalk && (an.v > 0.06 || (going && Math.abs(turn) > dt * 0.3));
    if (stepping) {
      play(a, 'WalkSlow', 0.45);
      const gs = walkGroundSpeed(a) || 0.68;
      a.acts.WalkSlow.timeScale = clamp(Math.max(an.v, Math.abs(turn) / dt * 0.25) / gs, 0.35, 1.4);
    } else {
      play(a, 'Idle', 0.5);
      if (an.wait < 0) {
        an.wait = rand(5, 14);
        if (canWalk) { an.tx = PEN.x + rand(-PEN.hw + 1.3, PEN.hw - 1.3); an.tz = PEN.z + rand(-PEN.hd + 1.3, PEN.hd - 1.3); }
        else { g.rotation.y += rand(-1.2, 1.2); }
      }
    }
  }
  for (const an of animals) AC.animalPost(an, dt, an.a.cur === an.a.acts.WalkSlow);   // голова, хвост, еда, ласка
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
    const c = bedPos(t.bed), h = 0.725, m = kind === 'water' ? 0.32 : 0.04, dx = px - c.x, dz = pz - c.z;   // сажать и рвать — у самого края
    if (Math.abs(dx) > Math.abs(dz)) return { x: c.x + Math.sign(dx || 1) * (h + m), z: c.z + clamp(dz, -h * 0.5, h * 0.5), fx: c.x, fz: c.z };
    return { x: c.x + clamp(dx, -h * 0.5, h * 0.5), z: c.z + Math.sign(dz || 1) * (h + m), fx: c.x, fz: c.z };
  }
  if (t.animal) {   // по эллипсу вокруг животного: сбоку ближе, спереди и сзади дальше
    const an = t.animal, g = an.a.g, ry = g.rotation.y, dx = px - g.position.x, dz = pz - g.position.z;
    let lx = dx * Math.cos(ry) - dz * Math.sin(ry), lz = dx * Math.sin(ry) + dz * Math.cos(ry);
    if (kind === 'feed') { lx = Math.sign(lx || 1) * 1.0; lz = 0.85; }            // кормим у морды, чуть сбоку — голова не упирается в героя
    else if (kind === 'milk') { lx = Math.sign(lx || 1); lz = -0.3; }               // доим сбоку, у вымени (задняя половина)
    else if (kind === 'collect') { lx = Math.sign(lx || 1); lz = Math.sign(lz || 1) * 0.12; }
    else if (kind === 'pet') { lx = Math.sign(lx || 1); lz = 0.05; }               // гладим сбоку, по спине
    const l = Math.hypot(lx, lz) || 1;
    const pad = kind === 'feed' ? 0.3 : 0;   // у морды — на шаг дальше: голова не упирается в героя
    const a = an.hw + 0.38 + pad, b = an.hl + 0.3 + pad, ux = lx / l, uz = lz / l, r = 1 / Math.sqrt((ux / a) ** 2 + (uz / b) ** 2);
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
  const D = CH.playAction(kind, { face: f, target: t, spot: sp, onDone: () => hidden.forEach(o => { o.visible = true; }) });
  if (!D) { busy = dur; busyFn = fn; P.fnAt = dur * 0.45; return; }
  busy = D; P.fnAt = D * (1 - (CH.ACTIONS[kind].hit ?? 0.5));
  if (t && t.animal) t.animal.hold = D + 0.8;
  // ловкость: часть действия игрок ведёт сам (держит E или попадает в зелёную зону)
  const pre = t && t.bed !== undefined ? S.bed[t.bed].c : null;
  skill = SKILLS[kind] ? { ...SKILLS[kind], kind, D, t, on: false, done: false, perfect: false, wasHeld: false, flash: 0 } : null;
  const sk = skill;   // [fix4:coop2] в игре вместе fn может выполниться чуть позже (по очереди, coop.js guardAct) — «в самый раз» не теряем
  busyFn = () => { if (fn) fn(); if (sk && sk.perfect) perfectBonus(kind, t, pre); };
  busyFn = CO.guardAct(busyFn, kind, t);   // coop: пока шли и делали, грядку или животное мог опередить другой игрок — тогда не делаем второй раз (coop.js)
}
/* ---------------- ловкость в обычных делах (как на рыбалке, только проще и без проигрыша) ----------------
   a..b — отрезок действия в секундах его собственных часов; пока он идёт:
   • hold   — часы идут, только пока держишь E/кнопку; с зоной zone — отпусти в зелёной → «в самый раз»;
   • timing — часы почти стоят (замах), метка бежит по полосе; нажми E в зелёной зоне → «чистый удар».
   Промах ничего не отнимает: дело просто делается как обычно. */
const KEY_E = isTouch ? 'кнопку' : 'E';
const SKILLS = {
  chop:    { type: 'timing', a: 1.5,  b: 1.88, slow: 0.34, zone: [0.58, 0.86], title: 'Замах…',       hint: `${KEY_E} — в зелёной` },
  harvest: { type: 'timing', a: 0.72, b: 1.2,  slow: 0.42, zone: [0.56, 0.84], title: 'Тянем…',       hint: `${KEY_E} — в зелёной` },
  water:   { type: 'hold',   a: 0.75, b: 1.85, zone: [0.7, 0.95],             title: 'Поливаем',     hint: `держи ${KEY_E} · отпусти в зелёной` },
  milk:    { type: 'manual', a: 0.85, b: 3.05, n: 8,                        title: 'Доим',         hint: isTouch ? 'води пальцем вниз-вверх' : 'двигай мышь вниз-вверх' },
  collect: { type: 'hold',   a: 0.5,  b: 1.55,                                title: 'Собираем',     hint: `держи ${KEY_E}` },
  pet:     { type: 'hold',   a: 0.5,  b: 1.9,                                 title: 'Гладим',       hint: `держи ${KEY_E}` },
  fill:    { type: 'hold',   a: 0.35, b: 1.95,                                title: 'Крутим ворот', hint: `держи ${KEY_E}` },
};
let milkGame = null;   // дойка мышью: { pull 0..1, armed, hand, strokes, squirt, n, view }
const SKILL_IDLE = 2.5;   // [fix:core] не держит E / не доит столько секунд — дело доделывается само, как обычно (без бонуса)
// потянуть: вниз — сжать и потянуть сосок; полный ход вниз после подъёма — струйка в ведро
function milkPull(dy) {
  const m = milkGame; if (!m) return;
  m.pull = clamp(m.pull + dy / 150, 0, 1);
  if (m.pull < 0.25) m.armed = true;
  if (m.armed && m.pull > 0.85) { m.armed = false; m.strokes++; m.squirt++; m.hand ^= 1; }
}
let skill = null, keyHeld = false, ptrHeld = false, actRepeat = false;
const actHeld = () => keyHeld || ptrHeld;
function skillShow(on) {
  const ui = $('skillUI'); ui.classList.toggle('show', on); if (!on) { ui.classList.remove('ok'); return; }
  $('skT').textContent = skill.title; $('skH').textContent = skill.hint;
  const z = $('skZ'); if (skill.zone) { z.style.display = 'block'; z.style.left = skill.zone[0] * 100 + '%'; z.style.width = (skill.zone[1] - skill.zone[0]) * 100 + '%'; } else z.style.display = 'none';
  $('skM').style.display = skill.type === 'timing' ? 'block' : 'none'; $('skP').style.width = '0';
}
function skillFinish(perfect) {
  skill.done = true; skill.perfect = perfect;
  if (perfect) { $('skillUI').classList.add('ok'); $('skT').textContent = PERFECT[skill.kind] || 'Ловко!'; $('skH').textContent = ''; skill.flash = 0.7; sfx('pop_1', 0.5); }
  else skillShow(false);
}
const PERFECT = { chop: 'Чистый удар!', harvest: 'Ловкий рывок!', water: 'В самый раз!', milk: 'Полное ведро!' };
// множитель хода часов действия на этот кадр
function skillRate(dt) {
  const k = skill, el = k.D - busy;
  if (k.done) { if (k.flash > 0 && (k.flash -= dt) <= 0) skillShow(false); return 1; }
  if (el < k.a) return 1;
  if (!k.on) { k.on = true; skillShow(true); }
  if (k.t && k.t.animal) k.t.animal.hold = Math.max(k.t.animal.hold, 1.5);   // пока возимся, животное не уходит
  if (k.type === 'manual') {
    // дойка от первого лица: часы действия стоят, пока игрок сам не надоит ведро мышью
    if (!milkGame) { milkGame = { pull: 0, armed: true, hand: 0, strokes: 0, squirt: 0, n: k.n, view: null, t0: performance.now() }; CH.setFirstPerson(true); }
    $('skP').style.width = (milkGame.strokes / k.n * 100).toFixed(1) + '%';
    if (milkGame.strokes < k.n) {   // [fix:core] не тянет вымя SKILL_IDLE·1,6 с — доим «по времени», как обычно
      if (milkGame.pull !== k.p0) { k.p0 = milkGame.pull; k.idle = 0; return 0; }
      if ((k.idle = (k.idle || 0) + dt) < SKILL_IDLE * 1.6) return 0;
    }
    const fast = milkGame.strokes >= k.n && (performance.now() - milkGame.t0) / 1000 < k.n * 1.6;   // ровный уверенный ритм
    milkGame = null; CH.setFirstPerson(firstPerson); skillFinish(fast);
    busy = Math.min(busy, k.D - k.b);   // остаток «дойки по времени» пропускаем: сразу убираем ведро
    return 1;
  }
  const p = clamp((el - k.a) / (k.b - k.a), 0, 1);
  if (k.type === 'timing') {
    $('skM').style.left = (p * 100).toFixed(1) + '%';
    if (p >= 1) { skillFinish(false); return 1; }
    return k.slow;
  }
  $('skP').style.width = (p * 100).toFixed(1) + '%';
  if (p >= 1) { skillFinish(false); return 1; }
  if (actHeld()) { k.wasHeld = true; k.idle = 0; return 1; }
  if (k.zone && k.wasHeld && p >= k.zone[0]) { skillFinish(p <= k.zone[1]); return 1; }   // отпустил в зелёной
  if ((k.idle = (k.idle || 0) + dt) > SKILL_IDLE) { skillFinish(false); return 1; }   // [fix:core] не держит — доделываем как обычно
  return 0;
}
// [fix:core] ходьба или Esc во время ловкости — бросить дело (ничего не теряется, можно начать снова)
function skillCancel() {
  if (!skill || !skill.on || skill.done || busy <= 0) return false;
  if (milkGame) { milkGame = null; CH.setFirstPerson(firstPerson); }
  skillShow(false); skill = null; busy = 0; busyFn = null; CH.stopAction();
  return true;
}
const moveInput = () => Math.hypot(input.x + (keys.has('KeyD') || keys.has('ArrowRight')) - (keys.has('KeyA') || keys.has('ArrowLeft')), input.z + (keys.has('KeyS') || keys.has('ArrowDown')) - (keys.has('KeyW') || keys.has('ArrowUp')));
// нажатие во время замаха/рывка
function skillPress() {
  if (!skill || !skill.on || skill.done || skill.type !== 'timing' || actRepeat) return false;
  const p = clamp((skill.D - busy - skill.a) / (skill.b - skill.a), 0, 1);
  skillFinish(p >= skill.zone[0] && p <= skill.zone[1]);
  return true;
}
function perfectBonus(kind, t, crop) {
  const g = P.g.position;
  if (kind === 'chop') { S.prod.wood++; popAt(CHOP.x, 1.5, CHOP.z, 'Чистый удар! +1 полено'); progress('wood'); }
  else if (kind === 'water') {
    const b = t && t.bed !== undefined ? S.bed[t.bed] : null;
    if (b && b.c && b.st < 3) { b.t += CROPS[b.c].grow * 0.3; popAt(t.x, 1.1, t.z, 'В самый раз! Растёт быстрее'); } else popAt(g.x, 1.6, g.z, 'В самый раз!');
  } else if (kind === 'harvest') { const n = crop && CROPS[crop] ? Math.max(1, Math.round(CROPS[crop].sell * 0.25)) : 1; S.coins += n; popAt(g.x, 1.9, g.z, `Ловкий рывок! +${n} мон.`); sfx('coins_1', 0.4); }
  else if (kind === 'milk') { S.coins += 3; popAt(g.x, 1.9, g.z, 'Полное ведро! +3 мон.'); sfx('coins_1', 0.4); }
  updateBar();
}
// что нужно слою действий (actions.js)
function actionCtx() {
  return { scene, camera, renderer, make, colliders, inter, CHOP, WELL, PEN, ANIMALS, bedPos, bedObjs, soilMat, CROPS, sfx, animalCall, groundY,
    get S() { return S; }, get P() { return P; }, get animals() { return animals; }, milkGame: () => milkGame,
    target: () => currentTarget && !currentTarget.animal && currentTarget.bed === undefined ? { x: currentTarget.face ? currentTarget.face.x : currentTarget.x, z: currentTarget.face ? currentTarget.face.z : currentTarget.z, y: 0.6 }
      : currentTarget && currentTarget.animal ? { x: currentTarget.x, z: currentTarget.z, y: 0.9 } : currentTarget ? { x: currentTarget.x, z: currentTarget.z, y: 0.2 } : null };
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
function sitAt(x, z, r, msg) { const D = CH.sitOn({ x, z, y: 0.45, rot: r }); sitting = true; busy = D || 0.5; busyFn = null; if (msg) toast(msg); }
function collide(p) {
  if (IN.collide(p)) return;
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
// поверхность под ногами — для звука шагов (огород — земля, остальное — трава)
function surfaceAt(x, z) {
  if (Math.abs(x - (BEDS0.x + BEDS0.dx * 2)) < 4.6 && Math.abs(z - (BEDS0.z + BEDS0.dz)) < 3.2) return 'dirt';
  return 'grass';
}
function updatePlayer(dt) {
  if (busy > 0 && skill && skill.on && !skill.done) { if (moveInput() < 0.2) skill.still = true; else if (skill.still) skillCancel(); }   // [fix:core] пошёл — бросил дело (кто шёл ещё до начала — сперва отпустит)
  if (busy > 0 && skill) dt *= skillRate(dt);   // ловкость: часы действия идут, пока игрок его ведёт
  else if (skill) { skillShow(false); skill = null; }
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
    const sp = (run ? 4.6 : 3.1) * m * IN.walkMul();
    const len = Math.hypot(wx, wz) || 1;
    const ox = P.g.position.x, oz = P.g.position.z;
    const p = { x: ox + wx / len * sp * dt, z: oz + wz / len * sp * dt }; collide(p);
    P.g.position.x = p.x; P.g.position.z = p.z;
    if (!firstPerson) turnTo(P.g, Math.atan2(wx, wz), dt * 12);
    v = Math.hypot(p.x - ox, p.z - oz) / dt;
  }
  if (firstPerson && CH.playerMode() === 'loco') turnTo(P.g, camYaw + Math.PI, dt * 14);
  P.vel += (v - P.vel) * Math.min(1, dt * 14); if (!Number.isFinite(P.vel)) P.vel = 0;   // [fix:core] после кадра с dt = 0 не застревать в NaN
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
function act() { if (X.onAct()) return; if (skillPress()) return; if (busy > 0 || !P || P.approach) return; if (!currentTarget && EV.onAct()) return; /* [fix:content] звезда — только когда у E нет другого дела */ if (actRepeat && (sitting || !currentTarget || !currentTarget.ok())) return; if (sitting) { standUp(); return; } const t = currentTarget; if (!t) return; if (!t.ok()) { sfx('click', 0.3); toast(t.label()); return; } t.act(); }

/* ---------------- время, погода, свет ---------------- */
const C = (h) => new THREE.Color(h);
// палитры: ночь → синий час → золотой час → день (смешиваются по высоте солнца)
const PAL = {
  day:   { top: C('#3f8fdc'), hor: C('#cfe4ee'), sun: C('#ffeccc'), hemiS: C('#dfe9f0'), hemiG: C('#6f7d4c'), sunI: 2.7, hemiI: 1.05, exp: 0.95 },
  gold:  { top: C('#5670bd'), hor: C('#f6c28e'), sun: C('#ffb877'), hemiS: C('#f3d0b4'), hemiG: C('#5e5236'), sunI: 2.5, hemiI: 0.95, exp: 1.1 },
  dusk:  { top: C('#2c3a78'), hor: C('#e98f6e'), sun: C('#ff8a55'), hemiS: C('#c89aa8'), hemiG: C('#3a2e4a'), sunI: 0.8, hemiI: 0.6, exp: 1.12 },
  night: { top: C('#070c22'), hor: C('#1c2a4c'), sun: C('#9fb6ff'), hemiS: C('#3a4f7a'), hemiG: C('#16161f'), sunI: 0.55, hemiI: 0.62, exp: 1.3 },
};
const tmpA = new THREE.Color();
let palK = [0, 0, 0];
function pal(key) {
  const [k1, k2, k3] = palK, n = PAL.night[key];
  if (typeof n === 'number') return lerp(lerp(lerp(n, PAL.dusk[key], k1), PAL.gold[key], k2), PAL.day[key], k3);
  return (PALC[key] || (PALC[key] = new THREE.Color())).copy(n).lerp(PAL.dusk[key], k1).lerp(PAL.gold[key], k2).lerp(PAL.day[key], k3);   // [perf] без нового цвета на каждый вызов
}
const PALC = {}, RAIN_GREY = new THREE.Color('#8e979e'), _grey = new THREE.Color();
let dayF = 1;
const MENU_FOCUS = new THREE.Vector3(1, 0, -3);
const ENV = { hor: new THREE.Color(), sun: new THREE.Color(), dayF: 1, rain: false, camera };   // для облаков и мира
function updateLight(hOverride) {
  const h = hOverride ?? S.min / 60;
  const ang = Math.PI * (h - 5) / 15, elev = Math.sin(ang);
  dayF = smooth(-0.05, 0.3, elev);
  palK = [smooth(-0.26, -0.02, elev), smooth(-0.04, 0.12, elev), smooth(0.14, 0.55, elev)];
  const rainK = SEA.rainK(S);   // 0…0,55 плавно: небо сереет до дождя и проясняется после (seasons.js)
  const top = pal('top'), hor = pal('hor'), sc = pal('sun');
  if (rainK) { const grey = _grey.copy(RAIN_GREY).multiplyScalar(0.35 + 0.65 * dayF); top.lerp(grey, rainK); hor.lerp(grey, rainK); }
  const golden = (1 - smooth(0.08, 0.5, elev)) * smooth(-0.12, 0.02, elev);
  skyU.top.value.copy(top); skyU.hor.value.copy(hor); skyU.sunCol.value.copy(sc).multiplyScalar(smooth(-0.06, 0.04, elev) * Math.max(0, 1 - rainK * 1.5));
  skyU.uGold.value = golden * (1 - rainK); skyU.uMoon.value = (1 - smooth(-0.2, 0.05, elev)) * (1 - rainK);
  scene.fog.color.copy(hor); scene.fog.near = lerp(35, 14, rainK / 0.55); scene.fog.far = lerp(470, 170, rainK / 0.55);   // плавно (seasons.js)
  ENV.hor.copy(hor); ENV.sun.copy(sc); ENV.dayF = dayF; ENV.rain = S.rain > 0;
  // [perf] направление света, плавная смена солнце→луна, перезапекание тени без рывков — sunlight.js
  const lit = sunlight.update(ang, elev, CR.focus() || (P ? P.g.position : MENU_FOCUS), skyU.moonDir.value, !IN.inside), sd = lit.dir;   // в доме свет ставит interior.js (placeSun); CR.focus — фото-режим: тени там, куда смотрит камера (crafts.js)
  sunlight.skyDir(ang, elev, skyU.sunDir.value);
  sun.color.copy(sc); sun.intensity = pal('sunI') * (1 - rainK * 0.6) * lit.k;
  hemi.color.copy(pal('hemiS')); hemi.groundColor.copy(pal('hemiG')); hemi.intensity = pal('hemiI') * (1 - rainK * 0.15);
  renderer.toneMappingExposure = pal('exp') + rainK * 0.08 + (IN.inside ? 0.12 : 0);
  stars.material.opacity = (1 - dayF) * (1 - rainK) * 0.9;
  const night = 1 - dayF;
  lantern.intensity = night * 9; lanternGlow.material.color.setRGB(1, 0.75, 0.4).multiplyScalar(0.4 + night * 0.8);
  flies.material.opacity = smooth(0.4, 0.9, night) * (1 - rainK) * 0.95;
  ENV.golden = golden; ENV.night = 1 - smooth(-0.22, 0.04, elev); ENV.elev = elev; ENV.sunDir = sd; ENV.hour = h; ENV.rainK = rainK;
  ENV.inside = IN.inside; ENV.focus = P && mode !== 'menu' ? P.g.position : MENU_FOCUS; ENV.hearth = !!(S.house && S.house.fire);
  const oc = ENV.ocK || 0;   // пасмурность: туман, снегопад, гроза (seasons.js, прошлый кадр); rain — вес 0…1, а не да/нет
  post.setEnv({ golden: golden * (1 - rainK) * (1 - oc), night: ENV.night, rain: Math.max(rainK / 0.55, oc), inside: IN.inside, menu: mode === 'menu' });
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
  cook:    { t: () => 'Приготовить ужин в печи', n: () => 1 },
};
function newTasks() {
  const pool = ['water', 'plant', 'harvest', 'wood', 'sell', 'pet', ...X.taskPool()];
  pool.push(...BY.taskPool());   // куры, утки, пчёлы
  pool.push(...CR.taskPool());   // ремёсла (crafts.js)
  if (S.animals.some(a => ANIMALS[a.k].product)) pool.push('feed', 'collect');
  if (S.day >= 2) pool.push('cook');
  const pick = new Set(['water']);
  if (S.day === 1) { pick.add('plant'); pick.add('wood'); pick.add('fire'); }
  while (pick.size < 4) pick.add(pool[Math.random() * pool.length | 0]);
  if (Math.random() < 0.5 && !pick.has('fire')) pick.add('sit');
  S.tasks = [...pick].map(k => { const n = TASKS[k].n(); return { k, n, c: 0, text: TASKS[k].t(n) }; });
}
function progress(k, add = 1) {
  IN.stat(k, add);
  const t = S.tasks.find(x => x.k === k && x.c < x.n); if (!t) return;
  t.c = Math.min(t.n, t.c + add);
  if (CO.taskStep(t)) { renderTasks(); return; }   // coop: в игре вместе награду за дела платит только хозяин, один раз (coop.js)
  if (t.c >= t.n) {
    S.coins += 10; S.earned += 10; S.taskCoins = (S.taskCoins || 0) + 10; sfx('coins', 0.5); toast(`Дело сделано: ${t.text} · +10 монет`);
    if (S.tasks.every(x => x.c >= x.n)) { S.coins += 25; S.earned += 25; S.taskCoins += 25; setTimeout(() => { sfx('coins', 0.7); toast('Все дела дня сделаны! Бонус +25 монет'); }, 1200); }
  }
  renderTasks();
}
const done = k => progress(k, 99);
function renderTasks() {
  const ok = S.tasks.filter(t => t.c >= t.n).length;
  $('tasksN').textContent = `${ok}/${S.tasks.length}`;
  $('taskList').innerHTML = S.tasks.map(t => `<li class="${t.c >= t.n ? 'ok' : ''}"><i></i><span>${t.text}${t.n > 1 && t.c < t.n ? ` · ${t.c}/${t.n}` : ''}</span></li>`).join('');
}
// дела свёрнуты в одну строку «Дела на сегодня 1/4»; раскрыть — клик или Tab (выбор запоминается)
const setTasksMin = v => { $('tasks').classList.toggle('min', v); try { localStorage.setItem('tihiy-hutor-tasks', v ? 'min' : 'open'); } catch (e) {} placeToasts(); /* [fix4:perfui] */ };
$('tasks').classList.toggle('min', (() => { try { return localStorage.getItem('tihiy-hutor-tasks') !== 'open'; } catch (e) { return true; } })());
$('tasksH').onclick = () => setTasksMin(!$('tasks').classList.contains('min'));
$('tasksH').title = 'Tab — показать или свернуть';

/* ---------------- полное погружение: весь экран, тающий интерфейс ---------------- */
const fullOn = () => !!document.fullscreenElement;
const FULL_KEY = 'tihiy-hutor-full';
const wantFull = () => { try { return localStorage.getItem(FULL_KEY) !== '0'; } catch (e) { return true; } };
async function setFull(on, remember) {
  if (remember) { try { localStorage.setItem(FULL_KEY, on ? '1' : '0'); } catch (e) {} }
  try {
    if (on && !fullOn()) {
      const el = document.documentElement; if (!el.requestFullscreen) return;
      await el.requestFullscreen({ navigationUI: 'hide' });
      // Esc в полном экране открывает паузу, а не выбрасывает из игры (где браузер это умеет)
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {});
    } else if (!on && fullOn()) await document.exitFullscreen();
  } catch (e) { /* браузер не разрешил — играем в окне */ }
}
document.addEventListener('fullscreenchange', () => {
  const on = fullOn(); $('bFull').classList.toggle('on', on); $('pFull').textContent = on ? 'Выйти из полного экрана' : 'На весь экран';
  if (on && mode === 'play' && !fullHinted) { fullHinted = true; setTimeout(() => toast('F — выйти из полного экрана · H — спрятать интерфейс'), 900); }
});
let fullHinted = false;
$('bFull').onclick = () => { sfx('click', 0.3); setFull(!fullOn(), true); };
$('pFull').onclick = () => { sfx('click', 0.3); setFull(!fullOn(), true); };
// без мыши кнопки и курсор тают; любое движение мыши возвращает их
let idleT = 0, hudOff = false;
function wake() { idleT = 0; $('ui').classList.remove('idle'); }
if (!isTouch) for (const ev of ['mousemove', 'mousedown', 'wheel']) addEventListener(ev, wake, { passive: true });
function hudFrame(dt) {
  if (isTouch || mode !== 'play' || document.querySelector('.modal.show')) { if (idleT) wake(); return; }
  idleT += dt; if (idleT > 3.2) $('ui').classList.add('idle');
}
function toggleHud() { hudOff = !hudOff; $('ui').classList.toggle('hud-off', hudOff); toast(hudOff ? 'Интерфейс спрятан. H — вернуть' : 'Интерфейс на месте'); }

/* ---------------- сон, новый день ---------------- */
let sleeping = 0;   // [fix:core] идёт затемнение сна: время стоит, второй sleep() не меняет день ещё раз
function sleep() {
  if (CO.isGuest()) return;   // coop: ночь наступает, когда ложится хозяин хутора
  if (sleeping) return; const tok = sleeping = performance.now();   // [fix:core]
  const fade = $('fade'); fade.style.opacity = '1'; busy = 2.2; busyFn = null;
  setTimeout(() => {
    if (sleeping !== tok) { if (!sleeping) fade.style.opacity = '0'; return; } sleeping = 0;   // [fix:core] за время затемнения вышли в меню или загрузили другую игру
    const ok = S.tasks.filter(t => t.c >= t.n).length, earned = S.earned, forTasks = S.taskCoins || 0; S.taskCoins = 0;
    const noteIn = IN.newDay(ok, earned) || '';
    S.day++; S.totalDays++; S.min = DAY_START; S.fire = false; S.earned = 0;
    for (const b of S.bed) { if (b.c && b.w && b.st < 3) { b.st++; b.w = X.stageUp(b); b.t = 0; } else b.w = false; }
    for (const a of S.animals) { a.fed = false; a.ready = 0; a.petted = false; a.milks = 0; }
    SEA.newDay(S);   // погода на день: дождь, гроза, туман, снег (seasons.js)
    const note = (X.newDay() || '') + BY.newDay() + (CR.newDay() || '') + noteIn;   // BY — куры/утки/пчёлы, CR — ремёсла
    newTasks(); const evNote = EV.newDay(); renderTasks(); for (let i = 0; i < MAX_BEDS; i++) refreshBed(i);   // EV: гости, ярмарка, посылки на сегодня
    const w = IN.inside ? IN.wakeSpot() : null;   // в доме просыпаемся у кровати
    const lying = CH.playerMode() === 'lie';      // легли в кровать — утром встаём с неё
    if (!lying) { if (w) { P.g.position.set(w.x, 0, w.z); P.g.rotation.y = w.r; } else { P.g.position.set(HOUSE.x + 1, 0, HOUSE.z + 4.6); P.g.rotation.y = 0.3; } }
    sitting = false; P.approach = null; if (!lying) CH.setPlayer(P.a); else setTimeout(() => { busy = CH.getUp() + 0.1; busyFn = null; }, 700);
    save(); updateBar(); updateHud();
    fade.style.opacity = '0';
    info(`Утро, день ${S.day}`, `<p>Вчера сделано дел: ${ok}${forTasks ? ` (за них ${coinsW(forTasks)})` : ''}. Всего заработано за день: ${coinsW(earned)}, у тебя сейчас ${coinsW(S.coins)}.</p><p>Политые грядки за ночь подросли.${note}</p>${SEA.morningNote()}${evNote}`);
  }, 900);
}

/* ---------------- лавка ---------------- */
let shopTab = 'sell';
function openShop() { $('shop').classList.add('show'); renderShop(); sfx('door', 0.4); }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.modal').classList.remove('show'));
$('shopTabs').onclick = e => { const t = e.target.dataset.t; if (!t) return; shopTab = t; [...$('shopTabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === t)); renderShop(); };
function sellValue() {
  let v = 0; for (const id in S.crops) v += (S.crops[id] || 0) * SEA.sell(id, CROPS[id].sell);
  for (const id in S.prod) v += (S.prod[id] || 0) * SEA.sell(id, PRODUCTS[id].sell); return v + IN.dishesValue();
}
// [fix4:coop2] что продать — по нынешнему запасу; take() вычитает из запаса столько, сколько есть сейчас (не меньше 0), и возвращает это число
const take = (k, id) => () => { const o = S[k], n = Math.max(0, (o && o[id]) || 0); if (n) o[id] -= n; return n; };
function sellItems() {
  const items = [];
  for (const id in S.crops) if (S.crops[id] > 0) items.push([CROPS[id].name, S.crops[id], SEA.sell(id, CROPS[id].sell), take('crops', id)]);
  for (const id in S.prod) if (S.prod[id] > 0) items.push([PRODUCTS[id].name, S.prod[id], SEA.sell(id, PRODUCTS[id].sell), take('prod', id)]);
  for (const it of IN.dishItems()) items.push(it);
  return items;
}
function row(name, sub, btn, dis, fn) { return { html: `<div class="row"><div class="n"><b>${name}</b><small>${sub}</small></div><button class="btn${dis ? '' : ' honey'}" ${dis ? 'disabled' : ''} data-fn="${fn}">${btn}</button></div>` }; }
const shopFns = {};
function renderShop() {
  const body = $('shopBody'); const rows = []; let k = 0; const reg = (fn) => { const id = 'f' + (k++); shopFns[id] = fn; return id; };
  if (shopTab === 'sell') {
    const items = sellItems();   // [fix4:coop2]
    if (!items.length) rows.push({ html: '<p>Пока нечего продать. Урожай, молоко, шерсть, дрова, рыбу, фрукты, грибы, ягоды и блюда из печи принимают здесь.</p>' });
    items.forEach(([n, c, p, take]) => rows.push(row(`${n} × ${c}`, `по ${coinsW(p)}`, `+${c * p}`, false, reg(() => { const got = take(); if (!(got > 0)) return; S.coins += got * p; S.earned += got * p; sfx('coins', 0.6); progress('sell'); }))));
    if (items.length > 1) rows.push(row('Продать всё', '', `+${sellValue()}`, false, reg(() => { let v = 0; for (const it of sellItems()) v += it[3]() * it[2]; if (!(v > 0)) return; S.coins += v; S.earned += v; sfx('coins', 0.6); progress('sell'); })));   // [fix4:coop2] вычитанием, без обнуления словарей
  } else if (shopTab === 'seeds') {
    rows.push({ html: '<p>Пакетик — 1 грядка. Полить можно раз в стадию; спелое собирай.</p>' });
    for (const id of CROP_IDS) { const c = CROPS[id]; if (c.rare) continue;   /* редкие семена — у купца и от соседей (events.js) */ rows.push(row(`${c.name} <small style="font-weight:600;color:#6c7560">есть ${S.seeds[id] || 0}</small>`, `продаётся по ${c.sell} · растёт ${Math.round(c.grow * 3 / 60 * 10) / 10} мин`, `${c.seed} ×1`, S.coins < c.seed, reg(() => { S.coins -= c.seed; S.seeds[id] = (S.seeds[id] || 0) + 1; sfx('click', 0.4); }))); }
  } else if (shopTab === 'home') {
    rows.push(...IN.homeRows(row, reg));
  } else if (shopTab === 'farm') {
    if (S.beds < MAX_BEDS) { const pr = BED_PRICES[S.beds]; rows.push(row('Ещё одна грядка', `сейчас ${S.beds} из ${MAX_BEDS}`, `${pr}`, S.coins < pr, reg(() => { S.coins -= pr; S.beds++; refreshBed(S.beds - 1); sfx('dig_1', 0.6); }))); }
    rows.push(row('Сено ×5', `корм для животных, есть ${S.feed}`, '12', S.coins < 12, reg(() => { S.coins -= 12; S.feed += 5; sfx('wood_drop', 0.5); })));
    if (S.canCap < 20) { const pr = S.canCap < 14 ? 70 : 160; rows.push(row('Лейка побольше', `${S.canCap} → ${S.canCap < 14 ? 14 : 20} поливов`, `${pr}`, S.coins < pr, reg(() => { S.coins -= pr; S.canCap = S.canCap < 14 ? 14 : 20; S.water = S.canCap; }))); }
    for (const k in ANIMALS) { const d = ANIMALS[k], have = S.animals.filter(a => a.k === k).length; if (have >= 3) continue; rows.push(row(d.name, d.product ? `даёт: ${PRODUCTS[d.product].name.toLowerCase()} · есть ${have}` : `просто радует · есть ${have}`, `${d.price}`, S.coins < d.price || S.animals.length >= 8, reg(() => { S.coins -= d.price; const rec = { k, fed: false, ready: 0, petted: false }; S.animals.push(rec); spawnAnimal(rec, S.animals.length - 1); sfx('coins', 0.5); toast(`${d.name} уже в загоне`); }))); }
  }
  X.shopRows(shopTab, rows, row, reg);
  SEA.shopRows(shopTab, rows);   // сезонные цены и подсказки
  BY.shopRows(shopTab, rows, row, reg);
  CR.shopRows(shopTab, rows, row, reg);   // вкладка «Двор» (crafts.js → yard.js)
  EV.shopRows(shopTab, rows, row, reg);   // ярмарка: цены выше
  body.innerHTML = rows.map(r => r.html).join('');
  body.querySelectorAll('[data-fn]').forEach(b => b.onclick = () => CO.shopClick(b, id => { shopFns[id](); updateBar(); updateHud(); renderShop(); save(); }, renderShop));   // [fix4:coop2] в игре вместе — по очереди и по свежей лавке (coop.js)
}
function info(title, html) { $('infoT').textContent = title; $('infoB').innerHTML = html; $('info').classList.add('show'); }
$('infoOk').onclick = () => $('info').classList.remove('show');


/* ---------------- HUD ---------------- */
// [perf] текст меняем, только если он другой: запись того же текста всё равно заставляет браузер перерисовать панель
const setText = (id, v) => { const el = $(id); if (el.textContent !== v) el.textContent = v; };
function updateHud() { setText('time', clockStr()); setText('day', `День ${S.day}`); setText('coins', coinsW(S.coins)); }
// [fix:content] пояс: семена — одной ячейкой (выбранное видно, список — по нажатию; клавиши 1–0 как раньше),
// на узком экране и запасы — ячейкой со списком; ряд прокручивается колесом, пальцем и стрелками по краям
let barPop = null;   // открытый список: 'seeds' | 'more' | null
function updateBar() {
  const row = $('barRow'), pop = $('barPop'); let h = '', seeds = '', cur = '', m = '';
  CROP_IDS.forEach((id, i) => { const n = S.seeds[id] || 0; if (!n && S.sel !== id) return; seeds += `<button class="chip${S.sel === id ? ' sel' : ''}" data-s="${id}"><span class="dot" style="background:${CROPS[id].color}"></span>${CROPS[id].name} <small>${n}</small>${isTouch || i > 9 ? '' : `<small class="k">${(i + 1) % 10}</small>`}</button>`; if (S.sel === id) cur = `<span class="dot" style="background:${CROPS[id].color}"></span><span class="nm">${CROPS[id].name}</span> <small>${n}</small>`; });
  if (seeds) h += `<button class="chip grp${barPop === 'seeds' ? ' open' : ''}" data-pop="seeds" title="Семена${isTouch ? '' : ' (клавиши 1–0)'}">${cur || 'Семена'}<i class="dd">▾</i></button>`;
  h += `<div class="chip static"><span class="lbl">Лейка</span> <span class="can"><b style="width:${S.water / S.canCap * 100}%"></b></span><small>${S.water}</small></div>`;
  m += `<div class="chip static">Дрова <small>${S.prod.wood || 0}</small></div>`;
  if (S.feed) m += `<div class="chip static">Сено <small>${S.feed}</small></div>`;
  m += X.barChips();
  m += BY.barChips();
  m += CR.barChips();   // мелочи и украшения (crafts.js)
  const goods = Object.values(S.crops).reduce((a, b) => a + b, 0) + Object.keys(S.prod).reduce((a, k) => a + (k !== 'wood' && PRODUCTS[k] ? S.prod[k] || 0 : 0), 0);
  if (goods) m += `<div class="chip static">В корзине <small>${goods}</small></div>`;
  m += IN.barChips();
  h += `<span class="res">${m}</span><button class="chip grp more${barPop === 'more' ? ' open' : ''}" data-pop="more">Запасы<i class="dd">▾</i></button>`;
  if (barPop === 'seeds' && !seeds) barPop = null;
  row.innerHTML = h;
  pop.innerHTML = barPop === 'seeds' ? seeds : barPop === 'more' ? m : '';
  pop.classList.toggle('show', !!barPop);
  barEdges();
}
function barEdges() { const r = $('barRow'), b = $('bar'); b.classList.toggle('mL', r.scrollLeft > 2); b.classList.toggle('mR', r.scrollLeft + r.clientWidth < r.scrollWidth - 2); }
$('bar').addEventListener('click', e => {
  const s = e.target.closest('[data-s]'); if (s) { S.sel = s.dataset.s; barPop = null; sfx('click', 0.3); updateBar(); return; }
  const g = e.target.closest('[data-pop]'); if (g) { barPop = barPop === g.dataset.pop ? null : g.dataset.pop; sfx('click', 0.25); updateBar(); return; }
  if (e.target.closest('#barPop button')) { barPop = null; setTimeout(updateBar, 0); }   // «Украшения», «Блюда» из списка: окно откроет свой модуль
});
$('barRow').addEventListener('wheel', e => { const r = $('barRow'); if (r.scrollWidth <= r.clientWidth + 2) return; e.preventDefault(); r.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX; }, { passive: false });
$('barRow').addEventListener('scroll', barEdges, { passive: true });
addEventListener('resize', barEdges);
for (const [id, k] of [['barL', -1], ['barR', 1]]) $(id).addEventListener('click', () => { const r = $('barRow'); r.scrollBy({ left: k * Math.max(120, r.clientWidth * 0.6), behavior: 'smooth' }); });
addEventListener('pointerdown', e => { if (barPop && !e.target.closest('#bar')) { barPop = null; updateBar(); } }, true);
// [fix4:perfui] на телефоне сообщения — слева под часами и «Делами» (свёрнутыми или раскрытыми), а не поверх них (CSS: index.html)
function placeToasts() { $('toasts').style.top = innerWidth <= 600 ? Math.round($('top').getBoundingClientRect().bottom + 8) + 'px' : ''; }
function toast(t) {
  placeToasts();   // [fix4:perfui]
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
  const wish = EV.wishOn(!t && !(busy > 0) && !skill && !X.holdsPlayer());   // [fix:content] падающая звезда: E — желание, только если нет другого дела
  let label = wish ? 'Загадать желание' : sitting ? 'Встать' : t ? t.label() : '';
  const ok = wish || sitting || (t && t.ok());
  const key = label + ok + isTouch;
  if (key === lastPrompt) return; lastPrompt = key;
  if (isTouch) { pr.style.display = 'none'; ab.style.display = label ? 'block' : 'none'; ab.textContent = label; ab.classList.toggle('dis', !ok); }
  else { ab.style.display = 'none'; pr.style.display = label ? 'block' : 'none'; pr.innerHTML = label ? `<kbd>E</kbd>${label}` : ''; pr.classList.toggle('dis', !ok); }
}

/* ---------------- звук: см. audio.js ---------------- */
bindAudioUI();
CH.onFootstep((foot, gait) => { if (P) onFootstep(surfaceAt(P.g.position.x, P.g.position.z), { run: gait === 'run' }); });

/* ---------------- управление ---------------- */
addEventListener('keydown', e => {
  if (mode === 'menu') return;
  if (e.code === 'Escape') { if (mode === 'play' && !document.querySelector('.modal.show') && skillCancel()) return;   // [fix:core] Esc — бросить дело
    if (mode === 'pause') closePause(); else if (document.querySelector('.modal.show')) document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show')); else openPause(); return; }
  if (document.querySelector('.modal.show')) return;
  keys.add(e.code);
  if (e.code === 'KeyE' || e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); keyHeld = true; actRepeat = e.repeat; act(); actRepeat = false; }
  if (e.code === 'KeyV' && !e.repeat) setFirstPerson(!firstPerson);
  if (e.code === 'KeyF' && !e.repeat) setFull(!fullOn(), true);
  if (e.code === 'KeyH' && !e.repeat) toggleHud();
  if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat) setTasksMin(!$('tasks').classList.contains('min')); }
  const d = e.key === '0' ? 10 : parseInt(e.key, 10); if (d >= 1 && d <= 10 && CROP_IDS[d - 1]) { const id = CROP_IDS[d - 1]; S.sel = id; updateBar(); }   // 8, 9, 0 — редкие семена (events.js)
});
addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'KeyE' || e.code === 'Space' || e.code === 'Enter') keyHeld = false; });
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { ptrHeld = false; });
addEventListener('blur', () => { keyHeld = ptrHeld = false; });
addEventListener('blur', () => keys.clear());
$('act').addEventListener('pointerdown', e => { e.stopPropagation(); ptrHeld = true; act(); });
// мышь/тач: камера и джойстик
let drag = null, joyId = null, joyO = null;
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  if (isTouch && !milkGame /* [fix:core] при дойке весь экран — вымя, не джойстик */ && e.clientX < innerWidth * 0.5 && joyId === null) { joyId = e.pointerId; joyO = { x: e.clientX, y: e.clientY }; const j = $('joy'); j.style.display = 'block'; j.style.left = (e.clientX - 60) + 'px'; j.style.top = (e.clientY - 60) + 'px'; return; }
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId === joyId) {
    let dx = e.clientX - joyO.x, dy = e.clientY - joyO.y; const d = Math.hypot(dx, dy), m = 50; if (d > m) { dx *= m / d; dy *= m / d; }
    input.x = dx / m; input.z = dy / m; $('joy').firstElementChild.style.transform = `translate(${dx}px,${dy}px)`; return;
  }
  if (milkGame && e.pointerType !== 'mouse') { if (drag && e.pointerId === drag.id) { milkPull(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; } return; }
  if (milkGame) return;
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
addEventListener('mousemove', e => { if (milkGame) milkPull(e.movementY || 0); });

/* ---------------- главный цикл ---------------- */
const clk = new THREE.Clock(); let hudT = 0, saveT = 0, styleT = 0;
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
  if (CR.camera(dt)) return;   // фото-режим: своя свободная камера (crafts.js → photo.js)
  if (milkGame && milkGame.view) {   // дойка: взгляд из-за плеча прямо на вымя и свои руки
    const v = milkGame.view, k = 1 - Math.exp(-dt * 6);
    if (!milkGame.camIn) { milkGame.camIn = true; camPos.copy(camera.position); camLook.copy(v.look); }
    camPos.lerp(v.pos, k); camLook.lerp(v.look, k);
    camera.position.copy(camPos); camera.lookAt(camLook); return;
  }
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
  const gy = (IN.inside ? 0 : groundY(camPos.x, camPos.z)) + 0.3; if (camPos.y < gy) camPos.y = gy;   // камера не уходит под землю (комната дома стоит далеко, где рельеф — горы)
  camera.position.copy(camPos).add(AC.cameraOffset(dt, _shk)); camera.lookAt(camLook);
}
const _shk = new THREE.Vector3();
$('bView').onclick = () => { sfx('click', 0.3); setFirstPerson(!firstPerson); };

// [perf] не больше 30 или 60 кадров в секунду (пауза → «Кадры»; на телефоне по умолчанию 30): на экранах
// 120–165 Гц браузер зовёт кадр в 2–4 раза чаще, а спокойной игре лишние кадры не нужны — perf.js frameGate
function frame(now) {
  requestAnimationFrame(frame);
  if (!frameGate(now)) return;
  try { frameInner(); } catch (e) { window.__err = String(e.stack || e); console.error(e); }
}
let menuAng = 0.4, pauseT = 0;
const QF_PAUSE = { noAdapt: true };   // [perf] пауза: кадры почти не рисуются — адаптацию качества по ним не кормим (quality.js)
const MENU_HOUR = 18.75;   // в меню — золотой час
let stepDt = null;     // для отладки: шаг с фиксированным dt
// что нужно звуку каждый кадр
const audioState = () => {
  const menu = mode === 'menu' || !P;
  return { mode, dayF, hour: menu ? 17.4 : (S.min / 60) % 24, rain: !menu && S.rain > 0, fire: !menu && S.fire, firePos: FIRE, day: S.day,
    lx: menu ? 1 : P.g.position.x, lz: menu ? -3 : P.g.position.z, yaw: menu ? menuAng : camYaw, animals };
};
function setOutdoorLights(on) { if (lantern.visible !== on) lantern.visible = fireLight.visible = on; }   // всегда парой: меньше вариантов шейдеров
// [fix4:perfui] лампы — только когда их шейдеры собраны (WARM.lampsReady): до того без ламп, потом плавно зажигаем.
// «Продолжить» ночью, пока не собраны, — затемнение до 4 с вместо замирания
let lampK = 1, lampDark = false;
const lampsLight = () => { if (lampDark) { lampDark = false; WARM.hurry(false); if (!sleeping) $('fade').style.opacity = '0'; } };
function lampsGate(dt) {
  const want = !IN.inside && (lantern.intensity > 0.01 || fireLight.intensity > 0.01), ok = WARM.lampsReady();
  if (ok) lampsLight(); else if (want && (lantern.intensity > 2 || fireLight.intensity > 2)) WARM.hurry();   // лампы уже заметны — собирать быстрее
  lampK = ok ? Math.min(1, lampK + dt / 1.2) : 0; lantern.intensity *= lampK; fireLight.intensity *= lampK;
  return want && ok;
}
function lampsDark() {
  if (WARM.lampsReady() || 1 - smooth(-0.05, 0.3, Math.sin(Math.PI * (S.min / 60 - 5) / 15)) < 0.3) return;   // как night в updateLight
  const f = $('fade'); f.style.transition = 'none'; f.style.opacity = '1'; void f.offsetWidth; f.style.transition = '';
  lampDark = true; setTimeout(lampsLight, 4000); WARM.hurry(true);
}
function frameInner() {
  hudFrame(stepDt ?? 0.016);
  if (treeLod) treeLod.update(CR.focus() || (P && mode !== 'menu' ? P.g.position : camera.position));   // CR.focus — фото-режим (crafts.js)
  if (detailLod) detailLod.update(CR.focus() || (P && mode !== 'menu' ? P.g.position : camera.position));   // от героя, не от камеры: при вращении камеры трава не меняется
  qualityFrame(mode === 'pause' ? QF_PAUSE : undefined);   // карта теней не каждый кадр на слабых уровнях, адаптивное разрешение ([perf] на паузе не мерим)
  const dt = Math.max(1e-4, stepDt ?? Math.min(0.05, clk.getDelta()));   // [fix:core] dt = 0 даёт NaN в костях (делим на dt)
  if (mode !== 'play' && !CO.keepRunning(mode)) {   // coop: в игре вместе пауза мир не останавливает
    windU.value += dt;
    if (mode === 'menu') {
      menuAng += dt * 0.035;
      menuCamera(dt);
      sky.position.copy(camera.position); stars.position.copy(camera.position);
      updateLight(MENU_HOUR); updateWorld(dt, ENV); decor.update(dt, ENV); updateAnimals(dt, 0); updateMenuPreview(dt);
      BY.update(dt, 0);
      EV.update(dt, 0);   // гости и события (events.js)
      updateStyle(dt, ENV); amb.update(dt, ENV);
      LIFE.update(dt, ENV);   // [gfx]
      SEA.frame(dt, ENV, true);   // сезон (seasons.js)
      fireMesh.visible = false; fireUnlit.visible = true; fireLight.intensity = 0; fire.update(dt, false); rain.material.opacity = 0;
    }
    updateAudio(dt, audioState());
    if (mode === 'pause') { pauseT -= dt; if (pauseT > 0) return; pauseT = 0.25; }   // [perf] на паузе картинка стоит — рисуем ~4 раза в секунду
    post.render(dt); return;
  }
  const speed = CO.timeSpeed(sitting ? 8 : 1);   // coop: у костра быстрее, только если сидят все
  const gdt = (CR.frozen() && !CO.active()) || sleeping ? 0 : dt * speed;   // фото-режим: игровое время стоит (crafts.js), [fix:content] в игре вместе — идёт у всех; [fix:core] и пока засыпаем
  S.min += gdt * MIN_PER_SEC;
  if (S.min >= 26 * 60 && !sleeping && !CO.isGuest()) { toast(IN.inside ? 'Глаза слипаются — пора спать…' : 'Ты задремал(а) прямо на улице…'); sleep(); S.min = 26 * 60 - 1; }
  windU.value += dt;
  // рост
  for (let i = 0; i < S.beds; i++) {
    const b = S.bed[i]; if (!b.c) continue;
    if (S.rain > 0 && !b.w && b.st < 3) { b.w = true; X.watered(b); refreshBed(i); }
    if (b.w && b.st < 3 && !CO.isGuest()) { /* coop: рост считает хозяин */ b.t += gdt * X.growMul(b) * SEA.growMul(b); if (b.t >= CROPS[b.c].grow) { b.st++; b.t = 0; b.w = X.stageUp(b); refreshBed(i); bedObjs[i].holder.userData.pop = 0; } }
    const h = bedObjs[i].holder; if (h.userData.pop !== undefined && h.userData.pop < 1) { h.userData.pop = Math.min(1, h.userData.pop + dt * 3); const k = h.userData.pop; h.scale.setScalar(0.6 + 0.4 * (1 - Math.pow(1 - k, 3)) + Math.sin(k * Math.PI) * 0.08); }
    if (b.st >= 3) h.rotation.y = Math.sin(windU.value * 2 + i) * 0.04;
  }
  if (S.rain > 0) S.rain -= gdt;
  updatePlayer(dt); updateAnimals(dt, gdt); X.update(dt, gdt);
  BY.update(dt, gdt);   // куры, утки, пчёлы
  CR.update(dt, gdt);   // ремёсла, двор, фото (crafts.js)
  EV.update(dt, gdt);   // гости и события (events.js)
  currentTarget = findTarget(); updatePrompt();
  // камера
  const pp = P.g.position;
  updateCamera(dt, pp);
  sky.position.copy(camera.position); stars.position.copy(camera.position);
  updateLight(CR.viewHour()); updateWorld(dt, ENV); decor.update(dt, ENV);   // [fix:content] фото-режим: выбранный час — только для света и неба
  IN.frame(dt);   // в доме: свой свет, срез стен, камин, печь
  { const on = !firstPerson && !IN.inside && !milkGame && !CR.frozen(); NEAR_FADE.set(on ? 2.6 : 0, on ? 1.1 : 0, 0, 0); }   // кроны и стены у самой камеры растворяются (в фото-режиме — нет, crafts.js)
  updateStyle(dt, ENV); amb.update(dt, ENV);   // туман, окна, пылинки, листья, дым, лучи…
  LIFE.update(dt, ENV);   // [gfx] птицы, рыба, окна ночью, трава под ногами (alive.js)
  SEA.frame(dt, ENV);   // сезон и погода: снег, листва, гроза, туман, радуга (seasons.js)
  styleT -= dt; if (styleT < 0) { styleT = 3; stylize(scene); }   // новые предметы (урожай, мебель) — в общий стиль
  // костёр
  fireMesh.visible = S.fire; fireUnlit.visible = !S.fire;
  fireLight.intensity = S.fire ? (6 + Math.sin(windU.value * 13) * 1.2 + Math.sin(windU.value * 7.3) * 0.8) * (0.5 + 0.5 * (1 - dayF)) * Math.min(1, fire.k * 1.5) : 0;
  fire.update(dt, S.fire, { dayF, camera, renderer });
  // уличные лампы (фонарь у дома и костёр) — только когда светят и мы снаружи: каждая лампа в сцене
  // считается в каждом пикселе всех материалов, даже с нулевой яркостью (замер: ~2,7 мс на 2560×1440)
  setOutdoorLights(lampsGate(dt));   // [fix4:perfui] было !IN.inside && (lantern.intensity > 0.01 || fireLight.intensity > 0.01)
  // светлячки
  if (flies.material.opacity > 0.01) {
    const p = flies.geometry.attributes.position.array, base = flies.userData.base, t = windU.value;
    for (let i = 0; i < base.length; i++) { const b = base[i]; p[i * 3] = b[0] + Math.sin(t * 0.3 + b[3]) * 1.2; p[i * 3 + 1] = b[1] + Math.sin(t * 0.8 + b[3] * 2) * 0.3; p[i * 3 + 2] = b[2] + Math.cos(t * 0.25 + b[3]) * 1.2; }
    flies.geometry.attributes.position.needsUpdate = true;
  }
  // дождь
  rain.material.opacity = S.rain > 0 ? Math.min(0.45, rain.material.opacity + dt * 0.3) : Math.max(0, rain.material.opacity - dt);   // струи появляются за полторы секунды
  if (rain.material.opacity > 0) {
    rain.position.set(pp.x, 0, pp.z); const p = rain.geometry.attributes.position.array;
    for (let i = 0; i < p.length; i += 6) { p[i + 1] -= dt * 16; p[i + 4] -= dt * 16; if (p[i + 4] < 0) { p[i + 1] += 22; p[i + 4] += 22; } }
    rain.geometry.attributes.position.needsUpdate = true;
  }
  // капли
  if (drops.visible) { const d = drops.userData; d.t += dt; const p = drops.geometry.attributes.position.array; for (let i = 0; i < d.v.length; i++) { d.v[i][1] -= dt * 6; p[i * 3] += d.v[i][0] * dt; p[i * 3 + 1] = Math.max(0.15, p[i * 3 + 1] + d.v[i][1] * dt); p[i * 3 + 2] += d.v[i][2] * dt; } drops.geometry.attributes.position.needsUpdate = true; if (d.t > 0.7) drops.visible = false; }
  CO.update(dt);   // coop: аватары друзей, имена над головой
  updatePops(dt); updateAudio(dt, audioState());
  hudT -= dt; if (hudT < 0) { hudT = 0.25; updateHud(); }
  saveT -= dt; if (saveT < 0) { saveT = 8; save(); }
  post.render(dt);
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
  if (CO.menuStart(look)) return;   // coop: вход на хутор друга с выбранным героем
  if (readSlot(newSlot) && !newConfirm) { newConfirm = true; renderNew(); return; }
  const d = fresh(); d.look = { ...look }; d.who = CH.templateOf(look.t).sex === 'm' ? 'farmer2' : 'farmer'; d.savedAt = Date.now(); startGame(newSlot, d, true);
};

/* ---------------- создание героя: шаблон, кожа, цвета одежды, живой предпросмотр ---------------- */
let look = CH.normLook(null, 'farmer'), preview = null, previewReq = 0, previewWait = null;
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
      const b = document.createElement('button'); b.className = 'tplb' + (t.id === look.t ? ' on' : '') + (t.id === previewWait ? ' wait' : ''); b.textContent = t.name;
      b.onclick = () => { look.t = t.id; sfx('click', 0.3); renderCreator(); refreshPreview(true); };
      row.appendChild(b);
    });
    tb.appendChild(row);
  }
  const defOf = role => { const p = PROTO[look.t]; if (!p) return '#999'; const m = p.mats.find(x => x.role === role); return m ? m.c : '#999'; };
  swatches($('cSkin'), CH.SKINS, look.skin, null, v => look.skin = v);
  swatches($('cHair'), CH.HAIRS, look.hair, defOf('hair'), v => look.hair = v);
  swatches($('cTop'), CH.TOPS, look.top, defOf('top'), v => look.top = v);
  swatches($('cBottom'), CH.BOTTOMS, look.bottom, defOf('bottom'), v => look.bottom = v);
}
async function refreshPreview(cheer) {
  // пока модель героя качается, прежнего прячем и помечаем кнопку — иначе кажется, что новый выбор «повторяет» старый
  const my = ++previewReq; let proto = PROTO[look.t];
  if (!proto) {
    previewWait = look.t; renderCreator(); if (preview) preview.g.visible = false;
    try { proto = await ensureProto(look.t); } catch (e) { if (my === previewReq) { previewWait = null; renderCreator(); toast('Герой не загрузился — нажми ещё раз'); } return; }
    if (my !== previewReq) return;
  }
  previewWait = null;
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
const mcPos = new THREE.Vector3(), mcLook = new THREE.Vector3(); let mcInit = false, menuPath = null, menuT = 150 * 7 / 8;
function menuCamera(dt) {
  const tp = _lookT, tl = new THREE.Vector3();
  if (menuView === 'new' && preview) {
    const wide = innerWidth > 700, fx = Math.sin(PREVIEW_AT.r), fz = Math.cos(PREVIEW_AT.r), rx = fz, rz = -fx;   // вправо от лица героя
    const d = (wide ? 3.9 : 4.6) * Math.max(1, 1.9 / Math.max(1.2, innerWidth / innerHeight) * (wide ? 1 : 0.6));
    tp.set(PREVIEW_AT.x + fx * d, 1.25, PREVIEW_AT.z + fz * d);
    const side = wide ? 0.95 * Math.min(1.6, innerWidth / innerHeight) / 1.6 : 0;
    tl.set(PREVIEW_AT.x - rx * side, wide ? 0.85 : 0.35, PREVIEW_AT.z - rz * side);
  } else if (menuPath) { menuT += dt; menuPath.at(menuT, tp, tl, innerWidth > 700 ? 0.1 : 0); }   // пролёт над хутором (menucam.js)
  else { tp.set(Math.sin(menuAng) * 24 - 2, 9.5, Math.cos(menuAng) * 24 - 3); tl.set(1, 1.2, -3); }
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
  <p><b>Огород.</b> Выбери семена внизу (ячейка с семенами открывает список; на компьютере — клавиши 1–0) и посади. Набери воды у колодца и полей. Политая грядка подрастает на стадию, потом её снова надо полить. Спелое собери и продай в лавке.</p>
  <p><b>Животные.</b> Покорми сеном или пшеницей — через какое-то время можно подоить или остричь.</p>
  <p><b>Экран.</b> F — на весь экран и обратно (игра сама открывается на весь экран). H — спрятать интерфейс, Tab — список дел. Без движения мыши кнопки и курсор исчезают сами.</p>
  <p><b>Корова.</b> Покорми её — через 20 минут игрового времени можно доить, дважды в день. Доишь сам: камера опускается к вымени, двигай мышь вниз-вверх (на телефоне — пальцем), каждая потяжка — струйка в ведро. Все дела дня — бонус +25 монет.</p>
  <p><b>Ловкость.</b> Многие дела можно вести самому: лить воду и крутить ворот — держа E; при рубке и сборе урожая — нажать E, когда метка в зелёной зоне. Попал — небольшой подарок: лишнее полено, быстрый рост, пара монет. Не попал — дело всё равно сделано.</p>
  <p><b>Вечер.</b> Наколи дров, разожги костёр и посиди у огня. Спать — в доме, в кровати, с 18:00: за ночь политые грядки подрастут. Днём можно вздремнуть пару часов.</p>
  <p><b>Дом.</b> Заходи в любое время. В печи готовь блюда из урожая: в лавке они дороже, а ужин бодрит до конца дня. <b>Как поесть:</b> 1) у печи нажми E и выбери блюдо; 2) нажми «Блюда» на полоске внизу (на телефоне — в «Запасах») или E у стола — герой сядет и поест. Есть можно раз в день. Камин греет и светит, радио играет музыку, в сундуке — дневник хутора и письма. Мебель продаётся в лавке на вкладке «Дом».</p>
  <p><b>Пруд.</b> Встань на край мостков и закинь удочку. Поплавок нырнул — жми сразу. Потом держи кнопку, чтобы тянуть, и отпускай, когда натяжение доходит до красного. Ночью и в дождь клюёт другая рыба.</p>
  <p><b>Сад.</b> Саженцы яблони и апельсина продаются в лавке. Сад — за поленницей. Посади и поливай: за пару дней вырастет дерево, потом оно даёт плоды. Полил — созреют быстрее.</p>
  <p><b>Дары леса.</b> Каждое утро у опушки вырастают грибы, ягоды и цветы. После дождя грибов больше; осенью грибов больше, а цветов почти нет; зимой на голых кустах — только мёрзлая калина.</p>
  <p><b>Хутор живёт сам.</b> Трава приминается под ногами, на бегу из-под ног летит пыль, а после дождя — брызги. Постой без дела — герой потянется или посмотрит на небо. Корова и овца ложатся отдохнуть, а ночью спят; подойдёшь — встанут. Над поляной пролетают птицы, в сумерках у дома носятся летучие мыши, в пруду плещется рыба, бабочки садятся на цветы.</p>
  <p><b>Времена года.</b> Каждые 7 дней — новый сезон: весна, лето, осень, зима (сезон виден у часов). Весной сады цветут и грядки растут чуть быстрее. Летом много бабочек и бывают грозы. Осенью листва желтеет и опадает, а урожай с грядок в лавке дороже на четверть (с ярмарочной надбавкой не складывается). Зимой лежит снег, у берегов пруда лёд (середина открыта — рыба клюёт, утки плавают там и ходят по льду): обычные грядки растут вдвое медленнее, в парнике — как летом; шерсть и молоко дороже; пчёлы зимуют в ульях.</p>
  <p><b>Погода.</b> Прогноз на сегодня и завтра — в утренней сводке. Дождь и гроза сами поливают грядки; после дождя бывает радуга. По утрам случаются густые туманы, зимой — снегопады.</p>
  <p><b>Куры.</b> Курятник — у загона. Насыпь курам зерна в кормушку (зерно продаётся в лавке, подойдёт и пшеница): днём каждая покормленная курица уйдёт в курятник и снесёт яйцо, а выйдет с песней. Яйца собирай в гнезде сбоку курятника — продавай или готовь из них омлет, блины и медовик. Не бегай среди кур — разбегутся с криком. Вечером куры сами уходят на насест. В лавке есть и петух: поёт на рассвете, и с ним куры несутся с утра.</p>
  <p><b>Утки.</b> Живут на пруду: плавают, ныряют «свечкой», выходят погреться на берег. Покорми их с северного берега зерном, пшеницей или хлебом из печи. Сытая утка, чистя перья на берегу, иногда роняет перо — подними его, утиные перья берут в лавке.</p>
  <p><b>Пчёлы.</b> Улей покупается в лавке («Хозяйство») и встаёт на пасеке за садом. Раз в три дня в нём созревает мёд: окури улей дымарём, достань рамку — получишь две-три банки. Если в саду есть взрослые деревья, мёда больше. Зимой, в дождь и снегопад пчёлы сидят в ульях, а зимой и мёд не копится. Из мёда — блины с мёдом, медовик и сбитень.</p>
  <p><b>Улучшения.</b> В лавке можно удобрить грядки, провести капельный полив, поставить парники, дождеватель, кормушку и купить удочку получше.</p>
  <p><b>Мастерская</b> (между домом и костром). Сыроварня: 2 молока — в сырницу, закрути пресс, головка зреет на полке до утра. Коптильня: 2 рыбы попроще и полено — к утру копчёная рыба. Верстак: поделки из шишек, камешков и пёрышек. Варенье варится дома в печи (в том же окне, что и блюда) — банки встают на полку у окна. Сыр, варенье и копчёная рыба в лавке дороже сырья.</p>
  <p><b>Красивые мелочи и двор.</b> Каждое утро у опушки поблёскивают шишки, гладкие камешки и пёрышки (лесные, не утиные). В лавке на вкладке «Двор» — горшки с цветами, клумба, скворечник, лавочка, фонарик, пугало, гирлянда: купи и поставь сам (колесо мыши или R — повернуть, клик — поставить; на телефоне — коснись земли и «Поставить»). Не ставится на тропинки, дорогу, грядки, место ярмарки и вплотную к постройкам. Подарки соседей ставятся так же. Переставить или убрать — там же. <b>Фото-режим</b> — кнопка с фотоаппаратом или P: свободная камера, время для кадра, «Снимок» сохраняет картинку. Пока снимаешь, время на хуторе стоит (в игре вместе — идёт), а выбранный час меняет только свет и небо.</p>
  <p><b>Гости.</b> Соседи — Марья, дед Михей и Степан — иногда приходят по дороге из леса, машут и садятся на лавочку у дома. Подойди и нажми E. Просьба («принести 3 морковки») попадёт в дела: отдай до вечера или, если сосед ушёл, положи в почтовый ящик у дороги — утром там будет благодарность. За помощь дарят монеты, редкие семена, новые рецепты для печи (оладьи, пирожки, лепёшки, компот) и украшения: пугало, скворечник, бочку с цветами и самовар ставишь во дворе сам, как вещи из лавки («Украшения» на поясе), а флюгер и огоньки сразу встают на дом. В дождь и грозу гости уходят домой (просьбу можно оставить в почтовом ящике).</p>
  <p><b>Ярмарка.</b> Каждый седьмой день у лавки праздник: флажки, огоньки, гармонист, соседи пляшут. Купец Савва продаёт редкие семена, украшения и рецепты, а в лавке всё покупают на четверть дороже (сезонные надбавки сверху не добавляются). В дождь гармонь молчит, в грозу ярмарка сворачивается, а в снег — пляшут, чтобы не замёрзнуть. Иногда днём заходит коробейник Яков со своим коробом — но не в дождь.</p>
  <p><b>Посылки и ночи.</b> Родня присылает посылки — они стоят у крыльца. Ясной ночью подними взгляд к небу (потяни мышью или пальцем вверх) — звёзды падают, когда небо видно над лесом. Увидел звезду — нажми на надпись (или E, когда рядом нет другого дела) и загадай желание: утром будет маленький подарок. В тёплые ночи светлячков особенно много (зимой и поздней осенью их нет). Редкие семена — в ячейке семян на поясе, клавиши 8, 9 и 0.</p>
  <p><b>Играть вместе.</b> В главном меню — «Играть вместе»: один создаёт комнату и говорит другу код из четырёх знаков (виден вверху экрана), друг входит по коду своим героем — вдвоём, втроём или вчетвером. Хутор, монеты, запасы и дела — общие, лейка у каждого своя. Время и сохранение ведёт хозяин: ночь наступает, когда он ложится спать, а у костра время ускоряется, только когда сидят все. Сохранения гостя не меняются. Играть вместе можно только на одной версии игры: если пишет, что версии разные, обновите страницу (Ctrl+F5) у всех. Позвать друга можно и из паузы (Esc), выйти — там же.</p>
  <p><b>Сохранение.</b> Игра сохраняется сама каждые несколько секунд и когда ложишься спать. Сохранить вручную и выйти в меню — через Esc или кнопку меню.</p>
  <p><b>Графика и нагрев.</b> Игра сама подбирает графику под устройство («авто»): на телефоне — экономный режим и 30 кадров. Если телефон или ноутбук греется — в паузе выбери «Кадры: 30» или графику пониже; выбор запоминается. Пока открыта лавка или другое окно, игра сама рисует не чаще 30 кадров.</p>`;
const CREDITS_HTML = `<p>Игра сделана для отдыха. Все готовые ресурсы — под лицензией CC0 (общественное достояние).</p>
  <p><b>3D-модели:</b> Quaternius — паки Crops (с апельсином и ягодным кустом), Medieval Village, Survival, Stylized Nature MegaKit, Farm Animals, Ultimate Animated Characters, Ultimate House Interior, Fantasy Props MegaKit, Ultimate Food Pack. Пруд, мостки, рыбы, удочка, парники и дождеватель собраны в коде игры. Куры, утки, пчёлы, курятник, ульи и подсолнухи — тоже, а их голоса (кудахтанье, кряканье, жужжание) синтезированы прямо в игре.</p>
  <p><b>Анимации героев:</b> Quaternius — Universal Animation Library 1 и 2.</p>
  <p><b>Музыка:</b> «Meadow Thoughts» — écrivain; «Wooden Inn» — indieteur; «Sunset Plains» и «First Light Particles» — yoiyami; «A Small Fire Will Do» — Trex0n (OpenGameArt).</p>
  <p><b>Звуки:</b> Freesound (CC0) — bruno.auzet, Felix Blume, Defelozedd94, HECKFRICKER, Bricklover, aUREa, Breviceps, dhallcomposer, xkeril, gibarroule, Nox_Sound, Fission9, Jofae, el_boss, qubodup, satoristudios3, michaelperfect, Gerent, urupin и другие; OpenGameArt (CC0) — Kenney, qubodup, Fantozzi, isaiah658, kresiek-the-furry. Полный список — CREDITS.md.</p>
  <p><b>Движок:</b> three.js (MIT).</p>`;
$('mHelp').onclick = () => { $('textT').textContent = 'Как играть'; $('textB').innerHTML = HELP_HTML; showView('text'); };
$('mCredits').onclick = () => { $('textT').textContent = 'Авторы и лицензии'; $('textB').innerHTML = CREDITS_HTML; showView('text'); };
$('bHelp').onclick = () => info('Как тут жить', HELP_HTML);
if (isTouch) $('keys').textContent = 'Слева — джойстик, справа — кнопка действия. Камеру крути пальцем по правой половине экрана. Кнопка с глазом — вид от первого лица. Пауза и сохранение — кнопка меню вверху.';

function applyState(d) {
  S = IN.normalize(d); X.migrate(S); EV.migrate(S); IN.leaveInstant();
  BY.migrate(S);   // птичий двор и пасека: значения по умолчанию для старых сохранений
  SEA.apply(S);   // сезон: значения по умолчанию для старых сохранений, вид мира
  CR.migrate(S);   // S.craft (crafts.js)
  for (const an of animals) scene.remove(an.a.g);
  animals.length = 0;
  for (let i = inter.length - 1; i >= 0; i--) if (inter[i].animal) inter.splice(i, 1);
  S.animals.forEach((r, i) => spawnAnimal(r, i));
  for (let i = 0; i < MAX_BEDS; i++) { bedObjs[i].key = '#'; refreshBed(i); }
  if (!S.tasks.length) newTasks();
  if (P) scene.remove(P.g);
  makePlayer(); sitting = false; busy = 0; busyFn = null; sleeping = 0;   // [fix:core] sleeping
  camPos.set(P.g.position.x + Math.sin(camYaw) * 10, 7, P.g.position.z + Math.cos(camYaw) * 10); camLook.copy(P.g.position);
  X.applyState(); EV.applyState();
  BY.applyState();
  CR.applyState();   // ремёсла и двор (crafts.js)
  lastPrompt = ''; updateBar(); renderTasks(); updateHud(); IN.refresh();
}
async function startGame(n, d, isNew) {
  if (!d) return;
  if (!isTouch && wantFull()) setFull(true);   // сразу по нажатию кнопки: браузер пускает в полный экран только из действия игрока
  startAudio(); sfx('door', 0.4);
  d.look = CH.normLook(d.look, d.who); await ensureProto(d.look.t);
  slot = n; applyState(d); mode = 'play'; save(); shadowProxies.rescan();
  if (preview) preview.g.visible = false; P.g.visible = true; menuView = 'main'; setFirstPerson(firstPerson);
  $('menu').classList.add('hide'); $('ui').style.display = ''; lampsDark();   // [fix4:perfui]
  if (isNew || !S.help) { S.help = true; setTimeout(() => info('Как тут жить', HELP_HTML), 700); }
  else if (!CO.isGuest()) toast(`Ячейка ${n}: день ${S.day}`);
}
function openPause() {
  if (mode !== 'play') return;
  mode = 'pause'; keys.clear(); input.x = input.z = 0;
  $('pauseInfo').textContent = `Ячейка ${slot} · ${slotLine(S)}`;
  paintAudio(); $('pause').classList.add('show');
}
function closePause() { $('pause').classList.remove('show'); if (mode === 'pause') { mode = 'play'; clk.getDelta(); } }
$('bMenu').onclick = () => { sfx('click', 0.3); openPause(); };
// качество графики: свечение, MSAA, плотность частиц, чёткость (post.js); сохраняется в браузере
function paintGfx() {
  const box = $('pGfx'); box.innerHTML = '';
  const add = (txt, on, fn) => { const b = document.createElement('button'); b.textContent = txt; b.className = on ? 'on' : ''; b.onclick = () => { sfx('click', 0.3); fn(); paintGfx(); }; box.appendChild(b); };
  add('авто', post.auto, () => post.setQuality(autoLevel(), false));   // [perf] «авто» — уровень по устройству (perf.js)
  for (const q of QUALITY) add(QUALITY_NAME[q], !post.auto && q === post.quality, () => post.setQuality(q));
  box.title = post.auto ? 'Сейчас: ' + QUALITY_NAME[post.quality] : '';
  paintFps();
}
// [perf] частота кадров 30 / 60 (запоминается; на телефоне по умолчанию 30 — меньше греется)
function paintFps() {
  const box = $('pFps'); if (!box) return; box.innerHTML = '';
  for (const f of FPS_CHOICES) { const b = document.createElement('button'); b.textContent = f + ' к/с'; b.className = f === getFps() ? 'on' : ''; b.onclick = () => { sfx('click', 0.3); setFps(f); paintFps(); }; box.appendChild(b); }
}
paintGfx();
$('pResume').onclick = closePause;
$('pSave').onclick = () => { const ok = save(); sfx(ok ? 'coins' : 'click', 0.4); $('pauseInfo').textContent = ok ? `Сохранено в ячейку ${slot} · ${fmtDate(S.savedAt)}` : 'Не удалось сохранить: хранилище браузера недоступно'; };
$('pHelp').onclick = () => { closePause(); info('Как тут жить', HELP_HTML); };
$('pMenu').onclick = () => {
  save(); $('pause').classList.remove('show'); document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show'));
  IN.leaveInstant(); mode = 'menu'; $('ui').style.display = 'none'; renderMenu(); showView('main'); $('menu').classList.remove('hide'); $('xhair').style.display = 'none';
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
// ремёсла, украшения двора, красивые мелочи, фото-режим (crafts.js)
CR.init({
  THREE, scene, camera, renderer, post, inter, colliders, segs, avoid, inAvoid, groundY, make, pathStrip, windU, CROPS, PRODUCTS, ANIMALS, TASKS,
  bedPos, MAX_BEDS, isTouch, keys, input, shadowCache, actAnim, sitAt, sfx, hasSfx: n => !!SND[n], toast, popAt, progress, done, updateBar, updateHud, info, save, plural, coinsW,
  get S() { return S; }, get P() { return P; }, get mode() { return mode; }, get dayF() { return dayF; }, get busy() { return busy; }, get IN() { return IN; },
});

// времена года и погода (seasons.js)
SEA.init({
  scene, camera, renderer, ENV, skyU, sun, hemi, stars, post, T, CROPS, PRODUCTS /* [fix:content] цены: ярмарка и сезон не складываются */, soilMat, isTouch, DAY_START, MIN_PER_SEC, toast,
  get S() { return S; }, get mode() { return mode; }, get P() { return P; },
});

// птичий двор и пасека (critters.js)
BY.init({
  THREE, scene, camera, inter, colliders, avoid, make, addWind, makeSoilTexture, windU, PRODUCTS, TASKS, PEN, isTouch,
  actAnim, sfx, toast, popAt, progress, done, updateBar, info, rand, plural, coinsW,
  get S() { return S; }, get P() { return P; }, get mode() { return mode; }, get dayF() { return dayF; },
});

/* ---------------- дом изнутри (interior.js) ---------------- */
const IN = initInterior({
  scene, camera, T, make, loadPack, inter, CROPS, PRODUCTS, SND, coinsW, plural, clockStr, $, fade: $('fade'),
  get S() { return S; }, get P() { return P; }, get dayF() { return dayF; }, get rain() { return rain; }, sky, stars, sun, hemi, camPos, camLook,
  placeSun: (dir, c, dist) => sunlight.place(dir, c, dist),   // [perf] свет в окна — ступеньками, как снаружи (sunlight.js)
  cam: { get yaw() { return camYaw; }, set yaw(v) { camYaw = v; }, get pitch() { return camPitch; }, set pitch(v) { camPitch = v; }, get dist() { return camDist; }, set dist(v) { camDist = v; } },
  sfx, toast, info, popAt, updateBar, updateHud, progress, save, sleep, actAnim, sitAt, startMeal: (id, at, face, onEnd) => AC.startMeal(id, at, face, onEnd), lock: s => { busy = s; busyFn = null; },
  lieDown: b => CH.lieDown(b), getUp: () => CH.getUp(),
  // радио — тонкая обёртка над музыкой (после переделки звука: переключение мелодии)
  radio: { get on() { return !$('bMusic').classList.contains('off'); }, get playing() { return !$('bMusic').classList.contains('off'); }, toggle() { $('bMusic').click(); }, playNow() {} },
});

/* ---------------- гости и события (events.js) ---------------- */
EV.init({
  THREE, scene, camera, renderer, T, make, inter, colliders, avoid, CROPS, CROP_IDS, PRODUCTS, TASKS, HOUSE, WELL, SHOP, FIRE, PEN, K, isTouch, windU, ENV, X,
  shadowCache, benchSeat, refreshBed, renderTasks, actAnim, sfx, toast, popAt, info, progress, done, updateBar, updateHud, save, coinsW, plural,
  get S() { return S; }, get P() { return P; }, get mode() { return mode; }, get IN() { return IN; },
});

/* ---------------- игра вместе по сети (coop.js) ---------------- */
CO.init({
  THREE, scene, camera, CH, IN, X, $, toast, info, sfx, hasSfx: n => !!SND[n], coinsW, slotLine, DAY_START, MAX_BEDS, CROPS, PRODUCTS, ANIMALS, TASKS,
  fresh, readSlot, latestSlot, startGame, applyState, ensureProto, renderMenu, showView, refreshBed, renderTasks, updateBar, updateHud, spawnAnimal, playAnim: play,
  renderShop: () => { if ($('shop').classList.contains('show')) renderShop(); }, setLook: l => { look = CH.normLook(l, 'farmer'); },
  goFull: () => { if (!isTouch && wantFull()) setFull(true); },
  get S() { return S; }, get P() { return P; }, get mode() { return mode; }, get animals() { return animals; }, get inter() { return inter; },
  get target() { return currentTarget ? currentTarget.id : ''; }, get approaching() { return !!(P && P.approach); },
  BY, CR, EV, SEA,   // [fix:coop] новые модули: перерисовка по пришедшему S (syncRemote) и проверка их полей (validRemote)
});

// профиль загрузки: performance.getEntriesByType('mark') / window.__hutorBoot
const BOOT = {}; const bmark = (n, t0) => { const t = performance.now(); BOOT[n] = Math.round(t0 != null ? t - t0 : t); try { performance.mark('hutor:' + n); } catch (e) {} };
const timed = (n, p) => p.then(v => { bmark(n); return v; });   // момент готовности (от начала навигации)
window.__hutorBoot = BOOT;
async function boot() {
  bmark('boot');
  initAudio(); paintAudio();
  const l0 = latestSlot();
  const jobs = [
    timed('village', loadPack('assets/village.glb')), timed('crops', loadPack('assets/crops.glb')), timed('nature', loadPack('assets/nature.glb')), timed('content', loadPack('assets/content.glb')),
    timed('world', loadPack('assets/world.glb', 1)),   // мельница и колодец без «проволоки», папоротник, высокая трава
    timed('animlib', CH.loadAnimLib().then(tick)), timed('proto', ensureProto(CH.normLook(l0 && l0.d.look, l0 && l0.d.who).t).then(tick)),
    timed('cow', loadAnim('cow', 'assets/cow.glb')), timed('sheep', loadAnim('sheep', 'assets/sheep.glb')), timed('pig', loadAnim('pig', 'assets/pig.glb')), timed('horse', loadAnim('horse', 'assets/horse.glb')),
    timed('audio', loadAudio().then(tick)),
  ];
  await Promise.all(jobs); loaded = TOTAL - 1; tick(); bmark('assets');
  borrowWalk('cow', 'sheep', 'WalkSlow'); borrowWalk('cow', 'pig', 'WalkSlow');
  let t0 = performance.now(); buildWorld(); bmark('buildWorld', t0); t0 = performance.now(); annotateInter(); X.build(); CR.build(); EV.build(); bmark('contentBuild', t0);   // CR — мастерская, мелочи, двор (crafts.js)
  BY.build();   // курятник, утки, пасека
  SEA.build();   // разметка материалов под сезоны, частицы, радуга, молнии (seasons.js)
  // единый стиль, тёплые окна, живой воздух (style.js, ambient.js)
  scene.traverse(o => { const c = o.children && o.children[0], k = c && { House_1: 1, Mill: 0.6, Stable: 0.55 }[c.name]; if (o.isGroup && k) lightWindows(o, k); });
  stylize(scene);
  amb = initAmbient({ scene, camera, renderer, chimney: new THREE.Vector3(HOUSE.x - 0.48, 10.5, HOUSE.z - 2.92), pond: { x: 12, z: 10 } });
  post.onQuality(q => { amb.setQuality(q); if (getQuality().level !== q) setPerfQuality(q); if (detailLod) detailLod.setRadius(LOD_R[q] || 40); if (treeLod) treeLod.setRadius(TREE_R[q] || 26); });   // один выбор «Графика» для пост-обработки и для теней/разрешения
  LIFE.initAlive({ scene, camera, renderer, animals, sfx, surfaceAt, player: () => P, get mode() { return mode; } });   // [gfx] птицы, рыба, окна, позы, животные (alive.js)
  flies.visible = false;   // старые светлячки заменены светящимися из ambient.js
  const inAmb = o => { for (let p = o; p; p = p.parent) if (p === amb.root) return true; return false; };
  menuPath = buildMenuPath(scene, { skip: o => o.isSkinnedMesh || inAmb(o) });
  AC.initActions(actionCtx());
  // в меню на фоне — хутор из последнего сохранения (или новый)
  const l = latestSlot(); if (l) { S = l.d; slot = l.n; }
  S.look = CH.normLook(S.look, S.who); await ensureProto(S.look.t);
  applyState(S);
  shadowProxies.rescan();
  detailLod = initDetailLod(scene, { radius: LOD_R[getQuality().level] || 40 }); detailLod.update(camera.position, true);   // мелкая растительность: только вблизи (lod.js)
  treeLod = initTreeLod(scene, { radius: TREE_R[getQuality().level] || 26, onChange: () => shadowCache.invalidate() }); treeLod.update(camera.position, true);   // дальние деревья — упрощёнными копиями
  unshareInstanced(scene);   // [perf] у InstancedMesh с общей геометрией — свой VAO (иначе ~880 перенастроек атрибутов на кадр)
  // шейдеры заранее в обоих вариантах — с уличными лампами и без, чтобы в сумерках и у костра не было подвисания
  t0 = performance.now(); WARM.initWarm({ renderer, scene, camera, post, lamps: [lantern, fireLight], hero: () => P && P.g }); WARM.boot(EV.warmRoots()); bmark('compile', t0);   // [fix:core] было renderer.compile без цели — программы «под экран» в кадре не пригождались
  $('progWrap').style.display = 'none'; bmark('menu');
  ['mContinue', 'mNew', 'mLoad'].forEach(id => $(id).disabled = false);
  renderMenu();
  document.addEventListener('pointerdown', startAudio, { once: true });
  clk.getDelta(); requestAnimationFrame(frame);
  IN.load().then(() => { stylize(scene); unshareInstanced(scene); WARM.warmInside(); /* [fix:core] шейдеры дома заранее */ }).catch(() => {});   // дом изнутри грузится в фоне, меню уже доступно
}
boot().catch(e => { console.error(e); $('mContinue').style.display = ''; $('mContinue').textContent = 'Ошибка загрузки: ' + e.message; });

// для отладки
window.__hutor = { get skill() { return skill; }, get busy() { return busy; }, hold(v) { keyHeld = !!v; }, shadowProxies, shadowCache, get detailLod() { return detailLod; }, get treeLod() { return treeLod; }, get S() { return S; }, get mode() { return mode; }, get slot() { return slot; }, camera, scene, renderer, get cam() { return { yaw: camYaw, pitch: camPitch, dist: camDist }; }, get target() { return currentTarget && currentTarget.id; }, act, tp(x, z) { P.g.position.set(x, 0, z); }, setMin(m) { S.min = m; }, inter, sleep, P: () => P,
  CH, PAL, ENV, get amb() { return amb; }, get menuPath() { return menuPath; }, setMenuT(t) { menuT = t; mcInit = false; }, addAnimal(k) { const rec = { k, fed: false, ready: 0, petted: false }; S.animals.push(rec); spawnAnimal(rec, S.animals.length - 1); return animals[animals.length - 1]; },
  setCam(yaw, pitch, dist, fp) { if (fp != null) fpPitch = fp; if (yaw != null) camYaw = yaw; if (pitch != null) camPitch = pitch; if (dist != null) camDist = dist; }, setFirstPerson,
  step(n = 1, dt = 1 / 30) { stepDt = dt; try { for (let i = 0; i < n; i++) frameInner(); } finally { stepDt = null; } clk.getDelta(); },
  post, snap(q = 0.8) { post.render(0); return canvas.toDataURL('image/jpeg', q); } };
