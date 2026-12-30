'use strict';
/**
 * Visual and spatial-audio representation of the OTHER guests in a shared
 * session. Driven entirely by `NetworkClient` events wired up by js/multiplayer.js;
 * this class never touches the network itself.
 *
 * Each remote guest is one of the club's Quaternius people (the relay hands every guest a different random one, see
 * AVATARS in worker/src/index.js). The people files carry the packs' own Idle, Walk, Run
 * and Wave clips plus the retargeted Yes (a nod) and Dance_Loop, and this class picks one from how fast the guest is
 * moving and what gesture they sent, cross-fading between them. Every guest retains their assigned skinned body;
 * distance and graphics tier never replace it. An invisible capsule provides collision while the body loads too.
 * Pose evaluation can pause only clearly behind the viewer, never in view or while the mirror is active.
 * A floating name tag and an emoji bubble ride on top. Position and
 * facing are interpolated toward the last network sample rather than snapped, because state arrives far slower than
 * the render loop. VR controller samples override the tracked arms with IK after clip evaluation, so a real wave
 * is visible without sending a canned gesture; the lower body keeps its locomotion clip.
 *
 * Safety lives here too, on the receiving side: a guest can be muted (their voice node is silenced, the connection
 * stays so unmuting is instant) and a personal-space bubble hides anyone who comes within arm's length.
 */
class AvatarManager {
    /** Remote `state.y` is the sender's EYE height; the avatar head sits this far above its root. */
    static EYE_HEIGHT = 1.7;
    static EYE_EASE_SPEED = 0.3;     // m/s a remote person grows or shrinks toward the sender's height
    static FLOOR_CLAMP = 0.9;        // a crouch may lift the root onto the sender's floor by at most this far
    // Mirrors the Multiplayer panel's buttons and the relay's allow-list.
    static ALLOWED_EMOJI = new Set(['🎉', '🔥', '❤️', '😂', '👋', '🙌', '💃', '🕺']);
    static EMOJI_MIN_INTERVAL = 0.5; // seconds between reactions rendered per guest
    static GESTURE_MIN_INTERVAL = 0.4;
    static PERSON_HEIGHT = { f: 1.68, m: 1.8 };
    static WALK_SPEED = 0.25;        // m/s above which a guest is walking
    static RUN_SPEED = 2.6;
    static BUBBLE_HIDE = 0.7;        // personal space: hide within this many metres...
    static BUBBLE_SHOW = 0.95;       // ...and show again beyond this (hysteresis)
    // Name tag and emoji bubble, in metres. The tag used to be 1.1 x 0.28 m (wider than the person under it).
    static TAG_WIDTH = 0.6;
    static TAG_HEIGHT = 0.15;
    static TAG_Y = 2.0;
    static EMOJI_SIZE = 0.3;
    static EMOJI_Y = 2.3;
    // Typed chat: a speech bubble above the emoji, shown for a few seconds.
    static CHAT_WIDTH = 0.9;
    static CHAT_Y = 2.62;
    static CHAT_MIN_SECONDS = 5;
    static CHAT_MAX_SECONDS = 12;
    static HAND_KEYS = ['x', 'y', 'z', 'fx', 'fy', 'fz', 'ux', 'uy', 'uz'];
    static HAND_POSITION_KEYS = ['x', 'y', 'z'];
    static HAND_SIDES = ['left', 'right'];
    static HAND_TIMEOUT = 0.5;
    static HAND_BLEND_SECONDS = 0.12;

    /** Shortest signed angle from `from` to `to`, in (-PI, PI]. */
    static shortestAngle(from, to) {
        const tau = Math.PI * 2;
        return (to - from) - tau * Math.round((to - from) / tau);
    }

    constructor(club) {
        this.club = club;
        this.scene = club.scene;
        /** @type {Map<string, object>} */
        this.remotes = new Map();
        this.personalSpace = true;
        this.nameTags = true;
        this.muteAll = false;
        this._frame = 0;
        this._poseTime = 0;
        this._buildingPerson = false;
        this._armObserver = this.scene.onAfterAnimationsObservable.add(() => {
            for (const peer of this.remotes.values()) {
                if (peer.person?.arms && peer.root.isEnabled() && !peer.animPaused && this._hasTrackedHands(peer)) {
                    peer.person.arms.updateTrackedArms(peer.hands, peer.root.rotation.y,
                        peer.seated ? 1.2 : peer.eyeHeight);
                }
            }
        });
        this.onSpeakingChange = () => {};
    }

    /** @param {{pid?:string|null, avatar?:string|null}} [info] */
    ensurePeer(id, name, info = {}) {
        let peer = this.remotes.get(id);
        if (peer) {
            if (name && peer.name !== name) { peer.name = name; this._drawNameplate(peer); }
            if (info.avatar && info.avatar !== peer.avatarId) this.setAvatar(id, info.avatar);
            if (Object.hasOwn(info, 'appearance')) this.setAppearance(id, info.appearance);
            return peer;
        }

        const scene = this.scene;
        const root = new BABYLON.TransformNode(`remotePlayer_${id}`, scene);

        const body = BABYLON.MeshBuilder.CreateCapsule(`remoteBody_${id}`, { height: 1.6, radius: 0.28 }, scene);
        body.parent = root;
        body.position.y = 0.9;
        body.isVisible = false;
        body.isPickable = false;
        body.checkCollisions = true;

        peer = {
            id, name: name || 'Guest', pid: info.pid || null, avatarId: null, appearance: info.appearance || null, simulated: info.simulated === true,
            root, body, nameplate: null, person: null, detailLoading: false, detailRetryAt: 0, loadErrorShown: false,
            muted: false, speaking: false, isHost: false, hidden: false, culled: false, animPaused: false, seated: false,
            eyeHeight: AvatarManager.EYE_HEIGHT, wantedEye: AvatarManager.EYE_HEIGHT, eyeEasing: false, eyeY: 0, floorY: null,
            emojiPlane: null, emojiTimer: 0, lastEmojiAt: -Infinity,
            chatPlane: null, chatTimer: 0,
            gesture: { until: 0, last: -Infinity, dancing: false },
            speed: 0, prevX: NaN, prevZ: NaN,
            target: { x: root.position.x, y: root.position.y, z: root.position.z, rotY: 0, seated: false },
            hasState: false,
            handTargets: { left: null, right: null },
            hands: { left: null, right: null },
            handBuffers: { left: {}, right: {} },
            handsAt: -Infinity,
            audio: null
        };
        if (this.nameTags) peer.nameplate = this._createLabel(peer, root);
        this.remotes.set(id, peer);
        if (info.avatar) this.setAvatar(id, info.avatar);
        return peer;
    }

