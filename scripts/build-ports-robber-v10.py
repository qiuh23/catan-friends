"""blender -b --factory-startup --python-exit-code 1 -P scripts/build-ports-robber-v10.py"""
import sys
from math import cos, sin, pi, hypot
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).resolve().parent))
from catan_v10_parts import Part, circle, rect, export, manifest

OAK, BARK, DECK, ROPE = '76432b','4a3025','cc9158','e9bd7f'
IRON, GOLD, TEAL, CREAM = '37434a','ecac47','236e70','fff1cd'
GREEN, OLIVE, CLAY = '397456','66863e','bc5835'
PORTS, ROBBER = 'catan_ports','catan_robber'


def hull(p,kind):
    """Waterline, two strakes, rubbing strip, raised gunwale and inset deck."""
    iron = kind=='ore'
    pointed = kind in ('any','sheep','ship')
    stations = ([(-265,61,28),(-196,95,10),(-94,113,2),(49,115,0),
                 (160,93,5),(235,49,18),(265,5,35)] if pointed else
                [(-256,76,12),(-223,106,4),(-110,115,0),(98,115,0),(207,105,4),(261,63,13)])
    rim = [(x,z,h) for x,z,h in stations]+[(x,-z,h) for x,z,h in reversed(stations)]
    rim.reverse()
    rings = [[(x*a,y+h*f,z*b) for x,z,h in rim] for y,a,b,f in
             [(0,.86,.64,0),(19,.92,.79,.12),(54,.985,.97,.58),(73,1,1,.85),
              (83,1.01,1.025,.88),(102,1,1,1),(106,.955,.87,1),(93,.947,.85,0)]]
    p.loft(rings,[BARK,'685242' if iron else OAK,'a25c36',IRON if iron else BARK,
                  dict(any=TEAL,ship=TEAL,brick=CLAY,wood=GREEN,ore=IRON,sheep=OLIVE).get(kind,'a45d28'),
                  GOLD if kind in ('ship','any') else 'dda66b',BARK],top=False)
    p.face('a7805e' if iron else DECK,*reversed(rings[-1]))
    for s in (-1,1):
        for x,z,h in stations[1:-1]:
            p.beam((x*.91,18,s*z*.80),(x,103+h,s*z*1.01),10,IRON if iron else '915131',bottom=False,top=False)
        if kind!='ship':
            # A slack painter leads to each of the split pier arms.
            x,z = -65,s*399
            p.lathe(x,z,[(0,19),(23,23),(112,21),(115,27),(130,25)],
                    [BARK,OAK,IRON,'b57b4a'],8)
            p.lathe(x,z,[(84,22),(89,25),(96,22)],ROPE,8,bottom=False,top=False)
            line = [(-99,101,s*111),(-88,61,s*190),(-76,52,s*292),(x,90,z)]
            for a,b in zip(line,line[1:]):
                p.beam(a,b,4,'b9875a',bottom=False,top=False)


def sail(p,x,top,foot,width):
    # A curved lateen sail sampled along its belly and across the two hem bands.
    def cloth(t,u):
        span = width*(1-.87*t)
        return (x+span*u-14*t, foot+(top-foot)*t+12*u-13*sin(pi*u),
                7+sin(pi*u)*(32-21*t)+sin(pi*t)*13+u*10)
    layers = [0,.085,.12,.49,.81,1]
    for a,b,col in zip(layers,layers[1:],[TEAL,GOLD,CREAM,'f9e4bb',CREAM]):
        for j in range(4):
            u,v = j/4,(j+1)/4
            p.face(col,cloth(a,u),cloth(a,v),cloth(b,v),cloth(b,u),back=(0,0,-1.2))
    p.beam((x,foot-3,1),(x+width,foot+8,18),7,OAK)
    p.beam(cloth(1,1),cloth(0,1),4,ROPE)


