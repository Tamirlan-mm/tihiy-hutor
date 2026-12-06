import * as THREE from 'three';

/* =================================================================
   Реквизит действий: лёгкие процедурные модели в плоских цветах,
   как у паков Quaternius. Каждая строится в своей системе:
   Y — вдоль рукояти (от торца к рабочему концу), Z — «вперёд»
   (лезвие, носик, ковш). В userData — точки хвата и рабочая точка.
   ================================================================= */
const mats = {};
export const M = (c, o = {}) => mats[c + (o.k || '')] || (mats[c + (o.k || '')] = new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.85, metalness: o.m ?? 0, flatShading: o.flat ?? true, side: o.side ?? THREE.FrontSide }));
function part(g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; m.receiveShadow = false; g.add(m); return m; }

// Топор ~0.7 м: рукоять вдоль +Y, лезвие в +Z
export function axe() {
  const g = new THREE.Group(); g.name = 'prop_axe';
  const wood = M('#9b6a3c'), steel = M('#a9b0b6', { m: 0.3, r: 0.45 }), dark = M('#5d646b', { m: 0.3, r: 0.5 });
  // рукоять слегка изогнута: два отрезка
  part(g, new THREE.CylinderGeometry(0.016, 0.021, 0.42, 7), wood, 0, 0.21, -0.004);
  part(g, new THREE.CylinderGeometry(0.019, 0.016, 0.32, 7), wood, 0, 0.56, 0.004, 0.04);
  part(g, new THREE.SphereGeometry(0.024, 7, 5), wood, 0, 0.005, -0.004);          // утолщение на торце
  // обух и щёки
  part(g, new THREE.BoxGeometry(0.042, 0.075, 0.07), dark, 0, 0.64, -0.01);
  // клин лезвия: трапеция, расширяется к кромке
  const sh = new THREE.Shape(); sh.moveTo(0, -0.035); sh.lineTo(0.12, -0.075); sh.quadraticCurveTo(0.14, 0, 0.12, 0.06); sh.lineTo(0, 0.035); sh.lineTo(0, -0.035);
  const bg = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1, curveSegments: 4 });
  bg.translate(0, 0, -0.015);
  const blade = part(g, bg, steel, 0, 0.64, 0.02, 0, -Math.PI / 2, 0);
  // кромка светлее
  part(g, new THREE.BoxGeometry(0.012, 0.13, 0.012), M('#e4e8ea', { m: 0.4, r: 0.3 }), 0, 0.633, 0.155);
  void blade;
  g.userData = { len: 0.72, gripL: 0.07, gripR: 0.24, edge: new THREE.Vector3(0, 0.635, 0.16), head: 0.64 };
  return g;
}

