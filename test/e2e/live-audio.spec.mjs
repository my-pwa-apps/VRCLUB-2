import { test, expect } from '@playwright/test';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { uploadedAvatarFixture, useQuestHarness } from './support.mjs';

useQuestHarness();
const id = '842bc212-b941-48a1-bcf8-17172a7d47e5';
const publisherToken = 'test-only-publisher-invitation';
const listenerToken = 'test-only-admitted-listener';
const event = { id, title: 'Synthetic live set', live: false, ended: false };
const relay = 'ws://localhost:4173';

async function localIce(page) {
    await page.addInitScript(() => {
        const NativePC = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePC {
            constructor() { super({ iceServers: [] }); }
        };
    });
}

/** Test-only SFU: real Opus/WebRTC, no provider account, credentials or Internet ingest. */
async function mediaBridge(publisher, audience, serverUrl = relay) {
    const sockets = new Set(), replies = [], failures = [];
    let live = false, stopped = false;
    const sendCatalog = () => {
        for (const member of sockets) {
            member.socket.send(JSON.stringify({ type: 'event-status', event: { ...event, live } }));
            if (member.role === 'listener') member.socket.send(JSON.stringify({ type: 'media-catalog',
                tracks: live ? [{ owner: 'event-publisher', kind: 'music', version: 1 }] : [],
                music: { available: live, playing: live, title: event.title } }));
        }
    };
    const handle = async (member, message) => {
        if (message.type === 'event-auth') {
            if (message.token !== (message.role === 'publisher' ? publisherToken : listenerToken)) {
                member.socket.close({ code: 4003, reason: 'Invitation revoked' });
                return;
            }
            member.role = message.role;
            member.socket.send(JSON.stringify({ type: 'live-welcome', id: `${message.role}-connection`, role: message.role, event: { ...event, live } }));
        } else if (message.type === 'media-control') {
            sendCatalog();
        } else if (message.type === 'ping') {
            member.socket.send(JSON.stringify({ type: 'pong', time: message.time, serverTime: Date.now() }));
        } else if (message.type === 'sfu') {
            replies.push({ slot: message.slot, action: message.action });
            let result = {};
            if (message.action === 'publish') {
                result = await publisher.evaluate(async description => {
                    const pc = window.__providerPub = new RTCPeerConnection({ iceServers: [] });
                    window.__providerTracks = [];
                    pc.ontrack = event => {
                        const stream = new window.MediaStream([event.track]), element = new Audio();
                        element.srcObject = stream; element.muted = true;
                        window.__providerElement = element;
                        void element.play().catch(error => { window.__providerPlaybackError = error.message; });
                        const ctx = window.__providerContext = new AudioContext();
                        const source = ctx.createMediaStreamSource(stream), destination = ctx.createMediaStreamDestination();
                        source.connect(destination);
                        window.__providerTracks.push(...destination.stream.getAudioTracks());
                    };
                    await pc.setRemoteDescription(description);
                    await pc.setLocalDescription(window.SFUClient.musicDescription(await pc.createAnswer()));
                    if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
                        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') resolve(); });
                    });
                    return { sessionDescription: { type: 'answer', sdp: pc.localDescription.sdp } };
                }, message.description);
            } else if (message.action === 'ready') {
                live = true;
                sendCatalog();
            } else if (message.action === 'subscribe') {
                result = await publisher.evaluate(async () => {
                    const pc = window.__providerRx = new RTCPeerConnection({ iceServers: [] });
                    for (const track of window.__providerTracks) pc.addTransceiver(track, { direction: 'sendonly' });
                    await pc.setLocalDescription(window.SFUClient.musicDescription(await pc.createOffer()));
                    if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
                        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') resolve(); });
                    });
                    return { sessionDescription: { type: 'offer', sdp: pc.localDescription.sdp },
                        tracks: pc.getTransceivers().map(transceiver => ({ mid: transceiver.mid, owner: 'event-publisher', kind: 'music', version: 1 })) };
                });
            } else if (message.action === 'answer') {
                await publisher.evaluate(description => window.__providerRx.setRemoteDescription(description), message.description);
            } else if (message.action === 'close') {
                if (member.role === 'publisher') { live = false; sendCatalog(); }
            }
            member.socket.send(JSON.stringify({ type: 'sfu-result', request: message.request, result }));
        }
    };
    for (const page of [publisher, audience]) {
        await localIce(page);
        await page.routeWebSocket(`${serverUrl}/live/**`, socket => {
            const member = { socket, role: null };
            sockets.add(member);
            socket.onMessage(raw => {
                void handle(member, JSON.parse(String(raw))).catch(error => {
                    if (!stopped) {
                        failures.push(error.message);
                        socket.close({ code: 1011, reason: 'Test media bridge failed' });
                    }
                });
            });
            socket.onClose(() => {
                sockets.delete(member);
                if (member.role === 'publisher' && !stopped) { live = false; sendCatalog(); }
            });
        });
    }
    return { replies, failures, revoke() {
        for (const member of sockets) member.socket.close({ code: 4003, reason: 'Invitation revoked' });
    }, async dispose() {
        stopped = true;
        for (const member of sockets) member.socket.close();
        await publisher.evaluate(() => {
            window.__providerPub?.close(); window.__providerRx?.close();
            if (window.__providerElement) { window.__providerElement.pause(); window.__providerElement.srcObject = null; }
            return window.__providerContext?.close();
        });
    } };
}

