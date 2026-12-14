# Nocturne objects · WebXR review

These are original designs. The generator reads no reference images, third-party
meshes, fonts or material packs. No additional third-party model credits apply.
The visual references below are review links only.

These models use product dimensions and design cues. They carry Nocturne
branding and original control layouts. They are visual approximations.
The controls and waveform displays are static.

| Reference | Authored dimensions in mm (W × H × D) | Club placement and inspection |
| --- | --- | --- |
| [CDJ-3000](https://www.pioneerdj.com/en/product/player/cdj-3000/black/overview/) | 329 × 118 × 453 per player | Check jog wheels, transport rings and tilted displays. |
| [DJM-A9](https://www.pioneerdj.com/en/product/mixer/djm-a9/black/overview/) | 407.4 × 107.9 × 458.3 | Four channels between players, with 4 mm clearance at each side. Combined width is 1073.4 mm. |
| [Genelec 8050B](https://www.genelec.com/8050b) | 286 × 452 × 278 | Scaled to 300 mm high for booth clearance. Inspect the waveguide, foot and rear panel. |
| [L-Acoustics K2](https://www.l-acoustics.com/products/k2/) | 1338 × 354 × 400 per module | Four splayed modules per side. Inspect the side rigging and split grilles. |
| [L-Acoustics KS28](https://www.l-acoustics.com/products/ks28/) | 1340 × 550 × 719 | Inspect centre vent, handles and rear connectors. |
| [Chesterfield Sofa Company](https://www.chesterfieldsofacompany.com/) | Approx. 2104 × 886 × 901 | Inspect the rolled arms and tufting. Check both seated poses. |

## Technical checks

The comparison baseline is commit acb4161. Compare both sets under the same
light at the same camera position. Studio renders alone cannot establish
quality parity in a headset. Observe the labels and high-frequency highlights
while moving the head, especially under bright light cues. Measure frame time
on the target device at the intended crowd tier.

| Mesh | Previous triangles | Updated triangles | Updated GLB bytes |
| --- | ---: | ---: | ---: |
| array | 20,130 | 9,352 | 1,565,300 |
| deck | 27,062 | 22,832 | 2,969,072 |
| monitor | 4,974 | 5,552 | 1,112,592 |
| sofa | 29,788 | 29,804 | 2,861,312 |
| sub | 11,830 | 4,520 | 998,964 |

Each GLB has one material and one mesh primitive. It carries a colour map,
tangent-space normals, packed roughness and metalness, and contact shading in
the vertex colours. Only the monitor and console use emissive maps. All maps
are 512 × 512 pixels to keep GPU memory bounded. Close inspection can still
reveal texture repetition and simplified silhouettes.

Rebuild from the repository root with Blender 4.3.2 and Node dependencies installed.

```sh
blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/nocturne-objects.py
npm run build
blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/check-blender-library.py
```

For separate media players and mixer, run the following command from the
repository root. Each output retains the shared console texture atlas.

```sh
blender -b -t 2 --factory-startup --python-exit-code 1 -P scripts/export-booth.py -- /tmp/nocturne-booth
```
