'use strict';
// VR Club - HYPERREALISTIC Babylon.js Implementation
// Ultra-realistic club environment for Quest 3S VR

// Debug mode (set to false for production to disable verbose logging)
const DEBUG_MODE = false; // Set to false to disable console.log statements

// Conditional logging helper
const log = {
    info: (...args) => DEBUG_MODE && console.log(...args),
    warn: (...args) => console.warn(...args), // Always show warnings
    error: (...args) => console.error(...args) // Always show errors
};

// Room dimensions and boundaries
const ROOM_BOUNDS = {
    x: { min: -12.5, max: 12.5, width: 25 },
    y: { min: 0, max: 8, height: 8 },
    z: { min: -21, max: -5, depth: 16 }
};
window.ROOM_BOUNDS = ROOM_BOUNDS;

// Interior faces of the visible shell, for optics (mirror-ball rays, laser beams): walls are 0.5 m thick
// boxes centred on x ±12.5 and z 0, the ceiling slab's underside is y 9.85, and the LED wall at z -20
// stands in front of the back wall. ROOM_BOUNDS above is the narrower walkable band, not the shell.
const ROOM_INTERIOR = {
    x: { min: -12.25, max: 12.25 },
    y: { min: 0, max: 9.85 },
    z: { min: -20, max: -0.25 },
    entrance: { halfWidth: 1.86, height: 3.26 },
    // Concrete columns (createIndustrialWallDetails) are 0.6 m square, centred on the side wall planes x ±12.5, so
    // their faces stand 0.05 m proud of the wall: optics that land on the wall plane end up inside the column.
    columns: { z: [-5, -15], halfWidth: 0.3, faceX: 12.2 },
    // The restroom doorway in the left wall; the frame's posts and lintel narrow the opening by `frame`.
    restroomDoor: { z0: -4.1, z1: -2.3, height: 2.8, frame: 0.12 }
};
window.ROOM_INTERIOR = ROOM_INTERIOR;

// Key positions in the club
const CLUB_POSITIONS = {
    // Centre of the DJ deck row; y is the work surface. See the BOOTH LAYOUT
    // ANCHORS block in createDJBooth() for the full z/y breakdown.
    djBooth: { x: 0, y: 1.42, z: -18.5 },
    danceFloor: { x: 0, y: 0, z: -12 },
    entrance: { x: 0, y: 0, z: 0 },
    mirrorBall: { x: 0, y: 6.5, z: -12 },
    paSpeakers: {
        // Flown from the rear lighting truss (z=-16), not floor-stacked.
        // y is the top of the cabinet; see ModelLoader.getModelConfigs().
        left: { x: -6, y: 7.1, z: -16 },
        right: { x: 6, y: 7.1, z: -16 }
    },
    // The lighting rig's two side cross beams, and the moving heads and side lasers hung on them. Pulled in
    // from x ±8 so the heads sit over the dance floor rather than over the balcony (edge x -9.5) and the
    // bar (x 9.7), but kept 0.8 m clear of the flown PA cabinets (x 5.43..6.57) and the fog machines.
    sideTrussX: 7.6
};
window.CLUB_POSITIONS = CLUB_POSITIONS;

