'use strict';
const SPOT_FLASH_BASE_S = 0.040;
const SPOT_FLASH_MIN_S = 0.022;
const SPOT_FLASH_MIN_INTERVAL_S = 0.34;
const SPOT_FALLBACK_SLABS = [
    { top: 3, x0: -12.2, x1: -9.5, z0: -19, z1: -10.4 },
    { top: 1.42, x0: -2, x1: 2, z0: -19, z1: -18 },
    { top: 1.1, x0: 9.7, x1: 10.5, z0: -13.6, z1: -6.2 },
    { top: 0.5, x0: -3, x1: 3, z0: -20, z1: -16 }
];
class VRClubAnimationFixtures extends VRClubAnimationCore {
    updateLEDWallPass(ctx) {
        const { time, audio: audioData } = ctx;
        const rawHz = this.isInVRMode ? (this.tierSettings?.vrLedUpdateHz || 0) : 0;
        const hz = this.isInVRMode && this.venueId === 'gashouder'
            ? Math.min(36, rawHz || 36)
            : rawHz;
        const activeChanged = this._ledCadenceActive !== !!this.ledWallActive;
        const black = (this.masterIntensity ?? 1) <= 0.001;
        const blackChanged = this._ledCadenceBlack !== black;
        this._ledCadenceActive = !!this.ledWallActive;
        this._ledCadenceBlack = black;
        this._ledCadenceClock = (this._ledCadenceClock || 0) + (ctx.dt || ctx.dtScale / 60 || 1 / 60);
        if (!activeChanged && !blackChanged && this._ledCadenceReady && hz > 0 && this._ledCadenceClock < 1 / hz) return;
        if (hz > 0) this._ledCadenceClock %= 1 / hz;
        else this._ledCadenceClock = 0;
        this._ledCadenceReady = true;
        this._ledWallGeneration = (this._ledWallGeneration || 0) + 1;

        // Update LED wall animations
        // CRITICAL FIX: Handle both modular and legacy systems
        if (this.useModularSystems && this.systems.ledWall) {
            this._ledFlushedBlack = false;
            this.systems.ledWall.setActive(this.ledWallActive);
            this.systems.ledWall.update(time, audioData);
        } else if (this.ledWallActive) {
            this._ledFlushedBlack = false;
            // Legacy update method; final brightness is applied in _applyLedLevel().
            this.updateLEDWall(time, audioData);
        } else if (this.ledPanels && this.ledPanels.length > 0 && !this.ledWallActive) {
            this._ledFade = 0;
            this._ledFadeT = undefined;
            if (this._ledFlushedBlack && !activeChanged) return;
            // LED Wall is OFF — drive every panel to true black, not just paused.
            // Written through each panel's own buffer rather than a shared cached
            // black, so a pattern that mutates emissiveColor in place on a later
            // frame cannot poison the one object the whole wall depends on.
            for (let i = 0; i < this.ledPanels.length; i++) {
                const panel = this.ledPanels[i];
                const c = panel.colorBuffer;
                c.r = 0; c.g = 0; c.b = 0;
                panel.material.emissiveColor = c;
            }
            this._ledFlushedBlack = true;
        }
        this._flushLedWall();
    }

    /** Copy each panel's colour into its own texel; the wall remains a single draw. */
    _flushLedWall() {
        const wall = this._ledWall;
        if (!wall || !this.ledPanels) return;
        const data = wall.buffer;
        const panels = this.ledPanels;
        let dirty = !wall.uploadedOnce;
        for (let i = 0; i < panels.length; i++) {
            const panel = panels[i];
            const c = panel.material.emissiveColor;
            const o = (panel.row * wall.cols + panel.col) * 4;
            if (wall.useFloat) {
                const r = Math.fround(c.r), g = Math.fround(c.g), b = Math.fround(c.b);
                if (!dirty && (data[o] !== r || data[o + 1] !== g || data[o + 2] !== b || data[o + 3] !== 1)) dirty = true;
                data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 1;
            } else {
                const r = Math.min(255, Math.max(0, c.r * 255)) | 0;
                const g = Math.min(255, Math.max(0, c.g * 255)) | 0;
                const b = Math.min(255, Math.max(0, c.b * 255)) | 0;
                if (!dirty && (data[o] !== r || data[o + 1] !== g || data[o + 2] !== b || data[o + 3] !== 255)) dirty = true;
                data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
            }
        }
        if (dirty) {
            wall.uploadedOnce = true;
            wall.texture.update(data);
        }
    }

    /** Perimeter dance-floor LED strip, coloured per lighting phase. */
    updateDanceFloorLEDs(ctx) {
        const { time, audio: audioData } = ctx;

        // === IMMERSIVE DANCE FLOOR EDGE LED ANIMATION ===
        // Creates a "breathing" floor that responds to the music and phase
        if (this.danceFloorLEDs && this.danceFloorLEDs.length > 0) {
            const master = Math.max(0, Math.min(1, this.masterIntensity ?? 1));
            // getAudioData() already returns 0..1 (see the /255 in its band sums).
            // Dividing again yielded <=0.004, which pinned every audio-driven term to
            // its floor - the perimeter strip was completely non-reactive, and was
            // BRIGHTER with no audio than with it because the fallback is 0.5.
            const bassLevel = audioData ? audioData.bass : 0.5;
            const midLevel = audioData ? audioData.mid : 0.5;
            const phase = this.lightingPhase;
            
            this.danceFloorLEDs.forEach((led, i) => {
                let r, g, b, intensity;
                
                // Phase-specific floor colors for immersion
                if (this.showDirector && this.showDirector.isDriving() && this.currentSpotColor) {
                    r = this.currentSpotColor.r;
                    g = this.currentSpotColor.g;
                    b = this.currentSpotColor.b;
                    intensity = 0.3 + bassLevel * 0.2;
                } else if (phase === 'darkness') {
                    // Minimal glow during blackout - just enough to see
                    r = 0.1; g = 0.1; b = 0.2;
                    intensity = 0.2 + Math.sin(time * 0.5) * 0.1;
                } else if (phase === 'strobe_attack' && !this.photosensitiveSafeMode) {
                    // The strobe bank owns abrupt flashes; the floor is a slow accompaniment.
                    r = g = b = 1;
                    intensity = 0.3 + 0.2 * Math.sin(time * 1.2);
                } else if (phase === 'euphoria') {
                    // Warm golden pulse
                    const warmPhase = time * 1.2 + i * 0.5;
                    r = 1.0;
                    g = 0.7 + Math.sin(warmPhase) * 0.2;
                    b = 0.3;
                    intensity = 0.7 + bassLevel * 0.3;
                } else if (phase === 'laser_tunnel') {
                    // Match laser colors (cycling RGB)
                    const laserPhase = time * 0.5;
                    r = Math.sin(laserPhase) * 0.5 + 0.5;
                    g = Math.sin(laserPhase + 2.1) * 0.5 + 0.5;
                    b = Math.sin(laserPhase + 4.2) * 0.5 + 0.5;
                    intensity = 0.5 + midLevel * 0.5;
                } else if (phase === 'breakdown') {
                    // Soft purple/pink for romantic moment
                    r = 0.8; g = 0.3; b = 0.9;
                    intensity = 0.4 + Math.sin(time * 0.4) * 0.2;
                } else {
                    // Default: Color cycling with phase offset
                    const colorPhase = time * 0.8 + i * Math.PI / 2;
                    r = Math.sin(colorPhase) * 0.5 + 0.5;
                    g = Math.sin(colorPhase + Math.PI * 2 / 3) * 0.5 + 0.5;
                    b = Math.sin(colorPhase + Math.PI * 4 / 3) * 0.5 + 0.5;
                    intensity = 0.5 + bassLevel * 0.5;
                }
                
                intensity *= master;
                led.material.emissiveColor.set(r * intensity, g * intensity, b * intensity);
            });
        }
    }

