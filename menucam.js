import * as THREE from 'three';

/* =================================================================
   Камера главного меню: медленный пролёт над хутором в золотой час.
   Путь — замкнутая сплайн-кривая; высоту в каждой точке поднимаем
   ровно настолько, чтобы ни камера, ни первые метры луча взгляда не
   задевали деревья, кусты и постройки (по коробкам объектов сцены),
   потом сглаживаем — камера плавно «перелетает» препятствия.
   ================================================================= */

// [камера x, y, z,  взгляд x, y, z] — по кругу вокруг хутора
const KEYS = [
  [4, 5, 18.5, -8, 2, -6],           // от пруда и костра через весь хутор к дому
  [-2, 4, 14.5, 3, 1.6, -7],         // от костра над грядками к хлеву
  [-17, 5, 4, 6, 2, -1],             // от поленницы к лавке, всё в тёплом свете
  [-4, 6, -14.5, 2, 1.4, 6],         // из-за колодца на огород и костёр
  [9, 5.2, -15.5, -7, 2, 3],         // от загона против солнца
  [17, 4.8, -2, -8, 2.4, -5],        // через загон на дом, контровой свет
  [19, 6.2, 3, -6, 2, -8],           // от загона и лавки к колодцу и дому
];
const PERIOD = 150;   // секунд на круг

export function buildMenuPath(scene, opt = {}) {
  const cam = new THREE.CatmullRomCurve3(KEYS.map(k => new THREE.Vector3(k[0], k[1], k[2])), true, 'centripetal');
  const look = new THREE.CatmullRomCurve3(KEYS.map(k => new THREE.Vector3(k[3], k[4], k[5])), true, 'centripetal');
  // препятствия: коробки всего, что выше полутора метров (кроме земли, неба и самого меню)
  const boxes = [], tmp = new THREE.Box3(), M = new THREE.Matrix4();
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (!o.isMesh || !o.visible || o.name === 'ground' || o.name === 'groundFar' || (o.material && o.material.isShaderMaterial)) return;
    if (opt.skip && opt.skip(o)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    if (o.isInstancedMesh) {
      if (o.count > 3000) return;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, M); M.premultiply(o.matrixWorld);
        tmp.copy(o.geometry.boundingBox).applyMatrix4(M);
        if (tmp.max.y > 1.5 && Math.hypot((tmp.min.x + tmp.max.x) / 2, (tmp.min.z + tmp.max.z) / 2) < 45) boxes.push(tmp.clone());
      }
    } else {
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      const r = Math.hypot((tmp.min.x + tmp.max.x) / 2, (tmp.min.z + tmp.max.z) / 2);
      if (tmp.max.y > 1.5 && r < 45 && tmp.max.x - tmp.min.x < 40) boxes.push(tmp.clone());
    }
  });
  const pad = 1.0, hit = p => boxes.some(b => p.x > b.min.x - pad && p.x < b.max.x + pad && p.z > b.min.z - pad && p.z < b.max.z + pad && p.y > b.min.y - pad && p.y < b.max.y + pad);
  // профиль подъёма по кругу
  const N = 240, lift = new Float32Array(N), P = new THREE.Vector3(), L = new THREE.Vector3(), D = new THREE.Vector3(), Q = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const t = i / N; cam.getPoint(t, P); look.getPoint(t, L);
    let up = 0;
    for (; up < 16; up += 0.5) {
      Q.copy(P); Q.y += up; D.copy(L).sub(Q).normalize();
      let ok = !hit(Q);
      for (let s = 1.5; ok && s <= 4.5; s += 1.5) ok = !hit(Q.clone().addScaledVector(D, s));
      if (ok) break;
    }
    lift[i] = up;
  }
  // сгладить: сначала «расширить» пики (камера поднимается заранее), потом размыть
  const w = new Float32Array(N), s = new Float32Array(N);
  for (let i = 0; i < N; i++) { let m = 0; for (let k = -10; k <= 10; k++) m = Math.max(m, lift[(i + k + N) % N]); w[i] = m; }
  for (let i = 0; i < N; i++) { let a = 0, n = 0; for (let k = -12; k <= 12; k++) { const g = Math.exp(-(k * k) / 50); a += w[(i + k + N) % N] * g; n += g; } s[i] = a / n; }
  const liftAt = t => { const f = ((t % 1) + 1) % 1 * N, i = Math.floor(f), k = f - i; return s[i % N] * (1 - k) + s[(i + 1) % N] * k; };
  return {
    period: PERIOD, boxes: boxes.length, maxLift: Math.max(...s),
    // t — секунды; side — сдвиг взгляда влево (кадр правее карточки меню), в долях расстояния
    at(tSec, outPos, outLook, side = 0) {
      const t = cam.getUtoTmapping(((tSec / PERIOD) % 1 + 1) % 1);   // равная скорость по пути
      cam.getPoint(t, outPos); look.getPoint(t, outLook); outPos.y += liftAt(t);
      if (side) { D.copy(outLook).sub(outPos); const d = D.length(); D.normalize(); Q.set(D.z, 0, -D.x).normalize(); outLook.addScaledVector(Q, side * d); }
    },
  };
}
