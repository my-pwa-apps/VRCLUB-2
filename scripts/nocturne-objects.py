"""Generate five original props. Blender 4.3, factory startup, no input assets."""
from pathlib import Path
from math import cos, sin, pi, tau, exp
import bpy
import bmesh

out = Path('js/models/nocturne')
library = Path('design/webxr/nocturne')
for folder in (out, library):
    folder.mkdir(exist_ok=True, parents=True)

ink = (.006,.008,.013)
rubber = (.018,.022,.028)
slate = (.048,.058,.075)
steel = (.112,.139,.174)
copper = (.64,.254,.085)
brass = (.93,.57,.23)
ice = (.05,.86,1)
bone = (.84,.9,.98)
red = (1,.055,.025)
verts, faces, colors, smooth = [], [], [], []


def tone(c, f):
    return tuple(min(1,a*f) for a in c)


def add(points, polys, tint, soft=False):
    offset = len(verts)
    verts.extend(points)
    colors.extend(tint if isinstance(tint,list) else [tint]*len(points))
    faces.extend(tuple(offset+i for i in p) for p in polys)
    smooth.extend([soft]*len(polys))


def box(x,y,z,w,d,h,c,r=0,n=2,angle=0):
    # Screen-printed markings are single quads flush with the controls.
    if h <= .001 and z >= .095 and not r:
        add([(x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z+h/2)
             for u,v in [(-w/2,-d/2),(w/2,-d/2),(w/2,d/2),(-w/2,d/2)]],[(0,1,2,3)],c)
        return
    bm = bmesh.new()
    bmesh.ops.create_cube(bm,size=1)
    for v in bm.verts:
        v.co.x *= w
        v.co.y *= d
        v.co.z *= h
    if r:
        bmesh.ops.bevel(bm,geom=list(bm.edges),offset=min(r,.49*min(w,d,h)),segments=n,profile=.5,affect='EDGES')
    cushion = w == .826
    if cushion:
        bmesh.ops.triangulate(bm,faces=list(bm.faces))
        bmesh.ops.subdivide_edges(bm,edges=list(bm.edges),cuts=1,use_grid_fill=True)
    bm.verts.index_update()
    points = [(x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z+a) for u,v,a in (p.co for p in bm.verts)]
    if cushion:
        for i,(px,py,pz) in enumerate(points):
            u,v=(px-x)/w*2,(py-y)/d*2
            fold=.006*sin(58*u+5*v)*exp(-((abs(v)-.85)/.115)**2)
            if pz>z:
                points[i]=(px,py,pz+.019*(1-u*u)*(1-v*v)+fold)
    add(points,[tuple(v.index for v in f.verts) for f in bm.faces],c,cushion)
    bm.free()


def lathe(x,y,z,profile,front=False,n=40):
    # Profile runs from the outer rim towards the centre of the driver.
    pts, polys, shades = [], [], []
    for j,(radius,height,tint) in enumerate(profile):
        for i in range(n):
            u,v = radius*cos(tau*i/n),radius*sin(tau*i/n)
            pts.append((x+u,y-height,z+v) if front else (x+u,y+v,z+height))
            shades.append(tint)
            if j:
                a,b=(j-1)*n+i,(j-1)*n+(i+1)%n
                polys.append((a,b,b+n,a+n))
    if profile[-1][0]:
        polys.append(tuple(range(len(pts)-n,len(pts))))
    add(pts,polys,shades,True)


def button(x,y,z,r,h,c,front=False,n=16):
    lathe(x,y,z,[(r,0,tone(c,.4)),(r,h*.8,c),(.87*r,h,c),(.72*r,h,c)],front,n)


def cone(x,y,z,r):
    profile=[(1,0,ink),(.997,.04,steel),(.966,.06,copper),(.94,.06,brass),(.931,.038,ink),
             (.89,.034,slate),(.87,.014,ink),(.825,.075,rubber),(.765,.078,slate),(.71,.02,ink),
             (.65,.012,steel),(.38,.001,slate),(.32,.008,ink),(.29,.036,copper),(.25,.075,copper),
             (.19,.109,brass),(.1,.127,copper),(.025,.132,copper)]
    lathe(x,y,z,[(a*r,b*r,c) for a,b,c in profile],True,32 if r==.124 else 48)
    for i in range(6):
        a=tau*i/6
        button(x+.9*r*cos(a),y-.034*r,z+.9*r*sin(a),.024*r,.012*r,ink,True,6)


