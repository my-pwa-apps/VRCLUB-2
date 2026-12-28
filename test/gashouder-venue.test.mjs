import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const BABYLON = require('../js/vendor/babylon.js');

const source = readFileSync(new URL('../js/gashouderVenue.js', import.meta.url), 'utf8');
const fixtureSource = readFileSync(new URL('../js/club/05-fixtures.js', import.meta.url), 'utf8');
const effectsSource = readFileSync(new URL('../js/club/06-effects.js', import.meta.url), 'utf8');
const animationCoreSource = readFileSync(new URL('../js/club/07-animation-core.js', import.meta.url), 'utf8');
const animationSource = readFileSync(new URL('../js/club/08-animation-fixtures.js', import.meta.url), 'utf8');
const crowdSource = readFileSync(new URL('../js/club/11-crowd.js', import.meta.url), 'utf8');
const mezzanineSource = readFileSync(new URL('../js/mezzanine.js', import.meta.url), 'utf8');

test('Gashouder deployment hosts select the venue while explicit choices and NOCTURNE remain unchanged', () => {
    const uiSource = readFileSync(new URL('../js/ui-init.js', import.meta.url), 'utf8')
        .split('function ensureMusicLibrary')[0];
    for (const [hostname, search, expected] of [
        ['gashouder.mitwee.nl', '', 'gashouder'],
        ['gashouder-vr.pages.dev', '', 'gashouder'],
        ['preview.gashouder-vr.pages.dev', '', 'gashouder'],
        ['gashouder.mitwee.nl', '?venue=nocturne', 'nocturne'],
        ['nocturne.mitwee.nl', '', 'nocturne'],
        ['localhost', '?venue=gashouder', 'gashouder'],
        ['not-gashouder-vr.pages.dev', '', 'nocturne']
    ]) {
        const select = { value: 'nocturne' };
        const context = vm.createContext({
            window: { location: { hostname, search } },
            document: { getElementById: id => id === 'venueSelect' ? select : null },
            URLSearchParams,
            console
        });
        vm.runInContext(uiSource, context);
        assert.equal(select.value, expected, `${hostname}${search}`);
    }
});

test('the Gashouder demo announces its track when audio resumes after playback has already started', async () => {
    const source = readFileSync(new URL('../js/ui-init.js', import.meta.url), 'utf8');
    const block = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
    for (const resume of ['statechange', 'pointerdown']) {
        const status = { textContent: '' }, gestures = new Map(), audioListeners = new Map();
        let plays = 0;
        const club = {
            _ensureAudioContext() {},
            audioContext: {
                state: 'suspended',
                addEventListener: (type, fn) => audioListeners.set(type, fn),
                removeEventListener: type => audioListeners.delete(type)
            }
        };
        const context = vm.createContext({
            window: {}, uiTeardowns: [], uiLog: console,
            document: {
                getElementById: id => id === 'audioNowPlaying' ? status : null,
                addEventListener: (type, fn) => gestures.set(type, fn),
                removeEventListener: type => gestures.delete(type)
            },
            ensureMusicLibrary: () => ({ playResidentDemo: async () => {
                plays++;
                Object.assign(club, { _audioStreamUrl: 'https://audio.example/set.mp3', _audioKind: 'stream',
                    audioElement: { paused: false }, nowPlayingLabel: 'Resident fixture' });
                return true;
            } })
        });
        vm.runInContext(`let entryNowPlaying = '';\n${block('function announceNowPlaying(', '/** Starts the guest')}` +
            block('function startGashouderDemoMusic(', '// Enter Club Button'), context);
        context.startGashouderDemoMusic(club);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(status.textContent, 'Click or press a key to enable sound.');

        club.audioContext.state = 'running';
        (resume === 'statechange' ? audioListeners : gestures).get(resume)();
        assert.equal(status.textContent, '\u25B6 Resident fixture', resume);
        assert.equal(plays, 1, 'audible music is never restarted');
        assert.equal(gestures.size + audioListeners.size, 0, 'retry listeners are removed');
    }
});

test('Gashouder demo entry is explicit and never takes over room, event or immersive links', () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../js/club/01-core.js', import.meta.url), 'utf8'),
        { window, URLSearchParams });
    const requested = window.VRClubCore.isGashouderDemoRequested;
    assert.equal(requested('?demo=gashouder'), true);
    assert.equal(requested('?demo=gashouder&venue=nocturne&preset=architectural'), true);
    for (const search of ['', '?demo=1', '?demo=other', '?demo=gashouder&room=private-123456',
        '?demo=gashouder&event=invalid', '?demo=gashouder&immersive=1']) {
        assert.equal(requested(search), false, search);
    }
});

function loadVenue(globals = {}) {
    const window = {};
    const context = vm.createContext({ window, ...globals });
    vm.runInContext(source, context, { filename: 'js/gashouderVenue.js' });
    return window;
}

function loadVenueMethods() {
    const fakeCanvasCtx = {
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        fillRect() {},
        fillText() {}
    };
    const window = {};
    const context = vm.createContext({
        window,
        BABYLON,
        document: {
            createElement: () => ({
                width: 64,
                height: 64,
                getContext: () => fakeCanvasCtx,
                toDataURL: () => 'data:image/png;base64,'
            }),
            addEventListener() {},
            removeEventListener() {}
        },
        CLUB_POSITIONS: { sideTrussX: 7.6 },
        log: { info() {}, warn() {}, error() {} }
    });
    vm.runInContext(source, context, { filename: 'js/gashouderVenue.js' });
    context.VRClubEnvironment = class {};
    vm.runInContext(fixtureSource, context, { filename: 'js/club/05-fixtures.js' });
    vm.runInContext(effectsSource, context, { filename: 'js/club/06-effects.js' });
    context.VRClubEffects = window.VRClubEffects;
    vm.runInContext(animationCoreSource, context, { filename: 'js/club/07-animation-core.js' });
    context.VRClubAnimationCore = window.VRClubAnimationCore;
    vm.runInContext(animationSource, context, { filename: 'js/club/08-animation-fixtures.js' });
    vm.runInContext(mezzanineSource, context, { filename: 'js/mezzanine.js' });
    return window;
}

test('VR projector shadows reduce depth passes and readbacks without detaching their projection', async () => {
    let now = 0;
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../js/laserSheetShadows.js', import.meta.url), 'utf8'),
        { window, BABYLON, performance: { now: () => now }, Uint8Array, console });
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    scene.activeCamera = new BABYLON.FreeCamera('viewer', BABYLON.Vector3.Zero(), scene);
    const left = new BABYLON.TransformNode('left', scene);
    const right = new BABYLON.TransformNode('right', scene);
    const sheet = { housing: left, ox: 0, oy: 0, oz: 0, fx: 0, fy: 0, fz: 1,
        nx: 0, ny: 1, nz: 0, rx: 1, ry: 0, rz: 0 };
    const club = { scene, engine, isInVRMode: false,
        _laserSheetMounts: { ceilingLeft: { housing: left }, ceilingRight: { housing: right } },
        _airSheetCount: 1, _gatherAirSheets: () => [sheet], npcAvatars: [] };
    const shadows = new window.LaserSheetShadows(club);
    const originalRead = shadows.read;
    shadows.read = () => {};
    const entry = shadows.targets[0];
    const frame = () => {
        shadows.update();
        if (!entry.target._shouldRender()) return false;
        shadows._runTargetPass(entry, true, () => {});
        return true;
    };
    try {
        assert.equal(Array.from({ length: 12 }, frame).filter(Boolean).length, 12);
        club.isInVRMode = true;
        assert.equal(frame(), true);
        sheet.ox = 5;
        left.position.x = 5;
        assert.equal(frame(), false);
        assert.equal(entry.sheet.ox, 0);
        assert.equal(entry.camera.position.x, 0);
        const remaining = Array.from({ length: 10 }, frame).filter(Boolean).length;
        assert.equal(remaining + 1, 4);
        assert.equal(entry.sheet.ox, 5);
        assert.equal(entry.camera.position.x, 5);

        club._airSheetCount = 0;
        shadows.update();
        assert.equal(entry.sheet, null);
        club._airSheetCount = 1;
        assert.equal(frame(), true);
        club.isInVRMode = false;
        assert.equal(Array.from({ length: 3 }, frame).filter(Boolean).length, 3);

        shadows.read = originalRead;
        club.isInVRMode = true;
        let reads = 0;
        entry.lastRead = -Infinity;
        entry.target.readPixels = () => {
            reads++;
            return Promise.resolve(new Uint8Array(window.LaserSheetShadows.SIZE ** 2 * 4));
        };
        for (now of [0, 125, 249, 250]) {
            shadows.read(entry);
            await new Promise(resolve => setImmediate(resolve));
        }
        assert.equal(reads, 2);
        club.isInVRMode = false;
        now = 375;
        shadows.read(entry);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(reads, 3);
    } finally {
        shadows.dispose();
        scene.dispose();
        engine.dispose();
    }
});

test('stage truss loading reports failures and discards results after disposal', async () => {
    const { VRClubAnimationFixtures } = loadVenueMethods();
    const load = VRClubAnimationFixtures.prototype._loadLaserCanopyTrusses;
    const hw = {};
    const notices = [];
    const failed = {
        modelLoader: { loadAssetContainer: async () => { throw new Error('unavailable'); } },
        _laserCanopyStageHardware: hw,
        showToast: message => notices.push(message)
    };
    await load.call(failed, hw);
    assert.match(notices[0], /original stands/);
    assert.equal(failed._laserCanopyStageHardware, hw);

    let resolve;
    let disposed = false;
    const pending = {
        modelLoader: { loadAssetContainer: () => new Promise(done => { resolve = done; }) },
        _laserCanopyStageHardware: hw
    };
    const loading = load.call(pending, hw);
    pending._laserCanopyStageHardware = null;
    resolve({ dispose() { disposed = true; } });
    await loading;
    assert.equal(disposed, true);
});

test('Gashouder spot batches skip unchanged uploads without dropping live changes or reactivated slots', () => {
    const { VRClubAnimationFixtures } = loadVenueMethods();
    const uploads = [];
    let enabled = false, shaderRefreshes = 0;
    const entry = {
        mesh: {
            thinInstanceCount: 0,
            setEnabled(value) { enabled = value; },
            thinInstanceBufferUpdated(kind) { uploads.push(kind); }
        },
        material: { markAsDirty() { shaderRefreshes++; } },
        matrices: new Float32Array(32),
        colors: new Float32Array(8),
        clips: new Float32Array(8)
    };
    const flush = (count, expected) => {
        VRClubAnimationFixtures.prototype._flushSpotBatchEntry(entry, count);
        assert.deepEqual(uploads.splice(0), expected);
        assert.equal(entry.mesh.thinInstanceCount, count);
        assert.equal(enabled, count > 0);
    };
    const all = ['matrix', 'color', 'gashouderSpotClip'];
    flush(0, []);
    flush(1, all);
    flush(1, []);
    entry.colors[3] = 0.25;
    flush(1, ['color']);
    entry.matrices[12] = 1;
    entry.clips[3] = -1;
    flush(1, ['matrix', 'gashouderSpotClip']);
    entry.colors[7] = 0.5;
    flush(1, []);
    flush(2, all);
    flush(1, []);
    flush(0, []);
    flush(1, all);
    assert.equal(shaderRefreshes, 1);
});

test('Gashouder particle beam spatial index is conservative and clears stale cells', () => {
    const { VRClubAnimationCore } = loadVenueMethods();
    const core = VRClubAnimationCore.prototype;
    const club = {};
    const near = {
        minX: -4, maxX: 4, minY: 0, maxY: 12, minZ: -10, maxZ: 2, washPad: 0
    };
    const far = {
        minX: 18, maxX: 30, minY: 0, maxY: 12, minZ: -10, maxZ: 2, washPad: 0
    };
    core._indexAirBeams.call(club, [near, far], 2);
    assert.deepEqual(Array.from(core._airBeamCandidatesAt.call(club, 0, 5, -6)), [0],
        'nearby particles receive only beams whose padded AABB overlaps their cell');
    assert.deepEqual(Array.from(core._airBeamCandidatesAt.call(club, 24, 5, -6)), [1]);
    assert.equal(core._airBeamCandidatesAt.call(club, 12, 5, -6), null);
    far.minX = -1; far.maxX = 1;
    core._indexAirBeams.call(club, [near, far], 2);
    assert.equal(core._airBeamCandidatesAt.call(club, 24, 5, -6), null,
        'a new frame releases cells owned by beams that moved');
});

test('GPU crowd preference is personal, persisted only on success and rejects unsupported hardware', () => {
    const saved = new Map(), messages = [];
    let storageError = false, disposed = 0;
    const window = loadVenue({
        localStorage: { setItem(key, value) { if (storageError) throw new Error('blocked'); saved.set(key, value); } },
        CustomEvent: class {},
        console: { error() {} }
    });
    window.dispatchEvent = () => {};
    window.GashouderGPUCrowd = { unsupported: engine => engine.unsupported ? 'Unsupported GPU' : '' };
    const club = Object.assign({}, window.GashouderVenue, {
        venueId: 'gashouder', engine: {}, gashouderGPUCrowdEnabled: false,
        showErrorMessage: message => messages.push(message)
    });
    assert.equal(club.setGashouderGPUCrowd(true), true);
    assert.equal(saved.get('vrclub.gashouderGPUCrowd'), '1');
    club._gashouderGPUCrowd = { dispose() { disposed++; } };
    storageError = true;
    assert.equal(club.setGashouderGPUCrowd(false), false);
    assert.equal(disposed, 0);
    assert.equal(club.gashouderGPUCrowdEnabled, true);
    storageError = false;
    assert.equal(club.setGashouderGPUCrowd(false), true);
    assert.equal(disposed, 1);
    club.engine.unsupported = true;
    assert.equal(club.setGashouderGPUCrowd(true), false);
    assert.equal(club.gashouderGPUCrowdEnabled, false);
    assert.match(messages.at(-1), /Unsupported/);
    club.venueId = 'nocturne';
    assert.throws(() => club.setGashouderGPUCrowd(true), /only available in Gashouder/);
});

function createTechnoVenue(window) {
    const venue = Object.assign(Object.create(window.GashouderVenue), {
        gashouderPreset: 'techno',
        createGashouderArchitecture() {},
        createGashouderSeating() {},
        createGashouderStage() {},
        createGashouderEventTruss() {},
        createLEDWall(options) { this.ledWallOptions = options; },
        createGashouderLEDInstallation() {},
        createLasers() { this.lasers = this.gashouderLighting.laserPositions; },
        createLaserSheet() { this.hasLaserSheet = true; },
        createTrussMountedLights() { this.trussLights = this.gashouderLighting.fixturePositions; },
        createLights() {
            this.spotlights = this.gashouderLighting.fixturePositions;
            this.strobes = this.gashouderLighting.strobePositions;
        },
        createHyperrealisticSmoke() { this.hazeMachineCount = this.gashouderLighting.fogMachineCount; },
        createMirrorBall() {},
        createDJMonitors() {},
        configureGashouderCamera() {}
    });
    venue.createGashouderVenue();
    return venue;
}

test('the architecture-only setup still requests the local player body source', () => {
    const sourceNames = ['dancerF', 'dancerM', 'crowdMember', 'guest'];
    const audioCrowd = {
        AVATAR_SOURCES: sourceNames,
        sourceIndex: name => sourceNames.indexOf(name)
    };
    const window = { VRClubAvatars: class {}, VRClubAudioCrowd: audioCrowd };
    const context = vm.createContext({ window, VRClubAudioCrowd: audioCrowd });
    vm.runInContext(crowdSource, context, { filename: 'js/club/11-crowd.js' });

    const crowd = Object.assign(Object.create(window.VRClubCrowd.prototype), {
        venueId: 'gashouder',
        gashouderPreset: 'architectural',
        isPeopleVisible: () => true,
        getGashouderCrowdSize: () => 0,
        getGashouderGuestSize: () => 0,
        getCharacterStyle: () => 'diverse',
        getLocalAvatarStyle: () => 'male',
        _crowdSlots: [],
        _guestSlots: () => []
    });

    assert.deepEqual(Array.from(crowd._requiredCrowdSources()), [1]);
});

