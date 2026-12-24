"""Blender 5.3 asset build helpers. All arrays in this module are in glTF Y-up space."""
import ctypes as ct
import hashlib
import json
import struct
import subprocess
import tempfile
from copy import deepcopy
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
TERRAIN = ROOT / 'public/assets/v10/catan/variants'
ARCH = ROOT / 'public/assets/v10/catan_architecture'
ARCH_MANIFEST = ROOT / 'docs/visuals/architecture-source-manifest.json'
BASELINE = 'c1a8b46d1d5c16a41e5b1be3a8d655509a3d6575'
EXT = 'EXT_meshopt_compression'
TYPE = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def unpack(data):
    n = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20+n]), data[28+n:]


def original(path):
    data = path.read_bytes()
    if EXT in unpack(data)[0].get('extensionsUsed', []):
        data = subprocess.check_output(['git', 'show', f'{BASELINE}:{path.relative_to(ROOT)}'], cwd=ROOT)
    doc, binary = unpack(data)
    arrays = []
    for acc in doc['accessors']:
        view = doc['bufferViews'][acc['bufferView']]
        assert 'byteStride' not in view
        arr = np.frombuffer(binary, dtype=TYPE[acc['componentType']],
                            offset=view.get('byteOffset', 0) + acc.get('byteOffset', 0),
                            count=acc['count'] * WIDTH[acc['type']])
        arrays.append(arr.reshape(acc['count'], -1))
    return doc, arrays


def native(name, result, *args):
    fn = getattr(LIB, 'meshopt_' + name)
    fn.argtypes, fn.restype = args, result
    return fn


# Use the same meshoptimizer as Blender's exporter. Its default EXPONENTIAL
# filter rounds positions to 12 bits, so encode existing float streams directly.
lib_dir = Path(bpy.app.binary_path).resolve().parents[1] / 'Resources/lib'
LIB = ct.CDLL(str(lib_dir / 'libmeshoptimizer.dylib'))
P, S, U, F = ct.c_void_p, ct.c_size_t, ct.c_uint, ct.c_float
native('encodeVertexVersion', None, ct.c_int)(0)  # EXT bitstream version
vbound = native('encodeVertexBufferBound', S, S, S)
vencode = native('encodeVertexBufferLevel', S, P, S, P, S, S, ct.c_int, ct.c_int)
ibound = native('encodeIndexSequenceBound', S, S, S)
iencode = native('encodeIndexSequence', S, P, S, P, S)


tbound = native('encodeIndexBufferBound', S, S, S)
tencode = native('encodeIndexBuffer', S, P, S, P, S)
cache_strip = native('optimizeVertexCacheStrip', None, P, P, S, S)


def palette_order(attributes, indices, face_key, *, paint_index=None):
    # Only coalesce identical full vertex tuples, including split normals.
    packed = np.column_stack(attributes)
    _, keep, remap = np.unique(packed, axis=0, return_index=True, return_inverse=True)
    indices = remap.ravel()[indices.reshape(-1, 3)].astype('I')
    # UVs participate in the weld, never in the paint grouping. A textured
    # stream without vertex colours can be reordered as one cache run.
    if paint_index is None:
        paint_index = next((i for i in range(len(attributes)-1, 1, -1)
                            if attributes[i].shape[1] in (3, 4)), None)
    group = np.zeros(len(indices), dtype=int)
    if paint_index is not None:
        palette = attributes[paint_index][keep][indices[:, 0]]
        group = np.unique(palette, axis=0, return_inverse=True)[1].ravel()
    order = np.lexsort((face_key, group))
    tri = indices[order]
    for run in np.split(tri, np.flatnonzero(np.diff(group[order])) + 1):
        source = run.copy()
        cache_strip(run.ctypes.data, source.ctypes.data, run.size, len(keep))
    flat = tri.ravel()
    first = np.unique(flat, return_index=True)[1]
    fetch = flat[np.sort(first)]
    remap = np.empty(len(keep), dtype='I')
    remap[fetch] = np.arange(len(fetch))
    return [a[keep[fetch]] for a in attributes] + [remap[flat].reshape(-1, 1)]