def monitor():
    box(0,.005,.15,.197,.238,.3,slate,.018,4)
    box(0,-.108,.15,.181,.022,.284,rubber,.01,3)
    cone(0,-.119,.102,.079)
    lathe(0,-.119,.231,[(.052,0,ink),(.05,.003,steel),(.049,.004,slate),(.026,.001,ink),
                         (.021,.002,copper),(.019,.004,brass),(.017,.001,ink),(.011,.009,steel),(.003,.011,bone)],True)
    box(0,-.12,.016,.029,.003,.002,ice)
    box(0,.124,.084,.085,.006,.097,ink,.002)
    for s in (-1,1):
        box(.098*s,.012,.15,.003,.007,.264,copper,.001)


def array():
    for k in range(3):
        z=.245+.48*k
        box(0,0,z,.65,.55,.47,slate,.024)
        box(0,-.267,z,.62,.06,.445,ink,.018)
        for s in (-1,1):
            cone(.177*s,-.297,z,.124)
            box(s*.32,0,z,.02,.312,.27,rubber,.009)
            box(s*.33,0,z,.006,.179,.07,ink,.002)
            for y in (-.21,.21):
                box(s*.327,y,z,.02,.054,.4,steel,.008)
                for off in (-.158,.158):
                    box(s*.34,y,z+off,.01,.024,.024,copper,.004)
        for i in range(12):
            box(0,-.309,z+.023*(i-5.5),.084,.03,.008,steel)
        for s in (-1,1):
            box(.051*s,-.307,z,.007,.032,.29,copper,.002)
            for i in range(5):
                box(0,-.302,z+s*(.162+i*.012),.56,.014,.006,slate)
        box(0,-.323,z-.16,.053,.005,.008,brass)
    speaker_detail("array")
    touring("array")
    # The rig and its hanging sub use local -Z as the main speaker axis in glTF.
    verts[:]=[(-x,-y,z) for x,y,z in verts]


def sub():
    box(0,0,.312,1.2,.72,.624,slate,.032,3)
    box(0,-.36,.312,1.156,.04,.579,ink,.019)
    for s in (-1,1):
        cone(.304*s,-.38,.312,.242)
        for j in range(2):
            box(.6*s,.18*(2*j-1),.312,.012,.18,.112,ink,.005)
            box(.61*s,.18*(2*j-1),.312,.019,.19,.021,steel,.006)
        for i in range(7):
            box(.304*s,-.417,.312+.062*(i-3),.525,.014,.007,slate)
        for z in (.057,.567):
            box(.304*s,-.39,z,.503,.023,.011,copper,.004)
    for i in range(14):
        box(0,-.395,.312+.034*(i-6.5),.077,.033,.011,steel)
    box(0,-.415,.312,.064,.014,.066,copper,.006)
    for i in range(3):
        box((i-1)*.014,-.425,.312,.007,.008,.02+.014*(i%2),ink)


