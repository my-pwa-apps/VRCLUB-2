// Multiplayer client and controller: the socket protocol as the browser sees it, and the safety features
// (block, kick, ban, lock, mute, personal space) that ClubMultiplayer exposes to the DOM panel and the VR menu.
import test from 'node:test';
import { URLSearchParams } from 'node:url';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { readClubSource } from './club-sources.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PID_A = 'a'.repeat(16);
const PID_B = 'b'.repeat(16);

const intervals = [];
const plain = value => JSON.parse(JSON.stringify(value));

class FakeSocket {
    static OPEN = 1;
    static instances = [];
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; this.listeners = {}; FakeSocket.instances.push(this); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    send(data) { this.sent.push(JSON.parse(data)); }
    close(code) { this.readyState = 3; this.listeners.close?.({ code }); }
    receive(msg) { this.listeners.message({ data: JSON.stringify(msg) }); }
    last(type) { return [...this.sent].reverse().find(m => m.type === type); }
}

class FakeStorage {
    constructor() { this.map = new Map(); }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) { this.map.set(key, String(value)); }
    removeItem(key) { this.map.delete(key); }
}

class FakeManager {
    constructor() {
        this.calls = [];
        this.peers = new Map();
    }
    setPersonalSpace(v) { this.calls.push(['space', v]); }
    setNameTags(v) { this.calls.push(['nameTags', v]); }
    setMuteAll(v) { this.calls.push(['muteAll', v]); }
    ensurePeer(id, name, info) { this.peers.set(id, { id, name, muted: false, speaking: false, ...info }); }
    setHost() {}
    updatePeerState() {}
    removePeer(id) { this.peers.delete(id); }
    setAvatar(id, avatar) { this.calls.push(['avatar', id, avatar]); }
    setAppearance(id, appearance) { const peer = this.peers.get(id); if (peer) peer.appearance = appearance; }
    showEmoji(id, emoji) { this.calls.push(['emoji', id, emoji]); }
    showChat(id, text) { this.calls.push(['chat', id, text]); }
    anyoneSpeaking() { return false; }
    playGesture(id, gesture) { this.calls.push(['gesture', id, gesture]); }
    attachVoice() {}
    setMuted(id, muted) { const p = this.peers.get(id); if (p) p.muted = muted; }
    list() { return [...this.peers.values()]; }
}

function load() {
    FakeSocket.instances.length = 0;
    const window = { location: { search: '', href: 'https://vrclub.example/' } };
    window.window = window;
    const context = vm.createContext({
        window, console, URL, URLSearchParams, Map, Set, Promise, Math, JSON, Object, Array, Number, String, Date,
        Uint8Array, Error, AbortController, performance, WebSocket: FakeSocket, setTimeout: () => 1, clearTimeout: () => {}, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: id => { intervals[id - 1] = null; },
        BABYLON: { Axis: { Z: {} }, Vector3: class { constructor(x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }); } } }
    });
    for (const file of ['js/showDirector.js', 'js/networkClient.js', 'js/multiplayer.js']) {
        vm.runInContext(readFileSync(join(ROOT, file), 'utf8'), context, { filename: file });
    }
    context.AvatarManager = class extends FakeManager {};
    return { window, context, NetworkClient: window.NetworkClient, ClubMultiplayer: window.ClubMultiplayer };
}

function welcomed(client, extra = {}) {
    client.connect();
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', pid: PID_A, avatar: 'f3', hostId: 'me', locked: false, peers: [], ...extra });
    return socket;
}

test('moderation capability requires acknowledgement and never transfers host or fixture control', () => {
    const { mp } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', moderatorRole: true,
        peers: [{ id: 'p1', name: 'Host' }, { id: 'p2', name: 'Guest' }] });
    assert.equal(mp.canModerate(), false);
    socket.receive({ type: 'moderator', id: 'me' });
    assert.equal(mp.canModerate(), true);
    assert.equal(mp.canControlLights(), false);
    assert.equal(mp.isHost(), false);
    assert.equal(mp.kickPeer('p1'), false);
    assert.equal(mp.banPeer('p2'), true);
    assert.equal(mp.setLocked(true), false);
    assert.equal(mp.setModerator('p2'), false);
    socket.receive({ type: 'moderation-report', reporter: { name: 'Guest' }, target: { name: 'Other' }, reason: 'harassment' });
    assert.equal(mp.moderationReports.length, 1);
    socket.receive({ type: 'moderator', id: null });
    assert.equal(mp.canModerate(), false);
    assert.equal(mp.moderationReports.length, 0);
    assert.equal(mp.kickPeer('p2'), false);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [{ id: 'p2', name: 'Guest' }] });
    assert.equal(mp.setModerator('p2'), false, 'old relays report unsupported moderation');
});

test('VJ capability is explicit, acknowledged and lighting authority stays separate from host music', () => {
    const { mp, club } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', vjPass: true, vjId: null,
        peers: [{ id: 'p1', name: 'Host' }, { id: 'p2', name: 'Guest' }] });
    assert.equal(mp.following, true);
    assert.equal(mp.canControlLights(), false);
    socket.receive({ type: 'vj-pass', id: 'me' });
    assert.equal(mp.isHost(), false);
    assert.equal(mp.following, true, 'the VJ still follows host music');
    assert.equal(mp.followingLights, false);
    assert.equal(mp.canControlLights(), true);
    assert.equal(club.showDirector.follower, false);
    assert.equal(mp.client.sendShow({ m: 'manual', fx: { lightsActive: false } }), true);
    assert.equal(mp.setLocked(true), false);
    socket.receive({ type: 'vj-pass', id: null });
    assert.equal(mp.canControlLights(), false);
    assert.equal(club.showDirector.follower, true);
    assert.equal(mp.client.sendShow({ m: 'manual' }), false);
    mp.disconnect();
});

test('old relays explicitly refuse VJ passes and water without optimistic state', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client, { peers: [{ id: 'p1', name: 'Peer' }] });
    const errors = [];
    client.onError = error => errors.push(error.message);
    assert.equal(client.setVJPass('p1'), false);
    assert.equal(client.sendWater('order'), false);
    assert.equal(client.sendWaterClink('p1'), false);
    assert.equal(client.vjId, null);
    assert.equal(socket.last('vj-pass'), undefined);
    assert.equal(socket.last('water'), undefined);
    assert.ok(errors[0].includes('does not support'));
    assert.ok(errors[1].includes('shared water support'));
    client.disconnect();
});

test('joining clears offline water; a failed room never enables a local fallback', () => {
    const { mp, club } = spotController();
    const snapshots = [];
    club.setSessionWater = drinks => snapshots.push(drinks);
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    assert.equal(mp._waterOfflineAllowed, false);
    assert.deepEqual(plain(snapshots.at(-1)), []);
    FakeSocket.instances.at(-1).receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [] });
    assert.equal(mp._waterOfflineAllowed, false);
    mp.disconnect();
    assert.equal(mp._waterOfflineAllowed, true);
    assert.deepEqual(plain(snapshots.at(-1)), []);
});

test('clink events accept only supported, visible parties with finite locations', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client, { waterClink: true, peers: [{ id: 'p1', name: 'Peer' }] });
    const sounds = [];
    client.onWaterClink = event => sounds.push(event);
    assert.equal(client.sendWaterClink('p1'), true);
    assert.equal(socket.last('water-clink').target, 'p1');
    socket.receive({ type: 'water-clink', id: 'me', target: 'p1', x: 9, y: 1.3, z: -7 });
    socket.receive({ type: 'water-clink', id: 'me', target: 'unknown', x: 9, y: 1.3, z: -7 });
    socket.receive({ type: 'water-clink', id: 'me', target: 'p1', x: null, y: 1.3, z: -7 });
    assert.equal(sounds.length, 1);
    client.disconnect();
});

test('DEV entry preflights the owner account, keeps the room parameters and cannot open after cancellation', async () => {
    const { window, NetworkClient } = load();
    let resolve;
    window.VRPayment = { prepareDevRoom: () => new Promise(done => { resolve = done; }) };
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', room: 'private-000032', name: 'Owner' });
    client.connect();
    client.connect();
    assert.equal(FakeSocket.instances.length, 0);
    client.disconnect();
    resolve('wss://api.mitwee.nl/');
    await new Promise(done => setImmediate(done));
    assert.equal(FakeSocket.instances.length, 0);
    window.VRPayment.prepareDevRoom = async () => 'wss://api.mitwee.nl/';
    client.connect();
    await new Promise(done => setImmediate(done));
    const socket = FakeSocket.instances.at(-1), url = new URL(socket.url);
    assert.equal(url.host, 'api.mitwee.nl');
    assert.equal(url.searchParams.get('room'), 'private-000032');
    assert.equal(url.searchParams.get('name'), 'Owner');
    assert.equal(url.searchParams.get('sfu'), '1');
    assert.equal(url.searchParams.has('token'), false);
    client.disconnect();
});

test('DEV owner denial is explicit and does not schedule socket retries', async () => {
    const { window, NetworkClient } = load();
    const denied = new Error('Owner only');
    window.VRPayment = { prepareDevRoom: async () => { throw denied; } };
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', room: 'private-000032' });
    let error;
    client.onError = value => { error = value; };
    client.connect();
    await new Promise(done => setImmediate(done));
    assert.equal(error, denied);
    assert.equal(client.status, 'error');
    assert.equal(client._reconnectTimer, null);
    assert.equal(FakeSocket.instances.length, 0);
    client.disconnect();
});

test('shared world time uses a monotonic clock, validates the relay shape and corrects authenticated ping replies', () => {
    const { NetworkClient, context } = load();
    let time = 1000;
    context.performance = { now: () => time };
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client, { serverTime: 20000, world: { v: 1, startedAt: 10000, seed: 55 } });
    assert.equal(client.worldTime(), 10);
    time += 2000;
    assert.equal(client.worldTime(), 12);
    client.sendPing();
    const ping = socket.sent.at(-1);
    time += 100;
    socket.receive({ type: 'pong', time: ping.time, serverTime: 22050 });
    assert.equal(client.worldTime(), 12.1);
    socket.receive({ type: 'pong', time: ping.time, serverTime: 999999 });
    assert.equal(client.worldTime(), 12.1, 'duplicate/unsolicited replies cannot change the clock');
    client.disconnect();
    assert.equal(client.worldTime(), null);
    for (const world of [undefined, { v: 2, startedAt: 10000, seed: 55 },
        { v: 1, startedAt: 30000, seed: 55 }, { v: 1, startedAt: 10000, seed: -1 }]) {
        welcomed(client, { serverTime: 20000, world });
        assert.equal(client.worldTime(), null);
        client.disconnect();
    }
});

test('the client carries its secret uid in the URL and reports the avatar and room lock from the welcome', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', room: 'r', name: 'Ann', uid: 'u'.repeat(24) });
    const seen = {};
    client.onSelfAvatar = a => { seen.avatar = a; };
    client.onRoom = l => { seen.locked = l; };
    const socket = welcomed(client, { locked: true });
    assert.match(socket.url, /uid=u{24}/);
    assert.equal(seen.avatar, 'f3');
    assert.equal(seen.locked, true);
    assert.equal(client.selfPid, PID_A);
    assert.ok(client.isHost());
});

test('an invalid uid is never sent, and a malformed pid or avatar is ignored', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', uid: 'short' });
    const socket = welcomed(client, { pid: 'nothex', avatar: 42, peers: [{ id: 'p1', pid: 'zz', name: 'X', avatar: {} }] });
    assert.ok(!/uid=/.test(socket.url));
    assert.equal(client.selfPid, null);
    assert.equal(client.avatar, null);
    assert.equal(client.peers.get('p1').pid, null);
    assert.equal(client.peers.get('p1').avatar, null);
});

test('peers, avatars and gestures: unknown ids and gestures are dropped, known ones are surfaced', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const calls = [];
    client.onPeerJoin = (id, name, info) => calls.push(['join', id, name, info.pid, info.avatar]);
    client.onGesture = (id, g) => calls.push(['gesture', id, g]);
    client.onPeerAvatar = (id, a) => calls.push(['avatar', id, a]);
    client.onSelfAvatar = a => calls.push(['self', a]);
    const socket = welcomed(client);
    calls.length = 0;
    socket.receive({ type: 'join', id: 'p1', pid: PID_B, name: 'Bo', avatar: 'm2' });
    socket.receive({ type: 'gesture', id: 'p1', gesture: 'wave' });
    socket.receive({ type: 'gesture', id: 'p1', gesture: 'explode' });
    socket.receive({ type: 'gesture', id: 'ghost', gesture: 'wave' });
    socket.receive({ type: 'avatar', id: 'p1', avatar: 'm5' });
    socket.receive({ type: 'avatar', id: 'me', avatar: 'f1' });
    socket.receive({ type: 'avatar', id: 'ghost', avatar: 'f1' });
    assert.deepEqual(calls, [
        ['join', 'p1', 'Bo', PID_B, 'm2'],
        ['gesture', 'p1', 'wave'],
        ['avatar', 'p1', 'm5'],
        ['self', 'f1']
    ]);
    assert.equal(client.peers.get('p1').avatar, 'm5');
});

test('a blocked pid is sent as a block list on welcome and never added, even if the relay announces it', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', blocked: [PID_B, 'junk'] });
    const joined = [];
    client.onPeerJoin = id => joined.push(id);
    const socket = welcomed(client, { peers: [{ id: 'p1', pid: PID_B, name: 'Bo' }, { id: 'p2', pid: 'c'.repeat(16), name: 'Cy' }] });
    assert.deepEqual(socket.last('blocklist').pids, [PID_B]);
    socket.receive({ type: 'join', id: 'p3', pid: PID_B, name: 'Bo again' });
    assert.deepEqual(joined, ['p2']);
});

test('blocking removes the guest at once, is idempotent, bounded, and cannot target oneself', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const left = [];
    client.onPeerLeave = id => left.push(id);
    const socket = welcomed(client, { peers: [{ id: 'p1', pid: PID_B, name: 'Bo' }] });
    assert.equal(client.blockPeer(PID_A), false, 'cannot block yourself');
    assert.equal(client.blockPeer('nope'), false);
    assert.equal(client.blockPeer(PID_B), true);
    assert.deepEqual(left, ['p1']);
    assert.equal(client.peers.size, 0);
    assert.deepEqual(socket.last('block'), { type: 'block', pid: PID_B });
    assert.equal(client.unblockPeer(PID_B), true);
    assert.equal(client.unblockPeer(PID_B), false);
    assert.deepEqual(socket.last('unblock'), { type: 'unblock', pid: PID_B });
    for (let i = 0; i < 80; i++) client.blockPeer(i.toString(16).padStart(16, '0'));
    assert.equal(client.blockedPids.size, NetworkClient.MAX_BLOCKED);
});

