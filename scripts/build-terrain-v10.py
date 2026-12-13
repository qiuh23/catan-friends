"""Blender 5.3: blender -b --factory-startup --python-exit-code 1 -P scripts/build-terrain-v10.py"""
import json
import runpy
import subprocess
import sys
from functools import lru_cache
from math import cos, sin, pi, sqrt
from pathlib import Path

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from catan_asset_glb import (ROOT, TERRAIN, EXT, P, S, TYPE, ct, compressed, metadata,
                             native, palette_order, unpack, write_asset, write_json)

legacy = runpy.run_path(str(HERE / 'build-terrain-lod.py'))
compact, collapse = legacy['compact'], legacy['collapse']
edges, corners, distances = legacy['edges'], legacy['corners'], legacy['distances']
OUT = TERRAIN
PAD = .2675
LIFT = dict(forest=1.24, wheat=1.65, sheep=1.55, ore=1.30, clay=1.48, desert=1.25)


def relief_source(file):
    """Read the approved pre-sculpt relief, never the previous V10 output."""
    revision = 'e7b83c8683875036491006ef223f70b3771dc84f'
    return subprocess.check_output(['git','show',f'{revision}:public/assets/v9/catan/variants/{file}'],cwd=ROOT)


def decode(path):
    """Decode archived source bytes or an on-disk GLB for the renderer."""
    doc, blob = unpack(path if isinstance(path, bytes) else path.read_bytes())
    arrays = []
    for acc in doc['accessors']:
        ext = doc['bufferViews'][acc['bufferView']]['extensions'][EXT]
        mode = {'ATTRIBUTES': 'VertexBuffer', 'INDICES': 'IndexSequence', 'TRIANGLES': 'IndexBuffer'}[ext['mode']]
        decode_stream = native('decode'+mode, ct.c_int, P, S, S, P, S)
        dtype = np.dtype(TYPE[acc['componentType']])
        arr = np.empty((acc['count'], ext['byteStride']//dtype.itemsize), dtype)
        assert ext.get('filter', 'NONE') == 'NONE' and ext['count'] == len(arr)
        start = ext.get('byteOffset', 0)
        result = decode_stream(arr.ctypes.data, len(arr), arr.strides[0], blob[start:], ext['byteLength'])
        assert result == 0
        arrays.append(arr)
    return doc, arrays


def surface(p, f):
    return BVHTree.FromPolygons(p.tolist(), f.reshape(-1, 3).tolist(), all_triangles=True)


def sample(bvh, x, z):
    point, _, index, _ = bvh.ray_cast((x, 2, z), (0, -1, 0))
    assert point is not None, (x, z)
    return point.y, index


def annulus_error(p, source, reduced, edited):
    """Bound height error on the whole band, including steep faces.

    A height difference is affine on each projected triangle intersection.
    Its extrema occur at contained corners or edge crossings. Intersect with
    full source triangles touching the band, conservatively including their
    bounding discs. Work in double precision for nearly parallel edges.
    """
    flat = p.copy()
    flat[:, 1] = 0
    xz = flat[source]
    mid = xz.mean(1)
    radius = np.linalg.norm(mid, axis=1)
    extent = np.linalg.norm(xz-mid[:, None], axis=2).max(1)
    ref = source[(radius+extent >= .40) & (radius-extent <= .54)]
    def boxes(faces):
        pts = flat[faces]
        return pts[:, :, 0].min(1), pts[:, :, 0].max(1), pts[:, :, 2].min(1), pts[:, :, 2].max(1)

    x0, x1, z0, z1 = boxes(reduced)
    a0, a1, b0, b1 = (v[:, None] for v in boxes(ref))
    left, right = np.nonzero((a1 >= x0) & (a0 <= x1) & (b1 >= z0) & (b0 <= z1))
    a, b = p[ref[left]].astype(float), edited[reduced[right]].astype(float)
    worst = np.zeros(len(left))

    def cross(u, v):
        return u[..., 0]*v[..., 2]-u[..., 2]*v[..., 0]

    for tri, other in ((a, b), (b, a)):
        u, v = other[:, 1]-other[:, 0], other[:, 2]-other[:, 0]
        det = cross(u, v)
        for j in range(3):
            w = tri[:, j]-other[:, 0]
            s, t = cross(w, v)/det, cross(u, w)/det
            inside = (s >= -1e-9) & (t >= -1e-9) & (s+t <= 1+1e-9)
            delta = abs(w[:, 1]-s*u[:, 1]-t*v[:, 1])
            np.maximum(worst, delta, out=worst, where=inside)
    for j in range(3):
        for k in range(3):
            u, v, w = a[:, j-1]-a[:, j], b[:, k-1]-b[:, k], b[:, k]-a[:, j]
            det = cross(u, v)
            det[abs(det) < 1e-14] = np.nan
            s, t = cross(w, v)/det, cross(w, u)/det
            inside = (s >= 0) & (t >= 0) & (s <= 1) & (t <= 1)
            np.maximum(worst, abs(w[:, 1]-s*u[:, 1]+t*v[:, 1]), out=worst, where=inside)
    return worst, ref[left]


def pack(attrs, idx):
    # Keep nearby vertices together so meshopt can delta code position and
    # normal streams even when subtle vertex AO produces many paint values.
    _, keep, remap = np.unique(np.column_stack(attrs), axis=0, return_index=True, return_inverse=True)
    order = keep[np.argsort(keep)]
    remap = np.argsort(np.argsort(keep))[remap[idx.ravel()]]
    return [a[order] for a in attrs]+[remap.reshape(-1, 1)]


def unfold(pos, faces):
    # QEM in 3D can leave a collapsed projected triangle on a grid
    # line. Flip its long diagonal with its neighbour, preserving all
    # locked vertices, the boundary loop and the planar terrain graph.
    xz = pos[:, [0, 2]].astype(float)
    def area(a, b, c):
        u, v = xz[b]-xz[a], xz[c]-xz[a]
        return u[1]*v[0]-u[0]*v[1]
    for _ in range(12):
        tri = pos[faces].astype(float)
        bad = np.where(np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])[:, 1] < 1e-9)[0]
        if not len(bad):
            break
        lookup = {(f[k-1], f[k]): (i, f[k-2]) for i, f in enumerate(faces) for k in range(3)}
        changed = set()
        for i in bad:
            if i in changed:
                continue
            f = faces[i]
            for k in range(3):
                a, b, c = f[k-1], f[k], f[k-2]
                j, d = lookup.get((b, a), (-1, None))
                if j < 0 or j in changed:
                    continue
                if min(area(a, d, c), area(c, d, b)) > 1e-9:
                    faces[i], faces[j] = (a, d, c), (c, d, b)
                    changed.update((i, j))
                    break
        if not changed:
            break
    return faces


