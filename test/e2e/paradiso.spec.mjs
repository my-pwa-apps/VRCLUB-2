import { test, expect } from '@playwright/test';
import { enterVR, expectHealthyRuntime, useQuestHarness } from './support.mjs';

useQuestHarness();

async function enterParadiso(page) {
    await page.goto('/?venue=paradiso');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.evaluate(() => window.vrClub.modelLoadPromise);
}

test('Paradiso loads with its own hall, viewpoints, spectator camera and five show identities', async ({ page }) => {
    test.setTimeout(900_000);
    await enterParadiso(page);
    const state = await page.evaluate(() => {
        const c = window.vrClub;
        const views = Object.entries(window.ParadisoLayout.viewpoints()).map(([key, view]) => {
            c.moveCameraToPreset(key);
            c.scene.onBeforeRenderObservable.notifyObservers(c.scene);
            return { key, y: c.camera.position.y, wantY: view.y, level: c._walkLevel, wantLevel: view.level };
        });
        c.moveCameraToPreset('danceFloor');
        const before = c.camera.position.asArray();
        const started = c.startParadisoSpectator();
        c._updateParadisoSpectator(5);
        const moved = c.camera.position.asArray();
        c.stopParadisoSpectator();
        c.triggerShowPeak();
        c.showDirector.update?.(performance.now());
        return {
            venue: c.venueId,
            programs: window.ShowDirector.programsForVenue(c.venueId),
            floors: c._teleportFloorMeshes().map(mesh => mesh.name),
            lights: c.scene.lights.filter(light => /paradiso/.test(light.name)).map(light => light.name),
            views,
            spectator: { started, moved, before, after: c.camera.position.asArray() },
            safeStrobes: c.photosensitiveSafeMode && !c.strobesActive
        };
    });
    expect(state.venue).toBe('paradiso');
    expect(state.programs).toEqual(['paradisoClassic', 'amsterdamTechno', 'houseDisco', 'trance', 'architectural']);
    expect(state.floors).toEqual(expect.arrayContaining(['paradisoStageDeck', 'paradisoStageSteps']));
    expect(state.floors.length).toBeGreaterThanOrEqual(4);
    for (const view of state.views) {
        expect(view.level, view.key).toBeCloseTo(view.wantLevel, 2);
        expect(view.y, view.key).toBeCloseTo(view.wantY, 1);
    }
    expect(state.spectator.started).toBe(true);
    expect(state.spectator.moved).not.toEqual(state.spectator.before);
    expect(state.spectator.after).toEqual(state.spectator.before);
    expect(state.safeStrobes).toBe(true);
    await expectHealthyRuntime(page);
});

