import * as THREE from 'three';

/* =================================================================
   Окружение хутора: рельеф (ровная поляна, холмы, горы), лес вокруг,
   дальний лес из спрайтов-импостеров, облака, крутящаяся мельница.
   ================================================================= */

// туман считаем по расстоянию до камеры, а не по глубине: при повороте камеры
// дальние горы и лес не «плывут» и края земли не выглядывают сбоку кадра
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = length( mvPosition.xyz );\n#endif';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- шум и детерминированный случай (мир одинаковый при каждой загрузке) ---------- */
function hash2(ix, iz) { let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
export function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
export function fbm(x, z, oct = 4) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += vnoise(x * f + i * 17.3, z * f - i * 9.1) * a; n += a; a *= 0.5; f *= 2.03; } return s / n; }
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------- рельеф ---------- */
export const FLAT_R = 31;          // внутри — земля строго y = 0 (игрок ходит до r = 30)
export function heightAt(x, z) {
  const r = Math.hypot(x, z);
  if (r <= FLAT_R) return 0;
  const e = r - FLAT_R, k = smooth(0, 30, e);
  let h = k * k * 2.4;                                                                    // мягкий бортик поляны
  h += smooth(8, 80, e) * Math.pow(fbm(x * 0.011 + 11.3, z * 0.011 - 4.7), 1.7) * 38;      // холмы
  h += Math.max(0, r - 90) * 0.04;                                                        // общий подъём к горам
  const m = smooth(220, 420, r);                                                          // дальние горы: невысокие, тонут в дымке
  if (m > 0) {
    const ridge = 1 - Math.abs(fbm(x * 0.0042 + 2.1, z * 0.0042 + 8.3, 5) * 2 - 1);
    h += m * (14 + Math.pow(ridge, 2.2) * 120 + fbm(x * 0.017, z * 0.017, 3) * 12);
  }
  return h;
}
function slopeAt(x, z) { const e = 0.7; return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e); }

const GC = {
  g1: new THREE.Color('#6f9a45'), g2: new THREE.Color('#8fae52'), g3: new THREE.Color('#5a843c'),
  hill: new THREE.Color('#5d8a3e'), hillDry: new THREE.Color('#8f9f55'), forest: new THREE.Color('#3f6631'), floor: new THREE.Color('#3f5a26'),
  rock: new THREE.Color('#8d9496'), rockDark: new THREE.Color('#6f7a78'), snow: new THREE.Color('#f1f5f8'), alpine: new THREE.Color('#6d8a4a'),
};
function groundColor(x, z, h, out) {
  const r = Math.hypot(x, z), n = vnoise(x * 0.23, z * 0.23) * 0.6 + lerp(vnoise(x * 0.9, z * 0.9), 0.5, smooth(50, 90, r)) * 0.4;
  out.copy(GC.g1).lerp(GC.g2, n).lerp(GC.g3, smooth(0.55, 0.9, vnoise(x * 0.05 + 3, z * 0.05)) * 0.5);
  if (r > FLAT_R - 2) {
    out.lerp(GC.floor, smooth(FLAT_R - 1, FLAT_R + 3, r) * (1 - smooth(46, 70, r)) * (0.8 + vnoise(x * 0.3, z * 0.3) * 0.2));   // тенистая подстилка под опушкой
    const far = smooth(FLAT_R - 2, 70, r);
    const hillC = new THREE.Color().copy(GC.hill).lerp(GC.hillDry, smooth(0.5, 0.8, fbm(x * 0.03, z * 0.03, 3)) * 0.6);
    hillC.lerp(GC.forest, smooth(0.42, 0.62, fbm(x * 0.02 + 5.5, z * 0.02 - 1.2, 3)) * 0.7);
    out.lerp(hillC, far);
    const s = slopeAt(x, z), rn = vnoise(x * 0.07, z * 0.07);
    out.lerp(GC.alpine, smooth(45, 75, h) * 0.6);                                                   // альпийские луга выше леса
    const rocky = Math.max(smooth(75 + rn * 30, 105 + rn * 30, h), smooth(0.9, 1.6, s) * smooth(50, 80, h));
    if (rocky > 0) out.lerp(new THREE.Color().copy(GC.rock).lerp(GC.rockDark, vnoise(x * 0.11, z * 0.11) * 0.7), rocky);
    const snow = smooth(118 + rn * 30, 138 + rn * 30, h) * (1 - smooth(1.2, 2.0, s) * 0.6);
    if (snow > 0) out.lerp(GC.snow, snow);
  }
  return out;
}