test('moderation sends are plain messages, and gestures are allow-listed before they leave', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client);
    client.kickPeer('p1');
    client.banPeer('p2');
    client.setRoomLocked(1);
    client.sendGesture('wave');
    client.sendGesture('hack');
    client.requestAvatar();
    assert.deepEqual(socket.sent.map(m => m.type), ['kick', 'ban', 'lock', 'gesture', 'avatar']);
    assert.equal(socket.last('lock').locked, true);
});

test('removal, ban and lock close codes are terminal and carry a reason; no reconnect is attempted', () => {
    const { NetworkClient } = load();
    for (const [code, pattern] of [[4010, /removed/i], [4011, /banned/i], [4012, /locked/i]]) {
        const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
        const errors = [];
        client.onError = e => errors.push(e);
        const socket = welcomed(client);
        socket.close(code);
        assert.equal(client.status, 'error');
        assert.match(errors[0].message, pattern);
        assert.equal(errors[0].code, code);
        assert.equal(client._reconnectTimer, null);
    }
});

// ---- ClubMultiplayer ----------------------------------------------------------------------------------------

function makeController(options = {}) {
    const env = load();
    const club = { camera: { position: { x: 0, z: 0 } } };
    const storage = options.storage || new FakeStorage();
    const mp = new env.ClubMultiplayer(club, { storage, rng: () => 0.37 });
    return { ...env, club, storage, mp };
}

function connectedController(peers = [{ id: 'p1', pid: PID_B, name: 'Bo', avatar: 'm1' }], welcome = {}, room = 'r') {
    const env = makeController();
    env.mp.connect({ serverUrl: 'wss://relay.example', room });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', pid: PID_A, avatar: 'f3', hostId: 'me', locked: false, peers, ...welcome });
    return { ...env, socket };
}

test('a guest gets a stable secret uid and a name, saved on first use', () => {
    const { mp, storage, ClubMultiplayer } = makeController();
    const uid = mp.uid;
    assert.match(uid, /^[A-Za-z0-9_-]{16,64}$/);
    assert.equal(mp.uid, uid);
    assert.equal(storage.getItem(ClubMultiplayer.PREFS.uid), uid);
    assert.match(mp.name, /^Guest\d{4}$/);
    storage.setItem(ClubMultiplayer.PREFS.uid, 'bad');
    assert.notEqual(mp.uid, 'bad');
});

test('online safety acceptance is versioned, persisted and announced to every surface', () => {
    const { mp, storage, ClubMultiplayer } = makeController();
    let changes = 0;
    mp.onChange(() => { changes++; });
    assert.equal(mp.hasAcceptedOnlineSafety(), false);
    mp.acceptOnlineSafety();
    assert.equal(mp.hasAcceptedOnlineSafety(), true);
    assert.equal(storage.getItem(ClubMultiplayer.PREFS.onlineSafety), ClubMultiplayer.ONLINE_SAFETY_VERSION);
    assert.equal(changes, 1);
});

test('connecting is opt-in, one at a time, and joins with uid, room and the saved block list', () => {
    const { mp, storage, ClubMultiplayer, club } = makeController();
    assert.equal(mp.status, 'idle');
    storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    storage.setItem(ClubMultiplayer.PREFS.blocked, JSON.stringify([{ pid: PID_B, name: 'Bo' }]));
    assert.equal(mp.connect({ room: 'party' }), true);
    assert.equal(mp.connect({ room: 'party' }), false, 'a second connect while connecting does nothing');
    const socket = FakeSocket.instances.at(-1);
    assert.match(socket.url, /room=party/);
    assert.match(socket.url, /uid=/);
    socket.receive({ type: 'welcome', id: 'me', pid: PID_A, avatar: 'f3', hostId: 'me', peers: [] });
    assert.deepEqual(socket.last('blocklist').pids, [PID_B]);
    assert.equal(club.isMultiplayer, true);
    assert.equal(mp.selfAvatar, 'f3');
    assert.match(mp.statusText(), /^In room "party"/);
    assert.match(mp.statusText(), /you are the host/);
    mp.disconnect();
    assert.equal(club.isMultiplayer, false);
});

test('blocking from the controller persists the guest, removes them and survives a new controller', () => {
    const { mp, storage, ClubMultiplayer, socket } = connectedController();
    assert.equal(mp.people().length, 1);
    assert.equal(mp.blockPeer('p1'), true);
    assert.equal(mp.people().length, 0);
    assert.deepEqual(socket.last('block'), { type: 'block', pid: PID_B });
    const saved = JSON.parse(storage.getItem(ClubMultiplayer.PREFS.blocked));
    assert.equal(saved[0].pid, PID_B);
    assert.equal(saved[0].name, 'Bo');
    assert.equal(mp.blockPeer('p1'), false, 'already gone');
    assert.equal(mp.unblock(PID_B), true);
    assert.deepEqual(plain(mp.blockedList()), []);
    assert.equal(mp.unblock(PID_B), false);
});

test('report and block sends the report before removing the peer and stores the block', () => {
    const { mp, socket, storage, ClubMultiplayer } = connectedController();
    assert.equal(mp.reportAndBlockPeer('p1', 'harassment'), true);
    const safetyFrames = socket.sent.filter(frame => frame.type === 'report' || frame.type === 'block');
    assert.deepEqual(plain(safetyFrames), [
        { type: 'report', target: 'p1', reason: 'harassment' },
        { type: 'block', pid: PID_B }
    ]);
    assert.equal(mp.people().length, 0);
    assert.equal(JSON.parse(storage.getItem(ClubMultiplayer.PREFS.blocked))[0].pid, PID_B);
    assert.match(mp.notice, /reported and blocked/i);
});

test('unblockAll lifts every block and tells the relay about each', () => {
    const { mp, storage, ClubMultiplayer, socket } = connectedController();
    const other = 'c'.repeat(16);
    storage.setItem(ClubMultiplayer.PREFS.blocked, JSON.stringify([{ pid: PID_B, name: 'Bo' }, { pid: other, name: 'Cy' }]));
    mp.client.blockedPids.add(PID_B);
    mp.client.blockedPids.add(other);
    assert.equal(mp.unblockAll(), 2);
    assert.deepEqual(plain(mp.blockedList()), []);
    assert.equal(socket.sent.filter(m => m.type === 'unblock').length, 2);
});

test('a corrupt saved block list is ignored rather than breaking the menu', () => {
    const { mp, storage, ClubMultiplayer } = makeController();
    storage.setItem(ClubMultiplayer.PREFS.blocked, '{not json');
    assert.deepEqual(plain(mp.blockedList()), []);
    storage.setItem(ClubMultiplayer.PREFS.blocked, JSON.stringify([{ pid: 'short' }, null, { pid: PID_B, name: 'ok' }]));
    assert.deepEqual(plain(mp.blockedList().map(item => item.pid)), [PID_B]);
});

test('only the host can kick, ban or lock, and only a person in the room can be targeted', () => {
    const host = connectedController();
    assert.equal(host.mp.kickPeer('ghost'), false);
    assert.equal(host.mp.kickPeer('p1'), true);
    assert.equal(host.mp.banPeer('p1'), true);
    assert.equal(host.mp.setLocked(true), true);
    assert.deepEqual(host.socket.sent.filter(m => ['kick', 'ban', 'lock'].includes(m.type)).map(m => m.type), ['kick', 'ban', 'lock']);

    const guest = connectedController(undefined, { hostId: 'p1' });
    assert.equal(guest.mp.isHost(), false);
    assert.equal(guest.mp.kickPeer('p1'), false);
    assert.equal(guest.mp.banPeer('p1'), false);
    assert.equal(guest.mp.setLocked(true), false);
    assert.ok(!guest.socket.sent.some(m => ['kick', 'ban', 'lock'].includes(m.type)));
});

test('host transfer is advertised, host-only, targets a visible person and waits for the relay to change roles', () => {
    const host = connectedController(undefined, { hostTransfer: true });
    assert.equal(host.mp.transferHost('ghost'), false);
    assert.equal(host.mp.transferHost('me'), false);
    assert.equal(host.mp.transferHost('p1'), true);
    assert.deepEqual(host.socket.last('host-transfer'), { type: 'host-transfer', target: 'p1' });
    assert.equal(host.mp.isHost(), true, 'a request alone cannot change authority');
    host.socket.receive({ type: 'host', id: 'p1' });
    assert.equal(host.mp.connected, true);
    assert.equal(host.mp.following, true);
    assert.equal(host.mp.isHost(), false);
    assert.equal(host.mp.transferHost('p1'), false);
    const oldRelay = connectedController();
    assert.equal(oldRelay.mp.transferHost('p1'), false);
    assert.match(oldRelay.mp.lastError, /relay needs an update/);
    assert.ok(!oldRelay.socket.sent.some(message => message.type === 'host-transfer'));
});

test('the VR person page delegates host transfer, confirms a second press, hides it for guests and disables old relays', async () => {
    const { mp, context, window, socket } = connectedController(undefined, { hostTransfer: true });
    context.VRClubAnimationFinish = class {};
    vm.runInContext(readClubSource(join(ROOT, 'js/club/10-ui.js')), context);
    const ui = Object.create(window.VRClubUI.prototype);
    ui._multiplayer = () => mp;
    ui.isFollowingHost = () => mp.following;
    ui._refreshVRQuickMenu = () => {};
    ui._showVRQuickMenuPage = () => {};
    ui.showErrorMessage = () => {};
    ui._vrPerson = 'p1';
    const common = { back: { action: 'back' }, close: { action: 'close' } };
    const button = ui._vrNetPageDefinitions('person', common).find(item => item.op === 'peerHost');
    assert.ok(button);
    assert.equal(ui._isVRButtonDisabled(button), false);
    await ui._runVRNetworkAction(button);
    assert.ok(!socket.last('host-transfer'), 'one accidental press must not hand over control');
    assert.equal(ui._vrNetPageDefinitions('person', common).find(item => item.op === 'peerHost').label, 'SURE? MAKE HOST');
    await ui._runVRNetworkAction(button);
    assert.equal(socket.last('host-transfer').target, 'p1');
    mp.client.hostTransferSupported = false;
    assert.equal(ui._isVRButtonDisabled(button), true);
    assert.equal(ui._vrNetValue(button), 'UPDATE RELAY');
    socket.receive({ type: 'host', id: 'p1' });
    ui._vrPerson = 'p1';
    assert.ok(!ui._vrNetPageDefinitions('person', common).some(item => item.op === 'peerHost'));
});

test('a kick closes the session with a reason and the panel and VR menu are told', () => {
    const { mp, socket } = connectedController();
    let changes = 0;
    mp.onChange(() => { changes++; });
    socket.close(4010);
    assert.equal(mp.status, 'error');
    assert.match(mp.statusText(), /removed/i);
    assert.ok(changes > 0);
});

test('mute is per person and mute-all and personal space are remembered and applied', () => {
    const { mp, storage, ClubMultiplayer } = connectedController();
    assert.equal(mp.togglePeerMute('p1'), true);
    assert.equal(mp.people()[0].muted, true);
    assert.equal(mp.mutePeer('ghost', true), false);
    mp.setMuteAll(true);
    assert.equal(mp.muteAll, true);
    mp.setPersonalSpace(false);
    assert.equal(mp.personalSpace, false);
    mp.setAutoNod(false);
    assert.equal(storage.getItem(ClubMultiplayer.PREFS.autoNod), '0');
});

test('gestures: wave and nod are one-shots, dance toggles and ends when the guest walks away', () => {
    const { mp, socket, club } = connectedController();
    assert.equal(mp.sendGesture('wave'), true);
    assert.equal(mp.sendGesture('dance'), true);
    assert.equal(mp.dancing, true);
    mp.update({});
    club.camera.position.x = 0.3;
    mp.update({});
    assert.equal(mp.dancing, true, 'a small step does not end a dance');
    club.camera.position.x = 1.2;
    mp.update({});
    assert.equal(mp.dancing, false);
    assert.equal(mp.sendGesture('explode'), false);
    assert.deepEqual(socket.sent.filter(m => m.type === 'gesture').map(m => m.gesture), ['wave', 'dance', 'stop']);
    assert.equal(mp.sendEmoji('🔥'), true);
    assert.equal(mp.sendEmoji('<b>'), false);
});

test('gestures, emoji and the mic do nothing while disconnected', async () => {
    const { mp } = makeController();
    assert.equal(mp.sendGesture('wave'), false);
    assert.equal(mp.sendEmoji('🔥'), false);
    assert.equal(mp.rerollAvatar(), false);
    assert.equal(await mp.toggleMic(), false);
    assert.deepEqual(plain(mp.people()), []);
});

test('VR microphone shows permission progress and failure rather than claiming it turned off', async () => {
    const { mp, context, window } = connectedController();
    context.VRClubAnimationFinish = class {};
    vm.runInContext(readClubSource(join(ROOT, 'js/club/10-ui.js')), context);
    const ui = Object.create(window.VRClubUI.prototype);
    ui._multiplayer = () => mp;
    ui._refreshVRQuickMenu = () => {};
    const messages = [];
    ui.showErrorMessage = message => messages.push(message);
    let rejectCapture;
    context.navigator = { mediaDevices: { getUserMedia: () => new Promise((resolve, reject) => { rejectCapture = reject; }) } };
    const pending = ui._runVRNetworkAction({ op: 'mic' });
    assert.equal(mp.micStarting, true);
    assert.match(ui._vrNetSubtitle('voiceAudience'), /ALLOW MICROPHONE/);
    assert.equal(ui._vrNetValue({ op: 'mic' }, false), 'PRESS TO CANCEL');
    const error = new Error('Permission denied');
    error.name = 'NotAllowedError';
    rejectCapture(error);
    await pending;
    assert.equal(mp.micEnabled, false);
    assert.equal(mp.micStarting, false);
    assert.match(ui._vrNetSubtitle('voiceAudience'), /QUEST BROWSER SETTINGS/);
    assert.equal(ui._vrNetValue({ op: 'mic' }, false), 'SEE MIC PAGE');
    assert.ok(!messages.includes('Microphone off'));
});

test('a pending microphone request cannot block or overwrite a later room attempt', async () => {
    const { mp, context } = connectedController();
    const captures = [];
    context.navigator = { mediaDevices: { getUserMedia: () => new Promise((resolve, reject) => captures.push({ resolve, reject })) } };
    const first = mp.toggleMic();
    mp.disconnect();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'next' });
    FakeSocket.instances.at(-1).receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [] });
    const second = mp.toggleMic();
    const oldError = new Error('Old request denied');
    oldError.name = 'NotAllowedError';
    captures[0].reject(oldError);
    await first;
    assert.equal(mp.micStarting, true);
    assert.match(mp.micStatus, /permission/);
    const error = new Error('New request denied');
    error.name = 'NotAllowedError';
    captures[1].reject(error);
    await second;
    assert.equal(mp.micStarting, false);
    assert.match(mp.micStatus, /Quest Browser/);
});