class VRClubCore {
    constructor() {
        const params = new URLSearchParams(window.location.search);
        const venueSelect = document.getElementById('venueSelect');
        const requestedVenue = params.get('venue');
        this.gashouderDemo = VRClubCore.isGashouderDemoRequested(window.location.search);
        this.venueId = this.gashouderDemo ? 'gashouder'
            : window.Venues.resolve(venueSelect ? venueSelect.value : requestedVenue);
        this.gashouderPreset = 'techno';
        if (venueSelect) venueSelect.value = this.venueId;
        this.venueConfig = this.venueId === 'gashouder' ? window.GASHOUDER_VENUE : null;
        this.gashouderCrowdOverride = null;
        this.gashouderGPUCrowdEnabled = false;
        this.paradisoCrowdOverride = null;
        this.realisticGuests = 0;
        try {
            const realistic = Number(localStorage.getItem('vrclub.realisticGuests'));
            if (realistic === 3 || realistic === 6) this.realisticGuests = realistic;
            if (this.venueId === 'paradiso') {
                const saved = localStorage.getItem('vrclub.paradisoCrowdCount');
                const count = Number(saved);
                if (saved !== null && Number.isInteger(count) && count >= 0 && count <= window.PARADISO_VENUE.maxDancers) {
                    this.paradisoCrowdOverride = count;
                } else if (saved !== null) {
                    console.warn('Ignoring an invalid saved Paradiso dancer count.');
                }
            }
        } catch (error) {
            console.warn('Could not read the saved crowd choices.', error);
        }
        if (this.venueConfig) {
            try {
                this.gashouderGPUCrowdEnabled = localStorage.getItem('vrclub.gashouderGPUCrowd') === '1';
                const savedCrowdCount = localStorage.getItem('vrclub.gashouderCrowdCount');
                if (savedCrowdCount !== null) {
                    const count = Number(savedCrowdCount);
                    if (Number.isInteger(count) && count >= 0 && count <= this.venueConfig.maxDancers) {
                        this.gashouderCrowdOverride = count;
                    } else {
                        console.warn('Ignoring an invalid saved Gashouder dancer count.');
                    }
                }
            } catch (error) {
                console.warn('Could not read the saved Gashouder dancer count.', error);
            }
            if (this.gashouderDemo) this.gashouderCrowdOverride = this.venueConfig.maxDancers;
        }
        const radius = this.venueConfig?.dimensions.innerRadius;
        this.roomBounds = this.venueConfig
            ? {
                x: { min: -radius, max: radius, width: radius * 2 },
                y: { min: 0, max: this.venueConfig.dimensions.centreHeight, height: this.venueConfig.dimensions.centreHeight },
                z: { min: -radius, max: radius, depth: radius * 2 }
            }
            : ROOM_BOUNDS;
        this.roomInterior = this.venueConfig
            ? {
                x: { min: -radius, max: radius },
                y: { min: 0, max: this.venueConfig.dimensions.centreHeight },
                z: { min: -radius, max: radius },
                entrance: { halfWidth: 1.5, height: 4 },
                columns: { z: [], halfWidth: 0.3, faceX: radius },
                restroomDoor: { z0: Infinity, z1: Infinity, height: 0, frame: 0 }
            }
            : ROOM_INTERIOR;
        if (this.venueId === 'paradiso') {
            const { hall, vault, apse } = window.PARADISO_VENUE;
            const farZ = apse.centreZ - apse.radius;
            this.roomBounds = {
                x: { min: -hall.halfWidth, max: hall.halfWidth, width: hall.halfWidth * 2 },
                y: { min: 0, max: vault.apexY, height: vault.apexY },
                z: { min: farZ, max: hall.rearZ, depth: hall.rearZ - farZ }
            };
            this.roomInterior = {
                x: { min: -hall.halfWidth, max: hall.halfWidth },
                y: { min: 0, max: vault.apexY },
                z: { min: farZ, max: hall.rearZ },
                entrance: { halfWidth: 0, height: 0 },
                columns: { z: [], halfWidth: 0.1, faceX: hall.halfWidth },
                restroomDoor: { z0: Infinity, z1: Infinity, height: 0, frame: 0 }
            };
        }
        this.canvas = document.getElementById('canvas');
        this._renderExperiments = {
            precision: VRClubCore.readRenderExperiment('precision'),
            specular: VRClubCore.readRenderExperiment('specular')
        };
        this.engine = new BABYLON.Engine(this.canvas, true, {
            // Browser/Playwright screenshots use the compositor and no runtime path
            // reads the previous back buffer. Let the mobile tile renderer discard it.
            preserveDrawingBuffer: false,
            stencil: true,
            antialias: true,
            // PERFORMANCE: Additional engine optimizations
            doNotHandleContextLost: true, // Skip context lost handling for performance
            useHighPrecisionFloats: this._renderExperiments.precision
        });
        this._renderExperiments.precision = this._renderExperiments.precision && this.canUseRenderExperiment('precision');
        this._renderExperiments.specular = this._renderExperiments.specular && this.canUseRenderExperiment('specular');
        
        // PERFORMANCE: Enable hardware scaling mode (renders at lower resolution, scales up)
        this.engine.setHardwareScalingLevel(1.0); // 1.0 = native, increase for lower res
        const xrMultiviewSearch = typeof window !== 'undefined' && window.location
            ? window.location.search
            : '';
        this.xrMultiviewProbe = VRClubCore.configureXRMultiviewProbe(this.engine, xrMultiviewSearch);
        if (this.xrMultiviewProbe.requested) {
            if (this.xrMultiviewProbe.enabled) {
                log.warn('Experimental XR multiview probe enabled; normal stereo remains the default.');
            } else {
                log.warn(`XR multiview probe not enabled: ${this.xrMultiviewProbe.reason}`);
            }
        }

        // === GRAPHICS QUALITY TIER ===
        // Hyperrealistic effects (SSR, contact-hardening shadows, supersampling, motion
        // blur) are expensive and scale badly on weak GPUs. Rather than shipping one
        // setting that is either too heavy for laptops or too timid for a desktop GPU,
        // the renderer picks a tier and every heavy effect is gated behind it.
        // A user override persists so the choice survives a reload.
        this.isQuestBrowser = VRClubCore.isQuestBrowser(navigator.userAgent);
        this.graphicsTier = this.detectGraphicsTier();
        log.info(`🎨 Graphics tier: ${this.graphicsTier}`);

        // Per-tier switches. Desktop-only pipelines stay out of XR, while the
        // vr* values let a headset user explicitly trade frame time for fidelity.
        this.qualityTiers = {
            ultra: {
                renderScale: 0.8,          // <1.0 = supersample, then downsample (huge sharpness win)
                pipelineSamples: 4,        // MSAA on the pipeline render target
                bloomKernel: 160,
                vrBloomKernel: 64,
                vrMsaaSamples: 2,
                vrAnisotropy: 12,
                vrHazeEmitRate: 90,
                vrDustEmitRate: 50,
                vrFogOutputScale: 0.85,
                vrLedUpdateHz: 72,
                vrMirrorUpdateHz: 0,
                vrPeakEffectFloor: 0.78,
                hazeCapacity: 1500,
                fogParticleCapacity: 800,
                laserSheetNoiseSize: 256,
                vrLaserUpdateHz: 0,       // full headset refresh rate
                vrFoveation: 0.2,
                ssr: true,
                ssrQuality: 'high',
                motionBlur: true,
                motionBlurSamples: 24,
                contactHardeningShadows: true,
                shadowQuality: 'high',
                anisotropy: 16,
                probeResolution: 512,
                ssaoSamples: 24,
                ssaoExpensiveBlur: true,
                floorShadows: true,
                crowdSize: 14,             // animated skinned dancers on the floor
                guestSize: 8,            // guests off the floor: talking, on a call, watching
                queueSize: 8,            // people queueing outside the street door (drawn only near the entrance)
                mirrorSpots: 280,
                mirrorRays: 64,
                mirrorBeamStride: 1
            },
            high: {
                renderScale: 1.0,
                pipelineSamples: 4,
                bloomKernel: 128,
                vrBloomKernel: 48,
                vrMsaaSamples: 2,
                vrAnisotropy: 8,
                vrHazeEmitRate: 78,
                vrDustEmitRate: 40,
                vrFogOutputScale: 0.70,
                vrLedUpdateHz: 60,
                vrMirrorUpdateHz: 0,
                vrPeakEffectFloor: 0.68,
                hazeCapacity: 1100,
                fogParticleCapacity: 600,
                laserSheetNoiseSize: 128,
                vrLaserUpdateHz: 60,
                vrFoveation: 0.3,
                ssr: true,
                ssrQuality: 'balanced',
                motionBlur: false,
                motionBlurSamples: 16,
                contactHardeningShadows: true,
                shadowQuality: 'medium',
                anisotropy: 8,
                probeResolution: 256,
                ssaoSamples: 16,
                ssaoExpensiveBlur: true,
                floorShadows: false,
                crowdSize: 10,
                guestSize: 4,
                queueSize: 6,
                mirrorSpots: 180,
                mirrorRays: 52,
                mirrorBeamStride: 2
            },
            balanced: {
                renderScale: 1.0,
                pipelineSamples: 1,
                bloomKernel: 96,
                vrBloomKernel: 32,
                vrMsaaSamples: 1,
                vrAnisotropy: 4,
                vrHazeEmitRate: 65,
                vrDustEmitRate: 30,
                vrFogOutputScale: 0.55,
                vrLedUpdateHz: 45,
                vrMirrorUpdateHz: 0,
                vrPeakEffectFloor: 0.58,
                hazeCapacity: 800,
                fogParticleCapacity: 400,
                laserSheetNoiseSize: 64,
                vrLaserUpdateHz: 45,
                vrFoveation: 0.4,
                ssr: false,
                ssrQuality: 'balanced',
                motionBlur: false,
                motionBlurSamples: 8,
                contactHardeningShadows: false,
                shadowQuality: 'low',
                anisotropy: 4,
                probeResolution: 128,
                ssaoSamples: 8,
                ssaoExpensiveBlur: false,
                floorShadows: false,
                // Skinned characters are the most expensive per-object thing in the
                // scene (one skeleton + one animation group evaluation each), so the
                // Headcount is the first thing to give on weak GPUs. Quest 3S and
                // legacy Quest defaults use this count; Quest 3 retains Ultra by default.
                crowdSize: 6,
                guestSize: 2,                // the talking pair; headset cost of extra skeletons is unmeasured
                queueSize: 4,                // outside, and hidden with the street whenever a guest is deep in the club
                mirrorSpots: 96,
                mirrorRays: 32,
                mirrorBeamStride: 3
            }
        };
        
        // Clear-air was a 2026-09 capture switch that shipped by accident. Beams
        // need a scattering medium; the flag remains so tests can still force it off.
        this.atmosphereTestDisabled = false;

        // VR optimization settings configuration - ENHANCED FOR HYPERREALISM
        this.vrSettings = {
            desktop: {
                // Matched to the old 1.2 exposure once the 0.5 output gain was removed, so the dark-room
                // mean stays put while a tonemapped white (and a strobe) can reach full scale.
                exposure: 0.6,
                contrast: 1.2,
                bloomWeight: 0.28,
                bloomThreshold: 0.8,
                bloomScale: 0.5, // Wide bloom halo
                glowIntensity: 0.65,
                hazeAlpha: [0.04, 0.03],
                ambientIntensity: 0.08,
                environmentIntensity: 0.4, // Rich PBR reflections for wet/metallic surfaces (the value the club starts with, and returns to after VR)
                clearColor: new BABYLON.Color3(0.003, 0.003, 0.008), // Near-black with subtle blue tint
                grainEnabled: false,
                chromaticAberrationEnabled: false,
                toneMappingEnabled: true,
                fxaaEnabled: true,
                // A brightness gain, not a sharpness (see vr.sharpenGain). It must stay 1.0: a value
                // below 1 caps peak white. Brightness is `exposure` (0.6 replaces the old 1.2 × 0.5 gain).
                sharpenAmount: 1.0,
                // Whole-room impulse a strobe adds for its few milliseconds (see updateStrobes()).
                strobeImpulse: { ambient: 3.2, retinal: 0.18, exposure: 2.1 },
                fogDensity: 0.028 // Haze/smoke density tuned so spot/laser beams are clearly visible
            },
            vr: {
                // Compensate for the headset's lower room fill without changing fixture levels or output gain.
                exposure: 0.7,
                contrast: 1.18,
                bloomWeight: 0.22,
                bloomThreshold: 0.85,
                bloomScale: 0.4,
                glowIntensity: 0.7,
                hazeAlpha: [0.035, 0.025],
                // Base room fill. A headset shows the room at life size and any flat fill reads as "the house
                // lights are on". The room is lit by the show: this is only enough to find the walls in a
                // blackout. Fixture bounce (updateRoomBounce) and the environment reflections are kept low
                // in VR for the same reason.
                ambientIntensity: 0.015,
                environmentIntensity: 0.25,
                clearColor: new BABYLON.Color3(0.003, 0.003, 0.008), // Match desktop tint (was pure black)
                grainEnabled: false,
                chromaticAberrationEnabled: false,
                toneMappingEnabled: true, // ENABLE — same color/luminance response as desktop
                // The pipeline already resolves MSAA and FXAA before the XR layer.
                // Supersampling this layer at 1.2 multiplied every stereo post-process
                // target by 1.44 on the fill-limited Quest 3S.
                framebufferScaleFactor: 1.0,
                edgeSharpness: 0.1, // Do not re-amplify residual stair-stepping after FXAA
                // Babylon's sharpen stage computes `colour * gain - edge * edgeAmount`, so this is a
                // brightness MULTIPLIER on the final image, not a strength. It was 0.1 ("colorSharpness"),
                // which output the whole headset image at 10% brightness and capped peak white at 10%.
                // Keep it at 1.0; set brightness with `exposure`.
                sharpenGain: 1.0,
                // Whole-room impulse a strobe adds for its few milliseconds. Tuned from measured
                // flash frames (emulator, mean luminance): the old 3.8 / 0.24 / 2.6 gave 0.76 once
                // the headset gain was fixed, 1.6 / 0.10 / 1.2 gave 0.33 and read as the room being
                // lit; this gives about 0.19, level with the desktop flash (0.22) and about 5x the
                // idle frame, in a burst of about 40 ms.
                strobeImpulse: { ambient: 1.0, retinal: 0.06, exposure: 0.9 },
                fxaaEnabled: true,
                // Fallback MSAA for older callers. The active graphics tier supplies the normal
                // headset value; a localStorage override still wins over both.
                // MSAA on the headset pipeline's render target (1, 2 or 4). The scene is drawn into
                // this offscreen target before the post chain reaches the XR layer, so the layer's own
                // `antialias` never touches geometry edges: with 1 only FXAA was running and the DJ,
                // rails and truss stair-stepped (measured: clean edges at 4, rough at 1).
                // The tier normally supplies 2x on Ultra/High and FXAA-only on Balanced;
                // override with localStorage `vrclub.vrMsaa` (1 | 2 | 4) for diagnostics.
                msaaSamples: 2,
                fogDensity: 0.022 // Smoke in VR — denser so beams read as 3D volumes, not flat lines
            }
        };
        
        // CRITICAL: Track VR mode to disable frame-skip optimizations
        // Frame-skipping causes different states per eye = epileptic effect
        this.isInVRMode = false;

        // Tier-owned post-process pipelines (created in addPostProcessing()).
        this.ssrPipeline = null;
        this.motionBlur = null;
        this._desktopRenderPipeline = null;
        
        // Detect device capabilities for optimal light count
        this.maxLights = this.detectMaxLights();
        log.info(`🎮 Device detected - Max lights per material: ${this.maxLights}`);
        
        // Initialize material factory for centralized material creation
        this.materialFactory = new MaterialFactory(null, this.maxLights, log, {
            specularAA: this._renderExperiments.specular
        }); // Scene set later in init()
        
        // Initialize light factory for centralized light creation
        this.lightFactory = null; // Initialized after scene creation
        
        this.audioContext = null;
        this.audioAnalyser = null;
        this.audioSource = null;
        this.audioElement = null;
        this.audioMasterGain = null;     // Master gain node (post-analyser, pre-destination)
        this.audioCompressor = null;     // Mastering compressor for "loud club" feel without clipping
        this._djEffects = null;
        this.djFxInput = null;
        this.djFxOutput = null;
        this.djFxLowpass = null;
        this.djFxHighpass = null;
        this.djFxEchoFeedback = null;
        this.djFxEchoWet = null;
        this.djFxFlangerWet = null;
        this.djFxFlangerLfo = null;
        this.djFxChannel = null;
        this.djFxReverb = null;
        this.djFxGate = null;
        this.djFxExtra = null;            // phaser, noise sweep, gater, distortion and bit crusher nodes
        // Photosensitive Safe Mode: globally disables all strobe lights and sharp flashes.
        // Persists across sessions so a returning user with photosensitive epilepsy
        // never sees a strobe by accident. Honored at the single strobe render gate
        // and at the bloom-spike branch.
        this.photosensitiveSafeMode = VRClubCore.resolvePhotosensitiveSafeMode();
        this.flashGovernor = {
            minGap: 0.34,
            lastFlashAt: -Infinity,
            lastSource: null,
            count: 0
        };
        this.vrComfortMode = VRClubCore.resolveVRComfortMode();
        // Seated mode keeps the avatar standing while the player sits; playerEyeHeight (null = unmeasured, a 1.7 m
        // body) sizes that body to the player. Both are personal and local, like comfort and Safe Mode.
        this.vrSeatedMode = VRClubCore.resolveSeatedMode();
        // Opt-in: lower the graphics tier (this session only) when frames keep missing the budget. See js/frameStats.js.
        this.autoQuality = VRClubCore.resolveAutoQuality();
        if (!this.autoQuality && ['gashouder', 'paradiso'].includes(this.venueId) && this.isQuestBrowser) {
            try {
                if (localStorage.getItem('vrclub.autoQuality') === null) this.autoQuality = true;
            } catch (_) {
                this.autoQuality = true;
            }
        }
        this.playerEyeHeight = VRClubCore.resolvePlayerEyeHeight();
        // === WHO IS IN THE CLUB ===
        // Each group of characters can be sent home: the dancers on the floor, the bystanders (the guests at the
        // sides, the mingler, the bartender, and the bouncer and queue outside) and the DJ. Local and personal,
        // like Safe Mode: it is never a host-owned control, and _applyCrowdSize reads it so a quality-tier change
        // cannot bring anyone back. Persisted as the list of HIDDEN groups, so a new visitor gets the full club.
        this.peopleVisibility = VRClubCore.resolvePeopleVisibility();
        if (this.gashouderDemo) this.peopleVisibility.dancers = true;

        this._xrControllers = [];        // Tracked controllers (body arms, pointer selection)

        // === EMBODIMENT ===
        // Desktop walking head-bob. A camera that glides at a fixed height reads as a
        // drone, not a person. Never applied in VR: the headset already carries real
        // head motion and synthetic bob on top of it causes sim sickness.
        this.headBobEnabled = (() => {
            try { return !window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
            catch (_) { return true; }
        })();
        this._headBobPhase = 0;
        this._headBobAmount = 0;
        this._headBobOffset = 0;
        this._headBobRoll = 0;
        this._lastCameraX = null;
        this._lastCameraZ = null;

        // === EYE ADAPTATION ===
        // Iris response: closes fast against a bright flash, opens slowly in the dark.
        // The asymmetric time constants are what make it read as an eye.
        this._adaptedExposure = null;
        
        // === STRUCTURED DIAGNOSTICS BUFFER ===
        // Circular buffer storing timestamped runtime events (audio state, WebXR
        // sessions, WebGL metrics, errors). In-VR users cannot open devtools, so this
        // makes diagnostics accessible directly in-app or via getDiagnostics().
        this.diagnosticsBuffer = [];
        this.maxDiagnosticsEntries = 100;
        this.recordDiagnostic('init', 'VRClubCore constructed', { tier: this.graphicsTier });
        
        this.vuMeters = [];
        
        // Cache Color3 objects for performance (avoid creating new ones every frame)
        this.cachedColors = {
            red: new BABYLON.Color3(1, 0, 0),
            green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1),
            magenta: new BABYLON.Color3(1, 0, 1),
            yellow: new BABYLON.Color3(1, 1, 0),
            cyan: new BABYLON.Color3(0, 1, 1),
            white: new BABYLON.Color3(10, 10, 10),
            black: new BABYLON.Color3(0, 0, 0),
            orange: new BABYLON.Color3(1, 0.5, 0),
            purple: new BABYLON.Color3(0.5, 0, 1),
            warmWhite: new BABYLON.Color3(1, 0.9, 0.7),
            // LED wall monochrome palette. `white` above is an over-driven HDR
            // value for bright flashes and would clip the whole wall flat, so the
            // black-and-white looks use these near-neutral tones instead. Three
            // slightly different whites keep the 8-beat colour rotation alive
            // without reintroducing hue.
            ledMonoWhite: new BABYLON.Color3(1, 1, 1),
            ledMonoCool: new BABYLON.Color3(0.86, 0.92, 1.0),
            ledMonoWarm: new BABYLON.Color3(1.0, 0.95, 0.86),
            // QC O3: cached fog-machine indicator colors (used per frame in
            // the smoke loop — was allocating 5 fresh Color3 objects per fog
            // machine per frame).
            fogActive: new BABYLON.Color3(1, 0.2, 0),       // Red — burst firing
            fogReady: new BABYLON.Color3(0, 0.3, 0),        // Green — ready (subtle practical, not a neon orb)
            fogContinuous: new BABYLON.Color3(1, 0.5, 0),   // Orange — continuous
            fogStandby: new BABYLON.Color3(0.3, 0.3, 1),    // Blue — standby
            fogOff: new BABYLON.Color3(0.08, 0.08, 0.08)    // Dark gray — off
        };
        
        // PERFORMANCE: Pre-allocated Color3 for LED patterns (eliminates thousands of allocations/frame)
        this._ledColor = new BABYLON.Color3(0, 0, 0); // Reusable color for LED updates
        this._ledColor2 = new BABYLON.Color3(0, 0, 0); // Second reusable color

        // The live spotlight colour and its fade source.
        //
        // These are deliberately instance-OWNED Color3s, never references into
        // `spotColorList`. Two reasons:
        //  1. The colour fade runs every frame while a transition is in flight; it
        //     used to allocate a fresh Color3 per frame plus a .clone() per switch.
        //     Owning the objects lets it write in place with copyFromFloats().
        //  2. `currentSpotColor` is handed straight to `light.specular` and read by
        //     the fixture/beam/pool passes. When it aliased `spotColorList[0]`, any
        //     in-place write would have silently rewritten the shared palette entry
        //     for every consumer - the same class of bug that previously corrupted
        //     `cachedColors` via emissiveColor aliasing.
        this.currentSpotColor = new BABYLON.Color3(1, 0, 0);
        this.previousSpotColor = new BABYLON.Color3(1, 0, 0);
        // Scratch colours for the per-frame spotlight pass (diffuse/pool/glow).
        this._spotDiffuseScratch = new BABYLON.Color3(0, 0, 0);
        this._poolColorScratch = new BABYLON.Color3(0, 0, 0);
        this._poolSpecScratch = new BABYLON.Color3(0, 0, 0);
        
        // Cached LED pattern colors (avoid per-frame allocations)
        this.cachedLEDColors = {
            matrixGreen: new BABYLON.Color3(0, 1, 0.2),
            auroraTeal: new BABYLON.Color3(0, 1, 1),
            oceanBlue: new BABYLON.Color3(0, 0.5, 1),
            heartRed: new BABYLON.Color3(1, 0.1, 0.2),
            fireOrange: new BABYLON.Color3(1, 0.6, 0),
        };
        
        // Show-laser diode colours, not sRGB primaries: 638 nm red, 532 nm green, 445 nm blue (which reads
        // as a violet-leaning royal blue). Shared by the ceiling lasers and the laser sheet.
        this.cachedLaserColors = {
            red: new BABYLON.Color3(1, 0.06, 0.02),
            green: new BABYLON.Color3(0.28, 1, 0.04),
            blue: new BABYLON.Color3(0.14, 0.1, 1)
        };
        
        // PERFORMANCE: Reusable Vector3 pool for animation calculations (reduces GC pressure)
        this.vecPool = {
            direction: new BABYLON.Vector3(0, 0, 0),
            up: new BABYLON.Vector3(0, 1, 0),
            temp1: new BABYLON.Vector3(0, 0, 0),
            temp2: new BABYLON.Vector3(0, 0, 0),
            rayOrigin: new BABYLON.Vector3(0, 0, 0),
            rayDir: new BABYLON.Vector3(0, 0, 0),
            // QC O5: dedicated rotation-axis scratch vectors so the laser/spot
            // beam loops can compute Cross + normalize in-place instead of
            // allocating a new Vector3 per beam per frame (~900 alloc/sec).
            laserAxis: new BABYLON.Vector3(0, 0, 0),
            spotAxis: new BABYLON.Vector3(0, 0, 0),
            xAxis: new BABYLON.Vector3(1, 0, 0),
            // Dedicated scratch for the mirror-ball outgoing-ray loop. That loop ran
            // 40 rays x ~6 allocations per ray per frame (~14k Vector3/Quaternion per
            // second) before these existed. Kept separate from temp1/temp2 so the two
            // loops can never stomp on each other within a frame.
            mirrorDir: new BABYLON.Vector3(0, 0, 0),
            mirrorTmp: new BABYLON.Vector3(0, 0, 0),
            mirrorAxis: new BABYLON.Vector3(0, 0, 0),
            mirrorLook: new BABYLON.Vector3(0, 0, 0),
            // Laser beam loop scratch. 3 lasers x up to 5 beams x 60 fps was
            // ~2,700 Vector3/sec between the direction vector and the two
            // temporaries used to place each beam's midpoint.
            laserDir: new BABYLON.Vector3(0, 0, 0),
            laserTmp: new BABYLON.Vector3(0, 0, 0)
        };
        // QC O5: per-beam quaternions live on the beam objects themselves
        // (lazy-initialised on first use). These shared scratch quats are for
        // the special-case "straight up / straight down" branches that don't
        // depend on per-beam state.
        this._quatIdentity = BABYLON.Quaternion.Identity();
        this._quatFlipX = BABYLON.Quaternion.RotationAxis(this.vecPool.xAxis, Math.PI);
        this._spotStaticPositions = [
            { x: -0.3, z: -0.3 },
            { x: 0.3, z: -0.3 },
            { x: -0.3, z: 0.3 },
            { x: 0.3, z: 0.3 }
        ];
        this._audioFrameData = {
            bass: 0, mid: 0, treble: 0, average: 0, hasAudio: false,
            // The kick band (below ~120 Hz, read in the time domain, so it is not smeared by the FFT's smoothing):
            // `low` is its level against a slow peak (1 = as loud as the recent kicks), null when there is no such tap.
            low: null, lowRms: 0,
            // How hard the music is going right now against the last half minute (0..1, ~0.6 in a steady groove,
            // lower in a breakdown, higher when a drop lands). Null without the kick-band tap.
            energy: null
        };
        
        // PERFORMANCE: Frame counters for staggered updates
        this.frameCounter = 0;
        this.laserUpdateFrame = 0;
        
        // Cache commonly used Vector3 positions for performance
        this.cachedVectors = {
            zero: BABYLON.Vector3.Zero(),
            up: BABYLON.Vector3.Up(),
            down: BABYLON.Vector3.Down(),
            gravity: new BABYLON.Vector3(0, -9.81, 0),
            danceFloor: this.venueConfig
                ? new BABYLON.Vector3(0, 0, -2)
                : new BABYLON.Vector3(0, 0, -12),
            djBooth: this.venueConfig
                ? new BABYLON.Vector3(this.venueConfig.stage.x, this.venueConfig.stage.height, this.venueConfig.stage.consoleZ - 0.78)
                : new BABYLON.Vector3(CLUB_POSITIONS.djBooth.x, CLUB_POSITIONS.djBooth.y, CLUB_POSITIONS.djBooth.z),
            mirrorBall: this.venueConfig
                ? new BABYLON.Vector3(0, this.venueConfig.rig.mountY - 1.5, 0)
                : new BABYLON.Vector3(0, 6.5, -12)
        };
        
        // Initialize spotlight color list - reference cached colors to avoid duplicates
        this.spotColorList = [
            this.cachedColors.red,      // Red
            this.cachedColors.blue,     // Blue  
            this.cachedColors.green,    // Green
            this.cachedColors.magenta,  // Magenta
            this.cachedColors.yellow,   // Yellow
            this.cachedColors.cyan,     // Cyan
            this.cachedColors.orange,   // Orange
            this.cachedColors.purple,   // Purple
            this.cachedColors.white     // White (dimmed to 1,1,1 for spotlights)
        ];
        // copyFrom, NOT assignment - see the note where currentSpotColor is allocated.
        this.currentSpotColor.copyFrom(this.spotColorList[0]); // Start with RED
        this.previousSpotColor.copyFrom(this.spotColorList[0]);
        this.targetSpotColor = this.spotColorList[0];
        this.spotColorIndex = 0;
        this.lastColorChange = 0;
        this.spotSequence = 0;
        this.spotSequenceRate = 2;
        for (let i = 0; i < 6; i++) {
            this[`spotHead${i}Enabled`] = true;
            this[`spotHead${i}Color`] = -1;
            this[`spotHead${i}Motion`] = 0;
        }
        
        // Initialize lighting control state
        this.lightsActive = true;
        this.lasersActive = false;
        this.ledWallActive = true;
        this.ledMonochrome = false; // true = wall renders in black & white only
        this.ledMulti = false;      // true = shapes alternate the wall colour, its complement and white
        this.ledWallLevel = 1;      // 0..1, how bright the wall runs; the Show Director resolves it from a look's ledLevel
        this.spotBrightness = 1;
        this.laserBrightness = 1;
        this.ledWallBrightness = 1;
        this.strobesActive = true;
        this.strobePattern = 'all'; // 'all' = synchronized burst, 'chase' = clockwise corners
        // When the Show Director drives, when a burst fires: 'free' = random timer (legacy),
        // 'beat' = every kick, 'offbeat' = between kicks, 'bar' = downbeat only,
        // 'roll' = every kick and every offbeat (the build-up roll).
        this.strobeSync = 'free';
        this.mirrorBallActive = false; // Mirror ball effect (turns off all other lights)
        this.mirrorBallRaysActive = true; // Outgoing mirror-ball rays; reflected spots remain visible when disabled
        this.mirrorBallBrightness = 1;
        this.laserSheetActive = false; // Laser sheet effect
        this.laserSheetOrigin = 'both'; // truss mount: 'both' (default), 'ceilingLeft' or 'ceilingRight'
        this.laserSheetMotion = 'vertical'; // 'vertical' or 'lateral'
        this.laserSheetSpeed = 1;
        this.laserSheetBrightness = 1;
        this.fogImmersion = 0;
        this.gashouderCeilingMode = -1; // -1 = follow LED wall pattern; 0..4 = architectural ceiling choreography
        this.gashouderRoofActive = true;
        this.gashouderRoofBrightness = 1;
        this.gashouderRoofPattern = -1;
        this.gashouderRoofColorIndex = -1;
        this.laserCanopyActive = false; // Stage-mounted multi-fan laser canopy
        this.laserCanopyColorIndex = -1; // -1 = follow laser colour; -2 = dual bank harmony; 0..8 = palette colour
        this.laserCanopyPattern = -1; // -1 = follow show; 0..5 = explicit canopy choreography
        this.colorLockActive = false; // ShowDirector can align every active color system
        
        // Spotlight pattern and speed controls
        // (Per-light-type speed multipliers — including a unified spotlightSpeed —
        // are initialised in a single block below.)
        this.spotlightPattern = 0; // 0=automated/moving, 1=static down, 2=mirror sweep, 3=crossed beams
        
        // Add color variations for mirror ball (soft pastels) - reference cached colors
        this.cachedColors.whiteSpot = new BABYLON.Color3(1, 1, 1); // Full white for mirror ball
        this.cachedColors.redSoft = new BABYLON.Color3(1, 0.3, 0.3);
        this.cachedColors.blueSoft = new BABYLON.Color3(0.3, 0.3, 1);
        this.cachedColors.greenSoft = new BABYLON.Color3(0.3, 1, 0.3);
        this.cachedColors.magentaSoft = new BABYLON.Color3(1, 0.3, 1);
        this.cachedColors.yellowSoft = new BABYLON.Color3(1, 1, 0.3);
        this.cachedColors.cyanSoft = new BABYLON.Color3(0.3, 1, 1);
        this.cachedColors.orangeSoft = new BABYLON.Color3(1, 0.6, 0.3);
        this.cachedColors.purpleSoft = new BABYLON.Color3(0.7, 0.3, 1);
        
        // Mirror ball spotlight color (configurable) - reference cached colors
        this.mirrorBallSpotlightColor = this.cachedColors.magentaSoft; // Default: magenta (visible color)
        this.mirrorBallColorIndex = 4; // Start at magenta
        this.mirrorBallColors = [
            this.cachedColors.magentaSoft,  // Magenta (start here - visible)
            this.cachedColors.cyanSoft,     // Cyan
            this.cachedColors.yellowSoft,   // Yellow
            this.cachedColors.redSoft,      // Red
            this.cachedColors.blueSoft,     // Blue
            this.cachedColors.greenSoft,    // Green
            this.cachedColors.orangeSoft,   // Orange
            this.cachedColors.purpleSoft,   // Purple
            this.cachedColors.whiteSpot     // White (classic) - now last
        ];
        
        // Spotlight mode: 0=strobe+sweep, 1=sweep only, 2=strobe static, 3=static
        this.spotlightMode = 0;
        this.spotStrobeActive = true; // Simple strobe toggle (true = strobe on)
        
        this.spotPrismActive = false;
        // Paradiso's floor spots (js/paradisoSpots.js).
        this.parSpotsActive = true;
        this.parPattern = 0;
        this.parRate = 2;
        this.parBrightness = 1;
        
        // Independent speed controls per light type (0.1 = 10% speed, 2.0 = 200% speed)
        this.spotlightSpeed = 1.0;  // Spotlight sweep/rotation speed
        this.laserSpeed = 1.0;      // Laser rotation speed
        this.mirrorBallSpeed = 1.0; // Mirror ball rotation speed
        this.ledWallSpeed = 1.0;    // LED wall animation speed
        this.strobeSpeed = 1.0;     // Strobe flash rate
        
        // === PROFESSIONAL VJ AUTO-PATTERN SYSTEM ===
        // Immersive light show timing for drops, builds, and impacts
        this.vjAutoMode = true;         // Auto VJ show mode (synchronized effects)
        this.vjBeatPhase = 0;           // Current beat phase (0-3 for 4/4 timing)
        this.vjDropTimer = 0;           // Time since last drop effect
        this.vjBuildIntensity = 0;      // Build-up intensity (0-1)
        this.vjLastBeatTime = 0;        // Last detected beat timestamp
        this.vjBPM = 128;               // Estimated BPM (will be auto-detected from audio)
        this.vjDropActive = false;      // Currently in a drop sequence
        this.vjBuildActive = false;     // Currently building up

        // Kick punch as the FIXTURES see it: 0..~0.9 lift applied to heads, beams,
        // lasers, laser sheet, mirror-ball spin and LED wall. kickDepth is the current
        // look's punch (written by the Show Director); kickPulse is depth x envelope.
        this.kickDepth = 0.3;
        this.kickPulse = 0;
        
        // VJ manual control tracking - pause automated patterns when VJ interacts
        this.lastVJInteraction = 0;
        
        // Multiplayer networking (js/multiplayer.js owns the session; ui-init.js constructs it)
        this.networkManager = null;
        this.avatarManager = null;
        this.multiplayer = null;
        this.isMultiplayer = false;
        this.vjManualMode = false;
        // Seconds before the automatic show returns after a hand-made change, while the hold mode is 'resume'
        // (the default); see resolveLightHold() and lightHandBackSeconds().
        this.VJ_TIMEOUT = 60;
        this.lightHold = VRClubCore.resolveLightHold();
        
        // Animation phase tracking for smooth spotlight animations
        this.lastActivePhase = 0; // Initialize phase counter

        // NOTE: A modular `js/systems/*` lighting layer existed historically but
        // was removed (see QC review). These two fields remain as inert stubs so
        // any leftover `if (this.useModularSystems && this.systems.x)` guards in
        // legacy code paths short-circuit cleanly to the inline implementation.
        this.useModularSystems = false;
        this.systems = {};

        // `init()` is async. Previously its promise was dropped on the floor, so
        // ANY failure (WebGL init, IndexedDB blocked in private mode, a CDN 404,
        // a typo in a create* method) produced nothing but an unhandled rejection
        // in the console while the splash spinner span forever. Surface it.
        this.ready = false;
        this.initPromise = this.init().catch((err) => {
            log.error('❌ VRClub initialisation failed:', err);
            this._handleFatalInitError(err);
            throw err;
        });
    }

