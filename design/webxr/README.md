# Nocturne WebXR Blender library

The 115 active Blender 4.3.2 scenes mirror the production files under `js/models`.
Open a scene in Blender, frame all objects with Home and use Material Preview.
For dancing characters select the armature and inspect the NLA tracks. The
face mesh has a Greeting shape key. In wardrobe files use the Outliner to
swap the visible original outfit, skin, shoes and hair for the other options.
Five originals in nocturne/ supersede the archived djgear, monitors, paspeakers,
bassbin and lounge folders. The latter remain subject to their original credits.
Recreate the originals from the repository root with
`blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/nocturne-objects.py`.
This updates their .blend, .glb and manifest entries.

The remaining 110 production scenes are editable conversions of licensed game meshes. The original source
credits and terms in ASSETS.md apply. They preserve the game topology. Scene
lighting, custom shaders, character accessories added by code, colliders and
procedurally built architecture belong to the app. The original MPFB design
sources in design/characters/base are separate from this library.

## Build and verification

Run from the repository root with Node dependencies installed and Blender 4.3.2.
Back up local .blend edits before rebuilding. Regeneration replaces work files.

```sh
npm run build
blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/check-blender-library.py
```

To recreate the editable copies from the finished GLBs run
`blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/blender-library.py`.
To also reproduce the shading and hair edits, append
`-- /path/to/original/js/models` pointing to an unmodified copy from commit
5f113a163c1637e0becbdd931a45d8e8189843e5. Run npm run build again afterwards.
The script verifies input hashes and writes Blender vertex data directly into
the original GLB layout to preserve clip data, packed texture bytes, weights,
morph targets and vertex ordering. models.json records both SHA-256 hashes for conversions and the generator path and output hash for originals.

Editing a .blend file does not automatically publish changes. Export edits to
a staging GLB first, check names, scale, animations, masks and material slots
against the corresponding runtime file, then update the GLB and its output
hash together. The library stays outside the production web download.
