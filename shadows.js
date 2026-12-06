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

   Самопочинка: каждый проход теней сверяет мировые матрицы и видимость
   склеенных предметов; если что-то сдвинулось, спряталось или удалено —
   предмет возвращается к обычной тени, его клетка пересобирается.
   Новые предметы подхватываются при пересканировании (раз в ~8 с).
   ================================================================= */

const CELL = 20;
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
  let enabled = opt.enabled !== false, lastScan = 0, rebuilds = 0;

  const sm = renderer.shadowMap, orig = sm.render;
  sm.render = function (lights, sc, cam) {
    if (!enabled || sc !== scene || !this.enabled) return orig.call(this, lights, sc, cam);
    try { heal(); } catch (e) { console.warn('shadows', e); }
    group.visible = true;
    try { orig.call(this, lights, sc, cam); } finally { group.visible = false; }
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
  const snap = o => ({ m: o.matrixWorld.elements.slice(), iv: o.isInstancedMesh ? o.instanceMatrix.version : 0, n: o.isInstancedMesh ? o.count : 1, frames: 0 });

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

  function adopt(o) {
    const parts = partsOf(o); if (!parts.length) return;
    const rec = { ...snap(o), parts, cells: new Set() };
    for (const p of parts) {
      let c = cells.get(p.cell); if (!c) cells.set(p.cell, c = { parts: new Set(), meshes: [], dirty: false });
      c.parts.add(p); c.dirty = true; rec.cells.add(p.cell);
    }
    baked.set(o, rec); o.castShadow = false;
  }
  function release(o) {
    const rec = baked.get(o); if (!rec) return;
    for (const k of rec.cells) { const c = cells.get(k); if (!c) continue; for (const p of rec.parts) c.parts.delete(p); c.dirty = true; }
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
      geo.setIndex(new THREE.BufferAttribute(index, 1)); geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mats.get(ck)); mesh.castShadow = true; mesh.receiveShadow = false; mesh.matrixAutoUpdate = false; mesh.name = 'shadowProxy:' + key;
      group.add(mesh); c.meshes.push(mesh);
    }
    if (!c.parts.size) cells.delete(key);
  }

  function heal() {
    // 1) склеенные: всё ли на месте
    for (const [o, rec] of baked) {
      if (o.castShadow || !same(o.matrixWorld.elements, rec.m) || !shown(o) ||
        (o.isInstancedMesh && (o.instanceMatrix.version !== rec.iv || o.count !== rec.n))) release(o);
    }
    // 2) кандидаты: стоят ли на месте
    const now = performance.now();
    if (now - lastScan > RESCAN_MS) { lastScan = now; scan(); }
    for (const [o, s] of pending) {
      if (!o.castShadow || !shown(o) || !same(o.matrixWorld.elements, s.m) || (o.isInstancedMesh && o.instanceMatrix.version !== s.iv)) { pending.delete(o); continue; }
      if (++s.frames >= STABLE_FRAMES) { pending.delete(o); adopt(o); }
    }
    for (const [k, c] of cells) if (c.dirty) buildCell(k, c);
  }

  return {
    get enabled() { return enabled; },
    set enabled(v) { v = !!v; if (v === enabled) return; enabled = v; if (!v) { for (const o of [...baked.keys()]) o.castShadow = true; baked.clear(); pending.clear(); for (const [k, c] of cells) { c.parts.clear(); buildCell(k, c); } } },
    /** найти новых кандидатов сейчас (например, после постройки мира или загрузки сохранения) */
    rescan() { lastScan = performance.now(); scan(); },
    stats() {
      let tris = 0, draws = 0; for (const m of group.children) { draws++; tris += m.geometry.index.count / 3; }
      return { baked: baked.size, pending: pending.size, cells: cells.size, proxies: draws, proxyTris: Math.round(tris), rebuilds };
    },
    group,
  };
}
