import * as THREE from 'three';

/* =================================================================
   LOD мелкой растительности: трава, цветы, клевер, грибы, камушки, папоротники.

   Замер (2560×1440): в кадре ~1,35 млн треугольников, из них трава ~340 тыс.
   и цветы ~110 тыс. — а дальше ~30 м они тонут в дымке и почти не видны.

   • Находим в сцене InstancedMesh мелких предметов (радиус экземпляра < 0,9 м,
     без своей тени) и склеиваем одинаковые (геометрия + материал) из разных
     секторов в одну пачку — меньше вызовов отрисовки.
   • Раз в ~0,25 с (или когда камера сдвинулась на 1,5 м) переписываем список
     экземпляров: только ближе радиуса; на последних метрах экземпляр плавно
     уменьшается до нуля — без «выскакивания».

   initDetailLod(scene, { radius, fade }) → { update(cameraPos, force), setRadius(r), stats }
   ================================================================= */

const SMALL = 0.9, MIN_KEEP = 0.3;

export function initDetailLod(scene, opt = {}) {
  let radius = opt.radius ?? 34, fade = opt.fade ?? 6;
  const sets = [];          // { im, src: Float32Array(16n), pos: Float32Array(2n), col: Float32Array|null, n }
  const stats = { merged: 0, removed: 0, sets: 0, active: 0, total: 0 };

  // 1) найти и склеить
  const found = new Map();
  scene.traverse(o => {
    if (!o.isInstancedMesh || o.castShadow || !o.visible || o.frustumCulled === false || o.parent !== scene || o.count < 2) return;
    const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    const m = new THREE.Matrix4(); o.getMatrixAt(0, m);
    const sc = Math.max(new THREE.Vector3().setFromMatrixColumn(m, 0).length(), new THREE.Vector3().setFromMatrixColumn(m, 1).length());
    if (g.boundingSphere.radius * sc > SMALL) return;
    const key = g.uuid + '|' + [].concat(o.material).map(x => x.uuid).join(',');
    if (!found.has(key)) found.set(key, []);
    found.get(key).push(o);
  });
  for (const list of found.values()) {
    const first = list[0], n = list.reduce((a, o) => a + o.count, 0);
    const src = new Float32Array(n * 16), pos = new Float32Array(n * 2);
    const hasCol = list.every(o => o.instanceColor), col = hasCol ? new Float32Array(n * 3) : null;
    let k = 0;
    for (const o of list) {
      for (let i = 0; i < o.count; i++, k++) {
        src.set(o.instanceMatrix.array.subarray(i * 16, i * 16 + 16), k * 16);
        pos[k * 2] = src[k * 16 + 12]; pos[k * 2 + 1] = src[k * 16 + 14];
        if (col) col.set(o.instanceColor.array.subarray(i * 3, i * 3 + 3), k * 3);
      }
    }
    const im = list.length === 1 ? first : new THREE.InstancedMesh(first.geometry, first.material, n);
    if (im !== first) {
      im.receiveShadow = first.receiveShadow; im.castShadow = false; im.renderOrder = first.renderOrder; im.name = first.name;
      if (col) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      scene.add(im);
      for (const o of list) { scene.remove(o); stats.removed++; }
      stats.merged++;
    }
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const h = new Float32Array(n); for (let i = 0; i < n; i++) { const x = Math.sin(i * 12.9898 + pos[i * 2] * 78.233 + pos[i * 2 + 1] * 37.719) * 43758.5453; h[i] = x - Math.floor(x); }
    im.userData.lodKind = 'detail';
    sets.push({ im, src, pos, col, n, h });
    stats.total += n;
  }
  stats.sets = sets.length;

  // 2) ближние экземпляры, с плавным уменьшением у края
  const last = new THREE.Vector3(1e9, 0, 1e9); let lastT = 0;
  const box = new THREE.Box3(), v = new THREE.Vector3(), sph = new THREE.Sphere();
  function update(cam, force) {
    const now = performance.now();
    if (!force && now - lastT < 250 && Math.hypot(cam.x - last.x, cam.z - last.z) < 1.5) return;
    if (!force && Math.hypot(cam.x - last.x, cam.z - last.z) < 0.4 && now - lastT < 1000) return;
    last.copy(cam); lastT = now;
    const r2 = radius * radius, inner = radius - fade, near = radius * 0.5;
    let active = 0;
    for (const s of sets) {
      const dst = s.im.instanceMatrix.array, dc = s.col && s.im.instanceColor.array;
      let c = 0; box.makeEmpty();
      for (let i = 0; i < s.n; i++) {
        const dx = s.pos[i * 2] - cam.x, dz = s.pos[i * 2 + 1] - cam.z, d2 = dx * dx + dz * dz;
        if (d2 > r2) continue;
        // густота редеет с расстоянием: вблизи всё, к краю ~треть; у каждого экземпляра свой устойчивый порог
        const d = Math.sqrt(d2), keep = d <= near ? 1 : 1 - (1 - MIN_KEEP) * (d - near) / (radius - near), h = s.h[i];
        if (h > keep) continue;
        const k = Math.min(d <= inner ? 1 : Math.max(0.001, (radius - d) / fade), Math.max(0.001, (keep - h) / 0.08)) * (1 + 0.15 * (1 - keep));
        const o = i * 16, w = c * 16;
        for (let j = 0; j < 12; j++) dst[w + j] = s.src[o + j] * (j % 4 === 3 ? 1 : k);
        dst[w + 12] = s.src[o + 12]; dst[w + 13] = s.src[o + 13]; dst[w + 14] = s.src[o + 14]; dst[w + 15] = 1;
        if (dc) dc.set(s.col.subarray(i * 3, i * 3 + 3), c * 3);
        box.expandByPoint(v.set(s.src[o + 12], s.src[o + 13], s.src[o + 14]));
        c++;
      }
      s.im.count = c; s.im.instanceMatrix.needsUpdate = true; if (dc) s.im.instanceColor.needsUpdate = true;
      s.im.visible = c > 0;
      // рамка для отсечения камерой — по активным экземплярам (+ запас на размер куста)
      if (c) { if (!s.im.boundingSphere) s.im.boundingSphere = new THREE.Sphere(); box.getBoundingSphere(sph); s.im.boundingSphere.copy(sph); s.im.boundingSphere.radius += SMALL * 1.5; }
      active += c;
    }
    stats.active = active;
  }
  return { update, setRadius(r) { radius = r; fade = Math.min(fade, r * 0.3); lastT = 0; }, stats };
}

