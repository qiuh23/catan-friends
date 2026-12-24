"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-ports-robber-v11.py [-- --only hooded]"""
import runpy
import sys
from math import hypot, pi, sin
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from catan_cycles_baker import prepare
from catan_v10_parts import Part, circle
from catan_v11_parts import PORTS, ROBBER, arguments, export, manifest, publish

profiles = runpy.run_path(str(HERE/'build-ports-robber-v10.py'))
NAMES = ['port_'+kind for kind in ('any', 'wood', 'brick', 'sheep', 'wheat', 'ore')]
NAMES += ['merchant_ship', 'windmill_blades', 'hooded']


def landmark(name):
    p, g = Part(), Part()
    if name == 'windmill_blades':
        profiles['blades'](p)
        radius = max(hypot(x, y) for f in p.faces for x, y, z in f)/1000
        return dict(static=p), dict(rotation_axis=[0, 0, 1], radius=radius,
                                    placement='Translate to the readableHeight-adjusted windmill anchor. Apply yaw about +Y, spin about local +Z.')
    kind = 'ship' if name == 'merchant_ship' else name[5:]
    profiles['hull'](p, kind)
    if kind in ('ship', 'any'):
        profiles['vessel'](p, g, kind == 'any')
    elif kind in ('wood', 'ore'):
        profiles['crane'](p, kind == 'ore')
    elif kind == 'brick':
        profiles['kiln'](p)
    else:
        profiles['trading_shed'](p, kind == 'sheep')
    parts = dict(static=p)
    if g.faces:
        parts['windows'] = g
    extra = dict(forward=[1, 0, 0])
    if kind == 'ship':
        xs = [pt[0] for f in p.faces for pt in f]
        mid = (min(xs)+max(xs))/2
        for part in parts.values():
            part.faces = [[(x-mid, y, z) for x, y, z in f] for f in part.faces]
    else:
        extra.update(placement_y=.02)
    return parts, extra


def robber():
    p = profiles['robber']()
    # Offset the ridges of the long skirt folds, keeping the hem and boots
    # on the approved footprint. The hood crest fixes the overall height.
    for i, (face, color) in enumerate(zip(p.faces, p.paint)):
        if color in ('34683d', '255c34', '70904c', '839952'):
            p.faces[i] = [(x+2.4*sin((y-62)*pi/212), y, z+1.6*sin(x*.09))
                          if 62 < y < 274 else (x, y, z) for x, y, z in face]
        if color in ('75472b', '864822', '995624', '7b4628'):
            p.paint[i] = '383e42'
        elif color == 'ecac47':
            p.paint[i] = '967040'
    for y in (282, 320):
        p.lathe(-144, 49, [(y-2, 19), (y, 22), (y+2, 20)], '383e42', 8, bottom=False, top=False)
    for u, v in circle(6):
        x, y = 10*u, 314+10*v
        p.rod((x, y, 85), (x, y, 88), 1.5, '383e42', 5, bottom=False)
    return dict(static=p)


def main():
    only = arguments().only
    if only == 'robber_hooded':
        only = 'hooded'
    if only and only not in NAMES:
        raise SystemExit(f'Unknown model: {only}')
    prepare()
    records, outputs, manifests = [], {}, {}
    for name in NAMES:
        if only and only != name:
            continue
        if name == 'hooded':
            record, data = export(ROBBER, name, robber(), single=True)
            lo, hi = record['bounds_min_xyz'], record['bounds_max_xyz']
            assert abs(hi[1]*1.28-.664) < .0006
            assert -.17 < lo[0] < hi[0] < .095 and -.055 < lo[2] < hi[2] < .10
            manifests[ROBBER] = manifest(__file__, record)
            outputs[ROBBER+'/'+record['file']] = data
        else:
            parts, extra = landmark(name)
            record, data = export(PORTS, name, parts, **extra)
            lo, hi = record['bounds_min_xyz'], record['bounds_max_xyz']
            if name.startswith('port_'):
                assert -.29 < lo[0] < hi[0] < .29 and -.43 < lo[2] < hi[2] < .43 and hi[1] < .402
            records.append(record)
            outputs[PORTS+'/'+record['file']] = data
    if records:
        manifests[PORTS] = manifest(__file__, records)
    publish(outputs, manifests, partial=bool(only))


if __name__ == '__main__':
    main()
