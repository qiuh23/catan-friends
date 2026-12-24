"""V11 GLB authoring, inventory and byte limits, shared by all three builders."""
import argparse
import json
import sys
from pathlib import Path

import bpy
import numpy as np

from catan_asset_glb import ROOT, compressed, decode_meshopt, metadata, write_asset, write_json
from catan_cycles_baker import bake
from catan_v10_parts import linear

OUT = ROOT/'public/assets/v11'
TERRAIN = 'catan/variants'
ARCH = 'catan_architecture'
PORTS = 'catan_ports'
ROBBER = 'catan_robber'
BUDGET = {TERRAIN+'/models': (17, 5_300_000), TERRAIN+'/lod': (17, 2_000_000),
          ARCH+'/models': (5, 750_000), PORTS+'/models': (8, 1_050_000), ROBBER: (1, 200_000)}
PBR = dict(pbr=True, textures=['albedo', 'orm', 'normal'])
STATIC = 'Catan_V11_Static'


def arguments():
    parser = argparse.ArgumentParser(description='Bake V11 GLBs and update their manifests.')
    parser.add_argument('--only', help='Build a single ID. Existing manifest entries are preserved.')
    return parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])


def publish(outputs, manifests, partial=False):
    """Check a whole proposed batch before replacing any GLB or manifest."""
    sizes = {p.relative_to(OUT).as_posix(): p.stat().st_size for p in OUT.rglob('*.glb')}
    sizes.update({path: len(data) for path, data in outputs.items()})
    for group, (count, budget) in BUDGET.items():
        group_sizes = [s for path, s in sizes.items() if path.rsplit('/', 1)[0] == group]
        total = sum(group_sizes)
        assert len(group_sizes) <= count and total <= budget, (group, total, budget)
        if not partial and any(p.startswith(group+'/') for p in outputs):
            assert len(group_sizes) == count, group
        print(group, len(group_sizes), total, '/', budget, flush=True)
    assert len(sizes) <= 48 and sum(sizes.values()) <= 9_000_000, sizes
    print('V11 inventory:', len(sizes), 'GLBs,', sum(sizes.values()), 'bytes', flush=True)
    for file, data in outputs.items():
        path = OUT/file
        path.parent.mkdir(parents=True, exist_ok=True)
        write_asset(path, data)
    for folder, doc in manifests.items():
        path = OUT/folder/'manifest.json'
        if partial and path.exists() and 'assets' in doc:
            existing = json.loads(path.read_text())
            merged = {r['id']: r for r in existing['assets']}
            merged.update({r['id']: r for r in doc['assets']})
            doc['assets'] = list(merged.values())
        write_json(path, doc)


def manifest(source, records, **extra):
    doc = dict(schema=2, version='v11', format='glTF 2.0 binary', units='board world units',
               up_axis='Y', blender=bpy.app.version_string, source_generator='scripts/'+Path(source).name,
               **PBR, **extra)
    if isinstance(records, list):
        doc['assets'] = records
    else:
        doc.update(records)
    return doc


def textured(name, first, *, sheen=False, coat=False):
    pbr = dict(baseColorTexture=dict(index=first), metallicRoughnessTexture=dict(index=first+1),
               metallicFactor=1., roughnessFactor=1.)
    material = dict(name=name, pbrMetallicRoughness=pbr, normalTexture=dict(index=first+2),
                    occlusionTexture=dict(index=first+1, strength=.72), doubleSided=True)
    if sheen:
        material['extensions'] = {'KHR_materials_sheen': dict(
            sheenColorFactor=[.16, .145, .115], sheenRoughnessFactor=.68,
            sheenColorTexture=dict(index=first))}
    if coat:
        material.setdefault('extensions', {})['KHR_materials_clearcoat'] = dict(
            clearcoatFactor=.16, clearcoatRoughnessFactor=.24, clearcoatNormalTexture=dict(index=first+2))
    return material


def windows():
    return dict(name='WindowGlow', pbrMetallicRoughness=dict(
        baseColorFactor=linear('1c3038')+[1], roughnessFactor=.21, metallicFactor=.06),
        emissiveFactor=[1., .53, .16], doubleSided=True,
        extensions={'KHR_materials_emissive_strength': dict(emissiveStrength=2.25)})