test('a headset walks onto the raised rear floor and travels to the balcony from the VR menu', async ({ page }) => {
    test.setTimeout(1_200_000);
    await enterParadiso(page);
    await enterVR(page, { floorPosition: [4.4, 0, 2] });
    const walked = await page.evaluate(async () => {
        const club = window.vrClub, cam = club.vrHelper.baseExperience.camera;
        club.setVRComfortMode(false);
        const frame = () => new Promise(r => club.scene.onAfterRenderObservable.addOnce(r));
        const entryZ = cam.position.z;
        const forward = cam.getDirection(BABYLON.Axis.Z);
        const left = window.__iwerDevice.controllers.left;
        // Walk toward the rear of the hall (+z), whichever way the session faces.
        left.updateAxes('thumbstick', 0, forward.z > 0 ? -1 : 1);
        for (let i = 0; i < 600 && cam.position.z < 8.6; i++) await frame();
        left.updateAxes('thumbstick', 0, 0);
        for (let i = 0; i < 10; i++) await frame();
        return { entryZ, z: cam.position.z, level: club._walkLevel, feet: cam.position.y - club._xrHeadHeight() };
    });
    expect(walked.z, JSON.stringify(walked)).toBeGreaterThan(8);
    expect(walked.level).toBeCloseTo(0.4, 2);
    expect(walked.feet).toBeCloseTo(0.4, 1);

    // Into the entrance vestibule and up the right-hand stair of the 1879 plan to the first gallery.
    const climbed = await page.evaluate(async () => {
        const club = window.vrClub, cam = club.vrHelper.baseExperience.camera;
        const frame = () => new Promise(r => club.scene.onAfterRenderObservable.addOnce(r));
        cam.position.x = 0.5;
        cam.position.z = 17.2;
        club._walkLevel = 0;
        cam.position.y = club._xrHeadHeight();
        for (let i = 0; i < 5; i++) await frame();
        const forward = cam.getDirection(BABYLON.Axis.Z);
        const left = window.__iwerDevice.controllers.left;
        // Strafe toward +x: the thumbstick's x axis is to the right of the heading.
        left.updateAxes('thumbstick', forward.z > 0 ? 1 : -1, 0);
        for (let i = 0; i < 900 && cam.position.x < 8.7; i++) await frame();
        left.updateAxes('thumbstick', 0, 0);
        for (let i = 0; i < 10; i++) await frame();
        return { x: cam.position.x, z: cam.position.z, level: club._walkLevel, feet: cam.position.y - club._xrHeadHeight() };
    });
    expect(climbed.x, JSON.stringify(climbed)).toBeGreaterThan(8.4);
    expect(climbed.level).toBeCloseTo(4.3, 2);
    expect(climbed.feet).toBeCloseTo(4.3, 1);

    // Up the steps at the right-hand end of the stage, from the raised side floor.
    const onStage = await page.evaluate(async () => {
        const club = window.vrClub, cam = club.vrHelper.baseExperience.camera;
        const frame = () => new Promise(r => club.scene.onAfterRenderObservable.addOnce(r));
        cam.position.x = 7.3;
        cam.position.z = -4.6;
        club._walkLevel = 0.4;
        cam.position.y = 0.4 + club._xrHeadHeight();
        for (let i = 0; i < 5; i++) await frame();
        const forward = cam.getDirection(BABYLON.Axis.Z);
        const left = window.__iwerDevice.controllers.left;
        left.updateAxes('thumbstick', 0, forward.z < 0 ? -1 : 1);
        for (let i = 0; i < 600 && cam.position.z > -7; i++) await frame();
        left.updateAxes('thumbstick', 0, 0);
        for (let i = 0; i < 10; i++) await frame();
        return { x: cam.position.x, z: cam.position.z, level: club._walkLevel, feet: cam.position.y - club._xrHeadHeight() };
    });
    expect(onStage.z, JSON.stringify(onStage)).toBeLessThan(-6.8);
    expect(onStage.level).toBeCloseTo(1.2, 2);
    expect(onStage.feet).toBeCloseTo(1.2, 1);

    const travelled = await page.evaluate(async () => {
        const club = window.vrClub, cam = club.vrHelper.baseExperience.camera;
        club.toggleVRQuickMenu(true);
        club._showVRQuickMenuPage('travel');
        const enabled = () => club._vrQuickMenuButtons.filter(button => button.mesh.isEnabled());
        const firstPage = enabled().map(button => button.label);
        club._activateVRQuickMenuButton(enabled().find(button => button.control === 'balconyLeft'));
        for (let i = 0; i < 10; i++) await new Promise(r => club.scene.onAfterRenderObservable.addOnce(r));
        const at = { level: club._walkLevel, feet: cam.position.y - club._xrHeadHeight() };
        club.toggleVRQuickMenu(true);
        club._showVRQuickMenuPage('show');
        return { firstPage, at, show: enabled().map(button => button.label) };
    });
    expect(travelled.firstPage).toContain('MORE PLACES');
    expect(travelled.at.level).toBeCloseTo(4.3, 2);
    expect(travelled.at.feet).toBeCloseTo(4.3, 1);
    expect(travelled.show).toContain('AMSTERDAM TECHNO');
    await expectHealthyRuntime(page);
});
