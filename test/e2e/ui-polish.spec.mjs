import { test, expect } from '@playwright/test';
import { enterClub, expectHealthyRuntime, useQuestHarness } from './support.mjs';
import { ClubRoom } from '../../worker/src/relay.js';

useQuestHarness();

test('splash venue controls and native select options remain legible and fit 720p', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?venue=nocturne');
    await expect(page.locator('#gashouderPresetSelect')).toHaveCount(0);
    await page.locator('#venueSelect').selectOption('gashouder');
    await expect(page.locator('#gashouderPresetSelect')).toHaveCount(0);
    const measurements = await page.evaluate(() => {
        const content = document.querySelector('.splash-content');
        const selectedOption = document.querySelector('#venueSelect option:checked');
        const otherOption = document.querySelector('#venueSelect option[value="nocturne"]');
        const selectedStyle = getComputedStyle(selectedOption);
        const otherStyle = getComputedStyle(otherOption);
        const luminance = color => {
            const [r, g, b] = color.match(/\d+/g).map(value => Number(value) / 255)
                .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const contrast = (foreground, background) => {
            const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
            return (values[0] + 0.05) / (values[1] + 0.05);
        };
        return {
            scrolls: content.scrollHeight > content.clientHeight,
            scheme: getComputedStyle(document.documentElement).colorScheme,
            selectedContrast: contrast(selectedStyle.color, selectedStyle.backgroundColor),
            otherContrast: contrast(otherStyle.color, otherStyle.backgroundColor),
            selectedBackground: selectedStyle.backgroundColor,
            otherBackground: otherStyle.backgroundColor
        };
    });
    expect(measurements.scrolls).toBe(false);
    expect(measurements.scheme).toBe('dark');
    expect(measurements.selectedContrast).toBeGreaterThanOrEqual(4.5);
    expect(measurements.otherContrast).toBeGreaterThanOrEqual(4.5);
    expect(measurements.selectedBackground).toBe('rgb(38, 62, 97)');
    expect(measurements.otherBackground).toBe('rgb(16, 19, 29)');
    await page.locator('#venueSelect').selectOption('nocturne');
    await expect(page.locator('#venueSelect')).toHaveValue('nocturne');
});

test('Gashouder UI hides unavailable style copy and keeps DJ selection on both surfaces', async ({ page }) => {
    await page.goto('/?venue=gashouder&preset=soundcheck');
    await expect(page.locator('#enterClubBtn')).toBeVisible();
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready === true, null, { timeout: 180_000 });
    expect(await page.evaluate(() => window.vrClub.gashouderPreset)).toBe('techno');
    await expect(page.locator('#firstRunWelcome')).toHaveText('Welcome to Gashouder');
    await page.locator('#vjToggle').click();
    await expect(page.locator('#showProgramControl')).toBeHidden();
    await page.locator('#vjTabClub').click();
    await expect(page.locator('#djStyle')).toBeVisible();
    const vrHasDJSelection = await page.evaluate(() => window.vrClub._vrQuickMenuPageDefinitions('crowd')
        .some(button => button.action === 'page' && button.target === 'dj'));
    expect(vrHasDJSelection).toBe(true);
    await expectHealthyRuntime(page);
});

test('online Go to options stay clear of social buttons, reactions and chat at every viewport', async ({ page, context }) => {
    const room = new ClubRoom({});
    await context.routeWebSocket(/layout\.example/, route => {
        const socket = {
            accept() {}, addEventListener() {},
            send: data => route.send(data), close: (code, reason) => route.close({ code, reason })
        };
        const session = room._acceptSession(socket, 'Layout tester');
        route.onMessage(data => room._onMessage(socket, session, { data }));
        route.onClose(() => room._onClose(socket, session));
    });
    await enterClub(page);
    await page.evaluate(() => {
        window.vrClub.engine.stopRenderLoop();
        window.vrClub.multiplayer.connect({
            serverUrl: 'wss://layout.example', room: 'private-layout', name: 'Layout tester'
        });
    });
    await expect(page.locator('#socialBar')).toBeVisible();
    for (const [width, height] of [[1280, 720], [720, 560], [360, 640], [320, 568], [640, 360]]) {
        await page.setViewportSize({ width, height });
        for (const expanded of [false, true]) {
            if (expanded) await page.locator('#cameraPresetToggle').click();
            for (const popup of [null, 'React', 'Chat']) {
                if (popup) await page.locator(`#social${popup}`).click();
                const layout = await page.evaluate(() => {
                    const travel = document.getElementById('cameraControls').getBoundingClientRect();
                    const social = document.getElementById('socialBar').getBoundingClientRect();
                    const controls = [...document.querySelectorAll('#cameraControls button, .social-buttons button')]
                        .filter(button => button.getClientRects().length);
                    return {
                        gap: travel.top - social.bottom,
                        onScreen: [travel, social].every(rect => rect.left >= 0 && rect.right <= window.innerWidth
                            && rect.top >= 0 && rect.bottom <= window.innerHeight),
                        clickable: controls.every(button => {
                            const rect = button.getBoundingClientRect();
                            return button.contains(document.elementFromPoint(
                                rect.left + rect.width / 2, rect.top + rect.height / 2));
                        })
                    };
                });
                expect(layout, `${width}x${height}, expanded=${expanded}, popup=${popup}`).toEqual({
                    gap: 8, onScreen: true, clickable: true
                });
                if (popup) await page.keyboard.press('Escape');
            }
            if (expanded) {
                await page.locator('#cameraPresetToggle').click();
                await expect(page.locator('#cameraPresetGrid')).toBeHidden();
            }
        }
    }
    await page.locator('#cameraPresetToggle').click();
    await page.locator('[data-camera-preset="danceFloor"]').click();
    await expect(page.locator('#cameraPresetGrid')).toBeHidden();
    await expect(page.locator('#cameraPresetToggle')).toBeFocused();
    await page.evaluate(() => window.vrClub.multiplayer.disconnect());
    await expect(page.locator('#socialBar')).toBeHidden();
    const bottom = await page.locator('#cameraControls').evaluate(element =>
        window.innerHeight - element.getBoundingClientRect().bottom);
    expect(bottom).toBe(20);
    await expectHealthyRuntime(page);
});

