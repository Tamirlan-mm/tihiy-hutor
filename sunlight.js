import * as THREE from 'three';
import { DEVICE } from './perf.js';
import { qualityLevel, liveQuality } from './quality.js';

/* =================================================================
   Солнце и луна: направление света, плавная смена «солнце → луна»
   и перезапекание тени без рывков.

   Как было и почему дёргалось (замер 16:00→21:30, разница соседних кадров):
   • тень неподвижного мира запекается в кэш (shadowcache.js), поэтому свет
     между запеканиями стоит на месте, а солнце двигалось ступеньками по 0,002 рад
     (~раз в 0,3 с). Днём ступенька — доля точки карты, а у низкого солнца кончик
     тени дерева прыгает на 30–40 см: тени «дёргаются рывками»;
   • в 20:14 направление света одним кадром перескакивало с солнца у горизонта
     на высокую луну — тени «резко меняли сторону», земля разом светлела.

   Как сейчас:
   • шаг считается по тому, насколько сдвинется кончик тени предмета высотой
     HREF (6 м: дом, дерево) — перезапекаем, как только сдвиг дошёл до TUNE.step
     (2,8 см — ~1 точка карты теней 2048 на 48 м). Низкое солнце → длинные
     тени → запекаем чаще, днём — редко, ночью луна стоит — почти никогда. Бюджет: не чаще TUNE.bps[уровень] в секунду
     (на телефоне и планшете бюджет меньше, а шаг — не мельче точки их карты 1024, см. TUNE);
   • нижний предел высоты света — мягкий (smax), без излома: кончик тени
     у горизонта не разгоняется;
   • прямой свет солнца плавно гаснет к высоте SUN_OFF, ровно там свет
     переходит на луну (при нулевой яркости — подмены не видно) и луна
     плавно разгорается. Сила тени у самого низкого солнца чуть мягче
     (рассеянный закатный свет) — LightShadow.intensity, есть в three r170.

   initSunlight({ sun, shadowCache, fpsCap }) → {
     update(ang, elev, center, moonDir, place) → { k, moon, dir }   (k — множитель яркости прямого света)
     place(dir, center, dist) — поставить свет по своему направлению (дом изнутри), с теми же ступеньками
     skyDir(ang, elev, out)  — где рисовать диск солнца на небе (настоящее положение)
     stats }
   ================================================================= */

const HREF = 6;                    // высота «типичного» предмета, по кончику тени которого меряем шаг, м
const EMIN = 0.16, EK = 0.12;      // мягкий нижний предел высоты света: тени не длиннее ~6 высот, кончик не разгоняется у горизонта
export const SUN_OFF = -0.07;      // высота солнца, где прямой свет гаснет совсем и переходит на луну
// TUNE.bps — бюджет перезапеканий в секунду по уровню; TUNE.step — допустимый сдвиг кончика тени за одно
// перезапекание, в метрах (window.__sunlight.TUNE — для замеров).
// Замер (разница соседних кадров в момент перезапекания, 16:00–19:00): каждое перезапекание само по себе
// чуть «перерисовывает» края теней, поэтому шаг мельче ~2,8 см почти ничего не даёт, а стоит дорого
// (каждое запекание ~2,5 мс видеокарты и ~1,5 мс процессора на ПК). Шаг — в метрах, но не мельче одной точки
// карты теней: край тени всё равно сдвигается целыми точками (карта 2048 — 2,3 см, шаг 2,8 см; 1024 — 4,7 см).
//
// Компромисс с main (там — шаг направления 0,002 рад или раз в 1,5 с: ~3,4 запекания/с весь день,
// но у низкого солнца кончик тени прыгал на 40–85 см). Симуляция обоих правил, запеканий в секунду / сдвиг за раз:
//            06:12        12:00        18:00        19:00        за день 06–22
//   main     3,4 / 16 см  2,9 / 1 см   3,4 / 9 см   3,4 / 42 см  ~1250
//   ПК       10 / 5 см    1,4 / 3 см   9,6 / 3 см   10 / 6 см    ~1680   (высокая, 60 к/с)
//   телефон  3,8 / 14 см  0,8 / 5 см   3,8 / 8 см   3,8 / 16 см  ~820    (средняя, 30 к/с)
// На ПК утром и вечером запеканий в ~3 раза больше, чем в main (за день — на ~35%): на ПК это дёшево, а тени плавные.
// На телефоне вечером — почти как в main, за день — на треть меньше; шаг тени крупнее, чем на ПК, но в 3 раза мельче, чем в main
// [fix:core] телефон (карта 1024, точка 4,7 см): пока солнце невысоко (elev < lowElev), шаг — полточки карты (lowK), а не целая точка:
// иначе каждое перезапекание сдвигало края теней в 2–4 раза заметнее, чем в c4baa10. Бюджет средней поднят 4 → 6 в секунду
export const TUNE = {
  bps: DEVICE.cls === 'pc' ? { high: 10, medium: 6, low: 6 } : { high: 6, medium: 6, low: 3 },
  step: 0.028,
  lowK: DEVICE.cls === 'pc' ? 1 : 0.5, lowElev: 0.8,   // 0.8 — примерно до 9:30 и после 15:30
};

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// гладкий максимум: при a ≫ b — a, при a ≪ b — b, между ними без излома
const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };
export const sunFade = elev => smooth(SUN_OFF, 0.03, elev);              // 1 днём → 0 на SUN_OFF
export const moonFade = elev => 1 - smooth(-0.15, SUN_OFF, elev);       // 0 на SUN_OFF → 1 ночью