def deck():
    box(0,0,.043,1.02,.52,.086,ink,.018,3)
    for s in (-1,1):
        x=.338*s
        box(x,0,.085,.322,.506,.02,slate,.008)
        box(.505*s,0,.066,.01,.459,.038,copper,.004)
        box(x,.172,.097,.238,.137,.012,ink,.005)
        # Dual spectral readouts, beat markers and playhead.
        for j in range(60):
            a=x+(j-29.5)*.0036
            box(a,.184,.104,.0028,.006+.048*abs(sin(.3*j+s)*cos(j*1.52)),.002,ice if j<30 else copper)
            box(a,.14,.104,.0028,.006+.022*abs(cos(.51*j)*sin(j*3.1)),.002,brass if j<30 else steel)
        box(x,.174,.106,.0015,.094,.001,bone)
        for j in range(10):
            box(x+(j-4.5)*.022,.222,.104,.014,.003,.002,steel if j%4 else ice)
        lathe(x,-.018,.095,[(.111,0,ink),(.109,.006,copper),(.107,.008,brass),(.105,.01,rubber),
              (.101,.02,steel),(.098,.022,bone),(.096,.022,slate),(.092,.022,ink),(.089,.023,steel),
              (.085,.023,rubber),(.055,.023,ink),(.05,.024,ice),(.048,.024,ink),(.023,.024,slate)],False,80)
        for i in range(48):
            a=tau*i/48
            box(x+.093*cos(a),-.018+.093*sin(a),.118,.004 if i%4 else .009,.002,.001,brass if i%4==0 else steel,angle=a)
        for j in range(2):
            for i in range(4):
                box(x+(i-1.5)*.039,-.214+j*.035,.1,.034,.027,.009,[ice,steel,red,brass][(i+j)%4],.003,1)
            button(x-.12,-.211+.05*j,.096,.019,.009,[ice,copper][j])
            button(x-.133,.159+.047*j,.096,.012,.02,steel)
        for a in (-.135,.135):
            box(x+a,-.02,.096,.005,.184,.003,ink)
            box(x+a,-.02+s*a*.32,.102,.024,.018,.012,bone,.003,1)
        for j in range(10):
            box(x+.124,-.101+.018*j,.096,.008,.001,.002,bone)
    box(0,0,.086,.341,.508,.022,rubber,.007)
    for i in range(6):
        x=(i-2.5)*.054
        for j in range(5):
            y=.197-j*.053
            button(x,y,.098,.015,.022,ink)
            button(x,y,.12,.014,.005,copper if j==0 else steel)
            box(x,y+.008,.126,.0025,.011,.002,bone)
        for j in range(13):
            box(x+.021,.012+j*.013,.098,.004,.009,.002,(ice if j<9 else brass if j<11 else red) if j<(9+i%5) else slate)
        box(x,-.126,.099,.006,.119,.003,ink)
        y=-.15+.032*sin(2*i)
        box(x,y,.107,.04,.019,.015,steel,.003,1)
        box(x,y,.115,.033,.003,.001,bone)
        box(x,-.049,.101,.027,.016,.006,copper if i%2 else ice)
    box(0,-.217,.1,.148,.005,.003,ink)
    box(.018,-.217,.107,.02,.033,.015,brass,.003)
    for side in (-1,1):
        box(side*.24,.26,.07,.042,.005,.031,steel,.002)


def roll(x,side,wine):
    # Gathered leather wrapped over the arm bolster, with a folded end cap.
    pts,polys,tints=[],[],[]
    n=36
    for j in range(24):
        t=j/23
        for i in range(n):
            a=tau*i/n
            r=.123+.008*cos(pi*t)+.0025*sin(9*a+sin(25*t))*exp(-t*7)
            pts.append((x+r*cos(a),-.417+.81*t,.704+r*sin(a)+.008*cos(6*t)))
            tints.append(tone(wine,.89+.18*sin(a)+.025*sin(34*t+4*a)))
            if j:
                k=(j-1)*n+i
                l=(j-1)*n+(i+1)%n
                polys.append((k,k+n,l+n,l))
    add(pts,polys,tints,True)
    lathe(x,-.415,.712,[(.131,0,wine),(.128,.013,wine),(.117,.022,tone(wine,1.3)),
          (.112,.024,tone(wine,.42)),(.107,.026,wine),(.09,.029,wine),
          (.068,.027,tone(wine,.81)),(.04,.023,wine),(.015,.021,wine)],True,40)
    for i in range(17):
        a=tau*i/17
        button(x+.095*cos(a),-.444,.712+.095*sin(a),.0052,.0038,brass,True,8)
    for k in range(2):
        for j in range(10):
            button(x+side*(.053-.106*k),-.448,.268+.033*j,.0047,.004,brass,True,7)


def rear_panel(x,y,z,scale):
    # Audio sockets, strain-relief plate and cooling fins, facing away from the floor.
    box(x,y,z,.225*scale,.014*scale,.16*scale,ink,.006*scale)
    for i in range(6):
        box(x,y+.008*scale,z+(.021+.009*i)*scale,.172*scale,.004*scale,.004*scale,steel)
    start=len(verts)
    for side in (-1,1):
        lathe(.054*scale*side,-.009*scale,-.026*scale,
              [(.034*scale,0,steel),(.031*scale,.011*scale,steel),
               (.026*scale,.011*scale,rubber),(.022*scale,.004*scale,ink)],True,16)
        for i in range(3):
            a=i*tau/3
            button((.054*side+.012*cos(a))*scale,-.016*scale,(-.026+.012*sin(a))*scale,
                   .0035*scale,.003*scale,brass,True,6)
    verts[start:]=[(x-u,y-v,z+w) for u,v,w in verts[start:]]


