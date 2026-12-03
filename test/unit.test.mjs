// Behavioural unit tests.
//
// These EXECUTE first-party code in a VM with a minimal BABYLON stub. A previous
// version of this file was mostly `assert.match(readFileSync(...), /some regex/)`,
// which is a change detector: it cannot catch an off-by-one or an inverted branch,
// but it does fail whenever someone renames a parameter. Those were removed; what
// remains either runs the code or asserts a genuine cross-file invariant that
// nothing else can enforce.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { Blob } from 'node:buffer';
import { readClubSource } from './club-sources.mjs';
import { sanitizeShow, sanitizeState } from '../worker/src/relay.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** Minimal BABYLON surface: enough for the pure logic under test. */
function makeBabylonStub() {
    class Color3 {
        constructor(r = 0, g = 0, b = 0) { this.r = r; this.g = g; this.b = b; }
        set(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
        copyFrom(o) { return this.set(o.r, o.g, o.b); }
        copyFromFloats(r, g, b) { return this.set(r, g, b); }
        scale(f) { return new Color3(this.r * f, this.g * f, this.b * f); }
        scaleToRef(f, out) { return out.set(this.r * f, this.g * f, this.b * f); }
        clone() { return new Color3(this.r, this.g, this.b); }
    }
    class Vector3 {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    }
    // Used by the hue-cycling LED patterns.
    Color3.HSVtoRGBToRef = (h, s, v, out) => {
        const c = v * s;
        const hp = (((h % 360) + 360) % 360) / 60;
        const x = c * (1 - Math.abs((hp % 2) - 1));
        const m = v - c;
        const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x]
            : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
        return out.set(r + m, g + m, b + m);
    };
    return { Color3, Vector3, Material: { MATERIAL_OPAQUE: 0 } };
}

function loadClassic(relativePath, globals = {}) {
    const window = {};
    const context = vm.createContext({
        window,
        console,
        URL,
        Blob,
        Map,
        Set,
        Promise,
        Math,
        JSON,
        Object,
        Array,
        Number,
        String,
        performance: { now: () => 0 },
        localStorage: { getItem: () => null, setItem() {} },
        log: { info() {}, warn() {}, error() {} },
        ...globals
    });

    window.window = window;
    window.location = { href: 'https://vrclub.example/', protocol: 'https:' };
    if (/^js\/club\/10-ui/.test(relativePath) || relativePath === 'js/multiplayer.js') {
        vm.runInContext(readFileSync(join(ROOT, 'js/showDirector.js'), 'utf8'), context);
    }
    vm.runInContext(readClubSource(join(ROOT, relativePath)), context, { filename: relativePath });
    if (relativePath === 'js/club/11-audio-crowd.js') {
        for (const file of ['js/characterCatalog.js', 'js/characterStyles.js',
            'js/customAvatarAppearance.js', 'js/uploadedAvatarSharing.js']) {
            vm.runInContext(readFileSync(join(ROOT, file), 'utf8'), context, { filename: file });
        }
        Object.assign(window.VRClubAudioCrowd.prototype, window.CharacterStyles);
    }
    return { window, context };
}

test('DEV activities follow actual surfaces, clear fixed people and use the real furniture', async () => {
    const { DevAttendees, DEV_DESTINATIONS, DANCE_SPOTS } = await import('../worker/src/devAttendees.js');
    const venue = loadClassic('js/venueDressing.js').window.VenueLayout;
    const mezz = loadClassic('js/mezzanine.js').window.MezzanineLayout;
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}, log: { info() {}, warn() {}, error() {} }
    });
    const Crowd = window.VRClubAudioCrowd;
    const floor = Object.assign(Object.create(Crowd.prototype), {
        tierSettings: { crowdSize: 14, guestSize: 8 }, npcAvatars: [], _loadCrowdSources: async () => {},
        _applyDJ: async () => true, _initialDJId: () => 'male', _spawnCrowdTo() {}, _spawnLocalPlayerBody() {},
        _applyCrowdSize() {}, _refreshShadowCasters() {}, _spawnAvatar() {}
    });
    await floor.createDancingNPCs();
    const fixedPeople = [...floor._crowdSlots, ...floor._guestSlots().filter(slot => !slot.mingles && !slot.y)];
    for (const spot of DANCE_SPOTS) for (const npc of floor._crowdSlots) {
        assert.ok(Math.hypot(spot.x - npc.x, spot.z - npc.z) >= 0.8, 'dance destination overlaps a floor dancer');
    }
    for (const seat of DEV_DESTINATIONS.filter(place => place.id.startsWith('bar-'))) {
        assert.equal(seat.x, venue.bar.stoolX);
        assert.ok(venue.bar.stoolZ.includes(seat.z) && seat.z !== -11.6);
        assert.equal(seat.seatH, 0.76);
    }
    for (const [i, z] of venue.restroom.toiletZ.entries()) {
        const seat = DEV_DESTINATIONS.find(place => place.id === `toilet-${i}`);
        assert.equal(seat.x, venue.restroom.toiletSeatX);
        assert.equal(seat.z, z);
        assert.equal(seat.seatH, venue.restroom.toiletSeatY);
    }
    for (const [i, offset] of venue.lounge.seats.entries()) {
        const seat = DEV_DESTINATIONS.find(place => place.id === `lounge-${i}`);
        assert.equal(seat.x, venue.lounge.x + offset);
        assert.equal(seat.z, venue.lounge.seatZ);
        assert.equal(seat.seatH, venue.lounge.seatY);
    }
    for (const [i, stool] of mezz.stools.entries()) {
        const seat = DEV_DESTINATIONS.find(place => place.id === `balcony-${i}`);
        assert.equal(seat.x, stool.x);
        assert.equal(seat.z, stool.z);
        assert.equal(seat.floorY, mezz.deck.top);
    }
    const seen = new Set();
    for (let index = 0; index < 31; index++) {
        const simulation = new DevAttendees(123, 0), bot = simulation.add(index);
        let previous = bot.state;
        for (let step = 1; step <= 7000; step++) {
            simulation.step(step * 100);
            const state = bot.state;
            const actual = venue.vestibule.walkLevel(state.x, state.z) ??
                mezz.walkLevel(state.x, state.z, state.floorY);
            assert.ok(Math.abs(state.floorY - actual) < 0.1, `bot ${index} left its surface at ${state.x}, ${state.z}: ${state.floorY} vs ${actual}`);
            assert.ok(Math.hypot(state.x - previous.x, state.z - previous.z) <= 0.14, 'a normal walk must not jump after a turn or loop');
            if (state.floorY < 0.1) for (const npc of fixedPeople) {
                assert.ok(Math.hypot(state.x - npc.x, state.z - npc.z) >= 0.6,
                    `bot ${index} at ${state.x},${state.z} walked into fixed person ${npc.x},${npc.z}`);
            }
            assert.ok(Object.entries(state).every(([key, value]) => key === 'seat'
                ? DEV_DESTINATIONS.some(place => place.id === value) : typeof value === 'boolean' || Number.isFinite(value)));
            if (state.dancing) seen.add('dance');
            if (state.seated) seen.add('seat');
            if (state.floorY === 3) seen.add('balcony');
            if (state.z > 6.6) seen.add('street');
            previous = state;
        }
    }
    assert.deepEqual([...seen].sort(), ['balcony', 'dance', 'seat', 'street']);
});

test('DEV indoor conversations keep partners close and turn toward the side of their face', async () => {
    const { DevAttendees, DEV_DESTINATIONS } = await import('../worker/src/devAttendees.js');
    const places = DEV_DESTINATIONS.filter(place => place.group === 'inside-mid');
    for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) {
        const gap = Math.hypot(places[i].x - places[j].x, places[i].z - places[j].z);
        assert.ok(gap >= 0.8 && gap <= 0.91);
    }
    const simulation = new DevAttendees(123, 0), first = simulation.add(0), second = simulation.add(1);
    first.destination = places[0]; first.position = { ...places[0] };
    second.destination = places[1]; second.position = { ...places[1] };
    simulation._socialize();
    assert.equal(first.state.talking, true);
    assert.ok(Math.abs(first.state.rotY - Math.atan2(second.position.x - first.position.x, second.position.z - first.position.z) - 0.2) < 1e-9);
});

test('DEV activity decisions are frame-rate independent and never walk into a real guest', async () => {
    const { DevAttendees } = await import('../worker/src/devAttendees.js');
    const a = new DevAttendees(456, 0), b = new DevAttendees(456, 0);
    const first = a.add(2), second = b.add(2);
    for (let i = 1; i <= 2000; i++) a.step(i * 50);
    for (let i = 1; i <= 1000; i++) b.step(i * 100);
    assert.ok(Math.hypot(first.state.x - second.state.x, first.state.z - second.state.z) < 1e-6);
    const waiting = new DevAttendees(456, 0), guest = waiting.add(2);
    guest.departAt = guest.chooseAt = 0;
    waiting.step(50);
    assert.ok(guest.path);
    const old = { ...guest.state };
    const next = guest.path[guest.waypoint];
    const dx = next.x - guest.position.x, dz = next.z - guest.position.z, length = Math.hypot(dx, dz);
    const obstruction = { x: old.x + dx / length * 0.1, z: old.z + dz / length * 0.1, floorY: old.floorY };
    waiting.step(100, [obstruction]);
    assert.deepEqual(guest.state, old);
    const arrival = new DevAttendees(456, 0).add(2, [old]);
    assert.ok(Math.hypot(arrival.state.x - old.x, arrival.state.floorY - old.floorY, arrival.state.z - old.z) >= 1.25,
        'a replacement attendee must not spawn inside a real guest');
});

test('DEV furniture yields safely to real guests, including reservations made while somebody is approaching', async () => {
    const { DevAttendees } = await import('../worker/src/devAttendees.js');
    const simulation = new DevAttendees(456, 0);
    for (let index = 0; index < 31; index++) simulation.add(index);
    const occupant = [...simulation.guests.values()].find(bot => bot.state.seat?.startsWith('toilet-'));
    assert.ok(occupant);
    const seat = { ...occupant.position, seated: true };
    assert.equal(simulation.yieldSeat('missing-seat'), false);
    assert.equal(simulation.yieldSeat(occupant.destination.id), true);
    assert.equal(occupant.state.seated, false, 'the toilet door opens before the guest walks out');
    const start = { ...occupant.position };
    simulation.step(250, [seat]);
    assert.deepEqual(occupant.position, start, 'wait for the physical door to open');
    for (let now = 500; now <= 15000; now += 250) simulation.step(now, [seat]);
    assert.ok(Math.hypot(occupant.position.x - seat.x, occupant.position.z - seat.z) > 0.85);
    assert.ok(![...simulation.guests.values()].some(bot => bot.state.seated &&
        Math.hypot(bot.state.x - seat.x, bot.state.z - seat.z) < 1));

    const approaching = new DevAttendees(789, 0), walker = approaching.add(0);
    walker.departAt = walker.chooseAt = 0;
    approaching.step(50);
    assert.ok(walker.path);
    const destination = { ...walker.destination, seated: true };
    const origin = walker.origin.id, previous = { ...walker.position };
    approaching.step(100, [destination]);
    assert.equal(walker.destination.id, origin, 'a newly occupied destination cancels the approach');
    assert.ok(walker.returning || !walker.path);
    assert.ok(Math.hypot(walker.position.x - previous.x, walker.position.z - previous.z) < 0.1, 'backtracking never teleports');
});

test('DEV attendees mingle for an hour without walking queues, overlaps, jumps or mandatory circuits', async () => {
    const { DevAttendees } = await import('../worker/src/devAttendees.js');
    for (const [seed, stepMs] of [[123, 100], [456, 50], [789, 250], [0, 100], [0xffffffff, 100]]) {
        const simulation = new DevAttendees(seed, 0);
        const guests = Array.from({ length: 31 }, (_, index) => {
            const bot = simulation.add(index);
            return { bot, travelled: bot.travelled, previous: bot.state, waitMs: 0 };
        });
        let minimumGap = Infinity, maximumStep = 0, movingSamples = 0, longestWait = 0;
        const activities = new Set(), furniture = new Set();
        for (let now = stepMs; now <= 3_600_000; now += stepMs) {
            simulation.step(now);
            assert.ok([...simulation.guests.values()].filter(bot => bot.path).length <= 3,
                'the simultaneous walking limit applies on every update, not just on average');
            for (const guest of guests) {
                const state = guest.bot.state;
                maximumStep = Math.max(maximumStep, Math.hypot(state.x - guest.previous.x, state.z - guest.previous.z));
                guest.previous = state;
                activities.add(guest.bot.destination.activity);
                if (state.seated) furniture.add(state.seat.split('-')[0]);
                if (guest.bot.path) movingSamples++;
                if (guest.bot.path && guest.bot.travelled === guest.travelled) {
                    guest.waitMs += stepMs;
                    longestWait = Math.max(longestWait, guest.waitMs);
                } else guest.waitMs = 0;
                guest.travelled = guest.bot.travelled;
            }
            for (let i = 0; i < guests.length; i++) for (let j = i + 1; j < guests.length; j++) {
                const a = guests[i].bot.state, b = guests[j].bot.state;
                minimumGap = Math.min(minimumGap, Math.hypot(a.x - b.x, a.floorY - b.floorY, a.z - b.z));
            }
        }
        assert.ok(minimumGap >= 0.6 - 1e-7, `seed ${seed} overlapped bodies: ${minimumGap}`);
        assert.ok(maximumStep <= 1.15 * stepMs / 1000 + 1e-7, `seed ${seed} jumped: ${maximumStep}`);
        assert.ok(movingSamples / (3_600_000 / stepMs) <= 3, 'most guests should be doing an activity, not circulating');
        assert.ok(longestWait <= 1200, `seed ${seed} leaves a walking guest queued for ${longestWait} ms`);
        for (const guest of guests) {
            assert.ok(guest.bot.completed >= 3, `seed ${seed}, bot ${guest.bot.index} never changed activities`);
            assert.ok(guest.bot.visits.size >= 2, 'guests choose different kinds of activity');
        }
        assert.deepEqual([...activities].sort(), ['air', 'dance', 'seat', 'talk', 'toilet', 'watch']);
        assert.deepEqual([...furniture].sort(), ['balcony', 'bar', 'lounge', 'toilet']);
        for (const guest of guests) simulation.remove(guest.bot.index);
        assert.equal(simulation.resources.size, 0, 'departing attendees must release every corridor and dance spot');
    }
});

test('DEV guests have distinct names and exchange scripted conversation turns only with present partners', async () => {
    const { DevAttendees, ATTENDEE_NAMES } = await import('../worker/src/devAttendees.js');
    const { ALLOWED_EMOJI, ALLOWED_GESTURES, sanitizeName } = await import('../worker/src/relay.js');
    assert.equal(ATTENDEE_NAMES.length, 31);
    assert.equal(new Set(ATTENDEE_NAMES).size, 31);
    for (const name of ATTENDEE_NAMES) assert.equal(sanitizeName(name), name);
    const simulation = new DevAttendees(456, 0);
    for (let index = 0; index < 31; index++) {
        const bot = simulation.add(index);
        assert.equal(bot.name, ATTENDEE_NAMES[index]);
    }
    let conversations = 0, djReactions = 0, chats = 0, groupOfThree = false;
    const speakers = new Map();
    const firstConversation = [];
    const lastEvent = new Map();
    for (let now = 100; now <= 600000; now += 100) {
        simulation.step(now);
        for (const bot of simulation.guests.values()) {
            if (bot.state.talking && [...simulation.guests.values()].filter(other =>
                !other.path && other.destination.group === bot.destination.group).length >= 3) groupOfThree = true;
            if (bot.chat) {
                chats++;
                if (firstConversation.length < 3) firstConversation.push({ group: bot.destination.group, speaker: bot.index });
                assert.ok(!bot.path && bot.partnerIndex !== null && !bot.state.dancing);
                assert.ok(bot.chat.length <= 200);
                if (!speakers.has(bot.destination.group)) speakers.set(bot.destination.group, new Set());
                speakers.get(bot.destination.group).add(bot.index);
            }
            if (!bot.gesture && !bot.emoji) continue;
            if (bot.gesture) assert.ok(ALLOWED_GESTURES.includes(bot.gesture));
            if (bot.emoji) assert.ok(ALLOWED_EMOJI.includes(bot.emoji));
            assert.ok(now - (lastEvent.get(bot.index) ?? -Infinity) >= 23000, 'social events must not spam');
            lastEvent.set(bot.index, now);
            assert.equal(!!bot.path, false, 'never wave instead of walking along a corridor');
            if (bot.state.dancing) {
                djReactions++;
                assert.ok(Math.abs(bot.state.rotY - Math.atan2(-bot.state.x, -18 - bot.state.z)) < 1e-7);
            } else {
                conversations++;
                const partner = simulation.guests.get(bot.partnerIndex);
                assert.ok(partner, 'a social gesture must have a nearby conversation partner');
                assert.ok(Math.hypot(partner.state.x - bot.state.x, partner.state.z - bot.state.z) < 3);
            }
        }
    }
    assert.ok(conversations > 10, 'guests should visibly greet and acknowledge one another');
    assert.ok(djReactions > 10, 'dancers should occasionally cheer the resident DJ');
    assert.ok(chats > 20 && chats <= 120, 'conversation balloons are occasional, not a flood');
    assert.ok(groupOfThree, 'three guests can mingle together');
    assert.ok([...speakers.values()].some(group => group.size >= 2), 'partners take turns rather than one guest monologuing');
    assert.equal(new Set(firstConversation.map(line => line.group)).size, 1, 'finish a short exchange before cutting to another group');
    assert.notEqual(firstConversation[0].speaker, firstConversation[1].speaker);
});

test('automatic countdowns require a sustained four-bar energy rise; manual DROP remains available', () => {
        const { window } = loadClassic('js/showDirector.js');
        const makeAtAscentEnd = (energyBars) => {
            const director = new window.ShowDirector({
                vjManualMode: false,
                photosensitiveSafeMode: false,
                vjDirector: { paletteMode: 'analogous' }
            });
            director._movementName = 'ascent';
            director._movement = director.movements.ascent;
            director._cueIndex = director._movement.cues.length - 1;
            director._barsSinceMovement = 100;
            for (const energy of energyBars) {
                director._energy = energy;
                director._recordBarEnergy();
            }
            director._energy = 0.4;
            return director;
        };

        const rising = makeAtAscentEnd([0.20, 0.24, 0.29, 0.34, 0.39]);
        rising._advanceCue();
        assert.equal(rising._setPiece, rising.setPieces.countdown,
            'a sustained energy build should earn the automatic countdown');

        const flat = makeAtAscentEnd([0.38, 0.38, 0.39, 0.38, 0.39]);
        flat._advanceCue();
        assert.equal(flat._setPiece, null, 'a high but flat energy level should not trigger a countdown');
        assert.equal(flat._movementName, 'ignition', 'the energy-selected movement should still begin');
        flat.triggerShowDrop();
        assert.equal(flat._setPiece, flat.setPieces.countdown, 'the VJ must retain the manual countdown macro');
});

// ---------------------------------------------------------------------------
// Security boundary
// ---------------------------------------------------------------------------

test('multiplayer defaults to the hosted relay and migrates legacy local URLs', () => {
    const { window } = loadClassic('js/multiplayer.js');
    const { ClubMultiplayer } = window;
    const hosted = 'wss://vrclub-network.garfieldapp.workers.dev';
    assert.equal(ClubMultiplayer.HOSTED_RELAY, hosted);
    for (const stored of [null, '', 'ws://localhost:8787', 'ws://127.0.0.1:8787/',
        'ws://[::1]:8787', 'wss://custom.example', 'invalid']) {
        let saved = stored;
        const storage = { getItem: () => saved, setItem: (key, value) => { saved = value; } };
        const expected = stored === 'wss://custom.example' ? stored : hosted;
        assert.equal(ClubMultiplayer.defaultServerUrl(storage), expected);
        if (stored?.startsWith('ws:')) assert.equal(saved, hosted);
    }
    assert.equal(ClubMultiplayer.defaultServerUrl({ getItem() { throw new Error('Storage unavailable'); } }), hosted);
});

test('keyboard shortcuts leave focused buttons to native Space activation but still control scene audio', async () => {
    const source = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const start = source.indexOf('function initKeyboardShortcuts()');
    const end = source.indexOf('// =============================================================================\n// AUDIO MENU', start);
    const listeners = {};
    const audio = {
        paused: true,
        playCalls: 0,
        pauseCalls: 0,
        play() { this.paused = false; this.playCalls++; return Promise.resolve(); },
        pause() { this.paused = true; this.pauseCalls++; }
    };
    const context = vm.createContext({
        Promise,
        document: {
            addEventListener(type, handler) { listeners[type] = handler; },
            removeEventListener() {}
        },
        uiTeardowns: [],
        vrClubInstance: {
            audioElement: audio,
            moveCameraToPreset() {},
            toggleAudioPlayback() {
                if (audio.paused) void audio.play();
                else audio.pause();
            }
        },
        vjMacros: {}
    });
    vm.runInContext(source.slice(start, end), context);
    vm.runInContext('initKeyboardShortcuts()', context);
    const onKey = listeners.keydown;
    assert.equal(typeof onKey, 'function', 'keydown shortcut handler was not registered');

    let prevented = false;
    onKey({
        key: ' ',
        target: { tagName: 'BUTTON' },
        defaultPrevented: false,
        ctrlKey: false, metaKey: false, altKey: false,
        preventDefault() { prevented = true; }
    });
    assert.equal(prevented, false, 'Space on a focused button should keep the button\'s native activation');
    assert.equal(audio.playCalls, 0, 'focused button Space unexpectedly toggled audio');

    onKey({
        key: ' ',
        target: { tagName: 'DIV', closest() { return null; } },
        defaultPrevented: false,
        ctrlKey: false, metaKey: false, altKey: false,
        preventDefault() { prevented = true; }
    });
    await Promise.resolve();
    assert.equal(prevented, true, 'scene-focused Space should still be claimed by the audio shortcut');
    assert.equal(audio.playCalls, 1);

    onKey({
        key: ' ',
        target: { tagName: 'DIV', closest() { return null; } },
        defaultPrevented: true,
        ctrlKey: false, metaKey: false, altKey: false,
        preventDefault() { assert.fail('default-prevented keys must be ignored'); }
    });
    assert.equal(audio.pauseCalls, 0, 'a default-prevented Space should not pause audio');

    onKey({
        key: ' ',
        target: { tagName: 'DIV', closest: selector => selector.includes('aria-modal') ? {} : null },
        defaultPrevented: false,
        preventDefault() { assert.fail('modal shortcuts belong to the dialog'); }
    });
    assert.equal(audio.pauseCalls, 0, 'Space in a dialog must not change the music behind it');
    const shortcuts = source.slice(start, end);
    assert.match(shortcuts, /club\.toggleAudioPlayback\(\)/, 'Space delegates to the shared, host-gated transport');
    assert.doesNotMatch(shortcuts, /\.play\(\)|\.pause\(\)/, 'keyboard shortcuts do not bypass playback rules or silence errors');
});

test('the audio menu exposes labelled levels and a clipboard paste action', async () => {
    const source = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const start = source.indexOf('function initAudioMenu()');
    const end = source.indexOf('// =============================================================================\n// MULTIPLAYER', start);
    const makeEl = () => ({
        value: '',
        textContent: '',
        className: '',
        style: {},
        dataset: {},
        attributes: {},
        listeners: {},
        files: [],
        classList: {
            add() {},
            remove() {},
            contains() { return false; },
            toggle() { return false; }
        },
        addEventListener(type, handler) { this.listeners[type] = handler; },
        removeEventListener(type) { delete this.listeners[type]; },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        focus() {},
        querySelector() { return null; },
        setCustomValidity() {},
        setSelectionRange(start, end) { this.selection = [start, end]; },
        reportValidity() { return true; },
        replaceChildren() {},
        add() {}
    });
    const elements = Object.fromEntries([
        'audioToggle', 'audioMenu', 'audioMinimize', 'audioClose', 'streamUrl',
        'pasteStreamBtn', 'playStreamBtn', 'playStreamBtnLabel', 'saveStreamBtn', 'audioLinkNote', 'audioFileInput', 'audioFileName',
        'audioStatus', 'audioMenuTitle', 'audioNowPlaying', 'audioVolume',
        'audioVolumeValue', 'crowdAmbience', 'crowdAmbienceValue', 'savedSets',
        'musicRecovery', 'musicRecoveryMessage', 'retrySavedSets', 'resetSavedSets',
        'setName', 'playSavedSetBtn', 'removeSavedSetBtn', 'djStyle'
    ].map(id => [id, makeEl()]));
    elements.audioToggle.attributes['aria-expanded'] = 'false';
    elements.audioVolume.value = '1';
    elements.crowdAmbience.value = '1';

    const calls = [];
    const context = vm.createContext({
        Promise,
        Option: class {},
        document: {
            getElementById(id) { return elements[id] || null; },
            querySelectorAll() { return []; },
            addEventListener() {},
            removeEventListener() {}
        },
        window: {
            addEventListener() {},
            removeEventListener() {},
            MusicLibrary: {
                normalizeSoundCloudUrl(value) {
                    const raw = String(value || '').trim();
                    try {
                        const parsed = new URL(raw);
                        if (!/^(?:www\.|m\.)?soundcloud\.com$/i.test(parsed.hostname)) return raw;
                        const parts = parsed.pathname.split('/').filter(Boolean);
                        if (parts.length !== 2) return raw;
                        return `https://soundcloud.com/${parts[0]}/${parts[1]}`;
                    } catch (_) {
                        return raw;
                    }
                }
            }
        },
        navigator: {
            onLine: true,
            clipboard: { readText: async () => '  https://soundcloud.com/missmelera/colourizon-168  ' }
        },
        uiTeardowns: [],
        entryNowPlaying: '',
        uiLog: { info() {}, warn() {} },
        rememberedStreamUrl: () => '',
        UI_TIMING: { statusMs: 3000 },
        AudioUtils: { isResidentEpisodeUrl: () => false, formatClock: String },
        Podcasts: { get: () => ({ id: 'resident', artist: 'Hernan Cattaneo' }) },
        // The podcast player and its choice buttons are exercised by their own tests (podcasts.js).
        ensureMusicLibrary: () => ({
            current: () => null, items: [], selected: 0,
            linkAction: () => ({ play: { label: 'Play now', disabled: false }, save: { label: 'Save to my sets', disabled: true }, note: '' })
        }),
        refreshPodcastChoices() {},
        setInterval() { return 1; },
        clearInterval() {},
        localStorage: { setItem() {} },
        setTimeout() { return 1; },
        clearTimeout() {},
        vrClubInstance: {
            _audioVolume: 0.6,
            audioElement: null,
            scene: null,
            _initialDJId: () => 'male',
            _isSafeAudioUrl() { return true; },
            isFollowingHost() { return false; },
            getPlaybackInfo() { return { seekable: false, position: 0, duration: 0, playing: false }; },
            setAudioVolume(value) { calls.push(['music', value]); },
            getCrowdAmbienceLevel() { calls.push(['getAmbience']); return 0.25; },
            setCrowdAmbienceLevel(value) { calls.push(['ambience', value]); }
        }
    });
    vm.runInContext(source.slice(start, end), context);
    vm.runInContext('initAudioMenu()', context);

    assert.equal(elements.audioVolumeValue.textContent, '60%');
    assert.equal(elements.audioVolume.attributes['aria-valuetext'], '60%');
    assert.equal(elements.crowdAmbience.value, '0.25');
    assert.equal(elements.crowdAmbienceValue.textContent, '25%');
    assert.equal(elements.crowdAmbience.attributes['aria-valuetext'], '25%');
    assert.deepEqual(calls.slice(0, 2), [['getAmbience'], ['ambience', 0.25]],
        'the ambience slider should initialize from the club preference and push it back to the instance');

    elements.audioVolume.listeners.input({ target: { value: '0.4' } });
    elements.crowdAmbience.listeners.input({ target: { value: '0.1' } });
    assert.deepEqual(calls.slice(-2), [['music', 0.4], ['ambience', 0.1]]);
    assert.equal(elements.audioVolumeValue.textContent, '40%');
    assert.equal(elements.crowdAmbienceValue.textContent, '10%');

    await elements.pasteStreamBtn.listeners.click();
    assert.equal(elements.streamUrl.value, 'https://soundcloud.com/missmelera/colourizon-168');
    assert.deepEqual(elements.streamUrl.selection, [elements.streamUrl.value.length, elements.streamUrl.value.length]);
    assert.match(elements.audioStatus.textContent, /URL pasted/);

    context.navigator.clipboard.readText = async () => ' https://m.soundcloud.com/missmelera/colourizon-168?si=x&utm_source=demo&in=someone/sets/demo#t=45 ';
    await elements.pasteStreamBtn.listeners.click();
    assert.equal(elements.streamUrl.value, 'https://soundcloud.com/missmelera/colourizon-168');

    context.navigator.clipboard.readText = async () => { throw new Error('denied'); };
    await elements.pasteStreamBtn.listeners.click();
    assert.match(elements.audioStatus.textContent, /Clipboard access was blocked/);

    delete context.navigator.clipboard.readText;
    await elements.pasteStreamBtn.listeners.click();
    assert.match(elements.audioStatus.textContent, /Press and hold/);
});

test('multiplayer stops initial failures and bounds cancellable reconnects', () => {
    const sockets = [];
    const timers = new Map();
    let timerId = 0;
    class FakeSocket {
        constructor() { this.listeners = {}; sockets.push(this); }
        addEventListener(event, handler) { this.listeners[event] = handler; }
        close() { this.listeners.close(); }
        welcome() { this.listeners.message({ data: JSON.stringify({ type: 'welcome', id: 'self', peers: [] }) }); }
    }
    const { window } = loadClassic('js/networkClient.js', {
        WebSocket: FakeSocket,
        setTimeout: callback => { timers.set(++timerId, callback); return timerId; },
        clearTimeout: id => timers.delete(id)
    });
    const client = new window.NetworkClient({ serverUrl: 'ws://localhost:8787' });
    const errors = [];
    client.onError = error => errors.push(error.message);
    client.connect();
    sockets.at(-1).close();
    assert.equal(client.status, 'error');
    assert.equal(timers.size, 0);
    assert.match(errors[0], /Start the relay/);
    client.connect();
    sockets.at(-1).welcome();
    sockets.at(-1).close();
    assert.equal(client.status, 'connecting');
    for (let attempt = 0; attempt < 3; attempt++) {
        assert.equal(timers.size, 1);
        const callback = timers.values().next().value;
        timers.clear();
        callback();
        sockets.at(-1).close();
    }
    assert.equal(client.status, 'error');
    assert.equal(timers.size, 0);
    client.connect();
    const oldSocket = sockets.at(-1);
    client.disconnect();
    client.connect();
    oldSocket.welcome();
    oldSocket.close();
    assert.equal(client.status, 'connecting');
    assert.equal(client.ws, sockets.at(-1));
    sockets.at(-1).welcome();
    sockets.at(-1).close();
    client.disconnect();
    assert.equal(timers.size, 0);
    assert.equal(client.status, 'disconnected');
});

// Two NetworkClients joined through an in-memory relay, with a fake
// RTCPeerConnection that models offer/answer signalling states and fires
// `negotiationneeded` when tracks change (as browsers do).
function createMultiplayerHarness() {
    class FakeSocket {
        static OPEN = 1;
        constructor() { this.listeners = {}; this.readyState = 1; this.sent = []; }
        addEventListener(event, handler) { this.listeners[event] = handler; }
        send(data) { this.sent.push(JSON.parse(data)); relayFrom(this, JSON.parse(data)); }
        close() { this.readyState = 3; this.listeners.close?.({ code: 1000 }); }
        deliver(msg) { this.listeners.message({ data: JSON.stringify(msg) }); }
    }
    class FakePC {
        constructor() { this.listeners = {}; this.senders = []; this.signalingState = 'stable'; this.localDescription = null; this.remoteDescription = null; }
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
        fire(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); }
        getSenders() { return this.senders; }
        addTrack(track) {
            const sender = { track, replaceTrack: async next => { sender.track = next; } };
            this.senders.push(sender);
            queueMicrotask(() => this.fire('negotiationneeded'));
            return sender;
        }
        removeTrack(sender) { sender.track = null; queueMicrotask(() => this.fire('negotiationneeded')); }
        async setLocalDescription() {
            const type = this.signalingState === 'have-remote-offer' ? 'answer' : 'offer';
            this.localDescription = { type, sdp: `${type}:${this.senders.filter(s => s.track).length}` };
            this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
        }
        async setRemoteDescription(description) {
            this.remoteDescription = description;
            this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
        }
        async addIceCandidate() {}
        close() { this.closed = true; }
    }
    const sockets = new Map();
    function relayFrom(socket, msg) {
        if (msg.type !== 'rtc-signal') return;
        const from = [...sockets].find(([, s]) => s === socket)[0];
        sockets.get(msg.target)?.deliver({ type: 'rtc-signal', from, signal: msg.signal });
    }
    const navigatorStub = { mediaDevices: { getUserMedia: async () => {
        const track = { stop() { this.stopped = true; } };
        return { getTracks: () => [track], getAudioTracks: () => [track] };
    } } };
    const { window } = loadClassic('js/networkClient.js', {
        WebSocket: FakeSocket,
        RTCPeerConnection: FakePC,
        queueMicrotask,
        setTimeout, clearTimeout,
        navigator: navigatorStub
    });
    const join = (id, peers) => {
        const client = new window.NetworkClient({ serverUrl: 'wss://relay.example' });
        client.connect();
        sockets.set(id, client.ws);
        client.ws.deliver({ type: 'welcome', id, hostId: 'a', peers: peers.map(p => ({ id: p, name: p, state: null })) });
        for (const [otherId, socket] of sockets) {
            if (otherId !== id) socket.deliver({ type: 'join', id, name: id });
        }
        return client;
    };
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
    return { window, join, settle, navigatorStub };
}

test('voice negotiates whichever guest enables the mic first, and renegotiates a later mic', async () => {
    const { join, settle } = createMultiplayerHarness();
    const a = join('a', []);
    const b = join('b', ['a']);

    // The HIGHER id enables the mic first. Previously only the lower id ever offered,
    // so this guest was never heard.
    await b.enableVoice();
    await settle();
    const aPc = a.peers.get('b').pc;
    const bPc = b.peers.get('a').pc;
    assert.ok(aPc, 'the listener must receive an offer and create a connection');
    assert.equal(aPc.remoteDescription.type, 'offer');
    assert.equal(bPc.remoteDescription.type, 'answer');
    assert.equal(bPc.signalingState, 'stable');

    // The listener enables the mic afterwards: its existing receive-only connection
    // must be renegotiated with the new track.
    await a.enableVoice();
    await settle();
    assert.equal(bPc.remoteDescription.type, 'offer');
    assert.equal(bPc.remoteDescription.sdp, 'offer:1');
    assert.equal(aPc.signalingState, 'stable');

    // Muting stops sending but keeps the connection so the guest still hears others.
    b.disableVoice();
    await settle();
    assert.equal(b.peers.get('a').pc, bPc);
    assert.equal(bPc.closed, undefined);
    assert.equal(bPc.getSenders()[0].track, null);
    await b.enableVoice();
    await settle();
    assert.equal(bPc.getSenders().length, 1, 'unmuting reuses the same sender');
    assert.equal(bPc.getSenders()[0].track.stopped, undefined, 'the fresh capture is attached');
});

test('a dropped relay socket reports every peer as gone and shared music never carries local URLs', () => {
    const { join } = createMultiplayerHarness();
    const a = join('a', []);
    join('b', ['a']);
    const left = [];
    a.onPeerLeave = id => left.push(id);
    a.onError = () => {};
    assert.equal(a.peerCount, 1);
    a.ws.close();
    assert.deepEqual(left, ['b']);
    assert.equal(a.peerCount, 0);

    const host = join('a2', []);
    host.hostId = host.selfId;
    const sent = () => host.ws.sent.filter(msg => msg.type === 'music');
    assert.equal(host.sendMusic({ url: 'blob:https://club.example/1', playing: true, position: 0 }), false);
    assert.equal(host.sendMusic({ url: 'data:audio/wav;base64,AA', playing: true, position: 0 }), false);
    assert.equal(sent().length, 0);
    assert.equal(host.sendMusic({ url: 'https://radio.example/live', playing: true, position: 0 }), true);
    assert.equal(sent().length, 1);
    host.hostId = 'someone-else';
    assert.equal(host.sendMusic({ url: 'https://radio.example/live', playing: true, position: 0 }), false);
});

test('the relay close codes stop reconnecting and explain why', () => {
    const { window } = createMultiplayerHarness();
    const client = new window.NetworkClient({ serverUrl: 'wss://relay.example' });
    const errors = [];
    client.onError = error => errors.push(error.message);
    client.connect();
    client.ws.listeners.message({ data: JSON.stringify({ type: 'welcome', id: 'x', peers: [] }) });
    client.ws.listeners.close({ code: window.NetworkClient.CLOSE_ROOM_FULL });
    assert.equal(client.status, 'error');
    assert.match(errors[0], /room is full/);
    assert.equal(client._reconnectTimer, null);
});

test('a terminal relay close releases the mic and a double click never leaks a capture', async () => {
    const stops = [];
    let resolveMic;
    const { window, navigatorStub } = createMultiplayerHarness();
    const client = new window.NetworkClient({ serverUrl: 'wss://relay.example' });
    client.onError = () => {};
    client.connect();
    client.ws.deliver({ type: 'welcome', id: 'x', hostId: 'x', peers: [] });

    const track = () => { const t = { stop() { stops.push(t); } }; return t; };
    const gum = [];
    navigatorStub.mediaDevices.getUserMedia = () => new Promise(resolve => { gum.push(1); resolveMic = resolve; });

    // Two clicks while the permission prompt is open: one request, one stream.
    const first = client.enableVoice();
    const second = client.enableVoice();
    assert.equal(gum.length, 1, 'a second click opened a second capture');
    const t1 = track();
    resolveMic({ getTracks: () => [t1], getAudioTracks: () => [t1] });
    await Promise.all([first, second]);
    assert.equal(client.micEnabled, true);

    client.ws.listeners.close({ code: window.NetworkClient.CLOSE_FLOODING });
    assert.equal(client.status, 'error');
    assert.equal(client.micEnabled, false, 'the mic stayed enabled after a terminal close');
    assert.deepEqual(stops, [t1], 'the capture track was not stopped');

    // Muted while the prompt was still open: the late stream is stopped at once.
    const late = client.enableVoice();
    client.disableVoice();
    const t2 = track();
    resolveMic({ getTracks: () => [t2], getAudioTracks: () => [t2] });
    await late;
    assert.equal(client.micEnabled, false);
    assert.ok(stops.includes(t2), 'a stream granted after mute kept capturing');
});

test('state for an id never announced by welcome or join creates no avatar', () => {
    const { join } = createMultiplayerHarness();
    const a = join('a', []);
    const seen = [];
    a.onPeerState = id => seen.push(id);
    a.ws.deliver({ type: 'state', id: 'ghost', state: { x: 0, y: 1.6, z: 0, rotY: 0 } });
    assert.deepEqual(seen, []);
    join('b', ['a']);
    a.ws.deliver({ type: 'state', id: 'b', state: { x: 0, y: 1.6, z: 0, rotY: 0 } });
    assert.deepEqual(seen, ['b']);
});

function loadAvatarManager() {
    class Node3 { constructor() { this.position = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }; this.rotation = { y: 0 }; this.enabled = true; } setEnabled(v) { this.enabled = v; } isEnabled() { return this.enabled; } dispose() { this.disposed = true; } }
    const created = [];
    const realBabylon = require('../js/vendor/babylon.js');
    const BABYLON = {
        Vector3: realBabylon.Vector3, Quaternion: realBabylon.Quaternion, Matrix: realBabylon.Matrix,
        TransformNode: Node3,
        MeshBuilder: {
            CreateCapsule: () => new Node3(),
            CreateSphere: () => new Node3(),
            CreatePlane: (name, options) => { const m = new Node3(); m.name = name; m.options = options; created.push(m); return m; }
        },
        Mesh: { BILLBOARDMODE_ALL: 7 },
        DynamicTexture: class {
            constructor(name, size, scene, mipmaps) { this.mipmaps = mipmaps; }
            getContext() {
                const noop = () => {};
                return { clearRect: noop, fillRect: noop, fillText: noop, beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop, fill: noop, stroke: noop,
                    measureText: text => ({ width: String(text).length * 30 }) };
            }
            getSize() { return { width: 512, height: 128 }; } update() {} dispose() {}
        },
        StandardMaterial: class { dispose() {} },
        Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } }
    };
    let now = 0;
    const { window } = loadClassic('js/avatarManager.js', {
        BABYLON, performance: { now: () => now },
        AudioUtils: loadClassic('js/audioUtils.js').window.AudioUtils
    });
    const observers = new Set();
    const scene = { onAfterAnimationsObservable: {
        add: fn => { observers.add(fn); return fn; }, remove: fn => observers.delete(fn)
    } };
    const manager = new window.AvatarManager({ scene, materialFactory: null });
    return { manager, AvatarManager: window.AvatarManager, created, observers, advance: ms => { now += ms; } };
}

test('a remote guest\'s own eye height sizes their person, and the root stays on their floor', () => {
    const { manager, AvatarManager } = loadAvatarManager();
    manager.updatePeerState('p', 'Pat', { x: 0, y: 1.92, z: 0, rotY: 0, eh: 1.92 });
    const peer = manager.remotes.get('p');
    assert.equal(peer.eyeHeight, 1.92);
    assert.ok(Math.abs(peer.root.position.y) < 1e-9, 'a tall guest stands on the floor, not below it');

    // A short guest: the root follows the eye minus THEIR eye height (the person's own scale eases toward it).
    manager.updatePeerState('p', null, { x: 0, y: 2.65 - 0.3, z: -18, rotY: 0, eh: 1.4 });
    assert.ok(Math.abs(peer.target.y - 0.95) < 1e-9);
    manager.update(10);
    assert.equal(peer.eyeHeight, 1.4);

    // Older clients and relays send no eh; anything out of range is ignored. Both mean the standard 1.7 m.
    for (const eh of [undefined, 0.5, 9, NaN, '1.8']) {
        manager.updatePeerState('p', null, { x: 0, y: 1.7, z: 0, rotY: 0, eh });
        manager.update(10);
        assert.equal(peer.eyeHeight, AvatarManager.EYE_HEIGHT, `eh ${eh} must fall back to the standard height`);
    }

    // The person is rescaled in place, with the feet kept on the floor and tiny changes ignored.
    let scale = 1, invalidated = 0, feet = 0.5;
    peer.person = {
        node: { scaling: { scaleInPlace(k) { scale *= k; } }, position: { get y() { return feet; }, set y(v) { feet = v; } } },
        groups: {}, current: null,
        arms: { invalidateLimbs() { invalidated++; } }
    };
    manager.updatePeerState('p', null, { x: 0, y: 1.71, z: 0, rotY: 0, eh: 1.71 });
    manager.update(1);
    assert.equal(invalidated, 0, 'a 1 cm change must not refit a skeleton');
    assert.equal(scale, 1);
    manager.updatePeerState('p', null, { x: 0, y: 1.87, z: 0, rotY: 0, eh: 1.87 });
    manager.update(0.1);
    assert.ok(peer.eyeHeight > 1.7 && peer.eyeHeight < 1.87, 'a taller guest grows over time, not in one frame');
    assert.ok(Math.abs(peer.eyeHeight - (1.7 + AvatarManager.EYE_EASE_SPEED * 0.1)) < 1e-9, 'at the easing speed');
    for (let i = 0; i < 40; i++) manager.update(0.05);
    assert.equal(peer.eyeHeight, 1.87);
    assert.ok(Math.abs(scale - 1.87 / 1.7) < 1e-9, 'the scale arrives exactly');
    assert.ok(Math.abs(feet - 0.5 * 1.87 / 1.7) < 1e-9, 'the feet stay proportional to the scale');
    const arrived = invalidated;
    manager.update(1);
    assert.equal(invalidated, arrived, 'nothing is refitted once it has arrived');
});

test('a remote guest who crouches or sits in a headset stays upright on their floor instead of sinking', () => {
    const { manager, AvatarManager } = loadAvatarManager();
    const stand = { x: 0, z: 0, rotY: 0, eh: 1.7, floorY: 0 };
    manager.updatePeerState('p', 'Pat', { ...stand, y: 1.7 });
    const peer = manager.remotes.get('p');
    assert.ok(Math.abs(peer.target.y) < 1e-9);
    manager.updatePeerState('p', null, { ...stand, y: 1.1 });
    assert.equal(peer.target.y, 0, 'a crouch (eye 60 cm low) keeps the feet on the floor');
    manager.updatePeerState('p', null, { ...stand, y: 0.3 });
    assert.ok(Math.abs(peer.target.y + 1.4) < 1e-9, 'a floor more than 0.9 m above the estimate is ignored');
    // On the balcony the floor is 3 m up; a crouch there stays on it.
    manager.updatePeerState('p', null, { ...stand, y: 3.0 + 1.2, floorY: 3.0 });
    assert.equal(peer.target.y, 3.0);
    manager.updatePeerState('p', null, { ...stand, y: 4.7, floorY: 3.0 });
    assert.ok(Math.abs(peer.target.y - 3.0) < 1e-9, 'standing is unchanged');
    // A stale floor from the balcony must not float a guest who is on the ground.
    manager.updatePeerState('p', null, { ...stand, y: 1.7, floorY: 3.0 });
    assert.ok(Math.abs(peer.target.y) < 1e-9, 'a stale floor 3 m up is ignored');
    // An older client sends no floor: the old estimate applies.
    manager.updatePeerState('p', null, { x: 0, y: 1.1, z: 0, rotY: 0, eh: 1.7 });
    assert.ok(Math.abs(peer.target.y + 0.6) < 1e-9);
    assert.equal(AvatarManager.FLOOR_CLAMP, 0.9);
});


test('player height: the estimator finds the standing eye height and ignores crouching, sitting and a jump', () => {
    const { window } = loadClassic('js/playerHeight.js');
    const H = window.PlayerHeight;
    const est = new H.HeightEstimator();
    assert.equal(est.estimate(), null, 'nothing is claimed without samples');
    let t = 0;
    const feed = (height, seconds) => { for (const end = t + seconds; t < end; t += 0.05) est.add(height, t); };
    feed(1.78, 4);
    assert.ok(Math.abs(est.estimate() - 1.78) < 1e-9);
    // 30% of the time crouched or sitting, a short jump: the standing height still wins.
    feed(1.2, 10); feed(1.78, 20); feed(1.0 + 0.0, 0); feed(1.95, 0.4); feed(1.78, 15); feed(0.9, 8);
    assert.ok(Math.abs(est.estimate() - 1.78) < 0.03, `estimate ${est.estimate()}`);
    // Garbage is dropped, and the result is always in range.
    est.reset();
    for (const bad of [NaN, Infinity, -1, 0.2, 5, '1.7']) est.add(bad, t += 1);
    assert.equal(est.samples.length, 0);
    assert.equal(H.clampEye(3), H.MAX_EYE);
    assert.equal(H.clampEye(0.2), H.MIN_EYE);
    // The window forgets: after the player is replaced by a shorter one the estimate follows within the window.
    est.reset(); t = 1000;
    feed(1.9, 30); feed(1.55, 100);
    assert.ok(Math.abs(est.estimate() - 1.55) < 0.03);
    assert.equal(H.median([1.5, NaN, 1.7, 1.6]), 1.6);
    assert.equal(H.median([]), null);
});

test('player height: the seated lift raises a sitter to standing height, eases, and falls away when they stand', () => {
    const { window } = loadClassic('js/playerHeight.js');
    const H = window.PlayerHeight;
    assert.ok(Math.abs(H.seatedLift(1.15, 1.7) - 0.55) < 1e-9);
    assert.equal(H.seatedLift(1.9, 1.7), 0, 'somebody already tall enough is left alone');
    assert.equal(H.seatedLift(0.1, 1.7), 1, 'never more than a metre');
    assert.equal(H.seatedLift(NaN, 1.7), 0);

    const lift = new H.SeatedLift();
    const dt = 1 / 72;
    let maxStep = 0, last = 0;
    for (let i = 0; i < 72 * 6; i++) {
        const value = lift.update(1.15, dt, true, 1.7);
        maxStep = Math.max(maxStep, Math.abs(value - last)); last = value;
    }
    assert.ok(Math.abs(last - 0.55) < 1e-6, `settled at ${last}`);
    assert.ok(maxStep <= 0.5 * dt + 1e-9, 'the view never lurches faster than 0.5 m/s');

    // Sitting still with a little head movement keeps the view steady.
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < 72 * 10; i++) {
        const value = lift.update(1.15 + 0.02 * Math.sin(i / 9), dt, true, 1.7);
        min = Math.min(min, value); max = Math.max(max, value);
    }
    assert.ok(max - min < 0.03, `lift wandered ${max - min} m`);

    // Standing up: the lift falls to zero by itself; switching the mode off does the same; furniture snaps it to zero.
    for (let i = 0; i < 72 * 8; i++) lift.update(1.7, dt, true, 1.7);
    assert.equal(lift.lift, 0);
    for (let i = 0; i < 72 * 4; i++) lift.update(1.15, dt, true, 1.7);
    assert.ok(lift.lift > 0.4);
    for (let i = 0; i < 72 * 4; i++) lift.update(1.15, dt, false, 1.7);
    assert.equal(lift.lift, 0);
    for (let i = 0; i < 72 * 4; i++) lift.update(1.15, dt, true, 1.7);
    assert.equal(lift.update(1.15, dt, true, 1.7, true), 0, 'a seat in the room has its own pose');
});

test('player height: Seated mode lifts the tracked head height every consumer reads, and only then', () => {
    const PlayerHeight = loadClassic('js/playerHeight.js').window.PlayerHeight;
    let now = 0;
    const { window } = loadClassic('js/mezzanine.js', { log: { warn() {} }, performance: { now: () => now * 1000 } });
    window.PlayerHeight = PlayerHeight;
    const club = Object.assign(Object.create(window.Mezzanine), {
        vrSeatedMode: false, playerEyeHeight: null, _activeSeat: null,
        _bodyEyeHeight() { return this.playerEyeHeight || 1.7; },
        _refreshVRQuickMenu() {}, showErrorMessage() {}
    });
    const frame = height => { now += 1 / 72; club._xrEyeHeight = height; club._trackPlayerHeight(height); };

    for (let i = 0; i < 72 * 5; i++) frame(1.15);
    assert.ok(Math.abs(club._xrHeadHeight() - 1.15) < 1e-9, 'standing mode never lifts');

    club.vrSeatedMode = true;
    for (let i = 0; i < 72 * 5; i++) frame(1.15);
    assert.ok(Math.abs(club._xrHeadHeight() - 1.7) < 1e-6, 'a seated player\'s view is at the standing eye height');
    club.playerEyeHeight = 1.84;
    for (let i = 0; i < 72 * 5; i++) frame(1.15);
    assert.ok(Math.abs(club._xrHeadHeight() - 1.84) < 1e-6, 'the target is the player\'s own height when it is known');

    // Sitting on the club's furniture snaps it off (the seat has its own pose).
    club._activeSeat = { id: 'bar-0' };
    frame(1.15);
    assert.equal(club._xrHeadHeight(), 1.15);

    // The estimator is fed only in standing mode and without a seat; a sitter's low height is never adopted.
    club._activeSeat = null; club.vrSeatedMode = false; club.playerEyeHeight = null;
    club._seatLift.reset();
    for (let i = 0; i < 72 * 30; i++) frame(1.15);
    assert.equal(club.playerEyeHeight, null, 'under 1.35 m is taken for sitting');
    for (let i = 0; i < 72 * 30; i++) frame(1.74);
    assert.ok(Math.abs(club.playerEyeHeight - 1.74) < 0.03, `adopted ${club.playerEyeHeight}`);
    club.vrSeatedMode = true;
    club.playerEyeHeight = 1.74;
    for (let i = 0; i < 72 * 120; i++) frame(1.1);
    assert.equal(club.playerEyeHeight, 1.74, 'Seated mode never re-learns the height from a sitter');
});

test('player height: MEASURE HEIGHT keeps the median of the last second and rejects nonsense', () => {
    const { window } = loadClassic('js/playerHeight.js');
    let now = 0;
    const { window: w2 } = loadClassic('js/mezzanine.js', { log: { warn() {} }, performance: { now: () => now * 1000 } });
    w2.PlayerHeight = window.PlayerHeight;
    const messages = [];
    const club = Object.assign(Object.create(w2.Mezzanine), {
        isInVRMode: true, vrSeatedMode: true, playerEyeHeight: null, _activeSeat: null, _xrEyeHeight: 1.5,
        _bodyEyeHeight() { return this.playerEyeHeight || 1.7; },
        _refreshVRQuickMenu() {}, showErrorMessage: text => messages.push(text)
    });
    assert.equal(club.startHeightMeasure(), true);
    // Stooping at the start, standing tall for the final second: only the last second counts.
    for (let i = 0; i < 72 * 3 + 2; i++) {
        now += 1 / 72;
        const height = now < 2 ? 1.3 : 1.81;
        club._xrEyeHeight = height;
        club._trackPlayerHeight(height);
    }
    assert.equal(club.playerEyeHeight, 1.81);
    assert.match(messages.at(-1), /1\.81 m/);
    assert.match(messages.at(-1), /not body height/);
    assert.match(messages.at(-1), /headset floor level/);
    // A headset only reports its height above the runtime's floor. Even if the wearer is 1.65 m tall,
    // neither a crown-to-eye allowance nor an incorrectly configured floor can be recovered from 1.40 alone.
    club._finishHeightMeasure({ samples: [1.4, now - 0.5, 1.4, now] }, now);
    assert.equal(club.playerEyeHeight, 1.4, 'never invent a stature or a floor correction');
    club._finishHeightMeasure({ samples: [0.5, now] }, now);
    assert.equal(club.playerEyeHeight, 1.4, 'an invalid measurement cannot replace the previous eye height');
    assert.match(messages.at(-1), /Could not measure/);
    club.isInVRMode = false;
    assert.equal(club.startHeightMeasure(), false, 'height is measured in the headset');
});

test('frame statistics: percentiles, budget shares, stalls and a bounded window', () => {
    const { window } = loadClassic('js/frameStats.js');
    const { Recorder } = window.FrameStats;
    const recorder = new Recorder(100);
    const empty = recorder.summary(13.89);
    assert.equal(empty.frames, 0);
    assert.equal(empty.budgetMs, 13.89);
    let now = 1000;
    recorder.add(now, 1, 1);   // the first call only sets the origin
    for (let i = 0; i < 90; i++) { now += 13.89; recorder.add(now, 2, 3); }
    for (let i = 0; i < 9; i++) { now += 20; recorder.add(now, 2, 3); }     // judder: over 1.25x the budget
    now += 40; recorder.add(now, 4, 6);                                        // a missed frame: over 2.2x
    const summary = recorder.summary(13.89);
    assert.equal(summary.frames, 100);
    assert.equal(summary.p50, 13.89);
    assert.equal(summary.p95, 20);
    assert.equal(summary.p99, 20);
    assert.equal(summary.maxFrameMs, 40);
    assert.equal(summary.overBudgetShare, 0.1);
    assert.equal(summary.missedShare, 0.01);
    assert.ok(Math.abs(summary.updateMeanMs - 2.02) < 1e-6 && Math.abs(summary.submitMeanMs - 3.03) < 1e-6);

    // A hidden tab or an XR transition is a stall, not a 5 s frame that wrecks the mean.
    now += 5000; recorder.add(now, 1, 1);
    assert.equal(recorder.summary(13.89).stalls, 1);
    assert.equal(recorder.summary(13.89).maxFrameMs, 40);

    // The window is bounded and keeps the newest frames; garbage input is ignored.
    for (let i = 0; i < 500; i++) { now += 10; recorder.add(now, 0, 0); }
    recorder.add(NaN, 1, 1); recorder.add(now, 1, 1);
    const later = recorder.summary(13.89);
    assert.equal(later.frames, 100);
    assert.equal(later.maxFrameMs, 10);
    recorder.reset();
    assert.equal(recorder.summary(13.89).frames, 0);
    recorder.add(now + 10000, 1, 1);
    recorder.add(now + 10010, 1, 1);
    assert.equal(recorder.summary(13.89).stalls, 0, 'reset starts a new measurement, including stalls and time origin');
    recorder.add(now + 15010, 1, 1);
    assert.equal(recorder.summary(13.89).stalls, 1, 'new stalls are still recorded after reset');
});

test('automatic quality steps down only after sustained misses, holds, never climbs, and ignores thin windows', () => {
    const { window } = loadClassic('js/frameStats.js');
    const { AdaptiveQuality } = window.FrameStats;
    const bad = { frames: 300, budgetMs: 13.89, overBudgetShare: 0.4, p95: 30 };
    const good = { frames: 300, budgetMs: 13.89, overBudgetShare: 0.01, p95: 14 };
    const aq = new AdaptiveQuality();
    aq.reset(0);
    // 5 s windows: two bad ones are not enough, a good one resets the streak, three in a row act.
    assert.equal(aq.evaluate(bad, 5, 'ultra'), null);
    assert.equal(aq.evaluate(bad, 10, 'ultra'), null);
    assert.equal(aq.evaluate(good, 15, 'ultra'), null);
    assert.equal(aq.evaluate(bad, 20, 'ultra'), null);
    assert.equal(aq.evaluate(bad, 25, 'ultra'), null);
    const down = aq.evaluate(bad, 30, 'ultra');
    assert.equal(down.tier, 'high');
    assert.match(down.reason, /40% of frames over the 13\.89 ms budget/);
    // Held for 45 s after a change, whatever the frames say, and it can reach balanced but never go below it.
    for (let t = 35; t < 75; t += 5) assert.equal(aq.evaluate(bad, t, 'high'), null, `held at ${t}`);
    let step = null;
    for (let t = 75; t <= 100 && !step; t += 5) step = aq.evaluate(bad, t, 'high');
    assert.equal(step && step.tier, 'balanced');
    for (let t = 105; t < 400; t += 5) assert.equal(aq.evaluate(bad, t, 'balanced'), null, 'balanced is the floor');
    // Never climbs, however healthy the frames are.
    for (let t = 405; t < 2000; t += 5) assert.equal(aq.evaluate(good, t, 'balanced'), null);
    // A window with too few frames (a hidden tab, a stall) is not evidence; pause() makes a mode change quiet for 20 s.
    const thin = new AdaptiveQuality();
    thin.reset(0);
    for (let t = 5; t <= 60; t += 5) assert.equal(thin.evaluate({ ...bad, frames: 10 }, t, 'ultra'), null);
    const entering = new AdaptiveQuality();
    entering.reset(0);
    entering.pause(100, 20);
    for (let t = 105; t < 120; t += 5) assert.equal(entering.evaluate(bad, t, 'ultra'), null);
    // A p95 more than 1.5x the budget counts even when few frames individually crossed 1.25x.
    const slowTail = new AdaptiveQuality({ streak: 1 });
    slowTail.reset(0);
    assert.equal(slowTail.evaluate({ frames: 300, budgetMs: 13.89, overBudgetShare: 0.1, p95: 25 }, 5, 'high').tier, 'balanced');
});

test('Quest 1, Quest 2 and Quest Pro start on Balanced; Quest 3, Quest 3S and saved choices are preserved', () => {
    const store = new Map();
    const run = userAgent => {
        const { window } = loadClassic('js/club/01-core.js', {
            BABYLON: {}, log: { info() {}, warn() {}, error() {} },
            navigator: { userAgent },
            localStorage: { getItem: key => (store.has(key) ? store.get(key) : null) }
        });
        return window.VRClubCore.prototype.detectGraphicsTier.call({ engine: {} });
    };
    const ua = model => `Mozilla/5.0 (X11; Linux x86_64${model}) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/33.0.0.1.1 SamsungBrowser/4.0 Chrome/126.0.0.0 VR Safari/537.36`;
    assert.equal(run(ua('; Quest 2')), 'balanced');
    assert.equal(run(ua('; Quest Pro')), 'balanced');
    assert.equal(run(ua('; Quest')), 'balanced', 'a Quest 1 says only "Quest"');
    assert.equal(run(ua('; Quest 3')), 'ultra');
    assert.equal(run(ua('; Quest 3S')), 'ultra', 'Quest 3S keeps the Ultra default that its owner reports works well');
    assert.equal(run(ua('')), 'ultra', 'a headset that names no model keeps the old default');
    assert.equal(run('Mozilla/5.0 (Linux; Android 12; Quest 2) AppleWebKit/537.36 Chrome/126 Mobile VR Safari/537.36'), 'balanced');
    store.set('vrclub.graphicsTier', 'ultra');
    assert.equal(run(ua('; Quest 2')), 'ultra', 'a saved choice always wins');
    assert.equal(run(ua('; Quest 3S')), 'ultra', 'a saved choice also wins on Quest 3S');
    store.clear();
    const core = loadClassic('js/club/01-core.js', { BABYLON: {}, log: { info() {}, warn() {}, error() {} } }).window.VRClubCore;
    const legacy = core.isLegacyQuest;
    assert.equal(legacy('Mozilla/5.0 (Windows NT 10.0) Chrome/126 Safari/537.36'), false);
    assert.equal(legacy(undefined), false);
    assert.equal(legacy('...; Quest 3) ...'), false);
    assert.equal(core.isQuestBrowser('OculusBrowser/33'), true);

    const getScale = core.prototype.getDesktopRenderScale;
    assert.equal(getScale.call({ isQuestBrowser: true, tierSettings: { renderScale: 0.8 } }), 1.0);
    assert.equal(getScale.call({ isQuestBrowser: false, tierSettings: { renderScale: 0.8 } }), 0.8);
});

test('Quest browsers skip desktop-only SSAO, SSR, and motion blur construction', () => {
    let constructors = 0;
    const { window } = loadClassic('js/club/03-rendering.js', {
        BABYLON: {
            SSAO2RenderingPipeline: class { constructor() { constructors++; } },
            SSRRenderingPipeline: class { constructor() { constructors++; } },
            MotionBlurPostProcess: class { constructor() { constructors++; } }
        },
        VRClubLifecycle: class {},
        log: { info() {}, warn() {}, error() {} }
    });
    const club = Object.assign(Object.create(window.VRClubRendering.prototype), {
        isQuestBrowser: true,
        vrSettings: { desktop: {} },
        renderPipeline: {},
        ssaoPipeline: null,
        ssrPipeline: null,
        motionBlur: null,
        tierSettings: { ssr: true, motionBlur: true },
        scene: {},
        camera: {}
    });
    club.addPostProcessing();
    assert.equal(constructors, 0);
    assert.equal(club.ssaoPipeline, null);
    assert.equal(club.ssrPipeline, null);
    assert.equal(club.motionBlur, null);
});

test('automatic quality is opt-in, session-only and wired into the render loop and both menus', () => {
    const { window } = loadClassic('js/club/01-core.js', { BABYLON: {}, log: { info() {}, warn() {}, error() {} } });
    const store = new Map();
    const storage = { getItem: key => (store.has(key) ? store.get(key) : null) };
    assert.equal(window.VRClubCore.resolveAutoQuality(storage), false, 'off for new visitors');
    store.set('vrclub.autoQuality', '1');
    assert.equal(window.VRClubCore.resolveAutoQuality(storage), true);
    store.set('vrclub.autoQuality', 'true');
    assert.equal(window.VRClubCore.resolveAutoQuality(storage), false, 'only a stored 1 enables it');

    // An automatic drop must not overwrite the player's own saved tier.
    const saved = [];
    const club = Object.create(window.VRClubCore.prototype);
    Object.assign(club, {
        qualityTiers: { ultra: {}, high: {}, balanced: {} }, graphicsTier: 'ultra',
        ssrPipeline: null, motionBlur: null, isInVRMode: false, scene: { materials: [] },
        _applyTierToPipeline() {}, _createScreenSpaceReflections() {}, _createMotionBlur() {}, _suppressUnlitSpecular() {},
        _applyAnisotropicFiltering() {}, _applyShadowQuality() {}, _rebuildFloorReflectionProbe() {}, _applyCrowdSize() {},
        applyDesktopSettings() {}, showErrorMessage() {}
    });
    const realSet = globalThis.localStorage;
    globalThis.localStorage = { setItem: (k, v) => saved.push([k, v]) };
    try {
        window.VRClubCore.prototype.setGraphicsTier.call(club, 'high', { persist: false });
        assert.equal(club.graphicsTier, 'high');
        assert.deepEqual(saved, [], 'session-only');
    } finally { globalThis.localStorage = realSet; }

    const read = file => readClubSource(join(ROOT, file));
    assert.match(read('js/club/02-lifecycle.js'), /if \(this\.autoQuality\) this\._updateAutoQuality\(t0 \/ 1000\)/);
    assert.match(read('js/club/10-ui.js'), /label: 'AUTO QUALITY', control: 'autoQuality'/);
    assert.match(read('js/club/10-ui.js'), /'vrSeatedMode', 'autoQuality'/, 'personal: never host-gated');
    assert.match(read('index.html'), /id="vjAutoQualityBtn"/);
});

test('the render loop times updates and submission, and the report exposes them without inventing GPU time', () => {
    const source = readFileSync(join(ROOT, 'js/club/02-lifecycle.js'), 'utf8');
    assert.match(source, /this\._frameStats\.add\(t0, t1 - t0, t2 - t1\)/);
    const { window } = loadClassic('js/club/01-core.js', { BABYLON: {}, log: { info() {}, warn() {}, error() {} } });
    const proto = window.VRClubCore.prototype;
    const club = Object.create(proto);
    const FrameStats = loadClassic('js/frameStats.js').window.FrameStats;
    club._frameStats = new FrameStats.Recorder();
    club.isInVRMode = true;
    club.vrHelper = { baseExperience: { sessionManager: { session: { frameRate: 90 } } } };
    assert.ok(Math.abs(club.frameBudgetMs() - 11.11) < 0.01, 'the budget follows the headset refresh rate');
    club.vrHelper = null;
    assert.ok(Math.abs(club.frameBudgetMs() - 13.89) < 0.01, 'a headset that does not say gets 72 Hz');
    club.isInVRMode = false;
    assert.ok(Math.abs(club.frameBudgetMs() - 16.67) < 0.01);
    club.scene = {
        lights: [{ isEnabled: () => true }, { isEnabled: () => false }], getActiveMeshes: () => ({ length: 5 }),
        getActiveIndices: () => 3000, getActiveBones: () => 62, customRenderTargets: [1, 2], particleSystems: [1]
    };
    club.engine = { getFps: () => 71.6 };
    club.graphicsTier = 'balanced';
    const report = club.getPerformanceReport();
    assert.equal(report.activeTriangles, 1000);
    assert.equal(report.enabledLights, 1);
    assert.equal(report.renderTargets, 2);
    assert.equal(report.time.frames, 0);
    assert.equal('gpuMs' in report || 'gpu' in report, false, 'GPU time is not measurable from the page and is not reported');
});

test('remote avatars stand on the floor under the sender eye and snap on their first sample', () => {
    const { manager, AvatarManager } = loadAvatarManager();
    manager.updatePeerState('p', 'Pat', { x: 3, y: 1.7, z: -12, rotY: 0.5 });
    const peer = manager.remotes.get('p');
    assert.equal(peer.root.position.y, 0, 'a standing guest (eye 1.7 m) must have feet at y = 0');
    assert.equal(peer.root.position.x, 3);
    assert.equal(peer.root.rotation.y, 0.5);
    assert.equal(peer.root.position.y + AvatarManager.EYE_HEIGHT, 1.7);

    // Booth riser: eye 2.65 m -> feet on the 0.95 m platform.
    manager.updatePeerState('p', null, { x: 0, y: 2.65, z: -18, rotY: 0 });
    for (let i = 0; i < 600; i++) manager.update(1 / 72);
    assert.ok(Math.abs(peer.root.position.y - 0.95) < 1e-6);
    manager.updatePeerState('p', null, { x: NaN, y: Infinity, z: 0, rotY: 0 });
    assert.ok(Number.isFinite(peer.target.x) && Number.isFinite(peer.target.y));

    manager.updatePeerState('p', null, { x: -11.3, y: 4.1, z: -17.55, rotY: 0, seated: true, floorY: 3 });
    for (let i = 0; i < 600; i++) manager.update(1 / 72);
    assert.ok(Math.abs(peer.root.position.y - 3) < 1e-6, 'a seated balcony guest must stay on the deck');
    assert.equal(peer.seated, true);
    assert.equal(peer.body.position.y, 0.62, 'the capsule fallback must visibly sit too');
});

test('remote avatar turns follow the shortest arc', () => {
    const { manager, AvatarManager } = loadAvatarManager();
    assert.ok(Math.abs(AvatarManager.shortestAngle(3, -3) - (2 * Math.PI - 6)) < 1e-9);
    assert.ok(Math.abs(AvatarManager.shortestAngle(0, -3 * Math.PI / 2) - Math.PI / 2) < 1e-9);
    manager.updatePeerState('p', 'Pat', { x: 0, y: 1.7, z: 0, rotY: 3 });
    const peer = manager.remotes.get('p');
    manager.updatePeerState('p', null, { x: 0, y: 1.7, z: 0, rotY: -3 });
    manager.update(1 / 60);
    assert.ok(peer.root.rotation.y > 3, `expected a short turn through PI, got ${peer.root.rotation.y}`);
    const before = peer.root.rotation.y;
    manager.update(0);
    manager.update(undefined);
    assert.equal(peer.root.rotation.y, before, 'no frame step means no motion');
});

test('network presence sends both eye-relative controllers only in VR and retains desktop cadence', () => {
    const B = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {}, BABYLON: B });
    const club = Object.create(window.VRClubAnimationCore.prototype);
    club._bodyEyeHeight = () => 1.7;
    const samples = [];
    club.networkManager = { connected: true, sendState: state => samples.push(JSON.parse(JSON.stringify(state))) };
    club.camera = { position: { x: 1, y: 1.7, z: 2 }, rotation: { y: 0.2 } };
    const camera = { position: { x: 0, y: 0, z: 0 }, globalPosition: { x: 5, y: 4.7, z: -10 },
        rotationQuaternion: B.Quaternion.RotationYawPitchRoll(0.8, 0, 0) };
    club.vrHelper = { baseExperience: { camera } };
    club.isInVRMode = true;
    const left = { x: 4.6, y: 4.9, z: -9.6, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 };
    const right = { ...left, x: 5.4, y: 4.3 };
    club._handPose = side => side === 'left' ? left : right;
    club.updateNetworkPresence({ time: 1, dt: 1 / 60 });
    assert.ok(Math.abs(samples[0].hands.left.x + 0.4) < 1e-8);
    assert.ok(Math.abs(samples[0].hands.right.y + 0.4) < 1e-8);
    assert.equal(samples[0].hands.left.fz, 1);
    assert.equal(samples[0].y, 4.7);
    assert.ok(Math.abs(samples[0].rotY - 0.8) < 1e-8);
    assert.equal(samples[0].seated, false);
    club.updateNetworkPresence({ time: 1.02, dt: 1 / 60 });
    assert.equal(samples.length, 1);
    club._handPose = side => side === 'left' ? left : null;
    camera.rotationQuaternion = B.Quaternion.RotationYawPitchRoll(0.8, Math.PI / 2 - 1e-5, 0);
    club.updateNetworkPresence({ time: 1.06, dt: 1 / 60 });
    assert.ok(Math.abs(samples[1].rotY - 0.8) < 1e-8, 'network yaw remains stable near vertical head pitch');
    assert.equal(samples[1].hands.right, null);
    club.isInVRMode = false;
    club.updateNetworkPresence({ time: 1.12, dt: 1 / 60 });
    assert.equal(samples.length, 2, 'desktop cadence is slower');
    club.updateNetworkPresence({ time: 1.17, dt: 1 / 60 });
    assert.deepEqual(samples[2], { x: 1, y: 1.7, z: 2, rotY: 0.2, hands: null, seated: false, floorY: 0, seatH: 0, eh: 1.7, performing: false });

    club._activeSeat = { x: -11.3, z: -17.55, facing: 0, floorY: 3 };
    club.updateNetworkPresence({ time: 1.28, dt: 1 / 60 });
    assert.deepEqual({ x: samples[3].x, z: samples[3].z, rotY: samples[3].rotY, seated: samples[3].seated, floorY: samples[3].floorY },
        { x: -11.3, z: -17.55, rotY: 0, seated: true, floorY: 3 });
});

test('remote hands interpolate, expire, override gesture clips only while tracked, and unregister on disposal', () => {
    const { manager, observers } = loadAvatarManager();
    const hand = { x: -0.3, y: 0.1, z: 0.4, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 };
    const state = { x: 5, y: 1.7, z: -8, rotY: 0, hands: { left: hand, right: null } };
    manager.updatePeerState('p', 'Pat', state);
    const peer = manager.remotes.get('p');
    manager.update(1 / 60);
    assert.equal(peer.hands.left.x, -0.3);
    const calls = [];
    peer.person = { arms: { updateTrackedArms: (...args) => calls.push(args) }, groups: { Idle: {} }, current: 'Wave' };
    manager._play = (_, clip) => calls.push(clip);
    manager._updateClip(peer);
    assert.equal(calls.at(-1), 'Idle', 'a real hand pose wins over a canned wave');
    for (const observer of observers) observer();
    assert.equal(calls.at(-1)[0], peer.hands, 'IK runs in the after-animation phase');
    manager.updatePeerState('p', null, { ...state, hands: { left: { ...hand, x: 0.3 }, right: null } });
    manager.update(1 / 60);
    assert.ok(peer.hands.left.x > -0.3 && peer.hands.left.x < 0.3, 'a new sample is smoothed');
    manager.updatePeerState('p', null, { ...state, hands: { left: { ...hand, fz: -1 }, right: null } });
    for (let i = 0; i < 10; i++) {
        manager.update(1 / 60);
        const h = peer.hands.left;
        assert.ok(Math.abs(Math.hypot(h.fx, h.fy, h.fz) - 1) < 1e-6);
        assert.ok(Math.abs(h.fx * h.ux + h.fy * h.uy + h.fz * h.uz) < 1e-6, 'opposite orientations must remain orthogonal');
    }
    manager.updatePeerState('p', null, { ...state, hands: null });
    manager.update(1 / 60);
    const fading = peer.hands.left.weight;
    assert.ok(fading > 0 && fading < 1, 'tracking loss blends instead of snapping to the clip');
    manager.updatePeerState('p', null, state);
    manager.update(1 / 60);
    assert.ok(peer.hands.left.weight > fading, 'reacquisition reverses the fade');
    manager.update(0.51);
    assert.equal(peer.hands.left, null, 'a missing tracking feed releases the arm');
    manager.updatePeerState('p', null, { ...state, hands: undefined });
    assert.equal(peer.handTargets.left, null, 'a desktop or old-client packet clears the targets');
    manager.removePeer('p');
    manager.dispose();
    assert.equal(observers.size, 0);
});

test('name tags and emoji never write depth, so desktop SSR cannot turn them black; tags are small and can be switched off', () => {
    const { manager, AvatarManager, created } = loadAvatarManager();
    manager.updatePeerState('p', 'Pat', { x: 0, y: 1.7, z: 0, rotY: 0 });
    manager.showEmoji('p', '🔥');
    const peer = manager.remotes.get('p');
    for (const plane of [peer.nameplate, peer.emojiPlane]) {
        // A StandardMaterial that writes depth is pre-pass capable, and the SSR composition drew it black.
        assert.equal(plane.material.disableDepthWrite, true, `${plane.name} writes depth`);
        assert.equal(plane.material.useAlphaFromDiffuseTexture, true);
        assert.equal(plane.material.fogEnabled, false);
    }
    assert.ok(AvatarManager.TAG_WIDTH <= 0.6 && AvatarManager.TAG_HEIGHT <= 0.15, 'the tag was 1.1 x 0.28 m; keep it small');
    const tag = created.find(m => m.name === 'remoteLabel_p');
    assert.equal(tag.options.width, AvatarManager.TAG_WIDTH);
    assert.equal(peer.nameplate.material.diffuseTexture.mipmaps, true, 'a small tag needs mipmaps to read from a distance');
    assert.equal(peer.nameplate.isEnabled(), true);
    const texture = peer.nameplate.material.diffuseTexture;
    let uploads = 0;
    let paintedText;
    const ctx = texture.getContext();
    ctx.fillText = text => { paintedText = text; };
    texture.getContext = () => ctx;
    texture.update = () => { uploads++; };
    const pose = { x: 1, y: 1.7, z: 0, rotY: 0 };
    manager.updatePeerState('p', 'Pat', pose);
    assert.equal(uploads, 0, 'a pose update with the same name does not upload the canvas');
    manager.updatePeerState('p', 'Patricia', pose);
    assert.equal(paintedText, 'Patricia');
    assert.equal(uploads, 1);

    manager.setNameTags(false);
    assert.equal(peer.nameplate.isEnabled(), false);
    assert.equal(peer.emojiPlane.isEnabled(), true, 'emoji are what the guest chose to say; they stay');
    manager.updatePeerState('p', 'Pat New', pose);
    manager.setHost('p', true);
    assert.equal(uploads, 1, 'hidden tags do not upload when peer metadata changes');
    manager.updatePeerState('q', 'Quinn', pose);
    assert.equal(manager.remotes.get('q').nameplate, null, 'guests who join with tags off do not allocate them');
    manager.updatePeerState('r', 'Riley', pose);
    manager.removePeer('r');
    assert.equal(manager.remotes.has('r'), false, 'a guest can leave without ever allocating a tag');
    manager.setNameTags(true);
    assert.equal(uploads, 2, 'the existing tag is updated once before it is shown');
    assert.equal(paintedText, '\u{1F451} Pat New');
    assert.equal(peer.nameplate.isEnabled(), true);
    assert.equal(manager.remotes.get('q').nameplate.isEnabled(), true);
});

test('remote emoji are allow-listed and rate-limited per guest', () => {
    const { manager, created, advance } = loadAvatarManager();
    manager.updatePeerState('p', 'Pat', { x: 0, y: 1.7, z: 0, rotY: 0 });
    const planesBefore = created.length;
    manager.showEmoji('p', '<script>');
    assert.equal(created.length, planesBefore);
    manager.showEmoji('p', '🎉');
    manager.showEmoji('p', '🔥');
    assert.equal(created.length, planesBefore + 1, 'second reaction inside the interval is dropped');
    advance(600);
    manager.showEmoji('p', '🔥');
    assert.equal(created.length, planesBefore + 2);
});

test('audio URL policy accepts supported sources and rejects unsafe inputs', () => {
    const { AudioUtils } = loadClassic('js/audioUtils.js').window;
    const httpsPage = 'https://vrclub.example/';
    const cases = [
        ['https://radio.example/live.mp3', true],
        ['blob:https://vrclub.example/01234567-89ab-cdef-0123-456789abcdef', true],
        ['http://localhost:8000/live.mp3', true],
        ['http://127.0.0.1:8000/live.mp3', true],
        // Whole 127.0.0.0/8 and the RFC 6761 special-use TLD, not just 127.0.0.1.
        ['http://127.0.0.2:8000/live.mp3', true],
        ['http://api.localhost:8000/live.mp3', true],
        ['http://[::1]:8000/live.mp3', true],
        // localhost.evil.com is NOT loopback.
        ['http://localhost.evil.com/live.mp3', false],
        ['http://radio.example/live.mp3', false],
        ['https://user:pass@radio.example/live.mp3', false],
        ['javascript:alert(1)', false],
        ['data:audio/mp3;base64,AAAA', false],
        ['file:///etc/passwd', false],
        ['', false],
        [null, false],
        // Unbounded input is synchronous O(n) work on the UI thread, straight from a paste.
        [`https://radio.example/${'a'.repeat(4000)}`, false]
    ];

    for (const [url, expected] of cases) {
        assert.equal(AudioUtils.isSafeAudioUrl(url, httpsPage), expected, String(url).slice(0, 60));
    }
    // Mixed content only applies when the PAGE is https.
    assert.equal(AudioUtils.isSafeAudioUrl('http://radio.example/live.mp3', 'http://localhost:8000/'), true);
});

test('podcast feeds resolve the newest https audio episode, even from a truncated head', () => {
    const { AudioUtils } = loadClassic('js/audioUtils.js').window;
    const item = (title, enclosure) => `<item>\n<title>${title}</title>\n` +
        `<description><![CDATA[<p><a href='https://example.com/x.mp3'>x</a></p>]]></description>\n${enclosure}\n</item>`;
    const feed = '<?xml version="1.0"?><rss><channel><title>Resident</title>' +
        item('Video &amp; extras', '<enclosure url="https://cdn.example/v.mp4" type="video/mp4"/>') +
        item('Insecure', '<enclosure url="http://cdn.example/a.mp3" type="audio/mpeg"/>') +
        item('Resident / Episode 803 &#8211; Sept', '<enclosure url="https://mcdn.example/803.mp3?a=1&amp;b=2" length="1" type="audio/mpeg"/>') +
        item('Resident / Episode 802', '<enclosure url="https://mcdn.example/802.mp3" type="audio/mpeg"/>');

    assert.deepEqual({ ...AudioUtils.parseLatestPodcastEpisode(feed) }, {
        title: 'Resident / Episode 803 \u2013 Sept',
        url: 'https://mcdn.example/803.mp3?a=1&b=2'
    });
    // A byte-range head cut mid-way through a later item still resolves the first.
    const head = feed.slice(0, feed.indexOf('Episode 802') + 5);
    assert.equal(AudioUtils.parseLatestPodcastEpisode(head).url, 'https://mcdn.example/803.mp3?a=1&b=2');
    // A head cut before the first item closes yields nothing, so callers fetch the rest.
    assert.equal(AudioUtils.parseLatestPodcastEpisode(feed.slice(0, feed.indexOf('</item>'))), null);
    assert.equal(AudioUtils.parseLatestPodcastEpisode('<rss></rss>'), null);
    assert.equal(AudioUtils.parseLatestPodcastEpisode(null), null);
});

test('podcast feeds list every playable episode newest first, once each', () => {
    const { AudioUtils } = loadClassic('js/audioUtils.js').window;
    const item = (title, url, type = 'audio/mpeg') =>
        `<item><title>${title}</title><enclosure url="${url}" type="${type}"/></item>`;
    const feed = '<rss><channel>' +
        item('803', 'https://cdn.example/803.mp3') +
        item('video', 'https://cdn.example/v.mp4', 'video/mp4') +
        item('802', 'https://cdn.example/802.mp3') +
        item('802 again', 'https://cdn.example/802.mp3') +
        item('insecure', 'http://cdn.example/801.mp3') +
        item('801', 'https://cdn.example/801.mp3') +
        '<item><title>cut off</title><enclosure url="https://cdn.example/800.mp3" ';
    // Spread: the arrays come from a separate VM realm, so compare plain copies.
    assert.deepEqual([...AudioUtils.parsePodcastEpisodes(feed).map(e => e.title)], ['803', '802', '801']);
    assert.deepEqual([...AudioUtils.parsePodcastEpisodes('<rss></rss>')], []);
    assert.deepEqual([...AudioUtils.parsePodcastEpisodes(undefined)], []);
});

// The podcasts module (js/podcasts.js) is shared by the Audio menu and the VR menu. It is driven here with its
// real source against a fake club and a fake feed fetcher.
function loadPodcasts(extra = {}) {
    const audio = loadClassic('js/audioUtils.js').window;
    const loaded = loadClassic('js/podcasts.js', { TextDecoder, TextEncoder, ...extra });
    loaded.window.AudioUtils = audio.AudioUtils;
    return loaded.window.Podcasts;
}

function fakeClub() {
    const played = [];
    const listeners = {};
    const club = {
        audioElement: { addEventListener: (type, fn) => { listeners[type] = fn; } },
        _audioStreamUrl: null,
        networkManager: null,
        failing: new Set(),
        djs: [],
        played,
        listeners,
        startAudioStream(url, options) {
            if (club.failing.has(url)) return Promise.reject(new Error('404'));
            played.push({ url, onDemand: options && options.onDemand });
            club._audioStreamUrl = url;
            return Promise.resolve();
        },
        setDJ(id) { club.djs.push(id); return Promise.resolve(true); },
        showErrorMessage(message) { club.lastError = message; }
    };
    return club;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const episodeList = (count, prefix = 'e') => Array.from({ length: count }, (_, i) => ({ title: `${prefix}${count - i}`, url: `https://x/${prefix}${count - i}.mp3` }));

function feedFor(episodes) {
    return `<rss><channel>${episodes.map(e => `<item><title>${e.title}</title><enclosure url="${e.url}" type="audio/mpeg"/></item>`).join('')}</channel></rss>`;
}

test('the podcast catalogue has the two DJs, remembers the choice and falls back safely', () => {
    const Podcasts = loadPodcasts();
    assert.deepEqual([...Podcasts.ids], ['resident', 'colourizon']);
    assert.equal(Podcasts.get('resident').dj, 'hernan');
    assert.equal(Podcasts.get('colourizon').dj, 'melera');
    assert.equal(Podcasts.get('nonsense').id, 'resident', 'an unknown id falls back to the default');

    const store = new Map();
    const storage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, value) };
    assert.equal(Podcasts.selectedId(storage), 'resident', 'nothing stored: Hernan Cattaneo');
    assert.equal(Podcasts.saveSelected('colourizon', storage), true);
    assert.equal(store.get('vrclub.podcast'), 'colourizon');
    assert.equal(Podcasts.selectedId(storage), 'colourizon');
    store.set('vrclub.podcast', '__proto__');
    assert.equal(Podcasts.selectedId(storage), 'resident', 'a tampered value is ignored');
    assert.equal(Podcasts.saveSelected('__proto__', storage), false);
    assert.equal(Podcasts.selectedId({ getItem() { throw new Error('blocked'); } }), 'resident', 'private browsing');
    assert.equal(Podcasts.selectedId(null), 'resident');
});

test('the Miss Melera feed is reached through the relay, whose https origin comes from its ws(s) address', () => {
    const Podcasts = loadPodcasts();
    assert.equal(Podcasts.relayBase('wss://vrclub-network.garfieldapp.workers.dev'), 'https://vrclub-network.garfieldapp.workers.dev');
    assert.equal(Podcasts.relayBase('wss://relay.example/some/path?room=1'), 'https://relay.example');
    assert.equal(Podcasts.relayBase('ws://192.168.1.5:8787'), 'http://192.168.1.5:8787');
    for (const bad of ['https://relay.example', 'javascript:alert(1)', 'not a url', '', null]) {
        assert.equal(Podcasts.relayBase(bad), null, String(bad));
    }
    const hernan = Podcasts.get('resident'), melera = Podcasts.get('colourizon');
    assert.equal(Podcasts.feedUrl(hernan, null), 'https://podcast.hernancattaneo.com/feed.xml', 'Hernan needs no relay');
    assert.equal(Podcasts.feedUrl(melera, 'https://relay.example'), 'https://relay.example/podcast/colourizon/feed.xml');
    assert.equal(Podcasts.feedUrl(melera, null), null, 'without a relay there is no way to read it');
    // What the splash tells the guest about who sees their IP address.
    assert.equal(Podcasts.serversText(hernan, null), 'podcast.hernancattaneo.com and Podbean');
    assert.equal(Podcasts.serversText(melera, 'https://relay.example'), 'relay.example and SoundCloud');
});

test('a random pick covers the whole list, never repeats the previous one and survives tiny lists', () => {
    const Podcasts = loadPodcasts();
    assert.equal(Podcasts.randomIndex(0), -1);
    assert.equal(Podcasts.randomIndex(1), 0);
    assert.equal(Podcasts.randomIndex(1, Math.random, 0), 0, 'a one-episode feed can only repeat');
    assert.equal(Podcasts.randomIndex(10, () => 0), 0);
    assert.equal(Podcasts.randomIndex(10, () => 0.999999), 9);
    assert.equal(Podcasts.randomIndex(10, () => 1), 9, 'an rng that returns exactly 1 stays in range');
    const seen = new Set();
    let state = 12345;
    const rng = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
    for (let i = 0; i < 2000; i++) {
        const avoid = i % 10;
        const index = Podcasts.randomIndex(10, rng, avoid);
        assert.ok(index >= 0 && index < 10 && index !== avoid, `index ${index} avoiding ${avoid}`);
        seen.add(index);
    }
    assert.equal(seen.size, 10, 'every episode must be reachable');
});

test('episodes come from the whole feed, from its head only for the newest, and without a feed there is an explanation', async () => {
    const Podcasts = loadPodcasts();
    const hernan = Podcasts.get('resident');
    const requests = [];
    const list = episodeList(40);
    const fetchBuffer = async (url, options) => {
        requests.push({ url, range: options.headers && options.headers.Range });
        const xml = feedFor(list);
        // A byte range returns only the head, which is cut mid-item like the real server's.
        return new TextEncoder().encode(options.headers && options.headers.Range ? xml.slice(0, xml.indexOf('e30.mp3') + 4) : xml).buffer;
    };
    const full = await Podcasts.fetchEpisodes(hernan, { fetchBuffer });
    assert.equal(full.length, 40, 'a random pick needs every episode');
    assert.equal(requests[0].range, undefined);

    requests.length = 0;
    const head = await Podcasts.fetchEpisodes(hernan, { fetchBuffer, headOnly: true });
    assert.equal(requests.length, 1, 'the newest episode needs only the head');
    assert.match(requests[0].range, /^bytes=0-\d+$/);
    assert.ok(head.length >= 1 && head.length < 40);
    assert.equal(head[0].title, 'e40');

    // A head that does not hold a whole item falls back to the full feed.
    requests.length = 0;
    const tiny = await Podcasts.fetchEpisodes(hernan, {
        fetchBuffer: async (url, options) => {
            requests.push(options.headers && options.headers.Range);
            return new TextEncoder().encode(options.headers && options.headers.Range ? '<rss><item><title>cut' : feedFor(list)).buffer;
        },
        headOnly: true
    });
    assert.equal(tiny.length, 40);
    assert.equal(requests.length, 2);

    await assert.rejects(() => Podcasts.fetchEpisodes(Podcasts.get('colourizon'), { relay: null, fetchBuffer }), /not reachable/);
    await assert.rejects(() => Podcasts.fetchEpisodes(hernan, { fetchBuffer: async () => new TextEncoder().encode('<rss></rss>').buffer }), /No playable episode/);
});

test('a random episode of the chosen podcast starts, saves the choice, switches the DJ and tells the room', async () => {
    const Podcasts = loadPodcasts();
    const club = fakeClub();
    const sent = [];
    club.networkManager = { connected: true, isHost: () => true, sendMusic: message => sent.push(message) };
    const store = new Map([['vrclub.podcast', 'resident']]);
    const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
    const episodes = episodeList(30, 'm');
    const fetches = [];
    const player = Podcasts.createPlayer(club, {
        getRelay: () => 'https://relay.example',
        rng: () => 0.5,
        storage,
        fetchBuffer: async (url) => { fetches.push(url); return new TextEncoder().encode(feedFor(episodes)).buffer; }
    });
    const announced = [];
    player.onEpisode = (episode, podcast) => announced.push([episode.title, podcast.id]);

    const episode = await player.switchTo('colourizon');
    assert.equal(episode.title, 'm15', 'index 15 of 30 with the injected rng');
    assert.equal(store.get('vrclub.podcast'), 'colourizon', 'choosing a podcast is remembered');
    assert.deepEqual(fetches, ['https://relay.example/podcast/colourizon/feed.xml'], 'Miss Melera is read through the relay');
    assert.deepEqual(club.played, [{ url: 'https://x/m15.mp3', onDemand: true }], 'an episode plays once, not looping');
    assert.deepEqual(club.djs, ['melera'], 'the DJ at the decks follows the podcast');
    assert.equal(club.nowPlayingLabel, 'm15');
    assert.deepEqual(announced, [['m15', 'colourizon']]);
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ url: 'https://x/m15.mp3', playing: true, position: 0 }], 'the room host publishes it');
    assert.equal(player.selectedId(), 'colourizon');

    // The list is reused for a few minutes, and a head read is never mistaken for the catalogue.
    await player.playRandom();
    assert.equal(fetches.length, 1, 'a second random pick must not download the feed again');
    for (let i = 0; i < 6; i++) {
        const before = club.played.at(-1).url;
        await player.playRandom();
        assert.notEqual(club.played.at(-1).url, before, 'a random pick must not repeat the episode that just played');
    }
    assert.ok(club.played.every(entry => entry.onDemand === true));
    assert.equal(player.isQueuedUrl(club.played.at(-1).url), true);
    assert.equal(player.isQueuedUrl('https://elsewhere/x.mp3'), false);
    assert.equal(player.isQueuedUrl('not a url'), false);

    await player.switchTo('resident');
    assert.deepEqual(club.djs.slice(-1), ['hernan']);
    assert.equal(fetches.at(-1), 'https://podcast.hernancattaneo.com/feed.xml');
});

test('a finished episode is followed by the next older one, then a random one; a different choice stops the queue', async () => {
    const Podcasts = loadPodcasts();
    const club = fakeClub();
    const player = Podcasts.createPlayer(club, { rng: () => 0, storage: null });
    const episodes = episodeList(3, 'p'); // p3 (newest), p2, p1
    const refetch = episodeList(5, 'q');
    player.episodesFor = async () => refetch;

    await player.playFrom(Podcasts.get('resident'), episodes, 0);
    assert.deepEqual(club.played.map(p => p.url), ['https://x/p3.mp3']);
    assert.equal(typeof club.listeners.ended, 'function', 'the end of an episode is not observed');
    assert.equal(club.audioElement._vrclubEpisodeWatch, true);

    club.listeners.ended(); await flush();
    assert.equal(club.played.at(-1).url, 'https://x/p2.mp3');
    club.listeners.ended(); await flush();
    assert.equal(club.played.at(-1).url, 'https://x/p1.mp3');

    // Out of older episodes: look again (a new one may be out) and pick a random one.
    club.listeners.ended(); await flush();
    assert.equal(club.played.at(-1).url, 'https://x/q5.mp3', 'rng 0 picks the first of the fresh list');
    assert.equal(club.played.length, 4);

    // One 'ended' listener per element, however many episodes it has carried.
    assert.equal(Object.keys(club.listeners).length, 1);

    // The guest chooses something else: the old episode ending must not start another.
    const before = club.played.length;
    club._audioStreamUrl = 'https://radio.example/live';
    club.listeners.ended(); await flush();
    assert.equal(club.played.length, before, 'the queue kept playing after the guest chose another stream');

    // A dead episode is skipped in favour of the next older one, a few times and no further.
    const dead = episodeList(6, 'd');
    for (const id of ['d6', 'd5', 'd4']) club.failing.add(`https://x/${id}.mp3`);
    await assert.rejects(() => player.playFrom(Podcasts.get('resident'), dead, 0), /404/, 'three dead links in a row is a dead feed');
    assert.equal(player.queue, null);
    club.failing.delete('https://x/d4.mp3');
    assert.equal((await player.playFrom(Podcasts.get('resident'), dead, 0)).title, 'd4');

    // An autoplay block is rethrown at once, with the queue left on that episode for a retry.
    club.startAudioStream = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    await assert.rejects(() => player.playFrom(Podcasts.get('resident'), episodes, 1), { name: 'NotAllowedError' });
    assert.equal(player.queue.index, 1);
    assert.equal(club.lastError, undefined);
});

test('when the next episode cannot start the guest is told and the queue is released', async () => {
    const Podcasts = loadPodcasts();
    const club = fakeClub();
    const player = Podcasts.createPlayer(club, { storage: null });
    await player.playFrom(Podcasts.get('resident'), episodeList(2, 'z'), 0);
    for (const url of ['https://x/z1.mp3']) club.failing.add(url);
    club.listeners.ended(); await flush();
    assert.equal(player.queue, null);
    assert.match(club.lastError, /next one could not start/);
});

// ---------------------------------------------------------------------------
// Asset caching primitives
// ---------------------------------------------------------------------------

test('InFlightRegistry de-duplicates concurrent work and clears completed entries', async () => {
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout, fetch: async () => ({ ok: true })
    });
    const registry = new window.InFlightRegistry();
    let calls = 0;
    let resolveWork;
    const work = new Promise(resolve => { resolveWork = resolve; });
    const factory = () => { calls++; return work; };

    const first = registry.run('model.glb', factory);
    const second = registry.run('model.glb', factory);
    assert.equal(first, second);
    assert.equal(calls, 1);

    resolveWork('done');
    assert.equal(await first, 'done');
    await Promise.resolve();

    assert.equal(await registry.run('model.glb', async () => { calls++; return 'again'; }), 'again');
    assert.equal(calls, 2);

    registry.clear();
    assert.equal(registry.pending.size, 0);
});

test('IndexedDBAssetCache settles aborted transactions and disables itself on quota failure', async () => {
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout, queueMicrotask,
        fetch: async () => ({ ok: true })
    });
    const warnings = [];
    const cache = new window.IndexedDBAssetCache({
        dbName: 'test',
        storeName: 'assets',
        logger: { info() {}, warn: (...args) => warnings.push(args), error() {} }
    });
    const quotaError = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    cache.db = {
        transaction() {
            const tx = { error: quotaError, objectStore: () => ({ put: () => ({}), getAll: () => ({}) }) };
            queueMicrotask(() => tx.onabort());
            return tx;
        }
    };

    assert.equal(await cache.put('asset.glb', new Uint8Array([1])), false);
    assert.equal(cache.disabled, true, 'a full quota must disable persistence, not throw');
    assert.ok(warnings.length >= 1);
});

test('IndexedDBAssetCache resolves writes on transaction COMMIT, not request success', async () => {
    // Chromium reports QuotaExceededError at commit time for large blobs. Settling on
    // request.onsuccess made put() report success, so the cache never disabled itself
    // and retried a doomed write on every load.
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout, queueMicrotask, fetch: async () => ({ ok: true })
    });
    const cache = new window.IndexedDBAssetCache({
        dbName: 'test', storeName: 'assets',
        logger: { info() {}, warn() {}, error() {} }
    });
    let committed = false;
    cache.db = {
        transaction() {
            const request = {};
            const tx = { objectStore: () => ({ put: () => request }) };
            queueMicrotask(() => {
                request.onsuccess();
                // A commit that never arrives must NOT resolve put().
                queueMicrotask(() => { committed = true; tx.oncomplete(); });
            });
            return tx;
        }
    };
    assert.equal(await cache.put('a.glb', new Uint8Array([1])), true);
    assert.equal(committed, true, 'put() resolved before the transaction committed');
});

test('IndexedDBAssetCache.init is concurrency-safe', async () => {
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout, fetch: async () => ({ ok: true }),
        indexedDB: undefined
    });
    const cache = new window.IndexedDBAssetCache({
        dbName: 'test', storeName: 'assets',
        logger: { info() {}, warn() {}, error() {} }
    });
    let opens = 0;
    cache._open = async function () { opens++; this.disabled = true; };
    await Promise.all([cache.init(), cache.init(), cache.init()]);
    assert.equal(opens, 1, 'concurrent init() calls must share one open');
});

test('body downloads preserve a caller abort signal', async () => {
    let observedSignal;
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout,
        fetch: async (_url, init) => {
            observedSignal = init.signal;
            if (init.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
            return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
        }
    });
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
        window.fetchBufferWithTimeout('/model.glb', { signal: controller.signal }),
        error => error.name === 'AbortError'
    );
    assert.equal(observedSignal.aborted, true);
});

test('cache eviction selects timestamp-indexed keys without reading payloads', async () => {
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout, fetch: async () => ({ ok: true })
    });
    const cache = new window.IndexedDBAssetCache({ dbName: 'test', storeName: 'assets' });
    const deleted = [];
    let selectedLimit;
    cache._run = async (mode, work) => work({
        count: () => 8,
        index: name => {
            assert.equal(name, 'timestamp');
            return {
                getAllKeys: (_range, limit) => {
                    selectedLimit = limit;
                    return ['old-a', 'old-b'];
                }
            };
        },
        delete: key => { deleted.push([mode, key]); }
    });

    assert.equal(await cache._evictOldest(0.25), 2);
    assert.equal(selectedLimit, 2);
    assert.deepEqual(deleted, [['readwrite', 'old-a'], ['readwrite', 'old-b']]);
});

// ---------------------------------------------------------------------------
// Material factory
// ---------------------------------------------------------------------------

test('a file\'s fingerprint comes from a HEAD that goes past the HTTP cache, and is null when it cannot be known', async () => {
    const requests = [];
    const headers = values => ({ get: name => values[name.toLowerCase()] ?? null });
    let reply = { ok: true, headers: headers({ etag: 'W/"6b6-1"', 'last-modified': 'Wed, 07 Oct 2026 21:00:00 GMT', 'content-length': '7038916' }) };
    const { window } = loadClassic('js/assetCache.js', {
        AbortController, setTimeout, clearTimeout,
        fetch: async (url, init) => { requests.push([url, init.method, init.cache]); if (reply instanceof Error) throw reply; return reply; }
    });
    assert.equal(await window.fetchAssetFingerprint('./js/models/city/downtown.glb'), 'W/"6b6-1"|Wed, 07 Oct 2026 21:00:00 GMT|7038916');
    assert.deepEqual(requests[0], ['./js/models/city/downtown.glb', 'HEAD', 'no-cache'], 'a HEAD, revalidated, not served from the HTTP cache');
    reply = { ok: true, headers: headers({ 'content-length': '12' }) };
    assert.equal(await window.fetchAssetFingerprint('a.glb'), '||12', 'the length alone still tells a rebuilt file apart');
    reply = { ok: true, headers: headers({}) };
    assert.equal(await window.fetchAssetFingerprint('a.glb'), null, 'no validators: unknown');
    reply = { ok: false, headers: headers({ etag: 'x' }) };
    assert.equal(await window.fetchAssetFingerprint('a.glb'), null);
    reply = new Error('offline');
    assert.equal(await window.fetchAssetFingerprint('a.glb'), null, 'offline: unknown, never a throw');
});

test('the cache stores a fingerprint beside a payload and gives both back', async () => {
    const { window } = loadClassic('js/assetCache.js', { AbortController, setTimeout, clearTimeout, fetch: async () => ({ ok: true }) });
    const cache = new window.IndexedDBAssetCache({ dbName: 'test', storeName: 'assets', logger: { info() {}, warn() {}, error() {} } });
    const store = new Map();
    cache.db = {};
    cache._run = async (mode, work) => work({ put: record => store.set(record.url, record), get: url => store.get(url) });
    await cache.put('new.glb', 'bytes', { fingerprint: 'abc' });
    await cache.put('old.glb', 'bytes');
    assert.deepEqual({ ...(await cache.getRecord('new.glb')) }, { payload: 'bytes', meta: { fingerprint: 'abc' } });
    assert.deepEqual({ ...(await cache.getRecord('old.glb')) }, { payload: 'bytes', meta: null }, 'an entry from before fingerprints has none');
    assert.equal(await cache.get('new.glb'), 'bytes');
    assert.equal(await cache.getRecord('missing.glb'), null);
});

test('a model rebuilt in place reaches a returning visitor: the cached copy is used only while it is still the same file', async () => {
    let fingerprint = 'v2';
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON: makeBabylonStub(),
        fetchAssetFingerprint: async () => fingerprint
    });
    const load = async (cached) => {
        const downloads = [], writes = [];
        const loader = {
            log: { info() {}, warn() {}, error() {} },
            abortController: new AbortController(),
            inFlight: { run: (_key, work) => work() },
            cache: { getRecord: async () => cached, put: async (url, payload, meta) => { writes.push(meta ? { ...meta } : meta); return true; } },
            downloadModel: async (url, options) => { downloads.push({ ...options }); return 'fresh'; }
        };
        const bytes = await window.ModelLoader.prototype.loadOrDownloadModel.call(loader, './js/models/city/downtown.glb');
        return { bytes, downloads, writes };
    };
    let r = await load({ payload: 'cached', meta: { fingerprint: 'v2' } });
    assert.equal(r.bytes, 'cached', 'the same file: no download');
    assert.equal(r.downloads.length, 0);

    r = await load({ payload: 'stale street', meta: { fingerprint: 'v1' } });
    assert.equal(r.bytes, 'fresh', 'a file rebuilt in place must be downloaded again');
    assert.deepEqual(r.downloads, [{ revalidate: true }], 'and past the HTTP cache too');
    assert.deepEqual(r.writes, [{ fingerprint: 'v2' }]);

    r = await load({ payload: 'stale street', meta: null });
    assert.equal(r.bytes, 'fresh', 'an entry cached before fingerprints existed is refreshed once');

    r = await load(null);
    assert.equal(r.bytes, 'fresh');
    assert.deepEqual(r.downloads, [{ revalidate: false }], 'a first download may use the HTTP cache');
    assert.deepEqual(r.writes, [{ fingerprint: 'v2' }]);

    fingerprint = null;   // offline, or a server without validators
    r = await load({ payload: 'cached', meta: { fingerprint: 'v1' } });
    assert.equal(r.bytes, 'cached', 'offline the cache still works');
    r = await load(null);
    assert.deepEqual(r.writes, [null]);
});

// ---------------------------------------------------------------------------
// Material factory
// ---------------------------------------------------------------------------

test('MaterialFactory cache keys normalize colors and object key order', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/materialFactory.js', { BABYLON });
    const factory = new window.MaterialFactory(null, 4, console);

    const arrayKey = factory._cacheKey('pbr', {
        roughness: 0.3,
        baseColor: [1, 0, 0],
        clearCoat: { intensity: 1, roughness: 0.2 }
    });
    const colorKey = factory._cacheKey('pbr', {
        clearCoat: { roughness: 0.2, intensity: 1 },
        baseColor: new BABYLON.Color3(1, 0, 0),
        roughness: 0.3
    });
    assert.equal(arrayKey, colorKey);

    // Different configs must NOT collide.
    const other = factory._cacheKey('pbr', { roughness: 0.4, baseColor: [1, 0, 0] });
    assert.notEqual(arrayKey, other);
});

test('MaterialFactory freezes by explicit mutability, never by material name', () => {
    const BABYLON = makeBabylonStub();
    class FakeMaterial {
        constructor(name) { this.name = name; this.isFrozen = false; }
        freeze() { this.isFrozen = true; }
    }
    BABYLON.StandardMaterial = FakeMaterial;
    BABYLON.PBRMetallicRoughnessMaterial = FakeMaterial;
    BABYLON.PBRMaterial = class extends FakeMaterial {
        constructor(name) { super(name); this.clearCoat = {}; this.sheen = {}; }
    };
    const { window } = loadClassic('js/materialFactory.js', { BABYLON });
    const F = window.MaterialFactory;
    const factory = new F({}, 3, { info() {}, warn() {} });

    for (const create of ['createPBRMaterial', 'createStandardMaterial', 'createFullPBRMaterial']) {
        // A name that used to match the substring list is frozen without the flag...
        assert.equal(factory[create]('ledPanelMat', {}).isFrozen, true, `${create}: names must not decide`);
        // ...and a plain name stays live when the caller declares it mutable.
        assert.equal(factory[create]('trussMat', { mutable: true }).isFrozen, false, `${create}: mutable opts out`);
    }
    assert.equal(F.isHotMutated, undefined, 'the name-matching fallback is gone');
    assert.equal(F.HOT_MUTATED, undefined);

    // A shared frozen material must never be handed to a caller that mutates it.
    const frozen = factory.createPBRMaterial('a', { baseColor: [1, 0, 0] }, true);
    const live = factory.createPBRMaterial('b', { baseColor: [1, 0, 0], mutable: true }, true);
    assert.notEqual(frozen, live);
});

test('procedural specular AA uses the Babylon plugin only when opted in', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const { window } = loadClassic('js/materialFactory.js', { BABYLON });
    const normal = new window.MaterialFactory(scene);
    const experimental = new window.MaterialFactory(scene, 4, console, { specularAA: true });
    const ordinary = normal.createPBRMaterial('ordinary');
    const material = experimental.createPBRMaterial('experimental');
    const plugin = material.pluginManager?.getPlugin('VRClubSpecularAA');
    assert.ok(plugin);
    assert.ok(!ordinary.pluginManager?.getPlugin('VRClubSpecularAA'));
    const defines = { SPECULARAA: false };
    plugin.prepareDefines(defines, { getEngine: () => ({ getCaps: () => ({ standardDerivatives: true }) }) });
    assert.equal(defines.SPECULARAA, true);
    plugin.prepareDefines(defines, { getEngine: () => ({ getCaps: () => ({ standardDerivatives: false }) }) });
    assert.equal(defines.SPECULARAA, false);
    scene.dispose();
    engine.dispose();
});

test('the factory floor is matte concrete, and SSR skips dielectrics', () => {
    const BABYLON = makeBabylonStub();
    BABYLON.PBRMaterial = class {
        constructor(name) { this.name = name; this.clearCoat = { isEnabled: false }; this.sheen = {}; }
        freeze() { this.isFrozen = true; }
    };
    const { window } = loadClassic('js/materialFactory.js', { BABYLON });
    const factory = new window.MaterialFactory({}, 3, { info() {}, warn() {} });
    const floor = factory.getPreset('floorConcrete');
    assert.equal(floor.clearCoat.isEnabled, false, 'a clear coat makes the concrete read as a wet floor');
    assert.equal(floor.metallic, 0);
    assert.equal(floor.roughness, 1, 'the roughness map must drive the floor at full strength');
    assert.equal(floor.environmentIntensity, 0.35);

    // A dielectric's F0 is ~0.04: the threshold must sit above it or SSR mirrors the
    // floor at grazing angles regardless of the material.
    const rendering = readFileSync(join(ROOT, 'js/club/03-rendering.js'), 'utf8');
    const threshold = Number(rendering.match(/ssr\.reflectivityThreshold\s*=\s*([\d.]+)/)?.[1]);
    assert.ok(threshold > 0.04, `SSR reflectivityThreshold ${threshold} would trace the concrete floor`);
});

test('every runtime-colour-written factory material declares mutable: true', () => {
    // Migration guard: the call sites that the old name heuristic kept unfrozen must
    // now opt in explicitly, so removing the heuristic changed no runtime behaviour.
    const legacyTags = ['lens', 'source', 'flare', 'beam', 'gobo', 'strobe', 'led', 'pool',
        'glow', 'laser', 'mirror', 'toggle', 'audiobtn', 'sliderhandle'];
    const staticFixtureMaterials = new Set(['strobeMountMat', 'strobeCasingMat', 'strobeReflectorMat', 'strobeTubeMat']);
    const missing = [];
    const files = ['js/materialFactory.js', ...readdirSync(join(ROOT, 'js/club')).map(f => `js/club/${f}`)];
    for (const file of files) {
        const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
        lines.forEach((line, i) => {
            const m = line.match(/create(?:PBR|Standard|FullPBR)Material\(\s*(['"`])([^'"`]*)/);
            if (!m || staticFixtureMaterials.has(m[2]) || !legacyTags.some(tag => m[2].toLowerCase().includes(tag))) return;
            if (!/mutable:\s*true/.test(lines.slice(i, i + 3).join('\n'))) missing.push(`${file}:${i + 1}`);
        });
    }
    assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------------------
// Light factory
// ---------------------------------------------------------------------------

test('LightFactory.disposeGroup disposes every light in the group', () => {
    // The group array is spliced by disposeLight() while forEach walks it, and
    // forEach does not re-index - so the live-array version skipped every other
    // light and then deleted the only handle to the survivors.
    const disposed = [];
    const makeLight = (name) => ({ name, dispose() { disposed.push(name); }, getShadowGenerator: () => null });
    const { window } = loadClassic('js/lightFactory.js', { BABYLON: makeBabylonStub() });
    const factory = new window.LightFactory({ lights: [] }, { info() {}, warn() {} });

    for (const name of ['a', 'b', 'c', 'd']) {
        const light = makeLight(name);
        factory.lights.set(name, light);
        factory.addToGroup('dj', light);
    }
    factory.disposeGroup('dj');

    assert.deepEqual(disposed.sort(), ['a', 'b', 'c', 'd']);
    assert.equal(factory.lights.size, 0);
});

test('LightFactory refuses to silently orphan a light on a name collision', () => {
    const warnings = [];
    const { window } = loadClassic('js/lightFactory.js', { BABYLON: makeBabylonStub() });
    const factory = new window.LightFactory({ lights: [] }, { info() {}, warn: m => warnings.push(m) });

    let disposedFirst = false;
    factory._register('spot', { dispose() { disposedFirst = true; }, getShadowGenerator: () => null });
    factory._register('spot', { dispose() {}, getShadowGenerator: () => null });

    assert.equal(disposedFirst, true);
    assert.equal(factory.lights.size, 1);
    assert.ok(warnings.some(w => String(w).includes('already exists')));
});

test('ambient preset preserves specular pre-lighting for clear-coated dark cues', () => {
    const { window } = loadClassic('js/lightFactory.js', { BABYLON: makeBabylonStub() });
    const factory = new window.LightFactory({ lights: [] }, { info() {}, warn() {} });
    factory.createHemisphericLight = (name, direction, config) => config;
    const config = factory.presets.ambient();
    assert.ok(config.specular.every(channel => channel > 0 && channel <= 0.02));
    assert.equal(config.intensity, 0.04);
});

test('XR initialization only creates a helper for supported immersive VR', async () => {
    const navigator = {};
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        VRClubCore: class {}, navigator
    });
    let calls = 0;
    const options = { floorMeshes: [] };
    const helper = {};
    const club = { scene: { createDefaultXRExperienceAsync: async received => {
        assert.equal(received, options);
        calls++;
        return helper;
    } } };
    const create = () => window.VRClubLifecycle.prototype._createXRExperience.call(club, options);
    assert.equal(await create(), null);
    navigator.xr = { isSessionSupported: async () => false };
    assert.equal(await create(), null);
    navigator.xr.isSessionSupported = async () => { throw new Error('XR unavailable'); };
    assert.equal(await create(), null);
    assert.equal(calls, 0);
    navigator.xr.isSessionSupported = async mode => {
        assert.equal(mode, 'immersive-vr');
        return true;
    };
    assert.equal(await create(), helper);
    assert.equal(calls, 1);
});

test('startup preserves opaque depth for both later lighting groups', async () => {
    const BABYLON = makeBabylonStub();
    const configurations = new Map();
    BABYLON.Scene = class {
        setRenderingAutoClearDepthStencil(group, autoClear) {
            configurations.set(group, autoClear);
        }
    };
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        BABYLON, VRClubCore: class {}, log: { info() {} }
    });
    const stopAfterSceneSetup = new Error('scene setup complete');
    const club = {
        _reportInitProgress() {},
        materialFactory: { set scene(value) { throw stopAfterSceneSetup; } }
    };
    await assert.rejects(window.VRClubLifecycle.prototype.init.call(club),
        error => error === stopAfterSceneSetup);
    assert.equal(configurations.get(1), false);
    assert.equal(configurations.get(2), false);
    assert.equal(configurations.has(0), false);
});

test('selective glow stays disabled because its private depth buffer cannot see opaque occluders', () => {
    class GlowLayer {
        constructor() {
            this.isEnabled = true;
            this.intensity = 0;
        }
    }
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        BABYLON: { GlowLayer }, VRClubCore: class {}, log: { info() {} }
    });
    const club = {
        scene: {},
        vrSettings: { desktop: { glowIntensity: 0.65 } }
    };
    window.VRClubLifecycle.prototype._createGlowLayer.call(club);
    assert.equal(club.glowLayer.isEnabled, false, 'selective glow can reveal a light through a wall or person');
    assert.equal(club.glowLayer.intensity, 0.65, 'the configured value remains available to diagnostics');
    // Entering or leaving XR must not switch it back on: no source file may enable it.
    for (const file of ['js/club/01-core.js', 'js/club/02-lifecycle.js', 'js/club/03-rendering.js']) {
        assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /glowLayer\.isEnabled\s*=\s*true/,
            `${file} re-enables the selective glow layer`);
    }
});

test('light budget sweeps refresh matching-budget lit materials without refreezing them', () => {
    const BABYLON = { Material: { LightDirtyFlag: 2 } };
    const rendering = loadClassic('js/club/03-rendering.js', {
        BABYLON, VRClubLifecycle: class {}, log: { info() {} }
    }).window.VRClubRendering.prototype._clampMaterialLightBudgets;
    const loader = loadClassic('js/modelLoader.js', { BABYLON })
        .window.ModelLoader.prototype._enforceSceneLightBudget;
    for (const sweep of [rendering, loader]) {
        const lit = {
            maxSimultaneousLights: 3, isFrozen: true, dirty: false,
            unfreeze() { this.isFrozen = false; },
            markAsDirty(flag) { this.dirty = flag === BABYLON.Material.LightDirtyFlag; }
        };
        const unlit = { maxSimultaneousLights: 3, disableLighting: true, isFrozen: true };
        const scene = {
            materials: [lit, unlit], blockMaterialDirtyMechanism: false,
            onAfterRenderObservable: { addOnce() { assert.fail('Lit shaders must remain responsive'); } }
        };
        sweep.call({ scene, maxLights: 3, log: { info() {} } });
        assert.equal(lit.isFrozen, false);
        assert.equal(lit.dirty, true);
        assert.equal(lit.maxSimultaneousLights, 3);
        assert.equal(unlit.isFrozen, true);
        assert.equal(scene.blockMaterialDirtyMechanism, false);
    }
});

test('graphics tier changes invalidate frozen pre-pass shader layouts', () => {
    const BABYLON = { Material: { AllDirtyFlag: 63 } };
    const { window } = loadClassic('js/club/01-core.js', {
        BABYLON, log: { info() {}, warn() {} }, localStorage: { setItem() {} }
    });
    const material = {
        isFrozen: true, dirty: false,
        unfreeze() { this.isFrozen = false; },
        markAsDirty(flag) { this.dirty = flag === BABYLON.Material.AllDirtyFlag; }
    };
    const club = {
        qualityTiers: { high: {}, ultra: {} }, graphicsTier: 'high',
        scene: { materials: [material] }, isInVRMode: false,
        _applyTierToPipeline() {}, _createScreenSpaceReflections() {},
        _createMotionBlur() {}, _suppressUnlitSpecular() {},
        _applyAnisotropicFiltering() {}, _applyShadowQuality() {},
        _rebuildFloorReflectionProbe() {}, _applyCrowdSize() {},
        applyDesktopSettings() {}, showErrorMessage() {}
    };
    window.VRClubCore.prototype.setGraphicsTier.call(club, 'ultra');
    assert.equal(club.graphicsTier, 'ultra');
    assert.equal(material.isFrozen, false);
    assert.equal(material.dirty, true);
});

test('ModelLoader.dispose releases loaded containers and procedural hierarchies', () => {
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON: makeBabylonStub(),
        navigator: { userAgent: '' },
        IndexedDBAssetCache: class {},
        InFlightRegistry: class {}
    });
    const loader = Object.create(window.ModelLoader.prototype);
    const calls = [];
    loader.inFlight = { clear: () => calls.push('clear') };
    loader.cache = { close: () => calls.push('close') };
    loader.loadedModels = {
        glb: {
            container: {
                removeAllFromScene: () => calls.push('remove-container'),
                dispose: () => calls.push('dispose-container')
            }
        },
        fallback: {
            rootMesh: { dispose: (...args) => calls.push(['dispose-root', ...args]) }
        }
    };
    loader._paSpeakerMatCache = {};

    loader.dispose();

    assert.deepEqual(calls, [
        'clear',
        'close',
        'remove-container',
        'dispose-container',
        ['dispose-root', false, false]
    ]);
    assert.equal(Object.keys(loader.loadedModels).length, 0);
    assert.equal(loader._paSpeakerMatCache, null);
});

// ---------------------------------------------------------------------------
// Web Audio spatial graph (structural; no audio is decoded)
// ---------------------------------------------------------------------------

function createAudioHarness(options = {}) {
    const localStorage = options.localStorage || { getItem: () => null, setItem() {} };
    const clock = options.performance || { now: () => 0 };
    const testLog = options.log || { info() {}, warn() {} };
    const edges = [];
    const started = new Set();
    class Param {
        constructor(value = 0) { this.value = value; this.targets = []; }
        setTargetAtTime(v, t, c) { this.value = v; this.targets.push([v, t, c]); }
    }
    class Node {
        constructor(kind) { this.kind = kind; }
        connect(target) { edges.push([this, target]); return target; }
        disconnect() { for (let i = edges.length - 1; i >= 0; i--) if (edges[i][0] === this) edges.splice(i, 1); }
    }
    class FakeAudioContext {
        constructor() {
            this.state = 'running';
            this.sampleRate = 8000;
            this.currentTime = 1;
            this.destination = new Node('destination');
            this.listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY',
                'forwardZ', 'upX', 'upY', 'upZ'].map(k => [k, new Param()]));
        }
        createAnalyser() { return Object.assign(new Node('analyser'), { fftSize: 2048, frequencyBinCount: 64 }); }
        createPanner() {
            const n = new Node('panner');
            for (const k of ['positionX', 'positionY', 'positionZ', 'orientationX', 'orientationY', 'orientationZ']) n[k] = new Param();
            return n;
        }
        createBiquadFilter() { return Object.assign(new Node('biquad'), { frequency: new Param(350), Q: new Param(1), detune: new Param(0) }); }
        createWaveShaper() { return Object.assign(new Node('waveShaper'), { curve: null, oversample: 'none' }); }
        createGain() { return Object.assign(new Node('gain'), { gain: new Param(1) }); }
        createDelay() { return Object.assign(new Node('delay'), { delayTime: new Param() }); }
        createOscillator() {
            const n = Object.assign(new Node('oscillator'), { frequency: new Param() });
            n.start = () => started.add(n);
            n.stop = () => started.delete(n);
            return n;
        }
        createConvolver() { return new Node('convolver'); }
        createDynamicsCompressor() {
            const n = new Node('compressor');
            for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param();
            return n;
        }
        createBuffer(channels, length) {
            const data = Array.from({ length: channels }, () => new Float32Array(length));
            return { numberOfChannels: channels, length, getChannelData: c => data[c] };
        }
        createBufferSource() {
            const n = new Node('bufferSource');
            n.start = () => started.add(n);
            n.stop = () => started.delete(n);
            return n;
        }
        createMediaElementSource(element) {
            if (element._sourced) throw new Error('InvalidStateError');
            element._sourced = true;
            return new Node('mediaSource');
        }
        resume() { return Promise.resolve(); }
        close() { this.state = 'closed'; return Promise.resolve(); }
    }
    const positions = {
        paSpeakers: { left: { x: -6, y: 7.1, z: -16 }, right: { x: 6, y: 7.1, z: -16 } },
        danceFloor: { x: 0, y: 0, z: -12 }
    };
    class Vec {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
        static Up() { return new Vec(0, 1, 0); }
        static Zero() { return new Vec(); }
        // Row-vector convention, as Babylon: v' = v * M (w = 0).
        static TransformNormalToRef(v, m, ref) {
            ref.x = v.x * m[0] + v.y * m[4] + v.z * m[8];
            ref.y = v.x * m[1] + v.y * m[5] + v.z * m[9];
            ref.z = v.x * m[2] + v.y * m[6] + v.z * m[10];
            return ref;
        }
        lengthSquared() { return this.x * this.x + this.y * this.y + this.z * this.z; }
        normalize() { const l = Math.sqrt(this.lengthSquared()) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
    }
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {},
        CLUB_POSITIONS: positions,
        ROOM_BOUNDS: { z: { min: -21, max: -5 } },
        log: testLog,
        BABYLON: { Vector3: Vec },
        AudioUtils: loadClassic('js/audioUtils.js').window.AudioUtils,
        localStorage,
        performance: clock,
        Float32Array, Uint8Array
    });
    window.AudioContext = FakeAudioContext;
    window.VenueLayout = loadClassic('js/venueDressing.js').window.VenueLayout;
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    club.audioElement = options.audioElement || { src: '' };
    club._audioFrameData = { bass: 0, mid: 0, treble: 0, average: 0, hasAudio: false };
    // Reachability over the recorded connect() edges.
    const downstream = (from) => {
        const seen = new Set([from]);
        const queue = [from];
        while (queue.length) {
            const node = queue.shift();
            for (const [a, b] of edges) if (a === node && !seen.has(b)) { seen.add(b); queue.push(b); }
        }
        return seen;
    };
    const connected = (a, b) => edges.some(([x, y]) => x === a && y === b);
    return { club, edges, started, downstream, connected, positions, window, localStorage };
}

test('the Web Audio graph spatialises the PA, keeps the analyser pre-spatial and reaches the output', () => {
    const { club, downstream, connected, positions, started } = createAudioHarness();
    club._connectAudioSourceOnce();
    const ctx = club.audioContext;

    for (const [panner, side] of [[club.pannerLeft, 'left'], [club.pannerRight, 'right']]) {
        assert.ok(panner, `${side} PA panner missing`);
        assert.equal(panner.panningModel, 'HRTF', `${side} PA must use HRTF`);
        // Web Audio is right-handed and Babylon is left-handed, so X is mirrored on the way in.
        assert.equal(panner.positionX.value, -positions.paSpeakers[side].x);
        assert.equal(panner.positionY.value, positions.paSpeakers[side].y);
        assert.equal(panner.positionZ.value, positions.paSpeakers[side].z);
        assert.ok(connected(club.airAbsorptionFilter, panner));
        assert.ok(downstream(panner).has(ctx.destination), `${side} PA does not reach the output`);
    }

    // The analyser is fed straight from the source, never after spatial attenuation,
    // or walking away from the PA would dim the light show.
    assert.ok(connected(club.audioSource, club.audioAnalyser));
    assert.ok(connected(club.audioSource, club.djFxInput));
    assert.ok(!downstream(club.djFxInput).has(club.audioAnalyser), 'DJ effects must not alter the light-show analyser');
    assert.ok(downstream(club.djFxOutput).has(club.pannerLeft));
    assert.ok(downstream(club.djFxOutput).has(club.subGain));
    assert.ok(!downstream(club.pannerLeft).has(club.audioAnalyser));
    assert.equal(club.audioAnalyser.fftSize, 256);

    // Sub channel, early reflection and convolution reverb all land on the master bus.
    for (const node of [club.subGain, club.roomDelayGain, club.reverbReturn, club.occlusionFilter]) {
        assert.ok(downstream(node).has(club.audioCompressor));
    }
    // The compressor feeds the voice-duck gain, then the master gain. The duck sits after the analyser tap, so the
    // light show still hears the whole track while people talk.
    assert.ok(connected(club.audioCompressor, club.voiceDuckGain));
    assert.ok(connected(club.voiceDuckGain, club.audioMasterGain));
    assert.ok(!downstream(club.voiceDuckGain).has(club.audioAnalyser));
    assert.ok(connected(club.audioMasterGain, ctx.destination));
    assert.ok(downstream(club.audioSource).has(club.roomConvolver));
    assert.ok(started.has(club.djFxFlangerLfo));

    club._djEffects.lowpass = 1;
    club._djEffects.highpass = 1;
    club._djEffects.echo = 1;
    club._djEffects.flanger = 1;
    club._djEffects.reverb = 1;
    club._djEffects.channel = 0;
    club._writeDJEffects();
    assert.equal(club.djFxLowpass.frequency.value, 250);
    assert.equal(club.djFxHighpass.frequency.value, 4000);
    assert.equal(club.djFxChannel.gain.value, 0);
    club._djEffects.channel = 0.5;
    club._writeDJEffects(0);
    assert.equal(club.djFxChannel.gain.value, 0.25, 'the crossfader has an audio taper: half-way is -12 dB, not -6');

    // The second bank: every effect is a wet send into the mix (the gater is the series stage), silent until turned up,
    // and all of it sits after the analyser tap like the rest.
    const extra = club.djFxExtra;
    club.guardHostControl = () => true;
    assert.ok(extra, 'the phaser, sweep and gater exist');
    assert.equal(extra.distortionWet, undefined, 'distortion and the bit crusher are gone');
    for (const wet of [extra.phaserWet, extra.sweepWet]) {
        assert.equal(wet.gain.value, 0 * wet.gain.value, 'a wet send starts silent');
        assert.ok(downstream(wet).has(club.djFxOutput), 'a wet send reaches the effects output');
    }
    assert.ok(connected(club.djFxHighpass, club.djFxGate) && downstream(club.djFxGate).has(extra.phaserWet), 'the sends listen after the gater');
    assert.ok(started.has(extra.gaterLfo));
    assert.ok(!downstream(club.djFxInput).has(club.audioAnalyser));
    club.resetDJEffects();
    for (const name of ['phaser', 'sweep', 'gater']) {
        assert.equal(club._djEffects[name], 0);
    }
    assert.equal(extra.phaserWet.gain.value, 0);
    assert.equal(club.djFxGate.gain.value, 1, 'with the gater off the gate is wide open');
    assert.equal(extra.gaterDepth.gain.value, 0);
    club.setDJEffect('gater', 1);
    assert.equal(club.djFxGate.gain.value, 0.5);
    assert.equal(extra.gaterDepth.gain.value, 0.5, 'a full gater swings the gate between silence and open');
    club.vjBPM = 120;
    club._syncGaterRate();
    assert.equal(extra.gaterLfo.frequency.value, 4, 'the gater chops in eighth notes of the track tempo: 120 BPM is 4 Hz');
    club.setDJEffect('sweep', 1);
    assert.equal(extra.sweepFilter.frequency.value, 10000);
    assert.ok(extra.sweepWet.gain.value > 0.4);
    club.setDJEffect('phaser', 1);
    assert.ok(extra.phaserWet.gain.value > 0.8);
    const hostEffects = club.djEffectsSnapshot();
    club._networkMusic = {};
    club._writeDJEffects(0);
    assert.equal(club.djFxLowpass.frequency.value, 20000);
    assert.equal(club.djFxHighpass.frequency.value, 20);
    assert.equal(club.djFxEchoWet.gain.value, 0);
    assert.equal(club.djFxFlangerWet.gain.value, 0);
    assert.equal(club.djFxReverb.gain.value, 0);
    assert.equal(club.djFxChannel.gain.value, 1);
    assert.equal(extra.phaserWet.gain.value, 0);
    assert.equal(extra.sweepWet.gain.value, 0, 'a processed broadcast must not add a second noise sweep');
    assert.equal(extra.gaterDepth.gain.value, 0);
    assert.equal(club.djFxGate.gain.value, 1);
    assert.deepEqual(club.djEffectsSnapshot(), hostEffects, 'readouts retain the host controls without applying them twice');
    club._applySharedDJEffects({ lowpass: 0.75, echo: 0.5, channel: 0.2, sweep: 0.6 });
    assert.equal(club._djEffects.channel, 0.2);
    assert.equal(club.djFxChannel.gain.value, 1, 'further remote snapshots cannot attenuate an already processed broadcast twice');
    club._networkMusic = null;
    club._writeDJEffects(0);
    assert.equal(club.djFxChannel.gain.value, 0.2 * 0.2, 'switching back to a URL reapplies the controls once');
    assert.equal(club.djFxEchoWet.gain.value, 0.5 * 0.65);
    club._applySharedDJEffects({ lowpass: 9, highpass: -5, echo: '1', channel: NaN, arbitrary: 1 });
    assert.equal(club._djEffects.lowpass, 1);
    assert.equal(club._djEffects.highpass, 0);
    assert.equal(club._djEffects.echo, 0.5);
    assert.equal(club._djEffects.channel, 0.2);
    assert.equal(Object.hasOwn(club._djEffects, 'arbitrary'), false);
    club.resetDJEffects();
    assert.equal(JSON.stringify(club._djEffects), JSON.stringify({
        lowpass: 0, highpass: 0, echo: 0, flanger: 0, reverb: 0, phaser: 0, sweep: 0, gater: 0, channel: 1
    }));
    assert.equal(club.djFxChannel.gain.value, 1);

    // The crowd bed runs, spatialised, into the same bus.
    assert.ok(started.has(club.crowdAmbienceSource));
    assert.equal(club.crowdAmbiencePanner.panningModel, 'HRTF');
    assert.ok(downstream(club.crowdAmbienceSource).has(ctx.destination));

    // createMediaElementSource throws if called twice for one element.
    const source = club.audioSource;
    club._connectAudioSourceOnce();
    assert.equal(club.audioSource, source);

    // A later play request (a user gesture) must resume a context the browser
    // suspended, even though the media source already exists.
    let resumed = 0;
    ctx.state = 'suspended';
    ctx.resume = () => { resumed++; ctx.state = 'running'; return Promise.resolve(); };
    club._connectAudioSourceOnce();
    assert.equal(resumed, 1, 'a suspended AudioContext was never resumed by Play');
    assert.equal(club.audioSource, source);
});

test('the Web Audio listener follows the camera and leaving the room occludes the PA', () => {
    const { club } = createAudioHarness();
    club._connectAudioSourceOnce();
    const ctx = club.audioContext;
    const camera = {
        globalPosition: { x: 1, y: 1.7, z: -10 },
        getForwardRay: () => ({ direction: { x: 0, y: 0, z: -1 } }),
        upVector: { x: 0, y: 1, z: 0 }
    };
    club.scene = { activeCamera: camera };
    club._audioFrameData = { average: 0 };
    club.updateSpatialAudioListener();
    assert.equal(ctx.listener.positionX.value, -1, 'X is mirrored into right-handed Web Audio space');
    assert.equal(ctx.listener.positionZ.value, -10);
    assert.equal(ctx.listener.forwardZ.value, -1);
    const insideCutoff = club.occlusionFilter.frequency.value;

    camera.globalPosition = { x: 0, y: 1.7, z: -1 };
    club.updateSpatialAudioListener();
    assert.ok(club.occlusionFilter.frequency.value < insideCutoff, 'the corridor must muffle the PA');
    assert.ok(club.audioMasterGain.gain.value < 1.15);
    assert.ok(club.reverbSend.gain.value > 0.08);
});

test('crowd ambience keeps a persisted user level separate from room ducking', () => {
    const store = new Map([['vrclub.crowdAmbience', '0']]);
    const { club } = createAudioHarness({
        localStorage: {
            getItem: key => (store.has(key) ? store.get(key) : null),
            setItem: (key, value) => store.set(key, value)
        }
    });
    club._connectAudioSourceOnce();
    assert.equal(club.crowdAmbienceUserGain.gain.value, 0, 'stored ambience level was not applied to the user gain');

    club.setCrowdAmbienceLevel(0.35);
    assert.equal(store.get('vrclub.crowdAmbience'), '0.35');

    club.scene = {
        activeCamera: {
            globalPosition: { x: 0, y: 1.7, z: -1 },
            getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }),
            upVector: { x: 0, y: 1, z: 0 }
        }
    };
    club._audioFrameData.average = 0.2;
    club.updateSpatialAudioListener();

    assert.ok(club.crowdAmbienceGain.gain.value < 0.085, 'the crowd bed did not duck under the music');
    assert.equal(club.crowdAmbienceUserGain.gain.value, 0.35, 'room acoustics overwrote the user ambience level');
});

test('silent analyser warnings are elapsed-time based, mute-aware and phrased as a heuristic', () => {
    const makeClub = () => {
        let now = 0;
        const warnings = [];
        const { club } = createAudioHarness({
            performance: { now: () => now },
            log: { info() {}, warn(message) { warnings.push(message); } }
        });
        club._connectAudioSourceOnce();
        Object.assign(club.audioElement, { paused: false, ended: false, currentTime: 3, volume: 1, muted: false });
        club.showErrorMessage = message => { club.lastError = message; };
        club.audioAnalyser.getByteFrequencyData = array => array.fill(0);
        const run = (hz, seconds) => {
            const frames = Math.ceil(hz * seconds);
            for (let i = 0; i < frames; i++) {
                now += 1000 / hz;
                club.getAudioData();
            }
        };
        return { club, warnings, run, setNow: value => { now = value; } };
    };

    const silent = makeClub();
    silent.run(120, 2.9);
    assert.equal(silent.club.lastError, undefined, 'the warning fired before 3 seconds had elapsed');
    silent.run(45, 0.2);
    assert.match(silent.club.lastError, /silent so far/i);
    assert.match(silent.club.lastError, /possible cause is a stream server CORS restriction/i);
    assert.doesNotMatch(silent.club.lastError, /does not send an Access-Control-Allow-Origin header/i);
    assert.match(silent.warnings[0], /may be blocked from analysis by CORS/i);

    const muted = makeClub();
    muted.club.audioElement.volume = 0;
    muted.run(60, 6.5);
    assert.equal(muted.club.lastError, undefined, 'muted playback must not raise a CORS warning');

    const recovered = makeClub();
    recovered.club.audioAnalyser.getByteFrequencyData = array => { array.fill(0); array[0] = 32; };
    recovered.run(60, 0.1);
    recovered.club.audioAnalyser.getByteFrequencyData = array => array.fill(0);
    recovered.run(60, 5.5);
    assert.equal(recovered.club.lastError, undefined, 'recent real analyser activity should defer the warning');
    recovered.run(60, 0.7);
    assert.match(recovered.club.lastError, /silent so far/i, 'a long silent window after real audio should still warn once');
});

// A source must be heard on the side it appears on screen. Babylon is left-handed
// (screen-right = up x forward) and Web Audio is right-handed (ear-right = forward x up);
// this was shipped mirrored, so the left PA played in the right ear.
test('every sound source is heard on the side it appears on screen', () => {
    const { club, positions } = createAudioHarness();
    club._connectAudioSourceOnce();
    const ctx = club.audioContext;
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

    const listenerAt = { x: 0, y: 1.7, z: -12 };
    for (const yaw of [0, 40, 90, 180, 250, 330].map(d => d * Math.PI / 180)) {
        const forward = [Math.sin(yaw), 0, Math.cos(yaw)];
        club.scene = {
            activeCamera: {
                globalPosition: listenerAt,
                getForwardRay: () => ({ direction: { x: forward[0], y: 0, z: forward[2] } }),
                upVector: { x: 0, y: 1, z: 0 }
            }
        };
        club._audioFrameData = { average: 0 };
        club.updateSpatialAudioListener();
        const L = ctx.listener;
        const audioForward = [L.forwardX.value, L.forwardY.value, L.forwardZ.value];
        const audioUp = [L.upX.value, L.upY.value, L.upZ.value];
        const audioRight = cross(audioForward, audioUp);
        const screenRight = cross([0, 1, 0], forward);

        for (const [side, panner] of [['left PA', club.pannerLeft], ['right PA', club.pannerRight]]) {
            const source = positions.paSpeakers[side.startsWith('left') ? 'left' : 'right'];
            const toSource = sub([source.x, source.y, source.z], [listenerAt.x, listenerAt.y, listenerAt.z]);
            const onScreen = Math.sign(dot(toSource, screenRight));
            const heard = Math.sign(dot(sub(
                [panner.positionX.value, panner.positionY.value, panner.positionZ.value],
                [L.positionX.value, L.positionY.value, L.positionZ.value]), audioRight));
            if (Math.abs(dot(toSource, screenRight)) > 0.5) {
                assert.equal(heard, onScreen, `${side} at yaw ${Math.round(yaw * 180 / Math.PI)} is on the wrong side`);
            }
        }
    }
});

test('the listener tilts with the head instead of staying upright', () => {
    const { club } = createAudioHarness();
    club._connectAudioSourceOnce();
    const ctx = club.audioContext;
    // A head rolled 30 degrees about its forward (z) axis: +Y maps to (sin30, cos30, 0), i.e.
    // tilts towards Babylon +X (row-vector convention, so +Y is row 1).
    const roll = 30 * Math.PI / 180;
    const matrix = [
        Math.cos(roll), -Math.sin(roll), 0, 0,
        Math.sin(roll), Math.cos(roll), 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
    ];
    club.scene = {
        activeCamera: {
            globalPosition: { x: 0, y: 1.7, z: -12 },
            getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }),
            getWorldMatrix: () => matrix,
            upVector: { x: 0, y: 1, z: 0 }
        }
    };
    club._audioFrameData = { average: 0 };
    club.updateSpatialAudioListener();
    // The matrix tilts +Y towards Babylon +X; Web Audio sees that mirrored.
    assert.ok(Math.abs(ctx.listener.upX.value - -Math.sin(roll)) < 1e-9, `upX ${ctx.listener.upX.value}`);
    assert.ok(Math.abs(ctx.listener.upY.value - Math.cos(roll)) < 1e-9);
});

test('disposing the club releases VR access, stops every audio source and closes the AudioContext', () => {
    const { club, started } = createAudioHarness();
    club.audioElement = { src: 'blob:x', pause() { this.paused = true; }, removeAttribute() {}, load() {} };
    let vrClickRemoved = false;
    club._vrButtonEl = {
        removeEventListener(type, handler) {
            vrClickRemoved = type === 'click' && handler === club._onVRButtonClick;
        }
    };
    club._onVRButtonClick = () => {};
    club._connectAudioSourceOnce();
    const ctx = club.audioContext;
    assert.ok(started.size >= 5, 'the crowd ambience, flanger, gater, phaser and noise sweep should be running');

    const clearedTimers = [];
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        VRClubCore: class {}, log: { info() {}, warn() {} }, URL: { revokeObjectURL() {} },
        document: { removeEventListener() {} }, clearTimeout: timer => clearedTimers.push(timer)
    });
    const xrStates = [];
    club._cancelDevSeatWait = () => {};
    club._wardrobeCleanupTimer = 42;
    window.VRPayment = { onXRStateChange: active => xrStates.push(active) };
    window.VRClubLifecycle.prototype.dispose.call(club);
    window.VRClubLifecycle.prototype.dispose.call(club);
    assert.deepEqual(xrStates, [false], 'teardown must stop lease renewal exactly once');
    assert.deepEqual(clearedTimers, [42], 'teardown must cancel wardrobe cleanup exactly once');
    assert.equal(started.size, 0, 'an audio source or DJ-effect oscillator is still running after dispose');
    assert.equal(ctx.state, 'closed');
    assert.equal(club.audioContext, null);
    assert.equal(club.audioSource, null);
    assert.equal(vrClickRemoved, true);
    assert.equal(club._onVRButtonClick, null);
});
test('ModelLoader keeps noninteractive equipment out of XR pointer picking', async () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON, CLUB_POSITIONS: { paSpeakers: { left: { x: -1, y: 5, z: -2 }, right: { x: 1, y: 5, z: -2 } } },
        navigator: { userAgent: '' }, AbortController,
        IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const configs = Object.create(window.ModelLoader.prototype).getModelConfigs();
    for (const key of ['dj_console', 'pa_speaker_left', 'pa_speaker_right', 'bass_bin_left', 'bass_bin_right']) {
        assert.equal(configs[key].pickable, false, `${key} should not participate in controller ray picks`);
    }

    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    try {
        const loader = Object.create(window.ModelLoader.prototype);
        Object.assign(loader, {
            scene, maxLights: 3, loadedModels: {},
            log: { info() {}, warn() {} },
            _enforceSceneLightBudget() {}
        });
        const configure = async (name, pickable) => {
            const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
            const result = {
                meshes: [mesh],
                addAllToScene() {},
                removeAllFromScene() {},
                dispose() {}
            };
            const config = {
                name,
                position: BABYLON.Vector3.Zero(),
                rotation: BABYLON.Vector3.Zero(),
                scale: BABYLON.Vector3.One(),
                ...(pickable === undefined ? {} : { pickable })
            };
            await loader._configureLoadedModel(name, config, result);
            return mesh;
        };
        assert.equal((await configure('noninteractive', false)).isPickable, false);
        assert.equal((await configure('default-pickable')).isPickable, true, 'unspecified model behavior stays unchanged');
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('ModelLoader registers accent lights with LightFactory and never paints speakers magenta', async () => {
    const BABYLON = makeBabylonStub();
    const textures = [];
    BABYLON.Texture = class {
        constructor(url, scene, noMipmap, invertY, sampling, onLoad, onError) {
            Object.assign(this, { url, invertY, onLoad, onError });
            textures.push(this);
        }
    };
    BABYLON.Texture.TRILINEAR_SAMPLINGMODE = 3;
    BABYLON.PBRMetallicRoughnessMaterial = class { constructor(name) { this.name = name; } };
    BABYLON.PBRBaseMaterial = { PBRMATERIAL_OPAQUE: 0 };
    BABYLON.PointLight = class { constructor() { assert.fail('accent lights must go through LightFactory'); } };
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON, navigator: { userAgent: '' }, AbortController,
        IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });

    const created = [];
    const lightFactory = { createPointLight: (name, position, config) => { created.push({ name, config }); return { name }; } };
    const requested = [];
    const textureLoader = {
        loadOrDownloadTexture: (url) => {
            requested.push(url);
            return url.includes('albedo') ? Promise.reject(new Error('404')) : Promise.resolve(`blob:${url}`);
        }
    };
    const warnings = [];
    const loader = Object.create(window.ModelLoader.prototype);
    Object.assign(loader, {
        scene: {}, maxLights: 3, loadedModels: {}, lightFactory, textureLoader,
        log: { info() {}, warn: (...a) => warnings.push(a.join(' ')) }
    });

    const light = loader._createAccentLight('djConsoleLight', new BABYLON.Vector3(), { intensity: 2, range: 8, group: 'dj' });
    assert.equal(light.name, 'djConsoleLight');
    assert.equal(JSON.stringify(created[0].config), JSON.stringify({ intensity: 2, range: 8, diffuse: [1, 1, 1], group: 'dj' }));

    const mesh = { name: 'speaker_body' };
    loader.applyPASpeakerTextures(mesh, './tex/');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requested.length, 3, 'the original albedo, normal and packed ORM go through TextureLoader');
    assert.ok(requested.some(url => url.endsWith('_orm.jpg')));
    assert.ok(textures.every(t => t.url.startsWith('blob:')), 'textures bind the cached object URL');
    assert.ok(textures.every(t => t.invertY === false), 'recovered images retain their glTF orientation');
    assert.equal(mesh.material.metallic, 1);
    assert.equal(mesh.material.roughness, 1);
    assert.equal(mesh.material.invertNormalMapX, true);
    assert.equal(mesh.material.invertNormalMapY, false);
    assert.equal(mesh.material.normalTexture.gammaSpace, false);
    assert.equal(mesh.material.metallicRoughnessTexture.gammaSpace, false);
    assert.equal(mesh.material.occlusionTexture, mesh.material.metallicRoughnessTexture);
    const secondMesh = { name: 'second_speaker' };
    loader.applyPASpeakerTextures(secondMesh, './tex/');
    assert.equal(secondMesh.material, mesh.material);
    assert.equal(requested.length, 3, 'both cabinets share the same material and maps');
    const base = mesh.material.baseColor;
    assert.ok(!(base.r === 1 && base.g === 0 && base.b === 1), 'no magenta debug colour');
    assert.ok(base.r < 0.1 && base.g < 0.1 && base.b < 0.1);
    assert.equal(warnings.filter(w => w.includes('untextured fallback')).length, 1);

    assert.equal(loader._modelUnavailable('dj_console', { name: 'DJ console' }), null);
    assert.equal(loader.loadedModels.dj_console, undefined, 'an unavailable model is not recorded as loaded');
});

test('ModelLoader keeps the glTF handedness conversion instead of hand-written mirror signs', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON, navigator: { userAgent: '' }, AbortController,
        IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const ML = window.ModelLoader;
    // What Babylon's glTF loader writes on __root__ in a left-handed scene.
    const loaderRoot = {
        parent: null,
        computeWorldMatrix: () => BABYLON.Matrix.Compose(
            new BABYLON.Vector3(1, 1, -1), new BABYLON.Quaternion(0, 1, 0, 0), BABYLON.Vector3.Zero())
    };
    assert.deepEqual({ ...ML._rootHandedness(loaderRoot) }, { x: -1, y: 1, z: 1 });
    const plain = { parent: null, computeWorldMatrix: () => BABYLON.Matrix.Identity() };
    assert.deepEqual({ ...ML._rootHandedness(plain) }, { x: 1, y: 1, z: 1 });
    const rotated = { parent: null, computeWorldMatrix: () => BABYLON.Matrix.RotationY(0.3) };
    assert.deepEqual({ ...ML._rootHandedness(rotated) }, { x: 1, y: 1, z: 1 }, 'non-axis-aligned roots are not guessed at');

    // The sign workaround is gone from every model config.
    const source = readFileSync(join(ROOT, 'js/modelLoader.js'), 'utf8');
    assert.ok(!/scale:\s*new BABYLON\.Vector3\(\s*-1/.test(source), 'no hand-written mirror signs in model configs');
});

test('equipment accent priorities only reorder the imported meshes they can light', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON, navigator: { userAgent: '' }, AbortController,
        IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const loader = Object.create(window.ModelLoader.prototype);
    loader.scene = new BABYLON.Scene(new BABYLON.NullEngine());

    const room = BABYLON.MeshBuilder.CreateBox('room', { size: 1 }, loader.scene);
    const consoleMesh = BABYLON.MeshBuilder.CreateBox('console', { size: 1 }, loader.scene);
    room.material = new BABYLON.PBRMetallicRoughnessMaterial('roomMat', loader.scene);
    consoleMesh.material = new BABYLON.PBRMetallicRoughnessMaterial('consoleMat', loader.scene);

    new BABYLON.HemisphericLight('ambient', new BABYLON.Vector3(0, 1, 0), loader.scene);
    for (let i = 0; i < 4; i++) {
        new BABYLON.SpotLight(`spot${i}`,
            new BABYLON.Vector3(0, 8, -12),
            new BABYLON.Vector3(0, -1, 0),
            Math.PI / 3,
            2,
            loader.scene);
    }

    const accent = window.ModelLoader.prototype._createAccentLight.call(
        loader,
        'djConsoleLight',
        new BABYLON.Vector3(0, 2, -18),
        { intensity: 2, range: 8, group: 'dj' }
    );
    accent.renderPriority = 1;
    accent.includedOnlyMeshes = [consoleMesh];

    consoleMesh._resyncLightSources();
    room._resyncLightSources();

    assert.equal(loader.scene.requireLightSorting, true, 'accent priority did not enable Babylon light sorting');
    assert.deepEqual(
        room._lightSources.map(light => light.name).slice(0, 4),
        ['ambient', 'spot0', 'spot1', 'spot2'],
        'room lighting order changed after adding the console accent'
    );
    assert.deepEqual(
        consoleMesh._lightSources.map(light => light.name).slice(0, 5),
        ['djConsoleLight', 'ambient', 'spot0', 'spot1', 'spot2'],
        'console mesh did not receive the accent ahead of the room heads'
    );
    assert.deepEqual(
        consoleMesh._lightSources.map(light => light.name).slice(0, 3),
        ['djConsoleLight', 'ambient', 'spot0'],
        'the 3-light budget would still starve the console accent'
    );
    assert.deepEqual(
        consoleMesh._lightSources.map(light => light.name).slice(0, 4),
        ['djConsoleLight', 'ambient', 'spot0', 'spot1'],
        'the 4-light budget would still starve the console accent'
    );
});

// ---------------------------------------------------------------------------
// Show / VJ directors
// ---------------------------------------------------------------------------

test('aesthetic show holds single colours, long phrases and one-beat row sequences without altering NOCTURNE', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { window } = loadClassic('js/showDirector.js');
    const club = { vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const show = new window.ShowDirector(club);
    const original = JSON.stringify(show.movements);
    show.setProgram('aesthetic');
    assert.equal(show.program, 'aesthetic');
    for (const movement of Object.values(show.movements)) {
        for (const cue of movement.cues) {
            const look = show.looks[cue.look];
            assert.ok(cue.bars >= 8);
            assert.equal(look.colorLock, true);
            assert.equal(look.ledHarmony, 'match');
            assert.ok(Number.isFinite(look.hue));
            if (look.strobesActive) assert.equal(look.strobeSync, 'bar');
        }
    }
    assert.equal(show.looks.aestheticRows.spotSequence, 2);
    assert.equal(show.looks.aestheticFill.spotSequence, 4);
    assert.equal(show.looks.aestheticRows.spotSequenceRate, 1);
    assert.equal(show.looks.aestheticFill.spotSequenceRate, 1);
    for (const movement of Object.values(show.movements)) {
        for (const cue of movement.cues) {
            const look = show.looks[cue.look];
            if (look.lightsActive) assert.ok([1, 2].includes(look.spotlightPattern), `${cue.look} left downlight/mirror sweep`);
        }
    }
    for (const name of ['aestheticSweepRows', 'aestheticSweepFill']) {
        assert.equal(show.looks[name].spotlightPattern, 2);
        assert.equal(show.looks[name].spotSequenceRate, 1);
        assert.ok(Object.values(show.movements).some(movement => movement.cues.some(cue => cue.look === name)));
    }
    assert.notEqual(show.looks.aestheticSweepRows.spotlightSpeed, show.looks.aestheticSweepFill.spotlightSpeed);
    assert.ok(show.looks.aestheticFill.spotPrismActive && show.looks.aestheticSweepRows.spotPrismActive);
    assert.equal(show.looks.aestheticRows.ledPattern, 19);
    assert.equal(show.looks.aestheticStill.ledPattern, 5);
    show._applyLook(show.looks.aestheticSheet);
    assert.equal(club.fogImmersion, 1);
    show._applyLook(show.looks.aestheticRows);
    assert.equal(club.fogImmersion, 0);
    club.photosensitiveSafeMode = true;
    show._applyLook(show.looks.aestheticPeak);
    assert.equal(club.strobesActive, false);
    show.setFollower(true);
    assert.equal(show.applyRemote(sanitizeShow({ m: 'show', mv: 'pulse', cue: 1, cb: 0, bib: 0,
        fx: { showProgram: 'aesthetic' } })), true);
    assert.equal(show._cue.look, 'aestheticFill');
    show.setProgram('nocturne');
    assert.equal(JSON.stringify(show.movements), original);
    assert.equal(club.fogImmersion, 0);
});

test('Gashouder defaults to its arena-scale looks and synchronizes to followers', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const ShowDirector = loadClassic('js/showDirector.js').window.ShowDirector;
    const club = {
        venueId: 'gashouder',
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous', setMasterHue() {}, setLedHarmony() {} }
    };
    const show = new ShowDirector(club);

    assert.equal(show.program, 'gashouder');
    assert.equal(show._cue.look, 'gashouderReveal');
    for (const movement of Object.values(show.movements)) {
        for (const cue of movement.cues) {
            assert.ok(show.looks[cue.look], `${cue.look} is a defined Gashouder look`);
            assert.ok(cue.bars >= 8, `${cue.look} lasts long enough to read across the hall`);
        }
    }
    assert.equal(show.looks.gashouderPeak.strobesActive, false, 'only the confirmed release arms the strobe bank');
    assert.equal(show.looks.gashouderPeak.ledWallActive, true);
    club.photosensitiveSafeMode = true;
    show._applyLook(show.looks.gashouderPeak);
    assert.equal(club.strobesActive, false);

    const follower = new ShowDirector({
        venueId: 'gashouder',
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous', setMasterHue() {}, setLedHarmony() {} }
    });
    follower.setFollower(true);
    const frame = sanitizeShow({
        m: 'show', mv: 'ignition', cue: 0, cb: 0, bib: 0,
        fx: { showProgram: 'gashouder' }
    });
    assert.equal(frame.fx.showProgram, 'gashouder');
    assert.equal(follower.applyRemote(frame, true), true);
    assert.equal(follower.program, 'gashouder');
    assert.equal(follower._cue.look, 'gashouderAfterburn');
});

test('Gashouder offers one show while the other venue retains its show styles', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const cycle = venue => Object.assign(Object.create(window.VRClubUI.prototype), {
        venueId: venue,
        showDirector: { program: venue === 'gashouder' ? 'gashouder' : 'nocturne',
            setProgram(program) { this.program = program; } },
        guardHostControl: () => true,
        resumeAutoShow() {}
    });
    const gashouder = cycle('gashouder');
    const moods = club => Array.from(club._vrQuickMenuPageDefinitions('show')
        .filter(button => button.action === 'showMood'), button => button.value);
    assert.deepEqual(moods(gashouder), ['gashouder']);
    assert.equal(gashouder.cycleShowProgram(), false);
    assert.equal(gashouder.showDirector.program, 'gashouder');
    assert.equal(gashouder.aestheticControlValue('cycleShowProgram'), 'GASHOUDER');

    const nocturne = cycle('nocturne');
    assert.deepEqual(moods(nocturne), ['nocturne', 'aesthetic']);
    assert.equal(nocturne.cycleShowProgram(), true);
    assert.equal(nocturne.showDirector.program, 'aesthetic');
    assert.equal(nocturne.cycleShowProgram(), true);
    assert.equal(nocturne.showDirector.program, 'nocturne');
});

test('Immersion builds through haze to a beat-synced strobe peak and respects comfort and ownership', () => {
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const club = { venueId: 'gashouder', audioElement: { src: 'first', paused: false },
        vjDirector: { setMasterHue() {}, showMasterIntensity: 1 } };
    const show = new ShowDirector(club);
    show.setProgram('monolith');
    assert.equal(club.ledWallActive, false);
    assert.equal(club.lightsActive, false);
    assert.ok(show.immersionLook.roofLevel > 0.6);
    show.triggerShowDrop();
    assert.equal(show.immersionGatherGroups, 2);
    show._barCounter += 3;
    show._onBar();
    assert.equal(show.immersionGatherGroups, 5);
    show._barCounter++;
    show._onBar();
    assert.equal(show._cue.look, 'monolithBloom');
    assert.ok(club.fogImmersion > 0.5);
    show._barCounter += 8;
    show._onBar();
    assert.equal(show._cue.look, 'monolithSuspended');
    assert.equal(club.strobesActive, true);
    assert.equal(club.strobeSync, 'beat');
    assert.equal(club.strobePattern, 'sides');
    assert.equal(club.spotStrobeActive, false);
    assert.equal(show.suspendedMotion(true), 0);
    show._beatInBar = 1;
    assert.equal(show.suspendedMotion(true), 1);
    assert.equal(show.suspendedMotion(false), 0);
    club.photosensitiveSafeMode = true;
    show.onPhotosensitiveModeChanged();
    assert.equal(club.strobesActive, false);
    assert.equal(show.suspendedMotion(true), 0);
    club.photosensitiveSafeMode = false;
    show.onPhotosensitiveModeChanged();
    assert.equal(club.strobesActive, true);
    for (const [object, key, value] of [[club, 'photosensitiveSafeMode', true],
        [club, 'vjManualMode', true], [club.audioElement, 'seeking', true],
        [club.audioElement, 'paused', true], [club.audioElement, 'src', 'next'],
        [club.vjDirector, 'showMasterIntensity', 0]]) {
        const old = object[key];
        object[key] = value;
        assert.equal(show.suspendedMotion(true), 0, key);
        object[key] = old;
    }
    show.holdLook({ mode: 'keep' });
    assert.equal(show.suspendedMotion(true), 0);
    show.releaseHold();
    show._barCounter += 2;
    show._onBar();
    assert.equal(show.suspendedMotion(true), 0);
    assert.equal(club.laserSheetActive, true);
    show.setProgram('gashouder');
    assert.equal(show.immersionLook, undefined);
});

test('Immersion peak renders alternating governed strobe bursts and clears them for safety, blackout and cue exit', () => {
    const BABYLON = makeBabylonStub();
    let clock = 100000;
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const Finish = loadClassic('js/club/09-animation-finish.js', {
        BABYLON, VRClubAnimationFixtures: class {}, performance: { now: () => clock }
    }).window.VRClubAnimationFinish;
    const Core = loadClassic('js/club/01-core.js').window.VRClubCore;
    const club = Object.create(Finish.prototype);
    Object.assign(club, {
        venueId: 'gashouder', audioElement: { src: 'first', paused: false },
        masterIntensity: 1, cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
        strobes: Array.from({ length: 12 }, () => ({
            material: { emissiveColor: new BABYLON.Color3() }, flashDuration: 0, currentIntensity: 0
        })),
        strobeFlashLight: { intensity: 0 },
        vjDirector: { beatNumber: 0, bpm: 120, lastBeatAt: clock, setMasterHue() {}, showMasterIntensity: 1 },
        _tryClubFlash: Core.prototype._tryClubFlash
    });
    const show = club.showDirector = new ShowDirector(club);
    show.setProgram('monolith');
    show.forceMovement('ignition');
    show._applyCue(show.movements.ignition.cues[1]);
    const frame = () => club.updateStrobes({ time: clock / 1000, dt: 0.01, audio: { bass: 0 } });
    const lit = () => club.strobes.flatMap((s, i) => s.material.emissiveColor.r > 0 ? [i] : []);
    frame();
    const times = [];
    for (let beat = 1; beat <= 4; beat++) {
        for (let i = 0; i < 50; i++) {
            clock += 10;
            if (i === 49) {
                club.vjDirector.beatNumber = beat;
                club.vjDirector.lastBeatAt = clock;
            }
            frame();
        }
        times.push(club.flashGovernor.lastFlashAt);
        assert.deepEqual(lit(), Array.from({ length: 6 }, (_, i) => i * 2 + (beat - 1) % 2));
    }
    assert.ok(times.every((t, i) => !i || t - times[i - 1] >= 0.34));
    club.photosensitiveSafeMode = true;
    show.onPhotosensitiveModeChanged();
    clock += 10;
    frame();
    assert.deepEqual(lit(), []);
    assert.ok(club.strobes.every(s => s.flashDuration === 0));
    club.photosensitiveSafeMode = false;
    show.onPhotosensitiveModeChanged();
    club.masterIntensity = 0;
    clock += 500;
    club.vjDirector.beatNumber++;
    club.vjDirector.lastBeatAt = clock;
    frame();
    assert.deepEqual(lit(), []);
    assert.equal(club.flashGovernor.count, 4);
    club.masterIntensity = 1;
    show._applyCue(show.movements.ignition.cues[2]);
    clock += 500;
    club.vjDirector.beatNumber++;
    club.vjDirector.lastBeatAt = clock;
    frame();
    assert.deepEqual(lit(), []);
    assert.equal(club.flashGovernor.count, 4);
});

test('Immersion floor clips ease back toward the nearest beat without a phase seek', () => {
    const { CrowdDance } = loadClassic('js/crowdDance.js').window;
    const dance = new CrowdDance(() => 0.5);
    const dancer = dance.createDancer(['Groove_Bounce']);
    Object.assign(dancer, { move: 'Groove_Bounce', lag: 0, hadBeat: true, half: true, lastBar: 0, barsLeft: 8 });
    const music = { beatPresent: true, bpm: 120, beat: 2, energy: 0.3 };
    const decision = {};
    dance.step(dancer, music, 0.2, decision, 1);
    assert.ok(decision.speed < 0.17 && decision.speed > 0.15);
    assert.equal(decision.snap || decision.switched, false);
    const meta = CrowdDance.MOVES.Groove_Bounce;
    let phase = (meta.anchor + music.beat / 2 + 0.49) / meta.beats;
    for (let i = 0; i < 180; i++) {
        dance.step(dancer, music, phase, decision);
        assert.equal(decision.snap || decision.switched, false);
        phase = CrowdDance.wrap01(phase + decision.speed / (30 * meta.beats));
        music.beat += 1 / 30;
    }
    assert.ok(Math.abs(decision.speed - 0.5) < 0.03);
});

test('aesthetic smoke passages keep fixtures powered and replace automatic blackouts without changing NOCTURNE', () => {
    const ShowDirector = loadClassic('js/showDirector.js').window.ShowDirector;
    for (const safe of [false, true]) {
        const club = { vjManualMode: false, photosensitiveSafeMode: safe,
            vjDirector: { beatEnvelope: 0, showMasterIntensity: 1 } };
        const show = new ShowDirector(club);
        show.setProgram('aesthetic');
        for (const name of ['aestheticSheet', 'aestheticPeak', 'silence', 'bdFall']) {
            show._applyCue({ look: name, bars: 8, punchIn: true });
            assert.equal(club.smokeActive, true);
            assert.equal(club.fogBurstMode, 'auto');
            assert.equal(club.fogImmersion, 1);
            assert.equal(club.lightsActive, true);
            assert.equal(show._blackoutBeats, 0);
            for (let frame = 0; frame < 120; frame++) show._applyContinuous(club.vjDirector, { hasAudio: true, low: 0.5 });
            assert.ok(club.masterIntensity > 0.6, `${name} dims the rig rather than filling the air`);
            if (safe) assert.equal(club.strobesActive, false);
        }
        show._beginSetPiece('cutToBlack', 'afterglow');
        assert.equal(show._setPiece.title, 'SMOKE FILL');
        assert.equal(show._blackoutBeats, 0);
        const remoteClub = { vjManualMode: false, photosensitiveSafeMode: safe,
            vjDirector: { beatEnvelope: 0, showMasterIntensity: 1 } };
        const follower = new ShowDirector(remoteClub);
        follower.setFollower(true);
        assert.equal(follower.applyRemote({ m: 'show', ...show.snapshot(),
            fx: { showProgram: 'aesthetic' } }), true);
        assert.equal(follower._setPiece.title, 'SMOKE FILL');
        assert.equal(remoteClub.fogBurstMode, 'auto');
        assert.equal(remoteClub.lightsActive, true);
        assert.equal(follower._blackoutBeats, 0);
        club.vjDirector.showMasterIntensity = 0;
        show._applyContinuous(club.vjDirector, { hasAudio: true, low: 0.5 });
        assert.equal(club.masterIntensity, 0, 'a deliberate master blackout still wins');
        club.vjDirector.showMasterIntensity = 1;
        show._beginSetPiece('countdown', 'ignition');
        show._setPieceBar = 3;
        show._beatInBar = 3;
        assert.ok(show._setPiece.onFrame(show, 0.8) > 0);
        show.setProgram('nocturne');
        show._beginSetPiece('cutToBlack', 'afterglow');
        assert.equal(show._blackoutBeats, 4);
        assert.equal(club.lightsActive, false);
        assert.equal(show._setPiece.onFrame(show, 0.8), 0);
    }
});

test('NOCTURNE blackout returns the mirror and wall after one bar while respecting the show master', () => {
    const ShowDirector = loadClassic('js/showDirector.js').window.ShowDirector;
    const vj = { beatEnvelope: 0, showMasterIntensity: 1, blackoutUntil: 0 };
    const club = { vjManualMode: false, vjDirector: vj };
    const show = new ShowDirector(club);
    show._beginSetPiece('cutToBlack', 'afterglow');
    for (let i = 0; i < 60; i++) show._applyContinuous(vj, { hasAudio: true });
    assert.ok(club.masterIntensity < 1e-12);
    show._setPieceBar = 1;
    show._setPiece.onBar(show, 1);
    for (let i = 0; i < 60; i++) show._applyContinuous(vj, { hasAudio: true });
    assert.equal(club.mirrorBallActive, true);
    assert.equal(club.ledWallActive, true);
    assert.ok(club.masterIntensity > 0.34 && club.masterIntensity <= 0.35);
    const followerClub = { vjManualMode: false, vjDirector: vj };
    const follower = new ShowDirector(followerClub);
    follower.setFollower(true);
    assert.equal(follower.applyRemote({ m: 'show', sp: 'cutToBlack', spb: 1, spt: 'afterglow', bib: 0 }), true);
    for (let i = 0; i < 60; i++) follower._applyContinuous(vj, { hasAudio: true });
    assert.equal(follower._blackoutBeats, 0);
    assert.ok(followerClub.masterIntensity > 0.34);
    vj.showMasterIntensity = 0;
    show._applyContinuous(vj, { hasAudio: true });
    assert.equal(club.masterIntensity, 0);
});

test('dense show smoke is emitted in bounded bursts, accumulates gradually and disperses after the cue', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} }).window.VRClubAnimationCore.prototype;
    const simulate = hz => {
        const club = {
            scene: { fogDensity: 0.028, fogColor: {} }, smokeActive: true, fogIntensity: 2,
            fogImmersion: 1, fogBurstMode: 'auto', lightsActive: true, masterIntensity: 0.75,
            currentSpotColor: { r: 0.2, g: 0.6, b: 1 },
            vrSettings: { desktop: { fogDensity: 0.028 } },
            fogMachines: [0, 1].map(() => ({ emitter: {}, ledMat: {} })),
            cachedColors: {}, spotRigBeat: () => club.beat, _tintClubAir: proto._tintClubAir
        };
        const step = (seconds, burstPhase) => {
            for (let i = 0; i < seconds * hz; i++) {
                club.beat = burstPhase;
                proto.updateFogMachines.call(club, { time: i / hz, dt: 1 / hz });
            }
        };
        step(0.5, 0);
        const early = club.scene.fogDensity;
        assert.ok(early < 0.04, 'whole-room fog appeared instantly');
        step(2, 0);
        assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 600));
        const filled = club._smokeImmersion;
        assert.ok(filled > 0.75);
        assert.ok(club.scene.fogColor.b > 0.1, 'lit smoke must scatter the active beam colour');
        club.masterIntensity = 0;
        proto._tintClubAir.call(club, 1 / hz, 1);
        assert.equal(club.scene.fogColor.b, 0.018, 'smoke must not bypass a deliberate master blackout');
        club.masterIntensity = 0.75;
        club.fogImmersion = 0;
        step(5, 5);
        assert.ok(club._smokeImmersion > filled * 0.7, 'smoke vanished with the cue');
        const nearTransmission = Math.exp(-Math.pow(club.scene.fogDensity * 2, 2));
        const farTransmission = Math.exp(-Math.pow(club.scene.fogDensity * 20, 2));
        assert.ok(nearTransmission > 0.97);
        assert.ok(farTransmission < 0.4, 'smoke must obscure distance, not black out nearby people');
        assert.equal(club.masterIntensity, 0.75);
        club.reducedShowSmoke = true;
        step(10, 0);
        assert.equal(club._smokeImmersion, 0);
        assert.ok(club.scene.fogDensity < 0.029);
        assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 300));
        return filled;
    };
    const reference = simulate(60);
    for (const hz of [30, 72, 90, 120]) assert.ok(Math.abs(simulate(hz) - reference) < 1e-10);
});

test('active fixture colours tint room fog subtly and never tint a deliberate blackout or the exterior', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} })
        .window.VRClubAnimationCore.prototype;
    const renderFog = options => {
        const club = {
            scene: { fogDensity: 0.028, fogColor: { r: 0, g: 0, b: 0 } },
            vrSettings: { desktop: { fogDensity: 0.028 } },
            fogIntensity: 2, smokeActive: true, _smokeLevel: 1, _smokeImmersion: 0,
            masterIntensity: 1, ...options,
            _tintClubAir: proto._tintClubAir
        };
        proto._tintClubAir.call(club, 1 / 60, 0);
        return club.scene.fogColor;
    };

    const led = renderFog({ ledWallActive: true, ledWallLevel: 1, ledShowColor: { r: 0, g: 1, b: 0 } });
    assert.ok(led.g > 0.012 && led.g > led.r, 'the wall hue should reach the room air at low intensity');
    assert.ok(led.g < 0.04, 'the air tint must stay restrained');
    const laser = renderFog({ laserSheetActive: true, _laserColor: () => ({ r: 1, g: 0, b: 0 }) });
    assert.ok(laser.r > 0.015 && laser.r > laser.g, 'a laser-only cue should tint the air');
    assert.deepEqual(renderFog({
        ledWallActive: true, ledWallLevel: 1, ledShowColor: { r: 0, g: 1, b: 0 }, masterIntensity: 0
    }), { r: 0.015, g: 0.012, b: 0.018 }, 'the show master must still produce a true blackout');
    assert.deepEqual(renderFog({
        ledWallActive: true, ledWallLevel: 1, ledShowColor: { r: 0, g: 1, b: 0 }, _exterior: 1
    }), { r: 0.024, g: 0.032, b: 0.07 }, 'the room fixtures must not tint street air');
});

test('Gashouder smoke tint blends active spot colours and plume haze washes beyond the beam core', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} })
        .window.VRClubAnimationCore.prototype;
    const club = {
        venueId: 'gashouder',
        gashouderLighting: {},
        scene: { fogDensity: 0.028, fogColor: { r: 0, g: 0, b: 0 }, getFrameId: () => 1,
            activeCamera: { globalPosition: { x: 0, y: 1.7, z: 8 } } },
        vrSettings: { desktop: { fogDensity: 0.028 } },
        fogIntensity: 2, smokeActive: true, _smokeLevel: 1, _smokeImmersion: 0,
        masterIntensity: 1, lightsActive: true, spotBrightness: 1,
        currentSpotColor: { r: 1, g: 1, b: 1 },
        spotlights: [
            { beamVisible: true, _photoIntensity: 80, _renderColor: { r: 1, g: 0, b: 0 } },
            { beamVisible: true, _photoIntensity: 80, _renderColor: { r: 0, g: 0, b: 1 } },
            { beamVisible: false, _photoIntensity: 80, _renderColor: { r: 0, g: 1, b: 0 } }
        ],
        _tintClubAir: proto._tintClubAir
    };
    proto._tintClubAir.call(club, 1 / 60, 0);
    assert.ok(club.scene.fogColor.r > 0.015 && club.scene.fogColor.b > 0.018);
    assert.ok(Math.abs((club.scene.fogColor.r - 0.015) - (club.scene.fogColor.b - 0.018)) < 1e-9,
        'equal active red and blue heads should contribute equally');
    assert.equal(club.scene.fogColor.g, 0.012, 'a hidden green head must not tint the smoke');

    club._airBeamFrame = -1;
    club.spotlights = [{
        _photoPos: { x: 0, y: 7, z: 0 },
        _photoDir: { x: 0, y: -1, z: 0 },
        _photoIntensity: 40,
        _photoAngle: 0.5,
        _surfaceHit: { centerDistanceToSurface: 7 }
    }];
    club.currentSpotColor = { r: 1, g: 0, b: 0 };
    club._gatherAirBeams = proto._gatherAirBeams;
    club.engine = { getDeltaTime: () => 1000 / 60 };
    const outsideCore = { position: { x: 5, y: 3, z: 0 }, size: 1,
        color: { r: 0.6, g: 0.6, b: 0.7, a: 0.04 } };
    for (let frame = 2; frame < 20; frame++) {
        club.scene.getFrameId = () => frame;
        outsideCore.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.04 };
        proto._lightAirParticles.call(club, [outsideCore], 'plume');
    }
    assert.ok(outsideCore.color.r > outsideCore.color.b,
        'the wide plume wash must carry the spot colour outside its narrow beam core');
});

test('aesthetic mirror sweeps start down, reach inward and return down at varied musical speeds, including late followers', () => {
    const { club } = spotRigHarness();
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const show = club.showDirector = new ShowDirector(club);
    show.setProgram('aesthetic');
    let at = 0;
    club.spotRigBeat = () => at;
    const pose = (head, beat, time = 0) => {
        at = beat;
        show._cueBarsElapsed = Math.floor(beat / 4);
        show._beatInBar = Math.floor(beat) % 4;
        club._updateSpotRig(club.spotlights[head], head, time, 1);
        return club._solveSpotDirection(head, time, 1.35, 1, {});
    };
    for (const name of ['aestheticSweepRows', 'aestheticSweepFill']) {
        show._applyCue({ look: name, bars: 16 });
        const cycle = 16 / club.spotlightSpeed;
        for (let head = 0; head < 6; head++) {
            const start = pose(head, 0);
            assert.ok(Math.abs(start.x) < 1e-12 && start.z === 0);
            const middle = pose(head, cycle / 2);
            assert.ok(Math.abs(middle.x) > 0.89);
            assert.equal(middle.z, 0);
            assert.ok(Math.abs(pose(head, cycle).x) < 1e-12);
            for (const beat of [0.5, 4, 8, 12, 16, 24, 32]) {
                const target = pose(head, beat);
                assert.ok(head < 3 ? target.x >= 0 : target.x <= 0, 'beam swept outside the dance floor');
                assert.equal(target.x, -pose((head + 3) % 6, beat).x);
                assert.deepEqual(pose(head, beat, 9999), target, 'wall clock changed the musical sweep');
            }
        }
        let last = pose(0, 0);
        for (let frame = 1; frame <= cycle * 20; frame++) {
            const next = pose(0, frame * 3 / 60);
            const dot = (last.x * next.x + 2.25) / (Math.hypot(last.x, 1.5) * Math.hypot(next.x, 1.5));
            assert.ok(Math.acos(Math.max(-1, Math.min(1, dot))) * 60 < 0.4, 'aesthetic sweep races at 180 BPM');
            last = next;
        }
    }
    const follower = new ShowDirector(club);
    follower.setProgram('aesthetic');
    follower.setFollower(true);
    follower.applyRemote({ m: 'show', mv: 'ascent', cue: 1, cb: 3, bib: 2, fx: { showProgram: 'aesthetic' } }, true);
    assert.equal(follower.aestheticSpotBeat(102.25), 14.25, 'late follower restarted the sweep instead of using cue position');
    show._applyLook(show.looks.aestheticRows);
    assert.equal(club.spotPrismActive, false, 'multi-beam filter leaked into a plain downlight passage');
});

test('aesthetic LED abstracts vary on beats, preserve the handed subtle colour and never request warehouse flashes', () => {
    const BABYLON = makeBabylonStub();
    const { LEDPatterns } = loadClassic('js/ledPatterns.js', { BABYLON }).window;
    for (const bpm of [120, 180]) {
        for (const safe of [false, true]) {
            const panels = Array.from({ length: 210 }, (_, index) => ({ col: index % 21, row: Math.floor(index / 21) }));
            const color = new BABYLON.Color3(0.18, 0.42, 0.55);
            const levels = new Float32Array(210), programs = new Set();
            let beat = 0, flashes = 0, maxStep = 0, peak = 0, previousMean = 0;
            const club = Object.assign({}, LEDPatterns, {
                ledPanels: panels, ledCols: 21, ledRows: 10, vjBPM: bpm, photosensitiveSafeMode: safe,
                showDirector: { program: 'aesthetic', isDriving: () => true },
                spotRigBeat: () => beat, _tryClubFlash: () => { flashes++; return true; },
                updateLEDPanel(panel, received, level) {
                    assert.equal(received, color, 'abstract wall synthesized a competing hue or white flash');
                    levels[panel.row * 21 + panel.col] = level;
                }
            });
            for (let frame = 0; frame < 128 * 60 * 60 / bpm; frame++) {
                beat = frame / 60 * bpm / 60;
                club.patternWarehouse(color, frame / 60, { hasAudio: true, bass: 1 });
                programs.add(club._aestheticLed.program);
                assert.equal(club._aestheticLed.step, Math.floor(beat / (bpm > 150 ? 2 : 1)));
                let mean = 0;
                for (const level of levels) {
                    assert.ok(Number.isFinite(level) && level >= 0);
                    peak = Math.max(peak, level);
                    mean += level / 210;
                }
                maxStep = Math.max(maxStep, Math.abs(mean - previousMean));
                previousMean = mean;
            }
            assert.equal(programs.size, 8, 'abstract repertoire did not vary across phrases');
            assert.equal(flashes, 0, 'aesthetic wall borrowed the Warehouse flash source');
            assert.ok(peak <= (safe ? 0.40001 : 0.65001));
            assert.ok(maxStep < 0.025, `abrupt wall-level step: ${maxStep}`);
            assert.ok(previousMean > 0.1, 'abstract wall lost its quiet presence');
        }
    }
});

test('aesthetic peaks lift monochrome abstracts smoothly without raising the Safe Mode ceiling', () => {
    const BABYLON = makeBabylonStub();
    const { LEDPatterns } = loadClassic('js/ledPatterns.js', { BABYLON }).window;
    const measure = (wallLevel, safe) => {
        const color = new BABYLON.Color3(0.4, 0.2, 0.8), levels = new Float32Array(210);
        const club = Object.assign({}, LEDPatterns, {
            ledPanels: Array.from({ length: 210 }, (_, i) => ({ col: i % 21, row: Math.floor(i / 21) })),
            ledWallLevel: wallLevel, vjBPM: 124, photosensitiveSafeMode: safe,
            spotRigBeat: time => time * 124 / 60,
            updateLEDPanel(panel, received, level) {
                assert.equal(received, color);
                levels[panel.row * 21 + panel.col] = level;
            }
        });
        let total = 0, maxDelta = 0, previous = 0, peak = 0;
        for (let frame = 0; frame < 3600; frame++) {
            club.patternAestheticShapes(color, frame / 60);
            const mean = levels.reduce((sum, level) => sum + level, 0) / levels.length;
            total += mean * wallLevel;
            peak = Math.max(peak, ...levels);
            maxDelta = Math.max(maxDelta, Math.abs(mean - previous));
            previous = mean;
        }
        return { total, peak, maxDelta };
    };
    const quiet = measure(0.55, false), peak = measure(0.9, false), safe = measure(0.9, true);
    assert.ok(peak.total > quiet.total * 1.9, 'peak did not make the wall measurably more present');
    assert.ok(peak.peak > 0.8 && peak.peak <= 0.95);
    assert.ok(peak.maxDelta < 0.04, 'peak introduced an abrupt field flash');
    assert.ok(safe.peak <= 0.40001);
});

test('aesthetic immersive passages vary hue only on entry and followers retain the shared colour', () => {
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const club = { vjManualMode: false, vjDirector: {
        setMasterHue(hue) { this.masterHue = hue; }, setLedHarmony() {}
    } };
    const show = new ShowDirector(club);
    show.setProgram('aesthetic');
    const hues = [];
    for (let pass = 0; pass < 5; pass++) {
        show._applyCue({ look: 'aestheticPeak', bars: 8 });
        const hue = club.vjDirector.masterHue;
        hues.push(hue);
        club.photosensitiveSafeMode = true;
        show.onPhotosensitiveModeChanged();
        show._applyLook(show.looks.aestheticPeak);
        assert.equal(club.vjDirector.masterHue, hue, 'recomposition changed the passage colour');
        assert.equal(club.strobesActive, false);
    }
    assert.equal(new Set(hues).size, 5);
    show.setFollower(true);
    club.vjDirector.masterHue = 0.37;
    show.applyRemote({ m: 'show', mv: 'ignition', cue: 0, cb: 3, bib: 2, fx: { showProgram: 'aesthetic' } }, true);
    show.onPhotosensitiveModeChanged();
    assert.equal(club.vjDirector.masterHue, 0.37, 'late follower replaced the host passage colour');
});

test('show style and sheet controls are host-owned while reduced show smoke remains personal', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const UI = window.VRClubUI;
    const club = Object.assign(Object.create(UI.prototype), {
        guardHostControl: () => false,
        laserSheetSpeed: 1, laserSheetBrightness: 1, reducedShowSmoke: false
    });
    assert.equal(club.toggleLightControl('cycleShowProgram'), false);
    assert.equal(club.toggleLightControl('cycleSheetSpeed'), false);
    assert.equal(club.toggleLightControl('cycleSheetBrightness'), false);
    assert.equal(club.toggleLightControl('toggleReducedShowSmoke'), true);
    assert.equal(club.reducedShowSmoke, true);
    assert.equal(club._isHostOwnedVRButton({ control: 'toggleReducedShowSmoke', action: 'cycle' }), false);
    club.guardHostControl = () => true;
    club.takeLightControl = () => {};
    club.toggleLightControl('cycleSheetSpeed');
    assert.equal(club.laserSheetSpeed, 1.5);
    assert.equal(club.laserSpeed, undefined);
    club.toggleLightControl('cycleSheetBrightness');
    assert.equal(club.laserSheetBrightness, 1.5);
    for (const [control, spec] of Object.entries(UI.FIXTURE_BRIGHTNESS_CONTROLS)) {
        const before = Object.fromEntries(Object.values(UI.FIXTURE_BRIGHTNESS_CONTROLS).map(s => [s.property, club[s.property]]));
        club.toggleLightControl(control);
        for (const [property, value] of Object.entries(before)) {
            if (property !== spec.property) assert.equal(club[property], value, `${control} changed ${property}`);
        }
        club[spec.property] = spec.max;
        club.toggleLightControl(control);
        assert.equal(club[spec.property], 0);
        club.guardHostControl = () => false;
        assert.equal(club.toggleLightControl(control), false);
        assert.equal(club[spec.property], 0);
        club.multiplayer = { following: true };
        assert.equal(club._vrQuickMenuButtonValue({ control, action: 'cycle' }), 'HOST ONLY');
        club.multiplayer = null;
        club.guardHostControl = () => true;
    }
});

test('ShowDirector resolves ramps and selects every calibrated energy band', () => {
    const { window } = loadClassic('js/showDirector.js');
    const club = {
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous' }
    };
    const director = new window.ShowDirector(club);

    director._cue = { look: 'theWave', bars: 4 };
    director._cueStartBar = 0;
    director._barCounter = 2;
    director._beatInBar = 0;
    director._intensity = 1;
    director._applyContinuous({ beatEnvelope: 1, blackoutUntil: 0 }, { hasAudio: false });
    assert.equal(club.spotlightSpeed, 0.7);
    assert.ok(Number.isFinite(club.masterIntensity));

    director._barsSinceMovement = Number.MAX_SAFE_INTEGER;
    const bands = [
        [0.02, 'afterglow'],
        [0.10, 'arrival'],
        [0.20, 'pulse'],
        [0.30, 'ascent'],
        [0.40, 'ignition']
    ];
    for (const [energy, expected] of bands) {
        director._energy = energy;
        assert.equal(director._pickMovement(), expected);
    }
});

test('Gashouder ahead analysis only biases the next movement when preview energy is ready', () => {
    const { window } = loadClassic('js/showDirector.js');
    let previewReads = 0, previewEnergy = 0.4;
    const club = {
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous' },
        isGashouderLookaheadEnabled: () => true,
        getGashouderLookaheadEnergy: () => { previewReads++; return previewEnergy; }
    };
    const director = new window.ShowDirector(club);
    director.program = 'gashouder';
    director._barsSinceMovement = Number.MAX_SAFE_INTEGER;
    director._energy = 0.1;
    assert.equal(director._pickMovement(), 'ascent', 'the ready preview should influence the next movement');

    previewEnergy = null;
    assert.equal(director._pickMovement(), 'arrival', 'an unavailable preview must fall back to live energy');
    director.program = 'aesthetic';
    assert.equal(director._pickMovement(), 'arrival', 'other show programs must remain live-reactive');
    assert.equal(previewReads, 2, 'other show programs must not read preview energy');
});

test('Gashouder ahead analysis defaults to enabled but broad energy cannot start a countdown', () => {
    const store = new Map();
    const { window: audioWin } = loadClassic('js/club/11-audio.js', {
        VRClubUI: class {},
        localStorage: {
            getItem: key => store.has(key) ? store.get(key) : null,
            setItem: (key, val) => store.set(key, String(val))
        }
    });
    const audioClub = Object.assign(Object.create(audioWin.VRClubAudio.prototype), {
        venueId: 'gashouder',
        _ensureGashouderLookaheadMonitor() { this.monitorStarted = (this.monitorStarted || 0) + 1; }
    });
    assert.equal(audioClub.isGashouderLookaheadEnabled(), true, 'lookahead must be enabled by default in Gashouder');
    assert.equal(audioClub.monitorStarted, 1);
    store.set('vrclub.gashouderShowLookahead', '0');
    const disabledClub = Object.assign(Object.create(audioWin.VRClubAudio.prototype), {
        venueId: 'gashouder',
        _ensureGashouderLookaheadMonitor() { this.monitorStarted = 1; }
    });
    assert.equal(disabledClub.isGashouderLookaheadEnabled(), false, 'explicit user off preference must be honoured');

    const times = new Float64Array(16), energy = new Float32Array(16);
    for (let i = 0; i < 10; i++) {
        times[i] = 104 + i;
        energy[i] = 0.42;
    }
    Object.assign(audioClub, {
        _audioKind: 'stream',
        audioContext: { state: 'running' },
        audioElement: { currentTime: 100, currentSrc: 'https://audio.example/set.mp3', paused: false, ended: false },
        _gashouderLookahead: {
            times, energy, writeIndex: 10, count: 10,
            sourceUrl: 'https://audio.example/set.mp3', started: true, failed: false
        }
    });
    assert.ok(Math.abs(audioClub.getGashouderLookaheadWindow(4, 8) - 0.42) < 1e-6);

    const { window: showWin } = loadClassic('js/showDirector.js');
    const nearPreview = 0.42;
    const club = {
        venueId: 'gashouder',
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous', realOnsetCount: 64 },
        isGashouderLookaheadEnabled: () => true,
        getGashouderLookaheadEnergy: () => 0.42,
        getGashouderLookaheadWindow: () => nearPreview
    };
    const director = new showWin.ShowDirector(club);
    director.setProgram('gashouder');
    director._movementName = 'pulse';
    director._movement = director.movements.pulse;
    director._barsSinceMovement = director._movement.minBars;
    director._energy = 0.2;
    director._onBar();
    assert.equal(director._setPieceName(), null, 'a broad energy swell is not timestamped kick evidence');
});

function gashouderMusicHarness(forecast = null, safe = false) {
    let now = 0;
    const { ShowDirector } = loadClassic('js/showDirector.js', { performance: { now: () => now } }).window;
    const club = {
        venueId: 'gashouder', vjManualMode: false, photosensitiveSafeMode: safe, dtScale: 1,
        _audioKind: 'stream', audioElement: { currentTime: 10, currentSrc: 'track-a', paused: false, playbackRate: 1 },
        vjDirector: { bpm: 120, beatNumber: 0, realOnsetCount: 32, lastRealOnsetAt: 0, onsetStreak: 8, beatEnvelope: 1 },
        getGashouderTransitionForecast: () => forecast
    };
    const show = new ShowDirector(club);
    show._lastBeatNumber = 0;
    return {
        club, show,
        step(seconds, { kick = false, level = 0.1, energy = 0.2, audible = true, offset = 0 } = {}) {
            club.dtScale = Math.max(0.25, Math.min(4, (seconds * 1000 - now) / 16.667));
            now = seconds * 1000;
            club.audioElement.currentTime = 10 + seconds + offset;
            const vj = club.vjDirector;
            vj.beatNumber = Math.floor(seconds * 2);
            if (kick) {
                vj.onsetStreak = now - vj.lastRealOnsetAt <= 750 ? vj.onsetStreak + 1 : 1;
                vj.lastRealOnsetAt = now;
                vj.realOnsetCount++;
            }
            show.update(seconds, { hasAudio: audible, bass: level, mid: level, treble: level, low: kick ? 1 : 0, energy });
        }
    };
}

test('Gashouder demo retries blocked audio without a notice and cancels retries on source changes or teardown', async () => {
    const ui = readFileSync(join(ROOT, 'js', 'ui-init.js'), 'utf8');
    const source = ui.slice(ui.indexOf('function startGashouderDemoMusic('), ui.indexOf('// Enter Club Button'));
    for (const mode of ['blocked', 'suspended', 'source', 'teardown']) {
        const listeners = new Map(), teardowns = [], status = { textContent: '' };
        let plays = 0, announced;
        const club = {
            audioContext: { state: mode === 'suspended' ? 'suspended' : 'running' },
            nowPlayingLabel: 'Resident fixture',
            _ensureAudioContext() { if (plays > 0) this.audioContext.state = 'running'; },
            showErrorMessage() { assert.fail('an autoplay block must not show an error overlay'); }
        };
        const library = {
            async playResidentDemo() {
                plays++;
                club._audioStreamUrl = 'resident';
                club._audioKind = 'stream';
                if (plays === 1 && mode !== 'suspended') {
                    throw Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' });
                }
                return true;
            }
        };
        const context = {
            document: {
                getElementById(id) { assert.equal(id, 'audioNowPlaying'); return status; },
                addEventListener(type, handler) { listeners.set(type, handler); },
                removeEventListener(type) { listeners.delete(type); }
            },
            entryNowPlaying: '', uiTeardowns: teardowns,
            ensureMusicLibrary: () => library,
            announceNowPlaying: label => { announced = label; },
            uiLog: { warn() { assert.fail('unexpected music failure'); } }
        };
        vm.runInNewContext(source, context);
        context.startGashouderDemoMusic(club);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(listeners.size, 2, 'audio must remain retryable without banner controls');
        if (mode === 'teardown') teardowns.forEach(cleanup => cleanup());
        else {
            if (mode === 'source') club._audioStreamUrl = 'another-set';
            listeners.get(mode === 'suspended' ? 'pointerdown' : 'keydown')();
            await new Promise(resolve => setImmediate(resolve));
        }
        assert.equal(listeners.size, 0);
        assert.equal(plays, mode === 'blocked' || mode === 'suspended' ? 2 : 1);
        if (plays === 2) assert.equal(announced, 'Resident fixture');
    }
});

test('Gashouder quiets on the predicted break and never invents a peak in a prolonged rhythmic break', () => {
    const h = gashouderMusicHarness({ breakAt: 12, returnAt: Infinity, confidence: 0.85, strength: 0 });
    const looks = new Map(), solos = new Set();
    for (let t = 0; t <= 1.5; t += 0.25) h.step(t, { kick: t % 0.5 === 0, level: 0.4 });
    h.step(2);
    assert.ok(h.club.masterIntensity <= 0.4, 'the first predicted missing kick should lower the show, not wait seven beats');
    assert.equal(h.club.kickDepth, 0, 'synthetic grid beats cannot punch a break');
    for (let t = 2.25; t <= 420; t += 0.25) {
        h.step(t, { level: 0.3 }); // A loud pad/rhythm bed, but no kicks.
        assert.ok(h.club.masterIntensity <= 0.4);
        assert.ok(h.club.spotlightSpeed <= 0.3);
        assert.equal(h.club.strobesActive, false);
        assert.equal(h.club.spotStrobeActive, false);
        assert.notEqual(h.club.ledPattern, 19, 'Warehouse flashes are not a quiet-break accompaniment');
        if (t >= 10) {
            looks.set(h.show._cue.look, (looks.get(h.show._cue.look) || 0) + 1);
            solos.add(JSON.stringify([h.club.lightsActive, h.club.mirrorBallActive, h.club.laserSheetActive, h.club.ledPattern]));
        }
    }
    assert.equal(h.show._setPieceName(), 'breakdown', 'a break must survive the old 96-bar ceiling');
    assert.equal(h.show.musicTransition.serial, 0);
    assert.equal(looks.size, 4, 'a long break must vary its authored quiet looks, not hold one state');
    assert.equal(solos.size, 4, 'the quieting overlay must preserve different rendered fixture combinations');
    const total = [...looks.values()].reduce((a, b) => a + b, 0);
    assert.ok(Math.max(...looks.values()) / total < 0.3, 'no quiet look dominates the break');

    const follower = gashouderMusicHarness();
    follower.show.setFollower(true);
    for (const bar of [0, 8, 16, 24]) {
        h.show._setPiece.onBar(h.show, bar);
        h.show._applyContinuous(h.club.vjDirector, { hasAudio: true, low: 0 });
        follower.show.applyRemote(sanitizeShow({ m: 'show', sp: 'breakdown', spb: bar, bib: 0,
            fx: { showProgram: 'gashouder' } }));
        follower.show._applyContinuous(follower.club.vjDirector, { hasAudio: false });
        assert.equal(follower.show._cue.look, h.show._cue.look);
        for (const key of ['lightsActive', 'mirrorBallActive', 'laserSheetActive', 'ledPattern', 'kickDepth']) {
            assert.equal(follower.club[key], h.club[key], `followers retain the host quiet solo's ${key}`);
        }
    }
});

test('Gashouder sustained grooves keep distinct non-flashing looks without one state dominating', () => {
    const h = gashouderMusicHarness();
    const looks = new Map(), fixtures = new Set();
    let lastLook, since = 120, longest = 0, clear = 0, wall = 0, samples = 0;
    for (let t = 0; t <= 720; t += 0.25) {
        h.step(t, { kick: t % 0.5 === 0, level: 0.22, energy: 0.6 });
        assert.equal(h.club.strobesActive, false);
        assert.equal(h.club.spotStrobeActive, false);
        if (t < 120) continue;
        samples++;
        if (!h.club.smokeActive) clear++;
        if (h.club.ledWallActive) wall++;
        const look = h.show._cue.look;
        looks.set(look, (looks.get(look) || 0) + 1);
        fixtures.add(JSON.stringify([h.club.lightsActive, h.club.lasersActive, h.club.laserSheetActive,
            h.club.mirrorBallActive, h.club.spotPrismActive, h.club.spotSequence, h.club.ledPattern]));
        if (look !== lastLook) { since = t; lastLook = look; }
        longest = Math.max(longest, t - since);
    }
    assert.ok(looks.size >= 7, 'a steady track includes the architectural canopy as well as aerial looks');
    assert.ok(fixtures.size >= 7, 'variety must reach fixture state, not just cue names');
    const total = [...looks.values()].reduce((a, b) => a + b, 0);
    assert.ok(Math.max(...looks.values()) / total < 0.25, 'one look must not occupy most of the groove');
    assert.ok(longest > 16 && longest <= 32, `authored developments must span up to sixteen bars, got ${longest}s`);
    assert.ok(clear / samples >= 0.1, 'smoke needs genuine clear-air recovery passages');
    assert.ok(wall / samples >= 0.6, 'roof solos must leave the wall present through most of the show');
    assert.equal(h.show.musicTransition.serial, 0, 'groove variety must never fabricate a returning-kick celebration');
});

test('Gashouder sustained high energy develops full Pulse and Ascent phrases without inventing peaks', () => {
    const h = gashouderMusicHarness();
    const movements = new Set(), sequences = new Set(), patterns = new Set();
    let previous, entries = 0;
    for (let t = 0; t <= 1200; t += 0.25) {
        h.step(t, { kick: t % 0.5 === 0, level: 0.45, energy: 0.9 });
        if (t < 120) continue;
        assert.ok(h.show._energy > 0.34, 'exercise the high-energy band that used to bypass Ascent');
        assert.equal(h.show._setPiece, null, 'sustained energy cannot create a build or return');
        assert.equal(h.club.strobesActive || h.club.spotStrobeActive, false);
        assert.equal(h.club.spotPrismActive, false);
        movements.add(h.show._movementName);
        sequences.add(h.club.spotSequence);
        patterns.add(h.club.ledPattern);
        if (previous !== h.show._movementName) {
            if (previous) assert.equal(h.show._cueIndex, 0, 'movement changes must start complete phrases');
            previous = h.show._movementName;
            entries++;
        }
    }
    assert.deepEqual([...movements].sort(), ['ascent', 'pulse']);
    assert.ok(entries >= 4, 'loud tracks must not remain in one movement');
    assert.ok(sequences.has(3) && sequences.has(6), 'split groups and progressive fills must reach the rig');
    assert.ok([2, 10, 9, 13].every(pattern => patterns.has(pattern)), 'new wall pictures must actually run');
    assert.equal(h.show.musicTransition.serial, 0, 'movement variety cannot celebrate a fictitious return');
});

test('Gashouder recurring hues stay fixed through recomposition, interrupted cues and follower promotion', () => {
    const { club, show } = gashouderMusicHarness();
    club.vjDirector.setMasterHue = function (hue) { this.masterHue = hue; };
    const hues = new Set();
    for (let pass = 0; pass < 7; pass++) {
        show._enterMovement('pulse');
        const hue = club.vjDirector.masterHue;
        hues.add(hue);
        club.photosensitiveSafeMode = true;
        show.onPhotosensitiveModeChanged();
        assert.equal(club.vjDirector.masterHue, hue, 'Safe Mode recomposition must keep the authored hue');
        show._beginSetPiece('breakdown', 'pulse');
        show._beginSetPiece('mediumReturn', 'pulse');
        show._endSetPiece();
        assert.equal(club.vjDirector.masterHue, hue, 'a resumed cue must keep its original colour');
        assert.equal(club.hueCycle, undefined, 'cue metadata cannot become a fixture field');
    }
    assert.equal(hues.size, 7, 'repeat visits must not always replay the same cyan Orbit');
    show._enterMovement('ignition');
    assert.equal(club.vjDirector.masterHue, show.looks.gashouderPeak.hue, 'Afterburn keeps the peak colour');
    show.setFollower(true);
    club.vjDirector.masterHue = 0.37;
    show.applyRemote({ m: 'show', mv: 'pulse', cue: 0, cb: 3, bib: 2, fx: { showProgram: 'gashouder' } }, true);
    show.onPhotosensitiveModeChanged();
    assert.equal(club.vjDirector.masterHue, 0.37, 'late followers retain the host colour snapshot');
    show.setFollower(false);
    show.onPhotosensitiveModeChanged();
    assert.equal(club.vjDirector.masterHue, 0.37, 'promotion must not replace the current host colour');
});

test('Gashouder soft and medium returns resume interrupted progress instead of restarting Orbit', () => {
    for (const strength of [0.35, 0.6]) {
        const { show, club } = gashouderMusicHarness();
        show._enterMovement('pulse');
        show._cueIndex = 3;
        show._applyCue(show.movements.pulse.cues[3]);
        show._barCounter += 5;
        show._barsSinceMovement = 37;
        show._beginSetPiece('breakdown', 'pulse');
        show._barCounter += 10;
        show._beginSetPiece('gather', 'pulse');
        show._musicReturnStrength = strength;
        show._release(club.vjDirector);
        show._barCounter++;
        show._onBar();
        assert.equal(show._cue.look, 'gashouderColumns');
        assert.equal(show._barCounter - show._cueStartBar, 5, 'the break must not consume or reset cue progress');
        assert.equal(show._barsSinceMovement, 37);
        const follower = gashouderMusicHarness();
        follower.show.setFollower(true);
        follower.show.applyRemote({ m: 'show', ...show.snapshot(), fx: { showProgram: 'gashouder' } }, true);
        assert.equal(follower.show._cue.look, show._cue.look);
        assert.equal(follower.show._barCounter - follower.show._cueStartBar, 5);
        show._barCounter += 7;
        show._onBar();
        assert.equal(show._cue.look, 'gashouderCanopy', 'remaining bars finish before the next different subject');

        show._beginSetPiece('breakdown', 'pulse');
        show._musicReturnStrength = 1;
        show._release(club.vjDirector);
        show._barCounter++;
        show._onBar();
        assert.equal(show._movementName, 'ignition', 'strong returns still start a fresh earned peak progression');
    }
});

test('Gashouder forecast gathering eases haze and roof preparation with matching late followers', () => {
    const host = gashouderMusicHarness(), remote = gashouderMusicHarness();
    host.show._beginSetPiece('gather', 'pulse');
    host.show._applyContinuous(host.club.vjDirector, { hasAudio: true, low: 0 });
    const initial = host.club.fogIntensity;
    host.show._barCounter++;
    host.show._applyContinuous(host.club.vjDirector, { hasAudio: true, low: 0 });
    assert.ok(host.club.fogIntensity > initial && host.club.fogIntensity < 1.2);
    assert.equal(host.show.musicTransition.serial, 0, 'preparing the room cannot manufacture a return');
    remote.show.setFollower(true);
    remote.show.applyRemote({ m: 'show', ...host.show.snapshot(), fx: { showProgram: 'gashouder' } }, true);
    remote.show._applyContinuous(remote.club.vjDirector, { hasAudio: false });
    assert.equal(remote.club.fogIntensity, host.club.fogIntensity);
    assert.equal(remote.show.cuePosition, host.show.cuePosition);
    assert.equal(remote.club.strobesActive, false);
});

test('Gashouder forecasts arm a first-kick landing, grade its strength and never fire a timer payoff', () => {
    const { VRClubAudioCrowd } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, performance: { now: () => 12000 }
    }).window;
    for (const [level, strength, piece] of [[0.10, 0.2, 'softReturn'], [0.28, 0.6, 'mediumReturn'], [0.45, 1, 'release']]) {
        for (const safe of [false, true]) {
            const forecast = { breakAt: Infinity, returnAt: 22, confidence: 0.85, strength };
            const h = gashouderMusicHarness(forecast, safe);
            for (let t = 0; t < 12; t += 0.25) {
                h.step(t);
                assert.equal(h.show.musicTransition.serial, 0, 'anticipation must wait for a real kick');
                assert.equal(h.club.strobesActive, false);
            }
            assert.equal(h.show._setPieceName(), 'gather');
            h.step(12, { kick: true, level, energy: strength });
            assert.equal(h.show._setPieceName(), piece);
            assert.equal(h.show.musicTransition.serial, 1);
            assert.equal(h.show.musicTransition.at, 12000, 'the first confirmed onset, not a four-bar timer, owns the landing');
            assert.equal(h.club.strobesActive, piece === 'release' && !safe);
            let celebrated = false;
            Object.assign(h.club, {
                showDirector: h.show,
                _djRig: { ok: true, root: { isEnabled: () => true }, update() {} },
                _djPerformer: { update(_dt, music) { celebrated = music.drop; } },
                _unanalysedDanceMusic: () => null
            });
            VRClubAudioCrowd.prototype._updateDJ.call(h.club, 1 / 60, { hasAudio: true, energy: strength });
            assert.equal(celebrated, piece === 'release', 'DJ and lights must consume the same graded musical landing');
            for (let t = 12.25; t <= 16; t += 0.25) h.step(t, { kick: t % 0.5 === 0, level, energy: strength });
            assert.equal(h.club.strobesActive, false, 'the earned strobe accent must finish after one bar');
            assert.equal(h.show.musicTransition.serial, 1);
        }
    }
    const falseForecast = { breakAt: Infinity, returnAt: 22, confidence: 0.85, strength: 1 };
    const h = gashouderMusicHarness(falseForecast);
    for (let t = 0; t <= 20; t += 0.25) h.step(t, { level: 0.35 });
    assert.equal(h.show.musicTransition.serial, 0, 'a forecast with no returning kick never releases');
    assert.equal(h.show._setPieceName(), 'breakdown', 'expired anticipation returns to quiet');
});

test('Gashouder peak lighting outlasts the DJ gesture without extending flashes or ignoring a new break', () => {
    for (const safe of [false, true]) {
        const h = gashouderMusicHarness({ returnAt: 22, breakAt: Infinity, confidence: 0.9, strength: 1 }, safe);
        const { dj } = loadDJPerformer();
        const music = { hasAudio: true, bpm: 120, energy: 1, beatPhase: 0, bar: 0, drop: false };
        for (let t = 0; t < 12; t += 0.25) h.step(t);
        let serial = 0;
        for (let tick = 0; tick < 128; tick++) {
            const t = 12 + tick / 4;
            h.step(t, { kick: tick % 2 === 0, level: 0.45, energy: 1 });
            music.drop = h.show.musicTransition.serial !== serial;
            serial = h.show.musicTransition.serial;
            music.bar = Math.floor(t / 2);
            for (let frame = 0; frame < 15; frame++) {
                music.beatPhase = ((tick * 15 + frame) / 30) % 1;
                dj.update(1 / 60, music);
                music.drop = false;
            }
            if (tick === 0) assert.equal(dj.activity, 'handsUp');
            if (t >= 15) {
                assert.notEqual(dj.activity, 'handsUp', 'the DJ returns to the decks after the finite gesture');
                assert.equal(h.show._cue.look, 'gashouderAfterburn', 'lighting must not fall back when the arms lower');
                assert.equal(h.show.gashouderLook.hue, h.show.looks.gashouderPeak.hue);
                assert.ok(h.club.masterIntensity > 0.65, 'the sustained passage retains peak headroom');
                assert.equal(h.club.strobesActive || h.club.spotStrobeActive, false);
                assert.notEqual(h.club.ledPattern, 19, 'the afterburn must not extend Warehouse flashes');
            }
        }
        assert.equal(h.show.musicTransition.serial, 1, 'sustaining the lights must not retrigger celebrations');
        const follower = gashouderMusicHarness(null, safe);
        follower.show.setFollower(true);
        const snapshot = { m: 'show', ...h.show.snapshot(), fx: { showProgram: 'gashouder' } };
        follower.show.applyRemote(snapshot, true);
        follower.show.applyRemote(snapshot);
        assert.equal(follower.show._cue.look, 'gashouderAfterburn');
        assert.equal(follower.show.cuePosition, h.show.cuePosition);
        for (let t = 44; t <= 48; t += 0.25) h.step(t, { level: 0.1 });
        assert.equal(h.show._setPieceName(), 'breakdown', 'a real break still interrupts the sustained peak');
        assert.ok(h.club.masterIntensity <= 0.36);
    }
});

test('Gashouder retains two-kick fallback and rejects stale returns, source jumps and ownership overrides', () => {
    const h = gashouderMusicHarness();
    for (let t = 0; t < 10; t += 0.25) h.step(t);
    h.step(10, { kick: true, level: 0.45, energy: 1 });
    assert.equal(h.show.musicTransition.serial, 0, 'an unforecast isolated hit is not a return');
    h.step(10.5, { kick: true, level: 0.45, energy: 1 });
    assert.equal(h.show.musicTransition.serial, 1);
    assert.equal(h.show.musicTransition.at, 10500);
    const live = gashouderMusicHarness();
    live.club._audioKind = 'network';
    live.club._networkMusic = { element: { paused: false, ended: false } };
    live.club.audioElement.paused = true; // The unused URL/file element is paused during a broadcast.
    for (let t = 0; t < 10; t += 0.25) live.step(t);
    live.step(10, { kick: true, level: 0.45, energy: 1 });
    live.step(10.5, { kick: true, level: 0.45, energy: 1 });
    assert.equal(live.show.musicTransition.serial, 1, 'live input must use its stream element, not the paused file player');

    for (const mode of ['seek', 'short-seek', 'source', 'pause', 'manual', 'hold', 'follower']) {
        const x = gashouderMusicHarness({ returnAt: 20, breakAt: Infinity, confidence: 0.9, strength: 1 });
        for (let t = 0; t < 10; t += 0.25) x.step(t);
        assert.ok(x.show._gashouderResume, 'the automatic break retains the interrupted progression');
        if (mode === 'source') x.club.audioElement.currentSrc = 'track-b';
        if (mode === 'short-seek') x.club._audioSeekSerial = 1;
        if (mode === 'pause') x.club.audioElement.paused = true;
        if (mode === 'manual') x.club.vjManualMode = true;
        if (mode === 'hold') x.show._hold = { until: Infinity };
        if (mode === 'follower') x.show.setFollower(true);
        x.step(10, { kick: true, level: 0.45, energy: 1, offset: mode === 'seek' ? 100 : 0 });
        assert.equal(x.show.musicTransition.serial, 0, `${mode} must not produce an automatic return`);
        if (['seek', 'short-seek', 'source', 'pause', 'follower'].includes(mode)) {
            assert.equal(x.show._gashouderResume, null, `${mode} must discard the old progression`);
        }
    }
    const follower = gashouderMusicHarness();
    follower.show.setFollower(true);
    const frame = sanitizeShow({ m: 'show', sp: 'mediumReturn', spb: 0, bib: 0, fx: { showProgram: 'gashouder' } });
    assert.equal(follower.show.applyRemote(frame), true);
    assert.equal(follower.show._cue.look, 'gashouderReturn');
    assert.equal(follower.show.musicTransition.strength, 0.6, 'followers use the host graded return, not local forecast evidence');
    follower.show.applyRemote(frame);
    assert.equal(follower.show.musicTransition.serial, 1);
    follower.show.applyRemote(sanitizeShow({ ...frame, sp: 'release', bib: 2 }));
    assert.equal(follower.show.musicTransition.confirmed, false, 'a late join halfway through a release is not a fresh DJ celebration');
});

test('Gashouder preview reconstructs 60 Hz source-time kicks at slow frame rates and rejects swells, holes and seeks', () => {
    const { VJDirector } = loadClassic('js/vjDirector.js').window;
    const { VRClubAudio } = loadClassic('js/club/11-audio.js', { VRClubUI: class {}, VJDirector }).window;
    let time = 0, returnKicks = true;
    const state = {
        sourceUrl: 'track', started: true, failed: false,
        times: new Float64Array(2400), energy: new Float32Array(2400), writeIndex: 0, count: 0,
        pulseTimes: new Float64Array(14400), pulseKicks: new Uint8Array(14400), pulseWrite: 0, pulseCount: 0,
        detector: VJDirector.createKickPreview(120),
        band: { peak: 0.001, at: 0, short: 0, long: 0, started: false, quietSince: 0 },
        steps: { count: 0, times: new Float64Array(64), lows: new Float32Array(64), raws: new Float32Array(64) },
        kickSamples: new Float32Array(VRClubAudio.GASHOUDER_LOOKAHEAD_FFT), lastPulseTime: -Infinity,
        forecast: { breakAt: Infinity, returnAt: Infinity, confidence: 0, strength: 0 },
        kickAnalyser: {
            getFloatTimeDomainData(out) {
                for (let i = 0; i < out.length; i++) {
                    const t = time - (out.length - i) / 12000;
                    const active = t < 8 || returnKicks && t >= 20;
                    const phase = ((t % 0.5) + 0.5) % 0.5;
                    out[i] = Math.sin(t * Math.PI * 110) * (0.003 + (active ? 0.5 * Math.exp(-phase / 0.035) : 0));
                }
            }
        }
    };
    const club = Object.assign(Object.create(VRClubAudio.prototype), {
        venueId: 'gashouder', _gashouderLookaheadEnabled: true, _audioKind: 'stream',
        audioElement: { currentTime: 7, currentSrc: 'track', paused: false, playbackRate: 1 },
        audioContext: { state: 'running', sampleRate: 48000 }, vjDirector: { bpm: 120 },
        _gashouderLookahead: state
    });
    for (time = 0.4; time <= 30; time += 0.4) {
        club._sampleGashouderPreviewKicks(state, time);
        state.times[state.writeIndex] = time;
        state.energy[state.writeIndex++] = time < 8 ? 0.35 : time < 20 ? 0.06 : 0.4;
        state.count++;
    }
    let forecast = club.getGashouderTransitionForecast();
    assert.ok(Math.abs(forecast.breakAt - 8) < 0.08, `break timing error: ${forecast.breakAt - 8}`);
    club.audioElement.currentTime = 18;
    state.playTime = undefined; // Advance this test's main source clock without a discontinuity.
    forecast = club.getGashouderTransitionForecast();
    assert.ok(Math.abs(forecast.returnAt - 20) < 0.08, `return timing error: ${forecast.returnAt - 20}`);
    assert.ok(forecast.confidence >= 0.8);
    club._clearGashouderPreviewEvidence(state);
    state.playTime = undefined;
    for (time = 1.6; time <= 30; time += 1.6) {
        club._sampleGashouderPreviewKicks(state, time); // 400 ms wall-clock reads at 4x playback.
        state.times[state.writeIndex] = time;
        state.energy[state.writeIndex++] = time < 8 ? 0.35 : time < 20 ? 0.06 : 0.4;
        state.count++;
    }
    forecast = club.getGashouderTransitionForecast();
    assert.ok(Math.abs(forecast.returnAt - 20) < 0.08, 'slow rendering must not alias away the forecast kicks');
    assert.equal(forecast.strength, null, 'sparse spectral reads must not fabricate a contrast measurement');
    club.audioElement.currentTime = 23;
    assert.equal(club.getGashouderTransitionForecast(), null, 'a seek inside the scanned region still invalidates evidence');
    assert.equal(state.pulseCount, 0);
    time = 40;
    club._sampleGashouderPreviewKicks(state, time);
    assert.ok(state.pulseCount <= 165, 'unobserved audio must not connect old and new kick groups');
    club._clearGashouderPreviewEvidence(state);
    returnKicks = false;
    club.audioElement.currentTime = 18;
    state.playTime = undefined;
    for (time = 0.4; time <= 30; time += 0.4) {
        club._sampleGashouderPreviewKicks(state, time);
        state.times[state.writeIndex] = time;
        state.energy[state.writeIndex++] = time >= 20 ? 0.45 : 0.06;
        state.count++;
    }
    assert.equal(club.getGashouderTransitionForecast(), null, 'a broad spectral swell without kick onsets cannot arm a return');
});

test('Gashouder ahead analysis waits for and averages the covered future window', () => {
    const { window } = loadClassic('js/club/11-audio.js', { VRClubUI: class {} });
    const times = new Float64Array(16), energy = new Float32Array(16);
    const samples = [[159, 1], ...Array.from({ length: 9 }, (_, i) => [160 + i * 2, 0.25]), [177, 1]];
    for (let i = 0; i < samples.length; i++) [times[i], energy[i]] = samples[i];
    const club = Object.assign(Object.create(window.VRClubAudio.prototype), {
        venueId: 'gashouder',
        _gashouderLookaheadEnabled: true,
        _audioKind: 'stream',
        audioContext: { state: 'running' },
        audioElement: { currentTime: 100, currentSrc: 'https://audio.example/set.mp3', paused: false, ended: false },
        _gashouderLookahead: { times, energy, writeIndex: samples.length, count: samples.length,
            sourceUrl: 'https://audio.example/set.mp3', started: true, failed: false },
        isGashouderLookaheadEnabled: () => true
    });

    assert.equal(club.getGashouderLookaheadEnergy(), 0.25);
    assert.match(club.getGashouderLookaheadStatus(), /READY/);
    club.audioElement.paused = true;
    assert.equal(club.getGashouderLookaheadEnergy(), null);
    assert.equal(club.getGashouderLookaheadStatus(), 'WAITING FOR PLAYBACK');
    club.audioElement.paused = false;
    club.audioElement.currentSrc = 'https://audio.example/other.mp3';
    assert.equal(club.getGashouderLookaheadEnergy(), null);
    assert.equal(club.getGashouderLookaheadStatus(), 'LOADING MUSIC FOR ANALYSIS');
    club.audioElement.currentSrc = club._gashouderLookahead.sourceUrl;
    club._gashouderLookahead.failed = true;
    club._gashouderLookahead.status = 'SOURCE CANNOT BE ANALYZED';
    assert.equal(club.getGashouderLookaheadEnergy(), null);
    assert.equal(club.getGashouderLookaheadStatus(), 'SOURCE CANNOT BE ANALYZED');
    club._gashouderLookahead.failed = false;
    energy.fill(0);
    club._gashouderLookaheadStatus = 'NO ANALYSIS DATA · QUIET OR CORS BLOCKED';
    assert.equal(club.getGashouderLookaheadEnergy(), null);
    assert.match(club.getGashouderLookaheadStatus(), /QUIET OR CORS BLOCKED/);
    club._gashouderLookahead.count = 7;
    assert.equal(club.getGashouderLookaheadEnergy(), null, 'an incomplete sample window is not forecast data');
});

test('Gashouder ahead analysis refreshes the open VR show status on transitions', () => {
    const { window } = loadClassic('js/club/11-audio.js', { VRClubUI: class {} });
    const button = { action: 'gashouderLookahead' }, drawn = [];
    const club = Object.assign(Object.create(window.VRClubAudio.prototype), {
        _vrQuickMenuPage: 'show', _vrQuickMenuRoot: { isEnabled: () => true },
        _vrQuickMenuButtons: [button], _drawVRQuickMenuButton: value => drawn.push(value)
    });
    club._setGashouderLookaheadStatus('READY');
    club._setGashouderLookaheadStatus('READY');
    assert.deepEqual(drawn, [button]);
    club._vrQuickMenuPage = 'music';
    club._setGashouderLookaheadStatus('WAITING FOR PLAYBACK');
    assert.deepEqual(drawn, [button], 'other pages are not redrawn');
});

test('Gashouder ahead analysis stops its monitor when disabled and clears failed-source retry state', () => {
    const cleared = [];
    let nextTimer = 1;
    const { window } = loadClassic('js/club/11-audio.js', {
        VRClubUI: class {},
        setInterval: () => nextTimer++,
        clearInterval: timer => cleared.push(timer)
    });
    const club = Object.assign(Object.create(window.VRClubAudio.prototype), {
        venueId: 'gashouder',
        guardHostControl: () => true,
        _updateGashouderLookahead() { this.monitorUpdates = (this.monitorUpdates || 0) + 1; },
        _disposeGashouderLookaheadScan() { this.scanDisposals = (this.scanDisposals || 0) + 1; }
    });
    club._gashouderLookaheadEnabled = false;
    club._gashouderLookaheadFailureUrl = 'https://audio.example/track.mp3';
    assert.equal(club.setGashouderLookaheadEnabled(true), true);
    assert.equal(club._gashouderLookaheadFailureUrl, null);
    const timer = club._gashouderLookaheadTimer;
    assert.ok(timer);

    assert.equal(club.setGashouderLookaheadEnabled(false), true);
    assert.equal(club._gashouderLookaheadTimer, null);
    assert.deepEqual(cleared, [timer]);
    assert.equal(club.scanDisposals, 1);
});

test('ShowDirector preserves fixture output between synthetic no-audio beats', () => {
    const { window } = loadClassic('js/showDirector.js');
    const makeDirector = () => {
        const club = {
            vjManualMode: false,
            photosensitiveSafeMode: false,
            vjDirector: { paletteMode: 'triad' }
        };
        const director = new window.ShowDirector(club);
        director._cue = { look: 'detonation', bars: 4 };
        director._cueStartBar = 0;
        director._barCounter = 0;
        director._beatInBar = 0;
        director._intensity = 0;
        return { club, director };
    };

    const synthetic = makeDirector();
    synthetic.director._applyContinuous({ beatEnvelope: 0, blackoutUntil: 0 }, { hasAudio: false });
    const tracked = makeDirector();
    tracked.director._applyContinuous({ beatEnvelope: 0, blackoutUntil: 0 }, { hasAudio: true });

    assert.ok(synthetic.club.masterIntensity > tracked.club.masterIntensity);
    assert.ok(synthetic.club.masterIntensity >= 0.25);
    assert.ok(tracked.club.masterIntensity >= 0.24);
});

test('no look writes a ShowDirector meta key onto the club instance', () => {
    // intensity / palette / punch are consumed by the director itself. Leaking one
    // onto the club would create a second, invisible writer for a fixture property.
    const { window } = loadClassic('js/showDirector.js');
    const meta = window.ShowDirector.META_KEYS;
    const baseClub = () => ({ vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } });
    const director = new window.ShowDirector(baseClub());

    const lookNames = Object.keys(director.looks);
    assert.ok(lookNames.length > 0, 'ShowDirector exposes no looks to validate');

    for (const name of lookNames) {
        const probe = baseClub();
        const d2 = new window.ShowDirector(probe);
        d2._applyLook(d2.looks[name]);
        for (const key of meta) {
            assert.equal(key in probe, false, `look "${name}" leaked meta key "${key}" onto the club`);
        }
    }
});

test('the LED wall is lit for most of the show, and only the deliberate solos go dark', () => {
    const { window } = loadClassic('js/showDirector.js');
    const looks = window.ShowDirector._buildLooks();
    const movements = window.ShowDirector._buildMovements();

    // A dark wall is a composition tool for SOLO cues. These are the only looks allowed to keep
    // it off, each for a stated reason; a new look that goes dark has to be added here on purpose.
    const darkOnPurpose = {
        deepBlue: 'negative space: the mirror ball alone',
        eclipse: 'the mirror ball alone',
        theVoid: 'near-total collapse of the comedown',
        bdFall: 'the floor drops out of the breakdown',
        silence: 'blackout',
        liquidPlane: 'the laser sheet solo (pinned by the e2e exclusivity check)',
        beamsOnly: 'pure volumetric geometry; sets up the hit that follows',
        whiteChase: 'strobe-only: nothing else may add flash area',
        strobeHeartbeat: 'strobe-only',
        strobeFloor: 'strobe-only',
        strobeOffbeat: 'strobe-only'
    };
    for (const [name, look] of Object.entries(looks)) {
        if (!look.ledWallActive) assert.ok(name in darkOnPurpose, `look "${name}" goes dark without being a deliberate solo`);
        if (look.ledLevel !== undefined) assert.ok(look.ledLevel >= 0 && look.ledLevel <= 1, `${name}: ledLevel is not 0..1`);
    }
    // Every look that DOES light the wall as an accompaniment declares its pattern, because a
    // look that omits it inherits whatever the previous cue left running.
    for (const [name, look] of Object.entries(looks)) {
        if (look.ledWallActive && look.ledLevel !== undefined && look.ledLevel < 1) {
            assert.ok(Number.isInteger(look.ledPattern), `${name}: a dimmed wall must name its pattern`);
        }
        // Strobe-only solos must never gain a wall: it would add flash area to the strobes.
        if (look.strobeSync && !look.lightsActive && !look.lasersActive) {
            assert.ok(!look.ledWallActive || look.ledLevel !== undefined, `${name}: a strobe look lit the wall at full strength`);
        }
    }

    let on = 0, total = 0;
    for (const [name, movement] of Object.entries(movements)) {
        let movementOn = 0, movementTotal = 0;
        for (const cue of movement.cues) {
            movementTotal += cue.bars;
            if (looks[cue.look].ledWallActive) movementOn += cue.bars;
        }
        on += movementOn; total += movementTotal;
        assert.ok(movementOn / movementTotal >= 0.4,
            `${name}: the wall is lit for only ${(100 * movementOn / movementTotal).toFixed(0)}% of the movement`);
    }
    assert.ok(on / total >= 0.6, `the wall is lit for only ${(100 * on / total).toFixed(0)}% of the show (was 24%)`);
    assert.equal(movements.pulse.cues.find(cue => cue.look === 'theWave').bars, 38,
        'the Underground Sequence must have its full 38-bar solo');
});

test('the LED wall is one mesh whose texels fill each panel with its colour', () => {
    const { window } = loadClassic('js/club/08-animation-fixtures.js', { VRClubAnimationCore: class {} });
    const flush = window.VRClubAnimationFixtures.prototype._flushLedWall;
    const cols = 4, rows = 3;
    const makeClub = useFloat => {
        const updates = [];
        const wall = {
            cols, rows, useFloat,
            buffer: useFloat
                ? new Float32Array(cols * rows * 4)
                : new Uint8Array(cols * rows * 4),
            texture: { update: data => updates.push(data) }
        };
        const ledPanels = [];
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                ledPanels.push({ row, col, material: { emissiveColor: { r: col / 4, g: row / 4, b: 1.6 } } });
            }
        }
        return { club: { _ledWall: wall, ledPanels }, wall, updates };
    };

    // Float texture: values above 1 survive, because they are what drives the glow.
    let { club, wall, updates } = makeClub(true);
    flush.call(club);
    assert.equal(updates.length, 1, 'one texture upload per frame, not one per panel');
    const texel = (row, col) => {
        const index = (row * cols + col) * 4;
        return Array.from(wall.buffer.slice(index, index + 4)).map(v => +v.toFixed(4));
    };
    assert.deepEqual(texel(2, 3), [0.75, 0.5, 1.6, 1]);
    assert.deepEqual(texel(0, 0), [0, 0, 1.6, 1]);

    // 8-bit fallback clamps to what the screen shows anyway.
    ({ club, wall, updates } = makeClub(false));
    flush.call(club);
    const byteIndex = (2 * cols + 3) * 4;
    assert.deepEqual(Array.from(wall.buffer.slice(byteIndex, byteIndex + 4)), [191, 127, 255, 255]);

    // A club without a wall (modular build, early frames) is a no-op rather than a crash.
    assert.doesNotThrow(() => flush.call({ ledPanels: [] }));
});
test('box UVs are metric and upright: a tile covers the same metres on every wall, whatever its size', () => {
    const BABYLON = makeBabylonStub();
    BABYLON.VertexBuffer = { PositionKind: 'position', NormalKind: 'normal', UVKind: 'uv' };
    const { window } = loadClassic('js/club/03-rendering.js', { BABYLON, VRClubLifecycle: class {} });
    const apply = window.VRClubRendering.prototype._applyWorldUVs;
    // A 0.5 x 10 x 45 m side wall: the +x face has normal (1,0,0) and spans z -22.5..22.5, y -5..5.
    const positions = [0.25, 5, 22.5, 0.25, -5, 22.5, 0.25, -5, -22.5, 0.25, 5, -22.5];
    const normals = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
    let uvs = null;
    const mesh = {
        getVerticesData: kind => (kind === 'position' ? positions : normals),
        setVerticesData: (kind, data) => { if (kind === 'uv') uvs = Array.from(data); }
    };
    apply.call({}, mesh, 1.5, { u: 4, v: 2 });
    const [u0, v0, , , u2, v2] = [uvs[0], uvs[1], uvs[2], uvs[3], uvs[4], uvs[5]];
    // 45 m along the wall at 1.5 m per tile and a texture scale of 4 is 7.5 texture units; 10 m up is 3.33.
    assert.ok(Math.abs((u0 - u2) - 45 / (1.5 * 4)) < 1e-6, `U must follow the 45 m run, got ${u0 - u2}`);
    assert.ok(Math.abs((v0 - v2) - 10 / (1.5 * 2)) < 1e-6, `V must follow the 10 m height, got ${v0 - v2}`);
});
test('a dimmed wall is an accompaniment: it scales every pattern, eases in, and resets per look', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', { BABYLON, VRClubAnimationFixtures: class {} });
    const apply = window.VRClubAnimationFinish.prototype._applyLedLevel;
    const panels = Array.from({ length: 6 }, () => ({
        colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3(1, 0.5, 0.25) }
    }));
    const club = { ledPanels: panels, ledWallLevel: 0.3 };
    const paint = () => panels.forEach(p => { p.material.emissiveColor = p.colorBuffer; p.colorBuffer.set(1, 0.5, 0.25); });
    const brightness = () => panels[0].material.emissiveColor.r;

    // First lit frame of a dimmed look: dark, not a pop. It then eases to the target level.
    paint(); apply.call(club, 10);
    assert.ok(brightness() < 0.02, 'a dimmed wall must not pop on');
    let t = 10;
    for (let i = 0; i < 60; i++) { t += 1 / 60; paint(); apply.call(club, t); }
    assert.ok(brightness() > 0.2 && brightness() <= 0.3 + 1e-9, `after a second the wall should be near 0.3, got ${brightness().toFixed(3)}`);
    for (let i = 0; i < 240; i++) { t += 1 / 60; paint(); apply.call(club, t); }
    assert.ok(Math.abs(brightness() - 0.3) < 0.01, 'the dimmed wall must settle at its level');
    assert.ok(Math.abs(panels[0].material.emissiveColor.g - 0.15) < 0.01, 'dimming must scale every channel, keeping the colour');

    // The wall switching off and back on (the pass is not called while it is dark) restarts the ease.
    t += 5; paint(); apply.call(club, t);
    assert.ok(brightness() < 0.02, 'a re-lit dimmed wall must fade in again');

    // A full-strength look is exactly as it was: no ease, no scaling, instantly at 1.
    club.ledWallLevel = 1;
    t += 0.1; paint(); apply.call(club, t);
    assert.equal(brightness(), 1, 'a full-strength wall must be untouched');
    // Going from full strength to a dimmed look EASES down to the level; it does not drop to black.
    club.ledWallLevel = 0.5;
    t += 0.016; paint(); apply.call(club, t);
    assert.ok(brightness() > 0.8 && brightness() < 1, 'a dimmed look after a full-strength one must ease down, not pop');
    for (let i = 0; i < 300; i++) { t += 1 / 60; paint(); apply.call(club, t); }
    assert.ok(Math.abs(brightness() - 0.5) < 0.01, 'and settle at its own level');
});

test('the Show Director resolves ledLevel per look and never leaks the dimmed level', () => {
    const { window } = loadClassic('js/showDirector.js');
    const club = { vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous', setLedHarmony() {}, unlockHue() {} } };
    const director = new window.ShowDirector(club);
    director._applyLook(director.looks.sideways);
    assert.equal(club.ledWallLevel, director.looks.sideways.ledLevel, 'a dimmed look must set the wall level');
    assert.ok(club.ledWallLevel < 1, 'sideways must be a dimmed accompaniment');
    director._applyLook(director.looks.theClimb);
    assert.equal(club.ledWallLevel, 1, 'a look that omits ledLevel must be full strength, not inherit the last dim');
    assert.equal('ledLevel' in club, false, 'the look key must not be written onto the club');
});

test('wall brightness is an independent trim, preserves cue levels, caps Safe Mode and honours blackout immediately', () => {
    const BABYLON = makeBabylonStub();
    const apply = loadClassic('js/club/09-animation-finish.js', { BABYLON, VRClubAnimationFixtures: class {} })
        .window.VRClubAnimationFinish.prototype._applyLedLevel;
    const panel = { colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } };
    const club = { ledPanels: [panel], ledWallLevel: 0.5, ledWallBrightness: 2, masterIntensity: 1,
        spotBrightness: 0, laserBrightness: 0, laserSheetBrightness: 0 };
    let time = 0;
    const step = () => {
        panel.material.emissiveColor.set(0.4, 0.2, 0.1);
        apply.call(club, time += 1 / 60);
        return panel.material.emissiveColor.r;
    };
    for (let i = 0; i < 600; i++) step();
    assert.ok(Math.abs(step() - 0.4) < 0.001, 'wall boost must multiply its own cue level');
    assert.equal(club.ledWallLevel, 0.5);
    club.photosensitiveSafeMode = true;
    assert.ok(step() <= 0.201, 'Safe Mode must remove the boost immediately, not after a fade');
    for (let i = 0; i < 600; i++) step();
    assert.ok(Math.abs(step() - 0.2) < 0.001);
    assert.equal(club.ledWallBrightness, 2, 'Safe Mode must retain the chosen trim');
    club.masterIntensity = 0;
    assert.equal(step(), 0);
    club.masterIntensity = 1;
    club.ledWallBrightness = 0;
    assert.equal(step(), 0);
    const show = new (loadClassic('js/showDirector.js').window.ShowDirector)(club);
    for (const look of Object.values(show.looks)) {
        show._applyLook(look);
        assert.equal(club.ledWallBrightness, 0, 'a cue replaced the personal fixture trim');
        assert.equal(club.spotBrightness, 0);
        assert.equal(club.laserBrightness, 0);
        assert.equal(club.laserSheetBrightness, 0);
    }
});

test('the automatic show deliberately composes mirror-ball rays and spots-only looks', () => {
    const { window } = loadClassic('js/showDirector.js');
    const club = {
        vjManualMode: false,
        photosensitiveSafeMode: false,
        mirrorBallRaysActive: false,
        vjDirector: { paletteMode: 'analogous', setLedHarmony() {}, unlockHue() {} }
    };
    const director = new window.ShowDirector(club);
    const mirrorLooks = Object.entries(director.looks).filter(([, look]) => look.mirrorBallActive);
    assert.ok(mirrorLooks.length > 0);
    for (const [name, look] of mirrorLooks) {
        assert.equal(typeof look.mirrorBallRaysActive, 'boolean', `${name} does not choose a mirror-ray mode`);
    }
    assert.ok(mirrorLooks.some(([, look]) => look.mirrorBallRaysActive), 'no automatic look uses the full mirror rays');
    assert.ok(mirrorLooks.some(([, look]) => !look.mirrorBallRaysActive), 'no automatic look keeps only reflected spots');

    director._applyLook(director.looks.deepBlue);
    assert.equal(club.mirrorBallRaysActive, true, 'a manual spots-only choice leaked into the full-ray look');
    director._applyLook(director.looks.eclipse);
    assert.equal(club.mirrorBallRaysActive, false);
    director._applyLook(director.looks.firstLight);
    assert.equal(club.mirrorBallRaysActive, true, 'a non-mirror look did not clear specialist ray state');
});

test('photosensitive safe mode force-clears strobes in every look', () => {
    const { window } = loadClassic('js/showDirector.js');
    const club = {
        vjManualMode: false,
        photosensitiveSafeMode: true,
        strobesActive: true,
        vjDirector: { paletteMode: 'analogous' }
    };
    const director = new window.ShowDirector(club);
    for (const name of Object.keys(director.looks)) {
        club.strobesActive = true;
        director._applyLook(director.looks[name]);
        assert.equal(club.strobesActive, false, `look "${name}" left strobes on in safe mode`);
    }
});

test('NOCTURNE includes recurring single-subject lighting looks', () => {
    const { window } = loadClassic('js/showDirector.js');
    const director = new window.ShowDirector({
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous' }
    });
    const expectedSolo = {
        deepBlue: 'mirrorBallActive',
        eclipse: 'mirrorBallActive',
        driftAway: 'lightsActive',
        firstLight: 'lightsActive',
        theWave: 'ledWallActive',
        crossfire: 'lasersActive',
        sideways: 'lightsActive',
        beamsOnly: 'lasersActive',
        heldBreath: 'ledWallActive',
        liquidPlane: 'laserSheetActive',
        ceilingSidewash: 'laserSheetActive',
        ceilingDip: 'laserSheetActive',
        whiteChase: 'strobesActive',
        strobeHeartbeat: 'strobesActive',
        strobeFloor: 'strobesActive',
        strobeOffbeat: 'strobesActive',
        laserStorm: 'lasersActive',
        theVoid: 'mirrorBallActive'
    };
    const headlineSystems = [
        'lightsActive', 'lasersActive', 'laserSheetActive',
        'strobesActive', 'mirrorBallActive', 'ledWallActive'
    ];
    // A wall run below full strength (<= 0.85) is an ACCOMPANIMENT (lit and moving, but quiet enough
    // that the beams stay the subject), not a second headline. This is what lets the wall be on
    // under a single-subject look without breaking the one-idea-at-a-time rule.
    // A strobe on the bar (one hit per bar, about 0.5 a second) is likewise an ACCENT that builds
    // tension under another subject; a faster or solo strobe is still a headline.
    const otherHeadline = (look) => ['lightsActive', 'lasersActive', 'laserSheetActive', 'mirrorBallActive']
        .some(system => look[system] === true);
    const isHeadline = (look, key) => look[key] === true &&
        !(key === 'ledWallActive' && look.ledLevel !== undefined && look.ledLevel <= 0.85) &&
        !(key === 'strobesActive' && look.strobeSync === 'bar' && otherHeadline(look));

    for (const [name, expected] of Object.entries(expectedSolo)) {
        const active = headlineSystems.filter(key => isHeadline(director.looks[name], key));
        assert.deepEqual(active, [expected], `look "${name}" is not an exclusive ${expected} moment`);
    }

    const runningOrder = Object.values(director.movements).flatMap(movement => movement.cues.map(cue => cue.look));
    assert.equal(runningOrder.filter(name => name === 'whiteChase').length, 1, 'strobe chase belongs only in the peak');
    let totalBars = 0;
    let soloBars = 0;
    for (const [name, movement] of Object.entries(director.movements)) {
        for (const cue of movement.cues) {
            const look = director.looks[cue.look];
            const activeCount = headlineSystems.filter(key => isHeadline(look, key)).length;
            totalBars += cue.bars;
            if (activeCount <= 1) soloBars += cue.bars;
            if (look.mirrorBallActive) assert.equal(activeCount, 1, `${cue.look} crowds out the mirror ball`);
            if (name === 'ignition' && activeCount > 1) assert.ok(cue.bars <= 2, 'layered peak lasts too long');
        }
    }
    assert.ok(soloBars / totalBars >= 0.8, 'single-focus looks should dominate the show');
    director._energy = 0.5;
    director._movementName = 'ignition';
    director._movement = director.movements.ignition;
    director._barsSinceMovement = 100;
    assert.equal(director._pickMovement(), 'pulse', 'sustained energy must not loop the peak');
    director._enterMovement('pulse');
    assert.equal(director._pickMovement(), 'pulse', 'recovery cannot be skipped');
    director._barsSinceMovement = director.movements.pulse.cues.reduce((bars, cue) => bars + cue.bars, 0);
    assert.equal(director._pickMovement(), 'ignition', 'a later peak remains available');
    const sheetLooks = ['liquidPlane', 'ceilingSidewash', 'ceilingDip'];
    assert.ok(runningOrder.filter(name => sheetLooks.includes(name)).length >= 5, 'laser sheet is not recurring');
    for (const movement of Object.values(director.movements)) {
        assert.ok(movement.cues.some(cue => sheetLooks.includes(cue.look)),
            `${movement.title} has no laser-sheet cue`);
    }
    // Every sheet look fires BOTH truss projectors; the motion axis is what varies.
    assert.deepEqual(
        sheetLooks.map(name => [director.looks[name].laserSheetOrigin, director.looks[name].laserSheetMotion]),
        [['both', 'vertical'], ['both', 'lateral'], ['both', 'vertical']]
    );
    // The source only hangs from the truss; nothing may mount it behind the LED wall.
    for (const look of Object.values(director.looks)) {
        if ('laserSheetOrigin' in look) assert.match(look.laserSheetOrigin, /^(both|ceiling(Left|Right))$/);
    }
});

test('both truss projectors emit a sheet together, mirrored; a single side parks the other', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const effects = loadClassic('js/club/06-effects.js', { BABYLON, VRClubFixtures: class {} }).window.VRClubEffects.prototype;
    const core = loadClassic('js/club/07-animation-core.js', { BABYLON, VRClubEffects: class {} });
    const animate = core.window.VRClubAnimationCore.prototype.updateLaserSheet;

    const makeMount = x => ({
        housing: { position: new BABYLON.Vector3(x, 7.55, -16), rotation: new BABYLON.Vector3(0, 0, 0) },
        aperture: { material: { emissiveColor: null } }
    });
    const mat = { alpha: 0, emissiveColor: null, opacityTexture: { vOffset: 0, uOffset: 0 } };
    const fan = () => ({ isVisible: false, material: mat, parent: null });
    const club = Object.create(effects);
    Object.assign(club, {
        laserSheetActive: true, laserSheetMotion: 'lateral', laserSheetOrigin: 'both',
        _laserApertureOff: new BABYLON.Color3(0, 0, 0),
        cachedColors: {
            red: new BABYLON.Color3(1, 0, 0),
            green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1)
        },
        currentColorIndex: 1, currentSpotColor: new BABYLON.Color3(0, 1, 0),
        _laserSheetMounts: { ceilingLeft: makeMount(-6), ceilingRight: makeMount(6) },
        laserSheet: fan(), laserSheetHaze: fan(), _laserSheetFanB: { sheet: fan(), haze: fan() },
        laserSpeed: 1, kickPulse: 0,
        _poseLaserSheet: core.window.VRClubAnimationCore.prototype._poseLaserSheet,
        _laserColor: core.window.VRClubAnimationCore.prototype._laserColor
    });
    club.laserSheetSource = club._laserSheetMounts.ceilingLeft.housing;
    club.laserAperture = club._laserSheetMounts.ceilingLeft.aperture;
    const frame = time => animate.call(club, { time, audio: { average: 0.5 } });

    // BOTH: two fans visible, two lit slits, the right projector mirrors the left's yaw.
    club.configureLaserSheetVariant();
    frame(3);
    const left = club._laserSheetMounts.ceilingLeft, right = club._laserSheetMounts.ceilingRight;
    assert.equal(club.laserSheet.isVisible, true);
    assert.equal(club._laserSheetFanB.sheet.isVisible, true, 'the right fan never lit');
    assert.equal(club._laserSheetFanB.haze.isVisible, true);
    assert.notEqual(left.aperture.material.emissiveColor, club._laserApertureOff);
    assert.notEqual(right.aperture.material.emissiveColor, club._laserApertureOff, 'the right slit stayed dark');
    assert.ok(Math.abs(right.housing.rotation.y + left.housing.rotation.y) < 1e-9, 'the right fan does not mirror the left');
    frame(9);
    assert.ok(Math.abs(right.housing.rotation.y + left.housing.rotation.y) < 1e-9);
    // Not a copy: the right projector trails the left's pitch.
    club.laserSheetMotion = 'vertical';
    frame(5);
    assert.notEqual(right.housing.rotation.x, left.housing.rotation.x);

    // One side only: the other fan is hidden and its slit dark.
    club.laserSheetOrigin = 'ceilingRight';
    club.configureLaserSheetVariant();
    frame(3);
    assert.equal(club.laserSheetSource, right.housing, 'the lead projector did not move to the right');
    assert.equal(club.laserSheet.parent, right.housing);
    assert.equal(club._laserSheetFanB.sheet.isVisible, false);
    assert.equal(left.aperture.material.emissiveColor, club._laserApertureOff);

    // Back to both, then off: every fan and slit goes dark.
    club.laserSheetOrigin = 'both';
    club.configureLaserSheetVariant();
    assert.equal(club.laserSheetSource, left.housing);
    club.laserSheetActive = false;
    frame(4);
    assert.equal(club.laserSheet.isVisible, false);
    assert.equal(club._laserSheetFanB.sheet.isVisible, false);
    assert.equal(right.aperture.material.emissiveColor, club._laserApertureOff);
});

test('NOCTURNE color lock aligns the LED wall and mirror ball to the master hue', () => {
    const { window } = loadClassic('js/showDirector.js');
    const masterColor = { r: 0.2, g: 0.7, b: 1 };
    const club = {
        vjManualMode: false,
        photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous' },
        currentSpotColor: masterColor
    };
    const director = new window.ShowDirector(club);
    director._cue = { look: 'chromaticRoom', bars: 4 };
    director._cueStartBar = 0;
    director._barCounter = 0;
    director._beatInBar = 0;
    director._applyLook(director.looks.chromaticRoom);
    director._applyContinuous({ beatEnvelope: 1, blackoutUntil: 0 }, { hasAudio: false });

    assert.equal(club.colorLockActive, true);
    assert.equal(club.ledShowColor, masterColor);
    assert.equal(club.mirrorBallSpotlightColor, masterColor);
});

test('VJDirector envelope and intensity follow wall-clock time at any refresh rate', () => {
    const settle = (hz) => {
        let clock = 10000;
        const { window } = loadClassic('js/vjDirector.js', {
            BABYLON: makeBabylonStub(),
            performance: { now: () => clock }
        });
        const club = { vjBPM: 128, dtScale: 60 / hz };
        const director = new window.VJDirector(club);
        director.lastBeatAt = clock;
        director.beatEnvelope = 1;
        director.masterIntensity = 0;
        director.targetMasterIntensity = 1;
        director.blackoutUntil = 0;
        // 0.1 s: shorter than one beat at 128 BPM, so no synthetic beat re-punches.
        for (let frame = 0; frame < hz / 10; frame++) {
            clock += 1000 / hz;
            director.update(clock / 1000, { hasAudio: false });
        }
        return { envelope: director.beatEnvelope, intensity: director.masterIntensity };
    };
    const at60 = settle(60);
    const at120 = settle(120);
    assert.ok(Math.abs(at60.envelope - at120.envelope) < 1e-9,
        `beat envelope depends on refresh rate: ${at60.envelope} vs ${at120.envelope}`);
    assert.ok(Math.abs(at60.intensity - at120.intensity) < 1e-9,
        `master intensity depends on refresh rate: ${at60.intensity} vs ${at120.intensity}`);
});

test('the LED wall can sit a harmony away from the beams, and the show resets it per look', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const club = { vjBPM: 128, currentSpotColor: new BABYLON.Color3(1, 0, 0) };
    const vj = new window.VJDirector(club);
    vj.masterHue = 0;                                 // red beams
    const near = (c, r, g, b) => Math.abs(c.r - r) < 0.01 && Math.abs(c.g - g) < 0.01 && Math.abs(c.b - b) < 0.01;

    vj.setLedHarmony('match');
    assert.equal(club.ledShowColor, club.currentSpotColor, 'matching must still alias the beam colour');
    vj.setLedHarmony('complement');
    assert.ok(near(club.ledShowColor, 0, 1, 1), 'the complement of red is cyan');
    const shared = club.ledShowColor;
    vj.setLedHarmony('triad');
    assert.ok(near(club.ledShowColor, 0, 1, 0), 'a triad partner of red is green');
    assert.equal(club.ledShowColor, shared, 'the harmony colour must be one reused object (no per-frame allocation)');

    // `follow` joins the lasers: whatever partner the look's palette gives them.
    vj.paletteMode = 'complementary'; vj.setLedHarmony('follow');
    assert.ok(near(club.ledShowColor, 0, 1, 1), 'follow + complementary = the laser partner (cyan)');
    vj.paletteMode = 'triad'; vj.setLedHarmony('follow');
    assert.ok(near(club.ledShowColor, 0, 1, 0), 'follow + triad = the laser partner (green)');

    // A hue change from the phrase rotation carries the wall with it.
    vj.setLedHarmony('complement');
    vj.masterHue = 0.25;
    vj.refreshLedColor();
    assert.ok(near(club.ledShowColor, 0.5, 0, 1), 'the wall must follow the master hue (0.25 + 0.5 = violet)');
    vj.setLedHarmony('nonsense');
    assert.equal(vj.ledHarmony, 'match', 'an unknown harmony must fall back to matching');

    // Every look's harmony is a real one, ShowDirector and VJDirector agree on the names,
    // and every look resets (a look that omits it must not inherit the last cue's contrast).
    const { window: showWindow } = loadClassic('js/showDirector.js');
    const names = new Set([...Object.keys(window.VJDirector.LED_HARMONIES), 'follow']);
    assert.deepEqual([...showWindow.ShowDirector.LED_HARMONY_NAMES].sort(), [...names].sort());
    const looks = showWindow.ShowDirector._buildLooks();
    for (const [name, look] of Object.entries(looks)) {
        if (look.ledHarmony !== undefined) assert.ok(names.has(look.ledHarmony), `${name} has an unknown ledHarmony`);
        if (look.colorLock) assert.equal(look.ledHarmony, undefined, `${name}: colorLock overrides ledHarmony, so setting both is a lie`);
    }
    assert.equal(looks.theClimb.ledHarmony, 'complement');
    const applied = [];
    const director = new showWindow.ShowDirector({
        vjManualMode: false, photosensitiveSafeMode: false,
        vjDirector: { paletteMode: 'analogous', setLedHarmony: h => applied.push(h), unlockHue() {} }
    });
    applied.length = 0;                               // the constructor applies the opening look itself
    director._applyLook(director.looks.theClimb);
    director._applyLook(director.looks.theWave);
    assert.deepEqual(applied, ['complement', 'match'], 'a look without ledHarmony must reset the wall to matching');
});

test('VJDirector converges on BPM from synthetic onset intervals', () => {
    const { window } = loadClassic('js/vjDirector.js', { BABYLON: makeBabylonStub() });
    const club = { vjBPM: 128 };
    const director = new window.VJDirector(club);

    for (let beat = 0; beat < 14; beat++) {
        director._registerBeat(1000 + beat * 500, false);
    }

    assert.ok(Math.abs(director.bpm - 120) < 1, `expected about 120 BPM, got ${director.bpm}`);
    assert.equal(director.beatNumber, 14);
});

test('VJDirector publishes one phrase palette to the LED wall and mirror ball', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const mirrorColors = [
        new BABYLON.Color3(1, 0, 0),
        new BABYLON.Color3(0, 1, 0)
    ];
    const club = {
        vjBPM: 128,
        cachedColors: {},
        spotColorList: mirrorColors,
        mirrorBallColors: mirrorColors,
        mirrorBallColorIndex: 0
    };
    const director = new window.VJDirector(club);
    director.beatNumber = 16;

    director._applyPalette();

    assert.ok(club.ledShowColor instanceof BABYLON.Color3);
    assert.equal(club.ledShowColor.r, club.currentSpotColor.r);
    assert.equal(club.ledShowColor.g, club.currentSpotColor.g);
    assert.equal(club.ledShowColor.b, club.currentSpotColor.b);
    assert.equal(club.mirrorBallColorIndex, 1);
    assert.equal(club.mirrorBallSpotlightColor, mirrorColors[1]);
});

test('VJDirector keeps the bar grid counting through a kick-less breakdown', () => {
    let clock = 10000;
    const { window } = loadClassic('js/vjDirector.js', {
        BABYLON: makeBabylonStub(),
        performance: { now: () => clock }
    });
    const director = new window.VJDirector({ vjBPM: 128, dtScale: 1 });
    const silentKick = { hasAudio: true, bass: 0.05, mid: 0.2, treble: 0.1 };

    // Three seconds of melody with no kick at all.
    for (let frame = 0; frame < 180; frame++) {
        clock += 1000 / 60;
        director.update(clock / 1000, silentKick);
    }
    assert.ok(director.beatNumber >= 4 && director.beatNumber <= 7,
        `the flywheel lost the grid: ${director.beatNumber} beats in 3 s at 128 BPM`);
    assert.equal(director.realOnsetCount, 0, 'flywheel beats must not count as kicks');
    assert.equal(director.onsetStreak, 0);

    // Real kicks build a streak; a long gap restarts it.
    director._registerBeat(clock + 500, false);
    director._registerBeat(clock + 1000, false);
    director._registerBeat(clock + 1500, false);
    assert.equal(director.onsetStreak, 3);
    assert.equal(director.realOnsetCount, 3);
    director._registerBeat(clock + 6000, false);
    assert.equal(director.onsetStreak, 1);
});

test('a look can pin the master hue until the next look releases it', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const colors = [new BABYLON.Color3(1, 0, 0), new BABYLON.Color3(0, 1, 0)];
    const club = { vjBPM: 128, cachedColors: {}, spotColorList: colors, mirrorBallColors: colors, mirrorBallColorIndex: 0 };
    const director = new window.VJDirector(club);

    director.setMasterHue(0.08);
    director.beatNumber = 16;
    director._applyPalette();
    assert.equal(director.masterHue, 0.08, 'a pinned hue was rotated');
    assert.ok(Math.abs(club.currentSpotColor.r - 1) < 1e-9 && club.currentSpotColor.g < 0.5 && club.currentSpotColor.b === 0,
        'the pinned hue did not reach the rig as amber');

    director.unlockHue();
    director.beatNumber = 32;
    director._applyPalette();
    assert.notEqual(director.masterHue, 0.08, 'the hue stayed pinned after unlock');
});

test('NOCTURNE plays a breakdown arc while the kick is gone and releases when it returns', () => {
    let clock = 100000;
    const { window } = loadClassic('js/showDirector.js', { performance: { now: () => clock } });
    const makeShow = (safe = false) => {
        const vj = {
            paletteMode: 'analogous', bpm: 120, beatNumber: 0, beatEnvelope: 0, blackoutUntil: 0,
            realOnsetCount: 64, lastRealOnsetAt: clock, onsetStreak: 8, hue: null,
            setMasterHue(h) { this.hue = h; }, unlockHue() { this.hue = null; }
        };
        const club = { vjManualMode: false, photosensitiveSafeMode: safe, vjDirector: vj };
        return { vj, club, show: new window.ShowDirector(club) };
    };
    const beats = (ctx, n, audio = { hasAudio: true, bass: 0.4, mid: 0.3, treble: 0.1 }, kick = false) => {
        for (let i = 0; i < n; i++) {
            clock += 500;                       // 120 BPM
            ctx.vj.beatNumber++;
            if (kick) { ctx.vj.lastRealOnsetAt = clock; ctx.vj.realOnsetCount++; }
            ctx.show.update(clock / 1000, audio);
        }
    };

    const ctx = makeShow();
    // A groove with a kick on every beat, then the kick leaves.
    beats(ctx, 12, undefined, true);
    assert.equal(ctx.show._setPiece, null, 'a steady groove was mistaken for a breakdown');
    beats(ctx, 24);
    assert.equal(ctx.show._setPiece, ctx.show.setPieces.breakdown, 'two kick-less bars did not start the breakdown');
    assert.equal(ctx.vj.hue, 0.64, 'the breakdown opens in cold blue');

    // It develops with the bars instead of looping one look.
    beats(ctx, 4 * 5);
    assert.equal(ctx.club.laserSheetActive, true, 'the sheet never arrived');
    beats(ctx, 4 * 20);
    assert.equal(ctx.show._cue.look, 'bdRise', 'the breakdown never began to rise');
    assert.equal(ctx.vj.hue, 0.90);
    assert.equal(ctx.club.strobesActive === true, false, 'the breakdown must stay strobe-free');

    // The kick returns: two in a row release, re-lock the grid and fire the hit.
    clock += 500;
    ctx.vj.beatNumber++;
    ctx.vj.lastRealOnsetAt = clock;
    ctx.vj.realOnsetCount += 2;
    ctx.vj.onsetStreak = 2;
    ctx.show.update(clock / 1000, { hasAudio: true, bass: 0.7, mid: 0.4, treble: 0.2 });
    assert.equal(ctx.show._setPiece, ctx.show.setPieces.release);
    assert.equal(ctx.show._beatInBar, 1, 'the grid was not re-locked to the returning kick');
    assert.equal(ctx.club.strobesActive, true);
    assert.equal(ctx.club.lasersActive, true);
    assert.equal(ctx.vj.hue, null, 'the release must hand the colour back to the palette');
    beats(ctx, 4);
    assert.equal(ctx.show._setPiece, null);
    assert.equal(ctx.show._movementName, 'ignition', 'the release must land in the peak');

    // A groove has to be re-established before another breakdown can be declared.
    beats(ctx, 24);
    assert.notEqual(ctx.show._setPiece, ctx.show.setPieces.breakdown);

    // Safe Mode: the hit loses its strobes like every other look.
    const safe = makeShow(true);
    safe.show._applyLook(safe.show.looks.releaseHit);
    assert.equal(safe.club.strobesActive, false);
});

test('forcing a section clears stale breakdown evidence but still detects a new kick-less passage', () => {
    const clock = 100000;
    const { window } = loadClassic('js/showDirector.js', { performance: { now: () => clock } });
    const vj = {
        bpm: 120, beatNumber: 0, realOnsetCount: 64, lastRealOnsetAt: clock - 10000,
        setMasterHue() {}, unlockHue() {}
    };
    const show = new window.ShowDirector({ vjManualMode: false, vjDirector: vj });
    show._hasAudio = true;
    assert.equal(show._shouldBreakdown(), true);
    show._beginSetPiece('breakdown', 'afterglow');
    assert.equal(show.forceMovement('pulse'), true);
    show._onBar();
    assert.equal(show._setPiece, null, 'the previous passage immediately hijacked the selected section');
    assert.equal(show._setPieceThen, null);
    vj.realOnsetCount += 32;
    show._onBar();
    assert.equal(show._setPiece, show.setPieces.breakdown, 'a fresh groove must still enable breakdown detection');
});

test('a breakdown ends in AFTERGLOW when the music stops, but survives a one-beat gap', () => {
    let clock = 100000;
    const { window } = loadClassic('js/showDirector.js', { performance: { now: () => clock } });
    const vj = {
        paletteMode: 'analogous', bpm: 120, beatNumber: 0, beatEnvelope: 0, blackoutUntil: 0,
        realOnsetCount: 64, lastRealOnsetAt: clock, onsetStreak: 8,
        setMasterHue() {}, unlockHue() {}
    };
    const show = new window.ShowDirector({ vjManualMode: false, photosensitiveSafeMode: false, vjDirector: vj });
    const step = (audio, ms = 500) => { clock += ms; vj.beatNumber++; show.update(clock / 1000, audio); };
    const music = { hasAudio: true, bass: 0.4, mid: 0.3, treble: 0.1 };
    const nothing = { hasAudio: false, bass: 0, mid: 0, treble: 0 };

    for (let i = 0; i < 36; i++) step(music);
    assert.equal(show._setPiece, show.setPieces.breakdown);
    step(nothing);                              // the classic empty beat before a drop
    step(music);
    assert.equal(show._setPiece, show.setPieces.breakdown, 'a one-beat gap ended the breakdown');
    for (let i = 0; i < 12; i++) step(nothing); // the music really stopped
    assert.equal(show._setPiece, null);
    assert.equal(show._movementName, 'afterglow');
});

test('the LED wall lifts on the kick, and a bare wall renders as before', () => {
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON: makeBabylonStub() });
    const panel = () => ({ colorBuffer: { r: 0, g: 0, b: 0 }, material: {} });
    const paint = (self, brightness) => {
        const p = panel();
        window.LEDPatterns.updateLEDPanel.call(self, p, { r: 1, g: 0.5, b: 0 }, brightness);
        return p.material.emissiveColor;
    };
    assert.deepEqual({ ...paint({}, 1) }, { r: 1, g: 0.5, b: 0 });
    assert.deepEqual({ ...paint({}, 0.5) }, { r: 0.5, g: 0.25, b: 0 });
    assert.deepEqual({ ...paint({ _ledLift: 1.5 }, 1) }, { r: 1.5, g: 0.75, b: 0 }, 'full-bright panels ignored the kick');
    assert.deepEqual({ ...paint({ _ledLift: 1.5 }, 0) }, { r: 0, g: 0, b: 0 }, 'a dark panel must stay dark');
});

test('crowd instances expand to the active tier without duplicating dancers', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON,
        VRClubUI: class {}
    });
    const club = {
        npcAvatars: [],
        _crowdSourceContainers: ['source-a'],
        _availableCrowdSources: ['source-a'],
        _crowdSlots: [
            { x: 0, z: 0, src: 0, height: 1.7, facing: 0 },
            { x: 1, z: 1, src: 0, height: 1.8, facing: 0.1 },
            { x: 2, z: 2, src: 0, height: 1.9, facing: 0.2 }
        ],
        _spawnAvatar(source, name) {
            this.npcAvatars.push({ source, name });
        }
    };

    window.VRClubAudioCrowd.prototype._spawnCrowdTo.call(club, 2);
    window.VRClubAudioCrowd.prototype._spawnCrowdTo.call(club, 3);
    window.VRClubAudioCrowd.prototype._spawnCrowdTo.call(club, 3);

    assert.deepEqual(club.npcAvatars.map(npc => npc.name), ['dancer0', 'dancer1', 'dancer2']);
});

/** The JSON chunk of a GLB, without loading it into a 3D engine. */
function readGlbJson(relativePath) {
    const buffer = readFileSync(join(ROOT, relativePath));
    const length = buffer.readUInt32LE(12);
    return JSON.parse(buffer.subarray(20, 20 + length).toString('utf8'));
}

function readGlbVertexColorBytes(relativePath) {
    const buffer = readFileSync(join(ROOT, relativePath));
    const jsonLength = buffer.readUInt32LE(12);
    const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
    const binaryChunk = 20 + jsonLength;
    const binary = buffer.subarray(binaryChunk + 8, binaryChunk + 8 + buffer.readUInt32LE(binaryChunk));
    const colors = [];
    for (const primitive of json.meshes.flatMap(mesh => mesh.primitives)) {
        const accessorIndex = primitive.attributes.COLOR_0;
        if (accessorIndex === undefined) continue;
        const accessor = json.accessors[accessorIndex];
        const view = json.bufferViews[accessor.bufferView];
        assert.equal(accessor.componentType, 5121);
        assert.equal(accessor.type, 'VEC3');
        const stride = view.byteStride || 3;
        const start = (view.byteOffset || 0) + (accessor.byteOffset || 0);
        for (let index = 0; index < accessor.count; index++) {
            const offset = start + index * stride;
            colors.push(binary[offset], binary[offset + 1], binary[offset + 2]);
        }
    }
    return colors;
}

test('every guest slot asks for a clip its character file carries, inside the room and apart from the others', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    const slots = Crowd.prototype._guestSlots.call({});
    const clipsOf = file => new Set(readGlbJson(`js/models/avatars/${file}`).animations.map(animation => animation.name));

    slots.forEach((slot, index) => {
        const source = Crowd.AVATAR_SOURCES[slot.src];
        assert.ok(source, `slot ${index} points at no source`);
        const file = source.url.split('/').pop();
        assert.match(file, /^club-crowd-/, `slot ${index} must be one of the crowd people, who carry the guest clips`);
        assert.ok(clipsOf(file).has(slot.clip), `slot ${index} wants "${slot.clip}", which ${file} does not carry`);
        assert.ok(Math.abs(slot.x) <= 11.5 && slot.z >= -20 && slot.z <= -5.8, `slot ${index} is outside the room`);
        assert.ok(Number.isFinite(slot.yaw) && slot.height > 1.5 && slot.height < 2, `slot ${index} has an odd pose or height`);
        assert.notEqual(slot.clip, 'Idle_TalkingPhone_Loop', `slot ${index} tries to make a phone call beside the PA`);
        assert.notEqual(slot.clip, 'Idle_FoldArms_Loop', `slot ${index} uses the stiff crossed-arm pose`);
        for (const clip of slot.clips || []) {
            assert.ok(clipsOf(file).has(clip), `slot ${index} keeps "${clip}", which ${file} does not carry`);
        }
        if (slot.clips) assert.ok(slot.clips.includes(slot.clip), `slot ${index} does not keep the clip it starts in`);
        if (!slot.mingles && !slot.barPatron) {
            assert.ok(slot.ambient && slot.ambient.period >= 8,
                `fixed guest ${index} has no slow ambient timing`);
        }
    });
    assert.equal(slots[3].clip, 'Idle_Railing_Loop', 'the balcony guest must put her hands on the railing');
    assert.equal(slots[3].ambient.yawRange || 0, 0, 'ambient attention must not turn the balcony guest away from the rail');
    assert.equal(slots[0].clip, 'Idle_Loop', 'a fixed guest must not talk before a visible partner arrives');
    assert.ok(slots[0].clips.includes('Idle_Talking_Loop'), 'the first guest cannot answer the mingler');
    const hoodie = Crowd.sourceIndex('m4');
    assert.equal(slots.filter(slot => slot.src === hoodie).length, 1, 'the rust-hoodie guest must not appear twice');
    const hoodieYaw = Math.atan2(-slots[0].x, -18 - slots[0].z);
    assert.ok(Math.abs(Math.atan2(Math.sin(slots[0].yaw - hoodieYaw), Math.cos(slots[0].yaw - hoodieYaw))) < 1e-9,
        'the rust-hoodie guest must face the dance floor from his base position');
    assert.equal(slots[5].clip, 'Idle_Loop', 'a one-shot Yes gesture must not be used as a permanent idle');
    const slotsBySource = new Map();
    slots.forEach(slot => {
        const peers = slotsBySource.get(slot.src) || [];
        for (const peer of peers) {
            assert.ok(Math.hypot(slot.x - peer.x, slot.z - peer.z) >= 12,
                'a repeated upper-tier guest look must be placed on the opposite side of the club');
        }
        peers.push(slot);
        slotsBySource.set(slot.src, peers);
    });
    for (let a = 0; a < slots.length; a++) {
        for (let b = a + 1; b < slots.length; b++) {
            const apart = Math.hypot(slots[a].x - slots[b].x, slots[a].z - slots[b].z);
            assert.ok(apart >= 0.9, `guests ${a} and ${b} overlap (${apart.toFixed(2)} m apart)`);
        }
    }

    const tiers = readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8');
    const sizes = [...tiers.matchAll(/guestSize:\s*(\d+)/g)].map(match => Number(match[1]));
    assert.equal(sizes.length, 3, 'every graphics tier must set guestSize');
    assert.ok(sizes.every(size => size <= slots.length) && sizes[0] >= sizes[1] && sizes[1] >= sizes[2],
        'guestSize must not exceed the slots and must fall with the tier');
});

test('the bartender rotates through distinct work activities and rests her hands while talking', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    window.VenueLayout = {
        bar: {
            counter: { xFront: 9.7, xBack: 10.5, top: 1.1 },
            backBar: { xFront: 11.55, shelves: [1.42, 1.86, 2.3] },
            bartender: { x: 10.85, z: -9.9 }
        }
    };
    const snapshots = [];
    const pose = {
        x: 10.85, z: -9.9, lean: 0.12, headYaw: -Math.PI / 2,
        left: { x: 0, y: 0, z: 0 }, right: { x: 0, y: 0, z: 0 }
    };
    const club = Object.assign(Object.create(Crowd.prototype), {
        _bartenderRig: {
            root: { isEnabled: () => true },
            update() {
                snapshots.push({
                    activity: club._bartenderActivity,
                    left: { ...pose.left },
                    right: { ...pose.right },
                    headYaw: pose.headYaw
                });
            }
        },
        _bartenderPose: pose,
        _bartenderWashTime: 0,
        _bartenderActivity: 'wash',
        _bartenderActivityTime: 0,
        _bartenderActivityIndex: 0,
        _barGlass: null
    });
    const sequence = [];
    for (let i = 0; i < 4; i++) {
        club._bartenderActivityTime = 0;
        club._updateBartender(1 / 60, null);
        sequence.push(club._bartenderActivity);
    }
    assert.deepEqual(sequence, ['survey', 'arrange', 'wash', 'wipe']);
    assert.notDeepEqual(snapshots[0].right, snapshots[1].right, 'surveying and arranging use the same hand pose');
    const timer = club._bartenderActivityTime;
    club._updateBartender(1 / 60, {
        activity: 'talk', timer: 5, duration: 10,
        barPatron: { root: { position: { x: 9.2, z: -11.6 } } }
    });
    assert.equal(club._bartenderActivityTime, timer, 'a conversation consumed the background activity timer');
    assert.ok(Math.abs(pose.left.y - window.VenueLayout.bar.counter.top) < 0.12
        && Math.abs(pose.right.y - window.VenueLayout.bar.counter.top) < 0.12,
    'the bartender does not rest her hands near the counter while talking');

    // Working, she looks down at her hands; when the regular lifts her bottle she looks up and across at her.
    club._barPatron = { root: { position: { x: 9.08, z: -11.6 } }, barPatron: { activity: 'idle' } };
    club._bartenderActivity = 'wash';
    club._bartenderActivityTime = 99;
    club._bartenderWashTime = 0;
    club._updateBartender(1 / 60, null);
    assert.ok(pose.headPitch < -0.2, 'she is not looking down at her work');
    assert.ok(Math.abs(pose.headYaw - pose.bodyYaw) < 0.05, 'her head leaves her work with nothing to look at');
    club._barPatron.barPatron.activity = 'drink';
    club._updateBartender(1 / 60, null);
    assert.ok(pose.headPitch > -0.1, 'she keeps staring at her hands while the regular drinks');
    assert.ok(Math.abs(pose.headYaw - pose.bodyYaw) > 0.3, 'she does not turn her head toward the regular');
    assert.ok(Math.abs(pose.eyeY - 1.58) <= 0.006, 'her breathing moves her eyes out of range');
});

test('the bartender\u2019s right hand never crosses her left, in any job, while talking or while serving', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    window.VenueLayout = {
        bar: {
            counter: { xFront: 9.7, xBack: 10.5, top: 1.1 },
            backBar: { xFront: 11.55, shelves: [1.42, 1.86, 2.3] },
            bartender: { x: 10.85, z: -9.9 }
        }
    };
    const hand = () => ({ x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 0, ux: 0, uy: 0, uz: 0 });
    const pose = { x: 10.85, z: -9.9, lean: 0.12, headYaw: 0, left: hand(), right: hand() };
    const frames = [];
    const club = Object.assign(Object.create(Crowd.prototype), {
        _bartenderRig: { root: { isEnabled: () => true }, update() { frames.push({ left: { ...pose.left }, right: { ...pose.right }, yaw: pose.bodyYaw, x: pose.x, z: pose.z }); } },
        _bartenderPose: pose, _bartenderWashTime: 0, _bartenderActivity: 'wash', _bartenderActivityTime: 1e6, _bartenderActivityIndex: 0,
        _barGlass: { counter: { x: 9.85, y: 1.16, z: -10.9 } }
    });
    // Positive means to her right, measured in her own frame.
    const lateral = (h, f) => (h.x - f.x) * Math.cos(f.yaw) - (h.z - f.z) * Math.sin(f.yaw);
    const checkRun = (label, step) => {
        frames.length = 0;
        for (let i = 0; i < 900; i++) step(i);
        for (const f of frames.slice(30)) {
            const gap = lateral(f.right, f) - lateral(f.left, f);
            assert.ok(gap > 0.02, `${label}: her right hand is on her left side of her left hand (${gap.toFixed(3)} m)`);
        }
    };
    for (const activity of Crowd.BARTENDER_ACTIVITIES) {
        club._bartenderActivity = activity;
        checkRun(activity, () => club._updateBartender(1 / 60, null));
    }
    const patron = { root: { position: { x: 9.08, z: -11.6 } } };
    checkRun('talking', () => club._updateBartender(1 / 60, { activity: 'talk', timer: 5, duration: 10, barPatron: patron }));
    for (const stage of ['serve', 'served', 'clear']) {
        let timer = 3;
        checkRun(`serving (${stage})`, () => {
            timer = timer <= 0 ? 3 : timer - 1 / 60;
            club._updateBartender(1 / 60, { activity: stage, timer, duration: 3, barPatron: patron });
        });
    }
    // Whatever she is doing, the palms are turned the right way: flat for the counter, never edge-on to it.
    club._bartenderActivity = 'survey';
    checkRun('survey', () => club._updateBartender(1 / 60, null));
    const palm = frames.at(-1);
    assert.ok(pose.right.uy < 0.5 && pose.left.uy < 0.5, 'her hands rest on the counter with the palms down');
    assert.ok(palm.right.y > 0);
});

test('the bar regular tips her bottle only while it is at her lips', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const tilt = window.VRClubAudioCrowd.barBottleTilt;
    assert.equal(tilt(0), 0, 'the bottle is upright on the bar');
    assert.equal(tilt(0.25), 0, 'it is lifted upright first');
    assert.equal(tilt(0.45), 1, 'it is fully tipped for the sip');
    assert.equal(tilt(0.72), 0, 'it is upright again before it is lowered');
    assert.equal(tilt(0.94), 0, 'it is set down upright');
    let previous = 0;
    for (let p = 0.3; p <= 0.4; p += 0.01) { assert.ok(tilt(p) >= previous - 1e-9, 'the tip eases in monotonically'); previous = tilt(p); }
});

/** The mingling guest, the people on his round, and a club stub that can be stepped a frame at a time. */
function minglerHarness(guestTarget = 8) {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    const slots = Crowd.prototype._guestSlots.call({});
    const makeGroup = name => ({
        name, from: 0, to: 30, isPlaying: false, speedRatio: 1,
        start(loop, ratio) { this.isPlaying = true; this.speedRatio = ratio; },
        stop() { this.isPlaying = false; },
        goToFrame(frame) { this.frame = frame; }
    });
    const npcs = slots.slice(0, guestTarget).map((slot, index) => {
        const groups = new Map((slot.clips || [slot.clip]).map(name => [name, makeGroup(name)]));
        const current = groups.get(slot.clip);
        current.isPlaying = true;
        return {
            name: `guest${index}`,
            root: {
                position: { x: slot.x, y: slot.y || 0, z: slot.z },
                rotation: { y: slot.yaw },
                enabled: true,
                isEnabled() { return this.enabled; }
            },
            animations: [current],
            baseSpeed: 0.9,
            slotYaw: slot.yaw,
            slotClip: slot.clip,
            poses: slot.clips ? { groups, current } : null,
            collider: { position: { x: slot.x, y: 0.85, z: slot.z, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } },
            _shadowIndex: index
        };
    });
    const bartenderGroup = makeGroup('Idle_Talking_Loop');
    bartenderGroup.isPlaying = true;
    npcs.push({
        name: 'bartender',
        root: {
            position: { x: 11, y: 0, z: -9.9 },
            rotation: { y: -Math.PI / 2 },
            enabled: true,
            isEnabled() { return this.enabled; }
        },
        animations: [bartenderGroup],
        baseSpeed: 0.9,
        slotYaw: -Math.PI / 2,
        slotClip: 'Idle_Talking_Loop',
        poses: null
    });
    const club = Object.assign(Object.create(Crowd.prototype), { npcAvatars: npcs });
    const minglerIndex = slots.findIndex(slot => slot.mingles);
    const mingler = npcs[minglerIndex];
    club._startMingling(mingler, slots[minglerIndex]);
    const patronIndex = slots.findIndex(slot => slot.barPatron);
    if (patronIndex >= 0 && npcs[patronIndex]) club._startBarPatron(npcs[patronIndex]);
    const playing = npc => (npc.poses ? npc.poses.current.name : npc.animations[0].name);
    return { Crowd, club, slots, npcs, mingler, minglerIndex, playing };
}

test('mingling guests lean in by turns and return upright after talking', () => {
    const { club, mingler, npcs } = minglerHarness();
    const route = club._minglerRoute();
    const index = route.nodes.findIndex(node => node.guest === 0);
    const node = route.nodes[index], partner = npcs[0];
    mingler.mingle.node = index;
    mingler.root.position.x = node.x;
    mingler.root.position.z = node.z;
    club._minglerArrive(mingler, route, node);
    for (let i = 0; i < 30; i++) club._updateMingler(0.1);
    assert.ok(mingler.root._minglerLean > 0.06);
    assert.ok(partner.root._minglerLean > 0.02);
    assert.ok(mingler.root._minglerLean > partner.root._minglerLean);
    assert.equal(mingler.root.rotation.x, undefined);
    club._minglerDepart(mingler, route);
    for (let i = 0; i < 30; i++) club._updateMingler(0.1);
    assert.equal(mingler.root._minglerLean, 0);
    assert.equal(partner.root._minglerLean, 0);
});

test('the offline mingler uses the dance clip beat anchor and rests when the music has no pulse', () => {
    const CrowdDance = loadClassic('js/crowdDance.js').window.CrowdDance;
    const Crowd = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}, CrowdDance
    }).window.VRClubAudioCrowd;
    const group = name => ({
        name, from: 0, to: 40, isPlaying: false, animatables: [{ masterFrame: 0 }],
        start() { this.isPlaying = true; }, stop() { this.isPlaying = false; },
        goToFrame(frame) { this.animatables[0].masterFrame = frame; }
    });
    const idle = group('Idle_Loop'), dance = group('Dance_Loop');
    const npc = { baseSpeed: 1, poses: { current: idle, groups: new Map([['Idle_Loop', idle], ['Dance_Loop', dance]]) }, animations: [idle] };
    const club = Object.assign(Object.create(Crowd.prototype), {
        _minglerDanceMusic: { beatPresent: true, beat: 4, bpm: 120 }
    });
    club._updateMinglerDance(npc);
    assert.equal(npc.poses.current, dance);
    assert.equal(dance.animatables[0].masterFrame, 10, 'the two-beat clip lands a beat at its half-beat anchor');
    club._minglerDanceMusic = { beatPresent: false, rhythm: false };
    club._updateMinglerDance(npc);
    assert.equal(npc.poses.current, idle, 'silence does not leave him dancing to an imaginary beat');
    club._minglerDanceMusic = { beatPresent: false, rhythm: true, beat: 5, bpm: 120 };
    club._updateMinglerDance(npc);
    assert.equal(dance.animatables[0].masterFrame, 30, 'rhythm without a kick still uses the grid');
});

test('shared minglers follow host music rather than each listener and keep a deterministic legacy fallback', () => {
    const CrowdDance = loadClassic('js/crowdDance.js').window.CrowdDance;
    const Crowd = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}, CrowdDance
    }).window.VRClubAudioCrowd;
    const sample = { phase: 'dwell', activity: 'dance', clip: 'Dance_Loop', node: 0, dir: 1,
        duration: 30, timer: 20, elapsed: 10, yaw: 0, x: 0, z: 0, level: 0 };
    const clock = { seed: 1, startedAt: 1 };
    const route = { nodes: [{}], speed: 1, walkClipSpeed: 1 };
    const create = (host, remote) => {
        const group = name => ({
            name, from: 0, to: 40, isPlaying: false, animatables: [{ masterFrame: 0 }],
            targetedAnimations: [{ animation: { framePerSecond: 20 } }],
            start() { this.isPlaying = true; }, stop() { this.isPlaying = false; },
            goToFrame(frame) { this.animatables[0].masterFrame = frame; }
        });
        const idle = group('Idle_Loop'), dance = group('Dance_Loop');
        const npc = { root: { position: { set() {} } }, mingle: {}, baseSpeed: 1,
            poses: { current: idle, groups: new Map([['Idle_Loop', idle], ['Dance_Loop', dance]]) }, animations: [idle] };
        const club = Object.assign(Object.create(Crowd.prototype), {
            multiplayer: { following: !host, isHost: () => host },
            _minglerDanceMusic: { beatPresent: true, beat: host ? 5 : 17, bpm: host ? 120 : 180 },
            _sharedMinglerMusic: remote, _sharedMingleClock: { sample: () => sample },
            _sharedMingleSeed: 1, _sharedMingleStart: 1,
            _mingleGuest: () => null, _minglerSurfaceLevel: () => 0
        });
        return { club, npc, dance, idle };
    };
    const host = create(true), listener = create(false, { beatPresent: true, beat: 5, bpm: 120, at: 0 });
    const silentGuest = create(false, { beatPresent: true, beat: 5, bpm: 120, at: 0 });
    for (const actor of [host, listener, silentGuest]) actor.club._sampleSharedMingler(actor.npc, route, clock, 10);
    assert.equal(host.dance.animatables[0].masterFrame, 30);
    assert.equal(listener.dance.animatables[0].masterFrame, 30);
    assert.equal(silentGuest.dance.animatables[0].masterFrame, 30);
    silentGuest.club._sharedMinglerMusic.beatPresent = false;
    silentGuest.club._sampleSharedMingler(silentGuest.npc, route, clock, 10);
    assert.equal(silentGuest.npc.poses.current, silentGuest.idle, 'host silence stops dancing even if this guest has audio');
    const oldRelay = create(false, null);
    oldRelay.club._sampleSharedMingler(oldRelay.npc, route, clock, 10);
    assert.equal(oldRelay.dance.speedRatio, 1, 'legacy room animation does not depend on local tempo');
    assert.equal(oldRelay.dance.animatables[0].masterFrame, 0);
});

test('exactly one side guest walks the room, and his round never crosses anybody standing in it', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {}, log: { info() {}, warn() {}, error() {} } });
    const Crowd = window.VRClubAudioCrowd;
    const guests = Crowd.prototype._guestSlots.call({});
    const mingling = guests.filter(slot => slot.mingles);
    assert.equal(mingling.length, 1, 'one guest walks the room; the rest stand where they are placed');
    assert.ok(mingling[0].clips.includes('Walk') && mingling[0].clips.includes('Idle_Talking_Loop'),
        'the walking guest must keep a walk and a talking pose');
    assert.ok(mingling[0].clips.includes('Drink_Loop'), 'the walking guest must keep his bar pose');
    assert.ok(mingling[0].clips.includes('Smoke_Loop'), 'the walking guest must keep his outdoor smoking pose');
    assert.ok(mingling[0].clips.includes('Dance_Loop'), 'the walking guest cannot join the dance floor');

    const route = Crowd.prototype._minglerRoute.call({});
    assert.ok(route.nodes.length >= 4, 'a round of fewer than four points is not walking the room');
    assert.ok(route.speed > 0.6 && route.speed < 1.6, 'a club guest walks, he does not march or stroll to a halt');
    const stops = route.nodes.filter(node => node.guest != null);
    assert.ok(stops.length >= 2, 'he must have someone to talk to');
    for (const node of stops) {
        const partner = guests[node.guest];
        assert.ok(partner && !partner.mingles, `node points at guest slot ${node.guest}, who is not there to talk to`);
        assert.ok(partner.clip === 'Idle_Talking_Loop'
            || (partner.clips && partner.clips.includes('Idle_Talking_Loop')),
            `guest slot ${node.guest} cannot talk back`);
        assert.ok(Math.hypot(node.x - partner.x, node.z - partner.z) < 1.3,
            `he stops too far from guest ${node.guest} to be talking to them`);
    }
    const barStop = route.nodes.find(node => node.bartender);
    assert.ok(barStop && barStop.drink, 'his round never reaches the bartender for a drink');
    const barLayout = loadClassic('js/venueDressing.js').window.VenueLayout.bar;
    assert.ok(barStop.x < barLayout.counter.xFront - 0.1 && Math.abs(barStop.z - barLayout.bartender.z) < 0.4,
        'the drink stop is not on the customer side opposite the bartender');
    assert.deepEqual(Array.from(route.nodes.filter(node => node.activity), node => node.activity),
        ['watch', 'dance', 'smoke', 'balcony'], 'the route must include the natural solo stops and a dance-floor visit');
    // `home` is his own spot, where he stands on his own and where he starts.
    const home = route.nodes[route.home];
    assert.equal(home.guest, undefined);
    assert.ok(Math.hypot(home.x - mingling[0].x, home.z - mingling[0].z) < 0.01,
        'the round must start where he was placed');

    // Everybody he would have to walk through: the dance floor, the other side guests, the bar and the stair.
    const floor = Object.assign(Object.create(Crowd.prototype), {
        tierSettings: { crowdSize: 14, guestSize: 8 }, npcAvatars: [], _loadCrowdSources: async () => {},
        _applyDJ: async () => true, _initialDJId: () => 'hernan', _spawnCrowdTo() {}, _spawnLocalPlayerBody() {},
        _applyCrowdSize() {}, _refreshShadowCasters() {}, _spawnAvatar() {}
    });
    return floor.createDancingNPCs().then(() => {
        const standing = [...floor._crowdSlots, ...guests.filter(slot => !slot.mingles && !slot.y)];
        const bar = loadClassic('js/venueDressing.js').window.VenueLayout.bar;
        const mezz = loadClassic('js/mezzanine.js').window.MezzanineLayout;
        // Distance from a point to the leg a->b.
        const clearance = (a, b, p) => {
            const vx = b.x - a.x, vz = b.z - a.z;
            const len2 = vx * vx + vz * vz;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / len2)) : 0;
            return Math.hypot(a.x + vx * t - p.x, a.z + vz * t - p.z);
        };
        for (let i = 0; i < route.nodes.length; i++) {
            const node = route.nodes[i];
            assert.ok(node.x > -12.5 && node.x < 12.5 && node.z > -20 && node.z < 8,
                `round point ${i} is outside the room`);
            assert.ok(node.bartender
                || !(node.x > bar.stoolX - 0.7 && node.z > bar.backBar.z0 - 0.5 && node.z < bar.backBar.z1 + 0.5),
                `round point ${i} walks through the bar`);
            if (i > 0) {
                for (const z of bar.stoolZ) {
                    const gap = clearance(route.nodes[i - 1], node, { x: bar.stoolX, z });
                    assert.ok(node.bartender || gap >= 0.58,
                        `the leg to round point ${i} cuts through the stool at ${bar.stoolX}, ${z} (${gap.toFixed(2)} m)`);
                }
            }
            // Under the deck is open floor (its top is at y 3); the stair itself is the only thing in his way.
            const followsMezzStair = node.x >= mezz.stairs.x0 - 0.1 && node.x <= mezz.stairs.x1 + 0.1
                && node.z <= mezz.stairs.zBottom && node.z >= mezz.stairs.zTop;
            assert.ok(followsMezzStair
                || !(node.x < mezz.stairs.x1 + 0.6 && node.z < mezz.stairs.zBottom + 0.6 && node.z > mezz.stairs.zTop - 0.6),
                `round point ${i} walks into the mezzanine stair`);
            if (i === 0) continue;
            for (const person of standing) {
                const gap = clearance(route.nodes[i - 1], node, person);
                assert.ok(gap >= 0.8, `the leg to round point ${i} passes ${gap.toFixed(2)} m from someone at ${person.x}, ${person.z}`);
            }
        }
    });
});

test('the mingling guest walks his round, talks with the people he stops at, and leaves them as he found them', () => {
    const { Crowd, club, mingler, npcs, playing } = minglerHarness(8);
    const random = Math.random;
    Math.random = () => 0.5;
    try {
        const route = Crowd.prototype._minglerRoute.call({});
        const partners = new Set();
        const drinkStages = new Set();
        let walked = 0, walkingFrames = 0, settling = 0, lastPartner = null, drank = false, sips = 0, railFrames = 0;
        let lastActivity = null;
        const soloActivities = new Set([mingler.mingle.activity]);
        let last = { x: mingler.root.position.x, z: mingler.root.position.z };
        // A whole round and back: he now lingers at every stop, so it takes several minutes.
        const frames = 60 * 900;
        for (let frame = 0; frame < frames; frame++) {
            club._updateMingler(1 / 60);
            const pos = mingler.root.position;
            if (frame > 5 * 60 && mingler.mingle.phase === 'dwell') {
                const node = route.nodes[mingler.mingle.node];
                assert.ok(node.guest != null || node.bartender || node.activity,
                    `he stopped alone at navigation point ${mingler.mingle.node}`);
                if (node.activity) soloActivities.add(node.activity);
                // At the balcony he first leans on the rail beside her, alone, before he turns to talk.
                if (mingler.mingle.activity === 'balcony') {
                    assert.equal(playing(mingler), 'Idle_Railing_Loop', 'at the balcony his hands are not on the rail');
                    assert.equal(mingler.mingle.partner, null, 'she turned to him before he had had his look at the floor');
                    railFrames++;
                }
            }
            if (mingler.mingle.activity === 'drink' && lastActivity !== 'drink') sips++;
            lastActivity = mingler.mingle.activity;
            walked += Math.hypot(pos.x - last.x, pos.z - last.z);
            last = { x: pos.x, z: pos.z };
            if (playing(mingler) === 'Walk') walkingFrames++;
            const talking = mingler.mingle.partner;
            if (talking !== lastPartner) { lastPartner = talking; settling = 2 * 60; }
            if (settling > 0) settling--;
            if (talking && mingler.mingle.phase === 'dwell') {
                partners.add(talking.name);
                const drinking = ['pickup', 'drink', 'return'].includes(mingler.mingle.activity);
                const expected = drinking ? 'Drink_Loop' : 'Idle_Talking_Loop';
                assert.equal(playing(mingler), expected, 'he uses the wrong interaction pose');
                assert.equal(playing(talking), 'Idle_Talking_Loop', `${talking.name} does not talk back`);
                if (talking.name === 'bartender') drinkStages.add(mingler.mingle.activity);
                if (mingler.mingle.activity === 'drink') drank = true;
                // Both are turned toward each other, not past each other, once they have had a moment to turn round.
                if (settling === 0) {
                    const want = Math.atan2(pos.x - talking.root.position.x, pos.z - talking.root.position.z);
                    const off = Math.abs(Math.atan2(Math.sin(want - talking.root.rotation.y), Math.cos(want - talking.root.rotation.y)));
                    assert.ok(off < 0.4, `${talking.name} is not facing him (${off.toFixed(2)} rad off)`);
                }
            }
            // The collider travels with him; a left-behind collider is an invisible wall.
            assert.ok(Math.abs(mingler.collider.position.x - pos.x) < 1e-6
                && Math.abs(mingler.collider.position.z - pos.z) < 1e-6, 'his collider stayed behind');
        }
        assert.ok(partners.size >= 2, `he only ever talked to ${partners.size} person`);
        assert.ok(partners.has('guest3'), 'he never talked with the woman at the balcony rail');
        assert.ok(railFrames > 20 * 60, `he leaned on the rail for only ${(railFrames / 60).toFixed(1)} s`);
        assert.ok(sips >= 2, `he took ${sips} sip(s) at the bar; a drink is more than one`);
        // He spends more of his time with people than on the way to them.
        assert.ok(walkingFrames < 0.4 * frames, `he walks ${(100 * walkingFrames / frames).toFixed(0)}% of the time`);
        assert.ok(drank && partners.has('bartender'), 'he never got a drink from the bartender');
        assert.deepEqual([...soloActivities], ['watch', 'dance', 'smoke', 'balcony'],
            'he did not complete every intentional solo destination');
        assert.deepEqual([...drinkStages], ['order', 'serve', 'served', 'pickup', 'drink', 'return', 'returned', 'clear'],
            'the bartender service, pickup, drink, return and clearing sequence did not run in order');
        assert.ok(walked > 25, `he barely moved (${walked.toFixed(1)} m in three minutes)`);
        assert.ok(walkingFrames > 0 && walkingFrames < frames, 'he either never walks or never stops');
        assert.ok(Math.abs(mingler.collider.position.x - mingler.root.position.x) < 1e-6
            && Math.abs(mingler.collider.position.z - mingler.root.position.z) < 1e-6, 'his collider stayed behind');
        // Everyone he visited is back in their own pose, facing the way they were placed.
        for (const npc of npcs) {
            if (npc === mingler || npc === mingler.mingle.partner) continue;
            assert.equal(playing(npc), npc.slotClip, `${npc.name} was left in the wrong pose`);
            const off = Math.abs(Math.atan2(Math.sin(npc.slotYaw - npc.root.rotation.y), Math.cos(npc.slotYaw - npc.root.rotation.y)));
            assert.ok(off < 0.2, `${npc.name} was left turned ${off.toFixed(2)} rad off her spot`);
        }
        assert.ok(route.nodes.length > 0);
    } finally {
        Math.random = random;
    }
});

test('a seated bar regular naturally alternates bartender conversation and drinking from the counter bottle', () => {
    const { club, slots, npcs, playing } = minglerHarness(8);
    const index = slots.findIndex(slot => slot.barPatron);
    assert.ok(index >= 0, 'there is no seated bar patron');
    const patron = npcs[index];
    assert.equal(slots[index].x, 9.08);
    assert.equal(slots[index].z, -11.6, 'the patron is not aligned with a real stool');
    assert.ok(slots[index].clips.includes('Seated_Bar_Idle_Loop')
        && slots[index].clips.includes('Seated_Bar_Drink_Loop'), 'the patron lacks authored seated poses');
    const activities = new Set();
    for (let frame = 0; frame < 60 * 240; frame++) {
        club._updateMingler(1 / 60);
        activities.add(patron.barPatron.activity);
        assert.ok(/^Seated_Bar_/.test(playing(patron)), `the patron stood up during ${patron.barPatron.activity}`);
        assert.ok(Math.abs(patron.root.position.x - slots[index].x) < 1e-9
            && Math.abs(patron.root.position.z - slots[index].z) < 1e-9, 'the seated patron slid off the stool');
    }
    for (const activity of ['idle', 'talk', 'pickup', 'drink', 'return']) {
        assert.ok(activities.has(activity), `the bar regular never reached ${activity}`);
    }
});

test('the mingling guest walks the same distance at any frame rate, and still has somewhere to go on a lower tier', () => {
    const random = Math.random;
    Math.random = () => 0.5;
    try {
        const run = (dt, steps) => {
            const { club, mingler } = minglerHarness(8);
            let walked = 0;
            let last = { x: mingler.root.position.x, z: mingler.root.position.z };
            for (let i = 0; i < steps; i++) {
                club._updateMingler(dt);
                walked += Math.hypot(mingler.root.position.x - last.x, mingler.root.position.z - last.z);
                last = { x: mingler.root.position.x, z: mingler.root.position.z };
            }
            return walked;
        };
        const at60 = run(1 / 60, 60 * 90), at30 = run(1 / 30, 30 * 90), at90 = run(1 / 90, 90 * 90);
        assert.ok(Math.abs(at60 - at30) < 1.0 && Math.abs(at60 - at90) < 1.0,
            `the walk is frame-rate dependent (${at60.toFixed(1)} / ${at30.toFixed(1)} / ${at90.toFixed(1)} m)`);

        // The high tier shows four guests, so most of his round is empty: he must walk through those points,
        // not stall on them.
        const { club, mingler, playing } = minglerHarness(4);
        const visited = new Set();
        for (let frame = 0; frame < 60 * 180; frame++) {
            club._updateMingler(1 / 60);
            if (mingler.mingle.phase === 'dwell') visited.add(mingler.mingle.node);
            assert.ok(playing(mingler) !== 'Walk' || mingler.mingle.phase === 'walk');
        }
        assert.ok(visited.size >= 2, `on the high tier he stops at only ${visited.size} point`);
    } finally {
        Math.random = random;
    }
});

test('the crowd is diverse at every tier: every slot has a file that dances, and nobody is duplicated within a tier', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {}, log: { info() {}, warn() {}, error() {} } });
    const Crowd = window.VRClubAudioCrowd;
    const sources = Crowd.AVATAR_SOURCES;
    assert.equal(new Set(sources.map(source => source.id)).size, sources.length, 'source ids must be unique');
    assert.equal(Crowd.sourceIndex('f1'), sources.findIndex(source => source.id === 'f1'));
    assert.equal(Crowd.sourceIndex('nobody'), -1);
    for (const source of sources) {
        assert.ok(existsSync(join(ROOT, source.url.replace('./', ''))), `${source.url} does not exist`);
    }
    // scripts/build.mjs ships only the model paths it finds written out as string literals. A path assembled from
    // parts is silently missing from dist/, and the club then has no crowd in production.
    const shipped = new Set();
    for (const text of ['js/club/11-audio-crowd.js'].map(file => readClubSource(join(ROOT, file)))) {
        for (const m of text.matchAll(/['"`](?:\.\/)?(js\/models\/[^'"`]+\.(?:glb|gltf|bin))['"`]/g)) shipped.add(m[1]);
    }
    for (const source of sources) {
        assert.ok(shipped.has(source.url.replace('./', '')), `${source.url} is not a literal the production build can find`);
    }

    // The crowd slots are assigned in createDancingNPCs; read them back from a stub run.
    const slots = [];
    const club = Object.assign(Object.create(Crowd.prototype), {
        tierSettings: { crowdSize: 14, guestSize: 8 }, npcAvatars: [], _loadCrowdSources: async () => {},
        _applyDJ: async () => true, _initialDJId: () => 'hernan', _spawnCrowdTo() {}, _spawnLocalPlayerBody() {},
        _applyCrowdSize() {}, _refreshShadowCasters() {}, _spawnAvatar() {}
    });
    return club.createDancingNPCs().then(() => {
        slots.push(...club._crowdSlots);
        assert.equal(slots.length, 14);
        for (const slot of slots) {
            const source = sources[slot.src];
            assert.ok(source, 'a dancer slot points at no source');
            if (/club-crowd-/.test(source.url)) {
                const clips = readGlbJson(`js/models/avatars/${source.url.split('/').pop()}`).animations.map(clip => clip.name);
                assert.ok(clips.includes('Dance_Loop'), `${source.id} cannot dance`);
            }
        }
        const tiers = [[14, 8], [10, 4], [6, 2]];
        for (const [crowd, guests] of tiers) {
            const dancers = slots.slice(0, crowd).map(slot => slot.src);
            assert.equal(new Set(dancers).size, dancers.length, `a dancer repeats within the first ${crowd}`);
            const needed = club._requiredCrowdSources(crowd, guests);
            assert.ok(needed.every(index => index >= 0 && index < sources.length));
            // The player's body and the bartender are always needed; the rest follow the tier.
            for (const id of ['dancerF', 'dancerM', 'bartender']) assert.ok(needed.includes(Crowd.sourceIndex(id)), `${id} is not loaded`);
        }
        const balanced = club._requiredCrowdSources(6, 2).length, ultra = club._requiredCrowdSources(14, 8).length;
        assert.ok(balanced < ultra, 'a lower tier must fetch fewer characters');
        // Variety on the floor even at the lowest tier: men and women, and more than one of each.
        const first = slots.slice(0, 6).map(slot => sources[slot.src].id);
        assert.ok(first.some(id => /^f/.test(id)) && first.some(id => /^m/.test(id)) && first.length === 6);
    });
});

test('a higher quality tier fetches only the missing characters, then places them', async () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    const requested = [];
    const club = Object.assign(Object.create(Crowd.prototype), {
        tierSettings: { crowdSize: 2, guestSize: 0 }, npcAvatars: [], _disposed: false,
        _crowdSlots: [{ x: 0, z: 0, src: Crowd.sourceIndex('f1'), height: 1.7, facing: 0 }, { x: 1, z: 1, src: Crowd.sourceIndex('f2'), height: 1.7, facing: 0 }, { x: 2, z: 2, src: Crowd.sourceIndex('f3'), height: 1.7, facing: 0 }],
        _loadAvatarSource(url) { requested.push(url.split('/').pop()); return Promise.resolve({ url }); },
        _refreshContactShadows() {}
    });
    club._crowdSourceContainers = new Array(Crowd.AVATAR_SOURCES.length);
    // The player's body and the bartender are fetched at start-up.
    for (const id of ['dancerF', 'dancerM', 'bartender']) club._crowdSourceContainers[Crowd.sourceIndex(id)] = { id };
    club._crowdSourcePending = {};
    club._availableCrowdSources = [];
    const spawned = [];
    club._spawnAvatar = function (source, name) { spawned.push([name, source.url.split('/').pop()]); this.npcAvatars.push({ name, root: { setEnabled() {} }, animations: [] }); };
    club._spawnGuestsTo = () => {};

    await club._loadCrowdSources([Crowd.sourceIndex('f1'), Crowd.sourceIndex('f2'), Crowd.sourceIndex('f1')]);
    assert.deepEqual(requested, ['club-crowd-f1.glb', 'club-crowd-f2.glb'], 'a source was fetched twice');
    club._spawnCrowdTo(3);
    assert.deepEqual(spawned.map(item => item[0]), ['dancer0', 'dancer1'], 'a dancer whose file is not loaded yet must wait, not be replaced');

    club.tierSettings.crowdSize = 3;
    club._applyCrowdSize();
    club._applyCrowdSize();
    await club._crowdTopUp;
    assert.deepEqual(requested, ['club-crowd-f1.glb', 'club-crowd-f2.glb', 'club-crowd-f3.glb'], 'only the missing file is fetched, once');
    assert.deepEqual(spawned.map(item => item[0]), ['dancer0', 'dancer1', 'dancer2']);
    assert.equal(club._crowdTopUp, null);
});

test('the crowd character files: one skin, one draw, vertex-coloured, only the clips they are used for, and all different', async () => {
    const dir = join(ROOT, 'js/models/avatars');
    const files = readdirSync(dir).filter(file => /^club-crowd-.*\.glb$/.test(file));
    assert.equal(files.length, 18 + 13, 'the cast is 8 women, 9 men, the bouncer and 13 recoloured variants');
    const { createHash } = await import('node:crypto');
    const hashes = new Set();
    const guests = new Set(['f6', 'f7', 'f8', 'm4', 'm6', 'm8', 'bouncer', 'vf5', 'vf6', 'vf7', 'vm5', 'vm6']);
    for (const file of files) {
        const id = file.replace(/^club-crowd-|\.glb$/g, '');
        const json = readGlbJson(`js/models/avatars/${file}`);
        assert.equal(json.skins.length, 1, `${file} must keep one skin`);
        assert.equal(json.skins[0].joints.length, 62, `${file} is not the 62-bone modular rig`);
        assert.equal(json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0), 1, `${file} must be one draw`);
        assert.equal(json.materials.length, 1, `${file} must bake its colours into vertices`);
        assert.ok(json.meshes[0].primitives[0].attributes.COLOR_0 !== undefined, `${file} lost its vertex colours`);
        assert.ok(!json.images && !json.textures, `${file} should not carry textures`);
        const clips = json.animations.map(animation => animation.name).sort();
        const natives = ['Idle', 'Run', 'Walk', 'Wave'];   // the packs' own clips, kept for the guests who walk the room
        // The dancers on the floor also carry the procedural grooves the choreographer switches between (js/crowdDance.js).
        const grooves = ['Groove_Bounce', 'Groove_SideTap', 'Groove_Clap', 'Groove_ClapUp', 'Groove_Pump', 'Groove_Twist', 'Groove_HandsUp', 'Groove_Sway',
            'Groove_ArmsWide', 'Groove_ArmsUp', 'Groove_Still', 'Groove_Roll', 'Groove_Skank'];
        const expected = (guests.has(id)
            ? ['Dance_Loop', 'Idle_FoldArms_Loop', 'Idle_Loop', 'Idle_TalkingPhone_Loop', 'Idle_Talking_Loop', 'Yes']
            : ['Dance_Loop', 'Yes', ...grooves]).concat(natives, id === 'bouncer' ? [] : ['Seated_Loop', 'Seated_Low_Loop']).sort();
        if (id === 'f7' || id === 'vf6') expected.push('Idle_Railing_Loop');
        if (id === 'f6') expected.push('Seated_Bar_Idle_Loop', 'Seated_Bar_Drink_Loop');
        if (id === 'm6') expected.push('Drink_Loop', 'Smoke_Loop', 'Idle_Railing_Loop');
        expected.sort();
        assert.deepEqual(clips, expected, `${file} carries the wrong clips`);
        const bytes = readFileSync(join(dir, file));
        // 1.2 MB: the overhead clap and the two free no-beat moves added ~33 KB to every dancer.
        assert.ok(bytes.length < 1.2 * 1048576, `${file} is too heavy (${bytes.length})`);
        hashes.add(createHash('sha1').update(bytes).digest('hex'));
    }
    assert.equal(hashes.size, files.length, 'two crowd files are identical');
    const assets = readFileSync(join(ROOT, 'ASSETS.md'), 'utf8');
    assert.ok(/Modular Women/.test(assets) && /Modular Men/.test(assets), 'ASSETS.md must credit both Modular packs');
});

test('the local body grows or shrinks toward a new height at 0.3 m/s instead of jumping', () => {
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON: makeBabylonStub(), VRClubUI: class {} });
    const proto = window.VRClubAudioCrowd.prototype;
    const club = { _bodyEyeHeight: () => club.target };
    club.target = 1.7;
    assert.equal(proto._easedBodyEyeHeight.call(club, 0.016), 1.7, 'the first call starts at the target');
    assert.equal(proto._shownBodyEye.call({ _bodyEyeHeight: () => 1.9 }), 1.9, 'before the body has run, the target is shown');
    club.target = 1.9;
    const first = proto._easedBodyEyeHeight.call(club, 0.1);
    assert.ok(Math.abs(first - 1.73) < 1e-9, `0.3 m/s for 0.1 s: ${first}`);
    assert.equal(proto._shownBodyEye.call(club), first);
    let t = 0;
    while (club._bodyEyeShown < 1.9 && t < 3) { proto._easedBodyEyeHeight.call(club, 1 / 60); t += 1 / 60; }
    assert.equal(club._bodyEyeShown, 1.9, 'it arrives exactly');
    assert.ok(t > 0.5 && t < 0.8, `a 0.17 m change takes about 0.6 s, not one frame: ${t}`);
    club.target = 1.6;
    const down = proto._easedBodyEyeHeight.call(club, 5);
    assert.ok(Math.abs(down - (1.9 - 0.03)) < 1e-9, 'a long frame is clamped to 0.1 s, so a hitch cannot jump it');
});

test('a multi-clip character plays only its own clip, and does not react to the beat when it is a guest', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const spawn = window.VRClubAudioCrowd.prototype._spawnAvatar;
    const makeGroup = name => ({
        name, from: 0, to: 1, started: false, disposed: false, speedRatio: 1,
        start() { this.started = true; }, goToFrame() {}, dispose() { this.disposed = true; }
    });
    const make = names => {
        const groups = names.map(makeGroup);
        const root = {
            name: '', rotation: { y: 0 }, rotationQuaternion: {},
            position: { x: 0, y: 0, z: 0, copyFrom(v) { this.x = v.x; this.y = v.y; this.z = v.z; } },
            scaling: { setAll() {} }, computeWorldMatrix() {},
            getHierarchyBoundingVectors: () => ({ min: { y: 0 }, max: { y: 1.8 } }),
            getChildMeshes: () => []
        };
        const container = { instantiateModelsToScene: () => ({ rootNodes: [root], animationGroups: groups }) };
        const club = { npcAvatars: [], _attachOccupantCollider: () => null };
        return { groups, container, club };
    };

    let { groups, container, club } = make(['g_Dance_Loop', 'g_Idle_Talking_Loop', 'g_Yes']);
    spawn.call(club, container, 'g', new BABYLON.Vector3(), 0, 1.8, 1, { clip: 'Idle_Talking_Loop', reactsToBeat: false });
    assert.deepEqual(groups.map(group => group.started), [false, true, false]);
    assert.deepEqual(groups.map(group => group.disposed), [true, false, true], 'unused clips must be disposed');
    assert.equal(club.npcAvatars[0].animations.length, 1);
    assert.equal(club.npcAvatars[0].reactsToBeat, false);
    assert.equal(club.npcAvatars[0].homeYaw, null, 'a guest must not swing round when the camera nears');

    // Without a clip a multi-clip file dances, and a one-clip file (the Mixamo characters) is untouched.
    ({ groups, container, club } = make(['d_Idle_Talking_Loop', 'd_Dance_Loop']));
    spawn.call(club, container, 'd', new BABYLON.Vector3(), 0, 1.8, 1);
    assert.deepEqual(groups.map(group => group.started), [false, true]);
    assert.equal(club.npcAvatars[0].reactsToBeat, true);

    ({ groups, container, club } = make(['Armature|mixamo.com|Layer0']));
    spawn.call(club, container, 'm', new BABYLON.Vector3(), 0, 1.8, 1);
    assert.deepEqual(groups.map(group => [group.started, group.disposed]), [[true, false]]);
});
test('avatar materials preserve authored colors while enforcing opacity and depth', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON,
        VRClubUI: class {}
    });
    const texture = { hasAlpha: true, anisotropicFilteringLevel: 1 };
    const albedoColor = new BABYLON.Color3(0.1, 0.25, 0.7);
    const material = {
        maxSimultaneousLights: 8,
        alpha: 0.5,
        transparencyMode: 2,
        emissiveColor: new BABYLON.Color3(),
        albedoColor,
        albedoTexture: texture,
        needAlphaBlending: () => true,
        needAlphaTesting: () => true,
        freeze() { this.isFrozen = true; }
    };
    const authoredEmission = new BABYLON.Color3(0.3, 0.02, 0);
    const emissiveTexture = {};
    const glowingMaterial = { emissiveColor: authoredEmission, emissiveTexture };

    window.VRClubAudioCrowd.prototype._prepareAvatarMaterials.call({
        tierSettings: { anisotropy: 8 },
        maxLights: 3
    }, [material, glowingMaterial]);

    assert.deepEqual([material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b], [0, 0, 0]);
    assert.equal(material.albedoColor, albedoColor);
    assert.equal(material.albedoTexture, texture);
    assert.equal(glowingMaterial.emissiveColor, authoredEmission);
    assert.deepEqual([authoredEmission.r, authoredEmission.g, authoredEmission.b], [0.3, 0.02, 0]);
    assert.equal(glowingMaterial.emissiveTexture, emissiveTexture);
    assert.equal(material.alpha, 1);
    assert.equal(material.needAlphaBlending(), false);
    assert.equal(material.needAlphaTesting(), false);
    assert.equal(material.disableDepthWrite, false);
    assert.equal(material.forceDepthWrite, true);
    assert.equal(material.transparencyMode, BABYLON.Material.MATERIAL_OPAQUE);
    assert.equal(material.maxSimultaneousLights, 3);
    assert.equal(texture.hasAlpha, false);
    assert.equal(texture.anisotropicFilteringLevel, 8);
    assert.notEqual(material.isFrozen, true);
});

// ---------------------------------------------------------------------------
// LED wall
// ---------------------------------------------------------------------------

test('underground sequence tells all six scenes on bar lines and never flickers', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON });
    const cols = 21, rows = 10, bpm = 128;
    const panels = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            panels.push({ col, row, colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } });
        }
    }
    const club = {
        ledPanels: panels, ledCols: cols, ledRows: rows, ledMonochrome: false, bpm,
        vjDirector: { beatNumber: 0 }, barPhase: 0, beatEnvelope: 0
    };
    Object.assign(club, window.LEDPatterns);
    const colour = new BABYLON.Color3(0.2, 0.5, 1);
    const audio = { hasAudio: true, bass: 0.7, mid: 0.4, treble: 0.3 };
    const lum = p => (p.material.emissiveColor.r + p.material.emissiveColor.g + p.material.emissiveColor.b) / 3;

    const fps = 60;
    const loopSeconds = 38 * 4 * 60 / bpm;
    const frames = Math.round((loopSeconds + 4) * fps);
    const prev = new Float32Array(panels.length);
    const rising = new Int32Array(panels.length);
    let maxMeanStep = 0, lastMean = 0, worstRate = 0;
    const sceneMeans = [];
    for (let f = 0; f < frames; f++) {
        const t = 100 + f / fps;                       // not zero: the clock must not assume it
        const beats = (f / fps) * bpm / 60 + 4.5;      // the cue starts mid-bar
        club.vjDirector.beatNumber = Math.floor(beats);
        club.barPhase = ((Math.floor(beats) % 4) + (beats - Math.floor(beats))) / 4;
        club.patternUndergroundSequence(colour, t, audio);

        let mean = 0;
        for (let i = 0; i < panels.length; i++) {
            const v = lum(panels[i]);
            assert.ok(Number.isFinite(v), `non-finite colour at frame ${f}`);
            mean += v;
            if (prev[i] < 0.5 && v >= 0.5) rising[i]++;
            prev[i] = v;
        }
        mean /= panels.length;
        if (f > 0) maxMeanStep = Math.max(maxMeanStep, Math.abs(mean - lastMean));
        lastMean = mean;
        // Rising edges per panel over each one-second window.
        if (f % fps === fps - 1) {
            for (let i = 0; i < panels.length; i++) { worstRate = Math.max(worstRate, rising[i]); rising[i] = 0; }
            sceneMeans.push(mean);
        }
    }
    assert.ok(worstRate <= 3, `a panel crossed half brightness ${worstRate}x in one second (flash limit is 3)`);
    assert.ok(maxMeanStep < 0.06, `whole-wall brightness jumped ${maxMeanStep.toFixed(3)} in one frame`);

    // Start a fresh instance to probe each storyboard scene from DESCENT.
    club._ug = null;
    club.vjDirector.beatNumber = 400; club.barPhase = 0;
    club.patternUndergroundSequence(colour, 900, audio);
    assert.equal(club._ug.b0, 400, 'a new appearance must begin at the current bar line');

    // All six scenes fire: probe the middle of each one directly.
    const starts = [0, 8, 14, 20, 24, 30];
    const seen = new Set();
    for (let s = 0; s < starts.length; s++) {
        club.vjDirector.beatNumber = 400 + (starts[s] + 2) * 4; club.barPhase = 0;
        club.patternUndergroundSequence(colour, 900 + s * 10, audio);
        club.vjDirector.beatNumber += 1; club.barPhase = 0.25;
        for (let k = 0; k < 20; k++) club.patternUndergroundSequence(colour, 900 + s * 10 + k / 60, audio);
        const print = panels.map(p => Math.round(lum(p) * 4)).join('');
        seen.add(print);
        assert.ok(panels.some(p => lum(p) > 0.05), `scene ${s} rendered a black wall`);
    }
    assert.equal(seen.size, 6, 'each scene must look different');

    // A slow frame and a long interval under another wall pattern both preserve the
    // film's bar origin, while clearing stale phosphor after the interruption.
    let frame = 1000;
    club.scene = { getFrameId: () => frame };
    club._ug = null;
    club.vjDirector.beatNumber = 800; club.barPhase = 0;
    club.patternUndergroundSequence(colour, 2000, audio);
    const b0 = club._ug.b0;
    club.vjDirector.beatNumber = 806; frame += 1;
    club.patternUndergroundSequence(colour, 2003.5, audio);          // 3.5 s later, next frame
    assert.equal(club._ug.b0, b0, 'a slow frame restarted the sequence');
    club.vjDirector.beatNumber = 840; frame += 40;
    club.patternUndergroundSequence(colour, 2010, audio);            // wall pattern was away
    assert.equal(club._ug.b0, b0, 'a wall interruption restarted the film instead of preserving its progress');

    club.showDirector = { immersionLook: { ledPattern: 18 }, cuePosition: 0 };
    frame++;
    club.patternUndergroundSequence(colour, 2011, audio);
    assert.ok(club._ug.level.every(level => level === 0), 'the new Immersion cue opens at the start of Descent');
    club.showDirector.cuePosition = 10;
    for (let i = 0; i < 20; i++) {
        frame++;
        club.patternUndergroundSequence(colour, 2011 + i / 60, audio);
    }
    assert.ok(club._ug.level.some(level => level > 0.05), 'an in-progress cue renders its current scene');
    club.showDirector.cuePosition = 0;
    frame++;
    club.patternUndergroundSequence(colour, 2012, audio);
    assert.ok(club._ug.level.every(level => level === 0), 're-entering the cue clears old phosphor');
});

test('DATAFALL animates every LED column instead of leaving permanent black gaps', () => {
    const BABYLON = makeBabylonStub();
    const { LEDPatterns } = loadClassic('js/ledPatterns.js', { BABYLON }).window;
    const cols = 21, rows = 10, bpm = 128;
    const peaks = new Float32Array(cols);
    const club = Object.assign({
        ledCols: cols, ledRows: rows, bpm, vjDirector: { beatNumber: 0 }, barPhase: 0,
        ledPanels: Array.from({ length: cols * rows }, (_, i) => ({ col: i % cols, row: Math.floor(i / cols) }))
    }, LEDPatterns, {
        updateLEDPanel(panel, color, level) { peaks[panel.col] = Math.max(peaks[panel.col], level); }
    });
    const colour = new BABYLON.Color3(0.2, 0.5, 1);
    const audio = { hasAudio: true, bass: 0.7 };
    club.patternUndergroundSequence(colour, 0, audio);
    for (let frame = 0; frame < 6 * 4 * 60 / bpm * 60; frame++) {
        const time = 24 * 4 * 60 / bpm + frame / 60;
        const beat = time * bpm / 60;
        club.vjDirector.beatNumber = Math.floor(beat);
        club.barPhase = (beat % 4) / 4;
        club.patternUndergroundSequence(colour, time, audio);
    }
    for (let col = 0; col < cols; col++) {
        assert.ok(peaks[col] > 0.5, `column ${col} stayed dark throughout DATAFALL`);
    }
});

test('nested-square accompaniment reaches the full Gashouder wall instead of a small central patch', () => {
    const BABYLON = makeBabylonStub();
    const { LEDPatterns } = loadClassic('js/ledPatterns.js', { BABYLON }).window;
    const cols = 72, rows = 16, columns = new Set();
    const club = Object.assign({}, LEDPatterns, {
        ledCols: cols, ledRows: rows, cachedColors: { black: new BABYLON.Color3() },
        ledPanels: Array.from({ length: cols * rows }, (_, i) => ({
            col: i % cols, row: Math.floor(i / cols), material: {}
        }))
    });
    let total = 0, previous = 0, maxStep = 0;
    for (let frame = 0; frame < 1200; frame++) {
        club.patternNestedSquares(new BABYLON.Color3(0.2, 0.7, 1), frame / 60, { hasAudio: true, bass: 0.4 });
        let level = 0;
        for (const panel of club.ledPanels) {
            const color = panel.material.emissiveColor;
            const peak = Math.max(color.r, color.g, color.b);
            level += peak;
            if (peak > 0.02) columns.add(panel.col);
        }
        level /= club.ledPanels.length;
        total += level;
        if (frame) maxStep = Math.max(maxStep, Math.abs(level - previous));
        previous = level;
    }
    assert.equal(columns.size, cols, 'expanding outlines must visit both edges of the wide wall');
    assert.ok(total / 1200 > 0.04, 'the accompaniment must retain measurable presence');
    assert.ok(maxStep < 0.025, 'wider shapes must not introduce abrupt full-field steps');
});

test('the breathing wall paints the show colour, so a harmony can reach it', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON });
    const panels = [];
    for (let row = 0; row < 10; row++) {
        for (let col = 0; col < 21; col++) {
            panels.push({ col, row, colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } });
        }
    }
    const club = { ledPanels: panels, ledCols: 21, ledRows: 10, _ledColor2: new BABYLON.Color3() };
    Object.assign(club, window.LEDPatterns);
    const hue = (color) => {
        let r = 0, g = 0, b = 0;
        for (const t of [0, 1.3, 2.6, 3.9, 5.2]) {
            club.patternBreathing(color, t, null);
            for (const p of panels) { r += p.material.emissiveColor.r; g += p.material.emissiveColor.g; b += p.material.emissiveColor.b; }
        }
        return { r, g, b };
    };
    const cyan = hue(new BABYLON.Color3(0, 1, 1));
    assert.ok(cyan.r < cyan.g * 0.4 && cyan.g > 1, 'a cyan wall must be cyan, not the old fixed blue-to-red');
    const red = hue(new BABYLON.Color3(1, 0, 0));
    assert.ok(red.g < red.r * 0.4 && red.b < red.r * 0.4, 'a red wall must be red');
    // It must write through the panel's own buffer, never mutate a shared emissive colour.
    assert.ok(panels.every(p => p.material.emissiveColor === p.colorBuffer), 'breathing wrote into a shared colour');
});

test('match-all holds the single-colour LED show and hands it the matched colour', () => {
    const BABYLON = makeBabylonStub();
    const Finish = loadClassic('js/club/09-animation-finish.js', {
        BABYLON, VRClubAnimationFixtures: class {}, log: { warn() {} }
    }).window.VRClubAnimationFinish;
    const matched = new BABYLON.Color3(0.1, 0.8, 0.3);
    let received = null;
    const patterns = Array.from({ length: 6 }, () => () => {});
    patterns[5] = color => { received = color; };
    const club = {
        _ledPatternPlaylist: patterns,
        ledPattern: 5,
        ledPatternSwitchTime: 0,
        ledLastColorChange: 0,
        ledColorIndex: 0,
        ledMonochrome: false,
        colorLockActive: true,
        ledShowColor: matched,
        cachedColors: {
            ledMonoWhite: new BABYLON.Color3(1, 1, 1),
            ledMonoCool: new BABYLON.Color3(0.8, 0.9, 1),
            ledMonoWarm: new BABYLON.Color3(1, 0.9, 0.8),
            red: new BABYLON.Color3(1, 0, 0),
            green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1),
            magenta: new BABYLON.Color3(1, 0, 1),
            yellow: new BABYLON.Color3(1, 1, 0),
            cyan: new BABYLON.Color3(0, 1, 1)
        },
        showDirector: { isDriving: () => false },
        vjDirector: null,
        ledPanels: [],
        _applyLedLevel() {}
    };
    Finish.prototype.updateLEDWall.call(club, 60, { hasAudio: false, bass: 0, treble: 0 });
    assert.equal(club.ledPattern, 5, 'the private timer must not leave the matched breathing look');
    assert.equal(received, matched, 'the wall must receive the same colour as the lighting rig');
});

test('warehouse shapes flash on the beat but never faster than the photosensitivity limit', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON });
    const cols = 21, rows = 10;
    const lum = p => (p.material.emissiveColor.r + p.material.emissiveColor.g + p.material.emissiveColor.b) / 3;

    const run = ({ bpm, energy, bass, safe = false, multi = false, seconds = 40, mono = false }) => {
        const panels = [];
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                panels.push({ col, row, colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } });
            }
        }
        const club = {
            ledPanels: panels, ledCols: cols, ledRows: rows, ledMonochrome: mono, ledMulti: multi,
            photosensitiveSafeMode: safe, bpm, vjDirector: { beatNumber: 0 }, barPhase: 0, beatEnvelope: 0,
            showDirector: { _energy: energy }, ledAccentColor: new BABYLON.Color3(1, 0.3, 0)
        };
        Object.assign(club, window.LEDPatterns);
        const colour = new BABYLON.Color3(0, 0.6, 1);
        const audio = { hasAudio: true, bass, mid: bass * 0.6, treble: 0.3 };
        const prev = new Float32Array(panels.length), rising = new Int32Array(panels.length);
        const peakByProgram = new Map();
        let worstPanel = 0, lastMean = 0, maxStep = 0, peakMean = 0, finite = true, peakCoverage = 0;
        // Wall-level flash events: the wall's mean light rising by >= 0.08 within a few frames.
        // A panel only sees every other flash (shapes alternate), so only the wall-level count
        // can tell whether the governor is doing its job.
        const history = [];
        const events = [];
        const flashTimes = [];             // every flash the governor ACCEPTED
        let lastFlashAt = null;
        let lastEvent = -1, worstEventsPerSecond = 0;
        const frames = seconds * 60;
        for (let f = 0; f < frames; f++) {
            const beats = (f / 60) * bpm / 60 + 2.5;
            club.vjDirector.beatNumber = Math.floor(beats);
            club.barPhase = ((Math.floor(beats) % 4) + (beats - Math.floor(beats))) / 4;
            club.patternWarehouse(colour, 100 + f / 60, audio);
            let mean = 0;
            for (let i = 0; i < panels.length; i++) {
                const v = lum(panels[i]);
                if (!Number.isFinite(v)) finite = false;
                mean += v;
                if (prev[i] < 0.5 && v >= 0.5) rising[i]++;
                prev[i] = v;
            }
            mean /= panels.length;
            if (f > 60) { maxStep = Math.max(maxStep, Math.abs(mean - lastMean)); peakMean = Math.max(peakMean, mean); }
            lastMean = mean;
            if (f > 60) {
                let litPanels = 0;
                for (let i = 0; i < panels.length; i++) if (lum(panels[i]) > 0.1) litPanels++;
                peakCoverage = Math.max(peakCoverage, litPanels / panels.length);
            }
            history.push(mean);
            if (history.length > 4) history.shift();
            if (f > 60 && mean - Math.min(...history) >= 0.08 && f - lastEvent > 9) {
                lastEvent = f;
                events.push(f);
                const inWindow = events.filter(e => e > f - 60).length;
                worstEventsPerSecond = Math.max(worstEventsPerSecond, inWindow);
            }
            if (club._wh.flashAt !== lastFlashAt) { lastFlashAt = club._wh.flashAt; flashTimes.push(lastFlashAt); }
            const program = club._wh.program;
            peakByProgram.set(program, Math.max(peakByProgram.get(program) || 0, mean));
            if (f % 60 === 59) {
                for (let i = 0; i < panels.length; i++) { worstPanel = Math.max(worstPanel, rising[i]); rising[i] = 0; }
            }
        }
        return { worstPanel, maxStep, peakMean, finite, peakByProgram, worstEventsPerSecond, flashTimes, stride: club._wh.stride, peakCoverage };
    };

    // The flash limit holds at every tempo, including ones faster than three beats a second.
    const programs = new Set();
    for (const bpm of [96, 128, 150, 174, 200]) {
        const r = run({ bpm, energy: 0.45, bass: 1 });
        assert.ok(r.finite, `a non-finite colour at ${bpm} BPM`);
        assert.ok(r.worstPanel <= 3, `at ${bpm} BPM a panel crossed half brightness ${r.worstPanel}x in one second`);
        assert.ok(r.worstEventsPerSecond <= 3, `at ${bpm} BPM the wall flashed ${r.worstEventsPerSecond}x in one second`);
        // Shapes step at most 2.5 times a second: every other beat once the tempo passes 150 BPM.
        assert.equal(r.stride, bpm > 150 ? 2 : 1, `at ${bpm} BPM the shapes step every ${r.stride} beat(s)`);
        // The governor itself: no two accepted flashes closer than 0.4 s, whatever the tempo.
        const gaps = r.flashTimes.slice(1).map((t, i) => t - r.flashTimes[i]).filter(g => g < 1e6);
        assert.ok(gaps.length > 10, `at ${bpm} BPM the wall almost never flashed`);
        assert.ok(Math.min(...gaps) >= 0.399, `at ${bpm} BPM two flashes were ${Math.min(...gaps).toFixed(3)} s apart`);
        assert.ok(r.peakMean > 0.12, `at ${bpm} BPM the wall never lit up (peak mean ${r.peakMean.toFixed(2)})`);
        assert.ok(r.peakCoverage <= 0.85, `at ${bpm} BPM a program lit ${(r.peakCoverage * 100).toFixed(0)}% of the wall at once`);
        r.peakByProgram.forEach((_, p) => programs.add(p));
    }
    for (const energy of [0.08, 0.25]) {
        const r = run({ bpm: 128, energy, bass: energy * 2 });
        r.peakByProgram.forEach((_, p) => programs.add(p));
        assert.ok(r.peakCoverage <= 0.85, `at energy ${energy} a program lit ${(r.peakCoverage * 100).toFixed(0)}% of the wall at once`);
    }
    assert.equal(programs.size, 8, `only ${programs.size} of 8 shape programs ever played`);

    // Every program really lights the wall: none is a blank frame.
    const all = run({ bpm: 128, energy: 0.45, bass: 1, seconds: 90 });
    for (const [program, peak] of all.peakByProgram) assert.ok(peak > 0.08, `program ${program} rendered a dark wall`);

    // Energy is read: a loud peak lights far more of the wall than a quiet groove.
    const quiet = run({ bpm: 128, energy: 0.05, bass: 0.1 });
    const loud = run({ bpm: 128, energy: 0.45, bass: 1 });
    assert.ok(loud.peakMean > quiet.peakMean * 1.6, `a loud peak (${loud.peakMean.toFixed(2)}) must outshine a quiet groove (${quiet.peakMean.toFixed(2)})`);

    // Safe Mode keeps the shapes and moves them but removes the flash: nothing crosses half
    // brightness, the whole wall never steps abruptly, and the peak is lower.
    for (const bpm of [128, 174]) {
        const safe = run({ bpm, energy: 0.45, bass: 1, safe: true });
        assert.equal(safe.worstPanel, 0, `Safe Mode at ${bpm} BPM still flashed a panel`);
        assert.ok(safe.maxStep < 0.15, `Safe Mode stepped the whole wall by ${safe.maxStep.toFixed(3)} in one frame`);
        assert.ok(safe.peakMean > 0.05, 'Safe Mode must still show shapes, not a dark wall');
        assert.ok(safe.peakMean < loud.peakMean, 'Safe Mode must be dimmer at the peak than the normal wall');
    }

    // Colour modes: one colour stays one hue; multi brings in the accent; mono has no hue rule
    // here (the wall's monochrome backstop collapses it) but must still render.
    const hueSums = (opts) => {
        const panels = [];
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                panels.push({ col, row, colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } });
            }
        }
        const club = {
            ledPanels: panels, ledCols: cols, ledRows: rows, ledMonochrome: false, ledMulti: opts.multi,
            bpm: 128, vjDirector: { beatNumber: 0 }, barPhase: 0, showDirector: { _energy: 0.45 },
            ledAccentColor: new BABYLON.Color3(1, 0, 0)
        };
        Object.assign(club, window.LEDPatterns);
        let r = 0, b = 0;
        for (let f = 0; f < 600; f++) {
            const beats = (f / 60) * 128 / 60 + 2.5;
            club.vjDirector.beatNumber = Math.floor(beats);
            club.barPhase = ((Math.floor(beats) % 4) + (beats - Math.floor(beats))) / 4;
            club.patternWarehouse(new BABYLON.Color3(0, 0, 1), 100 + f / 60, { hasAudio: true, bass: 0.8, mid: 0.5, treble: 0.3 });
            for (const p of panels) { const e = p.material.emissiveColor; if (e.r + e.g + e.b < 0.9 * 3 * 0.99) { r += e.r; b += e.b; } }
        }
        return { r, b };
    };
    const one = hueSums({ multi: false }), multi = hueSums({ multi: true });
    assert.ok(one.b > 0 && multi.b > 0, 'the wall colour must stay visible, not wash to white, in both colour modes');
    assert.ok(one.b > one.r * 3, 'a one-colour blue wall must stay blue (white-hot flashes aside)');
    assert.ok(multi.r > one.r * 2, 'a multi-colour wall must bring in its accent colour');
});

test('every LED wall pattern runs without throwing', () => {
    // 37 pattern functions with zero coverage: a typo in any one of them threw into
    // the render loop's catch and silently blanked the club's flagship element.
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON });
    const patterns = window.LEDPatterns;
    assert.ok(patterns && Object.keys(patterns).length > 0, 'LEDPatterns is empty');

    const cols = 28;
    const rows = 10;
    const panels = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            panels.push({
                col, row,
                // Panels carry a per-panel scratch colour so updateLEDPanel() can write
                // in place rather than allocating one Color3 per panel per frame.
                colorBuffer: new BABYLON.Color3(),
                material: { emissiveColor: new BABYLON.Color3() }
            });
        }
    }
    const colour = new BABYLON.Color3(1, 0.2, 0.4);
    const audio = { bass: 0.5, mid: 0.4, treble: 0.3, average: 0.4, hasAudio: true };

    const club = {
        ledPanels: panels,
        ledCols: cols,
        ledRows: rows,
        ledTime: 3.5,
        ledMonochrome: false,
        bpm: 128,
        beatInterval: 60 / 128,
        beatEnvelope: 0.5,
        barPhase: 0.25,
        _ledColor: new BABYLON.Color3(),
        _ledColor2: new BABYLON.Color3(),
        cachedColors: {
            red: new BABYLON.Color3(1, 0, 0), green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1), white: new BABYLON.Color3(1, 1, 1),
            black: new BABYLON.Color3(0, 0, 0), cyan: new BABYLON.Color3(0, 1, 1),
            magenta: new BABYLON.Color3(1, 0, 1), yellow: new BABYLON.Color3(1, 1, 0),
            orange: new BABYLON.Color3(1, 0.5, 0), purple: new BABYLON.Color3(0.5, 0, 1),
            ledMonoWhite: new BABYLON.Color3(1, 1, 1),
            ledMonoCool: new BABYLON.Color3(0.86, 0.92, 1),
            ledMonoWarm: new BABYLON.Color3(1, 0.95, 0.86)
        },
        cachedLEDColors: {
            matrixGreen: new BABYLON.Color3(0, 1, 0.2), auroraTeal: new BABYLON.Color3(0, 1, 1),
            oceanBlue: new BABYLON.Color3(0, 0.5, 1), heartRed: new BABYLON.Color3(1, 0.1, 0.2),
            fireOrange: new BABYLON.Color3(1, 0.6, 0)
        }
    };

    const failures = [];
    // The real app mixes LEDPatterns into VRClub.prototype, so the patterns call each
    // other and the shared helpers through `this`. Mirror that here.
    Object.assign(club, patterns);

    for (const [name, fn] of Object.entries(patterns)) {
        if (typeof fn !== 'function' || !name.startsWith('pattern')) continue;
        // Run twice: several patterns lazily allocate state on the first call, so a
        // one-shot smoke test misses bugs on the steady-state path.
        for (let i = 0; i < 2; i++) {
            try {
                fn.call(club, colour, 3.5 + i, audio);
            } catch (err) {
                failures.push(`${name}: ${err.message}`);
                break;
            }
        }
    }
    assert.deepEqual(failures, [], `LED patterns threw:\n${failures.join('\n')}`);

    // Every panel must end with a finite colour; a NaN propagates into the material
    // and renders as black for the rest of the session.
    const bad = panels.filter(p => !Number.isFinite(p.material.emissiveColor.r));
    assert.equal(bad.length, 0, 'a pattern wrote a non-finite colour');
});

test('set-DJ name extraction returns only high-confidence names, keeps "DJ" only when part of the name, and drives the booth DJ\'s look', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/ledPatterns.js', { BABYLON });
    const { extractSetDjName, inferSetDjGender } = window.LEDPatterns;

    // High-confidence DJ names, without prepending "DJ" unless it is genuinely part of the name.
    assert.equal(extractSetDjName({ label: 'Resident by Hernan Cattaneo' }), 'HERNAN CATTANEO');
    assert.equal(extractSetDjName({ label: 'Hernan Cattaneo : Resident 682' }), 'HERNAN CATTANEO');
    assert.equal(extractSetDjName({ label: 'Miss Melera - Colourizon 168' }), 'MISS MELERA');
    assert.equal(extractSetDjName({ label: 'Colourizon 168 by Miss Melera' }), 'MISS MELERA');
    assert.equal(extractSetDjName({ label: 'DJ Koze - Pampa Vol. 1' }), 'DJ KOZE');
    assert.equal(extractSetDjName({ label: 'DJ Tennis - Life and Death Mix' }), 'DJ TENNIS');
    assert.equal(extractSetDjName({ label: 'Charlotte de Witte - KNTXT Podcast 042' }), 'CHARLOTTE DE WITTE');
    assert.equal(extractSetDjName({ label: 'Ben Böhmer live at Cercle' }), 'BEN BOHMER');
    assert.equal(extractSetDjName({ label: 'Sasha & John Digweed - Northern Exposure' }), 'SASHA & JOHN DIGWEED');
    assert.equal(extractSetDjName({ label: 'Episode 804', url: 'https://podcast.hernancattaneo.com/feed.xml' }), 'HERNAN CATTANEO');

    // High-confidence DJ gender inference switches the booth DJ to male or female only when sure.
    assert.equal(inferSetDjGender({ label: 'Miss Melera - Colourizon 168' }), 'female');
    assert.equal(inferSetDjGender({ label: 'Charlotte de Witte - KNTXT Podcast 042' }), 'female');
    assert.equal(inferSetDjGender({ label: 'Amelie Lens - Exhale Session' }), 'female');
    assert.equal(inferSetDjGender({ label: 'Nora En Pure - Purified Radio' }), 'female');
    assert.equal(inferSetDjGender({ label: 'Resident by Hernan Cattaneo' }), 'male');
    assert.equal(inferSetDjGender({ label: 'Ben Böhmer live at Cercle' }), 'male');
    assert.equal(inferSetDjGender({ label: 'DJ Koze - Pampa Vol. 1' }), 'male');
    assert.equal(inferSetDjGender({ label: 'Carl Cox - Global Radio' }), 'male');
    assert.equal(inferSetDjGender({ label: 'Sasha - Last Night On Earth' }), 'male');
    assert.equal(inferSetDjGender({ label: 'SoundCloud set' }), null);
    assert.equal(inferSetDjGender({ label: 'track01.mp3' }), null);
    assert.equal(inferSetDjGender({ label: 'Alex & Taylor - Club Mix' }), null);

    // syncDJFromSet switches the active DJ when sure and leaves the current DJ alone when uncertain.
    const { window: crowdWindow } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    crowdWindow.LEDPatterns = window.LEDPatterns;
    const djSwitchingClub = Object.create(crowdWindow.VRClubAudioCrowd.prototype);
    const switchedTo = [];
    djSwitchingClub.setDJ = id => { switchedTo.push(id); return Promise.resolve(true); };
    assert.equal(djSwitchingClub.syncDJFromSet({ label: 'Miss Melera - Colourizon 168' }), 'female');
    assert.equal(djSwitchingClub.syncDJFromSet({ label: 'Hernan Cattaneo : Resident 682' }), 'male');
    assert.equal(djSwitchingClub.syncDJFromSet({ label: 'Unknown Track 01.mp3' }), null);
    assert.deepEqual(switchedTo, ['female', 'male']);

    // Ambiguous, generic or non-DJ strings must return null rather than guessing.
    for (const uncertain of [
        { label: 'SoundCloud set' },
        { label: 'Host broadcast' },
        { label: 'https://example.com/stream.mp3' },
        { label: 'track01.mp3' },
        { label: '01 - Intro.mp3' },
        { label: 'Deep House Mix 2026.mp3' },
        { label: 'Saturday Night Set - Live Recording' },
        { label: 'DJ - Mix 01.mp3' },
        { label: 'The DJ - Club Session' },
        { label: '' }
    ]) {
        assert.equal(extractSetDjName(uncertain), null, `should not guess a DJ name from ${JSON.stringify(uncertain)}`);
    }

    // The LED wall no longer shows the logo or the DJ's name: no marquee pattern, and no look points at pattern 20.
    assert.equal(window.LEDPatterns.patternNocturneMarquee, undefined, 'the marquee pattern is gone');
    const finishSource = readFileSync(join(ROOT, 'js/club/09-animation-finish.js'), 'utf8');
    assert.ok(!/patternNocturneMarquee/.test(finishSource), 'the playlist no longer lists the marquee');
    const directorSource = readFileSync(join(ROOT, 'js/showDirector.js'), 'utf8');
    assert.ok(!/ledPattern:\s*2\d\b/.test(directorSource), 'no look may point at a pattern past the 20 in the playlist');
});

test('per-frame exposure never dirties every material, and a strobe spike survives eye adaptation', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const proto = window.VRClubAnimationCore.prototype;

    // Mirrors Babylon's ImageProcessingConfiguration: the public setter notifies
    // every observing material, which then walks every mesh in the scene.
    let notifications = 0;
    const config = {
        _exposure: 1.2,
        get exposure() { return this._exposure; },
        set exposure(v) { if (v !== this._exposure) { this._exposure = v; notifications++; } }
    };
    const imageProcessing = {
        imageProcessingConfiguration: config,
        get exposure() { return config.exposure; },
        set exposure(v) { config.exposure = v; }
    };
    const club = {
        renderPipeline: { imageProcessing },
        vrSettings: { desktop: { exposure: 1.2 }, vr: { exposure: 1.35 } },
        isInVRMode: false,
        _adaptedExposure: null,
        masterIntensity: 1,
        lightsActive: true,
        ledWallActive: true,
        strobesActive: false,
        photosensitiveSafeMode: false,
        _writeExposure: proto._writeExposure
    };

    for (let i = 0; i < 120; i++) proto.updateEyeAdaptation.call(club, { dtScale: 1, beat: i % 2 });
    assert.equal(notifications, 0, 'eye adaptation notified image-processing observers per frame');
    assert.ok(config.exposure < 1.2, 'a bright rig did not stop the iris down');
    assert.equal(config.exposure, club._adaptedExposure, 'adapted exposure never reached the post-process');
    const beforeEffects = config.exposure;
    club.lasersActive = true;
    club.laserSheetActive = true;
    club.mirrorBallActive = true;
    for (let i = 0; i < 60; i++) proto.updateEyeAdaptation.call(club, { dtScale: 1, beat: 0 });
    assert.ok(config.exposure < beforeEffects, 'laser, sheet and mirror output did not contribute to headset adaptation');

    // A value of exactly 1 toggles the EXPOSURE shader define, so it must notify.
    proto._writeExposure.call(club, 1);
    assert.equal(notifications, 1, 'crossing exposure 1 skipped the define update');
    proto._writeExposure.call(club, 1.1);
    assert.equal(notifications, 2, 'leaving exposure 1 skipped the define update');

    // updateStrobes runs first; eye adaptation must not cancel its flash frame.
    club._preStrobeExposure = 1.1;
    proto._writeExposure.call(club, 2.1);
    proto.updateEyeAdaptation.call(club, { dtScale: 1, beat: 0 });
    assert.equal(config.exposure, 2.1, 'eye adaptation overwrote the strobe exposure spike');
});

test('Quest effect cadence and fog output follow the graphics tier without changing fixture state', () => {
    const coreWindow = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} }).window;
    const core = coreWindow.VRClubAnimationCore.prototype;

    const loadClub = {
        isInVRMode: true,
        tierSettings: { vrPeakEffectFloor: 0.58 },
        lightsActive: true, lasersActive: true, laserSheetActive: true,
        mirrorBallActive: true, ledWallActive: true, strobesActive: true,
        photosensitiveSafeMode: false
    };
    assert.equal(core._effectLoadScale.call({ ...loadClub, lasersActive: false, laserSheetActive: false,
        mirrorBallActive: false, strobesActive: false }), 1, 'two effects fit without peak scaling');
    assert.ok(Math.abs(core._effectLoadScale.call(loadClub) - 0.58) < 1e-9, 'a full peak cue reaches the tier floor');

    const machine = {
        emitter: { emitRate: 0 },
        ledMat: {},
        isBursting: false,
        burstTimer: 0
    };
    const fogClub = {
        ...loadClub,
        tierSettings: { vrPeakEffectFloor: 0.58, vrFogOutputScale: 0.55 },
        atmosphereTestDisabled: false,
        smokeActive: true,
        fogBurstMode: 'auto',
        fogBurstInterval: 1,
        fogIntensity: 1,
        lastFogBurst: 0,
        fogMachines: [machine],
        cachedColors: { fogActive: {}, fogReady: {}, fogContinuous: {}, fogStandby: {}, fogOff: {} },
        _tintClubAir() {}
    };
    core.updateFogMachines.call(fogClub, { time: 8, dt: 1 / 90 });
    assert.ok(Math.abs(machine.emitter.emitRate - 150 * 0.55 * 0.58) < 1e-9,
        'Quest fog bursts ignore tier and simultaneous-effect load');

    const fixtures = loadClassic('js/club/08-animation-fixtures.js', {
        VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype;
    let wallFrames = 0, uploads = 0;
    const ledClub = {
        isInVRMode: true,
        tierSettings: { vrLedUpdateHz: 45 },
        ledWallActive: true,
        useModularSystems: false,
        updateLEDWall() { wallFrames++; },
        _flushLedWall() { uploads++; }
    };
    for (let i = 0; i < 90; i++) fixtures.updateLEDWallPass.call(ledClub, {
        time: i / 90, dt: 1 / 90, dtScale: 2 / 3, audio: {}
    });
    assert.ok(wallFrames >= 45 && wallFrames <= 46, `balanced LED wall updated ${wallFrames} times at 90 Hz`);
    assert.equal(uploads, wallFrames, 'a skipped LED frame still uploaded the texture');
    const beforeLedBlackout = wallFrames;
    ledClub.masterIntensity = 0;
    fixtures.updateLEDWallPass.call(ledClub, { time: 1.001, dt: 0.001, dtScale: 0.25, audio: {} });
    assert.equal(wallFrames, beforeLedBlackout + 1, 'LED cadence delayed a hard blackout');

    let reflections = 0;
    const enabled = { setEnabled() {} };
    const mirrorClub = {
        isInVRMode: true,
        tierSettings: { vrMirrorUpdateHz: 45 },
        mirrorBallActive: true,
        mirrorReflectionBatch: { spots: enabled, rays: enabled },
        _updateMirrorReflectionBatch() { reflections++; }
    };
    for (let i = 0; i < 90; i++) core.updateMirrorBall.call(mirrorClub, {
        time: i / 90, dt: 1 / 90, dtScale: 2 / 3
    });
    assert.ok(reflections >= 45 && reflections <= 46, `balanced mirror reflections updated ${reflections} times at 90 Hz`);
    const beforeMirrorBlackout = reflections;
    mirrorClub.masterIntensity = 0;
    core.updateMirrorBall.call(mirrorClub, { time: 1.001, dt: 0.001, dtScale: 0.25 });
    assert.equal(reflections, beforeMirrorBlackout + 1, 'mirror cadence delayed a hard blackout');
});

test('the dance-floor strip never adds independent flashes and obeys the show master', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON,
        VRClubAnimationCore: class {}
    });
    const hardSwitches = (safe) => {
        const led = { material: { emissiveColor: new BABYLON.Color3() } };
        const club = { danceFloorLEDs: [led], lightingPhase: 'strobe_attack', photosensitiveSafeMode: safe };
        let previous = null;
        let switches = 0;
        for (let frame = 0; frame < 120; frame++) {
            window.VRClubAnimationFixtures.prototype.updateDanceFloorLEDs.call(club, {
                time: frame / 60,
                audio: { bass: 0.5, mid: 0.5 }
            });
            const c = led.material.emissiveColor;
            const level = (c.r + c.g + c.b) / 3;
            if (previous !== null && Math.abs(level - previous) > 0.5) switches++;
            previous = level;
        }
        return switches;
    };
    assert.equal(hardSwitches(false), 0, 'the floor must not add flashes outside the room governor');
    assert.equal(hardSwitches(true), 0, 'Safe Mode let the floor strip strobe');
    for (const lightingPhase of ['darkness', 'strobe_attack', 'euphoria', 'laser_tunnel', 'breakdown', 'pulse']) {
        const led = { material: { emissiveColor: new BABYLON.Color3() } };
        const club = { danceFloorLEDs: [led], lightingPhase, masterIntensity: 1 };
        const ctx = { time: 1, audio: { bass: 0.5, mid: 0.5 } };
        const update = () => window.VRClubAnimationFixtures.prototype.updateDanceFloorLEDs.call(club, ctx);
        update();
        const full = led.material.emissiveColor.r;
        assert.ok(full > 0);
        club.masterIntensity = 0.5;
        update();
        assert.equal(led.material.emissiveColor.r, full / 2);
        club.masterIntensity = 0;
        update();
        assert.deepEqual([led.material.emissiveColor.r, led.material.emissiveColor.g, led.material.emissiveColor.b], [0, 0, 0]);
    }
    const led = { material: { emissiveColor: new BABYLON.Color3() } };
    const club = { danceFloorLEDs: [led], lightingPhase: 'intro', masterIntensity: 1,
        showDirector: { isDriving: () => true }, currentSpotColor: new BABYLON.Color3(0, 0, 1) };
    window.VRClubAnimationFixtures.prototype.updateDanceFloorLEDs.call(club, { time: 3, audio: { bass: 0.5, mid: 0.5 } });
    assert.equal(led.material.emissiveColor.r, 0);
    assert.equal(led.material.emissiveColor.g, 0);
    assert.ok(led.material.emissiveColor.b > 0);
});

test('laser colour timer stands down for automatic shows and remote followers', () => {
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON: makeBabylonStub(), VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype;
    for (const [showDriving, remoteDriven, manual, expected] of [
        [true, false, false, 0], [false, true, false, 0],
        [false, false, true, 0], [false, false, false, 1]
    ]) {
        const club = { showDirector: { isDriving: () => showDriving }, vjDirector: { remoteDriven },
            vjManualMode: manual, currentColorIndex: 0, colorSwitchTime: 0, _laserColorInterval: 8 };
        fixtures.updateLasers.call(club, { time: 20, dt: 1 / 60, dtScale: 1 });
        assert.equal(club.currentColorIndex, expected);
    }
});

test('master dimming keeps the LED wall live below the old blackout threshold', () => {
    const BABYLON = makeBabylonStub();
    const { window: fixturesWindow } = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON,
        VRClubAnimationCore: class {}
    });
    const { window: finishWindow } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {}
    });
    const panel = {
        row: 0,
        col: 0,
        colorBuffer: new BABYLON.Color3(),
        material: { emissiveColor: new BABYLON.Color3() }
    };
    const club = {
        ledWallActive: true,
        masterIntensity: 0.01,
        ledWallLevel: 1,
        ledPanels: [panel],
        _flushLedWall() {},
        _applyLedLevel: finishWindow.VRClubAnimationFinish.prototype._applyLedLevel,
        updateLEDWall(time) {
            panel.colorBuffer.set(1, 0.5, 0.25);
            panel.material.emissiveColor = panel.colorBuffer;
            this._applyLedLevel(time);
        }
    };

    for (let frame = 0; frame < 90; frame++) {
        fixturesWindow.VRClubAnimationFixtures.prototype.updateLEDWallPass.call(club, {
            time: frame / 60,
            audio: { hasAudio: false }
        });
    }
    assert.ok(panel.material.emissiveColor.r > 0, 'the wall still blacked out below the old threshold');
    assert.ok(panel.material.emissiveColor.r < 0.02, 'the wall ignored the low master level');

    club.masterIntensity = 0;
    for (let frame = 90; frame < 180; frame++) {
        fixturesWindow.VRClubAnimationFixtures.prototype.updateLEDWallPass.call(club, {
            time: frame / 60,
            audio: { hasAudio: false }
        });
    }
    assert.ok(panel.material.emissiveColor.r < 1e-3, 'zero master did not black the wall');
});

test('strobe bursts light immediately and safe mode restores the scene', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {}
    });
    const material = { emissiveColor: new BABYLON.Color3() };
    const flashLight = {
        enabled: false,
        intensity: 0,
        setEnabled(value) { this.enabled = value; }
    };
    const renderPipeline = {
        bloomEnabled: true,
        bloomWeight: 0.45,
        imageProcessing: { exposure: 1.22 }
    };
    const ambient = { intensity: 0.06 };
    const retinalFlash = { color: { a: 0 } };
    const club = {
        strobesActive: true,
        photosensitiveSafeMode: false,
        strobeSpeed: 1,
        vjDropActive: false,
        vjBuildIntensity: 0,
        masterIntensity: 1,
        cachedColors: {
            black: new BABYLON.Color3(0, 0, 0),
            ledMonoWhite: new BABYLON.Color3(1, 1, 1),
            warmWhite: new BABYLON.Color3(1, 0.9, 0.7)
        },
        strobes: [{ material, light: null, flashDuration: 0, currentIntensity: 0 }],
        strobeFlashLight: flashLight,
        renderPipeline,
        scene: { getLightByName: name => name === 'ambient' ? ambient : null },
        strobeRetinalFlash: retinalFlash,
        vrSettings: { vr: { strobeImpulse: { ambient: 1.0, retinal: 0.06, exposure: 0.9 } } },
        isInVRMode: true
    };
    const { window: coreWindow } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    club._writeExposure = coreWindow.VRClubAnimationCore.prototype._writeExposure;

    window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
        time: 10,
        dt: 1 / 60,
        audio: { bass: 0, hasAudio: false }
    });

    assert.ok(material.emissiveColor.r > 0, 'new strobe burst started on a dark frame');
    assert.equal(flashLight.enabled, false, 'strobe flash light must stay disabled so it never takes a slot');
    assert.ok(flashLight.intensity >= 1000, 'shared strobe light was not bright enough');
    assert.ok(club.strobes[0].flashDuration <= 0.09, 'strobe burst was not brief');
    assert.equal(renderPipeline.bloomWeight, 1, 'strobe did not drive full bloom');
    const impulse = club.vrSettings.vr.strobeImpulse;
    assert.equal(renderPipeline.imageProcessing.exposure, impulse.exposure, 'VR strobe did not spike exposure to the configured level');
    assert.equal(ambient.intensity, impulse.ambient, 'VR strobe did not light the room to the configured level');
    assert.equal(retinalFlash.color.a, impulse.retinal, 'VR strobe did not create the configured retinal glare');

    club.photosensitiveSafeMode = true;
    window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
        time: 10.01,
        dt: 1 / 60,
        audio: { bass: 0, hasAudio: false }
    });
    assert.equal(renderPipeline.bloomWeight, 0.45, 'Safe Mode did not restore bloom');
    assert.equal(renderPipeline.imageProcessing.exposure, 1.22, 'Safe Mode did not restore exposure');
    assert.equal(ambient.intensity, 0.06, 'Safe Mode did not restore room lighting');
    assert.equal(retinalFlash.color.a, 0, 'Safe Mode did not clear retinal glare');
});

test('master dimming scales the strobe room impulse from blackout to full', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {}
    });
    const { window: coreWindow } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const renderImpulse = (master) => {
        const material = { emissiveColor: new BABYLON.Color3() };
        const flashLight = { intensity: 0, setEnabled() {} };
        const renderPipeline = {
            bloomEnabled: true,
            bloomWeight: 0.45,
            imageProcessing: { exposure: 1.22 }
        };
        const ambient = { intensity: 0.06 };
        const retinalFlash = { color: { a: 0 } };
        const club = {
            strobesActive: true,
            photosensitiveSafeMode: false,
            strobePattern: 'all',
            strobeSpeed: 1,
            vjDropActive: false,
            vjBuildIntensity: 0,
            masterIntensity: master,
            cachedColors: {
                black: new BABYLON.Color3(0, 0, 0),
                ledMonoWhite: new BABYLON.Color3(1, 1, 1),
                warmWhite: new BABYLON.Color3(1, 0.9, 0.7)
            },
            strobes: [{ material, light: null, flashDuration: 0, currentIntensity: 0 }],
            strobeFlashLight: flashLight,
            renderPipeline,
            scene: { getLightByName: name => name === 'ambient' ? ambient : null },
            strobeRetinalFlash: retinalFlash,
            vrSettings: { vr: { strobeImpulse: { ambient: 1.0, retinal: 0.06, exposure: 0.9 } } },
            isInVRMode: true,
            _writeExposure: coreWindow.VRClubAnimationCore.prototype._writeExposure
        };
        window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
            time: 10,
            dt: 1 / 60,
            audio: { bass: 0, hasAudio: false }
        });
        return {
            light: flashLight.intensity,
            ambient: ambient.intensity,
            retinal: retinalFlash.color.a,
            exposure: renderPipeline.imageProcessing.exposure,
            bloom: renderPipeline.bloomWeight
        };
    };

    const off = renderImpulse(0);
    const half = renderImpulse(0.5);
    const full = renderImpulse(1);
    assert.equal(off.light, 0, 'zero master still lit the shared strobe flash');
    assert.equal(off.ambient, 0.06, 'zero master still lit the room impulse');
    assert.equal(off.retinal, 0, 'zero master still applied retinal glare');
    assert.equal(off.exposure, 1.22, 'zero master still spiked exposure');
    assert.equal(off.bloom, 0.45, 'zero master still spiked bloom');
    assert.ok(half.light > 0 && half.light < full.light, 'half master did not dim the shared strobe flash');
    assert.ok(half.ambient > off.ambient && half.ambient < full.ambient, 'half master did not dim the room impulse');
    assert.ok(half.retinal > 0 && half.retinal < full.retinal, 'half master did not dim the retinal flash');
    assert.ok(half.exposure < off.exposure && half.exposure > full.exposure, 'half master did not dim the exposure spike');
    assert.ok(half.bloom > off.bloom && half.bloom < full.bloom, 'half master did not dim the bloom spike');
});

// A burst is only 20-90 ms long, which is shorter than a frame on a loaded headset. The flash
// timer used to be decremented BEFORE it was checked, so on any frame longer than the burst it
// was lit and cleared in the same pass and never reached the screen: strobes silently vanished
// whenever the frame rate dipped. Every burst must be visible for at least one rendered frame.
test('a strobe burst is visible for at least one frame at any frame time', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {}
    });
    const makeClub = (speed) => ({
        strobesActive: true,
        photosensitiveSafeMode: false,
        strobePattern: 'all',
        strobeSpeed: speed,
        vjDropActive: false,
        vjBuildIntensity: 0,
        masterIntensity: 1,
        cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1), warmWhite: new BABYLON.Color3(1, 0.9, 0.7) },
        strobes: Array.from({ length: 4 }, () => ({
            material: { emissiveColor: new BABYLON.Color3() }, light: null, flashDuration: 0, currentIntensity: 0
        })),
        strobeFlashLight: { intensity: 0, setEnabled() {} },
        _nextStrobeBurstTime: 0
    });
    const lit = club => club.strobes.some(s => s.material.emissiveColor.r > 0);
    const step = (club, time, dt) => window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
        time, dt, audio: { bass: 0, hasAudio: false }
    });

    for (const speed of [1, 2.0, 2.4]) {
        for (const dt of [1 / 90, 1 / 72, 1 / 45, 1 / 36, 1 / 20, 4 / 60]) {
            const club = makeClub(speed);
            step(club, 10, dt);
            assert.ok(lit(club), `speed ${speed}, ${(dt * 1000).toFixed(1)} ms frame: the burst never reached the screen`);
            let litMs = dt * 1000;
            let frames = 1;
            while (lit(club) && frames < 200) {
                // Keep every later frame inside the burst interval so no second burst starts.
                club._nextStrobeBurstTime = 1e9;
                step(club, 10 + frames * dt, dt);
                if (lit(club)) litMs += dt * 1000;
                frames++;
            }
            assert.ok(!lit(club), `speed ${speed}, ${(dt * 1000).toFixed(1)} ms frame: the burst never ended`);
            // One frame of grace on top of the designed 90 ms ceiling.
            assert.ok(litMs <= 90 + dt * 1000 + 1e-6, `speed ${speed}, ${(dt * 1000).toFixed(1)} ms frame: lit for ${litMs.toFixed(0)} ms`);
        }
    }
});

// A strobe is a stab of light. At 72 Hz it must be lit for about 3 frames, and the free-running
// timer (manual VJ mode, drops) must stay under three flashes a second at any speed: it used to
// run 90 ms bursts, and up to 9 a second in a drop, so the room read as lit most of the time.
test('strobes are short stabs, and the free-running timer never exceeds three flashes a second', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {}
    });
    const simulate = ({ speed, drop, hz, seconds }) => {
        const club = {
            strobesActive: true, photosensitiveSafeMode: false, strobePattern: 'all',
            strobeSpeed: speed, vjDropActive: drop, vjBuildIntensity: 0, masterIntensity: 1,
            cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
            strobes: Array.from({ length: 4 }, () => ({
                material: { emissiveColor: new BABYLON.Color3() }, light: null, flashDuration: 0, currentIntensity: 0
            })),
            strobeFlashLight: { intensity: 0, setEnabled() {} }
        };
        const dt = 1 / hz;
        let bursts = 0, litFrames = 0, wasLit = false, longestRun = 0, run = 0;
        for (let frame = 0; frame < seconds * hz; frame++) {
            window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
                time: 10 + frame * dt, dt, audio: { bass: 0, hasAudio: false }
            });
            const lit = club.strobes.some(s => s.material.emissiveColor.r > 0);
            if (lit) { litFrames++; run++; longestRun = Math.max(longestRun, run); } else run = 0;
            if (lit && !wasLit) bursts++;
            wasLit = lit;
        }
        return { perSecond: bursts / seconds, duty: litFrames / (seconds * hz), longestMs: longestRun * dt * 1000 };
    };

    for (const hz of [72, 90, 120, 45]) {
        for (const [speed, drop] of [[1, false], [2.4, false], [3, false], [1, true], [3, true]]) {
            const label = `${hz} Hz, speed ${speed}${drop ? ', drop' : ''}`;
            const result = simulate({ speed, drop, hz, seconds: 30 });
            assert.ok(result.perSecond <= 3.0, `${label}: ${result.perSecond.toFixed(2)} flashes a second`);
            // One burst is at most ~3 frames plus the frame it fires on: about 55 ms at 72 Hz.
            assert.ok(result.longestMs <= Math.max(60, 4 * 1000 / hz) + 1e-6, `${label}: one burst lasted ${result.longestMs.toFixed(0)} ms`);
            assert.ok(result.duty <= 0.15, `${label}: the room is lit ${(result.duty * 100).toFixed(0)}% of the time`);
        }
    }
});

test('headset MSAA follows the config, never exceeds the GPU, and can be overridden', () => {
    const store = new Map();
    const localStorage = { getItem: key => (store.has(key) ? store.get(key) : null) };
    const { window } = loadClassic('js/club/01-core.js', { localStorage, URLSearchParams });
    const resolve = window.VRClubCore.resolveVRMsaaSamples;
    assert.equal(resolve(4, 4), 4, 'the default is 4x where the GPU supports it');
    assert.equal(resolve(4, 8), 4);
    assert.equal(resolve(4, 2), 2, 'clamped to what the GPU supports');
    assert.equal(resolve(4, 1), 1);
    assert.equal(resolve(4, undefined), 1, 'unknown capability falls back to no MSAA');
    assert.equal(resolve(4, 0), 1);
    assert.equal(resolve(3, 4), 2, 'only powers of two are used');
    store.set('vrclub.vrMsaa', '2');
    assert.equal(resolve(4, 4), 2, 'a stored override wins');
    store.set('vrclub.vrMsaa', '1');
    assert.equal(resolve(4, 4), 1);
    store.set('vrclub.vrMsaa', '16');
    assert.equal(resolve(4, 4), 4, 'an invalid override is ignored');
    assert.equal(resolve(4, 4, true), 1, 'the opt-in multiview probe disables MSAA');
    assert.equal(loadClassic('js/club/01-core.js', { localStorage: { getItem() { throw new Error('private'); } } })
        .window.VRClubCore.resolveVRMsaaSamples(4, 4), 4, 'unreadable storage uses the default');

    // The headset pipeline must use it: the XR layer's own antialias never reaches the offscreen target.
    const core = readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8');
    assert.match(core, /renderPipeline\.samples = VRClubCore\.resolveVRMsaaSamples\(/);
    assert.match(core, /preserveDrawingBuffer:\s*false/,
        'the production engine must not retain an unread back buffer');
    assert.match(core, /framebufferScaleFactor:\s*1\.0/,
        'the XR layer must stay at native scale instead of multiplying stereo post-process fill');
    assert.match(core, /ultra:\s*\{[\s\S]*?vrMsaaSamples:\s*2/);
    assert.match(core, /high:\s*\{[\s\S]*?vrMsaaSamples:\s*2/);
    assert.match(core, /balanced:\s*\{[\s\S]*?vrMsaaSamples:\s*1/);
    assert.ok(!/renderPipeline\.samples = 1;/.test(core.slice(core.indexOf('applyVRSettings('), core.indexOf('applyDesktopSettings()'))),
        'the headset pipeline is back to no MSAA');

    const lifecycle = readFileSync(join(ROOT, 'js/club/02-lifecycle.js'), 'utf8');
    assert.match(lifecycle, /this\.xrMultiviewProbe && this\.xrMultiviewProbe\.requested/);
    assert.match(lifecycle, /preferMultiviewOnInit:\s*true/);
    assert.match(lifecycle, /true,\s*false/);
});

test('optional 4x headset smoothing preserves tier and diagnostic settings', () => {
    const values = new Map([['vrclub.vrMsaa', '1']]);
    let writeFails = false;
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) { if (writeFails) throw new Error('denied'); values.set(key, value); },
        removeItem(key) { if (writeFails) throw new Error('denied'); values.delete(key); }
    };
    const { window } = loadClassic('js/club/01-core.js', { localStorage: storage });
    const Core = window.VRClubCore;
    const messages = [];
    const club = Object.assign(Object.create(Core.prototype), {
        engine: { getCaps: () => ({ maxMSAASamples: 4 }) },
        qualityTiers: { high: { vrMsaaSamples: 2 } }, graphicsTier: 'high',
        vrSettings: { vr: { msaaSamples: 2 } }, isInVRMode: true,
        renderPipeline: { samples: 1 }, showErrorMessage: message => messages.push(message)
    });
    assert.equal(Core.resolveVRMsaaSamples(2, 4), 1);
    assert.equal(club.toggleVRMsaa4x(), true);
    assert.equal(club.renderPipeline.samples, 4);
    assert.equal(Core.resolveVRMsaaSamples(2, 2), 2, 'still capped by the device');
    assert.equal(Core.resolveVRMsaaSamples(2, 4, true), 1, 'multiview stays single-sample');
    assert.equal(values.get('vrclub.vrMsaa'), '1', 'the previous diagnostic choice is retained');
    assert.equal(club.toggleVRMsaa4x(), true);
    assert.equal(club.renderPipeline.samples, 1);
    assert.equal(club.isVRMsaa4xEnabled(), false);
    writeFails = true;
    assert.equal(club.toggleVRMsaa4x(), false);
    assert.equal(club.renderPipeline.samples, 1);
    assert.match(messages.at(-1), /Could not save/);
    writeFails = false;
    club.engine.getCaps = () => ({ maxMSAASamples: 2 });
    assert.equal(club.toggleVRMsaa4x(), false);
    assert.equal(values.has('vrclub.vrMsaa4x'), false);
    club.engine.getCaps = () => ({ maxMSAASamples: 4 });
    club.xrMultiviewProbe = { enabled: true };
    assert.equal(club.toggleVRMsaa4x(), false);
    assert.match(messages.at(-1), /not available/);
});

test('VR refresh rate is a saved request on every tier: Auto keeps the headset rate, a choice is read back, refusals are reported', async () => {
    const values = new Map();
    let writeFails = false;
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) { if (writeFails) throw new Error('denied'); values.set(key, value); },
        removeItem(key) { if (writeFails) throw new Error('denied'); values.delete(key); }
    };
    const { window } = loadClassic('js/club/01-core.js', { localStorage: storage });
    const Core = window.VRClubCore;
    const requests = [];
    const session = {
        frameRate: 72,
        supportedFrameRates: new Float32Array([72, 90, 120]),
        behaviour: 'accept',
        async updateTargetFrameRate(rate) {
            requests.push(rate);
            if (this.behaviour === 'reject') throw new Error('refused');
            if (this.behaviour === 'accept') this.frameRate = rate;
        }
    };
    const messages = [];
    const makeClub = tier => Object.assign(Object.create(Core.prototype), {
        graphicsTier: tier, isInVRMode: true, showErrorMessage: message => messages.push(message),
        vrHelper: { baseExperience: { sessionManager: { session } } }
    });
    const club = makeClub('balanced');
    const settle = () => club._vrRefreshChain;

    assert.deepEqual([...club.vrSupportedRefreshRates()], [72, 90, 120]);
    assert.equal(club.canUseVRRefreshRate(), true, 'selectable on the weakest tier');
    assert.equal(makeClub('ultra').canUseVRRefreshRate(), true, 'and on the strongest');

    await club._applyVRRefreshRate();
    assert.deepEqual(requests, [], 'Auto changes nothing on entry');

    const walk = [];
    for (let i = 0; i < 4; i++) {
        assert.equal(club.cycleVRRefreshRate(), true);
        await settle();
        walk.push(values.get('vrclub.vrRefreshRate') ?? 'auto');
    }
    assert.deepEqual(walk, ['72', '90', '120', 'auto'], 'Auto, then each offered rate, then Auto again');
    assert.deepEqual(requests, [90, 120, 72], 'a request is made only when the rate differs; Auto returns to the starting rate');
    assert.equal(session.frameRate, 72);
    assert.match(messages.at(-1), /Auto \(72 Hz\)/);

    values.set('vrclub.vrRefreshRate', '90');
    requests.length = 0;
    await club._applyVRRefreshRate();
    assert.deepEqual(requests, [90], 'the saved choice is requested on entry');
    assert.equal(session.frameRate, 90);

    session.behaviour = 'ignore';
    session.frameRate = 72;
    values.set('vrclub.vrRefreshRate', '72');
    club.cycleVRRefreshRate();
    await settle();
    assert.equal(values.get('vrclub.vrRefreshRate'), '90');
    assert.match(messages.at(-1), /Requested 90 Hz; the headset is using 72 Hz/, 'the real rate is reported');

    session.behaviour = 'reject';
    club.cycleVRRefreshRate();
    await settle();
    assert.match(messages.at(-1), /did not accept 120 Hz/);

    values.set('vrclub.vrRefreshRate', '144');
    session.behaviour = 'accept';
    session.frameRate = 90;
    requests.length = 0;
    await club._applyVRRefreshRate();
    assert.deepEqual(requests, [72], 'an unsupported saved rate falls back to the session rate');

    writeFails = true;
    assert.equal(club.cycleVRRefreshRate(), false);
    assert.match(messages.at(-1), /Could not save/);
    writeFails = false;

    club.isInVRMode = false;
    assert.equal(club.canUseVRRefreshRate(), false);
    assert.equal(club.cycleVRRefreshRate(), false);
    club.isInVRMode = true;
    session.supportedFrameRates = new Float32Array([72]);
    assert.equal(club.canUseVRRefreshRate(), false, 'one offered rate is no choice');
    assert.equal(Core.readVRRefreshRate(), 144, 'a stored number is read as saved; support is checked when it is applied');
    values.set('vrclub.vrRefreshRate', 'abc');
    assert.equal(Core.readVRRefreshRate(), null);
});

test('render experiments persist separately, check capabilities and restore VR filtering', () => {
    const values = new Map();
    let writeFails = false;
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) { if (writeFails) throw new Error('denied'); values.set(key, value); },
        removeItem(key) { if (writeFails) throw new Error('denied'); values.delete(key); }
    };
    const { window } = loadClassic('js/club/01-core.js', {
        localStorage: storage, BABYLON: { MaterialPluginBase: class {} }
    });
    const Core = window.VRClubCore;
    const textures = [{}, { isCube: true }, { isRenderTarget: true }];
    const messages = [];
    const caps = { maxAnisotropy: 16, standardDerivatives: true, highPrecisionShaderSupported: true };
    const club = Object.assign(Object.create(Core.prototype), {
        engine: { getCaps: () => caps }, scene: { textures }, isInVRMode: true,
        qualityTiers: { high: { vrAnisotropy: 8 } }, graphicsTier: 'high',
        showErrorMessage: message => messages.push(message)
    });
    assert.equal(club.toggleRenderExperiment('precision'), true);
    assert.equal(Core.readRenderExperiment('precision'), true);
    assert.match(messages.at(-1), /Reload/);
    assert.equal(club.toggleRenderExperiment('specular'), true);
    assert.equal(Core.readRenderExperiment('specular'), true);
    assert.equal(club.toggleRenderExperiment('anisotropy'), true);
    assert.equal(textures[0].anisotropicFilteringLevel, 16);
    assert.equal(textures[1].anisotropicFilteringLevel, undefined);
    assert.equal(textures[2].anisotropicFilteringLevel, undefined);
    assert.equal(club.toggleRenderExperiment('anisotropy'), true);
    assert.equal(textures[0].anisotropicFilteringLevel, 8);
    writeFails = true;
    assert.equal(club.toggleRenderExperiment('anisotropy'), false);
    assert.equal(textures[0].anisotropicFilteringLevel, 8);
    assert.match(messages.at(-1), /Could not save/);
    writeFails = false;
    caps.maxAnisotropy = 1;
    assert.equal(club.toggleRenderExperiment('anisotropy'), false);
    assert.match(messages.at(-1), /not available/);
    assert.throws(() => club.toggleRenderExperiment('unknown'), /Unknown rendering experiment/);
});

test('XR multiview probe is opt-in and selects standard OVR multiview when available', () => {
    const { window } = loadClassic('js/club/01-core.js', { URLSearchParams });
    const configure = window.VRClubCore.configureXRMultiviewProbe;
    const oculusMultiview = { name: 'OCULUS_multiview' };
    const multiview = { name: 'OVR_multiview2' };
    const caps = { multiview, oculusMultiview };
    const engine = { getCaps: () => caps };

    const disabled = configure(engine, '');
    assert.equal(disabled.requested, false);
    assert.strictEqual(caps.oculusMultiview, oculusMultiview, 'default mode does not patch engine caps');

    const enabled = configure(engine, '?xrMultiview=ovr');
    assert.equal(enabled.requested, true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.extension, 'OVR_multiview2');
    assert.equal(caps.oculusMultiview, null, 'the Oculus-specific extension is bypassed');
    assert.strictEqual(caps.multiview, multiview, 'standard OVR multiview remains available');

    const unsupportedCaps = { multiview: null, oculusMultiview };
    const unsupported = configure({ getCaps: () => unsupportedCaps }, '?xrMultiview=ovr');
    assert.equal(unsupported.enabled, false);
    assert.equal(unsupported.reason, 'OVR_multiview2 is unavailable');
    assert.strictEqual(unsupportedCaps.oculusMultiview, oculusMultiview, 'unsupported hardware remains untouched');
});

test('XR multiview probe enables WebXR Layers only when explicitly requested', async () => {
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        VRClubCore: class {},
        BABYLON: { WebXRFeatureName: { LAYERS: 'xr-layers' } },
        log: { warn() {} }
    });
    const featureArgs = [];
    const diagnostics = [];
    const feature = { name: 'xr-layers' };
    const helper = {
        baseExperience: {
            featuresManager: {
                enableFeature(...args) {
                    featureArgs.push(args);
                    return feature;
                }
            }
        }
    };
    const makeClub = probe => ({
        floorMesh: {},
        vrSettings: { vr: { framebufferScaleFactor: 1 } },
        xrMultiviewProbe: probe,
        _createXRExperience: async () => helper,
        recordDiagnostic: (...args) => diagnostics.push(args)
    });

    const normal = makeClub({ requested: false, enabled: false });
    await window.VRClubLifecycle.prototype._initXRHelper.call(normal);
    assert.equal(featureArgs.length, 0, 'normal stereo does not enable WebXR Layers');

    const experimental = makeClub({
        requested: true, enabled: true, extension: 'OVR_multiview2'
    });
    await window.VRClubLifecycle.prototype._initXRHelper.call(experimental);
    assert.equal(featureArgs.length, 1);
    assert.equal(featureArgs[0][0], 'xr-layers');
    assert.equal(featureArgs[0][1], 'latest');
    assert.equal(featureArgs[0][2].preferMultiviewOnInit, true);
    assert.equal(featureArgs[0][3], true);
    assert.equal(featureArgs[0][4], false, 'feature failure must not prevent normal XR startup');
    assert.strictEqual(experimental.xrMultiviewLayerFeature, feature);
    assert.ok(diagnostics.some(([, message]) => message === 'Opt-in OVR_multiview2 probe configured'));
});

test('switching strobes on by hand resets a leftover show speed, but never a guest-chosen one', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    const apply = window.VRClubUI.prototype.applyFixtureExclusivity;
    const club = (driving, speed) => ({
        strobesActive: true, strobeSpeed: speed,
        showDirector: { isDriving: () => driving }
    });
    // After the countdown the show leaves 4.8 behind; the next free-running burst would be a stutter.
    const handedOver = club(true, 4.8);
    assert.equal(apply.call(handedOver, 'strobesActive'), null);
    assert.equal(handedOver.strobeSpeed, 1, 'the show speed leaked into the manual strobe');
    // Already in manual mode: the speed is the guest's own (slider), so it stays.
    const manual = club(false, 1.7);
    apply.call(manual, 'strobesActive');
    assert.equal(manual.strobeSpeed, 1.7);
    // Switching strobes OFF changes nothing.
    const off = club(true, 4.8);
    off.strobesActive = false;
    apply.call(off, 'strobesActive');
    assert.equal(off.strobeSpeed, 4.8);
    // No director at all must not throw.
    assert.doesNotThrow(() => apply.call({ strobesActive: true, strobeSpeed: 2 }, 'strobesActive'));
});

test('strobe chase improvises corners without repeats on a legible regular cadence', () => {
    const BABYLON = makeBabylonStub();
    const randomValues = [
        0.1, 0.99, 0.1,
        0.2, 0.8, 0.9,
        0.3, 0.2, 0.3,
        0.4, 0.9, 0.7
    ];
    let randomIndex = 0;
    const testMath = Object.create(Math);
    testMath.random = () => randomValues[randomIndex++ % randomValues.length];
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON,
        VRClubAnimationFixtures: class {},
        Math: testMath
    });
    const strobes = Array.from({ length: 4 }, () => ({
        material: { emissiveColor: new BABYLON.Color3() },
        light: null,
        flashDuration: 0,
        currentIntensity: 0
    }));
    const club = {
        strobesActive: true,
        photosensitiveSafeMode: false,
        strobePattern: 'chase',
        strobeSpeed: 1,
        vjDropActive: false,
        vjBuildIntensity: 0,
        masterIntensity: 1,
        cachedColors: {
            ledMonoWhite: new BABYLON.Color3(1, 1, 1),
            warmWhite: new BABYLON.Color3(1, 0.9, 0.7)
        },
        strobes,
        strobeFlashLight: { intensity: 0, setEnabled() {} }
    };
    const order = [];
    const intervals = [];

    for (let burst = 0; burst < 4; burst++) {
        strobes.forEach(strobe => { strobe.flashDuration = 0; });
        club._nextStrobeBurstTime = undefined;
        window.VRClubAnimationFinish.prototype.updateStrobes.call(club, {
            time: burst + 1,
            dt: 1 / 60,
            audio: { bass: 0, hasAudio: false }
        });
        const lit = strobes.flatMap((strobe, index) => strobe.material.emissiveColor.r > 0 ? [index] : []);
        assert.equal(lit.length, 1, `burst ${burst} lit ${lit.length} corners`);
        order.push(lit[0]);
        intervals.push(club._nextStrobeBurstTime - (burst + 1));
    }

    assert.equal(order[0], 3, 'the first burst must be able to select the last fixture');
    assert.ok(order.every((corner, index) => index === 0 || corner !== order[index - 1]));
    assert.deepEqual(intervals.map(value => Number(value.toFixed(3))), [0.65, 0.65, 0.65, 0.65]);
});

test('strobes fire on the beat grid when the show drives, and on their own timer otherwise', () => {
    const BABYLON = makeBabylonStub();
    let clock = 50000;
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON, VRClubAnimationFixtures: class {}, performance: { now: () => clock }
    });
    const proto = window.VRClubAnimationFinish.prototype;
    const makeClub = (sync, pattern = 'all') => {
        const club = Object.create(proto);
        Object.assign(club, {
            strobesActive: true, photosensitiveSafeMode: false, strobePattern: pattern, strobeSync: sync,
            strobeSpeed: 1, vjDropActive: false, vjBuildIntensity: 0, masterIntensity: 1,
            cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
            strobes: Array.from({ length: 4 }, () => ({
                material: { emissiveColor: new BABYLON.Color3() }, light: null, flashDuration: 0, currentIntensity: 0
            })),
            strobeFlashLight: { intensity: 0, setEnabled() {} },
            vjDirector: { beatNumber: 0, bpm: 120, lastBeatAt: clock },
            showDirector: { isDriving: () => true, _beatInBar: 0 }
        });
        return club;
    };
    const fires = (club, ms) => {
        club.strobes.forEach(s => { s.flashDuration = 0; });
        const before = club.strobes.map(s => s.material.emissiveColor.r);
        proto.updateStrobes.call(club, { time: clock / 1000, dt: ms / 1000, audio: { bass: 0 } });
        return club.strobes.some((s, i) => s.material.emissiveColor.r > 0 && before[i] === 0 || s.flashDuration > 0);
    };
    // 120 BPM = a beat every 500 ms; step in 50 ms frames and record when bursts fire.
    const run = (club, beats) => {
        const hits = [];
        for (let t = 0; t < beats * 500; t += 50) {
            clock += 50;
            if (clock - club.vjDirector.lastBeatAt >= 500) {
                club.vjDirector.lastBeatAt = clock;
                club.vjDirector.beatNumber++;
                club.showDirector._beatInBar = (club.showDirector._beatInBar + 1) % 4;
            }
            if (fires(club, 50)) hits.push({ beat: club.vjDirector.beatNumber, sinceBeat: clock - club.vjDirector.lastBeatAt });
        }
        return hits;
    };

    const onBeat = run(makeClub('beat'), 8);
    assert.ok(onBeat.length >= 7 && onBeat.length <= 8, `beat sync fired ${onBeat.length} times in 8 beats`);
    assert.ok(onBeat.every(h => h.sinceBeat <= 50), 'a beat-locked strobe fired away from the kick');

    const offbeat = run(makeClub('offbeat'), 8);
    assert.ok(offbeat.length >= 7 && offbeat.length <= 8, `offbeat sync fired ${offbeat.length} times`);
    assert.ok(offbeat.every(h => h.sinceBeat >= 250 && h.sinceBeat <= 350), 'an offbeat strobe fired on the kick');

    const bar = run(makeClub('bar'), 16);
    assert.ok(bar.length >= 3 && bar.length <= 4, `bar sync fired ${bar.length} times in 4 bars`);

    const roll = run(makeClub('roll'), 8);
    assert.ok(roll.length >= 14, `the roll fired only ${roll.length} times in 8 beats`);

    // A free look keeps the legacy random timer (no beat edges needed).
    const free = makeClub('free');
    assert.equal(fires(free, 50), true);

    // Without a driving show the grid is ignored.
    const manual = makeClub('beat');
    manual.showDirector.isDriving = () => false;
    assert.equal(manual._strobeSyncDue(), null);
});

test('a synced chase steps through the corners in order; Safe Mode never fires a synced strobe', () => {
    const BABYLON = makeBabylonStub();
    let clock = 80000;
    const { window } = loadClassic('js/club/09-animation-finish.js', {
        BABYLON, VRClubAnimationFixtures: class {}, performance: { now: () => clock }
    });
    const proto = window.VRClubAnimationFinish.prototype;
    const club = Object.create(proto);
    Object.assign(club, {
        strobesActive: true, photosensitiveSafeMode: false, strobePattern: 'chase', strobeSync: 'beat',
        strobeSpeed: 1, vjDropActive: false, vjBuildIntensity: 0, masterIntensity: 1,
        cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
        strobes: Array.from({ length: 4 }, () => ({
            material: { emissiveColor: new BABYLON.Color3() }, light: null, flashDuration: 0, currentIntensity: 0
        })),
        strobeFlashLight: { intensity: 0, setEnabled() {} },
        vjDirector: { beatNumber: 0, bpm: 120, lastBeatAt: clock },
        showDirector: { isDriving: () => true, _beatInBar: 0 }
    });
    const corners = [];
    const frame = () => proto.updateStrobes.call(club, { time: clock / 1000, dt: 0.05, audio: { bass: 0 } });
    frame();                                    // prime: adopt the current beat silently
    for (let beat = 1; beat <= 8; beat++) {
        club.strobes.forEach(s => { s.flashDuration = 0; s.material.emissiveColor.set(0, 0, 0); });
        clock += 50;
        club.vjDirector.beatNumber = beat;
        club.vjDirector.lastBeatAt = clock;
        frame();
        const lit = club.strobes.flatMap((s, i) => s.material.emissiveColor.r > 0 ? [i] : []);
        assert.equal(lit.length, 1, `beat ${beat} lit ${lit.length} corners`);
        corners.push(lit[0]);
        for (let i = 0; i < 9; i++) { clock += 50; frame(); }   // rest of the beat, no new edge
    }
    assert.deepEqual(corners, [0, 1, 3, 2, 0, 1, 3, 2]);

    club.photosensitiveSafeMode = true;
    club.strobes.forEach(s => { s.material.emissiveColor.set(0, 0, 0); });
    clock += 50;
    club.vjDirector.beatNumber++;
    club.vjDirector.lastBeatAt = clock;
    frame();
    assert.ok(club.strobes.every(s => s.material.emissiveColor.r === 0), 'Safe Mode let a synced strobe fire');
});

test('strobes are a real part of the show, locked to the grid, and the countdown climbs it', () => {
    const { window } = loadClassic('js/showDirector.js');
    const club = { vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const director = new window.ShowDirector(club);

    // Every strobing look sits on the grid; only the countdown base opens on the bar.
    for (const [name, look] of Object.entries(director.looks)) {
        if (look.strobesActive === true) {
            assert.ok(['beat', 'offbeat', 'bar', 'roll'].includes(look.strobeSync), `strobing look "${name}" is on a random timer`);
        }
    }
    // A look that does not declare a sync mode must not inherit the previous one.
    director._applyLook(director.looks.strobeFloor);
    assert.equal(club.strobeSync, 'beat');
    director._applyLook(director.looks.theWave);
    assert.equal(club.strobeSync, 'free');

    // Strobes are a real part of the whole show, not only the peak: an accent under the groove and
    // the build, the headline in the peak. Only the opening stays clean so the room can build.
    const barsWithStrobes = (movement) => director.movements[movement].cues
        .filter(cue => director.looks[cue.look].strobesActive === true)
        .reduce((sum, cue) => sum + cue.bars, 0);
    assert.ok(barsWithStrobes('ascent') >= 12, 'the build has too few strobe bars');
    assert.ok(barsWithStrobes('ignition') >= 10, `the peak has only ${barsWithStrobes('ignition')} strobe bars`);
    assert.ok(barsWithStrobes('pulse') >= 16, `the groove has only ${barsWithStrobes('pulse')} strobe bars`);
    assert.equal(barsWithStrobes('arrival'), 0, 'the opening must stay strobe-free');

    // Every strobe layered under another subject is a once-per-bar accent (about 0.5 flashes a
    // second at any tempo), so the added tension can never become a fast stutter. Only a strobe
    // look with nothing else running may use the faster beat grid.
    const layered = ['lightsActive', 'lasersActive', 'laserSheetActive', 'mirrorBallActive'];
    // The two designed everything-at-once peak hits (a bar or two long) may layer faster hits.
    const fastLayeredAllowed = new Set(['detonation', 'releaseHit']);
    for (const [name, look] of Object.entries(director.looks)) {
        if (look.strobesActive !== true || !layered.some(system => look[system] === true)) continue;
        if (fastLayeredAllowed.has(name)) continue;
        assert.equal(look.strobeSync, 'bar', `"${name}" layers a strobe on another subject faster than once a bar`);
    }
    // The breakdown arc stays strobe-free.
    for (const name of ['bdFall', 'bdSheet', 'bdAurora', 'bdRise']) {
        assert.ok(!director.looks[name] || director.looks[name].strobesActive !== true, `${name} must stay strobe-free`);
    }

    // The countdown ladder: once a bar, every kick, then the kick-and-offbeat roll.
    const rungs = [];
    for (let bar = 0; bar < 4; bar++) {
        director.setPieces.countdown.onBar(director, bar);
        rungs.push(club.strobeSync);
    }
    assert.deepEqual(rungs, ['bar', 'beat', 'roll', 'roll']);

    // Safe Mode: no strobe look strobes, and the countdown does not turn them back on.
    club.photosensitiveSafeMode = true;
    for (const name of Object.keys(director.looks)) {
        director._applyLook(director.looks[name]);
        assert.equal(club.strobesActive, false, `${name} strobes in Safe Mode`);
    }
    director.setPieces.countdown.onBar(director, 3);
    assert.equal(club.strobesActive, false);

    director._cue = { look: 'whiteChase', bars: 2 };
    director._applyLook(director.looks.whiteChase);
    assert.equal(club.ledWallActive, true, 'a strobe-only solo should become a slow aurora in Safe Mode');
    assert.equal(club.ledPattern, 16);
    assert.equal(club.ledWallSpeed, 0.35);
    assert.equal(club.ledWallLevel, 0.45);
    assert.equal(club.strobesActive, false);

    club.photosensitiveSafeMode = false;
    director.onPhotosensitiveModeChanged();
    assert.equal(club.ledWallActive, false, 'leaving Safe Mode should restore the authored solo');
    assert.equal(club.strobesActive, true, 'leaving Safe Mode should restore the authored strobe');

    director._beginSetPiece('countdown', 'ignition');
    director._setPieceBar = 2;
    club.photosensitiveSafeMode = true;
    director.onPhotosensitiveModeChanged();
    assert.equal(club.strobesActive, false, 'Safe Mode must immediately silence an active countdown');
    assert.equal(club.ledWallSpeed, 2.2, 'recomposing the countdown must retain its current bar');
    club.photosensitiveSafeMode = false;
    director.onPhotosensitiveModeChanged();
    assert.equal(club.strobesActive, true);
    assert.equal(club.strobeSync, 'roll', 'leaving Safe Mode must restore the current countdown rung');

    for (const ownership of ['manual', 'disabled']) {
        club.vjManualMode = ownership === 'manual';
        director.enabled = ownership !== 'disabled';
        club.ledPattern = 7;
        club.strobesActive = false;
        director.onPhotosensitiveModeChanged();
        assert.equal(club.ledPattern, 7, `${ownership}: Safe Mode must not hand the rig to the show`);
        assert.equal(club.strobesActive, false, `${ownership}: the inactive countdown must not resume`);
    }
});

test('VR comfort swaps mutually exclusive movement and teleportation features without changing show ownership', () => {
    const saved = new Map();
    const names = { MOVEMENT: 'xr-controller-movement', TELEPORTATION: 'xr-controller-teleportation' };
    const conflicts = { [names.MOVEMENT]: names.TELEPORTATION, [names.TELEPORTATION]: names.MOVEMENT };
    // Mirrors Babylon 8.30.5 (and 9.28.0) WebXRFeaturesManager: enabling a conflicting feature throws.
    const enabled = new Map();
    const featuresManager = {
        getEnabledFeature: name => enabled.get(name),
        disableFeature: name => enabled.delete(name),
        enableFeature(name, _version, options) {
            if (enabled.has(conflicts[name])) {
                throw new Error(`Feature ${name} cannot be enabled while ${conflicts[name]} is enabled.`);
            }
            const feature = {
                name, options, setSelectionFeature(sel) { this.selection = sel; },
                // Babylon 8.30.5 (and 9.28.0) WebXRMotionControllerTeleportation blocker API.
                addBlockerMesh(mesh) { (this.options.pickBlockerMeshes ||= []).push(mesh); },
                removeBlockerMesh(mesh) {
                    const list = this.options.pickBlockerMeshes || [];
                    const index = list.indexOf(mesh);
                    if (index !== -1) list.splice(index, 1);
                },
                // ...and its floor API.
                addFloorMesh(mesh) { (this.options.floorMeshes ||= []).push(mesh); },
                removeFloorMesh(mesh) {
                    const list = this.options.floorMeshes || [];
                    const index = list.indexOf(mesh);
                    if (index !== -1) list.splice(index, 1);
                }
            };
            enabled.set(name, feature);
            return feature;
        }
    };
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {},
        localStorage: { setItem: (key, value) => saved.set(key, value) },
        BABYLON: {
            WebXRFeatureName: names, WebXRState: { IN_XR: 2, NOT_IN_XR: 3 },
            WebXRControllerMovement: require('../js/vendor/babylon.js').WebXRControllerMovement
        },
        log: { error: (...args) => { throw new Error(args.join(' ')); } }
    });
    const originalTeleport = featuresManager.enableFeature(names.TELEPORTATION, 'latest', {});
    const sceneMeshes = new Map(['frontWall', 'backWall', 'leftWall', 'rightWall', 'djPlatform', 'djPlatformTop',
        'vestibuleWalls', 'vestibuleFrame', 'barJoinery', 'mezzRails']
        .map(name => [name, { name, checkCollisions: true, isEnabled: () => true }]));
    const ledWallCollider = { name: 'ledWallCollider', checkCollisions: false, isEnabled: () => true };
    const club = {
        vjManualMode: false,
        movementFeature: null,
        floorMesh: { name: 'floor' },
        _mezzDeck: { name: 'mezzDeck' },
        scene: { meshes: [...sceneMeshes.values()] },
        _ledWallCollider: ledWallCollider,
        vrHelper: {
            input: { name: 'input' },
            pointerSelection: { name: 'pointer' },
            teleportation: originalTeleport,
            baseExperience: { camera: {}, featuresManager, state: 2 }
        },
        jumpState: { active: true },
        _refreshVRQuickMenu() {}
    };
    club.floorMesh.checkCollisions = club._mezzDeck.checkCollisions = true;
    club.floorMesh.isEnabled = club._mezzDeck.isEnabled = () => true;
    club.scene.meshes.push(club.floorMesh, club._mezzDeck,
        { name: 'decoration', checkCollisions: false },
        { name: 'replaced-procedural-mesh', checkCollisions: true, isEnabled: () => false });
    Object.setPrototypeOf(club, window.VRClubUI.prototype);

    club.setVRComfortMode(true);
    assert.equal(club.movementFeature, null);
    assert.equal(club.vrHelper.teleportation, originalTeleport);
    assert.equal(club.vrHelper.teleportation.teleportationEnabled, true);
    assert.equal(club.vrHelper.teleportation.rotationEnabled, true);
    assert.equal(club.vrHelper.teleportation.backwardsMovementEnabled, false);
    assert.equal(club.vrHelper.teleportation.rotationAngle, Math.PI / 6);
    assert.equal(club.vrHelper.baseExperience.camera.applyGravity, false);
    assert.equal(club.jumpState.active, false);
    assert.equal(saved.get('vrclub.vrComfort'), '1');

    club.setVRComfortMode(false);
    assert.equal(enabled.has(names.TELEPORTATION), false, 'teleportation must be disabled before movement is enabled');
    assert.equal(club.vrHelper.teleportation, null);
    assert.equal(club.movementFeature.movementEnabled, true);
    assert.equal(club.movementFeature.rotationEnabled, true);
    assert.equal(club.movementFeature.options.xrInput, club.vrHelper.input);
    const options = club.movementFeature.options;
    assert.equal(options.movementOrientationFollowsViewerPose, true);
    assert.equal(options.movementOrientationFollowsController, false);
    const axes = { moveX: 0, moveY: 0, rotateX: 0, rotateY: 0 };
    options.customRegistrationConfigurations.find(r => r.forceHandedness === 'left')
        .axisChangedHandler({ x: 0.5, y: -0.7 }, axes, options);
    assert.deepEqual(axes, { moveX: 0.5, moveY: -0.7, rotateX: 0, rotateY: 0 });
    options.customRegistrationConfigurations.find(r => r.forceHandedness === 'right')
        .axisChangedHandler({ x: 0.5, y: 0 }, axes, options);
    assert.equal(axes.rotateX, 0.5);
    club._vrSocialWheel = { open: true };
    options.customRegistrationConfigurations.find(r => r.forceHandedness === 'right')
        .axisChangedHandler({ x: -0.8, y: 0 }, axes, options);
    assert.equal(axes.rotateX, 0, 'the social wheel consumes right-stick rotation at the input handler');
    club._vrSocialWheel = null;
    assert.equal(club.vrHelper.baseExperience.camera.applyGravity, false, 'the walking-surface follow owns VR height, not camera gravity');
    assert.equal(saved.get('vrclub.vrComfort'), '0');

    club.setVRComfortMode(true);
    assert.equal(enabled.has(names.MOVEMENT), false);
    assert.equal(club.vrHelper.teleportation.options.floorMeshes[0], club.floorMesh);
    assert.equal(club.vrHelper.teleportation.selection, club.vrHelper.pointerSelection);
    assert.equal(club.vjManualMode, false);
    // The floor slab extends past the brick shell; the arc must stop at the walls
    // and the DJ platform, and re-applying the mode must not duplicate blockers.
    club.setVRComfortMode(true);
    assert.deepEqual(
        club.vrHelper.teleportation.options.pickBlockerMeshes.map(mesh => mesh.name).sort(),
        [...sceneMeshes.keys(), 'ledWallCollider'].sort()
    );
    assert.equal(originalTeleport.options.pickBlockerMeshes.length, sceneMeshes.size + 1);
    // The balcony deck (with its stair treads) is a teleport floor alongside the club floor, registered once.
    assert.deepEqual([...club.vrHelper.teleportation.options.floorMeshes].map(mesh => mesh.name), ['floor', 'mezzDeck']);
    assert.deepEqual([...originalTeleport.options.floorMeshes].map(mesh => mesh.name).sort(), ['floor', 'mezzDeck']);

    // Outside a session the preference is stored, teleport is left registered but inert,
    // and nothing throws; the IN_XR handler re-applies the mode on entry.
    club.vrHelper.baseExperience.state = 3;
    club.setVRComfortMode(false);
    assert.equal(club.movementFeature, null);
    assert.equal(club.vrHelper.teleportation.teleportationEnabled, false);
});

test('social wheel maps stick directions, paginates, and restores turning only after centering', async () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const club = Object.create(window.VRClubUI.prototype);
    const movement = { rotationEnabled: false };
    const teleport = { rotationEnabled: false };
    club._vrSocialWheel = {
        page: 'home', offset: 0, selected: -1, open: true, x: 0, y: 0,
        mesh: { setEnabled(on) { this.enabled = on; } },
        armed: true, busy: false,
        turning: [{ feature: movement, enabled: true }, { feature: teleport, enabled: false }]
    };
    club._drawVRSocialWheel = () => {};
    club._moveVRSocialWheel(0, -1);
    assert.equal(club._socialWheelItems()[club._vrSocialWheel.selected].label, 'CHAT');
    club._moveVRSocialWheel(1, 0);
    assert.equal(club._socialWheelItems()[club._vrSocialWheel.selected].label, 'REACTIONS');
    club._moveVRSocialWheel(0, 1);
    assert.equal(club._socialWheelItems()[club._vrSocialWheel.selected].label, 'MICROPHONE');
    club._closeVRSocialWheel();
    assert.equal(movement.rotationEnabled, false, 'closing on a deflected stick must not turn the guest');
    club._moveVRSocialWheel(0, 0);
    assert.equal(movement.rotationEnabled, true);
    assert.equal(teleport.rotationEnabled, false, 'restore the actual previous setting');
    club._vrSocialWheel.open = true;
    club._vrSocialWheel.armed = false;
    club._moveVRSocialWheel(1, 0);
    assert.equal(club._vrSocialWheel.selected, -1, 'a held stick cannot select twice');
    club._moveVRSocialWheel(0, 0);
    club._moveVRSocialWheel(1, 0);
    assert.equal(club._socialWheelItems()[club._vrSocialWheel.selected].label, 'REACTIONS');
    club._closeVRSocialWheel(true);
    assert.equal(movement.rotationEnabled, true, 'forced lifecycle cleanup restores turning without waiting for center');
    club._vrQuickMenuPageDefinitions = () => Array.from({ length: 12 }, (_, n) => ({ label: `Item ${n}` }));
    club._vrSocialWheel.page = 'gestures';
    club._vrSocialWheel.offset = 1;
    assert.equal(club._socialWheelItems()[0].label, 'Item 5');
    assert.ok(club._socialWheelItems().some(item => item.more));
    assert.equal(club._socialWheelItems().length, 8);
    club._vrSocialWheel.page = 'chatAudience';
    club._vrSocialWheel.offset = 0;
    assert.equal(club._socialWheelItems().at(-2).target, 'chat', 'recipient selection returns to the chat phrases');
});

test('VR controller pointers appear independently for controls or trigger use and hide when idle', () => {
    const { window } = loadClassic('js/club/02-lifecycle.js', { VRClubCore: class {}, BABYLON: {} });
    const club = Object.create(window.VRClubLifecycle.prototype);
    const menu = {}, button = { parent: menu }, desk = {}, seat = { metadata: { vrclubSeats: [{}] } };
    const target = { left: null, right: null };
    const left = { uniqueId: 'left', pointer: {}, inputSource: { gamepad: { buttons: [{ value: 0 }] } } };
    const right = { uniqueId: 'right', pointer: {}, inputSource: { gamepad: { buttons: [{ value: 0 }] } } };
    const visual = controller => ({ laser: { parent: controller.pointer, isDisposed: () => false }, cursor: {} });
    club._xrControllers = [left, right];
    club._xrPointerVisuals = [visual(left), visual(right)];
    club.vrHelper = { pointerSelection: { getMeshUnderPointer: id => target[id] } };
    club._vrQuickMenuRoot = menu;
    club._vjDesk = { panels: [{ mesh: desk }] };
    club.isInVRMode = true;
    const states = () => club._xrPointerVisuals.map(v => [v.laser.visibility, v.cursor.visibility]);
    club._updateXRPointerVisibility();
    assert.deepEqual(states(), [[0, 0], [0, 0]]);
    target.left = button;
    club._updateXRPointerVisibility();
    assert.deepEqual(states(), [[1, 1], [0, 0]]);
    target.left = null;
    right.inputSource.gamepad.buttons[0].value = 0.3;
    club._updateXRPointerVisibility();
    assert.deepEqual(states(), [[0, 0], [1, 1]]);
    right.inputSource.gamepad.buttons[0].value = 0;
    for (const mesh of [desk, seat, { metadata: { vrclubDoor: 0 } },
        { metadata: { vrclubRestroom: { action: 'tap', fixture: 0 } } }]) {
        target.right = mesh;
        club._updateXRPointerVisibility();
        assert.deepEqual(states(), [[0, 0], [1, 1]]);
    }
    target.right = { name: 'floor' };
    club._updateXRPointerVisibility();
    assert.deepEqual(states(), [[0, 0], [0, 0]], 'ordinary room geometry is not an interaction');
    club._xrPointerVisuals[0].laser.isDisposed = () => true;
    club._updateXRPointerVisibility();
    assert.equal(club._xrPointerVisuals.length, 1, 'disconnected controller visuals are retired');
});

test('VR entry starts on the opposite pavement facing the club, preserves tracked height and discards old motion', () => {
    const B = require('../js/vendor/babylon.js');
    const layout = loadClassic('js/cityDistrict.js').window.CityLayout;
    const { window } = loadClassic('js/club/02-lifecycle.js', { VRClubCore: class {}, BABYLON: B });
    window.CityLayout = layout;
    assert.ok(layout.vrEntry.z > layout.roadTo + 0.5);
    assert.ok(layout.vrEntry.z < layout.farFront - 0.5);
    assert.ok(layout.vrEntry.z - layout.doorZ > 15, 'the entrance needs a wide establishing view');
    for (const available of [true, false]) {
        const initialPose = new B.Observable();
        const notices = [];
        const club = Object.assign(Object.create(window.VRClubLifecycle.prototype), {
            _streetDoor: { open: available }, _xrHeadHeight() {},
            _activeSeat: { id: 'old-seat' }, standFromSeat() { this._activeSeat = null; },
            jumpState: { active: true }, _vrFallSpeed: 9,
            showErrorMessage: text => notices.push(text)
        });
        club._setupXRSession({ baseExperience: {
            onInitialXRPoseSetObservable: initialPose, onStateChangedObservable: new B.Observable()
        } });
        for (const height of [1.6, 1.1, 0]) {
            const camera = {
                position: new B.Vector3(8, 99, -19), rotationQuaternion: B.Quaternion.Identity(),
                cameraDirection: new B.Vector3(1, 2, 3), cameraRotation: new B.Vector2(1, 2),
                _deferredUpdated: true
            };
            initialPose.notifyObservers(camera);
            assert.deepEqual(camera.position.asArray(), available ? [layout.vrEntry.x, layout.groundY, layout.vrEntry.z] : [0, 0, -12]);
            camera.position.y += height; // Babylon's first-frame height compensation.
            assert.equal(camera.position.y, height + (available ? layout.groundY : 0));
            const forward = new B.Vector3();
            B.Vector3.Forward().rotateByQuaternionToRef(camera.rotationQuaternion, forward);
            assert.ok(Math.abs(forward.x) < 1e-9 && forward.z < -0.99, 'face the club, not the copied desktop heading');
            assert.deepEqual(camera.cameraDirection.asArray(), [0, 0, 0]);
            assert.deepEqual(camera.cameraRotation.asArray(), [0, 0]);
            assert.equal(camera._deferredUpdated, false, 'a previous session must not overwrite the arrival');
            assert.equal(club._walkLevel, available ? layout.groundY : 0);
            assert.equal(club._vrFallSpeed, 0);
            assert.equal(club.jumpState.active, false);
            assert.equal(club._activeSeat, null);
        }
        assert.equal(notices.length, available ? 0 : 3, 'an unavailable street must give an explicit indoor fallback notice');
    }
});

test('Gashouder VR entry starts just inside the main entrance, facing the stage', () => {
    const B = require('../js/vendor/babylon.js');
    const venue = loadClassic('js/gashouderVenue.js').window.GASHOUDER_VENUE;
    const { window } = loadClassic('js/club/02-lifecycle.js', { VRClubCore: class {}, BABYLON: B });
    window.GASHOUDER_VENUE = venue;
    const initialPose = new B.Observable();
    const club = Object.assign(Object.create(window.VRClubLifecycle.prototype), {
        venueId: 'gashouder', _xrHeadHeight() {}, standFromSeat() {},
        jumpState: { active: true }, _vrFallSpeed: 1
    });
    club._setupXRSession({ baseExperience: {
        onInitialXRPoseSetObservable: initialPose, onStateChangedObservable: new B.Observable()
    } });
    const camera = {
        position: new B.Vector3(0, 0, 0), rotationQuaternion: B.Quaternion.Identity(),
        cameraDirection: new B.Vector3(1, 2, 3), cameraRotation: new B.Vector2(1, 2), _deferredUpdated: true
    };
    initialPose.notifyObservers(camera);
    assert.deepEqual(camera.position.asArray(), [venue.vrEntry.x, 0, venue.vrEntry.z]);
    assert.ok(venue.vrEntry.z < venue.dimensions.innerRadius && venue.vrEntry.z > 21);
    const forward = new B.Vector3();
    B.Vector3.Forward().rotateByQuaternionToRef(camera.rotationQuaternion, forward);
    assert.ok(forward.z < -0.99);
    assert.deepEqual(camera.cameraDirection.asArray(), [0, 0, 0]);
    assert.equal(camera._deferredUpdated, false);
    assert.equal(club.jumpState.active, false);
});

test('Enter VR waits for background model loading, with a ceiling', async () => {
    const run = async ({ settleModels, supported = true }) => {
        const timers = [];
        const button = {
            disabled: false, textContent: '', title: '',
            classList: { toggle() {} },
            addEventListener() {}
        };
        let resolveModels;
        const { window } = loadClassic('js/club/10-ui.js', {
            VRClubAnimationFinish: class {},
            document: { getElementById: id => (id === 'vrButton' ? button : null) },
            navigator: { xr: { isSessionSupported: async () => supported } },
            setTimeout: (fn) => { timers.push(fn); return timers.length; },
            clearTimeout() {},
            BABYLON: { WebXRState: { IN_XR: 2, NOT_IN_XR: 3 } }
        });
        const club = Object.create(window.VRClubUI.prototype);
        club.modelLoadPromise = new Promise(resolve => { resolveModels = resolve; });
        club.scene = { whenReadyAsync: async () => {} };
        club._setupVRButton({ baseExperience: { onStateChangedObservable: { add() {} } } });
        const flush = () => new Promise(resolve => setImmediate(resolve));
        await flush();
        const whileLoading = { disabled: button.disabled, label: button.textContent };
        if (settleModels) resolveModels(); else timers.forEach(fn => fn());
        await flush(); await flush();
        return { whileLoading, after: { disabled: button.disabled, label: button.textContent }, hidden: button.hidden };
    };

    const loaded = await run({ settleModels: true });
    assert.deepEqual(loaded.whileLoading, { disabled: true, label: '\u{1F97D} Preparing VR\u2026' });
    assert.deepEqual(loaded.after, { disabled: false, label: '\u{1F97D} Enter VR' });

    const stalled = await run({ settleModels: false });
    assert.equal(stalled.whileLoading.disabled, true);
    assert.equal(stalled.after.disabled, false, 'a stalled load must not lock VR out');
    assert.equal(loaded.hidden, false);
    assert.equal((await run({ settleModels: true, supported: false })).hidden, true,
        'incompatible devices must not show a VR entry option');
});

test('a dropped live stream reconnects with bounded backoff; files and bad URLs do not', async () => {
    const timeouts = [];
    let interval = null;
    const toasts = [];
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {},
        setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
        clearTimeout() {},
        setInterval: (fn) => { interval = fn; return 1; },
        log: { warn() {}, info() {}, error() {} }
    });
    const listeners = {};
    const audio = {
        paused: false, currentTime: 0, src: '', loads: 0, plays: 0,
        addEventListener(type, fn) { listeners[type] = fn; },
        load() { this.loads++; },
        play() { this.plays++; return Promise.resolve(); }
    };
    const club = Object.create(window.VRClubUI.prototype);
    club.audioElement = audio;
    club.showErrorMessage = message => toasts.push(message);
    club._watchAudioStream(audio);
    club._audioKind = 'stream';
    club._audioStreamUrl = 'https://radio.example/live';

    // A URL that never played is left to the play() rejection path.
    listeners.error();
    assert.equal(timeouts.length, 0, 'a stream that never started was retried');

    listeners.playing();
    listeners.error();
    assert.deepEqual(timeouts.map(t => t.ms), [2000]);
    listeners.error();
    assert.equal(timeouts.length, 1, 'a second fault while a retry is pending scheduled another');
    timeouts.shift().fn();
    assert.equal(audio.src, 'https://radio.example/live');
    assert.equal(audio.loads, 1);
    assert.equal(audio.plays, 1);

    // An un-paused stream whose clock stops for 8 s is treated as dropped.
    audio.currentTime = 42;
    for (let tick = 0; tick < 5; tick++) interval();
    assert.deepEqual(timeouts.map(t => t.ms), [5000], 'a stalled stream was not reconnected');
    timeouts.shift().fn();
    listeners.error();
    timeouts.shift().fn();
    listeners.error();
    assert.equal(timeouts.length, 0, 'retries are not bounded');
    await new Promise(resolve => setImmediate(resolve));
    assert.match(toasts.at(-1), /could not be reconnected/);

    // With the club's own set to fall back on, an exhausted stream hands over to it instead of leaving silence.
    const handovers = [];
    club.musicLibrary = { fallBackToDefault: () => { handovers.push('club set'); return Promise.resolve(true); } };
    toasts.length = 0;
    listeners.playing();
    for (let attempt = 0; attempt < club.constructor.STREAM_RETRY_DELAYS_MS.length; attempt++) {
        listeners.error();
        timeouts.shift().fn();
    }
    listeners.error();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(handovers, ['club set'], 'the club\u2019s own set took over');
    assert.ok(!toasts.some(message => /could not be reconnected/.test(message)), 'no dead-end message when something is playing');
    club.musicLibrary = null;

    // A successful reconnect resets the budget; user pauses never trigger recovery.
    listeners.playing();
    audio.paused = true;
    for (let tick = 0; tick < 10; tick++) interval();
    assert.equal(timeouts.length, 0, 'a paused stream was treated as stalled');

    // Local files are never re-fetched; a decode error is explained instead.
    club._audioKind = 'file';
    listeners.error();
    assert.equal(timeouts.length, 0);
    assert.match(toasts.at(-1), /file cannot be played/);
});

test('a dropped on-demand episode reconnects at its position; live streams restart', () => {
    const timeouts = [];
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {},
        setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
        clearTimeout() {},
        setInterval: () => 1,
        log: { warn() {}, info() {}, error() {} }
    });
    const listeners = {};
    const audio = {
        paused: false, currentTime: 0, duration: Infinity, src: '',
        addEventListener(type, fn) { listeners[type] = fn; },
        load() { this.currentTime = 0; },
        play() { return Promise.resolve(); }
    };
    const club = Object.create(window.VRClubUI.prototype);
    club.audioElement = audio;
    club.showErrorMessage = () => {};
    club._watchAudioStream(audio);
    club._audioKind = 'stream';
    club._audioStreamUrl = 'https://mcdn.example/803.mp3';
    listeners.playing();

    // A live stream (infinite duration) has no position to return to.
    audio.currentTime = 600;
    listeners.error();
    delete listeners.loadedmetadata;
    timeouts.shift().fn();
    assert.equal(listeners.loadedmetadata, undefined, 'a live stream tried to seek');

    // An hour-long episode resumes where it dropped, once the reload has metadata.
    audio.duration = 3565;
    audio.currentTime = 1834.5;
    listeners.error();
    timeouts.shift().fn();
    assert.equal(audio.currentTime, 0, 'reloading the element resets its position');
    listeners.loadedmetadata();
    assert.equal(audio.currentTime, 1834.5);
});

test('VR viewpoints preserve seated eye height and orientation without moving the desktop camera', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/10-ui.js', {
        BABYLON, VRClubAnimationFinish: class {}
    });
    const xrCamera = {
        position: new BABYLON.Vector3(0, 1.15, -12),
        _deferOnly: true, _deferredUpdated: true, _deferredPositionUpdate: new BABYLON.Vector3(0, 1.15, -12),
        realWorldHeight: 1.15,
        rotationQuaternion: BABYLON.Quaternion.Identity()
    };
    const orientation = xrCamera.rotationQuaternion.clone();
    const desktopPosition = new BABYLON.Vector3(0, 1.7, -5);
    const club = {
        isInVRMode: true,
        vrHelper: { baseExperience: { camera: xrCamera } },
        camera: { position: desktopPosition.clone() },
        _xrHeadHeight: () => 1.15,
        showCameraTransitionFeedback() {}
    };
    const move = window.VRClubUI.prototype.moveCameraToPreset;
    move.call(club, 'djBooth');
    assert.equal(xrCamera.position.y, 1.65);
    assert.equal(club._walkLevel, 0.5, 'the booth preset records the riser height');
    move.call(club, 'danceFloor');
    assert.equal(xrCamera.position.y, 1.15);
    assert.equal(xrCamera.position.x, -2.8);
    assert.equal(xrCamera.position.z, -9.2);
    assert.ok(xrCamera._deferredPositionUpdate.equals(xrCamera.position), 'a queued walking step must not undo travel');
    assert.ok(xrCamera.rotationQuaternion.equals(orientation));
    assert.ok(club.camera.position.equals(desktopPosition));
    const destination = xrCamera.position.clone();
    let reported = false;
    club._xrHeadHeight = () => null;
    club.showErrorMessage = () => { reported = true; };
    move.call(club, 'balcony');
    assert.ok(xrCamera.position.equals(destination), 'wait for actual tracking instead of inventing eye height');
    assert.equal(reported, true);
});

test('VR jump arc is identical at 72 and 120 Hz and lands at the player\'s own eye height', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/02-lifecycle.js', {
        BABYLON, VRClubCore: class {}
    });
    const proto = window.VRClubLifecycle.prototype;
    const jump = (hz) => {
        const xrCamera = {
            position: new BABYLON.Vector3(0, 1.15, -12), applyGravity: true,
            _deferOnly: true, _deferredUpdated: true, _deferredPositionUpdate: new BABYLON.Vector3(0, 1.15, -12)
        };
        const club = {
            jumpState: { active: false, velocity: 0 },
            _jumpRayDir: new BABYLON.Vector3(0, -1, 0),
            _jumpRay: new BABYLON.Ray(BABYLON.Vector3.Zero(), new BABYLON.Vector3(0, -1, 0), 2.5),
            // A collidable floor at y = 0.
            scene: { pickWithRay: (ray) => {
                const distance = ray.origin.y;
                return distance >= 0 && distance <= ray.length
                    ? { hit: true, distance, pickedPoint: new BABYLON.Vector3(ray.origin.x, 0, ray.origin.z) }
                    : { hit: false };
            } },
            _pickJumpGround: proto._pickJumpGround,
            _stepVRJump: proto._stepVRJump
        };
        proto._startVRJump.call(club, xrCamera);
        let apex = xrCamera.position.y;
        let frames = 0;
        while (club.jumpState.active && frames < 1000) {
            xrCamera.position.copyFrom(xrCamera._deferredPositionUpdate);
            club._stepVRJump(xrCamera, 1 / hz);
            apex = Math.max(apex, xrCamera.position.y);
            frames++;
        }
        assert.ok(xrCamera._deferredPositionUpdate.equals(xrCamera.position), 'walking must not discard the jump arc');
        return { apex, airtime: frames / hz, landedAt: xrCamera.position.y, gravity: xrCamera.applyGravity };
    };
    const at72 = jump(72);
    const at120 = jump(120);
    assert.ok(Math.abs(at72.apex - at120.apex) < 0.02, `apex depends on refresh rate: ${at72.apex} vs ${at120.apex}`);
    assert.ok(Math.abs(at72.airtime - at120.airtime) < 0.03, `airtime depends on refresh rate: ${at72.airtime} vs ${at120.airtime}`);
    assert.ok(at72.apex - 1.15 > 0.35 && at72.apex - 1.15 < 0.55, `unrealistic jump height ${at72.apex - 1.15}`);
    assert.equal(at72.landedAt, 1.15, 'a seated player was re-seated at a different eye height');
    assert.equal(at120.landedAt, 1.15);
    assert.equal(at72.gravity, false, 'landing must not re-enable camera gravity (it fights the walking-surface follow)');
});

test('haptics are desk-only: no option, no preference, no bass or menu vibration, one light tick API on the VJ desk', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    assert.equal(window.VRClubUI.prototype.pulseHaptic, undefined, 'menu feedback pulses were removed with the option');
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /vjBassHapticsBtn|>\s*HAPTICS\s*</i, 'the VJ panel has no Haptics button');
    for (const file of ['js/club/01-core.js', 'js/club/07-animation-core.js', 'js/club/10-ui.js', 'js/club/11-audio-crowd.js', 'js/ui-init.js', 'js/vjDesk.js']) {
        assert.doesNotMatch(readClubSource(join(ROOT, file)), /bassHaptics|pulseHaptic|hapticActuators|vibrationActuator|vrclub\.bassHaptics/, file);
    }
    // The only controller vibration in the club is the desk's own tick, through the motion controller's pulse().
    for (const file of ['js/club/01-core.js', 'js/club/02-lifecycle.js', 'js/club/07-animation-core.js', 'js/club/10-ui.js', 'js/club/11-audio-crowd.js', 'js/ui-init.js']) {
        assert.doesNotMatch(readClubSource(join(ROOT, file)), /\.pulse\(/, `${file} must not vibrate a controller`);
    }
    assert.match(readFileSync(join(ROOT, 'js/vjDesk.js'), 'utf8'), /motion\.pulse\(/);
    const club = Object.create(window.VRClubUI.prototype);
    club.multiplayer = null;
    club._multiplayer = () => null;
    const comfort = club._vrQuickMenuPageDefinitions('comfort').filter(Boolean).map(item => item.label);
    assert.ok(!comfort.includes('HAPTICS'), 'the VR COMFORT page has no HAPTICS button');
    assert.ok(comfort.includes('SAFE MODE') && comfort.includes('LOCOMOTION'));
});

test('clear-air test suppresses fog and particles despite smoke cues in both modes', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', {
        VRClubEffects: class {}
    });
    const update = window.VRClubAnimationCore.prototype.updateFogMachines;
    for (const isInVRMode of [false, true]) {
        const systems = Array.from({ length: 4 }, () => ({
            stops: 0,
            resets: 0,
            stop() { this.stops++; },
            reset() { this.resets++; },
            start() { assert.fail('Clear-air test must not start particles'); }
        }));
        const club = {
            isInVRMode,
            atmosphereTestDisabled: true,
            smokeActive: true,
            scene: { fogEnabled: true },
            haze: systems[0],
            dustMotes: systems[1],
            fogMachines: systems.slice(2).map(emitter => ({
                emitter, isBursting: true, burstTimer: 2
            }))
        };
        update.call(club, { time: 1, dt: 1 / 60 });
        club.scene.fogEnabled = true;
        update.call(club, { time: 2, dt: 1 / 60 });
        assert.equal(club.scene.fogEnabled, false);
        assert.equal(club.smokeActive, true);
        assert.ok(systems.every(system => system.stops === 1 && system.resets === 1));
        assert.ok(club.fogMachines.every(machine => !machine.isBursting && machine.burstTimer === 0));
    }
});

test('MY LOOK: the player\'s man/woman choice is saved, rebuilds the body and refreshes the restroom mirror', () => {
    const store = new Map();
    const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
    const BABYLON = { Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {} };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON, localStorage });
    const proto = window.VRClubAudioCrowd.prototype;
    const spawned = [];
    let refreshed = 0, disposed = 0;
    const club = {
        _localRig: { dispose() { disposed++; } }, _mirrorSignature: 7,
        _spawnLocalPlayerBody() { spawned.push(proto.getLocalAvatarStyle.call(club)); },
        _refreshVRQuickMenu() { refreshed++; },
        getLocalAvatarStyle: proto.getLocalAvatarStyle
    };
    assert.equal(proto.getLocalAvatarStyle.call(club), 'female', 'new visitors start as a woman, as before');
    assert.equal(proto.setLocalAvatarStyle.call(club, 'male'), 'male');
    assert.equal(store.get('vrclub.avatarStyle'), 'male', 'saved for this player');
    assert.equal(proto.getLocalAvatarStyle.call(club), 'male');
    assert.deepEqual(spawned, ['male']);
    assert.equal(disposed, 1);
    assert.equal(club._mirrorSignature, -1, 'the mirror re-lists the new body');
    assert.equal(refreshed, 1);
    assert.equal(proto.setLocalAvatarStyle.call(club, 'anything else'), 'female');
});

test('street people are held only when clearly behind the viewer, never inside any realistic field of view, and resume early', () => {
    const BABYLON = { Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {}, Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } } };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON, log: { info() {}, warn() {}, error() {} } });
    const needs = window.VRClubAudioCrowd.needsAnimation;
    // The viewer looks along +z from the origin; a character 10 m away at `deg` off the gaze, level with the eyes.
    const at = (wasPaused, deg, distance = 10) => {
        const a = deg * Math.PI / 180;
        return needs(wasPaused, 0, 0, 0, 0, 0, 1, Math.sin(a) * distance, 0, Math.cos(a) * distance);
    };
    // Nothing within 100 degrees of the gaze (a 200 degree field of view) is ever held, from either state.
    for (let deg = 0; deg <= 100; deg++) {
        assert.equal(at(false, deg), true, `playing at ${deg} deg`);
        assert.equal(at(true, deg), true, `paused one resumes at ${deg} deg`);
    }
    // Held only behind: past 130 degrees. A held one resumes by 115, with hysteresis in between.
    assert.equal(at(false, 129), true);
    assert.equal(at(false, 131), false);
    assert.equal(at(true, 131), false);
    assert.equal(at(true, 120), false, 'still held between 115 and 130');
    assert.equal(at(true, 114), true, 'resumed 114 degrees out, 60 degrees before the edge of a headset view');
    assert.equal(at(false, 120), true, 'one that is playing is not held at 120');
    // Close characters always animate (an arm's reach, a quick turn), with their own hysteresis.
    assert.equal(at(false, 180, 3.9), true);
    assert.equal(at(false, 180, 4.5), false);
    assert.equal(at(true, 180, 3.0), true);
    assert.equal(at(true, 180, 3.8), false);
    // Looking up or down does not hide the people in front: pitch is part of the angle.
    assert.equal(needs(false, 0, 1.7, 0, 0, 0.7, 0.7, 0, 1.7, 10), true, 'level people stay while looking 45 degrees up');
});

test('the finger joints of the raw Idle clip are posed once and dropped from the animation, nothing else', () => {
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, log: { info() {}, warn() {}, error() {} },
        BABYLON: { Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {}, Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } } }
    });
    const quat = (x, y, z, w) => ({ x, y, z, w, copyFrom(o) { Object.assign(this, { x: o.x, y: o.y, z: o.z, w: o.w }); } });
    const make = (name, property, key) => ({
        target: { name: `queue2_${name}`, [property]: quat(0, 0, 0, 1) },
        animation: { targetProperty: property, getKeys: () => [{ frame: 0, value: key }, { frame: 30, value: quat(1, 1, 1, 1) }] }
    });
    const key = quat(0.1, 0.2, 0.3, 0.9);
    const animations = [
        make('Body', 'rotationQuaternion', quat(0, 0, 0, 1)), make('Wrist.L', 'rotationQuaternion', quat(0, 0, 0, 1)),
        make('Index2.L', 'rotationQuaternion', key), make('Thumb1.R', 'rotationQuaternion', key),
        make('Pinky4.R', 'rotationQuaternion', key), make('Foot.L', 'rotationQuaternion', quat(0, 0, 0, 1))
    ];
    const removed = [];
    const group = { targetedAnimations: animations.slice(), removeTargetedAnimation(a) { removed.push(a); } };
    assert.equal(window.VRClubAudioCrowd._freezeFingerChannels(group, 'queue2_'), 3);
    assert.deepEqual(removed.map(a => animations.find(t => t.animation === a).target.name), ['queue2_Index2.L', 'queue2_Thumb1.R', 'queue2_Pinky4.R']);
    for (const t of animations.slice(2, 5)) assert.equal(t.target.rotationQuaternion.w, 0.9, 'posed at the first key');
    assert.equal(animations[0].target.rotationQuaternion.w, 1, 'a body joint is left to the clip');
    assert.equal(window.VRClubAudioCrowd._freezeFingerChannels(null), 0);
});

test('a guest out on the street is neither drawn nor animated here while the street is hidden, and returns mid-clip', () => {
    const { window } = loadClassic('js/avatarManager.js', {
        BABYLON: {}, performance: { now: () => 0 }, AudioUtils: loadClassic('js/audioUtils.js').window.AudioUtils
    });
    window.CityLayout = loadClassic('js/cityDistrict.js', { BABYLON: {} }).window.CityLayout;
    const proto = window.AvatarManager.prototype;
    let refreshed = 0;
    const manager = { club: { _cityVisible: false, _refreshContactShadows() { refreshed++; } }, _applyHidden: proto._applyHidden };
    const log = [];
    let playing = true;
    const group = { get isPlaying() { return playing; }, pause() { playing = false; log.push('pause'); }, restart() { playing = true; log.push('restart'); } };
    const peer = {
        hidden: false, culled: false, root: { position: { x: 4, z: 9 }, enabled: true, setEnabled(v) { this.enabled = v; } },
        person: { current: 'Idle', groups: { Idle: group } }
    };
    proto._updateCulling.call(manager, peer);
    assert.equal(peer.culled, true);
    assert.equal(peer.root.enabled, false, 'not drawn');
    assert.equal(playing, false, 'not animated');
    assert.equal(refreshed, 1);
    // A clip that starts while they are away is held too.
    playing = true; proto._updateCulling.call(manager, peer);
    assert.equal(playing, false);
    // The street comes back: they return, resumed in place.
    manager.club._cityVisible = true;
    proto._updateCulling.call(manager, peer);
    assert.deepEqual([peer.culled, peer.root.enabled, playing], [false, true, true]);
    assert.equal(log.at(-1), 'restart');
    // In the club, or on the stair, or in the doorway, nobody is ever held; and with no street at all nothing is.
    manager.club._cityVisible = false;
    for (const [x, z] of [[0, -12], [-8, -3], [1, 3], [0, 5.5]]) {
        peer.root.position.x = x; peer.root.position.z = z;
        proto._updateCulling.call(manager, peer);
        assert.equal(peer.culled, false, `${x},${z} is inside`);
    }
    delete manager.club._cityVisible;
    peer.root.position.x = 4; peer.root.position.z = 9;
    proto._updateCulling.call(manager, peer);
    assert.equal(peer.culled, false, 'a club with no street culls nobody');
    // A guest hidden by the personal-space bubble stays hidden after returning from the street.
    manager.club._cityVisible = false; peer.hidden = true;
    proto._updateCulling.call(manager, peer);
    manager.club._cityVisible = true;
    proto._updateCulling.call(manager, peer);
    assert.equal(peer.root.enabled, false);
});

test('remote pose work pauses only clearly behind the view, retaining the same body and clip, with mirror and close-range exceptions', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/avatarManager.js', { BABYLON });
    window.VRClubAudioCrowd = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON, VRClubUI: class {}, log: { info() {}, warn() {}, error() {} }
    }).window.VRClubAudioCrowd;
    const direction = new BABYLON.Vector3(0, -0.15, 1).normalize();
    const camera = { position: new BABYLON.Vector3(0, 4.7, 0), getDirectionToRef(_axis, out) { out.copyFrom(direction); } };
    const manager = Object.assign(Object.create(window.AvatarManager.prototype), {
        club: {}, scene: { activeCamera: camera }
    });
    let playing = true;
    const group = { get isPlaying() { return playing; }, pause() { playing = false; }, restart() { playing = true; } };
    const person = { current: 'Dance_Loop', groups: { Dance_Loop: group } };
    const peer = {
        hidden: false, culled: false, animPaused: false, person,
        root: { position: new BABYLON.Vector3(0, 0, 25), enabled: true, setEnabled(value) { this.enabled = value; } }
    };
    manager._updateCulling(peer);
    assert.equal(playing, true, 'distant dancer viewed from balcony must keep dancing');
    direction.z = -1;
    manager._updateCulling(peer);
    assert.equal(playing, false, 'a clearly unseen pose can be held');
    assert.equal(peer.root.enabled, true, 'position, collision and membership remain enabled');
    assert.equal(peer.person, person);
    assert.equal(person.current, 'Dance_Loop');
    direction.set(Math.sin(110 * Math.PI / 180), 0, Math.cos(110 * Math.PI / 180));
    manager._updateCulling(peer);
    assert.equal(playing, true, 'resume well before entering the headset field of view');
    direction.set(0, 0, -1);
    manager._updateCulling(peer);
    assert.equal(playing, false);
    manager.club.restroomMirrorTexture = { refreshRate: 1 };
    manager._updateCulling(peer);
    assert.equal(playing, true, 'a guest behind the viewer may be visible in the mirror');
    manager.club.restroomMirrorTexture.refreshRate = 0;
    peer.root.position.set(0, 3, 2);
    manager._updateCulling(peer);
    assert.equal(playing, true, 'nearby guests never visibly unfreeze');
    peer.hidden = true;
    manager._applyHidden(peer);
    assert.equal(peer.root.enabled, false, 'personal-space safety still wins');
    assert.equal(playing, false);
});

test('the road paint is biased toward the camera so it cannot depth-fight the asphalt it lies on', () => {
    const BABYLON = {
        PBRMaterial: { PBRMATERIAL_ALPHATEST: 1, PBRMATERIAL_OPAQUE: 0 }, Material: { AllDirtyFlag: 0xff },
        Vector3: class {}
    };
    const { window } = loadClassic('js/cityDistrict.js', { BABYLON });
    const make = name => ({ name, markAsDirty() {} });
    const decals = make('decals'), asphalt = make('asphalt'), windows = make('windows');
    window.CityDistrict._styleCityMaterials.call({ maxLights: 3 }, [decals, asphalt, windows]);
    assert.equal(decals.transparencyMode, 1, 'the paint is alpha-tested, not blended');
    assert.ok(decals.zOffset < 0 && decals.zOffsetUnits < 0, 'the baked paint lies exactly on the road: it needs a depth bias');
    assert.equal(asphalt.zOffset, undefined, 'the road itself is not biased');
    assert.equal(windows.zOffset, undefined);
    assert.equal(windows.emissiveIntensity, 1.7);
});

test('toasts: failures are red assertive alerts, notices are calm polite statuses, and the wording decides', () => {
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }
    });
    const kind = window.VRClubUI.toastKind;
    // Real messages from the app: notices.
    for (const text of ['Standing up', 'Your character: woman', 'Joining "party"…', 'Left the room', 'Graphics quality: HIGH',
        'Auto quality on: graphics step down if frames are missed', 'Only the host (Ann) controls the music. Leave the room to take over.',
        'Sent: Hello', 'Blocked Ann: you will not see or hear each other', 'Nothing to seek in: a live stream has no position.',
        'You can no longer see the host, so your music and lights are your own again.', 'No music yet: use ADD LINKS in the Music menu to save your own set.',
        'Seated mode on: you sit, your avatar stands', 'NOCTURNE auto show resumed', 'Photosensitive Safe Mode blocks strobes.']) {
        assert.equal(kind(text), 'info', text);
    }
    // Failures.
    for (const text of ['Could not copy. Share the room code instead: 123456', 'The stream stopped and could not be reconnected. Choose another station.',
        'Audio loaded, but playback was blocked. Press Play again.', 'This audio file cannot be played. Try an MP3, AAC, OGG or WAV file.',
        'Invalid audio URL. Use http://, https:// or blob: only.', 'VR unavailable. Connect your headset via Link/Air Link.',
        'Graphics context lost. Reloading the club…', 'The music player is not ready yet.', 'Social action failed: x',
        'This relay needs an update before it can deliver selected-recipient chat. Nothing was sent.', 'Stream interrupted — reconnecting (attempt 1 of 3)…']) {
        assert.equal(kind(text), 'error', text);
    }
    assert.equal(kind(undefined), 'info');

    const made = [];
    const documentStub = {
        createElement: () => { const el = { style: {}, attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); c.parent = this; }, remove() { this.removed = true; } }; made.push(el); return el; },
        body: { appendChild() {} }
    };
    const timers = [];
    const { window: w2 } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: documentStub,
        setTimeout: (fn, ms) => { timers.push(ms); }
    });
    const club = Object.create(w2.VRClubUI.prototype);
    club.showErrorMessage('Standing up');
    club.showErrorMessage('Could not copy');
    club.showErrorMessage('Forced red', 'error');
    club.showErrorMessage('Could not do it, but only a hint', 'info');
    assert.equal(club._statusHost.attrs.role, 'status');
    assert.equal(club._statusHost.attrs['aria-live'], 'polite');
    assert.equal(club._toastHost.attrs.role, 'alert');
    assert.equal(club._toastHost.attrs['aria-live'], 'assertive');
    assert.deepEqual(club._statusHost.children.map(c => c.textContent), ['Standing up', 'Could not do it, but only a hint']);
    assert.deepEqual(club._toastHost.children.map(c => c.textContent), ['Could not copy', 'Forced red']);
    assert.ok(club._toastHost.children[0].style.cssText.includes('rgba(200,0,0'), 'errors stay red');
    assert.ok(!club._statusHost.children[0].style.cssText.includes('rgba(200,0,0'), 'notices are not red');
    assert.deepEqual(timers, [3000, 4000, 4000, 3000]);
});

test('MY CHARACTER: the player picks one of the 17 people offline, it is saved, and the mirror shows it', () => {
    const store = new Map();
    const localStorage = {
        getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)
    };
    const BABYLON = { Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {}, Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } } };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON, localStorage });
    const Crowd = window.VRClubAudioCrowd, proto = Crowd.prototype;
    for (const id of Crowd.MY_CHARACTERS) assert.ok(Crowd.sourceIndex(id) >= 0, `${id} is a real source`);
    assert.equal(Crowd.MY_CHARACTERS.length, 17);
    const styles = [];
    const club = {
        _mirrorSignature: 3, refreshed: 0,
        getLocalAvatarStyle: proto.getLocalAvatarStyle, getLocalCharacter: proto.getLocalCharacter,
        setLocalCharacter: proto.setLocalCharacter, setLocalAvatarStyle(style) { styles.push(style); store.set('vrclub.avatarStyle', style); },
        _refreshVRQuickMenu() { this.refreshed++; }
    };
    assert.equal(club.getLocalCharacter(), null, 'nothing chosen: the default body');
    assert.equal(club.setLocalCharacter('f1'), 'f1');
    assert.equal(store.get('vrclub.myCharacter'), 'f1', 'saved');
    assert.equal(club._mirrorSignature, -1, 'the mirror re-lists');
    assert.equal(club.setLocalCharacter('m9'), 'm9');
    assert.equal(styles.at(-1), 'male', 'the first-person body follows the gender');
    assert.equal(club.setLocalCharacter('nobody'), null, 'unknown ids are refused');
    assert.equal(store.has('vrclub.myCharacter'), false);
    assert.equal(club.setLocalCharacter(null), null, 'the default is a choice too');
    store.set('vrclub.myCharacter', 'zz');
    assert.equal(club.getLocalCharacter(), null, 'a corrupt saved value is ignored');

    // The mirror: the relay's assignment in a room, the player's own choice offline.
    const venue = loadClassic('js/venueDressing.js', { BABYLON: {}, log: { info() {}, warn() {}, error() {} } }).window.VenueDressing;
    const mirror = { multiplayer: null, getLocalCharacter: () => 'm3', _mirrorAvatarId: venue._mirrorAvatarId };
    assert.equal(mirror._mirrorAvatarId(), 'm3');
    mirror.multiplayer = { connected: true, selfAvatar: 'f2' };
    assert.equal(mirror._mirrorAvatarId(), 'f2');
    mirror.multiplayer = { connected: true, selfAvatar: null };
    assert.equal(mirror._mirrorAvatarId(), null);

    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /<select[^>]*id="myCharacter"/);
});

test('MY CHARACTER: a saved online choice asks the relay, and storage and old-relay failures are visible', () => {
    const store = new Map(), errors = [], requests = [];
    let storageFails = false;
    const localStorage = {
        getItem: key => store.get(key) || null,
        setItem(key, value) { if (storageFails) throw new Error('quota'); store.set(key, value); },
        removeItem(key) { if (storageFails) throw new Error('quota'); store.delete(key); }
    };
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, BABYLON: {}, localStorage, log: { warn() {} }
    });
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    club.setLocalAvatarStyle = () => {};
    club.showErrorMessage = text => errors.push(text);
    club.multiplayer = { connected: true, selfAvatar: 'f1', client: { avatarSelectionSupported: true },
        selectAvatar: id => requests.push(id) };
    assert.equal(club.setLocalCharacter('m9'), 'm9');
    assert.deepEqual(requests, ['m9']);
    assert.equal(club.multiplayer.selfAvatar, 'f1', 'the acknowledged body remains authoritative');
    assert.equal(club.multiplayer.client.preferredAvatar, 'm9');
    storageFails = true;
    assert.equal(club.setLocalCharacter('f2'), false);
    assert.equal(club.getLocalCharacter(), 'm9');
    assert.equal(requests.length, 1);
    assert.match(errors.at(-1), /could not be saved/);
    storageFails = false;
    club.multiplayer.client.avatarSelectionSupported = false;
    assert.equal(club.setLocalCharacter('f2'), false);
    assert.equal(club.getLocalCharacter(), 'm9');
    assert.match(errors.at(-1), /relay needs an update/i);
    assert.equal(club.setLocalCharacter(null), null);
    assert.deepEqual(requests, ['m9', null]);
    assert.equal(club.getLocalCharacter(), null);
});

test('uploaded avatar selection is local, persistent and independent of the personal DJ', async () => {
    const store = new Map(), errors = [], rigs = [];
    let fail = false, rigFails = false, removed = false;
    const localStorage = {
        getItem: key => store.get(key) ?? null,
        setItem(key, value) { if (fail) throw new Error('storage blocked'); store.set(key, value); },
        removeItem: key => store.delete(key)
    };
    class AvatarRig {
        constructor(club, source) {
            if (rigFails) throw new Error('rig failure');
            this.source = source; this.ok = true; rigs.push(this);
        }
        dispose() { this.disposed = true; }
    }
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, BABYLON: {}, localStorage, AvatarRig, log: { warn() {} },
        CustomEvent: class { constructor(type) { this.type = type; } }
    });
    window.dispatchEvent = () => {};
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    const personal = { dispose() { this.disposed = true; } }, standard = {};
    club._customAvatarContainer = personal;
    club._crowdSourceContainers = [standard, standard];
    club._localRig = { dispose() { this.disposed = true; } };
    club._bodyEyeHeight = () => 1.7;
    club._syncMirrorDouble = () => {};
    club.showErrorMessage = text => errors.push(text);
    assert.equal(club.isCustomAvatarSelected(), true);
    assert.equal(club.setCustomAvatarSelected(false), true);
    assert.equal(store.get('vrclub.customAvatarSelected'), '0');
    assert.equal(club._localRig.source, standard);
    assert.equal(club._customAvatarContainer, personal);
    assert.equal(club._avatarContainerFor('female'), standard);
    fail = true;
    assert.equal(club.setCustomAvatarSelected(true), false);
    assert.equal(club.isCustomAvatarSelected(), false);
    assert.equal(club._localRig.source, standard);
    assert.equal(rigs.at(-1).disposed, true);
    assert.match(errors.at(-1), /could not be saved/);
    fail = false;
    rigFails = true;
    assert.equal(club.setCustomAvatarSelected(true), false);
    assert.equal(club._localRig.source, standard);
    assert.match(errors.at(-1), /could not be loaded/);
    rigFails = false;
    assert.equal(club.setCustomAvatarSelected(true), true);
    assert.equal(store.get('vrclub.customAvatarSelected'), '1');
    assert.equal(club._localRig.source, personal);
    assert.equal(club._avatarContainerFor('female'), personal);
    const venue = loadClassic('js/venueDressing.js', { BABYLON: {}, log: { info() {}, warn() {}, error() {} } }).window.VenueDressing;
    club._mirrorAvatarId = venue._mirrorAvatarId;
    club.getLocalCharacter = () => 'm9';
    assert.equal(club._mirrorAvatarId(), null, 'the uploaded rig provides the mirror body');
    club._djId = 'personal';
    assert.equal(club.setCustomAvatarSelected(false), true);
    assert.equal(club._mirrorAvatarId(), 'm9', 'the club character returns to the mirror');
    assert.equal(club._customAvatarContainer, personal);
    await assert.rejects(club.clearCustomAvatarGlb(), /another resident DJ/);
    club._djId = 'male';
    club._customAvatarCache = () => ({ init: async () => {}, db: true,
        _run: async () => { removed = true; } });
    const currentRig = club._localRig;
    await club.clearCustomAvatarGlb();
    assert.equal(removed, true);
    assert.equal(club._localRig, currentRig);
    assert.equal(currentRig.disposed, undefined);
    assert.equal(personal.disposed, true);
    assert.equal(club.setCustomAvatarSelected(true), false);
    assert.match(errors.at(-1), /Upload a personal avatar/);
});

test('a drag belongs to the pointer that started it: the other hand cannot steer or end it', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} } });
    const club = Object.create(window.VRClubUI.prototype);
    const calls = [];
    const seekMesh = {};
    club.scene = {};
    club._vrSeek = { mesh: seekMesh, drag: null };
    club._vrQuickMenuButtons = [];
    club._vjDeskDrag = null;
    club._beginVRSeek = () => { club._vrSeek.drag = { fraction: 0.2 }; calls.push('begin'); };
    club._moveVRSeek = () => calls.push('move');
    club._endVRSeek = () => { if (!club._vrSeek.drag) return; club._vrSeek.drag = null; calls.push('end'); };
    club.releaseVJDesk = () => calls.push('release');
    club.dragVJDesk = () => {};
    club.setupVJControlInteraction();
    assert.equal(club.scene.skipPointerMovePicking, true, 'idle pointer movement skips world picking');
    const press = { hit: true, pickedMesh: seekMesh };

    club.scene.onPointerDown({ pointerId: 7 }, press);
    assert.equal(club.scene.skipPointerMovePicking, false, 'an active seek needs pointer-move picks');
    club.scene.onPointerMove({ pointerId: 9 }, press);
    club.scene.onPointerUp({ pointerId: 9 });
    assert.equal(club.scene.skipPointerMovePicking, false, 'a foreign pointer cannot end the drag');
    assert.equal(calls.join(), 'begin', 'the idle hand neither moves the drag nor ends it');
    club.scene.onPointerMove({ pointerId: 7 }, press);
    club.scene.onPointerUp({ pointerId: 7 });
    assert.equal(club.scene.skipPointerMovePicking, true, 'pointer picking returns to the idle policy after release');
    assert.equal(calls.join(), 'begin,move,end,release', 'the hand that started it steers it and ends it');

    // A mouse (no pointer id) and a drag that never started behave as before.
    calls.length = 0;
    club.scene.onPointerDown({}, press);
    club.scene.onPointerUp({});
    assert.equal(calls.join(), 'begin,end,release');
    calls.length = 0;
    club.scene.onPointerUp({ pointerId: 3 });
    assert.equal(calls.join(), 'release', 'with no drag, any release goes through');
});

test('VR comfort separates advanced graphics and Wardrobe groups identity choices within twelve slots', () => {
    const BABYLON = { Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {}, Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } } };
    const store = new Map();
    const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
    const crowd = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON, localStorage });
    const multi = loadClassic('js/multiplayer.js').window.ClubMultiplayer;
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON, log: { info() {}, warn() {}, error() {} } });
    window.VRClubAudioCrowd = crowd.window.VRClubAudioCrowd;
    window.ClubMultiplayer = multi;
    const UI = window.VRClubUI.prototype, Crowd = crowd.window.VRClubAudioCrowd.prototype;
    const club = {
        _multiplayer: () => null, lightHold: { mode: 'resume' }, _immersive: null, _vrCharacterPage: 0,
        getLocalCharacter: Crowd.getLocalCharacter, getLocalAvatarStyle: Crowd.getLocalAvatarStyle,
        _vrCharacterPageDefinitions: UI._vrCharacterPageDefinitions, isFollowingHost: () => false
    };
    const labels = page => UI._vrQuickMenuPageDefinitions.call(club, page).map(b => (b ? b.label : null));

    const same = (a, b, message = '') => assert.equal(JSON.stringify(a), JSON.stringify(b), message);
    const comfort = labels('comfort');
    same(comfort, ['LOCOMOTION', 'SAFE MODE', 'SEATED MODE', 'MEASURE EYE HEIGHT', 'QUALITY', 'AUTO QUALITY',
        'AUDIO', 'ADVANCED GRAPHICS', 'CREDITS / LICENCES', '\u2190 BACK', 'CLOSE']);
    same(labels('audio'), ['MUSIC SOUND', 'CONVERSATION AUDIO', '\u2190 BACK', 'CLOSE']);
    same(labels('graphics'), ['REFRESH RATE', '4X EDGE SMOOTHING',
        'HIGH PRECISION SHADERS', 'SMOOTH SHINY SURFACES', 'MAX TEXTURE FILTERING',
        '\u2190 BACK', 'CLOSE']);
    same(labels('me'), ['CHOOSE BODY', 'EDIT OUTFIT', '\u2190 BACK', 'CLOSE']);
    same(labels('body'), ['CLUB CHARACTERS', '\u2190 BACK', 'CLOSE']);
    for (const page of ['home', 'comfort', 'audio', 'graphics', 'me', 'body', 'character']) {
        assert.ok(labels(page).length <= 12, `${page} fits the twelve slots`);
    }
    club._multiplayer = () => ({ connected: true });
    club._immersive = { needsAccess: () => true };
    assert.ok(labels('home').length <= 12, 'social controls and ACCESS must not displace CLOSE');
    assert.equal(labels('home').at(-1), 'CLOSE');
    assert.ok(labels('home').includes('ACCESS'));
    assert.ok(!labels('home').includes('CAMERA'));

    // Page one: the default and the eight women; page two: the nine men. Each names the kind of person and what they wear.
    const first = UI._vrCharacterPageDefinitions.call(club, { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } });
    assert.equal(first.length, 12);
    same(first.slice(0, 9).map(b => b.character), [null, 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
    assert.equal(first[0].label, 'DEFAULT');
    assert.equal(first[1].label, 'WOMAN');
    assert.equal(first[1].detail, 'BLACK HAIR, WHITE TOP');
    assert.equal(first[3].label, 'PUNK');
    assert.equal(first[10].action, 'characterPage');
    assert.equal(first[10].label, 'MEN \u2192');
    club._vrCharacterPage = 1;
    const second = UI._vrCharacterPageDefinitions.call(club, { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } });
    same(second.slice(0, 9).map(b => b.character), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
    assert.equal(second[10].label, '\u2190 WOMEN');
    // Every one of the seventeen is reachable exactly once.
    same([...first, ...second].filter(b => b && b.action === 'pickCharacter' && b.character).map(b => b.character).sort(),
        Array.from(crowd.window.VRClubAudioCrowd.MY_CHARACTERS).sort());

    // The current one is lit; the default is lit while nothing is chosen.
    const active = UI._isVRQuickMenuButtonActive;
    assert.equal(active.call(club, { action: 'pickCharacter', character: null }), true);
    store.set('vrclub.myCharacter', 'm3');
    assert.equal(active.call(club, { action: 'pickCharacter', character: null }), false);
    assert.equal(active.call(club, { action: 'pickCharacter', character: 'm3' }), true);
    assert.equal(active.call(club, { action: 'pickCharacter', character: 'm4' }), false);
});

test('a loaded avatar source never keeps animating: the loader\'s auto-started clips are stopped', async () => {
    const stopped = [];
    const group = name => ({ name, stop() { stopped.push(name); } });
    const BABYLON = {
        Axis: { Z: 'Z', Y: 'Y' }, Vector3: class {},
        Color3: class { constructor(r, g, b) { Object.assign(this, { r, g, b }); } },
        SceneLoader: { LoadAssetContainerAsync: async () => ({ materials: [], animationGroups: [group('Idle_Loop'), group('Dance_Loop')] }) }
    };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON, log: { info() {}, warn() {}, error() {} } });
    const club = {
        scene: {}, modelLoader: { loadAssetContainer: async () => BABYLON.SceneLoader.LoadAssetContainerAsync() },
        _avatarContainers: [], _prepareAvatarMaterials() {}, _restoreLightBudgets() {},
        _loadAvatarSource: window.VRClubAudioCrowd.prototype._loadAvatarSource
    };
    const container = await club._loadAvatarSource('./js/models/avatars/club-crowd-f1.glb');
    assert.ok(container);
    assert.deepEqual(Array.from(stopped), ['Idle_Loop', 'Dance_Loop'],
        'Babylon starts the first clip of every file on its source skeleton; ~2,200 invisible animatables ran every frame');
    assert.equal(club._avatarContainers.length, 1);
});

test('walking away from a seat stands you up whichever body is drawn, even when there is no mannequin at all', () => {
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON: { Axis: {}, Vector3: class {} } });
    const proto = window.VRClubAudioCrowd.prototype;
    const seat = { id: 'lounge-0', viewX: 6.68, viewZ: -1.29, x: 6.68, z: -0.89, floorY: 0, seatY: 0.4, facing: Math.PI };
    const camera = { position: { x: 6.68, y: 1.2, z: -1.29 } };
    const stood = [];
    const club = {
        _activeSeat: seat, camera, _playerCamera: () => camera,
        _easedBodyEyeHeight: () => 1.7, _localRig: null,
        _syncPerformingSelfVisibility: proto._syncPerformingSelfVisibility,
        standFromSeat(notify) { stood.push(notify); this._activeSeat = null; },
        _releaseSeatWhenAway: proto._releaseSeatWhenAway
    };
    // No mannequin (`_localRig` null): the early return used to skip the release, and the character stayed on the couch.
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.deepEqual(stood, [], 'still at the seat: stay seated');
    camera.position.x = 6.68 + 0.5;
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.deepEqual(stood, [], 'a short step is not leaving');
    camera.position.x = 6.68 + 1.0;
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.equal(stood.length, 1, 'walking away stands you up');
    assert.equal(club._activeSeat, null);
});

test('avatar sources use cached bytes, revoke parse blobs and reject late results after disposal', async () => {
    const downloads = [], revoked = [], stopped = [];
    let finish;
    let started;
    const parsing = new Promise(resolve => { started = resolve; });
    let disposed = 0;
    const container = { materials: [], animationGroups: [{ stop() { stopped.push(true); } }], dispose() { disposed++; } };
    const BABYLON = { Axis: {}, Vector3: class {},
        SceneLoader: { LoadAssetContainerAsync: (...args) => {
            assert.equal(args[1], 'blob:avatar-test');
            assert.equal(args[4], '.glb');
            started();
            return new Promise(resolve => { finish = resolve; });
        } }
    };
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, BABYLON, Blob,
        URL: { createObjectURL: () => 'blob:avatar-test', revokeObjectURL: url => revoked.push(url) }
    });
    const model = loadClassic('js/modelLoader.js', { BABYLON,
        URL: { createObjectURL: () => 'blob:avatar-test', revokeObjectURL: url => revoked.push(url) } });
    const club = { scene: {}, _avatarContainers: [], _prepareAvatarMaterials() {}, _restoreLightBudgets() {},
        modelLoader: { abortController: new AbortController(),
            loadAssetContainer: model.window.ModelLoader.prototype.loadAssetContainer,
            async loadOrDownloadModel(url) { downloads.push(url); return new ArrayBuffer(8); } },
        _loadAvatarSource: window.VRClubAudioCrowd.prototype._loadAvatarSource
    };
    const pending = club._loadAvatarSource('avatar.glb');
    await parsing;
    club._disposed = true;
    finish(container);
    assert.equal(await pending, null);
    assert.deepEqual(downloads, ['avatar.glb']);
    assert.deepEqual(revoked, ['blob:avatar-test']);
    assert.equal(disposed, 1);
    assert.equal(club._avatarContainers.length, 0);
    assert.equal(await club._loadAvatarSource('avatar.glb'), null);
    assert.equal(downloads.length, 1);
    club._disposed = false;
    BABYLON.SceneLoader.LoadAssetContainerAsync = async () => { throw new Error('Corrupt GLB'); };
    assert.equal(await club._loadAvatarSource('broken.glb'), null);
    assert.equal(revoked.length, 2);
    assert.equal(stopped.length, 0);
});

test('ceiling pipe consolidation preserves world vertices, material and picks with three static meshes becoming one', () => {
    const B = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/04-environment.js', { BABYLON: B, VRClubRendering: class {} });
    const engine = new B.NullEngine();
    const scene = new B.Scene(engine);
    const materials = new Map();
    const before = [];
    const originalMerge = B.Mesh.MergeMeshes;
    B.Mesh.MergeMeshes = (parts, ...args) => {
        assert.equal(parts.length, 3);
        for (const mesh of parts) {
            const data = mesh.getVerticesData(B.VertexBuffer.PositionKind);
            const matrix = mesh.computeWorldMatrix(true);
            const vertex = new B.Vector3();
            for (let i = 0; i < data.length; i += 3) {
                B.Vector3.TransformCoordinatesFromFloatsToRef(data[i], data[i + 1], data[i + 2], matrix, vertex);
                before.push([vertex.x, vertex.y, vertex.z]);
            }
        }
        return originalMerge.call(B.Mesh, parts, ...args);
    };
    try {
        const club = { scene, materialFactory: { getPreset(name) {
            if (!materials.has(name)) materials.set(name, new B.PBRMaterial(name, scene));
            return materials.get(name);
        } }, _applyWorldUVs() {}, createRoofGirders() {}, createLightingTruss() {} };
        window.VRClubEnvironment.prototype.createCeiling.call(club);
        const pipes = scene.getMeshByName('ceilingServicePipes');
        assert.ok(pipes);
        assert.equal(pipes.material, materials.get('pipe'));
        assert.equal(pipes.checkCollisions, false);
        assert.equal(pipes.isPickable, true);
        const positions = pipes.getVerticesData(B.VertexBuffer.PositionKind);
        assert.equal(positions.length, before.length * 3);
        for (let i = 0; i < before.length; i++) {
            for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(positions[i * 3 + axis] - before[i][axis]) < 1e-5);
        }
        assert.equal(scene.meshes.filter(mesh => mesh.material === materials.get('pipe')).length, 1);
        assert.equal(scene.getMeshByName('ventDuct'), null);
        const ray = new B.Ray(new B.Vector3(12, 8, -12), new B.Vector3(0, 1, 0));
        assert.ok(scene.pickWithRay(ray, mesh => mesh === pipes).hit, 'pipe pick geometry survives the merge');
    } finally {
        B.Mesh.MergeMeshes = originalMerge;
        scene.dispose();
        engine.dispose();
    }
});

test('cached avatar parsing is cancelled before and after parse when its loader or scene closes', async () => {
    let parses = 0, disposed = 0;
    const scene = {};
    const controller = new AbortController();
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON: { SceneLoader: { async LoadAssetContainerAsync() {
            parses++;
            scene.isDisposed = true;
            return { dispose() { disposed++; } };
        } } }
    });
    const loader = { abortController: controller, loadOrDownloadModel: async () => new ArrayBuffer(8) };
    const parse = window.ModelLoader.prototype.loadAssetContainer;
    await assert.rejects(parse.call(loader, 'avatar.glb', scene), /cancelled/);
    assert.equal(disposed, 1);
    scene.isDisposed = false;
    controller.abort();
    await assert.rejects(parse.call(loader, 'avatar.glb', scene), /cancelled/);
    assert.equal(parses, 1);
});

test('avatar binary downloads keep the shared 120-second header/body deadline and disposal signal', async () => {
    let headersSent = false;
    const { window: cache } = loadClassic('js/assetCache.js', { AbortController, setTimeout, clearTimeout,
        fetch: (_url, { signal }) => {
            const stalled = () => new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            });
            return headersSent ? Promise.resolve({ ok: true, arrayBuffer: stalled }) : stalled();
        }
    });
    const { window } = loadClassic('js/modelLoader.js', {
        fetchBufferWithTimeout: (url, options) => {
            assert.equal(options.timeoutMs, 120000);
            assert.equal(options.signal, controller.signal);
            return cache.fetchBufferWithTimeout(url, { ...options, timeoutMs: 10 });
        }
    });
    const controller = new AbortController();
    const loader = { abortController: controller, log: { info() {}, error() {} } };
    await assert.rejects(window.ModelLoader.prototype.downloadModel.call(loader, 'avatar.glb'),
        /Timed out after 10 ms/);
    headersSent = true;
    await assert.rejects(window.ModelLoader.prototype.downloadModel.call(loader, 'avatar.glb'),
        /Timed out after 10 ms/);
});

test('the local body stays full standing height until a room seat is intentionally selected', () => {
    const BABYLON = {
        Axis: { Z: 'Z', Y: 'Y' },
        Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
    };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { VRClubUI: class {}, BABYLON });
    const proto = window.VRClubAudioCrowd.prototype;
    // A camera looking 0.8 rad right of +Z and 0.5 rad up.
    const yaw = 0.8, up = 0.5;
    const forward = { x: Math.sin(yaw) * Math.cos(up), y: Math.sin(up), z: Math.cos(yaw) * Math.cos(up) };
    const camera = {
        position: { x: 2, y: 1.7, z: -9 },
        getDirectionToRef(axis, out) { Object.assign(out, axis === 'Z' ? forward : { x: 0, y: 1, z: 0 }); }
    };
    const calls = [];
    const club = {
        isInVRMode: false, camera, _xrControllers: [],
        _localRig: { ok: true, standEye: 1.7, setEyeHeight(h) { calls.push(['eye', h]); }, update(dt, pose) { calls.push(['update', dt, { ...pose }]); } },
        _playerCamera: proto._playerCamera, _handPose: proto._handPose, _bodyEyeHeight: proto._bodyEyeHeight,
        _easedBodyEyeHeight: proto._easedBodyEyeHeight, _shownBodyEye: proto._shownBodyEye, _releaseSeatWhenAway: proto._releaseSeatWhenAway,
        _syncPerformingSelfVisibility: proto._syncPerformingSelfVisibility,
        standFromSeat: () => { club._activeSeat = null; }
    };
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    let pose = calls.at(-1)[2];
    assert.ok(Math.abs(pose.headYaw - yaw) < 1e-9, 'yaw must come from the camera forward vector');
    assert.ok(Math.abs(pose.headPitch - up) < 1e-9, 'a camera looking up must give a positive head pitch');
    assert.equal(pose.groundY, 0);
    assert.equal(pose.eyeY, 1.7);
    assert.equal(pose.seated, false);
    assert.equal(pose.left, null, 'desktop has no hands');

    camera.position = { x: 0, y: 2.2, z: -18 };
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.equal(calls.at(-1)[2].groundY, 0.5, 'on the DJ riser the feet stand 0.5 m higher');

    // VR: a physically seated headset does not rescale or crouch the visible body.
    const tracked = (handedness, x, y, z) => ({
        inputSource: { handedness },
        grip: { getAbsolutePosition: () => ({ x, y, z }) },
        pointer: { getDirectionToRef(axis, out) { Object.assign(out, axis === 'Z' ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }); } }
    });
    club.isInVRMode = true;
    club.vrHelper = { baseExperience: { camera } };
    camera.globalPosition = { x: 0, y: 1.05, z: -12 };
    club._xrControllers = [tracked('left', -0.3, 0.8, -11.7), tracked('right', 0, 0, 0)];
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.ok(calls.filter(c => c[0] === 'eye').every(c => c[1] === 1.7), 'with no measured height the body stays the standard 1.7 m, whatever the headset reads');
    pose = calls.at(-1)[2];
    assert.equal(pose.eyeY, 1.7);
    assert.equal(pose.seated, false);
    assert.equal(pose.left.x, -0.3);
    assert.equal(pose.left.fz, 1);
    assert.equal(pose.right, null, 'an untracked controller must not drag the arm to the origin');

    // A measured height sizes the body in the headset only: desktop's camera is 1.7 m, so its body is too.
    club.playerEyeHeight = 1.86;
    calls.length = 0;
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    assert.equal(calls[0][0], 'eye');
    assert.ok(Math.abs(calls[0][1] - 1.705) < 1e-9, 'the body starts toward the measured height (0.3 m/s), it does not jump');
    for (let i = 0; i < 120; i++) { calls.length = 0; proto._updateLocalPlayerBody.call(club, 1 / 60); }
    assert.equal(calls[0][1], 1.86);
    club.isInVRMode = false;
    calls.length = 0;
    for (let i = 0; i < 120; i++) { calls.length = 0; proto._updateLocalPlayerBody.call(club, 1 / 60); }
    assert.equal(calls[0][1], 1.7);
    club.isInVRMode = true;
    club.playerEyeHeight = null;

    const seat = { id: 'balcony-0', x: -11.3, z: -17.55, viewX: -11.3, viewZ: -18,
        floorY: 3, seatY: 3.76, facing: 0 };
    club._activeSeat = seat;
    camera.globalPosition = { x: seat.viewX, y: 4.05, z: seat.viewZ };
    proto._updateLocalPlayerBody.call(club, 1 / 60);
    pose = calls.at(-1)[2];
    assert.equal(pose.seated, true);
    assert.equal(pose.x, seat.x);
    assert.equal(pose.z, seat.z);
    assert.equal(pose.groundY, 3);
    assert.equal(pose.seatY, 3.76);
    assert.equal(pose.eyeY, 4.7, 'the rig retains full standing calibration while applying a separate seat pose');
});

test('DEV seat selection waits for authoritative and rendered clearance, and cleans up pending requests', () => {
    let now = 0;
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {}, performance: { now: () => now }
    });
    const club = Object.create(window.VRClubUI.prototype), observers = new Set(), notes = [], requests = [];
    const seat = { id: 'bar-0', label: 'a bar stool', x: 9.2, z: -12.9, floorY: 0 };
    const remote = { simulated: true, state: { seat: seat.id, seated: true } };
    const rendered = { root: { position: { x: seat.x, z: seat.z } } };
    club.scene = { onBeforeRenderObservable: {
        add(callback) { observers.add(callback); return callback; }, remove(callback) { observers.delete(callback); }
    } };
    club.networkManager = { connected: true, room: 'private-000032', peers: new Map([['bot', remote]]),
        requestDevSeat(id) { requests.push(id); return true; } };
    club.avatarManager = { remotes: new Map([['bot', rendered]]) };
    club._playerCamera = () => null;
    club.showErrorMessage = message => notes.push(message);
    const tick = () => { for (const observer of [...observers]) observer(); };
    assert.equal(club.sitAtSeat(seat), false);
    assert.equal(club._activeSeat, undefined);
    assert.deepEqual(requests, [seat.id]);
    tick();
    assert.equal(requests.length, 1, 'do not repeatedly request an already pending seat');
    remote.state = { seated: false };
    tick();
    assert.equal(club._activeSeat, undefined, 'standing up does not yet clear the physical body');
    rendered.root.position.x += 1;
    tick();
    assert.equal(club._activeSeat, seat);
    assert.equal(observers.size, 0);
    club.standFromSeat(false);
    remote.state = { seated: true, seat: seat.id };
    club.sitAtSeat(seat);
    now = 16000;
    tick();
    assert.equal(observers.size, 0);
    assert.equal(club._activeSeat, null);
    assert.ok(notes.at(-1).includes('try another seat'));
    club.sitAtSeat(seat);
    club.networkManager.connected = false;
    tick();
    assert.equal(observers.size, 0);
    remote.simulated = false;
    club.networkManager.connected = true;
    assert.equal(club._simulatedSeatOccupant(seat.id), null, 'real guests are never automatically evicted');
});

test('DEV seat transport is restricted to the reserved room and known unoccupied furniture', () => {
    const { window } = loadClassic('js/networkClient.js');
    const messages = [], client = { connected: true, room: 'private-000032', _send: frame => messages.push(frame) };
    const send = window.NetworkClient.prototype.requestDevSeat;
    assert.equal(send.call(client, 'bar-1'), false);
    assert.equal(send.call(client, 'toilet-0'), true);
    assert.equal(messages[0].type, 'dev-seat');
    client.room = 'lobby';
    assert.equal(send.call(client, 'toilet-0'), false);
    client.room = 'private-000032';
    client.connected = false;
    assert.equal(send.call(client, 'lounge-0'), false);
    assert.equal(messages.length, 1);
});

test('seat picks choose the nearest cushion and preserve tracked VR height', () => {
    const BABYLON = { Vector3: class {
        constructor() { this.x = 0; this.y = 0; this.z = 0; }
        set(x, y, z) { Object.assign(this, { x, y, z }); }
    } };
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON });
    const proto = window.VRClubUI.prototype;
    const seats = [
        { id: 'lounge-0', label: 'the lounge couch', x: 6.68, z: -0.89, viewX: 6.68, viewZ: -1.29, floorY: 0, seatY: 0.4, facing: Math.PI },
        { id: 'lounge-1', label: 'the lounge couch', x: 7.52, z: -0.89, viewX: 7.52, viewZ: -1.29, floorY: 0, seatY: 0.4, facing: Math.PI }
    ];
    const camera = { position: { x: 0, y: 1.05, z: 0, copyFrom() {} }, _deferOnly: false };
    const notes = [];
    const club = {
        isInVRMode: true,
        _playerCamera: () => camera,
        _xrHeadHeight: () => 1.05,
        showErrorMessage: message => notes.push(message),
        _seatFromPick: proto._seatFromPick,
        _simulatedSeatOccupant: proto._simulatedSeatOccupant,
        _cancelDevSeatWait: proto._cancelDevSeatWait,
        sitAtSeat: proto.sitAtSeat,
        standFromSeat: proto.standFromSeat
    };
    const mesh = { metadata: { vrclubSeats: seats } };
    const picked = proto._seatFromPick.call(club, { pickedMesh: mesh, pickedPoint: { x: 7.4, z: -0.8 } });
    assert.equal(picked.id, 'lounge-1');
    assert.equal(proto.sitAtSeat.call(club, picked), true);
    assert.equal(camera.position.y, 1.05, 'sitting must not replace the tracked headset height');
    assert.equal(club._activeSeat.id, 'lounge-1');
    assert.match(notes.at(-1), /Move or select it again to stand/);
    assert.equal(proto.standFromSeat.call(club, true), true);
    assert.equal(club._activeSeat, null);
});

test('smoke particle texture breaks up circular edges without losing its soft cloud core', () => {
    const Fixtures = loadClassic('js/club/05-fixtures.js', {
        VRClubEnvironment: class {}
    }).window.VRClubFixtures;
    const size = 128;
    const pixels = new Uint8ClampedArray(size * size * 4);
    Fixtures.prototype._paintSmokePuffPixels(pixels, size);
    const alphaAt = (x, y) => pixels[(y * size + x) * 4 + 3];
    assert.ok(alphaAt(64, 64) > 100, 'the center of a smoke puff must remain visible');
    assert.equal(alphaAt(0, 0), 0, 'the texture corners must fade fully out');

    let minEdgeAlpha = 255;
    let maxEdgeAlpha = 0;
    for (let y = 0; y < size; y++) {
        const ny = (y + 0.5 - size / 2) * 2 / size;
        for (let x = 0; x < size; x++) {
            const nx = (x + 0.5 - size / 2) * 2 / size;
            const radius = Math.hypot(nx * 0.88, ny * 0.74);
            if (radius < 0.72 || radius > 0.8) continue;
            const alpha = alphaAt(x, y);
            minEdgeAlpha = Math.min(minEdgeAlpha, alpha);
            maxEdgeAlpha = Math.max(maxEdgeAlpha, alpha);
        }
    }
    assert.ok(maxEdgeAlpha - minEdgeAlpha > 120,
        'cloud edges should vary around the same radius instead of forming a smooth circle');
});

test('smoke drift is smooth, bounded and independent of frame rate', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} });
    const drift = window.VRClubAnimationCore.prototype._driftAirParticles;
    const simulate = (mode, fps, seconds) => {
        const club = { engine: { getDeltaTime: () => 1000 / fps } };
        const particle = { position: { x: 1, y: 4, z: -12 }, age: 0 };
        const start = { ...particle.position };
        let largestStep = 0;
        const frames = fps * seconds;
        for (let frame = 0; frame < frames; frame++) {
            const before = { ...particle.position };
            drift.call(club, [particle], mode);
            largestStep = Math.max(largestStep, Math.hypot(
                particle.position.x - before.x,
                particle.position.y - before.y,
                particle.position.z - before.z
            ));
        }
        return {
            displacement: Math.hypot(
                particle.position.x - start.x,
                particle.position.y - start.y,
                particle.position.z - start.z
            ),
            largestStep,
            position: particle.position
        };
    };

    const haze30 = simulate('haze', 30, 8);
    const haze90 = simulate('haze', 90, 8);
    for (const axis of ['x', 'y', 'z']) {
        assert.ok(Math.abs(haze30.position[axis] - haze90.position[axis]) < 1e-9,
            'haze drift must be independent of render frequency');
    }
    assert.ok(haze30.displacement > 0.001 && haze30.displacement < 0.12,
        'ambient haze should drift gently without wandering far');
    assert.ok(haze30.largestStep < 0.005, 'ambient haze must not make visible per-frame jumps');

    const plume = simulate('plume', 60, 8);
    assert.ok(plume.displacement > 0.001 && plume.displacement < 0.22,
        'nozzle smoke should have a little more drift, still bounded');
    assert.ok(plume.largestStep < 0.005, 'nozzle smoke must drift smoothly');
});

test('beams light the smoke they cross and dust is only seen inside them', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const vec = (x, y, z) => ({ x, y, z });
    const spot = {
        _photoPos: vec(0, 7, -12), _photoDir: vec(0, -1, 0), _photoIntensity: 40, _photoAngle: 0.5,
        _surfaceHit: { centerDistanceToSurface: 7 }
    };
    const club = {
        lightsActive: true,
        spotlights: [spot],
        currentSpotColor: { r: 1, g: 0, b: 0 },
        scene: { getFrameId: () => 1, activeCamera: { globalPosition: vec(0, 1.7, -4) } },
        engine: { getDeltaTime: () => 1000 / 60 },
        _gatherAirBeams: proto._gatherAirBeams
    };
    club.kickPulse = 1;
    spot._photoIntensity = 76;
    club.scene.getFrameId = () => 0;
    const kickedGain = proto._gatherAirBeams.call(club)[0].gain;
    club.kickPulse = 0;
    spot._photoIntensity = 40;
    club.scene.getFrameId = () => 0.5;
    assert.equal(proto._gatherAirBeams.call(club)[0].gain, kickedGain,
        'spot-beam smoke illumination must not pulse directly with the kick');
    const particle = (x, y, z, a) => ({ position: vec(x, y, z), size: 1, color: { r: 0.6, g: 0.6, b: 0.7, a } });
    const inBeam = particle(0, 3, -12, 0.04);
    const outside = particle(6, 3, -12, 0.04);
    for (let frame = 1; frame <= 36; frame++) {
        club.scene.getFrameId = () => frame;
        inBeam.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.04 };
        outside.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.04 };
        proto._lightAirParticles.call(club, [inBeam, outside], 'haze');
    }
    assert.ok(inBeam.color.a > 0.04 * 1.5, 'a puff in the beam must brighten');
    assert.ok(inBeam.color.r > 0.6 && inBeam.color.g < 0.6, 'a puff in the beam must take the look colour');
    assert.equal(outside.color.a, 0.04, 'a puff outside every beam must be untouched');
    assert.ok(spot._mediumDensity > 0, 'the beam must read the medium inside it');

    club.lightsActive = false;
    club.scene.getFrameId = () => 37;
    inBeam.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.04 };
    proto._lightAirParticles.call(club, [inBeam], 'haze');
    assert.ok(inBeam.color.a > 0.04 && inBeam.color.a < 0.04 * 3,
        'smoke illumination must release smoothly when a moving-head beam leaves');
    club.lightsActive = true;

    const dustIn = particle(0, 3, -12, 0.5);
    const dustOut = particle(6, 3, -12, 0.5);
    for (let frame = 38; frame <= 73; frame++) {
        club.scene.getFrameId = () => frame;
        dustIn.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.5 };
        dustOut.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.5 };
        proto._lightAirParticles.call(club, [dustIn, dustOut], 'dust');
    }
    assert.ok(dustOut.color.a < 0.2, 'dust outside a beam must be nearly invisible');
    assert.ok(dustIn.color.a > dustOut.color.a * 3, 'dust must glint inside a beam');

    club.lightsActive = false;
    club.scene.getFrameId = () => 74;
    const dark = particle(0, 3, -12, 0.04);
    proto._lightAirParticles.call(club, [dark], 'haze');
    assert.equal(dark.color.a, 0.04, 'no beams, no lit smoke');

    // The headset samples one third of room particles per frame; plumes stay full rate.
    club.lightsActive = true;
    club.isInVRMode = true;
    spot._mediumDensity = 0.5;
    const vr = [particle(0, 3, -12, 0.5), particle(0, 3, -12, 0.5), particle(0, 3, -12, 0.5)];
    club.scene.getFrameId = () => 75;
    proto._lightAirParticles.call(club, vr, 'dust');
    assert.equal(vr[0].color.a, 0.5, 'unsampled VR particles must not be changed');
    assert.equal(vr[2].color.a, 0.5, 'unsampled VR particles must not be changed');
    assert.equal(vr[1]._airLightState != null, true, 'the rotating one-third sample must receive a lighting state');
    vr[1].color = { r: 0.6, g: 0.6, b: 0.7, a: 0.5 };
    club.scene.getFrameId = () => 76;
    proto._lightAirParticles.call(club, vr, 'dust');
    assert.notEqual(vr[1].color.a, 0.5, 'unsampled VR particles must reuse their previous lighting sample');
    for (let frame = 77; frame <= 99; frame++) {
        club.scene.getFrameId = () => frame;
        for (const p of vr) p.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.5 };
        proto._lightAirParticles.call(club, vr, 'dust');
    }
    assert.ok(vr[2]._airLightState.beam.lit > 0, 'the rotating one-third sample must smoothly catch the beam');
    assert.equal(spot._mediumDensity, null, 'VR must hand the beam-density feedback back to neutral');
});

test('smoke samples reflected mirror-ball rays and respects the ray toggle', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const club = {
        mirrorBallActive: true,
        mirrorBallRaysActive: true,
        mirrorBallSpotlightColor: { r: 1, g: 0, b: 0 },
        mirrorReflectionBatch: {
            rayCount: 1,
            rayOrigins: new Float32Array([0, 0, 0]),
            rayDirections: new Float32Array([0, 0, 1]),
            rayLengths: new Float32Array([10]),
            rayStrengths: new Float32Array([1])
        }
    };
    const out = { r: 0, g: 0, b: 0, lit: 0 };
    proto._sampleAirMirrorRays.call(club, { x: 0, y: 0, z: 5 }, 0.01,
        { x: 0, y: 0, z: 10 }, 1, false, out);
    assert.ok(out.lit > 0 && out.r > out.g, 'a reflected ray must tint smoke in its path');

    club.mirrorBallRaysActive = false;
    proto._sampleAirMirrorRays.call(club, { x: 0, y: 0, z: 5 }, 0.01,
        { x: 0, y: 0, z: 10 }, 1, false, out);
    assert.equal(out.lit, 0, 'disabling mirror-ball rays must remove their smoke contribution');
});

test('small dust catches the LED wall, mirror ball, strobes and laser sheets on desktop', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const vec = (x, y, z) => ({ x, y, z });
    let frame = 0;
    const club = {
        scene: { getFrameId: () => frame, activeCamera: { globalPosition: vec(0, 1.7, -4) } },
        masterIntensity: 1,
        spotlights: [],
        _gatherAirBeams: proto._gatherAirBeams,
        _gatherAirLedWall: proto._gatherAirLedWall,
        _gatherAirSheets: proto._gatherAirSheets
    };
    const sample = position => {
        frame++;
        const p = { position, size: 0.008, color: { r: 0.6, g: 0.6, b: 0.6, a: 0.5 } };
        proto._lightAirParticles.call(club, [p], 'dust');
        return p.color;
    };
    const position = vec(0, 3, -12);
    const dark = sample(position);
    club.ledWallActive = true;
    club.ledShowColor = { r: 0, g: 1, b: 0 };
    const led = sample(position);
    assert.ok(led.a > dark.a && led.g > led.r, 'the wall colours and lights the dust');
    club.ledWallActive = false;
    club.mirrorBallActive = true;
    club.mirrorBallSpotlightColor = { r: 1, g: 0, b: 0 };
    const mirror = sample(position);
    assert.ok(mirror.a > dark.a && mirror.r > mirror.g, 'mirror-ball reflections catch the dust');
    club.mirrorBallActive = false;
    club.strobesActive = true;
    club.strobes = [{ flashDuration: 0.032, currentIntensity: 80, mesh: { position: vec(5, 7.6, -8) } }];
    const flash = sample(position);
    assert.ok(flash.a > dark.a, 'an actual strobe burst catches the dust');
    club.photosensitiveSafeMode = true;
    assert.equal(sample(position).a, dark.a, 'safe mode suppresses strobe illumination');
    club.strobesActive = false;
    club.laserSheetActive = true;
    club.laserSheetSource = { position: vec(0, 3, -18), rotation: vec(0, 0, 0) };
    club._laserColor = () => ({ r: 0, g: 1, b: 0 });
    const sheet = sample(position);
    assert.ok(sheet.a > dark.a && sheet.g > sheet.r, 'dust crossing a laser sheet takes its colour');
});

test('shipped club air keeps fog on and tints toward the look without changing haze alpha', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const colour = (r, g, b, a) => ({ r, g, b, a, set(nr, ng, nb, na) { this.r = nr; this.g = ng; this.b = nb; this.a = na; } });
    const haze = {
        started: false,
        stops: 0,
        isStarted() { return this.started; },
        start() { this.started = true; },
        stop() { this.stops++; },
        color1: { r: 0.6, g: 0.6, b: 0.7, a: 0.04 },
        color2: { r: 0.7, g: 0.7, b: 0.8, a: 0.03 }
    };
    const stops = [0, 1, 1, 0].map(() => ({ color1: colour(0, 0, 0, 0), color2: colour(0, 0, 0, 0) }));
    const club = {
        atmosphereTestDisabled: false,
        smokeActive: true,
        lightsActive: true,
        isInVRMode: false,
        masterIntensity: 1,
        currentSpotColor: new BABYLON.Color3(1, 0, 0),
        vrSettings: {
            desktop: { fogDensity: 0.028 },
            vr: { fogDensity: 0.022 }
        },
        scene: {
            fogEnabled: false,
            fogDensity: 0,
            fogColor: new BABYLON.Color3(0.015, 0.012, 0.018)
        },
        haze,
        _hazeGradients: stops,
        _hazeFade: [0, 1, 1, 0],
        fogMachines: [{ emitter: { emitRate: 0 }, ledMat: {} }],
        cachedColors: {}
    };
    club._tintClubAir = window.VRClubAnimationCore.prototype._tintClubAir;
    const update = window.VRClubAnimationCore.prototype.updateFogMachines;
    update.call(club, { time: 1, dt: 1 / 60 });
    assert.equal(club.scene.fogEnabled, true);
    assert.equal(club.scene.fogDensity, 0.028);
    assert.ok(club.scene.fogColor.r > 0.015, 'fog should pick up the red look');
    assert.equal(haze.color1.a, 0.04, 'asserted haze alpha must not change');
    assert.equal(haze.started, true);
    assert.equal(stops[0].color1.a, 0, 'a puff must be born transparent');
    assert.equal(stops[3].color2.a, 0, 'a puff must die transparent');
    assert.equal(stops[1].color1.a, 0.04, 'peak alpha must follow color1.a');
    assert.equal(stops[2].color2.a, 0.03, 'peak alpha must follow color2.a');
    assert.ok(stops[1].color1.r > 0.42, 'gradient stops must carry the look tint');

    // A smoke-off cue stops the machines, never the hazer, and eases the fog.
    club.smokeActive = false;
    update.call(club, { time: 2, dt: 1 / 60 });
    assert.equal(haze.stops, 0, 'the ambient hazer must keep running');
    assert.ok(club.scene.fogDensity < 0.028 && club.scene.fogDensity > 0.028 * 0.45,
        'fog density must ease, not snap');
});

test('Quest entry uses only explicitly saved music and ships no podcast picker', () => {
    const { AudioUtils } = loadClassic('js/audioUtils.js').window;

    // Episodes are resolved fresh from the feed; remembering one would pin the default to it.
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://mcdn.podbean.com/mf/web/x/803.mp3?a=1'), true);
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://podbean.com/e.mp3'), true);
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://notpodbean.com/e.mp3'), false);
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://radio.example/live.mp3'), false);
    assert.equal(AudioUtils.isResidentEpisodeUrl('not a url'), false);

    // The entry flow is wired to them, and the old station is gone from the defaults.
    const ui = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    assert.ok(!/sunshine-live/i.test(ui), 'the old default station is still referenced');
    assert.match(ui, /library\.current\(\)/, 'ENTER checks user-saved music');
    assert.match(ui, /if \(!item\)/, 'fresh entry must not download music');
    assert.doesNotMatch(ui, /ensurePodcastPlayer|Podcasts\./, 'Quest must not initialise a podcast player');
    assert.doesNotMatch(ui, /playResidentFrom|fetchPodcastEpisodes|RESIDENT_PODCAST/, 'the old in-file queue is back');
    // A club has music when you walk in: there is no opt-out left to read, so ENTER must not branch on one.
    assert.doesNotMatch(ui, /shouldPlayOnEntry|radioOnEntry/, 'the music opt-in is gone; ENTER always starts the music');
    assert.match(ui, /startEntryMusic\(window\.vrClub, pointAtAudioMenu\);/, 'ENTER must start the music unconditionally');
    // Colourizon episodes (served by the relay) are never remembered either.
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://vrclub-network.garfieldapp.workers.dev/podcast/colourizon/stream/1-missmelera-x.mp3'), true);
    assert.equal(AudioUtils.isResidentEpisodeUrl('https://vrclub-network.garfieldapp.workers.dev/podcast/other'), false);
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    // The splash is one decision (music or silence): it must not name a show, a server or the relay.
    const splash = html.match(/<div id="splashScreen"[\s\S]*?<main id="mainExperience"/)[0];
    assert.doesNotMatch(splash, /splashRadioOnEntry|splash-podcast|workers\.dev|podbean|soundcloud|cattaneo|melera/i,
        'the splash must not carry a music toggle, the podcast picker or the servers behind it');
    // The choice and the disclosure both still exist, in the Audio menu and the credits.
    assert.doesNotMatch(html, /id="podcastResidentBtn"|id="podcastColourizonBtn"/);
    assert.match(html, /id="savedSets"/);
    const credits = html.match(/<details id="modelCredits">([\s\S]*?)<\/details>/)[1];
    assert.match(credits, /only music included is the club's own original house set/);
    assert.match(credits, /No podcasts or third-party sound recordings are included/);
    assert.match(credits, /IP address/, 'the credits must keep the streaming privacy disclosure');
});

test('the NOCTURNE wordmark is one geometry, shared by the splash and both neon signs', () => {
    const { NocturneLogo } = loadClassic('js/nocturneLogo.js').window;
    const d = NocturneLogo.path();

    // The letterforms are the club's own, not a typeface: no font draws these, and a headset has no
    // web fonts to fall back on. Each rule below is a feature of the sign that a font would lose.
    const glyph = (index) => NocturneLogo.GLYPHS[index].d(NocturneLogo.GLYPHS[index].x);
    assert.equal(NocturneLogo.GLYPHS.map(g => g.ch).join(''), 'NOCTURNE');
    // The O is a ring cut at nine and three o'clock: two arcs, nothing joining them.
    assert.equal((glyph(1).match(/A/g) || []).length, 2, 'the O must be two arcs');
    assert.equal((glyph(1).match(/M/g) || []).length, 2, 'the O must be cut open on both sides');
    // The R has no left stem: a top bar into a bowl, back along an inset middle bar, then the leg.
    assert.doesNotMatch(glyph(5), /V/, 'the R must not grow a vertical stem');
    assert.match(glyph(5), /A20\.6 23\.05 /, 'the R keeps its right-side bowl');
    // The E is three detached bars, all horizontal.
    assert.equal(glyph(7), 'M943.1 4.4H1016.6M943.1 50.5H1004.9M943.1 95.6H1016.6');
    // The N comes to a point: one mitred stroke, not a diagonal laid across two stems.
    assert.equal((glyph(0).match(/M/g) || []).length, 1, 'the N must be a single mitred run');

    // No float noise: the string is mirrored into index.html by hand, so it must be stable.
    assert.doesNotMatch(d, /\d\.\d{3}/, 'path numbers must be rounded to two decimals');

    // The splash carries that exact path, inline, so the logo is in the very first paint.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const splash = html.match(/<div id="splashScreen"[\s\S]*?<main id="mainExperience"/)[0];
    assert.ok(splash.includes(`d="${d}"`),
        `the splash SVG has drifted from NocturneLogo.path(); it should read:\n d="${d}"`);
    assert.ok(splash.includes(`viewBox="${NocturneLogo.VIEW_BOX}"`), 'the splash viewBox has drifted');
    assert.match(html, /<script src="js\/nocturneLogo\.js/, 'the wordmark module must be loaded');

    // The in-world signs stroke the same path rather than measuring a font.
    const env = readFileSync(join(ROOT, 'js/club/04-environment.js'), 'utf8');
    const neon = env.match(/\n    _drawNocturneNeon\(ctx[\s\S]*?\n    }\n/)[0];
    assert.match(neon, /new Path2D\(logo\.path\(\)\)/, 'the neon sign must stroke the shared geometry');
    assert.doesNotMatch(neon, /strokeText|ctx\.font/, 'the neon sign must not fall back to a font');

    // The tube is one width everywhere: the sign scales it with the canvas transform, the splash
    // states it in the same units, so the two signs and the splash read as the same piece of neon.
    const css = readFileSync(join(ROOT, 'css/styles.css'), 'utf8');
    assert.match(css, new RegExp(`stroke-width: ${NocturneLogo.STROKE};`), 'the splash tube width has drifted');
});

test('the splash carries no emoji or decorative symbols', () => {
    // The entry screen is the club's title card: the wordmark, a warning, two toggles and ENTER.
    // Emoji there are noise - they render differently on every platform, they are the first thing a
    // headset guest sees at low angular resolution, and every one of them sat beside a label that
    // already said the same thing. The words carry the meaning; nothing on the splash is decorated.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const splash = html.match(/<div id="splashScreen"[\s\S]*?<main id="mainExperience"/)[0];
    // Pictographs, dingbats, geometric shapes, arrows and variation selectors.
    const pictograph = /[\u{1F300}-\u{1FAFF}\u{2190}-\u{21FF}\u{2460}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
    const found = splash.match(pictograph);
    assert.equal(found, null, `the splash still carries ${found && found[0]}`);
    // Nor may one be written back into it at runtime (the RETRY label is the splash's own button).
    const core = readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8');
    assert.match(core, /btn\.textContent = 'RETRY';/, 'the retry label must stay plain');
});

test('the animated splash background cannot create a transient scrollbar', () => {
    const css = readFileSync(join(ROOT, 'css/styles.css'), 'utf8');
    const splash = css.match(/#splashScreen\s*\{([\s\S]*?)\n\}/)[1];
    assert.match(splash, /\boverflow:\s*hidden;/,
        'the viewport must clip decorative compositor overflow instead of showing a page scrollbar');
    const card = css.match(/\.splash-content\s*\{([\s\S]*?)\n\}/)[1];
    assert.match(card, /\bmax-height:\s*100%;/, 'the card must fit a short viewport');
    assert.match(card, /\boverflow-y:\s*auto;/, 'real content overflow must remain reachable inside the card');
    const overlay = css.match(/#splashScreen::after\s*\{([\s\S]*?)\n\}/)[1];
    assert.match(overlay, /\binset:\s*0;/, 'the animated overlay must remain within the viewport');
    assert.doesNotMatch(overlay, /\b(width|height):\s*200%/, 'an oversized overlay expands the scroll area');
    assert.doesNotMatch(overlay, /\btransform\s*:/, 'transforming the overlay changes its scroll bounds');
    assert.match(overlay, /animation:\s*gradientDrift\b/, 'the gradient itself should move inside the fixed box');
    const animation = css.match(/@keyframes gradientDrift\s*\{([\s\S]*?)\n\}/)[1];
    assert.doesNotMatch(animation, /\btransform\s*:/, 'the background animation must not transform its box');
    assert.match(animation, /background-position:/, 'the gradient should animate as paint only');
});

test('smooth VR movement is the default but an explicit comfort preference is preserved', () => {
    let stored = null;
    const { window } = loadClassic('js/club/01-core.js', { localStorage: { getItem: () => stored } });
    const resolve = window.VRClubCore.resolveVRComfortMode;
    assert.equal(resolve(), false);
    stored = '1';
    assert.equal(resolve(), true);
    stored = '0';
    assert.equal(resolve(), false);
    assert.equal(loadClassic('js/club/01-core.js', {
        localStorage: { getItem() { throw new Error('storage blocked'); } }
    }).window.VRClubCore.resolveVRComfortMode(), false);

    // On the splash it is a press-to-enable button, exactly like Safe Mode: a headset guest reads one
    // line and presses it once. A checkbox with an explanatory paragraph was two things to understand.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const splash = html.match(/<div id="splashScreen"[\s\S]*?<main id="mainExperience"/)[0];
    assert.doesNotMatch(splash, /type="checkbox"/, 'the splash must carry no checkboxes');
    assert.match(splash, /<button class="splash-toggle" id="splashVRComfortBtn"[^>]*aria-pressed="false"/,
        'VR Comfort must be a press-to-enable toggle that starts off');
    assert.match(splash, /id="splashVRComfortState">OFF</);
    // The explanation was removed, not moved into a tooltip: a headset and a touch screen never show one,
    // so a `title` here would be the same extra text hidden from exactly the guests it was written for.
    // Neither splash toggle may carry one; their labels say what they do.
    for (const id of ['splashVRComfortBtn', 'splashSafeModeBtn']) {
        const button = splash.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`))[0];
        assert.doesNotMatch(button, /\btitle=/, `${id} must not explain itself in a tooltip`);
    }
    assert.doesNotMatch(splash, /splash-hint">|aria-describedby/, 'the splash hint paragraphs are gone');
    // The club mirrors its own state back onto that button, not onto a checkbox.
    const ui = readClubSource(join(ROOT, 'js/club/10-ui.js'));
    assert.match(ui, /splashVRComfortBtn/);
    assert.doesNotMatch(ui, /getElementById\('splashVRComfort'\)/, 'the old checkbox sync is back');
});

test('safe mode is off by default, never inferred from reduced motion, and an explicit choice is honoured', () => {
    const store = new Map();
    const localStorage = {
        getItem: (key) => (store.has(key) ? store.get(key) : null)
    };
    const { window } = loadClassic('js/club/01-core.js', { localStorage });
    window.matchMedia = () => ({ matches: true }); // the OS asks for reduced motion
    const resolve = window.VRClubCore.resolvePhotosensitiveSafeMode;
    assert.equal(resolve(), false, 'nothing stored: Safe Mode must not turn itself on, even under reduced motion');
    store.set('vrclub.safeMode', '1');
    assert.equal(resolve(), true, 'an explicit stored on is honoured');
    store.set('vrclub.safeMode', '0');
    assert.equal(resolve(), false, 'an explicit stored off is honoured');
    const throwing = { getItem() { throw new Error('private browsing'); } };
    assert.equal(loadClassic('js/club/01-core.js', { localStorage: throwing }).window.VRClubCore
        .resolvePhotosensitiveSafeMode(), false, 'unreadable storage defaults to off');
});

test('one flash governor arbitrates every room flash source and Safe Mode blocks it', () => {
    const { window } = loadClassic('js/club/01-core.js', {
        localStorage: { getItem() { return null; } }
    });
    const tryFlash = window.VRClubCore.prototype._tryClubFlash;
    const club = { photosensitiveSafeMode: false };

    assert.equal(tryFlash.call(club, 1, 'moving-head'), true);
    assert.equal(tryFlash.call(club, 1.2, 'strobe'), false);
    assert.equal(tryFlash.call(club, 1.34, 'warehouse-led', 0.4), false);
    assert.equal(tryFlash.call(club, 1.41, 'warehouse-led', 0.4), true);
    assert.equal(club.flashGovernor.count, 2);
    assert.equal(club.flashGovernor.lastSource, 'warehouse-led');

    club.photosensitiveSafeMode = true;
    assert.equal(tryFlash.call(club, 2, 'strobe'), false);
    assert.equal(club.flashGovernor.count, 2);
});

test('moving heads cannot create or animate retired gobo projections', () => {
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', {
        VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype;
    assert.equal(fixtures._updateSpotGoboProjection, undefined);
    for (const file of ['06-effects.js', '08-animation-fixtures.js', '10-ui-controls.js']) {
        assert.doesNotMatch(readFileSync(join(ROOT, 'js', 'club', file), 'utf8'),
            /goboProjection|goboMat|_createGoboTexture|toggleGobo/);
    }
});

test('photometric slots follow the strongest surface hit without toggling lights', () => {
    const { window } = loadClassic('js/club/08-animation-fixtures.js', {
        VRClubAnimationCore: class {}
    });
    const vec = (x, y, z) => ({
        x, y, z,
        copyFrom(other) { this.x = other.x; this.y = other.y; this.z = other.z; return this; }
    });
    const spots = [0, 1, 2, 3].map((index) => ({
        light: {
            position: vec(index === 3 ? 9 : index, 7, 0),
            direction: vec(0, -1, 0),
            intensity: 1,
            enabled: true,
            setEnabled() { throw new Error('slot bind must not toggle lights'); }
        },
        _photoPos: vec(index, 6, -1),
        _photoDir: vec(0, -1, index * 0.1),
        _photoIntensity: index === 3 ? 40 : 5,
        _photoAngle: 0.4,
        _photoRange: 20,
        _photoExponent: 4,
        _shadeScore: index === 3 ? 48 : 5
    }));
    window.VRClubAnimationFixtures.prototype._bindPhotometricSlots.call({
        spotlights: spots,
        maxLights: 3
    });
    assert.equal(spots[0].light.position.x, 3, 'slot 0 should carry the strongest head');
    assert.equal(spots[0].light.intensity, 40);
    assert.ok(Math.abs(spots[0].light.direction.z - 0.3) < 1e-9);
    assert.equal(spots[3].light.position.x, 9, 'a non-slot head must keep its own light');
    assert.equal(spots[3].light.enabled, true);
});

test('visual-only fixtures contribute bounded room bounce in desktop and VR', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const update = window.VRClubAnimationCore.prototype.updateRoomBounce;
    const ambient = {
        intensity: 0,
        diffuse: new BABYLON.Color3(1, 1, 1)
    };
    const club = {
        scene: { getLightByName: () => ambient },
        vrSettings: {
            desktop: { ambientIntensity: 0.08 },
            vr: { ambientIntensity: 0.015 }
        },
        cachedColors: { white: new BABYLON.Color3(1, 1, 1) },
        currentSpotColor: new BABYLON.Color3(0.2, 0.4, 1),
        masterIntensity: 1,
        ledWallActive: false,
        laserSheetActive: false
    };

    const settle = ({ vr, spots = false, lasers = false, mirror = false }) => {
        club.isInVRMode = vr;
        club.lightsActive = spots;
        club.lasersActive = lasers;
        club.mirrorBallActive = mirror;
        ambient.intensity = club.vrSettings[vr ? 'vr' : 'desktop'].ambientIntensity;
        for (let frame = 0; frame < 240; frame++) update.call(club, { dtScale: 1 });
        return ambient.intensity;
    };

    assert.ok(Math.abs(settle({ vr: false, mirror: true }) - 0.16) < 0.001);
    assert.ok(Math.abs(settle({ vr: false, lasers: true }) - 0.15) < 0.001);
    assert.ok(Math.abs(settle({ vr: false, spots: true }) - 0.20) < 0.001);
    assert.ok(Math.abs(settle({ vr: true, mirror: true }) - 0.063) < 0.001);
    assert.ok(Math.abs(settle({ vr: true, lasers: true }) - 0.057) < 0.001);
    assert.ok(Math.abs(settle({ vr: true, spots: true, lasers: true, mirror: true }) - 0.15) < 0.001);
    // The headset must never be lit more flatly than the desktop for the same rig.
    assert.ok(settle({ vr: true, spots: true }) <= settle({ vr: false, spots: true }));
    club.currentSpotColor.set(1, 0, 0);
    club._laserColor = () => new BABYLON.Color3(0, 0, 1);
    settle({ vr: false, lasers: true });
    assert.ok(ambient.diffuse.b > ambient.diffuse.r + 0.25, 'an inactive red spotlight tinted blue laser bounce');
    club.lasersActive = false;
    club.ledWallActive = true;
    club.ledShowColor = new BABYLON.Color3(0, 1, 0);
    for (let frame = 0; frame < 240; frame++) update.call(club, { dtScale: 1 });
    assert.ok(ambient.diffuse.g > ambient.diffuse.r + 0.25, 'wall-only bounce ignored the wall colour');
});

test('Gashouder roof-only light reaches bounded room bounce and air without defeating blackout', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} })
        .window.VRClubAnimationCore.prototype;
    const ambient = { intensity: 0.08, diffuse: { r: 1, g: 1, b: 1 } };
    const club = {
        venueId: 'gashouder', scene: { getLightByName: () => ambient, fogDensity: 0.01, fogColor: {} },
        vrSettings: { desktop: { ambientIntensity: 0.08, fogDensity: 0.028 },
            vr: { ambientIntensity: 0.015, fogDensity: 0.022 } },
        masterIntensity: 1, smokeActive: false,
        _gashouderRoofR: 0, _gashouderRoofG: 0.5, _gashouderRoofB: 0,
        currentSpotColor: { r: 1, g: 0, b: 0 }
    };
    const settle = () => {
        for (let frame = 0; frame < 600; frame++) {
            proto.updateRoomBounce.call(club, { dtScale: 1 });
            proto._tintClubAir.call(club, 1 / 60);
        }
    };
    settle();
    const desktop = ambient.intensity, air = club._airBounceLit;
    assert.ok(desktop > 0.09 && desktop <= 0.125, 'roof solo needs modest reflected fill, not a new floodlight');
    assert.ok(ambient.diffuse.g > ambient.diffuse.r + 0.29);
    assert.ok(club.scene.fogColor.g > 0.012 && club.scene.fogColor.g < 0.03);
    assert.ok(air > 0 && club._airBounceG > club._airBounceR);
    club.masterIntensity = 0.5;
    settle();
    assert.ok(Math.abs((ambient.intensity - 0.08) / (desktop - 0.08) - 0.5) < 1e-6,
        'the show master applies exactly once to roof bounce');
    club.masterIntensity = 0;
    settle();
    assert.ok(Math.abs(ambient.intensity - 0.08) < 1e-9, 'blackout leaves only the unchanged safety ambient');
    assert.deepEqual(club.scene.fogColor, { r: 0.015, g: 0.012, b: 0.018 });
    assert.equal(club._airBounceLit, 0);
    club.masterIntensity = 1;
    club.isInVRMode = true;
    settle();
    assert.ok(ambient.intensity < desktop && ambient.intensity <= 0.15);
    club._gashouderRoofG = 100;
    settle();
    assert.ok(ambient.intensity <= 0.06, 'even extreme roof output is bounded within the existing VR budget');
    club.venueId = 'nocturne';
    settle();
    assert.ok(Math.abs(ambient.intensity - 0.015) < 1e-9, 'other venues ignore Gashouder roof state');
});

test('spinning lasers run at quarter speed, independently of frame rate, with the existing multiplier', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const update = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype.updateLasers;
    const mesh = { isEnabled: () => true, updateVerticesData() {} };
    for (const hz of [45, 60, 72, 90, 120]) {
        for (const speed of [0.1, 1, 2]) {
            const laser = { rotation: 0, tiltPhase: 0, beams: [] };
            const material = { emissiveColor: new BABYLON.Color3() };
            const club = {
                lasers: [laser], lasersActive: true, laserSpeed: speed, vjManualMode: true,
                vecPool: { laserDir: new BABYLON.Vector3() },
                _laserColor: () => BABYLON.Color3.White(), _laserView: () => ({}),
                laserBeamBatch: { mesh, material }
            };
            for (let i = 0; i < hz; i++) update.call(club, { time: i / hz, dtScale: 60 / hz });
            assert.ok(Math.abs(laser.rotation - 0.225 * speed) < 1e-9, `${hz} Hz rotation at ${speed}x`);
            assert.ok(Math.abs(laser.tiltPhase - 0.3 * speed) < 1e-9, `${hz} Hz tilt at ${speed}x`);
        }
    }
});

test('headset laser geometry follows the tier cadence without slowing motion', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const update = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype.updateLasers;
    let uploads = 0;
    const mesh = {
        isEnabled: () => true,
        setEnabled() {},
        updateVerticesData() { uploads++; }
    };
    const laser = { rotation: 0, tiltPhase: 0, beams: [] };
    const material = { emissiveColor: new BABYLON.Color3() };
    const club = {
        lasers: [laser], lasersActive: true, laserSpeed: 1, vjManualMode: true,
        isInVRMode: true, tierSettings: { vrLaserUpdateHz: 45 },
        vecPool: { laserDir: new BABYLON.Vector3() },
        _laserColor: () => BABYLON.Color3.White(),
        _laserView: () => ({ cam: BABYLON.Vector3.Zero(), pixelAngle: 0.001 }),
        laserBeamBatch: {
            mesh, material, positions: [], colors: []
        }
    };
    for (let i = 0; i < 90; i++) update.call(club, { time: i / 90, dt: 1 / 90, dtScale: 2 / 3 });
    assert.ok(Math.abs(laser.rotation - 0.225) < 1e-9, 'motion must still integrate every display frame');
    assert.ok(uploads >= 2 * 43 && uploads <= 2 * 46, `expected about 45 geometry uploads, got ${uploads / 2}`);
});

test('moving-head photometry uses one bounded distance and incidence model', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const gain = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures.prototype._fixturePhotometricGain;
    assert.equal(gain(7.3, 1), 1);
    assert.equal(gain(7.3, 0), 0.2);
    assert.equal(gain(1, 1), 2, 'near fixtures must stay bounded');
    assert.equal(gain(100, 1), 0.25, 'distant fixtures must keep a visible floor');
});

test('base-scene compilation waits behind the splash but has a diagnostic timeout', async () => {
    const Lifecycle = loadClassic('js/club/02-lifecycle.js', {
        BABYLON: {}, VRClubCore: class {}, log: { warn() {} }
    }).window.VRClubLifecycle;
    const diagnostics = [];
    await Lifecycle.prototype._waitForBaseSceneReady.call({
        scene: { whenReadyAsync: async () => {} },
        recordDiagnostic: (...args) => diagnostics.push(args)
    }, 20);
    assert.equal(diagnostics.length, 0);

    await Lifecycle.prototype._waitForBaseSceneReady.call({
        scene: { whenReadyAsync: () => new Promise(() => {}) },
        recordDiagnostic: (...args) => diagnostics.push(args)
    }, 1);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0][0], 'render');
});

test('mirror-ball incident beams, housings and reflections follow in-place colours on the same VR frame', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const Core = loadClassic('js/club/07-animation-core.js', {
        BABYLON, VRClubEffects: class {}
    }).window.VRClubAnimationCore;
    const effects = loadClassic('js/club/06-effects.js', {
        BABYLON, VRClubFixtures: class {}
    }).window.VRClubEffects.prototype;
    const material = () => ({ emissiveColor: new BABYLON.Color3() });
    let visibilityWrites = 0;
    const mesh = () => ({ setEnabled() { visibilityWrites++; } });
    const club = Object.assign(Object.create(Core.prototype), {
        mirrorBallActive: true, vjManualMode: true, mirrorBallRotation: 0,
        isInVRMode: true, tierSettings: { vrMirrorUpdateHz: 45 }, masterIntensity: 1,
        mirrorBallSpotlightColor: new BABYLON.Color3(1, 0, 0),
        mirrorBallSpotlights: [null],
        mirrorBallBeams: [{ mesh: mesh(), material: material() }],
        mirrorBallHousings: [{
            material: material(), lensMaterial: material(), sourceMaterial: material(), flareMaterial: material()
        }],
        mirrorBallCachedColors: {
            housingGlow: new BABYLON.Color3(), lensBright: new BABYLON.Color3(),
            sourceVeryBright: new BABYLON.Color3(), flareMedium: new BABYLON.Color3()
        },
        mirrorReflectionBatch: { spots: mesh(), rays: mesh(), spotMat: material(), rayMat: material() },
        reflectionUpdates: 0,
        _updateMirrorReflectionColors: effects._updateMirrorReflectionColors,
        _updateMirrorReflectionBatch() {
            this.reflectionUpdates++;
            this._updateMirrorReflectionColors();
        },
        cachedColors: { black: new BABYLON.Color3() }
    });
    const tick = () => club.updateMirrorBall({ time: 1, dt: 1 / 120, dtScale: 0.5 });
    const matches = () => {
        const color = club.mirrorBallSpotlightColor;
        assert.ok(club.mirrorBallBeams[0].material.emissiveColor.equals(color), 'incident beam retained an old hue');
        assert.ok(club.mirrorReflectionBatch.rayMat.emissiveColor.equals(color), 'VR cadence delayed the reflected hue');
        assert.ok(club.mirrorBallCachedColors.housingGlow.equals(club.cachedColors.black), 'mirror ball spotlight housing must stay dark metal and not glow with the beam colour');
        assert.ok(club.mirrorBallCachedColors.lensBright.equals(color.scale(8)), 'lens cache retained an old hue');
    };
    tick();
    matches();
    const beamBuffer = club.mirrorBallBeams[0].material.emissiveColor;
    const housingBuffer = club.mirrorBallCachedColors.housingGlow;
    const updates = club.reflectionUpdates;
    tick();
    assert.equal(club.reflectionUpdates, updates, 'unchanged colours bypassed the VR upload budget');
    club._mirrorReflectionClock = 0;
    club.mirrorBallSpotlightColor.set(0, 1, 0);
    tick();
    matches();
    assert.equal(club.reflectionUpdates, updates, 'a hue change rebuilt the reflection geometry before its cadence');
    club.mirrorBallSpotlightColor = new BABYLON.Color3(0, 0, 1);
    tick();
    matches();
    club.mirrorBallActive = false;
    tick();
    club.mirrorBallSpotlightColor.set(1, 0.25, 0);
    club.mirrorBallActive = true;
    tick();
    matches();
    assert.equal(club.mirrorBallBeams[0].material.emissiveColor, beamBuffer);
    assert.equal(club.mirrorBallCachedColors.housingGlow, housingBuffer);
    club.vjManualMode = false;
    club.mirrorBall = { rotation: { y: 0 }, material: material() };
    club.mirrorBallColors = [club.mirrorBallSpotlightColor, new BABYLON.Color3(0.25, 0, 1)];
    club.mirrorBallColorIndex = 0;
    club._mirrorColorSwitchTime = -10;
    tick();
    matches();
    assert.equal(club.mirrorBallColorIndex, 1);
    club.masterIntensity = 0.35;
    tick();
    assert.ok(beamBuffer.equals(club.mirrorBallSpotlightColor.scale(0.35)), 'incident beam did not follow the show master');
    club.mirrorBallSpotlightColor.set(0.1, 0.6, 0.9);
    tick();
    assert.ok(beamBuffer.equals(club.mirrorBallSpotlightColor.scale(0.35)), 'dimmed incident beam retained the old hue');
    const facetBuffer = club.mirrorBall.material.emissiveColor;
    club.masterIntensity = 0;
    tick();
    assert.ok(facetBuffer.equals(club.cachedColors.black), 'facet emission must respect a full blackout');
    for (const housing of club.mirrorBallHousings) {
        for (const key of ['lensMaterial', 'sourceMaterial', 'flareMaterial']) {
            assert.ok(housing[key].emissiveColor.equals(club.cachedColors.black), `${key} defeated blackout`);
        }
    }
    club.mirrorBallActive = false;
    tick();
    const offWrites = visibilityWrites;
    tick();
    assert.equal(visibilityWrites, offWrites, 'idle mirror optics repeated their shutdown work');
    club.masterIntensity = 1;
    club.mirrorBallActive = true;
    tick();
    assert.ok(visibilityWrites > offWrites, 'mirror optics did not wake after the idle fast path');
    assert.equal(club.mirrorBall.material.emissiveColor, facetBuffer, 'facet tint allocated a replacement color');
});

test('mirror reflections use analytic room hits and thin-instance tier counts', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const update = window.VRClubAnimationCore.prototype.updateMirrorBall;
    const ROOM_INTERIOR = {
        x: { min: -12.25, max: 12.25 },
        y: { min: 0, max: 9.85 },
        z: { min: -20, max: -0.25 },
        entrance: { halfWidth: 1.86, height: 3.26 }
    };
    const effectsModule = loadClassic('js/club/06-effects.js', {
        BABYLON,
        VRClubFixtures: class {},
        ROOM_INTERIOR
    });
    const effects = effectsModule.window.VRClubEffects.prototype;
    const enabled = { spots: false, rays: false };
    const updates = { spots: 0, rays: 0 };
    const mesh = (name) => ({
        thinInstanceCount: 0,
        setEnabled(value) { enabled[name] = value; },
        thinInstanceBufferUpdated() { updates[name]++; }
    });
    const spotMatrices = new Float32Array(280 * 16);
    const rayMatrices = new Float32Array(64 * 16);
    const directions = new Float32Array(280 * 2);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < 280; i++) {
        directions[i * 2] = golden * i;
        let latitude = 0.5 / 280;
        let weight = 0.5;
        for (let index = i; index > 0; index = Math.floor(index / 2)) {
            latitude += (index % 2) * weight;
            weight *= 0.5;
        }
        directions[i * 2 + 1] = Math.acos(1 - 2 * latitude);
    }
    const club = {
        mirrorBallActive: true,
        vjManualMode: true,
        mirrorBallRotation: 0,
        mirrorBallSpeed: 1,
        masterIntensity: 1,
        kickPulse: 0,
        mirrorBall: { position: new BABYLON.Vector3(0, 6.5, -12), rotation: { y: 0 } },
        mirrorBallSpotlightColor: new BABYLON.Color3(1, 0.5, 0.25),
        tierSettings: { mirrorSpots: 180, mirrorRays: 52 },
        mirrorReflectionBatch: {
            spots: mesh('spots'),
            rays: mesh('rays'),
            spotMat: { emissiveColor: new BABYLON.Color3() },
            rayMat: { emissiveColor: new BABYLON.Color3(), alpha: 0 },
            spotMatrices,
            rayMatrices,
            directions,
            hit: {}
        },
        _intersectRoomInterior: effects._intersectRoomInterior,
        _intersectEntranceInterior: effects._intersectEntranceInterior,
        _considerEntranceHit: effects._considerEntranceHit,
        _writeMirrorSpotMatrix: effects._writeMirrorSpotMatrix,
        _writeMirrorRayMatrix: effects._writeMirrorRayMatrix,
        _updateMirrorReflectionBatch: effects._updateMirrorReflectionBatch,
        _updateMirrorReflectionColors: effects._updateMirrorReflectionColors,
        scene: { pickWithRay() { throw new Error('mirror batching must not scene-raycast'); } }
    };
    update.call(club, { time: 1, dtScale: 1 });
    assert.equal(club.mirrorReflectionBatch.spots.thinInstanceCount, 180);
    assert.equal(club.mirrorReflectionBatch.rays.thinInstanceCount, 52);
    assert.deepEqual(enabled, { spots: true, rays: true });
    assert.deepEqual(updates, { spots: 1, rays: 1 });
    assert.ok([...spotMatrices.slice(0, 180 * 16)].every(Number.isFinite));
    assert.ok([...rayMatrices.slice(0, 52 * 16)].every(Number.isFinite));

    club.tierSettings = { mirrorSpots: 96, mirrorRays: 32 };
    update.call(club, { time: 2, dtScale: 1 });
    assert.equal(club.mirrorReflectionBatch.spots.thinInstanceCount, 96);
    assert.equal(club.mirrorReflectionBatch.rays.thinInstanceCount, 32);
    club.tierSettings = { mirrorSpots: 280, mirrorRays: 64 };
    update.call(club, { time: 3, dtScale: 1 });
    assert.equal(club.mirrorReflectionBatch.spots.thinInstanceCount, 280);
    assert.ok([...spotMatrices].every(Number.isFinite));
    assert.ok([...rayMatrices].every(Number.isFinite));

    // Reflections land on the real shell (ceiling slab, front wall), not on the narrower walkable band.
    const hit = {};
    effects._intersectRoomInterior(0, 6.5, -12, 0, 1, 0, hit);
    assert.ok(Math.abs(hit.py - (9.85 - 0.02)) < 1e-9, `ceiling hit at y ${hit.py}`);
    effects._intersectRoomInterior(3, 6.5, -12, 0, 0, 1, hit);
    assert.ok(Math.abs(hit.pz - (-0.25 - 0.02)) < 1e-9, `front-wall hit at z ${hit.pz}`);
    assert.deepEqual([hit.nx, hit.ny, hit.nz], [0, 0, -1]);
    for (const [x, z, y] of [[-11, -15, 3], [0, -18.5, 1.42], [10, -10, 1.1], [2.5, -17, 0.5]]) {
        effects._intersectRoomInterior(x, 7, z, 0, -1, 0, hit);
        assert.ok(Math.abs(hit.py - y) < 1e-9, `ray missed the elevated surface at ${x}, ${z}`);
        assert.equal(hit.ny, 1);
    }
    effects._intersectRoomInterior(-11, 1, -15, 0, 1, 0, hit);
    assert.ok(Math.abs(hit.py - 2.92) < 1e-9, 'upward rays must stop at the underside of the deck');
    assert.equal(hit.ny, -1);
    effects._intersectRoomInterior(-9.4, 7, -15, 0, -1, 0, hit);
    assert.ok(Math.abs(hit.py - 0.02) < 1e-9, 'rays outside the deck must reach the floor');

    // The front doorway is not a phantom wall: a downward ray through it lands on the real stair.
    effectsModule.window.VenueLayout = {
        vestibule: {
            halfWidth: 3.85, wallZ: 0.25, farZ: 6, streetLevel: 2.8,
            stair: { halfWidth: 1.8, zBottom: 0.85, zTop: 5, steps: 16 }
        }
    };
    const stairDir = new BABYLON.Vector3(0, -0.36, 1).normalize();
    effects._intersectRoomInterior.call(club, 0, 6.5, -12, stairDir.x, stairDir.y, stairDir.z, hit);
    assert.ok(hit.pz > 0.25, `doorway reflection stopped on the old front-wall plane at z ${hit.pz}`);
    assert.ok(hit.py >= 0 && hit.py <= 2.83, `doorway reflection missed the stair at y ${hit.py}`);
    assert.ok(hit.ny === 1 || hit.nz === -1, 'doorway reflection did not land on a tread or riser');

    // The restroom doorway is an opening, not a wall: a ray through it lands inside the restroom, never on the
    // wall plane in the doorway, and a ray that misses the opening still lands on the wall.
    ROOM_INTERIOR.restroomDoor = { z0: -4.1, z1: -2.3, height: 2.8, frame: 0.12 };
    ROOM_INTERIOR.columns = { z: [-5, -15], halfWidth: 0.3, faceX: 12.2 };
    effectsModule.window.VenueLayout.restroom = { wallX: -12.75, farX: -16.4, z0: -6.2, z1: -1.2, height: 3.2 };
    const toward = (x, y, z) => new BABYLON.Vector3(x - 0, y - 6.5, z - -12).normalize();
    let d = toward(-12.25, 1.5, -3.2);
    effects._intersectRoomInterior(0, 6.5, -12, d.x, d.y, d.z, hit);
    assert.ok(hit.px < -12.75, `a ray through the doorway stopped in the opening at x ${hit.px}`);
    assert.ok(hit.px >= -16.4 && hit.pz >= -6.2 && hit.pz <= -1.2 && hit.py >= 0 && hit.py <= 3.2,
        `a ray through the doorway left the restroom: ${hit.px}, ${hit.py}, ${hit.pz}`);
    assert.ok(Math.abs(hit.t - Math.hypot(hit.px, hit.py - 6.5, hit.pz + 12)) < 1e-6, 'the hit distance must follow the hit point');
    for (const [z, label] of [[-4.0, 'the frame post'], [-2.35, 'the other post'], [-6.5, 'beside the doorway']]) {
        d = toward(-12.25, 1.5, z);
        effects._intersectRoomInterior(0, 6.5, -12, d.x, d.y, d.z, hit);
        assert.ok(Math.abs(hit.px - -12.23) < 1e-6, `${label}: a ray that misses the opening must land on the wall (x ${hit.px})`);
    }
    d = toward(-12.25, 3.1, -3.2);
    effects._intersectRoomInterior(0, 6.5, -12, d.x, d.y, d.z, hit);
    assert.ok(Math.abs(hit.px - -12.23) < 1e-6, `a ray over the lintel must land on the wall (x ${hit.px})`);

    // Concrete columns stand 5 cm proud of the side walls: reflections land on their faces, not inside them.
    for (const [side, wallX] of [[-1, -12.25], [1, 12.25]]) {
        for (const z of [-5, -15, -4.8]) {
            d = toward(wallX, 4, z);
            effects._intersectRoomInterior(0, 6.5, -12, d.x, d.y, d.z, hit);
            assert.ok(Math.abs(hit.px - side * 12.2) < 1e-6, `a reflection at z ${z} on the ${side < 0 ? 'left' : 'right'} wall is inside a column (x ${hit.px})`);
            assert.ok(Math.abs(hit.t - Math.hypot(hit.px, hit.py - 6.5, hit.pz + 12)) < 1e-6);
        }
        d = toward(wallX, 4, -10);
        effects._intersectRoomInterior(0, 6.5, -12, d.x, d.y, d.z, hit);
        assert.ok(Math.abs(hit.px - side * 12.23) < 1e-6, 'between the columns the reflection stays on the wall');
    }
});

test('mirror reflections trace illuminated facets and reflect only the incident pinspots', t => {
    const BABYLON = require('../js/vendor/babylon.js');
    const effects = loadClassic('js/club/06-effects.js', {
        BABYLON, VRClubFixtures: class {}
    }).window.VRClubEffects.prototype;
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    t.after(() => engine.dispose());
    const updated = [];
    const mesh = () => {
        const result = BABYLON.MeshBuilder.CreatePlane('reflection', {}, scene);
        result.thinInstanceBufferUpdated = kind => updated.push(kind);
        return result;
    };
    const batch = {
        spots: mesh(), spotMat: { emissiveColor: new BABYLON.Color3() },
        spotMatrices: new Float32Array(16), spotColors: new Float32Array(4),
        rays: mesh(), rayMat: { emissiveColor: new BABYLON.Color3(), alpha: 0 },
        rayMatrices: new Float32Array(16), rayColors: new Float32Array(4),
        facetNormals: new Float32Array([0, 1, 0]),
        facetCenters: new Float32Array([0, 0.6, 0]),
        facetIndices: new Uint16Array([0]),
        trace: {}, hit: {}
    };
    batch.spots.thinInstanceSetBuffer('matrix', batch.spotMatrices, 16, false);
    batch.rays.thinInstanceSetBuffer('matrix', batch.rayMatrices, 16, false);
    const club = {
        mirrorBall: { position: { x: 0, y: 0, z: 0 } },
        mirrorBallRotation: 0,
        mirrorBallSpotlightColor: new BABYLON.Color3(1, 0.5, 0.25),
        mirrorBallBeams: [{ origin: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 0 }, length: 2 }],
        tierSettings: { mirrorSpots: 1, mirrorRays: 1 },
        masterIntensity: 1,
        mirrorReflectionBatch: batch,
        _traceMirrorFacet: effects._traceMirrorFacet,
        _writeMirrorSpotMatrix: effects._writeMirrorSpotMatrix,
        _writeMirrorRayMatrix: effects._writeMirrorRayMatrix,
        _updateMirrorReflectionColors: effects._updateMirrorReflectionColors,
        _intersectRoomInterior(ox, oy, oz, dx, dy, dz, out) {
            assert.ok(dy > 0, 'a top facet must reflect its incoming beam upward');
            Object.assign(out, { t: 5, px: ox + dx * 5, py: oy + dy * 5, pz: oz + dz * 5, nx: 0, ny: -1, nz: 0 });
            return out;
        }
    };
    effects._updateMirrorReflectionBatch.call(club);
    assert.ok(batch.spotColors[3] > 0, 'an illuminated facet must project a visible spot');
    assert.ok(batch.rayColors[3] > 0, 'the reflected facet must contribute a visible ray');
    assert.equal(batch.spots.thinInstanceCount, 1);
    assert.equal(batch.rays.thinInstanceCount, 1);
    assert.equal(batch.spots.isVisible, true);
    assert.equal(batch.rays.isVisible, true);
    assert.deepEqual(updated, ['matrix', 'color', 'matrix', 'color']);

    const trace = {};
    assert.equal(effects._traceMirrorFacet.call(club, 0, 0.6, 0, 0, -1, 0, trace), false,
        'a facet facing away from the pinspot must remain dark');
    club.mirrorBallBeams[0].direction.y = 1;
    effects._updateMirrorReflectionBatch.call(club);
    assert.equal(batch.spots.thinInstanceCount, 0,
        'invalid facets leave the draw batch instead of occupying zeroed instances');
    assert.equal(batch.rays.thinInstanceCount, 0);
    assert.equal(batch.spots.hasThinInstances, false, 'Babylon falls back to source geometry at zero instances');
    assert.equal(batch.spots.isVisible, false, 'the empty spot batch must not draw its source plane');
    assert.equal(batch.rays.isVisible, false, 'the empty ray batch must not draw its source mesh');
    batch.spots.setEnabled(true);
    batch.rays.setEnabled(true);
    assert.equal(batch.spots.isVisible, false, 'the per-frame enable must not reveal an empty batch between uploads');
    assert.equal(batch.rays.isVisible, false);
    club.mirrorBallBeams[0].direction.y = -1;
    effects._updateMirrorReflectionBatch.call(club);
    assert.equal(batch.spots.isVisible, true, 'valid reflections must reappear');
    assert.equal(batch.rays.isVisible, true);
    assert.equal(batch.spots.thinInstanceCount, 1);
    assert.equal(batch.rays.thinInstanceCount, 1);
});

test('mirror-ball pinspot housings, lenses, trusses and incident cones align optically with the mirror ball', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const ROOM_INTERIOR = {
        x: { min: -12.25, max: 12.25 },
        y: { min: 0, max: 9.85 },
        z: { min: -20, max: -0.25 }
    };
    const { window } = loadClassic('js/club/06-effects.js', {
        BABYLON,
        VRClubFixtures: class {},
        ROOM_INTERIOR
    });
    const effects = window.VRClubEffects.prototype;
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const { window: mfWin } = loadClassic('js/materialFactory.js', { BABYLON });
    const materialFactory = new mfWin.MaterialFactory(scene, 3, { info() {}, warn() {} });
    const club = Object.assign(Object.create(effects), {
        scene,
        maxLights: 3,
        materialFactory,
        mirrorBallSpotlightColor: new BABYLON.Color3(1, 0.8, 0.5),
        qualityTiers: { ultra: { mirrorSpots: 280, mirrorRays: 64 } },
        glowLayer: { addIncludedOnlyMesh() {}, addExcludedMesh() {} }
    });
    const fakeCtx = () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {}
    });
    const origOffscreen = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
        constructor(w, h) { this.width = w; this.height = h; }
        getContext() { return fakeCtx(); }
    };
    const origUpdate = BABYLON.DynamicTexture.prototype.update;
    BABYLON.DynamicTexture.prototype.update = function () {};
    try {
        club.createMirrorBall();
    } finally {
        globalThis.OffscreenCanvas = origOffscreen;
        BABYLON.DynamicTexture.prototype.update = origUpdate;
    }

    assert.equal(club.mirrorBallHousings.length, 4);
    assert.equal(club.mirrorBallBeams.length, 4);
    assert.equal(club.mirrorReflectionBatch.spots.useVertexColors, true,
        'facet brightness must reach the spot mesh through its thin-instance color buffer');
    assert.equal(club.mirrorReflectionBatch.rays.useVertexColors, true,
        'facet brightness must reach the ray mesh through its thin-instance color buffer');
    assert.equal(club.mirrorReflectionBatch.spots.hasVertexAlpha, true);
    assert.equal(club.mirrorReflectionBatch.rays.hasVertexAlpha, true);
    assert.ok(scene.getMeshByName('mirrorSpotTrussClamps'), 'pinspots must clamp to the front/rear trusses');
    assert.ok(scene.getMeshByName('mirrorSpotRiggingMounts'), 'pinspots must hang from drop pipes and yokes');
    const bezels = scene.getMeshByName('mirrorSpotBezelMerged');
    assert.ok(bezels, 'all four static bezels share one draw');
    assert.equal(scene.meshes.filter(mesh => /^mirror(?:Bezel|FixtureBase)\d/.test(mesh.name)).length, 0,
        'static bases and bezels must not retain individual draws');
    const bezelPositions = bezels.getVerticesData(BABYLON.VertexBuffer.PositionKind);

    const ballPos = club.mirrorBall.position;
    const localY = new BABYLON.Vector3(0, 1, 0);
    const localZ = new BABYLON.Vector3(0, 0, 1);

    for (let i = 0; i < 4; i++) {
        const h = club.mirrorBallHousings[i];
        const b = club.mirrorBallBeams[i];
        const toBall = ballPos.subtract(h.mesh.position).normalize();

        // Cylinder/Torus primitives have their barrel/ring axis along local +Y.
        // Rotating local +Y by the housing/lens quaternion must point straight at the mirror ball (>0.999 dot).
        for (const [partName, mesh] of [['housing', h.mesh], ['lens', h.lens], ['beam', b.mesh]]) {
            const worldAxis = localY.applyRotationQuaternion(mesh.rotationQuaternion).normalize();
            const dot = BABYLON.Vector3.Dot(worldAxis, b.direction);
            assert.ok(dot > 0.999, `pinspot ${i} ${partName} axis is sideways (${dot.toFixed(4)}) instead of aimed at the mirror ball`);
        }
        assert.ok(BABYLON.Vector3.Dot(toBall, b.direction) > 0.999, `pinspot ${i} does not point at the mirror ball`);
        let rimVertices = 0;
        for (let j = 0; j < bezelPositions.length; j += 3) {
            const offset = new BABYLON.Vector3(bezelPositions[j], bezelPositions[j + 1], bezelPositions[j + 2])
                .subtract(h.lens.position);
            if (offset.length() > 0.25) continue;
            rimVertices++;
            assert.ok(Math.abs(BABYLON.Vector3.Dot(offset, b.direction) - 0.015) < 0.02,
                `merged bezel ${i} no longer lies across the aperture`);
        }
        assert.ok(rimVertices > 100, `merged bezel ${i} is missing`);

        // Disc flare normal is local +Z; it must also face along the beam axis.
        const flareNormal = localZ.applyRotationQuaternion(h.flare.rotationQuaternion).normalize();
        assert.ok(BABYLON.Vector3.Dot(flareNormal, b.direction) > 0.999, `pinspot ${i} aperture flare is not perpendicular to the beam`);

        // The internal bulb must be smaller than the housing barrel and recessed behind the front lens.
        const lensAlong = BABYLON.Vector3.Dot(h.lens.position.subtract(h.mesh.position), b.direction);
        const bulbAlong = BABYLON.Vector3.Dot(h.lightSource.position.subtract(h.mesh.position), b.direction);
        assert.ok(bulbAlong < lensAlong - 0.02, `pinspot ${i} emitter sphere sits in front of the condenser lens`);

        // The incident beam's narrow start (-Y end) must meet the front lens aperture within 2.5 cm,
        // and its wide end (+Y end) must reach the mirror ball without shooting past it.
        const halfLen = b.length * 0.5;
        const beamStart = b.mesh.position.subtract(b.direction.scale(halfLen));
        const beamEnd = b.mesh.position.add(b.direction.scale(halfLen));
        const apertureGap = BABYLON.Vector3.Distance(beamStart, h.lens.position);
        const ballCenterDist = BABYLON.Vector3.Distance(beamEnd, ballPos);
        assert.ok(apertureGap < 0.035, `pinspot ${i} incident beam starts ${apertureGap.toFixed(3)} m away from the lens face`);
        assert.ok(ballCenterDist < 0.25, `pinspot ${i} incident beam end misses the mirror ball (${ballCenterDist.toFixed(3)} m)`);
    }
    scene.dispose();
    engine.dispose();
});

test('dynamic projected character shadows and static venue AO footprints cost only two thin-instance draws and stretch away from active lights', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const fakeCtx = () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {}
    });
    const fakeDoc = {
        createElement: () => ({ width: 128, height: 128, getContext: fakeCtx })
    };
    const { window: dressWin } = loadClassic('js/venueDressing.js', { BABYLON, document: fakeDoc });
    const { window: crowdWin } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON,
        VRClubUI: class {},
        document: fakeDoc
    });
    const crowdProto = crowdWin.VRClubAudioCrowd.prototype;

    const makeNpc = (name, x, y, z, street = false) => ({
        name,
        street,
        root: {
            position: new BABYLON.Vector3(x, y, z),
            isEnabled: () => true
        }
    });

    const club = {
        scene,
        masterIntensity: 1,
        lightsActive: true,
        mirrorBallActive: false,
        strobesActive: false,
        photosensitiveSafeMode: false,
        npcAvatars: [
            makeNpc('dancer0', 0, 0, -12, false),
            makeNpc('street0', 2, 2.8, 8, true)
        ],
        spotlights: [
            {
                beamVisible: true,
                _rigLevel: 1,
                basePos: new BABYLON.Vector3(-7.6, 7.3, -12),
                _photoPos: new BABYLON.Vector3(-7.6, 7.3, -12),
                _surfaceHit: { surfaceIntersection: new BABYLON.Vector3(-1.5, 0, -12) }
            }
        ],
        _refreshContactShadows: crowdProto._refreshContactShadows,
        _updateProjectedCharacterShadows: crowdProto._updateProjectedCharacterShadows,
        _moveContactShadow: crowdProto._moveContactShadow,
        createVenueContactShadows: dressWin.VenueDressing.createVenueContactShadows
    };

    const origOffscreen = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
        constructor(w, h) { this.width = w; this.height = h; }
        getContext() { return fakeCtx(); }
    };
    const origUpdate = BABYLON.DynamicTexture.prototype.update;
    BABYLON.DynamicTexture.prototype.update = function () {};
    try {
        club._refreshContactShadows();
        club.createVenueContactShadows();
        club._updateProjectedCharacterShadows();
    } finally {
        globalThis.OffscreenCanvas = origOffscreen;
        BABYLON.DynamicTexture.prototype.update = origUpdate;
    }

    assert.ok(club._venueContactShadows, 'static venue AO footprints must be created');
    assert.ok(club._venueContactShadows.count >= 25, 'venue AO footprints must ground the riser, bar, stools, couch, mezzanine and restroom');
    assert.equal(club._venueContactShadows.mesh.thinInstanceCount, club._venueContactShadows.count);
    assert.equal(club._contactShadows.mesh.thinInstanceCount, 2);

    // Dancer at (0, 0, -12) lit from left spotlight at (-7.6, 7.3, -12) must keep foot center at (0, 0.02, -12)
    // while elongating along +X (yaw ~ +PI/2) so the matrix's Z-axis column points toward +X.
    const buf = club._contactShadows.buffer;
    assert.ok(Math.abs(buf[12] - 0) < 1e-6 && Math.abs(buf[13] - 0.02) < 1e-6 && Math.abs(buf[14] - (-12)) < 1e-6,
        'projected shadow must remain anchored under the character feet');
    const stretchLen = Math.hypot(buf[8], buf[9], buf[10]);
    const crossWidth = Math.hypot(buf[0], buf[1], buf[2]);
    assert.ok(stretchLen > 1.35, `indoor dancer shadow did not elongate away from the key light (${stretchLen.toFixed(3)})`);
    assert.ok(stretchLen > crossWidth * 1.25, 'projected shadow must be anisotropic along the light throw');
    assert.ok(buf[8] > 1.3, `shadow from a left-side spotlight (-X) must project toward +X (got ${buf[8].toFixed(3)})`);

    // Outdoor street character stays isotropic (circular diameter 1.15).
    const streetX = Math.hypot(buf[16 + 0], buf[16 + 1], buf[16 + 2]);
    const streetZ = Math.hypot(buf[16 + 8], buf[16 + 9], buf[16 + 10]);
    assert.ok(Math.abs(streetX - 1.15) < 1e-5 && Math.abs(streetZ - 1.15) < 1e-5, 'street character shadow must remain isotropic');

    const shadowMesh = club._contactShadows.mesh;
    const upload = shadowMesh.thinInstanceBufferUpdated.bind(shadowMesh);
    let uploads = 0;
    shadowMesh.thinInstanceBufferUpdated = (...args) => { uploads++; return upload(...args); };
    for (let frame = 0; frame < 10; frame++) club._updateProjectedCharacterShadows();
    assert.equal(uploads, 0, 'unchanged character shadows must not upload the same matrix buffer every frame');
    assert.equal(club._contactShadows.buffer, buf, 'shadow updates must reuse their matrix buffer');
    club.npcAvatars[0].root.position.set(1, 3, -11);
    club._updateProjectedCharacterShadows();
    assert.equal(uploads, 1, 'a moving character must update its existing thin-instance batch');
    assert.ok(Math.abs(buf[12] - 1) < 1e-6 && Math.abs(buf[13] - 3.02) < 1e-5 && Math.abs(buf[14] + 11) < 1e-6,
        'shadow grounding must follow the character onto a raised surface');
    club.lightsActive = false;
    club._updateProjectedCharacterShadows();
    assert.ok(Math.abs(Math.hypot(buf[0], buf[2]) - Math.hypot(buf[8], buf[10])) < 1e-5,
        'turning off the key light must restore an isotropic grounding shadow');

    scene.dispose();
    engine.dispose();
});

test('laser sheet uses bounded two-axis motion for vertical and lateral cues', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/07-animation-core.js', {
        BABYLON,
        VRClubEffects: class {}
    });
    const source = { rotation: { x: 0, y: 0 }, isVisible: false };
    const club = {
        laserSpeed: 0.6,
        laserSheetActive: true,
        laserSheetMotion: 'vertical',
        laserSheetSource: source,
        laserSheet: {
            material: {
                alpha: 0,
                emissiveColor: null,
                opacityTexture: { uOffset: 0, vOffset: 0 }
            },
            isVisible: false
        },
        _laserSheetBasePitch: 0.3,
        _laserSheetBaseYaw: 0.1,
        _laserSheetPitchRange: 0.12,
        _laserSheetYawRange: 0.16,
        colorLockActive: false,
        currentColorIndex: 1,
        cachedColors: {
            red: new BABYLON.Color3(1, 0, 0),
            green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1)
        },
        _poseLaserSheet: window.VRClubAnimationCore.prototype._poseLaserSheet,
        _laserColor: window.VRClubAnimationCore.prototype._laserColor
    };
    const update = time => window.VRClubAnimationCore.prototype.updateLaserSheet.call(club, {
        time,
        audio: { average: 0 }
    });

    update(0);
    const verticalStart = { ...source.rotation };
    update(7);
    assert.notEqual(source.rotation.x, verticalStart.x);
    assert.notEqual(source.rotation.y, verticalStart.y);
    assert.ok(Math.abs(source.rotation.x - club._laserSheetBasePitch) <= club._laserSheetPitchRange);
    assert.ok(Math.abs(source.rotation.y - club._laserSheetBaseYaw) <= club._laserSheetYawRange);
    const steadySmokeAlpha = club.laserSheet.material.alpha;
    club.kickPulse = 1;
    update(8);
    assert.equal(club.laserSheet.material.alpha, steadySmokeAlpha,
        'laser-sheet smoke opacity must stay steady through a kick');

    club.laserSheetMotion = 'lateral';
    update(0);
    const lateralStart = { ...source.rotation };
    update(7);
    assert.notEqual(source.rotation.x, lateralStart.x);
    assert.notEqual(source.rotation.y, lateralStart.y);
    assert.ok(Math.abs(source.rotation.x - club._laserSheetBasePitch) <= club._laserSheetPitchRange);
    assert.ok(Math.abs(source.rotation.y - club._laserSheetBaseYaw) <= club._laserSheetYawRange);
});

test('master dimming scales moving heads, ceiling lasers and the laser sheet continuously', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', { BABYLON, VRClubAnimationCore: class {} }).window.VRClubAnimationFixtures.prototype;
    const core = loadClassic('js/club/07-animation-core.js', { BABYLON, VRClubEffects: class {} }).window.VRClubAnimationCore.prototype;

    const makeSpotClub = (master) => {
        const beam = {
            visibility: 0,
            rotationQuaternion: new BABYLON.Quaternion(),
            position: new BABYLON.Vector3(),
            scaling: new BABYLON.Vector3(1, 1, 1)
        };
        const beamGlow = {
            parent: null,
            position: new BABYLON.Vector3(),
            rotationQuaternion: new BABYLON.Quaternion(),
            scaling: new BABYLON.Vector3(1, 1, 1),
            visibility: 0,
            setParent(parent) { this.parent = parent; }
        };
        const spot = {
            light: {
                direction: new BABYLON.Vector3(),
                position: new BABYLON.Vector3(),
                angle: 0,
                range: 20,
                exponent: 1,
                intensity: 0
            },
            beam,
            beamGlow,
            beamMat: { emissiveColor: new BABYLON.Color3(), alpha: 0 },
            beamGlowMat: { emissiveColor: new BABYLON.Color3() },
            lens: { material: { isFrozen: false, emissiveColor: new BABYLON.Color3() } }
        };
        return {
            masterIntensity: master,
            useModularSystems: false,
            systems: {},
            lightsActive: true,
            spotlightSpeed: 1,
            spotlightMode: 1,
            spotlightPattern: 1,
            spotStrobeActive: false,
            currentSpotColor: new BABYLON.Color3(1, 0.5, 0.25),
            kickPulse: 0,
            isInVRMode: false,
            lastActivePhase: 0,
            vecPool: { direction: new BABYLON.Vector3() },
            spotlights: [spot],
            _solveSpotDirection(i, globalPhase, audioSpeedMultiplier, speedMultiplier, out) { out.x = 0; out.z = 0; return out; },
            _animateMovingHead() {},
            _updateSpotBeamGeometry() {
                return {
                    cosTheta: 1,
                    beamMidpoint: new BABYLON.Vector3(0, 4, -12),
                    beamLength: 7.3,
                    baseScale: 1,
                    tiltStretch: 1
                };
            },
            _updateSpotBeamAppearance: fixtures._updateSpotBeamAppearance,
            _updateSpotRig: fixtures._updateSpotRig,
            _spotSequenceStep: fixtures._spotSequenceStep,
            _limitSpotAim: fixtures._limitSpotAim,
            spotRigBeat: fixtures.spotRigBeat,
            _updateSpotLightPool() {},
            _updateSpotGoboProjection() {},
            _bindPhotometricSlots() {}
        };
    };

    const renderSpot = (master, brightness = 1, safe = false) => {
        const club = makeSpotClub(master);
        Object.assign(club, { spotBrightness: brightness, photosensitiveSafeMode: safe, laserBrightness: 0, laserSheetBrightness: 0, ledWallBrightness: 0 });
        fixtures.updateSpotlights.call(club, { time: 1, dtScale: 1, audio: { hasAudio: false } });
        const spot = club.spotlights[0];
        return {
            beam: spot.beamMat.emissiveColor.r,
            beamAlpha: spot.beamMat.alpha,
            light: spot.light.intensity,
            lens: spot.lens.material.emissiveColor.r
        };
    };

    const fullSpot = renderSpot(1);
    const halfSpot = renderSpot(0.5);
    const offSpot = renderSpot(0);
    assert.equal(offSpot.light, 0, 'zero master left the moving-head SpotLight on');
    assert.equal(offSpot.lens, 0, 'zero master left the moving-head lens glowing');
    assert.equal(offSpot.beamAlpha, 0, 'zero master left the moving-head beam visible');
    assert.ok(Math.abs(halfSpot.light / fullSpot.light - 0.5) < 0.02, 'half master did not halve the moving-head light');
    assert.ok(Math.abs(halfSpot.lens / fullSpot.lens - 0.5) < 0.02, 'half master did not halve the moving-head lens glow');
    assert.ok(Math.abs(halfSpot.beam / fullSpot.beam - 0.5) < 0.02, 'half master did not halve the moving-head beam glow');
    assert.equal(renderSpot(1, 0).light, 0);
    assert.ok(Math.abs(renderSpot(1, 2).light / fullSpot.light - 2) < 0.02);
    assert.deepEqual(renderSpot(1, 2, true), renderSpot(1, 1, true));
    assert.equal(renderSpot(0, 2).lens, 0);

    const effectsProto = loadClassic('js/club/06-effects.js', {
        BABYLON, VRClubFixtures: class {},
        ROOM_INTERIOR: { x: { min: -12.25, max: 12.25 }, y: { min: 0, max: 9.85 }, z: { min: -20, max: -0.25 } }
    }).window.VRClubEffects.prototype;
    const makeLaserBatch = (count) => {
        const mesh = () => ({ enabled: false, isEnabled() { return this.enabled; }, setEnabled(v) { this.enabled = v; }, updateVerticesData() {} });
        return {
            count,
            mesh: mesh(),
            material: { emissiveColor: new BABYLON.Color3() },
            positions: new Float32Array(count * 12), colors: new Float32Array(count * 16),
            hit: {}
        };
    };
    const renderLasers = (master, brightness = 1, safe = false) => {
        const origin = new BABYLON.Vector3(0, 7, -12);
        const laser = {
            type: 'multi',
            rotation: 0,
            tiltPhase: 0,
            originPos: origin.clone(),
            emitter: { getAbsolutePosition: () => origin },
            beams: [0, 1, 2, 3, 4].map(i => ({ beamIndex: i, slot: i })),
            lights: [],
            emitterMat: { emissiveColor: new BABYLON.Color3() }
        };
        const club = {
            masterIntensity: master,
            laserBrightness: brightness, photosensitiveSafeMode: safe,
            spotBrightness: 0, laserSheetBrightness: 0, ledWallBrightness: 0,
            lasersActive: true,
            vjManualMode: true,
            colorSwitchTime: 0,
            currentColorIndex: 0,
            colorLockActive: false,
            kickPulse: 0,
            isInVRMode: false,
            cachedColors: { black: new BABYLON.Color3(0, 0, 0) },
            cachedLaserColors: {
                red: new BABYLON.Color3(1, 0.06, 0.02),
                green: new BABYLON.Color3(0.28, 1, 0.04),
                blue: new BABYLON.Color3(0.14, 0.1, 1)
            },
            vecPool: { laserDir: new BABYLON.Vector3() },
            laserBeamBatch: makeLaserBatch(5),
            lasers: [laser],
            _laserColor: core._laserColor,
            _laserView: core._laserView,
            _intersectRoomInterior: effectsProto._intersectRoomInterior
        };
        Object.setPrototypeOf(club, fixtures);
        fixtures.updateLasers.call(club, { time: 1, dtScale: 1 });
        const batch = club.laserBeamBatch;
        return {
            beamAlpha: Math.max(...Array.from({ length: 20 }, (_, i) => batch.colors[i * 4 + 3])),
            enabled: batch.mesh.enabled,
            emitter: laser.emitterMat.emissiveColor.r
        };
    };

    const fullLaser = renderLasers(1);
    const halfLaser = renderLasers(0.5);
    const offLaser = renderLasers(0);
    assert.equal(offLaser.enabled, false, 'zero master left the ceiling laser beams drawn');
    assert.equal(offLaser.emitter, 0, 'zero master left the ceiling laser emitter glowing');
    assert.ok(fullLaser.beamAlpha > 0);
    assert.ok(Math.abs(halfLaser.beamAlpha / fullLaser.beamAlpha - 0.5) < 0.02, 'half master did not halve the ceiling laser beam');
    assert.ok(Math.abs(halfLaser.emitter / fullLaser.emitter - 0.5) < 0.02, 'half master did not halve the ceiling laser emitter');
    assert.equal(renderLasers(1, 0).enabled, false);
    assert.ok(renderLasers(1, 2).beamAlpha > fullLaser.beamAlpha);
    assert.equal(renderLasers(1, 2).emitter, fullLaser.emitter * 2);
    assert.deepEqual(renderLasers(1, 2, true), renderLasers(1, 1, true));
    assert.equal(renderLasers(0, 2).enabled, false);

    const renderSheet = (master, brightness = 1, safe = false) => {
        const club = {
            masterIntensity: master,
            laserSheetBrightness: brightness, photosensitiveSafeMode: safe,
            spotBrightness: 0, laserBrightness: 0, ledWallBrightness: 0,
            laserSheetActive: true,
            laserSpeed: 1,
            laserSheetMotion: 'vertical',
            kickPulse: 0,
            colorLockActive: false,
            currentColorIndex: 0,
            cachedColors: {
                red: new BABYLON.Color3(1, 0, 0),
                green: new BABYLON.Color3(0, 1, 0),
                blue: new BABYLON.Color3(0, 0, 1)
            },
            laserSheet: { material: { alpha: 0, emissiveColor: new BABYLON.Color3(), opacityTexture: { uOffset: 0, vOffset: 0 } }, isVisible: false },
            laserSheetHaze: { material: { alpha: 0, emissiveColor: new BABYLON.Color3(), opacityTexture: { uOffset: 0, vOffset: 0 } }, isVisible: false },
            laserAperture: { material: { emissiveColor: new BABYLON.Color3() } },
            _laserSheetFollower: { mount: { aperture: { material: { emissiveColor: new BABYLON.Color3() } } } },
            laserLight: { diffuse: null, intensity: 0 },
            _poseLaserSheet() {},
            _laserColor: core._laserColor
        };
        core.updateLaserSheet.call(club, { time: 1, audio: { average: 0 } });
        return {
            alpha: club.laserSheet.material.alpha,
            haze: club.laserSheetHaze.material.alpha,
            aperture: club.laserAperture.material.emissiveColor.r,
            follower: club._laserSheetFollower.mount.aperture.material.emissiveColor.r,
            light: club.laserLight.intensity
        };
    };

    const fullSheet = renderSheet(1);
    const halfSheet = renderSheet(0.5);
    const offSheet = renderSheet(0);
    assert.equal(offSheet.alpha, 0, 'zero master left the laser sheet visible');
    assert.equal(offSheet.haze, 0, 'zero master left the laser-sheet haze visible');
    assert.equal(offSheet.aperture, 0, 'zero master left the laser-sheet aperture glowing');
    assert.equal(offSheet.follower, 0, 'zero master left the follower aperture glowing');
    assert.equal(offSheet.light, 0, 'zero master left the laser-sheet light on');
    assert.ok(Math.abs(halfSheet.alpha / fullSheet.alpha - 0.5) < 0.02, 'half master did not halve the laser-sheet alpha');
    assert.ok(Math.abs(halfSheet.light / fullSheet.light - 0.5) < 0.02, 'half master did not halve the laser-sheet light');
    const boostedSheet = renderSheet(1, 3);
    assert.ok(boostedSheet.alpha * boostedSheet.aperture > fullSheet.alpha * fullSheet.aperture * 3);
    assert.equal(boostedSheet.aperture, fullSheet.aperture * 3);
    assert.ok(boostedSheet.alpha <= 1 && boostedSheet.haze <= 1);
    assert.deepEqual(renderSheet(1, 3, true), renderSheet(1, 1, true));
    assert.equal(renderSheet(0, 3).alpha, 0);
});

test('ceiling lasers end on the wall they reach, scatter forward, never alias below a few pixels, and the sheet ends where it meets the floor', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const ROOM_INTERIOR = {
        x: { min: -12.25, max: 12.25 },
        y: { min: 0, max: 9.85 },
        z: { min: -20, max: -0.25 },
        entrance: { halfWidth: 1.86, height: 3.26 }
    };
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', { BABYLON, VRClubAnimationCore: class {} }).window.VRClubAnimationFixtures.prototype;
    const core = loadClassic('js/club/07-animation-core.js', { BABYLON, VRClubEffects: class {}, ROOM_INTERIOR }).window.VRClubAnimationCore.prototype;
    const effects = loadClassic('js/club/06-effects.js', { BABYLON, VRClubFixtures: class {}, ROOM_INTERIOR }).window.VRClubEffects.prototype;

    // A beam from the right-hand projector aimed out toward the side wall stops ON the wall.
    const hit = {};
    const d = new BABYLON.Vector3(0.8, -0.6, 0).normalize();
    effects._intersectRoomInterior(8, 7, -14, d.x, d.y, d.z, hit);
    assert.ok(Math.abs(hit.px - (12.25 - 0.02)) < 1e-9, `beam passed the side wall (x ${hit.px})`);
    assert.deepEqual([hit.nx, hit.ny, hit.nz], [-1, 0, 0]);

    // Haze scatters forward: toward the viewer > side-on (1) > away.
    const forward = fixtures._laserScatterGain(1), side = fixtures._laserScatterGain(0), away = fixtures._laserScatterGain(-1);
    assert.ok(Math.abs(side - 1) < 1e-9);
    assert.ok(forward > 2 && away < 0.8, `phase ${forward} / ${side} / ${away}`);

    // Ribbon width never falls under ~7 px, and the brightness is divided by that widening.
    const P = new Float32Array(12), C = new Float32Array(16);
    const beamDir = new BABYLON.Vector3(0, -1, 0);
    const pixelAngle = 0.8 / 1080;
    const widthAt = dist => {
        fixtures._writeLaserBeamEnd.call(fixtures, P, C, 0, 0, 0, 1, 0, 5, -12, beamDir, 0.032, 1,
            { x: dist, y: 5, z: -12 }, pixelAngle);
        return { width: Math.hypot(P[3] - P[0], P[4] - P[1], P[5] - P[2]), alpha: C[3] };
    };
    const near = widthAt(2), far = widthAt(20);
    assert.ok(far.width >= 20 * pixelAngle * 7 - 1e-6, 'a distant beam is narrower than a few pixels');
    assert.ok(Math.abs(near.width - 0.032) < 1e-6, 'a near beam lost its physical width');
    assert.ok(far.alpha < near.alpha, 'widening a distant beam must dim it, not brighten the room');

    const segmentedPositions = new Float32Array(3 * 12);
    const segmentedColors = new Float32Array(3 * 16);
    fixtures._writeLaserBeamQuad.call(fixtures, {
        positions: segmentedPositions, colors: segmentedColors, segments: 3
    }, 0, { x: 0, y: 8, z: 0 }, beamDir, { t: 12 }, null, 0, 1, 0.5);
    for (let segment = 0; segment < 3; segment++) {
        const offset = segment * 12;
        const startY = (segmentedPositions[offset + 1] + segmentedPositions[offset + 4]) * 0.5;
        const endY = (segmentedPositions[offset + 7] + segmentedPositions[offset + 10]) * 0.5;
        assert.ok(Math.abs(startY - (8 - segment * 4)) < 1e-6);
        assert.ok(Math.abs(endY - (8 - (segment + 1) * 4)) < 1e-6);
        assert.ok(segmentedColors[segment * 16 + 3] > segmentedColors[segment * 16 + 15],
            'each laser segment must attenuate along its path');
    }
    const mediumPositions = new Float32Array(12);
    const mediumColors = new Float32Array(16);
    const mediumBatch = { positions: mediumPositions, colors: mediumColors, segments: 1 };
    fixtures._writeLaserBeamQuad.call(fixtures, mediumBatch, 0,
        { x: 0, y: 8, z: 0 }, beamDir, { t: 12 }, null, 0, 1, 0);
    const clearAlpha = mediumColors[3];
    fixtures._writeLaserBeamQuad.call(fixtures, mediumBatch, 0,
        { x: 0, y: 8, z: 0 }, beamDir, { t: 12 }, null, 0, 1, 1);
    assert.ok(mediumColors[3] < clearAlpha, 'smoke medium must attenuate the laser ribbon');

    // The fan ends where the floor occludes it; it draws no separate line on the floor (removed by request).
    assert.equal(core._updateLaserSheetScanLines, undefined);
});

test('Gashouder ceiling lasers contribute to local plume colour and medium attenuation', () => {
    const { window } = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const red = { r: 1, g: 0, b: 0 };
    const laserBeam = { beamIndex: 0, length: 10, mediumDensity: 0 };
    const club = {
        gashouderLighting: {},
        scene: { getFrameId: () => 0, activeCamera: { globalPosition: { x: 0, y: 2, z: 8 } } },
        engine: { getDeltaTime: () => 1000 / 60 },
        masterIntensity: 1, _smokeLevel: 1, currentSpotColor: red,
        lightsActive: false, lasersActive: true, lasers: [{
            originPos: { x: 0, y: 7, z: 0 }, beams: [laserBeam]
        }],
        _laserColor: () => red,
        _aimLaserBeam(laser, beam, index, out) { out.set(0, -1, 0); },
        _gatherAirBeams: proto._gatherAirBeams
    };
    const near = { position: { x: 0, y: 3, z: 0 }, size: 1,
        color: { r: 0.6, g: 0.6, b: 0.7, a: 0.2 } };
    const outsideCore = { position: { x: 5, y: 3, z: 0 }, size: 1,
        color: { r: 0.6, g: 0.6, b: 0.7, a: 0.2 } };
    for (let frame = 1; frame < 30; frame++) {
        club.scene.getFrameId = () => frame;
        near.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.2 };
        outsideCore.color = { r: 0.6, g: 0.6, b: 0.7, a: 0.2 };
        proto._lightAirParticles.call(club, [near, outsideCore], 'plume');
    }
    assert.ok(laserBeam.mediumDensity > 0, 'plume particles must feed the laser beam medium');
    assert.ok(outsideCore.color.r > outsideCore.color.b,
        'the wide wash around the laser must tint nearby plume smoke');
});

test('ceiling laser ribbons stay out of the depthless glow pass', () => {
    const source = readFileSync(join(ROOT, 'js/club/05-fixtures.js'), 'utf8');
    const start = source.indexOf('_createLaserBeamBatch(count, segments = 1)');
    const end = source.indexOf('\n    }\n\n}', start);
    const method = source.slice(start, end);
    assert.match(method, /glowLayer\.addExcludedMesh\(mesh\)/);
    assert.doesNotMatch(method, /glowLayer\.addIncludedOnlyMesh\(mesh\)/);
});

test('moving-head spot strobes stay under the flash ceiling at every refresh rate and Safe Mode removes the transitions', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', { BABYLON, VRClubAnimationCore: class {} }).window.VRClubAnimationFixtures.prototype;
    const g = {
        cosTheta: 1,
        beamMidpoint: new BABYLON.Vector3(0, 4, -12),
        beamLength: 7.3,
        baseScale: 1,
        tiltStretch: 1
    };
    const makeSpot = () => ({
        beam: {
            visibility: 0,
            rotationQuaternion: new BABYLON.Quaternion(),
            position: new BABYLON.Vector3(),
            scaling: new BABYLON.Vector3(1, 1, 1)
        },
        beamGlow: {
            parent: null,
            position: new BABYLON.Vector3(),
            rotationQuaternion: new BABYLON.Quaternion(),
            scaling: new BABYLON.Vector3(1, 1, 1),
            visibility: 0,
            setParent(parent) { this.parent = parent; }
        },
        beamMat: { emissiveColor: new BABYLON.Color3(), alpha: 0 },
        beamGlowMat: { emissiveColor: new BABYLON.Color3() }
    });
    const countRises = (hz, safe) => {
        const club = {
            masterIntensity: 1,
            lightsActive: true,
            photosensitiveSafeMode: safe,
            spotlightMode: 0,
            spotStrobeActive: true,
            currentSpotColor: new BABYLON.Color3(1, 1, 1),
            kickPulse: 0,
            isInVRMode: false,
            _sampleSpotFlash: fixtures._sampleSpotFlash
        };
        const spot = makeSpot();
        let previous = null;
        let rises = 0;
        const frames = hz * 30;
        for (let frame = 0; frame < frames; frame++) {
            fixtures._updateSpotBeamAppearance.call(club, spot, 0, frame / hz, frame / hz, 1.5, g);
            const lit = spot.beamVisible === true;
            if (previous !== null && !previous && lit) rises++;
            previous = lit;
        }
        return rises / 30;
    };

    for (const hz of [45, 60, 72, 90, 120]) {
        const flashes = countRises(hz, false);
        assert.ok(flashes <= 3.0, `${hz} Hz: moving-head strobes flashed ${flashes.toFixed(2)} times a second`);
        assert.equal(countRises(hz, true), 0, `${hz} Hz: Safe Mode still allowed moving-head flash transitions`);
    }
});

// ---------------------------------------------------------------------------
// Cross-file invariants that no other check can enforce
// ---------------------------------------------------------------------------

test('animation code never hard-codes a 60 fps frame step', () => {
    // Frame-rate independence is the project's stated non-negotiable rule, and it had
    // nine violations. `dtScale` / `dt` must carry every per-frame increment.
    const files = readdirSync(join(ROOT, 'js/club'))
        .filter(f => f.includes('animation'))
        .map(f => join('js/club', f));

    const offenders = [];
    for (const file of files) {
        const source = readFileSync(join(ROOT, file), 'utf8');
        source.split('\n').forEach((line, i) => {
            const trimmed = line.trim();
            if (trimmed.startsWith('*') || trimmed.startsWith('//')) return;
            // A literal 0.016 anywhere in the animation tree is the old "assume 60 fps"
            // constant. dt is derived from the measured frame time instead.
            if (/\b0\.0166?7?\b/.test(line)) offenders.push(`${file}:${i + 1}  ${trimmed}`);
            // `frameCounter % N` used as a TIMER (rather than as a work-stagger) makes
            // the interval refresh-rate dependent.
            if (/frameCounter\s*%\s*\d+\s*===?\s*0\s*\)/.test(line) && /\/\/.*second/i.test(line)) {
                offenders.push(`${file}:${i + 1}  ${trimmed}`);
            }
        });
    }
    assert.deepEqual(offenders, [],
        `use ctx.dt / ctx.dtScale instead of a fixed frame step:\n${offenders.join('\n')}`);
});

test('the device light budget is defined consistently everywhere', () => {
    // Exceeding it produces GL_INVALID_OPERATION / "uniform buffer too small" and a
    // black mesh on a headset. Two independent implementations had drifted from the
    // documented values before.
    const core = readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8');
    const loader = readFileSync(join(ROOT, 'js/modelLoader.js'), 'utf8');

    const coreBlock = core.slice(core.indexOf('detectMaxLights() {'));
    const questCore = /isQuest\)[\s\S]{0,200}?return (\d)/.exec(coreBlock)?.[1];
    const questLoader = /quest[\s\S]{0,120}?return (\d)/i.exec(loader.slice(loader.indexOf('detectDefaultMaxLights')))?.[1];

    assert.ok(questCore, 'could not read the Quest light budget from 01-core.js');
    assert.equal(questLoader, questCore, 'ModelLoader and VRClub disagree on the Quest light budget');
});

test('shared VJ actions exist on VRClub so the DOM and 3D surfaces cannot diverge', () => {
    // The two control surfaces used to implement the same actions twice, and had
    // already drifted (only the 3D path updated the mirror-ball reflection spots and
    // applied fixture exclusivity).
    const ui = readClubSource(join(ROOT, 'js/club/10-ui.js'));
    const domUi = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');

    for (const method of ['cycleSpotColor()', 'cycleMirrorBallColor()', 'applyFixtureExclusivity(', 'resetVJControls()']) {
        assert.ok(ui.includes(method), `VRClubUI is missing shared action ${method}`);
    }
    for (const call of ['cycleSpotColor()', 'cycleMirrorBallColor()', 'toggleLightControl(']) {
        assert.ok(domUi.includes(call), `ui-init.js must delegate to VRClub.${call}, not reimplement it`);
    }
});

test('VJ panel toggles are allow-listed rather than written by DOM attribute name', () => {
    // `vrClubInstance[el.dataset.control] = !...` is an unrestricted dynamic property
    // write keyed by markup - `__proto__` would reach Object.prototype.
    const source = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    assert.match(source, /TOGGLE_CONTROLS\.has\(control\)/);

    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const listed = new Set(
        (source.match(/const TOGGLE_CONTROLS = Object\.freeze\(new Set\(\[([\s\S]*?)\]\)\)/)?.[1] ?? '')
            .split(',').map(s => s.trim().replace(/['\s]/g, '')).filter(Boolean)
    );
    // Every boolean toggle in the DOM must appear in the allow-list, or it silently
    // stops working.
    const booleanControls = [...html.matchAll(/aria-pressed="[^"]*"\s+data-control="([^"]+)"/g)].map(m => m[1]);
    const missing = booleanControls.filter(c => !listed.has(c) && c !== 'toggleShow');
    assert.deepEqual(missing, [], `data-control toggles missing from TOGGLE_CONTROLS: ${missing.join(', ')}`);
});

test('PWA manifest declares an installable configuration', async () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'NOCTURNE - Virtual Nightclub');
    assert.equal(manifest.display, 'standalone');
    // `id` pins app identity so a future start_url change does not create a second
    // installed app; `scope` bounds the SW-controlled navigation surface.
    assert.ok(manifest.id, 'manifest.json must declare an `id`');
    assert.ok(manifest.scope, 'manifest.json must declare a `scope`');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'manifest.json declares no icons');
    assert.ok(manifest.short_name && manifest.short_name.length <= 12, 'short_name must fit under a home-screen icon');
    assert.ok(manifest.start_url && manifest.theme_color && manifest.background_color && manifest.description && manifest.lang);
    assert.equal(manifest.prefer_related_applications, false);
    assert.ok(manifest.display_override.includes('standalone'), 'display_override must start from the preferred mode');
    // Every declared image exists and is exactly the size it claims (a lying size breaks the install sheet).
    const sharp = (await import('sharp')).default;
    const sized = async entry => {
        const info = await sharp(join(ROOT, entry.src)).metadata();
        assert.equal(`${info.width}x${info.height}`, entry.sizes, `${entry.src} is not ${entry.sizes}`);
        assert.equal(`image/${info.format === 'jpeg' ? 'jpeg' : info.format}`, entry.type, `${entry.src} has the wrong type`);
    };
    for (const icon of manifest.icons) await sized(icon);
    assert.ok(manifest.icons.some(icon => icon.purpose === 'any' && icon.sizes === '192x192'), 'no 192px "any" icon');
    assert.ok(manifest.icons.some(icon => icon.purpose === 'any' && icon.sizes === '512x512'), 'no 512px "any" icon');
    assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable'), 'no maskable icon');
    // The rich install sheet needs both form factors, and each group the same aspect ratio.
    for (const factor of ['wide', 'narrow']) {
        const shots = manifest.screenshots.filter(shot => shot.form_factor === factor);
        assert.ok(shots.length >= 1, `no ${factor} screenshot`);
        assert.equal(new Set(shots.map(shot => shot.sizes)).size, 1, `${factor} screenshots differ in size`);
        for (const shot of shots) { await sized(shot); assert.ok(shot.label, `${shot.src} has no label`); }
    }
    // iOS ignores the manifest icons: it wants a 180px apple-touch-icon and a title.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="icons\/icon-180\.png\?v=[^"]+">/);
    assert.match(html, /<meta name="apple-mobile-web-app-title" content="NOCTURNE">/);
    assert.match(html, /<meta name="theme-color" content="#030308">/);
    await sized({ src: 'icons/icon-180.png', sizes: '180x180', type: 'image/png' });
    // The manifest has a stable name, so it must revalidate and be served as the manifest media type.
    const headers = readFileSync(join(ROOT, '_headers'), 'utf8');
    assert.match(headers, /\/manifest\.json\s+Content-Type: application\/manifest\+json\s+Cache-Control: no-cache/);
    const serve = readFileSync(join(ROOT, 'scripts/serve.mjs'), 'utf8');
    assert.match(serve, /application\/manifest\+json/);
    assert.match(serve, /isPwaMetadata/);
    // The install prompt is offered from the About panel, never forced, and torn down with the UI.
    const ui = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    assert.ok(/addEventListener\('beforeinstallprompt'/.test(ui) && /addEventListener\('appinstalled'/.test(ui));
    assert.match(html, /<div class="install-app" id="installApp" hidden>/);
});


// ---------------------------------------------------------------------------
// Bar and entrance
// ---------------------------------------------------------------------------

test('every bar bottle style is a closed, outward-facing lathe sampled inside its atlas cell', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/barProps.js');
    const { BarProps } = window;
    assert.equal(Object.keys(BarProps.STYLES).length, 12);
    for (const style of Object.keys(BarProps.STYLES)) {
        const g = BarProps.bottleGeometry(style);
        const vertices = g.positions.length / 3;
        assert.equal(g.normals.length, g.positions.length);
        assert.equal(g.uvs.length / 2, vertices);
        assert.equal(g.colors.length / 4, vertices);
        assert.ok(g.positions.every(Number.isFinite) && g.normals.every(Number.isFinite), `${style} has non-finite data`);
        assert.ok(g.uvs.every(value => value >= 0 && value <= 1), `${style} samples outside the atlas`);
        assert.ok(Math.max(...g.indices) < vertices && g.indices.length % 3 === 0);
        const ys = g.positions.filter((_, index) => index % 3 === 1);
        assert.ok(Math.min(...ys) >= -1e-9, `${style} reaches below its base`);
        assert.ok(Math.max(...ys) > 0.2 && Math.max(...ys) < 0.34, `${style} is not bottle sized (${Math.max(...ys)})`);

        // The winding must agree with Babylon's own face normals, or back-face culling would hide the glass.
        const derived = new Array(g.positions.length).fill(0);
        BABYLON.VertexData.ComputeNormals(g.positions, g.indices, derived);
        let agree = 0, counted = 0;
        for (let i = 0; i < derived.length; i += 3) {
            const own = Math.hypot(g.normals[i], g.normals[i + 1], g.normals[i + 2]);
            const theirs = Math.hypot(derived[i], derived[i + 1], derived[i + 2]);
            if (own < 0.5 || theirs < 0.5) continue;
            counted++;
            if (g.normals[i] * derived[i] + g.normals[i + 1] * derived[i + 1] + g.normals[i + 2] * derived[i + 2] > 0) agree++;
        }
        assert.ok(counted > vertices * 0.8 && agree / counted > 0.97, `${style} faces inward (${agree}/${counted})`);
    }
});

test('shelves are stocked deterministically, inside their span, without overlaps, below the next board', () => {
    const { window } = loadClassic('js/barProps.js');
    const layout = loadClassic('js/venueDressing.js').window.VenueLayout.bar;
    const { BarProps } = window;
    const spacing = layout.backBar.shelves[1] - layout.backBar.shelves[0];
    const tallest = Math.max(...Object.values(BarProps.STYLES).map(style => style.capTop));
    assert.ok(tallest < spacing - 0.05, `a ${tallest} m bottle does not fit a ${spacing} m shelf bay`);

    const shelf = { x: 12.06, y: 1.44, z0: -13.55, z1: -6.25, styles: ['vodka', 'gin', 'whisky', 'champagne'], yaw: -Math.PI / 2, seed: 7,
        avoid: [{ z: -9.9, half: 0.03 }, { z: -12.0, half: 0.03 }] };
    const first = BarProps.stockShelf(shelf);
    assert.deepEqual(BarProps.stockShelf(shelf), first, 'the shelf must look the same on every load');
    assert.ok(first.length >= 12, 'a back-bar shelf needs a stocked look');
    for (const bottle of first) {
        const radius = BarProps.STYLES[bottle.style].r;
        assert.ok(bottle.z - radius >= shelf.z0 - 1e-9 && bottle.z + radius <= shelf.z1 + 1e-9, 'a bottle overhangs the shelf');
        for (const zone of shelf.avoid) {
            assert.ok(bottle.z + radius <= zone.z - zone.half + 1e-9 || bottle.z - radius >= zone.z + zone.half - 1e-9,
                `a bottle stands across the upright at ${zone.z}`);
        }
    }
    for (let i = 1; i < first.length; i++) {
        const gap = first[i].z - first[i - 1].z - BarProps.STYLES[first[i].style].r - BarProps.STYLES[first[i - 1].style].r;
        assert.ok(gap > -1e-6, `bottles ${i - 1} and ${i} intersect`);
    }
    const merged = BarProps.mergePlacements(first);
    const expected = first.reduce((sum, bottle) => sum + BarProps.bottleGeometry(bottle.style).positions.length / 3, 0);
    assert.equal(merged.positions.length / 3, expected);
});

test('the bar layout leaves room for guests, stools and the bartender', () => {
    const BABYLON = makeBabylonStub();
    const layout = loadClassic('js/venueDressing.js').window.VenueLayout.bar;
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const { counter, backBar, stoolX, stoolZ, bartender } = layout;
    assert.ok(bartender.x > counter.xBack + 0.3 && bartender.x < backBar.xFront - 0.2, 'the bartender must stand between counter and back bar');
    assert.ok(bartender.z > counter.z0 && bartender.z < counter.z1, 'the bartender must be behind the counter, not beside it');
    assert.ok(stoolZ.every(z => z > counter.z0 && z < counter.z1) && stoolX < counter.xFront - 0.3, 'stools stand in front of the counter');
    for (let i = 1; i < stoolZ.length; i++) assert.ok(stoolZ[i] - stoolZ[i - 1] >= 1.0, 'stools are too close together to sit at');
    // Counter, stools and back bar end well inside the right wall's pillars at z -5 and -15.
    assert.ok(counter.z1 < -5.8 && backBar.z0 > -14.5);

    const slots = window.VRClubAudioCrowd.prototype._guestSlots.call({});
    for (const slot of slots) {
        const inFootprint = slot.x > stoolX - 0.7 && slot.z > backBar.z0 - 0.5 && slot.z < backBar.z1 + 0.5;
        if (slot.barPatron) {
            assert.ok(inFootprint && Math.abs(slot.x - stoolX) < 0.2 && stoolZ.includes(slot.z),
                `the seated bar patron at ${slot.x}, ${slot.z} misses a stool`);
        } else {
            assert.ok(!inFootprint, `a guest at ${slot.x}, ${slot.z} stands in the bar`);
        }
    }
    const lounge = loadClassic('js/venueDressing.js').window.VenueLayout.lounge;
    // Against the front wall (inner face z -0.25), centred between the doorway and the bar-side wall.
    const entranceEdge = 2;
    const barWall = 12.25;
    assert.ok(lounge.z + lounge.depth / 2 <= -0.25, 'the couch must not pass through the front wall');
    assert.ok(lounge.x - lounge.width / 2 > entranceEdge + 1.5,
        'the couch must leave a generous path beside the entrance');
    assert.ok(lounge.x + lounge.width / 2 < barWall - 1.5,
        'the couch must leave a generous path beside the bar wall');
    assert.ok(Math.abs(lounge.x - (entranceEdge + barWall) / 2) < 0.1,
        'the couch must be centred between the entrance and bar wall');
    assert.ok(lounge.z - lounge.depth / 2 > -1.3, 'the couch must stay against the entrance wall');
    assert.equal(lounge.seats.length, 2, 'the sofa must expose exactly its two cushions');
    assert.ok(lounge.seats[1] - lounge.seats[0] >= 0.7, 'the two couch seats overlap');
    assert.ok(lounge.seats.every(offset => Math.abs(offset) < lounge.width / 2 - 0.4),
        'a seat anchor drifted onto an arm rest');
    const ModelLoaderSource = readFileSync(join(ROOT, 'js/modelLoader.js'), 'utf8');
    const couch = /lounge_couch: \{[\s\S]*?placement: \{([^}]*)\}/.exec(ModelLoaderSource)[1];
    assert.match(couch, new RegExp(`fitSize: ${lounge.width}\\b`));
    assert.match(couch, new RegExp(`centerX: ${lounge.x}\\b`));
    assert.match(couch, new RegExp(`centerZ: ${lounge.z}\\b`));
});

// ---------------------------------------------------------------------------
// Mezzanine
// ---------------------------------------------------------------------------

test('XR head height preserves low valid poses, ignores missing poses and resets between sessions', () => {
    const warnings = [];
    const { window } = loadClassic('js/mezzanine.js', { log: { warn: (...args) => warnings.push(args) } });
    const observable = () => {
        const observers = [];
        return {
            add(fn, _mask, first) { if (first) observers.unshift(fn); else observers.push(fn); return fn; },
            remove(fn) { const i = observers.indexOf(fn); if (i >= 0) observers.splice(i, 1); },
            notify(value) { for (const fn of observers) fn(value); }
        };
    };
    const manager = { onXRFrameObservable: observable(), onXRSessionInit: observable(), baseReferenceSpace: {}, referenceSpace: {}, worldScalingFactor: 1 };
    const club = Object.assign(Object.create(window.Mezzanine), { vrHelper: { baseExperience: { sessionManager: manager } } });
    let sampledBeforeCamera = null;
    manager.onXRFrameObservable.add(() => { sampledBeforeCamera = club._xrEyeHeight; });
    assert.equal(club._xrHeadHeight(), null, 'no invented standing height before the first pose');
    const camera = { position: { x: 0, y: 0.25, z: -12 } };
    club._updateVRWalkSurface(camera);
    assert.equal(camera.position.y, 0.25);
    for (const height of [1.6, 0.9, 0.31, 0.30, 0.29, 0.25, 0, 0.25, 1.6]) {
        manager.onXRFrameObservable.notify({ getViewerPose: () => ({ transform: { position: { y: height } } }) });
        assert.equal(sampledBeforeCamera, height, 'the camera must not consume a previous-frame height');
        camera.position.y = height;
        club._updateVRWalkSurface(camera);
        assert.equal(club._xrHeadHeight(), height);
        assert.equal(camera.position.y, height, 'crouching must not move the virtual floor');
        assert.equal(club._walkLevel, 0);
    }
    manager.onXRFrameObservable.notify({ getViewerPose: () => null });
    assert.equal(club._xrHeadHeight(), 1.6);
    manager.onXRFrameObservable.notify({ getViewerPose: () => ({ transform: { position: { y: NaN } } }) });
    assert.equal(club._xrHeadHeight(), 1.6);
    assert.equal(warnings.length, 1, 'invalid tracking must be reported');
    manager.onXRSessionInit.notify();
    assert.equal(club._xrHeadHeight(), null, 'a new session must not reuse old height calibration');
    manager.worldScalingFactor = 2;
    manager.onXRFrameObservable.notify({ getViewerPose: () => ({ transform: { position: { y: 0.25 } } }) });
    camera.position = { x: -11, y: 3.5, z: -15 };
    club._updateVRWalkSurface(camera);
    assert.equal(camera.position.y, 3.5, 'low tracked height on the balcony stays on the deck');
    assert.equal(club._walkLevel, 3);
    manager.worldScalingFactor = 1;
    for (const virtualOffset of [0.25, 0.5, 2.8, 3, -0.25]) {
        manager.onXRFrameObservable.notify({
            getViewerPose: space => ({ transform: { position: {
                y: space === manager.baseReferenceSpace ? 1.55 : 1.55 + virtualOffset
            } } })
        });
        assert.equal(club._xrHeadHeight(), 1.55, 'virtual floor, teleport and recenter offsets must not alter measured eye height');
    }
});

test('in VR the headset stands on the balcony, climbs its stair, steps off its edge and keeps the DJ riser', () => {
    const { window } = loadClassic('js/mezzanine.js');
    const follow = window.Mezzanine._updateVRWalkSurface;
    const D = window.MezzanineLayout.deck, S = window.MezzanineLayout.stairs;
    const eye = 1.62;
    const club = Object.assign(Object.create(window.Mezzanine), { jumpState: { active: false }, _walkLevel: 0, _xrHeadHeight: () => camera.realWorldHeight });
    const camera = {
        realWorldHeight: eye, position: { x: 0, y: eye, z: -12 },
        _deferOnly: true, _deferredUpdated: true, _deferredPositionUpdate: { y: eye }
    };
    const at = (x, z, feet) => {
        camera.position.x = x;
        camera.position.z = z;
        if (feet !== undefined) camera.position.y = feet + eye;
        camera._deferredPositionUpdate.y = camera.position.y;
        follow.call(club, camera);
        assert.equal(camera._deferredPositionUpdate.y, camera.position.y, 'the queued XR step must not undo the surface correction');
        return +(camera.position.y - eye).toFixed(3);
    };

    // A teleport lands the feet on the deck: they stay there, and the body is told.
    assert.equal(at(-10.9, -14.7, D.top), D.top);
    assert.equal(club._walkLevel, D.top);
    // Room-scale or smooth walking off the open edge drops the headset to the floor, falling rather than snapping.
    const firstFallFrame = at(-8.5, -14.7);
    assert.ok(firstFallFrame < D.top && firstFallFrame > 0, `stepping off the deck snapped to ${firstFallFrame}`);
    let fallFrames = 1;
    while (at(-8.5, -14.7) > 0 && fallFrames < 400) fallFrames++;
    assert.equal(at(-8.5, -14.7), 0);
    assert.ok(fallFrames > 20 && fallFrames < 80, `a 3 m fall took ${fallFrames} frames at 60 Hz`);
    // Walking up the stair from the floor carries the headset tread by tread onto the deck.
    const mid = (S.x0 + S.x1) / 2;
    at(mid, S.zBottom + 0.5, 0);
    let feet = 0;
    for (let z = S.zBottom; z >= S.zTop - 0.6; z -= 0.05) {
        const next = at(mid, z);
        assert.ok(next >= feet - 1e-9 && next - feet < 0.2, `the stair jumped from ${feet} to ${next} at z ${z.toFixed(2)}`);
        feet = next;
    }
    assert.equal(feet, D.top, 'the top of the stair is the deck');
    for (let z = S.zTop; z <= S.zBottom + 0.6; z += 0.25) {
        const next = at(mid, z);
        assert.ok(next <= feet + 1e-9 && feet - next < 0.3, `the descent jumped from ${feet} to ${next}`);
        feet = next;
    }
    assert.equal(feet, 0, 'the descent reaches the floor without hovering');
    // Under the deck is the floor, whatever is overhead.
    assert.equal(at(-11, -15, 0), 0);
    // Crouching lowers the eye and the tracked height together: the feet, and the surface, stay put.
    camera.realWorldHeight = 0.9;
    camera.position.y = 0.9;
    at(0, -12);
    assert.equal(camera.position.y, 0.9);
    camera.realWorldHeight = eye;
    // The DJ Booth destination stands the headset on the 0.5 m riser; it stays there.
    assert.equal(at(0, -19.4, 0.5), 0.5);
    // Walking up to the stage from the floor steps onto it, from the front and from either flank, in a quick eased climb:
    // it used to count only for a walker already near its top, so a headset walked into the stage at floor level.
    for (const [x, z] of [[0, -16.1], [-2.9, -17], [2.9, -17], [0, -19.9]]) {
        club.jumpState.active = false;
        at(x < 0 ? -8 : 8, -12, 0);
        camera.position.x = x; camera.position.z = z;
        let feetNow = 0, frames = 0;
        camera.position.y = eye;
        camera._deferredPositionUpdate.y = camera.position.y;
        let last = 0;
        while (feetNow < 0.5 && frames < 60) {
            feetNow = at(x, z);
            assert.ok(feetNow - last <= 3 * 0.017 + 1e-3, `the climb at (${x}, ${z}) jumped ${feetNow - last}`);
            last = feetNow; frames++;
        }
        assert.equal(feetNow, 0.5, `(${x}, ${z}) did not reach the stage`);
        assert.ok(frames > 4, `the climb took ${frames} frames`);
        assert.equal(club._walkLevel, 0.5);
    }
    // Walking off the front edge falls to the floor under gravity, not through it and not by teleport.
    at(0, -16.1, 0.5);
    const off = at(0, -15.8);
    assert.ok(off < 0.5 && off >= 0, `stepping off the stage snapped to ${off}`);
    let down = 1;
    while (at(0, -15.8) > 0 && down < 100) down++;
    assert.equal(at(0, -15.8), 0);
    // In flight, the jump owns the height.
    club.jumpState.active = true;
    camera.position.y = 2.6;
    at(0, -12);
    assert.equal(camera.position.y, 2.6);
    club.jumpState.active = false;
    // Smooth locomotion aimed upward walks level, at the same speed; a hitch never takes more than 25 cm at once.
    const shape = window.Mezzanine._shapeVRStep;
    const level = { x: 0, y: 0.06, z: -0.08 };
    shape(level);
    assert.equal(level.y, 0);
    assert.ok(Math.abs(Math.hypot(level.x, level.z) - 0.1) < 1e-9);
    const hitch = { x: 3, y: 0, z: -4 };
    shape(hitch);
    assert.ok(Math.abs(Math.hypot(hitch.x, hitch.z) - 0.25) < 1e-9);
    // The guard wraps the camera's own step once, and collisions can no longer lift the walker.
    const stepper = {
        position: { y: 1.6 }, cameraDirection: { x: 0, y: 0.3, z: -0.4 },
        _deferOnly: true, _deferredUpdated: true, _deferredPositionUpdate: { y: 1.6 },
        _updatePosition() {
            this.position.y += 2;
            this._deferredPositionUpdate.y += 2;
            this.moved = { ...this.cameraDirection };
        }
    };
    const vrClub = Object.assign(Object.create(window.Mezzanine), { isInVRMode: true });
    vrClub._guardVRCameraSteps(stepper);
    const wrapped = stepper._updatePosition;
    vrClub._guardVRCameraSteps(stepper);
    assert.equal(stepper._updatePosition, wrapped, 'wrapped twice');
    stepper._updatePosition();
    assert.equal(stepper.position.y, 1.6);
    assert.equal(stepper._deferredPositionUpdate.y, 1.6);
    assert.equal(stepper.moved.y, 0);
});

test('real Babylon deferred collisions allow XR stair entry and descent while keeping the rail solid', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/mezzanine.js');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    scene.collisionsEnabled = true;
    try {
        const box = (name, width, height, depth, x, y, z, group = -1) => {
            const mesh = BABYLON.MeshBuilder.CreateBox(name, { width, height, depth }, scene);
            mesh.position.set(x, y, z);
            mesh.checkCollisions = true;
            mesh.collisionGroup = group;
            mesh.computeWorldMatrix(true);
            return mesh;
        };
        const { deck: D, stairs: S } = window.MezzanineLayout;
        const midX = (S.x0 + S.x1) / 2;
        const tread = (S.zBottom - S.zTop) / (S.steps - 1), riser = D.top / S.steps;
        box('floor', 30, 0.1, 40, 0, -0.05, -10);
        for (let i = 1; i < S.steps; i++) {
            box(`tread${i}`, S.x1 - S.x0, 0.05, tread, midX, i * riser - 0.025, S.zBottom - (i - 0.5) * tread, 2);
        }
        const deck = box('deck', D.x1 - D.x0, D.thickness, D.z1 - D.z0,
            (D.x0 + D.x1) / 2, D.top - D.thickness / 2, (D.z0 + D.z1) / 2, 2);
        box('rail', 0.05, 1.08, D.z1 - D.z0, D.x1 - 0.04, D.top + 0.54, (D.z0 + D.z1) / 2);
        const camera = new BABYLON.FreeCamera('xr', new BABYLON.Vector3(midX, 1.6, S.zBottom + 0.6), scene);
        camera.ellipsoid.set(0.3, 0.8, 0.3);
        camera.checkCollisions = true;
        camera.collisionMask = ~deck.collisionGroup;
        camera._deferOnly = true;
        const club = Object.assign(Object.create(window.Mezzanine), {
            isInVRMode: true, _xrHeadHeight: () => 1.6, engine: { getDeltaTime: () => 100 }
        });
        club._guardVRCameraSteps(camera);
        const step = (x, z) => {
            if (camera._deferredUpdated) camera.position.copyFrom(camera._deferredPositionUpdate);
            camera._deferredUpdated = false;
            camera._deferredPositionUpdate.copyFrom(camera.position);
            camera.cameraDirection.set(x, 0, z);
            camera._updatePosition();
            club._updateVRWalkSurface(camera);
        };
        for (let i = 0; i < 60 && camera.position.z > -12.5; i++) step(0, -0.25);
        assert.equal(club._walkLevel, 3, `stuck entering the stair at z=${camera.position.z}`);
        assert.ok(Math.abs(camera.position.y - 4.6) < 0.02);
        for (let i = 0; i < 60 && camera.position.z < -5.4; i++) step(0, 0.25);
        assert.equal(club._walkLevel, 0);
        assert.ok(Math.abs(camera.position.y - 1.6) < 0.02);
        camera.position.set(-10.9, 4.6, -14.7);
        camera._deferredUpdated = false;
        for (let i = 0; i < 20; i++) step(0.25, 0);
        assert.ok(camera.position.x < D.x1, 'excluding treads must not exclude the railing');
        assert.equal(club._walkLevel, 3);
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('LED backing blocks walking and recovers tracked or queued poses behind the wall before the stage drops away', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/mezzanine.js');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    scene.collisionsEnabled = true;
    try {
        const wall = BABYLON.MeshBuilder.CreateBox('ledWallCollider', { width: 25.6, height: 10, depth: 0.3 }, scene);
        wall.position.set(0, 5.05, -20.15);
        wall.checkCollisions = true;
        wall.isVisible = false;
        wall.freezeWorldMatrix();
        const camera = new BABYLON.FreeCamera('xrWall', new BABYLON.Vector3(0, 2.1, -19.5), scene);
        camera.checkCollisions = true;
        camera._deferOnly = false;
        const club = Object.assign(Object.create(window.Mezzanine), {
            isInVRMode: true, _ledWallCollider: wall, _xrHeadHeight: () => 1.6,
            engine: { getDeltaTime: () => 100 }, _walkLevel: 0.5
        });
        club._guardVRCameraSteps(camera);
        for (let i = 0; i < 20; i++) {
            camera.cameraDirection.set(0, 0, -0.2);
            camera._updatePosition();
            club._updateVRWalkSurface(camera);
        }
        assert.ok(camera.position.z >= -19.75, 'ordinary locomotion penetrated the backing');
        // Physical XR poses and reference-space resets do not pass through FreeCamera's collision solver.
        camera.position.set(0, 2.1, -20.6);
        camera._deferOnly = true;
        camera._deferredUpdated = true;
        camera._deferredPositionUpdate.set(0, 2.1, -20.7);
        club._updateVRWalkSurface(camera);
        assert.ok(camera.position.z >= -19.75, 'tracked pose remained trapped behind the wall');
        assert.ok(camera._deferredPositionUpdate.z >= -19.75, 'queued locomotion will undo wall recovery');
        assert.equal(club._walkLevel, 0.5, 'recovery must happen before falling off the back of the stage');
        assert.equal(camera.position.y, 2.1);
        for (const x of [-12.5, -3, 0, 3, 12.5]) {
            camera.position.set(x, 3, -20.8);
            club.jumpState = { active: true };
            club._updateVRWalkSurface(camera);
            assert.ok(camera.position.z >= -19.75, `jump escaped the wall at x=${x}`);
        }
        club.isInVRMode = false;
        club.camera = camera;
        club.jumpState = null;
        camera.position.set(0, 2.2, -20.8);
        club._updateWalkSurface();
        assert.ok(camera.position.z >= -19.75, 'desktop recovery left the camera behind the wall');
        assert.equal(club._walkLevel, 0.5);
        camera.position.set(-16, 1.7, -3);
        club._updateWalkSurface();
        assert.equal(camera.position.x, -16, 'rear-wall guard interfered with the restroom');
        assert.equal(camera.position.z, -3);
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('the XR collider is a torso: the floor never blocks a short or seated headset, walls and rails still do', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/mezzanine.js');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    scene.collisionsEnabled = true;
    try {
        const box = (name, width, height, depth, x, y, z) => {
            const mesh = BABYLON.MeshBuilder.CreateBox(name, { width, height, depth }, scene);
            mesh.position.set(x, y, z);
            mesh.checkCollisions = true;
            mesh.computeWorldMatrix(true);
            return mesh;
        };
        // A floor made of tiles, as a real mesh has seams, a wall, and a knee-high bench that must still stop a walker.
        for (let x = -10; x < 10; x += 5) for (let z = -30; z < 0; z += 5) box(`tile${x}_${z}`, 5, 0.1, 5, x + 2.5, -0.05, z + 2.5);
        box('wall', 30, 6, 0.5, 0, 3, -20.25);
        box('bench', 1, 0.9, 1, 3, 0.45, -8);
        for (const eye of [0.9, 1.2, 1.5, 1.6, 1.7, 1.85]) {
            const camera = new BABYLON.FreeCamera(`xr${eye}`, new BABYLON.Vector3(0, eye, -2), scene);
            camera.checkCollisions = true;
            camera._deferOnly = false;
            const club = Object.assign(Object.create(window.Mezzanine), { isInVRMode: true, _xrHeadHeight: () => eye });
            club._guardVRCameraSteps(camera);
            const walk = (x, z, steps) => {
                for (let i = 0; i < steps; i++) { camera.cameraDirection.set(x, 0, z); camera._updatePosition(); }
            };
            walk(0, -0.1, 40);
            assert.ok(camera.position.z < -5.9, `a ${eye} m headset was stopped at z=${camera.position.z.toFixed(2)} on an open floor`);
            walk(0.1, 0, 20);
            assert.ok(camera.position.x > 1.9, `a ${eye} m headset could not walk sideways (x=${camera.position.x.toFixed(2)})`);
            assert.ok(Math.abs(camera.position.y - eye) < 1e-6, 'a collision lifted the walker');
            walk(0, -0.1, 160);
            assert.ok(camera.position.z > -20.0, `a ${eye} m headset walked into the wall (z=${camera.position.z.toFixed(2)})`);
            // The bench is 0.9 m high: knees and waist, so it blocks at every height.
            camera.position.set(3, eye, -4);
            walk(0, -0.1, 40);
            assert.ok(camera.position.z > -7.3, `a ${eye} m headset walked through the bench (z=${camera.position.z.toFixed(2)})`);
            // The collider hangs between 0.3 m and 1.3 m above the feet, and never above the eye.
            const bottom = camera.position.y - camera.ellipsoid.y + camera.ellipsoidOffset.y - camera.ellipsoid.y;
            const top = bottom + 2 * camera.ellipsoid.y;
            assert.ok(Math.abs(bottom - (camera.position.y - eye + 0.3)) < 1e-6, `bottom ${bottom} for eye ${eye}`);
            assert.ok(top <= camera.position.y + 1e-6 && top <= 1.3 + 1e-6, `top ${top} for eye ${eye}`);
        }
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('a crowd member hidden by the quality tier takes its occupant collider with it', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const proto = window.VRClubAudioCrowd.prototype;
    const member = name => {
        const state = { rootEnabled: true, colliderEnabled: true };
        return {
            name, state, animations: [],
            root: { setEnabled: value => { state.rootEnabled = value; } },
            collider: { setEnabled: value => { state.colliderEnabled = value; } }
        };
    };
    const npcs = [member('dancer0'), member('dancer1'), member('dancer2'), member('guest0'), member('guest1'), member('bartender')];
    const club = {
        npcAvatars: npcs,
        tierSettings: { crowdSize: 2, guestSize: 1 },
        _spawnCrowdTo() {}, _spawnGuestsTo() {}, _refreshContactShadows() {}, _topUpCrowdSources() {},
        isPeopleVisible: proto.isPeopleVisible
    };
    proto._applyCrowdSize.call(club);
    const visible = npcs.filter(npc => npc.state.rootEnabled).map(npc => npc.name);
    const solid = npcs.filter(npc => npc.state.colliderEnabled).map(npc => npc.name);
    assert.deepEqual(visible.sort(), ['bartender', 'dancer0', 'dancer1', 'guest0']);
    assert.deepEqual(solid.sort(), ['bartender', 'dancer0', 'dancer1', 'guest0'], 'an invisible dancer is still solid');
    club.tierSettings = { crowdSize: 3, guestSize: 2 };
    proto._applyCrowdSize.call(club);
    assert.ok(npcs.every(npc => npc.state.colliderEnabled && npc.state.rootEnabled), 'a returning dancer is not solid again');
});

test('a group of people can be sent home, and stays away across a tier change and a reload', () => {
    const store = new Map();
    const localStorage = {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: key => store.delete(key)
    };
    const VRClubCore = loadClassic('js/club/01-core.js', { localStorage }).window.VRClubCore;
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {}, VRClubCore, localStorage });
    const proto = window.VRClubAudioCrowd.prototype;

    const member = name => {
        const state = { root: true, collider: true };
        return {
            name, state, animations: [],
            root: { setEnabled: value => { state.root = value; }, isEnabled: () => state.root },
            collider: { setEnabled: value => { state.collider = value; } }
        };
    };
    const npcs = [member('dancer0'), member('dancer1'), member('guest0'), member('bartender'),
        member('bouncer'), member('queue0'), member('djPerformer')];
    const here = () => npcs.filter(npc => npc.state.root).map(npc => npc.name).sort();
    const club = Object.assign(Object.create(proto), {
        npcAvatars: npcs,
        tierSettings: { crowdSize: 2, guestSize: 1, queueSize: 1 },
        peopleVisibility: VRClubCore.resolvePeopleVisibility(),
        _crowdSlots: [{ src: 2 }, { src: 3 }],
        _spawnCrowdTo() {}, _spawnGuestsTo() {}, _refreshContactShadows() {}, _topUpCrowdSources() {}
    });
    // No _applyStreetPeople on the stub: the pavement is exercised through _showStreetPeople below.

    club._applyCrowdSize();
    club._applyDJVisibility();
    assert.deepEqual(here(), ['bartender', 'bouncer', 'dancer0', 'dancer1', 'djPerformer', 'guest0', 'queue0'],
        'a new visitor gets the full club');

    // One group at a time.
    assert.equal(club.togglePeopleVisible('dancers'), false);
    assert.deepEqual(here(), ['bartender', 'bouncer', 'djPerformer', 'guest0', 'queue0']);
    assert.equal(store.get('vrclub.hiddenPeople'), 'dancers');
    assert.ok(npcs.filter(npc => npc.name.startsWith('dancer')).every(npc => !npc.state.collider),
        'a dancer who is not there must not leave an invisible wall behind');

    // A quality-tier change must not bring a group back (it is _applyCrowdSize that reads the preference).
    club.tierSettings = { crowdSize: 14, guestSize: 8, queueSize: 8 };
    club._applyCrowdSize();
    assert.deepEqual(here(), ['bartender', 'bouncer', 'djPerformer', 'guest0', 'queue0'], 'a tier change refilled the floor');

    // In combination: the bystanders are the side guests, the bartender and the people outside.
    club.setPeopleVisible('bystanders', false);
    club._showStreetPeople(true);
    assert.deepEqual(here(), ['djPerformer']);
    assert.equal(store.get('vrclub.hiddenPeople'), 'dancers,bystanders');

    // ...and the DJ.
    club.setPeopleVisible('dj', false);
    assert.deepEqual(here(), [], 'the club can be emptied completely');
    assert.equal(store.get('vrclub.hiddenPeople'), 'dancers,bystanders,dj');
    assert.deepEqual(Object.assign({}, VRClubCore.resolvePeopleVisibility(localStorage)),
        { dancers: false, bystanders: false, dj: false },
        'the choice is what a reload reads back');

    // A group nobody can see is never downloaded either.
    assert.deepEqual([...club._requiredCrowdSources()], [0, 1], 'only the player\'s own body is still needed');

    // Everyone back in one press.
    assert.equal(club.togglePeopleVisible('all'), true);
    club._showStreetPeople(true);
    assert.deepEqual(here(), ['bartender', 'bouncer', 'dancer0', 'dancer1', 'djPerformer', 'guest0', 'queue0']);
    assert.equal(store.has('vrclub.hiddenPeople'), false, 'a full club stores nothing');
    assert.deepEqual(Object.assign({}, VRClubCore.resolvePeopleVisibility(localStorage)),
        { dancers: true, bystanders: true, dj: true });
});

test('the walking-surface follow climbs the stair and the deck but never snaps walkers off the floor', () => {
    const M = loadClassic('js/mezzanine.js').window.MezzanineLayout;
    const S = M.stairs, D = M.deck;
    const mid = (S.x0 + S.x1) / 2;

    // Climbing in small steps from the bottom lands exactly on the deck, level at every step.
    let level = 0;
    const heights = [];
    for (let z = S.zBottom; z >= S.zTop - 0.5; z -= 0.05) {
        const next = M.walkLevel(mid, z, level);
        assert.ok(Math.abs(next - level) < 0.1, `a ${Math.abs(next - level)} m jump at z=${z.toFixed(2)}`);
        level = next;
        heights.push(level);
    }
    assert.equal(level, D.top);
    assert.ok(heights.every((value, index) => index === 0 || value >= heights[index - 1] - 1e-9), 'the climb must be monotonic');
    // Back down the other way.
    for (let z = S.zTop; z <= S.zBottom + 0.5; z += 0.05) level = M.walkLevel(mid, Math.min(z, S.zBottom), level);
    assert.equal(level, 0);

    // Walking beneath the deck or the stair stays on the floor: the candidate surface is more than a step away.
    assert.equal(M.walkLevel(-11, -15, 0), 0);
    assert.equal(M.walkLevel(mid, -9.5, 0), 0);
    assert.equal(M.walkLevel(mid, S.zBottom, 0), 0);
    // Standing on the deck, then stepping off its edge, drops to the floor.
    assert.equal(M.walkLevel(-11, -15, D.top), D.top);
    assert.equal(M.walkLevel(-8, -15, D.top), 0);
});

test('mezzanine beams point from one end to the other and the stair rises to the deck', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    // The same call the mezzanine's beam() makes: a box of the segment's length, centred, aimed with lookAt.
    for (const [from, to] of [[[0, 0.2, -6], [0, 3, -10.4]], [[-9.5, 0.2, -18.8], [-9.5, 2.6, -14.7]], [[-9.5, 4, -19], [-9.5, 4, -10.4]], [[-12, 1, -5], [-10, 2, -9]]]) {
        const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
        const mesh = BABYLON.MeshBuilder.CreateBox('beam', { width: 0.05, height: 0.05, depth: length }, scene);
        mesh.position.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2);
        mesh.lookAt(new BABYLON.Vector3(...to));
        const world = mesh.computeWorldMatrix(true);
        const a = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 0, -length / 2), world);
        const z = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 0, length / 2), world);
        assert.ok(a.subtractFromFloats(...from).length() < 1e-4 && z.subtractFromFloats(...to).length() < 1e-4, `a beam does not run from ${from} to ${to}`);
    }
    scene.dispose();
    const M = loadClassic('js/mezzanine.js').window.MezzanineLayout;
    const run = M.stairs.zBottom - M.stairs.zTop;
    const riser = M.deck.top / M.stairs.steps;
    const tread = run / (M.stairs.steps - 1);
    assert.ok(riser >= 0.15 && riser <= 0.2 && tread >= 0.25 && tread <= 0.32, `the stair is not comfortable (${riser} / ${tread})`);
    assert.ok(2 * riser + tread >= 0.6 && 2 * riser + tread <= 0.66, 'the 2R+T rule of thumb fails');
    assert.ok(M.stairs.x1 - M.stairs.x0 >= 1.2, 'the stair is too narrow to pass a rail with the camera ellipsoid');
});

test('guests and the dance-floor crowd stay out of the mezzanine and its stair', () => {
    const BABYLON = makeBabylonStub();
    const M = loadClassic('js/mezzanine.js').window.MezzanineLayout;
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const slots = window.VRClubAudioCrowd.prototype._guestSlots.call({});
    const clear = 0.8;
    let onDeck = 0;
    for (const slot of slots) {
        const underOrBeside = slot.x < M.deck.x1 + clear && slot.z < M.stairs.zBottom + clear && slot.z > M.deck.z0 - clear;
        if (slot.y) {
            onDeck++;
            assert.equal(slot.y, M.deck.top);
            assert.ok(slot.x > M.deck.x0 + 0.4 && slot.x < M.deck.x1 - 0.3 && slot.z > M.deck.z0 + 0.4 && slot.z < M.deck.z1 - 0.4, 'the deck guest must stand on the deck');
        } else {
            assert.ok(!underOrBeside, `a floor guest at ${slot.x}, ${slot.z} stands in the mezzanine's footprint`);
        }
    }
    assert.equal(onDeck, 1);
    // The deck guest belongs to the high tier, not the balanced one.
    const index = slots.findIndex(slot => slot.y);
    const tiers = [...readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8').matchAll(/guestSize:\s*(\d+)/g)].map(match => Number(match[1]));
    assert.ok(index >= tiers[2] && index < tiers[1], `the deck guest is slot ${index}; tiers ${tiers}`);
});

// ---------------------------------------------------------------------------
// Bass bins under the PA
// ---------------------------------------------------------------------------

test('a bass bin hangs from its speaker: below it, facing the way it faces, and in the same accent light', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const CLUB_POSITIONS = { paSpeakers: { left: { x: -6, y: 7.1, z: -16 }, right: { x: 6, y: 7.1, z: -16 } } };
    const { window } = loadClassic('js/modelLoader.js', {
        BABYLON, CLUB_POSITIONS, navigator: { userAgent: '' }, AbortController, IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const configs = window.ModelLoader.prototype.getModelConfigs.call({});
    for (const side of ['left', 'right']) {
        const bin = configs[`bass_bin_${side}`];
        assert.equal(bin.hangFrom, `pa_speaker_${side}`);
        assert.ok(bin.hangGap > 0.3 && bin.hangGap < 0.6, 'the chain gap must be visible but short');
        assert.equal(bin.placement.fitAxis, 'x');
        assert.ok(bin.placement.fitSize >= 1 && bin.placement.fitSize <= 1.4, 'a folded-horn bin is about 1.2 m wide');
    }
    assert.ok(Object.keys(configs).indexOf('bass_bin_left') > Object.keys(configs).indexOf('pa_speaker_right'),
        'bins are configured after the speakers they hang from');

    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    for (const [side, yaw] of [['left', Math.PI + Math.PI / 6], ['right', Math.PI - Math.PI / 6]]) {
        // A host standing in for the placed speaker: a tilted box with a known underside.
        const host = BABYLON.MeshBuilder.CreateBox('host', { width: 0.6, height: 1.45, depth: 0.6 }, scene);
        host.rotation.set(-Math.PI / 6, yaw, 0);
        host.position.set(side === 'left' ? -6 : 6, 6.4, -16);
        host.computeWorldMatrix(true);
        const bottomCentre = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, -0.725, 0), host.getWorldMatrix());
        const loader = Object.create(window.ModelLoader.prototype);
        loader.loadedModels = { [`pa_speaker_${side}`]: { rootMesh: host, placed: { bottomCentre } } };
        const resolved = loader._resolveHangPlacement(`bass_bin_${side}`, configs[`bass_bin_${side}`]);
        assert.ok(Math.abs(resolved.placement.centerX - bottomCentre.x) < 1e-9 && Math.abs(resolved.placement.centerZ - bottomCentre.z) < 1e-9,
            'the bin must hang from the speaker\'s underside, not its centre');
        assert.ok(Math.abs(resolved.placement.topY - (bottomCentre.y - configs[`bass_bin_${side}`].hangGap)) < 1e-9);
        const front = BABYLON.Vector3.TransformNormal(new BABYLON.Vector3(0, 0, -1), host.getWorldMatrix());
        assert.ok(Math.abs(Math.sin(resolved.rotation.y) - front.x / Math.hypot(front.x, front.z)) < 1e-9, 'the bin faces the way the speaker does');
        assert.equal(resolved.rotation.x, 0, 'the bin hangs level, not tilted with the speaker');
        assert.throws(() => Object.assign(Object.create(window.ModelLoader.prototype), { loadedModels: {} })._resolveHangPlacement('bass_bin_left', configs.bass_bin_left), /not loaded/);
    }
});

test('credits stay one click away and the splash names every CC BY creator', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const credits = html.match(/<details id="modelCredits">([\s\S]*?)<\/details>/);
    assert.ok(credits, '#modelCredits must be a <details> disclosure');
    assert.match(credits[1], /<summary[^>]*>[^<]*Credits/, 'the disclosure needs a visible Credits summary');
    const creators = [...credits[1].matchAll(/by <a [^>]*>([^<]+)<\/a>\s*—\s*<a [^>]*>CC BY 4\.0<\/a>/g)].map(m => m[1].trim());
    assert.ok(creators.length >= 4, `expected the CC BY creators in the credits, found ${creators.join(', ')}`);
    const splash = html.match(/<p class="splash-hint splash-credits">([\s\S]*?)<\/p>/);
    assert.ok(splash, 'the splash must carry the credits line');
    for (const creator of creators) assert.ok(splash[1].includes(creator), `${creator} is not named on the splash`);
});

test('the lounge couch GLB is optimised: one mesh, 512 px WebP maps, and its CC BY credit is in the product', () => {
    const json = readGlbJson('js/models/lounge/source/old_couch.glb');
    assert.equal(json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0), 1, 'the couch must cost one draw');
    assert.ok(json.images.length <= 3 && json.images.every(image => image.mimeType === 'image/webp'));
    const source = readFileSync(join(ROOT, 'js/modelLoader.js'), 'utf8');
    assert.match(source, /lounge_couch:\s*\{[\s\S]*?emissiveFloor:\s*0\b[\s\S]*?disableEmission:\s*true\b[\s\S]*?metallicFactor:\s*0\b[\s\S]*?matte:\s*true\b[\s\S]*?disableNormalMap:\s*true\b/,
        'the couch must be non-emissive, dielectric, fully matte and free of the tiny-scale tangent-space normal map that breaks on medium precision');
    assert.match(source, /config\.matte[\s\S]*?metallicTexture = null[\s\S]*?specularIntensity = 0/,
        'matte must remove the packed gloss map and every specular term');
    assert.match(source, /if \(config\.disableNormalMap && mesh\.material\.bumpTexture\)[\s\S]*?bumpTexture = null/,
        'disableNormalMap must actually remove the normal texture');
    assert.match(source, /if \(config\.disableEmission\)[\s\S]*?emissiveColor\.set\(0, 0, 0\)[\s\S]*?ambientColor\.set\(0, 0, 0\)/,
        'disableEmission must clear both emission and the generic ambient floor');
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /"Old Couch"[\s\S]{0,400}Oliver Triplett[\s\S]{0,300}CC BY 4\.0/, 'the credit must name title, creator and licence');
    assert.match(readFileSync(join(ROOT, 'ASSETS.md'), 'utf8'), /old_couch\.glb/);
});

test('the bass bin GLB is optimised: six draws, 512 px maps, and its credit is in the product', () => {
    const json = readGlbJson('js/models/bassbin/source/bass_bin_3.glb');
    assert.equal(json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0), 6, 'a bin must cost six draws');
    assert.equal(json.materials.length, 6);
    assert.ok(json.images.length <= 3 && json.images.every(image => image.mimeType === 'image/webp'));
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /Bass Bin 3 - Subwoofer[\s\S]{0,400}darksoundlab[\s\S]{0,300}CC BY 4\.0/, 'the CC BY credit must name title, creator and licence');
    assert.match(readFileSync(join(ROOT, 'ASSETS.md'), 'utf8'), /bass_bin_3\.glb/);
});

test('the DJ monitors and restroom fixtures are bounded vertex-coloured GLBs, preserving movable toilet parts', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /"Yamaha HS8 Studio Monitor"[\s\S]{0,400}Ivan_WSK[\s\S]{0,300}CC BY 4\.0/,
        'the Yamaha HS8 CC BY 4.0 credit must name title, creator and licence');

    for (const file of [
        'js/models/monitors/source/monitor_speaker.glb',
        'js/models/restroom/source/toilet.glb',
        'js/models/restroom/source/bathroom_sink.glb'
    ]) {
        const json = readGlbJson(file);
        assert.equal(json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0),
            file.endsWith('/toilet.glb') ? 3 : 1, `${file} has only its required body/hinge draws`);
        assert.equal(json.materials.length, 1, `${file} must use one material`);
        assert.equal((json.images || []).length, 0, `${file} should use vertex colours rather than extra textures`);
        assert.ok(json.meshes[0].primitives[0].attributes.COLOR_0 !== undefined, `${file} must carry COLOR_0 vertex colours`);
    }

    const BABYLON = require('../js/vendor/babylon.js');
    const CLUB_POSITIONS = { paSpeakers: { left: { x: -6, y: 7.1, z: -16 }, right: { x: 6, y: 7.1, z: -16 } } };
    const { window: loaderWindow } = loadClassic('js/modelLoader.js', {
        BABYLON, CLUB_POSITIONS, navigator: { userAgent: '' }, AbortController, IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const configs = loaderWindow.ModelLoader.prototype.getModelConfigs.call({});
    const { window: venueWindow } = loadClassic('js/venueDressing.js', {
        BABYLON,
        log: { info() {}, warn() {}, error() {} }
    });
    const { monitors, restroom } = venueWindow.VenueLayout;

    // Monitor speakers sit on the DJ table (y 1.42) on either side of the VJ desk, angled toward the DJ.
    assert.equal(configs.dj_monitor.placement.bottomY, monitors.tableY);
    assert.equal(configs.dj_monitor.placement.fitSize, monitors.height);
    assert.equal(configs.dj_monitor.placement.centerX, monitors.left.x);
    assert.equal(configs.dj_monitor.placement.centerZ, monitors.left.z);
    assert.equal(monitors.right.x, -monitors.left.x);
    assert.equal(monitors.right.z, monitors.left.z);

    // Restroom toilet and washbasin sit on the restroom floor inside the room's bounds.
    assert.equal(configs.restroom_toilet.placement.centerX, restroom.toiletX);
    assert.equal(configs.restroom_toilet.placement.centerZ, restroom.toiletZ[0]);
    assert.equal(configs.restroom_toilet.placement.bottomY, 0);
    assert.equal(configs.restroom_sink.placement.location ?? configs.restroom_sink.placement.bottomY, 0);
    assert.equal(configs.restroom_sink.placement.centerZ, restroom.sinkZ[0]);

    // Real Babylon geometry check for the restroom shell, partitions, doorway and acoustic muffling.
    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    const club = Object.assign({
        scene,
        modelLoadPromise: Promise.resolve(),
        materialFactory: {
            getPreset: name => new BABYLON.StandardMaterial(name, scene),
            createPBRMaterial: name => new BABYLON.StandardMaterial(name, scene),
            createStandardMaterial: name => new BABYLON.StandardMaterial(name, scene)
        },
        lightFactory: { createPointLight: (name, position) => new BABYLON.PointLight(name, position, scene) },
        textureLoader: null,
        concreteTextures: null,
        _applyWorldUVs() {}
    }, venueWindow.VenueDressing);
    club.createRestroom();

    assert.ok(club._restroomFloor, 'restroom floor must be created for teleportation');
    assert.ok(club._restroomLight, 'restroom must have its own scoped accent light');
    const walls = scene.getMeshByName('restroomWalls');
    const partitions = scene.getMeshByName('restroomPartitions');
    const mirrors = scene.getMeshByName('restroomMirrors');
    assert.ok(walls && walls.checkCollisions, 'restroom outer walls must collide');
    assert.ok(partitions && partitions.checkCollisions, 'restroom stall partitions must collide');
    assert.ok(mirrors, 'restroom mirrors must be built');
    const tiles = scene.getMeshByName('restroomWallTiles');
    assert.ok(tiles && !tiles.checkCollisions && !tiles.isPickable, 'tile finish must not replace collision/pick targets');
    const bounds = tiles.getBoundingInfo().boundingBox;
    assert.equal(bounds.minimumWorld.y, 0);
    assert.equal(bounds.maximumWorld.y, restroom.tileHeight);
    assert.equal(restroom.tileHeight, 1.5);
    assert.ok(club._restroomLight.includedOnlyMeshes.includes(tiles), 'tiles reuse the existing scoped light');
    const tileData = tiles.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    const tileNormals = tiles.getVerticesData(BABYLON.VertexBuffer.NormalKind);
    for (const surface of [tiles, walls]) {
        const normals = surface.getVerticesData(BABYLON.VertexBuffer.NormalKind);
        const frontNormals = [];
        BABYLON.VertexData.ComputeNormals(surface.getVerticesData(BABYLON.VertexBuffer.PositionKind),
            surface.getIndices(), frontNormals);
        for (let i = 0; i < normals.length; i += 3) {
            const dot = normals[i] * frontNormals[i] + normals[i + 1] * frontNormals[i + 1] + normals[i + 2] * frontNormals[i + 2];
            assert.ok(dot > 0.99, `${surface.name} faces must agree with their inward lighting normals`);
        }
    }
    for (let i = 0; i < tileData.length; i += 3) {
        if (Math.abs(tileData[i] - (restroom.wallX - 0.004)) < 1e-5) {
            assert.equal(tileNormals[i], -1, 'hall tiles face the restroom, not the club');
            assert.ok(tileData[i + 2] <= restroom.door.z0 + 1e-5 || tileData[i + 2] >= restroom.door.z1 - 1e-5,
                'tile quads leave the doorway clear');
        }
    }

    // A ray from the main hall through the doorway centre (z -3.2) enters unobstructed until the far wall (x -16).
    const doorRay = new BABYLON.Ray(new BABYLON.Vector3(-11.5, 1.2, -3.2), new BABYLON.Vector3(-1, 0, 0), 6);
    const doorHit = scene.pickWithRay(doorRay, mesh => mesh.checkCollisions && mesh.isEnabled());
    assert.ok(doorHit && doorHit.hit && Math.abs(doorHit.pickedPoint.x - restroom.farX) < 0.05,
        `expected doorway ray to reach the far restroom wall (${restroom.farX}), hit ${doorHit && doorHit.pickedPoint && doorHit.pickedPoint.x}`);

    // Acoustic enclosure is 0 on the dance floor and rises smoothly inside the restroom.
    assert.equal(restroom.enclosure(0, -12), 0);
    assert.equal(restroom.enclosure(-11.8, -3.2), 0);
    assert.ok(restroom.enclosure(-14.2, -3.2) > 0.35 && restroom.enclosure(-14.2, -3.2) < 0.65,
        'restroom interior should muffle the PA without silencing it');

    // Nearfield monitor panners sit at the Yamaha HS8 positions, aimed inward toward the DJ, and fade in only in the booth.
    const { club: audioClub } = createAudioHarness();
    audioClub._connectAudioSourceOnce();
    assert.ok(audioClub.monitorPannerLeft && audioClub.monitorPannerRight && audioClub.monitorGain,
        'the audio graph must include nearfield HRTF panners for the left and right DJ monitors');
    assert.equal(audioClub.monitorPannerLeft.positionX.value, -monitors.left.x, 'Web Audio X must be mirrored for left monitor');
    assert.equal(audioClub.monitorPannerRight.positionX.value, -monitors.right.x, 'Web Audio X must be mirrored for right monitor');
    assert.equal(audioClub.monitorPannerLeft.positionZ.value, monitors.left.z);
    // Each cabinet faces the DJ behind the decks (-z) and toes in toward the middle of the booth.
    for (const [side, panner, inward] of [[monitors.left, audioClub.monitorPannerLeft, 1], [monitors.right, audioClub.monitorPannerRight, -1]]) {
        assert.ok(Math.cos(side.yaw) < -0.7, 'monitors must face the DJ (-z), not the dance floor');
        assert.ok(Math.sin(side.yaw) * inward > 0.3, 'monitors must toe in toward the middle of the booth');
        assert.ok(panner.orientationZ.value < -0.7, 'the monitor panner must aim at the DJ');
        assert.ok(Math.abs(panner.orientationX.value - -Math.sin(side.yaw)) < 1e-6, 'Web Audio X must be mirrored');
    }
    assert.equal(monitors.height, 0.3, 'the studio monitors are the compact size');
    audioClub.scene = { activeCamera: { globalPosition: { x: 0, y: 2.2, z: -19.1 }, getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }), upVector: { x: 0, y: 1, z: 0 } } };
    audioClub.updateSpatialAudioListener();
    const boothGain = audioClub.monitorGain.gain.value;
    audioClub.scene.activeCamera.globalPosition = { x: 0, y: 1.7, z: -10 };
    audioClub.updateSpatialAudioListener();
    const floorGain = audioClub.monitorGain.gain.value;
    assert.ok(boothGain > 0.5, `monitors should be active in the DJ booth (got ${boothGain})`);
    assert.equal(floorGain, 0, 'monitors should roll off to zero out on the dance floor');

    // A ray into each cubicle doorway from the washroom aisle hits the back wall, not a stall door or toilet.
    for (const tz of restroom.toiletZ) {
        const stallRay = new BABYLON.Ray(new BABYLON.Vector3(-13.8, 0.55, tz), new BABYLON.Vector3(-1, 0, 0), 3.5);
        const stallHit = scene.pickWithRay(stallRay, mesh => mesh.checkCollisions && mesh.isEnabled());
        assert.ok(stallHit && stallHit.hit && Math.abs(stallHit.pickedPoint.x - restroom.farX) < 0.05,
            `stall doorway ray at z=${tz} must reach far wall (${restroom.farX}), not a door across the toilet`);
    }
    // Each cubicle doorway is wide enough for the desktop collision body (1 m across) with room to spare.
    for (const [index, [z0, z1]] of [[-6.2, -4.6], [-2.8, -1.2]].entries()) {
        const gap = z1 - z0 - 2 * restroom.stallPier;
        assert.ok(gap >= 1.2, `a cubicle doorway is ${gap.toFixed(2)} m wide; the desktop body is 1 m`);
        assert.ok(Math.abs(restroom.stallOpenings[index][0] - (z0 + restroom.stallPier)) < 1e-9
            && Math.abs(restroom.stallOpenings[index][1] - (z1 - restroom.stallPier)) < 1e-9,
            'stallOpenings must be the gap between the piers');
        const across = new BABYLON.Ray(new BABYLON.Vector3(restroom.stallFrontX, 1.0, z0 + restroom.stallPier + 0.02),
            new BABYLON.Vector3(0, 0, 1), gap - 0.04);
        const blocked = scene.pickWithRay(across, mesh => mesh.checkCollisions && mesh.isEnabled());
        assert.ok(!blocked.hit, `something stands in the cubicle doorway at z ${z0}..${z1}`);
    }
    // Every collidable partition vertex in the toilet bowl zone belongs only to the thin dividing walls
    // at z = -4.6 and z = -2.8, never inside the stall where the toilet sits.
    partitions.computeWorldMatrix(true);
    const partPos = partitions.getVerticesData('position');
    for (let i = 0; i < partPos.length; i += 3) {
        const vx = partPos[i], vy = partPos[i + 1], vz = partPos[i + 2];
        if (vx < restroom.stallFrontX - 0.05 && vy < 1.2) {
            const onDivider = Math.abs(vz - (-4.6)) < 0.06 || Math.abs(vz - (-2.8)) < 0.06;
            assert.ok(onDivider, `partition vertex (${vx.toFixed(2)}, ${vy.toFixed(2)}, ${vz.toFixed(2)}) intrudes into toilet stall`);
        }
    }
    // The stall doors are hinged leaves, pickable and solid when shut. Ajar they fold toward
    // the side wall clear of the toilet, the cubicle opening and the washbasins; seated, they shut across the opening.
    const worldVertices = (door, meshName) => {
        door.hinge.computeWorldMatrix(true);
        const mesh = scene.getMeshByName(meshName);
        mesh.computeWorldMatrix(true);
        const matrix = mesh.getWorldMatrix(), positions = mesh.getVerticesData('position');
        const out = [];
        for (let i = 0; i < positions.length; i += 3) out.push(BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(positions[i], positions[i + 1], positions[i + 2]), matrix));
        return out;
    };
    assert.equal(club._restroomDoors.length, 2, 'one door per cubicle');
    assert.equal(scene.getMeshByName('restroomStallDoors'), null, 'the doors are separate meshes now, not one merged slab');
    for (const door of club._restroomDoors) {
        const leaf = scene.getMeshByName(`restroomStallDoor${door.index}`);
        assert.ok(leaf, 'the stall door must be built');
        assert.equal(leaf.checkCollisions, false, 'a door ajar is not solid, so nothing catches on it');
        assert.equal(leaf.isPickable, true, 'a door can be pushed by hand; its click stands a seated guest up');
        assert.equal(door.open, 1, 'doors start ajar');
        const [opening0, opening1] = restroom.stallOpenings[door.index];
        for (const v of worldVertices(door, `restroomStallDoor${door.index}`)) {
            assert.ok(v.x > restroom.stallFrontX, `an ajar door vertex at x ${v.x.toFixed(2)} is inside the stall`);
            for (const tz of restroom.toiletZ) {
                assert.ok(!(Math.abs(v.x - restroom.toiletX) < 0.4 && Math.abs(v.z - tz) < 0.34), 'an ajar door reaches the toilet');
            }
            for (const sz of restroom.sinkZ) {
                const inBasin = Math.abs(v.x - restroom.sinkX) < 0.24 + 0.02 && Math.abs(v.z - sz) < 0.31 && v.y < 1.0;
                assert.ok(!inBasin, `an ajar door at (${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}) runs into a basin`);
            }
            assert.ok(v.z > restroom.z0 && v.z < restroom.z1, 'an ajar door passes through a side wall');
        }
        // Seated on that toilet the door closes across the whole opening; the other stall's door stays ajar.
        club._activeSeat = { id: door.seatId };
        club._updateRestroomDoors(1);
        assert.equal(door.open, 0, 'the door shuts when the guest sits on its toilet');
        assert.ok(door.lamp.material === door.busy, 'the lamp reads occupied while the door is shut');
        const shut = worldVertices(door, `restroomStallDoor${door.index}`);
        const zs = shut.map(v => v.z), xs = shut.map(v => v.x);
        assert.ok(Math.min(...zs) >= opening0 && Math.max(...zs) <= opening1, 'a shut door stays inside its cubicle opening');
        assert.ok(Math.max(...zs) - Math.min(...zs) > (opening1 - opening0) - 0.08, 'a shut door closes the opening');
        assert.ok(Math.min(...xs) > restroom.stallFrontX && Math.max(...xs) < restroom.stallFrontX + 0.1, 'a shut door lies in the front plane');
        const other = club._restroomDoors.find(d => d !== door);
        assert.equal(other.open, 1, 'the other cubicle keeps its door ajar');
        // Standing up opens it again, over about doorSeconds, never snapping.
        club._activeSeat = null;
        club._updateRestroomDoors(restroom.doorSeconds / 4);
        assert.ok(door.open > 0 && door.open < 0.5, 'the door swings rather than snaps');
        club._updateRestroomDoors(2);
        assert.equal(door.open, 1);
        assert.ok(door.lamp.material === door.free);
    }

    // Doors are networked through the state frames guests already send: a remote guest seated on a toilet shuts that door
    // for everyone, wherever they are, and it opens again when they stand, leave or disconnect.
    const peers = new Map();
    club.avatarManager = { remotes: peers };
    const seatedAt = (x, z, seated = true) => ({ target: { x, z, seated } });
    peers.set('a', seatedAt(restroom.toiletSeatX, restroom.toiletZ[1]));
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 0, 'a remote guest on the second toilet shuts its door');
    assert.equal(club._restroomDoors[0].open, 1, 'and only that door');
    assert.ok(club._restroomDoors[1].lamp.material === club._restroomDoors[1].busy, 'the lamp reads occupied for everyone');
    peers.set('b', seatedAt(restroom.toiletSeatX, restroom.toiletZ[0], false));
    peers.set('c', seatedAt(-5, -8));
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 1, 'a guest merely standing there, or seated elsewhere, shuts nothing');
    peers.set('a', seatedAt(restroom.toiletSeatX, restroom.toiletZ[1], false));
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 1, 'it opens when they stand');
    peers.set('a', seatedAt(restroom.toiletSeatX, restroom.toiletZ[1]));
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 0);
    peers.delete('a');
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 1, 'it opens when they disconnect');
    // The local guest and a remote guest on the same toilet keep it shut until both are gone.
    club._activeSeat = { id: 'toilet-0' };
    peers.set('d', seatedAt(restroom.toiletSeatX, restroom.toiletZ[0]));
    club._updateRestroomDoors(1);
    club._activeSeat = null;
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 0, 'still occupied by the remote guest');
    peers.delete('d');
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 1);
    club.avatarManager = null;

    // Only overlap at closure grants clearance, never approaching an already shut door.
    const sent = [], messages = [];
    club.multiplayer = { connected: true, client: { sendDoor: (index, shut) => sent.push([index, shut]) } };
    club.showErrorMessage = text => messages.push(text);
    club.camera = { position: new BABYLON.Vector3(-10, 1.7, -3) };
    const teleportBlockers = new Set();
    club.vrHelper = { teleportation: {
        addBlockerMesh: mesh => teleportBlockers.add(mesh),
        removeBlockerMesh: mesh => teleportBlockers.delete(mesh)
    } };
    club._xrTeleportBlockers = [];
    const leaf0 = scene.getMeshByName('restroomStallDoor0');
    assert.equal(leaf0.isPickable, true, 'a door can be pushed by a click or a ray');
    assert.equal(leaf0.checkCollisions, false, 'ajar, it is not solid');
    assert.equal(club._pressStallDoor({ pickedMesh: leaf0 }), true);
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 0, 'pushed shut by hand');
    assert.ok(club._restroomDoors[0].lamp.material === club._restroomDoors[0].free,
        'a door closed by hand over a vacant toilet is not locked: its lamp stays green');
    assert.equal(club._restroomDoors[0].occupied, false);
    assert.equal(JSON.stringify(sent), JSON.stringify([[0, true]]), 'and shared with the room');
    assert.equal(leaf0.checkCollisions, true, 'a shut door is solid');
    assert.ok(teleportBlockers.has(leaf0), 'closing updates the already enabled teleport feature');
    assert.ok(club._xrTeleportBlockers.includes(leaf0));
    club.camera.position.set(-14.4, 1.7, -5.4);
    club._updateRestroomDoors(0.1);
    assert.equal(leaf0.checkCollisions, true, 'approaching a closed door never disables its collision');
    club.camera.position.set(-10, 1.7, -3);
    club._updateRestroomDoors(0.1);
    assert.equal(leaf0.checkCollisions, true);

    const door0 = club._restroomDoors[0];
    worldVertices(door0, leaf0.name);
    const closedRay = scene.pickWithRay(new BABYLON.Ray(
        new BABYLON.Vector3(door0.frontX + 0.9, 0.9, (door0.opening[0] + door0.opening[1]) / 2),
        new BABYLON.Vector3(-1, 0, 0), 2), mesh => mesh === leaf0);
    assert.ok(closedRay.hit, 'the closed leaf must physically span the walking path');
    const walker = BABYLON.MeshBuilder.CreateBox('stallCollisionProbe', { size: 0.01 }, scene);
    walker.ellipsoid = new BABYLON.Vector3(0.25, 0.5, 0.25);
    walker.position.set(door0.frontX + 0.9, 0.9, (door0.opening[0] + door0.opening[1]) / 2);
    for (let i = 0; i < 24; i++) {
        club.camera.position.set(walker.position.x, 1.7, walker.position.z);
        club._updateRestroomDoors(1 / 60);
        assert.equal(leaf0.checkCollisions, true, 'collision stays enabled throughout the approach');
        walker.computeWorldMatrix(true);
        walker.moveWithCollisions(new BABYLON.Vector3(-0.08, 0, 0));
    }
    assert.ok(walker.position.x > door0.frontX + 0.25 && walker.position.x < door0.frontX + 0.35,
        `actual ellipsoid movement must stop at the shut leaf, got ${walker.position.x - door0.frontX} m from the doorway`);
    walker.dispose();
    club.camera.position.set(-10, 1.7, -3);
    assert.equal(club._pressStallDoor({ pickedMesh: scene.getMeshByName('restroomStallHandle0') }), true, 'the handle is part of the door');
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 1, 'pushed ajar again');
    assert.equal(leaf0.checkCollisions, false);
    assert.ok(!teleportBlockers.has(leaf0), 'opening removes the live teleport blocker');
    assert.ok(!club._xrTeleportBlockers.includes(leaf0));
    assert.equal(JSON.stringify(sent), JSON.stringify([[0, true], [0, false]]));
    assert.equal(club._pressStallDoor({ pickedMesh: { metadata: {} } }), false, 'anything else is not a door');

    club.camera.position.set(door0.frontX, 1.7, (door0.opening[0] + door0.opening[1]) / 2);
    club.pushStallDoor(0);
    club._updateRestroomDoors(1);
    assert.equal(leaf0.checkCollisions, false, 'a leaf closing around the player cannot trap them');
    assert.ok(!teleportBlockers.has(leaf0), 'clearance also permits teleporting out');
    club.camera.position.x += 0.8;
    club._updateRestroomDoors(0.1);
    assert.equal(leaf0.checkCollisions, true, 'first stepping clear restores collision');
    club.camera.position.x = door0.frontX + 0.1;
    club._updateRestroomDoors(0.1);
    assert.equal(leaf0.checkCollisions, true, 'the clearance cannot be reactivated by approaching again');
    assert.ok(teleportBlockers.has(leaf0));
    club.camera.position.set(-10, 1.7, -3);
    club.pushStallDoor(0);
    club._updateRestroomDoors(1);
    // A door the room's relay says is shut is shut here, and back to ajar when the room says so.
    club.setSharedDoors([false, true]);
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 0);
    club.setSharedDoor(1, false);
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[1].open, 1);
    club.setSharedDoor(9, true);
    club.setSharedDoors(null);
    // Occupied by somebody else: it does not give.
    peers.set('e', seatedAt(restroom.toiletSeatX, restroom.toiletZ[0]));
    club.avatarManager = { remotes: peers };
    sent.length = 0;
    assert.equal(club.pushStallDoor(0), false);
    assert.deepEqual(messages, ['This toilet is occupied'], 'occupancy is checked immediately, without waiting for the next scan');
    club._requestDevSeatYield = () => { throw new Error('An occupied toilet must never request that its guest leave'); };
    assert.equal(club._pressStallDoor({ pickedMesh: leaf0 }), true);
    const { window: uiWindow } = loadClassic('js/club/10-ui.js', { BABYLON, VRClubAnimationFinish: class {} });
    assert.equal(uiWindow.VRClubUI.prototype.sitAtSeat.call(club, {
        id: door0.seatId, x: restroom.toiletSeatX, z: restroom.toiletZ[0]
    }), false, 'seat selection must not bypass an occupied lock either');
    club._updateRestroomDoors(1);
    assert.equal(door0.open, 0);
    assert.ok(door0.lamp.material === door0.busy);
    assert.equal(sent.length, 0);
    peers.delete('e');
    club.avatarManager = null;
    club._updateRestroomDoors(1);
    // Sitting behind it, a click on it stands the guest up (which opens it).
    let stood = 0;
    club.standFromSeat = () => { stood++; club._activeSeat = null; };
    club._activeSeat = { id: 'toilet-0' };
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 0);
    club._pressStallDoor({ pickedMesh: leaf0 });
    assert.equal(stood, 1);
    club._updateRestroomDoors(1);
    assert.equal(club._restroomDoors[0].open, 1);
    club.multiplayer = null;

    // Nothing covers a vanity mirror: the doorway frame posts are on the same wall, so each pane must stand clear.
    const mirrorBox = mirrors.getBoundingInfo().boundingBox;
    const mirrorSpans = restroom.sinkZ.map(z => [z - 0.36, z + 0.36]);
    for (let i = 0; i < partPos.length; i += 3) {
        const vx = partPos[i], vy = partPos[i + 1], vz = partPos[i + 2];
        if (vx < restroom.wallX - 0.03 && vx > restroom.wallX - 0.15 && vy > 1.02 && vy < 1.94) {
            for (const [a, b] of mirrorSpans) {
                assert.ok(vz <= a || vz >= b, `a partition at z ${vz.toFixed(2)} covers a mirror (${a.toFixed(2)}..${b.toFixed(2)})`);
            }
        }
    }
    assert.ok(mirrorBox.minimumWorld.x < restroom.wallX - 0.02, 'the mirrors stand proud of the wall');
    // The club's concrete pillar pokes into the restroom: no mirror may be hidden by it.
    for (const [a, b] of mirrorSpans) {
        assert.ok(b <= restroom.pillarZ[0] || a >= restroom.pillarZ[1],
            `a mirror (${a.toFixed(2)}..${b.toFixed(2)}) is covered by the pillar at z ${restroom.pillarZ}`);
        assert.ok(a >= restroom.z0 && b <= restroom.z1, 'a mirror runs past the restroom wall');
    }
    // The mirror reflects through a plane facing AWAY from the viewer: the pane looks into the room (-x).
    if (club.restroomMirrorTexture) {
        assert.equal(club.restroomMirrorTexture.mirrorPlane.normal.x, 1, 'Babylon mirrors need the normal pointing away from the viewer');
    }
    scene.dispose();
});
// ---------------------------------------------------------------------------
// The street outside the club
// ---------------------------------------------------------------------------

test('the street layout in the bake script, the vestibule and the runtime agree', () => {
    const script = readFileSync(join(ROOT, 'scripts/build-city-assets.mjs'), 'utf8');
    const L = loadClassic('js/cityDistrict.js').window.CityLayout;
    const block = /const CITY = \{([\s\S]*?)\};/.exec(script)[1];
    for (const key of ['halfLength', 'forecourtFrom', 'sidewalkNear', 'roadFrom', 'roadTo', 'farFront', 'forecourtOpening']) {
        const match = new RegExp(`${key}:\\s*([\\d.]+)`).exec(block);
        assert.ok(match, `${key} is missing from the bake script`);
        assert.equal(Number(match[1]), L[key], `${key} differs between scripts/build-city-assets.mjs and js/cityDistrict.js`);
    }
    const vestibule = loadClassic('js/venueDressing.js').window.VenueLayout.vestibule;
    assert.equal(L.doorZ, vestibule.farZ + 0.3, 'the street door is the vestibule\'s far wall');
    assert.equal(L.doorHalfWidth, vestibule.doorHalfWidth);
    assert.equal(L.doorHeight, vestibule.doorHeight);
    assert.equal(L.forecourtFrom, vestibule.wallZ, 'the pavement starts at the club\'s front wall');
    assert.ok(L.sidewalkNear >= L.doorZ - 0.1, 'the street door must open onto the near sidewalk, not the forecourt');
    // The club is a basement: the street is at the top of the entrance stair, and its paving stops over the stairwell
    // but only inside the vestibule (the stair hall's own floors close the rest of the gap).
    assert.equal(L.groundY, vestibule.streetLevel, 'the street must be at the top of the entrance stair');
    assert.ok(L.forecourtOpening >= vestibule.stair.halfWidth, 'paving would cover the stairwell');
    assert.ok(L.forecourtOpening <= vestibule.halfWidth, 'the paving gap would show outside the vestibule');
    // The street is walled in at both ends inside its bollards, and the fence spans the pavement.
    assert.ok(L.fenceX < L.halfLength - 2);
    assert.ok(L.fenceZ[0] >= L.forecourtFrom && L.fenceZ[1] <= L.farFront);
});

test('the mirror reflection does not buzz with headset tremor, keeps its walk clip steady and follows real movement', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window: venueWindow } = loadClassic('js/venueDressing.js', { BABYLON, log: { info() {}, warn() {}, error() {} } });
    const started = [];
    const makeGroup = name => ({ start() { started.push(name); }, stop() {}, speedRatio: 1 });
    const camera = {
        globalPosition: { x: -13.8, y: 1.7, z: -3.6 }, yaw: Math.PI / 2,
        getDirectionToRef(axis, ref) { ref.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); return ref; }
    };
    const club = Object.assign({
        isInVRMode: false, _walkLevel: 0, _activeSeat: null, camera, _playerCamera: () => camera, _bodyEyeHeight: () => 1.7, _shownBodyEye: () => 1.7
    }, venueWindow.VenueDressing);
    const mannequin = { enabled: true, setEnabled(value) { this.enabled = value; } };
    club._localRig = { meshes: [mannequin] };
    const double = {
        root: { position: new BABYLON.Vector3(), rotation: new BABYLON.Vector3(), setEnabled() {} },
        groups: { Idle: makeGroup('Idle'), Walk: makeGroup('Walk'), Run: makeGroup('Run'), Seated_Loop: makeGroup('Seated_Loop') },
        hands: { left: null, right: null }, handBuffers: { left: {}, right: {} }, current: null, speed: 0,
        prevX: NaN, prevZ: NaN, x: 0, z: 0, yaw: 0, placed: false, gait: 'idle', seatKey: null
    };
    club._mirrorDouble = double;
    let seed = 7;
    const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
    const dt = 1 / 72;
    // A guest standing still in a headset: 5 mm and 0.6 degrees of tremor, every frame.
    let inputYaw = 0, outputYaw = 0, inputPos = 0, outputPos = 0, n = 0;
    for (let i = 0; i < 720; i++) {
        camera.globalPosition.x = -13.8 + noise() * 0.005;
        camera.globalPosition.z = -3.6 + noise() * 0.005;
        camera.yaw = Math.PI / 2 + noise() * 0.0105;
        club._updateMirrorDouble(dt);
        if (i === 0) {
            assert.equal(double.shown, true);
            assert.equal(mannequin.enabled, false, 'the old body is hidden in the same frame the chosen character appears');
            assert.equal(club._localRig._standsDown, true);
        }
        if (i < 72) continue;
        n++;
        inputYaw += (camera.yaw - Math.PI / 2) ** 2; outputYaw += (double.root.rotation.y - Math.PI / 2) ** 2;
        inputPos += (camera.globalPosition.x + 13.8) ** 2; outputPos += (double.root.position.x + 13.8) ** 2;
    }
    assert.ok(Math.sqrt(outputYaw / n) < 0.45 * Math.sqrt(inputYaw / n), 'the reflected body must not copy the heading tremor');
    assert.ok(Math.sqrt(outputPos / n) < 0.5 * Math.sqrt(inputPos / n), 'the reflected body must not copy the positional tremor');
    assert.equal(double.gait, 'idle');
    assert.ok(!started.includes('Walk'), 'tremor must never start the walk clip');

    // Walking 1.4 m/s: the walk clip starts, and the reflection trails the real head by well under 15 cm.
    let x = -13.8;
    for (let i = 0; i < 144; i++) {
        x -= 1.4 * dt; camera.globalPosition.x = x;
        club._updateMirrorDouble(dt);
    }
    assert.equal(double.gait, 'walk');
    assert.ok(Math.abs(double.root.position.x - x) < 0.15, `the reflection lags the guest by ${(double.root.position.x - x).toFixed(3)} m`);
    // A stop ends the walk (with hysteresis), and a 90 degree turn is followed within a third of a second.
    for (let i = 0; i < 144; i++) club._updateMirrorDouble(dt);
    assert.equal(double.gait, 'idle');
    camera.yaw += Math.PI / 2;
    for (let i = 0; i < 24; i++) club._updateMirrorDouble(dt);
    assert.ok(Math.abs(double.root.rotation.y - camera.yaw) < 0.12, 'the body turns with the guest within a third of a second');
    // The heading wraps the short way round and survives looking straight up.
    camera.yaw = -Math.PI + 0.1;
    double.yaw = Math.PI - 0.1;
    club._updateMirrorDouble(dt);
    assert.ok(Math.abs(double.yaw) > 2.9, 'the heading must wrap across +-pi, not spin the long way round');
    const before = double.yaw;
    camera.getDirectionToRef = (axis, ref) => ref.set(0, 1, 0.01);
    for (let i = 0; i < 20; i++) club._updateMirrorDouble(dt);
    assert.ok(Math.abs(double.yaw - before) < 0.5, 'looking straight up must not spin the body');
    // A teleport snaps instead of gliding through the walls.
    camera.globalPosition.x = -3; camera.globalPosition.z = -10;
    club._updateMirrorDouble(dt);
    assert.equal(double.root.position.x, -3);
});

test('the mirror matches desktop resolution on Ultra VR and retains lighter High and Balanced targets', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window: venueWindow } = loadClassic('js/venueDressing.js', { BABYLON, log: { info() {}, warn() {}, error() {} } });
    const quality = (tier, vr) => venueWindow.VenueDressing._restroomMirrorQuality.call({ graphicsTier: tier, isInVRMode: vr });
    const vrSizes = { ultra: 1024, high: 512, balanced: 384 };
    for (const tier of ['ultra', 'high', 'balanced']) {
        const desktop = quality(tier, false), vr = quality(tier, true);
        assert.equal(vr.size, vrSizes[tier], `${tier}: exact headset resolution policy`);
        assert.ok(vr.size <= desktop.size);
        assert.ok(vr.samples <= 2, `${tier}: headset MSAA stays modest`);
    }
    assert.ok(quality('ultra', false).size >= 1024 && quality('ultra', false).samples >= 4);
    assert.equal(quality('balanced', false).samples, 1);
    // One render per eye through the material, never also as a custom render target.
    const source = readFileSync(join(ROOT, 'js/venueDressing.js'), 'utf8');
    assert.ok(!/customRenderTargets\.push/.test(source), 'the mirror must not also be a custom render target (it drew twice a frame)');
    assert.ok(!/targetRate\s*=\s*this\.isInVRMode\s*\?\s*2/.test(source), 'the mirror must refresh every frame in a headset');
});

test('the restroom art atlas: cells fit, every placement sits on a real surface and faces into the room', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window: venueWindow } = loadClassic('js/venueDressing.js', { BABYLON, log: { info() {}, warn() {}, error() {} } });
    const { window: artWindow } = loadClassic('js/restroomArt.js');
    const Art = artWindow.RestroomArt;
    const { restroom } = venueWindow.VenueLayout;

    // Cells are inside the atlas, apart, and give texture coordinates inside 0..1.
    const cells = Object.entries(Art.CELLS);
    for (const [name, [x, y, w, h]] of cells) {
        assert.ok(x >= 0 && y >= 0 && x + w <= Art.ATLAS.width && y + h <= Art.ATLAS.height, `cell ${name} leaves the atlas`);
        const uv = Art.uv(name);
        assert.ok(uv.u0 > 0 && uv.u1 < 1 && uv.vBottom > 0 && uv.vTop < 1 && uv.u0 < uv.u1 && uv.vBottom < uv.vTop, `${name} uv`);
    }
    for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
            const [, [ax, ay, aw, ah]] = cells[i], [, [bx, by, bw, bh]] = cells[j];
            assert.ok(ax + aw <= bx || bx + bw <= ax || ay + ah <= by || by + bh <= ay, `cells ${cells[i][0]} and ${cells[j][0]} overlap`);
        }
    }
    assert.ok(Art.ATLAS.width * Art.ATLAS.height <= 2048 * 1024, 'the atlas stays a 2048 x 1024 texture (headset memory)');

    // The surfaces are the restroom's real planes.
    assert.equal(Art.SURFACES.back.at, restroom.farX);
    assert.equal(Art.SURFACES.wallEntrance.at, restroom.z1);
    for (const key of ['dividerA', 'dividerAIn']) assert.ok(Math.abs(Math.abs(Art.SURFACES[key].at - (-4.6)) - 0.025) < 1e-9, key);
    assert.ok(Math.abs(Math.abs(Art.SURFACES.dividerB.at - (-2.8)) - 0.025) < 1e-9, 'dividerB');

    const rects = new Map();
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (const placement of Art.PLAN) {
        const surface = Art.SURFACES[placement.surface];
        assert.ok(surface, `${placement.cell}: unknown surface ${placement.surface}`);
        const [, , cw, ch] = Art.CELLS[placement.cell];
        assert.ok(Math.abs(placement.w / placement.h - cw / ch) < 0.04 * cw / ch, `${placement.cell} is stretched`);
        assert.ok(placement.along - placement.w / 2 >= surface.lateral[0] - 1e-9 && placement.along + placement.w / 2 <= surface.lateral[1] + 1e-9,
            `${placement.cell} on ${placement.surface} runs off the wall`);
        assert.ok(placement.y - placement.h / 2 >= surface.y[0] && placement.y + placement.h / 2 <= surface.y[1], `${placement.cell} on ${placement.surface} is out of height`);
        const rect = [placement.along - placement.w / 2, placement.y - placement.h / 2, placement.along + placement.w / 2, placement.y + placement.h / 2];
        for (const other of rects.get(placement.surface) || []) {
            assert.ok(rect[2] <= other[0] || other[2] <= rect[0] || rect[3] <= other[1] || other[3] <= rect[1], `two pieces overlap on ${placement.surface}`);
        }
        rects.set(placement.surface, [...(rects.get(placement.surface) || []), rect]);
        // Right is the viewer's right: up x (-normal) in Babylon's left-handed frame.
        const f = Art.frame(placement);
        const expectRight = cross([0, 1, 0], f.normal.map(v => -v));
        assert.equal(JSON.stringify(f.right.map(v => v + 0)), JSON.stringify(expectRight.map(v => v + 0)), `${placement.cell} on ${placement.surface} would read mirrored`);
        // And the piece sits just in front of its wall, toward the room.
        const along = Math.abs(f.normal[0]) ? 0 : 2;
        const depth = f.centre[Math.abs(f.normal[0]) ? 0 : 2];
        assert.ok(Math.sign(depth - surface.at) === Math.sign(f.normal[along === 0 ? 0 : 2]) && Math.abs(depth - surface.at) < 0.07, 'a piece floats away from its wall');
    }
    assert.equal(Art.PLAN.filter(p => p.kind === 'lightbox').length, 1);
    assert.ok(Art.PLAN.length >= 4 && Art.PLAN.length <= 6, 'the restroom is dressed, not cluttered: a handful of pieces');
    assert.ok(Art.DOORS.length <= 1, 'a shut door carries at most one thing');

    // The geometry builder makes four vertices and two triangles a quad, with the stated normal.
    const geometry = venueWindow.VenueDressing._artGeometry.call({}, Art.PLAN.map(p => ({ ...Art.frame(p), w: p.w, h: p.h, uv: Art.uv(p.cell) })));
    assert.equal(geometry.positions.length, Art.PLAN.length * 12);
    assert.equal(geometry.indices.length, Art.PLAN.length * 6);
    assert.ok(Math.max(...geometry.indices) < geometry.positions.length / 3);
    assert.ok(geometry.uvs.every(v => v > 0 && v < 1));

    // Painting every cell runs without a font, an image or a DOM, and never draws outside the atlas.
    const calls = new Map();
    const gradient = { addColorStop() {} };
    const ctx = new Proxy({}, {
        get(target, key) {
            if (key === 'measureText') return text => ({ width: String(text).length * 12 });
            if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
            if (key in target) return target[key];
            return () => { calls.set(key, (calls.get(key) || 0) + 1); };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; }
    });
    const { window: paintWindow } = loadClassic('js/restroomArt.js');
    paintWindow.NocturneLogo = { WIDTH: 100, HEIGHT: 100, STROKE: 8, path: () => 'M0 0 L10 10' };
    paintWindow.Path2D = class {};
    paintWindow.RestroomArt.paint(ctx);
    assert.equal(calls.get('save'), calls.get('restore'), 'every painter restores the context it saved');
    assert.ok(calls.get('fillText') > 8, 'the posters carry real words');
    const source = readFileSync(join(ROOT, 'js/restroomArt.js'), 'utf8');
    for (const brand of ['Heineken', 'Red Bull', 'Coca', 'Pioneer', 'Absolut', 'Jack Daniel', 'Bacardi', 'Guinness', 'Smirnoff', 'Ask for Angela']) {
        assert.ok(!source.includes(brand), `the restroom art must not use ${brand}`);
    }

    // The three Poly Haven props are placed where VenueLayout.restroom.props says, inside the restroom.
    const { window: loaderWindow } = loadClassic('js/modelLoader.js', {
        BABYLON, CLUB_POSITIONS: { paSpeakers: { left: { x: -6, y: 7.1, z: -16 }, right: { x: 6, y: 7.1, z: -16 } } },
        navigator: { userAgent: '' }, AbortController, IndexedDBAssetCache: class {}, InFlightRegistry: class {}
    });
    const configs = loaderWindow.ModelLoader.prototype.getModelConfigs.call({});
    for (const [key, prop] of [['restroom_bin', restroom.props.bin], ['restroom_wetsign', restroom.props.wetSign], ['restroom_plunger', restroom.props.plunger]]) {
        assert.equal(configs[key].placement.centerX, prop.x, `${key} x`);
        assert.equal(configs[key].placement.centerZ, prop.z, `${key} z`);
        assert.equal(configs[key].placement.bottomY, 0);
        assert.ok(prop.x > restroom.farX && prop.x < restroom.wallX && prop.z > restroom.z0 && prop.z < restroom.z1, `${key} stands outside the restroom`);
        const json = readGlbJson(configs[key].url.replace('./', ''));
        const draws = json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0);
        assert.ok(draws <= 2, `${key} costs ${draws} draws`);
        assert.ok(!(json.materials || []).some(material => material.alphaMode && material.alphaMode !== 'OPAQUE'), `${key} must be opaque: imported surfaces render opaque in the club`);
    }
    // The bin stands clear of the pillar's face and the hand dryer's wall.
    assert.ok(restroom.props.bin.x + 0.2 <= restroom.wallX - 0.05 + 0.01);
});

test('the vestibule\'s enclosure curve runs from the room\'s mouth to the top of the stair', () => {
    const vestibule = loadClassic('js/venueDressing.js').window.VenueLayout.vestibule;
    const bounds = loadClassic('js/club/01-core.js', { localStorage: { getItem: () => null } }).window.ROOM_BOUNDS;
    assert.equal(vestibule.roomMouthZ, bounds.z.max, 'the enclosure must start at the dance floor\'s front edge');
    for (const z of [-21, -10, bounds.z.max]) assert.equal(vestibule.enclosure(z), 1, `(z ${z}) is fully in the room`);
    for (const z of [vestibule.stair.zTop, 6, 12]) assert.equal(vestibule.enclosure(z), 0, `(z ${z}) is out of the room`);
    let last = 1;
    for (let z = bounds.z.max; z <= vestibule.stair.zTop; z += 0.05) {
        const here = vestibule.enclosure(z);
        assert.ok(here <= last + 1e-9 && here >= 0 && here <= 1, `the curve must fall smoothly (z ${z.toFixed(2)})`);
        assert.ok(last - here < 0.02, `the curve stepped at z ${z.toFixed(2)}`);
        last = here;
    }
    assert.ok(vestibule.enclosure(vestibule.wallZ) > 0.4 && vestibule.enclosure(vestibule.wallZ) < 0.6,
        'the doorway should be about half way through the sweep');
});

test('how far outdoors a guest is: nothing in the club, everything on the street, one smooth ramp through the door', () => {
    const L = loadClassic('js/cityDistrict.js').window.CityLayout;
    for (const [x, z] of [[0, -15], [10, -3], [-12, -0.5], [-14.2, -3.2], [-15.7, -5.4], [0, 0.2], [0, 3], [0, 4.9]]) {
        assert.equal(L.exteriorAmount(x, z), 0, `(${x}, ${z}) is inside`);
    }
    // The forecourt beside the vestibule is outdoors even though it is only a metre from the club's wall.
    for (const [x, z] of [[0, 7.4], [0, 12], [8, 3], [-20, 1], [30, 20], [13, -1]]) {
        assert.equal(L.exteriorAmount(x, z), 1, `(${x}, ${z}) is outside`);
    }
    let last = 0;
    for (let z = 4.9; z <= 7.5; z += 0.05) {
        const value = L.exteriorAmount(0, z);
        assert.ok(value >= last - 1e-9, `the ramp goes backwards at z=${z.toFixed(2)}`);
        last = value;
    }
    const threshold = L.exteriorAmount(0, L.doorZ);
    assert.ok(threshold > 0.3 && threshold < 0.8, `the threshold is ${threshold}: neither inside nor out`);
    assert.equal(L.doorDistance(0, 3), 0, 'inside the vestibule is at the door');
    assert.ok(Math.abs(L.doorDistance(3, L.doorZ + 4) - 5) < 1e-9);
});

test('on the street only the low bass comes through: a little more at the door than down the avenue, and none of the room', () => {
    const { club, window } = createAudioHarness();
    window.CityLayout = loadClassic('js/cityDistrict.js').window.CityLayout;
    club._connectAudioSourceOnce();
    club._audioFrameData = { average: 0 };
    const stand = (x, z) => {
        club.scene = { activeCamera: { globalPosition: { x, y: 1.7, z }, getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }), upVector: { x: 0, y: 1, z: 0 } } };
        club.updateSpatialAudioListener();
        return {
            c1: club.occlusionFilter.frequency.value, c2: club.occlusionFilter2.frequency.value,
            reverb: club.reverbSend.gain.value, delay: club.roomDelayGain.gain.value, crowd: club.crowdAmbienceGain.gain.value,
            sub: club.subGain.gain.value, master: club.audioMasterGain.gain.value, presence: club._localPaPresence
        };
    };
    const room = stand(0, -10);
    const corridor = stand(0, 3);
    const door = stand(0, 7.5);
    const avenue = stand(30, 15);

    assert.ok(Math.abs(room.c1 - 20000) < 1 && Math.abs(room.c2 - 22050) < 1, 'the room hears the whole PA');
    assert.ok(corridor.c1 > 500 && corridor.c1 < 1200 && Math.abs(corridor.c2 - 22050) < 1, 'the stair hall keeps its single muffling pole');
    // In the stair hall the room's own tail and early reflection are shut away, not heard at their full strength.
    assert.ok(corridor.reverb < 0.62 * 0.2 && corridor.delay < 0.18 * 0.2,
        "the room's full-band tail must not follow the guest up the stair");
    for (const [label, spot] of [['at the door', door], ['down the avenue', avenue]]) {
        assert.ok(spot.c1 < 200 && spot.c2 < 200, `${label} the music must be bass only (${spot.c1.toFixed(0)} Hz / ${spot.c2.toFixed(0)} Hz)`);
        assert.ok(spot.c1 >= 85, `${label} the cutoff must stay audible bass`);
        assert.equal(spot.reverb, 0, `${label} the room's reverb tail must not be heard`);
        assert.equal(spot.delay, 0, `${label} the room's early reflection must not be heard`);
        assert.equal(spot.crowd, 0, `${label} nobody is chattering`);
        assert.ok(spot.sub >= 0.5, `${label} the thump must stay present`);
    }
    assert.ok(door.master >= 1.15, 'at the door the bass-only signal needs the make-up gain');
    assert.ok(room.presence > 0.8, 'people in the room should react strongly to the PA');
    assert.ok(corridor.presence > 0 && corridor.presence < room.presence * 0.3,
        'people should calm naturally as the listener climbs the stair');
    assert.equal(avenue.presence, 0, 'street bass must not drive local crowd or DJ reactions');
    assert.ok(door.c1 > avenue.c1, 'the bass is clearer at the door than down the avenue');
    assert.ok(door.sub > avenue.sub, 'the thump fades with distance from the door');
    // And it gets quieter the further from the club: steadily, about -6 dB 8 m from the door, well down the block.
    let last = Infinity;
    for (const z of [7.5, 9, 12, 16, 20, 23]) {
        const here = stand(0, z).master;
        assert.ok(here < last + 1e-9, `the music got louder walking away from the door (z ${z})`);
        last = here;
    }
    const eight = stand(0, 6.3 + 8).master;
    assert.ok(Math.abs(20 * Math.log10(eight / door.master) + 6) < 1.5, `8 m out is ${(20 * Math.log10(eight / door.master)).toFixed(1)} dB, not about -6`);
    assert.ok(avenue.master < door.master * 0.25, `30 m down the avenue is only ${(20 * Math.log10(avenue.master / door.master)).toFixed(1)} dB down`);
    assert.ok(room.reverb > 0 && room.crowd > 0, 'the room keeps its own tail and chatter');
});

test('walking down the entrance stair lifts the muffling gradually instead of opening at one step', () => {
    const { club, window } = createAudioHarness();
    window.CityLayout = loadClassic('js/cityDistrict.js').window.CityLayout;
    const stair = window.VenueLayout.vestibule.stair;
    club._connectAudioSourceOnce();
    club._audioFrameData = { average: 0 };
    const stand = (z) => {
        club.scene = { activeCamera: { globalPosition: { x: 0, y: 1.7, z }, getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }), upVector: { x: 0, y: 1, z: 0 } } };
        club.updateSpatialAudioListener();
        return {
            z, c1: club.occlusionFilter.frequency.value, reverb: club.reverbSend.gain.value,
            delay: club.roomDelayGain.gain.value, crowd: club.crowdAmbienceGain.gain.value,
            master: club.audioMasterGain.gain.value
        };
    };
    // Every 10 cm from the top of the stair to the edge of the dance floor.
    const walk = [];
    for (let z = stair.zTop; z >= -5 - 1e-9; z -= 0.1) walk.push(stand(Number(z.toFixed(3))));

    const octaves = (a, b) => Math.abs(Math.log2(b / a));
    for (let i = 1; i < walk.length; i++) {
        const prev = walk[i - 1], here = walk[i];
        assert.ok(here.c1 >= prev.c1 - 1e-6, `the muffling must only lift walking in (z ${here.z}: ${here.c1.toFixed(0)} Hz after ${prev.c1.toFixed(0)} Hz)`);
        assert.ok(here.master >= prev.master - 1e-9 && here.crowd >= prev.crowd - 1e-9,
            `the room must only come up walking in (z ${here.z})`);
        // No single 10 cm step may jump: the whole point is that it is a ramp, not a door opening.
        assert.ok(octaves(prev.c1, here.c1) < 0.35, `the filter jumped ${octaves(prev.c1, here.c1).toFixed(2)} octaves in one 10 cm step at z ${here.z}`);
    }

    const top = walk[0];
    const bottom = walk[walk.length - 1];
    assert.ok(top.c1 < 700, `the top of the stair must still be muffled (${top.c1.toFixed(0)} Hz)`);
    assert.ok(Math.abs(bottom.c1 - 20000) < 1, 'the dance floor hears the whole PA');
    // The lift must be spread over the stair itself, not saved up for the doorway.
    const atBottomStep = stand(stair.zBottom);
    assert.ok(octaves(top.c1, atBottomStep.c1) > 1.5,
        `the stair itself should open up by over an octave and a half (${octaves(top.c1, atBottomStep.c1).toFixed(2)})`);
    assert.ok(octaves(top.c1, atBottomStep.c1) < octaves(atBottomStep.c1, bottom.c1) * 1.5,
        'the stair must carry a real share of the sweep, not a token amount');
    // And the room's own tail arrives with it rather than being heard at full strength from the stairwell.
    assert.ok(top.reverb < bottom.reverb * 0.1 && top.delay < bottom.delay * 0.1 && top.crowd < bottom.crowd * 0.1,
        'the room must be shut away at the top of the stair');
});

test('the deck muffles the ear under it, the balcony is clearer, and the bar is only a shelf', () => {
    const { club, window } = createAudioHarness();
    window.CityLayout = loadClassic('js/cityDistrict.js').window.CityLayout;
    window.MezzanineLayout = loadClassic('js/mezzanine.js').window.MezzanineLayout;
    club._connectAudioSourceOnce();
    club._audioFrameData = { average: 0 };
    const stand = (x, y, z) => {
        club.scene = { activeCamera: { globalPosition: { x, y, z }, getForwardRay: () => ({ direction: { x: 0, y: 0, z: 1 } }), upVector: { x: 0, y: 1, z: 0 } } };
        club.updateSpatialAudioListener();
        return {
            c1: club.occlusionFilter.frequency.value,
            reverb: club.reverbSend.gain.value,
            sub: club.subGain.gain.value,
            presence: club._localPaPresence
        };
    };
    const floor = stand(0, 1.7, -15);
    const under = stand(-11, 1.7, -15);
    const balcony = stand(-11, 4.7, -15);
    const bar = stand(9.6, 1.6, -10);
    const openBarZ = stand(0, 1.6, -10);
    assert.ok(Math.abs(floor.c1 - 20000) < 1, 'the open floor still hears the whole PA');
    assert.ok(under.c1 < 900 && under.c1 > 700, `under the deck the top end closes toward 780 Hz (${under.c1.toFixed(0)})`);
    assert.ok(under.reverb > floor.reverb, 'the soffit adds room, it does not dry the ear');
    assert.ok(under.presence < floor.presence, 'people under the deck hear less of the PA');
    assert.ok(balcony.c1 > 18000, 'the open balcony keeps the top end');
    assert.ok(balcony.reverb < under.reverb, 'the balcony is more direct than the ear under the same deck');
    assert.ok(balcony.presence > under.presence, 'the balcony is nearer the flown boxes than the floor beneath it');
    assert.equal(under.sub, balcony.sub, 'the sub channel does not follow the soffit');
    assert.ok(bar.c1 < openBarZ.c1 && bar.c1 > 6000, `the bar is a partial shelf (${bar.c1.toFixed(0)} Hz), not a wall`);
    assert.ok(bar.reverb > openBarZ.reverb, 'the alcove adds a little room');
    // The room-facing edge ramps over more than a metre, so a 10 cm step cannot jump the filter.
    let previous = stand(-8, 1.7, -15).c1;
    for (let x = -8.1; x >= -11; x -= 0.1) {
        const here = stand(Number(x.toFixed(3)), 1.7, -15).c1;
        assert.ok(here <= previous + 1, `the soffit opened walking under it at x ${x}`);
        assert.ok(Math.abs(Math.log2(here / previous)) < 0.35, `the soffit jumped at x ${x}`);
        previous = here;
    }
});

test('an unlisted camera is not detached from a post-process pipeline', () => {
    const { window } = loadClassic('js/club/01-core.js', {
        BABYLON: { Material: { AllDirtyFlag: 63 } },
        log: { info() {}, warn() {} },
        localStorage: { getItem: () => null, setItem() {} }
    });
    const desktop = { name: 'camera' };
    const xr = { name: 'xr' };
    const cameras = [desktop];
    const calls = [];
    const manager = {
        _renderPipelines: { ssao: { _cameras: cameras } },
        detachCamerasFromRenderPipeline(name, camera) {
            calls.push(camera);
            cameras.splice(cameras.indexOf(camera), 1);
        },
        attachCamerasToRenderPipeline(name, camera) { cameras.push(camera); }
    };
    assert.equal(window.VRClubCore.detachPipelineCamera(manager, 'ssao', xr), false);
    assert.deepEqual(calls, [], 'forwarding the XR camera would splice the desktop camera at index -1');
    assert.deepEqual(cameras, [desktop]);
    assert.equal(window.VRClubCore.detachPipelineCamera(manager, 'ssao', desktop), true);
    assert.deepEqual(cameras, []);
    assert.equal(window.VRClubCore.attachMissingPipelineCamera(manager, 'ssao', desktop), true);
    assert.equal(window.VRClubCore.attachMissingPipelineCamera(manager, 'ssao', desktop), false);
    assert.deepEqual(cameras.map(camera => camera.name), ['camera']);
});

test('every EXIT sign sits over a real opening', () => {
    const { window } = loadClassic('js/club/04-environment.js', { VRClubRendering: class {} });
    const vestibule = loadClassic('js/venueDressing.js').window.VenueLayout.vestibule;
    const signs = window.signagePlan(vestibule.streetLevel);
    const exits = signs.filter(sign => sign.cell === 'exit');
    assert.equal(exits.length, 2);
    const clubDoor = exits.find(sign => sign.wall < 1);
    const streetDoor = exits.find(sign => sign.wall > 1);
    assert.ok(clubDoor && streetDoor);
    assert.equal(clubDoor.axis, 'z');
    assert.ok(Math.abs(clubDoor.along) <= 2, 'the club EXIT must be over the doorway, not beside it');
    assert.ok(clubDoor.y > 3.4 && clubDoor.y < 3.4 + 0.4, 'the club EXIT sits on the lintel');
    assert.equal(streetDoor.along, 0);
    assert.ok(streetDoor.y > vestibule.streetLevel + vestibule.doorHeight);
    assert.ok(streetDoor.y < vestibule.streetLevel + vestibule.doorHeight + 0.5);
    assert.ok(signs.every(sign => sign.cell !== 'exit' || sign.axis !== 'x'), 'no EXIT remains on a side wall');
    assert.ok(signs.some(sign => sign.cell === 'nocturne') && signs.some(sign => sign.cell === 'bar'));
});

test('coats hang from the rail as garments, clear of the coat-check counter', () => {
    const { window } = loadClassic('js/venueDressing.js');
    const railY = 2.8 + 1.95;
    const parts = window.coatSilhouetteParts(12, railY, 3.38, 1);
    const shoulder = parts.find(part => part.d >= 0.35);
    assert.ok(shoulder && shoulder.d > shoulder.w * 3, 'a coat has shoulders, not a slab face');
    assert.ok(parts.every(part => part.w < 0.12), 'no coat part is a wide plank');
    assert.ok(parts.some(part => part.tilt), 'sleeves leave the body');
    const hook = parts.find(part => part.h < 0.08 && !part.tilt);
    assert.ok(hook && hook.y > railY - 0.05 && hook.y < railY, 'the garment hangs from the rail');
    const hem = Math.min(...parts.map(part => part.y - part.h / 2));
    assert.ok(hem < railY - 0.7, 'the hem is a coat length below the rail');
    const counterEnd = 2.1 + 1.0;
    for (const scale of [0.86, 1, 1.06]) {
        for (const z of [3.38, 3.96, 5.16]) {
            for (const part of window.coatSilhouetteParts(12, railY, z, scale)) {
                const reach = part.h / 2 * Math.sin(Math.abs(part.tilt || 0)) + part.d / 2;
                assert.ok(part.z - reach > counterEnd, `a coat overlaps the counter at z ${z}`);
            }
        }
    }
});

test('the street is drawn only near the entrance (with hysteresis) and the outdoors amount eases', () => {
    const { window } = loadClassic('js/cityDistrict.js');
    window.VenueLayout = loadClassic('js/venueDressing.js').window.VenueLayout;
    const toggles = [];
    const pos = { x: 0, y: 1.7, z: -15 };
    const club = Object.assign({
        _cityRoot: { setEnabled: value => toggles.push(value) },
        _cityVisible: true,
        _cityWarm: true,
        _playerCamera: () => ({ globalPosition: pos })
    }, window.CityDistrict);
    const at = (z, x = 0) => { pos.z = z; pos.x = x; club.updateCityDistrict(1 / 60); };

    at(-15);
    assert.deepEqual(toggles, [], 'nothing is hidden while the materials are still compiling');
    club._cityWarm = false;
    at(-15);
    assert.deepEqual(toggles, [false], 'the street is hidden deep in the club');
    at(-9);
    assert.deepEqual(toggles, [false], 'still hidden between the two thresholds');
    at(-7);
    assert.deepEqual(toggles, [false, true], 'shown near the entrance');
    at(-9);
    at(-9.9);
    assert.deepEqual(toggles, [false, true], 'hysteresis: it does not flicker around one threshold');
    at(-11);
    assert.deepEqual(toggles, [false, true, false]);
    at(-3, -14.2);
    assert.equal(club._cityVisible, false, 'restroom walls block the street');
    at(-2, 10.85);
    assert.equal(club._cityVisible, false, 'the bar-side front wall blocks the street');
    at(-7, 0);
    assert.equal(club._cityVisible, true, 'the approach to the entrance remains visible');
    at(-9.2, -2.8);
    assert.equal(club._cityVisible, true, 'do not hide a potentially visible doorway at the dance preset');
    at(3, 0);
    assert.equal(club._cityVisible, true, 'the entrance stair must always show the street');
    at(12, -30);
    assert.equal(club._cityVisible, true, 'the avenue remains visible off the centre line');

    // Outdoors: the amount rises smoothly to 1 and falls back, never jumping.
    let previous = club._exterior || 0;
    pos.x = 0; pos.z = 12;
    for (let i = 0; i < 90; i++) {
        club.updateCityDistrict(1 / 30);
        assert.ok(club._exterior - previous < 0.2, 'the outdoors amount jumped');
        previous = club._exterior;
    }
    assert.ok(club._exterior > 0.95);
    pos.z = -10;
    for (let i = 0; i < 90; i++) club.updateCityDistrict(1 / 30);
    assert.ok(club._exterior < 0.05);
});

test('street visibility retains every sight line through the measured entrance and street door', () => {
    const { window } = loadClassic('js/cityDistrict.js');
    window.VenueLayout = loadClassic('js/venueDressing.js').window.VenueLayout;
    const V = window.VenueLayout.vestibule, C = window.CityLayout;
    for (let z = -20; z < V.wallZ; z += 0.5) {
        for (let x = -16; x <= 16; x += 0.5) {
            for (const doorX of [-C.doorHalfWidth, 0, C.doorHalfWidth]) {
                const atEntrance = x + (doorX - x) * (V.wallZ - z) / (C.doorZ - z);
                if (Math.abs(atEntrance) <= V.clubDoorHalfWidth) {
                    assert.equal(C.canSeeStreet(x, z), true, `visible street culled at ${x}, ${z}`);
                }
            }
        }
    }
});
test('city materials are opaque, budgeted and never frozen; only the road paint is alpha-tested', () => {
    const BABYLON = { PBRMaterial: { PBRMATERIAL_OPAQUE: 0, PBRMATERIAL_ALPHATEST: 1 }, Material: { AllDirtyFlag: 0xff } };
    const { window } = loadClassic('js/cityDistrict.js', { BABYLON });
    const make = name => ({ name, alpha: 0.5, transparencyMode: 2, markAsDirty() {}, isFrozen: false });
    const materials = ['brick', 'trim', 'metal', 'windows', 'decals'].map(make);
    const club = Object.assign({ maxLights: 3 }, window.CityDistrict);
    club._styleCityMaterials(materials);
    for (const material of materials) {
        assert.equal(material.maxSimultaneousLights, 3, `${material.name} must obey the device light budget`);
        assert.equal(material.isFrozen, false, 'lit materials stay unfrozen');
        if (material.name === 'decals') {
            assert.equal(material.transparencyMode, 1, 'road paint is a cut-out');
        } else {
            assert.equal(material.transparencyMode, 0, `${material.name} must be opaque`);
            assert.equal(material.alpha, 1);
            assert.equal(material.needAlphaBlending(), false);
        }
    }
    assert.ok(materials.find(m => m.name === 'windows').emissiveIntensity > 1, 'lit rooms must glow');
});

test('the baked street is small, opaque and cheap to draw', () => {
    const path = 'js/models/city/downtown.glb';
    const json = readGlbJson(path);
    const bytes = readFileSync(join(ROOT, path)).length;
    assert.ok(bytes < 8 * 1024 * 1024, `${(bytes / 1048576).toFixed(1)} MB is too heavy a download`);
    assert.deepEqual([...json.extensionsRequired].sort(), ['EXT_texture_webp', 'KHR_mesh_quantization']);
    assert.ok(json.materials.length <= 8, `${json.materials.length} materials: merge tints into vertex colour`);
    for (const material of json.materials) {
        if (material.name === 'decals') assert.equal(material.alphaMode, 'MASK', 'road paint is a cut-out, never a blend');
        else assert.ok(!material.alphaMode || material.alphaMode === 'OPAQUE', `${material.name} must be opaque (VR rejects blending)`);
    }
    assert.ok(json.images.every(image => image.mimeType === 'image/webp'));
    const imageBytes = json.images.reduce((sum, image) => sum + json.bufferViews[image.bufferView].byteLength, 0);
    assert.ok(imageBytes < 3 * 1048576, `${(imageBytes / 1048576).toFixed(1)} MB of textures`);

    const primitives = json.meshes.flatMap(mesh => mesh.primitives);
    const triangles = primitives.reduce((sum, primitive) => sum + json.accessors[primitive.indices].count / 3, 0);
    assert.ok(triangles <= 160000, `${Math.round(triangles)} triangles`);
    assert.ok(primitives.length <= 70, `${primitives.length} draws when the whole street is in view`);
    // Every building is its own culled mesh set; the street is one.
    const names = json.nodes.map(node => node.name);
    assert.ok(names.includes('street'));
    assert.ok(names.filter(name => /^(far|near[LR])\d+$/.test(name)).length >= 8, 'the buildings are missing');
    assert.deepEqual(names.filter(name => /^parked(Car|Taxi)/.test(name)).sort(),
        ['parkedCarEast', 'parkedCarWest', 'parkedTaxi'], 'three baked parked cars are missing');
    assert.deepEqual(names.filter(name => /^streetBin/.test(name)).sort(),
        ['streetBinEntrance', 'streetBinQueue'], 'the two street bins are missing');
    assert.ok(names.includes('entrancePlant'), 'the entrance plant is missing');
    const node = name => json.nodes.find(item => item.name === name);
    for (const name of ['parkedCarWest', 'parkedTaxi']) {
        const { min, max } = node(name).extras;
        assert.ok(min[2] >= 9.25 && max[2] <= 12, `${name} is not parked against the near kerb`);
    }
    {
        const { min, max } = node('parkedCarEast').extras;
        assert.ok(min[2] >= 18.5 && max[2] <= 21.25, 'parkedCarEast is not parked against the far kerb');
    }
    for (const x of [0, -36, 36]) {
        for (const name of ['parkedCarWest', 'parkedCarEast', 'parkedTaxi']) {
            const { min, max } = node(name).extras;
            assert.ok(x < min[0] - 1 || x > max[0] + 1, `${name} blocks the crosswalk at x=${x}`);
        }
    }
    assert.ok(node('entrancePlant').extras.max[0] < -1.9, 'the plant narrows the street doorway');
    // The kit's own 4096 px (and bigger) PNGs must not have been carried over.
    assert.ok(json.images.length <= 16);
    assert.match(readFileSync(join(ROOT, 'ASSETS.md'), 'utf8'), /Downtown City MegaKit/);
});

test('the street door is shut until the street has loaded, then a person can walk through it', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    const material = name => new BABYLON.StandardMaterial(name, scene);
    const log = { info() {}, warn() {} };
    const club = Object.assign({
        scene,
        materialFactory: {
            getPreset: material, createStandardMaterial: material,
            createPBRMaterial: name => new BABYLON.PBRMaterial(name, scene)
        },
        lightFactory: { createPointLight: (name, position) => new BABYLON.PointLight(name, position, scene) },
        textureLoader: null,
        concreteTextures: null,
        _applyWorldUVs() {}
    }, loadClassic('js/venueDressing.js', { BABYLON, log }).window.VenueDressing,
    loadClassic('js/cityDistrict.js', { BABYLON, log }).window.CityDistrict);
    club.createEntranceArea();
    const S = loadClassic('js/venueDressing.js').window.VenueLayout.vestibule.streetLevel;

    // A person's torso at street level, walking from the top of the entrance stair toward the street.
    const blocked = (x, y) => {
        const hit = scene.pickWithRay(new BABYLON.Ray(new BABYLON.Vector3(x, S + y, 4.5), new BABYLON.Vector3(0, 0, 1), 3),
            mesh => mesh.checkCollisions && mesh.isEnabled());
        return !!(hit && hit.hit);
    };
    for (const x of [-1.2, -0.4, 0, 0.4, 1.2]) assert.ok(blocked(x, 1.2), `the shut door lets x=${x} through`);
    assert.equal(club._streetDoor.open, false);
    assert.ok(club._streetDoor.meshes.every(mesh => mesh && mesh.isEnabled()), 'the glass leaves are drawn while the door is shut');

    club._cityRoot = {}; // the street has arrived
    club._openStreetDoor();
    assert.equal(club._streetDoor.open, true);
    assert.ok(club._streetDoor.meshes.every(mesh => !mesh.isEnabled()), 'the leaves and bars go when the door opens');
    for (const x of [-1.2, -0.4, 0, 0.4, 1.2]) {
        for (const y of [0.3, 1.2, 2.2]) assert.ok(!blocked(x, y), `the open door still blocks (x=${x}, y=${y})`);
    }
    // The wall around the doorway is still a wall.
    for (const x of [-3.5, 2.4, 3.5]) assert.ok(blocked(x, 1.2), `the street wall has a hole at x=${x}`);
    assert.ok(blocked(0, 3.4), 'the lintel is missing');
    assert.ok(blocked(1.6, 1.2), 'the door frame is not solid');
    scene.dispose();
});

/** The entrance built in the real (headless) Babylon, as the street-door test does. */
function buildEntrance() {
    const BABYLON = require('../js/vendor/babylon.js');
    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    const material = name => new BABYLON.StandardMaterial(name, scene);
    const log = { info() {}, warn() {} };
    const { window } = loadClassic('js/venueDressing.js', { BABYLON, log });
    const club = Object.assign({
        scene,
        materialFactory: {
            getPreset: material, createStandardMaterial: material,
            createPBRMaterial: name => new BABYLON.PBRMaterial(name, scene)
        },
        lightFactory: { createPointLight: (name, position) => new BABYLON.PointLight(name, position, scene) },
        textureLoader: null,
        concreteTextures: null,
        _applyWorldUVs() {}
    }, window.VenueDressing);
    club.createEntranceArea();
    const firstHit = (from, dir, length, predicate = mesh => mesh.checkCollisions && mesh.isEnabled()) => {
        const hit = scene.pickWithRay(new BABYLON.Ray(new BABYLON.Vector3(...from), new BABYLON.Vector3(...dir), length), predicate);
        return hit && hit.hit ? hit : null;
    };
    return { BABYLON, scene, club, layout: window.VenueLayout.vestibule, firstHit };
}

test('the entrance is a stair down from the street: comfortable, solid, carpeted and railed', () => {
    const { scene, club, layout, firstHit } = buildEntrance();
    const { streetLevel: S, stair } = layout;
    const rise = S / stair.steps, tread = (stair.zTop - stair.zBottom) / (stair.steps - 1);
    // A stair people can walk: rise 15-19 cm, going 26-32 cm, and 2R + G in the comfortable 60-66 cm band.
    assert.ok(rise >= 0.15 && rise <= 0.19, `rise ${rise.toFixed(3)} m`);
    assert.ok(tread >= 0.26 && tread <= 0.32, `going ${tread.toFixed(3)} m`);
    assert.ok(2 * rise + tread >= 0.6 && 2 * rise + tread <= 0.66, `2R + G = ${(2 * rise + tread).toFixed(3)} m`);

    const steps = club._vestibuleStair;
    assert.ok(steps && steps.checkCollisions, 'the stair must be solid (the desktop camera climbs it by collision)');
    assert.equal(steps.collisionGroup, 2, 'the headset follows the stair, it does not collide with it');
    const onStair = mesh => mesh === steps;
    for (let i = 1; i < stair.steps; i++) {
        const z = stair.zBottom + (i - 0.5) * tread;
        for (const x of [-1.5, 0, 1.5]) {
            const hit = firstHit([x, S + 2, z], [0, -1, 0], S + 3, onStair);
            assert.ok(hit && Math.abs(hit.pickedPoint.y - i * rise) < 0.005, `tread ${i} at x ${x} is at ${hit && hit.pickedPoint.y.toFixed(3)}, not ${(i * rise).toFixed(3)}`);
            // The walking surface never sits more than a riser off the tread underfoot.
            assert.ok(Math.abs(layout.walkLevel(x, z) - i * rise) <= rise, `walk level ${layout.walkLevel(x, z).toFixed(3)} over tread ${i}`);
        }
    }
    // The top landing is at street level, and the treads are a teleport floor.
    assert.ok(Math.abs(firstHit([0, S + 2, 5.5], [0, -1, 0], 3, onStair).pickedPoint.y - S) < 0.005);
    assert.ok(club._vestibuleFloor, 'the landings and galleries are a floor');

    // From either gallery, the stairwell is railed off at its side and at the gallery's front edge.
    for (const side of [-1, 1]) {
        assert.ok(firstHit([side * 2.8, S + 0.6, 3.0], [-side, 0, 0], 1.2), `the ${side < 0 ? 'left' : 'right'} gallery has no rail over the stair`);
        assert.ok(firstHit([side * 2.8, S + 0.6, 2.0], [0, 0, -1], 1.5), `the ${side < 0 ? 'left' : 'right'} gallery has no rail at its front`);
        // Going down the stair, the gallery walls are its sides.
        assert.ok(firstHit([0, 1.2, 2.5], [side, 0, 0], 1.85), 'the stairwell has no side wall');
    }
    // Nothing collidable on the way in from the club's doorway to the bottom step, or up the middle of the flight
    // just over the treads.
    assert.equal(firstHit([0, 1.0, -0.5], [0, 0, 1], 1.3), null, 'something blocks the landing at the foot of the stair');
    assert.equal(firstHit([0, 0.4, stair.zBottom + 0.1], [0, 1, 0], S + 1.5, mesh => mesh.checkCollisions && mesh !== steps && mesh.isEnabled()), null,
        'something hangs over the stair');
    // The carpet runs down the flight.
    const carpet = scene.getMeshByName('vestibuleCarpet');
    assert.ok(carpet && carpet.getBoundingInfo().boundingBox.maximumWorld.y > S, 'the carpet does not climb to the street');
    scene.dispose();
});

test('walking surfaces: the club floor, the entrance stair, its galleries and the street, joined to the balcony', () => {
    const layout = loadClassic('js/venueDressing.js').window.VenueLayout.vestibule;
    const { streetLevel: S, stair } = layout;
    assert.equal(layout.walkLevel(0, -12), null, 'inside the club the mezzanine and the floor decide');
    assert.equal(layout.walkLevel(0, 0.5), 0, 'the landing at the club\'s doorway is the club floor');
    let last = -1;
    for (let z = stair.zBottom; z <= stair.zTop + 1e-9; z += 0.1) {
        const level = layout.walkLevel(0, z);
        assert.ok(level >= last, `the stair goes down at z ${z.toFixed(2)}`);
        last = level;
    }
    assert.ok(Math.abs(last - S) < 0.1, 'the stair does not reach the street');
    for (const [x, z, what] of [[0, 5.5, 'the top landing'], [2.8, 3, 'the coat-check gallery'], [-2.8, 1.2, 'the ticket gallery'],
        [0, 6.15, 'the street doorway'], [0, 9, 'the pavement'], [10, 3, 'the forecourt beside the vestibule'], [30, 20, 'down the avenue']]) {
        assert.equal(layout.walkLevel(x, z), S, `${what} is not at street level`);
    }

    const { window } = loadClassic('js/mezzanine.js');
    window.VenueLayout = { vestibule: layout };
    const club = Object.assign({}, window.Mezzanine);
    const mezz = window.MezzanineLayout;
    assert.equal(club._walkSurfaceLevel(0, -12, 0), 0, 'the dance floor');
    assert.equal(club._walkSurfaceLevel(-11, -14, mezz.deck.top), mezz.deck.top, 'the balcony');
    assert.equal(club._walkSurfaceLevel(0, 9, 0), S, 'the street, whatever the last level');
    assert.ok(club._walkSurfaceLevel(0, 3, 1.2) > 0.5 && club._walkSurfaceLevel(0, 3, 1.2) < S - 0.5, 'half-way down the entrance stair');
});

// ---------------------------------------------------------------------------
// Seeking, the VR Music page, and the DJ that follows the podcast
// ---------------------------------------------------------------------------

function fakeAudio({ duration = 3600, currentTime = 0, paused = false, seekable = true } = {}) {
    return {
        duration, currentTime, paused, ended: false, src: 'https://x/e.mp3',
        seekable: { length: seekable ? 1 : 0 },
        play() { this.paused = false; return Promise.resolve(); },
        pause() { this.paused = true; },
        removeAttribute(name) { if (name === 'src') this.src = ''; },
        load() {}
    };
}

test('playback position: a set can be seeked, a live stream cannot, and a seek never jumps to the very end', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);

    assert.deepEqual({ ...club.getPlaybackInfo() }, { seekable: false, position: 0, duration: 0, playing: false }, 'nothing loaded');
    assert.equal(club.seekAudioTo(30), false);
    assert.equal(club.seekAudioBy(30), false);

    club.audioElement = fakeAudio({ duration: Infinity });
    assert.equal(club.getPlaybackInfo().seekable, false, 'a live stream has no length');
    assert.equal(club.seekAudioTo(30), false);
    assert.equal(club.audioElement.currentTime, 0, 'a live stream must not be touched');
    club.audioElement = fakeAudio({ duration: NaN });
    assert.equal(club.getPlaybackInfo().seekable, false, 'metadata has not arrived yet');
    club.audioElement = fakeAudio({ seekable: false });
    assert.equal(club.getPlaybackInfo().seekable, false, 'the browser says there is no seekable range');

    const audio = club.audioElement = fakeAudio({ duration: 3600, currentTime: 100 });
    assert.deepEqual({ ...club.getPlaybackInfo() }, { seekable: true, position: 100, duration: 3600, playing: true });
    assert.equal(club.seekAudioTo(1800), true);
    assert.equal(audio.currentTime, 1800);
    club.seekAudioBy(-30);
    assert.equal(audio.currentTime, 1770);
    club.seekAudioBy(60);
    assert.equal(audio.currentTime, 1830);
    club.seekAudioBy(-99999);
    assert.equal(audio.currentTime, 0, 'back past the start stops at the start');
    club.seekAudioBy(99999);
    assert.equal(audio.currentTime, 3599, 'forward past the end stops a second short: seeking to the very end would fire "ended"');
    club.seekAudioFraction(0.5);
    assert.equal(audio.currentTime, 1800);
    club.seekAudioFraction(-3);
    assert.equal(audio.currentTime, 0);
    club.seekAudioFraction(7);
    assert.equal(audio.currentTime, 3599);
    for (const bad of [NaN, Infinity, undefined, 'x']) {
        audio.currentTime = 500;
        assert.equal(club.seekAudioTo(bad), false, String(bad));
        assert.equal(club.seekAudioFraction(bad), false, String(bad));
        assert.equal(audio.currentTime, 500);
    }
    // A short file: the clamp never goes negative.
    club.audioElement = fakeAudio({ duration: 0.5, currentTime: 0 });
    assert.equal(club.seekAudioTo(10), true);
    assert.equal(club.audioElement.currentTime, 0);
});

test('a seek or a pause by the room host is published; a guest never publishes; a local file is never shared', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const sent = [];
    const club = Object.create(window.VRClubUI.prototype);
    club.audioElement = fakeAudio({ duration: 3600, currentTime: 10 });
    club._audioKind = 'stream';
    club._audioStreamUrl = 'https://x/e.mp3';
    club.networkManager = { connected: true, isHost: () => true, sendMusic: message => sent.push({ ...message }) };

    club.seekAudioTo(900);
    assert.deepEqual(sent, [{ url: 'https://x/e.mp3', playing: true, position: 900 }]);
    club.toggleAudioPlayback();
    assert.equal(club.audioElement.paused, true);
    assert.deepEqual(sent.at(-1), { url: 'https://x/e.mp3', playing: false, position: 900 }, 'a pause is shared with its position');
    club.toggleAudioPlayback();
    assert.equal(club.audioElement.paused, false);
    assert.equal(sent.at(-1).playing, true);

    sent.length = 0;
    club.networkManager.isHost = () => false;
    club.seekAudioTo(100);
    assert.deepEqual(sent, [], 'a guest cannot publish music');
    club.networkManager.isHost = () => true;
    club._audioKind = 'file';
    club.seekAudioTo(200);
    assert.deepEqual(sent, [], 'a local file means nothing to other guests');
    club._audioKind = 'stream';
    club.networkManager.connected = false;
    club.seekAudioTo(300);
    assert.deepEqual(sent, [], 'not connected');

    // With no audio element the toggle explains itself instead of throwing.
    const quiet = Object.create(window.VRClubUI.prototype);
    let message = '';
    quiet.showErrorMessage = text => { message = text; };
    assert.equal(quiet.toggleAudioPlayback(), false);
    assert.match(message, /No music yet/);
});

test('the VR seek bar maps a pointer position to a fraction, drags and commits on release', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/10-ui.js', { BABYLON, VRClubAnimationFinish: class {} });
    window.AudioUtils = loadClassic('js/audioUtils.js').window.AudioUtils;
    const scene = new BABYLON.Scene(new BABYLON.NullEngine());
    const mesh = BABYLON.MeshBuilder.CreatePlane('seek', { width: 1.48, height: 0.28 }, scene);
    // The menu is world-locked where the guest looks: any position and yaw must map the same way.
    mesh.position.set(3, 1.5, -7);
    mesh.rotation.y = Math.PI / 3;
    mesh.computeWorldMatrix(true);

    const ctx = new Proxy({ measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop() {} }) }, {
        get: (target, key) => (key in target ? target[key] : () => {}), set: () => true
    });
    const club = Object.create(window.VRClubUI.prototype);
    club.audioElement = fakeAudio({ duration: 3000, currentTime: 600 });
    club.nowPlayingLabel = 'Resident / Episode 803';
    club._vrSeek = { mesh, width: 1.48, drag: null, texture: { getContext: () => ctx, update() {} } };
    let toast = '';
    club.showErrorMessage = text => { toast = text; };

    const { left, right, width } = window.VRClubUI.VR_SEEK_BAR_PX;
    const worldAt = fractionOfBar => {
        // The bar's pixel position -> the plane's local x -> a world point on the plane.
        const px = left + fractionOfBar * (right - left);
        const localX = (px / width - 0.5) * 1.48;
        return BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(localX, 0.03, 0), mesh.getWorldMatrix());
    };
    for (const f of [0, 0.25, 0.5, 0.9, 1]) {
        assert.ok(Math.abs(club._vrSeekFractionAt(worldAt(f)) - f) < 1e-6, `fraction ${f}`);
    }
    const bounds = mesh.getBoundingInfo().boundingBox;
    assert.equal(club._vrSeekFractionAt(BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(-0.74, 0, 0), mesh.getWorldMatrix())), 0, 'the left margin clamps to the start');
    assert.equal(club._vrSeekFractionAt(BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0.74, 0, 0), mesh.getWorldMatrix())), 1, 'the right margin clamps to the end');
    assert.equal(club._vrSeekFractionAt(null), null);
    assert.ok(bounds);

    // Press, drag, release: nothing moves until the release, then the audio goes where the last pointer was.
    club._beginVRSeek({ pickedPoint: worldAt(0.2) });
    assert.equal(club.audioElement.currentTime, 600, 'pressing must not seek yet');
    assert.ok(Math.abs(club._vrSeek.drag.fraction - 0.2) < 1e-6);
    club._moveVRSeek({ hit: true, pickedMesh: { not: 'the bar' }, pickedPoint: worldAt(0.9) });
    assert.ok(Math.abs(club._vrSeek.drag.fraction - 0.2) < 1e-6, 'a ray that left the bar does not move the thumb');
    club._moveVRSeek({ hit: false });
    club._moveVRSeek({ hit: true, pickedMesh: mesh, pickedPoint: worldAt(0.75) });
    assert.ok(Math.abs(club._vrSeek.drag.fraction - 0.75) < 1e-6);
    club._endVRSeek();
    assert.equal(club._vrSeek.drag, null);
    assert.ok(Math.abs(club.audioElement.currentTime - 2250) < 0.01, '0.75 of 3000 s');
    club._endVRSeek(); // a stray pointer-up is harmless
    assert.ok(Math.abs(club.audioElement.currentTime - 2250) < 0.01);

    // A live stream has nothing to seek in.
    club.audioElement = fakeAudio({ duration: Infinity });
    club._beginVRSeek({ pickedPoint: worldAt(0.5) });
    assert.equal(club._vrSeek.drag, null);
    assert.match(toast, /live stream/i);
    scene.dispose();
});

test('the VR Music page: its seek row is free, every button is wired, and the actions use the shared player', async () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    window.Podcasts = loadPodcasts();
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);

    const home = club._vrQuickMenuPageDefinitions('home');
    assert.ok(home.some(item => item && item.target === 'music'), 'the home page must reach the Music page');
    for (const page of ['home', 'lights', 'effects', 'comfort', 'crowd', 'travel', 'show', 'showSections', 'music', 'musicSources']) {
        assert.ok(club._vrQuickMenuPageDefinitions(page).length <= 12, `${page} has more buttons than the menu has slots`);
    }
    const music = club._vrQuickMenuPageDefinitions('music');
    assert.deepEqual([...music.slice(0, 3)], [null, null, null], 'the first row belongs to the seek bar');
    assert.deepEqual([...music.slice(3).map(item => item.action)],
        ['seek', 'playPause', 'seek', 'sourceStep', 'stop', 'sourceStep', 'page', 'back', 'close']);
    assert.deepEqual([...music.filter(item => item && item.action === 'seek').map(item => item.delta)], [-60, 60]);
    assert.deepEqual([...music.filter(item => item && item.action === 'sourceStep').map(item => item.delta)], [-1, 1]);
    const sources = club._vrQuickMenuPageDefinitions('musicSources');
    assert.ok(sources.some(item => item && item.action === 'folderMode'), 'folder order/shuffle is available in VR');
    assert.ok(sources.some(item => item && item.action === 'musicSetup'), 'VR can exit to the system URL/file/folder picker');

    // Actions.
    const log = [];
    const player = {
        current: () => ({ name: 'My set' }),
        step: delta => { log.push(['step', delta]); },
        play: async () => { log.push(['play']); }
    };
    const toasts = [];
    Object.assign(club, {
        musicLibrary: player,
        _refreshVRQuickMenu() {},
        showErrorMessage: text => toasts.push(text),
        seekAudioBy: delta => { log.push(['seekBy', delta]); return true; },
        toggleAudioPlayback: () => { log.push(['toggle']); return true; },
        stopAudioPlayback: () => { log.push(['stop']); return true; },
        stepAudioSource: async delta => { log.push(['sourceStep', delta]); return true; },
        setLocalPlaylistShuffle: value => { log.push(['shuffle', value]); return true; }
    });
    await club._runVRMusicAction({ action: 'seek', delta: -60 });
    await club._runVRMusicAction({ action: 'playPause' });
    await club._runVRMusicAction({ action: 'stop' });
    await club._runVRMusicAction({ action: 'sourceStep', delta: 1 });
    await club._runVRMusicAction({ action: 'folderMode' });
    await club._runVRMusicAction({ action: 'savedSet' });
    assert.deepEqual(log, [['seekBy', -60], ['toggle'], ['stop'], ['sourceStep', 1], ['shuffle', true], ['play']]);

    // Failures are reported, never thrown; a missing player is explained.
    player.play = async () => { throw new Error('feed down'); };
    await club._runVRMusicAction({ action: 'savedSet' });
    assert.match(toasts.at(-1), /feed down/);
    club.musicLibrary = null;
    await club._runVRMusicAction({ action: 'savedSet' });
    assert.match(toasts.at(-1), /not ready/);
    club.seekAudioBy = () => false;
    await club._runVRMusicAction({ action: 'seek', delta: 60 });
    assert.match(toasts.at(-1), /Nothing to seek/);

    // The page's button states.
    club.musicLibrary = player;
    assert.equal(club._vrQuickMenuButtonValue({ action: 'savedSet' }, true), 'MY SET');
    club.audioElement = fakeAudio({ paused: true });
    assert.equal(club._vrQuickMenuButtonValue({ action: 'playPause' }, club._isVRQuickMenuButtonActive({ action: 'playPause' })), 'PAUSED');
    club.audioElement.paused = false;
    assert.equal(club._vrQuickMenuButtonValue({ action: 'playPause' }, club._isVRQuickMenuButtonActive({ action: 'playPause' })), 'PLAYING');
});

test('VR saved-set recovery is personal and requires confirmation before erasing', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    const club = Object.create(window.VRClubUI.prototype);
    const messages = [];
    let resets = 0;
    Object.assign(club, {
        musicLibrary: { readError: 'unreadable', retrySavedSets: () => false, resetUnreadableSets: () => { resets++; } },
        _vrQuickMenuPage: 'musicSources',
        _showVRQuickMenuPage() {},
        showErrorMessage: message => messages.push(message),
        isFollowingHost: () => true
    });
    const definitions = club._vrQuickMenuPageDefinitions('musicSources');
    assert.ok(definitions.length <= 12);
    const retry = definitions.find(button => button?.action === 'retrySavedSets');
    const reset = definitions.find(button => button?.action === 'resetSavedSets');
    assert.ok(retry && reset);
    assert.equal(club._isHostOwnedVRButton(reset), false);
    club._activateVRQuickMenuButton(retry);
    assert.match(messages.at(-1), /not changed/);
    club._activateVRQuickMenuButton(reset);
    assert.equal(resets, 0);
    assert.match(messages.at(-1), /permanently erase/);
    club._activateVRQuickMenuButton(reset);
    assert.equal(resets, 1);
});

test('a local folder filters audio, plays in natural filename order, wraps, and can shuffle without losing the current track', async () => {
    const randomMath = Object.create(Math);
    randomMath.random = () => 0;
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, Math: randomMath });
    const club = Object.create(window.VRClubUI.prototype);
    const played = [];
    const listeners = {};
    club.guardHostControl = () => true;
    club.showErrorMessage = assert.fail;
    club.startAudioFromFile = async (file, options) => {
        assert.equal(options.fromPlaylist, true);
        played.push(file.name);
        club._audioKind = 'file';
        club.audioElement = {
            addEventListener(type, listener) { listeners[type] = listener; }
        };
        return club.audioElement;
    };
    const files = [
        { name: 'track10.mp3', type: 'audio/mpeg', webkitRelativePath: 'Set/track10.mp3' },
        { name: 'cover.jpg', type: 'image/jpeg', webkitRelativePath: 'Set/cover.jpg' },
        { name: 'track2.mp3', type: '', webkitRelativePath: 'Set/track2.mp3' },
        { name: 'notes.txt', type: '', webkitRelativePath: 'Set/notes.txt' },
        { name: 'intro.flac', type: '', webkitRelativePath: 'Set/intro.flac' }
    ];

    const first = await club.startAudioFolder(files, { shuffle: false });
    assert.equal(first.name, 'intro.flac');
    assert.deepEqual(played, ['intro.flac']);
    assert.equal(club._localPlaylist.files.length, 3, 'non-audio folder files are ignored');
    await club.stepAudioSource(1);
    await club.stepAudioSource(1);
    await club.stepAudioSource(1);
    assert.deepEqual(played, ['intro.flac', 'track2.mp3', 'track10.mp3', 'intro.flac'], 'next wraps in natural order');
    await club.stepAudioSource(-1);
    assert.equal(played.at(-1), 'track10.mp3', 'previous wraps backwards');
    assert.equal(typeof listeners.ended, 'function', 'folder completion advances automatically');

    const current = club._localPlaylist.order[club._localPlaylist.position];
    assert.equal(club.setLocalPlaylistShuffle(true), true);
    assert.equal(club._localPlaylist.order[club._localPlaylist.position], current, 'changing mode does not interrupt the current track');
    assert.equal(new Set(club._localPlaylist.order).size, 3, 'shuffle keeps every track exactly once');
});

test('stop pauses media, returns finite audio to the start, and source stepping selects then plays a saved URL', async () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} });
    const club = Object.create(window.VRClubUI.prototype);
    const sent = [];
    club.guardHostControl = () => true;
    club.audioElement = fakeAudio({ duration: 600, currentTime: 241, paused: false });
    club._audioKind = 'stream';
    club._shareAudioPosition = playing => sent.push(playing);
    assert.equal(club.stopAudioPlayback(), true);
    assert.equal(club.audioElement.paused, true);
    assert.equal(club.audioElement.currentTime, 0);
    assert.deepEqual(sent, [false]);

    club.audioElement = fakeAudio({ duration: Infinity, paused: false });
    club._audioStreamUrl = 'https://x/live';
    assert.equal(club.stopAudioPlayback(), true);
    assert.equal(club.audioElement.src, '', 'stopping a live stream disconnects its media request');
    assert.equal(club._stoppedAudioSource.src, 'https://x/live');
    club._setAudioSrc = src => { club.audioElement.src = src; };
    club.audioContext = null;
    club.setAudioPlayback(true);
    assert.equal(club.audioElement.src, 'https://x/live', 'Play reconnects a stopped live stream');
    assert.equal(club.audioElement.paused, false);

    const actions = [];
    club._localPlaylist = null;
    club.musicLibrary = {
        step: delta => actions.push(['select', delta]),
        play: async () => { actions.push(['play']); return true; }
    };
    assert.equal(await club.stepAudioSource(-1), true);
    assert.deepEqual(actions, [['select', -1], ['play']], 'changing a saved source starts it immediately');
});

test('clock labels read h:mm:ss and survive garbage', () => {
    const { AudioUtils } = loadClassic('js/audioUtils.js').window;
    assert.equal(AudioUtils.formatClock(0), '0:00');
    assert.equal(AudioUtils.formatClock(65), '1:05');
    assert.equal(AudioUtils.formatClock(3599), '59:59');
    assert.equal(AudioUtils.formatClock(3725), '1:02:05');
    assert.equal(AudioUtils.formatClock(10 * 3600 + 5), '10:00:05');
    for (const bad of [NaN, Infinity, -5, null, undefined, 'x']) assert.equal(AudioUtils.formatClock(bad), bad === Infinity ? '0:00' : '0:00', String(bad));
});

test('generic DJs: one load per DJ, a clean swap, queued switches and safe ids', async () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;

    // The looks: two people, each with its own file, height and tints; unknown ids are refused as own keys only.
    assert.deepEqual(Object.keys(Crowd.DJ_LOOKS), ['male', 'female']);
    assert.match(Crowd.DJ_LOOKS.male.url, /club-dj-male\.glb$/);
    assert.match(Crowd.DJ_LOOKS.female.url, /club-dj-female\.glb$/);
    for (const bad of ['__proto__', 'constructor', 'toString', '', null, undefined, 7]) assert.equal(Crowd.djLook(bad), null, String(bad));
    const hair = id => Crowd.DJ_LOOKS[id].hair;
    // Hernan Cattaneo: half-long dark brown hair. Miss Melera: long light blond hair (their press photos).
    assert.ok(hair('male').r < 0.35 && hair('male').g < 0.2 && hair('male').b < 0.12 && hair('male').r > hair('male').b);
    assert.ok(hair('female').r > 0.8 && hair('female').g > 0.7 && hair('female').b > 0.45 && hair('female').r > hair('female').b);
    assert.ok(Crowd.DJ_LOOKS.male.garment.r < 0.15);
    const tee = Crowd.DJ_LOOKS.female.garment;
    assert.ok(tee.r >= 0.1 && tee.r < 0.2, 'the fictional female DJ wears a charcoal tee inspired by the supplied reference');

    const spawned = [], disposed = [], loads = [];
    let initDone;
    const club = Object.create(Crowd.prototype);
    Object.assign(club, {
        npcAvatars: [{ name: 'dancer0' }],
        _disposed: false,
        initPromise: new Promise(resolve => { initDone = resolve; }),
        async _loadAvatarSource(url, garment, hairColour) { loads.push([url, garment, hairColour]); return { url }; },
        _spawnAvatar(container, name, position, facing, height, speed, options) {
            const root = { enabled: true, isEnabled() { return this.enabled; }, setEnabled(value) { this.enabled = value; } };
            const collider = { enabled: true, setEnabled(value) { this.enabled = value; },
                dispose: () => disposed.push(`collider:${container.url}`) };
            const npc = { name, root, collider };
            club.npcAvatars.push(npc);
            spawned.push({ url: container.url, height, speed, clip: options.clip, y: position.y, z: position.z });
            return { dispose: () => disposed.push(`entry:${container.url}`) };
        },
        _refreshContactShadows() { club.shadowRefreshes = (club.shadowRefreshes || 0) + 1; },
        _refreshShadowCasters() {}
    });

    // A switch requested while the club is still being built waits for init and does not race it.
    const early = club.setDJ('female');
    await flush();
    assert.equal(spawned.length, 0, 'the DJ must wait for the club to finish building');
    initDone();
    assert.equal(await early, true);
    assert.equal(spawned.length, 1);
    assert.deepEqual({ ...spawned[0] }, { url: Crowd.DJ_LOOKS.female.url, height: 1.68, speed: 0.55, clip: 'Idle_Loop', y: 0.5, z: -19.4 });
    assert.equal(club.npcAvatars.filter(npc => npc.name === 'djPerformer').length, 1);

    // The same DJ again does nothing; the other one replaces the first completely.
    assert.equal(await club.setDJ('female'), true);
    assert.equal(spawned.length, 1);
    assert.equal(await club.setDJ('male'), true);
    assert.equal(spawned.length, 2);
    assert.equal(club.npcAvatars.filter(npc => npc.name === 'djPerformer').length, 1, 'exactly one DJ at the decks');
    assert.deepEqual(disposed, [`collider:${Crowd.DJ_LOOKS.female.url}`, `entry:${Crowd.DJ_LOOKS.female.url}`], 'the previous DJ is disposed entirely');
    assert.equal(club._djId, 'male');
    assert.ok(club.shadowRefreshes >= 2, 'the contact shadow follows the new DJ');

    // Switching back reuses the loaded file; quick switches end on the last one.
    club.setDJ('female'); club.setDJ('male'); await club.setDJ('female');
    assert.equal(club._djId, 'female');
    assert.equal(loads.length, 2, 'each DJ file is loaded once');
    assert.deepEqual(loads.map(load => load[0]), [Crowd.DJ_LOOKS.female.url, Crowd.DJ_LOOKS.male.url]);
    assert.equal(loads[0][1], Crowd.DJ_LOOKS.female.garment);
    assert.equal(loads[0][2], Crowd.DJ_LOOKS.female.hair);

    club.performingAsDJ = true;
    assert.equal(await club.setDJ('male'), true);
    const resident = club.npcAvatars.find(npc => npc.name === 'djPerformer');
    assert.equal(resident.root.enabled, false, 'a newly selected resident stays hidden during a performance');
    assert.equal(resident.collider.enabled, false);
    club.performingAsDJ = false;
    club._applyDJVisibility();
    assert.equal(resident.root.enabled, true);
    assert.equal(resident.collider.enabled, true);
    await club.setDJ('female');

    // Refused ids leave the DJ alone; a failed load keeps the current one; a disposed club does nothing.
    assert.equal(await club.setDJ('__proto__'), false);
    assert.equal(club._djId, 'female');
    delete club._djContainers['quaternius:male'];
    club._characterStyles.sources.delete(Crowd.DJ_LOOKS.male.url);
    club._loadAvatarSource = async () => null;
    assert.equal(await club.setDJ('male'), false, 'a DJ whose file cannot load never replaces the working one');
    assert.equal(club._djId, 'female');
    club._disposed = true;
    assert.equal(await club.setDJ('male'), false);

    // The generic choice is local and never reads a historical podcast preference.
    assert.equal(Object.create(Crowd.prototype)._initialDJId(), 'male');
    const store = new Map();
    window.Podcasts = loadPodcasts();
    const storage = { getItem: key => store.get(key) ?? null };
    window.localStorage = storage;
    const chooser = Object.create(Crowd.prototype);
    const withStorage = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {}, localStorage: storage });
    withStorage.window.Podcasts = window.Podcasts;
    const club2 = Object.create(withStorage.window.VRClubAudioCrowd.prototype);
    assert.equal(club2._initialDJId(), 'male');
    store.set('vrclub.questDJ', 'female');
    assert.equal(club2._initialDJId(), 'female');
    club2.gashouderDemo = true;
    assert.equal(club2._initialDJId(), 'male', 'the Resident demo starts with the male DJ');
    assert.equal(store.get('vrclub.questDJ'), 'female', 'the demo must not change the saved preference');
    store.set('vrclub.questDJ', 'personal');
    club2.hasCustomAvatarGlb = () => true;
    assert.equal(club2._initialDJId(), 'male', 'restoring an uploaded body must not restore a personal DJ over the demo');
    club2.gashouderDemo = false;
    assert.equal(club2._initialDJId(), 'personal', 'ordinary entry still respects the personal DJ');
    assert.ok(chooser);
});

test('a generic DJ choice persists while the DJ is hidden and applies when they return', async () => {
    const store = new Map();
    const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}, localStorage: storage
    });
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    let visible = false, loaded = 0;
    Object.assign(club, {
        _djId: 'male', npcAvatars: [],
        isPeopleVisible: () => visible,
        showErrorMessage: message => assert.fail(message),
        setDJ: async id => {
            if (!visible) return false;
            loaded++;
            club._djId = id;
            return true;
        }
    });
    assert.equal(await club.chooseDJ('female'), true);
    assert.equal(loaded, 0);
    assert.equal(store.get('vrclub.questDJ'), 'female');
    visible = true;
    club._applyDJVisibility();
    await Promise.resolve();
    assert.equal(loaded, 1);
    assert.equal(club._djId, 'female');
    await assert.rejects(club.chooseDJ('__proto__'), /Choose Male DJ/);
    club.setDJ = async () => false;
    await assert.rejects(club.chooseDJ('male'), /could not load/);
    assert.equal(store.get('vrclub.questDJ'), 'female');
});

test('a personal DJ uses only the locally loaded avatar and keeps the previous DJ on a rig failure', async () => {
    const saved = new Map();
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}, localStorage: storage
    });
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    let refused = false, disposed = 0;
    const container = { personal: true };
    Object.assign(club, {
        initPromise: Promise.resolve(), npcAvatars: [], _customAvatarContainer: container,
        _djWanted: 'male', _djId: 'male', _djCharacterStyle: 'quaternius',
        getCharacterStyle: () => 'quaternius', isPeopleVisible: () => true,
        showErrorMessage() {}, _refreshContactShadows() {}, _refreshShadowCasters() {},
        _spawnPerformingDJ(source, look) {
            assert.equal(source, container);
            assert.equal(look.personal, true);
            if (refused) return null;
            const npc = { name: 'djPerformer', collider: { dispose() {} } };
            this.npcAvatars.push(npc);
            return { dispose() { disposed++; } };
        }
    });
    const old = { name: 'djPerformer', collider: { dispose() { disposed++; } } };
    club.npcAvatars.push(old);
    club._djEntry = { dispose() { disposed++; } };
    assert.equal(await club.chooseDJ('personal'), true);
    assert.equal(saved.get('vrclub.questDJ'), 'personal');
    assert.equal(club._initialDJId(), 'personal');
    assert.equal(club.npcAvatars.length, 1);
    assert.notEqual(club.npcAvatars[0], old);
    assert.equal(disposed, 2);
    await assert.rejects(club.clearCustomAvatarGlb(), /another resident DJ/);
    club._djId = 'male';
    club._djWanted = 'male';
    refused = true;
    const current = club.npcAvatars[0];
    assert.equal(await club.setDJ('personal'), false);
    assert.equal(club._djWanted, 'male');
    assert.equal(club.npcAvatars[0], current);
    club._customAvatarContainer = null;
    assert.equal(await club.setDJ('personal'), false);
    assert.equal(club._initialDJId(), 'male');
});

test('avatar materials take their hair and jacket tints only where they belong', () => {
    const BABYLON = makeBabylonStub();
    BABYLON.Material = { MATERIAL_OPAQUE: 0 };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const material = name => ({ name, albedoColor: new BABYLON.Color3(1, 1, 1), albedoTexture: null });
    const [hair, brows, jacket, skin, eyes] = ['MI_Hair_2', 'MI_Hair_1', 'MI_Ranger', 'MI_Regular_Female', 'MI_Eyes'].map(material);
    const club = Object.create(window.VRClubAudioCrowd.prototype);
    Object.assign(club, { tierSettings: { anisotropy: 4 }, maxLights: 3 });
    club._prepareAvatarMaterials([hair, brows, jacket, skin, eyes], new BABYLON.Color3(0.1, 0.1, 0.1), new BABYLON.Color3(0.2, 0.1, 0.05));
    assert.deepEqual([hair, brows].map(m => [m.albedoColor.r, m.albedoColor.g, m.albedoColor.b]), [[0.2, 0.1, 0.05], [0.2, 0.1, 0.05]]);
    assert.deepEqual([jacket.albedoColor.r, jacket.albedoColor.g, jacket.albedoColor.b], [0.1, 0.1, 0.1]);
    for (const untouched of [skin, eyes]) assert.deepEqual([untouched.albedoColor.r, untouched.albedoColor.g, untouched.albedoColor.b], [1, 1, 1], `${untouched.name} must keep its own colour`);
    assert.ok([hair, jacket, skin].every(m => m.alpha === 1 && m.maxSimultaneousLights === 3), 'still opaque and budgeted');

    // The crowd's own loads pass no hair colour: their hair is untouched.
    const guestHair = material('MI_Hair_1');
    club._prepareAvatarMaterials([guestHair], null, null);
    assert.deepEqual([guestHair.albedoColor.r, guestHair.albedoColor.g, guestHair.albedoColor.b], [1, 1, 1]);
});

test('the DJ character files: one idle clip, six draws, the right hair, and the old DJ is gone', () => {
    const triangles = file => {
        const json = readGlbJson(`js/models/avatars/${file}`);
        return json.meshes.flatMap(mesh => mesh.primitives).reduce((sum, primitive) => sum + json.accessors[primitive.indices].count / 3, 0);
    };
    const files = {
        // Hernan Cattaneo: the guest file's beard is cut out and Hair_Long, shortened to shoulder length and with its
        // front (bangs and face-framing locks) removed, goes over the short cap (+548 triangles net). Both DJs wear the
        // 3,324-triangle headphones.
        'club-dj-male.glb': { from: 'club-guest-male.glb', extra: [3500, 4200], hair: 'Hair_SimpleParted' },
        'club-dj-female.glb': { from: 'club-guest-female.glb', extra: [3000, 3700], hair: 'Hair_Long' }
    };
    for (const [file, expected] of Object.entries(files)) {
        const json = readGlbJson(`js/models/avatars/${file}`);
        assert.deepEqual(json.animations.map(animation => animation.name), ['Idle_Loop'], `${file} must carry only the DJ's idle clip`);
        assert.ok(json.nodes.some(node => node.name === 'Eyes'), `${file} lost its eyes`);
        // Six draws, plus the headphones: a mesh skinned entirely to the Head joint, so they follow every head movement.
        assert.ok(json.meshes.reduce((sum, mesh) => sum + mesh.primitives.length, 0) <= 7, `${file} must stay within seven draws`);
        const headphones = json.nodes.find(node => node.name === 'Headphones');
        assert.ok(headphones && headphones.mesh !== undefined && headphones.skin === 0, `${file} has no headphones on its skeleton`);
        const headIndex = json.skins[0].joints.findIndex(joint => json.nodes[joint].name === 'Head');
        const attributes = json.meshes[headphones.mesh].primitives[0].attributes;
        assert.ok(attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined, `${file}'s headphones are not skinned`);
        assert.ok(headIndex >= 0, `${file} has no Head joint`);
        assert.ok(readFileSync(join(ROOT, `js/models/avatars/${file}`)).length < 3 * 1048576, `${file} is too heavy`);
        assert.match(readFileSync(join(ROOT, 'ASSETS.md'), 'utf8'), new RegExp(file.replace('.', '\\.')));
        const extra = triangles(file) - triangles(expected.from);
        assert.ok(extra >= expected.extra[0] && extra <= expected.extra[1], `${file} has ${extra} triangles more than ${expected.from}`);
    }
    assert.equal(readdirSync(join(ROOT, 'js/models/avatars')).includes('club-dj.glb'), false, 'the old DJ file is unused and must not ship');
    assert.equal(readdirSync(join(ROOT, 'js/models/avatars')).filter(file => /^club-dj/.test(file)).length, 2);
});

// ---------------------------------------------------------------------------
// A host drives the room's lights; guests follow
// ---------------------------------------------------------------------------

function makeFollowerShow() {
    const { window } = loadClassic('js/showDirector.js');
    const club = { vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const host = new window.ShowDirector({ ...club, vjDirector: { paletteMode: 'analogous' } });
    const follower = new window.ShowDirector(club);
    follower.setFollower(true);
    return { window, club, host, follower };
}

test('a following ShowDirector keeps the grid but never decides: no cue advance, no breakdown, no set-piece end', () => {
    const { follower } = makeFollowerShow();
    follower._barCounter = 40;
    follower._cueStartBar = 0;
    const before = [follower._movementName, follower._cueIndex];
    follower._onBar();
    assert.deepEqual([follower._movementName, follower._cueIndex], before, 'a follower advanced its own cue');
    follower._beginSetPiece('countdown', 'ignition');
    follower._setPieceStartBar = -100;
    follower._onBar();
    assert.ok(follower._setPiece, 'a follower ended a set-piece by itself');
    assert.equal(follower.forceMovement('pulse'), false);
    follower.triggerShowDrop();
    assert.equal(follower.setEnabled(false), true, 'a follower cannot be switched off');
});

test('a follower lands on the host\'s movement, cue and set-piece, and hands the rig on when the set-piece ends', () => {
    const { host, follower, club } = makeFollowerShow();
    host.forceMovement('ignition');
    host._cueIndex = 1;
    host._applyCue(host._movement.cues[1]);
    host._barCounter = 12;
    host._cueStartBar = 10;
    host._beatInBar = 2;
    const frame = { m: 'show', ...host.snapshot() };
    assert.equal(frame.mv, 'ignition');
    assert.equal(frame.cue, 1);
    assert.equal(frame.cb, 2);
    assert.equal(frame.bib, 2);
    follower._barCounter = 500;
    assert.equal(follower.applyRemote(frame), true);
    assert.equal(follower._movementName, 'ignition');
    assert.equal(follower._cueIndex, 1);
    assert.equal(follower._barCounter - follower._cueStartBar, 2, 'the ramps start where the host is in the cue');
    const look = follower.looks[follower._cue.look];
    for (const key in look) {
        if (window_isMeta(follower, key) || Array.isArray(look[key])) continue;
        assert.equal(club[key], look[key], `${key} was not applied from the host's cue`);
    }

    host._beginSetPiece('countdown', 'ignition');
    host._barCounter += 1;
    const piece = { m: 'show', ...host.snapshot() };
    assert.equal(piece.sp, 'countdown');
    assert.equal(piece.spt, 'ignition');
    follower.applyRemote(piece);
    assert.equal(follower._setPiece, follower.setPieces.countdown);
    assert.equal(follower._setPieceBar, piece.spb);

    host._endSetPiece();
    follower.applyRemote({ m: 'show', ...host.snapshot() });
    assert.equal(follower._setPiece, null, 'the set-piece ends when the host says so');
    assert.equal(follower._movementName, 'ignition');
});

function window_isMeta(director, key) {
    return director.constructor.META_KEYS.has(key);
}

test('a follower ignores names it does not know, and frames that are not a running show', () => {
    const { follower } = makeFollowerShow();
    const was = [follower._movementName, follower._cueIndex];
    assert.equal(follower.applyRemote({ m: 'show', mv: 'nonsense', cue: 0 }), false);
    assert.equal(follower.applyRemote({ m: 'show', mv: 'pulse', cue: 99 }), false);
    assert.equal(follower.applyRemote({ m: 'show', sp: 'nonsense', spb: 0 }), false);
    assert.equal(follower.applyRemote({ m: 'manual' }), false);
    assert.equal(follower.applyRemote(null), false);
    assert.deepEqual([follower._movementName, follower._cueIndex], was);
    follower.setFollower(false);
    assert.equal(follower.applyRemote({ m: 'show', mv: 'pulse', cue: 0 }), false, 'a director that is not following ignores the host');
});

test('beat alignment believes a persistent difference, not one beat of network delay', () => {
    const { follower } = makeFollowerShow();
    follower._beatInBar = 3;
    follower._alignBeat(0);            // the frame crossed the downbeat on its way here
    assert.equal(follower._beatInBar, 3);
    follower._alignBeat(0);            // twice in a row: it is real
    assert.equal(follower._beatInBar, 0);
    follower._beatInBar = 1;
    follower._alignBeat(3);            // two beats out is never latency
    assert.equal(follower._beatInBar, 3);
    follower._alignBeat(NaN);
    assert.equal(follower._beatInBar, 3);
});

test('leaving a host\'s show keeps the cue the room was on instead of restarting the opening', () => {
    const { follower } = makeFollowerShow();
    follower.applyRemote({ m: 'show', mv: 'ascent', cue: 1, cb: 0, bib: 0 });
    follower.setFollower(false);
    assert.equal(follower._movementName, 'ascent');
    assert.equal(follower._cueIndex, 1);
});

test('VJDirector adopts the host\'s colour, stops rotating its own, and applies it next frame', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const club = {
        vjBPM: 128, currentSpotColor: new BABYLON.Color3(1, 0, 0), mirrorBallColors: [{}, {}, {}, {}], mirrorBallColorIndex: 0,
        cycleMirrorBallColor() { this.mirrorBallColorIndex = (this.mirrorBallColorIndex + 1) % this.mirrorBallColors.length; }
    };
    const vj = new window.VJDirector(club);
    vj.beatNumber = 40;
    vj.remoteDriven = true;
    vj.applyRemoteColour({ hue: 0.6, hl: false, pal: 'complementary', lh: 'triad', mbi: 3 });
    assert.equal(vj.masterHue, 0.6);
    assert.equal(vj.paletteMode, 'complementary');
    assert.equal(vj.ledHarmony, 'triad');
    assert.equal(club.mirrorBallColorIndex, 3);
    assert.equal(vj.beatNumber - vj.lastPhraseBeat, 16, 'applied on the next frame, not the next phrase');
    vj._applyPalette();
    assert.equal(vj.masterHue, 0.6, 'a following director must not rotate the hue itself');
    assert.equal(club.mirrorBallColorIndex, 3, 'nor the mirror ball');
    vj.applyRemoteColour({ hue: 0.6, pal: 'bogus', lh: 'nonsense', mbi: 99 });
    assert.equal(vj.paletteMode, 'complementary', 'an unknown palette is ignored');
    assert.equal(club.mirrorBallColorIndex, 3, 'an out-of-range mirror colour is ignored');
    const snap = vj.colourSnapshot();
    assert.equal(snap.hue, 0.6);
    assert.equal(snap.pal, 'complementary');

    vj.remoteDriven = false;
    vj.lastPhraseBeat = vj.beatNumber - 16;
    vj._applyPalette();
    assert.notEqual(vj.masterHue, 0.6, 'on its own again it rotates as before');
});

test('a following VJDirector leaves scene choice to the host', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const club = { vjBPM: 128, dtScale: 1, showDirector: { isDriving: () => false } };
    const vj = new window.VJDirector(club);
    let picked = 0;
    vj._updateAutoScene = () => { picked++; };
    vj.manualSceneUntil = -1;
    vj.update(1, { hasAudio: false });
    assert.equal(picked, 1);
    vj.remoteDriven = true;
    vj.update(2, { hasAudio: false });
    assert.equal(picked, 1, 'a guest\'s own auto-scene picker must stand down');
    vj.remoteDriven = false;
    club.vjManualMode = true;
    vj.update(3, { hasAudio: false });
    assert.equal(picked, 1, 'the auto-scene picker must not overwrite a held manual look');
    club.vjManualMode = false;
    vj.update(4, { hasAudio: false });
    assert.equal(picked, 2, 'the legacy picker resumes after manual control');
});

test('show master and peak retain show ownership and Safe Mode', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const showWindow = loadClassic('js/showDirector.js').window;
    const club = { vjBPM: 120, vjManualMode: false, photosensitiveSafeMode: true };
    const vj = club.vjDirector = new window.VJDirector(club);
    const show = club.showDirector = new showWindow.ShowDirector(club);
    const frame = () => show._applyContinuous(vj, { hasAudio: false });
    vj.setMasterIntensity(1);
    frame();
    assert.ok(club.masterIntensity > 0);
    vj.setMasterIntensity(0);
    frame();
    assert.equal(club.masterIntensity, 0, 'zero on the master must black out the automatic show');
    vj.setMasterIntensity(1);
    frame();
    assert.equal(club.masterIntensity, show._intensity, 'restoring the master must restore the composed show level');
    assert.ok(club.masterIntensity > 0);
    show._applyLook(show.looks.liquidPlane);
    show.triggerShowPeak();
    assert.equal(show._cue.look, 'releaseHit');
    assert.equal(club.laserSheetActive, false, 'the peak must replace the prior aerial look');
    assert.equal(club.strobesActive, false, 'Safe Mode overrides the peak');
    show.setFollower(true);
    show.triggerShowPeak();
    assert.equal(show._cue.look, 'releaseHit', 'a follower must not trigger the peak');
    vj.triggerDrop();
    assert.equal(club.strobesActive, false, 'Safe Mode also overrides the manual peak');
});

test('VR menu: the safety guide precedes online options and the room-code keypad types six digits', async () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {} });
    const proto = window.VRClubUI.prototype;
    const joined = [];
    const club = Object.create(proto);
    let accepted = false;
    club.multiplayer = {
        joinRoom: code => { joined.push(code); return true; },
        currentRoom: 'lobby',
        connected: false,
        hasAcceptedOnlineSafety: () => accepted,
        acceptOnlineSafety: () => { accepted = true; },
        joinNewPrivateRoom: () => true
    };
    club.showErrorMessage = () => {};
    const shown = [];
    club._showVRQuickMenuPage = page => shown.push(page);
    window.ClubMultiplayer = class { static EMOJI = []; };
    const common = { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } };

    const safety = proto._vrNetPageDefinitions.call(club, 'onlineSafety', common);
    assert.ok(safety.some(b => b.label === 'START PRIVATE ROOM' && b.op === 'safetyPrivate'));
    assert.ok(safety.some(b => b.label === 'STAY OFFLINE' && b.op === 'safetyOffline'));
    await proto._runVRNetworkAction.call(club, safety.find(b => b.op === 'safetyAccept'));
    assert.equal(accepted, true);
    assert.equal(shown.at(-1), 'online');

    const keypad = proto._vrNetPageDefinitions.call(club, 'room', common);
    assert.deepEqual([...keypad.slice(0, 10).map(b => b.label)], ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
    assert.equal(keypad.length, 12, 'the menu has twelve slots');
    assert.equal(keypad[10].label, '\u2190 BACK');
    const online = proto._vrNetPageDefinitions.call(club, 'online', common);
    assert.ok(online.some(b => b.label === 'JOIN ROOM' && b.target === 'room'));
    assert.ok(online.length <= 12);
    assert.ok(window.VRClubUI.VR_NET_PAGES.includes('room'));

    const press = digit => proto._runVRNetworkAction.call(club, { op: 'digit', digit });
    for (const d of '48291') press(d);
    assert.equal(club._vrRoomDigits, '48291');
    proto._runVRNetworkAction.call(club, { op: 'roomBack' });
    assert.equal(club._vrRoomDigits, '4829', 'the back key deletes once something is typed');
    assert.equal(proto._vrNetPageDefinitions.call(club, 'room', common)[10].label, '\u2190 DELETE');
    press('1'); press('3');
    assert.deepEqual([...joined], ['482913']);
    assert.equal(club._vrRoomDigits, '');
    assert.equal(shown.at(-1), 'online');
    assert.equal(proto._vrNetSubtitle.call(Object.assign(club, { _vrRoomDigits: '48' }), 'room').replace(/\s+/g, ' '), 'ROOM CODE 48_ ___');
});

test('VR menu: lighting and music buttons read HOST ONLY for a guest, and travel and comfort stay local', () => {
    const coreStub = { readVRRefreshRate: () => null };
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {}, VRClubCore: coreStub });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    club.multiplayer = { following: true };
    club.graphicsTier = 'ultra';
    club.canUseVRMsaa4x = () => true;
    club.canUseVRRefreshRate = () => false;
    club.getSoundMode = () => 'comfortable';
    club.canUseRenderExperiment = () => true;
    club._renderExperiments = { precision: false };
    for (const owned of [{ action: 'seek' }, { action: 'playPause' }, { action: 'savedSet' }, { action: 'autoShow' }, { action: 'reset' },
        { action: 'cycle', control: 'changeColor' }, { control: 'lightsActive' }, { control: 'strobesActive' }]) {
        assert.equal(proto._vrQuickMenuButtonValue.call(club, owned, true), 'HOST ONLY', JSON.stringify(owned));
    }
    for (const local of [{ action: 'travel', control: 'danceFloor' }, { control: 'photosensitiveSafeMode' }, { control: 'vrComfortMode' },
        { action: 'quality' }, { action: 'vrMsaa4x' }, { action: 'vrRefreshRate' }, { action: 'soundMode' }, { action: 'renderExperiment', experiment: 'precision' }]) {
        assert.notEqual(proto._vrQuickMenuButtonValue.call(club, local, true), 'HOST ONLY', JSON.stringify(local));
    }
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'vrRefreshRate' }, true), 'NOT AVAILABLE');
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'soundMode' }, true), 'COMFORTABLE \u2022 LESS DELAY');
    club.getSoundMode = () => 'stream';
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'soundMode' }, true), 'AUDIO STREAM \u2022 NO DELAY');
    Object.assign(club, { canUseVRRefreshRate: () => true, vrSupportedRefreshRates: () => [72, 90, 120], currentVRRefreshRate: () => 72 });
    coreStub.readVRRefreshRate = () => null;
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'vrRefreshRate' }, false), 'AUTO \u2022 72 HZ');
    coreStub.readVRRefreshRate = () => 90;
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'vrRefreshRate' }, true), '90 HZ \u2022 USING 72');
    club.currentVRRefreshRate = () => 90;
    assert.equal(proto._vrQuickMenuButtonValue.call(club, { action: 'vrRefreshRate' }, true), '90 HZ');
    assert.match(proto._vrQuickMenuButtonValue.call(club, { action: 'renderExperiment', experiment: 'precision' }, true), /RELOAD/);
    club.multiplayer = { following: false };
    assert.notEqual(proto._vrQuickMenuButtonValue.call(club, { control: 'lightsActive' }, true), 'HOST ONLY');
});

test('guardHostControl lets a host and a lone guest through and tells a following guest whose it is', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {}, performance: { now: () => 5000 } });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    const toasts = [];
    club.showErrorMessage = message => toasts.push(message);
    assert.equal(club.guardHostControl('lights'), true, 'no session at all');
    club.multiplayer = { following: false, hostName: () => 'Ann' };
    assert.equal(club.guardHostControl('lights'), true);
    club.multiplayer = { following: true, hostName: () => 'Ann' };
    assert.equal(club.guardHostControl('music'), false);
    assert.match(toasts[0], /Only the host \(Ann\) controls the music/);
    assert.equal(club.guardHostControl('music'), false);
    assert.equal(toasts.length, 1, 'repeated taps do not stack toasts');
});

test('VR menu: the LOOK page picks a pool and rerolls, and the online page still fits twelve slots', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {} });
    const proto = window.VRClubUI.prototype;
    const picked = [];
    const club = Object.create(proto);
    club.multiplayer = { avatarPool: 'men', connected: true, setAvatarPool: p => picked.push(p), rerollAvatar: () => picked.push('reroll') };
    club.showErrorMessage = () => {};
    window.ClubMultiplayer = class { static EMOJI = []; };
    const common = { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } };
    const look = proto._vrNetPageDefinitions.call(club, 'look', common);
    assert.deepEqual([...look.slice(0, 4).map(b => b.label)], ['WOMEN', 'MEN', 'ANYONE', 'NEW LOOK']);
    assert.equal(proto._vrNetActive.call(club, look[1]), true, 'the chosen pool is lit');
    assert.equal(proto._vrNetActive.call(club, look[0]), false);
    assert.equal(proto._vrNetValue.call(club, look[1], true), 'SELECTED');
    for (const button of [look[0], look[2], look[3]]) proto._runVRNetworkAction.call(club, button);
    assert.deepEqual([...picked], ['women', 'any', 'reroll']);
    club.multiplayer.people = () => [];
    club.multiplayer.statusText = () => '';
    const online = proto._vrNetPageDefinitions.call(club, 'online', common);
    assert.ok(online.length <= 12);
    assert.ok(online.some(b => b.label === 'LOOK' && b.target === 'look'));
    assert.ok(window.VRClubUI.VR_NET_PAGES.includes('look'));
});

// ---------------------------------------------------------------------------
// The VJ desk at the DJ table (js/vjDesk.js) and the VR menu's CROWD page
// ---------------------------------------------------------------------------

function spotRigHarness() {
    const BABYLON = require('../js/vendor/babylon.js');
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', { BABYLON, VRClubAnimationCore: class {} }).window.VRClubAnimationFixtures;
    const { VRClubUI } = loadClassic('js/club/10-ui.js', { BABYLON, VRClubAnimationFinish: fixtures }).window;
    const club = Object.assign(Object.create(VRClubUI.prototype), {
        currentSpotColor: new BABYLON.Color3(1, 0, 0),
        spotColorList: Array.from({ length: 9 }, (_, i) => new BABYLON.Color3(i / 8, 1 - i / 8, 0)),
        spotlights: Array.from({ length: 6 }, () => ({})),
        vjBPM: 120, spotlightPattern: 0, spotlightMode: 1, _spotStaticPositions: [],
        guardHostControl() { return !this.follower; },
        takeLightControl() { this.takes = (this.takes || 0) + 1; },
        showErrorMessage(text) { this.error = text; }
    });
    club.resetSpotRig();
    return { club, fixtures, VRClubUI };
}

test('spot rig: every head, row and column edits only its members; invalid edits and guests cannot change lights', () => {
    const { club, VRClubUI } = spotRigHarness();
    const expected = [[0, 1, 2, 3, 4, 5], [0, 3], [1, 4], [2, 5], [0, 1, 2], [3, 4, 5], [0], [1], [2], [3], [4], [5]];
    for (let group = 0; group < expected.length; group++) {
        club.resetSpotRig();
        club.colorLockActive = true;
        assert.equal(club.setSpotGroup(group, { enabled: false, color: 1, motion: 1 }), true);
        for (let i = 0; i < 6; i++) {
            const member = expected[group].includes(i);
            assert.equal(club[`spotHead${i}Enabled`], !member);
            assert.equal(club[`spotHead${i}Color`], member ? 1 : -1);
            assert.equal(club[`spotHead${i}Motion`], member ? 1 : 0);
        }
        assert.equal(club.colorLockActive, false, 'choosing an individual colour releases MATCH ALL');
    }
    for (const [target, patch] of [[12, { enabled: false }], [0.5, { color: 1 }], [0, { enabled: 0 }], [0, { color: 9 }], [0, { motion: 1.5 }], [0, { intensity: 100 }]]) {
        club.error = null;
        assert.equal(club.setSpotGroup(target, patch), false);
        assert.ok(club.error, 'invalid input must be explained');
    }
    club.follower = true;
    const before = club.takes;
    assert.equal(club.toggleLightControl('cycleSpotSequence'), false);
    assert.equal(club.setSpotGroup(0, { enabled: false }), false);
    assert.equal(club.toggleLightControl('cycleSpotTarget'), true, 'looking at another group is personal navigation');
    assert.equal(club._spotEditTarget, 1);
    assert.equal(club.takes, before);
    assert.equal(VRClubUI.SPOT_GROUPS.length, 12);
});

test('Gashouder spot controls name the six shared groups without changing their membership', () => {
    const { club, VRClubUI } = spotRigHarness();
    club.venueId = 'gashouder';
    const groups = club.spotRigGroups();
    assert.equal(groups[0].name, 'ALL 24 SPOTS');
    assert.equal(groups[6].name, 'GROUP 1');
    assert.deepEqual(groups.map(group => Array.from(group.heads)),
        VRClubUI.SPOT_GROUPS.map(group => Array.from(group.heads)));
    club.selectSpotRigGroup(6);
    assert.equal(club.spotRigControlValue('cycleSpotTarget'), 'GROUP 1');
    club.setSpotGroup(6, { enabled: false });
    assert.equal(club.spotHead0Enabled, false);
    assert.equal(club.spotHead1Enabled, true);
    club.venueId = 'nocturne';
    assert.equal(club.spotRigControlValue('cycleSpotTarget'), 'ENTRANCE LEFT');
});

test('spot rig: chase and fill really select the physical heads, rows and columns, including a black reset step', () => {
    const { fixtures } = spotRigHarness();
    const lit = (sequence, step) => Array.from({ length: 6 }, (_, i) => i).filter(i => fixtures.spotSequenceTarget(sequence, i, step));
    assert.deepEqual(lit(0, 20), [0, 1, 2, 3, 4, 5]);
    for (let i = 0; i < 6; i++) assert.deepEqual(lit(1, i), [i]);
    assert.deepEqual(lit(2, 0), [0, 3]);
    assert.deepEqual(lit(2, 1), [1, 4]);
    assert.deepEqual(lit(2, 2), [2, 5]);
    assert.deepEqual(lit(3, 0), [0, 1, 2]);
    assert.deepEqual(lit(3, 1), [3, 4, 5]);
    assert.deepEqual(lit(4, 0), [0, 3]);
    assert.deepEqual(lit(4, 1), [0, 1, 3, 4]);
    assert.deepEqual(lit(4, 2), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(lit(4, 3), []);
    assert.deepEqual(lit(5, 0), [0, 1, 2]);
    assert.deepEqual(lit(5, 1), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(lit(5, 2), []);
    for (let i = 0; i < 6; i++) assert.equal(lit(6, i).length, i + 1);
    assert.deepEqual(lit(6, 6), []);
    assert.deepEqual(lit(2, 3), lit(2, 0));
});

test('spot rig: independent movement differs per head, honours individual overrides, and reuses render state', () => {
    const { club } = spotRigHarness();
    club.setSpotGroup(4, { color: 1, motion: 1 });
    club.setSpotGroup(5, { color: 2, motion: 2 });
    const directions = [];
    for (let i = 0; i < 6; i++) {
        const spot = club.spotlights[i];
        club._updateSpotRig(spot, i, 10, 1);
        const keys = spot._rigKeys;
        club._updateSpotRig(spot, i, 10.1, 1);
        assert.equal(spot._rigKeys, keys);
        assert.equal(spot._rigColor, club.spotColorList[i < 3 ? 1 : 2]);
        const out = {};
        club._solveSpotDirection(i, 10, 1, 1, out);
        directions.push([out.x, out.z]);
    }
    assert.notDeepEqual(directions[0], directions[1], 'independent heads were still linked');
    assert.notDeepEqual(directions[1], directions[2]);
    for (const direction of directions.slice(3)) assert.deepEqual(direction, [0, 0]);
    club.spotSequence = 2;
    club._updateSpotRig(club.spotlights[0], 0, 10, 1);
    assert.equal(club.spotlights[0]._rigColor, club.currentSpotColor, 'a sequence carries the chosen rig colour');
    club.spotSequence = 0;
    club.colorLockActive = true;
    club._updateSpotRig(club.spotlights[0], 0, 10, 1);
    assert.equal(club.spotlights[0]._rigColor, club.currentSpotColor, 'MATCH ALL must win over old head colours');
});

test('spot rig: fades use elapsed time, rapid beats stride safely, and Safe Mode keeps sequences dim and gradual', () => {
    const levels = [];
    for (const hz of [45, 60, 72, 90, 120]) {
        const { club } = spotRigHarness();
        club.spotHead0Enabled = false;
        for (let frame = 0; frame < hz; frame++) club._updateSpotRig(club.spotlights[0], 0, frame / hz, 60 / hz);
        levels.push(club.spotlights[0]._rigLevel);
        assert.equal(club.spotlights[0]._rigLevel, 0, 'off did not settle fully dark');
        club.spotSequence = 3;
        club.spotSequenceRate = 1;
        club.vjBPM = 180;
        const states = [];
        let previous = null;
        for (let frame = 0; frame < hz * 4; frame++) {
            club.spotHead0Enabled = true;
            const oldLevel = club.spotlights[0]._rigLevel;
            club._updateSpotRig(club.spotlights[0], 0, frame / hz, 60 / hz);
            const target = club.spotlights[0]._rigLevel > oldLevel;
            if (previous !== target) states.push(frame / hz);
            previous = target;
        }
        for (let i = 1; i < states.length; i++) assert.ok(states[i] - states[i - 1] >= 0.4, 'fast tempo exceeded the sequence cadence');
        club.photosensitiveSafeMode = true;
        club.spotlights[0]._rigLevel = 0;
        let previousLevel = 0;
        for (let frame = 0; frame < hz * 8; frame++) {
            club._updateSpotRig(club.spotlights[0], 0, frame / hz, 60 / hz);
            const level = club.spotlights[0]._rigLevel;
            assert.ok(level <= 0.45, 'Safe Mode sequence crossed its dim ceiling');
            assert.ok(Math.abs(level - previousLevel) <= 0.91 / hz, 'Safe Mode changed abruptly');
            previousLevel = level;
        }
    }
    assert.ok(levels.every(level => level === levels[0]));
});

test('spot rig: local steps use the musical grid and a follower advances from the shared host beat', () => {
    const { club } = spotRigHarness();
    club.vjDirector = { beatNumber: 101, remoteDriven: false };
    club.barPhase = 1.5 / 4;
    assert.equal(club.spotRigBeat(10), 101.5);
    club.vjDirector.remoteDriven = true;
    club._spotRemoteBeat = 17.5;
    club._spotRemoteAt = 10;
    assert.equal(club.spotRigBeat(10.25), 18);
    club._spotRemoteBpm = 180;
    assert.equal(club.spotRigBeat(10.25), 18.25, 'shared tempo must win over the guest music tempo');
    club.spotSequence = 3;
    club.spotSequenceRate = 1;
    club._spotRemoteBeat = 1;
    club._spotRemoteAt = 10;
    club.spotlights[0]._rigLevel = 0;
    club._updateSpotRig(club.spotlights[0], 0, 10, 1);
    assert.ok(club.spotlights[0]._rigLevel > 0, 'a fast host uses alternate beats even on a slower-tempo guest');
    club.vjDirector.remoteDriven = false;
    assert.equal(club.spotRigBeat(10.25), 101.5, 'promotion must not retain the old host clock');
});

test('spot rig: rows keep an even forward cadence through detector stalls, phase nudges and shared-clock jitter', () => {
    for (const hz of [12, 30, 60, 90]) {
        for (const bpm of [124, 180]) {
            for (const remote of [false, true]) {
                const { club } = spotRigHarness();
                club.vjDirector = { remoteDriven: remote };
                const interval = bpm > 150 ? 2 : 1;
                const changes = [];
                let previous = 0;
                for (let frame = 0; frame < hz * 40; frame++) {
                    const time = frame / hz, ideal = time * bpm / 60;
                    // One missing onset followed by a correction, plus small alternating phase nudges.
                    const missed = ideal % 16 >= 8 && ideal % 16 < 9 ? 0.95 : 0;
                    const raw = Math.max(0, ideal - missed + (frame % 8 < 4 ? 0.04 : -0.04));
                    const step = club._spotSequenceStep(time, bpm, interval, raw, 2);
                    assert.ok(step >= previous && step <= previous + 1, 'row reversed or skipped to catch up');
                    if (step !== previous) changes.push(time);
                    previous = step;
                    for (let head = 1; head < 6; head++) {
                        assert.equal(club._spotSequenceStep(time, bpm, interval, raw, 2), step);
                    }
                }
                for (let i = 1; i < changes.length; i++) {
                    const gap = changes[i] - changes[i - 1], expected = interval * 60 / bpm;
                    assert.ok(gap >= 0.4 && Math.abs(gap - expected) < 1 / hz + 0.04,
                        `uneven row cadence ${gap} at ${bpm} BPM / ${hz} Hz`);
                }
                assert.ok(Math.abs(previous - Math.floor(40 * bpm / 60 / interval)) <= 1, 'chase lost the musical grid');
            }
        }
    }
});

test('spot rig: the automatic show composes group sequences and clears manual head overrides on its next look', () => {
    const { club } = spotRigHarness();
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const show = Object.assign(Object.create(ShowDirector.prototype), { club });
    const looks = ShowDirector._buildLooks();
    assert.ok(Object.values(looks).some(look => look.spotSequence === 2));
    assert.ok(Object.values(looks).some(look => look.spotSequence === 3));
    assert.ok(Object.values(looks).some(look => look.spotSequence === 4));
    club.setSpotGroup(0, { enabled: false, color: 2, motion: 2 });
    show._applyLook(looks.sideways);
    assert.equal(club.spotSequence, 2);
    assert.equal(club.spotSequenceRate, 2);
    for (let i = 0; i < 6; i++) {
        assert.equal(club[`spotHead${i}Enabled`], true);
        assert.equal(club[`spotHead${i}Color`], -1);
        assert.equal(club[`spotHead${i}Motion`], 0);
    }
    show._applyLook(looks.firstLight);
    assert.equal(club.spotSequence, 0, 'a sequence leaked into the next cue');
});

test('column choreography: the automatic show includes stationary fill and shared beat-synced column sweeps', () => {
    const { club } = spotRigHarness();
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const looks = ShowDirector._buildLooks(), movements = ShowDirector._buildMovements();
    const show = Object.assign(Object.create(ShowDirector.prototype), { club });
    let beat = 0;
    club.spotRigBeat = () => beat;
    const pose = (head, at, time = 0, speed = 1) => {
        beat = at;
        club._updateSpotRig(club.spotlights[head], head, time, 1);
        return club._solveSpotDirection(head, time, 1.35, speed, {});
    };
    for (const name of ['columnFill', 'columnFillSweep']) {
        assert.ok(looks[name], `${name} is missing`);
        assert.equal(looks[name].spotSequence, 5);
        assert.equal(looks[name].spotSequenceRate, 4);
        assert.ok(Object.values(movements).some(m => m.cues.some(c => c.look === name && c.bars >= 12)),
            `${name} has no readable passage in the running show`);
        for (const key of ['lasersActive', 'laserSheetActive', 'strobesActive', 'mirrorBallActive']) {
            assert.equal(looks[name][key], false, `${name}: competing headline ${key}`);
        }
        assert.ok(looks[name].ledWallActive && looks[name].ledLevel <= 0.65);
        show._applyLook(looks[name]);
        for (const at of [0, 4, 8, 12, 24, 48]) {
            for (let head = 0; head < 6; head++) {
                const target = pose(head, at);
                if (name === 'columnFill') assert.deepEqual(target, { x: 0, z: 0 });
                else {
                    const first = pose(head < 3 ? 0 : 3, at);
                    assert.deepEqual(target, first, 'heads in one column lost sweep sync');
                    assert.deepEqual(pose(head, at, 9999, 2), target, 'wall time or speed ramp changed the beat pose');
                    const opposite = pose((head + 3) % 6, at);
                    assert.equal(target.x, -opposite.x);
                    assert.equal(target.z, opposite.z);
                }
            }
        }
        const start = pose(0, 0), end = pose(0, 48);
        assert.ok(Math.abs(start.x - end.x) < 1e-12 && Math.abs(start.z - end.z) < 1e-12,
            'the musical sweep does not loop');
    }
    show._applyLook(looks.columnFillSweep);
    assert.notDeepEqual(pose(0, 0), pose(0, 12), 'the sweep never moves');
    let previous = pose(0, 0);
    for (let frame = 1; frame <= 960; frame++) {
        const next = pose(0, frame * 3 / 60);
        const dot = (previous.x * next.x + 1 + previous.z * next.z) /
            (Math.hypot(previous.x, 1, previous.z) * Math.hypot(next.x, 1, next.z));
        assert.ok(Math.acos(Math.max(-1, Math.min(1, dot))) * 60 < 0.4, 'the column sweep races at 180 BPM');
        previous = next;
    }
    club.photosensitiveSafeMode = true;
    show._applyLook(looks.columnFillSweep);
    for (let frame = 0; frame < 600; frame++) pose(0, frame / 20);
    assert.ok(club.spotlights[0]._rigLevel < 0.5);
    show._applyLook(looks.firstLight);
    assert.equal(club.spotSequence, 0, 'column fill leaked into the next cue');
});

test('row choreography: mirrored pairs follow musical waves, hold between answers, and never jump or race', () => {
    const { club, VRClubUI } = spotRigHarness();
    let beat = 0;
    club.spotRigBeat = () => beat;
    const pose = (pattern, head, at, speed = 1) => {
        beat = at;
        club.spotlightPattern = pattern;
        club._updateSpotRig(club.spotlights[head], head, 0, 1);
        const out = {};
        club._solveSpotDirection(head, 10000, 1.35, speed, out);
        return out;
    };
    for (const pattern of [5, 6, 7]) {
        assert.ok(VRClubUI.SPOT_PATTERN_NAMES[pattern].startsWith('ROW '));
        assert.ok(VRClubUI.SPOT_MOTIONS[pattern].startsWith('ROW '));
        for (const at of [0, 1, 4, 7.99, 8, 8.01, 12, 16, 24, 32]) {
            for (let row = 0; row < 3; row++) {
                const left = pose(pattern, row, at), right = pose(pattern, row + 3, at);
                assert.equal(left.x, -right.x, `${pattern}: the row stopped being a mirrored pair`);
                assert.equal(left.z, right.z);
                assert.deepEqual(pose(pattern, row, at, 2), left, 'a late speed ramp teleported the musical pose');
            }
        }
        for (let head = 0; head < 6; head++) {
            let old = pose(pattern, head, 0);
            for (let frame = 1; frame <= 640; frame++) {
                const next = pose(pattern, head, frame * 3 / 60);
                const dot = (old.x * next.x + 1 + old.z * next.z) /
                    (Math.hypot(old.x, 1, old.z) * Math.hypot(next.x, 1, next.z));
                const radiansPerSecond = Math.acos(Math.max(-1, Math.min(1, dot))) * 60;
                assert.ok(radiansPerSecond < 0.4, `${pattern}: ${radiansPerSecond} rad/s at 180 BPM`);
                old = next;
            }
        }
    }
    for (const at of [0, 1.5, 7, 15, 31]) {
        assert.deepEqual(pose(5, 0, at), pose(5, 1, at + 4), 'middle row did not follow one bar behind');
        assert.deepEqual(pose(5, 0, at), pose(5, 2, at + 8), 'rear row did not follow two bars behind');
    }
    assert.deepEqual(pose(7, 0, 9), pose(7, 0, 23), 'the resting row did not hold its pose');
    assert.notDeepEqual(pose(7, 0, 4), pose(7, 0, 12), 'the answering row never moved');
    assert.deepEqual(pose(7, 0, 4), pose(7, 2, 20), 'rear answer did not repeat the paired gesture');
    assert.notDeepEqual(pose(6, 0, 0), pose(6, 1, 0), 'the nested fans all share one phase');
    for (const hz of [45, 60, 72, 90, 120]) {
        for (const pattern of [5, 6, 7]) {
            let last;
            for (let frame = 0; frame <= hz * 4; frame++) last = pose(pattern, 0, frame / hz * 3);
            assert.deepEqual(last, pose(pattern, 0, 12), `${hz} Hz changed the musical pose`);
        }
    }
    club.setSpotGroup(1, { motion: 6 });
    assert.equal(club.spotHead0Motion, 6);
    assert.equal(club.spotHead3Motion, 6);
});

test('row choreography: the running show gives spatial looks time to read and keeps other fixtures as accompaniment', () => {
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const { club } = spotRigHarness();
    const show = Object.assign(Object.create(ShowDirector.prototype), { club });
    const looks = ShowDirector._buildLooks(), movements = ShowDirector._buildMovements();
    for (const [name, look] of Object.entries(looks)) {
        if (look.spotSequence) assert.equal(look.lightsActive, true, `${name}: the sequence was assigned to dark heads`);
    }
    for (const name of ['rowWave', 'rowConversation', 'rowBuild']) {
        const look = looks[name];
        assert.equal(look.lightsActive, true);
        for (const key of ['lasersActive', 'laserSheetActive', 'strobesActive', 'mirrorBallActive']) assert.equal(look[key], false);
        assert.ok(look.ledWallActive && look.ledLevel <= 0.65, `${name}: the wall competes with the row subject`);
    }
    assert.ok(movements.pulse.cues.some(cue => cue.look === 'rowWave' && cue.bars >= 16));
    assert.ok(movements.pulse.cues.some(cue => cue.look === 'rowConversation' && cue.bars >= 12));
    assert.ok(movements.ascent.cues.some(cue => cue.look === 'rowBuild' && cue.bars >= 8));
    assert.ok(movements.ignition.cues.some(cue => cue.look === 'rowConversation'));
    assert.equal(looks.driftAway.spotlightPattern, 5);
    club.photosensitiveSafeMode = true;
    show._applyLook(looks.rowConversation);
    assert.equal(club.spotHead1Motion, 2);
    assert.equal(club.spotHead4Motion, 2);
    assert.equal(club.spotHead1Color, 8);
    assert.equal(club.spotHead4Color, 8);
    assert.equal(club.colorLockActive, false, 'the white anchor was suppressed by a colour lock');
    assert.equal(club.strobesActive, false);
    show._applyLook(looks.rowWave);
    assert.equal(club.spotHead1Motion, 0);
    assert.equal(club.spotHead1Color, -1, 'the anchor leaked into the following look');
});

function deskHarness() {
    let now = 1000;
    const performance = { now: () => now };
    const store = new Map();
    const localStorage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, value) };
    const { VRClubCore } = loadClassic('js/club/01-core.js', { localStorage }).window;
    const finish = class {
        static get STROBE_PATTERNS() { return ['all', 'chase']; }
        static get STROBE_PATTERN_NAMES() { return { all: 'ALL AT ONCE', chase: 'CHASE' }; }
    };
    const { VRClubUI } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: finish, VRClubCore, localStorage, BABYLON: {}, performance }).window;
    const deskWindow = loadClassic('js/vjDesk.js', {
        BABYLON: {}, VRClubUI, performance,
        ShowDirector: { programsForVenue: venueId => venueId === 'gashouder' ? ['gashouder'] : ['nocturne', 'aesthetic'] }
    }).window;
    deskWindow.LightingPresets = loadClassic('js/lightingPresets.js', { AbortController: globalThis.AbortController, localStorage }).window.LightingPresets;
    const { VJDesk, VJDeskLayout } = deskWindow;
    const club = Object.create(VRClubUI.prototype);
    Object.assign(club, VJDesk);
    const toasts = [], calls = [], people = { dj: true };
    Object.assign(club, {
        lightsActive: true, lasersActive: false, laserSheetActive: false, mirrorBallActive: false, ledWallActive: true,
        ledMonochrome: false, strobesActive: true, smokeActive: false, spotStrobeActive: true,
        spotlightMode: 0, spotlightPattern: 0, vjManualMode: false, lastVJInteraction: 0, VJ_TIMEOUT: 60,
        lightHold: { mode: 'resume', delay: 60, shuffle: 15 },
        photosensitiveSafeMode: false, multiplayer: null,
        showErrorMessage: text => toasts.push(text),
        isPeopleVisible: name => people[name] !== false,
        togglePeopleVisible: name => (people[name] = people[name] === false),
        audioElement: { src: 'https://example.com/set.mp3' },
        _audioKind: 'url',
        _localPlaylist: { order: [0, 1], position: 0 },
        _playbackInfo: { playing: false, seekable: true, position: 75, duration: 3600 },
        _djEffects: { lowpass: 0, highpass: 0, echo: 0, flanger: 0, reverb: 0, channel: 1 },
        _djEffectsState() { return this._djEffects; },
        resetDJEffects() { calls.push('resetFx'); Object.assign(this._djEffects, { lowpass: 0, highpass: 0, echo: 0, flanger: 0, reverb: 0, channel: 1 }); },
        setDJEffect(name, value) { calls.push(`effect ${name} ${value}`); this._djEffects[name] = value; return true; },
        getPlaybackInfo() { return this._playbackInfo; },
        setAudioPlayback(playing) { calls.push(`playback ${playing}`); this._playbackInfo.playing = playing; return true; },
        stopAudioPlayback() { calls.push('stop'); this._playbackInfo.playing = false; this._playbackInfo.position = 0; return true; },
        seekAudioBy(delta) { calls.push(`seek ${delta}`); this._playbackInfo.position += delta; return true; },
        seekAudioFraction(fraction) { calls.push(`seekFraction ${fraction}`); this._playbackInfo.position = fraction * this._playbackInfo.duration; return true; },
        stepAudioSource(delta) { calls.push(`sourceStep ${delta}`); return true; },
        setPhotosensitiveSafeMode(value) { calls.push(`safe ${value}`); this.photosensitiveSafeMode = value; },
        resetVJControls() { calls.push('reset'); this.vjManualMode = false; },
        vjDirector: {
            bpm: 124, targetMasterIntensity: 1,
            triggerDrop: () => calls.push('vjDrop'), blackout: ms => calls.push(`blackout ${ms}`),
            tapTempo: () => calls.push('tap'), lockToCenter: () => calls.push('lock'),
            setMasterIntensity(v) { this.targetMasterIntensity = v; }
        },
        showDirector: {
            enabled: true, _movementName: 'pulse', movements: { pulse: { title: 'Pulse' } },
            _hold: null, isHeld() { return !!this._hold; },
            holdLook(policy) { this._hold = { explicit: policy.explicit === true }; calls.push('holdLook'); },
            isDriving: () => !club.vjManualMode,
            triggerShowDrop: () => calls.push('showDrop'),
            nextMovement: () => { calls.push('next'); return 'Ascent'; },
            nextSection: () => { calls.push('next'); return 'Ascent'; },
            releaseHold() { this._hold = null; }
        },
        camera: { position: { x: 0, y: 2.2, z: -19.4 } },
        _playerCamera() { return this.camera; }
    });
    const button = id => Object.values(VJDeskLayout.buttons).flat().find(b => b.id === id);
    const press = id => club._runVJDeskButton(button(id));
    return { club, toasts, calls, people, press, button, VJDeskLayout, VRClubUI, setNow: ms => { now = ms; } };
}

test('the VJ desk defers panel signatures and idle mechanics while out of view and refreshes on return', () => {
    const { club } = deskHarness();
    let inView = false, signatures = 0, draws = 0, touches = 0, syncs = 0, hands = 0;
    const panel = { id: 'show', mesh: { isEnabled: () => true }, buttons: [], signature: 'old' };
    club._vjDesk = { panels: [panel], playerVisible: true, clock: 0, dirty: false };
    club.scene = { activeCamera: { isInFrustum: () => inView } };
    club._applyVJDeskPlayerVisibility = () => {};
    club._updateVJDeskTouch = (checkProximity = true) => { if (checkProximity) touches++; };
    club._syncVJDeskControls = () => { syncs++; };
    club._updateVJDeskHands = () => { hands++; };
    club._vjDeskSignature = () => { signatures++; return 'new'; };
    club._drawVJDeskPanel = () => { draws++; };

    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(signatures, 0, 'signature generation is skipped while every panel is outside the camera frustum');
    assert.equal(touches, 0, 'idle controller proximity picking is skipped offscreen');
    assert.equal(syncs, 0, 'idle knob/fader easing is skipped offscreen');
    assert.equal(hands, 1, 'held-hand easing is allowed to settle offscreen');
    assert.equal(club._vjDesk.dirty, false);

    inView = true;
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(signatures, 1);
    assert.equal(draws, 1, 'the display is refreshed when the operator looks back at the desk');
    assert.equal(touches, 1);
    assert.equal(syncs, 1);
    assert.equal(panel.signature, 'new');
    assert.equal(club._vjDesk.dirty, false);
});

test('the offscreen VJ desk retains booth hold and squeeze edges without proximity work', () => {
    const { club, setNow } = deskHarness();
    let inView = false, squeezed = false, proximity = 0, grabs = 0;
    const button = { id: 'echo', page: 'fx', kind: 'effect' };
    const panel = { id: 'transport', mesh: { isEnabled: () => true }, buttons: [button] };
    club._vjDesk = { panels: [panel], playerVisible: true, clock: 0, dirty: false };
    club.scene = { activeCamera: { isInFrustum: () => inView } };
    club.isInVRMode = true;
    club.vjManualMode = true;
    club._vjDeskPlayerPage = 'fx';
    club._operatorAtVJDesk = () => true;
    club._applyVJDeskPlayerVisibility = () => {};
    club._vjDeskEffectBlocked = () => false;
    club._vjDeskSpot = (_panel, _button, out) => {
        proximity++;
        Object.assign(out, { x: 0, y: 0, z: 0 });
        return true;
    };
    club._vjDeskTakeHold = () => { grabs++; };
    club._vjDeskHaptic = () => {};
    club._updateVJDeskHands = () => {};
    club._syncVJDeskControls = () => {};
    club._vjDeskSignature = () => '';
    club._drawVJDeskPanel = () => {};
    club._xrControllers = [{
        inputSource: { handedness: 'right' },
        grip: { getAbsolutePosition: () => ({ x: 0, y: 0, z: 0 }) },
        motionController: { getComponent: () => ({ pressed: squeezed }) }
    }];
    club._vjDeskPressed = { until: 1000 };
    setNow(120000);
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(club.lastVJInteraction, 120, 'looking away must not release booth light ownership');
    assert.equal(club._vjDeskPressed, null, 'pressed feedback must expire offscreen');
    squeezed = true;
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(proximity, 0);
    assert.equal(club._vjDeskTouch.squeezed.right, true);
    inView = true;
    club.updateVJDesk({ dt: 1 / 60 });
    assert.ok(proximity > 0);
    assert.equal(grabs, 0, 'returning with a held squeeze must not grab');
    squeezed = false;
    club.updateVJDesk({ dt: 1 / 60 });
    squeezed = true;
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(grabs, 1, 'a new squeeze after returning must still grab');
    club._operatorAtVJDesk = () => false;
    inView = false;
    setNow(121000);
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(club.lastVJInteraction, 120, 'leaving the booth must stop renewing the hold');
});

test('the VJ desk: every button fits its panel, nothing overlaps, and every light is one the club knows', () => {
    const { VJDeskLayout, VRClubUI } = deskHarness();
    for (const [panel, buttons] of Object.entries(VJDeskLayout.buttons)) {
        const { width, height } = panel === 'transport' ? VJDeskLayout.config.transport.canvas : VJDeskLayout.config.canvas;
        const ids = new Set();
        for (const b of buttons) {
            assert.ok(!ids.has(b.id), `${panel}: ${b.id} twice`);
            ids.add(b.id);
            assert.ok(b.label && b.label === b.label.toUpperCase(), `${b.id} needs a plain upper-case label`);
            const r = b.rect;
            const minimumY = b.kind === 'playerPage' ? 0 : 130;
            assert.ok(r.x >= 0 && r.y >= minimumY && r.x + r.w <= width && r.y + r.h <= height, `${b.id} is off the panel or under the header`);
            const minimumWidth = b.kind === 'playerPage' ? 150 : b.kind === 'effect' ? 100 : b.kind === 'crossfader' ? 280
                : b.kind === 'effectClear' ? 220 : panel === 'transport' ? 220 : b.kind === 'section' ? 270 : 300;
            const minimumHeight = b.kind === 'crossfader' || b.kind === 'effectClear' ? 48 : 70;
            assert.ok(r.h >= minimumHeight && r.w >= minimumWidth, `${b.id} is too small to hit with a controller ray`);
            for (const other of buttons) {
                if (other === b) continue;
                const pages = item => [].concat(item.page || []);
                if (b.page && other.page && !pages(b).some(page => pages(other).includes(page))) continue;
                const o = other.rect;
                const overlap = r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h;
                assert.ok(!overlap, `${b.id} overlaps ${other.id}`);
            }
            if (b.kind === 'fader') {
                const track = VJDeskLayout.faderTrack(r);
                assert.ok(track.left > r.x + 200 && track.right < r.x + r.w - 100 && track.right - track.left > 400, `${b.id}'s track`);
            } else if (b.kind === 'crossfader') {
                const track = VJDeskLayout.crossfaderTrack(r), cap = VJDeskLayout.crossfader.capW;
                assert.ok(track.left - cap / 2 > r.x + 100 && track.right + cap / 2 <= r.x + r.w, 'the crossfader cap stays inside its button');
                assert.ok(track.right - track.left >= 60 && track.right - track.left <= 110, 'a crossfader is a short throw: about 9 cm, one flick from cut to full');
            } else if (b.kind === 'seek') {
                const track = VJDeskLayout.seekTrack(r);
                assert.ok(track.left > r.x && track.right < r.x + r.w && track.right - track.left > 800, `${b.id}'s seek track`);
            }
        }
    }
    const steps = ['changeColor', 'changeLaserColor', 'matchAllColors', 'changeMirrorBallColor',
        'cycleSpotMode', 'cyclePattern', 'cycleLedPattern', 'cycleStrobePattern', 'cycleFogAmount', 'cycleFogMode',
        'cycleSheetSpeed', 'cycleSheetBrightness', 'cycleSpotBrightness', 'cycleLaserBrightness', 'cycleLedBrightness', 'toggleReducedShowSmoke'];
    for (const b of VJDeskLayout.buttons.lights.filter(item => item.kind === 'light')) {
        assert.ok(VRClubUI.LIGHT_TOGGLES.has(b.control) || steps.includes(b.control), `${b.id} -> ${b.control} is not a light control`);
    }
    const labels = VJDeskLayout.buttons.lights.map(button => button.label);
    assert.ok(labels.includes('SPOT AIM PATH'), 'the desk calls a movement path a shape or pattern');
    assert.ok(labels.includes('SPOT BEAM FILTER'));
    assert.ok(labels.includes('MIRROR BEAMS'), 'the physical desk cannot switch from mirror rays to surface spots only');
    assert.ok(labels.every(label => !/GOBO|SPOT PATTERN/.test(label)));
    const onPage = page => VJDeskLayout.buttons.transport.filter(button => button.page === page).map(button => button.label);
    assert.deepEqual([...onPage('player')], ['PREVIOUS', 'PLAY / PAUSE', 'STOP', 'NEXT', 'SET POSITION']);
    assert.deepEqual([...onPage('fx')], ['LOW PASS', 'HIGH PASS', 'ECHO', 'FLANGER', 'REVERB', 'PHASER', 'NOISE SWEEP', 'GATER', 'XFADE', 'CLEAR FX']);
    assert.ok(!VJDeskLayout.buttons.transport.some(button => /DISTORTION|CRUSHER/.test(button.label)), 'distortion and the bit crusher are gone');
    assert.ok(VJDeskLayout.config.transport.width <= 1 && VJDeskLayout.config.transport.depth <= 0.3,
        'the compact player can overlap the mixer or side panels');
    const gashouderShow = VJDeskLayout.forVenue('gashouder').show;
    const gashouderTop = ['auto', 'dj'].map(id => gashouderShow.find(button => button.id === id).rect);
    assert.equal(gashouderTop[0].w, gashouderTop[1].w, 'the two Gashouder SHOW buttons share the row evenly');
    assert.equal(gashouderTop[0].x, 28);
    assert.ok(gashouderTop[1].x > gashouderTop[0].x + gashouderTop[0].w, 'the two buttons have a clear gap');
    const nocturneShow = VJDeskLayout.forVenue('nocturne').show;
    assert.ok(nocturneShow.find(button => button.id === 'auto').rect.w < gashouderTop[0].w,
        'NOCTURNE retains the three-column SHOW row');
    // The desktop panel keeps its own allow-list literal (a test reads it): it must be the same set.
    const source = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const listed = (source.match(/const TOGGLE_CONTROLS = Object\.freeze\(new Set\(\[([\s\S]*?)\]\)\)/)[1])
        .split(',').map(s => s.trim().replace(/['\s]/g, '')).filter(Boolean);
    assert.deepEqual([...listed].sort(), [...VRClubUI.LIGHT_TOGGLES].sort());
});

test('peak controls use the show release or an exclusive manual look and respect host ownership', () => {
    const { club, calls } = deskHarness();
    club.showDirector.triggerShowPeak = () => calls.push('showPeak');
    assert.equal(club.triggerShowPeak(), true);
    assert.ok(calls.includes('showPeak'));
    club.vjManualMode = true;
    club.laserSheetActive = true;
    club.mirrorBallActive = true;
    club.vjDirector.triggerDrop = () => { club.lasersActive = true; calls.push('vjDrop'); };
    assert.equal(club.triggerShowPeak(), true);
    assert.ok(calls.includes('vjDrop'));
    assert.equal(club.laserSheetActive, false);
    assert.equal(club.mirrorBallActive, false);
    club.guardHostControl = () => false;
    assert.equal(club.triggerShowPeak(), false);
    const before = calls.length;
    club._refreshVRQuickMenu = () => {};
    club._activateVRQuickMenuButton({ action: 'showPeak' });
    assert.equal(calls.length, before, 'a guest must not trigger the peak');
    assert.equal(club._isHostOwnedVRButton({ action: 'showPeak' }), true);
});

test('spot rig: the desk and VR pages delegate the same edits, stay within twelve slots and navigate without taking control', () => {
    const { club, press, button, VRClubUI, calls } = deskHarness();
    club.spotColorList = Array.from({ length: 9 }, () => ({}));
    club.resetSpotRig();
    club._vjDesk = { dirty: false };
    const before = calls.length;
    press('spotRigPage');
    assert.equal(club._vjDeskLightsPage, 'rig');
    assert.equal(club._vjDeskButtonOnPage(button('spotTarget')), true);
    assert.equal(club._vjDeskButtonOnPage(button('spots')), false);
    assert.equal(club._vjDeskButtonOnPage(button('echo')), false, 'the Lights page changed the independent Player/FX selector');
    assert.equal(calls.length, before);
    assert.equal(club.vjManualMode, false);
    const page = club._vrQuickMenuPageDefinitions('spotRig');
    assert.equal(page.length, 11);
    for (const control of Object.keys(VRClubUI.SPOT_RIG_CONTROLS)) {
        assert.ok(page.some(item => item.control === control));
    }
    press('spotTarget');
    assert.equal(club._vjDeskLightsPage, 'rigGroups');
    const choices = VRClubUI.SPOT_GROUPS.map(group => button(`spotPick${group.name.replaceAll(' ', '')}`));
    for (const [index, choice] of choices.entries()) {
        press(choice.id);
        assert.equal(club._spotEditTarget, index);
        assert.equal(club._vjDeskLightsPage, 'rig');
        press('spotTarget');
    }
    press('spotPickENTRANCEROW');
    assert.equal(club.spotRigControlValue('cycleSpotTarget'), 'ENTRANCE ROW');
    press('spotGroupOn');
    assert.equal(club.spotHead0Enabled, false);
    assert.equal(club.spotHead3Enabled, false);
    assert.equal(club.spotHead1Enabled, true);
    assert.equal(club.vjManualMode, true);
    press('spotSequence');
    assert.equal(club.spotSequence, 1);
    press('spotRate');
    assert.equal(club.spotSequenceRate, 4);
    press('spotReset');
    assert.equal(club.spotSequence, 0);
    assert.equal(club.spotHead0Enabled, true);
    press('spotRigBack');
    assert.equal(club._vjDeskLightsPage, 'fixtures');
    assert.equal(club._vjDeskButtonOnPage(button('spots')), true);
    club.guardHostControl = () => false;
    club._showVRQuickMenuPage = pageName => { club._vrQuickMenuPage = pageName; };
    club._activateVRQuickMenuButton(page.find(item => item.control === 'cycleSpotTarget'));
    assert.equal(club._vrQuickMenuPage, 'spotGroups');
    const groups = club._vrQuickMenuPageDefinitions('spotGroups');
    const heads = club._vrQuickMenuPageDefinitions('spotHeads');
    assert.ok(groups.length <= 12);
    assert.ok(heads.length <= 12);
    for (const choice of [...groups, ...heads].filter(item => item.action === 'spotGroup')) {
        club._activateVRQuickMenuButton(choice);
        assert.equal(club._spotEditTarget, choice.group, 'personal group selection must work for guests');
    }
    assert.equal(club._spotEditTarget, 11);
    assert.equal(club._vrQuickMenuPage, 'spotRig');
    assert.equal(club.selectSpotRigGroup(12), false);
    assert.equal(club._spotEditTarget, 11);
});

test('the VJ desk: touching a light hands you the lights, AUTO SHOW hands them back, and the header says who has them', () => {
    const { club, press, calls, toasts } = deskHarness();
    assert.equal(club._vjDeskStatus().title, 'AUTOMATIC SHOW');
    assert.match(club._vjDeskStatus().detail, /AUTO SHOW IS ON/);
    assert.equal(club._vjDeskButtonState(deskHarness().button('auto')).value, 'ON: TAP TO TURN OFF');
    press('auto');
    assert.equal(club.vjManualMode, true, 'Auto show is a real on/off toggle');
    press('auto');
    assert.equal(club.vjManualMode, false);

    press('spots');
    assert.equal(club.lightsActive, false);
    assert.equal(club.vjManualMode, true, 'a light press must hand the lights to whoever pressed it');
    assert.equal(club._vjDeskStatus().title, 'YOU ARE THE VJ');
    assert.match(club._vjDeskStatus().detail, /AUTO SHOW/);
    press('mirror');
    assert.equal(club.mirrorBallActive, true);
    assert.equal(club.lasersActive, false, 'the one-aerial-idea rule applies at the desk too');
    club.mirrorBallRaysActive = true;
    press('mirrorRays');
    assert.equal(club.mirrorBallRaysActive, false, 'MIRROR BEAMS leaves the reflected surface spots on their own');
    club.spotPrismActive = false;
    press('prism');
    assert.equal(club.spotPrismActive, true);
    press('prism');
    assert.equal(club.spotPrismActive, false);

    calls.length = 0;
    assert.deepEqual(calls, []);
    assert.ok(toasts.length > 0);

    press('auto');
    assert.equal(club.vjManualMode, false);
    assert.equal(club._vjDeskStatus().title, 'AUTOMATIC SHOW');

    // The faders: brightness to the director's master, speed to every fixture, both by hand.
    club._vjDeskSetFader(deskHarness().button('brightness'), 10_000);
    assert.equal(club.vjDirector.targetMasterIntensity, 1);
    assert.equal(club.vjManualMode, true);
    const speed = deskHarness().button('speed');
    club._vjDeskSetFader(speed, -10_000);
    assert.ok(Math.abs(club.spotlightSpeed - 0.1) < 1e-9 && club.laserSpeed === club.spotlightSpeed && club.strobeSpeed === club.spotlightSpeed);
});

test('the VJ desk keeps the lights with whoever stands at it, and hands them back once they walk away', () => {
    const { club, press, setNow } = deskHarness();
    club._vjDesk = { panels: [], clock: 0, dirty: false };
    setNow(10_000);
    press('lasers');
    assert.equal(club.vjManualMode, true);
    setNow(500_000);   // eight minutes later, still at the desk
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(club.lastVJInteraction, 500, 'standing at the desk must keep the idle hand-back away');
    club.camera.position = { x: 0, y: 1.7, z: -10 };   // down on the dance floor
    setNow(530_000);
    club.updateVJDesk({ dt: 1 / 60 });
    assert.equal(club.lastVJInteraction, 500, 'away from the desk the idle clock runs');
    assert.match(club._vjDeskStatus().detail, /TAKES OVER IN 30 S/);
});

test('the VJ desk in someone else\'s room: the lights and music are the host\'s, the resident DJ is still yours', () => {
    const { club, press, people, toasts, button } = deskHarness();
    club.multiplayer = { following: true, hostName: () => 'Bo' };
    press('spots');
    assert.equal(club.lightsActive, true, 'a guest must not change the host\'s lights');
    assert.match(toasts.at(-1), /Only the host \(Bo\)/);
    assert.equal(club._vjDeskButtonState(button('spots')).value, 'HOST ONLY');
    club.spotPrismActive = false;
    press('prism');
    assert.equal(club.spotPrismActive, false, 'a guest must not change the host\'s spot filter');
    assert.equal(club._vjDeskButtonState(button('prism')).value, 'HOST ONLY');
    assert.equal(club._vjDeskStatus().title, 'BO HAS THE LIGHTS');
    press('dj');
    assert.equal(people.dj, false, 'who is in your club is your own choice');
    assert.equal(club._vjDeskButtonState(button('dj')).value, 'AT HOME');
    assert.equal(club._vjDeskButtonState(button('dj')).label, 'BRING DJ BACK');
    assert.equal(club._vjDeskButtonState(button('dj')).disabled, false);
});

test('the VJ desk under Photosensitive Safe Mode: the strobes cannot be switched on and say why', () => {
    const { club, press, button } = deskHarness();
    club.photosensitiveSafeMode = true;
    club.strobesActive = false;
    press('strobes');
    assert.equal(club.strobesActive, false);
    assert.equal(club._vjDeskButtonState(button('strobes')).value, 'SAFE MODE');
    assert.equal(club._vjDeskButtonState(button('flash')).value, 'SAFE MODE');
    press('safeMode');
    assert.equal(club.photosensitiveSafeMode, false, 'the personal desk switch turns Safe Mode back off');
});

test('every club method the VJ desk calls exists, so a button can never throw inside the XR frame', () => {
    // A press that threw (seekAudioToFraction was never a method) stopped the headset's frame loop: the picture froze
    // while the music played on. The harness above stubs methods by name, so only the real source can catch a typo.
    const defined = new Set();
    const sources = [...readdirSync(join(ROOT, 'js')).filter(name => name.endsWith('.js')).map(name => join('js', name)),
        ...readdirSync(join(ROOT, 'js/club')).filter(name => name.endsWith('.js')).map(name => join('js/club', name))];
    for (const file of sources) {
        const text = readFileSync(join(ROOT, file), 'utf8');
        for (const match of text.matchAll(/^\s*(?:static\s+|async\s+|get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)) defined.add(match[1]);
        for (const match of text.matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:function\s*)?\(/gm)) defined.add(match[1]);
    }
    const used = new Set();
    for (const match of readFileSync(join(ROOT, 'js/vjDesk.js'), 'utf8').matchAll(/\bthis\.([A-Za-z_$][\w$]*)\(/g)) used.add(match[1]);
    assert.ok(used.size > 40, 'the scan found suspiciously few calls');
    const missing = [...used].filter(name => !defined.has(name));
    assert.deepEqual(missing, [], `the VJ desk calls methods nothing defines: ${missing.join(', ')}`);
});

test('the VJ desk set player delegates source steps, play/pause and stop, then seeks once when its slider is released', async () => {
    const { club, press, calls, button, VJDeskLayout } = deskHarness();
    press('previousSource');
    press('playPause');
    press('playPause');
    press('stop');
    press('nextSource');
    await Promise.resolve();
    const track = VJDeskLayout.seekTrack(button('seek').rect);
    assert.equal(club._vjDeskSetSeekPreview(button('seek'), track.left + (track.right - track.left) * 0.25), true);
    assert.deepEqual(calls, ['sourceStep -1', 'playback true', 'playback false', 'stop', 'sourceStep 1'],
        'dragging only previews; it does not repeatedly seek');
    assert.equal(club._vjDeskButtonState(button('seek')).value, '15:00 / 60:00');
    club.releaseVJDesk();
    assert.deepEqual(calls, ['sourceStep -1', 'playback true', 'playback false', 'stop', 'sourceStep 1', 'seekFraction 0.25']);
    assert.equal(club._vjDeskPlayerStatus().title, 'SET PLAYER');
    assert.match(club._vjDeskPlayerStatus().detail, /PAUSED.*15:00 \/ 60:00/);
});

test('the desk never labels a mixer test or live event as an old paused file, and immersive presets do not promise an XR exit', () => {
    const { club, button } = deskHarness();
    club.liveInput = { active: true, live: false };
    assert.equal(club._vjDeskPlayerStatus().title, 'MIXER INPUT');
    assert.match(club._vjDeskPlayerStatus().detail, /PRIVATE TEST/);
    club.liveInput.live = true;
    assert.match(club._vjDeskPlayerStatus().detail, /BROADCASTING/);
    club.liveInput = null;
    club.multiplayer = { hasLiveEvent: true, liveEvent: { live: false } };
    assert.match(club._vjDeskPlayerStatus().detail, /WAITING/);
    club.multiplayer.liveEvent.live = true;
    assert.match(club._vjDeskPlayerStatus().detail, /LIVE AUDIO/);
    club.isInVRMode = true;
    assert.equal(club._vjDeskButtonState(button('presetManage')).value, 'LEAVES VR');
    club._immersive = { mode: 'member' };
    assert.equal(club._vjDeskButtonState(button('presetManage')).value, 'USE DESKTOP / PHONE');
});

test('the VJ desk set player explains live and host-owned controls instead of pretending they worked', () => {
    const { club, press, calls, button, VJDeskLayout } = deskHarness();
    club._playbackInfo.seekable = false;
    assert.equal(club._vjDeskDisabledReason(button('seek')), 'LIVE: NO TIMELINE');
    assert.equal(club._vjDeskSetSeekPreview(button('seek'), 500), false);
    club.multiplayer = { following: true, hostName: () => 'Bo' };
    press('playPause');
    assert.deepEqual(calls, [], 'a guest must not change the host music');
    assert.equal(club._vjDeskButtonState(button('playPause')).value, 'HOST ONLY');
    club.multiplayer = null;
    club._localPlaylist.order = [0];
    assert.equal(club._vjDeskDisabledReason(button('previousSource')), 'ONE SOURCE');
    club._audioKind = 'soundcloud';
    club.togglePeopleVisible('dj');
    assert.equal(club._vjDeskDisabledReason(button('echo')), 'PLAYER AUDIO ONLY');
    const k = VJDeskLayout.knob(button('echo').rect);
    assert.equal(club._vjDeskGrabKnob(button('echo'), { panel: {}, x: k.x, y: k.y - k.r }), false);
    assert.ok(!club._vjDeskDrag, 'a knob that cannot be used must not be grabbed');
});

test('a VJ desk effect knob falls back to circling the dial for a mouse: relative to the grab, clockwise up, with a detent', () => {
    const { club, calls, people, button, VJDeskLayout } = deskHarness();
    people.dj = false;
    club._vjDesk = { panels: [], dirty: false };
    const echo = button('echo');
    const k = VJDeskLayout.knob(echo.rect);
    const spec = VJDeskLayout.knobSpec;
    const at = degrees => ({ panel: {}, x: k.x + 50 * Math.cos(degrees * Math.PI / 180), y: k.y + 50 * Math.sin(degrees * Math.PI / 180) });

    // Grabbing anywhere does not move it.
    assert.equal(club._vjDeskGrabKnob(echo, at(-20)), true);
    assert.deepEqual(calls, [], 'grabbing a knob moved it');
    // Clockwise on screen (a growing canvas angle) turns it up by the swept fraction of the 270 degree travel.
    club._vjDeskTurnKnob(club._vjDeskDrag, at(25));
    const quarter = Number(/effect echo (.+)/.exec(calls.at(-1))[1]);
    assert.ok(Math.abs(quarter - 45 / 270) < 1e-6, `45 degrees turned it ${quarter}`);
    // Anticlockwise comes back down, and it stops at the ends instead of wrapping round.
    club._vjDeskTurnKnob(club._vjDeskDrag, at(-20));
    assert.ok(Math.abs(Number(/effect echo (.+)/.exec(calls.at(-1))[1])) < 1e-6, 'turning back did not return it');
    for (let degrees = -20; degrees < 400; degrees += 20) club._vjDeskTurnKnob(club._vjDeskDrag, at(degrees));
    assert.equal(club._djEffects.echo, 1, 'a knob turned past its end stop must stay at full');
    for (let degrees = 400; degrees > -400; degrees -= 20) club._vjDeskTurnKnob(club._vjDeskDrag, at(degrees));
    assert.equal(club._djEffects.echo, 0, 'turning back past zero must stop at off');
    // Straight over the spindle there is no angle to read.
    const before = calls.length;
    club._vjDeskTurnKnob(club._vjDeskDrag, { panel: {}, x: k.x + 2, y: k.y + 1 });
    assert.equal(calls.length, before);

    // The dial and a margin round it can be grabbed; the corner of the cell with the label cannot.
    club.releaseVJDesk();
    assert.equal(club._vjDeskGrabKnob(echo, { panel: {}, x: echo.rect.x + echo.rect.w - 2, y: echo.rect.y + echo.rect.h - 2 }), false);
    assert.equal(club._vjDeskGrabKnob(echo, { panel: {}, x: k.x + spec.radius, y: k.y }), true);
    assert.ok(spec.grab >= spec.radius * 2, 'the knob is too fiddly to grab with a controller ray');
    assert.equal(club._vjDeskDrag.controller, null, 'a mouse has no controller, so it turns by circling the dial');

    // There is no hidden double-tap: grabbing and letting go twice changes nothing.
    club.releaseVJDesk();
    club._djEffects.echo = 0.6;
    calls.length = 0;
    for (let i = 0; i < 2; i++) { club._vjDeskGrabKnob(echo, at(-90)); club.releaseVJDesk(); }
    assert.deepEqual(calls, [], 'a quick double tap must not reset or move the knob');
    assert.equal(club._djEffects.echo, 0.6);
});

/** A fake XR controller whose pointer pose is a world matrix we can roll, pointing along +z from the origin. */
function fakeController(grip = false) {
    const pose = { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1], origin: [0, 0, 0] };
    const node = {
        getWorldMatrix: () => ({ m: [...pose.right, 0, ...pose.up, 0, ...pose.forward, 0, ...pose.origin, 1] })
    };
    const state = { grip };
    const controller = {
        pointer: node,
        motionController: { getComponent: id => (id === 'xr-standard-squeeze' ? { pressed: state.grip } : null) }
    };
    // Roll the wrist: positive turns the top of the controller toward its right (clockwise from behind).
    const rollBy = degrees => {
        const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        const up = pose.up.map((v, i) => v * c + pose.right[i] * s);
        const right = pose.right.map((v, i) => v * c - pose.up[i] * s);
        pose.up = up; pose.right = right;
    };
    return { controller, pose, state, rollBy };
}

test('reaching in: a hand near a knob lights it, a NEW squeeze takes hold, the twist turns it 1:1, and letting go lets go', () => {
    const { club, calls, people } = deskHarness();
    people.dj = false;
    class Vec {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
        static TransformCoordinates(p, mt) {
            const m = mt.m;
            return new Vec(p.x * m[0] + p.y * m[4] + p.z * m[8] + m[12], p.x * m[1] + p.y * m[5] + p.z * m[9] + m[13], p.x * m[2] + p.y * m[6] + p.z * m[10] + m[14]);
        }
        static TransformCoordinatesFromFloatsToRef(x, y, z, mt, ref) {
            const m = mt.m;
            ref.x = x * m[0] + y * m[4] + z * m[8] + m[12]; ref.y = x * m[1] + y * m[5] + z * m[9] + m[13]; ref.z = x * m[2] + y * m[6] + z * m[10] + m[14];
            return ref;
        }
    }
    const { VJDesk, VJDeskLayout: L } = loadClassic('js/vjDesk.js', { BABYLON: { Vector3: Vec }, VRClubUI: class {} }).window;
    Object.assign(club, VJDesk);
    const world = { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 2, -19, 1], clone() { return { invert: () => ({ m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.5, -2, 19, 1] }) }; } };
    const panel = {
        id: 'transport', width: 1, depth: 0.27, canvas: { width: 1024, height: 300 }, buttons: L.buttons.transport,
        mesh: { getWorldMatrix: () => world, isEnabled: () => true }
    };
    club._vjDesk = { panels: [panel], playerVisible: true, dirty: false };
    club.isInVRMode = true;
    club._vjDeskPlayerPage = 'fx';
    const echo = L.buttons.transport.find(b => b.id === 'echo');
    const fader = L.buttons.transport.find(b => b.id === 'crossfader');
    const spot = button => {
        const k = button.kind === 'effect' ? L.knob(button.rect) : null;
        if (k) return { x: 0.5 + (k.x / 1024 - 0.5), y: 2 + (0.5 - k.y / 300) * 0.27, z: -19 - (L.knob3D.collarH + L.knob3D.capH) };
        const track = L.crossfaderTrack(button.rect);
        return { x: 0.5 + (track.left + (track.right - track.left) * 1 / 1024 * 1024) / 1024 - 0.5, y: 2 + (0.5 - track.y / 300) * 0.27, z: -19 - 0.02 };
    };

    const pulses = [], state = { squeeze: false, trigger: false }, pointer = fakeController();
    const grip = { x: 0, y: 0, z: 0 };
    const hand = {
        inputSource: { handedness: 'right' }, grip: { getAbsolutePosition: () => grip }, pointer: pointer.controller.pointer,
        motionController: {
            pulse: (strength, ms) => pulses.push([strength, ms]),
            getComponent: id => ({ pressed: id === 'xr-standard-squeeze' ? state.squeeze : id === 'xr-standard-trigger' ? state.trigger : false })
        }
    };
    club._xrControllers = [hand];
    const near = (s, dx = 0.02, dy = 0.01, dz = -0.03) => Object.assign(grip, { x: s.x + dx, y: s.y + dy, z: s.z + dz });
    const hover = () => club._vjDeskTouch.hover.right && club._vjDeskTouch.hover.right.button.id;

    // Far away: nothing lit. Within reach: the knob lights and the controller ticks once.
    Object.assign(grip, { x: 0.5, y: 2.3, z: -18.4 });
    club._updateVJDeskTouch();
    assert.equal(hover(), null);
    near(spot(echo));
    club._updateVJDeskTouch();
    club._updateVJDeskTouch();
    assert.equal(hover(), 'echo');
    assert.deepEqual(pulses, [[0.1, 6]], 'one tick on reaching the knob, not one a frame');
    assert.equal(club._vjDeskButtonState(echo).hover, true);
    assert.ok(!club._vjDeskDrag, 'touching alone must not grab');

    // A hand that arrives already squeezing does not grab; a new squeeze does.
    Object.assign(grip, { x: 0.5, y: 2.3, z: -18.4 });
    state.squeeze = true;
    club._updateVJDeskTouch();
    near(spot(echo));
    club._updateVJDeskTouch();
    assert.ok(!club._vjDeskDrag, 'sweeping a squeezed hand across the desk grabbed a knob');
    state.squeeze = false;
    club._updateVJDeskTouch();
    state.squeeze = true;
    club._updateVJDeskTouch();
    const drag = club._vjDeskDrag;
    assert.ok(drag && drag.direct && drag.knob && drag.controller === hand, 'a new squeeze on the knob did not take hold');
    assert.deepEqual(pulses.at(-1), [0.15, 8]);
    assert.deepEqual(calls, [], 'taking hold moved the knob');

    // On the knob the twist is 1:1 (the ray's 1.5 is for a distance), and the trigger as well is fine control.
    pointer.rollBy(90);
    club._vjDeskTwistKnob();
    assert.ok(Math.abs(Number(/effect echo (.+)/.exec(calls.at(-1))[1]) - 90 / 270) < 1e-6, 'a quarter turn of the wrist did not turn the dial a quarter turn');
    state.trigger = true;
    pointer.rollBy(90);
    club._vjDeskTwistKnob();
    assert.ok(Math.abs(Number(/effect echo (.+)/.exec(calls.at(-1))[1]) - (90 / 270 + 0.5 * 90 / 270)) < 1e-6, 'the trigger did not slow the knob');
    assert.match(club._vjDeskPlayerStatus().detail, /FINE CONTROL/);

    // The trigger going up (a pointer release) does not let go; the squeeze does.
    club.releaseVJDesk();
    assert.ok(club._vjDeskDrag, 'the trigger let go of a knob held by touch');
    club.pressVJDesk({ hit: false });
    state.squeeze = false;
    club._updateVJDeskTouch();
    assert.ok(!club._vjDeskDrag, 'letting go of the squeeze did not let go');

    // The crossfader: take hold of the cap and slide the hand along the slot; the cap does not jump to the hand.
    club._djEffects.channel = 1;
    state.trigger = false;
    const cap = spot(fader);
    near(cap, 0.01, 0, -0.03);
    club._updateVJDeskTouch();
    assert.equal(hover(), 'crossfader');
    state.squeeze = true;
    club._updateVJDeskTouch();
    assert.ok(club._vjDeskDrag && club._vjDeskDrag.direct && club._vjDeskDrag.button.kind === 'crossfader');
    club._vjDeskFollowHand();
    assert.equal(club._djEffects.channel, 1, 'the cap jumped when the hand took hold of it');
    grip.x -= 0.045;
    club._vjDeskFollowHand();
    assert.ok(Math.abs(club._djEffects.channel - 0.5) < 0.05, `half a throw of the hand left the fader at ${club._djEffects.channel}`);
    grip.x -= 0.2;
    club._vjDeskFollowHand();
    assert.equal(club._djEffects.channel, 0, 'sliding past the end stop did not cut');
    state.squeeze = false;
    club._updateVJDeskTouch();
    assert.ok(!club._vjDeskDrag);

    // A / X with a hand on a knob resets it (and does not jump).
    club._djEffects.echo = 0.7;
    near(spot(echo));
    club._updateVJDeskTouch();
    assert.equal(club.resetVJDeskFromController(hand.motionController), true);
    assert.equal(club._djEffects.echo, 0);
    // Not in a headset, or on the player page, a hand reaches nothing.
    club._vjDeskPlayerPage = 'player';
    club._updateVJDeskTouch();
    assert.equal(hover(), null);
});

test('a VJ desk knob turns with the twist of the wrist, relative to the grab, with a fine mode on the grip', () => {
    const { club, calls, people, button, VJDeskLayout } = deskHarness();
    people.dj = false;
    club._vjDesk = { panels: [], dirty: false };
    const echo = button('echo');
    const k = VJDeskLayout.knob(echo.rect);
    const spec = VJDeskLayout.knobSpec;
    const hit = { panel: {}, x: k.x, y: k.y - 20 };
    const onRay = { pickedPoint: { x: 0, y: 0, z: 3 } };

    // The pure twist: up toward right is positive, about the old pointing axis, and a wobble of the aim is ignored.
    const base = { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1] };
    const rolled = degrees => {
        const a = degrees * Math.PI / 180;
        return { right: [Math.cos(a), -Math.sin(a), 0], up: [Math.sin(a), Math.cos(a), 0], forward: [0, 0, 1] };
    };
    assert.ok(Math.abs(VJDeskLayout.wristTwist(base, rolled(90)) - Math.PI / 2) < 1e-9, 'a quarter turn clockwise is +90 degrees');
    assert.ok(Math.abs(VJDeskLayout.wristTwist(base, rolled(-30)) + Math.PI / 6) < 1e-9, 'anticlockwise is negative');
    assert.equal(VJDeskLayout.wristTwist(base, base), 0);
    const wobble = { right: [1, 0, 0.05], up: [0, 1, 0.1], forward: [0.02, 0.1, 1] };
    assert.ok(Math.abs(VJDeskLayout.wristTwist(base, wobble)) < 0.02, 'aiming a little differently is not a twist');

    // Pointing at the dial with the trigger grabs it without moving it.
    const hand = fakeController();
    club._xrControllers = [hand.controller];
    assert.equal(club._vjDeskGrabKnob(echo, hit, onRay), true);
    assert.equal(club._vjDeskDrag.controller, hand.controller, 'the controller pointing at the knob should hold it');
    assert.deepEqual(calls, [], 'grabbing a knob moved it');
    club._vjDeskTwistKnob();
    assert.deepEqual(calls, [], 'holding a still wrist moved the knob');

    // A 120 degree twist of the wrist sweeps the dial by wristGain x 120 of its 270 degrees; back again returns it.
    hand.rollBy(120);
    club._vjDeskTwistKnob();
    const turned = Number(/effect echo (.+)/.exec(calls.at(-1))[1]);
    assert.ok(Math.abs(turned - spec.wristGain * (120 / 270)) < 1e-6, `120 degrees of wrist turned it ${turned}`);
    hand.rollBy(-120);
    club._vjDeskTwistKnob();
    assert.equal(club._djEffects.echo, 0, 'twisting back did not return it to off');
    // It stops at both end stops instead of wrapping round.
    for (let i = 0; i < 6; i++) { hand.rollBy(60); club._vjDeskTwistKnob(); }
    assert.equal(club._djEffects.echo, 1);
    for (let i = 0; i < 12; i++) { hand.rollBy(-60); club._vjDeskTwistKnob(); }
    assert.equal(club._djEffects.echo, 0);

    // Holding the grip as well is fine control: the same twist moves it by `fine` of the amount.
    club.releaseVJDesk();
    club._djEffects.echo = 0;
    club._vjDeskGrabKnob(echo, hit, onRay);
    hand.state.grip = true;
    club._vjDeskPlayerPage = 'fx';
    assert.match(club._vjDeskPlayerStatus().detail, /FINE CONTROL/);
    hand.rollBy(120);
    club._vjDeskTwistKnob();
    assert.ok(Math.abs(club._djEffects.echo - spec.wristGain * spec.fine * (120 / 270)) < 1e-6, 'the grip did not slow the knob');

    // The grab belongs to the controller whose ray is on the knob, not just any controller.
    club.releaseVJDesk();
    const other = fakeController();
    other.pose.origin = [3, 0, 0];
    club._xrControllers = [other.controller, hand.controller];
    club._vjDeskGrabKnob(echo, hit, onRay);
    assert.equal(club._vjDeskDrag.controller, hand.controller, 'the knob was given to the wrong hand');
    // A press with no controller near it (a mouse click) falls back to circling the dial.
    club.releaseVJDesk();
    club._vjDeskGrabKnob(echo, hit, { pickedPoint: { x: 40, y: 40, z: 40 } });
    assert.equal(club._vjDeskDrag.controller, null);
    // Nothing is grabbed, and so nothing twists, while the effects cannot be used.
    club.releaseVJDesk();
    people.dj = true;
    assert.equal(club._vjDeskGrabKnob(echo, hit, onRay), false);
    assert.equal(club._vjDeskTwistKnob(), false);
});

test('the XFADE crossfader slides the PA level with a short throw, snaps at its end stops, and CLEAR FX puts every knob back', () => {
    const { club, calls, people, button, VJDeskLayout } = deskHarness();
    people.dj = false;
    club._vjDesk = { panels: [], dirty: false };
    const fader = button('crossfader'), clear = button('clearFx');
    assert.equal(fader.kind, 'crossfader');
    assert.equal(button('channel'), undefined, 'the MUTE MUSIC button is gone');
    const track = VJDeskLayout.crossfaderTrack(fader.rect);
    const at = f => track.left + f * (track.right - track.left);
    assert.equal(club._vjDeskButtonState(fader).value, 'FULL');
    // Press and slide: the level follows the pointer, clamps beyond the throw and snaps at both ends.
    assert.equal(club._vjDeskSetCrossfader(fader, at(0.5)), true);
    assert.equal(calls.at(-1), 'effect channel 0.5');
    club._vjDeskSetCrossfader(fader, track.left - 200);
    assert.equal(calls.at(-1), 'effect channel 0', 'past the left end stop is a full cut');
    club._vjDeskSetCrossfader(fader, at(0.06));
    assert.equal(calls.at(-1), 'effect channel 0', 'the last 8% at the bottom snaps to cut');
    club._vjDeskSetCrossfader(fader, at(0.94));
    assert.equal(calls.at(-1), 'effect channel 1', 'and at the top snaps to full');
    club._vjDeskSetCrossfader(fader, track.right + 500);
    assert.equal(calls.at(-1), 'effect channel 1');
    club._djEffects.channel = 0;
    assert.equal(club._vjDeskButtonState(fader).value, 'CUT');
    club._djEffects.channel = 0.5;
    assert.equal(club._vjDeskButtonState(fader).value, '50%');
    // A drag on the panel keeps steering it until released.
    const panel = { id: 'transport' };
    club._vjDeskDrag = { panel, button: fader };
    club._vjDeskHit = () => ({ panel, button: fader, x: at(0.25), y: fader.rect.y + 25 });
    club.dragVJDesk({});
    assert.equal(calls.at(-1), 'effect channel 0.25');
    club.releaseVJDesk();
    // CLEAR FX: every knob and the fader back to clean, through the shared reset.
    Object.assign(club._djEffects, { lowpass: 0.7, echo: 0.4, channel: 0 });
    assert.equal(club._vjDeskButtonState(clear).value, 'ALL KNOBS OFF');
    club._runVJDeskButton(clear);
    assert.equal(calls.at(-1), 'resetFx');
    assert.equal(club._vjDeskButtonState(clear).value, 'ALREADY CLEAR');
    // Both are unavailable, and say why, while the resident DJ is at the decks, and are host-owned in a room.
    people.dj = true;
    assert.equal(club._vjDeskDisabledReason(fader), 'SEND DJ HOME');
    assert.equal(club._vjDeskDisabledReason(clear), 'SEND DJ HOME');
    calls.length = 0;
    assert.equal(club._vjDeskSetCrossfader(fader, at(0.5)), false);
    assert.deepEqual(calls, []);
    people.dj = false;
    club.multiplayer = { following: true, hostName: () => 'Bo' };
    assert.equal(club._vjDeskDisabledReason(fader), 'HOST ONLY');
    assert.equal(club._vjDeskClearEffects(), false, 'a guest must not clear the host\'s effects');
});

test('a held desk control is felt on the controller that holds it: light ticks at the stops, the fader centre and a reset, never in between', () => {
    const { club, calls, people, button, VJDeskLayout } = deskHarness();
    people.dj = false;
    club._vjDesk = { panels: [], dirty: false };
    const pulses = [];
    const controller = { motionController: { pulse: (strength, ms) => { pulses.push([strength, ms]); return Promise.resolve(true); } } };
    const profile = VJDeskLayout.haptic;
    // A crossfader slide: the ends and the middle tick, the stretches between do not.
    const fader = button('crossfader');
    const track = VJDeskLayout.crossfaderTrack(fader.rect);
    const at = f => track.left + f * (track.right - track.left);
    club._djEffects.channel = 1;
    for (const f of [0.9, 0.8, 0.7, 0.6]) club._vjDeskSetCrossfader(fader, at(f), controller);
    assert.deepEqual(pulses, [], 'sliding between the stops is silent');
    club._vjDeskSetCrossfader(fader, at(0.4), controller);
    assert.deepEqual(pulses, [[profile.centre.strength, profile.centre.ms]], 'passing the middle ticks once');
    club._vjDeskSetCrossfader(fader, at(0.2), controller);
    club._vjDeskSetCrossfader(fader, at(0), controller);
    assert.deepEqual(pulses.at(-1), [profile.stop.strength, profile.stop.ms], 'reaching cut is the end stop');
    const afterStop = pulses.length;
    club._vjDeskSetCrossfader(fader, at(0), controller);
    assert.equal(pulses.length, afterStop, 'resting on the stop does not buzz');
    club._vjDeskSetCrossfader(fader, at(1), controller);
    assert.deepEqual(pulses.at(-1), [profile.stop.strength, profile.stop.ms], 'and full is the other stop');
    // A mouse or a controller with no actuator feels nothing and breaks nothing.
    const before = pulses.length;
    club._vjDeskSetCrossfader(fader, at(0), null);
    club._vjDeskSetCrossfader(fader, at(1), { motionController: {} });
    club._vjDeskSetCrossfader(fader, at(0), { motionController: { pulse() { throw new Error('no actuator'); } } });
    assert.equal(pulses.length, before);
    // A knob twisted to off or to full ticks; taking hold and a reset have their own ticks.
    club._djEffects.echo = 0.5;
    const knob = { controller, node: {}, pose: null, button: button('echo'), value: 0.5 };
    pulses.length = 0;
    club._vjDeskDrag = knob;
    club._vjDeskFeel(controller, 0.5, 0.1);
    assert.deepEqual(pulses, [], 'turning a knob between its stops is silent');
    club._vjDeskFeel(controller, 0.1, 0);
    club._vjDeskFeel(controller, 0.9, 1);
    assert.deepEqual(pulses, [[profile.stop.strength, profile.stop.ms], [profile.stop.strength, profile.stop.ms]]);
    club._vjDeskHaptic(controller, 'grab');
    club._vjDeskHaptic(controller, 'reset');
    assert.deepEqual(pulses.slice(2), [[profile.grab.strength, profile.grab.ms], [profile.reset.strength, profile.reset.ms]]);
    for (const kind of Object.values(profile)) assert.ok(kind.strength <= 0.5 && kind.ms <= 25, 'desk ticks stay light and short');
    assert.ok(calls.length > 0);
});

test('a slider held by a controller follows the ray on the panel plane, even past the edge of the glass', () => {
    const { VJDeskLayout } = deskHarness();
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    // A ray from 1 m in front of the panel (it faces -z, so the viewer is at z -1) pointing straight at it.
    assert.equal(JSON.stringify(VJDeskLayout.planePoint(identity, [0.2, 0.05, -1], [0, 0, 1])), JSON.stringify({ x: 0.2, y: 0.05 }));
    // Tilted sideways it lands further along the plane, past the panel's 0.5 m half-width.
    const wide = VJDeskLayout.planePoint(identity, [0, 0, -1], [0.8, 0, 0.6]);
    assert.ok(Math.abs(wide.x - 1.3333333) < 1e-6 && Math.abs(wide.y) < 1e-9);
    // Behind it, or along it, there is no hit.
    assert.equal(VJDeskLayout.planePoint(identity, [0, 0, 1], [0, 0, 1]), null);
    assert.equal(VJDeskLayout.planePoint(identity, [0, 0, -1], [1, 0, 0]), null);
    // The panel's own transform is honoured: moved 0.3 m along x, the same ray is 0.3 m off.
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.3, 0, 0, 1];
    assert.ok(Math.abs(VJDeskLayout.planePoint(moved, [0.2, 0, -1], [0, 0, 1]).x + 0.1) < 1e-9);
});

test('A / X or a right-click puts a knob back to off and the crossfader to full, and is consumed even when it cannot act', () => {
    const { club, calls, people, button } = deskHarness();
    people.dj = false;
    club._vjDesk = { panels: [], dirty: false };
    club._djEffects.echo = 0.7; club._djEffects.channel = 0.2;
    assert.equal(club._vjDeskResetControl(button('echo')), true);
    assert.equal(calls.at(-1), 'effect echo 0', 'a knob defaults to off');
    assert.equal(club._vjDeskResetControl(button('crossfader')), true);
    assert.equal(calls.at(-1), 'effect channel 1', 'the crossfader defaults to full');
    assert.equal(club._vjDeskResetControl(button('clearFx')), false, 'only a knob or the crossfader has a default gesture');
    assert.equal(club._vjDeskResetControl(null), false);
    // A knob that is held while it is reset keeps turning from zero, not from where it was.
    club._vjDeskDrag = { button: button('echo'), value: 0.6, knob: true };
    club._vjDeskResetControl(button('echo'));
    assert.equal(club._vjDeskDrag.value, 0);
    // Blocked (the DJ is at the decks): the press is still about the desk, so it does not jump, and nothing changes.
    people.dj = true;
    calls.length = 0;
    assert.equal(club._vjDeskResetControl(button('echo')), true);
    assert.deepEqual(calls, []);
    // The mouse path goes through the same hit test as a press.
    people.dj = false;
    club._vjDeskHit = () => ({ button: button('echo') });
    assert.equal(club.resetVJDeskAt({}), true);
    assert.equal(calls.at(-1), 'effect echo 0');
    club._vjDeskHit = () => ({ button: null });
    assert.equal(club.resetVJDeskAt({}), false, 'a right-click off the controls is not ours');
    // A controller does nothing on the player page (so A / X still jumps), and nothing without a desk.
    club._vjDesk = { panels: [{ id: 'transport', mesh: { isEnabled: () => true } }], dirty: false };
    club._vjDeskPlayerPage = 'player';
    assert.equal(club.resetVJDeskFromController({}), false);
    club._vjDeskPlayerPage = 'fx';
    club._xrControllers = [];
    assert.equal(club.resetVJDeskFromController({}), false, 'no controller, no ray');
    // The jump binding asks the desk first, and a held A / X is consumed once so it cannot jump on a later event.
    const source = readFileSync(join(ROOT, 'js/club/02-lifecycle.js'), 'utf8');
    assert.ok(source.indexOf('resetVJDeskFromController(motionController)') > 0
        && source.indexOf('resetVJDeskFromController(motionController)') < source.indexOf('this._startVRJump(xrCamera)'), 'A / X must try the desk reset before jumping');
});

test('while a controller holds a knob or the crossfader the hand is drawn ON it, easing on and off', () => {
    class Vec {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
        static TransformCoordinatesFromFloatsToRef(x, y, z, m, ref) {
            ref.x = x * m[0] + y * m[4] + z * m[8] + m[12];
            ref.y = x * m[1] + y * m[5] + z * m[9] + m[13];
            ref.z = x * m[2] + y * m[6] + z * m[10] + m[14];
            return ref;
        }
    }
    const B = { Vector3: Vec, Axis: { Y: 'y', Z: 'z' } };
    const { VJDesk, VJDeskLayout } = loadClassic('js/vjDesk.js', { BABYLON: B, VRClubUI: class {} }).window;
    const origin = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 2, -19, 1];
    const panel = { width: 1, depth: 0.27, canvas: { width: 1024, height: 300 }, mesh: { getWorldMatrix: () => origin } };
    const club = Object.assign({}, VJDesk, { _djEffectsState: () => ({ channel: 0.5 }), _vjDeskDrag: null });
    const controller = handedness => ({ inputSource: { handedness } });
    const echo = VJDeskLayout.buttons.transport.find(b => b.id === 'echo');
    const fader = VJDeskLayout.buttons.transport.find(b => b.id === 'crossfader');
    const frames = n => { for (let i = 0; i < n; i++) club._updateVJDeskHands(1 / 60); };

    // A knob held by the right controller: that hand goes onto the cap, the other stays free.
    club._vjDeskDrag = { panel, button: echo, knob: true, controller: controller('right') };
    frames(40);
    const hold = club._vjDeskHandHold;
    const k = VJDeskLayout.knob(echo.rect);
    assert.ok(hold.right.amount > 0.99 && hold.left.amount === 0);
    assert.ok(Math.abs(hold.right.x - (0.5 + (k.x / 1024 - 0.5))) < 1e-9 && Math.abs(hold.right.y - (2 + (0.5 - k.y / 300) * 0.27)) < 1e-9);
    assert.ok(Math.abs(hold.right.z - (-19 - (VJDeskLayout.knob3D.collarH + VJDeskLayout.knob3D.capH))) < 1e-9, 'the spot is the top of the cap');

    // It eases on rather than jumping, and off again when the trigger is let go.
    club._vjDeskHandHold.right.amount = 0;
    club._updateVJDeskHands(1 / 60);
    assert.ok(hold.right.amount > 0 && hold.right.amount < 0.5, 'the hand jumped onto the knob');
    club._vjDeskDrag = null;
    frames(90);
    assert.equal(hold.right.amount, 0, 'the hand stayed on a knob nobody holds');

    // The crossfader's cap is where its level says, and the controller that locked it holds it.
    club._vjDeskDrag = { panel, button: fader, ray: { controller: controller('left') } };
    frames(40);
    const track = VJDeskLayout.crossfaderTrack(fader.rect);
    assert.ok(hold.left.amount > 0.99 && hold.right.amount === 0);
    assert.ok(Math.abs(hold.left.x - (0.5 + ((track.left + 0.5 * (track.right - track.left)) / 1024 - 0.5))) < 1e-9, 'the hand is not on the cap');

    // A mouse holds nothing the hand could rest on.
    club._vjDeskDrag = { panel, button: echo, knob: true, controller: null };
    frames(90);
    assert.equal(hold.left.amount + hold.right.amount, 0);

    // The body, the mirror and other guests all read the hand through _handPose.
    const { window: crowd } = loadClassic('js/club/11-audio-crowd.js', { BABYLON: B, VRClubUI: class {} });
    const aim = { getDirectionToRef(axis, ref) { if (axis === 'z') { ref.x = 0; ref.y = 0; ref.z = 1; } else { ref.x = 0; ref.y = 1; ref.z = 0; } } };
    const fake = {
        _xrControllers: [{ inputSource: { handedness: 'right' }, grip: { getAbsolutePosition: () => ({ x: 0.2, y: 1.3, z: -19.2 }) }, pointer: aim }],
        _vjDeskHandHold: { left: { amount: 0, x: 0, y: 0, z: 0 }, right: { amount: 0, x: 0.5, y: 1.5, z: -18.9 } }
    };
    const head = { x: 0, y: 1.7, z: -19.5 };
    let hand = crowd.VRClubAudioCrowd.prototype._handPose.call(fake, 'right', head);
    assert.deepEqual([hand.x, hand.y, hand.z].map(v => +v.toFixed(3)), [0.2, 1.3, -19.2], 'a free hand stays on its controller');
    fake._vjDeskHandHold.right.amount = 1;
    hand = crowd.VRClubAudioCrowd.prototype._handPose.call(fake, 'right', head);
    assert.deepEqual([hand.x, hand.y, hand.z].map(v => +v.toFixed(3)), [0.5, 1.5, -18.97], 'the hand is drawn on the knob, its palm 7 cm short of the cap');
});

test('the real 3D knobs follow their values (the sweep is 7:30 to 4:30), ease back after a reset, and only show on the FX page', () => {
    const { club, button, VJDeskLayout } = deskHarness();
    const node = () => ({ enabled: null, setEnabled(v) { this.enabled = v; } });
    const knob = id => ({ id, effect: id, cap: { rotation: { y: 0 } }, shown: null });
    const echo = knob('echo');
    const fader = { cap: { position: { x: 0 } }, left: -0.1, right: 0.1, shown: null };
    const a = node(), b = node();
    const desk = { controls: { knobs: [echo], nodes: [a, b], visible: null, fader }, playerVisible: true, dirty: false };
    club._vjDesk = desk;
    club._vjDeskDrag = null;
    club._vjDeskPlayerPage = 'player';
    club._djEffects.echo = 1; club._djEffects.channel = 0.5;
    club._syncVJDeskControls(1 / 60);
    assert.equal(a.enabled, false, 'the controls stay hidden on the player page');
    club._vjDeskPlayerPage = 'fx';
    club._syncVJDeskControls(1 / 60);
    assert.deepEqual([a.enabled, b.enabled], [true, true]);
    assert.ok(Math.abs(echo.cap.rotation.y - 0.75 * Math.PI) < 1e-9, 'full is 4:30: 135 degrees clockwise of 12 o\'clock');
    assert.ok(Math.abs(fader.cap.position.x) < 1e-9, 'half-way is the middle of the throw');
    club._djEffects.channel = 1;
    club._syncVJDeskControls(1 / 60);
    assert.ok(Math.abs(fader.cap.position.x - 0.1) < 1e-9, 'the fader cap is at the end of its throw at full');
    // A reset swings back over a few frames instead of jumping, and arrives exactly.
    club._djEffects.echo = 0;
    club._syncVJDeskControls(1 / 60);
    assert.ok(echo.cap.rotation.y < 0.75 * Math.PI && echo.cap.rotation.y > -0.75 * Math.PI, 'it is part way after one frame');
    for (let i = 0; i < 120; i++) club._syncVJDeskControls(1 / 60);
    assert.ok(Math.abs(echo.cap.rotation.y + 0.75 * Math.PI) < 1e-9, 'off is 7:30');
    // A knob somebody holds follows their hand at once.
    club._djEffects.echo = 0.5;
    club._vjDeskDrag = { button: button('echo'), knob: true };
    club._syncVJDeskControls(1 / 60);
    assert.ok(Math.abs(echo.cap.rotation.y) < 1e-9, 'half-way points at 12 o\'clock, immediately');
    // Leaving the page hides everything again; frame hitches cannot jump the easing.
    club._vjDeskDrag = null;
    club._vjDeskPlayerPage = 'player';
    club._syncVJDeskControls(1 / 60);
    assert.deepEqual([a.enabled, b.enabled], [false, false]);
    assert.ok(VJDeskLayout.knob3D.capR * 2 > 0.04 && VJDeskLayout.knob3D.capR * 2 < 0.07, 'a mixer knob is a few centimetres across');
});

test('the VJ desk set player switches to compact effects and resets to PLAYER when the DJ returns', () => {
    const { club, press, calls, people, button, VJDeskLayout } = deskHarness();
    club._vjDesk = {
        panels: [{ id: 'transport', mesh: { setEnabled() {} } }],
        transportHousing: { setEnabled() {} },
        playerVisible: null,
        dirty: false
    };
    club._applyVJDeskPlayerVisibility();
    assert.equal(club._vjDesk.playerVisible, false, 'the resident DJ hides the replacement player');
    people.dj = false;
    club._applyVJDeskPlayerVisibility();
    assert.equal(club._vjDesk.playerVisible, true, 'sending the DJ home reveals the player');
    press('playerPage');
    assert.equal(club._vjDeskPlayerPage, 'fx');
    assert.equal(club._vjDeskButtonState(button('playerPage')).value, 'SHOW PLAYER');
    assert.match(club._vjDeskPlayerStatus().title, /DJ EFFECTS/);
    const knob = VJDeskLayout.knob(button('echo').rect);
    assert.equal(club._vjDeskGrabKnob(button('echo'), { panel: {}, x: knob.x, y: knob.y - 40 }), true);
    club._vjDeskTurnKnob(club._vjDeskDrag, { panel: {}, x: knob.x + 40, y: knob.y });
    assert.match(calls.at(-1), /^effect echo /);
    club._vjDeskDrag = null;
    // The phaser, noise sweep and gater knobs stand on the same page and count as touched for CLEAR FX.
    const gater = VJDeskLayout.knob(button('gater').rect);
    assert.equal(club._vjDeskGrabKnob(button('gater'), { panel: {}, x: gater.x, y: gater.y - 40 }), true);
    club._vjDeskTurnKnob(club._vjDeskDrag, { panel: {}, x: gater.x + 40, y: gater.y });
    assert.match(calls.at(-1), /^effect gater /);
    club._vjDeskDrag = null;
    club._djEffects.sweep = 0.4;
    assert.match(club._vjDeskButtonState(button('clearFx')).value, /ALL KNOBS OFF/);
    press('playerPage');
    assert.equal(club._vjDeskPlayerPage, 'player');
    press('playerPage');
    assert.equal(club._vjDeskPlayerPage, 'fx');
    people.dj = true;
    club._applyVJDeskPlayerVisibility();
    assert.equal(club._vjDeskPlayerPage, 'player', 'returning the DJ restores the transport page');
});

test('VR menu: who is in the club has its own CROWD page on HOME, not the bottom of COMFORT', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    const club = Object.create(window.VRClubUI.prototype);
    const home = club._vrQuickMenuPageDefinitions('home');
    assert.ok(home.some(item => item && item.target === 'crowd' && item.label === 'CROWD'));
    const crowd = club._vrQuickMenuPageDefinitions('crowd');
    assert.deepEqual([...crowd.filter(item => item.action === 'people').map(item => item.people)], ['dancers', 'bystanders', 'dj', 'all']);
    assert.ok(!club._vrQuickMenuPageDefinitions('comfort').some(item => item && item.action === 'people'));
    assert.ok(club._vrQuickMenuPageDefinitions('comfort').some(item => item && item.action === 'quality'), 'QUALITY moved off HOME, not away');

    Object.assign(club, {
        venueId: 'gashouder',
        characterStyleStatus: () => ({ error: null })
    });
    const gashouderCrowd = club._vrQuickMenuPageDefinitions('crowd');
    assert.ok(gashouderCrowd.some(item => item.target === 'gashouderCrowd'));
    const countPage = club._vrQuickMenuPageDefinitions('gashouderCrowd');
    assert.deepEqual([...countPage.filter(item => item.action === 'gashouderCrowdCount').map(item => item.delta)], [-10, -1, 1, 10]);
    assert.ok(countPage.some(item => item.action === 'gashouderCrowdAuto'));
    assert.ok(gashouderCrowd.length <= 12, 'Gashouder count controls fit the VR page');
    assert.ok(countPage.length <= 12);
});

test('VR Gashouder dancer-count controls stay personal and respect the setup cap', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    const club = Object.create(window.VRClubUI.prototype);
    let count = 2;
    const messages = [];
    Object.assign(club, {
        venueId: 'gashouder',
        getGashouderCrowdSize: () => count,
        getGashouderCrowdLimit: () => 2,
        setGashouderCrowdCount: value => { count = value; return true; },
        guardHostControl: () => assert.fail('Personal crowd settings must not be host-gated'),
        showErrorMessage: message => messages.push(message),
        _refreshVRQuickMenu() {}
    });

    club._activateVRQuickMenuButton({ action: 'gashouderCrowdCount', delta: 1 });
    assert.equal(count, 2, 'the Soundcheck cap is enforced');
    assert.match(messages.at(-1), /up to 2 dancers/);
    club._activateVRQuickMenuButton({ action: 'gashouderCrowdCount', delta: -1 });
    assert.equal(count, 1);
    club.getGashouderCrowdLimit = () => 200;
    club._activateVRQuickMenuButton({ action: 'gashouderCrowdCount', delta: 10 });
    assert.equal(count, 11);
    club._activateVRQuickMenuButton({ action: 'gashouderCrowdCount', delta: -10 });
    assert.equal(count, 1);
    club._activateVRQuickMenuButton({ action: 'gashouderCrowdAuto' });
    assert.equal(count, null);
});

test('all VJ surfaces offer the multi-beam filter without projected shapes', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {} });
    const club = Object.create(window.VRClubUI.prototype);
    const lighting = club._vrQuickMenuPageDefinitions('lights');
    const effects = club._vrQuickMenuPageDefinitions('effects');
    const rig = club._vrQuickMenuPageDefinitions('spotRig');
    assert.ok(lighting.some(button => button && button.target === 'spotRig'));
    assert.ok(rig.some(button => button && button.label === 'SPOT AIM PATH' && button.control === 'cyclePattern'));
    assert.ok(rig.length <= 12);
    assert.ok(lighting.some(button => button && button.label === 'MATCH ALL COLOURS'));
    assert.ok(!lighting.some(button => button && /^LED /.test(button.label)), 'LED effects leaked onto the Lights page');
    assert.ok(effects.some(button => button && button.label === 'MULTI-BEAM FILTER' && button.control === 'spotPrismActive'));
    assert.ok(!effects.some(button => button && /GOBO/.test(button.label)));
    assert.ok(effects.some(button => button && button.label === 'LED WALL'));
    assert.ok(!effects.some(button => button && button.control === 'photosensitiveSafeMode'), 'Safe Mode is duplicated outside Comfort');
    assert.ok(lighting.length <= 12 && effects.length <= 12, 'clarified controls overflow the VR menu');

    const show = club._vrQuickMenuPageDefinitions('show');
    const sections = club._vrQuickMenuPageDefinitions('showSections');
    assert.ok(show.some(button => button && button.action === 'showPeak'));
    assert.ok(show.some(button => button && button.action === 'travel' && button.control === 'djBooth'));
    assert.deepEqual([...sections.filter(button => button.action === 'showSection').map(button => button.section)],
        ['arrival', 'pulse', 'ascent', 'ignition', 'afterglow']);

    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /data-control="cyclePattern">AIM PATH: RANDOM</);
    assert.match(html, /data-control="spotPrismActive">MULTI-BEAM FILTER</);
    assert.doesNotMatch(html, /goboActive|cycleGoboPattern|goboSpeed|reverseGoboSpin/);
    assert.doesNotMatch(html, />PATTERN: RANDOM|>GOBO: CIRCLE|>GOBO ON\/OFF/);
});

test('multi-beam filter uses the shared host-gated light toggle and resets off', () => {
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {}, BABYLON: {}, performance: { now: () => 1000 },
        log: { info() {} }
    });
    const club = Object.create(window.VRClubUI.prototype);
    let allowed = false;
    club.spotPrismActive = false;
    club.guardHostControl = () => allowed;
    assert.equal(club.toggleLightControl('spotPrismActive'), false);
    assert.equal(club.spotPrismActive, false);
    allowed = true;
    assert.equal(club.toggleLightControl('spotPrismActive'), true);
    assert.equal(club.spotPrismActive, true);
    assert.equal(club.vjManualMode, true);
    club.resetSpotRig = () => {};
    club.resetVJControls();
    assert.equal(club.spotPrismActive, false);
});

test('VR menu: SAFETY has a NAME TAGS switch that reads and flips the shared setting', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {} });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    club.multiplayer = { nameTags: true, setNameTags(v) { this.nameTags = v; } };
    club.showErrorMessage = () => {};
    window.ClubMultiplayer = class { static EMOJI = []; };
    const common = { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } };
    const safety = proto._vrNetPageDefinitions.call(club, 'safety', common);
    assert.ok(safety.length <= 12, 'the menu has twelve slots');
    assert.ok(!safety.some(b => b.action === 'roomInvite'));
    club.multiplayer.connected = true;
    const connectedSafety = proto._vrNetPageDefinitions.call(club, 'safety', common);
    assert.equal(connectedSafety.length, 12);
    const invite = connectedSafety.find(b => b.label === 'COPY ROOM INVITE');
    let invoked = false;
    club.copyRoomInvite = () => { invoked = true; };
    proto._activateVRQuickMenuButton.call(club, invite);
    assert.equal(invoked, true);
    const button = safety.find(b => b.op === 'nameTags');
    assert.ok(button, 'no NAME TAGS button on the safety page');
    assert.equal(proto._vrNetActive.call(club, button), true);
    assert.equal(proto._vrNetValue.call(club, button, true), 'ON');
    proto._runVRNetworkAction.call(club, button);
    assert.equal(club.multiplayer.nameTags, false);
    assert.equal(proto._vrNetValue.call(club, button, proto._vrNetActive.call(club, button)), 'OFF');
});

test('speech bubbles wrap by word, split a word longer than a line, and end in an ellipsis past three lines', () => {
    const { AvatarManager } = loadAvatarManager();
    const measure = text => Array.from(text).length * 10;          // 10 px a character
    assert.deepEqual([...AvatarManager.wrapText('hello there friend', 120, 3, measure)], ['hello there', 'friend']);
    assert.deepEqual([...AvatarManager.wrapText('a'.repeat(25), 100, 3, measure)], ['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]);
    const long = AvatarManager.wrapText('one two three four five six seven eight nine ten', 90, 3, measure);
    assert.equal(long.length, 3);
    assert.ok(long[2].endsWith('\u2026'), 'truncated text says so');
    assert.ok(long.every(line => measure(line) <= 90), 'no line is wider than the bubble');
    assert.deepEqual([...AvatarManager.wrapText('', 90, 3, measure)], []);
});

test('a chat bubble appears over the sender, is reused for the next message, times out, and goes with them', () => {
    const { manager, created } = loadAvatarManager();
    manager.updatePeerState('p', 'Pat', { x: 0, y: 1.7, z: 0, rotY: 0 });
    const peer = manager.remotes.get('p');
    manager.showChat('p', 'hello');
    const plane = peer.chatPlane;
    assert.ok(plane && plane.isEnabled());
    assert.equal(plane.material.disableDepthWrite, true, 'a label, so it stays out of the SSR pre-pass');
    const planes = created.length;
    manager.showChat('p', 'again');
    assert.equal(created.length, planes, 'one plane per guest, redrawn');
    for (let i = 0; i < 20 * 60; i++) manager.update(1 / 60);
    assert.equal(plane.isEnabled(), false, 'it times out');
    manager.showChat('nobody', 'x');
    manager.removePeer('p');
    assert.equal(plane.disposed, true);
});

test('setVoiceDuck dips the music after the compressor, changes only on a change, and leaves the analyser alone', () => {
    const { club } = createAudioHarness();
    club._connectAudioSourceOnce();
    const gain = club.voiceDuckGain.gain;
    const targets = [];
    gain.setTargetAtTime = (value) => { targets.push(value); gain.value = value; };
    gain.cancelScheduledValues = () => {};
    assert.equal(club.setVoiceDuck(true), true);
    assert.equal(club.setVoiceDuck(true), true);
    assert.equal(targets.length, 1, 'a repeated request does not reschedule the fade');
    assert.equal(targets[0], club.constructor.VOICE_DUCK_LEVEL);
    club.setVoiceDuck(true, 0.55);
    club.setVoiceDuck(true, 0.55);
    assert.deepEqual(targets, [0.25, 0.55], 'nearby mode eases to a gentler level without rescheduling identical requests');
    club.setVoiceDuck(false);
    assert.equal(targets.at(-1), 1);
    assert.equal(club._audioVolume ?? 1, 1, 'the user\'s own music volume is untouched');
});

test('VR menu: in a room HOME starts with TALK, REACT and CHAT; out of a room they are not there', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {} });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    club.multiplayer = { connected: false };
    const offline = club._vrQuickMenuPageDefinitions('home').map(b => b.label);
    assert.ok(!offline.includes('TALK'));
    club.multiplayer = { connected: true };
    const home = club._vrQuickMenuPageDefinitions('home');
    assert.deepEqual([...home.slice(0, 3).map(b => b.label)], ['TALK', 'REACT', 'CHAT']);
    assert.ok(home.length <= 12, 'the menu has twelve slots');
    assert.equal(home[0].op, 'mic');
    assert.equal(home[1].target, 'gestures');
    assert.equal(home[2].target, 'chat');
    assert.ok(home.some(b => b.label === 'ONLINE'), 'everything else is still reachable');
});

test('VR menu: unavailable buttons are drawn disabled and say why; the chat page sends quick phrases', () => {
    const ClubMultiplayer = class { static EMOJI = []; static QUICK_PHRASES = ['Hi!', 'Great track!']; };
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {}, log: { info() {}, warn() {}, error() {} }, document: {}, ClubMultiplayer });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    const sent = [];
    const toasts = [];
    club.showErrorMessage = m => toasts.push(m);
    club.multiplayer = {
        connected: false, following: false, chat: [], chatUnread: 0, duckForVoice: true,
        isHost: () => false, pendingMusicInfo: () => null, blockedList: () => [],
        canRestrictAudience: () => false,
        audienceLabel: () => 'Everyone',
        sendChat: text => { sent.push(text); return true; }, setDuckForVoice(v) { this.duckForVoice = v; }
    };
    const common = { back: { label: 'BACK', action: 'back' }, close: { label: 'CLOSE', action: 'close' } };
    const mic = { label: 'TALK', action: 'net', op: 'mic' };
    assert.equal(proto._isVRButtonDisabled.call(club, mic), true, 'no mic before joining a room');
    assert.equal(proto._vrNetValue.call(club, mic, false), 'JOIN A ROOM FIRST');
    assert.equal(proto._isVRButtonDisabled.call(club, { action: 'net', op: 'lock' }), true, 'lock is the host\'s');
    assert.equal(proto._isVRButtonDisabled.call(club, { action: 'net', op: 'unblockAll' }), true, 'nobody to unblock');
    assert.equal(proto._isVRButtonDisabled.call(club, { action: 'travel', control: 'danceFloor' }), false);
    club.multiplayer.connected = true;
    assert.equal(proto._isVRButtonDisabled.call(club, mic), false);
    assert.equal(proto._vrNetValue.call(club, mic, false), 'MIC OFF');
    club.multiplayer.following = true;
    assert.equal(proto._isVRButtonDisabled.call(club, { control: 'lightsActive' }), true, 'a guest\'s lighting is the host\'s');
    assert.equal(proto._isVRButtonDisabled.call(club, { control: 'photosensitiveSafeMode' }), false, 'Safe Mode is always the guest\'s own');

    const chat = proto._vrNetPageDefinitions.call(club, 'chat', common);
    assert.equal(chat[0].target, 'chatAudience');
    assert.deepEqual([...chat.filter(b => b.op === 'phrase').map(b => b.phrase)], ['Hi!', 'Great track!']);
    assert.ok(chat.length <= 12);
    proto._runVRNetworkAction.call(club, chat[2]);
    assert.deepEqual([...sent], ['Great track!']);
    const duck = proto._vrNetPageDefinitions.call(club, 'safety', common).find(b => b.op === 'duck');
    assert.ok(duck, 'LOWER MUSIC is on the safety page');
    proto._runVRNetworkAction.call(club, duck);
    assert.equal(club.multiplayer.duckForVoice, false);
    club.multiplayer.chat = [{ name: 'Bo', text: 'hello', self: false }];
    assert.equal(proto._vrNetSubtitle.call(club, 'chat'), 'TO: EVERYONE | BO: HELLO', 'the chat page shows the audience and last message');
});

test('VR recipient pages fit all seven peers and delegate separate chat and voice selections', async () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, BABYLON: {},
        log: { info() {}, warn() {}, error() {} }, document: {}, ClubMultiplayer: class {} });
    const club = Object.create(window.VRClubUI.prototype);
    const calls = [];
    club.showErrorMessage = () => {};
    club.multiplayer = {
        connected: true, chatAudience: ['p1'], voiceAudience: [],
        canRestrictAudience: () => true,
        people: () => Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, name: `Guest ${i + 1}` })),
        setAudience: (scope, ids) => calls.push([scope, ids]),
        toggleAudiencePeer: (scope, id) => calls.push([scope, id]),
        audienceLabel: scope => scope === 'voice' ? 'Nobody selected' : 'Guest 1'
    };
    const common = { back: { action: 'back' }, close: { action: 'close' } };
    for (const scope of ['voice', 'chat']) {
        const buttons = club._vrNetPageDefinitions(`${scope}Audience`, common);
        assert.ok(buttons.length <= 12);
        assert.equal(buttons.filter(b => b.op === 'audiencePeer').length, 7);
        await club._runVRNetworkAction(buttons.find(b => b.op === 'audiencePeer'));
        await club._runVRNetworkAction(buttons.find(b => b.op === 'audienceClear'));
        await club._runVRNetworkAction(buttons.find(b => b.op === 'audienceAll'));
        assert.match(club._vrNetSubtitle(`${scope}Audience`), /^TO: /);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['voice', 'p1'], ['voice', []], ['voice', null],
        ['chat', 'p1'], ['chat', []], ['chat', null]]);
    assert.ok(club._vrNetPageDefinitions('online', common).length <= 12);
});

// ---------------------------------------------------------------------------
// Music-driven show: the kick band, its detector and the performing DJ
// ---------------------------------------------------------------------------

/**
 * A synthetic kick band, frame by frame at 60 Hz, as `_readKickBand` would read it: four-on-the-floor kicks (RMS
 * jumps to 0.42, decays in ~0.12 s) over a plucked eighth-note bassline (0.09, every eighth), a noise floor, and the
 * level normalised against an 8 s half-life peak. `sections` = [[seconds, withKicks], ...].
 */
function kickBandFrames(sections, bpm = 124) {
    const frames = [];
    const beat = 60 / bpm, dt = 1 / 60;
    let t = 0, peak = 1e-3;
    for (const [seconds, kicks] of sections) {
        const end = t + seconds;
        for (; t < end; t += dt) {
            const sinceKick = t % beat, sinceEighth = t % (beat / 2);
            let raw = 0.02 + 0.09 * Math.exp(-sinceEighth / 0.08);
            if (kicks) raw += 0.42 * Math.exp(-sinceKick / 0.12);
            peak = Math.max(raw, peak * Math.pow(0.5, dt / 8));
            frames.push({ t, now: 1000 + t * 1000, low: raw / peak, raw, kicks });
        }
    }
    return frames;
}

test('the kick detector takes kicks, not the bassline, through a groove, a long kick-less breakdown and back', () => {
    const { window } = loadClassic('js/vjDirector.js', { BABYLON: makeBabylonStub() });
    const vj = new window.VJDirector({ vjBPM: 128 });
    const frames = kickBandFrames([[32, true], [24, false], [16, true]]);
    let groove = 0, breakdown = 0, back = 0, firstBack = null;
    for (const f of frames) {
        const before = vj.realOnsetCount;
        vj._detectKick(f.low, f.raw, f.now);
        if (vj.realOnsetCount === before) continue;
        if (f.t < 32) groove++;
        else if (f.t < 56) breakdown++;
        else { back++; if (firstBack === null) firstBack = f.t; }
    }
    const kicksInGroove = Math.ceil(32 * 124 / 60);
    assert.ok(groove >= kicksInGroove - 3 && groove <= kicksInGroove, `groove: ${groove} onsets for ${kicksInGroove} kicks`);
    // 24 s without a kick: the normalising peak has decayed to a sixth, so the bassline alone reaches full scale.
    // Only the raw reference keeps it out.
    assert.equal(breakdown, 0, 'the bassline must not be read as kicks in a breakdown');
    assert.ok(firstBack !== null && firstBack - 56 < 2 * 60 / 124 + 0.05, 'the returning kick must be caught within two beats');
    assert.ok(back >= Math.ceil(16 * 124 / 60) - 3, `after the breakdown: ${back} onsets`);
    assert.ok(Math.abs(vj.bpm - 124) < 2, `tempo read as ${vj.bpm}`);
});

test('the beat envelope is punched at most 2.5 times a second, however fast the track', () => {
    let clock = 0;
    const { window } = loadClassic('js/vjDirector.js', { BABYLON: makeBabylonStub(), performance: { now: () => clock } });
    const vj = new window.VJDirector({ vjBPM: 128 });
    const gapMs = window.VJDirector.MIN_PUNCH_GAP_MS;
    assert.ok(gapMs >= 1000 / 3, 'the punch gap must stay under three a second');
    for (const bpm of [120, 150, 174, 200]) {
        const punches = [];
        for (let i = 0; i < 40; i++) {
            clock += 60000 / bpm;
            vj.beatEnvelope = 0;
            vj._registerBeat(clock, false);
            if (vj.beatEnvelope === 1) punches.push(clock);
        }
        for (let i = 1; i < punches.length; i++) {
            assert.ok(punches[i] - punches[i - 1] >= gapMs, `${bpm} BPM: punches ${punches[i] - punches[i - 1]} ms apart`);
        }
        // At or under 150 BPM every kick still punches.
        if (bpm <= 150) assert.equal(punches.length, 40, `${bpm} BPM must punch every beat`);
        else assert.ok(punches.length >= 18, `${bpm} BPM must still punch every other beat`);
        clock += 2000;
    }
});

test('the kick band reads a breakdown as low energy and the drop as high, and starts over after silence', () => {
    let now = 0;
    const h = createAudioHarness({ performance: { now: () => now } });
    const club = h.club;
    let level = 0;
    club.kickSamples = new Float32Array(512);
    club.kickAnalyser = { getFloatTimeDomainData: (out) => { for (let i = 0; i < out.length; i++) out[i] = (i % 2 ? 1 : -1) * level; } };
    const frame = { hasAudio: true };
    // Groove: a kick every 0.48 s; breakdown: a quiet pad; drop: kicks again, louder.
    const run = (seconds, fn) => {
        const out = [];
        for (let t = 0; t < seconds; t += 1 / 60) { now += 1000 / 60; level = fn(t); club._readKickBand(frame, now); out.push(frame.energy); }
        return out;
    };
    const kick = (amp) => (t) => 0.03 + amp * Math.exp(-(t % 0.484) / 0.12);
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const groove = run(40, kick(0.4)).slice(-600);
    const breakdown = run(12, () => 0.03).slice(-300);
    const drop = run(8, kick(0.5)).slice(-240);
    assert.ok(mean(groove) > 0.35 && mean(groove) < 0.8, `groove energy ${mean(groove)}`);
    assert.ok(mean(breakdown) < 0.2, `breakdown energy ${mean(breakdown)}`);
    assert.ok(mean(drop) > mean(groove) + 0.15, `drop ${mean(drop)} vs groove ${mean(groove)}`);
    assert.ok(frame.low >= 0 && frame.low <= 1, 'the normalised level stays in 0..1');
    // Three seconds of silence, then a new quiet track: it is its own reference, not a breakdown of the last one.
    run(3, () => 0);
    const next = run(4, kick(0.1)).slice(-120);
    assert.ok(mean(next) > 0.35, `a quieter new track must not read as a breakdown (${mean(next)})`);
    // No kick analyser (an old browser): the fields say so and the legacy detector keeps the beat.
    const bare = { hasAudio: true };
    club.kickAnalyser = null;
    club._readKickBand(bare, now);
    assert.equal(bare.low, null);
    assert.equal(bare.energy, null);
});

test('the kick band catches the same kicks at 60, 30, 20 and 12 frames a second', () => {
    // A continuous waveform under 120 Hz, as the kick analyser holds it: 124 BPM kicks (a 55 Hz thump) over a plucked
    // eighth-note bassline. Reading only the newest ~11 ms once per rendered frame caught 99% of a real set's beats
    // at 60 fps, 23% at 30 fps and none at 12 fps, and the crowd stood still whenever the room was heavy to draw.
    const rate = 48000, seconds = 30, bpm = 124, beat = 60 / bpm;
    const wave = new Float32Array(Math.ceil((seconds + 1) * rate));
    for (let n = 0; n < wave.length; n++) {
        const t = n / rate;
        const kick = 0.5 * Math.exp(-(t % beat) / 0.12) * Math.sin(2 * Math.PI * 55 * t);
        const bass = 0.12 * Math.exp(-(t % (beat / 2)) / 0.08) * Math.sin(2 * Math.PI * 110 * t);
        wave[n] = kick + bass + 0.01 * Math.sin(2 * Math.PI * 40 * t);
    }
    const { window } = loadClassic('js/vjDirector.js', { BABYLON: makeBabylonStub() });
    const kicks = Math.floor(seconds / beat);
    for (const fps of [60, 30, 20, 12]) {
        const club = createAudioHarness().club;
        const ctx = { sampleRate: rate, currentTime: 0, state: 'running' };
        club.audioContext = ctx;
        club.kickSamples = new Float32Array(8192);
        club.kickAnalyser = {
            getFloatTimeDomainData(out) {
                const end = Math.round(ctx.currentTime * rate);
                for (let i = 0; i < out.length; i++) { const n = end - out.length + i; out[i] = n >= 0 ? wave[n] : 0; }
            }
        };
        const vj = new window.VJDirector({ vjBPM: 128 });
        const frame = { hasAudio: true };
        for (let now = 0; now < seconds * 1000; now += 1000 / fps) {
            ctx.currentTime = now / 1000;
            club._readKickBand(frame, now);
            vj._detectOnset(frame, now);
        }
        assert.ok(vj.realOnsetCount >= kicks - 4 && vj.realOnsetCount <= kicks + 1,
            `${fps} fps: ${vj.realOnsetCount} onsets for ${kicks} kicks`);
        assert.ok(Math.abs(vj.bpm - bpm) < 3, `${fps} fps: tempo read as ${vj.bpm}`);
    }
});

/**
 * The two bands the club reads, as continuous waveforms (48 kHz): `kick(t)` under 120 Hz and `high(t)` above 200 Hz,
 * fed through the real _readKickBand and VJDirector at 60 frames a second. Returns the director and a log per second.
 */
function runBands({ seconds, kick = () => 0, high = () => 0, fps = 60, before = null, each = null }) {
    const rate = 48000;
    const kickWave = new Float32Array(Math.ceil((seconds + 1) * rate));
    const highWave = new Float32Array(kickWave.length);
    for (let n = 0; n < kickWave.length; n++) { kickWave[n] = kick(n / rate, n); highWave[n] = high(n / rate, n); }
    const { window } = loadClassic('js/vjDirector.js', { BABYLON: makeBabylonStub() });
    const club = createAudioHarness().club;
    const ctx = { sampleRate: rate, currentTime: 0, state: 'running' };
    const tap = wave => ({
        getFloatTimeDomainData(out) {
            const end = Math.round(ctx.currentTime * rate);
            for (let i = 0; i < out.length; i++) { const n = end - out.length + i; out[i] = n >= 0 ? wave[n] : 0; }
        }
    });
    Object.assign(club, {
        audioContext: ctx, kickSamples: new Float32Array(8192), rhythmSamples: new Float32Array(8192),
        kickAnalyser: tap(kickWave), rhythmAnalyser: tap(highWave)
    });
    const vj = new window.VJDirector({ vjBPM: 128 });
    if (before) before(vj);
    const frame = { hasAudio: true };
    const log = [];
    for (let now = 0; now < seconds * 1000; now += 1000 / fps) {
        ctx.currentTime = now / 1000;
        club._readKickBand(frame, now);
        vj._detectOnset(frame, now);
        vj._flywheel(now);   // as update() runs it
        if (each) each(vj, now);
        if (Math.floor(now / 1000) !== Math.floor((now - 1000 / fps) / 1000)) {
            log.push({ t: Math.round(now / 1000), present: vj.rhythmPresent, strength: vj.rhythmStrength, bpm: vj.bpm, rhythmBpm: vj.rhythmBpm });
        }
    }
    return { vj, log, window };
}

/** Deterministic noise. */
function noiseSource(seed = 7) {
    let s = seed;
    return () => { s = (s * 16807) % 2147483647; return s / 1073741823.5 - 1; };
}

test('the rest of the rhythm: hats and a snare, or a synth arpeggio, are a pulse; a swelling pad, random hits and silence are not', () => {
    const bpm = 124, beat = 60 / bpm;
    const noise = noiseSource();
    const pad = t => 0.05 * Math.sin(2 * Math.PI * 330 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.1 * t));
    const hatsAndSnare = t => {
        const eighth = t % (beat / 2), bar = t % (4 * beat);
        const snare = (bar >= beat && bar < 2 * beat) || (bar >= 3 * beat) ? Math.exp(-((t % beat)) / 0.09) * 0.35 : 0;
        return pad(t) + noise() * (0.12 * Math.exp(-eighth / 0.025) + snare);
    };
    const arp = t => {
        const sixteenth = beat / 4, i = Math.floor(t / sixteenth) % 4;
        const f = [440, 554, 659, 880][i];
        return pad(t) + 0.2 * Math.exp(-(t % sixteenth) / 0.05) * Math.sign(Math.sin(2 * Math.PI * f * t));
    };
    const hits = (() => {
        // Poisson-timed noise hits, about three a second, with no tempo.
        const r = noiseSource(99), times = [];
        for (let t = 0; t < 40;) { t += -Math.log(Math.max(1e-6, (r() + 1) / 2)) / 3; times.push(t); }
        return t => { let v = 0; for (const h of times) { if (h > t) break; if (t - h < 0.2) v += Math.exp(-(t - h) / 0.04); } return pad(t) + noise() * 0.2 * v; };
    })();
    const verdict = high => {
        const { log } = runBands({ seconds: 30, high });
        const late = log.filter(entry => entry.t >= 10);
        return { share: late.filter(entry => entry.present).length / late.length, strength: late.at(-1).strength, bpm: late.at(-1).rhythmBpm };
    };
    const hats = verdict(hatsAndSnare);
    assert.ok(hats.share > 0.9, `hats and a snare: a pulse only ${(hats.share * 100).toFixed(0)}% of the time (strength ${hats.strength.toFixed(2)})`);
    assert.ok(Math.abs(hats.bpm - bpm) < 4 || Math.abs(hats.bpm - bpm / 2) < 3, `hats and a snare read as ${hats.bpm.toFixed(1)} BPM`);
    const arpeggio = verdict(arp);
    assert.ok(arpeggio.share > 0.9, `a synth arpeggio: a pulse only ${(arpeggio.share * 100).toFixed(0)}% of the time (strength ${arpeggio.strength.toFixed(2)})`);
    for (const [name, high] of [['a swelling pad', pad], ['random hits', hits], ['silence', () => 0]]) {
        const v = verdict(high);
        assert.ok(v.share < 0.1, `${name} read as a pulse ${(v.share * 100).toFixed(0)}% of the time (strength ${v.strength.toFixed(2)})`);
    }
});

test('in a breakdown the hats keep the dance grid on the beat even when the tempo was read a little wrong', () => {
    const bpm = 124, beat = 60 / bpm;
    const noise = noiseSource(3);
    const kickUntil = 16;
    const kick = t => t < kickUntil ? 0.5 * Math.exp(-(t % beat) / 0.12) * Math.sin(2 * Math.PI * 55 * t) : 0;
    const hats = t => noise() * (0.12 * Math.exp(-(t % (beat / 2)) / 0.025)
        + ((t % (4 * beat)) >= beat && (t % (4 * beat)) < 2 * beat || (t % (4 * beat)) >= 3 * beat ? 0.3 * Math.exp(-(t % beat) / 0.09) : 0));
    // Where the grid's last beat is against the music's, in beats (0 = on the beat).
    const phaseError = vj => {
        const t = vj.lastBeatAt / 1000;
        return Math.abs(((t / beat) % 1 + 1.5) % 1 - 0.5);
    };
    const run = high => {
        let drifted = false;
        return runBands({
            seconds: 60, kick, high,
            // The breakdown starts with the tempo misread by 0.7 BPM (once the kick's own envelope has stopped
            // correcting it): over the next 41 s the flywheel alone drifts half a beat.
            each: (vj, now) => { if (!drifted && now >= (kickUntil + 3) * 1000) { vj.bpm = bpm - 0.7; drifted = true; } }
        }).vj;
    };
    const withHats = run(hats);
    assert.ok(withHats.realOnsetCount > 20, 'the groove before the breakdown was not heard');
    assert.equal(withHats.rhythmPresent, true, 'the hats were not heard as a pulse');
    assert.ok(phaseError(withHats) < 0.1, `with hats the grid is ${phaseError(withHats).toFixed(2)} beats off`);
    const alone = run(() => 0);
    assert.ok(phaseError(alone) > 0.3, `without hats the misread tempo should drift (${phaseError(alone).toFixed(2)})`);
});

/** A 55 Hz kick thump at each of `hits` (seconds, ascending), as the kick band holds it. Sampled in order. */
function kickTrack(hits) {
    let next = 0;
    return t => {
        while (next < hits.length && hits[next] <= t) next++;
        let v = 0.01 * Math.sin(2 * Math.PI * 40 * t);
        for (let i = next - 1; i >= 0 && t - hits[i] < 0.6; i--) {
            v += 0.5 * Math.exp(-(t - hits[i]) / 0.12) * Math.sin(2 * Math.PI * 55 * (t - hits[i]));
        }
        return v;
    };
}

test('a syncopated hit in the kick band neither speeds the tempo up nor adds a beat to the bar', () => {
    // Real progressive house (Resident 801): a bass note or an extra kick on "and-a" of 2 and 4 was counted as a beat.
    // The kick-to-kick median read the 124 BPM set as 140-167 BPM for minutes and the crowd danced visibly too fast.
    const bpm = 124, beat = 60 / bpm, seconds = 40;
    const hits = [], onGrid = [];
    for (let b = 0; b * beat < seconds + 1; b++) {
        hits.push(b * beat); onGrid.push(b * beat);
        if (b % 2 === 1) hits.push((b + 0.6) * beat);   // beats 1.6 and 3.6 of every bar
    }
    hits.sort((a, b) => a - b);
    const noise = noiseSource(3);
    const hats = t => noise() * 0.1 * Math.exp(-(t % (beat / 2)) / 0.025);
    let countedAt15 = 0;
    const { vj, log } = runBands({
        seconds, kick: kickTrack(hits), high: hats,
        each: (v, now) => { if (!countedAt15 && now >= 15000) countedAt15 = v.realOnsetCount; }
    });
    for (const entry of log.filter(e => e.t >= 15)) {
        assert.ok(Math.abs(entry.bpm - bpm) < 2, `at ${entry.t} s the tempo read ${entry.bpm.toFixed(1)} BPM`);
    }
    const beats = onGrid.filter(t => t >= 15 && t < seconds).length;
    const counted = vj.realOnsetCount - countedAt15;
    assert.ok(Math.abs(counted - beats) <= 3, `${counted} beats counted for ${beats} kicks (the syncopation is ${beats / 2} more)`);
    const phase = ((vj.lastBeatAt / 1000) % beat) / beat;
    assert.ok(Math.min(phase, 1 - phase) < 0.1, `the beat sits ${phase.toFixed(2)} of a beat off the kick`);
});

test('when the kick really moves off the grid, the grid follows it within a few beats', () => {
    // A mix that lands half a beat late: every kick is "off the grid" from then on.
    const bpm = 124, beat = 60 / bpm, seconds = 34, shiftAt = 20;
    const hits = [];
    for (let b = 0; b * beat < seconds + 1; b++) hits.push(b * beat + (b * beat >= shiftAt ? beat / 2 : 0));
    const { vj } = runBands({ seconds, kick: kickTrack(hits) });
    const sinceReal = (seconds * 1000 - vj.lastRealOnsetAt) / 1000;
    const phase = ((shiftAt + beat / 2 - sinceReal) % beat + beat) % beat / beat;
    assert.ok(Math.min(phase, 1 - phase) < 0.1, `the last accepted kick sits ${phase.toFixed(2)} of a beat off the moved kick`);
    assert.ok(Math.abs(vj.bpm - bpm) < 3, `the tempo read ${vj.bpm.toFixed(1)} BPM after the move`);
});

test('the crowd stays on the beat with the lighter moves when only the rest of the rhythm carries on', () => {
    const { CrowdDance, choreographer } = loadCrowdDance(29);
    const dancers = Array.from({ length: 120 }, () => choreographer.createDancer(ALL_MOVES));
    // A groove, then 20 s of hats only, then the kick again, then 10 s of nothing.
    const phase = t => (t < 15 ? 'kick' : t < 35 ? 'rhythm' : t < 45 ? 'kick' : 'none');
    const each = (m, t) => { const p = phase(t); m.beatPresent = p === 'kick'; m.rhythm = p === 'rhythm'; m.energy = p === 'rhythm' ? 0.25 : 0.6; };
    const out = {};
    for (const dancer of dancers) {
        const frames = playDancer(CrowdDance, choreographer, dancer, { seconds: 55, each, fps: 30 });
        const rhythm = frames.filter(f => phase(f.t) === 'rhythm');
        assert.ok(rhythm.every(f => f.move !== 'Groove_HandsUp'), 'hands in the air in a breakdown');
        assert.ok(frames.filter(f => phase(f.t) === 'none').every(f => f.move === 'Groove_Sway'), 'with no pulse at all they sway');
        // On the grid: the clip's phase follows the beat, whatever the move.
        for (const f of rhythm.filter(f => f.t > 17)) {
            const meta = CrowdDance.MOVES[f.move];
            const k = f.half ? 0.5 : 1;
            const anchor = f.half && meta.halfAnchor !== undefined ? meta.halfAnchor : meta.anchor;
            const want = CrowdDance.wrap01(((f.beat - f.lag) * k + anchor + f.offset) / meta.beats);
            assert.ok(Math.abs(CrowdDance.wrapHalf(f.frac - want)) * meta.beats / k < 0.12, `${f.move} off the beat in the breakdown`);
        }
    }
    const d = choreographer.step(dancers[0], { beatPresent: false, rhythm: true, beat: 200, bpm: 124, energy: 0.25 }, null, out);
    const base = 124 / 120;
    assert.ok([base, base / 2].some(b => Math.abs(d.speed - b) < 1e-9),
        `with a pulse they move at the track's tempo (or half of it), not the slow free pace (${d.speed})`);
    // Across the floor the breakdown is varied, not everyone swaying.
    const moves = new Set();
    for (const dancer of dancers.slice(0, 40)) {
        const frames = playDancer(CrowdDance, choreographer, dancer, { seconds: 40, each: (m, t) => { m.beatPresent = t < 5; m.rhythm = t >= 5; m.energy = 0.25; }, fps: 20 });
        frames.filter(f => f.t > 6).forEach(f => moves.add(f.move));
    }
    assert.ok(moves.size >= 4 && moves.has('Groove_Sway'), `in a breakdown the floor does ${[...moves].join(', ')}`);
});

test('with a trusted kick the rig dips deeper between kicks, but not under Photosensitive Safe Mode', () => {
    const { window } = loadClassic('js/showDirector.js');
    const between = (audioData, safe) => {
        const club = { vjManualMode: false, photosensitiveSafeMode: safe, vjDirector: { paletteMode: 'analogous' } };
        const director = new window.ShowDirector(club);
        director._cue = { look: 'detonation', bars: 4 };
        director._cueStartBar = 0;
        director._barCounter = 0;
        director._beatInBar = 0;
        director._intensity = 0;
        director._applyContinuous({ beatEnvelope: 0, blackoutUntil: 0 }, audioData);
        return club.masterIntensity;
    };
    const kickBand = { hasAudio: true, low: 0.2, energy: 0.5 };
    const legacy = { hasAudio: true };
    assert.ok(between(kickBand, false) < between(legacy, false) * 0.8, 'the kick band must deepen the breath');
    assert.equal(between(kickBand, true), between(legacy, true), 'Safe Mode keeps the shallow breath');
});

function loadDJPerformer(seed = 7) {
    const { window } = loadClassic('js/djPerformer.js');
    let s = seed;
    const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const desk = { cx: 0, near: -18.89, far: -18.35, top: 1.54, halfWidth: 0.51 };
    const dj = new window.DJPerformer({ x: 0, z: -19.1, groundY: 0.5, eyeHeight: 1.65, desk, rng });
    return { dj, desk, DJPerformer: window.DJPerformer };
}

test('DJ gestures remain continuous when tempo changes after a long set', () => {
    const { dj } = loadDJPerformer();
    const music = { hasAudio: true, beatPhase: 0.2, bar: 0, energy: 0.7, drop: false, bpm: 120 };
    dj.time = 1200;
    dj._begin('mix', 99);
    dj.update(1 / 60, music);
    const x = dj._goalL.x;
    const z = dj._goalL.z;
    const knob = dj._knob.at;
    music.bpm = 120.1;
    dj.update(1 / 60, music);
    assert.ok(Math.hypot(dj._goalL.x - x, dj._goalL.z - z) < 0.003);
    assert.equal(dj._knob.at, knob);
});

test('every DJ activity and eased transition produces hands accepted by the real relay', () => {
    for (const fps of [12, 60, 120]) {
        const { dj } = loadDJPerformer();
        const music = { hasAudio: true, beatPhase: 0, bar: 0, energy: 0.8, drop: false, bpm: 124 };
        for (const activity of ['mix', 'cue', 'tweak', 'crowd', 'handsUp', 'mix']) {
            dj._visitor = { id: 'guest', x: 2, z: -16 };
            dj._begin(activity, 99);
            for (let frame = 0; frame < fps * 2; frame++) {
                const pose = dj.update(1 / fps, music);
                const hands = {};
                for (const side of ['left', 'right']) {
                    const h = pose[side];
                    hands[side] = { ...h, x: h.x - pose.x, y: h.y - pose.eyeY, z: h.z - pose.z };
                    assert.ok(Math.abs(h.fx * h.ux + h.fy * h.uy + h.fz * h.uz) < 1e-10);
                }
                const sanitized = sanitizeState({ x: pose.x, y: pose.eyeY, z: pose.z, rotY: 0, hands });
                for (const side of ['left', 'right']) assert.ok(sanitized.hands[side], `${activity}/${side} rejected at ${fps} Hz`);
            }
        }
    }
});

/** Run the performer at 60 Hz on a 124 BPM grid; `each` may change the music. */
function perform(dj, seconds, { energy = 0.5, hasAudio = true, each = null, t0 = 0 } = {}) {
    const music = { hasAudio, beatPhase: 0, bar: 0, energy, drop: false, bpm: 124 };
    const frames = [];
    for (let t = t0; t < t0 + seconds; t += 1 / 60) {
        const beats = t * 124 / 60;
        music.beatPhase = beats % 1;
        music.bar = Math.floor(beats / 4);
        music.drop = false;
        if (each) each(music, t);
        const pose = dj.update(1 / 60, music);
        frames.push({
            t,
            bar: music.bar,
            activity: dj.activity,
            pitch: pose.headPitch,
            eyeY: pose.eyeY,
            leftX: pose.left.x,
            leftY: pose.left.y,
            rightX: pose.right.x,
            rightY: pose.right.y,
            rightZ: pose.right.z,
            headYaw: pose.headYaw,
            goalLeftTwist: dj._goalL.uy,
            goalRightTwist: dj._goalR.uy,
            pose
        });
    }
    return frames;
}

test('the DJ changes what they are doing only on bar lines, and does more than one thing', () => {
    const { dj } = loadDJPerformer();
    const frames = perform(dj, 120);
    const seen = new Set();
    for (let i = 1; i < frames.length; i++) {
        seen.add(frames[i].activity);
        if (frames[i].activity !== frames[i - 1].activity) {
            assert.notEqual(frames[i].bar, frames[i - 1].bar, `changed to ${frames[i].activity} mid-bar at ${frames[i].t.toFixed(2)} s`);
        }
    }
    for (const a of ['mix', 'cue', 'tweak', 'crowd']) assert.ok(seen.has(a), `never did ${a} in two minutes`);
    // Same pose object every frame: nothing allocated per frame.
    assert.ok(frames.every(f => f.pose === frames[0].pose));
    assert.ok(frames.every(f => Number.isFinite(f.pitch) && Number.isFinite(f.pose.left.y) && Number.isFinite(f.pose.right.z)));
});

test('the DJ puts their hands up on the drop, and works the controller while mixing', () => {
    const { dj, desk } = loadDJPerformer();
    dj._begin('mix', 99);
    const mixing = perform(dj, 3);
    const p = mixing[mixing.length - 1].pose;
    for (const hand of [p.left, p.right]) {
        assert.ok(Math.abs(hand.y - (desk.top + 0.035)) < 0.02, `hand at y ${hand.y}, not on the controller`);
        assert.ok(hand.z > desk.near && hand.z < desk.far, `hand at z ${hand.z}, off the controller`);
        assert.ok(Math.abs(hand.x - desk.cx) < desk.halfWidth, `hand at x ${hand.x}, off the controller`);
    }
    let dropAt = null;
    const frames = perform(dj, 12, { t0: 3, each: (music, t) => { if (dropAt === null && t > 4) { music.drop = true; dropAt = t; } } });
    const at = frames.findIndex(f => f.t >= dropAt);
    assert.equal(frames[at].activity, 'handsUp', 'a drop puts the hands up at once');
    const up = frames[Math.min(frames.length - 1, at + 50)];
    assert.ok(up.leftY > up.eyeY && up.rightY > up.eyeY, 'both hands above the head');
    assert.notEqual(frames[frames.length - 1].activity, 'handsUp', 'and down again a couple of bars later');
    // Without music there is no drop to react to.
    const { dj: quiet } = loadDJPerformer();
    perform(quiet, 2, { hasAudio: false, each: (music) => { music.drop = true; } });
    assert.notEqual(quiet.activity, 'handsUp');
});

test('the DJ never beat-pumps a crowd arm and uses only one finite lift on a real drop', () => {
    const { dj, desk, DJPerformer } = loadDJPerformer();
    dj._begin('crowd', 99);
    const crowd = perform(dj, 12, { energy: 1 });
    for (const frame of crowd.slice(60)) {
        assert.ok(Math.abs(frame.leftY - desk.top - 0.035) < 0.002);
        assert.ok(Math.abs(frame.rightY - desk.top - 0.035) < 0.002, 'no alternating-beat fist pump');
    }
    const calm = loadDJPerformer().dj;
    assert.ok(!perform(calm, 120, { energy: 1 }).some(frame => frame.activity === 'handsUp'),
        'sustained loud music never starts a hands-up loop');
    const celebrate = loadDJPerformer().dj;
    celebrate._begin('handsUp', 99);
    const frames = perform(celebrate, 10, { energy: 1 });
    for (const key of ['leftY', 'rightY']) {
        let peaks = 0, rising = true;
        for (let i = 1; i < frames.length; i++) {
            if (rising && frames[i][key] < frames[i - 1][key] - 0.00001) { peaks++; rising = false; }
            if (!rising) assert.ok(frames[i][key] <= frames[i - 1][key] + 0.00001, 'a lowering hand cannot pump back up');
        }
        assert.equal(peaks, 1, 'one raise, hold and lower per arm');
        assert.ok(Math.abs(frames.at(-1)[key] - desk.top - 0.035) < 0.002, 'hands return to the desk');
    }
    const held = loadDJPerformer().dj;
    perform(held, DJPerformer.CELEBRATION_COOLDOWN + 4, { each: music => { music.drop = true; } });
    assert.notEqual(held.activity, 'handsUp', 'a held drop flag cannot continually restart the gesture');
    const repeated = loadDJPerformer().dj;
    perform(repeated, 8, { each: (music, t) => { music.drop = t < 0.02 || (t > 4 && t < 4.02); } });
    assert.ok(repeated._lastCelebrationAt < 0.1, 'nearby drop edges do not repeat the lift');
});

test('the DJ holds a five-beat peak gesture without a bar line cutting it short', () => {
    for (const bpm of [120, 160]) for (const fps of [30, 90]) for (const offset of [0, 2, 3.8]) {
        const { dj, DJPerformer } = loadDJPerformer();
        const rate = bpm / 60, dt = 1 / fps;
        const music = { hasAudio: true, bpm, energy: 0.9, beatPhase: 0, bar: 0, drop: false };
        let startedAt = null, overheadSeconds = 0, returned = false;
        for (let frame = 0; frame < (8 + offset + 8) / rate * fps; frame++) {
            const time = frame * dt, beat = time * rate;
            music.beatPhase = beat % 1;
            music.bar = Math.floor(beat / 4);
            music.drop = startedAt === null && beat >= 8 + offset;
            if (music.drop) startedAt = time;
            const pose = dj.update(dt, music);
            if (startedAt === null) continue;
            const elapsedBeats = (time - startedAt) * rate;
            const label = `${bpm} BPM, ${fps} Hz, drop ${offset} beats into the bar`;
            if (elapsedBeats < DJPerformer.CELEBRATION_BEATS - 0.12) {
                assert.equal(dj.activity, 'handsUp', `${label}: peak cut short`);
            }
            if (elapsedBeats >= 1.8 && elapsedBeats <= 3.3) {
                assert.ok(pose.left.y > pose.eyeY && pose.right.y > pose.eyeY, `${label}: hands lowered during the hold`);
            }
            if (pose.left.y > pose.eyeY && pose.right.y > pose.eyeY) overheadSeconds += dt;
            if (elapsedBeats >= DJPerformer.CELEBRATION_BEATS + 0.25) {
                assert.notEqual(dj.activity, 'handsUp', `${label}: peak held past five beats`);
                returned = true;
            }
        }
        assert.ok(overheadSeconds >= 2.0 / rate, 'the overhead hold must occupy the middle of the five-beat gesture');
        assert.ok(returned, 'the DJ must return to work after five beats');
    }
});

test('the DJ peak gesture follows a tempo change without jumping to its end', () => {
    const { dj, desk } = loadDJPerformer();
    dj._begin('handsUp', 99);
    const dt = 1 / 60;
    let beat = 0;
    while (beat < 8) {
        const bpm = beat < 2 ? 120 : 180;
        const pose = dj.update(dt, { hasAudio: true, bpm, energy: 0.9, beatPhase: beat % 1, bar: Math.floor(beat / 4) });
        beat += dt * bpm / 60;
        if (beat >= 2.4 && beat <= 3.3) {
            assert.ok(pose.left.y > pose.eyeY && pose.right.y > pose.eyeY, 'a faster tempo ended the hold early');
        }
    }
    for (const hand of [dj.pose.left, dj.pose.right]) {
        assert.ok(Math.abs(hand.y - desk.top - 0.035) < 0.002, 'the hands must return after five beats');
    }
});

test('the DJ keeps mixing when a local or remote guest approaches the booth', () => {
    const { dj } = loadDJPerformer();
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}
    });
    const local = { x: 2, z: -6 };
    const remote = { id: 'remote', root: { position: { x: -2, z: -6 } } };
    const club = Object.assign(Object.create(window.VRClubAudioCrowd.prototype), {
        _playerCamera: () => ({ position: local }),
        _unanalysedDanceMusic: () => null,
        _djPerformer: dj,
        _djRig: { ok: true, root: { isEnabled: () => true }, update() {} },
        avatarManager: { remotes: new Map([[remote.id, remote]]) }
    });
    const tick = () => club._updateDJ(1 / 60, { hasAudio: true, energy: 0.6 });
    tick();
    local.z = -15;
    tick();
    assert.equal(dj.activity, 'mix', 'the local guest interrupted mixing');
    local.z = -6;
    remote.root.position.z = -15;
    tick();
    assert.equal(dj.activity, 'mix', 'the remote guest interrupted mixing');
});

test('the DJ nods and bounces on the beat, deeper when the music is louder', () => {
    const swing = (energy, key) => {
        const { dj } = loadDJPerformer();
        dj._begin('mix', 99);
        const frames = perform(dj, 6, { energy }).slice(-120);
        const values = frames.map(f => f[key]);
        // The nod peaks on the beat: compare the frames nearest the beat with those half a beat later.
        return Math.max(...values) - Math.min(...values);
    };
    assert.ok(swing(0.9, 'pitch') > swing(0.1, 'pitch') * 2, 'nod depth must grow with energy');
    assert.ok(swing(0.9, 'eyeY') > swing(0.1, 'eyeY') * 2, 'knee bounce must grow with energy');
    const { dj } = loadDJPerformer();
    dj._begin('mix', 99);
    const frames = perform(dj, 4, { energy: 0.8 });
    const onBeat = frames.filter(f => (f.t * 124 / 60) % 1 < 0.04).slice(-4);
    const offBeat = frames.filter(f => Math.abs((f.t * 124 / 60) % 1 - 0.5) < 0.04).slice(-4);
    assert.ok(Math.max(...onBeat.map(f => f.eyeY)) < Math.min(...offBeat.map(f => f.eyeY)), 'down on the beat, up between');
});

test('the DJ keeps nodding evenly through missed beats and follows a real phase change smoothly', () => {
    for (const fps of [30, 60, 90]) {
        const { dj } = loadDJPerformer();
        const reference = loadDJPerformer().dj;
        dj._begin('mix', 99);
        reference._begin('mix', 99);
        let worstBounceError = 0;
        for (let frame = 0; frame < fps * 12; frame++) {
            const beat = frame / fps * 124 / 60;
            const whole = Math.floor(beat), phase = beat % 1;
            // A missed kick leaves the director's phase clamped at 1 until the flywheel catches up.
            const observed = whole % 4 === 2 && phase < 0.5 ? 0 : phase;
            const music = { hasAudio: true, bpm: 124, energy: 0.8, bar: Math.floor(beat / 4), beatPhase: observed };
            const pose = dj.update(1 / fps, music);
            music.beatPhase = phase;
            const ideal = reference.update(1 / fps, music);
            worstBounceError = Math.max(worstBounceError, Math.abs(pose.eyeY - ideal.eyeY));
        }
        assert.ok(worstBounceError < 0.006, `${fps} Hz: missed beats distorted the bounce by ${worstBounceError} m`);

        let previousY = dj.pose.eyeY, worstStep = 0, finalError = 0;
        for (let frame = 0; frame < fps * 4; frame++) {
            const phase = ((12 + frame / fps) * 124 / 60 + 0.22) % 1;
            const music = { hasAudio: true, bpm: 124, energy: 0.8, bar: 8, beatPhase: phase };
            const pose = dj.update(1 / fps, music);
            worstStep = Math.max(worstStep, Math.abs(pose.eyeY - previousY));
            previousY = pose.eyeY;
            const accent = Math.max(0, Math.cos(2 * Math.PI * (phase - 0.08))) ** 2;
            finalError = Math.abs(pose.eyeY - (dj.home.groundY + dj.eye - (0.007 + 0.024 * 0.8) * accent));
        }
        assert.ok(worstStep < 0.013, `${fps} Hz: phase correction snapped the body by ${worstStep} m`);
        assert.ok(finalError < 0.001, `${fps} Hz: the DJ did not settle onto the new beat`);
    }
});

test('a sparse audio frame does not switch the DJ to the silent clock or consume activity bars', () => {
    let now = 1000;
    const { VRClubAudioCrowd } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, performance: { now: () => now }
    }).window;
    const club = {
        _djRig: { ok: true, root: { isEnabled: () => true }, update() {} },
        _djPerformer: { update() {} },
        vjDirector: { bpm: 124, beatNumber: 32 }, barPhase: 0.1,
        _unanalysedDanceMusic: () => null, _playerCamera: () => null
    };
    const update = hasAudio => VRClubAudioCrowd.prototype._updateDJ.call(club, 1 / 60, { hasAudio, energy: 0.8 });
    update(true);
    assert.equal(club._djMusic.hasAudio, true);
    const bar = club._djMusic.bar;
    now += 100;
    update(false);
    assert.equal(club._djMusic.hasAudio, true, 'one quiet frame switched the DJ off the music grid');
    assert.equal(club._djMusic.bar, bar);
    now += 1500;
    update(false);
    assert.equal(club._djMusic.hasAudio, false, 'genuine silence must still reach the DJ');
});

test('Gashouder DJ celebrations consume only a fresh, strong shared show return', () => {
    let now = 10000;
    const { VRClubAudioCrowd } = loadClassic('js/club/11-audio-crowd.js', {
        VRClubUI: class {}, performance: { now: () => now }
    }).window;
    const show = {
        _setPiece: null, setPieces: { release: {} }, _movementName: 'pulse', _energy: 0.1,
        musicTransition: { serial: 0, confirmed: false, strength: 0, at: now }
    };
    const vj = {
        bpm: 120, beatNumber: 0, realOnsetCount: 10, lastRealOnsetAt: now - 100, onsetStreak: 2
    };
    const celebrations = [];
    const club = Object.assign(Object.create(VRClubAudioCrowd.prototype), {
        venueId: 'gashouder',
        _audioKind: 'stream',
        audioElement: { currentSrc: 'https://audio.example/set.mp3', currentTime: 50 },
        _djRig: { ok: true, root: { isEnabled: () => true }, update() {} },
        _djPerformer: { update(_dt, music) { celebrations.push(music.drop); } },
        vjDirector: vj,
        showDirector: show,
        barPhase: 0,
        _unanalysedDanceMusic: () => null,
        getGashouderLookaheadWindow() { throw new Error('the DJ must not make an independent forecast decision'); }
    });
    const update = () => VRClubAudioCrowd.prototype._updateDJ.call(club, 1 / 60, { hasAudio: true, energy: 0.5 });

    update();
    show._setPiece = show.setPieces.release;
    update();
    assert.equal(celebrations.at(-1), false, 'a show release alone is not a musical peak');

    Object.assign(show.musicTransition, { serial: 1, confirmed: false, strength: 1 });
    update();
    assert.equal(celebrations.at(-1), false, 'arming a forecast is not a confirmed return');
    Object.assign(show.musicTransition, { serial: 2, confirmed: true, strength: 0.6 });
    update();
    assert.equal(celebrations.at(-1), false, 'a gentle return should not get a peak celebration');

    Object.assign(show.musicTransition, { serial: 3, confirmed: true, strength: 1 });
    update();
    assert.equal(celebrations.at(-1), true);
    update();
    assert.equal(celebrations.at(-1), false, 'one shared return produces one celebration edge');
    now += 1000;
    show.musicTransition.serial++;
    update();
    assert.equal(celebrations.at(-1), false, 'late body creation must not celebrate an old return');
});

test('the DJ uses deliberate, asymmetric role gestures instead of mirrored continuous loops', () => {
    const { dj, DJPerformer } = loadDJPerformer();
    assert.equal(DJPerformer.ACTIVITIES.cue.bars, 2, 'cueing holds the headphone for too long');
    assert.equal(DJPerformer._turnGesture(0.3), 1);
    assert.equal(DJPerformer._turnGesture(0.6), 1, 'a knob turn needs a readable hold');
    assert.ok(DJPerformer._turnGesture(0.05) < DJPerformer._turnGesture(0.15));
    assert.ok(DJPerformer._turnGesture(0.75) > DJPerformer._turnGesture(0.95));

    dj._begin('tweak', 99);
    const tweaking = perform(dj, 4, { energy: 0.8 });
    const intentional = tweaking.filter(frame =>
        Math.abs(frame.goalLeftTwist) > 0.05 || Math.abs(frame.goalRightTwist) > 0.05);
    assert.ok(intentional.some(frame => Math.abs(frame.goalLeftTwist) > 0.05));
    assert.ok(intentional.some(frame => Math.abs(frame.goalRightTwist) > 0.05));
    assert.ok(intentional.every(frame =>
        !(Math.abs(frame.goalLeftTwist) > 0.05 && Math.abs(frame.goalRightTwist) > 0.05)),
    'both hands twist in mechanical synchrony');

    dj._begin('handsUp', 99);
    const celebrating = perform(dj, 2, { energy: 0.9, t0: 4 });
    assert.ok(Math.max(...celebrating.map(frame => Math.abs(frame.leftY - frame.rightY))) > 0.035,
        'hands-up remains perfectly mirrored');

});

// ---------------------------------------------------------------------------
// The street door: the bouncer and the queue
// ---------------------------------------------------------------------------

test('the bouncer stands beside the street door and the queue waits behind the rope, on the pavement, facing the door', () => {
    const BABYLON = makeBabylonStub();
    const L = loadClassic('js/cityDistrict.js').window.CityLayout;
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    window.CityLayout = L;
    const Crowd = window.VRClubAudioCrowd;
    const { bouncer, queue } = Crowd.prototype._streetSlots.call({});
    const clipsOf = file => new Set(readGlbJson(`js/models/avatars/${file}`).animations.map(animation => animation.name));
    const all = [bouncer, ...queue];
    for (const [index, slot] of all.entries()) {
        const file = Crowd.AVATAR_SOURCES[slot.src].url.split('/').pop();
        assert.ok(clipsOf(file).has(slot.clip), `${file} has no "${slot.clip}"`);
        assert.equal(slot.y, L.groundY, 'everyone stands on the pavement, at street level');
        assert.ok(slot.z > L.doorZ + 0.35 && slot.z < L.ropeZ - 0.3, `slot ${index} is not between the facade and the rope`);
        assert.ok(Math.abs(slot.x) > L.doorHalfWidth + 0.3, `slot ${index} stands in the street door`);
        assert.ok(slot.height > 1.5 && slot.height < 2.0 && Number.isFinite(slot.yaw));
        if (slot !== bouncer) assert.ok(slot.ambient && slot.ambient.period >= 8, `queue slot ${index} has no ambient timing`);
    }
    assert.equal(Crowd.AVATAR_SOURCES[bouncer.src].id, 'bouncer');
    assert.equal(bouncer.clip, 'Idle_Loop', 'the bouncer must use a neutral idle pose');
    assert.equal(queue.filter(slot => slot.clip === 'Idle_TalkingPhone_Loop').length, 1,
        'exactly one person in the outside queue should be on a phone');
    assert.ok(bouncer.x < L.ropeFromX && bouncer.height >= Math.max(...queue.map(slot => slot.height)), 'the bouncer is outside the rope and the biggest');
    for (const slot of queue) {
        assert.ok(slot.x > L.ropeFromX + 0.25 && slot.x < L.ropeToX - 0.25, 'a queue slot is outside the rope line');
        if (slot.clip === 'Idle_Talking_Loop') {
            // A talking pair faces each other.
            const partner = queue.find(other => other !== slot && other.clip === slot.clip && Math.hypot(other.x - slot.x, other.z - slot.z) < 1.2);
            assert.ok(partner, 'someone talks to nobody');
            assert.ok(Math.abs(Math.atan2(Math.sin(slot.yaw - Math.atan2(partner.x - slot.x, partner.z - slot.z)), Math.cos(slot.yaw - Math.atan2(partner.x - slot.x, partner.z - slot.z)))) < 0.1,
                'a talking pair does not face each other');
        } else {
            assert.ok(Math.sin(slot.yaw) < -0.6, `someone in the queue is not facing the door (yaw ${slot.yaw.toFixed(2)})`);
        }
    }
    for (let a = 0; a < all.length; a++) {
        for (let b = a + 1; b < all.length; b++) {
            assert.ok(Math.hypot(all[a].x - all[b].x, all[a].z - all[b].z) >= 0.6, `street slots ${a} and ${b} overlap`);
        }
    }
    // The queue's length follows the tier, and a short queue holds nobody who dances inside on that tier.
    const tiers = readFileSync(join(ROOT, 'js/club/01-core.js'), 'utf8');
    const sizes = [...tiers.matchAll(/queueSize:\s*(\d+)/g)].map(match => Number(match[1]));
    assert.equal(sizes.length, 3, 'every graphics tier must set queueSize');
    assert.ok(sizes.every(size => size <= queue.length) && sizes[0] >= sizes[1] && sizes[1] >= sizes[2] && sizes[2] >= 3);
    const ids = slots => slots.map(slot => Crowd.AVATAR_SOURCES[slot.src].id);
    const balancedQueue = ids(queue.slice(0, sizes[2]));
    assert.equal(new Set(balancedQueue).size, balancedQueue.length, 'the queue repeats a person');
    const balancedInside = ids(Crowd.prototype._guestSlots.call({}).slice(0, 2));
    for (const id of ['f1', 'm2', 'vm1', 'm1', 'f3', 'f2']) balancedInside.push(id);
    assert.deepEqual([...balancedQueue.filter(id => balancedInside.includes(id))], [], 'a balanced queue shows someone who is also inside');
    for (const id of ['vf6', 'vm3', 'vm4', 'vm7', 'vm6']) {
        const colors = readGlbVertexColorBytes(`js/models/avatars/club-crowd-${id}.glb`);
        assert.ok(colors.length > 0, `${id} must retain vertex colours`);
        assert.ok(Math.max(...colors) <= 180, `${id} has an overly bright clothing, hair or skin color`);
    }
});

test('every person in the club is a different person: no source file appears in two slots', () => {
    const BABYLON = makeBabylonStub();
    BABYLON.Vector3 = class { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    window.CityLayout = loadClassic('js/cityDistrict.js').window.CityLayout;
    const Crowd = window.VRClubAudioCrowd;
    const source = readClubSource(join(ROOT, 'js/club/11-audio-crowd.js'));
    const block = source.slice(source.indexOf('const crowdSlots = ['), source.indexOf('this._crowdSlots = crowdSlots'));
    const dancers = [...block.matchAll(/src: at\('(\w+)'\)/g)].map(match => match[1]);
    assert.equal(dancers.length, 14);
    const ids = slots => slots.map(slot => Crowd.AVATAR_SOURCES[slot.src].id);
    const street = Crowd.prototype._streetSlots.call({});
    const everyone = [
        ...dancers, ...ids(Crowd.prototype._guestSlots.call({})), ...ids(street.queue), Crowd.AVATAR_SOURCES[street.bouncer.src].id
    ];
    assert.ok(everyone.length >= 31);
    const repeated = everyone.filter((id, index) => everyone.indexOf(id) !== index);
    assert.deepEqual(repeated, [], `these people appear more than once: ${repeated.join(', ')}`);
    // Two ids must not be one file under two names (that was how a "different" dancer was the same man twice).
    const files = Crowd.AVATAR_SOURCES.map(item => item.url);
    assert.equal(new Set(files).size, files.length, 'two source ids load the same file');
});

function streetCrowdHarness() {
    const BABYLON = makeBabylonStub();
    BABYLON.Vector3 = class { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    window.CityLayout = loadClassic('js/cityDistrict.js').window.CityLayout;
    const Crowd = window.VRClubAudioCrowd;
    const requested = [], spawned = [], lit = [];
    const club = Object.assign(Object.create(Crowd.prototype), {
        tierSettings: { queueSize: 2 }, npcAvatars: [], _disposed: false, _cityVisible: true,
        _crowdSourceContainers: new Array(Crowd.AVATAR_SOURCES.length), _crowdSourcePending: {},
        _streetDoorLight: { name: 'door' }, _cityFillLight: { name: 'fill' },
        _loadAvatarSource(url) { requested.push(url.split('/').pop()); return Promise.resolve({ url }); },
        _extendAccentLight(light, meshes) { lit.push([light.name, meshes.length]); },
        _refreshContactShadows() {}
    });
    club._spawnAvatar = function (source, name, position, yaw) {
        const state = { enabled: true, colliderEnabled: true, paused: false };
        // Babylon's AnimationGroup: isPlaying, pause(), restart() (there is no isPaused).
        const group = { get isPlaying() { return !state.paused; }, pause() { state.paused = true; }, restart() { state.paused = false; } };
        const npc = {
            name, state, meshes: [{}], animations: [group],
            root: { position, rotation: { y: yaw }, isEnabled: () => state.enabled, setEnabled: v => { state.enabled = v; } },
            collider: { setEnabled: v => { state.colliderEnabled = v; } }
        };
        spawned.push([name, source.url.split('/').pop()]);
        this.npcAvatars.push(npc);
        return {};
    };
    return { club, requested, spawned, lit };
}

test('the street people wait for the street, load their files once in the background, then hide and show with it', async () => {
    const { club, requested, spawned, lit } = streetCrowdHarness();
    club._applyStreetPeople();
    assert.deepEqual(requested, [], 'nothing outside before the street has loaded');
    club._cityRoot = {};
    club._applyStreetPeople();
    club._applyStreetPeople();
    await club._streetTopUp;
    assert.deepEqual(requested.sort(), ['club-crowd-bouncer.glb', 'club-crowd-vf6.glb', 'club-crowd-vm6.glb'], 'each file is fetched once');
    assert.deepEqual(spawned.map(item => item[0]), ['bouncer', 'queue0', 'queue1']);
    assert.ok(lit.length === 6 && lit.every(([, count]) => count === 1), 'everyone outside takes the door lamp and the street fill');
    assert.equal(club._bouncer.name, 'bouncer');

    // Deep in the club the street is hidden: so are they, with their animations paused and their colliders off.
    club._showStreetPeople(false);
    assert.ok(club.npcAvatars.every(npc => !npc.state.enabled && !npc.state.colliderEnabled && npc.state.paused));
    club._showStreetPeople(true);
    assert.ok(club.npcAvatars.every(npc => npc.state.enabled && npc.state.colliderEnabled && !npc.state.paused));

    // A higher tier lengthens the queue (loading only the new person); a lower one shortens it again.
    club.tierSettings.queueSize = 3;
    club._applyStreetPeople();
    await club._streetTopUp;
    assert.deepEqual(spawned.map(item => item[0]), ['bouncer', 'queue0', 'queue1', 'queue2']);
    assert.equal(requested.length, 4);
    club.tierSettings.queueSize = 1;
    club._showStreetPeople(true);
    assert.deepEqual(club.npcAvatars.filter(npc => npc.state.enabled).map(npc => npc.name), ['bouncer', 'queue0']);
});

test('the bouncer scans the pavement, watches whoever comes close, and never turns his back on the street', () => {
    const { club } = streetCrowdHarness();
    const root = { position: { x: 2.25, y: 2.8, z: 6.85 }, rotation: { y: 0.35 }, isEnabled: () => true };
    club._bouncer = { root, streetYaw: 0.35 };
    const player = { x: 0, y: 4.5, z: 12 };
    club._playerCamera = () => ({ globalPosition: player });
    const settle = () => { for (let i = 0; i < 240; i++) club._updateBouncer(1 / 60); return root.rotation.y; };
    // In front of him, toward the road: he looks straight at them.
    const toward = Math.atan2(player.x - 2.25, player.z - 6.85);
    assert.ok(Math.abs(settle() - toward) < 0.02, 'he does not look at someone in front of him');
    // Right behind him, in the doorway: he turns as far as he can, but no further.
    player.x = 2.3; player.z = 5.2;
    const turned = settle();
    assert.ok(Math.abs(Math.abs(turned - 0.35) - 1.3) < 0.02, `he turned ${(turned - 0.35).toFixed(2)} rad`);
    // Far away, or in the club below: he resumes a small, slow scan around his post direction.
    player.x = 0; player.z = -12; player.y = 1.7;
    assert.ok(Math.abs(settle() - 0.35) < 0.13);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 1800; i++) {
        club._updateBouncer(1 / 60);
        lo = Math.min(lo, root.rotation.y);
        hi = Math.max(hi, root.rotation.y);
    }
    assert.ok(hi - lo > 0.05 && hi - lo < 0.25, `his idle scan spans ${(hi - lo).toFixed(3)} rad`);
    // Gradually: one frame is a small step, at any refresh rate.
    player.x = 6; player.z = 8; player.y = 4.5;
    root.rotation.y = 0.35;
    club._updateBouncer(1 / 60);
    assert.ok(Math.abs(root.rotation.y - 0.35) < 0.1, 'he snapped round');
});

test('fixed bystanders vary their attention slowly without drifting or fighting a conversation', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    const makeNpc = () => {
        const group = { speedRatio: 1 };
        return {
            name: 'guest4',
            baseSpeed: 1,
            animations: [group],
            ambient: { baseYaw: 0.7, yawRange: 0.16, speedVariation: 0.05, period: 21, phase: 1.2 },
            root: { rotation: { y: 0.7 }, isEnabled: () => true }
        };
    };
    const run = hz => {
        const npc = makeNpc();
        const club = Object.assign(Object.create(Crowd.prototype), { _mingler: null });
        let lo = Infinity, hi = -Infinity, speedLo = Infinity, speedHi = -Infinity;
        for (let i = 0; i < hz * 30; i++) {
            const time = i / hz;
            club._updateAmbientNPC(npc, time, 1 / hz);
            lo = Math.min(lo, npc.root.rotation.y);
            hi = Math.max(hi, npc.root.rotation.y);
            speedLo = Math.min(speedLo, npc.animations[0].speedRatio);
            speedHi = Math.max(speedHi, npc.animations[0].speedRatio);
        }
        return { npc, lo, hi, speedLo, speedHi };
    };
    const at60 = run(60), at120 = run(120);
    assert.ok(at60.lo >= 0.7 - 0.161 && at60.hi <= 0.7 + 0.161, 'ambient gaze left its allowed arc');
    assert.ok(at60.hi - at60.lo > 0.16, 'the bystander never looks around');
    assert.ok(at60.speedLo >= 0.949 && at60.speedHi <= 1.051, 'idle speed variation became conspicuous');
    assert.ok(Math.abs(at60.npc.root.rotation.y - at120.npc.root.rotation.y) < 0.002, 'ambient gaze depends on refresh rate');

    const partner = makeNpc();
    const club = Object.assign(Object.create(Crowd.prototype), {
        _mingler: { mingle: { partner, returning: null } }
    });
    club._updateAmbientNPC(partner, 10, 1 / 60);
    assert.equal(partner.root.rotation.y, 0.7, 'ambient gaze fought an active conversation');
    assert.equal(partner.animations[0].speedRatio, 1, 'ambient timing fought an active conversation');
});

test('a character hidden and shown again dances again: clips pause and restart through AnimationGroup.isPlaying', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const proto = window.VRClubAudioCrowd.prototype;
    // A Babylon 9 AnimationGroup: `isPlaying`, and no `isPaused` at all.
    const group = () => {
        const g = { _paused: false, get isPlaying() { return !this._paused; }, pause() { this._paused = true; }, restart() { this._paused = false; } };
        return g;
    };
    const npc = name => ({ name, animations: [group()], root: { setEnabled() {} }, collider: { setEnabled() {} } });
    const npcs = [npc('dancer0'), npc('dancer1')];
    const club = { npcAvatars: npcs, tierSettings: { crowdSize: 1, guestSize: 0 }, _spawnCrowdTo() {}, _spawnGuestsTo() {}, _refreshContactShadows() {}, _topUpCrowdSources() {}, isPeopleVisible: proto.isPeopleVisible };
    proto._applyCrowdSize.call(club);
    assert.equal(npcs[1].animations[0].isPlaying, false, 'a hidden dancer keeps animating');
    club.tierSettings.crowdSize = 2;
    proto._applyCrowdSize.call(club);
    assert.equal(npcs[1].animations[0].isPlaying, true, 'a dancer shown again stays frozen');
    assert.equal(npcs[0].animations[0].isPlaying, true);
});

test('enabled crowd clips never pause off-screen or slow below their authored speed', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const Crowd = window.VRClubAudioCrowd;
    const group = {
        speedRatio: 0,
        pauses: 0,
        restarts: 0,
        pause() { this.pauses++; },
        restart() { this.restarts++; }
    };
    const npc = {
        animations: [group],
        baseSpeed: 0.9,
        reactsToBeat: true,
        root: {
            position: { x: 100, z: 100 },
            rotation: { y: 0 },
            isEnabled: () => true
        },
        homeYaw: 0,
        avoidYaw: 0
    };
    const club = Object.assign(Object.create(Crowd.prototype), {
        npcAvatars: [npc],
        _npcBeatBoost: 0.45,
        _crowdBeatPresent: false,
        frameCounter: 4,
        scene: {
            activeCamera: {
                globalPosition: { x: 0, z: 0 },
                isInFrustum() { throw new Error('animated hierarchy frustum bounds must not control playback'); }
            }
        }
    });

    club.updateDancingNPCs(0, { hasAudio: false, bass: 0 });
    assert.equal(group.speedRatio, npc.baseSpeed, 'a missing kick slows an authored dance clip');
    assert.equal(group.pauses, 0, 'an enabled distant dancer was paused');
    assert.equal(group.restarts, 0, 'an enabled dancer was needlessly restarted');

    club.updateDancingNPCs(0, { hasAudio: true, bass: 0.8 });
    assert.ok(group.speedRatio > npc.baseSpeed, 'the low-end lift no longer reaches authored dance clips');
    club.updateDancingNPCs(0, { hasAudio: false, bass: 0 });
    assert.equal(group.speedRatio, npc.baseSpeed, 'an authored clip did not return to its normal pace');
});

test('a late character load puts back the light budgets the glTF loader raised, and touches nothing else', () => {
    const BABYLON = makeBabylonStub();
    BABYLON.Material = { ...BABYLON.Material, LightDirtyFlag: 2 };
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
    const proto = window.VRClubAudioCrowd.prototype;
    const material = (name, lights, extra = {}) => ({ name, maxSimultaneousLights: lights, dirty: 0, isFrozen: false, markAsDirty() { this.dirty++; }, unfreeze() { this.isFrozen = false; }, ...extra });
    // The loader set every material to the scene's light count (14) as its last step.
    const raised = material('brick', 14), frozen = material('truss', 14, { isFrozen: true }), fine = material('floor', 3);
    const unlit = material('sky', 14, { disableLighting: true });
    const scene = { materials: [raised, frozen, fine, unlit], blockMaterialDirtyMechanism: true };
    proto._restoreLightBudgets.call({ scene, maxLights: 3 });
    assert.equal(raised.maxSimultaneousLights, 3);
    assert.equal(frozen.maxSimultaneousLights, 3);
    assert.equal(frozen.isFrozen, false, 'a frozen lit material would keep its stale shader');
    assert.equal(raised.dirty, 1);
    assert.equal(fine.dirty, 0, 'an untouched material must not be recompiled');
    assert.equal(unlit.maxSimultaneousLights, 14, 'unlit materials have no light budget to fix');
    assert.equal(scene.blockMaterialDirtyMechanism, true, 'the dirty mechanism is restored as it was');
});

// ---------------------------------------------------------------------------
// The crowd's choreographer (js/crowdDance.js)
// ---------------------------------------------------------------------------

function loadCrowdDance(seed = 11) {
    const { window } = loadClassic('js/crowdDance.js');
    let s = seed;
    const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    return { CrowdDance: window.CrowdDance, choreographer: new window.CrowdDance({ rng }), rng };
}
const ALL_MOVES = ['Dance_Loop', 'Groove_Bounce', 'Groove_SideTap', 'Groove_Clap', 'Groove_Pump', 'Groove_Twist', 'Groove_HandsUp', 'Groove_Sway'];
// What a freshly built dancer file carries: the older moves plus the overhead clap and the two free no-beat moves.
const FULL_MOVES = [...ALL_MOVES, 'Groove_ClapUp', 'Groove_ArmsWide', 'Groove_ArmsUp', 'Groove_Roll', 'Groove_Skank'];

/**
 * Play a dancer like the club does: the clip advances at the speed the choreographer asks for (a loop is beats x 0.5 s at
 * speed 1), the music advances at `bpm`. `each(music, t)` may change the music. Returns per-frame records.
 */
function playDancer(CrowdDance, choreographer, dancer, { seconds = 20, bpm = 124, music: base = {}, each = null, fps = 72 } = {}) {
    const music = { beatPresent: true, beat: 0, bpm, energy: 0.6, build: false, drop: false, ...base };
    let frac = null, move = null;
    const out = {}, frames = [];
    for (let t = 0; t < seconds; t += 1 / fps) {
        music.beat = t * music.bpm / 60;
        music.drop = false;
        if (each) each(music, t);
        const d = choreographer.step(dancer, music, frac, out);
        if (d.switched || d.snap || move !== d.move) { frac = d.frac; move = d.move; }
        frames.push({ t, beat: music.beat, move, frac, half: dancer.half, switched: d.switched, present: music.beatPresent, lag: dancer.lag || 0, offset: dancer.phaseOffset || 0 });
        const beats = CrowdDance.MOVES[move].beats;
        frac = (frac + (1 / fps) * d.speed / (beats * 0.5)) % 1;
    }
    return frames;
}

test('every move the choreographer knows is in the dancers\' files, as long as it says', () => {
    const { CrowdDance } = loadCrowdDance();
    assert.deepEqual(Object.keys(CrowdDance.MOVES).sort(), [...FULL_MOVES].sort());
    for (const file of ['club-crowd-f1.glb', 'club-crowd-m7.glb']) {
        const json = readGlbJson(`js/models/avatars/${file}`);
        for (const [name, meta] of Object.entries(CrowdDance.MOVES)) {
            const animation = json.animations.find(a => a.name === name);
            assert.ok(animation, `${file} has no ${name}`);
            const duration = Math.max(...animation.channels.map(c => json.accessors[animation.samplers[c.sampler].input].max[0]));
            assert.ok(Math.abs(duration - meta.beats * 60 / CrowdDance.CLIP_BPM) < 0.02, `${file} ${name}: ${duration} s is not ${meta.beats} beats`);
        }
    }
});

test('the crowd keeps its face detail: re-running the avatar optimizer must not simplify them again', () => {
    for (const file of readdirSync(join(ROOT, 'js/models/avatars')).filter(name => /^club-crowd-.*\.glb$/.test(name))) {
        const json = readGlbJson(`js/models/avatars/${file}`);
        const triangles = json.meshes.flatMap(mesh => mesh.primitives)
            .reduce((sum, primitive) => sum + json.accessors[primitive.indices].count / 3, 0);
        const removedHair = json.extras?.removedHairTriangles || 0;
        // Every shipped person is about 2.7-3.4k triangles before optional bald hair removal (the eyes and mouth are a few dozen each);
        // halving them once more took the faces and thickened the arms in some poses.
        assert.ok(triangles + removedHair > 2400 && triangles < 4500, `${file}: ${triangles} triangles`);
    }
});

test('shipped avatar GLBs keep compact skin attributes within the Quest payload budget', () => {
    const files = readdirSync(join(ROOT, 'js/models/avatars'))
        .filter(file => /^club-.*\.glb$/.test(file));
    const totalBytes = files.reduce((sum, file) => sum + readFileSync(join(ROOT, 'js/models/avatars', file)).length, 0);
    // The 24-file cast is about 14.4 MiB; the 13 recoloured crowd variants (vf/vm, ~0.35 MiB each) add the rest.
    assert.ok(totalBytes < 20 * 1024 * 1024, `${(totalBytes / 1048576).toFixed(2)} MiB of shipped avatar GLBs`);

    for (const file of files) {
        const json = readGlbJson(`js/models/avatars/${file}`);
        for (const primitive of json.meshes.flatMap(mesh => mesh.primitives)) {
            const attributes = primitive.attributes;
            for (const semantic of ['JOINTS_0', 'WEIGHTS_0', 'COLOR_0']) {
                if (attributes[semantic] === undefined) continue;
                const accessor = json.accessors[attributes[semantic]];
                assert.equal(accessor.componentType, 5121, `${file} ${semantic} is not packed to Uint8`);
                if (semantic !== 'JOINTS_0') {
                    assert.equal(accessor.normalized, true, `${file} ${semantic} is not normalized`);
                }
            }
        }
    }
});

test('with no beat at all most dancers sway, some open their arms wide or reach up, and they change their minds only after a long while', () => {
    const { CrowdDance, choreographer } = loadCrowdDance();
    const dancers = Array.from({ length: 300 }, () => choreographer.createDancer(FULL_MOVES));
    const out = {};
    const quiet = { beatPresent: false, rhythm: false, beat: 0, bpm: 120, energy: 0, build: false, drop: false, time: 100 };
    const counts = {};
    for (const dancer of dancers) {
        choreographer.step(dancer, quiet, null, out);
        assert.ok(CrowdDance.MOVES[out.move].free, `${out.move} is not a free move`);
        assert.equal(out.speed, CrowdDance.MOVES[out.move].freeSpeed || CrowdDance.FREE_SPEED, 'a free move runs at its own pace');
        counts[out.move] = (counts[out.move] || 0) + 1;
    }
    const share = name => (counts[name] || 0) / dancers.length;
    assert.ok(share('Groove_Sway') > 0.45 && share('Groove_Sway') < 0.8, `the plain sway is ${Math.round(share('Groove_Sway') * 100)}% of a quiet floor`);
    assert.ok(share('Groove_ArmsWide') > 0.07, 'nobody spreads their arms wide');
    assert.ok(share('Groove_ArmsUp') > 0.05, 'nobody reaches up high');
    // They keep a move for at least the shortest hold, then some of them change.
    const [lo, hi] = CrowdDance.FREE_HOLD;
    const before = dancers.map(dancer => dancer.move);
    quiet.time = 100 + lo - 1;
    for (const dancer of dancers) choreographer.step(dancer, quiet, null, out);
    assert.deepEqual(dancers.map(dancer => dancer.move), before, 'somebody changed move before the hold was over');
    quiet.time = 100 + hi + 1;
    let changed = 0;
    for (const [i, dancer] of dancers.entries()) { choreographer.step(dancer, quiet, null, out); if (dancer.move !== before[i]) changed++; }
    assert.ok(changed > dancers.length * 0.2, `only ${changed} of ${dancers.length} changed after a long quiet`);
    // A dancer whose file lacks the new moves (an older avatar) still just sways.
    const old = choreographer.createDancer(ALL_MOVES);
    choreographer.step(old, quiet, null, out);
    assert.equal(out.move, 'Groove_Sway');
});

test('when the kick drops out each dancer follows in their own moment, not the whole floor on one frame', () => {
    const { CrowdDance, choreographer } = loadCrowdDance(23);
    const dancers = Array.from({ length: 14 }, () => choreographer.createDancer(FULL_MOVES));
    const out = {};
    const music = { beatPresent: true, rhythm: false, beat: 0, bpm: 124, energy: 0.6, build: false, drop: false, time: 0 };
    const frames = new Array(dancers.length).fill(null);
    const changedAt = new Array(dancers.length).fill(null);
    const LOSS = 20;
    for (let t = 0; t < LOSS + 3; t += 1 / 60) {
        music.time = t;
        music.beat = t * 124 / 60;
        music.beatPresent = t < LOSS;
        dancers.forEach((dancer, i) => {
            const before = dancer.move;
            const d = choreographer.step(dancer, music, frames[i], out);
            if (d.switched || d.snap || frames[i] === null) frames[i] = d.frac;
            else frames[i] = (frames[i] + (1 / 60) * d.speed / (CrowdDance.MOVES[d.move].beats * 0.5)) % 1;
            if (t >= LOSS && changedAt[i] === null && CrowdDance.MOVES[dancer.move].free && !(before && CrowdDance.MOVES[before].free)) changedAt[i] = t - LOSS;
        });
    }
    assert.ok(changedAt.every(at => at !== null), 'somebody never moved on to the free sway');
    assert.ok(Math.min(...changedAt) >= 0.09, `somebody reacted before their moment (${Math.min(...changedAt).toFixed(2)} s)`);
    assert.ok(Math.max(...changedAt) <= 1.1, `somebody took ${Math.max(...changedAt).toFixed(2)} s to notice`);
    assert.ok(Math.max(...changedAt) - Math.min(...changedAt) > 0.4, 'the whole floor changed on the same moment');
    const frameOf = at => Math.round(at * 60);
    const perFrame = new Map();
    for (const at of changedAt) perFrame.set(frameOf(at), (perFrame.get(frameOf(at)) || 0) + 1);
    assert.ok(Math.max(...perFrame.values()) <= 3, 'a lot of dancers changed move on the same frame');
});

test('a drop still reaches every dancer at once, whatever their reaction time', () => {
    const { choreographer } = loadCrowdDance(5);
    const dancers = Array.from({ length: 10 }, () => choreographer.createDancer(FULL_MOVES));
    const out = {};
    const music = { beatPresent: true, rhythm: false, beat: 8, bpm: 124, energy: 0.8, build: false, drop: false, time: 50 };
    for (const dancer of dancers) choreographer.step(dancer, music, null, out);
    music.time = 51;
    music.drop = true;
    for (const dancer of dancers) {
        choreographer.step(dancer, music, 0.2, out);
        assert.equal(out.switched, true, 'a dancer ignored the drop');
    }
});

test('only a couple of dancers start a new clip in one frame, and everyone gets there', () => {
    const BABYLON = makeBabylonStub();
    const crowdWindow = loadClassic('js/crowdDance.js').window;
    const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {}, CrowdDance: crowdWindow.CrowdDance });
    const Crowd = window.VRClubAudioCrowd;
    let started = 0;
    const makeGroup = (name) => ({
        name, from: 0, to: 120, isPlaying: false, speedRatio: 1, animatables: [{ masterFrame: 0 }],
        start() { started++; this.isPlaying = true; }, stop() { this.isPlaying = false; }, goToFrame(frame) { this.animatables[0].masterFrame = frame; }
    });
    const npcs = Array.from({ length: 14 }, () => {
        const groups = new Map(['Dance_Loop', 'Groove_Bounce', 'Groove_SideTap', 'Groove_Clap', 'Groove_Twist', 'Groove_Sway'].map(name => [name, makeGroup(name)]));
        const current = groups.get('Dance_Loop');
        current.isPlaying = true;
        return { root: { isEnabled: () => true }, animations: [current], dance: { groups, current, state: null } };
    });
    const club = Object.assign(Object.create(Crowd.prototype), {
        npcAvatars: npcs,
        _crowdMusic: () => ({ beatPresent: true, rhythm: false, beat: 4, bpm: 124, energy: 0.7, build: false, drop: true, time: 10 })
    });
    const perFrame = [];
    for (let frame = 0; frame < 12; frame++) {
        started = 0;
        club._updateCrowdDance(1 / 60, null);
        perFrame.push(started);
        if (frame === 0) club._crowdMusic = () => ({ beatPresent: true, rhythm: false, beat: 4.2, bpm: 124, energy: 0.7, build: false, drop: false, time: 10.1 });
    }
    assert.ok(Math.max(...perFrame) <= Crowd.CROWD_STARTS_PER_FRAME, `${Math.max(...perFrame)} clips started in one frame`);
    assert.ok(perFrame.filter(count => count > 0).length >= 3 && perFrame.reduce((a, b) => a + b, 0) >= 5, 'the floor changed move in one go instead of over a few frames');
    for (const npc of npcs) {
        const wanted = npc.dance.groups.get(npc.dance.state.move);
        assert.equal(npc.dance.current, wanted, 'a dancer was left on a clip that is not the move the choreographer holds');
        assert.ok(npc.animations.length === 1 && npc.animations[0] === wanted);
    }
});

test('the free moves never appear while there is a pulse, and the overhead clap is a beat move', () => {
    const { CrowdDance, choreographer } = loadCrowdDance();
    const seen = new Set();
    for (const pulse of [{ beatPresent: true }, { beatPresent: false, rhythm: true }]) {
        for (let i = 0; i < 200; i++) {
            const dancer = choreographer.createDancer(FULL_MOVES);
            const frames = playDancer(CrowdDance, choreographer, dancer, { seconds: 90, music: { energy: 0.7, ...pulse }, fps: 30 });
            for (const f of frames) seen.add(f.move);
        }
        for (const name of ['Groove_ArmsWide', 'Groove_ArmsUp']) assert.ok(!seen.has(name), `${name} was chosen while the music had a pulse`);
    }
    assert.ok(seen.has('Groove_ClapUp'), 'nobody ever claps above their head');
    assert.ok(CrowdDance.MOVES.Groove_ClapUp.halfAnchor !== undefined, 'the overhead clap lands on the backbeat at half time like the other clap');
});

test('nobody is exactly on the grid: each dancer has a small personal lag and starts a move on their own beat of its phrase', () => {
    const { choreographer } = loadCrowdDance(77);
    const dancers = Array.from({ length: 200 }, () => choreographer.createDancer(ALL_MOVES));
    const lags = dancers.map(d => d.lag);
    assert.ok(Math.min(...lags) >= -0.02 && Math.max(...lags) <= 0.06, 'a lag is at most 30 ms at 120 BPM');
    assert.ok(Math.max(...lags) - Math.min(...lags) > 0.05, 'the floor does not share one lag');
    // The same eight-beat move, started at the same instant, is at different points of its phrase for different people.
    const out = {};
    const offsets = new Set(), phases = new Set();
    for (const dancer of dancers) {
        dancer.move = 'Dance_Loop'; dancer.hadBeat = true; dancer.barsLeft = 0; dancer.lastBar = 3;
        const d = choreographer.step(dancer, { beatPresent: true, beat: 16, bpm: 120, energy: 0.6 }, null, out);
        if (d.move !== 'Groove_Bounce') continue;
        assert.ok(Number.isInteger(dancer.phaseOffset) && dancer.phaseOffset >= 0 && dancer.phaseOffset < 8, 'a whole beat of the phrase');
        offsets.add(dancer.phaseOffset);
        phases.add(Math.round(d.frac * 8 * 4) / 4 % 8);
    }
    assert.ok(offsets.size >= 4 || phases.size >= 3, 'every dancer starts the phrase on the same beat');
    // Whole beats keep a dancer ON the beat: the clip's beat position is the music's, up to their own lag.
    const dancer = choreographer.createDancer(ALL_MOVES);
    dancer.move = 'Groove_Pump'; dancer.hadBeat = true; dancer.barsLeft = 999; dancer.lastBar = 0; dancer.half = false; dancer.phaseOffset = 3;
    const d = choreographer.step(dancer, { beatPresent: true, beat: 8 + dancer.lag, bpm: 120, energy: 0.6 }, null, out);
    assert.ok(Math.abs(d.frac * 8 - 3 - 0) < 1e-9 || Math.abs(d.frac * 8 - 3 - 8) < 1e-9, `beat 8 of a bar-8 phrase, offset 3: ${d.frac * 8}`);
});

test('dancers lock onto the beat: claps land on it, at any tempo, from any starting point', () => {
    for (const bpm of [96, 124, 140]) {
        const { CrowdDance, choreographer } = loadCrowdDance(bpm);
        const dancer = choreographer.createDancer(ALL_MOVES);
        dancer.move = 'Groove_Clap'; dancer.hadBeat = true; dancer.barsLeft = 999; dancer.lastBar = 0; dancer.half = false;
        // Start a third of a beat off.
        const frames = playDancer(CrowdDance, choreographer, dancer, { seconds: 8, bpm, each: (m, t) => { if (t === 0) m.beat = 0; } });
        const late = frames.filter(f => f.beat > 4);
        for (const f of late) {
            // The clap loop is 2 beats with a clap at 0 and 0.5 of it: where the clip is should match the beat, less this
            // person's own hair of lag.
            const want = (((f.beat - dancer.lag) % 2) + 2) % 2 / 2;
            const err = Math.abs(CrowdDance.wrapHalf(f.frac - want)) * 2;
            assert.ok(err < 0.04, `${bpm} BPM: the clap is ${err.toFixed(3)} beats off at beat ${f.beat.toFixed(2)}`);
        }
    }
    // Pulled off the grid (a stall), it comes back within two beats without a jump.
    const { CrowdDance, choreographer } = loadCrowdDance(3);
    const dancer = choreographer.createDancer(ALL_MOVES);
    const out = {};
    dancer.move = 'Groove_Bounce'; dancer.hadBeat = true; dancer.barsLeft = 999; dancer.lastBar = 0; dancer.lag = 0; dancer.phaseOffset = 0;
    const d = choreographer.step(dancer, { beatPresent: true, beat: 10, bpm: 120, energy: 0.5 }, CrowdDance.wrap01(10 / 8 + 0.2 / 4), out);
    assert.equal(d.snap, false);
    assert.ok(d.speed < 1, 'ahead of the beat it slows down');
    const far = choreographer.step(dancer, { beatPresent: true, beat: 10, bpm: 120, energy: 0.5 }, CrowdDance.wrap01(10 / 8 + 0.45 / 4), out);
    assert.equal(far.snap, true, 'nearly a beat off it jumps rather than drifting for bars');
});

test('Dance_Loop dips on the beat, and a half-time clap lands on 2 and 4', () => {
    const { CrowdDance, choreographer } = loadCrowdDance(5);
    const out = {};
    const dancer = choreographer.createDancer(ALL_MOVES);
    dancer.move = 'Dance_Loop'; dancer.hadBeat = true; dancer.barsLeft = 999; dancer.lastBar = 0; dancer.half = false; dancer.lag = 0;
    for (const beat of [8, 9, 10, 11]) {
        const d = choreographer.step(dancer, { beatPresent: true, beat, bpm: 120, energy: 0.5 }, null, out);
        // Its dips are at 0.25 and 0.75 of the loop.
        assert.ok(Math.abs(CrowdDance.wrapHalf(d.frac * 2 - 0.5)) < 1e-9, `beat ${beat}: not on a dip (${d.frac})`);
    }
    dancer.move = 'Groove_Clap'; dancer.half = true;
    const clapAt = beat => {
        const d = choreographer.step(dancer, { beatPresent: true, beat, bpm: 120, energy: 0.5 }, null, out);
        return Math.abs(CrowdDance.wrapHalf(d.frac * 2)) < 1e-9;   // a clap at 0 and 0.5 of the loop
    };
    assert.deepEqual([4, 5, 6, 7].map(clapAt), [false, true, false, true], 'half-time claps belong on the backbeat');
});

test('dancers change moves only on bar lines, and the floor is varied', () => {
    const { CrowdDance, choreographer } = loadCrowdDance(17);
    const dancers = Array.from({ length: 14 }, () => choreographer.createDancer(ALL_MOVES));
    const timelines = dancers.map(dancer => playDancer(CrowdDance, choreographer, dancer, { seconds: 90 }));
    for (const frames of timelines) {
        assert.ok(frames.every(f => !CrowdDance.MOVES[f.move].free),
            'a dancer chose the idle sway while a beat was present');
        for (let i = 1; i < frames.length; i++) {
            if (frames[i].move === frames[i - 1].move) continue;
            assert.notEqual(Math.floor(frames[i].beat / 4), Math.floor(frames[i - 1].beat / 4), `changed move mid-bar at beat ${frames[i].beat.toFixed(2)}`);
        }
    }
    // At any moment several different moves are on the floor, and over the minute every dancer does several.
    let distinct = 0, samples = 0;
    for (let i = 600; i < timelines[0].length; i += 300) {
        distinct += new Set(timelines.map(frames => frames[i].move)).size;
        samples++;
    }
    assert.ok(distinct / samples >= 4, `only ${(distinct / samples).toFixed(1)} different moves on the floor at a time`);
    for (const frames of timelines) assert.ok(new Set(frames.map(f => f.move)).size >= 3, 'a dancer does the same thing all night');
    assert.ok(timelines.some(frames => frames.some(f => f.move === 'Groove_Clap')), 'nobody ever claps');
    assert.ok(timelines.some(frames => frames.some(f => f.half)), 'nobody ever takes a move at half time');
});

test('crowd personalities give a drop varied authored reactions', () => {
    const { choreographer } = loadCrowdDance(41);
    const count = dropResponse => {
        const moves = new Map();
        for (let i = 0; i < 500; i++) {
            const dancer = choreographer.createDancer(ALL_MOVES);
            dancer.move = 'Groove_Bounce';
            dancer.hadBeat = true;
            dancer.lastBar = 0;
            dancer.barsLeft = 99;
            dancer.response = i / 499;
            dancer.dropResponse = dropResponse;
            const out = choreographer.step(dancer, {
                beatPresent: true, beat: 8, bpm: 124, energy: 0.9, drop: true
            }, 0, {});
            moves.set(out.move, (moves.get(out.move) || 0) + 1);
        }
        return moves;
    };
    const restrained = count(0), exuberant = count(1);
    assert.ok((exuberant.get('Groove_HandsUp') || 0) > (restrained.get('Groove_HandsUp') || 0) * 2,
        'every dancer answered the drop with the same-sized reaction');
    assert.ok((restrained.get('Groove_Clap') || 0) + (restrained.get('Groove_Bounce') || 0) > 20,
        'restrained dancers lost their smaller authored drop reactions');
});

test('crowd attention is bounded, deterministic and frame-rate independent without translating dancers', () => {
    const simulate = fps => {
        const BABYLON = makeBabylonStub();
        const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
        const Crowd = window.VRClubAudioCrowd;
        const root = {
            position: { x: 0, y: 0, z: -12 },
            rotation: { y: 0 },
            isEnabled: () => true
        };
        const dance = {
            attentionSeed: 123, attentionYaw: 0, attentionTargetYaw: 0,
            attentionUntil: 999, nextAttention: 0, attending: true
        };
        const npc = { root, dance, animations: [{}], homeYaw: 0, avoidYaw: 0, reactsToBeat: false };
        const club = Object.assign(Object.create(Crowd.prototype), {
            npcAvatars: [npc],
            scene: { activeCamera: { position: { x: 2, y: 1.7, z: -12 } } },
            _npcBeatBoost: 1,
            _updateAmbientNPC() {}
        });
        for (let frame = 1; frame <= fps; frame++) {
            club.updateDancingNPCs(frame / fps, { hasAudio: false, bass: 0 }, 1 / fps);
        }
        return { yaw: root.rotation.y, x: root.position.x, z: root.position.z, target: dance.attentionTargetYaw };
    };
    const at30 = simulate(30), at120 = simulate(120);
    assert.equal(at30.target, 0.1, 'the nearby player did not earn the dancer’s attention');
    assert.ok(at30.yaw > 0.09 && at30.yaw <= 0.1, `attention yaw was not eased or bounded (${at30.yaw})`);
    assert.ok(Math.abs(at30.yaw - at120.yaw) < 0.003, 'attention easing depends on render rate');
    assert.deepEqual([at30.x, at30.z], [0, -12], 'attention moved the dancer into the floor or an obstacle');
});

test('crowd attention preserves nearest, salience and original-order ties with and without the grid', () => {
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON: makeBabylonStub(), VRClubUI: class {}
    });
    const Crowd = window.VRClubAudioCrowd;
    const person = (x, z, enabled = true) => ({
        root: { position: { x, z }, isEnabled: () => enabled }, homeYaw: 0,
        dance: { attentionUntil: 999, attending: true }
    });
    for (const count of [4, 60]) {
        const npc = person(0, 0);
        const first = person(1, 0), second = person(-1, 0);
        const hidden = person(0, 0.7, false);
        const club = Object.assign(Object.create(Crowd.prototype), {
            npcAvatars: [npc, first, second, hidden,
                ...Array.from({ length: Math.max(0, count - 4) }, () => person(100, 100))]
        });
        // A stale index from a previous grid must not change the low-count array order.
        first._attentionIndex = 99;
        second._attentionIndex = 0;
        const sample = camera => {
            if (count > 48) club._buildCrowdAttentionGrid();
            club._sampleCrowdAttention(npc, 1, camera);
            return npc.dance.attentionTargetYaw;
        };
        assert.equal(sample(null), 0.1, `${count}: tied NPCs must use original array order, not cell order`);
        second.root.position.x = -0.8;
        assert.equal(sample(null), -0.1, `${count}: a closer enabled NPC must win`);
        assert.equal(sample({ x: 0, z: 1 }), 0, `${count}: camera salience must beat a nearer NPC`);
        club._djPerformer = { home: { x: 0, z: 0.9 } };
        assert.equal(sample(null), 0, `${count}: DJ salience must be retained`);
        first.root.position.x = 7;
        second.root.position.x = -7;
        club._djPerformer = null;
        assert.equal(sample(null), 0, `${count}: out-of-range and hidden people must not attract gaze`);
    }
});

test('crowd proximity turns and returns at the same rate at different frame rates', () => {
    const simulate = fps => {
        const BABYLON = makeBabylonStub();
        const { window } = loadClassic('js/club/11-audio-crowd.js', { BABYLON, VRClubUI: class {} });
        const Crowd = window.VRClubAudioCrowd;
        const npc = { root: { position: { x: 0, z: 0 }, rotation: { y: 0 }, isEnabled: () => true },
            animations: [], homeYaw: 0, reactsToBeat: false };
        const camera = { position: { x: -0.5, z: 0 } };
        const club = Object.assign(Object.create(Crowd.prototype), {
            npcAvatars: [npc], scene: { activeCamera: camera }, _npcBeatBoost: 1, _updateAmbientNPC() {}
        });
        for (let frame = 0; frame < fps / 4; frame++) club.updateDancingNPCs(frame / fps, { bass: 0 }, 1 / fps);
        const near = npc.avoidYaw;
        camera.position.x = -3;
        for (let frame = 0; frame < fps / 4; frame++) club.updateDancingNPCs(frame / fps, { bass: 0 }, 1 / fps);
        return [near, npc.avoidYaw];
    };
    const a = simulate(60), b = simulate(120);
    assert.ok(a[0] > 0.25);
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9);
    assert.ok(Math.abs(a[1] - b[1]) < 1e-9);
});

test('when the kick goes every dancer keeps swaying off the grid, and dances again when it comes back', () => {
    const { CrowdDance, choreographer } = loadCrowdDance(23);
    const dancers = Array.from({ length: 200 }, () => choreographer.createDancer(ALL_MOVES));
    const gone = (m, t) => { m.beatPresent = !(t >= 20 && t < 35); };
    const timelines = dancers.map(dancer => playDancer(CrowdDance, choreographer, dancer, { seconds: 45, each: gone, fps: 30 }));
    for (const frames of timelines) {
        const quiet = frames.filter(f => !f.present);
        assert.ok(quiet.every(f => f.move === 'Groove_Sway'), 'a dancer stopped moving or kept dancing to a beat that is gone');
        assert.ok(frames.filter(f => f.present && f.t > 36).every(f => !CrowdDance.MOVES[f.move].free),
            'the kick came back and they kept standing about');
    }
    // Off the grid: the free pace is slow, and not the track's tempo.
    const out = {};
    const d = choreographer.step(dancers[0], { beatPresent: false, beat: 100, bpm: 128, energy: 0.2 }, 0.3, out);
    assert.equal(d.speed, CrowdDance.FREE_SPEED);
});

test('the crowd keeps a trusted beat through sparse audio frames and isolated missed kicks', () => {
    let clock = 10000;
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/11-audio-crowd.js', {
        BABYLON, VRClubUI: class {}, performance: { now: () => clock },
        log: { info() {}, warn() {}, error() {} }
    });
    const club = Object.assign(Object.create(window.VRClubAudioCrowd.prototype), {
        barPhase: 0,
        _localPaPresence: 0.25,
        vjDirector: {
            bpm: 120, beatNumber: 16, realOnsetCount: 2,
            lastRealOnsetAt: clock, onsetStreak: 2
        },
        showDirector: null
    });

    const localMusic = club._crowdMusic({ hasAudio: true, energy: 0.8 });
    assert.equal(localMusic.beatPresent, true,
        'two fresh kicks establish the beat');
    assert.equal(localMusic.energy, 0.2, 'listener-local PA presence should scale reaction energy only');
    clock += 100;
    assert.equal(club._crowdMusic({ hasAudio: false, energy: 0 }).beatPresent, true,
        'one sparse analyser frame dropped the whole floor to sway');
    clock = 13000; // six beats after the last real onset
    assert.equal(club._crowdMusic({ hasAudio: true, energy: 0.5 }).beatPresent, true,
        'one or two missed kicks ended the dance before the show recognized a breakdown');
    clock = 13600; // beyond the seven-beat breakdown threshold
    assert.equal(club._crowdMusic({ hasAudio: true, energy: 0.5 }).beatPresent, false,
        'a real kick-less passage never released the dancers from the grid');

    club.vjDirector.lastRealOnsetAt = clock;
    club.vjDirector.onsetStreak = 1;
    assert.equal(club._crowdMusic({ hasAudio: true, energy: 0.5 }).beatPresent, false,
        'one stray kick was trusted as a returning beat');
    club.vjDirector.onsetStreak = 2;
    assert.equal(club._crowdMusic({ hasAudio: true, energy: 0.5 }).beatPresent, true,
        'two returning kicks did not restart the dancing');
});

test('a build brings out the claps, and a drop puts the hands up', () => {
    const { choreographer } = loadCrowdDance(29);
    const share = (music, moves, drop = false) => {
        let hits = 0, n = 0;
        for (let i = 0; i < 400; i++) {
            const dancer = choreographer.createDancer(ALL_MOVES);
            dancer.move = 'Groove_Bounce'; dancer.hadBeat = true; dancer.lastBar = 0; dancer.barsLeft = 1;
            const d = choreographer.step(dancer, { beatPresent: true, beat: drop ? 1 : 4, bpm: 124, energy: 0.6, build: false, drop, ...music }, 0, {});
            if (moves.includes(d.move)) hits++;
            n++;
        }
        return hits / n;
    };
    const normalClaps = share({}, ['Groove_Clap']);
    assert.ok(share({ build: true }, ['Groove_Clap']) > 2 * normalClaps, 'a build does not bring claps');
    assert.ok(share({}, ['Groove_HandsUp', 'Groove_Pump'], true) > 0.5, 'a drop does not put the hands up');
    // A quiet track: little hands-up, but still a beat-driven dance rather than the free sway.
    assert.ok(share({ energy: 0.1 }, ['Groove_HandsUp']) < share({ energy: 0.9 }, ['Groove_HandsUp']));
    assert.equal(share({ energy: 0.1 }, ['Groove_Sway']), 0);
});

test('replacing a character disposes its smoke systems without disposing the shared particle texture', () => {
    const { window } = loadClassic('js/characterStyles.js');
    let textureDisposed = false;
    const texture = { dispose() { textureDisposed = true; } };
    const makeParticleSystem = () => ({
        disposed: false,
        dispose(disposeTexture = true) {
            this.disposed = true;
            if (disposeTexture) texture.dispose();
        }
    });
    const wisp = makeParticleSystem();
    const exhale = makeParticleSystem();
    const cigarette = { disposed: false, dispose() { this.disposed = true; } };
    const npc = {
        smoke: { wisp, exhale, cigarette },
        smokeProp: cigarette
    };

    window.CharacterStyles._disposeCharacterSmoke(npc);

    assert.equal(wisp.disposed, true);
    assert.equal(exhale.disposed, true);
    assert.equal(cigarette.disposed, true);
    assert.equal(textureDisposed, false, 'a smoker must not dispose the club-wide haze texture');
    assert.equal(npc.smoke, null);
    assert.equal(npc.smokeProp, null);
});

// ---------------------------------------------------------------------------
// Light hold policy, strobe patterns and smoke
// ---------------------------------------------------------------------------

test('a beat-synced strobe wins simultaneous wall and moving-head flash requests', () => {
    const BABYLON = makeBabylonStub();
    const Core = loadClassic('js/club/01-core.js', { BABYLON }).window.VRClubCore;
    const Animation = loadClassic('js/club/07-animation-core.js', { BABYLON, VRClubEffects: class {} }).window.VRClubAnimationCore;
    const Fixtures = loadClassic('js/club/08-animation-fixtures.js', { BABYLON, VRClubAnimationCore: class {} }).window.VRClubAnimationFixtures;
    const Finish = loadClassic('js/club/09-animation-finish.js', { BABYLON, VRClubAnimationFixtures: class {} }).window.VRClubAnimationFinish;
    const led = loadClassic('js/ledPatterns.js', { BABYLON }).window.LEDPatterns;
    const ambient = { intensity: 0.2 };
    const club = {
        ...led,
        _tryClubFlash: Core.prototype._tryClubFlash,
        _sampleSpotFlash: Fixtures.prototype._sampleSpotFlash,
        _strobeSyncDue: Finish.prototype._strobeSyncDue,
        updateStrobes: Finish.prototype.updateStrobes,
        scene: { getLightByName: () => ambient },
        strobesActive: true, strobePattern: 'all', strobeSync: 'beat', masterIntensity: 1,
        cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
        strobes: [{ mesh: {}, material: { emissiveColor: new BABYLON.Color3() }, flashDuration: 0 }],
        strobeFlashLight: { intensity: 0, position: { set() {} } },
        vjDirector: { beatNumber: 3, bpm: 120, lastBeatAt: performance.now() },
        showDirector: { isDriving: () => true, _energy: 0.4 },
        ledPanels: [{ row: 0, col: 0, colorBuffer: new BABYLON.Color3(), material: { emissiveColor: new BABYLON.Color3() } }],
        ledCols: 1, ledRows: 1, bpm: 120,
        updateRoomBounce() { ambient.intensity = 0.2; },
        updateLEDWallPass(ctx) { this.patternWarehouse(new BABYLON.Color3(1, 1, 1), ctx.time, ctx.audio); },
        updateSpotlights(ctx) { this._sampleSpotFlash(ctx.time, 1); },
        _beginFrame() { return this.ctx; }
    };
    for (const name of ['updateFogMachines', 'updateLaserSheet', 'updateDancers', 'updateMirrorBall', 'updateVJPhasing',
        'updateSpotColorCycle', 'updateDanceFloorLEDs', 'updateLasers', 'updateSpeakerCones',
        'updateCameraPresence', 'updateEyeAdaptation', 'updateNetworkPresence']) club[name] = () => {};
    club.ctx = { time: 9, dt: 1 / 60, audio: { bass: 0, hasAudio: false } };
    club.patternWarehouse(new BABYLON.Color3(1, 1, 1), 9, club.ctx.audio);
    club._wh.lastBeat = 3;
    club._wh.energy = 0.8;
    club._wh.flashAt = -Infinity;
    club.flashGovernor = { minGap: 0.34, lastFlashAt: -Infinity, lastSource: null, count: 0 };
    club._strobeSyncSeen = performance.now();
    club._strobeSyncBeat = 3;
    club._spotFlashState = { lastTime: 9, nextBurstAt: 9.9, onUntil: -1, sampleTime: NaN, visible: false };
    club.vjDirector.beatNumber = 4;
    club.ctx.time = 10;
    Animation.prototype.updateAnimations.call(club);
    assert.equal(club.flashGovernor.lastSource, 'strobe');
    assert.equal(club.flashGovernor.count, 1, 'a stale moving-head deadline must not reset the governor');
    assert.ok(club._wh.flashAt < 0, 'the wall must not flash on the same beat');
    assert.ok(ambient.intensity > 0.2, 'room bounce must not overwrite the strobe impulse');
    club.photosensitiveSafeMode = true;
    club.ctx.time = 10.5;
    club.vjDirector.beatNumber = 5;
    Animation.prototype.updateAnimations.call(club);
    assert.equal(club.flashGovernor.count, 1, 'Safe Mode denies all flash sources');
    assert.equal(ambient.intensity, 0.2, 'Safe Mode restores the ambient level');
});

test('strobe patterns pick the right corners: the ring is 0, 1, 3, 2 (a circle), not the Z of plain index order', () => {
    const { window } = loadClassic('js/club/09-animation-finish.js', { VRClubAnimationFixtures: class {} });
    const F = window.VRClubAnimationFinish;
    const run = (pattern, steps, count = 4, rand) => Array.from({ length: steps }, (_, s) => [...F.strobeTargets(pattern, count, s, rand)]);
    assert.deepEqual(run('all', 2), [[0, 1, 2, 3], [0, 1, 2, 3]]);
    assert.deepEqual(run('circle', 5), [[0], [1], [3], [2], [0]], 'clockwise round the floor');
    assert.deepEqual(run('chase', 5), [[0], [1], [3], [2], [0]], 'the live chase uses the same clockwise ring');
    assert.deepEqual(run('reverse', 5), [[2], [3], [1], [0], [2]], 'and back the other way');
    assert.deepEqual(run('pingpong', 7), [[0], [1], [3], [2], [3], [1], [0]], 'out and back without repeating the ends');
    assert.deepEqual(run('sides', 3), [[0, 2], [1, 3], [0, 2]], 'left pair then right pair');
    assert.deepEqual(run('frontback', 3), [[0, 1], [2, 3], [0, 1]]);
    assert.deepEqual(run('cross', 3), [[0, 3], [1, 2], [0, 3]], 'the two diagonals');
    assert.deepEqual(run('build', 5), [[0], [0, 1], [0, 1, 3], [0, 1, 3, 2], [0]], 'one more corner each burst');
    assert.deepEqual(run('nonsense', 1), [[0, 1, 2, 3]], 'an unknown pattern fires everything');
    // Random never repeats the previous single corner, never returns nothing and stays in range.
    let last = -1;
    for (let i = 0; i < 500; i++) {
        const targets = F.strobeTargets('random', 4, i, Math.random, last);
        assert.ok(targets.length >= 1 && targets.length <= 2 && targets.every(t => t >= 0 && t < 4) && new Set(targets).size === targets.length);
        if (targets.length === 1) { assert.notEqual(targets[0], last, 'random repeated a corner'); last = targets[0]; } else last = -1;
    }
    // Any number of strobes still gets a non-empty answer.
    for (const pattern of F.STROBE_PATTERNS) {
        for (const count of [1, 2, 3, 4, 6]) for (let s = 0; s < 12; s++) {
            if (pattern === 'chase') continue; // the show's own, handled in updateStrobes
            assert.ok(F.strobeTargets(pattern, count, s).length >= 1, `${pattern} x${count} step ${s} fired nothing`);
        }
    }
    for (const pattern of F.STROBE_PATTERNS) assert.ok(F.STROBE_PATTERN_NAMES[pattern], `${pattern} has no display name`);
    assert.ok(F.STROBE_PATTERNS.includes('all') && F.STROBE_PATTERNS.includes('chase'), 'the original two patterns remain');
    assert.equal(F.STROBE_PATTERN_NAMES.random, 'IRREGULAR FLASH');
    const values = [0.1, 0, 0.9, 1];
    let at = 0;
    const quick = F.strobeInterval('random', 0.65, 1, () => values[at++]);
    const pause = F.strobeInterval('random', 0.65, 1, () => values[at++]);
    assert.ok(quick >= 0.34 && quick <= 0.54, `irregular quick stab interval ${quick}`);
    assert.ok(pause >= 0.85 && pause <= 1.6, `irregular long pause ${pause}`);
    assert.ok(pause > quick * 2, 'irregular timing must be visibly different, not small metronome jitter');
});

test('the automatic spot path crosses the room at a believable moving-head rate', () => {
    const BABYLON = makeBabylonStub();
    const F = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}
    }).window.VRClubAnimationFixtures;
    const club = { spotlightPattern: 0, spotlightMode: 1, _spotStaticPositions: [] };
    const a = F.prototype._solveSpotDirection.call(club, 0, 0, 1, 1, {});
    const b = F.prototype._solveSpotDirection.call(club, 0, 0.8, 1, 1, {});
    assert.ok(Math.hypot(b.x - a.x, b.z - a.z) < 0.3,
        'RANDOM/AUTO changed aim too far in one second for a physical moving head');
});

test('every strobe pattern fires its corners in turn, under the three-a-second room limit, and never in Safe Mode', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/09-animation-finish.js', { BABYLON, VRClubAnimationFixtures: class {} });
    const F = window.VRClubAnimationFinish;
    const makeClub = (pattern, safe = false) => ({
        strobesActive: true, photosensitiveSafeMode: safe, strobePattern: pattern, strobeSpeed: 1, vjDropActive: false,
        vjBuildIntensity: 0, masterIntensity: 1,
        _testTime: 0, _chaseDueTime: 10,
        _strobeSyncDue: pattern === 'chase' ? function () {
            if (this._testTime < this._chaseDueTime) return false;
            this._chaseDueTime += 0.65;
            return true;
        } : undefined,
        cachedColors: { ledMonoWhite: new BABYLON.Color3(1, 1, 1) },
        strobes: Array.from({ length: 4 }, (_, i) => ({
            mesh: { position: { x: i, copyFrom() {} } },
            material: { emissiveColor: new BABYLON.Color3() }, light: null, flashDuration: 0, currentIntensity: 0
        })),
        strobeFlashLight: { intensity: 0, position: { copyFrom() {}, set() {} } }
    });
    for (const pattern of F.STROBE_PATTERNS) {
        const club = makeClub(pattern);
        const bursts = [];
        let wasLit = false;
        const dt = 1 / 60;
        for (let frame = 0; frame < 60 * 30; frame++) {
            club._testTime = 10 + frame * dt;
            F.prototype.updateStrobes.call(club, { time: club._testTime, dt, audio: { bass: 0, hasAudio: false } });
            const lit = club.strobes.map((s, i) => (s.material.emissiveColor.r > 0 ? i : -1)).filter(i => i >= 0);
            if (lit.length && !wasLit) bursts.push(lit);
            wasLit = lit.length > 0;
        }
        assert.ok(bursts.length / 30 <= 3.0, `${pattern}: ${(bursts.length / 30).toFixed(2)} flashes a second`);
        assert.ok(bursts.length >= 10, `${pattern}: barely flashed (${bursts.length} bursts in 30 s)`);
        const corners = new Set(bursts.flat());
        if (pattern === 'all') assert.deepEqual(bursts[0], [0, 1, 2, 3], 'ALL fires every corner together');
        else assert.ok(corners.size >= 2, `${pattern} only ever used corner ${[...corners]}`);
        if (pattern === 'circle') {
            // Steady tempo and strictly round the ring.
            const ring = [0, 1, 3, 2];
            const first = ring.indexOf(bursts[0][0]);
            bursts.slice(0, 8).forEach((burst, i) => assert.deepEqual(burst, [ring[(first + i) % 4]], `circle burst ${i}`));
        }
        if (pattern === 'chase') {
            const ring = [0, 1, 3, 2];
            const first = ring.indexOf(bursts[0][0]);
            bursts.slice(0, 8).forEach((burst, i) => assert.deepEqual(burst, [ring[(first + i) % 4]], `chase burst ${i}`));
        }
    }
    const safe = makeClub('circle', true);
    for (let frame = 0; frame < 600; frame++) {
        F.prototype.updateStrobes.call(safe, { time: 10 + frame / 60, dt: 1 / 60, audio: { bass: 0, hasAudio: false } });
        assert.ok(safe.strobes.every(s => !(s.material.emissiveColor.r > 0)), 'Safe Mode must never flash a pattern');
    }
});

test('the hold policy is saved, validated and falls back to the old behaviour', () => {
    const store = new Map();
    const localStorage = { getItem: key => (store.has(key) ? store.get(key) : null) };
    const { window } = loadClassic('js/club/01-core.js', { localStorage });
    const resolve = window.VRClubCore.resolveLightHold;
    assert.deepEqual({ ...resolve() }, { mode: 'resume', delay: 60, shuffle: 15 }, 'nothing stored: the old one-minute hand-back');
    store.set('vrclub.lightHold', JSON.stringify({ mode: 'keep', delay: 300, shuffle: 30 }));
    assert.deepEqual({ ...resolve() }, { mode: 'keep', delay: 300, shuffle: 30 });
    store.set('vrclub.lightHold', JSON.stringify({ mode: 'shuffle', delay: 7, shuffle: 99999 }));
    assert.deepEqual({ ...resolve() }, { mode: 'shuffle', delay: 60, shuffle: 15 }, 'out-of-range numbers fall back per field');
    for (const bad of ['not json', 'null', '"keep"', '{"mode":"__proto__"}', '[]', '']) {
        store.set('vrclub.lightHold', bad);
        assert.deepEqual({ ...resolve() }, { mode: 'resume', delay: 60, shuffle: 15 }, `bad value ${bad}`);
    }
    assert.deepEqual({ ...window.VRClubCore.resolveLightHold({ getItem() { throw new Error('private'); } }) }, { mode: 'resume', delay: 60, shuffle: 15 });
});

test('the hold policy decides whether the automatic show comes back after a hand-made change', () => {
    const { window } = loadClassic('js/club/08-animation-fixtures.js', { BABYLON: makeBabylonStub(), VRClubAnimationCore: class {}, log: { info() {} } });
    const { VRClubUI } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {} }).window;
    const proto = window.VRClubAnimationFixtures.prototype;
    const club = hold => ({
        lightHold: hold, VJ_TIMEOUT: 60, vjManualMode: true, lastVJInteraction: 0, spotlightPattern: 2,
        showDirector: { released: 0, recomposed: 0, isDriving: () => false, releaseHold() { this.released++; },
            onPhotosensitiveModeChanged() { this.recomposed++; } },
        colorTransitionProgress: 1, lastColorChange: 0, energyLevel: 0,
        lightHandBackSeconds: proto.lightHandBackSeconds,
        resumeAutoShow: VRClubUI.prototype.resumeAutoShow
    });
    assert.equal(proto.lightHandBackSeconds.call(club({ mode: 'resume', delay: 120 })), 120);
    assert.equal(proto.lightHandBackSeconds.call(club({ mode: 'keep', delay: 120 })), Infinity);
    assert.equal(proto.lightHandBackSeconds.call(club({ mode: 'shuffle', delay: 120 })), Infinity);
    assert.equal(proto.lightHandBackSeconds.call({ VJ_TIMEOUT: 45 }), 45, 'no policy at all: the legacy timeout');
    const after = (hold, seconds) => {
        const c = club(hold);
        proto.updateSpotColorCycle.call(c, { time: seconds, dt: 1 / 60 });
        return c;
    };
    assert.equal(after({ mode: 'resume', delay: 30 }, 29).vjManualMode, true, 'handed back too early');
    const back = after({ mode: 'resume', delay: 30 }, 31);
    assert.equal(back.vjManualMode, false, 'RETURN TO AUTO did not return');
    assert.equal(back.showDirector.released, 1, 'a held show section is released with it');
    assert.equal(back.showDirector.recomposed, 1, 'the automatic cue must immediately replace recalled/manual fixtures');
    assert.equal(after({ mode: 'keep', delay: 30 }, 100000).vjManualMode, true, 'KEEP IT handed the lights back');
    assert.equal(after({ mode: 'shuffle', delay: 30, shuffle: 10 }, 100000).vjManualMode, true, 'SHUFFLE COLOURS handed the lights back');
});

test('while the lights are held by hand the palette engine leaves the colours alone, or shuffles them as chosen', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/vjDirector.js', { BABYLON });
    const colors = [new BABYLON.Color3(1, 0, 0), new BABYLON.Color3(0, 1, 0), new BABYLON.Color3(0, 0, 1)];
    const make = (hold, manual = true) => {
        const club = { vjBPM: 128, cachedColors: {}, spotColorList: colors, mirrorBallColors: colors, mirrorBallColorIndex: 0,
            vjManualMode: manual, lightHold: hold };
        club.currentSpotColor = new BABYLON.Color3(0.25, 0.5, 0.75);   // the colour the guest picked
        return { club, vj: new window.VJDirector(club) };
    };
    // Held, not shuffling: sixteen beats and more pass and the guest's colour is exactly as they left it.
    for (const mode of ['resume', 'keep']) {
        const { club, vj } = make({ mode, delay: 60, shuffle: 5 });
        const hue = vj.masterHue;
        for (let beat = 16; beat <= 96; beat += 16) { vj.beatNumber = beat; vj._updatePalette(1000 + beat * 100); }
        assert.deepEqual({ r: club.currentSpotColor.r, g: club.currentSpotColor.g, b: club.currentSpotColor.b }, { r: 0.25, g: 0.5, b: 0.75 }, `${mode}: the picked colour was repainted`);
        assert.equal(vj.masterHue, hue, `${mode}: the hue rotated under the guest`);
    }
    // Not held: the phrase rotation still runs exactly as before.
    const auto = make({ mode: 'keep', delay: 60, shuffle: 5 }, false);
    auto.vj.beatNumber = 16;
    auto.vj._updatePalette(1000);
    assert.notEqual(auto.vj.masterHue, 0, 'the automatic show stopped rotating the palette');
    // Shuffle: a new, different hue every interval and not before, written to the whole rig.
    const { club, vj } = make({ mode: 'shuffle', delay: 60, shuffle: 5 });
    vj._updatePalette(10000);                                   // arms the timer
    const start = vj.masterHue;
    vj._updatePalette(14000);
    assert.equal(vj.masterHue, start, 'shuffled before the interval');
    vj._updatePalette(15001);
    const hue1 = vj.masterHue;
    assert.notEqual(hue1, start);
    assert.ok(Math.abs(((hue1 - start + 1.5) % 1) - 0.5) >= 0.19, 'a shuffle must be a clear change, not a nudge');
    assert.ok(club.currentSpotColor.r !== 0.25 || club.currentSpotColor.g !== 0.5, 'the shuffled hue did not reach the beams');
    vj._updatePalette(20002);
    assert.notEqual(vj.masterHue, hue1, 'it stopped shuffling');
    // A guest following a host never rotates by themselves.
    const follower = make({ mode: 'shuffle', delay: 60, shuffle: 5 });
    follower.vj.remoteDriven = true;
    follower.vj._updatePalette(10000);
    follower.vj._updatePalette(99999);
    assert.equal(follower.vj.masterHue, 0);
});

test('a show section the guest picks is kept, resumed after a time, or kept with shuffling colours', () => {
    let clock = 100000;
    const { window } = loadClassic('js/showDirector.js', { performance: { now: () => clock } });
    const make = () => {
        const vj = {
            paletteMode: 'analogous', bpm: 120, beatNumber: 0, beatEnvelope: 0, blackoutUntil: 0,
            realOnsetCount: 0, lastRealOnsetAt: clock, onsetStreak: 0, hueLocked: false, masterHue: 0.3, shuffles: 0,
            setMasterHue(h) { this.masterHue = h; this.hueLocked = true; }, unlockHue() { this.hueLocked = false; },
            shufflePalette() { this.shuffles++; this.masterHue = (this.masterHue + 0.4) % 1; }
        };
        const club = { vjManualMode: false, photosensitiveSafeMode: false, vjDirector: vj };
        return { vj, club, show: new window.ShowDirector(club) };
    };
    const bars = (ctx, n) => {
        for (let i = 0; i < n * 4; i++) {
            clock += 500;
            ctx.vj.beatNumber++;
            ctx.show.update(clock / 1000, { hasAudio: true, bass: 0.4, mid: 0.3, treble: 0.1 });
        }
    };
    const keep = { mode: 'keep', delay: 60, shuffle: 15 };

    // KEEP IT: the section stays on its first look through many bars; the colour is pinned with it.
    const a = make();
    assert.equal(a.show.pickSection('ignition', keep), 'IGNITION'.replace('IGNITION', a.show.movements.ignition.title));
    const look = a.show._cue.look;
    assert.equal(a.show.isHeld(), true);
    assert.equal(a.vj.hueLocked, true, 'the hold must pin the colour too');
    bars(a, 40);
    assert.equal(a.show._movementName, 'ignition');
    assert.equal(a.show._cue.look, look, 'a kept section moved on');
    assert.equal(a.show.holdSecondsLeft(), null, 'a kept section has no end');
    // AUTO SHOW releases it and the show moves on again from where it was.
    assert.equal(a.show.releaseHold(), true);
    assert.equal(a.vj.hueLocked, false);
    bars(a, 40);
    assert.equal(a.show.isHeld(), false);
    assert.ok(a.show._movementName !== 'ignition' || a.show._cue.look !== look, 'the show never moved on after AUTO SHOW');

    // RETURN TO AUTO: held for the chosen time, then carried on.
    const b = make();
    b.show.pickSection('ignition', { mode: 'resume', delay: 30, shuffle: 15 });
    bars(b, 5);                                         // 10 s at 120 BPM (a bar is 2 s)
    assert.equal(b.show.isHeld(), true);
    assert.ok(b.show.holdSecondsLeft() > 10 && b.show.holdSecondsLeft() <= 20, `left: ${b.show.holdSecondsLeft()}`);
    bars(b, 11);                                        // 32 s in: past the 30 s hold
    assert.equal(b.show.isHeld(), false, 'the timed hold never ended');

    // SHUFFLE COLOURS: held, and a new hue at the interval.
    const c = make();
    c.show.pickSection('pulse', { mode: 'shuffle', delay: 60, shuffle: 5 });
    bars(c, 16);                                        // 32 s
    assert.equal(c.show.isHeld(), true);
    assert.ok(c.vj.shuffles >= 5 && c.vj.shuffles <= 7, `expected about 6 shuffles in 32 s, got ${c.vj.shuffles}`);

    // A follower in someone else's room cannot pick or hold; a countdown or a new section cancels a hold.
    const d = make();
    d.show.setFollower(true);
    assert.equal(d.show.pickSection('ignition', keep), null);
    assert.equal(d.show.holdLook(keep), false);
    const e = make();
    e.show.pickSection('ignition', keep);
    e.show.triggerShowDrop();
    assert.equal(e.show.isHeld(), false, 'a countdown must not stay held');
    assert.equal(e.show.nextSection(keep) !== null, true);
    assert.equal(e.show.isHeld(), true);
});

test('show pacing: occasional spatial looks linger while short peak hits and sequence step rates stay energetic', () => {
    const { ShowDirector } = loadClassic('js/showDirector.js').window;
    const movements = ShowDirector._buildMovements(), looks = ShowDirector._buildLooks();
    for (const [movement, look, bars] of [
        ['arrival', 'firstLight', 16], ['pulse', 'rowConversation', 24], ['ascent', 'rowBuild', 16],
        ['ignition', 'rowConversation', 12], ['afterglow', 'liquidPlane', 16]
    ]) {
        assert.equal(movements[movement].cues.filter(cue => cue.look === look).at(-1).bars, bars);
        const seconds = bars * 4 * 60 / 124;
        assert.ok(seconds >= 23 && seconds <= 47, `${look}: not a readable longer passage at 124 BPM`);
    }
    for (const look of ['detonation', 'chromaticRoom', 'whiteChase', 'afterburn', 'strobeOffbeat']) {
        assert.equal(movements.ignition.cues.find(cue => cue.look === look).bars, 2, `${look}: an energetic hit was stretched`);
    }
    assert.equal(looks.sideways.spotSequenceRate, 2);
    assert.equal(looks.rowBuild.spotSequenceRate, 4);
    assert.equal(ShowDirector._buildSetPieces().countdown.bars, 4);
});

test('show look hold: a current cue keeps moving past the personal timer and releases on a bar without losing its hue', () => {
    let now = 100000;
    const { ShowDirector } = loadClassic('js/showDirector.js', { performance: { now: () => now } }).window;
    const { club, fixtures } = spotRigHarness();
    club.lightHold = { mode: 'resume', delay: 60, shuffle: 15 };
    club.vjManualMode = false;
    club.vjDirector = {
        bpm: 120, beatNumber: 0, beatEnvelope: 0, blackoutUntil: 0, realOnsetCount: 0, masterHue: 0.3,
        setMasterHue(hue) { this.masterHue = hue; this.hueLocked = true; },
        unlockHue() { this.hueLocked = false; }
    };
    const show = club.showDirector = new ShowDirector(club);
    show._enterMovement('pulse');
    show._advanceCue();
    assert.equal(show._cue.look, 'rowWave');
    const originalPolicy = { ...club.lightHold };
    assert.equal(club.toggleShowLookHold(), true);
    assert.equal(club.vjManualMode, false, 'holding the show took manual fixture control');
    assert.deepEqual(club.lightHold, originalPolicy, 'holding a look changed the saved hand-change policy');
    const direction = () => {
        club.barPhase = (club.vjDirector.beatNumber % 4) / 4;
        fixtures.prototype._updateSpotRig.call(club, club.spotlights[0], 0, now / 1000, 1);
        return fixtures.prototype._solveSpotDirection.call(club, 0, now / 1000, 1, 1, {});
    };
    club.spotRigBeat = fixtures.prototype.spotRigBeat;
    const before = direction();
    for (let i = 0; i < 164; i++) {
        now += 500;
        club.vjDirector.beatNumber++;
        show.update(now / 1000, { hasAudio: false });
        if (i === 3) assert.notDeepEqual(direction(), before, 'a held cue froze its movement');
    }
    assert.equal(show._cue.look, 'rowWave');
    assert.equal(show.isHeld(), true, 'the 60-second personal hand-back timer expired an explicit hold');
    assert.equal(show.holdSecondsLeft(), null);
    assert.equal(club.toggleShowLookHold(), false);
    assert.equal(show._cue.look, 'rowWave', 'release cut to the next cue between bars');
    assert.equal(club.vjDirector.masterHue, show.looks.rowWave.hue);
    assert.equal(club.vjDirector.hueLocked, true, 'release lost the current look’s pinned hue');
    for (let i = 0; i < 4; i++) show._onBeat();
    assert.notEqual(show._cue.look, 'rowWave', 'the show never advanced after release');
    club.follower = true;
    assert.equal(club.toggleShowLookHold(), null, 'a guest held the host’s show');
    club.follower = false;
    show.triggerShowDrop();
    assert.equal(club.toggleShowLookHold(), null, 'a countdown was held halfway');
    assert.match(club.error, /countdown or transition/);
});

test('show look hold stays in VR and DOM, while the desk offers only the automatic show toggle', () => {
    const h = deskHarness(), { club } = h;
    club.lightHold = { mode: 'resume', delay: 60, shuffle: 15 };
    assert.equal(h.button('holdLook'), undefined);
    club.toggleShowLookHold();
    assert.equal(club.showDirector.isHeld(), true);
    h.press('auto');
    assert.equal(club.showDirector.isHeld(), false, 'Auto show ignored an automatically driven hold');
    let toggles = 0;
    club.toggleShowLookHold = () => { toggles++; };
    club._refreshVRQuickMenu = () => {};
    club._activateVRQuickMenuButton({ action: 'holdLook' });
    assert.equal(toggles, 1);
    assert.equal(toggles, 1);
    assert.equal(club._isHostOwnedVRButton({ action: 'holdLook' }), true);
    club.showDirector._setPiece = {};
    assert.equal(club._isVRButtonDisabled({ action: 'holdLook' }), true);
    const dom = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    assert.match(dom, /holdLookNow\.addEventListener\('click',[\s\S]*?vrClubInstance\.toggleShowLookHold\(\)/);
});

test('the lights follow the hold policy from every surface: choices are saved, timing steps per mode, sections resume the show first', () => {
    const store = new Map();
    const localStorage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, value) };
    const core = loadClassic('js/club/01-core.js', { localStorage });
    const { window } = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class { static get STROBE_PATTERNS() { return ['all', 'circle']; } },
        VRClubCore: core.window.VRClubCore, localStorage
    });
    const proto = window.VRClubUI.prototype;
    let held = false, picked = null, resumed = 0;
    const club = Object.assign(Object.create(proto), {
        lightHold: { mode: 'resume', delay: 60, shuffle: 15 }, vjManualMode: true, lastVJInteraction: 0,
        guardHostControl: () => true, vjDirector: { _shuffleAt: 99 },
        showDirector: {
            follower: false, isHeld: () => held, holdLook(policy) { held = policy; }, releaseHold() { held = false; },
            pickSection(name, policy) { picked = [name, policy.mode]; return name.toUpperCase(); },
            nextSection(policy) { picked = ['next', policy.mode]; return 'NEXT'; }
        }
    });
    performance.now = () => 5000;
    // The summary says what will happen in words.
    assert.equal(club.lightHoldSummary(), 'AUTO AFTER 1 MIN');
    club.setLightHold({ mode: 'keep' });
    assert.equal(club.lightHoldSummary(), 'KEPT UNTIL AUTO SHOW');
    assert.deepEqual(JSON.parse(store.get('vrclub.lightHold')), { mode: 'keep', delay: 60, shuffle: 15 }, 'the choice is saved on this device');
    club.setLightHold({ mode: 'bogus', delay: 7, shuffle: -1 });
    assert.equal(club.lightHold.mode, 'keep', 'invalid values are ignored');
    // The single VR/desk button steps the modes; its timing button steps the list that belongs to the mode.
    club.setLightHold({ mode: 'resume' });
    club.cycleLightHoldTiming();
    assert.equal(club.lightHold.delay, 120);
    assert.equal(club.lightHold.shuffle, 15, 'stepping auto-return timing leaves the shuffle interval alone');
    club.setLightHold({ mode: 'shuffle' });
    club.cycleLightHoldTiming();
    assert.equal(club.lightHold.shuffle, 30);
    assert.equal(club.lightHold.delay, 120);
    club.setLightHold({ mode: 'keep' });
    assert.equal(club.cycleLightHoldTiming().mode, 'keep', 'KEEP IT has no timing to step');
    assert.equal(club.cycleLightHoldMode().mode, 'shuffle');
    assert.equal(club.cycleLightHoldMode().mode, 'resume');
    assert.equal(club.cycleLightHoldMode().mode, 'keep');
    // Changing the policy while a section is held re-applies it to that hold.
    held = true;
    club.setLightHold({ mode: 'resume', delay: 30 });
    assert.deepEqual({ ...held }, { mode: 'resume', delay: 30, shuffle: 30 });
    held = false;
    club.showDirector._hold = { explicit: true };
    held = true;
    club.setLightHold({ mode: 'shuffle' });
    assert.equal(held, true, 'changing hand-change preferences replaced an explicit current-look hold');
    club.showDirector._hold = null;
    held = false;
    club.setLightHold({ mode: 'resume' });
    // Picking a section after hand-made changes hands the lights back to the show first, under the current policy.
    club.resumeAutoShow = () => { resumed++; club.vjManualMode = false; };
    assert.equal(club.pickShowSection('ignition'), 'IGNITION');
    assert.equal(resumed, 1);
    assert.deepEqual(picked, ['ignition', 'resume']);
    club.vjManualMode = true;
    assert.equal(club.nextShowSection(), 'NEXT');
    assert.equal(resumed, 2);
    // A guest cannot pick sections in someone else's room.
    club.guardHostControl = () => false;
    assert.equal(club.pickShowSection('pulse'), null);
    club.guardHostControl = () => true;
    club.showDirector.follower = true;
    assert.equal(club.nextShowSection(), null);
    // Taking the lights by hand cancels a held section; AUTO SHOW does too.
    held = true;
    proto.takeLightControl.call(club);
    assert.equal(held, false);
});

test('smoke controls use shared host authority and the automatic show resets its atmosphere and prism', () => {
    const { club, VRClubUI } = spotRigHarness();
    club.smokeActive = false;
    club.fogIntensity = 1;
    club.fogBurstMode = 'auto';
    assert.equal(club.toggleLightControl('cycleFogAmount'), true);
    assert.equal(club.fogIntensity, 1.5);
    assert.equal(club.smokeControlValue('cycleFogAmount'), 'HIGH');
    assert.equal(club.smokeActive, true, 'setting smoke output must activate the machines');
    assert.equal(club.toggleLightControl('cycleFogMode'), true);
    assert.equal(club.smokeControlValue('cycleFogMode'), 'STEADY');
    assert.equal(club.takes, 2);
    club.follower = true;
    assert.equal(club.toggleLightControl('cycleFogAmount'), false);
    assert.equal(club.fogIntensity, 1.5);
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /data-control="cycleFogAmount"/);
    assert.match(html, /data-control="cycleFogMode"/);
    assert.ok(VRClubUI.prototype._vrQuickMenuButtonValue.call(
        Object.assign(club, { multiplayer: { following: true } }), { action: 'cycle', control: 'cycleFogMode' }, false) === 'HOST ONLY');

    const ShowDirector = loadClassic('js/showDirector.js').window.ShowDirector;
    const showClub = { vjManualMode: false, photosensitiveSafeMode: false };
    const show = new ShowDirector(showClub);
    assert.ok(show.movements.ascent.cues.some(cue => cue.look === 'rowBuild' && cue.bars === 16),
        'ASCENT must schedule the filter look for 16 bars');
    show._applyLook(show.looks.rowBuild);
    assert.equal(showClub.spotPrismActive, true);
    show._applyLook(show.looks.detonation);
    assert.equal(showClub.spotPrismActive, false);
    assert.equal(showClub.fogBurstMode, 'auto');
    show._applyLook(show.looks.theWave);
    assert.equal(showClub.smokeActive, false);
    assert.equal(showClub.fogBurstMode, 'continuous');
});

test('Gashouder Classic automatic looks never enable the multi-beam filter', () => {
    const ShowDirector = loadClassic('js/showDirector.js').window.ShowDirector;
    const club = { venueId: 'gashouder', vjManualMode: false, photosensitiveSafeMode: false };
    const show = new ShowDirector(club);
    show.setProgram('gashouder');
    for (const [name, look] of Object.entries(show.looks)) {
        if (name.startsWith('gashouder')) {
            assert.notEqual(look.spotPrismActive, true, `${name} must not enable the multi-beam filter`);
        }
    }
});

test('smoke output follows the shared beat, drives both machines, and respects intensity and tier', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} }).window.VRClubAnimationCore.prototype;
    const machine = () => ({ emitter: { emitRate: 0 }, ledMat: {}, isBursting: false });
    const club = {
        scene: {}, smokeActive: true, fogBurstMode: 'auto', fogIntensity: 1,
        fogMachines: [machine(), machine()], cachedColors: { fogActive: {}, fogReady: {}, fogContinuous: {}, fogOff: {} },
        spotRigBeat: () => club.beat, _tintClubAir(dt, burst) { this.burst = burst; }
    };
    const step = beat => { club.beat = beat; proto.updateFogMachines.call(club, { time: 100, dt: 1 / 60 }); };
    step(16);
    assert.equal(club.fogMachines[0].emitter.emitRate, 150);
    assert.equal(club.fogMachines[1].emitter.emitRate, 150);
    assert.equal(club.burst, 1);
    step(20);
    assert.equal(club.fogMachines[0].emitter.emitRate, 44);
    assert.equal(club.fogMachines[1].emitter.emitRate, 44);
    club.fogIntensity = 0.5;
    club.fogBurstMode = 'continuous';
    step(32);
    assert.equal(club.fogMachines[0].emitter.emitRate, 40);
    assert.equal(club.fogMachines[1].emitter.emitRate, 40);
    assert.equal(club.burst, 0);
    club.smokeActive = false;
    step(33);
    assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 0 && !m.isBursting));
});

test('Gashouder authored smoke regions use only existing emitters and respect reduction, VR budgets and manual handoff', () => {
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} }).window.VRClubAnimationCore.prototype;
    const { club, show } = gashouderMusicHarness();
    const regions = ['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'stage', 'stage'];
    Object.assign(club, {
        showDirector: show, scene: {}, gashouderLighting: { fogMachinePositions: regions.map(region => ({ region })) },
        fogMachines: regions.map(() => ({ emitter: {}, ledMat: {}, isBursting: false })),
        cachedColors: { fogActive: {}, fogReady: {}, fogContinuous: {}, fogOff: {} },
        spotRigBeat: () => 16, _tintClubAir() {}
    });
    const step = () => {
        proto.updateFogMachines.call(club, { time: 1, dt: 1 / 60 });
        return club.fogMachines.map(machine => machine.emitter.emitRate);
    };
    show._applyCue({ look: 'gashouderChase', bars: 8 });
    const stage = step();
    assert.ok(stage.slice(0, 6).every(rate => rate === 0));
    assert.ok(stage.slice(6).every(rate => rate > 0));
    const total = stage.reduce((a, b) => a + b, 0);
    assert.ok(total <= 2 * 150 * club.fogIntensity, 'selected emitters cannot redistribute/increase the old total budget');
    let prepared = 0;
    for (let frame = 0; frame < 16 * 60; frame++) {
        club.spotRigBeat = () => frame / 30;
        const rates = step();
        prepared += rates[6] / 60;
        assert.equal(club.fogBurstMode, 'continuous', 'the stage prepares steadily before the sheet reveal');
        assert.ok(rates.slice(0, 6).every(rate => rate === 0));
    }
    assert.ok(prepared > 300, 'the full eight-bar passage must prepare real stage output, not a one-frame burst');
    show._applyCue({ look: 'gashouderSweep', bars: 16 });
    assert.ok(step().slice(6).every(rate => rate > 0), 'the sheet reveal retains the prepared stage plume');
    show._applyCue({ look: 'gashouderChase', bars: 8 });
    club.reducedShowSmoke = true;
    const reduced = step();
    assert.ok(reduced[6] < stage[6], 'personal reduction suppresses the extra output');
    club.isInVRMode = true;
    club.tierSettings = { vrFogOutputScale: 0.55 };
    const vr = step();
    assert.ok(vr[6] <= reduced[6] * 0.55, 'regional choreography retains the headset budget');
    show._applyCue({ look: 'gashouderOrbit', bars: 8 });
    const ring = step();
    assert.ok(ring.slice(0, 6).every(rate => rate > 0));
    assert.ok(ring.slice(6).every(rate => rate === 0));
    show._applyCue({ look: 'gashouderCanopy', bars: 16 });
    assert.ok(step().every(rate => rate === 0), 'the roof reveal provides a true smoke-off passage');
    show._applyCue({ look: 'gashouderChase', bars: 8 });
    club.vjManualMode = true;
    assert.ok(step().every(rate => rate > 0), 'manual control cannot inherit a cue-only region mask');
});

test('Maximum plus bursts activates stopped fog machines and fills the room without bypassing personal reduction or tier budgets', () => {
    const { club } = spotRigHarness();
    const proto = loadClassic('js/club/07-animation-core.js', { VRClubEffects: class {} }).window.VRClubAnimationCore.prototype;
    Object.assign(club, {
        scene: { fogDensity: 0, fogColor: {} }, smokeActive: false, fogIntensity: 1.5,
        fogBurstMode: 'continuous', vrSettings: { desktop: { fogDensity: 0.028 }, vr: { fogDensity: 0.022 } },
        cachedColors: { fogActive: {}, fogReady: {}, fogContinuous: {}, fogOff: {} },
        fogMachines: [0, 1].map(() => ({
            emitter: { emitRate: 0, running: false, starts: 0,
                isStarted() { return this.running; }, start() { this.running = true; this.starts++; } },
            ledMat: {}
        })),
        _tintClubAir: proto._tintClubAir, spotRigBeat: () => club.beat
    });
    club.toggleLightControl('cycleFogAmount');
    club.toggleLightControl('cycleFogMode');
    club.vjManualMode = true;
    assert.equal(club.smokeActive, true);
    assert.equal(club.fogIntensity, 2);
    assert.equal(club.fogBurstMode, 'auto');
    const step = beat => { club.beat = beat; proto.updateFogMachines.call(club, { time: 10, dt: 1 / 60 }); };
    for (let i = 0; i < 1200; i++) step(16);
    assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 600 && m.emitter.starts === 1 && m.isBursting));
    assert.ok(Math.abs(club.scene.fogDensity - 0.084) < 0.001);
    assert.ok(Math.exp(-Math.pow(club.scene.fogDensity * 20, 2)) < 0.1, 'Maximum must obscure distant detail');
    step(20);
    assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 176 && !m.isBursting));
    club.isInVRMode = true;
    club.tierSettings = { vrFogOutputScale: 0.55 };
    step(16);
    assert.ok(club.fogMachines.every(m => Math.abs(m.emitter.emitRate - 330) < 0.001));
    club.reducedShowSmoke = true;
    for (let i = 0; i < 1200; i++) step(16);
    assert.ok(club.fogMachines.every(m => Math.abs(m.emitter.emitRate - 165) < 0.001));
    assert.ok(Math.abs(club.scene.fogDensity - 0.022) < 0.001);
    club.smokeActive = false;
    for (let i = 0; i < 1200; i++) step(16);
    assert.ok(club.fogMachines.every(m => m.emitter.emitRate === 0));
    assert.ok(club.scene.fogDensity < 0.004);
});

test('smoke off is clear air and smoke on is haze: the level eases and scales fog, haze, lasers and beams', () => {
    const BABYLON = makeBabylonStub();
    const { window } = loadClassic('js/club/07-animation-core.js', { BABYLON, VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const makeStops = () => [0, 1, 1, 0].map(() => ({ color1: { set(r, g, b, a) { this.a = a; }, a: 0 }, color2: { set(r, g, b, a) { this.a = a; }, a: 0 } }));
    const club = (smokeActive) => ({
        smokeActive, scene: { fogEnabled: false, fogDensity: 0.028, fogColor: { r: 0, g: 0, b: 0 }, activeCamera: null },
        isInVRMode: false, vrSettings: { desktop: { fogDensity: 0.028 }, vr: { fogDensity: 0.022 } },
        haze: { color1: { r: 0.5, g: 0.5, b: 0.5, a: 0.04 }, color2: { r: 0.5, g: 0.5, b: 0.5, a: 0.03 } },
        _hazeGradients: makeStops(), _hazeFade: [0, 1, 1, 0], lightsActive: false, masterIntensity: 1
    });
    const settle = (c, seconds) => { for (let i = 0; i < seconds * 60; i++) proto._tintClubAir.call(c, 1 / 60); };

    const on = club(true), off = club(false);
    settle(on, 10); settle(off, 10);
    assert.ok(Math.abs(on.scene.fogDensity - 0.028) < 1e-4, 'smoke on keeps the designed fog');
    assert.ok(off.scene.fogDensity < 0.028 * 0.2, `smoke off still left ${(off.scene.fogDensity / 0.028 * 100).toFixed(0)}% of the fog`);
    assert.ok(on._hazeGradients[1].color1.a > 0.039, 'full haze: the puffs keep their designed alpha');
    const hazeOn = on._hazeGradients[1].color1.a;
    assert.ok(off._hazeGradients[1].color1.a < hazeOn * 0.08, 'smoke off must clear the haze particles, not just stop the machines');
    assert.equal(off._hazeGradients[0].color1.a, 0, 'the fade-in/out stops stay transparent');

    // It eases: half a second after the switch the room is neither full nor empty, and it does not snap.
    const toggled = club(true);
    settle(toggled, 5);
    toggled.smokeActive = false;
    settle(toggled, 0.5);
    assert.ok(toggled._smokeLevel > 0.4 && toggled._smokeLevel < 0.95, `snapped: ${toggled._smokeLevel}`);
    settle(toggled, 10);
    assert.equal(toggled._smokeLevel, 0);
    toggled.smokeActive = true;
    settle(toggled, 10);
    assert.equal(toggled._smokeLevel, 1);
    toggled.fogIntensity = 0.5;
    settle(toggled, 10);
    assert.ok(Math.abs(toggled._smokeLevel - 0.25) < 0.01, 'low output must produce lighter room haze');
    const before = toggled._smokeLevel;
    proto._tintClubAir.call(toggled, 1 / 60, 1);
    assert.ok(toggled._smokeLevel > before && toggled._smokeLevel < before + 0.01, 'a burst builds haze gradually');
});

test('lasers, the laser sheet and the beams scatter less in clear air than in a hazy room', () => {
    const src = ['js/club/07-animation-core.js', 'js/club/08-animation-fixtures.js']
        .map(file => readFileSync(join(ROOT, file), 'utf8')).join('\n');
    assert.doesNotMatch(src, /smokeActive === false\s*\n?\s*\? 0\.25/, 'a fixed 25% haze floor for smoke off is back');
    assert.equal((src.match(/0\.2 \+ 0\.8 \* smokeNow/g) || []).length >= 3, true, 'laser, sheet and beam visibility must follow the smoke level');
    assert.match(src, /_smokeLevel/);
});

test('the lights panel offers a strobe pattern, show sections and the hold choice, and every light button takes control', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /data-control="cycleStrobePattern"[^>]*>STROBE PATTERN: ALL AT ONCE</);
    for (const section of ['arrival', 'pulse', 'ascent', 'ignition', 'afterglow']) assert.match(html, new RegExp(`data-section="${section}"`));
    for (const hold of ['keep', 'resume', 'shuffle']) assert.match(html, new RegExp(`data-hold="${hold}"`));
    assert.match(html, /id="vjHoldTiming"/);
    const ui = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const hand = /const HAND_CONTROLS = Object\.freeze\(new Set\(\[([^\]]*)\]\)\);/.exec(ui);
    assert.ok(hand, 'HAND_CONTROLS is defined');
    for (const control of ['changeColor', 'changeMirrorBallColor', 'cycleSpotMode', 'cyclePattern', 'cycleStrobePattern']) {
        assert.ok(hand[1].includes(`'${control}'`), `${control} no longer takes the lights from the automatic show`);
    }
    assert.match(ui, /if \(HAND_CONTROLS\.has\(control\)\) vrClubInstance\.takeLightControl\(\);/);
    assert.match(ui, /vrClubInstance\.toggleLightControl\(control\)/);
    // Guests keep their own hold choice live in someone else's room, like their comfort settings.
    assert.match(ui, /\[data-hold\], #vjHoldTiming/);
});

test('VR Show offers simple moods and booth navigation while retaining personal hold policy semantics', () => {
    const { window } = loadClassic('js/club/10-ui.js', { VRClubAnimationFinish: class {}, VRClubCore: { peopleCategories: () => [] } });
    const proto = window.VRClubUI.prototype;
    const club = Object.create(proto);
    club._multiplayer = () => null;
    club.lightHold = { mode: 'resume', delay: 60, shuffle: 15 };
    const label = (page, text) => club._vrQuickMenuPageDefinitions(page).filter(Boolean).find(item => item.label === text);
    assert.ok(label('effects', 'STROBE PATTERN'), 'EFFECTS has no strobe pattern button');
    assert.equal(club._vrQuickMenuPageDefinitions('effects').filter(Boolean).length <= 12, true);
    for (const text of ['AUTO NOCTURNE', 'AUTO AESTHETIC', 'DROP NOW', 'BLACKOUT', 'GO TO VJ BOOTH']) {
        assert.ok(label('show', text), `SHOW is missing ${text}`);
    }
    assert.equal(label('show', 'NEXT SECTION'), undefined);
    assert.equal(label('home', 'LIGHTS'), undefined, 'detailed lighting lives at the physical booth');
    assert.equal(label('home', 'EFFECTS'), undefined);
    club.lightHold.mode = 'keep';
    assert.equal(club._isVRButtonDisabled({ action: 'holdTiming' }), true, 'KEEP IT has no timing');
    club.isFollowingHost = () => false;
    club.lightHold.mode = 'resume';
    assert.equal(club._isVRButtonDisabled({ action: 'holdTiming' }), false);
    assert.equal(club._vrQuickMenuButtonValue({ action: 'holdMode' }, true), 'RETURN TO AUTO');
    assert.equal(club._vrQuickMenuButtonValue({ action: 'holdTiming' }, true), '1 MIN');
    club.lightHold = { mode: 'shuffle', delay: 60, shuffle: 30 };
    assert.equal(club._vrQuickMenuButtonValue({ action: 'holdTiming' }, true), '30 S');
    club.lightHold = { mode: 'keep', delay: 60, shuffle: 30 };
    assert.equal(club._vrQuickMenuButtonValue({ action: 'holdTiming' }, true), 'NOT NEEDED');
    // The section button is the host's in a room; the personal hold choice never is.
    club.isFollowingHost = () => true;
    assert.equal(club._isHostOwnedVRButton({ action: 'nextSection' }), true);
    assert.equal(club._isHostOwnedVRButton({ action: 'holdMode' }), false);
    assert.equal(club._isHostOwnedVRButton({ action: 'holdTiming' }), false);
});

test('a host\u2019s strobe pattern reaches guests through the allow-listed fixture frame', () => {
    const { window } = loadClassic('js/multiplayer.js', {
        VRClubAnimationFinish: { STROBE_PATTERNS: ['all', 'chase', 'circle'] }, NetworkClient: class {}, AvatarManager: class {}
    });
    const spec = window.ClubMultiplayer.MANUAL_FIXTURES;
    assert.deepEqual([...spec.strobePatternIndex], [0, 31]);
    const mp = Object.create(window.ClubMultiplayer.prototype);
    mp.club = { strobePattern: 'circle', photosensitiveSafeMode: false };
    assert.equal(mp._captureFixtures().strobePatternIndex, 2);
    mp.club.strobePattern = 'invented';
    assert.equal('strobePatternIndex' in mp._captureFixtures(), false, 'an unknown pattern is not sent');
    mp._applyFixtures({ strobePatternIndex: 1 });
    assert.equal(mp.club.strobePattern, 'chase');
    mp._applyFixtures({ strobePatternIndex: 30 });
    assert.equal(mp.club.strobePattern, 'chase', 'an index this build does not have is ignored');
});
test('the VJ desk: stages are absent, strobe patterns work and the personal hold policy lives in light settings', () => {
    const { club, press, button, calls, toasts, VJDeskLayout } = deskHarness();
    club.lightHold = { mode: 'resume', delay: 60, shuffle: 15 };
    club.showDirector.isHeld = () => false;
    club.resumeAutoShow = () => { calls.push('resume'); club.vjManualMode = false; };
    assert.ok(VJDeskLayout.buttons.show.every(b => b.kind === 'auto' || b.kind === 'dj' || b.kind.startsWith('preset') || b.control === 'cycleShowProgram'));
    assert.equal(button('brightness').page, 'settings');
    assert.equal(button('speed').page, 'settings');
    assert.equal(button('safeMode').panel, 'lights');
    assert.equal(button('holdMode').page, 'settings');

    // The hold policy is personal: it cycles and persists without the host.
    club.multiplayer = { isHost: () => false, following: true };
    club.isFollowingHost = () => true;
    assert.equal(club._vjDeskButtonState(button('holdMode')).value, 'RETURN TO AUTO');
    press('holdMode');
    assert.equal(club.lightHold.mode, 'keep');
    assert.equal(club._vjDeskButtonState(button('holdMode')).value, 'KEEP IT');
    assert.equal(club._vjDeskButtonState(button('holdTiming')).disabled, true, 'a kept look has no timer');
    press('holdMode');
    assert.equal(club.lightHold.mode, 'shuffle');
    const before = club.lightHold.shuffle;
    press('holdTiming');
    assert.notEqual(club.lightHold.shuffle, before, 'the timing steps the shuffle interval');
    assert.match(toasts.at(-1), /After my change/);
    assert.equal(club._vjDeskButtonState(button('auto')).value, 'HOST ONLY');

    club.isFollowingHost = () => false;
    club.strobePattern = 'all';
    assert.equal(club._vjDeskButtonState(button('strobePattern')).value, 'ALL AT ONCE');
    press('strobePattern');
    assert.notEqual(club.strobePattern, 'all');
});

test('laser colour changes the lasers and sheet together, and match-all writes one colour across the rig', () => {
    const BABYLON = makeBabylonStub();
    const localStorage = { setItem() {} };
    const { VRClubCore } = loadClassic('js/club/01-core.js', { localStorage }).window;
    class Finish {
        static get STROBE_PATTERNS() { return ['all']; }
        static get STROBE_PATTERN_NAMES() { return { all: 'ALL AT ONCE' }; }
    }
    const { VRClubUI } = loadClassic('js/club/10-ui.js', {
        BABYLON, VRClubCore, VRClubAnimationFinish: Finish, localStorage,
        performance: { now: () => 5000 }, log: { info() {} }
    }).window;
    const red = new BABYLON.Color3(1, 0, 0);
    const green = new BABYLON.Color3(0, 1, 0);
    const blue = new BABYLON.Color3(0, 0, 1);
    let harmony = '';
    const club = Object.assign(Object.create(VRClubUI.prototype), {
        spotColorList: [red, green, blue],
        spotColorIndex: 0,
        currentSpotColor: red.clone(),
        cachedLaserColors: { red, green, blue },
        currentColorIndex: 0,
        colorLockActive: true,
        ledPattern: 0,
        ledPatternSwitchTime: 0,
        _laserColor() {
            if (this.colorLockActive) return this.currentSpotColor;
            return [red, green, blue][this.currentColorIndex];
        },
        vjDirector: { setLedHarmony(value) { harmony = value; } },
        mirrorBallSpotlights: [{ diffuse: null }],
        mirrorBallBeams: [{ material: { emissiveColor: null } }],
        mirrorBallHousings: [],
        mirrorReflectionBatch: {
            spotMat: { emissiveColor: red.clone() },
            rayMat: { emissiveColor: red.clone() }
        }
    });

    const laser = club.cycleLaserColor();
    assert.deepEqual([laser.r, laser.g, laser.b], [0, 1, 0]);
    assert.equal(club.colorLockActive, false, 'an individual laser choice releases the all-colour lock');
    assert.equal(club.currentColorIndex, 1);
    assert.equal(club.colorSwitchTime, 5);

    const matched = club.matchAllLightColors();
    assert.deepEqual([matched.r, matched.g, matched.b], [0, 1, 0]);
    assert.equal(club.colorLockActive, true);
    assert.equal(club.ledMonochrome, false);
    assert.equal(club.ledMulti, false);
    assert.equal(club.ledPattern, 5, 'matching selects the single-colour breathing wall show');
    assert.equal(club.ledPatternSwitchTime, 5, 'the matched wall show starts a fresh dwell');
    assert.equal(harmony, 'match');
    assert.deepEqual(
        [club.currentSpotColor, club._laserColor(), club.mirrorBallSpotlightColor].map(c => [c.r, c.g, c.b]),
        [[0, 1, 0], [0, 1, 0], [0, 1, 0]]
    );

    club.cycleSpotColor();
    assert.deepEqual([club.mirrorBallSpotlightColor.r, club.mirrorBallSpotlightColor.g, club.mirrorBallSpotlightColor.b], [0, 0, 1],
        'spot colour keeps the whole rig matched while the lock is active');
});

test('moving-head beams clip and place pools on elevated venue surfaces (mezzanine deck, DJ table/riser, bar counter) and inner walls', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const ROOM_INTERIOR = { x: { min: -12.25, max: 12.25 }, y: { min: 0, max: 9.85 }, z: { min: -20, max: -0.25 } };
    const ROOM_BOUNDS = { x: { min: -12.5, max: 12.5 }, z: { min: -21, max: -5 } };
    const fixtures = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}, ROOM_INTERIOR, ROOM_BOUNDS
    }).window.VRClubAnimationFixtures.prototype;

    const club = Object.assign(Object.create(fixtures), {
        vecPool: { up: new BABYLON.Vector3(), spotAxis: new BABYLON.Vector3() },
        _quatIdentity: BABYLON.Quaternion.Identity(),
        _quatFlipX: BABYLON.Quaternion.RotationAxis(new BABYLON.Vector3(1, 0, 0), Math.PI),
        lightsActive: true
    });

    const makeSpot = (x, y, z) => ({
        basePos: new BABYLON.Vector3(x, y, z),
        beam: { position: new BABYLON.Vector3(), scaling: new BABYLON.Vector3(1, 1, 1), rotationQuaternion: new BABYLON.Quaternion() },
        beamMat: {},
        lightPool: { position: new BABYLON.Vector3(), rotation: new BABYLON.Vector3(), scaling: new BABYLON.Vector3(1, 1, 1), visibility: 1 },
        lightPoolGlow: { position: new BABYLON.Vector3(), rotation: new BABYLON.Vector3(), scaling: new BABYLON.Vector3(1, 1, 1), visibility: 1 }
    });

    // 1. Beam aimed straight down over the mezzanine deck (x = -11, z = -15) stops at y = 3.0, not y = 0.
    const mezzSpot = makeSpot(-11, 7.3, -15);
    const down = new BABYLON.Vector3(0, -1, 0);
    const mezzGeom = club._updateSpotBeamGeometry(mezzSpot, 0, down, 0, 1, 1);
    assert.equal(mezzGeom.hitSurface, 'floor');
    assert.ok(Math.abs(mezzGeom.surfaceIntersection.y - 3.0) < 1e-6, `expected y=3.0 on mezzanine deck, got ${mezzGeom.surfaceIntersection.y}`);
    assert.ok(Math.abs(mezzSpot.beamMat.clipPlane4.d - 3.01) < 1e-6, 'clipPlane4.d must clip at y = 3.01');
    club._placeSpotPool(mezzSpot, down, mezzGeom.hitSurface, mezzGeom.surfaceIntersection, 0.8, 0.8, 0, 0, 0);
    assert.ok(Math.abs(mezzSpot.lightPool.position.y - 3.004) < 1e-6, 'pool rests on the 3.0 m deck');
    for (const dir of [new BABYLON.Vector3(0.5, -1, 0), new BABYLON.Vector3(0, -1, 0.5)]) {
        dir.normalize();
        const spot = makeSpot(0, 7.3, -12);
        const geom = club._updateSpotBeamGeometry(spot, 0, dir, 0, 1, 1);
        assert.equal(spot.beam.scaling.x, spot.beam.scaling.z, 'beam cross-section must not depend on azimuth');
        assert.ok(Math.abs(geom.beamLength - geom.centerBeamLength - 0.5) < 1e-6, 'wide rim must reach the floor');
    }

    // 2. Beam aimed down at the bar counter (x = 10.1, z = -10) stops at y = 1.1.
    const barSpot = makeSpot(10.1, 7.3, -10);
    const barHit = club._resolveSpotSurfaceHit(barSpot, down);
    assert.ok(Math.abs(barHit.surfaceIntersection.y - 1.1) < 1e-6, `expected y=1.1 on bar counter, got ${barHit.surfaceIntersection.y}`);
    const barGeom = club._updateSpotBeamGeometry(barSpot, 0, down, 0, 1, 1);
    club._updateSpotLightPool(barSpot, 0, down, 0, barGeom,
        { beamVisible: true, spotColor: new BABYLON.Color3(1, 1, 1), physicsIntensity: 1, master: 1 });
    const clearance = Math.min(barGeom.surfaceIntersection.x - barGeom.surfaceBounds.x0,
        barGeom.surfaceBounds.x1 - barGeom.surfaceIntersection.x,
        barGeom.surfaceIntersection.z - barGeom.surfaceBounds.z0,
        barGeom.surfaceBounds.z1 - barGeom.surfaceIntersection.z);
    assert.ok(barSpot.lightPool.scaling.x <= clearance + 1e-9);
    assert.ok(barSpot.lightPoolGlow.scaling.x * 1.5 <= clearance + 1e-9,
        'the larger glow disc must also fit on the counter');

    // 3. Beam aimed down at the DJ riser (x = 2.5, z = -17) stops at y = 0.5, and at the DJ table (x = 0, z = -18.5) stops at y = 1.42.
    const riserSpot = makeSpot(2.5, 7.3, -17);
    assert.ok(Math.abs(club._resolveSpotSurfaceHit(riserSpot, down).surfaceIntersection.y - 0.5) < 1e-6);
    const tableSpot = makeSpot(0, 7.3, -18.5);
    assert.ok(Math.abs(club._resolveSpotSurfaceHit(tableSpot, down).surfaceIntersection.y - 1.42) < 1e-6);

    // 4. Beam aimed at the back wall stops at ROOM_INTERIOR.z.min (-20), not ROOM_BOUNDS.z.min (-21).
    const backSpot = makeSpot(0, 7.3, -16);
    const backDir = new BABYLON.Vector3(0, -0.2, -1).normalize();
    const backHit = club._resolveSpotSurfaceHit(backSpot, backDir);
    assert.equal(backHit.hitSurface, 'backWall');
    assert.ok(Math.abs(backHit.surfaceIntersection.z - (-20)) < 1e-6, `expected backWall at z=-20, got ${backHit.surfaceIntersection.z}`);
});

test('Gashouder spot beams retain the original 30-degree look and eased movement', () => {
    const BABYLON = require('../js/vendor/babylon.js');
    const { window } = loadClassic('js/club/08-animation-fixtures.js', {
        BABYLON, VRClubAnimationCore: class {}
    });
    window.GASHOUDER_VENUE = { dimensions: { diameter: 53.8, centreHeight: 14.5 } };
    const fixtures = window.VRClubAnimationFixtures.prototype;
    const bounds = { x: { min: -26.4, max: 26.4 }, y: { min: 0, max: 14.5 }, z: { min: -26.4, max: 26.4 } };
    const club = Object.assign(Object.create(fixtures), {
        venueId: 'gashouder',
        roomInterior: bounds,
        _quatIdentity: BABYLON.Quaternion.Identity(),
        _quatFlipX: BABYLON.Quaternion.RotationAxis(BABYLON.Axis.X, Math.PI),
        vecPool: { up: new BABYLON.Vector3(), spotAxis: new BABYLON.Vector3() },
        _resolveSpotSurfaceHit(spot) {
            return {
                centerDistanceToSurface: 30,
                hitSurface: 'curvedWall',
                emissionPoint: new BABYLON.Vector3(0, 10, 0),
                surfaceIntersection: new BABYLON.Vector3(0, 5, -25),
                surfaceBounds: null
            };
        }
    });
    const spot = {
        beamFloorDiameter: 2.6,
        beam: {
            position: new BABYLON.Vector3(),
            scaling: new BABYLON.Vector3(1, 1, 1),
            rotationQuaternion: BABYLON.Quaternion.Identity()
        },
        _beamMidpoint: new BABYLON.Vector3()
    };
    const direction = new BABYLON.Vector3(0, -0.8, -0.6);
    const geometry = club._updateSpotBeamGeometry(spot, 0, direction, 0, 1, 1);
    assert.equal(geometry.surfaceDiameter, 2.6);
    assert.equal(spot.beam.scaling.x, 1);
    assert.equal(spot.beam.scaling.x, spot.beam.scaling.z);

    const movingSpot = {
        yoke: { rotation: { y: 0 } },
        head: { rotation: { x: 0 } }
    };
    const target = new BABYLON.Vector3(1, -1, 0).normalize();
    club._animateMovingHead(movingSpot, target, 1, true);
    assert.ok(Math.abs(movingSpot.yoke.rotation.y) <= 0.75 / 60 + 1e-9,
        'the original limited mode caps pan speed');
    const priorPan = movingSpot.yoke.rotation.y;
    club._animateMovingHead(movingSpot, new BABYLON.Vector3(-1, -1, 0).normalize(), 1, true);
    assert.ok(movingSpot.yoke.rotation.y <= priorPan, 'a direction reversal follows the eased target');
});

test('Unity-ported fog machines face inward into the dance floor, wrap plume beam-scatter and record stream buffering diagnostics', () => {
    const fixturesSource = readFileSync(join(ROOT, 'js/club/05-fixtures.js'), 'utf8');
    assert.match(fixturesSource, /rotY:\s*Math\.PI\s*-\s*0\.3/, 'left fog machine must turn inward toward the dance floor (-Z)');
    assert.match(fixturesSource, /rotY:\s*Math\.PI\s*\+\s*0\.3/, 'right fog machine must turn inward toward the dance floor (-Z)');
    assert.match(fixturesSource, /pos\.z\s*\+\s*0\.15\s*\*\s*Math\.cos\(pos\.rotY\)/, 'nozzle emitter must sit on the dance-floor side of the z=-8 truss');
    assert.match(fixturesSource, /new BABYLON\.Vector3\(centerDir - 0\.18,\s*-0\.75,\s*-0\.70\)/, 'plume direction must shoot into -Z');

    const { VRClubAnimationFinish } = loadClassic('js/club/09-animation-finish.js', { VRClubAnimationFixtures: class {} }).window;
    assert.ok(VRClubAnimationFinish.STROBE_PATTERNS.includes('burst'), 'STROBE_PATTERNS must include burst');
    assert.equal(VRClubAnimationFinish.STROBE_PATTERN_NAMES.burst, 'QUICK BURST');
    const step0 = VRClubAnimationFinish.strobeInterval('burst', 0.65, 1, Math.random, 0);
    const step1 = VRClubAnimationFinish.strobeInterval('burst', 0.65, 1, Math.random, 1);
    const step2 = VRClubAnimationFinish.strobeInterval('burst', 0.65, 1, Math.random, 2);
    assert.ok(step0 <= 0.36 && step1 <= 0.36 && step2 >= 1.2, 'QUICK BURST must fire 3 rapid flashes then pause');

    const { window } = loadClassic('js/club/07-animation-core.js', { BABYLON: makeBabylonStub(), VRClubEffects: class {} });
    const proto = window.VRClubAnimationCore.prototype;
    const vec = (x, y, z) => ({ x, y, z });
    const spot = {
        _photoPos: vec(0, 7, -12), _photoDir: vec(0, -1, 0), _photoIntensity: 40, _photoAngle: 0.5,
        _surfaceHit: { centerDistanceToSurface: 7 }
    };
    let plumeUpdateCalled = false;
    const plumeEmitter = { updateFunction() { plumeUpdateCalled = true; } };
    const club = {
        lightsActive: true,
        masterIntensity: 1,
        spotlights: [spot],
        currentSpotColor: { r: 0, g: 1, b: 1 },
        scene: { getFrameId: () => 1, activeCamera: { globalPosition: vec(0, 1.7, -4) } },
        engine: { getDeltaTime: () => 1000 / 60 },
        fogMachines: [{ emitter: plumeEmitter }],
        _gatherAirBeams: proto._gatherAirBeams,
        _gatherAirLedWall: proto._gatherAirLedWall,
        _sampleAirLedWall: proto._sampleAirLedWall,
        _driftAirParticles: proto._driftAirParticles,
        _lightAirParticles: proto._lightAirParticles
    };
    proto._installAirLighting.call(club);
    assert.equal(plumeEmitter._airLit, true, '_installAirLighting must wrap fog machine plume emitters');
    const inBeam = { position: vec(0, 3, -12), size: 1.5, color: { r: 0.035, g: 0.04, b: 0.055, a: 0.07 } };
    const unlitOutside = { position: vec(8, 3, -12), size: 1.5, color: { r: 0.035, g: 0.04, b: 0.055, a: 0.07 } };
    const plumeStart = { ...inBeam.position };
    for (let frame = 1; frame <= 36; frame++) {
        club.scene.getFrameId = () => frame;
        inBeam.color = { r: 0.035, g: 0.04, b: 0.055, a: 0.07 };
        unlitOutside.color = { r: 0.035, g: 0.04, b: 0.055, a: 0.07 };
        plumeEmitter.updateFunction([inBeam, unlitOutside]);
    }
    assert.equal(plumeUpdateCalled, true);
    assert.ok(Math.hypot(
        inBeam.position.x - plumeStart.x,
        inBeam.position.y - plumeStart.y,
        inBeam.position.z - plumeStart.z
    ) > 0.001, 'the lighting wrapper should apply gradual drift after the normal particle update');
    assert.ok(inBeam.color.a > 0.07 * 1.5, 'plume puff inside a beam must brighten');
    assert.ok(inBeam.color.g > 0.5 && inBeam.color.r < 0.1, 'plume puff inside a beam must take the beam colour');
    assert.ok(unlitOutside.color.a < 0.07 * 0.2 && unlitOutside.color.g < 0.04, 'plume puff outside every light source has no brightness of its own');

    // Multi-colour LED wall: left panels red, centre green, right blue -> smoke puffs at left/centre/right take those distinct colours
    club.lightsActive = false;
    club.ledWallActive = true;
    club.ledCols = 21;
    club.ledRows = 10;
    club.ledPanels = Array.from({ length: 210 }, (_, idx) => {
        const col = idx % 21;
        const ec = col < 7 ? { r: 1, g: 0, b: 0 } : (col < 14 ? { r: 0, g: 1, b: 0 } : { r: 0, g: 0, b: 1 });
        return { material: { emissiveColor: ec } };
    });
    club.scene.getFrameId = () => 2;
    const puffLeft = { position: vec(-9, 4, -17), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    const puffMid = { position: vec(0, 4, -17), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    const puffRight = { position: vec(9, 4, -17), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    plumeEmitter.updateFunction([puffLeft, puffMid, puffRight]);
    assert.ok(puffLeft.color.r > puffLeft.color.g * 3 && puffLeft.color.r > puffLeft.color.b * 3, 'left smoke puff takes left LED wall red');
    assert.ok(puffMid.color.g > puffMid.color.r * 2 && puffMid.color.g > puffMid.color.b * 2, 'centre smoke puff takes centre LED wall green');
    assert.ok(puffRight.color.b > puffRight.color.r * 3 && puffRight.color.b > puffRight.color.g * 3, 'right smoke puff takes right LED wall blue');

    // Laser sheet slice: puff on the scanning sheet plane inside the fan lights up in the diode colour; puff outside lateral fan stays dark
    club.ledWallActive = false;
    club.laserSheetActive = true;
    club.laserSheetSource = { position: vec(-6, 7.55, -16), rotation: vec(0, 0, 0) };
    club._laserColor = () => ({ r: 0, g: 1, b: 0 });
    club._gatherAirSheets = proto._gatherAirSheets;
    club._sampleAirSheets = proto._sampleAirSheets;
    club._sampleAirStrobes = proto._sampleAirStrobes;
    const onSheet = { position: vec(-6, 7.55, -10), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    const outsideFan = { position: vec(6, 7.55, -10), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    for (let frame = 37; frame <= 72; frame++) {
        club.scene.getFrameId = () => frame;
        onSheet.color = { r: 0.03, g: 0.03, b: 0.04, a: 0.15 };
        outsideFan.color = { r: 0.03, g: 0.03, b: 0.04, a: 0.15 };
        plumeEmitter.updateFunction([onSheet, outsideFan]);
    }
    assert.ok(onSheet.color.g > 0.30 && onSheet.color.g < 0.65 && onSheet.color.a > 0.04 && onSheet.color.a < 0.15,
        'puff sliced by laser sheet gets a subtle diode green tint matching the low-alpha laser sheet');
    assert.ok(outsideFan.color.a < 0.03, 'puff outside the laser sheet fan lateral boundary stays dark');
    assert.ok(club._laserSheetSmokeBoost > 1, 'smoke puffs crossing the laser sheet boost the sheet scatter density');

    // Mirror-ball rays through the entrance doorway never float in mid-air at z = -0.27
    const coreWin = loadClassic('js/club/01-core.js').window;
    const venueWin = loadClassic('js/venueDressing.js').window;
    const fxWin = loadClassic('js/club/06-effects.js', {
        ROOM_INTERIOR: coreWin.ROOM_INTERIOR,
        VRClubFixtures: class {}
    }).window;
    fxWin.VenueLayout = venueWin.VenueLayout;
    const fxProto = fxWin.VRClubEffects.prototype;
    const doorHit = {};
    for (let k = 0; k < 280; k++) {
        let lat = 0.5 / 280, w = 0.5;
        for (let idx = k; idx > 0; idx = (idx / 2) | 0) { lat += (idx % 2) * w; w *= 0.5; }
        const dy = Math.max(-0.94, Math.min(0.94, 1 - 2 * lat));
        const r = Math.sqrt(Math.max(0, 1 - dy * dy));
        for (let rot = 0; rot < 6.28; rot += 0.2) {
            const a = k * Math.PI * (3 - Math.sqrt(5)) - rot;
            const dx = Math.cos(a) * r, dz = Math.sin(a) * r;
            if (dz <= 0) continue;
            const tDoor = (-0.27 - (-12)) / dz;
            const fx = dx * tDoor, fy = 6.5 + dy * tDoor;
            if (Math.abs(fx) < 1.86 && fy > 0.02 && fy < 3.24) {
                fxProto._intersectRoomInterior(0, 6.5, -12, dx, dy, dz, doorHit);
                assert.ok(!(Math.abs(doorHit.pz - (-0.27)) < 0.01 && doorHit.nz === -1),
                    `mirror-ball ray through doorway floated in air at (${fx.toFixed(2)}, ${fy.toFixed(2)})`);
            }
        }
    }

    // Corner strobe parabolic flood + forward Mie silver-lining scatter
    club.laserSheetActive = false;
    club.strobesActive = true;
    club.photosensitiveSafeMode = false;
    club.strobes = [
        { flashDuration: 0.032, currentIntensity: 90, mesh: { position: vec(-10, 7.6, -8) } },
        { flashDuration: 0, currentIntensity: 0, mesh: { position: vec(10, 7.6, -8) } }
    ];
    club.scene.getFrameId = () => 4;
    const nearFiringStrobe = { position: vec(-7, 6.2, -9.5), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    const farCornerSmoke = { position: vec(9, 6.2, -16), size: 1.5, color: { r: 0.03, g: 0.03, b: 0.04, a: 0.15 } };
    plumeEmitter.updateFunction([nearFiringStrobe, farCornerSmoke]);
    assert.ok(nearFiringStrobe.color.b > 0.7 && nearFiringStrobe.color.b >= nearFiringStrobe.color.r, 'strobe-lit smoke flashes cool xenon white');
    assert.ok(nearFiringStrobe.color.a > farCornerSmoke.color.a * 2.5, 'firing corner strobe lights nearby smoke far more than the opposite corner');

    const uiWindow = loadClassic('js/club/10-ui.js', {
        VRClubAnimationFinish: class {},
        setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1,
        log: { warn() {}, info() {}, error() {} }
    }).window;
    const listeners = {};
    const diagnostics = [];
    const audio = {
        paused: false, currentTime: 0, error: { code: 3 },
        addEventListener(type, fn) { listeners[type] = fn; }
    };
    const uiClub = Object.create(uiWindow.VRClubUI.prototype);
    uiClub.recordDiagnostic = (cat, msg) => diagnostics.push(`${cat}:${msg}`);
    uiClub._recoverAudioStream = () => {};
    uiClub._watchAudioStream(audio);
    listeners.waiting();
    listeners.waiting();
    assert.equal(diagnostics.filter(d => d.includes('waiting for data')).length, 1, 'duplicate waiting events must be coalesced');
    listeners.playing();
    assert.ok(diagnostics.some(d => d.includes('resumed after buffering')));
    listeners.error();
    assert.ok(diagnostics.some(d => d.includes('error code 3')));
});
