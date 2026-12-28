import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { browserFailures, enterVR, exitVR, expectHealthyRuntime, useQuestHarness } from './support.mjs';
import { renderFrames, snapshotResourceBudget } from './xr-measure.mjs';

useQuestHarness({ music: true });

test('single-clip dancers wake before either XR eye sees them', async ({ page }) => {
    test.setTimeout(600_000);
    await page.addInitScript(() => localStorage.setItem('vrclub.gashouderCrowdCount', '24'));
    await page.goto('/?venue=gashouder&preset=techno');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready && window.vrClub.npcAvatars?.some(n =>
        n.name?.startsWith('dancer') && !n.dance && n.animations?.length === 1), null, { timeout: 300_000 });
    await enterVR(page, { floorPosition: [0, 0, -4] });
    await page.evaluate(() => {
        const club = window.vrClub, camera = club._playerCamera();
        club.showDirector.enabled = false;
        club.vjManualMode = true;
        club.laserSheetActive = false;
        const npc = club.npcAvatars.find(n => n.name?.startsWith('dancer') && !n.dance && n.animations?.length === 1);
        const eye = camera.globalPosition || camera.position;
        const forward = camera.getDirection(BABYLON.Axis.Z);
        npc.root.position.set(eye.x - forward.x * 10, 0, eye.z - forward.z * 10);
        window.__offscreenDancer = npc;
    });
    await page.waitForFunction(() => !!window.__offscreenDancer._offscreenDance, null, { timeout: 60_000 });
    await page.evaluate(() => {
        const scene = window.vrClub.scene;
        window.__visiblePaused = 0;
        window.__eyeChecks = 0;
        window.__eyeObserver = scene.onBeforeCameraRenderObservable.add(camera => {
            const npc = window.__offscreenDancer;
            if (!camera.isRigCamera) return;
            window.__eyeChecks++;
            const planes = BABYLON.Frustum.GetPlanes(camera.getTransformationMatrix());
            if (npc._offscreenDance && npc.meshes.some(mesh => mesh.isInFrustum(planes))) window.__visiblePaused++;
        });
        window.__iwerDevice.quaternion.set(0, 1, 0, 0);
    });
    await page.waitForFunction(() => window.__eyeChecks >= 4, null, { timeout: 60_000 });
    const result = await page.evaluate(() => {
        const npc = window.__offscreenDancer;
        window.vrClub.scene.onBeforeCameraRenderObservable.remove(window.__eyeObserver);
        return { visiblePaused: window.__visiblePaused, eyeChecks: window.__eyeChecks,
            paused: !!npc._offscreenDance, playing: npc.animations[0].isPlaying };
    });
    expect(result.eyeChecks).toBeGreaterThanOrEqual(4);
    expect(result.visiblePaused).toBe(0);
    expect(result.paused).toBe(false);
    expect(result.playing).toBe(true);
    await expectHealthyRuntime(page);
});
for (const venue of ['nocturne', 'gashouder']) {
test(`${venue} mirror tiles project illuminated reflections through a full turn`, async ({ page }) => {
    await page.goto(venue === 'gashouder' ? '/?venue=gashouder&preset=techno' : '/');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    const result = await page.evaluate(async () => {
        const club = window.vrClub;
        await club.modelLoadPromise;
        club.mirrorBallActive = true;
        club.masterIntensity = 1;
        const batch = club.mirrorReflectionBatch;
        const samples = {};
        const previousTier = club.graphicsTier;
        const previousVR = club.isInVRMode;
        for (const [label, tier, vr] of [
            ['balanced', 'balanced', false], ['high', 'high', false], ['ultra', 'ultra', false],
            ['balanced-vr', 'balanced', true]
        ]) {
            club.graphicsTier = tier;
            club.isInVRMode = vr;
            samples[label] = [];
            for (let step = 0; step < 72; step++) {
                club.mirrorBallRotation = step * Math.PI / 36;
                club.mirrorBall.rotation.set(0.013, club.mirrorBallRotation, -0.02);
                club._updateMirrorReflectionBatch();
                samples[label].push({
                    spots: batch.spots.thinInstanceCount,
                    rays: batch.rays.thinInstanceCount,
                    finite: Array.from(batch.spotMatrices.subarray(0, batch.spots.thinInstanceCount * 16))
                        .every(Number.isFinite)
                });
            }
        }
        club.graphicsTier = previousTier;
        club.isInVRMode = previousVR;
        return { venue: club.venueId, tiles: club.mirrorTileBatch.count, samples };
    });
    expect(result.venue).toBe(venue);
    expect(result.tiles).toBe(288);
    for (const [tier, samples] of Object.entries(result.samples)) {
        const average = key => samples.reduce((sum, sample) => sum + sample[key], 0) / samples.length;
        console.log(`${venue} ${tier}: ${average('spots').toFixed(1)} spots, ${average('rays').toFixed(1)} rays`);
        const [spots, rays] = tier === 'balanced-vr' && venue === 'gashouder' ? [72, 24] :
            { balanced: [96, 32], high: [180, 52], ultra: [280, 64], 'balanced-vr': [96, 32] }[tier];
        expect(average('spots')).toBeGreaterThan(spots * 0.9);
        expect(average('rays')).toBeGreaterThan(rays * 0.85);
        for (const sample of samples) {
            expect(sample.spots).toBeLessThanOrEqual(spots);
            expect(sample.rays).toBeLessThanOrEqual(rays);
            expect(sample.finite).toBe(true);
        }
    }
});
}

test('projector depth shadows follow opaque casters in the fan and smoke', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async () => {
        const B = window.BABYLON;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const engine = new B.Engine(canvas);
        const scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0, 0, 0, 1);
        const camera = new B.FreeCamera('viewer', new B.Vector3(0, 8, 0), scene);
        camera.setTarget(new B.Vector3(0, 0, 0));
        scene.activeCamera = camera;
        const left = new B.TransformNode('left', scene), right = new B.TransformNode('right', scene);
        left.position.set(0, 0, -4);
        right.position.set(2, 0, -4);
        const sheet = { housing: left, ox: 0, oy: 0, oz: -4,
            fx: 0, fy: 0, fz: 1, nx: 0, ny: 1, nz: 0, rx: 1, ry: 0, rz: 0 };
        const secondSheet = { ...sheet, housing: right, ox: 2 };
        const sheets = [sheet];
        const club = { scene, engine, _laserSheetMounts: { ceilingLeft: { housing: left }, ceilingRight: { housing: right } },
            _airSheetCount: 1, _gatherAirSheets: () => sheets, npcAvatars: [] };
        const shadows = new window.LaserSheetShadows(club);
        const notices = [];
        club._laserSheetShadows = shadows;
        club.showErrorMessage = message => notices.push(message);
        const material = new B.StandardMaterial('casterMaterial', scene);
        shadows.attachCaster(material);
        const caster = B.MeshBuilder.CreateBox('caster', { size: 1 }, scene);
        caster.position.z = -1;
        caster.material = material;
        club.npcAvatars.push({ root: caster, meshes: [caster] });
        const fanMat = new B.StandardMaterial('fanMaterial', scene);
        fanMat.disableLighting = true;
        fanMat.emissiveColor.set(0, 1, 0);
        shadows.attachFan(fanMat);
        const fan = B.MeshBuilder.CreateGround('fan', { width: 7, height: 7 }, scene);
        fan.material = fanMat;
        const sample = async () => {
            shadows.update();
            scene.render();
            await new Promise(resolve => setTimeout(resolve, 200));
            const entry = shadows.targets[0];
            const pixels = await entry.target.readPixels();
            entry.pixels = pixels;
            entry.snapshot = { ...sheet };
            entry.receivedAt = performance.now();
            const image = await engine.readPixels(0, 0, 256, 256);
            const point = new B.Vector3(0, 0, 1);
            const projected = B.Vector3.Project(point, B.Matrix.Identity(), scene.getTransformMatrix(),
                camera.viewport.toGlobal(256, 256));
            const pixelIndex = (Math.floor(projected.y) * 256 + Math.floor(projected.x)) * 4;
            const probe = { gashouderLighting: {}, _laserSheetLength: 64, _laserSheetShadows: shadows };
            const smoke = window.VRClubAnimationCore.prototype._sampleAirSheets.call(probe, point, 0.1, false, 1, null, [sheet], 1);
            return { blocked: shadows.visibility({ x: 0, y: 0, z: 1 }, sheet),
                open: shadows.visibility({ x: 2, y: 0, z: 1 }, sheet), smoke, fan: image[pixelIndex + 1] };
        };
        await scene.whenReadyAsync();
        const before = await sample();
        caster.position.x = 1.2;
        const after = await sample();
        caster.position.set(0, 0.6, -1);
        await sample();
        const heightTop = shadows.visibility({ x: 0, y: 1, z: 1 }, sheet);
        const heightBottom = shadows.visibility({ x: 0, y: -1, z: 1 }, sheet);
        caster.position.set(0, 0, -1);
        sheets.push(secondSheet);
        club._airSheetCount = 2;
        await sample();
        const second = shadows.targets[1];
        second.pixels = await second.target.readPixels();
        second.snapshot = { ...secondSheet };
        second.receivedAt = performance.now();
        const both = [shadows.visibility({ x: 0, y: 0, z: 1 }, sheet),
            shadows.visibility({ x: 0, y: 0, z: 1 }, secondSheet)];
        sheets.shift();
        club._airSheetCount = 1;
        shadows.update();
        const single = scene.customRenderTargets.length;
        club._airSheetCount = 0;
        shadows.update();
        const disabled = scene.customRenderTargets.length;
        const logError = console.error;
        console.error = () => {};
        let readbackFailure;
        try {
            const entry = { active: true, pending: false, lastRead: -Infinity, generation: 0,
                sheet, pixels: new Uint8Array(4), snapshot: {}, target: {
                    readPixels() { throw new Error('Forced readback failure'); }
                } };
            shadows.read(entry);
            readbackFailure = { pending: entry.pending, pixels: entry.pixels, snapshot: entry.snapshot,
                reported: shadows.failedReadback, notice: notices.pop() };
            fanMat.onError(null, 'Forced shader failure');
            shadows.update();
        } finally {
            console.error = logError;
        }
        scene.render();
        await scene.whenReadyAsync();
        const fallback = { owner: club._laserSheetShadows, disposed: shadows.disposed,
            caster: material._laserSheetShadowCaster.disabled, fan: fanMat._laserSheetShadowReceiver.disabled,
            notices, ready: fanMat.isReady(fan) };
        scene.dispose();
        engine.dispose();
        return { before, after, heightTop, heightBottom, both, single, disabled, readbackFailure, fallback };
    });
    expect(result.before.blocked).toBe(0);
    expect(result.before.open).toBe(1);
    expect(result.after.blocked).toBe(1);
    expect(result.after.open).toBe(0);
    expect(result.heightTop).toBe(0);
    expect(result.heightBottom).toBe(1);
    expect(result.both).toEqual([0, 1]);
    expect(result.single).toBe(1);
    expect(result.disabled).toBe(0);
    expect(result.readbackFailure).toEqual({ pending: false, pixels: null, snapshot: null, reported: true,
        notice: 'Laser-sheet smoke shadows are unavailable on this device.' });
    expect(result.fallback).toEqual({ owner: null, disposed: true, caster: true, fan: true,
        notices: ['Laser-sheet shadows are unavailable; standard laser lighting restored.'], ready: true });
    expect(result.before.smoke).toBe(0);
    expect(result.after.smoke).toBeGreaterThan(0.1);
    expect(result.after.fan).toBeGreaterThan(result.before.fan + 20);
});

for (const url of ['js/models/avatars/club-crowd-f1.glb', 'js/models/characters/nia.glb']) {
test(`projector depth captures animated CPU and GPU dancer silhouettes: ${url}`, async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async url => {
        const B = window.BABYLON;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const engine = new B.Engine(canvas);
        const scene = new B.Scene(engine);
        scene.activeCamera = new B.FreeCamera('viewer', new B.Vector3(0, 1, -6), scene);
        scene.activeCamera.setTarget(new B.Vector3(0, 1, 0));
        const container = await B.SceneLoader.LoadAssetContainerAsync('', URL.createObjectURL(
            new Blob([await window.ModelLoader.inflate(await (await fetch(url)).arrayBuffer())])), scene, null, '.glb');
        container.characterSourceId = 'test';
        container.animationGroups.forEach(group => group.stop());
        const entry = container.instantiateModelsToScene(name => `dancerTest_${name}`, false, { doNotInstantiate: true });
        const group = entry.animationGroups.find(item => item.name === 'dancerTest_Groove_Bounce');
        entry.animationGroups.forEach(item => item.stop());
        const npc = { name: 'dancerTest', characterSourceId: 'test', root: entry.rootNodes[0],
            meshes: entry.rootNodes.flatMap(root => root.getChildMeshes()), animations: [group] };
        npc.root.computeWorldMatrix(true);
        const bounds = npc.root.getHierarchyBoundingVectors(true);
        const left = new B.TransformNode('projector', scene), right = new B.TransformNode('otherProjector', scene);
        left.position.set((bounds.min.x + bounds.max.x) / 2, (bounds.min.y + bounds.max.y) / 2, bounds.min.z - 4);
        const sheet = { housing: left, ox: left.position.x, oy: left.position.y, oz: left.position.z,
            fx: 0, fy: 0, fz: 1, nx: 0, ny: 1, nz: 0, rx: 1, ry: 0, rz: 0 };
        const factory = new window.MaterialFactory(scene, 3);
        const club = { scene, engine, materialFactory: factory, _crowdSourceContainers: [container],
            _laserSheetMounts: { ceilingLeft: { housing: left }, ceilingRight: { housing: right } },
            _airSheetCount: 1, _gatherAirSheets: () => [sheet], npcAvatars: [npc] };
        const shadows = new window.LaserSheetShadows(club);
        club._attachLaserSheetSurface = material => shadows.attachCaster(material);
        npc.meshes.forEach(mesh => shadows.attachCaster(mesh.material));
        const gpu = new window.GashouderGPUCrowd(club);
        club._gashouderGPUCrowd = gpu;
        try {
            group.start(true);
            group.pause();
            scene.animationsEnabled = false;
            await gpu.prepare(npc);
            const renderDepth = async () => {
                for (let i = 0; i < 10; i++) {
                    scene.render();
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
                return Array.from(await shadows.targets[0].target.readPixels());
            };
            const cpu = [];
            for (const phase of [0.25, 0.70]) {
                group.goToFrame(group.from + phase * (group.to - group.from));
                npc.meshes.forEach(mesh => mesh.skeleton?.prepare(true));
                cpu.push(await renderDepth());
            }
            gpu.acquire(npc, gpu.records.get('test'));
            gpu.time = 0;
            const state = npc._gpuCrowd;
            state.blend = 1;
            const baked = [];
            for (const phase of [0.25, 0.70]) {
                state.phase = phase;
                state.anchorDirty = state.previousDirty = true;
                gpu.flush();
                baked.push(await renderDepth());
            }
            const compare = (a, b) => {
                let union = 0, intersection = 0, changed = 0, occupied = 0;
                for (let i = 0; i < a.length; i += 4) {
                    const x = a[i] < 254, y = b[i] < 254;
                    if (x || y) union++;
                    if (x && y) intersection++;
                    if (x !== y) changed++;
                    if (x) occupied++;
                }
                return { occupied, union, intersection, changed };
            };
            return { first: compare(cpu[0], baked[0]), second: compare(cpu[1], baked[1]), motion: compare(cpu[0], cpu[1]) };
        } finally {
            gpu.dispose();
            shadows.dispose();
            factory.dispose();
            scene.dispose();
            engine.dispose();
        }
    }, url);
    expect(result.first.occupied).toBeGreaterThan(100);
    expect(result.second.occupied).toBeGreaterThan(100);
    expect(result.first.intersection / result.first.union).toBeGreaterThan(0.8);
    expect(result.second.intersection / result.second.union).toBeGreaterThan(0.8);
    expect(result.motion.changed).toBeGreaterThan(50);
});
}

