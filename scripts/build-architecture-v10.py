"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-architecture-v10.py"""
import sys
from math import cos, sin, pi
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from catan_v10_parts import Part, circle, export, manifest

LIME, PLASTER, OAK, DOOR = 'fff1cc','eacb9e','593726','8e4b29'
STONE, ASH, CAP, SLATE, BRASS = '81766b','b5a58f','e3cfab','484747','f0b653'
TINT = None
FOLDER = 'catan_architecture'


def facade(x,z,side):
    nx,nz = [(0,1),(1,0),(0,-1),(-1,0)][side]
    return lambda u,y,h=0: (x+nz*u+nx*h,y,z-nx*u+nz*h)


def panel(p,at,outline,h,color):
    p.face(color,*(at(u,y,h) for u,y in outline))


def stripe(p,at,left,right,lo,hi,h,color):
    panel(p,at,[(left,lo),(right,lo),(right,hi),(left,hi)],h,color)


def arch(w,lo,hi):
    r = w/2
    return [(-r,lo),(r,lo)]+[(r*cos(i*pi/6),hi-r+r*sin(i*pi/6)) for i in range(7)]


def opening(w,g,at,lo,width,height,door=False,stone=False,sill=True):
    hi = lo+height
    panel(w,at,arch(width+15,lo-4,hi+8),1,ASH if stone else OAK)
    panel(w,at,arch(width+6,lo-2,hi+3),2,SLATE if stone else '321f1b')
    panel(w if door else g,at,arch(width,lo,hi),3,DOOR if door else None)
    if door:
        for i in range(-2,3):
            x = width*i/6
            stripe(w,at,x-1,x+1,lo,hi-2-x*x/width,4,OAK)
        for y in (lo+height*.19,lo+height*.62):
            stripe(w,at,-width*.5,width*.31,y,y+5,5,SLATE)
        w.rod(at(width*.31,lo+height*.4,4),at(width*.31,lo+height*.4,10),4,BRASS)
    else:
        r = width*.5
        color = CAP if stone else OAK
        stripe(w,at,-1.7,1.7,lo,hi,4,color)
        stripe(w,at,-r,r,lo+height*.52,lo+height*.52+3,4.2,color)
        if sill:
            w.beam(at(-r-9,lo-3,4),at(r+9,lo-3,4),7,CAP if stone else '9e5e35')


def roof(r,x,z,width,depth,lo,hi,rows,turn=False,tiles=4):
    """Overlapping courses with a kicked lip and alternating scalloped tile joints."""
    def at(u,v,y):
        return (x+v,y,z-u) if turn else (x+u,y,z+v)
    half = width/2
    for sign in (-1,1):
        for j in range(rows):
            u = half*(1-j/rows)
            y = lo+(hi-lo)*j/rows
            spans = tiles+j%2
            edges = []
            for i in range(2*spans+1):
                v = depth*(i/(2*spans)-.5)
                lift = (i%2)*5
                edges.append((at(sign*u,v,y-7+lift),at(sign*u,v,y+lift),
                              at(sign*(u-half/rows),v,y+(hi-lo)/rows-1.5)))
            for a,b in zip(edges,edges[1:]):
                if sign<0:
                    a,b = b,a
                r.face(TINT,a[0],a[1],b[1],b[0])
                r.face(TINT,a[1],a[2],b[2],b[1])
            left,right = edges[0],edges[-1]
            r.face(TINT,left[0],right[0],right[2],left[2])
            r.face(TINT,*(left if sign<0 else reversed(left)))
            r.face(TINT,*(right if sign>0 else reversed(right)))
    r.beam(at(0,-depth/2,hi-3),at(0,depth/2,hi-3),13,TINT)


def chimney(w,x,z,lo,hi):
    w.box(x,z,32,36,lo,hi-22,'ae593c',3)
    for y in (hi-65,hi-35):
        w.box(x,z,34,38,y,y+4,'de9770',bottom=False)
    w.box(x,z,43,46,hi-27,hi-17,CAP,4,bottom=False)
    w.lathe(x,z,[(hi-17,12),(hi-5,11),(hi-5,14),(hi,14)],'be603c',8,bottom=False)
    w.face('382721',*((x+9*u,hi+.1,z+9*v) for u,v in reversed(circle(8))))
    return dict(x=x/1000,y=hi/1000,z=z/1000)


