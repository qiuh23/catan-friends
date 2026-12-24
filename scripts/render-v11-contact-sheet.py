"""Cycles proofs from shipped V11 GLBs. Optional -- --only forest_01 or -- --only island."""
import json
import runpy
import subprocess
import sys
import tempfile
from math import sin, cos, radians, pi, sqrt
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
proof = runpy.run_path(str(HERE/'render-v11-arch-ports-robber.py'))
root, base = proof['root'], proof['base']
model, asset_path = proof['model'], proof['asset_path']
variants = base/'catan/variants'
PAD, RADIUS = .2675, .985
LIFT = dict(forest=1.24, wheat=1.65, sheep=1.55, ore=1.30, clay=1.48, desert=1.25)


def terrain(item):
    objects = model(variants/item['file'])
    for obj in objects:
        verts = obj.data.vertices
        points = np.empty((len(verts), 3), dtype='f')
        verts.foreach_get('co', points.ravel())
        points[:, 2] += np.maximum(points[:, 2]-PAD, 0)*(LIFT[item['resource']]-1)
        verts.foreach_set('co', points.ravel())
        obj.data.update()
    return objects


def axis(angle, elevation):
    return Vector((sin(angle)*cos(elevation), -cos(angle)*cos(elevation), sin(elevation)))


