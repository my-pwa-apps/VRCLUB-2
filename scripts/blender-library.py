"""Blender 4.3: author WebXR surface edits and make packed work files. See design/webxr/README.md."""
from pathlib import Path
import hashlib
import json
import struct
import sys
import bpy
import numpy as np

library = Path('design/webxr')
runtime = Path('js/models')
manifest = library / 'models.json'
types = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unit(v):
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=1, keepdims=True))


def finish(path):
    # Edit the WebXR vertex streams directly. A conventional glTF round trip
    # resamples the skeleton, changes mesh names and loses packed mask data.
    data = bytearray(path.read_bytes())
    end = 20 + struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20:end])

    def stream(index, width):
        a = doc['accessors'][index]
        view = doc['bufferViews'][a['bufferView']]
        t = np.dtype(types[a['componentType']])
        offset = end + 8 + view.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.ndarray((a['count'], width), t, data, offset,
                          (view.get('byteStride', width*t.itemsize), t.itemsize))

    done = set()
    for mesh in doc['meshes']:
        for prim in mesh['primitives']:
            a = prim['attributes']
            if a['NORMAL'] in done:
                continue
            done.add(a['NORMAL'])
            pos = stream(a['POSITION'], 3)
            normals = stream(a['NORMAL'], 3)
            faces = stream(prim['indices'], 1).reshape(-1, 3)
            mat = doc['materials'][prim['material']]['name'].lower()
            hair = 'hair' in mat and np.ptp(pos[:, 1]) > .055
            geo = bpy.data.meshes.new(mat)
            geo.from_pydata(pos.tolist(), [], faces.tolist(), shade_flat=False)
            geo.update()
            # Give the crown and outer locks volume. Same field on both sides
            # of UV seams, taper to zero at the roots and authored bounds.
            if hair:
                lo, hi = pos.min(axis=0), pos.max(axis=0)
                x, y, z = pos.T.copy()
                h = (y-lo[1])/(hi[1]-lo[1])
                relief = np.sin(np.pi*h)**2 * (.0025 + .0013*np.sin(91*x+18*y+55*z))
                pos[:, 0] += relief*np.tanh(22*x)*np.clip(np.minimum(x-lo[0], hi[0]-x)/.02, 0, 1)
                pos[:, 1] += .003*h*(1-h)
                geo.vertices.foreach_set('co', pos.ravel())
                geo.update()
            # Blend Blender angle-weighted normals with the original split
            # normals. A small contribution from coincident vertices softens
            # machined edges without welding UVs or flattening hard corners.
            original = unit(normals.astype(float))
            weighted = np.empty(pos.shape, dtype=np.float32)
            geo.vertices.foreach_get('normal', weighted.ravel())
            bpy.data.meshes.remove(geo)
            _, groups = np.unique(pos, axis=0, return_inverse=True)
            groups = groups.ravel()
            sums = np.zeros((groups.max()+1, 3))
            np.add.at(sums, groups, weighted)
            adjacent = unit(sums)[groups]
            soft = np.sum(original * weighted, axis=1) > .87
            bevel = np.sum(original * adjacent, axis=1) > .38
            target = original + (.35 if hair else .18)*weighted*soft[:, None]
            target += .055*adjacent*bevel[:, None]
            target = unit(target)
            if 'TANGENT' in a:
                tangent = unit(stream(a['TANGENT'], 4)[:, :3].astype(float))
                target = unit(target - tangent*np.sum(target*tangent, axis=1, keepdims=True))
            # Reject strongly divergent directions, including degenerate faces.
            valid = np.sum(target*original, axis=1) > .985
            if normals.dtype == np.int8:
                target = np.rint(target*127)
            normals[valid] = target[valid]
    return data


