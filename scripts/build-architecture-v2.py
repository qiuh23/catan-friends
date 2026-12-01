"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-architecture-v2.py"""
import math
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from catan_asset_glb import ARCH, ARCH_MANIFEST, EXT, metadata, unpack, write_asset, write_json


def linear(code):
    srgb = [int(code[i:i+2], 16)/255 for i in (0, 2, 4)]
    return tuple(v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in srgb)


LIME, PLASTER, OAK, DOOR, STONE, ASH, CAP, SLATE, BRASS = map(linear, (
    'ede3cf', 'e4d7be', '5c4a3a', '4a3728', '7b756c', '8f887d', 'b8b0a1', '595950', 'd8ae62'))
GLASS = linear('1c3038')


class Part:
    def __init__(self):
        self.points, self.faces, self.colors = [], [], []

    def solid(self, vertices, faces, color):
        start = len(self.points)
        self.points.extend(vertices)
        self.faces.extend([start+i for i in face] for face in faces)
        self.colors.extend([color]*len(vertices))

    def loft(self, rings, color):
        size = len(rings[0])
        faces = [list(reversed(range(size)))]
        for j in range(len(rings)-1):
            for i in range(size):
                a, b = j*size+i, j*size+(i+1) % size
                faces.append([a, b, b+size, a+size])
        faces.append(list(range((len(rings)-1)*size, len(rings)*size)))
        self.solid([v for ring in rings for v in ring], faces, color)

    def block(self, x, y, w, d, low, high, color, chamfer=0, bands=()):
        a, b = w/2, d/2
        k = min(chamfer, a*.5, b*.5)
        outline = [(-a, -b), (a, -b), (a, b), (-a, b)] if not k else [
            (-a+k, -b), (a-k, -b), (a, -b+k), (a, b-k), (a-k, b), (-a+k, b), (-a, b-k), (-a, -b+k)]
        self.loft([[(x+u, y+v, z) for u, v in outline] for z in (low, *bands, high)], color)

    def beam(self, start, end, width, color):
        a, b = Vector(start), Vector(end)
        along = (b-a).normalized()
        ref = Vector((0, 0, 1)) if abs(along.z) < .9 else Vector((0, 1, 0))
        u = along.cross(ref).normalized()*(width/2)
        v = along.cross(u)
        self.loft([[tuple(c+s*u+t*v) for s, t in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
                   for c in (a, b)], color)

    def object(self, name, material, colored, root):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        mesh.materials.append(material)
        mesh.update()
        if colored:
            # Corner colors let a downward soffit shade independently of its fascia.
            values = []
            low, high = (.142, .185) if name.startswith('village') else (.270, .315)
            for face in mesh.polygons:
                for idx in face.vertices:
                    z = self.points[idx][2]
                    t = min(1., max(0., z/.036))
                    ao = .78 + .22*t*t*(3-2*t)
                    if low <= z <= high and abs(face.normal.z) < .5:
                        ao *= .94 - .10*(z-low)/(high-low)
                    if face.normal.z < -.25:
                        ao *= .90
                    values.append((*[c*ao for c in self.colors[idx]], 1))
            layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='CORNER')
            layer.data.foreach_set('color', np.array(values, dtype='f').ravel())
            mesh.color_attributes.active_color = layer
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent = root


def gable(part, x, y, w, d, eave, peak, color, turn=False, lip=.008):
    # A pentagonal gable prism has real fascia thickness at both eaves.
    profile = [(-w/2, eave-lip), (w/2, eave-lip), (w/2, eave), (0, peak), (-w/2, eave)]
    if color is None:
        profile.insert(1, (0, peak-lip))
    vertices = []
    for v in (-d/2, d/2):
        for u, z in profile:
            vertices.append((x-v, y+u, z) if turn else (x+u, y+v, z))
    count = len(profile)
    faces = [list(range(count)), list(reversed(range(count, 2*count)))]
    faces += [[i, count+i, count+(i+1) % count, (i+1) % count] for i in range(count)]
    part.solid(vertices, faces, color)


