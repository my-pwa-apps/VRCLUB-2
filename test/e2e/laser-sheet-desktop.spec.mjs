import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import { browserFailures, enterVR, exitVR, routeSavedMusic, useQuestHarness } from './support.mjs';

const silentWav = Buffer.from(
    'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=',
    'base64'
);

test.describe('Desktop Ultra laser-sheet projector shadows', () => {
    test.use({ serviceWorkers: 'block' });

    test('projector shadows preserve room exposure and stationary NPC sharpness under object-based motion blur', async ({ page }) => {
        test.setTimeout(480_000);
        const failures = [];
        page.on('pageerror', error => failures.push(`pageerror: ${error.message}`));
        page.on('console', message => {
            if (message.type() === 'error') failures.push(`console.error: ${message.text()}`);
        });
        await routeSavedMusic(page, silentWav, true);
        await page.route('**/payments/**', route => route.fulfill({
            json: { configured: true, entitled: true, verified: true, recoveryRequired: false,
                deviceRegistered: true, email: 'desktop-test@example.com', devices: [] }
        }));
        await page.addInitScript(() => {
            window.NOCTURNE_PAYMENT_API = window.location.origin;
            localStorage.setItem('vrclub.graphicsTier', 'ultra');
            localStorage.setItem('vrclub.safeMode', '1');
        });
        await page.goto('/?venue=gashouder&preset=techno');
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
        await page.evaluate(() => window.vrClub.modelLoadPromise);
        await page.evaluate(() => {
            const c = window.vrClub;
            c.setLightHold({ mode: 'keep' });
            c.takeLightControl();
            c.laserSheetActive = false;
            c.masterIntensity = 1;
        });
        await page.evaluate(async () => {
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const withoutShadows = await page.screenshot();
        await page.evaluate(async () => {
            window.vrClub.laserSheetActive = true;
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const withShadows = await page.screenshot();

        // Freeze scene animation while keeping both projector shadow passes rendering every frame:
        // stationary NPCs must have zero object-based motion-blur velocity (not projector-camera velocity).
        await page.evaluate(async () => {
            const c = window.vrClub;
            c._origUpdateAnimations = c.updateAnimations;
            c.scene.animationsEnabled = false;
            c.scene.particlesEnabled = false;
            c.scene.proceduralTexturesEnabled = false;
            c.updateAnimations = () => { c._laserSheetShadows?.update(); };
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const frozenWithShadowPasses = await page.screenshot();
        await page.evaluate(async () => {
            const c = window.vrClub;
            c.updateAnimations = () => {};
            c.scene.customRenderTargets.length = 0;
            for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const frozenPausedShadowPasses = await page.screenshot();
        await page.evaluate(async () => {
            const c = window.vrClub;
            c.updateAnimations = () => { c._laserSheetShadows?.update(); };
            c.camera.detachPostProcess(c.motionBlur);
            for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const frozenWithoutMotionBlur = await page.screenshot();
        const state = await page.evaluate(async () => {
            const c = window.vrClub;
            c.camera.attachPostProcess(c.motionBlur);
            c.scene.animationsEnabled = true;
            c.scene.particlesEnabled = true;
            c.scene.proceduralTexturesEnabled = true;
            c.updateAnimations = c._origUpdateAnimations;
            delete c._origUpdateAnimations;
            for (const entry of c._laserSheetShadows.targets) entry.lastRead = -Infinity;
            await new Promise(resolve => requestAnimationFrame(resolve));
            await new Promise(resolve => requestAnimationFrame(resolve));
            return {
                isQuestBrowser: Boolean(c.isQuestBrowser),
                motionBlurObjectBased: Boolean(c.motionBlur?.isObjectBased),
                scenePrePassRestored: Boolean(c.scene.prePassRenderer?.enabled),
                needsPreviousMatricesRestored: Boolean(c.scene.needsPreviousWorldMatrices),
                targets: c._laserSheetShadows.targets.map(({ active, target, pixels }) => {
                    let minRed = 255;
                    if (pixels) for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < minRed) minRed = pixels[i];
                    return { active, prepass: !!target._prePassRenderTarget, count: target.renderList.length, minRed };
                })
            };
        });

        const measure = async image => {
            const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            let brightness = 0, edges = 0, count = 0;
            for (let y = 40; y < 500; y++) for (let x = 120; x < 1160; x++) {
                const i = (y * info.width + x) * 3, previous = i - 3;
                for (let channel = 0; channel < 3; channel++) {
                    brightness += data[i + channel];
                    edges += Math.abs(data[i + channel] - data[previous + channel]);
                    count++;
                }
            }
            return { brightness: brightness / count, edges: edges / count };
        };
        const compareFrozen = async (imgA, imgB) => {
            const a = await sharp(imgA).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            const b = await sharp(imgB).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            let maxDiff = 0, smearedPixels = 0;
            const samples = [];
            for (let i = 0; i < a.data.length; i += 3) {
                const d = Math.max(
                    Math.abs(a.data[i] - b.data[i]),
                    Math.abs(a.data[i + 1] - b.data[i + 1]),
                    Math.abs(a.data[i + 2] - b.data[i + 2])
                );
                if (d > maxDiff) maxDiff = d;
                if (d > 8) {
                    smearedPixels++;
                    if (samples.length < 5) {
                        const px = i / 3;
                        samples.push({ x: px % a.info.width, y: Math.floor(px / a.info.width), d });
                    }
                }
            }
            return { maxDiff, smearedPixels, samples };
        };

        const shadowImage = await measure(withShadows), referenceImage = await measure(withoutShadows);
        const frozenShadowPassDiff = await compareFrozen(frozenWithShadowPasses, frozenPausedShadowPasses);
        const frozenMotionBlurDiff = await compareFrozen(frozenWithShadowPasses, frozenWithoutMotionBlur);
        console.log('DESKTOP_SHADOW_IMAGE', JSON.stringify({
            state,
            shadowImage,
            referenceImage,
            frozenShadowPassDiff,
            frozenMotionBlurDiff
        }));

        expect(state.isQuestBrowser).toBe(false);
        expect(state.motionBlurObjectBased).toBe(true);
        expect(state.scenePrePassRestored).toBe(true);
        expect(state.needsPreviousMatricesRestored).toBe(true);
        expect(shadowImage.brightness).toBeLessThan(referenceImage.brightness + 8);
        expect(shadowImage.edges).toBeGreaterThan(referenceImage.edges * 0.7);
        expect(state.targets.every(entry => entry.active && entry.count > 0 && !entry.prepass && entry.minRed < 255)).toBe(true);
        expect(frozenShadowPassDiff.smearedPixels).toBe(0);
        expect(frozenShadowPassDiff.maxDiff).toBeLessThanOrEqual(4);
        expect(frozenMotionBlurDiff.smearedPixels).toBeLessThan(25);
        expect(failures).toEqual([]);
    });

    test('switching to Ultra keeps the stationary NOCTURNE sign sharp with motion blur', async ({ page }) => {
        await routeSavedMusic(page, silentWav, false);
        await page.route('**/payments/**', route => route.fulfill({ json: { configured: false } }));
        await page.addInitScript(() => {
            window.NOCTURNE_PAYMENT_API = window.location.origin;
            localStorage.setItem('vrclub.graphicsTier', 'high');
            localStorage.setItem('vrclub.safeMode', '1');
        });
        await page.goto('/');
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
        await page.evaluate(() => window.vrClub.modelLoadPromise);
        const state = await page.evaluate(async () => {
            const c = window.vrClub;
            c.camera.position.set(0, 2, -9);
            c.camera.setTarget(new BABYLON.Vector3(0, 5.2, -0.314));
            c.scene.animationsEnabled = false;
            c.scene.particlesEnabled = false;
            c.updateAnimations = () => {};
            c.setGraphicsTier('ultra', { persist: false });
            for (let i = 0; i < 8; i++) await new Promise(resolve => requestAnimationFrame(resolve));
            return { motionBlur: !!c.motionBlur, tier: c.graphicsTier };
        });
        expect(state).toEqual({ motionBlur: true, tier: 'ultra' });
        const withBlur = await page.screenshot();
        await page.evaluate(async () => {
            window.vrClub.camera.detachPostProcess(window.vrClub.motionBlur);
            for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        });
        const withoutBlur = await page.screenshot();
        const crop = { left: 440, top: 270, width: 400, height: 150 };
        const a = await sharp(withBlur).extract(crop).removeAlpha().raw().toBuffer();
        const b = await sharp(withoutBlur).extract(crop).removeAlpha().raw().toBuffer();
        let changed = 0;
        for (let i = 0; i < a.length; i += 3) {
            if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]),
                Math.abs(a[i + 2] - b[i + 2])) > 12) changed++;
        }
        expect(changed, 'motion blur must not smear the stationary sign').toBeLessThan(400);
    });
});

test.describe('XR laser-sheet projector shadow targets', () => {
    useQuestHarness();

    test('WebXRCamera rigCameras never duplicate or dispose projector shadow targets across XR entry/exit', async ({ page }) => {
        test.setTimeout(300_000);
        await page.goto('/?venue=gashouder&preset=techno');
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
        await page.evaluate(() => window.vrClub.modelLoadPromise);
        await page.evaluate(() => {
            const c = window.vrClub;
            c.setLightHold({ mode: 'keep' });
            c.takeLightControl();
            c.laserSheetActive = true;
            c.masterIntensity = 1;
        });
        await enterVR(page);
        await page.waitForTimeout(500);
        const cadence = await page.evaluate(async () => {
            const shadows = window.vrClub._laserSheetShadows;
            const ShadowClass = shadows.constructor;
            const originalRate = ShadowClass.VR_REFRESH_RATE;
            const originals = shadows.targets.map(entry => entry.target._render);
            const counts = [0, 0];
            shadows.targets.forEach((entry, i) => {
                entry.target._render = (...args) => { counts[i]++; return originals[i](...args); };
            });
            const measure = async rate => {
                ShadowClass.VR_REFRESH_RATE = rate;
                counts.fill(0);
                for (let i = 0; i < 15; i++) {
                    await new Promise(resolve => window.vrClub.scene.onAfterRenderObservable.addOnce(resolve));
                }
                return [...counts];
            };
            try {
                return { everyFrame: await measure(1), reduced: await measure(originalRate) };
            } finally {
                ShadowClass.VR_REFRESH_RATE = originalRate;
                shadows.targets.forEach((entry, i) => { entry.target._render = originals[i]; });
            }
        });
        for (let i = 0; i < 2; i++) {
            expect(cadence.everyFrame[i]).toBeGreaterThanOrEqual(12);
            expect(cadence.reduced[i]).toBeGreaterThan(0);
            expect(cadence.reduced[i] * 2).toBeLessThan(cadence.everyFrame[i]);
        }
        const vrTargets = await page.evaluate(() => {
            const c = window.vrClub;
            const rigs = c.scene.activeCamera?.rigCameras || [];
            return {
                rigTargetCounts: rigs.map(rig => rig.customRenderTargets.length),
                sceneTargets: c.scene.customRenderTargets.length
            };
        });
        await exitVR(page);
        const postXrTargets = await page.evaluate(async () => {
            const c = window.vrClub;
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
            c.laserSheetActive = false;
            for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve));
            const stoppedTargets = c.scene.customRenderTargets.length;
            c.laserSheetActive = true;
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
            return {
                stoppedTargets,
                reEnabledTargets: c.scene.customRenderTargets.length,
                disposed: c._laserSheetShadows.targets.map(e => Boolean(e.target._texture === null))
            };
        });

        expect(vrTargets.rigTargetCounts).toEqual([0, 0]);
        expect(vrTargets.sceneTargets).toBe(2);
        expect(postXrTargets.stoppedTargets).toBe(0);
        expect(postXrTargets.reEnabledTargets).toBe(2);
        expect(postXrTargets.disposed).toEqual([false, false]);
        expect(browserFailures.get(page)).toEqual([]);
    });
});

