import * as THREE from 'three';
import { heightAt, pathMaterial } from './world.js';
import { GROUND_FOG } from './style.js';
import { getCtx, playBuffer, setLoop } from './audio.js';
import { PLOTS, TREES } from './orchard.js';
import { POND, pondR } from './pond.js';
import { eyePosition } from './character.js';
import { isGuest, keepRunning } from './coop.js';   // [fix:coop] погоду дня ведёт хозяин (и в паузе), гость её только показывает

/* =================================================================
   Времена года и погода.

   • Сезон по номеру дня: 7 дней весна → лето → осень → зима (год — 28 дней).
     Новая игра начинается с весны; старое сохранение продолжается с начала лета
     (мир и так выглядел летним) — смещение хранится в S.seaD0.
   • Вид мира меняется через общие uniform'ы в шейдерах (как GROUND_FOG в style.js):
     листва желтеет/краснеет и редеет, весной цветёт; трава сохнет; на земле осенью
     опавшие листья, весной мелкие цветы; зимой снег на всём, что смотрит вверх
     (земля, крыши, ветки, заборы) — смешение по нормали. Материалы размечаются
     define'ами ОДИН раз при постройке мира (до компиляции шейдеров), дальше меняются
     только числа в uniform'ах — без пересборки шейдеров и без обхода сцены.
   • Частицы — в шейдере, без работы процессора: снегопад, лепестки, листопад;
     летом — больше бабочек.
   • Погода дня: ясно, дождь (старый S.rain — он и поливает грядки), гроза
     (вспышки — подъём яркости неба и hemi, без PointLight; гром синтезирован и
     звучит с задержкой), туман по утрам, снегопад зимой, радуга после дождя.
     Прогноз на сегодня и завтра — в утренней сводке.
   • Игровой смысл мягкий: весной грядки растут чуть быстрее, зимой обычные —
     вдвое медленнее (парник — как летом), осенью урожай с грядок в лавке
     дороже, зимой дороже шерсть и молоко. С ярмаркой (events.js) надбавки
     не складываются — берётся большая.

   game.js зовёт: init(ctx), build() после постройки мира, apply(S) при загрузке,
   newDay(S) утром, frame(dt, ENV, menu) каждый кадр после updateStyle/ambient,
   growMul(b), sell(id, base), shopRows(tab, rows), morningNote().
   Отладка: window.__hutorSeasons.
   ================================================================= */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

export const SEASON_LEN = 7, YEAR = SEASON_LEN * 4;
const ICON = {
  spring: '<path d="M12 21v-8"/><path d="M12 13c0-3.2 2.2-5.6 5.6-5.6 0 3.2-2.2 5.6-5.6 5.6z"/><path d="M12 15.5c0-2.6-1.9-4.6-4.8-4.6 0 2.6 1.9 4.6 4.8 4.6z"/>',
  summer: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  autumn: '<path d="M5 19.5C5 11 10 5.6 19.5 4.5 18.4 14 13 19.5 5 19.5z"/><path d="M5 19.5l8.5-8.5"/>',
  winter: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.6 4.6L12 6.1l2.4-1.5M9.6 19.4L12 17.9l2.4 1.5"/>',
};
const SEASONS = [
  { id: 'spring', name: 'Весна', gen: 'весна', color: '#4f8f3a', come: 'Пришла весна!', intro: 'Сады в цвету, снег сходит, грядки растут чуть быстрее.' },
  { id: 'summer', name: 'Лето', gen: 'лето', color: '#c8870f', come: 'Пришло лето!', intro: 'Тепло и много бабочек. Бывают грозы — а после дождя иногда радуга.' },
  { id: 'autumn', name: 'Осень', gen: 'осень', color: '#c0602a', come: 'Пришла осень!', intro: 'Листва желтеет и опадает, в лесу туманы. Урожай с грядок в лавке дороже на четверть.' },
  { id: 'winter', name: 'Зима', gen: 'зима', color: '#4f86b5', come: 'Пришла зима!', intro: 'Выпадет снег. Обычные грядки растут вдвое медленнее, в парнике — как летом. Шерсть и молоко в лавке дороже.' },
];
// какая погода бывает: доли дней (остальное — ясно)
const ODDS = [
  { rain: 0.26, storm: 0.06, fog: 0.14 },
  { rain: 0.14, storm: 0.15, fog: 0.05 },
  { rain: 0.28, storm: 0.03, fog: 0.22 },
  { snow: 0.42, fog: 0.16 },
];
const WXK = ['clear', 'rain', 'storm', 'fog', 'snow'];
const WX_SHORT = { clear: 'ясно', rain: 'дождь', storm: 'гроза', fog: 'туман с утра', snow: 'снег' };
const WX_NOW = { rain: 'дождь', storm: 'гроза', fog: 'туман', snow: 'снегопад' };

