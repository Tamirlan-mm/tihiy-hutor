import * as THREE from 'three';

/* =================================================================
   Единый стиль мира: одинаковые правила для моделей Quaternius,
   текстурной «Stylized Nature» и процедурных вещей.
   - мягкий контровой свет неба по краям всех объектов (общий чанк шейдера);
   - низовой туман: утром ложится в низины и на поляну, к 9:00 тает;
   - проход по материалам: без «пластика» (шероховатость, без металла),
     слишком кислотные плоские цвета приглушаются;
   - окна домов светятся тёплым ночью.
   Модуль подключается до первого кадра: правит ShaderChunk и ShaderLib.
   ================================================================= */

// общий для всех материалов вектор: x — сила низового тумана, y — высота слоя (м), z — уровень земли, w — время
// (clone возвращает его же, поэтому все материалы держат одну и ту же ссылку)
export const GROUND_FOG = new THREE.Vector4(0, 1.8, 0, 0);
GROUND_FOG.clone = () => GROUND_FOG;
const RIM = new THREE.Vector4(0.3, 0, 0, 0);   // x — сила контрового света неба
RIM.clone = () => RIM;
// то, что вплотную к камере (крона, стена), растворяется сеткой точек, чтобы не закрывать героя: x — радиус, y — где исчезает полностью
export const NEAR_FADE = new THREE.Vector4(0, 0, 0, 0);
NEAR_FADE.clone = () => NEAR_FADE;

THREE.UniformsLib.fog.uGroundFog = { value: GROUND_FOG };
THREE.UniformsLib.fog.uNearFade = { value: NEAR_FADE };
for (const k in THREE.ShaderLib) {
  const u = THREE.ShaderLib[k].uniforms;
  if (u && u.fogColor) { u.uGroundFog = { value: GROUND_FOG }; u.uNearFade = { value: NEAR_FADE }; }
  if (u && u.hemisphereLights) u.uRim = { value: RIM };
}

THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying vec3 vFogW;\n#endif';
// расстояние до камеры (не глубина — см. world.js) и мировая позиция для низового тумана
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
	vFogDepth = length( mvPosition.xyz );
	vFogW = cameraPosition + vec3( dot( viewMatrix[0].xyz, mvPosition.xyz ), dot( viewMatrix[1].xyz, mvPosition.xyz ), dot( viewMatrix[2].xyz, mvPosition.xyz ) );
#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
	uniform vec3 fogColor;
	uniform vec4 uGroundFog;
	uniform vec4 uNearFade;
	varying float vFogDepth;
	varying vec3 vFogW;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	float gfHash( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * .1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
	float gfNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f );
		return mix( mix( gfHash( i ), gfHash( i + vec2( 1., 0. ) ), f.x ), mix( gfHash( i + vec2( 0., 1. ) ), gfHash( i + vec2( 1., 1. ) ), f.x ), f.y ); }
