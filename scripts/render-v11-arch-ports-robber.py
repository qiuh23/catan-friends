"""Cycles proof from shipped V11 GLBs. Pass -- --only hooded for one study."""
import argparse
import json
import subprocess
import sys
import tempfile
from math import sin, cos, radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[1]
base = root/'public/assets/v11'


def options():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, default=root/'.local/previews/v11')
    parser.add_argument('--only', help='Asset ID for a standalone proof')
    parser.add_argument('--samples', type=int, help='Override Cycles render samples')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    args.out = args.out.resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    return args


def studio(samples):
    global scene, camera, sky, sun, rim, ground
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format = 'PNG'
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new('Studio')
    sky = scene.world.node_tree.nodes.get('Background')
    sky.inputs['Color'].default_value = (.57,.69,.86,1)
    sky.inputs['Strength'].default_value = .73
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.type = 'ORTHO'
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.data.color = (1,.85,.68)
    sun.data.angle = .22
    sun.data.energy = 3.8
    bpy.ops.object.light_add(type='SUN')
    rim = bpy.context.object
    rim.data.color = (.84,.92,1)
    rim.data.energy = 2
    rim.data.angle = .38
    bpy.ops.mesh.primitive_plane_add(size=100,location=(0,0,-.001))
    ground = bpy.context.object
    paper = bpy.data.materials.new('Backdrop')
    paper.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (.22,.30,.32,1)
    ground.data.materials.append(paper)

    return scene, camera, sun, rim, ground


def asset_path(asset):
    if asset == 'hooded':
        return base/'catan_robber/hooded.glb'
    group = 'architecture' if asset.startswith(('village', 'city', 'pier')) else 'ports'
    return base/('catan_'+group)/'models'/(asset+'.glb')


def model(path):
    # The importer resolves Meshopt, WebP, tangent normals and KHR material
    # extensions itself. Never construct substitute materials for the proofs.
    before = set(bpy.data.objects)
    if 'FINISHED' not in bpy.ops.import_scene.gltf(filepath=str(path)):
        raise RuntimeError(f'GLB import failed: {path}')
    objects = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    if not objects:
        raise RuntimeError(f'Empty GLB: {path}')
    for obj in objects:
        mat = obj.active_material
        if not mat.name.startswith('WindowGlow'):
            images = {n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image}
            if len(images) < 3 or any(not img.size[0] for img in images):
                raise RuntimeError(f'Missing baked maps on {obj.name} in {path}')
    return objects


def render(tmp,asset,label,yaw,elevation,x,y,w,h):
    objects = model(asset_path(asset))
    if asset=='windmill_blades':
        objects[0].rotation_euler.y = radians(25)
    angle,slope = radians(yaw),radians(elevation)
    def axis(a,e):
        return Vector((sin(a)*cos(e),-cos(a)*cos(e),sin(e)))
    view = axis(angle,slope)
    right,up = axis(angle+1.57079633,0),axis(angle,slope+1.57079633)
    bpy.context.view_layer.update()
    coords = np.array([(right.dot(obj.matrix_world @ v.co),up.dot(obj.matrix_world @ v.co))
                       for obj in objects for v in obj.data.vertices])
    lo,hi = coords.min(0),coords.max(0)
    width,height = hi-lo
    cx,cy = (lo+hi)*.5
    focus = right*float(cx)+up*float(cy)
    camera.location = focus+view*5
    camera.rotation_euler = (-view).to_track_quat('-Z','Y').to_euler()
    camera.data.ortho_scale = max(width/w,height/h)*max(w,h)*1.13
    sun.rotation_euler = (-axis(angle-.80,.91)).to_track_quat('-Z','Y').to_euler()
    rim.rotation_euler = (-axis(angle+2.25,.58)).to_track_quat('-Z','Y').to_euler()
    ground.location.z = -.001
    scene.render.resolution_x,scene.render.resolution_y = round(w*1.45),round(h*1.45)
    scene.render.filepath = str(tmp/(label+'.png'))
    bpy.ops.render.render(write_still=True)
    for obj in objects:
        bpy.data.objects.remove(obj,do_unlink=True)
    return dict(label=label,x=x,y=y,w=w,h=h)


rows = [
    (103,465,[('village_timber','Timber house',32,23),('village_dormer','Dormer house',43,23),
              ('city_citadel','Citadel',23,19),('city_clockhall','Clock hall',27,18),
              ('pier_detailed','Oak pier',-33,32)]),
    (630,382,[('port_any','3:1   Beacon',-29,19),('port_wood','Timber',32,22),
              ('port_brick','Brick kiln',25,22),('port_sheep','Wool',28,19),
              ('port_wheat','Grain',31,22),('port_ore','Ore',29,22)]),
    (1074,458,[('merchant_ship','Merchant ship',-28,15),('windmill_blades','Mill sails',16,12),
               ('hooded','Robber   /   Front',-14,10),('hooded','Robber   /   Back',153,14)])]

# Only the labels, layout and supersampling resolve are handled by sharp.
compose = """
const sharp=require('sharp'),path=require('node:path');
const [tmp,out,data]=process.argv.slice(1);
const panels=JSON.parse(data);
const type=(x,y,t,s,c)=>`<text x="${x}" y="${y}" font-size="${s}" letter-spacing="2" fill="${c}">${t}</text>`;
async function sheet(){
  const items=[];
  let svg=type(32,57,'CATAN FRIENDS    /    V11',28,'#fff3dc')+
    type(1540,56,'03     /     ARCHITECTURE, PORTS &amp; ROBBER',24,'#eac58b');
  for(const [i,{label,x,y,w,h}] of panels.entries()){
    const input=await sharp(path.join(tmp,label+'.png')).resize(w,h).png().toBuffer();
    items.push({input,left:x,top:y});
    svg+=type(x+2,y+h+33,String(i+1).padStart(2,'0'),17,'#9ab8bd')+
         type(x+49,y+h+33,label.toUpperCase(),20,'#f3d7a8');
  }
  items.push({input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600" font-family="Helvetica,Arial,sans-serif">${svg}</svg>`),left:0,top:0});
  await sharp({create:{width:2400,height:1600,channels:3,background:'#16252b'}})
    .composite(items).png().toFile(out);
}
sheet().catch(e=>{console.error(e);process.exit(1)});
"""

def main():
    args = options()
    studio(args.samples or 20)
    if args.only == 'robber_hooded':
        args.only = 'hooded'
    if args.only:
        for _, _, row in rows:
            for asset, label, yaw, elev in row:
                if asset == args.only:
                    render(args.out, asset, asset, yaw, elev, 0, 0, 760, 760)
                    return
        raise SystemExit(f'Unknown model: {args.only}')
    out = args.out/'v11_arch_ports_robber_sheet.png'
    with tempfile.TemporaryDirectory() as folder:
        panels = []
        for y,h,row in rows:
            pitch = 2340//len(row)
            for i,entry in enumerate(row):
                # Keep filenames portable even when the caption contains a slash.
                asset,label,yaw,elev = entry
                safe = label.replace('   /   ',' — ').replace('3:1','3∶1')
                panels.append(render(Path(folder),asset,safe,yaw,elev,36+i*pitch,y,pitch-12,h))
        subprocess.run(['node','-e',compose,folder,str(out),json.dumps(panels)],cwd=root,check=True)


if __name__ == '__main__':
    main()
