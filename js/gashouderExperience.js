'use strict';

(function () {
    const DURATION_MS = 180000;
    const SHADER = 'gashouderPersonalEffect';
    const FRAGMENT = `
        precision mediump float;
        varying vec2 vUV;
        uniform sampler2D textureSampler;
        uniform float uTime;
        void main(void) {
            vec2 centre = vec2(0.5) + vec2(
                0.0055 * sin(uTime * 0.61) + 0.0025 * cos(uTime * 1.13),
                0.0045 * cos(uTime * 0.53) + 0.0020 * sin(uTime * 0.97)
            );
            vec2 rel = vUV - centre;
            float dist = length(rel);
            float edge = smoothstep(0.06, 0.62, dist);
            float sway = (0.018 * sin(uTime * 0.72) + 0.008 * sin(uTime * 1.27))
                + edge * 0.032 * sin(uTime * 0.88 - dist * 4.5);
            float cs = cos(sway), sn = sin(sway);
            vec2 turned = vec2(rel.x * cs - rel.y * sn, rel.x * sn + rel.y * cs);
            float breath = 1.0 - 0.016 * edge * (0.5 + 0.5 * sin(uTime * 0.95));
            vec2 wave = vec2(
                sin(turned.y * 15.0 + uTime * 1.45) + 0.5 * cos(turned.x * 9.0 - uTime * 0.9),
                cos(turned.x * 13.0 - uTime * 1.25) + 0.5 * sin(turned.y * 10.0 + uTime * 0.8)
            ) * (0.0022 + 0.0065 * edge);
            vec2 warped = clamp(centre + turned * breath + wave, vec2(0.002), vec2(0.998));
            vec2 chroma = (dist > 0.0001 ? rel / dist : vec2(1.0, 0.0))
                * edge * (0.0042 + 0.0022 * sin(uTime * 1.05));
            vec4 base = texture2D(textureSampler, warped);
            float rChan = texture2D(textureSampler, clamp(warped + chroma, vec2(0.002), vec2(0.998))).r;
            float bChan = texture2D(textureSampler, clamp(warped - chroma, vec2(0.002), vec2(0.998))).b;
            vec3 shifted = vec3(rChan, base.g, bChan);
            float pattern = 0.5 + 0.5 * cos((warped.x + warped.y) * 20.0 + sin(uTime * 0.7) * 1.8);
            float luminance = dot(shifted, vec3(0.2126, 0.7152, 0.0722));
            vec3 tint = mix(vec3(1.0, 0.68, 0.93), vec3(0.64, 0.94, 1.0), edge * pattern);
            vec3 colour = mix(shifted, vec3(luminance), 0.14) * tint;
            gl_FragColor = vec4(colour, base.a);
        }
    `;

    const GashouderExperience = {
        createGashouderExperienceProps(layout) {
            const builder = this._dressingBuilder('gashouderExperience');
            const tabletMaterial = this.materialFactory.createPBRMaterial('gashouderTablets', {
                baseColor: [0.72, 0.65, 0.55], metallic: 0, roughness: 0.8
            }, true);
            const tablets = builder.group('Tablets', tabletMaterial);
            for (const place of layout) {
                for (const [dx, dz] of [[-0.09, 0.02], [0, -0.07], [0.09, 0.03]]) {
                    builder.cylinder(tablets, 0.028, 0.012, place.x + dx, 1.076, place.z + dz, 'y', 12);
                }
            }
            const texture = new BABYLON.DynamicTexture('gashouderExperienceCardTexture',
                { width: 512, height: 256 }, this.scene, false);
            const ctx = texture.getContext();
            ctx.fillStyle = '#111820'; ctx.fillRect(0, 0, 512, 256);
            ctx.textAlign = 'center';
            ctx.fillStyle = '#f2f2ef'; ctx.font = 'bold 43px sans-serif';
            ctx.fillText('SIMULATED EFFECT', 256, 91);
            ctx.fillStyle = '#a7d6d3'; ctx.font = '32px sans-serif';
            ctx.fillText('SELECT FOR DETAILS', 256, 167);
            texture.update();
            const cardMaterial = this.materialFactory.createPBRMaterial('gashouderExperienceCard', {
                baseColor: [0, 0, 0], metallic: 0, roughness: 1
            }, false);
            cardMaterial.unlit = true;
            cardMaterial.albedoTexture = texture;
            cardMaterial.emissiveTexture = texture;
            cardMaterial.emissiveColor.set(0.5, 0.5, 0.5);
            const cards = builder.group('Cards', cardMaterial);
            for (const place of layout) {
                const card = BABYLON.MeshBuilder.CreatePlane('gashouderExperienceCardPart',
                    { width: 0.32, height: 0.16, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, this.scene);
                card.rotation.x = Math.PI / 2;
                card.position.set(place.x, 1.076, place.z + 0.19);
                builder.add(cards, card);
            }
            const meshes = builder.finish();
            for (const mesh of Object.values(meshes)) {
                mesh.isPickable = true;
                mesh.metadata = { ...(mesh.metadata || {}), vrclubGashouderExperience: true };
            }
            this._gashouderExperienceTexture = texture;
        },

        pressGashouderExperience(pick) {
            if (!pick?.pickedMesh?.metadata?.vrclubGashouderExperience) return false;
            if (this._immersive?.menuLocked()) return true;
            if (this.isInVRMode) {
                this.toggleVRQuickMenu(true);
                this._showVRQuickMenuPage('gashouderExperience');
            } else {
                const dialog = document.getElementById('gashouderEffectDialog');
                const start = document.getElementById('gashouderEffectStart');
                const cancel = document.getElementById('gashouderEffectCancel');
                const active = !!this._gashouderExperience?.active;
                start.textContent = active ? 'Stop effect' : 'Start effect';
                start.onclick = () => {
                    dialog.close();
                    if (active) this.stopGashouderExperience();
                    else this.startGashouderExperience();
                };
                cancel.onclick = () => dialog.close();
                if (!dialog.open) dialog.showModal();
            }
            return true;
        },

        _syncGashouderExperienceCamera(camera) {
            const state = this._gashouderExperience;
            if (!state?.active) return;
            if (!camera) throw new Error('The active camera is unavailable.');
            if (state.pass) {
                state.pass.dispose(state.camera);
                state.pass = null;
            }
            BABYLON.Effect.ShadersStore[`${SHADER}PixelShader`] = FRAGMENT;
            if (!Number.isFinite(state.startedAt)) {
                state.startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
            }
            state.camera = camera;
            state.pass = new BABYLON.PostProcess('gashouderPersonalEffect', SHADER, ['uTime'], null, 1, camera);
            state.pass.onApply = effect => {
                const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const elapsed = Number.isFinite(state.timeOverride)
                    ? state.timeOverride
                    : Math.max(0, (now - state.startedAt) / 1000);
                effect.setFloat('uTime', elapsed);
            };
        },

        _gashouderExperienceAudio() {
            const ctx = this.audioContext;
            if (!ctx || !this.voiceDuckGain || !this.audioMasterGain || ctx.state === 'closed' ||
                this._audioKind === 'soundcloud') return null;
            if (this._gashouderExperienceFilter) return this._gashouderExperienceFilter;
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowshelf';
            filter.frequency.value = 300;
            filter.gain.value = 0;
            let connected = false;
            try {
                filter.connect(this.audioMasterGain);
                this.voiceDuckGain.connect(filter);
                connected = true;
                this.voiceDuckGain.disconnect(this.audioMasterGain);
            } catch (error) {
                if (connected) this.voiceDuckGain.disconnect(filter);
                filter.disconnect();
                throw error;
            }
            this._gashouderExperienceFilter = filter;
            return filter;
        },

        startGashouderExperience() {
            if (this._gashouderExperience?.active) return false;
            const state = this._gashouderExperience = { active: true, pass: null, camera: null, timer: null, button: null };
            try {
                this._syncGashouderExperienceCamera(this.isInVRMode ? this.vrHelper?.baseExperience?.camera : this.camera);
                const filter = this._gashouderExperienceAudio();
                if (filter) filter.gain.setTargetAtTime(-1.5, this.audioContext.currentTime, 0.3);
                else this.showErrorMessage('Music processing is unavailable; the visual effect will run without audio changes.');
                state.endsAt = Date.now() + DURATION_MS;
                state.timer = setTimeout(() => this.stopGashouderExperience(), DURATION_MS);
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Stop simulated effect';
                button.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:11000;padding:12px;background:#17242d;color:white;border:1px solid #9ed5d0;border-radius:8px';
                button.addEventListener('click', () => this.stopGashouderExperience());
                document.body.appendChild(button);
                state.button = button;
                const onVisibility = () => {
                    if (state.active && Date.now() >= state.endsAt) this.stopGashouderExperience();
                };
                state.onVisibility = onVisibility;
                document.addEventListener('visibilitychange', onVisibility);
                this._refreshVRQuickMenu?.();
                return true;
            } catch (error) {
                this.stopGashouderExperience();
                log.warn('Could not start the Gashouder personal effect:', error);
                this.showErrorMessage('The simulated effect could not start.');
                return false;
            }
        },

        stopGashouderExperience() {
            const state = this._gashouderExperience;
            if (!state?.active) return false;
            state.active = false;
            if (state.timer) clearTimeout(state.timer);
            if (state.onVisibility) document.removeEventListener('visibilitychange', state.onVisibility);
            if (state.pass) state.pass.dispose(state.camera);
            state.button?.remove();
            if (this._gashouderExperienceFilter && this.audioContext?.state !== 'closed') {
                this._gashouderExperienceFilter.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.15);
            }
            this._refreshVRQuickMenu?.();
            return true;
        },

        disposeGashouderExperience() {
            this.stopGashouderExperience();
            const dialog = document.getElementById('gashouderEffectDialog');
            if (dialog?.open) dialog.close();
            const start = document.getElementById('gashouderEffectStart');
            const cancel = document.getElementById('gashouderEffectCancel');
            if (start) start.onclick = null;
            if (cancel) cancel.onclick = null;
            if (this._gashouderExperienceFilter) this._gashouderExperienceFilter.disconnect();
            this._gashouderExperienceFilter = null;
            this._gashouderExperienceTexture?.dispose();
            this._gashouderExperienceTexture = null;
        }
    };

    window.GashouderExperience = GashouderExperience;
})();
