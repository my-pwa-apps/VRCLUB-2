import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function load(...paths) {
    const window = {};
    const context = vm.createContext({ window, console, performance, URLSearchParams });
    for (const path of paths) vm.runInContext(read(path), context, { filename: path });
    window.run = code => vm.runInContext(code, context);
    return window;
}

const layout = load('js/paradisoLayout.js');
const L = layout.ParadisoLayout, P = layout.PARADISO_VENUE;
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('venue registry keeps Paradiso rooms in their own namespace and falls back to NOCTURNE', () => {
    const { Venues } = load('js/venues.js');
    assert.deepEqual(Array.from(Venues.ids), ['nocturne', 'gashouder', 'paradiso']);
    assert.equal(Venues.resolve('constructor'), 'nocturne');
    assert.equal(Venues.relayRoom('nocturne', 'lobby'), 'lobby');
    assert.equal(Venues.relayRoom('paradiso', 'lobby'), 'lobby~paradiso');
    assert.ok(Venues.relayRoom('paradiso', 'x'.repeat(80)).length <= 64);
    assert.equal(Venues.localRoom('paradiso', 'lobby~paradiso'), 'lobby');
    assert.equal(Venues.localRoom('paradiso', 'lobby'), null);
    assert.equal(Venues.localRoom('nocturne', 'lobby~paradiso'), null);
    // A live event's root room belongs to one venue; its overflow rooms are venue-neutral.
    assert.equal(Venues.acceptsRoom('nocturne', 'lobby~paradiso'), false);
    assert.equal(Venues.acceptsRoom('paradiso', 'lobby'), false);
    assert.equal(Venues.acceptsRoom('paradiso', 'private-live-abc-1'), true);
});

test('walking levels follow the floor plan: keyhole floor, steps, raised sides, stage and two galleries', () => {
    assert.equal(L.floorHeight(0, -3), 0);
    near(L.floorHeight(P.hall.halfWidth - 0.3, 0), P.sideFloor.height);
    near(L.floorHeight(P.sideFloor.inner + 0.05, 0), P.sideFloor.stepHeight);
    // The stage is not climbable from the floor, but walking on it keeps you there.
    assert.equal(L.walkLevel(0, -7, 0), 0);
    assert.equal(L.walkLevel(0, -7, P.stage.height), P.stage.height);
    // Under a gallery the floor stays; on the gallery you stay on the gallery.
    const [first, second] = P.balconies;
    near(L.walkLevel(first.edgeX + 1, 0, P.sideFloor.height), P.sideFloor.height);
    near(L.walkLevel(first.edgeX + 1, 0, first.y), first.y);
    near(L.walkLevel(second.edgeX + 1, 0, second.y), second.y);
});

const walk = (points, feet) => {
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i];
        const count = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.08);
        for (let k = 1; k <= count; k++) {
            const x = ax + (bx - ax) * k / count, z = az + (bz - az) * k / count;
            const next = L.walkLevel(x, z, feet);
            assert.ok(Math.abs(next - feet) < 0.2, `jump ${feet} -> ${next} at ${x.toFixed(2)}, ${z.toFixed(2)}`);
            feet = next;
        }
    }
    return feet;
};

test('every travel point, dancer and guest stands on a real surface', () => {
    const onSurface = (x, z, y, label) => near(L.walkLevel(x, z, y), y, 0.01, label);
    for (const [key, view] of Object.entries(L.viewpoints())) onSurface(view.x, view.z, view.level, key);
    const id = () => 0;
    for (const slot of [...L.crowdSlots(id), ...L.guestSlots(id)]) onSurface(slot.x, slot.z, slot.y, 'slot');
    // A wanderer's round stays on its floor: no leg drops off an edge or jumps a step.
    for (const slot of L.guestSlots(id).filter(s => s.walker)) {
        walk(slot.walker.nodes.map(node => [node.x, node.z]), slot.y);
    }
});

