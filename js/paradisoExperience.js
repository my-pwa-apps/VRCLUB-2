'use strict';
// Paradiso runtime: wandering spectators, gradual detail reduction, off-gaze guest animation LOD, entrance/street
// visibility, quiet room ambience (glasses at the bar, applause on a drop) and the desktop-only spectator camera.

(function () {
    /**
     * Gradual detail reduction with hysteresis: levels 0 (full) to 3. A struggling window steps up one level; four
     * healthy windows step down one. The global AdaptiveQuality tier change remains the last resort.
     */
    class ParadisoDetail {
        constructor({ evalSeconds = 5, holdSeconds = 12, recovery = 4, minFrames = 60 } = {}) {
            Object.assign(this, { evalSeconds, holdSeconds, recovery, minFrames });
            this.level = 0;
            this.healthy = 0;
            this.next = evalSeconds;
            this.quietUntil = 0;
        }

        pause(now) {
            this.healthy = 0;
            this.next = now + this.evalSeconds;
            this.quietUntil = now + this.holdSeconds;
        }

        evaluate(summary, now) {
            if (now < this.next) return null;
            this.next = now + this.evalSeconds;
            if (now < this.quietUntil || !summary || !(summary.frames >= this.minFrames)) return null;
            const struggling = summary.overBudgetShare >= 0.2 || summary.p95 > summary.budgetMs * 1.35;
            const comfortable = summary.overBudgetShare <= 0.03 && summary.p95 <= summary.budgetMs * 1.1;
            this.healthy = comfortable ? this.healthy + 1 : 0;
            if (struggling && this.level < 3) {
                this.level++;
                this.quietUntil = now + this.holdSeconds;
                return this.level;
            }
            if (this.healthy >= this.recovery && this.level > 0) {
                this.level--;
                this.healthy = 0;
                this.quietUntil = now + this.holdSeconds;
                return this.level;
            }
            return null;
        }
    }

    const SHOTS = Object.freeze([
        { from: [0, 2.2, 9.6], to: [0, 2.6, 2.5], look: [0, 4.4, -9] },
        { from: [-6.5, 6.4, 6.0], to: [-6.5, 6.4, -2.0], look: [1.0, 2.2, -7] },
        { from: [3.4, 1.7, -0.5], to: [-3.4, 1.7, -0.5], look: [0, 2.9, -8.5] },
        { from: [0.0, 9.4, 9.0], to: [0.0, 8.6, 6.8], look: [0, 2.0, -5] },
        { from: [-3.0, 3.0, -7.6], to: [3.0, 3.0, -7.6], look: [0, 1.8, 6] },
        { from: [7.6, 6.0, -1.0], to: [6.0, 9.2, 4.0], look: [-2.0, 5.5, -10] },
        { from: [-1.6, 3.4, -2.0], to: [1.6, 6.8, -2.0], look: [0, 7.4, -12] }
    ]);

    const ParadisoExperience = {
        /**
         * Spectators who walk a round (guest slots with `walker`). The position is a pure function of shared room time,
         * so everyone in a room sees the same person in the same place without any messages.
         */
        _updateParadisoWalkers() {
            if (!this.npcAvatars) return;
            const now = (Date.now() + (this.multiplayer?.client?.serverOffset || 0)) / 1000;
            for (const npc of this.npcAvatars) {
                const walker = npc.walker;
                if (!walker || !npc.root.isEnabled()) continue;
                if (!walker.clock) {
                    walker.clock = new window.MinglerClock(walker.route, walker.seed,
                        (x, z, level) => window.ParadisoLayout.walkLevel(x, z, level || walker.y), () => null);
                }
                const sample = walker.clock.sample(now + walker.offset);
                npc.root.position.set(sample.x, sample.level, sample.z);
                npc.root.rotation.y = sample.yaw;
                npc.collider?.position.set(sample.x, sample.level + 0.85, sample.z);
                if (!npc.animPaused) {
                    const walking = sample.phase === 'walk';
                    const stride = walking && VRClubAudioCrowd.walkClipSpeed(npc.root, npc.poses?.groups.get('Walk'));
                    VRClubAudioCrowd._playClip(npc, walking ? 'Walk' : 'Idle', walking ? walker.route.speed / stride : npc.baseSpeed);
                }
                this._moveContactShadow(npc);
            }
        },

        /** Show the entrance wing and street only from near or beyond the rear of the hall, and thin the haze outside. */
        _updateParadisoOutdoors(dt) {
            const cam = this._playerCamera();
            const position = cam && (cam.globalPosition || cam.position);
            if (!position) return;
            const near = !!this._paradisoSpectator || position.z > 6;
            for (const root of [this._paradisoFoyerRoot, this._paradisoStreetRoot]) {
                if (root && root.isEnabled() !== near) root.setEnabled(near);
            }
            const target = window.ParadisoLayout.outdoorAmount(position.x, position.z);
            this._exterior = (this._exterior || 0) + (target - (this._exterior || 0)) * (1 - Math.exp(-dt * 3));
        },

        /** Pause the guests clearly behind the viewer; same hysteresis as the street queue. */
        _updateParadisoCrowdActivity() {
            const cam = this._playerCamera();
            const eye = cam && (cam.globalPosition || cam.position);
            if (!eye || !this.npcAvatars) return;
            const gaze = this._paradisoGaze || (this._paradisoGaze = new BABYLON.Vector3());
            cam.getDirectionToRef(BABYLON.Axis.Z, gaze);
            const spectating = !!this._paradisoSpectator;
            for (const npc of this.npcAvatars) {
                if (!npc.name.startsWith('guest') || !npc.root?.isEnabled()) continue;
                const p = npc.root.position;
                const needs = spectating || VRClubAudioCrowd.needsAnimation(!!npc.animPaused, eye.x, eye.y, eye.z,
                    gaze.x, gaze.y, gaze.z, p.x, p.y + 0.9, p.z);
                if (needs === !npc.animPaused) continue;
                npc.animPaused = !needs;
                VRClubAudioCrowd._setAnimating(npc, needs);
            }
        },

        _applyParadisoDetail(level) {
            for (const system of [this.haze, this.dustMotes]) {
                if (!system) continue;
                if (system._paradisoBaseRate === undefined) system._paradisoBaseRate = system.emitRate;
                system.emitRate = system._paradisoBaseRate * (level >= 2 ? 0.6 : 1);
            }
            this.recordDiagnostic?.('quality', `Paradiso detail level ${level}`);
        },

        _updateParadisoDetail(now) {
            if (!this.autoQuality || !this._frameStats) return;
            const detail = this._paradisoDetail || (this._paradisoDetail = new ParadisoDetail());
            if (document.hidden || this._xrTransitioning || this._paradisoDetailVR !== this.isInVRMode) {
                this._paradisoDetailVR = this.isInVRMode;
                detail.pause(now);
                return;
            }
            if (now < detail.next) return;
            const level = detail.evaluate(this._frameStats.summary(this.frameBudgetMs()), now);
            if (level !== null) this._applyParadisoDetail(level);
        },

        /** A glass at the bar or applause on a drop: procedural, quiet, one voice at a time. */
        _playParadisoAmbience(kind) {
            const ctx = this.audioContext;
            const bus = this.crowdAmbienceUserGain;
            if (!ctx || !bus || ctx.state !== 'running' || !window.AudioUtils) return false;
            if (ctx.currentTime < (this._paradisoAmbienceUntil || 0)) return false;
            const rate = ctx.sampleRate;
            const seconds = kind === 'applause' ? 2.2 : 0.45;
            const buffers = this._paradisoAmbienceBuffers || (this._paradisoAmbienceBuffers = {});
            if (!buffers[kind]) {
                const buffer = ctx.createBuffer(1, Math.ceil(rate * seconds), rate);
                const data = buffer.getChannelData(0);
                let seed = 1234567;
                const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;
                if (kind === 'applause') {
                    for (let clap = 0; clap < 260; clap++) {
                        const at = Math.floor(Math.abs(noise()) * (data.length - 600));
                        const gain = 0.25 * Math.sin(Math.PI * at / data.length);
                        for (let i = 0; i < 520; i++) data[at + i] += noise() * gain * Math.exp(-i / 90);
                    }
                } else {
                    for (let i = 0; i < data.length; i++) {
                        const t = i / rate;
                        data[i] = 0.3 * Math.exp(-t * 14) * (Math.sin(2 * Math.PI * 2350 * t) + 0.5 * Math.sin(2 * Math.PI * 5120 * t));
                    }
                }
                buffers[kind] = buffer;
            }
            const source = ctx.createBufferSource();
            source.buffer = buffers[kind];
            const gain = ctx.createGain();
            gain.gain.value = kind === 'applause' ? 0.5 : 0.18;
            const panner = ctx.createPanner();
            panner.panningModel = 'equalpower';
            panner.refDistance = 2.5;
            panner.rolloffFactor = 1.4;
            const bar = window.PARADISO_VENUE.bar;
            if (kind === 'applause') window.AudioUtils.setPannerPosition(panner, 0, 2, 3);
            else window.AudioUtils.setPannerPosition(panner, bar.frontX, 1.6, (bar.startZ + bar.turnZ) / 2);
            source.connect(gain);
            gain.connect(panner);
            panner.connect(bus);
            source.onended = () => {
                source.disconnect();
                gain.disconnect();
                panner.disconnect();
            };
            source.start();
            this._paradisoAmbienceUntil = ctx.currentTime + seconds;
            return true;
        },

        _updateParadisoAmbience(dt) {
            const state = this._paradisoState;
            state.glassClock = (state.glassClock ?? 6) - dt;
            if (state.glassClock <= 0) {
                state.glassClock = 5 + ((this._paradisoGlassCount = (this._paradisoGlassCount || 0) + 1) * 37 % 9);
                this._playParadisoAmbience('glass');
            }
            const piece = this.showDirector?._setPiece;
            if (piece && piece === this.showDirector.setPieces.release && state.lastPiece !== piece) {
                this._playParadisoAmbience('applause');
            }
            state.lastPiece = piece;
        },

        /** Desktop only: slow camera moves with the UI hidden. Any input or entering VR ends it. */
        startParadisoSpectator() {
            if (this.venueId !== 'paradiso' || this.isInVRMode || this._paradisoSpectator || !this.camera) return false;
            const camera = this.camera;
            const spectator = this._paradisoSpectator = {
                saved: { position: camera.position.clone(), target: camera.getTarget().clone(), walk: this._walkLevel || 0 },
                shot: 0, time: 0, lastPhrase: null, lookAt: new BABYLON.Vector3()
            };
            camera.detachControl();
            document.body.classList.add('paradiso-spectator');
            const exit = event => {
                if (event.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                this.stopParadisoSpectator();
            };
            spectator.exit = exit;
            // Deferred so the click that started spectator mode does not end it.
            spectator.arm = setTimeout(() => {
                window.addEventListener('keydown', exit, true);
                window.addEventListener('pointerdown', exit, true);
            }, 250);
            this.showToast?.('Spectator camera: press any key or click to return.');
            return true;
        },

        stopParadisoSpectator() {
            const spectator = this._paradisoSpectator;
            if (!spectator) return false;
            clearTimeout(spectator.arm);
            window.removeEventListener('keydown', spectator.exit, true);
            window.removeEventListener('pointerdown', spectator.exit, true);
            this._paradisoSpectator = null;
            document.body.classList.remove('paradiso-spectator');
            if (this.camera) {
                this.camera.position.copyFrom(spectator.saved.position);
                this.camera.setTarget(spectator.saved.target);
                this._walkLevel = spectator.saved.walk;
                if (this.canvas) this.camera.attachControl(this.canvas, true);
            }
            return true;
        },

        _updateParadisoSpectator(dt) {
            const spectator = this._paradisoSpectator;
            if (!spectator) return;
            if (this.isInVRMode) {
                this.stopParadisoSpectator();
                return;
            }
            const vj = this.vjDirector;
            const phrase = vj && Number.isFinite(vj.beatNumber) ? Math.floor(vj.beatNumber / 32) : null;
            const bpm = vj?.bpm || 120;
            const duration = 32 * 60 / bpm;
            spectator.time += dt;
            const release = this.showDirector?._setPiece === this.showDirector?.setPieces?.release;
            const musical = phrase !== null && spectator.lastPhrase !== null && phrase !== spectator.lastPhrase && spectator.time > 6;
            if (musical || spectator.time >= duration || (release && spectator.time > 3 && spectator.shot !== 6)) {
                spectator.shot = release ? 6 : (spectator.shot + 1) % SHOTS.length;
                spectator.time = 0;
            }
            spectator.lastPhrase = phrase;
            const shot = SHOTS[spectator.shot];
            const t = Math.min(1, spectator.time / duration);
            const eased = t * t * (3 - 2 * t);
            const camera = this.camera;
            camera.position.set(
                shot.from[0] + (shot.to[0] - shot.from[0]) * eased,
                shot.from[1] + (shot.to[1] - shot.from[1]) * eased,
                shot.from[2] + (shot.to[2] - shot.from[2]) * eased);
            spectator.lookAt.set(shot.look[0], shot.look[1], shot.look[2]);
            camera.setTarget(spectator.lookAt);
        },

        /** The DJ spawns after the hall (and can be swapped), so the stage light follows the current performer. */
        _lightParadisoDJ() {
            const state = this._paradisoState;
            const dj = this.npcAvatars?.find(npc => npc.name === 'djPerformer');
            if (dj && dj !== state.litDJ && state.stageLight) {
                state.litDJ = dj;
                this._extendAccentLight(state.stageLight, dj.meshes);
            }
        },

        /** Everything Paradiso does per frame. */
        updateParadiso(ctx) {
            if (this.venueId !== 'paradiso' || !this._paradisoState) return;
            const dt = Math.min(0.1, Math.max(0, ctx?.dt || 0));
            const state = this._paradisoState;
            this._updateParadisoSpectator(dt);
            state.frame = (state.frame || 0) + 1;
            if (state.frame % 30 === 1) this._lightParadisoDJ();
            if ((this._paradisoDetail?.level || 0) < 3 || state.frame % 2 === 0) {
                const step = state.architectureStep || (state.architectureStep = { dt: 0 });
                step.dt = (this._paradisoDetail?.level || 0) < 3 ? dt : dt * 2;
                this.updateParadisoArchitecture(step);
            }
            this._updateParadisoWalkers();
            this._updateParadisoOutdoors(dt);
            this._updateParadisoCrowdActivity();
            this._updateParadisoAmbience(dt);
            this._updateParadisoDetail(performance.now() / 1000);
        }
    };

    window.ParadisoDetail = ParadisoDetail;
    window.ParadisoExperience = ParadisoExperience;
})();