    /**
     * Last-resort UI for an unrecoverable startup failure. Without this the user
     * is left looking at an infinite "Loading club experience…" spinner.
     */
    _handleFatalInitError(err) {
        try {
            const loading = document.getElementById('splashLoading');
            if (loading) loading.classList.remove('visible');
            const splash = document.getElementById('splashScreen');
            if (splash) {
                splash.classList.remove('hidden');
                splash.style.display = '';
            }
            const btn = document.getElementById('enterClubBtn');
            if (btn) {
                btn.style.display = '';
                btn.textContent = 'RETRY';
            }
        } catch (_) { /* DOM may not exist in a test harness */ }
        this.showErrorMessage(
            'The club failed to load: ' + (err && err.message ? err.message : 'unknown error') +
            '. Check your connection and try again.'
        );
    }

    applyVRSettings(xrCamera) {
        const vr = this.vrSettings.vr;
        
        // CRITICAL: Track VR mode to disable frame-skip optimizations
        // Frame-skipping causes different states per eye = epileptic effect
        this.isInVRMode = true;
        this._adaptedExposure = null; // pipeline is rebuilt below; re-seed the iris
        
        // UPGRADE: Disable floor reflection probe in VR (one less render target)
        if (this.floorReflectionProbe) {
            this.floorReflectionProbe.cubeTexture.refreshRate = 0; // Stop rendering
            log.info('⚡ Disabled floor reflection probe updates for VR');
        }
        
        // VR POST-PROCESSING: Keep minimal effects for immersion while staying performant
        // Completely disabling post-processing makes lights look flat and unrealistic in VR
        if (this.renderPipeline) {
            // Babylon post-process instances are camera-owned and are not reusable.
            // Keep the desktop pipeline intact and create a small XR-owned chain;
            // moving one chain between cameras logs reuse errors and drops effects.
            if (this._desktopRenderPipeline && this.renderPipeline !== this._desktopRenderPipeline) {
                this.renderPipeline.dispose();
            } else {
                this._desktopRenderPipeline = this.renderPipeline;
            }
            this.renderPipeline = new BABYLON.DefaultRenderingPipeline(
                'vrPipeline',
                true,
                this.scene,
                [xrCamera]
            );
            
            // Selective post-processing for VR - keep bloom for light glow, disable expensive effects.
            // The XR layer's own `antialias` does not reach this pipeline's offscreen target, so
            // MSAA is set here (see vrSettings.vr.msaaSamples); FXAA then cleans up shader aliasing
            // on the thin rails and truss tubes that MSAA does not reach.
            const gashouderQuest = this.venueId === 'gashouder' && this.isQuestBrowser;
            this.renderPipeline.fxaaEnabled = vr.fxaaEnabled;
            this.renderPipeline.bloomEnabled = true; // KEEP bloom - essential for light glow in dark club
            this.renderPipeline.bloomWeight = vr.bloomWeight; // Subtle bloom
            this.renderPipeline.bloomThreshold = vr.bloomThreshold;
            this.renderPipeline.bloomKernel = gashouderQuest
                ? Math.min(32, this.tierSettings.vrBloomKernel)
                : this.tierSettings.vrBloomKernel;
            this.renderPipeline.bloomScale = gashouderQuest
                ? Math.min(0.25, vr.bloomScale)
                : vr.bloomScale;
            this.renderPipeline.samples = VRClubCore.resolveVRMsaaSamples(
                this.tierSettings.vrMsaaSamples || vr.msaaSamples,
                this.engine.getCaps().maxMSAASamples,
                Boolean(this.xrMultiviewProbe && this.xrMultiviewProbe.enabled));
            this.renderPipeline.sharpenEnabled = true;
            this.renderPipeline.sharpen.edgeAmount = vr.edgeSharpness;
            this.renderPipeline.sharpen.colorAmount = vr.sharpenGain;
            this.renderPipeline.imageProcessingEnabled = true; // Keep for contrast/exposure
            if (this.renderPipeline.imageProcessing) {
                this.renderPipeline.imageProcessing.exposure = vr.exposure;
                this.renderPipeline.imageProcessing.contrast = vr.contrast;
                this.renderPipeline.imageProcessing.toneMappingEnabled = vr.toneMappingEnabled; // Honor config (now true) so VR matches desktop tonemapping
                this.renderPipeline.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
                this.renderPipeline.imageProcessing.vignetteEnabled = false; // No vignette in VR (causes discomfort)
                if ('ditheringEnabled' in this.renderPipeline.imageProcessing) {
                    this.renderPipeline.imageProcessing.ditheringEnabled = true;
                    this.renderPipeline.imageProcessing.ditheringIntensity = 1.0 / 255.0;
                }
            }
            this.renderPipeline.grainEnabled = false;
            this.renderPipeline.chromaticAberrationEnabled = false;
            
            log.info('⚡ VR post-processing: bloom + contrast enabled, expensive effects disabled');
        }

        // OPTIMIZED: Disable SSAO in VR (too expensive)
        if (this.ssaoPipeline) {
            // SSAO stays on the inactive desktop camera. Detach the XR camera only if it
            // was actually attached: Babylon's detach splices indexOf, and -1 removes the
            // LAST camera, which is what emptied this pipeline on every VR entry.
            VRClubCore.detachPipelineCamera(this.scene.postProcessRenderPipelineManager, 'ssao', xrCamera);
        }

        // Screen-space reflections are far too expensive for a standalone headset:
        // the pre-pass renderer plus ray marching runs per eye, so the cost roughly
        // doubles exactly where the frame budget is tightest.
        if (this.ssrPipeline) {
            this.ssrPipeline.isEnabled = false;
            VRClubCore.detachPipelineCamera(this.scene.postProcessRenderPipelineManager, 'ssr', xrCamera);
            log.info('⚡ Screen-space reflections disabled for VR');
        }

        // Motion blur in a headset is actively unpleasant - the blur is keyed to head
        // motion, so every glance smears the whole world and induces sim sickness.
        if (this.motionBlur) {
            this.motionBlur.dispose();
            this.motionBlur = null;
            log.info('⚡ Motion blur disabled for VR');
        }
        
        // #5 OPTIMIZED: Use native resolution for VR (let XR layer handle scaling)
        this.engine.setHardwareScalingLevel(1.0); // Native resolution - XR handles foveated rendering
        
        // The selective glow layer stays disabled in every mode: its private render target has no venue or
        // characters in its depth buffer, so emitters would shine through walls and people (see _createGlowLayer).
        // Visible glow comes from the pipeline's depth-correct bloom; only the configured intensity follows the mode.
        if (this.glowLayer) {
            this.glowLayer.isEnabled = false;
            this.glowLayer.intensity = vr.glowIntensity;
        }
        
        const ambient = this.scene.getLightByName('ambient');
        if (ambient) ambient.intensity = vr.ambientIntensity;
        
        this.scene.environmentIntensity = vr.environmentIntensity;
        this.scene.clearColor = vr.clearColor;
        this.scene.fogDensity = vr.fogDensity;
        
        // Static materials are frozen at their creation sites, where ownership is
        // known. Do not freeze by name here: fog LEDs, mirror fixtures, beams and VJ
        // controls all mutate at runtime and several of their names look static.
        
        // CRITICAL: Force unfreeze ALL LED panel materials (they may have been frozen during creation)
        if (this.ledPanels && this.ledPanels.length > 0) {
            this.ledPanels.forEach(panel => {
                if (panel.material) {
                    panel.material.unfreeze();
                }
            });
            log.info(`⚡ Unfroze ${this.ledPanels.length} LED panel materials for VR animation`);
        }
        
        // CRITICAL: Force unfreeze strobe materials
        if (this.strobes && this.strobes.length > 0) {
            this.strobes.forEach(strobe => {
                if (strobe.material) {
                    strobe.material.unfreeze();
                }
            });
            log.info(`⚡ Unfroze ${this.strobes.length} strobe materials for VR animation`);
        }
        
        // #7 OPTIMIZED: Reduce shadow quality for better VR performance
        this.scene.lights.forEach(light => {
            if (light.getShadowGenerator) {
                const shadowGen = light.getShadowGenerator();
                if (shadowGen) {
                    light.shadowEnabled = false;
                    // Contact hardening (PCSS) takes many taps per pixel per eye - the
                    // one shadow feature a standalone headset genuinely cannot afford.
                    if ('useContactHardeningShadow' in shadowGen) shadowGen.useContactHardeningShadow = false;
                    shadowGen.usePercentageCloserFiltering = false;
                    shadowGen.filteringQuality = BABYLON.ShadowGenerator.QUALITY_LOW;
                }
            }
        });

        // Scale texture clarity with the explicitly selected headset tier.
        this._applyVRTextureAnisotropy();
        
        // #8 OPTIMIZED: Reduce particle systems for VR performance
        // Retain enough layered haze to survive the headset's higher bloom threshold.
        // Cutting these rates in half made smoke disappear between machine bursts.
        if (this.haze) {
            this.haze.emitRate = this.tierSettings.vrHazeEmitRate;
            this.haze.color1.a = vr.hazeAlpha[0];
            this.haze.color2.a = vr.hazeAlpha[1];
            log.info('⚡ Reduced haze emit rate for VR');
        }
        if (this.mirrorBallBeams) {
            this.mirrorBallBeams.forEach(beam => {
                beam.material.alpha = 0.12;
                beam.material.emissiveIntensity = 2.4;
            });
        }
        if (this.dustMotes) {
            this.dustMotes.emitRate = this.tierSettings.vrDustEmitRate;
        }
        
        // Keep the configured VR haze. Halving this a second time made volumetric
        // beams and distant fixtures disappear compared with desktop.
        this.scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
        this.scene.fogDensity = vr.fogDensity;
        log.info('⚡ Applied VR scene fog density');
        
        // #10 OPTIMIZED: Enable Fixed Foveated Rendering (FFR) on Quest 3S
        // Quest 3S supports hardware-level foveated rendering which renders peripheral vision
        // at lower resolution, significantly improving GPU performance
        try {
            this.engine.setHardwareScalingLevel(1.0);
            log.info('⚡ Kept native XR render scale for fixture and LED-wall clarity');

            const session = this.vrHelper?.baseExperience?.sessionManager?.session;
            if (session && 'updateRenderState' in session) {
                const targetFoveation = (this.venueId === 'gashouder' && this.isQuestBrowser)
                    ? Math.max(0.85, this.tierSettings.vrFoveation)
                    : this.tierSettings.vrFoveation;
                // Check if XR layer supports foveated rendering
                const xrLayer = session.renderState.baseLayer;
                if (xrLayer && 'fixedFoveation' in xrLayer) {
                    xrLayer.fixedFoveation = targetFoveation;
                    log.info(`⚡ Fixed Foveated Rendering set to ${targetFoveation}`);
                }
                if (Array.isArray(session.renderState.layers)) {
                    for (const layer of session.renderState.layers) {
                        if (layer && 'fixedFoveation' in layer) layer.fixedFoveation = targetFoveation;
                    }
                }
            }
        } catch (err) {
            log.warn('Could not enable Fixed Foveated Rendering:', err);
        }
        try { this._syncGashouderExperienceCamera?.(xrCamera); }
        catch (error) {
            log.warn('Could not continue the personal effect in VR:', error);
            this.stopGashouderExperience?.();
            this.showErrorMessage('The simulated effect stopped because VR could not display it.');
        }
    }
    