def render(path, station, elevation, width, target, w, h):
    angle, slope = station*pi/12, radians(elevation)
    target = Vector(target)
    camera.location = target+axis(angle, slope)*6
    camera.rotation_euler = (target-camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.ortho_scale = width*max(w, h)/w
    sun.rotation_euler = (-axis(angle-.92, .90)).to_track_quat('-Z', 'Y').to_euler()
    rim.rotation_euler = (-axis(angle+2.3, .62)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


# Hero station, radius, focus height, camera station, elevation and shot width.
views = dict(wheat=(17,.55,.67,18.7,24,.54),forest=(2.2,.55,.432,4.4,23,.46),
             clay=(3.44,.545,.452,4.4,25,.57),sheep=(1.2,.51,.415,1.52,23,.46),
             ore=(8.94,.55,.442,10.4,22,.51),desert=(.24,.53,.48,1.7,29,.59))
overview = dict(wheat=[18.8,10,11],forest=[4,15,8],clay=[5,18,11],
                sheep=[3,1,6],ore=[10.3,17.5,14],desert=[3,22])
# Node/sharp handles only pagination, labels and downsampling.
compose = """
const sharp=require('sharp'),path=require('node:path');
const [tmp,out,keys]=process.argv.slice(1), order=JSON.parse(keys);
const svg=(w,h,body)=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Helvetica,Arial,sans-serif">${body}</svg>`);
const text=(x,y,label,size,color='#f5eee0')=>`<text x="${x}" y="${y}" font-size="${size}" letter-spacing="2" fill="${color}">${label}</text>`;
async function sheet(detail){
  const items=[],gap=12, w=380,x0=30;
  let type=text(32,53,'CATAN FRIENDS    /    TERRAIN     +     V11',26);
  type+=text(1800,53,detail?'01     /     LANDMARK STUDIES':'02     /     ALL VARIANTS',22,'#e7c38e');
  async function panel(name,x,y,width,height){
    const input=await sharp(path.join(tmp,name+'.png')).resize(width,height).png().toBuffer();
    items.push({input,left:x,top:y});
  }
  for(const [i,key] of order.entries()){
    const x=x0+(w+gap)*i;
    if(detail){
      type+=text(x,112,key.toUpperCase()+'   01',21,'#e7c38e');
      await panel(key+1,x,136,w,482);
      await panel(key+'-detail',x,632,w,900);
    }else{
      for(let j=1;j<=(key==='desert'?2:3);j++){
        let y=84+(j-1)*486;
        type+=text(x,y+28,key.toUpperCase()+'   0'+j,20,'#e7c38e');
        await panel(key+j,x,y+48,w,419);
      }
    }
  }
  type+=text(32,1576,'HIGH     /     BAKED PBR     /     READABILITY HEIGHTS',16,'#bbcbcd');
  items.push({input:svg(2400,1600,type),left:0,top:0});
  await sharp({create:{width:2400,height:1600,channels:3,background:'#16252b'}}).composite(items)
    .png().toFile(path.join(out,'v11_terrain_'+(detail?'contact':'variants')+'_sheet.png'));
}
sheet(true).then(()=>sheet(false)).catch(e=>{console.error(e);process.exit(1)});
"""


def sheets(args, items):
    global scene, camera, sun, rim
    scene, camera, sun, rim, _ = proof['studio'](args.samples or 16)
    with tempfile.TemporaryDirectory() as directory:
        tmp = Path(directory)
        for item in items:
            res, v = item['resource'], item['variant']
            objects = terrain(item)
            if args.only:
                render(args.out/(item['id']+'.png'), overview[res][v-1], 39, 2.12, (0, 0, .276), 1000, 1100)
                return
            render(tmp/f'{res}{v}.png', overview[res][v-1], 39, 2.12, (0, 0, .276), 520, 660)
            if v == 1:
                slot, radius, height, angle, elevation, width = views[res]
                x, z = radius*sin(slot*pi/12), radius*cos(slot*pi/12)
                render(tmp/f'{res}-detail.png', angle, elevation, width, (x, -z, height), 480, 1137)
            for obj in objects:
                bpy.data.objects.remove(obj, do_unlink=True)
        subprocess.run(['node', '-e', compose, directory, str(args.out), json.dumps(list(views))],
                       cwd=root, check=True)


def water(plane):
    plane.location.z = .012
    tree = plane.active_material.node_tree
    nodes, link = tree.nodes, tree.links.new
    bsdf = nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = .185
    bsdf.inputs['IOR'].default_value = 1.333
    bsdf.inputs['Coat Weight'].default_value = .28
    bsdf.inputs['Coat Roughness'].default_value = .12
    position = nodes.new('ShaderNodeNewGeometry').outputs['Position']
    length = nodes.new('ShaderNodeVectorMath')
    length.operation = 'LENGTH'
    link(position, length.inputs[0])
    depth = nodes.new('ShaderNodeMapRange')
    depth.inputs['From Min'].default_value = 3.7
    depth.inputs['From Max'].default_value = 8.4
    link(length.outputs['Value'], depth.inputs['Value'])
    gradient = nodes.new('ShaderNodeValToRGB')
    gradient.color_ramp.elements[0].color = (.012, .315, .306, 1)
    gradient.color_ramp.elements[1].color = (.007, .041, .136, 1)
    gradient.color_ramp.elements.new(.35).color = (.009, .148, .24, 1)
    link(depth.outputs[0], gradient.inputs[0])
    link(gradient.outputs[0], bsdf.inputs['Base Color'])
    swell = nodes.new('ShaderNodeTexNoise')
    swell.inputs['Scale'].default_value = 4.5
    swell.inputs['Detail'].default_value = 5.
    link(position, swell.inputs['Vector'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .24
    bump.inputs['Distance'].default_value = .038
    link(swell.outputs['Fac'], bump.inputs['Height'])
    link(bump.outputs['Normal'], bsdf.inputs['Normal'])


def place(objects, location, yaw=0., scale=1.):
    for obj in objects:
        obj.location = location
        obj.rotation_euler.z = yaw
        obj.scale = (scale,)*3


def island(args, items):
    scene, camera, sun, rim, plane = proof['studio'](args.samples or 48)
    water(plane)
    scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = .42
    sun.data.energy, sun.data.angle = 5.4, radians(5)
    sun.data.use_temperature = True
    sun.data.temperature = 4800
    sun.data.color = (1., 1., 1.)
    sun.rotation_euler = (-axis(-1.12, radians(23))).to_track_quat('-Z', 'Y').to_euler()
    rim.data.color, rim.data.energy = (.48, .78, 1.), 1.65
    rim.rotation_euler = (-axis(2.61, .64)).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.light_add(type='AREA', location=(-2, -3, 6))
    fill = bpy.context.object
    fill.data.energy, fill.data.size, fill.data.color = 115, 5., (.94, .97, 1.)
    lookup = {(a['resource'], a['variant']): a for a in items}
    # Pointy-top axial disk of radius two. Resource counts 4/4/4/3/3/1.
    layout = [('ore1', 'forest1', 'wheat1'),
              ('sheep1', 'clay1', 'sheep2', 'forest2'),
              ('wheat2', 'forest3', 'desert1', 'ore2', 'clay2'),
              ('clay3', 'wheat3', 'forest1', 'sheep3'),
              ('sheep1', 'ore3', 'wheat2')]
    ports = json.loads((base/'catan_ports/manifest.json').read_text())['assets']
    centers = {}
    for r, row in enumerate(layout, -2):
        for q, key in enumerate(row, max(-2, -2-r)):
            x, y = RADIUS*sqrt(3)*(q+r/2), RADIUS*1.5*r
            centers[q, r] = x, y
            item = lookup[key[:-1], int(key[-1])]
            objects = terrain(item)
            place(objects, (x, y, 0))
            for anchor in item['anchors'].get('windmills', []):
                sails = model(asset_path('windmill_blades'))
                height = PAD+(anchor['y']-PAD)*LIFT['wheat']
                place(sails, (x+anchor['x'], y-anchor['z'], height), anchor['yaw'])
            if key == 'desert1':
                yaw = item['validation']['clear_pocket_yaws'][0]
                dx, dy = .47*sin(yaw), -.47*cos(yaw)
                ground = next(o for o in objects if '_ground' in o.name)
                heights = []
                for u, v in [(-.055, -.025), (.055, -.025), (-.055, .07), (.055, .07), (0, .02)]:
                    start = (dx+1.28*(u*cos(yaw)+v*sin(yaw)), dy+1.28*(u*sin(yaw)-v*cos(yaw)), 2.)
                    hit, point, _, _ = ground.ray_cast(start, (0, 0, -1))
                    assert hit
                    heights.append(point.z)
                place(model(asset_path('hooded')), (x+dx, y+dy, max(heights)+.008), yaw, 1.28)
    assert len(centers) == 19
    occupied = set()
    for q, r, k, name in [(0, -2, 0, 'city_citadel'), (-1, 1, 2, 'city_clockhall'),
                           (-2, 1, 3, 'village_timber'), (1, -2, 0, 'village_dormer'),
                           (2, -1, 4, 'village_dormer'), (1, 1, 5, 'village_timber')]:
        x, y = centers[q, r]
        angle = pi/6+k*pi/3
        site = (round(x+RADIUS*cos(angle), 6), round(y+RADIUS*sin(angle), 6))
        assert site not in occupied
        occupied.add(site)
        place(model(asset_path(name)), (*site, PAD), .28)
    for k, name in enumerate(('any', 'wood', 'sheep', 'ore', 'wheat', 'brick')):
        a = k*pi/3
        place(model(asset_path('port_'+name)), (4.55*cos(a), 4.55*sin(a), .013), a+pi/2)
    place(model(asset_path('merchant_ship')), (1.85, -4.15, .013), .31, 1.25)
    camera.data.type, camera.data.lens = 'PERSP', 35
    camera.data.sensor_width = 36
    focus = Vector((0., -0.25, .28))
    camera.location = focus+axis(.26, radians(36))*13.4
    camera.rotation_euler = (focus-camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.dof.use_dof = True
    camera.data.dof.focus_distance = (focus-camera.location).length
    camera.data.dof.aperture_fstop = .85
    camera.data.dof.aperture_blades = 9
    scene.render.resolution_x, scene.render.resolution_y = 2560, 1600
    scene.render.filepath = str(args.out/'v11_island_beauty_35mm.png')
    bpy.ops.render.render(write_still=True)


def main():
    args = proof['options']()
    items = json.loads((variants/'manifest.json').read_text())['assets']
    if args.only == 'island':
        island(args, items)
        return
    if args.only:
        items = [a for a in items if args.only in (a['id'], a['id'].removeprefix('catan_terrain_'))]
        if not items:
            raise SystemExit(f'Unknown terrain: {args.only}')
    sheets(args, items)
    if not args.only:
        island(args, items)


if __name__ == '__main__':
    main()
