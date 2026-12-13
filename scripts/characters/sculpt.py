"""Blender sculpt and short-range ambient occlusion bake for the dance floor."""
from pathlib import Path
import sys
import json
import math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Jaw width, cheek projection, nose bridge, shoulder and waist deltas, hair volume.
# Values in mm, except the fractional last column. Eye and lip anchors stay fixed.
profiles = {
    'nia': (-3, 3, 1, 7, -4, .055), 'luca': (5, 1, 3, 12, 4, .03),
    'robin': (-4, 2, -2, -6, 8, .13), 'tao': (4, 3, -1, 8, -5, .08),
    'sofia': (-4, 2, 1, -5, -4, .07), 'asha': (1, 3, 2, 6, 5, .035),
    'diego': (6, 1, 2, 10, 7, .07), 'iris': (-3, 2, -2, -4, 3, .04),
    'eden': (1, 2, 2, 4, -5, .06), 'ren': (3, 2, 1, 8, -3, 0),
    'felix': (4, 1, 3, -4, 4, 0), 'kai': (-2, 3, -1, 4, 7, .08),
    'jonas': (3, 1, 2, 9, 3, .08), 'mara': (-4, 2, -1, 3, -4, .10)
}
folder, *ids = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
rays = []
for k in range(16):
    z = (k + .5) / 16
    angle = k * 2.39996323
    rays.append(Vector((math.sqrt(1-z)*math.cos(angle), math.sqrt(1-z)*math.sin(angle), math.sqrt(z))))


def features(tree, ident, person):
    # Work in face-local millimetres. Project both edges of the brow onto the
    # actual forehead instead of floating a rigid accessory above the nose.
    cx, ey, ez = person['eye']
    index = list(profiles).index(ident)
    half = [29,31,30,31,29,33,30,33,31,30,30,30,29,31][index]
    iris = [( .14,.055,.018),(.04,.115,.135),(.105,.066,.023),(.083,.037,.019),
            (.125,.15,.076),(.19,.084,.026),(.067,.093,.058)][index%7]
    brow = [(.027,.014,.009),(.075,.037,.022),(.047,.031,.023),(.132,.093,.068),
            (.072,.031,.02),(.088,.035,.017),(.036,.019,.015)][index%7]
    positions, colours, indices, normals = [], [], [], []
    def point(x,y,z,tint,n=(0,0,1)):
        positions.extend([cx+x*.001,ey+y*.001,ez+z*.001])
        colours.extend(tint)
        normals.extend(n)
    def strip(i,j):
        indices.extend([i,i+1,j, j,i+1,j+1])
    for side in (-1,1):
        previous = None
        for k in range(19):
            t = k/18
            x = side*(half-17+t*39)
            y = 14.5 + (index%3) + 4.5*math.sin(math.pi*t*.96) - 3.8*t*t + side*.45
            width = (4.5 + (index%4)*.47)*(1-t**2)*min(1,.58+6*t)
            start = len(positions)//3
            for j in range(3):
                yy = y+width*(j-1)/2
                hit = tree.ray_cast(Vector((cx+x*.001,-ez-.08,ey+yy*.001)), Vector((0,1,0)),.18)[0]
                if hit is None:
                    break
                point(x, yy, (-hit.y-ez)*1000+(.8 if j==1 else .55),
                      [v*(1 if j==1 else 2.1) for v in brow])
            if len(positions)//3-start == 3:
                if previous is not None:
                    strip(previous,start)
                    strip(previous+1,start+1)
                previous = start
            else:
                previous = None
        # Convex corneal surface. The original socket occludes the edges.
        for r, tint in [(0,(.004,.003,.003)), (2.12,(.005,.004,.003)),(2.42,iris),
                        (4.65,iris),(5.15,(.018,.012,.009)),(5.5,(.24,.22,.21)),(10,(.13,.10,.09))]:
            start = len(positions)//3
            for k in range(21):
                a = k*math.pi/10
                x,y = math.cos(a)*r,math.sin(a)*r
                z = math.sqrt(17*17-r*r)
                shade = (1-.024*y)*(.9+.1*math.sin(13*a)) if 2.4 < r < 5 else 1.
                point(side*half+x,y-1.1,z-12.34,[c*shade for c in tint],(x/17,y/17,z/17))
                if r and k:
                    strip(start+k-22,start+k-1)
        # A small specular highlight near the upper edge of each pupil.
        start = len(positions)//3
        point(side*half-1.5,.4,4.87,(.94,.97,1))
        for k in range(9):
            a = k*math.pi/4
            point(side*half-1.5+.68*math.cos(a),.4+.68*math.sin(a),4.83,(.72,.8,.86))
            if k:
                indices.extend([start,start+k,start+k+1])
        # Earrings are attached to the measured lobe, rotating with the head joint.
        if ident in ('nia','sofia','asha','mara','eden','iris','robin','kai'):
            lo = -37
            hit = tree.ray_cast(Vector((cx+side*.126,-ez+.085,ey+lo*.001)), Vector((-side,0,0)),.09)[0]
            if hit is not None:
                gold = (.86,.51,.19) if ident in ('nia','asha','eden','iris') else (.68,.73,.81)
                radius = 11 if ident in ('nia','sofia','eden') else 6
                centre = (hit.x-cx)*1000
                for j in range(17):
                    theta = j*math.pi/8
                    for k in range(6):
                        phi = k*math.pi/3
                        rr = radius+1.35*math.cos(phi)
                        n = (math.sin(theta)*math.cos(phi), math.cos(theta)*math.cos(phi), math.sin(phi))
                        point(centre + rr*math.sin(theta), lo-radius+rr*math.cos(theta), -85+1.35*math.sin(phi),gold,n)
                        if j:
                            a = len(positions)//3-1
                            b = a+1 if k<5 else a-5
                            indices.extend([a-6,b-6,a, a,b-6,b])
    # Tapered locks with individual curvature, growing from the short base cut.
    if ident == 'nia':
        for i in range(260):
            t = (i+.5)/260
            phi = 2.39996323*i
            radius = math.sqrt(1-t*t)
            xx = 79*math.cos(phi)*radius
            zz = -89 + 100*math.sin(phi)*radius
            yy = 26 + 96*t + .12*xx
            if yy < 58 and zz > -35:
                continue
            wave = i * 5.2
            size = 8.5 + 2.5*math.sin(4.32*i)
            for k in range(6):
                f = k/5
                curl = wave + 5.7*f
                width = size*(1-.98*f*f)
                centre = (xx*(1+.08*f)-19*f*t+5*math.cos(curl),
                          yy-9+19*f+9*math.sin(3.14*f)+4*math.sin(curl),
                          zz-21*f + 5*math.sin(curl))
                for j in range(4):
                    a = 2*math.pi*j/3 + f
                    n = (math.cos(a), math.sin(a), 0.)
                    shade = (.88+.34*math.sin(i*12.7))*(1+.24*n[1])
                    point(centre[0]+width*n[0], centre[1]+width*n[1], centre[2],
                          [.025*shade,.012*shade,.009*shade],n)
                    if j and k:
                        ix = len(positions)//3-1
                        strip(ix-5,ix-1)
    return dict(positions=positions, colors=colours, indices=indices, normals=normals)


