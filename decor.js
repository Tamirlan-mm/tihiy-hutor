import * as THREE from 'three';
import { rng, vnoise, instanceModel } from './world.js';

/* =================================================================
   Жизнь на поляне: рощицы и одиночные деревья (с берёзами и подростом),
   кусты и живая изгородь, клумбы у дома, валуны со мхом, поваленные
   брёвна, пни, поленница, стога, ящики и бочки, плетень, указатель,
   фонари вдоль тропинки, пятна земли, клевер, камушки, высокая трава.
   Всё инстансами; на телефонах плотность ниже.
   ================================================================= */

const lerp = (a, b, t) => a + (b - a) * t;

// мох сверху: зелень на гранях, смотрящих вверх (для камней и брёвен)
function mossy(mat, amt = 0.85) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = 'varying float vMoss;\n' + sh.vertexShader.replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
      vMoss = normalize(mat3(modelMatrix) * ${'mat3(instanceMatrix) * '}objectNormal).y;`);
    sh.fragmentShader = 'varying float vMoss;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.27, .40, .15), smoothstep(.42, .8, vMoss) * ${amt.toFixed(2)});`);
  };
  mat.customProgramCacheKey = () => 'moss' + amt;
  return mat;
}
// берёза из CommonTree_5: белая кора с чёрными чёрточками, светлая листва
let birchBark = null;
function birchMat(mat) {
  if (/Bark/i.test(mat.name)) {
    if (!birchBark) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d'); const R = rng(17);
      g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, 64, 256);
      for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(30,28,26,${0.5 + R() * 0.45})`; const w = 5 + R() * 20; g.fillRect(R() * 64 - w / 2, R() * 256, w, 1.5 + R() * 3); }
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(150,140,120,${R() * 0.3})`; g.fillRect(R() * 64, R() * 256, 2 + R() * 6, 6 + R() * 20); }
      birchBark = new THREE.CanvasTexture(c); birchBark.wrapS = birchBark.wrapT = THREE.RepeatWrapping; birchBark.colorSpace = THREE.SRGBColorSpace;
    }
    mat.map = birchBark; mat.color.set('#ffffff');
  } else mat.color.multiply(new THREE.Color('#d7f08c'));
  return mat;
}

