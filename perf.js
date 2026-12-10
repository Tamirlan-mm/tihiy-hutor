import * as THREE from 'three';

/* =================================================================
   Устройство, частота кадров и экономия работы процессора.

   1) Класс устройства — один раз при загрузке:
      phone / tablet / pc и «сила» видеокарты: weak / mid / strong.
      Смотрим на сенсорный экран, размер экрана, имя видеокарты
      (WEBGL_debug_renderer_info), число ядер и память.
      autoLevel() — уровень графики по умолчанию («авто»):
        телефон и слабое → «средняя», совсем слабое → «низкая», ПК → «высокая».
   2) Частота кадров: 30 или 60 (пауза → «Кадры»), запоминается.
      По умолчанию на телефоне и планшете — 30 (меньше греется), на ПК — 60.
      Окно без фокуса, полторы минуты без касаний/клавиш/мыши или открыто окно
      поверх игры (лавка, письмо, справка) — не чаще 30.
      ?fps=N в адресе — принудительно (для отладки, 0 — без ограничения).
      frameGate(now) — рисовать ли этот вызов requestAnimationFrame: рисуем
      каждый k-й, k = частота экрана / цель (на 120 Гц и цели 30 — каждый 4-й).
   3) unshareInstanced(scene) — у InstancedMesh с общей геометрией своя
      «обёртка» геометрии (те же буферы, свой VAO). Иначе three.js перед
      каждым рисованием такого меша заново настраивает все атрибуты
      (замер: ~880 vertexAttribPointer на кадр, ~4 мс процессора).
   ================================================================= */

const nav = typeof navigator !== 'undefined' ? navigator : {};
const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;

function gpuName() {
  try {
    const c = document.createElement('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return '';
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    const n = String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
    const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    return n;
  } catch (e) { return ''; }
}

export const DEVICE = (() => {
  const gpu = gpuName(), cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || 0;
  const sw = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 800;
  const ua = nav.userAgent || '';
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1);
  const cls = isTouch || mobileUA ? (sw >= 700 ? 'tablet' : 'phone') : 'pc';
  // видеокарта: мобильные и встроенные попроще, дискретные — сильные
  let tier = 'mid';
  if (/SwiftShader|llvmpipe|Software|Basic Render/i.test(gpu)) tier = 'weak';
  else if (/Adreno \(TM\) [1-5]\d\d|Adreno [1-5]\d\d|Mali-(T\d+|G[1-6]\d\b|G7[12]\b|4\d\d)|PowerVR|Intel\(R\) (HD|UHD) Graphics( \d+)?\b|GMA/i.test(gpu)) tier = 'weak';   // Mali-G76…G78 и новее — средние
  else if (/NVIDIA|GeForce|RTX|Radeon RX|Radeon Pro|Arc|Apple M\d/i.test(gpu)) tier = 'strong';
  if ((mem && mem <= 3) || cores <= 3) tier = 'weak';
  return { cls, tier, gpu, cores, mem, touch: isTouch, screen: sw };
})();

// телефон и планшет: без размытия под панелями интерфейса (index.html, .eco)
if (typeof document !== 'undefined' && DEVICE.cls !== 'pc') document.documentElement.classList.add('eco');

/** уровень графики по умолчанию («авто») */
export function autoLevel() {
  if (DEVICE.tier === 'weak') return DEVICE.cls === 'pc' ? 'medium' : 'low';
  if (DEVICE.cls !== 'pc') return 'medium';
  return 'high';
}

/* ---------------- частота кадров ---------------- */
const FPS_KEY = 'tihiy-hutor-fps';
export const FPS_CHOICES = [30, 60];
const urlFps = (() => { const m = typeof location !== 'undefined' && /[?&]fps=(\d+)/.exec(location.search); return m ? +m[1] : null; })();
export const defaultFps = () => (DEVICE.cls === 'pc' ? 60 : 30);
let fps = (() => { try { const v = +localStorage.getItem(FPS_KEY); if (FPS_CHOICES.includes(v)) return v; } catch (e) {} return defaultFps(); })();
const fpsSubs = new Set();
/** цель кадров в секунду (0 — без ограничения, только через ?fps=0) */
export const getFps = () => (urlFps != null ? urlFps : fps);
export function setFps(v) {
  if (!FPS_CHOICES.includes(v)) return;
  fps = v; try { localStorage.setItem(FPS_KEY, String(v)); } catch (e) {}
  gate.div = divFor(gate.hz); fpsSubs.forEach(f => { try { f(v); } catch (e) { console.warn(e); } });
}
export const onFps = fn => { fpsSubs.add(fn); return () => fpsSubs.delete(fn); };

