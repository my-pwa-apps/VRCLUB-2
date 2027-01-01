'use strict';
function easeAirLightSample(state, r, g, b, lit, dt, attack, release) {
    const timeConstant = lit >= state.lit ? attack : release;
    const amount = 1 - Math.exp(-dt / timeConstant);
    state.r += (r - state.r) * amount;
    state.g += (g - state.g) * amount;
    state.b += (b - state.b) * amount;
    state.lit += (lit - state.lit) * amount;
    // Flush decayed values to exact zero so 1 / weight never divides by a subnormal float (~3e-323 -> Infinity/NaN -> black HDR bloom boxes).
    if (!(state.lit >= 1e-6)) {
        state.r = 0;
        state.g = 0;
        state.b = 0;
        state.lit = 0;
    }
}

class VRClubAnimationCore extends VRClubEffects {
    static NETWORK_HAND_KEYS = Object.freeze(['x', 'y', 'z', 'fx', 'fy', 'fz', 'ux', 'uy', 'uz']);
    static RIM_STRENGTH = 0.35;
    // Paradiso's club programs dim ambient light and reflections so far that people merged with the stage behind them:
    // there they get a stronger outline and a little fill on their own colour (Architectural, bounce 1, adds none).
    static PARADISO_RIM_BOOST = 3;
    static PARADISO_PEOPLE_FILL = 0.28;
    updateAnimations() {
        const ctx = this._beginFrame();

        this.updateFogMachines(ctx);
        this.updateLaserSheet(ctx);
        this.updateDancers(ctx);
        this.updateMirrorBall(ctx);
        this.updateSpotColorCycle(ctx);
        this.updateRoomBounce(ctx);
        this.updateStrobes(ctx);
        this.updateLEDWallPass(ctx);
        this.updateDanceFloorLEDs(ctx);
        this.updateLasers(ctx);
        if (typeof this.updateLaserCanopy === 'function') this.updateLaserCanopy(ctx);
        this.updateSpotlights(ctx);
        if (typeof this._updateProjectedCharacterShadows === 'function') this._updateProjectedCharacterShadows();
        this.updateSpeakerCones(ctx);
        this.updateCameraPresence(ctx);
        this.updateEyeAdaptation(ctx);
        this.updateNetworkPresence(ctx);
        if (typeof this.updateVJDesk === 'function') this.updateVJDesk(ctx);
        if (typeof this.updateRestroomMirror === 'function') this.updateRestroomMirror(ctx);
        this.updateSessionExperience?.(ctx.dt);
        this.updateParadiso?.(ctx);
    }

    /**
     * Keep peak cues from multiplying every transparent effect to full cost in XR. Geometry and fixture state stay
     * identical; only fog-particle output is reduced because the scene fog already provides the beam medium.
     */
    _effectLoadScale() {
        if (!this.isInVRMode) return 1;
        let active = 0;
        if (this.lightsActive) active++;
        if (this.lasersActive) active++;
        if (this.laserCanopyActive) active++;
        if (this.laserSheetActive) active++;
        if (this.mirrorBallActive) active++;
        if (this.ledWallActive) active++;
        if (this.strobesActive && !this.photosensitiveSafeMode) active++;
        const load = Math.min(1, Math.max(0, (active - 2) / 3));
        const floor = Math.min(1, Math.max(0.4, this.tierSettings?.vrPeakEffectFloor || 0.7));
        return 1 - load * (1 - floor);
    }