async function syntheticInput(page) {
    await page.addInitScript(() => {
        window.__captureRequests = [];
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async constraints => {
            window.__captureRequests.push(constraints);
            const ctx = window.__inputContext = new AudioContext({ sampleRate: 48000 });
            await ctx.resume();
            const samples = Math.round(32 * 60 / 124 * 48000), buffer = ctx.createBuffer(2, samples, 48000);
            for (let channel = 0; channel < 2; channel++) {
                const data = buffer.getChannelData(channel);
                for (let i = 0; i < samples; i++) {
                    const time = i / 48000, phase = time % (60 / 124);
                    const kick = 0.65 * Math.exp(-phase * 28) * Math.sin(2 * Math.PI * 55 * time);
                    data[i] = kick + 0.12 * Math.sin(2 * Math.PI * (channel ? 880 : 440) * time);
                }
            }
            const source = window.__inputSource = ctx.createBufferSource();
            source.buffer = buffer; source.loop = true;
            const destination = ctx.createMediaStreamDestination();
            source.connect(destination); source.start();
            window.__capturedStream = destination.stream;
            return destination.stream;
        } });
    });
}

test('browser broadcaster delivers real stereo audio into the club analyser, crowd and show; interruption never substitutes house music', async ({ page, context }) => {
    const publisher = await context.newPage();
    const bridge = await mediaBridge(publisher, page);
    const failures = [];
    for (const browserPage of [page, publisher]) browserPage.on('pageerror', error => failures.push(error.message));
    await syntheticInput(publisher);
    await page.addInitScript(relay => localStorage.setItem('vrclub.networkServerUrl', relay), relay);
    await page.routeWebSocket(`${relay}/?*`, socket => {
        socket.send(JSON.stringify({ type: 'welcome', id: 'audience', pid: '1'.repeat(16), hostId: 'another-host', peers: [],
            room: 'private-live-test-overflow-2', capacity: 32, mediaTransport: 'sfu', liveEvents: true,
            serverTime: Date.now(), liveEvent: { ...event, roomIndex: 2, canManage: false, listenerToken } }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', time: message.time, serverTime: Date.now() }));
        });
    });
    try {
        await page.goto(`/?event=${id}`);
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180000 });
        await page.evaluate(() => {
            const club = window.vrClub;
            club.engine.stopRenderLoop();
            club.engine.getDeltaTime = () => 1000 / 60;
            window.__eventTicker = setInterval(() => { club.updateAnimations(); club.scene.animate(); }, 1000 / 60);
        });
        await expect.poll(() => page.evaluate(() => window.vrClub.multiplayer.hasLiveEvent)).toBe(true);
        expect(await page.evaluate(() => window.vrClub._audioStreamUrl || null)).toBeNull();

        await publisher.goto(`/broadcast/?event=${id}&server=${encodeURIComponent(relay)}#${publisherToken}`);
        await expect(publisher).not.toHaveURL(/#.+/);
        await publisher.locator('#start').click();
        await expect(publisher.locator('#status')).toContainText('Broadcasting live', { timeout: 45000 });
        await expect.poll(() => page.evaluate(() => !!window.vrClub.multiplayer._eventAudio), { timeout: 45000 }).toBe(true);
        await expect(publisher.locator('#leftValue')).not.toHaveText('Silent');
        await expect(publisher.locator('#rightValue')).not.toHaveText('Silent');
        const constraints = await publisher.evaluate(() => window.__captureRequests[0]);
        expect(constraints.video).toBe(false);
        expect(constraints.audio.echoCancellation).toBe(false);
        expect(constraints.audio.noiseSuppression).toBe(false);
        expect(constraints.audio.autoGainControl).toBe(false);
        expect(constraints.audio.channelCount.ideal).toBe(2);

        await page.evaluate(() => {
            const club = window.vrClub, splitter = club.audioContext.createChannelSplitter(2);
            club.multiplayer._eventAudio.source.connect(splitter);
            window.__stereo = [club.audioContext.createAnalyser(), club.audioContext.createAnalyser()];
            window.__stereo.forEach((analyser, index) => { analyser.fftSize = 2048; splitter.connect(analyser, index); });
        });
        await expect.poll(() => page.evaluate(() => {
            const ctx = window.vrClub.audioContext;
            return Math.min(...window.__stereo.map((analyser, channel) => {
                const bins = new Float32Array(analyser.frequencyBinCount);
                analyser.getFloatFrequencyData(bins);
                const at = hz => bins[Math.round(hz / ctx.sampleRate * analyser.fftSize)];
                return channel ? at(880) - at(440) : at(440) - at(880);
            }));
        })).toBeGreaterThan(12);
        await expect.poll(() => page.evaluate(() => window.vrClub.vjDirector.realOnsetCount), { timeout: 45000 }).toBeGreaterThan(6);
        const driven = await page.evaluate(() => {
            const club = window.vrClub;
            return { kind: club._audioKind, title: club.nowPlayingLabel, room: club.multiplayer.currentRoom,
                beat: club._crowdMusic(club.getAudioData()).beatPresent, show: club.showDirector.isDriving(),
                dancers: club.npcAvatars.filter(npc => npc.dance && npc.root.isEnabled() && npc.dance.state.move).length,
                sourceBlocked: club.guardHostControl('music'), safe: club.photosensitiveSafeMode };
        });
        expect(driven.kind).toBe('network');
        expect(driven.title).toBe(event.title);
        expect(driven.room).toBe('private-live-test-overflow-2');
        expect(driven.beat).toBe(true);
        expect(driven.show).toBe(true);
        expect(driven.dancers).toBeGreaterThanOrEqual(4);
        expect(driven.sourceBlocked).toBe(false);
        expect(driven.safe).toBe(true);
        expect(bridge.replies.every(reply => ['musicPub', 'musicRx'].includes(reply.slot))).toBe(true);

        await publisher.locator('#stop').click();
        await expect.poll(() => page.evaluate(() => !!window.vrClub.multiplayer._eventAudio)).toBe(false);
        expect(await publisher.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
        expect(await page.evaluate(() => ({ event: window.vrClub.multiplayer.hasLiveEvent, default: window.vrClub.musicLibrary.isDefaultPlaying() })))
            .toEqual({ event: true, default: false });
        expect(bridge.failures).toEqual([]);
        expect(failures).toEqual([]);
    } finally {
        await page.evaluate(() => { clearInterval(window.__eventTicker); window.vrClub?.multiplayer?.disconnect(); });
        await bridge.dispose();
        await publisher.evaluate(() => { window.__inputSource?.stop(); return window.__inputContext?.close(); });
        await publisher.close();
    }
});

