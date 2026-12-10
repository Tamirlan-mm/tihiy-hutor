import * as THREE from 'three';
import { M } from './props.js';
import * as FX from './actionfx.js';

/* =================================================================
   Ужин за столом: у каждого блюда своя посуда, своя еда и свой способ есть.

   ложкой — рагу, каша, уха, грибной суп (над миской пар, гуща убывает);
   вилкой — салат (листья и дольки уменьшаются по одному);
   руками — хлеб (отламывает ломти, буханка короче) и пирог (берёт кусок,
            в пироге появляется вырез);
   из кружки — морс (подносит к губам, наклоняет, уровень падает).

   makeMeal(id, at, face) → { update(dt, r, t), stop() } — сценарий для слоя
   действий (actions.js), идёт, пока герой сидит.
   at — центр тарелки на столе (мир), face — угол, куда смотрит сидящий.
   ================================================================= */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sio = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
const mesh = (g, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

/* ---------- посуда ---------- */
function bowl(g, color = '#8a5a3a', r = 0.085) {
  const pts = [V(0, 0), V(r * 0.55, 0), V(r * 0.62, 0.008), V(r * 0.95, 0.045), V(r, 0.062), V(r * 0.93, 0.064), V(r * 0.88, 0.05), V(0, 0.02)].map(p => new THREE.Vector2(p.x, p.y));
  mesh(g, new THREE.LatheGeometry(pts, 18), M(color, { flat: false, side: THREE.DoubleSide, k: 'bowl' }));
  return { top: 0.05, r: r * 0.86 };
}
function plate(g, color = '#e9e2d0', r = 0.12) {
  mesh(g, new THREE.CylinderGeometry(r, r * 0.8, 0.012, 22), M(color, { flat: false }), 0, 0.006, 0);
  return 0.012;
}
// «поверхность» супа/каши, опускается по мере еды
function surface(g, b, color, opts = {}) {
  const m = mesh(g, new THREE.CircleGeometry(b.r, 20), new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.35, metalness: 0 }), 0, b.top, 0);
  m.rotation.x = -Math.PI / 2; m.castShadow = false;
  return m;
}
function bits(g, n, make, rad, y) {
  const out = [];
  for (let i = 0; i < n; i++) { const a = rnd() * 6.283, d = Math.sqrt(rnd()) * rad, m = make(i); m.position.set(Math.cos(a) * d, y, Math.sin(a) * d); m.rotation.set(rnd() * 0.6, rnd() * 6.28, rnd() * 0.6); g.add(m); out.push(m); }
  return out;
}