def spire(part, x, y, w, d, eave, peak, sides=4):
    angle = math.pi/4 if sides == 4 else math.pi/8
    ring = [(math.cos(angle+i*2*math.pi/sides), math.sin(angle+i*2*math.pi/sides)) for i in range(sides)]
    mx = max(u for u, v in ring)

    def layer(scale, z):
        return [(x+u*w*scale/(2*mx), y+v*d*scale/(2*mx), z) for u, v in ring]
    # Flared eaves kick out above a narrower, steep upper cap.
    rings = [layer(1, eave-.008), layer(1, eave), layer(.78, eave+.022)]
    part.loft(rings, None)
    part.solid(rings[-1]+[(x, y, peak)], [[i, (i+1) % sides, sides] for i in range(sides)], None)


# Vertically oriented facades. Face-local U points to the viewer's right.
def facade(x, y, side):
    nx, ny = [(0, -1), (1, 0), (0, 1), (-1, 0)][side]
    return lambda u, z, lift: (x-ny*u+nx*lift, y+nx*u+ny*lift, z)


def panel(part, at, outline, depth, color):
    # Counterclockwise in facade space => outward-facing winding.
    part.solid([at(u, z, depth) for u, z in outline], [list(range(len(outline)))], color)


def aperture(part, g, at, base, width, height, door=False):
    def arch(w, h, z):
        r = w/2
        return [(-r, z), (r, z)]+[(r*math.cos(i*math.pi/6), z+h-r+r*math.sin(i*math.pi/6)) for i in range(7)]
    panel(part, at, arch(width+.012, height+.010, base-.005), .0007, ASH if door else CAP)
    panel(part, at, arch(width+.005, height+.004, base-.002), .0013, OAK)
    panel(part if door else g, at, arch(width, height, base), .0019, DOOR if door else GLASS)
    if door:
        for z in (base+.022, base+height*.59):
            part.beam(at(-width*.43, z, .0035), at(width*.43, z, .0035), .004, STONE)
    else:
        panel(part, at, [(-.0015, base), (.0015, base),
              (.0015, base+height), (-.0015, base+height)], .0026, OAK)
        z = base+height*.50
        panel(part, at, [(-width*.48, z), (width*.48, z),
              (width*.48, z+.003), (-width*.48, z+.003)], .0028, OAK)


def clock(part, g, at, z):
    for layer, r, depth, color in [(part, .041, .001, STONE), (part, .037, .002, BRASS), (g, .031, .003, GLASS)]:
        panel(layer, at, [(r*math.cos(a*math.pi/8), z+r*math.sin(a*math.pi/8))
              for a in range(16)], depth, color)
    for i in range(4):
        a = i*math.pi/2
        part.beam(at(.024*math.cos(a), z+.024*math.sin(a), .004),
                  at(.029*math.cos(a), z+.029*math.sin(a), .004), .003, BRASS)
    for u, v in [(-.014, .009), (.006, .021)]:
        part.beam(at(0, z, .005), at(u, z+v, .005), .004, CAP)


def village(walls, roofs, g, dormer):
    w, d = (.34, .31) if dormer else (.33, .30)
    a, b = .128, .113
    walls.block(0, 0, w-.013, d-.014, 0, .025, STONE, .016)
    walls.block(0, 0, w-.024, d-.024, .025, .045, ASH, .011)
    walls.block(0, 0, 2*a, 2*b, .044, .218, PLASTER if dormer else LIME, bands=(.142, .175, .185))
    gable(walls, 0, 0, 2*a, 2*b, .218, .369, LIME)
    for x in (-a, a):
        for y in (-b, b):
            walls.block(x, y, .012, .012, .044, .180, OAK)
    for z in (.056, .163):
        walls.block(0, 0, 2*a+.012, 2*b+.012, z, z+.009, OAK)
    for sign in (-1, 1):
        y = sign*(b+.003)
        for x in (-.088, .088):
            walls.beam((x, y, .175), (0, y, .317), .008, OAK)
        walls.beam((0, y, .175), (0, y, .342), .010, OAK)
        for x in (-.082, .082):
            aperture(walls, g, facade(x, y, 0 if sign < 0 else 2), .09, .042, .050)
        aperture(walls, g, facade(0, y, 0 if sign < 0 else 2), .223, .031, .050)
        for x in (-a, a):
            at = facade(x, sign*.048, 1 if x > 0 else 3)
            aperture(walls, g, at, .09, .040, .056)
    aperture(walls, g, facade(0, -b, 0), .045, .055, .105, True)
    walls.block(0, -.126, .091, .046, .004, .016, ASH, .006)
    walls.block(0, -.121, .082, .037, .016, .033, CAP, .004)
    for x in (-.041, .041):
        walls.block(x, -.138, .007, .007, .016, .142, OAK)
    gable(walls, 0, -.124, .103, .052, .143, .164, OAK, lip=.005)
    gable(roofs, 0, 0, w, d, .175, .378 if dormer else .376, None)
    walls.block(-.090, .053, .030, .034, .254, .348, ASH, .003)
    walls.block(-.090, .053, .038, .042, .345, .358, CAP, .003)
    walls.block(-.090, .053, .024, .028, .358, .359, SLATE)
    if dormer:
        # Side-facing gable projects from the main roof, below its single ridge.
        walls.block(.084, -.024, .061, .072, .225, .280, PLASTER)
        gable(walls, .084, -.024, .072, .065, .278, .317, LIME, turn=True)
        gable(roofs, .075, -.024, .085, .090, .279, .326, None, turn=True, lip=.005)
        aperture(walls, g, facade(.115, -.024, 1), .236, .037, .045)


