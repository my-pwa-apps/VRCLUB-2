'use strict';
/**
 * ShowDirector — "NOCTURNE"
 * =========================
 * A beat-locked, phrase-aware cue engine that conducts the club's rig the way a
 * lighting designer programmes a festival console: composed LOOKS, arranged into
 * MOVEMENTS, punctuated by choreographed SET-PIECES, with every change landing on
 * a musical boundary.
 *
 *
 * WHY THIS EXISTS
 * ---------------
 * The rig was already excellent — 6 moving heads, 3 multi-beam lasers, 4 strobes,
 * a 210-panel LED wall, a 150-spot mirror ball, haze. What was missing was a SHOW.
 * Three independent processes were each writing the same state variables:
 *
 *   1. The legacy 12-phase cycler (club_hyperrealistic.js) — a WALL-CLOCK timer
 *      firing every 4–20 randomised seconds.
 *   2. VJDirector's scene machine — an audio-ENERGY threshold crossing.
 *   3. updateLEDWall()'s own pattern advance — its own private beat counter.
 *
 * They overwrote each other, and none of them was locked to musical structure.
 * The result reads as busy but arbitrary. An audience perceives a light show as
 * *designed* for exactly two reasons: changes land on musical boundaries, and the
 * show sets up expectation before it pays it off. Neither was possible before.
 *
 * ShowDirector becomes the single source of truth for the rig and supplies both.
 *
 *
 * DESIGN PRINCIPLES
 * -----------------
 * 1. MUSICAL TIME ONLY. Cues advance on bars (4 beats) and phrases (16 beats),
 *    never on wall-clock seconds. The beat grid comes from VJDirector's existing
 *    spectral-flux tracker — one beat authority, no competing clocks.
 *
 * 2. CONTRAST IS THE CURRENCY. Darkness is a designed element, not an absence of
 *    one. Several looks here are deliberately near-empty; they exist so the look
 *    that follows can land. A rig at 100% for six minutes reads as flat.
 *
 * 3. ANTICIPATION, THEN RELEASE. The show knows what is coming, so it can build
 *    into it. THE COUNTDOWN set-piece exists purely to make the drop land.
 *
 * 4. EVOLVE WITHIN A CUE. Static states feel like slideshows. Cues can ramp a
 *    parameter across their whole span (`spotSpeed: [0.5, 2.0]`), so the room is
 *    always subtly accelerating or relaxing.
 *
 * 5. ONE IDEA AT A TIME. Keep competing aerial effects separate so each look remains legible.
 *
 *
 * WHAT IT WRITES
 * --------------
 * Only pre-existing state vars on the VRClub instance (the same ones the VJ
 * buttons drive), so no subsystem needs to know this file exists:
 *   lightsActive, lasersActive, strobesActive, mirrorBallActive, mirrorBallRaysActive,
 *   smokeActive, ledWallActive, spotlightPattern, spotlightMode, spotlightSpeed,
 *   laserSpeed, ledPattern,
 *   ledWallSpeed, mirrorBallSpeed, strobeSpeed, fogIntensity,
 *   laserSheetOrigin, laserSheetMotion, masterIntensity
 * plus vjDirector.paletteMode, so the director's HSV palette engine stays in
 * charge of actual hue selection — this class only tells it which harmony to use.
 *
 * No new GPU lights (Quest sits near the PBR uniform-buffer ceiling) and no
 * per-frame allocation: every look is a frozen literal built once at construction.
 */
class ShowDirector {

    // Musical grid constants.
    static BEATS_PER_BAR = 4;
    static BARS_PER_PHRASE = 4;   // 16 beats
    static BUILD_TREND_BARS = 4;
    static BUILD_TREND_MIN_RISE = 0.035;

    /** Look keys that describe the cue itself and must never be written onto the club. */
    static META_KEYS = new Set(['intensity', 'palette', 'punch', 'colorLock', 'hue', 'ledHarmony', 'ledLevel',
        'roofLevel', 'roofMode', 'smokeRegion', 'suspendedMotion', 'hueCycle', 'canopyMode', 'canopyHarmony',
        // Paradiso hall light, read by js/paradisoShow.js.
        'windowGlow', 'washColor', 'washLevel', 'fillColor', 'fillLevel', 'bulbLevel', 'parColor', 'parLevel']);
    static GASHOUDER_PROGRAMS = Object.freeze(['gashouder']);
    static NOCTURNE_PROGRAMS = Object.freeze(['nocturne', 'aesthetic']);
    static PARADISO_PROGRAMS = Object.freeze(['paradisoClassic', 'amsterdamTechno', 'houseDisco', 'trance', 'architectural']);
    static PROGRAM_LABELS = Object.freeze({
        monolith: 'GASHOUDER IMMERSION', gashouder: 'GASHOUDER',
        nocturne: 'NOCTURNE', aesthetic: 'AESTHETIC',
        paradisoClassic: 'PARADISO CLASSIC', amsterdamTechno: 'AMSTERDAM TECHNO', houseDisco: 'HOUSE & DISCO',
        trance: 'TRANCE', architectural: 'ARCHITECTURAL'
    });

    static programsForVenue(venueId) {
        if (venueId === 'paradiso') return ShowDirector.PARADISO_PROGRAMS;
        return venueId === 'gashouder' ? ShowDirector.GASHOUDER_PROGRAMS : ShowDirector.NOCTURNE_PROGRAMS;
    }

    static remoteProgram(venueId, program) {
        const programs = ShowDirector.programsForVenue(venueId);
        return programs.includes(program) ? program : programs[0];
    }
    // Names only; VJDirector.LED_HARMONIES owns the hue maths (a unit test keeps them in step).
    static LED_HARMONY_NAMES = new Set(['match', 'analogous', 'complement', 'triad', 'follow']);

    /** Kicks in a row (no more than ~1.5 beats apart) that count as "the kick is back". */
    static RELEASE_KICKS = 2;
    /** Kick-less beats (just under two bars) before a breakdown is declared. */
    static BREAKDOWN_KICKLESS_BEATS = 7;
    /** Kicks that must have played since the last breakdown/release: a groove, not an intro. */
    static GROOVE_KICKS = 32;
    /** Silence this long (ms) ends a breakdown; a one-beat gap before a drop must not. */
    static SILENCE_ENDS_BREAKDOWN_MS = 4000;

    constructor(club) {
        this.club = club;

        /** Master switch. When false the legacy cycler regains control. */
        this.enabled = true;

        /**
         * True for a guest in someone else's room. The grid, the ramps and the kick punch still run on this
         * browser's own audio, but every structural decision (movement, cue, set-piece) arrives from the host
         * through applyRemote(), so both rooms are on the same look at the same time.
         */
        this.follower = false;
        this._beatMismatch = 0;

        // --- Beat grid tracking (derived from VJDirector, never independently timed)
        this._lastBeatNumber = -1;
        this._barCounter = 0;          // Monotonic bar index
        this._beatInBar = 0;           // 0..3

        // --- Cue sequencing
        this._movement = null;         // Active movement object
        this._movementName = '';
        this._cueIndex = 0;
        this._cue = null;
        this._cueStartBar = 0;
        this._cueBarsElapsed = 0;

        // --- Set-piece state (choreography that overrides the cue list)
        this._setPiece = null;
        this._setPieceBar = 0;
        this._setPieceStartBar = 0;

        // --- Energy tracking, used only to choose the next MOVEMENT (never to
        //     change look mid-phrase; that is what made the old system twitchy).
        this._energy = 0;
        this._barsSinceMovement = 0;
        this._energyHistory = new Float32Array(ShowDirector.BUILD_TREND_BARS + 1);
        this._energyHistoryCount = 0;
        this._energyHistoryIndex = 0;

        // --- Continuous modulation
        this._blackoutBeats = 0;       // Counts down in beats
        this._flashHold = 0;           // Frames of white-out remaining
        this._intensity = 1.0;         // Smoothed master level

        // --- Hold (a section the guest picked and asked to keep; see holdLook)
        this._hold = null;

        // --- Structure reading (breakdown / release)
        this._hasAudio = false;
        this._silentSince = 0;
        this._onsetBase = 0;           // realOnsetCount at the last breakdown / release
        this._bdKey = null;
        this.musicTransition = { serial: 0, strength: 0, confirmed: false, at: -Infinity };
        this._musicSource = null;
        this._musicLastCount = null;
        this._musicAwaitReturn = false;
        this._musicQuiet = false;

        this.looks = ShowDirector._buildLooks();
        this.movements = ShowDirector._buildMovements();
        this.setPieces = ShowDirector._buildSetPieces();
        this.program = 'nocturne';
        this._validateLooks();

        // Open on ARRIVAL so the room reveals itself rather than starting at peak.
        if (club.venueId === 'gashouder') this.setProgram('gashouder');
        else if (club.venueId === 'paradiso') this.setProgram('paradisoClassic');
        else this._enterMovement('arrival');

        if (typeof log !== 'undefined') {
            log.info(`🎭 Show Director online — "${this.program.toUpperCase()}" (beat-locked cue engine)`);
        }
    }

    /**
     * True while this class owns the rig. The legacy 12-phase cycler and
     * VJDirector's auto-scene picker both check this and stand down, so there is
     * exactly one writer for the fixture state at any moment.
     */
    isDriving() {
        return this.enabled && !this.club.vjManualMode;
    }

    isGashouderProgram() {
        return ShowDirector.GASHOUDER_PROGRAMS.includes(this.program);
    }

    // Cue-owned overrides, not console settings: manual/legacy ownership never inherits them.
    get immersionLook() {
        return this.program === 'monolith' && this.isDriving() ? this.looks[this._cue?.look] : undefined;
    }

    get gashouderLook() {
        return this.program === 'gashouder' && this.isDriving() ? this.looks[this._cue?.look] : undefined;
    }

    get cuePosition() {
        const phase = (this.club.barPhase || 0) * ShowDirector.BEATS_PER_BAR;
        return this._barCounter - this._cueStartBar +
            (this._beatInBar + phase - Math.floor(phase)) / ShowDirector.BEATS_PER_BAR;
    }

    get immersionGatherGroups() {
        return this.immersionLook && this._setPiece === this.setPieces.countdown
            ? 2 + Math.min(4, this._setPieceBar) : 6;
    }

    suspendedMotion(hasAudio) {
        if (!this.immersionLook?.suspendedMotion || this._hold ||
            this.club.photosensitiveSafeMode || this._blackoutBeats > 0) return 0;
        const vj = this.club.vjDirector;
        if (vj?.showMasterIntensity === 0 || vj?.blackoutUntil > performance.now()) return 0;
        if (this.follower ? this._remoteSuspensionOff : !hasAudio || this.suspensionOff()) return 0;
        const bars = this.cuePosition;
        // Ease in over one beat and out over the final two; never extend through a held cue.
        return Math.max(0, Math.min(1, bars * 4, (this._cue.bars - bars) * 2));
    }

    suspensionOff() {
        const audio = this.club.audioElement;
        const network = this.club._networkMusic;
        return this.isHeld() || network !== this._suspensionNetwork ||
            (!network && (audio?.paused || audio?.seeking || (audio?.src || '') !== this._suspensionSource));
    }

