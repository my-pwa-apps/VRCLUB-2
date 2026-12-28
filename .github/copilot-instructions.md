# VR Club — AI Coding Agent Instructions

Moving heads have normal beams and the optional multi-beam filter only. Do not
restore projected gobo controls, textures, meshes or shared fixture fields.
Preset imports validate and discard retired gobo fields from complete older
schemas while preserving the other settings, including the multi-beam choice.

> **Accuracy contract**: this file describes the code as it exists. If you change the
> architecture, update this file in the same commit. A previous version of this document
> described a `js/systems/` module layer and `ModelLoader.createInstance()` APIs that do
> not exist, which actively misled agents working in the repo.

## What this is

A **client-side WebXR nightclub** built with **Babylon.js 9.28.0**, targeting Meta Quest 3S
and desktop browsers. Server-side code in `worker/` comprises the optional multiplayer
relay and Stripe/invitation VR entitlements (D1); desktop preview stays client-side and free.
Development sources are classic `<script>`
files that publish classes onto `window`; `npm run build` preserves their tested order and
emits one minified, content-hashed production bundle with esbuild.

## Load order is a hard contract

`index.html` loads scripts synchronously in this exact order:

1. `js/vendor/babylon.js` — pinned Babylon 9.28.0 runtime
2. `js/vendor/babylonjs.proceduralTextures.min.js`
3. `js/vendor/babylonjs.loaders.min.js` — **required** for `.glb`
4. `js/assetCache.js` — `IndexedDBAssetCache`, `InFlightRegistry`, `fetchWithTimeout`
5. `js/audioUtils.js`, `js/roomAcoustics.js` (deterministic room impulse response, early reflections and voice/foley acoustics), then `js/musicLibrary.js` (`window.MusicLibrary`: user-provided direct audio, relay-resolved Miss Melera Colourizon links and official-player fallback for other SoundCloud saved sets)
6. loaders/factories (`textureLoader`, `modelLoader`, `materialFactory`, `lightFactory`)
7. `js/vjDirector.js`, then `js/showDirector.js`
8. `js/ledPatterns.js`, then `js/barProps.js` (bottle geometry and label atlas; no club dependency), then `js/restroomArt.js` (the restroom's painted poster atlas and placement plan; needs `js/nocturneLogo.js` only at paint time), then `js/venueDressing.js` (entrance stair hall, bar, lounge couch and restroom), `js/mezzanine.js` (steel balcony and stair, and the walking-surface follow) and `js/cityDistrict.js` (the street outside, at street level) and `js/vjDesk.js` (the VJ desk's show, lights and set-player touch panels at the DJ table), all mixed into `VRClub.prototype`
   `js/guestExperience.js` and `js/sessionExperience.js` follow the desk and supply guest touchpoints,
   native credits, phone transfer, confirmed room-invite copying and shared session props.
   Then `js/characterCatalog.js` (generated licensed adult cast and assignments) and `js/characterStyles.js` (room style, local performance override and live model replacement, mixed into `VRClub.prototype`), followed by `js/wardrobeCatalog.js`, `js/avatarDetails.js`, `js/avatarAppearance.js` and `js/avatarEditor.js`.
9. `js/playerHeight.js` (pure player-height maths), `js/avatarRig.js` (the local player's procedural body), `js/djPerformer.js` (the DJ's live set, posed through the rig), `js/crowdDance.js` (the crowd's choreographer), `js/minglerClock.js` (the shared room-time round), then `js/sfuClient.js`, `js/liveAudioClient.js` (event-owned music; no connection until admitted), `js/liveInput.js` (private mixer testing and explicit publishing), `js/networkClient.js`, `js/avatarManager.js` and `js/multiplayer.js` (`ClubMultiplayer`), then `js/lightingPresets.js` (validated local lighting snapshots reusing the multiplayer fixture schema), followed by `js/gashouderVenue.js`, `js/gashouderExperience.js`, `js/gashouderGPUCrowd.js` and `js/laserSheetShadows.js` (selectable Gashouder Amsterdam hall, presets, roof LED matrix, opt-in GPU background dancers and laser-sheet projector shadows).
10. `js/club/01-core.js` through `09-animation-finish.js`, then `10-ui-controls.js`,
    `10-ui-menu.js`, `10-ui-social.js`, `10-ui.js`, `11-audio.js`, `11-avatars.js`,
    `11-crowd.js` and `11-audio-crowd.js` (all under `js/club/`), in that order
11. `js/club_hyperrealistic.js` — final public `VRClub` bridge and LED mixin
12. `js/paymentGate.js` — public `window.VRPayment`, verified access/device management and prepared VR leases
13. `js/immersiveLaunch.js` — `window.ImmersiveLaunch`, the opt-in (`?immersive=1`) in-headset launch
14. `js/ui-init.js` — instantiates `new VRClub()`

`npm test` enforces this ordering, plus "every referenced script exists" and "every class
is exported onto `window`". Run it after touching `index.html` or adding a file.

Every source asset URL in `index.html` carries a shared `?v=` cache-busting token. The test
suite fails if the tokens diverge. Production uses content-hashed app and CSS filenames.

## Commands

### Shared branch integration

Quest and SideQuest include the ADE branch's shared safety, SFU, character-style
and owner-only DEV-room features. Default builds exclude its artwork and pitch services.
The development builder supports `--branding=nocturne|ade` (or `VRCLUB_BRANDING`),
resolved/validated by `scripts/branding.mjs`; explicit CLI selection wins.
`js/venueBranding.js`, loaded before lifecycle, adds ADE's existing yellow logo signs,
DJ fascia and street flags only when built HTML has `data-branding="ade"`.
Lifecycle waits for the artwork alongside model readiness and disposes it.
Only opt-in builds copy `branding/ade/`; never infer this choice from hostnames,
query strings, local storage, admission or event state. Keep NOCTURNE's splash,
logo/show and all deployment/access/SFU paths unchanged. The ADE notice requires
written artwork permission before public publication; no general licence is granted.
Keep each distribution's existing deployment target, metadata and VR access gate.

```powershell
npm start        # dependency-free local server on :8000
npm run build    # content-hashed production site under dist/
npm run start:prod  # build + dependency-free dist server honouring $PORT
npm run check    # node --check every JS file
npm test         # contract test suite (test/contract.test.mjs)
npm run optimize:models  # idempotent model/texture shrink; `-- --check` fails if anything would change
npm run test:e2e # Playwright: production build in Chromium, with a Quest 3 emulated by IWER
```

`npm test` enumerates top-level `test/*.test.mjs` files in `scripts/test.mjs`
before launching Node, so Node 20 on Windows does not depend on shell glob expansion.
CI measures the deployed payload as file bytes (165 MiB), not filesystem block allocation.
Browser tests are slow on software rendering: run only the specs covering your change. CI runs the
tests tagged `@smoke` on other branches, and the full suite in sixteen `--shard` jobs on `main`,
`Quest`, pull requests and manual runs; specs must not depend on file or test order.
Both lockfiles omit `resolved` URLs (`.npmrc`), so an internal registry mirror never enters this
public repository; a contract test rejects any other registry host.

The e2e suite needs no headset. `test/e2e/support.mjs` injects IWER (`iwer`, a WebXR runtime
emulator) as a Quest 3 with two controllers; it also patches IWER 2.3.0's
`getOffsetReferenceSpace()`, which stores the `XRRigidTransform` instead of its matrix and so
ignores every origin offset (teleport, snap turn and `xrCamera.position` writes would silently
do nothing). Drive input with IWER's ids (`thumbstick`, `trigger`, `y-button`), not the
`xr-standard-*` ids Babylon uses. `test/e2e/vr-session.spec.mjs` covers spawn, tracking, ray
select, snap turn and teleport; `test/e2e/vr-parity.spec.mjs` compares the desktop and VR
render state and image at the same pose. The emulator renders mono at 1280x720 on SwiftShader:
it proves behaviour, not headset frame time or stereo comfort.

HTTPS is not needed locally; the Quest browser allows WebXR over `http://localhost` and
over your LAN IP.

## Architecture

### Gashouder entry and preview
The stage laser canopy's five Gashouder stands use Grab3D's CC0 box-truss GLB,
loaded once through the shared model cache and instanced at the rear of the deck.
Projector housings, apertures and beam origins share the same mounts. Failed model
loading reports a notice and retains the procedural trusses; disposal and stale
loads release the container. Fit and Quest performance remain unmeasured on a headset.

`?demo=gashouder` auto-enters a visit-only Techno demo in the DJ booth facing the
dance floor, with 200 visible detailed dancers and the latest Resident episode
at 600 seconds and a visit-only male resident DJ, without changing the saved DJ choice.
Entry reuses `moveCameraToPreset('djBooth')` after initialization.
`VRClubCore` resolves the
opt-in and initial count, `CharacterStyles` resolves its nonpersistent style, and
`MusicLibrary.playResidentDemo()` reuses the feed reader without changing saved
sets or playback checkpoints. No demo notice is shown. Autoplay retries on the
next click/key; the normal Music panel reports status/errors, and existing
safety preferences and ordinary Safe Mode controls remain available. Room/event/immersive
links disable this demo mode; access gates and ordinary entry are unchanged.

VR starts just inside the main entrance facing the stage; `GASHOUDER_VENUE.vrEntry`
also owns the Main Entrance travel position. Ahead-analysis status appears in Show,
Music and VR SHOW, and must reflect the current playing source and a non-silent,
covered preview window rather than stale, paused or CORS-silent data.

Gashouder's three outer-ring tables and six stage-facing stools are present in every
setup, including Architectural. `gashouderSeatingLayout()` owns their positions;
tables use one merged mesh and stools reuse the NOCTURNE balcony model and shared
seat/picking system. Keep the entrance, stage, bystanders and all 200 dancer slots clear.
Headset appearance and cost are unmeasured.

The event stage is a 1.8 m steel balcony with low-clearance space underneath and
twelve-step stairs on both sides. `gashouderStairHeight()` and the walk-surface
follower must keep floor-level guests below the deck, and each tread is a teleport
floor. Deck/treads reuse the balcony's `steelDeck` textures and 1 m UV scale;
supports/stringers use `steelPanel` at 1.5 m. Open tread plates, base plates,
cyan nosings and rectangular stair rails follow NOCTURNE's balcony design, with all
24 stair treads merged into `gashouderStageStairs` (`collisionGroup = 2`).
Only stairs have rails; keep the front open and omit the low-clearance sign.
Tabletop simulated-effect props require explicit consent and apply a
stoppable three-minute personal violet/teal tint, gentle visual ripples, a slight
dizzy sway and optional local music filter. Preserve black and never add flashing.
Never alter shared lighting, analysis or broadcast. External-player audio cannot be
filtered. Headset appearance and performance are unmeasured.
Gashouder ahead analysis (`vrclub.gashouderShowLookahead`) defaults on. A 60-second
energy window biases movements, never drop timing. The silent 4x scanner compensates
its low-pass band to 480 Hz, reconstructs 60 Hz source-time samples and reuses
`VJDirector.createKickPreview` (the live onset test without fixture writes).
Three regular kicks after four kick-less beats arm a timestamped return.
Sampling holes, source changes and seeks discard evidence; pauses invalidate it.
The main player's `seeking` listener increments `_audioSeekSerial` and resets the
scan even for small seeks. Live input reads its broadcast element, never the paused
URL/file player.
The show quiets on a predicted missing kick or after two kick-less beats and
holds its breakdown indefinitely while alternating four subdued eight-bar solos
(downlights, mirror, wall and slow sheets), never a timed rise. The quiet overlay
must preserve those authored fixture choices on hosts and followers.
Groove loops give waves, chases, sheets, columns, mirror, lasers and the roof distinct
eight-/twelve-/sixteen-bar passages; no repeated orbit look may dominate a loop.
Sustained high energy alternates complete Pulse/Ascent phrases without a timed
peak. Crossed crowns, split groups, progressive fills, per-group colour/motion dialogues,
vertical/single-origin colour-locked sheets, coherent/starfield (`mirrorBallRaysActive: false`)
mirror looks, 72x16 physical-aspect LED pictures with dual-tone `ledMulti` harmonies, all six
stage laser-canopy modes (`canopyMode` 0..5), triad harmonies and a stark white monochrome
rig passage reuse the existing rig. `_sampleAirLedWall` samples a 14x4 grid along Gashouder's
curved 25.8 m backdrop arc, and plume medium-density feedback aggregates across all active
smoke emitters once per frame. Selected ordinary cue hues cycle
on entry and stay fixed through recomposition/resumption; followers and promotion
retain the host's colour snapshot. Peak/Afterburn keep their authored colour.
Soft/medium returns resume the interrupted cue's remaining bars, while strong
returns start a fresh peak progression. Source/seek changes and explicit movements
discard the continuation. Host snapshots carry the resumed position and gathering
ramps to late followers.
`ShowDirector.gashouderLook` exposes automatic-only roof and smoke metadata.
The physical desk's LIGHTS > BRIGHTNESS / SHEET > ROOF LIGHTING page edits
`gashouderRoofActive`, `gashouderRoofBrightness`, `gashouderRoofPattern` and
`gashouderRoofColorIndex` through `toggleLightControl`. Pattern/colour -1 follows
the show; colour -2 uses the wall and spot colours together; explicit choices
override it. The roof is independent of wall on/off
and brightness. These settings share and restore through the existing fixture
schema and migrate in complete older presets, including the phone validator.
Safe Mode dims/caps boosts and master zero remains black.
The existing roof grid has independent ramped `roofLevel`/`roofMode`; a canopy
solo darkens the wall and quiet roof looks ignore synthetic kick punches.
Ordinary and quiet cues retain visible architectural roof accompaniment after
show-master/Safe Mode dimming; roof solos and confirmed peaks keep brighter headroom.
The rendered roof pattern's mean pre-master RGB feeds the existing capped ambient
bounce, air tint, eye adaptation and overhead plume/haze particle lighting, including
wall-dark solos; apply the master once. Keep the
roof's existing fog behaviour and direct brightness.
Gashouder's five roof colour patterns use a vertex-material plugin on WebGL 2 with
instancing: static instance metadata replaces colour-buffer uploads, with unchanged
CPU beat/control cadence. The exact pre-master mean remains on CPU, grouped by
identical samples (8/8/272/137/12 per mode), never a sparse approximation or GPU
readback. `_gashouderLedColors` is only the CPU fallback buffer on this path.
Unsupported engines keep the original renderer; shader failure visibly restores it.
The conical roof panels reuse the loaded ceiling PBR maps rather than a flat preset.
Real-WebGL tests cover colours, long clocks, mirror output and fallback, and the
atmosphere test covers desktop/emulated XR. Physical-headset cost is unmeasured.
Gashouder ceiling lasers use a static three-segment thin-instance ribbon on WebGL 2.
CPU aims, analytic intersections, beam lengths, `_airDir*` smoke inputs and medium
feedback remain authoritative; two vec4 records replace full position/colour uploads
(1,280 versus 13,440 bytes for forty beams). The vertex plugin preserves the profile,
width/scatter/attenuation and additive depth behavior, using each render-pass eye
including mirrors. Unsupported engines/NOCTURNE retain CPU ribbons; shader failure
reports and restores CPU geometry/material on the same mesh. `batch.positions/colors`
are fallback-only on the GPU path. Real-WebGL parity/occlusion/fallback and both
emulated-eye bindings are tested; physical-headset performance remains unmeasured.
Smoke alternates light air, continuous output, all-emitter 16-beat Ascent bursts and
stage/ring regions on the eight existing emitters, with smoke-off recovery passages. Region selection never
redistributes unused output; immersion boosts scale proportionally and personal
reduction/tier budgets still win. Manual handoff restores the normal controls.
Fog-machine particles cushion at walkable surfaces, shed nozzle momentum and roll
sideways above the floor; low puffs retain room bounce instead of disappearing through
opaque depth. Additive spot beams/pools use fog-disabled materials and bounded floor
emission to preserve fixture hue through ACES; pool glow writes no depth.
The chase prepares stage smoke continuously before the sheet reveal; column fills
use both regions. Do not infer visible smoke density from short-audition particle counts.
No light, mesh, render pass or particle capacity is added.
Only credible imminent returns permit a
strobe-free gathering cue; only real returning kicks trigger graded soft/medium/
strong one-bar landings (first kick if armed, otherwise two). Ordinary phrases
never enable strobes, shutters or Warehouse flashes. Strong returns alone earn
the short governed accent, followed by sixteen strobe-free afterburn bars retaining
the peak's colour and lighting presence independently of the DJ's five-beat gesture.
A genuine break can interrupt that passage. Explicit macros, holds, Safe Mode and host authority
remain unchanged. Host-owned `gather`/`softReturn`/`mediumReturn`/`release` cue names
reuse existing snapshots; followers never pick local transitions.
Gashouder's sole selectable show is Gashouder (`gashouder`, formerly Classic);
other venues keep NOCTURNE and AESTHETIC. Immersion (`monolith`) remains in
source but is unavailable through controls or room snapshots. Old host snapshots
map to Gashouder and may not correspond to the same cue. Safe Mode and reduced
smoke stay personal.
Gashouder's separate laser-sheet projectors sit on side brackets on the outer canopy
stands. Their 64 m fans sweep downward from a 0.12 rad pitch, with +/-0.10 rad
pitch and +/-0.12 rad yaw, passing through dancer height and back above it.
Smoke samples the same moved projectors. A slower arena sweep and 0.08 rad follower
trail keep the crossing within the existing speed limits. The depth-tested fans
are occluded by dancers; a material plugin adds a narrow colour band to NPC and
GPU-crowd surfaces at the same fan planes. `LaserSheetShadows` renders a 512-pixel
depth map per active projector with the same skinned and GPU-VAT material poses.
The fan and its haze layer sample those maps per pixel; CPU-lit smoke and dust
sample depth at particle centres. Desktop renders every frame and reads back at most
eight times per second per projector; VR renders every third frame and reads back at
most four times per second, keeping the projection matched to the last rendered map.
Babylon's WebGL readback is synchronous despite returning a promise.
The projector targets exclude the desktop prepass and camera post-processing,
temporarily clear `scene.prePassRenderer` and `scene.needsPreviousWorldMatrices`
around readiness/render passes so shared caster materials never overwrite the
main camera's object-based motion-blur history, and strip themselves from XR
eye-camera `customRenderTargets` so VR neither triples the shadow pass nor
disposes the targets on XR exit.
The sprite approximation is not continuous volumetric
transport; only NPCs cast, and other dancers do not shadow the surface band.
Readback failures and shader fallback are reported, targets stop on blackout and
are disposed with the club. NOCTURNE is unchanged. The two extra geometry passes
and readback have not been measured on a physical headset.
Moving-head lenses, cones and multi-beam prisms use three thin-instanced batches in Gashouder,
skipping unchanged matrix, colour and clip uploads independently.
Their first populated upload invalidates material attributes once: startup readiness can
compile an empty batch without `instanceColor`, otherwise leaving desktop optics white
until a VR/tier recompile. Keep the rendered RGB/dimming regression.
The batch flush reuses lens/yoke/head world matrices forced by the current spotlight pose
update; only force them again when no pose update ran for that frame.
High-poly circular roof and event trusses (`gashouderRadialRoofTrusses` and
`gashouderCircularEventTruss`) use four cardinal-sector submeshes for per-eye frustum culling,
while low-poly shell meshes remain single draws and the ceiling LED batch refreshes its static
thin-instance bounds instead of forcing active-mesh selection.
Gashouder surface pools and halos retain their original individual meshes,
materials, brightness and depth behavior. Smoke
particle beam candidates come from a conservative spatial index over the same
AABBs, and laser-smoke lighting reuses the rendered ribbon direction;
overhead laser clamps/housings/emitters, fog LEDs and mirror-ball pinspot parts use
hardware instances; and Gashouder merges PA/bin rigging plus untextured bass-bin trim
submeshes while keeping each stack's scoped `speakerLight_*` separate.
Mirror facet reflections compact only visible valid instances for drawing while retaining
the full ray/spot physics arrays; empty batches hide their source geometry.
Crowd attention samples avoid callbacks and array searches while preserving selection ties.
The VJ desk skips idle proximity/control/signature work outside its frustum, but
booth light-hold renewal, squeeze edges, press expiry, active drags and held-hand easing continue offscreen.
The paired bass bins reuse matching GLB texture slots by URL/material/slot and dispose
superseded copies; each bin still owns its distinct mesh and scoped speaker light.

### Gashouder roof
The five merged roof rings retain Babylon's 128-segment sweep, material and sampled
normals/UVs while using 32 tube segments. This reduces 166,410 triangles to 40,960;
the largest tube's maximum deviation from a circular section is under 0.7 mm.
The real-Babylon venue test compares the sampled geometry and topology to the original.
Headset appearance and performance are unmeasured.

### Gashouder experimental crowd
The personal dancer override supports 0..200; automatic tier counts and the
Architectural/Soundcheck caps are unchanged. The first 24 sources remain distinct;
placements avoid the side stairs, and additional spread-out positions repeat those sources and use
the same independently animated bodies. Extras load one at a time, are disposed
when no longer needed, and pause while character-style replacement is in progress.
Warn that high counts may severely affect frame rate or exhaust memory; no Quest
capacity or performance is guaranteed. The DJ and bystanders are not counted.

With the GPU experiment off, Gashouder single-clip floor dancers more than 6 m away
and over 150 degrees behind the player pause skeletal evaluation; they resume before
115 degrees. Their clip phase advances on Babylon's animation clock, including speed
changes. Roots, colliders and local simulation continue; repertoire dancers, guests,
the DJ and network actors are unchanged. GPU crowd, any mirror, active laser sheets
or projector targets, other custom render targets and multiple active cameras restore
all held clips before use. Keep the real-Babylon phase and emulated-eye turn tests.
The physical-headset benefit and behavior remain unmeasured.

`js/gashouderGPUCrowd.js` is the optional personal GPU background-dancer experiment,
loaded after `gashouderExperience.js`. It defaults off (`vrclub.gashouderGPUCrowd`),
requires WebGL 2/half-float vertex textures, supports both casts, and leaves
NOCTURNE, the DJ and remote people alone. Beyond 12 m, source-specific
thin-instance bodies replace drawing/animation evaluation of repertoire dancers,
single-clip dancers and outer-ring bystanders;
inside 10 m they restore the same clip/phase. Roots, colliders, shadows, attention
and `CrowdDance` decisions remain authoritative. Incremental 20 Hz bone baking,
per-frame interpolation and 0.2 s crossfades retain all thirteen moves independently.
Atlas memory is capped at 48 MiB; unused sources, toggles, style replacement and
club disposal release resources/cancel preparation. Errors restore ordinary
dancers and surface in DOM/VR status. Never flip `doNotInstantiate` globally or share a single dance phase.
Batch materials use Babylon's `SerializationHelper.Instanciate` to share source
textures without cloning embedded GLB texture wrappers; retain detailed clothing,
alpha-tested hair and fitted accessories/prints, and never dispose shared textures.
Current clip/phase/speed anchors share the existing VAT instance attribute; only the
previous pose/blend-start adds an attribute, leaving room for Ultra's four motion-blur
previous-world attributes on 16-attribute GPUs. Keep the real-render Ultra regression.
Shader time advances independent actor phases/crossfades between exact CPU anchors;
CPU scene-time integration, phase corrections and near-body handoff remain authoritative.
Steady playback skips frame uploads, including during root turns; speed/clip/snap/order
changes and a 32-second precision rebase upload anchors. Continuously corrected
speeds may still upload each frame. Reuse matching/order arrays; do not add a global
dance phase or another instance attribute.
Batch culling is conservative; physical-headset benefit/cost remains unmeasured.

### `js/assetCache.js`
Shared caching primitives used by both loaders:
- `IndexedDBAssetCache` — never rejects on init, wires `tx.onerror`/`tx.onabort`/`request.onerror`,
  TTL-expires entries, and **degrades to download-every-time** on `QuotaExceededError`
  instead of breaking startup.
- `InFlightRegistry.run(key, factory)` — de-duplicates concurrent downloads of the same URL.
- `fetchWithTimeout(url, { timeoutMs, ...init })` — `AbortController`-backed hard deadline.
- `fetchAssetFingerprint(url)` — the server's ETag / Last-Modified / length for a file (a HEAD with `cache: 'no-cache'`),
  or null when unknown (offline, no validators). `IndexedDBAssetCache.put(url, payload, meta)` stores it beside the
  payload and `getRecord(url)` returns both. **`ModelLoader.loadOrDownloadModel()` uses a cached GLB only while its stored
  fingerprint matches the server's** (or the server cannot be asked); otherwise it downloads again with `cache: 'no-cache'`.
  An entry stored without one counts as changed. The cache is keyed by URL and GLBs are rebuilt in place, so before this
  a returning visitor kept the old street (pavement over the new entrance stair) for the 30-day TTL. `scripts/serve.mjs`
  sends a weak ETag and Last-Modified on every file; GitHub Pages sends its own. Textures do not do this yet (see below).

Any new network-backed asset type should reuse these rather than hand-rolling IndexedDB.

Venue texture sets are `restroomTiles` (1K), `restroomPlaster` (512), `stageRust`
(512), and `brushedCeiling` (1K, replaces the active `ceiling` URL). Rebuild with
`node scripts/build-venue-textures.mjs`; exact CC0 sources/hashes live in each
set's `provenance.json` and ASSETS.md. The obsolete `textures/ceiling` source set
is excluded from production; `brushedCeiling` remains included.
`VenueLayout.restroom.tileHeight` is 1.5 m.
Lower tile faces merge into one noncolliding opaque mesh over the original solid
walls; hall-side finishes preserve the doorway and club-facing brick. The DJ
platform keeps its original anti-slip top/collider; `djWoodWorktop` reuses bar wood
2 mm above the unchanged table. Do not add lights or change contact heights.

`ModelLoader.loadAssetContainer(url, scene)` shares `loadOrDownloadModel()`'s binary
cache, fingerprint, 120-second body deadline and disposal signal, parses a temporary
`.glb` blob, and revokes it on success/failure. Equipment, `_loadAvatarSource()` and
`AvatarAppearance.loadPreview()` use it; the editor passes the club loader even for
its separate preview scene. Standalone previews own/dispose a temporary loader.
Catalog/crowd/DJ/wardrobe bytes use `VRClubModelCache`, not a second avatar database.
Existing decoded-source sharing and wardrobe retirement remain mandatory; uploaded
private/shared models retain their separate persistence and consent paths.

Ceiling service pipes are merged once as `ceilingServicePipes`, with the same pipe
material, world geometry and pick/collision behavior (three draws become one).
Do not merge animated fixtures, interaction targets or separate visibility districts.

### `js/club/` and `js/club_hyperrealistic.js`
The VRClub implementation is a classic-script inheritance chain grouped by lifecycle,
rendering, environment, fixtures, animation, UI, and audio/crowd responsibilities.
The UI branch is `VRClubControls` → `VRClubMenu` → `VRClubSocialUI` → `VRClubUI`;
the audio/crowd branch is `VRClubAudio` → `VRClubAvatars` → `VRClubCrowd` →
`VRClubAudioCrowd`. These eagerly loaded modules preserve the final public class APIs
and inherited static settings; do not lazy-load them or duplicate their methods.
UI controls own lighting/host/safety gates, menu owns drawing and selection, social
owns network pages and the wheel, and `10-ui.js` owns seats, pointer routing, music
transport, comfort and camera travel. Audio owns the graph/detectors/acoustics,
avatars owns sources/custom bodies/DJ, crowd owns placement/visibility/shadows/dance,
and `11-audio-crowd.js` owns the bartender, bar regular, mingler and diagnostics.
`test/club-sources.mjs` aggregates each branch for isolated stub-based harnesses;
production still derives the full eager order only from `index.html`.
Layers stay around 1,500 lines (`08-animation-fixtures.js` is the largest at ~1,600), and no
function in `02-lifecycle.js` / `08-animation-fixtures.js` exceeds ~215 lines. `init()` and
`updateSpotlights()` are orchestrators over named per-phase methods; add new phases as
methods rather than growing them again. `club_hyperrealistic.js` defines the final public class and
mixes `window.LEDPatterns` into its prototype. `updateAnimations()` is a thin orchestrator.

Key lifecycle members:
- `this.initPromise` — the constructor stores `init()`'s promise; failures surface a retry
  splash via `_handleFatalInitError()`. Synchronous constructor failures are reported by
  `ui-init.js` on the splash before an instance exists; retry reloads the page. A WebGL
  failure includes browser graphics guidance. **Never** drop this promise.
- `this.ready` — `true` once `init()` resolves. The DJ console and PA GLBs keep loading after
  that (`this.modelLoadPromise`); `#vrButton` reads "Preparing VR…" until they settle and
  `scene.whenReadyAsync()` resolves (30 s ceiling), because their main-thread parsing stalls
  frames. It is the only XR entry point (`disableDefaultUI: true`).
  It is hidden until immersive-VR support is confirmed. Unsupported devices keep the
  **Access** menu for account/device management but cannot prepare VR.
- `dispose()` — stops the render loop, removes listeners, closes the `AudioContext`,
  revokes blob URLs, tears down the UI timers and disposes scene + engine.
- `visibilitychange` stops the render loop when the tab is hidden and not in VR.
- `engine.onContextLostObservable` shows a toast and reloads (the engine runs with
  `doNotHandleContextLost: true`).

### `js/ledPatterns.js`
The LED wall's 20 `pattern*` implementations (exactly the playlist in `updateLEDWall()`;
unreachable patterns were deleted, including a 15 Hz full-field strobe) plus `updateLEDPanel()`,
`extractSetDjName()` and the stateful
palette/shape helpers. It publishes `window.LEDPatterns`; `club_hyperrealistic.js` mixes
that map into `VRClub.prototype` after defining the class, preserving the club instance
as `this` without wrappers or call-site changes.

The wall deliberately does NOT show the NOCTURNE logo or the DJ's name any more. A marquee pattern (index 20) did, and was removed at
the owner's request after it proved unreadable on a 21x10 grid (a 3x5 wordmark does not fit eight letters in 21 columns, and a scroll
that covered only part of the word per act never showed it whole). Do not bring it back without a legible design (white on black, whole
words, centred above the booth). `LEDPatterns.extractSetDjName()` and `inferSetDjGender()` stay: they conservatively extract a
high-confidence DJ name from the active set's metadata (`nowPlayingLabel`, saved set name, or known artist feed/stream URL), never
prepending `DJ` unless `DJ` is explicitly part of that artist's real name, and return `null` whenever uncertain; the booth DJ's
male/female look follows the set through `syncDJFromSet()` only when that is certain.

`patternUndergroundSequence` (index 18, the `theWave` look) is a 38-bar, six-scene film
(DESCENT, SIGNAL, CONCRETE, HAZARD, DATAFALL, SUB) clocked from `vjDirector.beatNumber` /
`barPhase`, so scenes change on bar lines. Rules when editing it: every scene writes a shared
"fresh" buffer and one persistence pass gives the phosphor trail; scenes dip through black
rather than cut; nothing may flicker above 3 Hz per panel or step the whole field abruptly
(`test/unit.test.mjs` simulates the full loop and enforces both). The show gives it a full
38-bar solo. Its beat origin survives another pattern taking the wall; the scene frame
counter detects that interruption only to clear stale phosphor trails. Only its first frame
or a reset beat clock starts a new film, never a slow frame or headset hitch.
The retained, unavailable Immersion code uses its cue position so the film starts
at DESCENT on entry; available shows use the original clock.
DATAFALL runs staggered drops on every column; gaps come from the drop cycles,
never a fixed mask that permanently disables columns.
New patterns are appended to the playlist: looks refer to them by index.

`patternWarehouse` (index 19) is the wall as a club screen: eight beat-cut shape programs
(bars, blocks, rings, slats, diamonds, scan, checker, radar) picked on bar lines from the
music's energy (the Show Director's slow EMA blended with live bass). One colour, multi-colour
(`ledMulti`: the wall colour, its complement `ledAccentColor`, white-hot) or black and white
(`ledMonochrome`). It is the only pattern allowed to FLASH, and the flash is governed:
the room-wide `VRClubCore._tryClubFlash()` gate accepts its flash at most every 0.4 s
whatever the tempo, shapes step at most 2.5 times
a second (every other beat above 150 BPM), no program lights more than ~85% of the wall, and
Photosensitive Safe Mode keeps the motion but removes the flash (slow attack, lower peak,
lifted floor; nothing crosses half brightness). `test/unit.test.mjs` enforces all of it with
failing-when-removed checks on the gap, the stride and Safe Mode. Never raise a rate, add a
second flash source, or make a program change on every beat of a fast track without re-running it.

### `js/avatarRig.js` — the player's body
`AvatarRig` poses ONE person on the shared UE-mannequin dancer skeleton (`club-dancer-female`,
`club-dancer-male`, `club-dj-male`, `club-dj-female`). Those GLBs carry only a
dance or DJ-idle clip, so there is nothing to play for walking, turning or reaching: the rig
poses the skeleton every frame from where the player is, where they look and (in VR) where
their hands are. `VRClub._updateLocalPlayerBody()` builds the local pose from the camera and
the XR controllers. Remote guests keep their assigned modular skeleton: `AvatarManager` plays
its clips and uses `AvatarRig.createTrackedArms()` for an arm-only view of that existing body.
The helper reuses the world-matrix cache, two-bone IK and hand orientation methods without
creating a second avatar, disposing clips, cloning materials or changing the lower body.

What it does: planted gait (stance feet slide back at exactly the player's speed, swing feet
lift and step, two-bone IK to the ankles), hips that follow the eyes with a dead-zone and a
turn-in-place, head/neck/spine sharing the remaining twist and pitch, arm swing against the
legs, VR arms IK'd to the controllers with the hand taking the controller's orientation,
crouch and flight from the same root-height maths, and the torso backing off as you look
down (the body mesh is open at the neck). The body's height is the player's own eye height in a headset
(`club._bodyEyeHeight()`: `playerEyeHeight` when known, else 1.7 m; desktop is always 1.7 m because its camera is).
`_updateLocalPlayerBody` calls `rig.setEyeHeight(_easedBodyEyeHeight(dt))` every frame: the height approaches the target at 0.3 m/s (`_bodyEyeShown`, also what the mirror double uses via `_shownBodyEye()`), and the rig refits only past a 4 cm difference. Refitting measures facing with root rotation reset to zero; measuring a player's current turn changes the bind-forward direction and can reverse the mirror body. The height
comes from `js/playerHeight.js` (pure maths, `window.PlayerHeight`): while standing (not Seated mode, not on room
furniture) `Mezzanine._trackPlayerHeight()` feeds each XR frame's head height to a `HeightEstimator` (80th percentile of
a 90 s window), and an estimate under 1.35 m is taken for sitting and ignored, so somebody who sits without Seated mode
keeps the standard body. VR menu MEASURE EYE HEIGHT takes the median of the final second of a three-second stand
from the physical base reference space, without virtual surface offsets or Seated mode's lift. It measures eye
height, not crown-to-floor stature; an unexpectedly low reading requires checking the headset's physical floor
calibration, not adding a guessed stature offset. Both save
`vrclub.playerEyeHeight`. Sitting on tagged room furniture sets `pose.seated`; that separately lowers the pelvis
onto `seatY`, fixes the body to the furniture's facing and plants both feet on its floor.

