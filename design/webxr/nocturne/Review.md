# Nocturne objects · WebXR review

These are original designs. The generator reads no reference images, third-party
meshes, fonts or material packs. No additional third-party model credits apply.
The visual references below are review links only.

| Reference | Detail checked | What to inspect in the build |
| --- | --- | --- |
| [Pioneer DJ XDJ-RX3](https://www.pioneerdj.com/en/product/all-in-one-dj-systems/xdj-rx3/) | Control hierarchy, separate display light and printed legends | From the booth, check that the light comes from the readouts and pads. The waveforms are decorative and static. |
| [Genelec 8030C](https://www.genelec.com/8030c) | Cabinet curvature and driver surround | Rotate the monitor to inspect the back panel, feet and rim highlights. |
| [L-Acoustics K2](https://www.l-acoustics.com/products/k2/) and [KS28](https://www.l-acoustics.com/products/ks28/) | Modular cabinets, hardware and ports | Check the side rails and rear sockets. These original cabinets have visible cones. |
| [model+model Vol. 07](https://www.modelplusmodel.com/volumes/vol.07-sofasarmchairs.html) and [Chesterfield Sofa Company](https://www.chesterfieldsofacompany.com/) | Compression at cushion edges, rolled upholstery and seam depth | View the arm ends and seat seams at grazing angles. Check the two seat positions with avatars. |

## Technical checks

The comparison baseline is commit eb6dbf1. Compare both sets under the same
light at the same camera position. Studio renders alone cannot establish
quality parity in a headset. Observe the labels and high-frequency highlights
while moving the head, especially under bright light cues. Measure frame time
on the target device at the intended crowd tier.

| Mesh | Previous triangles | Updated triangles | Updated GLB bytes |
| --- | ---: | ---: | ---: |
| array | 16,770 | 20,130 | 2,766,604 |
| deck | 29,822 | 27,062 | 3,370,088 |
| monitor | 4,118 | 4,974 | 1,037,260 |
| sofa | 22,292 | 29,788 | 2,864,368 |
| sub | 9,030 | 11,830 | 1,832,880 |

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