test('VR microphone reports an SFU publication failure instead of an off confirmation', async () => {
    const { mp } = connectedController();
    mp.client.enableVoice = async () => {
        mp.client.disableVoice();
        mp.client.onError(new Error('SFU negotiation timed out.'));
    };
    assert.equal(await mp.toggleMic(), false);
    assert.equal(mp.micStarting, false);
    assert.match(mp.micStatus, /SFU negotiation timed out/);
});

test('unanswered microphone permission expires, allows retry and stops a late capture', async () => {
    const { mp, context } = connectedController();
    const timers = new Map();
    let timerId = 0;
    context.setTimeout = (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; };
    context.clearTimeout = id => timers.delete(id);
    const captures = [];
    context.navigator = { mediaDevices: { getUserMedia: () => new Promise(resolve => captures.push(resolve)) } };
    const first = mp.toggleMic();
    const deadline = [...timers.values()].find(timer => timer.ms === 30000);
    assert.ok(deadline);
    deadline.fn();
    assert.equal(await first, false);
    assert.equal(mp.micStarting, false);
    assert.match(mp.micStatus, /permission timed out/);
    const second = mp.toggleMic();
    let stopped = 0;
    captures[0]({ getTracks: () => [{ stop() { stopped++; } }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stopped, 1);
    assert.equal(mp.micEnabled, false);
    assert.equal(mp.micStarting, true);
    captures[1]({ getTracks: () => [] });
    assert.equal(await second, true);
    assert.equal(mp.micStarting, false);
    assert.equal(timers.size, 0);
    mp.disconnect();
});

test('microphone startup can be cancelled and retried without an old completion clearing the new request', async () => {
    const { mp, context } = connectedController();
    const captures = [];
    context.navigator = { mediaDevices: { getUserMedia: () => new Promise(resolve => captures.push(resolve)) } };
    const first = mp.toggleMic();
    assert.equal(await mp.toggleMic(), false);
    assert.equal(mp.micStarting, false);
    const second = mp.toggleMic();
    await first;
    assert.equal(mp.micStarting, true);
    assert.equal(captures.length, 2);
    let stopped = false;
    captures[0]({ getTracks: () => [{ stop() { stopped = true; } }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stopped, true);
    assert.equal(mp.micEnabled, false);
    captures[1]({ getTracks: () => [] });
    assert.equal(await second, true);
    mp.disconnect();
});

test('microphone leaves starting state as soon as capture begins and can mute instantly while SFU connects', async () => {
    const { mp, club, context } = connectedController();
    const toasts = [];
    club.showErrorMessage = msg => toasts.push(msg);
    let stopped = 0;
    context.navigator = {
        mediaDevices: {
            getUserMedia: async () => ({ getTracks: () => [{ stop() { stopped++; } }], getAudioTracks: () => [{}] })
        }
    };
    let resolvePublish;
    mp.client.sfu = {
        publish: () => new Promise(resolve => { resolvePublish = resolve; }),
        closeSlot: () => Promise.resolve(),
        dispose() {},
        slots: new Map()
    };
    const turnOn = mp.toggleMic();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(mp.micEnabled, true, 'microphone is active immediately after getUserMedia');
    assert.equal(mp.micStarting, false, 'UI does not remain stuck in starting while SFU negotiates');
    assert.match(mp.micStatus, /Connecting microphone/);

    assert.equal(await mp.toggleMic(), false, 'muting during SFU negotiation turns off immediately');
    assert.equal(mp.micEnabled, false);
    assert.equal(stopped, 1);
    resolvePublish();
    assert.equal(await turnOn, false);
    assert.equal(mp.micEnabled, false);
    assert.deepEqual(toasts, []);
    mp.disconnect();
});

test('a head nod in VR becomes the nod gesture, once, and never when looking up and staying there', () => {
    const { mp, socket } = connectedController();
    let pitch = 0;
    const camera = { getDirectionToRef: (axis, out) => { out.y = Math.sin(pitch); return out; } };
    const step = (p, t) => { pitch = p; mp._watchForNod(camera, t, 1 / 60); };
    for (let t = 0; t < 1; t += 1 / 60) step(0, t);
    step(-0.3, 1.0);
    step(-0.3, 1.1);
    step(0, 1.3);
    assert.equal(socket.sent.filter(m => m.gesture === 'nod').length, 1);
    step(-0.3, 1.5);
    step(0, 1.6);
    assert.equal(socket.sent.filter(m => m.gesture === 'nod').length, 1, 'cooldown');
    const quiet = connectedController();
    pitch = 0;
    const cam2 = { getDirectionToRef: (axis, out) => { out.y = Math.sin(pitch); return out; } };
    for (let t = 0; t < 1; t += 1 / 60) quiet.mp._watchForNod(cam2, t, 1 / 60);
    pitch = 0.4;
    for (let t = 1; t < 6; t += 1 / 60) quiet.mp._watchForNod(cam2, t, 1 / 60);
    assert.equal(quiet.socket.sent.filter(m => m.gesture === 'nod').length, 0);
});

test('shared music plays automatically for guests, and the host is exempt', () => {
    const { mp, club } = connectedController(undefined, { hostId: 'p1' });
    const started = [];
    club.startAudioStream = url => { started.push(url); return Promise.resolve(); };
    mp._applyMusic({ url: 'https://stream.example/a.mp3', playing: true, position: 0, updatedAt: Date.now() });
    assert.deepEqual(plain(started), ['https://stream.example/a.mp3']);
    assert.equal(mp.pendingMusicInfo(), null);
    mp._applyMusic({ url: 'javascript:alert(1)', playing: true });
    assert.deepEqual(plain(started), ['https://stream.example/a.mp3']);

    const host = connectedController();
    host.club.startAudioStream = url => { started.push(url); return Promise.resolve(); };
    host.mp._applyMusic({ url: 'https://stream.example/b.mp3', playing: true });
    assert.equal(started.length, 1);
});

class MusicConnection {
    constructor() { this.events = {}; this.senders = []; }
    addEventListener(name, handler) { this.events[name] = handler; }
    addTrack(track, stream) { this.senders.push({ track, stream }); }
    getSenders() { return this.senders; }
    removeTrack(sender) { this.senders = this.senders.filter(item => item !== sender); }
    close() { this.closed = true; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async setLocalDescription() { this.localDescription = { type: this.remoteDescription ? 'answer' : 'offer', sdp: 'test' }; }
    async addIceCandidate(candidate) { (this.ice ||= []).push(candidate); }
}

test('local music is host-only, automatic for room guests and independent of microphone muting', async () => {
    const { client, context, socket } = (() => {
        const env = load();
        const client = new env.NetworkClient({ serverUrl: 'wss://relay.example' });
        const socket = welcomed(client, { peers: [{ id: 'p1', pid: PID_B, name: 'Bo' }] });
        return { ...env, client, socket };
    })();
    context.RTCPeerConnection = MusicConnection;
    const track = { id: 'music' };
    const stream = { getAudioTracks: () => [track] };
    client.setLocalMusic(stream, { playing: true, title: 'Local file' });
    assert.equal(socket.last('rtc-signal').signal.channel, 'music');
    await client._onSignal('p1', { channel: 'music', kind: 'listen', enabled: true });
    const pc = client.peers.get('p1').musicPc;
    assert.equal(pc.senders[0].track, track);
    client.disableVoice();
    assert.equal(pc.closed, undefined);
    assert.equal(pc.senders.length, 1, 'muting cannot remove the music sender');
    await pc.events.negotiationneeded();
    assert.equal(socket.last('rtc-signal').signal.kind, 'offer');
    client.setLocalMusic(null, { playing: false });
    assert.equal(pc.closed, true);
    assert.equal(socket.last('rtc-signal').signal.available, false);
    client.disconnect();
    assert.equal(client.musicStream, null);
});

test('broadcast offers and ICE require the current visible host; ICE before SDP is queued', async () => {
    const env = load();
    env.context.RTCPeerConnection = MusicConnection;
    const client = new env.NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client, { hostId: 'host', peers: [
        { id: 'host', pid: PID_B }, { id: 'other', pid: 'c'.repeat(16) }
    ] });
    const offer = { channel: 'music', kind: 'offer', sdp: { type: 'offer', sdp: 'test' } };
    await client._onSignal('host', offer);
    assert.equal(client.peers.get('host').musicPc, undefined);
    client.setMusicListening(true);
    await client._onSignal('other', offer);
    assert.equal(client.peers.get('other').musicPc, undefined);
    await client._onSignal('host', { channel: 'music', kind: 'ice', candidate: { candidate: 'early' } });
    const pc = client.peers.get('host').musicPc;
    assert.equal(pc.ice, undefined);
    await client._onSignal('host', offer);
    assert.equal(pc.ice.length, 1);
    assert.equal(socket.last('rtc-signal').signal.kind, 'answer');
    socket.receive({ type: 'host', id: 'other' });
    assert.equal(pc.closed, true);
    assert.equal(client.musicListening, false);
    await client._onSignal('host', offer);
    assert.equal(client.peers.get('host').musicPc, null);
});

test('broadcast metadata automatically starts listening, stops on block and does not enter voice audio', async () => {
    const { mp, club, socket } = connectedController(undefined, { hostId: 'p1' });
    club._ensureAudioContext = () => {};
    club._stopSoundCloudPlayer = () => {};
    const played = [];
    club.startNetworkMusic = stream => { played.push(stream); return { gain: { gain: { value: 1 } } }; };
    club.stopNetworkMusic = remote => { remote.stopped = true; };
    mp.client.onRemoteStream = () => assert.fail('music must not be attached as voice');
    await mp.client._onSignal('p1', { channel: 'music', kind: 'state', available: true, playing: true, title: 'A.wav' });
    assert.equal(mp.pendingMusicInfo(), null);
    assert.equal(socket.last('rtc-signal').signal.kind, 'listen');
    mp.client.onRemoteMusic('p1', {});
    assert.equal(played.length, 1);
    const remote = mp._remoteMusic;
    await mp.client._onSignal('p1', { channel: 'music', kind: 'state', available: true, playing: false });
    assert.equal(remote.gain.gain.value, 0);
    mp.blockPeer('p1');
    assert.equal(remote.stopped, true);
    assert.equal(mp._remoteMusic, null);
});

test('host audio capture reuses one raw-source destination, keeps pauses available and releases on source switch', () => {
    const { mp, club } = connectedController();
    let captures = 0, stopped = 0, disconnected = 0;
    const stream = { getAudioTracks: () => [], getTracks: () => [{ stop: () => stopped++ }] };
    club.audioContext = { createMediaStreamDestination: () => { captures++; return { stream, disconnect() {} }; } };
    club.audioSource = { connect() {}, disconnect: () => disconnected++ };
    club.audioElement = { paused: false, ended: false };
    club._audioKind = 'file';
    mp.shareLocalMusic();
    club.audioElement.paused = true;
    mp.shareLocalMusic();
    assert.equal(captures, 1);
    assert.equal(mp.client.musicState.available, true);
    assert.equal(mp.client.musicState.playing, false);
    club._audioKind = 'stream';
    mp.shareLocalMusic();
    assert.equal(stopped, 1);
    assert.equal(disconnected, 1);
    assert.equal(mp.client.musicState.available, false);
});

test('host handover clears the old broadcast and automatically follows the new host', async () => {
    const { mp, club, socket } = connectedController([
        { id: 'p1', pid: PID_B }, { id: 'p2', pid: 'c'.repeat(16) }
    ], { hostId: 'p1' });
    club._ensureAudioContext = () => {};
    club._stopSoundCloudPlayer = () => {};
    club.startNetworkMusic = () => ({ gain: { gain: { value: 1 } } });
    club.stopNetworkMusic = remote => { remote.stopped = true; };
    await mp.client._onSignal('p1', { channel: 'music', kind: 'state', available: true, playing: true });
    mp.client.onRemoteMusic('p1', {});
    const remote = mp._remoteMusic;
    socket.receive({ type: 'host', id: 'p2' });
    assert.equal(mp.following, true);
    assert.equal(remote.stopped, true);
    assert.equal(mp.listenAlong, true);
    assert.equal(mp._broadcastState, null);
    await mp.client._onSignal('p1', { channel: 'music', kind: 'state', available: true, playing: true });
    assert.equal(mp._broadcastState, null, 'old host cannot announce a broadcast');
    await mp.client._onSignal('p2', { channel: 'music', kind: 'state', available: true, playing: true });
    assert.equal(mp._broadcastState.available, true);
});

test('a late joiner is offered and connected to the host local file immediately', () => {
    const { club, socket } = connectedController([]);
    const stream = { getAudioTracks: () => [], getTracks: () => [] };
    club.audioContext = { createMediaStreamDestination: () => ({ stream, disconnect() {} }) };
    club.audioSource = { connect() {}, disconnect() {} };
    club.audioElement = { paused: true, ended: false };
    club._audioKind = 'file';
    club.nowPlayingLabel = 'Paused local file';
    socket.receive({ type: 'join', id: 'p1', pid: PID_B });
    const message = socket.last('rtc-signal');
    assert.equal(message.target, 'p1');
    assert.equal(message.signal.available, true);
    assert.equal(message.signal.playing, false);
    assert.equal(message.signal.title, 'Paused local file');
});

test('dispose releases the session and detaches from the club', () => {
    const { mp, club } = connectedController();
    mp.dispose();
    assert.equal(club.multiplayer, null);
    assert.equal(mp.connect({ serverUrl: 'wss://relay.example' }), false);
});

test('the VR menu and the DOM panel only call the controller; neither writes a block or a kick itself', () => {
    const vr = readClubSource(join(ROOT, 'js/club/10-ui.js'));
    const dom = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const start = vr.indexOf('_runVRNetworkAction');
    assert.ok(start > 0);
    for (const [name, source] of [['10-ui.js', vr], ['ui-init.js', dom]]) {
        assert.ok(!/localStorage\.setItem\(['"]vrclub\.blockedPeers/.test(source), `${name} writes the block list directly`);
        assert.ok(!/networkManager\.(kickPeer|banPeer|blockPeer|setRoomLocked)/.test(source), `${name} bypasses ClubMultiplayer`);
    }
    for (const call of ['kickPeer', 'banPeer', 'blockPeer', 'togglePeerMute', 'setLocked', 'setPersonalSpace', 'setMuteAll', 'unblockAll']) {
        assert.ok(vr.includes(`.${call}(`), `the VR menu never calls multiplayer.${call}`);
    }
});

// ---- the host owns the music and the lights ------------------------------------------------------------------

function fakeRig(club) {
    const calls = [];
    club.vjManualMode = false;
    club.showDirector = {
        program: 'nocturne',
        follower: false,
        enabled: true,
        setProgram(program) { this.program = program; },
        setFollower(on) { this.follower = on; },
        isDriving() { return this.enabled && !club.vjManualMode; },
        snapshot() { return { mv: 'pulse', cue: 1, cb: 2, sp: null, spt: null, spb: 0, bib: 0, bar: 8 }; },
        applyRemote(frame, force) { calls.push(['apply', frame.mv, !!force]); return true; }
    };
    club.vjDirector = {
        remoteDriven: false,
        targetMasterIntensity: 0.8,
        colourSnapshot() { return { hue: 0.25, hl: true, pal: 'triad', lh: 'match', mbi: 2 }; },
        applyRemoteColour(frame) { calls.push(['colour', frame.hue]); }
    };
    return calls;
}

function spotController() {
    const env = makeController();
    fakeRig(env.club);
    env.context.VRClubAnimationCore = class {};
    vm.runInContext(readFileSync(join(ROOT, 'js/club/08-animation-fixtures.js'), 'utf8'), env.context);
    env.context.VRClubAnimationFinish = class extends env.window.VRClubAnimationFixtures {
        static STROBE_PATTERNS = ['all', 'chase'];
    };
    vm.runInContext(readClubSource(join(ROOT, 'js/club/10-ui.js')), env.context);
    env.club.spotRigBeat = env.window.VRClubAnimationFixtures.prototype.spotRigBeat;
    env.club.spotSequenceBeat = env.window.VRClubAnimationFixtures.prototype.spotSequenceBeat;
    env.club.resetSpotRig = env.window.VRClubUI.prototype.resetSpotRig;
    env.club.resetSpotRig();
    env.club.vjBPM = 120;
    env.club.vjDirector.beatNumber = 300;
    env.club.barPhase = 0.125;
    return env;
}

test('host mingler music survives the relay for listeners, late joins, silence and host changes', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const host = spotController();
    host.mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    FakeSocket.instances.at(-1).receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [{ id: 'p1', name: 'Bo' }] });
    host.club._minglerDanceMusic = { beatPresent: true, beat: 101.25, bpm: 126 };
    const frame = sanitizeShow(host.mp._buildShowFrame());
    assert.equal(frame.fx.dancePulse, true);
    assert.equal(frame.fx.danceBeat, 1.25);
    assert.equal(frame.fx.danceBpm, 126);
    for (const listening of [true, false]) {
        const guest = connectedController([{ id: 'p1', pid: PID_B, name: 'Bo' }], { hostId: 'p1' });
        fakeRig(guest.club);
        guest.mp.client.musicListening = listening;
        const beforeApply = Date.now() + (guest.mp.client.serverOffset || 0);
        guest.mp._applyShow(frame);
        const afterApply = Date.now() + (guest.mp.client.serverOffset || 0);
        assert.equal(guest.club._sharedMinglerMusic.beatPresent, true);
        const sampleTime = Date.parse(frame.fx.danceAt);
        const firstBeat = 1.25 + Math.max(0, beforeApply - sampleTime) * 126 / 60000;
        const lastBeat = 1.25 + Math.max(0, afterApply - sampleTime) * 126 / 60000;
        assert.ok(guest.club._sharedMinglerMusic.beat >= firstBeat - 1e-6 &&
            guest.club._sharedMinglerMusic.beat <= lastBeat + 1e-6, 'the shared beat advances by the elapsed server time');
        assert.equal(guest.club._sharedMinglerMusic.bpm, 126);
        guest.mp._applyShow(sanitizeShow({ m: 'show', fx: { ...frame.fx, dancePulse: false, danceBpm: 90 } }));
        assert.equal(guest.club._sharedMinglerMusic.beatPresent, false);
        assert.equal(guest.club._sharedMinglerMusic.bpm, 90);
        guest.mp._setStale(true);
        assert.equal(guest.club._sharedMinglerMusic, null);
        guest.mp._applyShow(frame);
        guest.mp.client.hostId = 'me';
        guest.mp._syncRole();
        assert.equal(guest.club._sharedMinglerMusic, null, 'a promoted host never republishes the former host clock');
        guest.mp.disconnect();
    }
    host.mp.disconnect();
});

test('spot rig: real relay sanitization retains every head and the timestamped beat in automatic and manual frames', async () => {
    const { sanitizeShow, MAX_SHOW_FIXTURES } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [{ id: 'p1', name: 'Bo' }] });
    club.spotSequence = 4;
    club.spotHead0Color = 2;
    club.spotHead3Enabled = false;
    club.spotHead5Motion = 1;
    club.spotPrismActive = true;
    club._minglerDanceMusic = { beatPresent: true, beat: 1.99999, bpm: 120 };
    for (const manual of [false, true]) {
        club.vjManualMode = manual;
        const frame = mp._buildShowFrame();
        const retained = sanitizeShow(frame);
        assert.equal(retained.m, manual ? 'manual' : 'show');
        assert.equal(retained.fx.spotSequence, 4);
        assert.equal(retained.fx.spotHead0Color, 2);
        assert.equal(retained.fx.spotHead3Enabled, false);
        assert.equal(retained.fx.spotHead5Motion, 1);
        assert.equal(retained.fx.spotPrismActive, true);
        assert.equal(retained.fx.spotSequenceBeat, 300.5);
        assert.equal(retained.fx.spotSequenceBpm, 120);
        assert.equal(retained.fx.spotSequenceAt, frame.fx.spotSequenceAt, 'numeric epoch milliseconds would be clamped by the relay');
        assert.equal(Object.keys(retained.fx).length, Object.keys(frame.fx).length, 'dance metadata must not displace fixture fields');
        assert.ok(Object.keys(retained.fx).length <= MAX_SHOW_FIXTURES);
    }
    mp.disconnect();
});

test('spot rig: shared frames retain the rendered sequence phase after a missed detector beat', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    FakeSocket.instances.at(-1).receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [{ id: 'p1', name: 'Bo' }] });
    club.spotSequence = 4;
    club._spotSequenceClock = { sequence: 4, beat: 301.5, time: performance.now() / 1000 };
    const frame = sanitizeShow(mp._buildShowFrame());
    assert.ok(Math.abs(frame.fx.spotSequenceBeat - 301.5) < 0.05, 'published the stalled detector instead of the visible row phase');
    mp.disconnect();
});

