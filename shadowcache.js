import * as THREE from 'three';

/* =================================================================
   Кэш тени неподвижного мира.

   Замер (2560×1440, Iris Xe): обновление карты теней ≈ 2,3 мс, из них
   подвижные (герой, животные, предметы в руках) — 0,3 мс. Остальное —
   дома, деревья, заборы, которые каждый раз рисуются в карту одинаково.

   Как работает (WebGL2):
   • «запекание» — раз в несколько секунд или когда свет сдвинулся
     (invalidate()): карта теней рисуется без подвижных предметов и
     копируется (blitFramebuffer: цвет с упакованной глубиной + буфер
     глубины) в отдельную цель;
   • каждый кадр — вместо очистки карты в неё копируется запечённая
     статика, и поверх рисуются только подвижные (через подставной корень,
     в котором лежат лишь они). Буфер глубины скопирован тоже, поэтому
     подвижный предмет за домом не «пробивает» его тень;
   • [perf] копируется не вся карта, а только прямоугольники, где подвижные
     были в прошлый раз и где они сейчас (см. moverRects ниже).

   Свет между запеканиями должен стоять на месте — за этим следит sunlight.js
   (центр и направление солнца обновляются ступеньками, тогда же invalidate());
   если свет всё же сдвинули в обход — кэш заметит сам (lightMoved).

   initShadowCache(renderer, scene, light, { dynamic: () => [Object3D...] })
     → { invalidate(), setEnabled(bool), partial, stats }
   ================================================================= */