def bake(mesh, ident, person):
    jaw, cheek, bridge, shoulders, waist, volume = profiles[ident]
    x, y, z = np.array(mesh['points']).reshape(-1, 3).T
    nx, ny, nz = np.array(mesh['normals']).reshape(-1, 3).T
    eye_x, eye_y, eye_z = person['eye']
    h = y / person['height']
    u, v = np.array(mesh['uv']).reshape(-1, 2).T
    def bell(d):
        return np.exp(-d*d)
    if mesh['hair']:
        crown = np.clip((y-eye_y+.01)/.11, 0, 1)
        x += x * volume * crown
        y += crown * volume * .027
        z += (z-eye_z+.09) * volume * crown
        # Sweep fringes up over the temples and keep the eye line unobstructed.
        fringe = np.clip((z-eye_z+.044)/.064, 0, 1)*bell(x/.081)
        if ident in ('luca','jonas','diego'):
            lift = np.clip(.082-(y-eye_y),0,.09)*fringe
            y += lift*.82
            x -= lift*.16
            z -= .013*fringe
        if ident in ('eden','ren','kai','mara'):
            x += np.tanh(x/.02)*.027*fringe
            y += .021*fringe
        if ident == 'nia':
            # Dense crown with a diagonal parting.
            y -= .017*crown
            x *= 1-.1*crown
            z -= .016*fringe
        if ident == 'diego':
            x *= .90
        if ident == 'sofia':
            y += .011*crown

    else:
        dx, dy = x-eye_x, y-eye_y
        front = np.clip((z-eye_z+.09)/.055, 0, 1)
        # Keep the eyeballs, lids and eyebrows registered to their original landmarks.
        mask = front * np.clip((abs(dy)-.013)/.018, 0, 1)
        x += .001*jaw*mask*np.tanh(dx/.025)*bell((dy+.068)/.03)*bell((abs(dx)-.042)/.03)
        z += .001*cheek*mask*bell((abs(dx)-.044)/.021)*bell((dy+.032)/.019)
        z += .001*bridge*front*bell(dx/.012)*bell((dy+.019)/.022)
        # Move the skin and its garment together. Fall off before the arm and hip joints.
        x += .001*np.tanh(x/.1)*bell(x/.26)*(shoulders*bell((h-.802)/.047)+waist*bell((h-.61)/.065))
        cloth = (u < .49) & (v < .49) & (h > .33) & (h < .81)
        folds = cloth*.0023*bell((h-.59)/.105)*np.sin(92*y + 15*x + 1.4*np.sin(z*29))
        x += folds*nx
        z += folds*nz
        if ident in ('nia','mara','eden','diego','ren'):
            # Allow for neckline distortion during the shoulder lift.
            panel = (u < .5) & (v < .5) & (h > .64)
            clearance = (.011 if ident in ('nia','mara','eden') else .004) * panel * np.clip((h-.64)/.08,0,1)
            z += clearance*nz
            y += clearance*ny
            x += clearance*nx

    # Fit a separate smile target to cheeks and lip corners in the facial plane.
    smile = np.zeros((len(x), 3))
    if not mesh['hair']:
        lip = [.062,.062,.060,.065,.060,.062,.061,.063,.062,.060,.066,.059,.065,.061][list(profiles).index(ident)]
        jaw_mask = np.clip((z-eye_z+.009)/.021, 0, 1)
        corners = bell((abs(dx)-.022)/.014)*bell((dy+lip)/.014)*jaw_mask
        cheeks = bell((abs(dx)-.038)/.024)*bell((dy+.036)/.017)*jaw_mask
        smile[:,0] = np.sign(dx)*corners*.0036
        smile[:,1] = .004*corners + .0018*cheeks
        smile[:,2] = .002*cheeks - .001*corners
        # Slight variation in resting expression; preserve lip closure.
        x += smile[:,0]*.35
        y += smile[:,1]*.35
        z += smile[:,2]*.35

    verts = np.column_stack((x, -z, y))
    tris = np.array(mesh['faces']).reshape(-1, 3)
    geo = bpy.data.meshes.new(ident)
    geo.from_pydata(verts.tolist(), [], tris.tolist())
    geo.update()
    tree = BVHTree.FromPolygons(verts.tolist(), tris.tolist(), all_triangles=True)
    colors, normals = [], []
    for i, vertex in enumerate(geo.vertices):
        original = Vector((nx[i], -nz[i], ny[i])).normalized()
        # Preserve UV seam normals, with a little of the newly sculpted relief.
        n = original.lerp(vertex.normal, .32).normalized() if vertex.normal.dot(original) > .65 else original
        normals.extend((n.x, n.z, -n.y))
        origin = vertex.co + .0018*n
        rotation = n.to_track_quat('Z', 'Y')
        blocked = 0
        for direction in rays:
            distance = tree.ray_cast(origin, rotation @ direction, .135)[3]
            if distance is not None:
                blocked += (1-distance/.135)**2
        value = 1 - .66*blocked/len(rays)
        # Contact at the shoe sole, and warmer half tones at the face.
        value *= .68 + .32*min(1, max(0, y[i]/.07))
        warmth = 0 if mesh['hair'] else max(0, 1-abs(y[i]-eye_y+.03)/.12)
        pigment = 0.
        if not mesh['hair'] and warmth:
            pigment = math.exp(-((y[i]-eye_y+lip)/.008)**2-((x[i]-eye_x)/.024)**4)*jaw_mask[i]
        colors.extend([round(255*value), round(255*value*(1-.035*warmth-.13*pigment)), round(255*value*(1-.05*warmth-.085*pigment))])
    bpy.data.meshes.remove(geo)
    return dict(smile=smile.flatten().tolist(), features=None if mesh['hair'] else features(tree, ident, person), points=np.column_stack((x,y,z)).flatten().tolist(), normals=normals, colors=colors)


for ident in ids:
    person = json.loads((Path(folder)/(ident+'.json')).read_text())
    output = [bake(mesh, ident, person) for mesh in person['meshes']]
    (Path(folder)/(ident+'.sculpt')).write_text(json.dumps(output))
    print('Sculpted', ident, flush=True)
