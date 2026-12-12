import { test, expect } from '@playwright/test';

test('the frozen concrete tracks changing wall texels in both eyes and clears on blackout', async ({ page }) => {
    await page.setContent('<canvas width="384" height="216"></canvas>');
    await page.addScriptTag({ path: 'js/vendor/babylon.js' });
    await page.evaluate(() => { window.VRClubLifecycle = class {}; });
    await page.addScriptTag({ path: 'js/club/03-rendering.js' });
    await page.addScriptTag({ path: 'js/club/04-environment.js' });
    const results = await page.evaluate(async () => {
        const B = window.BABYLON;
        const engine = new B.Engine(document.querySelector('canvas'), false, { preserveDrawingBuffer: true });
        const scene = new B.Scene(engine);
        scene.clearColor.set(0, 0, 0, 1);
        const camera = new B.FreeCamera('eye', new B.Vector3(0, 1.65, -3), scene);
        camera.setTarget(new B.Vector3(0, 0, -12));
        const floor = B.MeshBuilder.CreateGround('floor', { width: 25, height: 22 }, scene);
        floor.position.z = -11;
        const mat = new B.PBRMaterial('floor', scene);
        mat.metallic = 0;
        mat.roughness = .78;
        mat.freeze();
        const club = new window.VRClubEnvironment();
        club.engine = engine;
        club.createDanceFloorLighting();
        club._installFloorLighting(mat);
        floor.material = mat;
        const bytes = new Uint8Array(21 * 10 * 4);
        const texture = B.RawTexture.CreateRGBATexture(bytes, 21, 10, scene, false, false, B.Texture.NEAREST_SAMPLINGMODE);
        club._ledWall = { texture };
        await scene.whenReadyAsync();
        const read = async () => {
            texture.update(bytes);
            scene.render();
            return engine.readPixels(0, 0, 384, 216);
        };
        const measurements = [];
        for (const x of [-.032, .032]) {
            camera.position.x = x;
            const dark = await read();
            // The broad wash stays at zero. Only the live texture can change these pixels.
            for (let i = 0; i < bytes.length; i += 4) bytes[i] = 255;
            const lit = await read();
            bytes.fill(0);
            const off = await read();
            let brighter = 0, residual = 0;
            for (let i = 0; i < dark.length; i += 4) {
                if (lit[i] > dark[i] + 3) brighter++;
                residual += Math.abs(off[i] - dark[i]);
            }
            club.danceFloorLEDs[1].material.emissiveColor.set(0, 0, 1);
            const edge = await read();
            club.danceFloorLEDs[1].material.emissiveColor.set(0, 0, 0);
            let stripPixels = 0;
            for (let i = 2; i < dark.length; i += 4) {
                if (edge[i] > dark[i] + 8) stripPixels++;
            }
            measurements.push({ brighter, residual, stripPixels });
        }
        engine.dispose();
        return measurements;
    });
    for (const eye of results) {
        expect(eye.brighter).toBeGreaterThan(500);
        expect(eye.stripPixels).toBeGreaterThan(50);
        expect(eye.residual).toBe(0);
    }
});
