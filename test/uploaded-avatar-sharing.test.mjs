import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';

function fixture(fetch) {
    const store = new Map(), errors = [], events = [];
    const context = vm.createContext({
        URL, AbortController, CustomEvent: class { constructor(type) { this.type = type; } },
        setTimeout, clearTimeout, console, fetch, crypto: webcrypto, Uint8Array, ArrayBuffer,
        localStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) }
    });
    context.window = { dispatchEvent: event => events.push(event.type), CustomAvatarAppearance: { key: JSON.stringify } };
    vm.runInContext(readFileSync(new URL('../js/uploadedAvatarSharing.js', import.meta.url), 'utf8'), context);
    const appearance = { v: 1, outfit: 'casual', top: '#536781', bottom: '#292e38', glasses: 'none', hat: 'none' };
    const club = { _customAvatarBytes: new Uint8Array([1, 2, 3]).buffer,
        isCustomAvatarSelected: () => true, getCustomAvatarAppearance: () => appearance,
        showErrorMessage: message => errors.push(message) };
    const sharing = new context.window.UploadedAvatarSharing(club);
    const client = { status: 'connected', serverUrl: 'wss://relay.example', room: 'private-test',
        avatarAssetToken: 'private-membership-token', uploadedAvatarsSupported: true };
    return { sharing, club, client, errors, events, appearance, context };
}

test('sharing changes survive storage errors in-session and non-JSON relay errors remain actionable', async () => {
    const f = fixture(async () => new Response('Unavailable', { status: 503 }));
    f.context.localStorage.setItem = () => { throw new Error('Storage unavailable'); };
    f.sharing.setEnabled(true);
    await f.sharing._queue;
    assert.equal(f.sharing.enabled, true);
    assert.match(f.errors.at(-1), /only to this session/);
    f.sharing._publishedHash = 'a'.repeat(64);
    f.sharing.client = f.client;
    f.sharing.setEnabled(false);
    await f.sharing._queue;
    assert.equal(f.sharing.enabled, false, 'failed persistence must not prevent withdrawing consent');
    assert.match(f.errors.at(-1), /503/);
    await assert.rejects(f.sharing.request(f.client, 'GET'), /Avatar sharing failed \(503\)/);
    f.sharing.dispose();
});

test('sharing is opt-in, sends membership only as authorization, and coalesces wardrobe updates without another upload', async () => {
    const calls = [];
    const f = fixture(async (url, init) => {
        calls.push({ url, ...init });
        return Response.json({ model: { hash: 'a'.repeat(64) } });
    });
    f.sharing.connect(f.client);
    await f.sharing._queue;
    assert.equal(calls.length, 0);
    f.sharing.setEnabled(true);
    await f.sharing._queue;
    assert.equal(calls[0].method, 'PUT');
    assert.equal(new URL(calls[0].url).searchParams.get('room'), 'private-test');
    assert.equal(calls[0].headers.Authorization, 'Bearer private-membership-token');
    assert.ok(!String(calls[0].url).includes('private-membership-token'));
    f.sharing._mutationAt = 0;
    f.appearance.top = '#abcdef';
    f.sharing.sync(); f.appearance.outfit = 'smart';
    await f.sharing.sync();
    assert.deepEqual(calls.map(call => call.method), ['PUT', 'POST']);
    assert.equal(JSON.parse(calls[1].body).outfit, 'smart');
    f.sharing._mutationAt = 0;
    f.sharing.setEnabled(false);
    await f.sharing._queue;
    assert.equal(calls.at(-1).method, 'DELETE');
    assert.equal(f.sharing._publishedHash, null);
    assert.equal(f.errors.length, 0);
});

test('turning sharing off during upload queues removal rather than leaving the model published', async () => {
    let release;
    const uploaded = new Promise(resolve => { release = resolve; });
    const calls = [];
    const f = fixture(async (url, init) => {
        calls.push(init.method);
        if (init.method === 'PUT') await uploaded;
        return Response.json({ model: { hash: 'b'.repeat(64) } });
    });
    f.sharing.connect(f.client); f.sharing.setEnabled(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['PUT']);
    f.sharing.setEnabled(false);
    f.sharing._mutationAt = 0;
    release();
    await f.sharing._queue;
    assert.deepEqual(calls, ['PUT', 'DELETE']);
});