// мелкая «травяная» текстура-множитель, чтобы ровная земля не была пластиковой
function detailTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, 256, 256);
  const R = rng(91);
  for (let i = 0; i < 2600; i++) {
    const v = 180 + R() * 75 | 0, x = R() * 256, y = R() * 256, l = 2 + R() * 5, a = R() * Math.PI;
    g.strokeStyle = `rgba(${v},${v},${v},${0.35 + R() * 0.4})`; g.lineWidth = 1 + R();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    // бесшовность: дублируем у краёв
    if (x < 8 || y < 8) { g.beginPath(); g.moveTo(x + 256 * (x < 8), y + 256 * (y < 8)); g.lineTo(x + 256 * (x < 8) + Math.cos(a) * l, y + 256 * (y < 8) + Math.sin(a) * l); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ringGeometry(radii, segs) {
  const nv = radii.length * (segs + 1), pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const c = new THREE.Color(); let k = 0;
  radii.forEach(r => {
    for (let s = 0; s <= segs; s++) {
      const a = s / segs * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z), e = Math.max(0.6, r * 0.012);
      pos.set([x, h, z], k * 3);
      const nx = heightAt(x - e, z) - heightAt(x + e, z), nz = heightAt(x, z - e) - heightAt(x, z + e), l = Math.hypot(nx, 2 * e, nz);
      nor.set([nx / l, 2 * e / l, nz / l], k * 3);
      groundColor(x, z, h, c); col.set([Math.min(1, c.r * 1.12), Math.min(1, c.g * 1.12), Math.min(1, c.b * 1.12)], k * 3);
      uv.set([x / 4, z / 4], k * 2); k++;
    }
  });
  const idx = [];
  for (let i = 0; i < radii.length - 1; i++) for (let s = 0; s < segs; s++) {
    const a = i * (segs + 1) + s, b = a + segs + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);   // против часовой при взгляде сверху
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

export const TERRAIN_R = 470;
export function buildTerrain(scene, renderer) {
  const inner = [], outer = [];
  for (let r = 0; r < FLAT_R; r += 1.5) inner.push(r);
  for (let r = FLAT_R; r < 64; r += 1.5) inner.push(r);
  inner.push(64); outer.push(64);
  for (let r = 67; r < 130; r += 3) outer.push(r);
  for (let r = 130; r < 250; r += 5) outer.push(r);
  for (let r = 250; r < TERRAIN_R; r += 7) outer.push(r);
  outer.push(TERRAIN_R);
  const tex = detailTexture(); tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 1 });
  const near = new THREE.Mesh(ringGeometry(inner, 240), mat); near.receiveShadow = true; near.name = 'ground';
  // дальнюю часть не затеняем (тень всё равно не дотягивается) — дешевле на слабых видеокартах
  const far = new THREE.Mesh(ringGeometry(outer, 240), mat.clone()); far.name = 'groundFar';
  // [perf] земля — последней из непрозрачного (перед небом): то, что закрыто травой, домами и деревьями,
  // не закрашивается зря. Замер (2560×1440, Iris Xe): −1,1 мс видеокарты на кадр, картинка та же
  near.renderOrder = far.renderOrder = 1e5;
  scene.add(near, far);
  return near;
}