test('Gashouder dimensions and crowd source data are frozen at load time', () => {
    const window = loadVenue();
    assert.equal(window.GASHOUDER_VENUE.dimensions.structuralBays, 40);
    assert.equal(window.GASHOUDER_VENUE.crowdSources.length, 24);
    assert.equal(window.GASHOUDER_VENUE.maxDancers, 200);
    assert.deepEqual({
        fixtures: window.GASHOUDER_VENUE.rig.fixtureCount,
        groups: window.GASHOUDER_VENUE.rig.fixtureGroups,
        strobes: window.GASHOUDER_VENUE.rig.strobeCount,
        lasers: window.GASHOUDER_VENUE.rig.laserCount,
        fogMachines: window.GASHOUDER_VENUE.rig.fogMachineCount
    }, { fixtures: 24, groups: 6, strobes: 12, lasers: 8, fogMachines: 8 });
    assert.ok(Object.isFrozen(window.GASHOUDER_VENUE));
    assert.ok(Object.isFrozen(window.GASHOUDER_VENUE.crowdSources));
});

test('the event presets provide a curved arena LED wall through the shared single-mesh pipeline', () => {
    const window = loadVenueMethods();
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const club = Object.assign(Object.create(window.VRClubAnimationFixtures.prototype), {
        scene,
        engine,
        materialFactory: {
            createStandardMaterial(name, options) {
                const material = new BABYLON.StandardMaterial(name, scene);
                material.emissiveTexture = options.emissiveTexture;
                return material;
            }
        }
    });

    try {
        const wallSpec = window.GASHOUDER_VENUE.rig.ledWall;
        club.createLEDWall({
            name: 'gashouderLedWall',
            colliderName: 'gashouderLedWallCollider',
            cols: wallSpec.cols,
            rows: wallSpec.rows,
            panelWidth: wallSpec.panelWidth,
            panelHeight: wallSpec.panelHeight,
            seam: wallSpec.seam,
            baseY: wallSpec.baseY,
            centerZ: wallSpec.centerZ,
            curveRadius: wallSpec.curveRadius
        });

        const wall = scene.getMeshByName('gashouderLedWall');
        const collider = scene.getMeshByName('gashouderLedWallCollider');
        const positions = wall.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        assert.equal(club._ledWall.cols, 72);
        assert.equal(club._ledWall.rows, 16);
        assert.equal(wall.getTotalVertices(), 72 * 16 * 4);
        assert.equal(wall.material, scene.materials.find(material => material.name === 'ledWallMat'));
        assert.equal(collider.checkCollisions, true);
        assert.equal(collider.isVisible, true, 'the curved wall has a dark continuous backing');
        assert.ok(collider._curveMeta.curveRadius > 0);
        assert.ok(positions[2] > positions[(35 * 4) * 3 + 2],
            'the outer panels bow forward around the stage');
        let maxAbsX = 0;
        for (let i = 0; i < positions.length; i += 3) maxAbsX = Math.max(maxAbsX, Math.abs(positions[i]));
        assert.ok(maxAbsX > window.GASHOUDER_VENUE.stage.width / 2 + 10,
            `LED wall chord extends well past the ±9m stage edges (max |x| = ${maxAbsX.toFixed(1)}m)`);
        assert.equal(club.ledPanels.length, 72 * 16);
        for (let col = 0; col < 71; col++) {
            const end = col * 12 + 3;
            const next = (col + 1) * 12;
            const gap = Math.hypot(positions[end] - positions[next], positions[end + 2] - positions[next + 2]);
            assert.ok(gap > 0.035 && gap < 0.05, `tile ${col} seam is ${gap} m`);
        }
        for (let i = 0; i < positions.length; i += 3) {
            const x = positions[i], z = positions[i + 2];
            const angle = Math.atan2(x, z);
            const bay = Math.round(angle * 40 / (2 * Math.PI)) * 2 * Math.PI / 40;
            assert.ok(x * Math.sin(bay) + z * Math.cos(bay) < 26.4 - 0.72,
                'LED tiles remain inside the brick bay faces');
        }

        // Verify walking behind the DJ table (z = -21.2) is NOT blocked by the curved LED wall's wing AABB
        const walkingClub = Object.assign({}, window.Mezzanine, {
            venueId: 'gashouder',
            _ledWallCollider: collider
        });
        const cam = {
            position: new BABYLON.Vector3(0, 3.5, -21.2),
            ellipsoid: new BABYLON.Vector3(0.5, 0.5, 0.5),
            cameraDirection: new BABYLON.Vector3(0, 0, -0.1)
        };
        walkingClub._containLEDWall(cam);
        assert.equal(cam.position.z, -21.2, 'operator can walk freely behind the DJ table at z = -21.2');
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('integrated ceiling LED architecture tracks radial roof bays and concentric rings in one draw', () => {
    const window = loadVenue({ BABYLON, performance });
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const club = Object.assign({}, window.GashouderVenue, {
        scene,
        tierSettings: { vrLedUpdateHz: 30 },
        masterIntensity: 1,
        ledWallActive: true,
        ledWallLevel: 1,
        ledWallBrightness: 1,
        gashouderCeilingMode: 1,
        vjDirector: { beatNumber: 8, barPhase: 0.25, beatEnvelope: 0.8, masterHue: 0.55 },
        materialFactory: {
            createStandardMaterial(name) {
                return new BABYLON.StandardMaterial(name, scene);
            }
        }
    });

    try {
        club.createGashouderLEDInstallation();
        const mesh = scene.getMeshByName('gashouderCeilingLedGrid');
        assert.ok(mesh, 'integrated ceiling LED grid mesh exists');
        const expectedSegments = window.GASHOUDER_VENUE.dimensions.structuralBays *
            window.GASHOUDER_VENUE.rig.ceilingRadialSegments +
            window.GASHOUDER_VENUE.rig.ceilingRingCounts.reduce((a, b) => a + b, 0);
        assert.equal(club._gashouderLedCount, expectedSegments);
        assert.equal(mesh.material.useVertexColors, true);

        club._gashouderLedLastUpdate = -1000;
        club.updateGashouderLEDInstallation();
        const litValues = Array.from(club._gashouderLedColors).filter((_, idx) => idx % 4 !== 3);
        assert.ok(litValues.some(v => v > 0.2), 'ceiling battens illuminate with the show');
        assert.ok(Math.max(...litValues) - Math.min(...litValues) > 0.15,
            'addressable ceiling segments display spatial patterns rather than uniform flat color');

        club.ledWallActive = false;
        club._gashouderLedLastUpdate = -1000;
        club.updateGashouderLEDInstallation();
        const independentValues = Array.from(club._gashouderLedColors).filter((_, idx) => idx % 4 !== 3);
        assert.ok(independentValues.some(v => v > 0.2), 'turning off the wall leaves the roof independent');

        club.showDirector = { immersionLook: { roofLevel: 0.67, roofMode: 0 } };
        club.spotRigBeat = () => 0;
        const maxRoof = () => {
            club._gashouderLedLastUpdate = -1000;
            club.updateGashouderLEDInstallation();
            return Math.max(...club._gashouderLedColors.filter((_, idx) => idx % 4 !== 3));
        };
        const roofOnly = maxRoof();
        assert.ok(roofOnly > 0.2, 'Immersion can light the roof without turning the wall on');
        const meanRoof = channel => {
            let total = 0;
            for (let i = channel; i < club._gashouderLedColors.length; i += 4) total += club._gashouderLedColors[i];
            return total / club._gashouderLedCount / club.masterIntensity;
        };
        assert.ok(Math.abs(club._gashouderRoofG - meanRoof(1)) < 1e-9,
            'bounce samples the rendered roof, not the wall or a nominal cue level');
        const fullRoofMean = club._gashouderRoofG;
        club.masterIntensity = 0.5;
        maxRoof();
        assert.ok(Math.abs(club._gashouderRoofG - fullRoofMean) < 1e-7,
            'cached radiance excludes master so downstream lighting applies it exactly once');
        club.masterIntensity = 1;
        club.photosensitiveSafeMode = true;
        assert.ok(Math.abs(maxRoof() / roofOnly - 0.6) < 0.001);
        assert.ok(Math.abs(club._gashouderRoofG / fullRoofMean - 0.6) < 1e-6,
            'Safe Mode reduces reflected roof energy as well as direct emission');
        club.masterIntensity = 0;
        assert.equal(maxRoof(), 0, 'blackout still wins with an independent roof');
        assert.equal(club._gashouderRoofR + club._gashouderRoofG + club._gashouderRoofB, 0,
            'blackout clears the reflected roof cache too');
        club.masterIntensity = 1;
        club.showDirector.immersionLook = undefined;
        assert.ok(maxRoof() > 0, 'manual handoff retains independent roof lighting');
        club.gashouderRoofActive = false;
        assert.equal(maxRoof(), 0, 'roof switch blacks out the grid');
        club.gashouderRoofActive = true;
        club.photosensitiveSafeMode = false;
        const neutral = maxRoof();
        club.gashouderRoofBrightness = 0.5;
        assert.ok(Math.abs(maxRoof() / neutral - 0.5) < 1e-6);
        club.ledWallBrightness = 0;
        assert.ok(Math.abs(maxRoof() / neutral - 0.5) < 1e-6, 'wall brightness cannot dim the roof');
        club.gashouderRoofBrightness = 2;
        club.photosensitiveSafeMode = true;
        const safeBoost = maxRoof();
        club.gashouderRoofBrightness = 1;
        assert.equal(maxRoof(), safeBoost, 'Safe Mode caps roof boosts without changing the saved trim');
        club.spotColorList = [new BABYLON.Color3(1, 0, 0)];
        club.ledShowColor = new BABYLON.Color3(1, 0, 0);
        club.currentSpotColor = new BABYLON.Color3(0, 0, 1);
        club.colorLockActive = false;
        club.gashouderRoofColorIndex = -2;
        maxRoof();
        assert.deepEqual(club._gashouderLedPrimary.asArray(), [1, 0, 0]);
        assert.deepEqual(club._gashouderLedSecondary.asArray(), [0, 0, 1],
            'the explicit two-colour mode uses the wall and spot colours simultaneously');
        club.gashouderRoofColorIndex = 0;
        maxRoof();
        assert.ok(club._gashouderRoofR > 0);
        assert.equal(club._gashouderRoofG + club._gashouderRoofB, 0, 'independent colour also reaches bounce');
        club.gashouderRoofColorIndex = -1;
        club.colorLockActive = true;
        club.currentSpotColor = new BABYLON.Color3(0, 1, 0);
        maxRoof();
        assert.ok(club._gashouderRoofG > 0);
        assert.equal(club._gashouderRoofR + club._gashouderRoofB, 0, 'MATCH ALL uses one colour over the entire roof');
        club.colorLockActive = false;

        club.showDirector = { gashouderLook: { roofLevel: [0.45, 0.72], roofMode: 1, punch: 0 },
            cuePosition: 0, _cue: { bars: 16 } };
        const start = maxRoof();
        assert.ok(start > 0.2, 'the available Gashouder show can reveal the roof with a dark wall');
        club.showDirector.cuePosition = 8;
        const middle = maxRoof();
        assert.ok(middle > start * 1.25, 'the canopy develops over musical bars');
        club.vjDirector.beatEnvelope = 0;
        assert.equal(maxRoof(), middle, 'quiet roof cues ignore synthetic beat punches');
        club.showDirector.cuePosition = 16;
        assert.ok(maxRoof() > middle, 'the final canopy level remains independent of wall level');
        club.gashouderRoofPattern = 4;
        maxRoof();
        const manualPattern = Array.from(club._gashouderLedColors);
        club.showDirector.gashouderLook.roofMode = 0;
        maxRoof();
        assert.deepEqual(Array.from(club._gashouderLedColors), manualPattern, 'manual pattern overrides cue mode');
        club.gashouderRoofPattern = -1;
        club.masterIntensity = 0;
        assert.equal(maxRoof(), 0);

        vm.runInNewContext(readFileSync(new URL('../js/showDirector.js', import.meta.url), 'utf8'),
            { window, performance });
        club.venueId = 'gashouder';
        club.dtScale = 1;
        const show = club.showDirector = new window.ShowDirector(club);
        const quiet = ['gashouderBreak', 'gashouderBreakMirror', 'gashouderBreakWall', 'gashouderBreakSheet'];
        const cues = [...Object.values(show.movements).flatMap(movement => Array.from(movement.cues)),
            ...quiet.map(look => ({ look, bars: 8 }))];
        for (const safe of [false, true]) {
            club.photosensitiveSafeMode = safe;
            for (const cue of cues) {
                show._applyCue(cue);
                let present = 0;
                for (let frame = 0; frame < 64; frame++) {
                    const beat = frame / 4;
                    club.spotRigBeat = () => beat;
                    show._barCounter = show._cueStartBar + Math.floor(beat / 4);
                    show._beatInBar = beat % 4;
                    for (let settle = 0; settle < 60; settle++) {
                        show._applyContinuous(club.vjDirector, { hasAudio: true, low: 0 });
                    }
                    if (maxRoof() >= (quiet.includes(cue.look) ? 0.012 : 0.03)) present++;
                }
                assert.ok(present / 64 >= 0.8,
                    `${cue.look} must retain rendered roof presence through 80% of sampled phases (safe=${safe}, got ${present}/64)`);
            }
        }
        club.masterIntensity = 0;
        assert.equal(maxRoof(), 0, 'persistent roof accompaniment must still respect blackout');
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('techno builds the configured circular + stage-bridge event rig and monumental LED wall', () => {
    const window = loadVenue();
    const venue = createTechnoVenue(window);
    assert.equal(venue.ledWallOptions.cols, 72);
    assert.equal(venue.ledWallOptions.rows, 16);
    assert.equal(venue.trussLights.length, 24);
    assert.equal(venue.spotlights.length, 24);
    assert.equal(venue.strobes.length, 12);
    assert.equal(venue.lasers.length, 8);
    assert.equal(venue.hazeMachineCount, 8);
    assert.equal(venue.gashouderLighting.fogMachinePositions.length, 8);
    assert.deepEqual(Array.from(venue.gashouderLighting.fogMachinePositions, pos => pos.region),
        ['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'stage', 'stage']);
    assert.ok(venue.gashouderLighting.fogMachinePositions.every(pos => pos.y > 9),
        'all Gashouder smoke machines are mounted overhead on the trusses, not on the floor');
    assert.equal(venue.hasLaserSheet, true);
});

test('Gashouder fixtures occupy separate truss nodes and laser housings hang below the chords', () => {
    const window = loadVenueMethods();
    const venue = createTechnoVenue(window);
    const rig = window.GASHOUDER_VENUE.rig;

    const ringFixtures = venue.gashouderLighting.fixturePositions.filter(pos => pos.role === 'ring');
    const ringStrobes = venue.gashouderLighting.strobePositions.filter(pos => pos.y === rig.mountY);
    const ringLasers = venue.gashouderLighting.laserPositions.filter(pos => pos.trussY === rig.centreY);
    const ringFog = venue.gashouderLighting.fogMachinePositions.filter(pos => pos.y !== rig.stageMountY - 0.08);
    const ringNodes = [...ringFixtures, ...ringStrobes, ...ringLasers, ...ringFog].map(pos => {
        const angle = (Math.atan2(pos.x, pos.z) + 2 * Math.PI) % (2 * Math.PI);
        const step = angle * rig.segments / (2 * Math.PI);
        assert.ok(Math.abs(step - Math.round(step)) < 1e-8, 'ring fixture aligns with a radial truss node');
        return Math.round(step) % rig.segments;
    });
    assert.equal(new Set(ringNodes).size, ringNodes.length, 'ring fixture categories do not share mounting nodes');
    for (const pin of venue.gashouderLighting.mirrorPinspotPositions) {
        for (const pos of [...ringFixtures, ...ringStrobes, ...ringLasers, ...ringFog]) {
            assert.ok(Math.hypot(pin.x - pos.x, pin.z - pos.z) > 1.9,
                'mirror pinspots have their own truss nodes');
        }
    }
    assert.ok(ringNodes.length > rig.segments * 0.75, 'the truss grid supports a dense, interleaved layout');

    const bridgeX = pos => {
        const segment = (pos.x + rig.stageBridgeWidth / 2) * rig.stageBridgeSegments / rig.stageBridgeWidth;
        assert.ok(Math.abs(segment - Math.round(segment)) < 1e-8, 'bridge fixture aligns with a structural cross-beam');
        return Math.round(segment);
    };
    const stageFixtures = venue.gashouderLighting.fixturePositions.filter(pos => pos.role === 'stage');
    const stageStrobes = venue.gashouderLighting.strobePositions.filter(pos => pos.aimZ === -2);
    const stageLasers = venue.gashouderLighting.laserPositions.filter(pos => pos.trussY === rig.stageBridgeY);
    const stageFog = venue.gashouderLighting.fogMachinePositions.filter(pos => pos.y === rig.stageMountY - 0.08);
    const bridgeNodes = [...stageFixtures, ...stageStrobes, ...stageLasers, ...stageFog].map(bridgeX);
    assert.equal(new Set(bridgeNodes).size, bridgeNodes.length, 'bridge fixture categories do not share mounting nodes');

    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const fixture = Object.assign(Object.create(window.VRClubFixtures.prototype), {
        scene,
        gashouderLighting: venue.gashouderLighting,
        materialFactory: {
            createPBRMaterial(name) { return new BABYLON.StandardMaterial(name, scene); },
            getPreset(name) { return new BABYLON.StandardMaterial(name, scene); }
        },
        _createLaserBeamBatch() {
            return {
                mesh: new BABYLON.Mesh('laserBeamBatch', scene),
                material: new BABYLON.StandardMaterial('laserBeamBatchMaterial', scene)
            };
        }
    });
    try {
        fixture.createLasers();
        assert.equal(fixture.lasers.length, rig.laserCount);
        for (let i = 0; i < fixture.lasers.length; i++) {
            const laser = fixture.lasers[i];
            const mount = venue.gashouderLighting.laserPositions[i];
            laser.housing.computeWorldMatrix(true);
            laser.clamp.computeWorldMatrix(true);
            const housingBounds = laser.housing.getBoundingInfo().boundingBox;
            const clampBounds = laser.clamp.getBoundingInfo().boundingBox;
            assert.ok(housingBounds.maximumWorld.y < mount.trussY - 0.17,
                `laser ${i} housing clears the truss underside`);
            assert.ok(clampBounds.minimumWorld.y < mount.trussY - 0.174 &&
                clampBounds.maximumWorld.y > mount.trussY - 0.174,
            `laser ${i} clamp overlaps the lower chord to make a mounting connection`);
            assert.ok(Math.abs(clampBounds.minimumWorld.y - housingBounds.maximumWorld.y) < 1e-6,
                `laser ${i} clamp meets the housing without a gap`);
        }
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('setup presets cap the architectural and soundcheck crowds', () => {
    const window = loadVenue();
    const club = Object.assign({}, window.GashouderVenue, {
        gashouderPreset: 'architectural',
        tierSettings: { crowdSize: 14, guestSize: 6 }
    });
    assert.equal(club.getGashouderCrowdSize(), 0);
    assert.equal(club.getGashouderGuestSize(), 0);

    club.gashouderPreset = 'soundcheck';
    assert.equal(window.GASHOUDER_PRESETS.soundcheck.led, true);
    assert.equal(club.getGashouderCrowdSize(), 2);
    assert.equal(club.getGashouderGuestSize(), 0);

    club.gashouderPreset = 'techno';
    assert.equal(club.getGashouderCrowdSize(), 14);
    assert.equal(club.getGashouderCrowdLimit(), 200);
    assert.equal(club.getGashouderGuestSize(), 6);
    club.gashouderCrowdOverride = 200;
    assert.equal(club.getGashouderCrowdSize(), 200);
    club.gashouderPreset = 'soundcheck';
    assert.equal(club.getGashouderCrowdSize(), 2, 'the saved override cannot exceed the setup cap');

    club.gashouderPreset = 'techno';
    club.gashouderCrowdOverride = null;
    club.isQuestBrowser = true;
    assert.equal(club.getGashouderCrowdSize(), 4, 'Quest keeps the automatic crowd within its measured range');
    club.gashouderCrowdOverride = 50;
    assert.equal(club.getGashouderCrowdSize(), 50, 'an explicit personal Quest override remains authoritative');
});

test('Gashouder dancer count override persists locally and can return to tier auto', () => {
    const values = new Map();
    const storage = {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key)
    };
    const window = loadVenue({ localStorage: storage });
    const messages = [];
    const club = Object.assign({}, window.GashouderVenue, {
        venueId: 'gashouder',
        gashouderPreset: 'techno',
        gashouderCrowdOverride: null,
        tierSettings: { crowdSize: 14 },
        _applyCrowdSize() {},
        showErrorMessage: message => messages.push(message)
    });

    assert.equal(club.setGashouderCrowdCount(200), true);
    assert.equal(values.get('vrclub.gashouderCrowdCount'), '200');
    assert.equal(club.getGashouderCrowdSize(), 200);
    assert.equal(club.setGashouderCrowdCount(201), false);
    assert.equal(club.setGashouderCrowdCount(1.5), false);
    assert.equal(values.get('vrclub.gashouderCrowdCount'), '200');
    assert.ok(messages.length > 0);
    assert.equal(club.setGashouderCrowdCount(null), true);
    assert.equal(values.has('vrclub.gashouderCrowdCount'), false);
    assert.equal(club.getGashouderCrowdSize(), 14);
});

test('Gashouder crowd and guest slots stay inside the hall and clear the stage footprint', () => {
    const window = loadVenue();
    const club = Object.assign({}, window.GashouderVenue, { gashouderPreset: 'techno' });
    const slots = [
        ...club.gashouderCrowdSlots(id => id),
        ...club.gashouderGuestSlots(id => id)
    ];
    const stage = window.GASHOUDER_VENUE.stage;

    assert.equal(slots.length, 206);
    const sourceIds = [...slots.slice(0, 24), ...slots.slice(200)].map(slot => slot.src);
    assert.equal(new Set(sourceIds).size, sourceIds.length, 'no character source is assigned twice');
    assert.deepEqual(new Set(slots.slice(0, 24).map(slot => slot.src)),
        new Set(slots.slice(24, 200).map(slot => slot.src)), 'additional dancers reuse the existing cast');
    for (const slot of slots) {
        assert.ok(Math.hypot(slot.x, slot.z) < window.GASHOUDER_VENUE.dimensions.innerRadius);
        assert.equal(
            Math.abs(slot.x - stage.x) < stage.width / 2
                && Math.abs(slot.z - stage.z) < stage.depth / 2,
            false,
            `${slot.src} overlaps the stage`
        );
        const run = stage.stairSteps * stage.stairDepth;
        assert.ok(!(Math.abs(slot.x) < stage.width / 2 + run + 0.9 &&
            Math.abs(slot.x) > stage.width / 2 - 0.9 &&
            Math.abs(slot.z - stage.stairZ) < stage.stairWidth / 2 + 0.9),
        `${slot.src} overlaps a staircase`);
    }
    for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
            const minDistance = (i < 24 || i >= 200) && (j < 24 || j >= 200) ? 2.4 : 1.65;
            assert.ok(Math.hypot(slots[i].x - slots[j].x, slots[i].z - slots[j].z) >= minDistance - 1e-9,
                `${slots[i].src} and ${slots[j].src} are too close`);
        }
    }
});

test('experimental dancers load gradually, stop on a lower target, and release their resources', () => {
    const timers = new Map();
    let timerId = 0;
    const window = loadVenue();
    window.VRClubAvatars = class {};
    window.VRClubAudioCrowd = { DANCE_MOVES: ['Dance_Loop'], _setAnimating() {} };
    const context = vm.createContext({
        window, BABYLON, VRClubAudioCrowd: window.VRClubAudioCrowd, log: { warn() {} },
        setTimeout: fn => { const id = ++timerId; timers.set(id, fn); return id; },
        clearTimeout: id => timers.delete(id)
    });
    vm.runInContext(crowdSource, context, { filename: 'js/club/11-crowd.js' });
    const club = Object.assign(Object.create(window.VRClubCrowd.prototype), window.GashouderVenue, {
        venueId: 'gashouder',
        gashouderPreset: 'techno',
        tierSettings: { crowdSize: 14, guestSize: 0 },
        gashouderCrowdOverride: 200,
        _crowdSlots: window.GashouderVenue.gashouderCrowdSlots.call(window.GashouderVenue, id => id),
        _crowdSourceContainers: Object.fromEntries(window.GASHOUDER_VENUE.crowdSources.map(id => [id, {}])),
        _availableCrowdSources: [{}],
        _characterStyles: { loading: null },
        npcAvatars: [],
        disposedNames: [],
        _topUpCrowdSources() {},
        _spawnGuestsTo() { this.guestSpawnCalls = (this.guestSpawnCalls || 0) + 1; },
        _refreshContactShadows() {},
        _disposeCharacterNPC(npc) { this.disposedNames.push(npc.name); },
        _spawnAvatar(source, name) {
            this.npcAvatars.push({ name, root: { setEnabled() {} } });
            return {};
        }
    });
    club._applyCrowdSize();
    assert.equal(club.npcAvatars.length, 25);
    while (timers.size) {
        const [id, tick] = timers.entries().next().value;
        timers.delete(id);
        const before = club.npcAvatars.length;
        tick();
        assert.ok(club.npcAvatars.length - before <= 1, 'at most one extra dancer per timer');
    }
    assert.equal(club.npcAvatars.length, 200);
    assert.equal(new Set(club.npcAvatars.map(npc => npc.name)).size, 200);

    club._characterStyles.loading = 'diverse';
    club.gashouderCrowdOverride = 24;
    const guestSpawnCalls = club.guestSpawnCalls;
    club._applyCrowdSize();
    assert.equal(club.npcAvatars.length, 200, 'style replacement retains its actor snapshot');
    assert.equal(club.guestSpawnCalls, guestSpawnCalls, 'style replacement also defers guest additions');
    club._characterStyles.loading = null;
    club._applyCrowdSize();
    assert.equal(club.npcAvatars.length, 24);
    assert.equal(club.disposedNames.length, 176);
    assert.equal(timers.size, 0, 'lowering the target cancels pending additions');

    club.gashouderCrowdOverride = 40;
    club._applyCrowdSize();
    assert.equal(club.npcAvatars.length, 25);
    club.gashouderCrowdOverride = 14;
    club._applyCrowdSize();
    assert.equal(club.npcAvatars.length, 14);
    assert.equal(club.disposedNames.length, 187);
    assert.equal(timers.size, 0);

    const errors = [];
    club.showErrorMessage = message => errors.push(message);
    club._spawnAvatar = () => { throw new Error('allocation failed'); };
    club.gashouderCrowdOverride = 40;
    assert.doesNotThrow(() => club._applyCrowdSize());
    assert.match(errors[0], /could not be created/i);
    assert.equal(timers.size, 0, 'a failed spawn does not retry indefinitely');
});

test('Gashouder model configuration excludes unrelated NOCTURNE props and relocates its rig', () => {
    const window = loadVenue({ BABYLON });
    const club = Object.assign({}, window.GashouderVenue, { gashouderPreset: 'techno' });
    const configs = {
        dj_console: { placement: { centerZ: -18.62, bottomY: 1.42 } },
        dj_monitor: { placement: { centerZ: -18.22, bottomY: 1.42 } },
        pa_speaker_left: { placement: { centerZ: -11, topY: 8.4 }, rigging: { anchorY: 8.4 } },
        pa_speaker_right: { placement: { centerZ: -11, topY: 8.4 }, rigging: { anchorY: 8.4 } },
        bass_bin_left: {},
        bass_bin_right: {},
        bar_stool: { placement: { centerX: 9.2, centerZ: -12.9 } }
    };

    const selected = club.configureGashouderModelConfigs(configs);
    const stage = window.GASHOUDER_VENUE.stage;
    const trussRadius = window.GASHOUDER_VENUE.rig.radius;
    assert.deepEqual(Object.keys(selected).sort(), [
        'bar_stool', 'bass_bin_left', 'bass_bin_rear_left', 'bass_bin_rear_right', 'bass_bin_right',
        'dj_console', 'dj_monitor',
        'pa_speaker_left', 'pa_speaker_rear_left', 'pa_speaker_rear_right', 'pa_speaker_right'
    ]);
    // Both front and rear PA speakers sit right on the 15.5 m circular event truss
    assert.ok(Math.abs(Math.hypot(selected.pa_speaker_left.placement.centerX, selected.pa_speaker_left.placement.centerZ) - trussRadius) < 0.08);
    assert.ok(Math.abs(Math.hypot(selected.pa_speaker_rear_left.placement.centerX, selected.pa_speaker_rear_left.placement.centerZ) - trussRadius) < 0.08);
    assert.ok(Math.abs(Math.hypot(selected.pa_speaker_rear_right.placement.centerX, selected.pa_speaker_rear_right.placement.centerZ) - trussRadius) < 0.08);
    // Rear PA speakers face inward (-Z) across the hall rather than outward into the brick wall
    const rearLeftMatrix = BABYLON.Matrix.RotationYawPitchRoll(
        selected.pa_speaker_rear_left.rotation.y,
        selected.pa_speaker_rear_left.rotation.x,
        selected.pa_speaker_rear_left.rotation.z
    );
    const rearLeftForward = BABYLON.Vector3.TransformNormal(new BABYLON.Vector3(0, 0, -1), rearLeftMatrix);
    assert.ok(rearLeftForward.z < -0.5 && rearLeftForward.y < -0.2,
        `rear left PA aims inward & downward across the floor, got (${rearLeftForward.x.toFixed(2)}, ${rearLeftForward.y.toFixed(2)}, ${rearLeftForward.z.toFixed(2)})`);
    assert.equal(selected.bass_bin_rear_left.hangFrom, 'pa_speaker_rear_left');
    assert.equal(selected.bass_bin_rear_right.hangFrom, 'pa_speaker_rear_right');
    assert.ok(stage.consoleZ > stage.z, 'the DJ setup sits in the stage front half');
    assert.ok(stage.consoleZ - 0.6 > stage.z - stage.depth / 2, 'the table remains on the stage');
    assert.ok(stage.consoleZ + 0.6 < stage.z + stage.depth / 2, 'the table clears the stage edge');
    // DJ console sits in the operator's rear half of the table so the DJ stands cleanly behind the table face
    assert.equal(selected.dj_console.placement.centerZ, stage.consoleZ - 0.28);
    assert.equal(selected.dj_console.placement.bottomY, stage.consoleTop);
    assert.equal(selected.pa_speaker_left.rigging.anchorY, window.GASHOUDER_VENUE.rig.centreY);
    assert.equal(configs.dj_console.placement.centerZ, -18.62);
    assert.equal(configs.dj_monitor.placement.centerZ, -18.22);
    assert.equal(configs.pa_speaker_left.rigging.anchorY, 8.4);
    assert.equal(configs.bar_stool.placement.centerX, 9.2);
    const first = club.gashouderSeatingLayout()[0].stools[0];
    assert.equal(selected.bar_stool.placement.centerX, first.x);
    assert.equal(selected.bar_stool.placement.centerZ, first.z);

    club.gashouderPreset = 'architectural';
    assert.deepEqual(Object.keys(club.configureGashouderModelConfigs(configs)), ['bar_stool']);
});

test('nobody in the Gashouder stands on the Dance Floor viewpoint', () => {
    const window = loadVenue();
    const club = Object.assign({}, window.GashouderVenue);
    const view = window.GASHOUDER_VENUE.danceFloorView;
    for (const person of [...club.gashouderCrowdSlots(() => 0), ...club.gashouderGuestSlots(() => 0)]) {
        assert.ok(Math.hypot(person.x - view.x, person.z - view.z) >= 1.5, `${person.x}, ${person.z}`);
    }
});

test('Gashouder seating clears the stage, entrances, wall, guests and all 200 dancers', () => {
    const window = loadVenue();
    const club = Object.assign({}, window.GashouderVenue);
    const { dimensions, stage, vrEntry } = window.GASHOUDER_VENUE;
    const layout = club.gashouderSeatingLayout();
    const people = [...club.gashouderCrowdSlots(() => 0), ...club.gashouderGuestSlots(() => 0)];
    assert.equal(layout.length, 3);
    assert.equal(people.length, 206);
    const ids = new Set();
    for (const table of layout) {
        assert.equal(table.stools.length, 2);
        for (const place of [table, ...table.stools]) {
            assert.ok(Math.hypot(place.x, place.z) + 1 < dimensions.innerRadius);
            assert.ok(Math.hypot(place.x - vrEntry.x, place.z - vrEntry.z) > 3);
            assert.ok(Math.hypot(place.x, place.z + dimensions.innerRadius - 0.35) > 3);
            assert.ok(Math.abs(place.x - stage.x) > stage.width / 2 + 1 ||
                Math.abs(place.z - stage.z) > stage.depth / 2 + 1);
            for (const person of people) {
                assert.ok(Math.hypot(place.x - person.x, place.z - person.z) > 1.4);
            }
        }
        for (const stool of table.stools) {
            assert.ok(!ids.has(stool.id));
            ids.add(stool.id);
            const dx = stage.x - stool.x, dz = stage.z - stool.z;
            assert.ok(Math.abs(Math.atan2(dx, dz) - stool.facing) < 1e-10);
            assert.ok(Math.hypot(stool.viewX, stool.viewZ) + 0.5 < dimensions.innerRadius);
            const side = Math.abs((table.x - stool.x) * dz - (table.z - stool.z) * dx) / Math.hypot(dx, dz);
            assert.ok(side > 0.39, 'the table does not obscure the stage direction');
        }
    }
});

test('Gashouder reports a missing stool model without creating unusable seats', async () => {
    const warnings = [], notices = [], blocks = [];
    const window = loadVenue({ log: { warn: (...args) => warnings.push(args) } });
    const club = Object.assign({}, window.GashouderVenue, {
        modelLoadPromise: Promise.resolve(),
        modelLoader: { loadedModels: {} },
        materialFactory: { getPreset: () => ({}) },
        _dressingBuilder: () => ({ group: () => ({}), cylinder() {}, finish() {} }),
        _collisionBlock: name => blocks.push(name),
        showToast: text => notices.push(text)
    });
    club.createGashouderSeating();
    await club.modelLoadPromise;
    assert.equal(warnings.length, 1);
    assert.match(notices[0], /seating could not be loaded/i);
    assert.equal(blocks.length, 3);
    assert.ok(blocks.every(name => name.startsWith('gashouderTableBlock')));
});

test('the architectural shell, roof panels, stage, and event truss build with Babylon', () => {
    const window = loadVenueMethods();
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const materials = new Map();
    const appliedTextures = [];
    const uvScales = new Map();
    const club = Object.assign({}, window.GashouderVenue, window.Mezzanine, {
        scene,
        materialFactory: {
            createPBRMaterial(name) {
                return new BABYLON.StandardMaterial(name, scene);
            },
            getPreset(name) {
                if (!materials.has(name)) materials.set(name, new BABYLON.StandardMaterial(name, scene));
                return materials.get(name);
            }
        },
        concreteTextures: {
            walls: { type: 'walls' }, ceiling: { type: 'ceiling' },
            steelDeck: { type: 'deck' }, steelPanel: { type: 'panel' }
        },
        textureLoader: {
            applyTexturesToMaterial(material, textures) {
                appliedTextures.push([material.name, textures.type]);
            }
        },
        _emissive(name) { return new BABYLON.StandardMaterial(name, scene); },
        _applyWorldUVs(mesh, size) { uvScales.set(mesh.name, size); }
    });

    try {
        club.createGashouderArchitecture();
        club.createGashouderStage();
        club.createGashouderEventTruss();

        const wall = scene.getMeshByName('gashouderBrickShell');
        assert.ok(wall?.checkCollisions);
        assert.ok(scene.getMeshByName('gashouderRoofPanels')?.getTotalVertices() > 0);
        assert.ok(appliedTextures.some(([name, type]) => name === 'ceiling' && type === 'ceiling'),
            'the conical Gashouder ceiling must reuse the loaded brushed-concrete PBR maps');
        assert.ok(appliedTextures.some(([name, type]) => name === 'brick' && type === 'walls'),
            'the Gashouder shell must retain its textured brick surface');
        assert.ok(scene.getMeshByName('gashouderRadialRoofTrusses'));
        assert.ok(scene.getMeshByName('gashouderCircularRoofRings'));
        const rings = scene.getMeshByName('gashouderCircularRoofRings');
        const ringBounds = rings.getBoundingInfo().boundingBox;
        assert.ok(ringBounds.minimumWorld.y > 9.7 && ringBounds.maximumWorld.y < 14.5,
            'roof rings stay horizontal at roof height');
        const ringPositions = rings.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        const ringNormals = rings.getVerticesData(BABYLON.VertexBuffer.NormalKind);
        const ringUvs = rings.getVerticesData(BABYLON.VertexBuffer.UVKind);
        const ringIndices = rings.getIndices();
        const radii = [3.2, 8.5, 14.2, 19.5, window.GASHOUDER_VENUE.dimensions.innerRadius];
        const sweep = 128, section = 32, verticesPerRing = (sweep + 1) * (section + 1);
        assert.equal(rings.getTotalIndices() / 3, radii.length * sweep * section * 2);
        assert.equal(rings.getTotalVertices(), radii.length * verticesPerRing);
        for (const [ringIndex, radius] of radii.entries()) {
            const thickness = ringIndex === radii.length - 1 ? 0.28 : 0.2;
            const original = BABYLON.VertexData.CreateTorus({ diameter: radius * 2, thickness, tessellation: sweep });
            const height = 14.5 - 4.5 * radius / window.GASHOUDER_VENUE.dimensions.innerRadius;
            for (let i = 0; i <= sweep; i++) {
                for (let j = 0; j <= section; j++) {
                    const actual = ringIndex * verticesPerRing + i * (section + 1) + j;
                    const expected = i * (sweep + 1) + j * 4;
                    for (let axis = 0; axis < 3; axis++) {
                        assert.ok(Math.abs(ringPositions[actual * 3 + axis] -
                            original.positions[expected * 3 + axis] - (axis === 1 ? height : 0)) < 0.00001);
                        assert.ok(Math.abs(ringNormals[actual * 3 + axis] - original.normals[expected * 3 + axis]) < 0.00001);
                    }
                    for (let axis = 0; axis < 2; axis++) {
                        assert.ok(Math.abs(ringUvs[actual * 2 + axis] - original.uvs[expected * 2 + axis]) < 0.00001);
                    }
                    if (i < sweep && j < section) {
                        const next = actual + section + 1;
                        const index = (ringIndex * sweep * section + i * section + j) * 6;
                        assert.deepEqual(Array.from(ringIndices.slice(index, index + 6)),
                            [actual, actual + 1, next, actual + 1, next + 1, next]);
                    }
                }
            }
            assert.ok(thickness / 2 * (1 - Math.cos(Math.PI / section)) < 0.0007,
                'tube silhouette differs from a circle by less than 0.7 mm');
        }
        assert.ok(scene.getMeshByName('gashouderMainStage')?.checkCollisions);
        assert.deepEqual(appliedTextures, [
            ['brick', 'walls'], ['ceiling', 'ceiling'],
            ['gashouderStageDeckMat', 'deck'], ['gashouderStagePanelMat', 'panel']
        ]);
        assert.equal(scene.getMeshByName('gashouderMainStage').material.name, 'gashouderStageDeckMat');
        const stairs = scene.getMeshByName('gashouderStageStairs');
        assert.ok(stairs, 'all 24 side-stair treads merge into one draw');
        assert.equal(stairs.subMeshes.length, 1);
        assert.equal(stairs.material, scene.getMeshByName('gashouderMainStage').material);
        assert.equal(stairs.collisionGroup, 2);
        assert.ok(stairs.checkCollisions);
        assert.equal(scene.getMeshByName('gashouderStageTop').material, scene.getMeshByName('gashouderMainStage').material);
        assert.equal(uvScales.get('gashouderMainStage'), 1);
        assert.equal(uvScales.get('gashouderStageStairLeft0'), 1);
        assert.equal(uvScales.get('gashouderStageGirder'), 1.5);
        assert.ok(scene.getMeshByName('gashouderStageTop')?.checkCollisions);
        assert.equal(scene.meshes.filter(mesh => /^gashouderStageStair(?:Left|Right)\d+$/.test(mesh.name)).length, 0,
            'individual stair tread meshes must be merged rather than kept as 24 separate draws');
        const deck = scene.getMeshByName('gashouderMainStage');
        deck.computeWorldMatrix(true);
        assert.ok(deck.getBoundingInfo().boundingBox.minimumWorld.y > 1.7);
        assert.ok(scene.getMeshByName('gashouderStageSupports')?.checkCollisions);
        assert.equal(scene.getMeshByName('gashouderStageSupports').material.name, 'gashouderStagePanelMat');
        assert.ok(scene.getMeshByName('gashouderStageRails')?.checkCollisions);
        const rails = scene.getMeshByName('gashouderStageRails');
        const frontRay = new BABYLON.Ray(new BABYLON.Vector3(0, 2.85, -14), new BABYLON.Vector3(0, 0, -1), 3);
        assert.equal(frontRay.intersectsMesh(rails, false).hit, false, 'there is no guardrail in front of the DJ');
        const railPositions = rails.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        for (let i = 0; i < railPositions.length; i += 3) {
            assert.ok(Math.abs(railPositions[i]) >= 8.9, 'only the side stairs have rails');
        }
        const stageCfg = window.GASHOUDER_VENUE.stage;
        const outerX = stageCfg.width / 2 + stageCfg.stairSteps * stageCfg.stairDepth;
        for (const side of [-1, 1]) {
            for (let i = 0; i < stageCfg.stairSteps; i++) {
                const stepX = stageCfg.x + side * (outerX - (i + 0.5) * stageCfg.stairDepth);
                const stepRay = new BABYLON.Ray(new BABYLON.Vector3(stepX, 3, stageCfg.stairZ), new BABYLON.Vector3(0, -1, 0), 4);
                const hit = stepRay.intersectsMesh(stairs, false);
                assert.equal(hit.hit, true, `merged stair tread ${side < 0 ? 'Left' : 'Right'}${i} must be present`);
                assert.ok(Math.abs(hit.pickedPoint.y - (i + 1) * 0.15) < 1e-4);
            }
        }
        assert.equal(scene.getMeshByName('gashouderRoofHub'), null, 'roof hub merges into radial roof steelwork');
        assert.equal(scene.getMeshByName('gashoudermainDoorFrame'), null, 'door frames merge into roof steelwork');
        assert.ok(scene.getMeshByName('gashouderloadingDoor').isAnInstance, 'second doorway leaf instances the primary door');
        assert.ok(scene.getMeshByName('gashouderStageNosings'));
        assert.equal(scene.getMeshByName('gashouderLowClearanceSign'), null);
        assert.ok(scene.getMeshByName('gashouderCircularEventTruss'));
        assert.ok(scene.getMeshByName('gashouderEventTrussBracing')?.getTotalVertices() > 0);
        assert.ok(scene.getMeshByName('gashouderRigHoistMotors')?.getTotalVertices() > 0,
            'the circular and stage trusses carry merged motor housings');
        assert.equal(scene.getMeshByName('gashouderHoistHousing_0'), null,
            'individual hoist parts are merged instead of adding draw calls');

        const doorwayRay = new BABYLON.Ray(new BABYLON.Vector3(0, 2, 0), BABYLON.Vector3.Forward(), 40);
        assert.equal(doorwayRay.intersectsMesh(wall, false).hit, false, 'the main doorway remains open at walking height');
        for (const kind of ['main', 'loading']) {
            const door = scene.getMeshByName(`gashouder${kind}Door`);
            const direction = kind === 'main' ? BABYLON.Vector3.Forward() : BABYLON.Vector3.Backward();
            const ray = new BABYLON.Ray(new BABYLON.Vector3(0, 2, 0), direction, 30);
            assert.ok(door.checkCollisions && ray.intersectsMesh(door, false).hit,
                `${kind} doorway is closed rather than leading into the void`);
        }
        const lintelRay = new BABYLON.Ray(new BABYLON.Vector3(0, 5, 0), BABYLON.Vector3.Forward(), 40);
        assert.equal(lintelRay.intersectsMesh(wall, false).hit, true, 'the door lintel closes the opening above 4 m');

        const jointAngle = -Math.PI + Math.PI / window.GASHOUDER_VENUE.dimensions.structuralBays;
        const jointRay = new BABYLON.Ray(new BABYLON.Vector3(0, 5, 0),
            new BABYLON.Vector3(Math.sin(jointAngle), 0, Math.cos(jointAngle)), 40);
        assert.equal(jointRay.intersectsMesh(wall, false).hit, true, 'brick piers close the panel joints');
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('Gashouder closed doors contain tracked and queued headset positions', () => {
    const window = loadVenueMethods();
    const club = Object.assign({}, window.Mezzanine, { venueId: 'gashouder' });
    const camera = {
        position: new BABYLON.Vector3(0, 1.7, 28),
        ellipsoid: new BABYLON.Vector3(0.25, 0.5, 0.25),
        _deferOnly: true,
        _deferredUpdated: true,
        _deferredPositionUpdate: new BABYLON.Vector3(0, 1.7, -28)
    };
    club._containLEDWall(camera);
    assert.ok(camera.position.z < 26 && camera.position.z > 25);
    assert.ok(camera._deferredPositionUpdate.z > -26 && camera._deferredPositionUpdate.z < -25);
    camera.position.set(3, 1.7, 25.9);
    camera._deferredUpdated = false;
    club._containLEDWall(camera);
    assert.equal(camera.position.z, 25.9, 'door containment does not alter other wall positions');
});

test('Gashouder optical rays stop at the curved LED backdrop and DJ table', () => {
    const window = loadVenueMethods();
    const wall = window.GASHOUDER_VENUE.rig.ledWall;
    const club = Object.assign(Object.create(window.VRClubEffects.prototype), {
        venueId: 'gashouder',
        _ledWallCollider: { _curveMeta: {
            width: 2 * wall.curveRadius * Math.sin(wall.cols * wall.panelWidth / (2 * wall.curveRadius)),
            centerZ: wall.centerZ,
            curveRadius: wall.curveRadius,
            baseY: wall.baseY,
            height: wall.rows * wall.panelHeight
        } }
    });
    const hit = {};
    club._intersectRoomInterior(0, 5, 0, 0, 0, -1, hit);
    assert.ok(Math.abs(hit.pz - wall.centerZ) < 1e-6);
    assert.ok(hit.nz > 0.99);
    club._intersectRoomInterior(0, 5, window.GASHOUDER_VENUE.stage.consoleZ, 0, -1, 0, hit);
    assert.equal(hit.py, window.GASHOUDER_VENUE.stage.consoleTop);
    assert.equal(hit.ny, 1);
    club._intersectRoomInterior(4, 5, window.GASHOUDER_VENUE.stage.consoleZ, 0, -1, 0, hit);
    assert.ok(Math.abs(hit.py - window.GASHOUDER_VENUE.stage.height) < 1e-6,
        'rays outside the table still hit the stage');
});

test('Gashouder enables owner headset VR, pre-seeds its podcast sources, and builds the stage VJ desk + DJ FX', async () => {
    const paymentSource = readFileSync(new URL('../js/paymentGate.js', import.meta.url), 'utf8');
    const audioUtilsSource = readFileSync(new URL('../js/audioUtils.js', import.meta.url), 'utf8');
    const musicSource = readFileSync(new URL('../js/musicLibrary.js', import.meta.url), 'utf8');
    const vjDeskSource = readFileSync(new URL('../js/vjDesk.js', import.meta.url), 'utf8');

    for (const host of ['gashouder.mitwee.nl', 'gashouder-vr.pages.dev', 'preview.gashouder-vr.pages.dev']) {
        const payCtx = vm.createContext({
            window: { location: { hostname: host } },
            AbortSignal
        });
        vm.runInContext(paymentSource, payCtx);
        assert.equal(payCtx.window.VRPayment.canEnterVR(), true, `${host} allows owner VR entry`);
        assert.equal(payCtx.window.VRPayment.hasEntitlement(), true, `${host} grants development entitlement`);
    }

    const hernanFeed = `<rss><channel>
        <item><title>Resident 1002</title><enclosure type="audio/mpeg" url="https://mcdn.podbean.com/resident-1002.mp3"/></item>
        <item><title>Resident 1001</title><enclosure type="audio/mpeg" url="https://mcdn.podbean.com/resident-1001.mp3"/></item>
    </channel></rss>`;
    const meleraFeed = `<rss><channel>
        <item><title>Miss Melera ° Colourizon 169</title><enclosure type="audio/mpeg" url="https://vrclub-network-dev.garfieldapp.workers.dev/podcast/colourizon/stream/2421312102-missmelera-colourizon-169.mp3"/></item>
        <item><title>Miss Melera ° Colourizon 168</title><enclosure type="audio/mpeg" url="https://vrclub-network-dev.garfieldapp.workers.dev/podcast/colourizon/stream/2407530030-missmelera-colourizon-168.mp3"/></item>
    </channel></rss>`;

    const plays = [];
    const musicCtx = vm.createContext({
        URL,
        TextDecoder,
        window: { location: { href: 'https://gashouder.mitwee.nl/', hostname: 'gashouder.mitwee.nl' } },
        console: { warn() {} }
    });
    vm.runInContext(audioUtilsSource, musicCtx);
    vm.runInContext(musicSource, musicCtx);

    const club = {
        venueId: 'gashouder',
        showErrorMessage() {},
        guardHostControl: () => true,
        startAudioStream: async (...args) => { club._audioStreamUrl = args[0]; plays.push(args); },
        getPlaybackInfo: () => ({ seekable: true, position: 0, duration: 3600, playing: true })
    };
    const storage = { getItem: () => null, setItem() {} };
    const library = new musicCtx.window.MusicLibrary(club, storage, {
        getRelay: () => 'wss://vrclub-network-dev.garfieldapp.workers.dev',
        fetchBuffer: async url => {
            if (url.includes('/soundcloud/resolve?url=')) {
                return new TextEncoder().encode(JSON.stringify({
                    path: '/soundcloud/stream/2280237869-adambeyer-dcr814-drumcode-radio.mp3',
                    title: 'DCR814 - Drumcode Radio Live - Bart Skils live from Input, Barcelona by adambeyer'
                })).buffer;
            }
            return new TextEncoder().encode(url.includes('colourizon/feed.xml') ? meleraFeed : hernanFeed).buffer;
        }
    });

    assert.equal(library.items.length, 3);
    assert.equal(library.items[0].name, 'Resident by Hernan Cattaneo');
    assert.equal(library.items[1].name, 'Colourizon by Miss Melera');
    assert.equal(library.items[2].name, 'Bart Skils · Drumcode Radio 814');

    const savedDefaults = JSON.stringify({
        items: [
            { url: 'https://podcast.hernancattaneo.com/feed.xml', name: 'Resident by Hernan Cattaneo' },
            { url: 'https://soundcloud.com/missmelera/latest', name: 'Colourizon by Miss Melera' }
        ],
        selected: 1
    });
    const migrated = new musicCtx.window.MusicLibrary(club, {
        getItem: key => key === musicCtx.window.MusicLibrary.KEY ? savedDefaults : null,
        setItem() {}
    }, { getRelay: () => 'wss://vrclub-network-dev.garfieldapp.workers.dev', fetchBuffer: async () => new ArrayBuffer(0) });
    assert.equal(migrated.items.length, 3, 'existing untouched Gashouder defaults gain the new source');
    assert.equal(migrated.selected, 1, 'adding the new source preserves the current selection');

    await library.play();
    assert.equal(plays[0][0], 'https://mcdn.podbean.com/resident-1002.mp3');
    assert.equal(club.nowPlayingLabel, 'Resident 1002');

    library.select(1);
    await library.play();
    assert.equal(plays[1][0], 'https://vrclub-network-dev.garfieldapp.workers.dev/podcast/colourizon/stream/2421312102-missmelera-colourizon-169.mp3');
    assert.equal(club.nowPlayingLabel, 'Miss Melera ° Colourizon 169');

    library.select(2);
    await library.play();
    assert.equal(plays[2][0], 'https://vrclub-network-dev.garfieldapp.workers.dev/soundcloud/stream/2280237869-adambeyer-dcr814-drumcode-radio.mp3');
    assert.equal(club.nowPlayingLabel, 'DCR814 - Drumcode Radio Live - Bart Skils live from Input, Barcelona by adambeyer');

    const venueWin = loadVenueMethods();
    vm.runInContext(vjDeskSource, vm.createContext({ window: venueWin, BABYLON, performance }));
    let deskArgs = null;
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    try {
        const stageClub = Object.assign({}, venueWin.GashouderVenue, venueWin.Mezzanine, venueWin.VJDesk, {
            venueId: 'gashouder',
            scene,
            materialFactory: {
                createPBRMaterial(name) { return new BABYLON.StandardMaterial(name, scene); },
                getPreset(name) { return new BABYLON.StandardMaterial(name, scene); }
            },
            _emissive(name) { return new BABYLON.StandardMaterial(name, scene); },
            _applyWorldUVs() {},
            createVJDesk(args) { deskArgs = args; },
            _playerCamera: () => ({ position: new BABYLON.Vector3(0, 3.5, venueWin.GASHOUDER_VENUE.stage.consoleZ - 1.2) })
        });
        stageClub.createGashouderStage();
        assert.deepEqual({ ...deskArgs }, {
            top: venueWin.GASHOUDER_VENUE.stage.consoleTop,
            frontZ: venueWin.GASHOUDER_VENUE.stage.consoleZ - 0.6
        });
        assert.equal(stageClub._operatorAtVJDesk(), true, 'operator standing behind the Gashouder DJ console is recognized at the VJ desk');
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('stage walking levels and spotlight surface hits follow Gashouder geometry', () => {
    const window = loadVenueMethods();
    const walking = Object.assign({}, window.Mezzanine, { venueId: 'gashouder' });
    for (const side of [-1, 1]) {
        assert.equal(walking._walkSurfaceLevel(side * 12.59, -16.8, 0), 0.15);
        assert.equal(walking._walkSurfaceLevel(side * 10.95, -16.8, 0.75), 0.9);
        assert.equal(walking._walkSurfaceLevel(side * 9.01, -16.8, 1.65), 1.8);
        assert.equal(walking._walkSurfaceLevel(side * 9.01, -16.8, 0), 0, 'floor-level players cannot snap onto upper stairs');
    }
    assert.equal(walking._walkSurfaceLevel(0, -14.9, 0), 0);
    assert.equal(walking._walkSurfaceLevel(0, -20, 0), 0, 'the space under the deck stays on the floor');
    assert.equal(walking._walkSurfaceLevel(0, -20, 1.8), 1.8);
    assert.equal(walking._walkSurfaceLevel(10, -20, 1.8), 0);

    const lighting = Object.create(window.VRClubAnimationFixtures.prototype);
    lighting.venueId = 'gashouder';
    const spot = { basePos: new BABYLON.Vector3(0, 5, 0) };
    const wallHit = lighting._resolveSpotSurfaceHit(spot, new BABYLON.Vector3(1, 0, 0));
    assert.equal(wallHit.hitSurface, 'curvedWall');
    assert.ok(Math.abs(wallHit.surfaceIntersection.x - window.GASHOUDER_VENUE.dimensions.innerRadius) < 0.1);
    assert.ok(wallHit.surfaceNormal.x < 0);

    spot.basePos.set(0, 10, -20);
    const stageHit = lighting._resolveSpotSurfaceHit(spot, new BABYLON.Vector3(0, -1, 0));
    assert.equal(stageHit.hitSurface, 'floor');
    assert.ok(Math.abs(stageHit.surfaceIntersection.y - window.GASHOUDER_VENUE.stage.height) < 1e-4);

    // Verify mirror-ball reflections populate valid finite world positions & ray lengths in Gashouder
    const spotMatrices = new Float32Array(32 * 16);
    const rayMatrices = new Float32Array(16 * 16);
    const rayOrigins = new Float32Array(16 * 3);
    const rayDirections = new Float32Array(16 * 3);
    const rayLengths = new Float32Array(16);
    const rayStrengths = new Float32Array(16);
    const directions = new Float32Array(32 * 2);
    for (let i = 0; i < 32; i++) {
        directions[i * 2] = i * 0.6;
        directions[i * 2 + 1] = Math.acos(1 - 2 * ((i + 0.5) / 32));
    }
    const mirrorClub = Object.assign(Object.create(window.VRClubEffects.prototype), {
        venueId: 'gashouder',
        mirrorBall: { position: new BABYLON.Vector3(0, 8.8, 0) },
        mirrorBallRotation: 0.25,
        mirrorBallSpotlightColor: new BABYLON.Color3(1, 0.4, 0.8),
        masterIntensity: 1,
        smokeActive: true,
        fogIntensity: 1.4,
        tierSettings: { mirrorSpots: 32, mirrorRays: 16 },
        mirrorReflectionBatch: {
            spots: { thinInstanceCount: 0, thinInstanceBufferUpdated() {} },
            rays: { thinInstanceCount: 0, thinInstanceBufferUpdated() {} },
            spotMat: { emissiveColor: new BABYLON.Color3() },
            rayMat: { emissiveColor: new BABYLON.Color3(), alpha: 0 },
            spotMatrices,
            rayMatrices,
            rayOrigins,
            rayDirections,
            rayLengths,
            rayStrengths,
            rayCount: 0,
            directions,
            hit: { t: 0, px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 0 }
        }
    });
    mirrorClub._updateMirrorReflectionBatch();
    assert.ok(Array.from(spotMatrices).every(Number.isFinite), 'Gashouder mirror reflection spots have finite matrices (no NaN)');
    assert.ok(Array.from(rayMatrices).every(Number.isFinite), 'Gashouder mirror outgoing rays have finite matrices (no NaN)');
    assert.ok(Array.from(rayOrigins).every(Number.isFinite) && Array.from(rayDirections).every(Number.isFinite),
        'smoke reflection samples have finite ray origins and directions');
    assert.ok(Array.from(rayLengths).some(length => length > 0) && Array.from(rayStrengths).some(strength => strength > 0),
        'valid mirror rays are available to the smoke sampler');
    assert.ok(Math.hypot(spotMatrices[12], spotMatrices[14]) > 1, 'Gashouder mirror spots project onto arena surfaces');
    assert.ok(stageHit.surfaceBounds);

    // Regression test: long-running air particle lighting must flush subnormal floats to 0 and never produce Infinity/NaN
    const airClub = Object.assign(Object.create(window.VRClubAnimationCore.prototype), {
        venueId: 'gashouder',
        scene: { getFrameId: () => 42, activeCamera: { position: new BABYLON.Vector3(0, 1.7, 5) } },
        engine: { getDeltaTime: () => 16.667 },
        lightsActive: true,
        masterIntensity: 1,
        currentSpotColor: new BABYLON.Color3(0.8, 0, 1),
        spotlights: [{
            _photoPos: new BABYLON.Vector3(0, 10, 0),
            _photoDir: new BABYLON.Vector3(0, -1, 0),
            _photoIntensity: 40,
            _photoAngle: 0.5,
            _surfaceHit: { centerDistanceToSurface: 10 }
        }]
    });
    const testParticles = [
        { position: new BABYLON.Vector3(0, 5, 0), size: 1.5, color: new BABYLON.Color4(0.5, 0.5, 0.6, 0.04) },
        { position: new BABYLON.Vector3(14, 6, 8), size: 1.5, color: new BABYLON.Color4(0.5, 0.5, 0.6, 0.04) }
    ];
    // Step 1: particle 0 is inside beam, then moves outside and decays for 5000 frames (previously underflowed to 3e-323 -> Infinity/NaN)
    airClub._lightAirParticles(testParticles, 'haze');
    testParticles[0].position.set(15, 6, 8);
    for (let f = 1; f <= 5000; f++) {
        airClub.scene.getFrameId = () => 42 + f;
        airClub._lightAirParticles(testParticles, 'haze');
    }
    for (const p of testParticles) {
        assert.ok(
            Number.isFinite(p.color.r) && Number.isFinite(p.color.g) &&
            Number.isFinite(p.color.b) && Number.isFinite(p.color.a),
            `particle color remained finite after 5000 decay frames: ${JSON.stringify(p.color)}`
        );
    }
});

test('Gashouder keeps DJ legs clear of the table, preserves full rear-hall & stage-monitor spatial audio, and omits water self-service', () => {
    const audioSource = readFileSync(new URL('../js/club/11-audio.js', import.meta.url), 'utf8');
    const avatarsSource = readFileSync(new URL('../js/club/11-avatars.js', import.meta.url), 'utf8');
    const audioUtilsSource = readFileSync(new URL('../js/audioUtils.js', import.meta.url), 'utf8');
    const citySource = readFileSync(new URL('../js/cityDistrict.js', import.meta.url), 'utf8');
    const dressingSource = readFileSync(new URL('../js/venueDressing.js', import.meta.url), 'utf8');
    const venueSrc = readFileSync(new URL('../js/gashouderVenue.js', import.meta.url), 'utf8');
    const sessionSource = readFileSync(new URL('../js/sessionExperience.js', import.meta.url), 'utf8');

    const babylonStub = {
        ...BABYLON,
        DynamicTexture: class extends BABYLON.Texture {
            constructor(name, _size, s) { super(null, s); this.name = name; }
            getContext() { return { fillRect() {}, fillText() {} }; }
            update() {}
        }
    };
    const window = { BABYLON: babylonStub, performance };
    const ctx = vm.createContext({
        window,
        BABYLON: babylonStub,
        Math, Number, Object, Array, Set, Map, Float32Array, Uint8Array, Promise,
        performance,
        log: { info() {}, warn() {}, error() {}, debug() {} },
        CLUB_POSITIONS: { paSpeakers: { left: { x: -10, y: 8.4, z: -16 }, right: { x: 10, y: 8.4, z: -16 } } }
    });
    window.window = window;
    vm.runInContext('class VRClubUI {} class VRClubAudioBase {}', ctx);
    vm.runInContext(`${audioUtilsSource}\nwindow.AudioUtils = AudioUtils;`, ctx);
    vm.runInContext(citySource, ctx);
    vm.runInContext(dressingSource, ctx);
    vm.runInContext(venueSrc, ctx);
    vm.runInContext(sessionSource, ctx);
    vm.runInContext(`${audioSource}\nwindow.VRClubAudio = VRClubAudio;`, ctx);
    vm.runInContext(`${avatarsSource}\nwindow.VRClubAvatars = VRClubAvatars;`, ctx);

    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    try {
        // 1. DJ table & console clearance: DJ stands behind the table's rear (-Z) face with zero leg overlap
        const stage = window.GASHOUDER_VENUE.stage;
        const tableRearZ = stage.consoleZ - 0.6; // -19.8
        const consoleMesh = BABYLON.MeshBuilder.CreateBox('console_final', { width: 1.02, height: 0.12, depth: 0.54 }, scene);
        consoleMesh.position.set(0, stage.consoleTop + 0.06, stage.consoleZ - 0.28);
        consoleMesh.computeWorldMatrix(true);

        const avatarClub = Object.assign(Object.create(window.VRClubAvatars.prototype), {
            venueId: 'gashouder',
            scene
        });
        const desk = avatarClub._djDesk();
        const djStandingZ = desk.near - 0.18;
        assert.ok(djStandingZ <= tableRearZ - 0.15,
            `DJ stands cleanly behind the DJ table (${djStandingZ.toFixed(2)} <= ${(tableRearZ - 0.15).toFixed(2)})`);

        // 2. Spatial audio in the rear hall (z = +18) and behind the DJ booth (z = -20.1, y = 3.5)
        const makeParam = initial => ({
            value: initial,
            setTargetAtTime(v) { this.value = v; },
            setValueAtTime(v) { this.value = v; }
        });
        const makeNode = () => ({
            gain: makeParam(1),
            frequency: makeParam(20000),
            delayTime: makeParam(0),
            Q: makeParam(1),
            positionX: makeParam(0), positionY: makeParam(0), positionZ: makeParam(0),
            orientationX: makeParam(0), orientationY: makeParam(0), orientationZ: makeParam(0),
            connect() {}
        });
        window.AudioContext = class FakeAudioContext {
            constructor() {
                this.currentTime = 0;
                this.sampleRate = 48000;
                this.state = 'running';
                this.destination = {};
                this.listener = {
                    positionX: makeParam(0), positionY: makeParam(0), positionZ: makeParam(0),
                    forwardX: makeParam(0), forwardY: makeParam(0), forwardZ: makeParam(-1),
                    upX: makeParam(0), upY: makeParam(1), upZ: makeParam(0)
                };
            }
            createAnalyser() { return { fftSize: 256, frequencyBinCount: 128, connect() {} }; }
            createBiquadFilter() { return makeNode(); }
            createPanner() { return makeNode(); }
            createGain() { return makeNode(); }
            createDelay() { return makeNode(); }
            createDynamicsCompressor() {
                return {
                    threshold: makeParam(-18), knee: makeParam(24), ratio: makeParam(6),
                    attack: makeParam(0.003), release: makeParam(0.18), connect() {}
                };
            }
            createWaveShaper() { return { curve: null, oversample: 'none', connect() {} }; }
            createConvolver() { return { buffer: null, connect() {} }; }
            createBuffer(_ch, len) { return { getChannelData: () => new Float32Array(len || 16) }; }
        };

        const cam = new BABYLON.FreeCamera('testCam', new BABYLON.Vector3(0, 1.65, 18), scene); // deep in the rear half of Gashouder!
        scene.activeCamera = cam;
        const camPos = cam.position;
        const audioClub = Object.assign(
            Object.create(window.VRClubAudio.prototype),
            window.VenueDressing,
            window.SessionExperience,
            {
                venueId: 'gashouder',
                scene,
                materialFactory: {
                    createPBRMaterial: name => new BABYLON.PBRMaterial(name, scene)
                },
                getGashouderPreset: () => 'techno',
                _createDJEffects() {},
                _startCrowdAmbience() {},
                _listenerUp: () => BABYLON.Axis.Y
            }
        );
        audioClub._ensureAudioContext();
        // Rear PA panners must aim inward (-Z) into the arena, not +Z into the back brick wall
        assert.ok(audioClub.pannerRearLeft.orientationZ.value < -0.5, 'rear left panner aims inward (-Z) across the hall');
        assert.ok(audioClub.pannerRearRight.orientationZ.value < -0.5, 'rear right panner aims inward (-Z) across the hall');

        audioClub.updateSpatialAudioListener();
        assert.ok(audioClub.occlusionFilter.frequency.value > 18000,
            `rear of Gashouder is unoccluded (${audioClub.occlusionFilter.frequency.value} Hz, not muffled as outdoors)`);
        assert.ok(audioClub.occlusionFilter2.frequency.value > 20000,
            `secondary exterior filter stays wide open in the rear of Gashouder (${audioClub.occlusionFilter2.frequency.value} Hz)`);
        assert.ok(audioClub.audioMasterGain.gain.value >= 1.1,
            `master gain stays full indoors in the rear of Gashouder (${audioClub.audioMasterGain.gain.value})`);
        assert.ok(audioClub.monitorGain.gain.value < 0.05, 'DJ monitors are silent at the rear of the hall');

        // Move listener onto the stage behind the DJ console: DJ monitor speakers must come alive
        camPos.set(0, stage.height + 1.65, stage.consoleZ - 0.85);
        audioClub.updateSpatialAudioListener();
        assert.ok(audioClub.monitorGain.gain.value > 0.8,
            `DJ booth monitors deliver strong nearfield sound on stage (${audioClub.monitorGain.gain.value.toFixed(2)})`);

        // 3. Water self-service station & cups are omitted in Gashouder
        audioClub.createSessionExperience();
        assert.equal(scene.getMeshByName('sessionWaterStation'), null, 'self-service water station mesh is absent in Gashouder');
        assert.equal(scene.getMeshByName('sessionWater0'), null, 'water cup meshes are absent in Gashouder');
        assert.ok(scene.getMeshByName('sessionBoothFeedback'), 'booth room feedback panel still builds cleanly');
        assert.equal(audioClub.pressSessionExperience({ pickedMesh: { metadata: { vrclubSession: 'water' } } }), false);
        audioClub.disposeSessionExperience();
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('Gashouder extends laser-sheet reach across the hall and batches moving-head, rigging and bass-bin draws', () => {
    const window = loadVenueMethods();
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const origUpdate = BABYLON.DynamicTexture.prototype.update;
    const origCtx = BABYLON.DynamicTexture.prototype.getContext;
    const origOffscreen = globalThis.OffscreenCanvas;
    const fakeCtx = {
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        fillRect() {},
        fillText() {}
    };
    globalThis.OffscreenCanvas = class {
        constructor(w, h) { this.width = w; this.height = h; }
        getContext() { return fakeCtx; }
    };
    BABYLON.DynamicTexture.prototype.update = function () {};
    BABYLON.DynamicTexture.prototype.getContext = function () { return fakeCtx; };
    try {
        const makeFactory = () => ({
            maxLights: 4,
            getPreset(name) { return new BABYLON.PBRMaterial(name, scene); },
            createPBRMaterial(name) { return new BABYLON.PBRMaterial(name, scene); },
            createStandardMaterial(name) { return new BABYLON.StandardMaterial(name, scene); }
        });
        const club = Object.assign(
            Object.create(window.VRClubAnimationFixtures.prototype),
            window.GashouderVenue,
            {
                venueId: 'gashouder',
                gashouderPreset: 'techno',
                roomInterior: { x: { min: -26.4, max: 26.4 }, z: { min: -26.4, max: 26.4 } },
                scene,
                engine,
                maxLights: 4,
                materialFactory: makeFactory(),
                lightFactory: { getPreset: (_preset, name) => new BABYLON.HemisphericLight(name || 'ambient', BABYLON.Vector3.Up(), scene) },
                tierSettings: {
                    fogParticleCapacity: 600, hazeCapacity: 600, laserSheetNoiseSize: 64,
                    mirrorSpots: 96, mirrorRays: 32, crowdSize: 6, guestSize: 2
                },
                qualityTiers: { ultra: { mirrorSpots: 280, mirrorRays: 64 } },
                vrSettings: { desktop: { hazeAlpha: [0.08, 0.12] }, vr: { hazeAlpha: [0.06, 0.1] } },
                currentSpotColor: new BABYLON.Color3(0.2, 0.6, 1),
                previousSpotColor: new BABYLON.Color3(0.2, 0.6, 1),
                mirrorBallSpotlightColor: new BABYLON.Color3(1, 0.4, 0.8),
                mirrorBallColors: [new BABYLON.Color3(1, 0.4, 0.8)],
                cachedColors: { black: new BABYLON.Color3(0, 0, 0) },
                vecPool: {
                    direction: new BABYLON.Vector3(), up: new BABYLON.Vector3(0, 1, 0), spotAxis: new BABYLON.Vector3()
                },
                _quatIdentity: BABYLON.Quaternion.Identity(),
                _quatFlipX: BABYLON.Quaternion.RotationAxis(BABYLON.Axis.X, Math.PI),
                modelLoadPromise: Promise.resolve(),
                _dressingBuilder: () => ({ group: () => [], cylinder() {}, add() {}, finish: () => ({}) }),
                _collisionBlock() {},
                _steelMaterial: name => new BABYLON.PBRMaterial(name, scene),
                _emissive: name => new BABYLON.StandardMaterial(name, scene),
                _applyWorldUVs() {}
            }
        );

        club.gashouderLighting = {
            mountY: 10.3,
            fixturePositions: Array.from({ length: 24 }, (_, i) => ({
                x: Math.sin(i * Math.PI / 12) * 15.5,
                y: 10.3,
                z: Math.cos(i * Math.PI / 12) * 15.5,
                role: 'ring',
                angle: i * Math.PI / 12,
                group: i % 6
            })),
            laserPositions: Array.from({ length: 8 }, (_, i) => ({
                x: Math.sin(i * Math.PI / 4) * 15.5, z: Math.cos(i * Math.PI / 4) * 15.5, trussY: 10.6, type: 'multi'
            })),
            mirrorPinspotPositions: Array.from({ length: 4 }, (_, i) => ({
                x: Math.sin(i * Math.PI / 2) * 15.5, y: 9.95, z: Math.cos(i * Math.PI / 2) * 15.5
            }))
        };
        club.createTrussMountedLights();
        club.createLights();
        club.createLasers();
        club.createLaserSheet();
        club.createMirrorBall();

        const hw = club._laserCanopyStageHardware;
        assert.ok(hw?.totemsMesh && hw?.housingsMesh && hw?.emitters?.length === 5,
            '5 stage laser totems, projector bodies and exit windows sit on top of the Gashouder stage');
        assert.ok(club.laserCoreBatch && club._laserFlares?.length === 8,
            'existing ceiling lasers carry dual-layer white-hot core ribbons and 8 aperture starburst flares');
        assert.equal(club._laserSheetLength, 64, 'Gashouder laser sheet spans across the 53.8 m hall');
        assert.equal(club._laserSheetBasePitch, 0.12, 'Gashouder laser sheets sweep downward from the stage');
        for (const [index, sheet] of club.gashouderLighting.laserSheetPositions.entries()) {
            const stand = hw.mounts[index === 0 ? 0 : 4];
            assert.equal(sheet.x, stand.x + Math.sign(stand.x) * 0.56);
            assert.equal(sheet.y, stand.deckY + stand.totemH + 0.20);
            assert.equal(sheet.z, stand.z + 0.40);
            assert.equal(club._laserSheetMounts[index === 0 ? 'ceilingLeft' : 'ceilingRight'].housing.position.x, sheet.x);
            const wall = window.GASHOUDER_VENUE.rig.ledWall;
            const outerX = Math.abs(sheet.x) + 0.33;
            const wallZ = wall.centerZ + wall.curveRadius - Math.sqrt(wall.curveRadius ** 2 - outerX ** 2);
            assert.ok(sheet.z - 0.31 > wallZ,
                'the full projector stays in front of the curved LED wall throughout its sweep');
        }
        const fanB = club._laserSheetFanB;
        assert.equal(fanB.sheet.isAnInstance, true, 'the follower sheet shares the source draw');
        assert.equal(fanB.haze.isAnInstance, true, 'the follower haze shares the source draw');
        assert.equal(fanB.sheet.sourceMesh, club.laserSheet);
        assert.equal(fanB.haze.sourceMesh, club.laserSheetHaze);
        assert.equal(fanB.sheet.material, club.laserSheet.material);
        assert.equal(fanB.haze.material, club.laserSheetHaze.material);
        assert.equal(fanB.sheet.parent, club._laserSheetMounts.ceilingRight.housing);
        assert.equal(fanB.haze.parent, club._laserSheetMounts.ceilingRight.housing);
        assert.equal(fanB.sheet.isVisible, false);
        assert.equal(fanB.haze.isVisible, false);
        club.laserSheetActive = true;
        club.masterIntensity = 1;
        club.currentColorIndex = 1;
        club.cachedLaserColors = {
            red: new BABYLON.Color3(1, 0, 0),
            green: new BABYLON.Color3(0, 1, 0),
            blue: new BABYLON.Color3(0, 0, 1)
        };
        club.laserSheetOrigin = 'both';
        club.configureLaserSheetVariant();
        club.updateLaserSheet({ time: 1, dt: 1 / 60, audio: {} });
        assert.equal(club.laserSheet.isVisible, true);
        assert.equal(fanB.sheet.isVisible, true, 'both projectors draw while the source stays visible');
        assert.notEqual(fanB.sheet.parent, club.laserSheet.parent);
        const airSheets = club._gatherAirSheets();
        assert.equal(club._airSheetCount, 2);
        for (let i = 0; i < 2; i++) {
            const sheet = club.gashouderLighting.laserSheetPositions[i];
            assert.equal(airSheets[i].ox, sheet.x);
            assert.equal(airSheets[i].oy, sheet.y);
            assert.equal(airSheets[i].oz, sheet.z);
            const air = airSheets[i];
            const point = new BABYLON.Vector3(
                air.ox + air.fx * 30, air.oy + air.fy * 30, air.oz + air.fz * 30);
            assert.ok(club._sampleAirSheets(point, 1, false, 1, null, [air], 1) > 0,
                'the moved sheet illuminates smoke on its actual plane');
        }
        club.laserSheetOrigin = 'ceilingLeft';
        club.configureLaserSheetVariant();
        club.updateLaserSheet({ time: 1.1, dt: 1 / 60, audio: {} });
        assert.equal(fanB.sheet.isVisible, false, 'a single-sided sheet hides the instanced follower');
        assert.equal(club.laserSheet.parent, club._laserSheetMounts.ceilingLeft.housing);
        const farSheetSample = window.VRClubAnimationCore.prototype._sampleAirSheets.call(
            club,
            new BABYLON.Vector3(0, 0, 26),
            1.4,
            false,
            1,
            null,
            [{ ox: 0, oy: 9.5, oz: -15.2, fx: 0, fy: -Math.sin(0.23), fz: Math.cos(0.23),
                nx: 0, ny: Math.cos(0.23), nz: Math.sin(0.23), rx: 1, ry: 0, rz: 0, acc: 0 }],
            1
        );
        assert.ok(farSheetSample > 0, 'smoke puffs 40+ m into Gashouder still scatter the laser sheet');

        assert.ok(club._spotRenderBatch.prism, '24 Gashouder moving heads share lens, beam and prism batches');
        assert.equal(club._spotRenderBatch.pool, undefined,
            'floor pools retain their original individual materials and brightness');
        assert.equal(club._spotRenderBatch.poolGlow, undefined);
        assert.equal(scene.meshes.filter(mesh => /^(?:spotBeam|spotPrism)\d+$/.test(mesh.name)).length, 0);
        assert.equal(scene.meshes.filter(mesh => /^lightPool(?:Glow)?\d+$/.test(mesh.name)).length, 48);
        for (const spot of club.spotlights) {
            assert.equal(spot.lightPool.material, spot.poolMat);
            assert.equal(spot.lightPoolGlow.material, spot.poolGlowMat);
            assert.equal(spot.poolMat.opacityTexture, club._poolGradientTexture);
            assert.equal(spot.poolGlowMat.opacityTexture, club._poolGradientTexture);
            assert.equal(spot.poolMat.disableDepthWrite, true);
            assert.equal(spot.poolGlowMat.disableDepthWrite, true, 'additive pool halos must not enter the depth buffer');
            assert.equal(spot.poolMat.fogEnabled, false);
            assert.equal(spot.poolGlowMat.fogEnabled, false);
            assert.equal(spot.lightPool.renderingGroupId, 0);
            assert.equal(spot.lightPoolGlow.renderingGroupId, 1);
        }
        assert.equal(scene.meshes.filter(mesh => /^lens\d+$/.test(mesh.name)).length, 0);
        assert.equal(club.lasers.slice(1).every(l => l.clamp.isAnInstance && l.housing.isAnInstance && l.emitter.isAnInstance), true);
        assert.equal(club.mirrorBallHousings.slice(1).every(h =>
            h.mesh.isAnInstance && h.lens.isAnInstance && h.lightSource.isAnInstance && h.flare.isAnInstance), true);
        assert.equal(club.mirrorBallBeams.slice(1).every(b => b.mesh.isAnInstance), true);

        club.lightsActive = true;
        club.masterIntensity = 1;
        club._spotEditState = Array.from({ length: 24 }, () => ({ enabled: true, color: 0, motion: 0 }));
        for (const spot of club.spotlights) spot._rigColor = club.currentSpotColor;
        club.updateSpotlights({ time: 10, dt: 1 / 60, dtScale: 1, audio: { hasAudio: false, bass: 0, mid: 0, treble: 0 } });
        assert.equal(club._spotRenderBatch.lens.mesh.thinInstanceCount, 24);
        assert.equal(club._spotRenderBatch.beam.mesh.thinInstanceCount, 24);
        assert.equal(club._spotRenderBatch.prism.mesh.thinInstanceCount, 0);
        assert.equal(club._spotRenderBatch.prism.mesh.isEnabled(), false);
        assert.ok(club.spotlights.every(spot => spot.poolMat.alpha > 0 && spot.poolGlowMat.alpha > 0 &&
            spot.lightPool.isEnabled() && spot.lightPoolGlow.isEnabled()));
        club.spotPrismActive = true;
        club.updateSpotlights({ time: 10.05, dt: 1 / 60, dtScale: 1, audio: { hasAudio: false, bass: 0, mid: 0, treble: 0 } });
        assert.equal(club._spotRenderBatch.prism.mesh.thinInstanceCount, 24,
            'enabling the multi-beam filter populates the single thin-instanced prism batch');
        assert.equal(club._spotRenderBatch.prism.mesh.isEnabled(), true);
        assert.ok(club._spotRenderBatch.prism.colors[3] > 0 &&
            club._spotRenderBatch.prism.colors[3] > club._spotRenderBatch.beam.colors[3],
            'prism batch carries the filtered shaft alpha while dimming the underlying cone to 25%');
        club.spotPrismActive = false;
        club.isInVRMode = true;
        club.graphicsTier = 'balanced';
        club.updateSpotlights({ time: 10.1, dt: 1 / 60, dtScale: 1, audio: { hasAudio: false, bass: 0, mid: 0, treble: 0 } });
        assert.equal(club._spotRenderBatch.prism.mesh.thinInstanceCount, 0);
        assert.equal(club._spotRenderBatch.prism.mesh.isEnabled(), false);
        assert.ok(club.spotlights.every(spot => spot.lightPoolGlow.visibility === 0 && !spot.lightPoolGlow.isEnabled()),
            'Balanced/Gashouder VR disables the secondary pool halo nodes');
        assert.ok(club.spotlights.every(spot => spot.lightPool.visibility > 0 && spot.lightPool.isEnabled()),
            'the visible spotlight pool remains enabled');
        club.isInVRMode = false;
        const batchedSpot = club.spotlights[0], lensCompute = batchedSpot.lens.computeWorldMatrix;
        let forcedLensMatrices = 0;
        batchedSpot.lens.computeWorldMatrix = function(force) {
            if (force) forcedLensMatrices++;
            return lensCompute.call(this, force);
        };
        try {
            club._flushSpotRenderBatch();
            assert.equal(forcedLensMatrices, 0, 'batch flush reuses lens matrices from the current spotlight pose update');
            batchedSpot._spotPoseGeneration = -1;
            club._flushSpotRenderBatch();
            assert.ok(forcedLensMatrices > 0, 'a stale pose generation forces a fresh lens matrix');
        } finally {
            batchedSpot.lens.computeWorldMatrix = lensCompute;
        }

        club.masterIntensity = 0;
        club.spotPrismActive = true;
        club.updateSpotlights({ time: 10.1, dt: 1 / 60, dtScale: 1, audio: { hasAudio: false, bass: 0, mid: 0, treble: 0 } });
        assert.equal(club._spotRenderBatch.beam.mesh.thinInstanceCount, 0, 'blackout disables all 24 beams cleanly');
        assert.equal(club._spotRenderBatch.prism.mesh.thinInstanceCount, 0, 'blackout disables all 24 prisms cleanly');
        assert.ok(club.spotlights.every(spot => spot.lightPool.visibility === 0 &&
            spot.lightPoolGlow.visibility === 0 && !spot.lightPool.isEnabled() && !spot.lightPoolGlow.isEnabled()),
            'restored surface pools obey blackout and disable their scene nodes');

        // Verify rigging merge and untextured bass-bin primitive merge preserve scoped speaker lights
        const rigMat = new BABYLON.PBRMaterial('rigShared', scene);
        const rigA = BABYLON.MeshBuilder.CreateBox('speakerRig_pa_speaker_left', { size: 0.2 }, scene);
        const rigB = BABYLON.MeshBuilder.CreateBox('binRig_bass_bin_left', { size: 0.2 }, scene);
        const rigC = BABYLON.MeshBuilder.CreateBox('speakerRig_pa_speaker_right', { size: 0.2 }, scene);
        const rigD = BABYLON.MeshBuilder.CreateBox('binRig_bass_bin_right', { size: 0.2 }, scene);
        rigA.material = rigMat;
        rigB.material = rigMat;
        rigC.material = rigMat;
        rigD.material = rigMat;
        const carpetTex = new BABYLON.Texture(null, scene);
        const duplicateCarpetTex = new BABYLON.Texture(null, scene);
        const carpetMat = new BABYLON.PBRMaterial('carpetMat', scene);
        carpetMat.albedoTexture = carpetTex;
        const carpetMesh = BABYLON.MeshBuilder.CreateBox('bin_carpet', { size: 1 }, scene);
        carpetMesh.material = carpetMat;
        const duplicateCarpetMat = new BABYLON.PBRMaterial('carpetMat', scene);
        duplicateCarpetMat.albedoTexture = duplicateCarpetTex;
        const duplicateCarpetMesh = BABYLON.MeshBuilder.CreateBox('bin_carpet_right', { size: 1 }, scene);
        duplicateCarpetMesh.material = duplicateCarpetMat;
        const trimParts = [0.1, 0.2, 0.3].map((v, idx) => {
            const m = BABYLON.MeshBuilder.CreateBox(`bin_trim_${idx}`, { size: 0.2 }, scene);
            const mat = new BABYLON.PBRMaterial(`trimMat_${idx}`, scene);
            mat.albedoColor = new BABYLON.Color3(v, v, v);
            m.material = mat;
            return m;
        });
        const duplicateTrimParts = [0.3, 0.4, 0.5].map((v, idx) => {
            const m = BABYLON.MeshBuilder.CreateBox(`bin_trim_right_${idx}`, { size: 0.2 }, scene);
            const mat = new BABYLON.PBRMaterial(`trimRightMat_${idx}`, scene);
            mat.albedoColor = new BABYLON.Color3(v, v, v);
            m.material = mat;
            return m;
        });
        const spkLight = new BABYLON.PointLight('speakerLight_pa_speaker_left', new BABYLON.Vector3(-10, 9, -11), scene);
        spkLight.includedOnlyMeshes = [carpetMesh, ...trimParts];
        const rightSpkLight = new BABYLON.PointLight('speakerLight_pa_speaker_right', new BABYLON.Vector3(10, 9, -11), scene);
        rightSpkLight.includedOnlyMeshes = [duplicateCarpetMesh, ...duplicateTrimParts];
        club.modelLoader = {
            loadedModels: {
                bass_bin_left: {
                    config: { hangFrom: 'pa_speaker_left', url: './bass_bin.glb' },
                    container: { meshes: [carpetMesh, ...trimParts], textures: [carpetTex] }
                },
                bass_bin_right: {
                    config: { hangFrom: 'pa_speaker_right', url: './bass_bin.glb' },
                    container: { meshes: [duplicateCarpetMesh, ...duplicateTrimParts], textures: [duplicateCarpetTex] }
                }
            }
        };
        club._optimizeGashouderLoadedModels();
        assert.ok(scene.getMeshByName('gashouderSpeakerRigging'), 'PA and bass-bin rigging merge into one draw');
        assert.equal(club.modelLoader.loadedModels.bass_bin_left.container.meshes.length, 2,
            'bass bin drops to 2 meshes (1 textured carpet + 1 vertex-coloured trim)');
        assert.equal(club.modelLoader.loadedModels.bass_bin_right.container.meshes.length, 2);
        assert.equal(spkLight.includedOnlyMeshes.length, 2, 'scoped corner speaker light tracks merged trim mesh');
        assert.equal(rightSpkLight.includedOnlyMeshes.length, 2);
        assert.equal(duplicateCarpetMesh.material.albedoTexture, carpetTex, 'matching bins share the same loaded texture');
        assert.equal(club.modelLoader.loadedModels.bass_bin_right.container.textures.includes(duplicateCarpetTex), false,
            'the duplicate GLB texture is removed from its owning container');
        assert.equal(scene.textures.includes(duplicateCarpetTex), false, 'the unused duplicate texture is disposed');
    } finally {
        globalThis.OffscreenCanvas = origOffscreen;
        BABYLON.DynamicTexture.prototype.update = origUpdate;
        BABYLON.DynamicTexture.prototype.getContext = origCtx;
        scene.dispose();
        engine.dispose();
    }
});

test('Gashouder VR air-lighting deduplicates laser beams, bounds AABBs, rotates plume samples and targets 72 Hz Auto on Quest', async () => {
    const window = loadVenueMethods();
    const proto = window.VRClubAnimationCore.prototype;
    const lasers = Array.from({ length: 8 }, (_, li) => ({
        originPos: { x: li * 2 - 7, y: 10, z: 0 },
        beams: Array.from({ length: 5 }, (_, bi) => ({ beamIndex: bi, length: 14 }))
    }));
    const club = {
        venueId: 'gashouder',
        gashouderLighting: {},
        lasersActive: true,
        lightsActive: false,
        mirrorBallActive: false,
        masterIntensity: 1,
        lasers,
        currentSpotColor: { r: 0, g: 1, b: 0 },
        scene: { getFrameId: () => 1, activeCamera: { globalPosition: { x: 0, y: 1.7, z: 8 } } },
        engine: { getDeltaTime: () => 1000 / 72 },
        _laserColor: () => ({ r: 0, g: 1, b: 0 }),
        _aimLaserBeam(_laser, _beam, _li, out) { out.set(0, -1, 0); },
        _gatherAirBeams: proto._gatherAirBeams
    };

    club.isInVRMode = false;
    club.scene.getFrameId = () => 1;
    proto._gatherAirBeams.call(club);
    assert.equal(club._airBeamCount, 40, 'desktop gathers each Gashouder laser beam once without duplicate loops');

    club.isInVRMode = true;
    club.scene.getFrameId = () => 2;
    const beams = proto._gatherAirBeams.call(club);
    assert.equal(club._airBeamCount, 16, 'Gashouder VR decimates 8x5 laser beams to 16 instead of duplicating 40+16');
    assert.ok(Number.isFinite(beams[0].minX) && beams[0].maxY > beams[0].minY, 'gathered beams carry conservative 3D AABB bounds');

    const puffs = Array.from({ length: 8 }, (_, idx) => ({
        position: { x: idx < 4 ? -7 : 25, y: 5, z: 0 },
        size: 1.2,
        color: { r: 0.5, g: 0.5, b: 0.5, a: 0.2 }
    }));
    club.scene.getFrameId = () => 4;
    proto._lightAirParticles.call(club, puffs, 'plume');
    assert.ok(puffs[1].color.a < 0.05 && puffs[1].color.r <= 0.03,
        'unsampled brand-new plume puffs stay dark unlit fog instead of flashing bright');
    for (let frame = 5; frame <= 24; frame++) {
        club.scene.getFrameId = () => frame;
        for (const puff of puffs) puff.color = { r: 0.5, g: 0.5, b: 0.5, a: 0.2 };
        proto._lightAirParticles.call(club, puffs, 'plume');
    }
    assert.ok(puffs.slice(0, 4).every(p => p.color.g > p.color.r && p.color.a > 0.05),
        'all four rotating Gashouder VR plume slices catch the beam smoothly');
    assert.ok(puffs.slice(4).every(p => p.color.a < 0.05),
        'far puffs outside beam AABBs remain dark');
    assert.ok(lasers[0].beams[0].mediumDensity > 0, 'VR plume stride still feeds laser medium density');

    const store = new Map();
    const coreCtx = vm.createContext({
        window: {},
        BABYLON: {},
        log: { info() {}, warn() {}, error() {} },
        localStorage: { getItem: k => store.get(k) ?? null }
    });
    vm.runInContext(readFileSync(new URL('../js/club/01-core.js', import.meta.url), 'utf8'), coreCtx, { filename: 'js/club/01-core.js' });
    coreCtx.window.VRClubCore = coreCtx.window.VRClubCore || coreCtx.VRClubCore;
    const Core = coreCtx.window.VRClubCore;
    coreCtx.VRClubCore = Core;
    const requested = [];
    const session = {
        frameRate: 90,
        supportedFrameRates: new Float32Array([72, 80, 90, 120]),
        async updateTargetFrameRate(hz) { requested.push(hz); this.frameRate = hz; }
    };
    const refreshClub = Object.assign(Object.create(Core.prototype), {
        venueId: 'gashouder',
        isQuestBrowser: true,
        isInVRMode: true,
        _xrSession: () => session,
        currentVRRefreshRate: () => session.frameRate,
        vrSupportedRefreshRates: () => [72, 80, 90, 120]
    });
    await refreshClub._applyVRRefreshRate();
    assert.deepEqual(requested, [72], 'Quest Gashouder Auto refresh targets 72 Hz instead of staying on 90 Hz');
    store.set('vrclub.vrRefreshRate', '90');
    await refreshClub._applyVRRefreshRate();
    assert.deepEqual(requested, [72, 90], 'explicitly chosen Quest refresh rate still wins');
});

test('Gashouder quadrant culling, ceiling LED bounds, LED generation caching and audio/shadow guards preserve outputs', () => {
    const window = loadVenueMethods();
    const audioSource = readFileSync(new URL('../js/club/11-audio.js', import.meta.url), 'utf8');
    const renderingSource = readFileSync(new URL('../js/club/03-rendering.js', import.meta.url), 'utf8');
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    new BABYLON.HemisphericLight('hemi', BABYLON.Vector3.Up(), scene);
    const cam = new BABYLON.FreeCamera('cullCam', new BABYLON.Vector3(0, 1.7, 0), scene);
    cam.setTarget(new BABYLON.Vector3(0, 1.7, -20));
    cam.fov = 1.0;

    try {
        const club = Object.assign({}, window.GashouderVenue, {
            scene,
            materialFactory: {
                createPBRMaterial: name => new BABYLON.StandardMaterial(name, scene),
                createStandardMaterial: name => new BABYLON.StandardMaterial(name, scene),
                getPreset: name => scene.getMaterialByName(name) || new BABYLON.StandardMaterial(name, scene)
            },
            textureLoader: { applyTexturesToMaterial() {} },
            _applyWorldUVs() {},
            _gashouderLedPrimary: new BABYLON.Color3(1, 0.2, 0.4),
            _gashouderLedSecondary: new BABYLON.Color3(0.2, 0.8, 1)
        });
        club.createGashouderArchitecture();
        club.createGashouderEventTruss();
        club.createGashouderLEDInstallation();
        scene.render();

        for (const name of ['gashouderRadialRoofTrusses', 'gashouderCircularEventTruss']) {
            const mesh = scene.getMeshByName(name);
            assert.equal(mesh.subMeshes.length, 4, `${name} partitions into 4 cardinal-sector submeshes`);
            const visibleFromCenter = mesh.subMeshes.filter(sub => sub.isInFrustum(scene.frustumPlanes)).length;
            assert.ok(visibleFromCenter >= 1 && visibleFromCenter <= 3,
                `${name} culls the rear sector from the hall center (saw ${visibleFromCenter} of 4)`);
        }
        cam.position.set(0, 1.7, -12);
        cam.setTarget(new BABYLON.Vector3(0, 1.7, -24));
        scene.render();
        assert.equal(scene.getMeshByName('gashouderCircularEventTruss').subMeshes
            .filter(sub => sub.isInFrustum(scene.frustumPlanes)).length, 0,
            'overhead event truss culls all 4 sectors when above the forward frustum');
        cam.setTarget(new BABYLON.Vector3(0, 10.6, -15.5));
        scene.render();
        assert.equal(scene.getMeshByName('gashouderCircularEventTruss').subMeshes
            .filter(sub => sub.isInFrustum(scene.frustumPlanes)).length, 1,
            'circular event truss draws only the front sector when looking up at the stage rig');
        assert.ok(scene.getMeshByName('gashouderRadialRoofTrusses').subMeshes
            .filter(sub => sub.isInFrustum(scene.frustumPlanes)).length <= 3,
            'radial roof truss culls its rear sector from the dance floor');
        cam.position.set(0, 3.5, -19);
        cam.setTarget(new BABYLON.Vector3(0, 10.5, -26));
        scene.render();
        assert.equal(scene.getMeshByName('gashouderRadialRoofTrusses').subMeshes
            .filter(sub => sub.isInFrustum(scene.frustumPlanes)).length, 1,
            'radial roof truss draws only the front sector from the stage');
        assert.equal(scene.getMeshByName('gashouderBrickShell').subMeshes.length, 1,
            'low-poly outer brick shell stays a single draw call');

        const ledMesh = scene.getMeshByName('gashouderCeilingLedGrid');
        assert.equal(ledMesh.alwaysSelectAsActiveMesh, false, 'ceiling LED batch uses real bounds rather than forced selection');
        const ledBounds = ledMesh.getBoundingInfo().boundingBox;
        assert.ok(ledBounds.maximumWorld.x > 20 && ledBounds.minimumWorld.y > 9.5,
            'ceiling LED thin-instance bounds span the roof canopy');

        let ceilingUploads = 0;
        const origThinUpdate = ledMesh.thinInstanceBufferUpdated.bind(ledMesh);
        ledMesh.thinInstanceBufferUpdated = kind => {
            if (kind === 'color') ceilingUploads++;
            return origThinUpdate(kind);
        };
        club._gashouderLedLastUpdate = -1000;
        club.gashouderCeilingMode = 4;
        club.spotRigBeat = () => 8.25;
        club.ledShowColor = new BABYLON.Color3(0.9, 0.3, 0.1);
        club.updateGashouderLEDInstallation();
        assert.equal(ceilingUploads, 1);
        club._gashouderLedLastUpdate = -1000;
        club.updateGashouderLEDInstallation();
        assert.equal(ceilingUploads, 1, 'identical ceiling LED colors skip redundant GPU buffer uploads');

        // LED wall air-grid generation cache + unchanged RawTexture upload guard
        let panelReads = 0, wallUploads = 0;
        const panelColor = { r: 0.4, g: 0.6, b: 0.8 };
        const panels = Array.from({ length: 72 * 16 }, (_, idx) => ({
            row: Math.floor(idx / 72),
            col: idx % 72,
            material: {
                get emissiveColor() { panelReads++; return panelColor; }
            }
        }));
        let frameId = 10;
        const airClub = {
            scene: { getFrameId: () => frameId },
            ledWallActive: true,
            masterIntensity: 1,
            ledWallLevel: 1,
            ledCols: 72,
            ledRows: 16,
            ledPanels: panels,
            _ledWallGeneration: 1,
            _ledWall: {
                cols: 72, rows: 16, useFloat: true,
                buffer: new Float32Array(72 * 16 * 4),
                texture: { update() { wallUploads++; } }
            }
        };
        window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub);
        assert.equal(panelReads, 1152);
        frameId = 11; // Render frame advanced, but throttled VR LED wall did not tick
        window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub);
        assert.equal(panelReads, 1152, 'skipped VR LED frames reuse the cached 7x3 spatial air grid');
        airClub._ledWallGeneration = 2;
        frameId = 12;
        window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub);
        assert.equal(panelReads, 2304, 'a new LED wall tick refreshes the spatial air grid');
        panelColor.r = panelColor.g = panelColor.b = 0;
        airClub._ledWallGeneration = 3;
        assert.equal(window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub), false,
            'a new LED generation in the same frame replaces stale wall illumination');
        panelColor.r = 0.4; panelColor.g = 0.6; panelColor.b = 0.8;
        airClub._ledWallGeneration = 4;
        assert.equal(window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub), true);
        airClub.ledWallBrightness = 0;
        assert.equal(window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub), false,
            'zero brightness invalidates wall illumination even before another LED tick');
        airClub.ledWallBrightness = 1;
        assert.equal(window.VRClubAnimationCore.prototype._gatherAirLedWall.call(airClub), true);

        window.VRClubAnimationFixtures.prototype._flushLedWall.call(airClub);
        window.VRClubAnimationFixtures.prototype._flushLedWall.call(airClub);
        assert.equal(wallUploads, 1, 'unchanged LED wall texels skip RawTexture GPU uploads');
        panelColor.r = 0.9;
        window.VRClubAnimationFixtures.prototype._flushLedWall.call(airClub);
        assert.equal(wallUploads, 2, 'changed LED wall texels upload immediately');

        // Web Audio _setAudioTarget epsilon guard & Quest reflection probe guard
        const subCtx = vm.createContext({
            window: {},
            BABYLON,
            AudioUtils: { audioX: x => -x },
            VRClubLifecycle: class {},
            VRClubUI: class {},
            log: { info() {}, warn() {}, error() {} }
        });
        vm.runInContext(renderingSource, subCtx, { filename: 'js/club/03-rendering.js' });
        vm.runInContext(audioSource, subCtx, { filename: 'js/club/11-audio.js' });
        let scheduled = 0;
        const param = {
            value: 0,
            setTargetAtTime(v) { scheduled++; this.value = v; }
        };
        subCtx.window.VRClubAudio._setAudioTarget(param, 0.75, 1.0, 0.05);
        subCtx.window.VRClubAudio._setAudioTarget(param, 0.75001, 1.01, 0.05);
        assert.equal(scheduled, 1, 'steady AudioParam targets do not flood the automation timeline');
        subCtx.window.VRClubAudio._setAudioTarget(param, 0.4, 1.02, 0.05);
        assert.equal(scheduled, 2, 'meaningful AudioParam changes schedule immediately');

        const floorMat = new BABYLON.StandardMaterial('questFloor', scene);
        const envTex = {};
        const probeClub = {
            isQuestBrowser: true,
            venueId: 'gashouder',
            engine: { webGLVersion: 2 },
            scene: { environmentTexture: envTex, meshes: [] },
            tierSettings: { ssr: true, probeResolution: 16 },
            floorMesh: { material: floorMat }
        };
        const { createFloorReflectionProbe, _rebuildFloorReflectionProbe } = subCtx.window.VRClubRendering.prototype;
        probeClub.createFloorReflectionProbe = createFloorReflectionProbe;
        probeClub.createFloorReflectionProbe();
        assert.equal(probeClub.floorReflectionProbe, undefined, 'Quest skips the unused SSR fallback cube render target');
        assert.equal(floorMat.reflectionTexture, envTex, 'Quest floor still receives the warehouse environment texture');
        probeClub.isQuestBrowser = false;
        probeClub.engine.webGLVersion = 1;
        probeClub.createFloorReflectionProbe();
        assert.equal(probeClub.floorReflectionProbe, undefined, 'WebGL1 cannot sample the SSR fallback');
        probeClub.engine.webGLVersion = 2;
        probeClub.tierSettings.ssr = false;
        probeClub.createFloorReflectionProbe();
        assert.equal(probeClub.floorReflectionProbe, undefined, 'Balanced skips the unused SSR fallback');
        assert.equal(floorMat.reflectionTexture, envTex);
        assert.equal(floorMat.environmentIntensity, 0.35);

        probeClub.scene = scene;
        probeClub.tierSettings.ssr = true;
        probeClub.ssrPipeline = {};
        _rebuildFloorReflectionProbe.call(probeClub);
        const cube = probeClub.floorReflectionProbe.cubeTexture;
        assert.equal(probeClub.ssrPipeline.environmentTexture, cube, 'switching to an SSR tier binds the fallback cube');
        assert.equal(probeClub.ssrPipeline.environmentTextureIsProbe, true);
        assert.equal(cube.refreshRate, BABYLON.RenderTargetTexture.REFRESHRATE_RENDER_ONCE);
        probeClub.ssrPipeline = null;
        probeClub.tierSettings.ssr = false;
        _rebuildFloorReflectionProbe.call(probeClub);
        assert.equal(probeClub.floorReflectionProbe, null, 'switching back to Balanced drops the probe');
        assert.equal(scene.reflectionProbes?.length || 0, 0, 'the scene no longer owns the cube target');

        // Projected character shadow steady-frame short-circuit
        const crowdCtx = vm.createContext({ window: { VRClubAvatars: class {} }, BABYLON });
        vm.runInContext(crowdSource, crowdCtx, { filename: 'js/club/11-crowd.js' });
        let shadowUploads = 0, composes = 0;
        const origCompose = BABYLON.Matrix.ComposeToRef;
        BABYLON.Matrix.ComposeToRef = function (...args) {
            composes++;
            return origCompose.apply(this, args);
        };
        try {
            const shadowClub = {
                lightsActive: true,
                masterIntensity: 1,
                spotlights: [
                    { beamVisible: true, _rigLevel: 1, _photoPos: { x: -5, y: 10, z: -8 },
                        _surfaceHit: { surfaceIntersection: { x: -1, z: -6 } } },
                    { beamVisible: true, _rigLevel: 1, _photoPos: { x: 5, y: 10, z: -8 },
                        _surfaceHit: { surfaceIntersection: { x: 6, z: -6 } } },
                    { beamVisible: false, _rigLevel: 1, _photoPos: { x: 0, y: 10, z: -12 } }
                ],
                _contactShadows: {
                    mesh: { isEnabled: () => true, thinInstanceBufferUpdated() { shadowUploads++; } },
                    entries: [{ x: 0, y: 0.02, z: -6, diameter: 0.85, street: false }],
                    buffer: new Float32Array(16),
                    scale: new BABYLON.Vector3(),
                    translation: new BABYLON.Vector3(),
                    quat: new BABYLON.Quaternion(),
                    matrix: new BABYLON.Matrix()
                }
            };
            crowdCtx.window.VRClubCrowd.prototype._updateProjectedCharacterShadows.call(shadowClub);
            crowdCtx.window.VRClubCrowd.prototype._updateProjectedCharacterShadows.call(shadowClub);
            assert.equal(composes, 1, 'steady character shadows skip Matrix.ComposeToRef on unchanged frames');
            assert.equal(shadowUploads, 1);
            shadowClub.spotlights[0]._surfaceHit.surfaceIntersection.x = 3;
            crowdCtx.window.VRClubCrowd.prototype._updateProjectedCharacterShadows.call(shadowClub);
            assert.equal(composes, 2, 'moving spotlight hit recomposes and uploads the shadow decal');
            assert.equal(shadowUploads, 2);
        } finally {
            BABYLON.Matrix.ComposeToRef = origCompose;
        }
    } finally {
        scene.dispose();
        engine.dispose();
    }
});

test('laser canopy bidirectionally couples with 3D smoke plumes, ruled scatter veils, Mie forward scatter and smoke-off clear air', () => {
    const window = loadVenueMethods();
    const engine = new BABYLON.NullEngine();
    const scene = new BABYLON.Scene(engine);
    const origOffscreen = globalThis.OffscreenCanvas;
    const origUpdate = BABYLON.DynamicTexture.prototype.update;
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            return {
                createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                putImageData() {}
            };
        }
    };
    BABYLON.DynamicTexture.prototype.update = function () {};
    const cam = new BABYLON.FreeCamera('canopySmokeCam', new BABYLON.Vector3(0, 2.0, 5.0), scene);
    cam.setTarget(new BABYLON.Vector3(0, 4.3, -18.5));
    cam.getViewMatrix(true);

    try {
        let frameId = 1;
        scene.getFrameId = () => frameId;
        const makeNoiseTex = name => {
            const tex = new BABYLON.RawTexture(new Uint8Array(64 * 4).fill(200), 8, 8, BABYLON.Constants.TEXTUREFORMAT_RGBA, scene);
            tex.name = name;
            tex.getAlphaFromRGB = true;
            return tex;
        };
        const club = Object.assign(Object.create(window.VRClubAnimationFixtures.prototype),
            window.GashouderVenue, {
                venueId: 'gashouder',
                gashouderLighting: { mountY: 10.3 },
                scene,
                engine,
                camera: cam,
                tierSettings: { laserSheetNoiseSize: 64 },
                materialFactory: {
                    createPBRMaterial: name => new BABYLON.StandardMaterial(name, scene),
                    createStandardMaterial: name => new BABYLON.StandardMaterial(name, scene),
                    getPreset: name => scene.getMaterialByName(name) || new BABYLON.StandardMaterial(name, scene)
                },
                _steelMaterial: name => new BABYLON.StandardMaterial(name, scene),
                _applyWorldUVs() {},
                glowLayer: { addExcludedMesh() {}, addIncludedOnlyMesh() {} },
                vecPool: { laserDir: new BABYLON.Vector3() },
                cachedColors: { black: new BABYLON.Color3(0, 0, 0) },
                spotColorList: [
                    new BABYLON.Color3(1, 0, 0),
                    new BABYLON.Color3(0, 0, 1),
                    new BABYLON.Color3(0.08, 1.0, 0.34)
                ],
                currentSpotColor: new BABYLON.Color3(0.08, 1.0, 0.34),
                ledShowColor: new BABYLON.Color3(0.04, 0.82, 1.0),
                masterIntensity: 1,
                laserBrightness: 1,
                laserSpeed: 1,
                laserCanopyActive: true,
                laserCanopyColorIndex: -2,
                laserCanopyPattern: 1,
                smokeActive: true,
                fogIntensity: 1.4,
                _smokeLevel: 1.0,
                _smokeImmersion: 0.6,
                _createLaserSheetNoiseTexture: makeNoiseTex,
                _ensureLaserFlareTexture: () => makeNoiseTex('flareTex'),
                _intersectRoomInterior(_ox, _oy, _oz, _dx, _dy, _dz, hit) { hit.t = 34; }
            });
        // NullEngine uses CPU path cleanly; exercise full veil, beam, and 3D particle coupling
        BABYLON.MeshBuilder.CreateBox('gashouderMainStage', { width: 18, height: 0.25, depth: 9 }, scene);
        club.updateLaserCanopy({ time: 2.0, dt: 1 / 60, dtScale: 1 });
        const canopy = club._laserCanopy;
        assert.ok(canopy && canopy.veil && canopy.altVeil, 'creates primary and secondary ruled smoke-scatter veils');
        assert.equal(canopy.veil.mesh.isEnabled(), true, 'volumetric smoke veil enables when smoke is active');
        assert.equal(canopy.altVeil.mesh.isEnabled(), true, 'secondary bank-harmony veil enables when smoke is active');
        const smokeOnVeilAlpha = canopy.veil.material.alpha;
        assert.ok(smokeOnVeilAlpha > 0.12 && smokeOnVeilAlpha <= 0.38, `calibrated smoky veil alpha (${smokeOnVeilAlpha})`);

        // Gather air beams: all 55 canopy rays must register on desktop
        const airBeams = club._gatherAirBeams();
        assert.equal(club._airBeamCount, 55, 'all 55 canopy beams participate in 3D smoke-particle illumination on desktop');
        assert.ok(airBeams.slice(0, 55).every(b => b.canopyBeam === true));

        // Place a fog plume puff directly on centre bank 2's middle beam and another on harmony bank 1's middle beam
        const b2 = canopy.banks[2], ray2 = b2.beams[5];
        const b1 = canopy.banks[1], ray1 = b1.beams[5];
        const puffPri = {
            position: new BABYLON.Vector3(
                b2.originPos.x + ray2._airDirX * 10,
                b2.originPos.y + ray2._airDirY * 10,
                b2.originPos.z + ray2._airDirZ * 10
            ),
            size: 1.5,
            color: { r: 0.035, g: 0.04, b: 0.055, a: 0.18 }
        };
        const puffAlt = {
            position: new BABYLON.Vector3(
                b1.originPos.x + ray1._airDirX * 10,
                b1.originPos.y + ray1._airDirY * 10,
                b1.originPos.z + ray1._airDirZ * 10
            ),
            size: 1.5,
            color: { r: 0.035, g: 0.04, b: 0.055, a: 0.18 }
        };
        const farUnlitBeam = canopy.banks[0].beams[0];
        farUnlitBeam.mediumDensity = 0;
        ray2.mediumDensity = 0;

        for (let step = 0; step < 24; step++) {
            frameId++;
            puffPri.color = { r: 0.035, g: 0.04, b: 0.055, a: 0.18 };
            puffAlt.color = { r: 0.035, g: 0.04, b: 0.055, a: 0.18 };
            club._lightAirParticles([puffPri, puffAlt], 'plume');
        }
        assert.ok(puffPri.color.g > puffPri.color.b * 1.8 && puffPri.color.a > 0.25,
            'plume sliced by primary bank 2 glows hue-true emerald');
        assert.ok(puffAlt.color.b > puffAlt.color.r * 4 && puffAlt.color.a > 0.25,
            'plume sliced by harmony bank 1 glows hue-true cyan');
        assert.ok(puffPri.color.g <= 1.40 && puffAlt.color.b <= 1.40,
            'pre-ACES plume channel ceiling prevents overlapping puffs clipping to white');
        assert.ok(ray2.mediumDensity > farUnlitBeam.mediumDensity * 3,
            'real 3D fog plumes create localized mediumDensity spikes on crossed canopy beams');

        // Forward Mie scatter check: looking toward the stage (+Z ray toward camera) is brighter than looking from behind
        const forwardLit = puffPri._airLightState.beam.lit;
        cam.position.set(0, 4.5, -26); // Behind stage totems looking +Z
        cam.getViewMatrix(true);
        puffPri._airLightState = null;
        for (let step = 0; step < 24; step++) {
            frameId++;
            puffPri.color = { r: 0.035, g: 0.04, b: 0.055, a: 0.18 };
            club._lightAirParticles([puffPri], 'plume');
        }
        const backLit = puffPri._airLightState.beam.lit;
        assert.ok(forwardLit > backLit * 1.6,
            `coherent laser forward Mie scatter toward dancefloor (${forwardLit}) exceeds stage back-scatter (${backLit})`);

        // Turning SMOKE OFF disables the volumetric scatter veil and drops beam scatter to a faint clear-air trace
        club.smokeActive = false;
        club._smokeLevel = 0;
        club._smokeImmersion = 0;
        club.updateLaserCanopy({ time: 3.0, dt: 1 / 60, dtScale: 1 });
        assert.equal(canopy.veil.mesh.isEnabled(), false, 'clear air (smoke off) disables the volumetric scatter veil');
        assert.equal(canopy.altVeil.mesh.isEnabled(), false, 'clear air disables the secondary scatter veil');

        // Blackout & disposal
        club._smokeLevel = 1;
        club.smokeActive = true;
        club.masterIntensity = 0;
        club.updateLaserCanopy({ time: 3.5, dt: 1 / 60, dtScale: 1 });
        assert.equal(canopy.batch.mesh.isEnabled(), false);
        assert.equal(canopy.veil.mesh.isEnabled(), false);
        club._disposeLaserCanopy();
        assert.equal(club._laserCanopy, null);
    } finally {
        globalThis.OffscreenCanvas = origOffscreen;
        BABYLON.DynamicTexture.prototype.update = origUpdate;
        scene.dispose();
        engine.dispose();
    }
});

