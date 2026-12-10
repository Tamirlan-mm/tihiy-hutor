import * as THREE from 'three';
import { autoLevel, capNow, onFps, DEVICE } from './perf.js';   // [perf] класс устройства и цель кадров

/* =================================================================
   Качество графики и адаптивные рычаги производительности.

   Уровни: high «высокая» (по умолчанию на ПК), medium «средняя» (по умолчанию
   на сенсорных экранах), low «низкая». Выбор хранится в localStorage.

     getQuality()      → { level, label, pixelRatio, minPixelRatio, shadows, shadowSize, shadowSoft,
                           shadowEvery, density, isTouch, live: { pixelRatio, shadowEvery } }
     setQuality(level) → применяет сразу (разрешение, тени); density — число травы/деревьев —
                         действует со следующей загрузки страницы.
     onQuality(fn)     → подписка; fn(getQuality()) зовётся и при ручной смене, и когда
                         адаптация меняет разрешение/частоту теней (для пост-обработки: пересоздать цели).

   Адаптация (qualityFrame() раз в кадр): если кадр дольше цели (ПК ≈ 55 к/с, телефон ≈ 45 к/с),
   сначала реже обновляем карту теней (раз в 2 кадра — запаздывание тени героя на кадр незаметно),
   потом понижаем pixelRatio шагами до minPixelRatio. Есть запас — возвращаем обратно.
   ================================================================= */

export const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
const KEY = 'tihiy-hutor-quality';
const DPR = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;

export const PRESETS = {
  high:   { label: 'высокая', pixelRatio: 2,   minPixelRatio: 1,    shadows: true,  shadowSize: 2048, shadowSoft: true,  shadowEvery: 1, maxShadowEvery: 3, density: 1, budget: 3.0e6 },
  medium: { label: 'средняя', pixelRatio: DEVICE.cls === 'phone' ? 1.3 : 1.5,   // [perf] на телефоне чуть меньше точек — меньше греется
             minPixelRatio: 1,    shadows: true,  shadowSize: 1024, shadowSoft: false, shadowEvery: 2, maxShadowEvery: 3, density: 0.5, budget: 1.8e6 },
  low:    { label: 'низкая',  pixelRatio: 1,   minPixelRatio: 0.75, shadows: false, shadowSize: 1024, shadowSoft: false, shadowEvery: 4, maxShadowEvery: 4, density: 0.5, budget: 1.1e6 },
};
export const defaultLevel = () => autoLevel();   // [perf] «авто»: по классу устройства (perf.js)
let level = defaultLevel();
try { const l = localStorage.getItem(KEY); if (PRESETS[l]) level = l; } catch (e) {}

const live = { pixelRatio: 1, shadowEvery: 1 };
let R = null, SUN = null, frameNo = 0;
const subs = new Set();

export function getQuality() { return { level, ...PRESETS[level], isTouch, live: { ...live } }; }
// [perf] для вызова каждый кадр: getQuality() каждый раз создаёт новые объекты, а эти — нет (live только читать)
export const qualityLevel = () => level;
export const liveQuality = live;
export function onQuality(fn) { subs.add(fn); return () => subs.delete(fn); }
const emit = () => { const q = getQuality(); subs.forEach(f => { try { f(q); } catch (e) { console.warn(e); } }); };

export function setQuality(l) {
  if (!PRESETS[l]) return getQuality();
  level = l; try { localStorage.setItem(KEY, l); } catch (e) {}
  apply(true); emit();
  return getQuality();
}

/** Подключить к рендереру (и солнцу с тенью). Ставит pixelRatio, тип и размер карты теней. */
export function initQuality(renderer, sun) { R = renderer; SUN = sun; apply(false); return getQuality(); }

// бюджет пикселей: на больших экранах с высокой плотностью не рисуем 4–5 млн точек — FXAA и MSAA
// сглаживают, а глаз разницы между 3 и 5 млн почти не видит (видеокарта — видит)
export function budgetPR(level0 = level) {
  const b = (PRESETS[level0] || PRESETS.high).budget || 3e6, px = Math.max(1, (typeof innerWidth === 'number' ? innerWidth * innerHeight : 1e6));
  return Math.max(0.5, Math.sqrt(b / px));
}
function capPR(p) { return Math.min(DPR, p, budgetPR()); }
function apply(runtime) {
  if (!R) return;
  const q = PRESETS[level];
  live.pixelRatio = capPR(q.pixelRatio); live.shadowEvery = q.shadowEvery;
  R.setPixelRatio(live.pixelRatio);
  const type = q.shadowSoft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  const changed = R.shadowMap.enabled !== q.shadows || R.shadowMap.type !== type;
  R.shadowMap.enabled = q.shadows; R.shadowMap.type = type; R.shadowMap.autoUpdate = false; R.shadowMap.needsUpdate = true;
  if (SUN && SUN.shadow) {
    if (SUN.shadow.mapSize.x !== q.shadowSize) { SUN.shadow.mapSize.set(q.shadowSize, q.shadowSize); if (SUN.shadow.map) { SUN.shadow.map.dispose(); SUN.shadow.map = null; } }
  }
  // смена теней на ходу: шейдеры надо пересобрать
  if (runtime && changed && SUN) { let root = SUN; while (root.parent) root = root.parent; root.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); }); }
  adapt.reset();
}

