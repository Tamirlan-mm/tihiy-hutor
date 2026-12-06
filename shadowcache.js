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

  sm.render = function (lights, sc, cam) {
    if (!enabled || sc !== scene || !this.enabled || lights.length !== 1 || lights[0] !== light || this.type === THREE.VSMShadowMap) { stats.fallback++; return inner.call(this, lights, sc, cam); }
    const roots = (opt.dynamic ? opt.dynamic() : []).filter(o => o && o.visible && o.parent);
    const sh = light.shadow;
    if (dirty || !sh.map || !cache || cache.width !== sh.map.width || cache.height !== sh.map.height) {
      // 1) статика без подвижных
      const vis = roots.map(o => o.visible); roots.forEach(o => { o.visible = false; });
      try { inner.call(this, lights, sc, cam); } finally { roots.forEach((o, i) => { o.visible = vis[i]; }); }
      if (!sh.map) return;
      ensureCache(sh.map); copy(sh.map, cache);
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
    stats,
  };
}