def decode_meshopt(data):
    """Decode our unfiltered accessor streams. Plain image views are unrelated."""
    doc, blob = unpack(data if isinstance(data, (bytes, bytearray)) else Path(data).read_bytes())
    arrays = []
    modes = {'ATTRIBUTES': 'VertexBuffer', 'INDICES': 'IndexSequence', 'TRIANGLES': 'IndexBuffer'}
    for acc in doc['accessors']:
        ext = doc['bufferViews'][acc['bufferView']]['extensions'][EXT]
        arr = np.empty((acc['count'], WIDTH[acc['type']]), TYPE[acc['componentType']])
        assert ext.get('filter', 'NONE') == 'NONE' and ext['buffer'] == 0
        assert (ext['count'], ext['byteStride']) == (len(arr), arr.strides[0])
        start = ext.get('byteOffset', 0)
        source = bytes(blob[start:start+ext['byteLength']])
        decode = native('decode'+modes[ext['mode']], ct.c_int, P, S, S, P, S)
        if len(source) != ext['byteLength'] or decode(arr.ctypes.data, len(arr), arr.strides[0],
                                                     source, len(source)) != 0:
            raise ValueError(f"Invalid meshopt view {acc['bufferView']}")
        arrays.append(arr)
    return doc, arrays


def embed_webp_images(doc, blob, images):
    ext = 'EXT_texture_webp'
    doc['extensionsUsed'] = sorted(set(doc.get('extensionsUsed', [])) | {ext})
    doc['samplers'] = [dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)]
    doc['images'], doc['textures'] = [], []
    for i, image in enumerate(images):
        if image[:4] != b'RIFF' or image[8:12] != b'WEBP':
            raise ValueError(f'Invalid WebP image {i}')
        blob.extend(bytes(-len(blob) % 4))
        doc['images'].append(dict(mimeType='image/webp', bufferView=len(doc['bufferViews'])))
        doc['bufferViews'].append(dict(buffer=0, byteOffset=len(blob), byteLength=len(image)))
        doc['textures'].append(dict(sampler=0, source=i, extensions={ext: dict(source=i)}))
        blob.extend(image)
    doc['buffers'][0]['byteLength'] = len(blob)


def compressed(doc, arrays, triangles=True, images=None):
    doc = deepcopy(doc)
    blob = bytearray()
    total = 0
    views = []
    for i, (acc, arr) in enumerate(zip(doc['accessors'], arrays, strict=True)):
        arr = np.ascontiguousarray(arr, dtype=TYPE[acc['componentType']])
        arr = arr.reshape(-1, WIDTH[acc['type']])
        count, stride = len(arr), arr.strides[0]
        if acc['type'] == 'SCALAR':
            # Triangle mode can cyclically rotate corners but always preserves winding.
            tmp = arr.astype(np.uint32)
            buf = ct.create_string_buffer(ibound(count, int(arr.max())+1))
            length = iencode(buf, len(buf), tmp.ctypes.data, count)
            mode, target = 'INDICES', 34963
            if triangles:
                other = ct.create_string_buffer(tbound(count, int(arr.max())+1))
                size = tencode(other, len(other), tmp.ctypes.data, count)
                if 0 < size < length:
                    buf, length, mode = other, size, 'TRIANGLES'
        else:
            assert stride % 4 == 0
            buf = ct.create_string_buffer(vbound(count, stride))
            length = vencode(buf, len(buf), arr.ctypes.data, count, stride, 3, 0)
            mode, target = 'ATTRIBUTES', 34962
        assert length > 0
        blob.extend(bytes(-len(blob) % 4))
        total += -total % 4
        ext = dict(buffer=0, byteOffset=len(blob), byteLength=length,
                   byteStride=stride, count=count, mode=mode)
        views.append(dict(buffer=1, byteOffset=total, byteLength=arr.nbytes,
                     target=target, extensions={EXT: ext}))
        blob.extend(buf.raw[:length])
        total += arr.nbytes
        acc.update(bufferView=i, count=count)
        acc.pop('byteOffset', None)
        if 'min' in acc:
            acc.update(min=arr.min(axis=0).tolist(), max=arr.max(axis=0).tolist())
    doc['bufferViews'] = views
    doc['buffers'] = [dict(byteLength=len(blob)), dict(
        byteLength=total, extensions={EXT: dict(fallback=True)})]
    for key in ('extensionsRequired', 'extensionsUsed'):
        doc[key] = sorted(set(doc.get(key, []) + [EXT]))
    if images:
        embed_webp_images(doc, blob, images)
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    blob.extend(bytes(-len(blob) % 4))
    return (struct.pack('<4sIIII', b'glTF', 2, 28+len(header)+len(blob), len(header), 0x4e4f534a)
            + header + struct.pack('<II', len(blob), 0x004e4942) + blob)


def metadata(data):
    return dict(bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), compression=EXT)


def write_asset(path, data):
    if path.is_file() and path.read_bytes() == data:
        return
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        staged = Path(tmp)/path.name
        staged.write_bytes(data)
        staged.replace(path)


def write_json(path, doc):
    write_asset(path, (json.dumps(doc, indent=2, ensure_ascii=False) + '\n').encode())
