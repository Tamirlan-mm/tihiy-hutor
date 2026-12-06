import * as THREE from 'three';

/* =================================================================
   Костёр: живое пламя (шейдер на спрайтах, аддитивно), круглые мягкие
   искры-угольки, лёгкий дымок, тёплое пятно света на земле и зола.
   Точечный свет с мерцанием остаётся в game.js.
   ================================================================= */

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), u.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), u.x), u.y); }`;

// набор «квадов», которые в вершинном шейдере разворачиваются к камере
function quads(defs) {
  const n = defs.length, pos = new Float32Array(n * 12), corner = new Float32Array(n * 8), size = new Float32Array(n * 8), seed = new Float32Array(n * 4), life = new Float32Array(n * 4), idx = [];
  defs.forEach((d, i) => {
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], j) => { const k = i * 4 + j; pos.set(d.p, k * 3); corner.set([u, v], k * 2); size.set(d.s, k * 2); seed[k] = d.seed; life[k] = d.life || 0; });
    const b = i * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('size', new THREE.BufferAttribute(size, 2)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 1)); g.setAttribute('life', new THREE.BufferAttribute(life, 1));
  g.setIndex(idx); return g;
}
const BILLBOARD_VS = (anchorY) => `
attribute vec2 corner; attribute vec2 size; attribute float seed; attribute float life;
varying vec2 vUv; varying float vSeed; varying float vLife;
void main(){
  vUv = corner; vSeed = seed; vLife = life;
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  mv.xy += vec2((corner.x - .5) * size.x, (corner.y - ${anchorY.toFixed(2)}) * size.y);
  gl_Position = projectionMatrix * mv;
}`;

export function createFire(scene, x, z, opt = {}) {
  const root = new THREE.Group(); root.position.set(x, 0, z); scene.add(root);
  const lit = new THREE.Group(); root.add(lit);
  const U = { uTime: { value: 0 }, uInt: { value: 0 } };

  // --- пламя: несколько языков разного размера, шум бежит вверх ---
  const flameDefs = [
    { p: [0, 0.14, 0], s: [1.15, 1.7], seed: 0.0 }, { p: [0.15, 0.12, 0.06], s: [0.72, 1.2], seed: 1.7 },
    { p: [-0.16, 0.12, -0.05], s: [0.72, 1.1], seed: 3.1 }, { p: [0.04, 0.12, -0.15], s: [0.62, 0.95], seed: 4.4 },
    { p: [-0.03, 0.14, 0.13], s: [0.6, 0.85], seed: 5.9 }, { p: [0, 0.2, 0], s: [0.6, 0.9], seed: 7.3 },
  ];
  const flame = new THREE.Mesh(quads(flameDefs), new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: BILLBOARD_VS(0.04),
    fragmentShader: `uniform float uTime, uInt; varying vec2 vUv; varying float vSeed; ${NOISE}
      void main(){
        float y = vUv.y, x = vUv.x * 2. - 1., t = uTime * (1. + vSeed * .03);
        float n = vn(vec2(vUv.x * 3.2 + vSeed * 7., y * 2.6 - t * 2.4 + vSeed)) * .62 + vn(vec2(vUv.x * 7. - vSeed * 3., y * 5.5 - t * 4.3)) * .38;
        x += (n - .5) * 1.1 * y + sin(t * 3. + vSeed * 2.) * .06 * y;
        float w = .82 * pow(1. - y, .9) * (1. - .25 * y);
        float body = (1. - smoothstep(w * .45, w + .02, abs(x))) * (1. - smoothstep(.34, 1., y + (n - .5) * .6)) * smoothstep(.0, .1, y);
        if (body < .004) discard;
        float hot = smoothstep(.3, .95, body) * (1. - y * .7);
        vec3 c = mix(vec3(.7, .1, .01), vec3(1., .42, .06), smoothstep(.0, .45, body));
        c = mix(c, vec3(1., .82, .42), hot);
        gl_FragColor = vec4(c * body * uInt * 1.1, 1.);
      }`,
  }));
  flame.frustumCulled = false; flame.renderOrder = 3; lit.add(flame);

  // --- угольки: круглые мягкие точки, летят вверх и гаснут ---
  const NE = 46, ePos = new Float32Array(NE * 3), eLife = new Float32Array(NE), eSize = new Float32Array(NE), eVel = [], eMax = [];
  const eGeo = new THREE.BufferGeometry();
  eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3)); eGeo.setAttribute('aLife', new THREE.BufferAttribute(eLife, 1)); eGeo.setAttribute('aSize', new THREE.BufferAttribute(eSize, 1));
  const EU = { uScale: { value: 600 }, uInt: U.uInt };
  const embers = new THREE.Points(eGeo, new THREE.ShaderMaterial({
    uniforms: EU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uScale; attribute float aLife; attribute float aSize; varying float vLife;
      void main(){ vLife = aLife; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_PointSize = clamp(aSize * uScale / max(.2, -mv.z), 1.5, 24.); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uInt; varying float vLife;
      void main(){ float d = length(gl_PointCoord - .5); float a = 1. - smoothstep(.0, .5, d); a *= a;
        float fade = smoothstep(.0, .06, vLife) * (1. - smoothstep(.55, 1., vLife));
        vec3 c = mix(vec3(1., .86, .45), vec3(1., .3, .05), smoothstep(.1, .7, vLife));
        gl_FragColor = vec4(c * a * fade * uInt * 1.4, 1.); }`,
  }));
  embers.frustumCulled = false; embers.renderOrder = 4; lit.add(embers);
  const spawnEmber = (i, t0) => {
    const a = Math.random() * 6.283, r = Math.random() * 0.28;
    ePos.set([Math.cos(a) * r, 0.25 + Math.random() * 0.3, Math.sin(a) * r], i * 3);
    eVel[i] = [(Math.random() - 0.5) * 0.35, 0.8 + Math.random() * 1.1, (Math.random() - 0.5) * 0.35, Math.random() * 6.28];
    eMax[i] = 1.2 + Math.random() * 1.8; eLife[i] = t0; eSize[i] = 0.035 + Math.random() * 0.045;
  };
  for (let i = 0; i < NE; i++) spawnEmber(i, Math.random());

  // --- дым: мягкие клубы, растут и тают; цвет зависит от времени суток ---
  const NS = 12, sDefs = Array.from({ length: NS }, (_, i) => ({ p: [0, 1, 0], s: [1, 1], seed: i * 1.37, life: i / NS }));
  const sGeo = quads(sDefs), SU = { uTime: U.uTime, uCol: { value: new THREE.Color(0.7, 0.7, 0.7) }, uOp: { value: 0 } };
  const smoke = new THREE.Mesh(sGeo, new THREE.ShaderMaterial({
    uniforms: SU, transparent: true, depthWrite: false,
    vertexShader: BILLBOARD_VS(0.5),
    fragmentShader: `uniform float uTime, uOp; uniform vec3 uCol; varying vec2 vUv; varying float vSeed; varying float vLife; ${NOISE}
      void main(){ vec2 p = vUv - .5; float d = length(p);
        float n = vn(vUv * 3.2 + vec2(vSeed * 5., -uTime * .25)) * .6 + vn(vUv * 7. + vSeed) * .4;
        float a = 1. - smoothstep(.12, .5, d + (n - .5) * .28);
        float fade = smoothstep(.0, .18, vLife) * (1. - smoothstep(.35, 1., vLife));
        gl_FragColor = vec4(uCol * (.85 + n * .3), a * fade * uOp); }`,
  }));
  smoke.frustumCulled = false; smoke.renderOrder = 2; lit.add(smoke);
  const sLife = sGeo.attributes.life, sPos = sGeo.attributes.position, sSize = sGeo.attributes.size;
  const sSpeed = sDefs.map(() => 0.16 + Math.random() * 0.08), sDrift = sDefs.map(() => [(Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25]);

  // --- тёплое пятно света на земле (видно ночью) ---
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uInt: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform float uInt; varying vec2 vUv; void main(){ float d = length(vUv - .5) * 2.; float a = pow(max(0., 1. - d), 2.2); gl_FragColor = vec4(vec3(1., .45, .12) * a * uInt, 1.); }',
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), glowMat); glow.rotation.x = -Math.PI / 2; glow.position.y = 0.02; glow.renderOrder = 1; lit.add(glow);

  // --- зола и выжженная трава под костром (всегда) ---
  const ashC = document.createElement('canvas'); ashC.width = ashC.height = 128; { const g = ashC.getContext('2d'); const gr = g.createRadialGradient(64, 64, 6, 64, 64, 62); gr.addColorStop(0, 'rgba(40,34,30,0.95)'); gr.addColorStop(0.55, 'rgba(55,45,35,0.75)'); gr.addColorStop(1, 'rgba(70,60,40,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,18,16' : '120,110,100'},${Math.random() * 0.35})`; const a = Math.random() * 6.28, r = Math.random() * 40; g.fillRect(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2, 2); } }
  const ashT = new THREE.CanvasTexture(ashC); ashT.colorSpace = THREE.SRGBColorSpace;
  const ash = new THREE.Mesh(new THREE.PlaneGeometry(opt.ash || 2.2, opt.ash || 2.2), new THREE.MeshStandardMaterial({ map: ashT, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -5 }));
  ash.rotation.x = -Math.PI / 2; ash.position.y = 0.014; ash.receiveShadow = true; root.add(ash);

  let k = 0, wasOn = false;
  function update(dt, on, env = {}) {
    const dayF = env.dayF ?? 1;
    k = on ? Math.min(1, k + dt / 1.2) : Math.max(0, k - dt / 0.6);
    lit.visible = k > 0.001;
    if (on && !wasOn) for (let i = 0; i < NE; i++) spawnEmber(i, Math.random() * 0.4);
    wasOn = on;
    if (!lit.visible) return;
    U.uTime.value += dt;
    const flick = 0.88 + Math.sin(U.uTime.value * 11.3) * 0.06 + Math.sin(U.uTime.value * 6.1) * 0.06;
    U.uInt.value = k * flick;
    if (env.camera && env.renderer) EU.uScale.value = env.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(env.camera.fov) / 2));
    glowMat.uniforms.uInt.value = k * flick * (0.16 + (1 - dayF) * 0.5);
    // угольки
    const t = U.uTime.value;
    for (let i = 0; i < NE; i++) {
      eLife[i] += dt / eMax[i];
      if (eLife[i] >= 1) { spawnEmber(i, 0); continue; }
      const v = eVel[i]; v[1] *= 1 - dt * 0.25;
      ePos[i * 3] += (v[0] + Math.sin(t * 2.3 + v[3]) * 0.25) * dt; ePos[i * 3 + 1] += v[1] * dt; ePos[i * 3 + 2] += (v[2] + Math.cos(t * 1.9 + v[3]) * 0.25) * dt;
    }
    eGeo.attributes.position.needsUpdate = true; eGeo.attributes.aLife.needsUpdate = true; eGeo.attributes.aSize.needsUpdate = true;
    // дым
    const wind = env.wind ?? 0.25;
    for (let i = 0; i < NS; i++) {
      let l = sLife.getX(i * 4) + dt * sSpeed[i] * 0.9;
      if (l >= 1) l -= 1;
      const y = 0.9 + l * 4.2, sz = 0.45 + l * 2.1, dx = sDrift[i][0] * l * 3 + wind * l * l * 2.5, dz = sDrift[i][1] * l * 3;
      for (let j = 0; j < 4; j++) { sLife.setX(i * 4 + j, l); sPos.setXYZ(i * 4 + j, dx, y, dz); sSize.setXY(i * 4 + j, sz, sz); }
    }
    sLife.needsUpdate = sPos.needsUpdate = sSize.needsUpdate = true;
    const lum = 0.22 + 0.55 * dayF;
    SU.uCol.value.setRGB(lum, lum * 0.98, lum * 0.96); SU.uOp.value = k * (0.2 + 0.18 * dayF);
  }
  return { root, update, get k() { return k; } };
}