    /**
     * Ceiling laser projectors. Every beam is aimed, clipped against the room's interior faces and written
     * into the shared ribbon batch (see _createLaserBeamBatch), without a separate surface-hit dot.
     *
     * The look follows how a show beam is actually seen in haze:
     *  - it is only visible through scatter, so its brightness follows the haze, never the fog colour;
     *  - haze scatters forward (Henyey-Greenstein, g 0.45): a beam running toward the viewer glows several
     *    times brighter than one seen side-on, and one running away is fainter;
     *  - the ribbon is never narrower than a few pixels, and its brightness is divided by that widening,
     *    so a distant beam stays a fine line instead of aliasing into dashes or swelling into a bar;
     *  - it diverges ~1.5 mrad and loses a little power to scatter along its length (Beer-Lambert);
     *  - it ends on whatever face it reaches.
     */
    updateLasers(ctx) {
        const { time, dtScale } = ctx;
        const dt = Number.isFinite(ctx.dt) ? ctx.dt : dtScale / 60;
        const master = (this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity))) *
            (Number.isFinite(this.laserBrightness) ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.laserBrightness)) : 1);

        // ALWAYS SYNCHRONIZED MODE - no random mode
        this.lightingMode = 'synchronized';

        // LASER COLOR SWITCHING: Only change automatically in AUTOMATED mode
        // In MANUAL mode: colors only change via VJ control button.
        // The 8-12 s threshold is drawn ONCE per interval. Re-drawing it every frame
        // meant ~240 samples raced the elapsed time inside the window, so the switch
        // collapsed to ~8.02 s with essentially zero variance - the randomness was
        // entirely illusory.
        if (this._laserColorInterval === undefined) this._laserColorInterval = 8 + Math.random() * 4;
        const showDriving = !!(this.showDirector && this.showDirector.isDriving());
        if (!this.vjManualMode && !showDriving && !this.vjDirector?.remoteDriven &&
            time - this.colorSwitchTime > this._laserColorInterval) {
            this.currentColorIndex = (this.currentColorIndex + 1) % 3; // RGB cycle
            this.colorSwitchTime = time;
            this._laserColorInterval = 8 + Math.random() * 4;
        }

        const batch = this.laserBeamBatch;
        const coreBatch = this.laserCoreBatch;
        if (!this.lasers || !batch) return;
        if (batch.gpu?.error) this._restoreLaserBeamCPU(batch, batch.gpu.error);
        if (coreBatch?.gpu?.error) this._restoreLaserBeamCPU(coreBatch, coreBatch.gpu.error);
        const color = this._laserColor();
        let coreColor = null;
        if (coreBatch && color) {
            coreColor = this._laserCoreColorBuf || (this._laserCoreColorBuf = new BABYLON.Color3(1, 1, 1));
            coreColor.set(0.68 + 0.32 * color.r, 0.68 + 0.32 * color.g, 0.68 + 0.32 * color.b);
        }

        if (!this.lasersActive || master <= 0.001) {
            this._laserGeometryReady = false;
            if (batch.mesh.isEnabled()) batch.mesh.setEnabled(false);
            if (coreBatch?.mesh?.isEnabled()) coreBatch.mesh.setEnabled(false);
            if (this._laserFlares) {
                for (const flare of this._laserFlares) {
                    if (flare.isEnabled()) flare.setEnabled(false);
                }
            }
            for (const laser of this.lasers) {
                if (laser.emitterMat) laser.emitterMat.emissiveColor = this.cachedColors.black;
            }
            return;
        }

        const view = this._laserView();
        const camPos = view.cam;
        const pixelAngle = view.pixelAngle;
        // The ambient hazer always holds a thin haze; the machines thicken it. With smoke off the air is clear.
        const smokeNow = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1);
        const haze = Math.min(1, Math.max(0.25, (this.fogIntensity == null ? 1 : this.fogIntensity) / 1.5)) *
            (0.2 + 0.8 * smokeNow);
        const kick = this.kickPulse || 0;
        const scatter = 0.35 + 0.65 * haze;
        const venueLaserGain = this.gashouderLighting ? 1.3 : 1;
        const base = 0.6 * scatter * venueLaserGain * master * (1 + kick * 0.5) * (this.isInVRMode ? 1.15 : 1);
        const coreBase = 0.56 * base;

        const angularSpeed = this.laserSpeed || 1.0;
        for (const laser of this.lasers) {
            laser.rotation += 0.225 * angularSpeed * dt;
            laser.tiltPhase += 0.3 * angularSpeed * dt;
        }

        // Balanced headset tiers update the dynamic ribbon less often than the display.
        // Rotation still advances from elapsed seconds every frame; only the CPU intersections
        // and two buffer uploads are throttled. Ultra keeps native headset cadence.
        const updateHz = this.isInVRMode ? (this.tierSettings.vrLaserUpdateHz || 0) : 0;
        if (updateHz > 0 && this._laserGeometryReady) {
            this._laserGeometryClock = (this._laserGeometryClock || 0) + dt;
            if (this._laserGeometryClock < 1 / updateHz) {
                batch.material.emissiveColor.copyFrom(color);
                if (coreBatch && coreColor) coreBatch.material.emissiveColor.copyFrom(coreColor);
                if (this._laserFlareMat && color) {
                    const fBuf = this._laserFlareColorBuf || (this._laserFlareColorBuf = new BABYLON.Color3());
                    const fGain = Math.min(this.photosensitiveSafeMode ? 0.72 : 1.3, (0.68 + kick * 0.32) * master);
                    fBuf.set((0.36 + 0.64 * color.r) * fGain, (0.36 + 0.64 * color.g) * fGain, (0.36 + 0.64 * color.b) * fGain);
                    this._laserFlareMat.emissiveColor.copyFrom(fBuf);
                }
                for (const laser of this.lasers) {
                    if (laser.emitterMat) {
                        if (!laser._emitterEmissiveBuf) laser._emitterEmissiveBuf = new BABYLON.Color3(0, 0, 0);
                        color.scaleToRef(3 * master, laser._emitterEmissiveBuf);
                        laser.emitterMat.emissiveColor = laser._emitterEmissiveBuf;
                    }
                }
                return;
            }
            this._laserGeometryClock %= 1 / updateHz;
        } else {
            this._laserGeometryClock = 0;
        }

        const dir = this.vecPool.laserDir;
        const hit = batch.hit;
        let slot = 0;
        for (let i = 0; i < this.lasers.length; i++) {
            const laser = this.lasers[i];
            // The projector hardware and its parent truss are frozen at construction;
            // createLasers() already measured this world position once.
            const o = laser.originPos;

            for (const beam of laser.beams) {
                this._aimLaserBeam(laser, beam, i, dir);
                beam._airDirX = dir.x;
                beam._airDirY = dir.y;
                beam._airDirZ = dir.z;
                this._intersectRoomInterior(o.x, o.y, o.z, dir.x, dir.y, dir.z, hit);
                beam.length = hit.t;
                const index = Number.isInteger(beam.slot) ? beam.slot : slot;
                const medium = beam.mediumDensity || 0;
                this._writeLaserBeamQuad(batch, index, o, dir, hit, camPos, pixelAngle, base, medium);
                if (coreBatch) {
                    this._writeLaserBeamQuad(coreBatch, index, o, dir, hit, camPos, pixelAngle * 0.42, coreBase, medium * 0.65);
                }
                slot++;
            }

            if (this._laserFlares?.[i] && !this._laserFlares[i].isEnabled()) {
                this._laserFlares[i].setEnabled(true);
            }
            if (laser.emitterMat) {
                if (!laser._emitterEmissiveBuf) laser._emitterEmissiveBuf = new BABYLON.Color3(0, 0, 0);
                color.scaleToRef(3 * master, laser._emitterEmissiveBuf);
                laser.emitterMat.emissiveColor = laser._emitterEmissiveBuf;
            }
        }

        if (batch.gpu) {
            batch.gpu.base = base;
            batch.gpu.pixelAngle = pixelAngle;
            batch.mesh.thinInstanceBufferUpdated('gashouderLaserOrigin');
            batch.mesh.thinInstanceBufferUpdated('gashouderLaserDirection');
        } else {
            batch.mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, batch.positions);
            batch.mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, batch.colors);
        }
        batch.material.emissiveColor.copyFrom(color);

        if (coreBatch && coreColor) {
            if (coreBatch.gpu) {
                coreBatch.gpu.base = coreBase;
                coreBatch.gpu.pixelAngle = pixelAngle * 0.42;
                coreBatch.mesh.thinInstanceBufferUpdated('gashouderLaserOrigin');
                coreBatch.mesh.thinInstanceBufferUpdated('gashouderLaserDirection');
            } else {
                coreBatch.mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, coreBatch.positions);
                coreBatch.mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, coreBatch.colors);
            }
            coreBatch.material.emissiveColor.copyFrom(coreColor);
            if (!coreBatch.mesh.isEnabled()) coreBatch.mesh.setEnabled(true);
        }

        if (this._laserFlareMat && color) {
            const fBuf = this._laserFlareColorBuf || (this._laserFlareColorBuf = new BABYLON.Color3());
            const fGain = Math.min(this.photosensitiveSafeMode ? 0.72 : 1.3, (0.68 + kick * 0.32) * master);
            fBuf.set((0.36 + 0.64 * color.r) * fGain, (0.36 + 0.64 * color.g) * fGain, (0.36 + 0.64 * color.b) * fGain);
            this._laserFlareMat.emissiveColor.copyFrom(fBuf);
        }

        this._laserGeometryReady = true;
        if (!batch.mesh.isEnabled()) batch.mesh.setEnabled(true);
    }

    /**
     * Stage-mounted totem laser banks firing shallow crisscrossing multi-beam fans
     * + white-hot core ribbons + dynamic aperture starbursts overhead across the crowd.
     *
     * Six authored architectural patterns (0..5), clocked to the room's beat grid with
     * smooth exponential pose easing so pattern switches morph organically through haze:
     *   0 CATHEDRAL LATTICE  interlaced counter-sweeping diamond ceiling vault
     *   1 SILK WAVE          travelling sinusoidal ribbon undulating across all banks
     *   2 LOTUS CROWN        8-bar radial blossom opening from gothic spires to a 150° crown
     *   3 VORTEX TUNNEL      counter-rotating twisted cylinder around the arena axis
     *   4 PRISM CASCADE      staggered bank-by-bank musical fan swell on the beat grid
     *   5 AURORA VEIL        ultra-wide sculpted gossamer ceiling with micro-ripples
     */
    updateLaserCanopy(ctx) {
        const master = (this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity))) *
            (Number.isFinite(this.laserBrightness) ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.laserBrightness)) : 1);
        const stageHw = this._laserCanopyStageHardware;
        if (!this.laserCanopyActive || master <= 0.001) {
            if (stageHw?.emitterMat) stageHw.emitterMat.emissiveColor.set(0, 0, 0);
            const existing = this._laserCanopy;
            if (existing) {
                if (existing.batch.mesh.isEnabled()) existing.batch.mesh.setEnabled(false);
                if (existing.altBatch?.mesh?.isEnabled()) existing.altBatch.mesh.setEnabled(false);
                if (existing.coreBatch.mesh.isEnabled()) existing.coreBatch.mesh.setEnabled(false);
                if (existing.veil?.mesh?.isEnabled()) existing.veil.mesh.setEnabled(false);
                if (existing.altVeil?.mesh?.isEnabled()) existing.altVeil.mesh.setEnabled(false);
                for (const flare of existing.flares) {
                    if (flare.isEnabled()) flare.setEnabled(false);
                }
            }
            return;
        }
        if (typeof this._createLaserCanopy !== 'function') return;
        const canopy = this._createLaserCanopy();
        for (const b of [canopy.batch, canopy.altBatch, canopy.coreBatch]) {
            if (b?.gpu?.error) this._restoreLaserBeamCPU(b, b.gpu.error);
        }

        const baseColor = typeof this._laserCanopyColor === 'function' ? this._laserCanopyColor() : null;
        const altColor = typeof this._laserCanopySecondaryColor === 'function' ? this._laserCanopySecondaryColor() : baseColor;
        if (baseColor) {
            canopy.haloColor.copyFrom(baseColor);
            canopy.flareColor.set(0.38 + 0.62 * baseColor.r, 0.38 + 0.62 * baseColor.g, 0.38 + 0.62 * baseColor.b);
        }
        if (altColor) {
            canopy.altHaloColor.copyFrom(altColor);
            canopy.altFlareColor.set(0.38 + 0.62 * altColor.r, 0.38 + 0.62 * altColor.g, 0.38 + 0.62 * altColor.b);
        }
        if (baseColor && altColor) {
            const mr = (baseColor.r + altColor.r) * 0.5;
            const mg = (baseColor.g + altColor.g) * 0.5;
            const mb = (baseColor.b + altColor.b) * 0.5;
            canopy.coreColor.set(0.70 + 0.30 * mr, 0.70 + 0.30 * mg, 0.70 + 0.30 * mb);
        }

        const dt = ctx.dt ?? (ctx.dtScale || 1) / 60;
        const speed = Math.min(1.6, Math.max(0.2, this.laserSpeed || 1));
        canopy.clock += dt * speed;
        canopy.smokeClock = (canopy.smokeClock || 0) + dt * (0.68 + 0.32 * speed);
        const timeSec = Number.isFinite(ctx.time) ? ctx.time : canopy.clock;
        const beat = typeof this.spotRigBeat === 'function' ? this.spotRigBeat(timeSec) : canopy.clock * 2;

        // Resolve pattern: manual choice (0..5) wins; -1 follows ShowDirector look's canopyMode or cycles gracefully every 8 bars.
        const manualPat = this.laserCanopyPattern ?? -1;
        const showLook = this.showDirector?.isDriving?.() ? this.showDirector.looks?.[this.showDirector._cue?.look] : null;
        const pattern = manualPat >= 0 && manualPat <= 5
            ? manualPat
            : Number.isInteger(showLook?.canopyMode)
                ? showLook.canopyMode
                : Math.floor(((beat / 32) % 6 + 6) % 6);
        canopy.activePattern = pattern;

        const view = this._laserView();
        const camPos = view.cam;
        const pixelAngle = view.pixelAngle;
        const smokeNow = Number.isFinite(this._smokeLevel)
            ? Math.max(0, Math.min(1, this._smokeLevel))
            : (this.smokeActive === false ? 0 : 1);
        const immersion = Number.isFinite(this._smokeImmersion)
            ? Math.max(0, Math.min(1, this._smokeImmersion))
            : 0;
        const fogSetting = Math.min(1.38, Math.max(0.28, (this.fogIntensity == null ? 1 : this.fogIntensity) / 1.35));
        const haze = fogSetting * smokeNow;
        const kick = this.photosensitiveSafeMode ? 0 : (this.kickPulse || 0);
        // Coherent beams require airborne aerosol to scatter: faint (~14%) trace when smoke is off,
        // surging with club haze and fog-machine immersion bursts.
        const scatter = 0.14 + 0.90 * Math.min(1.22, haze + immersion * 0.30);
        const coreScatter = 0.24 + 0.78 * Math.min(1.16, haze + immersion * 0.22);
        const haloBase = 0.92 * scatter * master * (1 + kick * 0.32) * (this.isInVRMode ? 1.12 : 1);
        const coreBase = 0.64 * coreScatter * master * (1 + kick * 0.26) * (this.isInVRMode ? 1.08 : 1);

        const dir = this.vecPool.laserDir;
        const hit = canopy.batch.hit;
        const phase = canopy.clock;
        const gashouder = Boolean(this.gashouderLighting);
        const minPitch = gashouder ? -0.012 : -0.018; // strictly overhead across the whole dancefloor
        const poseEase = 1 - Math.exp(-dt * 4.5);

        const bankFlareLevels = this._canopyFlareScratch || (this._canopyFlareScratch = new Float32Array(8));

        for (let bi = 0; bi < canopy.banks.length; bi++) {
            const bank = canopy.banks[bi];
            const o = bank.originPos;
            const nx = bank.normX; // -1 .. +1 across stage
            const count = bank.beams.length;
            let bankEnergySum = 0;

            for (let k = 0; k < count; k++) {
                const beam = bank.beams[k];
                const u = count > 1 ? (k / (count - 1)) * 2 - 1 : 0; // -1 .. +1 across fan
                let targetYaw = 0;
                let targetPitch = gashouder ? 0.048 : 0.038;
                let targetGain = 1.0;

                if (pattern === 0) {
                    // 0: CATHEDRAL LATTICE — counter-sweeping gothic diamond vault
                    const altSign = bank.isAlt ? -1 : 1;
                    const pan = -nx * 0.28 + Math.sin(beat * Math.PI / 16 + bi * 0.85) * 0.12 * altSign;
                    const spread = 0.68 + 0.14 * Math.sin(beat * Math.PI / 12 + altSign * 0.8);
                    targetYaw = pan + u * spread;
                    const arch = (1 - u * u) * 0.065;
                    targetPitch = (gashouder ? 0.025 : 0.018) + arch +
                        0.028 * Math.cos(beat * Math.PI / 8 + bi * 0.9 + u * 1.4);
                    targetGain = 0.82 + 0.26 * (1 - 0.35 * Math.abs(u));
                } else if (pattern === 1) {
                    // 1: SILK WAVE — continuous liquid ribbon undulating across stage & fan rays
                    const spatialX = nx * 1.4 + u * 0.95;
                    const wave1 = Math.sin(beat * Math.PI / 4 - spatialX * 1.65);
                    const wave2 = Math.cos(beat * Math.PI / 8 + spatialX * 0.9);
                    targetYaw = -nx * 0.18 + u * 0.62 + wave2 * 0.075;
                    targetPitch = (gashouder ? 0.058 : 0.046) + wave1 * 0.052 + wave2 * 0.022;
                    targetGain = 0.72 + 0.38 * (0.5 + 0.5 * wave1);
                } else if (pattern === 2) {
                    // 2: LOTUS CROWN — 8-bar blossom opening from tight vertical spires into a 150° cathedral crown
                    const barCycle = ((beat % 32) + 32) % 32;
                    const open = 0.5 - 0.5 * Math.cos(barCycle * Math.PI / 16); // smooth 0 -> 1 -> 0 over 8 bars
                    const spread = 0.09 + 0.78 * open;
                    const pan = -nx * (0.34 - 0.14 * open);
                    targetYaw = pan + u * spread;
                    const spireLift = (1 - open) * (0.14 - 0.04 * Math.abs(u));
                    const petalCurve = open * (0.048 * Math.cos(u * Math.PI * 0.85) + 0.022);
                    targetPitch = (gashouder ? 0.022 : 0.015) + spireLift + petalCurve;
                    targetGain = 0.78 + 0.32 * (1 - 0.45 * Math.abs(u) * (1 - open));
                } else if (pattern === 3) {
                    // 3: VORTEX TUNNEL — 3D twisted hyperboloid tunnel enveloping the arena axis
                    const ringTheta = u * Math.PI * 0.88 + phase * (bank.isAlt ? -0.52 : 0.52) + bi * 0.62;
                    const radiusYaw = 0.46 + 0.14 * Math.sin(beat * Math.PI / 8 + bi);
                    const radiusPitch = 0.068 + 0.018 * Math.cos(beat * Math.PI / 8);
                    // Aim every bank toward the central arena spine (0, ~4.8m, +6m) so the rings interlock into one tunnel
                    const spineYaw = Math.atan2(-o.x, 26);
                    targetYaw = spineYaw + Math.sin(ringTheta) * radiusYaw;
                    targetPitch = (gashouder ? 0.068 : 0.055) + Math.cos(ringTheta) * radiusPitch;
                    targetGain = 0.76 + 0.34 * (0.5 + 0.5 * Math.cos(ringTheta));
                } else if (pattern === 4) {
                    // 4: PRISM CASCADE — musical harp sweep travelling bank-by-bank and ray-by-ray on the beat grid
                    const chasePhase = ((beat * 0.5 - bi * 0.42 - (u + 1) * 0.32) % 2.5 + 2.5) % 2.5;
                    const swell = Math.exp(-Math.pow((chasePhase - 0.65) / 0.52, 2));
                    targetYaw = -nx * 0.22 + u * (0.54 + 0.24 * swell);
                    targetPitch = (gashouder ? 0.026 : 0.020) + 0.085 * swell + 0.018 * (1 - u * u);
                    targetGain = 0.34 + 0.86 * swell;
                } else {
                    // 5: AURORA VEIL — ultra-wide gossamer sky canopy with delicate interference ripples
                    const shimmer = Math.sin(phase * 0.85 + k * 0.72 + bi * 1.3);
                    const slowDrift = Math.sin(phase * 0.28 + nx * 1.5);
                    targetYaw = -nx * 0.12 + u * 0.84 + shimmer * 0.028;
                    targetPitch = (gashouder ? 0.036 : 0.028) + 0.024 * slowDrift + 0.018 * shimmer + 0.015 * (1 - u * u);
                    targetGain = 0.64 + 0.38 * (0.5 + 0.5 * Math.cos(k * 0.9 - phase * 1.1 + bi));
                }

                // A venue with galleries raises the whole fan so beams pass over the audience on them.
                targetPitch = Math.max(minPitch, targetPitch) + (this.paradisoRig?.canopyPitch || 0);

                if (beam._yaw === null) {
                    beam._yaw = targetYaw;
                    beam._pitch = targetPitch;
                    beam._gain = targetGain;
                } else {
                    beam._yaw += (targetYaw - beam._yaw) * poseEase;
                    beam._pitch += (targetPitch - beam._pitch) * poseEase;
                    beam._gain += (targetGain - beam._gain) * poseEase;
                }

                const cosP = Math.cos(beam._pitch);
                dir.set(Math.sin(beam._yaw) * cosP, Math.sin(beam._pitch), Math.cos(beam._yaw) * cosP).normalize();

                beam._airDirX = dir.x;
                beam._airDirY = dir.y;
                beam._airDirZ = dir.z;
                this._intersectRoomInterior(o.x, o.y, o.z, dir.x, dir.y, dir.z, hit);
                beam.length = hit.t;

                const medium = beam.mediumDensity == null ? 0.22 * smokeNow : beam.mediumDensity;
                const g = beam._gain;
                bankEnergySum += g;
                const targetBatch = beam.isAlt ? canopy.altBatch : canopy.batch;
                this._writeCanopyBeamQuad(targetBatch, beam.slot, o, dir, hit, camPos, pixelAngle,
                    haloBase * g, medium, canopy.smokeClock, smokeNow, false);
                this._writeCanopyBeamQuad(canopy.coreBatch, beam.coreSlot, o, dir, hit, camPos, pixelAngle * 0.40,
                    coreBase * g, medium * 0.65, canopy.smokeClock, smokeNow, true);
            }

            bankFlareLevels[bi] = count > 0 ? bankEnergySum / count : 1;
            const flare = canopy.flares[bi];
            if (flare && !flare.isEnabled()) flare.setEnabled(true);
        }

        const apertureScale = smokeNow * (0.65 + 0.55 * fogSetting + 0.38 * immersion);
        for (const [b, level, angleScale, tint] of [
            [canopy.batch, haloBase, pixelAngle, canopy.haloColor],
            [canopy.altBatch, haloBase, pixelAngle, canopy.altHaloColor],
            [canopy.coreBatch, coreBase, pixelAngle * 0.40, canopy.coreColor]
        ]) {
            if (!b) continue;
            if (b.gpu) {
                b.gpu.base = level;
                b.gpu.pixelAngle = angleScale;
                b.gpu.smokeClock = canopy.smokeClock;
                b.gpu.smokeContrast = b.isCore
                    ? Math.min(0.84, 0.16 + 0.68 * smokeNow)
                    : Math.min(0.98, 0.20 + 0.78 * smokeNow);
                b.gpu.smokeFloor = b.isCore ? 0.28 : 0.12;
                b.gpu.apertureBloom = (b.isCore ? 0.42 : 1.15) * apertureScale;
                b.mesh.thinInstanceBufferUpdated('gashouderLaserOrigin');
                b.mesh.thinInstanceBufferUpdated('gashouderLaserDirection');
            } else {
                b.mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, b.positions);
                b.mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, b.colors);
            }
            b.material.emissiveColor.copyFrom(tint);
            if (!b.mesh.isEnabled()) b.mesh.setEnabled(true);
        }

        this._updateLaserCanopyVeil(canopy, smokeNow, fogSetting, immersion, master, kick, gashouder);

        const flareSmokeBoost = 0.78 + 0.34 * smokeNow + 0.16 * immersion;
        let priSum = 0, priCount = 0, altSum = 0, altCount = 0;
        for (let bi = 0; bi < canopy.banks.length; bi++) {
            if (canopy.banks[bi].isAlt) { altSum += bankFlareLevels[bi]; altCount++; }
            else { priSum += bankFlareLevels[bi]; priCount++; }
        }
        const priMean = priCount ? priSum / priCount : 1;
        const altMean = altCount ? altSum / altCount : 1;
        const flareCap = this.photosensitiveSafeMode ? 0.75 : 1.48;
        canopy.flareColor.scaleToRef(
            Math.min(flareCap, (0.62 + kick * 0.34) * flareSmokeBoost * master * priMean),
            canopy.flareMat.emissiveColor
        );
        canopy.altFlareColor.scaleToRef(
            Math.min(flareCap, (0.62 + kick * 0.34) * flareSmokeBoost * master * altMean),
            canopy.altFlareMat.emissiveColor
        );
        const hw = this._laserCanopyStageHardware;
        if (hw?.emitterMat) {
            canopy.haloColor.scaleToRef(Math.min(3.2, 2.4 * master), hw.lensColorBuf);
            hw.emitterMat.emissiveColor.copyFrom(hw.lensColorBuf);
        }
    }

    /** Write one canopy beam into GPU thin-instance buffers or segmented volumetric-smoke CPU ribbons. */
    _writeCanopyBeamQuad(batch, slot, o, d, hit, cam, pixelAngle, base, medium, smokeClock, smokeNow, isCore) {
        if (batch.gpu) {
            const i = slot * 4, origins = batch.gpu.origins, directions = batch.gpu.directions;
            origins[i] = o.x; origins[i + 1] = o.y; origins[i + 2] = o.z; origins[i + 3] = hit.t;
            directions[i] = d.x; directions[i + 1] = d.y; directions[i + 2] = d.z; directions[i + 3] = medium;
            return;
        }
        const L = hit.t;
        const P = batch.positions, C = batch.colors;
        const segments = batch.segments || 1;
        const atten = this.gashouderLighting ? 0.010 : 0.018;
        const clampedMed = Math.max(0, Math.min(2.5, medium));
        const plumeScatter = 1 + clampedMed * (isCore ? 0.42 : 0.88);
        const st = smokeClock || 0;
        const evalSmoke = (wx, wy, wz, dist) => {
            if (smokeNow <= 0.01) return 1;
            const sx = wx * 0.25 + st * 0.15;
            const sy = wy * 0.34 - st * 0.24;
            const sz = wz * 0.21 - st * 0.30;
            const f1 = 0.5 + 0.5 * Math.sin(sx * 1.7 + Math.sin(sz * 1.35 + sy * 1.5));
            const f2 = 0.5 + 0.5 * Math.sin((sz * 2.35 + st * 0.22) * 1.6 + Math.cos((sx * 2.35 - st * 0.28) * 1.8));
            const cloud = f1 * 0.58 + f2 * 0.42;
            const t = Math.max(0, Math.min(1, (cloud - 0.22) / 0.64));
            const wisp = t * t * (3 - 2 * t);
            const knot = wisp * (0.42 + (isCore ? 0.75 : 1.40) * wisp);
            const aperture = 1 + (isCore ? 0.30 : 0.85) * smokeNow * Math.exp(-dist * 0.32) * (0.5 + 0.7 * wisp);
            const contrast = isCore ? 0.55 * smokeNow : 0.85 * smokeNow;
            const floor = isCore ? 0.54 : 0.22;
            return (1 + ((floor + knot) - 1) * contrast) * aperture;
        };
        for (let segment = 0; segment < segments; segment++) {
            const t0 = segment / segments, t1 = (segment + 1) / segments;
            const l0 = L * t0, l1 = L * t1;
            const p = (slot * segments + segment) * 12;
            const c = (slot * segments + segment) * 16;
            const x0 = o.x + d.x * l0, y0 = o.y + d.y * l0, z0 = o.z + d.z * l0;
            const x1 = o.x + d.x * l1, y1 = o.y + d.y * l1, z1 = o.z + d.z * l1;
            const core0 = (0.004 + 0.0015 * l0) * 8;
            const core1 = (0.004 + 0.0015 * l1) * 8;
            const a0 = base * plumeScatter * Math.exp(-clampedMed * 0.16 * t0 - atten * l0) * evalSmoke(x0, y0, z0, l0);
            const a1 = base * plumeScatter * Math.exp(-clampedMed * 0.16 * t1 - atten * l1) * evalSmoke(x1, y1, z1, l1);
            this._writeLaserBeamEnd(P, C, p, c, 0, 1, x0, y0, z0, d, core0, a0, cam, pixelAngle);
            this._writeLaserBeamEnd(P, C, p, c, 3, 2, x1, y1, z1, d, core1, a1, cam, pixelAngle);
        }
    }

    /**
     * Ruled volumetric smoke-scatter veil bridging adjacent rays of each canopy bank.
     * Invisible in clear air; materialises with club smoke, scrolling 4-octave fractal smoke clouds,
     * grazing-angle Fresnel folds, aperture Tyndall concentration, and live per-ray plume swell.
     */
    _updateLaserCanopyVeil(canopy, smokeNow, fogSetting, immersion, master, kick, gashouder) {
        const veil = canopy.veil;
        const altVeil = canopy.altVeil;
        if (!veil && !altVeil) return;
        if (smokeNow <= 0.015) {
            if (veil?.mesh.isEnabled()) veil.mesh.setEnabled(false);
            if (altVeil?.mesh.isEnabled()) altVeil.mesh.setEnabled(false);
            return;
        }
        if (canopy.veilNoiseTex) {
            const sc = canopy.smokeClock || 0;
            canopy.veilNoiseTex.vOffset = -sc * 0.058;
            canopy.veilNoiseTex.uOffset = sc * 0.015 + 0.038 * Math.sin(sc * 0.27);
        }

        const veilAlpha = Math.min(
            0.38,
            (gashouder ? 0.26 : 0.22) * smokeNow *
            (0.45 + 0.55 * fogSetting + 0.42 * immersion) *
            master * (1 + kick * 0.18)
        );

        for (let bi = 0; bi < canopy.banks.length; bi++) {
            const bank = canopy.banks[bi];
            const target = bank.isAlt ? altVeil : veil;
            if (!target) continue;
            const P = target.positions;
            const N = target.normals;
            const C = target.colors;
            const rings = target.rings;
            const ringFracs = target.ringFracs;
            const beams = bank.beams;
            const count = beams.length;
            const vBase = bank.veilBankIndex * target.vertsPerBank;
            const ox = bank.originPos.x, oy = bank.originPos.y, oz = bank.originPos.z;

            for (let k = 0; k < count; k++) {
                const beam = beams[k];
                const prev = beams[k > 0 ? k - 1 : 0];
                const next = beams[k < count - 1 ? k + 1 : count - 1];
                const dx = beam._airDirX, dy = beam._airDirY, dz = beam._airDirZ;
                // Surface normal = cross(acrossFan, alongRay) for smooth grazing-angle Fresnel folds
                const tx = next._airDirX - prev._airDirX;
                const ty = next._airDirY - prev._airDirY;
                const tz = next._airDirZ - prev._airDirZ;
                let nx = ty * dz - tz * dy;
                let ny = tz * dx - tx * dz;
                let nz = tx * dy - ty * dx;
                const nLen = Math.hypot(nx, ny, nz);
                if (nLen > 1e-5) {
                    nx /= nLen; ny /= nLen; nz /= nLen;
                } else {
                    nx = 0; ny = 1; nz = 0;
                }

                const u = count > 1 ? (k / (count - 1)) * 2 - 1 : 0;
                const u2 = u * u;
                const edgeBoost = 0.76 + 0.32 * u2 * u2 * u2;
                const med = beam.mediumDensity == null ? 0.22 * smokeNow : Math.max(0, Math.min(2.2, beam.mediumDensity));
                const plumeSwell = 1 + 0.78 * med;
                const rayLen = beam.length || 30;
                const gain = beam._gain ?? 1;
                const slitX = ox + u * 0.075;

                for (let r = 0; r < rings; r++) {
                    const rf = ringFracs[r];
                    const dist = rayLen * rf;
                    const vi = vBase + r * count + k;
                    const pi = vi * 3;
                    const ci = vi * 4;
                    if (r === 0) {
                        P[pi] = slitX;
                        P[pi + 1] = oy;
                        P[pi + 2] = oz;
                    } else {
                        P[pi] = ox + dx * dist;
                        P[pi + 1] = oy + dy * dist;
                        P[pi + 2] = oz + dz * dist;
                    }
                    N[pi] = nx;
                    N[pi + 1] = ny;
                    N[pi + 2] = nz;
                    const falloff = r === 0
                        ? 0.92
                        : Math.min(1, Math.pow(5.2 / Math.max(dist, 1.1), 0.38)) *
                          Math.exp(-(gashouder ? 0.0085 : 0.014) * dist - med * 0.10 * rf);
                    C[ci + 3] = Math.min(1, falloff * edgeBoost * gain * plumeSwell);
                }
            }
        }

        for (const [v, tint] of [[veil, canopy.haloColor], [altVeil, canopy.altHaloColor]]) {
            if (!v) continue;
            v.mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, v.positions);
            v.mesh.updateVerticesData(BABYLON.VertexBuffer.NormalKind, v.normals);
            v.mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, v.colors);
            v.material.emissiveColor.copyFrom(tint);
            v.material.alpha = veilAlpha;
            if (!v.mesh.isEnabled()) v.mesh.setEnabled(true);
        }
    }

    /** Beam direction for one beam of a projector (writes `out`). */
    _aimLaserBeam(laser, beam, laserIndex, out) {
        if (laser.type === 'multi') {
            // A grating splits the beam into a ring; the galvo spins the ring and breathes its cone,
            // so the beams circle and slowly open and close.
            const a = (beam.beamIndex / laser.beams.length) * Math.PI * 2 + laser.rotation * 2;
            const tilt = Math.PI / 5 + 0.09 * Math.sin(laser.tiltPhase + laserIndex * 2.1);
            out.set(Math.sin(a) * Math.sin(tilt), -Math.cos(tilt), Math.cos(a) * Math.sin(tilt));
        } else if (laser.type === 'spread') {
            const a = laser.rotation + (beam.beamIndex - 1) * 0.4;
            const tilt = Math.PI / 6 + Math.sin(laser.tiltPhase) * 0.2;
            out.set(Math.sin(a) * Math.sin(tilt), -Math.cos(tilt), Math.cos(a) * Math.sin(tilt));
        } else if (laser.type === 'single') {
            const tilt = Math.PI / 6 + Math.sin(laser.tiltPhase) * 0.3;
            out.set(Math.sin(laser.rotation) * Math.sin(tilt), -Math.cos(tilt), Math.cos(laser.rotation) * Math.sin(tilt));
        } else {
            out.set(0, -1, 0);
        }
        return out;
    }

    /** Relative brightness of haze scatter toward the viewer (Henyey-Greenstein, 1 when seen side-on). */
    _laserScatterGain(cosToViewer) {
        const g = 0.45, g2 = g * g;
        const numerator = 1 + g2;
        const denominator = numerator - 2 * g * cosToViewer;
        const phase = (numerator * Math.sqrt(numerator)) / (denominator * Math.sqrt(denominator));
        return Math.min(2.4, Math.max(0.6, 0.45 + 0.55 * phase));
    }

    /** Shared moving-head photometry: surface cosine times bounded inverse-square falloff. */
    _fixturePhotometricGain(distance, cosIncident, referenceDistance) {
        const isGashouder = !!(this && this.gashouderLighting);
        const refDist = Number.isFinite(referenceDistance)
            ? referenceDistance
            : (isGashouder ? 13.5 : 7.3);
        const lambert = Math.max(0.2, Math.abs(cosIncident));
        const inverseSquare = Math.pow(refDist / Math.max(2, distance), 2);
        return lambert * Math.min(2, Math.max(isGashouder ? 0.42 : 0.25, inverseSquare));
    }

    /** Write one clipped beam ribbon into the batch buffers. Allocates nothing. */
    _writeLaserBeamQuad(batch, slot, o, d, hit, cam, pixelAngle, base, medium = 0) {
        if (batch.gpu) {
            const i = slot * 4, origins = batch.gpu.origins, directions = batch.gpu.directions;
            origins[i] = o.x; origins[i + 1] = o.y; origins[i + 2] = o.z; origins[i + 3] = hit.t;
            directions[i] = d.x; directions[i + 1] = d.y; directions[i + 2] = d.z; directions[i + 3] = medium;
            return;
        }
        const L = hit.t;
        const P = batch.positions, C = batch.colors;
        const segments = batch.segments || 1;
        const atten = this.gashouderLighting ? 0.011 : 0.02;
        const mediumGain = Math.exp(-Math.max(0, Math.min(3, medium)) * 0.28);
        for (let segment = 0; segment < segments; segment++) {
            const t0 = segment / segments, t1 = (segment + 1) / segments;
            const l0 = L * t0, l1 = L * t1;
            const p = (slot * segments + segment) * 12;
            const c = (slot * segments + segment) * 16;
            const x0 = o.x + d.x * l0, y0 = o.y + d.y * l0, z0 = o.z + d.z * l0;
            const x1 = o.x + d.x * l1, y1 = o.y + d.y * l1, z1 = o.z + d.z * l1;
            // Physical width: ~4 mm at the aperture, ~1.5 mrad divergence.
            const core0 = (0.004 + 0.0015 * l0) * 8;
            const core1 = (0.004 + 0.0015 * l1) * 8;
            this._writeLaserBeamEnd(P, C, p, c, 0, 1, x0, y0, z0, d, core0,
                base * mediumGain * Math.exp(-atten * l0), cam, pixelAngle);
            this._writeLaserBeamEnd(P, C, p, c, 3, 2, x1, y1, z1, d, core1,
                base * mediumGain * Math.exp(-atten * l1), cam, pixelAngle);
        }
    }

    /**
     * One end of a beam ribbon: two vertices either side of the axis, turned to face the viewer, at least
     * a few pixels wide, with alpha for the widening and for forward scatter toward the viewer.
     */
    _writeLaserBeamEnd(P, C, p, c, vi0, vi1, x, y, z, d, core, alphaIn, cam, pixelAngle) {
        let width = core, alpha = alphaIn;
        let sx, sy, sz;
        if (cam) {
            const rx = x - cam.x, ry = y - cam.y, rz = z - cam.z;
            const dist = Math.max(0.05, Math.hypot(rx, ry, rz));
            width = Math.max(core, dist * pixelAngle * 7);
            alpha *= Math.sqrt(Math.max(0.12, core / width));
            alpha *= this._laserScatterGain(-(d.x * rx + d.y * ry + d.z * rz) / dist);
            sx = d.y * rz - d.z * ry; sy = d.z * rx - d.x * rz; sz = d.x * ry - d.y * rx;
        } else {
            sx = d.z; sy = 0; sz = -d.x;
        }
        let sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (sl < 1e-6) { sx = 1; sy = 0; sz = 0; sl = 1; }
        const k = (width * 0.5) / sl;
        P[p + vi0 * 3] = x - sx * k; P[p + vi0 * 3 + 1] = y - sy * k; P[p + vi0 * 3 + 2] = z - sz * k;
        P[p + vi1 * 3] = x + sx * k; P[p + vi1 * 3 + 1] = y + sy * k; P[p + vi1 * 3 + 2] = z + sz * k;
        const a = Math.min(1, alpha);
        C[c + vi0 * 4 + 3] = a;
        C[c + vi1 * 4 + 3] = a;
    }

    /** Spotlight palette: pick the next colour and ease between palette entries. */
    updateSpotColorCycle(ctx) {
        const { time, dt } = ctx;

        // Update spotlights with synchronized movement patterns (AUDIO REACTIVE)
        // ONLY auto-change color when NOT in VJ manual mode
        // Manual mode allows VJ to lock in their chosen color
        // HYPERREALISTIC: Color change interval varies with energy level
        // High energy (drops) = rapid color changes (2-4s)
        // Low energy (ambient) = slow color changes (8-12s)
        // The Show Director owns colour while it drives: the director publishes
        // currentSpotColor itself (one hue per phrase, or a look's pinned hue). This
        // cycler used to keep swapping the heads to the next palette entry every few
        // seconds anyway, so a look's colour idea was overwritten with whatever came
        // next in the list. It stands down exactly like the other legacy cyclers.
        const showDriving = !!(this.showDirector && this.showDirector.isDriving());
        if (showDriving) {
            this.colorTransitionProgress = 1;
            this.lastColorChange = time;
        }
        const colorChangeInterval = this.vjDropActive ? 2 : (12 - (this.energyLevel * 8));
        if (!this.vjManualMode && !showDriving && time - this.lastColorChange > colorChangeInterval) {
            this.spotColorIndex = (this.spotColorIndex + 1) % this.spotColorList.length;
            this._beginSpotColorTransition(time);
        }
        
        // SMOOTH COLOR INTERPOLATION: Fade between colors over 0.42-0.83 seconds
        // This creates the smooth, professional color transitions seen in real clubs
        if (this.colorTransitionProgress !== undefined && this.colorTransitionProgress < 1) {
            // Progress per SECOND, not per frame. The old bare increment made the
            // documented "0.5-1.0 s" fade take 0.42 s at 120 Hz and 1.67 s at 30 Hz.
            const transitionPerSecond = this.vjDropActive ? 2.4 : 1.2;
            this.colorTransitionProgress = Math.min(1, this.colorTransitionProgress + transitionPerSecond * dt);
            
            // Smooth easing for natural feel
            const t = this.colorTransitionProgress;
            const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // easeInOutQuad
            
            // Interpolate RGB channels in place - this runs every frame for the whole
            // duration of a fade, so allocating here cost ~60 Color3/sec of GC churn.
            if (this.previousSpotColor && this.targetSpotColor) {
                const p = this.previousSpotColor;
                const q = this.targetSpotColor;
                this.currentSpotColor.copyFromFloats(
                    p.r + (q.r - p.r) * eased,
                    p.g + (q.g - p.g) * eased,
                    p.b + (q.b - p.b) * eased
                );
            }
        }
        
        // The automatic show returns once nobody has touched the lights for the guest's chosen time. Not at all when
        // they chose to keep their lights or to shuffle the colours: those end with AUTO SHOW.
        if (this.vjManualMode && (time - this.lastVJInteraction) > this.lightHandBackSeconds()) {
            this.resumeAutoShow();
            log.info('🤖 Automated patterns resumed - no VJ interaction for the chosen time');
        }
    }

    /**
     * Fade the heads to `spotColorList[spotColorIndex]`. copyFrom into our own buffer: cloning allocated a Color3 per
     * switch and assigning would alias the shared palette.
     */
    _beginSpotColorTransition(time) {
        this.previousSpotColor.copyFrom(this.currentSpotColor);
        this.targetSpotColor = this.spotColorList[this.spotColorIndex];
        this.colorTransitionProgress = 0; // Start transition
        this.lastColorChange = time;

        // Update ALL lights to new color target
        if (this.spotlights) {
            this.spotlights.forEach((spot) => {
                // Update color reference - fixture materials updated in animation loop
                spot.color = this.targetSpotColor;
            });
        }
    }

    /** Seconds of no touch after which the automatic show takes the lights back; Infinity when the guest keeps them. */
    lightHandBackSeconds() {
        const hold = this.lightHold;
        if (hold && hold.mode !== 'resume') return Infinity;
        return (hold && hold.delay) || this.VJ_TIMEOUT || 60;
    }

    static spotSequenceTarget(sequence, head, step) {
        if (sequence === 1) return head === step % 6;
        if (sequence === 2) return head % 3 === step % 3;
        if (sequence === 3) return Math.floor(head / 3) === step % 2;
        if (sequence === 4) return step % 4 < 3 && head % 3 <= step % 4;
        if (sequence === 5) return step % 3 < 2 && Math.floor(head / 3) <= step % 3;
        if (sequence === 6) return step % 7 < 6 && head <= step % 7;
        return true;
    }

    /** Use the host's musical position for shared sequences, including manual lighting. */
    spotRigBeat(time = performance.now() / 1000) {
        const bpm = this.vjDirector?.remoteDriven && this._spotRemoteBpm ? this._spotRemoteBpm : this.vjBPM || 120;
        if (this.vjDirector?.remoteDriven && Number.isFinite(this._spotRemoteBeat)) {
            return this._spotRemoteBeat + Math.max(0, time - this._spotRemoteAt) * bpm / 60;
        }
        const vj = this.vjDirector;
        if (!vj || !Number.isFinite(vj.beatNumber)) return time * bpm / 60 + (this._spotBeatOffset || 0);
        const inBar = ((vj.beatNumber % 4) + 4) % 4;
        return vj.beatNumber + Math.max(0, Math.min(1, (this.barPhase || 0) * 4 - inBar)) + (this._spotBeatOffset || 0);
    }

    spotSequenceBeat(time = performance.now() / 1000) {
        const clock = this._spotSequenceClock;
        if (!this.spotSequence || !clock || clock.sequence !== this.spotSequence ||
            time < clock.time || time - clock.time > 2) return this.spotRigBeat(time);
        const bpm = this.vjDirector?.remoteDriven && this._spotRemoteBpm ? this._spotRemoteBpm : this.vjBPM || 120;
        return clock.beat + (time - clock.time) * bpm / 60;
    }

    _updateSpotRig(spot, i, time, dtScale) {
        const head = this.gashouderLighting
            ? (Number.isInteger(spot.rigGroup) ? spot.rigGroup : Math.floor(i / 2) % 6)
            : i;
        if (!spot._rigKeys) spot._rigKeys = [`spotHead${head}Enabled`, `spotHead${head}Color`, `spotHead${head}Motion`];
        const sequence = this.spotSequence || 0;
        const rate = this.spotSequenceRate || 2;
        // Above 150 BPM a one-beat chase uses alternate beats, never an extra flash source.
        const bpm = this.vjDirector?.remoteDriven && this._spotRemoteBpm ? this._spotRemoteBpm : this.vjBPM || 120;
        const stride = Math.max(1, Math.ceil(0.4 * bpm / (60 * rate)));
        spot._rigBeat = this.spotRigBeat(time);
        const step = this._spotSequenceStep(time, bpm, rate * stride, spot._rigBeat, sequence);
        // Bring in opposite pairs first, then fill the gaps across the ring.
        const groups = this.gashouderLighting ? (this.showDirector?.immersionGatherGroups ?? 6) : 6;
        const canopyMute = this.laserCanopyActive && this.gashouderLighting &&
            (spot.rigRole === 'stage'
                ? Math.abs(spot.basePos?.x || 0) < 3.5
                : Math.abs(spot.basePos?.x || 0) < 11.5);
        const on = !canopyMute && this[spot._rigKeys[0]] !== false &&
            (groups === 6 || (head % 3) * 2 + Math.floor(head / 3) < groups) &&
            VRClubAnimationFixtures.spotSequenceTarget(sequence, head, step);
        const target = on ? (sequence && this.photosensitiveSafeMode ? 0.45 : 1) : 0;
        const previous = spot._rigLevel == null ? (sequence ? 0 : 1) : spot._rigLevel;
        const ease = 1 - Math.exp(-dtScale / (60 * (this.photosensitiveSafeMode ? 0.5 : 0.12)));
        spot._rigLevel = previous + (target - previous) * ease;
        if (spot._rigLevel < 0.001) spot._rigLevel = 0;
        const color = this[spot._rigKeys[1]] ?? -1;
        // A chase carries SPOT COLOUR through the groups; STEADY restores their individual colours.
        spot._rigColor = !this.colorLockActive && !sequence && color >= 0
            ? this.spotColorList[color] || this.currentSpotColor : this.currentSpotColor;
        spot._rigMotion = this[spot._rigKeys[2]] || 0;
    }

    _spotSequenceStep(time, bpm, interval, beat, sequence) {
        let clock = this._spotSequenceClock;
        const remote = !!this.vjDirector?.remoteDriven;
        if (!clock || clock.sequence !== sequence || clock.interval !== interval || clock.remote !== remote ||
            time < clock.time || time - clock.time > 2 || Math.abs(beat - clock.beat) > 4) {
            clock = this._spotSequenceClock = {
                sequence, interval, remote, time, beat, step: Math.max(0, Math.floor(beat / interval)),
                changedAt: time - (beat % interval) * 60 / bpm
            };
            return clock.step;
        }
        const dt = time - clock.time;
        clock.time = time;
        const predicted = clock.beat + dt * bpm / 60;
        const error = beat - predicted;
        // Follow small phase corrections slowly; a missed detector beat must not stop or reverse the chase.
        clock.beat = predicted + (Math.abs(error) < 0.5 ? Math.max(-dt * 0.12, Math.min(dt * 0.12, error)) : 0);
        if (Math.floor(clock.beat / interval) > clock.step &&
            time - clock.changedAt >= Math.max(0.4, interval * 60 / bpm * 0.75)) {
            clock.step++;
            clock.changedAt = time;
        }
        return clock.step;
    }

    /** Moving-head spotlights: pan/tilt, beams, floor pools and fixtures. */
    updateSpotlights(ctx) {
        const { time, dtScale, audio: audioData } = ctx;
        this._spotRenderBatchGeneration = (this._spotRenderBatchGeneration || 0) + 1;
        const master = (this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity))) *
            (Number.isFinite(this.spotBrightness) ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.spotBrightness)) : 1);

        // === MODULAR SPOTLIGHT SYSTEM UPDATE ===
        // When useModularSystems is enabled, delegate to SpotlightSystem module
        if (this.useModularSystems && this.systems.spotlight) {
            // Sync state from VJ controls to modular system
            this.systems.spotlight.lightsActive = this.lightsActive;
            this.systems.spotlight.spotlightSpeed = this.spotlightSpeed || 1.0;
            this.systems.spotlight.spotlightMode = this.spotlightMode;
            this.systems.spotlight.spotlightPattern = this.spotlightPattern;
            this.systems.spotlight.spotStrobeActive = this.spotStrobeActive;
            
            // Sync color changes
            if (this.currentSpotColor) {
                this.systems.spotlight.currentSpotColor = this.currentSpotColor;
            }
            
            // Update modular system
            this.systems.spotlight.update(time, audioData);
            
            // Sync spotlights reference back for compatibility
            this.spotlights = this.systems.spotlight.spotlights;
        } else {
            // === LEGACY INLINE SPOTLIGHT ANIMATION ===
            // Calculate global phase for spotlight patterns (used in multiple places)
            // Phase ALWAYS advances when lights are active (for sweep animations)
            // VJ manual mode only affects Pattern 0's auto-cycling between sub-patterns
            if (this.lightsActive) {
                this.lastActivePhase = time * 0.8; // Always update when lights on
            }
            const globalPhase = this.lastActivePhase || 0;
        
        // Audio speed multiplier: only apply when actual audio is playing
        // When no audio: use default 1.0x speed for consistent automated patterns.
        // With the kick band the heads follow the music's dynamics (calmer in a breakdown, faster when a drop lands);
        // the old band average hardly moved between the two.
        const audioSpeedMultiplier = !audioData.hasAudio ? 1.0
            : (typeof audioData.energy === 'number'
                ? 0.75 + audioData.energy * 0.6       // ~1.1x in a groove, ~0.9x in a breakdown, 1.35x on a drop
                : 1.0 + (audioData.average * 0.5));   // 1.0x to 1.5x based on audio energy
        // The beams dip toward the floor on each kick and swing back out between them: the heads move WITH the beat,
        // not only on a smooth sweep. Motion, not light, so it carries no flash.
        const kickTilt = 1 - Math.min(0.2, (this.kickPulse || 0) * 0.22);
        const motionSpeed = Math.min(1.4, Math.max(0, this.spotlightSpeed ?? 1));
        const motionAudio = Math.min(1.35, Math.max(0.75, audioSpeedMultiplier));
        this._spotMotionPhase = (this._spotMotionPhase || 0) + dtScale / 60 * 0.8 * motionSpeed * motionAudio;
        
        if (this.spotlights && this.lightsActive) {
            
            this.spotlights.forEach((spot, i) => {
                this._updateSpotRig(spot, i, time, dtScale);
                const speedMultiplier = this.spotlightSpeed || 1.0;
                
                const dirOut = this._solveSpotDirection(i, globalPhase, audioSpeedMultiplier, speedMultiplier,
                    spot._dirOut || (spot._dirOut = { x: 0, z: 0 }), this._spotMotionPhase);
                const motion = spot._rigMotion || 0;
                const pattern = motion ? (motion >= 5 ? motion : motion === 1 ? 4 : motion - 1) : this.spotlightPattern;
                const aim = this._limitSpotAim(spot, dirOut.x * kickTilt, dirOut.z * kickTilt, dtScale, pattern === 0 || pattern === 4);
                const dirX = aim.x;
                const dirZ = aim.z;
                
                // Set direction (pointing from truss DOWN to dance floor)
                // Direction should always have strong downward component (negative Y)
                // PERFORMANCE: Reuse Vector3 from pool instead of creating new one
                this.vecPool.direction.set(dirX, -1.5, dirZ).normalize();
                const direction = this.vecPool.direction;
                const limited = pattern === 0 || pattern === 4;
                this._animateMovingHead(spot, direction, dtScale, limited);
                if (spot.yoke && spot.head) {
                    const horizontal = -Math.sin(spot.head.rotation.x);
                    direction.set(Math.sin(spot.yoke.rotation.y) * horizontal, -Math.cos(spot.head.rotation.x),
                        Math.cos(spot.yoke.rotation.y) * horizontal);
                }
                spot.light.direction.copyFrom(direction);
                
                // Dynamic beam angle (simulates zoom adjustment) - subtle variation
                const baseAngle = Math.PI / 6; // 30 degrees base
                const angleVariation = Math.sin(time * 0.3 + i * 0.5) * 0.1; // ±6 degrees
                spot.light.angle = baseAngle + angleVariation;
                
                // === HYPERREALISTIC MOVING HEAD ANIMATION ===
                // Professional moving heads have pan (Y-axis) and tilt (X/Z-axis) motors
                // We rotate the Yoke (Pan) and Head (Tilt) separately for mechanical realism
                // Using smooth interpolation to simulate realistic servo motor movement
                
                // PROFESSIONAL VOLUMETRIC BEAM - Hyperrealistic light cone
                // The beam must VISUALLY CONNECT to the floor light pool for realism
                if (spot.beam) {
                    const g = this._updateSpotBeamGeometry(spot, i, direction, time, dtScale, speedMultiplier);
                    const st = this._updateSpotBeamAppearance(spot, i, time, globalPhase, audioSpeedMultiplier, g);
                    this._updateSpotLightPool(spot, i, direction, time, g, st);
                }
                
                // CRITICAL: Hide beams when lights are off (no beams without light source!)
                if (!this.lightsActive) {
                    spot.beamVisible = false; // CRITICAL: Update beamVisible for fixture sync
                    if (spot.beam) spot.beam.visibility = 0;
                    if (spot.prism) spot.prism.visibility = 0;
                    if (spot.beamGlow) spot.beamGlow.visibility = 0;
                    if (spot.lightPool) {
                        spot.lightPool.visibility = 0;
                        spot.lightPool.isVisible = false;
                        spot.lightPool.setEnabled?.(false);
                    }
                    if (spot.lightPoolGlow) {
                        spot.lightPoolGlow.visibility = 0;
                        spot.lightPoolGlow.isVisible = false;
                        spot.lightPoolGlow.setEnabled?.(false);
                    }
                    if (spot.poolLight) spot.poolLight.setEnabled(false);
                }
                
                // PROFESSIONAL CONSTANT INTENSITY (audio disabled)
                const gashouderGain = this.gashouderLighting ? 1.55 : 1.0;
                const baseIntensity = (this.isInVRMode ? 48 : 30) * gashouderGain;
                const smoothPulse = Math.sin(time * 2.5) * (this.isInVRMode ? 5 : 3) * gashouderGain;
                
                // Keep diffuse in sync with the physical head's specular colour.
                // `specular` may safely alias currentSpotColor (we own it and never let
                // anyone else mutate it). `diffuse` needs a scaled copy, so scale into a
                // per-spot buffer rather than allocating a Color3 per spotlight per frame.
                if (!spot._specularBuf) spot._specularBuf = new BABYLON.Color3(0, 0, 0);
                spot._specularBuf.copyFrom(spot._rigColor);
                spot.light.specular = spot._specularBuf;
                if (!spot._diffuseBuf) spot._diffuseBuf = new BABYLON.Color3(0, 0, 0);
                spot._rigColor.scaleToRef(this.isInVRMode ? 0.45 : 0.40, spot._diffuseBuf);
                spot.light.diffuse = spot._diffuseBuf;
                
                const lightEnabled = this.lightsActive && spot.beamVisible !== false;
                // Intensity only: toggling enabled state reshuffles every material's
                // light slots (shader recompiles on cue changes, a scene walk per
                // spot-strobe flash). See the note where the spots are created.
                spot.light.intensity = lightEnabled
                    ? (baseIntensity + smoothPulse) * (1 + (this.kickPulse || 0) * 0.9) * master * spot._rigLevel
                    : 0;

                // Photometric origin is the lens, not the yoke. Snapshot before the
                // slot bind, which overwrites the first maxLights-1 lights.
                const hit = spot._surfaceHit;
                if (hit && hit.emissionPoint && spot.light.position) {
                    spot.light.position.copyFrom(hit.emissionPoint);
                }
                if (!spot._photoPos) {
                    spot._photoPos = new BABYLON.Vector3();
                    spot._photoDir = new BABYLON.Vector3();
                }
                if (!spot._photoDiffuse) {
                    spot._photoDiffuse = new BABYLON.Color3();
                    spot._photoSpecular = new BABYLON.Color3();
                }
                spot._photoDiffuse.copyFrom(spot.light.diffuse);
                spot._photoSpecular.copyFrom(spot.light.specular);
                spot._photoPos.copyFrom(spot.light.position);
                spot._photoDir.copyFrom(spot.light.direction);
                spot._photoIntensity = spot.light.intensity;
                spot._photoAngle = spot.light.angle;
                spot._photoRange = spot.light.range;
                spot._photoExponent = spot.light.exponent;
                const floorHit = hit && hit.hitSurface === 'floor';
                spot._shadeScore = (spot.light.intensity || 0) * (floorHit ? 1.2 : 1);
            });
            this._bindPhotometricSlots();
        } else if (this.spotlights) {
            // Turn off spotlights completely when not active
            this.spotlights.forEach(spot => {
                spot.light.intensity = 0;
                if (spot.beam) spot.beam.visibility = 0;
                if (spot.prism) spot.prism.visibility = 0;
                if (spot.beamGlow) spot.beamGlow.visibility = 0;
                if (spot.lightPoolCore) spot.lightPoolCore.visibility = 0;
                if (spot.lightPool) {
                    spot.lightPool.visibility = 0;
                    spot.lightPool.isVisible = false;
                    spot.lightPool.setEnabled?.(false);
                }
                if (spot.lightPoolGlow) {
                    spot.lightPoolGlow.visibility = 0;
                    spot.lightPoolGlow.isVisible = false;
                    spot.lightPoolGlow.setEnabled?.(false);
                }
                if (spot.poolLight) spot.poolLight.setEnabled(false);
            });
        }
        
        // Laser curtain show removed (was broken)

        // Update truss-mounted light fixtures so they EXACTLY match their beams
        // Rule: fixture stays lit with current color when lightsActive=true (beam strobe doesn't affect fixture)
        if (this.spotlights && this.spotlights.length > 0) {
            // Lens colour and dimming follow the physical head, not the remapped shading slot.
            const lensIntensity = 1.6;
            
            for (let i = 0; i < this.spotlights.length; i++) {
                const spot = this.spotlights[i];
                if (!spot) continue;
                const targetColor = spot._rigColor || this.currentSpotColor;
                const level = spot._rigLevel == null ? 1 : spot._rigLevel;

                // Fixture should be lit when lights are active
                const fixtureVisible = this.lightsActive && master > 0.001;

                // QC O2: use cached refs on the spot object instead of two
                // scene.getMeshByName() calls per spot per frame (~720 hash
                // lookups/sec for 6 spotlights). The references were captured
                // at fixture-creation time in createTrussMountedLights().
                const lens = spot.lens;

                // Update lens color
                if (lens && lens.material) {
                    const mat = lens.material;
                    // QC: only unfreeze on the first frame. Calling unfreeze() every
                    // frame re-runs Material.markDirty(), which walks every mesh in
                    // the scene (~720 full-scene scans/sec for 6 fixtures at 60 fps).
                    if (mat.isFrozen) mat.unfreeze();
                    if (!mat.emissiveColor) {
                        mat.emissiveColor = new BABYLON.Color3(0, 0, 0);
                    }
                    if (fixtureVisible) {
                        mat.emissiveColor.copyFromFloats(
                            targetColor.r * lensIntensity * master * level,
                            targetColor.g * lensIntensity * master * level,
                            targetColor.b * lensIntensity * master * level
                        );
                    } else {
                        mat.emissiveColor.copyFromFloats(0, 0, 0);
                    }
                }

            }
        }
        if (this._spotRenderBatch) this._flushSpotRenderBatch();
        } // End of legacy inline spotlight animation else block
    }

    _flushSpotRenderBatch() {
        const batch = this._spotRenderBatch;
        const spots = this.spotlights;
        if (!batch || !spots || !spots.length) return;
        let lensCount = 0, beamCount = 0, prismCount = 0;
        const lensBatch = batch.lens, beamBatch = batch.beam, prismBatch = batch.prism;
        for (let i = 0; i < spots.length; i++) {
            const spot = spots[i];
            if (!spot) continue;
            if (spot.lens) {
                const matrixReady = Number.isSafeInteger(this._spotRenderBatchGeneration) &&
                    spot._spotPoseGeneration === this._spotRenderBatchGeneration;
                if (!matrixReady && spot.yoke) spot.yoke.computeWorldMatrix(true);
                if (!matrixReady && spot.head) spot.head.computeWorldMatrix(true);
                const lensWorld = matrixReady ? spot.lens.getWorldMatrix() : spot.lens.computeWorldMatrix(true);
                lensBatch.matrices.set(lensWorld.m, lensCount * 16);
                const lc = spot.lens.material?.emissiveColor;
                const lo = lensCount * 4;
                lensBatch.colors[lo] = lc ? lc.r : 0;
                lensBatch.colors[lo + 1] = lc ? lc.g : 0;
                lensBatch.colors[lo + 2] = lc ? lc.b : 0;
                lensBatch.colors[lo + 3] = 1;
                lensCount++;
            }
            const beamAlpha = (spot.beam?.visibility || 0) * (spot.beamMat?.alpha || 0);
            let beamWorld = null;
            if (spot.beam && beamAlpha > 0.001) {
                beamWorld = spot.beam.computeWorldMatrix(true);
                beamBatch.matrices.set(beamWorld.m, beamCount * 16);
                const bc = spot.beamMat.emissiveColor;
                const bo = beamCount * 4;
                beamBatch.colors[bo] = bc ? bc.r : 0;
                beamBatch.colors[bo + 1] = bc ? bc.g : 0;
                beamBatch.colors[bo + 2] = bc ? bc.b : 0;
                beamBatch.colors[bo + 3] = beamAlpha;
                const cp = spot.beamMat.clipPlane4;
                if (cp && cp.normal) {
                    beamBatch.clips[bo] = cp.normal.x;
                    beamBatch.clips[bo + 1] = cp.normal.y;
                    beamBatch.clips[bo + 2] = cp.normal.z;
                    beamBatch.clips[bo + 3] = cp.d;
                } else {
                    beamBatch.clips[bo] = 0;
                    beamBatch.clips[bo + 1] = -1;
                    beamBatch.clips[bo + 2] = 0;
                    beamBatch.clips[bo + 3] = 0.01;
                }
                beamCount++;
            }
            const prismAlpha = prismBatch && spot.prism?.isVisible
                ? (spot.prism.visibility || 0) * (spot.prismMat?.alpha || 0)
                : 0;
            if (prismAlpha > 0.001) {
                const prismWorld = beamWorld || spot.prism.computeWorldMatrix(true);
                prismBatch.matrices.set(prismWorld.m, prismCount * 16);
                const pc = spot.prismMat.emissiveColor;
                const po = prismCount * 4;
                prismBatch.colors[po] = pc ? pc.r : 0;
                prismBatch.colors[po + 1] = pc ? pc.g : 0;
                prismBatch.colors[po + 2] = pc ? pc.b : 0;
                prismBatch.colors[po + 3] = prismAlpha;
                const cp = spot.prismMat.clipPlane4 || spot.beamMat?.clipPlane4;
                if (cp && cp.normal) {
                    prismBatch.clips[po] = cp.normal.x;
                    prismBatch.clips[po + 1] = cp.normal.y;
                    prismBatch.clips[po + 2] = cp.normal.z;
                    prismBatch.clips[po + 3] = cp.d;
                } else {
                    prismBatch.clips[po] = 0;
                    prismBatch.clips[po + 1] = -1;
                    prismBatch.clips[po + 2] = 0;
                    prismBatch.clips[po + 3] = 0.01;
                }
                prismCount++;
            }
        }
        this._flushSpotBatchEntry(lensBatch, lensCount);
        this._flushSpotBatchEntry(beamBatch, beamCount);
        if (prismBatch) this._flushSpotBatchEntry(prismBatch, prismCount);
    }

    _flushSpotBatchEntry(entry, count) {
        const previousCount = entry.mesh.thinInstanceCount;
        if (count !== previousCount) {
            entry.mesh.thinInstanceCount = count;
            if (!count || !previousCount) entry.mesh.setEnabled(count > 0);
        }
        if (!count) return;
        // Startup can compile an empty batch before Babylon detects its instance colours.
        if (!entry.colorsReady) {
            entry.material.markAsDirty(BABYLON.Material.AttributesDirtyFlag);
            entry.colorsReady = true;
        }
        const uploaded = entry.uploaded ??= {
            matrices: new Float32Array(entry.matrices.length),
            colors: new Float32Array(entry.colors.length),
            clips: entry.clips && new Float32Array(entry.clips.length)
        };
        const grew = count > previousCount;
        VRClubAnimationFixtures._uploadChangedSpotBuffer(entry.mesh, 'matrix', entry.matrices, uploaded.matrices, count * 16, grew);
        VRClubAnimationFixtures._uploadChangedSpotBuffer(entry.mesh, 'color', entry.colors, uploaded.colors, count * 4, grew);
        if (entry.clips) {
            VRClubAnimationFixtures._uploadChangedSpotBuffer(entry.mesh, 'gashouderSpotClip', entry.clips, uploaded.clips, count * 4, grew);
        }
    }

    static _uploadChangedSpotBuffer(mesh, kind, current, uploaded, activeLength, dirty) {
        for (let i = 0; !dirty && i < activeLength; i++) {
            dirty = current[i] !== uploaded[i];
        }
        if (dirty) {
            mesh.thinInstanceBufferUpdated(kind);
            uploaded.set(current);
        }
    }

    _sampleSpotFlash(time, audioSpeedMultiplier) {
        const maxRateHz = 1 / SPOT_FLASH_MIN_INTERVAL_S;
        const requestedHz = Math.min(maxRateHz, Math.max(1.6, audioSpeedMultiplier * 2.0));
        const interval = Math.max(SPOT_FLASH_MIN_INTERVAL_S, 1 / requestedHz);
        const duration = Math.max(
            SPOT_FLASH_MIN_S,
            SPOT_FLASH_BASE_S / Math.sqrt(Math.max(1, requestedHz / 2.0))
        );
        let state = this._spotFlashState;
        if (!state || time < state.lastTime) {
            state = this._spotFlashState = {
                lastTime: time,
                nextBurstAt: time,
                onUntil: -1,
                sampleTime: NaN,
                visible: false
            };
        }
        if (state.sampleTime !== time) {
            state.lastTime = time;
            if (time >= state.nextBurstAt) {
                const steps = Math.floor((time - state.nextBurstAt) / interval) + 1;
                state.nextBurstAt += steps * interval;
                const granted = typeof this._tryClubFlash !== 'function' ||
                    this._tryClubFlash(time, 'moving-head', SPOT_FLASH_MIN_INTERVAL_S);
                if (granted) state.onUntil = time + duration;
            }
            state.sampleTime = time;
            state.visible = time < state.onUntil;
        }
        return state.visible;
    }

    /** Pan/tilt target for one spotlight from the active VJ pattern (writes out.x / out.z). */
    _limitSpotAim(spot, x, z, dtScale, limited) {
        const aim = spot._limitedAim || (spot._limitedAim = { x, z });
        if (limited) {
            const dx = x - aim.x, dz = z - aim.z;
            const distance = Math.hypot(dx, dz);
            const step = 0.30 * dtScale / 60;
            const amount = distance > step ? step / distance : 1;
            aim.x += dx * amount;
            aim.z += dz * amount;
        } else {
            aim.x = x;
            aim.z = z;
        }
        return aim;
    }

    _solveGashouderSpotDirection(spot, i, pattern, globalPhase, audioSpeedMultiplier, speedMultiplier, out, motionPhase) {
        const role = spot?.rigRole || 'ring';
        const angle = Number.isFinite(spot?.rigAngle) ? spot.rigAngle : Math.atan2(spot?.basePos?.x || 0, spot?.basePos?.z || 0);
        const beat = spot?._rigBeat || 0;
        const rx = -Math.sin(angle);
        const rz = -Math.cos(angle);
        const tx = Math.cos(angle);
        const tz = -Math.sin(angle);

        if (this.laserCanopyActive) {
            const phase = (motionPhase ?? globalPhase * speedMultiplier * audioSpeedMultiplier) * 0.35;
            if (role === 'stage') {
                // Flanking stage cones fan outward on the left/right wings like warm festival washes
                const xPos = spot?.basePos?.x || 0;
                const wing = Math.sign(xPos || 1);
                out.x = wing * (0.52 + 0.10 * Math.sin(phase + i * 0.7));
                out.z = 0.76 + 0.12 * Math.cos(phase * 0.8 + i * 0.5);
                return out;
            }
            // Outer-ring perimeter framing cones angle gently down around the wings without cluttering the green canopy core
            const wingFactor = Math.abs(Math.sin(angle));
            out.x = rx * (0.30 + 0.14 * wingFactor) + tx * 0.14 * Math.sin(phase * 0.6 + angle);
            out.z = rz * (0.30 + 0.14 * wingFactor) + tz * 0.14 * Math.sin(phase * 0.6 + angle);
            return out;
        }

        if (role === 'stage') {
            const side = (spot?.basePos?.x || 0) < 0 ? 1 : -1;
            const slot = Math.min(2, Math.floor(Math.abs(spot?.basePos?.x || 0) / 3));
            const phase = (motionPhase ?? globalPhase * speedMultiplier * audioSpeedMultiplier) * 0.55;
            if (pattern === 1) {
                out.x = side * 0.14;
                out.z = 0.52;
            } else if (pattern === 2 || pattern === 5) {
                const swing = Math.sin(beat * Math.PI / 8 + slot * 0.55) * 0.55;
                out.x = side * swing;
                out.z = 0.65 + 0.25 * Math.cos(beat * Math.PI / 8);
            } else if (pattern === 3 || pattern === 6) {
                const cross = Math.sin(phase * 0.8 + (i % 2) * Math.PI) * 0.72;
                out.x = side * cross;
                out.z = 0.75 + 0.22 * Math.abs(cross);
            } else if (pattern === 7) {
                const local = ((beat - slot * 2) % 16 + 16) % 16;
                const flare = local < 8 ? Math.sin(local * Math.PI / 8) ** 2 : 0;
                out.x = side * (0.18 + 0.52 * flare);
                out.z = 0.45 + 0.58 * flare;
            } else {
                out.x = Math.sin(phase * 0.7 + i * 0.85) * 0.65;
                out.z = 0.58 + Math.cos(phase * 0.5 + slot * 0.7) * 0.34;
            }
            return out;
        }

        // Circular arena ring: radial inward/outward blooms, cathedral convergence, and 360° vortex sweeps
        const sweepPhase = (motionPhase ?? globalPhase * speedMultiplier * audioSpeedMultiplier) * 0.5;
        if (pattern === 1) {
            // Cathedral convergence toward the central arena floor
            out.x = rx * 0.58;
            out.z = rz * 0.58;
        } else if (pattern === 2) {
            // Radial inward/outward breathing bloom across the 360° ring
            const radial = 0.32 + Math.sin(sweepPhase * 0.85) * 0.62;
            const swirl = Math.cos(sweepPhase * 0.45) * 0.24;
            out.x = rx * radial + tx * swirl;
            out.z = rz * radial + tz * swirl;
        } else if (pattern === 3) {
            // Alternating crossed crown: even heads cross deep through center, odd heads sweep wide tangent
            const alt = (i % 2 === 0) ? 1 : -1;
            const radial = 0.52 + 0.38 * Math.sin(sweepPhase * 0.7 + alt * 0.9);
            const tang = alt * Math.cos(sweepPhase * 0.7) * 0.68;
            out.x = rx * radial + tx * tang;
            out.z = rz * radial + tz * tang;
        } else if (pattern === 5) {
            // Traveling stadium wave around the perimeter ring
            const wave = beat * Math.PI / 8 - angle * 2;
            const radial = 0.44 + 0.42 * Math.sin(wave);
            const tang = 0.35 * Math.cos(wave);
            out.x = rx * radial + tx * tang;
            out.z = rz * radial + tz * tang;
        } else if (pattern === 6) {
            // Rotating turbine vortex
            const spin = beat * Math.PI / 12 + (i % 3) * (Math.PI * 2 / 3);
            const radial = 0.38 + 0.35 * Math.sin(spin);
            const tang = 0.62 * Math.cos(spin);
            out.x = rx * radial + tx * tang;
            out.z = rz * radial + tz * tang;
        } else if (pattern === 7) {
            // Arena bloom: snap open to the brick perimeter then fold into a central column
            const group = spot?.rigGroup ?? (i % 6);
            const local = ((beat - group * 2) % 16 + 16) % 16;
            const open = local < 8 ? Math.sin(local * Math.PI / 8) ** 2 : 0;
            const radial = 0.72 - 1.05 * open; // +0.72 inward -> -0.33 outward onto brick shell
            out.x = rx * radial;
            out.z = rz * radial;
        } else {
            // Flowing 360° arena orbit + organic radial figure-8
            const orbit = sweepPhase * 0.65 + angle;
            const radial = 0.36 + 0.48 * Math.sin(sweepPhase * 0.55 + (i % 4) * 0.6);
            const tang = 0.52 * Math.sin(orbit);
            out.x = rx * radial + tx * tang;
            out.z = rz * radial + tz * tang;
        }
        return out;
    }

    _solveSpotDirection(i, globalPhase, audioSpeedMultiplier, speedMultiplier, out, motionPhase) {
        out.x = undefined;
        out.z = undefined;
        const spot = this.spotlights?.[i];
        const motion = spot?._rigMotion || 0;
        const pattern = motion ? (motion >= 5 ? motion : motion === 1 ? 4 : motion - 1) : this.spotlightPattern;
        if (this.gashouderLighting && !(this.showDirector?.program === 'aesthetic' && this.showDirector.isDriving())) {
            return this._solveGashouderSpotDirection(
                spot, i, pattern, globalPhase, audioSpeedMultiplier, speedMultiplier, out, motionPhase);
        }
        if (pattern >= 5 && pattern <= 7) {
            const beat = this.spotlights?.[i]?._rigBeat || 0;
            const row = i % 3, side = i < 3 ? 1 : -1;
            if (pattern === 5) {
                // Eight bars per wave; the next mirrored pair follows one bar behind.
                const phase = (beat - row * 4) * Math.PI / 16;
                out.x = side * (0.38 + 0.18 * Math.sin(phase));
                out.z = -0.08 + 0.18 * Math.cos(phase);
            } else if (pattern === 6) {
                const phase = beat * Math.PI / 16 + row * Math.PI * 2 / 3;
                out.x = side * (0.42 + 0.20 * Math.sin(phase));
                out.z = (row - 1) * 0.12 + 0.12 * Math.cos(phase);
            } else {
                // Two bars to open and return, then four bars held; no pose jump at the hand-off.
                const local = ((beat - row * 8) % 24 + 24) % 24;
                const swing = local < 8 ? Math.sin(local * Math.PI / 8) ** 2 : 0;
                out.x = side * (0.32 + 0.22 * swing);
                out.z = -0.10 + 0.18 * swing;
            }
        } else if (pattern === 4) {
            const phase = (motionPhase ?? globalPhase * speedMultiplier * audioSpeedMultiplier) * 0.32;
            out.x = Math.sin(phase * (0.65 + i * 0.073) + i * 1.71) * 0.58;
            out.z = Math.cos(phase * (0.47 + i * 0.061) + i * 2.13) * 0.40;
        } else if (pattern === 1) {
            // PATTERN 1: STATIC DOWN - All lights point straight down
            out.x = 0;
            out.z = 0;
            
        } else if (pattern === 2) {
            if (this.showDirector?.program === 'aesthetic' && this.showDirector.isDriving()) {
                const beat = this.showDirector.aestheticSpotBeat(this.spotlights?.[i]?._rigBeat || 0);
                const speed = Math.min(1.4, Math.max(0.25, this.spotlightSpeed ?? 0.5));
                // A complete inward-and-back arc begins and ends vertically, never outside the truss.
                const swing = Math.sin(beat * speed * Math.PI / 16) ** 2;
                out.x = (i < 3 ? 1 : -1) * 0.9 * swing;
                out.z = 0;
                return out;
            }
            if (this.spotSequence === 5) {
                const phase = (this.spotlights?.[i]?._rigBeat || 0) * Math.PI / 24;
                out.x = (i < 3 ? 1 : -1) * (0.32 + 0.22 * Math.sin(phase));
                out.z = 0.18 * Math.cos(phase);
                return out;
            }
            // PATTERN 2: MIRROR SWEEP - Left and right sides sweep toward/away from each other
            // Creates synchronized converging (toward center) and diverging (away from center) motion
            const sweepPhase = globalPhase * speedMultiplier;
            const sweepValue = Math.sin(sweepPhase * 0.5) * 0.7; // Slower, wider sweep
            
            // Layout: Left side (i=0,1,2) at x=-8, Right side (i=3,4,5) at x=8
            // When sweepValue > 0: both sides point INWARD (converging toward center)
            // When sweepValue < 0: both sides point OUTWARD (diverging from center)
            const isLeftSide = (i < 3);
            // Left side: positive sweepValue = point right (+X toward center)
            // Right side: negative sweepValue = point left (-X toward center)
            out.x = isLeftSide ? sweepValue : -sweepValue;
            
            // Also add slight Z oscillation so beams sweep front-to-back together
            const zSweep = Math.sin(sweepPhase * 0.3) * 0.25;
            out.z = zSweep;
            
        } else if (pattern === 3) {
            // PATTERN 3: CROSSED BEAMS - Outer heads cross over the middle head
            // Each side has 3 lights: front (0,3), middle (1,4), back (2,5)
            // The front and back heads sweep across, crossing over the middle one
            const sweepPhase = globalPhase * speedMultiplier;
            const crossSweep = Math.sin(sweepPhase * 0.4) * 0.8; // Wide crossing motion
            
            const isLeftSide = (i < 3);
            const positionInGroup = i % 3; // 0=front, 1=middle, 2=back
            
            if (positionInGroup === 1) {
                // MIDDLE head: Points straight down/slightly forward - stationary anchor
                out.x = 0;
                out.z = -0.2; // Slight forward angle toward dance floor
            } else if (positionInGroup === 0) {
                // FRONT head: Sweeps from outside to inside and back
                // When crossing, it goes PAST the middle head position
                out.x = isLeftSide ? crossSweep : -crossSweep;
                out.z = -0.35 + Math.abs(crossSweep) * 0.2; // More forward when at extremes
            } else {
                // BACK head: Sweeps opposite to front (counter-phase)
                // This creates an X pattern when viewed from above
                out.x = isLeftSide ? -crossSweep : crossSweep; // Opposite of front
                out.z = 0.1 - Math.abs(crossSweep) * 0.15; // Slightly back, less when crossing
            }
            
        } else {
            // PATTERN 0: RANDOM/AUTOMATED (default) - Complex pattern cycling
            
            // SPOTLIGHT MODE CONTROL
            // Mode 0: strobe+sweep, Mode 1: sweep only, Mode 2: strobe static, Mode 3: static
            const isSweepMode = (this.spotlightMode === 0 || this.spotlightMode === 1);
            
            // SYNCHRONIZED SWEEPING: All lights sweep together continuously
            // SMOOTH pattern transitions - patterns blend into each other naturally
            // RANDOM is really an automatic sequence of flowing paths. Real yokes take
            // several seconds to cross the room; the previous phase rate made them dart
            // between targets and read as weightless, especially at high show energy.
            const sweepPhase = (motionPhase ?? globalPhase * audioSpeedMultiplier * speedMultiplier) * 0.45;
            
            // Slow pattern selector that cycles through patterns smoothly
            // Each pattern lasts ~10 seconds with smooth transitions
            const patternCycle = (sweepPhase / 10) % 7; // 0-7, smoothly increasing
            const currentPattern = Math.floor(patternCycle);
            const nextPattern = (currentPattern + 1) % 7;
            const blendFactor = patternCycle - currentPattern; // 0-1 smooth blend
            
            // MAX 45 DEGREES = tan(45°) ≈ 1.0, so out.x and out.z should be ≤ 0.6 for smooth angles
            // Calculate current and next pattern positions, then blend
            
            let dirX1 = 0, dirZ1 = 0; // Current pattern
            let dirX2 = 0, dirZ2 = 0; // Next pattern
            
            if (!isSweepMode) {
                // Static mode: use fixed positions based on spotlight index
                const staticPos = this._spotStaticPositions[i % this._spotStaticPositions.length];
                out.x = staticPos.x;
                out.z = staticPos.z;
            } else {
                // Sweep mode: calculate animated pattern positions
                // Calculate CURRENT pattern position - SLOWER for IMMERSIVE feel
                if (currentPattern === 0) {
                // Linear sweep left to right - SMOOTH
                dirX1 = Math.sin(sweepPhase * 0.6) * 0.6; // Slower (1.6 → 0.6)
                dirZ1 = -0.3;
        } else if (currentPattern === 1) {
            // Circular sweep - ELEGANT
            dirX1 = Math.sin(sweepPhase * 0.5) * 0.5; // Slower (1.2 → 0.5)
            dirZ1 = Math.cos(sweepPhase * 0.5) * 0.5;
        } else if (currentPattern === 2) {
            // Fan sweep - GENTLE
            const fanPhase = Math.sin(sweepPhase * 0.4); // Slower (1.0 → 0.4)
            dirX1 = fanPhase * 0.6;
            dirZ1 = -0.2;
        } else if (currentPattern === 3) {
            // Cross sweep - FLOWING
            dirX1 = Math.sin(sweepPhase * 0.6) * 0.5; // Slower (1.4 → 0.6)
            dirZ1 = Math.cos(sweepPhase * 0.6) * 0.5;
        } else if (currentPattern === 4) {
            // Figure-8 sweep - HYPNOTIC
            dirX1 = Math.sin(sweepPhase * 0.4) * 0.6; // Slower (1.0 → 0.4)
            dirZ1 = Math.sin(sweepPhase * 0.8) * 0.4; // Slower (2.0 → 0.8)
        } else if (currentPattern === 5) {
            // Pulse sweep - BREATHING
            const pulsePhase = Math.sin(sweepPhase * 0.3); // Slower (0.8 → 0.3)
            const angle = sweepPhase * 0.2; // Slower (0.6 → 0.2)
            dirX1 = pulsePhase * Math.cos(angle) * 0.6;
            dirZ1 = pulsePhase * Math.sin(angle) * 0.6;
        } else {
            // STROBE FLASHING - static center position
            dirX1 = 0;
            dirZ1 = 0;
        }
        
        // Calculate NEXT pattern position - SLOWER for IMMERSIVE feel
        if (nextPattern === 0) {
            dirX2 = Math.sin(sweepPhase * 0.6) * 0.6; // Slower
            dirZ2 = -0.3;
        } else if (nextPattern === 1) {
            dirX2 = Math.sin(sweepPhase * 0.5) * 0.5; // Slower
            dirZ2 = Math.cos(sweepPhase * 0.5) * 0.5;
        } else if (nextPattern === 2) {
            const fanPhase = Math.sin(sweepPhase * 0.4); // Slower
            dirX2 = fanPhase * 0.6;
            dirZ2 = -0.2;
        } else if (nextPattern === 3) {
            dirX2 = Math.sin(sweepPhase * 0.6) * 0.5; // Slower
            dirZ2 = Math.cos(sweepPhase * 0.6) * 0.5;
        } else if (nextPattern === 4) {
            dirX2 = Math.sin(sweepPhase * 0.4) * 0.6; // Slower
            dirZ2 = Math.sin(sweepPhase * 0.8) * 0.4; // Slower
        } else if (nextPattern === 5) {
            const pulsePhase = Math.sin(sweepPhase * 0.3); // Slower
            const angle = sweepPhase * 0.2; // Slower
            dirX2 = pulsePhase * Math.cos(angle) * 0.6;
            dirZ2 = pulsePhase * Math.sin(angle) * 0.6;
        } else {
            dirX2 = 0;
            dirZ2 = 0;
        }
        
                // SMOOTH BLEND between patterns - no jumps!
                out.x = dirX1 * (1 - blendFactor) + dirX2 * blendFactor;
                out.z = dirZ1 * (1 - blendFactor) + dirZ2 * blendFactor;
            } // End sweep mode else block
        } // End pattern 0 (random/automated) else block
        return out;
    }

    /** Servo-smoothed yoke (pan) and head (tilt) motion toward the beam direction. */
    _animateMovingHead(spot, direction, dtScale, limited = false) {
        if (spot.yoke && spot.head) {
            // 1. PAN (Yoke Rotation around Y)
            // Calculate target angle on XZ plane. atan2(x, z) gives angle from Z axis.
            const targetPanAngle = limited && Math.hypot(direction.x, direction.z) < 0.03
                ? spot.yoke.rotation.y : Math.atan2(direction.x, direction.z);
            
            // Handle angle wrapping for smooth pan rotation
            let panDiff = targetPanAngle - spot.yoke.rotation.y;
            if (panDiff > Math.PI) panDiff -= Math.PI * 2;
            if (panDiff < -Math.PI) panDiff += Math.PI * 2;
            const panLerpSpeed = 1 - Math.pow(1 - 0.15, dtScale);
            const panStep = panDiff * panLerpSpeed;
            const panLimit = 0.75 * dtScale / 60;
            spot.yoke.rotation.y += limited ? Math.max(-panLimit, Math.min(panLimit, panStep)) : panStep;

            // 2. TILT (Head Rotation around X)
            // Calculate target angle from vertical (down).
            // acos(-direction.y) gives 0 when pointing down (-1), PI/2 when horizontal (0).
            // We use negative angle because positive rotation moves -Y to -Z (Back),
            // but we want to move -Y to +Z (Forward) relative to the Yoke.
            const targetTiltAngle = -Math.acos(Math.max(-1, Math.min(1, -direction.y)));
            const tiltLerpSpeed = 1 - Math.pow(1 - 0.12, dtScale);
            const tiltStep = (targetTiltAngle - spot.head.rotation.x) * tiltLerpSpeed;
            const tiltLimit = 0.5 * dtScale / 60;
            spot.head.rotation.x += limited ? Math.max(-tiltLimit, Math.min(tiltLimit, tiltStep)) : tiltStep;
            
            // Lens and bezel are children of the head and move automatically.
        } else if (spot.fixture) {
            // Fallback for legacy fixtures (if any)
            if (!spot._targetPoint) spot._targetPoint = new BABYLON.Vector3();
            direction.scaleToRef(8, spot._targetPoint);
            spot.basePos.addToRef(spot._targetPoint, spot._targetPoint);
            spot.fixture.lookAt(spot._targetPoint);
        }
    }

    /**
     * Materials only shade ambient + the first maxLights-1 spots. Copy the
     * strongest surface-hitting heads into those slots from the per-frame
     * snapshot so a bright beam on spot4 still lights the floor it hits.
     * Never enables or disables a light.
     */
    _bindPhotometricSlots() {
        const spots = this.spotlights;
        if (!spots || spots.length < 2) return;
        const slots = Math.max(1, (this.maxLights || 3) - 1);
        if (!this._photometricOrder || this._photometricOrder.length < spots.length) {
            this._photometricOrder = new Array(spots.length);
        }
        const order = this._photometricOrder;
        const n = spots.length;
        for (let i = 0; i < n; i++) order[i] = i;
        for (let i = 1; i < n; i++) {
            const key = order[i];
            const keyScore = spots[key]._shadeScore || 0;
            let j = i - 1;
            while (j >= 0 && (spots[order[j]]._shadeScore || 0) < keyScore) {
                order[j + 1] = order[j];
                j--;
            }
            order[j + 1] = key;
        }
        for (let s = 0; s < slots && s < n; s++) {
            const src = spots[order[s]];
            const dst = spots[s].light;
            if (!src || !src._photoPos || !dst || !dst.position || !dst.direction) continue;
            dst.position.copyFrom(src._photoPos);
            dst.direction.copyFrom(src._photoDir);
            if (src._photoDiffuse && dst.diffuse) dst.diffuse.copyFrom(src._photoDiffuse);
            if (src._photoSpecular && dst.specular) dst.specular.copyFrom(src._photoSpecular);
            dst.intensity = src._photoIntensity || 0;
            if (src._photoAngle != null) dst.angle = src._photoAngle;
            if (src._photoRange != null) dst.range = src._photoRange;
            if (src._photoExponent != null) dst.exponent = src._photoExponent;
        }
    }

    /** Emission point and the first surface (floor or wall) the beam centreline hits. */
    _resolveSpotSurfaceHit(spot, direction) {
        // Get the actual world position of the light emission point (lens position)
        // This correctly accounts for head tilt and rotation
        if (!spot._emissionPoint) {
            spot._emissionPoint = new BABYLON.Vector3();
            spot._lensOffset = new BABYLON.Vector3(0, -0.28, 0);
            spot._lensFaceOffset = new BABYLON.Vector3(0, -0.011, 0);
            spot._transformedLensOffset = new BABYLON.Vector3();
            spot._surfaceIntersection = new BABYLON.Vector3();
            spot._scaledDirection = new BABYLON.Vector3();
            spot._beamMidpoint = new BABYLON.Vector3();
        }
        const emissionPoint = spot._emissionPoint;
        if (spot.lens) {
            // Rotations changed earlier in this frame, before Babylon's scene render updates its world matrices.
            if (spot.yoke) spot.yoke.computeWorldMatrix(true);
            if (spot.head) spot.head.computeWorldMatrix(true);
            const lensWorld = spot.lens.computeWorldMatrix(true);
            BABYLON.Vector3.TransformCoordinatesToRef(spot._lensFaceOffset, lensWorld, emissionPoint);
            spot._spotPoseGeneration = this._spotRenderBatchGeneration;
        } else if (spot.head) {
            // Fallback: Get head's world position and transform lens offset by rotation
            const headPos = spot.head.getAbsolutePosition();
            // Transform offset by head's world rotation matrix
            const headWorldMatrix = spot.head.getWorldMatrix();
            BABYLON.Vector3.TransformNormalToRef(
                spot._lensOffset,
                headWorldMatrix,
                spot._transformedLensOffset
            );
            headPos.addToRef(spot._transformedLensOffset, emissionPoint);
        } else {
            emissionPoint.copyFrom(spot.basePos);
        }
        const surfaceIntersection = spot._surfaceIntersection;
        
        if (this.venueId === 'gashouder') {
            return this._resolveGashouderSpotSurfaceHit(spot, direction, emissionPoint, surfaceIntersection);
        }

        // Calculate where beam centerline intersects surfaces (floor and walls)
        // Use closest intersection for pool positioning
        let centerDistanceToSurface;
        let hitSurface = 'floor'; // 'floor', 'backWall', 'leftWall', 'rightWall'
        let surfaceBounds = null;
        
        // Club optical boundaries. Sourced from ROOM_INTERIOR (01-core.js) when available,
        // plus elevated horizontal venue surfaces (mezzanine deck, DJ table/riser, bar counter)
        // so beams terminate on the real structure instead of passing through to y = 0.
        const bounds = this.roomInterior || (typeof ROOM_INTERIOR !== 'undefined' ? ROOM_INTERIOR : ROOM_BOUNDS);
        const BACK_WALL_Z = bounds.z.min;
        const LEFT_WALL_X = bounds.x.min;
        const RIGHT_WALL_X = bounds.x.max;
        
        // Calculate distances to each surface (only if beam is heading toward it)
        let distToFloor = Infinity;
        let distToBackWall = Infinity;
        let distToLeftWall = Infinity;
        let distToRightWall = Infinity;
        
        // Horizontal surface intersections (floor and elevated decks/counters when pointing down)
        if (direction.y < -0.01) {
            const invNegY = -1 / direction.y;
            distToFloor = emissionPoint.y * invNegY;
            // Mezzanine deck (y = 3.0), DJ table (y = 1.42), bar counter (y = 1.1), DJ riser (y = 0.5);
            // other venues publish their own raised surfaces.
            const slabs = this.opticalSlabs || window.VRClubOpticalSlabs || SPOT_FALLBACK_SLABS;
            for (const slab of slabs) {
                if (emissionPoint.y <= slab.top) continue;
                const t = (emissionPoint.y - slab.top) * invNegY;
                if (t <= 0 || t >= distToFloor) continue;
                const hx = emissionPoint.x + direction.x * t;
                const hz = emissionPoint.z + direction.z * t;
                if (hx >= slab.x0 && hx <= slab.x1 && hz >= slab.z0 && hz <= slab.z1) {
                    distToFloor = t;
                    surfaceBounds = slab;
                }
            }
        }
        
        // Back wall intersection (beam pointing back/negative Z)
        if (direction.z < -0.01) {
            distToBackWall = (emissionPoint.z - BACK_WALL_Z) / Math.abs(direction.z);
        }
        
        // Left wall intersection (beam pointing left/negative X)
        if (direction.x < -0.01) {
            distToLeftWall = (emissionPoint.x - LEFT_WALL_X) / Math.abs(direction.x);
        }
        
        // Right wall intersection (beam pointing right/positive X)
        if (direction.x > 0.01) {
            distToRightWall = (RIGHT_WALL_X - emissionPoint.x) / direction.x;
        }
        
        // Find closest surface hit
        centerDistanceToSurface = distToFloor;
        hitSurface = 'floor';
        
        if (distToBackWall < centerDistanceToSurface && distToBackWall > 0) {
            centerDistanceToSurface = distToBackWall;
            hitSurface = 'backWall';
        }
        if (distToLeftWall < centerDistanceToSurface && distToLeftWall > 0) {
            centerDistanceToSurface = distToLeftWall;
            hitSurface = 'leftWall';
        }
        if (distToRightWall < centerDistanceToSurface && distToRightWall > 0) {
            centerDistanceToSurface = distToRightWall;
            hitSurface = 'rightWall';
        }
        
        // Cap at reasonable maximum
        if (centerDistanceToSurface === Infinity || centerDistanceToSurface > 20) {
            centerDistanceToSurface = 15;
        }
        
        // Calculate intersection point
        direction.scaleToRef(centerDistanceToSurface, spot._scaledDirection);
        emissionPoint.addToRef(spot._scaledDirection, surfaceIntersection);
        
        const hit = spot._surfaceHit || (spot._surfaceHit = {});
        hit.centerDistanceToSurface = centerDistanceToSurface;
        hit.hitSurface = hitSurface;
        hit.emissionPoint = emissionPoint;
        hit.surfaceIntersection = surfaceIntersection;
        hit.surfaceBounds = hitSurface === 'floor' ? surfaceBounds : null;
        return hit;
    }

    _resolveGashouderSpotSurfaceHit(spot, direction, emissionPoint, surfaceIntersection) {
        const hit = spot._surfaceHit || (spot._surfaceHit = {});
        const ray = spot._gashouderRayHit || (spot._gashouderRayHit = {});
        if (!this._intersectRoomInterior(
            emissionPoint.x, emissionPoint.y, emissionPoint.z,
            direction.x, direction.y, direction.z, ray
        )) {
            hit.centerDistanceToSurface = 0;
            hit.hitSurface = 'floor';
            hit.emissionPoint = emissionPoint;
            hit.surfaceIntersection = surfaceIntersection;
            hit.surfaceBounds = null;
            return hit;
        }

        let distance = ray.t;
        let hitSurface = ray.ny < -0.5 ? 'ceiling'
            : Math.abs(ray.nx) + Math.abs(ray.nz) > 0.5 ? 'curvedWall' : 'floor';
        let surfaceBounds = null;
        const stage = window.GASHOUDER_VENUE.stage;
        const candidates = spot._gashouderSpotSurfaces || (spot._gashouderSpotSurfaces = [
            {
                y: stage.height,
                x0: stage.x - stage.width / 2,
                x1: stage.x + stage.width / 2,
                z0: stage.z - stage.depth / 2,
                z1: stage.z + stage.depth / 2
            },
            {
                y: stage.consoleTop,
                x0: stage.x - 2.25,
                x1: stage.x + 2.25,
                z0: stage.consoleZ - 0.6,
                z1: stage.consoleZ + 0.6
            }
        ]);
        if (direction.y < -1e-6) {
            for (const candidate of candidates) {
                if (emissionPoint.y <= candidate.y) continue;
                const t = (candidate.y - emissionPoint.y) / direction.y;
                const x = emissionPoint.x + direction.x * t;
                const z = emissionPoint.z + direction.z * t;
                if (t <= 0 || t > distance + 1e-6 || x < candidate.x0 || x > candidate.x1 ||
                    z < candidate.z0 || z > candidate.z1) continue;
                distance = t;
                hitSurface = 'floor';
                surfaceBounds = candidate;
            }
        }

        direction.scaleToRef(distance, spot._scaledDirection);
        emissionPoint.addToRef(spot._scaledDirection, surfaceIntersection);
        hit.centerDistanceToSurface = distance;
        hit.hitSurface = hitSurface;
        hit.emissionPoint = emissionPoint;
        hit.surfaceIntersection = surfaceIntersection;
        hit.surfaceBounds = hitSurface === 'floor' ? surfaceBounds : null;
        hit.surfaceNormal = spot._surfaceNormal || (spot._surfaceNormal = new BABYLON.Vector3());
        hit.surfaceNormal.set(ray.nx, ray.ny, ray.nz);
        return hit;
    }

    /**
     * Beam geometry: emission point, first surface hit, length/extension, transform,
     * clip plane and texture scroll. Returns the per-spot geometry record the
     * appearance and light-pool passes read.
     */
    _updateSpotBeamGeometry(spot, _i, direction, _time, _dtScale, _speedMultiplier) {
        const hit = this._resolveSpotSurfaceHit(spot, direction);
        const { centerDistanceToSurface, hitSurface, emissionPoint, surfaceIntersection, surfaceBounds } = hit;
        const bounds = this.roomInterior || (typeof ROOM_INTERIOR !== 'undefined' ? ROOM_INTERIOR : ROOM_BOUNDS);
        const BACK_WALL_Z = bounds.z.min;
        const LEFT_WALL_X = bounds.x.min;
        const RIGHT_WALL_X = bounds.x.max;

        // HYPERREALISTIC BEAM: Extend beam PAST floor so cone edges touch floor
        // 
        // When a cone is tilted, the "uphill" edge of the cone needs to travel
        // further to reach the floor. We extend the beam past the floor intersection
        // so ALL edges of the cone touch the floor.
        //
        // HYPERREALISTIC BEAM: Extend past floor so cone edges touch, then clip
        // When a cone hits floor at angle, the "uphill" edge needs to travel further
        //
        // Base beam length from emission to surface intersection (centerline)
        const centerBeamLength = centerDistanceToSurface;
        
        // Calculate tilt angle (used for extension and pool ellipse)
        const cosTheta = Math.abs(direction.y);
        const sinTheta = Math.sqrt(1 - cosTheta * cosTheta);
        const tanTheta = cosTheta > 0.1 ? sinTheta / cosTheta : 0;
        
        // The beam's wide end keeps its authored surface diameter at every throw distance.
        const beamFloorDiameter = spot.beamFloorDiameter || 2.0;
        const coneRadius = beamFloorDiameter * 0.5;
        const baseScale = 1.0;
        
        // Extension needed for uphill edge to reach surface: r * tan(θ)
        // For floor: extends cone past floor so edges touch
        // For walls: extend slightly so beam visually connects to wall surface
        let uphillExtension;
        if (hitSurface === 'floor') {
            uphillExtension = coneRadius * tanTheta;
        } else {
            // Wall hits: extend beam slightly past wall for visual connection
            // Use perpendicular angle to the wall for extension calc
            let wallCos = hitSurface === 'backWall' ? Math.abs(direction.z) : Math.abs(direction.x);
            if ((hitSurface === 'curvedWall' || hitSurface === 'ceiling') && hit.surfaceNormal) {
                wallCos = Math.abs(BABYLON.Vector3.Dot(direction, hit.surfaceNormal));
            }
            const wallTan = wallCos > 0.1 ? Math.sqrt(1 - wallCos * wallCos) / wallCos : 0;
            uphillExtension = coneRadius * wallTan * 0.5; // Half extension for walls
        }
        
        // BEAM LENGTH: Extend past surface so cone edges visually touch
        const maxBeamLength = this.venueId === 'gashouder'
            ? window.GASHOUDER_VENUE.dimensions.diameter + window.GASHOUDER_VENUE.dimensions.centreHeight
            : 18;
        const beamLength = Math.min(maxBeamLength, Math.max(2, centerBeamLength + uphillExtension));
        
        // Store beamLength on spot for pool calculations
        spot.currentBeamLength = beamLength;
        
        // Position beam: Cylinder is centered at its origin
        // After rotation, one end will be at emission point, other past floor
        // 
        // BABYLON cylinder: local +Y is "top" (diameterTop), local -Y is "bottom" (diameterBottom)
        // We created: diameterTop=2.0 (wide), diameterBottom=0.2 (narrow)
        // We want: wide end toward/past floor, narrow end at fixture (emission point)
        // So: local +Y should point TOWARD FLOOR (same as direction)
        //
        // Cylinder extends from center: -height/2 to +height/2 in local Y
        // After scaling.y = beamLength: from -beamLength/2 to +beamLength/2
        // After rotation (local +Y = direction):
        //   - Local +Y end (wide) is at: center + direction * beamLength/2 
        //   - Local -Y end (narrow) is at: center - direction * beamLength/2 (should be at emission)
        //
        // So center should be at: emissionPoint + direction * beamLength/2
        const beamMidpoint = spot._beamMidpoint;
        beamMidpoint.set(
            emissionPoint.x + direction.x * (beamLength * 0.5),
            emissionPoint.y + direction.y * (beamLength * 0.5),
            emissionPoint.z + direction.z * (beamLength * 0.5)
        );
        
        // Position beam at calculated midpoint
        spot.beam.position.copyFrom(beamMidpoint);
        
        // Orient beam to point from emission toward floor
        // The cylinder's local +Y points "up". We rotate it so +Y aligns with our direction.
        // But we want narrow end (diameterBottom) at emission, wide end (diameterTop) at floor.
        // Cylinder is created with diameterTop=2.0 (wide), diameterBottom=0.2 (narrow)
        // Default: +Y is top (wide). We need +Y to point TOWARD floor (where wide end should be).
        // direction points FROM emission TOWARD floor - that's exactly what we want for +Y!
        
        // Use lookAt toward floor intersection, then rotate 90° to align cylinder axis
        // Actually, easier: compute rotation directly from direction vector
        // Cylinder: diameterTop=2.0 (wide), diameterBottom=0.2 (narrow)
        // We want WIDE end at FLOOR, NARROW end at fixture
        // So cylinder +Y (diameterTop) should point TOWARD floor (same as direction)
        // QC O5: pool the rotation axis + per-spot rotation quaternion so we
        // don't allocate ~480 objects/sec across the 6 spotlights.
        this.vecPool.up.set(0, 1, 0);
        // atan2 retains precision near vertical without an out-of-range acos.
        const spotDot = Math.min(1, Math.max(-1, BABYLON.Vector3.Dot(direction, this.vecPool.up)));
        BABYLON.Vector3.CrossToRef(this.vecPool.up, direction, this.vecPool.spotAxis);
        const axisLen = this.vecPool.spotAxis.length();
        const angle = Math.atan2(axisLen, spotDot);

        if (axisLen > 1e-8) {
            this.vecPool.spotAxis.scaleInPlace(1 / axisLen); // normalize in place
            if (!spot._rotQuat) spot._rotQuat = new BABYLON.Quaternion();
            BABYLON.Quaternion.RotationAxisToRef(this.vecPool.spotAxis, angle, spot._rotQuat);
            spot.beam.rotationQuaternion = spot._rotQuat;
        } else if (direction.y > 0) {
            // Pointing up (away from floor) - no flip needed (narrow end up is correct)
            spot.beam.rotationQuaternion = this._quatIdentity;
        } else {
            // Pointing straight down - FLIP 180° so wide end (diameterTop) goes to floor
            spot.beam.rotationQuaternion = this._quatFlipX;
        }
        
        // UPDATE BEAM LENGTH
        spot.beam.scaling.y = beamLength;
        
        // HYPERREALISTIC: Update clip plane based on hit surface
        // This hides any part of the beam that extends past the surface.
        //
        // Convention (StandardMaterial clipPlane4): a fragment is DISCARDED where
        //   N·worldPos + d > 0
        // So for each surface we pick (N, d) such that the half-space we want to
        // hide (the side past the surface) evaluates positive.
        //
        // BUG HISTORY: previous version used `-WALL + 0.01` for d which only
        // produces a sane plane when WALL is positive (right wall). For walls
        // at negative coordinates (left wall, back wall) the sign flipped and
        // the entire beam got clipped — visible as left-side beams disappearing
        // when aimed at the side wall.
        if (spot.beamMat) {
            const EPS = 0.01;
            // Lazy-init per-spot cached planes (one allocation total instead of one per frame)
            if (!spot._clipPlanes) {
                spot._clipPlanes = {
                    floor:     new BABYLON.Plane(0, -1, 0, EPS),
                    backWall:  new BABYLON.Plane(0, 0, -1, BACK_WALL_Z - EPS),
                    leftWall:  new BABYLON.Plane(-1, 0, 0, LEFT_WALL_X - EPS),
                    rightWall: new BABYLON.Plane(1, 0, 0, -RIGHT_WALL_X - EPS),
                    curvedWall: new BABYLON.Plane(0, 0, 0, 0),
                    ceiling: new BABYLON.Plane(0, 0, 0, 0)
                };
            }
            if (hitSurface === 'floor' && surfaceIntersection) {
                spot._clipPlanes.floor.d = (surfaceIntersection.y || 0) + EPS;
            }
            const clip = spot._clipPlanes[hitSurface] || spot._clipPlanes.floor;
            if ((hitSurface === 'curvedWall' || hitSurface === 'ceiling') && hit.surfaceNormal && surfaceIntersection) {
                const normal = hit.surfaceNormal;
                clip.normal.set(-normal.x, -normal.y, -normal.z);
                clip.d = normal.x * surfaceIntersection.x + normal.y * surfaceIntersection.y +
                    normal.z * surfaceIntersection.z - EPS;
            }
            spot.beamMat.clipPlane4 = clip;
            if (spot.prismMat) spot.prismMat.clipPlane4 = spot.beamMat.clipPlane4;
        }
        
        // REMOVED: Old local positioning code (now using world space)
        // Beam is positioned at beamMidpoint with quaternion rotation above
        
        // Scale beam: X/Z control diameter, Y controls length
        spot.beam.scaling.x = baseScale;
        spot.beam.scaling.z = baseScale;
        
        const g = spot._beamGeom || (spot._beamGeom = {});
        g.cosTheta = cosTheta;
        g.beamMidpoint = beamMidpoint;
        g.beamLength = beamLength;
        g.baseScale = baseScale;
        g.surfaceDiameter = beamFloorDiameter;
        g.centerBeamLength = centerBeamLength;
        g.hitSurface = hitSurface;
        g.surfaceIntersection = surfaceIntersection;
        g.surfaceBounds = surfaceBounds;
        return g;
    }

    /** Beam visibility (strobe), glow beam and emissive colour/alpha. Returns the per-spot beam state. */
    _updateSpotBeamAppearance(spot, i, time, globalPhase, audioSpeedMultiplier, g) {
        const { beamMidpoint, beamLength, baseScale } = g;
        const master = (this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity))) *
            (Number.isFinite(this.spotBrightness) ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.spotBrightness)) : 1) *
            (spot._rigLevel == null ? 1 : spot._rigLevel);
        // UPDATE GLOW BEAM - Match main beam positioning (unparent and world space)
        // Beam visibility and color - HYPERREALISTIC with subtle variation + FLASHING
        // Strobe is controlled by both toggle button AND spotlight mode
        // Strobe is active when: button is on AND mode includes strobe (0 or 2)
        const isStrobeMode = (this.spotlightMode === 0 || this.spotlightMode === 2);
        const isStrobeEnabled = !this.photosensitiveSafeMode && this.spotStrobeActive && isStrobeMode;
        
        let beamVisible = this.lightsActive && master > 0.001;
        if (isStrobeEnabled) {
            beamVisible = beamVisible && this._sampleSpotFlash(time, audioSpeedMultiplier);
        }
        
        // Store beamVisible on spot for fixture sync
        spot.beamVisible = beamVisible;

        // Physics-based surface brightness (Lambert x inverse-square). Starts at 1.0
        // here and is refined by _updateSpotLightPool() (st.physicsIntensity), which
        // the pool pass refines. Stays 1.0 on frames where the beam misses a surface.
        const physicsIntensity = typeof this._fixturePhotometricGain === 'function'
            ? this._fixturePhotometricGain(beamLength, g.cosTheta) : 1;

        const prismActive = !!this.spotPrismActive && !!spot.prism;
        // A faint version of the ordinary cone fills the gaps without obscuring the prism rays.
        spot.beam.visibility = beamVisible ? (prismActive ? 0.25 : 1.0) : 0;
        if (spot.prism) {
            spot.prism.isVisible = prismActive;
            spot.prism.visibility = beamVisible ? 1.0 : 0;
            if (prismActive) {
                spot.prism.position.copyFrom(spot.beam.position);
                spot.prism.rotationQuaternion.copyFrom(spot.beam.rotationQuaternion);
                spot.prism.scaling.copyFrom(spot.beam.scaling);
            }
        }
        
        // Update beamGlow - Match main beam world-space positioning
        if (spot.beamGlow) {
            // Unparent if needed
            if (spot.beamGlow.parent) {
                spot.beamGlow.setParent(null);
            }
            // Match main beam position and rotation exactly
            spot.beamGlow.position.copyFrom(beamMidpoint);
            // QC O5: pooled quat + copyFrom instead of clone() per frame
            if (!spot._beamGlowQuat) spot._beamGlowQuat = new BABYLON.Quaternion();
            spot._beamGlowQuat.copyFrom(spot.beam.rotationQuaternion);
            spot.beamGlow.rotationQuaternion = spot._beamGlowQuat;
            spot.beamGlow.scaling.y = beamLength;
            spot.beamGlow.scaling.x = baseScale;
            spot.beamGlow.scaling.z = baseScale;
            
            // CRITICAL: Sync glow visibility with strobe/beam visibility
            spot.beamGlow.visibility = beamVisible ? 1.0 : 0;
            // Keep the glow on the physical head's colour and level.
            if (!spot._beamGlowEmisBuf) spot._beamGlowEmisBuf = new BABYLON.Color3();
            (spot._rigColor || this.currentSpotColor).scaleToRef(
                0.15 * master * Math.sqrt(physicsIntensity), spot._beamGlowEmisBuf);
            spot.beamGlowMat.emissiveColor = spot._beamGlowEmisBuf;
        }
        // Remember whether the beam is currently lit. The authoritative
        // `spot.light.intensity` write happens ~350 lines below; assigning it
        // here was dead in every case, which is why the strobe modes flashed
        // the beam mesh and the pool while the SpotLight stayed pinned at ~18
        // and the floor never actually went dark between flashes.
        spot.beamVisible = beamVisible;
        
        // The additive cone carries the palette colour directly; visibility belongs
        // in alpha so its core stays defined instead of washing into a soft glow.
        const spotColor = spot._rigColor || this.currentSpotColor;
        if (!spot._beamEmisBuf) spot._beamEmisBuf = new BABYLON.Color3(0, 0, 0);
        spotColor.scaleToRef(master, spot._beamEmisBuf);
        spot.beamMat.emissiveColor = spot._beamEmisBuf;
        
        // CRITICAL: Store the actual beam color for fixture sync (BASE color, not scaled)
        // This ensures fixture uses EXACT same color as beam
        spot.currentBeamColor = spotColor;
        
        const smokeNow = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1);
        const medium = Math.min(1, Math.max(0,
            spot._mediumDensity == null ? 0.5 * (0.2 + 0.8 * smokeNow) : spot._mediumDensity));
        const hazeVisibility = 0.35 + 0.65 * medium;
        const coneAngle = spot.light && Number.isFinite(spot.light.angle)
            ? spot.light.angle
            : Math.PI / 6;
        const narrowGain = Math.min(1.5, Math.max(0.75, 1.6 - coneAngle * 1.6));
        const venueBeamBoost = this.gashouderLighting ? 1.25 : 1.0;
        spot.beamMat.alpha = beamVisible
            ? Math.min(0.99, hazeVisibility * 0.55 * narrowGain * venueBeamBoost * Math.sqrt(physicsIntensity) *
                (1 + (this.kickPulse || 0) * 0.25))
            : 0;
        if (spot.prismMat) {
            spotColor.scaleToRef(master, spot.prismMat.emissiveColor);
            // Thirteen feathered shafts overlap in projection; keep their measured total near the unsplit cone.
            spot.prismMat.alpha = spot.beamMat.alpha * 0.35;
        }
        
        const st = spot._beamState || (spot._beamState = {});
        st.beamVisible = beamVisible;
        st.physicsIntensity = physicsIntensity;
        st.spotColor = spotColor;
        st.master = master;
        return st;
    }

    /** Floor/wall light pool projected where the beam lands; updates st.physicsIntensity. */
    _updateSpotLightPool(spot, i, direction, time, g, st) {
        const { centerBeamLength, hitSurface, surfaceIntersection } = g;
        const { beamVisible, spotColor } = st;
        const master = st.master == null ? 1 : st.master;
        let { physicsIntensity } = st;
        // Update HYPERREALISTIC floor light pool - Physics-accurate projection
        if (spot.lightPool) {
            if (this.lightsActive && beamVisible) {
                // === PHYSICS-ACCURATE ELLIPTICAL PROJECTION ===
                // The beam mesh is a cone with:
                //   - diameterTop = 2.0m (at the wide end)
                //   - diameterBottom = 0.2m (at fixture lens)
                //   - height = beamLength (scaled dynamically)
                // The pool should match the beam's floor intersection exactly
                
                // The pool matches the beam's fixed wide-end diameter.
                const meshFloorDiameter = spot.beamFloorDiameter || 2.0;
                const beamDiameterAtFloor = meshFloorDiameter;
                
                // === ELLIPSE GEOMETRY ===
                // When beam hits floor at angle θ from vertical:
                // Minor axis = beam diameter (perpendicular to tilt)
                // Major axis = beam diameter / cos(θ) (along tilt direction)
                const cosIncident = Math.abs(direction.y);
                const ellipseStretch = 1.0 / Math.max(0.15, cosIncident);
                
                // Clamp stretch to prevent extreme ellipses at very shallow angles
                const clampedStretch = Math.min(5.0, ellipseStretch);
                
                // Pool radii: add 15% for soft penumbra edges
                const minorRadius = (beamDiameterAtFloor * 0.5) * 1.15;
                const majorRadius = minorRadius * clampedStretch;
                
                // Tilt direction on XZ plane
                const tiltDirX = direction.x;
                const tiltDirZ = direction.z;
                const tiltMagnitude = Math.sqrt(tiltDirX * tiltDirX + tiltDirZ * tiltDirZ);
                
                // === LAMBERT'S COSINE LAW ===
                // Irradiance on surface = I₀ * cos(θ)
                // Light spreads over larger area at steeper angles → dimmer
                // The cone, pool and real SpotLight share this one photometric model.
                physicsIntensity = (typeof this._fixturePhotometricGain === 'function'
                    ? this._fixturePhotometricGain(centerBeamLength, cosIncident) : 1) * master;
                
                // Subtle atmospheric shimmer (dust particles in beam)
                const shimmer = 1.0 + Math.sin(time * 1.8 + i * 0.9) * 0.05;
                
                // === POSITION POOL AT ACTUAL SURFACE INTERSECTION ===
                // The pool appears where the beam hits the surface (floor or wall)
                // Position and orientation depend on which surface was hit
                
                // Store hit surface for reference
                spot.hitSurface = hitSurface;
                
                this._placeSpotPool(spot, direction, hitSurface, surfaceIntersection, minorRadius, majorRadius, tiltDirX, tiltDirZ, tiltMagnitude);
                spot.lightPool.setEnabled?.(true);
                spot.lightPool.visibility = 1.0;
                spot.lightPool.isVisible = true;
                
                // === POOL MATERIAL - Physics-based brightness ===
                // Make pool clearly visible on the surface
                // Wall hits get boosted brightness since wall materials are darker
                const surfaceBrightnessBoost = (hitSurface === 'floor') ? 1.0 : 1.6;
                const poolLimit = hitSurface === 'floor' ? 1.25 : 1.5;
                const poolBrightness = this.venueId === 'gashouder'
                    ? Math.min(poolLimit, 2.2 * physicsIntensity * shimmer * surfaceBrightnessBoost)
                    : 3.4 * physicsIntensity * shimmer * surfaceBrightnessBoost;
                if (spot.poolMat) {
                    if (!spot._poolEmisBuf) spot._poolEmisBuf = new BABYLON.Color3(0, 0, 0);
                    VRClubAnimationFixtures._scaleHueTruePoolColor(spotColor, poolBrightness, spot._poolEmisBuf);
                    spot.poolMat.emissiveColor = spot._poolEmisBuf;
                    // Higher alpha on walls for better visibility against dark surfaces
                    const basePoolAlpha = (hitSurface === 'floor') ? 0.85 : 0.95;
                    spot.poolMat.alpha = basePoolAlpha * Math.min(1.0, physicsIntensity);
                }
                
                // === POOL LIGHT (if enabled) ===
                if (spot.poolLight) {
                    // Position based on hit surface
                    if (hitSurface === 'floor') {
                        spot.poolLight.position.set(
                            surfaceIntersection.x,
                            (surfaceIntersection.y || 0) + 0.4,
                            surfaceIntersection.z
                        );
                    } else {
                        // For walls, offset light slightly in front of surface
                        spot.poolLight.position.copyFrom(surfaceIntersection);
                        if (hitSurface === 'backWall') spot.poolLight.position.z += 0.5;
                        else if (hitSurface === 'leftWall') spot.poolLight.position.x += 0.5;
                        else if (hitSurface === 'rightWall') spot.poolLight.position.x -= 0.5;
                        else if (hitSurface === 'curvedWall' && spot._surfaceHit?.surfaceNormal) {
                            const normal = spot._surfaceHit.surfaceNormal;
                            spot.poolLight.position.x += normal.x * 0.5;
                            spot.poolLight.position.y += normal.y * 0.5;
                            spot.poolLight.position.z += normal.z * 0.5;
                        }
                    }
                    // Scale into per-spot buffers. `.clone()` + `.scale()` here
                    // allocated two Color3 per spotlight per frame (~720/sec).
                    if (!spot._poolDiffuseBuf) {
                        spot._poolDiffuseBuf = new BABYLON.Color3(0, 0, 0);
                        spot._poolSpecBuf = new BABYLON.Color3(0, 0, 0);
                    }
                    spot._poolDiffuseBuf.copyFrom(spotColor);
                    spotColor.scaleToRef(0.25, spot._poolSpecBuf);
                    spot.poolLight.diffuse = spot._poolDiffuseBuf;
                    spot.poolLight.specular = spot._poolSpecBuf;
                    spot.poolLight.intensity = 3.5 * physicsIntensity * shimmer;
                    spot.poolLight.range = majorRadius * 2.0;
                    spot.poolLight.setEnabled(true);
                }
                
                // === OUTER GLOW (penumbra scatter) ===
                // HYPERREALISTIC: Wall hits produce larger scatter halos (rough surface diffusion)
                this._updateSpotPoolGlow(spot, hitSurface, minorRadius, majorRadius, tiltMagnitude, physicsIntensity, shimmer, spotColor);
                if (hitSurface === 'floor' && g.surfaceBounds) {
                    const b = g.surfaceBounds;
                    const clearance = Math.max(0, Math.min(surfaceIntersection.x - b.x0, b.x1 - surfaceIntersection.x,
                        surfaceIntersection.z - b.z0, b.z1 - surfaceIntersection.z));
                    const poolScale = Math.min(1, clearance / majorRadius);
                    spot.lightPool.scaling.x *= poolScale;
                    spot.lightPool.scaling.y *= poolScale;
                    if (spot.lightPoolGlow) {
                        const glowScale = Math.min(1, clearance / (majorRadius * 2.2 * 1.5));
                        spot.lightPoolGlow.scaling.x *= glowScale;
                        spot.lightPoolGlow.scaling.y *= glowScale;
                    }
                }
                
            } else {
                // CRITICAL: Hide floor pools immediately when lights turn off or flashing off
                spot.lightPool.visibility = 0;
                spot.lightPool.isVisible = false;
                spot.lightPool.setEnabled?.(false);
                if (spot.lightPoolGlow) {
                    spot.lightPoolGlow.visibility = 0;
                    spot.lightPoolGlow.isVisible = false;
                    spot.lightPoolGlow.setEnabled?.(false);
                }
                // Disable pool light when beam is off
                if (spot.poolLight) spot.poolLight.setEnabled(false);
            }
        }
        
        st.physicsIntensity = physicsIntensity;
    }

    /** Position and orient the light pool on the floor or wall the beam hits. */
    _placeSpotPool(spot, direction, hitSurface, surfaceIntersection, minorRadius, majorRadius, tiltDirX, tiltDirZ, tiltMagnitude) {
        const bounds = this.roomInterior || (typeof ROOM_INTERIOR !== 'undefined' ? ROOM_INTERIOR : ROOM_BOUNDS);
        const BACK_WALL_Z = bounds.z.min;
        const LEFT_WALL_X = bounds.x.min;
        const RIGHT_WALL_X = bounds.x.max;
        if (hitSurface === 'floor') {
            // Floor or elevated horizontal surface hit - pool lies flat on surface
            spot.lightPool.position.set(
                surfaceIntersection.x,
                (surfaceIntersection.y || 0) + 0.004, // Just above surface (prevent z-fighting)
                surfaceIntersection.z
            );
            spot.lightPool.rotation.x = Math.PI / 2; // Flat on floor
            spot.lightPool.rotation.z = 0;
            
            // Ellipse orientation for tilted beams on floor
            if (tiltMagnitude > 0.03) {
                const poolRotation = Math.atan2(tiltDirX, tiltDirZ);
                spot.lightPool.rotation.y = poolRotation;
                spot.lightPool.scaling.set(minorRadius, majorRadius, 1);
            } else {
                spot.lightPool.rotation.y = 0;
                spot.lightPool.scaling.set(minorRadius, minorRadius, 1);
            }
        } else if (hitSurface === 'backWall') {
            // Back wall hit - pool is vertical facing forward (+Z)
            spot.lightPool.position.set(
                surfaceIntersection.x,
                surfaceIntersection.y,
                BACK_WALL_Z + 0.01 // Just in front of wall
            );
            spot.lightPool.rotation.x = 0; // Vertical
            spot.lightPool.rotation.y = 0; // Facing forward
            spot.lightPool.rotation.z = 0;
            
            // Ellipse stretches vertically when hitting wall at angle
            const wallStretch = 1.0 / Math.max(0.15, Math.abs(direction.z));
            const clampedWallStretch = Math.min(5.0, wallStretch);
            spot.lightPool.scaling.set(minorRadius, minorRadius * clampedWallStretch, 1);
        } else if (hitSurface === 'leftWall') {
            // Left wall hit - pool is vertical facing right (+X)
            spot.lightPool.position.set(
                LEFT_WALL_X + 0.01, // Just in front of wall
                surfaceIntersection.y,
                surfaceIntersection.z
            );
            spot.lightPool.rotation.x = 0;
            spot.lightPool.rotation.y = Math.PI / 2; // Facing right
            spot.lightPool.rotation.z = 0;
            
            const wallStretch = 1.0 / Math.max(0.15, Math.abs(direction.x));
            const clampedWallStretch = Math.min(5.0, wallStretch);
            spot.lightPool.scaling.set(minorRadius, minorRadius * clampedWallStretch, 1);
        } else if (hitSurface === 'rightWall') {
            // Right wall hit - pool is vertical facing left (-X)
            spot.lightPool.position.set(
                RIGHT_WALL_X - 0.01, // Just in front of wall
                surfaceIntersection.y,
                surfaceIntersection.z
            );
            spot.lightPool.rotation.x = 0;
            spot.lightPool.rotation.y = -Math.PI / 2; // Facing left
            spot.lightPool.rotation.z = 0;
            
            const wallStretch = 1.0 / Math.max(0.15, Math.abs(direction.x));
            const clampedWallStretch = Math.min(5.0, wallStretch);
            spot.lightPool.scaling.set(minorRadius, minorRadius * clampedWallStretch, 1);
        } else if (hitSurface === 'curvedWall' && spot._surfaceHit?.surfaceNormal) {
            const normal = spot._surfaceHit.surfaceNormal;
            spot.lightPool.position.set(
                surfaceIntersection.x + normal.x * 0.01,
                surfaceIntersection.y + normal.y * 0.01,
                surfaceIntersection.z + normal.z * 0.01
            );
            spot.lightPool.rotation.set(0, Math.atan2(normal.x, normal.z), 0);
            const wallStretch = 1.0 / Math.max(0.15, Math.abs(
                direction.x * normal.x + direction.y * normal.y + direction.z * normal.z
            ));
            spot.lightPool.scaling.set(minorRadius, minorRadius * Math.min(5.0, wallStretch), 1);
        } else if (hitSurface === 'ceiling' && spot._surfaceHit?.surfaceNormal) {
            const normal = spot._surfaceHit.surfaceNormal;
            spot.lightPool.position.set(
                surfaceIntersection.x + normal.x * 0.01,
                surfaceIntersection.y + normal.y * 0.01,
                surfaceIntersection.z + normal.z * 0.01
            );
            spot.lightPool.rotation.set(Math.PI / 2, 0, 0);
            spot.lightPool.scaling.set(minorRadius, majorRadius, 1);
        }
    }

    /** Penumbra scatter halo around the light pool (larger on rough walls). */
    _updateSpotPoolGlow(spot, hitSurface, minorRadius, majorRadius, tiltMagnitude, physicsIntensity, shimmer, spotColor) {
        if (spot.lightPoolGlow) {
            if (this.isInVRMode && (this.graphicsTier === 'balanced' || this.venueId === 'gashouder')) {
                spot.lightPoolGlow.visibility = 0;
                spot.lightPoolGlow.isVisible = false;
                spot.lightPoolGlow.setEnabled?.(false);
                return;
            }
            spot.lightPoolGlow.setEnabled?.(true);
            // Wall surfaces scatter light more widely (rough brick/concrete)
            const scatterMultiplier = (hitSurface === 'floor') ? 2.2 : 3.0;
            const glowMinor = minorRadius * scatterMultiplier;
            const glowMajor = majorRadius * scatterMultiplier;
            
            // Match pool position for glow
            spot.lightPoolGlow.position.copyFrom(spot.lightPool.position);
            // Offset slightly toward viewer to prevent z-fighting
            if (hitSurface === 'floor') {
                spot.lightPoolGlow.position.y = (spot.lightPool.position.y || 0.004) - 0.002;
            } else if (hitSurface === 'backWall') {
                spot.lightPoolGlow.position.z += 0.008;
            } else if (hitSurface === 'leftWall') {
                spot.lightPoolGlow.position.x += 0.008;
            } else if (hitSurface === 'rightWall') {
                spot.lightPoolGlow.position.x -= 0.008;
            } else if ((hitSurface === 'curvedWall' || hitSurface === 'ceiling') && spot._surfaceHit?.surfaceNormal) {
                const normal = spot._surfaceHit.surfaceNormal;
                spot.lightPoolGlow.position.x += normal.x * 0.008;
                spot.lightPoolGlow.position.y += normal.y * 0.008;
                spot.lightPoolGlow.position.z += normal.z * 0.008;
            }
            
            // Copy rotation from pool
            spot.lightPoolGlow.rotation.copyFrom(spot.lightPool.rotation);
            
            // Elliptical glow on all surfaces when beam is tilted
            if (tiltMagnitude > 0.03) {
                spot.lightPoolGlow.scaling.set(glowMinor, glowMajor, 1);
            } else {
                spot.lightPoolGlow.scaling.set(glowMinor, glowMinor, 1);
            }
            spot.lightPoolGlow.visibility = 1.0;
            spot.lightPoolGlow.isVisible = true;
            
            if (spot.poolGlowMat) {
                // HYPERREALISTIC: Wall scatter is warmer/brighter (Lambertian diffuse scatter)
                const wallScatterBoost = (hitSurface === 'floor') ? 1.0 : 1.4;
                const glowLimit = hitSurface === 'floor' ? 0.34 : 0.58;
                const glowBrightness = Math.min(glowLimit, 0.85 * physicsIntensity * shimmer * wallScatterBoost);
                if (!spot._poolGlowEmisBuf) spot._poolGlowEmisBuf = new BABYLON.Color3(0, 0, 0);
                VRClubAnimationFixtures._scaleHueTruePoolColor(spotColor, glowBrightness, spot._poolGlowEmisBuf);
                spot.poolGlowMat.emissiveColor = spot._poolGlowEmisBuf;
                const baseGlowAlpha = (hitSurface === 'floor') ? 0.38 : 0.5;
                spot.poolGlowMat.alpha = baseGlowAlpha * Math.min(1.0, physicsIntensity);
            }
        }
    }

    /**
     * Scale a spotlight surface colour into HDR without letting ACES highlight compression
     * promote minor secondary channels (e.g. crimson [1, 0, 0.3] turning magenta [194, 0, 157]).
     * Monochrome/white and primary hues remain untouched.
     */
    static _scaleHueTruePoolColor(color, brightness, out) {
        const r = color.r, g = color.g, b = color.b;
        const peak = Math.max(r, g, b);
        if (!(peak > 1e-5) || brightness <= 0.45) {
            color.scaleToRef(brightness, out);
            return out;
        }
        const over = Math.min(1, (brightness - 0.45) / 0.85);
        const shape = v => {
            const norm = v / peak;
            if (norm >= 0.85) return v * brightness;
            const keep = 1 - over * 0.58 * (1 - norm);
            return v * brightness * keep;
        };
        out.set(shape(r), shape(g), shape(b));
        return out;
    }

    /**
     * Strobe bank. Hard-disabled by photosensitiveSafeMode regardless of VJ state.
     *
     * NOTE: `this.ledTime` is advanced exactly ONCE per frame, in _beginFrame(),
     * using `ledWallSpeed`. A second accumulator used to live here that advanced
     * it again using `spotlightSpeed` — LED patterns therefore ran at roughly
     * double speed and were coupled to the spotlight slider. Removed (QC review).
     */
}
window.VRClubAnimationFixtures = VRClubAnimationFixtures;