    // ───────────────────────── the person (a skinned Quaternius character) ─────────────────────────

    /** Give a guest a character; the collision capsule is never a visible fallback. */
    async setAvatar(id, avatarId) {
        const peer = this.remotes.get(id);
        if (!peer || peer.avatarId === avatarId) return;
        peer.avatarId = avatarId;
        if (peer.appearance?.base !== avatarId) peer.appearance = null;
        peer.detailRetryAt = 0;
        peer.loadErrorShown = false;
        this._disposePerson(peer);
        await this._requestPerson(peer);
    }

    setAppearance(id, appearance) {
        const peer = this.remotes.get(id);
        if (!peer) return;
        const next = window.AvatarAppearance.sanitize(appearance);
        if (next && next.base !== peer.avatarId) return;
        if (window.AvatarAppearance.key(next) === window.AvatarAppearance.key(peer.appearance)) return;
        peer.appearance = next;
        peer.detailRetryAt = 0;
        peer.loadErrorShown = false;
        this._disposePerson(peer);
    }

    setUploadedAvatar(id, model) {
        const peer = this.remotes.get(id);
        if (!peer || JSON.stringify(peer.uploadedAvatar || null) === JSON.stringify(model)) return;
        peer.uploadedAvatar = model;
        peer.detailRetryAt = 0;
        peer.loadErrorShown = false;
        this._disposePerson(peer);
    }

    _peopleCount() {
        let live = 0;
        for (const other of this.remotes.values()) if (other.person) live++;
        return live;
    }

    _updatePeople() {
        if (this._buildingPerson) return;
        let next = null;
        for (const peer of this.remotes.values()) {
            if (peer.person || !peer.avatarId || peer.detailRetryAt > this._poseTime) continue;
            if (!next || (next.animPaused || next.culled) && !peer.animPaused && !peer.culled) next = peer;
        }
        if (next) void this._requestPerson(next);
    }

    async _requestPerson(peer) {
        if (this._buildingPerson || peer.person || peer.detailLoading) return false;
        this._buildingPerson = true;
        peer.detailLoading = true;
        const avatarId = peer.avatarId;
        const uploadedAvatar = peer.uploadedAvatar || null;
        const generation = this.club._characterStyles?.generation || 0;
        try {
            if (await this._buildPerson(peer)) return true;
            if (this.remotes.get(peer.id) !== peer || peer.avatarId !== avatarId) return false;
            if ((peer.uploadedAvatar || null) !== uploadedAvatar) return false;
            if ((this.club._characterStyles?.generation || 0) !== generation) return false;
            throw new Error(`Character ${avatarId} is not available.`);
        } catch (error) {
            if (this.remotes.get(peer.id) !== peer || (peer.uploadedAvatar || null) !== uploadedAvatar) return false;
            console.error(`Remote avatar ${peer.id} failed to load`, error);
            if (this.remotes.get(peer.id) === peer && peer.avatarId === avatarId) {
                peer.detailRetryAt = this._poseTime + 5;
                if (!peer.loadErrorShown) {
                    peer.loadErrorShown = true;
                    this.club.showErrorMessage?.('A guest appearance could not load. Retrying shortly.');
                }
            }
            return false;
        } finally {
            peer.detailLoading = false;
            this._buildingPerson = false;
        }
    }

    getDiagnostics() {
        return {
            participants: [...this.remotes.values()].filter(peer => !peer.eventPerformer).length + 1,
            detailedAvatars: this._peopleCount(),
            detailBudget: this.remotes.size,
            fallbackAvatars: 0,
            loadingAvatars: this.remotes.size - this._peopleCount(),
            voiceStreams: Array.from(this.remotes.values()).filter(peer => peer.audio).length
        };
    }

    async _buildPerson(peer) {
        if (peer.uploadedAvatar) return this._buildUploadedPerson(peer);
        const club = this.club;
        const Crowd = window.VRClubAudioCrowd;
        const avatarId = peer.avatarId;
        if (!avatarId || !Crowd || !club._loadCrowdSource || !club._crowdSourceContainers) return false;
        if (peer.person) return false;
        const index = Crowd.sourceIndex(avatarId);
        if (index < 0) return false;
        const generation = club._characterStyles?.generation || 0;
        const appearance = peer.appearance || null;
        const appearanceKey = appearance ? window.AvatarAppearance.key(appearance) : '';
        const container = club._loadPlayerSource ? await club._loadPlayerSource(avatarId, club.getCharacterStyle?.() || 'quaternius', appearance) : await club._loadCrowdSource(index);
        // The guest may have left, changed avatar or been given a body by a faster call while the file loaded.
        if (!container || this.remotes.get(peer.id) !== peer || peer.avatarId !== avatarId || peer.person || peer.uploadedAvatar) return false;
        if ((club._characterStyles?.generation || 0) !== generation) return false;
        if (appearanceKey !== (peer.appearance ? window.AvatarAppearance.key(peer.appearance) : '')) return false;

        const prefix = `peer${peer.id}_`;
        const entry = club._instantiatePlayer ? club._instantiatePlayer(container, prefix, appearance) :
            container.instantiateModelsToScene(name => `${prefix}${name}`, false, { doNotInstantiate: true });
        const node = entry.rootNodes[0];
        if (!node) { entry.dispose(); return false; }
        node.parent = peer.root;
        node.position.set(0, 0, 0);
        node.rotationQuaternion = null;
        node.rotation.set(0, 0, 0);
        node.scaling.setAll(1);
        node.computeWorldMatrix(true);
        // Normalise on real-world height, as the crowd does, and stand the feet on the guest's floor.
        const height = (AvatarManager.PERSON_HEIGHT[avatarId[0]] || 1.72) * (peer.eyeHeight / AvatarManager.EYE_HEIGHT);
        let bounds = node.getHierarchyBoundingVectors(true, mesh => !mesh.metadata?.vrclubAdornment);
        const rawHeight = bounds.max.y - bounds.min.y;
        if (container.character) {
            const minY = bounds.min.y - peer.root.getAbsolutePosition().y;
            node.scaling.setAll(peer.eyeHeight / (container.character.eye[1] - minY));
        } else if (rawHeight > 1e-6) node.scaling.setAll(height / rawHeight);
        node.computeWorldMatrix(true);
        bounds = node.getHierarchyBoundingVectors(true, mesh => !mesh.metadata?.vrclubAdornment);
        node.position.y += peer.root.getAbsolutePosition().y - bounds.min.y;

        const meshes = [];
        node.getChildMeshes().forEach(mesh => {
            mesh.isPickable = false;
            mesh.alwaysSelectAsActiveMesh = true;   // skinned bind-pose bounds cull wrongly
            mesh.renderingGroupId = 0;
            meshes.push(mesh);
        });

        // Keep the clips a guest can play; any other would still be evaluated every frame.
        const wanted = new Set(['Idle', 'Walk', 'Run', 'Wave', 'Yes', 'Dance_Loop', 'Seated_Loop', 'Seated_Low_Loop', 'Idle_Talking_Loop']);
        const groups = {};
        for (const group of entry.animationGroups) {
            const clip = group.name.startsWith(prefix) ? group.name.slice(prefix.length) : group.name;
            if (!wanted.has(clip)) { group.dispose(); continue; }
            group.enableBlending = true;
            group.blendingSpeed = 0.06;
            groups[clip] = group;
        }
        if (!groups.Idle) { entry.dispose(); return false; }

        const arms = AvatarRig.createTrackedArms(node, prefix);
        if (!arms) console.warn(`Live arm tracking unavailable for avatar ${avatarId}: required modular bones are missing.`);
        peer.person = { entry, node, meshes, groups, arms, character: container.character || null, current: null, speedRatio: 1 };
        peer.body.isVisible = false;   // stays as the collision body
        if (peer.hasState) this._updateClip(peer);
        else this._play(peer, 'Idle', true, 1);
        this._applyHidden(peer);
        if (this.club._refreshContactShadows) this.club._refreshContactShadows();
        return true;
    }