**Seated mode** (`vrclub.seatedMode`, VR menu comfort page, personal and never host-gated, not on the sparse splash): the
player sits, the avatar stands. `PlayerHeight.SeatedLift` follows a 2 s average of the real head height and eases a lift
(at most 0.5 m/s, 4 cm dead-band, never more than 1 m) up to the body's standing eye height; `_xrHeadHeight()` returns the
tracked height plus that lift, so the walking-surface follower, the collision body, seat entry and preset travel all raise
the VIEW (not the virtual floor) without another code path. The lift snaps to zero on room furniture (it has its own pose)
and falls away when the player stands. Never apply it anywhere but `_xrHeadHeight()`.

Rules when editing it:
- **World-space rotations only.** Every pose step is "rotate this world vector onto that
  one", converted to a local quaternion through the parent's world matrix. Never assume which
  bone axis is forward, and never reintroduce per-bone Euler maths. Facing and which side is
  "left" are measured from the skeleton at construction (`yaw0`, `yawDir`, `sideL`).
- **It owns a world-matrix cache** (`W`, `pos`, `Lq`). Calling Babylon's `computeWorldMatrix`
  per rotation cost ~3,400 calls and 5 ms a frame; the cache costs ~0.25 ms. Only the final
  quaternions are written back to the nodes, once per frame. Setup filters Babylon's single
  parent-first hierarchy walk and records direct children; do not restore depth sorting or
  the old O(nodes² × depth) descendant scan. Limb segment lengths are cached per upper joint
  (and invalidated on `setEyeHeight()`), never measured with `Vector3.Distance` per frame.
- **Share the crowd's materials.** Do not clone them: a cloned PBR material clones its
  textures, which never become ready for an embedded GLB image, so the mesh silently never
  draws (`Mesh.render` is still called, which is misleading). A per-guest tinted copy was
  measured at 38 new shader effects and ~3 s of invisibility for three guests.
- No per-frame allocation, and nothing in it may toggle a light or touch a material.
- `AvatarRig.enableFrustumCulling(root, meshes)` installs one conservative root-space
  motion envelope for shipped NPCs and ordinary procedural rigs (including the local
  mannequin), tested against animated skin across the shipped cast.
  It leaves geometry bounds intact for sizing and
  fitting, and tests the actual render pass's frustum (eyes and mirror separately).
  Do not restore bind-pose culling or unconditional activity. Uploaded/fallback rigs,
  remote guests and the first-person/mirror double retain their existing policy.
- VR hands are written against the WebXR pointer pose (forward and up) and have only been
  exercised with synthetic poses. Check them on a headset before trusting the roll.
- `test/rig.test.mjs` runs the real Babylon and the real GLB headless (no stubs, because a
  stub cannot tell a sliding foot from a planted one) and enforces planted feet, a real
  stride, rigid limbs, head tracking, the turn dead-zone, crouch, reach and a 2 ms ceiling.
- `pose.lean` (optional, 0..0.6 rad, default 0) bends the spine forward over the hips (spine_01/02/03 share it
  0.4/0.35/0.25). The head stays over the eye point, so leaning moves the HIPS back. Only the DJ uses it.

### `js/djPerformer.js` — the DJ at the decks
`DJPerformer` is pure behaviour (no Babylon): each frame it turns the music into an
`AvatarRig` pose. `VRClub._spawnPerformingDJ()` builds the rig on the DJ's container (falling back to the file's
`Idle_Loop` clip if the rig refuses it) and `_updateDJ(dt, audio)` (from `updateDancers`) feeds it `beatPhase` (from
`barPhase`), `bar` (`vjDirector.beatNumber / 4`), the kick band's `energy`, `bpm`,
and a celebration edge. In Gashouder, `ShowDirector.musicTransition` owns that edge:
the DJ consumes each fresh confirmed strong return once, using exactly the light
show's decision. Forecast loudness, soft returns and movement timers never celebrate.
Other venues use the show's release/ignition edge. Nearby guests do not interrupt the performance.
- Activities: `mix` (a deliberate jog-wheel nudge plus a turn-hold-release mixer gesture), `cue` (a headphone cup held
  to the ear, PALM on the cup: the thumb side points back, so the back of the hand faces outward; a unit test fails if
  it reverts), `tweak` (alternating hands on knobs rather than mirrored wrist loops),
  `crowd` (looking out with both hands resting on the console), `handsUp` (one five-beat staggered raise, hold and return on a
  drop, `CELEBRATION_BEATS` = 5, about 2.5 seconds at 120 BPM, palms facing the crowd, never repeated beat pumping; at most once per `CELEBRATION_COOLDOWN` = 24 s,
  never from sustained loudness alone).
  The hands-up gesture always finishes its full five integrated beats before returning to the decks, so an early bar line
  cannot cut it short and tempo changes cannot jump its pose.
  Regular activities change on bar lines; the drop can cut in. With no music the DJ keeps its own 118 BPM
  and never throws its hands up.
- Both target and eased hand directions are normalized and orthogonalized before use.
  The performing player's network poses must pass the relay's unchanged hand-frame validation,
  including during activity transitions; resident and shared hands use the same pose.
- A short nod and knee compression land just after each beat and deepen with energy instead of following a continuous
  cosine. Their tempo-integrated phase follows detector corrections at at most 0.12 beats/s
  instead of freezing or snapping with a missed kick. Audible state holds for two beats
  (at least one second), like the crowd, before returning to the silent clock.
  Subtle gaze and breathing offsets keep held poses alive. Everything is eased; the pose object and its hands
  are reused (no per-frame allocation). Knob and jog gestures use an integrated beat clock;
  never multiply elapsed set time by the current BPM, which jumps when tempo estimates change.
- **Placement is measured, not guessed.** The desk is `console_final`'s world bounds (`_djDesk()`, with a fallback);
  the DJ's eyes stand 0.18 m behind its near edge on the 0.5 m riser, eyes at 93% of the look's height. Both DJs' arms
  (~0.49 m shoulder to wrist) reach every knob only from there with the activity's lean; further back they stop short.
  `test/rig.test.mjs` drives both DJ GLBs on the real Babylon and fails if any knob or jog target is missed by 3 cm, the
  hips enter the table (z -19), a foot leaves the riser or a frame costs over 2 ms. Retune against it, not by eye.
  Headset cost is unmeasured (~0.05-0.3 ms a frame on desktop SwiftShader).

### `js/crowdDance.js` — the crowd dances on the beat
The Quaternius dancer files (not the three Mixamo files, not the guests) carry fourteen authored moves: the retargeted
`Dance_Loop` and thirteen procedural grooves (`Groove_Bounce`, `_SideTap`, `_Clap`, `_ClapUp`, `_Pump`, `_Twist`, `_HandsUp`,
`_Sway`, `_ArmsWide`, `_ArmsUp`, `_Still`, `_Roll`, `_Skank`) authored by `synthesize()` in `scripts/build-crowd-glbs.mjs` straight onto the modular rig: hips, spine and
head angles plus wrist and ankle targets solved with two-bone IK, at `GROOVE_BPM` 120 and `GROOVE_FPS` 20, every loop a
whole number of beats with a beat on its first key. A groove drives EXACTLY the bones `Dance_Loop` drives (Body, spine,
neck, head, shoulders, arms, wrists, legs, the free feet), so switching between them never leaves a joint in the last
clip's pose. `Groove_Still` remains in the files for compatibility but is deliberately excluded from the live
repertoire: an enabled floor dancer must always move, even while kick detection is absent. `mirror` in `CAST` mirrors
the grooves too. **Hands are oriented, not just placed**: a groove hand may carry `thumb` (which way the index side
faces), which rolls the palm about the fingers. Both claps keep the PALMS facing each other and touching (thumbs up,
fingers forward and a little up in front of the chest; fingers up and thumbs back above the head), never the edges or
backs of the hands; `Groove_ArmsWide` shows open palms up and `Groove_ArmsUp` palms forward. `test/rig.test.mjs` measures
the palm normal on every dancer and fails if a clap's palms stop facing each other. `node scripts/build-crowd-glbs.mjs
--refresh-static --optimize` re-authors `REFRESHED_GROOVES` (every groove now) and `Dance_Loop` from the local guest
sources on the shipped dancers without the asset packs
(and rebuilds the recoloured variants from them).
- **Natural motion, not a metronome.** Three layers, each measured. (1) *Authoring*: `dip(beat)` is a bounce that lets go of
  the beat slowly and falls into the next faster (smooth through the beat), and the parts FOLLOW the hips by shifting it back
  (chest ~0.06 beat, head ~0.13, hands ~0.18: overlapping action). `Groove_Bounce`, `_SideTap` and `_Pump` are eight beats
  long and `_Twist` four: the weight and the head wander through the phrase, the bar line is pressed harder, a SideTap bar
  starts on the other foot. Pump alternates overlapping, eased 1.5-beat raises and returns,
  so one hand stays up ON every beat without the old quarter-second swaps and 44–59-degree arm snaps.
  The real-rig regression also limits rotation per 50 ms to <0.65 rad.
  Contact moves (the claps) keep their beat-exact contact; only the body around them lags. (2) *Per dancer* (`createDancer`):
  `lag` (-0.02..+0.06 beat, up to ~30 ms at 120 BPM, mostly behind) so nobody is exactly on the grid, and `phaseOffset` (a
  whole beat of the move's phrase, drawn when the move changes) so a floor doing the same eight-beat move is not all stepping
  the same way at the same instant; `step()` aims at `((beat - lag) * k + anchor + phaseOffset) / beats` and the phase lock
  is unchanged. Whole-beat offsets keep every contact on the beat, in half time as well. (3) The rig and unit tests
  (`test/rig.test.mjs`: feet planted, palms meet on the beat, a fist up on every beat, seamless eight-beat loops on four real
  dancers; `test/unit.test.mjs`: lag bounds, offsets, phase lock including each dancer's own lag). It is authored motion on
  desktop SwiftShader renders: it has not been seen on a headset, and "hyperrealistic" is a judgement the numbers cannot make.
- **No beat at all** (`step()`'s `false` pulse): most dancers sway (`Groove_Sway`, `FREE_SWAY_WEIGHT` 3), and a stable few
  open their arms wide or reach up high (`Groove_ArmsWide` / `Groove_ArmsUp`, `freeWeight`, `freeSpeed` 0.45), chosen
  by each dancer's `taste` by `_pickFree()`. A choice is held for `FREE_HOLD` (18-40 s of `music.time`) before it may
  change, and the free moves are never picked while the kick or the rhythm band has a pulse. A dancer whose file lacks
  the new moves still sways.
- `CrowdDance` is pure (no Babylon). `MOVES` gives each move its `beats`, `anchor` (where a beat lands: `Dance_Loop`
  dips half a beat in), pick `weight`, the `energy` it suits, and `build` / `drop` multipliers; the free `Groove_Sway`
  is what every dancer does without a beat. `step(dancer, music, frac)` returns the move and a speed: `bpm / 120`
  (halved at half time) corrected by the phase error in beats (x0.8, clamped +-60%; over 0.9 beats it jumps, a visible pop, so
  only a real tempo jump gets there), so knees
  bend and hands clap ON the club's beat grid (`vjDirector.beatNumber` plus the bar-phase fraction). A half-time clap
  lands on 2 and 4 (`halfAnchor`).
- Choosing: per-dancer taste and stable response/drop-response personalities, a change only on a bar line after 4-8
  bars, less of a move below its energy, claps x5 in a build (the countdown or the ascent movement), varied authored
  hands-up, pump, clap and bounce reactions on a drop (the release or ignition starting,
  which cut in at once). The kick is present while real onsets keep coming (`lastRealOnsetAt` within ~2.5 beats) and
  returns   after two in a row (`onsetStreak`). A trusted beat remains present for seven kick-less beats (the same threshold at
  which the Show Director declares a breakdown), so a missed onset or render hitch cannot send the floor idle early;
  the analyser's audible state is also held for two beats so one sparse frame cannot flip it.
- **Nobody changes on the same frame.** When the pulse changes (the kick goes, hats take over, the kick returns) each dancer
  follows after their own `reactDelay` (0.1-0.9 s, stable per dancer, measured in `music.time`), carrying on as they were
  until then; a drop is the exception and cuts in at once. And `_updateCrowdDance()` lets at most
  `CROWD_STARTS_PER_FRAME` (2) dancers START a new clip in a frame: starting one builds an animatable per bone, and a dozen in one frame
  was a visible hitch (it read as the dancers resetting or skipping). A dancer whose clip is not yet the move the
  choreographer holds simply waits a frame or two (`next !== group`), then starts it at `decision.target`. The e2e spec
  drives `music.time` from its virtual clock, and measures phase error only for dancers on the clip of their move.
- **`step()` takes a three-state pulse, not a boolean.** `music.beatPresent` (the kick) gives `true`; failing that,
  `music.rhythm` (`VJDirector.rhythmPresent`, see `js/vjDirector.js`) gives `'rhythm'` — hats, a snare or a synth
  keeping time through a kick-less breakdown; neither gives `false`. Only `false` drops every Quaternius dancer onto
  the free `Groove_Sway` at `FREE_SPEED`, off the grid: a breakdown that still has audible rhythm now keeps the
  floor on-grid instead, just lighter. `RHYTHM_WEIGHTS` reweights `_pick()` during `'rhythm'` — `Groove_Sway` far
  more likely (it also doubles as an on-grid move here, not only the off-grid fallback), `Groove_HandsUp` excluded
  entirely (nobody throws their hands up to a hi-hat) — and free moves, excluded outright while a kick is present,
  are allowed back into contention so a `'rhythm'` frame can still choose one without forcing it. `true` behaves as
  before: free moves excluded from `_pick()`, normal weights.
- The historical Mixamo slot ids remain for layout compatibility but now resolve to
  CC0 modular people; no Mixamo GLB is loaded or copied into the Quest build.
- The club side (`11-audio-crowd.js`): `_crowdMusic()` computes `m.rhythm = !m.beatPresent && hasAudio && vj.rhythmPresent`
  (see the rhythm band in `js/vjDirector.js`) alongside the existing `m.beatPresent`, so `'rhythm'` only ever applies
  when the kick is genuinely absent. `_spawnAvatar(..., { repertoire })` keeps the thirteen live groups (others disposed),
  `npc.dance` holds `groups`, `current`, choreographer `state` and the scalar attention state; `npc.animations` is
  always `[current]` (so `_setAnimating` pauses and
  restarts the right one when a tier or district hides it), and `_updateCrowdDance()` (from `updateDancers`, before `updateDancingNPCs`,
  which leaves these dancers' speed alone) starts a new move with `enableBlending` (it blends from the old pose) and
  stops the old one: one group evaluates per dancer. Babylon's stock linear Vector3/Quaternion interpolators allocate
  one result per animated joint per frame; `_reuseAnimationInterpolation()` installs per-Animation result storage on
  these crowd clones only (never patches Babylon globally), and `RuntimeAnimation` copies it immediately. The real-rig
  test proves identical poses and reuse across all 23 channels of a live groove (322 avoided result objects per frame
  for 14 dancers). At 7.1 Hz, `_sampleCrowdAttention()` chooses a
  nearby player, DJ or person by distance/salience; a deterministic hold and a ±0.1 rad eased root glance keep it from
  flickering. The root never translates and the cap moves a planted foot by at most 1.5 cm.
- Tests: the choreography in `test/unit.test.mjs` (phase lock at several tempos, bar lines, variety, beat loss, build,
  drop, and the `'rhythm'` state keeping the lighter moves rather than `Groove_HandsUp`); the grooves on the real skeleton in `test/rig.test.mjs` (feet planted, the tap lands on the beat, hands meet
  on the beat, fists and hands up, the bounce lowest on the beat, seamless loops); and the whole thing in the real club
  in `test/e2e/crowd-dance.spec.mjs`, stepped at 16 ms (measured mean phase error ~0.0013 beats, worst 0.033).

### `js/vjDirector.js`
Beat/BPM detection, master colour palette,
scene state machine (`breakdown`/`groove`/`build`/`drop`), and macros. Writes into the
`VRClub` instance (`beatEnvelope`, `masterIntensity`, `barPhase`, `spotColorIndex`, …).
`masterIntensity` is a REAL show dimmer: render code must multiply it into show-owned
emission, wall level and flash impulses; zero means blackout except explicit safety practicals.

**Kicks come from the kick band, not the bass band.** When `audioData.low` is a number, `_detectOnset()` feeds every
entry of `audioData.kickSteps` (one per 1/60 s of AUDIO time since the last frame, stamped when it played) to
`_detectKick(low, lowRms, t)`; without steps it falls back to one call per frame. A rise over the last 60 ms must clear 2.5x the median rise,
`low` must be >= 0.35, and the RAW rise must reach `KICK_REF_SHARE` (0.45) of the accepted kicks' (an EMA relaxing with a
60 s half-life), so a bassline cannot pass as kicks even after the normalising peak has decayed through a breakdown.
A refractory of max(180 ms, 55% of a beat) stops eighth-note doubles. Without the kick band (a stubbed or old analyser)
the legacy spectral-flux path on the bass band runs. Measured on a synthetic 124 BPM track with an eighth-note bassline
and a kick-less breakdown: recall 0.99, precision 0.98, no false onset in the breakdown, 124.9 BPM, ~14 ms lag (the old
path: 323 onsets for 128 kicks, 144 BPM, no breakdown found). `_registerBeat()` punches `beatEnvelope` at most once
every `MIN_PUNCH_GAP_MS` (400 ms): above 150 BPM it punches alternate beats, under the 3-a-second flash limit.
`test/unit.test.mjs` enforces the bassline rejection and the punch gap.

**The rest of the rhythm keeps the grid alive when the kick drops out.** A long breakdown often drops the kick
entirely while hats, a snare or a synth arpeggio keep a clear pulse; without reading them the crowd fell back to its
slow free sway the moment the kick did, even on a track that was still obviously in time. `_detectRhythm()` runs the
rhythm band (see `js/club/11-audio-crowd.js`) through the SAME onset-envelope machinery as the kick
(`_pushEnvelope`/`_envelope`), but decides presence differently: autocorrelation strength alone falsely flagged
Poisson-timed noise as periodic, so `_onsetCoherence()` also requires the onsets to be phase-locked to the beat's
sixteenth-note or triplet subdivisions (a circular phase-locking value) — real hats/snares/arpeggios measure
~0.96-0.98 coherent over a 4 s window, random hits 0.3-0.68 — before `rhythmPresent`/`rhythmStrength`/`rhythmBpm`
are set. `js/crowdDance.js` treats a frame as `true` (kick), `'rhythm'` (rhythm band only) or `false` (neither); only
`false` lets the floor fall back to the free `Groove_Sway`.

**Tempo tracking is autocorrelation, not kick-to-kick medians.** The old median-of-intervals approach misread a
124 BPM set as 140-167 BPM the moment a bassline pluck or an extra kick landed between two real beats, because a
single outlier interval skews a median of few samples. `_autocorrelate()`/`_acfAt()`/`_pulseAt()` instead score
candidate periods (70-180 BPM, plus the period's double/half at a discount) against the SHARED onset envelope, and
`_tempoPrior()` (a Gaussian in log2-BPM space centred on `preferredBpm`) nudges an ambiguous half/double-time read
toward the plausible range; `_tempoTrusted(now)` reports whether a recent evaluation was confident enough to drive
the grid. `_flywheel(now)` (extracted from `update()`) keeps counting bars from the tracked tempo for up to 1.5 beats
without a real kick, synthesizing the NEXT bar line at its exact due time (`lastBeatAt + beat`, not the time it was
noticed) so a slow frame cannot drift the grid; `_nudgeFlywheel()` gently pulls `lastBeatAt` toward the rhythm
band's own onsets while the kick is away, so claps and taps still land where the crowd expects them when the tempo
was read a little wrong.

**A syncopated hit (a bass note, an extra kick on the "and") must not be counted as the beat.** `_detectKick()`
gates a hit against the phase the last `phaseVotes` candidates (accepted or not) agree on — a circular median, so a
minority of off-grid hits cannot win the vote — rather than against the single last accepted kick: that anchor
could itself have been the syncopated hit, after which every REAL kick sits off-grid from it and gets rejected in
its place, forever, because the syncopation recurs at its own fixed offset from the beat. The same vote lets a kick
that has genuinely moved (a mix landing late) back in once most recent candidates agree on the new position.
`test/unit.test.mjs` mutation-tests both directions: disable the vote and the syncopated hit is counted as a beat;
keep it and a real tempo/phase shift is still followed within a few beats.

### `js/showDirector.js` — "NOCTURNE"
An additional selectable `aesthetic` program reuses the same beat/cue engine,
structure-reading set-pieces and Safe Mode gates. NOCTURNE stays the default.
SHOW STYLE on DOM, VR SHOW and the desk selects it explicitly and resumes auto.
Its long single-hue spot passages use Static Down (aim 1) or Mirror Sweep (aim 2)
with one-beat row chase/fill, including multi-beam-filter passages and occasional
layered peaks. Aesthetic Mirror Sweep is down → inward → down, never outward;
cue-local shared bar/beat position clocks four/eight-bar arcs at different fixed
speeds. NOCTURNE and manual Mirror Sweep retain their existing motion.
The wall alternates handed-colour breathing (index 5) and the Warehouse slot (19),
whose aesthetic-only `patternAestheticShapes` renders eight abstract shape programs
over four-bar phrases, with beat-stepped geometry and smooth level transitions.
It uses only the handed colour, never Warehouse flashes/white stabs; above 150 BPM
shapes step on alternate beats. Safe Mode lengthens fades and lowers the peak.
Peak cues lift the wall to 0.9 and increase abstract shape level smoothly; Safe
Mode retains its raw 0.4 ceiling. Immersive cue entries cycle five hue offsets,
held through recomposition; followers retain the host's existing colour snapshot.
The row sequence clock integrates tempo and gently follows small phase nudges,
ignoring single missing detector beats. It never reverses or advances several
rows in one frame; hidden-tab gaps/reset clocks re-anchor instead of catching up.
The existing shared sequence timestamp publishes this smoothed phase, not the
detector counter; abstracts use it too while a sequence runs.
The prism carries the ordinary cone's exact emission, at 0.35 of its alpha,
with the underlying cone at 0.25 visibility: no extra colour/opacity gains.
No new wall playlist index, light, mesh or per-frame buffer allocation is added.
Program choice travels in the existing `show.fx.showProgram` metadata;
followers adopt it before resolving cues, and leaving restores the local program.
Dense Aesthetic passages keep downward spots and the wall lit and use both existing
smoke machines in beat-shared burst mode. Their `fogImmersion` (0..1) fills the
existing EXP2 medium from actual bursts (1.6 s attack, 18 s dispersal), capped at
three times normal indoor density; lit air scatters the active fixture colour.
The automatic `cutToBlack` snapshot ID becomes SMOKE FILL in Aesthetic, and its
countdown omits the final blackout. NOCTURNE and explicit master-zero remain unchanged.
No new mesh, light or particle capacity is added; existing tier/output budgets apply.
DENSE SHOW SMOKE FOR ME suppresses both extra density and burst-output boost locally,
including as a room guest. This is homogeneous fog plus sprites, not simulated
volumetric transport; physical-headset appearance and cost remain unmeasured.
`laserSheetSpeed` (0.25..2 multiplier, still capped by `_poseLaserSheet` at 1.4)
and `laserSheetBrightness` (0..3) are independent host-synced sheet controls.
`spotBrightness`, `laserBrightness` and `ledWallBrightness` (0..2) are separate
fixture trims, not cue levels or the whole-show master. DOM Effects and VR/desk
LIGHTS → BRIGHTNESS / SHEET delegate to `FIXTURE_BRIGHTNESS_CONTROLS`.
Trims survive automatic cues, travel in every show mode and restore on departure;
presets retain them and migrate older complete schemas to neutral trims.
Safe Mode caps boosts at 1 without losing settings; brightness cannot defeat blackout.
These appearances and physical-headset comfort/cost are unmeasured.

The composed light show, and **the single source of truth for fixture state** whenever
`showDirector.isDriving()` is true (i.e. the show is enabled and `vjManualMode` is off).

Structure: **composed looks** → **5 movements** (`arrival`, `pulse`, `ascent`, `ignition`,
`afterglow`) → **4 set-pieces** (`countdown`, `cutToBlack`, `breakdown`, `release`). A look
is a flat map of
`VRClub` fixture properties; a `[from, to]` value is a ramp resolved across the cue's bar
span. Movements are ordered cue lists; the next movement is chosen from a smoothed audio
energy EMA, but only on a bar boundary and only after `minBars` have elapsed.

Rules when editing:
- Paired-row spot aims (indices 5-7: wave, fans, call/response) use `spotRigBeat()`,
  not wall-clock time multiplied by a changing speed. The wave is eight bars with
  a one-bar delay per row; call/response opens and returns over two bars, then holds
  for four. The new `rowWave`, `rowConversation` and `rowBuild` cues are spot-owned
  with a quiet LED accompaniment; the conversation keeps the middle pair white and
  static. Keep negative-space solos and full-wall moments between them. Shared
  beat/tempo timestamps must travel even in Steady when a grouped aim is selected,
  including an individual head's override. All three VJ surfaces use the same aim
  and movement lists. Tests measure pair symmetry, lag, hold continuity, angular
  speed and actual cue rendering; headset comfort and cost remain unmeasured.
- `columnFill` and `columnFillSweep` give the two physical columns twelve-bar
  passages: left column, both columns, dark reset, with four beats per fill step.
  The first holds straight down; the second combines Column Fill (sequence 5)
  with Mirror Sweep (aim 2). That combination uses `spotRigBeat()` for a shared
  twelve-bar sweep, identical within each column and mirrored between columns;
  wall-clock time and speed ramps must not move its musical phase. Other manual
  Mirror Sweep combinations retain their existing motion.
- Mirror-ball incident beams and housing caches compare RGB values as well as
  the source reference: palette fades can mutate a `Color3` in place. Reflected
  colour updates on that same frame, even between VR geometry updates.
  Incident beam emission also follows the show master on every change.
  `_updateMirrorReflectionColors()` must not rebuild or upload instance matrices;
  the tier's reflection-geometry cadence remains unchanged.
- NOCTURNE's CUT TO BLACK holds the first bar dark, then returns the mirror and
  aurora at a 0.35 target in the second bar, still subject to the show master.
  Late followers entering that second bar clear the initial blackout gate too.
- The legacy laser colour timer stands down while the show or a remote host drives.
  The floor strip uses the show's spot colour instead of its legacy rainbow while
  the show drives; the manual/legacy paths retain their existing behaviour.
- Indirect room bounce keeps its existing energy budget, but blends the colours of
  active spots, wall, lasers and mirror ball rather than tinting every solo with
  the inactive spot colour. Crowd proximity yaw integrates elapsed time.
- **All structural decisions happen in `_onBar()`, never mid-bar.** Landing changes off the
  musical grid is exactly the failure this class exists to fix.
- Explicit section changes clear the interrupted set-piece and its old kick evidence;
  another automatic breakdown requires a newly established groove.
- An automatic countdown requires energy to rise by at least 0.035 over four bars.
  High but flat energy can enter IGNITION without a countdown; manual DROP stays available.
- Look keys are validated at construction by `_validateLooks()` — a typo warns rather than
  silently doing nothing. Add new fixture properties to a look, not to a special case.
- `intensity`, `palette`, `punch`, `colorLock`, `hue`, `ledHarmony`, `ledLevel` and
Immersion's `roofLevel`, `roofMode` and `suspendedMotion` are meta keys
  (`ShowDirector.META_KEYS`) consumed by the director itself. They must never be written onto
  the club instance. `hue` (0..1) pins the master colour via `VJDirector.setMasterHue()` for
  the look; a look without it calls `unlockHue()`, so rotation resumes. `ledHarmony` sets the
  wall's colour against the beams (`match` default, `analogous`, `complement`, `triad`,
  `follow` = the lasers' partner hue); `_applyLook()` resets it to `match` for every look, and
  `colorLock` wins over it. The wall's colour is `club.ledShowColor`: `VJDirector.refreshLedColor()`
  owns it, and aliases `currentSpotColor` only when matching. A wall pattern must paint the
  colour it is handed or no harmony can reach it (`patternBreathing` ignored it until
  2026-10-02; plasma, aurora and rainbow still synthesise their own hues).
  `ledLevel` (0..1, resolved to `club.ledWallLevel`, reset to 1 per look) runs the wall as a quiet
  ACCOMPANIMENT: `_applyLedLevel()` scales every pattern in one final pass and eases in from dark.
  The wall must be lit through most of the show (`test/unit.test.mjs` fails below 60% of bars, and
  any new look that goes dark must be added to its stated list of deliberate solos). A level
  <= 0.85 does not count as a second headline in the single-subject rule. Give an accompaniment
  look a pattern with steady presence (tunnel, kaleidoscope, DNA): sparse ones such as the
  underground film and warehouse shapes average 0.14-0.24 and vanish when dimmed.
- `photosensitiveSafeMode` **overrides the designer**: `_applyLook()` force-clears
  `strobesActive`, and the `countdown` set-piece drops its strobe ladder
  and carries the build with intensity and speed alone. Strobe-only solos become a slow
  aurora wall instead of an empty room. `onPhotosensitiveModeChanged()` immediately
  recomposes the current automatic cue and countdown rung without taking over manual
  lighting. Never bypass this.
- Keep the laser/spotlight composition restrained: one aerial idea at a time, or the haze turns to soup.

**Three competing writers hand control over. All three must stay gated:**

| Gate | File | Guard |
|------|------|-------|
| LED wall private pattern timer | `js/club/09-animation-finish.js` | `if (!showOwnsPattern && …)` |
| Auto-scene energy-threshold picker | `vjDirector.js` `update()` step 5 | `&& !showDriving` |
| Spotlight palette cycler (it swapped the heads' colour every few seconds, overriding any look's hue) | `js/club/08-animation-fixtures.js` `updateSpotColorCycle()` | `&& !showDriving` |

VJDirector keeps running throughout — beat tracking, BPM and the colour palette are inputs
to the show, not competitors. Only the *look decision* is handed over.
The legacy twelve-phase wall-clock cycler and its randomized duration table are retired.
Turning off the automatic show keeps the current moving look; it does not start another show engine.

**Reading the track's structure.** VJDirector has a *flywheel*: after 1.5 beats without a
kick it keeps counting beats at the tracked BPM, so the bar grid survives a kick-less
breakdown. `realOnsetCount`, `lastRealOnsetAt` and `onsetStreak` count only genuine kicks.
`_watchKick()` uses them: a groove (≥ 32 kicks) followed by ~2 kick-less bars starts the
`breakdown` set-piece (blue sheet → teal wall → rising magenta, strobe-free, up to 96 bars);
two fresh kicks end it with `release`, which re-locks `_beatInBar` to the returning kick and
hands on to IGNITION. Over 4 s of silence hands the breakdown to AFTERGLOW instead; a one-beat
gap before a drop does not. AFTERGLOW now ends on `sunrise` (amber aurora, 16 bars).

**Strobes are beat-locked.** A look's `strobeSync` (`beat`, `offbeat`, `bar`, `roll`; omitted =
`free`, the legacy random timer) makes `_strobeSyncDue()` in `09-animation-finish.js` fire a
burst on the kick, between kicks, on the downbeat, or on both (the build-up roll). A synced
`chase` steps the corners in order instead of picking randomly. Every strobing look declares a
sync mode (a unit test enforces it) and the countdown climbs bar → beat → roll → roll. Safe
Mode still force-clears `strobesActive` first, so none of this can fire under it.
**Strobes are an accent, not only a peak.** Under the groove and build, the heads, lasers and
laser sheets carry a `chase` strobe once per bar (`strobeSync: 'bar'`, about 0.5 flashes a
second at any tempo) to add tension; the opening, the breakdown arc and the comedown stay
strobe-free. Any strobe layered under another subject must be bar-synced (a unit test allows
only `detonation` and `releaseHit` to be faster), which also keeps it clear of the 3-a-second
limit. A strobe-only solo may use the faster grid. The one-idea-at-a-time rule counts a
bar-synced strobe as an accent, like a dimmed LED wall.
The manual `IRREGULAR FLASH` pattern is intentionally non-metronomic: it mixes 0.34-0.54 s
stabs with 0.85-1.6 s pauses while still claiming `_tryClubFlash()` for every burst. Other
geometric patterns keep an even cadence so their spatial sequence remains legible.
**Strobe patterns.** `VRClubAnimationFinish.STROBE_PATTERNS` (`all`, `chase`, `circle`, `reverse`, `pingpong`, `sides`,
`frontback`, `cross`, `build`, `random`) choose which of the four strobes fire; the pure `strobeTargets(pattern, count, step,
rand, last)` answers it (ring order 0,1,3,2). A look's `strobePattern` still wins while the show applies looks; a hand-picked
one (`cycleStrobePattern`, VR EFFECTS, VJ panel, host-synced as `strobePatternIndex`) holds in manual mode or a held section.
Step patterns run on a steady interval and the flash light follows the brightest strobe. Every pattern still claims
`_tryClubFlash` (<= 3 flashes a second) and Safe Mode still clears `strobesActive`.
**Show master and peak.** `VJDirector.showMasterIntensity` scales the composed automatic look without changing its
cue smoothing; it defaults to 1, travels as `fx.vjMaster` in automatic host frames and restores the local setting
when a follower leaves (promotion keeps the host's). Manual snapshots still capture `targetMasterIntensity`.
The desktop PEAK NOW and VR SHOW → PEAK NOW call `VRClub.triggerShowPeak()`: the automatic show starts the
one-bar release instead of letting the legacy scene writer fight the cue; manual control selects the legacy
peak and enforces aerial exclusivity. COUNTDOWN remains the separate four-bar build. Safe Mode wins in both.
The legacy VJ auto-scene picker also stands down in manual mode so it cannot change a held aim or fixture.

**Hand control and the hold policy.** `vrclub.lightHold` = `{mode: 'resume'|'keep'|'shuffle', delay, shuffle}`
(`VRClubCore.resolveLightHold`; delays `LIGHT_HOLD_DELAYS`, shuffle `LIGHT_SHUFFLE_SECONDS`). Any hand change calls
`takeLightControl()` (every DOM VJ button in `HAND_CONTROLS` too). `resume` hands back after `delay` s
(`lightHandBackSeconds()` in `updateSpotColorCycle`), `keep` never does, `shuffle` keeps and jumps the palette hue every
`shuffle` s (`VJDirector.shufflePalette()`). In manual mode `VJDirector._updatePalette()` no longer rotates the palette: it
used to rewrite spot, laser and mirror colours every 16 beats under a hand-picked colour. Picking a section by hand
(`ShowDirector.pickSection/nextSection`, `isHeld()`) holds that look under the same policy; `_onBar` skips structure while
held, and `releaseHold()` (Auto show, resume) lets it go. Followers (`remoteDriven`) never hold.
**Smoke.** The desktop Effects panel, VR EFFECTS → SMOKE SETTINGS and desk LIGHTS → SETTINGS use shared host-gated
`toggleLightControl` steppers for `fogIntensity` (0.5/1/1.5/2) and `fogBurstMode` (steady or steady + bursts);
both steppers activate smoke, while the separate smoke switch leaves those choices intact.
Manual Maximum doubles the existing machine rates (not capacities) and eases scene fog to three times normal density.
The personal reduced-show-smoke choice suppresses both manual boosts; tier/effect budgets still apply.
Stopped emitters restart when smoke is enabled. `_tintClubAir` eases `_smokeLevel` (1.6 s) from amount and
burst strength and scales fog density, haze alpha, laser-sheet haze and beam medium density. Both machines fire together
for three beats of every sixteen in auto mode, using `spotRigBeat` and the existing shared beat timestamp. Tier and
effect-load particle limits remain in force. Show looks reset their mode to continuous unless explicitly burst, and include
a clear-air passage; old lighting presets default to the former auto mode. The relay's flat fixture map carries the mode.
Reads tolerate a missing `_smokeLevel` (bare stubs).
**Random and independent moving heads** integrate elapsed time into `_spotMotionPhase`, rather than multiplying a changing
speed by absolute time. Aim, pan and tilt are rate-limited; per-head independent overrides use the same path. The host
shares the phase without adding it to presets. In every pattern the beam and light direction follow the animated physical
head, not the uneased aim target. `_resolveSpotSurfaceHit()` forces the current yoke/head/lens transforms and places both
the cone and the multi-beam filter just outside the centre of the lens face. Their near ends spread over the lens without
exceeding its 0.17 m radius; the source end of the opacity gradient no longer fades to zero. The circular cone's wide end
is 2 m across, with matching extension and pool sizing; the surface intersection, not the airborne cone, stretches at a tilt.
The real-scene prism test checks alignment and aperture coverage through pattern transitions; headset appearance
and the additional transform cost remain unmeasured.
**Kick punch reaches the fixtures.** `club.kickDepth` (the look's `punch`, written by the
director) × `beatEnvelope` gives `club.kickPulse` each frame, halved in Safe Mode. It lifts
the moving-head intensity and beams, laser beams, laser-sheet glow, mirror-ball spin, and —
via `_ledLift` in `updateLEDPanel()` — the whole LED wall. Unit tests drive these methods on
bare stubs, so every read is `(this.kickPulse || 0)`. The moving heads also dip toward the floor on the kick
(`kickTilt` in `updateSpotlights`, up to 20% of their horizontal reach: motion, not light).
**Mirror-ball rays are composed, not inherited.** Every automatic look that enables the mirror ball explicitly sets
`mirrorBallRaysActive`: full architectural rays and reflected-spots-only looks both recur. `_applyLook()` resets the
property for every cue, so a manual ray toggle can never leak into NOCTURNE.
**The rig breathes with the kick.** In `_applyContinuous()` the look's `punch` scales a dip between kicks to an
envelope floor of 0.3 when the kick band is trusted, 0.65 for the legacy path or under Photosensitive Safe Mode, 0.75
with no audio; the master's smoothing compounds with `dtScale`. The show's energy EMA is weighted by the kick band's
`energy` (`0.55 + 0.75 * energy`), and fixture speed follows it (`audioSpeedMultiplier` 0.75..1.35), so a breakdown
calms the room and a drop lifts it.
## Non-negotiable rendering rules

### Strobe fixtures

The four strobes copy the Unity fixture design and placement only: x = +/-sideTrussX,
y = 7.6, z = -9.2/-14.8, aimed at (0, 1.7, -12). Dark 1.05 x 0.36 x 0.22 m
casings, reflectors and resting tubes share static instance draws; each front emitter
remains independently animated. Upright mounts remain on the trusses. The web flash
scheduler, glare, Safe Mode and room flash governor are unchanged; no Unity flash
lights or visual scripting are ported. Geometry is measured by
`test/strobe-fixtures.test.mjs`; physical-headset appearance remains unverified.

### Frame-rate independence
The render loop runs at 60 Hz on desktop, 72/90/120 Hz on Quest, and lower under thermal
throttling. `updateAnimations()` computes:

```javascript
const frameMs = this.engine.getDeltaTime();
const dtScale = Math.min(4, Math.max(0.25, frameMs / 16.667));
const dt = dtScale / 60;   // exact elapsed seconds for the clamped frame
```

**Never** hard-code `0.016` or a bare per-frame increment. Multiply rotation/phase steps by
`dtScale` and decrement timers by `dt`. For an exponential smoother, compound the retention
rate rather than scaling it: `k = 1 - Math.pow(1 - k60, dtScale)`.

A contract test (`test/unit.test.mjs`) fails the build on any literal `0.016` inside
`js/club/*animation*.js`.

### Never freeze/unfreeze materials per frame
`Material.freeze()` and `unfreeze()` both call `markDirty()`, which walks **every mesh in
the scene**. Calling them in the render loop for a handful of fixtures produced hundreds of
full-scene scans per second. If a material's colour is mutated each frame, unfreeze it
**once** and leave it unfrozen.

The same cascade fires from any `ImageProcessingConfiguration` setter (`exposure`,
`contrast`, vignette, tone mapping): every material observes the scene configuration and
walks every mesh. A per-frame `imageProcessing.exposure = …` cost 104–130 ms per write at
the current scene size. Per-frame exposure goes through `_writeExposure()`
(`js/club/07-animation-core.js`); a unit test and the e2e suite assert zero notifications.

### Light count limits
PBR materials exhaust GPU uniform buffers past a device-specific light count. The authority
is `VRClub.detectMaxLights()` in `js/club/01-core.js`; `ModelLoader.detectDefaultMaxLights()`
mirrors it for the standalone case and a test enforces that the two agree.

| Device  | Max simultaneous lights |
|---------|-------------------------|
| Quest   | 4                       |
| Desktop | 3                       |
| Mobile  | 3                       |

Set `material.maxSimultaneousLights = this.maxLights` on **every** material, including the
materials that arrive inside loaded `.glb` files.

Mirror-ball fixtures are deliberately visual-only. Their emissive incident beams, reflected
surface spots/rays and ambient bounce provide the effect; do not add or dynamically enable a
real mirror-ball light. Doing so changes the light UBO layout after static PBR materials are
frozen and can invalidate DJ, avatar and truss draws on WebGL.

`maxSimultaneousLights` invalidates the compiled effect through `markAllSubMeshesAsLightsDirty`.
Both `scene.blockMaterialDirtyMechanism` and `material.freeze()` suppress that. The startup
and model-loader budget sweeps unfreeze lit materials and mark their lights dirty, even
when the numeric budget already matches. Leave lit materials unfrozen: asynchronously
loaded or enabled lights can change a slot from spotlight to point light without changing
the count, leaving a frozen shader expecting a larger buffer than the bound light supplies.
Startup restores `scene.blockMaterialDirtyMechanism = false` before rendering. Unlit
materials may remain frozen. See `_clampMaterialLightBudgets()` and
`ModelLoader._enforceSceneLightBudget()`; never freeze/unfreeze in the animation loop.

DJ-console and PA-speaker accent lights target only their own imported meshes through
`includedOnlyMeshes`. Do not let them consume the room or crowd's moving-spotlight budget.

A material binds the first `maxSimultaneousLights` enabled lights that can affect its mesh,
in its cached eligible-light order. DJ and PA accents use `renderPriority = 1`, enabling
`requireLightSorting`; the loader resynchronizes their meshes once after assigning the
scoped accent. Room/crowd order remains creation order because those accents cannot affect
them. Today their slots are `ambient`,
`spot0` and `spot1` (plus `spot2` on Quest). `_bindPhotometricSlots()` copies the strongest
surface-hitting heads into those slots each frame, from a snapshot, so a bright beam on
`spot4` still shades the floor it hits. Do not "fix" that copy by restoring each slot to
its own yoke. The six moving-head `SpotLight`s stay **enabled for life** and are dimmed
through `intensity`. Never toggle a light's enabled state in the render loop: it re-slots
every lit material, which measured 17–20 shader compiles (0.4–1.1 s freezes) per cue change
and a ~2 ms scene walk per toggle. `strobeFlash` stays disabled for life; the flash is the
emissive lamp plus the ambient impulse.

Smoke and dust are unlit sprites, so `_lightAirParticles()` (07, hooked into the haze and
dust `updateFunction` by `_installAirLighting()`) brightens and tints them in moving-head,
laser and mirror-ball beams, laser sheets, the LED wall, mirror-ball reflections and actual strobe bursts.
The dust sprites are 3–12 mm glints, not literal physical dust grain sizes; their LED, reflected and strobe
responses are attenuated. The moving-head contribution uses a Henyey-Greenstein phase term and smoke
feeds each desktop beam's `_mediumDensity` back into its alpha. It edits the colour for one frame only
(the colour gradient recomputes it) and allocates nothing. Desktop evaluates every particle. VR evaluates
one third of room haze/dust particles per frame, rotating the sample across frames; NOCTURNE nozzle plumes remain
full-rate and Gashouder VR rotates one quarter of plume samples. A source or individual projector switching off
forces one full-particle resample and snaps beam/sheet contributions to the current illumination, retaining other
sources and normal smoothing for moving beams. This shutdown-frame CPU cost is unmeasured on a physical headset.
A desktop pass with 1,400 motes and six beams measured ~0.3 ms without the wall/mirror and ~1.14 ms
with both; a single full-size room pass measured ~0.69 ms on Quest 3S, so the headset path deliberately
uses the rotating sample. Re-measure it on a physical headset before increasing the sample rate.
No light currently owns a `ShadowGenerator`: the two it had sat outside every material's
slots, so no shadow was ever sampled. Instead, grounding and dynamic shadow projection use two
thin-instanced ground-decal batches (`contactShadows` for characters, updated by
`_updateProjectedCharacterShadows()` to stretch and yaw away from active overhead spotlights,
the mirror ball or strobes while anchoring the foot center; and static `venueContactShadows`
built by `createVenueContactShadows()` for the DJ riser/table, bar, stools, couch, mezzanine
columns and restroom fixtures), costing two draw calls total with zero shadow-map render passes.
Character matrices reuse their Float32 buffer and upload only when its values change,
including moving characters and raised walking surfaces. These are approximate
grounding decals, not occlusion-correct cast shadows.
The four mirror-ball pinspots (`createMirrorBall()`) align their cylindrical barrels, bezels,
recessed condenser lenses and incident cones axially along local `+Y -> direction`, clamped to
the front and rear trusses via merged `mirrorSpotTrussClamps` and `mirrorSpotRiggingMounts`.
Bases join the rigging batch and all four rims share `mirrorSpotBezelMerged`
(seven fewer geometry draws than separate bases/rims). The ball's facet emission
obeys the whole-show master, including zero; do not restore an unscaled emission floor.
Reflected spots and rays sample the centres and normals of the 288 visible tiles,
including the ball's tilt, with a stable independent path per sampled tile/pinspot.
Three candidates per tier slot restore reflection density without raising draw
budgets. Illuminated paths retain their slots, and replacements fade in rather
than displacing bright paths. Smoke samples the rendered rays within its existing
budget. Surface intersections remain analytic approximations; headset appearance
and the extra tracing cost are unmeasured.
Gashouder development hosts pre-seed three saved music sources for fresh visitors;
existing custom lists remain intact.

Keep the ambient preset's small nonzero specular contribution. Babylon's (observed on 8.30.5;
the mirror-only e2e still guards it on 9.28.0) clear-coat path can read uninitialized pre-lighting vectors when only a zero-specular
hemispheric light remains. This produces a white floor/foreground in mirror-only cues,
not extra fog. The ambient specular term keeps `SPECULARTERM` enabled without another light.

Characters carry a rim light (`_attachRimLight()` in `11-avatars.js`, a fragment-only plugin with one shared uniform
set by `updateRoomBounce()`): it takes the lit fixtures' colour, follows the show master and adds no light. Attach it
before a material first renders; `_prepareAvatarMaterials` and `_instantiatePlayer` do.

### VR opacity
VR stereoscopic rendering is hypersensitive to transparency. On every mesh of a loaded model:

```javascript
mesh.material.alpha = 1.0;
mesh.material.transparencyMode = 0;      // PBRMATERIAL_OPAQUE - force it, do not infer
mesh.material.needAlphaBlending = () => false;
mesh.material.disableDepthWrite = false;
```

### No per-frame allocation
Reuse `this.cachedColors` and pre-allocated `Vector3`s; prefer `addToRef` / `scaleInPlace`
over `add` / `scale` inside `updateAnimations()`.

### Desktop vs VR settings
All differences live in the `vrSettings` object in `js/club/01-core.js`.
Change the config and call `applyVRSettings(xrCamera)` / `applyDesktopSettings()` — never
set pipeline values inline. Grain and chromatic aberration are disabled on both targets
(they read as haze); bloom is kept minimal.

The selective `glowLayer` descriptor remains available for fixture registration (`addIncludedOnlyMesh`, `addExcludedMesh`,
`hasMesh`) and diagnostics (`intensity`), but is deliberately `isEnabled = false` in EVERY mode and allocates no
`BABYLON.GlowLayer` render targets: `applyVRSettings()` and `applyDesktopSettings()` only change its intensity (a unit
test fails if any club layer sets it `true`). A selective `GlowLayer` renders emitters into a private target without the opaque venue or characters in its
depth buffer, which made lights and halos visible through walls and Quaternius people. Visible glow comes only from the
default rendering pipeline's bloom, after the main scene has resolved depth. Never re-enable a selective glow pass unless
its pass includes every relevant occluder and the added full-scene draw cost has been measured.

**`pipeline.sharpen.colorAmount` is a brightness GAIN, not a sharpness.** Babylon's sharpen shader is
`colour * colorAmount - edge * edgeAmount` and runs after tone mapping, so a value below 1 darkens the
whole image and caps peak white at that value. VR shipped at 0.1 (a headset frame at 10% brightness,
which no amount of fixture boosting could fix); keep it at 1.0 on both desktop and VR and set brightness
with `exposure`. Desktop exposure is 0.6 so the dark-room mean matches the old 1.2 × 0.5 path.
VR exposure is 0.7 to compensate for its lower room fill; physical-headset brightness is unmeasured. SSAO and
SSR detach the XR camera only when it is actually attached (`VRClubCore.detachPipelineCamera`): Babylon
splices `indexOf`, and -1 used to delete the desktop camera. `applyDesktopSettings()` reattaches SSAO
only if that camera is missing. Sharpening strength is `edgeAmount` only. `test/e2e/vr-parity.spec.mjs` fails if the VR gain drifts or
the VR frame is darker than the desktop one. The strobe's whole-room impulse is
`vrSettings.*.strobeImpulse`, tuned against measured flash luminance, not by eye. A strobe burst is
about 40 ms in REAL seconds (`STROBE_FLASH_S` in `09-animation-finish.js`, not scaled by
`strobeSpeed`) and the free-running timer is floored at 0.34 s (three flashes a second); a unit test
simulates 45 to 120 Hz and fails on a longer burst or a faster timer. The strobe bank, manual
moving-head shutter and Warehouse LED flash all claim the same room-wide
`VRClubCore._tryClubFlash()` governor, so their combined output cannot exceed one abrupt
flash per 0.34 s (Warehouse requests its stricter 0.4 s gap). Safe Mode denies every claim;
the Warehouse pattern may still run its explicitly tested slow Safe Mode swell.
The strobe bank claims first, after room bounce but before the wall and moving heads, so simultaneous
beat requests cannot steal its flash or overwrite its ambient impulse. A late moving-head timer claims
at the actual frame time, not an expired deadline that would reset the governor.
The floor-edge strips obey the whole-show master, including zero, and use only a
slow white swell during the legacy strobe phase, never an independent flash source.

**The XR layer's `antialias` does not antialias the scene.** The headset renders into the pipeline's
offscreen target first, so MSAA must be set on that pipeline: `vrSettings.vr.msaaSamples` through
`VRClubCore.resolveVRMsaaSamples()` (clamped to `maxMSAASamples`, overridable with `localStorage`
`vrclub.vrMsaa` = 1, 2 or 4). Ultra/High default to 2x and Balanced to 1x plus FXAA.
The personal VR COMFORT → 4X EDGE SMOOTHING switch (`vrclub.vrMsaa4x`) opts into 4x
on capable devices and warns that frame rate may fall. It updates the active pipeline,
survives tier changes and VR re-entry, and switching off restores the prior tier or
diagnostic override. Unsupported devices and the multiview probe cannot enable it.
The physical Quest 3S was already far below its frame budget in an initial 2x/4x
trial; neither a visual benefit nor a reliable performance difference is established.
VR COMFORT also offers three experimental personal options: HIGH PRECISION SHADERS
(`vrclub.highPrecisionShaders`) selects Babylon's engine precision for the whole app
after a reload; SMOOTH SHINY SURFACES (`vrclub.proceduralSpecularAA`) adds a Babylon
material plugin to factory-created metallic-roughness materials after a reload; and
MAX TEXTURE FILTERING (`vrclub.vrMaxAnisotropy`) uses the GPU's supported anisotropy
in VR immediately, including later-loaded textures, restoring the tier on exit/off.
The plugin sets Babylon 9.28's internal `SPECULARAA` shader define through its public
`prepareDefines` hook because simple PBR exposes no public specular-AA switch; a
real-render test must guard this version-sensitive integration. Imported PBR materials
and the couch's disabled normal map are unchanged. These options may cost frame time;
their visual benefit and physical-headset cost remain unmeasured.
VR COMFORT → ADVANCED GRAPHICS → REFRESH RATE (`vrclub.vrRefreshRate`, personal, every tier) cycles Auto and each rate in
`session.supportedFrameRates` (`cycleVRRefreshRate`). It is a request through `session.updateTargetFrameRate`: the headset may
refuse or run another rate, so `_applyVRRefreshRate` reads `session.frameRate` back and reports it (button: `USING n`).
Auto changes nothing on entry and, after a choice, returns to the rate the session started at; the saved rate is requested
on every VR entry from the IN_XR handler, and calls are chained so quick taps cannot overlap. A higher rate shrinks the
frame budget and costs GPU and heat; it does not speed up an app that already misses 72 Hz. `getPerformanceReport()` reports
`refreshHz` and `requestedRefreshHz`. Whether Quest Browser briefly interrupts the picture on a change is unverified.
The XR
framebuffer stays at native scale (`framebufferScaleFactor: 1.0`) and the engine does not preserve
an unread back buffer; do not restore the old 1.2x stereo supersampling or
`preserveDrawingBuffer: true` without a physical-headset measurement.

### Graphics quality tiers
`vrSettings` covers *desktop vs VR*. A second, orthogonal axis covers *how strong a GPU
this is*: `this.qualityTiers` (constructor, next to `vrSettings`) with `ultra` / `high` /
`balanced`.

- `detectGraphicsTier()` picks the tier from `WEBGL_debug_renderer_info`,
  `navigator.hardwareConcurrency` and `navigator.deviceMemory`. Quest browsers start at `ultra`,
  phones/tablets at `balanced`. A `localStorage` override (`vrclub.graphicsTier`) always wins.
- `this.tierSettings` is a getter for the active tier's config.
- `setGraphicsTier(tier)` switches at runtime, persists the choice and rebuilds the
  tier-owned pipelines. Wired to the `cycleGraphicsQuality` VJ button and the VR quick menu.
  After rebuilding it unfreezes and invalidates material effects once, because
  pre-pass outputs can change when motion blur or SSR is attached or removed.

Tier-gated desktop features:

| Feature | Where | Ultra | High | Balanced |
|---------|-------|-------|------|----------|
| Render scale (`<1` = supersample) | `init()` + `applyDesktopSettings()` | 0.8 | 1.0 | 1.0 |
| Pipeline MSAA (`pipeline.samples`) | `addPostProcessing()` | 4 | 4 | 1 |
| `bloomKernel` | `addPostProcessing()` | 160 | 128 | 96 |
| SSR (`SSRRenderingPipeline`) | `_createScreenSpaceReflections()` | high | balanced | off |
| Motion blur | `_createMotionBlur()` | on | off | off |
| Contact-hardening (PCSS) shadows | `_applyShadowQuality()` (no-op: no generator exists) | on | on | off |
| Anisotropic filtering | `_applyAnisotropicFiltering()` | 16× | 8× | 4× |
| SSR fallback probe resolution (supported desktops only) | `createFloorReflectionProbe()` | 512 | 256 | off |
| Mirror reflection spots | `_updateMirrorReflectionBatch()` | 280 | 180 | 96 |
| Mirror outgoing rays | `_updateMirrorReflectionBatch()` | 64 | 52 | 32 |
| SSAO samples / expensive blur | `addPostProcessing()` | 24 / yes | 16 / yes | 8 / no |
| Floor `receiveShadows` | `createFloor()` | on | off | off |

The same selection also scales headset-safe features without enabling desktop-only SSR,
SSAO, motion blur or shadows in XR:

| VR feature | Ultra | High | Balanced |
|------------|-------|------|----------|
| Bloom kernel | 64 | 48 | 32 |
| Pipeline MSAA default | 2 | 2 | 1 |
| Anisotropic filtering | 12× | 8× | 4× |
| Haze / dust rates | 90 / 50 | 78 / 40 | 65 / 30 |
| Fog-machine output | 85% | 70% | 55% |
| LED texture / mirror reflection update | 72 / 72 Hz | 60 / 60 Hz | 45 / 45 Hz |
| Peak transparent-effect floor | 78% | 68% | 58% |
| Fixed foveation | 0.2 | 0.3 | 0.4 |
| Crowd / guests | 14 / 8 | 10 / 4 | 6 / 2 |
| Mirror spots / rays | 280 / 64 | 180 / 52 | 96 / 32 |

Quest 3 / 3S browsers auto-detect `ultra` (the owner's Quest 3 runs it; the Quest 3S is unmeasured), Quest 1, Quest 2 and Quest Pro (`VRClubCore.isLegacyQuest`, from the model token in the user agent; they have about half the GPU) and phones/tablets `balanced`; a saved or in-menu
selection always wins, and the VR menu steps down to `high` or `balanced`. Because the flat (pre-XR) page on a Quest also runs the
desktop tier path, ultra's SSR, SSAO and motion blur render there until the headset session starts, and are detached on entry.
High and Ultra remain unmeasured on a Quest 3S.

The XR layer renders at native scale (`framebufferScaleFactor: 1.0`). The old 1.2 scale multiplied every stereo
post-process target by 1.44 on top of pipeline MSAA and FXAA. Ultra and High retain 2x pipeline MSAA plus FXAA;
Balanced uses FXAA without multisampling. `vrclub.vrMsaa` can still override the tier with 1, 2 or 4 for diagnostics.
Do not enable Babylon's WebXR Layers multiview projection. On the physical Quest 3S it created the projection
layer and continued submitting frames, but the headset stayed black and WebGL reported `GL_INVALID_OPERATION`.
The apparent frame-time improvement was black-frame throughput, not a rendered-club improvement. The standard
WebXR stereo layer is required while the current post-process pipeline is active.

The fixed XR effect cadences are CPU/upload budgets, not animation clocks: LED patterns, mirror rotation and laser motion still
derive from elapsed time, so skipped uploads never slow the show or make it refresh-rate dependent. When three or more transparent
headline effects overlap, `_effectLoadScale()` reduces only fog-machine particle output toward the tier's floor; scene fog remains
the beam medium, and fixture geometry, colour, timing and master intensity stay identical.

Rules when touching this:
- Mirror reflection spots and outgoing rays are two thin-instanced meshes backed by
  preallocated matrix buffers. `_intersectRoomInterior()` analytically clips them to
  `ROOM_INTERIOR` (the shell's inner faces: x ±12.25, ceiling y 9.85, LED wall z -20, front
  wall z -0.25), and to the horizontal top/underside of the deck, DJ table, bar and riser.
  Spotlight pools and their larger glow are conservatively bounded to elevated surfaces, not left
  floating beyond their edges. These analytic slabs are not full scene occlusion.
  Rays through the front doorway continue onto the analytically modelled
  entrance stair treads and risers. `ROOM_BOUNDS` is the narrower walkable band and must not be used for optics.
  Do not restore per-spot meshes or `scene.pickWithRay()` calls.
- **Every new heavy effect must be feature-detected** (`if (BABYLON.X)`) and wrapped in
  `try/catch` — there is no build step or browser test to catch a missing API.
- **Every new pipeline must be detached in `applyVRSettings()` and re-attached in
  `applyDesktopSettings()`**, mirroring the existing SSAO and SSR blocks. VR performance
  is the hard constraint; no desktop-only tier feature may run in a headset.
- **Every new pipeline must be disposed in `dispose()`** — post-process render targets are
  not always reclaimed by `scene.dispose()`.
- `applyDesktopSettings()` only runs when *exiting* VR. Anything that must be true on the
  initial desktop load also has to be set in `init()`.
- Dithering (`imageProcessing.ditheringEnabled`) is deliberately on. The scene is almost
  entirely dark gradients, which band badly in 8-bit without it. Do not remove it.

## Factories

Do not construct materials or lights inline.

```javascript
// Material
const mat = this.materialFactory.getPreset('platform');   // memoised by preset name
const custom = this.materialFactory.createPBRMaterial('customMat',
    { baseColor: [0.5, 0.5, 0.5], metallic: 0.8, roughness: 0.3 }, /* shared */ true);

