import { test, expect } from '@playwright/test';
import { expectHealthyRuntime, useQuestHarness } from './support.mjs';

useQuestHarness({ music: false });

test('Gashouder ahead analysis is enabled by default, reads a future window and can be toggled off and on', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/?venue=gashouder');
    await expect(page.locator('#enterClubBtn')).toBeVisible();
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.waitForFunction(() => {
        const audio = window.vrClub?.audioElement;
        return audio && !audio.paused && Number.isFinite(audio.duration) && audio.duration > 100 && audio.currentTime > 1;
    }, null, { timeout: 60_000 });

    await page.locator('#vjToggle').click();
    await page.locator('#vjTabShow').click();
    const option = page.locator('#gashouderLookaheadButton');
    await expect(option).toBeVisible();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.vrClub.isGashouderLookaheadEnabled())).toBe(true);

    await expect(page.locator('#gashouderLookaheadStatus')).toContainText('READY', { timeout: 60_000 });
    await page.locator('#vjMenu [data-open-panel="audioMenu"]').click();
    await expect(page.locator('#audioLookaheadStatus')).toContainText('READY');
    const result = await page.evaluate(() => ({
        program: window.vrClub.showDirector.program,
        enabled: window.vrClub.isGashouderLookaheadEnabled(),
        energy: window.vrClub.getGashouderLookaheadEnergy(),
        status: window.vrClub.getGashouderLookaheadStatus()
    }));
    expect(result).toMatchObject({ program: 'gashouder', enabled: true });
    expect(result.energy).toBeGreaterThanOrEqual(0);
    expect(result.energy).toBeLessThanOrEqual(1);
    expect(result.status).toContain('60 s ahead');

    await page.locator('#audioMenu [data-open-panel="vjMenu"]').click();
    await page.locator('#vjTabShow').click();
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#gashouderLookaheadStatus')).toHaveText('OFF');
    expect(await page.evaluate(() => localStorage.getItem('vrclub.gashouderShowLookahead'))).toBe('0');

    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#gashouderLookaheadStatus')).toContainText('READY', { timeout: 60_000 });

    await page.locator('#vjMenu [data-open-panel="audioMenu"]').click();
    await page.evaluate(() => window.vrClub.audioElement.pause());
    await expect(page.locator('#audioLookaheadStatus')).toContainText('WAITING FOR PLAYBACK');
    await expectHealthyRuntime(page);
});

test('Immersion strobe peak renders and Safe Mode clears it', async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto('/?venue=gashouder');
    await expect(page.locator('#enterClubBtn')).toBeVisible();
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    await page.locator('#vjToggle').click();
    await page.locator('#vjTabShow').click();
    await expect(page.locator('#vjMenu [data-control="cycleShowProgram"]')).toBeHidden();
    const show = await page.evaluate(async () => {
        const club = window.vrClub;
        await club.modelLoadPromise;
        club.engine.stopRenderLoop();
        club.setPhotosensitiveSafeMode(false, { persist: false });
        const director = club.showDirector;
        const defaultProgram = director.program;
        const moods = club._vrQuickMenuPageDefinitions('show').filter(button => button.action === 'showMood')
            .map(button => ({ value: button.value, label: button.label }));
        const deskShowStyle = club._vjDeskButtonOnPage({ control: 'cycleShowProgram' });
        director.setProgram('monolith');
        director.forceMovement('arrival');
        club.masterIntensity = 0.8;
        const renderRoof = () => {
            club._gashouderLedLastUpdate = -1000;
            club.updateGashouderLEDInstallation();
            club.scene.render();
            return Math.max(club._gashouderRoofR, club._gashouderRoofG, club._gashouderRoofB);
        };
        const roofOnly = { wall: club.ledWallActive, level: renderRoof() };
        const count = club.scene.meshes.length;
        const audio = { hasAudio: true, bass: 0.4, mid: 0.2, treble: 0.1, energy: 0.5 };
        club._updateCrowdDance(1 / 60, audio);
        const npc = club.npcAvatars.find(npc => npc.dance?.state?.move &&
            npc.dance.current === npc.dance.groups.get(npc.dance.state.move) && npc.root.isEnabled());
        if (!npc) throw new Error('No active floor dancer for the Immersion playback regression.');
        director.forceMovement('ignition');
        director._cueIndex = 1;
        director._applyCue(director.movements.ignition.cues[1]);
        director._beatInBar = 1;
        director.setFollower(true);
        const peakStrobes = { active: club.strobesActive, sync: club.strobeSync, pattern: club.strobePattern };
        const vj = club.vjDirector;
        const beat = vj.beatNumber;
        const lastBeatAt = vj.lastBeatAt;
        const flashTime = performance.now() / 1000 + 1;
        club.updateStrobes({ time: flashTime, dt: 1 / 60, audio });
        vj.beatNumber++;
        vj.lastBeatAt = performance.now();
        club.updateStrobes({ time: flashTime + 0.5, dt: 1 / 60, audio });
        club.scene.render();
        const renderedStrobes = club.strobes.filter(strobe =>
            strobe.flashDuration > 0 && strobe.emitter.isEnabled() && strobe.material.emissiveColor.r > 0).length;
        club._updateCrowdDance(1 / 60, audio);
        const slowed = npc.dance.current.speedRatio;
        club.setPhotosensitiveSafeMode(true, { persist: false });
        club.updateStrobes({ time: flashTime + 0.51, dt: 1 / 60, audio });
        club._updateCrowdDance(1 / 60, audio);
        const restored = npc.dance.current.speedRatio;
        const safety = { strobes: club.strobesActive, shutter: club.spotStrobeActive, slowed, restored,
            visibleStrobes: club.strobes.filter(strobe => strobe.emitter.isEnabled()).length };
        vj.beatNumber = beat;
        vj.lastBeatAt = lastBeatAt;
        renderRoof();
        club.masterIntensity = 0;
        const blackout = renderRoof();
        const noNewMeshes = count === club.scene.meshes.length;
        director.setFollower(false);
        director.setProgram('gashouder');
        const classic = director.program;
        club.engine.runRenderLoop(club._renderLoop);
        return { defaultProgram, deskShowStyle, roofOnly, moods, peakStrobes, renderedStrobes, safety, blackout, noNewMeshes, classic };
    });
    expect(show.roofOnly.wall).toBe(false);
    expect(show.roofOnly.level).toBeGreaterThan(0);
    expect(show.defaultProgram).toBe('gashouder');
    expect(show.deskShowStyle).toBe(false);
    expect(show.moods).toEqual([{ value: 'gashouder', label: 'GASHOUDER' }]);
    expect(show.peakStrobes).toEqual({ active: true, sync: 'beat', pattern: 'sides' });
    expect(show.renderedStrobes).toBe(6);
    expect(show.safety.strobes || show.safety.shutter).toBe(false);
    expect(show.safety.visibleStrobes).toBe(0);
    expect(show.safety.slowed).toBeGreaterThan(0);
    expect(show.safety.restored).toBeGreaterThan(show.safety.slowed);
    expect(show.blackout).toBe(0);
    expect(show.noNewMeshes).toBe(true);
    expect(show.classic).toBe('gashouder');
    await expectHealthyRuntime(page);
});
