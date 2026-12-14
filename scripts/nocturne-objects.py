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


# All dimensions in metres. Front faces -Y in Blender, +Z in the glTF.
charcoal=(.024,.029,.035)
green=(.1,.98,.28)
displays={}
sections=[]


def fit(start,width,depth,height,x=0):
    points=verts[start:]
    bounds=[(min(v),max(v)) for v in zip(*points)]
    factors=[size/(hi-lo) for size,(lo,hi) in zip((width,depth,height),bounds)]
    origins=[x-width/2,-depth/2,0]
    verts[start:]=[tuple(o+(value-b[0])*scale for value,b,scale,o in zip(point,bounds,factors,origins))
                   for point in points]


def panel(x,y,z,w,h,track):
    displays[len(faces)]=track
    add([(x+i*w/2,y+j*h/2,z) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]],[(0,1,2,3)],bone)


def rotator(x,y,z,r,mark=bone,phase=0):
    lathe(x,y,z,[(r,0,ink),(r,.013,rubber),(.87*r,.017,steel),(.78*r,.017,charcoal)],False,10)
    box(x+.4*r*sin(phase),y+.4*r*cos(phase),z+.0174,.002,r,.0006,mark,angle=-phase)
    for k in range(7):
        a=(k-3)*.74
        box(x+1.29*r*sin(a),y+1.29*r*cos(a),z+.00035,.001,.0028,.0006,steel if k!=3 else bone,angle=-a)


def jack(x,y,z,r):
    start=len(verts)
    lathe(0,0,0,[(r,0,steel),(.98*r,.003,steel),(.76*r,.004,ink),(.44*r,.002,ink)],True,12)
    verts[start:]=[(x-u,y-v,z+w) for u,v,w in verts[start:]]


def base(x,width,depth):
    for sign in (-1,1):
        for end in (-1,1):
            button(x+sign*(width/2-.034),end*(depth/2-.033),0,.024,.021,steel,False,12)
    box(x,0,.043,width-.006,depth-.008,.061,ink,.008)
    box(x,0,.074,width,depth,.016,charcoal,.005)
    for s in (-1,1):
        for k in range(10):
            box(x+s*(width/2-.002),.025+k*.012,.047,.003,.006,.034,rubber)
    plate(x,-depth/2-.0001,.047,'N O C T U R N E',.019,True)


def player(x,side):
    start=len(verts)
    base(x,.329,.453)
    # Tilt the display assembly together with its bezel and browse keys.
    pivot=len(verts)
    box(x,.143,.088,.251,.151,.012,ink,.004)
    panel(x,.145,.0943,.222,.114,side)
    plate(x,.21,.0944,'NOCTURNE  /  P3',.01)
    for k in range(7):
        box(x+(k-3)*.03,.078,.095,.023,.009,.003,slate)
    for i in range(pivot,len(verts)):
        u,v,w=verts[i]
        verts[i]=(u,v,w+.148*(v-.067))
    box(x,.147,.089,.242,.138,.014,rubber,.003)
    box(x,.2,.098,.244,.04,.019,rubber,.003)
    for k in range(5):
        for s in (-1,1):
            box(x+s*.145,.085+k*.022,.085,.023,.014,.006,slate)
    rotator(x+.145,.2,.082,.014,ice)
    box(x-.145,.201,.083,.019,.027,.003,ink)
    box(x-.145,.201,.085,.009,.018,.002,steel)
    # Hot cues, eight memory positions, and compact transport cluster.
    for i in range(8):
        u=x+(i-3.5)*.032
        box(u,.049,.085,.029,.016,.006,ink)
        box(u,.051,.0884,.022,.002,.0006,(ice,green,brass,red)[i%4])
        plate(u,.045,.0885,str(i+1),.006)
    for k in range(7):
        box(x+(k-3)*.034,.022,.085,.026,.012,.006,slate)
    for i in range(3):
        button(x-.144,.028-.024*i,.082,.008,.006,brass if i<2 else steel,False,10)
    # Raised knurled jog wheel with a recessed display and position ring.
    y=-.103
    lathe(x,y,.082,[(.108,0,ink),(.106,.003,steel),(.104,.005,rubber),(.099,.017,charcoal),
                     (.095,.024,ink),(.093,.025,steel),(.09,.025,rubber),(.058,.025,ink),
                     (.042,.025,charcoal),(.04,.025,steel),(.037,.025,ink)],False,64)
    for k in range(40):
        a=k*tau/40
        box(x+.101*cos(a),y+.101*sin(a),.094,.005,.009,.012,rubber,angle=a)
        box(x+.035*cos(a),y+.035*sin(a),.1074,.0016,.004,.0005,
            (red if side<0 else ice) if k<25+side*7 else slate,angle=a)
    plate(x,y,.1075,'A / 01' if side<0 else 'B / 02',.014)
    for k in range(2):
        cy=-.196+.051*k
        lathe(x-.136,cy,.082,[(.022,0,ink),(.021,.005,green if not k else brass),
            (.019,.006,green if not k else brass),(.018,.006,rubber),(.016,.008,slate)],False,28)
        plate(x-.136,cy,.0904,'PLAY' if not k else 'CUE',.009)
    for i in range(4):
        box(x-.136,-.045-i*.019,.085,.028,.012,.006,slate)
    for i in range(2):
        rotator(x+.135,.02-i*.036,.082,.012,ice)
    box(x+.137,-.132,.083,.006,.151,.002,ink)
    for j in range(21):
        box(x+.12,-.132+.007*(j-10),.0824,.007 if j%5 else .014,.001,.0006,steel if j%5 else bone)
    box(x+.137,-.132+.019*side,.091,.034,.02,.014,rubber,.002,1)
    box(x+.137,-.132+.019*side,.0982,.032,.002,.0004,bone)
    plate(x+.136,-.046,.0824,'TEMPO',.009)
    for i in range(6):
        jack(x+(i-2.5)*.035,.224,.046,.009)
    fit(start,.329,.453,.118,x)