test('revoked broadcaster invitations stop capture and never claim a connected publication', async ({ page }) => {
    await syntheticInput(page);
    await page.routeWebSocket(`${relay}/live/**`, socket => {
        socket.onMessage(() => socket.close({ code: 4003, reason: 'Invitation revoked' }));
    });
    await page.goto(`/broadcast/?event=${id}&server=${encodeURIComponent(relay)}#${publisherToken}`);
    await page.locator('#start').click();
    await expect(page.locator('#status')).toContainText('Invitation revoked');
    await expect(page.locator('#start')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
    await page.evaluate(() => { window.__inputSource.stop(); return window.__inputContext.close(); });
});

test('input discovery cannot overlap broadcasting and releases its temporary capture', async ({ page }) => {
    await syntheticInput(page);
    await page.goto(`/broadcast/?event=${id}&server=${encodeURIComponent(relay)}#${publisherToken}`);
    await page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
            configurable: true,
            value: constraints => new Promise(resolve => {
                window.__finishDiscovery = () => resolve(capture(constraints));
            })
        });
    });
    await page.locator('#discover').click();
    await expect(page.locator('#start')).toBeDisabled();
    await page.evaluate(() => window.__finishDiscovery());
    await expect(page.locator('#start')).toBeEnabled();
    expect(await page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
    await page.evaluate(() => { window.__inputSource.stop(); return window.__inputContext.close(); });
});

