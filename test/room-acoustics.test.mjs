// Room acoustics: the pure maths (js/roomAcoustics.js) and its wiring into the club's audio graph
// (js/club/11-audio.js) and remote voices (js/avatarManager.js). Web Audio is faked with a recording graph, so these
// prove routing, delays, gating and numbers, not how any of it sounds on a headset.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function load(files, globals = {}) {
    const window = {};
    const context = vm.createContext({
        window, console, Math, Number, Object, Array, Set, Map, Promise, Float32Array, Uint8Array, performance,
        localStorage: { getItem: () => null, setItem() {} },
        log: { info() {}, warn() {}, error() {} },
        BABYLON: {},
        ...globals
    });
    window.window = window;
    window.location = { href: 'https://vrclub.example/', protocol: 'https:' };
    for (const file of files) vm.runInContext(source(file), context, { filename: file });
    return { window, context };
}

const RA = load(['js/roomAcoustics.js']).window.RoomAcoustics;
const rms = (data, from, to) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += data[i] * data[i];
    return Math.sqrt(sum / Math.max(1, to - from));
};

test('impulse responses are deterministic, finite, venue specific and decay faster at the top end', () => {
    const rate = 24000;
    for (const venue of ['nocturne', 'gashouder']) {
        const profile = RA.roomProfile(venue);
        const length = Math.floor(rate * profile.lengthSeconds);
        const a = new Float32Array(length), b = new Float32Array(length);
        RA.fillImpulseResponse(a, rate, profile, 0);
        RA.fillImpulseResponse(b, rate, profile, 0);
        assert.deepEqual(a, b, `${venue} impulse response is the same every session`);
        assert.ok(a.every(Number.isFinite));
        assert.ok(a[length - 1] === 0, 'fades to silence');
        const other = new Float32Array(length);
        RA.fillImpulseResponse(other, rate, profile, 1);
        assert.notDeepEqual(a, other, 'the two ears are decorrelated');

        // First-difference energy is a high-pass proxy; the running mean is a low-pass one.
        const high = new Float32Array(length), low = new Float32Array(length);
        let mean = 0;
        for (let i = 1; i < length; i++) {
            high[i] = a[i] - a[i - 1];
            mean += (a[i] - mean) * 0.03;
            low[i] = mean;
        }
        const early = [Math.floor(rate * 0.2), Math.floor(rate * 0.5)];
        const late = [Math.floor(rate * 1.2), Math.floor(rate * 1.5)];
        const highRatio = rms(high, ...late) / rms(high, ...early);
        const lowRatio = rms(low, ...late) / rms(low, ...early);
        assert.ok(highRatio < lowRatio, `${venue}: the top end dies first (${highRatio.toFixed(3)} < ${lowRatio.toFixed(3)})`);
    }
    assert.ok(RA.roomProfile('gashouder').lengthSeconds > RA.roomProfile('nocturne').lengthSeconds,
        'the big hall rings longer than the warehouse');
    assert.ok(RA.roomProfile('gashouder').lengthSeconds <= 3, 'convolver cost is bounded');
});

test('early reflections mirror the PA across each surface and arrive after the direct sound', () => {
    const source = { x: 0, y: 7.1, z: -16 };
    const interior = { x: { min: -12.25, max: 12.25 }, y: { min: 0, max: 9.85 }, z: { min: -20, max: -0.25 } };
    const plan = RA.earlyReflectionPlan('nocturne', interior, source);
    assert.deepEqual([...plan.map(p => p.name)], ['wallLeft', 'wallRight', 'ceiling', 'wallFront']);
    const byName = Object.fromEntries(plan.map(p => [p.name, p]));
    assert.equal(byName.wallLeft.x, -24.5);
    assert.equal(byName.wallRight.x, 24.5);
    assert.ok(Math.abs(byName.ceiling.y - 12.6) < 1e-9);
    assert.equal(byName.wallFront.z, 15.5);
    for (const p of plan) {
        assert.ok(p.reflect > 0 && p.reflect < 1);
        for (const listener of [{ x: 0, y: 1.7, z: -8 }, { x: -9, y: 1.7, z: -3 }, { x: 5, y: 3, z: -18 }]) {
            const delay = RA.reflectionDelay(listener, p, source);
            assert.ok(delay >= 0 && delay < 0.3, `${p.name} delay ${delay} fits the 0.3 s delay line`);
        }
    }
    // A listener standing on the line between PA and wall hears the reflection exactly 2 * gap / c late.
    const onAxis = RA.reflectionDelay({ x: -6, y: 7.1, z: -16 }, byName.wallLeft, source);
    assert.ok(Math.abs(onAxis - (2 * 6.25) / RA.SPEED_OF_SOUND) < 1e-9);

    const hall = { x: { min: -26.4, max: 26.4 }, y: { min: 0, max: 14.5 }, z: { min: -26.4, max: 26.4 } };
    const gash = RA.earlyReflectionPlan('gashouder', hall, { x: 0, y: 10.6, z: -11.85 });
    assert.deepEqual([...gash.map(p => p.name)], ['wallLeft', 'wallRight', 'wallRear', 'roof']);
    for (const p of gash) assert.ok(RA.reflectionDelay({ x: 20, y: 1.7, z: 20 }, p, { x: 0, y: 10.6, z: -11.85 }) < 0.3);
    assert.equal(RA.earlyReflectionPlan('nocturne', null, source).length, 0);
});