/* ---------- общие uniform'ы: одна ссылка во всех материалах (clone возвращает её же) ---------- */
const U_SEA = new THREE.Vector4();     // x — снег, y — (запас), z — опавшие листья на земле, w — цветы в траве
const U_LEAF = new THREE.Vector4();    // x — осенний цвет листвы, y — крона редеет, z — цветение, w — весенняя свежесть
const U_GRASS = new THREE.Vector4();   // x — трава сохнет, y — трава редеет (под снегом), z — (запас), w — весенняя свежесть
for (const v of [U_SEA, U_LEAF, U_GRASS]) v.clone = () => v;
for (const k of ['standard', 'physical', 'lambert']) {
  const u = THREE.ShaderLib[k] && THREE.ShaderLib[k].uniforms;
  if (u) { u.uSea = { value: U_SEA }; u.uSeaLeaf = { value: U_LEAF }; u.uSeaGrass = { value: U_GRASS }; }
}
const PARS = `
uniform vec4 uSea, uSeaLeaf, uSeaGrass;
float seaH( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * .1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
float seaN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f );
	return mix( mix( seaH( i ), seaH( i + vec2( 1., 0. ) ), f.x ), mix( seaH( i + vec2( 0., 1. ) ), seaH( i + vec2( 1., 1. ) ), f.x ), f.y ); }
float seaLum( vec3 c ) { return dot( c, vec3( .2126, .7152, .0722 ) ); }
vec3 seaRecolor( vec3 c, vec3 to, float k ) { return to * ( seaLum( c ) / max( seaLum( to ), 1e-3 ) ) * k; }
vec3 seaWorld() { return cameraPosition + ( vec4( - vViewPosition, 0. ) * viewMatrix ).xyz; }
vec3 seaAutumn( vec3 w ) {   // у каждого дерева свой оттенок: жёлтый, рыжий, красный
	float tr = seaN( w.xz * .13 + 3.7 );
	vec3 au = mix( vec3( .78, .52, .05 ), vec3( .70, .29, .04 ), smoothstep( .36, .5, tr ) );
	return mix( au, vec3( .50, .09, .03 ), smoothstep( .64, .78, tr ) );
}
`;
// цвета — в линейном пространстве (как diffuseColor в шейдере)
const LITE = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;   // телефон: снег дешевле
const FRAG_STD = (LITE ? '#define SEA_LITE\n' : '') + `
#ifndef NO_SNOW   // NO_SNOW: вода, лёд, грядки, а ещё герои и животные (USE_SKINNING во фрагментном шейдере нет — см. SkinnedMesh ниже)
{
	vec3 seaW = seaWorld();
#ifdef SEA_THIN
	// пятна мелкие (~30 см): крона и куст редеют дырами, а силуэт остаётся (тень от склеенных прокси — полная)
	if ( uSeaLeaf.y > .001 && seaN( seaW.xz * 3.2 + seaW.y * vec2( 2.2, -1.5 ) ) * .8 + seaH( floor( seaW.xz * 9. + seaW.y * 7. ) ) * .2 < uSeaLeaf.y ) discard;
#endif
#ifdef SEA_LEAF
	if ( uSeaLeaf.x > .001 ) {
		vec3 au = mix( seaAutumn( seaW ), vec3( .30, .19, .09 ), uSea.x * .8 );   // зимой оставшиеся листья бурые
		float ak = clamp( uSeaLeaf.x * 1.6 - ( 1. - seaN( seaW.xz * .7 + seaW.y * .8 ) ) * .6, 0., 1. );
		diffuseColor.rgb = mix( diffuseColor.rgb, seaRecolor( diffuseColor.rgb, au, 1.3 ), ak );
	}
	diffuseColor.rgb *= mix( vec3( 1. ), vec3( 1.04, 1.16, .74 ), uSeaLeaf.w );
#endif
#ifdef SEA_BLOOM
	if ( uSeaLeaf.z > .001 ) {   // цветение
	#if SEA_BLOOM == 1
		// лесные деревья: одни цветут розовым, другие белым (по шуму координат — соседние деревья по-разному)
		float bl = smoothstep( .5, .68, seaN( seaW.xz * 2.6 + seaW.y * 2.1 ) ) * step( .3, seaH( floor( seaW.xz * 9. + seaW.y * 7. ) ) );
		vec3 pc = mix( vec3( .93, .50, .60 ), vec3( .96, .92, .88 ), step( .5, seaN( seaW.xz * .17 + 11. ) ) );
	#else
		// сад (orchard.js): крона маленькая — цветы точками (шарики в ячейках 3D-сетки ~14 см, где грань крону
		// пересекает — там цветок) и лёгкий светлый налёт, чтобы издали крона светлела; яблоня бело-розовая, апельсин белый
		vec3 q = seaW * 7., qi = floor( q ), qf = fract( q ) - .5;
		vec3 qo = vec3( seaH( qi.xz + qi.y * vec2( 7.1, 3.7 ) ), seaH( qi.zx + qi.y * vec2( 2.9, 8.3 ) ), seaH( qi.xy + qi.z * vec2( 5.3, 1.9 ) ) ) - .5;
		float bl = max( ( 1. - smoothstep( .27, .34, length( qf - qo * .3 ) ) ) * step( .28, seaH( qi.xz * 1.7 + qi.y * vec2( 3.1, 11.7 ) ) ), .16 );
		#if SEA_BLOOM == 2
		vec3 pc = vec3( .98, .72, .78 );
		#else
		vec3 pc = vec3( .98, .96, .9 );
		#endif
	#endif
		diffuseColor.rgb = mix( diffuseColor.rgb, pc * .85, bl * uSeaLeaf.z );
	}
#endif
#ifdef SEA_PINE
	diffuseColor.rgb *= mix( vec3( 1. ), vec3( .82, .9, .93 ), uSea.x );
#endif
#ifdef SEA_GRASS
	if ( uSeaGrass.y > .001 && seaN( seaW.xz * 1.6 ) * .75 + seaH( floor( seaW.xz * 11. ) ) * .25 < uSeaGrass.y ) discard;
	if ( uSeaGrass.x > .001 ) {
		float dk = clamp( uSeaGrass.x * 1.5 - ( 1. - seaN( seaW.xz * .22 + 5. ) ) * .7, 0., 1. );
		diffuseColor.rgb = mix( diffuseColor.rgb, seaRecolor( diffuseColor.rgb, vec3( .50, .34, .08 ), 1.25 ), dk );
	}
	diffuseColor.rgb *= mix( vec3( 1. ), vec3( 1.03, 1.12, .8 ), uSeaGrass.w );
#endif
#ifdef SEA_GROUND
	if ( uSea.z > .001 ) {   // опавшие листья пятнами, трава под ними желтеет
		vec2 g = seaW.xz * 3.2, id = floor( g ), f = fract( g ) - .5;
		vec2 o = vec2( seaH( id + 7.1 ), seaH( id + 3.3 ) ) - .5;
		float d = length( ( f - o * .5 ) * vec2( 1., 1.8 ) );
		float lf = ( 1. - smoothstep( .14, .19, d ) ) * step( seaH( id ), uSea.z * ( .25 + .75 * seaN( seaW.xz * .3 ) ) );
		vec3 lc = mix( vec3( .62, .22, .02 ), vec3( .72, .45, .03 ), seaH( id + 1.7 ) );
		lc = mix( lc, vec3( .45, .06, .02 ), step( .8, seaH( id + 5.1 ) ) );
		diffuseColor.rgb = mix( diffuseColor.rgb * mix( vec3( 1. ), vec3( 1.12, .96, .62 ), uSea.z * .55 ), lc * .7, lf );
	}
	if ( uSea.w > .001 ) {   // весной в траве мелкие цветы
		vec2 g = seaW.xz * 4.5, id = floor( g ), f = fract( g ) - .5;
		vec2 o = vec2( seaH( id + 2.3 ), seaH( id + 8.9 ) ) - .5;
		float fl = ( 1. - smoothstep( .09, .13, length( f - o * .6 ) ) ) * step( seaH( id + 4.4 ), uSea.w * .24 * smoothstep( .3, .6, seaN( seaW.xz * .4 + 2. ) ) );
		vec3 fc = seaH( id + 6.6 ) < .5 ? vec3( .95, .93, .85 ) : ( seaH( id + 9.2 ) < .5 ? vec3( .95, .72, .08 ) : vec3( .52, .38, .85 ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, fc, fl );
	}
#endif
	if ( uSea.x > .001 ) {   // снег на всём, что смотрит вверх
		float nUp = dot( normal, viewMatrix[ 1 ].xyz );
#ifdef SEA_LITE
		float sn = seaN( seaW.xz * .7 );   // телефон: одна октава шума
#else
		float sn = seaN( seaW.xz * .55 ) * .65 + seaN( seaW.xz * 2.9 ) * .35;
#endif
		float cover = uSea.x;
#ifdef SEA_PATH
		cover *= .62;   // тропинки протоптаны
#endif
		float s = smoothstep( .2, .7, nUp + ( sn - .5 ) * .35 ) * clamp( ( cover * 1.3 - sn ) * 4., 0., 1. );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .8, .84, .9 ), s );
		roughnessFactor = mix( roughnessFactor, .8, s );
		metalnessFactor *= 1. - s;
	}
}
#endif
`;
// дальний лес (спрайты-импостеры, MeshLambert): только оттенок, листва отличается от стволов по цвету
const FRAG_IMP = `
#ifdef SEA_IMP
{
	vec3 seaW = seaWorld();
	float leafy = smoothstep( .004, .035, diffuseColor.g - max( diffuseColor.r, diffuseColor.b * 1.1 ) );
	float pine = step( SEA_PINE_TILE, vMapUv.x * SEA_IMP );
	if ( pine < .5 ) {
		float ak = clamp( uSeaLeaf.x * 1.6 - ( 1. - seaN( seaW.xz * .7 ) ) * .6, 0., 1. ) * leafy;
		diffuseColor.rgb = mix( diffuseColor.rgb, seaRecolor( diffuseColor.rgb, mix( seaAutumn( seaW ), vec3( .3, .19, .09 ), uSea.x * .8 ), 1.35 ), ak );
		diffuseColor.rgb = mix( diffuseColor.rgb, seaRecolor( diffuseColor.rgb, vec3( .26, .21, .17 ), 1.1 ), uSeaLeaf.y * leafy * .7 );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .85, .62, .68 ), uSeaLeaf.z * leafy * .35 * step( .5, seaN( seaW.xz * 1.9 + vImpY * 4. ) ) );
	}
	if ( uSea.x > .001 ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .78, .82, .88 ), uSea.x * leafy * ( pine > .5 ? .5 : .65 ) * smoothstep( .3, .7, seaN( seaW.xz * 1.7 + vImpY * 5. ) ) );
}
#endif
`;
THREE.ShaderChunk.lights_physical_pars_fragment += PARS;
THREE.ShaderChunk.lights_lambert_pars_fragment += PARS;
THREE.ShaderChunk.lights_physical_fragment = FRAG_STD + THREE.ShaderChunk.lights_physical_fragment;
THREE.ShaderChunk.lights_lambert_fragment = FRAG_IMP + THREE.ShaderChunk.lights_lambert_fragment;

/* ---------- состояние модуля ---------- */
let G = null, built = false, root = null, quality = null;
const P = { snow: 0, gLeaf: 0, gFlow: 0, lAut: 0, lThin: 0, lBloom: 0, lFresh: 0, gDry: 0, gThin: 0, gFresh: 0, flowers: true, s: 1, k: 1, prev: 0 };
const flowerMats = [];
let clouds = null;
let ice = null;   // зимой у берегов пруда — лёд (середина открыта: там клюёт)
let paramT = 0, hudKey = '', lastDay = -1, lastMin = null, timeAcc = 0;
// погода сейчас (0..1) и переходы
const W = { storm: 0, snow: 0, fog: 0, wind: 0 };
let stormEnd = -1e9, rainbowAt = -1e9, fogToast = false, stormToast = false, windLoop = false;
let flash = 0, strikeT = 4, rumbleT = 6, bolt = null, boltT = 0;
const pulses = [];
const thunder = { near: [], far: [] };

/* ---------- календарь ---------- */
// s — сезон (0 весна … 3 зима), d — день сезона (0…6), t — d + доля дня (06:00 → 0, 02:00 → 1)
const d0 = S => typeof S.seaD0 === 'number' ? S.seaD0 : 1;   // 0 — законное смещение (старое сохранение на 7-м дне)
function yearPos(S, add = 0) {
  const yd = ((((S.day + add - d0(S)) % YEAR) + YEAR) % YEAR) | 0, s = Math.floor(yd / SEASON_LEN), d = yd % SEASON_LEN;
  const frac = add ? 0 : clamp((S.min - G.DAY_START) / (20 * 60), 0, 1);
  return { s, d, t: d + frac, frac };
}
export function season(S = G && G.S) { if (!S) return null; const y = yearPos(S); return { ...y, id: SEASONS[y.s].id, name: SEASONS[y.s].name }; }
// [fix:content] для животных и событий (каждый кадр, без новых объектов): сезон 0 весна … 3 зима,
// осадки прямо сейчас ('rain' | 'storm' | 'snow' | ''), лёд на пруду и его внутренний край (середина открыта)
export const seasonIdx = () => P.s;
export function wxNow(S = G && G.S) {
  const w = S && S.wx; if (!w) return '';
  if (S.rain > 0) return w.k === 'storm' ? 'storm' : 'rain';
  return w.k === 'snow' && w.st === 1 && S.min < endMin(w) ? 'snow' : '';
}
export const iceOn = () => P.snow > 0.5;
export const iceIn = a => pondR(a) * (0.5 + 0.1 * Math.sin(a * 7 + 1.3) + 0.05 * Math.sin(a * 13));