test('aesthetic program and sheet settings survive relay sanitization in both show modes', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = connectedController();
    fakeRig(club);
    club.showDirector.program = 'aesthetic';
    club.laserSheetSpeed = 1.5;
    club.laserSheetBrightness = 0.25;
    Object.assign(club, { spotBrightness: 0.5, laserBrightness: 2, ledWallBrightness: 1.5 });
    for (const manual of [false, true]) {
        club.vjManualMode = manual;
        const frame = sanitizeShow(mp._buildShowFrame());
        assert.equal(frame.fx.showProgram, 'aesthetic');
        assert.equal(frame.fx.laserSheetSpeed, 1.5);
        assert.equal(frame.fx.laserSheetBrightness, 0.25);
        assert.equal(frame.fx.spotBrightness, 0.5);
        assert.equal(frame.fx.laserBrightness, 2);
        assert.equal(frame.fx.ledWallBrightness, 1.5);
    }
    mp._applyFixtures({ laserSheetSpeed: 100, laserSheetBrightness: -2 }, true);
    assert.equal(club.laserSheetSpeed, 2);
    assert.equal(club.laserSheetBrightness, 0);
    mp._applyFixtures({ spotBrightness: 9, laserBrightness: -1, ledWallBrightness: 1.75, laserSheetBrightness: 3 }, true);
    assert.equal(club.spotBrightness, 2);
    assert.equal(club.laserBrightness, 0);
    assert.equal(club.ledWallBrightness, 1.75);
    assert.equal(club.laserSheetBrightness, 3);
});

test('aesthetic program switches force cue application, promotion retains it and departure restores local sheet settings', () => {
    const { mp, club } = spotController();
    const calls = [];
    club.showDirector.program = 'nocturne';
    club.showDirector.setProgram = function (program) { this.program = program; };
    club.showDirector.applyRemote = (frame, force) => calls.push(force);
    club.laserSheetSpeed = 0.5;
    club.laserSheetBrightness = 0.75;
    club.spotBrightness = 0.5;
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    const frame = { type: 'show', m: 'show', mv: 'arrival', cue: 0,
        fx: { showProgram: 'aesthetic', laserSheetSpeed: 2, laserSheetBrightness: 0.25, spotBrightness: 2 } };
    socket.receive({ ...frame, fx: { ...frame.fx, showProgram: 'nocturne' } });
    socket.receive(frame);
    assert.equal(calls.at(-1), true, 'a program change reapplies even the same movement and cue index');
    assert.equal(club.showDirector.program, 'aesthetic');
    mp.disconnect();
    assert.equal(club.showDirector.program, 'nocturne');
    assert.equal(club.laserSheetSpeed, 0.5);
    assert.equal(club.laserSheetBrightness, 0.75);
    assert.equal(club.spotBrightness, 0.5);
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const next = FakeSocket.instances.at(-1);
    next.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    next.receive(frame);
    next.receive({ type: 'host', id: 'me' });
    assert.equal(club.showDirector.program, 'aesthetic');
    assert.equal(club.laserSheetSpeed, 2);
    assert.equal(club.laserSheetBrightness, 0.25);
    assert.equal(club.spotBrightness, 2);
    mp.disconnect();
});

test('Gashouder followers reject unavailable shows from older hosts', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    const { window } = load();
    Object.assign(club, { venueId: 'gashouder', audioElement: { src: 'music', paused: false } });
    const show = club.showDirector = new window.ShowDirector(club);
    show.setProgram('gashouder');
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    const receive = (state, fx = {}) => socket.receive({ ...sanitizeShow({
        m: 'show', mv: 'ignition', cue: 1, cb: 0, bib: 2, ...state, fx: { showProgram: 'monolith', ...fx }
    }), type: 'show' });
    receive({ sp: 'countdown', spt: 'ignition', spb: 3 });
    assert.equal(show.program, 'gashouder');
    assert.equal(show.immersionLook, undefined);
    receive({ cb: 1 });
    assert.equal(show.program, 'gashouder');
    assert.equal(show.suspendedMotion(false), 0);
    receive({ mv: 'arrival', cue: 0 }, { showProgram: 'aesthetic' });
    assert.equal(show.program, 'gashouder', 'other venue cues fall back to Gashouder');
    mp.disconnect();
    assert.equal(show.program, 'gashouder');
});

test('row choreography: steady grouped aims and individual overrides retain the host clock through the real relay sanitizer', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [{ id: 'p1', name: 'Bo' }] });
    club.spotlightPattern = 0;
    assert.equal(mp._buildShowFrame().fx.spotSequenceAt, undefined);
    for (const manual of [false, true]) {
        club.vjManualMode = manual;
        for (const individual of [false, true]) {
            club.spotlightPattern = individual ? 0 : 5;
            club.spotHead0Motion = individual ? 7 : 0;
            const frame = sanitizeShow(mp._buildShowFrame());
            assert.equal(frame.fx.spotSequence, 0);
            assert.equal(frame.fx.spotSequenceBeat, 300.5);
            assert.equal(frame.fx.spotSequenceBpm, 120);
            assert.equal(frame.fx.spotSequenceAt.length, 24);
            assert.equal(frame.fx.spotHead0Motion, individual ? 7 : 0);
        }
    }
    mp.disconnect();
});

test('spot rig: a late welcome applies groups without overriding automatic fixtures; leaving restores local groups', () => {
    const { mp, club } = spotController();
    club.spotPrismActive = false;
    club.spotHead0Color = 3;
    club.lightsActive = true;
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }],
        show: { m: 'show', mv: 'pulse', cue: 1, fx: {
            spotSequence: 2, spotSequenceRate: 4, spotHead0Enabled: false, spotHead0Color: 2,
            spotHead5Motion: 1, spotPrismActive: true, goboEnabled: true, goboPatternIndex: 2,
            lightsActive: false, spotlightPattern: 3,
            spotSequenceBeat: 17.5, spotSequenceAt: new Date().toISOString(), spotSequenceBpm: 180
        } } });
    assert.equal(club.spotSequence, 2);
    assert.equal(club.spotHead0Enabled, false);
    assert.equal(club.spotHead0Color, 2);
    assert.equal(club.spotHead5Motion, 1);
    assert.equal(club.spotPrismActive, true);
    assert.equal(club.goboEnabled, undefined);
    assert.equal(club.lightsActive, true, 'the extra group metadata overrode an automatic cue');
    assert.ok(club._spotRemoteBeat >= 17.5 && club._spotRemoteBeat < 17.7);
    assert.equal(club._spotRemoteBpm, 180, 'a guest not listening to host music still needs the same sequence cadence');
    mp.disconnect();
    assert.equal(club.spotSequence, 0);
    assert.equal(club.spotHead0Color, 3);
    assert.equal(club.spotHead0Enabled, true);
    assert.equal(club.spotPrismActive, false);
});

test('automatic show master follows the host, survives promotion, and restores after leaving', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    club.vjDirector.showMasterIntensity = 0.7;
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, fx: { vjMaster: 0 } });
    assert.equal(club.vjDirector.showMasterIntensity, 0);
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, fx: {} });
    assert.equal(club.vjDirector.showMasterIntensity, 1, 'older hosts default to full show master');
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, fx: { vjMaster: 0.4 } });
    socket.receive({ type: 'host', id: 'me' });
    assert.equal(club.vjDirector.showMasterIntensity, 0.4);
    assert.equal(sanitizeShow(mp._buildShowFrame()).fx.vjMaster, 0.4);
    socket.receive({ type: 'host', id: 'p1' });
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, fx: { vjMaster: 0.2 } });
    mp.disconnect();
    assert.equal(club.vjDirector.showMasterIntensity, 0.4, 'leaving restores the pre-following level');
});

test('roof settings survive relay sanitization in every show mode, promotion and local restoration', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const { mp, club } = spotController();
    const local = { gashouderRoofActive: true, gashouderRoofBrightness: 0.5,
        gashouderRoofPattern: 0, gashouderRoofColorIndex: 1 };
    const shared = { gashouderRoofActive: false, gashouderRoofBrightness: 2,
        gashouderRoofPattern: 4, gashouderRoofColorIndex: 8 };
    Object.assign(club, local);
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    for (const m of ['manual', 'off', 'show']) {
        socket.receive({ type: 'show', ...sanitizeShow({ m, mv: 'pulse', cue: 1, fx: shared }) });
        for (const [key, value] of Object.entries(shared)) assert.equal(club[key], value, `${m}: ${key}`);
    }
    mp.disconnect();
    for (const [key, value] of Object.entries(local)) assert.equal(club[key], value);
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const next = FakeSocket.instances.at(-1);
    next.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    next.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, fx: shared });
    next.receive({ type: 'host', id: 'me' });
    const frame = sanitizeShow(mp._buildShowFrame());
    for (const [key, value] of Object.entries(shared)) assert.equal(frame.fx[key], value);
    next.receive({ type: 'host', id: 'p1' });
    next.receive({ type: 'show', m: 'manual', fx: {} });
    assert.equal(club.gashouderRoofActive, true);
    assert.equal(club.gashouderRoofBrightness, 1);
    assert.equal(club.gashouderRoofPattern, -1);
    assert.equal(club.gashouderRoofColorIndex, -1);
    mp.disconnect();
});