test('laser sheets illuminate dancer materials only along the moving fan', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.waitForFunction(() => window.vrClub?.npcAvatars?.some(npc => npc.name.startsWith('dancer')), null, { timeout: 180_000 });
    const result = await page.evaluate(async () => {
        const club = window.vrClub;
        const dancer = club.npcAvatars.find(npc => npc.name.startsWith('dancer'));
        const dancerHasPlugin = dancer.meshes.filter(mesh => mesh.material).every(mesh => !!mesh.material._laserSheetSurface);
        const engine = club.engine;
        const scene = new BABYLON.Scene(engine);
        scene.clearColor = new BABYLON.Color4(0, 0, 0, 1);
        const camera = new BABYLON.FreeCamera('testCamera', new BABYLON.Vector3(0, 1, -5), scene);
        camera.setTarget(new BABYLON.Vector3(0, 1, 0));
        scene.activeCamera = camera;
        const sheet = { ox: 0, oy: 1, oz: -4, fx: 0, fy: 0, fz: 1,
            nx: 0, ny: 1, nz: 0, rx: 1, ry: 0, rz: 0 };
        const secondSheet = { ...sheet };
        const sheets = [sheet, secondSheet];
        const probe = Object.create(club);
        Object.assign(probe, {
            scene, gashouderLighting: {}, masterIntensity: 1, laserSheetBrightness: 1,
            _laserSheetLength: 64, _airSheetCount: 1, _gatherAirSheets: () => sheets,
            _laserColor: () => ({ r: 0, g: 1, b: 0 })
        });
        const material = new BABYLON.PBRMaterial('probe', scene);
        material.albedoColor = new BABYLON.Color3(1, 1, 1);
        material.metallic = 0;
        material.emissiveColor = new BABYLON.Color3(0.1, 0.1, 0.1);
        material.backFaceCulling = false;
        const plane = BABYLON.MeshBuilder.CreatePlane('dancerSurfaceProbe', { size: 2 }, scene);
        plane.position.y = 1;
        plane.material = material;
        probe._attachLaserSheetSurface(material);
        await scene.whenReadyAsync();
        const render = async () => {
            scene.render();
            return engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
        };
        probe.laserSheetBrightness = 0;
        const off = await render();
        probe.laserSheetBrightness = 1;
        const on = await render();
        sheet.oy = 2.5;
        const moved = await render();
        probe._airSheetCount = 2;
        const follower = await render();
        probe.masterIntensity = 0;
        const blackout = await render();
        probe.masterIntensity = 1;
        const width = engine.getRenderWidth(), height = engine.getRenderHeight();
        let changed = 0, green = 0, other = 0, peakY = 0, peak = 0, movedChanged = 0, followerChanged = 0, blackChanged = 0;
        for (let y = 0; y < height; y++) {
            let row = 0;
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                const g = Math.max(0, on[i + 1] - off[i + 1]);
                row += g;
                green += g;
                other += Math.max(0, on[i] - off[i]) + Math.max(0, on[i + 2] - off[i + 2]);
                if (g > 4) changed++;
                if (Math.abs(moved[i + 1] - off[i + 1]) > 4) movedChanged++;
                if (follower[i + 1] - off[i + 1] > 4) followerChanged++;
                if (Math.abs(blackout[i + 1] - off[i + 1]) > 4) blackChanged++;
            }
            if (row > peak) { peak = row; peakY = y; }
        }
        const standard = new BABYLON.StandardMaterial('standardProbe', scene);
        standard.diffuseColor = new BABYLON.Color3(1, 1, 1);
        standard.emissiveColor = new BABYLON.Color3(0.1, 0.1, 0.1);
        standard.backFaceCulling = false;
        plane.material = standard;
        probe._attachLaserSheetSurface(standard);
        await scene.whenReadyAsync();
        sheet.oy = 1;
        probe.laserSheetBrightness = 0;
        const standardOff = await render();
        probe.laserSheetBrightness = 1;
        const standardOn = await render();
        let standardChanged = 0;
        for (let i = 1; i < standardOn.length; i += 4) {
            if (standardOn[i] - standardOff[i] > 4) standardChanged++;
        }
        scene.dispose();
        return { changed, green, other, peakY, height, movedChanged, followerChanged, blackChanged, dancerHasPlugin, standardChanged };
    });
    expect(result.dancerHasPlugin).toBe(true);
    expect(result.changed).toBeGreaterThan(100);
    expect(result.green).toBeGreaterThan(result.other * 3);
    expect(Math.abs(result.peakY - result.height / 2)).toBeLessThan(30);
    expect(result.movedChanged).toBe(0);
    expect(result.followerChanged).toBeGreaterThan(100);
    expect(result.blackChanged).toBe(0);
    expect(result.standardChanged).toBeGreaterThan(100);
    await expectHealthyRuntime(page);
});

test('stage laser trusses fit their mounts and leave space behind the DJ', async ({ page }) => {
    expect((await page.request.get('/textures/ceiling/diff.jpg')).status()).toBe(404);
    expect((await page.request.get('/textures/brushedCeiling/diff.jpg')).ok()).toBe(true);
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    const result = await page.evaluate(async () => {
        const club = window.vrClub;
        await club.modelLoadPromise;
        await club.scene.whenReadyAsync();
        const hw = club._laserCanopyStageHardware;
        const stage = window.GASHOUDER_VENUE.stage;
        const canopy = club._createLaserCanopy();
        return {
            fallback: hw.fallbackTrusses.isEnabled(),
            count: hw.trussInstances.length,
            shared: hw.trussInstances.slice(1).every(mesh => mesh.sourceMesh === hw.trussInstances[0]),
            textureSizes: hw.trussInstances[0].material.getActiveTextures().map(texture => texture.getSize().width),
            trusses: hw.trussInstances.map((mesh, i) => {
                mesh.computeWorldMatrix(true);
                const box = mesh.getBoundingInfo().boundingBox;
                const mount = hw.mounts[i];
                const origin = canopy.banks[i].originPos;
                return {
                    left: box.minimumWorld.x, right: box.maximumWorld.x,
                    bottom: box.minimumWorld.y, top: box.maximumWorld.y,
                    back: box.minimumWorld.z, front: box.maximumWorld.z,
                    mount, origin: { x: origin.x, y: origin.y, z: origin.z }
                };
            }),
            sheets: Object.values(club._laserSheetMounts).map(({ housing, aperture }) => {
                housing.computeWorldMatrix(true);
                aperture.computeWorldMatrix(true);
                const source = BABYLON.Vector3.TransformCoordinates(
                    new BABYLON.Vector3(0, 0, 0.25), housing.getWorldMatrix());
                const slit = aperture.getAbsolutePosition();
                return {
                    x: housing.position.x, y: housing.position.y, z: housing.position.z,
                    apertureGap: BABYLON.Vector3.Distance(source, slit)
                };
            }),
            stage, djZ: club._djDesk().near - 0.18
        };
    });
    expect(result.fallback).toBe(false);
    expect(result.count).toBe(5);
    expect(result.shared).toBe(true);
    expect(result.textureSizes).toEqual([512, 512, 512]);
    for (const truss of result.trusses) {
        expect((truss.left + truss.right) / 2).toBeCloseTo(truss.mount.x, 3);
        expect(truss.bottom).toBeCloseTo(truss.mount.deckY + 0.028, 3);
        expect(truss.top).toBeCloseTo(truss.mount.deckY + 0.028 + truss.mount.totemH, 3);
        expect(truss.back).toBeGreaterThan(result.stage.z - result.stage.depth / 2);
        expect(truss.front).toBeLessThan(result.stage.z + result.stage.depth / 2);
        expect(truss.origin.x).toBeCloseTo(truss.mount.x, 3);
        expect(truss.origin.y).toBeCloseTo(truss.mount.apertureY, 3);
        expect(truss.origin.z).toBeCloseTo(truss.mount.apertureZ + 0.03, 3);
    }
    for (let i = 0; i < result.sheets.length; i++) {
        const stand = result.trusses[i === 0 ? 0 : 4].mount;
        const sheet = result.sheets[i];
        expect(sheet.x).toBeCloseTo(stand.x + Math.sign(stand.x) * 0.56, 4);
        expect(sheet.y).toBeCloseTo(stand.deckY + stand.totemH + 0.20, 4);
        expect(sheet.z).toBeCloseTo(stand.z + 0.40, 4);
        expect(sheet.apertureGap).toBeCloseTo(0.04, 4);
    }
    expect(result.djZ - result.trusses[2].front).toBeGreaterThan(2);
});

test('stage-mounted laser sheets retain both and single-projector modes in XR', async ({ page }) => {
    await page.goto('/?venue=gashouder&preset=techno');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    await enterVR(page);
    const modes = await page.evaluate(() => {
        const club = window.vrClub;
        club.takeLightControl();
        club.laserSheetActive = true;
        club.masterIntensity = 1;
        return ['both', 'ceilingLeft', 'ceilingRight'].map((origin, i) => {
            club.laserSheetOrigin = origin;
            club.configureLaserSheetVariant();
            club.updateLaserSheet({ time: 20 + i / 60, dt: 1 / 60, audio: {} });
            const lead = club.laserSheetSource.position;
            const pitch = club.laserSheetSource.rotation.x;
            club._laserSheetScanTime = undefined;
            club._laserSheetLastPoseTime = undefined;
            const heights = [];
            for (let frame = 0; frame < 1200; frame++) {
                club._poseLaserSheet(frame / 10);
                const source = club.laserSheetSource;
                source.computeWorldMatrix(true);
                const normal = BABYLON.Vector3.TransformNormal(
                    new BABYLON.Vector3(0, 1, 0), source.getWorldMatrix());
                const position = source.getAbsolutePosition();
                heights.push(position.y - (normal.x * -position.x + normal.z * (-9 - position.z)) / normal.y);
            }
            club._airSheetFrame = -1;
            club._laserSheetShadows.update();
            return {
                origin,
                x: lead.x, y: lead.y, z: lead.z,
                visible: club.laserSheet.isVisible,
                follower: club._laserSheetFanB.sheet.isVisible,
                shadowTargets: club._laserSheetShadows.targets.map(entry => entry.active),
                casters: club._laserSheetShadows.targets.reduce((n, entry) =>
                    n + (entry.active ? entry.target.renderList.length : 0), 0),
                pitch, minHeight: Math.min(...heights), maxHeight: Math.max(...heights)
            };
        });
    });
    expect(modes.map(mode => mode.visible)).toEqual([true, true, true]);
    expect(modes.map(mode => mode.follower)).toEqual([true, false, false]);
    expect(modes.map(mode => mode.shadowTargets)).toEqual([[true, true], [true, false], [false, true]]);
    expect(modes.every(mode => mode.casters > 0)).toBe(true);
    expect(modes[0].x).toBeCloseTo(-8.36, 3);
    expect(modes[1].x).toBeCloseTo(-8.36, 3);
    expect(modes[2].x).toBeCloseTo(8.36, 3);
    for (const mode of modes) {
        expect(mode.y).toBeCloseTo(4.075, 3);
        expect(mode.z).toBeCloseTo(-22.95, 3);
        expect(mode.pitch).toBeGreaterThan(0);
        expect(mode.minHeight).toBeLessThan(1);
        expect(mode.maxHeight).toBeGreaterThan(2);
    }
    const disabled = await page.evaluate(() => {
        const club = window.vrClub;
        const results = [];
        for (const [active, brightness, master] of [[true, 0, 1], [true, 1, 0], [false, 1, 1]]) {
            club.laserSheetActive = active;
            club.laserSheetBrightness = brightness;
            club.masterIntensity = master;
            club._airSheetFrame = -1;
            club._laserSheetShadows.update();
            results.push(club._laserSheetShadows.targets.filter(entry => entry.active).length);
        }
        return results;
    });
    expect(disabled).toEqual([0, 0, 0]);
    await exitVR(page);
    await expectHealthyRuntime(page);
});