test('propagation delays are relative to the nearest stack and slew at no more than 2 % of real time', () => {
    const stacks = [{ x: -10, y: 10, z: -12 }, { x: 10, y: 10, z: -12 }, { x: -10, y: 10, z: 12 }, { x: 10, y: 10, z: 12 }];
    const out = [0, 0, 0, 0];
    RA.relativeDelays({ x: -9, y: 1.7, z: 10 }, stacks, out);
    assert.equal(Math.min(...out), 0, 'the nearest stack is never delayed');
    assert.equal(out[2], 0);
    assert.ok(out[0] > out[1] * 0 && out[0] > 0.04, 'the far front stack arrives well after the near rear one');
    RA.relativeDelays({ x: 0, y: 1.7, z: 0 }, stacks, out);
    assert.ok(out.every(value => Math.abs(value - out[0]) < 1e-9), 'symmetric listener hears every stack together');

    let current = 0;
    const target = 0.2;
    for (let frame = 0; frame < 60; frame++) {
        const next = RA.approachDelay(current, target, 1 / 60, 0.02);
        assert.ok(next - current <= 0.02 / 60 + 1e-12, 'never faster than 2 % of real time');
        current = next;
    }
    assert.ok(Math.abs(current - 0.02) < 1e-9, 'one second moves it by 20 ms');
    assert.equal(RA.approachDelay(0.1, 0.1, 1 / 60, 0.02), 0.1);
    assert.equal(RA.approachDelay(0.1, 0.0999, 1 / 60, 0.02), 0.0999, 'small corrections land exactly');
});

test('voices are dulled and quietened through walls, lose top end with distance and gain reverb only indoors', () => {
    const room = { enclosure: 1, exterior: 0, cover: 0 };
    const listener = { x: 0, y: 1.7, z: -10, ...room };
    const out = {};
    const near = { ...RA.voiceAcoustics(listener, { x: 1, y: 1.7, z: -10, ...room }, out) };
    const far = { ...RA.voiceAcoustics(listener, { x: 12, y: 1.7, z: -20, ...room }, out) };
    assert.equal(near.occlusion, 0);
    assert.equal(near.level, 1);
    assert.ok(far.cutoff < near.cutoff, 'distance removes top end');
    assert.ok(far.wet > near.wet, 'a distant talker is more reverberant');
    assert.ok(far.wet <= 0.2 && near.wet >= 0.04, 'reverb send stays bounded');

    const street = { ...RA.voiceAcoustics(listener, { x: 2, y: 1.7, z: 14, enclosure: 0, exterior: 1, cover: 0 }, out) };
    assert.equal(street.occlusion, 1);
    assert.ok(street.cutoff <= 650 && street.level < 0.5, 'a voice across the whole building is dull and quiet');
    const stair = { ...RA.voiceAcoustics(listener, { x: 0, y: 1.7, z: 3, enclosure: 0.5, exterior: 0, cover: 0 }, out) };
    assert.ok(stair.occlusion === 0.5 && stair.cutoff < near.cutoff && stair.cutoff > street.cutoff);
    const outdoors = RA.voiceAcoustics({ x: 0, y: 1.7, z: 14, enclosure: 0, exterior: 1, cover: 0 },
        { x: 3, y: 1.7, z: 14, enclosure: 0, exterior: 1, cover: 0 }, out);
    assert.equal(outdoors.wet, 0, 'no room reverb out on the street');
    assert.equal(outdoors.occlusion, 0, 'two people on the street hear each other normally');
    const restroom = { ...RA.voiceAcoustics(listener, { x: -14, y: 1.7, z: -4, enclosure: 1, exterior: 0, cover: 1 }, out) };
    assert.ok(restroom.occlusion > 0 && restroom.level < 1, 'a cubicle is a partial barrier');
});

