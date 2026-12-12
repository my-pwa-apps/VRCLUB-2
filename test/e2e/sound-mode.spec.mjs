import { test, expect } from '@playwright/test';
import { enterClub, expectHealthyRuntime, useQuestHarness } from './support.mjs';
import { renderFrames } from './xr-measure.mjs';

useQuestHarness({ music: true });

/** One minute of steady mono noise: broadband, and the same everywhere it is heard. */
function noiseWav(seconds = 60, sampleRate = 22050) {
    const samples = seconds * sampleRate;
    const buffer = Buffer.alloc(44 + samples * 2);
    buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write('WAVE', 8);
    buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round((Math.random() * 2 - 1) * 9000), 44 + i * 2);
    return buffer;
}

test('music sound: the Music panel switches Realistic, Comfortable and Audio stream on the real audio graph', async ({ page }) => {
    test.setTimeout(600_000);
    await page.unroute('https://audio.example/**');
    await page.route('https://audio.example/**', route => route.fulfill({
        status: 200, contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: noiseWav()
    }));
    await enterClub(page);
    try {
        await page.waitForFunction(() => {
            const club = window.vrClub;
            if (club.audioContext && club.audioContext.state === 'running' && club.audioSource && club.audioElement.paused) {
                club.audioElement.play().catch(() => {}); // the entry music's own autoplay can be refused in a headless run
            }
            return club.audioContext && club.audioContext.state === 'running' && club.audioSource && !club.audioElement.paused;
        }, null, { timeout: 120_000 });
    } catch (error) {
        const state = await page.evaluate(() => {
            const club = window.vrClub, audio = club.audioElement;
            return { context: club.audioContext?.state, hasSource: !!club.audioSource, paused: audio?.paused, readyState: audio?.readyState,
                networkState: audio?.networkState, src: audio?.currentSrc, error: audio?.error && audio.error.message, kind: club._audioKind };
        });
        throw new Error('Entry audio did not start: ' + JSON.stringify(state), { cause: error });
    }
    await page.evaluate(() => {
        const club = window.vrClub;
        club.audioElement.loop = true;
        const ctx = club.audioContext;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        club.audioMasterGain.connect(analyser);
        window.__level = async () => {
            const data = new Float32Array(2048);
            let sum = 0;
            for (let i = 0; i < 12; i++) {
                await new Promise(resolve => setTimeout(resolve, 40));
                analyser.getFloatTimeDomainData(data);
                let s = 0;
                for (const v of data) s += v * v;
                sum += Math.sqrt(s / data.length);
            }
            return sum / 12;
        };
        window.__stand = (x, z) => { club.camera.position.set(x, 1.7, z); club.camera.setTarget(new BABYLON.Vector3(x, 1.7, z - 1)); };
    });
    const state = () => page.evaluate(() => {
        const club = window.vrClub;
        return {
            mode: club.getSoundMode(), saved: localStorage.getItem('vrclub.soundMode'),
            spatial: club.spatialInput.gain.value, stream: club.streamInput.gain.value,
            delays: club._paStackDelays.map(stack => stack.node.delayTime.value),
            reflections: club._earlyReflections.map(r => r.gain.gain.value),
            tap: club.roomDelayGain.gain.value, erFed: club._erFed, select: document.getElementById('soundMode').value,
            help: document.getElementById('soundModeHelp').textContent
        };
    });
    const settle = async (x, z) => {
        await page.evaluate(([px, pz]) => window.__stand(px, pz), [x, z]);
        await renderFrames(page, 3);
        await page.waitForTimeout(300);
    };

    // The headless browser starts on the Balanced tier, which has no reflections; this test is about the audio graph only.
    await page.evaluate(() => { window.vrClub.graphicsTier = 'ultra'; });
    // Move off the centre line so the stacks are at different distances, and open the Music panel.
    await settle(-5, -12);
    await page.locator('#audioToggle').click();
    const select = page.locator('#soundMode');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('realistic');
    let s = await state();
    expect(s).toMatchObject({ mode: 'realistic', saved: null, spatial: 1, stream: 0 });
    expect(Math.max(...s.delays)).toBeGreaterThan(0.005);
    expect(s.erFed && s.tap > 0, JSON.stringify(s)).toBe(true);
    expect(await page.evaluate(() => window.__level())).toBeGreaterThan(0.001);

    await select.selectOption('comfortable');
    await expect.poll(async () => { await renderFrames(page, 2); return (await state()).delays.map(v => Math.abs(v) < 0.003); }, { timeout: 60_000, intervals: [500] })
        .toEqual([true, true]);
    s = await state();
    expect(s).toMatchObject({ mode: 'comfortable', saved: 'comfortable', spatial: 1, stream: 0 });
    expect(s.delays.every(value => Math.abs(value) < 0.003), `stacks arrive nearly together: ${s.delays}`).toBe(true);
    // A silent branch stops being processed, so its gains are not read; what matters is that it is no longer fed.
    expect(s.erFed === false && s.tap < 1e-4, JSON.stringify(s)).toBe(true);
    expect(s.help).toMatch(/less delay and echo/);
    expect(await page.evaluate(() => window.__level())).toBeGreaterThan(0.001);

    await select.selectOption('stream');
    await page.waitForTimeout(500);
    await renderFrames(page, 3);
    s = await state();
    expect(s).toMatchObject({ mode: 'stream', saved: 'stream', spatial: 0, stream: 1 });
    const near = await page.evaluate(() => window.__level());
    await settle(10, -4);
    const far = await page.evaluate(() => window.__level());
    expect(near).toBeGreaterThan(0.001);
    expect(far / near, `a flat level wherever you stand (${near} vs ${far})`).toBeGreaterThan(0.85);
    expect(far / near).toBeLessThan(1.18);

    // A change from elsewhere (the VR menu) keeps the panel in step, and Realistic stores nothing.
    await page.evaluate(() => window.vrClub.setSoundMode('realistic'));
    await expect(select).toHaveValue('realistic');
    await page.waitForTimeout(500);
    await renderFrames(page, 3);
    s = await state();
    expect(s).toMatchObject({ mode: 'realistic', saved: null, spatial: 1, stream: 0 });
    await page.evaluate(() => { window.vrClub.graphicsTier = 'balanced'; });
    await expectHealthyRuntime(page);
});
