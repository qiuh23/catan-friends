"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-terrain-v11.py [-- --only catan_terrain_ore_01]"""
import json
import runpy
import sys
from math import cos, sin, sqrt, pi
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from catan_asset_glb import decode_meshopt, metadata
from catan_cycles_baker import bake, prepare
from catan_v11_parts import Model, PBR, STATIC, TERRAIN, arguments, manifest, publish, textured

# Load the fitted miniatures and endpoint-locked QEM, never the V10 main or assets.
sculpt = runpy.run_path(str(HERE/'build-terrain-v10.py'))
relief_source, ground = sculpt['relief_source'], sculpt['ground']
edges, corners, distances = sculpt['edges'], sculpt['corners'], sculpt['distances']
POCKETS, LIFT, TURN = sculpt['POCKETS'], sculpt['LIFT'], sculpt['TURN']
sample, surface = sculpt['sample'], sculpt['surface']
polar, ring, linear = sculpt['polar'], sculpt['ring'], sculpt['linear']
PAD = .2675
HUES = dict(forest='477e5f', clay='b97854', sheep='7d9c4f', wheat='b08f31', ore='6d8794', desert='dfc88d')


def geometry(tile):
    """Use authored paint, without the legacy per-corner fake AO pass."""
    t = np.asarray(tile.faces, dtype=float)
    t[:, :, 1] = PAD+(t[:, :, 1]-PAD)/tile.scale
    n = np.cross(t[:, 1]-t[:, 0], t[:, 2]-t[:, 0])
    length = np.linalg.norm(n, axis=1)
    assert length.min() > 1e-12
    n /= length[:, None]
    p = t.reshape(-1, 3).astype('f')
    c = np.repeat(tile.paint, 3, axis=0).astype('f')
    return [p, n.repeat(3, axis=0).astype('f'), c, np.arange(len(p)).reshape(-1, 1)]


def inlay(base, bvh, resource, variant, low):
    # The original skirt slopes from R=.985 at .160 to R=.970 at .215.
    # Bury both returns into that slope. No top or bottom vertex is replaced.
    trim = sculpt['Tile'](bvh, resource, variant, low)
    trim.scale, trim.y = 1., 0.
    profile = [(.169, .981), (.173, .984), (.179, .984), (.181, .982),
               (.198, .978), (.201, .978), (.205, .976), (.208, .970)]
    palette = ['543528', 'd7bc92', 'ac7842', '70442e', 'c89955', 'e1c892', '80533c']
    for (y, r), (yy, rr), paint in zip(profile, profile[1:], palette):
        trim.pot(0, 0, [(y, r), (yy, rr)], paint, 6, bottom=False, top=False)
    p, n, c, i = geometry(trim)
    assert p[:, 1].max() < PAD-.005 and (p[:, [0, 2]] @ edges).max() < .985*sqrt(3)/2
    top = base[0][:, 1] >= PAD-1e-6
    colors = base[2].copy()
    colors[top] = .72*colors[top]+.28*linear(HUES[resource])
    return [np.vstack((base[0], p)), np.vstack((base[1], n)), np.vstack((colors, c)),
            np.vstack((base[3], i+len(base[0])))]


