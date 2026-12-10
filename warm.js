import * as THREE from 'three';
import { ROOM } from './interior.js';   // где стоит комната дома (для warmInside)

/* =================================================================
   [fix:core] Шейдеры заранее — чтобы вечером, когда загораются фонарь и костёр,
   и при первом появлении новых вещей (ярмарка, гости, купец) игра не замирала.

   Важно: сцена рисуется не на экран, а в HDR-буфер post.js (цвет srgb-linear, без тонмаппинга).
   renderer.compile без цели собирал программы «под экран» — они в кадре не пригождались,
   а нужные собирались прямо во время игры. Поэтому компилируем, подставив такую же цель (1×1).

   Каждую вещь — в двух вариантах света: с уличными лампами (2 PointLight) и без них.
   • warmScene(extra) — при загрузке: вся сцена + скрытые образцы (реквизит ярмарки, сосед);
   • warm(root) — для того, что появилось позже: свет берётся из маленькой сцены-двойника
     (те же типы и число ламп), поэтому настоящий свет не переключается и остальные материалы
     не пересобирают программы в следующем кадре;
   • watch() — всё, что добавляют прямо в сцену после загрузки, прогревается само.
   ================================================================= */

let C = null, rt = null, twin = null, twinLamps = [];
const queue = new Set();
let queued = false;

// ctx: { renderer, scene, camera, post, lamps: [PointLight…] (уличные, включаются парой), hero: () => группа героя }
export function initWarm(ctx) { C = ctx; }

const target = () => { if (!C.post || !C.post.hdr) return null; if (!rt) rt = new THREE.WebGLRenderTarget(1, 1); return rt; };
// seasons.js метит материалы героев и животных (NO_SNOW) перед первой отрисовкой — сделаем это до компиляции
function markSkinned(root) {
  const f = THREE.SkinnedMesh.prototype.onBeforeRender;
  root.traverse(o => { if (o.isSkinnedMesh) f.call(o, C.renderer, C.scene, C.camera, o.geometry, o.material); });
}
const inScene = o => { while (o && o !== C.scene) o = o.parent; return !!o; };
const hasLight = root => { let l = false; root.traverse(o => { if (o.isLight) l = true; }); return l; };

// тени: проход глубины собирает свои программы (MeshDepthMaterial с картой/вырезом, сторона, кость/инстансы),
// и тоже отдельно с лампами и без. Берём по одному представителю каждого варианта и компилируем его
// с подменённым материалом — программа берётся из общего кэша по ключу, как в настоящем проходе тени
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
let depthMat = null;
function depthReps(root) {
  const seen = new Map();
  root.traverse(o => {
    if (!(o.isMesh || o.isLine || o.isPoints) || !o.castShadow || !(o.layers.mask & 1) || !o.geometry) return;
    const ma = o.geometry.morphAttributes || {}, morph = Object.keys(ma).map(k => k + ma[k].length).join();
    const kind = o.isSkinnedMesh ? 's' : o.isInstancedMesh ? 'i' + (o.instanceColor ? 'c' : '') + (o.morphTexture ? 'm' : '') : o.isBatchedMesh ? 'b' : o.isPoints ? 'p' : o.isLine ? 'l' : 'm';
    for (const m of [].concat(o.material)) {
      if (!m || !m.visible) continue;
      const cust = o.customDepthMaterial || null, side = m.shadowSide != null ? m.shadowSide : SHADOW_SIDE[m.side];
      const cut = m.alphaTest > 0 && (m.map || m.alphaMap);
      const key = (cust ? cust.uuid : 'd') + kind + morph + '|' + side + (cut ? '|' + (m.map ? 'm' + m.map.channel : '') + (m.alphaMap ? 'a' + m.alphaMap.channel : '') : '') + (m.displacementMap ? 'D' : '');
      if (!seen.has(key)) seen.set(key, { o, m, cust, side });
    }
  });
  return [...seen.values()];
}
// проход тени рисует без тумана (scene = null), поэтому и здесь сцена-двойник без тумана, лампы — оба варианта
function compileDepth(reps) {
  if (!reps.length) return;
  if (!depthMat) depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const s = twinScene(); s.fog = null;
  for (const on of [false, true]) { twinLamps.forEach(l => { l.visible = on; }); compileDepthIn(reps, s); }
  s.fog = C.scene.fog;
}
function compileDepthIn(reps, scene) {
  for (const { o, m, cust, side } of reps) {
    const d = cust || depthMat, m0 = o.material;
    d.side = side; d.alphaMap = m.alphaMap; d.alphaTest = m.alphaTest; d.map = m.map;
    d.displacementMap = m.displacementMap; d.displacementScale = m.displacementScale; d.displacementBias = m.displacementBias;
    o.material = d;
    try { C.renderer.compile(o, C.camera, scene); } finally { o.material = m0; }
  }
}
// при загрузке: сцена с настоящим светом, лампы включаем и выключаем
export function warmScene(extra = [], both = true) {
  if (!C) return [];
  const R = C.renderer, n0 = R.info.programs.length, rt0 = R.getRenderTarget();
  markSkinned(C.scene); extra.forEach(markSkinned);
  const reps = depthReps(C.scene); for (const r of extra) if (!inScene(r)) reps.push(...depthReps(r));
  R.setRenderTarget(target());
  for (const on of both ? [false, true] : [false]) {   // сначала без ламп — так в меню (золотой час): эти программы первыми и соберутся
    C.lamps.forEach(l => { l.visible = on; });
    R.compile(C.scene, C.camera);
    for (const r of extra) if (!inScene(r)) R.compile(r, C.camera, C.scene);
  }
  compileDepth(reps);
  C.lamps.forEach(l => { l.visible = false; });   // как и раньше после прекомпайла: лампы выключены, их включает кадр игры
  R.setRenderTarget(rt0);
  return R.info.programs.slice(n0);
}

