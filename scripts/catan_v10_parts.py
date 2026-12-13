"""Small Y-up modelling primitives. Author in thousandths of a board unit.
Keep identity nodes and flat split normals, including across paint boundaries.
"""
from functools import cache
from math import cos, sin, pi
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

from catan_asset_glb import ROOT, compressed, metadata, write_asset, write_json

OUT = ROOT / 'public/assets/v10'
PAINT = {
    'static': ('Catan_Palette', 'ffffff', .72, 0),
    'windows': ('WindowGlow', '1c3038', .24, .12),
    'owner': ('OwnerTint', 'e7a593', .56, .04),
}


@cache
def linear(code):
    def convert(v):
        return v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4
    return [convert(int(code[i:i+2], 16)/255) for i in (0, 2, 4)]


def rect(w, d, cut=0):
    a, b = w/2, d/2
    if not cut:
        return [(-a,-b), (a,-b), (a,b), (-a,b)]
    k = min(cut, .9*a, .9*b)
    return [(-a+k,-b), (a-k,-b), (a,-b+k), (a,b-k),
            (a-k,b), (-a+k,b), (-a,b-k), (-a,-b+k)]


def circle(n, phase=0):
    return [(cos(phase+i*2*pi/n), sin(phase+i*2*pi/n)) for i in range(n)]


class Part:
    def __init__(self, eaves=()):
        self.faces, self.paint, self.eaves = [], [], eaves

    def face(self, color, *points, back=None):
        for a,b in zip(points[1:], points[2:]):
            self.faces.append((points[0], a, b))
            self.paint.append(color)
        # Offset a cloth panel along a common axis for its whole surface.
        # Coincident reverse triangles occlude each other in path tracing.
        if back:
            self.face(color,*(tuple(x+d for x,d in zip(pt,back)) for pt in (points[0],*points[:0:-1])))

    def loft(self, rings, color, bottom=True, top=True):
        """Closed outlines with cross product facing the start of the loft."""
        bands = color if isinstance(color, list) else [color]*(len(rings)-1)
        if bottom:
            self.face(bands[0], *rings[0])
        for lo, hi, paint in zip(rings, rings[1:], bands):
            assert len(lo) == len(hi)
            for i in range(len(lo)):
                self.face(paint, lo[i-1], hi[i-1], hi[i], lo[i])
        if top:
            self.face(bands[-1], *reversed(rings[-1]))

    def box(self, x, z, w, d, lo, hi, color, cut=0, **caps):
        self.loft([[(x+u,y,z+v) for u,v in rect(w,d,cut)] for y in (lo,hi)], color, **caps)

    def lathe(self, x, z, profile, color, n=8, phase=0, **caps):
        self.loft([[(x+r*u,y,z+r*v) for u,v in circle(n,phase)] for y,r in profile], color, **caps)

    def rod(self, start, end, radius, color, n=6, **caps):
        axis = (Vector(end)-Vector(start)).normalized()
        u = axis.cross(Vector((0,1,0) if abs(axis.y)<.98 else (0,0,1))).normalized()
        v = u.cross(axis)
        shape = rect(radius, radius) if n == 4 else circle(n)
        scale = 1 if n == 4 else radius
        self.loft([[tuple(Vector(c)+scale*(a*u+b*v)) for a,b in shape]
                   for c in (start,end)], color, **caps)

    def beam(self, start, end, width, color, **caps):
        self.rod(start,end,width,color,4,**caps)

    def streams(self, colored):
        faces = np.array(self.faces, dtype=float)
        a,b,c = faces.transpose(1,0,2)
        normals = np.cross(b-a,c-a)
        lengths = np.linalg.norm(normals,axis=1)
        assert lengths.min() > 1e-6, faces[lengths.argmin()]
        normals /= lengths[:,None]
        p = faces.reshape(-1,3)
        attributes = [p/1000, normals.repeat(3,axis=0)]
        if colored:
            colors = np.array([linear(code) for code in self.paint]).repeat(3,axis=0)
            if self.eaves:
                # Occlusion at the setting bed, beneath cornices and under soffits.
                y = p[:,1]
                ao = .74+.26*np.clip(y/48,0,1)
                for level in self.eaves:
                    ao *= 1-.20*np.clip(1-np.abs(y-level+6)/36,0,1)
                ao[attributes[1][:,1] < -.35] *= .84
                colors *= ao[:,None]
            attributes.append(colors)
        # Weld identical tuples only. Preserve local construction order so repeated
        # profiles delta-code well without filtering any of the float streams.
        packed = np.column_stack(attributes).astype('<f4')
        _, first, inverse = np.unique(packed,axis=0,return_index=True,return_inverse=True)
        order = first.argsort()
        assert len(first) < 65536
        return [a[first[order]] for a in attributes], order.argsort()[inverse].reshape(-1,1)


def export(folder, name, parts, limits, *, single=False, **extra):
    doc = dict(asset=dict(version='2.0',generator='Blender '+bpy.app.version_string),
               scene=0, scenes=[dict(nodes=list(range(len(parts))))],
               nodes=[], meshes=[], materials=[], accessors=[])
    arrays = []
    def add(stream, key):
        index = len(arrays)
        arrays.append(stream)
        acc = dict(componentType=5123 if key=='indices' else 5126,
                   type='SCALAR' if key=='indices' else 'VEC3')
        if key == 'POSITION':
            acc.update(min=[],max=[])
        doc['accessors'].append(acc)
        return index

    for i,(role,part) in enumerate(parts.items()):
        node = 'robber_hooded' if single else name+'_'+role
        material, color, rough, metal = PAINT[role]
        pbr = dict(baseColorFactor=linear(color)+[1],roughnessFactor=rough,metallicFactor=metal)
        doc['materials'].append(dict(name=material,pbrMetallicRoughness=pbr))
        streams, indices = part.streams(role=='static')
        attrs = {k:add(s,k) for k,s in zip(('POSITION','NORMAL','COLOR_0'),streams)}
        prim = dict(attributes=attrs,indices=add(indices,'indices'),material=i)
        doc['meshes'].append(dict(name=node,primitives=[prim]))
        doc['nodes'].append(dict(name=node,mesh=i))

    data = compressed(doc,arrays)
    pos = np.vstack([arrays[m['primitives'][0]['attributes']['POSITION']] for m in doc['meshes']]).astype('f')
    low,high = pos.min(0),pos.max(0)
    count = sum(len(p.faces) for p in parts.values())
    file = name+'.glb' if single else 'models/'+name+'.glb'
    record = dict(id=name,file=file,triangles=count,primitives=len(parts),
                  nodes=[n['name'] for n in doc['nodes']],bounds_min_xyz=low.tolist(),
                  bounds_max_xyz=high.tolist(),dimensions_xyz=(high-low).tolist(),**metadata(data),**extra)
    print(name,count,len(data),low,high,flush=True)
    minimum,maximum,budget = limits
    assert minimum <= count <= maximum and len(data)<=budget, (name,count,len(data))
    path = OUT/folder/file
    path.parent.mkdir(parents=True,exist_ok=True)
    write_asset(path,data)
    return record


def manifest(folder, source, records, budget):
    doc = dict(schema=2,version='v10',format='glTF 2.0 binary',units='board world units',
               up_axis='Y',blender=bpy.app.version_string,source_generator='scripts/'+Path(source).name)
    if isinstance(records,list):
        assert sum(a['bytes'] for a in records) <= budget
        doc.update(assets=records)
    else:
        assert records['bytes'] <= budget
        doc.update(records)
    write_json(OUT/folder/'manifest.json',doc)
