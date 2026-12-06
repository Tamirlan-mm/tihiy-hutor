// FBX → GLB для животных (один раз, офлайн): THREE_DIR=<путь к npm-пакету three@0.170> node tools/fbx2glb.mjs assets/cow.fbx assets/cow.glb
// Собирает треугольники по материалу (FBX даёт ~100 групп на модель), оставляет клипы Idle/WalkSlow/Walk.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const NM = pathToFileURL((process.env.THREE_DIR || '../node_modules/three').replace(/\/?$/, '/')).href;
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then(r => { this.result = r; this.onloadend && this.onloadend(); this.onload && this.onload({ target: this }); }); } readAsDataURL(b) { b.arrayBuffer().then(r => { this.result = 'data:' + (b.type || 'application/octet-stream') + ';base64,' + Buffer.from(r).toString('base64'); this.onloadend && this.onloadend(); }); } };
const THREE = await import(NM + 'build/three.module.js');
const { FBXLoader } = await import(NM + 'examples/jsm/loaders/FBXLoader.js');
const { GLTFExporter } = await import(NM + 'examples/jsm/exporters/GLTFExporter.js');
const [, , inp, out] = process.argv;
const buf = fs.readFileSync(inp);
const o = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
let meshes = 0, bones = 0; o.traverse(m => { if (m.isMesh) meshes++; if (m.isBone) bones++; });
console.log(inp, 'meshes', meshes, 'bones', bones, 'clips', o.animations.map(c => c.name + ':' + c.tracks.length + ':' + c.duration.toFixed(2)).join(' '));
// FBX даёт сотни мелких групп материалов (cow ≈ 100 вызовов отрисовки) — собираем треугольники по материалу
const { mergeVertices } = await import(NM + 'examples/jsm/utils/BufferGeometryUtils.js');
o.traverse(m => {
  if (!m.isMesh || !m.geometry.groups.length) return;
  const g0 = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, mats = [].concat(m.material);
  const byMat = mats.map(() => []);
  for (const gr of g0.groups) for (let v = gr.start; v < gr.start + gr.count; v++) byMat[gr.materialIndex ?? 0].push(v);
  const g = new THREE.BufferGeometry(), order = byMat.flat();
  for (const [name, a] of Object.entries(g0.attributes)) {
    const it = a.itemSize, arr = new a.array.constructor(order.length * it);
    order.forEach((v, i) => { for (let k = 0; k < it; k++) arr[i * it + k] = a.array[v * it + k]; });
    g.setAttribute(name, new THREE.BufferAttribute(arr, it, a.normalized));
  }
  let start = 0; const used = [];
  byMat.forEach((l, mi) => { if (!l.length) return; g.addGroup(start, l.length, used.length); used.push(mats[mi]); start += l.length; });
  const before = g0.groups.length;
  const gi = mergeVertices(g, 1e-6); gi.clearGroups(); 
  // mergeVertices сохраняет порядок индексов, группы по тем же диапазонам
  start = 0; byMat.filter(l => l.length).forEach((l, i) => { gi.addGroup(start, l.length, i); start += l.length; });
  m.geometry = gi; m.material = used.length === 1 ? used[0] : used;
  console.log('  groups', before, '->', gi.groups.length, 'verts', g0.attributes.position.count, '->', gi.attributes.position.count);
});
o.animations = o.animations.filter(c => /\|(Idle|WalkSlow|Walk)$/.test(c.name));
const glb = await new GLTFExporter().parseAsync(o, { binary: true, animations: o.animations, onlyVisible: false });
fs.writeFileSync(out, Buffer.from(glb)); console.log('->', out, glb.byteLength);