def vessel(p,g,beacon):
    for x,top,foot,width in [(-29,393,155 if beacon else 177,-185),(106,316,139,134)]:
        p.lathe(x,0,[(93,10),(top,6)],OAK,6)
        p.lathe(x,0,[(top-36,8),(top-29,8)],GOLD,6,top=False,bottom=False)
        sail(p,x,top-41,foot,width)
        p.beam((x,top-28,-4),(x+width*1.08,110,-35),3,ROPE)
    p.face(GOLD if beacon else CLAY,(-29,395,0),(-29,363,0),(-81,370,11),(-81,399,11),back=(0,0,-1.2))
    p.face(GOLD if beacon else CLAY,(-81,399,11),(-81,370,11),(-135,385,-3),back=(0,0,-1.2))
    p.beam((198,110,0),(284,161,0),10,BARK)
    if beacon:
        # The beacon stands clear of the sails on a short landing at the stern.
        x,z = -191,-220
        p.lathe(x,z,[(0,66),(48,73),(60,78),(75,78)],[BARK,OAK,DECK])
        p.lathe(x,z,[(75,54),(96,54),(99,44),(185,38),(212,37),(262,32),
                     (273,52),(286,52)],['897866','bdac92','f4deb6',CLAY,CREAM,BARK,GOLD])
        g.lathe(x,z,[(286,31),(345,31)],None)
        for a,b in circle(6):
            p.box(x+31*a,z+31*b,6,6,286,345,GOLD)
        p.lathe(x,z,[(345,43),(353,43),(383,7),(400,4)],[GOLD,TEAL,GOLD])
        p.rod((x,137,z+37),(x,137,z+45),11,BARK,8)
        for i in range(3):
            p.box(x+65,-210+i*27,79,25,54,71,DECK)
        p.lathe(x+99,-159,[(0,12),(82,12)],BARK,6)
    else:
        p.box(-192,0,99,141,93,159,OAK,12)
        p.box(-192,0,112,165,157,171,TEAL,10)
        for s in (-1,1):
            for x in (-209,-176):
                p.box(x,s*72,27,4,118,149,GOLD)
                g.box(x,s*75,21,3,122,144,None)
            p.beam((-207,165,s*68),(-135,165,s*68),8,DECK)
            p.beam((-28,339,0),(44,103,94*s),3,ROPE)
        p.beam((-251,124,-76),(-251,124,76),12,GOLD)


def crane(p,ore):
    paint = IRON if ore else GREEN
    p.box(144,-16,86,98,94,124,BARK,9)
    for z in (-47,15):
        p.box(149,z,27,23,115,354,paint)
        p.beam((191,113,z),(149,236,z),17,OAK)
        p.beam((149,221,z),(42,334,z),15,paint)
    p.box(61,-16,291,82,323,346,paint,7)
    p.box(156,-16,50,86,345,364,DECK)
    p.rod((-58,315,-39),(-58,315,7),22,BARK,8)
    p.rod((-58,315,7),(-58,315,13),13,GOLD,8)
    p.beam((-58,310,-16),(-58,251,-16),5,ROPE)
    p.beam((149,360,-16),(-73,345,-16),4,ROPE)
    if ore:
        p.lathe(-58,-16,[(213,21),(243,36),(258,7)],IRON,6)
        p.box(157,55,86,66,93,151,OAK,5)
        p.box(157,55,71,56,149,161,IRON)
        p.box(157,55,41,38,160,192,'58656c')
        p.box(157,55,94,56,184,204,IRON,6)
        p.rod((112,194,55),(87,194,55),11,IRON,5)
        for i,(x,z,y) in enumerate([(-173,-53,93),(-75,-43,93),(23,-37,93),(-155,42,93),
                                    (-42,43,93),(53,34,93),(-117,0,136),(-15,0,133)]):
            p.lathe(x,z,[(y,40),(y+31,56),(y+65,15)],['537080','829bad','435665'][i%3],5,i)
            for j in range(2):
                p.lathe(x+17*j,z+18,[(y+39,13),(y+67+j*9,15),(y+84+j*9,2)],
                        ['bd9147','ffdf84'],5,i)
    else:
        for i,(y,z) in enumerate([(118,-52),(118,0),(118,52),(162,-26),(162,26),(227,-36),(227,4)]):
            a,b = (-161,45) if i>=5 else (-216+6*(i%3),78-i*5)
            p.rod((a,y,z),(b,y,z),20 if i>=5 else 26,[BARK,'875133','a46b3c'][i%3],8)
            for x,s in ((a,-1),(b,1)):
                p.rod((x,y,z),(x+s*2,y,z),17 if i>=5 else 22,'eebe79',8,bottom=False)
                p.rod((x+s*2,y,z),(x+s*3,y,z),9,'ba763c',6,bottom=False)
        for x in (-124,9):
            p.beam((-58,261,-16),(x,244,-16),5,ROPE)
            for z in (-55,23):
                p.beam((x,216,z),(x,249,-16),6,ROPE)


