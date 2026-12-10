import * as THREE from 'three';

/* =================================================================
   Тени статичных предметов одним махом.
   Каждый отбрасывающий тень предмет — отдельный вызов отрисовки в проходе
   теней (до ~440 вызовов на кадр, это главный тормоз). Здесь неподвижные
   тени-отбрасыватели склеиваются в общие меши по клеткам сетки (20 м) и
   «классу» материала (сторона, вырез по альфе) — ~30–60 вызовов вместо сотен.

   Склеенные меши видны ТОЛЬКО в проходе теней: группа скрыта, а на время
   renderer.shadowMap.render (список основного прохода к этому моменту уже
   собран) включается. Оригиналы рисуются как раньше, просто castShadow = false.

   Основной проход: те же неподвижные предметы (без своих шейдеров/прозрачности)
   склеиваются по (клетка 24 м, материал) — материал общий, поэтому смена цвета
   материала видна сразу; оригиналы уходят на слой 31 (камера его не видит).

   Самопочинка: раз в кадр (scene.onBeforeRender) сверяются мировые матрицы,
   видимость, материал и геометрия склеенных предметов; если что-то сдвинулось,
   спряталось, сменило материал или удалено — предмет возвращается к обычной
   отрисовке и тени, его клетки пересобираются.
   Новые предметы подхватываются при пересканировании (раз в ~8 с).
   ================================================================= */

const CELL = 40;
// после загрузки в видеопамять копия в JS не нужна (склеенные меши никто не читает) — экономим кучу
function freeAfterUpload(geo) { const f = function () { this.array = null; }; for (const k in geo.attributes) geo.attributes[k].onUpload(f); if (geo.index) geo.index.onUpload(f); return geo; }
const STABLE_FRAMES = 20;      // столько проходов теней предмет должен стоять на месте, прежде чем склеиться
const RESCAN_MS = 8000;