export function buildDecor(ctx) {
  const { scene, T, make, colliders, segs, freeSpot, inter, touch, wind, P } = ctx;
  const { HOUSE, WELL, SHOP, FIRE, CHOP, PEN, K } = P;
  const R = rng(4242), D = touch ? 0.55 : 1, rr = (a, b) => lerp(a, b, R());
  // грядки (вместе с будущими рядами до z ≈ 2) и все интерактивные точки держим свободными
  const nearInter = (x, z, pad) => inter.some(it => !it.animal && it.bed === undefined && Math.hypot(it.x - x, it.z - z) < it.r + 0.8 + pad);
  const ok = (x, z, pad = 0.5) => Math.hypot(x, z) < 30 && freeSpot(x, z, pad) && !nearInter(x, z, pad)
    && !(x > -0.4 - pad && x < 9.7 + pad && z > -5.7 - pad && z < 2.9 + pad);
  const col = (x, z, r) => colliders.push({ x, z, r });
  const add = (store, name, p) => { (store[name] = store[name] || []).push(p); };
  const flush = (store, opt) => { for (const [name, list] of Object.entries(store)) if (T[name] && list.length) instanceModel(scene, T[name], list, typeof opt === 'function' ? opt(name) : opt); };

  /* ---------- деревья: рощицы, одиночные великаны, берёзы, подрост ---------- */
  const trees = {}, birches = [], under = {};
  const SPEC = { CommonTree_3: [6.5, 9], CommonTree_4: [7, 10], CommonTree_5: [6, 8.5], Pine_2: [8, 12], Pine_4: [7, 10.5], Pine_5: [7, 11] };
  const BIG = ['CommonTree_3', 'CommonTree_4', 'CommonTree_5'], PINES = ['Pine_2', 'Pine_4', 'Pine_5'];
  const tree = (x, z, name, h, opt = {}) => {
    if (!ok(x, z, opt.pad ?? 2)) return false;
    const t = T[name]; if (!t) return false;
    const p = { x, z, y: 0, s: h / t.sy, rot: R() * 6.283 };
    if (opt.birch) birches.push(p); else add(trees, name, p);
    col(x, z, 0.25 + h * 0.04);
    // у корней: папоротник, кустик, грибы
    for (let i = 0; i < (opt.young ? 1 : 3); i++) {
      const a = R() * 6.283, d = rr(0.8, 2.2), ux = x + Math.cos(a) * d, uz = z + Math.sin(a) * d;
      if (!ok(ux, uz, 0.2)) continue;
      const k = R(), n = k < 0.45 ? 'Fern_1' : k < 0.65 ? 'Plant_1' : k < 0.8 ? 'Mushroom_Common' : 'Grass_Wispy_Tall';
      const hh = n === 'Fern_1' ? rr(0.6, 1.1) : n === 'Plant_1' ? rr(0.4, 0.8) : n === 'Mushroom_Common' ? rr(0.15, 0.28) : rr(0.6, 0.95);
      if (T[n]) add(under, n, { x: ux, z: uz, y: 0, s: hh / T[n].sy, rot: R() * 6.283 });
    }
    return true;
  };
  const grove = (cx, cz, rad, n, mix = 0.5) => {
    for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
      const a = R() * 6.283, d = Math.sqrt(R()) * rad, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const name = R() < mix ? PINES[R() * 3 | 0] : BIG[R() * 3 | 0], [h0, h1] = SPEC[name];
      if (tree(x, z, name, rr(h0, h1), { pad: 2.2 })) i++;
    }
  };
  grove(-16, -19, 6, Math.round(7 * D), 0.55);      // за домом
  grove(3, -22, 5.5, Math.round(6 * D), 0.4);       // за огородом и колодцем
  grove(25, 8, 3.5, Math.round(4 * D), 0.6);        // восток, за прудом
  grove(-3, 23, 5, Math.round(5 * D), 0.35);        // юг, за костром
  grove(-21, 21, 4, Math.round(4 * D), 0.6);        // юго-запад, за садом
  grove(19, -22, 3, Math.round(3 * D), 0.7);        // за хлевом
  // одиночные большие деревья между постройками
  [[-7.5, 12], [2.5, 13.5], [-17.5, -2], [22, -1.5], [-3, -15.5], [9, 17.5]].forEach(([x, z], i) => tree(x, z, BIG[i % 3], rr(8.5, 10.5), { pad: 1.6 }));
  // берёзы группками
  [[6, 21, 3], [-12, 20, 2], [26, -6, 2], [-24, -9, 3], [16, 21, 2]].forEach(([cx, cz, n]) => {
    for (let i = 0, tries = 0; i < Math.ceil(n * D) && tries < 30; tries++) { const a = R() * 6.283, d = rr(0, 2.5); if (tree(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 'CommonTree_5', rr(6.5, 9), { birch: true, pad: 1.4 })) i++; }
  });
  // подрост: молодые деревца по краю поляны и у рощ
  for (let i = 0, tries = 0; i < Math.round(16 * D) && tries < 400; tries++) {
    const a = R() * 6.283, r = rr(14, 29), x = Math.cos(a) * r, z = Math.sin(a) * r, name = R() < 0.5 ? PINES[R() * 3 | 0] : BIG[R() * 3 | 0];
    if (tree(x, z, name, rr(2.2, 4.2), { young: true, pad: 1.2 })) i++;
  }
  // сухое дерево у опушки — для характера
  tree(-26, 8.5, 'DeadTree_3', 7.5, { pad: 1, young: true });
  flush(trees, { wind, castShadow: true, sectors: 4 });
  if (birches.length && T.CommonTree_5) instanceModel(scene, T.CommonTree_5, birches, { wind, castShadow: true, sectors: 2, mat: birchMat });

  /* ---------- кусты, живая изгородь вдоль тропинки ---------- */
  const bushes = {};
  // просвет перед героем в окне «Новая игра»: между ним (тропинка у дома) и камерой кусты не сажаем
  const inView = (x, z) => { const ax = -5.9, az = -1.25, vx = 1.7, vz = 4.7, t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz))); return Math.hypot(x - ax - vx * t, z - az - vz * t) < 1.7; };
  const bush = (x, z, name, h, c = 0.4) => { if (!ok(x, z, 0.35) || !T[name] || inView(x, z)) return false; add(bushes, name, { x, z, y: 0, s: h / T[name].sy, rot: R() * 6.283 }); if (c) col(x, z, c); return true; };
  { // изгородь вдоль тропы от дома к развилке (с южной стороны)
    const a = [HOUSE.x + 1.2, -2.2], b = [-1, 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), nx = -dz / l, nz = dx / l;
    for (let t = 0.12; t < 0.78; t += 1.05 / l) bush(a[0] + dx * t + nx * 1.75, a[1] + dz * t + nz * 1.75, R() < 0.6 ? 'BushBerries_2' : 'Bush_Common_Flowers', rr(0.75, 1.0), 0.35);
  }
  for (let i = 0, tries = 0; i < Math.round(26 * D) && tries < 500; tries++) {
    const a = R() * 6.283, r = rr(8, 29.5), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (bush(x, z, R() < 0.55 ? 'Bush_Common_Flowers' : 'BushBerries_2', rr(0.8, 1.5), 0.45)) i++;
  }
  flush(bushes, { wind, windK: 0.02, windAll: true, castShadow: !touch, sectors: 4 });

  /* ---------- валуны и камни со мхом, поваленные брёвна, пни ---------- */
  const rocks = {}, logs = [], stumps = [];
  for (let i = 0, tries = 0; i < Math.round(22 * D) && tries < 600; tries++) {
    const a = R() * 6.283, r = rr(10, 29.5), x = Math.cos(a) * r, z = Math.sin(a) * r, h = R() < 0.25 ? rr(1.2, 2.1) : rr(0.35, 0.9);
    if (!ok(x, z, h * 0.6 + 0.3)) continue;
    const name = 'Rock_Medium_' + (1 + (R() * 3 | 0)); if (!T[name]) continue;
    add(rocks, name, { x, z, y: -0.08 * h, s: h / T[name].sy, rot: R() * 6.283 });
    if (h > 0.5) col(x, z, 0.25 + h * 0.45);
    // мелочь вокруг крупного камня
    if (h > 1) for (let k = 0; k < 3; k++) { const b = R() * 6.283, d = h * rr(0.7, 1.2), px = x + Math.cos(b) * d, pz = z + Math.sin(b) * d; if (ok(px, pz, 0.1)) add(rocks, name, { x: px, z: pz, y: -0.03, s: rr(0.15, 0.35) / T[name].sy, rot: R() * 6.283 }); }
    i++;
  }
  flush(rocks, { castShadow: true, sectors: 4, mat: m => mossy(m, 0.8) });
  for (let i = 0, tries = 0; i < Math.round(7 * D) && tries < 300; tries++) {
    const a = R() * 6.283, r = rr(12, 29), x = Math.cos(a) * r, z = Math.sin(a) * r, s = rr(0.38, 0.55), rot = R() * 6.283;
    if (!ok(x, z, 1.6)) continue;
    const half = 1.9 * s, cx = Math.cos(rot) * half * 0.6, cz = -Math.sin(rot) * half * 0.6;
    logs.push({ x, z, y: -0.05, s, rot }); col(x + cx, z + cz, 0.45 * s / 0.45); col(x - cx, z - cz, 0.45 * s / 0.45);
    for (let k = 0; k < 2; k++) { const d = rr(-1, 1) * half, px = x + Math.cos(rot) * d + rr(-0.5, 0.5), pz = z - Math.sin(rot) * d + rr(-0.5, 0.5); if (ok(px, pz, 0) && T.Mushroom_Common) add(under, R() < 0.5 ? 'Mushroom_Common' : 'Mushroom_2', { x: px, z: pz, y: 0, s: rr(0.14, 0.24) / (T.Mushroom_Common.sy), rot: R() * 6.283 }); }
    i++;
  }
  if (T.WoodLog && logs.length) instanceModel(scene, T.WoodLog, logs, { castShadow: true, sectors: 2, mat: m => mossy(m, 0.7) });
  for (let i = 0, tries = 0; i < Math.round(9 * D) && tries < 300; tries++) {
    const a = R() * 6.283, r = rr(11, 29.5), x = Math.cos(a) * r, z = Math.sin(a) * r, s = rr(0.7, 1.15);
    if (!ok(x, z, 0.8)) continue;
    stumps.push({ x, z, s, rot: R() * 6.283 }); col(x, z, 0.42 * s); i++;
  }
  buildStumps(scene, stumps);

  /* ---------- поленница у колоды, стога у хлева, ящики/бочки/мешки ---------- */
  if (T.WoodLog) {
    const WP = { x: CHOP.x - 2.9, z: CHOP.z - 0.4 }, list = [], s = 0.27;
    [4, 3, 2].forEach((n, row) => { for (let i = 0; i < n; i++) list.push({ x: WP.x, z: WP.z + (i - (n - 1) / 2) * 0.33, y: row * 0.27 - 0.02, s, rot: Math.PI / 2 + rr(-0.06, 0.06) }); });
    instanceModel(scene, T.WoodLog, list, { castShadow: true, sectors: 1 });
    col(WP.x, WP.z, 0.75);
  }
  const hay = new THREE.MeshStandardMaterial({ color: '#c8a24a', roughness: 1, flatShading: true });
  [[PEN.x + PEN.hw + 3, PEN.z - 1.2, 1.25], [PEN.x + PEN.hw + 3.4, PEN.z + 2.3, 1.05]].forEach(([x, z, k]) => {
    if (!ok(x, z, 1.2)) return;
    const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(Math.max(0.02, Math.sin((1 - t) * Math.PI * 0.55 + 0.25) * 1.35 * (1 - t * t * 0.5)), t * 2.2)); }
    const g = new THREE.LatheGeometry(pts, 11); const p = g.attributes.position; const n = rng(Math.round(x * 13));
    for (let i = 0; i < p.count; i++) { const f = 1 + (n() - 0.5) * 0.12; p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } g.computeVertexNormals();
    const m = new THREE.Mesh(g, hay); m.position.set(x, 0, z); m.scale.setScalar(k); m.rotation.y = n() * 6; m.castShadow = m.receiveShadow = true; scene.add(m);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.2, 5), new THREE.MeshStandardMaterial({ color: '#6b4a2c', roughness: 1 })); pole.position.set(x, 2.3 * k, z); scene.add(pole);
    col(x, z, 1.35 * k);
  });
  const prop = (name, x, z, s, r = 0, y = 0, c = 0) => { if (!T[name] || !ok(x, z, 0.2)) return; make(name, { s, x, z, r, y }); if (c) col(x, z, c); };
  // у хлева
  prop('Barrel', 10.3, -13.9, K * 1.3, 0, 0, 0.4); prop('Barrel', 10.2, -13.0, K * 1.3, 1, 0, 0.4);
  prop('Crate', 24.6, -13.4, K * 1.2, 0.4, 0, 0.45); prop('Crate', 24.5, -13.5, K, 1.1, 0.62);
  prop('Bags', 24.3, -12.2, K, 0.5, 0, 0.4); prop('Hay', PEN.x + PEN.hw + 1.3, PEN.z - 3, K * 1.4, 0.3, 0, 0.5);
  // у лавки
  prop('Barrel', SHOP.x - 3.1, SHOP.z + 2.9, K * 1.3, 0.2, 0, 0.4); prop('Bag', SHOP.x - 2.4, SHOP.z + 3.3, K * 1.6, 1.2); prop('Package_2', SHOP.x + 0.2, SHOP.z + 2.9, K * 1.2, 0.5, 0, 0.35);
  // у колодца — ведро-бочонок
  prop('Barrel', WELL.x + 1.7, WELL.z - 0.4, K * 0.9, 0.7, 0, 0.3);

  /* ---------- плетень по краю двора (за огородом и колодцем) ---------- */
  if (T.Fence) {
    const line = (ax, az, bx, bz, gap) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 2.4)), ang = Math.atan2(bz - az, bx - ax);
      for (let i = 0; i < n; i++) {
        if (gap !== undefined && i === gap) continue;
        const t0 = i / n, t1 = (i + 1) / n, cx = lerp(ax, bx, (t0 + t1) / 2), cz = lerp(az, bz, (t0 + t1) / 2);
        const f = make('Fence', { h: 0.32 * K, x: cx, z: cz, r: -ang }); f.scale.x *= (len / n) / (T.Fence.sx * f.scale.y);
        segs.push({ ax: lerp(ax, bx, t0), az: lerp(az, bz, t0), bx: lerp(ax, bx, t1), bz: lerp(az, bz, t1) });
      }
    };
    line(-5.5, -14, 9.5, -14, 3);           // калитка в рощу
    line(9.5, -14, 9.5, -12.2);
  }

  /* ---------- указатель на развилке ---------- */
  // стрелки — по направлению на сами места (угол платы: atan2(-dz, dx))
  { const SX = -1.3, SZ = -0.75, ang = (x, z) => Math.atan2(-(z - SZ), x - SX);
    buildSignpost(scene, SX, SZ, [['Лавка', ang(6, 4.8), 1.3], ['Колодец', ang(-2.5, -9.5), 1.58], ['Костёр', ang(-3, 6.5), 1.86], ['Загон', ang(15.5, -8), 2.14]]); }
  col(-1.3, -0.75, 0.15);

  /* ---------- фонари вдоль главной тропы ---------- */
  const lampPts = [];
  { const path = [[HOUSE.x, HOUSE.z + 1.09 * K + 0.1], [HOUSE.x + 1.2, -2.2], [-1, 1], [3, 3], [SHOP.x - 1.2, SHOP.z - 1.4]];
    let side = 1;
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1], [bx, bz] = path[i], l = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / l, nz = (bx - ax) / l;
      for (let t = 0.5; t < 1; t += 1) { const x = lerp(ax, bx, t) + nx * 1.45 * side, z = lerp(az, bz, t) + nz * 1.45 * side; if (ok(x, z, 0.1)) { lampPts.push([x, z]); col(x, z, 0.12); } side = -side; }
    }
    const fx = lerp(-1, FIRE.x, 0.55) + 1.2, fz = lerp(1, FIRE.z - 1.5, 0.55); if (ok(fx, fz, 0.1)) { lampPts.push([fx, fz]); col(fx, fz, 0.12); }
  }
  const lamps = buildLanterns(scene, lampPts);

  /* ---------- клумбы у дома ---------- */
  const flowers = {}, FL = ['Flower_1', 'Flower_2', 'Flower_3', 'Flower_4'];
  const soil = new THREE.MeshStandardMaterial({ color: '#6b4a2e', roughness: 1 });
  const bed = (x0, z0, x1, z1) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(x1 - x0), 0.12, Math.abs(z1 - z0)), soil); m.position.set((x0 + x1) / 2, 0.04, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m);
    const area = Math.abs(x1 - x0) * Math.abs(z1 - z0);
    for (let i = 0; i < area * 9; i++) { const n = FL[R() * 4 | 0]; if (T[n]) add(flowers, n, { x: rr(Math.min(x0, x1) + 0.1, Math.max(x0, x1) - 0.1), z: rr(Math.min(z0, z1) + 0.1, Math.max(z0, z1) - 0.1), y: 0.08, s: rr(0.3, 0.5) / T[n].sy, rot: R() * 6.283 }); }
  };
  const hx = HOUSE.x, hz = HOUSE.z, fw = 0.78 * K, fz = 0.86 * K;
  bed(hx + 1.05, hz + fz + 0.05, hx + fw - 0.05, hz + fz + 0.6);          // справа от двери
  bed(hx - fw - 0.6, hz - fz + 0.4, hx - fw - 0.05, hz + fz - 0.3);       // вдоль западной стены
  /* ---------- луговые цветы пятнами, высокая трава, клевер, камушки, грибы ---------- */
  const ground = {};
  const clump = (names, nClumps, per, rad, h0, h1, pad = 0.15, rMax = 29.5) => {
    for (let c = 0, tries = 0; c < Math.round(nClumps * D) && tries < nClumps * 10; tries++) {
      const a = R() * 6.283, r = rr(5, rMax), cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      if (!ok(cx, cz, pad)) continue;
      for (let i = 0; i < per; i++) { const b = R() * 6.283, d = Math.sqrt(R()) * rad, x = cx + Math.cos(b) * d, z = cz + Math.sin(b) * d; const n = names[R() * names.length | 0]; if (T[n] && ok(x, z, 0)) add(ground, n, { x, z, y: 0, s: rr(h0, h1) / T[n].sy, rot: R() * 6.283 }); }
      c++;
    }
  };
  clump(['Flower_1', 'Flower_2', 'Flower_3', 'Flower_4'], 14, 9, 1.4, 0.22, 0.4);
  clump(['Flower_3_Single', 'Flower_4_Single'], 12, 6, 1.2, 0.35, 0.55);
  clump(['Grass_Wispy_Tall', 'Grass_Common_Tall', 'Grass_2'], 26, 7, 1.3, 0.55, 1.0);
  clump(['Clover_1', 'Clover_2'], 20, 6, 1.0, 0.16, 0.28);
  clump(['Plant_7', 'Plant_1'], 12, 4, 1.0, 0.25, 0.55);
  clump(['Pebble_Round_3', 'Pebble_Round_4', 'Pebble_Square_2', 'Rock_3'], 18, 5, 0.9, 0.06, 0.16);
  clump(['Mushroom_Common', 'Mushroom_2'], 8, 3, 0.5, 0.12, 0.22);
  flush(ground, n => ({ wind, windK: /Pebble|Rock|Mushroom/.test(n) ? 0 : 0.08, windAll: !/Pebble|Rock|Mushroom/.test(n), sectors: 4 }));
  flush(flowers, { wind, windK: 0.08, windAll: true, sectors: 1 });
  flush(under, n => ({ wind, windK: /Mushroom/.test(n) ? 0 : 0.05, windAll: !/Mushroom/.test(n), sectors: 4 }));

  /* ---------- пятна земли — чтобы трава не была ровной простынёй ---------- */
  buildDirt(scene, R, (x, z) => ok(x, z, 0.3), Math.round(34 * D));

  return {
    update(dt, env) { const night = 1 - (env.dayF ?? 1); lamps.mat.emissiveIntensity = 0.15 + night * 2.2; lamps.glow.material.opacity = night * 0.9; },
  };
}