def kiln(p):
    for j in range(4):
        for i in range(4-j):
            for k in (-1,1):
                p.box(-187+i*60+j*30,k*33,57,62,93+j*31,122+j*31,
                      ['a7422d','db7642','bf532e','ed945d'][(i+2*j+k//2)%4])
    p.box(114,-8,138,135,93,185,CLAY,9)
    p.lathe(114,-8,[(178,84),(212,67),(243,37),(290,32),(290,42),(306,42)],
            ['de8052','a84532','bb5432','752f22','df7548'],8,pi/8)
    p.lathe(114,-8,[(306,27),(307,27)],'372622',8,bottom=False)
    # Recess with radial voussoirs.
    def key(i,r,z):
        return (114+r*cos(i*pi/9),151+r*sin(i*pi/9),z)
    p.face('281d20',(77,96,62),(151,96,62),*(key(i,37,62) for i in range(10)))
    for x in (67,161):
        p.box(x,64,19,24,95,152,'f1a570')
    for i in range(9):
        p.loft([[key(i,38,z),key(i+.96,38,z),key(i+.96,57,z),key(i,57,z)] for z in (58,76)],
               ['e88c53','ffbe7c'][i%2],bottom=False)
    for z in (-80,80):
        p.box(-43,z,20,21,94,310,OAK)
        p.beam((-43,232,z),(-127,306,z),12,BARK)
        p.box(-85,z,160,22,300,321,DECK)
    p.rod((-139,302,-103),(-139,302,103),12,BARK,8)
    p.rod((-139,302,-17),(-139,302,17),26,ROPE,8)
    p.beam((-139,302,0),(-139,226,0),6,BARK)


def deck_sheep(p):
    # Scalloped fleece above four short legs, head dipped over the bow rail.
    charcoal = '302c32'
    start = len(p.faces)
    for x in (124,185):
        for z in (-23,23):
            p.box(x,z,13,14,93,151,charcoal,bottom=False,top=False)
    rings = []
    for y,w,d in [(131,42,26),(151,61,45),(191,62,46),(214,40,31)]:
        rings.append([(155+w*u*(1-.09*(i%2)),y+6*(i%2),d*v*(1-.09*(i%2)))
                      for i,(u,v) in enumerate(circle(10))])
    p.loft(rings,['dcc6a3','fff1d4','fffbea'])
    p.loft([[(x+w*u,y,d*v) for u,v in circle(6)]
            for x,y,w,d in [(232,147,14,14),(222,176,24,25),(211,199,17,19)]],
           ['44393a',charcoal])
    for side in (-1,1):
        p.beam((213,190,side*16),(204,181,side*44),13,charcoal,bottom=False)
        p.face(CREAM,*[(225+side*dx,181+dy,side*(21.2-.226*dy))
                       for dx,dy in [(-3,0),(0,-3),(3,0),(0,3)]])
    p.lathe(96,0,[(161,9),(179,17),(192,7)],'fffbea',5,bottom=False)
    assert 140 <= len(p.faces)-start <= 200


def trading_shed(p,wool):
    accent = OLIVE if wool else 'ca7e24'
    for x in (-189,30):
        for s in (-1,1):
            p.box(x,s*77,15,15,93,269,OAK)
            p.beam((x,204,s*77),(x,270,0),10,DECK)
        p.beam((x,258,-91),(x,258,91),11,BARK)
    for s in (-1,1):
        for i in range(6):
            x = -222+i*47
            h = 318 if wool else 346
            p.face((CREAM if i%2 else 'cfdb90') if wool else ('ab6030' if i%2 else 'bc743f'),
                   (x,h,0),(x+47,h,0),(x+47,255,109*s),(x,255,109*s),back=(0,-2,0))
            p.face(accent,(x,255,s*109),(x+47,255,s*109),(x+47,238,s*109),
                   (x+23,231 if wool else 238,s*109),(x,238,s*109),back=(0,0,-2*s))
        for x in (-222,60):
            p.beam((x,h,0),(x,254,s*109),11,accent)
    p.beam((-227,h,0),(65,h,0),14,accent)
    if wool:
        for s in (-1,1):
            for x in (-132,114):
                p.box(x,s*89,12,12,95,165,BARK,bottom=False)
            for y in (125,153):
                p.box(-30,s*89,310,10,y,y+9,DECK)
        deck_sheep(p)
        for x in (-142,-45,53):
            z = 0
            p.loft([[(x+u,y,z+v) for u,v in rect(w,d,18)] for y,w,d in
                    [(94,62,90),(110,92,129),(178,92,129),(202,60,91)]],
                   ['d1b78f','fff4dc','fffbea'],bottom=False)
            for dx in (-24,24):
                path = [(x+dx,y,z+v) for y,v in [(100,-61),(177,-66),(204,-44),(204,44),(177,66),(100,61)]]
                for a,b in zip(path,path[1:]):
                    p.beam(a,b,8,OLIVE,bottom=False,top=False)
    else:
        for i,(x,z) in enumerate([(-139,-37),(-57,-36),(-128,42),(-40,44),(44,41)]):
            p.lathe(x,z,[(93,28),(123,45),(173,39),(194,13),(202,14),(216,23)],
                    ['c58a47','eace91','f5deaa',BARK,'dbb96e'],6,i,bottom=False)
        for x,z in ((100,-41),(166,0),(108,45)):
            p.lathe(x,z,[(94,31),(152,19),(166,19),(224,37)],
                    ['d39322',OAK,'efb629'],7)
            for u,v in circle(6):
                p.rod((x+18*u,191,z+18*v),(x+35*u,248+14*v,z+35*v),9,'ffda64',5,bottom=False,top=False)


def blades(p):
    # The rear half of the boss mates with the projecting brass shaft. With
    # yaw about +Y, local +Z becomes (sin(yaw), 0, cos(yaw)).
    for a,b in ((1,0),(0,1),(-1,0),(0,-1)):
        def pt(r,t,h=0):
            return (a*r-b*t,b*r+a*t,h)
        p.beam(pt(8,0),pt(203,0),10,OAK)
        p.beam(pt(56,46),pt(203,46),6,DECK)
        for r in (57,105,153,200):
            p.beam(pt(r,-5,3),pt(r,49,3),6,BARK,bottom=False,top=False)
        for lo,hi in ((57,105),(105,153),(153,200)):
            p.face(CREAM,pt(lo,4,-2),pt(hi,4,-2),pt(hi,44,-2),pt(lo,44,-2),back=(0,0,-1.2))
    p.rod((0,0,-14),(0,0,14),26,BARK,10)
    p.rod((0,0,14),(0,0,21),17,GOLD,8,bottom=False)


def cloak(p):
    moss, pine, hem = '34683d','255c34','70904c'
    # Alternating pleats sweep to the left behind the boots. Open the two
    # front folds over the jerkin, then pull them together under the clasp.
    folds = []
    for y,rx,rz,cx,gap,swing in [(49,91,68,-11,.63,.26),(62,91,68,-10,.62,.24),
                                 (138,69,57,-4,.43,.14),(207,53,44,1,.32,.06),
                                 (274,64,51,0,.22,0),(330,65,49,0,.02,0)]:
        row = []
        for i in range(27):
            a = gap+(2*pi-2*gap)*i/26
            scale = 1-.15*(i%2)
            row.append((cx+rx*sin(a+swing)*scale,y+(6+8*sin(3*a)+5*(i%2))*(330-y)/280,
                        22+rz*cos(a+swing)*scale))
        folds.append(row)
    for j,(lo,hi) in enumerate(zip(folds,folds[1:])):
        for i in range(26):
            color = hem if j==0 else (pine if i%2 else moss)
            p.face(color,lo[i],lo[i+1],hi[i+1],hi[i])
        for i in (0,-1):
            p.beam(lo[i],hi[i],5,'839952',bottom=False,top=False)
    # Short scalloped shoulder cape sits over the sleeves.
    rings = []
    for y,rx,rz in [(277,88,64),(285,89,65),(323,80,56),(354,48,43)]:
        rings.append([(rx*u*(1-.06*(i%2)),y+(abs(u)*22-7*(i%2) if y<300 else 0),
                       21+rz*v) for i,(u,v) in enumerate(circle(20))])
    p.loft(rings,[hem,pine,moss],bottom=False,top=False)
    # The aperture curls inward around the mask. Cross sections run from
    # the front (+Z) to a peaked, trailing crown at the back of the head.
    rings = []
    for z,cx,cy,rx,ry in [(76,-2,399,42,47),(96,-2,403,48,57),(91,-2,407,56,64),
                          (49,0,411,74,82),(-9,2,426,61,75),(-39,6,444,34,58),
                          (-50,12,497,9,21.75)]:
        rings.append([(cx+rx*u*(1-.18*v),cy+ry*v,z-abs(u)*6*(z>70)+v*3 if z>70 else z)
                      for u,v in circle(16)])
    p.loft(rings,['26562e',hem,moss,pine,'2b6239',pine],bottom=False)
    p.face('211b20',*rings[0])
    # Deep inset eyes and angular wrapped lower mask.
    for s in (-1,1):
        x = s*18-2
        p.face('feca60',(x-9,412-s*3,78),(x,406,79),(x+9,412+s*3,78),(x,414,78))
    for i in range(3):
        y = 395-11*i
        p.face(['483031','39272a','302328'][i],(-40+i*4,y-13,78),(0,y-6,91),
               (38-i*4,y-13,78),(37-i*4,y-1,78),(0,y+6,92),(-40+i*4,y-1,78))
    for z,r,color in [(81,15,'7b4628'),(86,12,GOLD),(90,7,'8e361f')]:
        p.rod((0,314,z-5),(0,314,z),r,color,8,bottom=False)


def robber():
    p = Part()
    # Chamfered setting and individual paving stones.
    p.loft([[(u-24,y,v+20) for u,v in rect(w,d,32)]
            for y,w,d in [(0,212,121),(8,221,135),(20,212,130)]],['564e49','877768'])
    for i,x in enumerate((-97,-29,38)):
        for s in (-1,1):
            p.box(x,20+s*29,65 if i==1 else 59,55,19,27,('ad9d84','96897b','bcaa90')[i],12,bottom=False)
    for s in (-1,1):
        x = 30*s
        p.lathe(x,22,[(32,20),(71,23),(79,26),(91,22),(144,21)],
                ['482c23','925331',BARK,'352730'],7)
        p.loft([[(x+u+s*v*.13,y,38+v) for u,v in rect(w,d,14)]
                for y,w,d in [(26,45,84),(37,49,88),(55,42,71)]],['2f2322','653523'],bottom=False)
    p.lathe(0,26,[(93,50),(156,46),(203,37),(298,50),(353,34)],
            ['453136','804834','563428','302125'],10)
    p.loft([[(63*u,y,22+54*v) for u,v in circle(14)] for y in (188,212)],
           '48261b',bottom=False,top=False)
    p.box(7,77,31,7,188,211,GOLD)
    p.box(7,81,21,4,193,206,BARK)
    p.loft([[(u+44,y,v+58) for u,v in rect(w,d,6)]
            for y,w,d in [(146,32,19),(154,44,35),(194,43,32),(208,29,16)]],
           ['64371d','9b5430','ce8144'])
    p.box(44,75,29,7,176,197,'bc6e36',4)
    p.rod((44,184,78),(44,184,83),4,GOLD)
    cloak(p)
    # Bent sleeves, gauntlets and fingers, one hand braced against the staff.
    for a,b,c in [((-53,307,19),(-79,239,21),(-107,262,54)),
                  ((54,304,18),(70,240,15),(56,218,64))]:
        p.rod(a,b,24,'4a372e',8)
        p.rod(b,c,21,'76422c',8)
        p.rod(c,tuple(x+(y-x)*.23 for x,y in zip(c,b)),22,'b37039',8)
        x,y,z = c
        p.lathe(x,z,[(y-17,11),(y-11,17),(y+12,16),(y+18,9)],'603622',7)
        for j in (-1,0,1):
            p.beam((x-10,y+j*8,z+13),(x+9,y+j*8,z+13),7,'a76035')
    path = [(-110,19,29),(-108,102,32),(-117,167,43),(-106,263,54),
            (-119,326,49),(-110,366,47),(-122,388,48),(-146,384,50),(-152,365,50)]
    for i,(a,b) in enumerate(zip(path,path[1:])):
        p.rod(a,b,8+i//3,'855035' if i%2 else '70402a',7)
    for y in (303,310,317):
        p.lathe(-116,50,[(y,11),(y+5,11)],ROPE,7,bottom=False)
    # A caged amber lantern swings from the crook.
    x,z = -144,49
    p.beam((-148,370,50),(x,333,z),4,BARK)
    p.lathe(x,z,[(269,15),(276,23),(282,23),(284,17),(319,17),(321,24),(327,23),(341,6)],
            ['995624',GOLD,BARK,'ffb21d','864822',GOLD,'b56a29'],8)
    for a,b in circle(4,pi/4):
        p.box(x+a*18,z+b*18,4,4,281,321,'75472b')
    return p


def ports():
    records = []
    for kind in ('any','wood','brick','sheep','wheat','ore','ship'):
        p,g = Part(),Part()
        hull(p,kind)
        if kind in ('ship','any'):
            vessel(p,g,kind=='any')
        elif kind in ('wood','ore'):
            crane(p,kind=='ore')
        elif kind=='brick':
            kiln(p)
        else:
            trading_shed(p,kind=='sheep')
        parts = dict(static=p)
        if g.faces:
            parts.update(windows=g)
        if kind=='ship':
            xs = [pt[0] for f in p.faces for pt in f]
            mid = (min(xs)+max(xs))/2
            for part in parts.values():
                part.faces = [[(x-mid,y,z) for x,y,z in face] for face in part.faces]
            record = export(PORTS,'merchant_ship',parts,(600,850,40000),forward=[1,0,0])
        else:
            record = export(PORTS,'port_'+kind,parts,(900,1550,68000),forward=[1,0,0],placement_y=.02)
            lo,hi = record['bounds_min_xyz'],record['bounds_max_xyz']
            assert lo[0]>=-.29 and hi[0]<=.29 and lo[2]>=-.43 and hi[2]<=.43
            assert 0<=lo[1]<=.015 and hi[1]<=.402
        records.append(record)
    p = Part()
    blades(p)
    radius = max(hypot(x,y) for face in p.faces for x,y,z in face)/1000
    records.append(export(PORTS,'windmill_blades',dict(static=p),(200,350,18000),
                          rotation_axis=[0,0,1],radius=radius,
                          placement='Translate to the readableHeight-adjusted windmill anchor. Apply yaw about +Y, spin about local +Z.'))
    manifest(PORTS,__file__,records,480000)


if __name__ == '__main__':
    ports()
    record = export(ROBBER,'hooded',dict(static=robber()),(1800,2300,85000),single=True)
    lo,hi = record['bounds_min_xyz'],record['bounds_max_xyz']
    assert lo[1]==0 and abs(hi[1]-.51875)<.0006
    assert -.17<lo[0]<hi[0]<.095 and -.055<lo[2]<hi[2]<.10
    manifest(ROBBER,__file__,record,85000)