    _disposePerson(peer) {
        const person = peer.person;
        if (!person) return;
        peer.person = null;
        this.club._mirrorSignature = null;
        if (person.rig) {
            person.rig.dispose();
            person.container.dispose();
        } else try { person.entry.dispose(); } catch (_) { /* already gone */ }
    }

    async _buildUploadedPerson(peer) {
        const model = peer.uploadedAvatar;
        const bytes = await this.club._uploadedAvatarSharing().download(peer.id, model);
        if (this.remotes.get(peer.id) !== peer || peer.uploadedAvatar !== model || peer.person) return false;
        const url = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
        let container;
        try { container = await BABYLON.SceneLoader.LoadAssetContainerAsync('', url, this.scene, null, '.glb'); }
        finally { URL.revokeObjectURL(url); }
        if (this.remotes.get(peer.id) !== peer || peer.uploadedAvatar !== model || peer.person) {
            container.dispose();
            return false;
        }
        let rig;
        try {
            this.club._prepareAvatarMaterials?.(container.materials, null);
            for (const group of container.animationGroups) group.stop();
            rig = new AvatarRig(this.club, container, { eyeHeight: peer.eyeHeight, allowCustomSkeleton: true });
            if (!rig.ok) throw new Error('The shared avatar does not have a supported humanoid skeleton.');
            window.CustomAvatarAppearance.apply(rig, model.appearance);
            rig.root.setEnabled(false);
            peer.person = { rig, container, entry: rig.entry, node: rig.root, meshes: rig.meshes, groups: {}, arms: null,
                current: null, pose: { x: 0, z: 0, groundY: 0, eyeY: peer.eyeHeight, headYaw: 0, headPitch: 0, bodyYaw: 0,
                    seated: false, seatY: 0, left: null, right: null }, hands: { left: {}, right: {} } };
            this._updateUploadedPerson(peer, 1 / 60);
            this._applyHidden(peer);
            this.club._restoreLightBudgets?.();
            this.club._refreshContactShadows?.();
            return true;
        } catch (error) {
            rig?.dispose();
            container.dispose();
            throw error;
        }
    }

    _updateUploadedPerson(peer, dt) {
        const person = peer.person, rig = person.rig, p = peer.root.position, pose = person.pose;
        rig.setEyeHeight(peer.eyeHeight);
        pose.x = p.x; pose.z = p.z; pose.groundY = p.y;
        pose.eyeY = p.y + peer.eyeHeight;
        pose.headYaw = pose.bodyYaw = peer.root.rotation.y;
        pose.headPitch = 0;
        pose.seated = peer.seated;
        pose.seatY = p.y + (Number.isFinite(peer.seatH) ? peer.seatH : 0.76);
        for (const side of AvatarManager.HAND_SIDES) {
            const source = peer.hands[side];
            if (!source) { pose[side] = null; continue; }
            const hand = person.hands[side];
            hand.x = p.x + source.x; hand.y = p.y + peer.eyeHeight + source.y; hand.z = p.z + source.z;
            hand.fx = source.fx; hand.fy = source.fy; hand.fz = source.fz;
            hand.ux = source.ux; hand.uy = source.uy; hand.uz = source.uz;
            pose[side] = hand;
        }
        rig.update(dt, pose);
    }

    refreshCharacterStyle() {
        for (const peer of this.remotes.values()) {
            this._disposePerson(peer);
            peer.detailRetryAt = 0;
            peer.loadErrorShown = false;
        }
    }

    /** Start (or keep) a clip. A running clip is stopped first: one skeleton evaluates one animation. */
    _play(peer, clip, loop, speedRatio) {
        const person = peer.person;
        if (!person) return;
        const group = person.groups[clip];
        if (!group) return;
        if (person.current === clip) {
            group.speedRatio = speedRatio;
            return;
        }
        const previous = person.groups[person.current];
        if (previous) previous.stop();
        group.start(loop, speedRatio);
        group.speedRatio = speedRatio;
        person.current = clip;
        if (peer.hidden || peer.culled || peer.animPaused) group.pause();
        if (!loop) {
            group.onAnimationGroupEndObservable.addOnce(() => {
                if (peer.person && peer.person.current === clip) peer.person.current = null;
            });
        }
    }

    /** One of 'wave', 'nod', 'dance', 'stop' from a guest. */
    playGesture(id, gesture) {
        const peer = this.remotes.get(id);
        if (!peer) return;
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        if (now - peer.gesture.last < AvatarManager.GESTURE_MIN_INTERVAL) return;
        peer.gesture.last = now;
        if (gesture === 'dance') { peer.gesture.dancing = true; return; }
        if (gesture === 'stop') { peer.gesture.dancing = false; return; }
        const person = peer.person;
        const clip = gesture === 'wave' ? 'Wave' : gesture === 'nod' ? 'Yes' : null;
        if (!person || !clip || !person.groups[clip]) return;
        peer.gesture.dancing = false;
        this._play(peer, clip, false, 1);
    }

    // ───────────────────────── name tag ─────────────────────────