test('spot rig: promotion preserves the visible sequence phase and settings; old hosts and malformed values cannot leave stale overrides', () => {
    const { mp, club } = spotController();
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', peers: [{ id: 'p1', name: 'Host' }] });
    socket.receive({ type: 'show', m: 'manual', fx: {
        spotSequence: 3, spotSequenceRate: 4, spotHead5Color: 8, spotHead5Motion: 1,
        spotHead0Enabled: 'false', spotHead0Color: '2', spotHead0Motion: NaN,
        spotSequenceBeat: 17.5, spotSequenceAt: new Date().toISOString()
    } });
    assert.equal(club.spotHead0Enabled, true);
    assert.equal(club.spotHead0Color, -1);
    assert.equal(club.spotHead0Motion, 0);
    const before = club.spotRigBeat();
    socket.receive({ type: 'host', id: 'me' });
    assert.ok(Math.abs(club.spotRigBeat() - before) < 0.01, 'handover jumped to an unrelated local beat count');
    assert.equal(club.spotSequence, 3);
    assert.equal(club.spotHead5Color, 8);
    socket.receive({ type: 'host', id: 'p1' });
    socket.receive({ type: 'show', m: 'manual', fx: { spotlightPattern: 1 } });
    assert.equal(club.spotSequence, 0);
    assert.equal(club.spotHead5Color, -1);
    assert.equal(club.spotPrismActive, false);
    mp.disconnect();
});

function attachPerformance(env) {
    env.context.localStorage = env.storage;
    env.context.VRClubUI = class {};
    for (const file of ['js/club/01-core.js', 'js/club/11-audio-crowd.js']) {
        vm.runInContext(readClubSource(join(ROOT, file)), env.context, { filename: file });
    }
    const proto = env.window.VRClubAudioCrowd.prototype;
    for (const name of ['_djEffectsState', 'djEffectsSnapshot', '_applySharedDJEffects', 'resetDJEffects',
        'isPeopleVisible', 'setRoomDJVisible', 'setPeopleVisible', 'togglePeopleVisible', '_persistPeopleVisibility',
        'applyPeopleVisibility', '_applyDJVisibility']) env.club[name] = proto[name];
    Object.assign(env.club, {
        peopleVisibility: { dancers: true, bystanders: true, dj: true },
        isFollowingHost: () => env.mp.following,
        _writeDJEffects() { this.effectWrites = (this.effectWrites || 0) + 1; },
        _applyCrowdSize() {},
        _refreshVRQuickMenu() {}
    });
    fakeRig(env.club);
    return env;
}

test('room DJ and all nine audio controls travel in automatic and manual frames and changes publish within the existing limit', () => {
    const env = attachPerformance(connectedController());
    const { mp, club, socket } = env;
    const names = Object.keys(env.window.VRClubAudioCrowd.DJ_EFFECT_DEFAULTS);
    assert.equal(names.length, 9);
    club._applySharedDJEffects(Object.fromEntries(names.map((name, index) => [name, (index + 1) / 10])));
    club.setPeopleVisible('dj', false);
    mp._syncShared(1000);
    assert.equal(socket.last('show').dj, false);
    assert.deepEqual(plain(socket.last('show').audioFx), plain(club.djEffectsSnapshot()));
    club._applySharedDJEffects({ lowpass: 0.9, channel: 0 });
    mp._syncShared(1100);
    assert.equal(socket.last('show').audioFx.channel, 0.9, 'the existing publication rate is respected');
    mp._syncShared(1400);
    assert.equal(socket.last('show').audioFx.channel, 0);
    assert.equal(socket.last('show').audioFx.lowpass, 0.9, 'an effect-only change does not wait for a bar or heartbeat');
    club.vjManualMode = true;
    club.setPeopleVisible('dj', true);
    mp._syncShared(1800);
    assert.equal(socket.last('show').m, 'manual');
    assert.equal(socket.last('show').dj, true);
    assert.deepEqual(plain(socket.last('show').audioFx), plain(env.window.VRClubAudioCrowd.DJ_EFFECT_DEFAULTS));
});

test('a lights-only VJ cannot edit the room character style, music or DJ effects', async () => {
    const env = spotController(), { mp, club, context, window } = env;
    const controls = window.VRClubUI.prototype;
    club.isFollowingHost = controls.isFollowingHost;
    club.guardHostControl = controls.guardHostControl;
    club.showErrorMessage = () => {};
    vm.runInContext(readFileSync(join(ROOT, 'js/characterStyles.js'), 'utf8'), context);
    attachPerformance(env);
    club.setCharacterStyle = window.CharacterStyles.setCharacterStyle;
    club.setDJEffect = window.VRClubAudioCrowd.prototype.setDJEffect;
    mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', hostId: 'p1', vjPass: true, vjId: 'me',
        peers: [{ id: 'p1', name: 'Host' }] });
    assert.equal(club.guardHostControl('lights'), true);
    assert.equal(club.guardHostControl('music'), false);
    assert.equal(await club.setCharacterStyle('diverse'), false);
    assert.equal(club.setDJEffect('echo', 1), false);
    assert.notEqual(club.djEffectsSnapshot().echo, 1);
    club.setPeopleVisible('dj', false);
    mp._syncShared(1000);
    const sent = socket.last('show');
    assert.equal(sent?.dj, false, 'personal DJ preference can still be presented in a VJ frame');
    assert.equal(mp.isHost(), false, 'the relay, not the client snapshot, retains room DJ authority');
    mp.disconnect();
});

test('followers adopt room performance without persisting the host DJ choice, restore on leaving, and keep effects on promotion', () => {
    const env = attachPerformance(connectedController(undefined, { hostId: 'p1' }));
    const { club, mp, socket, storage } = env;
    club._applySharedDJEffects({ lowpass: 0.2, channel: 0.8 });
    mp._roleApplied = null;
    mp._syncRole();
    const saved = club.djEffectsSnapshot();
    const send = (dj, audioFx) => socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, dj, audioFx });
    send(false, { lowpass: 0.75, channel: 0.4, arbitrary: 1, echo: '1' });
    assert.equal(club.isPeopleVisible('dj'), false);
    assert.equal(club.peopleVisibility.dj, true);
    assert.equal(club._djEffects.lowpass, 0.75);
    assert.equal(club._djEffects.channel, 0.4);
    assert.equal(club._djEffects.echo, 0);
    assert.equal(Object.hasOwn(club._djEffects, 'arbitrary'), false);
    club.setPeopleVisible('bystanders', false);
    assert.equal(storage.getItem('vrclub.hiddenPeople'), 'bystanders', 'the host absence never enters a personal preference');
    club.setPeopleVisible('dj', false);
    send(true, { lowpass: 0.5, channel: 0.6 });
    assert.equal(club.isPeopleVisible('dj'), false, 'a personal hide wins when the host returns the DJ');
    club.setPeopleVisible('dj', true);
    assert.equal(club.isPeopleVisible('dj'), true);
    assert.equal(club._djEffects.channel, 0.6, 'personal visibility changes cannot clear the host effects');
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1 });
    assert.equal(club._roomDJVisible, null, 'an older host does not leave a stale DJ override');
    assert.deepEqual(plain(club.djEffectsSnapshot()), plain(saved));
    send(false, { lowpass: 0.9, channel: 0.3 });
    socket.receive({ type: 'host', id: 'me' });
    assert.equal(club._roomDJVisible, null);
    assert.equal(club.isPeopleVisible('dj'), true, 'the new host decides presence from their own preference');
    assert.equal(club._djEffects.channel, 0.3, 'handover keeps the heard effects');
    assert.equal(mp._buildShowFrame().audioFx.lowpass, 0.9);
    mp.disconnect();
});

test('a desktop performing host temporarily replaces the resident DJ only in the host room', async () => {
    const { sanitizeShow } = await import('../worker/src/relay.js');
    const env = attachPerformance(connectedController());
    const { club, mp, storage } = env;
    club.performingAsDJ = true;
    club.isInVRMode = false;
    assert.equal(sanitizeShow(mp._buildShowFrame()).dj, false);
    assert.equal(club.peopleVisibility.dj, true);
    assert.equal(storage.getItem('vrclub.hiddenPeople'), null);
    club.isInVRMode = true;
    assert.equal(sanitizeShow(mp._buildShowFrame()).dj, true, 'a tracked VR player is not forced into the booth');
    club.isInVRMode = false;
    club.performingAsDJ = false;
    assert.equal(sanitizeShow(mp._buildShowFrame()).dj, true);
    club.setPeopleVisible('dj', false);
    club.performingAsDJ = true;
    assert.equal(sanitizeShow(mp._buildShowFrame()).dj, false);
    club.performingAsDJ = false;
    assert.equal(sanitizeShow(mp._buildShowFrame()).dj, false, 'a personal hide survives the performance');
    mp.disconnect();
});

test('disconnecting or blocking the host restores the local effects and DJ preference, and late welcome frames apply performance', () => {
    for (const action of ['disconnect', 'block']) {
        const env = attachPerformance(makeController());
        const { club, mp } = env;
        club._applySharedDJEffects({ channel: 0.8 });
        mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
        const socket = FakeSocket.instances.at(-1);
        socket.receive({ type: 'welcome', id: 'me', pid: PID_A, hostId: 'p1',
            peers: [{ id: 'p1', pid: PID_B, name: 'Bo', avatar: 'm1' }],
            show: { m: 'show', mv: 'pulse', cue: 1, dj: false, audioFx: { channel: 0.3 } } });
        assert.equal(club.isPeopleVisible('dj'), false);
        assert.equal(club._djEffects.channel, 0.3);
        if (action === 'disconnect') mp.disconnect();
        else mp.blockPeer('p1');
        assert.equal(mp.following, false);
        assert.equal(club.isPeopleVisible('dj'), true);
        assert.equal(club._djEffects.channel, 0.8);
        socket.receive({ type: 'show', m: 'show', dj: false, audioFx: { channel: 0 } });
        assert.equal(club._djEffects.channel, 0.8, 'an unfollowed host cannot change restored settings');
        mp.disconnect();
    }
});

test('the host publishes the show on change, on every bar, and on a heartbeat, but not faster than the relay allows', () => {
    const { mp, socket, club } = connectedController();
    fakeRig(club);
    mp._syncShared(1000);
    const first = socket.last('show');
    assert.equal(first.m, 'show');
    assert.equal(first.mv, 'pulse');
    assert.equal(first.cue, 1);
    assert.equal(first.hue, 0.25);
    assert.equal(first.pal, 'triad');
    assert.ok(!('_bar' in first), 'the bar counter is local and never sent');
    const count = () => socket.sent.filter(m => m.type === 'show').length;
    mp._syncShared(1100);
    mp._syncShared(1400);
    assert.equal(count(), 1, 'an unchanged show is not repeated before the heartbeat');
    club.showDirector.snapshot = () => ({ mv: 'pulse', cue: 1, cb: 3, sp: null, spt: null, spb: 0, bib: 0, bar: 9 });
    mp._syncShared(1500);
    assert.equal(count(), 2, 'a new bar line is sent so guests stay on the beat');
    club.showDirector.snapshot = () => ({ mv: 'ignition', cue: 0, cb: 0, sp: null, spt: null, spb: 0, bib: 1, bar: 9 });
    mp._syncShared(1600);
    assert.equal(count(), 2, 'a change inside the minimum interval waits for it');
    mp._syncShared(1800);
    assert.equal(count(), 3);
    assert.equal(socket.last('show').mv, 'ignition');
    mp._syncShared(1800 + mp.constructor.SHOW_HEARTBEAT_MS + 10);
    assert.equal(count(), 4, 'the heartbeat brings a late joiner in');
});

test('under manual control the host publishes its console and never the director\'s cue', () => {
    const { mp, socket, club } = connectedController();
    fakeRig(club);
    club.vjManualMode = true;
    Object.assign(club, { lightsActive: true, lasersActive: false, laserSpeed: 1.5, spotlightMode: 2, secret: 'x', ledPattern: 7 });
    mp._syncShared(1000);
    const frame = socket.last('show');
    assert.equal(frame.m, 'manual');
    assert.ok(!('mv' in frame));
    assert.deepEqual({ ...frame.fx }, { lightsActive: true, lasersActive: false, laserCanopyActive: false, laserCanopyColorIndex: -1, laserCanopyPattern: -1, laserSpeed: 1.5, spotlightMode: 2, ledPattern: 7, vjMaster: 0.8, spotPrismActive: false,
        showProgram: 'nocturne', laserSheetSpeed: 1, laserSheetBrightness: 1,
        spotBrightness: 1, mirrorBallBrightness: 1, laserBrightness: 1, ledWallBrightness: 1,
        gashouderRoofActive: true, gashouderRoofBrightness: 1, gashouderRoofPattern: -1, gashouderRoofColorIndex: -1 });
});

test('a lone host sends nothing, and a newcomer is brought in at once', () => {
    const { mp, socket, club } = connectedController([]);
    fakeRig(club);
    mp._syncShared(1000);
    assert.equal(socket.sent.filter(m => m.type === 'show').length, 0);
    socket.receive({ type: 'join', id: 'p9', pid: 'c'.repeat(16), name: 'New', avatar: 'f1' });
    mp._syncShared(2000);
    assert.equal(socket.sent.filter(m => m.type === 'show').length, 1);
});

test('a guest follows the host: its director and colour engine are handed over, and handed back when it becomes host', () => {
    const { mp, socket, club } = connectedController(undefined, { hostId: 'p1' });
    fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    assert.equal(mp.following, true);
    assert.equal(club.showDirector.follower, true);
    assert.equal(club.vjDirector.remoteDriven, true);
    assert.equal(club.roomFollower, true);
    socket.receive({ type: 'host', id: 'me' });
    assert.equal(mp.following, false);
    assert.equal(club.showDirector.follower, false);
    assert.equal(club.vjDirector.remoteDriven, false);
});