test('desktop and phone panels retain consistent state, keyboard navigation and dialog boundaries', async ({ page }) => {
    page.setDefaultTimeout(20_000);
    await enterClub(page);
    await page.evaluate(() => window.vrClub.engine.stopRenderLoop());
    for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
        await page.setViewportSize(viewport);
        const hint = page.locator('#firstRunHint');
        await expect(hint).toBeVisible();
        const hintBounds = await hint.boundingBox();
        expect(hintBounds.x).toBeGreaterThanOrEqual(0);
        expect(hintBounds.x + hintBounds.width).toBeLessThanOrEqual(viewport.width);
        const musicBounds = await page.locator('#audioToggle').boundingBox();
        expect(hintBounds.y + hintBounds.height).toBeLessThanOrEqual(musicBounds.y);
        for (const [prefix, label] of [['vj', 'Show and Lights'], ['audio', 'Music'], ['network', 'Online']]) {
            await page.locator(`#${prefix}Toggle`).click();
            const panel = page.locator(`#${prefix}Menu`);
            const minimize = page.locator(`#${prefix}Minimize`);
            await expect(panel).toBeVisible();
            await expect(hint).toBeHidden();
            await minimize.click();
            await expect(minimize).toHaveAttribute('aria-expanded', 'false');
            await expect(minimize).toHaveAccessibleName(`Expand ${label} panel`);
            await page.locator(`#${prefix}Close`).click();
            await page.locator(`#${prefix}Toggle`).click();
            await expect(minimize).toHaveAttribute('aria-expanded', 'true');
            await expect(minimize).toHaveAccessibleName(`Minimize ${label} panel`);
            await expect(minimize).toHaveAttribute('title', 'Minimize');
            await expect(minimize.locator('span')).toHaveText('\u2212');
            const bounds = await panel.boundingBox();
            expect(bounds.x).toBeGreaterThanOrEqual(0);
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            await expect(page.locator(`#${prefix}Toggle`)).toBeFocused();
        }
    }

    await page.locator('#vjToggle').click();
    await page.locator('#vjTabShow').focus();
    await page.keyboard.press('End');
    await expect(page.locator('#vjTabClub')).toBeFocused();
    await expect(page.locator('#vjTabClub')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(page.locator('#vjTabShow')).toBeFocused();
    await page.locator('#vjMenu [data-open-panel="audioMenu"]').click();
    await expect(page.locator('#vjMenu')).toBeHidden();
    await page.locator('#audioSourceTabLink').focus();
    await page.keyboard.press('End');
    await expect(page.locator('#audioSourceTabLive')).toBeFocused();
    await expect(page.locator('#audioSourceLive')).toBeVisible();
    await expect(page.locator('#liveInputUploadGlb')).toHaveText('Upload custom .GLB avatar');
    const announcements = await page.evaluate(async () => {
        const input = window.vrClub.liveInput;
        const previous = { status: input.status, signal: input.signal };
        const nodes = ['Status', 'Signal', 'Format', 'Monitor', 'PerformDJ', 'Go']
            .map(key => document.getElementById(`liveInput${key}`));
        const mutations = [];
        const observer = new window.MutationObserver(records => mutations.push(...records.map(record => record.target.id)));
        for (const node of nodes) observer.observe(node, { childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
        input._changed(); input._changed();
        await Promise.resolve();
        const unchanged = [...mutations];
        mutations.length = 0;
        input.status = 'Audio input status changed.';
        input.signal = 'Audio signal changed.';
        input._changed(); input._changed();
        await Promise.resolve();
        const changed = [...mutations];
        observer.disconnect();
        input.status = previous.status;
        input.signal = previous.signal;
        input._changed();
        return { unchanged, changed };
    });
    expect(announcements.unchanged).toEqual([]);
    expect(announcements.changed).toEqual(['liveInputStatus', 'liveInputSignal']);
    await page.keyboard.press('Home');
    await expect(page.locator('#audioSourceTabLink')).toBeFocused();
    await page.locator('#streamUrl').focus();
    const outline = await page.locator('#streamUrl').evaluate(input => ({
        width: getComputedStyle(input).outlineWidth,
        style: getComputedStyle(input).outlineStyle
    }));
    expect(outline).toEqual({ width: '3px', style: 'solid' });

    await page.evaluate(() => {
        const club = window.vrClub;
        const jump = club.jumpDesktop;
        window.__polishRestoreJump = () => { club.jumpDesktop = jump; };
        window.__polishJumps = 0;
        club.jumpDesktop = () => { window.__polishJumps++; };
        window.VRPayment.showGate();
    });
    await expect(page.locator('.payment-dialog')).toBeVisible();
    await page.keyboard.press('e');
    expect(await page.evaluate(() => window.__polishJumps)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.payment-dialog')).toBeHidden();
    await expect(page.locator('#audioMenu')).toBeVisible();
    await page.evaluate(() => { window.__polishRestoreJump(); delete window.__polishRestoreJump; delete window.__polishJumps; });
    await expectHealthyRuntime(page);
});