    /**
     * A label material: the canvas is both the colour and the alpha, and it never writes depth. That last part is not
     * cosmetic. A StandardMaterial is pre-pass capable while it writes depth, so on the desktop tiers with screen-space
     * reflections it rendered into the SSR pre-pass, and the SSR composition drew the tag and every emoji as black
     * shapes (mobile and Quest have no SSR, so they looked right). A material that does not write depth is drawn on the
     * colour attachment only, whenever and however the pre-pass renderer is created.
     */
    _labelMaterial(name, texture) {
        const mat = new BABYLON.StandardMaterial(name, this.scene);
        mat.diffuseTexture = texture;
        mat.emissiveColor = new BABYLON.Color3(1, 1, 1);
        mat.disableLighting = true;
        mat.backFaceCulling = false;
        mat.useAlphaFromDiffuseTexture = true;
        mat.disableDepthWrite = true;
        mat.fogEnabled = false;
        return mat;
    }

    _createLabel(peer, root) {
        const scene = this.scene;
        const id = peer.id;
        const plane = BABYLON.MeshBuilder.CreatePlane(`remoteLabel_${id}`,
            { width: AvatarManager.TAG_WIDTH, height: AvatarManager.TAG_HEIGHT }, scene);
        plane.parent = root;
        plane.position.y = AvatarManager.TAG_Y;
        plane.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
        plane.isPickable = false;

        // Twice the old resolution on a plane about half the size, with mipmaps so the name stays legible from across
        // the floor instead of shimmering into noise.
        const dt = new BABYLON.DynamicTexture(`remoteLabelTex_${id}`, { width: 512, height: 128 }, scene, true);
        dt.hasAlpha = true;
        plane.material = this._labelMaterial(`remoteLabelMat_${id}`, dt);
        plane.setEnabled(this.nameTags);
        peer.nameplate = plane;
        this._drawNameplate(peer);
        return plane;
    }