    applyDesktopSettings() {
        const desktop = this.vrSettings.desktop;

        if (this._desktopRenderPipeline) {
            const vrPipeline = this.renderPipeline;
            this.renderPipeline = this._desktopRenderPipeline;
            this._desktopRenderPipeline = null;
            if (vrPipeline && vrPipeline !== this.renderPipeline) {
                vrPipeline.dispose();
            }
        }
        
        // UPGRADE: Restore scene performance priority for desktop
        if (BABYLON.ScenePerformancePriority) {
            this.scene.performancePriority = BABYLON.ScenePerformancePriority.BackwardCompatible;
        }
        this.isInVRMode = false;
        this._adaptedExposure = null; // re-seed the iris against the desktop base exposure
        
        // Restore post-processing
        if (this.renderPipeline) {
            // Re-enable all post-processing effects for desktop
            this.renderPipeline.fxaaEnabled = desktop.fxaaEnabled;
            this.renderPipeline.bloomEnabled = true;
            this.renderPipeline.sharpenEnabled = true;
            this.renderPipeline.imageProcessingEnabled = true;
            this.renderPipeline.grainEnabled = desktop.grainEnabled;
            this.renderPipeline.chromaticAberrationEnabled = desktop.chromaticAberrationEnabled;
            
            // Restore grain settings for cinematic filmic texture
            if (this.renderPipeline.grain) {
                this.renderPipeline.grain.intensity = 3;
                this.renderPipeline.grain.animated = true;
            }
            
            // Restore chromatic aberration settings for lens realism
            if (this.renderPipeline.chromaticAberration) {
                this.renderPipeline.chromaticAberration.aberrationAmount = 8;
                this.renderPipeline.chromaticAberration.radialIntensity = 0.6;
            }
            
            if (this.renderPipeline.imageProcessing) {
                this.renderPipeline.imageProcessing.exposure = desktop.exposure;
                this.renderPipeline.imageProcessing.contrast = desktop.contrast;
                this.renderPipeline.imageProcessing.toneMappingEnabled = desktop.toneMappingEnabled;
                
                // Restore cinematic vignette
                this.renderPipeline.imageProcessing.vignetteEnabled = true;
                this.renderPipeline.imageProcessing.vignetteWeight = 2.2;
                this.renderPipeline.imageProcessing.vignetteStretch = 0.4;
            }
            
            if (this.renderPipeline.bloomEnabled) {
                this.renderPipeline.bloomWeight = desktop.bloomWeight;
                this.renderPipeline.bloomThreshold = desktop.bloomThreshold;
                this.renderPipeline.bloomScale = desktop.bloomScale;
            }

            this._applyTierToPipeline();
            if (this.renderPipeline.sharpen) {
                this.renderPipeline.sharpen.colorAmount = desktop.sharpenAmount;
                this.renderPipeline.sharpen.edgeAmount = 0.35;
            }
            
            log.info('✨ Re-enabled post-processing pipeline for desktop');
        }

        // SSAO is desktop-only. Reattach the desktop camera if a visit cleared the list;
        // skip the call when it is already attached (a second attach logs a reuse error).
        if (this.ssaoPipeline) {
            try {
                VRClubCore.attachMissingPipelineCamera(
                    this.scene.postProcessRenderPipelineManager, 'ssao', this.camera);
            } catch (err) {
                log.warn('Could not reattach SSAO:', err);
            }
        }

        // Restore the heavy desktop-only realism effects.
        if (this.ssrPipeline) {
            this.ssrPipeline.isEnabled = true;
            try {
                VRClubCore.attachMissingPipelineCamera(
                    this.scene.postProcessRenderPipelineManager, 'ssr', this.camera);
            } catch (err) {
                log.warn('Could not reattach SSR:', err);
            }
        } else {
            this._createScreenSpaceReflections();
        }
        this._createMotionBlur();
        
        // Restore render scale. Below 1.0 this SUPERSAMPLES: the scene renders above
        // native resolution and is downsampled on present, which removes shader aliasing
        // that no post-process AA can reach - specular glints on the trusses, the LED
        // wall pixel grid, and the hard edges of every light beam.
        this.engine.setHardwareScalingLevel(this.getDesktopRenderScale());
        
        // The selective glow layer stays disabled on desktop too (see applyVRSettings).
        if (this.glowLayer) {
            this.glowLayer.isEnabled = false;
            this.glowLayer.intensity = desktop.glowIntensity;
        }
        
        const ambient = this.scene.getLightByName('ambient');
        if (ambient) ambient.intensity = desktop.ambientIntensity;
        
        this.scene.environmentIntensity = desktop.environmentIntensity;
        this.scene.clearColor = desktop.clearColor;
        this.scene.fogDensity = desktop.fogDensity;
        
        // Restore shadow quality for desktop (contact-hardening on capable tiers)
        this._applyShadowQuality();

        // Textures may have been downgraded for VR - restore full anisotropy.
        this._applyAnisotropicFiltering();
        
        // Restore particle system emit rates for desktop
        if (this.haze) {
            this.haze.emitRate = 80; // Full haze for desktop
            this.haze.color1.a = desktop.hazeAlpha[0];
            this.haze.color2.a = desktop.hazeAlpha[1];
        }
        if (this.mirrorBallBeams) {
            this.mirrorBallBeams.forEach(beam => {
                beam.material.alpha = 0.07;
                beam.material.emissiveIntensity = 1.35;
            });
        }
        if (this.dustMotes) {
            this.dustMotes.emitRate = this.dustMotes.getCapacity() / 10;
        }
        
        // Restore scene fog for desktop (EXP2 matches initial setup for consistent falloff)
        this.scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
        this.scene.fogDensity = desktop.fogDensity;
        log.info('🌫️ Restored scene fog and particle rates for desktop');
        try { this._syncGashouderExperienceCamera?.(this.camera); }
        catch (error) {
            log.warn('Could not continue the personal effect on desktop:', error);
            this.stopGashouderExperience?.();
            this.showErrorMessage('The simulated effect stopped because the screen could not display it.');
        }
    }

