'use strict';
// Paradiso runtime: the balcony audience silhouettes, gradual detail reduction, off-gaze guest animation LOD,
// quiet room ambience (glasses at the bar, applause on a drop) and the desktop-only spectator camera.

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

    const AUDIENCE_PER_TIER = Object.freeze({ ultra: 76, high: 52, balanced: 30 });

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
        _createParadisoAudience() {
            const state = this._paradisoState;
            const parts = [];
            // Vertex colours separate skin, hair and clothing; the per-instance colour then varies each person.
            const part = (mesh, r, g, b) => {
                const count = mesh.getTotalVertices();
                const colors = new Float32Array(count * 4);
                for (let i = 0; i < count; i++) colors.set([r, g, b, 1], i * 4);
                mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);
                parts.push(mesh);
                return mesh;
            };
            const profile = [[0.02, 0.86], [0.165, 0.9], [0.17, 0.98], [0.14, 1.12], [0.18, 1.28], [0.215, 1.4],
                [0.15, 1.47], [0.055, 1.5], [0.05, 1.56]].map(([r, y]) => new BABYLON.Vector3(r, y, 0));
            const torso = part(BABYLON.MeshBuilder.CreateLathe('pAudienceTorso', {
                shape: profile, tessellation: 10, sideOrientation: BABYLON.Mesh.DOUBLESIDE
            }, this.scene), 1, 1, 1);
            torso.scaling.z = 0.6;
            for (const side of [-1, 1]) {
                const leg = part(BABYLON.MeshBuilder.CreateCylinder('pAudienceLeg', {
                    diameterTop: 0.15, diameterBottom: 0.09, height: 0.92, tessellation: 6
                }, this.scene), 0.65, 0.65, 0.7);
                leg.position.set(side * 0.085, 0.46, 0);
                const arm = part(BABYLON.MeshBuilder.CreateCylinder('pAudienceArm', {
                    diameterTop: 0.095, diameterBottom: 0.06, height: 0.62, tessellation: 6
                }, this.scene), 0.95, 0.95, 0.95);
                arm.position.set(side * 0.235, 1.11, 0.01);
                arm.rotation.z = side * 0.1;
            }
            const head = part(BABYLON.MeshBuilder.CreateSphere('pAudienceHead', { diameter: 0.2, segments: 5 }, this.scene), 2.1, 1.5, 1.25);
            head.position.y = 1.66;
            head.scaling.set(0.9, 1.15, 0.95);
            const hair = part(BABYLON.MeshBuilder.CreateSphere('pAudienceHair', { diameter: 0.215, segments: 5 }, this.scene), 0.55, 0.42, 0.34);
            hair.position.set(0, 1.71, -0.02);
            hair.scaling.set(0.95, 0.85, 1);
            const figure = BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, false);
            figure.name = 'paradisoAudience';
            figure.useVertexColors = true;
            figure.material = this.materialFactory.createPBRMaterial('paradisoAudienceMat', {
                baseColor: [0.16, 0.13, 0.12], metallic: 0, roughness: 0.9, emissiveColor: [0.006, 0.004, 0.004], mutable: true
            });
            figure.isPickable = false;
            figure.alwaysSelectAsActiveMesh = true;

            const spots = window.ParadisoLayout.audienceSpots();
            const matrices = new Float32Array(spots.length * 16);
            const colors = new Float32Array(spots.length * 4);
            spots.forEach((spot, i) => {
                const tone = 0.55 + ((i * 29) % 17) / 17 * 0.8;
                colors.set([tone * (i % 5 === 0 ? 1.4 : 1), tone, tone * (i % 3 === 0 ? 1.2 : 0.95), 1], i * 4);
            });
            figure.thinInstanceSetBuffer('matrix', matrices, 16, false);
            figure.thinInstanceSetBuffer('color', colors, 4, true);
            state.audience = {
                mesh: figure, spots, matrices, clock: 1, time: 0,
                matrix: BABYLON.Matrix.Identity(), rotation: BABYLON.Quaternion.Identity(),
                scale: new BABYLON.Vector3(1, 1, 1), position: new BABYLON.Vector3()
            };
            this._writeParadisoAudience(0, 0);
        },

        _paradisoAudienceCount() {
            const audience = this._paradisoState?.audience;
            if (!audience || (this.isPeopleVisible && !this.isPeopleVisible('bystanders'))) return 0;
            const tierCount = AUDIENCE_PER_TIER[this.graphicsTier] || AUDIENCE_PER_TIER.balanced;
            const level = this._paradisoDetail?.level || 0;
            return Math.min(audience.spots.length, level >= 3 ? Math.ceil(tierCount / 2) : tierCount);
        },

        _writeParadisoAudience(beat, energy) {
            const audience = this._paradisoState.audience;
            const count = this._paradisoAudienceCount();
            audience.mesh.setEnabled(count > 0);
            audience.mesh.thinInstanceCount = count;
            for (let i = 0; i < count; i++) {
                const spot = audience.spots[i];
                const phase = (i * 0.37) % 1;
                const bob = energy * 0.035 * Math.abs(Math.sin((beat + phase * 0.3) * Math.PI));
                const sway = Math.sin(audience.time * (0.5 + (i % 4) * 0.1) + i) * 0.12;
                audience.position.set(spot.x + sway * 0.12, spot.y + bob, spot.z);
                audience.scale.setAll(0.94 + ((i * 13) % 9) * 0.012);
                BABYLON.Quaternion.RotationYawPitchRollToRef(spot.yaw + sway, 0, sway * 0.18, audience.rotation);
                BABYLON.Matrix.ComposeToRef(audience.scale, audience.rotation, audience.position, audience.matrix);
                audience.matrix.copyToArray(audience.matrices, i * 16);
            }
            if (count) audience.mesh.thinInstanceBufferUpdated('matrix');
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
            const audience = state.audience;
            if (audience) {
                audience.time += dt;
                audience.clock += dt;
                const rate = (this._paradisoDetail?.level || 0) >= 1 ? 1 / 8 : 1 / 15;
                if (audience.clock >= rate) {
                    audience.clock = 0;
                    const vj = this.vjDirector;
                    const beat = vj ? vj.beatNumber + (this.barPhase * 4 % 1 || 0) : audience.time * 2;
                    const energy = this._unanalysedDanceMusic?.() ? 0.6 : Math.min(1, (this.showDirector?._energy || 0) * 2);
                    this._writeParadisoAudience(beat, energy * (this._localPaPresence ?? 1));
                }
            }
            this._updateParadisoCrowdActivity();
            this._updateParadisoAmbience(dt);
            this._updateParadisoDetail(performance.now() / 1000);
        }
    };

    window.ParadisoDetail = ParadisoDetail;
    window.ParadisoExperience = ParadisoExperience;
})();