// Light. Presets take (position, name) - position FIRST.
const light = this.lightFactory.getPreset('djLight', new BABYLON.Vector3(0, 5, 0), 'myLight');
this.lightFactory.getGroup('dj').forEach(l => l.setEnabled(false));
```

Material presets: `cdjBody`, `jogWheel`, `mixer`, `table`, `platform`, `rail`, `floor`,
`floorConcrete` (the dance floor: matte, no clear coat), `wall`, `ceiling`, `truss`, `brace`,
`lightFixture`, `speakerBody`, `speakerGrill`, `speakerHorn`, `brick`, `pillar`, `pipe`,
`steelGirder`, `laserHousing`, and more.

SSR's `reflectivityThreshold` sits above a dielectric's F0 (~0.04) so only metals trace
reflections; lowering it makes the concrete floor mirror the room again at grazing angles.

The NOCTURNE laser sheet has two truss projectors (`laserSheetSource` at x = -6,
`laserSheetSourceRight` at x = +6); Gashouder uses the outer canopy stands described above.
By default BOTH emit (`laserSheetOrigin: 'both'`): the left
fan leads, the right one mirrors its yaw and trails its pitch in phase so the planes scissor.
The fans share materials, and the second projector is a hardware instance of each source mesh, so both sides cost those two draws and no extra noise textures.

**Tune the sheets by their crossing, not their planes.** Each plane turns only ~2 deg/s, but the
bright line where the two planes meet runs many times faster (the old aim measured a median
1.6 m/s and a 7.5 m/s peak, 3-5 m over the floor). The NOCTURNE geometry (inward aim 0.20 rad,
base pitch 0.53, follower trail 0.5, ranges 0.06 / 0.12) holds the crossing to a ~0.4 m/s drift,
under 1 m/s at worst, and 2.0-3.6 m high at mid-room. `_poseLaserSheet()` owns the pose maths
and caps the laser speed at 1.4 so the slider or a legacy phase cannot undo it. It integrates
clamped elapsed time × speed into a stored phase; never go back to absolute time × current speed
or a late cue ramp will teleport the crossing.
`test/sheet.test.mjs` measures the crossing on the real Babylon maths for every shipped sheet
look; retune against it, never by eye.
`'ceilingLeft'` / `'ceilingRight'` fire one projector only. `configureLaserSheetVariant()`
re-parents the lead fan; `this.laserSheetSource` always points at the lead projector and
`_laserSheetFollower` at the second (null when single-sided).

**Laser optics (sheet and ceiling beams).** Both are drawn the way a beam is seen in haze, and the
rules are enforced by `test/unit.test.mjs`:
- Colours are diode wavelengths (`cachedLaserColors`: 638 / 532 / 445 nm), not sRGB primaries;
  `_laserColor()` is the one source, honouring `colorLockActive`.
- `cycleLaserColor()` steps those three diode colours for both ceiling beams and the laser sheet; there is no separate
  sheet colour state. `matchAllLightColors()` steps the spot palette, sets `colorLockActive`, matches the LED harmony
  and writes the same exact colour to the mirror ball. While locked, a later SPOT COLOUR step keeps the rig matched;
  an individual LASER COLOUR step releases the lock.
- Additive laser materials have `fogEnabled = false`: fog mixes toward its colour and greys a beam.
  Distance and haze attenuation go in vertex alpha instead.
- No laser line is narrower than a few pixels (`_laserView()` gives the pixel angle), and widening
  divides its brightness. A sub-pixel modelled cylinder aliased into dashed, crawling lines.
- Ceiling beams are ONE camera-facing ribbon batch (`laser_beams`) written by `updateLasers()`.
  Each beam leaves the projector's underside aperture, ends on whichever `ROOM_INTERIOR`
  face it reaches (walls included), and scatters forward (`_laserScatterGain()`,
  Henyey-Greenstein g 0.45). Surface-hit dots were removed at the owner's request:
  do not restore a dot mesh, texture or per-frame dot uploads.
- The sheet fan is subdivided: vertex alpha carries the ~1/r power spread and the brighter scan
  edges, and an emissive Fresnel term makes it a bright line edge-on and a veil face-on. The fan is
  longer than the room so the shell's depth test ends it on a surface. Its noise textures need
  `getAlphaFromRGB = true` (Babylon's noise writes alpha 1). There is deliberately no separate
  bright line where the fan meets the floor (tried, removed at the owner's request).

Light presets: `ambient`, `djLight`, `speakerLight`, `spotlight`, `laserLight`.

Shared materials are keyed by `MaterialFactory._cacheKey()`, which normalises arrays and
`Color3`s so equivalent configs collide correctly. Materials carrying a texture are never
shared. A cached instance is tagged `_vrclubShared = true`: **never mutate one per-instance**,
because it is handed out by identity to every other consumer.

Factory materials are **frozen after creation** unless their config says `mutable: true`.
Pass it for any material whose colour or intensity is written at runtime. Freeze behaviour
is never inferred from the material's name, and a test guards the migrated call sites.

`ModelLoader` takes `{ lightFactory, textureLoader }` as its fifth argument, so accent lights
are registered and speaker textures are cached. `_fitAndPlace()` preserves the glTF loader's
handedness conversion via `ModelLoader._rootHandedness()`. Model configs therefore carry no
mirror signs in `scale`; never add a `-1` there to "unmirror" a model.
Noninteractive DJ-console, PA-speaker and bass-bin models are non-pickable to avoid
unnecessary XR ray tests; models without an explicit `pickable` setting retain Babylon's
existing default.

### Teardown
Every factory and loader exposes `dispose()` (`TextureLoader`, `ModelLoader`,
`MaterialFactory`, `LightFactory`). `VRClub.dispose()` calls all four. They own IndexedDB
connections, in-flight downloads and `DynamicTexture`s that `scene.dispose()` does **not**
reclaim. Anything you add that holds one of those must be released there.

## Build and service worker

Quest uses `npm run build:quest` for the same content-hashed production web build.
It also copies `LICENSE`, `ASSETS.md` and `licenses/`. `npm run quest:prepare` validates
the owner's public HTTPS URL, real Meta App ID, permanent package ID, external signing
key and certificate, then writes ignored `quest-package/` configuration. It builds no APK.
Only an explicitly prepared public `assetlinks.json` is copied into `dist/.well-known/`;
publish it at the origin root even with subdirectory hosting. See `docs/QUEST.md`.
Keep keystores, credentials and packaging outputs out of source and the web server.

`index.html` is the single source of truth for the script load order. `scripts/build.mjs`
**derives** the bundle order from it by parsing the `<script>` tags — never add a second
hand-maintained list. The build also **generates** `dist/sw.js`: its `PRECACHE` array and
`VERSION` come from the content hashes of the emitted bundle, because `caches.match()`
compares the full URL including the query string and a hand-written list cannot track them.
Production emits no JavaScript source map; `VRCLUB_SOURCEMAP=1 npm run build` is the explicit
local-only opt-in. The build enumerates its output and fails if a default build contains a
`.map` or a documented source-only file.

The build gzips every `dist/js/models/**/*.glb` in place (same URL), since Cloudflare Pages serves
them uncompressed. `ModelLoader.inflate()` restores the exact source bytes in `downloadModel()`,
so load shipped models through `ModelLoader`; a browser test that parses a built GLB directly must
call `window.ModelLoader.inflate()` first. Needs `DecompressionStream` (Chrome 80, Safari 16.4,
Firefox 113).

The service worker owns the **app shell only**. Models, textures and `.env` files are owned
by `IndexedDBAssetCache`; caching them in both places doubles ~60 MB of storage and exhausts
the origin quota on a Quest. The three Babylon vendor scripts (~9.5 MB) are not installation
precache entries: a bounded, same-origin cache-first cache stores only those allow-listed
scripts. Activation warms them (normally from the browser HTTP cache) because the first page
loaded them before the new worker controlled it; later misses return the network response
immediately and finish the cache write through `event.waitUntil()`. This preserves subsequent
offline starts without putting the vendor payload on the install-critical path or blocking
script execution on Cache Storage.
Warm vendor URLs match the page exactly: versioned in development, unversioned
in production. Only the scope root and `index.html` may refresh the canonical shell;
`link/`, `broadcast/` and unrelated navigations bypass it. Navigation writes use
`event.waitUntil()`. The PWA regression checks the first offline reload before
any controlled online reload, and again after visiting the broadcaster.

**PWA contract.** `manifest.json` (served as `application/manifest+json`, `no-cache`, because its name is not hashed; the
same goes for `icons/` and `screenshots/`) declares id, scope, `standalone` with `display_override`, a `launch_handler`
that reuses the open window, 192/512 `any` icons, a 512 maskable icon and real screenshots in the `wide` and `narrow`
form factors (captured from the club; their `sizes` are tested against the files). `index.html` adds a 180 px
`apple-touch-icon` and an iOS title. The browser's install offer is deferred (`beforeinstallprompt`) and shown as an
**Install app** button in the About panel (`#installApp`, hidden until the event fires and in an installed window); it
is spent after one use and removed on `appinstalled`. `test/e2e/pwa.spec.mjs` asks Chrome itself (`Page.getInstallabilityErrors`,
`Page.getAppManifest`), checks the served media type and every image, drives the install button and reloads the shell
offline. Regenerate icons with `npm run icons` (the 180 px one included), which resizes `design/icon-source.png`; the maskable icon draws the same artwork at 80% so launcher masks never clip it. Screenshots are not generated by a script:
recapture them from the running club when the look changes and keep each form factor's size identical.

`npm run version:bump` rewrites `index.html`, `package.json`, `sw.js` and `serviceworker.js`
together. A contract test fails if any of the four disagree.

Production is the **built** `dist/`. **The `main` branch is published to GitHub Pages** by the `deploy` job in
`.github/workflows/ci.yml` only after `verify`, `e2e` and `audit` pass (GitHub Pages source
must be set to "GitHub Actions"). **The `Quest` branch is published to Cloudflare Pages** (project `nocturne-vr`,
served at `nocturne.mitwee.nl`): `npm run deploy:cloudflare` from a logged-in machine, or the `deploy-cloudflare`
CI job when the `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` secrets exist. That project's production branch
is `Quest`, so a deployment made with any other `--branch` is only a Preview and never reaches the custom domain.
The relay Worker is deployed separately with `npm run deploy:worker`. GitHub Pages ignores `_headers`, so
`frame-ancestors` and the immutable asset caching there only apply on Cloudflare Pages or Netlify.