test('standalone sound check works without an invitation and never connects to a relay', async ({ page }) => {
    await syntheticInput(page);
    const sockets = [];
    page.on('websocket', socket => sockets.push(socket.url()));
    await page.goto('/broadcast/?venue=gashouder');
    await expect(page.locator('#status')).toContainText('Only you');
    await expect(page.locator('#openClub')).toHaveAttribute('href', /[?&]venue=gashouder/);
    await expect(page.locator('#openClub')).toHaveAttribute('href', /[?&]liveInput=1/);
    await page.getByRole('button', { name: 'Test my input' }).click();
    await expect(page.locator('#status')).toContainText('not broadcast');
    await expect(page.locator('#leftValue')).not.toHaveText('Silent');
    expect(sockets).toEqual([]);
    await page.evaluate(() => {
        document.getElementById('clipping').textContent = 'Input clipping: lower your mixer or interface output.';
        document.getElementById('clipping').dataset.error = 'true';
    });
    await page.locator('#stop').click();
    await expect(page.locator('#clipping')).toHaveText('Keep peaks below clipping.');
    await expect(page.locator('#clipping')).toHaveAttribute('data-error', 'false');
    await expect(page.locator('#leftValue')).toHaveText('Silent');
    await expect(page.locator('#discover')).toBeEnabled();
    await expect(page.locator('#input')).toBeEnabled();
    expect(await page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
    await page.evaluate(() => { window.__inputSource.stop(); return window.__inputContext.close(); });
});

test('an invalid broadcaster invitation disables unavailable input actions without requesting permission', async ({ page }) => {
    await syntheticInput(page);
    await page.goto('/broadcast/?event=invalid');
    await expect(page.locator('#status')).toHaveAttribute('data-error', 'true');
    for (const id of ['discover', 'input', 'start', 'stop']) await expect(page.locator(`#${id}`)).toBeDisabled();
    expect(await page.evaluate(() => window.__captureRequests)).toEqual([]);
});

test('an ended broadcaster event releases input and leaves no apparently usable capture controls', async ({ page }) => {
    await syntheticInput(page);
    await page.routeWebSocket(`${relay}/live/**`, socket => {
        socket.onMessage(raw => {
            if (JSON.parse(String(raw)).type === 'event-auth') {
                socket.send(JSON.stringify({ type: 'live-welcome', id: 'publisher', role: 'publisher',
                    event: { ...event, ended: true } }));
            }
        });
    });
    await page.goto(`/broadcast/?event=${id}&server=${encodeURIComponent(relay)}#${publisherToken}`);
    await page.locator('#start').click();
    await expect(page.locator('#status')).toContainText('event has ended');
    for (const id of ['discover', 'input', 'start', 'stop']) await expect(page.locator(`#${id}`)).toBeDisabled();
    expect(await page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
    await page.evaluate(() => { window.__inputSource.stop(); return window.__inputContext.close(); });
});

test('overflow displays the event performer without social membership and restores its resident DJ on loss', async ({ page, baseURL }) => {
    const relay = baseURL.replace(/^http/, 'ws');
    let mediaSocket, performer = null;
    const appearanceErrors = [];
    page.on('console', message => {
        if (message.type() === 'error') appearanceErrors.push(message.text());
    });
    const uploaded = uploadedAvatarFixture();
    const uploadedModel = { hash: createHash('sha256').update(uploaded).digest('hex'), bytes: uploaded.length, event: id,
        appearance: { v: 1, outfit: 'casual', top: '#b94466', bottom: '#24344a', glasses: 'round', hat: 'none' } };
    let downloads = 0;
    await page.route(`**/live/${id}/avatar?**`, async route => {
        downloads++;
        expect(route.request().headers().authorization).toBe(`Bearer ${listenerToken}`);
        await route.fulfill({ contentType: 'model/gltf-binary', body: uploaded });
    });
    await page.addInitScript(relay => localStorage.setItem('vrclub.networkServerUrl', relay), relay);
    await page.routeWebSocket(`${relay}/?*`, socket => {
        socket.send(JSON.stringify({ type: 'welcome', id: 'audience', pid: '1'.repeat(16), hostId: 'audience', peers: [],
            room: 'private-live-overflow', capacity: 32, mediaTransport: 'sfu', liveEvents: true, serverTime: Date.now(),
            liveEvent: { ...event, live: true, roomIndex: 1, canManage: false, listenerToken, uploadedAvatars: true } }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', time: message.time, serverTime: Date.now() }));
        });
    });
    await page.routeWebSocket(`${relay}/live/**`, socket => {
        mediaSocket = socket;
        socket.onMessage(raw => {
            if (JSON.parse(String(raw)).type === 'event-auth') socket.send(JSON.stringify({
                type: 'live-welcome', id: 'listener', role: 'listener', event: { ...event, live: true }
            }));
        });
    });
    const timer = setInterval(() => {
        if (mediaSocket && performer) mediaSocket.send(JSON.stringify({ type: 'event-performer', performer, ttlMs: 3000 }));
    }, 100);
    try {
        await page.goto(`/?event=${id}&venue=gashouder`);
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180000 });
        const desk = await page.evaluate(() => {
            const club = window.vrClub;
            club.engine.stopRenderLoop();
            club.engine.getDeltaTime = () => 1000 / 60;
            window.__eventTicker = setInterval(() => { club.updateAnimations(); club.scene.animate(); }, 1000 / 60);
            return club._djDesk();
        });
        await expect.poll(() => page.evaluate(() => window.vrClub._djRig?.root?.isEnabled()), { timeout: 60000 }).toBe(true);
        performer = { id: 'event-dj', pid: '2'.repeat(16), name: 'Live DJ', avatar: 'm1', appearance: null,
            state: { x: desk.cx, y: desk.groundY + 1.7, z: desk.near - 0.18, floorY: desk.groundY, eh: 1.7, rotY: 0,
                hands: { left: { x: -0.22, y: -0.3, z: 0.3, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 } } } };
        await expect.poll(() => page.evaluate(() => !!window.vrClub.avatarManager.remotes.get('event-dj')?.person), { timeout: 60000 }).toBe(true);
        const rendered = await page.evaluate(() => {
            const club = window.vrClub, mp = club.multiplayer, peer = club.avatarManager.remotes.get('event-dj');
            return { avatar: peer.avatarId, x: peer.root.position.x, y: peer.root.position.y, z: peer.root.position.z,
                trackedLeft: !!peer.hands.left, arms: !!peer.person.arms, enabled: peer.root.isEnabled(),
                meshes: peer.person.meshes.filter(mesh => mesh.isEnabled()).length, collider: peer.body.checkCollisions,
                people: mp.people().length, peers: mp.client.peerCount, resident: club._djRig.root.isEnabled() };
        });
        expect(rendered.avatar).toBe('m1');
        expect(rendered.x).toBeCloseTo(performer.state.x);
        expect(rendered.y).toBeCloseTo(desk.groundY);
        expect(rendered.z).toBeCloseTo(performer.state.z);
        expect(rendered.trackedLeft && rendered.arms && rendered.enabled).toBe(true);
        expect(rendered.meshes).toBeGreaterThan(0);
        expect(rendered.collider).toBe(false);
        expect(rendered.people).toBe(0);
        expect(rendered.peers).toBe(0);
        expect(rendered.resident).toBe(false);
        performer.uploadedAvatar = uploadedModel;
        await expect.poll(() => page.evaluate(() => {
            const peer = window.vrClub.avatarManager.remotes.get('event-dj');
            return peer?.loadErrorShown ? 'failed' : !!peer?.person?.rig?.ok;
        }), { timeout: 90000, message: `Event uploaded-avatar rendering: ${appearanceErrors.join('; ')}` }).toBe(true);
        expect(await page.evaluate(() => {
            const peer = window.vrClub.avatarManager.remotes.get('event-dj');
            return { appearance: peer.uploadedAvatar.appearance, event: peer.uploadedAvatar.event,
                hand: !!peer.person.pose.left, social: window.vrClub.multiplayer.people().length,
                collider: peer.body.checkCollisions };
        })).toEqual({ appearance: uploadedModel.appearance, event: id, hand: true, social: 0, collider: false });
        expect(downloads).toBe(1);
        performer.uploadedAvatar = null;
        await expect.poll(() => page.evaluate(() => {
            const peer = window.vrClub.avatarManager.remotes.get('event-dj');
            return !!peer?.person && !peer.person.rig && peer.uploadedAvatar === null;
        }), { timeout: 60000 }).toBe(true);
        await page.evaluate(() => window.vrClub.setPeopleVisible('dj', false));
        await expect.poll(() => page.evaluate(() => window.vrClub.avatarManager.remotes.get('event-dj').root.isEnabled())).toBe(false);
        await page.evaluate(() => window.vrClub.setPeopleVisible('dj', true));
        await expect.poll(() => page.evaluate(() => window.vrClub.avatarManager.remotes.get('event-dj').root.isEnabled())).toBe(true);
        performer = null;
        await expect.poll(() => page.evaluate(() => window.vrClub.avatarManager.remotes.has('event-dj'))).toBe(false);
        expect(await page.evaluate(() => window.vrClub._djRig.root.isEnabled())).toBe(true);
        expect(await page.evaluate(() => window.vrClub.multiplayer.hasLiveEvent)).toBe(true);
    } finally {
        clearInterval(timer);
        await page.evaluate(() => { clearInterval(window.__eventTicker); window.vrClub?.multiplayer?.disconnect(); });
    }
});