    /**
     * Multiplayer: advance remote-avatar interpolation/spatial-audio positions
     * and throttle-broadcast this guest's own position/facing. Both halves are
     * no-ops until a guest connects from the Multiplayer panel (ui-init.js).
     */
    updateNetworkPresence(ctx) {
        if (this.avatarManager) this.avatarManager.update(ctx.dt);
        if (this.multiplayer) this.multiplayer.update(ctx);

        const net = this.networkManager;
        if (!net || !net.connected) return;

        const interval = (this.isInVRMode || this.performingAsDJ) ? 0.05 : 0.1;
        if (ctx.time - (this._lastNetworkSendTime || 0) < interval) return;
        this._lastNetworkSendTime = ctx.time;

        const cam = (this.isInVRMode && this.vrHelper?.baseExperience?.camera) || this.camera;
        if (!cam) return;
        let rotY = cam.rotation ? cam.rotation.y : 0;
        if (cam.rotationQuaternion) {
            const q = cam.rotationQuaternion;
            const twistLength = Math.hypot(q.y, q.w);
            if (twistLength > 1e-8) {
                rotY = 2 * Math.atan2(q.y / twistLength, q.w / twistLength);
                rotY = ((rotY + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
            }
        }
        const position = cam.globalPosition || cam.position;
        // While the desktop spectator camera flies, others keep seeing the guest where they left them.
        const spectator = this._paradisoSpectator?.saved;
        const own = spectator?.position || position;
        if (spectator) rotY = Math.atan2(spectator.target.x - own.x, spectator.target.z - own.z);
        const state = this._networkPose || (this._networkPose = {
            x: 0, y: 0, z: 0, rotY: 0, hands: null, seated: false, floorY: 0, eh: 1.7
        });
        const djPose = (this.performingAsDJ && !this.isInVRMode) ? this._selfDJPose : null;
        const seat = djPose ? null : this._activeSeat;
        state.eh = Math.round(this._bodyEyeHeight() * 100) / 100;
        state.x = djPose ? djPose.x : (seat ? seat.x : own.x);
        state.y = djPose ? (djPose.groundY + state.eh) : own.y;
        state.z = djPose ? djPose.z : (seat ? seat.z : own.z);
        state.rotY = djPose ? ((djPose.headYaw || 0) * 0.35) : (seat ? seat.facing : rotY);
        state.seated = !!seat;
        state.floorY = djPose ? djPose.groundY : (seat ? seat.floorY : (this._walkLevel || 0));
        state.seatH = seat ? Math.round((seat.seatY - seat.floorY) * 100) / 100 : 0;
        state.hands = null;
        state.performing = !!(this.performingAsDJ && this.liveInput?.live && this.multiplayer?.hasLiveEvent);
        if (this.isInVRMode || djPose) {
            const hands = this._networkHands || (this._networkHands = { left: null, right: null });
            const refX = djPose ? state.x : position.x;
            const refY = djPose ? state.y : position.y;
            const refZ = djPose ? state.z : position.z;
            for (let i = 0; i < 2; i++) {
                const side = i === 0 ? 'left' : 'right';
                const tracked = this.isInVRMode ? this._handPose(side, position) : djPose?.[side];
                if (!tracked) { hands[side] = null; continue; }
                const key = side === 'left' ? '_networkHandL' : '_networkHandR';
                const hand = this[key] || (this[key] = {});
                hand.x = tracked.x - refX; hand.y = tracked.y - refY; hand.z = tracked.z - refZ;
                hand.fx = tracked.fx; hand.fy = tracked.fy; hand.fz = tracked.fz;
                hand.ux = tracked.ux; hand.uy = tracked.uy; hand.uz = tracked.uz;
                hands[side] = hand;
            }
            state.hands = hands;
        }
        if (net.capacity > 8) {
            const previous = this._lastNetworkPose;
            let changed = !previous || Math.hypot(state.x - previous.x, state.y - previous.y, state.z - previous.z) > 0.01 ||
                Math.abs(state.rotY - previous.rotY) > 0.01 || state.seated !== previous.seated ||
                state.performing !== previous.performing ||
                state.seatH !== previous.seatH || state.floorY !== previous.floorY || state.eh !== previous.eh;
            if (!changed) {
                for (let i = 0; i < 2; i++) {
                    const side = i === 0 ? 'left' : 'right';
                    const hand = state.hands?.[side], old = previous.hands?.[side];
                    if (!!hand !== !!old) { changed = true; break; }
                    if (hand) for (const key of VRClubAnimationCore.NETWORK_HAND_KEYS) {
                        if (Math.abs(hand[key] - old[key]) > 0.01) { changed = true; break; }
                    }
                }
            }
            if (!changed && ctx.time - (this._lastNetworkPoseAt || 0) < 0.5) return;
            const saved = previous || (this._lastNetworkPose = {
                x: 0, y: 0, z: 0, rotY: 0, hands: { left: null, right: null },
                left: {}, right: {}
            });
            saved.x = state.x; saved.y = state.y; saved.z = state.z; saved.rotY = state.rotY;
            saved.seated = state.seated; saved.seatH = state.seatH; saved.floorY = state.floorY; saved.eh = state.eh;
            saved.performing = state.performing;
            for (let i = 0; i < 2; i++) {
                const side = i === 0 ? 'left' : 'right';
                const hand = state.hands?.[side];
                saved.hands[side] = hand ? Object.assign(saved[side], hand) : null;
            }
            this._lastNetworkPoseAt = ctx.time;
        }
        net.sendState(state);
    }

    /**
     * Walking head-bob for the desktop camera.
     *
     * The previous applied offset is removed before measuring locomotion, otherwise the
     * bob feeds back into its own speed estimate and oscillates.
     */
    updateCameraPresence(ctx) {
        const cam = this.camera;
        if (!cam || this.isInVRMode || !this.headBobEnabled) return;

        cam.position.y -= this._headBobOffset;
        cam.rotation.z -= this._headBobRoll;

        const { dt, dtScale } = ctx;
        if (this._lastCameraX === null) {
            this._lastCameraX = cam.position.x;
            this._lastCameraZ = cam.position.z;
        }
        const dx = cam.position.x - this._lastCameraX;
        const dz = cam.position.z - this._lastCameraZ;
        this._lastCameraX = cam.position.x;
        this._lastCameraZ = cam.position.z;

        const speed = Math.min(6, Math.sqrt(dx * dx + dz * dz) / Math.max(dt, 0.001));
        const walking = speed > 0.15;

        // ~1.9 steps/sec at a normal walk; the bob is two vertical cycles per stride.
        if (walking) this._headBobPhase += speed * 1.35 * dt * Math.PI;
        const target = walking ? Math.min(1, speed / 3) : 0;
        this._headBobAmount += (target - this._headBobAmount) * Math.min(1, 0.08 * dtScale);

        this._headBobOffset = Math.sin(this._headBobPhase * 2) * 0.035 * this._headBobAmount;
        this._headBobRoll = Math.sin(this._headBobPhase) * 0.011 * this._headBobAmount;

        cam.position.y += this._headBobOffset;
        cam.rotation.z += this._headBobRoll;
    }

    /**
     * Iris adaptation on the pipeline exposure.
     *
     * Brightness is estimated from rig state rather than read back from the framebuffer:
     * a GPU readback would stall the pipeline every frame, and the rig already knows
     * exactly how much light it is producing.
     */
    updateEyeAdaptation(ctx) {
        const pipeline = this.renderPipeline;
        const ip = pipeline && pipeline.imageProcessing;
        if (!ip) return;

        const settings = this.isInVRMode ? this.vrSettings.vr : this.vrSettings.desktop;
        const base = settings.exposure;
        if (this._adaptedExposure === null) this._adaptedExposure = base;

        const master = this.masterIntensity != null ? this.masterIntensity : 1;
        const roofLit = this.venueId === 'gashouder'
            ? Math.max(this._gashouderRoofR || 0, this._gashouderRoofG || 0, this._gashouderRoofB || 0) : 0;
        let brightness = 0.12;
        if (this.lightsActive) brightness += 0.32 * master;
        if (this.ledWallActive) brightness += 0.28 * master * Math.min(1, Math.max(0, this.ledWallLevel ?? 1));
        if (roofLit > 0) brightness += Math.min(0.16, roofLit * 0.22) * master;
        if (this.lasersActive) brightness += 0.10 * master;
        if (this.laserCanopyActive) brightness += 0.14 * master;
        if (this.laserSheetActive) brightness += 0.12 * master;
        if (this.mirrorBallActive) brightness += 0.08 * master;
        if (this.strobesActive && !this.photosensitiveSafeMode) brightness += 0.12 * master;
        brightness += (ctx.beat || 0) * 0.10;

        // Stopping down is capped harder than opening up so a blackout never blows out. In the headset the
        // iris never opens past the base exposure: a dark room must stay dark until the show lights it.
        const open = this.isInVRMode ? 1.0 : 1.22;
        const target = base * Math.max(0.78, Math.min(open, 1.22 - brightness * 0.42));
        // Fast constrict, slow dilate - the real asymmetry of the pupil reflex.
        const rate60 = target < this._adaptedExposure ? 0.10 : 0.012;
        const rate = 1 - Math.pow(1 - rate60, ctx.dtScale);
        this._adaptedExposure += (target - this._adaptedExposure) * rate;
        // A strobe burst owns exposure for its flash frame; overwriting it here
        // (this runs after updateStrobes) silently cancelled the designed spike.
        if (this._preStrobeExposure !== undefined) return;
        this._writeExposure(this._adaptedExposure);
    }

    /**
     * Per-frame exposure write that does not dirty every material.
     *
     * The public `exposure` setter notifies the scene's ImageProcessingConfiguration,
     * and every material observes it and walks every mesh to mark its submeshes dirty:
     * ~550 materials x ~1,100 meshes measured 104-130 ms PER WRITE, which pinned the
     * whole app below 10 fps. Exposure is a uniform that `bind()` re-reads from
     * `_exposure` every frame, so only a change that toggles the EXPOSURE define
     * (a value of exactly 1) needs the notifying setter.
     */
    _writeExposure(value) {
        const ip = this.renderPipeline && this.renderPipeline.imageProcessing;
        if (!ip) return;
        const cfg = ip.imageProcessingConfiguration;
        if (cfg && typeof cfg._exposure === 'number' && cfg._exposure !== 1 && value !== 1) {
            cfg._exposure = value;
        } else {
            ip.exposure = value;
        }
    }

    /** Low-energy indirect fill from active fixtures; one existing light, no extra shadow pass. */
    updateRoomBounce(ctx) {
        const ambient = this._ambientLight || (this._ambientLight = this.scene && this.scene.getLightByName('ambient'));
        if (!ambient) return;

        const settings = this.isInVRMode ? this.vrSettings.vr : this.vrSettings.desktop;
        const master = Math.max(0, this.masterIntensity != null ? this.masterIntensity : 1);
        const roofLit = this.venueId === 'gashouder'
            ? Math.max(this._gashouderRoofR || 0, this._gashouderRoofG || 0, this._gashouderRoofB || 0) : 0;
        const roofWeight = Math.min(0.045, roofLit * 0.045);
        let reflectedEnergy = 0;
        if (this.lightsActive) reflectedEnergy += 0.120;
        if (this.ledWallActive) reflectedEnergy += 0.060;
        if (this.lasersActive) reflectedEnergy += 0.070;
        if (this.laserSheetActive) reflectedEnergy += 0.090;
        if (this.laserCanopyActive) reflectedEnergy += 0.080;
        if (this.mirrorBallActive) reflectedEnergy += 0.080;
        reflectedEnergy += roofWeight;
        reflectedEnergy *= master * (this.isInVRMode ? 0.6 : 1);

        // The headset gets less bounce, not more: flat fill is what kills contrast at life size.
        const maxBounce = this.isInVRMode ? 0.15 : 0.28;
        const targetIntensity = Math.min(maxBounce, settings.ambientIntensity + reflectedEnergy) * (this._roomBounceScale ?? 1);
        const retention = 1 - Math.pow(1 - 0.045, ctx.dtScale);
        ambient.intensity += (targetIntensity - ambient.intensity) * retention;

        let r = 0, g = 0, b = 0, weight = 0;
        let color = this.lightsActive && this.currentSpotColor;
        if (color) { r += color.r * 0.120; g += color.g * 0.120; b += color.b * 0.120; weight += 0.120; }
        color = this.ledWallActive && (this.ledShowColor || this.currentSpotColor);
        if (color) { r += color.r * 0.060; g += color.g * 0.060; b += color.b * 0.060; weight += 0.060; }
        color = (this.lasersActive || this.laserSheetActive) && typeof this._laserColor === 'function'
            ? this._laserColor() : null;
        if (color) {
            const laserWeight = (this.lasersActive ? 0.070 : 0) + (this.laserSheetActive ? 0.090 : 0);
            r += color.r * laserWeight; g += color.g * laserWeight; b += color.b * laserWeight; weight += laserWeight;
        }
        if (this.laserCanopyActive && typeof this._laserCanopyColor === 'function') {
            const pri = this._laserCanopyColor();
            const alt = typeof this._laserCanopySecondaryColor === 'function' ? this._laserCanopySecondaryColor() : pri;
            if (pri) {
                const ar = alt ? alt.r : pri.r, ag = alt ? alt.g : pri.g, ab = alt ? alt.b : pri.b;
                r += (pri.r * 0.6 + ar * 0.4) * 0.085;
                g += (pri.g * 0.6 + ag * 0.4) * 0.085;
                b += (pri.b * 0.6 + ab * 0.4) * 0.085;
                weight += 0.085;
            }
        }
        color = this.mirrorBallActive && this.mirrorBallSpotlightColor;
        if (color) { r += color.r * 0.080; g += color.g * 0.080; b += color.b * 0.080; weight += 0.080; }
        if (roofLit > 0) {
            r += this._gashouderRoofR / roofLit * roofWeight;
            g += this._gashouderRoofG / roofLit * roofWeight;
            b += this._gashouderRoofB / roofLit * roofWeight;
            weight += roofWeight;
        }
        const targetR = 0.62 + (weight ? r / weight : 1) * 0.30;
        const targetG = 0.62 + (weight ? g / weight : 1) * 0.30;
        const targetB = 0.66 + (weight ? b / weight : 1) * 0.30;
        ambient.diffuse.r += (targetR - ambient.diffuse.r) * retention;
        ambient.diffuse.g += (targetG - ambient.diffuse.g) * retention;
        ambient.diffuse.b += (targetB - ambient.diffuse.b) * retention;

        const rim = this._rimLight;
        if (!rim) return;
        // The same fixture mix at full saturation. Nothing lit means no backlight; dimming applies at once.
        const peak = Math.max(r, g, b);
        const paradiso = this.venueId === 'paradiso';
        const strength = peak > 0 ? VRClubAnimationCore.RIM_STRENGTH * Math.min(1, master)
            * (paradiso ? VRClubAnimationCore.PARADISO_RIM_BOOST : 1) : 0;
        rim.fill = paradiso ? VRClubAnimationCore.PARADISO_PEOPLE_FILL * Math.max(0, 1 - (this._roomBounceScale ?? 1))
            * Math.max(0, Math.min(1, master)) : 0;
        if (peak > 0) {
            rim.r += (r / peak - rim.r) * retention;
            rim.g += (g / peak - rim.g) * retention;
            rim.b += (b / peak - rim.b) * retention;
        }
        rim.strength = strength < rim.strength ? strength : rim.strength + (strength - rim.strength) * retention;
    }

    /**
     * Advance the shared clocks, sample the analyser, tick both directors and
     * return the frame context consumed by every update* method below.
     *
     * The context object is allocated once and mutated in place - this runs at
     * up to 120 Hz and a fresh object literal per frame is pure GC churn.
     */
    _beginFrame() {
        const time = performance.now() / 1000;

        // === FRAME-RATE INDEPENDENCE ===
        // Quest headsets run at 72/90/120 Hz, desktop at 60/144 Hz, and thermal
        // throttling can drop any of them to 30 Hz. Every time-accumulator below
        // used to add a hardcoded 0.016 s ("assume 60 fps"), which made the whole
        // light show run at a different musical speed per device.
        // `dtScale` is the ratio of the real frame time to a 60 fps frame, clamped
        // so a single long frame (tab restore, GC pause, shader compile) cannot
        // teleport animation state.
        const frameMs = (this.engine && this.engine.getDeltaTime) ? this.engine.getDeltaTime() : 16.667;
        const dtScale = Math.min(4, Math.max(0.25, frameMs / 16.667));
        // Real elapsed seconds for the SAME clamped frame. Deriving this as
        // `0.016 * dtScale` made it 0.016/0.016667 = 0.96x true time, so every
        // dt-driven timer in the app ran ~4% slow at every refresh rate.
        const dt = dtScale / 60;
        this.dtScale = dtScale;

        this.ledTime += dt * (this.ledWallSpeed || 1.0);
        this.frameCounter++;
        
        // Get audio data for reactive lighting (needed for laser sheet pulse)
        const audioData = this.getAudioData();

        // === VJ DIRECTOR per-frame tick ===
        // Drives master palette, beat envelope, BPM tracking, scene transitions.
        // Writes back to this.beatEnvelope / this.masterIntensity / this.barPhase
        // which downstream render code multiplies into intensities.
        if (this.vjDirector) {
            this.vjDirector.update(time, audioData);
        }

        // === SHOW DIRECTOR per-frame tick ===
        // Runs immediately AFTER the VJ director so this frame's beat grid
        // (beatNumber / beatEnvelope / bpm) is already resolved. Advances the
        // cue list on bar boundaries and owns masterIntensity while driving.
        if (this.showDirector) {
            this.showDirector.update(time, audioData);
        }

        // Kick punch for the fixtures. Halved under Photosensitive Safe Mode: the
        // lift tracks the kick (~2 Hz) and Safe Mode exists to keep luminance steady.
        const kickDepth = (this.showDirector && this.showDirector.isDriving()) ? this.kickDepth : 0.3;
        this.kickPulse = (this.beatEnvelope || 0) * kickDepth * (this.photosensitiveSafeMode ? 0.5 : 1);

        // The street outside: show it only near the entrance and ease the guest's "outdoors" amount (fog keys off it).
        if (this.updateCityDistrict) this.updateCityDistrict(dt);

        // Update 3D spatial audio listener position & room acoustics attenuation
        if (this.updateSpatialAudioListener) {
            this.updateSpatialAudioListener();
        }

        if (!this._frameCtx) {
            this._frameCtx = { time: 0, dt: 0, dtScale: 1, audio: null, beat: 0 };
        }
        const ctx = this._frameCtx;
        ctx.time = time;
        ctx.dt = dt;
        ctx.dtScale = dtScale;
        ctx.audio = audioData;
        ctx.beat = this.beatEnvelope || 0;
        return ctx;
    }

    /** Fog machine bursts, haze start/stop and the fixture status LEDs. */
    updateFogMachines(ctx) {
        if (this.atmosphereTestDisabled) {
            this.scene.fogEnabled = false;
            if (!this._atmosphereTestCleared) {
                if (this.haze) {
                    this.haze.stop();
                    this.haze.reset();
                }
                if (this.dustMotes) {
                    this.dustMotes.stop();
                    this.dustMotes.reset();
                }
                for (const machine of this.fogMachines || []) {
                    machine.isBursting = false;
                    machine.burstTimer = 0;
                    if (machine.emitter) {
                        machine.emitter.stop();
                        machine.emitter.reset();
                    }
                }
                this._atmosphereTestCleared = true;
            }
            return;
        }

        const { time, dt } = ctx;
        const tierScale = this.isInVRMode ? (this.tierSettings?.vrFogOutputScale || 1) : 1;
        const outputScale = tierScale * VRClubAnimationCore.prototype._effectLoadScale.call(this);
        const intensity = Number.isFinite(this.fogIntensity) ? Math.min(2, Math.max(0, this.fogIntensity)) : 1;
        let fill = 0;
        if (!this.reducedShowSmoke) {
            if (this.vjManualMode && intensity === 2) fill = 1;
            else if (this.fogImmersion > 0) {
                fill = this.venueId === 'gashouder' ? Math.min(1, this.fogImmersion) : 1;
            }
        }
        const region = this.showDirector?.gashouderLook?.smokeRegion || 'all';
        const machineScale = this.gashouderLighting && this.fogMachines?.length
            ? 2 / this.fogMachines.length : 1;
        const burstRate = 150 * outputScale * machineScale * (1 + fill);
        const continuousRate = 80 * outputScale * machineScale * (1 + fill);
        const beat = typeof this.spotRigBeat === 'function' ? this.spotRigBeat(time) : time * (this.vjBPM || 120) / 60;
        const burstPhase = ((beat % 16) + 16) % 16;
        const bursting = this.fogBurstMode === 'auto' && burstPhase < 3;
        const burstFade = bursting ? Math.min(1, (3 - burstPhase) / 0.75) : 0;
        this._tintClubAir(dt, burstFade);

        // === FOG MACHINE SYSTEM CONTROL ===
        if (this.fogMachines && this.fogMachines.length > 0) {
            if (this.smokeActive) {
                // Ensure haze is running for beam visibility
                if (this.haze && !this.haze.isStarted()) this.haze.start();
                
                // Update each fog machine
                for (let i = 0; i < this.fogMachines.length; i++) {
                    const machine = this.fogMachines[i];
                    const emitter = machine.emitter;
                    const ledMat = machine.ledMat;
                    if (region !== 'all' && this.gashouderLighting?.fogMachinePositions?.[i]?.region !== region) {
                        emitter.emitRate = 0;
                        machine.isBursting = false;
                        ledMat.emissiveColor = this.cachedColors.fogOff;
                        continue;
                    }
                    if (typeof emitter.isStarted === 'function' && !emitter.isStarted()) emitter.start();
                    
                    // === FOG BURST LOGIC ===
                    if (this.fogBurstMode === 'auto') {
                        machine.isBursting = bursting;
                        emitter.emitRate = intensity * (continuousRate * 0.55 + (burstRate - continuousRate * 0.55) * burstFade);
                        ledMat.emissiveColor = bursting ? this.cachedColors.fogActive : this.cachedColors.fogReady;
                        
                    } else if (this.fogBurstMode === 'continuous') {
                        // Continuous low output
                        emitter.emitRate = continuousRate * intensity;
                        ledMat.emissiveColor = this.cachedColors.fogContinuous; // Orange (continuous)
                        machine.isBursting = false;
                        
                    } else if (this.fogBurstMode === 'burst') {
                        // Manual burst mode - awaiting trigger
                        if (this._fogPreviousMode !== 'burst') machine.isBursting = false;
                        if (!machine.isBursting) {
                            emitter.emitRate = 0;
                            ledMat.emissiveColor = this.cachedColors.fogStandby; // Blue (standby)
                        }
                    }
                }
                
            } else {
                // Smoke cue off: the fog MACHINES stop. The ambient hazer keeps running
                // (real clubs hold a thin haze all night); stopping it drained the room
                // over ~30 s and it re-materialised from nothing on the next cue.
                this.fogMachines.forEach(machine => {
                    machine.emitter.emitRate = 0;
                    machine.isBursting = false;
                    machine.ledMat.emissiveColor = this.cachedColors.fogOff; // Gray (off)
                });
                
                if (this.haze && !this.haze.isStarted()) this.haze.start();
            }
        }
        this._fogPreviousMode = this.fogBurstMode;
    }

    /**
     * Residual club air. Beams are scatter, so EXP2 fog stays on even when the
     * machines are idle. RGB is nudged toward the current look in place; the
     * asserted haze alphas are left alone.
     *
     * The SMOKE control is an eased `_smokeLevel` (0 clear air .. 1 full haze, about 1.6 s to fill or clear): it scales the
     * fog density, the haze particles' alpha, the lasers' and the sheet's scatter and the beams' visibility. Smoke off
     * used to trim the fog to 45% and keep the ambient hazer and the beam scatter running, so nothing seemed to change.
     */
    _tintClubAir(dt, burst = 0) {
        const scene = this.scene;
        if (!scene) return;
        scene.fogEnabled = true;
        const step60 = dt > 0 ? dt : 1 / 60;
        const intensity = Number.isFinite(this.fogIntensity) ? Math.min(2, Math.max(0, this.fogIntensity)) : 2;
        const base = intensity / 2;
        const goal = this.smokeActive === false ? 0 : base + (1 - base) * burst * 0.25;
        if (!Number.isFinite(this._smokeLevel)) this._smokeLevel = goal;
        this._smokeLevel += (goal - this._smokeLevel) * (1 - Math.exp(-step60 / 1.6));
        if (Math.abs(goal - this._smokeLevel) < 0.002) this._smokeLevel = goal;
        const smoke = this._smokeLevel;
        const settings = this.isInVRMode ? this.vrSettings?.vr : this.vrSettings?.desktop;
        const designed = settings && settings.fogDensity;
        // Outdoors the air is thin: the club's haze is a room effect, and the street needs to see down the block.
        const outdoors = this._exterior || 0;
        // The extra room fill follows actual machine bursts, then lingers after the cue.
        const source = this.smokeActive !== false && !this.reducedShowSmoke
            ? Math.min(1, Math.max(0, this.fogImmersion || 0)) * burst : 0;
        if (!Number.isFinite(this._smokeImmersion)) this._smokeImmersion = 0;
        const retention = source > this._smokeImmersion ? 1.6 : 18;
        this._smokeImmersion += (source - this._smokeImmersion) * (1 - Math.exp(-step60 / retention));
        if (this.reducedShowSmoke || this.smokeActive === false) this._smokeImmersion = 0;
        let activeImmersion = 0;
        if (typeof designed === 'number') {
            activeImmersion = this.reducedShowSmoke ? 0 : Math.max(
                this._smokeImmersion, this.vjManualMode && intensity === 2 ? 1 : 0);
            const gashouder = this.venueId === 'gashouder';
            const roomScale = gashouder ? 0.42 : 1;
            const immersionScale = gashouder ? 1.25 : 2;
            const target = designed * roomScale * (0.1 + 0.9 * smoke) *
                (1 + immersionScale * activeImmersion * (1 - outdoors)) * (1 - 0.62 * outdoors);
            const current = scene.fogDensity;
            if (!(current > 0)) {
                scene.fogDensity = target;
            } else if (current !== target) {
                // Ease: a cue's smoke toggle must not snap the whole room's air.
                const step = 1 - Math.exp(-(dt > 0 ? dt : 1 / 60) * 0.9);
                scene.fogDensity = Math.abs(target - current) < 1e-5 ? target : current + (target - current) * step;
            }
        }
        const dim = this.masterIntensity == null ? 1 : Math.max(0, Math.min(1, this.masterIntensity));
        const fog = scene.fogColor;
        const spot = this.currentSpotColor;
        const safeBrightnessMax = this.photosensitiveSafeMode ? 1 : 3;
        const spotLevel = Number.isFinite(this.spotBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.spotBrightness)) : 1;
        const laserLevel = Number.isFinite(this.laserBrightness)
            ? Math.min(safeBrightnessMax, Math.max(0, this.laserBrightness)) : 1;
        const sheetLevel = Number.isFinite(this.laserSheetBrightness)
            ? Math.min(safeBrightnessMax, Math.max(0, this.laserSheetBrightness)) : 1;
        const wallLevel = this.ledWallLevel == null ? 1 : Math.max(0, Math.min(1, this.ledWallLevel));
        if (this.ledWallActive && typeof this._gatherAirLedWall === 'function') this._gatherAirLedWall();
        let activeColor = null;
        let tintMix = 0;
        let spotR = 0, spotG = 0, spotB = 0, spotWeight = 0;
        if (this.lightsActive && spotLevel > 0 && this.spotlights) {
            for (let i = 0; i < this.spotlights.length; i++) {
                const fixture = this.spotlights[i];
                if (fixture.beamVisible === false) continue;
                const output = Math.max(0, Math.min(1, (fixture._photoIntensity || 0) / 80));
                const color = fixture._rigColor || spot;
                if (!color || output <= 0.01) continue;
                spotR += color.r * output;
                spotG += color.g * output;
                spotB += color.b * output;
                spotWeight += output;
            }
        }
        if (this.venueId === 'gashouder') {
            let r = 0, g = 0, b = 0, weight = 0;
            const roofLit = Math.max(this._gashouderRoofR || 0, this._gashouderRoofG || 0, this._gashouderRoofB || 0);
            if (roofLit > 0) {
                const sourceWeight = Math.min(0.018, roofLit * 0.018);
                r += this._gashouderRoofR / roofLit * sourceWeight;
                g += this._gashouderRoofG / roofLit * sourceWeight;
                b += this._gashouderRoofB / roofLit * sourceWeight;
                weight += sourceWeight;
            }
            if (spotWeight > 0) {
                const sourceWeight = 0.07 * Math.min(1, spotWeight / 4) * Math.min(1, spotLevel);
                r += (spotR / spotWeight) * sourceWeight;
                g += (spotG / spotWeight) * sourceWeight;
                b += (spotB / spotWeight) * sourceWeight;
                weight += sourceWeight;
            }
            if (this.mirrorBallActive && this.mirrorBallSpotlightColor && this.mirrorBallRaysActive !== false) {
                r += this.mirrorBallSpotlightColor.r * 0.018;
                g += this.mirrorBallSpotlightColor.g * 0.018;
                b += this.mirrorBallSpotlightColor.b * 0.018;
                weight += 0.018;
            }
            if ((this.lasersActive || this.laserSheetActive) && typeof this._laserColor === 'function') {
                const level = Math.max(this.lasersActive ? laserLevel : 0, this.laserSheetActive ? sheetLevel : 0);
                const sourceWeight = Math.min(0.03, level * 0.012);
                const color = this._laserColor();
                r += color.r * sourceWeight;
                g += color.g * sourceWeight;
                b += color.b * sourceWeight;
                weight += sourceWeight;
            }
            if (this.laserCanopyActive && laserLevel > 0) {
                const canopyWeight = Math.min(0.018, laserLevel * 0.013);
                const cPri = typeof this._laserCanopyColor === 'function' ? this._laserCanopyColor() : null;
                const cAlt = typeof this._laserCanopySecondaryColor === 'function' ? this._laserCanopySecondaryColor() : cPri;
                const pr = cPri ? cPri.r : 0.14, pg = cPri ? cPri.g : 1.00, pb = cPri ? cPri.b : 0.42;
                const ar = cAlt ? cAlt.r : pr, ag = cAlt ? cAlt.g : pg, ab = cAlt ? cAlt.b : pb;
                r += (pr * 0.6 + ar * 0.4) * canopyWeight;
                g += (pg * 0.6 + ag * 0.4) * canopyWeight;
                b += (pb * 0.6 + ab * 0.4) * canopyWeight;
                weight += canopyWeight;
            }
            if (this.ledWallActive) {
                const meanLit = Math.min(1.5, this._airLedMeanLit || 0);
                if (this.ledPanels && this._airLedHasMean && meanLit > 0.001) {
                    const sourceWeight = Math.min(0.024, meanLit * 0.014);
                    r += (this._airLedMeanR / meanLit) * sourceWeight;
                    g += (this._airLedMeanG / meanLit) * sourceWeight;
                    b += (this._airLedMeanB / meanLit) * sourceWeight;
                    weight += sourceWeight;
                } else if ((!this.ledPanels || !this._airLedHasMean) && this.ledShowColor && wallLevel > 0) {
                    const wallBright = Number.isFinite(this.ledWallBrightness)
                        ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.ledWallBrightness)) : 1;
                    const wallDrive = wallLevel * wallBright;
                    const wallRadiant = wallDrive * (0.20 + 0.80 * Math.min(1, wallDrive));
                    const sourceWeight = Math.min(0.024, wallRadiant * 0.014);
                    r += this.ledShowColor.r * sourceWeight;
                    g += this.ledShowColor.g * sourceWeight;
                    b += this.ledShowColor.b * sourceWeight;
                    weight += sourceWeight;
                }
            }
            if (weight > 0) {
                activeColor = this._smokeTintColor || (this._smokeTintColor = { r: 0, g: 0, b: 0 });
                activeColor.r = r / weight;
                activeColor.g = g / weight;
                activeColor.b = b / weight;
                tintMix = Math.min(0.1, weight);
            }
        } else {
            if (spotWeight > 0) {
                activeColor = this._smokeTintColor || (this._smokeTintColor = { r: 0, g: 0, b: 0 });
                activeColor.r = spotR / spotWeight;
                activeColor.g = spotG / spotWeight;
                activeColor.b = spotB / spotWeight;
                tintMix = 0.07 * Math.min(1, spotWeight / 4) * Math.min(1, spotLevel);
            }
            if (this.mirrorBallActive && this.mirrorBallSpotlightColor && tintMix < 0.018) {
                activeColor = this.mirrorBallSpotlightColor;
                tintMix = 0.018;
            }
            if ((this.lasersActive || this.laserSheetActive) && typeof this._laserColor === 'function') {
                const level = Math.max(this.lasersActive ? laserLevel : 0, this.laserSheetActive ? sheetLevel : 0);
                if (level * 0.012 > tintMix) {
                    activeColor = this._laserColor();
                    tintMix = Math.min(0.03, level * 0.012);
                }
            }
            if (this.laserCanopyActive && typeof this._laserCanopyColor === 'function' && laserLevel * 0.014 > tintMix) {
                activeColor = this._laserCanopyColor();
                tintMix = Math.min(0.03, laserLevel * 0.014);
            }
            const wallBrightness = Number.isFinite(this.ledWallBrightness)
                ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.ledWallBrightness)) : 1;
            const meanLit = this._airLedHasMean ? this._airLedMeanLit || 0 : 0;
            const wallTint = this._airLedHasMean ? Math.min(1.5, meanLit) * 0.014 : wallLevel * wallBrightness * 0.014;
            if (this.ledWallActive && wallTint > tintMix) {
                if (this._airLedHasMean && meanLit > 0.001) {
                    activeColor = this._smokeTintColor || (this._smokeTintColor = { r: 0, g: 0, b: 0 });
                    activeColor.r = this._airLedMeanR / meanLit;
                    activeColor.g = this._airLedMeanG / meanLit;
                    activeColor.b = this._airLedMeanB / meanLit;
                    tintMix = wallTint;
                } else if (!this._airLedHasMean && this.ledShowColor) {
                    activeColor = this.ledShowColor;
                    tintMix = wallTint;
                }
            }
        }
        const gashouder = this.venueId === 'gashouder';
        const scatter = gashouder
            ? activeImmersion * 0.16 * Math.min(1, tintMix / 0.07)
            : (this.reducedShowSmoke ? 0 : this._smokeImmersion * 0.1);
        const mix = (gashouder ? Math.min(0.08, tintMix) : tintMix) * dim;
        const mistNeutral = gashouder
            ? (tintMix > 0 ? Math.min(1, tintMix / 0.04) : 0) * activeImmersion * 0.036 * dim
            : 0;
        const airR = activeColor ? activeColor.r : 0;
        const airG = activeColor ? activeColor.g : 0;
        const airB = activeColor ? activeColor.b : 0;
        if (fog) {
            // The club tints its air with the show; the street's is a cool night blue.
            const indoors = 1 - outdoors;
            if (gashouder) {
                fog.r = (0.015 + mistNeutral + airR * (mix + scatter * dim)) * indoors + 0.024 * outdoors;
                fog.g = (0.012 + mistNeutral + airG * (mix + scatter * dim)) * indoors + 0.032 * outdoors;
                fog.b = (0.018 + mistNeutral * 1.08 + airB * (mix + scatter * dim)) * indoors + 0.07 * outdoors;
            } else {
                fog.r = (0.015 + airR * mix + airR * scatter * dim) * indoors + 0.024 * outdoors;
                fog.g = (0.012 + airG * mix + airG * scatter * dim) * indoors + 0.032 * outdoors;
                fog.b = (0.018 + airB * mix + airB * scatter * dim) * indoors + 0.07 * outdoors;
            }
        }
        const roomFlux = Math.min(1, (tintMix / 0.055) * dim);
        this._airBounceLit = roomFlux * 0.34;
        this._airBounceR = (0.38 + airR * 0.62) * this._airBounceLit;
        this._airBounceG = (0.38 + airG * 0.62) * this._airBounceLit;
        this._airBounceB = (0.42 + airB * 0.62) * this._airBounceLit;
        const haze = this.haze;
        if (!haze || !haze.color1) return;
        if (gashouder) {
            if (roomFlux > 0.001) {
                const darkMix = 1 - roomFlux;
                haze.color1.r = 0.04 * darkMix + (0.18 + airR * 0.14) * roomFlux;
                haze.color1.g = 0.04 * darkMix + (0.17 + airG * 0.14) * roomFlux;
                haze.color1.b = 0.055 * darkMix + (0.21 + airB * 0.14) * roomFlux;
                if (haze.color2) {
                    haze.color2.r = 0.045 * darkMix + (0.22 + airR * 0.12) * roomFlux;
                    haze.color2.g = 0.045 * darkMix + (0.21 + airG * 0.12) * roomFlux;
                    haze.color2.b = 0.06 * darkMix + (0.25 + airB * 0.12) * roomFlux;
                }
            } else {
                haze.color1.r = 0.04;
                haze.color1.g = 0.04;
                haze.color1.b = 0.055;
                if (haze.color2) {
                    haze.color2.r = 0.045;
                    haze.color2.g = 0.045;
                    haze.color2.b = 0.06;
                }
            }
        } else {
            const anyLit = !!(this.lightsActive || this.lasersActive || this.laserCanopyActive || this.laserSheetActive || this.mirrorBallActive || this.ledWallActive);
            const lightScale = anyLit ? dim : 0.08;
            if (activeColor && anyLit) {
                haze.color1.r = (0.42 + activeColor.r * 0.22) * lightScale;
                haze.color1.g = (0.40 + activeColor.g * 0.22) * lightScale;
                haze.color1.b = (0.46 + activeColor.b * 0.22) * lightScale;
                if (haze.color2) {
                    haze.color2.r = (0.48 + activeColor.r * 0.18) * lightScale;
                    haze.color2.g = (0.46 + activeColor.g * 0.18) * lightScale;
                    haze.color2.b = (0.52 + activeColor.b * 0.18) * lightScale;
                }
            } else {
                haze.color1.r = 0.04;
                haze.color1.g = 0.04;
                haze.color1.b = 0.055;
                if (haze.color2) {
                    haze.color2.r = 0.045;
                    haze.color2.g = 0.045;
                    haze.color2.b = 0.06;
                }
            }
        }
        // The live particles read the gradient stops, not color1/color2, so push the
        // tint and the peak alpha through them, scaled by each stop's fade weight and by how much smoke there is.
        const stops = this._hazeGradients;
        const fade = this._hazeFade;
        if (stops && fade && haze.color2) {
            const amount = 0.04 + 0.96 * smoke;
            for (let k = 0; k < stops.length && k < fade.length; k++) {
                const f = fade[k] * amount;
                const stop = stops[k];
                stop.color1.set(haze.color1.r, haze.color1.g, haze.color1.b, haze.color1.a * f);
                if (stop.color2) stop.color2.set(haze.color2.r, haze.color2.g, haze.color2.b, haze.color2.a * f);
            }
        }
    }

    /**
     * Light the air. Sprite particles are unlit in Babylon, so smoke would be the same
     * brightness in a beam and in the dark. After each particle update, puffs and dust
     * motes inside a moving-head cone are brightened and tinted, weighted by a
     * Henyey-Greenstein phase term (smoke glows when the light travels toward the
     * viewer). The pass only edits this frame's colour: the gradient recomputes it on
     * the next update, so nothing accumulates. No lights, no shaders, no allocation.
     */
    _installAirLighting() {
        const wrap = (system, mode) => {
            if (!system || system._airLit || typeof system.updateFunction !== 'function') return;
            const base = system.updateFunction;
            system._airLit = true;
            system.updateFunction = (particles) => {
                base.call(system, particles);
                if (mode !== 'dust') this._driftAirParticles(particles, mode);
                this._lightAirParticles(particles, mode);
            };
        };
        wrap(this.haze, 'haze');
        wrap(this.dustMotes, 'dust');
        if (this.fogMachines) {
            for (const machine of this.fogMachines) {
                wrap(machine && machine.emitter, 'plume');
            }
        }
    }

    /** Add a bounded elapsed-time wind offset after the particle system's normal motion. */
    _driftAirParticles(particles, mode) {
        if (!particles || particles.length === 0) return;
        const frameMs = this.engine && typeof this.engine.getDeltaTime === 'function'
            ? this.engine.getDeltaTime() : 0;
        const dt = Number.isFinite(frameMs) && frameMs > 0
            ? Math.min(4 / 60, frameMs / 1000) : 1 / 60;
        const plume = mode === 'plume';
        const gashouderVR = this.isInVRMode && Boolean(this.gashouderLighting || this.venueId === 'gashouder');
        const driftStride = gashouderVR ? 2 : 1;
        const driftStart = driftStride > 1
            ? ((typeof this.scene?.getFrameId === 'function' ? this.scene.getFrameId() : 0) & 1)
            : 0;
        const stepDt = dt * driftStride;
        const amplitude = plume ? 0.08 : 0.045;
        const frequency = plume ? 0.55 : 0.34;
        const tau = Math.PI * 2;

        for (let i = driftStart; i < particles.length; i += driftStride) {
            const particle = particles[i];
            const pos = particle.position;
            if (!pos) continue;
            if (!Number.isFinite(particle._airDriftSeed)) {
                const hash = Math.sin(pos.x * 12.9898 + pos.y * 78.233 + pos.z * 37.719) * 43758.5453;
                const seed = hash - Math.floor(hash);
                const angle = seed * tau;
                particle._airDriftSeed = seed;
                particle._airDriftPhase = 0;
                particle._airDriftAge = Number.isFinite(particle.age) ? particle.age : null;
                particle._airDriftBaseX = Math.sin(angle);
                particle._airDriftBaseY = Math.sin(angle * 1.7);
                particle._airDriftBaseZ = Math.cos(angle * 1.37);
                particle._airDriftX = 0;
                particle._airDriftY = 0;
                particle._airDriftZ = 0;
            } else if (Number.isFinite(particle.age) && Number.isFinite(particle._airDriftAge) &&
                particle.age < particle._airDriftAge) {
                particle._airDriftPhase = 0;
                particle._airDriftX = particle._airDriftY = particle._airDriftZ = 0;
            }

            const phase = particle._airDriftPhase + stepDt * frequency;
            const angle = particle._airDriftSeed * tau;
            const x = amplitude * (Math.sin(phase + angle) - particle._airDriftBaseX);
            const y = amplitude * 0.22 * (Math.sin(phase * 0.71 + angle * 1.7) - particle._airDriftBaseY);
            const z = amplitude * 0.75 * (Math.cos(phase * 0.83 + angle * 1.37) - particle._airDriftBaseZ);
            pos.x += x - particle._airDriftX;
            pos.y += y - particle._airDriftY;
            pos.z += z - particle._airDriftZ;
            if (plume) {
                const currentAge = Number.isFinite(particle.age) ? particle.age : 0;
                const previousAge = Number.isFinite(particle._airGroundAge) ? particle._airGroundAge : 0;
                if (currentAge < previousAge) {
                    particle._airGrounded = false;
                    particle._airGroundAge = currentAge;
                }
                const paradisoStage = this.venueId === 'paradiso' ? window.ParadisoLayout.stageHeight(pos.x, pos.z) : null;
                const stage = typeof window !== 'undefined' && this.venueId !== 'paradiso' ? window.GASHOUDER_VENUE?.stage : null;
                let surface = 0;
                if (paradisoStage !== null) {
                    surface = paradisoStage;
                } else if (stage && Math.abs(pos.x - stage.x) <= stage.width * 0.5 &&
                    Math.abs(pos.z - stage.z) <= stage.depth * 0.5) {
                    surface = stage.height;
                } else if (!this.gashouderLighting && !this.paradisoRig && pos.x >= -3 && pos.x <= 3 &&
                    pos.z >= -20.5 && pos.z <= -16) {
                    surface = 0.5;
                }
                const clearance = Math.max(0.24, Math.min(1.6, (particle.size || 1) * 0.44));
                const contact = surface + clearance;
                const below = contact - pos.y;
                if (below > 0 || (pos.y < contact + 0.85 && currentAge > 0.35)) {
                    if (below > 0) pos.y = contact;
                    const velocity = particle.direction;
                    if (velocity) {
                        const vertDamp = Math.exp(-stepDt * 2.6);
                        const horizDamp = Math.exp(-stepDt * (particle._airGrounded ? 1.85 : 0.95));
                        velocity.y *= vertDamp;
                        velocity.x *= horizDamp;
                        velocity.z *= horizDamp;
                        if (velocity.y < 0 && below >= -0.02) velocity.y = 0.018;
                    }
                    if (below > 0 && !particle._airGrounded) {
                        particle._airGrounded = true;
                        if (particle.direction) {
                            particle.direction.x = particle.direction.x * 0.48 + Math.sin(angle) * 0.14;
                            particle.direction.z = particle.direction.z * 0.48 + Math.cos(angle) * 0.14;
                        }
                    }
                }
                particle._airGroundAge = currentAge;
            }
            particle._airDriftPhase = phase;
            particle._airDriftAge = Number.isFinite(particle.age) ? particle.age : null;
            particle._airDriftX = x;
            particle._airDriftY = y;
            particle._airDriftZ = z;
        }
    }

    /** Snapshot of the lit cones for this frame, shared by the haze and dust passes. */
    _gatherAirBeams() {
        const frame = this.scene.getFrameId();
        if (this._airBeamFrame === frame) return this._airBeams;
        this._airBeamFrame = frame;
        const beams = this._airBeams || (this._airBeams = []);
        let n = 0;
        const spots = this.spotlights;
        const dim = this.masterIntensity == null ? 1 : Math.max(0, Math.min(1, this.masterIntensity));
        if (this.lightsActive && spots) {
            for (let i = 0; i < spots.length; i++) {
                const spot = spots[i];
                if (spot.beamVisible === false) continue;
                const hit = spot._surfaceHit;
                const kickGain = 1 + (this.kickPulse || 0) * 0.9;
                const unpulsedIntensity = (spot._photoIntensity ?? 40) / kickGain;
                const gain = (unpulsedIntensity / 40) * dim;
                if (gain <= 0.02) continue;
                const pos = spot._photoPos || spot.basePos || spot.position;
                if (!pos) continue;
                const dir = spot._photoDir || spot.direction || { x: 0, y: -1, z: 0 };
                const b = beams[n] || (beams[n] = {});
                b.spot = spot;
                b.laserBeam = null;
                b.color = spot._rigColor || this.currentSpotColor;
                b.ox = pos.x; b.oy = pos.y; b.oz = pos.z;
                b.dx = dir.x; b.dy = dir.y; b.dz = dir.z;
                b.tan = Math.tan((spot._photoAngle || 0.52) * 0.5);
                b.len = hit ? hit.centerDistanceToSurface : 14;
                b.gain = Math.min(1.8, gain);
                b.acc = 0;
                n++;
            }
        }
        // Mirror-ball incident beams (from (±4, 7.5, -8/-16) lens apertures to (0, 6.5, -12)) also illuminate smoke plumes crossing them
        if (this.mirrorBallActive && this.mirrorBallSpotlightColor && dim > 0.02) {
            const mbBeams = this.mirrorBallBeams;
            if (mbBeams && mbBeams.length > 0 && mbBeams[0].origin && mbBeams[0].direction) {
                for (let m = 0; m < mbBeams.length; m++) {
                    const mb = mbBeams[m];
                    const b = beams[n] || (beams[n] = {});
                    b.spot = null;
                    b.laserBeam = null;
                    b.color = this.mirrorBallSpotlightColor;
                    b.ox = mb.origin.x; b.oy = mb.origin.y; b.oz = mb.origin.z;
                    b.dx = mb.direction.x; b.dy = mb.direction.y; b.dz = mb.direction.z;
                    b.tan = 0.145;
                    b.len = (mb.length || 5.3) + 1.0;
                    b.gain = 0.95 * dim;
                    b.acc = 0;
                    n++;
                }
            } else {
                const mbSources = this._mbAirSources || (this._mbAirSources = [
                    { ox: 4, oy: 7.5, oz: -8 }, { ox: -4, oy: 7.5, oz: -8 },
                    { ox: 4, oy: 7.5, oz: -16 }, { ox: -4, oy: 7.5, oz: -16 }
                ]);
                for (let m = 0; m < mbSources.length; m++) {
                    const src = mbSources[m];
                    const vx = 0 - src.ox, vy = 6.5 - src.oy, vz = -12 - src.oz;
                    const len = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
                    const b = beams[n] || (beams[n] = {});
                    b.spot = null;
                    b.laserBeam = null;
                    b.color = this.mirrorBallSpotlightColor;
                    b.ox = src.ox; b.oy = src.oy; b.oz = src.oz;
                    b.dx = vx / len; b.dy = vy / len; b.dz = vz / len;
                    b.tan = 0.145;
                    b.len = len + 1.5;
                    b.gain = 0.95 * dim;
                    b.acc = 0;
                    n++;
                }
            }
        }
        // Rotating ceiling laser beams cut moving coloured streaks through the smoke
        const laserLevel = Number.isFinite(this.laserBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.laserBrightness)) : 1;
        if (this.lasersActive && this.lasers && dim > 0.02 && laserLevel > 0 && typeof this._aimLaserBeam === 'function') {
            const color = typeof this._laserColor === 'function' ? this._laserColor() : this.currentSpotColor;
            const scratch = this._airLaserDir || (this._airLaserDir = {
                x: 0, y: -1, z: 0,
                set(x, y, z) { this.x = x; this.y = y; this.z = z; }
            });
            for (let li = 0; li < this.lasers.length; li++) {
                const laser = this.lasers[li];
                const origin = laser && laser.originPos;
                if (!origin || !laser.beams) continue;
                for (let bi = 0; bi < laser.beams.length; bi++) {
                    const beam = laser.beams[bi];
                    if (this.isInVRMode && this.gashouderLighting && beam.beamIndex % 3 !== 0) continue;
                    if (Number.isFinite(beam._airDirX) && Number.isFinite(beam._airDirY) &&
                        Number.isFinite(beam._airDirZ)) {
                        scratch.x = beam._airDirX;
                        scratch.y = beam._airDirY;
                        scratch.z = beam._airDirZ;
                    } else {
                        this._aimLaserBeam(laser, beam, li, scratch);
                    }
                    const b = beams[n] || (beams[n] = {});
                    b.spot = null;
                    b.laserBeam = beam;
                    b.color = color;
                    b.ox = origin.x; b.oy = origin.y; b.oz = origin.z;
                    b.dx = scratch.x; b.dy = scratch.y; b.dz = scratch.z;
                    b.tan = 0.042;
                    b.len = beam.length || 14;
                    b.gain = 0.85 * dim * laserLevel;
                    b.canopyBeam = false;
                    b.acc = 0;
                    n++;
                }
            }
        }
        if (this.laserCanopyActive && this._laserCanopy?.banks && dim > 0.02 && laserLevel > 0) {
            const canopy = this._laserCanopy;
            const priColor = typeof this._laserCanopyColor === 'function' ? this._laserCanopyColor() : canopy.haloColor;
            const altColor = typeof this._laserCanopySecondaryColor === 'function' ? this._laserCanopySecondaryColor() : priColor;
            const vrMod = frame % 3;
            const vrGain = this.isInVRMode ? 2.1 : 1.0;
            for (let bi = 0; bi < canopy.banks.length; bi++) {
                const bank = canopy.banks[bi];
                const origin = bank.originPos;
                const bankColor = bank.isAlt ? altColor : priColor;
                for (let k = 0; k < bank.beams.length; k++) {
                    if (this.isInVRMode && (k % 3) !== vrMod) continue;
                    const beam = bank.beams[k];
                    const b = beams[n] || (beams[n] = {});
                    b.spot = null;
                    b.laserBeam = beam;
                    b.canopyBeam = true;
                    b.color = bankColor;
                    b.ox = origin.x; b.oy = origin.y; b.oz = origin.z;
                    b.dx = beam._airDirX; b.dy = beam._airDirY; b.dz = beam._airDirZ;
                    b.tan = 0.045;
                    b.len = beam.length || 28;
                    b.gain = 0.76 * dim * laserLevel * (beam._gain ?? 1) * vrGain;
                    b.acc = 0;
                    n++;
                }
            }
        }
        // Paradiso's floor spots light the haze they pass through, like the moving heads.
        const floorSpots = this._paradisoParSpots?.lit;
        if (floorSpots && dim > 0.02) {
            for (let k = 0; k < floorSpots.count; k++) {
                const q = k * 4;
                const b = beams[n] || (beams[n] = {});
                b.spot = null;
                b.laserBeam = null;
                b.canopyBeam = false;
                b.color = floorSpots.tint[k];
                b.ox = floorSpots.origin[q]; b.oy = floorSpots.origin[q + 1]; b.oz = floorSpots.origin[q + 2];
                b.dx = floorSpots.direction[q]; b.dy = floorSpots.direction[q + 1]; b.dz = floorSpots.direction[q + 2];
                b.len = floorSpots.direction[q + 3];
                b.tan = 0.07;
                b.gain = 0.7 * floorSpots.level[k];
                b.acc = 0;
                n++;
            }
        }
        this._airHazeSampled = 0;
        this._airPlumeSampled = 0;
        for (let i = 0; i < n; i++) {
            const b = beams[i];
            b.hazeAcc = 0;
            b.plumeAcc = 0;
            b.startSpotMedium = b.spot ? b.spot._mediumDensity : null;
            b.startLaserMedium = b.laserBeam ? b.laserBeam.mediumDensity : null;
            const ex = b.ox + b.dx * b.len;
            const ey = b.oy + b.dy * b.len;
            const ez = b.oz + b.dz * b.len;
            const coneR = (b.len * b.tan + 1.6) * 2.4;
            b.minX = Math.min(b.ox, ex) - coneR;
            b.maxX = Math.max(b.ox, ex) + coneR;
            b.minY = Math.min(b.oy, ey) - coneR;
            b.maxY = Math.max(b.oy, ey) + coneR;
            b.minZ = Math.min(b.oz, ez) - coneR;
            b.maxZ = Math.max(b.oz, ez) + coneR;
            b.washPad = Math.max(0, 7.25 - coneR);
        }
        (this._indexAirBeams || VRClubAnimationCore.prototype._indexAirBeams).call(this, beams, n);
        this._airBeamCount = n;
        return beams;
    }

    _indexAirBeams(beams, count) {
        const grid = this._airBeamGrid || (this._airBeamGrid = new Map());
        const activeKeys = this._airBeamGridKeys || (this._airBeamGridKeys = []);
        const arrayPool = this._airBeamGridPool || (this._airBeamGridPool = []);
        for (let i = 0; i < activeKeys.length; i++) {
            const list = grid.get(activeKeys[i]);
            if (list) arrayPool.push(list);
        }
        grid.clear();
        activeKeys.length = 0;
        const cellSize = this._airBeamCellSize || (this._airBeamCellSize = 6);
        for (let i = 0; i < count; i++) {
            const beam = beams[i];
            const minX = Math.floor((beam.minX - beam.washPad) / cellSize);
            const maxX = Math.floor((beam.maxX + beam.washPad) / cellSize);
            const minY = Math.floor((beam.minY - beam.washPad) / cellSize);
            const maxY = Math.floor((beam.maxY + beam.washPad) / cellSize);
            const minZ = Math.floor((beam.minZ - beam.washPad) / cellSize);
            const maxZ = Math.floor((beam.maxZ + beam.washPad) / cellSize);
            for (let x = minX; x <= maxX; x++) {
                for (let y = minY; y <= maxY; y++) {
                    for (let z = minZ; z <= maxZ; z++) {
                        const key = (x + 128) * 65536 + (y + 128) * 256 + z + 128;
                        let list = grid.get(key);
                        if (!list) {
                            list = arrayPool.pop() || [];
                            list.length = 0;
                            grid.set(key, list);
                            activeKeys.push(key);
                        }
                        list.push(i);
                    }
                }
            }
        }
    }

    _airBeamCandidatesAt(x, y, z) {
        const cellSize = this._airBeamCellSize || 6;
        const cx = Math.floor(x / cellSize) + 128;
        const cy = Math.floor(y / cellSize) + 128;
        const cz = Math.floor(z / cellSize) + 128;
        return this._airBeamGrid?.get(cx * 65536 + cy * 256 + cz) || null;
    }

    /**
     * Downsample the live LED wall (`this.ledPanels`) into a spatial emitter grid once per frame
     * (7×3 in NOCTURNE, 14×4 across Gashouder's 45 m curved backdrop).
     * Each cell stores [R, G, B] so multi-colour patterns and moving waves on the wall naturally travel
     * across the smoke particles in 3D space. Allocates nothing per frame.
     */
    _gatherAirLedWall() {
        const frame = this.scene ? this.scene.getFrameId() : 0;
        const dim = (this.masterIntensity == null ? 1 : Math.max(0, Math.min(1, this.masterIntensity))) *
            (this.ledWallLevel == null ? 1 : Math.max(0, Math.min(1, this.ledWallLevel)));
        if (this._airLedFrame === frame && this._airLedFrameGeneration === this._ledWallGeneration &&
            this._airLedFrameEnabled === this.ledWallActive &&
            this._airLedFrameBrightness === this.ledWallBrightness &&
            this._airLedFrameDim === dim) return this._airLedActive;
        this._airLedFrame = frame;
        this._airLedFrameGeneration = this._ledWallGeneration;
        this._airLedFrameEnabled = this.ledWallActive;
        this._airLedFrameBrightness = this.ledWallBrightness;
        this._airLedFrameDim = dim;
        if (!this.ledWallActive || dim <= 0.01 || this.ledWallBrightness === 0) {
            this._airLedMeanR = this._airLedMeanG = this._airLedMeanB = this._airLedMeanLit = 0;
            this._airLedHasMean = true;
            this._airLedActive = false;
            this._airLedCachedGen = undefined;
            return false;
        }
        const ledGen = this._ledWallGeneration;
        if (ledGen !== undefined && this._airLedCachedGen === ledGen && Math.abs((this._airLedCachedDim ?? -1) - dim) < 1e-4) {
            return this._airLedActive;
        }
        this._airLedCachedGen = ledGen;
        this._airLedCachedDim = dim;
        const panels = this.ledPanels;
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const wideWall = Boolean(this.venueId === 'gashouder' || cols > 28);
        const gridCols = wideWall ? 14 : 7;
        const gridRows = wideWall ? 4 : 3;
        const cellCount = gridCols * gridRows;
        const gridLen = cellCount * 3;
        const grid = (this._airLedGrid && this._airLedGrid.length === gridLen)
            ? this._airLedGrid
            : (this._airLedGrid = new Float32Array(gridLen));
        if (panels && panels.length >= cols * rows) {
            let any = false;
            let meanR = 0, meanG = 0, meanB = 0;
            const rowB1 = Math.max(1, Math.floor(rows * 0.3));
            const rowB2 = Math.max(rowB1 + 1, Math.floor(rows * 0.7));
            for (let gy = 0; gy < gridRows; gy++) {
                const r0 = gridRows === 3
                    ? (gy === 0 ? 0 : (gy === 1 ? rowB1 : rowB2))
                    : Math.floor(gy * rows / gridRows);
                const r1 = gridRows === 3
                    ? (gy === 0 ? rowB1 : (gy === 1 ? rowB2 : rows))
                    : Math.max(r0 + 1, Math.floor((gy + 1) * rows / gridRows));
                for (let gx = 0; gx < gridCols; gx++) {
                    const c0 = Math.floor(gx * cols / gridCols);
                    const c1 = Math.max(c0 + 1, Math.floor((gx + 1) * cols / gridCols));
                    let sr = 0, sg = 0, sb = 0, cnt = 0;
                    for (let r = r0; r < r1; r++) {
                        const rowOff = r * cols;
                        for (let c = c0; c < c1; c++) {
                            const ec = panels[rowOff + c]?.material?.emissiveColor;
                            if (ec) {
                                sr += ec.r; sg += ec.g; sb += ec.b;
                                cnt++;
                            }
                        }
                    }
                    const inv = cnt > 0 ? dim / cnt : 0;
                    const idx = (gy * gridCols + gx) * 3;
                    grid[idx] = sr * inv;
                    grid[idx + 1] = sg * inv;
                    grid[idx + 2] = sb * inv;
                    meanR += grid[idx];
                    meanG += grid[idx + 1];
                    meanB += grid[idx + 2];
                    if (grid[idx] + grid[idx + 1] + grid[idx + 2] > 0.005) any = true;
                }
            }
            this._airLedMeanR = meanR / cellCount;
            this._airLedMeanG = meanG / cellCount;
            this._airLedMeanB = meanB / cellCount;
            this._airLedMeanLit = Math.max(this._airLedMeanR, this._airLedMeanG, this._airLedMeanB);
            this._airLedHasMean = true;
            this._airLedActive = any;
            return any;
        }
        const fallback = this.ledShowColor || this.currentSpotColor;
        if (!fallback) {
            this._airLedMeanR = this._airLedMeanG = this._airLedMeanB = this._airLedMeanLit = 0;
            this._airLedHasMean = false;
            this._airLedActive = false;
            return false;
        }
        let meanR = 0, meanG = 0, meanB = 0;
        for (let i = 0; i < cellCount; i++) {
            const idx = i * 3;
            grid[idx] = fallback.r * dim;
            grid[idx + 1] = fallback.g * dim;
            grid[idx + 2] = fallback.b * dim;
            meanR += grid[idx];
            meanG += grid[idx + 1];
            meanB += grid[idx + 2];
        }
        this._airLedMeanR = meanR / cellCount;
        this._airLedMeanG = meanG / cellCount;
        this._airLedMeanB = meanB / cellCount;
        this._airLedMeanLit = Math.max(this._airLedMeanR, this._airLedMeanG, this._airLedMeanB);
        this._airLedHasMean = true;
        this._airLedActive = true;
        return true;
    }

    /** Sample the spatial LED-wall grid (7×3 or 14×4) at a 3D particle position `pos` (writes `out.r/g/b/lit`). */
    _sampleAirLedWall(pos, out) {
        const grid = this._airLedGrid;
        if (!grid || grid.length < 63) { out.r = out.g = out.b = out.lit = 0; return; }
        const wideGrid = grid.length === 14 * 4 * 3;
        const gridCols = wideGrid ? 14 : 7;
        const gridRows = wideGrid ? 4 : 3;
        const strideY = gridCols * 3;
        const gashouder = this.venueId === 'gashouder';
        let wallZ = -20;
        if (gashouder) {
            const clampedX = Math.max(-22, Math.min(22, pos.x));
            wallZ = -24.9 + 25.8 - Math.sqrt(Math.max(0, 25.8 * 25.8 - clampedX * clampedX));
        }
        const maxDist = gashouder ? 26 : 18;
        const halfW = gashouder ? 22 : 12;
        const baseY = gashouder ? 0.6 : 0.5;
        const spanY = gashouder ? 9.2 : 9;
        const dz = Math.max(0.6, pos.z - wallZ);
        if (dz > maxDist) { out.r = out.g = out.b = out.lit = 0; return; }
        const u = Math.max(0, Math.min(gridCols - 1.001, ((pos.x + halfW) / (halfW * 2)) * (gridCols - 1)));
        const v = Math.max(0, Math.min(gridRows - 1.001, ((pos.y - baseY) / spanY) * (gridRows - 1)));
        const ix = u | 0, iy = v | 0;
        const fx = u - ix, fy = v - iy;
        const i00 = (iy * gridCols + ix) * 3;
        const i10 = i00 + 3;
        const i01 = i00 + strideY;
        const i11 = i01 + 3;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        let r = grid[i00] * w00 + grid[i10] * w10 + grid[i01] * w01 + grid[i11] * w11;
        let g = grid[i00 + 1] * w00 + grid[i10 + 1] * w10 + grid[i01 + 1] * w01 + grid[i11 + 1] * w11;
        let b = grid[i00 + 2] * w00 + grid[i10 + 2] * w10 + grid[i01 + 2] * w01 + grid[i11 + 2] * w11;
        // Area-light angular spread with distance from the wall while preserving lateral colour separation
        const spread = Math.min(0.35, dz * 0.02);
        if (spread > 0.01) {
            const leftIdx = (iy * gridCols + Math.max(0, ix - 1)) * 3;
            const rightIdx = (iy * gridCols + Math.min(gridCols - 1, ix + 2)) * 3;
            r = r * (1 - spread) + (grid[leftIdx] + grid[rightIdx]) * 0.5 * spread;
            g = g * (1 - spread) + (grid[leftIdx + 1] + grid[rightIdx + 1]) * 0.5 * spread;
            b = b * (1 - spread) + (grid[leftIdx + 2] + grid[rightIdx + 2]) * 0.5 * spread;
        }
        const atten = 0.58 / (1 + dz * 0.10 + dz * dz * 0.006);
        out.r = r * atten;
        out.g = g * atten;
        out.b = b * atten;
        out.lit = Math.max(out.r, out.g, out.b);
    }

    /** Snapshot of the active scanning laser-sheet planes for this frame so smoke puffs touching a sheet light up. */
    _gatherAirSheets() {
        const frame = this.scene ? this.scene.getFrameId() : 0;
        if (this._airSheetFrame === frame) return this._airSheets;
        this._airSheetFrame = frame;
        this._airSheetSampled = 0;
        this._airSheetBoostStart = this._laserSheetSmokeBoost;
        const sheets = this._airSheets || (this._airSheets = []);
        let n = 0;
        const sheetLevel = Number.isFinite(this.laserSheetBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 3, Math.max(0, this.laserSheetBrightness)) : 1;
        if (this.laserSheetActive && sheetLevel > 0 && this.laserSheetSource &&
            (this.masterIntensity == null || this.masterIntensity > 0.02)) {
            const addSource = (housing) => {
                if (!housing || !housing.position || !housing.rotation) return;
                const pitch = housing.rotation.x || 0;
                const yaw = housing.rotation.y || 0;
                const cp = Math.cos(pitch), sp = Math.sin(pitch);
                const cy = Math.cos(yaw), sy = Math.sin(yaw);
                const s = sheets[n] || (sheets[n] = {});
                s.housing = housing;
                s.ox = housing.position.x; s.oy = housing.position.y; s.oz = housing.position.z;
                // Orthonormal basis of the projector under Euler YXZ(yaw, pitch, 0):
                // forward (local +Z), plane normal (local +Y), and lateral fan axis (local +X)
                s.fx = sy * cp; s.fy = -sp; s.fz = cy * cp;
                s.nx = sy * sp; s.ny = cp; s.nz = cy * sp;
                s.rx = cy; s.ry = 0; s.rz = -sy;
                const sheetLen = Boolean(this.gashouderLighting || this.venueId === 'gashouder')
                    ? (this._laserSheetLength || 64) : 24;
                const halfW = sheetLen * (11 / 24) + 1.6;
                const padN = 2.0;
                const endX = s.ox + s.fx * sheetLen;
                const endY = s.oy + s.fy * sheetLen;
                const endZ = s.oz + s.fz * sheetLen;
                const latX = Math.abs(s.rx) * halfW + Math.abs(s.nx) * padN;
                const latY = Math.abs(s.ry) * halfW + Math.abs(s.ny) * padN;
                const latZ = Math.abs(s.rz) * halfW + Math.abs(s.nz) * padN;
                s.minX = Math.min(s.ox, endX) - latX;
                s.maxX = Math.max(s.ox, endX) + latX;
                s.minY = Math.min(s.oy, endY) - latY;
                s.maxY = Math.max(s.oy, endY) + latY;
                s.minZ = Math.min(s.oz, endZ) - latZ;
                s.maxZ = Math.max(s.oz, endZ) + latZ;
                s.acc = 0;
                n++;
            };
            addSource(this.laserSheetSource);
            if (this._laserSheetFollower && this._laserSheetFollower.mount) {
                addSource(this._laserSheetFollower.mount.housing);
            }
        }
        this._airSheetCount = n;
        this._airSheetTime = this._laserSheetLastPoseTime || 0;
        return sheets;
    }

    _airLightingNeedsRefresh(frameId) {
        if (this._airLightingSourceFrame === frameId) return this._airLightingRefresh;
        this._airLightingSourceFrame = frameId;
        const dim = this.masterIntensity == null || this.masterIntensity > 0.01;
        const laserLevel = !Number.isFinite(this.laserBrightness) || this.laserBrightness > 0;
        const sheetLevel = !Number.isFinite(this.laserSheetBrightness) || this.laserSheetBrightness > 0;
        const wallLevel = (this.ledWallLevel == null || this.ledWallLevel > 0.01) &&
            (!Number.isFinite(this.ledWallBrightness) || this.ledWallBrightness > 0);
        let strobe = false;
        if (dim && this.strobesActive && !this.photosensitiveSafeMode && this.strobes) {
            for (const fixture of this.strobes) {
                if (fixture && fixture.flashDuration > 0) { strobe = true; break; }
            }
        }
        const roof = this.venueId === 'gashouder' &&
            Math.max(this._gashouderRoofR || 0, this._gashouderRoofG || 0, this._gashouderRoofB || 0) > 0;
        const mask = (dim && this.lightsActive ? 1 : 0) |
            (dim && this.lasersActive && laserLevel ? 2 : 0) |
            (dim && this.laserCanopyActive && laserLevel ? 4 : 0) |
            (dim && this.laserSheetActive && sheetLevel ? 8 : 0) |
            (dim && this.mirrorBallActive ? 16 : 0) |
            (dim && this.mirrorBallActive && this.mirrorBallRaysActive !== false ? 32 : 0) |
            (dim && this.ledWallActive && wallLevel && this._airLedActive !== false ? 64 : 0) |
            (dim && roof ? 128 : 0) | (strobe ? 256 : 0);
        let refresh = this._airLightingSourceMask !== undefined && (this._airLightingSourceMask & ~mask) !== 0;
        this._airLightingSourceMask = mask;
        const sheetLead = (mask & 8) ? this.laserSheetSource : null;
        const sheetFollower = (mask & 8) ? this._laserSheetFollower?.mount?.housing : null;
        if ((this._airLightingSheetLead && this._airLightingSheetLead !== sheetLead &&
                this._airLightingSheetLead !== sheetFollower) ||
            (this._airLightingSheetFollower && this._airLightingSheetFollower !== sheetLead &&
                this._airLightingSheetFollower !== sheetFollower)) refresh = true;
        this._airLightingSheetLead = sheetLead;
        this._airLightingSheetFollower = sheetFollower;
        if (this.spotlights) {
            const kickGain = 1 + (this.kickPulse || 0) * 0.9;
            for (const spot of this.spotlights) {
                const on = Boolean(dim && this.lightsActive && spot.beamVisible !== false &&
                    (spot._photoIntensity ?? 40) / kickGain > 0.8);
                if (spot._airLightingOn === true && !on) refresh = true;
                spot._airLightingOn = on;
            }
        }
        this._airLightingRefresh = refresh;
        return refresh;
    }

    /**
     * Evaluate how strongly a smoke puff at `pos` is sliced by the active scanning laser sheets:
     * includes lateral fan bounds, galvo turnaround edge brightening, 1/r radial falloff,
     * razor-thin planar cross-section, forward Mie scatter, and scrolling wisp modulation.
     */
    _sampleAirSheets(pos, size, isPlume, dim, cp, sheets, nSheets) {
        let sheetLit = 0;
        this._airSheetOccluded = false;
        const t = this._airSheetTime || 0;
        const gashouderSheet = Boolean(this.gashouderLighting || this.venueId === 'gashouder');
        const maxAlong = gashouderSheet ? (this._laserSheetLength || 64) : 24;
        const airDecay = gashouderSheet ? 0.0085 : 0.014;
        for (let s = 0; s < nSheets; s++) {
            const sh = sheets[s];
            if (sh.minX !== undefined && (
                pos.x < sh.minX || pos.x > sh.maxX ||
                pos.z < sh.minZ || pos.z > sh.maxZ ||
                pos.y < sh.minY || pos.y > sh.maxY
            )) continue;
            const vx = pos.x - sh.ox, vy = pos.y - sh.oy, vz = pos.z - sh.oz;
            const along = vx * sh.fx + vy * sh.fy + vz * sh.fz;
            if (along < 0.3 || along > maxAlong) continue;
            const fanHalfW = along * (11 / 24);
            const across = vx * sh.rx + vy * sh.ry + vz * sh.rz;
            if (Math.abs(across) > fanHalfW + size * 0.35) continue;
            const dist = Math.abs(vx * sh.nx + vy * sh.ny + vz * sh.nz);
            const halfThick = (isPlume ? 0.52 : 0.32) + size * 0.24;
            if (dist >= halfThick) continue;
            const veil = 1 - dist / halfThick;
            const core = Math.exp(-(dist * dist) / 0.024);
            const uNorm = Math.min(1, Math.abs(across) / Math.max(0.1, fanHalfW));
            const u2 = uNorm * uNorm;
            const edgeBoost = 0.78 + 0.35 * u2 * u2 * u2;
            const gashouderSheet = Boolean(this.gashouderLighting || this.venueId === 'gashouder');
            const falloff = gashouderSheet
                ? Math.min(1, Math.pow(5.5 / Math.max(along, 2.0), 0.34)) * Math.exp(-airDecay * 0.55 * along)
                : Math.min(1, Math.pow(3.5 / Math.max(along, 1.5), 0.42)) * Math.exp(-airDecay * along);
            const wisp = 0.72 + 0.28 * Math.sin(along * 0.9 - t * 3.0) * Math.cos(across * 1.15 + t * 1.6);
            let phase = 0.75;
            if (cp) {
                const cx = cp.x - pos.x, cy = cp.y - pos.y, cz = cp.z - pos.z;
                const cl = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
                const cosT = (cx * sh.fx + cy * sh.fy + cz * sh.fz) / cl;
                const denom = 1.25 - cosT * 0.75;
                phase = 0.65 + Math.min(0.65, 0.24 / (denom * Math.sqrt(denom)));
            }
            // Subtle, delicate sheet slice: the laser sheet is a thin low-alpha veil, not a spotlight
            const shadow = this._laserSheetShadows ? this._laserSheetShadows.visibility(pos, sh) : 1;
            if (shadow === 0) this._airSheetOccluded = true;
            const sliceProfile = gashouderSheet ? (0.25 * veil * veil + 0.46 * core) : (0.22 * veil * veil + 0.38 * core);
            const contrib = sliceProfile * edgeBoost * falloff * wisp * phase * dim * shadow;
            sheetLit += contrib;
            sh.acc += contrib;
        }
        return sheetLit;
    }

    /**
     * Evaluate directional parabolic flood + forward Mie silver-lining scatter from firing corner strobes
     * at a 3D smoke particle position `pos` (writes `out.r/g/b/lit`).
     */
    _sampleAirStrobes(pos, dim, cp, out) {
        out.r = out.g = out.b = out.lit = 0;
        if (!this.strobesActive || this.photosensitiveSafeMode || !this.strobes) return;
        for (let si = 0; si < this.strobes.length; si++) {
            const st = this.strobes[si];
            if (!st || !(st.flashDuration > 0)) continue;
            const sp = st.mesh && st.mesh.position;
            const sx = sp ? sp.x : 0, sy = sp ? (sp.y || 7.6) : 7.6, sz = sp ? (sp.z || -8) : -8;
            const vx = pos.x - sx, vy = pos.y - sy, vz = pos.z - sz;
            const distSq = vx * vx + vy * vy + vz * vz;
            const d = Math.sqrt(distSq) || 1;
            // Parabolic reflector floods inward and downward toward the dance floor centre (0, 2.0, -12)
            const aimX = -sx, aimY = 2.0 - sy, aimZ = (this.paradisoRig ? 1 : -12) - sz;
            const aimLen = Math.sqrt(aimX * aimX + aimY * aimY + aimZ * aimZ) || 1;
            const cosFlood = (vx * aimX + vy * aimY + vz * aimZ) / (d * aimLen);
            const flood = Math.max(0.18, Math.min(1, (cosFlood + 0.25) / 0.95));
            // Forward Mie silver-lining scatter when looking through smoke toward the firing strobe
            let phase = 0.55;
            if (cp) {
                const cx = cp.x - pos.x, cy = cp.y - pos.y, cz = cp.z - pos.z;
                const cl = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
                const cosView = (cx * vx + cy * vy + cz * vz) / (cl * d);
                const denom = 1.38 - cosView * 0.85;
                phase = 0.45 + Math.min(1.4, 0.28 / (denom * Math.sqrt(denom)));
            }
            const pulse = Math.min(1.2, Math.max(0.45, st.flashDuration / 0.032)) * ((st.currentIntensity || 80) / 80);
            const sw = (2.1 * dim * pulse * flood * phase) / (1 + distSq * 0.032);
            // Crisp xenon strobe colour temperature (cool blue-white)
            out.r += sw * 0.95;
            out.g += sw * 0.98;
            out.b += sw * 1.00;
            out.lit += sw;
        }
    }

    _sampleAirMirrorRays(pos, size, cp, dim, isDust, out) {
        out.r = out.g = out.b = out.lit = 0;
        const batch = this.mirrorReflectionBatch;
        const color = this.mirrorBallSpotlightColor;
        if (!this.mirrorBallActive || this.mirrorBallRaysActive === false || !batch ||
            !batch.rayCount || !batch.rayOrigins || !batch.rayDirections || !batch.rayLengths ||
            !batch.rayStrengths || !color) return;

        const smoke = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1);
        const medium = isDust ? 0.25 + 0.75 * smoke : smoke;
        if (medium <= 0.001) return;
        const gashouderVR = this.isInVRMode && Boolean(this.gashouderLighting || this.venueId === 'gashouder');
        if (gashouderVR && isDust) return;
        const count = Math.min(gashouderVR ? 4 : 8, batch.rayCount);
        const stride = Math.max(1, Math.ceil(batch.rayCount / count));
        const sourceCount = this.mirrorBallBeams?.length || 0;
        for (let base = 0, sample = 0; base < batch.rayCount; base += stride, sample++) {
            let i = base;
            if (batch.sourceIndices && sourceCount > 1 && stride >= sourceCount) {
                i += (sample - batch.sourceIndices[base] + sourceCount) % sourceCount;
            }
            if (i >= batch.rayCount) continue;
            const length = batch.rayLengths[i];
            const strength = batch.rayStrengths[i];
            if (!(length > 0) || !(strength > 0)) continue;
            const offset = i * 3;
            const dx = batch.rayDirections[offset], dy = batch.rayDirections[offset + 1], dz = batch.rayDirections[offset + 2];
            const vx = pos.x - batch.rayOrigins[offset];
            const vy = pos.y - batch.rayOrigins[offset + 1];
            const vz = pos.z - batch.rayOrigins[offset + 2];
            const along = vx * dx + vy * dy + vz * dz;
            if (along <= 0 || along >= length) continue;
            const radialSq = Math.max(0, vx * vx + vy * vy + vz * vz - along * along);
            const radius = 0.025 + 0.095 * along / length + (size || 0) * 0.1;
            const q = radialSq / (radius * radius);
            if (q >= 2.5) continue;
            const radial = q < 1 ? (1 - q) * (1 - q) : 0.08 * (2.5 - q) / 1.5;
            let phase = 0.65;
            if (cp) {
                const cx = cp.x - pos.x, cy = cp.y - pos.y, cz = cp.z - pos.z;
                const cameraLength = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
                const cosine = Math.max(-1, Math.min(1, (dx * cx + dy * cy + dz * cz) / cameraLength));
                const denom = 1.2025 - 0.9 * cosine;
                phase = Math.min(1.8, 0.65 + 0.35 / (denom * Math.sqrt(denom)));
            }
            const contribution = strength * medium * dim * 1.8 * radial * phase / (1 + along * 0.035);
            out.r += color.r * contribution;
            out.g += color.g * contribution;
            out.b += color.b * contribution;
            out.lit += contribution;
        }
    }

    _lightAirParticles(particles, mode) {
        if (!this.scene || !particles) return;
        const isPlume = mode === 'plume';
        const frameId = typeof this.scene.getFrameId === 'function' ? this.scene.getFrameId() : 0;
        const frameMs = this.engine && typeof this.engine.getDeltaTime === 'function' ? this.engine.getDeltaTime() : 0;
        const dt = Number.isFinite(frameMs) && frameMs > 0 ? Math.min(4 / 60, frameMs / 1000) : 1 / 60;
        const gashouderVR = this.isInVRMode && Boolean(this.gashouderLighting || this.venueId === 'gashouder');
        const ledActive = this._gatherAirLedWall ? this._gatherAirLedWall() : false;
        const refresh = (this._airLightingNeedsRefresh || VRClubAnimationCore.prototype._airLightingNeedsRefresh)
            .call(this, frameId);
        const stride = refresh ? 1 : (gashouderVR ? 4 : (this.isInVRMode && !isPlume ? 3 : 1));
        const start = stride > 1 ? (frameId + (mode === 'dust' ? 1 : 0)) % stride : 0;
        if (stride > 1 && !isPlume && this._airMediumClearFrame !== frameId) {
            this._airMediumClearFrame = frameId;
            if (this.spotlights) {
                for (const spot of this.spotlights) spot._mediumDensity = null;
            }
            if (this.lasers) {
                for (const laser of this.lasers) {
                    if (laser && laser.beams) {
                        for (const beam of laser.beams) beam.mediumDensity = null;
                    }
                }
            }
            if (this._laserCanopy?.banks) {
                for (const bank of this._laserCanopy.banks) {
                    for (const beam of bank.beams) beam.mediumDensity = null;
                }
            }
        }
        const beams = this._gatherAirBeams();
        const nBeams = this._airBeamCount || 0;
        if (!mode || mode !== 'dust') {
            for (let k = 0; k < nBeams; k++) beams[k].acc = 0;
        }
        const sheets = this._gatherAirSheets ? this._gatherAirSheets() : null;
        const nSheets = this._airSheetCount || 0;
        const ledSample = this._airLedSample || (this._airLedSample = { r: 0, g: 0, b: 0, lit: 0 });
        const mirrorSample = this._airMirrorSample || (this._airMirrorSample = { r: 0, g: 0, b: 0, lit: 0 });
        const laserColor = ((nSheets > 0 || this.lasersActive) && typeof this._laserColor === 'function') ? this._laserColor() : null;
        const cam = this.scene.activeCamera;
        const cp = cam ? (cam.globalPosition || cam.position) : null;
        const tint = this.currentSpotColor;
        const isDust = mode === 'dust';
        const gashouderSheet = Boolean(this.gashouderLighting || this.venueId === 'gashouder');
        const dim = Number.isFinite(this.masterIntensity) ? Math.max(0, Math.min(1, this.masterIntensity)) : 1;
        const sheetLevel = Number.isFinite(this.laserSheetBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 3, Math.max(0, this.laserSheetBrightness)) : 1;
        const maxQ = isPlume ? 5.5 : 1.0;
        let strobeFiring = false;
        if (dim > 0.01 && this.strobesActive && !this.photosensitiveSafeMode && this.strobes) {
            for (let i = 0; i < this.strobes.length; i++) {
                if (this.strobes[i] && this.strobes[i].flashDuration > 0) {
                    strobeFiring = true;
                    break;
                }
            }
        }

        for (let i = start; i < particles.length; i += stride) {
            const p = particles[i];
            const pos = p.position;
            const hasBeamCamera = !!(cp && nBeams);
            const cx = hasBeamCamera ? cp.x - pos.x : 0;
            const cy = hasBeamCamera ? cp.y - pos.y : 0;
            const cz = hasBeamCamera ? cp.z - pos.z : 0;
            const cameraDistance = hasBeamCamera ? (Math.sqrt(cx * cx + cy * cy + cz * cz) || 1) : 1;
            let lit = 0;
            let laserHitLit = 0;
            let beamR = 0, beamG = 0, beamB = 0;
            const washEnabled = isPlume && Boolean(this.gashouderLighting);
            const candidates = (this._airBeamCandidatesAt || VRClubAnimationCore.prototype._airBeamCandidatesAt)
                .call(this, pos.x, pos.y, pos.z);
            const candidateCount = candidates ? candidates.length : 0;
            for (let candidate = 0; candidate < candidateCount; candidate++) {
                const k = candidates[candidate];
                const b = beams[k];
                if (b.minX !== undefined) {
                    const pad = washEnabled ? b.washPad : 0;
                    if (pos.x < b.minX - pad || pos.x > b.maxX + pad ||
                        pos.z < b.minZ - pad || pos.z > b.maxZ + pad ||
                        pos.y < b.minY - pad || pos.y > b.maxY + pad) continue;
                }
                const vx = pos.x - b.ox, vy = pos.y - b.oy, vz = pos.z - b.oz;
                const t = vx * b.dx + vy * b.dy + vz * b.dz;
                if (t < 0.25 || t > b.len) continue;
                const radialSq = Math.max(0, vx * vx + vy * vy + vz * vz - t * t);
                const bc = b.color || tint;
                if (washEnabled && !b.canopyBeam && radialSq < 51.84) {
                    const edge = 1 - Math.sqrt(radialSq) / 7.2;
                    const wash = 0.035 * edge * edge * b.gain / (1 + t * 0.08);
                    lit += wash;
                    if (bc) {
                        beamR += bc.r * wash;
                        beamG += bc.g * wash;
                        beamB += bc.b * wash;
                    }
                }
                const rad = t * b.tan + p.size * 0.35;
                const q = radialSq / (rad * rad);
                if (q >= maxQ) continue;
                let w;
                if (q < 1) {
                    const edge = 1 - q;
                    w = edge * edge * (3 - 2 * edge) * b.gain;
                    if (!isDust && (b.spot || b.laserBeam)) {
                        b.acc += w;
                        if (isPlume) b.plumeAcc = (b.plumeAcc || 0) + w;
                        else b.hazeAcc = (b.hazeAcc || 0) + w;
                    }
                } else {
                    // Anisotropic Mie aureole around the moving beam so sweeping beams visibly travel across adjacent puffs
                    const halo = (maxQ - q) / (maxQ - 1);
                    w = (b.canopyBeam ? 0.42 : 0.34) * halo * halo * b.gain / (1 + t * 0.045);
                }
                let phase = 0.5;
                if (cp) {
                    const cosT = (cx * b.dx + cy * b.dy + cz * b.dz) / cameraDistance;
                    if (b.laserBeam) {
                        // Coherent laser forward Mie scattering (g = 0.64): vivid Tyndall glow looking toward stage/truss projectors
                        const denom = 1.4096 - 1.28 * cosT;
                        phase = Math.min(2.25, 0.32 + 0.33 / (denom * Math.sqrt(denom)));
                    } else {
                        // Henyey-Greenstein g = 0.5, normalised to 1 at cosT = 1
                        const denom = 1.25 - cosT;
                        phase = Math.min(1, 0.35 / (denom * Math.sqrt(denom)));
                    }
                }
                const contrib = w * (b.laserBeam ? (0.30 + 0.70 * phase) : (0.35 + 0.65 * phase));
                lit += contrib;
                if (b.laserBeam) laserHitLit += contrib;
                if (bc) {
                    beamR += bc.r * contrib;
                    beamG += bc.g * contrib;
                    beamB += bc.b * contrib;
                }
            }
            const airState = p._airLightState || (p._airLightState = {
                beam: { r: 0, g: 0, b: 0, lit: 0, laserLit: 0 },
                sheet: { r: 0, g: 0, b: 0, lit: 0 },
                local: { r: 0, g: 0, b: 0, lit: 0 }
            });
            if (!airState.local) airState.local = { r: 0, g: 0, b: 0, lit: 0 };
            if (dim <= 0.01) {
                airState.beam.r = airState.beam.g = airState.beam.b = airState.beam.lit = airState.beam.laserLit = 0;
                airState.sheet.r = airState.sheet.g = airState.sheet.b = airState.sheet.lit = 0;
            } else if (refresh) {
                airState.beam.r = beamR;
                airState.beam.g = beamG;
                airState.beam.b = beamB;
                airState.beam.lit = lit;
                airState.beam.laserLit = laserHitLit;
            } else {
                const beamAttack = laserHitLit > lit * 0.45 ? 0.075 : 0.12;
                easeAirLightSample(airState.beam, beamR, beamG, beamB, lit, dt, beamAttack, 0.30);
                const prevLaser = airState.beam.laserLit || 0;
                const laserTau = laserHitLit >= prevLaser ? 0.075 : 0.28;
                airState.beam.laserLit = prevLaser + (laserHitLit - prevLaser) * (1 - Math.exp(-dt / laserTau));
                if (!(airState.beam.laserLit >= 1e-6)) airState.beam.laserLit = 0;
                beamR = airState.beam.r;
                beamG = airState.beam.g;
                beamB = airState.beam.b;
                lit = airState.beam.lit;
                laserHitLit = airState.beam.laserLit;
            }
            const rawSheetLit = nSheets > 0
                ? (this._sampleAirSheets || VRClubAnimationCore.prototype._sampleAirSheets).call(this, pos, p.size || 1, isPlume, dim * sheetLevel, cp, sheets, nSheets)
                : 0;
            const sheetColor = laserColor || tint;
            if (refresh || this._airSheetOccluded) {
                airState.sheet.r = sheetColor ? sheetColor.r * rawSheetLit : 0;
                airState.sheet.g = sheetColor ? sheetColor.g * rawSheetLit : 0;
                airState.sheet.b = sheetColor ? sheetColor.b * rawSheetLit : 0;
                airState.sheet.lit = rawSheetLit;
            } else if (dim > 0.01) {
                easeAirLightSample(airState.sheet,
                    sheetColor ? sheetColor.r * rawSheetLit : 0,
                    sheetColor ? sheetColor.g * rawSheetLit : 0,
                    sheetColor ? sheetColor.b * rawSheetLit : 0,
                    rawSheetLit, dt, 0.18, 0.42);
            }
            const sheetLit = dim > 0.01 ? airState.sheet.lit : 0;
            let localR = 0, localG = 0, localB = 0, localLit = 0;
            if (ledActive) {
                (this._sampleAirLedWall || VRClubAnimationCore.prototype._sampleAirLedWall).call(this, pos, ledSample);
                localR += ledSample.r;
                localG += ledSample.g;
                localB += ledSample.b;
                localLit += ledSample.lit;
            }
            if (dim > 0.01) {
                if (this.venueId === 'gashouder') {
                    const roofR = this._gashouderRoofR || 0;
                    const roofG = this._gashouderRoofG || 0;
                    const roofB = this._gashouderRoofB || 0;
                    const roofLit = Math.max(roofR, roofG, roofB);
                    if (roofLit > 0 && pos.y > -0.1) {
                        const radNorm = Math.min(1, Math.sqrt(pos.x * pos.x + pos.z * pos.z) / 26.4);
                        const roofY = 14.5 - 4.5 * radNorm;
                        const dy = Math.max(0.8, roofY - pos.y);
                        if (dy < 13.5) {
                            const lowAirFade = Math.min(1, Math.max(0.22, (pos.y + 0.25) / 0.85));
                            const rw = Math.min(0.32, (0.42 * dim * lowAirFade) / (1 + dy * 0.22 + dy * dy * 0.025));
                            localR += roofR * rw;
                            localG += roofG * rw;
                            localB += roofB * rw;
                            localLit += roofLit * rw;
                        }
                    }
                }
                if (this.mirrorBallActive && this.mirrorBallSpotlightColor && this.mirrorBallRaysActive !== false) {
                    const batch = this.mirrorReflectionBatch;
                    if (batch && batch.rayCount > 0 && batch.rayOrigins) {
                        (this._sampleAirMirrorRays || VRClubAnimationCore.prototype._sampleAirMirrorRays)
                            .call(this, pos, p.size || 0, cp, dim, isDust, mirrorSample);
                        localR += mirrorSample.r;
                        localG += mirrorSample.g;
                        localB += mirrorSample.b;
                        localLit += mirrorSample.lit;
                    } else {
                        const mc = this.mirrorBallSpotlightColor;
                        const mbPos = this.mirrorBall?.position;
                        const mx = pos.x - (mbPos ? mbPos.x : 0);
                        const my = pos.y - (mbPos ? mbPos.y : 6.5);
                        const mz = pos.z - (mbPos ? mbPos.z : -12);
                        const mDistSq = mx * mx + my * my + mz * mz;
                        const angle = Math.atan2(mx, mz);
                        const spin = this.mirrorBallRotation || 0;
                        const sparkle = 0.25 + 0.75 * Math.max(0, Math.sin(angle * 6 - spin * 8) * Math.cos(my * 1.4 + spin * 5));
                        const falloff = this.venueId === 'gashouder' ? 0.015 : 0.04;
                        const mw = (0.55 * dim * sparkle) / (1 + mDistSq * falloff);
                        localR += mc.r * mw; localG += mc.g * mw; localB += mc.b * mw; localLit += mw;
                    }
                }
                if (isPlume && (pos.y < 1.55 || p._airGrounded) && this._airBounceLit > 0.001) {
                    const floorFade = Math.min(1, Math.max(p._airGrounded ? 0.45 : 0, (1.55 - pos.y) / 1.35));
                    const floorWeight = this._airBounceLit * (0.22 + 0.52 * floorFade);
                    localR += (this._airBounceR / this._airBounceLit) * floorWeight;
                    localG += (this._airBounceG / this._airBounceLit) * floorWeight;
                    localB += (this._airBounceB / this._airBounceLit) * floorWeight;
                    localLit += floorWeight;
                }
                if (strobeFiring) {
                    const strobeSample = this._airStrobeSample || (this._airStrobeSample = { r: 0, g: 0, b: 0, lit: 0 });
                    (this._sampleAirStrobes || VRClubAnimationCore.prototype._sampleAirStrobes).call(this, pos, dim, cp, strobeSample);
                    localR += strobeSample.r;
                    localG += strobeSample.g;
                    localB += strobeSample.b;
                    localLit += strobeSample.lit;
                }
            }
            if (isDust) {
                localR *= 0.4;
                localG *= 0.4;
                localB *= 0.4;
                localLit *= 0.4;
            }
            airState.local.r = localR;
            airState.local.g = localG;
            airState.local.b = localB;
            airState.local.lit = localLit;
            const c = p.color;
            if (!Number.isFinite(c.r) || !Number.isFinite(c.g) || !Number.isFinite(c.b) || !Number.isFinite(c.a)) {
                c.r = 0.04; c.g = 0.04; c.b = 0.055; c.a = 0;
            }
            if (isPlume) {
                const sheetWeight = sheetLit * (gashouderSheet ? 0.68 : 0.45);
                const totalLit = localLit + lit + sheetWeight;
                if (!(totalLit > 0.001)) {
                    // No light reaching this particle's 3D position: smoke stays dark unlit fog
                    c.r = 0.02;
                    c.g = 0.022;
                    c.b = 0.03;
                    c.a *= (pos.y < 1.55 || p._airGrounded) ? 0.34 : 0.08;
                } else {
                    const sheetScale = sheetLit > 1e-6 ? sheetWeight / sheetLit : 0;
                    const rSum = localR + beamR + airState.sheet.r * sheetScale;
                    const gSum = localG + beamG + airState.sheet.g * sheetScale;
                    const bSum = localB + beamB + airState.sheet.b * sheetScale;
                    const inv = 1 / totalLit;
                    const plumeLaserShare = Math.min(1, (gashouderSheet ? (laserHitLit + sheetWeight) : laserHitLit) / totalLit);
                    // Hue-true pre-ACES Mie scatter ceiling: vivid glowing smoke core without clipping overlapping puffs to white
                    const maxGain = 1.25 + 0.32 * plumeLaserShare;
                    const maxChan = 1.15 + 0.24 * plumeLaserShare;
                    const maxAlpha = 0.40 + 0.05 * plumeLaserShare;
                    const gain = Math.min(maxGain, 0.30 + totalLit * (0.92 + 0.22 * plumeLaserShare));
                    c.r = Math.min(maxChan, rSum * inv * gain);
                    c.g = Math.min(maxChan, gSum * inv * gain);
                    c.b = Math.min(maxChan, bSum * inv * gain);
                    const lowBoost = (pos.y < 1.55 || p._airGrounded) ? 0.30 : 0.18;
                    c.a = Math.min(maxAlpha, c.a * (lowBoost + Math.min(1.65, localLit + lit + sheetWeight * 0.5) * 2.85));
                }
                continue;
            }
            const totalLit = lit + sheetLit * 0.55 + localLit;
            const weight = lit + localLit;
            const laserShare = weight > 1e-5 ? Math.min(1, laserHitLit / weight) : 0;
            if (isDust) {
                // Coherent laser beams produce monochromatic interference speckle glints on airborne aerosol droplets.
                let speckleBoost = 0;
                if (laserShare > 0.05) {
                    const s = 0.5 + 0.5 * Math.sin(pos.x * 29.3 + pos.y * 43.1 + pos.z * 37.7);
                    speckleBoost = 1.35 * laserShare * s * s;
                }
                c.a = Math.min(1.0, c.a * (0.2 + Math.min(1.8, totalLit) * (1.7 + speckleBoost)));
            } else if (totalLit > 1e-5) {
                const cloudBoost = 1 + Math.min(1.4, totalLit) * (1.8 + 0.85 * laserShare);
                c.a = laserShare > 0.1 ? Math.min(0.16, c.a * cloudBoost) : c.a * (1 + Math.min(1.2, totalLit) * 1.8);
            }
            if (weight > 1e-5 && (tint || localLit > 1e-5 || lit > 1e-5)) {
                const m = Math.min(0.78 + 0.18 * laserShare, weight * (0.65 + 0.28 * laserShare));
                const inv = 1 / weight;
                const chromaBoost = 1.1 + 0.16 * laserShare;
                const tr = (beamR + localR) * inv;
                const tg = (beamG + localG) * inv;
                const tb = (beamB + localB) * inv;
                c.r += (tr * chromaBoost - c.r) * m;
                c.g += (tg * chromaBoost - c.g) * m;
                c.b += (tb * chromaBoost - c.b) * m;
            }
            if (sheetLit > 1e-5 && laserColor) {
                const sm = Math.min(gashouderSheet ? 0.66 : 0.52, sheetLit * (gashouderSheet ? 0.62 : 0.48));
                c.r += (laserColor.r * 0.95 - c.r) * sm;
                c.g += (laserColor.g * 0.95 - c.g) * sm;
                c.b += (laserColor.b * 0.95 - c.b) * sm;
            }
        }

        if (stride > 1) {
            for (let i = 0; i < particles.length; i++) {
                if (i % stride === start) continue;
                const p = particles[i];
                const airState = p && p._airLightState;
                const c = p && p.color;
                if (!c) continue;
                if (!airState) {
                    if (isPlume) {
                        c.r = 0.02;
                        c.g = 0.022;
                        c.b = 0.03;
                        c.a *= 0.08;
                    }
                    continue;
                }
                if (!airState.local) airState.local = { r: 0, g: 0, b: 0, lit: 0 };
                if (dim <= 0.01) {
                    airState.beam.r = airState.beam.g = airState.beam.b = airState.beam.lit = airState.beam.laserLit = 0;
                    airState.sheet.r = airState.sheet.g = airState.sheet.b = airState.sheet.lit = 0;
                    airState.local.r = airState.local.g = airState.local.b = airState.local.lit = 0;
                    continue;
                }
                const lit = airState.beam.lit;
                const laserHitLit = airState.beam.laserLit || 0;
                const sheetLit = airState.sheet.lit;
                const localLit = airState.local.lit;
                if (isPlume) {
                    const sheetWeight = sheetLit * (gashouderSheet ? 0.68 : 0.45);
                    const totalLit = localLit + lit + sheetWeight;
                    const lowPuff = (p.position && p.position.y < 1.55) || p._airGrounded;
                    if (!(totalLit > 0.001)) {
                        c.r = 0.02;
                        c.g = 0.022;
                        c.b = 0.03;
                        c.a *= lowPuff ? 0.34 : 0.08;
                    } else {
                        const sheetScale = sheetLit > 1e-6 ? sheetWeight / sheetLit : 0;
                        const rSum = airState.local.r + airState.beam.r + airState.sheet.r * sheetScale;
                        const gSum = airState.local.g + airState.beam.g + airState.sheet.g * sheetScale;
                        const bSum = airState.local.b + airState.beam.b + airState.sheet.b * sheetScale;
                        const inv = 1 / totalLit;
                        const plumeLaserShare = Math.min(1, (gashouderSheet ? (laserHitLit + sheetWeight) : laserHitLit) / totalLit);
                        const maxGain = 1.25 + 0.32 * plumeLaserShare;
                        const maxChan = 1.15 + 0.24 * plumeLaserShare;
                        const maxAlpha = 0.40 + 0.05 * plumeLaserShare;
                        const gain = Math.min(maxGain, 0.30 + totalLit * (0.92 + 0.22 * plumeLaserShare));
                        c.r = Math.min(maxChan, rSum * inv * gain);
                        c.g = Math.min(maxChan, gSum * inv * gain);
                        c.b = Math.min(maxChan, bSum * inv * gain);
                        const lowBoost = lowPuff ? 0.30 : 0.18;
                        c.a = Math.min(maxAlpha, c.a * (lowBoost + Math.min(1.65, localLit + lit + sheetWeight * 0.5) * 2.85));
                    }
                    continue;
                }
                const totalLit = lit + sheetLit * 0.55 + localLit;
                const weight = lit + localLit;
                const laserShare = weight > 1e-5 ? Math.min(1, laserHitLit / weight) : 0;
                if (isDust) {
                    let speckleBoost = 0;
                    if (laserShare > 0.05 && p.position) {
                        const s = 0.5 + 0.5 * Math.sin(p.position.x * 29.3 + p.position.y * 43.1 + p.position.z * 37.7);
                        speckleBoost = 1.35 * laserShare * s * s;
                    }
                    c.a = Math.min(1.0, c.a * (0.2 + Math.min(1.8, totalLit) * (1.7 + speckleBoost)));
                } else if (totalLit > 1e-5) {
                    const cloudBoost = 1 + Math.min(1.4, totalLit) * (1.8 + 0.85 * laserShare);
                    c.a = laserShare > 0.1 ? Math.min(0.16, c.a * cloudBoost) : c.a * (1 + Math.min(1.2, totalLit) * 1.8);
                }
                if (weight > 1e-5 && (tint || localLit > 1e-5 || lit > 1e-5)) {
                    const m = Math.min(0.78 + 0.18 * laserShare, weight * (0.65 + 0.28 * laserShare));
                    const chromaBoost = 1.1 + 0.16 * laserShare;
                    const inv = 1 / weight;
                    c.r += ((airState.beam.r + airState.local.r) * inv * chromaBoost - c.r) * m;
                    c.g += ((airState.beam.g + airState.local.g) * inv * chromaBoost - c.g) * m;
                    c.b += ((airState.beam.b + airState.local.b) * inv * chromaBoost - c.b) * m;
                }
                if (sheetLit > 1e-5 && laserColor) {
                    const sm = Math.min(gashouderSheet ? 0.66 : 0.52, sheetLit * (gashouderSheet ? 0.62 : 0.48));
                    c.r += (laserColor.r * 0.95 - c.r) * sm;
                    c.g += (laserColor.g * 0.95 - c.g) * sm;
                    c.b += (laserColor.b * 0.95 - c.b) * sm;
                }
            }
        }

        const sampledParticles = particles.length / stride;
        if (isPlume && nSheets > 0) {
            this._airSheetSampled = (this._airSheetSampled || 0) + sampledParticles;
            let sheetAcc = 0;
            for (let s = 0; s < nSheets; s++) sheetAcc += sheets[s].acc || 0;
            const totalSheetSampled = this._airSheetSampled || sampledParticles;
            const target = Math.min(1.14, 1.0 + (sheetAcc / Math.max(4, totalSheetSampled * 0.08)) * 0.16);
            const cur = this._airSheetBoostStart == null ? target : this._airSheetBoostStart;
            const tau = target > cur ? 0.9 : 1.8;
            this._laserSheetSmokeBoost = cur + (target - cur) * (1 - Math.exp(-dt / tau));
        }
        if (!isDust && (!this.isInVRMode || isPlume)) {
            if (isPlume) {
                this._airPlumeSampled = (this._airPlumeSampled || 0) + sampledParticles;
            } else {
                this._airHazeSampled = sampledParticles;
            }
            // Beam medium follows localized plume jets (plus gentle ambient haze baseline) across all emitters in the frame without compounding smoothing.
            const hazeRef = Math.max(6, (this._airHazeSampled || sampledParticles) * 0.03);
            const plumeRef = Math.max(5, (this._airPlumeSampled || sampledParticles) * 0.05);
            const smoke = 0.15 + 0.85 * (Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1));
            for (let k = 0; k < nBeams; k++) {
                const beam = beams[k];
                const hazeDensity = (beam.hazeAcc || 0) / hazeRef;
                const plumeDensity = (beam.plumeAcc || 0) / plumeRef;
                const combined = (this._airPlumeSampled > 0)
                    ? Math.min(2.2, hazeDensity * 0.35 + plumeDensity * 1.35)
                    : Math.min(1.0, hazeDensity);
                if (beam.spot) {
                    const target = Math.min(1, combined) * smoke;
                    const cur = beam.startSpotMedium == null ? target : beam.startSpotMedium;
                    beam.spot._mediumDensity = cur + (target - cur) * 0.06;
                }
                if (beam.laserBeam) {
                    const target = (beam.canopyBeam ? Math.min(2.2, combined) : Math.min(1, combined)) * smoke;
                    const cur = beam.startLaserMedium == null ? target : beam.startLaserMedium;
                    beam.laserBeam.mediumDensity = cur + (target - cur) * 0.08;
                }
            }
        }
    }

    /**
     * Aim the lead projector, and the follower when both fire. Pure pose maths (no
     * materials, no scene), so it can be measured on the real geometry.
     */
    _poseLaserSheet(time) {
        if (!this.laserSheetSource) return;
        // The laser speed slider scales the sweep, capped: above ~1.4 the crossing of the
        // two planes outruns the eye, and a legacy phase sets 2.0.
        const speed = Math.min(1.4, Math.max(0.2, (this.laserSpeed || 1.0) * (this.laserSheetSpeed || 1)));
        const gashouderSheet = Boolean(this.gashouderLighting?.laserSheetPositions);
        const phaseRate = (gashouderSheet ? 0.08 : 0.32) * Math.sqrt(speed);
        const lastTime = this._laserSheetLastPoseTime;
        if (!Number.isFinite(this._laserSheetScanTime) || !Number.isFinite(lastTime) || time < lastTime) {
            this._laserSheetScanTime = time * phaseRate;
        } else {
            const dt = Math.min(0.1, Math.max(0, time - lastTime));
            this._laserSheetScanTime += dt * phaseRate;
        }
        this._laserSheetLastPoseTime = time;
        const scanTime = this._laserSheetScanTime;
        const sweep = t => Math.sin(t + 0.24 * Math.sin(t * 0.37));
        const primaryPhase = sweep(scanTime);
        const crossPhase = gashouderSheet ? sweep(scanTime * 0.73 + 1.1)
            : 0.32 * Math.sin(scanTime * 1.71 + 1.1) + 0.12 * Math.sin(scanTime * 0.63);
        const lateral = this.laserSheetMotion === 'lateral';
        const pitchPhase = lateral ? crossPhase : primaryPhase;
        const yawPhase = lateral ? primaryPhase : crossPhase;
        this.laserSheetSource.rotation.x = this._laserSheetBasePitch + pitchPhase * this._laserSheetPitchRange;
        this.laserSheetSource.rotation.y = this._laserSheetBaseYaw + yawPhase * this._laserSheetYawRange;

        // The second projector mirrors the first across the room and trails it in phase,
        // so the two planes scissor and cross instead of moving as one.
        const follower = this._laserSheetFollower;
        if (follower) {
            const trail = sweep(scanTime + (this._laserSheetTrail || 0.5));
            const trailPitch = lateral ? crossPhase : trail;
            follower.mount.housing.rotation.x = this._laserSheetBasePitch + trailPitch * this._laserSheetPitchRange;
            follower.mount.housing.rotation.y = -(this._laserSheetBaseYaw + yawPhase * this._laserSheetYawRange);
        }
    }

    /** The colour every show laser emits now: the locked look colour, else the diode in rotation. */
    _laserColor() {
        if (this.colorLockActive && this.currentSpotColor) return this.currentSpotColor;
        const palette = this.cachedLaserColors || this.cachedColors;
        if (this.currentColorIndex === 0) return palette.red;
        if (this.currentColorIndex === 1) return palette.green;
        return palette.blue;
    }

    /** The primary colour of the stage-mounted laser canopy. */
    _laserCanopyColor() {
        if (this.colorLockActive && this.currentSpotColor) return this.currentSpotColor;
        const idx = this.laserCanopyColorIndex ?? -1;
        if (idx >= 0 && this.spotColorList?.[idx]) return this.spotColorList[idx];
        return typeof this._laserColor === 'function' ? this._laserColor() : this.currentSpotColor;
    }

    /** Secondary colour for alternating stage banks (1 & 3): distinct harmony in -2 or multi-colour show cues. */
    _laserCanopySecondaryColor() {
        if (this.colorLockActive && this.currentSpotColor) return this.currentSpotColor;
        const idx = this.laserCanopyColorIndex ?? -1;
        if (idx >= 0 && this.spotColorList?.[idx]) return this.spotColorList[idx];
        const primary = this._laserCanopyColor();
        const showHarmony = idx === -1 && this.showDirector?.isDriving?.() &&
            this.showDirector.looks?.[this.showDirector._cue?.look]?.canopyHarmony;
        if (idx === -2 || showHarmony) {
            const alt = this.ledShowColor || this.currentSpotColor;
            if (alt && primary && (Math.abs(alt.r - primary.r) + Math.abs(alt.g - primary.g) + Math.abs(alt.b - primary.b) > 0.14)) {
                return alt;
            }
            const palette = this.cachedLaserColors || this.cachedColors;
            if (palette) {
                const nextIdx = ((this.currentColorIndex || 0) + 1) % 3;
                return nextIdx === 0 ? palette.red : nextIdx === 1 ? palette.green : palette.blue;
            }
        }
        return primary;
    }

    /**
     * Viewer position and the angle one pixel subtends, for drawing laser lines no thinner than a few
     * pixels. Reuses one scratch object (no per-frame allocation); `cam` is null without a camera.
     */
    _laserView() {
        const view = this._laserViewScratch || (this._laserViewScratch = { cam: null, pixelAngle: 0.8 / 1080 });
        const cam = this.scene && this.scene.activeCamera;
        view.cam = cam ? (cam.globalPosition || cam.position) : null;
        const h = this.engine && typeof this.engine.getRenderHeight === 'function' ? this.engine.getRenderHeight() : 1080;
        view.pixelAngle = ((cam && cam.fov) || 0.8) / Math.min(2400, Math.max(600, h || 1080));
        return view;
    }

    /** Scanning laser sheet: continuous tilt sweep and slow smoke UV flow. */
    updateLaserSheet(ctx) {
        const { time, audio: audioData } = ctx;
        const speedMultiplierLaser = Math.min(1.4, Math.max(0.2, (this.laserSpeed || 1) * (this.laserSheetSpeed || 1)));
        const master = (this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity))) *
            (Number.isFinite(this.laserSheetBrightness) ? Math.min(this.photosensitiveSafeMode ? 1 : 3, Math.max(0, this.laserSheetBrightness)) : 1);

        // ANIMATE LASER SHEET (Hyperrealism)
        if (this.laserSheet && this.laserSheetActive) {
            // The material is optional on this mesh; hoist it once instead of guarding
            // in one place and dereferencing unguarded three lines later.
            const sheetMat = this.laserSheet.material;
            if (!sheetMat) return;

            // Compound, slightly asymmetric motion avoids the mechanical pendulum
            // look of a single sine while keeping the fan inside its calibrated aim.
            this._poseLaserSheet(time);
            // Animate smoke texture flowing OUTWARD from source (matching VRCLUB-UNITY's _NoiseScroll)
            if (sheetMat.opacityTexture) {
                sheetMat.opacityTexture.vOffset = -time * 0.06 * speedMultiplierLaser;
                sheetMat.opacityTexture.uOffset = 0.01 * time * speedMultiplierLaser +
                    0.045 * Math.sin(time * 0.19) + 0.015 * Math.sin(time * 0.47);
            }
            
            // Scanned sheets read through the haze: thin air shows a faint veil, a full haze a solid plane.
            // The projector's output is steady; the music only nudges it (a real fan is not a strobe).
            const smokeNow = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1);
            const haze = Math.min(1, Math.max(0.25, (this.fogIntensity == null ? 1 : this.fogIntensity) / 1.5)) *
                (0.2 + 0.8 * smokeNow);
            const plumeBoost = Number.isFinite(this._laserSheetSmokeBoost) ? this._laserSheetSmokeBoost : 1;
            const gain = this.paradisoRig?.laserSheetGain ?? 1;
            const level = Math.min(1, 0.75 * plumeBoost * (0.35 + 0.65 * haze) * gain) * master;
            sheetMat.alpha = Math.min(1, level);
            if (this.laserSheetHaze && this.laserSheetHaze.material) {
                const hazeMat = this.laserSheetHaze.material;
                hazeMat.alpha = Math.min(1, 0.58 * level);
                if (hazeMat.opacityTexture) {
                    hazeMat.opacityTexture.vOffset = -time * 0.025 * speedMultiplierLaser;
                    hazeMat.opacityTexture.uOffset = -0.008 * time * speedMultiplierLaser -
                        0.055 * Math.sin(time * 0.13) + 0.018 * Math.sin(time * 0.31 + 0.8);
                }
            }
            
            const sheetColor = this._laserColor();
            const output = master * Math.sqrt(gain);

            if (!this._laserSheetEmissiveBuf) this._laserSheetEmissiveBuf = new BABYLON.Color3(0, 0, 0);
            sheetColor.scaleToRef(output, this._laserSheetEmissiveBuf);
            sheetMat.emissiveColor = this._laserSheetEmissiveBuf;
            if (this.laserSheetHaze && this.laserSheetHaze.material) {
                if (!this._laserSheetHazeEmissiveBuf) this._laserSheetHazeEmissiveBuf = new BABYLON.Color3(0, 0, 0);
                sheetColor.scaleToRef(output, this._laserSheetHazeEmissiveBuf);
                this.laserSheetHaze.material.emissiveColor = this._laserSheetHazeEmissiveBuf;
            }
            if (this.laserAperture && this.laserAperture.material) {
                if (!this._laserSheetApertureEmissiveBuf) this._laserSheetApertureEmissiveBuf = new BABYLON.Color3(0, 0, 0);
                sheetColor.scaleToRef(master, this._laserSheetApertureEmissiveBuf);
                this.laserAperture.material.emissiveColor = this._laserSheetApertureEmissiveBuf;
            }
            const follower = this._laserSheetFollower;
            if (follower) {
                if (!this._laserSheetFollowerApertureEmissiveBuf) this._laserSheetFollowerApertureEmissiveBuf = new BABYLON.Color3(0, 0, 0);
                sheetColor.scaleToRef(master, this._laserSheetFollowerApertureEmissiveBuf);
                follower.mount.aperture.material.emissiveColor = this._laserSheetFollowerApertureEmissiveBuf;
            }
            if (this.laserLight) {
                this.laserLight.diffuse = sheetColor;
                const pulse = 0.75 + (audioData.average || 0) * 0.25 + (this.kickPulse || 0) * 0.35;
                this.laserLight.intensity = 2.0 * pulse * master;
            }
            
            this.laserSheet.isVisible = true;
            const secondaryHaze = !this.isInVRMode || this.graphicsTier !== 'balanced';
            if (this.laserSheetHaze) this.laserSheetHaze.isVisible = secondaryHaze;
            const fanB = this._laserSheetFanB;
            if (fanB) {
                fanB.sheet.isVisible = !!follower;
                fanB.haze.isVisible = !!follower && secondaryHaze;
            }
        } else if (this.laserSheet) {
            // Both projectors stay hung on the truss; only the beams and slits go dark.
            this.laserSheet.isVisible = false;
            if (this.laserSheetHaze) this.laserSheetHaze.isVisible = false;
            const fanB = this._laserSheetFanB;
            if (fanB) { fanB.sheet.isVisible = false; fanB.haze.isVisible = false; }
            if (this._laserApertureOff) {
                if (this.laserAperture && this.laserAperture.material) {
                    this.laserAperture.material.emissiveColor = this._laserApertureOff;
                }
                const follower = this._laserSheetFollower;
                if (follower) follower.mount.aperture.material.emissiveColor = this._laserApertureOff;
            }
            if (this.laserLight) this.laserLight.intensity = 0;
        }
    }

    /** Crowd avatars. */
    updateDancers(ctx) {
        const { time, audio: audioData } = ctx;
        if (typeof this._updateCrowdDance === 'function') this._updateCrowdDance(ctx.dt, audioData);
        if (this.npcAvatars && this.npcAvatars.length > 0) {
            this.updateDancingNPCs(time, audioData, ctx.dt);
        }
        if (typeof this._updateLocalPlayerBody === 'function') this._updateLocalPlayerBody(ctx.dt);
        if (typeof this._updateDJ === 'function') this._updateDJ(ctx.dt, audioData);
        if (typeof this._updateBouncer === 'function') this._updateBouncer(ctx.dt);
        if (typeof this._updateStreetPeopleActivity === 'function') this._updateStreetPeopleActivity();
        if (typeof this._updateMingler === 'function') this._updateMingler(ctx.dt);
    }

    /** Refresh preallocated mirror-fixture colour buffers after the source colour changes. */
    _refreshMirrorBallColorCache() {
        const source = this.mirrorBallSpotlightColor;
        const cache = this.mirrorBallCachedColors;
        const brightness = Number.isFinite(this.mirrorBallBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.mirrorBallBrightness))
            : 1;
        if (!source || !cache || (this.mirrorBallCachedColorSource === source &&
            this._mirrorCachedR === source.r && this._mirrorCachedG === source.g && this._mirrorCachedB === source.b &&
            this._mirrorCachedBrightness === brightness)) return;
        cache.housingGlow.set(0, 0, 0);
        source.scaleToRef(8 * brightness, cache.lensBright);
        source.scaleToRef(16 * brightness, cache.sourceVeryBright);
        cache.flareMedium.set((3 + source.r * 10) * brightness, (3 + source.g * 10) * brightness, (3 + source.b * 10) * brightness);
        this.mirrorBallCachedColorSource = source;
        this._mirrorCachedR = source.r;
        this._mirrorCachedG = source.g;
        this._mirrorCachedB = source.b;
        this._mirrorCachedBrightness = brightness;
    }

    /** Mirror ball: rotation, fixture glow, outgoing rays and reflection spots. */
    updateMirrorBall(ctx) {
        const { time, dtScale } = ctx;

        // === MIRROR BALL EFFECT ===
        if (this.mirrorBallActive) {
            const showDriving = !!(this.showDirector && this.showDirector.isDriving());
            if (this.mirrorBall && !this.vjManualMode && !showDriving && time - (this._mirrorColorSwitchTime || 0) > 3) {
                this._mirrorColorSwitchTime = time;
                this.mirrorBallColorIndex = (this.mirrorBallColorIndex + 1) % this.mirrorBallColors.length;
                this.mirrorBallSpotlightColor = this.mirrorBallColors[this.mirrorBallColorIndex];
            }
            // Mirror ball is now INDEPENDENT - doesn't disable other lights
            // All lights (spotlights, lasers, LED wall, strobes) can run simultaneously
            // VJ has full control to enable any combination
            
            // Enable all mirror ball spotlights and beams (stay dark on full blackout)
            const opticsLit = (this.masterIntensity ?? 1) > 0.001;
            if (this.mirrorBallSpotlights) {
                for (const light of this.mirrorBallSpotlights) {
                    if (light) light.setEnabled(opticsLit); // Only enable real lights (not nulls)
                }
            }
            if (this.mirrorBallBeams) {
                for (const beam of this.mirrorBallBeams) beam.mesh.setEnabled(opticsLit);
            }
            const color = this.mirrorBallSpotlightColor;
            // Palette fades can mutate the same Color3; identity alone leaves incident beams on the old hue.
            const colorChanged = this._mirrorAppliedColorSource !== color ||
                this._mirrorAppliedR !== color?.r || this._mirrorAppliedG !== color?.g || this._mirrorAppliedB !== color?.b;
            const master = Math.max(0, Math.min(1, this.masterIntensity ?? 1));
            const beamLevelChanged = this._mirrorAppliedBeamMaster !== master;
            const mirrorBrightness = Number.isFinite(this.mirrorBallBrightness)
                ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.mirrorBallBrightness))
                : 1;
            const brightnessChanged = this._mirrorAppliedBrightness !== mirrorBrightness;
            this._mirrorAppliedBrightness = mirrorBrightness;
            if (colorChanged) {
                this._mirrorAppliedColorSource = color;
                this._mirrorAppliedR = color.r;
                this._mirrorAppliedG = color.g;
                this._mirrorAppliedB = color.b;
                if (this.mirrorBallSpotlights) {
                    for (const light of this.mirrorBallSpotlights) {
                        if (light) light.diffuse.copyFrom(this.mirrorBallSpotlightColor);
                    }
                }
            }
            if ((colorChanged || beamLevelChanged || brightnessChanged) && this.mirrorBallBeams) {
                for (const beam of this.mirrorBallBeams) {
                    color.scaleToRef(master * mirrorBrightness, beam.material.emissiveColor);
                }
            }
            this._mirrorAppliedBeamMaster = master;
            if (this.mirrorBallHousings) {
                this._refreshMirrorBallColorCache();
                for (const housing of this.mirrorBallHousings) {
                    // Make all fixture components glow with current color (professional moving head)
                    housing.material.emissiveColor = this.mirrorBallCachedColors.housingGlow;
                    housing.lensMaterial.emissiveColor = opticsLit ? this.mirrorBallCachedColors.lensBright : this.cachedColors.black;
                    housing.sourceMaterial.emissiveColor = opticsLit ? this.mirrorBallCachedColors.sourceVeryBright : this.cachedColors.black;
                    housing.flareMaterial.emissiveColor = opticsLit ? this.mirrorBallCachedColors.flareMedium : this.cachedColors.black;
                    if (housing.flare) housing.flare.isVisible = opticsLit;
                }
            }
            
            // Rotate mirror ball faster so you can see it spinning (classic disco ball rotation)
            // Apply speed multiplier for VJ control
            if (this.mirrorBall) {
                const speedMultiplier = this.mirrorBallSpeed || 1.0;
                this.mirrorBallRotation -= 0.003 * speedMultiplier * dtScale;
                this._mirrorSuspensionPhase = (this._mirrorSuspensionPhase || 0) + dtScale * 0.012;
                const phase = this._mirrorSuspensionPhase;
                const wobbleX = Math.sin(phase * 1.37) * 0.018;
                const wobbleZ = Math.sin(phase * 0.91 + 1.1) * 0.022;
                this.mirrorBall.rotation.x = wobbleX;
                this.mirrorBall.rotation.y = this.mirrorBallRotation;
                this.mirrorBall.rotation.z = wobbleZ;
                if (this.mirrorBallCable) {
                    this.mirrorBallCable.rotation.x = wobbleX * 0.25;
                    this.mirrorBallCable.rotation.y = 0;
                    this.mirrorBallCable.rotation.z = wobbleZ * 0.25;
                }
                const ballMat = this.mirrorBall.material;
                if (ballMat && ballMat.emissiveColor && color) {
                    const master = this.masterIntensity ?? 1;
                    const m = master * mirrorBrightness * (0.28 + (this.kickPulse || 0) * 0.14);
                    ballMat.emissiveColor.set(
                        0.08 * master + color.r * m,
                        0.08 * master + color.g * m,
                        0.10 * master + color.b * m
                    );
                }
                if (this.mirrorTileBatch) {
                    const master = this.masterIntensity ?? 1;
                    this.mirrorTileBatch.mesh.setEnabled(true);
                    this.mirrorTileBatch.material.emissiveColor.set(
                        0.10 * master + color.r * master * mirrorBrightness * 0.22,
                        0.10 * master + color.g * master * mirrorBrightness * 0.22,
                        0.12 * master + color.b * master * mirrorBrightness * 0.22
                    );
                }
            }
            
            if (this.mirrorReflectionBatch) {
                this.mirrorReflectionBatch.spots.setEnabled(true);
                this.mirrorReflectionBatch.rays.setEnabled(this.mirrorBallRaysActive !== false);
                const hz = this.isInVRMode ? (this.tierSettings?.vrMirrorUpdateHz || 0) : 0;
                const black = (this.masterIntensity ?? 1) <= 0.001;
                const blackChanged = this._mirrorCadenceBlack !== black;
                this._mirrorCadenceBlack = black;
                this._mirrorReflectionClock = (this._mirrorReflectionClock || 0) + (ctx.dt || ctx.dtScale / 60 || 1 / 60);
                if (blackChanged || !this._mirrorReflectionReady || hz <= 0 || this._mirrorReflectionClock >= 1 / hz) {
                    const reflectionDt = this._mirrorReflectionClock;
                    if (hz > 0) this._mirrorReflectionClock %= 1 / hz;
                    else this._mirrorReflectionClock = 0;
                    this._updateMirrorReflectionBatch(reflectionDt);
                    this._mirrorReflectionReady = true;
                } else if (colorChanged) {
                    this._updateMirrorReflectionColors();
                }
            }
            this._mirrorWasActive = true;
        } else if (this._mirrorWasActive !== false) {
            this._mirrorWasActive = false;
            // Mirror ball inactive - disable all mirror ball elements once
            if (this.mirrorBall && this.mirrorBall.material && this.mirrorBall.material.emissiveColor) {
                this.mirrorBall.material.emissiveColor.set(0.12, 0.12, 0.14);
            }
            if (this.mirrorBallSpotlights) {
                for (const light of this.mirrorBallSpotlights) {
                    if (light) light.setEnabled(false); // Check for null (fake lights)
                }
            }
            if (this.mirrorBallBeams) {
                for (const beam of this.mirrorBallBeams) beam.mesh.setEnabled(false);
            }
            if (this.mirrorReflectionBatch) {
                this.mirrorReflectionBatch.spots.setEnabled(false);
                this.mirrorReflectionBatch.rays.setEnabled(false);
            }
            if (this.mirrorTileBatch) {
                this.mirrorTileBatch.mesh.setEnabled(true);
                this.mirrorTileBatch.material.emissiveColor.set(0.10, 0.10, 0.12);
            }
            this._mirrorReflectionReady = false;
            this._mirrorReflectionClock = 0;
            this._mirrorCadenceBlack = false;
            if (this.mirrorBallHousings) {
                // PERFORMANCE: Use cached black color instead of creating new Color3 objects
                this.mirrorBallHousings.forEach(housing => {
                    housing.material.emissiveColor = this.cachedColors.black;
                    housing.lensMaterial.emissiveColor = this.cachedColors.black;
                    if (housing.sourceMaterial) housing.sourceMaterial.emissiveColor = this.cachedColors.black;
                    if (housing.flareMaterial) housing.flareMaterial.emissiveColor = this.cachedColors.black;
                    if (housing.flare) housing.flare.isVisible = false;
                });
            }
        }
        if (!this.mirrorBallActive && this.mirrorBall) {
            const speedMultiplier = this.mirrorBallSpeed || 1.0;
            this.mirrorBallRotation = (this.mirrorBallRotation || 0) - 0.003 * speedMultiplier * dtScale;
            this._mirrorSuspensionPhase = (this._mirrorSuspensionPhase || 0) + dtScale * 0.012;
            const phase = this._mirrorSuspensionPhase;
            this.mirrorBall.rotation.x = Math.sin(phase * 1.37) * 0.018;
            this.mirrorBall.rotation.y = this.mirrorBallRotation;
            this.mirrorBall.rotation.z = Math.sin(phase * 0.91 + 1.1) * 0.022;
            if (this.mirrorBallCable) {
                this.mirrorBallCable.rotation.y = 0;
                this.mirrorBallCable.rotation.x = this.mirrorBall.rotation.x * 0.25;
                this.mirrorBallCable.rotation.z = this.mirrorBall.rotation.z * 0.25;
            }
        }
    }

}
window.VRClubAnimationCore = VRClubAnimationCore;