    /**
     * Pick a graphics quality tier for the current device.
     *
     * The heavy hyperrealism effects (screen-space reflections, contact-hardening
     * shadows, supersampling, motion blur) can easily cost more than the entire rest
     * of the frame on an integrated GPU, so they are gated behind this tier rather
     * than shipped unconditionally.
     *
     * Detection is deliberately conservative: anything we cannot positively identify
     * as a discrete desktop GPU falls back to 'high', and phones/tablets fall to 'balanced'.
     * Quest 3 and 3S start on Ultra; older Quest models use Balanced. No measured 3S
     * tier sustains 72 Hz, so the default is a quality preference, not a performance
     * guarantee. Stored choices always win.
     *
     * @returns {'ultra'|'high'|'balanced'}
     */
    detectGraphicsTier() {
        // 1. Explicit user override wins over any heuristic.
        try {
            const stored = localStorage.getItem('vrclub.graphicsTier');
            if (stored === 'ultra' || stored === 'high' || stored === 'balanced') {
                log.info(`🎨 Using stored graphics tier override: ${stored}`);
                return stored;
            }
        } catch (_) { /* private browsing - fall through to detection */ }

        const ua = navigator.userAgent.toLowerCase();
        // Quest 3S owners report that Ultra works well; keep lower tiers available as an opt-in.
        if (VRClubCore.isLegacyQuest(ua)) return 'balanced';
        if (VRClubCore.isQuestBrowser(ua)) return 'ultra';
        if (/android|iphone|ipad|mobile/i.test(ua)) return 'balanced';

        // 2. WebGL2 is a hard requirement for SSR; without it 'ultra' is pointless.
        const webGL2 = this.engine.webGLVersion >= 2;
        if (!webGL2) return 'balanced';

        // 3. Read the unmasked GPU string where the browser exposes it.
        let renderer = '';
        try {
            const gl = this.engine._gl;
            const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
            if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
        } catch (_) { /* extension blocked by privacy settings */ }

        const cores = navigator.hardwareConcurrency || 4;
        const memoryGB = navigator.deviceMemory || 4;

        // Known-weak integrated parts: never promote these to ultra.
        const isWeakIntegrated = /(intel).*(hd|uhd) graphics|gma|swiftshader|llvmpipe|software/.test(renderer);
        if (isWeakIntegrated) return 'balanced';

        // Discrete GPU families that comfortably absorb SSR + supersampling.
        const isDiscrete = /(rtx|geforce|radeon rx|quadro|arc a|apple m[1-9])/.test(renderer);

        if (isDiscrete && cores >= 8 && memoryGB >= 8) return 'ultra';
        if (cores >= 4) return 'high';
        return 'balanced';
    }

