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
     подвижный предмет за домом не «пробивает» его тень.

   Свет между запеканиями должен стоять на месте — за этим следит game.js
   (центр и направление солнца обновляются ступеньками, тогда же invalidate()).

   initShadowCache(renderer, scene, light, { dynamic: () => [Object3D...] })
     → { invalidate(), setEnabled(bool), stats }
   ================================================================= */

export function initShadowCache(renderer, scene, light, opt = {}) {
  const gl = renderer.getContext();
  const ok = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext && typeof renderer.initRenderTarget === 'function';
  const sm = renderer.shadowMap, inner = sm.render, props = renderer.properties;
  const fake = new THREE.Object3D(); fake.name = '__dynamicShadowRoot'; fake.matrixAutoUpdate = false; fake.matrixWorldAutoUpdate = false;
  const stats = { bakes: 0, frames: 0, fallback: 0 };
  let cache = null, dirty = true, enabled = ok && opt.enabled !== false;

  const fbOf = rt => props.get(rt).__webglFramebuffer;
  function copy(src, dst) {
    const rf = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), df = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), sc = gl.isEnabled(gl.SCISSOR_TEST);
    if (sc) gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbOf(src)); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbOf(dst));
    gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rf); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, df);
    if (sc) gl.enable(gl.SCISSOR_TEST);
  }
  function ensureCache(map) {
    if (cache && cache.width === map.width && cache.height === map.height) return;
    if (cache) cache.dispose();
    cache = new THREE.WebGLRenderTarget(map.width, map.height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    renderer.initRenderTarget(cache);
  }
  // подвижные поверх карты: очистку подменяем копией статики (или ничем — сразу после запекания)
  function dynamicPass(self, lights, cam, roots, from) {
    fake.children = roots;
    const clear = renderer.clear;
    renderer.clear = from ? function () { copy(from, light.shadow.map); } : function () {};
    self.needsUpdate = true;
    try { inner.call(self, lights, fake, cam); } finally { renderer.clear = clear; fake.children = []; }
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
    stats, movers,
  };
}
