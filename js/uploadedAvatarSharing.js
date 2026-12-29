'use strict';

class UploadedAvatarSharing {
    constructor(club) {
        this.club = club;
        this.client = null;
        this.message = 'Sharing is off. Your uploaded model stays on this device.';
        this.enabled = false;
        this._revision = 0;
        this._queue = Promise.resolve();
        this._controllers = new Set();
        this._publishedHash = null;
        this._publishedSource = null;
        this._publishedLook = null;
        this.eventEnabled = false;
        this.eventMessage = 'Event sharing is off.';
        this._eventId = null;
        this._eventRevision = 0;
        this._eventQueue = Promise.resolve();
        this._eventMayBePublished = false;
        try { this.enabled = localStorage.getItem('vrclub.shareUploadedAvatar') === '1'; }
        catch (error) {
            console.warn('Could not read uploaded avatar sharing preference:', error);
            club.showErrorMessage('Avatar sharing preference could not be read. Sharing remains off.');
        }
        if (this.enabled) this.message = 'Sharing is enabled. Join a room to share your uploaded avatar.';
    }

    status() { return { enabled: this.enabled, message: this.message,
        eventEnabled: this.eventEnabled, eventMessage: this.eventMessage }; }

    emitEvent(message) {
        this.eventMessage = message;
        window.dispatchEvent(new CustomEvent('customavatarsharingchange'));
    }

    setEventEnabled(enabled) {
        const event = this.club.multiplayer?.liveEvent;
        if (enabled && (!event || event.ended || !event.canManage || !event.uploadedAvatars)) {
            throw new Error('Create a live event on a relay that supports event avatar sharing first.');
        }
        if (enabled && !this.club.isCustomAvatarSelected()) throw new Error('Select your uploaded avatar before sharing it with the event.');
        if (event?.id !== this._eventId) {
            this._eventId = event?.id || null;
            this._eventSource = this._eventLook = this._eventHash = null;
            this._eventMayBePublished = false;
        }
        this.eventEnabled = !!enabled;
        return this.syncEvent();
    }

    emit(message) {
        this.message = message;
        window.dispatchEvent(new CustomEvent('customavatarsharingchange'));
    }

    setEnabled(enabled) {
        try { localStorage.setItem('vrclub.shareUploadedAvatar', enabled ? '1' : '0'); }
        catch (error) {
            console.warn('Could not save uploaded avatar sharing preference:', error);
            this.club.showErrorMessage('Avatar sharing preference could not be saved. This change applies only to this session.');
        }
        this.enabled = !!enabled;
        this.emit(this.enabled ? 'Sharing enabled. Room guests may retain a copy of your uploaded model.'
            : this._publishedHash ? 'Stopping room sharing…' : 'Sharing is off. Your uploaded model stays on this device.');
        this.sync();
    }

    connect(client) {
        if (client === this.client) return;
        this._revision++;
        for (const controller of this._controllers) controller.abort();
        this._controllers.clear();
        this.client = client;
        this._publishedHash = this._publishedSource = this._publishedLook = null;
        this.eventEnabled = false;
        this._eventId = null;
        this._eventSource = this._eventLook = this._eventHash = null;
        this._eventMayBePublished = false;
        this.sync();
    }