function buildStumps(scene, list) {
  if (!list.length) return;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#c29a68'; g.fillRect(0, 0, 64, 64);
  for (let r = 3; r < 30; r += 3 + (r % 2)) { g.strokeStyle = 'rgba(110,72,40,.45)'; g.beginPath(); g.arc(32, 32, r, 0, 6.29); g.stroke(); }
  g.strokeStyle = '#5e3f25'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 30, 0, 6.29); g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.CylinderGeometry(0.32, 0.42, 0.42, 9, 1); geo.translate(0, 0.19, 0);
  { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.1) { const k = 1 + Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 4) * 0.1; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } geo.computeVertexNormals(); }
  const mats = [mossy(new THREE.MeshStandardMaterial({ color: '#6a4a2d', roughness: 1, flatShading: true }), 0.5), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }), new THREE.MeshStandardMaterial({ color: '#6a4a2d' })];
  const im = new THREE.InstancedMesh(geo, mats, list.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  list.forEach((p, i) => { q.setFromAxisAngle(up, p.rot); M.compose(new THREE.Vector3(p.x, 0, p.z), q, new THREE.Vector3(p.s, p.s * (0.8 + (i % 3) * 0.2), p.s)); im.setMatrixAt(i, M); });
  im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
}

function buildDirt(scene, R, ok, n) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const img = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const d = Math.hypot(x - 64, y - 64) / 64, nn = vnoise(x * 0.09, y * 0.09) * 0.6 + vnoise(x * 0.3, y * 0.3) * 0.4;
    const a = Math.max(0, Math.min(1, (1 - d) * 2.2 - 0.35 + (nn - 0.5) * 1.1)), v = 150 + (nn - 0.5) * 70, i = (y * 128 + x) * 4;
    img.data[i] = v; img.data[i + 1] = v * 0.82; img.data[i + 2] = v * 0.6; img.data[i + 3] = a * 215;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, color: '#9c8360', roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const list = [];
  for (let i = 0, tries = 0; i < n && tries < n * 10; tries++) { const a = R() * 6.283, r = 6 + R() * 23.5, x = Math.cos(a) * r, z = Math.sin(a) * r; if (ok(x, z)) { list.push([x, z, 1.2 + R() * 2.4, R() * 6.283, 0.6 + R() * 0.5]); i++; } }
  const im = new THREE.InstancedMesh(geo, mat, list.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  list.forEach(([x, z, s, r, e], i) => { q.setFromAxisAngle(up, r); M.compose(new THREE.Vector3(x, 0.008, z), q, new THREE.Vector3(s, 1, s * e)); im.setMatrixAt(i, M); });
  im.receiveShadow = true; im.renderOrder = 1; im.computeBoundingSphere(); scene.add(im);
}

