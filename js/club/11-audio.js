'use strict';

/** Log-frequency blend. `amount` 0 returns `open`; 1 returns `closed`. No allocation. */
function _logMix(open, closed, amount) {
    const t = amount > 0 ? (amount < 1 ? amount : 1) : 0;
    if (t === 0 || !(open > 0) || !(closed > 0)) return open;
    return Math.exp(Math.log(open) + (Math.log(closed) - Math.log(open)) * t);
}

const _paZoneScratch = { cover: 0, onDeck: 0, shelf: 0 };

/**
 * Height acoustics for one ear. Missing layouts (unit stubs, an old page) leave every term at 0,
 * which is exactly the old x/z listener. The scratch object is reused every frame.
 */
function _paListenerZones(x, y, z, venueId) {
    _paZoneScratch.cover = 0;
    _paZoneScratch.onDeck = 0;
    _paZoneScratch.shelf = 0;
    if (venueId === 'paradiso') {
        window.ParadisoLayout.acousticZones(x, y, z, _paZoneScratch);
        return _paZoneScratch;
    }
    if (venueId === 'gashouder') {
        // Under the 1.8 m event stage the open-fronted steel deck is between the listener and the flown PA. The
        // front is open, so this is a partial cover (an estimate, never measured), eased in over 1.5 m inside the edge.
        const stage = typeof window !== 'undefined' && window.GASHOUDER_VENUE && window.GASHOUDER_VENUE.stage;
        if (stage && y < stage.height - 0.05) {
            const inside = Math.min(
                stage.width / 2 - Math.abs(x - stage.x),
                stage.depth / 2 - Math.abs(z - stage.z));
            if (inside > 0) _paZoneScratch.cover = 0.6 * Math.min(1, inside / 1.5);
        }
        return _paZoneScratch;
    }
    const mezz = typeof window !== 'undefined' ? window.MezzanineLayout : null;
    if (mezz && mezz.paZones) mezz.paZones(x, y, z, _paZoneScratch);
    const bar = typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.bar;
    if (bar && bar.listenerShelf) _paZoneScratch.shelf = bar.listenerShelf(x, y, z);
    const restroom = typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.restroom;
    if (restroom && restroom.enclosure) {
        _paZoneScratch.cover = Math.max(_paZoneScratch.cover, restroom.enclosure(x, z));
    }
    return _paZoneScratch;
}


class VRClubAudio extends VRClubUI {

    static GASHOUDER_LOOKAHEAD_KEY = 'vrclub.gashouderShowLookahead';
    static GASHOUDER_LOOKAHEAD_SECONDS = 60;
    static GASHOUDER_LOOKAHEAD_WINDOW_SECONDS = 16;
    static GASHOUDER_LOOKAHEAD_MAX_AHEAD_SECONDS = 180;
    static GASHOUDER_LOOKAHEAD_RESUME_AHEAD_SECONDS = 145;
    static GASHOUDER_LOOKAHEAD_RATE = 4;
    static GASHOUDER_LOOKAHEAD_SAMPLE_MS = 100;
    static GASHOUDER_LOOKAHEAD_HISTORY_SECONDS = 240;
    static GASHOUDER_LOOKAHEAD_FFT = 32768;

    /** How the music stream reaches the listener: the full room, the room without its delays and echoes, or the stream itself. */
    static SOUND_MODES = Object.freeze(['realistic', 'comfortable', 'stream']);
    static SOUND_MODE_KEY = 'vrclub.soundMode';

    getSoundMode() {
        if (this._soundMode) return this._soundMode;
        let stored = null;
        try { stored = localStorage.getItem(VRClubAudio.SOUND_MODE_KEY); } catch (_) { /* private browsing or a stub */ }
        this._soundMode = VRClubAudio.SOUND_MODES.includes(stored) ? stored : 'realistic';
        return this._soundMode;
    }

    /** Personal and never host-gated: it only changes how this device plays the music it already receives. */
    setSoundMode(mode) {
        if (!VRClubAudio.SOUND_MODES.includes(mode)) return this.getSoundMode();
        const changed = mode !== this.getSoundMode();
        this._soundMode = mode;
        try {
            if (mode === 'realistic') localStorage.removeItem(VRClubAudio.SOUND_MODE_KEY);
            else localStorage.setItem(VRClubAudio.SOUND_MODE_KEY, mode);
        } catch (error) {
            log.warn(`Could not save the music sound mode: ${error.message}`);
            if (this.showErrorMessage) this.showErrorMessage('Music sound changed for this session only; storage is unavailable.');
        }
        this._applySoundMode();
        for (const listener of [...(this._soundModeListeners || [])]) listener(mode);
        if (changed && this.showErrorMessage) {
            this.showErrorMessage(mode === 'stream' ? 'Music sound: audio stream, no room acoustics.'
                : mode === 'comfortable' ? 'Music sound: comfortable, less delay and echo.' : 'Music sound: realistic.');
        }
        return mode;
    }

    cycleSoundMode() {
        const modes = VRClubAudio.SOUND_MODES;
        return this.setSoundMode(modes[(modes.indexOf(this.getSoundMode()) + 1) % modes.length]);
    }

    /** Call `listener(mode)` after every change; returns the function that stops it. */
    onSoundModeChange(listener) {
        (this._soundModeListeners = this._soundModeListeners || []).push(listener);
        return () => { this._soundModeListeners = (this._soundModeListeners || []).filter(item => item !== listener); };
    }

    /**
     * The music has two parallel feeds: `spatialInput` (the room: PA stacks, reflections, reverb) and `streamInput`
     * (straight to the output stage, in stereo, skipping the room compressor). Both retain final peak protection.
     * Exactly one is open.
     * A short fade, not a cut, so switching does not click. Realistic and Comfortable share the room feed; Comfortable
     * differs only in the per-frame room settings (see _updateRoomPropagation).
     */
    _applySoundMode(snap = false) {
        const ctx = this.audioContext;
        if (!ctx || !this.spatialInput || !this.streamInput) return;
        const stream = this.getSoundMode() === 'stream';
        const write = (node, value) => {
            if (snap || !node.gain.setTargetAtTime) node.gain.value = value;
            else node.gain.setTargetAtTime(value, ctx.currentTime, 0.04);
        };
        write(this.spatialInput, stream ? 0 : 1);
        write(this.streamInput, stream ? 1 : 0);
    }

    _ensureAudioContext() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            this.audioAnalyser = this.audioContext.createAnalyser();
            this.audioAnalyser.fftSize = 256;
            this.audioDataArray = new Uint8Array(this.audioAnalyser.frequencyBinCount);

            // The kick band: everything under ~120 Hz, read as a waveform (RMS of ~11 ms windows) rather than as FFT
            // bins. The main analyser's 0..2.2 kHz "bass" average also carries pads, vocals and snare, and its default
            // 0.8 smoothing smears each kick over ~100 ms, which is why kicks were missed and bass notes were taken for
            // kicks. Pre-spatial, like the main analyser, so walking away from the PA does not calm the show.
            // The buffer holds ~170 ms, so every frame can read back over everything played since the last one
            // (see _readKickBand): the detector then sees the same 60 steps a second at any frame rate.
            try {
                this.kickFilter = this.audioContext.createBiquadFilter();
                this.kickFilter.type = 'lowpass';
                this.kickFilter.frequency.value = 120;
                this.kickFilter.Q.value = 0.7;
                this.kickAnalyser = this.audioContext.createAnalyser();
                this.kickAnalyser.fftSize = 8192;
                this.kickSamples = new Float32Array(this.kickAnalyser.fftSize);
                this.kickFilter.connect(this.kickAnalyser);
            } catch (err) {
                this.kickFilter = null;
                this.kickAnalyser = null;
            }

            // The rest of the rhythm: everything above the kick and the bass (snare, claps, hats, synth stabs and
            // arpeggios), read the same way, so the crowd still has a pulse when the kick drops out (VJDirector
            // ._detectRhythm). Another dead end nothing hears.
            try {
                this.rhythmFilter = this.audioContext.createBiquadFilter();
                this.rhythmFilter.type = 'highpass';
                this.rhythmFilter.frequency.value = 200;
                this.rhythmFilter.Q.value = 0.7;
                this.rhythmAnalyser = this.audioContext.createAnalyser();
                this.rhythmAnalyser.fftSize = 8192;
                this.rhythmSamples = new Float32Array(this.rhythmAnalyser.fftSize);
                this.rhythmFilter.connect(this.rhythmAnalyser);
            } catch (err) {
                this.rhythmFilter = null;
                this.rhythmAnalyser = null;
            }

            // === 3D SPATIAL AUDIO & CLUB ACOUSTICS CHAIN ===
            // Real club acoustics feature high-power directional main PA arrays
            // flown from the truss, coupled with physical sub-bass in the room
            // and distance-dependent air absorption.
            try {
                const paPositions = this.venueId === 'paradiso'
                    ? {
                        left: { x: -window.PARADISO_VENUE.pa.x, y: window.PARADISO_VENUE.pa.topY - 0.6, z: window.PARADISO_VENUE.pa.z },
                        right: { x: window.PARADISO_VENUE.pa.x, y: window.PARADISO_VENUE.pa.topY - 0.6, z: window.PARADISO_VENUE.pa.z }
                    }
                    : this.venueId === 'gashouder'
                    ? {
                        left: { x: -10, y: window.GASHOUDER_VENUE.rig.centreY, z: -11.85 },
                        right: { x: 10, y: window.GASHOUDER_VENUE.rig.centreY, z: -11.85 }
                    }
                    : CLUB_POSITIONS.paSpeakers;
                // 1. Left Flown PA Speaker Panner
                this.pannerLeft = this.audioContext.createPanner();
                this.pannerLeft.panningModel = 'HRTF';
                this.pannerLeft.distanceModel = 'inverse';
                this.pannerLeft.refDistance = 4;
                this.pannerLeft.maxDistance = this.venueId === 'gashouder' ? 60 : 45;
                this.pannerLeft.rolloffFactor = 0.65;
                this.pannerLeft.coneInnerAngle = 120;
                this.pannerLeft.coneOuterAngle = 240;
                this.pannerLeft.coneOuterGain = 0.35;
                AudioUtils.setPannerPosition(this.pannerLeft, paPositions.left.x, paPositions.left.y, paPositions.left.z);
                AudioUtils.setPannerOrientation(this.pannerLeft, 0.2, -0.5, 1.0);

                // 2. Right Flown PA Speaker Panner
                this.pannerRight = this.audioContext.createPanner();
                this.pannerRight.panningModel = 'HRTF';
                this.pannerRight.distanceModel = 'inverse';
                this.pannerRight.refDistance = 4;
                this.pannerRight.maxDistance = this.venueId === 'gashouder' ? 60 : 45;
                this.pannerRight.rolloffFactor = 0.65;
                this.pannerRight.coneInnerAngle = 120;
                this.pannerRight.coneOuterAngle = 240;
                this.pannerRight.coneOuterGain = 0.35;
                AudioUtils.setPannerPosition(this.pannerRight, paPositions.right.x, paPositions.right.y, paPositions.right.z);
                AudioUtils.setPannerOrientation(this.pannerRight, -0.2, -0.5, 1.0);

                // 2a. Rear Arena PA Ring (Gashouder): flown on the opposite (+Z) side of the 15.5m circular truss,
                // aimed inward/downward (-Z) across the rear and central floor for 360° arena sound coverage.
                if (this.venueId === 'gashouder') {
                    const rearY = window.GASHOUDER_VENUE.rig.centreY;
                    const makeRearPanner = (x, z, toeX) => {
                        const p = this.audioContext.createPanner();
                        p.panningModel = 'HRTF';
                        p.distanceModel = 'inverse';
                        p.refDistance = 4.5;
                        p.maxDistance = 60;
                        p.rolloffFactor = 0.6;
                        p.coneInnerAngle = 150;
                        p.coneOuterAngle = 290;
                        p.coneOuterGain = 0.52;
                        AudioUtils.setPannerPosition(p, x, rearY, z);
                        // Aim inward (-Z) and downward (-Y) toward the dancefloor & rear perimeter
                        AudioUtils.setPannerOrientation(p, toeX, -0.5, -0.86);
                        return p;
                    };
                    this.rearDelayNode = this.audioContext.createDelay(0.15);
                    this.rearDelayNode.delayTime.value = 0.028; // Tight Haas alignment for seamless 360° arena blend
                    this.rearDelayGain = this.audioContext.createGain();
                    this.rearDelayGain.gain.value = 0.92;
                    this.pannerRearLeft = makeRearPanner(-10, 11.85, 0.35);
                    this.pannerRearRight = makeRearPanner(10, 11.85, -0.35);
                }

                // 2a'. Propagation delay per PA stack. Web Audio's panner applies level and direction but no travel
                // time, so each stack gets a delay (updated per frame in _updatePropagation) holding its arrival
                // time relative to the nearest stack. Absent in stubs lacking createDelay or RoomAcoustics.
                this._buildPaStackDelays(paPositions);
                // 2b. Nearfield DJ Booth Studio Monitors (Yamaha HS8 pair behind the mixer, aimed at the DJ)
                // The main PA arrays sit out on the truss aimed at the dance floor (+z), so a DJ on the booth riser
                // is behind their cones. Nearfield monitors aimed back at the operator (-z, inward) provide tight,
                // punchy direct sound on stage and roll off cleanly outside the booth.
                const isGashouderAudio = this.venueId === 'gashouder';
                const monLayout = this._djMonitorLayout?.() || (typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.monitors) || {
                    tableY: 1.42, height: 0.3,
                    left: { x: -0.72, z: -18.22, yaw: Math.PI - 0.6 },
                    right: { x: 0.72, z: -18.22, yaw: Math.PI + 0.6 }
                };
                const monAcousticY = monLayout.tableY + monLayout.height * 0.55;
                const makeMonitorPanner = side => {
                    const p = this.audioContext.createPanner();
                    p.panningModel = 'HRTF';
                    p.distanceModel = 'inverse';
                    p.refDistance = isGashouderAudio ? 1.35 : 0.85;
                    p.maxDistance = isGashouderAudio ? 12 : 8;
                    p.rolloffFactor = isGashouderAudio ? 1.55 : 2.2;
                    p.coneInnerAngle = isGashouderAudio ? 95 : 75;
                    p.coneOuterAngle = isGashouderAudio ? 190 : 150;
                    p.coneOuterGain = isGashouderAudio ? 0.28 : 0.18;
                    AudioUtils.setPannerPosition(p, side.x, monAcousticY, side.z);
                    // The model faces (sin yaw, 0, cos yaw): the woofer baffle points back at the DJ behind the decks.
                    AudioUtils.setPannerOrientation(p, Math.sin(side.yaw), isGashouderAudio ? 0.22 : 0.08, Math.cos(side.yaw));
                    return p;
                };
                this.monitorPannerLeft = makeMonitorPanner(monLayout.left);
                this.monitorPannerRight = makeMonitorPanner(monLayout.right);
                this.monitorGain = this.audioContext.createGain();
                this.monitorGain.gain.value = 0.0;

                // 3. Omni-directional Sub-bass Channel (club subs hit physical low end)
                this.subFilter = this.audioContext.createBiquadFilter();
                this.subFilter.type = 'lowpass';
                this.subFilter.frequency.value = 100;
                this.subGain = this.audioContext.createGain();
                this.subGain.gain.value = 0.95;

                // 4. Warehouse Air Absorption / High Frequency Damping Filter
                // Downmix to mono before the PA/sub/room-reflection paths so a track's stereo mix
                // cannot skew the room reflections relative to the HRTF speaker panners.
                this.paMonoInput = this.audioContext.createGain();
                this.paMonoInput.channelCount = 1;
                this.paMonoInput.channelCountMode = 'explicit';
                this.airAbsorptionFilter = this.audioContext.createBiquadFilter();
                this.airAbsorptionFilter.type = 'lowpass';
                this.airAbsorptionFilter.frequency.value = 16000;

                // 5. Room Acoustics Delay / Ambience
                this.roomDelay = this.audioContext.createDelay();
                this.roomDelay.delayTime.value = 0.038; // ~38ms early reflection in 25x16m room
                this.roomDelayGain = this.audioContext.createGain();
                this.roomDelayGain.gain.value = 0.18;

                // 6. Convolution reverb — the actual room tail.
                // A delay tap gives one echo; a real hall gives a dense decaying cloud.
                // The IR is synthesised (see _createRoomImpulseResponse) so no asset fetch.
                this.roomConvolver = this.audioContext.createConvolver();
                this.roomConvolver.buffer = this._createRoomImpulseResponse();
                // Reverb send is driven per-frame by listener distance in
                // updateSpatialAudioListener(): dry at the speakers, wet at the back.
                this.reverbSend = this.audioContext.createGain();
                this.reverbSend.gain.value = 0.12;
                this.reverbReturn = this.audioContext.createGain();
                this.reverbReturn.gain.value = 0.9;

                // 7. Occlusion filter — walking out of the room muffles the PA. Two stages in series: indoors only
                // the first works (the corridor's single pole); on the street both close to a bass-only 24 dB/oct.
                this.occlusionFilter = this.audioContext.createBiquadFilter();
                this.occlusionFilter.type = 'lowpass';
                this.occlusionFilter.frequency.value = 22050;
                this.occlusionFilter2 = this.audioContext.createBiquadFilter();
                this.occlusionFilter2.type = 'lowpass';
                this.occlusionFilter2.frequency.value = 22050;

                // === CLUB MASTERING CHAIN ===
                // Real club PAs run a hard limiter + master gain so the room stays loud
                // without painful peaks. Routing through a DynamicsCompressor
                // gives that "wall of sound" feel. This is not a hearing-safety limiter.
                this.audioCompressor = this.audioContext.createDynamicsCompressor();
                this.audioCompressor.threshold.value = -18;   // dB
                this.audioCompressor.knee.value = 24;
                this.audioCompressor.ratio.value = 6;         // Glue, not crush
                this.audioCompressor.attack.value = 0.003;
                this.audioCompressor.release.value = 0.18;

                this.audioMasterGain = this.audioContext.createGain();
                this.audioMasterGain.gain.value = 1.15;       // Slight push for "loud"

                // The room compressor is not a peak limiter, and stream/FX can bypass it. Catch peaks AFTER
                // every music gain; the output trim offsets the compressor's automatic makeup gain.
                this.audioPeakLimiter = this.audioContext.createDynamicsCompressor();
                this.audioPeakLimiter.threshold.value = -4;
                this.audioPeakLimiter.knee.value = 0;
                this.audioPeakLimiter.ratio.value = 20;
                this.audioPeakLimiter.attack.value = 0;
                this.audioPeakLimiter.release.value = 0.08;
                this.audioOutputGain = this.audioContext.createGain();
                this.audioOutputGain.gain.value = 0.78;

                // Voice ducking: the music dips while people talk (see setVoiceDuck). Its own node, after the
                // compressor (which would otherwise make up the lost level) and apart from the master gain (which the
                // room-acoustics model rewrites every frame). The analyser tap is upstream, so the show still hears
                // the full track and the lights do not calm down while you chat.
                this.voiceDuckGain = this.audioContext.createGain();
                this.voiceDuckGain.gain.value = this._voiceDucked ? VRClubAudioCrowd.VOICE_DUCK_LEVEL : 1;
                this._createDJEffects();

                // Reverb return folds back into the mastering bus.
                this.roomConvolver.connect(this.reverbReturn);
                this.reverbSend.connect(this.roomConvolver);
                this.reverbReturn.connect(this.audioCompressor);

                // Connect mastering output to destination
                this.audioCompressor.connect(this.voiceDuckGain);
                this.voiceDuckGain.connect(this.audioMasterGain);
                this.audioMasterGain.connect(this.audioPeakLimiter);
                this.audioPeakLimiter.connect(this.audioOutputGain);
                this.audioOutputGain.connect(this.audioContext.destination);

                // The music's two feeds (room, or straight to the output stage), then the room's extras.
                this._buildSoundModePaths();
                // Voice reverb send, spatialised early reflections and footfalls (all feed the buses above).
                this._buildRoomAcoustics();
            } catch (err) {
                // Graceful fallback if spatial nodes or compressor are unavailable
                log.warn('🎚️ Spatial acoustics chain unavailable, using direct routing:', err);
                this.audioAnalyser.connect(this.audioContext.destination);
            }