test('foley is finite, deterministic and peak normalised', () => {
    for (const kind of ['dance', 'step']) {
        const a = new Float32Array(2000), b = new Float32Array(2000);
        RA.fillFoley(a, 12000, kind, 7);
        RA.fillFoley(b, 12000, kind, 7);
        assert.deepEqual(a, b);
        assert.ok(a.every(Number.isFinite));
        assert.ok(Math.abs(Math.max(...a.map(Math.abs)) - 1) < 1e-6);
        assert.ok(a[a.length - 1] === 0);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// Graph wiring
// ---------------------------------------------------------------------------------------------------------------------

function createGraph(venueId, storage) {
    const edges = [];
    const sources = [];
    class Param {
        constructor(value = 0) { this.value = value; }
        setTargetAtTime(value) { this.value = value; }
        setValueAtTime(value) { this.value = value; }
        cancelScheduledValues() {}
        linearRampToValueAtTime(value) { this.value = value; }
        exponentialRampToValueAtTime(value) { this.value = value; }
    }
    class Node {
        constructor(kind) { this.kind = kind; }
        connect(target) { edges.push([this, target]); return target; }
        disconnect(target) {
            let found = false;
            for (let i = edges.length - 1; i >= 0; i--) {
                if (edges[i][0] === this && (target === undefined || edges[i][1] === target)) { edges.splice(i, 1); found = true; }
            }
            if (target !== undefined && !found) throw new Error('InvalidAccessError');
        }
    }
    class FakeAudioContext {
        constructor() {
            this.state = 'running';
            this.sampleRate = 8000;
            this.currentTime = 1;
            this.destination = new Node('destination');
            this.listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ',
                'upX', 'upY', 'upZ'].map(key => [key, new Param()]));
        }
        createAnalyser() { return Object.assign(new Node('analyser'), { fftSize: 256, frequencyBinCount: 128, getByteTimeDomainData() {} }); }
        createBiquadFilter() { return Object.assign(new Node('biquad'), { type: '', frequency: new Param(350), Q: new Param(1), detune: new Param(0) }); }
        createGain() { return Object.assign(new Node('gain'), { gain: new Param(1) }); }
        createDelay(max) { return Object.assign(new Node('delay'), { maxDelayTime: max, delayTime: new Param(0) }); }
        createConvolver() { return Object.assign(new Node('convolver'), { buffer: null }); }
        createWaveShaper() { return Object.assign(new Node('waveShaper'), { curve: null }); }
        createDynamicsCompressor() {
            const node = new Node('compressor');
            for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[key] = new Param();
            return node;
        }
        createPanner() {
            const node = new Node('panner');
            for (const key of ['positionX', 'positionY', 'positionZ', 'orientationX', 'orientationY', 'orientationZ']) node[key] = new Param();
            return node;
        }
        createBuffer(channels, length) {
            const data = Array.from({ length: channels }, () => new Float32Array(length));
            return { numberOfChannels: channels, length, getChannelData: channel => data[channel] };
        }
        createBufferSource() {
            const node = Object.assign(new Node('bufferSource'), { playbackRate: new Param(1), started: false });
            node.start = () => { node.started = true; sources.push(node); };
            node.stop = () => {};
            return node;
        }
        createMediaElementSource() { return new Node('mediaSource'); }
        createMediaStreamSource() { return new Node('streamSource'); }
        resume() { return Promise.resolve(); }
    }

    const gashouder = venueId === 'gashouder';
    const { window, context } = load(['js/audioUtils.js', 'js/roomAcoustics.js', 'js/cityDistrict.js', 'js/venueDressing.js'], {
        CLUB_POSITIONS: { paSpeakers: { left: { x: -6, y: 7.1, z: -16 }, right: { x: 6, y: 7.1, z: -16 } }, danceFloor: { x: 0, y: 0, z: -12 } },
        ...(storage ? { localStorage: storage } : {})
    });
    vm.runInContext('class VRClubUI {}', context);
    window.AudioContext = FakeAudioContext;
    if (gashouder) {
        window.GASHOUDER_VENUE = {
            rig: { centreY: 10.6 },
            stage: { x: 0, z: -19.5, width: 18, depth: 9, height: 1.8, consoleZ: -19.2 }
        };
    }
    vm.runInContext(`${source('js/club/11-audio.js')}\nwindow.VRClubAudio = VRClubAudio;`, context, { filename: 'js/club/11-audio.js' });
    const camera = { globalPosition: { x: 0, y: 1.65, z: -12 }, getForwardRay: () => ({ direction: { x: 0, y: 0, z: -1 } }) };
    const interior = gashouder
        ? { x: { min: -26.4, max: 26.4 }, y: { min: 0, max: 14.5 }, z: { min: -26.4, max: 26.4 } }
        : { x: { min: -12.25, max: 12.25 }, y: { min: 0, max: 9.85 }, z: { min: -20, max: -0.25 } };
    const club = Object.assign(Object.create(window.VRClubAudio.prototype), {
        venueId, scene: { activeCamera: camera }, roomInterior: interior, crowdAmbienceLevel: 1,
        audioElement: {}, _audioFrameData: { average: 0 },
        _createDJEffects() {}, _listenerUp: () => ({ x: 0, y: 1, z: 0 })
    });
    club._ensureAudioContext();
    club._connectAudioSourceOnce();
    const downstream = from => {
        const seen = new Set([from]);
        const queue = [from];
        while (queue.length) {
            const node = queue.shift();
            for (const [a, b] of edges) if (a === node && !seen.has(b)) { seen.add(b); queue.push(b); }
        }
        return seen;
    };
    const connected = (a, b) => edges.some(([x, y]) => x === a && y === b);
    const stepTo = (x, y, z, seconds = 1 / 60) => {
        camera.globalPosition = { x, y, z };
        club.audioContext.currentTime += seconds;
        club.updateSpatialAudioListener();
    };
    return { club, window, edges, sources, downstream, connected, stepTo, FakeAudioContext };
}

test('every music mode reaches final peak protection only after ducking and master gain', () => {
    for (const venue of ['nocturne', 'gashouder']) {
        const g = createGraph(venue);
        const { club } = g;
        for (const mode of ['realistic', 'comfortable', 'stream']) {
            club.setSoundMode(mode, { persist: false, notify: false });
            for (const input of [club.spatialInput, club.streamInput, club.voiceDuckGain]) {
                assert.ok(g.downstream(input).has(club.audioPeakLimiter), `${venue}/${mode}: unprotected music`);
            }
            assert.deepEqual(g.edges.filter(([from]) => from === club.audioMasterGain).map(([, to]) => to),
                [club.audioPeakLimiter], 'the master has exactly one route, into protection');
            assert.ok(g.connected(club.audioPeakLimiter, club.audioOutputGain));
            assert.ok(g.connected(club.audioOutputGain, club.audioContext.destination));
            assert.equal(g.downstream(club.audioPeakLimiter).has(club.audioAnalyser), false,
                'output compression must not change musical detection');
        }
    }
});

test('NOCTURNE: PA stacks pass through propagation delays, reflections are spatialised and everything reaches the output', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    assert.equal(club._paStackDelays.length, 2);
    assert.ok(g.connected(club.airAbsorptionFilter, club._paStackDelayNode('left')));
    assert.ok(g.connected(club._paStackDelayNode('left'), club.pannerLeft));
    assert.equal(g.connected(club.airAbsorptionFilter, club.pannerLeft), false, 'no bypass around the delay');

    assert.deepEqual([...club._earlyReflections.map(r => r.name)], ['wallLeft', 'wallRight', 'ceiling', 'wallFront']);
    assert.ok(g.connected(club.airAbsorptionFilter, club.erFilter));
    for (const r of club._earlyReflections) {
        assert.ok(g.connected(club.erFilter, r.delay));
    }
    const destination = club.audioContext.destination;
    const reach = g.downstream([...g.edges].find(([a]) => a.kind === 'mediaSource')[0]);
    assert.ok(reach.has(destination), 'music still reaches the output');
    for (const r of club._earlyReflections) {
        const panner = [...g.edges].find(([a, b]) => a === r.gain && b.kind === 'panner')[1];
        assert.equal(panner.panningModel, 'HRTF');
        assert.ok(g.downstream(panner).has(destination), `${r.name} reaches the output`);
    }
    assert.equal(club.roomConvolver.buffer.length, Math.floor(8000 * RA.roomProfile('nocturne').lengthSeconds));
    assert.ok(g.connected(club.voiceReverbSend, club.roomConvolver), 'voices can feed the room reverb');
});