/* =================================================================
   LOD деревьев и крупных кустов (InstancedMesh с большой геометрией).

   Дальше radius от героя экземпляр рисуется упрощённой копией:
   • листва из отдельных «карточек» — половина карточек убрана, оставшиеся
     увеличены на треть (площадь кроны та же, вершин вдвое меньше);
   • стволы и сплошные кроны — склейка вершин по сетке (vertex clustering).
   Переключение с запасом ±2 м, чтобы на границе ничего не мигало.

   initTreeLod(scene, { radius, onChange }) → { update(pos, force), setRadius(r), stats }
   ================================================================= */
const MIN_TRIS = 280;

function readGeo(g) {
  const P = g.attributes.position, n = P.count, idx = g.index ? g.index.array : null, tc = (idx ? idx.length : n) / 3;
  const tri = new Uint32Array(tc * 3); for (let i = 0; i < tc * 3; i++) tri[i] = idx ? idx[i] : i;
  const groups = g.groups.length ? g.groups.map(x => [x.start / 3, x.count / 3, x.materialIndex]) : [[0, tc, 0]];
  return { P, n, tri, tc, groups };
}
// собрать геометрию из списка треугольников (по группам), копируя все атрибуты выбранных вершин
function buildGeo(g, trisByGroup, movePos, moveNrm) {
  const out = new THREE.BufferGeometry(), remap = new Map(), order = [], index = [];
  let start = 0;
  for (const [list, mi] of trisByGroup) {
    for (const v of list) { let id = remap.get(v); if (id === undefined) { id = order.length; remap.set(v, id); order.push(v); } index.push(id); }
    if (list.length) out.addGroup(start, list.length, mi); start += list.length;
  }
  for (const name in g.attributes) {
    const a = g.attributes[name], sz = a.itemSize, arr = new a.array.constructor(order.length * sz);
    for (let i = 0; i < order.length; i++) for (let k = 0; k < sz; k++) arr[i * sz + k] = a.array[order[i] * sz + k];
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz, a.normalized));
  }
  if (movePos) { const p = out.attributes.position.array; for (let i = 0; i < order.length; i++) { const m = movePos.get(order[i]); if (m) { p[i * 3] = m[0]; p[i * 3 + 1] = m[1]; p[i * 3 + 2] = m[2]; } } }
  if (moveNrm && out.attributes.normal) { const a = out.attributes.normal, f = a.normalized ? 127 : 1; for (let i = 0; i < order.length; i++) { const m = moveNrm.get(order[i]); if (m) a.setXYZ(i, m[0], m[1], m[2]); } void f; }
  out.setIndex(order.length > 65535 ? new THREE.BufferAttribute(new Uint32Array(index), 1) : new THREE.BufferAttribute(new Uint16Array(index), 1));
  if (out.groups.length <= 1 && !g.groups.length) out.clearGroups();
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}
// листва-карточки: связные куски по совпадающим вершинам; оставляем каждый второй и увеличиваем
function cardLod(g, keep = 0.5, grow = 1.34) {
  const { P, n, tri, tc, groups } = readGeo(g);
  const key = new Map(), weld = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.round(P.getX(i) * 2000) + ',' + Math.round(P.getY(i) * 2000) + ',' + Math.round(P.getZ(i) * 2000); let id = key.get(k); if (id === undefined) { id = key.size; key.set(k, id); } weld[i] = id; }
  const par = new Uint32Array(key.size); for (let i = 0; i < par.length; i++) par[i] = i;
  const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < tc; t++) { const a = find(weld[tri[t * 3]]), b = find(weld[tri[t * 3 + 1]]), c = find(weld[tri[t * 3 + 2]]); par[b] = a; par[find(c)] = a; }
  const comp = new Map();   // корень → { verts:Set, c:[x,y,z], k }
  for (let i = 0; i < n; i++) { const r = find(weld[i]); let c = comp.get(r); if (!c) { c = { v: [], k: comp.size }; comp.set(r, c); } c.v.push(i); }
  if (comp.size < 8) return null;   // это не карточки, а сплошная крона
  const move = new Map(), dead = new Set();
  let j = 0;
  for (const [r, c] of comp) {
    // устойчивый выбор: по порядку кусков, через один (с поправкой на keep)
    const on = Math.floor((j + 1) * keep) > Math.floor(j * keep); j++;
    if (!on) { dead.add(r); continue; }
    let cx = 0, cy = 0, cz = 0; for (const v of c.v) { cx += P.getX(v); cy += P.getY(v); cz += P.getZ(v); } cx /= c.v.length; cy /= c.v.length; cz /= c.v.length;
    for (const v of c.v) move.set(v, [cx + (P.getX(v) - cx) * grow, cy + (P.getY(v) - cy) * grow, cz + (P.getZ(v) - cz) * grow]);
  }
  const lists = groups.map(([s, c, mi]) => { const l = []; for (let t = s; t < s + c; t++) if (!dead.has(find(weld[tri[t * 3]]))) l.push(tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]); return [l, mi]; });
  return buildGeo(g, lists, move);
}
// стволы и сплошные формы: вершины одной ячейки сетки сливаются в среднюю точку
function clusterLod(g, cellsAlong = 11) {
  const { P, n, tri, tc, groups } = readGeo(g);
  if (!g.boundingBox) g.computeBoundingBox();
  const bb = g.boundingBox, size = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) || 1, cell = size / cellsAlong;
  const cells = new Map(), rep = new Uint32Array(n), N = g.attributes.normal;
  for (let i = 0; i < n; i++) {
    const k = Math.floor((P.getX(i) - bb.min.x) / cell) + ',' + Math.floor((P.getY(i) - bb.min.y) / cell) + ',' + Math.floor((P.getZ(i) - bb.min.z) / cell);
    let c = cells.get(k); if (!c) { c = { first: i, x: 0, y: 0, z: 0, m: 0, nx: 0, ny: 0, nz: 0 }; cells.set(k, c); }
    c.x += P.getX(i); c.y += P.getY(i); c.z += P.getZ(i); c.m++; rep[i] = c.first;
    if (N) { c.nx += N.getX(i); c.ny += N.getY(i); c.nz += N.getZ(i); }
  }
  const move = new Map(); for (const c of cells.values()) move.set(c.first, [c.x / c.m, c.y / c.m, c.z / c.m]);
  const lists = groups.map(([s, c, mi]) => { const l = []; for (let t = s; t < s + c; t++) { const a = rep[tri[t * 3]], b = rep[tri[t * 3 + 1]], d = rep[tri[t * 3 + 2]]; if (a !== b && b !== d && a !== d) l.push(a, b, d); } return [l, mi]; });
  // нормали — средние по ячейке (как в исходной модели: у ёлок и крон они «художественные», пересчёт их затемняет)
  const nrm = new Map(); if (N) for (const c of cells.values()) { const l = Math.hypot(c.nx, c.ny, c.nz) || 1; nrm.set(c.first, [c.nx / l, c.ny / l, c.nz / l]); }
  return buildGeo(g, lists, move, nrm);
}
const triCount = g => (g.index ? g.index.count : g.attributes.position.count) / 3;