def touring(name):
    if name=='monitor':
        rear_panel(0,.127,.09,.55)
        for side in (-1,1):
            box(side*.052,0,.005,.044,.185,.011,ink,.005)
    elif name=='array':
        for k in range(3):
            z=.245+.48*k
            rear_panel(0,.278,z,1.15)
            for s in (-1,1):
                for i in range(6):
                    box(.334*s,0,z+.086+.012*i,.009,.17,.005,ink)
                box(.333*s,0,z,.011,.158,.024,steel,.004)
                for off in (-.208,.208):
                    box(s*.337,off,z,.008,.03,.225,ink)
        for s in (-1,1):
            box(s*.322,0,.724,.025,.528,.024,rubber,.005)
    elif name=='sub':
        rear_panel(0,.361,.31,1.55)
        for s in (-1,1):
            for t in (-1,1):
                for h in (.036,.588):
                    box(.566*s,.311*t,h,.077,.102,.069,rubber,.011)
                for h in (.19,.435):
                    box(.6*s,.182*t,h,.009,.121,.043,ink,.004)
            for h in (.126,.498):
                box(.45*s,.363,h,.185,.013,.067,ink,.006)


def rear_deck():
    for s in (-1,1):
        for i in range(5):
            x=s*(.038+i*.038)
            start=len(verts)
            lathe(0,0,0,[(.014,0,rubber),(.013,.006,steel),(.011,.009,steel),
                           (.009,.009,copper),(.007,.005,ink)],True,14)
            verts[start:]=[(x-u,.26-v,.047+w) for u,v,w in verts[start:]]
        for k in range(24):
            box(s*(.29+k*.008),.261,.047,.003,.003,.046,slate)
        for i in range(4):
            x=(.203+.087*i)*s
            for y in (-.238,.238):
                button(x,y,.095,.003,.0015,ink,False,8)
        for i in range(4):
            for j in range(2):
                x=.338*s+(i-1.5)*.039
                y=-.214+j*.035
                box(x,y,.1046,.026,.018,.0007,rubber,.0003,1)
                box(x,y,.1052,.009,.0015,.0006,ice if not j else brass)


def pillow(side):
    # A compressed knife-edge cushion with a piped perimeter and biased corner folds.
    from mathutils import Euler, Vector
    tilt=Euler((-.21,.19*side,-.93*side)).to_matrix()
    pts,quads,shades=[],[],[]
    n=14
    for layer in (-1,1):
        for j in range(n+1):
            for i in range(n+1):
                u,v=2*i/n-1,2*j/n-1
                bulge=((1-u*u)*(1-v*v))**.45
                wrinkles=(sin(22*u+7*v)+.55*cos(19*v+8*u))*(1-bulge)**3
                p=Vector((.174*u*(.944+.056*v*v),
                          layer*(.004+.081*bulge+.008*wrinkles*bulge),
                          .198*v*(.945+.055*u*u)))
                p=tilt@p+Vector((side*.704,-.037,.585+.016*side))
                pts.append(tuple(p))
                c=(.034,.112,.117) if side>0 else (.103,.044,.024)
                shades.append(tone(c,.56+.52*bulge+.22*wrinkles))
                if i and j:
                    t=len(pts)-1
                    face=(t-n-2,t-n-1,t,t-1)
                    quads.append(face if layer<0 else face[::-1])
    stride=(n+1)**2
    border=[*range(n),*[n+i*(n+1) for i in range(n)],
            *[stride-i-1 for i in range(n)],*[(n-i)*(n+1) for i in range(n)]]
    for i,k in enumerate(border):
        l=border[(i+1)%len(border)]
        quads.append((k,k+stride,l+stride,l))
        shades[k]=shades[k+stride]=(.18,.099,.042)
    add(pts,quads,shades,True)