#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
	if ( uNearFade.x > 0. && vFogDepth < uNearFade.x ) {
		float nfT = clamp( ( vFogDepth - uNearFade.y ) / ( uNearFade.x - uNearFade.y ), 0., 1. );
		float nfN = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
		if ( nfN > nfT ) discard;
	}
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	if ( uGroundFog.x > 0.001 ) {
		vec2 q = vFogW.xz * .045 + vec2( uGroundFog.w * .018, uGroundFog.w * .007 );
		float nz = gfNoise( q );
		float hgt = max( vFogW.y - uGroundFog.z, 0. ) / ( uGroundFog.y * ( .7 + nz * .8 ) );
		float gf = uGroundFog.x * exp( - hgt * hgt ) * smoothstep( 4., 55., vFogDepth ) * ( .55 + nz * .6 );
		fogFactor = 1. - ( 1. - fogFactor ) * ( 1. - clamp( gf, 0., .85 ) );
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

// контровой свет: по краям силуэта добавляем цвет неба (полусферный свет), как в рисованных играх
THREE.ShaderChunk.lights_fragment_end = THREE.ShaderChunk.lights_fragment_end + `
#if NUM_HEMI_LIGHTS > 0
	{
		float rimF = 1. - saturate( dot( geometryNormal, geometryViewDir ) );
		reflectedLight.indirectDiffuse += hemisphereLights[ 0 ].skyColor * material.diffuseColor * ( rimF * rimF * rimF * uRim.x );
	}
#endif`;
THREE.ShaderChunk.lights_pars_begin = 'uniform vec4 uRim;\n' + THREE.ShaderChunk.lights_pars_begin;

/* ---------- проход по материалам ---------- */
const done = new WeakSet(), hsl = {};
const KEEP = /water|pond|glass|ice/i;
export function stylize(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m || done.has(m)) continue; done.add(m);
      if (!m.isMeshStandardMaterial || m.userData.keepStyle || KEEP.test(m.name)) continue;
      // матовость: игрушечный мир без пластика и без тёмного «металла» (карты окружения нет)
      if (!m.transparent) m.roughness = Math.max(m.roughness, 0.62);
      m.metalness = Math.min(m.metalness, 0.15);
      // плоские цвета: кислотное приглушаем, совсем чёрное чуть приподнимаем
      if (!m.map && m.color) {
        m.color.getHSL(hsl, THREE.SRGBColorSpace);
        let { h, s, l } = hsl;
        if (s > 0.72) s = 0.72 + (s - 0.72) * 0.4;
        if (l < 0.1) l = 0.1 + (l - 0.1) * 0.5;
        // камень Quaternius холодно-синий — в тёплый серый, как у текстурных валунов; бирюзовую черепицу чуть приглушаем
        if (/^Stone/.test(m.name)) { h = 0.08; s = Math.min(s, 0.07); l = Math.min(0.62, l * 1.12 + 0.02); }
        else if (/^RoofTiles$/.test(m.name)) { s *= 0.78; l *= 1.08; }
        m.color.setHSL(h, s, l, THREE.SRGBColorSpace);
      }
    }
  });
}

/* ---------- окна домов: тёплый свет ночью ---------- */
const windowMats = [];
export function lightWindows(group, k = 1) {
  group.traverse(o => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material).map(m => {
      if (!/^Windows/.test(m.name)) return m;
      const c = m.clone(); c.emissive = new THREE.Color('#ffae55'); c.emissiveIntensity = 0; c.userData.keepStyle = true; c.userData.winK = k;
      windowMats.push(c); done.add(c); return c;
    });
    o.material = Array.isArray(o.material) ? mats : mats[0];
  });
}

/* ---------- кадр: туман, контровой свет, окна ---------- */
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function updateStyle(dt, env) {
  const h = ((env.hour ?? 12) % 24 + 24) % 24, rain = env.rainK || 0;
  // утренний туман: ложится к рассвету, тает к ~9:00; вечером — лёгкая дымка в низинах; после дождя гуще
  const morning = smooth(3.5, 5.5, h) * (1 - smooth(7.4, 9.2, h));
  const evening = smooth(19.3, 21, h) * 0.35 + (h < 3.5 ? 0.35 : 0);
  GROUND_FOG.x = env.inside ? 0 : Math.max(morning * 0.5, evening * 0.8) + rain * 0.2;
  GROUND_FOG.y = 1.4 + morning * 1.2;
  GROUND_FOG.w += dt;
  RIM.x = env.inside ? 0.12 : 0.22 + (env.golden || 0) * 0.18 + (env.night || 0) * 0.25;
  const night = smooth(0.15, 0.8, env.night || 0);
  const fl = 1 + Math.sin(GROUND_FOG.w * 2.3) * 0.03 + Math.sin(GROUND_FOG.w * 5.1) * 0.02;
  for (const m of windowMats) m.emissiveIntensity = night * 2.4 * fl * m.userData.winK;
}