export function initShadowCache(renderer, scene, light, opt = {}) {
  const gl = renderer.getContext();
  const ok = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext && typeof renderer.initRenderTarget === 'function';
  const sm = renderer.shadowMap, inner = sm.render, props = renderer.properties;
  const fake = new THREE.Object3D(); fake.name = '__dynamicShadowRoot'; fake.matrixAutoUpdate = false; fake.matrixWorldAutoUpdate = false;
  const stats = { bakes: 0, frames: 0, fallback: 0, partial: 0, full: 0, why: '' };   // why — почему копировали всю карту (первая причина; сбросить вручную)
  let cache = null, dirty = true, enabled = ok && opt.enabled !== false, partial = opt.partial !== false;

  const fbOf = rt => props.get(rt).__webglFramebuffer;
  // rects/n — копировать только эти прямоугольники (x0, y0, x1, y1 подряд, в точках карты); без них — всю карту
  function copy(src, dst, rects, n) {
    const rf = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), df = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), sc = gl.isEnabled(gl.SCISSOR_TEST);
    if (sc) gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbOf(src)); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbOf(dst));
    if (!rects) gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    else for (let i = 0; i < n * 4; i += 4) gl.blitFramebuffer(rects[i], rects[i + 1], rects[i + 2], rects[i + 3], rects[i], rects[i + 1], rects[i + 2], rects[i + 3], gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rf); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, df);
    if (sc) gl.enable(gl.SCISSOR_TEST);
  }

  /* [perf] Копия статики не всей карты, а только там, где подвижные были в прошлый раз и где они сейчас.
     Замер (2560×1440, Iris Xe): копия всей карты 2048² (цвет + глубина) — 1,3 мс видеокарты каждый кадр,
     это почти вся цена подвижных теней; герой и животные занимают на карте несколько процентов.
     Прямоугольник подвижного — его проекция на карту с запасом: для скелетных мешей — по положениям
     костей (+ толщина тела), для обычных — по сфере геометрии. Рисуем подвижные с ножницами по общему
     прямоугольнику: всё, что вылезло бы за него, просто не рисуется (а не остаётся «следом»).
     Одинаковые и сильно перекрытые прямоугольники склеиваются (addRect): у мельницы 4 меша с одной сферой,
     у героя 3 скелетных меша с общим скелетом, а «сейчас» и «в прошлый раз» почти совпадают — без склейки
     одна и та же область копировалась по 3–8 раз. Копируем часть, только если склеенное «сейчас + прошлый раз»
     меньше COPY_MAX карты; больше — одна копия всей карты дешевле десятков blit.
     Раз в FULL_EVERY обновлений и когда прямоугольников слишком много — копия всей карты (страховка). */
  const MAXR = 48, FULL_EVERY = 240, COPY_MAX = 0.4;
  const rr = { prev: new Int32Array(MAXR * 4), prevN: -1, now: new Int32Array(MAXR * 4), nowN: 0, both: new Int32Array(MAXR * 8), n: 0, frac: 0, bothN: -1 };
  const _pv = new THREE.Matrix4(), _c = new THREE.Vector3(), _bb = new THREE.Box3(), _u = [0, 0, 0, 0];
  let rw = 0, rh = 0, wpt = 1;
  // добавить прямоугольник в список buf (n штук, не больше cap) со склейкой: если охватывающий двух не больше
  // их суммы (один внутри другого, совпадают, сильно перекрыты) — вместо двух один охватывающий, и проверяем
  // его со всеми снова. Возвращает новое число прямоугольников, -1 — не поместилось
  function addRect(buf, n, cap, x0, y0, x1, y1) {
    for (let i = 0; i < n * 4;) {
      const a0 = buf[i], b0 = buf[i + 1], a1 = buf[i + 2], b1 = buf[i + 3];
      const ux0 = a0 < x0 ? a0 : x0, uy0 = b0 < y0 ? b0 : y0, ux1 = a1 > x1 ? a1 : x1, uy1 = b1 > y1 ? b1 : y1;
      if ((ux1 - ux0) * (uy1 - uy0) <= (a1 - a0) * (b1 - b0) + (x1 - x0) * (y1 - y0)) {
        n--; const j = n * 4; buf[i] = buf[j]; buf[i + 1] = buf[j + 1]; buf[i + 2] = buf[j + 2]; buf[i + 3] = buf[j + 3];
        x0 = ux0; y0 = uy0; x1 = ux1; y1 = uy1; i = 0; continue;
      }
      i += 4;
    }
    if (n >= cap) return -1;
    const j = n * 4; buf[j] = x0; buf[j + 1] = y0; buf[j + 2] = x1; buf[j + 3] = y1;
    return n + 1;
  }
  function addSphere(x, y, z, r) {
    if (rr.nowN < 0) return;
    _c.set(x, y, z).applyMatrix4(_pv);
    const cx = (_c.x * 0.5 + 0.5) * rw, cy = (_c.y * 0.5 + 0.5) * rh, k = r / wpt + 3;
    if (!(cx === cx && cy === cy && k === k)) { rr.nowN = -1; stats.why = stats.why || 'nan ' + (cur && (cur.name || cur.type)) + (cur && cur.parent ? '<' + (cur.parent.name || cur.parent.type) : ''); return; }   // NaN — считать нечего, копируем всю карту
    const x0 = Math.max(0, Math.floor(cx - k)), y0 = Math.max(0, Math.floor(cy - k)), x1 = Math.min(rw, Math.ceil(cx + k)), y1 = Math.min(rh, Math.ceil(cy + k));
    if (x1 <= x0 || y1 <= y0) return;   // целиком за краем карты
    rr.nowN = addRect(rr.now, rr.nowN, MAXR, x0, y0, x1, y1);
    if (rr.nowN < 0) { stats.why = stats.why || 'много'; return; }
    if (x0 < _u[0]) _u[0] = x0; if (y0 < _u[1]) _u[1] = y0; if (x1 > _u[2]) _u[2] = x1; if (y1 > _u[3]) _u[3] = y1;
  }
  let cur = null;
  function addObject(o) {
    if (!o.visible || rr.nowN < 0) return;
    cur = o;
    if (o.castShadow && o.geometry && (o.isMesh || o.isLine || o.isPoints)) {
      const g = o.geometry, pos = g.attributes.position;
      if (!pos) { /* нечего рисовать */ }
      else if (o.isSkinnedMesh && o.skeleton) {
        // по костям: скелет двигает вершины далеко от исходной сферы (лёг, сел, встал на дыбы)
        if (!g.boundingSphere) g.computeBoundingSphere();
        const sc = o.matrixWorld.getMaxScaleOnAxis(), pad = g.boundingSphere.radius * sc * 0.4 + 0.25, b = o.skeleton.bones;
        _bb.makeEmpty();
        for (let i = 0; i < b.length; i++) { const e = b[i].matrixWorld.elements; _bb.expandByPoint(_c.set(e[12], e[13], e[14])); }
        if (_bb.isEmpty()) { rr.nowN = -1; stats.why = stats.why || 'кости'; return; }
        const cx = (_bb.min.x + _bb.max.x) / 2, cy = (_bb.min.y + _bb.max.y) / 2, cz = (_bb.min.z + _bb.max.z) / 2;
        addSphere(cx, cy, cz, _bb.min.distanceTo(_bb.max) / 2 + pad);
      } else if (o.isInstancedMesh) {
        if (o.count > 256) { rr.nowN = -1; stats.why = stats.why || 'копий ' + o.name; return; }
        if (!g.boundingSphere) g.computeBoundingSphere();
        const a = o.instanceMatrix.array, gr = g.boundingSphere.radius, gc = g.boundingSphere.center;
        for (let i = 0; i < o.count; i++) {
          const j = i * 16, s = Math.sqrt(Math.max(a[j] * a[j] + a[j + 1] * a[j + 1] + a[j + 2] * a[j + 2], a[j + 4] * a[j + 4] + a[j + 5] * a[j + 5] + a[j + 6] * a[j + 6], a[j + 8] * a[j + 8] + a[j + 9] * a[j + 9] + a[j + 10] * a[j + 10]));
          if (s < 1e-6) continue;   // спрятанная частица
          const x = a[j] * gc.x + a[j + 4] * gc.y + a[j + 8] * gc.z + a[j + 12], y = a[j + 1] * gc.x + a[j + 5] * gc.y + a[j + 9] * gc.z + a[j + 13], z = a[j + 2] * gc.x + a[j + 6] * gc.y + a[j + 10] * gc.z + a[j + 14];
          _c.set(x, y, z).applyMatrix4(o.matrixWorld);
          addSphere(_c.x, _c.y, _c.z, gr * s * o.matrixWorld.getMaxScaleOnAxis() + 0.1);
          if (rr.nowN < 0) return;
        }
      } else {
        // геометрию меняют на ходу (леска, частицы) — сфера пересчитывается по версии вершин
        if (!g.boundingSphere || g.userData.__bsv !== pos.version) {
          if (pos.count > 20000) { rr.nowN = -1; stats.why = stats.why || 'вершин ' + o.name; return; }
          g.computeBoundingSphere(); g.userData.__bsv = pos.version;
        }
        const bs = g.boundingSphere; _c.copy(bs.center).applyMatrix4(o.matrixWorld);
        addSphere(_c.x, _c.y, _c.z, bs.radius * o.matrixWorld.getMaxScaleOnAxis() + 0.1);
      }
    }
    const ch = o.children; for (let i = 0; i < ch.length; i++) addObject(ch[i]);
  }
  // прямоугольники подвижных на карте теней сейчас; false — считать не получилось, копируем всю карту
  function moverRects(roots) {
    const sh = light.shadow, map = sh.map, cam = sh.camera;
    rw = map.width; rh = map.height; wpt = (cam.right - cam.left) / cam.zoom / rw;
    _pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    rr.nowN = 0; _u[0] = rw; _u[1] = rh; _u[2] = 0; _u[3] = 0;
    for (let i = 0; i < roots.length && rr.nowN >= 0; i++) addObject(roots[i]);
    return rr.nowN >= 0;
  }
  // что копировать: «прошлый раз» + «сейчас», склеенные; -1 — выгоднее (или надёжнее) скопировать всю карту
  function copyRects() {
    rr.both.set(rr.prev.subarray(0, rr.prevN * 4), 0);
    let n = rr.prevN;
    for (let i = 0; i < rr.nowN * 4 && n >= 0; i += 4) n = addRect(rr.both, n, MAXR * 2, rr.now[i], rr.now[i + 1], rr.now[i + 2], rr.now[i + 3]);
    if (n < 0) { stats.why = stats.why || 'много'; return -1; }
    let a = 0; for (let i = 0; i < n * 4; i += 4) a += (rr.both[i + 2] - rr.both[i]) * (rr.both[i + 3] - rr.both[i + 1]);
    rr.frac = a / (rw * rh);
    if (rr.frac >= COPY_MAX) { stats.why = stats.why || 'площадь'; return -1; }
    return n;
  }
  function ensureCache(map) {
    if (cache && cache.width === map.width && cache.height === map.height) return;
    if (cache) cache.dispose();
    cache = new THREE.WebGLRenderTarget(map.width, map.height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    renderer.initRenderTarget(cache);
  }
  // подвижные поверх карты: очистку подменяем копией статики (или ничем — сразу после запекания).
  // Матрицы камеры тени — с прошлого обновления: свет между запеканиями стоит (сдвинулся — было бы запекание)
  function dynamicPass(self, lights, cam, roots, from) {
    fake.children = roots;
    const clear = renderer.clear, map = light.shadow.map;
    const part = partial && moverRects(roots);   // [perf] где подвижные сейчас
    let n = -1;   // -1 — копировать всю карту
    if (from && part && rr.prevN >= 0 && ++rr.n % FULL_EVERY !== 0) n = copyRects();
    rr.bothN = n;
    if (from) { if (n < 0) stats.full++; else stats.partial++; }
    renderer.clear = from ? function () { if (n < 0) copy(from, map); else if (n > 0) copy(from, map, rr.both, n); } : function () {};
    // ножницы — общий прямоугольник подвижных: вылезшее за него не рисуется, значит и стирать его потом не нужно
    if (part) { if (rr.nowN) map.scissor.set(_u[0], _u[1], _u[2] - _u[0], _u[3] - _u[1]); else map.scissor.set(0, 0, 0, 0); map.scissorTest = true; }
    self.needsUpdate = true;
    try { inner.call(self, lights, fake, cam); } finally { renderer.clear = clear; fake.children = []; map.scissorTest = false; }
    if (part) { rr.prev.set(rr.now.subarray(0, rr.nowN * 4)); rr.prevN = rr.nowN; } else rr.prevN = -1;
  }

  // Что ещё двигается, кроме названных корней (крылья мельницы, ворот колодца, дверь…): при запекании
  // запоминаем матрицы всех отбрасывающих тень мешей; сдвинулся — навсегда считается подвижным
  const movers = new Set(); let casters = [], snap = new Float32Array(0);
  const IDX = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14];
  function collect(rootSet) {
    casters = [];
    (function walk(o) {
      if (!o.visible || rootSet.has(o) || movers.has(o)) return;
      if (o.isMesh && o.castShadow && !o.isSkinnedMesh) casters.push(o);
      for (const c of o.children) walk(c);
    })(scene);
    if (snap.length < casters.length * 12) snap = new Float32Array(casters.length * 12 + 240);
    for (let i = 0; i < casters.length; i++) { const e = casters[i].matrixWorld.elements; for (let j = 0; j < 12; j++) snap[i * 12 + j] = e[IDX[j]]; }
  }
  function findMovers() {
    let moved = false;
    for (let i = 0; i < casters.length; i++) {
      const o = casters[i]; if (movers.has(o)) continue;
      const e = o.matrixWorld.elements;
      for (let j = 0; j < 12; j++) if (Math.abs(snap[i * 12 + j] - e[IDX[j]]) > 1e-4) { movers.add(o); moved = true; break; }
    }
    return moved;
  }
  const shown = o => { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (p === scene) return true; } return false; };
  // свет сдвинули в обход invalidate() (например, дом изнутри ставит своё солнце) — запечённое уже не то
  const lk = new Float64Array(10);
  function lightMoved() {
    const a = light.matrixWorld.elements, b = light.target.matrixWorld.elements, c = light.shadow.camera;
    const v0 = a[12], v1 = a[13], v2 = a[14], v3 = b[12], v4 = b[13], v5 = b[14], v6 = c.left, v7 = c.right, v8 = c.top, v9 = c.far;
    const moved = lk[0] !== v0 || lk[1] !== v1 || lk[2] !== v2 || lk[3] !== v3 || lk[4] !== v4 || lk[5] !== v5 || lk[6] !== v6 || lk[7] !== v7 || lk[8] !== v8 || lk[9] !== v9;
    if (moved) { lk[0] = v0; lk[1] = v1; lk[2] = v2; lk[3] = v3; lk[4] = v4; lk[5] = v5; lk[6] = v6; lk[7] = v7; lk[8] = v8; lk[9] = v9; }
    return moved;
  }

  sm.render = function (lights, sc, cam) {
    if (!enabled || sc !== scene || !this.enabled || lights.length !== 1 || lights[0] !== light || this.type === THREE.VSMShadowMap) { stats.fallback++; return inner.call(this, lights, sc, cam); }
    const named = (opt.dynamic ? opt.dynamic() : []).filter(o => o && o.parent);
    for (const o of movers) if (!o.parent) movers.delete(o);
    if (findMovers()) dirty = true;
    const roots = named.filter(shown); for (const o of movers) if (shown(o)) roots.push(o);
    const sh = light.shadow;
    if (lightMoved()) dirty = true;
    if (dirty || !sh.map || !cache || cache.width !== sh.map.width || cache.height !== sh.map.height) {
      // 1) статика без подвижных. Обязательно рисуем по-настоящему: если пропустить (карта «не требует
      //    обновления»), в кэш попала бы старая карта — со старым положением света и тенями героя
      const hide = roots.filter(o => o.visible); hide.forEach(o => { o.visible = false; });
      this.needsUpdate = true;
      try { inner.call(this, lights, sc, cam); } finally { hide.forEach(o => { o.visible = true; }); }
      if (!sh.map) return;
      ensureCache(sh.map); copy(sh.map, cache);
      collect(new Set(named));
      dirty = false; stats.bakes++;
      // 2) подвижные поверх, без очистки
      dynamicPass(this, lights, cam, roots, null);
    } else dynamicPass(this, lights, cam, roots, cache);
    stats.frames++;
  };

  return {
    invalidate() { dirty = true; },
    setEnabled(v) { enabled = ok && !!v; dirty = true; },
    get enabled() { return enabled; },
    // [perf] частичная копия статики (false — всегда всю карту; для замеров и на случай сбоев)
    get partial() { return partial; }, set partial(v) { partial = !!v; rr.prevN = -1; },
    get cacheTarget() { return cache; },   // для проверок
    get rects() { return { prev: Array.from(rr.prev.subarray(0, Math.max(0, rr.prevN) * 4)), now: Array.from(rr.now.subarray(0, Math.max(0, rr.nowN) * 4)), union: _u.slice(), copied: Array.from(rr.both.subarray(0, Math.max(0, rr.bothN) * 4)), frac: rr.frac }; },
    stats, movers,
  };
}