class Model:
    def __init__(self):
        self.doc = dict(asset=dict(version='2.0', generator='Blender '+bpy.app.version_string),
                        scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], materials=[], accessors=[])
        self.arrays = []
        self.images = []

    def accessor(self, kind, values):
        if kind == 'indices':
            acc = dict(componentType=5123 if values.max() < 65536 else 5125, type='SCALAR')
        elif kind == 'COLOR_0':
            acc = dict(componentType=5121, type='VEC4', normalized=True)
        else:
            acc = dict(componentType=5126, type='VEC2' if kind == 'TEXCOORD_0' else 'VEC3')
            if kind == 'POSITION':
                acc.update(min=[], max=[])
        self.doc['accessors'].append(acc)
        self.arrays.append(values)
        return len(self.arrays)-1

    def add(self, name, streams, material, **node_data):
        doc = self.doc
        if material not in doc['materials']:
            doc['materials'].append(material)
        i = len(doc['meshes'])
        doc['scenes'][0]['nodes'].append(i)
        doc['nodes'].append(dict(name=name, mesh=i, **node_data))
        attrs = {k: self.accessor(k, s) for k, s in
                 zip(('POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0'), streams[:-1])}
        prim = dict(attributes=attrs, indices=self.accessor('indices', streams[-1]),
                    material=doc['materials'].index(material))
        doc['meshes'].append(dict(name=name, primitives=[prim]))

    def encode(self):
        self.doc['extensionsUsed'] = sorted({key for m in self.doc['materials']
                                             for key in m.get('extensions', {})})
        data = compressed(self.doc, self.arrays, images=self.images)
        # Check decoded geometry, allowing only cyclic corner rotation in triangle mode.
        doc, arrays = decode_meshopt(data)
        for acc, original, actual in zip(doc['accessors'], self.arrays, arrays, strict=True):
            if acc['type'] == 'SCALAR':
                a, b = original.reshape(-1, 3), actual.reshape(-1, 3)
                assert np.logical_or.reduce([(np.roll(a, k, axis=1) == b).all(1) for k in range(3)]).all()
            else:
                assert np.array_equal(actual, original.astype(actual.dtype))
        return data, arrays


def export(folder, name, parts, *, single=False, **extra):
    model = Model()
    recipe = {ARCH: 'architecture', PORTS: 'port', ROBBER: 'robber'}[folder]
    recipe = {'pier_detailed': 'pier', 'merchant_ship': 'ship', 'windmill_blades': 'blades'}.get(name, recipe)
    positions = []
    for role, part in parts.items():
        node = 'robber_hooded' if single else name+'_'+role
        attrs, indices = part.streams(False)
        positions.append(attrs[0].astype('f'))
        if role == 'windows':
            model.add(node, [*attrs, indices], windows())
            continue
        # Use raw face paint, dropping V10's synthetic contact shading. Corners
        # on opposite sides of a paint boundary must not share interpolated paint.
        owner = role == 'owner'
        rgb = np.full((len(part.faces), 3), .92) if owner else np.array([linear(c) for c in part.paint])
        p, n = (a[indices.ravel()] for a in attrs)
        colors = rgb.repeat(3, axis=0)
        first = len(model.images)
        (stream,), images = bake([(p, n, colors, np.arange(len(p)))],
                                 'owner_roof' if owner else recipe,
                                 256 if owner or recipe == 'blades' else 512)
        model.images.extend(images)
        mat = textured('OwnerTint' if owner else STATIC, first, coat=owner,
                       sheen=name in ('port_any', 'merchant_ship', 'port_sheep'))
        model.add(node, stream, mat)
    data, _ = model.encode()
    pos = np.vstack(positions)
    low, high = pos.min(0), pos.max(0)
    if name != 'windmill_blades':
        assert low[1] == 0, (name, low)
    file = name+'.glb' if single else 'models/'+name+'.glb'
    record = dict(id=name, file=file, triangles=sum(len(p.faces) for p in parts.values()),
                  primitives=len(parts), nodes=[n['name'] for n in model.doc['nodes']],
                  bounds_min_xyz=low.tolist(), bounds_max_xyz=high.tolist(),
                  dimensions_xyz=(high-low).tolist(), **metadata(data), **PBR, **extra)
    print(name, record['triangles'], len(data), low, high, flush=True)
    return record, data