def mixer():
    start=len(verts)
    base(0,.4074,.4583)
    plate(0,.215,.0824,'NOCTURNE  /  M4',.013)
    # Four mixer strips with gain, three EQ bands, filter, cue, metering and fader.
    for ch in range(4):
        x=(ch-1.5)*.049-.013
        box(x+.024,.015,.0823,.0008,.37,.0005,slate)
        plate(x,.191,.0824,'CH '+str(ch+1),.009)
        for k in range(5):
            y=.151-.042*k
            rotator(x,y,.082,.011 if k<4 else .013,brass if k==4 else bone,.6*sin(k*2+ch))
        for j in range(18):
            box(x+.019,.006+j*.009,.0825,.004,.005,.0007,
                (green if j<12 else brass if j<16 else red) if j<11+ch else slate)
        box(x,-.052,.085,.031,.015,.006,brass if ch%2 else slate)
        plate(x,-.052,.0884,'CUE',.009)
        box(x,-.122,.083,.006,.099,.002,ink)
        for j in range(11):
            box(x-.012,-.122+.009*j,.0825,.009 if j%5==0 else .004,.0008,.0006,steel)
        v=-.124+.03*cos(2*ch)
        box(x,v,.09,.033,.02,.014,rubber,.002,1)
        box(x,v,.0973,.032,.003,.0005,bone)
        box(x,-.183,.084,.022,.006,.004,slate)
    # Independent mic, headphone and beat effect sections.
    for i in range(8):
        rotator(-.17,.179-i*.049,.082,.011,ice if i==6 else bone)
    for i in range(6):
        for j in range(2):
            box(-.145+j*.016,.124-.024*i,.085,.013,.012,.006,ice if i==3 else slate)
    for x in (.094,.106):
        for j in range(27):
            box(x,.018+j*.006,.0824,.008,.004,.0005,green if j<16 else brass if j<22 else red)
    plate(.1,.197,.0824,'MASTER',.008)
    for i in range(4):
        rotator(.101,-.019-.048*i,.082,.012)
    for j in range(3):
        rotator(.136+.024*j,.17,.082,.009)
    box(.16,.095,.086,.073,.098,.008,ink,.003)
    panel(.16,.099,.0905,.068,.07,0)
    for i in range(5):
        for j in range(3):
            box(.135+.024*j,.027-i*.02,.085,.019,.011,.006,ice if i==1 else slate)
    for j in range(2):
        rotator(.161,-.088-.045*j,.082,.015)
    button(.161,-.187,.082,.02,.007,ice,False,24)
    plate(.161,-.187,.0895,'FX',.01)
    box(-.013,-.209,.083,.136,.005,.002,ink)
    box(-.009,-.209,.09,.016,.029,.014,rubber,.002,1)
    box(-.009,-.209,.0973,.003,.024,.0006,bone)
    for s in (-1,1):
        jack(.151*s,.226,.069,.014)
        for i in range(6):
            for z in (.035,.059):
                jack(s*(.012+i*.021),.226,z,.007)
    fit(start,.4074,.4583,.1079)


