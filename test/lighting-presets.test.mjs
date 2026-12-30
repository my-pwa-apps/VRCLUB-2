import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function harness() {
    const data = new Map(), notices = [];
    const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
    class Color3 {
        constructor(r, g, b) { Object.assign(this, { r, g, b }); }
    }
    const context = vm.createContext({
        window: {}, localStorage: storage, AbortController: globalThis.AbortController,
        BABYLON: { Color3 }, VRClubAnimationFinish: { STROBE_PATTERNS: ['all', 'chase'] },
        performance: { now: () => 1000 }, console
    });
    for (const file of ['multiplayer', 'lightingPresets', 'vjDesk']) {
        vm.runInContext(readFileSync(new URL(`../js/${file}.js`, import.meta.url), 'utf8'), context);
    }
    const { ClubMultiplayer, LightingPresets, VJDesk, VJDeskLayout } = context.window;
    const club = { ...VJDesk };
    for (const [key, spec] of Object.entries(ClubMultiplayer.MANUAL_FIXTURES)) {
        club[key] = spec === 'b' ? true : typeof spec[0] === 'string' ? spec[0] : spec[0];
    }
    let following = false, changes = 0;
    Object.assign(club, {
        lightHold: { mode: 'resume', delay: 60, shuffle: 15 },
        spotSequenceRate: 2, ledPattern: 7, spotlightSpeed: 0.6, laserSpeed: 0.4,
        strobePattern: 'chase', currentSpotColor: new Color3(0.42, 0.15, 0.9),
        mirrorBallSpotlightColor: new Color3(0.8, 0.4, 0.2),
        spotColorList: Array(9), mirrorBallColors: Array(8), goboPatterns: Array(8),
        _ledPatternPlaylist: Array(20), masterIntensity: 0.68, _vjDesk: { dirty: false },
        vjDirector: {
            targetMasterIntensity: 0.75,
            colourSnapshot: () => ({ hue: 0.74, hl: false, pal: 'triad', lh: 'complement', mbi: 3 }),
            applyRemoteColour(c) { this.applied = c; },
            refreshLedColor() {}
        },
        showDirector: { isDriving: () => !club.vjManualMode },
        guardHostControl: () => !following,
        isFollowingHost: () => following,
        showErrorMessage: message => notices.push(message),
        takeLightControl() { changes++; this.vjManualMode = true; this.lastVJInteraction = 1; },
        lightHoldSummary: () => 'AUTO AFTER 1 MIN',
        _setMirrorBallColor(colour) { this.mirrorBallSpotlightColor = colour; },
        configureLaserSheetVariant() { this.sheetReconfigured = true; }
    });
    const multiplayer = Object.create(ClubMultiplayer.prototype);
    multiplayer.club = club;
    multiplayer.client = null;
    club.multiplayer = multiplayer;
    const presets = new LightingPresets(club, storage);
    club.lightingPresets = presets;
    const press = id => club._runVJDeskButton(VJDeskLayout.buttons.show.find(button => button.id === id));
    return { data, storage, notices, club, presets, LightingPresets, ClubMultiplayer, press, window: context.window,
        changes: () => changes, follow: value => { following = value; } };
}

test('lighting presets persist complete lighting only, without taking control or changing music, safety or DJ', () => {
    const { club, presets, data, LightingPresets, changes } = harness();
    presets.save(0, 'Violet rows');
    assert.equal(changes(), 0);
    assert.equal(club.vjManualMode, undefined);
    const saved = JSON.parse(data.get(LightingPresets.KEY));
    assert.equal(saved.version, 1);
    assert.equal(saved.slots.length, 12);
    assert.equal(saved.slots[0].fx.vjMaster, 0.68, 'automatic brightness is captured, not the stale manual fader');
    assert.equal(saved.slots[0].fx.spotRed, 0.42, 'exact colours survive, not just the nearest palette index');
    assert.equal(saved.slots[0].fx.ledPattern, 7);
    assert.ok(Object.keys(saved.slots[0].fx).every(key => !/audio|dj$|safe|room|token|appearance/i.test(key)));
    assert.equal(new LightingPresets(club).slots[0].name, 'Violet rows');
});