Search engines and link previews use `https://nocturne.mitwee.nl/` as the only canonical URL.
`index.html` owns the title, description, Open Graph/Twitter metadata and the visible
`WebApplication` microdata in `#modelCredits`; `robots.txt` points at the one-URL `sitemap.xml`.
The 1200x630 preview is `icons/social-preview.png`, cropped by `npm run social-preview` from the editable artwork
`design/social-preview-source.png` (kept outside `icons/` because the build copies that whole folder into `dist/`).
The generator losslessly compresses the PNG to preserve headroom under the deployment payload ceiling.
`npm run quest:art` reuses the same artwork for the SideQuest banner. `scripts/build.mjs` copies all four crawl/preview assets into `dist/`.
Keep development and `pages.dev` hostnames out of canonical metadata and the sitemap so they do
not compete with production in search results.

The production builder minifies the CSS with esbuild and hashes the minified bytes; JavaScript is
already emitted as an IIFE minified by esbuild. Keep source styles readable in `css/styles.css`;
never commit generated `dist/` output.

`.gitattributes` pins LF line endings and marks `js/vendor/**` as `-text`. The vendored
bundles are byte-pinned by sha384, and Windows `core.autocrlf` would otherwise rewrite them
and fail `npm test`.

## Assets

### Configurable character cast

The detailed cast retains source-neutral facial expressions and a night-out wardrobe
of fitted shirts, cropped tops, tailored layers, halter and cut-out dresses.
Never paint or procedurally shape smiles, or bake them from generic face-shape sliders.
Use expression changes only when verified official expression options are supplied
for that avatar; none are currently integrated. The lightweight cast keeps its authored faces.
`scripts/characters/generate.py` authors both base and optional wardrobe faces; rebuild
both sources and production catalogs after changing their recipes. Standing-idle retargeting
matches the source hip-to-neck direction rather than amplifying upper-spine pitch across
different body proportions; contact, dance and work bends remain intentional.
The DJ rig measures its headphone cup geometry in the Head frame and places its real palm
on the shell through cue nods. See `ASSETS.md` and the character rig/retarget tests.

Curated detailed outfits may combine separate tops and bottoms: source generation
unions their body masks and merges them into the existing two garment colour regions.
Measured eye landmarks use the source atlas cell recorded in each recipe, not an
assumed 2x2 layout. Fashion pack hashes and attribution live in
`design/characters/provenance.json`; Asha's crop top is explicitly CC BY 4.0 and its
author-original source header hash is checked before generation. Unversioned CC-BY
candidates and poorly fitting braid sources were not imported. New garments remain
outside the procedural-print allow-list unless verified plain.

**Personal wardrobe:** `AvatarAppearance` validates the complete versioned
descriptor (v1: base, hair, outfit and four hex colours; complete v2 additionally
requires glasses, facialHair and hat, and permits bald hair; complete v3 adds
`shoes` original/loafers/pumps/heels and `legwear` bare/sheer-black/sheer-nude), instantiates selected fitted
parts with private factory materials and shared textures, and supplies preview
models. `PersonalAppearance` is mixed into `VRClub`; it owns
`vrclub.personalAppearance`, acknowledgement-based saves/resets and bounded,
on-demand wardrobe source loading. `AvatarEditor` owns desktop/phone and
in-headset previews. Choosing an ordinary character clears the custom wardrobe.
Custom personal bodies stay detailed regardless of NPC style/lightweight choice.
The same descriptor drives self/mirror and remote bodies; include it in stale-load
guards even when the base ID is unchanged. Never clone source textures or mutate
source materials. The relay's optional `appearanceSelection` capability validates
and retains descriptors only in membership/avatar frames, not every pose.
Older relays must report unsupported sharing. Source generation uses
`AVATAR_WARDROBE=1`; `npm run build:wardrobe` emits 17 optional GLBs and their
catalog. About 47.9 MiB is optional, downloaded per selected base; total deployed
payload measures 163.6 MiB (CI ceiling 165 MiB; source asset audit ceiling 160 MiB).
No upload or avatar service. Every outfit selects its own authored skin-occlusion
mesh so covered skin never pokes through clothing.
Four-channel vertex colours on those three source skins are shoe-occlusion
masks, disabled visually. Footwear selection filters indices on instance-owned
geometry; never edit shared geometry. Each shoe option includes the eyes, so
switching shoes adds no draw. Hosiery is an opaque leg-weight-only vertex tint,
not alpha blending, an extra mesh or a per-frame updater. Detailed women wear
sock-free loafers, flat ballet pumps or heeled ankle boots; lightweight shoes
stay authored. The `heels` label must say heeled ankle boots, not pumps.
`AvatarDetails` fits original procedural glasses, beards/stubble and hats to
the real head/face: one opaque skinned vertex-colour mesh, no new textures
or per-frame updater. Head accessories preserve first-person/mirror hiding.
That same mesh also carries restrained garment prints on selected NPC shirts
and sweaters in both styles, and on personal Casual outfits. Original orbit/wave
motifs and hand-authored Japanese 音 (sound) / 光 (light) use no downloaded font.
`_printGeometry()` clips ink to actual garment triangles and interpolates their
skin weights (including small natural neck blends), never weights a shirt to
the head. Changing outfit/top colour rebuilds this static geometry only; it
must not add another mesh, texture, per-frame projection or descriptor field.
Tailored Smart outfits stay plain. Baked MakeHuman graphics on casual shirts
02/04/06 are neutralised before atlas generation. Catalog `printSurfaces` is
the detailed/wardrobe print allow-list; unknown garments receive no overlay.
See ASSETS.md for dictionary and footwear sources.
The editor upgrades v1/v2 drafts to complete v3, offers accessories in desktop/phone
and a VR subpage (never over 12 buttons), and hides fitted hair under headwear.
The client negotiates `appearanceAccessories` for v2+ and
`appearanceFootwear` for v3 in the existing acknowledged avatar frame; never
put those versions in a join URL to an unnegotiated relay.
Deploy both frontend and relay; unsupported sharing must preserve the saved look.
NPC assignments are deterministic in both styles. Detailed bouncer/Idris, Ellis and
Ren are bald; the lightweight bouncer/m7 (and derived vm4) retain their original
scalp and eyebrows/side hair, with crown geometry removed offline. Lightweight m4
and its vm5 variant keep full hair; `--restore-hair` restores m4 from the matching
m3 crown without changing its rig or clips.
The avatar optimizer preserves height using referenced vertices only: discarded hair
vertices must never stretch the visible scalp into a spike. The pack-free wardrobe
refresh repairs the affected pre-existing scalp peaks before rebuilding variants.
`AvatarDetails.phone()` fits the outside queue caller's single opaque phone
mesh to the raised palm, parents it to the actual wrist and includes it in
`npc.meshes` for scoped lights/visibility. Root disposal/style replacement owns
it; never add a per-frame prop updater. Props above the head are excluded from
player/preview body-sizing bounds.
Wardrobe sources are shared while in use and retired after the final instance
leaves; do not retain every visited base's decoded textures for the whole session.
Physical-headset fit, controller feel and frame cost remain unmeasured.

`CharacterStyles` is the style authority: default `quaternius`, opt-in `diverse`.
`setCharacterStyle()` selects/saves the host's choice (`vrclub.characterStyle`);
`setLightweightCharacters()` is an independent, always-personal Quaternius override
(`vrclub.lightweightCharacters`). Read the applied style with `getCharacterStyle`,
the room choice with `getRoomCharacterStyle`, and loading/errors with
`characterStyleStatus`. Both DOM Club/Crowd and VR CROWD delegate here. The override
must stay live under the guest control lock and must never alter the shared choice.

Shared appearance is the enum `show.fx.characterStyle` in ALL show modes, separately
from manual fixture state. The existing relay validates/holds this flat map, so
no Worker deployment is needed. Old hosts without the field imply Quaternius.
Host promotion keeps the current room style; leaving or losing visibility of the
host restores this device's preference. No reload, reconnect, manual-light takeover
or tier/count change is part of switching.

`characterCatalog.js` is generated by `npm run build:characters` from 34 verified
CC0 adult bases/recipes with an attributed CC BY 4.0 crop top on Asha under source-only
`design/characters/`. It contains literal
asset URLs for the production allow-list, measured eye landmarks, unique NPC
assignments (14 dancers, 8 guests, bartender, bouncer, 8 queue, two alternative DJs)
and a separate seventeen-ID player mapping preserving women/men pools. The relay's
identity pool and network capacity are unchanged. Do not use the NPC mapping for
player IDs: NPC `f5` is Felix, whereas player `f5` is Leila.

Sources load once per URL. Every source animation is stopped; instantiated people
share materials. Detailed hair is explicitly alpha-TESTED, never alpha-blended,
and writes depth. All other imported-opaque rules still apply. Procedural staff
retain UE bone names; clip-driven people have modular aliases/metacarpal helpers.
The new cup grip uses anatomical landmarks, not the old wrist-local axes.

A switch preloads replacements before replacing meshes/rigs on the EXISTING NPC
objects, retaining mingler/partner/bar state, rebinds glass/bottle/cigarette bones,
scoped lights, colliders and shadows, rebuilds local/mirror/remote people, rejects
stale async loads, and releases unused source containers. Never dispose shared
materials while old-style player instances still exist. `_loadPlayerSource` and
generation guards are required on both local and remote builds. Controller roll,
cloth appearance and GPU/CPU cost on a physical Quest are unmeasured.

- **Textures**: local `./textures/{factoryFloor,walls,ceiling}/{diff,normal,roughness,ao}.jpg`
  (Poly Haven, CC0; normal maps are the DirectX `nor_dx` variant). Not fetched from a CDN.
  The folder name is part of the IndexedDB cache key, so replacing a set means renaming its
  folder — overwriting files in place leaves returning visitors on the old maps for 30 days (textures are not
  fingerprinted; models are, so a GLB may be rebuilt in place).