def sofa():
    wine=(.169,.027,.014)
    piping=(.26,.072,.022)
    for s in (-1,1):
        for y in (-.35,.35):
            box(.92*s,y,.064,.081,.081,.127,ink,.011)
            box(.92*s,y,.026,.084,.084,.042,copper,.006)
    box(0,0,.176,2.064,.867,.177,wine,.055,4)
    box(0,-.432,.139,1.99,.008,.008,copper)
    box(0,.335,.54,2.084,.227,.645,wine,.109,6)
    for s in (-1,1):
        x=.416*s
        box(x,-.087,.317,.826,.708,.166,tone(wine,1.13),.082,6)
        box(x,-.44,.321,.706,.009,.009,piping,.004)
        box(.937*s,-.02,.46,.226,.854,.599,wine,.109,6)
        roll(.92*s,s,wine)
        pillow(s)
        for i in range(38):
            box(x+(i-18.5)*.018,-.441,.335,.01,.002,.0016,(.68,.37,.18))
        for j in range(2):
            box(x,-.439,.315+.018*j,.714,.006,.004,piping,.0015)
        for i in range(20):
            button(s*(.025+i*.05),-.434,.178,.004,.004,brass,True,6)
    # Continuous diamond tufting: intersecting diagonal seams with pinched wells.
    pts,quads,shades=[],[],[]
    nx,nz=112,32
    for j in range(nz+1):
        for i in range(nx+1):
            u,v=i/nx,j/nz
            a,b=7*u+2*v,7*u-2*v
            f=(sin(pi*a)**2*sin(pi*b)**2+.004)**.29
            f+=.048*sin(65*u+19*v)*sin(21*v)*f
            pts.append(((u-.5)*1.69,.186-.059*f+.015*v,.365+.45*v))
            shades.append(tone(wine,.36+.91*f))
            if i and j:
                t=j*(nx+1)+i
                quads.append((t-nx-2,t-nx-1,t,t-1))
    add(pts,quads,shades,True)
    for j in range(1,4):
        for i in range(1 if j%2 else 2,14,2):
            button((i/14-.5)*1.69,.186+.015*j/4,.365+.45*j/4,.016,.026,brass,True,12)


# Hand-drawn 5x7 dot lettering for the instrument panels, no font dependency.
glyph = dict(zip('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-/', (
    '0E11111F111111','1E11111E11111E','0F10101010100F','1E11111111111E','1F10101E10101F','1F10101E101010',
    '0F10101311110F','1111111F111111','0E04040404040E','0702020212120C','11121418141211','1010101010101F',
    '111B1515111111','11191513111111','0E11111111110E','1E11111E101010','0E11111115120D','1E11111E141211',
    '0F10100E01011E','1F040404040404','1111111111110E','11111111110A04','1111111515150A','11110A040A1111',
    '11110A04040404','1F01020408101F','0E11131519110E','040C040404040E','0E11010204081F','1E01010E01011E',
    '02060A121F0202','1F10101E01011E','0E10101E11110E','1F010204080808','0E11110E11110E','0E11110F01010E',
    '00000000000606','0000001F000000','01010204081010')))
labels = {}
grilles = set()


def plate(x,y,z,text,h,front=False,tint=bone):
    w = (len(text)*6+3)*h/11
    labels[len(faces)] = text
    add([(x+a*w/2,y if front else y+b*h/2,z+b*h/2 if front else z)
         for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]],[(0,1,2,3)],tint)


def grille(x,y,z,w,h):
    grilles.add(len(faces))
    add([(x+a*w/2,y,z+b*h/2) for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]],
        [(0,1,2,3)],steel)