def details(m, resource):
    """Add secondary silhouettes at the original landmark stations."""
    if resource == 'forest':
        for slot, radius, h in [([17.2, 7.4, 20.5][m.v], .57, .398),
                                ([10.8, 20, 13.8][m.v], .585, .46)]:
            m.place(slot, radius)
            for j in range(6):
                a = j*4+1
                x, z = polar(a, .094)
                l, r = polar(a-1.2, .074), polar(a+1.2, .074)
                tip = (x, h*.635+.008*sin(j), z)
                root = (0, h*.91, 0)
                m.face('387f52', root, (l[0], h*.69, l[1]), tip)
                m.face('246149', root, tip, (r[0], h*.69, r[1]))
        m.place([19.91, 12, 1.3][m.v], .55)
        a, b = (-.09, m.floor(-.09, .096)+.014, .096), (.063, m.floor(.063, .115)+.014, .115)
        m.rod(a, b, .018, '59321e', 6)
        m.rod(b, (b[0]+.003, b[1], b[2]), .014, 'ecc889', 6)
    elif resource == 'clay':
        m.place([22.26, 1.4, 7.65][m.v], .608)
        for x in (-.088, 0, .088):
            m.box(x, -.009, 0, .025, .017, .132, '65402b')
        for z in (-.049, 0, .049):
            m.box(0, .001, z, .248, .007, .038, 'a26a3a')
        for j in range(3):
            m.place([17.6, 6.4, 19.8][m.v]+(j-1)*1.56, .583)
            m.pot(.024, 0, [(.018, .084), (.025, .082)], 'e99b63', 6, .88, .24+j, False, False)
    elif resource == 'sheep':
        for j in range(7):
            m.place([5, 12, 21][m.v]+.27+j*.40, .653)
            m.stone(0, .013, 0, .034, .026, .021, ['8d8273', 'b2a692'][j % 2], 5)
            if not m.lod and j < 6:
                m.stone(.031, .039, 0, .031, .019, .020, 'd7bc92', 5)
        slot = [.45, 3, 1][m.v]
        m.place(slot, .567, slot+2)
        h = .057 if m.v % 2 else .111
        m.y += max(.007, m.floor(0, .087)-(.012 if m.v % 2 else .048))
        m.pot(0, .064, [(h-.043, .013), (h-.024, .006)], 'edb74d', 6)
    elif resource == 'wheat':
        m.place([17, 13, 9][m.v], .55)
        for y, r in [(.265, .09), (.284, .087)]:
            m.pot(0, 0, [(y, r), (y+.005, r+.002)], 'ac6536', 8, phase=pi/8, bottom=False, top=False)
        for x in (-.013, .013):
            m.box(x, .179, .099, .004, .044, .005, 'c89b5b')
        for j in range(5):
            m.place([22.3, 22.4, 12.4][m.v]+(j-2)*.35, .42)
            m.rod((0, .032, 0), (.008, .103, 0), .003, 'e4a22c', caps=False)
            m.pot(.008, 0, [(.089, .005), (.108, .009), (.125, .001)], 'ffdf78', 4)
    elif resource == 'ore':
        mine = [8.35, 14, 12][m.v]
        m.place(mine, .53, mine+5.2)
        for s in (-1, 1):
            m.rod((s*.089, .006, .022), (s*.075, .166, .022), .008, '9d6537')
            m.rod((s*.074, .14, .033), (s*.035, .159, .033), .006, 'eac475')
        for slot in [[20.15, 4.81, 17.9][m.v]+(1 if m.v == 1 else -.89), mine-1.55]:
            m.place(slot, .541)
            for j in (-1, 1):
                m.loft([ring(.032*j, .03, .022, .014, .015, 5),
                        ring(.042*j, .108, .035, .012, .011, 5),
                        [(.053*j, .14, .035)]*5], 'eac475', False, False)
    else:
        m.place([.24, .08][m.v], .529)
        for j in range(5):
            x, z = polar(j*.81-1.62, .156)
            m.stone(x, .048, .70*z, .015, .011, .013, 'd7bc92', 4)
        m.place([15, 20.7][m.v]+.98, .49)
        for x in (-.029, .032):
            y = m.floor(x, 0)-.005
            if m.lod:
                m.pot(x, 0, [(y, .018), (y+.037, .03), (y+.068, .013)], 'b94a2b', 6)
            m.pot(x, 0, [(y+.04, .031), (y+.045, .03)], '236e70', 7, bottom=False, top=False)
        m.place([3, 2.7][m.v], .547)
        steps = 4 if m.lod else 8
        for j in range(steps+1):
            x = .28*(j/steps-.5)
            z = .064+.024*cos(j/steps*5+2)-.01
            y = m.floor(x, z)+.054*sin(pi*j/steps)+.003
            if j:
                m.rod(prev, (x, y, z), .004, 'ffecbc', caps=False)
            prev = (x, y, z)