/* ---------- погода на день ---------- */
function roll(y) {
  const { s, d } = y, r = Math.random(), R = v => Math.round(v);
  if (s === 3 && d === 0) return { k: 'snow', s, at: R(G.DAY_START + rand(20, 150)), len: R(rand(120, 190)), i: 1, first: 1 };   // первый снег
  const o = ODDS[s]; let acc = 0, k = 'clear';
  for (const key in o) { acc += o[key]; if (r < acc) { k = key; break; } }
  if (k === 'rain') return { k, s, at: Math.random() < 0.55 ? G.DAY_START : R(G.DAY_START + rand(150, 540)), len: R(rand(90, 200)), i: 1 };
  if (k === 'storm') return { k, s, at: R(G.DAY_START + rand(390, 660)), len: R(rand(55, 110)), i: 1 };          // 12:30–17:00
  if (k === 'fog') return { k, s, at: G.DAY_START, len: R(rand(120, 200)), i: +rand(0.75, 1).toFixed(2) };   // до 10:00–12:40
  if (k === 'snow') return { k, s, at: R(G.DAY_START + rand(0, 420)), len: R(rand(100, 240)), i: +rand(0.55, 1).toFixed(2) };
  return { k: 'clear', s, at: 0, len: 0, i: 0 };
}
const endMin = w => w.at + w.len * G.MIN_PER_SEC;   // len — в секундах игрового времени (как S.rain)
// сила дождя для неба, тумана и цвета кадра (game.js, updateLight) — плавно, а не ступенькой 0 → 0,55:
// за 25 игровых минут до дневного дождя небо сереет заранее, после дождя 25 минут проясняется
const RAIN_K = 0.55;
export function rainK(S) {
  if (!S) return 0;
  if (S.rain > 0) return RAIN_K;
  const w = S.wx;
  if (!G || !w || (w.k !== 'rain' && w.k !== 'storm')) return 0;
  if (w.st === 0) return RAIN_K * sm(w.at - 25, w.at, S.min);
  const e = stormEnd > -1e8 ? stormEnd : endMin(w);
  return RAIN_K * (1 - sm(e, e + 25, S.min));
}
const hh = m => String(Math.round(m / 60) % 24).padStart(2, '0') + ':00';
function wxText(w, s) {
  if (w.k === 'rain') return w.at <= G.DAY_START ? 'с утра дождь — он сам польёт грядки' : `дождь около ${hh(w.at)} — он сам польёт грядки`;
  if (w.k === 'storm') return `после обеда гроза (около ${hh(w.at)}), потом может выглянуть радуга`;
  if (w.k === 'fog') return 'утром густой туман, к полудню рассеется';
  if (w.k === 'snow') return w.first ? `выпадет первый снег (около ${hh(w.at)})` : `снегопад около ${hh(w.at)}`;
  return ['ясно, тепло', 'ясно и жарко', 'ясно и свежо', 'ясно и морозно'][s];
}

/* ---------- сохранение: значения по умолчанию ---------- */
export function apply(S) {
  if (!G) return;
  if (!(typeof S.seaD0 === 'number' && isFinite(S.seaD0))) S.seaD0 = (S.day <= 1 && !S.totalDays) ? 1 : S.day - SEASON_LEN;   // старое сохранение — с начала лета
  if (!S.wx || !WXK.includes(S.wx.k)) S.wx = S.rain > 0 ? { k: 'rain', s: yearPos(S).s, at: Math.round(S.min), len: Math.round(S.rain), i: 1, st: 1 } : { k: 'clear', s: yearPos(S).s, at: 0, len: 0, i: 0, st: 2 };
  if (yearPos(S).s === 3 && (S.wx.k === 'rain' || S.wx.k === 'storm')) { S.wx = { k: 'snow', s: 3, at: S.wx.at, len: S.wx.len, i: 0.7, st: S.wx.st }; S.rain = 0; }   // зимой вместо дождя снег
  if (!S.wxNext || !WXK.includes(S.wxNext.k)) S.wxNext = roll(yearPos(S, 1));
  lastMin = null; lastDay = -1; paramT = 0; hudKey = ''; flash = 0; pulses.length = 0; boltT = 0; rainbowAt = -1e9; stormEnd = -1e9;
  fogToast = stormToast = false;
  if (built) { computeParams(S); pushUniforms(false); }
}

/* ---------- утро нового дня (из sleep, вместо старого броска дождя) ---------- */
export function newDay(S) {
  const y = yearPos(S);
  let w = S.wxNext && S.wxNext.s === y.s && WXK.includes(S.wxNext.k) ? S.wxNext : roll(y);   // прогноз сбывается
  if (y.s === 3 && y.d === 0 && !w.first) w = roll(y);
  S.wx = { ...w, st: 0 }; S.rain = 0;
  if ((w.k === 'rain' || w.k === 'storm') && w.at <= G.DAY_START) { S.wx.st = 1; S.rain = w.len; }
  S.wxNext = roll(yearPos(S, 1));
  lastMin = null; rainbowAt = -1e9; stormEnd = -1e9; fogToast = stormToast = false; paramT = 0;
}
// абзацы для утренней сводки
export function morningNote() {
  const S = G.S, y = yearPos(S), se = SEASONS[y.s], next = SEASONS[(y.s + 1) % 4];
  const left = SEASON_LEN - y.d;   // через сколько дней новый сезон
  const when = left === 1 ? `Завтра — ${next.gen}.` : left === 2 ? `Послезавтра — ${next.gen}.` : `До ${['лета', 'осени', 'зимы', 'весны'][y.s]} ${left} ${left < 5 ? 'дня' : 'дней'}.`;
  let h = y.d === 0 ? `<p><b>${se.come}</b> ${se.intro}</p>` : '';
  h += `<p><b>${se.name}, ${y.d + 1}-й день из ${SEASON_LEN}.</b> ${when}<br>Прогноз: ${wxText(S.wx, y.s)}. Завтра: ${WX_SHORT[S.wxNext.k]}.</p>`;
  return h;
}

/* ---------- игровой смысл ---------- */
// рост грядки днём: весной быстрее, зимой без парника (ур. 4) вдвое медленнее
export function growMul(b) {
  if (!G || !G.S || typeof G.S.seaD0 !== 'number') return 1;
  const s = P.s;   // считается раз в 0,25 с (computeParams); growMul зовут каждый кадр для каждой грядки
  if (s === 3) return (b && b.lv >= 4) ? 1 : 0.5;
  return s === 0 ? 1.15 : 1;
}
// цена в лавке: осенью урожай с грядок +25 %, зимой шерсть и молоко +20 %
// [fix:content] в ярмарочный день base уже ×1,25 (events.js boost: обычная цена — в .sell0) — сезонная надбавка
// сверху не ложится: надбавки не складываются, берётся большая (ярмарочная не меньше сезонной)
export function sell(id, base) {
  if (!G || !G.S || typeof G.S.seaD0 !== 'number') return base;
  const t = G.CROPS[id] || (G.PRODUCTS && G.PRODUCTS[id]); if (t && t.sellF !== undefined && t.sell === t.sellF && base === t.sell) return base;
  const s = P.s;
  if (s === 2 && G.CROPS[id]) return Math.round(base * 1.25);
  if (s === 3 && (id === 'wool' || id === 'milk')) return Math.round(base * 1.2);
  return base;
}
export function shopRows(tab, rows) {
  if (!G || !G.S || typeof G.S.seaD0 !== 'number') return;
  const s = P.s;
  if (tab === 'sell' && s === 2) rows.unshift({ html: '<p class="sea-note">Осень: урожай с грядок дороже на четверть.</p>' });   // [fix:content] без слова «ярмарка»
  if (tab === 'sell' && s === 3) rows.unshift({ html: '<p class="sea-note">Зима: шерсть и молоко дороже на пятую часть.</p>' });
  if (tab === 'seeds' && s === 3) rows.unshift({ html: '<p class="sea-note">Зимой обычные грядки растут вдвое медленнее. В парнике (улучшение ур. 4) — как летом.</p>' });
  if (tab === 'seeds' && s === 0) rows.unshift({ html: '<p class="sea-note">Весна: всё растёт чуть быстрее.</p>' });
}

/* ---------- вид по сезону: числа для шейдеров ---------- */
function computeParams(S) {
  const y = yearPos(S), f = y.frac, w = S.wx || { k: 'clear' };
  // самая первая весна новой игры: зимы до неё не было — начинаем сразу с цветущих садов
  const first = y.s === 0 && S.day - d0(S) < YEAR, t = first ? Math.max(y.t, 1.6) : y.t;
  Object.assign(P, { snow: 0, gLeaf: 0, gFlow: 0, lAut: 0, lThin: 0, lBloom: 0, lFresh: 0, gDry: 0, gThin: 0, gFresh: 0, flowers: true, s: y.s, t });
  if (y.s === 0) {          // весна: снег сходит в первый день, сады цветут, трава зеленеет
    if (y.d === 0 && !first) P.snow = 0.82 * (1 - sm(0, 0.5, f));
    P.lThin = 0.4 * (1 - sm(0, 1.5, t)); P.lAut = 0.5 * (1 - sm(0, 0.8, t));
    P.lBloom = sm(-0.6, 0.9, t) * (1 - sm(4.6, 6.9, t)); P.lFresh = sm(0, 1.2, t);
    P.gDry = 0.65 * (1 - sm(0, 1.3, t)); P.gThin = 0.4 * (1 - sm(0, 1.2, t)); P.gFresh = sm(0.6, 2, t);
    P.gFlow = sm(0.8, 2.2, t); P.gLeaf = first ? 0 : 0.35 * sm(0.05, 0.5, t) * (1 - sm(0.6, 1.2, t)); P.flowers = t > 1.1;   // из-под снега — прошлогодние листья
  } else if (y.s === 1) {   // лето: свежесть уходит, к концу — первые жёлтые пряди
    P.lFresh = 1 - sm(0, 2, t); P.gFresh = 1 - sm(0, 2.5, t); P.gFlow = 1 - sm(0, 3, t);
    P.lAut = 0.14 * sm(5.3, 7, t); P.gDry = 0.22 * sm(3.5, 7, t);
  } else if (y.s === 2) {   // осень: листва желтеет, к концу редеет, листья на земле, иней в последнее утро
    P.lAut = 0.15 + 0.85 * sm(0, 2.6, t); P.lThin = 0.4 * sm(3.4, 7, t);
    P.gDry = 0.25 + 0.5 * sm(0, 4, t); P.gThin = 0.15 * sm(4.5, 7, t); P.gLeaf = sm(0.4, 3.6, t); P.flowers = t < 3;
    if (y.d === 6) P.snow = 0.2 * (1 - sm(0.03, 0.2, f));
  } else {                  // зима: снег, голые деревья, сухая трава под снегом
    P.lAut = 1; P.lThin = 0.4 + 0.12 * sm(0, 1.4, t);   // не больше ~половины: силуэт куста и дерева остаётся под своей тенью (тени — от склеенных прокси)
    P.gDry = 1; P.gThin = 0.6; P.gLeaf = y.d === 0 ? 0.4 * (1 - sm(0, 0.6, f)) : 0; P.flowers = false;   // листья на земле скрываются под снегом
    let cover = 0.84;
    if (y.d === 0) cover = w.k === 'snow' ? 0.84 * sm(w.at, w.at + 140, S.min) : 0.84 * sm(0, 0.3, f);
    if (w.k === 'snow' && S.min > w.at) cover += 0.14 * w.i * sm(w.at, w.at + 90, S.min);   // свежий снег сверху
    P.snow = Math.min(1, cover);
  }
}
function pushUniforms(inside) {
  U_SEA.set(inside ? 0 : P.snow, 0, P.gLeaf, P.gFlow);
  U_LEAF.set(P.lAut, P.lThin, P.lBloom, P.lFresh);
  U_GRASS.set(P.gDry, P.gThin, 0, P.gFresh);
  for (const m of flowerMats) if (m.visible !== P.flowers) m.visible = P.flowers;
  if (ice) ice.visible = !inside && P.snow > 0.5;
}