test('stall doors are shared: the welcome hands over the room\'s doors, a peer\'s push moves one, mine goes out, and leaving resets them', () => {
    const env = makeController();
    const doors = [false, false], log = [];
    env.club.setSharedDoors = list => { log.push(['all', JSON.stringify(list)]); list.forEach((v, i) => { doors[i] = v; }); if (!list.length) doors.fill(false); };
    env.club.setSharedDoor = (index, shut) => { log.push(['one', index, shut]); doors[index] = shut; };
    env.mp.connect({ serverUrl: 'wss://relay.example', room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    socket.receive({ type: 'welcome', id: 'me', pid: PID_A, avatar: 'f3', hostId: 'p1', locked: false,
        peers: [{ id: 'p1', pid: PID_B, name: 'Bo', avatar: 'm1' }], doors: [false, true, 'junk', true] });
    assert.deepEqual(doors, [false, true], 'the welcome carries the room\'s doors, at most the two there are, only true counts');
    socket.receive({ type: 'door', id: 'p1', door: 0, shut: true });
    assert.deepEqual(doors, [true, true]);
    socket.receive({ type: 'door', id: 'stranger', door: 1, shut: false });
    assert.deepEqual(doors, [true, true], 'a frame from nobody in the room is ignored');
    for (const bad of [{ door: 2 }, { door: -1 }, { door: 0.5 }, { door: '1' }]) socket.receive({ type: 'door', id: 'p1', shut: true, ...bad });
    assert.deepEqual(doors, [true, true], 'out-of-range or non-integer doors are ignored');
    socket.receive({ type: 'door', id: 'p1', door: 0, shut: 'yes' });
    assert.equal(doors[0], false, 'only true shuts a door');
    // Pushing one myself is sent to the relay.
    assert.equal(env.mp.client.sendDoor(1, true), true);
    assert.deepEqual(plain(socket.sent.at(-1)), { type: 'door', door: 1, shut: true });
    assert.equal(env.mp.client.sendDoor(2, true), false);
    assert.equal(env.mp.client.sendDoor(0, 'x'), true);
    assert.equal(socket.sent.at(-1).shut, false);
    // Out of the room the doors are ajar again.
    env.mp.disconnect();
    assert.deepEqual(doors, [false, false]);
});

test('a guest applies the host\'s show frames: the first one forces the look, the colour is always adopted', () => {
    const { mp, socket, club } = connectedController(undefined, { hostId: 'p1' });
    const calls = fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    club.vjManualMode = true; // the guest had been playing with its own console
    socket.receive({ type: 'show', m: 'show', mv: 'ignition', cue: 0, cb: 0, bib: 0, hue: 0.5 });
    socket.receive({ type: 'show', m: 'show', mv: 'ignition', cue: 0, cb: 1, bib: 0, hue: 0.5 });
    assert.equal(club.vjManualMode, false, 'the host is driving a show, so the guest\'s console is off');
    assert.deepEqual(plain(calls.filter(c => c[0] === 'apply')), [['apply', 'ignition', true], ['apply', 'ignition', false]]);
    assert.equal(calls.filter(c => c[0] === 'colour').length, 2);
});

test('a host that is not the room\'s host cannot drive a guest: only the followed host\'s frames land, and a host ignores frames', () => {
    const host = connectedController();
    const calls = fakeRig(host.club);
    host.socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 0 });
    assert.equal(calls.length, 0, 'the host never applies a show frame');
});

test('manual frames set only known fixtures, of the right type and in range, and never turn strobes on under Safe Mode', () => {
    const { mp, socket, club } = connectedController(undefined, { hostId: 'p1' });
    fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    Object.assign(club, { lightsActive: true, laserSpeed: 1, strobesActive: false, spotlightMode: 0, photosensitiveSafeMode: true });
    socket.receive({ type: 'show', m: 'manual', fx: { lightsActive: false, laserSpeed: 99, strobesActive: true, spotlightMode: 2.6, evil: true, ledPattern: 'x', vjMaster: 0.4 } });
    assert.equal(club.vjManualMode, true);
    assert.equal(club.lightsActive, false);
    assert.equal(club.laserSpeed, 10, 'clamped to the fixture\'s range');
    assert.equal(club.strobesActive, false, 'Safe Mode is the guest\'s own setting');
    assert.equal(club.spotlightMode, 3, 'indexes are whole numbers');
    assert.ok(!('evil' in club), 'an unknown name is never written');
    assert.ok(!('ledPattern' in club) || club.ledPattern !== 'x');
    assert.equal(club.vjDirector.targetMasterIntensity, 0.4);
    club.photosensitiveSafeMode = false;
    socket.receive({ type: 'show', m: 'manual', fx: { strobesActive: true } });
    assert.equal(club.strobesActive, true);
});

test('when the host goes silent a guest\'s lights run themselves again, and rejoin the host\'s when it speaks', () => {
    const { mp, socket, club } = connectedController(undefined, { hostId: 'p1' });
    const calls = fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    const base = mp._show.lastFrameAt;
    mp._syncShared(base + 1000);
    assert.equal(club.showDirector.follower, true);
    mp._syncShared(base + mp.constructor.SHOW_STALE_MS + 1);
    assert.equal(club.showDirector.follower, false, 'a silent host does not freeze the room on one look');
    assert.equal(club.vjDirector.remoteDriven, false);
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 1, cb: 0, bib: 0 });
    assert.equal(club.showDirector.follower, true);
    assert.equal(calls.filter(c => c[0] === 'apply').at(-1)[2], true, 'the look is applied afresh after a gap');
});

test('a guest\'s mode is re-asserted every frame, so a stray local change cannot pull the room off the host', () => {
    const { mp, socket, club } = connectedController(undefined, { hostId: 'p1' });
    fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    socket.receive({ type: 'show', m: 'show', mv: 'pulse', cue: 0 });
    club.vjManualMode = true;
    mp._syncShared(mp._show.lastFrameAt + 100);
    assert.equal(club.vjManualMode, false);
});

