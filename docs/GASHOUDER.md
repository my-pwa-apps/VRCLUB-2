# Gashouder Amsterdam venue

The Gashouder is a separate venue mode. NOCTURNE remains the default, and its room
construction, assets, lighting, and crowd placements remain on their existing path.
Choose **Gashouder Amsterdam** on the entry screen, then select a setup before
entering.

## Branch isolation

Gashouder development lives on the **Gashouder** Git branch, separate from
**QuestDev**, with its own worktree at `D:\Git Repos\VRCLUB-Gashouder`.
QuestDev retains the NOCTURNE development app; do not merge Gashouder venue
changes into it. Shared fixes may be ported explicitly after checking each
venue's behavior. Run Gashouder builds and deployments from its worktree.
The existing NOCTURNE runtime option on this branch is not a shared branch.

## Deployment

Gashouder is served live on **<https://gashouder.mitwee.nl>** via the Cloudflare
Workers Static Assets custom domain (`worker/wrangler.gashouder.jsonc`) and mirrored
on Cloudflare Pages (`gashouder-vr` at <https://gashouder-vr.pages.dev>). Both hosts
and preview deployments select Gashouder by default; an explicit `?venue=nocturne`
still overrides it. Other deployments retain NOCTURNE as their default.

Build and deploy both targets in one step with `npm run deploy:gashouder`.

### Direct demo link

Share <https://gashouder.mitwee.nl/?demo=gashouder> to enter automatically without
pressing ENTER. The demo selects the Techno setup, 200 dancers and the detailed
cast and starts in the DJ booth facing the dance floor, with the male resident DJ
for the Hernan podcast. These choices apply for
this visit only, including when dancers were previously hidden or the
personal lightweight override was saved. It plays the latest Hernan Cattaneo
Resident episode from 10:00, without changing saved sets, their selection or the
saved playback checkpoint. The feed and audio are fetched from the podcast's
external hosts. There is no demo notice or extra overlay. If autoplay is blocked,
the next click or key starts music at 10:00. Playback status and errors use the
normal Music panel; failures can retry on a click or key, never another set.

Existing safety preferences remain respected; Safe Mode remains available through
the normal Show & Lights and VR comfort controls.
Characters fill incrementally through the existing crowd loader; 200 detailed
dancers may severely reduce frame rate or exhaust memory, especially on a headset.
No GPU experiment or quality tier is enabled by the link. Normal entry and VR
access are unchanged. Combining `demo=gashouder` with a `room`, `event` or
`immersive=1` link disables demo entry so it cannot override room music or the
immersive welcome/access flow.

The development relay (`vrclub-network-dev`) allows `https://gashouder.mitwee.nl`,
`https://gashouder-vr.pages.dev`, and its preview deployments in `ALLOWED_ORIGINS`,
providing QuestDev owner-headset VR access (`VRPayment.canEnterVR() === true`),
shared first-party `mitwee.nl` owner authentication for room `000032` (accepting
both `__Secure-NocturneDevOwner` and any existing `nocturne_vr_session` owner
cookie with zero extra steps), and analysed SoundCloud/Colourizon streaming.
Gashouder also pre-seeds **Resident by Hernan Cattaneo**, **Colourizon by Miss Melera**,
and **DCR814 — Drumcode Radio Live with Bart Skils** from the official SoundCloud track.
The SoundCloud resolver supplies its analysed audio through the relay; the episode remains
an external stream, not a bundled recording. Existing untouched two-source Gashouder defaults
gain the new source without changing the selected set. Gashouder mounts the full interactive
3-panel VJ desk, DJ set player, and 8-knob 3D DJ FX surface on the `1.8 m` stage.

### Roof lighting controls

On the physical VJ desk (mouse or VR ray), open **LIGHTS → BRIGHTNESS / SHEET →
ROOF LIGHTING**. The roof has its own on/off switch, 0–200% brightness,
five patterns (Architectural Breath, Concentric Ripple, Radial Pinwheel, Axial
Wave and Matrix Chase), and a colour stepper using either **TWO COLOURS: WALL +
SPOT** or one of the nine spot-palette colours. Pattern and colour each include
**FOLLOW SHOW** to restore the authored choice.
**MATCH ALL COLOURS** also clears the independent roof colour choice.
Manual roof lighting no longer depends on the LED wall being on or its brightness.
Automatic cues retain their roof-level ramps; the roof switch, brightness trim
and selected pattern/colour overrides also apply during the show.
Edits use the normal lighting authority and return/keep/shuffle policy. Settings
are shared with room followers and included in lighting presets; complete older
presets migrate to roof on, 100%, with pattern and colour following the show.
Blackout still wins, and Safe Mode dims the roof and caps brightness boosts.
No new lights, geometry or render passes are added. Physical-headset appearance
and cost remain unmeasured.

### Stage laser canopy & dual-layer show lasers

`LASER CANOPY` (`laserCanopyActive`), `CANOPY COLOUR` (`changeCanopyColor`,
`laserCanopyColorIndex` `-2..8`), and `CANOPY PATTERN` (`cycleCanopyPattern`,
`laserCanopyPattern` `-1..5`) sit directly on the main **LIGHTS** panel of the
physical VJ desk, in **Show & Lights → Lights** on desktop, and in the VR quick menu
under **SHOW**. Five CC0 aluminium box-truss laser totems (`stageLaserTruss0` and
four instances, with `stageLaserTotems` plates/yokes, `stageLaserHousings` and
instanced `stageLaserWindow` galvo apertures) stand on top of
the stage deck behind and flanking the DJ (`z = -23.35`, `x = [-7.8, -3.9, 0, +3.9, +7.8]`,
`y ≈ 4.0–4.34 m`), projecting 55 shallow, crisscrossing beams (`11` per bank across
primary `laserCanopy_beams`, secondary bank-harmony `laserCanopyAlt_beams`, shared
white-hot core `laserCanopy_core`, and colour-matched anamorphic starburst flares).
The trusses share one downloaded geometry and material; their heights are fitted to
the projector mounts. If loading fails the original procedural trusses remain, with
a notice. Physical-headset appearance and cost are unmeasured.

Six beat-locked architectural canopy patterns morph smoothly via exponential pose easing:
`CATHEDRAL LATTICE` (`0`), `SILK WAVE` (`1`), `LOTUS CROWN` (`2`), `VORTEX TUNNEL` (`3`),
`PRISM CASCADE` (`4`), and `AURORA VEIL` (`5`), plus `FOLLOW SHOW` (`-1`).
`CANOPY COLOUR` cycles **FOLLOW LASER COLOUR** (`-1`), **TWO COLOURS: BANK HARMONY**
(`-2`, alternating primary and partner hues across the five stage banks), and all nine
palette colours; **MATCH ALL COLOURS** aligns the canopy with the rest of the rig.
`ShowDirector` integrates composed canopy passages across Gashouder (`gashouderSilk`,
`gashouderGarden`, `gashouderLotus`, `gashouderVortex`), Aesthetic (`aestheticCanopy`),
and NOCTURNE (`canopySilk`, `canopyLotus`, `canopyVortex`). All settings sync across
rooms via `ClubMultiplayer` and save/recall in `LightingPresets` (with older preset
files migrating cleanly).

Volumetric smoke interaction is bidirectional:
- **3D world-space beam turbulence & aperture Tyndall cones:** Each canopy ribbon batch
  (`GashouderCanopyRibbon` / `GashouderCanopyCoreRibbon`, with a segmented CPU fallback)
  samples two counter-advected 3D world-space slices of 4-octave fractal club smoke
  plus live per-ray `mediumDensity` from real fog-machine plumes and an aperture
  back-scatter cone in the first ~4 m out of each galvo window. Turning `SMOKE` off
  reduces the coherent beams to a faint residual trace (~14%) and disables the scatter veil.
- **Ruled volumetric scatter veil (`laserCanopy_veil` / `laserCanopyAlt_veil`):** Two
  single-draw dynamic ruled-surface fans bridge adjacent rays across banks `0/2/4` and
  `1/3`, scrolling 4-octave fractal smoke clouds outward with grazing-angle Fresnel
  caustics on curved folds and per-beam plume swell.
- **3D plume, haze & aerosol speckle illumination:** All 55 canopy beams feed the 6 m
  spatial air-beam index (with a rotating 3-frame stride in XR), illuminating rolling
  `fogEmitter` plumes and `haze` in primary/harmony diode colours via coherent forward
  Mie scattering (`g = 0.64`) with hue-true pre-ACES ceilings, while airborne `dustMotes`
  twinkle with monochromatic laser speckle scintillation.

The overhead/bridge ceiling lasers (`createLasers` / `updateLasers`) share the same
dual-layer HDR optics (`laser_beams` diode halo + `laser_beams_core` white-hot core
ribbon + instanced `laserApertureFlare` starbursts).

## Architectural basis

The build uses the venue's published approximate 54 m diameter, 10 m outer ring,
14.5 m centre height, and 18 × 9 × 1.8 m stage. The 2022 technical plan (plan page 7)
shows 40 perimeter bays; its page 4 interior image shows the radial roof members and
circular reinforcement. References:

- [Gashouder technical specifications](https://gashouder.nl/technical-specs)
- [2022 venue technical plan](https://uniquevenuesofamsterdam.com/wp-content/uploads/2021/07/Gashouder_ENG_Januari_2022.pdf)
- [Awakenings ADE 2024 lighting case](https://wahlberg.dk/blogs/cases/awakenings-ade-2024)

The polygonal brick shell, bay thickness, roof cross-section, roof-panel profile,
structural member sizes, doors, and event-rig locations are reconstruction choices,
not surveyed as-built dimensions. In particular, the plan does not provide a roof
section. The sloped radial roof joining the 10 m outer ring to the 14.5 m centre is
an inferred visual profile.
The five prominent concentric roof braces are another visual interpretation: their
radii are not confirmed by surveyed dimensions or the available plan.

The main hall is represented; the reported 2026 basement work is not included because
no current basement as-built plan is part of the available reference set.

## Reused assets and systems

| Use | Existing resource |
| --- | --- |
| Red brick shell | `textures/walls/` |
| Stage and DJ console | `js/models/djgear/source/pioneer_DJ_console.glb` |
| Flown PA | `js/models/paspeakers/source/stage_speaker___black.glb` |
| Bass bins | `js/models/bassbin/source/bass_bin_3.glb` |
| Crowd and guest characters | CC0 animated crowd GLBs under `js/models/avatars/` |
| DJ monitors | `js/models/monitors/source/monitor_speaker.glb` |
| Outer-ring stools | Poly Haven Metal Stool 03, also used on the NOCTURNE balcony |
| Materials, model caching, animated characters, lighting, lasers and show control | Existing `MaterialFactory`, `ModelLoader`, `AvatarRig`, fixture, `VJDirector`, and `ShowDirector` systems |

Asset attribution, source links, optimization notes, and licenses are maintained in
[`ASSETS.md`](../ASSETS.md). The Gashouder mode changes per-instance model
configuration and placements rather than introducing a second asset loader.
Detailed scope is tracked in the [QuestDev asset inventory](gashouder/questdev-asset-inventory.md),
[reuse and integration plan](gashouder/reuse-and-integration-plan.md), and
[architectural reconstruction record](gashouder/architectural-reconstruction.md).

The 1.8 m stage is an open steel balcony with a low-clearance space underneath,
support girders and twelve-step stairs at both sides. It reuses NOCTURNE's balcony
tread-plate and worn-panel textures, open stair treads (merged into one draw),
stringers, base plates and cyan nosings. Only the stairs have railings; the DJ-facing
edge is unobstructed and there is no warning sign. Taller guests may need to crouch underneath. Architectural setup also
loads the selected local player-body asset while intentionally leaving out dancers
and the resident DJ. Both hall openings have closed collidable doors: no exterior
has been built. The main-entrance viewpoint remains inside the hall. Tracked and
queued headset movement is also contained at the doorways.
Three high tables and six selectable stools sit on the outer ring in every setup.
They reuse the balcony furniture and existing desktop/VR seating and network pose;
their stage-facing positions clear the entrance, stage, bystanders and 200-dancer
layout. Tables share one merged mesh, stools reuse the loaded model, and no lights
or per-frame updates are added. The tables also have simulated tablet props: selecting
one offers an optional, local three-minute violet-and-teal visual tint, gentle liquid
wave distortion, a slight dizzy sway and subtle music filter. It adds no flashing and
preserves black. Confirmation is required; closing or accepting its VR prompt returns
the menu to HOME, so B/Y reopens the normal menu. COMFORT retains the stop action.
The effect can be stopped at any time, and external player
audio cannot be filtered. It does not change the shared show or audio analysis.
Headset appearance and performance are unmeasured.

## Setups and runtime limits

- **Architectural**: shell, roof and outer-ring seating; no event stage, event rig, crowd, or guests.
- **Soundcheck**: stage and rig, two dancers, moving heads, strobes, mirror ball,
  monumental curved stage LED wall, and integrated ceiling LED architecture.
- **Techno**: full stage/rig, wrap-around curved LED wall, integrated radial ceiling
  LED grid, lasers and distributed haze, plus the active quality-tier crowd.
- **Awakenings Inspired**: full arena setup driving the wrap-around LED backdrop,
  conical roof LED grid, 24 moving heads, 8 multi-beam lasers, and 12 strobes.
- **Custom**: starts with the full visual setup; the existing live controls operate
  lights, lasers, haze, and LEDs.

The layered event rig combines the 31 m circular arena ring and a 20 m front-of-stage
bridge, carrying 24 moving heads across six control groups (with 360° radial arena
choreography and calibrated throw photometry), 12 strobes, two stage laser-sheet fans,
and eight multi-beam laser projectors. Eight distributed low-output fog units and the
shared ambient haze system span the larger hall without multiplying total particle
capacity or emission rate. Ring fixtures are staggered across distinct 7.5° truss nodes;
bridge fixtures occupy separate 1.25 m cross-beam nodes, and projector housings hang
clear below the truss chords. Smoke uses a softly feathered, noise-shaped cloud mask to
avoid repeated circular sprite edges; tiny dust glints retain their radial texture.
Mirror-ball pinspots use separate ring nodes from the other fixtures, and the
ball's cable reaches the roof hub. The six manual spot groups each control three
ring heads and one bridge head; the UI names groups rather than individual heads.
The monumental wrap-around 72 × 16 curved LED wall (44.64 m along its arc,
9.2 m high) has evenly spaced tiles and a dark continuous backing inside the brick
shell. It uses the single-mesh/single-texture update path, while 272 addressable
linear LED battens are flush-mounted along the 40 radial roof trusses and concentric
rings as one thin-instanced draw call with radial waves, hub ripples, and turbine
chases. **Gashouder**, previously called Gashouder Classic, is the sole
available automatic program for this venue. Immersion is retained in the source
but is not selectable or adopted from room snapshots. NOCTURNE and AESTHETIC
remain available in the other venue. Older hosts sending another program are
mapped to Gashouder; their cue indices need not represent the same look.

VR entry starts just inside the main entrance, facing the stage. Its floor position
is `GASHOUDER_VENUE.vrEntry`, also used by the Main Entrance travel preset; tracked
eye height remains the headset's own.

The Gashouder Show panel and VR SHOW page offer an **Ahead analysis**
toggle, **enabled by default** and saved on this device (`vrclub.gashouderShowLookahead`).
When enabled for a finite, seekable stream or local file, a separate silent audio
element scans from just ahead of playback at 4x speed, retaining bounded history.
The 60-second energy window guides long-form movement choices, not drop timing.
A separate low-pass tap compensates for the 4x pitch shift (480 Hz represents the
original 120 Hz kick band), reconstructs 60 Hz source-time samples, and reuses
the live kick detector. Its 32,768-sample waveform buffer preserves about 2.7 seconds
of source audio at 48 kHz/4x, including slow timer reads. Three regularly spaced
preview kicks after at least four
kick-less beats provide a timestamped return forecast; a loud pad swell alone
cannot start an automatic countdown or peak. Gaps in sampled audio discard the
detector history. Source changes, seeks and paused playback invalidate usable
forecasts. Live/network audio and unavailable previews retain live kick confirmation.
This may request the same
audio a second time and use extra bandwidth. Show and Music report whether the
current source has a usable preview or why it is unavailable; VR SHOW updates the
same status while open. A silent preview cannot distinguish quiet music from a
blocked analyser, so it is reported as uncertain rather than ready.

The show settles on the predicted missing kick, or after two kick-less beats
without a forecast, reducing movement, wall level and punch while awaiting the
next bar's quiet breakdown cue. Breaks remain quiet indefinitely, alternating
eight-bar downlight, mirror-ball, wall and slow-sheet solos at the same subdued
level; elapsed bars never manufacture a build. The quieting overlay preserves
those fixture choices instead of flattening them to the same downlight.
A credible return within eight beats permits a
strobe-free gathering passage. Over two bars it gently gathers the downlights,
raises the independent roof level and prepares stage haze, without a timed payoff.
It expires back to the quiet look if no kick arrives.

An armed forecast permits the **first real returning kick** to land the release;
otherwise two fresh kicks are required. Covered source-local preview contrast and
live level/dynamics select soft, medium or strong one-bar returns; sparse spectral
reads explicitly leave contrast unavailable and use the live grade alone.
Only a strong return
earns the full peak and a one-bar beat-synced strobe accent, followed by a
sixteen-bar strobe-free afterburn retaining the peak's colour, moving-head aim,
bright wall and roof. The DJ's five-beat gesture ends independently; lowering
his arms does not end the lighting passage. A genuine new break can still
interrupt it before ordinary cue progression resumes.
Soft and medium returns instead resume the interrupted movement, cue and
remaining bars rather than restarting Orbit. A source change, seek, explicit
movement or strong return discards that continuation; followers adopt the host's
resumed position through the existing snapshots.

Groove phrases alternate moving-head waves, chases, sheets, column fills,
crossed crowns, two-tone group dialogues, mirror-led looks, laser solos and
architectural roof reveals.
Sustained high energy alternates complete Pulse and Ascent movements instead of
repeating Pulse; this does not start a countdown, peak or DJ celebration.
Split-group crowns, progressive six-group fills and per-group colour/aim dialogues
reuse the existing 24-head rig, including a stark monochrome white crown passage
and opposing perimeter downlights framing vertical colour-locked laser sheets.
Breakdowns also include a single-projector vertical sheet sweep, while mirror-ball
cues lock coherently to the cue hue and alternate full pinspot rays with clean
rays-off starfield reflections across the brick shell.
Concentric-ring, cellular, nested-square, pulse-star, radial-pulse, colliding-wave,
DNA and infinity-loop wall pictures scale across the 72x16 curved backdrop, and
curved-wall air sampling follows the 25.8 m arc so outer-wing smoke catches wall light.
Selected recurring cues change hue on entry
through seven colour offsets (including triad harmonies), holding it through the cue, Safe Mode recomposition
and interrupted-cue resumption. Followers retain the host's existing colour snapshot,
including on promotion. Peak and Afterburn retain their authored shared colour.
Eight-bar exchanges sit beside twelve-bar column/sheet developments and sixteen-bar passages instead of a
uniform carousel. The roof reveal dims the wall completely and eases the existing
ceiling grid independently; the roof remains a visible architectural accompaniment
through ordinary and quiet passages, rather than disappearing between roof solos.
Its cue levels account for the additional show-master and Safe Mode dimming, while
solos and confirmed peaks retain brighter headroom. Quiet roof looks do not inherit
synthetic kick punches. The wall remains lit through most of the groove.
The rendered roof pattern's mean RGB also feeds bounded ambient bounce, room-air
tint, eye adaptation and overhead particle lighting, so lingering plumes and haze
beneath a wall-dark canopy solo still catch overhead colour.
This uses the actual roof pattern, trim and Safe Mode level, with the show master
applied once, not another light or a nominal wall level. Roof material fog behaviour
and direct brightness are unchanged.

Smoke has lighter continuous passages, stage-only or ring-only output, all-eight-emitter
16-beat burst builds on Ascent, crisp low-smoke beam passages after clear-air resets, and genuine
smoke-off recovery during canopy and quiet-wall solos. The eight existing emitters
retain their per-machine and total budgets: selecting a region does not redistribute
its unused output. Automatic fill boosts scale with the authored immersion amount;
personal reduced smoke and headset effect budgets still win. Smoke preparation
runs continuously on the stage during the eight-bar chase before the sheet reveal;
column fills use both regions to cover the full rig. No particle
capacity or per-machine output ceiling is raised. Smoke visibility is not inferred
from particle counts during short cue auditions.
Cue-owned roof/smoke metadata derives from the host's existing cue snapshots, never
a guest's local choice, and manual lighting restores the ordinary
all-machine/wall-coupled controls.
No light, mesh, render pass or particle capacity is added.
Fog-machine plumes now lose their downward nozzle momentum near walking surfaces and
roll above the floor instead of crossing the opaque depth plane. Low-lying smoke keeps
a softened room-bounce contribution, and additive spot cones/pools no longer inherit
scene-fog tinting. Moving-head floor pools are kept below the HDR exposure range of
their airborne beams so ACES tone mapping cannot turn a red/crimson beam into a
purple pool.

The Gashouder conical roof binds the existing brushed-ceiling PBR maps, and the 200
dancer layout plus room guests share an expanded one-draw contact-shadow buffer.
Desktop upward views hide the local first-person torso before it enters the camera.

Ordinary groove/ascent phrases do not run the strobe bank, moving-head
shutters or flashing Warehouse picture. Explicit manual macros remain available.
Safe Mode, the existing room flash governor, manual holds and host ownership
remain authoritative; NOCTURNE/AESTHETIC are unchanged.

`ShowDirector.musicTransition` is the shared accepted-return decision. The resident
DJ consumes a fresh strong return once, rather than making an independent forecast
or celebrating a timer-driven movement change. Soft/medium returns stay at the
decks. Followers adopt the host's graded return/gathering cue; no relay protocol
extension is needed. The five-beat gesture and 24-second cooldown are unchanged.
Synthetic tests measure forecast timing through real Chromium Web Audio and
exercise long breaks, false forecasts, interrupted progression, resets and
safety/ownership gates. A rendered desktop regression measures the independent
roof's pixel contribution and blackout, and checks region-scoped emitters in
desktop and emulated VR without increasing scene resource counts.
Arbitrary music accuracy, perceived appearance and physical-headset cost remain
unmeasured.

The two Gashouder laser-sheet projectors sit on side brackets attached to the outer
canopy stands, beside the independent canopy projectors. Their 64 m fans sweep down
through dancer height and back above the crowd, lighting haze along the same paths.
Opaque dancers occlude the fans. A material shader also adds a narrow, coloured
band where each fan intersects NPC surfaces, including GPU crowd batches.
Each active projector also renders a 512-pixel depth map of the visible NPC
geometry, using the same skinned or interpolated GPU animation as the main view.
It shadows the fan and its haze layer per pixel. Smoke and dust use the same
depth maps at particle centres. Desktop renders both maps every frame and reads
each at most eight times per second. In VR, each map renders once every three
frames and reads back at most four times per second; its projector transform
stays matched to the last rendered map. Babylon's WebGL readback is synchronous
despite returning a promise.
Their soft sprites and sampled updates make this an
approximation, not continuous volumetric transport. Other scene geometry does
not cast these shadows, and the surface band is not shadowed. Two extra
projector passes and GPU readback can still be expensive, especially with 200 dancers;
their appearance, comfort and cost remain unmeasured on a physical headset.
The projector targets exclude the desktop prepass and camera post-processing,
temporarily clear `scene.prePassRenderer` and `scene.needsPreviousWorldMatrices`
during readiness/render passes so shared caster materials cannot overwrite the
main camera's object-based motion-blur history, and strip themselves from XR
eye-camera `customRenderTargets` so VR neither duplicates nor disposes them.
WebGL 2 is required; failures are reported and restore the unshadowed fan.
Moving-head lenses,
cones and multi-beam prisms share three
thin-instanced batches (`spotlightLensBatch`, `spotBeamBatch`, `spotPrismBatch`).
Their first populated frame refreshes the shader's colour attributes so desktop
startup uses the same per-head tint and dimming as VR. Populated batches skip
unchanged transform, colour and beam-clip uploads independently without changing
the show update rate; growing a batch refreshes its buffers before drawing.
High-poly circular roof and event trusses (`gashouderRadialRoofTrusses` and
`gashouderCircularEventTruss`) partition into four cardinal-sector submeshes so
each eye frustum-culls unseen rear/side sectors without adding draw calls on
low-poly shell meshes, and the ceiling LED grid uses its static thin-instance
bounds rather than forcing unconditional selection.
The sheet projectors slowly pan and tilt together: +/-0.10 rad of pitch around
0.12 rad downward and +/-0.12 rad of yaw on overlapping slow sweeps.
Both motion choices retain movement on both axes; NOCTURNE's tuning is unchanged.
The Gashouder light pools and halos retain their original individual meshes and
materials, depth-write behaviour and brightness. Beam-driven particle lighting uses a conservative spatial
cell index over the same beam AABBs, and ceiling-laser air lighting reuses each
rendered ribbon's cached direction. Ceiling laser clamps/housings/emitters, fog status LEDs and mirror-ball pinspot
barrels/optics/cones use hardware instances; and Gashouder merges its speaker/bass-bin
rigging chains and untextured bass-bin trim submeshes while keeping per-corner scoped
PA accent lights separate.
Mirror facet draws compact only valid reflected spots and rays into the
thin-instance prefix while retaining the full physics sampling arrays; empty
batches hide their source geometry. Crowd gaze sampling avoids per-sample callbacks
and repeated array searches, retaining distance/salience and original-order ties.
The VJ desk checks frustum visibility before idle proximity, knob and panel-signature work;
booth light-hold renewal, squeeze edges and press expiry still run offscreen.
Held controls continue updating offscreen and redraw immediately on return.

The Gashouder keeps its own pre-port spotlight look: 30-degree cones with subtle
variation, fixed authored beam pools, and eased pan/tilt motion. Do not apply the
narrower NOCTURNE optics or motion servo here. Its mirror-ball reflections trace
the illuminated facets of the four incident pinspots against the circular shell,
curved LED backdrop and DJ tabletop;
spotlight and laser beams also feed the shared haze lighting, with a broad wash
around spot and laser cores and segmented laser ribbons for smoke attenuation.

The integrated ceiling LED grid is an architectural roof-lighting system tailored to
the conical steelwork rather than dangling kinetic winch strips. Dancer count follows
the graphics tier by default, or can be set per device from 0 to 200 in the Club/Crowd
controls (and stepped by 1 or 10 from the VR Crowd page). Architectural and Soundcheck
setups retain their fixed limits. Counts above 24 are experimental: the existing 24
appearances repeat, and each dancer retains its own animated skeleton and choreography.
Extra dancers load one at a time; reducing the count disposes those above the original
24. High counts can severely reduce frame rate or exhaust device memory. The override
is stored as `vrclub.gashouderCrowdCount`, remains local, and is not shared with a room.
This is not a measured Quest capacity or performance guarantee.
**GPU background dancers** is a separate, off-by-default personal experiment in
Club/Crowd and VR Crowd → Dancer count. It requires WebGL 2 and supports both the
standard lightweight and detailed casts. Repertoire dancers, single-clip dancers and outer-ring bystanders
beyond 12 m enter source-specific thin-instance batches;
inside 10 m they return to ordinary skeletons at their current move and phase.
Detailed bodies retain their textured skin/outfits, alpha-tested hair and fitted
accessories/prints. Each batch owns its material/shader but shares the original
textures; retiring a batch never disposes those source textures.
The DJ, remote guests, collisions, shadows and shared show are unchanged.
`CrowdDance` still chooses each person's thirteen moves, timing, response and speed.
Animations are baked incrementally on demand into half-float bone textures at their
authored 20 Hz, interpolated every rendered frame, with 0.2 s move crossfades.
The vertex shader advances each actor's independent phase and crossfade between
CPU-authored clip/speed/phase anchors. CPU phases still integrate the exact scene
delta and remain authoritative for choreography and near-body handoff. Speed
corrections, snaps, clip changes and batch reordering upload fresh anchors; steady
playback does not upload frame attributes every frame, even when roots turn.
A 32-second clock rebase bounds shader precision without restarting animations.
Continuously changing choreography speeds can still require an upload each frame.
This keeps the existing two animation attributes and Ultra's motion-blur budget.
The atlas budget is 48 MiB, released on disable, style replacement or disposal;
unused ready sources retire as the camera/count changes. Preparation and errors
are shown in the panel. Unsupported devices or incompatible geometry keep ordinary bodies and
explicitly report why. Instancing reduces draw/animation work, not triangle count;
source batches use conservative whole-batch visibility rather than per-body culling.
It is not a measured physical-Quest speedup or a promise that 200 dancers run well.
The expensive 200-dancer browser regression is opt-in:
`$env:VRCLUB_CROWD_STRESS='1'; npx playwright test gashouder-qa -g "experimental Gashouder dancer"`.

The roof shell and event truss use merged static meshes; the animated strip display
uses thin instances. On WebGL 2 with instancing, its five colour patterns now run in
the existing material's vertex shader. Static instance metadata and three small
uniforms replace ongoing 272-segment colour-buffer uploads; there is no new mesh,
light, texture or render pass. The original CPU renderer remains the fallback on
unsupported devices or shader failure; a failure reports the restoration explicitly.
Beat timing, update cadence, fog, brightness trims, monochrome, Safe Mode and blackout
are unchanged. This is automatic and separate from the opt-in GPU crowd experiment.

Room bounce, air tint, eye adaptation and particle lighting still receive the exact
pre-master roof mean, without GPU readback. Identical samples are grouped with their
full multiplicity: the five modes evaluate 8, 8, 272, 137 and 12 CPU samples instead
of 272 each. The retained `_gashouderLedColors` array belongs to the CPU fallback,
not a live readback of GPU output. The real-WebGL regression compares all five
patterns (including long-running clocks), safety/dimmer states and a planar mirror:
the measured maximum difference was one 8-bit channel value, with identical CPU
radiance. It also checks zero ongoing colour uploads, failure recovery and the
full desktop/emulated-XR atmosphere path. Same-session synthetic update timings
improved, but exclude normal frame pacing and do not establish headset speedup.

Gashouder's ceiling-laser ribbons also expand in a vertex shader on WebGL 2 with
instancing. One static three-segment ribbon and forty compact beam records replace
CPU-built positions/colours. Aiming, analytic surface intersections, beam lengths,
smoke-sampling directions, medium-density feedback and geometry-update cadence stay
on the CPU. Width, forward scatter and attenuation retain the original formulas;
billboarding uses the actual render-pass eye, including both XR eyes and mirrors.
The existing profile texture, additive/depth behavior, diode colour, safety/master
gates and beam count are unchanged. NOCTURNE and unsupported engines retain CPU
ribbons; a shader failure reports and restores them explicitly.

The real-WebGL comparison measured at most one 8-bit channel value of difference,
including beam-axis views, dimming, Safe Mode and mirror output. Dynamic beam data
fell from 13,440 to 1,280 bytes per forty-beam update (about 90% fewer bytes; still
two uploads). A same-session synthetic loop measured approximately 0.086 ms/update
for CPU ribbons and 0.015 ms for compact GPU records; this is not GPU timing or a
headset frame-rate result. Tests also cover opaque occlusion, CPU restoration,
unchanged smoke directions, both emulated XR eye uniforms and the crowd shader's
clock/Ultra attribute budget on both casts.

Surface pools retain their individual material/depth behavior. LED-wall pixels
still feed CPU air lighting, particle lighting feeds beam density, and crowd
speeds remain continuously phase-corrected. Those calculations have not been
blindly moved to shaders or replaced with approximations.

These are implementation optimizations, not measured headset
performance claims. Software-renderer performance sweeps are useful only for relative
regressions; they do not establish a Quest 3/3S crowd ceiling.
The floor keeps its warehouse environment on all tiers; the separate fallback
cube is only allocated on browser/tier combinations that support SSR. Remote
name tags skip repeat uploads for unchanged names and are only created once
locally enabled, without affecting emoji or multiplayer state.
The five roof rings retain their 128-segment sweep and original sampled normals and UVs,
with 32 segments around each tube. This reduces the merged rings from 166,410 to 40,960
triangles; the tube's maximum deviation from a circular section is under 0.7 mm.
Their appearance and performance on a physical headset have not been compared.
The current mode also omits a fixed bar, balcony/mezzanine, repeated interior arches,
basement and underground facility entrances; these remain distinct scope items,
not implicit reuses of NOCTURNE's similarly named features.

On Quest browsers, the automatic Gashouder crowd is capped at four dancers while an
explicit personal dancer override remains authoritative, and Auto VR refresh rate
targets 72 Hz when supported so the stereo render budget starts at 13.89 ms unless
explicitly overridden in VR Comfort. Quest roof rings, truss tubes and tiny overhead
fixture parts retain the same dimensions and placement with lower radial tessellation;
Gashouder VR omits the secondary spotlight halo pass (relying on pipeline bloom over
the 24 primary pools), bounds LED wall/ceiling XR uploads, applies peripheral fixed
foveation, and uses 3D beam/sheet AABB early-outs plus a 4-frame rotating air-lighting
sample across its eight overhead fog plumes while replaying eased light states on
intervening frames. When a light source or individual projector switches off,
all particles are resampled on that frame so its cached illumination disappears
without clearing other sources; moving beams retain their smooth release. That
shutdown frame can cost more CPU and has not been measured on a physical headset.
GPU background-dancer batches use bounded growing instance
buffers, dirty-checked matrix/animation-anchor uploads, detached carrier-skeleton no-ops, and
conservative per-batch frustum culling. Current clip/phase/speed anchors reuse
Babylon's VAT instance attribute; one additional attribute holds the prior pose and blend start,
keeping Ultra's motion-blur variants within the GPU's attribute budget.
Reducing the dancer count disposes excess
Gashouder dancer instances and releases their per-instance animation state so they
can be rebuilt only if requested again.