    async request(client, method, body = null, extra = {}) {
        const event = extra.event ? this.club.multiplayer?.liveEvent : null;
        if (extra.event ? !client || !event || event.id !== extra.event || event.ended ||
            !event.listenerToken || !event.uploadedAvatars
            : !client?.avatarAssetToken || !client.uploadedAvatarsSupported) {
            throw new Error('This relay or event does not support uploaded avatar sharing.');
        }
        const url = new URL(client.serverUrl);
        url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
        url.pathname = extra.event ? `/live/${encodeURIComponent(extra.event)}/avatar` : '/avatars';
        url.search = '';
        if (!extra.event) url.searchParams.set('room', client.relayRoom ?? client.room);
        if (extra.id) url.searchParams.set('id', extra.id);
        if (extra.hash) url.searchParams.set('hash', extra.hash);
        const controller = new AbortController();
        this._controllers.add(controller);
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
            const headers = { Authorization: `Bearer ${event ? event.listenerToken : client.avatarAssetToken}` };
            if (method === 'PUT') {
                headers['Content-Type'] = 'model/gltf-binary';
                headers['X-Avatar-Appearance'] = JSON.stringify(extra.appearance);
            } else if (method === 'POST') headers['Content-Type'] = 'application/json';
            const response = await fetch(url, { method, body, headers, signal: controller.signal, cache: 'no-store', credentials: 'omit' });
            if (!response.ok) {
                let message = `Avatar sharing failed (${response.status}).`;
                if (response.headers.get('content-type')?.includes('application/json')) {
                    try {
                        const error = await response.json();
                        if (typeof error?.message === 'string') message = error.message;
                    } catch (error) {
                        throw new Error(message, { cause: error });
                    }
                }
                throw new Error(message);
            }
            if (method !== 'GET') return await response.json();
            const limit = 8 * 1024 * 1024;
            const length = Number(response.headers.get('content-length'));
            if (length > limit) throw new Error('Shared avatar exceeds the 8 MiB limit.');
            const reader = response.body.getReader();
            const chunks = [];
            let size = 0;
            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > limit) throw new Error('Shared avatar exceeds the 8 MiB limit.');
                    chunks.push(value);
                }
            } catch (error) {
                await reader.cancel();
                throw error;
            } finally { reader.releaseLock(); }
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
            return bytes.buffer;
        } finally { clearTimeout(timer); this._controllers.delete(controller); }
    }

    sync() {
        const revision = ++this._revision;
        this._queue = this._queue.then(async () => {
            const club = this.club, client = this.client;
            if (revision !== this._revision) return;
            if (!client || client.status !== 'connected') {
                this.emit(this.enabled ? 'Sharing is enabled. Join a room to share your uploaded avatar.' : 'Sharing is off. Your uploaded model stays on this device.');
                return;
            }
            const wait = Math.max(0, 1100 - (Date.now() - (this._mutationAt || 0)));
            if (wait) await new Promise(resolve => setTimeout(resolve, wait));
            if (revision !== this._revision || client !== this.client) return;
            const active = this.enabled && club.isCustomAvatarSelected();
            if (!active) {
                if (this._publishedHash) {
                    this._mutationAt = Date.now();
                    await this.request(client, 'DELETE');
                }
                this._publishedHash = this._publishedSource = this._publishedLook = null;
                this.emit('Your uploaded avatar is not shared with this room.');
                return;
            }
            if (!client.uploadedAvatarsSupported) throw new Error('This relay needs an update before guests can see uploaded avatars.');
            const bytes = club._customAvatarBytes;
            if (!bytes) throw new Error('Reload your uploaded GLB before sharing it.');
            if (bytes.byteLength > 8 * 1024 * 1024) throw new Error('Online uploaded avatars must be no larger than 8 MiB. Your local model is unchanged.');
            const appearance = club.getCustomAvatarAppearance();
            const look = window.CustomAvatarAppearance.key(appearance);
            let response;
            if (this._publishedSource !== bytes) {
                this.emit('Sharing your uploaded avatar with room guests…');
                this._mutationAt = Date.now();
                response = await this.request(client, 'PUT', bytes, { appearance });
            } else if (this._publishedLook !== look) {
                this._mutationAt = Date.now();
                response = await this.request(client, 'POST', JSON.stringify(appearance));
            } else return;
            if (client !== this.client) return;
            this._publishedHash = response.model.hash;
            this._publishedSource = bytes;
            this._publishedLook = look;
            if (revision !== this._revision) return;
            this.emit('Room guests can see your customized uploaded avatar. They may retain a copy.');
        }).catch(error => {
            if (revision !== this._revision) return;
            console.warn('Uploaded avatar sharing failed:', error);
            this.emit(error.message);
            this.club.showErrorMessage(error.message);
        });
        return Promise.all([this._queue, this.syncEvent()]);
    }

    syncEvent() {
        const event = this.club.multiplayer?.liveEvent;
        const id = event && !event.ended ? event.id : null;
        if (id !== this._eventId) {
            this._eventId = id;
            this.eventEnabled = false;
            this._eventSource = this._eventLook = this._eventHash = null;
            this._eventMayBePublished = false;
            this.emitEvent('Event sharing is off. Enable it separately for each event.');
        }
        const revision = ++this._eventRevision;
        this._eventQueue = this._eventQueue.then(async () => {
            const client = this.client;
            if (revision !== this._eventRevision || !id || !client || client.status !== 'connected') return;
            const active = this.eventEnabled && this.club.isCustomAvatarSelected();
            if (!active) {
                if (this._eventMayBePublished) await this.request(client, 'DELETE', null, { event: id });
                this._eventSource = this._eventLook = this._eventHash = null;
                this._eventMayBePublished = false;
                if (revision === this._eventRevision) this.emitEvent('Your uploaded avatar is not shared with this event.');
                return;
            }
            if (!event.canManage || !event.uploadedAvatars) throw new Error('This relay does not support sharing your avatar with this event.');
            const bytes = this.club._customAvatarBytes;
            if (!bytes || bytes.byteLength > 8 * 1024 * 1024) throw new Error('Select an uploaded GLB no larger than 8 MiB. Your local model is unchanged.');
            const appearance = this.club.getCustomAvatarAppearance();
            const look = window.CustomAvatarAppearance.key(appearance);
            const sharedMessage = 'Event attendees can see your uploaded performer avatar while you perform. They may retain a copy.';
            if (this._eventSource === bytes && this._eventLook === look) {
                this.emitEvent(sharedMessage);
                return;
            }
            const wait = Math.max(0, 1100 - (Date.now() - (this._eventMutationAt || 0)));
            if (wait) await new Promise(resolve => setTimeout(resolve, wait));
            if (revision !== this._eventRevision) return;
            this.emitEvent('Sharing your performer avatar with this event…');
            this._eventMutationAt = Date.now();
            this._eventMayBePublished = true;
            const response = this._eventSource !== bytes
                ? await this.request(client, 'PUT', bytes, { appearance, event: id })
                : await this.request(client, 'POST', JSON.stringify(appearance), { event: id });
            if (client !== this.client || id !== this._eventId) return;
            if (!/^[0-9a-f]{64}$/.test(response?.model?.hash || '')) throw new Error('The relay did not acknowledge the event avatar. Retry sharing or turn it off.');
            this._eventSource = bytes;
            this._eventLook = look;
            this._eventHash = response.model.hash;
            if (revision === this._eventRevision) this.emitEvent(sharedMessage);
        }).catch(error => {
            if (revision !== this._eventRevision) return;
            console.warn('Event avatar sharing failed:', error);
            this.emitEvent(error.message);
            this.club.showErrorMessage(error.message);
        });
        return this._eventQueue;
    }

    async download(id, model) {
        const client = this.client;
        const bytes = await this.request(client, 'GET', null, { id, hash: model.hash, event: model.event });
        if (client !== this.client) throw new Error('The room changed while loading an uploaded avatar.');
        if (bytes.byteLength !== model.bytes || bytes.byteLength > 8 * 1024 * 1024) throw new Error('Shared avatar has an invalid size.');
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
        if (hash !== model.hash) throw new Error('Shared avatar integrity check failed.');
        return bytes;
    }

    dispose() {
        this._revision++;
        this._eventRevision++;
        for (const controller of this._controllers) controller.abort();
        this._controllers.clear();
        this.client = null;
    }
}
window.UploadedAvatarSharing = UploadedAvatarSharing;
