import * as THREE from 'three';
import { budgetPR } from './quality.js';
import { autoLevel } from './perf.js';   // [perf] уровень «авто» по устройству
import { FullScreenQuad } from './lib/addons/postprocessing/Pass.js';

/* =================================================================
   Пост-обработка: сцена рисуется в HDR-буфер (MSAA), дальше —
   мягкое свечение ярких мест (костёр, фонари, окна, светлячки, солнце),
   тон-маппинг ACES, цветокоррекция по времени суток, виньетка, зерно.
   Свой короткий конвейер вместо EffectComposer: тот держит второй
   MSAA-буфер во весь экран, который здесь не нужен.
   Качество: high / medium / low (пауза → «Графика»), хранится в localStorage.
   ================================================================= */

const KEY = 'tihiy-hutor-gfx';
export const QUALITY = ['high', 'medium', 'low'];
export const QUALITY_NAME = { high: 'высокая', medium: 'средняя', low: 'низкая' };

const VS = `precision highp float;
attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

// яркое → полуразмер: мягкий порог, усреднение Кариса против мерцания мелких искр
const PREFILTER = `precision highp float; varying vec2 vUv;
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uTh, uKnee, uExp;
vec3 pick(vec2 o){ vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb * uExp;
  float br = max(c.r, max(c.g, c.b)); float rq = clamp(br - uTh + uKnee, 0., 2. * uKnee); rq = rq * rq / (4. * uKnee + 1e-4);
  c *= max(rq, br - uTh) / max(br, 1e-4); return c / (1. + max(c.r, max(c.g, c.b))); }
void main(){ vec3 a = pick(vec2(-1., -1.)), b = pick(vec2(1., -1.)), c = pick(vec2(-1., 1.)), d = pick(vec2(1., 1.));
  vec3 s = (a + b + c + d) * .25; gl_FragColor = vec4(s / max(1. - max(s.r, max(s.g, s.b)), .05), 1.); }`;

// уменьшение (dual filter)
const DOWN = `precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel;
void main(){ vec3 s = texture2D(tSrc, vUv).rgb * 4.;
  s += texture2D(tSrc, vUv + vec2(-1., -1.) * uTexel).rgb + texture2D(tSrc, vUv + vec2(1., -1.) * uTexel).rgb;
  s += texture2D(tSrc, vUv + vec2(-1., 1.) * uTexel).rgb + texture2D(tSrc, vUv + vec2(1., 1.) * uTexel).rgb;
  gl_FragColor = vec4(s / 8., 1.); }`;

// увеличение (шатёр), складывается с уровнем выше
const UP = `precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uScatter;
void main(){ vec2 t = uTexel;
  vec3 s = texture2D(tSrc, vUv + vec2(-2., 0.) * t).rgb + texture2D(tSrc, vUv + vec2(2., 0.) * t).rgb
         + texture2D(tSrc, vUv + vec2(0., -2.) * t).rgb + texture2D(tSrc, vUv + vec2(0., 2.) * t).rgb;
  s += (texture2D(tSrc, vUv + vec2(-1., -1.) * t).rgb + texture2D(tSrc, vUv + vec2(1., -1.) * t).rgb
      + texture2D(tSrc, vUv + vec2(-1., 1.) * t).rgb + texture2D(tSrc, vUv + vec2(1., 1.) * t).rgb) * 2.;
  gl_FragColor = vec4(s / 12. * uScatter, 1.); }`;

// финал: свечение + ACES + sRGB + цвет + виньетка + зерно
const FINAL = `precision highp float; varying vec2 vUv;
uniform sampler2D tDiffuse, tBloom; uniform float uBloom, uSat, uContrast, uVig, uGrain, uTime; uniform vec3 uLift, uGain, uVigCol, uGreen; uniform vec2 uRes;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
vec3 rgb2hsv(vec3 c){ vec4 K = vec4(0., -1. / 3., 2. / 3., -1.); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); return vec3(abs(q.z + (q.w - q.y) / (6. * d + 1e-10)), d / (q.x + 1e-10), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(1., 2. / 3., 1. / 3.)) * 6. - 3.); return c.z * mix(vec3(1.), clamp(p - 1., 0., 1.), c.y); }
// сглаживание краёв (FXAA, классический вариант Лоттса) по яркости HDR после простого тон-маппинга
float lum(vec3 c){ float l = dot(c, vec3(.299, .587, .114)) * toneMappingExposure; return l / (1. + l); }
vec3 fxaa(vec2 uv){
  vec2 r = 1. / uRes;
  vec3 nw = texture2D(tDiffuse, uv + vec2(-1., -1.) * r).rgb, ne = texture2D(tDiffuse, uv + vec2(1., -1.) * r).rgb;
  vec3 sw = texture2D(tDiffuse, uv + vec2(-1., 1.) * r).rgb, se = texture2D(tDiffuse, uv + vec2(1., 1.) * r).rgb, m = texture2D(tDiffuse, uv).rgb;
  float lNW = lum(nw), lNE = lum(ne), lSW = lum(sw), lSE = lum(se), lM = lum(m);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(.04, lMax * .12)) return m;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * .03125, 1. / 128.);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8., 8.) * r;
  vec3 a = .5 * (texture2D(tDiffuse, uv + dir * (1. / 3. - .5)).rgb + texture2D(tDiffuse, uv + dir * (2. / 3. - .5)).rgb);
  vec3 b = a * .5 + .25 * (texture2D(tDiffuse, uv - dir * .5).rgb + texture2D(tDiffuse, uv + dir * .5).rgb);
  float lB = lum(b);
  return (lB < lMin || lB > lMax) ? a : b;
}
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
#ifdef FXAA
  vec3 hdr = fxaa(vUv);