test('a hand-set dancer count fills up to the limit without crowding, and optional guests keep their own spots', () => {
    const slots = L.crowdSlots(() => 0);
    assert.equal(slots.length, P.maxDancers);
    const all = [...slots, ...L.realisticSlots(() => 0, ['a', 'b', 'c', 'd', 'e', 'f'])];
    for (const spot of all) near(L.walkLevel(spot.x, spot.z, spot.y), spot.y, 0.01);
    for (let i = 0; i < all.length; i++) {
        for (let j = 0; j < i; j++) {
            assert.ok(Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z) >= 0.95, `dancers ${i} and ${j} overlap`);
        }
    }

    const values = new Map();
    const window = load('js/paradisoLayout.js');
    Object.assign(window, { VRClubAvatars: class {}, dispatchEvent() {} });
    window.run('globalThis.CustomEvent = class { constructor(type) { this.type = type; } }');
    window.run('globalThis.log = { info() {}, warn() {}, error() {} }');
    window.run('globalThis.localStorage = undefined');
    window.localStorage = { setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
    window.run('globalThis.localStorage = window.localStorage');
    window.run(read('js/club/11-crowd.js'));
    const club = Object.assign(Object.create(window.VRClubCrowd.prototype), {
        venueId: 'paradiso', graphicsTier: 'ultra', paradisoCrowdOverride: null, realisticGuests: 0,
        showErrorMessage() {}, _applyCrowdSize() {}, isPeopleVisible: () => true
    });
    assert.equal(club.getCrowdCount(), P.crowd.ultra.dancers);
    assert.equal(club.setCrowdCount(P.maxDancers + 1), false);
    assert.equal(club.setCrowdCount(50), true);
    assert.equal(club.getCrowdCount(), 50);
    assert.equal(values.get('vrclub.paradisoCrowdCount'), '50');
    assert.equal(club.setCrowdCount(null), true);
    assert.equal(club.getCrowdCount(), P.crowd.ultra.dancers);
    assert.equal(club.realisticGuestTarget(), 0);
    assert.equal(club.setRealisticGuests(6), true);
    assert.equal(club.realisticGuestTarget(), 6);
    assert.throws(() => club.setRealisticGuests(5), { name: 'RangeError' });
});

test('each dancer and guest is a different character model that exists, on every tier', () => {
    const ids = [...read('js/club/11-avatars.js').matchAll(/\{ id: '(\w+)'/g)].map(match => match[1]);
    const source = name => ids.indexOf(name);
    for (const [tier, size] of Object.entries(P.crowd)) {
        const cast = [...L.crowdSlots(source).slice(0, size.dancers), ...L.guestSlots(source).slice(0, size.guests)];
        assert.equal(cast.length, size.dancers + size.guests, tier);
        assert.ok(cast.every(slot => slot.src >= 0), `${tier}: unknown model`);
        assert.equal(new Set(cast.map(slot => slot.src)).size, cast.length, `${tier}: a model appears twice`);
    }
});

test('every walker and the mingler have a Walk clip in both character styles, or they glide with legs still', () => {
    const catalog = load('js/characterCatalog.js').CharacterCatalog;
    const clips = path => {
        const bytes = readFileSync(new URL(`../${path}`, import.meta.url));
        return JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))).animations.map(a => a.name);
    };
    const walkers = L.guestSlots(id => id).filter(slot => slot.walker).map(slot => slot.src);
    assert.ok(walkers.length > 0);
    for (const id of [...walkers, 'm6']) {
        for (const path of [`js/models/avatars/club-crowd-${id}.glb`, catalog.people[catalog.npcs[id]].url.slice(2)]) {
            assert.ok(clips(path).includes('Walk'), `${id}: ${path} has no Walk clip`);
        }
    }
});

test('steps at both ends of the stage climb from the raised side floor onto it', () => {
    const { steps, frontZ, height } = P.stage;
    for (const side of [-1, 1]) {
        const x = side * (steps.x0 + steps.x1) / 2;
        near(walk([[x, frontZ + steps.run + 0.5], [x, frontZ - 0.6]], P.sideFloor.height), height, 0.01);
        near(walk([[x, frontZ - 0.6], [x, frontZ + steps.run + 0.5]], height), P.sideFloor.height, 0.01);
    }
});

test('the DJ table holds the VJ desk panels that stand either side of the console', () => {
    // vjDesk.js: two 1.32 m panels centred 1.28 m either side, turned 0.3 rad toward the operator.
    const panelEdge = 1.28 + 1.32 / 2 * Math.cos(0.3);
    assert.ok(P.dj.tableWidth / 2 >= panelEdge, `table half width ${P.dj.tableWidth / 2} < panel edge ${panelEdge}`);
    const backZ = P.dj.tableZ - P.dj.tableDepth / 2;
    assert.ok(backZ - P.stage.rearZ > 1, 'room to stand behind the table');
    assert.ok(P.stage.frontZ - (P.dj.tableZ + P.dj.tableDepth / 2) > 0.5, 'the table stays clear of the stage edge');
});