def finish_map(geo,mat,paint,name):
    # Tile the upper half of the atlas per face. Reserve the rest for crisp
    # instrument lettering, serial plates and perforated steel.
    import numpy as np
    rng=np.random.default_rng(591)
    dim=512
    a=np.ones((dim,dim,4),dtype=np.float32)
    y,x=np.mgrid[0:256,0:512]
    grain=rng.normal(0,1,x.shape)
    if name=='sofa':
        # Cellular grain on rubbed leather, plus broader dye variation.
        u,v=x/7+grain*.08,y/7+grain*.08
        delta=rng.random((42,78,2))
        d1=d2=np.full(x.shape,100.)
        for i in (-1,0,1):
            for j in (-1,0,1):
                m,n=np.floor(u).astype(int)+i,np.floor(v).astype(int)+j
                q=delta[n,m]
                d=(u-m-q[:,:,0])**2+(v-n-q[:,:,1])**2
                d2=np.minimum(d2,np.maximum(d1,d))
                d1=np.minimum(d,d1)
        height=.84-.29*np.exp(-13*(d2-d1))+.075*grain+.023*np.sin(x*.063+np.cos(y*.11))+.026*np.cos(y*.13+x*.026)
    else:
        height=.85+.07*grain+.026*rng.normal(size=(256,1))
    a[256:,:,:3]=np.clip(height,.2,1)[:,:,None]
    a[:256,:,:3]=.015
    gy,gx=np.mgrid[0:96,0:512]
    dist=np.hypot((gx+4*(gy//8))%8-4,gy%8-4)
    a[:96,:,:3]=np.where(dist<3,.024,np.where(dist<3.6,.37,.72))[:,:,None]
    slots={}
    px,py=2,98
    for text in sorted(dict.fromkeys(labels.values()),key=len,reverse=True):
        width=2*(len(text)*6+3)
        if px+width>510:
            px,py=2,py+24
        assert py+22<256
        slots[text]=[(px,py),(px+width,py),(px+width,py+22),(px,py+22)]
        for idx,char in enumerate(text):
            if char==' ':
                continue
            for row,byte in enumerate(bytes.fromhex(glyph[char])):
                for col in range(5):
                    if byte & (16>>col):
                        xx,yy=px+4+idx*12+col*2,py+4+(6-row)*2
                        a[yy:yy+2,xx:xx+2,:3]=1
        px+=width+3
    # RGB packing follows glTF. G controls microsurface roughness, B metalness.
    # Per-corner UVs select a finish without creating extra materials or draws.
    orm=np.ones_like(a)
    orm[:,:,1:3]=(.59,0)
    emission=np.zeros_like(a)
    emission[:,:,3]=1
    if name=='sofa':
        a[:256]=a[256:][::-1]
        orm[:,:,1]=np.clip(.53+.33*(a[:,:,0]-.75),.42,.70)
    else:
        for i,(rough,metal) in enumerate(((.46,.12),(.72,.02),(.29,.83))):
            start=256+84*i
            orm[start:start+84,:,1]=np.clip(rough+.19*(a[start:start+84,:,0]-.75),.25,.78)
            orm[start:start+84,:,2]=metal
        # Reserve small swatches for LEDs, distinct from printed markings.
        assert py+22<=240
        for i,c in enumerate((ice,copper,red,brass)):
            sl=np.s_[240:256,i*64:i*64+64,:3]
            emission[sl]=np.array(c)*(.62 if i==0 else .44)
            a[sl]=.95
        orm[:96,:,1]=.61
        orm[:96,:,2]=.44

    uv=geo.uv_layers.new(name='Surface')
    for f in geo.polygons:
        axis=max(range(3),key=lambda j:abs(f.normal[j]))
        color=colors[f.vertices[0]]
        metal=color in (copper,brass,steel) or (color[0]>.25 and color[1]>.11 and color[2]<.2)
        band=2 if metal else 1 if color in (rubber,ink) else 0
        led=None
        if name=='deck' and color in (ice,copper,red,brass) and f.normal.z>.75:
            x,y,z=f.center
            if (abs(x)>.2 and (.112<y<.238 and abs(z-.105)<.002 or y<-.152 or color==ice)) or (
                    abs(x)<.17 and (abs(z-.099)<.001 or abs(z-.104)<.001)):
                led=(ice,copper,red,brass).index(color)
        if name=='monitor' and color==ice:
            led=0
        j=1 if axis==2 else 2
        span=max(.0001,max(abs(geo.vertices[i].co[j]-f.center[j]) for i in f.vertices))
        for k,idx in enumerate(f.loop_indices):
            xyz=geo.vertices[geo.loops[idx].vertex_index].co
            if f.index in labels:
                u,v=slots[labels[f.index]][k]
            elif f.index in grilles:
                u,v=[(0,2),(512,2),(512,93),(0,93)][k]
            elif led is not None:
                u,v=32+64*led+9*cos(tau*k/len(f.vertices)),248+4*sin(tau*k/len(f.vertices))
            else:
                u=xyz[1 if axis==0 else 0]*1650
                t=xyz[j]
                if name=='sofa':
                    v=t*1650
                else:
                    v=298+84*band+(t-f.center[j])*min(1250,35/span)
            uv.data[idx].uv=(u/dim,v/dim)

    nodes,links=mat.node_tree.nodes,mat.node_tree.links
    bsdf=nodes.get('Principled BSDF')
    def bitmap(suffix,pixels,y,linear=True):
        image=bpy.data.images.new(name+' '+suffix,width=dim,height=dim,alpha=False)
        if linear:
            image.colorspace_settings.name='Non-Color'
        image.pixels.foreach_set(pixels.astype('float32').ravel())
        image.file_format='PNG'
        image.pack()
        node=nodes.new('ShaderNodeTexImage')
        node.image=image
        node.location=(-990,y)
        return node.outputs[0]

    split=nodes.new('ShaderNodeSeparateColor')
    split.location=(-480,-310)
    links.new(bitmap('metal roughness',orm,-380),split.inputs[0])
    links.new(split.outputs[1],bsdf.inputs['Roughness'])
    links.new(split.outputs[2],bsdf.inputs['Metallic'])
    # Shallow textile pores, machined surfaces and recessed grille perforations.
    relief=a[:,:,0].copy()
    if name!='sofa':
        relief[96:256]=.78
        relief[256:]*=.38
    dv,du=np.gradient(relief)
    normal=np.ones_like(a)
    power=1.16 if name=='sofa' else .78
    normal[:,:,0]=-du*power
    normal[:,:,1]=-dv*power
    xyz=normal[:,:,:3]
    xyz[:]=.5+.5*xyz/np.linalg.norm(xyz,axis=2,keepdims=True)
    bump=nodes.new('ShaderNodeNormalMap')
    bump.location=(-480,-640)
    links.new(bitmap('micro relief',normal,-710),bump.inputs['Color'])
    links.new(bump.outputs[0],bsdf.inputs['Normal'])
    if name in ('deck','monitor'):
        links.new(bitmap('LEDs',emission,-1040,False),bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value=1
    mix=nodes.new('ShaderNodeMixRGB')
    mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    mix.location=(-340,120)
    paint.location=(-850,220)
    links.new(bitmap('finish',a,-50,False),mix.inputs[1])
    links.new(paint.outputs[0],mix.inputs[2])
    return mix.outputs[0]


def bake_shading(geo,name):
    # Short contact rays only, so the venue's moving light remains independent.
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    tree=BVHTree.FromPolygons(verts,faces)
    reach={'sofa':.11,'deck':.033,'monitor':.045}.get(name,.085)
    rays=[Vector((cos(i*2.4),sin(i*2.4),.45+i*.14)).normalized() for i in range(10)]
    for vertex,cell,c in zip(geo.vertices,geo.color_attributes['Finish'].data,colors):
        if c in (ice,red,bone) or vertex.normal.length<.1:
            continue
        rot=vertex.normal.to_track_quat('Z','Y')
        origin=vertex.co+vertex.normal*reach*.012
        occ=0
        for ray in rays:
            distance=tree.ray_cast(origin,rot@ray,reach)[3]
            if distance is not None:
                occ+=(1-distance/reach)**2
        factor=1-.80*occ/len(rays)
        if name=='sofa':
            factor*=.55+.45*min(1,max(0,vertex.co.z/.3))
        cell.color=(*tone(c,factor),1)


def fasteners(x,y,z,w,h,r):
    for sx in (-1,1):
        for sz in (-1,1):
            a,b=x+sx*w/2,z+sz*h/2
            button(a,y,b,r,.32*r,steel,True,10)
            button(a,y-.32*r,b,.46*r,.05*r,ink,True,6)


def console_detail():
    plate(0,.239,.0973,'N O C T U R N E    /    MX 6',.015)
    for i in range(6):
        x=(i-2.5)*.054
        plate(x,-.073,.0974,'CH 0'+str(i+1),.008)
        for j in range(5):
            y=.197-j*.053
            for k in range(11):
                a=tau*(.63-k*.076)
                box(x+.019*cos(a),y+.019*sin(a),.0974,.0025,.001,.0005,bone if k%5==0 else steel,angle=a)
        for j in range(10):
            box(x-.011,-.085-.01*j,.0974,.008 if j%3==0 else .004,.00075,.0006,steel)
    for s in (-1,1):
        x=.338*s
        plate(x,.241,.104,'A   /   128.0 BPM     03.42' if s<0 else 'B   /   128.0 BPM     05.18',.012,False,ice)
        plate(x,-.018,.12,'A / 01' if s<0 else 'B / 02',.018)
        plate(x,-.147,.0956,'CUE    LOOP    ROLL    FX',.009)
        plate(x-.12,-.211,.1056,'PLAY',.01)
        plate(x-.12,-.161,.1056,'CUE',.01)
        plate(x+.114,-.143,.0956,'TEMPO',.008)
        plate(x+.11,-.198,.0956,'SYNC',.01,False,ice)
        for j in range(26):
            box(x+.11,-.068+.006*j,.096,.008 if j%5==0 else .004,.0008,.0006,bone)
        for j in range(3):
            button(x+.132,.129+j*.043,.096,.013,.012,rubber)
            box(x+.132,.129+j*.043,.109,.002,.013,.002,brass)
        for i in range(48):
            a=tau*i/48
            box(x+.103*cos(a),-.018+.103*sin(a),.111,.004,.002,.007,steel if i%2 else ink,angle=a)
        for i in range(3):
            button(s*(.097+.024*i),-.217,.097,.009,.006,[ice,red,steel][i])
        for i in range(7):
            box(x+.095,-.144-.012*i,.096,.014,.003,.001,steel)
    plate(0,-.243,.0976,'CROSSFADER',.007)
    grille(0,-.2603,.043,.31,.043)
    for s in (-1,1):
        plate(.33*s,-.2605,.044,'N O C T U R N E',.023,True)
        fasteners(.33*s,-.2604,.044,.28,.044,.003)


def speaker_detail(name):
    if name=='monitor':
        fasteners(0,-.119,.15,.15,.254,.0036)
        plate(0,-.120,.189,'N / 6',.009,True,brass)
        for s in (-1,1):
            for i in range(9):
                box(.098*s,-.078+.007*i,.15,.002,.003,.247,ink)
        for i in range(4):
            box(0,.123,.19+i*.012,.102,.008,.006,ink)
    elif name=='array':
        for k in range(3):
            z=.245+.48*k
            fasteners(0,-.299,z,.582,.393,.008)
            for s in (-1,1):
                grille(0,-.302,z+.171*s,.551,.072)
            plate(0,-.329,z-.161,'NX / 12',.018,True,brass)
    elif name=='sub':
        fasteners(0,-.384,.312,1.103,.53,.012)
        for s in (-1,1):
            for j in range(5):
                box(s*.586,0,.312+(j-2)*.103,.046,.68,.014,rubber,.005)
            grille(s*.303,-.392,.057,.43,.037)
            grille(s*.303,-.392,.567,.43,.037)
            for i in range(20):
                a=tau*i/20
                button(.304*s+.232*cos(a),-.396,.312+.232*sin(a),.003,.003,steel,True,6)
        plate(0,-.415,.234,'LOW / 18',.017,True,brass)


def save(name,build):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    for buf in (verts,faces,colors,smooth):
        buf.clear()
    labels.clear()
    grilles.clear()
    build()
    if name=='deck':
        console_detail()
        rear_deck()
    if name in ('monitor','sub'):
        speaker_detail(name)
        touring(name)
    geo=bpy.data.meshes.new(name)
    geo.from_pydata(verts,[],faces)
    geo.update()
    geo.polygons.foreach_set('use_smooth',smooth)
    tint=geo.color_attributes.new(name='Finish',type='BYTE_COLOR',domain='POINT')
    for cell,color in zip(tint.data,colors):
        cell.color=(*color,1)
    mat=bpy.data.materials.new('Nocturne '+name)
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=.57 if name=='sofa' else .37
    shader.inputs['Metallic'].default_value=0 if name=='sofa' else .33
    paint=mat.node_tree.nodes.new('ShaderNodeVertexColor')
    paint.layer_name='Finish'
    paint.location=(-520,210)
    mat.node_tree.links.new(finish_map(geo,mat,paint,name),shader.inputs['Base Color'])
    bake_shading(geo,name)
    geo.materials.append(mat)
    obj=bpy.data.objects.new('console_final' if name=='deck' else name,geo)
    bpy.context.collection.objects.link(obj)
    triangulate=obj.modifiers.new('Triangulate end caps','TRIANGULATE')
    triangulate.min_vertices=5
    bpy.context.scene['WebXR']='nocturne/'+name+'.glb'
    bpy.ops.wm.save_as_mainfile(filepath=str((library/(name+'.blend')).resolve()),compress=True)
    bpy.ops.export_scene.gltf(filepath=str((out/(name+'.glb')).resolve()),export_format='GLB',export_animations=False,export_apply=True,export_tangents=True,export_vertex_color='ACTIVE',export_all_vertex_colors=False)


for name,build in [('deck',deck),('monitor',monitor),('array',array),('sub',sub),('sofa',sofa)]:
    import sys
    if '--' not in sys.argv or name in sys.argv[sys.argv.index('--')+1:]:
        save(name,build)

# Keep the deployment manifest in sync without treating a licensed work as input.
import hashlib
import json

manifest = library.parent / 'models.json'
if manifest.exists():
    records = json.loads(manifest.read_text())
    for name in ('deck','monitor','array','sub','sofa'):
        records['nocturne/'+name+'.glb'] = {
            'source':'scripts/nocturne-objects.py',
            'output':hashlib.sha256((out/(name+'.glb')).read_bytes()).hexdigest()
        }
    manifest.write_text(json.dumps(records,indent=2,sort_keys=True)+'\n')