test('Gashouder accelerated preview timestamps a break and return through real Web Audio', async ({ page }) => {
    const rate = 8000, samples = 120 * rate, wav = Buffer.alloc(44 + samples, 128);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
    wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(samples, 40);
    for (let i = 0; i < samples; i++) {
        const t = i / rate, phase = t % 0.5;
        const kick = t < 8 || t >= 20 ? 0.65 * Math.exp(-phase / 0.035) * Math.sin(t * Math.PI * 110) : 0;
        const pad = 0.04 * Math.sin(t * Math.PI * 1000);
        wav[44 + i] = Math.round(128 + 120 * (kick + pad));
    }
    await page.route('**/forecast-track.wav', route => {
        const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
        return route.fulfill({
            status: range ? 206 : 200, contentType: 'audio/wav',
            headers: { 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${start}-${end}/${wav.length}` } : {}) },
            body: wav.subarray(start, end + 1)
        });
    });
    await page.goto('/?venue=gashouder');
    await page.mouse.click(10, 10);
    const result = await page.evaluate(async () => {
        const context = new AudioContext();
        await context.resume();
        const errors = [];
        const club = Object.assign(Object.create(window.VRClub.prototype), {
            venueId: 'gashouder', _gashouderLookaheadEnabled: true, _audioKind: 'stream',
            audioContext: context, vjDirector: { bpm: 120 },
            _setGashouderLookaheadStatus() {},
            recordDiagnostic() {},
            showErrorMessage(message) { errors.push(message); }
        });
        const audio = club._ensureAudioElement();
        audio.src = '/forecast-track.wav';
        let timer, breakAt = null, returnAt = null, silentReturn = false, filterFrequency;
        try {
            await audio.play();
            club._createGashouderLookaheadScan(audio.currentSrc);
            filterFrequency = club._gashouderLookahead.kickFilter.frequency.value;
            timer = setInterval(() => club._updateGashouderLookahead(), 100);
            club._gashouderLookaheadTimer = timer;
            const deadline = performance.now() + 25000;
            while (performance.now() < deadline) {
                const forecast = club.getGashouderTransitionForecast();
                if (Number.isFinite(forecast?.breakAt)) breakAt = forecast.breakAt;
                if (Number.isFinite(forecast?.returnAt)) {
                    returnAt = forecast.returnAt;
                    silentReturn = audio.currentTime < returnAt;
                    break;
                }
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            const previousScan = club._gashouderLookahead;
            await new Promise(resolve => {
                audio.addEventListener('seeked', resolve, { once: true });
                audio.currentTime += 0.1;
            });
            const shortSeekInvalidated = club._audioSeekSerial > 0 && club._gashouderLookahead !== previousScan;
            return { breakAt, returnAt, silentReturn, filterFrequency, shortSeekInvalidated, errors };
        } finally {
            clearInterval(timer);
            club._disposeGashouderLookahead();
            clearInterval(club._audioWatchdog);
            audio.removeEventListener('waiting', club._onAudioWaiting);
            audio.removeEventListener('error', club._onAudioFault);
            audio.removeEventListener('playing', club._onAudioPlaying);
            audio.removeEventListener('seeking', club._onAudioSeeking);
            audio.pause(); audio.removeAttribute('src'); audio.load();
            audio.remove();
            await context.close();
        }
    });
    expect(result.errors).toEqual([]);
    expect(result.filterFrequency).toBe(480);
    expect(result.breakAt).not.toBeNull();
    expect(result.returnAt).not.toBeNull();
    expect(Math.abs(result.breakAt - 8)).toBeLessThan(0.2);
    expect(Math.abs(result.returnAt - 20)).toBeLessThan(0.2);
    expect(result.silentReturn).toBe(true);
    expect(result.shortSeekInvalidated).toBe(true);
    expect(browserFailures.get(page)).toEqual([]);
});

test('Gashouder personal effect adds gentle visual ripples, slight dizzy sway and colour tint without lifting black', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async () => {
        const B = window.BABYLON;
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 160;
        const engine = new B.Engine(canvas, false, { preserveDrawingBuffer: true });
        const scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0, 0, 0, 1);
        const camera = new B.FreeCamera('effectTestCamera', new B.Vector3(0, 0, -2), scene);
        camera.setTarget(B.Vector3.Zero());
        camera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = -1; camera.orthoRight = 1;
        camera.orthoBottom = -0.5; camera.orthoTop = 0.5;
        scene.imageProcessingConfiguration.isEnabled = false;
        const texture = new B.DynamicTexture('effectTestChart', { width: 320, height: 160 }, scene, false);
        const ctx = texture.getContext();
        const drawBars = () => {
            for (const [i, colour] of ['#000000', '#808080', '#ffffff', '#ff0000', '#00ff00', '#0000ff'].entries()) {
                ctx.fillStyle = colour;
                ctx.fillRect(i * 320 / 6, 0, 320 / 6 + 1, 160);
            }
            texture.update();
        };
        drawBars();
        const material = new B.StandardMaterial('effectTestMaterial', scene);
        material.disableLighting = true;
        material.emissiveTexture = texture;
        material.emissiveColor.set(0, 0, 0);
        const plane = B.MeshBuilder.CreatePlane('effectTestChart', { width: 2, height: 1 }, scene);
        plane.material = material;
        const club = Object.assign({}, window.GashouderExperience, {
            _gashouderExperience: { active: false }
        });
        const capture = async () => {
            scene.render();
            return engine.readPixels(0, 0, 320, 160);
        };
        try {
            await scene.whenReadyAsync();
            const before = await capture();
            club._syncGashouderExperienceCamera(camera);
            const inactivePasses = camera._postProcesses.filter(pass => pass?.name === 'gashouderPersonalEffect').length;
            club._gashouderExperience.active = true;
            club._gashouderExperience.timeOverride = 0.8;
            club._syncGashouderExperienceCamera(camera);
            const pass = club._gashouderExperience.pass;
            const deadline = performance.now() + 10_000;
            while (!pass.isReady()) {
                if (performance.now() > deadline) throw new Error('Personal effect shader did not compile.');
                await new Promise(resolve => requestAnimationFrame(resolve));
            }
            const after = await capture();
            const held = await capture();
            club._gashouderExperience.timeOverride = 2.1;
            const moved = await capture();
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, 320, 160);
            texture.update();
            const blackFrame = await capture();
            club.stopGashouderExperience();
            drawBars();
            const stopped = await capture();
            club._gashouderExperience.timeOverride = 9;
            club._syncGashouderExperienceCamera(camera);
            const stoppedLater = await capture();
            const stoppedPasses = camera._postProcesses.filter(pass => pass?.name === 'gashouderPersonalEffect').length;
            let difference = 0, source = 0, liftedBlack = 0, heldDiff = 0, swayMotion = 0, residual = 0;
            for (let i = 0; i < blackFrame.length; i += 4) {
                liftedBlack = Math.max(liftedBlack, blackFrame[i], blackFrame[i + 1], blackFrame[i + 2]);
            }
            for (let i = 0; i < before.length; i += 4) {
                const peak = Math.max(before[i], before[i + 1], before[i + 2]);
                for (let c = 0; c < 3; c++) {
                    if (peak > 40) {
                        difference += Math.abs(after[i + c] - before[i + c]);
                        source += before[i + c];
                    }
                    heldDiff = Math.max(heldDiff, Math.abs(after[i + c] - held[i + c]));
                    swayMotion += Math.abs(moved[i + c] - after[i + c]);
                    residual = Math.max(residual, Math.abs(stopped[i + c] - before[i + c]),
                        Math.abs(stoppedLater[i + c] - before[i + c]));
                }
            }
            return {
                relativeChange: difference / source,
                liftedBlack,
                heldDiff,
                inactivePasses,
                stoppedPasses,
                residual,
                meanSway: swayMotion / (320 * 160 * 3)
            };
        } finally {
            club.stopGashouderExperience();
            texture.dispose();
            scene.dispose();
            engine.dispose();
        }
    });
    expect(result.relativeChange).toBeGreaterThan(0.12);
    expect(result.liftedBlack).toBe(0);
    expect(result.heldDiff).toBeLessThanOrEqual(1);
    expect(result.meanSway).toBeGreaterThan(0.35);
    expect(result.inactivePasses).toBe(0);
    expect(result.stoppedPasses).toBe(0);
    expect(result.residual).toBe(0);
});

test('Gashouder tabletop instructions render readable rather than mirrored', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    const source = await page.evaluate(async () => {
        const club = window.vrClub, B = window.BABYLON;
        const table = club.gashouderSeatingLayout()[0];
        club.engine.stopRenderLoop();
        const camera = new B.FreeCamera('cardReadabilityTest', new B.Vector3(table.x, 3, table.z + 0.19), club.scene);
        camera.upVector.set(0, 0, 1);
        camera.setTarget(new B.Vector3(table.x, 1.076, table.z + 0.19));
        camera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = -0.4; camera.orthoRight = 0.4;
        camera.orthoTop = 0.225; camera.orthoBottom = -0.225;
        const cards = club.scene.getMeshByName('gashouderExperienceCards');
        const original = club.scene.activeCamera;
        club.scene.activeCamera = camera;
        camera.layerMask = 0x10000000;
        const mask = cards.layerMask;
        cards.layerMask = camera.layerMask;
        await club.scene.whenReadyAsync();
        club.scene.render();
        window.__restoreCardTest = () => {
            cards.layerMask = mask;
            club.scene.activeCamera = original;
            camera.dispose();
            club.engine.runRenderLoop(club._renderLoop);
        };
        return club._gashouderExperienceTexture.getContext().canvas.toDataURL();
    });
    try {
        const shot = await page.locator('#canvas').screenshot();
        await testInfo.attach('tabletop-instructions', { body: shot, contentType: 'image/png' });
        const { default: sharp } = await import('sharp');
        const actual = await sharp(shot).extract({ left: 384, top: 232, width: 512, height: 256 })
            .resize(128, 64).removeAlpha().greyscale().raw().toBuffer();
        const expected = await sharp(Buffer.from(source.split(',')[1], 'base64'))
            .resize(128, 64).removeAlpha().greyscale().raw().toBuffer();
        const correlation = (line, flip) => {
            let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
            for (let y = line * 32; y < (line + 1) * 32; y++) {
                for (let x = 0; x < 128; x++) {
                    const left = expected[y * 128 + x];
                    const right = actual[(flip ? 63 - y : y) * 128 + x];
                    a += left; b += right;
                    aa += left * left; bb += right * right; ab += left * right;
                }
            }
            const n = 128 * 32;
            return (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b));
        };
        for (const line of [0, 1]) {
            expect(correlation(line, false), 'rendered glyphs must align with the original canvas text').toBeGreaterThan(0.9);
            expect(correlation(line, false) - correlation(line, true),
                'the visible side must not show a vertically mirrored upload').toBeGreaterThan(0.5);
        }
    } finally {
        await page.evaluate(() => { window.__restoreCardTest(); delete window.__restoreCardTest; });
    }
});

test('Gashouder stage has walkable side stairs and an open underside', async ({ page }) => {
    test.setTimeout(600_000);
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    const result = await page.evaluate(() => {
        const club = window.vrClub, camera = club.camera, scene = club.scene;
        const stage = window.GASHOUDER_VENUE.stage;
        const floors = club._teleportFloorMeshes();
        const stairsMesh = scene.getMeshByName('gashouderStageStairs');
        const outerX = stage.width / 2 + stage.stairSteps * stage.stairDepth;
        const teleport = [-1, 1].map(side =>
            Array.from({ length: stage.stairSteps }, (_, i) => {
                const stepX = stage.x + side * (outerX - (i + 0.5) * stage.stairDepth);
                const ray = new window.BABYLON.Ray(
                    new window.BABYLON.Vector3(stepX, 3, stage.stairZ),
                    new window.BABYLON.Vector3(0, -1, 0),
                    4
                );
                return floors.includes(stairsMesh) && stairsMesh.subMeshes.length === 1 &&
                    ray.intersectsMesh(stairsMesh, false).hit;
            }));
        club.engine.stopRenderLoop();
        const walk = (x, z, dx, dz, n, level = 0) => {
            camera.position.set(x, 1.7 + level, z);
            club._walkLevel = level;
            let maxLevel = level;
            for (let i = 0; i < n; i++) {
                camera.cameraDirection.set(dx, 0, dz);
                camera._updatePosition();
                club._updateWalkSurface();
                maxLevel = Math.max(maxLevel, club._walkLevel);
            }
            return { x: camera.position.x, z: camera.position.z, level: club._walkLevel, maxLevel };
        };
        const stairs = [-1, 1].map(side => {
            const up = walk(side * 13, stage.stairZ, -side * 0.1, 0, 45);
            const down = walk(up.x, stage.stairZ, side * 0.1, 0, 45, up.level);
            return { up, down };
        });
        const under = walk(1.5, -14, 0, -0.1, 35);
        const out = walk(under.x, under.z, 0, 0.1, 35, under.level);
        club.engine.runRenderLoop(club._renderLoop);
        return { stairs, under, out, teleport };
    });
    expect(result.teleport.flat().every(Boolean)).toBe(true);
    for (const { up, down } of result.stairs) {
        expect(up.level, JSON.stringify(up)).toBeCloseTo(1.8);
        expect(down.level, JSON.stringify(down)).toBeCloseTo(0);
    }
    expect(result.under.z, JSON.stringify(result.under)).toBeLessThan(-17);
    expect(result.under.maxLevel).toBe(0);
    expect(result.out.z, JSON.stringify(result.out)).toBeGreaterThan(-15);
    await enterVR(page);
    const vr = await page.evaluate(() => {
        const club = window.vrClub, camera = club.vrHelper.baseExperience.camera;
        const stage = window.GASHOUDER_VENUE.stage;
        const eye = club._xrHeadHeight();
        return [-1, 1].map(side => {
            camera.position.set(side * 12.59, eye, stage.stairZ);
            const levels = [];
            for (let i = 0; i < stage.stairSteps; i++) {
                camera.position.x = side * (stage.width / 2 + (stage.stairSteps - i - 0.5) * stage.stairDepth);
                club._updateVRWalkSurface(camera);
                levels.push(camera.position.y - eye);
            }
            return levels;
        });
    });
    for (const levels of vr) {
        expect(levels[0]).toBeCloseTo(0.15);
        expect(levels.at(-1)).toBeCloseTo(1.8);
        expect(levels.every((level, i) => i === 0 || level >= levels[i - 1])).toBe(true);
    }
    await exitVR(page);
    await expectHealthyRuntime(page);
});

test('Gashouder inactive VR menu stays world-locked before effect use and after stop or expiry', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    await enterVR(page);
    await page.evaluate(() => {
        window.vrClub.toggleVRQuickMenu(true);
        window.vrClub._showVRQuickMenuPage('home');
    });
    const sampleMenu = () => page.evaluate(async () => {
        const club = window.vrClub, B = window.BABYLON;
        const root = club._vrQuickMenuRoot;
        const camera = club.vrHelper.baseExperience.camera;
        const eye = camera.rigCameras[0] || camera;
        const viewport = eye.viewport.toGlobal(club.engine.getRenderWidth(), club.engine.getRenderHeight());
        const corner = new B.Vector3(0.5, 0.3, 0);
        const projected = () => B.Vector3.Project(corner, root.computeWorldMatrix(true),
            eye.getTransformationMatrix(), viewport);
        const initial = projected(), matrix = Array.from(root.getWorldMatrix().m);
        let pixelDrift = 0, worldDrift = 0, effectPasses = 0;
        for (let frame = 0; frame < 30; frame++) {
            await new Promise(resolve => club.scene.onAfterRenderObservable.addOnce(resolve));
            const point = projected();
            pixelDrift = Math.max(pixelDrift, Math.hypot(point.x - initial.x, point.y - initial.y));
            worldDrift = Math.max(worldDrift, ...Array.from(root.getWorldMatrix().m,
                (value, index) => Math.abs(value - matrix[index])));
            for (const cam of club.scene.cameras) {
                effectPasses += cam._postProcesses.filter(pass => pass?.name === 'gashouderPersonalEffect').length;
            }
        }
        return { pixelDrift, worldDrift, effectPasses, active: !!club._gashouderExperience?.active };
    });
    const fresh = await sampleMenu();
    for (const mode of ['stop', 'expiry']) {
        expect(await page.evaluate(() => window.vrClub.startGashouderExperience())).toBe(true);
        await page.waitForFunction(() => window.vrClub._gashouderExperience.pass.isReady());
        await page.evaluate(mode => {
            const club = window.vrClub;
            if (mode === 'stop') club.stopGashouderExperience();
            else {
                club._gashouderExperience.endsAt = Date.now() - 1;
                document.dispatchEvent(new Event('visibilitychange'));
            }
        }, mode);
        const sample = await sampleMenu();
        expect(sample.active).toBe(false);
        expect(sample.effectPasses).toBe(0);
        expect(sample.worldDrift).toBe(0);
        expect(sample.pixelDrift).toBeLessThan(0.001);
    }
    expect(fresh.active).toBe(false);
    expect(fresh.effectPasses).toBe(0);
    expect(fresh.worldDrift).toBe(0);
    expect(fresh.pixelDrift).toBeLessThan(0.001);
    await exitVR(page);
    await expectHealthyRuntime(page);
});

test('Gashouder table effect requires consent, stays personal and can be stopped in VR', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    const attachedEffects = () => page.evaluate(() => window.vrClub.scene.cameras.reduce((count, camera) =>
        count + camera._postProcesses.filter(pass => pass?.name === 'gashouderPersonalEffect').length, 0));
    expect(await attachedEffects()).toBe(0);
    const selectCard = () => {
        const club = window.vrClub, B = window.BABYLON;
        const table = club.gashouderSeatingLayout()[0];
        const ray = new B.Ray(new B.Vector3(table.x, 2, table.z + 0.19), new B.Vector3(0, -1, 0), 2);
        const pick = club.scene.pickWithRay(ray, mesh => mesh.metadata?.vrclubGashouderExperience);
        return { hit: !!pick?.hit, pressed: club.pressGashouderExperience(pick) };
    };
    expect(await page.evaluate(selectCard)).toEqual({ hit: true, pressed: true });
    await expect(page.locator('#gashouderEffectDialog')).toBeVisible();
    await page.locator('#gashouderEffectCancel').click();
    expect(await page.evaluate(() => !!window.vrClub._gashouderExperience?.active)).toBe(false);
    expect(await attachedEffects()).toBe(0);
    await page.evaluate(selectCard);
    await page.locator('#gashouderEffectStart').click();
    await page.waitForFunction(() => window.vrClub._gashouderExperience?.pass?.isReady());
    const desktop = await page.evaluate(() => {
        const club = window.vrClub, state = club._gashouderExperience;
        return {
            active: state.active, camera: state.camera === club.camera,
            duration: state.endsAt - Date.now(),
            filter: club._gashouderExperienceFilter?.type,
            gain: club._gashouderExperienceFilter?.gain.value,
            safe: club.photosensitiveSafeMode
        };
    });
    expect(desktop.active && desktop.camera && desktop.safe).toBe(true);
    expect(desktop.duration).toBeGreaterThan(170_000);
    expect(desktop.filter).toBe('lowshelf');
    expect(desktop.gain).toBeLessThan(0);
    await enterVR(page);
    await page.waitForFunction(() => window.vrClub._gashouderExperience?.pass?.isReady());
    expect(await page.evaluate(() => window.vrClub._gashouderExperience.camera ===
        window.vrClub.vrHelper.baseExperience.camera)).toBe(true);
    const stop = await page.evaluate(() => {
        const club = window.vrClub;
        const buttons = club._vrQuickMenuPageDefinitions('comfort');
        return { button: buttons.find(button => button.action === 'stopGashouderExperience'), count: buttons.length };
    });
    expect(stop.button?.label).toBe('STOP SIMULATED EFFECT');
    expect(stop.count).toBeLessThanOrEqual(12);
    await page.evaluate(button => window.vrClub._activateVRQuickMenuButton(button), stop.button);
    expect(await page.evaluate(() => window.vrClub._gashouderExperience.active)).toBe(false);
    expect(await attachedEffects()).toBe(0);
    await page.waitForFunction(() => Math.abs(window.vrClub._gashouderExperienceFilter.gain.value) < 0.02);
    const pressMenu = async open => {
        await page.evaluate(() => window.__iwerDevice.controllers.right.updateButtonValue('b-button', 1));
        await page.waitForFunction(open => window.vrClub._vrQuickMenuRoot.isEnabled() === open, open);
        await page.evaluate(() => window.__iwerDevice.controllers.right.updateButtonValue('b-button', 0));
        await renderFrames(page, 3);
    };
    expect(await page.evaluate(selectCard)).toEqual({ hit: true, pressed: true });
    await page.evaluate(() => window.vrClub._activateVRQuickMenuButton({ action: 'close' }));
    await pressMenu(true);
    expect(await page.evaluate(() => window.vrClub._vrQuickMenuPage)).toBe('home');
    expect(await page.evaluate(() => !!window.vrClub._gashouderExperience?.active)).toBe(false);
    await pressMenu(false);
    expect(await page.evaluate(selectCard)).toEqual({ hit: true, pressed: true });
    await pressMenu(false);
    await pressMenu(true);
    expect(await page.evaluate(() => window.vrClub._vrQuickMenuPage)).toBe('home');
    await pressMenu(false);
    expect(await page.evaluate(selectCard)).toEqual({ hit: true, pressed: true });
    expect(await page.evaluate(() => window.vrClub._vrQuickMenuPage)).toBe('gashouderExperience');
    await page.evaluate(() => window.vrClub._activateVRQuickMenuButton({ action: 'startGashouderExperience' }));
    await page.waitForFunction(() => window.vrClub._gashouderExperience?.pass?.isReady());
    await pressMenu(true);
    expect(await page.evaluate(() => ({
        page: window.vrClub._vrQuickMenuPage, active: window.vrClub._gashouderExperience.active
    }))).toEqual({ page: 'home', active: true });
    await page.evaluate(() => window.vrClub._showVRQuickMenuPage('comfort'));
    expect(await page.evaluate(() => window.vrClub._vrQuickMenuButtons.some(
        button => button.action === 'stopGashouderExperience'))).toBe(true);
    await page.evaluate(() => {
        window.vrClub._gashouderExperience.endsAt = Date.now() - 1;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await page.evaluate(() => window.vrClub._gashouderExperience.active)).toBe(false);
    expect(await attachedEffects()).toBe(0);
    await exitVR(page);
    expect(await attachedEffects()).toBe(0);
    await expectHealthyRuntime(page);
});

for (const preset of ['techno', 'architectural']) {
    test(`Gashouder ${preset} seating is selectable on desktop and in VR`, async ({ page }) => {
        const failures = [];
        page.on('pageerror', error => failures.push(error.message));
        page.on('console', message => {
            if (message.type() === 'error') failures.push(message.text());
        });
        await page.goto('/?venue=gashouder');
        await page.locator('#gashouderPresetSelect').selectOption(preset);
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
        await page.evaluate(() => window.vrClub.modelLoadPromise);
        const checkSeats = () => {
            const club = window.vrClub, B = window.BABYLON;
            const stools = club.gashouderSeatingLayout().flatMap(table => table.stools);
            return stools.map(stool => {
                const ray = new B.Ray(new B.Vector3(stool.x, 2, stool.z), new B.Vector3(0, -1, 0), 2);
                const pick = club.scene.pickWithRay(ray, mesh =>
                    mesh.metadata?.vrclubSeats?.some(seat => seat.id === stool.id));
                const seat = pick?.pickedMesh?.metadata?.vrclubSeats?.[0];
                return { hit: !!pick?.hit, id: seat?.id, x: seat?.x, z: seat?.z };
            });
        };
        const seats = await page.evaluate(checkSeats);
        expect(seats).toHaveLength(6);
        for (const seat of seats) expect(seat.hit, seat.id).toBe(true);
        expect(new Set(seats.map(seat => seat.id)).size).toBe(6);
        expect(await page.evaluate(() => {
            const scene = window.vrClub.scene;
            return !!scene.getMeshByName('gashouderSeatingTables') &&
                Array.from({ length: 3 }, (_, i) => scene.getMeshByName(`gashouderTableBlock${i}`))
                    .every(mesh => mesh?.checkCollisions) &&
                Array.from({ length: 6 }, (_, i) => scene.getMeshByName(`gashouderStoolBlock${i}`))
                    .every(mesh => mesh?.checkCollisions);
        })).toBe(true);
        const sit = () => {
            const club = window.vrClub, B = window.BABYLON;
            const stool = club.gashouderSeatingLayout()[0].stools[0];
            const ray = new B.Ray(new B.Vector3(stool.x, 2, stool.z), new B.Vector3(0, -1, 0), 2);
            const pick = club.scene.pickWithRay(ray, mesh =>
                mesh.metadata?.vrclubSeats?.some(seat => seat.id === stool.id));
            const pressed = club._pressSeat(pick);
            const camera = club._playerCamera();
            return { pressed, id: club._activeSeat?.id, y: camera.position.y, height: club._xrHeadHeight?.() };
        };
        const desktop = await page.evaluate(sit);
        expect(desktop.pressed).toBe(true);
        expect(desktop.id).toBe(seats[0].id);
        expect(desktop.y).toBeCloseTo(1.2);
        await page.evaluate(() => window.vrClub.standFromSeat());
        await enterVR(page);
        const vr = await page.evaluate(sit);
        expect(vr.pressed).toBe(true);
        expect(vr.id).toBe(seats[0].id);
        expect(vr.y).toBeCloseTo(vr.height);
        expect(await page.evaluate(() => window.vrClub.standFromSeat())).toBe(true);
        await exitVR(page);
        if (preset === 'techno') await expectHealthyRuntime(page);
        else expect(await page.evaluate(() => window.vrClub.getDiagnostics().recentLogs
            .filter(entry => entry.category === 'error'))).toEqual([]);
        expect(failures).toEqual([]);
    });
}

test('Gashouder repairs appear in the rendered scene and headset session', async ({ page }) => {
    test.setTimeout(300_000);
    const warnings = [];
    page.on('console', message => {
        if (message.type() === 'warning' && message.text().includes('stageRust')) warnings.push(message.text());
    });
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    const scene = await page.evaluate(() => {
        const club = window.vrClub;
        const mesh = name => club.scene.getMeshByName(name);
        const rings = mesh('gashouderCircularRoofRings').getBoundingInfo().boundingBox;
        const cable = mesh('mirrorBallCable').getBoundingInfo().boundingBox;
        // The hub is merged into the radial roof steelwork, so its height comes from the venue dimensions.
        const hubY = window.GASHOUDER_VENUE.dimensions.centreHeight - 0.35;
        const hit = {};
        club._intersectRoomInterior(0, 5, 0, 0, 0, -1, hit);
        const lightHitZ = hit.pz;
        const picker = window.VJDeskLayout.buttons.lights.find(button => button.label === 'ENTRANCE LEFT');
        const deskLabel = club._vjDeskButtonState(picker).label;
        club._runVJDeskButton(picker);
        return {
            rings: [rings.minimumWorld.y, rings.maximumWorld.y],
            cableTop: cable.maximumWorld.y,
            hubY,
            material: mesh('gashouderMainStage').material.name,
            textured: !!mesh('gashouderMainStage').material.baseTexture,
            doors: ['main', 'loading'].map(kind => mesh(`gashouder${kind}Door`).checkCollisions),
            backing: mesh('gashouderLedWallCollider').isVisible,
            labels: Array.from(document.querySelectorAll('#spotRigSelection option'), option => option.textContent),
            lightHitZ, deskLabel, selected: club._spotEditTarget,
            vrLabel: club._vrQuickMenuPageDefinitions('spotHeads')[0].label
        };
    });
    expect(scene.rings[0]).toBeGreaterThan(9.7);
    expect(scene.rings[1]).toBeLessThan(14.5);
    // Inside the 0.65 m tall hub.
    expect(Math.abs(scene.cableTop - scene.hubY)).toBeLessThan(0.325);
    expect(scene.material).toBe('gashouderStageDeckMat');
    expect(scene.doors).toEqual([true, true]);
    expect(scene.backing).toBe(true);
    expect(scene.labels[0]).toBe('ALL 24 SPOTS');
    expect(scene.labels[6]).toBe('GROUP 1');
    expect(scene.lightHitZ).toBeCloseTo(-24.9);
    expect(scene.deskLabel).toBe('GROUP 1');
    expect(scene.selected).toBe(6);
    expect(scene.vrLabel).toBe('GROUP 1');
    expect(warnings).toEqual([]);
    const compareRings = async () => {
        const ringComparison = await page.evaluate(() => {
            const B = window.BABYLON;
            const canvas = document.createElement('canvas');
            canvas.width = 1024;
            canvas.height = 768;
            const engine = new B.Engine(canvas, true, { preserveDrawingBuffer: true });
            const scene = new B.Scene(engine);
            scene.clearColor = new B.Color4(0, 0, 0, 1);
            const camera = new B.FreeCamera('roofComparison', B.Vector3.Zero(), scene);
            camera.minZ = 0.1;
            new B.HemisphericLight('roofLight', new B.Vector3(0, -1, 0), scene);
            const material = new B.StandardMaterial('roofMaterial', scene);
            material.diffuseColor = new B.Color3(0.7, 0.7, 0.7);
            const optimized = new B.Mesh('optimizedRings', scene);
            B.VertexData.ExtractFromMesh(window.vrClub.scene.getMeshByName('gashouderCircularRoofRings'))
                .applyToMesh(optimized);
            optimized.material = material;
            const radii = [3.2, 8.5, 14.2, 19.5, 26.4];
            const parts = radii.map((radius, index) => {
                const ring = B.MeshBuilder.CreateTorus('originalRing', {
                    diameter: radius * 2, thickness: index === 4 ? 0.28 : 0.2, tessellation: 128
                }, scene);
                ring.position.y = 14.5 - 4.5 * radius / 26.4;
                return ring;
            });
            const original = B.Mesh.MergeMeshes(parts, true, true);
            original.material = material;
            const copy = document.createElement('canvas');
            copy.width = canvas.width;
            copy.height = canvas.height;
            const context = copy.getContext('2d', { willReadFrequently: true });
            const capture = mesh => {
                original.setEnabled(mesh === original);
                optimized.setEnabled(mesh === optimized);
                scene.render();
                context.drawImage(canvas, 0, 0);
                return context.getImageData(0, 0, canvas.width, canvas.height).data;
            };
            const comparisons = [];
            for (const [position, target] of [
                [[0, 1.7, 0], [0, 14, 0.1]],
                [[0, 3.5, -19], [0, 12, 0]]
            ]) {
                camera.position.set(...position);
                camera.setTarget(new B.Vector3(...target));
                const before = capture(original);
                const after = capture(optimized);
                let visible = 0, changed = 0;
                for (let i = 0; i < before.length; i += 4) {
                    if (Math.max(before[i], before[i + 1], before[i + 2]) > 8) visible++;
                    if (Math.max(Math.abs(before[i] - after[i]), Math.abs(before[i + 1] - after[i + 1]),
                        Math.abs(before[i + 2] - after[i + 2])) > 8) changed++;
                }
                comparisons.push({ visible, changed });
            }
            scene.dispose();
            engine.dispose();
            return comparisons;
        });
        for (const comparison of ringComparison) {
            expect(comparison.visible).toBeGreaterThan(1000);
            expect(comparison.changed / comparison.visible).toBeLessThan(0.05);
        }
    };
    await enterVR(page);
    expect(await page.evaluate(() => window.vrClub.isInVRMode)).toBe(true);
    const pose = await page.evaluate(() => {
        const camera = window.vrClub.vrHelper.baseExperience.camera;
        const forward = camera.getForwardRay(1).direction;
        return { position: camera.globalPosition.asArray(), yawDegrees: Math.atan2(forward.x, forward.z) * 180 / Math.PI };
    });
    const entry = await page.evaluate(() => window.GASHOUDER_VENUE.vrEntry);
    expect(pose.position[0]).toBeCloseTo(entry.x, 1);
    expect(pose.position[2]).toBeCloseTo(entry.z, 1);
    expect(Math.abs(Math.abs(pose.yawDegrees) - 180)).toBeLessThan(2);
    await exitVR(page);
    await expectHealthyRuntime(page);
    await compareRings();
});

test('GPU laser ribbons match CPU optics and reflected views with smaller beam uploads', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async () => {
        const B = window.BABYLON, size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const engine = new B.Engine(canvas, false, { preserveDrawingBuffer: true });
        const scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0, 0, 0, 1);
        scene.imageProcessingConfiguration.isEnabled = false;
        const camera = new B.FreeCamera('laserParityCamera', new B.Vector3(3, 3, -12), scene);
        camera.setTarget(new B.Vector3(0, 4, 2));
        const factory = new window.MaterialFactory(scene, 3);
        const messages = [], stats = [], comparisons = [];
        const color = new B.Color3(0.14, 0.1, 1);
        const make = cpu => {
            const club = Object.assign(Object.create(window.VRClub.prototype), {
                scene, materialFactory: factory, gashouderLighting: {}, masterIntensity: 0.7,
                lasersActive: true, vjManualMode: true, currentColorIndex: 0, colorSwitchTime: 0,
                laserSpeed: 1, fogIntensity: 1.5, kickPulse: 0.2, _smokeLevel: 0.8,
                cachedColors: { black: new B.Color3() }, vecPool: { laserDir: new B.Vector3() },
                _laserColor: () => color,
                showErrorMessage: message => messages.push(message),
                _intersectRoomInterior(_x, _y, _z, _dx, _dy, _dz, hit) { hit.t = 24; },
                _aimLaserBeam(_laser, beam, _i, out) {
                    if (beam.slot === 0) return out.set(0, -1, 0);
                    return out.set(Math.sin(beam.slot * 1.3) * 0.7, -0.5, Math.cos(beam.slot * 1.3) * 0.7).normalize();
                },
                lasers: [{ rotation: 0, tiltPhase: 0, originPos: new B.Vector3(0, 8, 2),
                    beams: Array.from({ length: 40 }, (_, slot) => ({ slot, mediumDensity: (slot % 4) * 0.7 })) }]
            });
            if (cpu) club._configureLaserBeamGPU = () => {};
            club.laserBeamBatch = club._createLaserBeamBatch(40, 3);
            const batch = club.laserBeamBatch, statsEntry = { gpu: !cpu, bytes: 0, calls: 0 };
            const updateVertices = batch.mesh.updateVerticesData.bind(batch.mesh);
            batch.mesh.updateVerticesData = (kind, data, ...args) => {
                statsEntry.bytes += data.byteLength; statsEntry.calls++;
                return updateVertices(kind, data, ...args);
            };
            const updateInstances = batch.mesh.thinInstanceBufferUpdated.bind(batch.mesh);
            batch.mesh.thinInstanceBufferUpdated = kind => {
                if (kind === 'gashouderLaserOrigin') statsEntry.bytes += batch.gpu.origins.byteLength;
                if (kind === 'gashouderLaserDirection') statsEntry.bytes += batch.gpu.directions.byteLength;
                statsEntry.calls++;
                return updateInstances(kind);
            };
            stats.push(statsEntry);
            return club;
        };
        const gpu = make(false), cpu = make(true);
        let gpuVisible, cpuVisible;
        const update = () => {
            for (const club of [gpu, cpu]) {
                club._laserGeometryReady = false;
                club.updateLasers({ time: 4, dt: 0, dtScale: 1 });
            }
            gpuVisible = gpu.laserBeamBatch.mesh.isEnabled();
            cpuVisible = cpu.laserBeamBatch.mesh.isEnabled();
        };
        const capture = async useGPU => {
            gpu.laserBeamBatch.mesh.setEnabled(useGPU && gpuVisible);
            cpu.laserBeamBatch.mesh.setEnabled(!useGPU && cpuVisible);
            scene.render();
            return engine.readPixels(0, 0, size, size);
        };
        const compare = (a, b, label) => {
            let difference = 0, signal = 0, maximum = 0, lit = 0;
            for (let i = 0; i < a.length; i += 4) {
                if (Math.max(a[i], a[i + 1], a[i + 2]) > 5) lit++;
                for (let c = 0; c < 3; c++) {
                    const delta = Math.abs(a[i + c] - b[i + c]);
                    maximum = Math.max(maximum, delta);
                    difference += delta; signal += b[i + c];
                }
            }
            comparisons.push({ label, maximum, relative: difference / Math.max(1, signal), lit });
        };
        try {
            update();
            await Promise.all([gpu, cpu].map(club =>
                club.laserBeamBatch.material.forceCompilationAsync(club.laserBeamBatch.mesh, { useInstances: club === gpu })));
            for (const position of [[3, 3, -12], [-4, 8, -2], [0, 3, 2]]) {
                camera.position.set(...position);
                camera.setTarget(new B.Vector3(0, 8, 2.01));
                camera.getViewMatrix(true);
                update();
                compare(await capture(true), await capture(false), `camera ${position}`);
            }
            camera.position.set(3, 3, -12); camera.setTarget(new B.Vector3(0, 4, 2));
            for (const state of [
                { masterIntensity: 0 }, { masterIntensity: 0.7, laserBrightness: 2 },
                { photosensitiveSafeMode: true }, { lasersActive: false },
                { lasersActive: true, photosensitiveSafeMode: false, laserBrightness: 1, _smokeLevel: 0 }
            ]) {
                Object.assign(gpu, state); Object.assign(cpu, state);
                update();
                compare(await capture(true), await capture(false), JSON.stringify(state));
            }
            const blocker = B.MeshBuilder.CreateBox('laserOpaqueBlocker', { width: 6, height: 10, depth: 0.2 }, scene);
            blocker.position.set(0, 6, -1);
            blocker.renderingGroupId = 2;
            blocker.material = factory.createStandardMaterial('laserOpaqueBlockerMat', {
                diffuseColor: [0, 0, 0], emissiveColor: [0, 0, 0], disableLighting: true
            });
            await blocker.material.forceCompilationAsync(blocker);
            compare(await capture(true), await capture(false), 'opaque blocker');
            blocker.dispose();
            const mirror = new B.MirrorTexture('laserParityMirror', size, scene, false);
            mirror.mirrorPlane = new B.Plane(0, -1, 0, 0);
            mirror.renderList = [gpu.laserBeamBatch.mesh, cpu.laserBeamBatch.mesh];
            scene.customRenderTargets.push(mirror);
            camera.position.set(3, 3, -12); camera.setTarget(new B.Vector3(0, 0, 2));
            camera.getViewMatrix(true);
            const reflected = new B.Vector3(3, -3, -12);
            const cpuView = cpu._laserView;
            cpu._laserView = () => ({ ...cpuView.call(cpu), cam: reflected });
            update();
            await capture(true);
            const reflectedGPU = await mirror.readPixels();
            await capture(false);
            compare(reflectedGPU, await mirror.readPixels(), 'mirror');
            cpu._laserView = cpuView;
            scene.customRenderTargets.length = 0;
            mirror.dispose();
            const attributes = gpu.laserBeamBatch.mesh.subMeshes[0].effect.getAttributesNames();
            const vertices = gpu.laserBeamBatch.mesh.getTotalVertices();
            for (const entry of stats) { entry.bytes = 0; entry.calls = 0; }
            const timings = [];
            for (const club of [cpu, gpu]) {
                for (let i = 0; i < 100; i++) club.updateLasers({ time: 4, dt: 1 / 60, dtScale: 1 });
                const start = performance.now();
                for (let i = 0; i < 2000; i++) club.updateLasers({ time: 4, dt: 1 / 60, dtScale: 1 });
                timings.push({ gpu: club === gpu, ms: (performance.now() - start) / 2000 });
            }
            const bytesPerUpdate = stats.map(entry => ({ gpu: entry.gpu, bytes: entry.bytes / 2100, calls: entry.calls / 2100 }));
            const airDirections = gpu.lasers[0].beams.every((beam, i) =>
                Math.abs(beam._airDirX - cpu.lasers[0].beams[i]._airDirX) < 1e-8 && beam.length === 24);
            gpu.laserBeamBatch.material.onError(null, 'test laser compilation failure');
            update();
            const fallback = !gpu.laserBeamBatch.gpu && gpu.laserBeamBatch.mesh.getTotalVertices() === 480;
            compare(await capture(true), await capture(false), 'fallback');
            return { attributes, vertices, comparisons, bytesPerUpdate, timings, airDirections, fallback, messages };
        } finally { factory.dispose(); scene.dispose(); engine.dispose(); }
    });
    console.log('LASER_GPU_PARITY', JSON.stringify(result));
    expect(result.attributes).toContain('gashouderLaserOrigin');
    expect(result.vertices).toBe(12);
    expect(result.airDirections).toBe(true);
    expect(result.bytesPerUpdate).toEqual([
        { gpu: true, bytes: 1280, calls: 2 }, { gpu: false, bytes: 13440, calls: 2 }
    ]);
    for (const comparison of result.comparisons) {
        expect(comparison.maximum, comparison.label).toBeLessThanOrEqual(2);
        expect(comparison.relative, comparison.label).toBeLessThan(0.005);
        if (comparison.label.startsWith('camera') || comparison.label === 'mirror') {
            expect(comparison.lit, comparison.label).toBeGreaterThan(100);
        }
        if (comparison.label === '{"masterIntensity":0}' || comparison.label === '{"lasersActive":false}') expect(comparison.lit).toBe(0);
    }
    const clear = result.comparisons.find(comparison => comparison.label.includes('"_smokeLevel":0'));
    const blocked = result.comparisons.find(comparison => comparison.label === 'opaque blocker');
    expect(blocked.lit).toBeGreaterThan(100);
    expect(blocked.lit).toBeLessThan(clear.lit * 0.9);
    expect(result.fallback).toBe(true);
    expect(result.messages).toEqual(['GPU lasers unavailable. Standard laser lighting restored.']);
    expect(browserFailures.get(page)).toEqual([]);
});

test('GPU roof patterns match CPU colours, exact room radiance and mirror views without colour uploads', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async () => {
        const B = window.BABYLON;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 768;
        const engine = new B.Engine(canvas, false, { preserveDrawingBuffer: true });
        const scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0, 0, 0, 1);
        scene.imageProcessingConfiguration.isEnabled = false;
        const camera = new B.FreeCamera('roofParityCamera', new B.Vector3(0, 1, -0.01), scene);
        camera.setTarget(new B.Vector3(0, 14, 0));
        camera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = camera.orthoBottom = -28;
        camera.orthoRight = camera.orthoTop = 28;
        let beat = 0;
        const make = cpu => {
            const club = Object.assign({}, window.GashouderVenue, {
                scene, masterIntensity: 0.6, ledWallLevel: 0.5, ledWallBrightness: 0.7,
                gashouderRoofBrightness: 0.35,
                ledShowColor: new B.Color3(0.7, 0.2, 0.1), currentSpotColor: new B.Color3(0.1, 0.4, 0.8),
                vjDirector: { masterHue: 0.1 }, kickPulse: 0.2, spotRigBeat: () => beat,
                materialFactory: {
                    createStandardMaterial(name, config) {
                        const material = new B.StandardMaterial(name, scene);
                        material.emissiveColor.set(1, 1, 1);
                        material.disableLighting = config.disableLighting;
                        return material;
                    }
                }
            });
            if (cpu) club._attachGashouderRoofGPU = () => {};
            club.createGashouderLEDInstallation();
            return club;
        };
        const gpu = make(false), cpu = make(true);
        let gpuUploads = 0, cpuUploads = 0, worstMean = 0;
        for (const [club, isGPU] of [[gpu, true], [cpu, false]]) {
            const original = club._gashouderLedMesh.thinInstanceBufferUpdated.bind(club._gashouderLedMesh);
            club._gashouderLedMesh.thinInstanceBufferUpdated = kind => {
                if (kind === 'color') { if (isGPU) gpuUploads++; else cpuUploads++; }
                original(kind);
            };
        }
        const capture = async useGPU => {
            gpu._gashouderLedMesh.setEnabled(useGPU);
            cpu._gashouderLedMesh.setEnabled(!useGPU);
            scene.render();
            return engine.readPixels(0, 0, 768, 768);
        };
        const comparisons = [];
        const compare = (a, b, label) => {
            let maximum = 0, total = 0, lit = 0;
            for (let i = 0; i < a.length; i += 4) {
                for (let c = 0; c < 3; c++) {
                    const delta = Math.abs(a[i + c] - b[i + c]);
                    maximum = Math.max(maximum, delta);
                    total += delta;
                }
                if (Math.max(a[i], a[i + 1], a[i + 2]) > 5) lit++;
            }
            comparisons.push({ label, maximum, total, lit });
        };
        const update = () => {
            for (const club of [gpu, cpu]) {
                club._gashouderLedLastUpdate = -Infinity;
                club.updateGashouderLEDInstallation();
            }
            for (const key of ['_gashouderRoofR', '_gashouderRoofG', '_gashouderRoofB']) {
                worstMean = Math.max(worstMean, Math.abs(gpu[key] - cpu[key]));
            }
        };
        try {
            const deadline = performance.now() + 30_000;
            while (!scene.isReady()) {
                scene.render();
                if (performance.now() > deadline) throw new Error('Roof parity scene did not become ready.');
                await new Promise(resolve => setTimeout(resolve, 16));
            }
            for (let mode = 0; mode < 5; mode++) {
                for (const sample of [0, 3.99, 4.01, 127.35, 864003.7]) {
                    beat = sample;
                    gpu.gashouderCeilingMode = cpu.gashouderCeilingMode = mode;
                    update();
                    compare(await capture(true), await capture(false), `mode ${mode}, beat ${beat}`);
                }
            }
            for (const state of [
                { photosensitiveSafeMode: true, ledMonochrome: true },
                { photosensitiveSafeMode: false, ledMonochrome: false, masterIntensity: 0 },
                { masterIntensity: 0.6, ledWallActive: false },
                { showDirector: { gashouderLook: { roofMode: 2, roofLevel: [0.2, 0.7], punch: 0 },
                    cuePosition: 6, _cue: { bars: 8 } } },
                { gashouderRoofPattern: 3, gashouderRoofColorIndex: 0, spotColorList: [new B.Color3(0.1, 0.7, 0.2)] },
                { gashouderRoofActive: false },
                { gashouderRoofActive: true, gashouderRoofPattern: -1, gashouderRoofColorIndex: -1 }
            ]) {
                Object.assign(gpu, state); Object.assign(cpu, state);
                update();
                compare(await capture(true), await capture(false), JSON.stringify(state));
            }
            const mirror = new B.MirrorTexture('roofParityMirror', 768, scene, false);
            mirror.mirrorPlane = new B.Plane(0, -1, 0, 0);
            mirror.renderList = [gpu._gashouderLedMesh, cpu._gashouderLedMesh];
            scene.customRenderTargets.push(mirror);
            camera.position.set(1, 2, 0.01);
            camera.setTarget(new B.Vector3(1, 0, 0));
            const mirrorCapture = async useGPU => {
                await capture(useGPU);
                return mirror.readPixels();
            };
            compare(await mirrorCapture(true), await mirrorCapture(false), 'reflected roof');
            scene.customRenderTargets.length = 0;
            mirror.dispose();
            camera.position.set(0, 1, -0.01);
            camera.setTarget(new B.Vector3(0, 14, 0));
            const samples = gpu._gashouderRoofGroups.map(groups => groups.length / 2);
            const timings = [];
            for (let mode = 0; mode < 5; mode++) {
                for (const club of [cpu, gpu]) {
                    club.showDirector = null;
                    club.ledWallActive = true;
                    club.gashouderCeilingMode = mode;
                    for (let i = 0; i < 500; i++) { beat += 0.01; club._gashouderLedLastUpdate = -Infinity; club.updateGashouderLEDInstallation(); }
                    const start = performance.now();
                    for (let i = 0; i < 3000; i++) { beat += 0.01; club._gashouderLedLastUpdate = -Infinity; club.updateGashouderLEDInstallation(); }
                    timings.push({ mode, gpu: club === gpu, ms: (performance.now() - start) / 3000 });
                }
            }
            const active = Boolean(gpu._gashouderRoofGPU);
            const attributes = gpu._gashouderLedMesh.subMeshes[0].effect.getAttributesNames();
            const messages = [];
            gpu.showErrorMessage = message => messages.push(message);
            gpu._gashouderLedMaterial.onError(null, 'test compilation failure');
            update();
            const fallback = !gpu._gashouderRoofGPU && gpu._gashouderLedMesh.material === gpu._gashouderLedMaterial;
            compare(await capture(true), await capture(false), 'restored CPU fallback');
            return { active, attributes, comparisons, worstMean, samples, timings, gpuUploads, cpuUploads, fallback, messages };
        } finally {
            scene.dispose();
            engine.dispose();
        }
    });
    console.log('ROOF_GPU_PARITY', JSON.stringify(result));
    expect(result.active).toBe(true);
    expect(result.attributes).toContain('gashouderRoofPosition');
    expect(result.worstMean).toBeLessThan(1e-8);
    expect(result.samples[0]).toBe(8);
    expect(result.samples[1]).toBe(8);
    expect(result.samples[4]).toBe(12);
    for (const comparison of result.comparisons) {
        expect(comparison.maximum, comparison.label).toBeLessThanOrEqual(2);
        expect(comparison.total, comparison.label).toBeLessThan(1500);
        if (comparison.label.startsWith('mode') || comparison.label === 'reflected roof') {
            expect(comparison.lit, comparison.label).toBeGreaterThan(300);
        }
    }
    // The injected shader error deliberately restores one CPU upload at the end.
    expect(result.gpuUploads).toBe(1);
    expect(result.cpuUploads).toBeGreaterThan(100);
    expect(result.fallback).toBe(true);
    expect(result.messages).toEqual(['GPU roof unavailable. Standard roof lighting restored.']);
    expect(browserFailures.get(page)).toEqual([]);
});

test('Gashouder atmosphere choreography renders a roof solo and scopes existing smoke on desktop and in VR', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    const result = await page.evaluate(async () => {
        const c = window.vrClub, s = c.showDirector, B = window.BABYLON;
        const counts = () => [c.scene.meshes.length, c.scene.lights.length, c.scene.particleSystems.length];
        const before = counts();
        c.engine.stopRenderLoop(c._renderLoop);
        const originalBeat = c.spotRigBeat;
        const particlesEnabled = c.scene.particlesEnabled, animationsEnabled = c.scene.animationsEnabled;
        c.spotRigBeat = () => 16;
        s._hold = { until: Infinity };
        try {
            c.camera.position.set(0, 1.7, 0);
            c.camera.setTarget(new B.Vector3(0, 14, 0.1));
            s._applyCue({ look: 'gashouderCanopy', bars: 16 });
            s._barCounter = s._cueStartBar + 16;
            for (let i = 0; i < 600; i++) {
                s._applyContinuous(c.vjDirector, { hasAudio: false });
                c.updateFogMachines({ time: 8, dt: 1 / 60 });
            }
            const capture = async () => {
                c._gashouderLedLastUpdate = -1000;
                c.scene.render();
                return c.engine.readPixels(0, 0, c.engine.getRenderWidth(), c.engine.getRenderHeight());
            };
            const lit = await capture();
            const roofPeak = Math.max(c._gashouderRoofR, c._gashouderRoofG, c._gashouderRoofB);
            const smokeOff = c.fogMachines.every(machine => machine.emitter.emitRate === 0);
            const wallOff = !c.ledWallActive;
            c.masterIntensity = 0;
            const dark = await capture();
            let changed = 0, lightGain = 0;
            for (let i = 0; i < lit.length; i += 4) {
                const delta = Math.max(lit[i] - dark[i], lit[i + 1] - dark[i + 1], lit[i + 2] - dark[i + 2]);
                if (delta > 8) changed++;
                lightGain += Math.max(0, delta);
            }
            const roofBlack = c._gashouderRoofR === 0 && c._gashouderRoofG === 0 && c._gashouderRoofB === 0;
            s._applyCue({ look: 'gashouderChase', bars: 8 });
            s._applyContinuous(c.vjDirector, { hasAudio: false });
            c.updateFogMachines({ time: 8, dt: 1 / 60 });
            const stage = c.fogMachines.map(machine => machine.emitter.emitRate);
            s._applyCue({ look: 'gashouderOrbit', bars: 8 });
            c.updateFogMachines({ time: 8, dt: 1 / 60 });
            const ring = c.fogMachines.map(machine => machine.emitter.emitRate);
            s._applyCue({ look: 'gashouderCanopy', bars: 16 });
            for (let i = 0; i < 600; i++) s._applyContinuous(c.vjDirector, { hasAudio: false });
            c._gashouderLedLastUpdate = -1000;
            c.updateGashouderLEDInstallation();
            const roofMean = [c._gashouderRoofR, c._gashouderRoofG, c._gashouderRoofB];
            c._gashouderLedLastUpdate = Infinity;
            c.scene.particlesEnabled = false;
            c.scene.animationsEnabled = false;
            c.camera.position.set(0, 1.7, 12);
            c.camera.setTarget(new B.Vector3(0, 2, -12));
            const bounceFrames = [];
            for (const enabled of [false, true]) {
                [c._gashouderRoofR, c._gashouderRoofG, c._gashouderRoofB] = enabled ? roofMean : [0, 0, 0];
                for (let i = 0; i < 600; i++) {
                    c.updateRoomBounce({ dtScale: 1 });
                    c._tintClubAir(1 / 60);
                }
                c.scene.render();
                bounceFrames.push(await c.engine.readPixels(0, 0, c.engine.getRenderWidth(), c.engine.getRenderHeight()));
            }
            let bounceChanged = 0, bounceGain = 0;
            for (let i = 0; i < bounceFrames[0].length; i += 4) {
                const delta = Math.max(bounceFrames[1][i] - bounceFrames[0][i],
                    bounceFrames[1][i + 1] - bounceFrames[0][i + 1],
                    bounceFrames[1][i + 2] - bounceFrames[0][i + 2]);
                if (delta > 1) bounceChanged++;
                bounceGain += Math.max(0, delta);
            }
            return { changed, lightGain, roofPeak, roofBlack, smokeOff, wallOff, stage, ring,
                bounceChanged, bounceGain, roofMean, before, after: counts() };
        } finally {
            c._gashouderLedLastUpdate = -1000;
            c.scene.particlesEnabled = particlesEnabled;
            c.scene.animationsEnabled = animationsEnabled;
            c.spotRigBeat = originalBeat;
            c.engine.runRenderLoop(c._renderLoop);
        }
    });
    expect(result.changed).toBeGreaterThan(100);
    expect(result.lightGain).toBeGreaterThan(2000);
    expect(result.roofPeak).toBeGreaterThan(0.1);
    expect(result.roofBlack && result.smokeOff && result.wallOff).toBe(true);
    expect(result.stage.slice(0, 6).every(rate => rate === 0)).toBe(true);
    expect(result.stage.slice(6).every(rate => rate > 0)).toBe(true);
    expect(result.ring.slice(0, 6).every(rate => rate > 0)).toBe(true);
    expect(result.ring.slice(6).every(rate => rate === 0)).toBe(true);
    expect(result.bounceChanged).toBeGreaterThan(100);
    expect(result.bounceGain).toBeGreaterThan(1000);
    expect(result.after).toEqual(result.before);
    console.log('GASHOUDER_ATMOSPHERE_RENDER', JSON.stringify(result));
    await enterVR(page);
    await page.evaluate(() => {
        const c = window.vrClub;
        c.showDirector._applyCue({ look: 'gashouderChase', bars: 8 });
    });
    await renderFrames(page, 3);
    const vr = await page.evaluate(() => {
        const c = window.vrClub;
        return { stage: c.fogMachines.map(machine => machine.emitter.emitRate),
            safe: c.photosensitiveSafeMode, strobes: c.strobesActive, shutter: c.spotStrobeActive };
    });
    expect(vr.stage.slice(0, 6).every(rate => rate === 0)).toBe(true);
    expect(vr.stage.slice(6).every(rate => rate > 0)).toBe(true);
    expect(vr.safe).toBe(true);
    expect(vr.strobes || vr.shutter).toBe(false);
    await page.evaluate(() => {
        const c = window.vrClub;
        c.takeLightControl();
        c.lasersActive = true;
        c.masterIntensity = 1;
        c._laserGeometryReady = false;
        window.laserEyeBindings = [];
        window.laserEyeObserver = c.laserBeamBatch.material.onBindObservable.add(mesh => {
            const effect = mesh.subMeshes[0].effect, engine = c.engine;
            const uniform = engine._gl.getUniform(effect.getPipelineContext().program, effect.getUniform('gashouderLaserView'));
            const camera = c.scene.activeCamera;
            const expected = c.scene._forcedViewPosition || camera.globalPosition;
            window.laserEyeBindings.push({
                camera: camera.name, position: uniform && Array.from(uniform).slice(0, 3),
                expected: [expected.x, expected.y, expected.z]
            });
        });
    });
    await renderFrames(page, 8);
    const lasers = await page.evaluate(() => {
        const c = window.vrClub, batch = c.laserBeamBatch;
        batch.material.onBindObservable.remove(window.laserEyeObserver);
        const result = {
            gpu: !!batch.gpu, enabled: batch.mesh.isEnabled(), bindings: window.laserEyeBindings,
            beams: c.lasers.reduce((n, laser) => n + laser.beams.length, 0),
            clipped: c.lasers.every(laser => laser.beams.every(beam => beam.length > 0 && Number.isFinite(beam._airDirX)))
        };
        delete window.laserEyeBindings;
        delete window.laserEyeObserver;
        return result;
    });
    expect(lasers.gpu && lasers.enabled && lasers.clipped).toBe(true);
    expect(lasers.beams).toBe(40);
    expect(lasers.bindings.length).toBeGreaterThan(0);
    expect(new Set(lasers.bindings.map(binding => binding.camera)).size).toBe(2);
    for (const binding of lasers.bindings) {
        expect(binding.position).not.toBeNull();
        binding.position.forEach((value, i) => expect(value).toBeCloseTo(binding.expected[i], 4));
    }
    console.log('LASER_GPU_XR_EYES', JSON.stringify([...new Map(lasers.bindings.map(binding => [binding.camera, binding])).values()]));
    await exitVR(page);
    await expectHealthyRuntime(page);
});

test('experimental Gashouder dancer count reaches 200 and can return to auto', async ({ page }) => {
    test.skip(process.env.VRCLUB_CROWD_STRESS !== '1', 'Set VRCLUB_CROWD_STRESS=1 for the 200-dancer stress test.');
    test.setTimeout(900_000);
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    await page.locator('#vjToggle').click();
    await page.locator('#vjTabClub').click();
    const slider = page.locator('#gashouderCrowdCount');
    await expect(slider).toHaveAttribute('max', '200');
    await expect(page.locator('#gashouderCrowdStatus')).toContainText('experimental');
    await slider.fill('200');
    expect(await page.evaluate(() => localStorage.getItem('vrclub.gashouderCrowdCount'))).toBe('200');
    await page.waitForFunction(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer') && npc.root.isEnabled()).length === 200, null, { timeout: 600_000 });
    const crowd = await page.evaluate(() => {
        const dancers = window.vrClub.npcAvatars.filter(npc => npc.name.startsWith('dancer'));
        return {
            count: dancers.length,
            sources: new Set(dancers.map(npc => npc.characterSourceId)).size,
            notPlaying: dancers.filter(npc => npc.animations.length !== 1 || !npc.animations[0].isPlaying)
                .map(npc => ({ name: npc.name, source: npc.characterSourceId, groups: npc.animations.length })),
            choreographed: dancers.filter(npc => npc.dance).length,
            colliders: dancers.every(npc => npc.collider?.isEnabled())
        };
    });
    expect(crowd.count).toBe(200);
    expect(crowd.sources).toBe(24);
    expect(crowd.notPlaying).toEqual([]);
    expect(crowd.choreographed).toBeGreaterThan(0);
    expect(crowd.colliders).toBe(true);
    const frames = await page.evaluate(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer')).map(npc => npc.animations[0].animatables[0]?.masterFrame));
    await page.waitForTimeout(3000);
    const moved = await page.evaluate(previous => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer')).filter((npc, index) =>
        npc.animations[0].animatables[0]?.masterFrame !== previous[index]).length, frames);
    expect(moved).toBeGreaterThan(180);
    await page.locator('#gashouderCrowdAuto').click();
    await page.waitForFunction(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer') && npc.root.isEnabled()).length === 6, null, { timeout: 120_000 });
    expect(await page.evaluate(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer')).length)).toBe(24);
    expect(await page.evaluate(() => localStorage.getItem('vrclub.gashouderCrowdCount'))).toBeNull();
    await expectHealthyRuntime(page);
});

test('a saved Gashouder dancer target survives reload', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.locator('#vjToggle').click();
    await page.locator('#vjTabClub').click();
    await page.locator('#gashouderCrowdCount').fill('200');
    expect(await page.evaluate(() => localStorage.getItem('vrclub.gashouderCrowdCount'))).toBe('200');
    await page.reload();
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.gashouderCrowdOverride === 200, null, { timeout: 180_000 });
    expect(await page.evaluate(() => window.vrClub.getGashouderCrowdSize())).toBe(200);
});

test('a direct Gashouder demo enters with 200 detailed dancers and Resident at ten minutes without saving its choices', async ({ page }) => {
    test.setTimeout(600_000);
    const samples = 720 * 8000;
    const wav = Buffer.alloc(44 + samples, 128);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(samples, 40);
    await page.route('https://podcast.hernancattaneo.com/feed.xml', route => route.fulfill({
        contentType: 'application/rss+xml', headers: { 'Access-Control-Allow-Origin': '*' },
        body: '<rss><channel><item><title>Latest Resident demo fixture</title><enclosure url="https://audio.example/resident-latest.wav" type="audio/wav"/></item></channel></rss>'
    }));
    await page.route('https://audio.example/resident-latest.wav', route => {
        const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
        return route.fulfill({
            status: range ? 206 : 200, contentType: 'audio/wav',
            headers: { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes',
                ...(range ? { 'Content-Range': `bytes ${start}-${end}/${wav.length}` } : {}) },
            body: wav.subarray(start, end + 1)
        });
    });
    await page.addInitScript(() => {
        const saved = {
            'vrclub.characterStyle': 'quaternius', 'vrclub.lightweightCharacters': '1',
            'vrclub.questDJ': 'female',
            'vrclub.gashouderCrowdCount': '2', 'vrclub.hiddenPeople': 'dancers',
            'vrclub.questMusicPlayback': JSON.stringify({ savedUrl: 'https://audio.example/e2e/set.mp3',
                playbackUrl: 'https://audio.example/e2e/set.mp3', position: 1800, updatedAt: 1 })
        };
        for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
        window.demoSavedSettings = { ...saved, 'vrclub.questMusic': localStorage.getItem('vrclub.questMusic'),
            'vrclub.safeMode': localStorage.getItem('vrclub.safeMode') };
    });
    await page.goto('/?demo=gashouder&venue=nocturne&preset=architectural');
    await expect(page.locator('#splashScreen')).toBeHidden();
    await expect(page.locator('#gashouderDemoNotice')).toHaveCount(0);
    await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180_000 });
    const arrival = await page.evaluate(() => {
        const club = window.vrClub;
        const direction = club.camera.getForwardRay().direction;
        return {
            x: club.camera.position.x, y: club.camera.position.y, z: club.camera.position.z,
            boothZ: window.GASHOUDER_VENUE.stage.consoleZ - 1.4,
            floor: club._walkLevel, facingFloor: direction.z > 0.9
        };
    });
    // Beside the resident DJ, not inside them.
    expect(arrival.x).toBeCloseTo(1.2, 3);
    expect(arrival.y).toBeCloseTo(3.5, 3);
    expect(arrival.z).toBeCloseTo(arrival.boothZ, 3);
    expect(arrival.floor).toBeCloseTo(1.8, 3);
    expect(arrival.facingFloor).toBe(true);
    await page.evaluate(() => window.vrClub.engine.setHardwareScalingLevel(4));
    await expect(page.locator('#audioNowPlaying')).toContainText(/Click or press a key|Latest Resident demo fixture/);
    await page.mouse.click(10, 10);
    await expect(page.locator('#audioNowPlaying')).toContainText('Latest Resident demo fixture');
    const music = await page.evaluate(() => ({
        time: window.vrClub.audioElement.currentTime,
        paused: window.vrClub.audioElement.paused,
        duration: window.vrClub.audioElement.duration,
        seekable: Array.from({ length: window.vrClub.audioElement.seekable.length }, (_, i) =>
            [window.vrClub.audioElement.seekable.start(i), window.vrClub.audioElement.seekable.end(i)]),
        source: window.vrClub._audioStreamUrl
    }));
    expect(music.source).toBe('https://audio.example/resident-latest.wav');
    expect(music.paused).toBe(false);
    expect(music.time, JSON.stringify(music)).toBeGreaterThanOrEqual(600);
    expect(music.time).toBeLessThan(615);
    await page.waitForFunction(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer') && npc.root.isEnabled()).length === 200, null, { timeout: 300_000 });
    const result = await page.evaluate(() => {
        const club = window.vrClub;
        club.musicLibrary.capturePlayback();
        return {
            venue: club.venueId, preset: club.gashouderPreset, style: club.getCharacterStyle(),
            count: club.getGashouderCrowdSize(), dj: club._djId,
            stillInBooth: Math.abs(club.camera.position.z - (window.GASHOUDER_VENUE.stage.consoleZ - 1.4)) < 0.01 &&
                Math.abs(club.camera.position.y - 3.5) < 0.01,
            unchanged: Object.entries(window.demoSavedSettings).every(([key, value]) => localStorage.getItem(key) === value)
        };
    });
    expect(result).toEqual({ venue: 'gashouder', preset: 'techno', style: 'diverse', count: 200, dj: 'male',
        stillInBooth: true, unchanged: true });
    await expect(page.locator('#gashouderDemoNotice')).toHaveCount(0);
    await expectHealthyRuntime(page);
});

test('GPU crowd fits the desktop velocity prepass attribute budget on both casts', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const results = await page.evaluate(async () => {
        const B = window.BABYLON;
        const results = [];
        for (const url of ['js/models/avatars/club-crowd-f1.glb', 'js/models/characters/nia.glb']) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 128;
            const engine = new B.Engine(canvas, false);
            const scene = new B.Scene(engine);
            const camera = new B.FreeCamera('camera', new B.Vector3(0, 1, -3), scene);
            camera.setTarget(new B.Vector3(0, 1, 0));
            const light = new B.HemisphericLight('light', new B.Vector3(0, 1, -1), scene);
            light.intensity = 2;
            const blur = new B.MotionBlurPostProcess('velocity', scene, 1, camera);
            blur.isObjectBased = true;
            const factory = new window.MaterialFactory(scene, 3);
            let gpu;
            try {
                const container = await B.SceneLoader.LoadAssetContainerAsync('', URL.createObjectURL(
                    new Blob([await window.ModelLoader.inflate(await (await fetch(url)).arrayBuffer())])), scene, null, '.glb');
                container.characterSourceId = 'test';
                container.animationGroups.forEach(group => group.stop());
                const entry = container.instantiateModelsToScene(name => `dancerTest_${name}`, false, { doNotInstantiate: true });
                entry.animationGroups.forEach(group => group.stop());
                const group = entry.animationGroups.find(group => group.name === 'dancerTest_Groove_Bounce');
                const npc = {
                    name: 'dancerTest', characterSourceId: 'test', root: entry.rootNodes[0],
                    meshes: entry.rootNodes.flatMap(root => root.getChildMeshes()), animations: [group]
                };
                group.start(true);
                scene.render();
                gpu = new window.GashouderGPUCrowd({
                    scene, materialFactory: factory, _crowdSourceContainers: [container]
                });
                await gpu.prepare(npc);
                const record = gpu.records.get('test');
                gpu.acquire(npc, record);
                gpu.flush();
                for (let frame = 0; frame < 10; frame++) {
                    scene.render();
                    await new Promise(resolve => setTimeout(resolve, 16));
                }
                scene.animationsEnabled = false;
                gpu.time = 0;
                const state = npc._gpuCrowd;
                state.phase = 0.23; state.blend = 1;
                state.anchorDirty = state.previousDirty = true;
                group.speedRatio = 1.17;
                gpu.flush();
                const anchors = record.batches.map(batch => batch.frames.slice());
                const clockComparisons = [];
                for (const elapsed of [0.13, 0.47, 1.9, 31.9]) {
                    gpu.time = elapsed;
                    scene.render();
                    const animated = await engine.readPixels(0, 0, 128, 128);
                    const phase = (0.23 + elapsed * group.speedRatio / state.clip.duration) % 1;
                    for (const batch of record.batches) {
                        window.GashouderGPUCrowd.writeAnchor(batch.frames, 0, state.clip, phase, 0, elapsed);
                        batch.mesh.thinInstanceBufferUpdated('bakedVertexAnimationSettingsInstanced');
                    }
                    scene.render();
                    const reference = await engine.readPixels(0, 0, 128, 128);
                    let difference = 0, signal = 0;
                    for (let i = 0; i < reference.length; i += 4) for (let c = 0; c < 3; c++) {
                        difference += Math.abs(animated[i + c] - reference[i + c]);
                        signal += reference[i + c];
                    }
                    clockComparisons.push({ elapsed, relative: difference / Math.max(1, signal), signal });
                    for (let i = 0; i < record.batches.length; i++) {
                        const batch = record.batches[i];
                        batch.frames.set(anchors[i]);
                        batch.mesh.thinInstanceBufferUpdated('bakedVertexAnimationSettingsInstanced');
                    }
                }
                results.push({
                    url, error: gpu.error, limit: engine.getCaps().maxVertexAttribs, clockComparisons,
                    effects: record.batches.flatMap(batch => batch.mesh.subMeshes.map(subMesh => ({
                        attributes: subMesh.effect.getAttributesNames(),
                        compilationError: subMesh.effect.getCompilationError(),
                        gpuSkinning: batch.mesh.computeBonesUsingShaders
                    })))
                });
            } finally {
                gpu?.dispose();
                factory.dispose();
                blur.dispose();
                scene.dispose();
                engine.dispose();
            }
        }
        return results;
    });
    console.log('GPU_CROWD_CLOCK_PARITY', JSON.stringify(results.map(({ url, clockComparisons }) => ({ url, clockComparisons }))));
    for (const result of results) {
        expect(result.error, result.url).toBe('');
        expect(result.effects.some(effect => effect.attributes.includes('previousWorld0')), result.url).toBe(true);
        for (const effect of result.effects) {
            expect(effect.attributes.length, result.url).toBeLessThanOrEqual(result.limit);
            expect(effect.compilationError, result.url).toBe('');
            expect(effect.gpuSkinning, result.url).toBe(true);
        }
        for (const comparison of result.clockComparisons) {
            expect(comparison.signal, result.url).toBeGreaterThan(1000);
            expect(comparison.relative, `${result.url}, clock ${comparison.elapsed}`).toBeLessThan(0.005);
        }
    }
    expect(browserFailures.get(page)).toEqual([]);
});

for (const style of ['quaternius', 'diverse']) {
test(`GPU background dancers (${style}) batch real draws while preserving nearby bodies, independent motion and lifecycle`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.addInitScript(style => localStorage.setItem('vrclub.characterStyle', style), style);
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true);
    await page.evaluate(() => window.vrClub.modelLoadPromise);
    expect(await page.evaluate(() => window.vrClub.gashouderGPUCrowdEnabled)).toBe(false);
    await page.evaluate(() => window.vrClub.engine.setHardwareScalingLevel(2));
    await page.evaluate(() => window.vrClub.setGashouderCrowdCount(96));
    await page.waitForFunction(() => window.vrClub.npcAvatars.filter(npc =>
        npc.name.startsWith('dancer') && npc.root.isEnabled()).length === 96, null, { timeout: 180_000 });
    await page.evaluate(() => {
        const scene = window.vrClub.scene;
        window.gpuDancerDraws = 0;
        scene.onBeforeRenderObservable.add(() => { window.gpuDancerDraws = 0; });
        for (const npc of window.vrClub.npcAvatars.filter(npc => window.GashouderGPUCrowd.eligible(npc))) {
            for (const mesh of npc.meshes) mesh.onBeforeDrawObservable.add(() => { window.gpuDancerDraws++; });
        }
        scene.onNewMeshAddedObservable.add(mesh => {
            if (mesh.name.startsWith('gashouderGPU_')) mesh.onBeforeDrawObservable.add(() => { window.gpuDancerDraws++; });
        });
    });
    await page.waitForTimeout(1000);
    const snapshot = () => page.evaluate(() => {
        const club = window.vrClub, gpu = club._gashouderGPUCrowd;
        const dancers = club.npcAvatars.filter(npc => window.GashouderGPUCrowd.eligible(npc) && npc.root.isEnabled());
        const dj = club.npcAvatars.find(npc => npc.name === 'djPerformer');
        const matrices = gpu ? [...gpu.records.values()].flatMap(record => record.batches) : [];
        return {
            error: gpu?.error, pending: !!gpu?.pending,
            gpu: dancers.filter(npc => npc._gpuCrowd).length,
            cpu: dancers.filter(npc => !npc._gpuCrowd).length,
            activeAnimations: club.scene._activeAnimatables.filter(a => !a.paused).length,
            emittedDraws: window.gpuDancerDraws,
            batches: matrices.filter(batch => batch.mesh.isEnabled()).length,
            phaseCount: new Set(dancers.filter(npc => npc._gpuCrowd).map(npc => npc._gpuCrowd.phase.toFixed(3))).size,
            colliders: dancers.every(npc => npc.collider?.isEnabled()),
            dj: !!dj && !dj._gpuCrowd && dj.root.isEnabled(),
            sheetSurface: matrices.every(batch => !!batch.material._laserSheetSurface),
            sharedTextures: [...(gpu?.records.values() || [])].every(record => record.batches.every(batch => {
                const source = dancers.find(npc => npc.characterSourceId === record.key);
                const original = source?.meshes[batch.originalIndex];
                return original && batch.material.getActiveTextures().every(texture => original.material.getActiveTextures().includes(texture))
                    && batch.material.transparencyMode === original.material.transparencyMode
                    && batch.material.alphaCutOff === original.material.alphaCutOff
                    && batch.material.backFaceCulling === original.material.backFaceCulling
                    && batch.material.forceDepthWrite === original.material.forceDepthWrite;
            })),
            bytes: gpu?.bytes || 0
        };
    });
    const before = await snapshot();
    await page.locator('#vjToggle').click();
    await page.locator('#vjTabClub').click();
    await page.locator('#gashouderGPUCrowd').click();
    await page.waitForFunction(() => {
        const club = window.vrClub, gpu = club._gashouderGPUCrowd;
        const eye = club.scene.activeCamera.globalPosition || club.scene.activeCamera.position;
        const eligible = club.npcAvatars.filter(npc => window.GashouderGPUCrowd.eligible(npc) && npc.root.isEnabled()
            && (npc.root.position.x - eye.x) ** 2 + (npc.root.position.z - eye.z) ** 2 > 144).length;
        return gpu?.error || gpu?.actors.size >= eligible && gpu.actors.size > 24 && !gpu.pending;
    }, null, { timeout: 240_000 }).catch(async error => {
        console.log('GPU_CROWD_PREPARATION', await snapshot(), await page.evaluate(() => ({
            records: [...window.vrClub._gashouderGPUCrowd.records.values()].map(record =>
                ({ key: record.key, ready: record.ready, batches: record.batches.length, bytes: record.bytes })),
            report: window.vrClub._gashouderGPUCrowd.report
        })));
        throw error;
    });
    const after = await snapshot();
    console.log('GPU_CROWD_AB', JSON.stringify({ before, after }));
    expect(after.error).toBe('');
    expect(after.gpu).toBeGreaterThan(24);
    expect(after.cpu).toBeGreaterThan(0);
    expect(after.phaseCount).toBeGreaterThan(12);
    expect(after.activeAnimations).toBeLessThan(before.activeAnimations * 0.7);
    expect(after.emittedDraws).toBeLessThan(before.emittedDraws);
    expect(after.colliders).toBe(true);
    expect(after.dj).toBe(true);
    expect(after.sheetSurface).toBe(true);
    expect(after.sharedTextures).toBe(true);
    expect(after.bytes).toBeLessThanOrEqual(48 * 1024 * 1024);
    for (const sourceId of style === 'diverse' ? ['f1', 'm2', 'm7'] : [null]) {
    const pixels = await page.evaluate(async sourceId => {
        const club = window.vrClub, B = window.BABYLON, scene = club.scene, gpu = club._gashouderGPUCrowd;
        const npc = [...gpu.actors].find(npc => npc.dance && (sourceId ? npc.characterSourceId === sourceId : npc._gpuCrowd.blend === 1));
        gpu.apply(npc, { move: 'Groove_Bounce', frac: 0.25, switched: true, speed: 1 }, true);
        const state = npc._gpuCrowd;
        state.blend = 1;
        const visibility = scene.meshes.map(mesh => [mesh, mesh.isVisible]);
        const activeCamera = scene.activeCamera;
        const clearColor = scene.clearColor;
        const fogMode = scene.fogMode;
        const lights = scene.lights.map(light => [light, light.isEnabled()]);
        const compareLight = new B.HemisphericLight('gpuPoseComparisonLight', new B.Vector3(0, 1, -1), scene);
        compareLight.intensity = 1;
        compareLight.groundColor.set(0.25, 0.25, 0.25);
        compareLight.specular.set(0.1, 0.1, 0.1);
        const camera = new B.FreeCamera('gpuPoseComparison', new B.Vector3(
            npc.root.position.x, npc.root.position.y + 1, npc.root.position.z - 3), scene);
        camera.setTarget(new B.Vector3(npc.root.position.x, npc.root.position.y + 1, npc.root.position.z));
        camera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = -1.2; camera.orthoRight = 1.2;
        camera.orthoBottom = -1.2; camera.orthoTop = 1.2;
        club.engine.stopRenderLoop(club._renderLoop);
        scene.animationsEnabled = false;
        state.phase = 0.25;
        // Smoke sprites are not meshes and keep drifting between the two captures.
        const particlesEnabled = scene.particlesEnabled;
        scene.particlesEnabled = false;
        try {
            scene.activeCamera = camera;
            scene.clearColor = new B.Color4(0, 0, 0, 1);
            scene.fogMode = B.Scene.FOGMODE_NONE;
            lights.forEach(([light]) => light.setEnabled(false));
            visibility.forEach(([mesh]) => { mesh.isVisible = false; });
            for (const batch of state.record.batches) {
                batch.mesh.isVisible = true;
                batch.mesh.thinInstanceCount = 1;
                batch.matrices.set(npc.meshes[batch.originalIndex].computeWorldMatrix(true).m, 0);
                window.GashouderGPUCrowd.writeAnchor(batch.frames, 0, state.clip, state.phase, 0, gpu.time);
                batch.previous[3] = gpu.time - 1;
                for (const kind of ['matrix', 'bakedVertexAnimationSettingsInstanced', 'gashouderPrevious']) batch.mesh.thinInstanceBufferUpdated(kind);
            }
            await Promise.all(state.record.batches.map(batch => batch.mesh.material.forceCompilationAsync(batch.mesh, { useInstances: true })));
            const capture = async () => {
                scene.render();
                return club.engine.readPixels(0, 0, club.engine.getRenderWidth(), club.engine.getRenderHeight());
            };
            const baked = await capture();
            state.record.batches.forEach(batch => { batch.mesh.isVisible = false; });
            gpu.release(npc);
            npc.meshes.forEach(mesh => mesh.skeleton?.prepare(true));
            await Promise.all(npc.meshes.filter(mesh => mesh.isVisible && mesh.material)
                .map(mesh => mesh.material.forceCompilationAsync(mesh)));
            const ordinary = await capture();
            let difference = 0, signal = 0, lit = 0;
            for (let i = 0; i < baked.length; i += 4) {
                const maxChan = Math.max(ordinary[i], ordinary[i + 1], ordinary[i + 2], baked[i], baked[i + 1], baked[i + 2]);
                if (maxChan <= 4) continue;
                if (Math.max(ordinary[i], ordinary[i + 1], ordinary[i + 2]) > 15) lit++;
                for (let c = 0; c < 3; c++) {
                    difference += Math.abs(baked[i + c] - ordinary[i + c]);
                    signal += ordinary[i + c];
                }
            }
            const png = pixels => {
                const canvas = document.createElement('canvas');
                canvas.width = club.engine.getRenderWidth(); canvas.height = club.engine.getRenderHeight();
                canvas.getContext('2d').putImageData(new window.ImageData(new Uint8ClampedArray(pixels), canvas.width, canvas.height), 0, 0);
                return canvas.toDataURL('image/png').split(',')[1];
            };
            return { difference: difference / Math.max(1, signal), lit, baked: png(baked), ordinary: png(ordinary) };
        } finally {
            visibility.forEach(([mesh, visible]) => { mesh.isVisible = visible; });
            npc.meshes.forEach((mesh, i) => { mesh.isVisible = state.visible[i]; });
            scene.activeCamera = activeCamera;
            scene.clearColor = clearColor;
            scene.fogMode = fogMode;
            compareLight.dispose();
            lights.forEach(([light, enabled]) => light.setEnabled(enabled));
            scene.animationsEnabled = true;
            scene.particlesEnabled = particlesEnabled;
            camera.dispose();
            gpu.flush();
            club.engine.runRenderLoop(club._renderLoop);
        }
    }, sourceId);
    console.log('GPU_CROWD_PIXELS', { sourceId, difference: pixels.difference, lit: pixels.lit });
    for (const [label, png] of [['GPU', pixels.baked], ['CPU', pixels.ordinary]]) {
        const path = test.info().outputPath(`${label}-${sourceId || 'crowd'}-pose.png`);
        await writeFile(path, Buffer.from(png, 'base64'));
        await test.info().attach(`${label} pose`, { path, contentType: 'image/png' });
    }
    expect(pixels.lit).toBeGreaterThan(100);
    expect(pixels.difference).toBeLessThan(0.06);
    }
    const handoff = await page.evaluate(() => {
        const club = window.vrClub;
        const npc = [...club._gashouderGPUCrowd.actors][0];
        const phase = npc._gpuCrowd.phase, group = window.GashouderGPUCrowd.activeGroupOf(npc);
        club.camera.position.copyFrom(npc.root.position);
        club.camera.position.y += 1.7;
        club.camera.getViewMatrix(true);
        club._gashouderGPUCrowd.begin();
        return {
            gpu: !!npc._gpuCrowd, shown: npc.meshes.some(mesh => mesh.isVisible),
            playing: group.isPlaying,
            error: Math.abs(window.VRClubAudioCrowd._loopFraction(group) - phase)
        };
    });
    expect(handoff).toEqual({ gpu: false, shown: true, playing: true, error: expect.any(Number) });
    expect(handoff.error).toBeLessThan(0.001);
    await page.locator('#vjClose').click();
    await enterVR(page);
    await page.waitForFunction(() => window.vrClub._gashouderGPUCrowd.actors.size > 0);
    expect(await page.evaluate(() => window.vrClub._gashouderGPUCrowd.error)).toBe('');
    await exitVR(page);
    const replacement = await page.evaluate(async style => {
        const club = window.vrClub, oldGPU = club._gashouderGPUCrowd;
        const hadActors = oldGPU.actors.size > 0;
        club.setGashouderCrowdCount(24);
        const changed = await club.setCharacterStyle(style === 'diverse' ? 'quaternius' : 'diverse');
        await new Promise(resolve => setTimeout(resolve, 0));
        return {
            changed, hadActors, enabled: club.gashouderGPUCrowdEnabled, disposed: oldGPU.disposed,
            bytes: oldGPU.bytes, records: oldGPU.records.size, actors: oldGPU.actors.size,
            observerRemoved: !club.scene.onAfterAnimationsObservable.observers.includes(oldGPU.animationObserver)
        };
    }, style);
    expect(replacement).toEqual({ changed: true, hadActors: true, enabled: true, disposed: true, bytes: 0,
        records: 0, actors: 0, observerRemoved: true });
    await page.evaluate(() => {
        window.vrClub.setGashouderCrowdCount(0);
        window.vrClub.setPeopleVisible('bystanders', false);
    });
    await page.waitForFunction(() => {
        const gpu = window.vrClub._gashouderGPUCrowd;
        return gpu && gpu.actors.size === 0 && gpu.bytes === 0 && !gpu.pending;
    }, null, { timeout: 60_000 });
    await page.evaluate(() => {
        const club = window.vrClub;
        club.moveCameraToPreset('arrival');
        club.setPeopleVisible('bystanders', true);
        club.setGashouderCrowdCount(24);
    });
    await page.waitForFunction(() => window.vrClub._gashouderGPUCrowd?.error ||
        window.vrClub._gashouderGPUCrowd?.actors.size > 0, null, { timeout: 120_000 });
    expect(await page.evaluate(() => window.vrClub._gashouderGPUCrowd.error)).toBe('');
    await page.locator('#vjToggle').click();
    await page.locator('#vjTabClub').click();
    await page.locator('#gashouderGPUCrowd').click();
    await expect(page.locator('#gashouderGPUCrowdStatus')).toContainText('off');
    expect(await page.evaluate(() => ({
        batches: window.vrClub.scene.meshes.filter(mesh => mesh.name.startsWith('gashouderGPU_')).length,
        actors: window.vrClub.npcAvatars.filter(npc => npc._gpuCrowd).length
    }))).toEqual({ batches: 0, actors: 0 });
    await expectHealthyRuntime(page);
});
}

test('Gashouder spotlight batches retain RGB tint and dimming after empty startup compilation', async ({ page }) => {
    await page.goto('/?venue=gashouder');
    const result = await page.evaluate(async () => {
        const B = window.BABYLON;
        const canvas = document.createElement('canvas');
        canvas.width = 360; canvas.height = 240;
        const engine = new B.Engine(canvas, false, { preserveDrawingBuffer: true });
        const scene = new B.Scene(engine);
        scene.clearColor = new B.Color4(0, 0, 0, 1);
        scene.imageProcessingConfiguration.isEnabled = false;
        const camera = new B.FreeCamera('batchColourCamera', new B.Vector3(0, 0, -8), scene);
        camera.setTarget(B.Vector3.Zero());
        camera.mode = B.Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = -3; camera.orthoRight = 3;
        camera.orthoBottom = -2; camera.orthoTop = 2;
        const club = {
            scene, materialFactory: new window.MaterialFactory(scene),
            _flushSpotBatchEntry: window.VRClubAnimationFixtures.prototype._flushSpotBatchEntry
        };
        try {
            window.VRClubEffects.prototype._createSpotRenderBatch.call(club, 3, 2.6);
            const batches = Object.values(club._spotRenderBatch);
            // Readiness can compile the still-empty batches before their first animation update.
            await Promise.all(batches.map(batch => batch.material.forceCompilationAsync(batch.mesh, { useInstances: true })));
            for (const [kind, batch] of Object.entries(club._spotRenderBatch)) {
                for (let i = 0; i < 3; i++) {
                    const matrix = kind === 'lens'
                        ? B.Matrix.Compose(new B.Vector3(2, 1, 2), B.Quaternion.RotationAxis(B.Axis.X, Math.PI / 2),
                            new B.Vector3((i - 1) * 2, 0.9, 0))
                        : B.Matrix.Compose(new B.Vector3(0.45, 1.5, 0.45), B.Quaternion.Identity(),
                            new B.Vector3((i - 1) * 2, -0.8, 0));
                    batch.matrices.set(matrix.m, i * 16);
                    if (batch.clips) batch.clips.set([0, 0, 0, -1], i * 4);
                }
            }
            const capture = async level => {
                for (const batch of batches) {
                    for (let i = 0; i < 3; i++) {
                        batch.colors.set([i === 0 ? level : 0, i === 1 ? level : 0, i === 2 ? level : 0, 1], i * 4);
                    }
                    club._flushSpotBatchEntry(batch, 3);
                }
                await scene.whenReadyAsync();
                scene.render();
                const pixels = await engine.readPixels(0, 0, 360, 240);
                const sums = Array.from({ length: 2 }, () => Array.from({ length: 3 }, () => [0, 0, 0]));
                for (let y = 0; y < 240; y++) for (let x = 0; x < 360; x++) {
                    const sumsAt = sums[y < 120 ? 0 : 1][Math.floor(x / 120)];
                    for (let c = 0; c < 3; c++) sumsAt[c] += pixels[(y * 360 + x) * 4 + c];
                }
                return sums;
            };
            const full = await capture(1), dim = await capture(0.25), black = await capture(0);
            return { full, dim, black };
        } finally {
            club.materialFactory.dispose();
            scene.dispose();
            engine.dispose();
        }
    });
    for (let row = 0; row < 2; row++) for (let colour = 0; colour < 3; colour++) {
        const full = result.full[row][colour];
        expect(full[colour]).toBeGreaterThan(10_000);
        expect(full.filter((_, channel) => channel !== colour).every(value => value === 0)).toBe(true);
        expect(result.dim[row][colour][colour]).toBeLessThan(full[colour] * 0.75);
        expect(result.dim[row][colour][colour]).toBeGreaterThan(0);
        expect(result.black[row][colour]).toEqual([0, 0, 0]);
    }
});

test('Gashouder batches moving heads, rigging, bass bins and extends laser sheets across desktop and XR', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/?venue=gashouder&preset=techno');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);

    const inspectGashouder = async () => page.evaluate(() => {
        const club = window.vrClub, scene = club.scene;
        club.takeLightControl();
        club.lightsActive = true;
        club.lasersActive = true;
        club.laserSheetActive = true;
        club.mirrorBallActive = true;
        club.masterIntensity = 1;
        club.spotBrightness = 1;
        for (const spot of club.spotlights) spot._rigLevel = 1;
        const ctx = { time: 20, dt: 1 / 60, dtScale: 1, audio: { hasAudio: false, bass: 0, mid: 0, treble: 0, average: 0 } };
        club.updateSpotlights(ctx);
        club.updateLaserSheet(ctx);
        club.updateMirrorBall(ctx);
        club.laserSheet.computeWorldMatrix(true);
        const sheetBounds = club.laserSheet.getBoundingInfo().boundingBox;
        const binDraws = ['bass_bin_left', 'bass_bin_right', 'bass_bin_rear_left', 'bass_bin_rear_right']
            .map(key => club.modelLoader.loadedModels[key]?.container.meshes.filter(m => m.getTotalVertices?.() > 0).length);
        const idlePrismCount = club._spotRenderBatch?.prism?.mesh.thinInstanceCount ?? -1;
        club.spotPrismActive = true;
        club.updateSpotlights(ctx);
        scene.render();
        const activePrismCount = club._spotRenderBatch?.prism?.mesh.thinInstanceCount ?? -1;
        const prismAttrs = club._spotRenderBatch?.prism?.mesh.subMeshes[0].effect?.getAttributesNames() || [];
        const prismReady = prismAttrs.includes('instanceColor') && prismAttrs.includes('gashouderSpotClip');
        club.spotPrismActive = false;
        club.updateSpotlights(ctx);
        return {
            spotBatches: ['lens', 'beam'].map(k => club._spotRenderBatch?.[k]?.mesh.thinInstanceCount),
            prismCounts: [idlePrismCount, activePrismCount, club._spotRenderBatch?.prism?.mesh.thinInstanceCount],
            spotColourAttributes: ['lens', 'beam'].map(k =>
                club._spotRenderBatch[k].mesh.subMeshes[0].effect.getAttributesNames().includes('instanceColor'))
                .concat(prismReady),
            legacySpotMeshes: scene.meshes.filter(m => /^(?:spotBeam|spotPrism|lightPool|lightPoolGlow|lens)\d+$/.test(m.name)).length,
            surfacePools: club.spotlights.every(spot =>
                spot.lightPool.getTotalVertices() > 0 && spot.lightPoolGlow.getTotalVertices() > 0 &&
                spot.poolMat.opacityTexture === club._poolGradientTexture &&
                spot.poolGlowMat.opacityTexture === club._poolGradientTexture &&
                spot.poolGlowMat.disableDepthWrite === true),
            stairsDraws: scene.getMeshByName('gashouderStageStairs')?.subMeshes.length || 0,
            legacyStairs: scene.meshes.filter(m => /^gashouderStageStair(?:Left|Right)\d+$/.test(m.name)).length,
            speakerRiggingDraws: scene.getMeshByName('gashouderSpeakerRigging')?.subMeshes.length || 0,
            standaloneSpeakerRigs: scene.meshes.filter(m => /^(?:speakerRig_|binRig_)/.test(m.name)).length,
            binDraws,
            instancedLasers: club.lasers.slice(1).every(l => l.clamp.isAnInstance && l.housing.isAnInstance && l.emitter.isAnInstance),
            instancedFogLeds: club.fogMachines.slice(1).every(f => f.led.isAnInstance),
            instancedPinspots: club.mirrorBallHousings.slice(1).every(h =>
                h.mesh.isAnInstance && h.lens.isAnInstance && h.lightSource.isAnInstance && h.flare.isAnInstance)
                && club.mirrorBallBeams.slice(1).every(b => b.mesh.isAnInstance),
            sheetLength: club._laserSheetLength,
            sheetPitch: club._laserSheetBasePitch,
            sheetMaxZ: sheetBounds.maximumWorld.z
        };
    });

    const desktop = await inspectGashouder();
    const desktopBudget = await snapshotResourceBudget(page, 20);
    console.log('GASHOUDER_BUDGET_DESKTOP', JSON.stringify({
        submissions: desktopBudget.engineSceneSubmissionsPerFrame,
        proxyDraws: desktopBudget.activeSubmeshProxyDraws,
        activeMaterials: desktopBudget.renderStateInventory.activeMaterials
    }));
    expect(desktop.spotBatches).toEqual([24, 24]);
    expect(desktop.prismCounts).toEqual([0, 24, 0]);
    expect(desktop.spotColourAttributes).toEqual([true, true, true]);
    expect(desktop.legacySpotMeshes).toBe(48);
    expect(desktop.surfacePools).toBe(true);
    expect(desktop.stairsDraws).toBe(1);
    expect(desktop.legacyStairs).toBe(0);
    expect(desktop.speakerRiggingDraws).toBe(1);
    expect(desktop.standaloneSpeakerRigs).toBe(0);
    expect(desktop.binDraws).toEqual([2, 2, 2, 2]);
    expect(desktop.instancedLasers).toBe(true);
    expect(desktop.instancedFogLeds).toBe(true);
    expect(desktop.instancedPinspots).toBe(true);
    expect(desktop.sheetLength).toBe(64);
    expect(desktop.sheetPitch).toBeCloseTo(0.12, 3);
    expect(desktop.sheetMaxZ).toBeGreaterThan(22);

    await enterVR(page);
    const xr = await inspectGashouder();
    const xrBudget = await snapshotResourceBudget(page, 20);
    console.log('GASHOUDER_BUDGET_XR', JSON.stringify({
        submissions: xrBudget.engineSceneSubmissionsPerFrame,
        proxyDraws: xrBudget.activeSubmeshProxyDraws,
        activeMaterials: xrBudget.renderStateInventory.activeMaterials
    }));
    expect(xr.spotBatches).toEqual([24, 24]);
    expect(xr.prismCounts).toEqual([0, 24, 0]);
    expect(xr.spotColourAttributes).toEqual([true, true, true]);
    expect(xr.surfacePools).toBe(true);
    expect(xr.sheetMaxZ).toBeGreaterThan(22);
    await exitVR(page);
    await expectHealthyRuntime(page);
});