test('NOCTURNE: delays follow the listener without jumping, the room fades to nothing outdoors, and Balanced drops reflections', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    g.stepTo(0, 1.65, -12);
    const near = club._paStackDelays.map(s => s.node.delayTime.value);
    assert.ok(Math.abs(near[0] - near[1]) < 1e-9, 'centre line: both stacks arrive together');
    g.stepTo(-5.5, 1.65, -12);
    const stepped = club._paStackDelays.map(s => s.node.delayTime.value);
    assert.equal(Math.min(...stepped) <= 0.02 / 60 + 1e-9, true, 'delays only glide');
    const left = club._paStackDelays[0].node.delayTime.value, right = club._paStackDelays[1].node.delayTime.value;
    assert.ok(left < right, 'the listener under the left stack hears the right one later');

    const before = club._earlyReflections.map(r => r.gain.gain.value);
    assert.ok(before.every(value => value > 0), 'reflections are audible on the floor');
    g.stepTo(0, 1.65, 12);
    assert.ok(club._earlyReflections.every(r => r.gain.gain.value === 0), 'no room reflections on the street');

    club.graphicsTier = 'balanced';
    g.stepTo(0, 1.65, -12);
    assert.equal(g.connected(club.airAbsorptionFilter, club.erFilter), false, 'Balanced does not feed the extra HRTF voices');
    assert.ok(club._earlyReflections.every(r => r.gain.gain.value === 0));
    club.graphicsTier = 'ultra';
    g.stepTo(0, 1.65, -12);
    assert.ok(g.connected(club.airAbsorptionFilter, club.erFilter));
});