/* ---------- тропинки: мягкие края, чуть выше земли, polygonOffset против мерцания ---------- */
let pathMat = null;
export function pathMaterial() {
  if (pathMat) return pathMat;
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  const R = rng(5); const img = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
    const u = x / 63, edge = smooth(0, 0.32, u) * smooth(1, 0.68, u);
    const n = vnoise(x * 0.25, y * 0.12) * 0.5 + vnoise(x * 0.6, y * 0.5) * 0.5;
    const a = clamp(edge * 1.35 - (1 - edge) * 0.2 + (n - 0.5) * 0.55 * (1 - edge * 0.6), 0, 1);
    const v = 205 + (n - 0.5) * 60 + (R() - 0.5) * 26, i = (y * 64 + x) * 4;
    img.data[i] = v; img.data[i + 1] = v * 0.93; img.data[i + 2] = v * 0.8; img.data[i + 3] = a * 235;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  pathMat = new THREE.MeshStandardMaterial({ color: '#c2a878', map: t, roughness: 1, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  return pathMat;
}
export function pathGeometry(pts, w, y = 0.012) {
  const v = [], uv = [], idx = []; let run = 0;
  pts.forEach((p, i) => {
    const q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
    const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l * w, nz = dx / l * w;
    if (i) run += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    v.push(p[0] + nx, y, p[1] + nz, p[0] - nx, y, p[1] - nz); uv.push(0, run / 3, 1, run / 3);
    if (i) { const a = i * 2; idx.push(a - 2, a, a - 1, a - 1, a, a + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  g.setIndex(idx); return g;
}

/* ---------- зоны, где нельзя ставить деревья, камни и большие предметы ---------- */
export const RESERVED = [
  { x: 12, z: 10, r: 5.5 },                    // пруд (другая часть игры)
  { x: -17.5, z: 9.5, hw: 5, hd: 5 },          // сад: x −22…−13, z 5…14
];
export const isReserved = (x, z, pad = 0) => RESERVED.some(a => a.r ? Math.hypot(x - a.x, z - a.z) < a.r + pad : (Math.abs(x - a.x) < a.hw + pad && Math.abs(z - a.z) < a.hd + pad));

/* ---------- инстансинг готовой модели (лес у края поляны, папоротники) ---------- */
// каждый сектор — отдельный вызов отрисовки, а они дороже треугольников и на ПК, и на телефоне
const MIN_PER_SECTOR = 12, HEAVY_TRIS = 20000;
export function instanceModel(scene, t, list, opt = {}) {
  // list: [{x,y,z,s,rot}] → по секторам, чтобы камера отсекала невидимые
  // сектор ради отсечения камерой имеет смысл, только если в нём много треугольников: каждый сектор — свой вызов отрисовки.
  // Тяжёлые модели (деревья) делим как просили, мелочь (камни, кусты, цветы) — крупнее.
  let triPer = 0; t.obj.traverse(m => { if (m.isMesh) { const g = m.geometry; triPer += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  const want = opt.sectors || 6, heavy = triPer * list.length > HEAVY_TRIS;
  const SECT = heavy ? want : Math.max(1, Math.min(want, Math.round(list.length / MIN_PER_SECTOR))), groups = Array.from({ length: SECT }, () => []);
  for (const p of list) groups[Math.floor(((Math.atan2(p.z, p.x) / (Math.PI * 2)) + 1) % 1 * SECT) % SECT].push(p);
  t.obj.updateMatrixWorld(true);
  const off = new THREE.Matrix4().makeTranslation(-t.cx, -t.minY, -t.cz), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), S = new THREE.Vector3(), P = new THREE.Vector3();
  const parts = [];
  t.obj.traverse(m => {
    if (!m.isMesh) return;
    const mats = [].concat(m.material).map(x => { let c = x.clone(); if (opt.mat) c = opt.mat(c) || c; if ((c.alphaTest || opt.windAll) && opt.wind) opt.wind(c, opt.windK ?? 0.012); return c; });
    parts.push({ geo: m.geometry, mat: mats.length === 1 ? mats[0] : mats, local: off.clone().multiply(m.matrixWorld) });
  });
  const out = [];
  for (const g of groups) {
    if (!g.length) continue;
    for (const part of parts) {
      const im = new THREE.InstancedMesh(part.geo, part.mat, g.length);
      g.forEach((p, i) => { q.setFromAxisAngle(up, p.rot); M.compose(P.set(p.x, p.y, p.z), q, S.setScalar(p.s)); im.setMatrixAt(i, M.multiply(part.local)); });
      im.castShadow = !!opt.castShadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); out.push(im);
    }
  }
  return out;
}

/* ---------- импостеры: дальний лес — плоские спрайты, повёрнутые к камере ---------- */
function bakeImpostors(renderer, T, names) {
  const CW = 256, CH = 512, n = names.length;
  const rt = new THREE.WebGLRenderTarget(CW * n, CH, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.6));
  const dl = new THREE.DirectionalLight(0xffffff, 0.9); dl.position.set(0.4, 1, 0.6); sc.add(dl);
  const prevT = renderer.getRenderTarget(), prevC = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha(), prevAuto = renderer.autoClear;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x2c4220, 0); renderer.clear(); renderer.autoClear = false;
  const info = [];
  names.forEach((name, i) => {
    const t = T[name]; const o = t.obj.clone(true); o.position.set(-t.cx, -t.minY, -t.cz);
    o.traverse(m => {
      if (!m.isMesh) return;
      m.material = [].concat(m.material).map(x => {
        const mm = new THREE.MeshLambertMaterial({ color: x.color, map: x.map, alphaTest: x.alphaTest ? 0.5 : 0, side: THREE.DoubleSide });
        mm.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a = 1.0;\n#include <opaque_fragment>'); };
        return mm;
      });
      if (m.material.length === 1) m.material = m.material[0];
    });
    sc.add(o);
    const w = Math.max(t.sx, t.sz) * 1.04, h = t.sy * 1.03, hh = Math.max(h, w * CH / CW), ww = hh * CW / CH;
    const cam = new THREE.OrthographicCamera(-ww / 2, ww / 2, hh, 0, -50, 50); cam.position.set(0, -0.01 * h, 10); cam.lookAt(0, -0.01 * h, 0);
    rt.viewport.set(i * CW, 0, CW, CH); rt.scissor.set(i * CW, 0, CW, CH); rt.scissorTest = true;
    renderer.setRenderTarget(rt); renderer.render(sc, cam); sc.remove(o);
    info.push({ w: ww, h: hh, sy: t.sy });     // размер ячейки в единицах модели
  });
  rt.scissorTest = false; rt.viewport.set(0, 0, CW * n, CH);
  renderer.setRenderTarget(prevT); renderer.setClearColor(prevC, prevA); renderer.autoClear = prevAuto;
  return { tex: rt.texture, info, n };
}
function impostorMesh(scene, atlas, list, sectors = 8) {
  const groups = Array.from({ length: sectors }, () => []);
  for (const p of list) groups[Math.floor(((Math.atan2(p.z, p.x) / (Math.PI * 2)) + 1) % 1 * sectors) % sectors].push(p);
  const mat = new THREE.MeshLambertMaterial({ map: atlas.tex, alphaTest: 0.42 });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTiles = { value: atlas.n };
    sh.vertexShader = 'attribute vec3 aImp;\nuniform float uTiles;\nvarying float vImpY;\n' + sh.vertexShader
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMapUv = vec2((aImp.x + (aImp.y < 0. ? 1. - uv.x : uv.x)) / uTiles, uv.y); vImpY = uv.y;')
      .replace('#include <beginnormal_vertex>', `vec3 ip = (instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
  vec3 tc = cameraPosition - ip; tc.y = 0.; tc = normalize(tc);
  vec3 objectNormal = normalize(vec3(tc.x * .8, 1., tc.z * .8));`)
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(tc.z, 0., -tc.x) * position.x * abs(aImp.y) + vec3(0., position.y * aImp.z, 0.);');
    sh.fragmentShader = 'varying float vImpY;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb *= mix(.62, 1.05, smoothstep(.0, .55, vImpY));');
  };
  mat.customProgramCacheKey = () => 'impostor';
  const quad = new THREE.PlaneGeometry(1, 1); quad.translate(0, 0.5, 0);
  const out = [];
  for (const g of groups) {
    if (!g.length) continue;
    const geo = quad.clone(), a = new Float32Array(g.length * 3);
    const im = new THREE.InstancedMesh(geo, mat, g.length), M = new THREE.Matrix4();
    const box = new THREE.Box3();
    g.forEach((p, i) => {
      M.makeTranslation(p.x, p.y, p.z); im.setMatrixAt(i, M);
      const c = atlas.info[p.k], s = p.h / c.sy; a.set([p.k, c.w * s * (p.flip ? -1 : 1), c.h * s], i * 3);
      box.expandByPoint(new THREE.Vector3(p.x, p.y, p.z)); box.expandByPoint(new THREE.Vector3(p.x, p.y + c.h * s, p.z));
    });
    geo.setAttribute('aImp', new THREE.InstancedBufferAttribute(a, 3));
    im.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); im.boundingSphere.radius += 8;
    scene.add(im); out.push(im);
  }
  return out;
}

/* ---------- лес вокруг поляны ---------- */
const TREES = [['CommonTree_3', 6.5, 9.5], ['CommonTree_4', 7, 10], ['CommonTree_5', 6, 9], ['Pine_2', 8.5, 13], ['Pine_5', 7.5, 12]];
export function buildForest({ scene, renderer, T, isFree, wind, touch }) {
  const R = rng(2024), cell = new Map(), key = (x, z) => `${Math.round(x / 3)},${Math.round(z / 3)}`;
  const spaced = (x, z, d) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = cell.get(`${Math.round(x / 3) + i},${Math.round(z / 3) + j}`); if (l && l.some(p => Math.hypot(p.x - x, p.z - z) < d)) return false; } return true; };
  const mark = (p) => { const k = key(p.x, p.z); if (!cell.has(k)) cell.set(k, []); cell.get(k).push(p); };
  // 1) настоящая опушка: r 31.5…41; первый ряд отбрасывает тень на поляну
  const near = TREES.map(() => []), nearOut = TREES.map(() => []);
  let placed = 0, tries = 0; const want = touch ? 60 : 100;
  while (placed < want && tries++ < 9000) {
    const a = R() * Math.PI * 2, r = 31.6 + Math.pow(R(), 1.2) * 9.5, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!isFree(x, z, 2.5)) continue;
    if (!spaced(x, z, r < 36 ? 3.6 : 3.2)) continue;
    const pine = R() < 0.35 + (r - 31) / 35, k = pine ? 3 + (R() < 0.5 ? 0 : 1) : (R() * 3 | 0);
    const [name, h0, h1] = TREES[k], t = T[name]; if (!t) continue;
    const young = R() < 0.22 ? lerp(0.4, 0.65, R()) : 1;                                 // подрост: разная высота опушки
    const p = { x, z, y: heightAt(x, z) - 0.15, s: lerp(h0, h1, R()) * young / t.sy, rot: R() * 6.283 };
    (r < 36.5 ? near : nearOut)[k].push(p); mark(p); placed++;
  }
  const meshes = [];
  TREES.forEach(([name], k) => {
    if (!T[name]) return;
    if (near[k].length) meshes.push(...instanceModel(scene, T[name], near[k], { wind, castShadow: !touch, sectors: 6 }));
    if (nearOut[k].length && !touch) meshes.push(...instanceModel(scene, T[name], nearOut[k], { wind, castShadow: false, sectors: 6 }));
  });
  // подлесок на опушке: папоротники и кусты
  const under = { Fern_1: [], Bush_Common_Flowers: [], BushBerries_2: [], Plant_1: [], Grass_Wispy_Tall: [] };
  const kinds = [['Fern_1', 0.45, 0.7, 1.3], ['Bush_Common_Flowers', 0.2, 1, 1.7], ['BushBerries_2', 0.12, 0.8, 1.3], ['Plant_1', 0.13, 0.5, 0.9], ['Grass_Wispy_Tall', 0.1, 0.6, 1]];
  for (let i = 0; i < (touch ? 150 : 320); i++) {
    const a = R() * Math.PI * 2, r = 29.8 + Math.pow(R(), 1.4) * 13, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!isFree(x, z, 1)) continue;
    let q = R(), k = kinds[0]; for (const kk of kinds) { if (q < kk[1]) { k = kk; break; } q -= kk[1]; }
    const t = T[k[0]]; if (!t) continue;
    under[k[0]].push({ x, z, y: heightAt(x, z) - 0.05, s: lerp(k[2], k[3], R()) / t.sy, rot: R() * 6.283 });
  }
  for (const [name, list] of Object.entries(under)) if (list.length && T[name]) meshes.push(...instanceModel(scene, T[name], list, { wind, windK: /Fern|Grass|Plant/.test(name) ? 0.05 : 0.02, windAll: true, sectors: 4 }));
  // 2) дальний лес — импостеры: r 38…330, пятнами, до границы леса в горах
  const names = TREES.map(t => t[0]).filter(n => T[n]);
  const atlas = bakeImpostors(renderer, T, names);
  const far = []; tries = 0; const wantFar = touch ? 2200 : 4200;
  if (touch) TREES.forEach(([name, h0, h1], k) => { const t = T[name]; if (t) for (const p of nearOut[k]) far.push({ x: p.x, z: p.z, y: p.y, k, h: p.s * t.sy, flip: p.rot > 3.14 }); });   // телефон: второй ряд опушки — спрайтами
  while (far.length < wantFar && tries++ < 60000) {
    const a = R() * Math.PI * 2, r = 38.5 + Math.pow(R(), 1.15) * 295, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!isFree(x, z, 3) || (r < 44 && !spaced(x, z, 2.6))) continue;
    const dens = smooth(0.36, 0.56, fbm(x * 0.016 + 5.5, z * 0.016 - 1.2, 3)) * (r < 60 ? 1.3 : 1) + (r < 54 ? 0.6 : 0);
    if (R() > dens) continue;
    const h = heightAt(x, z); if (h > 60 + vnoise(x * 0.05, z * 0.05) * 30 || slopeAt(x, z) > 1.1) continue;
    const k = Math.min(names.length - 1, R() < 0.45 + smooth(60, 200, r) * 0.4 ? 3 + (R() < 0.5 ? 0 : 1) : R() * 3 | 0);
    far.push({ x, z, y: h - 0.3, k, h: lerp(TREES[k][1], TREES[k][2], R()) * (1 + smooth(120, 300, r) * 0.25), flip: R() < 0.5 });
  }
  meshes.push(...impostorMesh(scene, atlas, far));
  return { meshes, nearCount: placed, farCount: far.length };
}