test('Online live event controls work independently of room invitations', async ({ page }) => {
    const requests = [];
    await page.addInitScript(() => {
        window.__copiedLinks = [];
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async text => { window.__copiedLinks.push(text); } }
        });
    });
    await page.routeWebSocket(`${relay}/?*`, socket => {
        socket.send(JSON.stringify({ type: 'welcome', id: 'owner', pid: '2'.repeat(16), hostId: 'owner', avatar: 'f1',
            peers: [], room: 'private-live-controls', capacity: 32, mediaTransport: 'sfu',
            liveEvents: true, serverTime: Date.now() }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type === 'event') {
                requests.push(message.action);
                const liveEvent = { ...event, title: message.title, ended: message.action === 'end',
                    canManage: true, roomIndex: 1, listenerToken };
                socket.send(JSON.stringify({ type: 'event-state', event: liveEvent }));
                socket.send(JSON.stringify({ type: 'event-result', request: message.request, event: liveEvent, publisherToken }));
            } else if (message.type === 'ping') {
                socket.send(JSON.stringify({ type: 'pong', time: message.time, serverTime: Date.now() }));
            }
        });
    });
    await page.goto('/?venue=gashouder');
    await page.locator('#enterClubBtn').click();
    await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180000 });
    await page.evaluate(serverUrl => {
        window.vrClub.multiplayer.acceptOnlineSafety();
        window.vrClub.multiplayer.connect({ serverUrl, room: 'private-live-controls', name: 'Host' });
    }, relay);
    await page.locator('#networkToggle').click();
    await expect(page.locator('#networkLiveCreate')).toBeVisible();
    await page.locator('#networkLiveTitle').fill('Test DJ set');
    await page.locator('#networkLiveCreate').click();
    await expect(page.locator('#networkLiveStatus')).toContainText('Test DJ set - Waiting for the DJ');
    await expect(page.locator('#networkLiveCreate')).toBeHidden();
    await expect(page.locator('#networkLiveDJ')).toBeVisible();
    expect(requests).toEqual(['create']);

    await page.locator('#networkLiveInvite').click();
    await page.locator('#networkLiveDJ').click();
    const links = await page.evaluate(() => window.__copiedLinks);
    expect(new URL(links[0]).searchParams.get('event')).toBe(id);
    expect(new URL(links[1]).hash).toBe(`#${publisherToken}`);

    await page.locator('#networkInviteBtn').click();
    await page.locator('#networkInviteBtn').click();
    await page.locator('#networkLiveRotate').click();
    expect(requests).toEqual(['create']);
    await page.locator('#networkLiveRotate').click();
    await expect.poll(() => requests).toEqual(['create', 'rotate']);
    await page.locator('#networkLiveEnd').click();
    expect(requests).toEqual(['create', 'rotate']);
    await page.locator('#networkLiveEnd').click();
    await expect.poll(() => requests).toEqual(['create', 'rotate', 'end']);
});