test('NOCTURNE: delay changes are slew limited after a teleport', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    g.stepTo(-5.5, 1.65, -12);
    const start = club._paStackDelays[1].node.delayTime.value;
    g.stepTo(5.5, 1.65, -12);
    const after = club._paStackDelays[1].node.delayTime.value;
    assert.ok(Math.abs(after - start) <= 0.02 / 60 + 1e-9, `one frame moved the delay ${Math.abs(after - start)} s`);
});

test('the DJ monitors stop being fed after 1.5 s of silence and resume near the booth', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    g.stepTo(0, 1.65, -12, 0.5);
    assert.ok(g.connected(club.paMonoInput, club.monitorPannerLeft), 'still fed during the first moments');
    g.stepTo(0, 1.65, -12, 1.0);
    g.stepTo(0, 1.65, -12, 1.0);
    assert.equal(g.connected(club.paMonoInput, club.monitorPannerLeft), false);
    assert.equal(g.connected(club.paMonoInput, club.monitorPannerRight), false);
    assert.ok(g.connected(club.paMonoInput, club.airAbsorptionFilter), 'the PA feed is untouched');
    g.stepTo(0, 1.65, -18.9, 0.05);
    assert.ok(g.connected(club.paMonoInput, club.monitorPannerLeft) && g.connected(club.paMonoInput, club.monitorPannerRight));
    g.stepTo(0, 1.65, -18.9, 0.05);
    assert.equal(g.edges.filter(([a, b]) => a === club.paMonoInput && b === club.monitorPannerLeft).length, 1, 'no duplicate edges');
});

test('Gashouder: stacks and reflections use the hall, the tail is its own and the stage deck covers the listener beneath it', () => {
    const g = createGraph('gashouder');
    const { club } = g;
    assert.equal(club._paStackDelays.length, 4);
    assert.deepEqual([...club._earlyReflections.map(r => r.name)], ['wallLeft', 'wallRight', 'wallRear', 'roof']);
    assert.equal(club.roomConvolver.buffer.length, Math.floor(8000 * RA.roomProfile('gashouder').lengthSeconds));
    g.stepTo(0, 1.65, 18);
    const [frontLeft, , rearLeft] = club._paStackDelays.map(s => s.node.delayTime.value);
    assert.equal(rearLeft, 0, 'the rear stacks are nearest at the back of the hall');
    assert.ok(Math.abs(frontLeft - 0.0524) < 0.002, `front arrives ${(frontLeft * 1000).toFixed(1)} ms after the rear stack`);

    g.stepTo(0, 1.65, -14);
    const open = club.occlusionFilter.frequency.value;
    assert.ok(open > 18000, 'in front of the stage the air is open');
    g.stepTo(0, 1.65, -19.5);
    const covered = club.occlusionFilter.frequency.value;
    assert.ok(covered > 1500 && covered < 4000, `under the open-fronted deck the top end closes partly (${Math.round(covered)} Hz)`);
    g.stepTo(0, 3.45, -19.5);
    assert.ok(club.occlusionFilter.frequency.value > 18000, 'on the deck there is nothing above the listener');
});