test('phone and headset preset schemas stay identical and validate complete, retired and malformed records', () => {
    const h = harness();
    h.presets.save(0);
    const context = vm.createContext({});
    vm.runInContext(readFileSync(new URL('../link/presetValidation.js', import.meta.url), 'utf8'), context);
    const validator = context.NocturnePresetValidator;
    assert.deepEqual(JSON.parse(JSON.stringify(validator.MANUAL_FIXTURES)), JSON.parse(JSON.stringify(h.ClubMultiplayer.MANUAL_FIXTURES)));
    const original = JSON.parse(h.presets.export());
    const old = structuredClone(original);
    Object.assign(old.slots[0].fx, { goboEnabled: true, goboPatternIndex: 9, goboRotationSpeed: -1 });
    for (const value of [original, old]) {
        const text = JSON.stringify(value);
        assert.deepEqual(JSON.parse(JSON.stringify(validator.parse(text))), JSON.parse(JSON.stringify(h.LightingPresets.parse(text))));
    }
    delete original.slots[0].fx.spotPrismActive;
    assert.throws(() => validator.parse(JSON.stringify(original)));
    assert.throws(() => h.LightingPresets.parse(JSON.stringify(original)));
});

test('phone transfer requires explicit confirmation and rejects local changes and corruption', async () => {
    const h = harness();
    h.presets.save(0, 'First');
    const backup = JSON.parse(h.presets.export());
    h.presets.save(1, 'Second');
    const original = h.data.get(h.LightingPresets.KEY);
    let sent;
    h.window.VRPayment = {
        fetchLightingPresets: async () => ({ presets: backup, updatedAt: 12, email: 'owner@example.com' }),
        saveLightingPresets: async (text, revision) => { sent = { text, revision }; }
    };
    await h.presets.stagePhoneImport();
    assert.equal(h.data.get(h.LightingPresets.KEY), original);
    h.presets.save(2, 'Changed');
    assert.throws(() => h.presets.confirmPhoneImport(), /changed/);
    await h.presets.stagePhoneImport();
    h.presets.confirmPhoneImport();
    assert.equal(h.presets.slots[1], null);
    await h.presets.preparePhoneExport();
    assert.equal(sent, undefined);
    await h.presets.confirmPhoneExport();
    assert.equal(sent.revision, 12);
    assert.equal(JSON.parse(sent.text).slots[0].name, 'First');
    h.data.set(h.LightingPresets.KEY, '{corrupt');
    await assert.rejects(h.presets.stagePhoneImport());
    assert.equal(h.data.get(h.LightingPresets.KEY), '{corrupt');
});

test('opening lighting management in VR stays in VR and opens the phone companion', async () => {
    const h = harness();
    h.club.isInVRMode = true;
    h.club.openPhoneCompanion = kind => { h.club.phoneKind = kind; };
    h.club.vrHelper = { baseExperience: { exitXRAsync: () => { throw new Error('must not leave VR'); } } };
    await h.presets.openManager();
    assert.equal(h.club.phoneKind, 'presets');
});

test('recall restores independent heads, colours, timing, brightness and sheet settings using the shared room path', () => {
    const { club, presets, changes } = harness();
    club.spotHead2Motion = 5;
    club.spotHead4Enabled = false;
    club.spotSequence = 3;
    club.spotSequenceRate = 4;
    club.laserSheetOrigin = 'ceilingRight';
    club.ledMulti = true;
    club.strobeSync = 'bar';
    presets.save(2);
    club.vjManualMode = true;
    Object.assign(club, { ledPattern: 1, ledMulti: false, spotHead2Motion: 0, spotHead4Enabled: true, strobeSync: 'free' });
    club.currentSpotColor = { r: 1, g: 0, b: 0 };
    assert.equal(presets.recall(2), true);
    assert.equal(changes(), 1);
    assert.equal(club.lastVJInteraction, 1);
    assert.deepEqual(club.lightHold, { mode: 'resume', delay: 60, shuffle: 15 });
    for (const [key, value] of Object.entries({
        ledPattern: 7, ledMulti: true, spotHead2Motion: 5, spotHead4Enabled: false,
        spotSequence: 3, spotSequenceRate: 4, strobeSync: 'bar', laserSheetOrigin: 'ceilingRight'
    })) assert.equal(club[key], value, key);
    assert.equal(club.currentSpotColor.r, 0.42);
    assert.equal(club.mirrorBallSpotlightColor.b, 0.2);
    assert.equal(club.vjDirector.targetMasterIntensity, 0.68);
    assert.equal(club.sheetReconfigured, true);
    const follower = harness();
    follower.club.multiplayer._applyFixtures(club.multiplayer._captureFixtures());
    assert.equal(follower.club.spotHead2Motion, 5);
    assert.equal(follower.club.currentSpotColor.r, 0.42);
    assert.equal(follower.club.strobeSync, 'bar');
});