for (const venue of ['nocturne', 'gashouder']) test(`guided mixer setup in ${venue} tests privately and publishes only after Go live`, async ({ page, context, baseURL }) => {
    const relay = baseURL.replace(/^http/, 'ws');
    const unusedListener = await context.newPage();
    const bridge = await mediaBridge(page, unusedListener, relay);
    await syntheticInput(page);
    await page.addInitScript(relay => localStorage.setItem('vrclub.networkServerUrl', relay), relay);
    const roomRequests = [], showFrames = [], poses = [];
    const avatarRequests = [];
    await page.route(`**/live/${id}/avatar`, async route => {
        const request = route.request();
        avatarRequests.push(request.method());
        expect(request.headers().authorization).toBe(`Bearer ${listenerToken}`);
        await route.fulfill({ json: request.method() === 'DELETE' ? { model: null } : { model: { hash: 'a'.repeat(64) } } });
    });
    await page.routeWebSocket(`${relay}/?*`, socket => {
        roomRequests.push(true);
        socket.send(JSON.stringify({ type: 'welcome', id: 'owner', pid: '2'.repeat(16), hostId: 'owner', avatar: 'f1',
            peers: [{ id: 'guest', pid: '3'.repeat(16), name: 'Guest', avatar: 'f1' }],
            room: 'private-guided-live-test', capacity: 32, mediaTransport: 'sfu', liveEvents: true, serverTime: Date.now() }));
        socket.onMessage(raw => {
            const message = JSON.parse(String(raw));
            if (message.type === 'show') showFrames.push(message);
            if (message.type === 'state') poses.push(message.state);
            if (message.type === 'event') {
                const liveEvent = { ...event, canManage: true, roomIndex: 1, listenerToken, uploadedAvatars: true };
                socket.send(JSON.stringify({ type: 'event-state', event: liveEvent }));
                socket.send(JSON.stringify({ type: 'event-result', request: message.request, event: liveEvent, publisherToken }));
            } else if (message.type === 'ping') {
                socket.send(JSON.stringify({ type: 'pong', time: message.time, serverTime: Date.now() }));
            }
        });
    });
    try {
        await page.goto(`/?liveInput=1&venue=${venue}`);
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180000 });
        await page.evaluate(() => {
            const club = window.vrClub;
            club.engine.stopRenderLoop();
            club.engine.getDeltaTime = () => 1000 / 60;
            window.__eventTicker = setInterval(() => { club.updateAnimations(); club.scene.animate(); }, 1000 / 60);
            window.__inputOnsets = club.vjDirector.realOnsetCount;
        });
        await expect(page.locator('#audioSourceLive')).toBeVisible();
        await page.locator('#liveInputPerformDJ').click();
        await page.locator('#liveInputPerformDJ').click();
        expect(await page.evaluate(() => window.vrClub.performingAsDJ)).toBeFalsy();
        await page.locator('#liveInputTest').click();
        await expect(page.locator('#liveInputStatus')).toContainText('Only you');
        await expect(page.locator('#audioTransportSection')).toBeHidden();
        await expect.poll(() => page.locator('#liveInputLeft').evaluate(node => node.value)).toBeGreaterThan(0.01);
        await expect.poll(() => page.evaluate(() => window.vrClub.vjDirector.realOnsetCount - window.__inputOnsets), { timeout: 45000 }).toBeGreaterThan(6);
        expect(roomRequests).toEqual([]);
        expect(bridge.replies).toEqual([]);
        expect(await page.evaluate(() => ({ monitor: window.vrClub.liveInput.remote.monitor.gain.value,
            publishing: !!window.vrClub.liveInput.publisher, following: window.vrClub.multiplayer.connected })))
            .toEqual({ monitor: 0, publishing: false, following: false });
        expect(await page.evaluate(() => window.vrClub.performingAsDJ)).toBe(true);
        await page.locator('#liveInputPerformDJ').click();
        expect(await page.evaluate(() => window.vrClub.performingAsDJ)).toBe(false);
        await page.locator('#liveInputPerformDJ').click();
        expect(await page.evaluate(() => window.vrClub.performingAsDJ)).toBe(true);
        await page.locator('#liveInputMonitor').click();
        await expect(page.locator('#liveInputMonitor')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#liveInputMonitor').click();
        await page.evaluate(() => window.vrClub.moveCameraToPreset('danceFloor'));
        await page.locator('#liveInputGo').click();
        await expect(page.locator('#networkSafetyGate')).toBeVisible();
        expect(roomRequests).toEqual([]);
        await page.locator('#networkSafetyContinue').click();
        await expect(page.locator('#audioSourceLive')).toBeVisible();
        await expect(page.locator('#liveInputGo')).toBeEnabled();
        expect(roomRequests).toEqual([]);
        expect(await page.evaluate(() => window.__captureRequests.length)).toBe(1);
        await page.locator('#liveInputGo').click();
        await expect(page.locator('#liveInputStatus')).toContainText('Live - guests', { timeout: 45000 });
        const view = await page.evaluate(() => {
            const club = window.vrClub;
            const direction = club.camera.getDirection(BABYLON.Axis.Z);
            return { x: club.camera.position.x, y: club.camera.position.y, z: club.camera.position.z,
                forwardZ: direction.z, level: club._walkLevel, performing: club.performingAsDJ,
                pose: club._selfDJPose && { x: club._selfDJPose.x, z: club._selfDJPose.z, groundY: club._selfDJPose.groundY } };
        });
        if (venue === 'gashouder') {
            expect(view.x).toBeCloseTo(view.pose.x);
            expect(view.y).toBeCloseTo(view.pose.groundY + 1.7);
            expect(view.z).toBeCloseTo(view.pose.z);
            expect(view.level).toBeCloseTo(1.8);
            await expect.poll(() => page.evaluate(() => {
                const club = window.vrClub, pose = club._selfDJPose;
                const pos = club.camera.globalPosition || club.camera.position;
                return Math.hypot(pos.x - pose.x, pos.y - pose.eyeY, pos.z - pose.z);
            })).toBeLessThan(0.34);
            await expect.poll(() => page.evaluate(() => {
                const double = window.vrClub._mirrorDouble;
                return double?.head ? double.headWanted : null;
            }), { timeout: 60000 }).toBe(false);
        } else {
            expect(view.x).toBeCloseTo(0);
            expect(view.y).toBeCloseTo(2.2);
            expect(view.z).toBeCloseTo(-19.4);
            expect(view.level).toBe(0.5);
        }
        expect(view.forwardZ).toBeGreaterThan(0.9);
        expect(view.performing).toBe(true);
        await expect(page.locator('#liveInputInvite')).toBeEnabled();
        expect(roomRequests).toHaveLength(1);
        expect(bridge.replies.some(reply => reply.slot === 'musicPub' && reply.action === 'publish')).toBe(true);
        expect(bridge.replies.every(reply => reply.slot !== 'musicRx')).toBe(true);
        expect(await page.evaluate(() => window.__captureRequests.length)).toBe(1);
        await expect.poll(() => showFrames.some(frame => frame.dj === false)).toBe(true);
        await expect.poll(() => page.evaluate(() => {
            const club = window.vrClub;
            return !!club._mirrorDouble?.meshes.length && club._mirrorDouble.meshes.every(mesh => mesh.layerMask === 0);
        })).toBe(true);
        await expect.poll(() => poses.some(state => state?.hands?.left && state?.hands?.right)).toBe(true);
        await page.locator('#liveInputViewBooth').click();
        await expect(page.locator('#audioMenu')).toHaveClass(/hidden/);
        await page.locator('#audioToggle').click();
        await expect(page.locator('#liveInputInvite')).toBeEnabled();
        await page.locator('#liveInputPause').click();
        await expect(page.locator('#liveInputStatus')).toContainText('Only you');
        expect(await page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'live'))).toBe(true);
        await page.locator('#liveInputStop').click();
        expect(await page.evaluate(() => window.__capturedStream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
        expect(await page.evaluate(() => window.vrClub.performingAsDJ)).toBe(false);
        await expect.poll(() => showFrames.some(frame => frame.dj === true)).toBe(true);
        await expect.poll(() => page.evaluate(() =>
            window.vrClub._mirrorDouble?.meshes.some(mesh => mesh.layerMask !== 0))).toBe(true);
        if (venue === 'gashouder') {
            await expect(page.locator('#liveInputShareAvatar')).toBeDisabled();
            await page.locator('#customAvatarGlbInput').setInputFiles({
                name: 'event-performer.glb', mimeType: 'model/gltf-binary', buffer: uploadedAvatarFixture()
            });
            await expect(page.locator('#liveInputShareAvatar')).toBeEnabled({ timeout: 60000 });
            expect(avatarRequests).toEqual([]);
            await page.locator('#liveInputShareAvatar').check();
            await expect(page.locator('#liveInputShareAvatarStatus')).toContainText('They may retain a copy.');
            expect(avatarRequests).toEqual(['PUT']);
            expect(await page.evaluate(() => window.vrClub.customAvatarSharingStatus().enabled)).toBe(false);
            await page.locator('#liveInputShareAvatar').uncheck();
            await expect(page.locator('#liveInputShareAvatarStatus')).toContainText('not shared');
            expect(avatarRequests).toEqual(['PUT', 'DELETE']);
        }
        expect(bridge.failures).toEqual([]);
    } finally {
        await page.evaluate(() => {
            clearInterval(window.__eventTicker);
            window.vrClub?.liveInput?.stop();
            window.vrClub?.multiplayer?.disconnect();
        });

        await bridge.dispose();
        await page.evaluate(() => { window.__inputSource?.stop(); return window.__inputContext?.close(); });
        await unusedListener.close();
    }
});