def base(w):
    for width, depth, low, high, color in [(.46, .44, 0, .031, STONE), (.447, .425, .031, .056, ASH),
                                           (.422, .401, .056, .088, STONE), (.431, .409, .088, .10, CAP)]:
        w.block(0, 0, width, depth, low, high, color, .021)


def hall(w, r, g, clockhall):
    w.block(0, -.005, .342, .272, .098, .303, PLASTER, .006, bands=(.270, .290))
    for z in (.120, .280):
        w.block(0, -.005, .35, .28, z, z+.011, ASH, .006)
    for x in (-.135, -.055, .045, .13):
        aperture(w, g, facade(x, -.142, 0), .178, .035, .077)
    peak = .422 if clockhall else .404
    gable(w, 0, -.005, .272, .342, .319, peak-.009, LIME, turn=True, lip=.017)
    gable(r, 0, -.005, .31, .367, .310, peak, None, turn=True)
    # Paired gallery lights on the exposed side of the hall.
    for y in (.034, .096):
        at = facade(.171, -.005+y, 1)
        panel(w, at, [(-.014, .193), (.014, .193), (.014, .254), (0, .269), (-.014, .254)], .001, CAP)
        panel(g, at, [(-.010, .198), (.010, .198), (.010, .251), (0, .262), (-.010, .251)], .002, GLASS)
    if clockhall:
        w.block(-.010, -.040, .164, .283, .10, .321, LIME)
        gable(w, -.010, -.040, .164, .283, .329, .429, LIME, lip=.009)
        gable(r, -.010, -.040, .19, .316, .323, .438, None)
        aperture(w, g, facade(-.010, -.182, 0), .102, .071, .137, True)
        for x in (-.069, .049):
            w.block(x, -.183, .018, .020, .10, .316, ASH, .002)
    else:
        aperture(w, g, facade(-.035, -.143, 0), .102, .070, .137, True)
    for i in range(3):
        w.block(-.015, -.183+i*.008, .099-i*.005, .043, .032+i*.022, .054+i*.022, ASH if i % 2 else CAP, .005)


def tower(w, r, g, x, y, width, top, peak, clockface=False):
    w.block(x, y, width, width, .099, top, PLASTER if clockface else LIME, .008)
    for z, extra, h, col in [(top*.64, .005, .013, ASH), (top-.06, .008, .012, ASH),
                             (top-.028, .018, .016, CAP), (top-.012, .026, .012, ASH)]:
        w.block(x, y, width+extra, width+extra, z, z+h, col, .006)
    for side, (nx, ny) in enumerate([(0, -1), (1, 0), (0, 1), (-1, 0)]):
        at = facade(x+nx*width/2, y+ny*width/2, side)
        if clockface:
            clock(w, g, at, top-.085)
        else:
            aperture(w, g, at, top-.126, width*.25, .071)
        aperture(w, g, at, top-.227, width*.19, .060)
        if not clockface:
            # Merlons remain visible outside the base of the colored cap.
            for u in (-.34, .34):
                X, Y, _ = at(width*u, 0, .007)
                w.block(X, Y, .023, .023, top-.003, top+.020, CAP)
    spire(r, x, y, width+.017, width+.017, top+.012, peak)


