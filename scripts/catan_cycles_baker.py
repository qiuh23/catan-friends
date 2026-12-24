"""Blender 5.3 CPU baker. One unwrapped object per atlas, even across GLB nodes."""
import math
import tempfile
from pathlib import Path

import bpy
import numpy as np

from catan_v10_parts import linear

# Swatch membership is evaluated before interpolation, in scene-linear RGB.
# Silver seams and snow share a mountain, but only the seams should reflect.
METALS = ('37434a 424854 484747 58656c ecac47 edb74d f0b653 bd9147 ffdf84 '
          '9caabb 995624 864822 b56a29 75472b 7b4628 383e42 967040')
VEINS = 'ffebb9 e2f5ff c8e6fa e6cb87 a1b7ca eac475'
CANVAS = 'fff1cd f9e4bb cfdb90 fffbea fff1d4 fff4dc fff3d6 fffdf0 f5e3c7 e1c4a1'
MASONRY = ('fff1cc eacb9e 81766b b5a58f e3cfab 8a7969 bfa581 9d8872 d5be9b '
           'bc5835 a7422d db7642 bf532e ed945d ae593c be603c b94a2b 953e2b '
           'c8613e 988268 fff0cb b2a692 8d8273 d7bc92')


def finish_masks(colors, recipe):
    def matches(codes):
        # Compare packed RGB8, avoiding a vertices x swatches x RGB temporary.
        return np.isin(keys, [int(code, 16) for code in codes.split()])
    rgb = np.where(colors <= .0031308, colors*12.92, 1.055*colors**(1/2.4)-.055)
    keys = np.rint(rgb*255).astype(np.int32) @ [65536, 256, 1]
    metal = matches(VEINS if recipe == 'ore' else METALS)
    cloth = matches(CANVAS)
    if recipe == 'robber':
        cloth = colors[:, 1] > np.maximum(.06, np.maximum(colors[:, 0]*1.4, colors[:, 2]*1.2))
    return np.column_stack((metal, cloth, matches(MASONRY))).astype('f')