test('a custom avatar is saved locally, survives reload and can be removed', async ({ page }) => {
    test.setTimeout(900_000);
    const enter = async () => {
        await page.locator('#enterClubBtn').click();
        await page.waitForFunction(() => window.vrClub?.ready, null, { timeout: 180000 });
    };
    await page.goto('/?liveInput=1');
    await enter();
    const avatar = process.env.VRCLUB_TEST_PERSONAL_AVATAR ||
        path.join(process.cwd(), 'js', 'models', 'avatars', 'club-dancer-female.glb');
    await page.locator('#customAvatarGlbInput').setInputFiles(avatar);
    await expect.poll(() => page.evaluate(() => window.vrClub.getCustomAvatarName()), { timeout: 60000 })
        .toBe(path.basename(avatar));
    await expect.poll(() => page.evaluate(() => window.vrClub._customAvatarPersisted), { timeout: 60000 }).toBe(true);
    await expect(page.locator('#customAvatarStatus')).toContainText('Select it and use Edit my character for fitted clothing');
    await expect(page.locator('#customAvatarStatus')).toContainText('The face stays original');
    await expect.poll(() => page.evaluate(() => {
        const club = window.vrClub;
        const sources = club._customAvatarContainer.materials.filter(mat => mat.albedoTexture);
        return sources.length === 0 || (sources.every(mat => mat.albedoTexture.isReady()) &&
            club._localRig.meshes.some(mesh => sources.includes(mesh.material)));
    }), { timeout: 60000 }).toBe(true);
    const mirrorHead = await page.evaluate(() => {
        const club = window.vrClub, rig = club._localRig, tex = club.restroomMirrorTexture;
        if (rig.headMeshes.length) return null;
        const head = rig.entry.skeletons.flatMap(s => s.bones).find(b => b.getTransformNode() === rig.bone.Head);
        const scale = () => {
            const m = head.getAbsoluteTransform().m;
            return Math.hypot(m[0], m[1], m[2]);
        };
        rig.setHeadVisible(false);
        club._syncRestroomMirrorRenderList();
        const own = scale();
        tex.onBeforeRenderObservable.notifyObservers(tex);
        const reflection = scale();
        tex.onAfterRenderObservable.notifyObservers(tex);
        return { own, reflection, after: scale() };
    });
    if (mirrorHead) {
        expect(mirrorHead.reflection).toBeGreaterThan(mirrorHead.own * 1000);
        expect(mirrorHead.after).toBeLessThan(mirrorHead.reflection / 1000);
    }
    await page.evaluate(() => window.vrClub.setLocalCharacter('m9'));
    expect(await page.evaluate(() => window.vrClub.isCustomAvatarSelected())).toBe(false);
    await expect(page.locator('#customAvatarStatus')).toContainText('Saved');
    await page.evaluate(() => document.getElementById('toggleCustomAvatarBtn').click());
    expect(await page.evaluate(() => window.vrClub.isCustomAvatarSelected())).toBe(true);
    expect(await page.evaluate(() => window.vrClub._vrQuickMenuPageDefinitions('body')
        .some(button => button.action === 'customAvatar'))).toBe(true);
    await page.evaluate(() => document.getElementById('toggleCustomAvatarBtn').click());
    expect(await page.evaluate(() => window.vrClub.isCustomAvatarSelected())).toBe(false);
    await page.reload();
    await enter();
    await expect.poll(() => page.evaluate(() => window.vrClub.getCustomAvatarName()), { timeout: 60000 })
        .toBe(path.basename(avatar));
    expect(await page.evaluate(() => window.vrClub.isCustomAvatarSelected())).toBe(false);
    await page.evaluate(() => document.getElementById('toggleCustomAvatarBtn').click());
    expect(await page.evaluate(() => window.vrClub.isCustomAvatarSelected())).toBe(true);
    const failed = await page.evaluate(async () => {
        const club = window.vrClub, cache = club._customAvatarCache(), run = cache._run;
        cache._run = (mode, work) => mode === 'readwrite'
            ? Promise.reject(new Error('simulated storage failure')) : run.call(cache, mode, work);
        try {
            const data = await window.ModelLoader.inflate(
                await (await fetch('./js/models/avatars/club-dancer-male.glb')).arrayBuffer());
            return await club.loadCustomAvatarGlb(data, 'unsaved.glb');
        } finally { cache._run = run; }
    });
    expect(failed.persisted).toBe(false);
    await page.reload();
    await enter();
    await expect.poll(() => page.evaluate(() => window.vrClub.getCustomAvatarName()), { timeout: 60000 })
        .toBe(path.basename(avatar));
    await page.evaluate(() => window.vrClub.chooseDJ('personal'));
    expect(await page.evaluate(() => {
        const club = window.vrClub;
        const sources = club._customAvatarContainer.materials.filter(mat => mat.albedoTexture);
        return sources.length === 0 || club._djRig.meshes.some(mesh => sources.includes(mesh.material));
    })).toBe(true);
    expect(await page.evaluate(() => ({
        dj: window.vrClub._djId,
        mode: window.vrClub._djRig?.rigMode,
        count: window.vrClub.npcAvatars.filter(npc => npc.name === 'djPerformer').length,
        options: window.vrClub._vrQuickMenuPageDefinitions('dj').map(button => button.dj)
    }))).toEqual({ dj: 'personal', mode: 'full', count: 1, options: ['male', 'female', 'personal', undefined, undefined] });
    await expect(page.evaluate(() => window.vrClub.clearCustomAvatarGlb())).rejects.toThrow(/another resident DJ/);
    await page.reload();
    await enter();
    await expect.poll(() => page.evaluate(() => window.vrClub._djId), { timeout: 60000 }).toBe('personal');
    await page.evaluate(() => window.vrClub.chooseDJ('male'));
    await page.evaluate(() => window.vrClub.clearCustomAvatarGlb());
    await page.reload();
    await enter();
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.vrClub.getCustomAvatarName())).toBeNull();
});
