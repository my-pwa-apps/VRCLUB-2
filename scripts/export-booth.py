"""Export each booth component from the packed Blender scene into a chosen folder."""
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix

source = Path(__file__).resolve().parents[1] / 'design/webxr/nocturne/deck.blend'
output = Path(sys.argv[sys.argv.index('--') + 1]).resolve()
output.mkdir(parents=True, exist_ok=True)

for label in ('Player A', 'Mixer', 'Player B'):
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False)
    obj = bpy.data.objects['console_final']
    group = obj.vertex_groups[label].index
    keep = {v.index for v in obj.data.vertices if any(g.group == group for g in v.groups)}
    assert keep, label
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if v.index not in keep], context='VERTS')
    mesh.to_mesh(obj.data)
    mesh.free()
    for other in list(obj.vertex_groups):
        if other.name != label:
            obj.vertex_groups.remove(other)
    xs = [v.co.x for v in obj.data.vertices]
    obj.data.transform(Matrix.Translation((-(min(xs) + max(xs)) / 2, 0, 0)))
    obj.data.update()
    obj.name = obj.data.name = label
    stem = label.lower().replace(' ', '-')
    bpy.context.scene['WebXR'] = stem + '.glb'
    bpy.ops.wm.save_as_mainfile(filepath=str(output / (stem + '.blend')), compress=True)
    bpy.ops.export_scene.gltf(filepath=str(output / (stem + '.glb')), export_format='GLB',
                              export_animations=False, export_apply=True, export_tangents=True,
                              export_vertex_color='ACTIVE', export_all_vertex_colors=False)
