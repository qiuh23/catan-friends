"""blender -b --python-exit-code 1 -P scripts/build-terrain-lod.py"""
import sys
import json
import numpy as np
from collections import defaultdict
from pathlib import Path

from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from catan_asset_glb import (TERRAIN, F, P, S, U, compressed, metadata,
                             native, original, palette_order, write_asset, write_json)

simplify = native('simplifyWithAttributes', S, P, P, S, P, S, S, P, S, P, S, P, S, F, U, P)
angles = np.arange(6) * np.pi / 3
edges = np.array([np.cos(angles), np.sin(angles)])
corners = np.column_stack((np.cos(angles+np.pi/6), np.sin(angles+np.pi/6)))
targets = dict(clay=3000, desert=2700, wheat=2900, forest=2700, sheep=2700, ore=1700)


def compact(attrs, faces):
    used, inverse = np.unique(faces, return_inverse=True)
    return [a[used] for a in attrs] + [inverse.reshape(-1, 1)]


def collapse(p, c, faces, locks, target, error):
    faces = np.ascontiguousarray(faces, dtype='I')
    locks = np.ascontiguousarray(locks, dtype='B')
    weights = np.full(3, .12, dtype='f')
    out = np.empty_like(faces).ravel()
    size = simplify(out.ctypes.data, faces.ctypes.data, faces.size, p.ctypes.data, len(p), 12,
                    c.ctypes.data, 12, weights.ctypes.data, 3, locks.ctypes.data,
                    target * 3, error, 0, None)
    return out[:size].reshape(-1, 3)


def palette_classes(colors):
    # Each swatch has a small family of subtly varied shades. Only join shades
    # connected within this threshold. Distinct swatches become topology seams.
    shades, code = np.unique(colors, axis=0, return_inverse=True)
    labels = np.arange(len(shades))
    for i, shade in enumerate(shades):
        near = np.max(np.abs(shades[:i] - shade), axis=1) < .022
        for other in np.unique(labels[:i][near]):
            labels[labels == other] = labels[i]
    return labels[code]


def support_faces(pos, colors, source, locks, target):
    # Offset polar samples from grid edges. Only lock source faces where
    # the simplified relief changes a gently sloped landing surface.
    probes = [(radius*np.cos(a), radius*np.sin(a))
              for radius in np.linspace(.40, .54, 8)
              for a in (np.arange(72)+.19)*np.pi/36]
    vertices = pos.tolist()

    def surface(faces):
        return BVHTree.FromPolygons(vertices, faces.tolist(), all_triangles=True)
    down = (0, -1, 0)
    high = surface(source)
    samples = []
    for x, z in probes:
        origin = (x, 2, z)
        hit, normal, face, _ = high.ray_cast(origin, down)
        if hit is not None and abs(normal.y) > .975:
            samples.append((origin, hit.y, face))
    while True:
        reduced = collapse(pos, colors, source, locks, target, .010)
        lod = surface(reduced)
        additions = []
        for origin, height, face in samples:
            hit, _, _, _ = lod.ray_cast(origin, down)
            if hit is None or abs(hit.y-height) > .012:
                additions.extend(source[face])
        add = np.asarray(additions, dtype=int)
        if not len(add) or locks[add].all():
            return reduced
        locks[add] = True


def ground(arr, resource):
    source_p, _, _, indices = arr
    all_faces = indices.reshape(-1, 3)
    skirt_mask = source_p[all_faces, 1].min(axis=1) < .2665
    skirt = compact(arr[:3], all_faces[skirt_mask])
    p, n, c, indices = compact(arr[:3], all_faces[~skirt_mask])
    # Position + swatch welding removes flat-shading splits from the topology
    # while leaving the two sides of a high-contrast field or path independent.
    keys = np.column_stack((p, palette_classes(c)))
    _, first, inverse = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    pos = p[first]
    colors = np.zeros_like(pos)
    normals = np.zeros_like(pos)
    np.add.at(colors, inverse, c)
    np.add.at(normals, inverse, n)
    colors /= np.bincount(inverse)[:, None]
    normals /= np.maximum(1e-12, np.linalg.norm(normals, axis=1))[:, None]
    xz = pos[:, [0, 2]]
    locks = (pos[:, 1] < .2665) | ((xz @ edges).max(1) > .80) | (np.linalg.norm(xz, axis=1) <= .36)
    # Endpoint-only QEM removes zero-error coplanar edges first. Error bound
    # limits the subsequent relief collapses. No retained vertex is relocated.
    faces = support_faces(pos, colors, inverse[indices].reshape(-1, 3), locks, targets[resource])
    missing = set(map(tuple, pos[locks])) - set(map(tuple, pos[np.unique(faces)]))
    assert not missing, f'Lost {len(missing)} protected positions'
    top = compact([pos, normals, colors], faces)
    # The backing, bevel, and skirt are copied with their authored split normals.
    return ([np.vstack((a, b)) for a, b in zip(top[:3], skirt[:3])]
            + [np.vstack((top[3], skirt[3]+len(top[0])))])


