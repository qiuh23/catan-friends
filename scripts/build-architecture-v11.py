"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-architecture-v11.py [-- --only city_citadel]"""
import runpy
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from catan_cycles_baker import prepare
from catan_v11_parts import ARCH, arguments, export, manifest, publish

# Keep the fitted V10 joinery, chimney sockets and scalloped roof courses.
profiles = runpy.run_path(str(HERE/'build-architecture-v10.py'))
FOOTPRINTS = dict(village_timber=(.33, .30), village_dormer=(.34, .31),
                  city_citadel=(.46, .44), city_clockhall=(.46, .44), pier_detailed=(.42, .17))


def main():
    only = arguments().only
    if only and only not in FOOTPRINTS:
        raise SystemExit(f'Unknown architecture ID: {only}')
    prepare()
    records, outputs, heights = [], {}, {}
    for name, (x, z) in FOOTPRINTS.items():
        if only and only != name:
            continue
        if name == 'pier_detailed':
            parts = profiles['pier']()
            extra = dict(placement_y=-.006)
        else:
            village = name.startswith('village')
            parts, smoke = profiles['village'](name.endswith('dormer')) if village else (
                profiles['city'](name.endswith('clockhall')))
            extra = dict(anchors=dict(chimneys=[smoke]))
        record, data = export(ARCH, name, parts, **extra)
        lo, hi = record['bounds_min_xyz'], record['bounds_max_xyz']
        for k, size in [(0, x), (2, z)]:
            assert abs(lo[k]+size/2) < 1e-6 and abs(hi[k]-size/2) < 1e-6
        heights[name] = hi[1]
        records.append(record)
        outputs[ARCH+'/'+record['file']] = data
    if not only:
        assert min(h for k, h in heights.items() if k.startswith('city')) >= 1.9*max(
            h for k, h in heights.items() if k.startswith('village'))
        assert abs(heights['pier_detailed']-.237) < 1e-6
    publish(outputs, {ARCH: manifest(__file__, records)}, partial=bool(only))


if __name__ == '__main__':
    main()