def village(dormer):
    w,g,r = Part([198]),Part(),Part()
    width,depth,peak = (340,310,398) if dormer else (330,300,389)
    w.box(0,0,width-16,depth-12,0,25,STONE,14)
    w.box(0,0,281,241,24,46,ASH,10,bottom=False)
    for s in (-1,1):
        for i in range(5):
            w.box((i-2)*55,s*121,53,9,26,45,(CAP,ASH,'c9b498')[i%3],bottom=False,top=False)
    w.box(0,0,254,212,44,238,PLASTER if dormer else LIME,top=False,bottom=False)
    for s in (-1,1):
        at = facade(0,s*106,0 if s>0 else 2)
        panel(w,at,[(-127,238),(127,238),(0,peak-9)],0,LIME)
        for x in (-126,126):
            w.box(x,s*106,14,14,42,217,OAK,bottom=False,top=False)
        for x in (-82,82):
            opening(w,g,facade(x,s*106,0 if s>0 else 2),91,40,64,sill=s>0)
            w.beam(at(x*1.04,216,5),at(x*.31,302,5),9,OAK)
        for x in (-45,45):
            w.beam(at(x,51,3),at(x,207,3),8,OAK)
        w.beam(at(0,308,3),at(0,peak-12,3),10,OAK)
        opening(w,g,at,237,37,59)
        side = 1 if s>0 else 3
        for z in (-55,55):
            opening(w,g,facade(s*127,z,side),85,46,68,sill=not dormer)
            w.beam((s*130,59,z*1.78),(s*130,82,z*.56),8,OAK)
        w.box(s*128,0,10,12,45,203,OAK,top=False,bottom=False)
    for y in (49,179,205):
        w.box(0,0,269,226,y,y+10,OAK)
    opening(w,g,facade(0,106,0),43,58,116,door=True)
    for i in range(3):
        w.box(0,132-i*6,109-i*9,36-i*3,3+i*14,17+i*14,(ASH,CAP,ASH)[i])
    for x in (-44,44):
        w.box(x,130,8,8,31,168,OAK)
    w.beam((-55,168,136),(55,168,136),9,OAK)
    r.face(TINT,(-58,185,104),(-58,170,146),(58,170,146),(58,185,104),back=(0,-2,0))
    r.face(TINT,(-58,168,146),(58,168,146),(58,170,146),(-58,170,146))
    roof(r,0,0,width,depth,196,peak,5,tiles=2)
    for s in (-1,1):
        for x in (-1,1):
            z = s*(depth/2-6)
            w.beam((0,peak-20,z),(x*(width/2-5),184,z),11,OAK)
    if dormer:
        w.box(92,17,86,92,228,288,LIME)
        at = facade(135,17,1)
        panel(w,at,[(-46,288),(46,288),(0,338)],0,PLASTER)
        opening(w,g,at,241,57,59)
        roof(r,96,17,114,98,284,342,2,True,1)
        for s in (-1,1):
            w.beam(at(s*49,277,6),at(0,329,6),7,OAK)
        w.box(142,17,20,84,223,239,DOOR)
        for i in range(5):
            w.lathe(144,17+(i-2)*15,[(238,6),(246,9),(251,3)],
                    ('bc4135','eba636','518142')[i%3],4,bottom=False)
    smoke = chimney(w,-94,-57,238,373 if dormer else 360)
    return dict(static=w,windows=g,owner=r),smoke


def clock(w,at,y):
    for radius,h,color in [(64,1,SLATE),(59,3,BRASS),(52,4,'17434c'),(43,5,'ffedbd')]:
        panel(w,at,[(radius*u,y+radius*v) for u,v in circle(16)],h,color)
    for i,(u,v) in enumerate(circle(12)):
        a = 32 if i%3==0 else 37
        panel(w,at,[(a*u-2*v,y+a*v+2*u),(a*u+2*v,y+a*v-2*u),
                    (42*u+2*v,y+42*v-2*u),(42*u-2*v,y+42*v+2*u)],6,SLATE)
    for x,dy in [(-22,13),(16,32)]:
        w.beam(at(0,y,9),at(x,y+dy,9),5,'292629')
    w.rod(at(0,y,10),at(0,y,15),6,BRASS)