/* ---------- инициализация ---------- */
export function init(ctx) { G = ctx; window.__hutorSeasons = DBG; }

// разметка материалов define'ами — один раз, до первой компиляции шейдеров
function def(m, key, val = '') { if (m.defines && m.defines[key] === val) return; m.defines = Object.assign({}, m.defines, { [key]: val }); m.needsUpdate = true; }
/* ---------- что снег не трогает ----------
   Подвижное (userData.dyn — поплавок, удочка, пойманная рыба), плавающее (userData.noSnow — кувшинки),
   герои и животные со всем, что у них в руках: снег лежит по мировым координатам и «съезжал» бы с них,
   а волосы и шляпа белели. Во фрагментном шейдере three.js нет USE_SKINNING, поэтому такие материалы
   метятся define'ом NO_SNOW: при постройке, при добавлении (событие childadded) и у персонажа — прямо
   перед первой отрисовкой (до выбора программы). Так подхватываются и те, кто появится позже:
   createCharacter клонирует материалы, spawnAnimal, реквизит в руке, гости. */
const markNS = m => { if (m && m.isMeshStandardMaterial) def(m, 'NO_SNOW'); };
const onQuietAdd = e => quietMats(e.child, markNS, true);
const quietRoots = new WeakSet();
function quietRoot(o) { if (quietRoots.has(o)) return; quietRoots.add(o); o.addEventListener('childadded', onQuietAdd); }
function quietMats(o, fn, on = false) {
  const own = !!(o.userData.dyn || o.userData.noSnow);
  if (own) quietRoot(o);   // то, что добавят в него позже (удочка пересобирается при покупке новой)
  on = on || own || !!o.isSkinnedMesh;
  if (on && o.isMesh) { if (Array.isArray(o.material)) o.material.forEach(fn); else fn(o.material); }
  for (const c of o.children) quietMats(c, fn, on);
}
// персонаж: при первой отрисовке — его материалы, всё, что на нём уже висит, и слушатели на кости и корень
THREE.SkinnedMesh.prototype.onBeforeRender = function (r, sc, cam, geo, m) {
  if (m && m.isMeshStandardMaterial && !(m.defines && m.defines.NO_SNOW === '')) def(m, 'NO_SNOW');   // одно сравнение на вызов
  if (quietRoots.has(this)) return;
  quietRoots.add(this);
  let top = this; while (top.parent && !top.parent.isScene) top = top.parent;
  quietMats(top, markNS, true); quietRoot(top);
  if (this.skeleton) for (const b of this.skeleton.bones) quietRoot(b);   // реквизит ставится в кулак
};
export function build() {
  if (!G || built) return;
  const { scene } = G, seen = new Set();
  let tiles = 0;
  scene.traverse(o => { if (o.isInstancedMesh && o.geometry.attributes.aImp) { const a = o.geometry.attributes.aImp.array; for (let i = 0; i < a.length; i += 3) tiles = Math.max(tiles, a[i] + 1); } });
  const path = pathMaterial();
  const noSnow = new Set(G.soilMat || []);
  quietMats(scene, m => noSnow.add(m));
  scene.addEventListener('childadded', e => { const o = e.child; if (o.userData.dyn || o.userData.noSnow) quietMats(o, markNS); });   // рыба из пруда и прочее подвижное
  // грядки сада (холмики земли) и урожай на грядках — без снега: видно, полито ли
  scene.traverse(o => { if (o.isMesh && PLOTS.some(([x, z]) => Math.abs(o.position.x - x) < 0.01 && Math.abs(o.position.z - z) < 0.01)) [].concat(o.material).forEach(m => noSnow.add(m)); });
  for (const id in G.CROPS) for (const suf of ['_1', '_2', '_3', '_4', '_Crop']) { const t = G.T[G.CROPS[id].model + suf]; if (t) t.obj.traverse(o => { if (o.isMesh) [].concat(o.material).forEach(m => noSnow.add(m)); }); }
  const rule = o => {   // [fix:core] правило вынесено: ещё и для шаблонов паков (ниже)
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m || seen.has(m)) continue; seen.add(m);
      const n = m.name || '';
      if (m.isMeshLambertMaterial && o.geometry.attributes.aImp && tiles) { def(m, 'SEA_IMP', tiles.toFixed(1)); def(m, 'SEA_PINE_TILE', Math.min(3, tiles - 1).toFixed(1)); continue; }
      if (!m.isMeshStandardMaterial) continue;
      if (noSnow.has(m) || /water|pond|ice|glass/i.test(n)) { def(m, 'NO_SNOW'); continue; }
      if (/^Leaves_Pine/.test(n)) def(m, 'SEA_PINE');
      else if (/^Leaves/.test(n)) { def(m, 'SEA_LEAF'); def(m, 'SEA_BLOOM', '1'); if (m.alphaTest > 0) def(m, 'SEA_THIN'); }
      else if (/^Green_Bush$/.test(n)) def(m, 'SEA_LEAF');   // папоротник: желтеет, но не цветёт
      else if (/^(Grass|Green_Grass)$/.test(n) && m.alphaTest > 0) def(m, 'SEA_GRASS');   // редеет через discard — только у травы с вырезом по альфе
      else if (/^Flowers$/.test(n)) flowerMats.push(m);
      if (o.name === 'ground' || o.name === 'groundFar') def(m, 'SEA_GROUND');
      if (m === path) def(m, 'SEA_PATH');
    }
  };
  scene.traverse(rule);
  // [fix:core] шаблоны паков: что ставится позже через make() (бочка с цветами, двор, мастерская), — по тем же правилам
  for (const k in G.T) if (G.T[k] && G.T[k].obj) G.T[k].obj.traverse(rule);
  // урожай (шаблоны ещё не в сцене)
  for (const m of noSnow) if (m.isMeshStandardMaterial) def(m, 'NO_SNOW');
  // деревья сада (шаблоны orchard.js; make() делит с ними материалы): листва цветёт весной, желтеет осенью
  for (const k in TREES) for (const suf of ['_2', '_3', '_4', '_Harvested']) {
    const t = G.T[TREES[k].model + suf]; if (!t) continue;
    t.obj.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m && m.isMeshStandardMaterial && /Green/.test(m.name) && !noSnow.has(m)) { def(m, 'SEA_LEAF'); def(m, 'SEA_BLOOM', k === 'apple' ? '2' : '3'); } });
  }
  clouds = scene.children.find(o => o.isGroup && o.renderOrder === -0.5 && o.children.length && o.children[0].material) || null;
  root = new THREE.Group(); root.name = 'seasons'; scene.add(root);
  bolt = buildBolt(); root.add(bolt);
  ice = buildIce(); scene.add(ice);
  breath.m = buildBreath(); root.add(breath.m);
  rainbow.m = buildRainbow(); root.add(rainbow.m);
  G.post.onQuality(q => buildParticles(q));
  built = true;
  if (G.S) apply(G.S);
}