test('footfalls: only on a present kick, at most two a beat, near the listener, and silent when Ambience is off', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    const dancer = (x, z) => ({ dance: {}, root: { position: { x, y: 0, z }, isEnabled: () => true } });
    club.vjDirector = { beatNumber: 1 };
    club.npcAvatars = [dancer(1, -11), dancer(-2, -13), dancer(3, -12), dancer(40, -12)];
    club._crowdBeatPresent = true;
    g.stepTo(0, 1.65, -12);
    const started = () => g.sources.filter(s => s.buffer && s.buffer.length === 1280).length;
    assert.equal(started(), 0, 'nothing until a new beat arrives');
    club.vjDirector.beatNumber = 2;
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 2, 'two dancers step on the beat');
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 2, 'not again within the same beat');
    club.vjDirector.beatNumber = 3;
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 4);
    assert.ok(club._foley.bus.gain.value > 0);

    club._crowdBeatPresent = false;
    club.vjDirector.beatNumber = 4;
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 4, 'no kick, no thumps');
    club._crowdBeatPresent = true;
    club.crowdAmbienceLevel = 0;
    club.vjDirector.beatNumber = 5;
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 4, 'Ambience at zero silences them');
    club.crowdAmbienceLevel = 1;
    club.npcAvatars = [dancer(40, -12)];
    club.vjDirector.beatNumber = 6;
    g.stepTo(0, 1.65, -12);
    assert.equal(started(), 4, 'dancers out of earshot are not synthesised');

    assert.equal(club.playFoley('step', 0, 0, 14.5), false, 'a step on the street is not heard in the room');
    assert.equal(club.playFoley('step', 1, 0, -11), true);
});

test('the crowd bed follows the dancers and scales with how many there are', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    club._startCrowdAmbience();
    const bedLevel = () => club.crowdAmbienceGain.gain.value;
    const dancers = (n, x, z) => Array.from({ length: n }, () => ({ dance: {}, root: { position: { x, y: 0, z }, isEnabled: () => true } }));
    club.npcAvatars = dancers(14, 4, -10);
    g.stepTo(0, 1.65, -12, 1);
    assert.ok(Math.abs(club.crowdAmbiencePanner.positionX.value - -4) < 1e-9, 'panner sits at the (mirrored) centroid of the dancers');
    assert.ok(Math.abs(club.crowdAmbiencePanner.positionZ.value - -10) < 1e-9);
    g.stepTo(0, 1.65, -12, 1);
    const full = bedLevel();
    club.npcAvatars = dancers(2, 4, -10);
    g.stepTo(0, 1.65, -12, 1);
    g.stepTo(0, 1.65, -12, 1);
    assert.ok(bedLevel() < full, 'a near-empty floor murmurs less');
    club.npcAvatars = [];
    g.stepTo(0, 1.65, -12, 1);
    g.stepTo(0, 1.65, -12, 1);
    assert.ok(bedLevel() < full * 0.6, 'with nobody dancing the bed halves');
});

// ---------------------------------------------------------------------------------------------------------------------
// Remote voices
// ---------------------------------------------------------------------------------------------------------------------

test('remote voices pass through the room: mute silences reverb too, walls dull them, and talkers face where they look', () => {
    const g = createGraph('nocturne');
    const { club } = g;
    g.stepTo(0, 1.65, -12);
    const { window } = load(['js/audioUtils.js', 'js/avatarManager.js'], { VRClubAudio: undefined });
    const AvatarManager = window.AvatarManager;
    const peer = { muted: false, audio: null, root: { rotation: { y: Math.PI / 2 } }, speaking: false };
    const manager = Object.create(AvatarManager.prototype);
    Object.assign(manager, { club, remotes: new Map([['p', peer]]), muteAll: false, detachVoice() {} });
    manager.attachVoice('p', {});
    const voice = peer.audio;
    assert.ok(voice.filter && voice.shape && voice.wet);
    assert.ok(g.connected(voice.source, voice.gain) && g.connected(voice.gain, voice.panner));
    assert.ok(g.connected(voice.gain, voice.wet), 'the reverb send sits behind the mute gain');
    assert.ok(g.connected(voice.wet, club.voiceReverbSend));
    assert.ok(g.connected(voice.panner, voice.filter) && g.connected(voice.filter, voice.shape));
    assert.ok(g.connected(voice.shape, club.audioContext.destination));
    assert.equal(voice.panner.coneOuterGain, 0.55);
    assert.equal(voice.panner.panningModel, 'HRTF');

    manager._updateVoiceAcoustics(peer, 1, 1.7, -10);
    assert.ok(voice.filter.frequency.value > 12000 && voice.shape.gain.value === 1, 'a neighbour on the floor is clear');
    assert.ok(voice.wet.gain.value > 0);
    assert.ok(Math.abs(voice.panner.orientationX.value - -1) < 1e-9, 'yaw 90 degrees faces +x in Babylon, mirrored for Web Audio');
    assert.ok(Math.abs(voice.panner.orientationZ.value) < 1e-9);

    manager._updateVoiceAcoustics(peer, 2, 1.7, 14);
    assert.ok(voice.filter.frequency.value <= 650 && voice.shape.gain.value < 0.5, 'a talker out on the street is behind the building');
    assert.equal(voice.wet.gain.value, 0, 'and the listener hears no room reverb of theirs');

    manager.detachVoice = AvatarManager.prototype.detachVoice;
    manager.detachVoice('p');
    assert.equal(peer.audio, null);
    assert.equal(g.edges.some(([a]) => a === voice.wet || a === voice.filter || a === voice.shape), false, 'every node is disconnected');
});

