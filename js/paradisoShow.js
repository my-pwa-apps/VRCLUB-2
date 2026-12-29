'use strict';
// Paradiso's five lighting identities (Show Director programs) and the architectural light that belongs to the
// hall itself: window backlight, apse and wall washes, balcony bulbs, par lenses and the warm room fill.
// Cues reuse the Show Director's movements and set-pieces, so musical structure (groove, breakdown, build, drop,
// recovery) and every Safe Mode rule are the shared ones.

(function () {
    const PROGRAMS = Object.freeze(['paradisoClassic', 'amsterdamTechno', 'houseDisco', 'trance', 'architectural']);
    const LABELS = Object.freeze({
        paradisoClassic: 'PARADISO CLASSIC', amsterdamTechno: 'AMSTERDAM TECHNO', houseDisco: 'HOUSE & DISCO',
        trance: 'TRANCE', architectural: 'ARCHITECTURAL'
    });
    /** Look keys handled by the hall updater; never written onto the club. */
    const META_KEYS = Object.freeze(['windowGlow', 'washColor', 'washLevel', 'fillColor', 'fillLevel', 'bulbLevel', 'parColor']);

    // Heads are 0..5: three per side truss, front to back.
    const whiteHeads = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`spotHead${i}Color`, 8]));

    const BASE = Object.freeze({
        intensity: 0.8, punch: 0.18, palette: 'analogous', colorLock: true,
        lightsActive: true, lasersActive: false, strobesActive: false, spotStrobeActive: false,
        mirrorBallActive: false, mirrorBallRaysActive: false, mirrorBallSpeed: 0.3,
        smokeActive: true, fogIntensity: 1.0, fogImmersion: 0, fogBurstMode: 'continuous',
        ledWallActive: false, ledPattern: 5, ledWallSpeed: 0.4,
        spotlightMode: 3, spotlightPattern: 1, spotlightSpeed: 0.4, laserSpeed: 0.4,
        laserSheetActive: false, spotSequence: 0, spotPrismActive: false
    });

    const DEFINITIONS = {
        paradisoClassic: {
            hall: { windowGlow: 1, washColor: '#ff9a3c', washLevel: 0.9, fillColor: '#ffc58a', fillLevel: 0.55, bulbLevel: 1, parColor: '#ffb060' },
            hue: 0.085,
            looks: {
                intro: { intensity: 0.55, spotlightMode: 3, spotlightSpeed: 0.2, hue: 0.09, windowGlow: 1.15 },
                glow: { intensity: 0.72, spotlightMode: 1, spotlightPattern: 0, spotlightSpeed: 0.35 },
                groove: { intensity: 0.82, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.5, spotSequence: 2, spotSequenceRate: 4, washLevel: 0.75 },
                sparkle: { intensity: 0.7, hue: 0.11, mirrorBallActive: true, mirrorBallRaysActive: false, lightsActive: false, windowGlow: 0.85 },
                duet: { intensity: 0.8, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.45, ...whiteHeads, washColor: '#c8462e', hue: 0.02 },
                lift: { intensity: [0.72, 0.95], spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.4, 0.9], washLevel: [0.7, 1.1], windowGlow: [0.8, 1.3], fogIntensity: [1, 1.4] },
                peak: { intensity: 1, punch: 0.3, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.8, mirrorBallActive: true, mirrorBallRaysActive: true, windowGlow: 1.35, washLevel: 1, fogIntensity: 1.4 },
                peakRows: { intensity: 0.95, punch: 0.3, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: 0.7, spotSequence: 4, spotSequenceRate: 2, lasersActive: true, laserSpeed: 0.45 },
                rest: { intensity: 0.45, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: false, mirrorBallSpeed: 0.2, windowGlow: 1.2, washLevel: 0.6 }
            }
        },
        amsterdamTechno: {
            hall: { windowGlow: 0.55, washColor: '#8d0d12', washLevel: 0.65, fillColor: '#5a2226', fillLevel: 0.35, bulbLevel: 0.25, parColor: '#c21418' },
            hue: 0.0,
            looks: {
                intro: { intensity: 0.5, lightsActive: false, fogIntensity: 1.2, windowGlow: 0.75 },
                glow: { intensity: 0.7, spotlightMode: 3, spotlightPattern: 1, spotlightSpeed: 0.3, fogIntensity: 1.3 },
                groove: { intensity: 0.85, punch: 0.3, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, spotSequence: 1, spotSequenceRate: 2, fogIntensity: 1.3 },
                sparkle: { intensity: 0.85, punch: 0.28, ...whiteHeads, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.4, washLevel: 0.35 },
                duet: { intensity: 0.8, lightsActive: false, lasersActive: true, laserSpeed: 0.45, hue: 0.98, fogIntensity: 1.5 },
                lift: { intensity: [0.65, 0.95], spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: [0.4, 1], lasersActive: true, laserSpeed: [0.35, 0.8], washLevel: [0.4, 0.9], fogIntensity: [1.2, 1.7], windowGlow: [0.4, 0.8] },
                peak: { intensity: 1, punch: 0.38, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.9, lasersActive: true, laserSpeed: 0.75, strobesActive: true, strobeSync: 'bar', strobePattern: 'chase', fogIntensity: 1.7 },
                peakRows: { intensity: 0.95, punch: 0.35, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.7, ...whiteHeads, spotSequence: 2, spotSequenceRate: 1, laserSheetActive: true, laserSheetMotion: 'lateral', fogIntensity: 1.5 },
                rest: { intensity: 0.4, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.22, windowGlow: 0.7, washLevel: 0.5 }
            }
        },
        houseDisco: {
            hall: { windowGlow: 0.9, washColor: '#c2378c', washLevel: 0.75, fillColor: '#ff9e70', fillLevel: 0.45, bulbLevel: 1.1, parColor: '#ff7fb0' },
            hue: 0.84,
            looks: {
                intro: { intensity: 0.55, hue: 0.1, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: false, washColor: '#ffac3c' },
                glow: { intensity: 0.72, hue: 0.11, spotlightMode: 1, spotlightPattern: 0, spotlightSpeed: 0.3, mirrorBallActive: true, mirrorBallRaysActive: false },
                groove: { intensity: 0.85, hue: 0.84, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, mirrorBallActive: true, mirrorBallRaysActive: true },
                sparkle: { intensity: 0.8, hue: 0.77, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.45, washColor: '#6b2fc0' },
                duet: { intensity: 0.85, hue: 0.12, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.5, spotSequence: 3, spotSequenceRate: 2, mirrorBallActive: true, mirrorBallRaysActive: true },
                lift: { intensity: [0.7, 0.95], hue: 0.9, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: [0.45, 0.9], mirrorBallActive: true, mirrorBallRaysActive: true, washLevel: [0.6, 1.1], windowGlow: [0.8, 1.2] },
                peak: { intensity: 1, punch: 0.3, hue: 0.86, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.75, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.5, windowGlow: 1.2 },
                peakRows: { intensity: 0.95, punch: 0.28, hue: 0.1, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.7, spotSequence: 4, spotSequenceRate: 2, mirrorBallActive: true, mirrorBallRaysActive: true, washColor: '#8b3fd0' },
                rest: { intensity: 0.45, hue: 0.77, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.18, windowGlow: 1.1 }
            }
        },
        trance: {
            hall: { windowGlow: 0.6, washColor: '#1a49c8', washLevel: 0.85, fillColor: '#3b5fa8', fillLevel: 0.42, bulbLevel: 0.3, parColor: '#2fc8e8' },
            hue: 0.6,
            looks: {
                intro: { intensity: 0.5, hue: 0.62, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.22, fogIntensity: 1.3 },
                glow: { intensity: 0.72, hue: 0.56, spotlightMode: 1, spotlightPattern: 0, spotlightSpeed: 0.3, fogIntensity: 1.3 },
                groove: { intensity: 0.85, hue: 0.52, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, lasersActive: true, laserSpeed: 0.4, fogIntensity: 1.4 },
                sparkle: { intensity: 0.78, hue: 0.5, lightsActive: false, laserCanopyActive: true, canopyMode: 5, laserSpeed: 0.35, fogIntensity: 1.3 },
                duet: { intensity: 0.85, hue: 0.64, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.45, spotSequence: 4, spotSequenceRate: 2, spotPrismActive: true, washColor: '#3030b0' },
                lift: { intensity: [0.65, 1], hue: 0.55, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.35, 1], lasersActive: true, laserSpeed: [0.3, 0.8], laserSheetActive: true, laserSheetMotion: 'lateral', washLevel: [0.5, 1.1], windowGlow: [0.5, 1.1], fogIntensity: [1.2, 1.7] },
                peak: { intensity: 1, punch: 0.3, hue: 0.52, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.85, lasersActive: true, laserSpeed: 0.8, laserCanopyActive: true, canopyMode: 1, canopyHarmony: true, fogIntensity: 1.7, windowGlow: 1 },
                peakRows: { intensity: 0.95, punch: 0.25, hue: 0.6, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: 0.7, lasersActive: true, laserSpeed: 0.6, spotPrismActive: true, fogIntensity: 1.6 },
                rest: { intensity: 0.42, hue: 0.62, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.2, windowGlow: 0.9, washLevel: 0.7 }
            }
        },
        architectural: {
            hall: { windowGlow: 1.2, washColor: '#ffc47a', washLevel: 1, fillColor: '#ffe0bd', fillLevel: 1.05, bulbLevel: 0.9, parColor: '#ffd29a' },
            hue: 0.09,
            calm: true,
            looks: Object.fromEntries(['intro', 'glow', 'groove', 'sparkle', 'duet', 'lift', 'peak', 'peakRows', 'rest'].map(name => [name, {
                intensity: 0.55, punch: 0, lightsActive: name === 'sparkle' || name === 'duet', spotlightMode: 3,
                spotlightPattern: 1, spotlightSpeed: 0.12, smokeActive: false, fogIntensity: 0.5,
                windowGlow: name === 'rest' ? 1.35 : 1.15, washLevel: name === 'intro' ? 0.8 : 1
            }]))
        }
    };

    const PHRASES = {
        arrival: [['intro', 16], ['glow', 16], ['intro', 8]],
        pulse: [['groove', 24], ['glow', 16], ['sparkle', 8], ['groove', 16], ['duet', 16]],
        ascent: [['duet', 16], ['lift', 16], ['sparkle', 8]],
        ignition: [['peak', 8], ['peakRows', 16], ['groove', 8], ['peak', 8], ['duet', 16]],
        afterglow: [['rest', 16], ['glow', 16], ['sparkle', 16]]
    };

    function looksFor(program) {
        const definition = DEFINITIONS[program];
        const looks = {};
        const make = (name, overrides) => {
            looks[name] = Object.freeze({ ...BASE, hue: definition.hue, ...definition.hall, ...overrides });
        };
        for (const [name, look] of Object.entries(definition.looks)) make(name, look);
        const rest = definition.looks.rest;
        make('countdownBase', { ...definition.looks.lift, intensity: 0.8, lightsActive: true, spotlightMode: 1 });
        make('silence', { ...rest, lightsActive: false, mirrorBallActive: false, laserSheetActive: false, washLevel: 0.25, windowGlow: 0.5 });
        make('releaseHit', definition.looks.peak);
        make('bdFall', { ...rest, intensity: 0.35, windowGlow: 1.25 });
        make('bdSheet', { ...rest, intensity: 0.45, laserSheetActive: !definition.calm, laserSheetMotion: 'vertical', laserSpeed: 0.2 });
        make('bdAurora', { ...definition.looks.sparkle, intensity: 0.55, spotlightSpeed: 0.2 });
        make('bdRise', { ...definition.looks.lift, intensity: [0.45, 0.8] });
        return looks;
    }

    /** Replace the director's looks, phrases and (for the calm identity) strobing set-pieces. */
    function build(show, program) {
        const definition = DEFINITIONS[program];
        show.looks = looksFor(program);
        for (const [name, cues] of Object.entries(PHRASES)) {
            show.movements[name] = { ...show.movements[name], cues: cues.map(([look, bars]) => ({ look, bars })) };
        }
        if (!definition.calm) return;
        for (const name of ['countdown', 'release']) {
            const piece = show.setPieces[name];
            show.setPieces[name] = {
                title: name === 'release' ? 'THE WINDOWS OPEN' : 'THE HALL HOLDS ITS BREATH',
                bars: piece.bars,
                onStart(director) {
                    director._applyLook(director.looks[name === 'release' ? 'releaseHit' : 'countdownBase']);
                    director._cue = { look: name === 'release' ? 'releaseHit' : 'countdownBase', bars: piece.bars };
                    director._cueStartBar = director._barCounter;
                },
                onBar() {}
            };
        }
    }

    /** Hall light for the current cue, or the program's standing look under manual control. */
    function hallLook(show) {
        const program = DEFINITIONS[show?.program] ? show.program : 'paradisoClassic';
        const definition = DEFINITIONS[program];
        const look = show && show.isDriving?.() ? show.looks[show._cue?.look] : null;
        return look && look.washLevel !== undefined ? look : definition.hall;
    }

    const ramp = (value, progress, fallback) => {
        if (value === undefined) return fallback;
        return Array.isArray(value) ? value[0] + (value[1] - value[0]) * progress : value;
    };

    const colourCache = new Map();

    // Module-level so the per-frame updater allocates no closures.
    function easeColour(target, hex, follow) {
        let goal = colourCache.get(hex);
        if (!goal) colourCache.set(hex, goal = BABYLON.Color3.FromHexString(hex));
        target.r += (goal.r - target.r) * follow;
        target.g += (goal.g - target.g) * follow;
        target.b += (goal.b - target.b) * follow;
    }

    const ease = (value, target, follow) => value + (target - value) * follow;

    // Club programs keep the architecture as a dim silhouette so the show carries the room; Architectural is the
    // house-lights look. `env` scales the environment reflections and `bounce` the shared ambient fill.
    const HOUSE = Object.freeze({
        club: Object.freeze({ env: 0.3, fill: 0.15, wash: 0.4, window: 0.7, bulb: 0.6, bounce: 0.35 }),
        lit: Object.freeze({ env: 1, fill: 1, wash: 1, window: 1, bulb: 1, bounce: 1 })
    });

    const ParadisoLighting = {
        /** Per frame: ease the hall's own light toward the cue, never flashing. */
        updateParadisoArchitecture(ctx) {
            const state = this._paradisoState;
            if (this.venueId !== 'paradiso' || !state?.fill) return;
            const dt = Math.min(0.1, Math.max(0, ctx?.dt || 0));
            const show = this.showDirector;
            const look = hallLook(show);
            const cue = show?._cue;
            const progress = cue && show.isDriving?.()
                ? Math.min(1, Math.max(0, (show._barCounter - show._cueStartBar) / Math.max(1, cue.bars))) : 0;
            const safe = this.photosensitiveSafeMode;
            const vj = this.vjDirector;
            // The hall follows the show master down to a dim house level: never fully black, so exits stay legible.
            const master = Math.max(0.12, Math.min(1.2, Number.isFinite(vj?.showMasterIntensity) ? vj.showMasterIntensity : 1));
            const blackout = vj?.blackoutUntil > performance.now() || show?._blackoutBeats > 0;
            const dim = blackout ? 0.12 : master;
            const pulse = safe ? 0 : Math.min(1, this.kickPulse || 0);
            const house = show?.program === 'architectural' ? HOUSE.lit : HOUSE.club;
            const current = state.current || (state.current = {
                windowGlow: house.window, washLevel: house.wash, fillLevel: 0.5 * house.fill, bulbLevel: house.bulb,
                env: house.env, bounce: house.bounce,
                wash: new BABYLON.Color3(1, 0.6, 0.3), fill: new BABYLON.Color3(1, 0.8, 0.55),
                par: new BABYLON.Color3(1, 0.7, 0.4)
            });
            // Slow enough that no cue change reads as a flash.
            const follow = 1 - Math.exp(-dt / (safe ? 1.4 : 0.6));
            current.windowGlow = ease(current.windowGlow, ramp(look.windowGlow, progress, 1) * dim * house.window, follow);
            current.washLevel = ease(current.washLevel, ramp(look.washLevel, progress, 0.8) * dim * house.wash, follow);
            current.fillLevel = ease(current.fillLevel,
                ramp(look.fillLevel, progress, 0.5) * Math.max(0.3, dim) * house.fill, follow);
            current.bulbLevel = ease(current.bulbLevel,
                ramp(look.bulbLevel, progress, 1) * Math.max(0.4, dim) * house.bulb, follow);
            current.env = ease(current.env, house.env, follow);
            current.bounce = ease(current.bounce, house.bounce, follow);
            const settings = this.isInVRMode ? this.vrSettings?.vr : this.vrSettings?.desktop;
            this.scene.environmentIntensity = (settings?.environmentIntensity ?? 0.4) * current.env;
            this._roomBounceScale = current.bounce;
            easeColour(current.wash, look.washColor || '#ff9a3c', follow);
            easeColour(current.fill, look.fillColor || '#ffc58a', follow);
            easeColour(current.par, look.parColor || '#ffb060', follow);

            const breathe = 1 + pulse * 0.08;
            for (const wash of state.washes) {
                const material = wash.material;
                material.emissiveColor.copyFrom(current.wash);
                const extra = wash.role === 'shaft' || wash.role === 'spill' ? current.windowGlow : current.washLevel;
                material.alpha = Math.min(1, wash.baseAlpha * extra * breathe);
            }
            for (let i = 0; i < state.glass.length; i++) {
                const level = 0.95 * current.windowGlow * (1 + pulse * 0.05);
                state.glass[i].material.albedoColor.set(level, level, level);
            }
            if (state.sideGlass) state.sideGlass.albedoColor.set(0.3 * current.windowGlow, 0.25 * current.windowGlow, 0.22 * current.windowGlow);
            if (this._paradisoBulbMat) {
                const b = current.bulbLevel * (1 + pulse * 0.1);
                this._paradisoBulbMat.emissiveColor.set(b, 0.72 * b, 0.38 * b);
            }
            if (state.parLens) state.parLens.emissiveColor.copyFrom(current.par).scaleInPlace(Math.min(1, current.washLevel / house.wash));
            state.fill.intensity = current.fillLevel;
            state.fill.diffuse.copyFrom(current.fill);
            if (state.stageLight) {
                state.stageLight.diffuse.copyFrom(current.par);
                // A floor under the wash keeps the DJ readable from the dance floor in quiet cues.
                state.stageLight.intensity = 11 + 10 * current.washLevel;
            }
        }
    };

    window.ParadisoShow = Object.freeze({ PROGRAMS, LABELS, META_KEYS, build, looksFor, hallLook, PHRASES });
    window.ParadisoLighting = ParadisoLighting;
})();
