"""Run from repository root with blender -b --factory-startup -P scripts/build-stage.py."""
from pathlib import Path
import bpy
import math

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()

steel = (.31, .33, .36)
graphite = (.065, .072, .082)
rubber = (.012, .014, .016)


def finish(tint, radius=0):
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if radius:
        bevel = obj.modifiers.new('Rolled edge', 'BEVEL')
        bevel.width = radius
        bevel.segments = 1
        bpy.ops.object.modifier_apply(modifier=bevel.name)
    colors = obj.data.color_attributes.new(name='Tint', type='BYTE_COLOR', domain='POINT')
    for vertex, color in zip(obj.data.vertices, colors.data):
        # Darken the foot and recessed edges, in linear space.
        shade = min(1, .32 + vertex.co.z * 7) * min(1, .65 + abs(vertex.co.y) * 22)
        color.color = (*[v * shade for v in tint], 1)



def box(x, depth, h, w, d, height, tint, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, -depth, h))
    bpy.context.object.dimensions = (w, d, height)
    finish(tint, bevel)


# Six flight-case bays. A single shared vertex-coloured primitive for both eyes.
for i in range(6):
    x = i - 2.5
    box(x, .004, .247, .986, .012, .47, graphite, .005)
    for side in (-1, 1):
        box(x + side*.475, .013, .248, .032, .014, .454, steel, .003)
        for z in (.055, .44):
            bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=.010, depth=.006,
                rotation=(math.pi/2, 0, 0), location=(x + side*.475, -.022, z))
            finish(rubber)
    # Recessed carry cup, folded handle, cheek plates and stamped ventilation slots.
    box(x, .012, .26, .262, .012, .152, steel, .005)
    box(x, .019, .26, .238, .006, .128, rubber, .002)
    box(x, .037, .247, .166, .018, .023, steel, .007)
    for side in (-1, 1):
        box(x + side*.087, .032, .267, .018, .026, .062, steel, .004)
        for j in range(4):
            box(x + side*.29, .011, .202 + .034*j, .176, .004, .015, rubber)
            box(x + side*.29, .015, .212 + .034*j, .176, .011, .005, (.14, .15, .16))
for h in (.024, .471):
    box(0, .018, h, 5.996, .022, .035, steel, .005)

# The table face sits two metres behind the stage lip. Keep the centre under
# 25 mm deep so the event artwork still fits in front of this metalwork.
copper = (.54, .225, .085)
for i in range(49):
    x = (i - 24) * .08
    box(x, -1.990, .942, .043, .020, .76, copper, .004)
for h in (.552, 1.323):
    box(0, -1.975, h, 3.998, .040, .028, steel, .004)
for side in (-1, 1):
    box(side*1.973, -1.973, .94, .05, .055, .8, graphite, .006)
    for h in (.63, 1.25):
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=.012, depth=.008,
            rotation=(math.pi/2, 0, 0), location=(side*1.973, 1.942, h))
        finish(steel)

# The supporting frame is set back from the luminous faces by 4 cm.
for i in range(-10, 10):
    box((i+.5)*1.2, -4.095, 5., .095, .105, 10., graphite, .008)
for i in range(1, 10):
    box(0, -4.155, i+.05, 24.48, .06, .089, graphite, .006)

# Ribbed copper sconces on the four concrete piers. The GLB origin is the
# riser's front edge at z=-16. The wall axes at z=-15 and -5 map to 1 and 11.
for side in (-1, 1):
    for depth in (1, 11):
        box(side*12.18, depth, 5.85, .06, .44, .68, graphite, .016)
        box(side*12.06, depth, 5.85, .2, .34, .48, copper, .032)
        for i in range(-3,4):
            box(side*11.957, depth, 5.85+i*.059, .019, .3, .014, rubber, .004)
        for sign in (-1, 1):
            box(side*12.055, depth, 5.85+sign*.25, .22, .375, .027, steel, .008)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.join()
obj = bpy.context.object
obj.name = 'StageApron'
mat = bpy.data.materials.new('Anodised steel')
mat.use_nodes = True
mat.use_backface_culling = True
bsdf = mat.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Metallic'].default_value = .54
bsdf.inputs['Roughness'].default_value = .38
tint = mat.node_tree.nodes.new('ShaderNodeVertexColor')
tint.layer_name = 'Tint'
mat.node_tree.links.new(tint.outputs['Color'], bsdf.inputs['Base Color'])
obj.data.materials.append(mat)
# Recessed diffusers share one emissive primitive. Their illumination is
# evaluated by the adjacent materials, avoiding per-lamp real-time shadows.
bpy.ops.object.select_all(action='DESELECT')
diffusers = []
for side in (-1, 1):
    for depth in (1, 11):
        for h in (5.579, 6.121):
            box(side*12.055, depth, h, .18, .32, .018, steel)
            diffusers.append(bpy.context.object)
box(0, -1.967, 1.297, 3.88, .018, .013, steel)
diffusers.append(bpy.context.object)
for lamp in diffusers:
    lamp.select_set(True)
bpy.ops.object.join()
lamps = bpy.context.object
lamps.name = 'CopperDiffusers'
lamps.data.color_attributes.remove(lamps.data.color_attributes['Tint'])
warm = bpy.data.materials.new('Amber opal glass')
warm.use_nodes = True
glow = warm.node_tree.nodes.get('Principled BSDF')
glow.inputs['Emission Color'].default_value = (1, .41, .105, 1)
glow.inputs['Emission Strength'].default_value = 2.4
lamps.data.materials.append(warm)
path = Path.cwd() / 'js/models/stage/metalwork.glb'
path.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_texcoords=False)
