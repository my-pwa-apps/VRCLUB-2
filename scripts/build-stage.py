"""Run from repository root with blender -b --factory-startup -P scripts/build-stage.py."""
from pathlib import Path
import bpy
import math

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
parts = []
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
        shade = min(1, .32 + vertex.co.z * 7) * min(1, .65 - vertex.co.y * 22)
        color.color = (*[v * shade for v in tint], 1)
    parts.append(obj)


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
path = Path.cwd() / 'js/models/stage/apron.glb'
path.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_texcoords=False)