/* ---------- приборы (в руке: рукоять вдоль +Y, рабочий конец на +Y) ---------- */
function spoon() {
  const g = new THREE.Group(), w = M('#c99a5e');
  mesh(g, new THREE.CylinderGeometry(0.005, 0.007, 0.13, 6), w, 0, 0.065, 0);
  const b = mesh(g, new THREE.SphereGeometry(0.02, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M('#c99a5e', { side: THREE.DoubleSide, k: 's' }), 0, 0.14, 0.006);
  b.scale.set(1, 0.55, 1.35); b.rotation.x = Math.PI;
  return g;
}
function fork() {
  const g = new THREE.Group(), m = M('#b8bcc0', { m: 0.6, r: 0.35 });
  mesh(g, new THREE.BoxGeometry(0.008, 0.11, 0.004), m, 0, 0.055, 0);
  mesh(g, new THREE.BoxGeometry(0.026, 0.012, 0.004), m, 0, 0.115, 0);
  for (const x of [-0.011, -0.004, 0.004, 0.011]) mesh(g, new THREE.BoxGeometry(0.003, 0.03, 0.003), m, x, 0.135, 0);
  return g;
}

/* ---------- блюда ---------- */
const SOUP = (color, extra) => (g) => {
  plate(g, '#d9cdb4', 0.115);
  const b = bowl(g, '#7c4f31'), soup = surface(g, b, color.base, { rough: color.rough });
  const bitsList = extra(g, b);
  return {
    tool: 'spoon', steam: true, fill: '#' + new THREE.Color(color.base).getHexString(),
    bite(k) { soup.position.y = b.top - 0.032 * k; soup.scale.setScalar(1 - 0.28 * k); bitsList.forEach((m, i) => { m.visible = i / bitsList.length >= k * 0.95; m.position.y = soup.position.y + 0.004; }); },
    scoop: V(0, b.top, 0),
  };
};
export const DISHES = {   // [events] export — блюда новых рецептов добавляет events.js (eventprops.js: eventDishes)
  stew: SOUP({ base: '#9c4a24', rough: 0.45 }, (g, b) => bits(g, 9, i => new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.012, 0.016), M(i % 3 ? '#e98b2c' : '#d8c14a')), b.r * 0.8, b.top + 0.004)),
  porridge: SOUP({ base: '#e29b3a', rough: 0.7 }, (g, b) => { const butter = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.01, 0.024), M('#f6e27a')); butter.position.set(0.01, b.top + 0.005, -0.008); butter.rotation.y = 0.5; g.add(butter); return [butter, ...bits(g, 5, () => new THREE.Mesh(new THREE.SphereGeometry(0.006, 5, 4), M('#7a4a22')), b.r * 0.7, b.top + 0.003)]; }),
  ukha: SOUP({ base: '#d8b35a', rough: 0.15 }, (g, b) => [
    ...bits(g, 4, () => new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.02), M('#f1e6d2')), b.r * 0.6, b.top + 0.004),
    ...bits(g, 4, () => new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.004, 8), M('#e98b2c')), b.r * 0.75, b.top + 0.003),
    ...bits(g, 7, () => new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.002, 0.004), M('#4f8a3a')), b.r * 0.8, b.top + 0.004)]),
  mushsoup: SOUP({ base: '#cdb592', rough: 0.55 }, (g, b) => bits(g, 6, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), M('#7a5232')); m.scale.y = 0.6; return m; }, b.r * 0.75, b.top + 0.002)),
  salad(g) {
    plate(g, '#d9cdb4', 0.115); const b = bowl(g, '#a0794e', 0.09);
    const leaves = bits(g, 9, () => { const m = new THREE.Mesh(new THREE.CircleGeometry(0.024, 6), M(rnd() < 0.5 ? '#7cbf4f' : '#5aa23c', { side: THREE.DoubleSide, k: 'leaf' })); return m; }, b.r * 0.7, b.top - 0.006);
    const tom = bits(g, 4, () => new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 10), M('#d8452e')), b.r * 0.6, b.top + 0.004);
    const car = bits(g, 4, () => new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.006), M('#e98b2c')), b.r * 0.6, b.top + 0.006);
    const all = [...leaves, ...tom, ...car].sort(() => rnd() - 0.5);
    return { tool: 'fork', bite(k) { all.forEach((m, i) => { m.visible = i / all.length >= k; }); }, scoop: V(0, b.top, 0), fill: '#6fb04a' };
  },
  bread(g) {
    plate(g, '#a0794e', 0.13);   // доска
    const loaf = new THREE.Group(); loaf.position.y = 0.012; g.add(loaf);
    const crust = mesh(loaf, new THREE.CapsuleGeometry(0.045, 0.1, 4, 10), M('#b9773c', { flat: false }), 0, 0.04, 0);
    crust.rotation.z = Math.PI / 2; crust.scale.set(1, 1, 0.85);
    const cut = mesh(loaf, new THREE.CircleGeometry(0.042, 14), M('#f1dcae'), 0.074, 0.04, 0); cut.rotation.y = Math.PI / 2;
    return {
      tool: 'hand', piece: () => { const p = new THREE.Group(); mesh(p, new THREE.BoxGeometry(0.035, 0.05, 0.016), M('#f1dcae'), 0, 0.03, 0); mesh(p, new THREE.BoxGeometry(0.038, 0.012, 0.018), M('#b9773c'), 0, 0.058, 0); return p; },
      crumbs: '#d9a861',
      bite(k) { const s = 1 - 0.8 * k; crust.scale.set(1, s * 0.95 + 0.05, 0.85); crust.position.x = -0.07 * (1 - s); cut.position.x = 0.074 - 0.14 * (1 - s); },
      scoop: V(0.06, 0.05, 0),
    };
  },
  pie(g) {
    plate(g, '#e9e2d0', 0.125);
    const top = mesh(g, new THREE.CylinderGeometry(0.1, 0.095, 0.035, 24, 1, false, 0, Math.PI * 2), M('#d99a4a', { flat: false }), 0, 0.03, 0);
    const lat = new THREE.Group(); g.add(lat); lat.position.y = 0.049;
    for (let i = -3; i <= 3; i++) for (const r of [0, Math.PI / 2]) { const s = mesh(lat, new THREE.BoxGeometry(0.19 * Math.cos(i * 0.21), 0.004, 0.008), M('#c07a32'), 0, 0, i * 0.026); s.position.applyAxisAngle(V(0, 1, 0), r); s.rotation.y = r; s.castShadow = false; }
    const fill = mesh(g, new THREE.CylinderGeometry(0.094, 0.094, 0.028, 24), M('#8a2f2a', { flat: false }), 0, 0.03, 0);
    return {
      tool: 'hand', piece: () => { const p = new THREE.Group(); const w = mesh(p, new THREE.CylinderGeometry(0.06, 0.06, 0.03, 6, 1, false, 0, 0.7), M('#d99a4a'), 0, 0.03, 0); w.rotation.x = Math.PI / 2; mesh(p, new THREE.BoxGeometry(0.02, 0.012, 0.03), M('#8a2f2a'), 0, 0.03, 0.006); return p; },
      crumbs: '#e2a85a',
      bite(k) { const a = Math.PI * 2 * (1 - k * 0.92); for (const m of [top, fill]) { m.geometry.dispose(); m.geometry = new THREE.CylinderGeometry(m === top ? 0.1 : 0.094, m === top ? 0.095 : 0.094, m === top ? 0.035 : 0.028, 24, 1, false, 0, a); } lat.scale.setScalar(1 - k * 0.6); lat.visible = k < 0.8; },
      scoop: V(0.05, 0.04, 0.03),
    };
  },
  mors(g) {
    plate(g, '#e9e2d0', 0.1);
    for (let i = 0; i < 6; i++) mesh(g, new THREE.SphereGeometry(0.009, 6, 5), M(i % 2 ? '#7a1f3a' : '#3b2a6b'), 0.05 + Math.cos(i) * 0.02, 0.018, -0.03 + Math.sin(i * 2) * 0.02);
    const mug = new THREE.Group(); g.add(mug); mug.position.set(-0.02, 0.012, 0.01);
    mesh(mug, new THREE.CylinderGeometry(0.038, 0.034, 0.1, 16, 1, true), M('#b5683a', { side: THREE.DoubleSide, k: 'mug' }), 0, 0.05, 0);
    mesh(mug, new THREE.CylinderGeometry(0.034, 0.034, 0.006, 16), M('#b5683a'), 0, 0.003, 0);
    const h = mesh(mug, new THREE.TorusGeometry(0.022, 0.006, 6, 12, Math.PI), M('#9c5530'), 0.04, 0.055, 0); h.rotation.z = -Math.PI / 2;
    const drink = mesh(mug, new THREE.CircleGeometry(0.035, 16), new THREE.MeshStandardMaterial({ color: '#6e1730', roughness: 0.15 }), 0, 0.09, 0); drink.rotation.x = -Math.PI / 2; drink.castShadow = false;
    return { tool: 'mug', mug, bite(k) { drink.position.y = 0.09 - 0.08 * k; drink.scale.setScalar(1 - 0.06 * k); drink.visible = k < 0.98; }, scoop: V(-0.02, 0.07, 0.01) };
  },
  /* ---- из яиц и мёда (critters.js) ---- */
  // омлет — сложенный полукругом, вилкой по дольке, с зеленью
  omelet(g) {
    plate(g, '#e9e2d0', 0.12);
    const parts = [];
    for (let i = 0; i < 5; i++) parts.push(mesh(g, new THREE.CylinderGeometry(0.085, 0.085, 0.022, 3, 1, false, i / 5 * Math.PI, Math.PI / 5), M('#f2cf5a', { flat: false }), -0.01, 0.024, 0));
    const herbs = [];
    for (let i = 0; i < 7; i++) { const a = (i + 0.5) / 7 * Math.PI, d = 0.025 + rnd() * 0.045, m = mesh(g, new THREE.BoxGeometry(0.012, 0.003, 0.006), M('#4f8a3a'), -0.01 + Math.sin(a) * d, 0.036, Math.cos(a) * d); m.rotation.y = rnd() * 6; m.userData.a = a; herbs.push(m); }
    return { tool: 'fork', fill: '#f2cf5a', scoop: V(0.03, 0.03, 0),
      bite(k) { parts.forEach((m, i) => { m.visible = i / parts.length >= k; }); herbs.forEach(m => { m.visible = m.userData.a / Math.PI >= k; }); } };
  },
  // блины стопкой, сверху мёд; вилкой — блин за блином
  bliny(g) {
    plate(g, '#e9e2d0', 0.12);
    const stack = [], H = 0.008;
    for (let i = 0; i < 5; i++) stack.push(mesh(g, new THREE.CylinderGeometry(0.074 - i * 0.002, 0.077, H, 16), M(i % 2 ? '#e8b766' : '#dca456', { flat: false }), (rnd() - 0.5) * 0.01, 0.016 + i * H, (rnd() - 0.5) * 0.01));
    const honey = mesh(g, new THREE.CylinderGeometry(0.045, 0.05, 0.004, 14), new THREE.MeshStandardMaterial({ color: '#e89a1c', roughness: 0.15 }), 0, 0.014 + 5 * H, 0); honey.castShadow = false;
    for (let i = 0; i < 3; i++) { const a = i * 2.1, d = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 4), honey.material); d.position.set(Math.cos(a) * 0.07, -0.004, Math.sin(a) * 0.07); d.scale.y = 1.8; stack[4].add(d); }   // капли мёда по краю верхнего блина
    const sc = V(0, 0.016 + 5 * H, 0);
    return { tool: 'fork', fill: '#e0ad5c', scoop: sc,
      bite(k) { const n = Math.max(0, Math.ceil(stack.length * (1 - k) - 1e-6)); stack.forEach((m, i) => { m.visible = i < n; }); honey.visible = n > 0; honey.position.y = 0.012 + n * H; sc.y = 0.012 + n * H; } };
  },
  // медовик — кусок слоёного торта, руками
  medovik(g) {
    plate(g, '#e9e2d0', 0.11);
    const sl = new THREE.Group(); sl.position.set(0, 0.012, -0.045); g.add(sl);
    for (let i = 0; i < 7; i++) mesh(sl, new THREE.CylinderGeometry(0.1, 0.1, 0.011, 6, 1, false, -0.42, 0.84), M(i % 2 ? '#f3e3c0' : '#c98a3e', { flat: false }), 0, 0.006 + i * 0.011, 0);
    mesh(sl, new THREE.CylinderGeometry(0.1, 0.1, 0.004, 6, 1, false, -0.42, 0.84), M('#a8652a'), 0, 0.08, 0);
    return { tool: 'hand', crumbs: '#c98a3e',
      piece: () => { const p = new THREE.Group(); for (let i = 0; i < 4; i++) mesh(p, new THREE.BoxGeometry(0.03, 0.011, 0.03), M(i % 2 ? '#f3e3c0' : '#c98a3e'), 0, 0.02 + i * 0.011, 0); return p; },
      bite(k) { const s = 1 - 0.82 * k; sl.scale.set(s, 1, s); }, scoop: V(0, 0.06, 0.02) };
  },
  // сбитень — горячий медовый напиток в кружке, с корицей
  sbiten(g) {
    plate(g, '#e9e2d0', 0.1);
    const cin = mesh(g, new THREE.CylinderGeometry(0.006, 0.006, 0.07, 5), M('#8a4a22'), 0.05, 0.018, -0.03); cin.rotation.set(0, 0.6, Math.PI / 2);
    const mug = new THREE.Group(); g.add(mug); mug.position.set(-0.02, 0.012, 0.01);
    mesh(mug, new THREE.CylinderGeometry(0.038, 0.034, 0.1, 16, 1, true), M('#5d7f9e', { side: THREE.DoubleSide, k: 'mug2' }), 0, 0.05, 0);
    mesh(mug, new THREE.CylinderGeometry(0.034, 0.034, 0.006, 16), M('#5d7f9e'), 0, 0.003, 0);
    const h = mesh(mug, new THREE.TorusGeometry(0.022, 0.006, 6, 12, Math.PI), M('#4c6c8a'), 0.04, 0.055, 0); h.rotation.z = -Math.PI / 2;
    const drink = mesh(mug, new THREE.CircleGeometry(0.035, 16), new THREE.MeshStandardMaterial({ color: '#7a3f16', roughness: 0.15 }), 0, 0.09, 0); drink.rotation.x = -Math.PI / 2; drink.castShadow = false;
    return { tool: 'mug', mug, steam: true, bite(k) { drink.position.y = 0.09 - 0.08 * k; drink.visible = k < 0.98; }, scoop: V(-0.02, 0.07, 0.01) };
  },
};

