"""Reopen the packed files after npm run build. Run with Blender --python-exit-code 1."""
from pathlib import Path
import bpy
import hashlib
import json
import struct

base = Path('design/webxr')
records = json.loads((base/'models.json').read_text())
dist = Path('dist/js/models')
assert sorted(str(p.relative_to(dist)) for p in dist.rglob('*.glb')) == sorted(records)
for key, entry in records.items():
    data = (dist/key).read_bytes()
    assert hashlib.sha256(data).hexdigest() == entry['output'] != entry['source'], key
    doc = json.loads(data[20:20+struct.unpack_from('<I', data, 12)[0]])
    bpy.ops.wm.open_mainfile(filepath=str((base/key).with_suffix('.blend').resolve()), load_ui=False)
    assert bpy.context.scene['WebXR'] == key
    assert all(im.packed_file and im.size[0] for im in bpy.data.images if im.source == 'FILE'), key
    assert len(bpy.data.actions) >= len(doc.get('animations', [])), key
    assert len(bpy.data.armatures) >= len(doc.get('skins', [])), key
    visible = [ob for ob in bpy.context.scene.objects if ob.type == 'MESH' and not ob.hide_render]
    assert visible, key
    if key == 'nocturne/deck.glb':
        assert {'Player A', 'Mixer', 'Player B'} <= set(bpy.data.objects['console_final'].vertex_groups.keys()), key
    if key.startswith('wardrobe/'):
        assert len(visible) >= 4, (key, [ob.name for ob in visible])
    if key.startswith('dancers/'):
        assert any('Greeting' in keys.key_blocks for keys in bpy.data.shape_keys), key
    if key.startswith('paspeakers/'):
        assert len(bpy.data.images) >= 3, key
    print('Verified', key, flush=True)
