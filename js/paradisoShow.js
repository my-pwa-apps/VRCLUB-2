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
    const META_KEYS = Object.freeze(['windowGlow', 'washColor', 'washLevel', 'fillColor', 'fillLevel', 'bulbLevel',
        'parColor', 'parLevel']);

    // Heads are 0..5: three per side truss, front to back.
    const whiteHeads = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`spotHead${i}Color`, 8]));
    // A bar-synced strobe: one corner per downbeat, so it accents the beams without washing them out.
    const accent = { strobesActive: true, strobeSync: 'bar', strobePattern: 'chase' };
    // Floor-spot chases (ParadisoSpots.PATTERN_NAMES): pattern, beats per step, level.
    const par = (parPattern, parRate, parLevel) => ({ parPattern, parRate, parLevel });

    const BASE = Object.freeze({
        intensity: 0.8, punch: 0.18, palette: 'analogous', colorLock: true,
        lightsActive: true, lasersActive: false, strobesActive: false, spotStrobeActive: false,
        mirrorBallActive: false, mirrorBallRaysActive: false, mirrorBallSpeed: 0.3,
        smokeActive: true, fogIntensity: 1.0, fogImmersion: 0, fogBurstMode: 'continuous',
        ledWallActive: false, ledPattern: 5, ledWallSpeed: 0.4,
        spotlightMode: 3, spotlightPattern: 1, spotlightSpeed: 0.4, laserSpeed: 0.4,
        laserSheetActive: false, spotSequence: 0, spotPrismActive: false,
        parSpotsActive: true, parPattern: 7, parRate: 4, parLevel: 0.6
    });

    const DEFINITIONS = {
        // The default, programmed as a VJ runs a night. Five acts in 8 and 16 bar phrases; one aerial idea at a time
        // (lasers, sheet, canopy or mirror ball); the moving heads go dark for the quiet pictures; the floor spots
        // step ever faster up the climb; strobes, white light and smoke bursts are kept for the drop. Colour tells
        // the story: amber, indigo, teal, red, gold, violet, magenta, white, and back to a warm sunrise.
        paradisoClassic: {
            hall: { windowGlow: 1, washColor: '#ff9a3c', washLevel: 0.9, fillColor: '#ffc58a', fillLevel: 0.55, bulbLevel: 1, parColor: '#ffb060', parLevel: 0.7 },
            hue: 0.085,
            countdown: par(5, 1, 0.9),
            looks: {
                // I - The doors open. Candlelight, first light toward the stage, a sky of mirror stars, a teal tide.
                intro: { intensity: 0.45, punch: 0.08, hue: 0.08, lightsActive: false, mirrorBallActive: true, mirrorBallSpeed: 0.1, fogIntensity: [1, 1.3], windowGlow: [0.7, 1.25], ...par(7, 8, [0.2, 0.55]) },
                glow: { intensity: [0.6, 0.75], punch: 0.12, hue: 0.05, spotlightMode: 1, spotlightPattern: 5, spotlightSpeed: 0.3, fogIntensity: 1.4, washColor: '#ff7a3c', ...par(1, 4, 0.6) },
                sparkle: { intensity: 0.75, punch: 0.1, hue: 0.64, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: [0.15, 0.35], washColor: '#3b4fd0', windowGlow: 0.6, fogIntensity: 1.5, ...par(6, 4, 0.45) },
                tide: { intensity: 0.75, punch: 0.14, hue: 0.5, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'lateral', laserSpeed: [0.16, 0.3], washColor: '#127a86', windowGlow: 0.6, fogIntensity: [1.5, 1.8], ...par(2, 4, 0.55) },

                // II - The heartbeat. Red implosions on the beat, then the gold groove with a flash on every bar,
                // a white call and response, and the violet vortex that keeps returning as the night's signature.
                heartbeat: { intensity: 0.82, punch: 0.34, hue: 0.985, spotlightMode: 1, spotlightPattern: 1, spotSequence: 2, spotSequenceRate: 1, washColor: '#a3141c', windowGlow: 0.55, fogIntensity: 1.3, ...par(5, 1, [0.65, 0.95]) },
                groove: { intensity: [0.78, 0.9], punch: 0.26, hue: 0.09, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.35, 0.55], spotSequence: 3, spotSequenceRate: 2, washLevel: 0.7, fogIntensity: 1.4, ...accent, ...par(0, 2, 0.85) },
                // The gold groove again, under a liquid sky that sways above the heads.
                sky: { intensity: [0.78, 0.88], punch: 0.24, hue: 0.47, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.4, spotSequence: 3, spotSequenceRate: 2, laserSheetActive: true, laserSheetMotion: 'lateral', laserSpeed: 0.3, washColor: '#10808a', windowGlow: 0.65, fogIntensity: [1.5, 1.8], ...accent, ...par(0, 2, 0.75) },
                duet: { intensity: 0.82, punch: 0.22, hue: 0.0, colorLock: false, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.45, ...whiteHeads, washColor: '#c8141c', windowGlow: 0.55, fogIntensity: 1.3, ...par(2, 2, 0.75) },
                vortex: { intensity: [0.8, 0.92], punch: 0.22, hue: 0.77, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: [0.25, 0.55], spotSequence: 1, spotSequenceRate: 1, lasersActive: true, laserSpeed: [0.2, 0.45], washColor: '#5b2fc0', windowGlow: 0.7, fogIntensity: [1.5, 1.9], ...par(4, 1, 0.9) },

                // III - The climb. The floor spots step every four beats, then two, then one; lasers join; a held breath
                // under a sheet of liquid light; then everything winds up to the countdown.
                climb4: { intensity: [0.7, 0.8], punch: 0.2, hue: 0.9, spotlightMode: 1, spotlightPattern: 5, spotlightSpeed: 0.45, washColor: '#b0208a', fogIntensity: 1.5, ...par(3, 4, 0.7) },
                climb2: { intensity: [0.8, 0.9], punch: 0.26, hue: 0.92, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.45, 0.7], spotSequence: 2, spotSequenceRate: 2, lasersActive: true, laserSpeed: [0.3, 0.5], washColor: '#c0207a', windowGlow: [0.8, 1.1], fogIntensity: 1.7, ...accent, ...par(3, 2, 0.85) },
                liquid: { intensity: 0.65, punch: 0.1, hue: 0.56, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.2, washColor: '#1a49c8', windowGlow: [1, 0.5], fogIntensity: [1.7, 2], ...par(7, 8, [0.4, 0.15]) },
                lift: { intensity: [0.72, 1], punch: 0.3, hue: 0.94, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.55, 0.95], spotSequence: 4, spotSequenceRate: 1, washLevel: [0.7, 1.15], windowGlow: [0.7, 1.35], fogIntensity: [1.5, 2], fogBurstMode: 'auto', ...accent, ...par(5, 1, [0.7, 1.15]) },

                // IV - The drop. White crossed beams over a red floor, rows thundering to the stage, a prism
                // kaleidoscope, a four bar storm and the drop again.
                peak: { intensity: 1, punch: 0.34, hue: 0.0, colorLock: false, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.8, ...whiteHeads, lasersActive: true, laserSpeed: 0.6, currentColorIndex: 0, windowGlow: 1.4, washColor: '#ff2a1a', washLevel: 1.1, fogIntensity: 1.7, fogBurstMode: 'auto', ...accent, ...par(0, 1, 1.15) },
                peakRows: { intensity: 0.95, punch: 0.32, hue: 0.61, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: 0.75, spotSequence: 2, spotSequenceRate: 1, lasersActive: true, laserSpeed: 0.55, washColor: '#1f4fe0', fogIntensity: 1.7, fogBurstMode: 'auto', ...accent, ...par(1, 1, 1.1) },
                kaleido: { intensity: 0.95, punch: 0.3, hue: 0.8, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.65, spotSequence: 5, spotSequenceRate: 1, laserCanopyActive: true, canopyMode: 1, canopyHarmony: true, spotPrismActive: true, washColor: '#b02fa0', fogIntensity: 1.8, ...accent, strobePattern: 'sides', ...par(4, 1, 1.05) },
                storm: { intensity: 1, punch: 0.3, hue: 0.6, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: false, mirrorBallSpeed: 0.7, strobesActive: true, strobeSync: 'beat', strobePattern: 'chase', washLevel: 0.25, windowGlow: 0.35, fogIntensity: 2, fogBurstMode: 'auto', parSpotsActive: false },

                // V - Sunrise. The mirror ball alone over slow breathing light; the warm glow of act I returns.
                rest: { intensity: 0.45, punch: 0.08, hue: 0.66, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.16, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.18, windowGlow: 1.2, washColor: '#3b3fb0', washLevel: 0.6, fogIntensity: 1.4, ...par(7, 8, 0.4) }
            },
            phrases: {
                arrival: [['intro', 8], ['glow', 8], ['sparkle', 8], ['tide', 8]],
                pulse: [['heartbeat', 8, true], ['groove', 16], ['vortex', 8], ['duet', 8], ['sky', 16], ['sparkle', 8]],
                ascent: [['climb4', 8], ['climb2', 8], ['vortex', 8], ['liquid', 8], ['lift', 8, true]],
                ignition: [['peak', 8], ['peakRows', 16], ['kaleido', 16], ['liquid', 8], ['storm', 4], ['peak', 8, true], ['vortex', 8]],
                afterglow: [['liquid', 16], ['rest', 16], ['glow', 16]]
            }
        },
        amsterdamTechno: {
            hall: { windowGlow: 0.55, washColor: '#8d0d12', washLevel: 0.65, fillColor: '#5a2226', fillLevel: 0.35, bulbLevel: 0.25, parColor: '#c21418', parLevel: 0.7 },
            hue: 0.0,
            looks: {
                intro: { intensity: 0.5, lightsActive: false, fogIntensity: 1.2, windowGlow: 0.75, ...par(7, 8, 0.3) },
                glow: { intensity: 0.7, spotlightMode: 3, spotlightPattern: 1, spotlightSpeed: 0.3, fogIntensity: 1.3, ...par(1, 4, 0.6) },
                groove: { intensity: 0.85, punch: 0.3, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, spotSequence: 1, spotSequenceRate: 2, fogIntensity: 1.3, ...par(0, 1, 0.85) },
                sparkle: { intensity: 0.85, punch: 0.28, colorLock: false, ...whiteHeads, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.4, washLevel: 0.35, ...par(5, 1, 0.8) },
                duet: { intensity: 0.8, lightsActive: false, lasersActive: true, laserSpeed: 0.45, hue: 0.98, fogIntensity: 1.5, ...par(4, 2, 0.7) },
                lift: { intensity: [0.65, 0.95], spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: [0.4, 1], lasersActive: true, laserSpeed: [0.35, 0.8], washLevel: [0.4, 0.9], fogIntensity: [1.2, 1.7], windowGlow: [0.4, 0.8], ...accent, ...par(3, 1, [0.5, 1]) },
                peak: { intensity: 1, punch: 0.38, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.9, lasersActive: true, laserSpeed: 0.75, ...accent, fogIntensity: 1.7, ...par(0, 1, 1.1) },
                peakRows: { intensity: 0.95, punch: 0.35, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.7, ...whiteHeads, spotSequence: 2, spotSequenceRate: 1, laserSheetActive: true, laserSheetMotion: 'lateral', fogIntensity: 1.5, ...accent, strobePattern: 'sides', ...par(4, 1, 1) },
                rest: { intensity: 0.4, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.22, windowGlow: 0.7, washLevel: 0.5, ...par(7, 8, 0.25) }
            }
        },
        houseDisco: {
            hall: { windowGlow: 0.9, washColor: '#c2378c', washLevel: 0.75, fillColor: '#ff9e70', fillLevel: 0.45, bulbLevel: 1.1, parColor: '#ff7fb0', parLevel: 0.7 },
            hue: 0.84,
            looks: {
                intro: { intensity: 0.55, hue: 0.1, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: false, washColor: '#ffac3c', ...par(6, 4, 0.45) },
                glow: { intensity: 0.72, hue: 0.11, spotlightMode: 1, spotlightPattern: 0, spotlightSpeed: 0.3, mirrorBallActive: true, mirrorBallRaysActive: false, ...par(2, 4, 0.65) },
                groove: { intensity: 0.85, hue: 0.84, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, mirrorBallActive: true, mirrorBallRaysActive: true, ...par(0, 2, 0.85) },
                sparkle: { intensity: 0.8, hue: 0.77, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.45, washColor: '#6b2fc0', ...par(6, 1, 0.8) },
                duet: { intensity: 0.85, hue: 0.12, spotlightMode: 1, spotlightPattern: 6, spotlightSpeed: 0.5, spotSequence: 3, spotSequenceRate: 2, mirrorBallActive: true, mirrorBallRaysActive: true, ...par(4, 2, 0.8) },
                lift: { intensity: [0.7, 0.95], hue: 0.9, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: [0.45, 0.9], mirrorBallActive: true, mirrorBallRaysActive: true, washLevel: [0.6, 1.1], windowGlow: [0.8, 1.2], ...accent, ...par(5, 1, [0.6, 1]) },
                peak: { intensity: 1, punch: 0.3, hue: 0.86, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.75, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.5, windowGlow: 1.2, ...accent, ...par(3, 1, 1.05) },
                peakRows: { intensity: 0.95, punch: 0.28, hue: 0.1, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.7, spotSequence: 4, spotSequenceRate: 2, mirrorBallActive: true, mirrorBallRaysActive: true, washColor: '#8b3fd0', ...accent, ...par(4, 1, 1) },
                rest: { intensity: 0.45, hue: 0.77, lightsActive: false, mirrorBallActive: true, mirrorBallRaysActive: true, mirrorBallSpeed: 0.18, windowGlow: 1.1, ...par(7, 8, 0.4) }
            }
        },
        trance: {
            hall: { windowGlow: 0.6, washColor: '#1a49c8', washLevel: 0.85, fillColor: '#3b5fa8', fillLevel: 0.42, bulbLevel: 0.3, parColor: '#2fc8e8', parLevel: 0.7 },
            hue: 0.6,
            looks: {
                intro: { intensity: 0.5, hue: 0.62, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.22, fogIntensity: 1.3, ...par(7, 8, 0.3) },
                glow: { intensity: 0.72, hue: 0.56, spotlightMode: 1, spotlightPattern: 0, spotlightSpeed: 0.3, fogIntensity: 1.3, ...par(1, 4, 0.6) },
                groove: { intensity: 0.85, hue: 0.52, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.55, lasersActive: true, laserSpeed: 0.4, fogIntensity: 1.4, ...par(1, 2, 0.85) },
                sparkle: { intensity: 0.78, hue: 0.5, lightsActive: false, laserCanopyActive: true, canopyMode: 5, laserSpeed: 0.35, fogIntensity: 1.3, ...par(4, 2, 0.6) },
                duet: { intensity: 0.85, hue: 0.64, spotlightMode: 1, spotlightPattern: 3, spotlightSpeed: 0.45, spotSequence: 4, spotSequenceRate: 2, spotPrismActive: true, washColor: '#3030b0', ...par(3, 2, 0.75) },
                lift: { intensity: [0.65, 1], hue: 0.55, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: [0.35, 1], lasersActive: true, laserSpeed: [0.3, 0.8], laserSheetActive: true, laserSheetMotion: 'lateral', washLevel: [0.5, 1.1], windowGlow: [0.5, 1.1], fogIntensity: [1.2, 1.7], ...accent, ...par(5, 1, [0.5, 1]) },
                peak: { intensity: 1, punch: 0.3, hue: 0.52, spotlightMode: 1, spotlightPattern: 2, spotlightSpeed: 0.85, lasersActive: true, laserSpeed: 0.8, laserCanopyActive: true, canopyMode: 1, canopyHarmony: true, fogIntensity: 1.7, windowGlow: 1, ...accent, ...par(4, 1, 1.05) },
                peakRows: { intensity: 0.95, punch: 0.25, hue: 0.6, spotlightMode: 1, spotlightPattern: 7, spotlightSpeed: 0.7, lasersActive: true, laserSpeed: 0.6, spotPrismActive: true, fogIntensity: 1.6, ...accent, ...par(0, 1, 1) },
                rest: { intensity: 0.42, hue: 0.62, lightsActive: false, laserSheetActive: true, laserSheetMotion: 'vertical', laserSpeed: 0.2, windowGlow: 0.9, washLevel: 0.7, ...par(7, 8, 0.25) }
            }
        },
        architectural: {
            hall: { windowGlow: 1.2, washColor: '#ffc47a', washLevel: 1, fillColor: '#ffe0bd', fillLevel: 1.05, bulbLevel: 0.9, parColor: '#ffd29a', parLevel: 0 },
            hue: 0.09,
            calm: true,
            looks: Object.fromEntries(['intro', 'glow', 'groove', 'sparkle', 'duet', 'lift', 'peak', 'peakRows', 'rest'].map(name => [name, {
                intensity: 0.55, punch: 0, lightsActive: name === 'sparkle' || name === 'duet', spotlightMode: 3,
                spotlightPattern: 1, spotlightSpeed: 0.12, smokeActive: false, fogIntensity: 0.5,
                windowGlow: name === 'rest' ? 1.35 : 1.15, washLevel: name === 'intro' ? 0.8 : 1,
                parSpotsActive: false, parLevel: 0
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
        make('countdownBase', { ...definition.looks.lift, intensity: 0.8, lightsActive: true, spotlightMode: 1, ...definition.countdown });
        make('silence', { ...rest, lightsActive: false, mirrorBallActive: false, laserSheetActive: false, washLevel: 0.25, windowGlow: 0.5 });
        make('releaseHit', definition.calm ? definition.looks.peak : { ...definition.looks.peak, strobeSync: 'beat' });
        make('bdFall', { ...rest, intensity: 0.35, windowGlow: 1.25 });
        make('bdSheet', { ...rest, intensity: 0.45, laserSheetActive: !definition.calm, laserSheetMotion: 'vertical', laserSpeed: 0.2 });
        make('bdAurora', { ...definition.looks.sparkle, intensity: 0.55, spotlightSpeed: 0.2 });
        // The breakdown stays strobe-free: its rise builds by speed and colour.
        make('bdRise', { ...definition.looks.lift, intensity: [0.45, 0.8], strobesActive: false, fogBurstMode: 'continuous' });
        return looks;
    }

    /** Replace the director's looks, phrases and (for the calm identity) strobing set-pieces. */
    function build(show, program) {
        const definition = DEFINITIONS[program];
        show.looks = looksFor(program);
        for (const [name, cues] of Object.entries(definition.phrases || PHRASES)) {
            show.movements[name] = { ...show.movements[name], cues: cues.map(([look, bars, punchIn]) => ({ look, bars, punchIn })) };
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
                env: house.env, bounce: house.bounce, parLevel: 0.7,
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
            current.parLevel = ease(current.parLevel, ramp(look.parLevel, progress, 0.7), follow);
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
            this.updateParadisoParSpots?.(dt, current.par, current.parLevel);
        }
    };

    window.ParadisoShow = Object.freeze({ PROGRAMS, LABELS, META_KEYS, build, looksFor, hallLook, PHRASES });
    window.ParadisoLighting = ParadisoLighting;
})();