/* ---------------- адаптация ---------------- */
const adapt = {
  last: 0, ema: 0, acc: 0, n: 0, good: 0, cool: 0, need: 6, upAt: 0,
  reset() { this.ema = 0; this.acc = 0; this.n = 0; this.good = 0; this.cool = performance.now() + 3000; },
};
// [perf] цель — от выбранной частоты кадров: при 30 к/с кадр и так идёт раз в 33 мс, это не «тормоза».
// На телефоне при 60 к/с допускаем до 45 к/с, как раньше
const targetMs = () => { const f = capNow() || 60; return f >= 50 ? (isTouch ? 1000 / 45 : 1000 / 55) : 1000 / (f * 0.92); };
onFps(() => adapt.reset());   // [perf] сменили частоту кадров — меряем заново
function stepDown() {
  const q = PRESETS[level];
  if (live.shadowEvery < q.maxShadowEvery && R.shadowMap.enabled) { live.shadowEvery++; return true; }
  if (live.pixelRatio > capPR(q.minPixelRatio) + 0.01) { live.pixelRatio = Math.max(capPR(q.minPixelRatio), +(live.pixelRatio - 0.15).toFixed(2)); R.setPixelRatio(live.pixelRatio); return true; }
  return false;
}
function stepUp() {
  const q = PRESETS[level];
  if (live.pixelRatio < capPR(q.pixelRatio) - 0.01) { live.pixelRatio = Math.min(capPR(q.pixelRatio), +(live.pixelRatio + 0.15).toFixed(2)); R.setPixelRatio(live.pixelRatio); return true; }
  if (live.shadowEvery > q.shadowEvery) { live.shadowEvery--; return true; }
  return false;
}

/** Раз в кадр, до renderer.render: решает, обновлять ли карту теней, и подстраивает качество. */
export function qualityFrame(opts) {   // [perf] без «= {}» — иначе новый объект каждый кадр
  if (!R) return;
  frameNo++;
  if (R.shadowMap.enabled && frameNo % live.shadowEvery === 0) R.shadowMap.needsUpdate = true;
  if (opts && opts.forceShadow) R.shadowMap.needsUpdate = true;
  // [perf] noAdapt — кадр почти ничего не рисует (пауза): по таким кадрам не мерим, иначе на пустых кадрах
  // качество «поднимется» и после паузы игра несколько секунд пойдёт на завышенных настройках
  if (opts && opts.noAdapt) { adapt.last = 0; adapt.acc = 0; adapt.n = 0; adapt.good = 0; return; }
  const now = performance.now(), dt = now - (adapt.last || now); adapt.last = now;
  if (dt <= 0 || dt > 120 || document.hidden || now < adapt.cool || DBG.frozen) return;   // вкладка спала, загрузка, только что меняли
  adapt.acc += dt; adapt.n++;
  if (adapt.acc < 1000) return;
  const avg = adapt.acc / adapt.n; adapt.acc = 0; adapt.n = 0;
  adapt.ema = adapt.ema ? adapt.ema * 0.5 + avg * 0.5 : avg;
  let changed = false;
  const TARGET = targetMs();
  if (adapt.ema > TARGET * 1.12) { changed = stepDown(); adapt.good = 0; if (changed && now - adapt.upAt < 10000) adapt.need = Math.min(60, adapt.need * 2); }   // только что поднимали — не дёргаемся
  else if (adapt.ema < TARGET * 0.97) { if (++adapt.good >= adapt.need) { changed = stepUp(); adapt.good = 0; if (changed) adapt.upAt = now; } }
  else adapt.good = 0;
  if (changed) { adapt.ema = 0; adapt.cool = now + 1500; emit(); }
}
const DBG = { getQuality, setQuality, PRESETS, live, frozen: false, device: DEVICE, targetMs };   // frozen: замеры без адаптации
if (typeof window !== 'undefined') window.__hutorQuality = DBG;