// Рисуем каждый k-й вызов браузера, а не «раз в N мс»: на 144 Гц и цели 60 — ровные 72 к/с, на 120 — 60.
// Отсчёт по времени на таких экранах давал неровный шаг (2-3-2-3 обновления) — картинка дёргалась
const gate = { div: 1, n: 0, last: 0, est: [], hz: 60, drawn: -1e9, carry: 0 };
// окно игры не в фокусе (игрок в другой программе, а хутор виден рядом) — хватит и 30 кадров
let focused = typeof document === 'undefined' || document.hasFocus();
if (typeof addEventListener === 'function') {
  const onFocus = v => { if (focused === v) return; focused = v; notify(); };
  addEventListener('focus', () => onFocus(true));
  addEventListener('blur', () => onFocus(false));
}
// игрок ничего не трогает полторы минуты (засмотрелся на закат или отошёл, а ноутбук остался открытым) —
// тоже 30; любое касание, клавиша или движение мыши сразу возвращают выбранную частоту
const IDLE_MS = 90000;
let lastInput = typeof performance !== 'undefined' ? performance.now() : 0, idle = false;
const notify = () => { gate.div = divFor(gate.hz); fpsSubs.forEach(f => { try { f(capNow()); } catch (e) {} }); };
if (typeof addEventListener === 'function') {
  const poke = () => { lastInput = performance.now(); if (idle) { idle = false; notify(); } };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, poke, { passive: true, capture: true });
}
/** цель кадров сейчас: выбранная, но не больше 30, если окно не в фокусе или игрок давно ничего не трогал */
// открыто окно поверх игры (лавка, письмо, справка, пауза) — мир за ним только фон, 30 кадров хватит.
// Проверяем не каждый кадр, а раз в ~0,4 с
let calm = false, calmT = 0;
function checkCalm(now) {
  if (now - calmT < 400 || typeof document === 'undefined') return; calmT = now;
  const v = !!document.querySelector('.modal.show'); if (v !== calm) { calm = v; notify(); }
}
export const capNow = () => { const f = getFps(); return f > 0 && (!focused || idle || calm) ? Math.min(f, 30) : f; };
function divFor(hz) { const cap = capNow(); return cap > 0 && hz >= cap * 1.6 ? Math.round(hz / cap) : 1; }
export function frameGate(now) {
  if (getFps() <= 0) return true;
  if (!idle && now - lastInput > IDLE_MS) { idle = true; notify(); }
  checkCalm(now);
  const d = now - gate.last; gate.last = now;
  if (d > 2 && d < 50) {
    gate.est.push(d);
    if (gate.est.length >= 45) { gate.est.sort((x, y) => x - y); gate.hz = 1000 / gate.est[gate.est.length >> 1]; gate.div = divFor(gate.hz); gate.est.length = 0; }
  }
  if (++gate.n % gate.div !== 0) return false;
  // Делитель считается по частоте вызовов браузера. Если видеокарта не успевает (кадр рисуется 25 мс на 60 Гц),
  // вызовы реже, делитель = 1, и выбранные 30 кадров превращаются в 40 — телефон греется как раньше.
  // Поэтому ещё и по времени: с прошлого рисования должно пройти не меньше шага выбранной частоты (−4 мс запас).
  // При делителе 1 — с накопителем: лишек сверх шага переносится на следующий кадр (не больше полшага).
  // Без него на экране 90 Гц и цели 60 каждый второй вызов (11,1 мс) отбрасывался — выходило ровно 45 к/с;
  // с ним — 2 кадра из 3, 60 к/с. На 60 и 75 Гц ничего не меняется (кадр не короче шага − 4 мс)
  const cap = capNow();
  if (cap > 0) {
    const step = 1000 / cap, acc = gate.div === 1, el = now - gate.drawn + (acc ? gate.carry : 0);
    if (el < step - 4) { gate.n--; return false; }
    gate.carry = acc ? Math.min(step * 0.5, Math.max(0, el - step)) : 0;
  }
  gate.drawn = now; return true;
}
export const gateInfo = () => ({ hz: Math.round(gate.hz), div: gate.div, fps: getFps(), cap: capNow(), focused, idle, calm });
if (typeof window !== 'undefined') window.__hutorPerf = { DEVICE, gateInfo, getFps, setFps, autoLevel };

/* ---------------- общая геометрия у InstancedMesh ---------------- */
// three.js держит VAO на пару (геометрия, программа). Два InstancedMesh с одной геометрией и разными
// instanceMatrix делят один VAO, и перед каждым рисованием его приходится перенастраивать.
// Обёртка: новая BufferGeometry с теми же атрибутами (те же буферы в видеопамяти) — у каждого свой VAO.
const wrapped = new WeakSet();
export function unshareInstanced(root) {
  const seen = new Map(); let n = 0;
  root.traverse(o => {
    if (!o.isInstancedMesh || !o.geometry || wrapped.has(o.geometry)) return;
    const g = o.geometry;
    if (!seen.has(g)) { seen.set(g, o); return; }   // первый пользователь оставляет исходную
    const w = new THREE.BufferGeometry();
    w.name = g.name; w.index = g.index;
    for (const k in g.attributes) w.attributes[k] = g.attributes[k];
    for (const k in g.morphAttributes) w.morphAttributes[k] = g.morphAttributes[k];
    w.morphTargetsRelative = g.morphTargetsRelative;
    for (const gr of g.groups) w.addGroup(gr.start, gr.count, gr.materialIndex);
    w.drawRange.start = g.drawRange.start; w.drawRange.count = g.drawRange.count;
    w.boundingBox = g.boundingBox; w.boundingSphere = g.boundingSphere; w.userData = g.userData;
    // обёртку нельзя «освободить»: буферы общие. dispose() обёртки ничего не удаляет
    w.dispose = () => {};
    wrapped.add(w); o.geometry = w; n++;
  });
  return n;
}