- **Models**: local `./js/models/` — `djgear/source/pioneer_DJ_console.glb`,
  `paspeakers/source/stage_speaker___black.glb`, and the characters in `avatars/`.
  Characters: the Quaternius `club-*.glb` files share one UE-mannequin rig and carry their clips
  inside the file, EXCEPT the crowd (next bullet). `_spawnAvatar(..., { clip })` keeps one clip and
  disposes the rest; `_spawnAvatar(..., { clips })` keeps several named ones as `npc.poses`
  (see "the guest who works the room"). After building or replacing one, run
  `npm run optimize:avatars -- <file>` (it merges skinned parts that share a skin and material, packs
  `COLOR_0`, `WEIGHTS_0` and `JOINTS_0` into normalized 8-bit accessors, welds the vertex-coloured crowd,
  simplifies non-DJ/non-guest meshes while preserving their vertical extrema, and resamples animation
  keys; a character remains ~6 draws and a contract test fails above 6). **It is idempotent by a ceiling**: a crowd person is
  simplified (to 50%) only while above 4,500 triangles (9,000 for the other characters), because every unconditional run
  halved the faces again; a unit test fails if a shipped crowd person is under 2,400 triangles. Never rebuild the crowd with
  `--optimize` twice from the same files by hand-editing that ceiling away. Add every new GLB to `ASSETS.md`. The three
  Mixamo GLBs are source-only historical assets, excluded from Quest distribution
  (Quaternius's free libraries have ONE dance clip, `Dance_Loop`). The two Quaternius sci-fi prop packs were evaluated and not used:
  chunky pieces (a 1.6 m chair, 2 m desks, 4-6k-vertex crates) that do not fit this club.
  The DJ console and PA speaker are **optimised derivatives**: run
  `npm run optimize:models` after replacing or editing either (idempotent; `npm test` runs it with
  `--check`). Never put a 4096 px texture in the scene — a Quest shares its memory with the browser
  and each one costs ~85 MB with mips (the budget is in `test/e2e/budget.spec.mjs`). The speaker
  GLB is deliberately textureless: `ModelLoader.applyPASpeakerTextures()` applies the external
  `paspeakers/source/authored/textures/small_speaker_1_1001_*` set to every mesh: original-GLB
  albedo/normal (2048 px) and shared packed ORM (1024 px). Keep `invertY=false`, normal-map
  handedness matching glTF, metallic/roughness factors at 1, and no uniform emissive floor.
  The optimizer recovers these images before stripping a replacement's embedded copies.
  The resource-budget snapshot also reports active-submesh proxy draws by subsystem, active
  material/texture/effect counts, transparency, instancing/shared geometry, shadows, reflection
  targets and particle systems. Its IWER XR numbers are regression evidence, not Quest frame
  timing or a device-specific draw-call budget.
  Do not use Draco, meshopt
  or KTX2: Babylon fetches their decoders from a CDN, which the same-origin rule forbids.
- **The crowd is 17 different people** (`club-crowd-f1..f8`, `m1..m9`), plus the bouncer (`club-crowd-bouncer`, same build): the CC0 Quaternius Modular Women and
  Modular Men packs, recoloured (skin tone, hair, clothes, silver heads for older guests) and given the club's own
  dance and idle clips. They are NOT on the UE mannequin: their rig is the 62-bone modular one (a `Body` bone
  carries the height and the legs hang from it, free-standing IK foot bones, arms-down bind pose, no dance clip),
  so `node scripts/build-crowd-glbs.mjs --women <dir> --men <dir> --optimize` retargets the clips offline: trunk
  bones take the source's WORLD rotation delta from its bind pose, and legs follow the source's
  world bone directions. Arms use shared offline `scripts/arm-frame.mjs` rotations to align BOTH the limb axis
  and elbow hinge plane, not independent swing-only upper/lower rotations: the shipped `Groove_Bounce`
  reproduced a ~54-degree hinge mismatch despite matching its joint positions.
  `test/rig.test.mjs` enforces hinge alignment >0.98 for both arms across lightweight/detailed grooves and
  `Dance_Loop`. Shared `armPronation()` puts 70% of palm roll into the forearm, capped at 75 degrees,
  preserving the exact world palm target; the real-rig regression also bounds forearm rotation below
  76 degrees and wrist roll below 61 degrees (detailed ArmsWide previously put up to 134 degrees
  into the wrist). The >0.98 hinge check applies to the upper arm before that forearm pronation.
  Default groove hands inherit forearm roll; explicit palm targets remain honored.
  Foot bones are placed at the end of the animated legs.
  `--refresh-static` also reauthors `Dance_Loop` from the local guest sources; after changing the arm frame,
  rebuild lightweight people/variants first, then refresh existing detailed/wardrobe dance clips with
  `node scripts\characters\build.mjs --refresh-dance` and
  `node scripts\characters\build.mjs --wardrobe --refresh-dance`; this selective refresh preserves
  artwork, hair, accessories and all nondance clips. Selective refresh prunes only unused
  accessors/buffers, preserving anatomical helper nodes and all normals, UVs and wardrobe masks;
  a pruning regression was found and fixed using the full suite.
  This is offline authoring only: no runtime IK or per-frame allocation is added, and physical-headset
  appearance remains unverified. The floor dancers also carry the procedural grooves (see
  `js/crowdDance.js` above). Each person is ONE mesh with ONE material and per-vertex
  colour (no textures, ~0.8 MB), where the Universal Base Characters cost about six draws. The cast, palettes
  and which people carry the guest clips live in that script's `CAST`; props (pistols, hats, crowns) are dropped.
  `test/rig.test.mjs` measures the real skeletons dancing (limbs rigid, feet on the floor, hands moving) and is
  what catches a wrong axis or flipped side; `test/unit.test.mjs` pins one skin, one draw, one material and the
  clip sets. Do not hand-edit the GLBs: change `CAST` and rebuild.
- **Nobody appears twice.** The 17 people above plus 13 recoloured **variants** (`club-crowd-vf1..vf7`, `vm1..vm7`; `VARIANTS` in
  the same script, `node scripts/build-crowd-glbs.mjs --variants`, no packs needed; `--refresh-static` and a full build
  regenerate them) give the club 31 different people: 14 dancers, 8 side guests, the 8 in the street queue and the bouncer.
  A variant swaps skin, hair and garment colours of its base (clusters told apart by where they sit on the body) and
  copies body, rig and clips, so the base's silhouette and clips carry over (a `vf6` from `f7` also has the railing
  pose). Every slot in `crowdSlots`, `_guestSlots()` and `_streetSlots()` uses a source ONCE, and no two source ids may
  load one file; a unit test fails on either. Add a person by adding a `VARIANTS` entry (give it the same clip set the
  slot needs: queue talkers and phone users need a guest-clip base) and a source and slot. Variants are never player
  avatars: the relay's pool stays `f1..m9`, so a remote guest can look like an NPC (and the relay would need a deploy
  to change that). Their GPU/download cost on a Quest (about 1 MB each, only the tier's people are fetched) is unmeasured.
- **Sources load per tier.** `VRClub.AVATAR_SOURCES` (`js/club/11-audio-crowd.js`) lists every character file by
  id (`sourceIndex('f1')`); the crowd and guest slots point at them. Only the files the active tier shows are fetched
  (`_requiredCrowdSources`: the player's body, the bartender, the first N dancers and the first N guests), so a
  Balanced headset downloads about half of what Ultra does; `_applyCrowdSize()` fetches the missing ones in the
  background when the tier rises (`_topUpCrowdSources`) and places them afterwards. In
  `_crowdSourceContainers` `undefined` means "not requested yet" (the slot waits) and `null` means "failed"
  (another loaded character stands in). A character a tier hides is paused, and restarted when shown, only through
  `VRClubAudioCrowd._setAnimating(npc, on)`: Babylon 9's `AnimationGroup` has `isPlaying` and NO `isPaused`, and the
  old `group.isPaused && group.restart()` check never restarted anyone, so dancers brought back by a higher tier stood
  frozen (`test/e2e/tiers.spec.mjs` goes Ultra, Balanced, Ultra and fails on any character whose bones do not move). After
  any GLB loads late, `_restoreLightBudgets()` resets the light budgets the glTF loader raised on every scene material.
  Slots are ordered so the first six are already varied (men and women,
  several skin tones, a silver head and a punk). `club-dancer-*.glb` now only dress the player's own
  body and the bartender is the female guest file with a black tint; `club-guest-male.glb` is a build source only.
- **Who is in the club** (`vrclub.hiddenPeople`, resolved by `VRClubCore.resolvePeopleVisibility()` into
  `this.peopleVisibility`). A guest can send three groups home, separately or in combination: **dancers** (`dancerN`),
  **bystanders** (the side guests `guestN`, the mingler, the bartender, the bouncer and the street queue) and the
  **DJ**. `isPeopleVisible(category)` is the only read; `setPeopleVisible` / `togglePeopleVisible` (`'all'` comes back
  only when every group is away) are the only writes, and they persist and then call `applyPeopleVisibility()`.
  Exactly three places act on it: `_applyCrowdSize()` (which turns a hidden group's target into 0, so a quality-tier
  change can never resurrect it), `_showStreetPeople()` and `_applyDJVisibility()`. `_requiredCrowdSources()` also
  gates on it, so a group nobody can see is never downloaded, and `_applyDJ()` only records `_djWanted` while the DJ
  is away. Saved hide preferences remain **personal and local**. In a room, the host's DJ visibility also sets
  room presence through the optional `show.dj` field. `setRoomDJVisible()` layers that transient override
  into `isPeopleVisible('dj')`; a guest can still hide the DJ, but cannot resurrect one the host sent home.
  Persistence and toggles use the personal map, never the host's effective visibility. The override clears
  on leaving or losing the host. Personal controls are never host-gated (the VR
  button uses `action: 'people'` with no `control`, and `initRoomGuestLock`'s `keep` selector includes
  `[data-people]`). Three surfaces only call `togglePeopleVisible`: the VJ panel's "Who is in the club" section, the VR
  quick menu's CROWD page (its own HOME button; it used to sit at the bottom of COMFORT, where nobody found it) and the
  VJ desk's RESIDENT DJ button.
- **Ambient bystander poses.** Fixed bystanders still evaluate exactly one clip: the mezzanine guest f7 grips the
  rail through the club-authored `Idle_Railing_Loop`. Her wrists sit above and behind the 6 x 5 cm top tube, and
  the generated clip drives all three joints of each finger so the knuckles cross its dance-floor side and the
  fingertips curl back underneath; do not reduce this to a wrist-on-centreline assertion, which allows the straight
  hand mesh to pass through the metal. One high-tier queue guest outside uses
  `Idle_TalkingPhone_Loop` (never an indoor slot beside the PA); the bouncer uses the neutral `Idle_Loop`. The source
  guest files and every `guest: true` modular crowd file carry the ambient clips. f7 and the mingler (m6, a taller
  variant fitted to his 1.84 m frame) carry the procedural rail clip. `_streetSlots()` and `_guestSlots()` are the
  assignment authority, and unit/rig tests verify the clip exists and the wrist/knuckle/fingertip grip fits the real rail.
  A fixed guest never starts in `Idle_Talking_Loop` without a visible partner, and one-shot gestures such as `Yes`
  are never looped as an idle. The seated f6 bar regular's pelvis is aligned to the real 0.76 m stool seat and both
  wrists rest on the 1.1 m counter; the rig test measures those contacts on the shipped GLB.
  A slot's `ambient` map adds a slow, bounded attention yaw and small playback-rate variation over the authored breathing
  and hand motion. It never moves a rail grip, dancer, rig-driven character, mingler, or somebody currently talking to
  the mingler. The absolute-time wave plus elapsed-time yaw easing is refresh-rate independent and allocates nothing.
- **The guest who works the room** (`js/club/11-audio-crowd.js`). Exactly one side guest (slot 2, `m6`, carrying
  `mingles: true` and `clips: ['Walk', 'Dance_Loop', 'Idle_Loop', 'Idle_Talking_Loop', 'Drink_Loop', 'Smoke_Loop', 'Idle_Railing_Loop']`) does not stand
  still: he walks a round, joins the other standing guests' conversations, visits the bartender, watches and sometimes joins the dance
  floor, goes outside to smoke, and visits the balcony. `_updateMingler(dt)` runs from `updateDancers()` next to
  `_updateBouncer`. **He lingers**: a conversation is 22-38 s, watching the floor 25-40 s, the bar is two sips with a
  chat between them (~25 s), a cigarette 75-105 s and the balcony 25-40 s at the rail plus 25-40 s talking. He walks
  about a quarter of the time (the real-club test fails above 45%); before 2026-10-08 he walked most of it.
  His dance uses the same two-beat clip anchor and pulse as the crowd, resting when neither kick nor
  rhythm is present. In rooms, the host's timestamped pulse, phase and tempo travel in the existing show
  metadata, so listeners, silent guests and late joiners follow the same music. Missing or stale metadata
  falls back to the canonical room-clock animation at 120 BPM, not a guest's local analyser. Promotion
  replaces the old host clock with the new host's music; the route itself never changes.
  - **In a networked room**, `MinglerClock` samples a deterministic round from the relay's `world` welcome
    (`v`, `startedAt`, `seed`), not local startup, random frame updates or host snapshots. The client advances it
    with `performance.now()` and corrects it using timestamped heartbeat replies (half-round-trip compensation).
    Late joiners, hidden bystanders, missing-tier partners and a hidden host's mingler cannot change the round;
    conversations retain their canonical dwell even without a visible partner. Host handover preserves it, and an
    empty room starts a new clock. Positions, height hints, yaw, clip phase, bar stages and cigarette burn follow that
    timeline; existing physical hand/glass, mouth/smoke, collider and shadow paths remain in use. Offline and older
    relays retain the local round. Network latency can leave a small clock difference; this is not headset timing evidence.
  - **The round is hand-placed, never derived or random** (`_minglerRoute()`): a chain walked up and
    back down (`state.node` / `state.dir` ping-pong), with `home` (index 1) his own placed spot. `guest` on a node is
    the guest slot he stops at; `bartender` marks the one customer-side bar stop; `activity` marks the intentional
    solo `watch`, `dance`, `smoke` or `balcony` stops; a node without any of those is a corner. Every indoor leg was measured
    to clear all 14 dance-floor slots, every standing guest and the bar furniture by at least 0.8 m; the route approaches
    and leaves the bar through the measured gap between stools instead of cutting diagonally through a seat. The outside
    route uses the centre of both doors to stay clear of the bouncer and queue. A unit test re-measures it. Corners
    are navigation only and are passed without a dwell; only social and named activity nodes stop. Moving any crowd,
    guest, bar, entrance or mezzanine slot means re-running that test.
    Standing conversation stops keep 0.8-0.9 m between roots, turn slightly toward the partner's ear and alternate a
    small, eased upper-torso lean while talking. A scene animation observer restores the unmodified chest
    before animation and applies the world-space bend afterward, so paused clips cannot accumulate it and
    the feet stay planted. The balcony rail pose and bar service retain their measured contacts; the lean
    returns to zero on departure. The shared clock supplies the same conversation phase in a room.
    Real-GLB tests cover both character styles and several orientations; headset appearance is unmeasured.
  - **Height comes from the venue.** `_minglerSurfaceLevel()` reads `VenueLayout.vestibule.walkLevel()` and then
    `MezzanineLayout.walkLevel()`, so the same authoritative surfaces used by the player carry him up the entrance
    stair to street level and up the mezzanine stair to the deck. His collider and contact-shadow translations include
    that root height; the real-club test verifies both throughout the route.
  - **Speed.** 1.05 m/s with the `Walk` clip at `route.speed / route.walkClipSpeed` (the packs' walk is authored for
    1.4 m/s, the same mapping `AvatarManager` uses), deliberately independent of `npc.baseSpeed` so his feet do not
    skate. Idles play at `npc.baseSpeed`.
  - **One group plays at a time.** `_playClip(npc, clip, speedRatio)` starts the new group (blending from the old
    pose), stops the old one and reassigns `npc.animations = [next]`, so `_setAnimating()` pauses and restarts the
    right clip across a tier change.
  - **He carries his own collider and contact shadow.** The occupant collider is its own mesh (a left-behind one is an
    invisible wall) and the contact shadows are ONE thin-instance buffer rebuilt only when the enabled set changes, so
    `_moveContactShadow()` rewrites his own translation in place (`_refreshContactShadows()` records `npc._shadowIndex`).
  - **The people he stops at** turn toward him and play `Idle_Talking_Loop`, then go back to their placed pose and yaw
    (`slotClip` / `slotYaw`). Only one person eases back at a time. Guests have `homeYaw === null`, so
    `updateDancingNPCs()`'s proximity yaw never fights this.
  - **At the bar**, the bartender and m6 turn toward each other and run an explicit sequence: order, serve, glass on
    counter, pickup, drink, return, glass on counter (and a 7 s chat), a second pickup, drink and return, clear. One persistent PBR glass is handed from the
    bartender's hand to the measured counter top, then to m6's palm; it follows that palm while `Drink_Loop` raises
    it to his mouth, returns to the counter, then goes back to the bartender's hand. The glass itself NEVER
    interpolates through open space: it is either fixed to a hand or fixed on the counter, and ownership switches
    only after the relevant hand reaches the same measured point. The bartender is driven by an `AvatarRig` so both
    hands physically place, clear and resume washing the glass. M6's one-shot clip is explicitly phase-synchronised
    in `_syncMinglerDrinkPose()` rather than trusting render-loop animation time. The real-club test holds every
    hand/counter contact under 12 cm and the glass rim within 10 cm of his lips. The mesh and pose vectors are reused without per-frame allocation.
    **The cup rides in his palm and tips.** `_updateMinglerGrip()` places it at the palm centre (wrist and `Middle1.R`
    midpoint) plus 4.5 cm toward the palm's face and 1 cm along the thumb side, from the m6 skeleton's wrist-local axes
    (fingers +Y, thumb side -X, palm -Z; if the rig is rebuilt, re-measure them). `_tiltMinglerCup()` turns the cup
    along the thumb axis, less 0.28 rad of the relaxed grip's natural cant, so it is upright on the counter and tips
    only for the sip. `Drink_Loop` (`DRINK` / `DRINK_POSE` in `build-crowd-glbs.mjs`) leans him to the counter, rests
    his free hand on it, wraps the fingers, lifts with the elbow low, tips with his head back, swallows, and sets it
    down; `test/rig.test.mjs` places him as the club does and holds the cup within 3 cm of the counter glass at phases
    0.2 and 0.86, the rim within 7 cm of his lips, the tilt, and planted feet. Retune with that test, not by eye.
    Headset feel is unverified.
  - **Intentional solo stops.** At home he uses `Idle_Loop` while facing the dance floor.
  - **The balcony** is a solo stop next to somebody: the node carries `activity: 'balcony'` AND `guest: 3` (f7). He
    stands at x -9.93, a metre along the rail from her, both hands on the rail (`Idle_Railing_Loop`, measured: wrists
    0.394 m ahead of his feet, 1.09 m up; the rail is x -9.54, 1.08 m above the deck) watching the floor; when that
    dwell ends `_minglerTurnToTalk()` turns them to each other (both `Idle_Talking_Loop`, f7's slot keeps that clip
    through `clips`). Leaving puts her back on the rail through the usual `slotClip` / `slotYaw` return.
  - **Smoking outside.** `Smoke_Loop` is a 12 s loop: hand low with the palm turned in, an ash flick, then the hand
    comes up PALM TOWARD THE FACE so the cigarette between index and middle fingers points at his lips, a ~1.7 s drag,
    and a chin-up exhale. The wrist targets were measured on his real face: the old clip put the wrist at the mouth, so
    hand and cigarette vanished into his head. `build-crowd-glbs.mjs` hands can carry `thumb` (which way the index
    side faces) as well as `fingers`, which is what turns a palm. The cigarette (`_createMinglerSmoke`) is one
    vertex-coloured unlit mesh plus a glowing tip, PARENTED to `Middle2.R` by `_attachCigarette()` once per stop,
    from the current finger joints. **Spawned people are mirrored in the world** (`_spawnAvatar` replaces the glTF
    root's handedness flip with a plain yaw), so the palm is computed in the body's own frame, never as a world-space
    cross product. A drag is detected from geometry (filter within 5 cm of a mouth node on the Head bone), never from
    clip timing: the tip glows, and 0.45 s after the hand drops an exhale leaves the mouth up and toward the smoking
    hand. Two small particle systems (`minglerSmokeWisp` 60, `minglerSmokeExhale` 45, the club's
    `_fogParticleTexture`, standard blend) run only while he smokes; the cigarette burns down to 55% over the stop.
    Headset cost is unmeasured (a few dozen particles and three draws while he smokes outside).
  - **Tiers.** He is guest slot 2, so Balanced (2 guests) does not show him at all; on High a stop whose guest is
    absent is walked straight through (`_minglerArrive()` departs at once). No per-frame allocation. His cost on a
    headset is **not measured**.
  - **Tests.** `test/unit.test.mjs` re-measures the round's clearance, simulates fifteen minutes of it (rail before
    the balcony talk, two sips, walking under 40% of the time) and checks it is frame-rate independent;
    `test/rig.test.mjs` places him as the club does (mirrored) and checks the cigarette's filter reaches his lips while
    the burning end and every fingertip stay out of his face, that the drink reaches his face, and that his rail
    wrists land on the real rail, all without sliding either foot; `test/e2e/crowd-dance.spec.mjs` raises the tier to
    ultra and walks him a whole round in the real club (filter at the lips, glowing tip, exhale, burn-down, hands on
    the rail within 8 cm, a conversation with f7, the physical bar sequence, closest approach 0.8 m to 22 floor
    characters, street z 7.1 and balcony y 3.0). After changing his clips: `node scripts/build-crowd-glbs.mjs
    --refresh-static --only m6 --optimize` (no asset packs needed).
- **The seated bar regular.** Guest slot 1 (`f6`) sits on the stool at z -11.6 with authored
  `Seated_Bar_Idle_Loop` / `Seated_Bar_Drink_Loop` clips: her pelvis stays on the measured seat and both feet remain
  planted. She LEANS ON THE BAR (torso tipped forward, head level, both elbows bent ~135 degrees, forearms on the
  counter) with her right hand resting beside her bottle; the idle adds breathing, glances, a weight shift and a left-hand
  drum. The drink (8 beats, runtime ranges pickup 0-0.2 / drink 0.2-0.72 / return 0.72-0.94) rolls the hand round the
  bottle, lifts it with the elbow DOWN (an elbow behind her back was the old, unnatural drink), tips her head back for the
  sip and a swallow, lowers it and sets it down. The runtime bottle rides in her palm, 6 cm up its axis and 3 cm
  toward her midline, and tips toward her lips with `VRClubAudioCrowd.barBottleTilt(phase)`, the same curve
  `scripts/build-crowd-glbs.mjs` uses to wrap her fingers; its resting point is her measured resting palm
  (`test/rig.test.mjs` fails if they drift). The generic `Seated_Loop` (stools, balcony) stays the upright pose
  (pelvis ~0.88 m, built for 0.76 m seats) and is NOT the bar idle; low seats (couch, toilets, seat height under 0.6 m) use
  `Seated_Low_Loop` (pelvis on the cushion, hands on the thighs), chosen from `state.seatH`.
  and is NOT the bar idle. `_updateBarPatron()` alternates long idle periods, bartender conversation and an occasional
  drink; the prop is either fixed on the counter or fixed to her hand, never interpolated through open space. The
  bartender gives the mingler's physical service priority and otherwise turns naturally toward the regular while
  they talk. Tune a clip against a headless harness rather than a headset (the rig test measures the real GLB), then
  refresh with `node scripts/build-crowd-glbs.mjs --refresh-static --only f6 --optimize` (3 s, deterministic).
- **Generic DJs are local choices.** `VRClub.DJ_LOOKS` (`js/club/11-audio-crowd.js`) maps `male` (1.78 m)
  and `female` (1.68 m) to `club-dj-male.glb` / `club-dj-female.glb`, built from CC0 Quaternius
  guests. `chooseDJ()` persists `vrclub.questDJ`; neither music nor remote podcast metadata selects
  a DJ. The male guest's beard is cut out by its exact vertices, and a Universal Base
  Characters `Hair_Long`, trimmed in front of the ears (its bangs read
  as long eyebrows) and reworked into opaque nape waves, goes over the short cap and shares its material, so
  the optimiser still merges to ≤6 draws; optimise `club-dj-male.glb` and `club-dj-female.glb`.
  The male also has softened cheek/jaw geometry and subtle age creases.
  `node scripts/build-dj-glbs.mjs --refine-male` refreshes those changes idempotently without
  source packs; the full build applies the same refinement. It preserves headphone geometry and bind matrices.
  Detailed Jin separately uses age 0.82, mature male skin and `long01`-derived
  `loose-nape-waves` (13 tapered curved clumps), preserving height, rig and three draws.
  `AVATAR_ONLY=jin` limits both offline source generation and the character build to him.
  `setDJ(id)` queues behind `initPromise`, loads each DJ once, disposes the previous performer and
  collider, and tints garment and hair (`/^MI_Hair/`) on the DJ's own container so the crowd is
  unaffected. The DJ is then posed by `DJPerformer` through an `AvatarRig` (see `js/djPerformer.js` above); the GLB's
  `Idle_Loop` only plays if the rig cannot drive it. They are fictional DJs, not endorsed artists.
  Both wear the CC0 "Headphones" model (OpenGameArt,
  see ASSETS.md): `addHeadphones()` in `scripts/build-dj-glbs.mjs` measures each DJ's ears and crown from its bind pose,
  moves the cups out to them and skins the mesh 100% to the `Head` joint, so there is no runtime placement to get wrong.
  That makes a DJ SEVEN draws (the six-draw rule is for everyone else; `test/contract.test.mjs` allows 7 for `club-dj-*`).
  A new DJ is a `DJ_LOOKS` entry and an explicitly wired local selection, never an artist lookup.
- **Environment and surfaces**: the reflection environment is `textures/environment/empty_warehouse_01_256.env` (Poly Haven, CC0; how it is made is in ASSETS.md); do not go back to a bright or coloured sky, it tints every metal surface. Floor, wall and ceiling use a packed `orm.jpg` (R occlusion, G roughness, B metallic): add a new surface set with `node scripts/pack-orm.mjs`. Signs are `createSignage()` (one atlas, one additive mesh); its blended material must not write depth, or Ultra's motion-blur prepass smears the stationary logo (`test/e2e/laser-sheet-desktop.spec.mjs`). Every character gets a contact shadow from `_refreshContactShadows()`; call `_applyCrowdSize()` after enabling or moving characters.
- **LED wall**: ONE mesh (`ledPanel_wall`), not one per panel. Patterns still write
  `panel.material.emissiveColor` (a plain holder, not a Babylon material), and `_flushLedWall()`
  copies those colours into the wall's 21x10 emissive texture at the end of `updateLEDWallPass`.
  Do not split it back into per-panel meshes, and do not add a code path that writes a panel colour
  after that flush. The tiled wall collides, with one continuous invisible `ledWallCollider` immediately behind it
  (overlapping the side-wall collision volumes and explicit in `_teleportBlockerMeshes()`).
  `Mezzanine._containLEDWall()` constrains desktop/XR eyes and queued XR movement to its measured room-side
  face plus body clearance, before surface following or a jump early-return. Tracked physical poses bypass
  Babylon's camera collision solver; never rely on the backing mesh alone. A pose already behind it is returned
  to the stage side so the guest cannot become trapped; the constraint adds no mesh and leaves other room surfaces alone.
  The physical `djTable`, not an oversized
  invisible barrier across the booth front, blocks the decks; the one-metre platform margins remain open side paths
  into the operator position.
- **PBR environment**: local `./js/vendor/environmentSpecular.env`. It used to be fetched
  from `assets.babylonjs.com`; a contract test now forbids any third-party origin in the
  critical path, because one CDN outage silently stripped every reflection in the scene.
- `ModelLoader` has **no** instancing API. `createInstance()` / `disposeInstance()` do not
  exist; both PA speakers are separate loads that share one cached download.
- `TextureLoader` pools textures by `${url}_${scale.u}_${scale.v}`. `releaseTexture(texture)`
  takes the texture instance, not a URL, and references are counted on BINDING
  (`applyTexturesToMaterial`), not on pool hits.
- Downloads that read a body must use `fetchBufferWithTimeout` / `fetchBlobWithTimeout`.
  Plain `fetchWithTimeout` clears its deadline as soon as headers arrive, so a stalled body
  hangs startup forever.

### Layout coordinates (`CLUB_POSITIONS` in `js/club/01-core.js`)
- DJ booth: `{ x: 0, y: 0.95, z: -18 }`
- Dance floor centre: around `z = -12`
- Entrance: a 4 m doorway in the front wall at `z = 0` (x -2..2, 3.4 m high) onto the foot of the entrance stair; the
  vestibule (`z 0.25..6`) is a stair hall climbing to street level (`VenueLayout.vestibule.streetLevel`, 2.8 m). Its street
  door (`z 6.3`, x ±1.66, 3.06 m high, sill at street level) opens onto the avenue outside (see The street)
- The club shell ends at its facade: front wall `z 0.25`, side walls, floor and ceiling `z -21.25..0.25` (they used to run 12 m
  on past it, which would have covered the street)
- Bar: along the right wall, `x 9.7..12.25`, `z -13.8..-6`
- PA speakers: flown from the rear truss at `x = ±6`, cabinet top `y = 7.1`, `z = -16`
- Lighting rig side cross beams, their six moving heads and the two side lasers:
  `x = ±CLUB_POSITIONS.sideTrussX` (7.6), over the dance floor, clear of the balcony, the bar and the flown PA

Treat `CLUB_POSITIONS` and `ROOM_BOUNDS` as the source of truth; do not re-derive
coordinates from documentation. The bar and vestibule numbers live in `window.VenueLayout`
(`js/venueDressing.js`); the guest slots, the bartender and the tests read them from there.

### Entrance, bar and lounge (`js/venueDressing.js`, `js/barProps.js`)
`VenueDressing` is a mixin like `LEDPatterns`: `createEntranceArea()`, `createBar()` and
`createLoungeCouch()` run at the end of
`_buildVenue()`, after `createLights()`. Rules:
- **One draw per material.** Boxes and cylinders are collected per material by `_dressingBuilder()` and merged.
  Do not add per-bottle or per-prop meshes. The 130+ bottles are ONE vertex-coloured mesh (`barBottles`): glass tint is
  the vertex colour, labels, caps and roughness come from a 512 px atlas painted at runtime (`BarProps.paintAtlas`).
  Bottle shapes are generic and the label words descriptive; do not paint real brand names or logos.
- **Two scoped accent lights** (`entranceLight`, `barLight`) reach only their own meshes (`includedOnlyMeshes`) and take the
  first material slot through `renderPriority = 1` plus `_resyncLightSources()`, exactly like the DJ and PA accents. Anything
  added to the bar later (the bartender, the stools) joins through `_extendAccentLight()`. No light budget changes.
- **Walls**: the front wall is three boxes (`frontWall`, `frontWallRight`, `frontWallLintel`) around the doorway. The vestibule's
  street wall has a doorway too, at street level (solid below it, a pier either side and a lintel; `VenueLayout.vestibule.doorHalfWidth`
  / `doorHeight`). Until the
  street has loaded the door is SHUT: two glass leaves, a mullion, push bars and an invisible `streetDoorBlock`
  (`this._streetDoor`). `CityDistrict._openStreetDoor()` hides the leaves and removes the block; it runs when the street
  arrives, or at the end of `createEntranceArea()` if the street got there first. A unit test with real Babylon proves the shut
  door blocks, the open one lets a person through, and the wall around it is still a wall.
- **The club is a basement; the vestibule is a stair hall.** `VenueLayout.vestibule.stair` (`halfWidth 1.8`, `zBottom 0.85`,
  `zTop 5.0`, 16 risers of 0.175 m, 15 treads of 0.277 m) climbs from a short landing at the club's doorway to a landing at
  the street door, at `streetLevel` (2.8). Either side of the flight is a solid gallery at street level (ticket desk left, coat
  check right), railed along the stairwell and its front edge by steel railings plus invisible `vestibuleGallery*` blocks.
  The steps are SOLID boxes (nothing to walk under) in one mesh, `vestibuleStair` (`this._vestibuleStair`): collidable, so the
  desktop camera slides up its risers, and collision group 2 like the balcony's treads, so the headset follows it instead
  (`xrCamera.collisionMask` excludes 2 whenever either exists). It and `vestibuleFloor` are teleport floors. The red carpet
  runs down every tread and riser, with brass rods and cyan nosings either side of it.
  `VenueLayout.vestibule.walkLevel(x, z)` is the walking surface from the front wall outward (null inside the club):
  0 on the bottom landing, a ramp over the flight, `streetLevel` on the galleries, the top landing and the whole street.
  `Mezzanine._walkSurfaceLevel()` joins it to the balcony's, and both the desktop and the headset follow it. Camera presets
  `arrival` (the top landing, looking down the stair) and `street` carry `level: streetLevel`. The street wall's EXIT sign is on
  the lintel (`createSignage()` reads `streetLevel`). Tests: the stair's geometry, rails and walking surface (unit, real Babylon);
  walking up and down on the desktop under real collisions and with the VR thumbstick (`test/e2e/street.spec.mjs`).
- **Bartender**: the Quaternius female guest in her own container (black outfit), named `bartender` (not `guest*` or
  `dancer*`, so no tier removes her). `AvatarRig` poses both hands for rotating wash, counter-wipe, room-survey and
  bottle-arranging activities, plus measured counter reaches during conversations and service;
  the source file's idle clip is only the fallback when the rig refuses the skeleton. Between services she is alive: she
  breathes and shifts her weight, polishes a glass at chest height (the left hand circling inside it), keeps her head
  down over her work with a glance up every ~11 s, and looks at the regular for as long as the regular is drinking.
  Her body faces her work while the head turns separately (`pose.bodyYaw` vs `pose.headYaw`). **Everything is described in
  HER frame** (`_bartenderGoal`: which way she faces, and each hand's distance ahead, sideways with + to her right, height,
  finger pitch and palm turn), then converted with her smoothed yaw: the old world-space targets put her right hand on her
  left side whenever she turned (survey, wash, wipe), which crossed her arms, and a unit test now fails if her right hand is
  ever left of her left in any job, while talking or while serving. Palms rest flat (thumbs toward her middle) on the counter
  and face each other around the glass; she turns at most 2.4 rad/s and hands settle into each new job over ~0.3 s instead
  of jumping (the pose is smoothed in her frame, not in the world, so hands never cut through her body while she turns). The
  glass is carried by her physical RIGHT hand (`rig.sideL` picks the bone: a mirrored skeleton swaps `hand_l`/`hand_r`), the left
  steadies beside it. Serving still takes over
  the whole body, and the measured hand/counter/glass contacts are unchanged. The guest slots keep out of the
  bar footprint (tested).
- **Stools**: Poly Haven *Metal Stool 03* (`ModelLoader` key `bar_stool`) placed once by the loader and instanced four more
  times by `_furnishBarStools()`; its emissive floor is lowered there because the loader's generic 0.12 reads as pale paint.
  Every empty stool is tagged as a seat; f6's occupied stool is deliberately not.
- **Player seating.** Clicking or ray-selecting tagged furniture calls `sitAtSeat()`. The bar's empty stools, both balcony
  stools and the two standard cushions of the lounge couch are available. Selecting the same seat or moving 0.75 m
  stands up. XR keeps the real tracked eye height; desktop uses a seated camera height. The lounge is a worn two-seat
  sofa against the entrance wall, centred between the doorway and the bar-side wall (`VenueLayout.lounge`, x 7.1,
  z -0.72, facing the DJ): *Old Couch* by Oliver Triplett (CC BY 4.0; `ModelLoader` key `lounge_couch`), optimised by
  `npm run optimize:models` to one mesh, 936 triangles, 512 px WebP maps, 0.5 MB. The model's front is local +z and
  `rotation.y = PI` turns it to face -z; keep `modelConfigs.lounge_couch.placement` and `VenueLayout.lounge` in step.
  Its config uses `disableEmission: true`, which clears both emissive and generic imported-model ambient colour so the
  upholstery is lit only by the room.
  `_furnishLoungeCouch()` tags the two cushions and derives one collider from the placed bounds; the camera stands just
  in front of that collider (as for the stools) so desktop collisions cannot trap a sitter. The linked Meshy model was not
  shipped: its ~454k faces were inappropriate for Quest. The shipped couch forces zero emission/ambient floor,
  `metallicFactor: 0` (its ORM is already near-dielectric) and `disableNormalMap`. The engine runs medium-precision
  shaders (`useHighPrecisionFloats: false`) and this import is scaled 0.0089 and mirrored with mesh tangents, so its
  tangent-space normal map is the one precision-sensitive path in the club; it showed as a white-hot outlined couch on a
  Quest while desktop and the SwiftShader emulator (full precision) render it normally. Do not re-enable the normal map
  without a headset capture. Because it has no emission, it is lit by its own scoped accent, `loungeLight` (first slot, warm,
  above and in front of it, `_furnishLoungeCouch`), a modest `environmentIntensity` and `albedoTint: 2`: the club's grade crushes a dim
  scene, and with a darkened albedo and only the room's lights it measured ~8 of 255 (a dark shape); the first fix (light 22) was too bright at
  ~28. Shipped is the middle: light 12, ~18 with highlights near 77 (`test/e2e/lounge.spec.mjs` measures the couch's pixels and fails outside
  12-23). Do not "fix" a glow by darkening it again.
- `node scripts/build-bar-assets.mjs` regenerates `textures/barWood/` and the stool GLB from Poly Haven.
- Everything is measured on desktop SwiftShader only; the extra triangles (about 48k bottles, 33k stools, 33k bartender) are
  unmeasured on a headset.

### Bass bins under the PA
One Sketchfab *Bass Bin 3* (CC BY 4.0, darksoundlab) hangs under each flown speaker (`bass_bin_left` / `bass_bin_right` in `getModelConfigs()`).
- **Placement is derived, never hand-tuned.** `hangFrom` names the host; `_resolveHangPlacement()` hangs the bin from the host's
  measured `placed.bottomCentre` (`_fitAndPlace` returns it, so it is right for a tilted cabinet), `hangGap` below it, and faces it
  the way the host faces (yaw only: it hangs LEVEL, as a real bin on its own chains does). The bin's mouth is local +z. Bins load after
  the speakers (`loadAllModels`); a missing host throws and the bin is simply not shown.
- **Rigging**: `createBassBinHangingHardware()` draws a master link and two chains to the bin's lifting eyes as one merged mesh.
- **Lighting**: a hung model joins its host's `speakerLight_*` accent (first slot, budget unchanged). `emissiveFloor` and `albedoTint`
  are per-model config options: the generic 0.12 emissive floor turned the black carpet grey.
- **Cost**: the optimiser joins the bin's 12 meshes to 6 (one per material), so 2 bins are 12 draws, ~41k triangles, 1.6 MB shipped.
  Two invisible blocks (`_blockBassBins`) fence them. Headset cost is unmeasured.

### The restroom (`createRestroom()` in `js/venueDressing.js`, `js/restroomArt.js`)
`js/restroomInteractions.js` loads after restroom art and before venue dressing.
It owns the two hinged seats/lids, flush, 12-second taps and tracked-hand rinse
visuals. Tank/tap controls and the moving parts use the existing guarded mouse/XR
pointer path before furniture selection; closed lids/raised seats prevent sitting.
Shared actions are acknowledged through `NetworkClient.sendRestroom` and the
relay's optional `restroomInteractions` capability, never host-only or speculative.
The relay retains room-local state across handover/late joins, rejects occupied
seat/lid changes, limits flushes to one start per 15 seconds and resets an empty
room. Old relays report unsupported controls. Water sound bypasses analysis and
broadcast, follows Ambience, uses AudioUtils positions and scheduled stop deadlines.
Dispose its texture, meshes and audio nodes with the club.
The toilet is three draws (body, authored hinged lid and original seat ring);
rebuild it through `scripts/build-restroom-monitor-assets.mjs`, never merge the
hinges back into static geometry. Doors reuse the bar wood. Four instances of
plaggy's CC0 Door Handle 3 are loaded once through the fingerprinted model cache,
parented to hinges on both door faces, pickable and included in scoped lights and
the mirror. `scripts/build-door-handle.mjs` strips maps and bakes the mounting
origin; its provenance records the exact supplied source hash. Headset comfort,
hand fit and performance are unmeasured.

`VenueLayout.restroom` is the single source of truth for its coordinates: a tiled room off the front-left corner of the hall
(x -12.75..-16.4, z -6.2..-1.2), two stalls along the back wall, two basins and vanity mirrors on the hall wall, entered through a
1.8 m doorway in the left wall. Everything solid is merged per material by `_dressingBuilder()`; the toilets and basins are Quaternius
GLBs instanced once more, and `restroomLight` plus `restroomBackLight` are scoped accents (first slots, no budget change).
- **Stall doors** are two separate hinged leaves (`_createStallDoors`, `this._restroomDoors`). Each is hinged at the end of its cubicle
  opening that is next to a side wall and stands ajar (`doorAjar`) on the hall side, clear of the opening and the basins. A door is
  shut (over `doorSeconds`) while ANY of three things holds, evaluated by `_updateRestroomDoors(dt)` (from `updateRestroomMirror`):
  this guest sits on its toilet (`_activeSeat.id` `toilet-N`); a remote guest is seated within 0.5 m of that toilet
  (`_scanRemoteToilets()` every 0.2 s, from the `seated` state frames guests already send, so no message is needed for that); or it
  was pushed shut by hand (`_doorsByHand`). **By hand**: the leaf, handle and lamp are pickable (`metadata.vrclubDoor`), and
  `_pressStallDoor()` (called from the pointer path before `_pressSeat`) toggles it, or stands up a guest sitting behind it; an
  occupied door does not give and reports that the toilet is occupied; it never requests that a simulated occupant leave. A hand push is **shared room state**: `NetworkClient.sendDoor()` sends
  `{type:'door', door, shut}`; the relay (`worker/src/relay.js`, `MAX_DOORS`) lets any guest set it, relays it block-aware, keeps it
  for late joiners (`welcome.doors`) and clears it when the room empties; the client applies it with `setSharedDoor(s)` and resets
  it on leaving the room. A shut door is solid (`checkCollisions`). Only a player already overlapping it when it finishes closing
  gets clearance until first stepping clear; approaching a closed door never disables it. Collision changes update live XR
  teleport blockers too. An ajar door is never solid. Occupied toilets also reject seat selection, including simulated occupants.
  The lamp on the leaf is the lock: red only while somebody is sitting inside (this guest or a remote one), green otherwise, so a door closed by hand over a vacant toilet is not "locked". **The relay must be deployed for hand pushes to be
  seen by others** (an older relay drops the frame; the seat-driven doors need no relay change). Rule for new work: any visible
  change to the environment must be shared (derived from existing synced state, a relay-held room state like this, or host-owned
  like the lights and music), never local-only.
- **Art** is `js/restroomArt.js`: ONE 2048 x 1024 atlas painted at run time (a flyer, a safety poster, a hygiene sign, die-cut stickers,
  marker tags and a backlit NOCTURNE poster built from `NocturneLogo`), with `PLAN`/`DOORS` placements on named `SURFACES`. It is
  deliberately sparse (a unit test caps `PLAN` at six pieces and a door at one): a fuller treatment read as clutter. Lit quads
  are one alpha-tested mesh (`restroomPosters`), the light box one emissive mesh (`restroomLightbox`), plus one art mesh per door,
  parented to its hinge. `test/unit.test.mjs` checks the cells, that every placement sits on a real surface at the right aspect and
  without overlap, that nothing reads mirrored, and that no brand or artist name appears. Keep the words generic.
- **Props** are three Poly Haven CC0 GLBs built by `scripts/build-restroom-props.mjs` (bin, wet floor sign, plunger; 1 draw each, opaque:
  the loader forces every import opaque, so alpha-masked foliage cannot be used). Their spots are `VenueLayout.restroom.props`, kept in
  step with `modelConfigs` by a unit test.
- **The mirror** is a real planar `MirrorTexture` on the mirror material (plane normal +x). It renders ONLY through that material, once
  per eye and only while the mirror is in view: also listing it in `scene.customRenderTargets` drew it twice a frame, and a headset
  refresh of every other frame showed one eye's reflection to both and lagged the head. Do not reintroduce either. `refreshRate` is 0
  away from the restroom and 1 inside; `_restroomMirrorQuality()` sets size/MSAA per tier (desktop 1024/4 ultra, 1024/2 high, 512/1
  balanced; VR 1024/2, 512/2, 384/1). Ultra VR matches desktop resolution without raising headset MSAA; High and Balanced
  keep their smaller targets. The additional per-eye GPU cost on a physical headset is unmeasured.
  **The reflected body is also the player's own body.** `_mirrorDouble` is the player's
  character (the relay's assignment online, `getLocalCharacter()` offline; none = the mannequin shows in both): it is built
  whenever a character is known and `_syncMirrorDouble()`/`_updateMirrorDouble()` run every frame from `updateRestroomMirror`,
  not only near the restroom. It is drawn in the main view (`isVisible`), and `_updateLocalPlayerBody` hides and idles the
  mannequin (`rig._standsDown`) while it is `shown`, hiding it in the same frame that a newly chosen character appears
  and resuming from where the player stands when it goes. It is sized from its
  EYES: `_characterEyePoint` finds the mean position of the cast's shared eye colour (`#31251c`, top 15% of the mesh; 93.5% of the
  height if none) and the node is scaled so that height equals `_shownBodyEye()` with its feet on the floor, so the camera sits
  in its head (a woman's `f*` body is therefore taller than the 1.68 m others see, because your eyes are at 1.7 m). The eye point
  is also stored in the `Neck` node's frame (`eyeLocal`) and, standing, `_updateMirrorDouble` slides the root every frame so that
  point sits at the camera's x/z (`eyeAligned`): the eyes are forward of the neck, so a root merely under the camera put the
  camera inside the chest and the walk clips' head sway showed the back of the face. Seated, the body stays on the seat. The
  character is ONE mesh, so its head is hidden from your own camera by collapsing the `Head` bone (`_setSelfHead`, scale 0.0001
  plus a skeleton re-prepare) only while the camera is near its eyes (`headWanted`, measured to `eyeNow`: hidden under 22 cm,
  shown beyond 34 cm; a seated camera stands in front of the body, so a seated sitter keeps a head); the mirror's before/after
  render handlers bring it back for the reflection and restore `headWanted` after.
  `_updateMirrorDouble` backs the body off up to 18 cm (4 cm in a headset) as you look steeply down, hiding the open neck, and
  low-passes its position (30 ms) and heading (100 ms) so headset tremor does not buzz, snapping on a teleport or seat change,
  with idle/walk/run/seated chosen with hysteresis; in a headset the controllers move its arms (`createTrackedArms`). Limits:
  a crouching or low-headset player keeps a standing body (no crouch pose; the camera is inside the torso), and the gait is a
  speed-matched clip, not the mannequin's planted-foot IK. The pixels of the mirror itself cannot be checked on the software
  renderer (its reflection renders black there): the render list, the head toggle and the visible body are tested instead
  (`test/e2e/self-body.spec.mjs`). The cost of two mirror passes per frame in a headset, and of the character
  in view all the time, is unmeasured.
- Tests: `test/unit.test.mjs` (doors, double smoothing, art, props), `test/e2e/bar.spec.mjs` (mirror renders once per frame, art,
  doors shut and reopen) and `test/e2e/restroom-vr.spec.mjs` (VR mirror refresh and size).

### Mezzanine (`js/mezzanine.js`)
A steel balcony (deck at y 3.0, x -12.2..-9.5, z -19..-10.4) on the left wall with a 16-step stair climbing along that wall
from z -6.2. It reuses `_dressingBuilder()` and `_createScopedAccent()` from `venueDressing.js`, so it is four merged meshes
(`mezzDeck`, `mezzPanel`, `mezzRails`, `mezzGlowCyan`), one accent light (`balconyLight`, first slot, no budget change) and the
bar's stool GLB instanced twice. Textures are Poly Haven `steelDeck` / `steelPanel` (`textureLoader` configs, CC0).
- Both stools are tagged player seats. Their seat floor is the 3 m deck, so selecting one uses the same explicit seated
  pose as the bar and lounge without confusing physical headset height with avatar stature.
- **Walking**: `Mezzanine._walkSurfaceLevel()` decides the surface a walker stands on: `VenueLayout.vestibule.walkLevel()` from the
  club's front wall outward (the entrance stair and the street), otherwise `MezzanineLayout.walkLevel()`. The collision system carries the desktop
  camera UP the stair (no gravity there), so `_updateWalkSurface()` only records the level on ascent and lowers the eye on
  descent. It never snaps anyone onto the deck from beneath: a candidate surface more than 0.5 m from the current level is
  ignored. `this._walkLevel` feeds the player body's `groundY` and the `balcony` camera preset (`level`). In VR,
  `_updateVRWalkSurface()` owns the headset's height: it finds the surface under the FEET (eye minus `_xrHeadHeight()`) and
  holds the headset on it, so teleports onto the deck or a stair tread stick, smooth walking climbs the stair, and stepping
  off the edge drops to the floor. The deck mesh (`_mezzDeck`, deck plate plus every tread) is a teleport floor via
  `_teleportFloorMeshes()`. Never read `WebXRCamera.realWorldHeight` from a scene observer: it reads the XR frame and throws
  outside the frame callback; `_xrHeadHeight()` samples it inside `onXRFrameObservable`. `test/e2e/mezzanine.spec.mjs`
  teleports onto the deck, back down and onto the stair in the Quest emulator.
- The deck guest is guest slot 3 (`y: 3.0`), so only the ultra and high tiers seat it. Keep floor guests out of the
  footprint (a unit test enforces it).
- `node scripts/build-mezzanine-assets.mjs` regenerates both texture sets.

### The street (`js/cityDistrict.js`)
Out of the vestibule's street door, at the top of the entrance stair, is a night avenue: a four-lane road along x (-48..48, road `z 9.25..21.25`), a 3 m kerb
strip either side, a paved forecourt `z 0.25..6.25` in front of the club, a row of six buildings facing the club across the
road (front plane `z 24.25`) and two buildings either side of the club facing the street (front plane `z 0.25`, from `|x| 13.5`).
It is built from the CC0 Quaternius *Downtown City MegaKit (Standard)*, which is NOT in the repository.
- **One baked GLB.** `js/models/city/downtown.glb` comes from `node scripts/build-city-assets.mjs --kit "<unzipped kit>/Exports/glTF (Godot)"`,
  then `npm run bake:street-props -- --cars "<Car Pack>/OBJ" --house "<Ultimate House Interior Pack>/OBJ"`.
  The idempotent second bake adds three parked cars, two small bins and one entrance plant from those additional CC0
  Quaternius packs. It bakes their flat colours and the cars' tiny palette textures into vertex colour on one shared
  material; every prop remains one named node/one draw so `_createCityColliders()` can give it its measured blocker
  instead of a building's six-metre blocker. The layout, LOD, materials and texture sizes are in those scripts (recipe
  in ASSETS.md). Change the layout there and in
  `CITY_LAYOUT` (`js/cityDistrict.js`) together: a unit test fails if they differ. The script needs `meshoptimizer` (a dev
  dependency used offline only; the runtime still needs no decoder). Kit geometry is right-handed and Babylon's loader mirrors X,
  so the script writes kit x = -club x. Babylon makes one mesh per primitive (`far3_primitive0`), named after the node.
- **Rendering rules.** Everything is opaque (only the road paint is alpha-TESTED, `decals`); every material is held to
  `this.maxLights` and left unfrozen; tints are baked into vertex colour so a building is 4 to 6 draws (brick, trim, metal, windows,
  roof asphalt). The windows are one 1024 px atlas (three room pictures plus a black glass tile) used as an emissive map, and the
  room cards are lifted 16 cm in front of the glass so lit rooms show. Never put the kit's PNGs in the scene (78 MB).
- **Night lighting.** Two lights reach only the city (`cityMoon` directional, `cityFill` hemispheric, `renderPriority = 1`,
  `_extendAccentLight()`), exactly like the DJ and PA accents, so no club material gains a slot. Their intensities (5.5 and 3.8) and
  the windows' `emissiveIntensity` (1.7) were tuned in the real pipeline: the club's grade (ACES, contrast 1.2, vignette)
  crushes a dim scene, and values that look right in a bare Babylon viewer are four times too dark here.
- **It costs nothing indoors.** `updateCityDistrict()` (called from `_beginFrame()`) disables the whole root unless the guest is
  forward of `z -8` (hysteresis: it hides again below `-10`) and a conservative
  horizontal sight line can cross both entrance openings (`CityLayout.canSeeStreet`).
  This hides the street behind the restroom/front walls, not a possibly visible
  doorway at the dance preset. `VenueLayout.vestibule.clubDoorHalfWidth` owns the
  club opening used by both the wall geometry and this test. It stays enabled while `_cityWarm` so `scene.whenReadyAsync()` compiles
  every material before the VR button wakes. The street loads at the END of `modelLoadPromise`, so "Preparing VR..." covers its
  parse stall; a failed load only leaves the street door shut (`createCityDistrict()` never rejects).
- **Outdoors.** `CityLayout.exteriorAmount(x, z)` (0 in the club and vestibule, 1 outside, a smoothstep through the door) is the single
  definition; audio, fog and the visibility manager all use it. `this._exterior` is its eased value; `_tintClubAir()` thins the fog to
  38% and turns it night blue. The sky (`citySky`, an `infiniteDistance` dome inside the camera's 100 m far plane) and the
  skyline (`citySkyline`, 20-odd towers and two end blocks in ONE mesh with a canvas-drawn window grid) are procedural and unlit.
- **Collision and teleport.** One invisible box per building (union of its primitives' bounds) and a fence at each end inside the
  bollards (`fenceX 45.5`) are always enabled; they are far from the club so they cost nothing indoors. The street ground, the
  vestibule floor and stair, the club floor and the deck are the teleport floors (`_teleportFloorMeshes()`). The `street` camera preset
  and the VR menu's STREET button refuse until `_streetDoor.open`.
- **The street door's front: a bouncer and a queue.** `CityDistrict._createStreetDoorDressing()` builds a velvet rope
  line on the pavement (`CityLayout.ropeZ` 7.65, from `ropeFromX` 2.7 to `ropeToX` 9.8, plus a rope across the head of the
  queue back to the facade), a warm lamp bar over the door and `streetDoorLight`, a scoped point light (renderPriority 1)
  that reaches only the rope, the vestibule's facade, the street ground and the people outside. Ropes are parented to the
  district root (hidden with it); two invisible blocks make them solid. `VRClubAudioCrowd._streetSlots()` places the bouncer
  (`club-crowd-bouncer.glb`, black suit, relaxed `Idle_Loop`, 1.96 m, beside the door at x 2.25, clear of its opening) and
  up to eight people queueing behind the rope facing the door (a talking pair at the head, then relaxed `Idle` poses). The
  queue's length is the tier's `queueSize` (8/6/4), and its order keeps a balanced queue free of anyone dancing inside on
  that tier. `_applyStreetPeople()` runs when both the street and the crowd exist (either may finish first), loads the files
  it needs in the background (`_streetTopUp`) and adds everyone to `streetDoorLight` and `cityFill`;
  `_showStreetPeople(visible)` (from `updateCityDistrict()`'s visibility toggle) disables them, their colliders and their
  animation groups whenever the street is hidden. Queue slots carry different slow `ambient` timing so relaxed idles
  glance toward the door or street without moving the talking pair off each other. `_updateBouncer(dt)` slowly scans the
  pavement when alone and turns toward a player within 7 m, at most 1.3 rad off his post. The relay's avatar pool is only
  `f*`/`m*`, so no player is handed the bouncer.
  Headset cost (up to nine extra skeletons near the entrance) is unmeasured.
- **Street level.** The club is a basement: the GLB is baked at y = 0 and the `cityDistrict` root is lifted by `CityLayout.groundY`
  (2.8, equal to `VenueLayout.vestibule.streetLevel`, unit-tested), so colliders and the fence are built from world bounds and the
  skyline is re-frozen after parenting. The forecourt's paving is left out within `forecourtOpening` (3 m) of the centre line, over
  the entrance stair; the stair hall's own floors cover the gap, which is inside the vestibule (tested both ways). A new layout
  must change `CITY` in the bake script and `CITY_LAYOUT` together (a unit test compares them).
- **Unmeasured:** about 154k triangles and 7.2 MB, 66 draws with the whole street in view; no Quest 3S frame time yet. LOD was set by eye
  and by the simplifier's plateau (facades are thousands of separate window-frame islands, so the topological simplifier stops near 50%;
  beyond 22 m the window frames also go through the sloppy one). `test/e2e/street.spec.mjs` walks out under real collisions, checks the
  visibility toggle and measures the spectrum on the street.

## Mesh naming

Procedural meshes are found by name for cleanup, so names are load-bearing:
`leftCDJ`, `rightCDJ`, `mixer`, `sub-7`/`subGrill-7`/`mid-7` (left stack),
`sub7`/`subGrill7`/`mid7` (right stack), `speakerLED-7`, `ledLight-7`.

When a real `.glb` loads, hide the conflicting procedural geometry with `setEnabled(false)`
to avoid z-fighting.

## VR access invitations

`js/paymentGate.js` preflights server access before immersive entry and offers Stripe Checkout,
verified-email recovery, invitations and device management. Asynchronous requests must NEVER
auto-enter XR (user activation): prepare a VR lease first, then enter on the next user click. An app-initiated exit from
XR to Music or Credits calls `VRPayment.holdLeaseForSetup()` first; it renews the existing per-tab lease for at most ten
minutes so Enter VR works directly on return. A normal headset/system-menu exit, pagehide, revocation, expiry or dispose
still releases immediately. Never use the hold for an ordinary XR exit.
`worker/src/payments.js` owns `/payments/redeem` and `/payments/entitlement`, exact-origin credentialed
requests, and the HttpOnly API-host cookie. `worker/migrations/0002_vr_invitations.sql` stores only
domain-separated SHA-256 code hashes, redemption subject/time and optional revocation time.
The single conditional `UPDATE … RETURNING` both consumes the code and grants access atomically; never
replace it with a read-then-write check. Legacy invitations used signed `invite:<UUID>` subjects;
new redemption requires a verified server session and links `vr_invitations.user_id` atomically
with consumption and an audit event. Only a redeemed, unrevoked row grants access.
Owner issuance (`scripts/generate-vr-invitations.mjs`, `npm run vr:codes`) produces eight-digit numeric codes
using shared rejection-sampled Web Crypto randomness (the email verifier uses the same helper)
in a new private directory outside the repository (including symlink checks), never console output,
and a hash-only SQL import. Imports fail on collisions: do not distribute until the import succeeds,
and regenerate a colliding batch. A reimport cannot reset consumed codes. Dashboard issuance retries
existing hashes and within-batch duplicates, then uses an atomic insert/audit transaction.
Old 32-character hexadecimal invitations retain their original normalization and hash.
Numeric redemption uses D1 `access_rate_limits`: 30/IP per 10 minutes, 10/verified account per
10 minutes and 300 globally per hour, before the conditional redemption update. The site-wide
quota is spent LAST, so signed-out or throttled requests cannot lock everyone else out.
`/payments/checkout` (10) and `/claim` (20) are limited per IP per 10 minutes before Stripe is
called, and answer with generic errors (details only in Worker logs).
The gate stages the invitation only in memory, guides code → email → verification, then redeems
and registers this browser if a slot is free. Both eight-digit fields have read-only numeric displays,
physical-key/paste support and a 3×4 on-screen keypad. The UI accepts numeric invitations only;
there is no legacy entry option or explanation comparing new and old formats.
Existing entitlements are restored without consuming a staged invitation. It never auto-enters XR.
`worker/src/invitationAdmin.js` and `invitationDashboard.js` serve the Access-protected dashboard
at `https://api.mitwee.nl/admin/invitations`. Every `/admin` route verifies a signed RS256 Access JWT
with `jose` (root dev dependency bundled into the Worker), configured issuer/audience/expiry and the
`INVITATION_ADMINS` signed-email allow-list; a mere email header is NEVER trusted. `workers.dev` admin
requests are denied. Mutations require same-origin JSON, and all responses are no-store.
Cloudflare Access application `NOCTURNE invitation administration` protects `api.mitwee.nl/admin`
and its subpaths; exact email `garfieldapp@outlook.com`, existing one-time-PIN IdP, six-hour session.
`0003_invitation_admin.sql` adds private labels/actor fields and `invitation_audit`. Issuance
(1–20 codes) and revocation each use D1 batch transactions with their audit event. Codes are
returned once on issuance, never stored or recoverable from the list. Revocation needs confirmation.
Change administrators in BOTH the Access policy and the Worker allow-list. This is an admin
control only: the public client-side VR gate remains bypassable by deliberate frontend modification,
a product risk accepted by the owner. Tests use real signed JWTs, real SQLite, and browser dashboard flows.
No unauthenticated generation endpoint exists. First verified-email redemption wins (codes can be
forwarded BEFORE redemption). Cookies last one year; loss/new device restores the same grant by
email verification, not by reusing an invitation.
`worker/src/accessRecovery.js` owns recovery, named device slots (two per account) and account-wide
VR leases (one active device/tab, 90 s expiry, 20 s renewal in XR or during the bounded setup-panel hold). Migration 0005 adds hashed
server sessions, one-use eight-digit email challenges (10 min, five attempts), persisted request
rate limits, device/session revocation and `access_audit`. `EMAIL` sends transactional codes
through Cloudflare Email Sending from `access@mitwee.nl`; never log codes or full email bodies.
`ACCESS_RECOVERY_ENABLED = "1"` is the staged rollout switch; production must keep it on.
Legacy paid access must verify the receipt email. Legacy anonymous invitation cookies can bind
once to a verified email; old cookies stop granting access afterward. Lost legacy cookies require
independent support identification and the Access dashboard's confirmed `link-legacy` action,
which only transfers an existing unlinked grant to an already email-verified user and audits
the signed admin. Recovery history is available only behind Access. See `docs/QUEST.md`.
Real SQLite migration/redemption/concurrency tests run under Node 24; Node 20 runs the remaining unit tests.

### Quest packaging scripts

The Quest packaging scripts (`scripts/quest-keystore.mjs`, `prepare-quest.mjs`, `quest-build.mjs`, `quest-doctor.mjs`,
`build-store-art.mjs`; runbook in `docs/QUEST.md`) share three facts that are easy to get wrong. The `bubblewrap`
command on a developer machine may be Google's `@bubblewrap/cli`, which ignores `horizonOSAppMode`: builds always run
Meta's `@meta-quest/bubblewrap-cli` through `npx`, pinned. Node 20.12+ cannot start `gradlew.bat` (`spawn EINVAL`), so
the build runs Bubblewrap on Node 20.11.1 through `npx -p`. `update` bumps the version unless given
`--skipVersionUpgrade`. The generated `twa-manifest.json` must set every field the Bubblewrap template prints bare
(`enableNotifications`, `splashScreenFadeOutDuration`), or the Gradle file does not compile; a test pins them.
`quest-build.mjs` fails unless `apksigner` reports the APK's certificate equals the fingerprint in `assetlinks.json`.
Keystores and passwords never enter the repo: passwords travel only in `BUBBLEWRAP_*` environment variables.
The SideQuest build is hosted separately (`nocturne-sidequest` Pages project, `npm run deploy:sidequest`, host
`sidequest-nocturne.mitwee.nl`). The shared Worker serves several app origins: `resolveAppOrigin()` in
`worker/src/payments.js` accepts `APP_ORIGIN` or an exact https entry of `EXTRA_APP_ORIGINS`, and `handlePayments`
rewrites `env.APP_ORIGIN` to it so CORS, Stripe returns and email text follow the caller. A new host must be added to
`EXTRA_APP_ORIGINS` and `ALLOWED_ORIGINS` and the Worker redeployed.

### Headset pairing and immersive launch

A headset has no keyboard, so it is linked to an account from a phone with an OAuth-style device code.
`worker/src/deviceLink.js` (routed from `payments.js`; migration `0007_device_links.sql`, hashes only) serves
`POST /payments/link/start` (headset, anonymous: pairing id, secret, eight-digit code, ten-minute expiry),
`/link/approve` (phone, verified server session: registers the headset as one of the two device slots, or replaces a
chosen one) and `/link/poll` (headset, with its secret: collects its own device session cookie). The phone page is
`link/` (plain unhashed files, copied by `build.mjs`, `no-cache` in `_headers`); it holds the code only in
`sessionStorage` so it survives the Stripe round trip. The client side is `VRPayment.linkStart/linkPoll`,
`autoPrepare` (check access and take the lease in one call), `setPreview` and `upgradeToMember`.

`js/immersiveLaunch.js` (`ImmersiveLaunch`, enabled only by `?immersive=1`; `ui-init.js` clicks ENTER itself, as the
LAST statement of the file because the click handler uses menu state declared above it) runs the splash and Access
dialog inside the headset. It is a small state machine: `booting` → `member` | `preview` → `locked` → `member`, or
`manual` when anything fails (the normal 2D flow takes over; desktop is free, so it never traps a guest). Until a
guest has a saved photosensitivity choice Safe Mode is held with `setPhotosensitiveSafeMode(true, {persist:false})`
and a locked WELCOME menu page asks. A headset without access gets `PREVIEW_MS` (2 min) of the club, then the
**veil**: the XR camera's `layerMask` drops to `VEIL_LAYER_MASK` so only the quick menu (on `MENU_LAYER_MASK`, both
layers) is drawn, the music is muted, and a locked ACCESS page shows the code until the poll is approved and the
session is upgraded. `VRClub` knows it only through `this._immersive` (`needsAccess`, `menuLocked`, `pageText`,
`handleMenuAction`, `dispose`) and `this._vrEntryReady` (a promise: VR can be entered now). Keep the world on the
default layers: anything that sets a camera `layerMask` elsewhere would break the veil. Tests:
`test/immersive-launch.test.mjs` (stubs, including the layer-mask contract), `test/e2e/immersive-launch.spec.mjs`
(Quest emulator: automatic entry, welcome, preview, veil under 40 active meshes, approval, music sync), `test/e2e/link-page.spec.mjs`.
After the welcome or pairing page finishes, the launch puts the quick menu back on HOME (`_closeMenu`): the menu reopens
on whatever page it last showed, so leaving `welcome` selected made Y/B reopen it forever.
**Music has no keyboard in an immersive-only app**, so the list is kept on the account and edited from a phone:
`link/?music=1` (the pairing page's second mode), `worker/src/musicSync.js` (`GET /payments/music`, `POST
/payments/music/save`; one `account_music` row per account, at most eight HTTPS links, its own 8 KB body reader because the
shared one caps at 1 KB), `VRPayment.fetchMusic()` and `MusicLibrary.replaceAll()` (the saved sets become exactly the phone's
list; the cap counts usable links, not raw entries). `ImmersiveLaunch.syncMusic()` runs when VR starts and after linking;
the guest can also load the list from Music → Sources → ADD FROM PHONE → SYNC SAVED MUSIC (`phoneCompanion` page). The older
`musicPhone` page has no menu route. In immersive mode `_openQuestPanel()` shows a message and never exits XR: there
is no 2D page to come back to. Local files and folders are not possible there.
Unproven on a headset: whether Meta's immersive app mode starts a session without a click and whether a controller
press counts as audio user activation (fallbacks: the Enter VR button and the first-press audio retry).

## Audio

`<audio crossOrigin="anonymous">` → `MediaElementSource` → `AnalyserNode(fftSize=256)` →
spatial (`realistic` / `comfortable`) or direct (`stream`) path → `voiceDuckGain` → `audioMasterGain` →
`audioPeakLimiter` (-4 dB, 20:1) → `audioOutputGain` (0.78) → destination.

- **Sound modes and deterministic room acoustics (`js/roomAcoustics.js`, `11-audio.js`).** Personal `vrclub.soundMode`
  (`realistic` default, `comfortable`, `stream`, selectable in Music and VR COMFORT → AUDIO → MUSIC SOUND) switches
  between full room propagation (slew-limited per-stack propagation delays, four HRTF early reflections on High/Ultra,
  deterministic three-band impulse response, beat-locked nearby dancer/walker foley, and crowd bed tracking active
  dancers), comfortable room acoustics (zero stack skew, no early-reflection/echo taps, half reverb), and direct stereo
  stream (bypasses compressor/panners/reverb/occlusion while keeping voice ducking, master level and final peak limiting).
  Remote voices pass through directional speech cones, room occlusion and indoor reverb send (`voiceAcoustics`), behind
  peer mute gains.

- **Web Audio is right-handed, Babylon is left-handed.** Never write a Babylon coordinate to a
  `PannerNode` or the `AudioListener` directly: use `AudioUtils.setPannerPosition()`,
  `setPannerOrientation()` and `AudioUtils.audioX()`, which mirror X. Done raw, the PA is heard
  in the opposite ear to where it appears. `test/e2e/audio-spatial.spec.mjs` plays noise through
  the real graph and fails if a speaker is louder in the wrong ear.
- `getAudioData()` averages the analyser's 128 bins as bass = bins 0–11, mid = 12–63,
  treble = 64–127. At 48 kHz and `fftSize = 256` that is roughly 0–2.2 kHz, 2.2–12 kHz and
  12–24 kHz, so "bass" also carries vocals and snare body. The show's energy uses the bass band
  and treble adds a small LED-wall shimmer. The lasers and mirror ball follow the look and the kick pulse, not the bands.
  Re-banding needs the Show Director's energy thresholds recalibrated (see `BACKLOG.md`).
- **The kick band** is a second tap: `audioSource` → `kickFilter` (low-pass 120 Hz, Q 0.7) → `kickAnalyser`
  (fftSize 8192, ~170 ms, time domain), a dead end that nothing hears. `_readKickBand()` writes `lowRms` (RMS), `low` (RMS against
  a peak with an 8 s half-life) and `energy` (a 0.5 s average against one that slows from 1 s to 20 s after the track
  starts, mapped `(ratio - 0.3) / 1.0` into 0..1; levels start over after 2 s of silence) into `_audioFrameData`.
  `low`/`energy` are `null` when there is no kick analyser. Kick detection uses it (see `js/vjDirector.js`); the main
  analyser and its bands are untouched because the LED patterns and movement thresholds are calibrated on them.
  **The detector runs on the audio clock, not the frame rate.** Each frame `_readKickBand()` reads back over every
  1/60 s of audio played since the last read (`audioContext.currentTime`), one 512-sample RMS window per step, into
  `frame.kickSteps` (preallocated, `KICK_MAX_STEPS` 16). It used to read only the newest window once per frame, and
  the 60 ms rise test then found no earlier sample below ~50 fps: on a real Resident set the beat was present 99% of
  the time at 60 fps, 23% at 30, 1% at 20 and never at 12, so the crowd fell back to its free sway whenever the room
  was heavy to draw. With steps: 99 / 97 / 92 / 100%. At 60 fps it is still one window a frame (the tuning is
  unchanged). `test/unit.test.mjs` drives a continuous waveform through it at 60/30/20/12 fps.
- **The rhythm band** is a third tap, in parallel with the kick band: `audioSource` → `rhythmFilter` (high-pass
  200 Hz) → `rhythmAnalyser` (fftSize 8192, time domain), read by the SAME `_bandStep()` audio-clock windows as the
  kick band (`frame.kickSteps.rhythm` / `.rhythmLevels`), so the two bands are always compared sample-for-sample.
  It exists because a long breakdown can drop the kick entirely while hats, a snare or a synth arpeggio keep a
  danceable pulse going; without it the crowd fell back to its slow free sway the moment the kick did, even though
  the track was still clearly in time. See `js/vjDirector.js` for how the band becomes `rhythmPresent` and
  `js/crowdDance.js` for what the crowd does with it.
- **Occlusion and the street.** `updateSpatialAudioListener()` runs two low-pass stages in series after the PA panners
  (`occlusionFilter`, then `occlusionFilter2`). Indoors only the first works, and it is ONE continuous sweep, not a step
  at the doorway: `VenueLayout.vestibule.enclosure(z)` smoothsteps from 1 at the dance floor's front edge
  (`roomMouthZ`, kept equal to `ROOM_BOUNDS.z.max` by a unit test) to 0 at the top of the entrance stair
  (`stair.zTop`), and the cutoff is interpolated in log-frequency between 520 Hz up there and 20 kHz in the room
  (~2 kHz at the bottom step, ~2.8 kHz in the doorway). Everything the ROOM itself makes follows the same curve — the
  reverb send, the early reflection (`roomDelayGain`) and the crowd bed are all scaled by `enclosure` — so a guest on
  the stair no longer gets the room's full-band tail at its loudest, which was most of why the club used to sound wide
  open from the stairwell. The make-up gain ramps with it too (0.72 at the top of the stair to 1.15 on the floor)
  instead of stepping. The **sub channel is deliberately left alone**: bass through a wall is correct.
  Height is a second acoustic: `MezzanineLayout.paZones()` closes the top end and adds room under the
  deck/stair soffits while keeping the open balcony direct, and `VenueLayout.bar.listenerShelf()` gives
  the bar alcove only a partial warm shelf. These helpers write a shared scratch object and allocate
  nothing per frame. They do not alter the stair sweep or the sub channel.
  Past the street door (`CityLayout.exteriorAmount`) both poles close, interpolated in log-frequency, to a bass-only
  24 dB/oct (90 Hz down the avenue, 180 Hz at the door), the room's reverb send and early reflection and the crowd bed
  fade to zero, the
  sub channel (omni, 100 Hz) stays present and fades with distance from the door, and the master gets make-up gain (1.25 at
  the door) that then falls with distance from it, `1 / (1 + max(0, d - 2) / 6)`: -6 dB 8 m out, -10 dB on the far pavement,
  -18 dB at the end of the block. The analyser
  taps the source BEFORE all of this, so the light show stays full-band outside. `test/e2e/street.spec.mjs` measures the real
  spectrum: more than 90% of the energy below 250 Hz on the street, under 40% in the room. A unit test walks the stair
  in 10 cm steps and fails if the cutoff ever falls back or jumps more than a third of an octave in one step.
  Height is a second term, not a change to that floor formula or the sub channel. `MezzanineLayout.paZones()`
  writes `cover` (1 under the deck or stair soffit, ramped over more than two metres) and `onDeck` (1 on the open
  balcony). Cover pulls the indoor low-pass toward 780 Hz and adds a little reverb; the balcony is drier and
  slightly more present. `VenueLayout.bar.listenerShelf()` is a partial shelf (at most 0.55) toward 2.4 kHz.
  Both are zero when the layout is absent, and the scratch object is reused. The stair walk at x = 0 is unchanged.
  The same already-computed distance/enclosure/exterior model writes `_localPaPresence`
  without allocating. It scales only crowd and DJ reaction energy (including the legacy bass
  animation boost): beat presence, BPM, the analyser and the Show/VJ Directors remain on the
  unattenuated source, so people calm on the stair/street without changing musical detection.
- **Room acoustics (`js/roomAcoustics.js`, `window.RoomAcoustics`).** Pure maths loaded right after `audioUtils.js`; the
  club's audio layer and `AvatarManager` use it only when present, so isolated stubs keep the old graph.
  - *Impulse response.* `_createRoomImpulseResponse()` is deterministic (seeded PRNG, so every session and test hears the
    same room) and per venue: three bands (below 250 Hz, to 2.5 kHz, above) with their own RT60, a pre-delay and smooth
    attack, a faded end and a few stamped early paths. NOCTURNE is 2.2 s (RT60 2.2/1.9/1.2). Gashouder is 3.0 s (3.2/2.8/1.8):
    an estimate for an occupied hall, capped for convolver cost, never measured.
  - *Early reflections.* `_buildRoomAcoustics()` creates one HRTF panner per surface at the PA's mirror image (NOCTURNE:
    both side walls, ceiling, entrance wall; Gashouder: both tangent walls, rear wall and a roof plane, which only
    approximate the round hall). Images are fixed; each reflection's delay is `(|image - ear| - |PA - ear|) / c`, updated per
    frame. They feed from `airAbsorptionFilter` through a 5.5 kHz low-pass, reach the bus through `occlusionFilter`, scale by
    `enclosure * (1 - exterior)`, and are disconnected on the Balanced tier. `roomDelayGain` drops to 0.1 beside them.
  - *Propagation delay.* Each PA stack (two in NOCTURNE, four in Gashouder) sits behind a delay holding its arrival time
    relative to the nearest stack, so the nearest stack is never delayed. `approachDelay` limits changes to 2 % of real
    time (about 35 cents of Doppler), so a sprint or teleport glides; the first update snaps. The rear stacks keep their
    fixed 28 ms alignment delay on top.
  - *Remote voices.* `AvatarManager.attachVoice` builds source -> mute gain -> HRTF panner (speech cone: 90 degree inner,
    0.55 outer gain behind) -> low-pass -> level -> output, with mute gain -> per-peer wet -> `voiceReverbSend` ->
    `roomConvolver`. Muting therefore silences the reverb send too. `getVoiceAcoustics()` (reused result object) combines
    distance air absorption, wall separation from the listener's and talker's `enclosure`, `exterior` and `cover`, and a
    reverb send; every third frame `_updateVoiceAcoustics` writes it and the talker's body yaw as panner orientation.
    Without the room nodes the original chain is kept.
  - *Sound modes* (`vrclub.soundMode`, personal and never host-gated; absent = Realistic). Music sound is Realistic (everything above),
    Comfortable or Audio stream, chosen in the Music panel (`#soundMode`) or VR COMFORT → AUDIO → MUSIC SOUND, and changed through
    `setSoundMode`/`cycleSoundMode`/`onSoundModeChange` only. The music has two parallel feeds after the DJ effects:
    `spatialInput` (the room) and `streamInput` (straight into `voiceDuckGain`, in stereo, skipping panners, reflections, reverb,
    occlusion and the room compressor); exactly one is open, faded over about 40 ms. Comfortable keeps the room feed,
    HRTF direction, distance, air absorption and occlusion but drives every stack delay and the rear 28 ms alignment to 0 (still
    through the 2 %-of-real-time glide), turns the early reflections and the mono echo tap off and halves the reverb send. Audio stream
    holds the master level at a flat 1 whatever the listener's position. The crowd bed, footfalls, voices and DJ effects behave as
    before; the analyser taps stay upstream, so the show is unaffected. All music modes retain a final peak compressor
    after the master gain (-4 dB threshold, hard knee, 20:1, zero attack, 80 ms release, 0.78 output trim to offset automatic
    makeup gain). It catches room/FX/master peaks without affecting analysis or outgoing music. Audio stream still bypasses
    the room, not this final protection; the compressor adds its native short lookahead. This is not a brick-wall or
    hearing-safety guarantee, and cannot repair source distortion or device/network underruns. Real Web Audio rendering
    tests cover hot/transient sources, all modes, both venues, stereo and quiet-signal preservation.
  - *Zones.* Gashouder has a partial `cover` (0.6, eased over 1.5 m) under the 1.8 m stage deck; NOCTURNE's zones are
    unchanged. Gashouder's front distance reference is z -11.85, the real stack position.
  - *Monitors and listener.* The DJ-monitor HRTF panners are disconnected from `paMonoInput` after 1.5 s of silence and
    reconnected as the booth nears. Listener orientation uses a 20 ms time constant (position stays 30 ms).
  - *Crowd sounds.* The crowd bed is a 12 s loop with a crossfaded seam, placed at the centroid of enabled dancers and
    scaled by their count (0.55..1.6, or 0.5 with nobody dancing; refreshed twice a second). `playFoley` (four pooled HRTF
    voices, two short synthesised buffers) plays up to two dancer thumps a beat within 16 m, only while a kick is present,
    and a remote guest's footsteps follow their speed. Both scale with the Ambience level and are culled by occlusion.
  - All of it is unmeasured on a physical headset: reverb length, extra HRTF voices and perceived level are by-construction
    and by-test only. Tests: `test/room-acoustics.test.mjs`.
- URLs are validated by `_isSafeAudioUrl()`: `blob:`/`https:` always allowed; `http:` only
  when the page itself is not HTTPS or the host is loopback; embedded credentials rejected.
- A stream served without `Access-Control-Allow-Origin` can produce an all-zero analyser.
  `getAudioData()` warns only after a sustained, unmuted silent window and phrases it as a
  heuristic ("silent so far; may be a server CORS restriction"), not as proof.
- **Quest music (`js/musicLibrary.js`).** `MusicLibrary` owns at most eight HTTPS audio or SoundCloud page links
  in `vrclub.questMusic`, with optional names and a selected index. Storage failures surface explicitly.
  An unreadable primary record is never replaced by ordinary saves or phone sync. Music and VR Music Sources
  offer retry and a two-press, four-second confirmed reset; unavailable storage permits retry only.
  Reset checks the observed raw value again, retains a playback generation so a stale checkpoint cannot resume
  a later set, and reports write failures. It does not provide an atomic cross-tab compare-and-swap.
  YouTube and Spotify webpage URLs are rejected.
  **Every SoundCloud track URL (kind `soundcloud`) plays as analysed audio, never in SoundCloud's own player by
  default**, so the crowd, DJ and lights react exactly as on `main`. `_resolveSoundCloud()` first tries the
  allow-listed Colourizon feed for `soundcloud.com/missmelera/<track>` (matched by permalink or Colourizon
  number), then asks the relay's `/soundcloud/resolve?url=` (`worker/src/podcast.js`), which takes the track id
  from SoundCloud's public oEmbed and offers a `/soundcloud/stream/<id>-<user>-<slug>.mp3` stream only if
  SoundCloud's podcast-stream endpoint serves that track (it 404s for tracks whose creator has not published
  them to podcast players). The app's Share button copies an `on.soundcloud.com/<id>` link: a browser cannot follow its
  cross-origin redirect, so the relay expands it itself (`parseSoundCloudShortUrl`, one hop with `redirect: 'manual'` from
  that one fixed host, and the Location must be an ordinary `soundcloud.com/<user>/<track>` page) and the client sends the short
  link unchanged. Nothing scrapes or unlocks audio SoundCloud does not give podcast apps: such a
  track fails with a persistent explanation (`error.code` `soundcloud-not-published`, `-not-a-track`,
  `-relay`) and the saved set is kept. The embedded player (lazily loaded Widget API; the exact
  `https://w.soundcloud.com/player/api.js` is the only remote script CSP exception, `frame-src` its player) is
  reached ONLY through the explicit "Open in SoundCloud player" button (`playInSoundCloudPlayer()`,
  `lastMode === 'player'`); then `_unanalysedDanceMusic()` supplies only crowd/DJ choreography on a shared
  120 BPM clock (no analyser samples, kicks or fabricated drops) and the lights run their own tempo clock.
  An unnamed SoundCloud set takes the track's title on first play.
  An RSS feed URL (kind `feed`) is supported ONLY for `podcast.hernancattaneo.com` (any non-audio path, plus the
  `http://` upgrade): the page CSP's `connect-src` lists exactly the hosts the browser may read, and a test ties
  `RESIDENT_FEED` and the relay origin to it (the Quest branch once dropped the Resident host, so Hernan sets
  never loaded). Its episode picker (`listEpisodes()` reads the whole feed, 10 min cache, at most 2000) offers the newest
  episode (default; the Resident feed is read by a 64 KB range first, like `main`), a random one, or any episode;
  `setEpisode()` saves the choice with the set (`item.episode`, kept when the URL is saved again). Only the
  Resident and Podbean hosts accept `http://`, upgraded to HTTPS on save.
  The Music panel's **Paste URL** button reads the clipboard only from its click gesture, fills
  the URL field without auto-playing, and gives press-and-hold paste guidance when clipboard
  access is unavailable or denied (as it may be in a Quest browser).
  The Audio panel, VR menu and VJ desk all call the same library. No built-in stream, feed or queue
  is initialised. Historical `js/podcasts.js` remains source-only. The Worker's podcast endpoints
  are a live dependency of SoundCloud playback: a Worker change is not live until `wrangler deploy`
  is run from `worker/`.
  Direct audio and WebRTC remain on real analysis; silent audio never automatically triggers the fallback.
- **Entry music.** ENTER creates the AudioContext in the user click and resumes an explicitly saved set. With nothing saved
  the club plays the original generated set instead (`MusicLibrary.playDefault()`, `audio/nocturne-house.mp3`;
  see ASSETS.md for provenance): same-origin, so no third-party music request and the
  analyser can read it. It LOOPS (`startAudioStream` without `onDemand`), is never saved to `vrclub.questMusic`, never plays when the
  guest has saved sets, something else is loaded or playing, or the guest is following a host (the host owns the music),
  and a blocked autoplay retries on the next click/key (and, in the immersive app, on the first controller press via
  `ImmersiveLaunch.onFirstGesture`). The analyser reads the real demo audio; keep it under Pages' 25 MiB file limit.
  The generated `audio/nocturne-house.mp3` remains available but is not the default.
  Historical `vrclub.lastStreamUrl` / `vrclub.podcast` are ignored. A guest's own sets use `{ onDemand: true }`
  (no loop or automatic next track). Blocked playback retries on the next click/key.
- **When a stream fails, the club's own set takes over.** `MusicLibrary.play()` (every Play button, the VR menu, the desk and
  entry music) falls through `fallBackToDefault()` when the selected set cannot start, and `_recoverAudioStream()` calls it
  once a dropped stream has used up its reconnects. It plays the same `nocturne-house.mp3` (looping, never saved, saved list
  untouched), tells the guest in a calm toast, and still rejects `play()` so callers report the original error. It never
  runs for an autoplay block (`NotAllowedError`, retried on a gesture), when following a host, when nothing is saved, or when
  the club's set is already playing, and it never throws or recurses (a failing club set only logs). Direct, feed and
  SoundCloud sets all use it; local files and the explicit SoundCloud player do not. A signed Podbean storage link
  (`sNNN.podbean.com/pb/...?pbss=`, which expires within hours and then fails CORS) is first swapped for the Resident feed's
  stable link for the same episode (`_stablePodbeanUrl`).
- **Music transport and local folders.** `getPlaybackInfo()`, `seekAudioTo/Fraction/By()`,
  `setAudioPlayback()` / `toggleAudioPlayback()`, `stopAudioPlayback()` and `stepAudioSource()` in
  `js/club/10-ui.js` are the one API for the Audio panel and VR Music page. Previous/next immediately
  plays the adjacent track in an active local folder, otherwise the adjacent saved URL source. Seeks
  clamp to `duration − 1` (seeking to the very end fires `ended` and advances the queue); live streams
  (infinite duration) are not seekable; only the host publishes the position (`_shareAudioPosition`).
  `startAudioFolder()` accepts the browser folder picker's audio files and plays them continuously in
  natural filename order or a per-session shuffle; File objects and folder permission are deliberately
  not persisted. In VR, ADD URL / FILE / FOLDER exits XR before opening the DOM Music panel because the
  system keyboard and file picker cannot be embedded safely in the immersive WebXR layer.
- A reconnect of a finite-duration source resumes at its position (`_recoverAudioStream()`).
- The Audio menu separates **Music** (the chosen stream/file only) from **Ambience** (the
  generated crowd bed). `setAudioVolume()` writes only the media element; the crowd bed has
  its own persisted `vrclub.crowdAmbience` gain, and the per-frame acoustic ducking never
  overwrites that user setting.

## Persistence

`vrclub.privateRooms` stores up to twelve locally saved private-room bookmarks, scoped to
the relay URL. Private rooms successfully joined on this device are also remembered.

| Store | Key |
|-------|-----|
| IndexedDB `VRClubTextureCache` / `textures` | asset URL |
| IndexedDB `VRClubModelCache` / `models` | asset URL |
| `localStorage` | `vrclub.safeMode`, `vrclub.graphicsTier`, `vrclub.avatarStyle` (`female`/`male`), `vrclub.crowdAmbience`, `vrclub.questMusic` (saved links/names/selection), `vrclub.questMusicPlayback` (selected finite source and last playback position), `vrclub.questDJ` (`male`/`female`), `vrclub.lightHold` (JSON hold policy), `vrclub.networkServerUrl`, `vrclub.networkRoom`, `vrclub.networkName`, `vrclub.networkUid` (secret; never shown), `vrclub.blockedPeers`, `vrclub.personalSpace`, `vrclub.autoNod`, `vrclub.avatarPool`, `vrclub.nameTags` (`'0'` = hidden), `vrclub.duckForVoice` (`'0'` = off), `vrclub.hiddenPeople` (a comma-separated list of the groups sent home: `dancers`, `bystanders`, `dj`), `vrclub.welcomeDismissed` (`'1'` after dismissing the one-time in-club controls hint), `vrclub.seatedMode` (`'1'` = on), `vrclub.playerEyeHeight` (the player's standing eye height in metres), `vrclub.vrRefreshRate` (requested headset refresh rate in Hz; absent = Auto), `vrclub.soundMode` (`comfortable` or `stream`; absent = Realistic) |

VR comfort is persisted separately as `vrclub.vrComfort` (off for new visitors; only stored `1` enables it).
The splash and constructor use `resolveVRComfortMode()` so existing saved choices are preserved.
`setVRComfortMode()` owns locomotion through `_applyXRLocomotionMode()`. Babylon declares
MOVEMENT and TELEPORTATION **mutually exclusive** (enabling one while the other is enabled
throws), so comfort mode *swaps* features: comfort on disables MOVEMENT and (re)enables
teleportation; comfort off, in-session only, disables teleportation and enables MOVEMENT.
Never enable either feature directly, and never put controller button bindings behind the
locomotion call: a thrown `enableFeature()` once silently dropped sprint, jump and the only
Y/B quick-menu binding. Comfort mode suppresses sprint/jump. The XR camera NEVER uses camera
gravity (its collision ellipsoid hangs from the eye, so gravity sank the eye and blocked every stair);
the deck/treads reserve collision-group value `2`, excluded by the XR camera's collision mask.
Desktop collision, teleport picking and jump-ground rays still use the actual tread mesh;
XR horizontal collision still includes the rails, structure, furniture and room walls.
**The XR collider is a torso, not a person.** Babylon hangs a camera ellipsoid from the EYE, so a fixed
0.8 m radius reached the floor only at a head height of exactly 1.6 m; any lower headset (shorter
player, seated, crouched) put it through the floor and the floor mesh blocked every step. The guarded
`_updatePosition` calls `_fitVRCollisionBody()` first: radius 0.25 m, spanning 0.3 m to 1.3 m above the
FEET (never above the eye), re-hung from the sampled head height through `ellipsoidOffset`. Never
set `xrCamera.ellipsoid` to anything that scales with the eye. Likewise a crowd member's occupant
collider is its own mesh, so `_applyCrowdSize()` enables and disables it with the dancer; a leftover
collider is an invisible wall.
Height in the headset belongs to `_updateVRWalkSurface()`, and `_guardVRCameraSteps()` wraps the XR
camera's own `_updatePosition` so a smooth-locomotion step is level, at most 25 cm (frame hitches), and
collisions cannot slide it upward.
Desktop `_guardDesktopCameraSteps()` projects FreeCamera motion onto the floor, preserving
horizontal speed while removing pitch-driven vertical travel. Q/E fly bindings are empty;
the text-field-aware global shortcut maps one E press to `jumpDesktop()` (no repeat).
`_updateWalkSurface()` holds the eye 1.7 m above the authoritative surface, including the
DJ riser, and integrates a 0.45 m jump arc under 9.81 m/s² gravity instead of free flight.
**The DJ stage (a 0.5 m riser, x -3..3, z -20..-16) is stepped onto on foot from any side, desktop and VR**:
`_walkSurfaceLevel()` returns its top for any walker inside the footprint whose feet are below top + 0.35, and
`_easeRiserLevel()` turns the 0.5 m change into a 3 m/s climb or descent (`RISER_STEP_SPEED`) only inside the riser's own band
(stair ramps are continuous and a teleport or preset travel lands at once). Two things used to go wrong: invisible 2 m
`collisionWall` blocks stood either side of the stage (left over from floor-standing speaker stacks; the PA is flown) and forced
guests round it by set routes, and in VR the surface only counted for a walker already within 0.3 m of its top, so a headset
walked straight into the stage at floor level, inside it, until a jump landed on top. Do not put blockers beside the stage, and
do not gate the riser on the walker's height again. `test/e2e/dj-stage.spec.mjs` walks onto it from the front and both flanks and,
in the emulated headset, from the floor.
The desktop collision ellipsoid spans 0.3–1.3 m above the feet (radius y 0.5,
offset y -0.4); foot clearance prevents solid stair risers blocking the surface follower.
Babylon defers XR movement: both the guard and surface follower must also write
`_deferredPositionUpdate.y` when `_deferOnly && _deferredUpdated`, or the next XR frame restores
the collision lift / discards the surface correction.
Jumps and preset travel also synchronize the queued position so walking/turning cannot undo them.
`_xrMovementOptions()` swaps Babylon's default input registrations: the LEFT stick walks along the
headset heading, the RIGHT stick turns smoothly. Head pitch never adds flight.
`_xrHeadHeight()` registers before XR entry and samples the base reference space first on each XR frame;
all finite heights (including zero) are valid. No first pose means no surface correction or preset travel;
a missing pose retains the last valid height, and a new session clears it.
Walking uses the actual collidable shell, not the obsolete interior perimeter band.
Teleport blockers are derived from enabled collidable scene meshes, excluding the floor/deck walk surfaces,
and refreshed on every comfort reapplication. XR entry preserves tracked eye height.
Each VR entry starts on the opposite pavement at `CityLayout.vrEntry` (the midpoint between
`roadTo` and `farFront`), facing the club (-z), with the entrance wordmark and queue in view.
`_setupXRSession()` sets the street floor offset on `onInitialXRPoseSetObservable`, before
Babylon adds the first tracked head height; it clears old seat, jump and queued camera motion.
It never copies the desktop heading. A failed street load gives an explicit notice and starts
inside instead. Desktop initial position and the existing travel presets are unchanged.
`moveCameraToPreset()` routes to the XR camera when active,
preserving head orientation and measured seated height with a booth floor offset.
The guest quick menu offers SHOW (automatic NOCTURNE/AESTHETIC moods, Drop Now, Blackout and travel to the booth),
CROWD, COMFORT and WARDROBE. Detailed fixture editing belongs at the physical VJ desk.
COMFORT includes locomotion, Safe Mode, seated play, measured eye height, quality and conversation audio;
the four rendering experiments live under ADVANCED GRAPHICS. WARDROBE groups body selection and outfit editing.
Club character selection still uses `setLocalCharacter`, the seventeen saved relay IDs and the two-page
women/men grid. Uploaded-body selection and sharing live under the same body chooser.
A page holds at most twelve slots; ACCESS remains available when social actions fill HOME.
The menu retains
five destinations (entrance, dance floor, DJ booth, balcony, street) and a **Music** page: a seek
strip (`vrQuickMenuSeek`, click or drag a ray on it; `_beginVRSeek/_moveVRSeek/_endVRSeek` ride the
scene pointer observables and a drag belongs to the pointer that started it (`_dragPointer`), because both hands have a live pointer (`enablePointerSelectionOnAllControllers`); the seek happens on release), ±1 min, play/pause, saved-set Previous/Next,
Play saved set and ADD FROM PHONE. Local file/folder setup is an explicitly marked LEAVES VR option
in ordinary browsers; immersive-only apps never expose that exit. Credits are paged natively in VR,
including the original attribution text and complete source/license URLs. CROWD → CHOOSE DJ offers male/female.
Its clock redraws from a 500 ms ticker that runs only while that page is open;
Y/B or the runtime menu component opens it, world-locked where the player is looking
(`_placeVRQuickMenu()`); never parent it to the XR camera. **Its backing is a rounded, translucent glass sheet** drawn
into a `DynamicTexture` (`_drawVRQuickMenuBack`, 632 px a metre, alpha from the same texture) only as tall as the page's
last button row, not an opaque slab with dead space; the second line of a button (ON/OFF, the current value) is 40 px
and the page subtitle 36 px, shrinking to fit, because the old 30-32 px text was about one degree tall in a headset.
Local file/folder setup says `LEAVES VR` before it is pressed; phone transfer and credits stay inside XR.
**Controller rays hide while idle.** Each hand's Babylon pointer and cursor appear independently
when aimed at a quick-menu control, VJ desk panel, seat or restroom door, or while its trigger is
pressed. Picking stays active while the visual is hidden; teleportation keeps its own indicator.
`_updateXRPointerVisibility()` changes only mesh visibility after XR input is sampled. The default-shaped
pointer meshes are registered through Babylon's pointer-mesh generators, not private controller state.
`test/e2e/vr-session.spec.mjs` verifies idle, trigger and menu use on the emulated controllers; physical
headset feel is unmeasured.
**Haptics exist only on the VJ desk.** The controllers never vibrate for bass, menus or anything else (`vrclub.bassHaptics` is
gone, and a test fails if a controller is pulsed outside `js/vjDesk.js`); the one exception is a short, light tick on the
controller that holds a desk knob or fader (`VJ_HAPTIC`, through the motion controller's `pulse()`, on by default, no switch):
taking hold (0.15 for 8 ms), reaching an end stop (0.35 / 18 ms), passing the crossfader's centre (0.2 / 10 ms) and a reset
(0.5 / 25 ms). A knob or fader has no resistance of its own, and nothing in between is felt. A mouse or a controller with no
actuator feels nothing. Unmeasured on a headset. These preference and
travel actions must not force VJ manual mode.

**Fast social wheel.** In a room, clicking the right thumbstick opens a world-locked wheel for Chat,
Reactions and Microphone. Tilt to highlight, click to choose, then center before the next choice.
Its paged actions and recipient choices come from the existing network-menu definitions; it never
reimplements a social action. Left-stick click and either grip retain sprint. While open, the wheel
suspends smooth/snap rotation and restores the exact prior flags only after the stick centers, or
immediately on XR exit, right-controller removal, comfort-mode changes or disposal. Its texture and
multiplayer subscription are disposed with the scene.

## UI

### Guest experience

`GuestExperience` owns the static entrance Tonight board and the restroom wardrobe touchpoint.
Neither joins a room or fetches the directory at startup. Mirror wardrobe drafts replace only
the reflected body until an explicit, acknowledged save; cancel restores the existing body.
Draft eye sizing is measured from geometry and the normal body pose is reused.
Custom uploaded bodies retain their supported editor preview.

The personal `vrclub.voiceClarity` preference defaults to `standard`, preserving the existing
strong voice duck, driven by local microphone RMS when available and remote speakers.
Optional `nearby` uses a gentler distance-weighted dip for visible,
unmuted real guests between 1.1 and 1.8 metres. It does not change remote voice gain,
musical analysis, shared playback or room ambience, and respects the existing duck switch.

ONLINE → SAFETY offers a two-press confirmed room-invitation clipboard action while connected.

The phone companion reuses eight-digit verified pairing, bounded cancellable polling and
explicit music sync. Lighting transfers stage and validate all twelve slots before a
second confirmed replacement; corruption and concurrent changes are reported, not overwritten.
Phone editing includes preset names and complete backup upload/download.
Account lighting storage requires migration `0010_account_lighting_presets.sql`.
QuestDev deliberately has no verified-account service: it advertises phone transfer as
unavailable and never borrows production sessions or changes its free VR entry.

`SessionExperience` owns self-service water and the booth's factual real-guest/reaction
readout. Water is session-only: four authoritative room slots, retained for late joins,
plus one local cup offline. Entering a room replaces offline state; unsupported relays
never get a local sharing fallback. Cups attach to actual palms and clinks are bounded,
spatial sound only, never controller haptics. There is no bartender handoff, authored
finger grasp or sip animation. Headset fit and cost remain unmeasured.

The host may delegate only lighting to one visible real guest. `canControlLights()` and
`followingLights` separate fixture authority/following from host-owned music, FX, room
character style, DJ presence and moderation. The relay owns grants, cleanup and accepted
lighting publication; an old relay reports unsupported delegation. See `docs/SCALING.md`.

The DOM panel (`js/ui-init.js`), the VR quick menu (`js/club/10-ui.js`) and the VJ desk at the DJ table
(`js/vjDesk.js`) are three surfaces over ONE control set. All state mutation lives on `VRClub` —
`toggleLightControl(control)` (the shared allow-list `VRClubUI.LIGHT_TOGGLES`, the Safe Mode strobe rule,
`applyFixtureExclusivity()`, and `takeLightControl()`), `resumeAutoShow()`, `setLightSpeed()`, `cycleSpotColor()`,
`cycleMirrorBallColor()`, `resetVJControls()` — and the handlers only call those and render feedback. They previously
reimplemented the same actions and had silently diverged; tests enforce the delegation. The display names for spot
modes and aims are `VRClubUI.SPOT_MODE_NAMES` / `SPOT_PATTERN_NAMES` on every surface. `cyclePattern` selects the
moving heads' **SPOT AIM PATH**. The optional **MULTI-BEAM** filter (`spotPrismActive`) overlays
13 narrow crossed-ribbon shafts in one mesh per head on the normal cone at 25% visibility. Each shaft also has broader,
vertex-alpha-feathered crossed ribbons in that same mesh so their halos overlap and soften the gaps.
Its separate additive material shares the cone's opacity texture,
colour, dimmer and surface clip, without the cone's edge-on Fresnel term. It creates no lights or projected shapes.
The ordinary soft surface pool remains. The desk's LIGHTS page calls the switch **SPOT BEAM FILTER**;
ASCENT's `rowBuild` cue enables it for 16 bars. Its headset appearance and cost are unmeasured.

**The VJ desk** (`js/vjDesk.js`, mixed into `VRClub.prototype`; `createVJDesk()` is called from `createDJBooth()`).
It replaced eleven unlabelled coloured boxes, a speed slider and an audio box that opened a DOM dialog (useless in a
headset) along the table's front lip. Now there are SHOW and LIGHTS touch panels either side of the DJ controller,
tilted 30° and turned toward the operator, plus a shallower SET PLAYER panel centred immediately in front of the mixer.
Spot rig selection is personal navigation: the desktop dropdown, desk picker and two VR picker pages select
from `VRClubUI.SPOT_GROUPS` through `selectSpotRigGroup`, without taking light control or being host-gated.
Entrance/DJ describe the ends of the room; left/right are viewed facing the DJ. On/off, colour and aim
edit the selected spots, while the musical light order affects all six; moving orders use the main spot colour,
and individual colours return in All together. The desk's eagerly constructed picker labels must match the shared
group names (unit-tested). Actual edits remain host-gated.
The side panels use 1536x720 canvas textures and the compact player uses 1024x300. The side housings merge into one mesh;
the independently hidden player housing is another, so the desk is five meshes. Panels are redrawn only when what they
show changes (a signature checked every 0.2 s); signature checks are suspended while all panels are outside the active
camera frustum, and the desk is marked dirty when it returns to view. A press is
mapped from the pick point into the panel's own plane to a button rect, like the VR seek bar. A mouse click and a
controller ray therefore use the same path (`pressVJDesk` / `dragVJDesk` / `releaseVJDesk`, from
`setupVJControlInteraction`).
- **SHOW** (left): only AUTO SHOW on/off, SEND DJ HOME / BRING DJ BACK and twelve lighting preset slots.
  No stage buttons, macros, look hold, faders or Safe Mode on this panel. Auto off keeps the current moving look;
  Auto on enables and recomposes the current cue immediately. Both manual changes and preset recall retain the
  existing return/keep/shuffle policy and booth hold. The DJ toggle remains personal for guests and shared for the host;
  it explicitly says when the host has sent the room DJ home.
  `LightingPresets` owns `vrclub.lightingPresets` (version 1, twelve nullable named slots), lazily constructed by
  `_lightingPresetStore()` and disposed with the club. Save is local and never takes control; recall is host-gated.
  Capture/application reuse `ClubMultiplayer._captureFixtures/_applyFixtures`, including exact spot/mirror RGB,
  independent heads, wall level/multicolour, sheet origin/motion, strobe sync, fog and kick depth. Automatic brightness
  is captured from the current show level. Do not store beat phases, music/audio effects, DJ presence, people,
  safety, room state or credentials. Recall respects personal Safe Mode and the room flash governor.
  Selection alone does not recall. Overwrite/delete require a second matching press within four seconds.
  NAME / TRANSFER opens `#lightingPresetDialog` for desktop rename/export/import and the phone companion
  inside VR, without exiting XR. Imports validate the complete bounded schema
  and current colour/pattern availability, then explicitly replace all twelve slots; writes are atomic with
  respect to in-memory state, and storage/corruption errors surface without overwriting unreadable data.
- **LIGHTS** (right): every fixture on/off, plus steppers for spot colour (with a swatch), movement mode, spot aim
  path, multi-beam filter, wall picture (n of 20) and mirror colour, STROBE PATTERN, LASER COLOUR (lasers and sheet)
  and MATCH ALL COLOURS. SPOT RIG opens the head/row/column editor; SETTINGS opens BRIGHTNESS, MOVEMENT SPEED,
  SAFE MODE, RESET LIGHTS, AFTER MY CHANGE (keep / return to auto / shuffle), TIMING and smoke amount/output. Each subpage has
  BACK TO ALL LIGHTS. MIRROR BEAMS independently removes the outgoing rays while leaving the reflected surface spots. The two
  hold buttons are personal (never
  host-gated); TIMING is grey while the mode is keep. Every button's second line is its live value; unavailable ones are grey and say
  why (HOST ONLY, SAFE MODE, EMPTY SLOT). Disabled desk presses report that reason without running the action.
  Buttons under 90 px tall use smaller type.
- **SET PLAYER** (centre): shown only while the resident DJ is sent home. One corner button switches the same compact
  surface between PLAYER and FX pages. PLAYER has previous, combined play/pause, stop and next symbols above a full-width
  position slider. Previous/next enable only when an active local folder or the saved-set library has more than one source and
  delegate to `stepAudioSource`; the other buttons delegate to `setAudioPlayback` and `stopAudioPlayback`. Dragging the slider previews the time and calls
  `seekAudioToFraction()` once on release, never repeatedly while the controller moves. Unavailable/live states are
  written on the controls, and room guests see HOST ONLY. Its header shows playing/paused, position and set title. FX is ONE
  page of eight real knobs in a row, each about 4 cm across: low-pass, high-pass, echo, flanger, reverb, phaser, noise sweep
  and gater, with a small XFADE crossfader and a CLEAR FX button under them (an earlier build had a second page with a
  distortion and a bit crusher; both were removed, and the knobs shrunk to fit one page). The phaser, sweep and gater
  (`_createDJExtraEffects`, `_writeDJExtraEffects` in `js/club/11-audio-crowd.js`) are Web Audio only, no AudioWorklet (blob worklets are not allowed by
  the CSP): the GATER is a series gain stage after the filters (a smoothed square LFO swings it between 1 and 1 - depth, one
  cycle per eighth note of `vjBPM`, so a sixteenth on and a sixteenth off); the others are parallel wet sends into the mix, so
  an amount of 0 is silent: PHASER four all-pass stages swept by a 0.35 Hz LFO, NOISE SWEEP looped white noise through a band that rises
  250 Hz to 10 kHz and gets louder (`sweep^2`). The effect state is `VRClubAudioCrowd.DJ_EFFECT_DEFAULTS`; a failure building
  the extra effects leaves the first five working. All of it sits before the output and after the analyser tap, like the rest.
  Phaser and sweep levels are by ear on desktop only, never heard in a headset. A knob
  sweeps 270 degrees (7:30 to 4:30) and is TURNED, not slid, and is relative to where it was grabbed so it never jumps:
  - **From a controller (VR)** the trigger grabs the knob the controller's ray is on (`_vjDeskControllerAt`), and the
    knob then follows the WRIST: every frame `updateVJDesk()` reads the controller pointer's roll about its pointing
    axis (`vjDeskWristTwist`, pure; clockwise seen from behind = up) and turns the dial `VJ_KNOB.wristGain` (1.5)
    degrees per wrist degree, so about a 180 degree twist sweeps the whole dial. Holding the GRIP as well is half-speed
    fine control (`VJ_KNOB.fine`), matching Tribe XR's documented "low sensitivity grab" (trigger and grab together).
    It runs per frame, not on pointer-move events, because a pure wrist roll barely moves the ray.
  - **From a mouse or touch** it follows the pointer circling the dial's centre.
  - Both clamp at the end stops, with a soft detent at zero. There is NO hidden double-tap reset (an unexplained gesture
    was found unclear). A knob's quick default is explicit and shown in the panel header: **A / X with the ray on a knob or
    the crossfader** (`resetVJDeskFromController`, bound in the jump binding of `02-lifecycle.js`: on the desk's FX page it
    resets the control and does NOT jump, anywhere else A / X jumps as before; one press is consumed once) or a **right-click**
    on desktop (`resetVJDeskAt`): a knob goes to off, the crossfader to full, and the real cap swings back over a few frames.
    CLEAR FX remains the reset for everything (every knob off, music unmuted, smoothly through `resetDJEffects()`).
  - **Reaching in is the natural way to use it (VR).** `_updateVJDeskTouch()` (per frame) finds the knob cap or crossfader cap within
    `VJ_TOUCH.reach` (7 cm, from the controller's grip): it lights (a white halo / frame on the panel, `state.hover`) and the controller
    ticks once (`VJ_HAPTIC.hover`). A NEW squeeze there takes hold (`_vjDeskTakeHold`, `drag.direct`; a hand that arrives already
    squeezing, or sweeps across the desk, grabs nothing) and letting go of the squeeze lets go: a trigger release never does, because
    the trigger is the fine control while held (`VJ_KNOB.fine`). On the knob the twist is 1:1 (`VJ_TOUCH.gain`; the ray's
    `VJ_KNOB.wristGain` 1.5 is for a distance). The crossfader cap follows the hand along the slot (`_vjDeskFollowHand`), relative to
    where it was taken, and past the ends lands on the end stops. A / X with a hand on a control resets it. The ray, below, still works for
    anything out of reach and for desktop. Reach, squeeze and twist feel are unmeasured on a headset.
  - **The hand is on the control while you hold it.** While a controller holds a knob or the crossfader (by touch or by ray), `_updateVJDeskHands()`
    eases that hand (`_vjDeskHandHold[side].amount`, 0.07 s on, 0.12 s off) onto the control (`_vjDeskHandSpot`: the top of the knob cap,
    or the crossfader cap where its level puts it), and `_handPose()` draws it there, the palm 7 cm short of the cap with the
    fingers along the controller's own direction so the wrist twist still turns the hand. `_handPose` feeds the first-person body, the mirror
    reflection and the state other guests receive, so all three show the hand on the knob rather than hovering where the ray starts.
    A mouse holds nothing a hand could rest on. The grab itself is unchanged (the ray). Unmeasured on a headset.
  - **The controls are real meshes** (`_createVJDeskControls`, `VJ_KNOB3D`, `VJ_FADER3D`): eight knobs (a fluted metal cap on a
    dark collar, a coloured top and a white pointer, 4.2 cm across) and the crossfader cap stand out of the
    transport panel, children of it,
    shown only on the FX page while the desk player is (`_syncVJDeskControls`, per frame). They are NOT pickable, so a ray
    goes through them to the panel and pressing, twisting and sliding use exactly the canvas hit logic; the canvas still draws
    the scale arc, the label, the value and the slot (and draws a 2D knob/cap itself if the meshes could not be built). A
    knob's sweep is the mixer standard, 7:30 off to 4:30 full (`VJ_KNOB.start` 0.75 pi), measured in the real scene (12 o'clock
    at half); a knob eases toward its value (`VJ_KNOB3D.ease`) unless somebody holds it. 13 draws, merged collars; unmeasured on
    a headset.
  - **A held slider is locked to the controller that grabbed it** (the crossfader, the SHOW faders and the set-position
    strip): `_vjDeskLockSlider` records the controller's ray (`drag.ray`) and `_vjDeskFollowRay()` sets the slider every frame
    from where the ray meets the panel's plane, on or off the glass (`vjDeskPlanePoint`, pure), so a fast slide past the edge
    lands on the end stop. Letting go of the trigger unlocks it; there is deliberately no sticky latch. Knobs were already
    locked (the wrist twist does not depend on where the ray points). A mouse follows pointer moves over the panel as before.
  - XFADE is a short-throw crossfader on the `channel` effect (0 cut .. 1 full, default full), not a mute button: press or drag
    anywhere on it and the cap centre follows the pointer along its ~90 px (about 9 cm) throw (`_vjDeskSetCrossfader`, `VJ_CROSSFADER`),
    the last 8% at each end snapping to cut / full like end stops, so one flick of the wrist goes from cut to full and back. The level goes through an audio taper (`channel^2`, so half-way is
    -12 dB) and the ~25 ms smoothing, so a quick slide is a clean cut or swell. It is slid, so it is host-owned and blocked
    like the knobs (SEND DJ HOME / HOST ONLY / PLAYER AUDIO ONLY). CLEAR FX returns it to full.
  The analyser taps remain before these
  effects, while PA, sub and local-file listener broadcast receive the processed signal. The host's optional
  `show.audioFx` carries all nine controls in automatic and manual lighting modes, bounded and allow-listed
  by the relay and `_applySharedDJEffects()`. URL listeners apply them locally. `_writeDJEffects()` uses neutral
  defaults while `_networkMusic` is present (including a silent noise sweep), since the broadcast is already
  processed; readouts retain the host values. Starting/stopping network music rewrites the graph accordingly.
  Local settings restore on leaving/blocking; promotion keeps the current effects. Returning the DJ as host/offline smoothly opens
  both filters, clears the wet effects, restores full channel gain, returns the page to PLAYER and hides the panel. The
  explicit SoundCloud embedded-player fallback cannot enter Web Audio, so those controls say PLAYER AUDIO ONLY and do
  nothing in that mode.
- **Who has the lights.** Touching any light or fader calls `takeLightControl()`. While the player stands in the booth
  (`VJ_DESK.booth`), `updateVJDesk()` keeps `lastVJInteraction` fresh, so the lights stay theirs. Once they walk away,
  the guest's hold policy (`vrclub.lightHold`; default resume after 60 s, `VJ_TIMEOUT` is the legacy fallback, counted down
  in the header) hands them back; AUTO SHOW does it at once.
- **A pointer can never freeze the headset.** `setupVJControlInteraction()` runs every press, drag and release inside a
  try/catch: an exception escaping a handler inside the XR frame callback stops the frame loop (picture frozen, audio
  playing on). `test/unit.test.mjs` also scans `js/vjDesk.js` for any `this.method(` nothing defines, because the desk
  harness stubs methods by name and once hid a call to a method that did not exist (`seekAudioToFraction`).
- **Tests**: the layout (inside the panel, no overlaps, every control known), the hand-over and hand-back, the booth hold,
  host and Safe Mode gating (`test/unit.test.mjs`, `test/multiplayer.test.mjs`); in the real club a ray at the middle
  of every button lands on that button from the booth viewpoint, and presses redraw the panels
  (`test/e2e/vj-desk.spec.mjs`, which also saves a screenshot of each panel).

`data-control` toggles are dispatched through the `TOGGLE_CONTROLS` allow-list, never by
writing `instance[attributeValue]` directly.

`MATCH ALL COLOURS` also selects the LED wall's handed-colour breathing look (playlist index
5) and holds its private pattern timer while `colorLockActive`; otherwise a rainbow pattern
could synthesize its own hues and visibly break the one-colour rig.

Panel layout (`css/styles.css`): the panels (`.panel`, z-index 102) sit above the corner toggle buttons (101) and the
credits link (100), because on a phone a full-width panel otherwise sat under a corner toggle, which covered its
close button; every panel has its own close. Show & Lights, Music and Online each carry the same in-panel switcher, so
the covered corner controls are never needed to move between panels. Show & Lights has four progressive tabs:
Show, Lights, Effects and Club; DJ choice belongs to Club rather than Music. Each panel has a definite `width`
(Show & Lights 480, Music 340, Online 380 px,
`auto` under 720 px wide), so a long line wraps instead of widening the panel (a room-guest note once stretched the
Online panel across the screen). Multi-line explanations use `.network-help` (and `.vj-help` under a VJ section
title); `.audio-file-name` is single-line with an ellipsis and is only for short status lines.
The Quest Music panel is height-bounded at every viewport width, with a fixed header and a scrollable
`.audio-content`; focusing the URL must never move the close/Enter VR path offscreen. It leads with the link field and
its Paste action, then two side-by-side buttons that follow the link and what is playing (`MusicLibrary.linkAction`):
**Play now** (saves and plays; "Play this set" if already saved, "Playing now" disabled if it is the live source,
"Resume" if paused) and **Save to my sets** (saves only, so another set keeps playing; disabled once saved or at eight),
with a note that spells out the difference while another set plays. Pause and resume belong to Transport: the link
button never turns into Pause (it used to, which made a newly pasted link look like a pause control). The long "what
can I paste" explanation is a `<details class="audio-help">`, so the
controls are never pushed below the fold. Link, File and Folder are exclusive source tabs, and transport stays disabled
until a source is active. **The Show & Lights, Music and Online panels are mutually exclusive:** each
`open*Menu()` calls `closeOtherSidePanels(id)` first (they used to open on top of each other, the wide VJ panel hiding
the Music controls). The Access button (`.payment-toggle`) follows the corner-button pattern (icon over one word).
`[hidden]` must beat any `display:` set on a component (`.audio-source-hint[hidden]`): a hidden hint once still drew its bullet.

**Plain-language UI rule.** Every control must say what it does without a tooltip (touch screens and the headset never
show one): the corner buttons carry a word under the monochrome SVG icon (Show, Music, Online, Go to), every VJ section has a
one-sentence `.vj-help`, and the Online panel is a form read top to bottom. Before joining it shows only *Join a
room* (labelled name and room fields, a primary **Join room**, *Start a private room*, and the relay URL tucked in an
*Advanced* disclosure); in a room it shows *Talk*, *React*, *People*, and *Host tools* only to the host. A control that
cannot do anything is **hidden** when it belongs to a state the user is not in (in-room sections before joining, host
tools for a guest) and **disabled** when it is visible but unavailable (`initRoomGuestLock` really sets `disabled` on a
guest's host-owned buttons and inputs, remembering any that were already disabled for their own reason).

**The social bar** (`#socialBar`, `initSocialBar` in `js/ui-init.js`): Mic / React / Chat at the bottom of the screen,
only while in a room and never in VR. React opens the emoji and gestures; Chat opens the log and a message field; a
message that arrives while it is closed peeks above the bar for 6 s and counts on the button. The live mic is red.
Go to and the social bar share the bottom-anchored `#bottomControls` flex stack:
social controls stay above the actual travel-menu height, including its expanded phone grid.
Keep them in normal flow within that stack, not independently positioned with fixed bottom offsets.
Keyboard: **M** toggles the mic and **T** opens the chat, in a room; they work while a button has focus (only Space and
Enter belong to a focused button) and never while typing in a field.

Global keyboard shortcuts ignore text fields and `defaultPrevented` events, and leave Space and Enter to a focused
button, so Space still activates a focused button instead of being stolen for audio play/pause.

Photosensitive Safe Mode is offered on the splash **before** the scene renders, next to the
photosensitivity warning, and is **off by default** (a product decision: it is never switched on
automatically, not even for `prefers-reduced-motion`). Splash and constructor both call
`VRClubCore.resolvePhotosensitiveSafeMode()`: only a stored `'1'` turns it on. It must never be
reachable only after the strobes have already fired.

**The splash is deliberately sparse.** It carries the NOCTURNE wordmark, the subtitle, the photosensitivity
warning, two press-to-enable toggles (Safe Mode and VR Comfort — never checkboxes, and neither carries an
explanatory paragraph **or a `title` tooltip**: a headset and a touch screen never show one, so a tooltip is
the same extra text hidden from exactly the guests who need it — the button's own label must say what it
does), ENTER, the controls line and the `.splash-credits` line — nothing else. **No emoji and no decorative
symbols**: not on the toggles, not on ENTER, not in the controls line, not even the warning triangle or the
subtitle's diamonds. They render differently on every platform, they are the first thing a headset guest reads
at low angular resolution, and each one sat beside a label that already said the same thing; a unit test fails
on any pictograph, dingbat, arrow or geometric shape between `#splashScreen` and `<main>` (including one
written back at runtime, such as the RETRY label). There is no
music picker: ENTER resumes only a user-saved set. It must not name a podcast, a
stream, a server or the relay host. User links live in Music and the
streaming privacy note lives in `#modelCredits`. Unit
tests fail if a show name, a server host, a picker or any `<input type="checkbox">` reappears between
`#splashScreen` and `<main>`, and if the credits lose the no-music and IP disclosures.

**The wordmark is path geometry, not a typeface.** `js/nocturneLogo.js` (`window.NocturneLogo`) is the ONE
definition of the NOCTURNE logo: tube centrelines on a 100-unit cap height, traced from the club's artwork.
The letterforms are not a font's — the O is a ring cut at nine and three o'clock, the R has no left stem (top
bar into a right-side bowl, back along an inset middle bar, then a diagonal leg), the E is three detached bars
and each N is one mitred run that points at the top left and bottom right. No installed font draws those, and
a headset has no web fonts to fall back on, which is why it is geometry.

Two surfaces consume it: `_drawNocturneNeon()` in `js/club/04-environment.js` strokes
`new Path2D(NocturneLogo.path())` into the signage atlas (halo, tube, core; `lineWidth` follows the canvas
transform, `shadowBlur` does not) for the neon over the dance floor AND the sign over the street entrance, and
the splash inlines the same `d` in a static `<svg class="splash-wordmark">` so the logo is in the very first
paint. A unit test fails if the two drift apart, if the O/R/E/N lose their letterforms, if the canvas falls
back to a font, or if the splash's `stroke-width` stops matching `NocturneLogo.STROKE`. Change the geometry in
`js/nocturneLogo.js` and paste the new `path()` into index.html; there is no image file to update.

## Multiplayer

`moderatorRole` is a separately acknowledged, host-granted room role for one
visible real guest. `canModerate()` gates kick/ban and report review, never host
transfer, room locking, role grants, lights or music. The relay protects the
host and rechecks target visibility. Grants clear on handover, departure,
host/moderator blocking and empty-room reset; no persistent moderator identity.
DOM People and VR person pages delegate through `ClubMultiplayer.setModerator`.

### QuestDev isolated scaling variant

The development deployment uses `worker/wrangler.dev.jsonc` and `src/dev-index.js`,
not the production configuration: separate relay, room database, SFU application
and Pages project. The exact development hosts `nocturnedev.mitwee.nl` and
`nocturne-dev.pages.dev` have free development VR entry and do not install the
payment dialog; the development Worker refuses payments/admin routes. Never
copy production Stripe secrets, entitlements or invitations into this environment.
Ordinary Online rooms need no owner login. Development room `000032` uses
`DEV_OWNER_ACCESS="1"`: `VRPayment.prepareDevRoom()` preflights
`GET https://api.mitwee.nl/dev-owner/check`, then uses `/dev-owner/socket`.
The narrow `api.mitwee.nl/dev-owner/*` and `api.mitwee.nl/admin/dev-owner/*`
routes point to the development Worker. Owner sign-in is `/admin/dev-owner/sign-in`,
protected by the existing Access application: it verifies the signed RS256 assertion,
stores a domain-separated SHA-256 session hash in the isolated `nocturne-dev-rooms`
`dev_owner_sessions` table (`worker/dev-migrations/0001_dev_owner_sessions.sql`), and
sets a one-year (`Max-Age=31536000`) Secure HttpOnly host-only session cookie at
`/dev-owner/` so headset restarts do not clear it while `/admin` retains its six-hour
Access session. Preflight/socket verify that hashed session against expiry, revocation
and the explicit owner allow-list, never production D1 payment/session records. They do
not depend on the Access cookie's path or trust incoming assertion/email headers.
Sign in in the same browser/device, wait for confirmation, return and retry Join room.
Production room authentication
remains its hashed verified-account session. Never accept email/internal-owner headers
as authentication, put tokens in JavaScript/socket URLs or route `/payments` or
production administration endpoints to the development Worker.

### Audio-only live DJ events

`worker/src/liveEvents.js` owns the SQLite-backed `LiveAudioEvent` coordinator
(`LIVE_AUDIO_EVENT`, migration `v2-live-audio-events`). Any admitted room host
may create; creator pid retains rotation/end authority independently of later
host changes. One event-owned SFU music publication goes directly to admitted
members across at most eight rooms (up to 32 each). Overflow admission reserves
authoritative capacity, never directory counts. Existing attendees never move;
rooms retain separate social/voice contexts. This is not a measured 256-person
or physical-headset performance guarantee.

`LiveInput` owns the Music panel's guided mixer setup. Capture is gesture-only and
ephemeral. Tests use the real detector taps without connecting or publishing;
`startNetworkMusic(..., {localInput:true})` adds a muted local monitor AFTER the
detector taps. Monitor/volume changes must never affect the published raw stream.
Go live explicitly creates a private session when needed (never bypassing the
Online safety guide), creates the event and publishes the already tested input.
An event owner using this local input must not also subscribe to their own feed:
`retainsInputFor` gates the normal event-listener path. Room loss returns to local
testing; source changes, input loss, pagehide and disposal stop capture. The
standalone broadcaster reuses the input constraints/error guidance and permits
a private meter check without an invitation. Malformed invitations never authorize
publication. See the live-input unit and live-audio browser tests.

Perform as DJ is a preference until mixer capture starts; in desktop mode the local
DJ avatar is posed at the booth and the booth camera looks out over the floor.
Going live returns to that view without moving a headset. In the host's room a
desktop performer temporarily replaces the resident DJ through the existing
host-owned show presence, without changing personal preferences. During live local
input, `state.performing` opts the admitted event creator into event-wide presence.
The source room forwards only that creator's sanitized pose and acknowledged club
appearance, coalesced at 10 Hz; the event coordinator fans it out on admitted
listener media sockets with two-way creator blocks, bans and a three-second TTL.
Overflow reuses `AvatarManager` without social membership, voice, chat or collision,
and suppresses its resident DJ transiently. Do not duplicate source-room peers or
self; personal DJ hiding still wins. Stop, disconnect, departure, rotation and
event end remove it and restore the room's DJ choice. Poses are not persisted.
Private uploads are not expanded implicitly. **Share my performer avatar with this
event** is separate event/session-only consent, off by default for every event.
The creator uploads a validated GLB/appearance to private R2 via
`/live/<id>/avatar`; admitted listeners authorize with their event token in
Authorization, never a URL or the publisher invitation. Fresh live presence,
source/listener membership, two-way blocks and bans gate downloads. Turning it
off, creator departure and event end/expiry revoke access and retire the object;
in-flight uploads/downloads recheck revocation. Wardrobe updates reuse the GLB.
Root/overflow viewers use the existing uploaded-avatar rig without extra social
membership; cleanup restores any separately shared room model. Recipients can
retain copies. Seven-day R2 lifecycle rules bound orphans after coordinator eviction.
Both shared relay and frontend require deployment. The performer's local body is hidden from all local render
passes while performing, but its network pose remains visible to room guests;
restore the body's original layer masks on exit. The gestures are procedural,
not Tribe controller tracking.
Hidden browser tabs pause the render-driven show and pose publication; keep the
club visible in a separate window or overlay and do not promise background timing.
Invitation links preserve the selected venue. Uploaded GLBs remain private
on the device unless the owner explicitly enables room or event sharing. Their persistence
uses the `VRClubCustomAvatar` IndexedDB store, not the expiring downloaded-model
cache, and a failed save must be reported as session-only. An uploaded humanoid can also
be selected as the resident DJ locally on the desktop or VR DJ selector (`personal`):
the model stays on that device, is never published to the room, and is not an
account-authenticated exclusive character. A restore waits for the local GLB before
reselecting the DJ. Choose another resident DJ before replacing or removing the GLB,
so no live DJ rig retains a disposed source. The personal DJ reuses the loaded source
and custom skeleton aliases in `AvatarRig`; it must never enter the shared cast or bundle.
`vrclub.customAvatarSelected` keeps the uploaded body selected or temporarily set aside
without deleting it; choosing a club character also sets it aside. The desktop button
and VR ME page toggle it. Keep availability (`hasCustomAvatarGlb`) separate from the
body actually selected (`isCustomAvatarSelected`), including mirror selection and
restoring the GLB after reload. `CustomAvatarAppearance` fits opaque casual/smart tops
and trousers to supported single-mesh humanoid uploads, retaining the original face
texture and skin weights, with fitted glasses/headwear. `vrclub.customAvatarAppearance`
stores the complete versioned descriptor; unsupported fits retain the prior look.
The editor routes uploaded bodies separately instead of changing them to club characters.
The same descriptor applies to self, mirror, personal resident DJ and shared remote bodies.
`UploadedAvatarSharing` owns explicit opt-in `vrclub.shareUploadedAvatar` and separate,
nonpersisted event consent. `AVATAR_ASSETS` binds isolated private
`nocturne-dev-avatars` (development) and `nocturne-production-avatars` (shared relay)
buckets. Production bucket/lifecycle provisioning is required before deployment;
never reuse development storage. A per-admission bearer
token stays in HTTP Authorization, never URLs/peer frames. The relay validates embedded
GLB geometry/images (8 MiB maximum), retains metadata in membership, checks two-way
visibility on downloads and removes the object on departure/unshare/replacement.
The bucket's seven-day lifecycle bounds orphan retention after eviction/deletion failure.
Recipients may keep a downloaded copy; this is not an account-exclusive public avatar
service. Old relays explicitly report unsupported sharing. Remote uploads use
`AvatarRig` procedural gait and tracked arms, not the ordinary clip-driven body.
Personal resident-DJ selection remains device-local; sharing publishes the player's
body, not an automatic room-wide resident-DJ replacement. Physical-headset clothing
fit, controller roll and multiplayer model costs remain unmeasured.
For a single-mesh `AvatarRig`, changing head-bone visibility immediately prepares
the instance skeletons so the mirror and first-person passes see the correct head.

`LiveAudioClient` adapts `SFUClient` through a separate media facade, not social
avatars. `/live/<UUID>/media` authenticates in its FIRST WebSocket frame;
capabilities never go in its URL. Only `musicPub`/`musicRx` are allowed. Publisher
tokens persist as hashes, expire at 12 hours, are issued only on create/rotate,
and enter `broadcast/` through a fragment that is removed immediately. Listener
tickets are private to admitted members and revoked on departure/moderation/
applicable blocks. Locks/bans apply across overflow. Provider credentials and
session locators remain private. Creation requires D1-backed issuance limits;
never silently bypass them when a binding or operation fails.

`ClubMultiplayer` owns event actions, invitations and listener lifecycle.
`?event=<UUID>` uses desktop/immersive entry without entry music. Event audio
uses `startNetworkMusic` and the real analyser/kick/rhythm/PA graph, separately
from ordinary host music, surviving host changes. Active events gate ordinary
music/FX controls on DOM, VR and desk, but not personal volume/Safe Mode or room
lighting ownership. Interruptions never start the house set. End/expiry sends
ended status before restoring ordinary music; old invites stay invalid and
overflow stays unlisted.

The lightweight broadcaster requests only audio: stereo/48 kHz preferred, voice
processing off, actual format shown, two meters and clipping warning, no local
speaker monitor/camera. Music-only SFU SDP/sender settings target stereo Opus at
192 kbit/s; voice is unchanged. The builder derives this page's independent
bundle from its own HTML scripts, never loads the 3D club, and emits hashed JS/CSS
plus no-cache/noindex HTML. Stop/input loss/pagehide/revocation/final retry failure
release capture/context/media resources. Updated Worker/frontends and a real
provider/venue/headset rehearsal are required; see `docs/SCALING.md`. No Twitch
extraction, video screen or artist likeness is part of this feature.

### Integrated safety and 32-person rollout

These distribution branches integrate QuestProtect safety (`486d2ae`, `20d8c60`) and QuestDev
scaling (`8de2fd1`), not their development free-access bypass, deployment routing
or unrelated changes. `worker/wrangler.toml` targets `ROOM_CAPACITY=32` and
`MEDIA_TRANSPORT=sfu` for **all** rooms on the shared relay. Unconfigured custom
relays retain eight-person mesh defaults; a capacity above eight requires SFU.
The shared production rollout completed on 19 October 2026: D1 migration 0009,
the dedicated `nocturne-production` SFU app's Worker secrets, the three supported
Pages frontends and the shared Worker are deployed. See `docs/SCALING.md` for
versions, verification and rollback. The initial Pages rollout came directly from
the ADE worktree; Quest and SideQuest now also contain the shared source updates.
Never republish an older non-SFU client against this relay.
For a new environment, migrate D1 with `0009_room_capacity.sql`, configure
`SFU_APP_ID` / `SFU_APP_SECRET` as Worker secrets, update every supported frontend,
then deploy the Worker.
Old non-SFU upgrade requests get HTTP 426 rather than joining a silent room.

`SFUClient` owns at most four audio-only PeerConnections (voice/music publish and
receive); `worker/src/sfu.js` authorizes media through admitted room sockets,
enforces two-way blocks/audiences/host authority and persists cleanup allocations
in existing DO KV storage with alarm retries. Never substitute a 32-person mesh
or expose provider credentials/session locators to clients. SFU ordinary operations
remain bounded and have deadlines; there is no mesh fallback on failure.

`AvatarManager` retains every assigned Quaternius body at every distance and tier,
serializing builds across frames; loading/failure never reveals a blue capsule.
Only clearly unseen poses pause (130-degree hold / 115-degree resume, nearby guests
always animated); an active restroom mirror disables the rearward pose hold.
Street culling and personal space still suppress unseen pose work without
changing shared positions. Changed poses, including hands, batch at up to 20 Hz
at every distance. Stationary sends retain a heartbeat and seat/height changes.
This raises skeleton and bandwidth costs; 32-person headset frame time is unmeasured.
The 17-look pool can repeat after exhaustion in larger rooms. Do not promise
unique appearances for 32 guests or measured 32-person headset frame time.

**Owner DEV room.** Only `private-000032` (normal room code `000032`) enables the
relay's pose-only simulated attendees, gated by `DEV_ROOM_ENABLED="1"` and the
verified-account `DEV_ROOM_OWNERS` allow-list. `worker/src/devRoomAccess.js` checks
the existing hashed API session; `POST /payments/dev-room` preflights it, then
`VRPayment.prepareDevRoom()` routes only this socket to the API host for its
HttpOnly cookie. The public relay checks again before DO lookup, strips external
`X-Nocturne-Dev-Owner`, sets its own internal marker and strips Cookie before
forwarding. Code/email headers/client flags never authorize entry; ordinary VR
access remains unchanged. Authorization is checked on entry/reconnect.
`worker/src/devAttendees.js` chooses individual activities over a measured waypoint
graph: dancing, wall/balcony watching, indoor/outdoor groups, fresh air, four usable
bar stools, both couch cushions, balcony chairs and toilets. Long dwells and at most
three ordinary walkers avoid marching circuits; whole swept paths reserve corridors.
Occupied destinations are skipped; a newly occupied target causes safe backtracking.
Its 31 distinct international first names are fictional, never account identities.
Resting groups of two or three face partners, gesture and exchange short scripted
fictional chat balloons through existing block-aware chat; no voice or AI service.
Indoor groups stand about 0.9 m apart and turn slightly toward one another's ear;
outdoor groups retain their wider spacing.
On alternate host-owned automatic IGNITION/release peak entries, one resting floor
dancer may say "Het lijkt wel gabber!", at most once per minute room-wide and never
repeated through a held peak. Only retained, validated host show state drives it;
ordinary rooms, human chat and media membership are unchanged.
`talking` selects an optional talking clip, only for simulated peers; seated guests
keep their seated pose. Dancers sometimes cheer toward the DJ without a scripted reply.
`dev-seat` is a rate-limited, DEV-only request for a known seat/toilet: the NPC stands,
opens its toilet door before departing, and reserves the seat for the real player.
`sitAtSeat` waits for authoritative and rendered clearance with an owned/cancelled
scene observer; timeout, departure or disposal cancels the wait rather than overlapping.
Real occupied seats are never evicted. Normal rooms and human state sanitization
do not accept simulated-only `seat`, `talking` or `dancing` fields.
Synthetic actors share membership/pose/block routing, but are not WebSockets,
are never SFU members or hosts, and yield capacity to real owners. Their `simulated`
metadata identifies them; only their server-generated poses carry persistent
`dancing`, consumed by `AvatarManager` for late joins and delayed body loading.
Kicked/banned actors stay away. Last real departure clears actors and timers;
DEV humans heartbeat from admission so a vanished owner cannot leave it running.
This is outgoing presence/render load, NOT 32 real sockets or SFU/media load.
Tests cover real SQLite authorization, capacity/cleanup, venue surfaces/clearance,
and the actual relay-to-avatar browser path (`test/e2e/dev-room.spec.mjs`).
See `docs/SCALING.md` for operation and limits; do not put bots in ordinary rooms.

QuestProtect adds the versioned `vrclub.onlineSafety` guide to DOM/VR online
entry, Report & block, host-only session report notifications and reason
allow-lists/rate limits. `ClubMultiplayer.canRestrictAudience()` permits selected
chat/voice recipients only in private rooms; the relay rejects public targeted
chat and public SFU selected-voice controls too. Personal mutes/blocks remain.
These are not event-ticket checks, age verification, persistent reporting or
an independent ADE moderation service. Reports go to the current host.

**Room browser.** `worker/src/roomDirectory.js` exposes opt-in `GET /rooms` (50 public rooms
per page) and `POST /rooms/status` (up to twelve explicitly supplied names), using D1
migration `0006_room_directory.sql`. Every case-insensitive `private-` prefix is unlisted:
private codes and participant identities never enter the public presence table.
`ClubRoom` publishes ordered join/leave/lock updates and refreshes every thirty seconds
through its existing sweeper; rows expire after ninety seconds. Its `/directory-status`
endpoint is internal: the public relay rejects it even with a WebSocket upgrade.
`ClubMultiplayer.refreshRooms`, `directoryRooms`, `joinListedRoom`, `savePrivateRoom` and
`forgetPrivateRoom` own the shared state for the DOM People panel and VR ONLINE → BROWSE
ROOMS. Only saved/previously joined private rooms are queried; no startup room request.
The VR browser uses five rooms per page to keep navigation within its twelve meshes.
Counts are advisory, and existing capacity, lock, kick and ban enforcement remains authoritative.
The final public departure deletes its directory entry; private bookmarks survive locally
until forgotten, but empty rooms of either kind reset live lock/bans/music/show state.
`host-transfer` is a rate-limited, host-only request targeting another connected,
mutually visible guest. It changes only `hostId` and broadcasts the existing `host` frame;
neither socket leaves and cached room state remains. `welcome.hostTransfer` advertises
support so old relays cannot silently ignore the new control. Both DOM Make host and
VR MAKE HOST delegate to `ClubMultiplayer.transferHost` and require a second press within
four seconds. Role/voice/music handling uses the existing host-change path; WebRTC local
music cannot migrate a file and requires the new host's selection and renewed listener consent.

The optional payment API (`worker/src/payments.js`) uses `STRIPE_MODE` (`test` or `live`),
dashboard-managed Checkout payment methods and mode-checked claims/webhooks.
`purchases.livemode` separates test grants from real purchases; migration 0004 marks
the historical rollout as test. Invitation subjects and `SESSION_SECRET` do not change
when switching Stripe modes. Live rollout requires a matching live price, API key and
webhook secret; never treat a test Checkout as a real paid entitlement.

Optional and opt-in: nothing connects until a guest clicks **Connect** in the Multiplayer panel or **ONLINE → NETWORK**
in the VR quick menu. The relay stays the same Cloudflare Worker (`vrclub-network.garfieldapp.workers.dev`); the
protocol only grew, so older clients keep working.

- `worker/src/relay.js` (entry `worker/src/index.js` re-exports only `ClubRoom`, `LiveAudioEvent` and the default handler, because the
  runtime rejects any other export) — Cloudflare Worker + `ClubRoom` Durable Object relay, one object per
  room. It holds sessions, the host id, bans, the lock and the shared music state in memory only. The file
  header documents the JSON protocol. The relay treats every client as hostile. It
  allow-lists browser `Origin`s (`ALLOWED_ORIGINS` in `wrangler.toml`; loopback and
  private-LAN origins always pass). Configured SFU rooms cap at 32; `MAX_ROOM_SIZE=8`
  remains the unconfigured mesh baseline. Ordinary frames cap at 16 KB (SFU control
  frames may reach 64 KB with bounded SDP), and it applies
  per-type token buckets and closes flooders. Close codes: `4003` room full, `4008` flooding, `4010` kicked,
  `4011` banned, `4012` room locked, `4013` no heartbeat (not terminal: the client retries). A client pings every
  10 s (`ClubMultiplayer.PING_MS`, a timer, so it runs in a hidden tab); once a client has pinged, 30 s of silence
  closes it (swept every 10 s), so a host who vanished without closing the socket is replaced in under a minute
  instead of whenever the network gives up. Clients that never ping (older builds) are never swept. Emoji and gestures (`wave`, `nod`, `dance`, `stop`) are allow-listed, typed `chat` is cleaned and capped (see below), and names
  are sanitised. Tests: `test/worker.test.mjs`, `test/multiplayer.test.mjs`.
  `worker/src/podcast.js` serves the allow-listed Colourizon feed and SoundCloud resolver/stream
  routes used by saved SoundCloud links. Successful feed/resolver metadata has a bounded Cache
  API TTL; every upstream has an abortable header/body deadline, while audio bodies remain
  streamed and are never buffered or cached. A bounded per-IP/per-Origin token bucket protects
  these HTTP routes only as a **best-effort per-isolate** limit: isolates neither share nor
  persist it, and no global guarantee is claimed. The direct Hernan feed remains browser-to-origin
  and is therefore outside these Worker routes. Worker changes are not live until deployed.
- **Identity and safety.** The browser keeps a secret `uid` (`vrclub.networkUid`), sent as a query parameter; the relay
  shows everyone else only `pid = SHA-256("vrclub-pid-v1:" + uid)` truncated to 16 hex. Blocks and bans are keyed by
  `pid`, so they survive reconnects (session ids change every time) and copying a `pid` cannot get anyone banned.
  A client without a uid is anonymous per connection. **Block** is two-way invisibility: the relay filters state,
  emoji, gesture, music and rtc-signal both ways and sends join/leave when a block changes; the client also ignores
  blocked pids locally, and sends its saved list as `blocklist` after the welcome. The welcome never lists a guest who
  has blocked the newcomer. The host alone can `kick`, `ban` and `lock` (refuses new guests); handover to the next host
  keeps the lock and the bans. **An empty room starts over** (`_onClose`): lock, bans, music and show are cleared when the
  last guest leaves, because with nobody left to unlock it a locked room refused everyone (its own host included,
  reconnecting after a drop) until the Durable Object happened to be evicted.
- **Avatars.** MY CHARACTER saves an exact ID for offline and online use. `NetworkClient` sends optional `avatar` on
  joining and in the existing `avatar` frame; `welcome.avatarSelection` advertises support. Only allow-listed IDs
  are accepted. Explicit choices may repeat and override the random gender pool; random/default choices clear
  the exact preference and still prefer unused looks. Relay acknowledgements own `selfAvatar`, the local body,
  mirror and remote replacement: never show a local-only chosen body in a room. Old relays, persistence failures,
  malformed choices and rate limits surface errors; `avatar-error` preserves the current appearance. Both client
  and Worker must be deployed. Without an exact choice the relay assigns each guest a random character, unique while the pool has free looks, from `AVATARS` (the 17 Quaternius Modular
  people `f1`–`f8`, `m1`–`m9`; a test ties the list to `AVATAR_SOURCES`) and a guest may reroll. A guest can restrict the draw to women (`f*`) or men (`m*`) (`vrclub.avatarPool`: `any`/`women`/`men`; `?avatars=` on connect, `pool` on a reroll; `AVATAR_POOLS` in the relay). If a pool is exhausted the relay gives any free person; once all 17 are used, looks repeat. Choosing a pool in a room rerolls only a look outside it. Others see you as that
  character. **Your own body is that character too**: whenever a character is known (the relay's assignment in a room, the
  one you chose offline) the same instance that fills the mirror is your first-person body (see "The mirror"), so looking down
  shows the outfit and skin you see in the mirror. With no character the UE-mannequin `AvatarRig` is the body as before.
- `js/networkClient.js` — WebSocket presence plus a WebRTC voice mesh using **perfect
  negotiation** (`negotiationneeded`; the higher id is polite). Either guest may enable the
  mic first. Muting removes tracks but keeps connections, so the guest still hears others.
  A dropped socket reports every peer through `onPeerLeave`, because the relay issues new
  ids per connection. `sendMusic()` refuses non-http(s) URLs, since a host's `blob:` is
  meaningless to guests. Kick, ban and lock close codes are terminal (no reconnect), carry `error.code`
  and release the mic.
  Local files instead use a separate `musicPc` per consenting listener, signaled through the existing
  block-aware `rtc-signal` relay with `channel: 'music'` (`state`, `listen`, SDP and ICE).
  Only the current visible host may send music; no music connection or tracks are accepted before
  Listen along. Voice muting never touches these connections. `ClubMultiplayer.shareLocalMusic()`
  captures the local MediaElementSource into a MediaStreamDestination before PA acoustics/ducking;
  host element volume still affects the broadcast. `startNetworkMusic()` routes a received stream
  through the existing PA, analyser and kick/rhythm taps, with a separate guest volume gain and
  muted audio element to keep Chromium delivering WebRTC samples. No file upload or Worker
  redeployment is needed. Disconnect, blocks, host changes and URL-track switches release the
  connections and audio nodes. STUN-only connectivity, latency and Quest costs remain unmeasured.
- `js/avatarManager.js` — remote guests as people built from `club._loadCrowdSource(index)` (the same containers the
  crowd uses; one draw each). A clip state machine plays Idle/Walk/Run from the interpolated speed, plus Wave, Yes
  (nod) and a Dance_Loop toggle. Every guest retains their assigned body, including
  distant balcony views; no distance/tier appearance or animation-type substitution.
  The capsule is only an invisible collision body, also while an appearance loads.
  `state.y` on the wire is the sender's **eye**
  height and `state.eh` (optional, 1.1-2.1 m, clamped by the relay's `sanitizeState`) their standing eye height; the avatar
  root is placed `eh` below the eye (1.7 for older clients) and the person is scaled by `eh / 1.7`, so the default is exactly
  the old size (`_setEyeHeight` sets the wanted height; `_easeEyeHeight` moves the person there at 0.3 m/s, ignoring changes under 2 cm, so nobody grows in a frame; the relay must be deployed or the field is stripped).
  A standing guest's `floorY` (the walking surface) is relayed too (relay deploy needed, an older relay strips it): `_rootY()` keeps the root ON that
  floor when a crouch or a physically seated headset would sink it below (upright, no crouch pose), but only when the floor is within 0.9 m of the
  estimate, so a stale balcony floor never floats anyone. An intentional seat adds `state.seated: true` and a bounded
  `floorY`; the receiver puts the root on that surface and plays the shared `Seated_Loop` carried by all 17 assignable
  crowd looks (the invisible collision capsule lowers too). Physical seated play sends no flag and therefore remains standing.
  Name tag (a 0.6 x 0.15 m pill sized to the name, mipmapped,
  with a host crown and mute marker; peers joining with tags off don't allocate them.
  Hidden tags skip canvas uploads and refresh when enabled; emoji stay), an
  analyser-driven speaking frame, per-guest mute and mute-all through the gain node, and a **personal-space bubble**
  (a guest hides within 0.7 m and returns beyond 0.95 m). Each remote voice is also attached to
  a muted `<audio>` element, because Chromium delivers no samples from a remote WebRTC
  stream into Web Audio otherwise. The full `AvatarRig` remains the local player's body only when there is no character (see "The mirror").
  `state.seatH` (optional, seat height above `floorY`, 0.1-1.2 m, sent by an intentionally seated guest, needs the relay deployed)
  picks `Seated_Low_Loop` for a couch or toilet and `Seated_Loop` for a stool; without it every seat uses the stool posture.
  **Live VR arms.** `updateNetworkPresence()` sends optional `state.hands.left/right` at up to
  20 Hz in VR (desktop stays 10 Hz): each has position relative to the eye, plus world forward/up
  vectors from the same `_handPose()` used by the local body. Missing tracking is null.
  `sanitizeState()` validates finite numbers, a 1.5 m reach envelope, unit-ish orthogonal orientation,
  strips extra fields and normalises directions; position-only older clients still work.
  `AvatarManager` interpolates hand positions and spherical orientation, times out stale samples after 0.5 s of update time,
  and blends tracked joint rotations with the freshly evaluated clip over 0.12 s on loss or reacquisition,
  and runs the arm-only helper in one `onAfterAnimationsObservable` observer, removed in `dispose()`.
  Never put the arm override before animation evaluation: clips would erase it in `scene.render()`.
  The helper reads the animated torso, overrides only the tracked upper/lower arm and wrist,
  and preserves rigid limb lengths; reachable hands follow the controllers, unreachable ones clamp.
  It measures physical arm sides from shoulder positions in the guest's facing frame at construction.
  Never map `hands.left` straight to `.L`: removing the glTF root conversion mirrors these bone names.
  Rig and browser tests identify physical sides independently, not from the helper's mapping.
  Live hands take priority over canned Wave/Yes/Dance clips; the usual Idle/Walk/Run lower-body
  animation continues. An absent hand retains clip animation. No per-frame vector/matrix allocation,
  no added mesh/light/material. Tests cover protocol/blocks/late join (worker), interpolation/fallback
  (unit), all 17 real GLBs' wrist positions and orientation after render (rig, 2 ms mean IK ceiling)
  and real IWER controller movement through the club's network-state/render path
  (`test/e2e/network-arms.spec.mjs`). Physical-controller roll and Quest 3S frame time are unmeasured.
  Both the relay and frontend must be deployed; an older relay strips the optional hand poses.
  **Labels must not write depth** (`_labelMaterial()`: `disableDepthWrite = true`). A `StandardMaterial` is pre-pass
  capable exactly while it writes depth, and on the desktop tiers with SSR the SSR composition drew pre-pass
  alpha-blended labels as black shapes (mobile and Quest have no SSR, so it only showed on desktop). Any new
  alpha-blended, canvas-textured billboard in the scene needs the same.
- `js/multiplayer.js` (`ClubMultiplayer`, `club.multiplayer`) owns the session: preferences (`vrclub.networkUid`,
  `blockedPeers`, `personalSpace`, `nameTags`, `autoNod` and the existing server/room/name keys), connect/disconnect, mic, emoji,
  gestures (dance ends when the guest walks 0.6 m; a head nod in VR, detected from camera pitch, sends `nod` unless
  turned off), reroll, mute, block list, host-only kick/ban/lock, and shared music. Both the DOM panel (`initNetworkMenu`
  in `js/ui-init.js`) and the VR menu call it and redraw from `onChange`; neither reimplements an action, and
  `test/multiplayer.test.mjs` checks the delegation.
- VR menu (`js/club/10-ui.js`): **in a room, HOME starts with TALK (mic), REACT (the gestures page) and CHAT** (quick
  phrases: one tap sends a ready-made message; there is no keyboard in a headset), so the things people do most are
  one press away; out of a room that row is absent. HOME → **ONLINE** → NETWORK / MIC / **LOOK** (women / men / anyone,
  new look) / **GESTURES** (wave, nod, dance, 7 emoji) /
  **PEOPLE** (9 per page, then a person page: MUTE, BLOCK, KICK, BAN; kick and ban need a second tap within 4 s) /
  **SAFETY** (personal space, lower music, name tags, mute all, lock room, nod to nod, unblock all, leave room) / NEW
  PRIVATE ROOM / JOIN ROOM / PUBLIC LOBBY / LISTEN ALONG. A page's BACK returns to where it was opened from
  (`_vrPageParent`: REACT is reached from HOME and from ONLINE). The menu redraws on a session change while HOME or a
  net page is open. **Unavailable buttons are drawn disabled** (`_isVRButtonDisabled`: flat grey face, grey text, a
  second line saying why: HOST ONLY, JOIN A ROOM FIRST); a press still answers with a message. Every page header has a
  plain one-line description (`about` in `_showVRQuickMenuPage`).
- **Typed chat** (`chat` in the relay, `sanitizeChat`: control/format/separator characters removed, whitespace
  collapsed, at most 200 code points, 0.5/s with a burst of 4, block-aware, sender named by the relay, never stored).
  `ClubMultiplayer.sendChat()` / `chat` (the session's log, last 50, cleared per room) / `chatUnread` /
  `markChatRead()`. A received message shows in a speech bubble over the sender (`AvatarManager.showChat`, one plane per
  guest, `wrapText` to three lines, 5-12 s), which is how a headset user reads it.
- **Outgoing audiences are independent in private rooms.** Public rooms enforce Everyone.
  `ClubMultiplayer.chatAudience` / `voiceAudience` are null (Everyone)
  or explicit session-ID arrays. `setAudience()` / `toggleAudiencePeer()` own both DOM and VR selectors.
  Restricted selections stay restricted when emptied, on departure, reconnect and new private rooms; they are never persisted.
  Joining a public room resets both to Everyone.
  The chat box and People/Talk contain the desktop selectors; VR CHAT/CHAT RECIPIENTS and ONLINE/MIC / WHO HEARS ME
  use the same setters. Quick phrases respect the chat audience. Relay `chat.targets` is validated and routed only
  to the selected visible peers (empty/malformed lists fail closed); `restricted` marks the log and bubble.
  Welcome `targetedChat: true` advertises support; clients refuse restricted chat on old relays so an ignored
  targets field cannot leak a message. `NetworkClient.setVoiceAudience()` stops excluded microphone senders
  with `replaceTrack(null)` and reuses the same senders when re-selected, avoiding renegotiation races. Every
  track-attachment path is gated, including late joins; muting stops capture and also clears sender tracks.
  Incoming voice and `musicPc` are untouched. These are outgoing recipients, not private group membership, and
  recipients can still record or forward what they receive. Deploy the changed relay before using targeted chat.
- **Lowering the music for voice** (`vrclub.duckForVoice`, on by default): while my mic is on or anyone is audibly
  speaking (`AvatarManager.anyoneSpeaking()`), `VRClub.setVoiceDuck(true)` fades a dedicated `voiceDuckGain` (after the
  compressor, before the master gain) to 0.25 in 80 ms, and it comes back over 0.5 s, 1.5 s after the last word
  (`DUCK_HOLD_MS`). It never touches the user's music volume, the master gain (rewritten every frame by the room
  acoustics) or the analyser (upstream, so the light show still hears the whole track). Leaving the room or switching
  it off restores the music at once.
- **The host owns the music and the lights; everyone else follows.** The host is the first socket in the room and
  passes to the next guest when they leave (the relay keeps the lock, bans, music and show across the handover).
  - *Music.* The host's `music` frame carries `url`, `playing`, `position`, `title` and legacy `podcast: null`.
    The relay stamps `updatedAt` with its own clock and the guest reads it through
    `NetworkClient.serverOffset` (measured from the welcome's `serverTime`), never `Date.now()` directly. The host
    re-announces every 3 s and on play, pause and seek (`ClubMultiplayer._watchAudio`, so every control is covered);
    a guest seeks only when it drifts more than 0.75 s and never on a live stream.
    Every source waits for **Listen along**, because it discloses the guest's IP.
    The host's title is followed but never its historical artist/DJ metadata.
  - *Lights.* The host sends a `show` frame at most every 250 ms, on each bar line, on any change and every 2 s
    (a lone host sends nothing; a newcomer triggers one at once; the relay keeps the latest for late joiners). Building a
    frame allocates, so the host looks for a change at most every `SHOW_CHECK_MS` (100 ms), never every render frame.
    A guest *follows* only while the host is visible to them (`ClubMultiplayer.following`: connected, not host, and the
    host is in `client.peers`). Blocking is two-way, so a guest who blocks the host (or whose blocked guest becomes host)
    gets no frames, and is handed back their own music and lights instead of being locked out; `_syncRole()` runs on
    every join, leave and host change.
    While the Show Director drives (`m: 'show'`) it carries `ShowDirector.snapshot()` (movement, cue, bars into the
    cue, set-piece, beat in the bar) plus `VJDirector.colourSnapshot()` (master hue, whether a look pins it, palette,
    LED harmony, mirror-ball colour). Under manual control (`m: 'manual'`, or the legacy cycler `'off'`) it carries
    `fx`, the console's settings. Both modes also carry `dj` (room DJ presence) and `audioFx`
    (the nine 0..1 DJ controls). They participate in the change signature, never force manual lighting and
    use the same host authority, block filtering, retained welcome and publication rate. Guests keep their
    personal DJ hides; a file broadcast is never processed with these effects twice.
    A guest runs `ShowDirector.setFollower(true)` and `VJDirector.remoteDriven`: its grid,
    ramps and kick punch still run on its own audio, but it never picks a movement, advances a cue, starts a
    breakdown, ends a set-piece, rotates the hue, rotates the mirror ball or picks an auto-scene; `applyRemote()` puts
    it on the host's cue (names it does not know are ignored; `_alignBeat()` adopts the host's beat in the bar only
    when two frames in a row disagree, because one beat is network delay). The first frame after joining (or after a
    gap) is applied with `force`, so the look is written even if the cue matches.
  - *What a frame may do.* The relay checks only shape (`sanitizeShow`: known fields, clamped numbers, a flat `fx`
    of at most 96 booleans/numbers/short words); the client's `MANUAL_FIXTURES` allow-list (name, type, range) is
    the authority, so a frame can never write another property. A guest's **Photosensitive Safe Mode wins**: the
    host's strobes are never applied under it. Every frame the guest re-asserts the host's mode, so a stray local
    change cannot pull it off; with no frame for 12 s (`SHOW_STALE_MS`: an old-client or backgrounded host) the guest's
    own show runs until the host speaks again.
  - *Guests cannot change either.* `VRClub.isFollowingHost()` / `guardHostControl('music'|'lights')` gate the VR
    quick menu (buttons read HOST ONLY), the VJ desk at the DJ table (its buttons say HOST ONLY too; RESIDENT DJ stays
    yours), `toggleLightControl`, `seekAudioTo`, `toggleAudioPlayback`, the keyboard
    shortcuts (Space, B, F) and the director's own macros; `initRoomGuestLock()` in `js/ui-init.js` dims and swallows
    every control of the lighting and audio panels with one capture-phase listener per panel (new controls are covered
    automatically) and disables their inputs. The comfort settings stay live. A new control that changes the music
    or the lights must call `guardHostControl`; `test/multiplayer.test.mjs` fails if a listed one stops doing so.
  - *Rooms.* A private room's code is six digits (`private-482913`, typed on the VR keypad; unlisted, not secret:
    the host can lock it and kick or ban). `ClubMultiplayer.roomFromCode()` maps six digits to that name and passes
    any other text through; `?room=` in the URL (`inviteUrl()`) joins a room directly. The desktop splash asks for a
    name; `?immersive=1&room=...` has no splash to type into, so the launch connects with the saved name and the first
    controller press only resumes audio (no entry music: the host's music is followed). `test/e2e/immersive-launch.spec.mjs`
    covers it.
- Unmeasured: eight skinned people plus voice analysers on a Quest 3S. Verified with two desktop browsers against a
  local `wrangler dev` relay (walk/wave/nod/dance clips, voice, mute, reroll, block across a reconnect, kick, ban).

## Debugging

1. Reproduce on desktop first — iteration is far faster than deploying to the headset.
2. Inspect the Quest browser via `chrome://inspect` from a PC.
3. Look for `🥽 VR mode activated` / `🖥️ Desktop mode restored`.
4. `Too many lights` or `GL_INVALID_OPERATION` means a material exceeded `maxLights`.
5. `DEBUG_MODE` / `*_DEBUG` constants must be left `false` on commit — `npm test` enforces it.
6. The diagnostics overlay is `Ctrl+Shift+D`; `getDiagnostics()` returns the circular buffer.
7. **Performance measurement** (`js/frameStats.js`, `window.FrameStats`): the render loop times `updateAnimations()` and
   `scene.render()` and feeds a 720-frame ring buffer. `club.resetFrameStats()` starts a window and
   `club.getPerformanceReport()` reads it: frame-interval mean/p50/p95/p99/max, the share of frames over 1.25x and 2.2x the
   budget (`frameBudgetMs()`: the headset's `session.frameRate`, else 72 Hz in VR and 60 Hz on desktop), mean update and
   submit CPU time, draw calls, active triangles and bones, enabled lights, render targets and (Chromium) the JS heap. The
   `Ctrl+Shift+D` overlay shows p95/p99. **GPU time is not measurable from the page and is deliberately not reported**: a
   GPU-bound frame shows as a long frame interval with short update and submit times. `test/e2e/perf-scenarios.spec.mjs`
   runs four scenarios (empty, lit, crowded, crowded with the show at its peak) on desktop and in the Quest emulator and
   prints `PERF_SCENARIOS_*`; on the CI browser's software GL those frame times are relative regression evidence only (and the
   spec raises the recorder's `stallMs` so slow frames still count). Compare on real hardware with the same report.
8. **Performance work log** (measured, desktop CPU unless stated; the software-GL frame times drift between runs and machines, so only same-session A/Bs and
   geometry counters are trusted):
   - Character GLBs are loaded into containers, and Babylon's glTF loader auto-starts the first clip of each on its source skeleton. `_loadAvatarSource`
     stops every container group (2,654 -> 470 active animatables, `scene.animate()` 11.8 -> 1.4-1.6 ms). **Any new GLB loader must do the same**: check
     `scene._activeAnimatables.length` against the clips you actually play.
   - The crowd's own JavaScript (`_updateCrowdDance` + `updateDancingNPCs`) costs about 0.04 ms a frame; do not optimise it, and do not add distance-based
     animation LOD without a measured need (pausing animatables skews playhead time and the beat lock).
   - Empty club: ~388k active triangles when the monitors were simplified (about +11k now that they are at full detail, 10k each, again). Largest: DJ console 48k, bar bottles 47k, three trusses ~28k each, hoist chains ~13k, side beams 27k. The truss welds and
     chain links are 6-sided; the DJ monitors are NOT simplified (a 4.3k copy looked worse and was undone; the optimizer no longer touches geometry).
   - Repeated moving-head yokes, housings and bezels, and fog-machine bodies/brackets/nozzles share source geometry through instances while keeping their own animated pivots or parent transforms. Strobe emitter/glare planes are disabled outside the actual flash window. Idle pointer movement skips world picking; picking resumes for an active drag and stops on release. Air-particle beam phase reuses one camera-to-particle vector across beams. These preserve scene detail; their physical-headset performance is unmeasured.
   - **Seen-only animation (street people and remote guests).** Only the *pose* is ever held; positions, facing, speed and state keep running on
     their normal clocks (a remote guest's root keeps interpolating toward the last network position, the mingler stays on `MinglerClock`), so
     whoever you turn to is where everyone else sees them. Street characters (`npc.street`) are held only when more than 130 degrees off the gaze
     and farther than 4 m, and resume at 115 degrees (`VRClubAudioCrowd.needsAnimation`), so nobody inside any field of view is ever frozen and
     nobody visibly unfreezes; `test/e2e/street-people.spec.mjs` spins the camera and fails on a frozen character inside the real frustum. A remote
     guest on the street while the street is hidden (`club._cityVisible === false`, `CityLayout.exteriorAmount > 0.5`) is neither drawn nor
     animated on this device (`AvatarManager._updateCulling`) and returns with the right clip the same frame. Do not extend this to anyone whose
     position comes from a shared clock without keeping that clock authoritative. Babylon resumes a paused clip as if it had run through the frame
     in which it was paused: about 14 ms on a headset, up to ~1 s on the software-GL emulator (the e2e allows for it).
   - The raw pack `Idle` clip drives 108 channels (every finger); `_freezeFingerChannels` poses the fingers at frame 0 and drops them (40 left).
   - `AdaptiveQuality` (js/frameStats.js) is opt-in (`vrclub.autoQuality`), steps down only (a tier change recompiles materials), never persists the lower
     tier (`setGraphicsTier(tier, { persist: false })`), and is paused around VR entry/exit and hidden tabs.

## Licensing

The owner approves both CC0 and CC-BY assets for this app, including character,
hair and clothing packs. Do not restrict asset selection to CC0. Verify each
selected asset's exact licence and version, preserve its attribution and source,
and document modifications. This approval does not extend automatically to
CC-BY-SA, CC-BY-NC or other licences.

Source code is MIT (`LICENSE`). Bundled 3D models, textures and animations are third-party
works under their own terms — every one is recorded in `ASSETS.md`, and CC BY attribution
(title, creator, source link, licence link, change notice) must remain in `#modelCredits`, a
collapsed `<details>` disclosure in the club's bottom-left corner, and every CC BY creator must
stay named in the splash's `.splash-credits` line.

## Known technical debt

See `BACKLOG.md` for the review history and resolved acceptance criteria. The repository
now has focused VRClub source layers, a production bundle, contract tests, and runtime
tests; new debt should be recorded there with measurable acceptance criteria.