export function initTreeLod(scene, opt = {}) {
  let radius = opt.radius ?? 26; const HYST = 2;
  const cache = new Map(), sets = [], stats = { sets: 0, trisFull: 0, trisLod: 0, far: 0, total: 0, ms: 0 };
  const t0 = performance.now();
  const lodOf = (g, alpha) => {
    if (cache.has(g.uuid)) return cache.get(g.uuid);
    let l = null;
    try { l = (alpha && cardLod(g)) || clusterLod(g); } catch (e) { console.warn('tree lod', e); }
    if (l && triCount(l) > triCount(g) * 0.75) { l.dispose(); l = null; }   // выигрыша нет — не трогаем
    cache.set(g.uuid, l); return l;
  };
  for (const o of [...scene.children]) {
    if (!o.isInstancedMesh || o.userData.lodKind || !o.visible || o.count < 1 || triCount(o.geometry) < MIN_TRIS) continue;
    const mats = [].concat(o.material); if (mats.some(m => m.isShaderMaterial)) continue;
    const lg = lodOf(o.geometry, mats.some(m => m.alphaTest > 0)); if (!lg) continue;
    const n = o.count, src = Float32Array.from(o.instanceMatrix.array.subarray(0, n * 16));
    const far = new THREE.InstancedMesh(lg, o.material, n);
    far.castShadow = o.castShadow; far.receiveShadow = o.receiveShadow; far.renderOrder = o.renderOrder; far.name = o.name; far.count = 0; far.visible = false;
    far.userData.lodKind = o.userData.lodKind = 'tree';
    o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); far.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(far);
    sets.push({ near: o, far, src, n, isFar: new Uint8Array(n), rad: o.geometry.boundingSphere ? o.geometry.boundingSphere.radius : 3 });
    stats.trisFull += triCount(o.geometry) * n; stats.trisLod += triCount(lg) * n; stats.total += n;
  }
  stats.sets = sets.length; stats.ms = Math.round(performance.now() - t0);

  const last = new THREE.Vector3(1e9, 0, 1e9), box = [new THREE.Box3(), new THREE.Box3()], v = new THREE.Vector3();
  function update(c, force) {
    if (!force && Math.hypot(c.x - last.x, c.z - last.z) < 1.5) return;
    last.copy(c);
    let changed = false, farN = 0;
    for (const s of sets) {
      let dirty = force;
      for (let i = 0; i < s.n; i++) {
        const d = Math.hypot(s.src[i * 16 + 12] - c.x, s.src[i * 16 + 14] - c.z), f = s.isFar[i] ? d > radius - HYST : d > radius + HYST;
        if (f !== !!s.isFar[i]) { s.isFar[i] = f ? 1 : 0; dirty = true; }
      }
      if (dirty) {
        const cnt = [0, 0], dst = [s.near.instanceMatrix.array, s.far.instanceMatrix.array]; box[0].makeEmpty(); box[1].makeEmpty();
        for (let i = 0; i < s.n; i++) { const k = s.isFar[i], o = i * 16; dst[k].set(s.src.subarray(o, o + 16), cnt[k] * 16); cnt[k]++; box[k].expandByPoint(v.set(s.src[o + 12], s.src[o + 13], s.src[o + 14])); }
        [s.near, s.far].forEach((m, k) => {
          m.count = cnt[k]; m.visible = cnt[k] > 0; m.instanceMatrix.needsUpdate = true;
          if (cnt[k]) { if (!m.boundingSphere) m.boundingSphere = new THREE.Sphere(); box[k].getBoundingSphere(m.boundingSphere); const e = s.src, sc = Math.hypot(e[0], e[1], e[2]); m.boundingSphere.radius += s.rad * sc * 1.6 + 1; }
        });
        changed = true;
      }
      farN += s.far.count;
    }
    stats.far = farN;
    if (changed && opt.onChange) opt.onChange();
  }
  return { update, setRadius(r) { radius = r; last.set(1e9, 0, 1e9); }, stats };
}
