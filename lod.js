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
    const r2 = radius * radius, inner = radius - fade, near = radius * 0.42;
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