/* ---------- частицы: снег, лепестки, листопад (всё в шейдере) ---------- */
const PU = { uTime: { value: 0 }, uScale: { value: 800 } };
const COUNTS = {
  high:   { snow: 2600, petal: 240, leaf: 220, bfly: 14 },
  medium: { snow: 1600, petal: 150, leaf: 140, bfly: 10 },
  low:    { snow: 800,  petal: 70,  leaf: 70,  bfly: 6 },
};
const FALL_VS = `uniform float uTime, uScale, uSpeed, uSway, uSize, uOp; uniform vec3 uCam, uBox; uniform vec2 uWind;
attribute float seed; attribute vec3 tint; varying float vA, vR, vF; varying vec3 vC;
void main(){
  float ph = uTime * ( .55 + seed * .9 ) + seed * 40.;
  vec3 p = position;
  p.y -= uTime * uSpeed * ( .7 + seed * .6 );
  p.x += uTime * uWind.x + sin( ph ) * uSway;
  p.z += uTime * uWind.y + cos( ph * .8 ) * uSway;
  p.xz = mod( p.xz - uCam.xz + uBox.xz * .5, uBox.xz ) - uBox.xz * .5 + uCam.xz;
  p.y = mod( p.y, uBox.y ) + .05;
  vec4 mv = modelViewMatrix * vec4( p, 1. );
  float d = -mv.z;
  vA = uOp * smoothstep( .35, 1.6, d ) * ( 1. - smoothstep( uBox.x * .3, uBox.x * .48, length( p.xz - uCam.xz ) ) ) * smoothstep( .05, .5, p.y );
  vC = tint; vR = ph * 1.7 + seed * 6.28; vF = sin( ph * 2.3 );
  gl_PointSize = clamp( uSize * ( .7 + seed * .6 ) * uScale / max( d, .3 ), 1., 40. );
  gl_Position = projectionMatrix * mv;
}`;
const FALL_FS = {
  snow: `uniform vec3 uLight; varying float vA, vR, vF; varying vec3 vC;
    void main(){ float r = length( gl_PointCoord - .5 ); float a = 1. - smoothstep( .18, .5, r ); gl_FragColor = vec4( uLight, a * vA ); }`,
  petal: `uniform vec3 uLight; varying float vA, vR, vF; varying vec3 vC;
    void main(){ vec2 c = gl_PointCoord - .5; float cs = cos( vR ), sn = sin( vR ); c = mat2( cs, -sn, sn, cs ) * c;
      c.x /= max( .22, abs( vF ) ); float r = length( c * vec2( 1., 1.7 ) ); float a = 1. - smoothstep( .3, .42, r );
      gl_FragColor = vec4( vC * uLight, a * vA ); }`,
  leaf: `uniform vec3 uLight; varying float vA, vR, vF; varying vec3 vC;
    void main(){ vec2 c = gl_PointCoord - .5; float cs = cos( vR ), sn = sin( vR ); c = mat2( cs, -sn, sn, cs ) * c;
      c.x /= max( .2, abs( vF ) ); float w = .26 * ( 1. - abs( c.y ) * 1.7 ); float a = ( 1. - smoothstep( w - .03, w + .02, abs( c.x ) ) ) * step( abs( c.y ), .46 );
      float vein = 1. - .25 * ( 1. - smoothstep( .0, .025, abs( c.x ) ) );
      gl_FragColor = vec4( vC * uLight * vein, a * vA ); }`,
};
function fallPoints(kind, n, box, opt) {
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n), c = new Float32Array(n * 3);
  const cols = (opt.cols || ['#ffffff']).map(x => new THREE.Color(x));
  for (let i = 0; i < n; i++) { p.set([Math.random() * box[0], Math.random() * box[1], Math.random() * box[2]], i * 3); s[i] = Math.random(); const k = cols[i % cols.length]; c.set([k.r, k.g, k.b], i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1)); g.setAttribute('tint', new THREE.BufferAttribute(c, 3));
  const u = { uTime: PU.uTime, uScale: PU.uScale, uSpeed: { value: opt.speed }, uSway: { value: opt.sway }, uSize: { value: opt.size }, uOp: { value: 0 },
    uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...box) }, uWind: { value: new THREE.Vector2(...opt.wind) }, uLight: { value: new THREE.Color(1, 1, 1) } };
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: FALL_VS, fragmentShader: FALL_FS[kind], transparent: true, depthWrite: false }));
  m.frustumCulled = false; m.renderOrder = 5; m.visible = false; root.add(m);
  return { m, u };
}
const fx = { snow: null, petal: null, leaf: null, bfly: null };
function buildParticles(q) {
  if (!root || q === quality) return;
  quality = q;
  for (const k in fx) if (fx[k]) { root.remove(fx[k].m); fx[k].m.geometry.dispose(); fx[k].m.material.dispose(); fx[k] = null; }
  const C = COUNTS[q] || COUNTS.medium, k = G.isTouch ? 0.7 : 1;
  fx.snow = fallPoints('snow', Math.round(C.snow * k), [36, 16, 36], { speed: 1.05, sway: 0.35, size: 0.09, wind: [0.35, 0.12] });
  fx.petal = fallPoints('petal', Math.round(C.petal * k), [30, 8, 30], { speed: 0.32, sway: 0.65, size: 0.075, wind: [0.28, 0.1], cols: ['#ffd1dc', '#ffffff', '#ffc0d0', '#fff0f4', '#f7a8c0'] });
  fx.leaf = fallPoints('leaf', Math.round(C.leaf * k), [32, 10, 32], { speed: 0.55, sway: 0.9, size: 0.13, wind: [0.4, 0.15], cols: ['#e0a128', '#d0701f', '#b8401a', '#e8c040', '#a8501c', '#c98a2a'] });
  fx.bfly = buildButterflies(Math.round(C.bfly * k));
}
// летние бабочки — как в ambient.js, но ярче и больше
function buildButterflies(n) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.05, -0.12, 0, 0.08, -0.1, 0, -0.06, 0, 0, -0.03, 0, 0, 0.05, 0.12, 0, 0.08, 0.1, 0, -0.06, 0, 0, -0.03], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]); geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = PU.uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph = uTime * 15. + float( gl_InstanceID ) * 2.7; float fl = sin( ph ) * .9 + .25;
      float side = sign( transformed.x ); float ax = abs( transformed.x );
      transformed.y = ax * sin( fl ); transformed.x = side * ax * cos( fl );`);
  };
  mat.customProgramCacheKey = () => 'sea-butterfly';
  const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.visible = false;
  const cols = ['#3d7fe0', '#f0b81e', '#e8642a', '#f4f0e2', '#9b5fd6', '#f28fb0', '#63c4e8'].map(c => new THREE.Color(c));
  const B = [];
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = rand(3, 26); B.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, h: Math.random() * 6.28, sp: rand(0.7, 1.3), t: Math.random() * 10 }); im.setColorAt(i, cols[i % cols.length]); }
  root.add(im);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), Pp = new THREE.Vector3();
  M.makeScale(1e-4, 1e-4, 1e-4); for (let i = 0; i < n; i++) im.setMatrixAt(i, M);   // до первого полёта не видны (кадр прогрева шейдеров)
  function update(dt, on) {
    im.visible = on > 0.02; if (!im.visible) return;
    for (let i = 0; i < n; i++) {
      const b = B[i]; b.t += dt;
      b.h += (Math.sin(b.t * 0.8 + i) * 1.5 + Math.sin(b.t * 2.1 + i * 3) * 0.9) * dt;
      if (Math.hypot(b.x, b.z) > 27) b.h = Math.atan2(-b.x, -b.z) + Math.sin(b.t) * 0.5;
      b.x += Math.sin(b.h) * b.sp * dt; b.z += Math.cos(b.h) * b.sp * dt;
      const y = 0.6 + Math.sin(b.t * 1.5 + i) * 0.4 + Math.abs(Math.sin(b.t * 5.5 + i)) * 0.14;
      E.set(0.25, b.h, Math.sin(b.t * 3 + i) * 0.2);
      M.compose(Pp.set(b.x, y, b.z), Q.setFromEuler(E), S.setScalar(on * 0.9 + 1e-4)); im.setMatrixAt(i, M);
    }
    im.instanceMatrix.needsUpdate = true;
  }
  return { m: im, update };
}

/* ---------- пар изо рта на морозе: маленькое облачко раз в пару секунд ---------- */
const breath = { m: null, N: 24, age: null, vel: null, t: 1, head: 0, eye: new THREE.Vector3() };
function buildBreath() {
  const n = breath.N, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(n), 1));
  breath.age = new Float32Array(n).fill(9); breath.vel = new Float32Array(n * 3);
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uScale: PU.uScale, uCol: { value: new THREE.Color(1, 1, 1) } }, transparent: true, depthWrite: false,
    vertexShader: 'uniform float uScale; attribute float alpha; varying float vA; void main(){ vec4 mv = modelViewMatrix * vec4( position, 1. ); vA = alpha; gl_PointSize = clamp( ( .1 + ( 1. - alpha ) * .22 ) * uScale / max( -mv.z, .2 ), 1., 90. ); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; varying float vA; void main(){ float r = length( gl_PointCoord - .5 ); float a = 1. - smoothstep( .05, .5, r ); gl_FragColor = vec4( uCol, a * a * vA * .32 ); }',
  }));
  m.frustumCulled = false; m.renderOrder = 6; m.visible = false;
  return m;
}
function updateBreath(dt, on, light) {
  const b = breath, m = b.m; if (!m) return;
  const pos = m.geometry.attributes.position.array, al = m.geometry.attributes.alpha.array;
  b.t -= dt;
  if (on && b.t <= 0 && G.P) {
    b.t = rand(2.4, 3.6);
    const e = eyePosition(b.eye), yaw = G.P.g.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (G.camera.position.distanceTo(e) < 0.8) return;   // от первого лица облачко было бы прямо в камере
    for (let k = 0; k < 6; k++) {
      const i = b.head; b.head = (b.head + 1) % b.N;
      pos[i * 3] = e.x + fx * 0.06; pos[i * 3 + 1] = e.y - 0.13; pos[i * 3 + 2] = e.z + fz * 0.06;
      b.vel[i * 3] = fx * rand(0.35, 0.6) + rand(-0.05, 0.05); b.vel[i * 3 + 1] = rand(0.02, 0.12); b.vel[i * 3 + 2] = fz * rand(0.35, 0.6) + rand(-0.05, 0.05);
      b.age[i] = -k * 0.05;
    }
  }
  let live = 0;
  for (let i = 0; i < b.N; i++) {
    const a = b.age[i] += dt; if (a > 1.3) { al[i] = 0; continue; }
    if (a < 0) { al[i] = 0; live++; continue; }
    const d = Math.exp(-dt * 2.2); b.vel[i * 3] *= d; b.vel[i * 3 + 1] = b.vel[i * 3 + 1] * d + dt * 0.05; b.vel[i * 3 + 2] *= d;
    pos[i * 3] += b.vel[i * 3] * dt; pos[i * 3 + 1] += b.vel[i * 3 + 1] * dt; pos[i * 3 + 2] += b.vel[i * 3 + 2] * dt;
    al[i] = Math.min(1, a / 0.12) * (1 - a / 1.3); live++;
  }
  m.visible = live > 0;
  if (m.visible) { m.geometry.attributes.position.needsUpdate = m.geometry.attributes.alpha.needsUpdate = true; m.material.uniforms.uCol.value.copy(light); }
}

/* ---------- забереги: лёд кольцом у берегов пруда, середина открыта ---------- */
function buildIce() {
  const SEG = 96, pos = [], uv = [], idx = [];
  for (let i = 0; i <= SEG; i++) {
    const a = i / SEG * Math.PI * 2, R = pondR(a), rin = iceIn(a);   // [fix:content] тот же край, что у уток (ducks.js)
    pos.push(Math.cos(a) * rin, 0, Math.sin(a) * rin, Math.cos(a) * (R + 0.05), 0, Math.sin(a) * (R + 0.05)); uv.push(i / SEG, 0, i / SEG, 1);
    if (i < SEG) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setIndex(idx);
  // светлее у берега, к воде — тоньше и прозрачнее (по uv.y через карту прозрачности)
  const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 64, 0, 0);
  gr.addColorStop(0, '#2a2a2a'); gr.addColorStop(0.18, '#9a9a9a'); gr.addColorStop(0.6, '#e8e8e8'); gr.addColorStop(1, '#ffffff'); x.fillStyle = gr; x.fillRect(0, 0, 4, 64);
  const am = new THREE.CanvasTexture(c);
  const mat = new THREE.MeshStandardMaterial({ name: 'Ice', color: '#dbe8f1', roughness: 0.22, metalness: 0, transparent: true, opacity: 0.92, alphaMap: am, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  def(mat, 'NO_SNOW');
  const m = new THREE.Mesh(g, mat); m.position.set(POND.x, 0.118, POND.z); m.renderOrder = 2; m.visible = false; m.receiveShadow = true; m.name = 'pondIce';
  return m;
}

/* ---------- радуга: кольцо вокруг точки против солнца, цвет по углу (42°) ---------- */
const rainbow = { m: null, D: 180, c: new THREE.Vector3() };
function buildRainbow() {
  const D = rainbow.D, r = a => D * Math.tan(THREE.MathUtils.degToRad(a));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uC: { value: rainbow.c }, uOp: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4( position, 1. ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 uC; uniform float uOp; varying vec3 vW;
      vec3 hue( float h ){ return clamp( abs( mod( h * 6. + vec3( 0., 4., 2. ), 6. ) - 3. ) - 1., 0., 1. ); }
      void main(){
        vec3 d = normalize( vW - cameraPosition );
        float a = degrees( acos( clamp( dot( d, uC ), -1., 1. ) ) );
        float t = ( a - 40.3 ) / 2.4;            // основная дуга: внутри фиолетовый, снаружи красный
        vec3 c = hue( .78 * ( 1. - clamp( t, 0., 1. ) ) ) * smoothstep( 0., .16, t ) * smoothstep( 1., .8, t );
        float t2 = ( 53.8 - a ) / 3.4;           // вторая, бледная, цвета наоборот
        c += hue( .78 * ( 1. - clamp( t2, 0., 1. ) ) ) * smoothstep( 0., .16, t2 ) * smoothstep( 1., .8, t2 ) * .28;
        c += vec3( .9, .95, 1. ) * .045 * smoothstep( 40.6, 33., a );   // под дугой небо чуть светлее
        c *= smoothstep( -.01, .05, d.y ) * ( .6 + .4 * smoothstep( .0, .3, d.y ) );
        gl_FragColor = vec4( c * uOp, 1. );
      }`,
  });
  const m = new THREE.Mesh(new THREE.RingGeometry(r(33), r(55.5), 160, 1), mat);
  m.frustumCulled = false; m.renderOrder = 1; m.visible = false;
  return m;
}