def tower(w,g,r,x,z,width,top,peak,kind):
    octagon = kind=='turret'
    timed = kind=='clock'
    def course(y,high,extra,color):
        if octagon:
            radius = (width+extra)/2/cos(pi/8)
            w.lathe(x,z,[(y,radius),(high,radius)],color,8,pi/8,bottom=False)
        else:
            w.box(x,z,width+extra,width+extra,y,high,color,8,bottom=False)
    course(87,top,0,PLASTER if timed else LIME)
    course(top-166,top-148,10,ASH)
    course(top-28,top-13,14,CAP)
    course(top-13,top,23,STONE)
    for side,(nx,nz) in enumerate([(0,1),(1,0),(0,-1),(-1,0)]):
        at = facade(x+nx*width/2,z+nz*width/2,side)
        if timed:
            clock(w,at,top-88)
        else:
            opening(w,g,at,top-129,width*.24,77,stone=True)
            if not octagon:
                for u in (-.36,0,.36):
                    a,_,b = at(u*width,0,4)
                    w.box(a,b,27,27,top-1,top+26,CAP,bottom=False)
        if not timed and not octagon and ((x<0 and side in (2,3)) or (x>0 and side in (0,1))):
            opening(w,g,at,top-234,23,54,stone=True,sill=False)
    n = 8 if octagon else 4
    # Stepped hips, with a bell-shaped kick above the parapet.
    rad = (width/2+(19 if timed or octagon else 2))/cos(pi/n)
    profile = [(top,rad*.85),(top+12,rad),(top+18,rad)]
    for i in range(1,5):
        y = top+18+(peak-top-18)*i/5
        radius = rad*(1-i/5)*.91
        profile.extend([(y,radius-3),(y,radius+4)])
    profile.append((peak,5))
    r.lathe(x,z,profile,TINT,n,pi/n)
    w.lathe(x,z,[(peak-7,9),(peak+6,9),(peak+9,3),(peak+73,3),(peak+76,6),(peak+82,3)],BRASS,6)
    length = 107 if peak>650 else 73
    edge = [(x+length*t,z+dz,peak+offset) for t,dz,offset in
            [(0,0,69),(.34,-10,72),(.72,8,60),(1,4,64)]]
    for i,((a,b,h),(c,d,j)) in enumerate(zip(edge,edge[1:])):
        r.face(TINT,(a,h,b),(a,h-39+i*7,b),(c,j-(32-i*7 if i<2 else 2),d),(c,j,d),back=(0,0,-1))


def city(timed):
    w,g,r = Part([309,490,625]),Part(),Part()
    for i,(y,h,inset,color) in enumerate([(0,29,0,STONE),(29,54,9,ASH),(54,83,19,STONE),(83,98,14,CAP)]):
        w.box(0,-27,460-inset,386-inset,y,h,color,21,bottom=i==0)
    for i in range(5):
        w.box(-20,199-i*12,138-7*i,42,19*i,19*i+20,(ASH,CAP)[i%2])
    for s in (-1,1):
        w.box(s*188,-5,25,321,94,159,ASH)
        w.box(s*188,-5,33,329,157,173,STONE)
        for j in range(6):
            w.box(s*188,-144+j*55,31,32,172,204,CAP,bottom=False)
        w.box(s*129,150,122,30,89,146,ASH)
        for j in range(3):
            w.box(s*(84+44*j),150,27,31,145,174,CAP,bottom=False)
    w.box(0,0,324,258,95,326,LIME,top=False)
    for y in (146,292):
        w.box(0,0,334,266,y,y+13,ASH)
    for s in (-1,1):
        for x in (-125,-70,38,98):
            if (s>0 and x==98) or (s<0 and x<0):
                continue
            opening(w,g,facade(x,s*129,0 if s>0 else 2),184,31,87,stone=True)
        for x in (-152,-47,73,152):
            w.box(x,s*132,17,22,101,304,ASH,bottom=False,top=False)
            w.box(x,s*133,23,26,276,292,CAP)
        for z in (-68,0,68):
            if z*s>0 or (s<0 and z==0):
                continue
            opening(w,g,facade(s*162,z,1 if s>0 else 3),211,34,67,stone=True)
        at = facade(s*162,0,1 if s>0 else 3)
        panel(w,at,[(-129,326),(129,326),(0,431)],0,PLASTER)
    roof(r,0,0,300,363,308,439,5,True,2)
    w.box(-20,120,105,70,97,310,PLASTER)
    opening(w,g,facade(-20,155,0),99,68,146,True,True)
    for x in (-69,29):
        w.box(x,155,15,20,97,305,CAP)
    panel(w,facade(-20,155,0),[(-53,310),(53,310),(0,389)],0,LIME)
    roof(r,-20,116,140,111,307,394,3,tiles=1)
    w.rod((-20,296,155),(-20,296,162),21,BRASS,8)
    g.rod((-20,296,162),(-20,296,164),15,None,8,bottom=False)
    tower(w,g,r,-102,-89,174,632 if timed else 567,757 if timed else 736,'clock' if timed else 'keep')
    tower(w,g,r,131,97,124,464 if timed else 495,608 if timed else 643,'turret' if timed else 'keep')
    smoke = chimney(w,83,-72,344,478)
    return dict(static=w,windows=g,owner=r),smoke