/* ---------- облака: мягкие спрайты высоко над горизонтом ---------- */
let clouds = null;
function cloudTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'); const R = rng(77);
  for (let i = 0; i < 26; i++) {
    const x = 40 + R() * 176, y = 70 - Math.sin((x - 40) / 176 * Math.PI) * 28 * R(), r = 14 + R() * 26 * Math.sin((x - 40) / 176 * Math.PI + 0.3);
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function buildClouds(scene) {
  const tex = cloudTexture(), R = rng(31), list = [];
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, color: 0xffffff, opacity: 0.9 });
  const grp = new THREE.Group(); grp.renderOrder = -0.5;
  for (let i = 0; i < 16; i++) {
    const a = R() * Math.PI * 2, d = 520 + R() * 260, y = 120 + R() * 150, w = 160 + R() * 180;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.45), mat);
    m.position.set(Math.cos(a) * d, y, Math.sin(a) * d); m.lookAt(0, y * 0.6, 0); m.renderOrder = -0.5;
    grp.add(m); list.push({ m, a, d, y, sp: (0.4 + R() * 0.6) * 0.0016 });
  }
  scene.add(grp); clouds = { grp, mat, list };
  return grp;
}

/* ---------- мельница: крылья вращаются ---------- */
const spinners = [];
export function spinMill(g, speed = 0.35, axis = 'z') {
  let blades = null; g.traverse(o => { if (!blades && /Blades/i.test(o.name)) blades = o; });
  if (!blades) return;
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(blades), cw = box.getCenter(new THREE.Vector3());
  const parent = blades.parent, pivot = new THREE.Object3D();
  pivot.position.copy(parent.worldToLocal(cw.clone())); parent.add(pivot);
  pivot.attach(blades);
  spinners.push({ pivot, axis, speed });
}

/* ---------- кадр ---------- */
const tmpC = new THREE.Color();
export function updateWorld(dt, env) {
  for (const s of spinners) s.pivot.rotation[s.axis] += dt * s.speed;
  if (clouds && env) {
    for (const c of clouds.list) { c.a += dt * c.sp; c.m.position.set(Math.cos(c.a) * c.d, c.y, Math.sin(c.a) * c.d); c.m.lookAt(0, c.y * 0.6, 0); }
    if (env.camera) clouds.grp.position.set(env.camera.position.x, 0, env.camera.position.z);
    // днём белые, на закате розово-золотые, ночью тёмно-синие; в дождь серые
    tmpC.copy(env.hor).lerp(new THREE.Color(1, 1, 1), 0.55 * env.dayF).lerp(env.sun, 0.25 * (1 - Math.abs(env.dayF - 0.5) * 2));
    if (env.rain) tmpC.lerp(new THREE.Color(0.55, 0.58, 0.6).multiplyScalar(0.4 + 0.6 * env.dayF), 0.7);
    clouds.mat.color.copy(tmpC); clouds.mat.opacity = (0.35 + 0.55 * env.dayF) * (env.rain ? 1 : 0.95);
  }
}