function buildSignpost(scene, x, z, boards) {
  const wood = new THREE.MeshStandardMaterial({ color: '#7a5634', roughness: 1 });
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.5, 6), wood); post.position.y = 1.25; post.castShadow = true; g.add(post);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.18, 6), wood); cap.position.y = 2.58; g.add(cap);
  for (const [text, ang, y] of boards) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const cx = c.getContext('2d');
    cx.fillStyle = '#b88a57'; cx.fillRect(0, 0, 256, 64); cx.fillStyle = 'rgba(90,60,30,.25)'; for (let i = 0; i < 8; i++) cx.fillRect(0, 6 + i * 7 + Math.random() * 3, 256, 1);
    cx.fillStyle = '#3b2814'; cx.font = 'bold 34px Nunito, system-ui, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(text, 118, 34);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    const face = new THREE.MeshStandardMaterial({ map: t, roughness: 1 });
    const shape = new THREE.Shape(); shape.moveTo(0, -0.13); shape.lineTo(0.95, -0.13); shape.lineTo(1.13, 0); shape.lineTo(0.95, 0.13); shape.lineTo(0, 0.13); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
    // лицевая сторона (z = глубина) читается как есть, обратная (z = 0) — тоже слева направо, а не зеркально
    { const p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) { const u = p.getX(i) / 1.13; uv.setXY(i, p.getZ(i) < 0.02 ? 1 - u : u, (p.getY(i) + 0.13) / 0.26); } }
    const b = new THREE.Mesh(geo, [face, wood]); b.position.set(0, y, -0.02); b.rotation.y = ang; b.castShadow = true;
    const arm = new THREE.Group(); arm.add(b); arm.position.x = 0; g.add(arm);
  }
}