export function initShadowProxies(renderer, scene, opt = {}) {
  const cellSize = opt.cell || CELL;
  const group = new THREE.Group(); group.name = '__shadowProxies'; group.visible = false; group.matrixAutoUpdate = false;
  scene.add(group);
  const cells = new Map();       // key → { parts: Set<part>, meshes: [] }
  const baked = new Map();       // object → { m: Float32Array(16), iv, n, parts: [], cells: Set }
  const pending = new Map();     // object → { m, iv, n, frames }
  const banned = new WeakSet();  // уже дважды сдвигались — не трогаем
  const strikes = new WeakMap();
  const mats = new Map();        // ключ класса → материал-заготовка для глубины
  const DBG = { drop: { cast: 0, hidden: 0, moved: 0 } };
  let enabled = opt.enabled !== false, lastScan = 0, rebuilds = 0, lastHeal = 0;
  // основной проход: те же неподвижные предметы, склеенные по (клетка, материал); оригиналы прячутся слоем HIDE
  const MAIN = opt.main !== false, mainCellSize = opt.mainCell || 24, HIDE = 31;
  const mainGroup = new THREE.Group(); mainGroup.name = '__staticBatches'; mainGroup.matrixAutoUpdate = false; scene.add(mainGroup);
  const mainCells = new Map();

  const sm = renderer.shadowMap, orig = sm.render;
  sm.render = function (lights, sc, cam) {
    if (!enabled || sc !== scene || !this.enabled) return orig.call(this, lights, sc, cam);
    group.visible = true;
    try { orig.call(this, lights, sc, cam); } finally { group.visible = false; }
  };
  // сверка — раз в кадр, после обновления матриц и до сборки списка отрисовки
  const prevOBR = scene.onBeforeRender;
  scene.onBeforeRender = function () {
    if (enabled) { const t = performance.now(); if (t - lastHeal > 4) { lastHeal = t; try { heal(); } catch (e) { console.warn('static batches', e); } } }
    return prevOBR.apply(this, arguments);
  };

  const same = (a, b) => { for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false; return true; };
  function shown(o) { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (p === scene) return true; } return false; }

  function classOf(mat) {
    if (!mat || !mat.visible || mat.colorWrite === false && mat.depthWrite === false) return null;
    const alpha = mat.alphaTest > 0 && (mat.map || mat.alphaMap);
    const key = (alpha ? (mat.map || mat.alphaMap).uuid + ':' + mat.alphaTest + (mat.alphaMap ? 'a' : '') : 'o') + '|' + mat.side + '|' + mat.shadowSide;
    if (!mats.has(key)) mats.set(key, new THREE.MeshBasicMaterial({ side: mat.side, shadowSide: mat.shadowSide,
      map: alpha ? mat.map : null, alphaMap: alpha ? mat.alphaMap : null, alphaTest: alpha ? mat.alphaTest : 0, name: 'shadowProxy' }));
    return { key, alpha: !!alpha };
  }
  function eligible(o) {
    if (!o.isMesh || !o.castShadow || o.isSkinnedMesh || o.customDepthMaterial || o.parent === group) return false;
    const g = o.geometry; if (!g || !g.attributes.position || Object.keys(g.morphAttributes || {}).length) return false;
    if (o.isInstancedMesh && (o.instanceMatrix.usage === THREE.DynamicDrawUsage || o.count === 0)) return false;
    if (o.isBatchedMesh || banned.has(o) || baked.has(o)) return false;
    return true;
  }
  const snap = o => ({ m: o.matrixWorld.elements.slice(), iv: o.isInstancedMesh ? o.instanceMatrix.version : 0, n: o.isInstancedMesh ? o.count : 1, frames: 0, moves: 0 });

  function scan() {
    scene.traverse(o => { if (eligible(o) && !pending.has(o) && shown(o)) pending.set(o, snap(o)); });
  }

  // части предмета: (материал-класс, диапазон индексов, номер экземпляра) → клетки
  const _m = new THREE.Matrix4(), _v = new THREE.Vector3();
  function partsOf(o) {
    const g = o.geometry, mats = [].concat(o.material), out = [];
    const ranges = g.groups.length && Array.isArray(o.material) ? g.groups.map(r => ({ start: r.start, count: r.count, mat: mats[r.materialIndex] }))
      : [{ start: g.drawRange.start, count: g.drawRange.count, mat: mats[0] }];
    const total = g.index ? g.index.count : g.attributes.position.count;
    const n = o.isInstancedMesh ? o.count : 1;
    if (!g.boundingSphere) g.computeBoundingSphere();
    for (let i = 0; i < n; i++) {
      const M = new THREE.Matrix4().copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(i, _m); M.multiply(_m); }
      _v.copy(g.boundingSphere.center).applyMatrix4(M);
      const key = Math.floor(_v.x / cellSize) + ',' + Math.floor(_v.z / cellSize);
      for (const r of ranges) {
        const c = classOf(r.mat); if (!c) continue;
        const start = Math.max(0, r.start), end = Math.min(total, r.start + (isFinite(r.count) ? r.count : total));
        if (end > start) out.push({ o, M, start, end, cls: c, cell: key });
      }
    }
    return out;
  }

  const OBR = THREE.Object3D.prototype.onBeforeRender, OBC = THREE.Material.prototype.onBeforeCompile;
  function mainOk(o) {
    if (!MAIN || o.isInstancedMesh || o.layers.mask !== 1 || o.onBeforeRender !== OBR || o.geometry.attributes.tangent) return false;
    return [].concat(o.material).every(m => m && !m.transparent && m.onBeforeCompile === OBC && m.visible && !m.isShaderMaterial);
  }
  const sigOf = g => Object.keys(g.attributes).sort().map(k => { const a = g.attributes[k]; return k + a.itemSize + (a.normalized ? 'n' : '') + a.array.constructor.name; }).join(',');
  function mainPartsOf(o) {
    const g = o.geometry, mats = [].concat(o.material), out = [];
    const ranges = g.groups.length && Array.isArray(o.material) ? g.groups.map(r => ({ start: r.start, count: r.count, mat: mats[r.materialIndex] }))
      : [{ start: g.drawRange.start, count: g.drawRange.count, mat: mats[0] }];
    const total = g.index ? g.index.count : g.attributes.position.count;
    if (!g.boundingSphere) g.computeBoundingSphere();
    _v.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
    const cell = Math.floor(_v.x / mainCellSize) + ',' + Math.floor(_v.z / mainCellSize), sig = sigOf(g);
    for (const r of ranges) {
      if (!r.mat) continue;
      const start = Math.max(0, r.start), end = Math.min(total, r.start + (isFinite(r.count) ? r.count : total));
      if (end > start) out.push({ o, M: o.matrixWorld.clone(), start, end, mat: r.mat, cell, key: r.mat.uuid + '|' + sig + '|' + o.receiveShadow + '|' + o.renderOrder });
    }
    return out;
  }

  function adopt(o) {
    const parts = partsOf(o); if (!parts.length) return;
    const rec = { ...snap(o), parts, cells: new Set(), main: null, mat: o.material, geo: o.geometry };
    if (mainOk(o)) {
      rec.main = mainPartsOf(o);
      for (const p of rec.main) { let c = mainCells.get(p.cell); if (!c) mainCells.set(p.cell, c = { parts: new Set(), meshes: [], dirty: false }); c.parts.add(p); c.dirty = true; }
      o.layers.set(HIDE);
    }
    for (const p of parts) {
      let c = cells.get(p.cell); if (!c) cells.set(p.cell, c = { parts: new Set(), meshes: [], dirty: false });
      c.parts.add(p); c.dirty = true; rec.cells.add(p.cell);
    }
    baked.set(o, rec); o.castShadow = false;
  }
  function release(o) {
    const rec = baked.get(o); if (!rec) return;
    for (const k of rec.cells) { const c = cells.get(k); if (!c) continue; for (const p of rec.parts) c.parts.delete(p); c.dirty = true; }
    if (rec.main) { for (const p of rec.main) { const c = mainCells.get(p.cell); if (c) { c.parts.delete(p); c.dirty = true; } } o.layers.set(0); }
    baked.delete(o); o.castShadow = true;
    const s = (strikes.get(o) || 0) + 1; strikes.set(o, s); if (s >= 2) banned.add(o);
  }

  function buildCell(key, c) {
    for (const m of c.meshes) { group.remove(m); m.geometry.dispose(); }
    c.meshes = []; c.dirty = false; rebuilds++;
    const byCls = new Map();
    for (const p of c.parts) { let l = byCls.get(p.cls.key); if (!l) byCls.set(p.cls.key, l = []); l.push(p); }
    for (const [ck, list] of byCls) {
      const alpha = list[0].cls.alpha;
      let nv = 0, ni = 0;
      for (const p of list) {
        const g = p.o.geometry;
        if (g.index) { // только используемые вершины диапазона
          const idx = g.index.array; let lo = Infinity, hi = -1;
          for (let i = p.start; i < p.end; i++) { const v = idx[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
          p.lo = lo; p.hi = hi; nv += hi - lo + 1;
        } else { p.lo = p.start; p.hi = p.end - 1; nv += p.end - p.start; }
        ni += p.end - p.start;
      }
      if (!ni) continue;
      const pos = new Float32Array(nv * 3), uv = alpha ? new Float32Array(nv * 2) : null, index = new Uint32Array(ni);
      let vo = 0, io = 0; const e = new Float32Array(16);
      for (const p of list) {
        const g = p.o.geometry, P = g.attributes.position, U = g.attributes.uv; p.M.toArray(e);
        for (let v = p.lo; v <= p.hi; v++) {
          const x = P.getX(v), y = P.getY(v), z = P.getZ(v), w = vo + v - p.lo;
          pos[w * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
          pos[w * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
          pos[w * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
          if (uv && U) { uv[w * 2] = U.getX(v); uv[w * 2 + 1] = U.getY(v); }
        }
        // зеркальная матрица (отрицательный масштаб) переворачивает треугольники — как и у оригинала, three учтёт это сам только для объекта; здесь разворачиваем вручную
        const flip = p.M.determinant() < 0;
        if (g.index) { const idx = g.index.array; for (let i = p.start; i < p.end; i += 3) { const a = idx[i] - p.lo + vo, b = idx[i + 1] - p.lo + vo, d = idx[i + 2] - p.lo + vo; index[io++] = a; index[io++] = flip ? d : b; index[io++] = flip ? b : d; } }
        else for (let i = p.start; i < p.end; i += 3) { const a = i - p.lo + vo; index[io++] = a; index[io++] = flip ? a + 2 : a + 1; index[io++] = flip ? a + 1 : a + 2; }
        vo += p.hi - p.lo + 1;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(index, 1)); geo.computeBoundingSphere(); freeAfterUpload(geo);
      const mesh = new THREE.Mesh(geo, mats.get(ck)); mesh.castShadow = true; mesh.receiveShadow = false; mesh.matrixAutoUpdate = false; mesh.name = 'shadowProxy:' + key;
      group.add(mesh); c.meshes.push(mesh);
    }
    if (!c.parts.size) cells.delete(key);
  }

  const _n = new THREE.Matrix3(), _p = new THREE.Vector3();
  function buildMainCell(key, c) {
    for (const m of c.meshes) { mainGroup.remove(m); m.geometry.dispose(); }
    c.meshes = []; c.dirty = false;
    const byKey = new Map();
    for (const p of c.parts) { let l = byKey.get(p.key); if (!l) byKey.set(p.key, l = []); l.push(p); }
    for (const list of byKey.values()) {
      let nv = 0, ni = 0;
      for (const p of list) {
        const g = p.o.geometry;
        if (g.index) { const idx = g.index.array; let lo = Infinity, hi = -1; for (let i = p.start; i < p.end; i++) { const v = idx[i]; if (v < lo) lo = v; if (v > hi) hi = v; } p.lo = lo; p.hi = hi; }
        else { p.lo = p.start; p.hi = p.end - 1; }
        nv += p.hi - p.lo + 1; ni += p.end - p.start;
      }
      if (!ni) continue;
      const g0 = list[0].o.geometry, geo = new THREE.BufferGeometry(), out = {};
      for (const k in g0.attributes) { const a = g0.attributes[k]; out[k] = { a: new (k === 'position' || k === 'normal' ? Float32Array : a.array.constructor)(nv * a.itemSize), n: a.itemSize, norm: a.normalized }; }
      const index = new Uint32Array(ni); let vo = 0, io = 0;
      for (const p of list) {
        const g = p.o.geometry; _n.getNormalMatrix(p.M);
        for (const k in out) {
          const A = g.attributes[k], O = out[k], n = O.n, arr = O.a;
          for (let v = p.lo; v <= p.hi; v++) {
            const w = (vo + v - p.lo) * n;
            if (k === 'position') { _p.fromBufferAttribute(A, v).applyMatrix4(p.M); arr[w] = _p.x; arr[w + 1] = _p.y; arr[w + 2] = _p.z; }
            else if (k === 'normal') { _p.fromBufferAttribute(A, v).applyMatrix3(_n).normalize(); arr[w] = _p.x; arr[w + 1] = _p.y; arr[w + 2] = _p.z; }
            else for (let j = 0; j < n; j++) arr[w + j] = A.getComponent(v, j);
          }
        }
        const flip = p.M.determinant() < 0;
        if (g.index) { const idx = g.index.array; for (let i = p.start; i < p.end; i += 3) { const a = idx[i] - p.lo + vo, b = idx[i + 1] - p.lo + vo, d = idx[i + 2] - p.lo + vo; index[io++] = a; index[io++] = flip ? d : b; index[io++] = flip ? b : d; } }
        else for (let i = p.start; i < p.end; i += 3) { const a = i - p.lo + vo; index[io++] = a; index[io++] = flip ? a + 2 : a + 1; index[io++] = flip ? a + 1 : a + 2; }
        vo += p.hi - p.lo + 1;
      }
      for (const k in out) geo.setAttribute(k, new THREE.BufferAttribute(out[k].a, out[k].n, out[k].norm));
      geo.setIndex(new THREE.BufferAttribute(index, 1)); geo.computeBoundingSphere(); freeAfterUpload(geo);
      const p0 = list[0], mesh = new THREE.Mesh(geo, p0.mat);
      mesh.receiveShadow = p0.o.receiveShadow; mesh.castShadow = false; mesh.renderOrder = p0.o.renderOrder; mesh.matrixAutoUpdate = false; mesh.name = 'staticBatch:' + key;
      mainGroup.add(mesh); c.meshes.push(mesh);
    }
    if (!c.parts.size) mainCells.delete(key);
  }

  function heal() {
    // 1) склеенные: всё ли на месте
    // [perf] forEach, а не for…of с [ключ, значение]: тот на каждый элемент создаёт массив (~40 КБ мусора на кадр)
    baked.forEach(checkBaked);
    // 2) кандидаты: стоят ли на месте
    const now = performance.now();
    if (now - lastScan > RESCAN_MS) { lastScan = now; scan(); }
    if (pending.size) pending.forEach(checkPending);
    cells.forEach(buildDirty); mainCells.forEach(buildDirtyMain);
  }
  function checkBaked(rec, o) {
    if (o.castShadow || o.material !== rec.mat || o.geometry !== rec.geo || !same(o.matrixWorld.elements, rec.m) || !shown(o) ||
      (o.isInstancedMesh && (o.instanceMatrix.version !== rec.iv || o.count !== rec.n))) release(o);
  }
  function checkPending(s, o) {
    if (!o.castShadow || !shown(o)) { DBG.drop[!o.castShadow ? 'cast' : 'hidden']++; pending.delete(o); return; }
    if (!same(o.matrixWorld.elements, s.m) || (o.isInstancedMesh && o.instanceMatrix.version !== s.iv)) {   // сдвинулся: ждём заново, после трёх сдвигов считаем подвижным
      if (++s.moves > 3) { DBG.drop.moved++; pending.delete(o); } else { Object.assign(s, snap(o), { moves: s.moves }); }
      return;
    }
    if (++s.frames >= STABLE_FRAMES) { pending.delete(o); adopt(o); }
  }
  const buildDirty = (c, k) => { if (c.dirty) buildCell(k, c); };
  const buildDirtyMain = (c, k) => { if (c.dirty) buildMainCell(k, c); };

  return {
    get enabled() { return enabled; },
    set enabled(v) { v = !!v; if (v === enabled) return; enabled = v; if (!v) { for (const [o, rec] of baked) { o.castShadow = true; if (rec.main) o.layers.set(0); } baked.clear(); pending.clear(); for (const [k, c] of cells) { c.parts.clear(); buildCell(k, c); } for (const [k, c] of mainCells) { c.parts.clear(); buildMainCell(k, c); } } },
    /** найти новых кандидатов сейчас (например, после постройки мира или загрузки сохранения) */
    rescan() { lastScan = performance.now(); scene.updateMatrixWorld(); scan(); },
    stats() {
      let tris = 0, draws = 0; for (const m of group.children) { draws++; tris += m.geometry.index.count / 3; }   // count живёт и без массива
      let merged = 0; for (const r of baked.values()) if (r.main) merged++;
      return { baked: baked.size, pending: pending.size, cells: cells.size, proxies: draws, proxyTris: Math.round(tris), rebuilds, merged, batches: mainGroup.children.length, drop: { ...DBG.drop } };
    },
    group,
  };
}