    /**
     * Switch graphics tier at runtime and rebuild the tier-dependent effects.
     * Persists the choice so it survives a reload.
     * @param {'ultra'|'high'|'balanced'} tier
     */
    setGraphicsTier(tier, { persist = true } = {}) {
        if (!this.qualityTiers[tier]) {
            log.warn(`⚠️ Unknown graphics tier: ${tier}`);
            return;
        }
        if (tier === this.graphicsTier) return;

        this.graphicsTier = tier;
        // Automatic quality lowers the tier for this session only: the player's own choice is what the next visit starts from.
        if (persist) { try { localStorage.setItem('vrclub.graphicsTier', tier); } catch (_) { /* ignore */ } }

        // Tear down tier-owned pipelines; they are rebuilt with the new settings.
        if (this.ssrPipeline) { this.ssrPipeline.dispose(); this.ssrPipeline = null; }
        if (this.motionBlur) { this.motionBlur.dispose(); this.motionBlur = null; }

        this._applyTierToPipeline();
        if (!this.isInVRMode) {
            this._createScreenSpaceReflections();
            this._createMotionBlur();
        }
        this._suppressUnlitSpecular();
        this._applyAnisotropicFiltering();
        this._applyShadowQuality();
        if (this.floorMesh) this.floorMesh.receiveShadows = !!this.tierSettings.floorShadows;
        this._rebuildFloorReflectionProbe();
        this._applyCrowdSize();
        if (this.venueId === 'gashouder' && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('gashoudercrowdchange'));
        }

        // Re-run the active target's settings so the quality change is visible immediately.
        if (this.isInVRMode) {
            const xrCamera = this.vrHelper?.baseExperience?.camera;
            if (xrCamera) this._applyVRQualityTier(xrCamera);
        } else {
            this.applyDesktopSettings();
        }

        this.scene.materials.forEach(material => {
            if (material.isFrozen) material.unfreeze();
            material.markAsDirty(BABYLON.Material.AllDirtyFlag);
        });