def deck():
    for name,build in [('Player A',lambda:player(-.3722,-1)),('Mixer',mixer),('Player B',lambda:player(.3722,1))]:
        start=len(verts)
        build()
        sections.append((name,start,len(verts)))


def monitor():
    # A softly radiused die-cast cabinet with a shallow waveguide and suspension feet.
    box(0,.009,.235,.286,.24,.425,charcoal,.064,7)
    for s in (-1,1):
        box(.062*s,0,.018,.042,.193,.036,rubber,.016,4)
        box(.062*s,-.011,.032,.053,.141,.032,ink,.015,3)
    lathe(0,-.111,.342,[(.089,0,charcoal),(.083,.005,charcoal),(.071,.011,slate),
          (.056,.012,slate),(.04,.01,charcoal),(.024,.004,rubber),(.017,.003,ink),
          (.014,.01,rubber),(.009,.014,slate),(.003,.016,steel)],True,48)
    lathe(0,-.111,.162,[(.113,0,charcoal),(.109,.006,ink),(.105,.012,slate),(.101,.013,rubber),
          (.099,.012,ink),(.096,.015,steel),(.094,.014,ink),(.087,.012,rubber),(.072,.009,charcoal),
          (.04,.005,ink),(.035,.013,rubber),(.02,.02,slate),(.005,.021,slate)],True,56)
    # Curved protective ribs follow the driver dome.
    for i in range(-19,20):
        x=i*.0046
        span=(.094**2-x*x)**.5
        for direction in (1,-1):
            u,v=(x,0) if direction==1 else (0,x)
            box(u,-.134,v+.162,.001 if direction==1 else 2*span,.001,
                2*span if direction==1 else .001,rubber)
    plate(0,-.112,.045,'NOCTURNE',.009,True)
    button(.061,-.113,.059,.003,.002,ice,True)
    rear_panel(0,.129,.143,.85)
    for i in range(13):
        box(.011*(i-6),.135,.3,.004,.012,.11,ink)
    fit(0,.286,.278,.452)


def array():
    # Four splayed, twin-bay enclosures. Rigging expects local -Z in glTF.
    for j in range(4):
        start=len(verts)
        z=.18+j*.366
        box(0,0,z,1.30,.365,.346,charcoal,.014)
        for side in (-1,1):
            x=.331*side
            box(x,-.18,z,.638,.019,.33,ink,.009)
            for k in range(4):
                grille(x,-.191,z+(k-1.5)*.076,.607,.076)
            for h in (-.153,.153):
                box(x,-.19,z+h,.614,.012,.006,rubber)
            for k in range(3):
                box(side*.656,(k-1)*.142,z,.017,.032,.31,steel,.004,1)
                for h in (-.13,.13):
                    box(side*.665,(k-1)*.142,z+h,.008,.019,.019,copper)
            box(side*.662,0,z,.016,.31,.022,ink)
            fasteners(x,-.194,z,.621,.313,.006)
        box(0,-.194,z,.025,.02,.34,rubber)
        plate(0,-.206,z-.092,'N / 12',.018,True,brass)
        rear_panel(0,.181,z,1)
        fit(start,1.338,.4,.354)
        angle=(j-1.5)*.044
        verts[start:]=[(x,y*cos(angle)-(v-.177)*sin(angle)+.008*(j-1.5)**2,
                         z+y*sin(angle)+(v-.177)*cos(angle)) for x,y,v in verts[start:]]
    verts[:]=[(-x,-y,z) for x,y,z in verts]