test('remote voices keep the original chain where the room is unavailable', () => {
    const g = createGraph('nocturne');
    const club = g.club;
    club.voiceReverbSend = null;
    const { window } = load(['js/audioUtils.js', 'js/avatarManager.js']);
    const peer = { muted: true, audio: null, root: { rotation: { y: 0 } }, speaking: false };
    const manager = Object.create(window.AvatarManager.prototype);
    Object.assign(manager, { club, remotes: new Map([['p', peer]]), muteAll: false, detachVoice() {} });
    manager.attachVoice('p', {});
    assert.ok(g.connected(peer.audio.source, peer.audio.panner) && g.connected(peer.audio.panner, peer.audio.gain));
    assert.equal(peer.audio.gain.gain.value, 0, 'muted at attach');
    assert.equal(peer.audio.filter, null);
});

test('walking guests footstep at a cadence that follows their speed, and not when seated or still', () => {
    const { window } = load(['js/audioUtils.js', 'js/avatarManager.js']);
    const calls = [];
    const manager = Object.create(window.AvatarManager.prototype);
    manager.club = { playFoley: (...args) => calls.push(args) };
    const peer = { speed: 1.4, seated: false, hidden: false, hasState: true, root: { position: { x: 1, y: 0, z: 2 } } };
    for (let frame = 0; frame < 120; frame++) manager._updateFootsteps(peer, 1 / 60);
    assert.ok(calls.length >= 3 && calls.length <= 4, `${calls.length} steps in two seconds of strolling`);
    assert.deepEqual(calls[0].slice(0, 2), ['step', 1]);
    calls.length = 0;
    peer.speed = 3.2;
    for (let frame = 0; frame < 60; frame++) manager._updateFootsteps(peer, 1 / 60);
    assert.ok(calls.length >= 3, 'running steps faster');
    calls.length = 0;
    for (const change of [{ seated: true }, { hidden: true }, { speed: 0.3 }]) {
        Object.assign(peer, { speed: 1.4, seated: false, hidden: false }, change);
        for (let frame = 0; frame < 120; frame++) manager._updateFootsteps(peer, 1 / 60);
    }
    assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Sound modes: Realistic (the room), Comfortable (the room without its delays and echoes), Audio stream (no room)
// ---------------------------------------------------------------------------------------------------------------------

test('sound modes: Realistic is the default; Comfortable lines the stacks up and drops the echoes; Audio stream bypasses the room', () => {
    const values = new Map();
    let writeFails = false;
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) { if (writeFails) throw new Error('denied'); values.set(key, value); },
        removeItem(key) { if (writeFails) throw new Error('denied'); values.delete(key); }
    };
    const g = createGraph('gashouder', storage);
    const { club } = g;
    const toasts = [];
    club.showErrorMessage = message => toasts.push(message);
    const seen = [];
    const stop = club.onSoundModeChange(mode => seen.push(mode));
    const settle = (x = 0, z = 18) => { for (let i = 0; i < 60; i++) g.stepTo(x, 1.65, z, 0.25); };
    const delays = () => club._paStackDelays.map(s => s.node.delayTime.value);

    assert.equal(club.getSoundMode(), 'realistic', 'nothing saved means Realistic');
    assert.equal(club.spatialInput.gain.value, 1);
    assert.equal(club.streamInput.gain.value, 0);
    assert.ok(g.connected(club.spatialInput, club.paMonoInput));
    settle();
    const realistic = {
        delays: delays(), align: club._rearAlign.node.delayTime.value, tap: club.roomDelayGain.gain.value,
        wet: club.reverbSend.gain.value, reflections: club._earlyReflections.map(r => r.gain.gain.value), master: club.audioMasterGain.gain.value
    };
    assert.ok(Math.max(...realistic.delays) > 0.04, 'the stacks arrive at different times in the room');
    assert.ok(Math.abs(realistic.align - 0.028) < 1e-9);
    assert.ok(realistic.reflections.every(value => value > 0) && realistic.tap > 0 && realistic.wet > 0);

    assert.equal(club.setSoundMode('nonsense'), 'realistic', 'an unknown mode changes nothing');
    assert.equal(club.setSoundMode('comfortable'), 'comfortable');
    assert.equal(values.get('vrclub.soundMode'), 'comfortable');
    assert.match(toasts.at(-1), /comfortable/i);
    settle();
    assert.ok(delays().every(value => Math.abs(value) < 1e-9), 'every stack arrives together');
    assert.ok(Math.abs(club._rearAlign.node.delayTime.value) < 1e-9, 'the rear stacks lose their fixed 28 ms');
    assert.ok(club._earlyReflections.every(r => r.gain.gain.value === 0) && club.roomDelayGain.gain.value === 0,
        'no reflections and no mono echo tap');
    assert.equal(g.connected(club.airAbsorptionFilter, club.erFilter), false);
    assert.ok(Math.abs(club.reverbSend.gain.value - realistic.wet * 0.5) < 1e-9, 'the tail is halved');
    assert.equal(club.spatialInput.gain.value, 1, 'direction, distance and occlusion stay');
    assert.equal(club.streamInput.gain.value, 0);
    assert.ok(Math.abs(club.audioMasterGain.gain.value - realistic.master) < 1e-9, 'level behaviour is the room\'s');

    assert.equal(club.setSoundMode('stream'), 'stream');
    settle();
    assert.equal(club.spatialInput.gain.value, 0);
    assert.equal(club.streamInput.gain.value, 1);
    assert.equal(club.audioMasterGain.gain.value, 1, 'a flat level wherever the listener stands');
    const source = [...g.edges].find(([a]) => a.kind === 'mediaSource')[0];
    assert.ok(g.connected(source, club.streamInput) && g.connected(source, club.spatialInput));
    const reach = g.downstream(club.streamInput);
    assert.ok(reach.has(club.voiceDuckGain) && reach.has(club.audioMasterGain) && reach.has(club.audioContext.destination),
        'the stream still honours voice ducking and the master level');
    assert.ok(reach.has(club.audioPeakLimiter) && reach.has(club.audioOutputGain),
        'even the direct stream retains final peak protection');
    assert.equal(g.connected(club.audioMasterGain, club.audioContext.destination), false,
        'post-compressor master gain cannot bypass peak protection');
    for (const bypassed of [club.audioCompressor, club.pannerLeft, club.pannerRight, club.pannerRearLeft, club.roomConvolver,
        club.occlusionFilter, club.airAbsorptionFilter, club.paMonoInput]) {
        assert.equal(reach.has(bypassed), false, 'the stream skips the compressor, panners, reverb and filters');
    }

    club.setSoundMode('realistic');
    assert.equal(values.has('vrclub.soundMode'), false, 'Realistic is stored as nothing');
    settle();
    assert.deepEqual([...delays()].map(v => Number(v.toFixed(6))), [...realistic.delays].map(v => Number(v.toFixed(6))), 'the room comes back');
    assert.ok(Math.abs(club._rearAlign.node.delayTime.value - 0.028) < 1e-9);
    assert.ok(g.connected(club.airAbsorptionFilter, club.erFilter));
    assert.ok(Math.abs(club.reverbSend.gain.value - realistic.wet) < 1e-9);
    assert.deepEqual([...seen], ['comfortable', 'stream', 'realistic'], 'listeners hear every change');

    writeFails = true;
    club.setSoundMode('stream');
    assert.equal(club.getSoundMode(), 'stream', 'still applied for this session');
    assert.match(toasts.join(' '), /this session only/);
    stop();
    const before = seen.length;
    club.setSoundMode('comfortable');
    assert.equal(seen.length, before, 'a removed listener stays quiet');
});