def components(p, faces):
    _, inverse = np.unique(p, axis=0, return_inverse=True)
    parent = list(range(int(inverse.max())+1))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    welded = inverse[faces]
    for a, b, c in welded:
        parent[root(a)] = root(b)
        parent[root(b)] = root(c)
    groups = defaultdict(list)
    for i, a in enumerate(welded[:, 0]):
        groups[root(a)].append(i)
    return [faces[ids] for ids in groups.values()]


def distances(tri, point):
    a = tri - point
    b = np.roll(a, -1, axis=1)
    d = b-a
    cross = a[:, :, 0]*b[:, :, 1] - a[:, :, 1]*b[:, :, 0]
    inside = (cross.min(1) > 0) | (cross.max(1) < 0)
    t = np.clip(-np.sum(a*d, axis=2) / np.maximum(1e-30, np.sum(d*d, axis=2)), 0, 1)
    return 0. if inside.any() else float(np.min(np.linalg.norm(a+t[:, :, None]*d, axis=2)))


def clearance(p, faces):
    tri = p[faces][:, :, [0, 2]].astype(float)
    return (distances(tri, np.zeros(2)), float(np.sqrt(3)/2-(tri @ edges).max()),
            min(distances(tri, pt) for pt in corners))


def wheat(arr):
    p, n, c, indices = arr
    pos = p.copy()
    stalks, grains, details, ridges = [], [], [], []
    for faces in components(p, indices.reshape(-1, 3)):
        points = p[faces.ravel()]
        span = np.ptp(points, axis=0)
        center = (points.max(0)+points.min(0))/2
        if len(faces) == 12 and max(span[0], span[2]) < .012:
            stalks.append((center, [faces]))
        elif len(faces) == 12:
            ridges.append(faces)
        elif len(faces) == 8:
            grains.append((center, faces))
        else:
            # Row ridges, large haystacks, bindings and field accents.
            details.append(faces)
    details.extend(ridges[::2])
    centers = np.array([center for center, _ in stalks])
    for center, faces in grains:
        i = np.argmin(np.linalg.norm((centers-center)[:, [0, 2]], axis=1))
        stalks[i][1].append(faces)
    for headed in (True, False):
        ids = [i for i, (_, parts) in enumerate(stalks) if (len(parts) > 1) == headed]
        # Farthest-point thinning separately covers standing grain and stubble.
        pts = centers[ids][:, [0, 2]]
        nearest = np.full(len(ids), np.inf)
        choice = np.argmin(pts[:, 0])
        for _ in range(round(len(ids)*.20)):
            i = ids[choice]
            faces = np.vstack(stalks[i][1])
            used = np.unique(faces)
            base = centers[i].copy()
            base[1] = p[used, 1].min()
            floor = min(.25, clearance(p, faces)[2])
            pos[used] = base + (p[used]-base)*1.12
            center, edge, corner = clearance(pos, faces)
            if center < .35 or edge < .10 or corner < floor-1e-7:
                pos[used] = p[used]
            details.append(faces)
            nearest = np.minimum(nearest, np.linalg.norm(pts-pts[choice], axis=1))
            choice = np.argmax(nearest)
    return compact([pos, n, c], np.vstack(details))


def decoration(arr, resource):
    if resource == 'wheat':
        return wheat(arr)
    if resource not in ('forest', 'sheep'):
        return arr
    p, n, c, idx = arr
    # Isolate each solid. Small legs, branches, ears, rails etc. stay intact.
    faces = []
    for part in components(p, idx.reshape(-1, 3)):
        xyz = p[part].astype(float)
        area = np.cross(xyz[:, 1]-xyz[:, 0], xyz[:, 2]-xyz[:, 0])
        part = part[np.any(area != 0, axis=1)]
        if not len(part):
            continue
        # Wool and faces already have very few visible facets. Removing only
        # collapsed pole triangles preserves every visible sheep and fence.
        if resource == 'sheep' or len(part) <= 16:
            faces.append(part)
            continue
        used = np.unique(part)
        pos, first, inverse = np.unique(p[used], axis=0, return_index=True, return_inverse=True)
        tri = inverse[np.searchsorted(used, part)]
        # Keep six extrema of each connected solid, including every woolly
        # body, crown and rail. Some originals contain coincident backfaces.
        locks = np.zeros(len(pos))
        locks[pos.argmin(0)] = locks[pos.argmax(0)] = 1
        target = max(12, round(len(part)*.82))
        reduced = collapse(pos, c[used[first]], tri, locks, target, .15)
        if len(reduced) < len(part)*.65:
            faces.append(part)
            continue
        # Restore normals/colors from the nearest source face at each new corner.
        old_centers = p[part].mean(axis=1)
        for tri in reduced:
            pt = pos[tri].mean(axis=0)
            face = []
            for vertex in pos[tri]:
                fi, ci = np.where(np.all(p[part] == vertex, axis=2))
                best = np.argmin(np.linalg.norm(old_centers[fi]-pt, axis=1))
                face.append(part[fi[best], ci[best]])
            faces.append([face])
    return compact([p, n, c], np.vstack(faces))