test('prism presets round-trip and legacy gobo presets load without reviving projected shapes', () => {
    const h = harness();
    h.club.spotPrismActive = true;
    h.presets.save(0);
    h.club.spotPrismActive = false;
    assert.equal(h.presets.recall(0), true);
    assert.equal(h.club.spotPrismActive, true);

    const old = JSON.parse(h.presets.export());
    delete old.slots[0].fx.spotPrismActive;
    delete old.slots[0].fx.fogBurstMode;
    for (const key of Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of Object.keys(h.ClubMultiplayer.ROOF_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness']) delete old.slots[0].fx[key];
    Object.assign(old.slots[0].fx, { goboEnabled: true, goboPatternIndex: 9, goboRotationSpeed: -1 });
    h.presets.import(JSON.stringify(old));
    assert.equal(h.presets.slots[0].fx.spotPrismActive, false);
    assert.equal('goboEnabled' in h.presets.slots[0].fx, false);
    h.club.goboEnabled = false;
    h.club.setGoboEnabled = () => { throw new Error('Legacy gobo must not be enabled'); };
    assert.equal(h.presets.recall(0), true);
    assert.equal(h.club.spotPrismActive, false);
    assert.equal(h.club.goboEnabled, false);
    const invalid = JSON.parse(JSON.stringify(old));
    invalid.slots[0].fx.goboPatternIndex = 99;
    assert.throws(() => h.presets.import(JSON.stringify(invalid)));
});

test('smoke mode is saved and shared, and older presets migrate without losing their other settings', () => {
    const h = harness();
    h.club.fogBurstMode = 'continuous';
    h.club.fogIntensity = 1.5;
    h.presets.save(0);
    h.club.fogBurstMode = 'auto';
    h.club.fogIntensity = 0.5;
    h.presets.recall(0);
    assert.equal(h.club.fogBurstMode, 'continuous');
    assert.equal(h.club.fogIntensity, 1.5);
    const follower = harness();
    follower.club.multiplayer._applyFixtures(h.club.multiplayer._captureFixtures());
    assert.equal(follower.club.fogBurstMode, 'continuous');
    const old = JSON.parse(h.presets.export());
    delete old.slots[0].fx.fogBurstMode;
    for (const key of Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of Object.keys(h.ClubMultiplayer.ROOF_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness']) delete old.slots[0].fx[key];
    h.presets.import(JSON.stringify(old));
    assert.equal(h.presets.slots[0].fx.fogBurstMode, 'auto');
    assert.equal(h.presets.slots[0].fx.fogIntensity, 1.5);
    old.slots[0].fx.fogBurstMode = 'unknown';
    assert.throws(() => h.presets.import(JSON.stringify(old)));
});

test('complete gobo-era presets migrate to normal beams without losing prism, smoke or brightness', () => {
    const h = harness();
    h.club.spotPrismActive = true;
    h.club.spotBrightness = 1.5;
    h.club.fogBurstMode = 'continuous';
    h.presets.save(0);
    const current = JSON.parse(h.presets.export());
    for (const omitted of [[], ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness'],
        ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness', 'fogBurstMode']]) {
        const old = structuredClone(current);
        for (const key of Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS)) delete old.slots[0].fx[key];
        for (const key of Object.keys(h.ClubMultiplayer.ROOF_DEFAULTS)) delete old.slots[0].fx[key];
        for (const key of omitted) delete old.slots[0].fx[key];
        Object.assign(old.slots[0].fx, { goboEnabled: true, goboPatternIndex: 9, goboRotationSpeed: -1 });
        h.presets.import(JSON.stringify(old));
        assert.equal(h.presets.recall(0), true);
        assert.equal(h.club.spotPrismActive, true);
        assert.equal(h.club.spotBrightness, omitted.length ? 1 : 1.5);
        assert.equal(h.club.fogBurstMode, omitted.includes('fogBurstMode') ? 'auto' : 'continuous');
        assert.ok(Object.keys(h.presets.slots[0].fx).every(key => !key.startsWith('gobo')));
        assert.ok(Object.keys(h.club.multiplayer._captureFixtures()).every(key => !key.startsWith('gobo')));
    }
    const partial = structuredClone(current);
    partial.slots[0].fx.goboEnabled = true;
    assert.throws(() => h.presets.import(JSON.stringify(partial)), /retired gobo/);
});

test('preset recall preserves personal Safe Mode and host authority; saving a guest view remains personal', () => {
    const { club, presets, follow, changes } = harness();
    presets.save(0);
    follow(true);
    assert.equal(presets.recall(0), false);
    assert.equal(changes(), 0);
    presets.save(1);
    follow(false);
    club.photosensitiveSafeMode = true;
    presets.recall(0);
    assert.equal(club.photosensitiveSafeMode, true);
    assert.equal(club.strobesActive, false);
    assert.equal(club.spotStrobeActive, false);
    assert.equal(presets.slots[0].fx.strobesActive, true, 'the saved look itself is not rewritten');
});

test('independent brightness presets retain boosts and migrate the previous complete schema to neutral trims', () => {
    const h = harness();
    Object.assign(h.club, { spotBrightness: 0.5, mirrorBallBrightness: 1.25, laserBrightness: 2, laserSheetBrightness: 3, ledWallBrightness: 1.5 });
    h.presets.save(0);
    Object.assign(h.club, { spotBrightness: 1, mirrorBallBrightness: 1, laserBrightness: 1, laserSheetBrightness: 1, ledWallBrightness: 1 });
    h.presets.recall(0);
    assert.equal(h.club.spotBrightness, 0.5);
    assert.equal(h.club.laserBrightness, 2);
    assert.equal(h.club.laserSheetBrightness, 3);
    assert.equal(h.club.ledWallBrightness, 1.5);
    assert.equal(h.club.mirrorBallBrightness, 1.25);
    const old = JSON.parse(h.presets.export());
    for (const key of Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of Object.keys(h.ClubMultiplayer.ROOF_DEFAULTS)) delete old.slots[0].fx[key];
    for (const key of ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness']) delete old.slots[0].fx[key];
    h.presets.import(JSON.stringify(old));
    assert.equal(h.presets.slots[0].fx.spotBrightness, 1);
    assert.equal(h.presets.slots[0].fx.laserBrightness, 1);
    assert.equal(h.presets.slots[0].fx.ledWallBrightness, 1);
    assert.equal(h.presets.slots[0].fx.mirrorBallBrightness, 1);
    assert.equal(h.presets.slots[0].fx.laserSheetBrightness, 3);
    const invalid = JSON.parse(h.presets.export());
    invalid.slots[0].fx.laserSheetBrightness = 3.5;
    assert.throws(() => h.presets.import(JSON.stringify(invalid)), /Invalid lighting setting/);
    delete invalid.slots[0].fx.spotBrightness;
    assert.throws(() => h.presets.import(JSON.stringify(invalid)), /incomplete lighting settings/);
});

test('roof presets round trip and old complete files migrate identically on phone and headset', () => {
    const h = harness();
    const roof = { gashouderRoofActive: false, gashouderRoofBrightness: 1.5,
        gashouderRoofPattern: 3, gashouderRoofColorIndex: -2 };
    Object.assign(h.club, roof);
    h.presets.save(0);
    Object.assign(h.club, h.ClubMultiplayer.ROOF_DEFAULTS);
    h.presets.recall(0);
    for (const [key, value] of Object.entries(roof)) assert.equal(h.club[key], value);
    const original = JSON.parse(h.presets.export());
    const context = vm.createContext({});
    vm.runInContext(readFileSync(new URL('../link/presetValidation.js', import.meta.url), 'utf8'), context);
    for (const omitted of [[], ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness'],
        ['spotBrightness', 'mirrorBallBrightness', 'laserBrightness', 'ledWallBrightness', 'fogBurstMode']]) {
        const old = structuredClone(original);
        for (const key of [...Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS), ...Object.keys(roof), ...omitted]) delete old.slots[0].fx[key];
        const text = JSON.stringify(old);
        const migrated = h.LightingPresets.parse(text);
        assert.deepEqual(JSON.parse(JSON.stringify(context.NocturnePresetValidator.parse(text))),
            JSON.parse(JSON.stringify(migrated)));
        for (const [key, value] of Object.entries(h.ClubMultiplayer.ROOF_DEFAULTS)) assert.equal(migrated.slots[0].fx[key], value);
        for (const [key, value] of Object.entries(h.ClubMultiplayer.CANOPY_DEFAULTS)) assert.equal(migrated.slots[0].fx[key], value);
    }
    const preCanopy = structuredClone(original);
    for (const key of Object.keys(h.ClubMultiplayer.CANOPY_DEFAULTS)) delete preCanopy.slots[0].fx[key];
    const migratedCanopy = h.LightingPresets.parse(JSON.stringify(preCanopy));
    assert.deepEqual(JSON.parse(JSON.stringify(context.NocturnePresetValidator.parse(JSON.stringify(preCanopy)))),
        JSON.parse(JSON.stringify(migratedCanopy)));
    assert.equal(migratedCanopy.slots[0].fx.laserCanopyActive, false);
    assert.equal(migratedCanopy.slots[0].fx.laserCanopyColorIndex, -1);
    for (const [key, value] of [['gashouderRoofPattern', 1.5], ['gashouderRoofColorIndex', 9], ['gashouderRoofColorIndex', -3],
        ['gashouderRoofBrightness', 3], ['gashouderRoofActive', 1]]) {
        const invalid = structuredClone(original);
        invalid.slots[0].fx[key] = value;
        assert.throws(() => h.LightingPresets.parse(JSON.stringify(invalid)), /Invalid lighting setting/);
    }
    delete original.slots[0].fx.gashouderRoofPattern;
    assert.throws(() => h.LightingPresets.parse(JSON.stringify(original)), /incomplete lighting settings/);
});

test('Paradiso floor spot settings are saved only in Paradiso, and validated identically on phone and headset', () => {
    const h = harness();
    const context = vm.createContext({});
    vm.runInContext(readFileSync(new URL('../link/presetValidation.js', import.meta.url), 'utf8'), context);
    h.presets.save(0);
    const elsewhere = JSON.parse(h.presets.export()).slots[0].fx;
    for (const key of Object.keys(h.ClubMultiplayer.PAR_DEFAULTS)) assert.ok(!(key in elsewhere), key);
    Object.assign(h.club, { venueId: 'paradiso', parSpotsActive: true, parPattern: 4, parRate: 4, parBrightness: 1.5 });
    h.presets.save(1);
    const text = h.presets.export();
    const migrated = h.LightingPresets.parse(text);
    assert.equal(migrated.slots[1].fx.parPattern, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(context.NocturnePresetValidator.parse(text))), JSON.parse(JSON.stringify(migrated)));
    for (const [key, value] of [['parRate', 3], ['parPattern', 8], ['parBrightness', 3], ['parSpotsActive', 1]]) {
        const invalid = JSON.parse(text);
        invalid.slots[1].fx[key] = value;
        for (const validator of [h.LightingPresets, context.NocturnePresetValidator]) {
            assert.throws(() => validator.parse(JSON.stringify(invalid)), /floor spot/, `${key}=${value}`);
        }
    }
});

test('presets can be recalled before an inactive LED wall builds its lazy playlist, and stop an unfinished colour fade', () => {
    const h = harness();
    h.presets.save(0);
    delete h.club._ledPatternPlaylist;
    h.club.colorTransitionProgress = 0.2;
    assert.equal(h.presets.recall(0), true);
    assert.equal(h.club.colorTransitionProgress, 1);
    assert.equal(h.club.ledPattern, 7);
});

test('preset backups round-trip all twelve slots, names and exact values without applying imported lighting', () => {
    const a = harness(), b = harness();
    for (let slot = 0; slot < 12; slot++) a.presets.save(slot, `Look ${slot + 1}`);
    a.presets.rename(5, 'Quiet blue');
    b.presets.import(a.presets.export());
    assert.equal(b.presets.export(), a.presets.export());
    assert.equal(b.changes(), 0);
    b.presets.remove(5);
    assert.equal(b.presets.slots[5], null);
    assert.notEqual(a.presets.slots[5], null);
});

test('invalid or incompatible imports fail atomically and cannot write arbitrary club properties', () => {
    const h = harness();
    h.presets.save(0);
    const original = h.presets.export();
    const reject = change => {
        const backup = JSON.parse(original);
        change(backup);
        assert.throws(() => h.presets.import(JSON.stringify(backup)));
        assert.equal(h.presets.export(), original);
    };
    reject(data => { data.version = 2; });
    reject(data => { data.slots.pop(); });
    reject(data => { data.slots[0].fx.audioVolume = 0; });
    reject(data => { delete data.slots[0].fx.lasersActive; });
    reject(data => { data.slots[0].fx.strobeSync = 'unsafe'; });
    reject(data => { data.slots[0].fx.spotSequenceRate = 3; });
    reject(data => { data.slots[0].fx.spotHead0Motion = 2.5; });
    reject(data => { data.slots[0].fx.ledPattern = 63; });
    reject(data => { data.slots[0].fx.vjMaster = null; });
    reject(data => { data.slots[0].colour.hue = 3; });
    reject(data => { data.slots[0].name = '\u0000'; });
    assert.throws(() => h.presets.import(' '.repeat(65537)));
    assert.throws(() => h.presets.save(12));
});

test('storage errors leave the saved library unchanged and corrupted data is never silently overwritten', () => {
    const h = harness();
    h.presets.save(0, 'Keep me');
    const original = h.presets.export(), goodSet = h.storage.setItem;
    h.storage.setItem = () => { throw new Error('Storage is full'); };
    assert.throws(() => h.presets.save(1), /Storage is full/);
    assert.equal(h.presets.export(), original);
    assert.throws(() => h.presets.rename(0, 'Lost'), /Storage is full/);
    assert.equal(h.presets.slots[0].name, 'Keep me');
    h.storage.setItem = goodSet;
    h.data.set(h.LightingPresets.KEY, 'not json');
    const broken = new h.LightingPresets(h.club);
    assert.match(broken.error, /Could not read/);
    assert.match(h.notices.at(-1), /Could not read/);
    assert.throws(() => broken.save(0), /Could not read/);
    assert.equal(h.data.get(h.LightingPresets.KEY), 'not json');
    broken.import(original);
    assert.equal(broken.error, '');
});

test('desk selection never recalls; overwrite and delete require a second matching press', () => {
    const h = harness();
    h.press('presetSave');
    assert.ok(h.presets.slots[0]);
    h.club.spotlightSpeed = 1.8;
    h.press('presetSave');
    assert.equal(h.presets.slots[0].fx.spotlightSpeed, 0.6);
    assert.match(h.club._vjDeskButtonState({ kind: 'presetSave' }).value, /CONFIRM/);
    h.press('presetSave');
    assert.equal(h.presets.slots[0].fx.spotlightSpeed, 1.8);
    h.press('presetNext');
    assert.equal(h.presets.selected, 1);
    assert.equal(h.changes(), 0);
    h.press('presetPrevious');
    h.press('presetRecall');
    assert.equal(h.changes(), 1);
    h.press('presetDelete');
    assert.ok(h.presets.slots[0]);
    h.press('presetDelete');
    assert.equal(h.presets.slots[0], null);
});