test('event consent is separate, scoped to one event and uses private event authorization for upload and download', async () => {
    const data = new Uint8Array([11, 12, 13]);
    const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', data)).toString('hex');
    const calls = [];
    const f = fixture(async (url, init) => {
        calls.push({ url: String(url), ...init });
        return init.method === 'GET' ? new Response(data) : Response.json({ model: { hash: digest } });
    });
    const id = '12345678-1234-4123-8123-123456789abc';
    f.club.multiplayer = { liveEvent: { id, canManage: true, uploadedAvatars: true, listenerToken: 'c'.repeat(64) } };
    f.sharing.connect(f.client);
    await f.sharing._eventQueue;
    assert.equal(calls.length, 0);
    await f.sharing.setEventEnabled(true);
    assert.equal(f.sharing.enabled, false, 'event consent must not enable ordinary room sharing');
    assert.equal(calls[0].method, 'PUT');
    assert.equal(new URL(calls[0].url).pathname, `/live/${id}/avatar`);
    assert.equal(calls[0].headers.Authorization, `Bearer ${'c'.repeat(64)}`);
    assert.equal(calls[0].url.includes('c'.repeat(64)), false);
    assert.equal(calls[0].credentials, 'omit');
    f.sharing._eventMutationAt = 0;
    f.appearance.hat = 'beanie';
    await f.sharing.syncEvent();
    assert.equal(calls[1].method, 'POST', 'wardrobe changes reuse the validated GLB');
    assert.deepEqual(new Uint8Array(await f.sharing.download('dj', { event: id, hash: digest, bytes: 3 })), data);
    assert.equal(new URL(calls[2].url).searchParams.has('room'), false);
    await assert.rejects(f.sharing.download('dj', { event: 'another-event', hash: digest, bytes: 3 }), /relay or event/);
    await f.sharing.setEventEnabled(false);
    assert.equal(calls.at(-1).method, 'DELETE');
    f.sharing.setEnabled(true);
    await f.sharing._queue;
    assert.equal(new URL(calls.at(-1).url).pathname, '/avatars');
    assert.equal(f.sharing.eventEnabled, false, 'room consent must not enable event sharing');
    f.club.multiplayer.liveEvent = { ...f.club.multiplayer.liveEvent, id: '22345678-1234-4123-8123-123456789abc' };
    const count = calls.length;
    await f.sharing.syncEvent();
    assert.equal(f.sharing.eventEnabled, false);
    assert.equal(calls.length, count, 'a later event requires fresh consent');
    f.sharing.dispose();
});

test('withdrawing event consent while uploading queues deletion and ending the event clears consent', async () => {
    let started, release;
    const writing = new Promise(resolve => { started = resolve; });
    const blocked = new Promise(resolve => { release = resolve; });
    const calls = [];
    const f = fixture(async (url, init) => {
        calls.push(init.method);
        if (init.method === 'PUT') { started(); await blocked; }
        return Response.json({ model: { hash: 'd'.repeat(64) } });
    });
    f.club.multiplayer = { liveEvent: { id: '12345678-1234-4123-8123-123456789abc',
        canManage: true, uploadedAvatars: true, listenerToken: 'e'.repeat(64) } };
    f.sharing.connect(f.client);
    await f.sharing._eventQueue;
    const upload = f.sharing.setEventEnabled(true);
    await writing;
    const withdrawal = f.sharing.setEventEnabled(false);
    release();
    await Promise.all([upload, withdrawal]);
    assert.deepEqual(calls, ['PUT', 'DELETE']);
    assert.equal(f.sharing._eventHash, null);
    f.club.multiplayer.liveEvent = null;
    await f.sharing.syncEvent();
    assert.equal(f.sharing.eventEnabled, false);
    f.sharing.dispose();
});

test('withdrawing event consent still deletes after an upload response is lost', async () => {
    const calls = [];
    const f = fixture(async (url, init) => {
        calls.push(init.method);
        if (init.method === 'PUT') throw new Error('The upload acknowledgement was lost.');
        return Response.json({ model: null });
    });
    f.club.multiplayer = { liveEvent: { id: '12345678-1234-4123-8123-123456789abc',
        canManage: true, uploadedAvatars: true, listenerToken: 'e'.repeat(64) } };
    f.sharing.connect(f.client);
    await f.sharing._eventQueue;
    await f.sharing.setEventEnabled(true);
    assert.match(f.errors.at(-1), /acknowledgement was lost/);
    assert.equal(f.sharing._eventHash, null);
    await f.sharing.setEventEnabled(false);
    assert.deepEqual(calls, ['PUT', 'DELETE']);
    f.sharing.dispose();
});

test('unsupported relays report failure, disconnect clears publication, and downloads enforce size and integrity', async () => {
    const data = new Uint8Array([11, 12, 13]);
    let response = () => new Response(data);
    const f = fixture(async () => response());
    f.client.uploadedAvatarsSupported = false;
    f.sharing.connect(f.client); f.sharing.setEnabled(true);
    await f.sharing._queue;
    assert.match(f.errors.at(-1), /relay needs an update/i);
    f.client.uploadedAvatarsSupported = true;
    const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', data)).toString('hex');
    const model = { hash: digest, bytes: 3 };
    assert.deepEqual(new Uint8Array(await f.sharing.download('peer', model)), data);
    await assert.rejects(f.sharing.download('peer', { ...model, hash: '0'.repeat(64) }), /integrity/);
    await assert.rejects(f.sharing.download('peer', { ...model, bytes: 4 }), /invalid size/);
    response = () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); controller.close(); }
    }));
    await assert.rejects(f.sharing.download('peer', model), /8 MiB/);
    f.sharing._publishedHash = digest;
    f.sharing.connect(null);
    await f.sharing._queue;
    assert.equal(f.sharing._publishedHash, null);
    assert.equal(f.sharing.client, null);
    f.sharing.dispose();
});