        log.info(`🎨 Graphics tier switched to: ${tier}`);
        this.showErrorMessage(`Graphics quality: ${tier.toUpperCase()}`);
    }

    _applyVRQualityTier() {
        const tier = this.tierSettings;
        const vr = this.vrSettings.vr;
        const gashouderQuest = this.venueId === 'gashouder' && this.isQuestBrowser;
        if (this.renderPipeline) {
            this.renderPipeline.bloomKernel = gashouderQuest ? Math.min(32, tier.vrBloomKernel) : tier.vrBloomKernel;
            this.renderPipeline.bloomScale = gashouderQuest ? Math.min(0.25, vr.bloomScale) : vr.bloomScale;
            this.renderPipeline.samples = VRClubCore.resolveVRMsaaSamples(
                tier.vrMsaaSamples || vr.msaaSamples,
                this.engine.getCaps().maxMSAASamples,
                Boolean(this.xrMultiviewProbe && this.xrMultiviewProbe.enabled));
        }
        this._applyVRTextureAnisotropy();
        if (this.haze) this.haze.emitRate = tier.vrHazeEmitRate;
        if (this.dustMotes) this.dustMotes.emitRate = tier.vrDustEmitRate;

        const session = this.vrHelper?.baseExperience?.sessionManager?.session;
        const targetFoveation = gashouderQuest ? Math.max(0.85, tier.vrFoveation) : tier.vrFoveation;
        const xrLayer = session?.renderState?.baseLayer;
        if (xrLayer && 'fixedFoveation' in xrLayer) xrLayer.fixedFoveation = targetFoveation;
        if (Array.isArray(session?.renderState?.layers)) {
            for (const layer of session.renderState.layers) {
                if (layer && 'fixedFoveation' in layer) layer.fixedFoveation = targetFoveation;
            }
        }
    }

    _vrTextureAnisotropy() {
        const max = this.engine.getCaps().maxAnisotropy || 1;
        return Math.min(this.isRenderExperimentEnabled('anisotropy') ? max : this.tierSettings.vrAnisotropy, max);
    }

    _applyVRTextureAnisotropy() {
        const anisotropy = this._vrTextureAnisotropy();
        this.scene.textures.forEach(texture => {
            if (!texture || texture.isCube || texture.isRenderTarget) return;
            texture.anisotropicFilteringLevel = anisotropy;
        });
    }

    /** Current tier's settings object. */
    get tierSettings() {
        return this.qualityTiers[this.graphicsTier] || this.qualityTiers.high;
    }

    static get RENDER_EXPERIMENT_KEYS() {
        return {
            precision: 'vrclub.highPrecisionShaders',
            specular: 'vrclub.proceduralSpecularAA',
            anisotropy: 'vrclub.vrMaxAnisotropy'
        };
    }

    static readRenderExperiment(name) {
        const key = VRClubCore.RENDER_EXPERIMENT_KEYS[name];
        if (!key) throw new Error(`Unknown rendering experiment: ${name}`);
        try {
            return localStorage.getItem(key) === '1';
        } catch (error) {
            log.warn(`Could not read rendering preference: ${error.message}`);
            return false;
        }
    }

    isRenderExperimentEnabled(name) {
        return VRClubCore.readRenderExperiment(name);
    }

    canUseRenderExperiment(name) {
        const caps = this.engine.getCaps();
        if (name === 'precision') return !!caps.highPrecisionShaderSupported;
        if (name === 'specular') return !!caps.standardDerivatives && typeof BABYLON.MaterialPluginBase === 'function';
        if (name === 'anisotropy') return Number.isFinite(caps.maxAnisotropy) && caps.maxAnisotropy > 1;
        throw new Error(`Unknown rendering experiment: ${name}`);
    }

    toggleRenderExperiment(name) {
        const key = VRClubCore.RENDER_EXPERIMENT_KEYS[name];
        if (!key) throw new Error(`Unknown rendering experiment: ${name}`);
        let enabled;
        try {
            enabled = localStorage.getItem(key) !== '1';
            if (enabled && !this.canUseRenderExperiment(name)) {
                this.showErrorMessage('This rendering option is not available on this device.');
                return false;
            }
            if (enabled) localStorage.setItem(key, '1');
            else localStorage.removeItem(key);
        } catch (error) {
            log.warn(`Could not save rendering preference: ${error.message}`);
            this.showErrorMessage('Could not save the rendering option on this device.');
            return false;
        }
        if (name === 'anisotropy' && this.isInVRMode) {
            try {
                this._applyVRTextureAnisotropy();
            } catch (error) {
                log.warn(`Could not apply VR texture filtering: ${error.message}`);
                this.showErrorMessage('Texture filtering was saved but could not be applied. Re-enter VR to retry.');
                return false;
            }
            this.showErrorMessage(`Maximum VR texture filtering ${enabled ? 'on' : 'off'}. It may reduce frame rate.`);
        } else {
            this.showErrorMessage('Rendering option saved. Reload the app to apply it; it may reduce frame rate.');
        }
        return true;
    }

    isVRMsaa4xEnabled() {
        return VRClubCore.readVRMsaa4x();
    }

    canUseVRMsaa4x() {
        const maxSamples = this.engine.getCaps().maxMSAASamples;
        return Number.isFinite(maxSamples) && maxSamples >= 4 && !this.xrMultiviewProbe?.enabled;
    }

    toggleVRMsaa4x() {
        let enabled;
        try {
            enabled = localStorage.getItem('vrclub.vrMsaa4x') !== '1';
            if (enabled && !this.canUseVRMsaa4x()) {
                this.showErrorMessage('4x edge smoothing is not available on this device or in multiview.');
                return false;
            }
            if (enabled) localStorage.setItem('vrclub.vrMsaa4x', '1');
            else localStorage.removeItem('vrclub.vrMsaa4x');
        } catch (error) {
            log.warn(`Could not save VR edge smoothing: ${error.message}`);
            this.showErrorMessage('Could not save VR edge smoothing on this device.');
            return false;
        }
        if (this.isInVRMode && this.renderPipeline) {
            try {
                this.renderPipeline.samples = VRClubCore.resolveVRMsaaSamples(
                    this.tierSettings.vrMsaaSamples || this.vrSettings.vr.msaaSamples,
                    this.engine.getCaps().maxMSAASamples,
                    Boolean(this.xrMultiviewProbe && this.xrMultiviewProbe.enabled));
            } catch (error) {
                log.warn(`Could not apply VR edge smoothing: ${error.message}`);
                this.showErrorMessage('Edge smoothing was saved but could not be applied. Re-enter VR to retry.');
                return false;
            }
        }
        this.showErrorMessage(enabled
            ? '4x edge smoothing on. It may reduce frame rate.'
            : '4x edge smoothing off. Your normal quality setting is restored.');
        return true;
    }

    /** The saved headset refresh-rate request in Hz, or null for Auto (whatever the headset starts the session at). */
    static readVRRefreshRate() {
        try {
            const stored = Number(localStorage.getItem('vrclub.vrRefreshRate'));
            return Number.isFinite(stored) && stored >= 24 && stored <= 240 ? Math.round(stored) : null;
        } catch (error) {
            log.warn(`Could not read the VR refresh rate: ${error.message}`);
            return null;
        }
    }

    _xrSession() {
        return this.vrHelper?.baseExperience?.sessionManager?.session || null;
    }

    /** Refresh rates the running headset session offers, ascending. Empty outside VR or when it does not say. */
    vrSupportedRefreshRates() {
        const rates = this._xrSession()?.supportedFrameRates;
        if (!rates) return [];
        return [...new Set(Array.from(rates).filter(Number.isFinite).map(Math.round))].sort((a, b) => a - b);
    }

    currentVRRefreshRate() {
        const rate = this._xrSession()?.frameRate;
        return Number.isFinite(rate) ? Math.round(rate) : null;
    }

    /** Only while in a session that can change rate and offers a choice. Not tied to the graphics tier. */
    canUseVRRefreshRate() {
        const session = this._xrSession();
        return !!this.isInVRMode && !!session && typeof session.updateTargetFrameRate === 'function' &&
            this.vrSupportedRefreshRates().length > 1;
    }

    /** Auto, then each rate the headset offers, then Auto again. The choice is saved and requested at once. */
    cycleVRRefreshRate() {
        if (!this.canUseVRRefreshRate()) {
            this.showErrorMessage('This headset does not offer a choice of refresh rate.');
            return false;
        }
        const options = [null, ...this.vrSupportedRefreshRates()];
        const next = options[(options.indexOf(VRClubCore.readVRRefreshRate()) + 1) % options.length];
        try {
            if (next == null) localStorage.removeItem('vrclub.vrRefreshRate');
            else localStorage.setItem('vrclub.vrRefreshRate', String(next));
        } catch (error) {
            log.warn(`Could not save the VR refresh rate: ${error.message}`);
            this.showErrorMessage('Could not save the refresh rate on this device.');
            return false;
        }
        this._applyVRRefreshRate({ announce: true });
        return true;
    }

    /**
     * Ask the headset for the saved refresh rate. It is a request: the headset may refuse it or run a different rate,
     * so the result is read back from the session. Auto returns to the rate the session started at. Calls are chained,
     * so quick taps cannot overlap two requests.
     */
    _applyVRRefreshRate({ announce = false } = {}) {
        const session = this._xrSession();
        if (!session || typeof session.updateTargetFrameRate !== 'function') return Promise.resolve(false);
        if (this._vrBaseRefreshSession !== session) {
            this._vrBaseRefreshSession = session;
            this._vrBaseRefreshRate = this.currentVRRefreshRate();
        }
        const run = async () => {
            if (this._xrSession() !== session) return false;
            const saved = VRClubCore.readVRRefreshRate();
            const defaultAutoRate = this.venueId === 'gashouder' && this.isQuestBrowser &&
                this.vrSupportedRefreshRates().includes(72)
                ? 72
                : this._vrBaseRefreshRate;
            const wanted = saved != null && this.vrSupportedRefreshRates().includes(saved) ? saved : defaultAutoRate;
            if (!Number.isFinite(wanted)) return false;
            if (this.currentVRRefreshRate() !== wanted) {
                try {
                    await session.updateTargetFrameRate(wanted);
                } catch (error) {
                    log.warn(`The headset did not accept ${wanted} Hz: ${error && error.message}`);
                    if (announce) this.showErrorMessage(`The headset did not accept ${wanted} Hz.`);
                    this._refreshVRQuickMenu?.();
                    return false;
                }
            }
            const actual = this.currentVRRefreshRate();
            if (announce) {
                this.showErrorMessage(saved == null ? `Refresh rate: Auto (${actual} Hz).`
                    : actual === saved ? `Refresh rate ${actual} Hz.`
                        : `Requested ${saved} Hz; the headset is using ${actual} Hz.`);
            }
            this._refreshVRQuickMenu?.();
            return true;
        };
        this._vrRefreshChain = (this._vrRefreshChain || Promise.resolve()).then(run, run);
        return this._vrRefreshChain;
    }

    getDesktopRenderScale() {
        return this.isQuestBrowser ? 1.0 : this.tierSettings.renderScale;
    }

    _reportInitProgress(progress, stage) {
        const value = Math.max(this._initProgress || 0, Math.min(1, progress));
        this._initProgress = value;
        const percent = Math.round(value * 100);
        const bar = document.getElementById('splashProgressBar');
        const root = bar && bar.parentElement;
        const label = document.getElementById('splashLoadingStage');
        if (bar) bar.style.width = `${percent}%`;
        if (root) root.setAttribute('aria-valuenow', String(percent));
        if (label) label.textContent = stage;
    }

    /**
     * Record a structured diagnostic event in the circular telemetry buffer.
     * @param {string} category Category identifier (e.g. 'audio', 'xr', 'render', 'error')
     * @param {string} message Human-readable message
     * @param {any} [data] Optional auxiliary data payload
     */
    recordDiagnostic(category, message, data = null) {
        if (!this.diagnosticsBuffer) this.diagnosticsBuffer = [];
        const entry = {
            timestamp: Date.now(),
            time: Number((performance.now() / 1000).toFixed(2)),
            category,
            message,
            data
        };
        this.diagnosticsBuffer.push(entry);
        if (this.diagnosticsBuffer.length > (this.maxDiagnosticsEntries || 100)) {
            this.diagnosticsBuffer.shift();
        }
    }

    /**
     * Frame timing and render-load counters for a measurement scenario. `resetFrameStats()` starts a window,
     * `getPerformanceReport()` reads it. Frame/update/submit times are measured (see js/frameStats.js); GPU time is NOT
     * measurable from the page, so none is reported. Counters come from the engine for the last rendered frame.
     */
    resetFrameStats() {
        if (this._frameStats) this._frameStats.reset();
    }

    /** The frame budget the player is judged against: the headset's refresh rate in VR (72 Hz if it does not say), 60 Hz on desktop. */
    frameBudgetMs() {
        const session = this.vrHelper && this.vrHelper.baseExperience && this.vrHelper.baseExperience.sessionManager
            && this.vrHelper.baseExperience.sessionManager.session;
        const hz = this.isInVRMode ? (session && session.frameRate) || 72 : 60;
        return 1000 / hz;
    }

    getPerformanceReport() {
        const scene = this.scene, engine = this.engine;
        const memory = typeof performance !== 'undefined' ? performance.memory : null;
        let enabledLights = 0;
        if (scene) for (const light of scene.lights) if (light.isEnabled()) enabledLights++;
        return {
            mode: this.isInVRMode ? 'xr' : 'desktop',
            tier: this.graphicsTier,
            refreshHz: this.isInVRMode ? this.currentVRRefreshRate() : null,
            requestedRefreshHz: VRClubCore.readVRRefreshRate(),
            time: this._frameStats ? this._frameStats.summary(this.frameBudgetMs()) : null,
            drawCalls: this.drawCallsPerFrame || 0,
            activeMeshes: scene ? scene.getActiveMeshes().length : 0,
            activeTriangles: scene ? Math.round(scene.getActiveIndices() / 3) : 0,
            activeBones: scene ? scene.getActiveBones() : 0,
            enabledLights,
            renderTargets: scene && scene.customRenderTargets ? scene.customRenderTargets.length : 0,
            particleSystems: scene ? scene.particleSystems.length : 0,
            // Chromium only; coarse. A rising value over a steady scenario indicates allocation pressure.
            jsHeapMB: memory ? Math.round(memory.usedJSHeapSize / 104857.6) / 10 : null,
            engineFps: engine ? Math.round(engine.getFps()) : 0
        };
    }

    /**
     * Export complete runtime diagnostics snapshot.
     */
    getDiagnostics() {
        return {
            timestamp: new Date().toISOString(),
            tier: this.graphicsTier,
            isInVR: this.isInVRMode,
            fps: this.fps || 0,
            drawCalls: this.drawCallsPerFrame || 0,
            meshes: this.scene ? this.scene.meshes.length : 0,
            activeMeshes: this.scene ? this.scene.getActiveMeshes().length : 0,
            materials: this.scene ? this.scene.materials.length : 0,
            audioState: this.audioContext ? this.audioContext.state : 'none',
            safeMode: this.photosensitiveSafeMode,
            multiplayer: this.avatarManager?.getDiagnostics() || null,
            recentLogs: this.diagnosticsBuffer ? this.diagnosticsBuffer.slice(-25) : []
        };
    }

    detectMaxLights() {
        // Detect device type and GPU capabilities
        const ua = navigator.userAgent.toLowerCase();
        const isQuest = ua.includes('quest') || ua.includes('oculus');
        const isMobile = /android|iphone|ipad|mobile/i.test(ua);
        
        // PBR materials use many uniform buffers, so we need to limit lights
        // to avoid exceeding GL_MAX_VERTEX_UNIFORM_BUFFERS
        // With loaded 3D models (which have their own PBR materials), we need even lower limits
        // CRITICAL: With mirror ball system, we need ultra-conservative limits
        if (isQuest) {
            log.info('🥽 Quest VR headset detected - using optimized light count');
            return 4; // Quest 3S - reduced from 6 for mirror ball compatibility
        } else if (isMobile) {
            log.info('📱 Mobile device detected - using reduced light count');
            return 3; // Mobile devices - ultra-conservative for PBR + 3D models
        } else {
            log.info('💻 Desktop/laptop detected - using safe light count for PBR materials');
            return 3; // Ultra-safe limit for PBR materials + loaded 3D models + mirror ball (reduced from 4)
        }
    }

    static configureXRMultiviewProbe(engine, search = '') {
        const requested = new URLSearchParams(search).get('xrMultiview') === 'ovr';
        if (!requested) return { requested: false, enabled: false, reason: null };

        const caps = engine && typeof engine.getCaps === 'function' ? engine.getCaps() : null;
        if (!caps || !caps.multiview) {
            return { requested: true, enabled: false, reason: 'OVR_multiview2 is unavailable' };
        }

        const originalOculusMultiview = caps.oculusMultiview || null;
        if (originalOculusMultiview) caps.oculusMultiview = null;
        return {
            requested: true,
            enabled: true,
            reason: null,
            extension: 'OVR_multiview2',
            originalOculusMultiview
        };
    }

    /**
     * Headset pipeline samples: stored override or tier default, capped by the GPU.
     * The opt-in standard multiview probe bypasses multisampling.
     */
    static readVRMsaa4x() {
        try {
            return localStorage.getItem('vrclub.vrMsaa4x') === '1';
        } catch (error) {
            log.warn(`Could not read VR edge smoothing: ${error.message}`);
            return false;
        }
    }

    static resolveVRMsaaSamples(configured, maxSupported, forceSingleSample = false) {
        if (forceSingleSample) return 1;
        let stored = NaN;
        try { stored = parseInt(localStorage.getItem('vrclub.vrMsaa'), 10); } catch (_) { /* private browsing */ }
        const wanted = VRClubCore.readVRMsaa4x() ? 4 : [1, 2, 4].includes(stored) ? stored : configured;
        const cap = Number.isFinite(maxSupported) ? maxSupported : 1;
        let samples = 1;
        for (const candidate of [2, 4]) if (candidate <= wanted && candidate <= cap) samples = candidate;
        return samples;
    }

    /**
     * Detach `camera` from a named post-process pipeline only when it is actually in that
     * pipeline's camera list. Forwarding a camera that is not attached is not a no-op:
     * PostProcessRenderPipeline._detachCameras splices `indexOf`, and -1 deletes the last camera.
     * Returns whether a detach was forwarded.
     */
    static detachPipelineCamera(manager, name, camera) {
        const pipeline = manager && manager._renderPipelines && manager._renderPipelines[name];
        const cameras = pipeline && pipeline._cameras;
        if (!camera || !cameras || cameras.indexOf(camera) < 0) return false;
        manager.detachCamerasFromRenderPipeline(name, camera);
        return true;
    }

    /**
     * Attach `camera` when a pipeline exists and does not already include it.
     * A second attach of a non-reusable pass logs a reuse error and must not be sent.
     * Returns whether an attach was forwarded.
     */
    static attachMissingPipelineCamera(manager, name, camera) {
        const pipeline = manager && manager._renderPipelines && manager._renderPipelines[name];
        const cameras = pipeline && pipeline._cameras;
        if (!pipeline || !camera || (cameras && cameras.indexOf(camera) !== -1)) return false;
        manager.attachCamerasToRenderPipeline(name, camera);
        return true;
    }

    static resolveVRComfortMode() {
        try { return localStorage.getItem('vrclub.vrComfort') === '1'; } catch (_) { return false; }
    }

    /** Automatic quality is off for new visitors; only a stored '1' enables it. */
    static resolveAutoQuality(storage) {
        try { return (storage || localStorage).getItem('vrclub.autoQuality') === '1'; } catch (_) { return false; }
    }

    /**
     * Quest 1, Quest 2 or Quest Pro, from the model token in the browser's user agent ("...; Quest 2) ..."; a Quest 1 says only
     * "Quest"). A Quest 3 / 3S, an unknown model or any other browser is not legacy. Pure, so it is tested without a headset.
     */
    static isLegacyQuest(userAgent) {
        const match = /\bquest(?:\s+([a-z0-9]+))?\s*[;)]/i.exec(String(userAgent || ''));
        if (!match) return false;
        const model = (match[1] || '').toLowerCase();
        return model === '' || model === '2' || model === 'pro';
    }

    static isQuestBrowser(userAgent) {
        return /quest|oculus/i.test(String(userAgent || ''));
    }

    /** Seated mode is off for new visitors; only a stored '1' enables it. */
    static resolveSeatedMode(storage) {
        try { return (storage || localStorage).getItem('vrclub.seatedMode') === '1'; } catch (_) { return false; }
    }

    /** The player's remembered standing eye height in metres, or null when none has been measured. */
    static resolvePlayerEyeHeight(storage) {
        try {
            const raw = (storage || localStorage).getItem('vrclub.playerEyeHeight');
            const value = raw == null ? NaN : Number(raw);
            const range = window.PlayerHeight;
            return Number.isFinite(value) && range && value >= range.MIN_EYE && value <= range.MAX_EYE ? value : null;
        } catch (_) { return null; }
    }

    static isGashouderDemoRequested(search = window.location.search) {
        const params = new URLSearchParams(search);
        return params.get('demo') === 'gashouder' && !params.has('room') && !params.has('event') &&
            params.get('immersive') !== '1';
    }

    /** The groups of characters a visitor can send home, in the order the two control surfaces list them. */
    static get PEOPLE_CATEGORIES() { return ['dancers', 'bystanders', 'dj']; }

    /** The groups a request names: one of them, or all three for 'all' (and for no name at all). */
    static peopleCategories(category) {
        return (!category || category === 'all') ? VRClubCore.PEOPLE_CATEGORIES
            : VRClubCore.PEOPLE_CATEGORIES.includes(category) ? [category] : [];
    }

    /**
     * One resolver for the constructor and the control surfaces. `vrclub.hiddenPeople` is a comma-separated list
     * of the groups that are HIDDEN, so nothing stored — or storage that cannot be read — means a full club.
     */
    static resolvePeopleVisibility(storage) {
        const visibility = {};
        for (const name of VRClubCore.PEOPLE_CATEGORIES) visibility[name] = true;
        let stored = '';
        try {
            stored = (storage || localStorage).getItem('vrclub.hiddenPeople') || '';
        } catch (_) { return visibility; }   // private browsing: everyone is here
        for (const name of String(stored).split(',')) {
            const key = name.trim();
            if (Object.prototype.hasOwnProperty.call(visibility, key)) visibility[key] = false;
        }
        return visibility;
    }

    /**
     * What happens to the lights after a guest changes something by hand (a colour, a toggle, a show section):
     *   'resume'  the automatic show takes over again after `delay` seconds without a touch (the old fixed 60 s);
     *   'keep'    nothing is ever taken back, until AUTO SHOW is pressed;
     *   'shuffle' everything is kept but the colour keeps changing, to a new random one every `shuffle` seconds.
     * One resolver for the constructor and the control surfaces; anything unreadable or out of range falls back to
     * the old behaviour, so a damaged value can never strand the lights in a mode nobody chose.
     */
    static resolveLightHold(storage) {
        const hold = { mode: 'resume', delay: 60, shuffle: 15 };
        let raw = null;
        try {
            raw = (storage || localStorage).getItem('vrclub.lightHold');
        } catch (_) { return hold; }   // private browsing
        if (!raw) return hold;
        let data = null;
        try { data = JSON.parse(raw); } catch (_) { return hold; }
        if (!data || typeof data !== 'object') return hold;
        if (VRClubCore.LIGHT_HOLD_MODES.includes(data.mode)) hold.mode = data.mode;
        if (VRClubCore.LIGHT_HOLD_DELAYS.includes(data.delay)) hold.delay = data.delay;
        if (VRClubCore.LIGHT_SHUFFLE_SECONDS.includes(data.shuffle)) hold.shuffle = data.shuffle;
        return hold;
    }

    static get LIGHT_HOLD_MODES() { return ['resume', 'keep', 'shuffle']; }
    /** Seconds without a touch before the automatic show returns (mode 'resume'). */
    static get LIGHT_HOLD_DELAYS() { return [15, 30, 60, 120, 300, 600]; }
    /** Seconds between random colours (mode 'shuffle'). */
    static get LIGHT_SHUFFLE_SECONDS() { return [5, 10, 15, 30, 60]; }

    /**
     * One resolver for the splash and the constructor. Safe Mode is OFF unless the guest has
     * explicitly turned it on: a stored '1' wins, a stored '0' is off, and with nothing stored it
     * is off. It is deliberately NOT inferred from prefers-reduced-motion (a product decision:
     * the show's strobes are part of the design). The warning and the opt-in remain on the splash
     * before anything renders.
     */
    static resolvePhotosensitiveSafeMode() {
        try {
            return localStorage.getItem('vrclub.safeMode') === '1';
        } catch (_) { /* private browsing */ }
        return false;
    }

    /**
     * The room-wide permission gate for every abrupt flash source.
     * Sources may request a stricter gap, but never a looser one.
     */
    _tryClubFlash(time, source, requestedGap) {
        const governor = this.flashGovernor || (this.flashGovernor = {
            minGap: 0.34,
            lastFlashAt: -Infinity,
            lastSource: null,
            count: 0
        });
        if (this.photosensitiveSafeMode || !Number.isFinite(time)) return false;
        if (time < governor.lastFlashAt) governor.lastFlashAt = -Infinity;
        const gap = Math.max(governor.minGap, Number.isFinite(requestedGap) ? requestedGap : 0);
        if (time - governor.lastFlashAt < gap) return false;
        governor.lastFlashAt = time;
        governor.lastSource = source || 'unknown';
        governor.count++;
        return true;
    }

}
window.VRClubCore = VRClubCore;
