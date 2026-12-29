# Paradiso: performance report

## What these numbers are

Measured on one Windows desktop (Intel Arc GPU, D3D11, Chromium 1280×800, headless with the
frame cap removed), on the development server. They compare venues under the same conditions in
the same run; **they are not Quest measurements**. No physical headset was available. The test
machine's absolute frame times varied by up to about 2× between runs (power and background
load), so only compare values within one table.

## Scenarios (frame time in ms; draws, triangles and skinned bones per frame)

| Tier | Scenario | NOCTURNE mean / p95 | Paradiso mean / p95 | NOCTURNE draws / tris / bones | Paradiso draws / tris / bones |
|---|---|---|---|---|---|
| High | Empty (no people) | 29.3 / 38.2 | 29.1 / 37.6 | 128 / 324k / 0 | 140 / 292k / 0 |
| High | Standard crowd | 36.6 / 53.2 | 34.8 / 46.3 | 155 / 384k / 561 | 164 / 408k / 747 |
| High | Peak lighting | 38.0 / 54.7 | 37.3 / 50.4 | 156 / 384k / 561 | 168 / 408k / 747 |
| High | From the DJ position | 51.0 / 83.0 | 38.8 / 51.0 | 237 / 431k / 1063 | 160 / 422k / 1308 |
| High | From the top gallery | 55.8 / 83.7 | 41.9 / 54.3 | 183 / 505k / 1063 | 201 / 465k / 1246 |
| High | Dense smoke | 33.2 / 47.6 | 43.9 / 58.6 | 145 / 344k / 561 | 169 / 409k / 747 |
| High | Moving through the floor | 32.6 / 48.6 | 33.8 / 46.5 | 119 / 337k / 437 | 146 / 404k / 685 |
| Ultra | Standard crowd (maximum) | 31.4 / 44.5 | 22.3 / 34.8 | 152 / 402k / 809 | 170 / 423k / 933 |
| Ultra | Peak lighting, maximum crowd | 24.5 / 34.6 | 24.0 / 36.2 | 162 / 396k / 809 | 174 / 424k / 933 |

Mean CPU update time was 1.9–3.5 ms in Paradiso and 1.7–4.4 ms in NOCTURNE. Most of each frame
is render submission. GPU frame time came from `EXT_disjoint_timer_query`, which headless
Chromium reported inconsistently, so it is not used here. An earlier interleaved run gave the same
picture: Paradiso within a few percent of NOCTURNE at High.

## Loading and memory

| Tier | Venue | Ready / all models | Downloaded (decoded) | Estimated texture memory |
|---|---|---|---|---|
| High | NOCTURNE | 26.7 s / 38.8 s (first, cold run) | 49.4 MB | 422 MB |
| High | Paradiso | 20.4 s / 20.8 s | 39.2 MB | 392 MB |
| Ultra | NOCTURNE | 10.5 s / 10.6 s | 53.1 MB | 447 MB |
| Ultra | Paradiso | 10.5 s / 10.7 s | 41.6 MB | 416 MB |

Texture memory is width × height × 4 bytes × 4/3 summed over scene textures, an upper-bound
estimate. Paradiso's own textures are about 800 KB to download.

## Disposal and re-creation

Three `dispose()` / `new VRClub()` cycles per venue: Paradiso stayed at 179–181 MB JS heap with
identical counts (435 meshes, 190 materials, 148 textures, 14 lights, 2 render observers, one
canvas); NOCTURNE stayed at 217–220 MB (595 / 252 / 184 / 22 / 2). No growth that suggests a leak.

## Cost controls built in

- Balconies, balustrades, columns and arches are merged or thin-instanced; the entrance wing
  and street are merged per material and disabled while you are in the front part of the hall.
- Crowd per tier (dancers / other guests): Ultra 14 / 17, High 12 / 13, Balanced 7 / 8. The
  figures above were measured before the guests replaced a silhouette audience.
- Guests behind the viewer pause their animation (with hysteresis); walkers keep moving.
- With auto quality on, a detail governor lowers haze emission and then hall-light update rate
  before the global tier changes.

## Open risks for Quest

Paradiso adds about 10–20 draw calls and more skinned bones than NOCTURNE in most views. Stereo
rendering on a Quest 3S has far less headroom than this desktop; run the checklist in
[validation.md](validation.md) and use the Balanced tier if frame rate is low.