/* ---------- молния: ломаная лента, видна доли секунды ---------- */
function boltGeometry() {
  const pos = [], idx = [];
  const ribbon = (pts, w) => {
    const b = pos.length / 3;
    pts.forEach(([x, y], i) => { const k = 1 - i / pts.length * 0.6; pos.push(x - w * k, y, 0, x + w * k, y, 0); if (i) { const a = b + (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
  };
  const main = []; let x = 0;
  for (let y = 1; y >= -0.001; y -= 1 / 22) { main.push([x, y]); x += rand(-0.035, 0.035); }
  ribbon(main, 0.008);
  for (let b = 0; b < 2; b++) {
    const s = main[4 + (Math.random() * 10 | 0)], br = [[s[0], s[1]]]; let bx = s[0], by = s[1]; const dir = Math.random() < 0.5 ? -1 : 1;
    for (let i = 0; i < 7; i++) { bx += dir * rand(0.01, 0.04); by -= rand(0.02, 0.04); br.push([bx, by]); }
    ribbon(br, 0.003);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
}
function buildBolt() {
  const m = new THREE.Mesh(boltGeometry(), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.5, 4.6), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }));
  m.userData.geos = [m.geometry, boltGeometry(), boltGeometry(), boltGeometry()];
  m.frustumCulled = false; m.visible = false; m.renderOrder = 2;
  return m;
}
const _v = new THREE.Vector3();
function strike(near) {
  const cam = G.camera; cam.getWorldDirection(_v);
  const yaw = Math.atan2(_v.x, _v.z) + rand(-1.0, 1.0), dist = near ? rand(110, 170) : rand(230, 380);
  const x = cam.position.x + Math.sin(yaw) * dist, z = cam.position.z + Math.cos(yaw) * dist, y0 = heightAt(x, z) - 2, top = 150;
  // вспышка: двойная-тройная, как у настоящей молнии
  const a = near ? 1 : 0.5;
  pulses.push({ t: 0, a }, { t: 0.08, a: a * 0.35 }, { t: 0.16, a: a * 0.85 }); if (Math.random() < 0.5) pulses.push({ t: 0.32, a: a * 0.45 });
  if (near || Math.random() < 0.5) {
    const g = bolt.userData.geos; bolt.geometry = g[Math.random() * g.length | 0];
    bolt.position.set(x, y0, z); bolt.scale.set((top - y0) * (Math.random() < 0.5 ? 1 : -1), top - y0, 1);
    bolt.rotation.set(0, Math.atan2(cam.position.x - x, cam.position.z - z), 0); boltT = 0.42;
  }
  // гром с задержкой: свет быстрее звука
  thunderAt(x, z, near, near ? rand(0.4, 1.4) : rand(2.2, 5));
}
function synthThunder(near) {
  const ac = getCtx(); if (!ac) return null;
  const sr = 16000, dur = near ? 6.5 : 5.2, n = Math.floor(sr * dur), STEP = 64;   // гром низкий — 16 кГц хватает
  const buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
  const bumps = near ? [{ t: 0, a: 1, at: 0.004, dc: 0.4 }] : [];
  const k = near ? 7 : 5;
  for (let i = 0; i < k; i++) bumps.push({ t: (near ? 0.12 : 0) + Math.random() * (near ? 2.4 : 2.8), a: rand(0.35, 1) * (1 - i / (k + 3)), at: rand(0.05, 0.3), dc: rand(0.5, 1.5) });
  let l1 = 0, l2 = 0, l3 = 0, br = 0, peak = 0, env = 0, a = 0.1;
  for (let i = 0; i < n; i++) {
    if (i % STEP === 0) {   // огибающая и срез фильтра — раз в 64 отсчёта (дёшево)
      const t = i / sr; env = 0;
      for (const b of bumps) { const x = t - b.t; if (x > 0) env += b.a * (1 - Math.exp(-x / b.at)) * Math.exp(-x / b.dc); }
      const fc = near ? 85 + 1700 * Math.exp(-t / 0.12) + 170 * Math.exp(-t / 1.3) : 65 + 230 * Math.exp(-t / 0.9);
      a = 1 - Math.exp(-2 * Math.PI * fc / sr);
    }
    const w = Math.random() * 2 - 1;
    l1 += (w - l1) * a; l2 += (l1 - l2) * a; l3 += (l2 - l3) * a;   // 18 дБ/окт: раскат
    br = br * 0.996 + w * 0.04;                                       // глухой бас
    const t = i / sr, crack = near && t < 0.3 ? w * Math.exp(-t / 0.035) * 0.55 : 0;   // треск у близкой
    const v = (l3 * 4 + br * 0.8) * env + crack;
    d[i] = v; const av = v < 0 ? -v : v; if (av > peak) peak = av;
  }
  const g = 0.9 / (peak || 1), fade = Math.floor(sr * 0.5);
  for (let i = 0; i < n; i++) d[i] *= g * (i > n - fade ? (n - i) / fade : 1);
  return buf;
}
// раскаты готовим заранее, в простое, пока гроза только надвигается (синтез одного ~10–20 мс)
let warming = false;
function warmThunder() {
  if (warming || (thunder.near.length >= 3 && thunder.far.length >= 3) || !getCtx()) return;
  warming = true;
  const idle = window.requestIdleCallback || (f => setTimeout(f, 120));
  idle(() => { warming = false; const near = thunder.near.length <= thunder.far.length; const b = synthThunder(near); if (b) (near ? thunder.near : thunder.far).push(b); }, { timeout: 2000 });
}
function thunderAt(x, z, near, delay) {
  const list = near ? thunder.near : thunder.far;
  let buf = list.length ? list[Math.random() * list.length | 0] : null;
  if (!buf) { buf = synthThunder(near); if (!buf) return; list.push(buf); }
  playBuffer(buf, near ? 0.95 : 0.6, { x, y: 40, z, ref: 400, bus: 'amb', delay, rate: rand(0.85, 1.08) });
}

/* ---------- погода: ход дня ---------- */
function weatherTick(S) {
  const w = S.wx; if (!w) return;
  if (w.st === 0 && S.min >= w.at && w.k !== 'clear') {
    w.st = 1;
    const late = (S.min - w.at) / G.MIN_PER_SEC;
    if (w.k === 'rain' || w.k === 'storm') {
      S.rain = Math.max(0, w.len - late);
      if (S.rain > 0) G.toast(w.k === 'storm' ? 'Гроза! Дождь сам польёт грядки' : 'Пошёл дождь — он сам польёт грядки');
    } else if (w.k === 'snow' && S.min < endMin(w)) G.toast(w.first ? 'Выпал первый снег' : 'Пошёл снег');
  }
  if (w.st === 1) {
    if ((w.k === 'rain' || w.k === 'storm') && !(S.rain > 0)) {
      w.st = 2; stormEnd = S.min;
      const h = (S.min / 60) % 24;
      if (h > 7.3 && h < 18.6 && Math.random() < 0.8) { w.rb = 1; rainbowAt = S.min; setTimeout(() => G.toast('После дождя — радуга!'), 2500); }   // [fix:coop] w.rb: радугу решает хозяин — видят все
    }
    if ((w.k === 'snow' || w.k === 'fog') && S.min >= endMin(w)) w.st = 2;
  }
}
// [fix:coop] гость: S.wx приходит от хозяина. Здесь — только вид: подсказки, конец грозы (stormEnd) и радуга по w.rb; при смене дня — сброс, как в newDay
const fol = { day: -1, k: '', st: -1 };
function weatherFollow(S) {
  const w = S.wx; if (!w) return;
  if (fol.day !== S.day || fol.k !== w.k) {
    if (fol.day >= 0 && fol.day !== S.day) { lastMin = null; rainbowAt = -1e9; stormEnd = -1e9; fogToast = stormToast = false; paramT = 0; }
    fol.day = S.day; fol.k = w.k; fol.st = w.st; return;
  }
  if (w.st === fol.st) return;
  const was = fol.st; fol.st = w.st;
  const wet = w.k === 'rain' || w.k === 'storm';
  if (was === 0 && w.st === 1) { if (wet) G.toast(w.k === 'storm' ? 'Гроза! Дождь сам польёт грядки' : 'Пошёл дождь — он сам польёт грядки'); else if (w.k === 'snow') G.toast(w.first ? 'Выпал первый снег' : 'Пошёл снег'); }
  if (w.st === 2 && wet) { stormEnd = S.min; if (w.rb) { rainbowAt = S.min; setTimeout(() => G.toast('После дождя — радуга!'), 2500); } }
}
// [fix:coop] проверка пришедшего по сети (coop.js): вид погоды — только известный, сама погода — запись
export function validRemote(p, v) {
  if (p.length === 1) return !!v && typeof v === 'object' && !Array.isArray(v);
  if (p.length === 2 && p[1] === 'k') return WXK.includes(v);
  return true;
}
function weatherK(S) {
  const w = S.wx, m = S.min;
  W.storm = W.snow = W.fog = 0;
  if (!w) return;
  if (w.k === 'storm') {
    if (w.st === 0) W.storm = sm(w.at - 40, w.at, m);          // за 40 минут небо темнеет
    else if (w.st === 1 && S.rain > 0) W.storm = 1;
    else W.storm = 1 - sm(stormEnd, stormEnd + 35, m);
  }
  if (w.k === 'snow' && m >= w.at - 30) { const e = endMin(w); W.snow = w.i * sm(w.at - 30, w.at + 15, m) * (1 - sm(e - 20, e + 10, m)); }
  if (w.k === 'fog') { const e = endMin(w); W.fog = w.i * (1 - sm(e - 110, e, m)); }
}

/* ---------- кадр (после updateStyle и ambient) ---------- */
const C = {
  storm: new THREE.Color('#353d48'), snowSky: new THREE.Color('#c7cfd8'), fogSky: new THREE.Color('#d2d8d9'),
  flash: new THREE.Color('#dfe6ff'), bounce: new THREE.Color('#b9c4cf'), cloudGrey: new THREE.Color(0.55, 0.58, 0.62),
  winterTop: new THREE.Color('#7fa6cf'), autumnHor: new THREE.Color('#f1d6a8'), nightLight: new THREE.Color(0.2, 0.25, 0.38),
};
const tmp = new THREE.Color(), tmp2 = new THREE.Color(), GAIN = new THREE.Vector3();
// оттенок кадра по сезону: [насыщенность, усиление R, G, B]
const GRADE = [[1.04, 1.0, 1.01, 0.985], [1, 1, 1, 1], [1.06, 1.04, 0.995, 0.93], [0.9, 0.97, 1.0, 1.05]];
const LEAF_K = [0.35, 0.6, 1, 0];   // листья с деревьев (ambient.js) по сезону
const RAIN_GREY = new THREE.Color(0.55, 0.58, 0.6);   // как серые облака в дождь (world.js)
// Первый кадр: всё сезонное (снег, лепестки, листопад, бабочки, пар, лёд, молния, радуга) рисуется
// невидимым, чтобы шейдеры собрались сразу при загрузке, а не подвисанием при первом снеге или молнии
let warm = 0;
function warmUp(on) {
  const list = [bolt, rainbow.m, breath.m, ice];
  for (const k in fx) if (fx[k]) list.push(fx[k].m);
  if (on) {
    root.visible = true; for (const o of list) if (o) o.visible = true;
    ice.material.opacity = 0; bolt.material.opacity = 0; rainbow.m.material.uniforms.uOp.value = 0;
    for (const k in fx) if (fx[k] && fx[k].u) fx[k].u.uOp.value = 0;
  } else ice.material.opacity = 0.92;
}
export function frame(dt, env, menu) {
  if (!built || !G.S) return;
  if (warm === 1) { warm = 2; warmUp(false); }
  frameBody(dt, env, menu);
  if (warm === 0) { warm = 1; warmUp(true); }
}
function frameBody(dt, env, menu) {
  const S = G.S; if (!S.wx || S.seaD0 == null) apply(S);
  timeAcc += dt; PU.uTime.value += dt; PU.uScale.value = G.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(G.camera.fov) / 2));
  const play = !menu && (G.mode === 'play' || keepRunning(G.mode)), inside = !!env.inside, day = env.dayF ?? 1;   // [fix:coop] в игре вместе пауза погоду не останавливает
  if (play) { if (isGuest()) weatherFollow(S); else weatherTick(S); }   // [fix:coop] погоду дня решает хозяин
  paramT -= dt;
  if (paramT <= 0 || S.day !== lastDay) { paramT = 0.25; lastDay = S.day; computeParams(S); updateHud(S); }
  if (play) weatherK(S); else { W.storm = 0; W.fog = 0; W.snow = P.s === 3 ? 0.35 : 0; }
  pushUniforms(inside);
  root.visible = !inside;
  const rainK = env.rainK || 0, dry = 1 - Math.min(1, rainK / RAIN_K);
  // ambient.js: светлячки, бабочки, пылинки, листья — по сезону и погоде (читает в следующем кадре)
  const s = P.s, t = P.t;
  env.season = s; env.snow = P.snow;
  env.leafK = LEAF_K[s];
  env.bugK = s === 3 ? 0 : s === 2 ? 1 - sm(3.2, 3.8, t) : 1;   // осенью бабочки и светлячки пропадают за несколько часов, не разом
  env.dustK = 1 - Math.max(W.snow, W.fog, W.storm);
  const oc = Math.max(W.storm * 0.9, W.snow, W.fog);   // пасмурно: солнце, луна, звёзды прячутся
  env.ocK = oc;   // game.js в следующем кадре плавно смешивает цвет кадра с «пасмурным» (post.setEnv, вес rain)
  if (inside) { if (windLoop) { setLoop('seaWind', null); windLoop = false; } return; }

  /* небо, туман, свет: погода и сезон поверх updateLight */
  const sky = G.skyU, top = sky.top.value, hor = sky.hor.value;
  if (s === 3) top.lerp(C.winterTop, 0.18 * day * (1 - rainK));
  if (s === 2) hor.lerp(C.autumnHor, 0.1 * day * (1 - rainK));
  const k1 = 0.3 + 0.7 * day;
  if (W.storm > 0) { tmp.copy(C.storm).multiplyScalar(k1); top.lerp(tmp, W.storm * 0.6); hor.lerp(tmp, W.storm * 0.55); }
  if (W.snow > 0) { tmp.copy(C.snowSky).multiplyScalar(k1); top.lerp(tmp, W.snow * 0.75); hor.lerp(tmp, W.snow * 0.7); }
  if (W.fog > 0) { tmp.copy(C.fogSky).multiplyScalar(0.25 + 0.75 * day); top.lerp(tmp, W.fog * 0.85); hor.lerp(tmp, W.fog * 0.9); }
  // молния
  for (let i = pulses.length - 1; i >= 0; i--) { pulses[i].t -= dt; if (pulses[i].t <= 0) { flash = Math.max(flash, pulses[i].a); pulses.splice(i, 1); } }
  flash *= Math.exp(-dt * 13);
  if (flash > 0.01) { tmp.copy(C.flash).multiplyScalar(0.6 + 0.4 * day); top.lerp(tmp, flash * 0.75); hor.lerp(tmp, flash * 0.6); }
  boltT -= dt; bolt.visible = boltT > 0; if (bolt.visible) bolt.material.opacity = Math.min(1, flash * 1.6 + 0.15);
  const fog = G.scene.fog;
  fog.color.copy(hor); env.hor.copy(hor);
  if (W.storm > 0) { fog.near = lerp(fog.near, 10, W.storm); fog.far = lerp(fog.far, 140, W.storm); }
  if (W.snow > 0) { fog.near = lerp(fog.near, 6, W.snow); fog.far = lerp(fog.far, 115, W.snow); }
  if (W.fog > 0) { fog.near = lerp(fog.near, 2, W.fog); fog.far = lerp(fog.far, 58, W.fog); }
  if (oc > 0) {
    sky.sunCol.value.multiplyScalar(1 - oc); sky.uGold.value *= 1 - oc; sky.uMoon.value *= 1 - oc;
    G.stars.material.opacity *= 1 - oc;
    G.sun.intensity *= (1 - 0.5 * W.storm) * (1 - 0.6 * W.snow) * (1 - 0.65 * W.fog);
  }
  if (W.fog > 0) { GROUND_FOG.x = Math.max(GROUND_FOG.x, W.fog * 0.85); GROUND_FOG.y = Math.max(GROUND_FOG.y, 2 + W.fog * 1.5); }
  G.hemi.intensity *= 1 - 0.15 * W.storm;
  G.hemi.intensity += flash * 2.6;
  if (P.snow > 0) { tmp2.copy(C.bounce).multiplyScalar(G.hemi.color.r * 0.3 + G.hemi.color.g * 0.59 + G.hemi.color.b * 0.11); G.hemi.groundColor.lerp(tmp2, P.snow * 0.55); }   // снег подсвечивает снизу
  G.renderer.toneMappingExposure *= 1 - 0.09 * P.snow;
  G.renderer.toneMappingExposure += flash * 0.25;
  // облака: в грозу тёмные, в снег и туман почти не видны
  if (clouds) {
    const cm = clouds.children[0].material;
    if (!env.rain && rainK > 0) { tmp.copy(RAIN_GREY).multiplyScalar(0.4 + 0.6 * day); cm.color.lerp(tmp, 0.7 * rainK / RAIN_K); }   // до и после дождя облака сереют плавно
    if (W.storm > 0) { tmp.copy(C.cloudGrey).multiplyScalar(0.35 + 0.5 * day); cm.color.lerp(tmp, W.storm * 0.8); }
    cm.opacity *= 1 - Math.max(W.snow, W.fog) * 0.85;
    if (flash > 0.01) cm.color.lerp(C.flash, flash * 0.5);
  }
  // кадр в целом: пасмурные дни серее (вес env.ocK — в post.setEnv из game.js), сезонный оттенок
  const FU = G.post.tune && G.post.tune.FU;
  if (FU) {
    const gr = GRADE[s], pg = GRADE[(s + 3) % 4], k = sm(0, 1, t);   // новый сезон проявляется за первый день
    FU.uSat.value *= lerp(pg[0], gr[0], k);
    FU.uGain.value.multiply(GAIN.set(lerp(pg[1], gr[1], k), lerp(pg[2], gr[2], k), lerp(pg[3], gr[3], k)));
  }

  /* частицы */
  const focus = G.camera.position, lightK = day;   // коробка частиц — вокруг камеры
  tmp.copy(C.nightLight).lerp(tmp2.setRGB(1, 1, 1), lightK);
  const snowOp = Math.max(W.snow, 0) * (menu ? 0.6 : 1);
  setFx(fx.snow, snowOp, focus, tmp);
  setFx(fx.petal, P.lBloom * dry * (1 - W.storm) * 0.9 * (s === 0 ? 1 : 0), focus, tmp);
  setFx(fx.leaf, s === 2 ? sm(0.3, 1.5, t) * (0.65 + 0.35 * dry) : 0, focus, tmp);
  updateBreath(dt, play && (s === 3 || P.snow > 0.1), tmp);   // мороз: видно дыхание
  if (fx.bfly) fx.bfly.update(dt, (s === 1 ? 1 : s === 0 ? sm(1.5, 3, t) * 0.8 : 0) * dry * sm(0.6, 0.95, day) * (1 - (env.golden || 0) * 0.6) * (1 - oc));
  // ветер в снегопад и грозу
  const wantWind = play && (W.snow > 0.3 || W.storm > 0.5);
  if (wantWind !== windLoop) { setLoop('seaWind', wantWind ? 'amb_wind' : null, { vol: 0.45 }); windLoop = wantWind; }
  if (!play) { rainbow.m.visible = false; return; }

  /* гроза: молнии и раскаты */
  if (S.wx.k === 'storm' && S.wx.st < 2 && S.min > S.wx.at - 120) warmThunder();
  if (W.storm > 0.25) {
    if (S.rain > 0) { strikeT -= dt; if (strikeT <= 0) { strikeT = rand(6, 15); strike(Math.random() < 0.4); } }
    else { rumbleT -= dt; if (rumbleT <= 0) { rumbleT = rand(9, 17); pulses.push({ t: 0, a: 0.22 }); const a = Math.random() * 6.28; thunderAt(focus.x + Math.cos(a) * 600, focus.z + Math.sin(a) * 600, false, rand(2, 4.5)); } }
    if (!stormToast && S.wx.st === 0) { stormToast = true; G.toast('Надвигается гроза…'); }
  }
  /* радуга */
  const rb = S.min - rainbowAt, rbOp = sm(0, 14, rb) * (1 - sm(70, 100, rb)) * day;
  rainbow.m.visible = rbOp > 0.01 && !!env.sunDir;
  if (rainbow.m.visible) {
    const sd = env.sunDir, e = clamp(Math.asin(clamp(sd.y, -1, 1)), 0.05, 0.42), hl = Math.hypot(sd.x, sd.z) || 1;
    rainbow.c.set(-sd.x / hl * Math.cos(e), -Math.sin(e), -sd.z / hl * Math.cos(e));
    rainbow.m.material.uniforms.uOp.value = rbOp * 0.55;
    rainbow.m.position.copy(G.camera.position).addScaledVector(rainbow.c, rainbow.D); rainbow.m.lookAt(G.camera.position);
  }
  if (W.fog > 0.1) fogToast = true;
  else if (fogToast && S.wx.k === 'fog') { fogToast = false; G.toast('Туман рассеялся'); }
}
function setFx(o, op, focus, light) {
  if (!o) return;
  o.m.visible = op > 0.01; if (!o.m.visible) return;
  o.u.uOp.value = op; o.u.uCam.value.copy(focus); o.u.uLight.value.copy(light);
}

