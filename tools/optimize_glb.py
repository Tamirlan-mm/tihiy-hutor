"""Ужимает GLB без новых расширений-декодеров (читается штатным GLTFLoader three r170):
  * одинаковые картинки — одна (в nature.glb 28 текстур, уникальных 10);
  * картинки → WebP (EXT_texture_webp: GLTFLoader поддерживает сам): цвет q94, альфа без потерь, exact;
  * TEXCOORD_n убираются у примитивов, чей материал без текстур;
  * --drop Имя,Имя — выкинуть узлы-модели, которых нет в игре;
  * всё недостижимое (меши, аксессоры, материалы, картинки) выбрасывается, буфер собирается заново.
Запуск (нужен Pillow):  py -3.12 tools/optimize_glb.py assets/nature.glb [--drop A,B] [--no-webp] [-o out.glb]
"""
import argparse, hashlib, io, json, struct, sys
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('-o', '--out'); ap.add_argument('--drop', default='')
ap.add_argument('--no-webp', action='store_true'); ap.add_argument('--q', type=int, default=94)
a = ap.parse_args()

raw = open(a.src, 'rb').read()
jlen = struct.unpack('<I', raw[12:16])[0]
J = json.loads(raw[20:20 + jlen])
BIN = raw[20 + jlen + 8:]
def view_bytes(bi):
    bv = J['bufferViews'][bi]; o = bv.get('byteOffset', 0); return BIN[o:o + bv['byteLength']]

# ---- 1. выкинуть узлы
drop = set(x for x in a.drop.split(',') if x)
dropped = set()
if drop:
    for i, n in enumerate(J['nodes']):
        if n.get('name') in drop: dropped.add(i)
    def kill(i):
        dropped.add(i)
        for c in J['nodes'][i].get('children', []): kill(c)
    for i in list(dropped): kill(i)
    for n in J['nodes']:
        if 'children' in n: n['children'] = [c for c in n['children'] if c not in dropped]
    for s in J.get('scenes', []): s['nodes'] = [c for c in s['nodes'] if c not in dropped]
    print('dropped nodes', len(dropped), sorted(J['nodes'][i].get('name') for i in dropped if J['nodes'][i].get('name') in drop))

# ---- 2. картинки: дубли → одна
imgs = J.get('images', [])
canon = {}; img_map = {}
for i, im in enumerate(imgs):
    h = hashlib.md5(view_bytes(im['bufferView'])).hexdigest()
    img_map[i] = canon.setdefault(h, i)
for t in J.get('textures', []):
    if 'source' in t: t['source'] = img_map[t['source']]
# одинаковые текстуры (источник+сэмплер) → одна
tex_canon = {}; tex_map = {}
for i, t in enumerate(J.get('textures', [])):
    tex_map[i] = tex_canon.setdefault((t.get('source'), t.get('sampler')), i)
def remap_tex(o):
    if isinstance(o, dict):
        for k, v in o.items():
            if k.endswith('Texture') and isinstance(v, dict) and 'index' in v: v['index'] = tex_map[v['index']]
            else: remap_tex(v)
    elif isinstance(o, list):
        for v in o: remap_tex(v)
remap_tex(J.get('materials', []))

def mat_has_tex(m):
    s = json.dumps(m); return '"index"' in s

# ---- 3. TEXCOORD у нетекстурных примитивов
stripped = 0
for m in J.get('meshes', []):
    for p in m['primitives']:
        mat = J['materials'][p['material']] if 'material' in p else {}
        if not mat_has_tex(mat):
            for k in [k for k in p['attributes'] if k.startswith('TEXCOORD_')]:
                del p['attributes'][k]; stripped += 1
print('stripped uv sets', stripped)

# ---- 4. достижимость и пересборка
used_nodes = set()
def walk(i):
    if i in used_nodes: return
    used_nodes.add(i)
    for c in J['nodes'][i].get('children', []): walk(c)
for s in J.get('scenes', []):
    for n in s['nodes']: walk(n)
# узлы, на которые ссылаются скины/анимации, тоже держим
for sk in J.get('skins', []):
    for j in sk['joints']: used_nodes.add(j)
for an in J.get('animations', []):
    for ch in an['channels']:
        if 'node' in ch['target']: used_nodes.add(ch['target']['node'])