def city(w, r, g, clockhall):
    base(w)
    hall(w, r, g, clockhall)
    if clockhall:
        tower(w, r, g, -.111, .106, .165, .622, .814, True)
        x, y, rad = .139, -.135, .071
        outline = [(math.cos(math.pi/8+i*math.pi/4), math.sin(math.pi/8+i*math.pi/4)) for i in range(8)]
        for radius, lo, hi, col in [(rad, .10, .462, LIME), (rad+.006, .438, .453, ASH), (rad+.010, .453, .469, CAP)]:
            w.loft([[(x+radius*u, y+radius*v, z) for u, v in outline] for z in (lo, hi)], col)
        for side, (nx, ny) in enumerate([(0, -1), (1, 0), (0, 1), (-1, 0)]):
            at = facade(x+nx*rad*math.cos(math.pi/8), y+ny*rad*math.cos(math.pi/8), side)
            aperture(w, g, at, .372, .025, .049)
        spire(r, x, y, .159, .159, .475, .593, 8)
    else:
        tower(w, r, g, -.106, .093, .190, .563, .790)
        tower(w, r, g, .131, -.100, .140, .447, .582)
        for side in (-1, 1):
            w.block(side*.194, -.014, .018, .255, .099, .140, ASH, .003)
            for y in (-.120, -.047, .026, .099):
                w.block(side*.194, y, .024, .031, .139, .161, CAP)


def material(name, roughness, metal, color, vertex=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    for key, val in [('Roughness', roughness), ('Metallic', metal), ('Base Color', (*color, 1))]:
        bsdf.inputs[key].default_value = val
    if vertex:
        attr = mat.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Color'
        mat.node_tree.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


def build(name, path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    w, r, g = Part(), Part(), Part()
    if name.startswith('city'):
        city(w, r, g, name == 'city_clockhall')
    else:
        village(w, r, g, name == 'village_dormer')
    root = bpy.data.objects.new('Catan_'+name, None)
    bpy.context.collection.objects.link(root)
    w.object(name+'_static', material('Catan_Palette', .72, 0, (1, 1, 1), True), True, root)
    g.object(name+'_windows', material('WindowGlow', .24, .12, GLASS), False, root)
    r.object(name+'_owner', material('OwnerTint', .56, .04, linear('e7a593')), False, root)
    # Blender 5.3 otherwise rounds POSITION and NORMAL with its 12-bit
    # exponential filter. Pass these arrays through the native unfiltered path.
    from io_scene_gltf2.io.exp.meshopt import MeshoptEncoder
    native_encode = MeshoptEncoder.encode_attribute

    def exact_attribute(name, array, stride, settings):
        return native_encode('RAW', array, stride, settings)
    with patch.object(MeshoptEncoder, 'encode_attribute', staticmethod(exact_attribute)):
        result = bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_yup=True,
                                           export_meshopt_compression_enable=True, export_meshopt_extension=EXT,
                                           export_all_vertex_colors=False, export_vertex_color='MATERIAL',
                                           export_texcoords=False, export_animations=False)
    assert 'FINISHED' in result
    return path.read_bytes()


def main():
    manifest = json.loads(ARCH_MANIFEST.read_text())
    outputs = {}
    with tempfile.TemporaryDirectory() as tmp:
        for asset in manifest['assets']:
            name = asset['id']
            path = ARCH/asset['file']
            if name not in ('village_timber', 'village_dormer', 'city_citadel', 'city_clockhall'):
                continue
            data = build(name, Path(tmp)/path.name)
            doc, _ = unpack(data)
            prims = [p for mesh in doc['meshes'] for p in mesh['primitives']]
            positions = [doc['accessors'][p['attributes']['POSITION']] for p in prims]
            size = np.max([a['max'] for a in positions], axis=0)-np.min([a['min'] for a in positions], axis=0)
            triangles = sum(doc['accessors'][p['indices']]['count']//3 for p in prims)
            asset.update(triangles=triangles, primitives=len(prims),
                         nodes=[n['name'] for n in doc['nodes'] if 'mesh' in n], dimensions_xyz=size.tolist(),
                         blender=bpy.app.version_string, **metadata(data))
            print(name, triangles, size.tolist(), len(data))
            outputs[path] = data
    for path, data in outputs.items():
        write_asset(path, data)
    manifest['blender'] = bpy.app.version_string
    write_json(ARCH_MANIFEST, manifest)


if __name__ == '__main__':
    main()