test('every host music source plays automatically for guests and the host clock uses the measured offset', async () => {
    const { mp, club, socket, window } = connectedController(undefined, { hostId: 'p1' });
    const started = [];
    const el = { src: '', paused: true, duration: 3000, currentTime: 0, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
    club.startAudioStream = (url, options) => { started.push([url, options.onDemand]); el.src = url; club.audioElement = el; return Promise.resolve(); };
    club.setDJ = id => { club.dj = id; return Promise.resolve(); };
    club.podcastPlayer = { queue: { x: 1 } };
    window.Podcasts = { get: id => ({ id, dj: id === 'colourizon' ? 'melera' : 'hernan' }) };
    // The relay's clock runs 5 s ahead of this browser's.
    mp.client.serverOffset = 5000;
    const updatedAt = Date.now() + 5000 - 10000; // stamped 10 s ago, on the relay's clock
    socket.receive({ type: 'music', url: 'https://mcdn.podbean.com/ep.mp3', playing: true, position: 100, updatedAt, podcast: 'colourizon', title: 'Colourizon 168' });
    await Promise.resolve(); await Promise.resolve();
    assert.deepEqual(plain(started), [['https://mcdn.podbean.com/ep.mp3', true]]);
    assert.ok(Math.abs(el.currentTime - 110) < 1, `the guest joined at ${el.currentTime}s instead of 110s`);
    assert.equal(club.nowPlayingLabel, 'Colourizon 168');
    assert.equal(club.dj, undefined, 'music does not change the local generic DJ');
    assert.equal(mp.pendingMusicInfo(), null);

    socket.receive({ type: 'music', url: 'https://unknown.example/live.mp3', playing: true, position: 0, updatedAt: Date.now() + 5000 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(plain(started).length, 2);
});

test('the track position follows the host: a drift of a second is corrected, a small one is left alone, a live stream is never sought', async () => {
    const { mp, club, socket } = connectedController(undefined, { hostId: 'p1' });
    mp.listenAlong = true;
    const el = { src: 'https://mcdn.podbean.com/ep.mp3', paused: false, duration: 3000, currentTime: 100, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
    club.audioElement = el;
    const music = (position) => ({ type: 'music', url: 'https://mcdn.podbean.com/ep.mp3', playing: true, position, updatedAt: mp.client.serverNow() });
    socket.receive(music(100.4));
    assert.equal(el.currentTime, 100, 'within the drift allowance');
    socket.receive(music(102));
    assert.ok(Math.abs(el.currentTime - 102) < 0.5);
    el.duration = Infinity;
    el.currentTime = 5;
    socket.receive(music(500));
    assert.equal(el.currentTime, 5, 'a live stream has no position to seek');
    socket.receive({ ...music(0), playing: false });
    assert.equal(el.paused, true, 'the host paused');
});

test('the host\'s player controls announce themselves however they were used (play, pause, seek)', () => {
    const { mp, club } = connectedController();
    const listeners = {};
    const el = {
        paused: false,
        addEventListener(type, fn) { listeners[type] = fn; },
        removeEventListener(type) { delete listeners[type]; }
    };
    club.audioElement = el;
    club._shareAudioPosition = () => {};
    fakeRig(club);
    mp._syncShared(1000);
    assert.deepEqual(Object.keys(listeners).sort(), ['emptied', 'ended', 'loadeddata', 'pause', 'play', 'seeked']);
    mp.dispose();
    assert.deepEqual(Object.keys(listeners), []);
});

test('rooms: six digits open a private room, any other text is a room name, invite links carry the room', () => {
    const { ClubMultiplayer, mp, window } = makeController();
    assert.equal(ClubMultiplayer.roomFromCode(' 482913 '), 'private-482913');
    assert.equal(ClubMultiplayer.roomFromCode('afterhours'), 'afterhours');
    assert.equal(ClubMultiplayer.roomFromCode('12345'), '12345');
    assert.equal(ClubMultiplayer.roomFromCode(''), '');
    assert.match(ClubMultiplayer.newPrivateRoom(() => 0.5), /^private-\d{6}$/);
    assert.equal(mp.joinRoom(''), false);
    window.location.href = 'https://my-pwa-apps.github.io/VRCLUB-2/?x=1#top';
    mp.storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    assert.equal(mp.joinRoom('482913'), true);
    assert.match(FakeSocket.instances.at(-1).url, /room=private-482913/);
    assert.equal(mp.inviteUrl(), 'https://my-pwa-apps.github.io/VRCLUB-2/?room=private-482913');
    assert.equal(ClubMultiplayer.inviteRoomFromLocation('?room=482913'), 'private-482913');
    assert.equal(ClubMultiplayer.inviteRoomFromLocation('?room=afterhours'), 'afterhours');
    assert.equal(ClubMultiplayer.inviteRoomFromLocation(''), null);
});

test('room, event and publisher invitations retain the selected venue without unrelated parameters', () => {
    const { mp, club, window } = makeController();
    window.location.href = 'https://vrclub.example/subdir/?venue=nocturne&secret=discard#old';
    club.venueId = 'gashouder';
    mp.client = { connected: false, room: 'private-123456', serverUrl: 'wss://relay.example' };
    let url = new URL(mp.inviteUrl());
    assert.equal(url.pathname, '/subdir/');
    assert.equal(url.searchParams.get('room'), 'private-123456');
    assert.equal(url.searchParams.get('venue'), 'gashouder');
    assert.equal(url.searchParams.has('secret'), false);
    assert.equal(url.hash, '');
    mp.liveEvent = { id: '842bc212-b941-48a1-bcf8-17172a7d47e5', canManage: true };
    mp._publisherToken = 'private-test-token';
    mp.client.connected = true;
    url = new URL(mp.inviteUrl());
    assert.equal(url.searchParams.get('event'), mp.liveEvent.id);
    assert.equal(url.searchParams.get('venue'), 'gashouder');
    assert.equal(url.searchParams.has('room'), false);
    url = new URL(mp.publisherInviteUrl());
    assert.equal(url.pathname, '/subdir/broadcast/');
    assert.equal(url.searchParams.get('venue'), 'gashouder');
    assert.equal(url.searchParams.has('secret'), false);
    assert.equal(url.hash, '#private-test-token');
});

test('the host is named in the status, and a guest is told whose room it is', () => {
    const { mp } = connectedController(undefined, { hostId: 'p1' });
    assert.equal(mp.hostName(), 'Bo');
    assert.match(mp.statusText(), /host: Bo/);
    const host = connectedController();
    assert.equal(host.mp.hostName(), host.mp.name);
    assert.match(host.mp.statusText(), /you are the host/);
});

test('room browser is opt-in, queries only saved private codes on this relay, and filters private public results', async () => {
    const { mp, context } = makeController();
    const relay = 'wss://relay.example';
    assert.equal(mp.roomDirectory.loaded, false);
    assert.equal(mp.savePrivateRoom('123456', relay), true);
    assert.equal(mp.savePrivateRoom('654321', 'wss://another.example'), true);
    const requests = [];
    context.fetch = async (url, options) => {
        requests.push({ url, options });
        return Response.json(url.includes('/status') ? {
            rooms: [{ room: 'private-123456', people: 3, capacity: 8, active: true, locked: false },
                { room: 'private-unrequested', people: 1, capacity: 8, active: true, locked: false }]
        } : { rooms: [
            { room: 'lobby', people: 2, capacity: 8, active: true, locked: false },
            { room: 'private-leaked', people: 2, capacity: 8, active: true, locked: false }
        ], next: null });
    };
    await mp.refreshRooms({ serverUrl: relay });
    assert.deepEqual(JSON.parse(requests[1].options.body), { rooms: ['private-123456'] });
    assert.equal(requests[0].url, 'https://relay.example/rooms');
    assert.ok(requests.every(entry => entry.options.credentials === 'omit'));
    assert.deepEqual(Array.from(mp.directoryRooms(), item => item.room), ['lobby', 'private-123456']);
    mp.forgetPrivateRoom('private-123456');
    assert.equal(mp.savedPrivateRooms(relay).length, 0);
    assert.equal(mp.savedPrivateRooms('wss://another.example').length, 1);
    assert.equal(mp.roomDirectory.privateRooms.length, 0);
});

test('listed joins respect capacity and locks, retain the selected relay/name and remember private connections', async () => {
    const { mp, context } = makeController();
    context.fetch = async () => Response.json({ rooms: [
        { room: 'lobby', people: 2, capacity: 8, active: true, locked: false },
        { room: 'full', people: 8, capacity: 8, active: true, locked: false },
        { room: 'locked', people: 1, capacity: 8, active: true, locked: true }
    ], next: null });
    await mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    for (const name of ['full', 'locked', 'not-listed']) assert.equal(mp.joinListedRoom(name), false);
    assert.equal(mp.joinListedRoom('lobby', { name: 'New name' }), true);
    const url = new URL(FakeSocket.instances.at(-1).url);
    assert.equal(url.host, 'relay.example');
    assert.equal(url.searchParams.get('name'), 'New name');
    mp.disconnect();
    assert.equal(mp.joinRoom('123456'), true);
    FakeSocket.instances.at(-1).receive({ type: 'welcome', id: 'me', hostId: 'me', peers: [] });
    assert.equal(mp.savedPrivateRooms('wss://relay.example')[0].room, 'private-123456');
    mp.disconnect();
    assert.equal(mp.savedPrivateRooms('wss://relay.example')[0].room, 'private-123456', 'an empty private room remains bookmarked');
});

test('room browser pagination merges results, validates responses and surfaces offline/storage errors', async () => {
    const { mp, context, storage } = makeController();
    const entry = room => ({ room, people: 1, capacity: 8, active: true, locked: false });
    const requests = [];
    context.fetch = async url => {
        requests.push(url);
        return Response.json(url.includes('after=') ? { rooms: [entry('alpha'), entry('beta')], next: null }
            : { rooms: [entry('alpha')], next: 'alpha' });
    };
    await mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    await mp.refreshRooms({ serverUrl: 'wss://relay.example', more: true });
    assert.match(requests[1], /after=alpha/);
    assert.deepEqual(Array.from(mp.directoryRooms(), item => item.room), ['alpha', 'beta']);
    context.fetch = async () => Response.json({ rooms: [entry('bad\nname')] });
    await mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    assert.match(mp.roomDirectory.error, /invalid room/);
    context.fetch = async () => { throw new Error('Offline fixture'); };
    await mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    assert.match(mp.roomDirectory.error, /Offline/);
    storage.setItem('vrclub.privateRooms', 'bad json');
    context.fetch = async () => Response.json({ rooms: [], next: null });
    await mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    assert.match(mp.roomDirectory.error, /could not be read/);
    assert.equal(mp.savePrivateRoom('private-bad\ncode', 'wss://relay.example'), false);
    assert.equal(mp.savePrivateRoom('123456', 'wss://user:password@relay.example'), false);
});

test('disposing the multiplayer controller aborts an outstanding room lookup', async () => {
    const { mp, context } = makeController();
    let signal;
    context.fetch = (_url, options) => new Promise((_resolve, reject) => {
        signal = options.signal;
        signal.addEventListener('abort', () => reject(new Error('Aborted fixture')));
    });
    const lookup = mp.refreshRooms({ serverUrl: 'wss://relay.example' });
    mp.dispose();
    await lookup;
    assert.equal(signal.aborted, true);
    assert.equal(mp.roomDirectory.loading, false);
});

test('every room-browser page fits all twelve VR slots including navigation and close', () => {
    const { mp, context, window } = makeController();
    context.VRClubAnimationFinish = class {};
    vm.runInContext(readClubSource(join(ROOT, 'js/club/10-ui.js')), context);
    const ui = Object.create(window.VRClubUI.prototype);
    ui._multiplayer = () => mp;
    const common = { back: { action: 'back' }, close: { action: 'close' } };
    for (let count = 0; count < 64; count++) {
        mp.roomDirectory.publicRooms = Array.from({ length: count }, (_, i) => ({
            room: 'room-' + i, people: 1, capacity: 8, active: true, locked: false
        }));
        mp.roomDirectory.next = 'next';
        for (let page = 0; page <= Math.ceil(count / 5); page++) {
            ui._vrRoomsPage = page;
            const buttons = ui._vrNetPageDefinitions('rooms', common);
            assert.ok(buttons.length <= 12, `count=${count}, page=${page}`);
            assert.equal(buttons.at(-1).action, 'close');
            assert.equal(buttons.at(-2).action, 'back');
        }
    }
});

test('every control that changes the room\'s music or lights is gated for a guest, on every surface', () => {
    const ui = readClubSource(join(ROOT, 'js/club/10-ui.js'));
    const dom = readFileSync(join(ROOT, 'js/ui-init.js'), 'utf8');
    const podcasts = readFileSync(join(ROOT, 'js/podcasts.js'), 'utf8');
    const body = (source, signature) => {
        const start = source.indexOf(signature);
        assert.ok(start >= 0, `${signature} not found`);
        return source.slice(start, source.indexOf('\n    }\n', start));
    };
    for (const [name, what] of [['seekAudioTo(seconds) {', 'music'], ['setAudioPlayback(playing) {', 'music'],
        ['toggleAudioPlayback() {', 'music'], ['stopAudioPlayback() {', 'music'], ['async stepAudioSource(delta) {', 'music'],
        ['async startAudioFolder(fileList, options = {}) {', 'music'], ['_beginVRSeek(pickResult) {', 'music'],
        ['async _runVRMusicAction(button) {', 'music'], ['toggleShowLookHold() {', 'lights']]) {
        assert.match(body(ui, name), new RegExp(`guardHostControl\\('${what}'\\)`), `${name} is not gated`);
    }
    const activate = body(ui, '_activateVRQuickMenuButton(button) {');
    assert.ok((activate.match(/guardHostControl\('lights'\)/g) || []).length >= 3, 'reset, auto show and the show controls must be gated');
    assert.match(body(ui, 'toggleLightControl(control) {'), /guardHostControl\('lights'\)/, 'the shared light toggle is not gated');
    // The desk at the DJ table: every light, macro and fader goes through the host check; the music through its own;
    // only the resident-DJ button (who is in YOUR club) is local.
    const desk = readFileSync(join(ROOT, 'js/vjDesk.js'), 'utf8');
    const run = body(desk, '_runVJDeskButton(button) {');
    assert.ok(run.indexOf("guardHostControl('lights')") > run.indexOf("button.kind === 'music'"),
        'the desk must check the host before anything but the DJ and the music');
    assert.match(body(desk, '_vjDeskSetFader(button, x) {'), /guardHostControl\('lights'\)/, 'the desk faders are not gated');
    assert.match(body(desk, '_vjDeskMusic() {'), /guardHostControl\('music'\)/, 'the desk music button is not gated');
    assert.match(dom, /club\.guardHostControl\('lights'\)\) vjMacros\.drop\(\)/);
    assert.match(dom, /club\.guardHostControl\('lights'\)\) vjMacros\.blackout\(\)/);
    assert.match(dom, /guardHostControl\('music'\)/);
    assert.match(dom, /function initRoomGuestLock\(mp\)/);
    assert.match(podcasts, /isFollowingHost/, 'a following guest must not queue its own next episode');
    const director = readFileSync(join(ROOT, 'js/showDirector.js'), 'utf8');
    for (const name of ['triggerShowDrop() {', 'forceMovement(name) {', 'setEnabled(on) {']) {
        assert.match(body(director, name), /this\.follower/, `${name} must refuse a follower`);
    }
});

test('host music updates change the title but never select an artist DJ', () => {
    const { mp, club, socket, window } = connectedController(undefined, { hostId: 'p1' });
    mp.listenAlong = true;
    const djs = [];
    club.setDJ = id => { djs.push(id); return Promise.resolve(true); };
    // Like the real catalogue, an unknown id falls back to the default podcast (whose id differs from the one asked for).
    window.Podcasts = { get: id => (id === 'colourizon' ? { id, dj: 'melera' } : { id: 'resident', dj: 'hernan' }) };
    const url = 'https://mcdn.podbean.com/ep.mp3';
    club.audioElement = { src: url, paused: false, duration: 3000, currentTime: 50, play() { return Promise.resolve(); }, pause() { this.paused = true; } };
    const frame = (podcast, extra = {}) => ({ type: 'music', url, playing: true, position: 50, updatedAt: mp.client.serverNow(), podcast, title: `Episode of ${podcast}`, ...extra });
    socket.receive(frame('colourizon'));
    assert.deepEqual([...djs], [], 'host metadata cannot change the local DJ');
    assert.equal(club.nowPlayingLabel, 'Episode of colourizon');
    socket.receive(frame('resident', { playing: false }));
    assert.deepEqual([...djs], [], 'a paused host cannot change the DJ');
    socket.receive(frame('../nope'));
    socket.receive({ ...frame(null), podcast: null });
    assert.equal(djs.length, 0, 'an unknown or missing podcast leaves the DJ alone');
});

test('the avatar pool is a remembered preference, sent on joining, and a pool change replaces only a look outside it', () => {
    const { mp, storage, ClubMultiplayer } = makeController();
    assert.equal(mp.avatarPool, 'any');
    mp.setAvatarPool('women');
    assert.equal(storage.getItem(ClubMultiplayer.PREFS.avatarPool), 'women');
    mp.setAvatarPool('robots');
    assert.equal(mp.avatarPool, 'any', 'an unknown pool is anyone');
    mp.setAvatarPool('men');
    storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    mp.connect({ room: 'r' });
    const socket = FakeSocket.instances.at(-1);
    assert.match(socket.url, /avatars=men/);
    socket.receive({ type: 'welcome', id: 'me', pid: PID_A, avatar: 'f3', hostId: 'me', peers: [] });
    mp.selfAvatar = 'f3';
    mp.setAvatarPool('men');
    assert.equal(socket.last('avatar').pool, 'men', 'a woman asked to be a man is rerolled');
    const before = socket.sent.filter(m => m.type === 'avatar').length;
    mp.selfAvatar = 'm2';
    mp.setAvatarPool('men');
    mp.setAvatarPool('any');
    assert.equal(socket.sent.filter(m => m.type === 'avatar').length, before, 'a look already in the pool is kept');
    assert.equal(mp.client.avatarPool, 'any');
    mp.rerollAvatar();
    assert.equal(socket.last('avatar').pool, 'any');
    assert.ok(ClubMultiplayer.inPool('f1', 'women') && !ClubMultiplayer.inPool('f1', 'men') && ClubMultiplayer.inPool('m9', 'men'));
});

test('exact character requests survive joining and reconnecting, but self appearance changes only on acknowledgement', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', avatar: 'f8', avatarPool: 'men' });
    for (const id of ['f1', 'f8', 'm1', 'm9']) assert.equal(NetworkClient.isAvatar(id), true);
    for (const id of ['f0', 'f9', 'm0', 'm10', 'F1', 'f1\n', '__proto__', null]) assert.equal(NetworkClient.isAvatar(id), false);
    const errors = [], seen = [];
    client.onError = error => errors.push(error);
    client.onSelfAvatar = avatar => seen.push(avatar);
    const socket = welcomed(client, { avatar: 'f8', avatarSelection: true });
    assert.equal(new URL(socket.url).searchParams.get('avatar'), 'f8');
    assert.equal(client.requestAvatar('men', 'm9'), true);
    assert.deepEqual(socket.last('avatar'), { type: 'avatar', pool: 'men', avatar: 'm9' });
    assert.equal(client.avatar, 'f8', 'do not show a local-only body before the relay agrees');
    socket.receive({ type: 'avatar', id: 'me', avatar: 'm9' });
    assert.equal(client.avatar, 'm9');
    assert.deepEqual(seen, ['f8', 'm9']);
    socket.receive({ type: 'avatar-error', reason: 'rate-limit' });
    assert.equal(errors.at(-1).code, 'avatar-rate-limit');
    assert.equal(client.avatar, 'm9');
    assert.equal(client.requestAvatar('any', '__proto__'), false);
    assert.equal(errors.at(-1).code, 'avatar-unknown-character');
    client.disconnect();
    const again = welcomed(client, { avatar: 'm9', avatarSelection: true });
    assert.equal(new URL(again.url).searchParams.get('avatar'), 'm9');
    client.requestAvatar('any');
    assert.equal(client.preferredAvatar, null);
    assert.equal(again.last('avatar').avatar, undefined, 'random choices clear the exact preference');
    client.disconnect();
});

test('older relays report unsupported exact selection without pretending to change the body', () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example', avatar: 'm9' });
    const errors = [];
    client.onError = error => errors.push(error);
    const socket = welcomed(client, { avatar: 'f3' });
    assert.equal(errors.at(-1).code, 'avatar-unsupported');
    assert.equal(client.avatar, 'f3');
    assert.equal(client.preferredAvatar, 'm9', 'keep the preference for an updated relay');
    assert.equal(client.requestAvatar('any', 'f1'), false);
    assert.equal(socket.last('avatar'), undefined);
    client.disconnect();
});

test('a character changed or cleared while connecting is reconciled after welcome', () => {
    const { NetworkClient } = load();
    for (const next of ['m9', null]) {
        const client = new NetworkClient({ serverUrl: 'wss://relay.example', avatar: 'f3' });
        client.connect();
        const socket = FakeSocket.instances.at(-1);
        client.preferredAvatar = next;
        socket.receive({ type: 'welcome', id: 'me', avatar: 'f3', avatarSelection: true, peers: [] });
        assert.equal(socket.last('avatar').avatar || null, next);
        client.disconnect();
    }
});

test('a default pool adds nothing to the join URL (older relays see the same request as before)', () => {
    const { mp, storage } = makeController();
    storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    mp.connect({ room: 'r' });
    assert.ok(!/avatars=/.test(FakeSocket.instances.at(-1).url));
});

test('a connected guest pings the relay every ten seconds, and stops when it leaves', () => {
    intervals.length = 0;
    const { mp, socket } = connectedController();
    const timer = intervals.find(item => item && item.ms === 10000);
    assert.ok(timer, 'no heartbeat timer');
    timer.fn();
    assert.equal(socket.sent.filter(m => m.type === 'ping').length, 1);
    mp.disconnect();
    assert.equal(intervals.filter(Boolean).length, 0, 'the heartbeat must not outlive the session');
});

test('a guest promoted because the host left is told, and asked for music when nothing is playing', () => {
    const quiet = connectedController(undefined, { hostId: 'p1' });
    const told = [];
    quiet.club.showErrorMessage = message => told.push(message);
    fakeRig(quiet.club);
    quiet.mp._roleApplied = null;
    quiet.mp._syncRole();
    quiet.socket.receive({ type: 'host', id: 'me' });
    assert.match(told.at(-1), /You are now the host\. Pick some music/);

    const playing = connectedController(undefined, { hostId: 'p1' });
    const toasts = [];
    playing.club.showErrorMessage = message => toasts.push(message);
    playing.club.audioElement = { paused: false };
    playing.club._audioKind = 'stream';
    fakeRig(playing.club);
    playing.mp._roleApplied = null;
    playing.mp._syncRole();
    playing.socket.receive({ type: 'host', id: 'me' });
    assert.match(toasts.at(-1), /You control the music and the lights/);
});

test('name tags are a remembered preference, applied to the room on joining and at once when changed', () => {
    const { mp, storage, ClubMultiplayer } = makeController();
    assert.equal(mp.nameTags, true, 'on by default');
    let changes = 0;
    mp.onChange(() => { changes++; });
    mp.setNameTags(false);
    assert.equal(storage.getItem(ClubMultiplayer.PREFS.nameTags), '0');
    assert.equal(changes, 1);
    storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    mp.connect({ room: 'r' });
    assert.deepEqual(plain(mp.manager.calls.filter(c => c[0] === 'nameTags')), [['nameTags', false]], 'joined with tags off');
    mp.setNameTags(true);
    assert.deepEqual(plain(mp.manager.calls.filter(c => c[0] === 'nameTags')).at(-1), ['nameTags', true]);
    const again = makeController({ storage });
    assert.equal(again.mp.nameTags, true);
    storage.setItem(ClubMultiplayer.PREFS.nameTags, '0');
    assert.equal(makeController({ storage }).mp.nameTags, false, 'remembered across sessions');
});