            log.info('🎚️ Audio context initialized (with 3D spatial acoustics & mastering chain)');
            if (this.recordDiagnostic) {
                this.recordDiagnostic('audio', 'AudioContext initialized with 3D spatialization');
            }
            this._startCrowdAmbience();
        }
        // Resume if suspended (browser autoplay policy). Awaited via .catch() so
        // we surface failures instead of silently leaving the context suspended.
        if (this.audioContext.state === 'suspended') {
            this.audioContext.resume().catch(err => log.warn('🎚️ AudioContext resume failed:', err));
        }
        return this.audioContext;
    }

    /**
     * Synthesise the room's impulse response.
     *
     * Shipping a real IR .wav would be another ~200 KB download on the critical path, so the response is generated.
     * With RoomAcoustics it is deterministic and venue-specific: three bands (low, mid, high) with their own decay times
     * over a short pre-delay, so the top end dies first. Without it (isolated stubs) the original single-band
     * concrete-warehouse tail below is used.
     */
    _createRoomImpulseResponse() {
        const ctx = this.audioContext;
        const rate = ctx.sampleRate;
        const acoustics = typeof window !== 'undefined' ? window.RoomAcoustics : null;
        if (acoustics) {
            const profile = acoustics.roomProfile(this.venueId);
            const length = Math.floor(rate * profile.lengthSeconds);
            const buffer = ctx.createBuffer(2, length, rate);
            for (let channel = 0; channel < 2; channel++) {
                acoustics.fillImpulseResponse(buffer.getChannelData(channel), rate, profile, channel);
            }
            return buffer;
        }
        const seconds = 1.9;                 // RT60 of a hard-surfaced small warehouse
        const length = Math.floor(rate * seconds);
        const ir = ctx.createBuffer(2, length, rate);
        const SPEED_OF_SOUND = 343;          // m/s

        // First-order reflection path lengths from the dance floor, in metres.
        const earlyPaths = [8.5, 11.2, 14.6, 17.0, 21.4, 26.8];

        for (let channel = 0; channel < 2; channel++) {
            const data = ir.getChannelData(channel);
            let lowpassState = 0;

            for (let i = 0; i < length; i++) {
                const t = i / length;
                // Concrete absorbs slowly, so the tail is long and only gently curved.
                const decay = Math.pow(1 - t, 2.4);
                const noise = Math.random() * 2 - 1;
                // One-pole lowpass: high frequencies die first in a real room.
                lowpassState += (noise - lowpassState) * 0.32;
                data[i] = lowpassState * decay * 0.55;
            }

            // Stamp the early reflections on top; a small per-channel offset keeps the
            // stereo image wide instead of collapsing to the centre.
            for (let p = 0; p < earlyPaths.length; p++) {
                const skew = channel === 0 ? 1 : 1.04;
                const index = Math.floor((earlyPaths[p] * skew / SPEED_OF_SOUND) * rate);
                if (index >= length) continue;
                data[index] += (0.62 - p * 0.08) * (channel === 0 ? 1 : -1);
            }
        }

        return ir;
    }

    /** Delay nodes (one per PA stack) holding each stack's arrival time relative to the nearest stack. */
    _buildSoundModePaths() {
        const ctx = this.audioContext;
        this.spatialInput = null;
        this.streamInput = null;
        if (!this.paMonoInput || !this.voiceDuckGain) return;
        this.spatialInput = ctx.createGain();
        this.spatialInput.gain.value = 1;
        this.spatialInput.connect(this.paMonoInput);
        // Straight to the ducking stage: no panner, delay, reflection, reverb, occlusion or compressor on the way.
        this.streamInput = ctx.createGain();
        this.streamInput.gain.value = 0;
        this.streamInput.connect(this.voiceDuckGain);
        this._applySoundMode(true);
    }

    /** Delay nodes (one per PA stack) holding each stack's arrival time relative to the nearest stack. */
    _buildPaStackDelays(paPositions) {
        this._paStackDelays = null;
        this._paStackPoints = null;
        this._paSource = null;
        const ctx = this.audioContext;
        if (typeof window === 'undefined' || !window.RoomAcoustics || typeof ctx.createDelay !== 'function') return;
        const stacks = [
            { key: 'left', point: paPositions.left },
            { key: 'right', point: paPositions.right }
        ];
        if (this.pannerRearLeft && this.pannerRearRight && window.GASHOUDER_VENUE) {
            const rearY = window.GASHOUDER_VENUE.rig.centreY;
            stacks.push({ key: 'rearLeft', point: { x: -10, y: rearY, z: 11.85 } });
            stacks.push({ key: 'rearRight', point: { x: 10, y: rearY, z: 11.85 } });
        }
        this._paStackDelays = stacks.map(stack => {
            const node = ctx.createDelay(0.3);
            node.delayTime.value = 0;
            return { key: stack.key, node, current: 0 };
        });
        this._paStackPoints = stacks.map(stack => stack.point);
        this._paSource = { x: 0, y: paPositions.left.y, z: paPositions.left.z };
        // The rear stacks' fixed 28 ms alignment delay joins the same glide as the propagation delays.
        this._rearAlign = this.rearDelayNode ? { node: this.rearDelayNode, current: this.rearDelayNode.delayTime.value } : null;
    }

    _paStackDelayNode(key) {
        const stack = this._paStackDelays && this._paStackDelays.find(item => item.key === key);
        return stack ? stack.node : null;
    }

    /** Voice reverb send, spatialised early reflections of the PA, and the pooled footfall voices. */
    _buildRoomAcoustics() {
        const ctx = this.audioContext;
        const acoustics = typeof window !== 'undefined' ? window.RoomAcoustics : null;
        if (!acoustics) return;
        const busIn = this.occlusionFilter || this.audioCompressor;

        // Remote voices send a little of themselves into the room's convolver (AvatarManager.attachVoice).
        if (this.roomConvolver) {
            this.voiceReverbSend = ctx.createGain();
            this.voiceReverbSend.gain.value = 1;
            this.voiceReverbSend.connect(this.roomConvolver);
        }

        // Early reflections: each is the PA heard from the mirror image of its position in one surface, a little
        // later and duller than the direct sound. Image positions are fixed in the world; only the delay depends
        // on the listener, so no per-frame geometry beyond a few distances.
        this._earlyReflections = null;
        try {
            if (this._paSource && this.roomInterior && typeof ctx.createDelay === 'function' && busIn) {
                const plan = acoustics.earlyReflectionPlan(this.venueId, this.roomInterior, this._paSource);
                if (plan.length) {
                    this.erFilter = ctx.createBiquadFilter();
                    this.erFilter.type = 'lowpass';
                    this.erFilter.frequency.value = 5500;
                    this._earlyReflections = plan.map(point => {
                        const delay = ctx.createDelay(0.3);
                        delay.delayTime.value = 0;
                        const gain = ctx.createGain();
                        gain.gain.value = 0;
                        const panner = ctx.createPanner();
                        panner.panningModel = 'HRTF';
                        panner.distanceModel = 'inverse';
                        panner.refDistance = 4;
                        panner.maxDistance = 90;
                        panner.rolloffFactor = 0.65;
                        AudioUtils.setPannerPosition(panner, point.x, point.y, point.z);
                        this.erFilter.connect(delay);
                        delay.connect(gain);
                        gain.connect(panner);
                        panner.connect(busIn);
                        return { name: point.name, x: point.x, y: point.y, z: point.z, reflect: point.reflect, delay, gain, current: 0 };
                    });
                }
            }
        } catch (err) {
            log.warn('🎚️ Early reflections unavailable:', err);
            this._earlyReflections = null;
        }

        // Footfalls: two short buffers and four HRTF voices reused round-robin.
        this._foley = null;
        try {
            if (busIn && typeof ctx.createBufferSource === 'function') {
                const rate = ctx.sampleRate;
                const length = Math.max(64, Math.floor(rate * 0.16));
                const buffers = {};
                for (const [kind, seed] of [['dance', 0xD4C3], ['step', 0x57E9]]) {
                    const buffer = ctx.createBuffer(1, length, rate);
                    acoustics.fillFoley(buffer.getChannelData(0), rate, kind, seed);
                    buffers[kind] = buffer;
                }
                const bus = ctx.createGain();
                bus.gain.value = 0;
                bus.connect(busIn);
                const voices = [];
                for (let i = 0; i < 4; i++) {
                    const panner = ctx.createPanner();
                    panner.panningModel = 'HRTF';
                    panner.distanceModel = 'inverse';
                    panner.refDistance = 1.5;
                    panner.maxDistance = 30;
                    panner.rolloffFactor = 1.3;
                    panner.connect(bus);
                    voices.push(panner);
                }
                this._foley = { buffers, bus, voices, next: 0, beat: null, cursor: 0 };
            }
        } catch (err) {
            log.warn('🎚️ Footfall sounds unavailable:', err);
            this._foley = null;
        }
    }

    /** Connect/disconnect the early-reflection feed (it is switched off on the Balanced tier). */
    _syncEarlyReflectionFeed(wanted) {
        if (!this._earlyReflections || !this.erFilter || !this.airAbsorptionFilter || !this.audioSource) return;
        if (this._erFed === wanted) return;
        try {
            if (wanted) this.airAbsorptionFilter.connect(this.erFilter);
            else if (typeof this.airAbsorptionFilter.disconnect === 'function') this.airAbsorptionFilter.disconnect(this.erFilter);
            else return;
            this._erFed = wanted;
        } catch (_) { /* never fed yet */ }
    }

    /** The acoustic situation (zone amounts) at a point: the same terms updateSpatialAudioListener uses for the ear. */
    _fillAcousticPoint(point) {
        const gashouder = this.venueId === 'gashouder';
        const outdoorsPossible = !gashouder && this.venueId !== 'paradiso' && typeof window !== 'undefined';
        const city = outdoorsPossible ? window.CityLayout : null;
        const venue = outdoorsPossible ? window.VenueLayout : null;
        point.exterior = city ? city.exteriorAmount(point.x, point.z) : 0;
        point.enclosure = venue && venue.vestibule ? venue.vestibule.enclosure(point.z) : 1;
        if (this.venueId === 'paradiso' && typeof window !== 'undefined') {
            point.exterior = window.ParadisoLayout.outdoorAmount(point.x, point.z);
            point.enclosure = window.ParadisoLayout.enclosure(point.z);
        }
        point.cover = _paListenerZones(point.x, point.y, point.z, this.venueId).cover;
        return point;
    }

    /**
     * How the voice (or other sound) at a point reaches the listener: low-pass cutoff, level, reverb send and
     * occlusion. The returned object is reused: read it before the next call. Null before the listener exists.
     */
    getVoiceAcoustics(x, y, z) {
        const acoustics = typeof window !== 'undefined' ? window.RoomAcoustics : null;
        const listener = this._acousticListener;
        if (!acoustics || !listener) return null;
        const point = this._voiceAcousticPoint || (this._voiceAcousticPoint = { x: 0, y: 0, z: 0, enclosure: 1, exterior: 0, cover: 0 });
        point.x = x; point.y = y; point.z = z;
        this._fillAcousticPoint(point);
        return acoustics.voiceAcoustics(listener, point, this._voiceAcousticOut || (this._voiceAcousticOut = {}));
    }

    /**
     * One short, spatialised footfall at a world point ('dance' thump or 'step'). Quiet by design, scaled by the
     * Ambience level, and dropped when out of earshot or behind a wall.
     */
    playFoley(kind, x, y, z) {
        const foley = this._foley, ctx = this.audioContext, listener = this._acousticListener;
        if (!foley || !ctx || ctx.state !== 'running' || !listener || !foley.buffers[kind]) return false;
        const dx = x - listener.x, dz = z - listener.z;
        if (dx * dx + dz * dz > 256) return false;
        const acoustics = this.getVoiceAcoustics(x, y, z);
        const level = acoustics ? acoustics.level : 1;
        if (acoustics && acoustics.occlusion > 0.8) return false;
        try {
            const panner = foley.voices[foley.next++ % foley.voices.length];
            AudioUtils.setPannerPosition(panner, x, y, z);
            const source = ctx.createBufferSource();
            source.buffer = foley.buffers[kind];
            if (source.playbackRate) source.playbackRate.value = 0.9 + Math.random() * 0.2;
            const gain = ctx.createGain();
            gain.gain.value = level * (0.7 + Math.random() * 0.3);
            source.connect(gain);
            gain.connect(panner);
            source.onended = () => {
                try { source.disconnect(); gain.disconnect(); } catch (_) { /* already gone */ }
            };
            source.start();
            return true;
        } catch (_) {
            return false;
        }
    }

    /** Dancers near the listener step on the beat: at most two quiet thumps a beat, only while a kick is present. */
    _updateCrowdFoley(pos, now, enclosure, exterior) {
        const foley = this._foley;
        if (!foley) return;
        const ambience = this.getCrowdAmbienceLevel ? this.getCrowdAmbienceLevel() : 1;
        const level = 0.12 * ambience * enclosure * (1 - exterior);
        foley.bus.gain.setTargetAtTime(level, now, 0.2);
        const vj = this.vjDirector;
        if (!vj) return;
        const beat = vj.beatNumber;
        // The first beat seen only sets the reference, so joining mid-track does not start with a thump.
        if (foley.beat == null || level < 0.002 || !this._crowdBeatPresent || beat === foley.beat) {
            foley.beat = beat;
            return;
        }
        foley.beat = beat;
        const npcs = this.npcAvatars;
        if (!npcs || !npcs.length) return;
        let hits = 0;
        for (let k = 0; k < npcs.length && hits < 2; k++) {
            const index = (foley.cursor + k) % npcs.length;
            const npc = npcs[index];
            if (!npc || !npc.dance || !npc.root || !npc.root.isEnabled()) continue;
            const p = npc.root.position;
            const dx = p.x - pos.x, dz = p.z - pos.z;
            if (dx * dx + dz * dz > 256) continue;
            foley.cursor = (index + 1) % npcs.length;
            if (this.playFoley('dance', p.x, p.y + 0.05, p.z)) hits++;
        }
    }

    /**
     * Propagation delays (PA stacks and early reflections), the early-reflection feed, the monitor feed and the
     * crowd's sounds. A delay changes no faster than 2 % of real time (about 35 cents of Doppler), so a sprint or a
     * teleport glides rather than warbles.
     */
    static _setAudioTarget(param, value, now, timeConstant, eps = 1e-4) {
        if (!param) return;
        if (typeof param.setTargetAtTime === 'function') {
            if (Math.abs((param._vrclubTarget ?? NaN) - value) <= eps &&
                (param.value === undefined || Math.abs(param.value - value) <= Math.max(eps * 10, Math.abs(value) * 0.002))) {
                return;
            }
            param._vrclubTarget = value;
            param.setTargetAtTime(value, now, timeConstant);
        } else {
            param.value = value;
            param._vrclubTarget = value;
        }
    }

    _updateRoomPropagation(pos, now, enclosure, exterior, cover, monitorLevel) {
        const acoustics = typeof window !== 'undefined' ? window.RoomAcoustics : null;
        if (!acoustics) return;
        const previous = this._propagationTime;
        this._propagationTime = now;
        const snap = previous == null;
        const dt = snap ? 0 : Math.min(0.25, Math.max(0, now - previous));
        const setDelay = (entry, target) => {
            entry.current = snap ? target : acoustics.approachDelay(entry.current, target, dt, 0.02);
            const param = entry.node ? entry.node.delayTime : entry.delay.delayTime;
            if (snap) {
                param.value = entry.current;
                param._vrclubTarget = entry.current;
            } else {
                VRClubAudio._setAudioTarget(param, entry.current, now, 0.03, 1e-5);
            }
        };

        const mode = this.getSoundMode();
        const stacks = this._paStackDelays;
        if (stacks) {
            const targets = this._stackDelayScratch || (this._stackDelayScratch = new Array(stacks.length).fill(0));
            acoustics.relativeDelays(pos, this._paStackPoints, targets);
            // Comfortable: every stack arrives together, so nothing is later than anything else (no comb, no echo).
            if (mode !== 'realistic') targets.fill(0);
            for (let i = 0; i < stacks.length; i++) setDelay(stacks[i], targets[i]);
        }
        if (this._rearAlign) setDelay(this._rearAlign, mode === 'realistic' ? 0.028 : 0);

        const reflections = this._earlyReflections;
        if (reflections) {
            // Off on the Balanced tier (four extra HRTF voices are not worth it on the weakest devices) and whenever
            // the sound mode asks for less room.
            const wanted = this.graphicsTier !== 'balanced' && mode === 'realistic';
            this._syncEarlyReflectionFeed(wanted);
            const room = wanted ? enclosure * (1 - exterior) * (1 - 0.5 * cover) : 0;
            for (let i = 0; i < reflections.length; i++) {
                const r = reflections[i];
                setDelay(r, acoustics.reflectionDelay(pos, r, this._paSource));
                VRClubAudio._setAudioTarget(r.gain.gain, r.reflect * 0.8 * room, now, 0.12, 1e-4);
            }
        }

        this._updateMonitorFeed(now, monitorLevel);
        this._updateCrowdBed(now);
        this._updateCrowdFoley(pos, now, enclosure, exterior);
    }

    /**
     * The DJ-monitor HRTF panners process even at zero gain, and the booth is a small part of the room: stop feeding
     * them after 1.5 s of silence and resume as soon as the booth is near.
     */
    _updateMonitorFeed(now, level) {
        if (!this.audioSource || !this.paMonoInput || !this.monitorPannerLeft || !this.monitorPannerRight ||
            this._monitorFeedUnavailable || typeof this.paMonoInput.disconnect !== 'function' || !(level >= 0)) return;
        if (level > 0.004) {
            this._monitorQuietSince = null;
            if (this._monitorFeed === false) this._setMonitorFeed(true);
            return;
        }
        if (this._monitorQuietSince == null) this._monitorQuietSince = now;
        if (this._monitorFeed !== false && now - this._monitorQuietSince > 1.5) this._setMonitorFeed(false);
    }

    _setMonitorFeed(on) {
        try {
            for (const panner of [this.monitorPannerLeft, this.monitorPannerRight]) {
                if (on) this.paMonoInput.connect(panner);
                else this.paMonoInput.disconnect(panner);
            }
            this._monitorFeed = on;
        } catch (_) {
            this._monitorFeedUnavailable = true;
        }
    }

    /** The crowd bed follows where the dancers actually are and how many there are (twice a second). */
    _updateCrowdBed(now) {
        if (!this.crowdAmbiencePanner || !Array.isArray(this.npcAvatars)) return;
        if (now - (this._crowdBedAt == null ? -1 : this._crowdBedAt) < 0.5) return;
        this._crowdBedAt = now;
        let count = 0, sx = 0, sz = 0;
        for (const npc of this.npcAvatars) {
            if (!npc || !npc.dance || !npc.root || !npc.root.isEnabled()) continue;
            count++;
            sx += npc.root.position.x;
            sz += npc.root.position.z;
        }
        this._crowdBedScale = count ? Math.min(1.6, 0.55 + 0.45 * Math.sqrt(count / 14)) : 0.5;
        if (count) AudioUtils.setPannerPosition(this.crowdAmbiencePanner, sx / count, 1.6, sz / count);
    }

    static DJ_EFFECT_DEFAULTS = Object.freeze({
        lowpass: 0, highpass: 0, echo: 0, flanger: 0, reverb: 0,
        phaser: 0, sweep: 0, gater: 0,
        channel: 1
    });

    _djEffectsState() {
        return this._djEffects || (this._djEffects = { ...VRClubAudioCrowd.DJ_EFFECT_DEFAULTS });
    }

    djEffectsSnapshot() {
        return { ...this._djEffectsState() };
    }

    _applySharedDJEffects(effects) {
        if (!effects || typeof effects !== 'object' || Array.isArray(effects)) return;
        const state = this._djEffectsState();
        let changed = false;
        for (const name of Object.keys(VRClubAudioCrowd.DJ_EFFECT_DEFAULTS)) {
            const value = effects[name];
            if (typeof value !== 'number' || !Number.isFinite(value)) continue;
            const next = Math.min(1, Math.max(0, value));
            if (state[name] === next) continue;
            state[name] = next;
            changed = true;
        }
        if (changed) this._writeDJEffects();
    }

    _createDJEffects() {
        const ctx = this.audioContext;
        try {
            const input = ctx.createGain();
            const lowpass = ctx.createBiquadFilter();
            lowpass.type = 'lowpass';
            lowpass.Q.value = 0.7;
            const highpass = ctx.createBiquadFilter();
            highpass.type = 'highpass';
            highpass.Q.value = 0.7;
            // The gater sits in series after the filters: it chops the signal every other send listens to.
            const gate = ctx.createGain();
            const mix = ctx.createGain();
            const echoDelay = ctx.createDelay(1);
            echoDelay.delayTime.value = 0.375;
            const echoFeedback = ctx.createGain();
            const echoWet = ctx.createGain();
            const flangerDelay = ctx.createDelay(0.02);
            flangerDelay.delayTime.value = 0.003;
            const flangerWet = ctx.createGain();
            const flangerLfo = ctx.createOscillator();
            flangerLfo.type = 'sine';
            flangerLfo.frequency.value = 0.25;
            const flangerDepth = ctx.createGain();
            flangerDepth.gain.value = 0.002;
            const channel = ctx.createGain();
            const output = ctx.createGain();
            const reverb = ctx.createGain();

            input.connect(lowpass);
            lowpass.connect(highpass);
            highpass.connect(gate);
            gate.connect(mix);
            gate.connect(echoDelay);
            echoDelay.connect(echoWet);
            echoWet.connect(mix);
            echoDelay.connect(echoFeedback);
            echoFeedback.connect(echoDelay);
            gate.connect(flangerDelay);
            flangerDelay.connect(flangerWet);
            flangerWet.connect(mix);
            flangerLfo.connect(flangerDepth);
            flangerDepth.connect(flangerDelay.delayTime);
            mix.connect(channel);
            channel.connect(output);
            if (this.roomConvolver) {
                output.connect(reverb);
                reverb.connect(this.roomConvolver);
            }
            flangerLfo.start();

            this.djFxInput = input;
            this.djFxOutput = output;
            this.djFxLowpass = lowpass;
            this.djFxHighpass = highpass;
            this.djFxEchoFeedback = echoFeedback;
            this.djFxEchoWet = echoWet;
            this.djFxFlangerWet = flangerWet;
            this.djFxFlangerLfo = flangerLfo;
            this.djFxChannel = channel;
            this.djFxReverb = reverb;
            this.djFxExtra = this._createDJExtraEffects(ctx, gate, mix);
            this.djFxGate = gate;
            this._writeDJEffects(0);
        } catch (error) {
            this.djFxInput = null;
            this.djFxOutput = null;
            log.warn('🎚️ DJ effects unavailable:', error);
        }
    }

    /**
     * Phaser, noise sweep and gater. The phaser and the sweep are parallel wet sends into the mix (the gater is the
     * series gain stage), so an amount of 0 is silent and costs nothing audible. A failure here leaves the original
     * five effects working.
     */
    _createDJExtraEffects(ctx, gate, mix) {
        const sources = [];
        try {
            const lfo = (type, hz) => {
                const osc = ctx.createOscillator();
                osc.type = type;
                osc.frequency.value = hz;
                sources.push(osc);
                return osc;
            };
            const send = (...chain) => {
                gate.connect(chain[0]);
                for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
                chain[chain.length - 1].connect(mix);
            };

            // Gater: a square LFO (smoothed so the edges do not click) moves the gate between 1 and 1 - depth.
            const gaterLfo = lfo('square', 4);
            const gaterEdge = ctx.createBiquadFilter();
            gaterEdge.type = 'lowpass';
            gaterEdge.frequency.value = 220;
            const gaterDepth = ctx.createGain();
            gaterDepth.gain.value = 0;
            gaterLfo.connect(gaterEdge);
            gaterEdge.connect(gaterDepth);
            gaterDepth.connect(gate.gain);

            // Phaser: four all-pass stages swept together by a slow LFO, mixed with the dry signal for the notches.
            const phaserLfo = lfo('sine', 0.35);
            const phaserDepth = ctx.createGain();
            phaserDepth.gain.value = 1500;
            phaserLfo.connect(phaserDepth);
            const stages = [350, 700, 1400, 2800].map(hz => {
                const stage = ctx.createBiquadFilter();
                stage.type = 'allpass';
                stage.frequency.value = hz;
                stage.Q.value = 0.7;
                phaserDepth.connect(stage.detune);
                return stage;
            });
            const phaserWet = ctx.createGain();
            send(...stages, phaserWet);

            // Noise sweep: looped white noise through a band that rises with the knob, louder as it climbs.
            const noiseLength = Math.max(1, Math.floor(ctx.sampleRate * 2));
            const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
            const noiseData = noiseBuffer.getChannelData(0);
            for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
            const noise = ctx.createBufferSource();
            noise.buffer = noiseBuffer;
            noise.loop = true;
            sources.push(noise);
            const sweepFilter = ctx.createBiquadFilter();
            sweepFilter.type = 'bandpass';
            sweepFilter.Q.value = 1.4;
            const sweepWet = ctx.createGain();
            noise.connect(sweepFilter);
            sweepFilter.connect(sweepWet);
            sweepWet.connect(mix);

            sources.forEach(source => source.start());
            return { sources, gaterLfo, gaterDepth, phaserWet, sweepFilter, sweepWet, gaterHz: 0 };
        } catch (error) {
            sources.forEach(source => { try { source.stop(); } catch (_) { /* never started */ } });
            log.warn('🎚️ Extra DJ effects unavailable:', error);
            return null;
        }
    }

    /** The gater chops in eighth notes of the track's tempo (one square cycle per eighth: a sixteenth on, a sixteenth off). */
    _syncGaterRate(timeConstant = 0.05) {
        const extra = this.djFxExtra;
        if (!extra) return;
        const hz = Math.min(12, Math.max(1, (Number(this.vjBPM) || 124) / 60 * 2));
        if (Math.abs(hz - extra.gaterHz) < 0.05) return;
        extra.gaterHz = hz;
        this._setDJAudioParam(extra.gaterLfo.frequency, hz, timeConstant);
    }

    _setDJAudioParam(param, value, timeConstant) {
        if (!param || !this.audioContext) return;
        const now = this.audioContext.currentTime;
        if (param.cancelScheduledValues) param.cancelScheduledValues(now);
        if (timeConstant > 0 && param.setTargetAtTime) param.setTargetAtTime(value, now, timeConstant);
        else if (param.setValueAtTime) param.setValueAtTime(value, now);
        else param.value = value;
    }

    _writeDJEffects(timeConstant = 0.025) {
        // A file broadcast already contains the host's effects. Keep its knob readout, not a second wet pass.
        const state = this._networkMusic ? VRClubAudioCrowd.DJ_EFFECT_DEFAULTS : this._djEffectsState();
        const lowpassHz = 20000 * Math.pow(250 / 20000, state.lowpass);
        const highpassHz = 20 * Math.pow(4000 / 20, state.highpass);
        this._setDJAudioParam(this.djFxLowpass?.frequency, lowpassHz, timeConstant);
        this._setDJAudioParam(this.djFxHighpass?.frequency, highpassHz, timeConstant);
        this._setDJAudioParam(this.djFxEchoWet?.gain, state.echo * 0.65, timeConstant);
        this._setDJAudioParam(this.djFxEchoFeedback?.gain, state.echo > 0 ? 0.2 + state.echo * 0.45 : 0, timeConstant);
        this._setDJAudioParam(this.djFxFlangerWet?.gain, state.flanger * 0.7, timeConstant);
        this._setDJAudioParam(this.djFxReverb?.gain, state.reverb * 0.7, timeConstant);
        // An audio taper: a straight line in gain sounds like nothing happens until the fader is nearly at the end.
        this._setDJAudioParam(this.djFxChannel?.gain, state.channel * state.channel, timeConstant);
        this._writeDJExtraEffects(state, timeConstant);
    }

    _writeDJExtraEffects(state, timeConstant) {
        const extra = this.djFxExtra;
        if (!extra) return;
        const level = name => Math.min(1, Math.max(0, Number(state[name]) || 0));
        const gater = level('gater'), phaser = level('phaser'), sweep = level('sweep');
        // The gate rests at 1 - depth / 2 and the LFO swings it by depth / 2 either way: between 1 - depth and 1.
        this._setDJAudioParam(this.djFxGate?.gain, 1 - gater * 0.5, timeConstant);
        this._setDJAudioParam(extra.gaterDepth.gain, gater * 0.5, timeConstant);
        if (gater > 0.001) this._syncGaterRate();
        this._setDJAudioParam(extra.phaserWet.gain, phaser * 0.9, timeConstant);
        this._setDJAudioParam(extra.sweepFilter.frequency, 250 * Math.pow(40, sweep), timeConstant);
        this._setDJAudioParam(extra.sweepWet.gain, sweep * sweep * 0.45, timeConstant);
    }

    setDJEffect(name, value) {
        if (!this.guardHostControl('music')) return false;
        const state = this._djEffectsState();
        if (!Object.hasOwn(state, name)) throw new Error(`Unknown DJ effect: ${name}`);
        state[name] = Math.min(1, Math.max(0, Number(value) || 0));
        this._writeDJEffects();
        return true;
    }

    resetDJEffects() {
        Object.assign(this._djEffectsState(), VRClubAudioCrowd.DJ_EFFECT_DEFAULTS);
        this._writeDJEffects(0.08);
    }

    /**
     * Continuous crowd bed — the sound a room full of people makes.
     *
     * Silence between tracks is the single most obvious "this is a simulation" tell.
     * Filtered noise through a slow LFO reads as a murmuring crowd, spatialised at the
     * dance floor so it sits behind you when you walk to the booth. Ducked against the
     * music so it never competes with the PA.
     */
    _startCrowdAmbience() {
        if (this.crowdAmbienceSource || !this.audioContext) return;
        try {
            const ctx = this.audioContext;
            const rate = ctx.sampleRate;
            // Twelve seconds, with the seam crossfaded, so the loop does not read as a repeating bar of noise.
            const seconds = 12;
            const fade = Math.floor(rate * 0.4);
            const length = Math.floor(rate * seconds);
            const buffer = ctx.createBuffer(1, length, rate);
            const data = buffer.getChannelData(0);

            // Brown-ish noise: far closer to the spectrum of massed voices than white. `raw` runs `fade` samples past the
            // loop; those extra samples are blended into the head, so the last sample flows straight into the first.
            const raw = new Float32Array(length + fade);
            let last = 0;
            for (let i = 0; i < raw.length; i++) {
                const white = Math.random() * 2 - 1;
                last = (last + 0.019 * white) / 1.019;
                raw[i] = last * 3.2;
            }
            for (let i = 0; i < length; i++) {
                data[i] = i < fade ? raw[i] * (i / fade) + raw[length + i] * (1 - i / fade) : raw[i];
            }

            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.loop = true;

            // Voices live in the 300 Hz - 3 kHz band.
            const voiceBand = ctx.createBiquadFilter();
            voiceBand.type = 'bandpass';
            voiceBand.frequency.value = 900;
            voiceBand.Q.value = 0.7;

            this.crowdAmbienceGain = ctx.createGain();
            this.crowdAmbienceGain.gain.value = 0.05;
            // User-owned ambience level, distinct from the per-frame ducking above.
            this.crowdAmbienceUserGain = ctx.createGain();
            this.crowdAmbienceUserGain.gain.value = this.getCrowdAmbienceLevel();

            const panner = ctx.createPanner();
            panner.panningModel = 'HRTF';
            panner.distanceModel = 'inverse';
            panner.refDistance = 6;
            panner.maxDistance = 40;
            panner.rolloffFactor = 0.8;
            const floor = this.cachedVectors?.danceFloor || CLUB_POSITIONS.danceFloor;
            AudioUtils.setPannerPosition(panner, floor.x, 1.6, floor.z);

            source.connect(voiceBand);
            voiceBand.connect(this.crowdAmbienceGain);
            this.crowdAmbienceGain.connect(this.crowdAmbienceUserGain);
            this.crowdAmbienceUserGain.connect(panner);
            panner.connect(this.audioCompressor || ctx.destination);
            source.start(0);

            this.crowdAmbienceSource = source;
            this.crowdAmbiencePanner = panner;
            log.info('🗣️ Crowd ambience bed started');
        } catch (err) {
            log.warn('🗣️ Crowd ambience unavailable:', err);
        }
    }

    /**
     * Validate that a user-supplied audio URL is safe to hand to <audio src>.
     *
     * Rejects:
     *  - non-http(s)/blob schemes (javascript:, data:, file:, ws:, …)
     *  - URLs carrying embedded credentials (https://user:pass@host/…) which leak
     *    into network logs, referrers and error strings
     *  - plain http:// while the page itself is served over https, because the
     *    browser silently blocks the request as mixed content and the user is
     *    left with a stream that "just doesn't play"
     */
    _isSafeAudioUrl(url) {
        return AudioUtils.isSafeAudioUrl(url, window.location.href);
    }

    /**
     * Connect the (single) audio element to the analyser and spatial chain ONCE.
     * createMediaElementSource throws InvalidStateError if called twice for the
     * same element, so this guard is the source of truth for all audio entry points.
     */
    _connectAudioSourceOnce() {
        if (!this.audioElement || !window.AudioContext) return;
        // Every play request is a user gesture: resume a context the browser has
        // suspended since (interruption, backgrounding). Returning before this once
        // the source existed made "Press Play again" unable to ever restore sound.
        this._ensureAudioContext();
        if (this.audioSource) return;
        try {
            this.audioSource = this.audioContext.createMediaElementSource(this.audioElement);
            
            // Pre-spatial analyser tap ensures lighting and VJ reactivity remain 100% full-bandwidth
            if (this.pannerLeft && this.pannerRight && this.airAbsorptionFilter && this.audioCompressor) {
                if (this.paMonoInput) {
                    this.paMonoInput.connect(this.airAbsorptionFilter);
                    if (this.monitorPannerLeft && this.monitorPannerRight) {
                        this.paMonoInput.connect(this.monitorPannerLeft);
                        this.paMonoInput.connect(this.monitorPannerRight);
                    }
                    if (this.subFilter && this.subGain) {
                        this.paMonoInput.connect(this.subFilter);
                    }
                }
                // Directional Mains (each through its own propagation delay when RoomAcoustics is present)
                this._connectPaStack(this.airAbsorptionFilter, 'left', this.pannerLeft);
                this._connectPaStack(this.airAbsorptionFilter, 'right', this.pannerRight);

                // Occlusion sits between the panners and the bus so leaving the room
                // muffles the PA without touching the reverb tail or the sub channel.
                const busIn = this.occlusionFilter || this.audioCompressor;
                this.pannerLeft.connect(busIn);
                this.pannerRight.connect(busIn);
                if (this.rearDelayNode && this.rearDelayGain && this.pannerRearLeft && this.pannerRearRight) {
                    this.airAbsorptionFilter.connect(this.rearDelayNode);
                    this.rearDelayNode.connect(this.rearDelayGain);
                    this._connectPaStack(this.rearDelayGain, 'rearLeft', this.pannerRearLeft);
                    this._connectPaStack(this.rearDelayGain, 'rearRight', this.pannerRearRight);
                    this.pannerRearLeft.connect(busIn);
                    this.pannerRearRight.connect(busIn);
                }
                if (this.monitorPannerLeft && this.monitorPannerRight && this.monitorGain) {
                    this.monitorPannerLeft.connect(this.monitorGain);
                    this.monitorPannerRight.connect(this.monitorGain);
                    this.monitorGain.connect(busIn);
                }
                if (this.occlusionFilter) {
                    // The second stage (street) sits after the first; either alone reaches the bus.
                    this.occlusionFilter.connect(this.occlusionFilter2 || this.audioCompressor);
                    if (this.occlusionFilter2) this.occlusionFilter2.connect(this.audioCompressor);
                }

                // Sub-bass Channel
                if (this.subFilter && this.subGain) {
                    this.subFilter.connect(this.subGain);
                    this.subGain.connect(this.audioCompressor);
                }

                // Warehouse Room Ambience
                if (this.roomDelay && this.roomDelayGain) {
                    this.airAbsorptionFilter.connect(this.roomDelay);
                    this.roomDelay.connect(this.roomDelayGain);
                    this.roomDelayGain.connect(this.audioCompressor);
                }

                // Convolution reverb send
                if (this.reverbSend) {
                    this.airAbsorptionFilter.connect(this.reverbSend);
                }

                // Early reflections of the PA (not on the Balanced tier; see _updateRoomPropagation)
                this._erFed = false;
                if (this._earlyReflections && this.erFilter && this.graphicsTier !== 'balanced') {
                    this.airAbsorptionFilter.connect(this.erFilter);
                    this._erFed = true;
                }
            }
            this._connectMusicInput(this.audioSource);
            log.info('🎚️ Audio analyser and 3D spatial acoustics connected');
        } catch (err) {
            log.warn('🎚️ Could not connect audio source:', err);
        }
    }

    /** Route a feed to a PA panner, through that stack's propagation delay when it has one. */
    _connectPaStack(from, key, panner) {
        const delay = this._paStackDelayNode(key);
        if (delay) {
            from.connect(delay);
            delay.connect(panner);
        } else {
            from.connect(panner);
        }
    }

    _connectMusicInput(source, monitor = null) {
        source.connect(this.audioAnalyser);
        if (this.kickFilter) source.connect(this.kickFilter);
        if (this.rhythmFilter) source.connect(this.rhythmFilter);
        let audible = monitor || source;
        if (monitor) source.connect(monitor);
        if (this.djFxInput && this.djFxOutput) {
            audible.connect(this.djFxInput);
            audible = this.djFxOutput;
        }
        if (this.pannerLeft && this.pannerRight && this.airAbsorptionFilter && this.audioCompressor) {
            if (this.paMonoInput) {
                audible.connect(this.spatialInput || this.paMonoInput);
            } else {
                audible.connect(this.airAbsorptionFilter);
                if (this.monitorPannerLeft && this.monitorPannerRight) {
                    audible.connect(this.monitorPannerLeft);
                    audible.connect(this.monitorPannerRight);
                }
                if (this.subFilter && this.subGain) audible.connect(this.subFilter);
            }
        } else if (this.audioCompressor) {
            audible.connect(this.audioCompressor);
        }
        // The straight feed (open only in the Audio stream sound mode).
        if (this.streamInput) audible.connect(this.streamInput);
    }

    /** Remote music drives the same PA, room acoustics and detectors as a local track. */
    startNetworkMusic(stream, state) {
        this._ensureAudioElement();
        this._connectAudioSourceOnce();
        if (!this.audioSource || !this.audioContext) throw new Error('The club audio graph is unavailable.');
        this.audioElement.pause();
        this._stopSoundCloudPlayer();
        const source = this.audioContext.createMediaStreamSource(stream);
        const gain = this.audioContext.createGain();
        gain.gain.value = state?.localInput ? 1 : state?.playing ? (this._audioVolume ?? 1) : 0;
        const monitor = state?.localInput ? this.audioContext.createGain() : null;
        if (monitor) monitor.gain.value = 0;
        const element = document.createElement('audio');
        element.muted = true;
        element.srcObject = stream;
        source.connect(gain);
        this._connectMusicInput(gain, monitor);
        const remote = { source, gain, monitor, element, previousKind: this._audioKind, previousTitle: this.nowPlayingLabel };
        this._networkMusic = remote;
        this._writeDJEffects();
        this._audioKind = 'network';
        this.nowPlayingLabel = state?.title || 'Host broadcast';
        if (typeof this.syncDJFromSet === 'function') this.syncDJFromSet({ label: this.nowPlayingLabel });
        element.play().catch(error => {
            if (this._networkMusic === remote) this.showErrorMessage(`Broadcast playback was blocked: ${error.message}. Press Listen along again.`);
        });
        return remote;
    }

    stopNetworkMusic(remote) {
        remote.source.disconnect();
        remote.gain.disconnect();
        remote.monitor?.disconnect();
        remote.element.pause();
        remote.element.srcObject = null;
        if (this._networkMusic === remote) {
            this._networkMusic = null;
            if (this._audioKind === 'network') {
                this._audioKind = remote.previousKind;
                this.nowPlayingLabel = remote.previousTitle;
            }
            this._writeDJEffects();
        }
    }

    /**
     * The head's up vector. `camera.upVector` is a static +Y, so a tilted head left the
     * HRTF field upright; this transforms +Y by the same world matrix getForwardRay() uses.
     * Reuses two vectors, so it allocates nothing per frame.
     */
    _listenerUp(cam) {
        const fallback = cam.upVector || BABYLON.Vector3.Up();
        if (!cam.getWorldMatrix || !BABYLON.Vector3.TransformNormalToRef || !BABYLON.Vector3.Zero) return fallback;
        if (!this._listenerUpScratch) {
            this._listenerUpScratch = { local: BABYLON.Vector3.Up(), world: BABYLON.Vector3.Zero() };
        }
        const { local, world } = this._listenerUpScratch;
        BABYLON.Vector3.TransformNormalToRef(local, cam.getWorldMatrix(), world);
        return world.lengthSquared() > 1e-6 ? world.normalize() : fallback;
    }

    /**
     * Update Web Audio listener position, orientation, and acoustic attenuation based on camera.
     */
    updateSpatialAudioListener() {
        if (!this.audioContext || this.audioContext.state !== 'running') return;
        const cam = this.scene ? this.scene.activeCamera : null;
        if (!cam) return;

        const pos = cam.globalPosition || cam.position;
        const now = this.audioContext.currentTime;
        const listener = this.audioContext.listener;

        // Update listener position. Every coordinate goes through AudioUtils.audioX because
        // Web Audio is right-handed and Babylon is left-handed (see AudioUtils.audioX).
        if (listener.positionX && listener.positionX.setTargetAtTime) {
            VRClubAudio._setAudioTarget(listener.positionX, AudioUtils.audioX(pos.x), now, 0.03, 1e-3);
            VRClubAudio._setAudioTarget(listener.positionY, pos.y, now, 0.03, 1e-3);
            VRClubAudio._setAudioTarget(listener.positionZ, pos.z, now, 0.03, 1e-3);
        } else if (listener.setPosition) {
            listener.setPosition(AudioUtils.audioX(pos.x), pos.y, pos.z);
        }

        // Update listener orientation
        if (cam.getForwardRay) {
            const ray = cam.getForwardRay();
            const fwd = ray.direction;
            const up = this._listenerUp(cam);
            // 20 ms: HRTF localisation has to keep up with a quick head turn; 80 ms audibly trailed it.
            if (listener.forwardX && listener.forwardX.setTargetAtTime) {
                VRClubAudio._setAudioTarget(listener.forwardX, AudioUtils.audioX(fwd.x), now, 0.02, 5e-4);
                VRClubAudio._setAudioTarget(listener.forwardY, fwd.y, now, 0.02, 5e-4);
                VRClubAudio._setAudioTarget(listener.forwardZ, fwd.z, now, 0.02, 5e-4);
                VRClubAudio._setAudioTarget(listener.upX, AudioUtils.audioX(up.x), now, 0.02, 5e-4);
                VRClubAudio._setAudioTarget(listener.upY, up.y, now, 0.02, 5e-4);
                VRClubAudio._setAudioTarget(listener.upZ, up.z, now, 0.02, 5e-4);
            } else if (listener.setOrientation) {
                listener.setOrientation(AudioUtils.audioX(fwd.x), fwd.y, fwd.z, AudioUtils.audioX(up.x), up.y, up.z);
            }
        }

        // Real-world acoustic zone attenuation:
        // In NOCTURNE, PA is at z = -16; in Gashouder, front & rear truss PA arrays cover both halves of the arena.
        const isGashouder = this.venueId === 'gashouder';
        const isParadiso = this.venueId === 'paradiso';
        // Gashouder's front stacks hang at z -11.85, Paradiso's at its stage front (not NOCTURNE's -14 reference).
        const stageZ = isGashouder ? -11.85 : isParadiso ? window.PARADISO_VENUE.pa.z : -14;
        const frontStageDist = Math.sqrt(pos.x * pos.x + Math.pow(pos.z - stageZ, 2));
        const distToStage = isGashouder
            ? Math.min(frontStageDist, Math.sqrt(pos.x * pos.x + Math.pow(pos.z - 11.85, 2)))
            : frontStageDist;
        // Height is a second acoustic, not a change to the floor's 2D distance (the stair sweep and the
        // sub channel depend on that). The balcony ear is near the flown boxes; the deck soffit is not.
        const zones = _paListenerZones(pos.x, pos.y, pos.z, this.venueId);

        // How far outdoors the listener is (0 in the club and vestibule, 1 on the street) and how far from the door.
        // Gashouder is a sealed 54 m circular indoor hall with no street vestibule: never apply NOCTURNE's street/stair muffling.
        const city = !isGashouder && !isParadiso && typeof window !== 'undefined' ? window.CityLayout : null;
        const paradiso = isParadiso ? window.ParadisoLayout : null;
        const exterior = paradiso ? paradiso.outdoorAmount(pos.x, pos.z) : city ? city.exteriorAmount(pos.x, pos.z) : 0;
        const doorDistance = paradiso ? Math.hypot(pos.x, pos.z - window.PARADISO_VENUE.foyer.frontZ)
            : city ? city.doorDistance(pos.x, pos.z) : 0;
        // How enclosed in the room the listener is: 1 on the dance floor, easing to 0 at the top of the entrance
        // stair. Everything the room itself produces — the direct PA, its tail, its early reflection and the chatter
        // — follows this one curve, so walking down the stair opens the club up gradually instead of all at once.
        const venue = !isGashouder && !isParadiso && typeof window !== 'undefined' ? window.VenueLayout : null;
        const enclosure = paradiso ? paradiso.enclosure(pos.z) : venue && venue.vestibule ? venue.vestibule.enclosure(pos.z) : 1;

        // Listener-local PA presence for character performance only. Beat/BPM/show analysis remains on the
        // unattenuated analyser tap; this scalar merely lets the crowd and DJ calm as this guest leaves the room.
        const distancePresence = Math.max(0.65, Math.min(1, 1 - Math.max(0, distToStage - 4) / 34));
        const heightPresence = (1 + 0.18 * zones.onDeck) * (1 - 0.35 * zones.cover) * (1 - 0.08 * zones.shelf);
        this._localPaPresence = distancePresence * enclosure * (1 - exterior) * heightPresence;

        // The listener's own acoustic situation, read by getVoiceAcoustics for every remote voice and footfall.
        const ear = this._acousticListener || (this._acousticListener = { x: 0, y: 0, z: 0, enclosure: 1, exterior: 0, cover: 0 });
        ear.x = pos.x; ear.y = pos.y; ear.z = pos.z;
        ear.enclosure = enclosure; ear.exterior = exterior; ear.cover = zones.cover;
        let monitorLevel = -1;
        
        // Nearfield DJ booth studio monitors: crisp direct sound in the booth behind the main PA line,
        // fading smoothly to zero out on the dance floor so they never compete with the flown PA arrays.
        if (this.monitorGain && this.monitorGain.gain) {
            if (isGashouder) {
                const stage = window.GASHOUDER_VENUE?.stage || { consoleZ: -19.2, height: 1.8 };
                // Operator sweet spot behind the Gashouder DJ table (z ≈ -20.1, x = 0, elevated stage y >= 1.8)
                const boothCenterZ = stage.consoleZ - 0.85;
                const boothDist = Math.hypot(pos.x / 2.8, pos.z - boothCenterZ);
                const onStage = Math.max(0, Math.min(1, (pos.y - (stage.height - 0.6)) / 1.2));
                const boothProximity = Math.max(0, Math.min(1, 1 - Math.max(0, boothDist - 1.1) / 4.8)) * (0.35 + 0.65 * onStage);
                const monLevel = 0.92 * boothProximity * boothProximity * (3 - 2 * boothProximity);
                VRClubAudio._setAudioTarget(this.monitorGain.gain, monLevel, now, 0.05);
                monitorLevel = monLevel;
            } else {
                const boothZ = isParadiso ? window.PARADISO_VENUE.dj.tableZ - 0.85 : -18.9;
                const boothDist = Math.hypot(pos.x / 2.2, pos.z - boothZ);
                const boothProximity = Math.max(0, Math.min(1, 1 - Math.max(0, boothDist - 0.6) / 3.2));
                const monLevel = 0.58 * boothProximity * boothProximity * (3 - 2 * boothProximity) * enclosure * (1 - exterior);
                VRClubAudio._setAudioTarget(this.monitorGain.gain, monLevel, now, 0.05);
                monitorLevel = monLevel;
            }
        }

        // Sub-bass intensity: peak punch on dance floor (0-8m from stage), rolling off gently near entrance
        if (this.subGain && this.subGain.gain) {
            let subLevel = Math.max(0.45, Math.min(1.15, 1.15 - (distToStage / 22) * 0.55));
            // Through the wall the sub is what carries: the thump stays present at the door and fades down the street.
            if (exterior > 0) subLevel += (Math.max(0.5, 0.95 - doorDistance * 0.018) - subLevel) * exterior;
            VRClubAudio._setAudioTarget(this.subGain.gain, subLevel, now, 0.05);
        }

        // Air absorption: high frequency roll-off with distance
        if (this.airAbsorptionFilter && this.airAbsorptionFilter.frequency) {
            const open = Math.max(5000, Math.min(18000, 18000 - distToStage * 650));
            const cutoff = _logMix(open * (1 + 0.12 * zones.onDeck), 3200, zones.cover);
            VRClubAudio._setAudioTarget(this.airAbsorptionFilter.frequency, cutoff, now, 0.05, 1.0);
        }

        // Reverb send rises with distance. Standing in front of the PA you hear the
        // box; at the back of the room you mostly hear the room. The room's tail and its early
        // reflection stay inside it: they fade out across the doorway and the stair, and on the
        // street neither is heard. Without that fade the stairwell got the room's full-band tail at
        // its loudest, which is most of why the club used to sound wide open from up there.
        const soundMode = this.getSoundMode();
        if (this.reverbSend && this.reverbSend.gain) {
            // Comfortable keeps the room but halves its tail.
            const wet = Math.max(0.08, Math.min(0.62, distToStage / 30)) * enclosure * (1 - exterior)
                * (1 - 0.4 * zones.onDeck) * (1 + 0.35 * zones.cover) * (1 + 0.25 * zones.shelf)
                * (soundMode === 'comfortable' ? 0.5 : 1);
            VRClubAudio._setAudioTarget(this.reverbSend.gain, wet, now, 0.12);
        }
        if (this.roomDelayGain && this.roomDelayGain.gain) {
            // The spatial early reflections (_buildRoomAcoustics) now carry the room's first echoes; this mono tap
            // stays as a quieter diffuse onset, and is an echo Comfortable leaves out.
            const tap = soundMode !== 'realistic' ? 0 : this._earlyReflections ? 0.1 : 0.18;
            VRClubAudio._setAudioTarget(this.roomDelayGain.gain, tap * enclosure * (1 - exterior), now, 0.12);
        }

        // Occlusion: the club room spans z -21..-5. Walking out toward the entrance and up the stair hall puts the
        // doorway and then the stair's turn between the listener and the PA, so the top end goes and the level drops.
        // It is ONE continuous sweep over that whole walk (VenueLayout.vestibule.enclosure), not a step at the
        // doorway: coming down the stair the muffling lifts gradually, and only opens right out at the dance floor.
        // Past the street door the whole building is between the listener and the music: only the low bass comes
        // through, a little more of it right at the door than down the street.
        if (this.occlusionFilter && this.occlusionFilter.frequency) {
            // Top of the stair, where only the street door is left, through to the open room.
            const STAIR_HZ = 520;
            const OPEN_HZ = 20000;
            const corridorCutoff = Math.exp(Math.log(STAIR_HZ) + (Math.log(OPEN_HZ) - Math.log(STAIR_HZ)) * enclosure);
            // Under the deck or in the bar alcove the top end closes toward a warm shelf. The stair
            // walk (x = 0) has no cover, so its 10 cm sweep is unchanged.
            const coveredCutoff = _logMix(_logMix(corridorCutoff, 780, zones.cover), 2400, zones.shelf);
            const leak = Math.max(0, 1 - doorDistance / 14);
            const streetCutoff = 90 + 90 * leak * leak;
            // Interpolate in log-frequency so the sweep is even to the ear.
            const lerpLog = (from, to) => Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * exterior);
            VRClubAudio._setAudioTarget(this.occlusionFilter.frequency, lerpLog(coveredCutoff, streetCutoff), now, 0.08, 1.0);
            if (this.occlusionFilter2 && this.occlusionFilter2.frequency) {
                VRClubAudio._setAudioTarget(this.occlusionFilter2.frequency, lerpLog(22050, streetCutoff), now, 0.08, 1.0);
            }
            if (this.audioMasterGain && this.audioMasterGain.gain) {
                const indoorGain = (0.72 + (1.15 - 0.72) * enclosure) * (1 + 0.08 * zones.onDeck) * (1 - 0.12 * zones.cover);
                // Outdoors the make-up gain keeps the thump present at the door, and the level then falls with distance
                // from it (the sound comes up the entrance stair and out of the door): -6 dB 8 m out, -10 dB on the far
                // pavement, -18 dB at the end of the block.
                const streetGain = 1.25 / (1 + Math.max(0, doorDistance - 2) / 6);
                // The audio stream is the stream: a flat 1, wherever the listener stands (the crowd bed and footfalls
                // that share this stage follow it).
                const masterTarget = soundMode === 'stream' ? 1 : indoorGain + (streetGain - indoorGain) * exterior;
                VRClubAudio._setAudioTarget(this.audioMasterGain.gain, masterTarget, now, 0.15);
            }
        }

        // Crowd bed ducks under a loud PA and comes up in the gaps between tracks. The chatter is in the room, so it
        // fades out across the doorway and the stair with everything else; nobody is chattering on the street.
        if (this.crowdAmbienceGain && this.crowdAmbienceGain.gain) {
            const energy = this._audioFrameData ? this._audioFrameData.average : 0;
            const bedScale = Number.isFinite(this._crowdBedScale) ? this._crowdBedScale : 1;
            const level = Math.max(0.012, 0.085 - energy * 0.14) * enclosure * (1 - exterior) * bedScale;
            VRClubAudio._setAudioTarget(this.crowdAmbienceGain.gain, level, now, 0.4);
        }

        this._updateRoomPropagation(pos, now, enclosure, exterior, zones.cover, monitorLevel);
    }

    _lookaheadEnabled() {
        if (this.venueId !== 'gashouder') return false;
        if (this._gashouderLookaheadEnabled === undefined) {
            try { this._gashouderLookaheadEnabled = localStorage.getItem(VRClubAudio.GASHOUDER_LOOKAHEAD_KEY) !== '0'; }
            catch (_) { this._gashouderLookaheadEnabled = true; }
        }
        return this._gashouderLookaheadEnabled;
    }

    isGashouderLookaheadEnabled() {
        const enabled = this._lookaheadEnabled();
        if (enabled) this._ensureGashouderLookaheadMonitor();
        return enabled;
    }

    setGashouderLookaheadEnabled(enabled) {
        if (this.venueId !== 'gashouder') return false;
        if (typeof this.guardHostControl === 'function' && !this.guardHostControl('lights')) return false;
        const next = !!enabled;
        if (next === this._lookaheadEnabled()) return true;
        this._gashouderLookaheadEnabled = next;
        try { localStorage.setItem(VRClubAudio.GASHOUDER_LOOKAHEAD_KEY, next ? '1' : '0'); }
        catch (_) { this.showErrorMessage?.('Ahead analysis is active for this visit, but this browser could not save the setting.'); }
        if (next) {
            this._gashouderLookaheadFailureUrl = null;
            this._setGashouderLookaheadStatus('WAITING FOR SEEKABLE MUSIC');
            this._ensureGashouderLookaheadMonitor();
        } else {
            if (this._gashouderLookaheadTimer) clearInterval(this._gashouderLookaheadTimer);
            this._gashouderLookaheadTimer = null;
            this._disposeGashouderLookaheadScan();
            this._setGashouderLookaheadStatus('OFF');
        }
        return true;
    }

    getGashouderLookaheadWindow(
        leadSeconds = VRClubAudio.GASHOUDER_LOOKAHEAD_SECONDS,
        spanSeconds = VRClubAudio.GASHOUDER_LOOKAHEAD_WINDOW_SECONDS
    ) {
        const state = this._validGashouderPreview();
        if (!state || !Number.isFinite(leadSeconds) || !Number.isFinite(spanSeconds) || spanSeconds <= 0) return null;
        const energy = this._gashouderPreviewWindowEnergy(state, this.audioElement.currentTime + leadSeconds, spanSeconds);
        return energy !== null && energy >= 0.001 ? energy : null;
    }

    _validGashouderPreview() {
        const state = this._gashouderLookahead, audio = this.audioElement;
        if (!this._lookaheadEnabled() || !state || !audio || audio.paused || audio.ended ||
            audio.seeking ||
            !['stream', 'file'].includes(this._audioKind) || this.audioContext?.state !== 'running' ||
            (audio.currentSrc || audio.src) !== state.sourceUrl || !state.started || state.failed ||
            !Number.isFinite(audio.currentTime)) return null;
        if (state.pulseTimes && !this._gashouderPreviewContinuous(state, audio)) return null;
        return state;
    }

    _gashouderPreviewWindowEnergy(state, start, spanSeconds) {
        const end = start + spanSeconds;
        const minSamples = Math.max(4, Math.min(6, Math.floor(spanSeconds / 2)));
        const edgeTolerance = Math.min(3, Math.max(1.5, spanSeconds * 0.2));
        const capacity = state.times.length, oldest = (state.writeIndex - state.count + capacity) % capacity;
        let count = 0, sum = 0, first = Infinity, last = -Infinity;
        for (let i = 0; i < state.count; i++) {
            const index = (oldest + i) % capacity, time = state.times[index];
            if (time < start || time > end) continue;
            first = Math.min(first, time);
            last = Math.max(last, time);
            sum += state.energy[index];
            count++;
        }
        return count >= minSamples && first <= start + edgeTolerance && last >= end - edgeTolerance
            ? sum / count : null;
    }

    getGashouderLookaheadEnergy() {
        return this.getGashouderLookaheadWindow(
            VRClubAudio.GASHOUDER_LOOKAHEAD_SECONDS,
            VRClubAudio.GASHOUDER_LOOKAHEAD_WINDOW_SECONDS
        );
    }

    /** Reused source-time evidence; loudness alone can never arm a return. */
    getGashouderTransitionForecast() {
        const state = this._validGashouderPreview(), audio = this.audioElement;
        if (!state?.pulseCount) return null;
        const now = audio.currentTime;
        const capacity = state.pulseTimes.length;
        const oldest = (state.pulseWrite - state.pulseCount + capacity) % capacity;
        const coveredFrom = state.pulseTimes[oldest];
        if (coveredFrom > now + 2 || state.lastPulseTime < now + 6) return null;
        if (state.forecastWrite === state.pulseWrite && Math.abs(now - state.forecastTime) < 0.1) {
            return Number.isFinite(state.forecast.breakAt) || Number.isFinite(state.forecast.returnAt)
                ? state.forecast : null;
        }
        state.forecastWrite = state.pulseWrite;
        state.forecastTime = now;
        const result = state.forecast;
        result.breakAt = Infinity;
        result.returnAt = Infinity;
        result.confidence = 0;
        result.strength = null;
        const beat = 60 / (this.vjDirector?.bpm || 128);
        let last = coveredFrom, group = 0, candidate = Infinity, hits = 0;
        for (let i = 0; i < state.pulseCount; i++) {
            const index = (oldest + i) % capacity;
            if (!state.pulseKicks[index]) continue;
            const time = state.pulseTimes[index], gap = time - last;
            if (gap >= 4 * beat) {
                if (group >= 3 && last + beat >= now - 0.15 && last + beat <= now + 12) {
                    result.breakAt = Math.min(result.breakAt, last + beat);
                    result.confidence = 0.85;
                }
                candidate = time;
                hits = 1;
                group = 1;
            } else if (gap >= 0.65 * beat && gap <= 1.35 * beat) {
                group++;
                if (Number.isFinite(candidate)) hits++;
            } else {
                group = 1;
                candidate = Infinity;
                hits = 0;
            }
            if (hits >= 3 && candidate >= now - beat * 0.75 && candidate <= now + 12 &&
                candidate < result.returnAt && candidate - 4 * beat >= coveredFrom) {
                const before = this._gashouderPreviewWindowEnergy(state, candidate - 4 * beat, 4 * beat);
                const after = this._gashouderPreviewWindowEnergy(state, candidate, 4 * beat);
                result.returnAt = candidate;
                result.confidence = 0.85;
                result.strength = Number.isFinite(before) && Number.isFinite(after)
                    ? Math.min(1, after / 0.4) * 0.6 +
                        Math.max(0, Math.min(1, (after - before) / 0.25)) * 0.4
                    : null;
            }
            last = time;
        }
        if (group >= 3 && state.lastPulseTime - last >= 4 * beat &&
            last + beat >= now - 0.15 && last + beat <= now + 12) {
            result.breakAt = Math.min(result.breakAt, last + beat);
            result.confidence = 0.85;
        }
        return Number.isFinite(result.breakAt) || Number.isFinite(result.returnAt) ? result : null;
    }

    _gashouderPreviewContinuous(state, audio) {
        const now = performance.now(), time = audio.currentTime;
        const continuous = state.playTime === undefined ||
            Math.abs(time - state.playTime - (now - state.playClock) / 1000 * (audio.playbackRate || 1)) < 1;
        state.playTime = time;
        state.playClock = now;
        if (!continuous) {
            state.started = false;
            state.seekRequested = false;
            this._clearGashouderPreviewEvidence(state);
        }
        return continuous;
    }

    _clearGashouderPreviewEvidence(state) {
        state.count = state.writeIndex = state.pulseCount = state.pulseWrite = 0;
        state.lastPulseTime = state.lastSampleTime = -Infinity;
        state.detector = VJDirector.createKickPreview(this.vjDirector?.bpm);
        state.band = { peak: 0.001, at: 0, short: 0, long: 0, started: false, quietSince: 0 };
        state.forecastWrite = undefined;
    }

    getGashouderLookaheadStatus() {
        if (!this.isGashouderLookaheadEnabled()) return 'OFF';
        const audio = this.audioElement, state = this._gashouderLookahead;
        if (!audio || audio.paused || audio.ended) return 'WAITING FOR PLAYBACK';
        if (this._audioKind !== 'stream' && this._audioKind !== 'file') {
            return this._audioKind === 'network' ? 'LIVE AUDIO HAS NO LOOKAHEAD' : 'THIS MUSIC SOURCE CANNOT BE SCANNED';
        }
        if (this.audioContext?.state !== 'running') return 'AUDIO ANALYSIS IS NOT RUNNING';
        if (state && (audio.currentSrc || audio.src) !== state.sourceUrl) return 'LOADING MUSIC FOR ANALYSIS';
        if (state?.failed) return state.status || 'SOURCE CANNOT BE ANALYZED';
        const energy = this.getGashouderLookaheadEnergy();
        return energy === null
            ? this._gashouderLookaheadStatus === 'READY' ? 'SCANNING THE NEXT MINUTE'
                : this._gashouderLookaheadStatus || 'WAITING FOR SEEKABLE MUSIC'
            : 'READY · 60 s ahead';
    }

    _ensureGashouderLookaheadMonitor() {
        if (!this._gashouderLookaheadTimer) {
            this._gashouderLookaheadTimer = setInterval(
                () => this._updateGashouderLookahead(),
                VRClubAudio.GASHOUDER_LOOKAHEAD_SAMPLE_MS
            );
        }
        this._updateGashouderLookahead();
    }

    _setGashouderLookaheadStatus(status) {
        if (this._gashouderLookaheadStatus === status) return;
        this._gashouderLookaheadStatus = status;
        if (window.dispatchEvent && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new window.CustomEvent('gashouderlookaheadchange'));
        }
        if (this._vrQuickMenuPage === 'show' && this._vrQuickMenuRoot?.isEnabled()) {
            const button = this._vrQuickMenuButtons?.find(item => item.action === 'gashouderLookahead');
            if (button) this._drawVRQuickMenuButton(button);
        }
    }

    _updateGashouderLookahead() {
        if (!this._lookaheadEnabled()) return;
        const audio = this.audioElement;
        if (!audio || audio.paused || audio.ended || audio.seeking) {
            this._gashouderLookahead?.media.pause();
            this._setGashouderLookaheadStatus('WAITING FOR PLAYBACK');
            return;
        }
        if (this._audioKind !== 'stream' && this._audioKind !== 'file') {
            this._disposeGashouderLookaheadScan();
            this._setGashouderLookaheadStatus(this._audioKind === 'network'
                ? 'LIVE AUDIO HAS NO LOOKAHEAD' : 'THIS MUSIC SOURCE CANNOT BE SCANNED');
            return;
        }
        if (!this.audioContext || this.audioContext.state !== 'running') {
            this._setGashouderLookaheadStatus('AUDIO ANALYSIS IS NOT RUNNING');
            return;
        }
        const sourceUrl = audio.currentSrc || audio.src;
        if (!sourceUrl) {
            this._setGashouderLookaheadStatus('WAITING FOR SEEKABLE MUSIC');
            return;
        }
        if (this._gashouderLookahead && this._gashouderLookahead.sourceUrl !== sourceUrl) {
            this._disposeGashouderLookaheadScan();
        }
        if (this._gashouderLookaheadFailureUrl !== sourceUrl && !this._gashouderLookahead) {
            this._createGashouderLookaheadScan(sourceUrl);
        }
        const state = this._gashouderLookahead;
        if (!state || state.failed) {
            if (state?.status) this._setGashouderLookaheadStatus(state.status);
            return;
        }
        if (!Number.isFinite(audio.duration) || !Number.isFinite(audio.currentTime)) {
            this._setGashouderLookaheadStatus('THIS SOURCE DOES NOT HAVE A SEEKABLE END');
            return;
        }
        this._gashouderPreviewContinuous(state, audio);
        const target = audio.currentTime + 0.25;
        const end = audio.currentTime + VRClubAudio.GASHOUDER_LOOKAHEAD_SECONDS +
            VRClubAudio.GASHOUDER_LOOKAHEAD_WINDOW_SECONDS;
        if (audio.duration < end) {
            this._setGashouderLookaheadStatus('LESS THAN 76 s OF MUSIC REMAINS');
            return;
        }
        if (!VRClubAudio._lookaheadRangeContains(audio.seekable, target)) {
            this._setGashouderLookaheadStatus('SOURCE CANNOT SEEK TO THE PREVIEW');
            return;
        }
        if (state.media.readyState < 1) {
            this._setGashouderLookaheadStatus('LOADING MUSIC FOR ANALYSIS');
            return;
        }
        if (!state.started) {
            if (!state.seekRequested) this._seekGashouderLookahead(state, target);
            else if (performance.now() - state.seekRequestedAt > 8000) {
                state.failed = true;
                state.status = 'SOURCE DID NOT SEEK TO THE PREVIEW';
                this._setGashouderLookaheadStatus(state.status);
            }
            return;
        }
        const ahead = state.media.currentTime - audio.currentTime;
        const windowCovered = this._gashouderPreviewWindowEnergy(
            state,
            audio.currentTime + VRClubAudio.GASHOUDER_LOOKAHEAD_SECONDS,
            VRClubAudio.GASHOUDER_LOOKAHEAD_WINDOW_SECONDS
        ) !== null;
        if (state.media.currentTime < target - 1 || (state.media.currentTime > end + 2 && !windowCovered)) {
            state.media.pause();
            state.pausedAtLimit = false;
            state.started = false;
            state.seekRequested = false;
            this._seekGashouderLookahead(
                state,
                state.media.currentTime > end + 2
                    ? Math.max(target, audio.currentTime + VRClubAudio.GASHOUDER_LOOKAHEAD_SECONDS - 2)
                    : target
            );
            return;
        }
        if (ahead > VRClubAudio.GASHOUDER_LOOKAHEAD_MAX_AHEAD_SECONDS) {
            state.media.pause();
            state.pausedAtLimit = true;
        } else if (state.pausedAtLimit && ahead < VRClubAudio.GASHOUDER_LOOKAHEAD_RESUME_AHEAD_SECONDS) {
            state.pausedAtLimit = false;
            this._playGashouderLookahead(state);
        } else if (state.media.paused && !state.pausedAtLimit && !state.media.ended) {
            this._playGashouderLookahead(state);
        }
        if (!state.media.paused) this._sampleGashouderLookahead(state);
        this._setGashouderLookaheadStatus(this.getGashouderLookaheadEnergy() === null
            ? state.status || 'SCANNING THE NEXT MINUTE' : 'READY');
    }

    static _lookaheadRangeContains(ranges, time) {
        if (!ranges || !Number.isFinite(time)) return false;
        for (let i = 0; i < ranges.length; i++) {
            if (time >= ranges.start(i) && time <= ranges.end(i)) return true;
        }
        return false;
    }

    _createGashouderLookaheadScan(sourceUrl) {
        if (!this.audioContext || typeof document === 'undefined') {
            this._setGashouderLookaheadStatus('AUDIO ANALYSIS IS NOT AVAILABLE');
            return;
        }
        const media = document.createElement('audio');
        media.crossOrigin = 'anonymous';
        media.preload = 'auto';
        media.loop = false;
        media.playbackRate = VRClubAudio.GASHOUDER_LOOKAHEAD_RATE;
        if ('preservesPitch' in media) media.preservesPitch = false;
        const state = {
            sourceUrl, media, source: null, analyser: null, silentGain: null,
            kickFilter: null, kickAnalyser: null, kickSamples: new Float32Array(VRClubAudio.GASHOUDER_LOOKAHEAD_FFT),
            detector: VJDirector.createKickPreview(this.vjDirector?.bpm),
            band: { peak: 0.001, at: 0, short: 0, long: 0, started: false, quietSince: 0 },
            steps: { count: 0, times: new Float64Array(64), lows: new Float32Array(64), raws: new Float32Array(64) },
            pulseTimes: new Float64Array(VRClubAudio.GASHOUDER_LOOKAHEAD_HISTORY_SECONDS * 60),
            pulseKicks: new Uint8Array(VRClubAudio.GASHOUDER_LOOKAHEAD_HISTORY_SECONDS * 60),
            pulseWrite: 0, pulseCount: 0, lastPulseTime: -Infinity,
            forecast: { breakAt: Infinity, returnAt: Infinity, confidence: 0, strength: 0 },
            bins: new Uint8Array(128),
            times: new Float64Array(VRClubAudio.GASHOUDER_LOOKAHEAD_HISTORY_SECONDS * 10),
            energy: new Float32Array(VRClubAudio.GASHOUDER_LOOKAHEAD_HISTORY_SECONDS * 10),
            writeIndex: 0, count: 0, lastSampleTime: -Infinity,
            started: false, seekRequested: false, seekRequestedAt: 0, targetTime: 0,
            pausedAtLimit: false, failed: false, status: 'LOADING MUSIC FOR ANALYSIS',
            silentSince: 0
        };
        try {
            state.source = this.audioContext.createMediaElementSource(media);
            state.analyser = this.audioContext.createAnalyser();
            state.analyser.fftSize = 256;
            state.analyser.smoothingTimeConstant = 0.12;
            state.silentGain = this.audioContext.createGain();
            // Keep the source audible to the analyser, but make the secondary graph silent at the destination.
            state.silentGain.gain.value = 0;
            state.source.connect(state.analyser);
            state.analyser.connect(state.silentGain);
            state.kickFilter = this.audioContext.createBiquadFilter();
            state.kickFilter.type = 'lowpass';
            // Pitch preservation is disabled: 4x playback moves the original 120 Hz band to 480 Hz.
            state.kickFilter.frequency.value = 120 * VRClubAudio.GASHOUDER_LOOKAHEAD_RATE;
            state.kickFilter.Q.value = 0.7;
            state.kickAnalyser = this.audioContext.createAnalyser();
            state.kickAnalyser.fftSize = VRClubAudio.GASHOUDER_LOOKAHEAD_FFT;
            state.source.connect(state.kickFilter);
            state.kickFilter.connect(state.kickAnalyser);
            state.kickAnalyser.connect(state.silentGain);
            state.silentGain.connect(this.audioContext.destination);
            state.onSeeked = () => {
                if (this._gashouderLookahead !== state || !state.seekRequested) return;
                if (Math.abs(media.currentTime - state.targetTime) > 1.5) {
                    state.failed = true;
                    state.status = 'SOURCE DID NOT SEEK TO THE PREVIEW';
                    this._setGashouderLookaheadStatus(state.status);
                    return;
                }
                this._playGashouderLookahead(state);
            };
            state.onError = () => {
                state.failed = true;
                state.status = 'SOURCE CANNOT BE ANALYZED';
                this._setGashouderLookaheadStatus(state.status);
            };
            media.addEventListener('seeked', state.onSeeked);
            media.addEventListener('error', state.onError);
            this._gashouderLookahead = state;
            media.src = sourceUrl;
            media.load();
            this._setGashouderLookaheadStatus(state.status);
        } catch (error) {
            this._gashouderLookaheadFailureUrl = sourceUrl;
            this._setGashouderLookaheadStatus('AUDIO ANALYSIS COULD NOT START');
            this.showErrorMessage?.(`Ahead analysis could not start: ${error.message}`);
            if (this._gashouderLookahead === state) this._gashouderLookahead = null;
            try { state.media.pause(); state.media.removeAttribute('src'); state.media.load(); } catch (_) { /* failed media setup */ }
            try { state.source?.disconnect(); } catch (_) { /* partial audio-graph teardown */ }
            try { state.analyser?.disconnect(); } catch (_) { /* partial audio-graph teardown */ }
            try { state.kickFilter?.disconnect(); state.kickAnalyser?.disconnect(); } catch (_) { /* partial audio-graph teardown */ }
            try { state.silentGain?.disconnect(); } catch (_) { /* partial audio-graph teardown */ }
        }
    }

    _seekGashouderLookahead(state, target) {
        if (state.media.readyState < 1 || !VRClubAudio._lookaheadRangeContains(state.media.seekable, target)) {
            this._setGashouderLookaheadStatus('WAITING FOR SEEKABLE MUSIC');
            return;
        }
        this._clearGashouderPreviewEvidence(state);
        state.targetTime = target;
        state.seekRequested = true;
        state.seekRequestedAt = performance.now();
        state.status = 'SCANNING THE NEXT MINUTE';
        try {
            state.media.currentTime = target;
            if (Math.abs(state.media.currentTime - target) <= 0.25) this._playGashouderLookahead(state);
        } catch (_) {
            state.seekRequested = false;
            this._setGashouderLookaheadStatus('SOURCE CANNOT SEEK 60 s AHEAD');
        }
    }

    _playGashouderLookahead(state) {
        if (this._gashouderLookahead !== state || state.failed || state.started && !state.media.paused) return;
        state.media.playbackRate = VRClubAudio.GASHOUDER_LOOKAHEAD_RATE;
        state.media.play().then(() => {
            if (this._gashouderLookahead !== state) return;
            state.started = true;
            state.status = 'SCANNING THE NEXT MINUTE';
            this._setGashouderLookaheadStatus(state.status);
        }).catch(error => {
            if (this._gashouderLookahead !== state) return;
            state.failed = true;
            state.status = 'BROWSER BLOCKED THE ANALYSIS AUDIO';
            this._setGashouderLookaheadStatus(state.status);
            this.showErrorMessage?.(`Ahead analysis was blocked by the browser: ${error.message}`);
        });
    }

    _sampleGashouderLookahead(state) {
        const time = state.media.currentTime;
        if (!Number.isFinite(time) || time <= state.lastSampleTime + 0.05) return;
        state.lastSampleTime = time;
        this._sampleGashouderPreviewKicks(state, time);
        state.analyser.getByteFrequencyData(state.bins);
        const bassEnd = Math.floor(state.bins.length * 0.1);
        const midEnd = Math.floor(state.bins.length * 0.5);
        let bass = 0, mid = 0, treble = 0;
        for (let i = 0; i < bassEnd; i++) bass += state.bins[i];
        for (let i = bassEnd; i < midEnd; i++) mid += state.bins[i];
        for (let i = midEnd; i < state.bins.length; i++) treble += state.bins[i];
        bass /= bassEnd * 255;
        mid /= (midEnd - bassEnd) * 255;
        treble /= (state.bins.length - midEnd) * 255;
        const energy = bass * 0.6 + mid * 0.3 + treble * 0.1;
        const index = state.writeIndex;
        state.times[index] = time;
        state.energy[index] = energy;
        state.writeIndex = (index + 1) % state.times.length;
        state.count = Math.min(state.count + 1, state.times.length);
        if (energy < 0.001) {
            if (!state.silentSince) state.silentSince = performance.now();
            if (performance.now() - state.silentSince > 6000) state.status = 'NO ANALYSIS DATA · QUIET OR CORS BLOCKED';
        } else {
            state.silentSince = 0;
            state.status = 'SCANNING THE NEXT MINUTE';
        }
    }

    _sampleGashouderPreviewKicks(state, time) {
        state.kickAnalyser.getFloatTimeDomainData(state.kickSamples);
        const rate = this.audioContext.sampleRate / VRClubAudio.GASHOUDER_LOOKAHEAD_RATE;
        const length = state.kickSamples.length, win = Math.max(1, Math.round(512 / VRClubAudio.GASHOUDER_LOOKAHEAD_RATE));
        const earliest = time - (length - win) / rate;
        let step = Number.isFinite(state.lastPulseTime) ? state.lastPulseTime + 1 / 60 : time;
        if (step < earliest) {
            // Never join detector history across unobserved audio (a throttled/hidden tab or stalled seek).
            this._clearGashouderPreviewEvidence(state);
            step = earliest;
        }
        for (; step <= time; step += 1 / 60) {
            const end = length - Math.round((time - step) * rate);
            const rms = VRClubAudio._windowRms(state.kickSamples, end - win, end);
            state.steps.count = 0;
            this._kickBandStep(state.band, rms, step * 1000, state.steps);
            const detector = state.detector, previous = detector.realOnsetCount;
            detector._detectKick(state.steps.lows[0], rms, step * 1000);
            const index = state.pulseWrite;
            state.pulseTimes[index] = step;
            state.pulseKicks[index] = detector.realOnsetCount !== previous ? 1 : 0;
            state.pulseWrite = (index + 1) % state.pulseTimes.length;
            state.pulseCount = Math.min(state.pulseCount + 1, state.pulseTimes.length);
            state.lastPulseTime = step;
        }
    }

    _disposeGashouderLookaheadScan() {
        const state = this._gashouderLookahead;
        this._gashouderLookahead = null;
        if (!state) return;
        try { state.media.pause(); } catch (_) { /* detached media */ }
        if (state.onSeeked) state.media.removeEventListener('seeked', state.onSeeked);
        if (state.onError) state.media.removeEventListener('error', state.onError);
        try { state.source?.disconnect(); } catch (_) { /* context may be closing */ }
        try { state.analyser?.disconnect(); } catch (_) { /* context may be closing */ }
        try { state.kickFilter?.disconnect(); state.kickAnalyser?.disconnect(); } catch (_) { /* context may be closing */ }
        try { state.silentGain?.disconnect(); } catch (_) { /* context may be closing */ }
        try { state.media.removeAttribute('src'); state.media.load(); } catch (_) { /* abort secondary media request */ }
    }

    _disposeGashouderLookahead() {
        if (this._gashouderLookaheadTimer) clearInterval(this._gashouderLookaheadTimer);
        this._gashouderLookaheadTimer = null;
        this._disposeGashouderLookaheadScan();
    }

    _resetGashouderLookaheadSource() {
        this._disposeGashouderLookaheadScan();
        this._gashouderLookaheadFailureUrl = null;
        if (this._lookaheadEnabled()) {
            this._setGashouderLookaheadStatus('WAITING FOR PLAYBACK');
            this._ensureGashouderLookaheadMonitor();
        }
    }

    /**
     * Swap the audio element src safely, revoking any previous blob URL to
     * avoid unbounded memory growth across file selections.
     */
    _setAudioSrc(newSrc) {
        if (!this.audioElement) return;
        this._resetGashouderLookaheadSource();
        const prev = this.audioElement.src;
        if (prev && prev.startsWith('blob:')) {
            try { URL.revokeObjectURL(prev); } catch (_) { /* ignore */ }
        }
        this.audioElement.src = newSrc;
    }
    
    getAudioData() {
        const frame = this._audioFrameData;
        if (!this.audioAnalyser || !this.audioDataArray ||
            !this.audioContext || this.audioContext.state !== 'running') {
            frame.bass = 0;
            frame.mid = 0;
            frame.treble = 0;
            frame.average = 0;
            frame.hasAudio = false;
            frame.low = this.kickAnalyser ? 0 : null;
            frame.lowRms = 0;
            frame.energy = this.kickAnalyser ? 0 : null;
            if (frame.kickSteps) frame.kickSteps.count = 0;
            return frame;
        }
        
        this.audioAnalyser.getByteFrequencyData(this.audioDataArray);
        
        // Split frequency data into bass, mid, treble
        const bassEnd = Math.floor(this.audioDataArray.length * 0.1);
        const midEnd = Math.floor(this.audioDataArray.length * 0.5);
        
        let bassSum = 0, midSum = 0, trebleSum = 0;
        
        for (let i = 0; i < bassEnd; i++) {
            bassSum += this.audioDataArray[i];
        }
        for (let i = bassEnd; i < midEnd; i++) {
            midSum += this.audioDataArray[i];
        }
        for (let i = midEnd; i < this.audioDataArray.length; i++) {
            trebleSum += this.audioDataArray[i];
        }
        
        const bass = bassSum / bassEnd / 255;
        const mid = midSum / (midEnd - bassEnd) / 255;
        const treble = trebleSum / (this.audioDataArray.length - midEnd) / 255;
        const average = (bass + mid + treble) / 3;
        
        // Check if audio is actually playing
        const hasAudio = average > 0.01;
        const audioEl = this.audioElement;
        const muted = !!(audioEl && (audioEl.muted || audioEl.volume === 0));
        const nowMs = typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
            ? performance.now()
            : 0;

        // === SILENT-ANALYSER HEURISTIC ===
        // A cross-origin stream WITHOUT `Access-Control-Allow-Origin` still plays
        // through <audio>, but the Web Audio graph receives a tainted (silent)
        // source, so every FFT bin reads 0 forever. Previously this looked exactly
        // like "the club just isn't reacting to the music" with nothing in the
        // console. Detect it and tell the user once, but describe it as a
        // heuristic: a legitimately silent stream intro can look the same.
        if (average > 0) {
            this._analyserHadNonZero = true;
            this._silentAnalyserSinceMs = null;
        } else if (!this._corsWarningShown && audioEl &&
            !audioEl.paused && !audioEl.ended && !muted && audioEl.currentTime > 2) {
            if (average === 0) {
                if (this._silentAnalyserSinceMs == null) this._silentAnalyserSinceMs = nowMs;
                const windowMs = this._analyserHadNonZero ? 6000 : 3000;
                if (nowMs - this._silentAnalyserSinceMs >= windowMs) {
                    this._corsWarningShown = true;
                    log.warn('🎚️ Analyser has been silent so far while audio is playing — the stream may be blocked from analysis by CORS.');
                    this.showErrorMessage(
                        'Audio is playing but the analyser has been silent so far; ' +
                        'one possible cause is a stream server CORS restriction. ' +
                        'If the visuals never react, try another station or a stream ' +
                        'that sends Access-Control-Allow-Origin.'
                    );
                }
            }
        } else {
            this._silentAnalyserSinceMs = null;
        }
        
        frame.bass = bass;
        frame.mid = mid;
        frame.treble = treble;
        frame.average = average;
        frame.hasAudio = hasAudio;
        if (this.djFxExtra && this._djEffects && this._djEffects.gater > 0.001) this._syncGaterRate();
        this._readKickBand(frame, nowMs);
        return frame;
    }

    /**
     * The kick band and the music's dynamics, into `frame.low` / `frame.lowRms` / `frame.energy` (see 01-core), plus
     * `frame.kickSteps`: the band as the kick detector must see it.
     *  - low: RMS under ~120 Hz against a peak that decays with an 8 s half-life, so it reads the same at any volume.
     *  - energy: short-term (0.5 s) against long-term (20 s) loudness of that band, mapped so a steady groove sits
     *    near 0.6, a kick-less breakdown falls toward 0.2 and the first bars of a drop push toward 1.
     *  - kickSteps: one ~11 ms RMS window every 1/60 s of AUDIO time since the last read, each stamped with when it
     *    played. Reading only the newest window once per rendered frame made the detector depend on the frame rate:
     *    measured on a real set, the beat was present 99% of the time at 60 fps, 23% at 30 fps and never at 12 fps,
     *    so the crowd stopped dancing whenever the room got heavy to draw. At 60 fps this is still one window a frame.
     * No allocation: the sample buffer, the step arrays and the running levels are kept.
     */
    _readKickBand(frame, nowMs) {
        const analyser = this.kickAnalyser;
        const steps = frame.kickSteps || (frame.kickSteps = {
            count: 0,
            times: new Float64Array(VRClubAudioCrowd.KICK_MAX_STEPS),
            lows: new Float32Array(VRClubAudioCrowd.KICK_MAX_STEPS),
            raws: new Float32Array(VRClubAudioCrowd.KICK_MAX_STEPS)
        });
        steps.count = 0;
        if (!analyser || !this.kickSamples || !frame.hasAudio) {
            frame.low = analyser ? 0 : null;
            frame.lowRms = 0;
            frame.energy = analyser ? 0 : null;
            return;
        }
        analyser.getFloatTimeDomainData(this.kickSamples);
        const samples = this.kickSamples;
        const length = samples.length;
        const win = Math.min(length, VRClubAudioCrowd.KICK_WINDOW);
        // The rhythm band, read at exactly the same windows (both analysers follow the same source on the same clock).
        let rhythm = null;
        if (this.rhythmAnalyser && this.rhythmSamples && this.rhythmSamples.length === length) {
            this.rhythmAnalyser.getFloatTimeDomainData(this.rhythmSamples);
            rhythm = this.rhythmSamples;
        }
        steps.rhythm = rhythm ? (steps.rhythmLevels || (steps.rhythmLevels = new Float32Array(steps.times.length))) : null;
        const k = this._kickBand || (this._kickBand = {
            peak: 1e-3, short: 0, long: 0, at: nowMs, started: false, quietSince: 0, clock: null, carry: 0
        });

        // How much audio has played since the last read, on the audio clock (which is what the buffer follows).
        const ctx = this.audioContext;
        const rate = ctx && ctx.sampleRate > 0 ? ctx.sampleRate : 0;
        const clock = ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : null;
        if (rate && clock !== null && k.clock !== null && length > win) {
            const stride = rate / VRClubAudioCrowd.KICK_STEP_HZ;
            const fresh = Math.max(0, Math.min(length - win, (clock - k.clock) * rate));
            const due = k.carry + fresh;
            let n = Math.floor(due / stride);
            const rem = due - n * stride;
            // A frame longer than the buffer: only the steps still in it can be read.
            n = Math.min(n, Math.floor((length - win - rem) / stride) + 1, VRClubAudioCrowd.KICK_MAX_STEPS);
            k.carry = rem;
            for (let j = n - 1; j >= 0; j--) {
                const back = rem + j * stride;           // samples between this step and the newest one
                const end = length - Math.round(back);
                this._bandStep(k, samples, rhythm, end - win, end, nowMs - back / rate * 1000, steps);
            }
        } else {
            // First read, or no audio clock (an old browser, a test stub): the newest window, now.
            this._bandStep(k, samples, rhythm, length - win, length, nowMs, steps);
        }
        k.clock = clock;

        const rms = VRClubAudioCrowd._windowRms(samples, length - win, length);
        frame.low = Math.min(1, rms / k.peak);
        frame.lowRms = rms;
        const ratio = k.long > 1e-5 ? k.short / k.long : 1;
        frame.energy = Math.max(0, Math.min(1, (ratio - 0.3) / 1.0));
    }

    /** One window of both bands: the rhythm band's level beside it, then the kick band's step. */
    _bandStep(k, kick, rhythm, from, to, tMs, steps) {
        if (rhythm && steps.count < steps.rhythm.length) steps.rhythm[steps.count] = VRClubAudioCrowd._windowRms(rhythm, from, to);
        this._kickBandStep(k, VRClubAudioCrowd._windowRms(kick, from, to), tMs, steps);
    }

    /** One step of the kick band: track its levels and record it for the detector. */
    _kickBandStep(k, rms, tMs, steps) {
        const dt = Math.min(0.25, Math.max(0, (tMs - k.at) / 1000));
        k.at = tMs;
        // A new track (or the same one after a pause) starts its levels over, rather than reading as a huge drop.
        if (!k.started || rms < 1e-5) {
            if (rms < 1e-5) { k.quietSince = k.quietSince || tMs; if (tMs - k.quietSince > 2000) k.started = false; }
            if (!k.started && rms >= 1e-5) { k.short = k.long = rms; k.peak = Math.max(rms, 1e-4); k.started = true; k.quietSince = 0; k.startedAt = tMs; }
        } else {
            k.quietSince = 0;
        }
        k.peak = Math.max(rms, k.peak * Math.pow(0.5, dt / 8), 1e-4);
        k.short += (rms - k.short) * (1 - Math.exp(-dt / 0.5));
        // The long average starts quick and slows to 20 s: seeded from the first frame alone it could start on a
        // kick's peak (five times the track's average) and read the next 40 seconds as a breakdown.
        const tauLong = Math.min(20, 1 + (tMs - (k.startedAt || tMs)) / 1000);
        k.long += (rms - k.long) * (1 - Math.exp(-dt / tauLong));
        const i = steps.count;
        if (i >= steps.times.length) return;
        steps.times[i] = tMs;
        steps.lows[i] = rms / k.peak;
        steps.raws[i] = rms;
        steps.count = i + 1;
    }

    static _windowRms(samples, from, to) {
        let sum = 0;
        for (let i = Math.max(0, from); i < to; i++) sum += samples[i] * samples[i];
        return Math.sqrt(sum / Math.max(1, to - Math.max(0, from)));
    }

    /** The kick detector's rate: one ~11 ms window every 1/60 s of audio, whatever the display does. */
    static get KICK_STEP_HZ() { return 60; }
    /** Samples per window: what the detector was tuned on (~11 ms at 48 kHz). */
    static get KICK_WINDOW() { return 512; }
    /** At most this many steps a frame: ~270 ms of audio, more than the kick analyser's buffer holds. */
    static get KICK_MAX_STEPS() { return 16; }

    /**
     * Toggle photosensitive Safe Mode. Disables strobes and bloom flashes
     * for users with photosensitive epilepsy or migraine sensitivity.
     * Persists across sessions.
     */
    setPhotosensitiveSafeMode(enabled, { persist = true } = {}) {
        this.photosensitiveSafeMode = !!enabled;
        if (this.flashGovernor && this.photosensitiveSafeMode) {
            this.flashGovernor.lastSource = null;
        }
        // `persist: false` is a temporary hold (immersive launch, until the guest has chosen): it must not become their saved choice.
        if (persist) {
            try { localStorage.setItem('vrclub.safeMode', this.photosensitiveSafeMode ? '1' : '0'); } catch (_) {}
        }
        // Immediately quiet any in-flight strobe state
        if (this.photosensitiveSafeMode && this.strobes) {
            this.strobes.forEach((strobe) => {
                strobe.material.emissiveColor = this.cachedColors.black;
                if (strobe.light) strobe.light.intensity = 0;
                strobe.flashDuration = 0;
            });
            if (this.strobeFlashLight) this.strobeFlashLight.intensity = 0;
        }
        if (this.showDirector && typeof this.showDirector.onPhotosensitiveModeChanged === 'function') {
            this.showDirector.onPhotosensitiveModeChanged();
        }
        log.info(`♿ Photosensitive Safe Mode: ${this.photosensitiveSafeMode ? 'ON (strobes disabled)' : 'OFF'}`);
        return this.photosensitiveSafeMode;
    }

    /**
     * Set music playback volume (0..1).
     *
     * Written to the <audio> element rather than `audioMasterGain`, because the
     * gain node is driven every frame by the room-acoustics occlusion model
     * (see updateRoomAcoustics) and any value written here would be overwritten
     * within one frame. The element's own volume composes with that cleanly.
     * @param {number} value 0..1
     */
    setAudioVolume(value) {
        const v = Math.min(1, Math.max(0, Number(value)));
        if (!Number.isFinite(v)) return this._audioVolume ?? 1;
        this._audioVolume = v;
        if (this.audioElement) this.audioElement.volume = v;
        if (this.liveInput?.monitoring) this.liveInput.setMonitoring(true);
        if (this._networkMusic && !this._networkMusic.monitor && this.multiplayer?._broadcastState?.playing) this._networkMusic.gain.gain.value = v;
        return v;
    }

    /** How far the music dips while people talk: about -12 dB, enough to hear a voice over a loud PA. */
    static get VOICE_DUCK_LEVEL() { return 0.25; }

    /**
     * Dip the music under conversation (true) or bring it back (false). Called on changes only, by ClubMultiplayer.
     * A quick fade down so the first word is heard, and a slower one back up so the music does not pump between
     * sentences. The user's own music volume is untouched: the two multiply.
     * @returns {boolean} whether the music is now ducked
     */
    setVoiceDuck(active, amount = VRClubAudioCrowd.VOICE_DUCK_LEVEL) {
        active = !!active;
        const level = active ? Math.min(1, Math.max(VRClubAudioCrowd.VOICE_DUCK_LEVEL,
            Number.isFinite(amount) ? amount : VRClubAudioCrowd.VOICE_DUCK_LEVEL)) : 1;
        if (this._voiceDucked === active && this._voiceDuckLevel === level) return active;
        this._voiceDucked = active;
        this._voiceDuckLevel = level;
        const node = this.voiceDuckGain;
        if (!node || !node.gain) return active;
        const ctx = this.audioContext;
        if (ctx && ctx.currentTime != null && node.gain.setTargetAtTime) {
            node.gain.cancelScheduledValues(ctx.currentTime);
            node.gain.setTargetAtTime(level, ctx.currentTime, active ? 0.08 : 0.5);
        } else {
            node.gain.value = level;
        }
        return active;
    }

    /**
     * User-owned crowd-bed level (0..1), persisted separately from the PA/music volume.
     */
    getCrowdAmbienceLevel() {
        if (Number.isFinite(this.crowdAmbienceLevel)) return this.crowdAmbienceLevel;
        let stored = null;
        try { stored = localStorage.getItem('vrclub.crowdAmbience'); } catch (_) { /* private browsing */ }
        const parsed = Number(stored);
        this.crowdAmbienceLevel = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 1;
        return this.crowdAmbienceLevel;
    }

    setCrowdAmbienceLevel(value) {
        const level = Math.min(1, Math.max(0, Number(value)));
        if (!Number.isFinite(level)) return this.getCrowdAmbienceLevel();
        this.crowdAmbienceLevel = level;
        try { localStorage.setItem('vrclub.crowdAmbience', String(level)); } catch (_) { /* private browsing */ }
        if (this.crowdAmbienceUserGain && this.crowdAmbienceUserGain.gain) {
            if (this.audioContext && this.audioContext.currentTime != null && this.crowdAmbienceUserGain.gain.setTargetAtTime) {
                this.crowdAmbienceUserGain.gain.setTargetAtTime(level, this.audioContext.currentTime, 0.05);
            } else {
                this.crowdAmbienceUserGain.gain.value = level;
            }
        }
        return level;
    }
}
window.VRClubAudio = VRClubAudio;
