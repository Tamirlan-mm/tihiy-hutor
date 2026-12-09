/* =================================================================
   Сад за поленницей: саженцы растут по стадии за ночь, если их полили,
   взрослое дерево даёт плоды; полил — созреют быстрее.
   ================================================================= */
import * as THREE from 'three';

let G = null;
export const TREES = {
  apple:  { name: 'Яблоня', sapName: 'Саженец яблони', model: 'Apple', fruit: 'apple', fruitName: 'яблоки', f: ['яблоко', 'яблока', 'яблок'], sap: 120, n: [3, 4], cd: 2, hint: 'плоды каждый день-два' },
  orange: { name: 'Апельсин', sapName: 'Саженец апельсина', model: 'Orange', fruit: 'orange', fruitName: 'апельсины', f: ['апельсин', 'апельсина', 'апельсинов'], sap: 190, n: [2, 3], cd: 2, hint: 'плоды каждый день-два, дороже яблок' },
};
export const PLOTS = [[-20.5, 7.2], [-17.5, 7.2], [-14.5, 7.2], [-20.5, 11.8], [-17.5, 11.8], [-14.5, 11.8]];
const SCALE = 1.4;
const objs = [];   // { mound, holder, key, col }

export function init(ctx) { G = ctx; }

export function build() {
  const soilTex = G.makeSoilTexture();
  PLOTS.forEach(([x, z], i) => {
    const mat = new THREE.MeshStandardMaterial({ color: '#7a5636', map: soilTex, roughness: 1 });
    const mound = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.74, 0.1, 18), mat); mound.position.set(x, 0.05, z); mound.receiveShadow = true; G.scene.add(mound);
    const holder = new THREE.Group(); holder.position.set(x, 0.08, z); G.scene.add(holder);
    objs.push({ mound, mat, holder, key: '#', col: { x, z, r: 0.35 }, pop: 1 });
    G.inter.push({ id: 'tree' + i, x, z, r: 1.25, label: () => label(i), ok: () => ok(i), act: () => act(i) });
  });
  // ящик с яблоками и табличка у входа в сад
  G.make('Crate', { h: 0.55, x: -12.9, z: 9.6, r: 0.3 });
  for (let k = 0; k < 5; k++) G.make(k % 2 ? 'Apple_Crop' : 'Orange_Crop', { h: 0.15, x: -12.9 + Math.cos(k * 1.3) * 0.17, z: 9.6 + Math.sin(k * 1.3) * 0.17, y: 0.55, r: k });
  G.colliders.push({ x: -12.9, z: 9.6, r: 0.45 });
  G.pathStrip([[-10.8, 1.5], [-12.6, 5.2], [-14.2, 9.4]], 0.5);
}