export function initSunlight({ sun, shadowCache, fpsCap = () => 60 }) {
  const ref = { c: new THREE.Vector3(), d: new THREE.Vector3(), ok: false, moon: false, frame: 0 };
  const want = new THREE.Vector3(), sx = new THREE.Vector3(), sy = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const stats = { bakes: 0, recenters: 0, lastShift: 0 };
  let frame = 0, curElev = 1;   // [fix:core] curElev — высота солнца для шага на телефоне
  const res = { k: 1, moon: false, dir: want };

  // смещение кончика тени предмета высотой HREF при смене направления света a → b, м
  const tipShift = (a, b) => HREF * Math.hypot(a.x / a.y - b.x / b.y, a.z / a.y - b.z / b.y);

  // свет к направлению want: перезапекаем, когда кончик тени ушёл на ~точку карты (или герой отошёл на 4 м)
  function stepTo(w, center, k, moon, dist) {
    const sc = sun.shadow.camera, texel = (sc.right - sc.left) / sun.shadow.mapSize.x;
    const shift = ref.ok ? tipShift(ref.d, w) : Infinity;
    const far = !ref.ok || Math.hypot(center.x - ref.c.x, center.z - ref.c.z) > 4 || Math.abs(center.y - ref.c.y) > 0.5;
    // бюджет: тусклый свет — тень бледная, шаг можно крупнее; шаг не мельче точки карты; кадров между запеканиями —
    // по уровню графики (без getQuality(): он создаёт новые объекты, а stepTo зовётся каждый кадр)
    const thr = Math.max(TUNE.step * (TUNE.lowK < 1 ? TUNE.lowK : 1), texel * (curElev < TUNE.lowElev ? TUNE.lowK : 1)) / Math.max(0.25, k);   // [fix:core] lowK
    const minFrames = Math.max(1, Math.round(fpsCap() / (TUNE.bps[qualityLevel()] || 6)), liveQuality.shadowEvery || 1);
    const due = shift > thr && frame - ref.frame >= minFrames;
    if (far || moon !== ref.moon || due) {
      if (far) stats.recenters++;
      stats.lastShift = shift; stats.bakes++;
      ref.d.copy(w); ref.moon = moon; ref.ok = true; ref.frame = frame;
      // центр — к сетке точек карты теней: при переносе края теней не «переливаются»
      sx.crossVectors(UP, w).normalize(); sy.crossVectors(w, sx);
      const cx = center.dot(sx), cy = center.dot(sy);
      ref.c.copy(center).addScaledVector(sx, Math.round(cx / texel) * texel - cx).addScaledVector(sy, Math.round(cy / texel) * texel - cy);
      shadowCache.invalidate();
    }
    sun.position.copy(ref.c).addScaledVector(ref.d, dist); sun.target.position.copy(ref.c);
  }

  // place = false — светом сейчас распоряжается дом изнутри (см. place ниже), считаем только направление и яркость
  function update(ang, elev, center, moonDir, place = true) {
    frame++; curElev = elev;
    const moon = elev <= SUN_OFF;
    if (moon) want.copy(moonDir).normalize();
    else want.set(Math.cos(ang) * 0.9, smax(elev, EMIN, EK), 0.45).normalize();
    res.k = moon ? moonFade(elev) : sunFade(elev); res.moon = moon;
    if (!place) return res;
    stepTo(want, center, res.k, moon, 50);
    // у самого низкого солнца свет рассеянный — тень чуть прозрачнее; лунная — тоже мягче
    sun.shadow.intensity = moon ? 0.85 : 0.82 + 0.18 * smooth(0.04, 0.3, elev);
    return res;
  }
  // свет в окна дома изнутри (interior.js): те же ступеньки, иначе запечённую тень пришлось бы обновлять каждый кадр
  const want2 = new THREE.Vector3();
  function place(dir, center, dist = 30) { stepTo(want2.copy(dir).normalize(), center, 1, false, dist); sun.shadow.intensity = 1; }
  // настоящее положение солнца — для неба (диск садится за горизонт, а не «висит» на нижнем пределе света)
  function skyDir(ang, elev, out) { return out.set(Math.cos(ang) * 0.9, elev, 0.45).normalize(); }
  const api = { update, place, skyDir, stats, get ref() { return ref; } };
  if (typeof window !== 'undefined') window.__sunlight = { ...api, TUNE };
  return api;
}