test('the entrance wing and the 1879 stairs lead to both galleries and out into the street', () => {
    const f = P.foyer, [first, second] = P.balconies;
    // From the dance floor through the porch and vestibule, up the right-hand stair to the first gallery.
    let feet = walk([[0, 8], [0, 15], [0, 17.2], [8.8, 17.2], [8.8, 13.5], [8.8, 11]], 0);
    near(feet, first.y, 0.01);
    // Back to the wing, up the long flight behind the rear wall to the second gallery.
    feet = walk([[8.8, 11], [8.8, 13.5], [6, 13.5], [4.8, 15.3], [-6.5, 15.3], [-7, 13.5], [-7, 10]], feet);
    near(feet, second.y, 0.01);
    // Down again, out of the front doors and across the street.
    feet = walk([[-7, 10], [-7, 15.3], [4.8, 15.3], [6, 13.5], [8.8, 13.5], [8.8, 17.2], [0, 17.2], [0, 23.5], [0, 31]], feet);
    near(feet, P.street.y, 0.01);
    assert.equal(L.outdoorAmount(0, 0), 0);
    assert.equal(L.outdoorAmount(0, 30), 1);
    assert.equal(L.enclosure(0), 1);
    assert.ok(L.enclosure(f.frontZ) < 0.4);
});

test('optics stop at the apse, the vault and the galleries', () => {
    const hit = (ox, oy, oz, dx, dy, dz) => {
        const out = {};
        assert.ok(L.intersect(ox, oy, oz, dx, dy, dz, out));
        return out;
    };
    near(hit(0, 8, 0, 0, 0, -1).pz, L.apseWallZ(0), 0.05);
    near(hit(0, 8, 0, 0, 1, 0).py, P.vault.apexY, 0.05);
    near(hit(0, 8, -7, 0, -1, 0).py, P.stage.height, 0.05);
});