def ground(arr, resource):
    p, n, c, indices = arr
    faces = indices.reshape(-1, 3)
    skirt_mask = p[faces, 1].min(1) < PAD-1e-5
    skirt = compact(arr[:3], faces[skirt_mask])
    p, n, c, indices = compact(arr[:3], faces[~skirt_mask])
    # Weld the support surface independently of paint. Transfer categorical
    # swatches back per face after collapse, never blend across paint boundaries.
    pos, inverse, count = np.unique(p, axis=0, return_inverse=True, return_counts=True)
    source = inverse[indices].reshape(-1, 3)
    colors = np.zeros_like(pos)
    np.add.at(colors, inverse, c)
    colors /= count[:, None]
    original = surface(pos, source)
    swatches = c[indices.reshape(-1, 3)].mean(1)
    classes = legacy["palette_classes"](swatches)
    xz = pos[:, [0, 2]]
    r = np.linalg.norm(xz, axis=1)
    proj = (xz @ edges).max(1)
    # Keep the entire bevel join and both flat-to-relief contours. Coplanar
    # grid points strictly inside the pad and shoulder can be dissolved.
    lock = proj > proj.max()-1e-5
    flat = pos[:, 1] < PAD+1e-7
    transition = flat[source].any(1) & ~flat[source].all(1)
    lock[source[transition]] = True
    lock &= flat & ((r < .4) | (proj > .74))
    lock[pos[:, 1].argmax()] = True

    # A vertex-only pad test misses triangles that bridge the boundary.
    # Flatten faces that actually cross a protected plane. If their far
    # endpoint is appreciably raised, recover its neighbours instead.
    def reduce(reference, target, error, limit, refpos):
        locks = lock.copy()
        for _ in range(24):
            f = unfold(pos, collapse(pos, colors, source, locks, target, error))
            t = pos[f].astype(float)
            area = np.cross(t[:, 1]-t[:, 0], t[:, 2]-t[:, 0])[:, 1]
            # Very thin folds on slopes can escape 3D QEM. Restore their
            # original one-rings. Zero-area flat grid slivers have no surface.
            bad = area < 1e-9
            if bad.any():
                locks[source[np.isin(source, f[bad]).any(1)]] = True
                continue
            a = xz[f].astype(float)
            d = np.roll(a,-1,axis=1)-a
            v = np.clip(-(a*d).sum(2)/np.maximum(1e-20,(d*d).sum(2)),0,1)
            inner = np.linalg.norm(a+v[:,:,None]*d,axis=2).min(1) <= .360001
            outer = proj[f].max(1) >= .799999
            affected = np.unique(f[inner|outer])
            far = affected[pos[affected,1] > PAD+.004]
            new = np.unique(source[np.isin(source,far).any(1)])
            if not locks[new].all():
                locks[new] = True
                continue
            edited = pos.copy()
            edited[affected,1] = PAD
            delta, ref = annulus_error(refpos, reference, f, edited)
            if delta.max() < limit:
                return f, float(delta.max()), edited
            locks[ref[delta >= limit]] = True
        raise ValueError((resource, target, 'could not protect support'))

    high, eh, hp = reduce(source, 3150 if resource in ('clay','desert','wheat') else 2620, .004, .00595, pos)
    low, el, lp = reduce(high, 1930 if resource in ('clay','desert','wheat') else 1550, .010, .01195, hp)

    def finish(f, delta, pos):
        assert set(np.flatnonzero(lock)) <= set(f.ravel())
        # Prove coverage: all projected faces positive after unfolding and
        # all interior directed edges cancel, leaving the exact V9 hex loop.
        def boundary(tris):
            directed = np.column_stack((tris.ravel(),np.roll(tris,-1,axis=1).ravel()))
            sides = set(map(tuple,directed))
            assert len(sides) == len(directed)
            return {(a,b) for a,b in sides if (b,a) not in sides}
        assert boundary(f) == boundary(source)
        points = pos[f]
        normal = np.cross(points[:, 1]-points[:, 0], points[:, 2]-points[:, 0])
        normals = np.zeros_like(pos)
        for k in range(3):
            np.add.at(normals, f[:, k], normal)
        normals /= np.maximum(1e-12, np.linalg.norm(normals, axis=1))[:, None]
        lookup = np.array([sample(original, x*.999999, z*.999999)[1] for x, _, z in points.mean(1)])
        keys, idx, counts = np.unique(np.c_[f.ravel(), classes[lookup].repeat(3)], axis=0,
                                      return_inverse=True, return_counts=True)
        paint = np.zeros((len(keys), 3), dtype='f')
        np.add.at(paint, idx, swatches[lookup].repeat(3, axis=0))
        paint /= counts[:, None]
        # Use the original paint chips instead of emitting a different
        # almost-identical float colour for every averaged flat grid point.
        chips = np.unique(swatches, axis=0)
        paint = chips[np.linalg.norm(paint[:, None]-chips,axis=2).argmin(1)]
        top = palette_order([pos[keys[:, 0]], normals[keys[:, 0]], paint], idx, points[:, 0, 0])
        combined = [np.vstack((a, b)) for a, b in zip(top[:3], skirt[:3])]
        combined.append(np.vstack((top[3], skirt[3]+len(top[0]))))
        return combined, delta

    return original, finish(high, eh, hp), finish(low, el, lp)

# Miniatures are drawn at their displayed heights in local Y-up frames.
# One turn of the placement dial is 24 stations, starting on +Z.
TURN = pi/12
WOOD, BARK, CUT, DARK = '966037', '613921', 'e6b870', '33232a'
IRON, BRASS, ROOF, TILE = '424854', 'edb74d', '953e2b', 'c8613e'


@lru_cache(None)
def linear(code):
    rgb = np.array([int(code[i:i+2], 16) for i in (0, 2, 4)])/255
    return np.where(rgb < .04045, rgb/12.92, ((rgb+.055)/1.055)**2.4)


def polar(slot, r):
    return r*sin(slot*TURN), r*cos(slot*TURN)


def ring(x, y, z, rx, rz, count, phase=0):
    return [(x+rx*sin(phase+i*2*pi/count), y, z+rz*cos(phase+i*2*pi/count))
            for i in range(count)]