def source_material(recipe, size):
    mat = bpy.data.materials.new('Cycles ' + recipe)
    tree = mat.node_tree
    nodes = tree.nodes
    shader = nodes.get('Principled BSDF')
    link = tree.links.new

    def feed(node, slot, value):
        if isinstance(value, bpy.types.NodeSocket):
            link(value, node.inputs[slot])
        else:
            node.inputs[slot].default_value = value

    def node(kind, **props):
        n = nodes.new('ShaderNode'+kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def op(name, a, b):
        n = node('Math', operation=name)
        feed(n, 0, a)
        feed(n, 1, b)
        return n.outputs[0]

    def mul(a, b):
        return op('MULTIPLY', a, b)

    def add(a, b):
        return op('ADD', a, b)

    def mix(t, a, b):
        return add(a, mul(t, op('SUBTRACT', b, a)))

    def ramp(source, lo, hi):
        n = node('MapRange', clamp=True)
        feed(n, 'Value', source)
        feed(n, 'From Min', lo)
        feed(n, 'From Max', hi)
        return n.outputs['Result']

    coord = node('TexCoord').outputs['Object']

    def noise(freq, stretch=(1, 1, 1)):
        scale = node('VectorMath', operation='MULTIPLY')
        feed(scale, 0, coord)
        feed(scale, 1, stretch)
        n = node('TexNoise', noise_dimensions='3D')
        feed(n, 'Vector', scale.outputs[0])
        feed(n, 'Scale', freq/size)
        feed(n, 'Detail', 2.5)
        feed(n, 'Roughness', .62)
        return n.outputs['Fac']

    def wave(axis, freq, distortion):
        n = node('TexWave', wave_type='BANDS', bands_direction=axis)
        feed(n, 'Vector', coord)
        feed(n, 'Scale', freq/size)
        feed(n, 'Distortion', distortion)
        feed(n, 'Detail Scale', 1.8)
        return n.outputs['Fac']

    def stone(freq):
        n = node('TexVoronoi', feature='DISTANCE_TO_EDGE', voronoi_dimensions='3D')
        feed(n, 'Vector', coord)
        feed(n, 'Scale', freq/size)
        return ramp(n.outputs['Distance'], .013, .075)

    paint = node('VertexColor', layer_name='Paint').outputs['Color']
    masks = node('SeparateColor', mode='RGB')
    feed(masks, 'Color', node('VertexColor', layer_name='Finish').outputs['Color'])
    metal, cloth, mineral = masks.outputs[0], masks.outputs[1], masks.outputs[2]
    ao = node('AmbientOcclusion', samples=8)
    feed(ao, 'Distance', size*(.11 if recipe == 'robber' else .065))
    pointiness = node('NewGeometry').outputs['Pointiness']
    grain, fine = noise(14), noise(102)
    wear = mul(ramp(pointiness, .48, .60), ramp(grain, .28, .68))
    variation = ramp(add(mul(.6, fine), mul(.4, grain)), .26, .74)
    timber = noise(22, (3.8, 3.8, .48))
    matte = mix(variation, .55, .85)
    metallic = 0.
    depth, contrast = .016, .11
    bump_strength = .82
    sheen = coat = 0.
    if recipe == 'forest':
        bark = mix(.24, timber, wave('X', 34, 6))
        height = mix(.36, bark, fine)
        matte = mix(variation, .48, .92)
        depth, bump_strength = .018, .85
    elif recipe == 'clay':
        strata = mix(.33, wave('Z', 18, 3.2), grain)
        height = mul(mix(strata, .55, 1.), mix(stone(26), .35, 1.))
        matte = mix(variation, .50, .88)
        depth, bump_strength = .020, .88
        # Soot concentrates in the kiln's shaded recesses.
        contrast = .18
    elif recipe == 'sheep':
        turf = noise(65, (2., 1.5, .4))
        height = mix(cloth, mix(mineral, turf, stone(34)), noise(118))
        matte = mix(variation, .65, .94)
        depth, bump_strength = .015, .78
        sheen = mix(cloth, .09, .32)
    elif recipe == 'wheat':
        straw = mix(.52, wave('X', 29, 2.), noise(38, (2.5, .42, 1.)))
        height = mix(mineral, mix(.2, straw, timber), stone(32))
        matte = mix(variation, .42, .82)
        depth, bump_strength = .018, .86
    elif recipe == 'ore':
        height = mix(.32, stone(23), fine)
        metallic = mix(metal, .04, .85)
        matte = mix(metal, mix(variation, .72, .90), mix(variation, .18, .28))
        depth, bump_strength = .024, .92
    elif recipe == 'desert':
        ridge = op('POWER', wave('Y', 13, 5.), 2.6)
        height = mix(mineral, mix(.23, ridge, fine), grain)
        matte = mix(mineral, mix(variation, .62, .88), .29)
        depth, bump_strength = .022, .90
        coat = mul(mineral, .26)
    elif recipe == 'owner_roof':
        height = mix(.26, noise(36, (1., 3., .6)), wave('Z', 17, 1.))
        matte = mix(variation, .48, .68)
        depth, bump_strength = .018, .84
        contrast, coat = .055, .16
    elif recipe in ('architecture', 'pier', 'ship', 'port', 'blades', 'robber'):
        weave = mul(wave('X', 52, .65), wave('Z', 58, .8))
        textile = mix(.5, weave, fine)
        wood = mix(.35, timber, wave('Y', 20, 5))
        solid = mix(mineral, wood, mix(.25, stone(19), grain))
        height = mix(metal, mix(cloth, solid, textile), mix(.6, stone(42), fine))
        sheen = mul(cloth, .28)
        depth, bump_strength = .018, .84
        if recipe == 'robber':
            metallic = mul(metal, .78)
            matte = mix(metal, mix(variation, .69, .92), mix(variation, .28, .42))
            depth, bump_strength = .016, .82
        else:
            metallic = mul(metal, mix(variation, .82, .90))
            matte = mix(metal, mix(cloth, mix(mineral, mix(variation, .36, .58), matte),
                                    .83), mix(variation, .21, .41))
    else:
        raise ValueError(recipe)

    # Keep Albedo crease shading subtle so glTF occlusionTexture carries primary crevice depth without double-darkening.
    patina = mix(ao.outputs['AO'], .84 if recipe in ('robber', 'clay') else .89, 1.)
    value = mul(patina, add(mix(height, 1-contrast, 1+contrast*.65), mul(wear, .095)))
    shade = node('MixRGB', blend_type='MULTIPLY')
    feed(shade, 0, 1.)
    feed(shade, 1, paint)
    feed(shade, 2, value)
    bump = node('Bump')
    feed(bump, 'Strength', bump_strength)
    feed(bump, 'Distance', size*depth)
    feed(bump, 'Height', height)
    # Expose calibrated local AO socket for clean, noise-free ORM red-channel baking.
    baked_ao = mix(ao.outputs['AO'], .44 if recipe in ('robber', 'clay', 'ore') else .50, 1.)
    ao_out = node('Math', operation='ADD')
    ao_out.name = 'CatanBakedAO'
    feed(ao_out, 0, baked_ao)
    feed(ao_out, 1, 0.)
    for slot, value in [('Base Color', shade.outputs[0]), ('Roughness', matte),
                        ('Metallic', metallic), ('Normal', bump.outputs['Normal']),
                        ('Coat Weight', coat), ('Coat Roughness', .24),
                        ('Sheen Weight', sheen), ('Sheen Roughness', .68),
                        ('Sheen Tint', (.93, .88, .77, 1))]:
        feed(shader, slot, value)
    return mat


def prepare():
    """Call once per build. Keep the scene empty between atlases for isolated AO."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    bake = scene.render.bake
    bake.target, bake.use_clear, bake.margin = 'IMAGE_TEXTURES', True, 16
    bake.margin_type = 'EXTEND'
    bake.normal_space = 'TANGENT'
    bake.normal_r, bake.normal_g, bake.normal_b = 'POS_X', 'POS_Y', 'POS_Z'
    scene.render.dither_intensity = 0
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGB'
    return scene


def unwrap(obj, parts, recipe):
    """Weld only the temporary projection topology. Retain a source ID on every loop."""
    mesh = obj.data
    points, faces, normals, colors, spans = [], [], [], [], []
    offset = loops = 0
    for p, n, c, indices in parts:
        tri = indices.ravel().astype(np.int32)
        # Split disconnected copies of duplicate faces (BMesh rejects duplicate polygons).
        pos, remap = np.unique(p.astype('f'), axis=0, return_inverse=True)
        f = remap.ravel()[tri].reshape(-1, 3)
        first = np.unique(np.sort(f, axis=1), axis=0, return_index=True)[1]
        duplicates = np.ones(len(f), dtype=bool)
        duplicates[first] = False
        if duplicates.any():
            extra = pos[f[duplicates]].reshape(-1, 3)
            f[duplicates] = np.arange(len(extra)).reshape(-1, 3)+len(pos)
            pos = np.vstack((pos, extra))
        points.append(pos)
        faces.append(f+offset)
        normals.append(n[tri])
        colors.append(c[tri])
        spans.append(slice(loops, loops+len(tri)))
        offset += len(pos)
        loops += len(tri)
    pos = np.vstack(points)
    mesh.from_pydata((pos[:, [0, 2, 1]]*[1, -1, 1]).tolist(), [], np.vstack(faces).tolist())
    mesh.update()
    ids = mesh.attributes.new('source_loop', 'INT', 'CORNER')
    ids.data.foreach_set('value', np.arange(loops, dtype=np.int32))
    mesh.uv_layers.new(name='UVMap')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    try:
        bpy.ops.mesh.select_all(action='SELECT')
        result = bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.018)
        if 'FINISHED' not in result:
            raise RuntimeError(f'{recipe}: smart projection failed')
    finally:
        bpy.ops.object.mode_set(mode='OBJECT')
    source = np.empty(loops, np.int32)
    mesh.attributes['source_loop'].data.foreach_get('value', source)
    assert np.array_equal(np.sort(source), np.arange(loops))
    paint = np.vstack(colors).astype('f')[source]
    finish = finish_masks(paint, recipe)
    if recipe == 'robber':
        # Invert the runtime cloth mask multiplier once, before baking.
        paint[finish[:, 1] > .5] /= np.array([175/255, 1., 208/255])
    for key, rgb in [('Paint', paint), ('Finish', finish)]:
        attr = mesh.color_attributes.new(name=key, type='FLOAT_COLOR', domain='CORNER')
        attr.data.foreach_set('color', np.c_[rgb, np.ones(loops)].astype('f').ravel())
    normal = np.vstack(normals).astype('f')[source]
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))
    mesh.normals_split_custom_set((normal[:, [0, 2, 1]]*[1, -1, 1]).tolist())
    mesh.update()
    uv = np.empty((loops, 2), 'f')
    layer = mesh.uv_layers.active.uv
    layer.foreach_get('vector', uv.ravel())
    assert np.isfinite(uv).all() and uv.min() >= -1e-5 and uv.max() <= 1.00001
    # Snap before baking, never after. A 1/65536 UV grid saves float-stream
    # entropy while moving a corner by at most 1/256 texel at 512px.
    # Retain the exact projection if a sliver would collapse or flip.
    def areas(coords):
        a, b, c = coords.reshape(-1, 3, 2).astype(float).transpose(1, 0, 2)
        u, v = b-a, c-a
        return u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0]

    snapped = np.rint(uv*65536.)/65536.
    original = areas(uv)
    if np.all(areas(snapped)*original >= .95*original**2):
        layer.foreach_set('vector', snapped.ravel())
        mesh.update()
        layer.foreach_get('vector', uv.ravel())
    # Blender's lower-left origin becomes glTF's upper-left. Export the very
    # same UVs as the bake, including the seam splits introduced in edit mode.
    uv[:, 1] = 1-uv[:, 1]
    ordered = np.empty_like(uv)
    ordered[source] = uv
    result = []
    for (p, n, c, indices), span in zip(parts, spans, strict=True):
        tri = indices.ravel()
        values = np.c_[p[tri], n[tri], ordered[span]].astype('f')
        if recipe == 'robber':
            mask = finish_masks(c[tri], recipe)[:, 1].astype(bool)
            values = np.c_[values, mask.astype('f')]
        _, first, inverse = np.unique(values, axis=0, return_index=True, return_inverse=True)
        order = first.argsort()
        stream = values[first[order]]
        index = order.argsort()[inverse.ravel()].reshape(-1, 1)
        attrs = [stream[:, :3], stream[:, 3:6], stream[:, 6:8]]
        if recipe == 'robber':
            rgba = np.full((len(stream), 4), 255, dtype='u1')
            rgba[stream[:, 8] > .5] = [175, 255, 208, 255]
            attrs.append(rgba)
        assert np.array_equal(stream[index.ravel(), :3], p[tri].astype('f'))
        result.append([*attrs, index])
    return result


def webp(image, scene, quality, srgb=False):
    view = scene.view_settings
    view.view_transform = 'Standard' if srgb else 'Raw'
    view.look, view.exposure, view.gamma = 'None', 0., 1.
    scene.render.image_settings.quality = quality
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory)/'map.webp'
        image.save_render(filepath=str(path), scene=scene)
        return path.read_bytes()


def bake(parts, recipe, resolution=512, *, lod=False):
    """parts = [(Y-up position, normal, linear RGB, indices), ...]."""
    scene = bpy.context.scene
    mesh = bpy.data.meshes.new(recipe)
    obj = bpy.data.objects.new(recipe, mesh)
    scene.collection.objects.link(obj)
    images = []
    mat = None
    albedo_res = resolution
    normal_res = 384 if resolution >= 512 and not lod else (192 if lod else resolution)
    orm_res = max(128, resolution // 2)

    def image(name, res, srgb=False):
        # Float data avoids quantization between the three scalar passes.
        img = bpy.data.images.new(name, width=res, height=res,
                                  alpha=False, float_buffer=not srgb)
        images.append(img)
        img.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
        return img

    def run(target, mode, socket=None, samples=4):
        scene.cycles.samples = samples
        tree = mat.node_tree
        shader = tree.nodes.get('Principled BSDF')
        surface = tree.nodes.get('Material Output').inputs['Surface']
        emission = None
        if socket:
            emission = tree.nodes.new('ShaderNodeEmission')
            emission.inputs['Strength'].default_value = 1.
            if socket == '__AO__':
                tree.links.new(tree.nodes['CatanBakedAO'].outputs[0], emission.inputs['Color'])
            else:
                source = shader.inputs[socket]
                if source.is_linked:
                    tree.links.new(source.links[0].from_socket, emission.inputs['Color'])
                else:
                    value = source.default_value
                    emission.inputs['Color'].default_value = (value, value, value, 1.) if socket == 'Metallic' else value
            tree.links.new(emission.outputs[0], surface)
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image = target
        for n in tree.nodes:
            n.select = False
        tex.select = True
        tree.nodes.active = tex
        try:
            if 'FINISHED' not in bpy.ops.object.bake(type=mode):
                raise RuntimeError(f'{recipe}: failed baking {socket or mode}')
        finally:
            tree.nodes.remove(tex)
            if emission:
                tree.nodes.remove(emission)
                tree.links.new(shader.outputs['BSDF'], surface)

    try:
        streams = unwrap(obj, parts, recipe)
        bpy.context.view_layer.update()
        mat = source_material(recipe, max(obj.dimensions))
        mesh.materials.append(mat)
        albedo = image('Albedo', albedo_res, True)
        normal = image('Normal', normal_res, False)
        ao_samples = 4 if lod else 6  # x 8 AmbientOcclusion node samples = 32-48 stratified AO rays/px
        run(albedo, 'EMIT', 'Base Color', ao_samples)
        run(normal, 'NORMAL', None, 2 if lod else 4)
        # Fill any unbaked gutter pixels in Albedo/ORM/Normal with neutral island means so WebP doesn't waste bits on harsh black borders.
        apx = np.empty((albedo_res**2, 4), dtype='f')
        albedo.pixels.foreach_get(apx.ravel())
        unbaked_a = apx[:, :3].sum(1) < 1e-4
        if unbaked_a.any() and (~unbaked_a).any():
            apx[unbaked_a, :3] = apx[~unbaked_a, :3].mean(0)
            albedo.pixels.foreach_set(apx.ravel())
            albedo.update()
        orm = np.ones((orm_res**2, 4), dtype='f')
        pixels = np.empty_like(orm)
        for channel, (mode, sock, smp) in enumerate((('EMIT', '__AO__', ao_samples), ('ROUGHNESS', None, 2 if lod else 4), ('EMIT', 'Metallic', 2 if lod else 4))):
            scalar = image(f'ORM_{channel}', orm_res, False)
            run(scalar, mode, sock, smp)
            scalar.pixels.foreach_get(pixels.ravel())
            orm[:, channel] = pixels[:, 0]
        unbaked_o = (orm[:, 0] < 1e-4) & (orm[:, 1] < 1e-4)
        if unbaked_o.any() and (~unbaked_o).any():
            orm[unbaked_o, :3] = orm[~unbaked_o, :3].mean(0)
        packed = image('ORM', orm_res, False)
        packed.pixels.foreach_set(orm.ravel())
        packed.update()
        maps = [webp(albedo, scene, 70 if lod else 76, True),
                webp(packed, scene, 70 if lod else 76),
                webp(normal, scene, 74 if lod else 80)]
        print(recipe, f'{albedo_res}/{orm_res}/{normal_res}', 'WebP bytes', *map(len, maps), flush=True)
        return streams, maps
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
        if mat:
            bpy.data.materials.remove(mat)
        for img in images:
            bpy.data.images.remove(img)
