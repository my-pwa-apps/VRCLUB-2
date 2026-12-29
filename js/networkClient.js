'use strict';
/**
 * Realtime presence, voice and shared-music client for a VR Club session.
 *
 * Talks to a Cloudflare Worker (Durable Object) that relays small JSON messages
 * over one WebSocket per room - see worker/src/index.js for the exact protocol
 * and the server side of every message type used below. Voice audio is never
 * sent through the Worker: once two peers are in the same room this class
 * negotiates a direct WebRTC connection between their browsers (mesh - every
 * mic-enabled guest connects to their selected recipients) and the Worker only relays
 * the SDP/ICE signaling needed to set that connection up.
 * Explicit SFU welcomes instead delegate media to SFUClient: a single upstream
 * per source and aggregated, individually mapped receiving tracks. Failure in that
 * mode never starts mesh connections.
 *
 * Deliberately has no Babylon.js dependency: `js/avatarManager.js` (and
 * `js/club/07-animation-core.js`) turn these events into scene visuals and
 * spatialised audio, but this class itself only deals with the network.
 */
class NetworkClient {
    static sanitizeUploadedAvatar(value) {
        if (value === null || value === undefined) return null;
        if (!value || typeof value !== 'object' || !/^[0-9a-f]{64}$/.test(value.hash) ||
            !Number.isInteger(value.bytes) || value.bytes < 28 || value.bytes > 8 * 1024 * 1024) return undefined;
        try {
            return { hash: value.hash, bytes: value.bytes, appearance: window.CustomAvatarAppearance.sanitize(value.appearance) };
        } catch (error) {
            console.warn('Invalid uploaded avatar metadata:', error);
            return undefined;
        }
    }
    static ICE_SERVERS = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
    ];

    // Application close codes sent by worker/src/index.js.
    static CLOSE_ROOM_FULL = 4003;
    static CLOSE_FLOODING = 4008;
    static CLOSE_KICKED = 4010;
    static CLOSE_BANNED = 4011;
    static CLOSE_LOCKED = 4012;

    /** What the user is told when the relay ends the session for a reason that retrying would not fix. */
    static CLOSE_MESSAGES = Object.freeze({
        4003: 'That room is full. Try another room code.',
        4008: 'Disconnected by the relay for sending too many messages.',
        4010: 'The host removed you from the room. You can join again.',
        4011: 'The host banned you from this room.',
        4012: 'That room is locked by its host.'
    });

    /** Only network-reachable URLs may be shared; a host's blob:/data: URL is meaningless to guests. */
    static isShareableMusicUrl(url) {
        if (typeof url !== 'string') return false;
        try {
            const parsed = new URL(url);
            return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
        } catch {
            return false;
        }
    }

    static MAX_CHAT_LENGTH = 200;
    /** Restroom stall doors the room shares (the relay's MAX_DOORS). */
    static MAX_DOORS = 2;
    static AVATAR_POOLS = Object.freeze(['any', 'women', 'men']);
    static isAvatar(value) { return typeof value === 'string' && value.length === 2 && /^(?:f[1-8]|m[1-9])$/.test(value); }
    /** Same strict wardrobe allow-list as the relay. Undefined is invalid; null explicitly clears. */
    static sanitizeAppearance(value, avatar = value?.base) {
        if (value === null) return null;
        const keys = ['v', 'base', 'hair', 'outfit', 'skin', 'hairColor', 'top', 'bottom'];
        const accessories = {
            glasses: ['none', 'round', 'square', 'heart', 'star', 'sunglasses'],
            facialHair: ['none', 'stubble', 'beard'],
            hat: ['none', 'cap', 'beanie', 'fedora', 'bucket']
        };
        const footwear = { shoes: ['original', 'loafers', 'pumps', 'heels'], legwear: ['bare', 'sheer-black', 'sheer-nude'] };
        if (value?.v >= 2) keys.push(...Object.keys(accessories));
        if (value?.v === 3) keys.push(...Object.keys(footwear));
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key)) ||
            ![1, 2, 3].includes(value.v) || !NetworkClient.isAvatar(value.base) || value.base !== avatar ||
            !(value.v >= 2 ? ['original', 'short', 'long', 'bald'] : ['original', 'short', 'long']).includes(value.hair) ||
            !['original', 'casual', 'smart'].includes(value.outfit)) return undefined;
        const result = { v: value.v, base: value.base, hair: value.hair, outfit: value.outfit };
        for (const key of ['skin', 'hairColor', 'top', 'bottom']) {
            if (typeof value[key] !== 'string' || value[key].length !== 7 || !/^#[0-9a-f]{6}$/i.test(value[key])) return undefined;
            result[key] = value[key].toLowerCase();
        }
        if (value.v >= 2) for (const [key, options] of Object.entries(accessories)) {
            if (value.v === 2 && key === 'facialHair' && ['moustache', 'handlebar'].includes(value[key])) {
                result[key] = 'none';
                continue;
            }
            if (value.v === 2 && key === 'hat' && value[key] === 'party') {
                result[key] = 'bucket';
                continue;
            }
            if (!options.includes(value[key])) return undefined;
            result[key] = value[key];
        }
        if (value.v === 3) for (const [key, options] of Object.entries(footwear)) {
            if (!options.includes(value[key])) return undefined;
            result[key] = value[key];
        }
        return result;
    }
    /** What the relay will keep of a message (it applies the same rule): no control characters, at most 200 code points. */
    static cleanChat(value) {
        if (typeof value !== 'string') return '';
        const cleaned = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
        return Array.from(cleaned).slice(0, NetworkClient.MAX_CHAT_LENGTH).join('');
    }

    static GESTURES = Object.freeze(['wave', 'nod', 'dance', 'stop']);
    static PID = /^[0-9a-f]{16}$/;
    static MAX_BLOCKED = 64;
    static REPORT_REASONS = Object.freeze(['harassment', 'grooming', 'sexual-content', 'hate', 'unwanted-contact', 'impersonation', 'other']);

    /**
     * @param {object} options
     * @param {string} options.serverUrl  wss:// relay
     * @param {string} [options.room]
     * @param {string} [options.name]
     * @param {string} [options.uid]      this browser's secret id (the relay hashes it into the public `pid`)
     * @param {'any'|'women'|'men'} [options.avatarPool] which of the random people this guest may be
     * @param {object|null} [options.appearance] complete v1 wardrobe, paired with its exact base on join/reconnect
     * @param {string[]} [options.blocked] public ids to keep invisible, from the user's saved block list
     */
    constructor({ serverUrl, room = 'lobby', eventId = null, name = 'Guest', uid = null, blocked = [], avatarPool = 'any', avatar = null, appearance = null,
        voiceActivityContext = null, venue = 'nocturne' } = {}) {
        this.serverUrl = serverUrl;
        this.venue = venue;
        this.eventId = eventId;
        this.liveEventsSupported = false;
        this.liveEvent = null;
        this._eventRequests = new Map();
        this._eventRequestId = 0;
        this.room = String(room || 'lobby').slice(0, 64);
        this.name = String(name || 'Guest').slice(0, 32);
        /** Which people this guest may be handed: 'any', 'women' or 'men'. */
        this.avatarPool = NetworkClient.AVATAR_POOLS.includes(avatarPool) ? avatarPool : 'any';
        this.preferredAvatar = NetworkClient.isAvatar(avatar) ? avatar : null;
        this._preferredAppearance = NetworkClient.sanitizeAppearance(appearance, this.preferredAvatar || appearance?.base) || null;
        if (this._preferredAppearance) Object.freeze(this._preferredAppearance);
        this._appearancePreferenceSet = appearance !== null;
        if (this._preferredAppearance) this.preferredAvatar = this._preferredAppearance.base;
        this.avatarSelectionSupported = false;
        this.appearanceSelectionSupported = false;
        this.appearanceAccessoriesSupported = false;
        this.appearanceFootwearSupported = false;
        this.uid = typeof uid === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(uid) ? uid : null;
        /** @type {Set<string>} */
        this.blockedPids = new Set((blocked || []).filter(pid => NetworkClient.PID.test(pid)).slice(0, NetworkClient.MAX_BLOCKED));

        this.selfId = null;
        this.selfPid = null;
        this.avatar = null;
        this.selfAppearance = null;
        this.locked = false;
        this.hostId = null;
        /** Relay clock minus this browser's clock (ms), from the welcome: shared timestamps are read through it. */
        this.serverOffset = 0;
        this.worldClock = null;
        this._pingSentAt = null;
        /** Set by ClubMultiplayer: adds what only it knows (the podcast, the title) to every shared track state. */
        this.musicDecorator = null;
        this.status = 'idle'; // idle | connecting | connected | disconnected | error
        /** @type {Map<string, {name:string, pid:string|null, avatar:string|null, appearance:object|null, state:object|null, pc:RTCPeerConnection|null}>} */
        this.peers = new Map();

        this.micStream = null;
        this.micEnabled = false;
        this._micPending = null;
        this._cancelMicCapture = null;
        this._voiceEpoch = 0;
        this._voiceActivityContext = voiceActivityContext && voiceActivityContext.state !== 'closed' &&
            typeof voiceActivityContext.createMediaStreamSource === 'function' &&
            typeof voiceActivityContext.createAnalyser === 'function' ? voiceActivityContext : null;
        this._voiceActivityContextOwned = false;
        this._voiceActivitySource = null;
        this._voiceActivityAnalyser = null;
        this._voiceActivitySamples = null;
        this._voiceActivityBytes = null;
        this._voiceActivityTimer = null;
        this._voiceTrackListeners = [];
        this._localSpeaking = false;
        this.localVoiceActivity = 0;
        this.localVoiceActivityAvailable = false;
        this.voiceAudience = null;
        this.targetedChat = false;
        this.hostTransferSupported = false;
        this.vjPassSupported = false;
        this.moderatorRoleSupported = false;
        this.moderatorId = null;
        this.vjId = null;
        this.sharedWaterSupported = false;
        this.waterClinkSupported = false;
        this.musicStream = null;
        this.musicState = null;
        this.musicListening = false;
        this.mediaTransport = 'mesh';
        this.restroomInteractionsSupported = false;
        this.sfu = null;
        this.capacity = 8;

        this.ws = null;
        this._closedByUser = false;
        this._reconnectAttempts = 0;
        this._reconnectTimer = null;
        this._hasConnected = false;

        // Assigned by the caller (AvatarManager / ui-init.js). Defaulted to no-ops
        // so every internal call site doesn't need an existence guard.
        this.onStatusChange = () => {};
        this.onPeerJoin = () => {};
        this.onPeerState = () => {};
        this.onPeerLeave = () => {};
        this.onPeerAvatar = () => {};
        this.onSelfAvatar = () => {};
        this.onSelfAppearance = () => {};
        this.onPeerAppearance = () => {};
        this.onEmoji = () => {};
        this.onGesture = () => {};
        this.onMusic = () => {};
        this.onHostChange = () => {};
        this.onRoom = () => {};
        this.onShow = () => {};
        /** The room's hand-operated doors: the whole list on joining, then one change at a time (index, shut). */
        this.onDoors = () => {};
        this.onDoor = () => {};
        this.onRestroom = () => {};
        this.onVJPass = () => {};
        this.onModerator = () => {};
        this.onWater = () => {};
        this.onWaterClink = () => {};
        this.onChat = () => {};
        this.onModerationReport = () => {};
        this.onRemoteStream = () => {};
        this.onMusicBroadcast = () => {};
        this.onRemoteMusic = () => {};
        this.onVoiceChange = () => {};
        this.onLocalSpeakingChange = () => {};
        this.onError = () => {};
        this.onLiveEvent = () => {};
    }

    get connected() { return this.status === 'connected'; }
    get peerCount() { return this.peers.size; }
    /** True when recent samples from this guest's active microphone exceed the speech RMS threshold. */
    get localSpeaking() { return this._localSpeaking; }
    isHost() { return !!this.selfId && this.selfId === this.hostId; }
    canModerate() { return this.connected && (this.isHost() || (this.moderatorRoleSupported && this.selfId === this.moderatorId)); }
    get preferredAppearance() { return this._preferredAppearance; }
    set preferredAppearance(value) { this.setPreferredAppearance(value); }
    /** Reuse the club's AudioContext for local mic activity sampling when available. */
    setVoiceActivityContext(context) {
        const selected = context && context.state !== 'closed' &&
            typeof context.createMediaStreamSource === 'function' && typeof context.createAnalyser === 'function'
            ? context : null;
        if (this.micStream) {
            this._stopVoiceActivityMeter();
            this._voiceActivityContext = selected;
            this._startVoiceActivityMeter(this.micStream);
        } else {
            this._voiceActivityContext = selected;
        }
        return !!this._voiceActivityContext;
    }
    /** Save a validated preference for the next join, without claiming a room update. */
    setPreferredAppearance(value) {
        const appearance = NetworkClient.sanitizeAppearance(value);
        if (appearance === undefined) {
            this._reportAppearanceError('invalid');
            return false;
        }
        this._preferredAppearance = appearance && Object.freeze(appearance);
        this._appearancePreferenceSet = true;
        if (appearance) this.preferredAvatar = appearance.base;
        return true;
    }

    eventCommand(action, title) {
        if (!this.connected || !this.liveEventsSupported) return Promise.reject(new Error('This relay does not support live audio events. Update the relay first.'));
        if (!['create', 'info', 'rotate', 'end'].includes(action)) return Promise.reject(new Error('Unknown live event action.'));
        const request = ++this._eventRequestId;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this._eventRequests.delete(request);
                reject(new Error('The live event request timed out. Check its status before trying again.'));
            }, 15000);
            this._eventRequests.set(request, { resolve, reject, timer });
            this._send({ type: 'event', request, action, ...(typeof title === 'string' ? { title: title.slice(0, 120) } : {}) });
        });
    }

    _cancelEventRequests() {
        for (const pending of this._eventRequests.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error('The room disconnected before confirming the live event request.'));
        }
        this._eventRequests.clear();
        this.liveEvent = null;
        this.liveEventsSupported = false;
    }

    connect() {
        if (this.ws || this._opening || this._reconnectTimer !== null) return;
        this._closedByUser = false;
        this._reconnectAttempts = 0;
        this._hasConnected = false;
        this._setStatus('connecting');
        this._open();
    }

    disconnect() {
        this.avatarAssetToken = null;
        this.uploadedAvatarsSupported = false;
        this.selfUploadedAvatar = null;
        this._cancelEventRequests();
        this._closedByUser = true;
        this._openRevision = (this._openRevision || 0) + 1;
        this._opening = false;
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
        if (this.sfu) this.sfu.dispose();
        this.sfu = null;
        this.disableVoice();
        this.resetMusic();
        this._dropAllPeers();
        this.selfId = null;
        this.selfPid = null;
        this.avatar = null;
        this.selfAppearance = null;
        this.appearanceSelectionSupported = false;
        this.appearanceAccessoriesSupported = false;
        this.appearanceFootwearSupported = false;
        this.locked = false;
        this.hostId = null;
        if (this.ws) {
            const socket = this.ws;
            this.ws = null;
            try { socket.close(); } catch { /* ignore */ }
        }
        this._setStatus('disconnected');
    }

    dispose() { this.disconnect(); }

    async _open() {
        const revision = this._openRevision = (this._openRevision || 0) + 1;
        let serverUrl = this.serverUrl;
        const relayRoom = window.Venues ? window.Venues.relayRoom(this.venue, this.room) : this.room;
        if (relayRoom === 'private-000032') {
            this._opening = true;
            try {
                if (!window.VRPayment?.prepareDevRoom) throw new Error('Update the club app before joining DEV room 000032.');
                serverUrl = await window.VRPayment.prepareDevRoom(serverUrl);
            } catch (error) {
                if (this._openRevision !== revision || this._closedByUser) return;
                this._opening = false;
                this.disableVoice();
                this._setStatus('error');
                this.onError(error);
                return;
            }
            if (this._openRevision !== revision || this._closedByUser) return;
            this._opening = false;
        }
        let url;
        try {
            url = new URL(serverUrl);
        } catch {
            this._setStatus('error');
            this.onError(new Error('Invalid multiplayer server URL'));
            return;
        }
        url.searchParams.set('room', relayRoom);
        // The relay's own room name, for requests that name the room (the welcome confirms it).
        this.relayRoom = relayRoom;
        if (this.eventId) {
            url.searchParams.set('event', this.eventId);
            url.searchParams.delete('room');
        } else {
            url.searchParams.delete('event');
        }
        url.searchParams.set('name', this.name);
        if (this.uid) url.searchParams.set('uid', this.uid);
        if (this.avatarPool !== 'any') url.searchParams.set('avatars', this.avatarPool);
        this._joiningAvatar = this.preferredAvatar;
        if (this.preferredAvatar) url.searchParams.set('avatar', this.preferredAvatar);
        else url.searchParams.delete('avatar');
        // Negotiate newer wardrobes after welcome so old relays can advertise their capabilities first.
        this._joiningAppearance = JSON.stringify(this.preferredAppearance?.v >= 2 ? null : this.preferredAppearance);
        if (!(this.preferredAppearance?.v >= 2) && this._appearancePreferenceSet &&
            (!this.preferredAppearance || this.preferredAppearance.base === this.preferredAvatar)) {
            url.searchParams.set('appearance', this._joiningAppearance);
        } else {
            url.searchParams.delete('appearance');
        }
        url.searchParams.set('poseBatch', '1');
        url.searchParams.set('sfu', '1');

        let ws;
        try {
            ws = new WebSocket(url.toString());
        } catch (err) {
            this._setStatus('error');
            this.onError(err);
            return;
        }
        this.ws = ws;

        ws.addEventListener('message', (evt) => {
            if (this.ws === ws) this._onMessage(evt);
        });
        ws.addEventListener('close', (evt) => {
            if (this.ws === ws) this._onSocketClosed(evt);
        });
        ws.addEventListener('error', () => { /* the close event follows and handles cleanup */ });
    }

    /** Tells listeners every known peer is gone (their ids die with this socket). */
    _dropAllPeers() {
        for (const id of [...this.peers.keys()]) {
            this._teardownPeerConnection(id, false);
            this.onPeerLeave(id);
        }
        this.peers.clear();
    }

    _onSocketClosed(evt) {
        this.avatarAssetToken = null;
        this.uploadedAvatarsSupported = false;
        this.selfUploadedAvatar = null;
        this._cancelEventRequests();
        this.ws = null;
        this.appearanceSelectionSupported = false;
        this.appearanceAccessoriesSupported = false;
        this.appearanceFootwearSupported = false;
        if (this.sfu) this.sfu.dispose();
        this.sfu = null;
        this.resetMusic();
        // The relay assigns a fresh id per connection, so peers from this socket can
        // never be matched again after a reconnect - without this their avatars and
        // voice nodes stayed in the scene as frozen duplicates.
        this._dropAllPeers();

        if (this._closedByUser) {
            this._setStatus('disconnected');
            return;
        }
        const code = evt && evt.code;
        if (NetworkClient.CLOSE_MESSAGES[code]) {
            // Terminal: release the microphone. The panel shows the mic as off and
            // disables the button, so a live capture here could never be stopped.
            this.disableVoice();
            this._setStatus('error');
            const error = new Error(NetworkClient.CLOSE_MESSAGES[code]);
            error.code = code;
            this.onError(error);
            return;
        }
        if (!this._hasConnected || this._reconnectAttempts >= 3) {
            this.disableVoice();
            this._setStatus('error');
            this.onError(new Error('Cannot reach multiplayer relay. Start the relay or check its URL, then click Connect to retry.'));
            return;
        }
        this._setStatus('connecting');
        const delay = Math.min(10000, 1000 * (2 ** this._reconnectAttempts++));
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null;
            if (!this._closedByUser) this._open();
        }, delay);
    }

    _setStatus(status) {
        this.status = status;
        this.onStatusChange(status);
    }

    _send(obj) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try { this.ws.send(JSON.stringify(obj)); return true; } catch { return false; }
        }
        return false;
    }

    _reportAvatarError(reason) {
        const messages = {
            unsupported: 'This relay needs an update to use your selected character online. Your saved choice is kept.',
            'rate-limit': 'Please wait a moment, then select your character again.',
            'unknown-character': 'That character is not supported by this relay.',
            disconnected: 'Your character is saved, but the room connection was lost. Reconnect to apply it online.'
        };
        this.onError(Object.assign(new Error(messages[reason]), { code: `avatar-${reason}` }));
    }
    _reportAppearanceError(reason) {
        const messages = {
            unsupported: 'This relay needs an update to share your wardrobe. Your saved wardrobe is kept.',
            invalid: 'That wardrobe is invalid or does not match the selected character.',
            'rate-limit': 'Please wait a moment, then apply your wardrobe again.',
            disconnected: 'Your wardrobe is saved, but the room connection was lost. Reconnect to apply it online.'
        };
        this.onError(Object.assign(new Error(messages[reason]), { code: `appearance-${reason}` }));
    }

    _onMessage(evt) {
        let msg;
        try { msg = JSON.parse(evt.data); } catch { return; }
        if (!msg || typeof msg.type !== 'string') return;

        switch (msg.type) {
            case 'welcome':
                if (typeof msg.room === 'string' && this.eventId && window.Venues &&
                    !window.Venues.acceptsRoom(this.venue, msg.room.slice(0, 64))) {
                    // A live event lives in one venue's hall; another venue's coordinates would put guests in walls.
                    this.disconnect();
                    this._setStatus('error');
                    this.onError(new Error('This live event is in another venue. Choose that venue on the start screen and open the invitation again.'));
                    break;
                }
                this._hasConnected = true;
                this._reconnectAttempts = 0;
                this.selfId = msg.id;
                if (typeof msg.room === 'string') {
                    const joined = msg.room.slice(0, 64);
                    this.relayRoom = joined;
                    this.room = window.Venues?.localRoom(this.venue, joined) ?? joined;
                }
                this.liveEventsSupported = msg.liveEvents === true;
                this.liveEvent = msg.liveEvent || null;
                this.selfPid = NetworkClient.PID.test(msg.pid) ? msg.pid : null;
                this.avatar = typeof msg.avatar === 'string' ? msg.avatar : null;
                this.avatarSelectionSupported = msg.avatarSelection === true;
                this.appearanceSelectionSupported = msg.appearanceSelection === true;
                this.appearanceAccessoriesSupported = msg.appearanceAccessories === true;
                this.appearanceFootwearSupported = msg.appearanceFootwear === true;
                this.uploadedAvatarsSupported = msg.uploadedAvatars === true;
                this.avatarAssetToken = this.uploadedAvatarsSupported && typeof msg.avatarAssetToken === 'string'
                    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(msg.avatarAssetToken) ? msg.avatarAssetToken : null;
                this.selfAppearance = NetworkClient.sanitizeAppearance(msg.appearance, this.avatar) || null;
                this.hostId = msg.hostId;
                this.capacity = Number.isInteger(msg.capacity) && msg.capacity >= 8 && msg.capacity <= 32 ? msg.capacity : 8;
                this.mediaTransport = msg.mediaTransport === 'sfu' ? 'sfu' : 'mesh';
                if (this.mediaTransport === 'sfu') {
                    if (typeof window.SFUClient !== 'function') {
                        this.disconnect();
                        this.onError(new Error('This room requires the SFU media client. Reload the app.'));
                        break;
                    }
                    this.sfu = new window.SFUClient(this);
                }
                this.targetedChat = msg.targetedChat === true;
                this.hostTransferSupported = msg.hostTransfer === true;
                this.vjPassSupported = msg.vjPass === true;
                this.moderatorRoleSupported = msg.moderatorRole === true;
                this.moderatorId = this.moderatorRoleSupported && typeof msg.moderatorId === 'string' ? msg.moderatorId : null;
                this.vjId = this.vjPassSupported && typeof msg.vjId === 'string' ? msg.vjId : null;
                this.sharedWaterSupported = msg.sharedWater === true;
                this.waterClinkSupported = msg.waterClink === true;
                this.locked = !!msg.locked;
                const skew = Number(msg.serverTime) - Date.now();
                this.serverOffset = Number.isFinite(skew) ? skew : 0;
                const world = msg.world;
                this.worldClock = world && world.v === 1 && Number.isInteger(world.seed) &&
                    world.seed >= 0 && world.seed <= 0xffffffff && Number.isFinite(world.startedAt) &&
                    world.startedAt > 0 && world.startedAt <= msg.serverTime && Number.isFinite(msg.serverTime)
                    ? { startedAt: world.startedAt, seed: world.seed, at: performance.now(),
                        elapsed: (msg.serverTime - world.startedAt) / 1000 } : null;
                this._setStatus('connected');
                // Tell the relay who to keep invisible before anything else happens; it hides them again with a `leave`.
                if (this.blockedPids.size) this._send({ type: 'blocklist', pids: [...this.blockedPids] });
                if (this.avatar) this.onSelfAvatar(this.avatar, this.selfAppearance);
                this.onSelfAppearance(this.selfAppearance);
                if (this._appearancePreferenceSet && (!this.appearanceSelectionSupported ||
                    (this.preferredAppearance?.v >= 2 && !this.appearanceAccessoriesSupported) ||
                    (this.preferredAppearance?.v === 3 && !this.appearanceFootwearSupported))) {
                    this._reportAppearanceError('unsupported');
                } else if (this.appearanceSelectionSupported &&
                    (JSON.stringify(this.preferredAppearance) !== this._joiningAppearance ||
                        (this.preferredAppearance && JSON.stringify(this.preferredAppearance) !== JSON.stringify(this.selfAppearance)))) {
                    this.selectAppearance(this.preferredAppearance);
                } else if (this.preferredAvatar && !this.avatarSelectionSupported) {
                    this._reportAvatarError('unsupported');
                } else if (this.avatarSelectionSupported &&
                    ((this.preferredAvatar && this.preferredAvatar !== this.avatar) || this.preferredAvatar !== this._joiningAvatar)) {
                    this.requestAvatar(this.avatarPool, this.preferredAvatar);
                }
                for (const peer of msg.peers || []) this._addPeer(peer);
                this.onVJPass(this.vjId);
                this.onModerator(this.moderatorId);
                this.onWater(this.sharedWaterSupported ? msg.water : []);
                if (this.liveEvent) this.onLiveEvent(this.liveEvent);
                if (msg.music) this.onMusic(msg.music);
                if (msg.show) this.onShow(msg.show);
                if (Array.isArray(msg.doors)) this.onDoors(msg.doors.slice(0, NetworkClient.MAX_DOORS).map(shut => shut === true));
                this.restroomInteractionsSupported = msg.restroomInteractions === true;
                if (this.restroomInteractionsSupported) this.onRestroom(msg.restroom);
                this.onHostChange(this.hostId);
                this.onRoom(this.locked);
                if (this.sfu) {
                    this.sfu.control();
                    if (this.micEnabled) void this.sfu.publish('voice', this.micStream);
                }
                break;

            case 'event-state':
                this.liveEvent = msg.event || null;
                this.onLiveEvent(this.liveEvent);
                break;

            case 'event-result': {
                const pending = this._eventRequests.get(msg.request);
                if (!pending) break;
                this._eventRequests.delete(msg.request);
                clearTimeout(pending.timer);
                if (msg.error) pending.reject(new Error(msg.error));
                else {
                    if (msg.event) {
                        this.liveEvent = msg.event;
                        this.onLiveEvent(this.liveEvent);
                    }
                    pending.resolve(msg);
                }
                break;
            }

            case 'pong': {
                const now = performance.now(), rtt = now - msg.time;
                if (this.worldClock && msg.time === this._pingSentAt && rtt >= 0 && rtt < 10000 &&
                    Number.isFinite(msg.serverTime) && msg.serverTime >= this.worldClock.startedAt) {
                    this.worldClock.elapsed = (msg.serverTime - this.worldClock.startedAt + rtt / 2) / 1000;
                    this.worldClock.at = now;
                    this._pingSentAt = null;
                }
                break;
            }

            case 'join':
                this._addPeer(msg);
                break;

            case 'leave':
                if (!this.peers.has(msg.id)) break;
                this._teardownPeerConnection(msg.id, false);
                this.peers.delete(msg.id);
                this.onPeerLeave(msg.id);
                break;

            case 'state': {
                // Only peers announced by welcome/join. A stray frame from a session the
                // relay already dropped would otherwise create an avatar that no later
                // `leave`, disconnect or reconnect ever removes.
                const peer = this.peers.get(msg.id);
                if (!peer) break;
                peer.state = msg.state;
                this.onPeerState(msg.id, msg.state);
                break;
            }

            case 'states':
                if (Array.isArray(msg.states) && msg.states.length <= 32) {
                    for (const entry of msg.states) {
                        const peer = this.peers.get(entry.id);
                        if (!peer || !entry.state) continue;
                        peer.state = entry.state;
                        this.onPeerState(entry.id, entry.state);
                    }
                }
                break;

            case 'sfu-result':
            case 'media-catalog':
            case 'media-reset':
                if (this.sfu) this.sfu.message(msg);
                break;

            case 'emoji':
                if (this.peers.has(msg.id)) this.onEmoji(msg.id, msg.emoji);
                break;

            case 'chat':
                if (this.peers.has(msg.id) && typeof msg.text === 'string' && msg.text) this.onChat(msg.id, msg.text.slice(0, NetworkClient.MAX_CHAT_LENGTH), msg.restricted === true);
                break;

            case 'moderation-report':
                if (this.canModerate() && msg.reporter && msg.target &&
                    typeof msg.reporter.name === 'string' && typeof msg.target.name === 'string' &&
                    NetworkClient.REPORT_REASONS.includes(msg.reason)) {
                    this.onModerationReport(msg);
                }
                break;

            case 'gesture':
                if (this.peers.has(msg.id) && NetworkClient.GESTURES.includes(msg.gesture)) this.onGesture(msg.id, msg.gesture);
                break;

            case 'uploaded-avatar': {
                const model = NetworkClient.sanitizeUploadedAvatar(msg.model);
                if (model === undefined) break;
                if (msg.id === this.selfId) this.selfUploadedAvatar = model;
                else if (this.peers.has(msg.id)) {
                    this.peers.get(msg.id).uploadedAvatar = model;
                    this.onPeerUploadedAvatar?.(msg.id, model);
                }
                break;
            }
            case 'avatar':
                if (!NetworkClient.isAvatar(msg.avatar)) break;
                const appearance = NetworkClient.sanitizeAppearance(msg.appearance, msg.avatar);
                if (Object.hasOwn(msg, 'appearance') && appearance === undefined) break;
                if (msg.id === this.selfId) {
                    this.avatar = msg.avatar;
                    this.selfAppearance = appearance || null;
                    this.onSelfAvatar(msg.avatar, this.selfAppearance);
                    this.onSelfAppearance(this.selfAppearance);
                } else if (this.peers.has(msg.id)) {
                    this.peers.get(msg.id).avatar = msg.avatar;
                    this.peers.get(msg.id).appearance = appearance || null;
                    this.onPeerAvatar(msg.id, msg.avatar, appearance || null);
                    this.onPeerAppearance(msg.id, appearance || null);
                }
                break;

            case 'avatar-error':
                if (msg.reason === 'invalid-appearance') {
                    this._reportAppearanceError('invalid');
                } else if (msg.reason === 'rate-limit' || msg.reason === 'unknown-character') {
                    this._reportAvatarError(msg.reason);
                }
                break;

            case 'music':
                this.onMusic(msg);
                break;

            case 'show':
                this.onShow(msg);
                break;

            case 'moderator':
                if (!this.moderatorRoleSupported) break;
                this.moderatorId = typeof msg.id === 'string' ? msg.id : null;
                this.onModerator(this.moderatorId);
                break;

            case 'vj-pass':
                if (msg.show) this.onShow({ ...msg.show, authorityTransfer: true });
                this.vjId = typeof msg.id === 'string' ? msg.id : null;
                this.onVJPass(this.vjId);
                break;

            case 'water':
                if (this.sharedWaterSupported) this.onWater(msg.drinks);
                break;

            case 'water-clink': {
                const known = id => id === this.selfId || this.peers.has(id);
                if (this.waterClinkSupported && known(msg.id) && known(msg.target) && msg.id !== msg.target &&
                    [msg.x, msg.y, msg.z].every(value => Number.isFinite(value) && Math.abs(value) <= 1000)) this.onWaterClink(msg);
                break;
            }

            case 'session-error':
                this.onError(new Error(typeof msg.message === 'string' ? msg.message.slice(0, 120) : 'The room action was rejected.'));
                break;

            case 'door':
                if (this.peers.has(msg.id) && Number.isInteger(msg.door) && msg.door >= 0 && msg.door < NetworkClient.MAX_DOORS) {
                    this.onDoor(msg.door, msg.shut === true);
                }
                break;

            case 'restroom':
                if (msg.id === this.selfId || this.peers.has(msg.id)) this.onRestroom(msg.state);
                break;

            case 'restroom-error':
                this.onError(new Error(typeof msg.message === 'string' ? msg.message.slice(0, 120) : 'Restroom action was rejected.'));
                break;

            case 'host':
                this.resetMusic();
                this.hostId = msg.id;
                this.onHostChange(this.hostId);
                break;

            case 'room':
                this.locked = !!msg.locked;
                this.onRoom(this.locked);
                break;

            case 'rtc-signal':
                if (this.mediaTransport === 'mesh') this._onSignal(msg.from, msg.signal);
                break;

            default:
                break;
        }
    }

    /** A guest announced by welcome or join. One the user has blocked is not shown, heard or connected to, whatever the relay sends. */
    _addPeer(peer) {
        if (!peer || typeof peer.id !== 'string') return;
        const pid = NetworkClient.PID.test(peer.pid) ? peer.pid : null;
        if (pid && this.blockedPids.has(pid)) return;
        this.peers.set(peer.id, { name: peer.name, pid, avatar: typeof peer.avatar === 'string' ? peer.avatar : null,
            appearance: NetworkClient.sanitizeAppearance(peer.appearance, peer.avatar) || null,
            uploadedAvatar: NetworkClient.sanitizeUploadedAvatar(peer.uploadedAvatar) || null,
            simulated: peer.simulated === true, state: peer.state || null, pc: null });
        this.onPeerJoin(peer.id, peer.name, { pid, avatar: this.peers.get(peer.id).avatar,
            appearance: this.peers.get(peer.id).appearance, simulated: peer.simulated === true });
        this.onPeerAppearance(peer.id, this.peers.get(peer.id).appearance);
        this.onPeerUploadedAvatar?.(peer.id, this.peers.get(peer.id).uploadedAvatar);
        if (peer.state) this.onPeerState(peer.id, peer.state);
        this._maybeInitiateVoice(peer.id);
        if (this.sfu) this.sfu.sync();
    }

    /** A heartbeat: the relay closes a client that has pinged and then goes silent, so a vanished host is replaced. */
    sendPing() {
        this._pingSentAt = performance.now();
        this._send({ type: 'ping', time: this._pingSentAt });
    }

    worldTime() {
        return this.status === 'connected' && this.worldClock
            ? this.worldClock.elapsed + (performance.now() - this.worldClock.at) / 1000 : null;
    }

    sendState(state) { this._send({ type: 'state', state }); }
    sendEmoji(emoji) { this._send({ type: 'emoji', emoji }); }
    /** A typed message. Returns false when there was nothing to send. */
    sendChat(text, targets = null) {
        const clean = NetworkClient.cleanChat(text);
        if (!clean || !this.connected) return false;
        if (targets !== null && (!this.targetedChat || !Array.isArray(targets))) return false;
        const selected = targets === null ? null : [...new Set(targets)].filter(id => this.peers.has(id));
        if (selected && !selected.length) return false;
        this._send({ type: 'chat', text: clean, ...(selected ? { targets: selected } : {}) });
        return true;
    }
    /** Report a visible guest to the host without exposing the report to the room. */
    sendReport(id, reason) {
        if (!this.connected || !this.peers.has(id) || !NetworkClient.REPORT_REASONS.includes(reason)) return false;
        this._send({ type: 'report', target: id, reason });
        return true;
    }
    sendGesture(gesture) {
        if (NetworkClient.GESTURES.includes(gesture)) this._send({ type: 'gesture', gesture });
    }
    /** Ask the relay for a different random avatar; the answer arrives as `avatar` for this guest's own id. */
    requestAvatar(pool, avatar = null) {
        if (avatar !== null && (!NetworkClient.isAvatar(avatar) || !this.avatarSelectionSupported)) {
            this._reportAvatarError(NetworkClient.isAvatar(avatar) ? 'unsupported' : 'unknown-character');
            return false;
        }
        if (!this.connected) return false;
        if (NetworkClient.AVATAR_POOLS.includes(pool)) this.avatarPool = pool;
        this.preferredAvatar = avatar;
        this._preferredAppearance = null;
        this._appearancePreferenceSet = false;
        const frame = { type: 'avatar', pool: this.avatarPool };
        if (avatar) frame.avatar = avatar;
        if (!this._send(frame)) {
            this._reportAvatarError('disconnected');
            return false;
        }
        return true;
    }
    /** Apply/clear a wardrobe with an exact base; only relay acknowledgement changes selfAppearance. */
    selectAppearance(value, avatar = value?.base || this.preferredAvatar || this.avatar) {
        const appearance = NetworkClient.sanitizeAppearance(value, avatar);
        if (!NetworkClient.isAvatar(avatar) || appearance === undefined) {
            this._reportAppearanceError('invalid');
            return false;
        }
        this.setPreferredAppearance(appearance);
        this.preferredAvatar = avatar;
        if (!this.connected) return true;
        if (!this.appearanceSelectionSupported || (appearance?.v >= 2 && !this.appearanceAccessoriesSupported) ||
            (appearance?.v === 3 && !this.appearanceFootwearSupported)) {
            this._reportAppearanceError('unsupported');
            return false;
        }
        if (!this._send({ type: 'avatar', avatar, appearance })) {
            this._reportAppearanceError('disconnected');
            return false;
        }
        return true;
    }
    sendAppearance(value, avatar) { return this.selectAppearance(value, avatar); }

    /** Make a guest invisible and inaudible to this one, and this one to them. Idempotent. */
    blockPeer(pid) {
        if (!NetworkClient.PID.test(pid) || pid === this.selfPid) return false;
        if (this.blockedPids.size >= NetworkClient.MAX_BLOCKED && !this.blockedPids.has(pid)) return false;
        this.blockedPids.add(pid);
        this._send({ type: 'block', pid });
        for (const [id, peer] of [...this.peers]) {
            if (peer.pid !== pid) continue;
            this._teardownPeerConnection(id, false);
            this.peers.delete(id);
            this.onPeerLeave(id);
        }
        return true;
    }

    unblockPeer(pid) {
        if (!this.blockedPids.delete(pid)) return false;
        this._send({ type: 'unblock', pid });
        return true;
    }

    // Host-only: the relay ignores these from anyone else.
    kickPeer(id) { this._send({ type: 'kick', target: id }); }
    banPeer(id) { this._send({ type: 'ban', target: id }); }

    setModerator(target) {
        let error = '';
        if (!this.connected || !this.isHost()) error = 'Only the host can delegate moderation.';
        else if (!this.moderatorRoleSupported) error = 'This relay needs an update before moderation can be delegated.';
        else if (target !== null && (!this.peers.has(target) || this.peers.get(target).simulated)) error = 'Choose a connected real guest as moderator.';
        if (error) { this.onError(new Error(error)); return false; }
        this._send({ type: 'moderator', target });
        return true;
    }
    setRoomLocked(locked) { this._send({ type: 'lock', locked: !!locked }); }

    transferHost(id) {
        if (!this.connected || !this.isHost() || !this.hostTransferSupported || !this.peers.has(id)) return false;
        this._send({ type: 'host-transfer', target: id });
        return true;
    }

    /** Host-only. Returns false when nothing was sent (not host, or a local blob:/data: URL). */
    sendMusic(music) {
        if (!this.isHost() || !music || !NetworkClient.isShareableMusicUrl(music.url)) return false;
        this._send({ type: 'music', ...(this.musicDecorator ? this.musicDecorator(music) : music) });
        return true;
    }

    /** Music uses its own connection, never a voice sender or the relay's URL-only music frame. */
    setLocalMusic(stream, state) {
        if (!this.connected || !this.isHost()) return;
        this.musicStream = stream;
        this.musicState = { available: !!stream, playing: !!stream && !!state.playing,
            title: String(state.title || '').slice(0, 200) };
        if (this.sfu) {
            void this.sfu.publish('music', stream);
            return;
        }
        for (const [id, peer] of this.peers) {
            this._sendMusicSignal(id, { kind: 'state', ...this.musicState });
            if (!stream) this._closeMusic(id);
            else if (peer.musicListening !== false && !peer.musicPc) this._createMusicConnection(id);
        }
    }

    setMusicListening(enabled) {
        this.musicListening = !!enabled;
        if (this.sfu) {
            this.sfu.control();
            this.sfu.sync();
            return;
        }
        if (this.isHost() || !this.peers.has(this.hostId)) return;
        this._sendMusicSignal(this.hostId, { kind: 'listen', enabled: this.musicListening });
        if (!enabled) this._closeMusic(this.hostId);
    }

    resetMusic() {
        for (const id of this.peers.keys()) {
            this._closeMusic(id);
            this.peers.get(id).musicListening = false;
        }
        this.musicStream = null;
        this.musicState = null;
        this.musicListening = false;
        if (this.sfu) this.sfu.resetMusic();
    }

    _sendMusicSignal(id, signal) {
        this._send({ type: 'rtc-signal', target: id, signal: { ...signal, channel: 'music' } });
    }

    _closeMusic(id) {
        const peer = this.peers.get(id);
        if (!peer) return;
        const pc = peer.musicPc;
        peer.musicPc = null;
        peer.musicIce = [];
        if (pc) pc.close();
        if (id === this.hostId) this.onRemoteMusic(id, null);
    }

    _createMusicConnection(id) {
        const peer = this.peers.get(id);
        if (!peer || peer.musicPc) return peer && peer.musicPc;
        if (typeof RTCPeerConnection === 'undefined') {
            this.onError(new Error('WebRTC music is unavailable in this browser.'));
            return null;
        }
        const pc = new RTCPeerConnection({ iceServers: NetworkClient.ICE_SERVERS });
        peer.musicPc = pc;
        peer.musicIce = [];
        pc.addEventListener('icecandidate', event => {
            if (peer.musicPc === pc && event.candidate) this._sendMusicSignal(id, { kind: 'ice', candidate: event.candidate });
        });
        pc.addEventListener('track', event => {
            if (peer.musicPc !== pc || id !== this.hostId || !this.musicListening) return;
            const [stream] = event.streams;
            if (stream) {
                this.onRemoteMusic(id, stream);
                event.track.addEventListener('ended', () => {
                    if (peer.musicPc === pc) this._closeMusic(id);
                });
            }
        });
        pc.addEventListener('connectionstatechange', () => {
            if (peer.musicPc === pc && pc.connectionState === 'failed') {
                this._closeMusic(id);
                this.onError(new Error('The music broadcast connection failed. Direct WebRTC may be blocked by your network.'));
            }
        });
        if (this.isHost() && this.musicStream && peer.musicListening !== false) {
            for (const track of this.musicStream.getAudioTracks()) pc.addTrack(track, this.musicStream);
            pc.addEventListener('negotiationneeded', async () => {
                try {
                    await pc.setLocalDescription();
                    if (peer.musicPc === pc) this._sendMusicSignal(id, { kind: 'offer', sdp: pc.localDescription });
                } catch (error) {
                    if (peer.musicPc === pc) this.onError(new Error(`Could not broadcast music: ${error.message}`));
                }
            });
        }
        return pc;
    }

    async _onMusicSignal(id, signal) {
        const peer = this.peers.get(id);
        if (!peer) return;
        if (signal.kind === 'state') {
            if (id !== this.hostId || this.isHost() || typeof signal.available !== 'boolean') return;
            const state = { available: signal.available, playing: signal.playing === true,
                title: typeof signal.title === 'string' ? signal.title.slice(0, 200) : '' };
            if (!state.available) this._closeMusic(id);
            this.onMusicBroadcast(state);
            if (state.available && this.musicListening && !peer.musicPc) this.setMusicListening(true);
            return;
        }
        if (signal.kind === 'listen') {
            if (!this.isHost() || typeof signal.enabled !== 'boolean') return;
            peer.musicListening = signal.enabled;
            if (!signal.enabled) this._closeMusic(id);
            else if (this.musicStream) this._createMusicConnection(id);
            return;
        }
        if (!(this.isHost() ? peer.musicListening !== false && this.musicStream : id === this.hostId && this.musicListening)) return;
        try {
            if (signal.kind === 'offer' || signal.kind === 'answer') {
                if ((signal.kind === 'offer') === this.isHost() || signal.sdp?.type !== signal.kind) return;
                const pc = peer.musicPc || this._createMusicConnection(id);
                if (!pc) return;
                await pc.setRemoteDescription(signal.sdp);
                if (peer.musicPc !== pc) return;
                for (const candidate of peer.musicIce.splice(0)) await pc.addIceCandidate(candidate);
                if (!this.isHost()) {
                    await pc.setLocalDescription();
                    if (peer.musicPc === pc) this._sendMusicSignal(id, { kind: 'answer', sdp: pc.localDescription });
                }
            } else if (signal.kind === 'ice' && signal.candidate) {
                const pc = peer.musicPc || (!this.isHost() && this._createMusicConnection(id));
                if (!pc) return;
                if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate);
                else if (peer.musicIce.length < 64) peer.musicIce.push(signal.candidate);
            }
        } catch (error) {
            if (peer.musicPc) this.onError(new Error(`Music connection error: ${error.message}`));
        }
    }

    /** The relay's clock now, in ms. */
    serverNow() { return Date.now() + this.serverOffset; }

    /** Push a restroom stall door shut (true) or ajar (false). Any guest may; the relay keeps it for late joiners. */
    sendDoor(door, shut) {
        if (this.status !== 'connected' || !Number.isInteger(door) || door < 0 || door >= NetworkClient.MAX_DOORS) return false;
        this._send({ type: 'door', door, shut: shut === true });
        return true;
    }

    sendRestroom(action, fixture, on) {
        if (!this.connected || !this.restroomInteractionsSupported) {
            this.onError(new Error('This relay does not support shared restroom controls.'));
            return false;
        }
        if (!['seat', 'lid', 'tap', 'flush'].includes(action) || !Number.isInteger(fixture) || fixture < 0 || fixture > 1 ||
            (action !== 'flush' && typeof on !== 'boolean')) {
            this.onError(new Error('Invalid restroom control.'));
            return false;
        }
        this._send({ type: 'restroom', action, fixture, ...(action === 'flush' ? {} : { on }) });
        return true;
    }

    requestDevSeat(seat) {
        if (!this.connected || (this.relayRoom ?? this.room) !== 'private-000032' ||
            !/^(?:bar-[0234]|lounge-[01]|balcony-[01]|toilet-[01])$/.test(seat)) return false;
        this._send({ type: 'dev-seat', seat });
        return true;
    }

    /** Host-only: the light show's current frame. The relay ignores it from anyone else. */
    sendShow(show) {
        if ((!this.isHost() && this.selfId !== this.vjId) || !show || typeof show !== 'object') return false;
        this._send({ ...show, type: 'show' });
        return true;
    }

    setVJPass(target) {
        if (!this.connected || !this.vjPassSupported) {
            this.onError(new Error('This relay does not support lights-only VJ passes.'));
            return false;
        }
        if (!this.isHost() || (target !== null && (!this.peers.has(target) || this.peers.get(target).simulated))) return false;
        this._send({ type: 'vj-pass', target });
        return true;
    }

    sendWater(action, hand = 'right') {
        if (!this.connected || !this.sharedWaterSupported) {
            this.onError(new Error('Join a room with shared water support to use the water station.'));
            return false;
        }

        if (!['order', 'pickup', 'putdown'].includes(action) || !['left', 'right'].includes(hand)) return false;
        this._send({ type: 'water', action, hand });
        return true;
    }

    sendWaterClink(target) {
        if (!this.connected || !this.waterClinkSupported) {
            this.onError(new Error('This relay does not support shared water clinks.'));
            return false;
        }
        if (!this.peers.has(target) || this.peers.get(target).simulated) return false;
        this._send({ type: 'water-clink', target });
        return true;
    }

    // ---- WebRTC voice mesh ----
    //
    // "Perfect negotiation": whichever side changes its tracks (re)negotiates through
    // `negotiationneeded`. On glare the POLITE peer (higher id) accepts the remote offer
    // and the impolite one ignores it. Previously only the lower id ever offered, so a
    // higher-id guest who enabled the mic first was never heard, and a mic enabled after
    // a receive-only connection existed was never renegotiated. The wire format
    // ({kind:'offer'|'answer', sdp} and {kind:'ice', candidate}) is unchanged, so guests
    // still running the previous build interoperate.

    async enableVoice() {
        if (this._micPending) return this._micPending;
        if (this.micEnabled) return;
        if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error('Microphone access is not available in this browser');
        }
        // One permission request at a time. A second click during the prompt used to
        // start a second capture whose tracks were never stopped by disableVoice().
        const epoch = this._voiceEpoch;
        const pending = this._captureMicrophone()
            .then(async (stream) => {
                if (!stream) return;
                // Muted, disconnected or disposed while the prompt was open.
                if (epoch !== this._voiceEpoch || this._closedByUser) {
                    for (const track of stream.getTracks()) track.stop();
                    return;
                }
                this.micStream = stream;
                this.micEnabled = true;
                this._watchVoiceTracks(stream);
                this._startVoiceActivityMeter(stream);
                this.onVoiceChange?.(true);
                try {
                    if (this.sfu) await this._publishVoice(this.sfu, stream, epoch);
                    else for (const id of this.peers.keys()) this._attachLocalTracks(id);
                } catch (error) {
                    if (epoch === this._voiceEpoch && this.micStream === stream) this.disableVoice();
                    throw error;
                }
            })
            .finally(() => { if (this._micPending === pending) this._micPending = null; });
        this._micPending = pending;
        return pending;
    }

    _captureMicrophone() {
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (stream, error) => {
                if (settled) {
                    if (stream) for (const track of stream.getTracks()) track.stop();
                    return;
                }
                settled = true;
                clearTimeout(timer);
                this._cancelMicCapture = null;
                if (error) reject(error);
                else resolve(stream);
            };
            const timer = setTimeout(() => finish(null, new Error(
                'Microphone permission timed out. Check browser microphone permission, then try again.'
            )), 30000);
            this._cancelMicCapture = () => finish(null);
            try {
                navigator.mediaDevices.getUserMedia({ audio: true, video: false })
                    .then(stream => finish(stream), error => finish(null, error));
            } catch (error) {
                finish(null, error);
            }
        });
    }

    /** Stops sending; connections stay up so this guest keeps hearing everyone else. */
    disableVoice() {
        const wasEnabled = this.micEnabled;
        this._voiceEpoch++;
        this._cancelMicCapture?.();
        this._micPending = null;
        this.micEnabled = false;
        for (const [track, ended] of this._voiceTrackListeners) track.removeEventListener('ended', ended);
        this._voiceTrackListeners = [];
        this._stopVoiceActivityMeter();
        const stream = this.micStream;
        this.micStream = null;
        if (this.sfu) void this.sfu.closeSlot('voicePub');
        for (const [id, peer] of this.peers) {
            if (!peer.pc) continue;
            for (const sender of peer.pc.getSenders()) {
                if (sender.track) this._replaceVoiceTrack(id, sender, null);
            }
        }
        if (stream) for (const track of stream.getTracks()) track.stop();
        if (wasEnabled) this.onVoiceChange?.(false);
    }

    async _publishVoice(sfu, stream, epoch) {
        await sfu.publish('voice', stream);
        if (this._voiceEpoch !== epoch || this.micStream !== stream || this.sfu !== sfu) return;
        if (sfu.slots && typeof sfu.slots.get === 'function') {
            const slot = sfu.slots.get('voicePub');
            if (!slot?.published || slot.stream !== stream) throw new Error('The microphone could not be published to the room.');
        }
    }

    _watchVoiceTracks(stream) {
        const tracks = typeof stream?.getAudioTracks === 'function' ? stream.getAudioTracks()
            : (typeof stream?.getTracks === 'function' ? stream.getTracks() : []);
        for (const track of tracks) {
            if (typeof track.addEventListener !== 'function') continue;
            const ended = () => {
                const live = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : stream.getTracks();
                if (this.micStream !== stream || live.some(item => item.readyState !== 'ended')) return;
                this.disableVoice();
                this.onError(new Error('Microphone capture ended. Turn the microphone on again to continue talking.'));
            };
            track.addEventListener('ended', ended);
            this._voiceTrackListeners.push([track, ended]);
        }
    }

    _voiceMeterFailure(stage, error) {
        console.warn(`Local voice activity meter ${stage}:`, error);
    }

    _startVoiceActivityMeter(stream) {
        this._stopVoiceActivityMeter();
        let context = this._voiceActivityContext;
        if (!context || context.state === 'closed') {
            const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext ||
                globalThis.window?.AudioContext || globalThis.window?.webkitAudioContext;
            if (typeof AudioContextCtor !== 'function') {
                this._voiceMeterFailure('unavailable', new Error('AudioContext is not available.'));
                return;
            }
            try {
                context = new AudioContextCtor();
                this._voiceActivityContextOwned = true;
                this._voiceActivityContext = context;
            } catch (error) {
                this._voiceMeterFailure('creation failed', error);
                return;
            }
        }
        if (context.state === 'suspended' && context.resume) {
            try {
                void Promise.resolve(context.resume()).catch(error => this._voiceMeterFailure('resume failed', error));
            } catch (error) {
                this._voiceMeterFailure('resume failed', error);
            }
        }
        try {
            const source = context.createMediaStreamSource(stream);
            this._voiceActivitySource = source;
            const analyser = context.createAnalyser();
            this._voiceActivityAnalyser = analyser;
            analyser.fftSize = 512;
            source.connect(analyser);
            this._voiceActivitySamples = new Float32Array(analyser.fftSize);
            this._voiceActivityBytes = new Uint8Array(analyser.fftSize);
            this.localVoiceActivityAvailable = true;
            this._voiceActivityTimer = setInterval(() => this._sampleLocalVoiceActivity(stream), 100);
        } catch (error) {
            this._voiceMeterFailure('initialization failed', error);
            this._stopVoiceActivityMeter();
        }
    }

    _sampleLocalVoiceActivity(stream) {
        if (!this.micEnabled || stream !== this.micStream || !this._voiceActivityAnalyser) return;
        const tracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks()
            : (typeof stream.getTracks === 'function' ? stream.getTracks() : []);
        if (!tracks.some(track => track.readyState !== 'ended')) {
            this.disableVoice();
            this.onError(new Error('Microphone capture ended. Turn the microphone on again to continue talking.'));
            return;
        }
        const analyser = this._voiceActivityAnalyser, samples = this._voiceActivitySamples;
        let rms = 0;
        try {
            if (typeof analyser.getFloatTimeDomainData === 'function') {
                analyser.getFloatTimeDomainData(samples);
                for (const sample of samples) rms += sample * sample;
            } else {
                const bytes = this._voiceActivityBytes;
                analyser.getByteTimeDomainData(bytes);
                for (const sample of bytes) {
                    const value = (sample - 128) / 128;
                    rms += value * value;
                }
            }
        } catch (error) {
            this._voiceMeterFailure('sampling failed', error);
            this._stopVoiceActivityMeter();
            return;
        }
        rms = Math.sqrt(rms / samples.length);
        this._setLocalVoiceActivity(Math.max(0, Math.min(1, rms / 0.1)), this._localSpeaking ? rms > 0.012 : rms >= 0.02);
    }

    _setLocalVoiceActivity(level, speaking) {
        this.localVoiceActivity = Number.isFinite(level) ? level : 0;
        if (speaking === this._localSpeaking) return;
        this._localSpeaking = speaking;
        try { this.onLocalSpeakingChange(speaking, this.localVoiceActivity); }
        catch (error) { console.error('Local voice activity callback failed:', error); }
    }

    _stopVoiceActivityMeter() {
        if (this._voiceActivityTimer !== null) clearInterval(this._voiceActivityTimer);
        this._voiceActivityTimer = null;
        for (const node of [this._voiceActivitySource, this._voiceActivityAnalyser]) {
            try { node?.disconnect(); }
            catch (error) { this._voiceMeterFailure('node disconnect failed', error); }
        }
        this._voiceActivitySource = null;
        this._voiceActivityAnalyser = null;
        this._voiceActivitySamples = null;
        this._voiceActivityBytes = null;
        this.localVoiceActivityAvailable = false;
        const context = this._voiceActivityContextOwned ? this._voiceActivityContext : null;
        this._voiceActivityContextOwned = false;
        if (context) this._voiceActivityContext = null;
        if (context && context.state !== 'closed' && context.close) {
            try {
                void Promise.resolve(context.close()).catch(error => this._voiceMeterFailure('close failed', error));
            } catch (error) {
                this._voiceMeterFailure('close failed', error);
            }
        }
        this._setLocalVoiceActivity(0, false);
    }

    /** Called for every known peer on welcome/join: connect only if there is something to send. */
    _maybeInitiateVoice(peerId) {
        if (this.mediaTransport === 'sfu') return;
        if (this.micEnabled) this._attachLocalTracks(peerId);
    }

    _attachLocalTracks(peerId) {
        if (this.mediaTransport === 'sfu') return;
        if (!this.micStream || !this.selfId || !peerId) return;
        if (this.voiceAudience !== null && !this.voiceAudience.has(peerId)) return;
        const peer = this.peers.get(peerId);
        if (!peer) return;
        const pc = peer.pc || this._createPeerConnection(peerId);
        if (!pc) return;
        this.micStream.getTracks().forEach((track, index) => {
            const sender = peer.micSenders[index];
            if (!sender) peer.micSenders[index] = pc.addTrack(track, this.micStream);
            else if (sender.track !== track) this._replaceVoiceTrack(peerId, sender, track);
        });
    }

    _replaceVoiceTrack(peerId, sender, track) {
        const pc = this.peers.get(peerId)?.pc;
        sender.replaceTrack(track).catch(error => {
            if (this.peers.get(peerId)?.pc !== pc) return;
            // If stopping a sender fails, close it rather than risk sending to an excluded guest.
            this._teardownPeerConnection(peerId, true);
            this.onError(new Error(`Could not update microphone recipients: ${error.message}`));
        });
    }

    _isPolite(peerId) { return !!this.selfId && this.selfId > peerId; }

    _createPeerConnection(peerId) {
        const peer = this.peers.get(peerId);
        if (!peer || typeof RTCPeerConnection === 'undefined') return null;

        const pc = new RTCPeerConnection({ iceServers: NetworkClient.ICE_SERVERS });
        peer.pc = pc;
        peer.micSenders = [];
        peer.makingOffer = false;
        peer.ignoreOffer = false;

        pc.addEventListener('negotiationneeded', async () => {
            try {
                peer.makingOffer = true;
                await pc.setLocalDescription();
                const description = pc.localDescription;
                this._send({ type: 'rtc-signal', target: peerId, signal: { kind: description.type, sdp: description } });
            } catch {
                // Superseded by a newer negotiation or a closed connection.
            } finally {
                peer.makingOffer = false;
            }
        });
        pc.addEventListener('icecandidate', (e) => {
            if (e.candidate) {
                this._send({ type: 'rtc-signal', target: peerId, signal: { kind: 'ice', candidate: e.candidate } });
            }
        });
        pc.addEventListener('track', (e) => {
            const [stream] = e.streams;
            if (stream) this.onRemoteStream(peerId, stream);
        });
        pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState !== 'failed') return;
            if (typeof pc.restartIce === 'function') pc.restartIce();
            else this._teardownPeerConnection(peerId, true);
        });
        return pc;
    }

    async _onSignal(fromId, signal) {
        const peer = this.peers.get(fromId);
        if (!peer || !signal || typeof signal !== 'object') return;
        if (signal.channel === 'music') {
            peer.musicQueue = (peer.musicQueue || Promise.resolve()).then(() => this._onMusicSignal(fromId, signal));
            await peer.musicQueue;
            return;
        }
        try {
            if (signal.kind === 'offer' || signal.kind === 'answer') {
                const description = signal.sdp;
                if (!description || description.type !== signal.kind) return;
                const pc = peer.pc || (description.type === 'offer' ? this._createPeerConnection(fromId) : null);
                if (!pc) return;

                const collision = description.type === 'offer'
                    && (peer.makingOffer || pc.signalingState !== 'stable');
                peer.ignoreOffer = !this._isPolite(fromId) && collision;
                if (peer.ignoreOffer) return;

                // On the polite side this implicitly rolls back a colliding local offer.
                await pc.setRemoteDescription(description);
                if (description.type === 'offer') {
                    await pc.setLocalDescription();
                    this._send({ type: 'rtc-signal', target: fromId, signal: { kind: 'answer', sdp: pc.localDescription } });
                }
            } else if (signal.kind === 'ice' && peer.pc && signal.candidate) {
                try {
                    await peer.pc.addIceCandidate(signal.candidate);
                } catch (err) {
                    if (!peer.ignoreOffer) throw err;
                }
            }
        } catch {
            // A stale or racing signal for a connection that already moved on - drop it.
        }
    }

    /** @param {boolean} keepEntry - true while voice is merely being disabled/renegotiated. */
    _teardownPeerConnection(peerId, keepEntry) {
        const peer = this.peers.get(peerId);
        if (!keepEntry) this._closeMusic(peerId);
        if (peer && peer.pc) {
            try { peer.pc.close(); } catch { /* ignore */ }
            peer.pc = null;
        }
        if (!keepEntry) this.peers.delete(peerId);
        if (!keepEntry && this.sfu) this.sfu.removePeer(peerId);
    }

    /** null sends to everyone; an empty set sends nowhere while keeping incoming streams. */
    setVoiceAudience(ids) {
        this.voiceAudience = ids === null ? null : new Set(ids.filter(id => this.peers.has(id)));
        if (this.sfu) {
            this.sfu.control();
            return;
        }
        for (const [id, peer] of this.peers) {
            if (this.voiceAudience === null || this.voiceAudience.has(id)) {
                if (this.micEnabled) this._attachLocalTracks(id);
            } else if (peer.pc) {
                for (const sender of peer.pc.getSenders()) {
                    if (sender.track) this._replaceVoiceTrack(id, sender, null);
                }
            }
        }
    }
}

window.NetworkClient = NetworkClient;