test('the five Paradiso light shows use only known look keys, and the architectural one never strobes', () => {
    const window = load('js/paradisoShow.js', 'js/showDirector.js');    const programs = window.ShowDirector.programsForVenue('paradiso');
    assert.deepEqual(Array.from(programs), ['paradisoClassic', 'amsterdamTechno', 'houseDisco', 'trance', 'architectural']);
    const club = { venueId: 'paradiso', vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const show = new window.ShowDirector(club);
    assert.equal(show.program, 'paradisoClassic');
    // A look key must be something the club actually reads: a property it initialises, or a meta key.
    const known = new Set([...window.ShowDirector.META_KEYS, ...window.ParadisoShow.META_KEYS,
        ...readdirSync(new URL('../js/club/', import.meta.url)).filter(name => /^0\d-.*\.js$/.test(name))
            .flatMap(name => [...read(`js/club/${name}`).matchAll(/this\.(\w+)\s*=[^=]/g)].map(match => match[1]))]);
    for (const program of programs) {
        show.setProgram(program);
        for (const movement of Object.values(show.movements)) {
            for (const cue of movement.cues) {
                const look = show.looks[cue.look];
                assert.ok(look, `${program} ${cue.look}`);
                for (const key of Object.keys(look)) assert.ok(known.has(key) || /^spotHead[0-5]Color$/.test(key), `${program}.${cue.look}.${key}`);
                if (program === 'architectural') assert.equal(look.strobesActive, false);
            }
        }
    }
    assert.equal(window.ShowDirector.remoteProgram('paradiso', 'trance'), 'trance');
    assert.equal(window.ShowDirector.remoteProgram('paradiso', 'nocturne'), 'paradisoClassic');
});

test('the default show runs as a VJ set: strobes at the peaks only, dark solos and an accelerating climb', () => {
    const window = load('js/paradisoShow.js', 'js/showDirector.js');
    const club = { venueId: 'paradiso', vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const show = new window.ShowDirector(club);
    const cues = name => show.movements[name].cues.map(cue => show.looks[cue.look]);
    for (const movement of ['pulse', 'ascent', 'ignition']) {
        assert.ok(cues(movement).some(look => look.strobesActive), `${movement} has strobes`);
    }
    for (const movement of ['arrival', 'afterglow']) {
        assert.ok(cues(movement).every(look => !look.strobesActive), `${movement} stays strobe-free`);
    }
    // Under any other subject the strobe is a bar accent; only the storm strobes on the beat.
    for (const [name, look] of Object.entries(show.looks)) {
        if (look.strobesActive && name !== 'releaseHit' && name !== 'storm') assert.equal(look.strobeSync, 'bar', name);
    }
    for (const name of ['bdFall', 'bdSheet', 'bdAurora', 'bdRise']) assert.equal(show.looks[name].strobesActive, false, name);
    // One aerial idea at a time.
    for (const movement of Object.values(show.movements)) {
        for (const cue of movement.cues) {
            const look = show.looks[cue.look];
            const ideas = [look.lasersActive, look.laserSheetActive, look.laserCanopyActive].filter(Boolean).length;
            assert.ok(ideas <= 1, `${cue.look} mixes ${ideas} laser ideas`);
        }
    }
    // The climb steps the floor spots every four beats, then two, then one.
    const rates = Array.from(show.movements.ascent.cues).map(cue => cue.look).filter(name => /^(climb\d|lift)$/.test(name))
        .map(name => show.looks[name].parRate);
    assert.deepEqual(rates, [4, 2, 1]);
});

test('Paradiso has no laser sheet: the hall is too small for one', () => {
    assert.equal(L.rigLayout().laserSheetPositions, undefined);
    const window = load('js/paradisoShow.js', 'js/showDirector.js');
    const show = new window.ShowDirector({ venueId: 'paradiso', vjManualMode: false, photosensitiveSafeMode: false, vjDirector: {} });
    for (const program of window.ShowDirector.programsForVenue('paradiso')) {
        show.setProgram(program);
        for (const [name, look] of Object.entries(show.looks)) assert.equal(look.laserSheetActive, false, `${program}.${name}`);
    }
});

test('lasers and spots never share a scene in any Paradiso show', () => {
    const window = load('js/paradisoShow.js', 'js/showDirector.js');
    const club = { venueId: 'paradiso', vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const show = new window.ShowDirector(club);
    const lasers = look => look.lasersActive || look.laserSheetActive || look.laserCanopyActive;
    const spots = look => look.lightsActive || look.parSpotsActive !== false || look.mirrorBallActive;
    for (const program of window.ShowDirector.programsForVenue('paradiso')) {
        show.setProgram(program);
        for (const [name, look] of Object.entries(show.looks)) {
            if (lasers(look)) assert.ok(!spots(look), `${program}.${name} mixes lasers and spots`);
            assert.ok([look.lasersActive, look.laserSheetActive, look.laserCanopyActive].filter(Boolean).length <= 1, `${program}.${name}`);
        }
        const deck = {};
        const director = { club: deck, looks: show.looks, setPieces: show.setPieces, _barCounter: 0,
            _applyLook: look => Object.assign(deck, look) };
        show.setPieces.countdown.onStart?.(director);
        show.setPieces.countdown.onBar(director, 3);
        if (program !== 'architectural') assert.ok(deck.lasersActive, `${program} countdown brings in lasers on its last bar`);
        if (lasers(deck)) assert.ok(!spots(deck), `${program} countdown mixes lasers and spots`);
    }
});

test('the stage pars above the DJ throw beams in spot scenes and go dark in laser scenes and blackouts', () => {
    const sandbox = { console, performance, Math, Float32Array, Uint8Array, Array, Object, Number, Map, Set, JSON, Date,
        setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {}, navigator: { userAgent: 'node' },
        document: { createElement: () => ({ getContext: () => null, style: {} }), addEventListener() {}, removeEventListener() {} } };
    sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    for (const path of ['js/vendor/babylon.js', 'js/paradisoLayout.js', 'js/paradisoSpots.js']) vm.runInContext(read(path), sandbox);
    sandbox.BABYLON.Logger.LogLevels = 0;
    const scene = new sandbox.BABYLON.Scene(new sandbox.BABYLON.NullEngine());
    const club = Object.assign({ scene, vjBPM: 120, lightsActive: true, parSpotsActive: true, masterIntensity: 1,
        smokeActive: true, currentSpotColor: new sandbox.BABYLON.Color3(1, 0, 0) }, sandbox.ParadisoFloorSpots);
    club.createParadisoParSpots();
    const spots = club._paradisoParSpots, stage = spots.cans.map((can, i) => [can, i]).filter(([can]) => can.stage);
    assert.equal(stage.length, 18);
    const colour = new sandbox.BABYLON.Color3(1, 0.7, 0.4);
    const run = () => { for (let k = 0; k < 90; k++) club.updateParadisoParSpots(1 / 30, colour, 0.8); };
    const beams = () => stage.map(([, i]) => spots.colors[0][i * 4 + 3]);
    const lenses = () => stage.map(([, i]) => spots.colors[2][i * 4 + 3]);
    run();
    assert.ok(beams().every(a => a > 0.05) && lenses().every(a => a > 0.5), 'lit with a beam');
    for (const off of [{ lasersActive: true, lightsActive: false, parSpotsActive: false },
        { showDirector: { _blackoutBeats: 2 } }]) {
        const keep = { ...club };
        Object.assign(club, off);
        run();
        assert.ok(beams().every(a => a < 0.01) && lenses().every(a => a === 0), JSON.stringify(off));
        Object.assign(club, { lasersActive: false, lightsActive: keep.lightsActive, parSpotsActive: keep.parSpotsActive, showDirector: null });
    }
    scene.getEngine().dispose();
});

test('floor spot chases never step faster than 2.5 times a second, and calm down under Safe Mode', () => {
    const { ParadisoSpots } = load('js/paradisoLayout.js', 'js/paradisoSpots.js');
    for (let bpm = 70; bpm <= 200; bpm += 5) {
        for (const rate of ParadisoSpots.RATES) {
            assert.ok(ParadisoSpots.interval(rate, bpm, false) * 60 / bpm >= 0.4 - 1e-9, `${rate} at ${bpm}`);
            assert.ok(ParadisoSpots.interval(rate, bpm, true) >= 4);
        }
    }
    const cans = load('js/paradisoLayout.js').ParadisoLayout.rigLayout().parSpots;
    assert.equal(cans.length, 24);
    for (const can of cans) assert.ok(can.tz > P.stage.frontZ + 0.8 && Math.abs(can.tx) < P.hall.halfWidth - 1, 'on the dance floor');
    ParadisoSpots.PATTERN_NAMES.forEach((name, pattern) => {
        for (let step = 0; step < 12; step++) {
            const levels = cans.map(can => ParadisoSpots.level(pattern, can, step, step * 0.5));
            assert.ok(levels.every(level => level >= 0 && level <= 1), name);
            assert.ok(levels.some(level => level > 0.5) || pattern === 6 || pattern === 7, `${name} step ${step} lights something`);
        }
    });
});

test('the Paradiso desk offers floor spots instead of the LED wall, and no laser sheet', () => {
    const controls = Array.from(load('js/vjDesk.js').run('vjDeskLayout(true, false, false).lights.map(b => b.control)'));
    for (const control of ['ledWallActive', 'cycleLedPattern', 'ledMonochrome', 'cycleLedBrightness',
        'laserSheetActive', 'cycleSheetSpeed', 'cycleSheetBrightness']) assert.ok(!controls.includes(control), control);
    for (const control of ['parSpotsActive', 'cycleParPattern', 'cycleParRate', 'cycleParBrightness']) assert.ok(controls.includes(control), control);
});

test('the Paradiso detail governor steps down quickly and recovers only after sustained health', () => {
    const { ParadisoDetail } = load('js/paradisoExperience.js');
    const detail = new ParadisoDetail({ evalSeconds: 1, holdSeconds: 1, recovery: 3 });
    const bad = { frames: 100, overBudgetShare: 0.5, p95: 30, budgetMs: 13.9 };
    const good = { frames: 100, overBudgetShare: 0, p95: 12, budgetMs: 13.9 };
    let now = 1;
    assert.equal(detail.evaluate(bad, now), 1);
    assert.equal(detail.evaluate(bad, now += 0.5), null);
    assert.equal(detail.evaluate(bad, now += 1), 2);
    for (let i = 0; i < 2; i++) assert.equal(detail.evaluate(good, now += 1.1), null);
    assert.equal(detail.evaluate(good, now += 1.1), 1);
});