used_meshes, used_skins, used_mats, used_acc = set(), set(), set(), set()
for i in used_nodes:
    n = J['nodes'][i]
    if 'mesh' in n: used_meshes.add(n['mesh'])
    if 'skin' in n: used_skins.add(n['skin'])
for mi in used_meshes:
    for p in J['meshes'][mi]['primitives']:
        used_acc.update(p['attributes'].values())
        if 'indices' in p: used_acc.add(p['indices'])
        for t in p.get('targets', []): used_acc.update(t.values())
        if 'material' in p: used_mats.add(p['material'])
for si in used_skins:
    if 'inverseBindMatrices' in J['skins'][si]: used_acc.add(J['skins'][si]['inverseBindMatrices'])
for an in J.get('animations', []):
    for s in an['samplers']: used_acc.update([s['input'], s['output']])
used_tex = set()
def collect_tex(o):
    if isinstance(o, dict):
        for k, v in o.items():
            if k.endswith('Texture') and isinstance(v, dict) and 'index' in v: used_tex.add(v['index'])
            else: collect_tex(v)
    elif isinstance(o, list):
        for v in o: collect_tex(v)
collect_tex([J['materials'][i] for i in used_mats])
used_img = set(J['textures'][t]['source'] for t in used_tex if 'source' in J['textures'][t])
used_samp = set(J['textures'][t]['sampler'] for t in used_tex if 'sampler' in J['textures'][t])

def order(s): return sorted(s)
NM = {o: n for n, o in enumerate(order(used_nodes))}
MM = {o: n for n, o in enumerate(order(used_meshes))}
SKM = {o: n for n, o in enumerate(order(used_skins))}
MTM = {o: n for n, o in enumerate(order(used_mats))}
AM = {o: n for n, o in enumerate(order(used_acc))}
TM = {o: n for n, o in enumerate(order(used_tex))}
IM = {o: n for n, o in enumerate(order(used_img))}
SM = {o: n for n, o in enumerate(order(used_samp))}

out_bin = bytearray(); views = []
def add_view(data, target=None, stride=None):
    while len(out_bin) % 4: out_bin.append(0)
    v = {'buffer': 0, 'byteOffset': len(out_bin), 'byteLength': len(data)}
    if target: v['target'] = target
    if stride: v['byteStride'] = stride
    out_bin.extend(data); views.append(v); return len(views) - 1

CS = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT2': 4, 'MAT3': 9, 'MAT4': 16}
idx_acc, vert_acc = set(), set()
for mi in used_meshes:
    for p in J['meshes'][mi]['primitives']:
        if 'indices' in p: idx_acc.add(p['indices'])
        vert_acc.update(p['attributes'].values())
        for t in p.get('targets', []): vert_acc.update(t.values())
accessors = []
for o in order(used_acc):
    ac = dict(J['accessors'][o])
    if 'sparse' in ac: raise SystemExit('sparse accessors not supported')
    if 'bufferView' in ac:
        bv = J['bufferViews'][ac['bufferView']]
        esz = CS[ac['componentType']] * NC[ac['type']]
        stride = bv.get('byteStride', esz)
        src = view_bytes(ac['bufferView']); off = ac.get('byteOffset', 0)
        if stride == esz: data = src[off:off + esz * ac['count']]
        else: data = b''.join(src[off + i * stride: off + i * stride + esz] for i in range(ac['count']))
        ac['bufferView'] = add_view(data, 34963 if o in idx_acc else (34962 if o in vert_acc else None))
        ac.pop('byteOffset', None)
    accessors.append(ac)

images = []; webp_used = False; img_bytes_before = img_bytes_after = 0
for o in order(used_img):
    im = dict(imgs[o]); data = view_bytes(im['bufferView']); img_bytes_before += len(data)
    mime = im.get('mimeType', 'image/png')
    if not a.no_webp:
        I = Image.open(io.BytesIO(data)); I.load()
        has_alpha = I.mode in ('RGBA', 'LA', 'P') and I.convert('RGBA').getchannel('A').getextrema()[0] < 255
        buf = io.BytesIO()
        if has_alpha: I.convert('RGBA').save(buf, 'WEBP', quality=a.q, alpha_quality=100, exact=True, method=6)
        else: I.convert('RGB').save(buf, 'WEBP', quality=a.q, method=6)
        if buf.tell() < len(data): data = buf.getvalue(); mime = 'image/webp'; webp_used = True
    img_bytes_after += len(data)
    im['bufferView'] = add_view(data); im['mimeType'] = mime; im.pop('uri', None)
    images.append(im)