test('a guest who blocks the host is no longer locked out: the host is out of sight, so the music and lights are theirs', () => {
    const { mp, club, socket } = connectedController(undefined, { hostId: 'p1' });
    const calls = fakeRig(club);
    mp._roleApplied = null;
    mp._syncRole();
    const told = [];
    club.showErrorMessage = message => told.push(message);
    assert.equal(mp.following, true);
    assert.equal(club.showDirector.follower, true);
    mp.blockPeer('p1');
    assert.equal(mp.following, false, 'blocking is two-way: no more frames will come from this host');
    assert.equal(club.showDirector.follower, false);
    assert.equal(club.vjDirector.remoteDriven, false);
    assert.match(told.at(-1), /can no longer see the host/);
    assert.ok(!told.some(m => /you are now the host/.test(m)), 'nobody was promoted');
    void calls; void socket;
});

test('a guest whose blocked guest becomes host does not follow them, and does follow a visible new host', () => {
    const { mp, club, socket } = connectedController([{ id: 'p1', pid: PID_B, name: 'Bo' }, { id: 'p2', pid: 'c'.repeat(16), name: 'Cy' }], { hostId: 'p1' });
    fakeRig(club);
    club.showErrorMessage = () => {};
    mp.blockPeer('p2');
    assert.equal(mp.following, true, 'the host is still visible');
    socket.receive({ type: 'host', id: 'p2' });
    socket.receive({ type: 'leave', id: 'p1' });
    assert.equal(mp.following, false, 'the new host is someone this guest blocked');
    mp.unblock('c'.repeat(16));
    socket.receive({ type: 'join', id: 'p2', pid: 'c'.repeat(16), name: 'Cy' });
    assert.equal(mp.following, true, 'visible again: the room\'s host leads again');
});

test('the host looks for a show change at most every 100 ms, never on every render frame', () => {
    const { mp, club } = connectedController();
    fakeRig(club);
    let builds = 0;
    const real = club.vjDirector.colourSnapshot;
    club.vjDirector.colourSnapshot = function () { builds++; return real.call(this); };
    mp._syncShared(1000);                       // first frame: sent
    const afterFirst = builds;
    for (let t = 1300; t < 1400; t += 1000 / 90) mp._syncShared(t);   // ~9 frames at 90 Hz inside one 100 ms window
    assert.ok(builds - afterFirst <= 1, `built ${builds - afterFirst} frames in 100 ms`);
});

// ---- chat, quick phrases and lowering the music for voice ---------------------------------------------------

test('typed chat: sent cleaned, logged for both sides, counted as unread only when it comes from someone else', () => {
    const { mp, socket } = connectedController();
    const shown = [];
    mp.manager.showChat = (id, text) => shown.push([id, text]);
    assert.equal(mp.sendChat('   '), false, 'nothing to send');
    assert.equal(mp.sendChat('hi\u202E  there\n'), true);
    assert.deepEqual(plain(socket.last('chat')), { type: 'chat', text: 'hi there' });
    assert.equal(mp.chat.at(-1).self, true);
    assert.equal(mp.chatUnread, 0, 'my own message is not unread');
    socket.receive({ type: 'chat', id: 'p1', text: 'hello' });
    socket.receive({ type: 'chat', id: 'ghost', text: 'from nobody' });
    assert.equal(mp.chat.at(-1).name, 'Bo');
    assert.equal(mp.chat.at(-1).text, 'hello');
    assert.equal(mp.chatUnread, 1, 'a message from a guest who is not in the room is dropped');
    assert.deepEqual(plain(shown), [['p1', 'hello']], 'and it shows over the sender\'s head');
    mp.markChatRead();
    assert.equal(mp.chatUnread, 0);
    for (let i = 0; i < 80; i++) socket.receive({ type: 'chat', id: 'p1', text: `m${i}` });
    assert.equal(mp.chat.length, mp.constructor.MAX_CHAT_LOG, 'the log is bounded');
});

test('chat and microphone audiences are independent and restricted chat fails closed on old relays', () => {
    const { mp, socket, club } = connectedController([
        { id: 'p1', pid: PID_B, name: 'Bo' }, { id: 'p2', pid: 'c'.repeat(16), name: 'Cy' }
    ], { targetedChat: true }, 'private-123456');
    const errors = [];
    club.showErrorMessage = message => errors.push(message);
    mp.setAudience('chat', ['p1', 'p1', 'missing']);
    mp.setAudience('voice', ['p2']);
    assert.equal(mp.audienceLabel('chat'), 'Bo');
    assert.equal(mp.audienceLabel('voice'), 'Cy');
    assert.equal(mp.sendChat('hi'), true);
    assert.deepEqual(socket.last('chat'), { type: 'chat', text: 'hi', targets: ['p1'] });
    assert.equal(mp.chat.at(-1).restricted, true);
    assert.equal(mp.chat.at(-1).audience, 'Bo');
    socket.receive({ type: 'chat', id: 'p2', text: 'reply', restricted: true });
    assert.equal(mp.chat.at(-1).restricted, true);
    assert.deepEqual(mp.manager.calls.at(-1), ['chat', 'p2', '[Selected recipients] reply']);
    mp.setAudience('chat', []);
    assert.equal(mp.sendChat('empty'), false);
    assert.equal(socket.last('chat').text, 'hi');
    mp.toggleAudiencePeer('chat', 'p2');
    mp.client.targetedChat = false;
    assert.equal(mp.sendChat('old relay'), false);
    assert.match(errors.at(-1), /relay needs an update/);
    assert.equal(socket.last('chat').text, 'hi');
    mp.setAudience('chat', null);
    assert.equal(mp.sendChat('public'), true);
    assert.deepEqual(socket.last('chat'), { type: 'chat', text: 'public' });
    assert.deepEqual(plain(mp.voiceAudience), ['p2']);
});

test('public rooms reject selected chat and voice audiences without changing the room-wide defaults', () => {
    const { mp, club } = connectedController();
    const errors = [];
    club.showErrorMessage = message => errors.push(message);
    assert.equal(mp.canRestrictAudience(), false);
    assert.equal(mp.setAudience('chat', ['p1']), false);
    assert.equal(mp.setAudience('voice', []), false);
    assert.equal(mp.chatAudience, null);
    assert.equal(mp.voiceAudience, null);
    assert.match(errors.at(-1), /private rooms/i);
});

test('departure, reconnect and room changes never broaden a restricted audience', () => {
    const { mp, socket, club } = connectedController(undefined, { targetedChat: true }, 'private-654321');
    club.showErrorMessage = () => {};
    mp.setAudience('chat', ['p1']);
    mp.setAudience('voice', ['p1']);
    socket.receive({ type: 'leave', id: 'p1' });
    assert.deepEqual(plain(mp.chatAudience), []);
    assert.deepEqual(plain(mp.voiceAudience), []);
    assert.equal(mp.sendChat('nobody'), false);
    socket.receive({ type: 'join', id: 'new', name: 'Bo', pid: PID_B });
    assert.equal(mp.client.voiceAudience.has('new'), false);
    mp.setAudience('chat', ['new']);
    mp.setAudience('voice', ['new']);
    socket.close(1006);
    assert.equal(mp.chatAudience.length, 0);
    assert.equal(mp.voiceAudience.length, 0);
    mp.disconnect();
    mp.connect({ room: 'another' });
    assert.equal(mp.chatAudience, null, 'public rooms reset chat to the room-visible default');
    assert.equal(mp.voiceAudience, null, 'public rooms reset voice to the room-visible default');
    assert.equal(mp.client.voiceAudience, null);
});

test('a failed microphone restriction closes that voice connection and reports the error without touching music', async () => {
    const { NetworkClient } = load();
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    welcomed(client, { peers: [{ id: 'p1', name: 'Bo' }] });
    const sender = { track: {}, replaceTrack: async () => { throw new Error('replacement failed'); } };
    const pc = { getSenders: () => [sender], close() { this.closed = true; } };
    const musicPc = {};
    Object.assign(client.peers.get('p1'), { pc, musicPc });
    const errors = [];
    client.onError = error => errors.push(error.message);
    client.setVoiceAudience([]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pc.closed, true);
    assert.equal(client.peers.get('p1').pc, null);
    assert.equal(client.peers.get('p1').musicPc, musicPc);
    assert.match(errors[0], /Could not update microphone recipients: replacement failed/);
});

test('microphone tracks follow recipients before capture, through late joins and changes without closing incoming voice or music', async () => {
    const { NetworkClient, context } = load();
    class VoiceConnection {
        constructor() { this.senders = []; this.closed = false; }
        addEventListener() {}
        addTrack(track) {
            const sender = { track, replaceTrack: async next => { sender.track = next; } };
            this.senders.push(sender);
            return sender;
        }
        getSenders() { return this.senders; }
        removeTrack(sender) { sender.track = null; }
        close() { this.closed = true; }
    }
    context.RTCPeerConnection = VoiceConnection;
    const track = { stop() {} };
    context.navigator = { mediaDevices: { getUserMedia: async () => ({
        getTracks: () => [track],
        getAudioTracks: () => [track]
    }) } };
    const client = new NetworkClient({ serverUrl: 'wss://relay.example' });
    const socket = welcomed(client, { peers: [{ id: 'p1', name: 'Bo' }, { id: 'p2', name: 'Cy' }] });
    client.setVoiceAudience(['p1']);
    await client.enableVoice();
    const sending = id => !!client.peers.get(id).pc?.getSenders().some(s => s.track);
    assert.equal(sending('p1'), true);
    assert.equal(sending('p2'), false);
    socket.receive({ type: 'join', id: 'p3', name: 'Dee' });
    assert.equal(sending('p3'), false);
    const incoming = client._createPeerConnection('p2');
    const music = { sentinel: true };
    client.peers.get('p1').musicPc = music;
    const first = client.peers.get('p1').pc;
    client.setVoiceAudience(['p2']);
    assert.equal(sending('p1'), false);
    assert.equal(first.closed, false);
    assert.equal(sending('p2'), true);
    assert.equal(client.peers.get('p2').pc, incoming);
    assert.equal(client.peers.get('p1').musicPc, music);
    client.setVoiceAudience([]);
    for (const id of client.peers.keys()) assert.equal(sending(id), false);
    assert.equal(client.micEnabled, true, 'capture remains available for a later recipient');
    client.setVoiceAudience(null);
    for (const id of client.peers.keys()) assert.equal(sending(id), true);
});

test('a new room starts a new conversation, and chat needs a room', () => {
    const { mp, socket, storage } = connectedController();
    socket.receive({ type: 'chat', id: 'p1', text: 'hello' });
    mp.disconnect();
    assert.equal(mp.sendChat('anyone?'), false);
    storage.setItem('vrclub.networkServerUrl', 'wss://relay.example');
    mp.connect({ room: 'other' });
    assert.deepEqual(plain(mp.chat), []);
    assert.equal(mp.chatUnread, 0);
});

test('the music is lowered while my mic is on or someone talks, held briefly, and only if the guest wants it', () => {
    const { mp, club } = connectedController();
    const calls = [];
    club.setVoiceDuck = on => { calls.push(on); return on; };
    let speaking = false;
    mp.manager.anyoneSpeaking = () => speaking;
    mp._updateVoiceDuck(1000);
    assert.equal(calls.at(-1), false);
    speaking = true;
    mp._updateVoiceDuck(1100);
    assert.equal(calls.at(-1), true, 'someone is talking');
    speaking = false;
    mp._updateVoiceDuck(1100 + mp.constructor.DUCK_HOLD_MS - 100);
    assert.equal(calls.at(-1), true, 'held between sentences');
    mp._updateVoiceDuck(1100 + mp.constructor.DUCK_HOLD_MS + 100);
    assert.equal(calls.at(-1), false, 'and released after the hold');
    mp.client.micEnabled = true;
    mp._updateVoiceDuck(5000);
    assert.equal(calls.at(-1), true, 'my own mic is on');
    mp.setDuckForVoice(false);
    assert.equal(calls.at(-1), false, 'switching it off brings the music back at once');
    mp._updateVoiceDuck(6000);
    assert.equal(calls.at(-1), false);
    assert.equal(mp.storage.getItem(mp.constructor.PREFS.duckForVoice), '0');
});

test('optional nearby clarity uses gentler distance-weighted ducking and leaves standard mode intact', () => {
    const { mp, club } = connectedController();
    const calls = [];
    let mode = 'nearby', strength = 1;
    club.getVoiceClarityMode = () => mode;
    club.nearbyVoiceActivity = () => strength;
    club.setVoiceDuck = (active, level) => calls.push({ active, level });
    mp._updateVoiceDuck(1000);
    assert.deepEqual(calls.at(-1), { active: true, level: 0.55 });
    strength = 0;
    mp._updateVoiceDuck(1100);
    assert.deepEqual(calls.at(-1), { active: true, level: 0.55 });
    mp._updateVoiceDuck(1000 + mp.constructor.DUCK_HOLD_MS + 1);
    assert.equal(calls.at(-1).active, false);
    mode = 'standard';
    mp.client.micEnabled = true;
    mp._updateVoiceDuck(5000);
    assert.deepEqual(calls.at(-1), { active: true, level: undefined });
});

test('leaving the room always brings the music back up', () => {
    const { mp, club } = connectedController();
    const calls = [];
    club.setVoiceDuck = on => { calls.push(on); return on; };
    mp.disconnect();
    assert.equal(calls.at(-1), false);
});

test('the status line speaks plainly, and a private room is named by its code', () => {
    const { mp } = connectedController([], { hostId: 'me' });
    assert.match(mp.statusText(), /nobody else yet/);
    assert.equal(mp.roomLabel('private-482913'), 'private room 482 913');
    assert.equal(mp.roomLabel('lobby'), 'room "lobby"');
    const fresh = makeController();
    assert.equal(fresh.mp.statusText(), 'Not in a room');
});

test('quick phrases fit the VR keyboard-free chat page', () => {
    const { ClubMultiplayer, NetworkClient } = load();
    assert.ok(ClubMultiplayer.QUICK_PHRASES.length <= 10, 'the chat page has ten slots beside BACK and CLOSE');
    for (const phrase of ClubMultiplayer.QUICK_PHRASES) assert.equal(NetworkClient.cleanChat(phrase), phrase);
    for (const emoji of ClubMultiplayer.EMOJI) assert.ok(ClubMultiplayer.EMOJI_NAMES[emoji], `${emoji} has a name`);
});