def pier():
    w = Part([148])
    for s in (-1,1):
        z = 59*s
        for x in (-169,0,169):
            w.lathe(x,z,[(0,21),(34,22),(144,19)],['513829','895634'])
            w.lathe(x,z,[(103,21),(120,21)],SLATE,bottom=False,top=False)
        w.box(0,z,405,29,125,152,OAK,4)
        for x in (-169,0):
            for side in (-1,1):
                w.beam((x,79+side*46,z+s*14),(x+169,79-side*46,z+s*14),13,'ab7144')
        w.box(0,s*77,401,16,168,190,'885431',4)
    for i in range(14):
        w.box(15+30*(i-7),0,30 if i in (0,13) else 28.5,170-i%3*2,151,171+i%2,
              ('c49059','aa7046','d5a369','b98353','bb7744')[i%5],3)
        if i%2==0:
            for s in (-1,1):
                w.lathe(15+30*(i-7),s*60,[(171,3.4),(172,3)],SLATE,5,bottom=False)
    for x in (-161,161):
        for s in (-1,1):
            z = s*51
            w.lathe(x,z,[(171,19),(183,19),(183,13),(225,13),(225,20),(237,20)],
                    [OAK,SLATE,'855531',SLATE,'66442f'],8,bottom=False)
            for y in (191,200):
                w.lathe(x,z,[(y-5,15),(y,20),(y+5,15)],'ebbe79',8,bottom=False,top=False)
    return dict(static=w)


def main():
    records = []
    for name in ('village_timber','village_dormer','city_citadel','city_clockhall'):
        small = name.startswith('village')
        parts,smoke = village(name.endswith('dormer')) if small else city(name.endswith('clockhall'))
        limits = (1100,1500,310000) if small else (2200,2800,310000)
        records.append(export(FOLDER,name,parts,limits,anchors=dict(chimneys=[smoke])))
    records.append(export(FOLDER,'pier_detailed',pier(),(1400,1800,75000),placement_y=-.006))
    for a,(x,z) in zip(records,[(.33,.30),(.34,.31),(.46,.44),(.46,.44),(.42,.17)],strict=True):
        low,high = a['bounds_min_xyz'],a['bounds_max_xyz']
        assert low[1]==0 and abs(low[0]+high[0])<1e-5 and abs(low[2]+high[2])<1e-5
        assert abs(x-2*high[0])<1e-5 and abs(z-2*high[2])<1e-5
    heights = [a['dimensions_xyz'][1] for a in records]
    assert all(.38<=h<=.41 for h in heights[:2]) and all(.80<=h<=.85 for h in heights[2:4])
    assert min(heights[2:4]) >= max(heights[:2])*1.9 and abs(heights[4]-.237)<1e-5
    manifest(FOLDER,__file__,records,310000)


if __name__ == '__main__':
    main()