print('images', len(imgs), '->', len(images), 'bytes', img_bytes_before, '->', img_bytes_after)

textures = []
for o in order(used_tex):
    t = dict(J['textures'][o])
    if 'sampler' in t: t['sampler'] = SM[t['sampler']]
    src = IM[t['source']]
    if images[src]['mimeType'] == 'image/webp':
        t.pop('source'); t.setdefault('extensions', {})['EXT_texture_webp'] = {'source': src}
    else: t['source'] = src
    textures.append(t)
def fix_tex(o):
    if isinstance(o, dict):
        for k, v in o.items():
            if k.endswith('Texture') and isinstance(v, dict) and 'index' in v: v['index'] = TM[v['index']]
            else: fix_tex(v)
    elif isinstance(o, list):
        for v in o: fix_tex(v)
materials = [json.loads(json.dumps(J['materials'][o])) for o in order(used_mats)]
fix_tex(materials)
meshes = []
for o in order(used_meshes):
    m = json.loads(json.dumps(J['meshes'][o]))
    for p in m['primitives']:
        p['attributes'] = {k: AM[v] for k, v in p['attributes'].items()}
        if 'indices' in p: p['indices'] = AM[p['indices']]
        if 'material' in p: p['material'] = MTM[p['material']]
        if 'targets' in p: p['targets'] = [{k: AM[v] for k, v in t.items()} for t in p['targets']]
    meshes.append(m)
nodes = []
for o in order(used_nodes):
    n = dict(J['nodes'][o])
    if 'children' in n: n['children'] = [NM[c] for c in n['children'] if c in NM]
    if 'mesh' in n: n['mesh'] = MM[n['mesh']]
    if 'skin' in n: n['skin'] = SKM[n['skin']]
    nodes.append(n)
skins = []
for o in order(used_skins):
    s = dict(J['skins'][o]); s['joints'] = [NM[j] for j in s['joints']]
    if 'skeleton' in s: s['skeleton'] = NM[s['skeleton']]
    if 'inverseBindMatrices' in s: s['inverseBindMatrices'] = AM[s['inverseBindMatrices']]
    skins.append(s)
anims = []
for an in J.get('animations', []):
    an = json.loads(json.dumps(an))
    for s in an['samplers']: s['input'] = AM[s['input']]; s['output'] = AM[s['output']]
    for ch in an['channels']:
        if 'node' in ch['target']: ch['target']['node'] = NM[ch['target']['node']]
    anims.append(an)
scenes = [dict(s, nodes=[NM[n] for n in s['nodes']]) for s in J.get('scenes', [])]

J2 = {k: v for k, v in J.items() if k not in ('nodes', 'meshes', 'materials', 'accessors', 'bufferViews', 'buffers', 'images', 'textures', 'samplers', 'skins', 'animations', 'scenes', 'extensionsUsed', 'extensionsRequired')}
J2.update(scenes=scenes, nodes=nodes, meshes=meshes, accessors=accessors, bufferViews=views)
if materials: J2['materials'] = materials
if textures: J2['textures'] = textures
if images: J2['images'] = images
if used_samp: J2['samplers'] = [J['samplers'][o] for o in order(used_samp)]
if skins: J2['skins'] = skins
if anims: J2['animations'] = anims
ext_used = [e for e in J.get('extensionsUsed', []) if e != 'EXT_texture_webp']
ext_req = [e for e in J.get('extensionsRequired', []) if e != 'EXT_texture_webp']
if webp_used: ext_used.append('EXT_texture_webp'); ext_req.append('EXT_texture_webp')
if ext_used: J2['extensionsUsed'] = ext_used
if ext_req: J2['extensionsRequired'] = ext_req
while len(out_bin) % 4: out_bin.append(0)
J2['buffers'] = [{'byteLength': len(out_bin)}]
js = json.dumps(J2, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(out_bin)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(out_bin), 0x004E4942) + bytes(out_bin)
dst = a.out or a.src
open(dst, 'wb').write(glb)
print(a.src, len(raw), '->', dst, len(glb))