class Tile:
    def __init__(self, bvh, resource, variant, lod):
        self.bvh, self.scale, self.v, self.lod = bvh, LIFT[resource], variant-1, lod
        self.faces, self.paint, self.anchors = [], [], {}
        self.place(0, 0)

    def height(self, x, z):
        return PAD+(sample(self.bvh, x, z)[0]-PAD)*self.scale

    def place(self, slot, radius=.55, yaw=None):
        self.x, self.z = polar(slot, radius)
        self.y = self.height(self.x, self.z)
        self.yaw = (slot if yaw is None else yaw)*TURN
        self.s, self.c = sin(self.yaw), cos(self.yaw)

    def point(self, x, y, z):
        return (self.x+x*self.c+z*self.s, self.y+y, self.z+z*self.c-x*self.s)

    def floor(self, x, z):
        u, _, v = self.point(x, 0, z)
        return self.height(u, v)-self.y

    def anchor(self, key, xyz):
        x, y, z = self.point(*xyz)
        a = dict(x=x, y=PAD+(y-PAD)/self.scale, z=z)
        if key == 'windmills':
            a.update(yaw=self.yaw)
        self.anchors.setdefault(key, []).append(a)

    def face(self, color, *points):
        a, b, *rest = [self.point(*pt) for pt in points]
        for c in rest:
            if a != b and b != c and a != c:
                self.faces.append((a, b, c))
                self.paint.append(linear(color))
            b = c

    def loft(self, rings, color, bottom=True, top=True):
        if bottom:
            self.face(color, *reversed(rings[0]))
        for lo, hi in zip(rings, rings[1:]):
            for i in range(len(lo)):
                self.face(color, lo[i-1], lo[i], hi[i], hi[i-1])
        if top:
            self.face(color, *rings[-1])

    def pot(self, x, z, profile, color, n=8, aspect=1, phase=0, bottom=True, top=True):
        self.loft([ring(x, y, z, r, r*aspect, n, phase) for y, r in profile], color, bottom, top)

    def stone(self, x, y, z, w, h, d, color, n=6):
        if self.lod:
            self.pot(x,z,[(y-h,0),(y,w),(y+h,.45*w)],color,max(4,n-1),d/w,.27,False)
            return
        self.pot(x, z, [(y-h, 0), (y-h*.28, w*.94), (y+h*.46, w), (y+h, w*.51)],
                 color, n, d/w, .27, False)

    def box(self, x, y, z, w, h, d, color, bottom=True):
        self.loft([[(x+i*w/2, y+j*h/2, z+k*d/2) for i, k in ((-1,1),(1,1),(1,-1),(-1,-1))]
                   for j in (-1, 1)], color, bottom)

    def rod(self, start, end, radius, color, n=4, caps=True):
        a, b = Vector(start), Vector(end)
        axis = (b-a).normalized()
        u = axis.cross(Vector((0, 1, 0) if abs(axis.y) < .95 else (0, 0, 1))).normalized()
        v = axis.cross(u)
        offset = pi/4 if n == 4 else 0
        rim = [radius*(u*cos(offset+2*pi*i/n)+v*sin(offset+2*pi*i/n)) for i in range(n)]
        self.loft([[tuple(center+pt) for pt in rim] for center in (a, b)], color, caps, caps)

    def arch(self, x, y, z, r, h, color):
        pts = [(x-r,y,z), (x+r,y,z)]
        pts.extend((x+r*cos(t*pi/8), y+h+r*sin(t*pi/8), z) for t in range(9))
        self.face(color, *pts)

    def arrays(self):
        tri = np.array(self.faces)
        # Use geometric self-occlusion plus ground contact. Sample from a
        # point just inside each face to avoid hitting the adjacent facet.
        bvh = surface(tri.reshape(-1, 3), np.arange(tri.size//3))
        cross = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
        lengths = np.linalg.norm(cross, axis=1)
        assert lengths.min() > 1e-12
        normals = cross/lengths[:, None]
        directions = [Vector((cos(i*2.4)*sqrt(1-y*y), y, sin(i*2.4)*sqrt(1-y*y)))
                      for i in range(12) for y in [(i+.5)/6-1]]
        ao = []
        for face, normal in zip(tri, normals):
            center, normal = Vector(face.mean(0)), Vector(normal)
            rays = [d for d in directions if normal.dot(d) > .08]
            for pt in face:
                start = Vector(pt).lerp(center, .065)+normal*.0004
                shadow = sum(1-dist/.06 for d in rays
                             if (dist := bvh.ray_cast(start, d, .06)[3]) is not None)/len(rays)
                contact = max(0, min(1, 1-(pt[1]-self.height(pt[0], pt[2]))/.064))
                ao.append(round((1-.19*shadow-.105*contact-.055*max(0, -normal.y))*32)/32)
        tri[:, :, 1] = PAD+(tri[:, :, 1]-PAD)/self.scale
        pos = tri.reshape(-1, 3).astype('f')
        normals[:, 1] *= self.scale
        normals /= np.linalg.norm(normals, axis=1)[:, None]
        colors = np.repeat(self.paint, 3, axis=0)*np.array(ao)[:, None]
        attrs = [pos, normals.repeat(3, axis=0).astype('f'), colors.astype('f')]
        if self.lod:
            # Smooth within matching paint islands, keeping steep edges
            # and roof creases separate. Average contact at shared corners.
            base = np.repeat(self.paint,3,axis=0)
            _, idx = np.unique(np.c_[pos,base],axis=0,return_inverse=True)
            avg = np.zeros((idx.max()+1,3))
            np.add.at(avg,idx,attrs[1])
            avg /= np.maximum(1e-10,np.linalg.norm(avg,axis=1)[:,None])
            mask = np.sum(avg[idx]*attrs[1],axis=1) > .77
            attrs[1][mask] = avg[idx[mask]]
            levels = np.bincount(idx,weights=ao)/np.bincount(idx)
            attrs[2] = (base*np.round(levels[idx,None]*20)/20).astype('f')
        return pack(attrs, np.arange(len(pos)))


def house(m, slot, yaw, kind):
    m.place(slot, .552, yaw)
    barn, cottage = kind == 'barn', kind == 'cottage'
    wall = 'ddc7a4' if cottage else ('ad6337' if barn else WOOD)
    roof = ('495668' if m.v != 1 else ROOF) if cottage else (ROOF if barn else '6c3429')
    eave, ridge = (.158, .242) if barn else (.135, .216)
    m.y += max(0, max(m.floor(i*.08, j*.06) for i in (-1,1) for j in (-1,1))-.018)
    bottom = min(m.floor(i*.098,j*.077) for i in (-1,1) for j in (-1,1))-.018
    m.box(0, (bottom+.017)/2, 0, .193, .017-bottom, .152, '8a7969', False)
    if not m.lod:
        for j in range(3):
            for i in range(4):
                x = (i-1.5)*.045+.004*(-1)**j
                y = .002-j*.026
                if y > m.floor(x,.078):
                    m.box(x,y,.076,.041,.022,.007,['bfa581','9d8872','d5be9b'][(i+j)%3])
    m.box(0, eave/2, -.018 if barn else 0, .18, eave, .10 if barn else .14, wall)
    for side in [-1,1]:
        z = side*.071
        m.face(wall, (-side*.09,eave,z), (side*.09,eave,z), (0,ridge,z))
        for i in [-1,1]:
            m.box(i*.084,eave/2,z,.014,eave,.014,BARK)
        x = side*.113
        # Shingle courses overlap down the slope. Leave a real lip at the eave.
        for j in range(1 if m.lod else 4):
            steps = 1 if m.lod else 4
            def strip(u, dy):
                return [(x*u, ridge+.012-(ridge-eave+.018)*u+dy, t*.094) for t in (side,-side)]
            a,b = strip(j/steps, 0)
            c,d = strip((j+1)/steps, .004)
            m.face(roof, a,c,d,b)
            lo = strip((j+1)/steps, -.009)
            m.face(BARK, c,lo[0],lo[1],d)
            if not m.lod:
                for t, u, v in [(0,a,c),(1,b,d)]:
                    m.face(roof, u,v,lo[t],strip(j/steps,-.01)[t])
        m.rod((0,ridge,.089),(side*.11,eave-.006,.089),.011,BARK)
    m.box(0,ridge+.014,0,.022,.017,.20,BARK)
    m.box(0,eave,.079,.194,.018,.015,WOOD)
    m.box(0,.061,.074,.067,.115,.01,DARK)
    m.box(0,.059,.081,.052,.104,.009,WOOD)
    m.box(0,eave+.031,.074,.038,.036,.007,DARK)
    if not barn:
        m.box(.05,ridge-.03,-.039,.038,.13,.037,'a07964')
        m.box(.05,ridge+.032,-.039,.049,.019,.047,'685046')
    if m.lod:
        return
    for x in [-.058,.058]:
        m.box(x,.082,.074,.031,.039,.007,DARK)
        m.box(x,.083,.079,.020,.027,.004,'ffc964')
        m.box(x,.082,.082,.004,.032,.004,BARK)
    for y in [.024,.095]:
        m.box(0,y,.088,.052,.009,.005,BARK)
    m.rod((-.023,.027,.09),(.023,.092,.09),.005,CUT)
    for j in range(5):
        if cottage:
            for k in range(3):
                m.box(.09,.025+j*.023,(k-1)*.041+.006*(-1)**j,.009,.017,.031,
                      ('af9981','c5af96','eddbba')[(j+k)%3])
        else:
            m.box(.09,.022+j*.025,0,.011,.016,.126,WOOD if j%2 else '814027')
    if barn:
        # Extend one eave over a timber-framed, open hay bay.
        for s in [-1,1]:
            m.box(-.132,.06,s*.056,.012,.14,.012,BARK)
        m.loft([[(-.14,.112+y,.077),(-.09,.15+y,.077),(-.09,.15+y,-.077),(-.14,.112+y,-.077)]
                for y in [0,.012]],TILE)
        for j in [-1,0,1]:
            m.box(-.114,.041,.038*j,.044,.06,.036,'f5b531')
        for x in [-.052,.052]:
            m.box(x,.025,.058,.05,.046,.072,'edaf37')
            m.box(x,.025,.08,.008,.05,.033,BARK)
    elif not cottage:
        for row in range(3):
            for col in range(4-row):
                x,y,z = .104,.021+row*.022,(col-1.5+row*.5)*.031
                m.rod((.087,y,z),(.131,y,z),.015,BARK,6)
                m.rod((.131,y,z),(.134,y,z),.012,CUT,6)


def fence(m, slots, radius):
    m.place(0,0)
    pts = []
    for j, slot in enumerate(slots):
        x,z = polar(slot, radius+.015*sin(j*2))
        y = m.floor(x,z)
        m.box(x,y+.038,z,.019,.122,.019,WOOD,False)
        if not m.lod:
            m.pot(x,z,[(y+.099,.014),(y+.108,.005)],CUT,4,phase=pi/4,bottom=False)
        pts.append((x,y,z))
    for (x,y,z),(a,b,c) in zip(pts, pts[1:]):
        for h in ([.067] if m.lod else [.036,.078]):
            m.rod((x,y+h,z),(a,b+h,c),.010,BARK if h < .05 else 'bb8249',caps=False)


def wheat(m):
    mill, barn, fields, hay, rail = [
        (17, 10, [(22.3,3), (7.95,1.6), (13.4,3), (19.7,1.9)], 3.6, 20.7),
        (13, 8.3, [(22.4,3), (10.5,1.7), (16.6,3), (19.8,2.9)], 3.6, 14.7),
        (9, 18, [(3.6,1), (12.4,2.5), (15,2), (22.6,2.5)], 20, 12)
    ][m.v]
    m.place(mill, .55)
    m.pot(0,0,[(-.13,.116),(.092,.11)],'988268',8,phase=pi/8,bottom=False)
    m.pot(0,0,[(.084,.108),(.32,.078)],'fff0cb',8,phase=pi/8)
    for y,r in [(.085,.116),(.318,.1)]:
        m.pot(0,0,[(y-.011,r),(y+.008,r)],BARK,8,phase=pi/8)
    m.pot(0,0,[(.324,.115),(.456,.008)],ROOF,8,phase=pi/8)
    m.pot(0,0,[(.45,.014),(.484,.005)],BRASS,6)
    m.arch(0,.004,.109,.035,.069,DARK)
    m.arch(0,.004,.110,.026,.062,WOOD)
    m.arch(0,.158,.096,.017,.036,DARK)
    m.rod((0,.297,.055),(0,.297,.145),.028,BARK,8)
    m.rod((0,.297,.138),(0,.297,.152),.018,BRASS,8)
    m.anchor('windmills',(0,.297,.152))
    if not m.lod:
        for i in range(8):
            t = i*pi/4
            m.rod((.115*sin(t),.323,.115*cos(t)),(0,.458,0),.005,TILE)
            m.rod((.102*sin(t+pi/8),.093,.102*cos(t+pi/8)),
                  (.082*sin(t+pi/8),.316,.082*cos(t+pi/8)),.006,WOOD)
        for j in range(3):
            for i in range(1,8):
                t = (i+.5*(j%2))*pi/4
                m.rod((.113*sin(t),.01+.026*j,.113*cos(t)),
                      (.111*sin(t),.03+.026*j,.111*cos(t)),.009,'cab795')
        m.box(0,.155,.098,.05,.009,.017,WOOD)
        m.box(.014,.04,.113,.007,.007,.005,BRASS)
        for j in range(3):
            m.box(0,.003-j*.009,.122+j*.011,.077,.011,.016,'c29667')
        # Small stone quoin bands either side of the arch.
        for s in [-1,1]:
            for j in range(3):
                m.box(s*.037,.018+j*.025,.106,.011,.022,.012,'deb989')
    house(m,barn,barn,'barn')
    fence(m,[rail+i*.76 for i in range(4)],.665)
    for center, width in fields:
        m.place(0,0)
        for row in range(4 if not m.lod else 3):
            r = .415+row*(.077 if not m.lod else .11)
            span = .032 if not m.lod else .048
            prev = None
            steps = 10 if not m.lod else 4
            for j in range(steps+1):
                slot = center+width*(j/steps-.5)
                rad = r+.009*sin(4*j/steps+center)
                rise = .059+.014*sin(j*1.73+row)+row*.009
                profile = [(-span,-.012),(-span*.81,rise*.74),(.006,rise), (span,rise*.6),(span,-.014)]
                pts = []
                for dr,dy in profile:
                    x,z = polar(slot,rad+dr)
                    pts.append((x,m.floor(x,z)+dy,z))
                if prev:
                    for k, color in enumerate(['b36a21','ffda54','edaa29','a15021']):
                        if row%2 and k in (1,2):
                            color = ['ffea89','ffc043'][k-1]
                        m.face(color,prev[k],prev[k+1],pts[k+1],pts[k])
                else:
                    m.face(WOOD,*reversed(pts))
                prev = pts
            m.face(WOOD,*pts)
            if not m.lod:
                # Paired kernels break the crest without a forest of separate stalks.
                for j in (2,5,8):
                    slot = center+width*(j/steps-.5)
                    x,z = polar(slot,r+.009*sin(4*j/steps+center))
                    y = m.floor(x,z)+.059+.014*sin(j*1.73+row)+row*.009
                    m.loft([ring(x,y-.015,z,.009,.009,3),ring(x+.006,y+.014,z,.012,.009,3),
                            [(x+.016,y+.034,z)]*3], 'ffe594' if j%2 else 'f6c047',False,False)
    for j in range(3):
        m.place(hay+(j-1)*(.41 if hay<4 else .66),(.656 if j!=1 else .52))
        h = .136+.037*(j%2)
        m.pot(0,0,[(-.04,.052),(.063,.034),(h,.056),(h+.029,.016)],'ffc349',6)
        m.pot(0,0,[(.05,.041),(.068,.04)],BARK,6,bottom=False,top=False)
        if not m.lod:
            for i in range(7):
                x,z = polar(i*24/7,.047)
                m.pot(x,z,[(h-.022,.012),(h+.006,.015),(h+.037,.001)],'ffe896',4)


def pine(m, h, w, seed):
    m.pot(0,0,[(-.081,.026),(.16,.016)],BARK,5,bottom=False)
    for tier in range(3):
        y = h*(.20+.184*tier)
        r = w*(1-.183*tier)
        n = 7 if m.lod else 12
        rim = ring(0,y,0,r,r,n,.7*tier+seed)
        rim = [(x*(1-.20*(i%2)),v+.027*(i%2)+.009*sin(i+seed),z*(1-.20*(i%2)))
               for i,(x,v,z) in enumerate(rim)]
        top = [(0,h*(.645+.1775*tier),.006)]*n
        m.loft([[(0,y+.026,0)]*n,rim], '174138',False,False)
        body = [rim,top] if m.lod else [rim,ring(.004,y+h*.109,0,r*.64,r*.64,n,.7*tier+seed+.105),top]
        m.loft(body, ['235744','297451','479962'][tier],False,False)


def forest(m):
    cabin, logs, conifers, oaks, path = [
        (2.2,19.91, [17.2,15.5,19,10.8,12.1,5.8], [13.6,4,21.17], 3.0),
        (16.85,12,[7.4,9,5.5,20,21.7,23],[3.99,10.5,18.5], 17.6),
        (6,1.3,[20.5,18.7,22.2,13.8,15.4,23.6],[17,7.7,9.1], 6.8)
    ][m.v]
    house(m,cabin,cabin,'shed')
    for i,slot in enumerate(conifers):
        m.place(slot,[.57,.467,.556,.585,.49,.55][i])
        pine(m,[.398,.332,.316,.46,.325,.31][i],[.124,.092,.113,.127,.086,.098][i],i)
    for slot in [conifers[0]+.84,conifers[3]-.82]:
        m.place(slot,.643)
        pine(m,.229,.067,slot)
    for i,slot in enumerate(oaks):
        m.place(slot,.56)
        m.pot(0,0,[(-.08,.036),(.201,.017)],BARK,6,bottom=False)
        for j in range(3):
            x,z = polar(j*8+i,.052)
            if not m.lod:
                m.rod((0,.096,0),(x,.203,z),.015,WOOD)
            m.stone(x,.222+.048*(j==0),z,.085,.113,.08,
                    ['70a448','418454','9ebc4b'][j],4 if m.lod else 7)
    m.place(logs,.55)
    for i in range(3):
        y,z = (.038,.039*(2*i-1)) if i<2 else (.10,0)
        m.rod((-.116,y,z),(.116,y,z),.037,BARK,6)
        for side in [-1,1]:
            m.rod((side*.116,y,z),(side*.119,y,z),.029,CUT,6,False)
            m.face(CUT,*[(side*.119,y+.029*cos(t*pi/3),z+.029*sin(t*pi/3)*side) for t in range(6)])
            if not m.lod:
                for r,dx,color in [(.021,.120,WOOD),(.014,.121,CUT),(.006,.122,BARK)]:
                    m.face(color,*[(side*dx,y+r*cos(t*pi/3),z+r*sin(t*pi/3)*side) for t in range(6)])
    if m.lod:
        return
    for j,slot in enumerate(oaks+conifers[::2]):
        m.place(slot+.69,.436)
        for x in [-.036,.019,.05]:
            m.stone(x,m.floor(x,0)+.026,0,.041,.041,.044,'69953c' if x>0 else '39743a',5)
    for i in range(5):
        m.place(path+.245*i,.476+.017*sin(i*1.2))
        m.stone(0,.005,0,.022,.012,.036,'b49b76',5)
    for j in range(2):
        m.place(logs-.48+j*.77,.676)
        m.pot(0,0,[(-.038,.041),(.057,.032)],BARK,7)
        m.pot(0,0,[(.057,.026),(.06,.024)],CUT,7)


def wheel(m, x, y, z, r, color):
    m.rod((x-.008,y,z),(x+.008,y,z),r,color,7)
    if not m.lod:
        m.rod((x-.011,y,z),(x+.011,y,z),r*.37,BRASS,6)


def clay(m):
    kiln, cart, bricks, rack, hill = [(3,4.46,22.26,9,17.6),(20,15.6,1.4,3.3,6.4),(9,13.8,7.65,3.4,19.8)][m.v]
    m.place(kiln,.545)
    m.pot(0,0,[(-.04,.136),(.123,.139),(.192,.111),(.235,.065)],'ae462b',10)
    m.pot(0,0,[(.214,.075),(.245,.058),(.351,.043)],'c26339',8)
    m.pot(0,0,[(.343,.055),(.376,.055)],ROOF,8)
    m.pot(0,0,[(.376,.039),(.377,.039)],DARK,8,bottom=False)
    m.anchor('smoke',(0,.377,0))
    m.arch(0,-.006,.141,.066,.066,'401c22')
    m.arch(0,.003,.142,.046,.024,'ff6928')
    m.arch(0,.004,.143,.028,.011,'ffda53')
    for j in range(9):
        t = j*pi/9
        def brick(angle,r):
            return (r*cos(angle),.063+r*sin(angle),.149)
        chip = [brick(t,.061),brick(t,.087),brick(t+.327,.087),brick(t+.327,.061)]
        paint = 'ed9854' if j%2 else 'db7544'
        if m.lod:
            m.face(paint,*chip)
        else:
            m.loft([[(x,y,.097) for x,y,_ in chip],[(x,y,.164) for x,y,_ in chip]],paint,False)
    for s in (-1,1):
        m.box(s*.073,.031,.135,.023,.066,.057,'dd7238')
    if not m.lod:
        # Staggered running bond on the dome and chimney.
        for j,(y,r,rt) in enumerate([(.014,.14,.141),(.052,.141,.142),(.09,.142,.141),
                                      (.128,.139,.125),(.164,.125,.106),(.2,.106,.069),
                                      (.255,.058,.053),(.296,.053,.046)]):
            count = 14 if j<6 else 7
            for i in range(count):
                a,b = (i+j*.5)*2*pi/count,(i+.92+j*.5)*2*pi/count
                if cos((a+b)/2)>.79 and j<4:
                    continue
                lo,hi = (r/cos((b-a)/2)),(rt/cos((b-a)/2))
                m.face(['d36a3c','c45936','e08143'][(j+i*2)%3],
                       (lo*sin(a),y,lo*cos(a)),(lo*sin(b),y,lo*cos(b)),
                       (hi*sin(b),y+.033,hi*cos(b)),(hi*sin(a),y+.033,hi*cos(a)))
        for i in [-1,0,1]:
            m.rod((i*.02,.016,.135),(i*.022,.012,.17),.009,'ffac2e',5)
    for j in range(3):
        m.place(hill+(j-1)*1.56,.583)
        for k in range(4):
            h = -.126+.053*k
            w = .127-.015*k
            m.pot(.008*k,0,[(h-(.247 if k==0 else .078),w+.01),(h,w)],['9d3929','bb4828','cb6031','f49752'][k],
                  6,.88,.24+j,bottom=False)
            if not m.lod:
                m.pot(.008*k,0,[(h-.014,w+.004),(h-.007,w+.005)],'ffc07c',6,.88,.24+j,False,False)
    # Broken clay and strata at the toe of the cut.
    for j in range(3 if m.lod else 12):
        slot = hill-2.16+((j*5)%12)*.39
        m.place(slot,.421+.023*cos(j*2.7))
        m.stone(0,.012,0,.031+.008*sin(j),.025,.027,['e58a45','b65231','ecae6f'][j%3],5)
    m.place(bricks,.608)
    for k in range(4):
        for j in range(4-k):
            for row in range(2):
                m.box((j-(3-k)/2)*.061,.015+.031*k,(row-.5)*.057,.056,.028,.052,
                      ['c14c2b','ec783e','a83925'][(j+row+k)%3],False)
    m.place(rack,.55)
    m.y += max(m.floor(i*.106,j*.052) for i in [-1,1] for j in [-1,1])
    for s in [-1,1]:
        for t in [-1,1]:
            y = m.floor(s*.101,t*.048)-.025
            m.box(s*.101,(.155+y)/2,t*.048,.013,.155-y,.014,BARK)
    for h in [.044,.125]:
        m.box(0,h,0,.22,.012,.106,WOOD)
        for j in range(4):
            m.box((j-1.5)*.051,h+.021,0,.044,.028,.08,'ec9558')
    m.place(cart,.543,cart+5)
    m.y += m.floor(0,.079)
    wheel(m,0,.04,.079,.04,BARK)
    for s in [-1,1]:
        m.rod((.025*s,.052,.08),(.055*s,.084,-.136),.011,WOOD)
        m.rod((s*.036,.056,-.047),(s*.036,-.024,-.056),.012,BARK)
    m.box(0,.081,0,.103,.052,.115,WOOD)
    if not m.lod:
        for x in [-.053,.053]:
            for j in range(3):
                m.box(x,.064+j*.019,0,.008,.014,.122,'ba7939')
            m.box(x,.064,.043,.013,.013,.013,IRON)
    m.box(0,.11,0,.086,.011,.102,BARK)
    m.stone(0,.117,0,.043,.024,.05,TILE)


def sheep(m):
    home, flock, paddock, pond = [
        (13,[.45,1.95,3.39,5.3,6.9,18.8],5,15.1),
        (22,[3,4.6,6,11.7,16.8,18.2,19.8],12, 9.1),
        (10,[1,2.5,7,16.2,17.6,19.2],21,8.35)
    ][m.v]
    house(m,home,home,'cottage')
    for j,slot in enumerate(flock):
        m.place(slot,[.567,.47,.585,.534,.461,.58,.486][j],slot+[2,-2,4,-3,3,6,1][j])
        grazing = (j+m.v)%2
        m.y += max(.007,m.floor(0,.087)-(.012 if grazing else .048))
        wool = ['fff3d6','fffdf0','f5e3c7'][j%3]
        coal = '3f3535'
        for s in [-1,1]:
            for t in [-1,1]:
                x,z = s*.029,t*.044
                m.rod((x,m.floor(x,z)-.012,z),(x,.066,z),.013,coal,4,False)
        m.stone(0,.079,0,.063,.057,.083,wool,5 if m.lod else 8)
        if not m.lod:
            for k in range(5):
                x,z = polar(k*4.8,.04)
                m.stone(x,.096+.008*sin(k),z*1.42,.034,.036,.037,wool,5)
            m.stone(0,.074,-.082,.02,.023,.023,'e1c4a1',5)
        h = .057 if grazing else .111
        z = .087 if grazing else .077
        m.stone(0,h,z,.036,.043,.038,coal,5 if m.lod else 7)
        for s in [-1,1]:
            m.rod((s*.019,h+.018,z),(s*.053,h+.002,z-.014),.014,coal,4)
            if not m.lod:
                m.pot(.018*s,z+.029,[(h+.004,0),(h+.009,.005),(h+.014,0)],'fff6cd',4)
        if not m.lod:
            m.stone(0,h+.034,z-.009,.032,.017,.027,wool,5)
            m.stone(0,h-.016,z+.032,.022,.012,.011,'7b5a50',5)
    fence(m,[paddock+j*.89 for j in range(6)],.674)
    fence(m,[paddock+11.6+j*.83 for j in range(5)],.663)
    m.place(pond,.548)
    for x in [-.065,.065]:
        h = m.floor(x,0)-.021
        m.box(x,h/2,0,.028,abs(h)+.032,.074,WOOD)
    m.box(0,.021,0,.17,.065,.088,BARK)
    for s in [-1,1]:
        m.box(0,.054,s*.039,.182,.026,.013,WOOD)
        m.box(s*.081,.054,0,.014,.027,.078,WOOD)
    m.box(0,.055,0,.15,.006,.066,'57bfc4')
    if not m.lod:
        for j in range(37):
            m.place(j*.549+.07*m.v,.659+.024*sin(1.7*j))
            for t in [-1,0,1]:
                m.face('b8c74c' if t else '548239',(-.013,.0,.002*t),(.012,.0,.002*t),
                       (.023*t,.037+.016*cos(j+t),.007*t))
            if j%4:
                m.stone(.005,.038,.004,.013,.011,.012,['ffcb31','fff0d8','d96d81'][j%3],4)


def ore(m):
    mine, summit, spurs = [(8.35,17,[20.15,13.7,4]),(14,7,[4.81,10.6,20]),(12,21,[17.9,23.8,9])][m.v]
    # Snow splits follow the existing V9 high ridges, rising only at their
    # lower flanks. V9 already supplies the central granite massif.
    for j,slot in enumerate(spurs+[summit-1.15,summit+1.25]):
        m.place(slot,.57)
        h = min([.30,.235,.256,.16,.185][j],1.046-m.y)
        n = 7 if m.lod else 11
        base = [(x,min(-.068,m.floor(x,z)-.065),z) for x,_,z in ring(0,0,0,.152,.149,n)]
        snow = ring(0,h*.54,0,.074,.069,n,.18)
        snow = [(x,y+.038*sin(i*7.6+j),z) for i,(x,y,z) in enumerate(snow)]
        peak = (.027*sin(j*3),h,.02*cos(j))
        for i in range(n):
            m.face(['384b62','678192','8d9baa','4f647b'][(i+j)%4],
                   base[i-1],base[i],snow[i],snow[i-1])
            m.face(['edf6fa','bad4e5','ffffff'][(i+j)%3],snow[i-1],snow[i],peak)
    m.place(mine,.53,mine+5.2)
    # A recessed cut through a separate spur, two portal jambs and a lintel.
    m.y += .004
    m.pot(0,-.084,[(-.064,.135),(.144,.13),(.234,.082),(.284,.024)],'667586',8,.54,0,False)
    m.arch(0,-.009,-.009,.081,.109,'1a1821')
    # A rock apron ties the headframe and the loaded truck into the spur.
    for s in [-1,1]:
        for j in range(3):
            x,z = s*(.104+.011*sin(j)),.022+j*.057
            m.stone(x,m.floor(x,z)+.012,z,.037,.065-.018*j,.046,
                    ['5b697d','405068','798a96'][j],5)
    if not m.lod:
        m.rod((.084,.158,.023),(.084,.158,.069),.006,IRON)
        m.rod((.084,.16,.062),(.084,.126,.062),.004,BARK)
        m.pot(.084,.062,[(.097,.014),(.124,.014)],'ffd980',6)
        m.pot(.084,.062,[(.123,.019),(.134,.007)],IRON,6)
        for j in range(11):
            x,z = (-1)**j*(.107+.008*cos(j)),.093+.012*j
            m.stone(x,m.floor(x,z)+.006,z,.013,.012,.018,'b6bbc7' if j%3 else '867e73',4)
    m.box(0,.06,-.022,.151,.14,.02,'201d24')
    for s in [-1,1]:
        m.rod((.085*s,-.04,.007),(.072*s,.163,.007),.023,WOOD)
        m.rod((.071*s,.096,.018),(.026*s,.155,.018),.014,BARK)
        m.rod((s*.104,.151,.013),(0,.221,.013),.018,WOOD)
        m.box(s*.041,.016,.109,.011,.018,.25,'9caabb')
    m.box(0,.159,.022,.209,.026,.031,'b27947')
    for i in range(4 if m.lod else 8):
        m.box(0,.001,.006+i*(.072 if m.lod else .031),.131,.022,.013,BARK)
    if not m.lod:
        for side in [-1,1]:
            for j in range(3):
                m.rod((.08*side,-.015,.015+j*.082),(.08*side,.074,.015+j*.082),.009,WOOD)
            m.rod((.08*side,.067,.01),(.08*side,.072,.195),.007,BARK)
    for x in [-.046,.046]:
        for z in [.079,.153]:
            wheel(m,x,.047,z,.023,IRON)
    m.box(0,.064,.116,.103,.019,.124,IRON)
    m.box(0,.103,.116,.119,.067,.135,'757884')
    m.box(0,.136,.116,.129,.013,.145,IRON)
    for i in range(5):
        x,z = polar(i*4.8,.034)
        m.stone(x,.148+.014*sin(i),z+.116,.024,.026,.029,'a1b7ca' if i%2 else 'e6cb87',5)
    if not m.lod:
        for x in [-.048,.048]:
            m.box(x,.102,.185,.01,.061,.007,IRON)
            for y in [.085,.121]:
                m.rod((x,y,.188),(x,y,.193),.005,BRASS,6)
        for s in [-1,1]:
            m.rod((s*.075,.155,.03),(s*.075,.155,.044),.009,BRASS,7)
    for j,slot in enumerate([spurs[0]+(1 if m.v==1 else -.89),spurs[1]-1,spurs[2]+1,mine-1.55]):
        m.place(slot,.541)
        m.pot(0,0,[(-.177,.066),(.006,.077),(.056,.058),(.076,.033)],'344961',6,.89,.27,False)
        for i in range(3 if m.lod else 6):
            x,z = polar(i*4.8,.042 if i else 0)
            h = .162 if i == 0 else .095+.044*sin(i*5+j)
            m.loft([ring(x,.012,z,.022,.022,5),ring(1.32*x,h-.021,1.32*z,.021,.021,5),
                    [(1.44*x,h,1.44*z)]*5],['ffebb9','e2f5ff','c8e6fa'][i%3],False,False)
        if not m.lod:
            for k in range(7):
                x,z = polar(k*3.43,.084)
                m.stone(x,m.floor(x,z)+.008,z,.024,.028,.022,'6d7f91',5)


def palm(m, x, z, h, direction):
    curve = lambda t: (x+direction*.049*t*t, h*t, z+.021*sin(t*pi))
    count = 3 if m.lod else 8
    for j in range(count):
        m.rod(curve(j/count),curve((j+1)/count),.019-j/count*.007,WOOD if j%2 else BARK,5,False)
    a,b,c = curve(1)
    for i in range(8):
        r = .098+.022*(i%2)
        u,v = polar(i*3+direction,r)
        pt = lambda t, s, y: (a+u*t+v*s,b+y,c+v*t-u*s)
        stem = pt(0,0,0)
        tip = pt(1,0,-.038+.056*(i%2))
        ridge = pt(.45,0,.042+.027*(i%2))
        for side in [-1,1]:
            edge = pt(.46,.23*side,.018+.026*(i%2))
            color = ['39794c','7ba43d','abc243','48934a'][(i+side)%4]
            if side>0:
                m.face(color,stem,edge,ridge)
                m.face(color,ridge,edge,tip)
            else:
                m.face(color,stem,ridge,edge)
                m.face(color,ridge,tip,edge)
    if not m.lod:
        for t in [-1,0,1]:
            m.stone(a+.017*t,b-.02,c+.016,.014,.024,.013,'b45727',5)


def desert(m):
    oasis, ruin, dunes, cacti = [(.24,15,[3,12.7,20],[4.2,11.5,16.5,22.4]),(.08,20.7,[2.7,7.9,14],[22.6,12.6,16,18])][m.v]
    m.place(oasis,.529)
    n = 14 if m.lod else 26
    m.pot(0,0,[(-.036,.189),(.036,.18),(.047,.156),(.025,.14)],'c68c56',n,.7,0,False,False)
    m.pot(0,0,[(.024,.146),(.028,.146)],'44d9c4',n,.695,0,False)
    m.pot(.012,.003,[(.028,.116),(.029,.116)],'138f9c',n,.65,0,False)
    if not m.lod:
        for i in [-1,0,1]:
            m.box(i*.033,.031,i*.025,.037,.003,.004,'a1f7de')
    for i in range(11):
        x,z = polar(i*2.18,.168)
        m.stone(x,.036,.69*z,.024,.026+.012*sin(i*4),.021,['dbab75','efc785','b57146'][i%3],5)
    palm(m,-.098,-.062,.374,1)
    palm(m,.103,-.049,.283,-1)
    if m.v:
        palm(m,-.127,.029,.241,1)
    m.place(ruin,.555)
    for s in [-1,1]:
        x = .092*s
        foot = min(m.floor(x+u,v) for u in [-.047,.047] for v in [-.056,.056])-.023
        m.box(x,(.07+foot)/2,0,.097,.07-foot,.117,'aa643d')
        m.box(x,.151,0,.072,.202,.089,'e4a25c')
        m.box(x,.25,0,.089,.033,.108,'a9663e')
        if not m.lod:
            for j in range(3):
                m.box(x,.084+.063*j,0,.074,.011,.092,'c68148')
    for i in range(9):
        def voussoir(t,r,z):
            return (r*cos(t*pi/9),.264+r*sin(t*pi/9),z)
        r = .146 if i==4 else .13
        m.loft([[voussoir(i,.059,z),voussoir(i,r,z),voussoir(i+.98,r,z),voussoir(i+.98,.059,z)]
                for z in [-.047,.047]],'f4be7a' if i%2 else 'd58d4b')
    for dat in dunes:
        m.place(dat,.547)
        for j in range(3):
            prev = None
            count = 5 if m.lod else 11
            for i in range(count+1):
                x = .28*(i/count-.5)
                z = (j-1)*.064+.024*cos(i/count*5+j)
                h = (.028+.013*j)*sin(pi*i/count)
                pts = [(x,m.floor(x,z+dz)+dy,z+dz) for dz,dy in
                       [(-.046,-.015),(-.01,h+.003),(.032,-.009)]]
                if prev:
                    for k,color in enumerate(['ffe1a0','c58748']):
                        m.face(color,prev[k],prev[k+1],pts[k+1],pts[k])
                prev = pts
    for j,slot in enumerate(cacti):
        m.place(slot,.549)
        h = .148+.068*(j%2)
        m.pot(0,0,[(-.046,.026),(h,.024),(h+.018,.009)],'528958',6)
        for s in [-1,1]:
            y = h*(.5+.15*s)
            m.rod((0,y,0),(.052*s,y+.011,0),.016,'477b47',5,False)
            m.rod((.052*s,y,0),(.052*s,y+.071,0),.016,'699b51',5)
        if not m.lod:
            m.stone(0,h+.023,0,.015,.013,.014,'e96343',5)
            for i in [-1,1]:
                m.stone(.055*i,m.floor(.055*i,.047)+.01,.047,.044,.034,.034,'bf8051',5)
    if m.lod:
        return
    m.place(ruin+.98,.49)
    y = m.y
    for x in [-.029,.032]:
        m.y = y
        m.y += m.floor(x,0)-.005
        m.pot(x,0,[(0,.018),(.035,.031),(.052,.027),(.066,.012),(.075,.018)],'b94a2b',7)
        m.pot(x,0,[(.075,.012),(.076,.012)],DARK,6)
        for s in [-1,1]:
            m.rod((x+.026*s,.041,0),(x+.031*s,.064,0),.006,ROOF)
            m.rod((x+.031*s,.064,0),(x,.06,0),.005,ROOF)
    for slot in [ruin-2,oasis+2.27,18]:
        m.place(slot,.565)
        m.rod((-.07,m.floor(-.07,0)-.008,0),(.06,.045,0),.014,'f7d69e',5)
        for j in [-1,1]:
            m.rod((0,.014,0),(.039,.073,j*.039),.009,'c28f58',4)


# Two disjoint landing sites on the original .47 ring. Check the entire
# convex hull of the runtime cover AND feet, including triangle interiors.
POCKETS = dict(forest=[(0,9),(2,15),(4,12)],wheat=[(2,6)]*3,
               sheep=[(10,22),(1,15),(5,14)],clay=[(1,7),(18,23),(6,12)],
               ore=[(23,2),(0,3),(4,7)],desert=[(7,10),(6,11)])


def pocket_collisions(tri, slot):
    s,c = sin(slot*TURN),cos(slot*TURN)
    hull = np.array([(-.195,.02),(-.08,-.051),(.055,-.025),(.083,.02),(.055,.07),(-.08,.109)])
    hull = (hull*1.28+[0,.47])@np.array([[c,-s],[s,c]])
    def axes(pts):
        delta = pts-np.roll(pts,1,axis=-2)
        return delta[...,::-1]*[-1,1]
    a,b = axes(hull).T,axes(tri).transpose(0,2,1)
    def separated(u,v):
        return ((u.max(-2)<v.min(-2)) | (u.min(-2)>v.max(-2))).any(-1)
    return ~(separated(tri@a,hull@a) | separated(tri@b,hull@b))


def validate(data, arrays, ident, resource, low, error):
    doc, _ = unpack(data)
    assert len(doc['materials']) == 1 and len(doc['meshes']) == len(doc['nodes']) == 2
    assert doc['materials'][0]['pbrMetallicRoughness'] == dict(metallicFactor=0., roughnessFactor=.72)
    assert all('uri' not in buf for buf in doc['buffers']) and not doc.get('textures')
    assert EXT in doc['extensionsRequired'] and all(EXT in v['extensions'] for v in doc['bufferViews'])
    for k, suffix in enumerate(['_ground','_decoration']):
        mesh = doc['meshes'][k]
        assert mesh['name'] == ident+suffix == doc['nodes'][k]['name']
        prim, = mesh['primitives']
        assert prim['material'] == 0 and prim['attributes'] == dict(POSITION=4*k,NORMAL=4*k+1,COLOR_0=4*k+2)
        p,n,c,idx = arrays[4*k:4*k+4]
        assert idx.min() >= 0 and idx.max() < len(p) < 65536
        assert np.isfinite(p).all() and np.allclose(np.linalg.norm(n,axis=1),1,atol=1e-4)
        assert 0 <= c.min() <= c.max() <= 1
    p, _, _, i, q, _, _, j = arrays
    points = np.vstack((p,q))
    lo, hi = points.min(0), points.max(0)
    assert np.allclose(lo,[-.853035,0,-.985],atol=1e-4)
    assert np.allclose(hi[[0,2]],[.853035,.985],atol=1e-4)
    peak = PAD+(float(hi[1])-PAD)*LIFT[resource]
    assert .55 <= peak <= 1.08
    top = p[p[:,1] >= PAD-1e-6]
    xz = top[:,[0,2]]
    assert np.allclose(top[((xz@edges).max(1)>.8) | (np.linalg.norm(xz,axis=1)<=.36),1], PAD)
    tri = q[j.reshape(-1,3)][:,:,[0,2]].astype(float)
    center = distances(tri,np.zeros(2))
    edge = float(.985*sqrt(3)/2-(tri@edges).max())
    corner = min(distances(tri,pt) for pt in np.vstack((corners,.985*corners)))
    assert center >= .355 and edge >= .105 and corner >= .255, (ident,center,edge,corner)
    pockets = POCKETS[resource][int(ident[-2:])-1]
    support = surface(p,i)
    for slot in pockets:
        assert not pocket_collisions(tri,slot).any(), (ident,slot)
        def ground_y(x,z):
            s,c = sin(slot*TURN),cos(slot*TURN)
            x,z = 1.28*x,.47+1.28*z
            return PAD+(sample(support,x*c+z*s,z*c-x*s)[0]-PAD)*LIFT[resource]
        feet = [ground_y(x,z) for x,z in [(-.055,-.025),(.055,-.025),(-.055,.07),(.055,.07),(0,.02)]]
        cover = [ground_y(x,z) for x,z in [(-.195,.02),(-.08,-.051),(.083,.02),(-.08,.109),(0,.02)]]
        assert max(feet)-min(feet) < .065 and max(cover) <= max(feet)+.035
    g, d = i.size//3, j.size//3
    assert (1300 <= g <= 2200 and 500 <= d <= 1400) if low else (2400 <= g <= 3800 and len(data) <= 300000)
    return dict(**metadata(data), triangles=g+d, primitives=2, materials=1,
                bounds_min_xyz=lo.tolist(),bounds_max_xyz=hi.tolist(),dimensions_xyz=(hi-lo).tolist(),
                validation=dict(ground_triangles=g,decorative_triangles_tested=d,
                                minimum_center_clearance=center,minimum_edge_margin=edge,
                                minimum_corner_clearance=corner,required_center_radius=.355,
                                required_edge_margin=.105,required_corner_clearance=.255,
                                clear_pocket_yaws=[s*TURN for s in pockets],max_annulus_delta=error,annulus_reference='High' if low else 'V9',
                                peak_after_readability=peak, **{'pass':True,'violations':[]}))


def main():
    manifest = dict(schema=2,version='v10',format='glTF 2.0 binary',units='board world units',
                    up_axis='Y',full_tile_radius=.985,center_surface_y=PAD,center_clear_radius=.355,
                    edge_decoration_margin=.105,corner_clearance=.255,static_material='Catan_V10_Static',
                    source_generator='scripts/build-terrain-v10.py',
                    anchor_space='Local Y-up before readableHeight. Yaw in radians about +Y from +Z. Shared by both tiers.',
                    assets=[])
    outputs = {}
    sculptors = dict(wheat=wheat,forest=forest,clay=clay,sheep=sheep,ore=ore,desert=desert)
    for src in json.loads(relief_source('manifest.json'))['assets']:
        ident, res, v = src['id'],src['resource'],src['variant']
        doc, source = decode(relief_source(src['file']))
        for node in doc['nodes']:
            node['extras']['revision'] = 'v10'
        mat, = doc['materials']
        mat.update(name=manifest['static_material'],pbrMetallicRoughness=dict(metallicFactor=0.,roughnessFactor=.72))
        bvh, high, lod = ground(source[:4],res)
        asset = dict(id=ident,resource=res,variant=v,rotation_y_radians='n * PI / 3, n in 0..5')
        for low, (base, error) in enumerate([high,lod]):
            m = Tile(bvh,res,v,low)
            sculptors[res](m)
            arrays = base+m.arrays()
            data = compressed(doc,arrays)
            path = ('lod/' if low else 'models/')+ident+'.glb'
            record = validate(data,arrays,ident,res,low,error)
            record.update(file=path)
            if not low:
                asset.update(**record,anchors=m.anchors)
            else:
                assert asset['anchors'] == m.anchors
                asset['lod'] = record
            outputs[path] = data
        manifest['assets'].append(asset)
        print(ident,*[(r['triangles'],r['bytes']) for r in (asset,asset['lod'])],flush=True)
    assert len(outputs) == 34
    for tier, records, minimum, maximum, limit in [
            ('High',manifest['assets'],80000,115000,3950000),
            ('LOD',[a['lod'] for a in manifest['assets']],35000,55000,1500000)]:
        size = sum(a['bytes'] for a in records)
        tris = sum(a['triangles'] for a in records)
        print(tier,size,'bytes',tris,'triangles',flush=True)
        assert size <= limit and minimum <= tris <= maximum
    for path,data in outputs.items():
        (OUT/path).parent.mkdir(parents=True,exist_ok=True)
        write_asset(OUT/path,data)
    write_json(OUT/'manifest.json',manifest)


if __name__ == '__main__':
    main()