#else
  vec3 hdr = texture2D(tDiffuse, vUv).rgb;
#endif
#ifdef BLOOM
  hdr += texture2D(tBloom, vUv).rgb * uBloom;
#endif
  vec3 c = clamp(ACESFilmicToneMapping(hdr), 0., 1.);
  c = sRGBTransferOETF(vec4(c, 1.)).rgb;
  // общая палитра: кислотный лайм травы и листвы — к мягкому травяному зелёному (x — приглушить, y — сдвиг тона, z — темнее)
  vec3 hsv = rgb2hsv(c);
  float gw = smoothstep(.11, .19, hsv.x) * (1. - smoothstep(.36, .46, hsv.x));
  hsv.x += gw * uGreen.y * (1. - smoothstep(.24, .33, hsv.x));
  hsv.y *= 1. - gw * uGreen.x; hsv.z *= 1. - gw * uGreen.z;
  hsv.y = min(hsv.y, .7 + max(hsv.y - .7, 0.) * .45);          // кислотные цвета (фиолетовые цветы, бирюза) — мягче
  c = hsv2rgb(hsv);
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = mix(vec3(l), c, uSat);
  c = mix(c, c * c * (3. - 2. * c), uContrast);
  c += uLift * pow(1. - l, 2.);                               // тени чуть в сине-сиреневый
  c *= mix(vec3(1.), uGain, smoothstep(.3, 1., l));          // светлое — теплее
  vec2 d = (vUv - .5) * vec2(uRes.x / uRes.y, 1.);
  float v = smoothstep(.35, 1.05, length(d) * 1.12);
  c = mix(c, c * uVigCol, v * uVig);
  float n = hash(vUv * uRes + fract(uTime * 7.31) * 113.) - .5;
  c += n * (uGrain * (1. - l * .5) + 1.2 / 255.);
  gl_FragColor = vec4(c, 1.);
}`;

// MSAA в HDR-буфере на Iris Xe дорог (×4 ≈ +3.4 мс), поэтому края сглаживает FXAA, а на «высокой» ему помогает MSAA ×2
const MSAA_MAX_PX = 2.3e6;
const LEVELS = { high: { bloom: 5, samples: 2, grain: 0.02, pr: 2 }, medium: { bloom: 4, samples: 0, grain: 0, pr: 1.5 }, low: { bloom: 0, samples: 0, grain: 0, pr: 1 } };

export function initPost({ renderer, scene, camera, isTouch }) {
  let quality = null;
  try { quality = localStorage.getItem(KEY); } catch (e) {}
  let auto = !QUALITY.includes(quality);   // [perf] не выбирали сами — «авто» по устройству
  if (auto) quality = autoLevel();
  const listeners = [];
  const hdrOk = renderer.capabilities.isWebGL2 && (renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float'));

  const mk = (fs, u, extra = {}) => new THREE.RawShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, ...extra });
  const pre = mk(PREFILTER, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uTh: { value: 1.0 }, uKnee: { value: 0.5 }, uExp: { value: 1 } });
  const down = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const up = mk(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uScatter: { value: 0.75 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, transparent: true });
  const FU = {
    tDiffuse: { value: null }, tBloom: { value: null }, toneMappingExposure: { value: 1 }, uBloom: { value: 0.25 },
    uSat: { value: 1 }, uContrast: { value: 0.08 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
    uVig: { value: 0.25 }, uGreen: { value: new THREE.Vector3(0.15, 0.022, 0.03) }, uVigCol: { value: new THREE.Vector3(0.32, 0.26, 0.3) }, uGrain: { value: 0 }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
  };
  const fin = mk(FINAL, FU);
  const quad = new FullScreenQuad(pre);

  let main = null, mips = [], w = 0, h = 0, cfg = LEVELS[quality];
  function alloc() {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // MSAA в HDR-буфере — самая дорогая часть кадра (замер: ~5 мс на 2560×1440). На плотных экранах
    // ступеньки и так мельче пикселя, края дочищает FXAA, поэтому там MSAA не включаем
    const samples = size.x * size.y > MSAA_MAX_PX ? 0 : cfg.samples;
    if (main && size.x === w && size.y === h && main.samples === samples && mips.length === cfg.bloom) return;
    w = size.x; h = size.y;
    if (main) main.dispose(); mips.forEach(m => m.dispose()); mips = [];
    main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, colorSpace: THREE.LinearSRGBColorSpace });
    let mw = w >> 1, mh = h >> 1;
    for (let i = 0; i < cfg.bloom; i++) {
      mips.push(new THREE.WebGLRenderTarget(Math.max(1, mw), Math.max(1, mh), { type: THREE.HalfFloatType, depthBuffer: false }));
      mw >>= 1; mh >>= 1;
    }
    FU.uRes.value.set(w, h);
  }
  function applyQuality() {
    cfg = LEVELS[quality];
    const cap = isTouch ? Math.min(cfg.pr, 1.5) : cfg.pr;
    renderer.setPixelRatio(Math.min(devicePixelRatio, cap, budgetPR(quality)));
    renderer.setSize(innerWidth, innerHeight, false);
    fin.defines = { FXAA: '' }; if (cfg.bloom) fin.defines.BLOOM = '';
    fin.needsUpdate = true;
    FU.uGrain.value = cfg.grain;
    listeners.forEach(f => f(quality));
  }
  applyQuality();

  const pass = (mat, target) => { quad.material = mat; renderer.setRenderTarget(target); quad.render(renderer); };
  let t = 0;
  renderer.info.autoReset = false;
  function render(dt = 0) {
    t += dt; renderer.info.reset();
    if (!hdrOk) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
    alloc();
    renderer.setRenderTarget(main); renderer.render(scene, camera);
    const exp = renderer.toneMappingExposure;
    if (mips.length) {
      pre.uniforms.tSrc.value = main.texture; pre.uniforms.uTexel.value.set(1 / w, 1 / h); pre.uniforms.uExp.value = exp; pass(pre, mips[0]);
      for (let i = 1; i < mips.length; i++) { const s = mips[i - 1]; down.uniforms.tSrc.value = s.texture; down.uniforms.uTexel.value.set(1 / s.width, 1 / s.height); pass(down, mips[i]); }
      const ac = renderer.autoClear; renderer.autoClear = false;
      for (let i = mips.length - 1; i > 0; i--) { const s = mips[i]; up.uniforms.tSrc.value = s.texture; up.uniforms.uTexel.value.set(0.5 / s.width, 0.5 / s.height); pass(up, mips[i - 1]); }
      renderer.autoClear = ac;
      FU.tBloom.value = mips[0].texture;
    }
    FU.tDiffuse.value = main.texture; FU.toneMappingExposure.value = exp; FU.uTime.value = t;
    pass(fin, null);
    info.calls = renderer.info.render.calls; info.tris = renderer.info.render.triangles;
  }
  const info = { calls: 0, tris: 0 };

  /* --- цвет по времени суток: env = { dayF, golden, night, rain, inside } --- */
  const G = {
    day:    { sat: 1.04,  con: 0.10, lift: [0.012, 0.012, 0.03],  gain: [1.035, 1.0, 0.955], vig: 0.22, bloom: 0.2, th: 1.25 },
    golden: { sat: 1.07, con: 0.10, lift: [0.03, 0.012, 0.045],  gain: [1.08, 0.99, 0.88],   vig: 0.26, bloom: 0.3, th: 1.05 },
    night:  { sat: 0.9,  con: 0.05, lift: [0.012, 0.022, 0.05],  gain: [1.06, 0.99, 0.9],    vig: 0.32, bloom: 0.42, th: 0.7 },
    rain:   { sat: 0.82, con: 0.06, lift: [0.015, 0.02, 0.032],  gain: [0.99, 1.0, 1.02],    vig: 0.24, bloom: 0.22, th: 1.0 },
    inside: { sat: 1.02, con: 0.07, lift: [0.025, 0.014, 0.02],  gain: [1.06, 1.0, 0.9],     vig: 0.3,  bloom: 0.35, th: 0.9 },
  };
  const cur = JSON.parse(JSON.stringify(G.day));
  function blend(a, b, k) {
    const o = {};
    for (const key in a) o[key] = Array.isArray(a[key]) ? a[key].map((v, i) => v + (b[key][i] - v) * k) : a[key] + (b[key] - a[key]) * k;
    return o;
  }
  function setEnv(env) {
    let g = blend(G.day, G.golden, env.golden || 0);
    g = blend(g, G.night, env.night || 0);
    if (env.rain) g = blend(g, G.rain, 0.75 * (1 - (env.night || 0) * 0.5) * Math.min(1, +env.rain));   // rain: да/нет или вес 0…1 (seasons.js)
    if (env.inside) g = G.inside;
    Object.assign(cur, g);
    FU.uSat.value = g.sat; FU.uContrast.value = g.con; FU.uLift.value.fromArray(g.lift); FU.uGain.value.fromArray(g.gain);
    FU.uVig.value = g.vig * (env.menu ? 0.8 : 1); FU.uBloom.value = g.bloom; pre.uniforms.uTh.value = g.th;
  }

  return {
    render, setEnv,
    get quality() { return quality; },
    get hdr() { return hdrOk; }, info,
    // remember = false — «авто»: выбор не запоминается, при следующем запуске уровень снова по устройству
    setQuality(q, remember = true) {
      if (!QUALITY.includes(q)) return; auto = !remember;
      try { if (remember) localStorage.setItem(KEY, q); else localStorage.removeItem(KEY); } catch (e) {}
      if (q === quality) { listeners.forEach(f => f(quality)); return; }
      quality = q; applyQuality();
    },
    get auto() { return auto; },
    onQuality(fn) { listeners.push(fn); fn(quality); },
    tune: { G, FU, pre, up, setSamples(n) { cfg = { ...cfg, samples: n }; }, setBloom(n) { cfg = { ...cfg, bloom: n }; } },   // для отладки
  };
}
