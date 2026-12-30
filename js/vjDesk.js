'use strict';
// The VJ desk at the DJ table: two angled touch panels either side of the DJ controller, for whoever takes over from
// the DJ. Mixed into VRClub.prototype by club_hyperrealistic.js.
//
//   left  SHOW    automatic show on/off, DJ presence and twelve personal lighting presets
// right LIGHTS every fixture on or off, plus spotlight movement, aim path, multi-beam filter and wall picture
//   centre PLAYER previous, play/pause, stop and next symbols above a seek strip in front of the mixer
//
// Every button says what it is and what it is doing now, on the panel itself (a headset shows no tooltip), and the
// panel's header always says who has the lights. The panels are one mesh each: a canvas texture redrawn only when
// something it shows changes, picked by mapping the hit point into the panel's own plane (like the VR seek bar), so a
// mouse click and a controller ray work the same way. All state changes go through the club's shared methods
// (toggleLightControl, resumeAutoShow, togglePeopleVisible, toggleAudioPlayback, the directors' macros); the desk only
// routes presses and draws what it reads.
//
// Touching any light control hands the lights to you (vjManualMode). They stay yours while you stand at the desk;
// once you walk away the usual idle timeout (VJ_TIMEOUT) hands them back, and AUTO SHOW does it at once.

const VJ_DESK = Object.freeze({
    width: 1.32,                 // metres, each panel
    depth: 0.62,                 // metres, along the slope
    tilt: Math.PI / 6,           // the far edge raised 30 degrees toward whoever stands at the desk
    centreX: 1.28,               // either side of the DJ controller (x -0.51..0.51)
    turn: 0.3,                   // each panel turned ~17 degrees toward the middle, where the operator stands
    lift: 0.03,                  // the front edge's height above the table top
    canvas: Object.freeze({ width: 1536, height: 720 }),
    // Where someone working the desk stands: on the riser, behind the decks.
    booth: Object.freeze({ x0: -3.2, x1: 3.2, z0: -20.2, z1: -17.6 }),
    transport: Object.freeze({
        width: 1,
        depth: 0.27,
        tilt: Math.PI / 12,
        lift: 0.025,
        canvas: Object.freeze({ width: 1024, height: 300 })
    }),
    redrawEvery: 0.2,            // seconds between checks for a changed panel
    pressMs: 160
});