// Полено: две половинки (раскалываются по плоскости YZ). r — радиус, h — высота
export function log(r = 0.1, h = 0.3) {
  const g = new THREE.Group(); g.name = 'prop_log';
  const bark = M('#6b4528'), wood = M('#d9b27a'), ring = M('#c39a62');
  const halves = [];
  for (const s of [-1, 1]) {
    const half = new THREE.Group();
    const side = new THREE.CylinderGeometry(r, r * 1.04, h, 9, 1, true, s > 0 ? 0 : Math.PI, Math.PI);
    part(half, side, bark, 0, h / 2, 0);
    const cap = new THREE.CircleGeometry(r * 0.94, 9, s > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI);
    part(half, cap, wood, 0, h + 0.001, 0, -Math.PI / 2, 0, 0);
    part(half, cap, wood, 0, 0.001, 0, Math.PI / 2, 0, 0);
    part(half, new THREE.CircleGeometry(r * 0.35, 7, s > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI), ring, 0, h + 0.003, 0, -Math.PI / 2, 0, 0);
    const face = new THREE.PlaneGeometry(r * 2, h); part(half, face, wood, 0, h / 2, 0, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
    half.userData.s = s; g.add(half); halves.push(half);
  }
  g.userData = { halves, r, h };
  return g;
}

// Лейка: держим за верхнюю ручку, носик в +Z. Точка хвата — начало координат
export function can() {
  const g = new THREE.Group(); g.name = 'prop_can';
  const tin = M('#6fa3bd', { m: 0.25, r: 0.5 }), rim = M('#4f7f97', { m: 0.25, r: 0.5 });
  const body = new THREE.Group(); g.add(body); body.position.set(0, -0.2, -0.02);
  part(body, new THREE.CylinderGeometry(0.1, 0.11, 0.2, 12), tin, 0, 0, 0);
  part(body, new THREE.CylinderGeometry(0.103, 0.103, 0.018, 12), rim, 0, 0.1, 0);
  part(body, new THREE.CylinderGeometry(0.112, 0.112, 0.016, 12), rim, 0, -0.095, 0);
  // носик: из нижней части корпуса вперёд-вверх
  const sp = part(body, new THREE.CylinderGeometry(0.012, 0.022, 0.3, 7), tin, 0, 0.03, 0.2, 1.0);
  void sp;
  part(body, new THREE.CylinderGeometry(0.035, 0.014, 0.04, 8), rim, 0, 0.13, 0.33, 1.0);
  // верхняя ручка дугой
  part(body, new THREE.TorusGeometry(0.085, 0.012, 5, 10, Math.PI), rim, 0, 0.1, -0.01, 0, Math.PI / 2, 0);
  g.userData = { rose: new THREE.Vector3(0, -0.2 + 0.145, -0.02 + 0.345), roseDir: new THREE.Vector3(0, Math.cos(1.0 + 0.2), Math.sin(1.0 + 0.2)) };
  return g;
}

// Совок: рукоять вдоль +Y, лопатка дальше по +Y, вогнутость в +Z
export function trowel() {
  const g = new THREE.Group(); g.name = 'prop_trowel';
  part(g, new THREE.CylinderGeometry(0.017, 0.02, 0.11, 7), M('#a0532e'), 0, 0.05, 0);
  part(g, new THREE.CylinderGeometry(0.006, 0.006, 0.05, 5), M('#8d949a', { m: 0.4 }), 0, 0.125, 0);
  const sh = new THREE.Shape(); sh.moveTo(-0.035, 0); sh.lineTo(0.035, 0); sh.quadraticCurveTo(0.04, 0.08, 0, 0.13); sh.quadraticCurveTo(-0.04, 0.08, -0.035, 0);
  const bg = new THREE.ExtrudeGeometry(sh, { depth: 0.006, bevelEnabled: false }); bg.translate(0, 0, -0.003);
  part(g, bg, M('#b6bdc2', { m: 0.45, r: 0.4 }), 0, 0.145, 0);
  g.userData = { tip: new THREE.Vector3(0, 0.27, 0) };
  return g;
}

// Охапка сена: перевязанный сноп, держим двумя руками с боков (по X)
export function hay() {
  const g = new THREE.Group(); g.name = 'prop_hay';
  const straw = M('#dcc061'), straw2 = M('#c9a947'), twine = M('#8a5a32');
  const core = new THREE.CylinderGeometry(0.13, 0.15, 0.42, 9, 2); { const p = core.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + (Math.random() - 0.5) * 0.18; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } core.computeVertexNormals(); }
  part(g, core, straw, 0, 0, 0, 0, 0, Math.PI / 2);
  for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, e = Math.random() < 0.5 ? -1 : 1; part(g, new THREE.ConeGeometry(0.02, 0.12, 3), i % 2 ? straw : straw2, e * (0.22 + Math.random() * 0.04), Math.cos(a) * 0.1, Math.sin(a) * 0.1, Math.random(), Math.random(), e * Math.PI / 2 + (Math.random() - 0.5)); }
  for (const x of [-0.09, 0.09]) part(g, new THREE.TorusGeometry(0.145, 0.012, 4, 10), twine, x, 0, 0, 0, Math.PI / 2, 0);
  g.userData = { half: 0.2 };
  return g;
}