def sub():
    box(0,0,.275,1.34,.69,.55,charcoal,.016)
    box(0,-.342,.275,1.30,.02,.516,ink,.009)
    for s in (-1,1):
        x=.39*s
        for i in range(6):
            grille(x,-.356,.275+.08*(i-2.5),.501,.08)
        for edge in (-1,1):
            box(x+.253*edge,-.356,.275,.012,.018,.49,slate)
            for h in (.06,.49):
                box(.659*s,.3*edge,h,.029,.086,.092,rubber,.009)
            for h in (.15,.405):
                box(.67*s,.143*edge,h,.006,.095,.176,ink,.003)
                box(.678*s,.143*edge,h,.013,.023,.175,slate,.004)
        fasteners(x,-.361,.275,.501,.491,.007)
        box(.129*s,-.356,.275,.015,.024,.511,rubber)
        plate(x,-.361,.087,'NOCTURNE',.016,True,brass)
    # Black central reflex slot with internal splitters.
    for i in range(-4,5):
        box(.024*i,-.354,.275,.005,.016,.485,rubber)
    rear_panel(0,.347,.275,1.7)
    fit(0,1.34,.719,.55)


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
                c=(.46,.29,.135) if side>0 else (.29,.19,.105)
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
    wine=(.081,.136,.107)
    piping=(.103,.179,.126)
    for s in (-1,1):
        for y in (-.35,.35):
            lathe(.92*s,y,0,[(.033,0,ink),(.042,.014,copper),(.037,.028,ink),
                (.055,.058,(.1,.036,.014)),(.044,.094,rubber),(.047,.127,ink)],False,16)
    box(0,0,.176,2.064,.867,.177,wine,.055,4)
    box(0,-.432,.139,1.99,.008,.008,copper)
    box(0,.335,.54,2.084,.227,.645,wine,.109,6)
    box(0,.288,.804,1.874,.206,.164,wine,.081,6)
    box(0,.194,.829,1.71,.017,.013,piping,.005,2)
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
    nx,nz=104,32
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
    a[:96,:,:3]=np.where(dist<2.8,.042,np.where(dist<3.6,.44,.64))[:,:,None]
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
        for i,c in enumerate((ice,green,red,brass)):
            sl=np.s_[240:256,i*64:i*64+64,:3]
            emission[sl]=np.array(c)*(.62 if i==0 else .44)
            a[sl]=.95
        orm[:96,:,1]=.61
        orm[:96,:,2]=.44

    if name=='deck':
        # Two independent raster traces, a time ruler and a four-band FX readout.
        for region in range(3):
            start=region*170+2
            tile=a[2:94,start:start+166,:3]
            tile[:]=(.014,.019,.032)
            tile[::11,:]=(.025,.075,.105)
            tile[:,::12]=(.032,.068,.084)
            for i in range(4,162):
                if region<2:
                    v=abs(sin(i*.095+region)*cos(i*.54+region))
                    h=int(3+22*v+4*sin(1.7*i)**2)
                    tile[48-h:48+h,i]=(.08,.72,1.) if i<81 else (.99,.42,.045)
                    tile[48-h//3:48+h//3,i]=(.86,.95,1.)
                    tile[13:13+int(4+v*11),i]=(.54,.42,.9)
                else:
                    for k in range(4):
                        if i<60+31*k:
                            tile[17+16*k:26+16*k,i]=(.19,.62,.98) if i<94 else (.97,.54,.07)
            tile[6:85,82:84]=(.96,.11,.08)
            tile[84:87,6:98]=(.95,.83,.44)
            for j in range(12):
                tile[74:78,7+j*13:11+j*13]=(.77,.85,.93)
            emission[2:94,start:start+166,:3]=tile*.92
            orm[2:94,start:start+166,1:3]=(.26,0)
    uv=geo.uv_layers.new(name='Surface')
    for f in geo.polygons:
        axis=max(range(3),key=lambda j:abs(f.normal[j]))
        color=colors[f.vertices[0]]
        metal=color in (copper,brass,steel) or (color[0]>.25 and color[1]>.11 and color[2]<.2)
        band=2 if metal else 1 if color in (rubber,ink) else 0
        led=None
        if name=='deck' and color in (ice,green,brass,red) and f.normal.z>.75:
            led=(ice,green,red,brass).index(color)
        if name=='monitor' and color==ice:
            led=0
        j=1 if axis==2 else 2
        span=max(.0001,max(abs(geo.vertices[i].co[j]-f.center[j]) for i in f.vertices))
        for k,idx in enumerate(f.loop_indices):
            xyz=geo.vertices[geo.loops[idx].vertex_index].co
            if f.index in displays:
                x0={-1:2,1:172,0:342}[displays[f.index]]
                u,v=[(x0,3),(x0+165,3),(x0+165,93),(x0,93)][k]
            elif f.index in labels:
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
        relief[0 if name=='deck' else 96:256]=.78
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


def save(name,build):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    for buf in (verts,faces,colors,smooth):
        buf.clear()
    labels.clear()
    grilles.clear()
    displays.clear()
    sections.clear()
    build()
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
    for label,start,end in sections:
        obj.vertex_groups.new(name=label).add(list(range(start,end)),1,'REPLACE')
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