    /** The tag: the name, a crown for the host, a red name when muted, a green outline while they speak. */
    _drawNameplate(peer) {
        if (!this.nameTags) return;
        const dt = peer.nameplate && peer.nameplate.material && peer.nameplate.material.diffuseTexture;
        if (!dt) return;
        const ctx = dt.getContext();
        const { width, height } = dt.getSize();
        ctx.clearRect(0, 0, width, height);
        const text = `${peer.isHost ? '\u{1F451} ' : ''}${String(peer.name || 'Guest').slice(0, 16)}${peer.muted ? ' \u{1F507}' : ''}`;
        // A pill only as wide as the name, so a short name is a small tag rather than a long dark bar.
        let size = 64;
        ctx.font = `bold ${size}px sans-serif`;
        const maxText = width - 56;
        const measured = ctx.measureText(text).width;
        if (measured > maxText) {
            size = Math.max(36, Math.floor(size * maxText / measured));
            ctx.font = `bold ${size}px sans-serif`;
        }
        const textWidth = Math.min(maxText, ctx.measureText(text).width);
        const pillW = Math.min(width - 4, textWidth + 48);
        const pillH = height - 12;
        const x = (width - pillW) / 2, y = 6, r = pillH / 2;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + pillW, y, x + pillW, y + pillH, r);
        ctx.arcTo(x + pillW, y + pillH, x, y + pillH, r);
        ctx.arcTo(x, y + pillH, x, y, r);
        ctx.arcTo(x, y, x + pillW, y, r);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fill();
        if (peer.speaking) {
            ctx.strokeStyle = '#3dff9a';
            ctx.lineWidth = 8;
            ctx.stroke();
        }
        ctx.fillStyle = peer.muted ? '#ff8f8f' : '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, width / 2, height / 2 + 2, maxText);
        dt.update();
    }

    /** Show or hide every guest's name tag (emoji bubbles stay: they are what the guest chose to say). */
    setNameTags(enabled) {
        const show = !!enabled;
        if (this.nameTags === show) return;
        this.nameTags = show;
        for (const peer of this.remotes.values()) {
            if (show && !peer.nameplate) {
                peer.nameplate = this._createLabel(peer, peer.root);
            } else if (peer.nameplate) {
                if (show) this._drawNameplate(peer);
                peer.nameplate.setEnabled(show);
            }
        }
    }

    setHost(id, isHost) {
        const peer = this.remotes.get(id);
        if (!peer || peer.isHost === !!isHost) return;
        peer.isHost = !!isHost;
        this._drawNameplate(peer);
    }

    // ───────────────────────── state, emoji ─────────────────────────

    /**
     * A guest's standing eye height (`state.eh`, 1.1-2.1 m; absent from older clients and relays = the standard
     * 1.7 m). The person is scaled by its ratio to 1.7, so the default is exactly the old size, and the root sits that
     * far below the sender's eye. A change is eased in `_easeEyeHeight()` (people do not grow in a frame); the first
     * sample, and one before the person exists, applies at once.
     */
    _setEyeHeight(peer, eh) {
        peer.wantedEye = Number.isFinite(eh) && eh >= 1.1 && eh <= 2.1 ? eh : AvatarManager.EYE_HEIGHT;
        if (!peer.hasState || !peer.person) this._applyEyeHeight(peer, peer.wantedEye);
    }

    _applyEyeHeight(peer, value) {
        if (value === peer.eyeHeight) return;
        const ratio = value / peer.eyeHeight;
        peer.eyeHeight = value;
        const node = peer.person && peer.person.node;
        if (!node) return;
        if (peer.person.rig) return;
        // The feet offset is proportional to the scale, so one multiply keeps them on the floor.
        node.scaling.scaleInPlace(ratio);
        node.position.y *= ratio;
        if (peer.person.arms) peer.person.arms.invalidateLimbs();
    }

    /** Moves the person's height toward the sender's at 0.3 m/s; changes under 2 cm are ignored so estimator noise never re-fits a skeleton. */
    _easeEyeHeight(peer, dt) {
        const wanted = peer.wantedEye;
        if (wanted === undefined || wanted === peer.eyeHeight) return;
        const gap = wanted - peer.eyeHeight;
        if (Math.abs(gap) < 0.02 && !peer.eyeEasing) return;
        peer.eyeEasing = true;
        const step = AvatarManager.EYE_EASE_SPEED * dt;
        if (Math.abs(gap) <= step) { peer.eyeEasing = false; this._applyEyeHeight(peer, wanted); return; }
        this._applyEyeHeight(peer, peer.eyeHeight + Math.sign(gap) * step);
    }

    /**
     * Where the person's root stands. Normally the sender's eye minus their eye height; when that would put it under their
     * own floor (a crouch, a seated headset without Seated mode) it stays ON the floor, upright, instead of sinking. A floor
     * more than 0.9 m above the estimate is a stale or wrong value and is ignored.
     */
    _rootY(peer) {
        const below = peer.eyeY - peer.wantedEye;
        const floor = peer.floorY;
        return Number.isFinite(floor) && floor > below && floor - below <= AvatarManager.FLOOR_CLAMP ? floor : below;
    }

    /** @param {{x:number,y:number,z:number,rotY:number,seated?:boolean,floorY?:number,eh?:number}} state */
    updatePeerState(id, name, state, info) {
        if (!state) return;
        const peer = this.ensurePeer(id, name, info || {});
        if (peer.simulated && typeof state.dancing === 'boolean') peer.gesture.dancing = state.dancing;
        peer.talking = peer.simulated && state.talking === true;
        const finite = value => (Number.isFinite(value) ? value : 0);
        peer.target.x = finite(state.x);
        // Place the root on the sender's floor so the head (root + EYE_HEIGHT) lands at
        // their eye. Using the eye height as the root floated every guest ~1.7 m up.
        peer.target.seated = state.seated === true;
        this._setEyeHeight(peer, state.eh);
        peer.eyeY = finite(state.y);
        peer.floorY = Number.isFinite(state.floorY) ? state.floorY : null;
        peer.seatH = Number.isFinite(state.seatH) ? state.seatH : null;
        peer.target.y = peer.target.seated ? finite(state.floorY) : this._rootY(peer);
        peer.target.z = finite(state.z);
        peer.target.rotY = finite(state.rotY);
        for (const side of ['left', 'right']) {
            const hand = state.hands?.[side];
            const valid = hand && AvatarManager.HAND_KEYS.every(key => Number.isFinite(hand[key])) &&
                Math.hypot(hand.x, hand.y, hand.z) <= 1.5;
            peer.handTargets[side] = valid ? hand : null;
        }
        peer.handsAt = this._poseTime;
        if (!peer.hasState) {
            // Snap on the first sample instead of sliding in from the world origin.
            peer.hasState = true;
            peer.root.position.set(peer.target.x, peer.target.y, peer.target.z);
            peer.root.rotation.y = peer.target.rotY;
            peer.prevX = peer.target.x; peer.prevZ = peer.target.z;
        }
    }

    showEmoji(id, emoji) {
        const peer = this.remotes.get(id);
        if (!peer || !AvatarManager.ALLOWED_EMOJI.has(emoji)) return;
        // Each reaction allocates a mesh, material and DynamicTexture, so a flooding
        // peer must not be able to churn GPU resources on every other guest.
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        if (now - peer.lastEmojiAt < AvatarManager.EMOJI_MIN_INTERVAL) return;
        peer.lastEmojiAt = now;
        this._clearEmoji(peer);

        const scene = this.scene;
        const plane = BABYLON.MeshBuilder.CreatePlane(`remoteEmoji_${id}`, { size: AvatarManager.EMOJI_SIZE }, scene);
        plane.parent = peer.root;
        plane.position.y = AvatarManager.EMOJI_Y;
        plane.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
        plane.isPickable = false;

        const dt = new BABYLON.DynamicTexture(`remoteEmojiTex_${id}`, { width: 128, height: 128 }, scene, false);
        dt.hasAlpha = true;
        const ctx = dt.getContext();
        ctx.font = '96px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(emoji, 64, 68);
        dt.update();

        plane.material = this._labelMaterial(`remoteEmojiMat_${id}`, dt);

        peer.emojiPlane = plane;
        peer.emojiTimer = 2.2;
    }

    _clearEmoji(peer) {
        if (!peer.emojiPlane) return;
        peer.emojiPlane.material.diffuseTexture.dispose();
        peer.emojiPlane.material.dispose();
        peer.emojiPlane.dispose();
        peer.emojiPlane = null;
    }

    // ───────────────────────── voice ─────────────────────────

    /** Anchors a remote guest's WebRTC voice stream as spatial audio at their avatar. */
    attachVoice(id, mediaStream) {
        const peer = this.remotes.get(id);
        if (!peer) return;
        // A guest who has not yet started any audio (no default stream, no upload)
        // has no AudioContext yet - create the same shared one music/crowd-ambience
        // will reuse, rather than silently dropping their voice.
        if (!this.club.audioContext && typeof this.club._ensureAudioContext === 'function') {
            this.club._ensureAudioContext();
        }
        if (!this.club.audioContext) return;
        this.detachVoice(id);

        const ctx = this.club.audioContext;
        const source = ctx.createMediaStreamSource(mediaStream);
        const panner = ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = 1.5;
        panner.maxDistance = 30;
        panner.rolloffFactor = 1.2;
        // Speech is not omnidirectional: about 6 dB quieter directly behind the talker (see _updateVoiceAcoustics).
        panner.coneInnerAngle = 90;
        panner.coneOuterAngle = 360;
        panner.coneOuterGain = 0.55;
        const gain = ctx.createGain();
        gain.gain.value = peer.muted || this.muteAll ? 0 : 1.0;
        // A level meter for the speaking indicator; it is a dead end (nothing is connected after it).
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;

        // The room's effect on this voice: a low-pass for distance and walls, a level for walls, and a send into
        // the room's reverb. Absent in isolated stubs, where the original source -> panner -> gain chain remains.
        const room = !!this.club.voiceReverbSend && typeof this.club.getVoiceAcoustics === 'function' &&
            typeof ctx.createBiquadFilter === 'function';
        let filter = null, shape = null, wet = null;
        source.connect(analyser);
        if (room) {
            filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = 17000;
            shape = ctx.createGain();
            wet = ctx.createGain();
            wet.gain.value = 0;
            // The mute gain comes first, so muting silences the reverb send as well.
            source.connect(gain);
            gain.connect(panner);
            gain.connect(wet);
            wet.connect(this.club.voiceReverbSend);
            panner.connect(filter);
            filter.connect(shape);
            shape.connect(ctx.destination);
        } else {
            source.connect(panner);
            panner.connect(gain);
            gain.connect(ctx.destination);
        }

        // Chromium (desktop Chrome/Edge and Quest Browser) delivers no samples from a
        // remote WebRTC stream into Web Audio unless the stream is also attached to a
        // media element. The element stays muted: the HRTF panner is the only audible path.
        let element = null;
        if (typeof Audio !== 'undefined') {
            element = new Audio();
            element.muted = true;
            element.autoplay = true;
            element.srcObject = mediaStream;
            const played = element.play();
            if (played && typeof played.catch === 'function') played.catch(() => { /* muted: allowed */ });
        }
        peer.audio = { source, panner, gain, analyser, filter, shape, wet, element, level: new Uint8Array(analyser.fftSize) };
    }

    detachVoice(id) {
        const peer = this.remotes.get(id);
        if (!peer || !peer.audio) return;
        for (const node of [peer.audio.source, peer.audio.panner, peer.audio.gain, peer.audio.analyser,
            peer.audio.filter, peer.audio.shape, peer.audio.wet]) {
            if (!node) continue;
            try { node.disconnect(); } catch { /* ignore */ }
        }
        if (peer.audio.element) {
            try { peer.audio.element.pause(); } catch { /* ignore */ }
            peer.audio.element.srcObject = null;
        }
        peer.audio = null;
        if (peer.speaking) { peer.speaking = false; this._drawNameplate(peer); }
    }

    /** Silence (or restore) one guest. Their connection stays up, so un-muting is instant. */
    setMuted(id, muted) {
        const peer = this.remotes.get(id);
        if (!peer) return;
        peer.muted = !!muted;
        this._applyGain(peer);
        this._drawNameplate(peer);
    }

    setMuteAll(muted) {
        this.muteAll = !!muted;
        for (const peer of this.remotes.values()) this._applyGain(peer);
    }

    _applyGain(peer) {
        if (peer.audio && peer.audio.gain) peer.audio.gain.gain.value = peer.muted || this.muteAll ? 0 : 1.0;
    }

    // ───────────────────────── safety: the personal-space bubble ─────────────────────────

    setPersonalSpace(enabled) {
        this.personalSpace = !!enabled;
        if (!this.personalSpace) for (const peer of this.remotes.values()) { peer.hidden = false; this._applyHidden(peer); }
    }

    _applyHidden(peer) {
        // Everything of theirs except the voice: the tag, the body, the emoji and the collision capsule.
        peer.root.setEnabled(!peer.hidden && !peer.culled);
        if (peer.person?.rig) peer.person.rig.root.setEnabled(!peer.hidden && !peer.culled);
        const group = peer.person?.groups[peer.person.current];
        if (group) {
            const paused = peer.hidden || peer.culled || peer.animPaused;
            if (paused && group.isPlaying) group.pause();
            else if (!paused && !group.isPlaying) group.restart();
        }
    }

    /**
     * A guest out on the street while this guest is deep inside the club (the street is not drawn, and the walls stand
     * between them) cannot be seen: neither drawn nor animated here. Their position keeps interpolating, so their voice
     * stays where they are, and nobody needs to agree on this: it is only what this device spends effort on. They are
     * back, mid-clip and unmoved, the moment the street is drawn again. In the room, the shared crowd visibility helper
     * holds only clearly rearward poses, with hysteresis and a close-range exception; a live mirror keeps every pose on.
     */
    _updateCulling(peer) {
        const club = this.club, City = window.CityLayout;
        const away = !!(City && club._cityVisible === false
            && City.exteriorAmount(peer.root.position.x, peer.root.position.z) > 0.5) ||
            !!(peer.eventPerformer && club.peopleVisibility?.dj === false);
        const person = peer.person;
        const group = person && person.groups[person.current];
        const camera = club._playerCamera ? club._playerCamera() : this.scene?.activeCamera;
        const eye = camera && (camera.globalPosition || camera.position);
        let animPaused = false;
        if (!away && eye && camera.getDirectionToRef && typeof window.VRClubAudioCrowd?.needsAnimation === 'function' &&
            !club.restroomMirrorTexture?.refreshRate) {
            const gaze = this._gaze || (this._gaze = new BABYLON.Vector3());
            camera.getDirectionToRef(BABYLON.Axis.Z, gaze);
            const p = peer.root.position;
            animPaused = !window.VRClubAudioCrowd.needsAnimation(!!peer.animPaused,
                eye.x, eye.y, eye.z, gaze.x, gaze.y, gaze.z, p.x, p.y + 0.9, p.z);
        }
        if (away !== !!peer.culled || animPaused !== !!peer.animPaused) {
            const visibilityChanged = away !== !!peer.culled;
            peer.culled = away;
            peer.animPaused = animPaused;
            this._applyHidden(peer);
            if (visibilityChanged && club._refreshContactShadows) club._refreshContactShadows();
        }
        // A clip that started while they were away (a body that finished loading) is held too.
        if ((away || animPaused) && group && group.isPlaying) group.pause();
    }

    _updateBubble(peer) {
        if (!this.personalSpace) return;
        const camera = this.club._playerCamera ? this.club._playerCamera() : this.scene.activeCamera;
        const eye = camera && (camera.globalPosition || camera.position);
        if (!eye) return;
        const dx = eye.x - peer.root.position.x, dz = eye.z - peer.root.position.z;
        const near = Math.hypot(dx, dz);
        const level = Math.abs(eye.y - (peer.root.position.y + peer.eyeHeight)) < 1.6;
        const hidden = peer.hidden ? !(near > AvatarManager.BUBBLE_SHOW || !level) : (near < AvatarManager.BUBBLE_HIDE && level);
        if (hidden !== peer.hidden) { peer.hidden = hidden; this._applyHidden(peer); }
    }

    // ───────────────────────── lifecycle ─────────────────────────

    removePeer(id) {
        const peer = this.remotes.get(id);
        if (!peer) return;
        this.detachVoice(id);
        this._clearEmoji(peer);
        if (peer.chatPlane) {
            peer.chatPlane.material.diffuseTexture.dispose();
            peer.chatPlane.material.dispose();
            peer.chatPlane.dispose();
            peer.chatPlane = null;
        }
        if (peer.nameplate) {
            peer.nameplate.material.diffuseTexture.dispose();
            peer.nameplate.material.dispose();
            peer.nameplate.dispose();
        }
        this._disposePerson(peer);
        peer.body.dispose();
        peer.root.dispose();
        this.remotes.delete(id);
        if (this.club._refreshContactShadows) this.club._refreshContactShadows();
    }

    /** What the people list shows. */
    list() {
        return [...this.remotes.values()].filter(peer => !peer.eventPerformer).map(peer => ({
            id: peer.id, name: peer.name, pid: peer.pid, avatar: peer.avatarId,
            muted: peer.muted, speaking: peer.speaking, isHost: peer.isHost
        }));
    }

    /** Called once per frame from VRClubAnimationCore.updateAnimations() with ctx.dt (seconds). */
    update(dt) {
        if (!(dt > 0)) return;
        // Exponential smoother compounded for frame-rate independence (see
        // .github/copilot-instructions.md - "never scale a bare retention rate").
        const step = dt;
        this._poseTime += step;
        this._updatePeople();
        const lerpK = 1 - (1 - 0.15) ** (step * 60);
        this._frame++;

        for (const peer of this.remotes.values()) {
            const root = peer.root;
            this._easeEyeHeight(peer, step);
            root.position.x += (peer.target.x - root.position.x) * lerpK;
            root.position.y += (peer.target.y - root.position.y) * lerpK;
            root.position.z += (peer.target.z - root.position.z) * lerpK;

            // JavaScript's % keeps the dividend's sign, so the previous wrap left
            // differences below -PI unwrapped and avatars spun the long way round.
            root.rotation.y += AvatarManager.shortestAngle(root.rotation.y, peer.target.rotY) * lerpK;
            peer.seated = peer.target.seated;
            peer.body.position.y = peer.seated ? 0.62 : 0.9;
            this._updateTrackedHands(peer, lerpK, step);
            // Out of sight this device skips only the pose: where they are, how fast they move and what they are doing
            // keep updating below, so on return the right clip starts straight away, in the right place.
            this._updateCulling(peer);

            if (peer.hasState) {
                // Ground speed, smoothed: it picks idle, walk or run, and the walk's playback rate.
                if (Number.isFinite(peer.prevX)) {
                    const instant = Math.hypot(root.position.x - peer.prevX, root.position.z - peer.prevZ) / step;
                    peer.speed += (Math.min(instant, 8) - peer.speed) * (1 - (1 - 0.2) ** (step * 60));
                }
                peer.prevX = root.position.x; peer.prevZ = root.position.z;
                if (peer.person && !peer.hidden && !peer.culled && !peer.animPaused) {
                    if (peer.person.rig) this._updateUploadedPerson(peer, step);
                    else this._updateClip(peer);
                }
            }
            this._updateBubble(peer);

            if (peer.audio && peer.audio.panner) {
                const voiceY = root.position.y + (peer.seated ? 1.2 : peer.eyeHeight);
                AudioUtils.setPannerPosition(peer.audio.panner, root.position.x, voiceY, root.position.z);
                if (this._frame % 3 === 0) this._updateVoiceAcoustics(peer, root.position.x, voiceY, root.position.z);
                if (this._frame % 6 === 0) this._updateSpeaking(peer);
            }

            this._updateFootsteps(peer, step);

            if (peer.emojiPlane) {
                peer.emojiTimer -= step;
                if (peer.emojiTimer <= 0) this._clearEmoji(peer);
            }
            if (peer.chatPlane && peer.chatPlane.isEnabled()) {
                peer.chatTimer -= step;
                if (peer.chatTimer <= 0) peer.chatPlane.setEnabled(false);
            }
        }
    }

    _hasTrackedHands(peer) {
        return !!(peer.hands.left || peer.hands.right);
    }

    /**
     * A talker faces where their body faces; the room then colours the voice (distance and walls dull it, walls make
     * it quieter, distance adds reverb). Every third frame: the targets are smoothed by the audio nodes themselves.
     */
    _updateVoiceAcoustics(peer, x, y, z) {
        const audio = peer.audio, yaw = peer.root.rotation.y;
        AudioUtils.setPannerOrientation(audio.panner, Math.sin(yaw), 0, Math.cos(yaw));
        if (!audio.filter) return;
        const acoustics = this.club.getVoiceAcoustics(x, y, z);
        if (!acoustics) return;
        const now = this.club.audioContext.currentTime;
        audio.filter.frequency.setTargetAtTime(acoustics.cutoff, now, 0.1);
        audio.shape.gain.setTargetAtTime(acoustics.level, now, 0.1);
        audio.wet.gain.setTargetAtTime(acoustics.wet, now, 0.15);
    }

    /** A walking guest's footsteps, at a cadence that follows their speed (about 1.9 steps a second at a stroll). */
    _updateFootsteps(peer, dt) {
        const club = this.club;
        if (typeof club.playFoley !== 'function') return;
        if (!(peer.speed > 0.9) || peer.seated || peer.hidden || !peer.hasState) {
            peer.stepClock = 0.5;
            return;
        }
        peer.stepClock = (peer.stepClock || 0) + dt * Math.min(3.2, peer.speed / 0.74);
        if (peer.stepClock < 1) return;
        peer.stepClock -= 1;
        club.playFoley('step', peer.root.position.x, peer.root.position.y + 0.05, peer.root.position.z);
    }

    _updateTrackedHands(peer, k, dt) {
        for (const side of AvatarManager.HAND_SIDES) {
            const target = peer.handTargets[side];
            const tracked = !!target && this._poseTime - peer.handsAt <= AvatarManager.HAND_TIMEOUT;
            const fresh = !peer.hands[side];
            const hand = peer.handBuffers[side];
            if (!tracked) {
                if (!fresh) {
                    hand.weight = Math.max(0, hand.weight - dt / AvatarManager.HAND_BLEND_SECONDS);
                    if (hand.weight === 0) peer.hands[side] = null;
                }
                continue;
            }
            for (const key of AvatarManager.HAND_POSITION_KEYS) {
                if (fresh) hand[key] = target[key];
                else hand[key] += (target[key] - hand[key]) * k;
            }
            const pose = hand._orientation || (hand._orientation = {
                current: new BABYLON.Quaternion(), target: new BABYLON.Quaternion(),
                forward: new BABYLON.Vector3(), up: new BABYLON.Vector3(), matrix: new BABYLON.Matrix()
            });
            pose.forward.set(target.fx, target.fy, target.fz);
            pose.up.set(target.ux, target.uy, target.uz);
            BABYLON.Quaternion.FromLookDirectionRHToRef(pose.forward, pose.up, pose.target);
            if (fresh) pose.current.copyFrom(pose.target);
            else BABYLON.Quaternion.SlerpToRef(pose.current, pose.target, k, pose.current);
            pose.current.toRotationMatrix(pose.matrix);
            BABYLON.Vector3.TransformNormalFromFloatsToRef(0, 0, 1, pose.matrix, pose.forward);
            BABYLON.Vector3.TransformNormalFromFloatsToRef(0, 1, 0, pose.matrix, pose.up);
            hand.fx = pose.forward.x; hand.fy = pose.forward.y; hand.fz = pose.forward.z;
            hand.ux = pose.up.x; hand.uy = pose.up.y; hand.uz = pose.up.z;
            hand.weight = Math.min(1, (fresh ? 0 : hand.weight) + dt / AvatarManager.HAND_BLEND_SECONDS);
            peer.hands[side] = hand;
        }
    }

    // ───────────────────────── typed chat: a speech bubble over the sender ─────────────────────────

    /**
     * Show a typed message above the guest who sent it, for a few seconds (longer for a longer message). This is what
     * makes chat readable in the headset, where the DOM chat log cannot be seen. One plane per guest, redrawn per
     * message, so a chatty guest does not churn GPU resources. Text is drawn with fillText, never interpreted.
     */
    showChat(id, text) {
        const peer = this.remotes.get(id);
        if (!peer || typeof text !== 'string' || !text) return;
        if (!peer.chatPlane) peer.chatPlane = this._createChatPlane(peer);
        this._drawChat(peer.chatPlane.material.diffuseTexture, text);
        peer.chatPlane.setEnabled(true);
        peer.chatTimer = Math.min(AvatarManager.CHAT_MAX_SECONDS, AvatarManager.CHAT_MIN_SECONDS + text.length * 0.06);
    }

    _createChatPlane(peer) {
        const plane = BABYLON.MeshBuilder.CreatePlane(`remoteChat_${peer.id}`,
            { width: AvatarManager.CHAT_WIDTH, height: AvatarManager.CHAT_WIDTH * 160 / 512 }, this.scene);
        plane.parent = peer.root;
        plane.position.y = AvatarManager.CHAT_Y;
        plane.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
        plane.isPickable = false;
        const dt = new BABYLON.DynamicTexture(`remoteChatTex_${peer.id}`, { width: 512, height: 160 }, this.scene, true);
        dt.hasAlpha = true;
        plane.material = this._labelMaterial(`remoteChatMat_${peer.id}`, dt);
        plane.setEnabled(false);
        return plane;
    }

    /** Word-wrapped onto at most three lines inside a rounded white bubble; a longer message ends in an ellipsis. */
    _drawChat(dt, text) {
        const ctx = dt.getContext();
        const { width, height } = dt.getSize();
        ctx.clearRect(0, 0, width, height);
        const font = 30, lineHeight = 38, pad = 16, maxLines = 3, maxWidth = width - pad * 2 - 8;
        ctx.font = `600 ${font}px sans-serif`;
        const lines = AvatarManager.wrapText(text, maxWidth, maxLines, value => ctx.measureText(value).width);
        const boxH = lines.length * lineHeight + pad * 2 - 8;
        const boxW = Math.min(width - 4, Math.max(...lines.map(line => ctx.measureText(line).width)) + pad * 2 + 8);
        const x = (width - boxW) / 2, y = (height - boxH) / 2, r = 18;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + boxW, y, x + boxW, y + boxH, r);
        ctx.arcTo(x + boxW, y + boxH, x, y + boxH, r);
        ctx.arcTo(x, y + boxH, x, y, r);
        ctx.arcTo(x, y, x + boxW, y, r);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fill();
        ctx.fillStyle = '#111111';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        lines.forEach((line, i) => ctx.fillText(line, width / 2, y + pad - 4 + lineHeight * (i + 0.5)));
        dt.update();
    }

    /**
     * Greedy word wrap. `measure(text)` returns a width. A word wider than a line is split into line-sized pieces, and
     * text that needs more than `maxLines` ends in an ellipsis. Pure, so it is unit-tested without a canvas.
     */
    static wrapText(text, maxWidth, maxLines, measure) {
        const pieces = [];
        for (const word of String(text).split(' ').filter(Boolean)) {
            let rest = Array.from(word);
            while (rest.length) {
                let fit = rest.length;
                while (fit > 1 && measure(rest.slice(0, fit).join('')) > maxWidth) fit--;
                pieces.push(rest.slice(0, fit).join(''));
                rest = rest.slice(fit);
            }
        }
        const lines = [];
        let line = '';
        for (const piece of pieces) {
            const candidate = line ? `${line} ${piece}` : piece;
            if (!line || measure(candidate) <= maxWidth) { line = candidate; continue; }
            lines.push(line);
            line = piece;
        }
        if (line) lines.push(line);
        if (lines.length <= maxLines) return lines;
        const kept = lines.slice(0, maxLines);
        let last = kept[maxLines - 1];
        while (last && measure(`${last}\u2026`) > maxWidth) last = Array.from(last).slice(0, -1).join('');
        kept[maxLines - 1] = `${last}\u2026`;
        return kept;
    }

    /** Is anyone in the room audibly speaking right now (not muted)? Drives the music ducking. */
    anyoneSpeaking() {
        for (const peer of this.remotes.values()) if (peer.speaking) return true;
        return false;
    }

    _updateClip(peer) {
        const person = peer.person;
        if (peer.seated && (person.groups.Seated_Loop || person.groups.Seated_Low_Loop)) {
            peer.gesture.dancing = false;
            // A low seat (couch, toilet) has its own posture; an older client or relay sends no height: the stool posture.
            const low = Number.isFinite(peer.seatH) && peer.seatH < 0.6 && !!person.groups.Seated_Low_Loop;
            this._play(peer, low ? 'Seated_Low_Loop' : 'Seated_Loop', true, 1);
            return;
        }
        const moving = peer.speed > AvatarManager.WALK_SPEED;
        // A gesture plays to its end; walking away from a dance ends it.
        const tracked = this._hasTrackedHands(peer);
        if (!tracked && (person.current === 'Wave' || person.current === 'Yes')) return;
        if (!tracked && !moving && peer.talking && person.groups.Idle_Talking_Loop) {
            this._play(peer, 'Idle_Talking_Loop', true, 1);
            return;
        }
        if (peer.gesture.dancing && moving) peer.gesture.dancing = false;
        if (!tracked && peer.gesture.dancing && person.groups.Dance_Loop) { this._play(peer, 'Dance_Loop', true, 1); return; }
        if (peer.speed > AvatarManager.RUN_SPEED && person.groups.Run) this._play(peer, 'Run', true, Math.min(1.5, peer.speed / 4));
        else if (moving && person.groups.Walk) {
            const stride = window.VRClubAudioCrowd?.walkClipSpeed(person.node, person.groups.Walk) || 1.4;
            this._play(peer, 'Walk', true, Math.min(1.9, Math.max(0.5, peer.speed / stride)));
        }
        else this._play(peer, 'Idle', true, 1);
    }

    _updateSpeaking(peer) {
        const audio = peer.audio;
        if (!audio || !audio.analyser) return;
        audio.analyser.getByteTimeDomainData(audio.level);
        let sum = 0;
        for (let i = 0; i < audio.level.length; i++) { const v = (audio.level[i] - 128) / 128; sum += v * v; }
        const speaking = !peer.muted && !this.muteAll && Math.sqrt(sum / audio.level.length) > 0.03;
        if (speaking === peer.speaking) return;
        peer.speaking = speaking;
        this._drawNameplate(peer);
        this.onSpeakingChange(peer.id, speaking);
    }

    dispose() {
        this.scene.onAfterAnimationsObservable.remove(this._armObserver);
        for (const id of [...this.remotes.keys()]) this.removePeer(id);
    }
}

window.AvatarManager = AvatarManager;