def speaker_material(file):
    # The club binds these three maps in ModelLoader.applyPASpeakerTextures.
    mat = bpy.data.materials[0]
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    def image(name, y):
        tex = nodes.new('ShaderNodeTexImage')
        tex.location = (-1050, y)
        tex.image = bpy.data.images.load(str(file.parent/'authored/textures'/('small_speaker_1_1001_'+name)))
        if not name.startswith('albedo'):
            tex.image.colorspace_settings.name = 'Non-Color'
        return tex.outputs[0]
    channels = nodes.new('ShaderNodeSeparateColor')
    channels.location = (-730, 0)
    links.new(image('orm.jpg', 0), channels.inputs[0])
    links.new(channels.outputs[1], bsdf.inputs['Roughness'])
    links.new(channels.outputs[2], bsdf.inputs['Metallic'])
    multiply = nodes.new('ShaderNodeMixRGB')
    multiply.location = (-480, 340)
    multiply.blend_type = 'MULTIPLY'
    multiply.inputs[0].default_value = 1.
    links.new(image('albedo.jpg', 400), multiply.inputs[1])
    links.new(channels.outputs[0], multiply.inputs[2])
    links.new(multiply.outputs[0], bsdf.inputs['Base Color'])
    normal = nodes.new('ShaderNodeNormalMap')
    normal.location = (-500, -400)
    links.new(image('normal.png', -400), normal.inputs['Color'])
    links.new(normal.outputs[0], bsdf.inputs['Normal'])


def pack(rel, destination):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    file = (runtime / rel).resolve()
    bpy.ops.import_scene.gltf(filepath=str(file), merge_vertices=False, import_shading='NORMALS')
    assert bpy.data.meshes
    scene = bpy.context.scene
    scene['WebXR'] = str(rel)
    scene['Credits'] = 'See ASSETS.md at the root of the library'
    for action in bpy.data.actions:
        action.use_fake_user = True
    # Only one outfit at a time in the editor. All alternatives stay editable.
    if rel.parts[0] == 'wardrobe':
        for ob in scene.objects:
            if ob.type == 'MESH' and not ob.name.endswith('_original'):
                ob.hide_set(True)
                ob.hide_render = True
    if rel.parts[0] == 'paspeakers':
        speaker_material(file)
    bpy.ops.file.pack_all()
    assert all(im.packed_file for im in bpy.data.images if im.source == 'FILE')
    bpy.context.preferences.filepaths.save_version = 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(destination.resolve()), compress=True)


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--')+1:]
    source = Path(args[0]) if args else None
    library.mkdir(parents=True, exist_ok=True)
    records = json.loads(manifest.read_text()) if manifest.exists() else {}
    paths = sorted(p.relative_to('dist/js/models') for p in Path('dist/js/models').rglob('*.glb'))
    assert paths, 'Run npm run build first'
    for rel in paths:
        path = runtime / rel
        if rel.parts[0] == 'nocturne':
            # Authored from primitives. Never overwrite the source blend via glTF import.
            assert digest(path.read_bytes()) == records[str(rel)]['output'], rel
            continue
        if source:
            raw = source / rel
            before = digest(raw.read_bytes())
            assert before == records.get(str(rel), {}).get('source', before)
            result = finish(raw)
            after = digest(result)
            assert digest(path.read_bytes()) in (before, after), f'Local edits: {rel}'
            path.write_bytes(result)
            records[str(rel)] = dict(source=before, output=after)
        else:
            assert digest(path.read_bytes()) == records[str(rel)]['output'], rel
        destination = (library / rel).with_suffix('.blend')
        pack(rel, destination)
        print('Packed', rel, flush=True)
    if source:
        manifest.write_text(json.dumps(records, indent=2, sort_keys=True)+'\n')
        prov = runtime / 'restroom/source/door_handle_3.provenance.json'
        obj = json.loads(prov.read_text())
        obj['outputSha256'] = records['restroom/source/door_handle_3.glb']['output']
        prov.write_text(json.dumps(obj, indent=2)+'\n')