const tree = i => G.S.orchard[i];
function sapKind() { const s = G.S.saplings; if ((s[G.S.sapSel] || 0) > 0) return G.S.sapSel; return Object.keys(TREES).find(k => (s[k] || 0) > 0) || null; }
function label(i) {
  const t = tree(i);
  if (!t.k) { const k = sapKind(); return k ? `Посадить: ${TREES[k].name.toLowerCase()}` : 'Место под деревце — саженцы в лавке'; }
  const d = TREES[t.k];
  if (t.st < 2) return t.w ? `${d.name} подрастёт к утру` : G.S.water > 0 ? `Полить: ${d.name.toLowerCase()}` : 'Лейка пуста — к колодцу';
  if (t.fr) return `Собрать ${d.fruitName}`;
  return t.w ? `${d.fruitName[0].toUpperCase() + d.fruitName.slice(1)} зреют…` : G.S.water > 0 ? 'Полить — плоды созреют быстрее' : `${d.fruitName[0].toUpperCase() + d.fruitName.slice(1)} зреют…`;
}
function ok(i) {
  const t = tree(i);
  if (!t.k) return !!sapKind();
  if (t.fr) return true;
  return !t.w && G.S.water > 0;
}
function act(i) {
  const t = tree(i), [x, z] = PLOTS[i], S = G.S;
  if (!t.k) return G.actAnim('plant', 0.85, () => {
    const k = sapKind(); if (!k || t.k) return;   // coop: лунку уже занял другой
    S.saplings[k]--; Object.assign(t, { k, st: 0, w: false, fr: false, cd: 0 });
    G.sfx('dig_' + (1 + (Math.random() * 2 | 0)), 0.7); G.popAt(x, 1.3, z, TREES[k].name); refresh(i); G.updateBar();
  });
  if (t.fr) return G.actAnim('harvest', 0.85, () => {
    if (!t.fr || !TREES[t.k]) return;   // coop: пока шли, собрал другой
    const d = TREES[t.k], n = d.n[0] + (Math.random() * (d.n[1] - d.n[0] + 1) | 0);
    S.prod[d.fruit] = (S.prod[d.fruit] || 0) + n; t.fr = false; t.cd = d.cd;
    G.sfx('pop_' + (1 + (Math.random() * 2 | 0)), 0.8); G.popAt(x, 2.2, z, `+${G.ru(n, d.f)}`);
    for (let k = 0; k < Math.min(3, n); k++) setTimeout(() => G.fly(d.model + '_Crop', x + G.rand(-0.5, 0.5), 1.6, z + G.rand(-0.5, 0.5), 0.2), k * 120);
    G.progress('fruit'); refresh(i); G.updateBar();
  });
  if (!t.w && S.water > 0) return G.actAnim('water', 0.8, () => {
    if (t.w || !t.k) return;   // coop: уже полил другой
    S.water--; t.w = true; G.splash(x, z); G.sfx('water_2', 0.45); if (t.st < 2) G.progress('tree'); refresh(i); G.updateBar();
  });
}

function refresh(i) {
  const o = objs[i], t = tree(i);
  const key = t.k ? `${t.k}${t.st}${t.st >= 2 ? (t.fr ? 'f' : 'h') : ''}` : '';
  if (o.key !== key) {
    o.holder.clear(); o.key = key;
    if (t.k) {
      const d = TREES[t.k], name = t.st === 0 ? d.model + '_2' : t.st === 1 ? d.model + '_3' : t.fr ? d.model + '_4' : d.model + '_Harvested';
      const m = G.make(name, { s: SCALE, noAdd: true }); m.rotation.y = i * 1.7; o.holder.add(m); o.pop = 0;
    }
  }
  o.mat.color.set(t.w ? '#4f3620' : '#7a5636');
  const ci = G.colliders.indexOf(o.col);
  if (t.k && ci < 0) G.colliders.push(o.col); else if (!t.k && ci >= 0) G.colliders.splice(ci, 1);
}
export function refreshAll() { if (!objs.length || !G.S.orchard) return; for (let i = 0; i < PLOTS.length; i++) { objs[i].key = '#'; refresh(i); } }

export function update(dt) {
  const S = G.S; if (!objs.length) return;
  for (let i = 0; i < PLOTS.length; i++) {
    const t = tree(i), o = objs[i];
    if (S.rain > 0 && t.k && !t.w && !t.fr) { t.w = true; refresh(i); }
    if (o.pop < 1) { o.pop = Math.min(1, o.pop + dt * 2.5); const k = o.pop; o.holder.scale.setScalar(0.7 + 0.3 * (1 - Math.pow(1 - k, 3)) + Math.sin(k * Math.PI) * 0.06); }
  }
}

// утро: политые деревца подрастают, у взрослых зреют плоды
export function newDay() {
  let grew = 0, ripe = 0;
  for (let i = 0; i < PLOTS.length; i++) {
    const t = tree(i); if (!t.k) continue;
    if (t.st < 2) { if (t.w) { t.st++; grew++; if (t.st >= 2) { t.fr = true; ripe++; } } }
    else if (!t.fr) { t.cd -= t.w ? 2 : 1; if (t.cd <= 0) { t.fr = true; ripe++; } }
    t.w = false;
  }
  refreshAll();
  if (ripe) return 'В саду созрели плоды.';
  if (grew) return 'Деревца в саду подросли.';
  return '';
}
export const youngCount = () => (G.S.orchard || []).filter(t => t.k && t.st < 2).length;
export const fruitCount = () => (G.S.orchard || []).filter(t => t.k && t.fr).length;