// Ведро (молочное): дно в начале координат, молоко поднимается через setFill(0..1)
export function bucket() {
  const g = new THREE.Group(); g.name = 'prop_bucket';
  const metal = M('#9aa1a6', { m: 0.35, r: 0.45 }), band = M('#6c7378', { m: 0.35, r: 0.5 });
  const wall = new THREE.CylinderGeometry(0.13, 0.105, 0.23, 14, 1, true);
  part(g, wall, M('#9aa1a6', { m: 0.35, r: 0.45, side: THREE.DoubleSide, k: 'd' }), 0, 0.115, 0);
  part(g, new THREE.CircleGeometry(0.105, 14), metal, 0, 0.004, 0, -Math.PI / 2, 0, 0);
  part(g, new THREE.TorusGeometry(0.13, 0.008, 4, 16), band, 0, 0.228, 0, Math.PI / 2, 0, 0);
  part(g, new THREE.TorusGeometry(0.115, 0.007, 4, 16), band, 0, 0.06, 0, Math.PI / 2, 0, 0);
  const handle = part(g, new THREE.TorusGeometry(0.13, 0.006, 4, 12, Math.PI), band, 0, 0.23, 0);
  const milk = part(g, new THREE.CircleGeometry(1, 14), M('#fbf8ef', { r: 0.35, flat: false }), 0, 0.02, 0, -Math.PI / 2, 0, 0);
  milk.visible = false; milk.castShadow = false;
  g.userData = { milk, handle, setFill(k) { milk.visible = k > 0.01; milk.position.y = 0.02 + k * 0.18; const r = 0.106 + (0.127 - 0.106) * (k * 0.18 / 0.23); milk.scale.set(r, r, 1); } };
  return g;
}

// Ножницы для стрижки: два лезвия на оси, раскрываются через setOpen(0..1)
export function shears() {
  const g = new THREE.Group(); g.name = 'prop_shears';
  const steel = M('#8f979c', { m: 0.45, r: 0.4 }), grip = M('#c0392b');
  const mk = s => { const h = new THREE.Group(); part(h, new THREE.BoxGeometry(0.012, 0.15, 0.025), steel, 0, 0.1, 0); part(h, new THREE.TorusGeometry(0.03, 0.009, 4, 8), grip, 0, -0.03, 0, 0, Math.PI / 2, 0); h.rotation.x = s * 0.06; g.add(h); return h; };
  const a = mk(1), b = mk(-1);
  g.userData = { setOpen(k) { a.rotation.x = 0.06 + k * 0.35; b.rotation.x = -0.06 - k * 0.35; } };
  return g;
}

// Половник: рукоять вдоль +Y, черпак на конце
export function ladle() {
  const g = new THREE.Group(); g.name = 'prop_ladle';
  // светлая берёза: на фоне тёмного устья печи и чугунка её видно
  const wood = M('#e2bf86');
  part(g, new THREE.CylinderGeometry(0.016, 0.02, 0.5, 7), wood, 0, 0.25, 0);
  part(g, new THREE.SphereGeometry(0.024, 7, 5), wood, 0, 0.005, 0);                  // набалдашник
  const bowl = new THREE.SphereGeometry(0.075, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  part(g, bowl, M('#e2bf86', { side: THREE.DoubleSide, k: 'd' }), 0, 0.53, 0.045, Math.PI, 0, 0);
  part(g, new THREE.TorusGeometry(0.075, 0.008, 4, 14), M('#c99a5e'), 0, 0.53, 0.045, Math.PI / 2, 0, 0);   // ободок черпака
  g.userData = { tip: new THREE.Vector3(0, 0.53, 0.045) };
  return g;
}

// Ведро колодца: деревянное, с дужкой; вода — setFill
export function wellBucket() {
  const g = new THREE.Group(); g.name = 'prop_wellbucket';
  const wood = M('#8c6239'), band = M('#4a4d50', { m: 0.3 });
  part(g, new THREE.CylinderGeometry(0.11, 0.09, 0.18, 10, 1, true), M('#8c6239', { side: THREE.DoubleSide, k: 'd' }), 0, 0.09, 0);
  part(g, new THREE.CircleGeometry(0.09, 10), wood, 0, 0.004, 0, -Math.PI / 2, 0, 0);
  for (const y of [0.04, 0.15]) part(g, new THREE.TorusGeometry(y > 0.1 ? 0.106 : 0.096, 0.007, 4, 12), band, 0, y, 0, Math.PI / 2, 0, 0);
  part(g, new THREE.TorusGeometry(0.11, 0.005, 4, 10, Math.PI), band, 0, 0.18, 0);
  const water = part(g, new THREE.CircleGeometry(0.1, 12), M('#5d9fc4', { r: 0.2, flat: false }), 0, 0.14, 0, -Math.PI / 2, 0, 0); water.castShadow = false;
  g.userData = { water };
  return g;
}

// Зёрнышко / семечко
export function seed() { const g = new THREE.Group(); part(g, new THREE.SphereGeometry(0.018, 6, 4), M('#e9d38a'), 0, 0, 0).scale.set(1, 0.7, 1.2); return g; }