// сцена-двойник: те же источники света, что сейчас видны в сцене (кроме ламп), и сами лампы
function twinScene() {
  if (!twin) {
    twin = new THREE.Scene();
    C.scene.traverseVisible(o => {
      if (!o.isLight || C.lamps.includes(o)) return;
      const L = new o.constructor(); L.castShadow = o.castShadow; twin.add(L); if (L.target) twin.add(L.target);
    });
    twinLamps = C.lamps.map(l => { const L = new l.constructor(); L.castShadow = l.castShadow; twin.add(L); return L; });
  }
  twin.fog = C.scene.fog; twin.environment = C.scene.environment;
  return twin;
}
// то, что появилось после загрузки: оба варианта света, настоящий свет не трогаем
export function warm(root) {
  if (!C || !root || hasLight(root)) return [];
  const R = C.renderer, n0 = R.info.programs.length, rt0 = R.getRenderTarget(), s = twinScene();
  markSkinned(root);
  const reps = depthReps(root);
  R.setRenderTarget(target());
  for (const on of [false, true]) { twinLamps.forEach(l => { l.visible = on; }); R.compile(root, C.camera, s); }
  compileDepth(reps);
  R.setRenderTarget(rt0);
  return R.info.programs.slice(n0);
}
// у всех материалов уже есть хотя бы две программы (с лампами и без) — греть нечего
function warmed(root) {
  let ok = true;
  root.traverse(o => {
    if (!ok || !(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
    for (const m of [].concat(o.material)) { const p = m && C.renderer.properties.get(m).programs; if (!p || p.size < 2) { ok = false; break; } }
  });
  return ok;
}
function flush() {
  queued = false;
  for (const o of queue) if (o.parent) { if (!warmed(o)) later(warm(o)); if (C.hero && o === C.hero()) warmIn(o); }   // герой — ещё и «в доме»
  queue.clear();
}
// дом изнутри — третий вариант света: солнце и небо + лампы комнаты (камин, свеча, печь), уличные лампы выключены.
// Комната грузится после меню (IN.load) и снаружи невидима, поэтому её программы и программы героя «в доме»
// собирались прямо при первом входе (~2,7 с на ПК). Собираем заранее через свою сцену-двойник с таким же светом.
// «Первое использование» (touch) им заранее не делаем: вход идёт под затемнением, а лишние паузы в первые секунды игры заметнее
let room = null;
function insideScene() {
  const s = new THREE.Scene(), add = o => { const L = new o.constructor(); L.castShadow = o.castShadow; s.add(L); if (L.target) s.add(L.target); };
  C.scene.traverseVisible(o => { if (o.isLight && !C.lamps.includes(o)) add(o); });   // снаружи: комната невидима, её свет сюда не попадёт
  room.traverse(o => { if (o.isLight) add(o); });
  s.fog = C.scene.fog; s.environment = C.scene.environment;
  return s;
}
function warmIn(root) {
  if (!C || !room || room.visible || !root) return [];   // уже дома — свет комнаты в сцене, кадр соберёт сам
  const R = C.renderer, n0 = R.info.programs.length, rt0 = R.getRenderTarget(), s = insideScene();
  markSkinned(root);
  const reps = depthReps(root);
  R.setRenderTarget(target());
  R.compile(root, C.camera, s);
  if (reps.length) { if (!depthMat) depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); s.fog = null; compileDepthIn(reps, s); }
  R.setRenderTarget(rt0);
  return R.info.programs.slice(n0);
}
// из дома в кадр попадает и кое-что снаружи (дальняя земля, частицы, край хутора в полукилометре):
// берём то, что видно камерой «как при входе» (поворот 0,5 — ПК, 1,0 — телефон, с запасом), и всё, что не отсекается по кадру
function seenFromInside() {
  const cam = C.camera.clone(), c = new THREE.Vector3(), fr = new THREE.Frustum(), m = new THREE.Matrix4(), list = new Set();
  room.getWorldPosition(c); c.y += 1; cam.fov *= 1.3; cam.updateProjectionMatrix();   // с запасом: герой в комнате не точно в центре
  for (const yaw of [0.2, 0.5, 0.8, 1.0, 1.3]) {
    cam.position.set(c.x + Math.sin(yaw) * 5.4, c.y + 4.75, c.z + Math.cos(yaw) * 5.4); cam.lookAt(c); cam.updateMatrixWorld();
    fr.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    C.scene.traverseVisible(o => { if (o.isMesh && (o.frustumCulled ? fr.intersectsObject(o) : [].concat(o.material).some(x => x && x.isMeshStandardMaterial))) list.add(o); });
  }
  return [...list];
}
// вызывается, когда комната загружена (game.js: IN.load().then)
export function warmInside() {
  if (!C) return;
  room = C.scene.children.find(o => o.isGroup && o.position.x === ROOM.x && o.position.z === ROOM.z && hasLight(o)) || null;
  if (!room) return;
  const go = () => (fast && !lampsReady() ? setTimeout(go, 250) : idle(() => {   // [fix4:perfui] под ночным затемнением сначала лампы, дом — потом
    const h = C.hero && C.hero(); warmIn(room); if (h && h.parent) warmIn(h);
    if (room.visible) return;
    const R = C.renderer, rt0 = R.getRenderTarget(), s = insideScene();
    R.setRenderTarget(target()); for (const o of seenFromInside()) R.compile(o, C.camera, s); R.setRenderTarget(rt0);
  }));
  go();
}
// всё, что добавляют прямо в сцену, — прогреть сразу после кадра (вещь могут достраивать после add)
export function watch() {
  C.scene.addEventListener('childadded', e => { queue.add(e.child); if (!queued) { queued = true; setTimeout(flush, 0); } });
}
// дождаться сборки программ (KHR_parallel_shader_compile: главный поток в это время свободен)
export function ready(progs, maxMs = 30000) {
  const t0 = performance.now();
  return new Promise(res => {
    const chk = () => { if (progs.every(p => !p.program || p.isReady()) || performance.now() - t0 > maxMs) res(); else setTimeout(chk, 16); };
    chk();
  });
}
// первое использование программы (getUniforms: проверка лога и адреса uniform'ов) — синхронные запросы к GPU,
// ~2–3 мс на программу; вечером, когда разом нужны ~120 «ламповых» программ, это давало рывок ~0,4 с.
// Делаем это заранее, понемногу в свободное между кадрами время
const pend = [], pendW = [];   // [fix4:perfui] pendW — фоновая сборка (варианты с лампами): их «трогаем» первыми
const idle = (f, t = 250) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: t }) : setTimeout(f, 30));   // [fix4:perfui] t
let inflight = 0, compiling = 0, bgIssued = false, lampsOk = false, fast = false, dark = false;   // [fix4:perfui] фоновая сборка: ещё не «тронуто» / ещё собирается
const head = q => q.length && (!q[0].program || q[0].isReady());
function touchRun(d) {
  const t0 = performance.now();
  while (performance.now() - t0 < (dark && !lampsOk ? 14 : 5)) {   // [fix4:perfui] под затемнением — щедрее
    const q = head(pendW) ? pendW : head(pend) ? pend : null;
    if (!q) break;
    const p = q.shift();
    if (p.program) { p.getUniforms(); p.getAttributes(); }
    if (p.__wl) { p.__wl = 0; inflight--; }   // [fix4:perfui]
  }
  if (pend.length || pendW.length) idle(touchRun, fast && !lampsOk ? 50 : 250);   // [fix4:perfui] лампы уже нужны — чаще
}
export function touch(progs) { const was = pend.length + pendW.length; for (const p of progs) (p.__wl ? pendW : pend).push(p); if (!was && pend.length + pendW.length) idle(touchRun); }
const later = progs => { if (!progs.length) return; for (const p of progs) if (!p.__wl) { p.__wl = 1; inflight++; } compiling++; ready(progs).then(() => { compiling--; touch(progs); }); };   // [fix4:perfui] счёт inflight, compiling
// [fix4:perfui] Уличные лампы можно включать, когда все их варианты шейдеров собраны и «тронуты».
// Раньше первый кадр игры с горящим фонарём ждал всю фоновую очередь (7–9 с на холодном запуске).
// game.js до этого держит лампы выключенными, потом плавно зажигает. Один раз true — дальше всегда true.
// Под ночным затемнением (dark) «трогать» заранее не ждём: первый кадр с лампами сделает это сам, его не видно
export const lampsReady = () => lampsOk || (lampsOk = bgIssued && (inflight === 0 || dark && compiling === 0) || performance.now() > 40000);   // страховка: если фоновая сборка застряла или упала — через 40 с после загрузки лампы всё равно горят
// [fix4:perfui] лампы нужны сейчас: «трогать» чаще; ночью под затемнением (d = true) — ещё и собирать крупными кусками, без пауз.
// hurry(false) — затемнение снято: «трогать» снова заранее, чтобы включение ламп на виду не дёрнуло кадр
export function hurry(d) { if (lampsOk) return; fast = true; if (d !== undefined) dark = !!d; }
// [fix4:perfui] порядок фоновой сборки: герой, видимое — от места старта (у дома) к краям, скрытое и образцы событий — в конце
function byStart(list) {
  const h = C.hero && C.hero(), c = h ? h.position : null;
  const score = r => r === h ? -1 : !r.visible || !inScene(r) ? 1e6 : !c || r.position.lengthSq() < 0.01 ? 0 : Math.hypot(r.position.x - c.x, r.position.z - c.z);
  return list.map(r => [score(r), r]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
// загрузка: вся сцена и образцы. Не ждём: первый кадр меню дождётся только своих программ (они поставлены
// в очередь первыми), остальные соберутся в фоне; «первое использование» — потом, в паузах между кадрами
export function boot(extra = []) {
  const progs = warmScene(extra, false);
  ready(progs).then(() => touch(progs));
  watch();
  // вариант «с лампами» — после меню, по частям в паузах между кадрами (через сцену-двойник, без пересборки остального)
  let roots = [...C.scene.children, ...extra.filter(r => !inScene(r))], sorted = false;
  const step = () => {
    if (!roots.length) return;
    if (!sorted) { roots = byStart(roots); sorted = true; }   // [fix4:perfui]
    const t0 = performance.now(), ms = dark ? 30 : 6, batch = [];
    while (roots.length && performance.now() - t0 < ms) batch.push(...warm(roots.shift()));
    later(batch);   // [fix4:perfui] по кускам: «трогать» можно раньше, чем соберётся вся очередь
    if (!roots.length) bgIssued = true; else if (dark) setTimeout(step, 0); else idle(step);
  };
  idle(step);
  return progs.length;
}