/** The buttons, in canvas pixels. Pure data: tests read it to check the layout and the wiring. */
function vjDeskLayout(showStyleAvailable = true, hasLedWall = true, hasSheet = true) {
    const W = VJ_DESK.canvas.width, margin = 28, gap = 12, top = 136;
    const grid = (cols, rowHeights) => {
        const width = (W - margin * 2 - gap * (cols - 1)) / cols;
        const rows = [];
        let y = top;
        for (const height of rowHeights) { rows.push({ y, height }); y += height + gap; }
        return (col, row, span = 1) => ({
            x: Math.round(margin + col * (width + gap)), y: rows[row].y,
            w: Math.round(width * span + gap * (span - 1)), h: rows[row].height
        });
    };
    const rowHeights = [112, 100, 100, 100];
    const show = grid(3, rowHeights);
    const showActions = grid(3, rowHeights);
    const showTopActions = showStyleAvailable ? showActions : grid(2, rowHeights);
    const lights = grid(4, [82, 82, 82, 82, 82, 82]);
    const light = (id, label, control, col, row, colour, extra = {}) =>
        ({ id, panel: 'lights', kind: 'light', label, control, colour, rect: lights(col, row), ...extra });
    const playerMargin = 24, playerGap = 12;
    const playerWidth = (VJ_DESK.transport.canvas.width - playerMargin * 2 - playerGap * 3) / 4;
    const player = (id, label, action, col, colour, extra = {}) => ({
        id, panel: 'transport', page: 'player', kind: 'transport', label, action, colour,
        rect: {
            x: Math.round(playerMargin + col * (playerWidth + playerGap)),
            y: 132,
            w: Math.round(playerWidth),
            h: 72
        },
        ...extra
    });
    // The FX page: eight real knobs in a row (the whole cell is the control, the dial sits in its top half), and under them
    // a short-throw CROSSFADER (slide left to cut the music, right for full; a real DJ's quick fade) and CLEAR FX (every knob back to off).
    const knobWidth = (VJ_DESK.transport.canvas.width - playerMargin * 2 - playerGap * 7) / 8;
    const effect = (id, label, col, colour) => ({
        id, panel: 'transport', page: 'fx', kind: 'effect', effect: id, label, colour,
        rect: { x: Math.round(playerMargin + col * (knobWidth + playerGap)), y: 130, w: Math.round(knobWidth), h: 106 }
    });
    const fxRowWidth = VJ_DESK.transport.canvas.width - playerMargin * 2;
    const crossfaderWidth = 300;
    const effectCrossfader = (colour) => ({
        id: 'crossfader', panel: 'transport', page: 'fx', kind: 'crossfader', effect: 'channel', label: 'XFADE', colour,
        rect: { x: playerMargin, y: 244, w: crossfaderWidth, h: 50 }
    });
    const effectClear = (colour) => ({
        id: 'clearFx', panel: 'transport', page: 'fx', kind: 'effectClear', label: 'CLEAR FX', colour,
        rect: { x: playerMargin + crossfaderWidth + playerGap, y: 244, w: fxRowWidth - crossfaderWidth - playerGap, h: 50 }
    });
    return Object.freeze({
        show: Object.freeze([
            { id: 'auto', panel: 'show', kind: 'auto', label: 'AUTO SHOW', rect: showTopActions(0, 0), colour: '#19c37d' },
            { id: 'dj', panel: 'show', kind: 'dj', label: 'SEND DJ HOME', rect: showTopActions(1, 0), colour: '#7aa7ff' },
            { id: 'program', panel: 'show', kind: 'light', control: 'cycleShowProgram', label: 'SHOW STYLE', rect: showActions(2, 0), colour: '#b48cff' },
            { id: 'presetSelect', panel: 'show', kind: 'presetSelect', label: 'CHOOSE PRESET', rect: show(0, 1, 3), colour: '#b48cff' },
            { id: 'presetPrevious', panel: 'show', kind: 'presetPrevious', label: 'PREVIOUS SLOT', rect: show(0, 2), colour: '#b48cff' },
            { id: 'presetRecall', panel: 'show', kind: 'presetRecall', label: 'RECALL PRESET', rect: show(1, 2), colour: '#19c37d' },
            { id: 'presetNext', panel: 'show', kind: 'presetNext', label: 'NEXT SLOT', rect: show(2, 2), colour: '#b48cff' },
            { id: 'presetSave', panel: 'show', kind: 'presetSave', label: 'SAVE LIGHTING', rect: show(0, 3), colour: '#39d0ff' },
            { id: 'presetDelete', panel: 'show', kind: 'presetDelete', label: 'DELETE PRESET', rect: show(1, 3), colour: '#ff5d7a' },
            { id: 'presetManage', panel: 'show', kind: 'presetManage', label: 'NAME / TRANSFER', rect: show(2, 3), colour: '#b48cff' }
        ]),
        lights: Object.freeze([
            light('spots', 'SPOTS', 'lightsActive', 0, 0, '#ff8a1f'),
            light('lasers', 'LASERS', 'lasersActive', 1, 0, '#ff3048'),
            ...(hasSheet ? [
                light('sheet', 'LASER SHEET', 'laserSheetActive', 2, 0, '#38e870'),
                light('mirror', 'MIRROR BALL', 'mirrorBallActive', 3, 0, '#ffd23a')
            ] : [{ ...light('mirror', 'MIRROR BALL', 'mirrorBallActive', 2, 0, '#ffd23a'), rect: lights(2, 0, 2) }]),
            hasLedWall ? light('wall', 'LED WALL', 'ledWallActive', 0, 1, '#3aa0ff')
                : light('parSpots', 'FLOOR SPOTS', 'parSpotsActive', 0, 1, '#ffb060'),
            light('strobes', 'STROBES', 'strobesActive', 1, 1, '#f2f4ff'),
            light('smoke', 'SMOKE', 'smokeActive', 2, 1, '#b9b9ff'),
            light('flash', 'SPOT STROBE', 'spotStrobeActive', 3, 1, '#ff6ad5'),
            light('colour', 'SPOT COLOUR', 'changeColor', 0, 2, '#ff8a1f', { step: true }),
            light('moves', 'SPOT MOVES', 'cycleSpotMode', 1, 2, '#ff8a1f', { step: true }),
            light('aim', 'SPOT AIM PATH', 'cyclePattern', 2, 2, '#ff8a1f', { step: true }),
            light('prism', 'SPOT BEAM FILTER', 'spotPrismActive', 3, 2, '#39e0c8'),
            ...(hasLedWall ? [
                light('picture', 'WALL PICTURE', 'cycleLedPattern', 0, 3, '#3aa0ff', { step: true }),
                light('mono', 'LED MONO', 'ledMonochrome', 1, 3, '#d0d0d0')
            ] : [
                light('parPattern', 'FLOOR CHASE', 'cycleParPattern', 0, 3, '#ffb060', { step: true }),
                light('parRate', 'CHASE STEP', 'cycleParRate', 1, 3, '#ffb060', { step: true })
            ]),
            light('laserCanopy', 'LASER CANOPY', 'laserCanopyActive', 2, 3, '#38e870'),
            { id: 'strobePattern', panel: 'lights', kind: 'light', label: 'STROBE PATTERN', control: 'cycleStrobePattern', colour: '#f2f4ff', rect: lights(0, 4), step: true },
            light('canopyColour', 'CANOPY COLOUR', 'changeCanopyColor', 1, 4, '#38e870', { step: true }),
            light('canopyPattern', 'CANOPY PATTERN', 'cycleCanopyPattern', 2, 4, '#38e870', { step: true }),
            { id: 'spotRigPage', panel: 'lights', kind: 'lightsPage', targetPage: 'rig', label: 'SPOT RIG', colour: '#ff8a1f', rect: lights(3, 4) },
            { id: 'laserColour', panel: 'lights', kind: 'light', label: 'LASER COLOUR', control: 'changeLaserColor', colour: '#38e870', rect: lights(0, 5), step: true },
            { id: 'mirrorColour', panel: 'lights', kind: 'light', label: 'MIRROR COLOUR', control: 'changeMirrorBallColor', colour: '#ffd23a', rect: lights(1, 5), step: true },
            { id: 'matchColours', panel: 'lights', kind: 'light', label: 'MATCH ALL COLOURS', control: 'matchAllColors', colour: '#ffffff', rect: lights(2, 5), step: true },
            { id: 'lightSettings', panel: 'lights', kind: 'lightsPage', targetPage: 'settings', label: 'SETTINGS', colour: '#ffffff', rect: lights(3, 5) },
            { id: 'sheetSettings', panel: 'lights', kind: 'lightsPage', targetPage: 'sheet', label: hasSheet ? 'BRIGHTNESS / SHEET' : 'BRIGHTNESS', colour: '#38e870', rect: lights(3, 3) }
        ].map(button => Object.freeze({ ...button, page: 'fixtures' })).concat([
            { id: 'roofSettings', panel: 'lights', page: 'sheet', kind: 'lightsPage', targetPage: 'roof', label: 'ROOF LIGHTING', colour: '#b48cff', rect: lights(0, 4, 4), gashouderOnly: true },
            ...[
                ['roofOn', 'ROOF ON / OFF', 'toggleRoof'],
                ['roofBrightness', 'ROOF BRIGHTNESS', 'cycleRoofBrightness'],
                ['roofPattern', 'ROOF PATTERN', 'cycleRoofPattern'],
                ['roofColour', 'ROOF COLOUR', 'cycleRoofColor']
            ].map(([id, label, control], row) => ({
                id, panel: 'lights', page: 'roof', kind: 'light', control, label,
                colour: '#b48cff', rect: lights(0, row, 4), gashouderOnly: true
            })),
            { id: 'roofBack', panel: 'lights', page: 'roof', kind: 'lightsPage', targetPage: 'fixtures', label: 'BACK TO ALL LIGHTS', colour: '#ffffff', rect: lights(0, 5, 4), gashouderOnly: true },
            { id: 'spotBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleSpotBrightness', label: 'SPOT BRIGHTNESS', colour: '#ff8a1f', rect: lights(0, 0, 2) },
            { id: 'laserBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleLaserBrightness', label: 'LASER BRIGHTNESS', colour: '#38e870', rect: lights(2, 0, 2) },
            ...(hasSheet ? [{ id: 'sheetBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleSheetBrightness', label: 'SHEET BRIGHTNESS', colour: '#38e870', rect: lights(0, 1, 2) }] : []),
            hasLedWall
                ? { id: 'wallBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleLedBrightness', label: 'WALL BRIGHTNESS', colour: '#3aa0ff', rect: lights(2, 1, 2) }
                : { id: 'parBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleParBrightness', label: 'FLOOR SPOT BRIGHTNESS', colour: '#ffb060', rect: hasSheet ? lights(2, 1, 2) : lights(0, 1, 4) },
            { id: 'mirrorBrightness', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleMirrorBrightness', label: 'MIRROR BRIGHTNESS', colour: '#ffd23a', rect: lights(0, 3, 2) },
            ...(hasSheet ? [{ id: 'sheetSpeed', panel: 'lights', page: 'sheet', kind: 'light', control: 'cycleSheetSpeed', label: 'SHEET SPEED', colour: '#38e870', rect: lights(0, 2, 2) }] : []),
            { id: 'mirrorRays', panel: 'lights', page: 'sheet', kind: 'light', control: 'mirrorBallRaysActive', label: 'MIRROR BEAMS', colour: '#ffd23a', rect: hasSheet ? lights(2, 2, 2) : lights(0, 2, 4) },
            { id: 'denseSmoke', panel: 'lights', page: 'sheet', kind: 'light', control: 'toggleReducedShowSmoke', label: 'DENSE SHOW SMOKE FOR ME', colour: '#b9b9ff', rect: lights(2, 3, 2) },
            { id: 'sheetBack', panel: 'lights', page: 'sheet', kind: 'lightsPage', targetPage: 'fixtures', label: 'BACK TO ALL LIGHTS', colour: '#ffffff', rect: lights(0, 5, 4) },
            { id: 'spotTarget', panel: 'lights', page: 'rig', kind: 'lightsPage', targetPage: 'rigGroups', control: 'cycleSpotTarget', label: 'CHOOSE SPOTS', colour: '#ff8a1f', rect: lights(0, 0, 4) },
            { id: 'spotGroupOn', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'SELECTED ON/OFF', control: 'toggleSpotGroup', colour: '#ff8a1f', rect: lights(0, 1, 2) },
            { id: 'spotGroupColour', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'SELECTED COLOUR', control: 'cycleSpotGroupColor', colour: '#ff8a1f', rect: lights(2, 1, 2) },
            { id: 'spotGroupMotion', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'SELECTED AIM PATH', control: 'cycleSpotGroupMotion', colour: '#ff8a1f', rect: lights(0, 2, 4) },
            { id: 'spotSequence', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'LIGHT ORDER: ALL SIX SPOTS', control: 'cycleSpotSequence', colour: '#ff8a1f', rect: lights(0, 3, 4) },
            { id: 'spotRate', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'ORDER STEP EVERY', control: 'cycleSpotSequenceRate', colour: '#ff8a1f', rect: lights(0, 4, 2) },
            { id: 'spotReset', panel: 'lights', page: 'rig', kind: 'spotRig', label: 'RESET ALL SPOTS', control: 'resetSpotRig', colour: '#ff8a1f', rect: lights(2, 4, 2) },
            { id: 'spotRigBack', panel: 'lights', page: 'rig', kind: 'lightsPage', targetPage: 'fixtures', label: 'BACK TO ALL LIGHTS', colour: '#ffffff', rect: lights(0, 5, 4) },
            ...[
                ['ALL SIX', 0, 0, 2], ['LEFT SIDE', 2, 0], ['RIGHT SIDE', 3, 0],
                ['ENTRANCE ROW', 0, 1], ['MIDDLE ROW', 1, 1], ['DJ ROW', 2, 1],
                ['ENTRANCE LEFT', 0, 2], ['MIDDLE LEFT', 1, 2], ['DJ LEFT', 2, 2],
                ['ENTRANCE RIGHT', 0, 3], ['MIDDLE RIGHT', 1, 3], ['DJ RIGHT', 2, 3]
            ].map(([label, col, row, span]) => ({
                id: `spotPick${label.replaceAll(' ', '')}`, panel: 'lights', page: 'rigGroups',
                kind: 'spotGroup', label, colour: '#ff8a1f', rect: lights(col, row, span || 1)
            })),
            { id: 'spotGroupsBack', panel: 'lights', page: 'rigGroups', kind: 'lightsPage', targetPage: 'rig', label: 'BACK TO SPOT SETTINGS', colour: '#ffffff', rect: lights(0, 5, 4) },
            { id: 'brightness', panel: 'lights', page: 'settings', kind: 'fader', fader: 'brightness', label: 'WHOLE SHOW BRIGHTNESS', rect: lights(0, 0, 4), colour: '#ffffff' },
            { id: 'speed', panel: 'lights', page: 'settings', kind: 'fader', fader: 'speed', label: 'MOVEMENT SPEED', rect: lights(0, 1, 4), colour: '#39d0ff' },
            { id: 'safeMode', panel: 'lights', page: 'settings', kind: 'safeMode', label: 'SAFE MODE', rect: lights(0, 2, 2), colour: '#39d0ff' },
            { id: 'reset', panel: 'lights', page: 'settings', kind: 'reset', label: 'RESET LIGHTS', rect: lights(2, 2, 2), colour: '#9aa3b5' },
            { id: 'holdMode', panel: 'lights', page: 'settings', kind: 'holdMode', label: 'AFTER MY CHANGE', rect: lights(0, 3, 2), colour: '#19c37d' },
            { id: 'holdTiming', panel: 'lights', page: 'settings', kind: 'holdTiming', label: 'RETURN / SHUFFLE TIMING', rect: lights(2, 3, 2), colour: '#19c37d' },
            { id: 'fogAmount', panel: 'lights', page: 'settings', kind: 'light', label: 'SMOKE AMOUNT', control: 'cycleFogAmount', rect: lights(0, 4, 2), colour: '#b9b9ff', step: true },
            { id: 'fogMode', panel: 'lights', page: 'settings', kind: 'light', label: 'SMOKE OUTPUT', control: 'cycleFogMode', rect: lights(2, 4, 2), colour: '#b9b9ff', step: true },
            { id: 'settingsBack', panel: 'lights', page: 'settings', kind: 'lightsPage', targetPage: 'fixtures', label: 'BACK TO ALL LIGHTS', colour: '#ffffff', rect: lights(0, 5, 4) }
        ])),
        transport: Object.freeze([
            {
                id: 'playerPage', panel: 'transport', kind: 'playerPage', label: 'FX',
                colour: '#b48cff', rect: { x: 834, y: 28, w: 160, h: 70 }
            },
            player('previousSource', 'PREVIOUS', 'sourceStep', 0, '#7aa7ff', { icon: 'previous', delta: -1 }),
            player('playPause', 'PLAY / PAUSE', 'playPause', 1, '#19c37d', { icon: 'playPause' }),
            player('stop', 'STOP', 'stop', 2, '#ff5d7a', { icon: 'stop' }),
            player('nextSource', 'NEXT', 'sourceStep', 3, '#7aa7ff', { icon: 'next', delta: 1 }),
            {
                id: 'seek', panel: 'transport', page: 'player', kind: 'seek', label: 'SET POSITION', colour: '#7aa7ff',
                rect: { x: playerMargin, y: 212, w: VJ_DESK.transport.canvas.width - playerMargin * 2, h: 72 }
            },
            effect('lowpass', 'LOW PASS', 0, '#39d0ff'),
            effect('highpass', 'HIGH PASS', 1, '#7aa7ff'),
            effect('echo', 'ECHO', 2, '#b48cff'),
            effect('flanger', 'FLANGER', 3, '#ffb020'),
            effect('reverb', 'REVERB', 4, '#39e0c8'),
            effect('phaser', 'PHASER', 5, '#ff6ad5'),
            effect('sweep', 'NOISE SWEEP', 6, '#dfe8ff'),
            effect('gater', 'GATER', 7, '#ffd23a'),
            effectCrossfader('#ff5d7a'),
            effectClear('#9aa3b5')
        ])
    });
}

/** Where a fader's track runs inside its button rect (pixels), so pressing, dragging and drawing agree. */
function vjDeskFaderTrack(rect) {
    return { left: rect.x + 330, right: rect.x + rect.w - 170, y: rect.y + rect.h / 2 };
}

function vjDeskSeekTrack(rect) {
    return { left: rect.x + 28, right: rect.x + rect.w - 28, y: rect.y + 50 };
}

/**
 * The crossfader's throw (pixels, about a millimetre each on the panel): where the CENTRE of its cap sits at either end.
 * Short on purpose, like a real mixer's (about 9 cm), so one flick of the wrist or sweep of the ray goes from cut to full
 * and back for a quick mute; the cap is wide so it reads as a fader. The last 8% at each end is the end stop.
 */
const VJ_CROSSFADER = Object.freeze({ capW: 46, capH: 34, trackLeft: 150, throw: 90, endSnap: 0.08 });
function vjDeskCrossfaderTrack(rect) {
    const left = rect.x + VJ_CROSSFADER.trackLeft;
    return { left, right: left + VJ_CROSSFADER.throw, y: rect.y + rect.h / 2 };
}

// An effect knob sweeps 270 degrees like a real mixer pot: from 7:30 (off) clockwise to 4:30 (full).
//   wrist   a controller grabs a knob with its trigger and TURNS IT BY TWISTING THE WRIST: the knob follows the
//           controller's roll about its pointing axis, `wristGain` knob degrees per wrist degree (1.5, so a comfortable
//           half-turn of the wrist sweeps the whole dial). Holding the grip as well is fine control, `fine` of that,
//           as in Tribe XR's "low sensitivity" grab.
//   canvas  without a controller (a mouse, a touch screen) the knob follows the pointer circling its centre: a pointer
//           circling clockwise on screen (canvas y is down) turns it up.
const VJ_KNOB = Object.freeze({
    // 7:30 (off) clockwise to 4:30 (full), like a mixer pot; angles in canvas terms (0 = 3 o'clock, y down).
    start: Math.PI * 0.75, sweep: Math.PI * 1.5, radius: 28, grab: 56,
    wristGain: 1.5, fine: 0.5, aimTolerance: 0.4
});

/**
 * The real, 3D controls standing on the FX page (metres). A knob is a fluted metal cap on a dark collar with a coloured
 * top and a white pointer; the crossfader is a fader cap that slides in the slot the canvas draws. They are not pickable:
 * a ray goes through them to the panel behind, so pressing, twisting and sliding use exactly the canvas hit logic.
 * `ease` is the share of the way a knob closes toward its value each 1/60 s (a reset swings back instead of jumping).
 */
const VJ_KNOB3D = Object.freeze({ capR: 0.021, capH: 0.02, collarR: 0.027, collarH: 0.006, ease: 0.3 });
const VJ_FADER3D = Object.freeze({ w: 0.046, d: 0.03, h: 0.02 });

/**
 * The only haptics in the club: a short, light tick on the controller that holds a desk control, because a knob or a fader
 * has no physical resistance of its own. Taking hold, reaching an end stop (a knob at off or full, the fader at cut or full),
 * passing the fader's centre and a reset are felt; turning or sliding in between is not. Strength 0..1, duration in ms.
 */
const VJ_HAPTIC = Object.freeze({
    hover: Object.freeze({ strength: 0.1, ms: 6 }),
    grab: Object.freeze({ strength: 0.15, ms: 8 }),
    stop: Object.freeze({ strength: 0.35, ms: 18 }),
    centre: Object.freeze({ strength: 0.2, ms: 10 }),
    reset: Object.freeze({ strength: 0.5, ms: 25 })
});

/**
 * Reaching for a control by hand. `reach` is how close (metres, from the controller's grip to the middle of a knob cap or
 * the crossfader cap) a hand must be to touch it; a knob cap is only 4 cm across, so it is generous. `gain` is how many
 * knob degrees one degree of wrist twist makes when the hand is ON the knob: 1, the knob turns exactly as the hand does
 * (the ray's `VJ_KNOB.wristGain` makes sense only from a distance). The trigger, held as well, is fine control.
 */
const VJ_TOUCH = Object.freeze({ reach: 0.07, gain: 1 });

/**
 * Where a ray meets a panel's plane, in the panel's own metres (x along its width, y up its depth), or null when it
 * points away from or along the plane. `m` is the panel's INVERSE world matrix (a Babylon matrix array, row vectors); the
 * panel faces -z, so its plane is z = 0 in its own frame. Pure: it lets a held fader keep following the controller's
 * ray after the ray has left the panel, so a fast slide always lands on the end stop.
 */
function vjDeskPlanePoint(m, origin, direction) {
    const point = v => [v[0] * m[0] + v[1] * m[4] + v[2] * m[8] + m[12], v[0] * m[1] + v[1] * m[5] + v[2] * m[9] + m[13], v[0] * m[2] + v[1] * m[6] + v[2] * m[10] + m[14]];
    const vector = v => [v[0] * m[0] + v[1] * m[4] + v[2] * m[8], v[0] * m[1] + v[1] * m[5] + v[2] * m[9], v[0] * m[2] + v[1] * m[6] + v[2] * m[10]];
    const o = point(origin), d = vector(direction);
    if (Math.abs(d[2]) < 1e-6) return null;
    const t = -o[2] / d[2];
    if (!(t > 0)) return null;
    return { x: o[0] + d[0] * t, y: o[1] + d[1] * t };
}

/**
 * The signed twist, in radians, between two poses of one controller about its pointing axis: positive when its top
 * turns toward its right (clockwise, seen from behind it, like turning a knob). A pose is the controller's world
 * `right`, `up` and `forward` axes as plain [x, y, z] arrays. Pure, so it can be tested without a headset.
 */
function vjDeskWristTwist(before, now) {
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // Take the part of the new "up" that lies across the old pointing axis, then compare it with the old up and right.
    const along = dot(now.up, before.forward);
    const flat = [now.up[0] - before.forward[0] * along, now.up[1] - before.forward[1] * along, now.up[2] - before.forward[2] * along];
    const x = dot(flat, before.up), y = dot(flat, before.right);
    return x * x + y * y < 1e-9 ? 0 : Math.atan2(y, x);
}

/** A controller node's axes from its world matrix (rows of a Babylon matrix are the node's right, up and forward). */
function vjDeskAxes(node) {
    // Ask for a fresh matrix: Babylon only refreshes a node once per rendered frame, and a twist can be read between.
    const m = (typeof node.computeWorldMatrix === 'function' ? node.computeWorldMatrix(true) : node.getWorldMatrix()).m;
    const unit = (i) => {
        const l = Math.hypot(m[i], m[i + 1], m[i + 2]) || 1;
        return [m[i] / l, m[i + 1] / l, m[i + 2] / l];
    };
    return { right: unit(0), up: unit(4), forward: unit(8), origin: [m[12], m[13], m[14]] };
}

/** The dial's centre inside its cell: the top of the cell, centred, with its label beneath. */
function vjDeskKnob(rect) {
    return { x: rect.x + rect.w / 2, y: rect.y + 42, r: VJ_KNOB.radius };
}

function deskRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

const deskCss = colour => {
    const c = v => Math.round(255 * Math.min(1, Math.max(0, v || 0)));
    return colour ? `rgb(${c(colour.r)}, ${c(colour.g)}, ${c(colour.b)})` : '#000';
};

const vjDeskClock = seconds => {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const VJDesk = {
    /**
     * Build both panels on the DJ table. `top` is the table's surface height, `frontZ` its edge on the operator's side.
     */
    createVJDesk({ top, frontZ }) {
        if (!this.scene || !BABYLON.MeshBuilder || !BABYLON.DynamicTexture) return;
        const { width: W, depth: D, tilt, turn, centreX, lift } = VJ_DESK;
        const programs = window.ShowDirector?.programsForVenue?.(this.venueId)
            || (this.venueId === 'gashouder' ? ['gashouder'] : ['nocturne', 'aesthetic']);
        const layout = vjDeskLayout(programs.length >= 2, this.venueId !== 'paradiso', this.venueId !== 'paradiso');
        const housings = [];
        const createPanel = ({ id, width, depth, panelTilt, x, yaw, panelLift, frontOffset, canvas }) => {
            // A plane faces -z; tipping it back by (90 deg - tilt) about x lays it on the desk facing up and toward the
            // operator, with its texture's top along the far edge and its left on the operator's left. The yaw then
            // turns each panel toward the middle of the table.
            const mesh = BABYLON.MeshBuilder.CreatePlane(`vjDesk_${id}`, { width, height: depth }, this.scene);
            mesh.rotation.set(Math.PI / 2 - panelTilt, yaw, 0);
            mesh.computeWorldMatrix(true);
            const up = mesh.getDirection(BABYLON.Axis.Y);       // up the slope, toward the far edge
            const into = mesh.getDirection(BABYLON.Axis.Z);     // from the glass into the console
            const centre = new BABYLON.Vector3(x, top + panelLift, frontZ + frontOffset).addInPlace(up.scale(depth / 2));
            mesh.position.copyFrom(centre);
            mesh.isPickable = true;
            const texture = new BABYLON.DynamicTexture(`vjDeskTexture_${id}`, canvas, this.scene, true);
            texture.anisotropicFilteringLevel = 8;
            texture.hasAlpha = false;
            mesh.material = this.materialFactory.createStandardMaterial(`vjDeskMat_${id}`, {
                emissiveColor: [0, 0, 0], emissiveTexture: texture, disableLighting: true
            });
            mesh.computeWorldMatrix(true);
            mesh.freezeWorldMatrix();

            // A console body under the glass, so the desk reads as hardware from the dance floor too.
            const body = BABYLON.MeshBuilder.CreateBox(`vjDeskBody_${id}`, { width: width + 0.05, height: depth + 0.05, depth: 0.05 }, this.scene);
            body.position.copyFrom(centre).addInPlace(into.scale(0.029));
            body.rotation.copyFrom(mesh.rotation);
            if (id !== 'transport') housings.push(body);
            return { id, mesh, body, texture, buttons: layout[id], width, depth, canvas, signature: '' };
        };
        const panels = ['show', 'lights'].map(id => {
            const side = id === 'show' ? -1 : 1;   // the operator faces +z, so -x is on their left
            return createPanel({
                id, width: W, depth: D, panelTilt: tilt, x: side * centreX, yaw: side * turn,
                panelLift: lift, frontOffset: 0.03, canvas: VJ_DESK.canvas
            });
        });
        panels.push(createPanel({
            id: 'transport',
            width: VJ_DESK.transport.width,
            depth: VJ_DESK.transport.depth,
            panelTilt: VJ_DESK.transport.tilt,
            x: 0,
            yaw: 0,
            panelLift: VJ_DESK.transport.lift,
            frontOffset: -0.19,
            canvas: VJ_DESK.transport.canvas
        }));
        const transportHousing = panels.find(panel => panel.id === 'transport').body;
        transportHousing.name = 'vjDeskTransportHousing';
        transportHousing.material = this.materialFactory.getPreset('cdjBody');
        transportHousing.isPickable = false;
        transportHousing.freezeWorldMatrix();
        const housing = BABYLON.Mesh.MergeMeshes(housings, true);
        if (housing) {
            housing.name = 'vjDeskHousing';
            housing.material = this.materialFactory.getPreset('cdjBody');
            housing.isPickable = false;
            housing.freezeWorldMatrix();
        }
        this._vjDesk = { panels, housing, transportHousing, playerVisible: null, clock: 0, dirty: true, controls: null };
        this._vjDeskDrag = null;
        this._vjDeskSeek = null;
        this._vjDeskPressed = null;
        this._vjDeskPlayerPage = 'player';
        this._createVJDeskControls();
        this._applyVJDeskPlayerVisibility();
        for (const panel of panels) this._drawVJDeskPanel(panel);
    },

    /** The knobs and the crossfader as real meshes on the FX page (see VJ_KNOB3D). Failure leaves the canvas drawing in charge. */
    _createVJDeskControls() {
        const desk = this._vjDesk;
        const panel = desk && desk.panels.find(item => item.id === 'transport');
        const B = BABYLON;
        if (!panel || !B.MeshBuilder.CreateCylinder || !B.MeshBuilder.CreateBox || !B.TransformNode || !B.Color3) return;
        try {
            const K = VJ_KNOB3D, F = VJ_FADER3D, scene = this.scene, factory = this.materialFactory;
            const buttons = vjDeskLayout().transport;
            const knobButtons = buttons.filter(button => button.kind === 'effect');
            const fader = buttons.find(button => button.kind === 'crossfader');
            const lx = px => (px / panel.canvas.width - 0.5) * panel.width;
            const ly = py => (0.5 - py / panel.canvas.height) * panel.depth;
            // The panel is a plane facing -z: a control stands out of the glass toward -z. A holder turned -90 degrees about x
            // lays a cylinder's axis along -z and makes its local +z point up the panel (12 o'clock).
            const capMat = factory.createPBRMaterial('vjDeskKnobMat', {
                baseColor: [0.16, 0.17, 0.2], metallic: 0.7, roughness: 0.38, emissiveColor: [0.05, 0.055, 0.065]
            }, true);
            const collarMat = factory.createPBRMaterial('vjDeskCollarMat', { baseColor: [0.03, 0.03, 0.035], metallic: 0.9, roughness: 0.3 }, true);
            const markMat = factory.createStandardMaterial('vjDeskMarkMat', { emissiveColor: [1, 1, 1], disableLighting: true });
            const nodes = [];
            const mount = (node, parent) => {
                node.parent = parent;
                if (node.isPickable !== undefined) node.isPickable = false;
                return node;
            };

            const collars = knobButtons.map(button => {
                const k = vjDeskKnob(button.rect);
                const collar = B.MeshBuilder.CreateCylinder(`vjDeskCollar_${button.id}`, { diameter: K.collarR * 2, height: K.collarH, tessellation: 28 }, scene);
                collar.rotation.x = -Math.PI / 2;
                collar.position.set(lx(k.x), ly(k.y), -K.collarH / 2);
                return collar;
            });
            const collar = B.Mesh.MergeMeshes(collars, true);
            collar.name = 'vjDeskKnobCollars';
            collar.material = collarMat;
            nodes.push(mount(collar, panel.mesh));

            const knobs = knobButtons.map(button => {
                const k = vjDeskKnob(button.rect);
                const holder = new B.TransformNode(`vjDeskKnob_${button.id}`, scene);
                holder.parent = panel.mesh;
                holder.position.set(lx(k.x), ly(k.y), -(K.collarH + K.capH / 2));
                holder.rotation.x = -Math.PI / 2;
                const cap = mount(B.MeshBuilder.CreateCylinder(`vjDeskKnobCap_${button.id}`, {
                    diameterTop: K.capR * 2 * 0.88, diameterBottom: K.capR * 2, height: K.capH, tessellation: 24
                }, scene), holder);
                cap.material = capMat;
                const topMat = factory.createStandardMaterial(`vjDeskKnobTop_${button.id}`, { emissiveColor: B.Color3.FromHexString(button.colour), disableLighting: true });
                const top = mount(B.MeshBuilder.CreateCylinder(`vjDeskKnobTop_${button.id}`, { diameter: K.capR * 2 * 0.7, height: 0.0012, tessellation: 24 }, scene), cap);
                top.position.y = K.capH / 2 + 0.0006;
                top.material = topMat;
                const mark = mount(B.MeshBuilder.CreateBox(`vjDeskKnobMark_${button.id}`, { width: 0.0045, height: 0.0014, depth: K.capR * 0.78 }, scene), cap);
                mark.position.set(0, K.capH / 2 + 0.0014, K.capR * 0.42);
                mark.material = markMat;
                nodes.push(holder);
                return { id: button.id, effect: button.effect, holder, cap, shown: null };
            });

            const track = vjDeskCrossfaderTrack(fader.rect);
            const faderCap = mount(B.MeshBuilder.CreateBox('vjDeskFaderCap', { width: F.w, height: F.d, depth: F.h }, scene), panel.mesh);
            faderCap.material = capMat;
            faderCap.position.set(lx(track.left), ly(track.y), -F.h / 2 - 0.0005);
            const faderMark = mount(B.MeshBuilder.CreateBox('vjDeskFaderMark', { width: 0.003, height: F.d * 0.8, depth: 0.0014 }, scene), faderCap);
            faderMark.position.z = -F.h / 2 - 0.0007;
            faderMark.material = markMat;
            nodes.push(faderCap);

            nodes.forEach(node => node.setEnabled(false));
            desk.controls = {
                knobs, nodes, visible: false,
                fader: { cap: faderCap, left: lx(track.left), right: lx(track.right), shown: null }
            };
        } catch (error) {
            if (typeof log !== 'undefined') log.warn('VJ desk 3D controls unavailable:', error);
            desk.controls = null;
        }
    },

    /**
     * Per frame: show the real controls only on the FX page (and only while the desk's player is), turn each knob toward its
     * value (at once while somebody holds it) and put the fader cap where the level says.
     */
    _syncVJDeskControls(dt) {
        const desk = this._vjDesk, controls = desk && desk.controls;
        if (!controls) return;
        const visible = !!desk.playerVisible && this._vjDeskPlayerPage === 'fx';
        if (visible !== controls.visible) {
            controls.visible = visible;
            controls.nodes.forEach(node => node.setEnabled(visible));
            if (visible) desk.dirty = true;
        }
        if (!visible) return;
        const state = this._djEffectsState();
        const drag = this._vjDeskDrag;
        const k = 1 - Math.pow(1 - VJ_KNOB3D.ease, Math.max(0, Math.min(0.1, dt || 1 / 60)) * 60);
        for (const knob of controls.knobs) {
            const target = state[knob.effect] || 0;
            const held = !!(drag && drag.knob && drag.button.id === knob.id);
            let shown = knob.shown === null ? target : held ? target : knob.shown + (target - knob.shown) * k;
            if (Math.abs(shown - target) < 0.0005) shown = target;
            if (shown !== knob.shown) {
                knob.shown = shown;
                knob.cap.rotation.y = -VJ_KNOB.sweep / 2 + shown * VJ_KNOB.sweep;
            }
        }
        const level = Math.min(1, Math.max(0, state.channel === undefined ? 1 : state.channel));
        if (level !== controls.fader.shown) {
            controls.fader.shown = level;
            controls.fader.cap.position.x = controls.fader.left + level * (controls.fader.right - controls.fader.left);
        }
    },

    /** The panel and button under a pick, and the hit in canvas pixels; null when the pick is not on the desk. */
    _vjDeskHit(pickResult) {
        const desk = this._vjDesk;
        if (!desk || !pickResult || !pickResult.hit || !pickResult.pickedPoint) return null;
        const panel = desk.panels.find(item => item.mesh === pickResult.pickedMesh);
        if (!panel) return null;
        const local = BABYLON.Vector3.TransformCoordinates(pickResult.pickedPoint, panel.mesh.getWorldMatrix().clone().invert());
        const x = (local.x / panel.width + 0.5) * panel.canvas.width;
        const y = (0.5 - local.y / panel.depth) * panel.canvas.height;
        const button = panel.buttons.find(b => this._vjDeskButtonOnPage(b) &&
            x >= b.rect.x && x <= b.rect.x + b.rect.w && y >= b.rect.y && y <= b.rect.y + b.rect.h) || null;
        return { panel, button, x, y };
    },

    _vjDeskButtonOnPage(button) {
        if (button.gashouderOnly && this.venueId !== 'gashouder') return false;
        const programs = window.ShowDirector?.programsForVenue?.(this.venueId)
            || (this.venueId === 'gashouder' ? ['gashouder'] : ['nocturne', 'aesthetic']);
        if (button.control === 'cycleShowProgram' && programs.length < 2) return false;
        return !button.page || button.page === (button.panel === 'lights' ? this._vjDeskLightsPage || 'fixtures' : this._vjDeskPlayerPage || 'player');
    },

    _applyVJDeskPlayerVisibility() {
        const desk = this._vjDesk;
        if (!desk) return;
        const visible = !this.isPeopleVisible('dj');
        if (desk.playerVisible === visible) return;
        desk.playerVisible = visible;
        const panel = desk.panels.find(item => item.id === 'transport');
        if (panel) panel.mesh.setEnabled(visible);
        if (desk.transportHousing) desk.transportHousing.setEnabled(visible);
        if (!visible) {
            this._vjDeskDrag = null;
            this._vjDeskSeek = null;
            this._vjDeskPlayerPage = 'player';
        }
        desk.dirty = true;
    },

    /** Pointer down. Returns true when the desk took the press. */
    pressVJDesk(pickResult) {
        const hit = this._vjDeskHit(pickResult);
        if (!hit) return false;
        if (!hit.button) return true;
        // A hand already holds a control by touch: the trigger is its fine control, not a new grab.
        if (this._vjDeskDrag && this._vjDeskDrag.direct) return true;
        const button = hit.button;
        const reason = this._vjDeskDisabledReason(button);
        if (reason) { this.showErrorMessage(reason); return true; }
        this._vjDeskPressed = { id: button.id, until: performance.now() + VJ_DESK.pressMs };
        if (button.kind === 'fader') {
            if (this._vjDeskSetFader(button, hit.x)) this._vjDeskLockSlider({ panel: hit.panel, button }, pickResult);
        } else if (button.kind === 'crossfader') {
            const aimed = this._vjDeskControllerAt(pickResult && pickResult.pickedPoint);
            if (this._vjDeskSetCrossfader(button, hit.x, aimed && aimed.controller)) this._vjDeskLockSlider({ panel: hit.panel, button }, pickResult, aimed);
        } else if (button.kind === 'effect') {
            this._vjDeskGrabKnob(button, hit, pickResult);
        } else if (button.kind === 'seek') {
            if (this._vjDeskSetSeekPreview(button, hit.x)) this._vjDeskLockSlider({ panel: hit.panel, button }, pickResult);
        } else {
            this._runVJDeskButton(button);
        }
        if (this._vjDesk) this._vjDesk.dirty = true;
        return true;
    },

    /**
     * Start a slider drag. A controller that grabs a slider stays locked to it until the trigger is let go: while it is held
     * the fader follows the controller's ray on the panel's plane, on or off the panel (`ray`), so sweeping past the edge
     * of the glass lands on the end stop instead of stopping short. A mouse follows pointer moves over the panel.
     */
    _vjDeskLockSlider(drag, pickResult, aimed) {
        const found = aimed === undefined ? this._vjDeskControllerAt(pickResult && pickResult.pickedPoint) : aimed;
        if (found) {
            drag.ray = { controller: found.controller, node: found.node };
            this._vjDeskHaptic(found.controller, 'grab');
        }
        this._vjDeskDrag = drag;
    },

    /** Per frame while a controller holds a slider: set it from where the ray meets the panel's plane. */
    _vjDeskFollowRay() {
        const drag = this._vjDeskDrag, node = drag && drag.ray && drag.ray.node;
        if (!node || typeof node.getAbsolutePosition !== 'function') return false;
        const inverse = drag.panel.mesh.getWorldMatrix().clone().invert();
        const o = node.getAbsolutePosition(), d = node.getDirection(BABYLON.Axis.Z);
        const local = vjDeskPlanePoint(inverse.m, [o.x, o.y, o.z], [d.x, d.y, d.z]);
        if (!local) return false;
        const x = (local.x / drag.panel.width + 0.5) * drag.panel.canvas.width;
        if (drag.button.kind === 'seek') this._vjDeskSetSeekPreview(drag.button, x);
        else if (drag.button.kind === 'crossfader') this._vjDeskSetCrossfader(drag.button, x, drag.ray.controller);
        else this._vjDeskSetFader(drag.button, x);
        return true;
    },

    /** A short light tick on this controller (see VJ_HAPTIC). A mouse, or a controller with no actuator, feels nothing. */
    _vjDeskHaptic(controller, kind) {
        const profile = VJ_HAPTIC[kind], motion = controller && controller.motionController;
        if (!profile || !motion || typeof motion.pulse !== 'function') return;
        try {
            const result = motion.pulse(profile.strength, profile.ms);
            if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch (_) { /* no actuator on this controller */ }
    },

    /** The end stops and the centre detent: tick when a value reaches an end or crosses the middle. */
    _vjDeskFeel(controller, before, after, centre = false) {
        if (!controller || before === after) return;
        if ((after <= 0 && before > 0) || (after >= 1 && before < 1)) this._vjDeskHaptic(controller, 'stop');
        else if (centre && (before - 0.5) * (after - 0.5) < 0) this._vjDeskHaptic(controller, 'centre');
    },

    /** Pointer move: a fader or seek preview follows the pointer for as long as it stays on its panel. */
    dragVJDesk(pickResult) {
        const drag = this._vjDeskDrag;
        if (!drag || drag.ray) return;
        const hit = this._vjDeskHit(pickResult);
        if (!hit || hit.panel !== drag.panel) return;
        if (drag.button.kind === 'seek') this._vjDeskSetSeekPreview(drag.button, hit.x);
        else if (drag.button.kind === 'crossfader') this._vjDeskSetCrossfader(drag.button, hit.x);
        else if (drag.button.kind === 'effect') { if (!drag.controller) this._vjDeskTurnKnob(drag, hit); }
        else this._vjDeskSetFader(drag.button, hit.x);
        this._vjDesk.dirty = true;
    },

    releaseVJDesk(force) {
        // A hand that holds a control by touch lets go when its squeeze does (see _updateVJDeskTouch), not when a trigger does.
        if (!force && this._vjDeskDrag && this._vjDeskDrag.direct) return;
        const seek = this._vjDeskSeek;
        this._vjDeskDrag = null;
        this._vjDeskSeek = null;
        if (seek) this.seekAudioFraction(seek.fraction);
        if (this._vjDesk) this._vjDesk.dirty = true;
    },

    /** Set a fader from a pixel position along its track. Returns false when the guest may not change it. */
    _vjDeskSetFader(button, x) {
        if (!this.guardHostControl('lights')) return false;
        const track = vjDeskFaderTrack(button.rect);
        const f = Math.min(1, Math.max(0, (x - track.left) / (track.right - track.left)));
        if (button.fader === 'brightness') {
            if (this.vjDirector) this.vjDirector.setMasterIntensity(f);
        } else {
            this.setLightSpeed(0.1 + f * 1.9);
        }
        this.takeLightControl();
        return true;
    },

    /** Preview a timeline position while dragging. The shared player seeks once, on release. */
    _vjDeskSetSeekPreview(button, x) {
        if (!this.guardHostControl('music')) return false;
        const info = this.getPlaybackInfo();
        if (!info.seekable || !Number.isFinite(info.duration) || info.duration <= 0) {
            this.showErrorMessage('This set cannot be scrubbed: live streams have no timeline.');
            return false;
        }
        const track = vjDeskSeekTrack(button.rect);
        const fraction = Math.min(1, Math.max(0, (x - track.left) / (track.right - track.left)));
        this._vjDeskSeek = { fraction, position: fraction * info.duration };
        return true;
    },

    /** Why an effect control cannot be used right now (empty when it can); the panel shows the same words. */
    _vjDeskEffectBlocked() {
        if (this.liveInput?.active) return 'MIXER INPUT';
        if (this.multiplayer?.hasLiveEvent) return 'LIVE EVENT DJ';
        if (this.isPeopleVisible('dj')) return 'SEND DJ HOME';
        if (this._audioKind === 'soundcloud') return 'PLAYER AUDIO ONLY';
        return this.isFollowingHost() ? 'HOST ONLY' : '';
    },

    /**
     * The crossfader: the cap's centre follows the pointer along a short throw, and the PA level follows the cap at once
     * (the audio graph smooths it over ~25 ms, so a fast slide is a clean cut or swell, never a click). The last few percent
     * at each end snap to fully cut and fully open, like a real fader's end stops. Returns false when it cannot be used.
     */
    _vjDeskSetCrossfader(button, x, controller = null) {
        if (this._vjDeskEffectBlocked()) return false;
        const track = vjDeskCrossfaderTrack(button.rect);
        let f = Math.min(1, Math.max(0, (x - track.left) / (track.right - track.left)));
        const snap = VJ_CROSSFADER.endSnap;
        if (f < snap) f = 0; else if (f > 1 - snap) f = 1;
        const before = this._djEffectsState().channel;
        const ok = this.setDJEffect('channel', f);
        if (ok) this._vjDeskFeel(controller, before, f, true);
        return ok;
    },

    /** CLEAR FX: every knob back to off and the music unmuted, smoothly. */
    _vjDeskClearEffects() {
        if (this._vjDeskEffectBlocked() || !this.guardHostControl('music')) return false;
        this.resetDJEffects();
        if (this._vjDesk) this._vjDesk.dirty = true;
        return true;
    },

    /**
     * The quick default of a real mixer: a knob goes back to off, the crossfader to full. Returns true when the press was
     * about a desk control (even if it could not be changed right now), so the caller does not also use it for something else.
     */
    _vjDeskResetControl(button) {
        if (!button || (button.kind !== 'effect' && button.kind !== 'crossfader')) return false;
        if (this._vjDeskEffectBlocked()) return true;
        if (!this.setDJEffect(button.effect, button.kind === 'crossfader' ? 1 : 0)) return true;
        const drag = this._vjDeskDrag;
        if (drag && drag.button.id === button.id) drag.value = 0;
        if (this._vjDesk) this._vjDesk.dirty = true;
        return true;
    },

    /** A mouse right-click on the desk: reset the knob or crossfader under it. */
    resetVJDeskAt(pickResult) {
        const hit = this._vjDeskHit(pickResult);
        return !!(hit && this._vjDeskResetControl(hit.button));
    },

    /** A / X on a controller whose hand is on a knob or the crossfader, or whose ray is on one: reset it. False otherwise (then A / X jumps). */
    resetVJDeskFromController(motionController) {
        const desk = this._vjDesk;
        const panel = desk && desk.panels.find(item => item.id === 'transport');
        if (!panel || !panel.mesh.isEnabled() || (this._vjDeskPlayerPage || 'player') !== 'fx') return false;
        const controller = (this._xrControllers || []).find(item => item.motionController === motionController);
        // A hand on a control resets that control, as a double tap on a real mixer's knob would.
        const touch = this._vjDeskTouch && this._vjDeskTouch.hover;
        const handOn = controller && touch && controller.inputSource && touch[controller.inputSource.handedness];
        if (handOn && this._vjDeskResetControl(handOn.button)) {
            this._vjDeskHaptic(controller, 'reset');
            return true;
        }
        const node = controller && controller.pointer;
        if (!node || typeof node.getAbsolutePosition !== 'function') return false;
        const ray = new BABYLON.Ray(node.getAbsolutePosition().clone(), node.getDirection(BABYLON.Axis.Z).clone(), 4);
        const pick = this.scene.pickWithRay(ray, mesh => mesh === panel.mesh);
        if (!(pick && pick.hit && this.resetVJDeskAt(pick))) return false;
        this._vjDeskHaptic(controller, 'reset');
        return true;
    },

    /** The controller whose ray is on `point` (a world position), or null for a mouse or a touch. */
    _vjDeskControllerAt(point) {
        const controllers = this._xrControllers;
        if (!point || !controllers || !controllers.length) return null;
        let best = null, bestDistance = VJ_KNOB.aimTolerance;
        for (const controller of controllers) {
            const node = controller.pointer;
            if (!node || typeof node.getWorldMatrix !== 'function') continue;
            const axes = vjDeskAxes(node);
            const dx = point.x - axes.origin[0], dy = point.y - axes.origin[1], dz = point.z - axes.origin[2];
            const f = axes.forward;
            const along = dx * f[0] + dy * f[1] + dz * f[2];
            if (along <= 0) continue;
            const miss = Math.hypot(dx - f[0] * along, dy - f[1] * along, dz - f[2] * along);
            if (miss < bestDistance) { bestDistance = miss; best = { controller, node }; }
        }
        return best;
    },

    /** Is this controller's grip held? Holding it as well as the trigger is the half-speed fine control. */
    _vjDeskGripHeld(controller) {
        const component = controller && controller.motionController && controller.motionController.getComponent
            ? controller.motionController.getComponent('xr-standard-squeeze') : null;
        return !!(component && component.pressed);
    },

    /**
     * Take hold of a knob. Only the dial and a little margin around it can be grabbed. From a controller the knob then
     * turns with the twist of the wrist (see VJ_KNOB); from a mouse it follows the pointer circling its centre. Either
     * way it is relative to where it was grabbed, so it never jumps under the hand.
     */
    _vjDeskGrabKnob(button, hit, pickResult) {
        if (this._vjDeskEffectBlocked()) return false;
        const knob = vjDeskKnob(button.rect);
        const dx = hit.x - knob.x, dy = hit.y - knob.y;
        const distance = Math.hypot(dx, dy);
        if (distance > VJ_KNOB.grab) return false;
        const value = this._djEffectsState()[button.effect] || 0;
        const aimed = this._vjDeskControllerAt(pickResult && pickResult.pickedPoint);
        this._vjDeskDrag = {
            panel: hit.panel, button, knob: true, value, moved: false,
            controller: aimed ? aimed.controller : null,
            node: aimed ? aimed.node : null,
            pose: aimed ? vjDeskAxes(aimed.node) : null,
            last: distance > 8 ? Math.atan2(dy, dx) : null
        };
        if (aimed) this._vjDeskHaptic(aimed.controller, 'grab');
        return true;
    },

    /** Per frame while a controller holds a knob: turn it by however far the wrist has twisted since the last frame. */
    _vjDeskTwistKnob() {
        const drag = this._vjDeskDrag;
        if (!drag || !drag.controller || !drag.node) return false;
        const now = vjDeskAxes(drag.node);
        const twist = vjDeskWristTwist(drag.pose, now);
        drag.pose = now;
        if (!twist) return false;
        const fine = drag.direct ? this._vjDeskPressedComponent(drag.controller, 'xr-standard-trigger') : this._vjDeskGripHeld(drag.controller);
        const gain = (drag.direct ? VJ_TOUCH.gain : VJ_KNOB.wristGain) * (fine ? VJ_KNOB.fine : 1);
        const before = this._djEffectsState()[drag.button.effect] || 0;
        drag.value = Math.min(1, Math.max(0, drag.value + twist * gain / VJ_KNOB.sweep));
        if (Math.abs(twist) > 0.004) drag.moved = true;
        // A soft detent at zero, where a mixer's pot clicks into "off".
        const after = drag.value < 0.02 ? 0 : drag.value;
        const ok = this.setDJEffect(drag.button.effect, after);
        if (ok) this._vjDeskFeel(drag.controller, before, after);
        return ok;
    },

    /** A mouse or touch: the knob follows the pointer circling its centre. */
    _vjDeskTurnKnob(drag, hit) {
        const knob = vjDeskKnob(drag.button.rect);
        const dx = hit.x - knob.x, dy = hit.y - knob.y;
        if (Math.hypot(dx, dy) < 8) return false;   // straight over the spindle there is no angle to read
        const angle = Math.atan2(dy, dx);
        if (drag.last === null) { drag.last = angle; return false; }
        let delta = angle - drag.last;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        drag.last = angle;
        drag.value = Math.min(1, Math.max(0, drag.value + delta / VJ_KNOB.sweep));
        if (Math.abs(delta) > 0.02) drag.moved = true;
        // A soft detent at zero, where a mixer's pot clicks into "off".
        return this.setDJEffect(drag.button.effect, drag.value < 0.02 ? 0 : drag.value);
    },

    _runVJDeskButton(button) {
        const toast = text => this.showErrorMessage(text);
        if (!['presetSave', 'presetDelete'].includes(button.kind)) this._vjPresetConfirm = null;
        if (button.kind === 'lightsPage') {
            this._vjDeskLightsPage = button.targetPage;
            if (this._vjDesk) this._vjDesk.dirty = true;
            return;
        }
        if (button.kind === 'spotGroup') {
            const group = VRClubUI.SPOT_GROUPS.findIndex(item => item.name === button.label);
            if (this.selectSpotRigGroup(group)) this._vjDeskLightsPage = 'rig';
            if (this._vjDesk) this._vjDesk.dirty = true;
            return;
        }
        if (button.kind.startsWith('preset')) { this._runVJDeskPreset(button); return; }
        if (button.kind === 'spotRig') {
            this.toggleLightControl(button.control);
            if (this._vjDesk) this._vjDesk.dirty = true;
            return;
        }
        // Guests can hide the resident DJ personally; the host's preference also decides the room's DJ presence.
        if (button.kind === 'dj') {
            const here = this.togglePeopleVisible('dj');
            toast(this._roomDJVisible === false ? 'The host has sent the room DJ home. Your own DJ preference is saved.'
                : here ? 'The DJ is back at the decks' : 'The DJ has gone home: the decks are yours');
            return;
        }
        if (button.kind === 'music') { this._vjDeskMusic(); return; }
        if (button.kind === 'safeMode') {
            this.setPhotosensitiveSafeMode(!this.photosensitiveSafeMode);
            toast(`Photosensitive Safe Mode: ${this.photosensitiveSafeMode ? 'on' : 'off'}`);
            return;
        }
        if (button.kind === 'playerPage') {
            this._vjDeskPlayerPage = this._vjDeskPlayerPage === 'fx' ? 'player' : 'fx';
            if (this._vjDesk) this._vjDesk.dirty = true;
            return;
        }
        if (button.kind === 'effectClear') { this._vjDeskClearEffects(); return; }
        if (button.kind === 'transport') { this._runVJDeskTransport(button); return; }
        // What happens after YOUR change is a personal setting, like the DJ: it never needs the host.
        if (button.kind === 'holdMode') { this.cycleLightHoldMode(); toast(`After my change: ${this.lightHoldSummary()}`); return; }
        if (button.kind === 'holdTiming') {
            if (this.lightHold.mode === 'keep') { toast('Kept lights have no timer: choose RETURN TO AUTO or SHUFFLE first'); return; }
            this.cycleLightHoldTiming();
            toast(`After my change: ${this.lightHoldSummary()}`);
            return;
        }
        if (button.control === 'toggleReducedShowSmoke') {
            this.toggleLightControl(button.control);
            return;
        }
        if (!this.guardHostControl('lights')) return;
        const show = this.showDirector;
        switch (button.kind) {
            case 'auto':
                if (!this.vjManualMode && show?.enabled !== false) {
                    if (Number.isFinite(this.masterIntensity) && this.vjDirector) {
                        this.vjDirector.targetMasterIntensity = this.masterIntensity;
                    }
                    this.takeLightControl();
                    toast(`Auto show off: the current lighting keeps moving. ${this.lightHoldSummary()}`);
                } else {
                    this.resumeAutoShow();
                    toast('Auto show on: the automatic show has the lights again');
                }
                return;
            case 'reset':
                this.resetVJControls();
                toast('Lights reset: the automatic show has them again');
                return;
            case 'light': this.toggleLightControl(button.control); return;
        }
    },

    _lightingPresetStore() {
        return this.lightingPresets || (this.lightingPresets = new window.LightingPresets(this));
    },

    _runVJDeskPreset(button) {
        try {
            const presets = this._lightingPresetStore(), slot = presets.selected;
            if (button.kind === 'presetManage') {
                presets.openManager().catch(error => this.showErrorMessage(`Could not open presets: ${error.message}`));
                return;
            }
            if (['presetPrevious', 'presetNext', 'presetSelect'].includes(button.kind)) {
                presets.selected = (slot + (button.kind === 'presetPrevious' ? 11 : 1)) % 12;
                this._vjPresetConfirm = null;
            } else if (button.kind === 'presetRecall') {
                presets.recall(slot);
                this._vjPresetConfirm = null;
            } else {
                const replacing = button.kind === 'presetSave' && !!presets.slots[slot];
                const deleting = button.kind === 'presetDelete';
                if (replacing || deleting) {
                    const pending = this._vjPresetConfirm;
                    if (!pending || pending.kind !== button.kind || pending.slot !== slot || performance.now() > pending.until) {
                        this._vjPresetConfirm = { kind: button.kind, slot, until: performance.now() + 4000 };
                        this.showErrorMessage(`Press ${deleting ? 'DELETE PRESET' : 'SAVE LIGHTING'} again within 4 seconds to ${deleting ? 'delete' : 'replace'} slot ${slot + 1}`);
                        return;
                    }
                }
                if (deleting) presets.remove(slot);
                else presets.save(slot);
                this._vjPresetConfirm = null;
                this.showErrorMessage(deleting ? `Preset slot ${slot + 1} cleared` : `Lighting saved in slot ${slot + 1}. Your lights have not changed.`);
            }
            if (this._vjDesk) this._vjDesk.dirty = true;
        } catch (error) {
            this.showErrorMessage(`Could not use presets: ${error.message}`);
        }
    },

    /** Play or pause; with nothing loaded yet, play the user's selected saved set. */
    _vjDeskMusic() {
        if (!this.guardHostControl('music')) return;
        const audio = this.audioElement;
        if (audio && audio.src) { this.toggleAudioPlayback(); return; }
        if (this.musicLibrary && this.musicLibrary.current()) {
            Promise.resolve(this.musicLibrary.play()).catch(error => this.showErrorMessage(`Could not start the music: ${error.message}`));
        } else {
            this.showErrorMessage('No music yet: use ADD LINKS in the Music menu to save your own set.');
        }
    },

    _runVJDeskTransport(button) {
        if (!this.guardHostControl('music')) return;
        if (button.action === 'sourceStep') {
            if (!this._vjDeskHasMultipleSources()) {
                this.showErrorMessage('Add another saved set or load a folder with more than one audio file.');
                return;
            }
            Promise.resolve(this.stepAudioSource(button.delta))
                .then(() => { if (this._vjDesk) this._vjDesk.dirty = true; })
                .catch(error => this.showErrorMessage(`Could not change the set: ${error.message}`));
            return;
        }
        if (button.action === 'stop') {
            this.stopAudioPlayback();
            return;
        }
        const audio = this.audioElement;
        if ((audio && audio.src) || this._stoppedAudioSource) {
            const info = this.getPlaybackInfo();
            this.setAudioPlayback(!info.playing);
            return;
        }
        const selected = this.musicLibrary && this.musicLibrary.current();
        if (!selected) {
            this.showErrorMessage('No music yet: open Music and add a link, file or folder.');
            return;
        }
        Promise.resolve(this.musicLibrary.play())
            .then(() => { if (this._vjDesk) this._vjDesk.dirty = true; })
            .catch(error => this.showErrorMessage(`Could not start the set: ${error.message}`));
    },

    _vjDeskHasMultipleSources() {
        if (this._localPlaylist) return this._localPlaylist.order.length > 1;
        return !!(this.musicLibrary && this.musicLibrary.items && this.musicLibrary.items.length > 1);
    },

    /** Is the player standing at the desk (on the riser, behind the decks)? */
    _operatorAtVJDesk() {
        const camera = typeof this._playerCamera === 'function' ? this._playerCamera() : (this.scene && this.scene.activeCamera);
        const p = camera && (camera.globalPosition || camera.position);
        if (!p) return false;
        if (this.venueId === 'paradiso') {
            const P = window.PARADISO_VENUE;
            return Math.abs(p.x - P.dj.x) <= 2.4 && p.y > P.stage.height + 0.6 &&
                p.z >= P.dj.tableZ - 2.2 && p.z <= P.dj.tableZ + 0.5;
        }
        if (this.venueId === 'gashouder' && window.GASHOUDER_VENUE) {
            const stage = window.GASHOUDER_VENUE.stage;
            return Math.abs(p.x - stage.x) <= 3.4 && p.z >= stage.consoleZ - 2.6 && p.z <= stage.consoleZ + 0.8;
        }
        const b = VJ_DESK.booth;
        return p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1;
    },

    /**
     * Where a hand rests on a control (a knob's cap, the crossfader's cap where its level puts it), in world space, into
     * `out`; false when the button is neither. Used to draw the hand ON a held control and to find the control a reaching
     * hand is near.
     */
    _vjDeskSpot(panel, button, out) {
        if (!panel || !panel.mesh || !button) return false;
        let px, py, depth;
        if (button.kind === 'effect') {
            const knob = vjDeskKnob(button.rect);
            px = knob.x; py = knob.y;
            depth = -(VJ_KNOB3D.collarH + VJ_KNOB3D.capH);
        } else if (button.kind === 'crossfader') {
            const track = vjDeskCrossfaderTrack(button.rect);
            const value = Math.min(1, Math.max(0, this._djEffectsState().channel));
            px = track.left + value * (track.right - track.left); py = track.y;
            depth = -VJ_FADER3D.h;
        } else {
            return false;
        }
        const point = out._p || (out._p = new BABYLON.Vector3());
        BABYLON.Vector3.TransformCoordinatesFromFloatsToRef(
            (px / panel.canvas.width - 0.5) * panel.width, (0.5 - py / panel.canvas.height) * panel.depth, depth,
            panel.mesh.getWorldMatrix(), point);
        out.x = point.x; out.y = point.y; out.z = point.z;
        return true;
    },

    /** The spot of the control a held drag is on (a controller's grab or locked slide), or false. */
    _vjDeskHandSpot(drag, out) {
        if (!drag) return false;
        const held = (drag.knob && drag.controller) || (drag.button && drag.button.kind === 'crossfader' && (drag.ray || drag.hand));
        return !!held && this._vjDeskSpot(drag.panel, drag.button, out);
    },

    /** Is this controller component (`xr-standard-trigger`, `xr-standard-squeeze`) pressed? */
    _vjDeskPressedComponent(controller, id) {
        const motion = controller && controller.motionController;
        const component = motion && motion.getComponent ? motion.getComponent(id) : null;
        return !!(component && component.pressed);
    },

    /**
     * Reaching for a control with your hand. Within `VJ_TOUCH.reach` of a knob cap or the crossfader cap the control lights up
     * and the controller ticks; SQUEEZING there (a new squeeze, not a hand that arrived already squeezing) takes hold, and
     * letting go of the squeeze lets go. The ray still works as before for anything out of reach; a hand that holds a
     * control keeps it, so the trigger is free for fine control while it is held.
     */
    _updateVJDeskTouch(checkProximity = true) {
        const touch = this._vjDeskTouch || (this._vjDeskTouch = {
            hover: { left: null, right: null }, squeezed: { left: false, right: false }, spot: {}
        });
        const drag = this._vjDeskDrag;
        const desk = this._vjDesk;
        const panel = desk && desk.panels.find(item => item.id === 'transport');
        const live = checkProximity && !!panel && this.isInVRMode && !!desk.playerVisible && this._vjDeskPlayerPage === 'fx' && !this._vjDeskEffectBlocked();
        if (drag && drag.direct) {
            if (!live || !drag.hand || !this._vjDeskPressedComponent(drag.hand.controller, 'xr-standard-squeeze')) this.releaseVJDesk(true);
            return;
        }
        const controllers = this._xrControllers || [];
        for (const side of ['left', 'right']) {
            const before = touch.hover[side];
            const controller = controllers.find(item => item && item.inputSource && item.inputSource.handedness === side);
            // The squeeze is tracked everywhere, so a hand that arrives already squeezing is not a new grab.
            const squeezed = !!controller && this._vjDeskPressedComponent(controller, 'xr-standard-squeeze');
            const wasSqueezed = touch.squeezed[side];
            touch.squeezed[side] = squeezed;
            let found = null;
            if (live && !drag) {
                const grip = controller && (controller.grip || controller.pointer);
                if (grip && typeof grip.getAbsolutePosition === 'function') {
                    const p = grip.getAbsolutePosition();
                    let best = VJ_TOUCH.reach;
                    for (const button of panel.buttons) {
                        if (button.page !== 'fx' || (button.kind !== 'effect' && button.kind !== 'crossfader')) continue;
                        if (!this._vjDeskSpot(panel, button, touch.spot)) continue;
                        const d = Math.hypot(p.x - touch.spot.x, p.y - touch.spot.y, p.z - touch.spot.z);
                        if (d < best) { best = d; found = { button, controller, panel }; }
                    }
                }
            }
            if (found && (!before || before.button.id !== found.button.id)) this._vjDeskHaptic(found.controller, 'hover');
            if (found && squeezed && !wasSqueezed) this._vjDeskTakeHold(found.panel, found.button, found.controller);
            const changed = (before && before.button.id) !== (found && found.button.id);
            touch.hover[side] = found;
            if (changed && desk) desk.dirty = true;
        }
    },

    /** A hand takes hold of a knob or the crossfader by touch. */
    _vjDeskTakeHold(panel, button, controller) {
        const node = controller.pointer || controller.grip;
        if (!node) return;
        if (button.kind === 'effect') {
            this._vjDeskDrag = {
                panel, button, knob: true, direct: true, value: this._djEffectsState()[button.effect] || 0, moved: false,
                controller, node, pose: vjDeskAxes(node), last: null, hand: { controller }
            };
        } else {
            // The cap stays where it is under the hand: the slide is relative to where the hand took hold.
            const hand = controller.grip || node;
            const handX = this._vjDeskHandCanvasX(panel, hand);
            const track = vjDeskCrossfaderTrack(button.rect);
            const value = Math.min(1, Math.max(0, this._djEffectsState().channel));
            this._vjDeskDrag = {
                panel, button, direct: true, hand: { controller, node: hand, offset: track.left + value * (track.right - track.left) - (handX || 0) }
            };
        }
        this._vjDeskHaptic(controller, 'grab');
        if (this._vjDesk) this._vjDesk.dirty = true;
    },

    /** Where a node is along a panel's width, in canvas pixels. */
    _vjDeskHandCanvasX(panel, node) {
        const p = node.getAbsolutePosition();
        const local = BABYLON.Vector3.TransformCoordinates(p, panel.mesh.getWorldMatrix().clone().invert());
        return (local.x / panel.width + 0.5) * panel.canvas.width;
    },

    /** Per frame while a hand holds the crossfader by touch: the cap goes where the hand goes, along the slot. */
    _vjDeskFollowHand() {
        const drag = this._vjDeskDrag;
        if (!drag || !drag.direct || drag.button.kind !== 'crossfader' || !drag.hand || !drag.hand.node) return false;
        const x = this._vjDeskHandCanvasX(drag.panel, drag.hand.node) + drag.hand.offset;
        return this._vjDeskSetCrossfader(drag.button, x, drag.hand.controller);
    },

    /**
     * Per frame: ease each hand onto the control it is holding. `_handPose` reads `_vjDeskHandHold[side]`: the body, the
     * mirror reflection and what other guests see all draw the hand on the knob or the fader cap while the trigger is held,
     * and let it go again over a moment when it is released.
     */
    _updateVJDeskHands(dt) {
        const hold = this._vjDeskHandHold || (this._vjDeskHandHold = {
            left: { amount: 0, x: 0, y: 0, z: 0 }, right: { amount: 0, x: 0, y: 0, z: 0 }
        });
        const drag = this._vjDeskDrag;
        const controller = drag && ((drag.knob && drag.controller) || (drag.ray && drag.ray.controller) || (drag.hand && drag.hand.controller));
        const side = controller && controller.inputSource ? controller.inputSource.handedness : null;
        const step = Math.max(0, Math.min(0.1, dt || 1 / 60));
        for (const name of ['left', 'right']) {
            const h = hold[name];
            const holding = name === side && this._vjDeskHandSpot(drag, h);
            h.amount += ((holding ? 1 : 0) - h.amount) * (1 - Math.exp(-step / (holding ? 0.07 : 0.12)));
            if (h.amount < 0.002) h.amount = 0;
        }
    },

    /** Per frame: keep the lights with whoever stands at the desk, and redraw a panel when what it shows changes. */
    updateVJDesk(ctx) {
        const desk = this._vjDesk;
        if (!desk) return;
        this._applyVJDeskPlayerVisibility();
        const camera = this.scene?.activeCamera || this.camera;
        const canCheckView = camera && typeof camera.isInFrustum === 'function';
        const inView = !canCheckView || desk.panels.some(panel =>
            panel.mesh && (!panel.mesh.isEnabled || panel.mesh.isEnabled()) && camera.isInFrustum(panel.mesh));
        if (desk.inView !== inView) {
            desk.inView = inView;
            if (inView) desk.dirty = true;
        }
        const now = performance.now();
        if (this.vjManualMode && this._operatorAtVJDesk()) this.lastVJInteraction = now / 1000;
        if (this._vjDeskPressed && now > this._vjDeskPressed.until) {
            this._vjDeskPressed = null;
            desk.dirty = true;
        }
        if (!inView && !this._vjDeskDrag) {
            this._updateVJDeskTouch(false);
            this._updateVJDeskHands(ctx && ctx.dt);
            desk.clock = VJ_DESK.redrawEvery;
            return;
        }
        // A knob held by a controller follows its wrist every frame, even when the ray itself barely moves.
        this._updateVJDeskTouch();
        if (this._vjDeskDrag && this._vjDeskDrag.controller && this._vjDeskTwistKnob()) desk.dirty = true;
        if (this._vjDeskDrag && this._vjDeskDrag.ray && this._vjDeskFollowRay()) desk.dirty = true;
        if (this._vjDeskDrag && this._vjDeskDrag.direct && this._vjDeskFollowHand()) desk.dirty = true;
        this._syncVJDeskControls(ctx && ctx.dt);
        this._updateVJDeskHands(ctx && ctx.dt);
        desk.clock -= (ctx && ctx.dt) || 0;
        if (!inView) {
            desk.clock = VJ_DESK.redrawEvery;
            return;
        }
        if (desk.clock > 0 && !desk.dirty) return;
        desk.clock = VJ_DESK.redrawEvery;
        for (const panel of desk.panels) {
            const signature = this._vjDeskSignature(panel);
            if (desk.dirty || signature !== panel.signature) {
                panel.signature = signature;
                this._drawVJDeskPanel(panel);
            }
        }
        desk.dirty = false;
    },

    /** Who has the lights, in words, for the SHOW panel's header. */
    _vjDeskStatus() {
        if (this.multiplayer?.followingLights || (this.isFollowingHost() && !this.multiplayer?.canControlLights?.())) {
            const host = (this.multiplayer.hostName() || 'The host').toUpperCase();
            const vj = this.multiplayer.client?.peers.get(this.multiplayer.client.vjId)?.name;
            return { tone: 'host', title: `${(vj || host).toUpperCase()} HAS THE LIGHTS`, detail: 'LIGHTS-ONLY PASS. MUSIC AND HOST TOOLS STAY WITH THE HOST.' };
        }
        if (this.vjManualMode) {
            const hold = this.lightHold || { mode: 'resume' };
            let detail = 'PRESS AUTO SHOW TO HAND THE LIGHTS BACK';
            if (hold.mode === 'keep') {
                detail = 'KEPT AS YOU SET THEM. PRESS AUTO SHOW TO HAND THEM BACK';
            } else if (hold.mode === 'shuffle') {
                detail = `COLOURS SHUFFLE EVERY ${hold.shuffle} S. PRESS AUTO SHOW TO HAND BACK`;
            } else if (!this._operatorAtVJDesk()) {
                const handBack = typeof this.lightHandBackSeconds === 'function' ? this.lightHandBackSeconds() : this.VJ_TIMEOUT;
                const left = Math.max(0, Math.ceil(handBack - (performance.now() / 1000 - (this.lastVJInteraction || 0))));
                detail = `YOU LEFT THE DESK: THE AUTOMATIC SHOW TAKES OVER IN ${left} S`;
            }
            return { tone: 'manual', title: 'YOU ARE THE VJ', detail };
        }
        const show = this.showDirector;
        if (show && show.enabled) {
            if (typeof show.isHeld === 'function' && show.isHeld()) {
                const left = show.holdSecondsLeft();
                return { tone: 'auto', title: 'AUTOMATIC SHOW', detail: `HOLDING THIS LOOK${left === null ? '' : `: CARRIES ON IN ${left} S`}.` };
            }
            return { tone: 'auto', title: 'AUTOMATIC SHOW', detail: 'AUTO SHOW IS ON. CHANGE A LIGHT OR RECALL A PRESET TO TAKE OVER.' };
        }
        return { tone: 'auto', title: 'AUTOMATIC SHOW', detail: 'CLASSIC LIGHT CYCLE. TOUCH ANY CONTROL TO TAKE OVER.' };
    },

    _vjDeskPlayerStatus() {
        if (this.liveInput?.active) {
            return { tone: 'music', title: 'MIXER INPUT', detail: `${this.liveInput.live ? 'BROADCASTING' : 'PRIVATE TEST'}. MANAGE IT IN MUSIC > LIVE INPUT.` };
        }
        if (this.multiplayer?.hasLiveEvent) {
            return { tone: 'music', title: 'LIVE DJ EVENT', detail: this.multiplayer.liveEvent?.live
                ? 'LIVE AUDIO. THE EVENT DJ CONTROLS THE SET.' : 'WAITING FOR THE EVENT DJ TO GO LIVE.' };
        }
        if (this._vjDeskPlayerPage === 'fx') {
            const drag = this._vjDeskDrag;
            if (drag && drag.knob) {
                const fine = drag.controller && (drag.direct ? this._vjDeskPressedComponent(drag.controller, 'xr-standard-trigger') : this._vjDeskGripHeld(drag.controller));
                const level = Math.round((this._djEffectsState()[drag.button.effect] || 0) * 100);
                return {
                    tone: 'music', title: 'DJ EFFECTS',
                    detail: `${drag.button.label} ${level}% • ${fine ? 'FINE CONTROL' : drag.direct ? 'TRIGGER TOO FOR FINE' : drag.controller ? 'GRIP TOO FOR FINE' : 'TURN IT'}`
                };
            }
            if (drag && drag.button.kind === 'crossfader') {
                const level = Math.round((this._djEffectsState().channel || 0) * 100);
                return { tone: 'music', title: 'DJ EFFECTS', detail: `CROSSFADER ${level}%` };
            }
            return { tone: 'music', title: 'DJ EFFECTS', detail: this.isInVRMode ? 'REACH IN, SQUEEZE A KNOB AND TWIST • A / X RESETS IT' : 'DRAG ROUND A KNOB • RIGHT-CLICK ONE TO RESET IT' };
        }
        const info = this.getPlaybackInfo();
        const loaded = !!(this._audioKind || (this.audioElement && this.audioElement.src));
        const title = String(this.nowPlayingLabel || this.musicLibrary?.current()?.name || 'NO SET LOADED').toUpperCase();
        if (!loaded) return { tone: 'host', title: 'SET PLAYER', detail: `${title}. ADD MUSIC FROM THE MUSIC MENU.` };
        const state = info.playing ? 'PLAYING' : 'PAUSED';
        const clock = info.seekable ? ` • ${vjDeskClock(info.position)} / ${vjDeskClock(info.duration)}` : ' • LIVE';
        return { tone: info.playing ? 'music' : 'manual', title: 'SET PLAYER', detail: `${state}${clock} • ${title}` };
    },

    /** Why a button cannot do anything right now, or '' when it can. */
    _vjDeskDisabledReason(button) {
        if (this.liveInput?.active && ['transport', 'seek', 'effect', 'crossfader', 'effectClear'].includes(button.kind)) return 'MIXER INPUT';
        if (this.multiplayer?.hasLiveEvent && ['transport', 'seek', 'effect', 'crossfader', 'effectClear'].includes(button.kind)) return 'LIVE EVENT DJ';
        if (button.kind.startsWith('preset')) {
            const store = this._lightingPresetStore();
            if (button.kind === 'presetRecall' && (this.multiplayer?.connected ? !this.multiplayer.canControlLights() : this.isFollowingHost())) return this.multiplayer?.client?.vjId ? 'ROOM VJ ONLY' : 'HOST ONLY';
            if (['presetRecall', 'presetDelete'].includes(button.kind) && !store.slots[store.selected]) return 'EMPTY SLOT';
            if (['presetSave', 'presetDelete', 'presetRecall'].includes(button.kind) && store.error) return 'RESTORE A BACKUP FIRST';
            return '';
        }
        if (button.kind === 'dj' && this._roomDJVisible === false) return 'HOST SENT DJ HOME';
        if (button.kind === 'lightsPage' || button.kind === 'spotGroup' || ['cycleSpotTarget', 'toggleReducedShowSmoke'].includes(button.control)) return '';
        if (button.kind === 'dj' || button.kind === 'holdMode' || button.kind === 'safeMode') return '';
        if (button.kind === 'playerPage') return '';
        if (button.kind === 'holdTiming') return this.lightHold && this.lightHold.mode === 'keep' ? 'NOT USED WHEN KEPT' : '';
        const music = ['transport', 'seek', 'effect', 'crossfader', 'effectClear'].includes(button.kind);
        if (music ? this.isFollowingHost() : (this.multiplayer?.connected ? !this.multiplayer.canControlLights() : this.isFollowingHost())) return !music && this.multiplayer?.client?.vjId ? 'ROOM VJ ONLY' : 'HOST ONLY';
        if (button.kind === 'effect' || button.kind === 'crossfader' || button.kind === 'effectClear') {
            if (this.isPeopleVisible('dj')) return 'SEND DJ HOME';
            return this._audioKind === 'soundcloud' ? 'PLAYER AUDIO ONLY' : '';
        }
        if (button.kind === 'transport') {
            const loaded = !!(this._audioKind || (this.audioElement && this.audioElement.src) || this._stoppedAudioSource);
            const selected = !!(this.musicLibrary && this.musicLibrary.current());
            if (button.action === 'playPause') return loaded || selected ? '' : 'ADD MUSIC FIRST';
            if (button.action === 'sourceStep') return this._vjDeskHasMultipleSources() ? '' : 'ONE SOURCE';
            if (!loaded) return 'NOTHING LOADED';
        }
        if (button.kind === 'seek') {
            const info = this.getPlaybackInfo();
            if (!info.seekable) return this._audioKind || (this.audioElement && this.audioElement.src) ? 'LIVE: NO TIMELINE' : 'NOTHING LOADED';
        }
        if (this.photosensitiveSafeMode && (button.control === 'strobesActive' || button.control === 'spotStrobeActive')) return 'SAFE MODE';
        return '';
    },

    /** What a button shows now: its second line, whether it is lit, and a colour swatch where it has one. */
    _vjDeskButtonState(button) {
        const disabled = this._vjDeskDisabledReason(button);
        const out = { value: '', active: false, disabled: !!disabled, swatch: null };
        const onOff = on => { out.active = !!on; out.value = on ? 'ON' : 'OFF'; };
        const vj = this.vjDirector;
        switch (button.kind) {
            case 'lightsPage': out.value = button.targetPage === 'roof' ? 'ON / BRIGHTNESS / PATTERN / COLOUR' : button.targetPage === 'rigGroups' ? this.spotRigControlValue('cycleSpotTarget') : button.targetPage === 'rig' ? 'SPOTS / ROWS / SIDES' : button.targetPage === 'settings' ? 'BRIGHTNESS / SPEED / SAFETY' : 'FIXTURES / COLOURS'; break;
            case 'spotGroup': {
                const index = VRClubUI.SPOT_GROUPS.findIndex(item => item.name === button.label);
                const group = (this.spotRigGroups?.() || VRClubUI.SPOT_GROUPS)[index];
                out.label = group?.name || button.label;
                out.active = this.spotRigControlValue('cycleSpotTarget') === out.label;
                out.value = out.active ? 'SELECTED' : 'TAP TO EDIT';
                break;
            }
            case 'spotRig':
                if (button.control === 'cycleSpotSequence' && this.venueId === 'gashouder') out.label = 'LIGHT ORDER: ALL SPOTS';
                out.value = this.spotRigControlValue(button.control); out.active = !out.disabled; break;
            case 'auto':
                out.active = !this.vjManualMode && this.showDirector?.enabled !== false;
                out.value = out.active ? 'ON: TAP TO TURN OFF' : 'OFF: TAP TO TURN ON';
                break;
            case 'dj': {
                const here = this.isPeopleVisible('dj');
                out.active = here;
                out.label = here ? 'SEND DJ HOME' : 'BRING DJ BACK';
                out.value = here ? 'IN THE CLUB' : 'AT HOME';
                break;
            }
            case 'presetSelect': {
                const store = this._lightingPresetStore();
                out.label = `PRESET ${store.selected + 1} OF 12`;
                out.value = store.slots[store.selected]?.name || 'EMPTY SLOT: SAVE YOUR LIGHTING HERE';
                break;
            }
            case 'presetPrevious': out.value = 'CHOOSE ONLY'; break;
            case 'presetNext': out.value = 'CHOOSE ONLY'; break;
            case 'presetRecall': out.value = 'APPLY SAVED LIGHTING'; break;
            case 'presetSave': case 'presetDelete': {
                const store = this._lightingPresetStore(), pending = this._vjPresetConfirm;
                const confirm = pending?.kind === button.kind && pending.slot === store.selected && performance.now() <= pending.until;
                out.value = confirm ? 'PRESS AGAIN TO CONFIRM' : button.kind === 'presetDelete' ? 'REMOVE THIS SLOT' : store.slots[store.selected] ? 'REPLACE THIS SLOT' : 'SAVE IN THIS SLOT';
                break;
            }
            case 'presetManage':
                out.value = this.isInVRMode ? this._immersive && this._immersive.mode !== 'manual' ? 'USE DESKTOP / PHONE' : 'LEAVES VR' : 'RENAME / IMPORT / EXPORT';
                break;
            case 'music': {
                const info = this.getPlaybackInfo();
                const loaded = !!(this.audioElement && this.audioElement.src);
                out.active = info.playing;
                out.value = !loaded ? 'TAP TO START A SET' : info.playing ? 'PLAYING' : 'PAUSED';
                break;
            }
            case 'safeMode': onOff(this.photosensitiveSafeMode); break;
            case 'playerPage':
                out.active = this._vjDeskPlayerPage === 'fx';
                out.value = this._vjDeskPlayerPage === 'fx' ? 'SHOW PLAYER' : 'OPEN EFFECTS';
                break;
            case 'transport': {
                const info = this.getPlaybackInfo();
                const loaded = !!(this._audioKind || (this.audioElement && this.audioElement.src) || this._stoppedAudioSource);
                if (button.action === 'playPause') {
                    out.active = info.playing;
                    out.value = info.playing ? 'PAUSE' : loaded ? 'PLAY' : 'ADD MUSIC FIRST';
                } else if (button.action === 'sourceStep') {
                    out.value = button.delta < 0 ? 'PREVIOUS' : 'NEXT';
                } else if (button.action === 'stop') {
                    out.value = loaded ? 'RETURN TO START' : 'NOTHING LOADED';
                }
                break;
            }
            case 'effect': {
                const state = this._djEffectsState();
                out.level = state[button.effect];
                out.active = state[button.effect] > 0.001;
                out.value = `${Math.round(state[button.effect] * 100)}%`;
                break;
            }
            case 'crossfader': {
                const level = this._djEffectsState().channel;
                out.level = level;
                out.active = level < 0.999;
                out.value = level >= 0.999 ? 'FULL' : level <= 0.001 ? 'CUT' : `${Math.round(level * 100)}%`;
                break;
            }
            case 'effectClear': {
                const state = this._djEffectsState();
                const touched = state.lowpass > 0.001 || state.highpass > 0.001 || state.echo > 0.001 ||
                    state.flanger > 0.001 || state.reverb > 0.001 || state.phaser > 0.001 || state.sweep > 0.001 ||
                    state.gater > 0.001 || state.channel < 0.999;
                out.active = false;
                out.value = touched ? 'ALL KNOBS OFF' : 'ALREADY CLEAR';
                break;
            }
            case 'seek': {
                const info = this.getPlaybackInfo();
                const preview = this._vjDeskSeek;
                const position = preview ? preview.position : info.position;
                out.level = preview ? preview.fraction
                    : info.seekable && info.duration > 0 ? info.position / info.duration : 0;
                out.value = info.seekable ? `${vjDeskClock(position)} / ${vjDeskClock(info.duration)}` : 'NO TIMELINE';
                break;
            }
            case 'holdMode': {
                const hold = this.lightHold || { mode: 'resume' };
                out.value = hold.mode === 'keep' ? 'KEEP IT' : hold.mode === 'shuffle' ? 'SHUFFLE COLOURS' : 'RETURN TO AUTO';
                break;
            }
            case 'holdTiming': {
                const hold = this.lightHold || { mode: 'resume', delay: 60, shuffle: 15 };
                out.value = hold.mode === 'keep' ? '' : VRClubUI.lightHoldSecondsName(hold.mode === 'shuffle' ? hold.shuffle : hold.delay);
                break;
            }
            case 'reset': out.value = 'DEFAULTS + AUTO SHOW'; break;
            case 'fader':
                if (button.fader === 'brightness') {
                    const level = this.showDirector?.isDriving() && Number.isFinite(this.masterIntensity)
                        ? this.masterIntensity : vj && Number.isFinite(vj.targetMasterIntensity) ? vj.targetMasterIntensity : 1;
                    out.level = level;
                    out.value = `${Math.round(level * 100)}%`;
                } else {
                    const speed = this.spotlightSpeed ?? 1;
                    out.level = (speed - 0.1) / 1.9;
                    out.value = `${speed.toFixed(1)}x`;
                }
                break;
            case 'light':
                switch (button.control) {
                    case 'toggleRoof': case 'cycleRoofBrightness': case 'cycleRoofPattern': case 'cycleRoofColor':
                        out.value = this.roofControlValue(button.control);
                        out.active = this.gashouderRoofActive !== false;
                        if (button.control === 'cycleRoofColor') out.swatch = deskCss(this.spotColorList?.[this.gashouderRoofColorIndex] || this.ledShowColor);
                        break;
                    case 'changeColor': out.value = 'NEXT COLOUR'; out.swatch = deskCss(this.currentSpotColor); break;
                    case 'changeLaserColor': out.value = 'LASERS + SHEET'; out.swatch = typeof this._laserColor === 'function' ? deskCss(this._laserColor()) : null; break;
                    case 'changeCanopyColor':
                        out.value = typeof this.laserCanopyColorValue === 'function' ? this.laserCanopyColorValue() : 'FOLLOW LASER COLOUR';
                        out.active = (this.laserCanopyColorIndex ?? -1) !== -1;
                        out.swatch = typeof this._laserCanopyColor === 'function' ? deskCss(this._laserCanopyColor()) : deskCss(this.spotColorList?.[this.laserCanopyColorIndex]);
                        break;
                    case 'cycleCanopyPattern':
                        out.value = typeof this.laserCanopyPatternValue === 'function' ? this.laserCanopyPatternValue() : 'FOLLOW SHOW';
                        out.active = (this.laserCanopyPattern ?? -1) >= 0;
                        break;
                    case 'matchAllColors': out.value = 'ONE COLOUR'; out.swatch = deskCss(this.currentSpotColor); break;
                    case 'changeMirrorBallColor': out.value = 'NEXT COLOUR'; out.swatch = deskCss(this.mirrorBallSpotlightColor || (this.mirrorBallColors && this.mirrorBallColors[this.mirrorBallColorIndex || 0])); break;
                    case 'cycleSpotMode': out.value = VRClubUI.SPOT_MODE_NAMES[this.spotlightMode || 0] || ''; break;
                    case 'cyclePattern': out.value = VRClubUI.SPOT_PATTERN_NAMES[this.spotlightPattern || 0] || ''; break;
                    case 'cycleStrobePattern': out.value = typeof this.strobePatternName === 'function' ? this.strobePatternName() : 'ALL AT ONCE'; break;
                    case 'cycleFogAmount': case 'cycleFogMode': out.value = this.smokeControlValue(button.control); break;
                    case 'cycleShowProgram': case 'cycleSheetSpeed': case 'cycleSheetBrightness': case 'toggleReducedShowSmoke':
                    case 'cycleSpotBrightness': case 'cycleLaserBrightness': case 'cycleLedBrightness': case 'cycleParBrightness':
                        out.value = this.aestheticControlValue(button.control); break;
                    case 'cycleParPattern': case 'cycleParRate':
                        out.value = this.parControlValue(button.control); break;
                    case 'cycleLedPattern': {
                        const count = this._ledPatternPlaylist ? this._ledPatternPlaylist.length : 20;
                        out.value = `${((this.ledPattern || 0) % count) + 1} OF ${count}`;
                        break;
                    }
                    default: onOff(this[button.control]);
                }
                break;
        }
        if (disabled) out.value = disabled;
        out.pressed = !!(this._vjDeskPressed && this._vjDeskPressed.id === button.id);
        out.grabbed = !!(this._vjDeskDrag && this._vjDeskDrag.button.id === button.id);
        const touch = this._vjDeskTouch && this._vjDeskTouch.hover;
        out.hover = !out.grabbed && !!touch && ['left', 'right'].some(side => touch[side] && touch[side].button.id === button.id);
        return out;
    },

    _vjDeskSignature(panel) {
        let signature = panel.id === 'show'
            ? JSON.stringify(this._vjDeskStatus())
            : panel.id === 'transport'
                ? JSON.stringify(this._vjDeskPlayerStatus())
                : String(this.vjManualMode);
        if (panel.id === 'transport') signature += `|${this._vjDeskPlayerPage || 'player'}`;
        for (const button of panel.buttons) {
            if (!this._vjDeskButtonOnPage(button)) continue;
            const s = this._vjDeskButtonState(button);
            signature += `|${s.label || button.label}|${s.value}${s.active ? 1 : 0}${s.disabled ? 1 : 0}${s.pressed ? 1 : 0}${s.grabbed ? 1 : 0}${s.hover ? 1 : 0}${s.swatch || ''}${s.level == null ? '' : s.level.toFixed(3)}`;
        }
        return signature;
    },

    _drawVJDeskPanel(panel) {
        const ctx = panel.texture.getContext();
        const { width: W, height: H } = panel.canvas;
        ctx.fillStyle = '#06080d';
        ctx.fillRect(0, 0, W, H);
        ctx.textBaseline = 'middle';

        // Header: who has the lights (SHOW), what the panel is for (LIGHTS).
        const status = panel.id === 'show' ? this._vjDeskStatus()
            : panel.id === 'transport' ? this._vjDeskPlayerStatus() : null;
        const tone = status ? status.tone : (this.isFollowingHost() ? 'host' : this.vjManualMode ? 'manual' : 'auto');
        const toneColour = { auto: '#19c37d', manual: '#ffb020', host: '#8a93a6', music: '#39d0ff' }[tone];
        deskRoundRect(ctx, 28, 16, W - 56, 108, 18);
        ctx.fillStyle = '#10151f';
        ctx.fill();
        ctx.fillStyle = toneColour;
        deskRoundRect(ctx, 28, 16, 16, 108, 8);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.fillStyle = toneColour;
        ctx.font = 'bold 50px sans-serif';
        const headerWidth = panel.id === 'transport' ? W - 340 : W - 120;
        ctx.fillText(status ? status.title : this._vjDeskLightsPage === 'roof' ? 'ROOF LIGHTING' : this._vjDeskLightsPage === 'sheet' ? (this.venueId === 'paradiso' ? 'BRIGHTNESS' : 'LASER SHEET SETTINGS') : this._vjDeskLightsPage === 'rigGroups' ? 'CHOOSE SPOTS' : this._vjDeskLightsPage === 'rig' ? 'SPOT RIG' : this._vjDeskLightsPage === 'settings' ? 'LIGHT SETTINGS' : 'LIGHTS', 68, 50, headerWidth);
        ctx.fillStyle = '#c3cad6';
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(status ? status.detail : this._vjDeskLightsPage === 'rigGroups' ? (this.venueId === 'gashouder' ? 'EACH GROUP CONTROLS FOUR SPOTS' : 'ENTRANCE TO DJ; LEFT / RIGHT WHEN FACING THE DJ')
            : this._vjDeskLightsPage === 'rig' ? (this.venueId === 'gashouder' ? 'SELECTED GROUPS ABOVE; LIGHT ORDER AFFECTS ALL SPOTS' : 'SELECTED SPOTS ABOVE; LIGHT ORDER AFFECTS ALL SIX')
            : this._vjDeskLightsPage === 'roof' ? 'INDEPENDENT OF THE WALL; FOLLOW SHOW RESTORES PATTERN OR COLOUR'
            : this._vjDeskLightsPage === 'sheet' ? (this.venueId === 'paradiso' ? 'BRIGHTNESS PER FIXTURE; DENSE SMOKE IS A PERSONAL CHOICE' : 'SHEET SPEED AND BRIGHTNESS; DENSE SMOKE IS A PERSONAL CHOICE')
            : this._vjDeskLightsPage === 'settings' ? 'YOUR RETURN-TO-AUTO PREFERENCE ALSO APPLIES TO RECALLED PRESETS'
                : 'SWITCH FIXTURES ON / OFF. COLOUR AND PICTURE BUTTONS STEP TO THE NEXT OPTION', 68, 98, headerWidth);

        for (const button of panel.buttons) {
            if (this._vjDeskButtonOnPage(button)) this._drawVJDeskButton(ctx, button, this._vjDeskButtonState(button));
        }
        if (panel.id === 'show') {
            ctx.textAlign = 'left';
            ctx.fillStyle = '#c3cad6';
            ctx.font = 'bold 30px sans-serif';
            ctx.fillText('PRESETS SAVE LIGHTING ONLY, NOT MUSIC OR DJ PRESENCE.', 40, 635, W - 80);
            ctx.fillText(`AFTER RECALL: ${this.lightHoldSummary()}. CHANGE THIS IN LIGHTS > SETTINGS.`, 40, 680, W - 80);
        }
        panel.texture.update();
    },

    _drawVJDeskButton(ctx, button, state) {
        const { x, y, w, h } = button.rect;
        const colour = button.colour;
        const lit = state.active && !state.disabled && button.kind !== 'effect' && button.kind !== 'crossfader';
        deskRoundRect(ctx, x, y, w, h, 16);
        ctx.fillStyle = state.disabled ? '#11141b' : lit ? colour : '#151b26';
        ctx.fill();
        if (state.pressed) {
            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.fill();
        }
        ctx.lineWidth = lit ? 3 : 5;
        ctx.strokeStyle = state.disabled ? '#2a2f3a' : lit ? 'rgba(255,255,255,0.75)' : colour;
        ctx.stroke();

        const ink = state.disabled ? '#5f6673' : lit ? '#0a0e15' : '#ffffff';
        const sub = state.disabled ? '#6f7683' : lit ? 'rgba(10,14,21,0.8)' : colour;
        if (button.kind === 'fader') {
            const track = vjDeskFaderTrack(button.rect);
            ctx.textAlign = 'left';
            ctx.fillStyle = ink;
            ctx.font = 'bold 36px sans-serif';
            ctx.fillText(button.label, x + 26, y + h / 2, 290);
            deskRoundRect(ctx, track.left, track.y - 10, track.right - track.left, 20, 10);
            ctx.fillStyle = '#273042';
            ctx.fill();
            const level = Math.min(1, Math.max(0, state.level || 0));
            const knob = track.left + level * (track.right - track.left);
            if (!state.disabled) {
                deskRoundRect(ctx, track.left, track.y - 10, Math.max(20, knob - track.left), 20, 10);
                ctx.fillStyle = colour;
                ctx.fill();
            }
            deskRoundRect(ctx, knob - 18, y + 10, 36, h - 20, 9);
            ctx.fillStyle = state.disabled ? '#3a404c' : '#e9eef7';
            ctx.fill();
            ctx.textAlign = 'right';
            ctx.fillStyle = state.disabled ? sub : '#ffffff';
            ctx.font = 'bold 36px sans-serif';
            ctx.fillText(state.value, x + w - 24, y + h / 2, 140);
            return;
        }
        if (button.kind === 'seek') {
            const track = vjDeskSeekTrack(button.rect);
            ctx.textAlign = 'left';
            ctx.fillStyle = ink;
            ctx.font = 'bold 22px sans-serif';
            ctx.fillText(button.label, x + 20, y + 18, 240);
            ctx.textAlign = 'right';
            ctx.fillStyle = sub;
            ctx.fillText(state.value, x + w - 20, y + 18, 300);
            deskRoundRect(ctx, track.left, track.y - 11, track.right - track.left, 22, 11);
            ctx.fillStyle = '#273042';
            ctx.fill();
            const level = Math.min(1, Math.max(0, state.level || 0));
            const knob = track.left + level * (track.right - track.left);
            if (!state.disabled) {
                deskRoundRect(ctx, track.left, track.y - 11, Math.max(22, knob - track.left), 22, 11);
                ctx.fillStyle = colour;
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(knob, track.y, 24, 0, Math.PI * 2);
            ctx.fillStyle = state.disabled ? '#3a404c' : '#e9eef7';
            ctx.fill();
            return;
        }
        if (button.kind === 'effect') {
            const k = vjDeskKnob(button.rect);
            const level = Math.min(1, Math.max(0, state.level || 0));
            const a0 = VJ_KNOB.start, a1 = a0 + level * VJ_KNOB.sweep, end = a0 + VJ_KNOB.sweep;
            ctx.lineCap = 'round';
            // The scale: a dim 270 degree track with the current setting lit along it.
            ctx.lineWidth = 8;
            ctx.strokeStyle = state.disabled ? '#1f242d' : '#273042';
            ctx.beginPath();
            ctx.arc(k.x, k.y, k.r + 9, a0, end);
            ctx.stroke();
            if (level > 0.004 && !state.disabled) {
                ctx.strokeStyle = colour;
                ctx.beginPath();
                ctx.arc(k.x, k.y, k.r + 9, a0, a1);
                ctx.stroke();
            }
            if (state.hover && !state.disabled) {
                // A hand is within reach of this knob: a white halo says it can be taken hold of.
                ctx.lineWidth = 3;
                ctx.strokeStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(k.x, k.y, k.r + 17, 0, Math.PI * 2);
                ctx.stroke();
                ctx.lineWidth = 8;
            }
            const has3D = !!(this._vjDesk && this._vjDesk.controls);
            // Without 3D meshes the knob is drawn too: a fluted rim, a darker cap and a pointer.
            if (!has3D) {
            ctx.beginPath();
            ctx.arc(k.x, k.y, k.r, 0, Math.PI * 2);
            ctx.fillStyle = state.disabled ? '#1c2029' : '#343e52';
            ctx.fill();
            ctx.lineWidth = state.grabbed ? 6 : 4;
            ctx.strokeStyle = state.disabled ? '#2a2f3a' : state.grabbed ? '#ffffff' : '#8793ab';
            ctx.stroke();
            ctx.lineWidth = 3;
            ctx.strokeStyle = state.disabled ? '#252a34' : 'rgba(255,255,255,0.18)';
            for (let i = 0; i < 24; i++) {
                const a = (i / 24) * Math.PI * 2;
                ctx.beginPath();
                ctx.moveTo(k.x + Math.cos(a) * (k.r - 9), k.y + Math.sin(a) * (k.r - 9));
                ctx.lineTo(k.x + Math.cos(a) * (k.r - 2), k.y + Math.sin(a) * (k.r - 2));
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(k.x, k.y, k.r - 13, 0, Math.PI * 2);
            ctx.fillStyle = state.disabled ? '#171a21' : '#212839';
            ctx.fill();
            ctx.lineWidth = 7;
            ctx.strokeStyle = state.disabled ? '#4a505c' : '#ffffff';
            ctx.beginPath();
            ctx.moveTo(k.x + Math.cos(a1) * 6, k.y + Math.sin(a1) * 6);
            ctx.lineTo(k.x + Math.cos(a1) * (k.r - 6), k.y + Math.sin(a1) * (k.r - 6));
            ctx.stroke();
            }
            ctx.lineCap = 'butt';
            if (state.disabled) {
                // The reason it cannot be used goes under the name, small.
                ctx.textAlign = 'center';
                ctx.fillStyle = '#5f6673';
                ctx.font = 'bold 16px sans-serif';
                ctx.fillText(button.label, x + w / 2, y + 88, w - 8);
                ctx.fillStyle = '#7b8392';
                ctx.font = 'bold 13px sans-serif';
                ctx.fillText(state.value, x + w / 2, y + 103, w - 8);
            } else {
                // The name, then the setting, centred under the dial.
                ctx.textAlign = 'center';
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 16px sans-serif';
                ctx.fillText(button.label, x + w / 2, y + 88, w - 8);
                ctx.fillStyle = state.grabbed ? '#ffffff' : colour;
                ctx.font = 'bold 15px sans-serif';
                ctx.fillText(state.value, x + w / 2, y + 103, w - 8);
            }
            return;
        }
        if (button.kind === 'crossfader') {
            const track = vjDeskCrossfaderTrack(button.rect);
            const { capW, capH } = VJ_CROSSFADER;
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = ink;
            ctx.font = 'bold 22px sans-serif';
            ctx.fillText(button.label, x + 20, y + (state.disabled || state.level >= 0.999 ? h / 2 : 17), 100);
            if (state.disabled) {
                ctx.fillStyle = sub;
                ctx.font = 'bold 20px sans-serif';
                ctx.fillText(state.value, track.left - capW / 2, y + h / 2, track.right - track.left + capW);
                return;
            }
            const level = Math.min(1, Math.max(0, state.level === undefined ? 1 : state.level));
            const cap = track.left + level * (track.right - track.left);
            // The slot, with the open part lit, and the end stops either side of it.
            deskRoundRect(ctx, track.left - capW / 2, track.y - 5, track.right - track.left + capW, 10, 5);
            ctx.fillStyle = '#0b0e14';
            ctx.fill();
            if (level > 0.004) {
                deskRoundRect(ctx, track.left - capW / 2, track.y - 3, Math.max(10, cap - track.left + capW / 2), 6, 3);
                ctx.fillStyle = colour;
                ctx.fill();
            }
            if (!(this._vjDesk && this._vjDesk.controls)) {
            // The cap (a real mesh when 3D controls exist): a wide fader knob with a centre line, white while it is held.
            deskRoundRect(ctx, cap - capW / 2, track.y - capH / 2, capW, capH, 7);
            ctx.fillStyle = state.grabbed ? '#ffffff' : '#dfe5f0';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#59627a';
            ctx.stroke();
            ctx.fillStyle = '#10131a';
            ctx.fillRect(cap - 2, track.y - capH / 2 + 5, 4, capH - 10);
            }
            if (state.hover && !state.disabled) {
                // A hand is within reach of the cap: a white frame says it can be taken hold of.
                deskRoundRect(ctx, cap - capW / 2 - 6, track.y - capH / 2 - 6, capW + 12, capH + 12, 10);
                ctx.lineWidth = 3;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
            }
            // The setting, only while it is not at full: FULL is the normal state and needs no word.
            if (level < 0.999) {
                ctx.textAlign = 'left';
                ctx.fillStyle = colour;
                ctx.font = 'bold 20px sans-serif';
                ctx.fillText(state.value, x + 20, y + 37, 100);
            }
            return;
        }
        if (button.kind === 'effectClear') {
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = ink;
            ctx.font = 'bold 28px sans-serif';
            ctx.fillText(button.label, x + 20, y + h / 2, w - 40);
            return;
        }
        if (button.icon) {
            const cx = x + w / 2, cy = y + 27;
            ctx.fillStyle = ink;
            if (button.icon === 'playPause' && state.active) {
                ctx.fillRect(cx - 17, cy - 17, 12, 34);
                ctx.fillRect(cx + 5, cy - 17, 12, 34);
            } else if (button.icon === 'playPause') {
                ctx.beginPath();
                ctx.moveTo(cx - 13, cy - 19);
                ctx.lineTo(cx + 19, cy);
                ctx.lineTo(cx - 13, cy + 19);
                ctx.closePath();
                ctx.fill();
            } else if (button.icon === 'stop') {
                ctx.fillRect(cx - 17, cy - 17, 34, 34);
            } else {
                const previous = button.icon === 'previous';
                const direction = previous ? -1 : 1;
                ctx.fillRect(cx + direction * 17 - 3, cy - 18, 6, 36);
                ctx.beginPath();
                ctx.moveTo(cx - direction * 10, cy - 18);
                ctx.lineTo(cx + direction * 14, cy);
                ctx.lineTo(cx - direction * 10, cy + 18);
                ctx.closePath();
                ctx.fill();
            }
            ctx.textAlign = 'center';
            ctx.fillStyle = sub;
            ctx.font = 'bold 17px sans-serif';
            ctx.fillText(state.value, cx, y + h - 10, w - 24);
            return;
        }
        const swatch = state.swatch && !state.disabled;
        const textWidth = w - (swatch ? 92 : 36);
        ctx.textAlign = 'left';
        ctx.fillStyle = ink;
        const small = h < 90;
        ctx.font = `bold ${small ? 34 : 40}px sans-serif`;
        ctx.fillText(state.label || button.label, x + 20, y + h * (small ? 0.32 : 0.36), textWidth);
        ctx.fillStyle = sub;
        ctx.font = `bold ${small ? 24 : 27}px sans-serif`;
        ctx.fillText(state.value, x + 20, y + h * (small ? 0.72 : 0.74), textWidth);
        if (swatch) {
            deskRoundRect(ctx, x + w - 66, y + h / 2 - 24, 48, 48, 10);
            ctx.fillStyle = state.swatch;
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
        }
    }
};

window.VJDesk = VJDesk;
// The layout and geometry, for tests and tools (kept off VRClub.prototype, which only takes the methods above).
window.VJDeskLayout = Object.freeze({
    buttons: vjDeskLayout(),
    forVenue: venueId => vjDeskLayout((window.ShowDirector?.programsForVenue?.(venueId)
        || (venueId === 'gashouder' ? ['gashouder'] : ['nocturne', 'aesthetic'])).length >= 2),
    config: VJ_DESK,
    faderTrack: vjDeskFaderTrack,
    crossfaderTrack: vjDeskCrossfaderTrack,
    crossfader: VJ_CROSSFADER,
    seekTrack: vjDeskSeekTrack,
    knob: vjDeskKnob,
    knobSpec: VJ_KNOB,
    knob3D: VJ_KNOB3D,
    fader3D: VJ_FADER3D,
    wristTwist: vjDeskWristTwist,
    planePoint: vjDeskPlanePoint,
    haptic: VJ_HAPTIC,
    touch: VJ_TOUCH
});
