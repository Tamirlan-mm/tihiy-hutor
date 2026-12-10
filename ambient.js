import * as THREE from 'three';

/* =================================================================
   Живой воздух хутора (без игровой логики, только картинка):
   пылинки и пыльца в солнечных лучах, падающие листья у деревьев,
   светлячки ночью (светятся через bloom), дым из трубы дома,
   пар над прудом на рассвете, круги от капель в дождь,
   мягкие лучи сквозь листву утром и на закате, бабочки на лугу днём.
   Количество зависит от качества графики (post.js): high / medium / low.
   ================================================================= */

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);
const COUNTS = {
  high:   { dust: 320, leaves: 46, flies: 120, splash: 90, rays: 9, bflies: 12 },
  medium: { dust: 180, leaves: 28, flies: 90,  splash: 55, rays: 6, bflies: 8 },
  low:    { dust: 70,  leaves: 12, flies: 60,  splash: 25, rays: 0, bflies: 5 },
};
const NOISE = `float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), u.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), u.x), u.y); }`;

export function initAmbient(ctx) {
  const { scene, camera, renderer } = ctx;
  const root = new THREE.Group(); root.name = 'ambient'; scene.add(root);
  const U = { uTime: { value: 0 }, uScale: { value: 800 } };
  let built = null, quality = null;

  function pointsScale() { return renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)); }

  /* ---------- пылинки и пыльца: коробка вокруг камеры, в шейдере, без работы процессора ---------- */
  function buildDust(n) {
    const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { p.set([Math.random() * 26, Math.random() * 7, Math.random() * 26], i * 3); s[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
    const u = { uTime: U.uTime, uScale: U.uScale, uCam: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uCol: { value: new THREE.Color() }, uOp: { value: 0 } };
    const m = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uTime, uScale; uniform vec3 uCam, uSun; attribute float seed; varying float vA;
        void main(){
          vec3 box = vec3(26., 7., 26.);
          vec3 p = position + vec3(sin(uTime * .21 + seed * 40.) * 1.3 + uTime * .16, sin(uTime * .33 + seed * 17.) * .5 + uTime * (seed - .45) * .05, cos(uTime * .17 + seed * 23.) * 1.3 + uTime * .05);
          p = mod(p - uCam + box * .5, box) - box * .5 + uCam; p.y = mod(p.y - .2, 7.) + .2;
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          vec3 vd = normalize(p - cameraPosition);
          float fwd = pow(max(dot(vd, uSun), 0.), 4.);            // против солнца пылинки вспыхивают
          float d = -mv.z;
          vA = (.25 + fwd * 1.8) * smoothstep(.6, 2.5, d) * (1. - smoothstep(9., 13., d)) * (.5 + .5 * sin(uTime * 1.3 + seed * 60.));
          gl_PointSize = clamp((.018 + seed * .02) * uScale / max(d, .3), 1., 7.);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uCol; uniform float uOp; varying float vA;
        void main(){ float r = length(gl_PointCoord - .5); float a = 1. - smoothstep(.1, .5, r); gl_FragColor = vec4(uCol * a * vA * uOp, 1.); }`,
    }));
    m.frustumCulled = false; m.renderOrder = 5; root.add(m);
    return { m, u };
  }

  /* ---------- светлячки: мигают, плывут, ярче 1 — ловит свечение ---------- */
  function buildFlies(n) {
    const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // больше у кромки леса, у пруда и сада; немного по поляне
      const a = Math.random() * 6.283, r = Math.random() < 0.55 ? rand(24, 33) : rand(5, 24);
      let x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.random() < 0.2) { x = 12 + rand(-6, 6); z = 10 + rand(-6, 6); }
      p.set([x, rand(0.3, 2.4), z], i * 3); s[i] = Math.random();
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
    const u = { uTime: U.uTime, uScale: U.uScale, uOp: { value: 0 } };
    const m = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uTime, uScale; attribute float seed; varying float vA;
        void main(){
          float t = uTime * (.6 + seed * .5);
          vec3 p = position + vec3(sin(t * .37 + seed * 31.) * 1.4 + sin(t * .9 + seed * 7.) * .35, sin(t * .7 + seed * 13.) * .35, cos(t * .29 + seed * 19.) * 1.4 + cos(t * 1.1 + seed * 5.) * .3);
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          float blink = pow(max(0., sin(uTime * (.8 + seed * .9) + seed * 50.)), 3.);
          vA = blink;
          gl_PointSize = clamp(.11 * uScale / max(-mv.z, .3), 1.5, 14.);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uOp; varying float vA;
        void main(){ float r = length(gl_PointCoord - .5); float core = 1. - smoothstep(.0, .18, r), halo = 1. - smoothstep(.1, .5, r);
          vec3 c = vec3(.75, 1., .35) * (core * 5. + halo * halo * .9);
          gl_FragColor = vec4(c * vA * uOp, 1.); }`,
    }));
    m.frustumCulled = false; m.renderOrder = 5; root.add(m);
    return { m, u };
  }

  /* ---------- падающие листья: от крон деревьев рядом с игроком ---------- */
  function buildLeaves(n, getTrees) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.07, 0.045, 0, 0, 0, 0, 0.07, -0.045, 0, 0, 0, 0.012, 0], 3));
    geo.setIndex([0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0]); geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.castShadow = false;
    const cols = ['#d9a441', '#c9772e', '#b8c25a', '#9fb04a', '#e0b85a', '#a5582c'].map(c => new THREE.Color(c));
    const L = [];
    const spawn = (l, anywhere) => {
      const trees = getTrees(), t = trees.length ? trees[Math.random() * trees.length | 0] : { x: 0, z: 0, h: 7, r: 2 };
      const a = Math.random() * 6.283, r = Math.random() * t.r;
      l.x = t.x + Math.cos(a) * r; l.z = t.z + Math.sin(a) * r; l.y = anywhere ? rand(0.3, t.h) : t.h * rand(0.55, 0.9);
      l.vy = rand(0.35, 0.6); l.ph = Math.random() * 6.28; l.sp = rand(1.2, 2.4); l.sw = rand(0.25, 0.6); l.rot = Math.random() * 6.28; l.life = 0; l.ground = 0;
      l.s = rand(0.9, 1.5);
    };
    for (let i = 0; i < n; i++) { const l = {}; spawn(l, true); L.push(l); im.setColorAt(i, cols[i % cols.length]); }
    root.add(im);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), P = new THREE.Vector3();
    function update(dt, wind, on) {
      im.visible = on > 0.01; if (!im.visible) return;
      for (let i = 0; i < n; i++) {
        const l = L[i];
        if (l.y <= 0.02) { l.ground += dt; if (l.ground > 6) spawn(l); }
        else {
          l.ph += dt * l.sp; l.y -= l.vy * dt * (0.75 + 0.25 * Math.sin(l.ph * 2));
          l.x += (Math.cos(l.ph) * l.sw + wind * 0.5) * dt; l.z += Math.sin(l.ph * 0.8) * l.sw * dt;
          l.rot += dt * 1.5;
          if (l.y < 0.02) l.y = 0.02;
        }
        const k = l.y <= 0.02 ? Math.max(0, 1 - l.ground / 6) : 1;
        E.set(l.y > 0.02 ? Math.sin(l.ph) * 0.9 : 0, l.rot, l.y > 0.02 ? Math.cos(l.ph * 1.3) * 0.7 : 0);
        M.compose(P.set(l.x, l.y, l.z), Q.setFromEuler(E), S.setScalar(l.s * k * on + 1e-4)); im.setMatrixAt(i, M);
      }
      im.instanceMatrix.needsUpdate = true;
    }
    return { im, update, respawnAll() { L.forEach(l => spawn(l, true)); } };
  }

  /* ---------- дым из трубы (клубы-спрайты, как у костра) ---------- */
  function buildChimney(pos) {
    const NS = 14, pp = new Float32Array(NS * 12), corner = new Float32Array(NS * 8), life = new Float32Array(NS * 4), seed = new Float32Array(NS * 4), size = new Float32Array(NS * 4), idx = [];
    for (let i = 0; i < NS; i++) { [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, b], j) => { corner.set([a, b], (i * 4 + j) * 2); seed[i * 4 + j] = i * 1.37; life[i * 4 + j] = i / NS; }); const k = i * 4; idx.push(k, k + 1, k + 2, k, k + 2, k + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pp, 3)); g.setAttribute('corner', new THREE.BufferAttribute(corner, 2)); g.setAttribute('life', new THREE.BufferAttribute(life, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1)); g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setIndex(idx);
    const u = { uTime: U.uTime, uCol: { value: new THREE.Color() }, uOp: { value: 0 } };
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, fog: false,
      vertexShader: `attribute vec2 corner; attribute float life, seed, size; varying vec2 vUv; varying float vL, vS;
        void main(){ vUv = corner; vL = life; vS = seed; vec4 mv = modelViewMatrix * vec4(position, 1.); mv.xy += (corner - .5) * size; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uTime, uOp; uniform vec3 uCol; varying vec2 vUv; varying float vL, vS; ${NOISE}
        void main(){ float d = length(vUv - .5); float n = vn(vUv * 3. + vec2(vS * 5., -uTime * .2)) * .6 + vn(vUv * 6.5 + vS) * .4;
          float a = 1. - smoothstep(.1, .5, d + (n - .5) * .3);
          float fade = smoothstep(0., .15, vL) * (1. - smoothstep(.3, 1., vL));
          gl_FragColor = vec4(uCol * (.85 + n * .3), a * fade * uOp); }`,
    }));
    m.frustumCulled = false; m.renderOrder = 2; root.add(m);
    const sp = Array.from({ length: NS }, () => [rand(0.11, 0.16), rand(-0.3, 0.3), rand(-0.3, 0.3)]);
    function update(dt, wind, op, col) {
      m.visible = op > 0.01; if (!m.visible) return;
      u.uOp.value = op; u.uCol.value.copy(col);
      const la = g.attributes.life, pa = g.attributes.position, sa = g.attributes.size;
      for (let i = 0; i < NS; i++) {
        let l = la.getX(i * 4) + dt * sp[i][0] * 0.55; if (l >= 1) l -= 1;
        const y = pos.y + l * 6.5, s = 0.5 + l * 2.6, x = pos.x + sp[i][1] * l * 2 + wind * l * l * 4.5, z = pos.z + sp[i][2] * l * 2 + wind * l * l * 1.5;
        for (let j = 0; j < 4; j++) { la.setX(i * 4 + j, l); pa.setXYZ(i * 4 + j, x, y, z); sa.setX(i * 4 + j, s); }
      }
      la.needsUpdate = pa.needsUpdate = sa.needsUpdate = true;
    }
    return { m, update };
  }

  /* ---------- пар над прудом: низкие полупрозрачные пласты с бегущим шумом ---------- */
  function buildMist(c) {
    const u = { uTime: U.uTime, uOp: { value: 0 }, uCol: { value: new THREE.Color() } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float uTime, uOp; uniform vec3 uCol; varying vec2 vUv; ${NOISE}
        void main(){ vec2 p = vUv * 4.; float n = vn(p + vec2(uTime * .05, uTime * .02)) * .6 + vn(p * 2.3 - vec2(uTime * .07, 0.)) * .4;
          float edge = 1. - smoothstep(.25, .5, length(vUv - .5));
          gl_FragColor = vec4(uCol, smoothstep(.35, .85, n) * edge * uOp); }`,
    });
    const grp = new THREE.Group();
    for (let i = 0; i < 3; i++) { const p = new THREE.Mesh(new THREE.PlaneGeometry(11 - i * 1.5, 11 - i * 1.5), mat); p.rotation.x = -Math.PI / 2; p.rotation.z = i; p.position.set(c.x + i * 0.4, 0.18 + i * 0.22, c.z - i * 0.3); p.renderOrder = 3; grp.add(p); }
    root.add(grp);
    return { grp, u };
  }

  /* ---------- круги от капель: квадраты на земле, всё в шейдере (новое место — по номеру цикла) ---------- */
  function buildSplash(n) {
    const base = new THREE.PlaneGeometry(1, 1); base.rotateX(-Math.PI / 2);
    const g = new THREE.InstancedBufferGeometry(); g.setIndex(base.index); g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv); g.instanceCount = n;
    const s = new Float32Array(n); for (let i = 0; i < n; i++) s[i] = Math.random();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(s, 1));
    const u = { uTime: U.uTime, uC: { value: new THREE.Vector3() }, uOp: { value: 0 }, uCol: { value: new THREE.Color() } };
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false,
      vertexShader: `uniform float uTime; uniform vec3 uC; attribute float seed; varying vec2 vUv; varying float vT;
        float h(float x){ return fract(sin(x * 91.7 + seed * 317.1) * 43758.5); }
        void main(){ float rate = 1.6 + seed; float t = uTime * rate + seed * 17.; float cyc = floor(t); vT = fract(t);
          float a = h(cyc) * 6.283, r = sqrt(h(cyc + .5)) * 13.;
          vec3 c = vec3(uC.x + cos(a) * r, .03, uC.z + sin(a) * r);
          if (length(c.xz) > 30.5) c.y = -50.;
          vUv = uv; vec3 p = position * (.06 + vT * .26) + c;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
      fragmentShader: `uniform float uOp; uniform vec3 uCol; varying vec2 vUv; varying float vT;
        void main(){ float d = length(vUv - .5) * 2.; float ring = smoothstep(.55, .8, d) * (1. - smoothstep(.8, 1., d)) + (1. - smoothstep(0., .3, d)) * (1. - smoothstep(0., .25, vT)) * .8;
          gl_FragColor = vec4(uCol, ring * (1. - vT) * uOp); }`,
    }));
    m.frustumCulled = false; m.renderOrder = 2; root.add(m);
    return { m, u };
  }

  /* ---------- лучи сквозь листву: длинные мягкие ленты вдоль солнечного луча ---------- */
  function buildRays(n) {
    const base = new THREE.PlaneGeometry(1, 1, 1, 1); base.translate(0, -0.5, 0);   // y: 0 (верх) … −1 (низ)
    const u = { uTime: U.uTime, uOp: { value: 0 }, uCol: { value: new THREE.Color() } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float uTime, uOp; uniform vec3 uCol; varying vec2 vUv; ${NOISE}
        void main(){ float x = vUv.x; float side = smoothstep(0., .5, x) * smoothstep(1., .5, x);
          float along = smoothstep(0., .25, 1. - vUv.y) * smoothstep(0., .5, vUv.y);
          float streak = .55 + .45 * vn(vec2(x * 7., uTime * .15));
          gl_FragColor = vec4(uCol * side * side * along * streak * uOp, 1.); }`,
    });
    const list = [];
    for (let i = 0; i < n; i++) { const m = new THREE.Mesh(base, mat); m.frustumCulled = false; m.renderOrder = 6; root.add(m); list.push({ m, w: rand(1.2, 3.2), len: rand(16, 26), ox: 0, oz: 0, ph: Math.random() * 6.28 }); }
    let cx = 1e9, cz = 1e9;
    const up = new THREE.Vector3(), q = new THREE.Quaternion(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4();
    function update(dt, sunDir, op, col, focus) {
      const on = op > 0.003 && list.length; list.forEach(r => { r.m.visible = !!on; }); if (!on) return;
      u.uOp.value = op; u.uCol.value.copy(col);
      if (Math.hypot(focus.x - cx, focus.z - cz) > 10) {   // лучи вокруг игрока, со стороны солнца
        cx = focus.x; cz = focus.z;
        for (const r of list) { const a = Math.random() * 6.283, d = rand(3, 16); r.ox = cx + Math.cos(a) * d + sunDir.x * 6; r.oz = cz + Math.sin(a) * d + sunDir.z * 6; }
      }
      Y.copy(sunDir).normalize();             // лента идёт вдоль луча (вверх — к солнцу)
      for (const r of list) {
        // верх ленты — в кронах (~12 м), низ — у земли
        const top = up.set(r.ox, 0, r.oz).addScaledVector(Y, 12 / Math.max(Y.y, 0.15));
        Z.copy(camera.position).sub(top); Z.addScaledVector(Y, -Z.dot(Y)).normalize();   // к камере вокруг оси луча
        X.crossVectors(Y, Z).normalize();
        const len = Math.min(r.len, 12 / Math.max(Y.y, 0.15) + 2);
        M.makeBasis(X.multiplyScalar(r.w * (0.85 + 0.15 * Math.sin(U.uTime.value * 0.3 + r.ph))), Y.clone().multiplyScalar(len), Z); M.setPosition(top);
        r.m.matrixAutoUpdate = false; r.m.matrix.copy(M); r.m.matrixWorldNeedsUpdate = true;
      }
    }
    return { list, update };
  }

  /* ---------- бабочки: два крыла машут в шейдере, летают по лугу ---------- */
  // [gfx] садятся на цветы: летят к цветку, сидят, медленно раскрывая и складывая крылья, перелетают к соседнему
  function buildButterflies(n) {
    const geo = new THREE.BufferGeometry();
    // два крыла: x<0 и x>0, вершины на оси (x=0) неподвижны
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.05, -0.11, 0, 0.07, -0.09, 0, -0.06, 0, 0, -0.03, 0, 0, 0.05, 0.11, 0, 0.07, 0.09, 0, -0.06, 0, 0, -0.03], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]); geo.computeVertexNormals();
    const rest = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); rest.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aRest', rest);   // 0 — летит, 1 — сидит на цветке
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = 'uniform float uTime;\nattribute float aRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float id = float(gl_InstanceID);
        float fl = mix(sin(uTime * 16. + id * 2.1) * .9 + .25, 1.05 + sin(uTime * 1.6 + id * 2.1) * .5, aRest);
        float side = sign(transformed.x); float ax = abs(transformed.x);
        transformed.y = ax * sin(fl); transformed.x = side * ax * cos(fl);`);
    };
    mat.customProgramCacheKey = () => 'butterfly';
    const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false;
    const cols = ['#f4f0e2', '#f2cf4a', '#e98a3a', '#8fb7ff', '#f4f0e2', '#f6d77a'].map(c => new THREE.Color(c));
    const B = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, r = rand(4, 27);
      B.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, y: rand(0.5, 1.4), h: Math.random() * 6.28, sp: rand(0.8, 1.4), t: Math.random() * 10, f: -1, sit: 0, rest: 0, seek: rand(2, 8) });
      im.setColorAt(i, cols[i % cols.length]);
    }
    root.add(im);
    // ближний к точке цветок (случайный из нескольких ближних)
    const pickFlower = (x, z, far) => { if (!flowers.length) return -1; let best = -1, bd = 1e9; for (let k = 0; k < 6; k++) { const j = Math.random() * flowers.length | 0, f = flowers[j], d = Math.hypot(f.x - x, f.z - z); if (d > 0.5 && d < far && d < bd) { bd = d; best = j; } } return best; };
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), P = new THREE.Vector3();
    function update(dt, on) {
      im.visible = on > 0.02; if (!im.visible) return;
      for (let i = 0; i < n; i++) {
        const b = B[i]; b.t += dt;
        const f = b.f >= 0 ? flowers[b.f] : null;
        if (b.sit > 0) {
          // сидит: чуть покачивается вместе с цветком, иногда поворачивается
          b.sit -= dt; b.rest = Math.min(1, b.rest + dt * 3);
          b.x += (f.x - b.x) * Math.min(1, dt * 6); b.z += (f.z - b.z) * Math.min(1, dt * 6); b.y += (f.y + 0.02 - b.y) * Math.min(1, dt * 6);
          b.h += Math.sin(b.t * 0.7 + i) * 0.4 * dt;
          if (b.sit <= 0) { b.f = pickFlower(b.x, b.z, 9); b.seek = rand(1.5, 5); }
        } else {
          b.rest = Math.max(0, b.rest - dt * 5);
          b.h += (Math.sin(b.t * 0.9 + i) * 1.6 + Math.sin(b.t * 2.3 + i * 3) * 0.8) * dt;
          let yWant = 0.55 + Math.sin(b.t * 1.7 + i) * 0.35;
          if (!f) { b.seek -= dt; if (b.seek <= 0) { b.f = pickFlower(b.x, b.z, 12); b.seek = rand(4, 9); } }
          else {
            // к цветку: курс плавно на него, у цели — снижаемся и садимся
            const dx = f.x - b.x, dz = f.z - b.z, d = Math.hypot(dx, dz), want = Math.atan2(dx, dz);
            b.h += Math.atan2(Math.sin(want - b.h), Math.cos(want - b.h)) * Math.min(1, dt * (d < 1.5 ? 6 : 2.2));
            if (d < 1.2) yWant = f.y + 0.05 + d * 0.3;
            if (d < 0.12) { b.sit = rand(3, 9); }
          }
          const r = Math.hypot(b.x, b.z); if (r > 27) b.h = Math.atan2(-b.x, -b.z) + Math.sin(b.t) * 0.5;   // назад на луг
          const sp = b.sp * (f && Math.hypot(f.x - b.x, f.z - b.z) < 1 ? 0.55 : 1);
          b.x += Math.sin(b.h) * sp * dt; b.z += Math.cos(b.h) * sp * dt;
          b.y += (yWant + Math.abs(Math.sin(b.t * 6 + i)) * 0.12 * (1 - b.rest) - b.y) * Math.min(1, dt * 4);
        }
        rest.array[i] = b.rest;
        E.set(0.25 * (1 - b.rest), b.h, Math.sin(b.t * 3 + i) * 0.2 * (1 - b.rest));
        M.compose(P.set(b.x, b.y, b.z), Q.setFromEuler(E), S.setScalar(on * 0.85 + 1e-4)); im.setMatrixAt(i, M);
      }
      im.instanceMatrix.needsUpdate = true; rest.needsUpdate = true;
    }
    return { im, update };
  }
  // [gfx] верхушки цветов на поляне (куда садиться бабочкам) — по экземплярам цветочных моделей
  function findFlowers() {
    const out = [], m = new THREE.Matrix4(), v = new THREE.Vector3();
    scene.traverse(o => {
      if (!o.isInstancedMesh || ![].concat(o.material).some(x => /Flower/i.test(x.name))) return;
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox(); const bb = g.boundingBox;
      for (let i = 0; i < o.count && out.length < 160; i++) {
        o.getMatrixAt(i, m); v.set((bb.min.x + bb.max.x) / 2, bb.max.y * 0.9, (bb.min.z + bb.max.z) / 2).applyMatrix4(m).applyMatrix4(o.matrixWorld);
        if (Math.hypot(v.x, v.z) < 27 && v.y > 0.08 && v.y < 1.2) out.push({ x: v.x, y: v.y, z: v.z });
      }
    });
    return out;
  }
  let flowers = [];

  /* ---------- сборка по уровню качества ---------- */
  function findTrees() {
    const t = [];
    scene.traverse(o => {
      const c = o.children && o.children[0];
      if (o.isGroup && c && /CommonTree|Birch|TwistedTree/i.test(c.name) && o !== root) {
        const b = new THREE.Box3().setFromObject(o); const s = b.getSize(new THREE.Vector3());
        if (s.y > 3) t.push({ x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2, h: s.y, r: Math.max(1, Math.min(s.x, s.z) * 0.35) });
      }
    });
    return t;
  }
  let trees = [];
  function build(q) {
    if (built) { root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); root.clear(); }
    const C = COUNTS[q] || COUNTS.medium;
    if (!trees.length) trees = findTrees();
    if (!flowers.length) flowers = findFlowers();   // [gfx]
    built = {
      dust: buildDust(C.dust), flies: buildFlies(C.flies), leaves: buildLeaves(C.leaves, () => near.length ? near : trees),
      chimney: ctx.chimney ? buildChimney(ctx.chimney) : null, mist: ctx.pond ? buildMist(ctx.pond) : null,
      splash: buildSplash(C.splash), rays: buildRays(C.rays), bflies: buildButterflies(C.bflies),
    };
    quality = q;
  }

  const tmpC = new THREE.Color(), tmpD = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
  let near = [];      // деревья рядом с игроком — для листьев
  let nearT = 0;
  function update(dt, env) {
    if (!built) return;
    U.uTime.value += dt; U.uScale.value = pointsScale();
    const B = built, h = ((env.hour ?? 12) % 24 + 24) % 24, day = env.dayF ?? 1, rain = env.rainK || 0, dry = 1 - Math.min(1, rain / 0.55);   // rainK плавный (seasons.js)
    const inside = !!env.inside; root.visible = !inside;
    if (inside) return;
    const focus = env.focus || camera.position, wind = 0.35 + Math.sin(U.uTime.value * 0.11) * 0.2;
    // пылинки: тёплые днём, золотые на закате; в дождь нет
    const dustOp = day * dry * (0.55 + (env.golden || 0) * 0.9 + (1 - smooth(7, 10, h)) * 0.4) * (env.dustK ?? 1);   // dustK, bugK, leafK — сезон и погода (seasons.js)
    B.dust.m.visible = dustOp > 0.01;
    if (B.dust.m.visible) { B.dust.u.uOp.value = dustOp; B.dust.u.uCam.value.copy(camera.position); B.dust.u.uSun.value.copy(env.sunDir || WHITE); B.dust.u.uCol.value.copy(env.sun).lerp(WHITE, 0.35); }
    // светлячки
    const fliesOp = smooth(0.35, 0.85, env.night || 0) * dry * (env.bugK ?? 1);
    B.flies.m.visible = fliesOp > 0.01; B.flies.u.uOp.value = fliesOp;
    // листья: у ближних к игроку деревьев (пересчёт раз в 2 с)
    nearT -= dt;
    if (nearT < 0) { nearT = 2; near = trees.filter(t => Math.hypot(t.x - focus.x, t.z - focus.z) < 22); }
    B.leaves.update(dt, wind, dry * (0.4 + day * 0.6) * (env.leafK ?? 1));
    // дым из трубы: всегда лёгкий, гуще утром и вечером и когда топится камин или печь
    if (B.chimney) {
      const lit = env.hearth ? 1 : 0;
      // [gfx] вечером топят печь к ужину — дым заметно гуще до поздней ночи
      const op = (0.16 + lit * 0.32 + smooth(5, 7, h) * (1 - smooth(9, 11, h)) * 0.16 + smooth(17, 19, h) * (1 - smooth(23, 24.5, h)) * 0.32) * (1 - rain * 0.4);
      const lum = 0.22 + 0.42 * day; tmpC.setRGB(lum, lum * 0.98, lum * 0.97).lerp(env.hor, 0.35);
      B.chimney.update(dt, wind + 0.2, op, tmpC);
    }
    // пар над прудом: на рассвете, немного после дождя и ночью
    if (B.mist) {
      const op = (smooth(4.5, 6, h) * (1 - smooth(8, 9.8, h)) * 0.3 + (env.night || 0) * 0.1 + rain * 0.12);
      B.mist.grp.visible = op > 0.01; B.mist.u.uOp.value = op; B.mist.u.uCol.value.copy(env.hor).lerp(WHITE, 0.3).multiplyScalar(0.35 + day * 0.4);
    }
    // круги от капель
    B.splash.m.visible = rain > 0; if (rain > 0) { B.splash.u.uOp.value = 0.22; B.splash.u.uC.value.copy(focus); B.splash.u.uCol.value.copy(env.hor).lerp(WHITE, 0.5).multiplyScalar(0.55 + day * 0.45); }
    // лучи: утром и на закате, когда солнце низко
    const raysOp = dry * day * (smooth(5.4, 6.4, h) * (1 - smooth(8.3, 9.8, h)) * 0.7 + (env.golden || 0)) * 0.11;
    tmpD.copy(env.sun).lerp(WHITE, 0.15);
    B.rays.update(dt, env.sunDir || WHITE, raysOp, tmpD, focus);
    // бабочки
    B.bflies.update(dt, smooth(0.6, 0.95, day) * dry * (1 - (env.golden || 0) * 0.6) * (env.bugK ?? 1));
  }
  return {
    root,
    setQuality(q) { if (q !== quality) build(q); },
    update,
    get built() { return built; },
  };
}