def ordered(doc, arr):
    result = []
    for k in (0, 4):
        p, n, c, idx = arr[k:k+4]
        tri = idx.reshape(-1, 3)
        mid = p[tri].mean(1)
        normal = n[tri].mean(1)
        keys = [mid[:, 0], mid[:, 2], np.hypot(mid[:, 0], mid[:, 2]), n[tri[:, 0], 0]]
        keys.extend([-key for key in keys])
        for precision in (0, 1, 2, 3, 4, 5):
            keys.append(np.argsort(np.lexsort((np.arange(len(tri)), *normal.round(precision).T))))
            keys.append(np.argsort(np.lexsort((np.arange(len(tri)), *normal.round(precision).T[::-1]))))
        keys.append(np.argsort(np.lexsort((mid[:, 0], mid[:, 2], normal[:, 1].round(5)))))
        # Try lossless traversal orders; retain the most compact encoding.
        options = (palette_order([p, n, c], tri, key) for key in keys)
        result.extend(min(options, key=lambda opt: len(
            compressed(dict(accessors=doc['accessors'][k:k+4]), opt))))
    return result


def entry(data, arr, original_corner):
    p = np.vstack((arr[0], arr[4]))
    center, edge, corner = clearance(arr[4], arr[7].reshape(-1, 3))
    assert center >= .35 and edge >= .10 and corner >= min(.25, original_corner)-1e-7
    return dict(**metadata(data), triangles=(arr[3].size+arr[7].size)//3, primitives=2,
                bounds_min_xyz=p.min(0).tolist(), bounds_max_xyz=p.max(0).tolist(),
                validation=dict(method='Projected triangle interiors and segments; six hex half-spaces and corners.',
                                ground_triangles=arr[3].size//3, decorative_triangles_tested=arr[7].size//3,
                                minimum_center_clearance=center,
                                minimum_edge_margin=edge, minimum_corner_clearance=corner,
                                required_center_radius=.35, required_edge_margin=.10,
                                required_corner_clearance=min(.25, original_corner), **{'pass': True, 'violations': []}))


def main():
    path = TERRAIN/'manifest.json'
    manifest = json.loads(path.read_text())
    manifest.update(center_clear_radius=.35, edge_decoration_margin=.10,
                    optimization_status='Lossless full-detail Meshopt and protected overview LOD.',
                    source_generator='source/build_relief_preview.py + source/export_production.py + scripts/build-terrain-lod.py')
    outputs = {}
    for asset in manifest['assets']:
        path_high = TERRAIN/asset['file']
        doc, src = original(path_high)
        resource = asset['resource']
        corner = clearance(src[4], src[7].reshape(-1, 3))[2]
        high = ordered(doc, src)
        lod = ground(src[:4], resource) + decoration(src[4:], resource)
        lod = ordered(doc, lod)
        lod_name = f'lod/{path_high.name}'
        for path_out, arr in [(path_high, high), (TERRAIN/lod_name, lod)]:
            data = compressed(doc, arr)
            record = entry(data, arr, corner)
            outputs[path_out] = data
            if path_out == path_high:
                asset.update(record)
            else:
                asset['lod'] = dict(file=lod_name, **record)
                print(asset['id'], arr[3].size//3, arr[7].size//3, len(data), flush=True)
    for tier, limit in [('models', 5_000_000), ('lod', 2_500_000)]:
        size = sum(len(data) for name, data in outputs.items() if name.parent.name == tier)
        print(tier, size, 'bytes')
        assert size <= limit, f'{tier}: {size} > {limit}'
    (TERRAIN/'lod').mkdir(exist_ok=True)
    for path_out, data in outputs.items():
        write_asset(path_out, data)
    write_json(path, manifest)


if __name__ == '__main__':
    main()