test('sound modes: the saved mode is read on startup, ignored when invalid, and Comfortable also works in NOCTURNE', () => {
    const saved = new Map([['vrclub.soundMode', 'stream']]);
    const g = createGraph('nocturne', { getItem: key => saved.get(key) ?? null, setItem() {}, removeItem() {} });
    assert.equal(g.club.getSoundMode(), 'stream');
    assert.equal(g.club.streamInput.gain.value, 1, 'the graph starts in the saved mode without a fade');
    assert.equal(g.club.spatialInput.gain.value, 0);
    saved.set('vrclub.soundMode', 'surround');
    assert.equal(createGraph('nocturne', { getItem: key => saved.get(key) ?? null, setItem() {}, removeItem() {} }).club.getSoundMode(), 'realistic');

    const n = createGraph('nocturne');
    n.club.setSoundMode('comfortable');
    for (let i = 0; i < 40; i++) n.stepTo(-5.5, 1.65, -12, 0.25);
    assert.ok(n.club._paStackDelays.every(s => Math.abs(s.node.delayTime.value) < 1e-9), 'both NOCTURNE stacks arrive together off-centre');
    assert.equal(n.club._rearAlign, null, 'NOCTURNE has no rear stacks to align');
    assert.equal(n.club.cycleSoundMode(), 'stream');
    assert.equal(n.club.cycleSoundMode(), 'realistic');
    assert.equal(n.club.cycleSoundMode(), 'comfortable');
});