    setProgram(program) {
        if (!Object.hasOwn(ShowDirector.PROGRAM_LABELS, program)) throw new TypeError('Unknown light show.');
        if (program === this.program) return;
        this.program = program;
        this._aestheticImmersionPass = 0;
        this._aestheticImmersionHue = null;
        this._gashouderHuePass = 0;
        this._gashouderCueHue = null;
        this.looks = ShowDirector._buildLooks();
        this.movements = ShowDirector._buildMovements();
        this.setPieces = ShowDirector._buildSetPieces();
        if (program === 'aesthetic') {
            const base = {
                intensity: 0.75, punch: 0.12, palette: 'analogous', colorLock: true,
                lightsActive: false, lasersActive: false, laserSheetActive: false,
                strobesActive: false, spotStrobeActive: false, mirrorBallActive: false,
                mirrorBallRaysActive: false, smokeActive: true, fogIntensity: 1.4,
                fogImmersion: 0, ledWallActive: true, ledPattern: 5, ledLevel: 0.35,
                ledMonochrome: false, spotlightMode: 3, spotlightPattern: 1, spotlightSpeed: 0.5,
                laserSpeed: 0.4, ledWallSpeed: 0.35, mirrorBallSpeed: 0.3
            };
            const looks = {
                aestheticStill: { hue: 0.58, lightsActive: true },
                aestheticRows: { hue: 0.08, lightsActive: true, spotSequence: 2, spotSequenceRate: 1,
                    ledPattern: 19, ledLevel: 0.55 },
                aestheticFill: { hue: 0.76, lightsActive: true, spotSequence: 4, spotSequenceRate: 1,
                    spotPrismActive: true },
                aestheticSweepRows: { hue: 0.46, lightsActive: true, spotlightMode: 1, spotlightPattern: 2,
                    spotlightSpeed: 0.5, spotSequence: 2, spotSequenceRate: 1, spotPrismActive: true,
                    ledPattern: 19, ledLevel: 0.5 },
                aestheticSweepFill: { hue: 0.76, lightsActive: true, spotlightMode: 1, spotlightPattern: 2,
                    spotlightSpeed: 1, spotSequence: 4, spotSequenceRate: 1, ledPattern: 19, ledLevel: 0.55 },
                aestheticSheet: { hue: 0.46, laserSheetActive: true, laserSheetOrigin: 'both',
                    laserSheetMotion: 'lateral', laserSpeed: [0.25, 0.65], lightsActive: true,
                    fogIntensity: 2, fogImmersion: 1, fogBurstMode: 'auto', ledLevel: 0.55 },
                aestheticCanopy: { hue: 0.36, laserCanopyActive: true, canopyMode: 1,
                    laserSpeed: [0.35, 0.72], lightsActive: true,
                    fogIntensity: 2, fogImmersion: 0.85, fogBurstMode: 'auto', ledLevel: 0.45 },
                aestheticPeak: { hue: 0.9, intensity: 1, punch: 0.25, lightsActive: true,
                    spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 1, spotPrismActive: true,
                    ledPattern: 19, ledLevel: 0.9, lasersActive: true, strobesActive: true,
                    strobeSync: 'bar', strobePattern: 'chase', fogIntensity: 2, fogImmersion: 1, fogBurstMode: 'auto' },
                aestheticFade: { hue: 0.08, intensity: 0.65, lightsActive: true, ledLevel: 0.6, fogIntensity: 1 }
            };
            for (const [name, look] of Object.entries(looks)) this.looks[name] = Object.freeze({ ...base, ...look });
            this.looks.silence = Object.freeze({ ...this.looks.aestheticSheet, laserSheetActive: false });
            this.looks.bdFall = Object.freeze({ ...this.looks.silence, hue: 0.64 });
            this.setPieces.cutToBlack = {
                title: 'SMOKE FILL',
                bars: 2,
                onStart(show) {
                    show._blackoutBeats = 0;
                    show._applyCue({ look: 'silence', bars: 2 });
                },
                onBar() {}
            };
            const phrases = {
                arrival: [['aestheticStill', 24], ['aestheticSheet', 16]],
                pulse: [['aestheticRows', 24], ['aestheticFill', 24], ['aestheticCanopy', 16], ['aestheticSweepRows', 16], ['aestheticStill', 16], ['aestheticSheet', 16]],
                ascent: [['aestheticFill', 16], ['aestheticSweepFill', 16], ['aestheticCanopy', 16], ['aestheticRows', 16], ['aestheticSheet', 16]],
                ignition: [['aestheticPeak', 8], ['aestheticRows', 16], ['aestheticCanopy', 16], ['aestheticSweepRows', 16], ['aestheticFill', 16], ['aestheticSheet', 16]],
                afterglow: [['aestheticSheet', 16], ['aestheticCanopy', 16], ['aestheticFade', 32]]
            };
            for (const [name, cues] of Object.entries(phrases)) {
                this.movements[name] = { ...this.movements[name], cues: cues.map(([look, bars]) => ({ look, bars })) };
            }
            // Track-structure set-pieces reuse their proven timing, but keep this program's colour unity.
            for (const [name, look] of Object.entries(this.looks)) {
                this.looks[name] = Object.freeze({ ...look, colorLock: true, ledHarmony: 'match',
                    ledMulti: false, ledMonochrome: false,
                    ledPattern: name.startsWith('aesthetic') ? look.ledPattern : 5,
                    spotlightPattern: name.startsWith('aesthetic') ? look.spotlightPattern : 1,
                    hue: look.hue ?? 0.58 });
            }
        }
        if (program === 'gashouder') {
            const base = {
                intensity: 0.90, punch: 0.24, palette: 'analogous', colorLock: false,
                ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, spotStrobeActive: false, spotPrismActive: false,
                mirrorBallActive: false, mirrorBallRaysActive: false,
                smokeActive: true, fogIntensity: 1.35,
                fogImmersion: 0.25, fogBurstMode: 'auto', smokeRegion: 'all', ledWallActive: true,
                ledPattern: 1, ledLevel: 0.85, ledMonochrome: false,
                ledMulti: false, spotlightMode: 1, spotlightPattern: 2,
                spotSequence: 0, spotSequenceRate: 1,
                spotlightSpeed: 0.85, laserSpeed: 0.75, ledWallSpeed: 0.8,
                gashouderCeilingMode: 1, roofLevel: 0.42
            };
            const looks = {
                // Ordinary phrases leave brightness and flashing headroom for confirmed returns.
                gashouderReveal: {
                    hue: 0.57, intensity: [0.46, 0.62], punch: 0.12,
                    ledPattern: 11, ledLevel: 0.45, ledHarmony: 'analogous',
                    spotlightPattern: 1, spotlightSpeed: 0.55,
                    roofLevel: [0.32, 0.52],
                    fogIntensity: [0.55, 0.9], fogImmersion: 0, fogBurstMode: 'continuous',
                    gashouderCeilingMode: 0
                },
                gashouderOrbit: {
                    hue: 0.50, hueCycle: true, intensity: 0.62, punch: 0.18,
                    ledPattern: 10, ledLevel: 0.50, ledHarmony: 'analogous',
                    spotlightPattern: 5, spotSequence: 2, spotSequenceRate: 1, spotlightSpeed: 0.95,
                    lasersActive: false, laserSpeed: 0.7,
                    roofLevel: 0.45, smokeRegion: 'ring',
                    fogIntensity: 1.1, fogImmersion: 0.1, fogBurstMode: 'continuous', gashouderCeilingMode: 2
                },
                gashouderSweep: {
                    hue: 0.80, intensity: 0.64, punch: 0.16,
                    ledPattern: 6, ledLevel: 0.46, ledHarmony: 'analogous',
                    lightsActive: false, spotlightPattern: 3, spotlightSpeed: 0.65,
                    laserSheetActive: true, laserSheetOrigin: 'both', laserSheetMotion: 'lateral',
                    roofLevel: 0.38, smokeRegion: 'stage',
                    fogIntensity: [1.1, 1.5], fogImmersion: [0.2, 0.45], gashouderCeilingMode: 4
                },
                gashouderVeil: {
                    hue: 0.11, hueCycle: true, colorLock: true, intensity: 0.64, punch: 0.14,
                    ledPattern: 14, ledLevel: 0.42, ledHarmony: 'match',
                    lightsActive: true, spotlightPattern: 1, spotlightSpeed: 0.45,
                    spotHead1Enabled: false, spotHead2Enabled: false, spotHead4Enabled: false, spotHead5Enabled: false,
                    laserSheetActive: true, laserSheetOrigin: 'both', laserSheetMotion: 'vertical',
                    laserSpeed: 0.65, roofLevel: [0.42, 0.60], smokeRegion: 'stage',
                    fogIntensity: 1.25, fogImmersion: 0.25, fogBurstMode: 'continuous', gashouderCeilingMode: 3
                },
                gashouderLift: {
                    hue: 0.06, hueCycle: true, palette: 'triad', intensity: [0.60, 0.76], punch: 0.23,
                    ledPattern: 9, ledMulti: true, ledLevel: 0.60, ledHarmony: 'triad',
                    spotlightPattern: 6, spotSequence: 6, spotSequenceRate: 1, spotlightSpeed: [0.65, 1.0],
                    lasersActive: false, laserSpeed: [0.65, 1.0],
                    roofLevel: [0.45, 0.65], smokeRegion: 'all', fogBurstMode: 'auto',
                    fogIntensity: [1.25, 1.65], fogImmersion: [0.25, 0.55], gashouderCeilingMode: 3
                },
                // Reserved for a one-bar strong return, never an ordinary movement cue.
                gashouderPeak: {
                    hue: 0.95, intensity: 1.0, punch: 0.36, palette: 'complementary',
                    ledPattern: 19, ledLevel: 1.0, ledMulti: true, ledHarmony: 'complement',
                    spotlightPattern: 7, spotlightMode: 0,
                    spotSequence: 0, spotlightSpeed: 1.3,
                    lasersActive: true, laserSpeed: 1.25,
                    laserSheetActive: false,
                    roofLevel: 0.85,
                    fogIntensity: 1.85, fogImmersion: 0.8, gashouderCeilingMode: 4
                },
                gashouderCathedral: {
                    hue: 0.62, colorLock: true, intensity: 0.60, punch: 0.14, palette: 'analogous',
                    ledPattern: 12, ledLevel: 0.25, ledHarmony: 'match',
                    lightsActive: false, spotlightPattern: 2, spotlightSpeed: 0.75,
                    lasersActive: false, laserSpeed: 0.65,
                    mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.4,
                    roofLevel: 0.32, smokeRegion: 'ring',
                    fogIntensity: 1.05, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 1
                },
                gashouderStarfield: {
                    hue: 0.54, hueCycle: true, colorLock: true, intensity: 0.58, punch: 0.12,
                    ledPattern: 1, ledLevel: 0.30, ledHarmony: 'match',
                    lightsActive: false, spotlightPattern: 1, spotlightSpeed: 0.45,
                    mirrorBallActive: true, mirrorBallRaysActive: false, mirrorBallSpeed: 0.32,
                    roofLevel: 0.42, smokeRegion: 'ring',
                    fogIntensity: 0.85, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderChase: {
                    hue: 0.34, intensity: 0.62, punch: 0.18,
                    ledPattern: 2, ledLevel: 0.44, ledHarmony: 'match',
                    spotlightPattern: 2, spotSequence: 1,
                    spotlightSpeed: 0.7, roofLevel: 0.42, smokeRegion: 'stage',
                    fogIntensity: [1.05, 1.35], fogImmersion: [0.05, 0.22],
                    fogBurstMode: 'continuous', gashouderCeilingMode: 1
                },
                gashouderDialogue: {
                    hue: 0.58, hueCycle: true, palette: 'triad', intensity: 0.64, punch: 0.18,
                    ledPattern: 7, ledMulti: true, ledLevel: 0.46, ledHarmony: 'triad',
                    spotlightPattern: 5, spotSequence: 0, spotlightSpeed: 0.8,
                    spotHead0Color: 8, spotHead3Color: 8, spotHead0Motion: 2, spotHead3Motion: 2,
                    spotHead1Color: 6, spotHead4Color: 6, spotHead1Motion: 4, spotHead4Motion: 4,
                    roofLevel: 0.46, smokeRegion: 'ring',
                    fogIntensity: 1.05, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 2
                },
                gashouderCrown: {
                    hue: 0.57, intensity: 0.64, punch: 0.16,
                    ledPattern: 2, ledLevel: 0.48, ledMonochrome: true,
                    spotlightPattern: 3, spotSequence: 0, spotlightSpeed: 0.6,
                    spotHead0Color: 8, spotHead1Color: 8, spotHead2Color: 8,
                    spotHead3Color: 8, spotHead4Color: 8, spotHead5Color: 8,
                    spotHead0Motion: 2, spotHead2Motion: 2, spotHead4Motion: 2,
                    roofLevel: 0.48, smokeRegion: 'ring',
                    fogIntensity: 0.75, fogImmersion: 0, fogBurstMode: 'continuous',
                    gashouderCeilingMode: 4
                },
                gashouderColumns: {
                    hue: 0.12, palette: 'complementary', intensity: 0.64, punch: 0.18,
                    ledPattern: 0, ledMulti: true, ledLevel: 0.48, ledHarmony: 'complement',
                    spotlightPattern: 1, spotSequence: 5, spotSequenceRate: 4,
                    spotlightSpeed: 0.55, roofLevel: 0.42, smokeRegion: 'all',
                    fogIntensity: 1.1, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 3
                },
                gashouderSplit: {
                    hue: 0.88, hueCycle: true, palette: 'complementary', intensity: 0.66, punch: 0.20,
                    ledPattern: 8, ledMulti: true, ledLevel: 0.48, ledHarmony: 'complement',
                    spotlightPattern: 3, spotSequence: 3, spotSequenceRate: 2,
                    spotlightSpeed: 0.72, roofLevel: 0.46, smokeRegion: 'all',
                    fogIntensity: 1.2, fogImmersion: 0.15, fogBurstMode: 'continuous', gashouderCeilingMode: 2
                },
                gashouderLaser: {
                    hue: 0.68, hueCycle: true, palette: 'triad', intensity: 0.60, punch: 0.16,
                    lightsActive: false, lasersActive: true, laserSpeed: 0.65,
                    ledPattern: 13, ledLevel: 0.35, ledHarmony: 'follow',
                    roofLevel: 0.38, smokeRegion: 'ring',
                    fogIntensity: 0.95, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 2
                },
                gashouderGarden: {
                    hue: 0.35, hueCycle: true, palette: 'complementary', intensity: 0.68, punch: 0.18,
                    lightsActive: true, spotlightPattern: 3, spotlightSpeed: 0.55,
                    laserCanopyActive: true, canopyMode: 0, canopyHarmony: true, laserSpeed: 0.72,
                    ledPattern: 14, ledMulti: true, ledLevel: 0.32, ledHarmony: 'complement',
                    roofLevel: 0.36, smokeRegion: 'stage',
                    fogIntensity: 1.25, fogImmersion: 0.2, fogBurstMode: 'continuous', gashouderCeilingMode: 1
                },
                gashouderLotus: {
                    hue: 0.48, hueCycle: true, palette: 'triad', intensity: [0.62, 0.78], punch: 0.22,
                    lightsActive: false, laserCanopyActive: true, canopyMode: 2, canopyHarmony: true,
                    laserSpeed: [0.65, 1.05],
                    ledPattern: 3, ledMulti: true, ledLevel: 0.42, ledHarmony: 'triad',
                    roofLevel: [0.42, 0.62], smokeRegion: 'all',
                    fogIntensity: [1.2, 1.55], fogImmersion: [0.2, 0.45], fogBurstMode: 'auto', gashouderCeilingMode: 2
                },
                gashouderVortex: {
                    hue: 0.82, hueCycle: true, palette: 'triad', intensity: 0.76, punch: 0.24,
                    lightsActive: false, laserCanopyActive: true, canopyMode: 3, canopyHarmony: true,
                    laserSpeed: 0.95,
                    ledPattern: 11, ledMulti: true, ledLevel: 0.48, ledHarmony: 'follow',
                    roofLevel: 0.54, smokeRegion: 'stage',
                    fogIntensity: 1.4, fogImmersion: 0.35, fogBurstMode: 'continuous', gashouderCeilingMode: 3
                },
                gashouderCascade: {
                    hue: 0.58, hueCycle: true, palette: 'complementary', intensity: 0.74, punch: 0.22,
                    lightsActive: false, laserCanopyActive: true, canopyMode: 4, canopyHarmony: true,
                    laserSpeed: 0.90,
                    ledPattern: 15, ledMulti: true, ledLevel: 0.46, ledHarmony: 'complement',
                    roofLevel: 0.52, smokeRegion: 'all',
                    fogIntensity: 1.45, fogImmersion: 0.35, fogBurstMode: 'continuous', gashouderCeilingMode: 3
                },
                gashouderSilk: {
                    hue: 0.42, colorLock: true, intensity: 0.46, punch: 0.08,
                    lightsActive: false, laserCanopyActive: true, canopyMode: 1, laserSpeed: 0.42,
                    ledPattern: 16, ledLevel: 0.28, ledHarmony: 'match',
                    roofLevel: 0.38, smokeRegion: 'stage',
                    fogIntensity: 0.95, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderAurora: {
                    hue: 0.52, colorLock: true, intensity: 0.44, punch: 0.06,
                    lightsActive: false, laserCanopyActive: true, canopyMode: 5, laserSpeed: 0.36,
                    ledPattern: 16, ledLevel: 0.30, ledHarmony: 'match',
                    roofLevel: 0.40, smokeRegion: 'stage',
                    fogIntensity: 0.90, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderCanopy: {
                    hue: 0.57, intensity: 0.62, punch: 0,
                    lightsActive: false, ledWallActive: false,
                    roofLevel: [0.6, 0.85], roofMode: 1, ledWallSpeed: 0.45,
                    smokeActive: false, fogIntensity: 0.5, fogImmersion: 0, fogBurstMode: 'continuous'
                },
                // Warm architectural breather keeping the steel dome and stage sculpted
                gashouderAfterglow: {
                    hue: 0.09, colorLock: true, intensity: 0.42, punch: 0.08,
                    ledPattern: 16, ledLevel: 0.35, ledHarmony: 'match',
                    spotlightPattern: 1, spotlightSpeed: 0.45,
                    mirrorBallActive: true, mirrorBallRaysActive: false, mirrorBallSpeed: 0.35,
                    lasersActive: false, roofLevel: 0.45,
                    fogIntensity: 0.7, fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderBreak: {
                    hue: 0.57, intensity: 0.30, punch: 0, ledPattern: 16, ledLevel: 0.25,
                    ledHarmony: 'match', spotlightPattern: 1, spotlightSpeed: 0.22,
                    ledWallSpeed: 0.3, fogIntensity: 1, fogImmersion: 0,
                    roofLevel: 0.38, gashouderCeilingMode: 0, fogBurstMode: 'continuous'
                },
                gashouderBreakMirror: {
                    hue: 0.10, colorLock: true, intensity: 0.30, punch: 0,
                    lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: false,
                    mirrorBallSpeed: 0.2, spotlightSpeed: 0.22,
                    ledPattern: 5, ledLevel: 0.20, ledWallSpeed: 0.3,
                    roofLevel: 0.32, fogIntensity: 0.7, fogImmersion: 0, fogBurstMode: 'continuous',
                    gashouderCeilingMode: 0
                },
                gashouderBreakWall: {
                    hue: 0.76, intensity: 0.30, punch: 0, lightsActive: false,
                    ledPattern: 11, ledLevel: 0.32, ledWallSpeed: 0.3,
                    spotlightSpeed: 0.22, roofLevel: 0.32,
                    smokeActive: false, fogIntensity: 0.5, fogImmersion: 0,
                    fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderBreakSheet: {
                    hue: 0.48, colorLock: true, intensity: 0.30, punch: 0, lightsActive: false,
                    laserSheetActive: true, laserSheetOrigin: 'ceilingLeft', laserSheetMotion: 'vertical',
                    laserSpeed: 0.25, spotlightSpeed: 0.22,
                    ledPattern: 16, ledLevel: 0.18, ledWallSpeed: 0.3,
                    roofLevel: 0.32, fogIntensity: 1, fogImmersion: 0, fogBurstMode: 'continuous',
                    gashouderCeilingMode: 0
                },
                gashouderBreakCanopy: {
                    hue: 0.38, colorLock: true, intensity: 0.34, punch: 0, lightsActive: false,
                    laserCanopyActive: true, canopyMode: 5, laserSpeed: 0.28, spotlightSpeed: 0.22,
                    ledPattern: 16, ledLevel: 0.16, ledWallSpeed: 0.28,
                    roofLevel: 0.30, fogIntensity: 0.95, fogImmersion: 0, fogBurstMode: 'continuous',
                    gashouderCeilingMode: 0
                },
                gashouderGather: {
                    hue: 0.78, intensity: [0.30, 0.36], punch: 0, ledPattern: 5, ledLevel: 0.25,
                    spotlightPattern: 1, spotlightSpeed: [0.22, 0.3], ledWallSpeed: 0.4,
                    roofLevel: [0.38, 0.55], smokeRegion: 'stage',
                    fogIntensity: [0.8, 1.2], fogImmersion: 0, fogBurstMode: 'continuous', gashouderCeilingMode: 0
                },
                gashouderSoftReturn: {
                    hue: 0.50, intensity: 0.55, punch: 0.16, ledPattern: 5, ledLevel: 0.42,
                    spotlightPattern: 2, spotSequence: 1, spotlightSpeed: 0.65
                },
                gashouderReturn: {
                    hue: 0.80, palette: 'complementary', intensity: 0.78, punch: 0.26,
                    ledPattern: 6, ledMulti: true, ledLevel: 0.65, ledHarmony: 'complement',
                    spotlightPattern: 5, spotSequence: 2, spotlightSpeed: 0.9
                }
            };
            looks.gashouderAfterburn = {
                ...looks.gashouderPeak,
                intensity: [0.94, 0.86], punch: 0.28,
                ledPattern: 6, ledMulti: false, ledLevel: 0.9,
                lasersActive: false, strobesActive: false, spotStrobeActive: false,
                roofLevel: [0.8, 0.65], gashouderCeilingMode: 1,
                fogIntensity: 1.55, fogImmersion: 0.5
            };
            for (const [name, look] of Object.entries(looks)) {
                this.looks[name] = Object.freeze({ ...base, ...look });
            }
            for (const [name, look] of Object.entries(this.looks)) {
                if (!name.startsWith('gashouder')) {
                    this.looks[name] = Object.freeze({
                        ...look,
                        ledWallActive: look.ledWallActive !== false,
                        gashouderCeilingMode: look.ledWallActive === false ? 0 : 4
                    });
                }
            }
            const phrases = {
                arrival: [['gashouderReveal', 8], ['gashouderOrbit', 8], ['gashouderSilk', 8], ['gashouderCanopy', 8], ['gashouderStarfield', 8]],
                pulse: [['gashouderOrbit', 8], ['gashouderChase', 8], ['gashouderSweep', 16],
                    ['gashouderColumns', 12], ['gashouderCanopy', 16], ['gashouderGarden', 12],
                    ['gashouderCrown', 8], ['gashouderDialogue', 8], ['gashouderCathedral', 8], ['gashouderLaser', 8]],
                ascent: [['gashouderLift', 16], ['gashouderLotus', 12], ['gashouderSplit', 8], ['gashouderVeil', 12],
                    ['gashouderStarfield', 8], ['gashouderCanopy', 8]],
                ignition: [['gashouderAfterburn', 16], ['gashouderVortex', 8], ['gashouderCascade', 8], ['gashouderDialogue', 8], ['gashouderVeil', 8]],
                afterglow: [['gashouderStarfield', 8], ['gashouderAurora', 12], ['gashouderAfterglow', 16], ['gashouderCanopy', 8]]
            };
            this._setPhrases(phrases);
            const breakLooks = ['gashouderBreak', 'gashouderBreakMirror', 'gashouderBreakWall', 'gashouderBreakSheet'];
            for (const [name, look] of [['breakdown', 'gashouderBreak'], ['gather', 'gashouderGather']]) {
                this.setPieces[name] = {
                    title: name === 'gather' ? 'APPROACHING RETURN' : 'THE BREAKDOWN', bars: Infinity,
                    onBar(show, bar) {
                        const next = name === 'breakdown' ? breakLooks[Math.floor(bar / 8) % breakLooks.length] : look;
                        if (show._cue.look !== next) show._applyCue({ look: next, bars: name === 'gather' ? 2 : 8 });
                    }
                };
            }
            const returns = [
                ['softReturn', 'gashouderSoftReturn', 0.35],
                ['mediumReturn', 'gashouderReturn', 0.6],
                ['release', 'gashouderPeak', 1]
            ];
            for (const [name, look, strength] of returns) {
                this.setPieces[name] = {
                    title: name === 'release' ? 'THE RELEASE' : 'GROOVE RETURN', bars: 1,
                    onStart(show) {
                        show._applyCue({ look, bars: 1 });
                        show._blackoutBeats = 0;
                        show.musicTransition.serial++;
                        show.musicTransition.strength = strength;
                        show.musicTransition.confirmed = true;
                        show.musicTransition.at = performance.now();
                    },
                    onBar(show) {
                        show.club.strobesActive = name === 'release' && !show.club.photosensitiveSafeMode;
                        show.club.strobeSync = 'beat';
                        show.club.strobePattern = 'chase';
                    }
                };
            }
        }
        if (program === 'monolith') this._buildImmersion();
        if (ShowDirector.PARADISO_PROGRAMS.includes(program)) window.ParadisoShow.build(this, program);
        this._setPiece = null;
        this._blackoutBeats = 0;
        this._hold = null;
        this._gashouderResume = null;
        this._validateLooks();
        this._enterMovement('arrival');
    }

    _setPhrases(phrases) {
        for (const [name, cues] of Object.entries(phrases)) {
            this.movements[name] = {
                ...this.movements[name],
                cues: cues.map(([look, bars]) => ({ look, bars }))
            };
        }
    }

    _buildImmersion() {
        const base = {
            hue: 0.6, intensity: 0.72, punch: 0.1, palette: 'analogous', colorLock: true,
            lightsActive: false, lasersActive: false, laserSheetActive: false,
            strobesActive: false, spotStrobeActive: false, spotPrismActive: false,
            strobeSpeed: 1,
            mirrorBallActive: false, mirrorBallRaysActive: false, mirrorBallSpeed: 0.35,
            smokeActive: true, fogBurstMode: 'continuous', fogIntensity: 1.15, fogImmersion: 0,
            ledWallActive: false, ledPattern: 5, ledLevel: 0.45, ledWallSpeed: 0.5,
            ledMonochrome: false, ledMulti: false,
            spotlightMode: 1, spotlightPattern: 1, spotlightSpeed: 0.55,
            spotSequence: 0, spotSequenceRate: 4, laserSpeed: 0.55,
            laserSheetOrigin: 'both', laserSheetMotion: 'lateral',
            roofMode: 0, roofLevel: 0.38
        };
        const cathedral = {
            hue: 0.63, lightsActive: true, spotlightPattern: 2, spotPrismActive: true,
            roofMode: 1, roofLevel: 0.48
        };
        const sheet = {
            hue: 0.51, laserSheetActive: true, roofLevel: 0.20, intensity: 0.76, laserSpeed: 0.45
        };
        const turbine = {
            hue: 0.76, lightsActive: true, spotlightPattern: 6, spotSequence: 2,
            spotlightSpeed: [0.65, 1.05], roofMode: 2, roofLevel: 0.72,
            ledWallActive: true, ledPattern: 11, ledLevel: 0.64,
            strobesActive: true, strobePattern: 'chase', strobeSync: 'bar'
        };
        const crown = {
            hue: 0.77, lasersActive: true, laserSpeed: 0.95, roofMode: 1,
            ledWallActive: true, ledPattern: 11, ledLevel: 0.62, roofLevel: 0.58,
            strobesActive: true, strobePattern: 'chase', strobeSync: 'bar'
        };
        const loadedHaze = { fogBurstMode: 'auto', fogIntensity: 1.65, fogImmersion: 0.68 };
        const climb = {
            ...loadedHaze, hue: 0.85, intensity: [0.66, 0.86], lightsActive: true, spotlightPattern: 5,
            spotSequence: 4, spotlightSpeed: [0.5, 0.85], roofMode: 3, roofLevel: 0.67,
            ledWallActive: true, ledPattern: 11, ledLevel: 0.62
        };
        const bloom = {
            ...loadedHaze, hue: 0.91, intensity: 0.92, punch: 0.19, lightsActive: true,
            spotlightPattern: 7, spotlightSpeed: 0.85, ledWallActive: true, ledPattern: 11,
            ledLevel: 0.82, roofMode: 2, roofLevel: 0.78,
            strobesActive: true, strobePattern: 'sides', strobeSync: 'bar'
        };
        const facets = {
            hue: 0.63, mirrorBallActive: true, mirrorBallRaysActive: true, roofLevel: 0.25
        };
        const amber = {
            hue: 0.085, intensity: [0.55, 0.73], ledWallActive: true, roofLevel: 0.49
        };
        const looks = {
            monolithWake: { intensity: [0.54, 0.82], hue: 0.625, roofLevel: 0.67, smokeActive: false },
            monolithCathedral: cathedral,
            monolithSheet: sheet,
            monolithFilm: {
                hue: 0.56, ledWallActive: true, ledPattern: 18, ledLevel: 0.94,
                lightsActive: true, spotlightPattern: 5, spotlightSpeed: 0.48,
                spotSequence: 2, spotSequenceRate: 4, roofMode: 2, roofLevel: 0.42
            },
            monolithTurbine: turbine,
            monolithFacets: facets,
            monolithCrown: crown,
            monolithClimb: climb,
            monolithBloom: bloom,
            monolithSuspended: {
                ...loadedHaze, hue: 0.57, intensity: 0.66, punch: 0, lightsActive: true,
                spotlightPattern: 3, spotlightSpeed: 0.32, ledWallActive: true, ledLevel: 0.24,
                roofLevel: 0.20, suspendedMotion: true,
                strobesActive: true, strobePattern: 'sides', strobeSync: 'beat'
            },
            monolithAfterimage: { ...sheet, hue: 0.54, laserSheetMotion: 'vertical' },
            monolithReturn: {
                ...bloom, fogBurstMode: 'continuous', fogImmersion: 0, hue: 0.10, ledPattern: 5,
                strobesActive: false
            },
            monolithAmber: amber,
            monolithGather: { ...climb, spotSequence: 0, spotlightPattern: 3, intensity: [0.53, 0.86] },
            monolithStillAir: { ...facets, intensity: 0.51, mirrorBallRaysActive: false, roofLevel: 0.32 },
            monolithReform: { ...amber, intensity: [0.48, 0.69], roofLevel: 0.52 }
        };
        this.looks = Object.fromEntries(Object.entries(looks).map(([name, look]) =>
            [name, Object.freeze({ ...base, ...look })]));
        this._setPhrases({
            arrival: [['monolithWake', 8], ['monolithCathedral', 16], ['monolithSheet', 8]],
            pulse: [['monolithFilm', 38], ['monolithTurbine', 16], ['monolithFacets', 12], ['monolithCrown', 16]],
            ascent: [['monolithTurbine', 12], ['monolithSheet', 8], ['monolithClimb', 16]],
            ignition: [['monolithBloom', 8], ['monolithSuspended', 2], ['monolithAfterimage', 8],
                ['monolithCrown', 12], ['monolithReturn', 8]],
            afterglow: [['monolithFacets', 16], ['monolithAmber', 16]]
        });

        // All rungs are reconstructible by bar, including a follower entering partway through.
        const piece = (title, bars, cues) => ({
            title, bars,
            onStart(show) { show._immersionPieceStart = -1; show._blackoutBeats = 0; },
            onBar(show, bar) {
                const position = Math.min(bar, bars - 1);
                let i = cues.length - 1;
                while (position < cues[i][0]) i--;
                const [start, look] = cues[i];
                if (start !== show._immersionPieceStart) {
                    show._immersionPieceStart = start;
                    show._applyCue({ look, bars: (cues[i + 1]?.[0] ?? bars) - start });
                }
                show._cueStartBar = show._setPieceStartBar + start;
                show._cueBarsElapsed = Math.max(0, position - start);
            }
        });
        this.setPieces = {
            countdown: piece('THE RING GATHERS', 4, [[0, 'monolithGather']]),
            breakdown: piece('IN THE HAZE', 96, [[0, 'monolithStillAir'], [4, 'monolithSheet'],
                [12, 'monolithCathedral'], [24, 'monolithClimb'], [40, 'monolithStillAir'],
                [56, 'monolithSheet'], [72, 'monolithCathedral'], [88, 'monolithClimb']]),
            release: piece('THE DOME OPENS', 1, [[0, 'monolithBloom']]),
            cutToBlack: piece('THE ROOF RETURNS', 2, [[0, 'monolithStillAir'], [1, 'monolithReform']])
        };
    }

    aestheticSpotBeat(beat) {
        const bars = this._setPiece ? this._setPieceBar : this._cueBarsElapsed;
        return Math.max(0, bars * 4 + this._beatInBar + (beat - Math.floor(beat)));
    }

    // =========================================================================
    // PER-FRAME UPDATE. Called from updateAnimations() AFTER vjDirector.update()
    // so the beat grid for this frame is already resolved.
    // =========================================================================
    update(timeSec, audioData) {
        if (this.program === 'gashouder' && !this.follower) this._readGashouderMusic(audioData);
        if (!this.isDriving()) return;

        const vj = this.club.vjDirector;
        if (!vj) return;

        // --- Track perceived energy (slow EMA; movements are a long-form decision)
        let inst = audioData && audioData.hasAudio
            ? (audioData.bass * 0.6 + audioData.mid * 0.3 + audioData.treble * 0.1)
            : 0.24;   // No audio: sit in the groove band so the room still performs.
        // The band average barely moves between a groove, a breakdown and a drop (pads and vocals fill it). The kick
        // band's dynamics do: a steady groove reads ~0.6, which leaves the calibrated bands untouched, a breakdown
        // pulls the energy down a quarter and a landing drop lifts it by a third.
        if (audioData && audioData.hasAudio && typeof audioData.energy === 'number') {
            inst *= 0.55 + 0.75 * audioData.energy;
        }
        // Compounded per elapsed frame so movement choice keeps the same musical
        // timing at 72, 90 and 120 Hz.
        const follow = 1 - Math.pow(1 - 0.02, this.club.dtScale || 1);
        this._energy += (inst - this._energy) * follow;

        // --- Advance the musical grid on beat edges only
        const beat = vj.beatNumber;
        if (beat !== this._lastBeatNumber) {
            const beatsAdvanced = Math.max(1, beat - this._lastBeatNumber);
            this._lastBeatNumber = beat;
            for (let i = 0; i < beatsAdvanced && i < 8; i++) this._onBeat();
        }

        // --- Read the track's structure: kick gone (breakdown) / kick back (release).
        //     A follower is told by the host instead.
        if (!this.follower) this._watchKick(vj, audioData);

        // --- A held look whose colour shuffles: a new random hue every few seconds, nothing else changes.
        const hold = this._hold;
        if (hold && hold.shuffleMs && !this.follower) {
            const now = performance.now();
            if (now >= hold.nextShuffle) {
                hold.nextShuffle = now + hold.shuffleMs;
                if (typeof vj.shufflePalette === 'function') vj.shufflePalette();
            }
        }

        // --- Continuous (per-frame) modulation on top of the discrete cue state
        this._applyContinuous(vj, audioData);
    }

    // =========================================================================
    // STRUCTURE READING
    //
    // The beat grid keeps counting through a kick-less passage (VJDirector's
    // flywheel), so bars never stall; what changes is whether real kicks are still
    // arriving. Their absence is the breakdown, their return is the release.
    // =========================================================================

    /** True once a groove has played and the kick has been gone for ~two bars. */
    _shouldBreakdown() {
        if (this.program === 'gashouder') return this._musicQuiet && this._musicAwaitReturn;
        const vj = this.club.vjDirector;
        if (!this._hasAudio || !vj || typeof vj.realOnsetCount !== 'number') return false;
        if (vj.realOnsetCount - this._onsetBase < ShowDirector.GROOVE_KICKS) return false;
        const beatMs = 60000 / (vj.bpm || 128);
        return performance.now() - vj.lastRealOnsetAt > beatMs * ShowDirector.BREAKDOWN_KICKLESS_BEATS;
    }

    _watchKick(vj, audioData) {
        if (this.program === 'gashouder') {
            this._hasAudio = !!audioData?.hasAudio;
            if (this._musicReturnPending && !this._hold) {
                this._musicReturnPending = false;
                this._release(vj);
            }
            return;
        }
        const now = performance.now();
        this._hasAudio = !!(audioData && audioData.hasAudio);
        const inBreakdown = this._setPiece === this.setPieces.breakdown;

        if (!this._hasAudio) {
            // Silence is not a breakdown, but a one-beat gap right before a drop is
            // normal: only a sustained silence hands a breakdown back to the cue list.
            if (!this._silentSince) this._silentSince = now;
            if (inBreakdown && now - this._silentSince > ShowDirector.SILENCE_ENDS_BREAKDOWN_MS) {
                this._endSetPiece();
            }
            return;
        }
        this._silentSince = 0;

        // A streak is only evidence of a returning kick while it is fresh: it keeps its
        // last value through a kick-less gap, which would release the breakdown at once.
        const beatMs = 60000 / (vj.bpm || 128);
        if (inBreakdown && typeof vj.onsetStreak === 'number' &&
            vj.onsetStreak >= ShowDirector.RELEASE_KICKS &&
            now - vj.lastRealOnsetAt < beatMs * 1.2) {
            this._release(vj);
        }
    }

    /**
     * The kick is back. The track's own downbeat defines the bar, so re-lock the
     * grid to it (this is the one structural change not made on the existing grid:
     * it IS the new grid) and fire THE RELEASE, which hands on to IGNITION.
     */
    _release(vj) {
        this._rememberGashouderCue();
        this._setPiece = null;
        this._lastBeatNumber = vj.beatNumber;
        this._beatInBar = Math.max(0, vj.onsetStreak - 1) % ShowDirector.BEATS_PER_BAR;
        this._barCounter++;
        this._onsetBase = vj.realOnsetCount;
        if (this.program === 'gashouder') {
            const strength = this._musicReturnStrength;
            const piece = strength >= 0.75 ? 'release' : strength >= 0.45 ? 'mediumReturn' : 'softReturn';
            this._beginSetPiece(piece, strength >= 0.75 ? 'ignition' : 'pulse');
        } else this._beginSetPiece('release', 'ignition');
    }

    _readGashouderMusic(audioData) {
        const club = this.club, vj = club.vjDirector;
        if (!vj || !Number.isFinite(vj.realOnsetCount)) return;
        const network = club._networkMusic;
        const audio = network ? network.element : club.audioElement, now = performance.now();
        const source = network || audio?.currentSrc || audio?.src || club._audioKind;
        const time = network ? null : audio?.currentTime;
        const jump = Number.isFinite(time) && Number.isFinite(this._musicTime) &&
            Math.abs(time - this._musicTime - (now - this._musicClock) / 1000 * (audio.playbackRate || 1)) > 1;
        const active = audio ? !audio.paused && !audio.ended && !audio.seeking : !!audioData?.hasAudio;
        const audible = !!audioData?.hasAudio && active;
        const reset = source !== this._musicSource || jump || club._audioSeekSerial !== this._musicSeekSerial || !this._musicActive ||
            vj.realOnsetCount < this._musicLastCount;
        this._musicSource = source;
        this._musicTime = time;
        this._musicClock = now;
        this._musicSeekSerial = club._audioSeekSerial;
        this._musicActive = active;
        this._musicReturnPending = false;
        if (reset || !active) {
            this._gashouderResume = null;
            this._musicLastCount = vj.realOnsetCount;
            this._musicLastKick = now;
            this._musicAwaitReturn = false;
            this._musicQuiet = false;
            this._musicForecast = null;
            this._musicReturnAt = -Infinity;
            this._musicReturnStrength = 0;
            this._musicBreakLevel = undefined;
            this.musicTransition.confirmed = false;
            if ((this._setPiece === this.setPieces.breakdown || this._setPiece === this.setPieces.gather) &&
                this.isDriving() && !this._hold) this._endSetPiece();
            return;
        }
        const beatMs = 60000 / (vj.bpm || 128);
        this._musicForecast = club.getGashouderTransitionForecast?.() || null;
        const gap = now - this._musicLastKick;
        const fresh = audible && vj.realOnsetCount > this._musicLastCount && now - vj.lastRealOnsetAt < 1.2 * beatMs;
        if (gap >= 4 * beatMs) this._musicAwaitReturn = true;
        const forecast = this._musicForecast;
        const armed = forecast?.confidence >= 0.8 && Number.isFinite(time) &&
            Math.abs(time - forecast.returnAt) <= beatMs / 1000 * 0.45 + 0.1;
        const level = audioData.bass * 0.6 + audioData.mid * 0.3 + audioData.treble * 0.1;
        if (fresh && this._musicAwaitReturn && (armed || vj.onsetStreak >= ShowDirector.RELEASE_KICKS)) {
            const contrast = Math.max(0, Math.min(1, (level - (this._musicBreakLevel || 0)) / 0.25));
            const live = Math.min(1, level / 0.4) * 0.6 + contrast * 0.3 +
                Math.min(1, Math.max(0, audioData.energy || 0)) * 0.1;
            this._musicReturnStrength = armed && Number.isFinite(forecast.strength) ? (live + forecast.strength) / 2 : live;
            this._musicAwaitReturn = false;
            this._musicReturnPending = true;
            this._musicReturnAt = now;
        }
        const predictedBreak = forecast?.confidence >= 0.8 && Number.isFinite(time) &&
            Math.abs(time - forecast.breakAt) < beatMs / 1000 && gap > beatMs * 0.85;
        this._musicQuiet = !fresh && (gap >= beatMs * 2 || predictedBreak);
        if (this._musicQuiet) {
            const k = 1 - Math.pow(0.95, club.dtScale || 1);
            this._musicBreakLevel = (this._musicBreakLevel ?? level) + (level - (this._musicBreakLevel ?? level)) * k;
        }
        if (fresh) this._musicLastKick = vj.lastRealOnsetAt;
        this._musicLastCount = vj.realOnsetCount;
    }

    // =========================================================================
    // MUSICAL GRID
    // =========================================================================

    _onBeat() {
        if (this._blackoutBeats > 0) this._blackoutBeats--;

        this._beatInBar = (this._beatInBar + 1) % ShowDirector.BEATS_PER_BAR;

        // Downbeat = start of a new bar. All structural decisions happen here,
        // which is what makes changes feel intentional rather than incidental.
        if (this._beatInBar === 0) {
            this._barCounter++;
            this._onBar();
        }
    }

    _onBar() {
        this._cueBarsElapsed = this._barCounter - this._cueStartBar;
        this._barsSinceMovement++;

        // A follower never decides: it keeps the grid for the ramps and waits for the host's next frame.
        if (this.follower) return;
        this._recordBarEnergy();

        // A look the guest picked and asked to keep stays exactly as it is: no cue advances and no breakdown is read.
        // Under 'resume' the hold ends by itself after the chosen time, and the show carries on from here.
        if (this._hold && !this._setPiece) {
            if (performance.now() < this._hold.until) return;
            this.releaseHold();
        }

        if (this.program === 'gashouder' && this._shouldBreakdown() && this._setPiece !== this.setPieces.countdown) {
            const forecast = this._musicForecast, time = this.club.audioElement?.currentTime;
            const gathering = forecast?.confidence >= 0.8 && forecast.returnAt > time &&
                forecast.returnAt - time <= 8 * 60 / (this.club.vjDirector?.bpm || 128);
            const piece = gathering ? 'gather' : 'breakdown';
            if (this._setPiece !== this.setPieces[piece]) {
                this._beginSetPiece(piece, 'pulse');
                return;
            }
        }

        // A set-piece owns the rig until it finishes; nothing interrupts it.
        if (this._setPiece) {
            this._setPieceBar = this._barCounter - this._setPieceStartBar;
            if (this._setPieceBar >= this._setPiece.bars) {
                // _endSetPiece enters a fresh movement and resets the cue clock.
                // Falling through to the advance check below would compare that
                // new cue against the STALE _cueBarsElapsed computed above and
                // skip cue 0 of every movement a set-piece hands over to.
                this._endSetPiece();
                return;
            }
            this._setPiece.onBar(this, this._setPieceBar);
            return;
        }

        // Cue exhausted? Advance. On the last bar of a movement, consider moving on.
        if (this._shouldBreakdown()) {
            this._onsetBase = this.club.vjDirector.realOnsetCount;
            this._beginSetPiece('breakdown', 'afterglow');
            return;
        }
        if (this._cueBarsElapsed >= this._cue.bars) {
            this._advanceCue();
        }
    }

    _recordBarEnergy() {
        this._energyHistory[this._energyHistoryIndex] = this._energy;
        this._energyHistoryIndex = (this._energyHistoryIndex + 1) % this._energyHistory.length;
        this._energyHistoryCount = Math.min(this._energyHistoryCount + 1, this._energyHistory.length);
    }

    _hasBuildMomentum() {
        if (this.isGashouderProgram() && this.club.isGashouderLookaheadEnabled?.()) {
            const nearPreview = this.club.getGashouderLookaheadWindow?.(4, 8);
            const farPreview = Number.isFinite(nearPreview) ? nearPreview : this.club.getGashouderLookaheadEnergy?.();
            if (Number.isFinite(farPreview) && farPreview - this._energy >= ShowDirector.BUILD_TREND_MIN_RISE) {
                return true;
            }
        }
        if (this._energyHistoryCount < this._energyHistory.length) return false;
        const history = this._energyHistory;
        const current = history[(this._energyHistoryIndex - 1 + history.length) % history.length];
        const baseline = history[this._energyHistoryIndex];
        return current - baseline >= ShowDirector.BUILD_TREND_MIN_RISE;
    }

    _advanceCue() {
        const atMovementEnd = this._cueIndex + 1 >= this._movement.cues.length;

        if (atMovementEnd) {
            const next = this._pickMovement();
            if (next !== this._movementName) {
                // A set-piece can be used as the JOIN between movements — this is
                // where a designer earns their fee. Escalating into the drop gets
                // the countdown; collapsing out of it gets the cut to black.
                const bridge = this._bridgeFor(this._movementName, next);
                if (bridge && (bridge !== 'countdown' || this._hasBuildMomentum())) {
                    this._beginSetPiece(bridge, next);
                    return;
                }
                this._enterMovement(next);
                return;
            }
            // Same movement selected again — loop it, but restart from cue 0 so
            // its internal arc replays rather than freezing on the final look.
            this._cueIndex = 0;
        } else {
            this._cueIndex++;
        }

        this._applyCue(this._movement.cues[this._cueIndex]);
    }

    // =========================================================================
    // MOVEMENT SELECTION
    // =========================================================================

    /**
     * Movements are chosen from smoothed energy, but only ever at the end of a
     * movement — never mid-phrase. Hysteresis (a movement must run its minimum
     * length) prevents the flapping that made the old energy-threshold system
     * feel random.
     *
     * Bands are calibrated against the same weighted mix VJDirector uses
     * (bass 0.6 / mid 0.3 / treble 0.1), whose practical ceiling on a loud
     * master is ~0.45 — thresholds above that would strand the show in the
     * lower movements and IGNITION would never fire.
     */
    _pickMovement() {
        let e = this._energy;
        if (this.isGashouderProgram() && this.club.isGashouderLookaheadEnabled?.()) {
            const preview = this.club.getGashouderLookaheadEnergy?.();
            if (Number.isFinite(preview)) e = e * 0.4 + preview * 0.6;
        }
        if (this._barsSinceMovement < this._movement.minBars) return this._movementName;

        if (e < 0.08) return 'afterglow';
        if (e < 0.16) return 'arrival';
        if (e < 0.25) return 'pulse';
        if (e < 0.34) return 'ascent';
        if (this.program === 'gashouder' &&
            (!(performance.now() - this._musicReturnAt < 16000) || this._musicReturnStrength < 0.75)) {
            return this._movementName === 'pulse' ? 'ascent' : 'pulse';
        }
        if (this._movementName === 'ignition') return 'pulse';
        return 'ignition';
    }

    _enterMovement(name) {
        const movement = this.movements[name];
        if (!movement) return;

        this._hold = null;
        this._gashouderResume = null;
        this._movement = movement;
        this._movementName = name;
        this._cueIndex = 0;
        this._barsSinceMovement = 0;
        this._applyCue(movement.cues[0]);

        if (typeof log !== 'undefined') {
            log.info(`🎭 Movement → ${movement.title}  (energy=${this._energy.toFixed(2)})`);
        }
    }

    /** Which set-piece, if any, should bridge one movement into another. */
    _bridgeFor(from, to) {
        if (this.program === 'gashouder') return null;
        if (to === 'ignition' && from !== 'ignition') return 'countdown';
        if (from === 'ignition' && (to === 'afterglow' || to === 'arrival')) return 'cutToBlack';
        return null;
    }

    // =========================================================================
    // CUES
    // =========================================================================

    _applyCue(cue, resumedHue) {
        this._musicWasQuiet = false;
        this._cue = cue;
        this._cueStartBar = this._barCounter;
        this._cueBarsElapsed = 0;

        const look = this.looks[cue.look];
        if (!look) return;
        this._suspensionSource = look.suspendedMotion ? this.club.audioElement?.src || '' : '';
        this._suspensionNetwork = look.suspendedMotion ? this.club._networkMusic : undefined;
        if (this.program === 'aesthetic' && look.fogImmersion && !this.follower) {
            this._aestheticImmersionHue = ((look.hue ?? 0.58) + this._aestheticImmersionPass * 0.2) % 1;
            this._aestheticImmersionPass = (this._aestheticImmersionPass + 1) % 5;
        }
        if (this.program === 'gashouder' && look.hueCycle && !this.follower) {
            this._gashouderCueHue = resumedHue ??
                ((look.hue + this._gashouderHuePass / 7) % 1);
            if (resumedHue === undefined) this._gashouderHuePass = (this._gashouderHuePass + 1) % 7;
        }
        this._applyLook(look);

        // A one-beat blackout immediately before a new look makes the change
        // read as a decision. Used sparingly — only where the cue asks for it.
        if (cue.punchIn && this.program !== 'aesthetic') this._blackoutBeats = 1;
    }

    /**
     * Write a look onto the rig. Only assigns keys that already exist on the
     * VRClub instance (verified once at construction by _validateLooks), so a
     * typo can never silently create a dead property that nothing reads.
     */
    _applyLook(look) {
        const club = this.club;
        const safe = club.photosensitiveSafeMode;

        if (typeof club.resetSpotRig === 'function') club.resetSpotRig();
        else {
            club.spotSequence = 0;
            club.spotSequenceRate = 2;
            for (let i = 0; i < 6; i++) {
                club[`spotHead${i}Enabled`] = true;
                club[`spotHead${i}Color`] = -1;
                club[`spotHead${i}Motion`] = 0;
            }
        }
        // Specialized cue modes must not leak into the next look when omitted.
        club.laserCanopyActive = !!look.laserCanopyActive;
        club.laserSheetActive = !!look.laserSheetActive;
        club.laserSheetOrigin = look.laserSheetOrigin || 'both';
        club.laserSheetMotion = look.laserSheetMotion || 'vertical';
        club.strobePattern = look.strobePattern || 'all';
        club.strobeSync = look.strobeSync || 'free';
        club.fogBurstMode = look.fogBurstMode || 'continuous';
        club.spotPrismActive = !!look.spotPrismActive;
        club.fogImmersion = look.fogImmersion || 0;
        club.colorLockActive = !!look.colorLock;
        club.mirrorBallRaysActive = look.mirrorBallRaysActive !== false;
        club.ledMulti = false;          // a look that wants a multi-colour wall says so
        // How bright the wall runs (0..1). Reset for every look: a look that omits it is a full-strength
        // wall, it does not inherit the previous cue's dimmed accompaniment.
        club.ledWallLevel = look.ledLevel === undefined ? 1 : Math.min(1, Math.max(0, Number(look.ledLevel) || 0));

        for (const key in look) {
            if (ShowDirector.META_KEYS.has(key)) continue;
            let value = look[key];

            // Ramped parameters are stored as [from, to] and resolved per-frame
            // in _applyContinuous; seed them with the start value here.
            if (Array.isArray(value)) value = value[0];

            // Photosensitive safe mode is a medical setting, not a preference.
            // It overrides the designer at the point of application.
            if (safe && key === 'strobesActive') value = false;

            club[key] = value;
        }

        if (safe && look.strobesActive === true &&
            !look.lightsActive && !look.lasersActive && !look.laserSheetActive &&
            !look.mirrorBallActive && !look.ledWallActive) {
            club.ledWallActive = true;
            club.ledMonochrome = false;
            club.ledMulti = false;
            club.ledPattern = this.program === 'aesthetic' ? 5 : 16;
            club.ledWallSpeed = 0.35;
            club.ledWallLevel = 0.45;
        }

        if (club.laserSheetActive && typeof club.configureLaserSheetVariant === 'function') {
            club.configureLaserSheetVariant();
        }

        if (look.palette && club.vjDirector) club.vjDirector.paletteMode = look.palette;

        // A look that carries a colour idea pins the hue; every other look hands the
        // colour back to the director's phrase-by-phrase rotation.
        const vj = club.vjDirector;
        if (vj) {
            // Aesthetic followers retain the host's colour snapshot through cue and Safe Mode recomposition.
            if (!((this.program === 'aesthetic' || this.isGashouderProgram()) && this.follower)) {
                if (look.hue !== undefined && typeof vj.setMasterHue === 'function') {
                    const hue = this.program === 'aesthetic' && look.fogImmersion
                        ? this._aestheticImmersionHue ?? look.hue
                        : this.program === 'gashouder' && look.hueCycle
                            ? this._gashouderCueHue ?? look.hue : look.hue;
                    vj.setMasterHue(hue);
                } else if (typeof vj.unlockHue === 'function') vj.unlockHue();
            }
            // Looks only write the keys they declare, so the wall's relation to the beams
            // is reset here: a look that omits ledHarmony matches the beams, it does not
            // inherit the previous cue's contrast.
            if (typeof vj.setLedHarmony === 'function') vj.setLedHarmony(look.ledHarmony || 'match');
        }
    }

    /** Recompose the current cue immediately when Safe Mode changes. */
    onPhotosensitiveModeChanged() {
        if (!this.isDriving()) return;
        const look = this._cue && this.looks[this._cue.look];
        if (look) this._applyLook(look);
        if (this._setPiece && this._setPiece.onBar) {
            this._setPiece.onBar(this, this._setPieceBar);
        }
    }

    // =========================================================================
    // CONTINUOUS MODULATION
    //
    // Everything above is discrete and lands on musical boundaries. This is the
    // layer that keeps the room breathing between those boundaries.
    // =========================================================================

    _applyContinuous(vj, audioData) {
        const club = this.club;
        const look = this.looks[this._cue.look];
        if (!look) return;
        const quietPiece = this._setPiece === this.setPieces.breakdown || this._setPiece === this.setPieces.gather;
        const quiet = this.program === 'gashouder' && !this._hold && (quietPiece || !this.follower && this._musicQuiet);
        if (this._musicWasQuiet && !quiet) this._applyLook(look);
        this._musicWasQuiet = quiet;

        // --- 1. Resolve ramped parameters across the cue's span.
        const span = Math.max(1, this._cue.bars);
        const barsIn = this._barCounter - this._cueStartBar;
        const beatFrac = this._beatInBar / ShowDirector.BEATS_PER_BAR;
        const t = Math.min(1, Math.max(0, (barsIn + beatFrac) / span));
        for (const key in look) {
            if (ShowDirector.META_KEYS.has(key)) continue;   // never write meta onto the club
            const v = look[key];
            if (Array.isArray(v)) club[key] = v[0] + (v[1] - v[0]) * t;
        }

        if (club.colorLockActive && club.currentSpotColor) {
            club.ledShowColor = club.currentSpotColor;
            club.mirrorBallSpotlightColor = club.currentSpotColor;
        }

        // --- 2. Master intensity: look level, kick punch, blackout gate.
        //     `intensity` may itself be a ramp, so resolve it the same way rather
        //     than reading the raw array (which silently poisons the whole chain
        //     with NaN and blacks the rig out).
        const rawIntensity = look.intensity;
        let target = rawIntensity === undefined
            ? 1.0
            : (Array.isArray(rawIntensity)
                ? rawIntensity[0] + (rawIntensity[1] - rawIntensity[0]) * t
                : rawIntensity);

        // Kick punch — the rig breathes with the track. Professional fixtures keep a
        // strong pedestal and add kick accents; gating the whole rig toward black made
        // peak looks appear dim between beats. Hard blackouts remain separate below.
        const punch = look.punch !== undefined ? look.punch : 0.25;
        const trackedEnvelope = vj.beatEnvelope || 0;
        // How hard the fixtures themselves (not just the exposure) hit on the kick.
        // Read by the club's frame update; the look's punch sets the depth.
        club.kickDepth = look.suspendedMotion || quiet ? 0 : Math.min(1, 0.30 + punch * 1.4);
        // How far the rig dips between kicks. With the kick band the beat grid is trustworthy (every pulse is a real
        // kick), so the rig breathes properly: about a sixth of the look's level for an average punch, more for a
        // punchy look. Without it, and under Photosensitive Safe Mode, the old shallow breath. VJDirector caps the
        // punches at 2.5 a second whatever the tempo, under the 3-a-second flash limit.
        const trusted = audioData && audioData.hasAudio && typeof audioData.low === 'number';
        const envelopeFloor = !(audioData && audioData.hasAudio) ? 0.75
            : (trusted && !club.photosensitiveSafeMode ? 0.3 : 0.65);
        const env = envelopeFloor + trackedEnvelope * (1 - envelopeFloor);
        target *= (1 - punch) + punch * env;

        // Set-piece per-frame hook (strobe ramps, sweeps, white-outs).
        if (this._setPiece && this._setPiece.onFrame) {
            target = this._setPiece.onFrame(this, target, vj);
        }
        if (quiet) {
            target = Math.min(target, 0.36);
            club.strobesActive = false;
            club.spotStrobeActive = false;
            // Before the next bar, quiet the old groove; then let authored quiet solos vary.
            if (!quietPiece) {
                club.spotSequence = 0;
                club.spotlightPattern = 1;
                club.spotlightMode = 1;
                if (!club.laserCanopyActive) club.lightsActive = true;
                club.lasersActive = false;
                club.laserSheetActive = false;
                club.gashouderCeilingMode = 0;
            }
            club.fogBurstMode = 'continuous';
            club.fogImmersion = 0;
            if (club.ledPattern === 19) club.ledPattern = 5;
            club.ledWallLevel = Math.min(club.ledWallLevel, 0.35);
            club.ledWallSpeed = 0.3;
            const speed = look.spotlightSpeed;
            club.spotlightSpeed = Math.min(0.3, Array.isArray(speed) ? speed[0] : speed ?? 0.3);
        }

        // Blackout gate — hard zero, no fade. A soft blackout is just a dim.
        if (this._blackoutBeats > 0) target = 0;
        if (vj.blackoutUntil > performance.now()) target = 0;

        // --- 3. Smooth, then publish. Snap on the way down (a blackout that
        //        fades is just a dim), fast attack on the way up so the kick
        //        punch reads as a hit and peak looks can actually reach full.
        // Compounded per elapsed frame, so the attack and the snap feel the same at 72, 90 and 120 Hz.
        const rate60 = target < this._intensity ? 0.5 : 0.30;
        const rate = 1 - Math.pow(1 - rate60, this.club.dtScale || 1);
        this._intensity += (target - this._intensity) * rate;
        const master = Number.isFinite(vj.showMasterIntensity) ? vj.showMasterIntensity : 1;
        club.masterIntensity = this._intensity * master;
    }

    // =========================================================================
    // SET-PIECES
    // =========================================================================

    _beginSetPiece(name, thenMovement) {
        const piece = this.setPieces[name];
        if (!piece) { this._enterMovement(thenMovement); return; }

        if (this.program === 'gashouder') {
            if (name === 'breakdown' || name === 'gather' || name === 'softReturn' || name === 'mediumReturn') {
                this._rememberGashouderCue();
            } else this._gashouderResume = null;
        }
        this._hold = null;
        this._setPiece = piece;
        this._setPieceStartBar = this._barCounter;
        this._setPieceBar = 0;
        this._setPieceThen = thenMovement;

        if (piece.onStart) piece.onStart(this);
        piece.onBar(this, 0);

        if (typeof log !== 'undefined') log.info(`🎬 Set-piece → ${piece.title}`);
    }

    _endSetPiece() {
        const then = this._setPieceThen;
        const resume = this._gashouderResume;
        const returning = this._setPiece === this.setPieces.softReturn || this._setPiece === this.setPieces.mediumReturn;
        this._setPiece = null;
        this._setPieceThen = null;
        if (returning && resume) {
            this._movementName = resume.movement;
            this._movement = this.movements[resume.movement];
            this._cueIndex = resume.index;
            this._barsSinceMovement = resume.movementBars;
            this._applyCue(this._movement.cues[this._cueIndex], resume.hue);
            this._cueStartBar = this._barCounter - resume.elapsed;
            this._gashouderResume = null;
            return;
        }
        this._enterMovement(then || 'pulse');
    }

    _rememberGashouderCue() {
        if (this.program !== 'gashouder' || this._gashouderResume || this._setPiece ||
            this._cue !== this._movement.cues[this._cueIndex]) return;
        this._gashouderResume = {
            movement: this._movementName, index: this._cueIndex,
            elapsed: Math.max(0, Math.min(this._cue.bars, this._barCounter - this._cueStartBar)),
            movementBars: this._barsSinceMovement, hue: this._gashouderCueHue
        };
    }

    // =========================================================================
    // PUBLIC MACROS (wired to VJ buttons)
    // =========================================================================

    /** Jump straight to the ignition movement via the full countdown build. */
    triggerShowDrop() {
        if (this.follower) return;
        this._beginSetPiece('countdown', 'ignition');
    }

    /** Hit the release now, then continue into ignition without a countdown. */
    triggerShowPeak() {
        if (this.follower) return;
        this._beginSetPiece('release', 'ignition');
    }

    /** Force a named movement immediately. */
    forceMovement(name) {
        if (this.follower || !this.movements[name]) return false;
        this._setPiece = null;
        this._setPieceThen = null;
        this._onsetBase = this.club.vjDirector?.realOnsetCount || 0;
        this._enterMovement(name);
        return true;
    }

    /** Cycle to the next movement in the show's running order. */
    nextMovement() {
        const names = Object.keys(this.movements);
        const i = names.indexOf(this._movementName);
        const next = names[(i + 1) % names.length];
        this.forceMovement(next);
        return this.movements[next].title;
    }

    /**
     * Keep the look the show is on, as the guest's hold policy says (VRClub.lightHold):
     *   'keep'    it stays until releaseHold() (AUTO SHOW);
     *   'resume'  it stays for `delay` seconds, then the show carries on from there;
     *   'shuffle' it stays, and its colour moves to a new random one every `shuffle` seconds.
     * The colour is held with it (the hue is pinned), so the palette rotation cannot repaint a look the guest chose.
     */
    holdLook(policy) {
        if (this.follower || !policy) return false;
        const now = performance.now();
        const shuffleMs = policy.mode === 'shuffle' ? policy.shuffle * 1000 : 0;
        this._hold = {
            explicit: policy.explicit === true,
            until: policy.mode === 'resume' ? now + policy.delay * 1000 : Infinity,
            shuffleMs,
            nextShuffle: shuffleMs ? now + shuffleMs : Infinity
        };
        const vj = this.club.vjDirector;
        if (vj && typeof vj.setMasterHue === 'function') vj.setMasterHue(vj.masterHue);
        return true;
    }

    /** End a hold; the show resumes from the held cue on the next bar line. */
    releaseHold() {
        if (!this._hold) return false;
        this._hold = null;
        const vj = this.club.vjDirector;
        const hue = this.looks[this._cue.look]?.hue;
        if (typeof hue === 'number' && typeof vj?.setMasterHue === 'function') vj.setMasterHue(hue);
        else if (vj && typeof vj.unlockHue === 'function') vj.unlockHue();
        return true;
    }

    /** Jump to a named section (ARRIVAL, PULSE, ASCENT, IGNITION, AFTERGLOW) and keep it as the guest's policy says. */
    pickSection(name, policy) {
        if (!this.forceMovement(name)) return null;
        this.holdLook(policy);
        return this.movements[name].title;
    }

    /** The next section in the running order, kept as the guest's policy says. */
    nextSection(policy) {
        const names = Object.keys(this.movements);
        const next = names[(names.indexOf(this._movementName) + 1) % names.length];
        return this.pickSection(next, policy);
    }

    isHeld() { return !!this._hold; }

    /** Seconds until a timed hold ends; null for a hold with no end, or no hold. */
    holdSecondsLeft() {
        if (!this._hold || !Number.isFinite(this._hold.until)) return null;
        return Math.max(0, Math.ceil((this._hold.until - performance.now()) / 1000));
    }

    /** Hand the rig back to the legacy cycler / manual VJ control. */
    setEnabled(on) {
        if (this.follower) return this.enabled;
        this.enabled = !!on;
        if (this.enabled) {
            this._enterMovement(this._pickMovement());
        }
        return this.enabled;
    }

    // =========================================================================
    // SHARED SHOW (a host drives, guests follow)
    // =========================================================================

    /**
     * Follow a host (true) or run on our own again (false). Leaving follower mode keeps the current cue, so the
     * rig carries on from where the room was instead of restarting on ARRIVAL.
     */
    setFollower(on) {
        on = !!on;
        if (on === this.follower) return;
        this.follower = on;
        this._beatMismatch = 0;
        if (on) {
            this.enabled = true;
            this._gashouderResume = null;
        }
        else {
            if (this.program === 'gashouder' && this.looks[this._cue.look]?.hueCycle) {
                this._gashouderCueHue = this.club.vjDirector?.masterHue ?? this._gashouderCueHue;
            }
            if (this.immersionLook?.suspendedMotion) {
                this._suspensionSource = this.club.audioElement?.src || '';
                this._suspensionNetwork = this.club._networkMusic;
            }
            this._barsSinceMovement = 0;
            this._cueStartBar = this._barCounter - (this._cueBarsElapsed || 0);
        }
    }

    /** The host's half: which cue the room is on, in the compact shape the relay carries. */
    snapshot() {
        const piece = this._setPiece;
        return {
            mv: this._movementName,
            cue: this._cueIndex,
            cb: Math.max(0, this._barCounter - this._cueStartBar),
            sp: piece ? this._setPieceName() : null,
            spt: piece ? (this._setPieceThen || 'pulse') : null,
            spb: piece ? Math.max(0, this._barCounter - this._setPieceStartBar) : 0,
            bib: this._beatInBar,
            bar: this._barCounter
        };
    }

    _setPieceName() {
        for (const name in this.setPieces) if (this.setPieces[name] === this._setPiece) return name;
        return null;
    }

    /**
     * The follower's half: put this rig on the host's cue. Only names this build knows are accepted, so a frame
     * from a newer or hostile host can at worst be ignored.
     */
    applyRemote(frame, force = false) {
        if (!this.follower || !frame || frame.m !== 'show') return false;
        const program = ShowDirector.remoteProgram(this.club.venueId, frame.fx?.showProgram);
        if (program !== this.program) { this.setProgram(program); force = true; }
        this._remoteSuspensionOff = frame.fx?.suspensionOff === true;
        this._alignBeat(frame.bib);

        if (frame.sp) {
            const piece = this.setPieces[frame.sp];
            if (!piece) return false;
            const bar = Math.max(0, Math.floor(frame.spb) || 0);
            if (this._setPiece !== piece || (force && this.program === 'monolith')) {
                this._setPiece = piece;
                this._setPieceThen = this.movements[frame.spt] ? frame.spt : 'pulse';
                this._setPieceStartBar = this._barCounter - bar;
                this._setPieceBar = bar;
                if (piece.onStart) piece.onStart(this);
                if (this.program === 'gashouder' && frame.bib !== 0) this.musicTransition.confirmed = false;
                piece.onBar(this, bar);
            } else if (bar !== this._setPieceBar) {
                this._setPieceStartBar = this._barCounter - bar;
                this._setPieceBar = bar;
                piece.onBar(this, bar);
            }
            if (this.program === 'gashouder') {
                this._cueStartBar = this._barCounter - (piece === this.setPieces.breakdown ? bar % 8 : bar);
            }
            return true;
        }

        const movement = this.movements[frame.mv];
        const index = Math.floor(frame.cue);
        const cue = movement && movement.cues[index];
        if (!cue) return false;
        const changed = force || !!this._setPiece || movement !== this._movement || index !== this._cueIndex;
        this._setPiece = null;
        this._setPieceThen = null;
        if (changed) {
            this._movement = movement;
            this._movementName = frame.mv;
            this._cueIndex = index;
            this._applyCue(cue);
        }
        // The ramps in this cue run from where the host is in it.
        this._cueStartBar = this._barCounter - Math.max(0, Math.floor(frame.cb) || 0);
        this._cueBarsElapsed = this._barCounter - this._cueStartBar;
        return true;
    }

    /**
     * Put this browser's beat-in-bar on the host's. A frame is late by a network trip, so one beat of difference is
     * ordinary (the frame crossed a beat line) and only a difference that persists is believed.
     */
    _alignBeat(hostBeat) {
        if (!Number.isFinite(hostBeat)) return;
        const bib = Math.max(0, Math.min(ShowDirector.BEATS_PER_BAR - 1, Math.floor(hostBeat)));
        const diff = (bib - this._beatInBar + ShowDirector.BEATS_PER_BAR) % ShowDirector.BEATS_PER_BAR;
        if (diff === 0) { this._beatMismatch = 0; return; }
        if (diff === 2 || ++this._beatMismatch >= 2) {
            this._beatInBar = bib;
            this._beatMismatch = 0;
        }
    }

    /** Human-readable state for the UI. */
    getStatus() {
        return {
            movement: this._movement ? this._movement.title : '—',
            cue: this._cue ? this._cue.look : '—',
            setPiece: this._setPiece ? this._setPiece.title : null,
            bar: this._barCounter,
            energy: this._energy,
            held: !!this._hold,
            heldSecondsLeft: this.holdSecondsLeft()
        };
    }

    // =========================================================================
    // VALIDATION — runs once. Catches look typos loudly at startup instead of
    // letting them become properties nothing ever reads.
    // =========================================================================
    _validateLooks() {
        const club = this.club;
        const unknown = new Set();

        for (const name in this.looks) {
            const look = this.looks[name];
            for (const key in look) {
                if (ShowDirector.META_KEYS.has(key)) continue;
                if (!(key in club) && !/^spotHead[0-5](Enabled|Color|Motion)$/.test(key)) unknown.add(`${name}.${key}`);
            }
            if (look.ledLevel !== undefined && !(look.ledLevel >= 0 && look.ledLevel <= 1)) unknown.add(`${name}.ledLevel=${look.ledLevel}`);
            if (look.ledHarmony !== undefined && !ShowDirector.LED_HARMONY_NAMES.has(look.ledHarmony)) {
                unknown.add(`${name}.ledHarmony=${look.ledHarmony}`);
            }
        }

        if (typeof log !== 'undefined') {
            if (unknown.size) {
                log.warn(`🎭 Show Director: unknown look keys (typo?) → ${[...unknown].join(', ')}`);
            }
        }
    }

    // =========================================================================
    // ═══════════════ THE SHOW ═══════════════
    //
    // LOOKS — each is one composed state of the whole rig. Named for what the
    // audience sees, not for what the code does.
    //
    // Fixture-state key reference:
    //   spotlightPattern  0 WAVE · 1 LOCK (heads down at floor centre)
    //                     2 PINWHEEL (mirror sweep) · 3 BUTTERFLY (crossed beams)
    //   spotlightMode     0 strobe+sweep · 1 sweep · 2 strobe+static · 3 static
    //   ledPattern        0 spiral · 1 rings · 2 squares · 3 mandala · 4 ripple
    //                     5 breathing · 6 shockwave · 7 pulse star · 8 radial
    //                     9 wave collide · 10 cellular · 11 tunnel · 12 kaleidoscope
    //                     13 DNA · 14 infinity · 15 plasma · 16 aurora · 17 rainbow
    //                     18 underground sequence (38-bar film; restarts at DESCENT
    //                     whenever a cue hands it the wall)
    //                     19 warehouse shapes (bars, tiles, rings, slats, diamonds, scan,
    //                     checker, radar: cut on the beat, chosen by the music's energy)
    //   ledMonochrome     true = wall renders the same shapes in black & white.
    //                     Set it EXPLICITLY on every look — looks only write the
    //                     keys they declare, so an omission silently inherits the
    //                     previous cue's colour state.
    //   ledHarmony        the wall's colour against the beams: match (default) ·
    //                     analogous (+30°) · complement (+180°) · triad (+120°) ·
    //                     follow (the lasers' partner hue for this look's palette).
    //                     Meta key. Unlike the keys above it IS reset for every look.
    //                     colorLock overrides it: a locked wall always matches.
    //   ledLevel          0..1, how bright the wall runs. Meta key, reset to 1 for every look.
    //                     A level under 1 makes the wall an ACCOMPANIMENT: lit and moving, in a
    //                     complementary colour, but quiet enough that the beams stay the subject.
    //                     (A dark wall is for solo cues only; see the movements note.)
    //   ledMulti          true = shapes alternate the wall colour, its complement and white
    //                     (pattern 19). Reset to false for every look, like ledHarmony.
    //                     One colour = ledMulti false; black and white = ledMonochrome true.
    //   ledWallActive     false = wall completely dark. Deliberately used as a
    //                     composition tool, not just an off switch: the wall is
    //                     the brightest object in the room, so killing it is the
    //                     only way beams, haze and mirror ball become the subject.
    //   [a, b]            ramps linearly across the cue's whole bar span
    // =========================================================================
    static _buildLooks() {
        return {

            // ---------------------------------------------------------------
            // I. ARRIVAL — the room before it commits. Almost nothing on.
            // ---------------------------------------------------------------

            // Pure negative space. One rotating mirror ball in heavy haze with
            // every other headline system dark. This look is the reason everything
            // after it has impact; an audience cannot perceive brightness without
            // a floor — nor colour without an absence of it.
            deepBlue: {
                intensity: 0.42, punch: 0.10, palette: 'analogous',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: true, mirrorBallRaysActive: true, smokeActive: true,
                ledWallActive: false, ledMonochrome: true, ledPattern: 5, ledWallSpeed: 0.35,
                mirrorBallSpeed: 0.30, fogIntensity: 1.5,
            },

            // First statement of intent: heads lock down onto the floor and hold.
            // Static beams in haze — pure architecture, with both the mirror ball
            // and wall dark so the moving-head rig gets the room to itself.
            firstLight: {
                intensity: 0.60, punch: 0.18, palette: 'analogous', ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 11, ledWallSpeed: 0.5, ledLevel: 0.85,
                spotlightPattern: 1, spotlightMode: 3, spotlightSpeed: 0.35,
                mirrorBallSpeed: 0.4, fogIntensity: 1.3
            },

            // Mirror ball alone, with the wall and moving heads dark.
            eclipse: {
                intensity: 0.38, punch: 0.12, palette: 'analogous',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: true, mirrorBallRaysActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: false,
                spotlightPattern: 1, spotlightMode: 3, spotlightSpeed: 0.25,
                mirrorBallSpeed: 0.45, fogIntensity: 1.7
            },

            // ---------------------------------------------------------------
            // II. PULSE — the groove. Sustained, hypnotic, never peaking.
            // ---------------------------------------------------------------

            // Give the complete 38-bar Underground Sequence one uninterrupted wall
            // solo. The pattern keeps its bar origin when another cue later takes over.
            theWave: {
                intensity: 0.82, punch: 0.22, palette: 'analogous',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: false,
                ledWallActive: true, ledMonochrome: false, ledPattern: 18, ledWallSpeed: 0.8,
                spotlightPattern: 0, spotlightMode: 1, spotlightSpeed: [0.55, 0.85],
                fogIntensity: 1.0
            },

            // Lasers take the room alone. Heads, mirror ball and wall all drop out
            // so the scanning aerial geometry has no competing source.
            crossfire: {
                intensity: 0.88, punch: 0.30, palette: 'complementary',
                lightsActive: false, lasersActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: true, ledPattern: 13, ledWallSpeed: 1.0, ledLevel: 0.75,
                spotlightPattern: 1, spotlightMode: 3, spotlightSpeed: 0.4,
                laserSpeed: [0.6, 1.1],
                fogIntensity: 1.2
            },

            // Pass one colour between paired rows; staggered fans give each pass a spatial identity.
            sideways: {
                intensity: 0.85, punch: 0.25, palette: 'analogous', ledHarmony: 'complement',
                lightsActive: true, lasersActive: false,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 12, ledWallSpeed: 1.0, ledLevel: 0.85,
                spotlightPattern: 6, spotlightMode: 1, spotlightSpeed: 1, spotSequence: 2, spotSequenceRate: 2,

                fogIntensity: 1.0
            },

            rowWave: {
                intensity: [0.66, 0.82], punch: 0.18, palette: 'analogous', hue: 0.08, ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 1, ledWallSpeed: 0.65, ledLevel: 0.55,
                spotlightPattern: 5, spotlightMode: 1, spotlightSpeed: 1,
                fogIntensity: 1.2
            },

            // A still white middle pair anchors the room while coloured outer rows take turns moving.
            rowConversation: {
                intensity: 0.78, punch: 0.20, palette: 'analogous', hue: 0.58, ledHarmony: 'analogous',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 2, ledWallSpeed: 0.6, ledLevel: 0.55,
                spotlightPattern: 7, spotlightMode: 1, spotlightSpeed: 1,
                spotHead1Color: 8, spotHead4Color: 8, spotHead1Motion: 2, spotHead4Motion: 2,
                fogIntensity: 1.2
            },

            rowBuild: {
                intensity: [0.72, 0.94], punch: 0.30, palette: 'analogous', hue: 0.82, ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 0, ledWallSpeed: 0.75, ledLevel: 0.65,
                spotlightPattern: 6, spotlightMode: 1, spotlightSpeed: 1, spotSequence: 4, spotSequenceRate: 4, spotPrismActive: true,
                fogIntensity: 1.4
            },

            columnFill: {
                intensity: [0.68, 0.84], punch: 0.20, palette: 'analogous', hue: 0.10, ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 8, ledWallSpeed: 0.55, ledLevel: 0.55,
                spotlightPattern: 1, spotlightMode: 3, spotlightSpeed: 1, spotSequence: 5, spotSequenceRate: 4,
                fogIntensity: 1.2
            },

            columnFillSweep: {
                intensity: [0.74, 0.94], punch: 0.28, palette: 'analogous', hue: 0.82, ledHarmony: 'complement',
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: false, mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 6, ledWallSpeed: 0.7, ledLevel: 0.60,
                spotlightPattern: 2, spotlightMode: 1, spotlightSpeed: 1, spotSequence: 5, spotSequenceRate: 4,
                fogIntensity: 1.4
            },

            // Aerial only. Wall dark, spots off, lasers alone in the heaviest haze
            // in the show. With no lit surface anywhere the room stops being a
            // room and becomes pure volumetric geometry — and the cue that
            // follows gets the whole wall back as a hit.
            beamsOnly: {
                intensity: 0.90, punch: 0.38, palette: 'complementary',
                lightsActive: false, lasersActive: true, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: false,
                spotlightPattern: 3, spotlightMode: 1, spotlightSpeed: [0.7, 1.3],
                laserSpeed: [0.9, 1.6],
                fogIntensity: 1.8
            },

            // Volumetric plane through dense haze. Every pencil-beam and surface
            // source stands down so the moving sheet owns the room.
            liquidPlane: {
                intensity: 0.92, punch: 0.20, palette: 'analogous', colorLock: true,
                lightsActive: false, lasersActive: false, laserSheetActive: true,
                strobesActive: false, mirrorBallActive: false,
                smokeActive: true, ledWallActive: false, ledMonochrome: false,
                laserSheetOrigin: 'both', laserSheetMotion: 'vertical',
                laserSpeed: [0.35, 0.65], fogIntensity: 1.9
            },

            ceilingSidewash: {
                intensity: 0.90, punch: 0.18, palette: 'analogous', colorLock: true,
                lightsActive: false, lasersActive: false, laserSheetActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 9, ledWallSpeed: 0.65, ledLevel: 0.72,
                laserSheetOrigin: 'both', laserSheetMotion: 'lateral',
                laserSpeed: [0.30, 0.55], fogIntensity: 1.8
            },

            ceilingDip: {
                intensity: 0.94, punch: 0.22, palette: 'complementary', colorLock: true,
                lightsActive: false, lasersActive: false, laserSheetActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 7, ledWallSpeed: 0.7, ledLevel: 0.72,
                laserSheetOrigin: 'both', laserSheetMotion: 'vertical',
                laserSpeed: [0.32, 0.60], fogIntensity: 1.9
            },

            canopySilk: {
                intensity: 0.84, punch: 0.20, palette: 'complementary', canopyMode: 1, canopyHarmony: true,
                lightsActive: false, lasersActive: false, laserSheetActive: false, laserCanopyActive: true,
                strobesActive: false, mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 14,
                ledHarmony: 'complement', ledLevel: 0.55, ledWallSpeed: 0.55,
                laserSpeed: [0.55, 0.85], fogIntensity: 1.5
            },

            canopyLotus: {
                intensity: [0.76, 0.94], punch: 0.26, palette: 'triad', canopyMode: 2, canopyHarmony: true,
                lightsActive: false, lasersActive: false, laserSheetActive: false, laserCanopyActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 3,
                ledHarmony: 'triad', ledLevel: 0.65, ledWallSpeed: [0.65, 1.05],
                laserSpeed: [0.65, 1.15], fogIntensity: 1.6
            },

            canopyVortex: {
                intensity: 0.94, punch: 0.34, palette: 'triad', canopyMode: 3, canopyHarmony: true,
                lightsActive: false, lasersActive: false, laserSheetActive: false, laserCanopyActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.3,
                mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 11,
                ledHarmony: 'follow', ledLevel: 0.70, ledWallSpeed: 1.4,
                laserSpeed: 1.3, fogIntensity: 1.7, fogBurstMode: 'auto'
            },

            // ---------------------------------------------------------------
            // III. ASCENT — everything accelerates. Nothing here is static.
            // ---------------------------------------------------------------

            // The climb. Pinwheel with speed nearly tripling across the cue, a
            // shockwave wall accelerating with it, and the spot rig opening out.
            // The audience should feel the room winding up without being told.
            theClimb: {
                intensity: [0.80, 1.0], punch: 0.35, palette: 'complementary', ledHarmony: 'complement',
                lightsActive: true, lasersActive: false,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledMulti: true, ledPattern: 19, ledWallSpeed: [0.9, 1.9],
                spotlightPattern: 2, spotlightMode: 1, spotlightSpeed: [0.8, 2.0],

                fogIntensity: 1.4
            },

            // Tension plateau. Every aerial system cuts while the wall keeps
            // accelerating in black and white. Removing depth and colour reads as
            // held breath before both return at the drop.
            heldBreath: {
                intensity: [0.70, 0.95], punch: 0.45, palette: 'complementary',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: true, ledPattern: 19, ledWallSpeed: [1.2, 2.0],
                spotlightPattern: 1, spotlightMode: 3, spotlightSpeed: 0.25,
                laserSpeed: [1.0, 1.8],
                fogIntensity: 1.6
            },

            // Four corner strobes chase clockwise through the haze, one corner per
            // kick. Safe Mode force-clears strobesActive before this look can render.
            whiteChase: {
                intensity: 1.0, punch: 0.12, palette: 'analogous',
                lightsActive: false, lasersActive: false, laserSheetActive: false,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'beat', strobeSpeed: 2.4,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: true,
                fogIntensity: 1.4
            },

            // The heartbeat. Black room, one white hit on each downbeat and nothing
            // between: in the dark the eye waits for the next bar. Used to thread
            // tension through a build, where a steady strobe would give the drop away.
            strobeHeartbeat: {
                intensity: 0.85, punch: 0.10, palette: 'analogous',
                lightsActive: false, lasersActive: false, laserSheetActive: false,
                strobesActive: true, strobePattern: 'all', strobeSync: 'bar', strobeSpeed: 1.2,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: true,
                fogIntensity: 1.8
            },

            // Four on the floor. Every corner fires on every kick over a dark room: the
            // hard, white, club-night peak. A solo look on purpose: strobes are strongest
            // when nothing else is competing, and the room is black between hits.
            strobeFloor: {
                intensity: 1.0, punch: 0.20, palette: 'analogous',
                lightsActive: false, lasersActive: false, laserSheetActive: false,
                strobesActive: true, strobePattern: 'all', strobeSync: 'beat', strobeSpeed: 2.0,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: true,
                fogIntensity: 1.6
            },

            // Between the kicks. The corners chase on the offbeat, so the white hits
            // answer the kick instead of landing on it: the room syncopates.
            strobeOffbeat: {
                intensity: 1.0, punch: 0.20, palette: 'analogous',
                lightsActive: false, lasersActive: false, laserSheetActive: false,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'offbeat', strobeSpeed: 2.2,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: true,
                fogIntensity: 1.6
            },

            // ---------------------------------------------------------------
            // IV. IGNITION — peak. Everything, all at once, but still composed.
            // ---------------------------------------------------------------

            // The payoff. Crossed beams, strobes and wall, without lasers. Deep
            // punch (0.55) so the whole rig is gated hard by the kick — at peak
            // the room should pump visibly rather than sit at flat maximum.
            detonation: {
                intensity: 1.0, punch: 0.55, palette: 'triad',
                lightsActive: true, lasersActive: false, strobesActive: true,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledMulti: true, ledPattern: 19, ledWallSpeed: 2.0,
                spotlightPattern: 3, spotlightMode: 0, spotlightSpeed: 1.8,
                laserSpeed: 1.8,
                strobeSync: 'beat', strobeSpeed: 2.2, fogIntensity: 1.9, fogBurstMode: 'auto'
            },

            // Sustain, not repeat. Everything but lasers drops out at full speed.
            // Removing the layered rig at peak is what buys headroom for
            // the next hit — a second detonation identical to the first is a
            // wasted one.
            laserStorm: {
                intensity: 0.96, punch: 0.40, palette: 'triad',
                lightsActive: false, lasersActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.6,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: true, ledPattern: 11, ledWallSpeed: 1.8, ledLevel: 0.75,
                spotlightPattern: 2, spotlightMode: 1, spotlightSpeed: 1.5,
                laserSpeed: 2.0, fogIntensity: 1.8, fogBurstMode: 'auto'
            },

            // Brief second-wind hit: lasers and wall, without heads or strobes.
            afterburn: {
                intensity: 1.0, punch: 0.50, palette: 'triad',
                lightsActive: false, lasersActive: true,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar',
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledMulti: true, ledPattern: 19, ledWallSpeed: 2.0,
                spotlightPattern: 3, spotlightMode: 0, spotlightSpeed: 2.0,
                laserSpeed: 1.6,
                strobeSpeed: 1.6, fogIntensity: 1.4
            },

            // Brief color lock between the heads and wall; other systems stay dark.
            chromaticRoom: {
                intensity: 0.94, punch: 0.28, palette: 'analogous', colorLock: true,
                lightsActive: true, lasersActive: false, laserSheetActive: false,
                strobesActive: true, strobePattern: 'chase', strobeSync: 'bar', strobeSpeed: 1.0,
                mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false,
                ledPattern: 3, ledWallSpeed: 0.85,
                spotlightPattern: 6, spotlightMode: 1, spotlightSpeed: 1, spotSequence: 3, spotSequenceRate: 4,
                laserSpeed: 0.55, mirrorBallSpeed: 0.3,
                fogIntensity: 1.5
            },

            // ---------------------------------------------------------------
            // V. AFTERGLOW — the comedown. Earns the next build.
            // ---------------------------------------------------------------

            // Near-total collapse. Mirror ball alone in deep haze. Everything the peak had —
            // beams, lasers, strobes and colour itself — is taken away at once.
            theVoid: {
                intensity: 0.30, punch: 0.08, palette: 'analogous',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: true, mirrorBallRaysActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: true, ledPattern: 16, ledWallSpeed: 0.4,
                mirrorBallSpeed: 0.25, fogIntensity: 1.6
            },

            // Slow reassembly: paired rows follow a drifting wave back into ARRIVAL.
            driftAway: {
                intensity: [0.35, 0.62], punch: 0.15, palette: 'analogous', ledHarmony: 'analogous',
                lightsActive: true, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 4, ledWallSpeed: [0.4, 0.7], ledLevel: 0.85,
                spotlightPattern: 5, spotlightMode: 1, spotlightSpeed: 1,

                mirrorBallSpeed: 0.35, fogIntensity: 1.4
            },

            // ---------------------------------------------------------------
            // THE BREAKDOWN ARC - played by the 'breakdown' set-piece for as long as
            // the kick is gone. Progressive house lives here: 16-64 bars of melody
            // over no kick, then the return. The colour tells the story: cold blue
            // falling away, teal opening up, and a turn to hot magenta as it rises.
            // Every look is strobe-free and `hue`-pinned.
            // ---------------------------------------------------------------

            // The floor drops out. Mirror ball alone, deep blue, thick haze.
            bdFall: {
                intensity: 0.40, punch: 0.10, palette: 'analogous', colorLock: true, hue: 0.64,
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: true, mirrorBallRaysActive: true, smokeActive: true,
                ledWallActive: false, ledMonochrome: false,
                mirrorBallSpeed: 0.28, fogIntensity: 1.8
            },

            // One slow volumetric plane drifting over the crowd.
            bdSheet: {
                intensity: 0.62, punch: 0.10, palette: 'analogous', colorLock: true, hue: 0.56,
                lightsActive: false, lasersActive: false, laserSheetActive: true,
                strobesActive: false, mirrorBallActive: false,
                smokeActive: true, ledWallActive: true, ledMonochrome: false, ledPattern: 5, ledLevel: 0.75,
                laserSheetOrigin: 'both', laserSheetMotion: 'lateral',
                laserSpeed: [0.25, 0.45], fogIntensity: 1.9
            },

            // The wall opens: slow aurora in teal, alone in the haze.
            bdAurora: {
                intensity: [0.55, 0.75], punch: 0.12, palette: 'analogous', colorLock: true, hue: 0.48,
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 16, ledWallSpeed: [0.3, 0.55],
                fogIntensity: 1.7
            },

            // The rise: magenta fans accumulate by row over a quiet wall.
            // No strobes; the fill and rising intensity carry the tension.
            bdRise: {
                intensity: [0.62, 1.0], punch: 0.30, palette: 'complementary', colorLock: true, hue: 0.90,
                lightsActive: true, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 0, ledWallSpeed: [0.6, 1.15], ledLevel: 0.70,
                spotlightPattern: 6, spotlightMode: 1, spotlightSpeed: 1, spotSequence: 4, spotSequenceRate: 2,

                fogIntensity: [1.5, 1.9]
            },

            // THE RELEASE. The kick is back: everything at once for one bar, then
            // IGNITION takes over. Strobes drop out under Safe Mode as usual.
            releaseHit: {
                intensity: 1.0, punch: 0.60, palette: 'complementary', ledHarmony: 'follow',
                lightsActive: true, lasersActive: true, strobesActive: true,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledMulti: true, ledPattern: 19, ledWallSpeed: 2.2,
                spotlightPattern: 3, spotlightMode: 0, spotlightSpeed: 1.8,
                laserSpeed: 2.0,
                strobeSync: 'beat', strobeSpeed: 2.0, fogIntensity: 1.8
            },

            // The terrace at dawn. The wall becomes the sky: a slow amber aurora that
            // warms and brightens across the cue while everything else stays dark.
            sunrise: {
                intensity: [0.35, 0.85], punch: 0.10, palette: 'analogous', colorLock: true, hue: 0.08,
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: false, ledPattern: 16, ledWallSpeed: [0.25, 0.5],
                fogIntensity: [1.3, 1.6]
            },

            // ---------------------------------------------------------------
            // SET-PIECE LOOKS — driven bar-by-bar by the choreography below.
            // ---------------------------------------------------------------

            // Base state for THE COUNTDOWN. The set-piece escalates strobeSpeed
            // and intensity on top of this every bar. Black and white throughout:
            // a build is about escalating urgency, and stripping the colour out
            // makes the wall read as clinical countdown rather than as party.
            countdownBase: {
                intensity: 0.85, punch: 0.30, palette: 'complementary',
                lightsActive: true, lasersActive: false, strobesActive: true,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: true, ledMonochrome: true, ledPattern: 19, ledWallSpeed: 1.4,
                spotlightPattern: 1, spotlightMode: 2, spotlightSpeed: 0.3,
                strobeSync: 'bar', strobeSpeed: 0.6, fogIntensity: 1.7
            },

            // Total kill for CUT TO BLACK. Only the haze remains, so the room
            // keeps its volume while carrying no light at all.
            silence: {
                intensity: 0.0, punch: 0.0, palette: 'analogous',
                lightsActive: false, lasersActive: false, strobesActive: false,
                mirrorBallActive: false, smokeActive: true,
                ledWallActive: false, ledMonochrome: false, fogIntensity: 1.8
            }
        };
    }

    // =========================================================================
    // MOVEMENTS — ordered cue lists. `bars` is musical length, so every cue's
    // duration scales automatically with the track's tempo.
    //
    // minBars stops the energy picker from abandoning a movement before its
    // internal arc has had time to read.
    //
    // The LED wall is the brightest thing in the room and the eye goes straight to it, so a wall
    // that is full-strength for the whole show flattens everything else into background. But a
    // wall that is DARK for most of it (it was, 76% of the bars) leaves the beams and lasers with
    // nothing to play against and the room reads as half-built. So the wall is the accompaniment:
    // lit through most cues at a reduced ledLevel, in a complementary colour, and dark only for
    // the deliberate solos (mirror ball, strobes, laser sheet, the comedown). A wall at full
    // strength is a headline and stays rare. Single-focus cues dominate; layered peak hits last
    // two bars and give way to longer recovery cues.
    // =========================================================================
    static _buildMovements() {
        return {
            arrival: {
                title: 'I · ARRIVAL',
                minBars: 16,
                cues: [
                    { look: 'eclipse',    bars: 4 },
                    { look: 'deepBlue',   bars: 8 },
                    { look: 'liquidPlane', bars: 4 },
                    { look: 'firstLight', bars: 8, punchIn: true },
                    { look: 'eclipse',    bars: 4 },
                    { look: 'firstLight', bars: 16 }
                ]
            },

            pulse: {
                title: 'II · PULSE',
                minBars: 24,
                cues: [
                    { look: 'theWave',   bars: 38 },
                    { look: 'rowWave',   bars: 16 },
                    { look: 'canopySilk', bars: 12 },
                    { look: 'columnFill', bars: 12 },
                    { look: 'deepBlue',  bars: 8 },
                    { look: 'crossfire', bars: 4 },
                    { look: 'ceilingSidewash', bars: 4 },
                    { look: 'rowConversation', bars: 24 },
                    { look: 'sideways',  bars: 8 }
                ]
            },

            ascent: {
                title: 'III · ASCENT',
                minBars: 16,
                cues: [
                    { look: 'rowBuild',   bars: 16 },
                    { look: 'canopyLotus', bars: 8 },
                    { look: 'columnFillSweep', bars: 12 },
                    { look: 'heldBreath', bars: 8 },
                    { look: 'strobeHeartbeat', bars: 4 },
                    { look: 'sideways', bars: 4 },
                    { look: 'ceilingDip', bars: 4 },
                    { look: 'theClimb',   bars: 8, punchIn: true }
                ]
            },

            ignition: {
                title: 'IV · IGNITION',
                minBars: 16,
                cues: [
                    { look: 'detonation', bars: 2 },
                    { look: 'rowConversation', bars: 12 },
                    { look: 'canopyVortex', bars: 8 },
                    { look: 'columnFillSweep', bars: 12 },
                    { look: 'chromaticRoom', bars: 2 },
                    { look: 'laserStorm', bars: 4 },
                    { look: 'strobeFloor', bars: 4 },
                    { look: 'deepBlue', bars: 8 },
                    { look: 'whiteChase', bars: 2 },
                    { look: 'afterburn', bars: 2 },
                    { look: 'strobeOffbeat', bars: 2 },
                    { look: 'ceilingSidewash', bars: 4 },
                    { look: 'firstLight', bars: 8 }
                ]
            },

            afterglow: {
                title: 'V · AFTERGLOW',
                minBars: 12,
                cues: [
                    { look: 'theVoid',   bars: 8 },
                    { look: 'eclipse',   bars: 4 },
                    { look: 'liquidPlane', bars: 16 },
                    { look: 'driftAway', bars: 12 },
                    { look: 'sunrise',   bars: 16 }
                ]
            }
        };
    }

    // =========================================================================
    // SET-PIECES — bar-counted choreography. These are the moments an audience
    // actually remembers, and the only places the show overrides its own cues.
    // =========================================================================
    static _buildSetPieces() {
        return {

            /**
             * THE COUNTDOWN — 4 bars of escalation into 1 beat of nothing.
             *
             * The oldest and most reliable move in the book. The strobe rate
             * doubles every bar (0.6 → 1.2 → 2.4 → 4.8), the heads sit locked on
             * the crowd, the shockwave wall accelerates, and master intensity
             * climbs the whole way. Then, on the very last beat, EVERYTHING cuts
             * to black for a single beat.
             *
             * That one beat of silence is the entire trick. The drop that follows
             * is no brighter than the bar before it — it only feels enormous
             * because the eye was given nothing to hold immediately beforehand.
             *
             * Under photosensitive safe mode the strobe ladder is suppressed and
             * the same shape is carried by intensity and speed alone.
             */
            countdown: {
                title: 'THE COUNTDOWN',
                bars: 4,
                onStart(show) {
                    show._applyLook(show.looks.countdownBase);
                    show._cue = { look: 'countdownBase', bars: 4 };
                    show._cueStartBar = show._barCounter;
                },
                onBar(show, bar) {
                    const club = show.club;
                    // The ladder climbs the beat grid: once a bar, every kick, every kick
                    // and offbeat (the roll) - so the audience hears it accelerate.
                    if (!club.photosensitiveSafeMode) {
                        club.strobesActive = true;
                        club.strobeSpeed = 0.6 * Math.pow(2, bar);
                        club.strobeSync = ['bar', 'beat', 'roll', 'roll'][Math.min(3, bar)];
                    }
                    // The wall winds up alongside it.
                    club.ledWallSpeed = 1.4 + bar * 0.4;
                    club.spotlightSpeed = 0.3 + bar * 0.25;
                    club.fogIntensity = Math.min(2.0, 1.7 + bar * 0.1);

                    // Final bar: bring the lasers in so the drop has somewhere
                    // left to go, and arm the blackout for the last beat.
                    if (bar === show.setPieces.countdown.bars - 1) {
                        club.lasersActive = true;
                        club.laserSpeed = 2.0;
                    }
                },
                onFrame(show, target) {
                    const bar = show._setPieceBar;
                    const beat = show._beatInBar;
                    const bars = show.setPieces.countdown.bars;

                    // Rising floor across the whole piece.
                    target *= 0.80 + 0.20 * (bar / Math.max(1, bars - 1));

                    // THE CUT: last beat of the last bar — total darkness.
                    if (show.program !== 'aesthetic' && bar === bars - 1 && beat === ShowDirector.BEATS_PER_BAR - 1) {
                        return 0;
                    }
                    return target;
                }
            },

            /**
             * CUT TO BLACK — 2 bars of near-nothing on the way down from peak.
             *
             * Coming out of IGNITION straight into a soft look wastes the peak.
             * Killing the rig outright for two bars, leaving only haze hanging in
             * the air, punctuates the end of the section and resets the eye so the
             * comedown reads as a deliberate choice rather than fatigue.
             */
            cutToBlack: {
                title: 'CUT TO BLACK',
                bars: 2,
                onStart(show) {
                    show._applyLook(show.looks.silence);
                    show._cue = { look: 'silence', bars: 2 };
                    show._cueStartBar = show._barCounter;
                    show._blackoutBeats = 4;   // One full bar of hard zero.
                },
                onBar(show, bar) {
                    // Second bar: let the mirror ball creep back in, alone, so the
                    // room re-forms out of the dark rather than snapping back.
                    if (bar === 1) {
                        show._blackoutBeats = 0;
                        show.club.mirrorBallActive = true;
                        show.club.mirrorBallRaysActive = false;
                        show.club.mirrorBallSpeed = 0.22;
                        show.club.ledWallActive = true;
                        show.club.ledPattern = 16;   // aurora
                        show.club.ledWallSpeed = 0.3;
                    }
                },
                onFrame(show) {
                    // Slow bloom back up through the second bar only.
                    return show._setPieceBar === 0 ? 0 : 0.35;
                }
            },

            /**
             * THE BREAKDOWN - entered when the kick has been gone for two bars after a
             * groove was established, and held for as long as it stays gone.
             *
             * Progressive house spends 16-64 bars here: melody and atmosphere with no
             * kick. The room answers with a slow story rather than a loop: the floor
             * drops out (blue), a plane of light drifts over the crowd (cyan), the wall
             * opens (teal), then the rig winds up and the colour turns hot (magenta) for
             * as long as the track keeps building. It ends in exactly one way: the kick
             * returns and _release() takes over. `bars` is only a safety ceiling for a
             * track that never brings the kick back; it then hands on to AFTERGLOW.
             */
            breakdown: {
                title: 'THE BREAKDOWN',
                bars: 96,
                onStart(show) { show._bdKey = null; },
                onBar(show, bar) {
                    let look, span;
                    if (bar < 4)        { look = 'bdFall';   span = 4;  }
                    else if (bar < 12)  { look = 'bdSheet';  span = 8;  }
                    else if (bar < 24)  { look = 'bdAurora'; span = 12; }
                    else {
                        // After the opening, breathe: eight bars of rise, eight of aurora.
                        look = (bar - 24) % 16 < 8 ? 'bdRise' : 'bdAurora';
                        span = 8;
                    }
                    // Look changes only on block boundaries; ramps must not restart.
                    const key = `${look}:${bar < 24 ? 0 : Math.floor((bar - 24) / 8)}`;
                    if (show._bdKey === key) return;
                    show._bdKey = key;
                    show._applyLook(show.looks[look]);
                    show._cue = { look, bars: span };
                    show._cueStartBar = show._barCounter;
                }
            },

            /**
             * THE RELEASE - one bar of everything the moment the kick returns, then
             * IGNITION. Deliberately no blackout before it: the kick has already landed,
             * so a dark beat now would arrive after the hit instead of before it.
             */
            release: {
                title: 'THE RELEASE',
                bars: 1,
                onStart(show) {
                    show._applyLook(show.looks.releaseHit);
                    show._cue = { look: 'releaseHit', bars: 1 };
                    show._cueStartBar = show._barCounter;
                    show._blackoutBeats = 0;
                },
                onBar() { /* single bar; IGNITION's first cue follows */ }
            }
        };
    }
}

// Classic script: no module system in this project, so publish onto window.
window.ShowDirector = ShowDirector;