function buildLanterns(scene, pts) {
  const n = Math.max(1, pts.length);
  const postG = new THREE.CylinderGeometry(0.05, 0.065, 1.9, 6); postG.translate(0, 0.95, 0);
  const armG = new THREE.BoxGeometry(0.42, 0.05, 0.05); armG.translate(0.17, 1.85, 0);
  const lampG = new THREE.BoxGeometry(0.2, 0.26, 0.2); lampG.translate(0.32, 1.66, 0);
  const wood = new THREE.MeshStandardMaterial({ color: '#4f3823', roughness: 1 });
  const mat = new THREE.MeshStandardMaterial({ color: '#3a2c1e', emissive: '#ffb257', emissiveIntensity: 0.2, roughness: 0.8 });
  const post = new THREE.InstancedMesh(postG, wood, n), arm = new THREE.InstancedMesh(armG, wood, n), lamp = new THREE.InstancedMesh(lampG, mat, n);
  const gp = [], M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  pts.forEach(([x, z], i) => { const r = Math.atan2(-z, x) + Math.PI; q.setFromAxisAngle(up, r); M.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(1, 1, 1)); post.setMatrixAt(i, M); arm.setMatrixAt(i, M); lamp.setMatrixAt(i, M); const o = new THREE.Vector3(0.32, 1.66, 0).applyQuaternion(q); gp.push(x + o.x, o.y, z + o.z); });
  for (const m of [post, arm, lamp]) { m.count = pts.length; m.castShadow = m !== lamp; m.computeBoundingSphere(); scene.add(m); }
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,210,140,1)'); gr.addColorStop(0.3, 'rgba(255,170,80,.45)'); gr.addColorStop(1, 'rgba(255,150,60,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  const glow = new THREE.Points(geo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 1.3, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  scene.add(glow);
  return { mat, glow };
}