/* ---------- карточка часов: сезон и погода ---------- */
function updateHud(S) {
  const el = document.getElementById('season'); if (!el) return;
  const y = yearPos(S), se = SEASONS[y.s], w = S.wx || { k: 'clear' };
  const now = W.storm > 0.5 ? 'storm' : W.snow > 0.3 ? 'snow' : W.fog > 0.3 ? 'fog' : S.rain > 0 ? 'rain' : '';
  const key = se.id + now + y.d;
  if (key === hudKey) return; hudKey = key;
  el.style.color = se.color;
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[se.id]}</svg><b>${se.name}${now ? ' · ' + WX_NOW[now] : ''} ·</b>`;
  el.title = `${se.name}, ${y.d + 1}-й день из ${SEASON_LEN}. Сегодня: ${wxText(w, y.s)}. Завтра: ${S.wxNext ? WX_SHORT[S.wxNext.k] : '—'}.`;
}

/* ---------- отладка из консоли ---------- */
const DBG = {
  get P() { return { ...P }; }, W, get uniforms() { return { sea: U_SEA.toArray(), leaf: U_LEAF.toArray(), grass: U_GRASS.toArray() }; },
  season: () => season(),
  // перейти в сезон s (0…3), на день d сезона
  setSeason(s, d = 2) { const S = G.S; S.seaD0 = S.day - (s * SEASON_LEN + d); paramT = 0; lastDay = -1; computeParams(S); pushUniforms(false); return season(); },
  // погода прямо сейчас: 'clear' | 'rain' | 'storm' | 'fog' | 'snow'
  setWeather(k, opt = {}) {
    const S = G.S, at = opt.at ?? S.min - 1, len = opt.len ?? 120;
    S.wx = { k, s: yearPos(S).s, at, len, i: opt.i ?? 1, st: 0 }; S.rain = 0; stormEnd = -1e9; rainbowAt = -1e9;
    if (k === 'clear') S.wx.st = 2;
    weatherTick(S); return S.wx;
  },
  rainbow() { rainbowAt = G.S.min - 20; },
  strike(near = true) { strike(near); },
  thunder: () => ({ near: thunder.near.length, far: thunder.far.length }),
  get fx() { return Object.fromEntries(Object.entries(fx).map(([k, v]) => [k, v ? { visible: v.m.visible, n: v.m.geometry.attributes.position ? v.m.geometry.attributes.position.count : v.m.count } : null])); },
  get rainbowVisible() { return !!(rainbow.m && rainbow.m.visible); },
  roll: (s, d) => roll({ s, d }),
  morningNote: () => morningNote(),
};