def validate(data, arrays, ident, resource, low, error):
    assert error <= .015
    for k in (0, 4):
        p, n, uv, idx = arrays[k:k+4]
        assert idx.max() < len(p) < 65536
        assert np.isfinite(p).all() and np.allclose(np.linalg.norm(n, axis=1), 1, atol=1e-4)
        assert np.isfinite(uv).all() and uv.shape == (len(p), 2)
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
        assert not sculpt['pocket_collisions'](tri,slot).any(), (ident,slot)
        def ground_y(x,z):
            s,c = sin(slot*TURN),cos(slot*TURN)
            x,z = 1.28*x,.47+1.28*z
            return PAD+(sample(support,x*c+z*s,z*c-x*s)[0]-PAD)*LIFT[resource]
        feet = [ground_y(x,z) for x,z in [(-.055,-.025),(.055,-.025),(-.055,.07),(.055,.07),(0,.02)]]
        cover = [ground_y(x,z) for x,z in [(-.195,.02),(-.08,-.051),(.083,.02),(-.08,.109),(0,.02)]]
        assert max(feet)-min(feet) < .065 and max(cover) <= max(feet)+.035
    g, d = i.size//3, j.size//3
    assert (1300 <= g <= 2200 and 500 <= d <= 1400) if low else (2400 <= g <= 3800)
    return dict(**metadata(data), **PBR, triangles=g+d, primitives=2, materials=1,
                bounds_min_xyz=lo.tolist(),bounds_max_xyz=hi.tolist(),dimensions_xyz=(hi-lo).tolist(),
                validation=dict(ground_triangles=g,decorative_triangles_tested=d,
                                minimum_center_clearance=center,minimum_edge_margin=edge,
                                minimum_corner_clearance=corner,required_center_radius=.355,
                                required_edge_margin=.105,required_corner_clearance=.255,
                                clear_pocket_yaws=[s*TURN for s in pockets],max_annulus_delta=error,annulus_reference='High' if low else 'V9',
                                peak_after_readability=peak, **{'pass':True,'violations':[]}))


def main():
    only = arguments().only
    sources = json.loads(relief_source('manifest.json'))['assets']
    if only:
        sources = [a for a in sources if only in (a['id'], a['id'].removeprefix('catan_terrain_'))]
        if not sources:
            raise SystemExit(f'Unknown terrain ID: {only}')
    prepare()
    outputs, records = {}, []
    for src in sources:
        ident, res, v = src['id'], src['resource'], src['variant']
        _, source = decode_meshopt(relief_source(src['file']))
        bvh, high, lod = ground(source[:4], res)
        asset = dict(id=ident, resource=res, variant=v, rotation_y_radians='n * PI / 3, n in 0..5')
        for low, (base, error) in enumerate((high, lod)):
            tile = sculpt['Tile'](bvh, res, v, low)
            sculpt[res](tile)
            details(tile, res)
            inputs = [inlay(base, bvh, res, v, low), geometry(tile)]
            model = Model()
            streams, model.images = bake(inputs, res, 256 if low else 512, lod=bool(low))
            material = textured(STATIC, 0)
            for role, stream in zip(('ground', 'decoration'), streams, strict=True):
                model.add(ident+'_'+role, stream, material, extras=dict(
                    role=role, asset_id=ident, resource=res, variant=v, revision='v11'))
            data, arrays = model.encode()
            record = validate(data, arrays, ident, res, low, error)
            file = ('lod/' if low else 'models/')+ident+'.glb'
            record.update(file=file)
            outputs[TERRAIN+'/'+file] = data
            if low:
                assert asset['anchors'] == tile.anchors
                asset['lod'] = record
            else:
                asset.update(**record, anchors=tile.anchors)
            print(file, record['triangles'], len(data), flush=True)
        records.append(asset)
    doc = manifest(__file__, records, full_tile_radius=.985, center_surface_y=PAD,
                   center_clear_radius=.355, edge_decoration_margin=.105, corner_clearance=.255,
                   static_material=STATIC,
                   anchor_space='Local Y-up before readableHeight. Yaw in radians about +Y from +Z. Shared by both tiers.')
    publish(outputs, {TERRAIN: doc}, partial=bool(only))


if __name__ == '__main__':
    main()