/* ---------- сценарий еды ---------- */
const BITES = 5, CYCLE = 2.3, START = 1.3;
export function makeMeal(id, at, face, world) {
  const g = new THREE.Group(); g.position.copy(at); g.rotation.y = face; world.add(g);
  const d = (DISHES[id] || DISHES.stew)(g);
  let tool = d.tool === 'spoon' ? spoon() : d.tool === 'fork' ? fork() : null;
  if (tool) { world.add(tool); tool.visible = false; }
  let piece = null, eaten = 0, steamT = 0;
  const at0 = at.clone();
  const scoopW = () => d.scoop.clone().applyAxisAngle(V(0, 1, 0), face).add(at0);
  return {
    update(dt, r, t) {
      const w = clamp((t - 0.9) / 0.5, 0, 1);
      if (d.steam && (steamT -= dt) <= 0 && eaten < BITES) { steamT = 0.45; FX.steam(at0.clone().add(V(0, 0.08, 0)), 1); }
      const head = r.pos('Head'), fwd = r.dirW(0, 0, 1), mouth = head.clone().addScaledVector(fwd, 0.13).add(V(0, -0.07, 0));
      // левая рука лежит на столе у тарелки
      r.ik('L', at0.clone().add(r.dirW(-0.2, 0.04, -0.06)), r.W(-0.6, 0.3, -0.3), w * 0.9);
      if (t < START || eaten >= BITES) {
        // ждём / поели: правая рядом с тарелкой, взгляд на еду или вперёд
        r.ik('R', at0.clone().add(r.dirW(0.17, 0.04, -0.05)), r.W(0.6, 0.3, -0.3), w * 0.9);
        r.look(eaten >= BITES ? head.clone().addScaledVector(fwd, 2).add(V(0, -0.2, 0)) : at0, w * 0.6);
        if (tool) tool.visible = false;
        if (d.mug) { d.mug.position.set(-0.02, 0.012, 0.01); d.mug.rotation.set(0, 0, 0); if (d.mug.parent !== g) g.attach(d.mug); }
        return;
      }
      const c = (t - START) / CYCLE, n = Math.floor(c), p = c - n;
      if (n > eaten) { eaten = n; d.bite(Math.min(1, eaten / BITES)); if (piece) { piece.removeFromParent(); piece = null; } }
      if (eaten >= BITES) return;
      // фазы укуса: 0–.3 к тарелке, .3–.55 ко рту, .55–.78 жуём у рта, .78–1 обратно
      const sc = scoopW(), rest = at0.clone().add(r.dirW(0.12, 0.08, -0.1));
      let tip;
      if (p < 0.3) tip = rest.clone().lerp(sc, sio(p / 0.3));
      else if (p < 0.55) tip = sc.clone().lerp(mouth, sio((p - 0.3) / 0.25));
      else if (p < 0.78) tip = mouth.clone().add(V(0, Math.sin((p - 0.55) * 40) * 0.004, 0));
      else tip = mouth.clone().lerp(rest, sio((p - 0.78) / 0.22));
      const near = p > 0.45 && p < 0.86;   // у рта
      r.spine(0.1 + 0.08 * Math.sin(Math.min(1, p / 0.3) * Math.PI) * (p < 0.3 ? 1 : 0), 0, 0, w);
      r.look(p < 0.32 ? sc : mouth.clone().addScaledVector(fwd, 0.4), w * 0.8);
      if (d.tool === 'mug') {
        // кружку держим за ручку, у рта наклоняем
        if (d.mug.parent !== world) world.attach(d.mug);
        const lift = p < 0.18 ? 0 : clamp((p - 0.18) / 0.1, 0, 1);
        const cupP = sc.clone().lerp(tip, lift);   // середина кружки: со стола — к губам
        d.mug.position.copy(cupP).add(V(0, -0.058, 0));
        d.mug.rotation.set(0, face, 0); d.mug.rotateX(near ? -0.9 : 0);
        r.ik('R', cupP.clone().add(r.dirW(0.06, -0.02, -0.02)), r.W(0.6, 0.3, -0.3), w);
        return;
      }
      if (d.tool === 'hand') {
        // берём кусок руками: у тарелки он появляется в пальцах
        if (p >= 0.28 && !piece) { piece = d.piece(); world.add(piece); }
        if (piece) { piece.position.copy(tip).add(V(0, -0.03, 0)); piece.rotation.set(0, face, 0); piece.scale.setScalar(p > 0.66 ? 0.6 : 1); if (near && Math.random() < dt * 6) FX.solid('box', tip.clone(), V((Math.random() - 0.5) * 0.4, -0.2, (Math.random() - 0.5) * 0.4), V(0.006, 0.006, 0.006), d.crumbs, { life: 0.6, floor: at0.y + 0.01, spin: 6 }); }
        r.ik('R', tip.clone().add(r.dirW(0.03, -0.04, -0.05)), r.W(0.6, 0.3, -0.3), w);
        r.hand('R', fwd.clone().add(V(0, 0.4, 0)).normalize(), r.dirW(1, 0, 0), w * 0.5);
        return;
      }
      // ложка / вилка: рукоять от кисти к кончику
      tool.visible = true;
      const hand = tip.clone().add(r.dirW(0.05, -0.05, -0.11));
      const dir = tip.clone().sub(hand).normalize();
      tool.position.copy(hand).addScaledVector(dir, -0.01); tool.quaternion.setFromUnitVectors(V(0, 1, 0), dir);
      if (d.tool === 'spoon' && p > 0.28 && p < 0.6) { const fill = tool.userData.fill || (tool.userData.fill = (() => { const f = new THREE.Mesh(new THREE.CircleGeometry(0.014, 10), new THREE.MeshStandardMaterial({ color: d.fill, roughness: 0.3 })); f.position.set(0, 0.14, 0.008); f.rotation.x = -Math.PI / 2; tool.add(f); return f; })()); fill.visible = true; }
      else if (tool.userData.fill) tool.userData.fill.visible = false;
      r.ik('R', hand, r.W(0.6, 0.3, -0.3), w);
      r.hand('R', dir, r.dirW(1, 0, 0), w * 0.7);
    },
    stop() { g.removeFromParent(); if (d.mug) d.mug.removeFromParent(); if (tool) tool.removeFromParent(); if (piece) piece.removeFromParent(); },
  };
}
