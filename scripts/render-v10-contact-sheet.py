"""Offline contact sheets from the shipped GLBs. Run with Blender 5.3 -b --factory-startup
--python-exit-code 1 -P scripts/render-v10-contact-sheet.py [-- output_directory].
Cycles uses the authored linear colours and the game's vertical scaling, before palette alignment.
"""
import json
import runpy
import subprocess
import sys
import tempfile
from math import sin, cos, radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

build = runpy.run_path(str(Path(__file__).with_name('build-terrain-v10.py')))
root, variants = build['ROOT'], build['OUT']
out = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'docs/visuals/v10'
out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 12
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new('Sky')
scene.world.node_tree.nodes.get('Background').inputs['Color'].default_value = (.53,.63,.78,1)
scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = .62
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object
camera.data.type = 'ORTHO'
bpy.ops.object.light_add(type='SUN')
sun = bpy.context.object
sun.data.color = (1,.85,.66)
sun.data.angle = .19
sun.data.energy = 3.5
bpy.ops.mesh.primitive_plane_add(size=100,location=(0,0,-.002))
paper = bpy.data.materials.new('Backdrop')
paper.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (.25,.293,.304,1)
bpy.context.object.data.materials.append(paper)
mat = bpy.data.materials.new('Paint')
shader = mat.node_tree.nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value = .72
layer = mat.node_tree.nodes.new('ShaderNodeVertexColor')
layer.layer_name = 'Color'
mat.node_tree.links.new(layer.outputs['Color'],shader.inputs['Base Color'])


def mesh(part, lift):
    p,_,c,indices = part
    p[:,1] += np.maximum(p[:,1]-.2675,0)*(lift-1)
    geo = bpy.data.meshes.new('Terrain')
    geo.from_pydata((p[:,[0,2,1]]*[1,-1,1]).tolist(),[],indices.reshape(-1,3).tolist())
    geo.materials.append(mat)
    colors = geo.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
    colors.data.foreach_set('color',np.c_[c,np.ones(len(p))].astype('f').ravel())
    geo.update()
    obj = bpy.data.objects.new(geo.name,geo)
    scene.collection.objects.link(obj)
    return obj


def render(path, station, elevation, width, target, w, h):
    angle, slope = station*build['TURN'], radians(elevation)
    def axis(a, e):
        return Vector((sin(a)*cos(e),-cos(a)*cos(e),sin(e)))
    target = Vector(target)
    camera.location = target+axis(angle,slope)*6
    camera.rotation_euler = (target-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.ortho_scale = width*max(w,h)/w
    sun.rotation_euler = (-axis(angle-.92,.90)).to_track_quat('-Z','Y').to_euler()
    scene.render.resolution_x,scene.render.resolution_y = w,h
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
  let type=text(32,53,'CATAN FRIENDS    /    TERRAIN     +     V10',26);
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
  type+=text(32,1576,'HIGH     /     AUTHORED PALETTE     /     READABILITY HEIGHTS',16,'#bbcbcd');
  items.push({input:svg(2400,1600,type),left:0,top:0});
  await sharp({create:{width:2400,height:1600,channels:3,background:'#16252b'}}).composite(items)
    .png().toFile(path.join(out,'v10_terrain_'+(detail?'contact':'variants')+'_sheet.png'));
}
sheet(true).then(()=>sheet(false)).catch(e=>{console.error(e);process.exit(1)});
"""
with tempfile.TemporaryDirectory() as directory:
    tmp = Path(directory)
    for item in json.loads((variants/'manifest.json').read_text())['assets']:
        res,v = item['resource'],item['variant']
        _, data = build['decode'](variants/item['file'])
        objects = [mesh(data[k:k+4],build['LIFT'][res]) for k in [0,4]]
        render(tmp/f'{res}{v}.png',overview[res][v-1],39,2.12,(0,0,.276),520,660)
        if v == 1:
            slot,radius,h,angle,elevation,width = views[res]
            x,z = build['polar'](slot,radius)
            render(tmp/f'{res}-detail.png',angle,elevation,width,(x,-z,h),480,1137)
        for obj in objects:
            bpy.data.objects.remove(obj,do_unlink=True)
    subprocess.run(['node','-e',compose,directory,str(out),json.dumps(list(views))],cwd=root,check=True)
