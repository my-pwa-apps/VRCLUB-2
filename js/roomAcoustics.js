'use strict';
// Pure room-acoustics helpers (no Web Audio, Babylon or DOM): deterministic impulse responses, image-source
// early reflections, propagation delays, remote-voice acoustics and short foley sounds. Everything that needs a
// graph lives in js/club/11-audio.js; keeping the maths here makes it testable without an AudioContext.
//
// Every number below is a modelling choice made without measuring a physical venue or a headset.

const ROOM_SPEED_OF_SOUND = 343; // m/s

/**
 * Per-venue tail and early-path settings. RT60 values are per band (below 250 Hz, 250 Hz to 2.5 kHz, above 2.5 kHz).
 * Gashouder's are an estimate for an occupied, amplified steel-and-brick hall; the empty shell's Sabine figure would be
 * far longer, and the tail is also capped at three seconds to bound convolver cost.
 */
const ROOM_PROFILES = Object.freeze({
    nocturne: Object.freeze({
        seed: 0x4e4f4354,
        rt60: Object.freeze({ low: 2.2, mid: 1.9, high: 1.2 }),
        lengthSeconds: 2.2,
        attackSeconds: 0.02,
        predelaySeconds: 0.012,
        earlyPaths: Object.freeze([8.5, 11.2, 14.6, 17.0, 21.4, 26.8]),
        earlyGain: 0.62
    }),
    // A working music venue: occupied, with drapes and treatment, so well short of the empty church. Estimate.
    paradiso: Object.freeze({
        seed: 0x50415241,
        rt60: Object.freeze({ low: 1.9, mid: 1.5, high: 1.0 }),
        lengthSeconds: 1.8,
        attackSeconds: 0.018,
        predelaySeconds: 0.016,
        earlyPaths: Object.freeze([9.5, 13.0, 17.5, 20.5, 25.0, 30.0]),
        earlyGain: 0.55
    }),
    gashouder: Object.freeze({
        seed: 0x47415348,
        rt60: Object.freeze({ low: 3.2, mid: 2.8, high: 1.8 }),
        lengthSeconds: 3.0,
        attackSeconds: 0.03,
        predelaySeconds: 0.03,
        earlyPaths: Object.freeze([13.5, 18.2, 24.0, 31.5, 40.0, 52.0]),
        earlyGain: 0.5
    })
});

const LOW_CROSSOVER_HZ = 250;
const HIGH_CROSSOVER_HZ = 2500;

function roomProfile(venueId) {
    return ROOM_PROFILES[venueId] || ROOM_PROFILES.nocturne;
}

function clamp(value, low, high) {
    return value < low ? low : value > high ? high : value;
}

/** Small deterministic PRNG so every session (and every test) gets the same room. */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Log-frequency blend between two cutoffs. */
function logMix(open, closed, amount) {
    const t = clamp(amount, 0, 1);
    if (t === 0 || !(open > 0) || !(closed > 0)) return open;
    return Math.exp(Math.log(open) + (Math.log(closed) - Math.log(open)) * t);
}

/**
 * Fill one impulse-response channel: noise split into three bands, each with its own exponential decay, a smooth
 * attack after a pre-delay, a fade to silence at the end and a few discrete early reflections.
 */
function fillImpulseResponse(data, sampleRate, profile, channel) {
    const length = data.length;
    const rt = profile.rt60;
    const random = mulberry32((profile.seed + Math.imul(channel + 1, 0x9E3779B1)) >>> 0);
    const nyquist = sampleRate / 2;
    const lowShare = LOW_CROSSOVER_HZ / nyquist;
    const midShare = (HIGH_CROSSOVER_HZ - LOW_CROSSOVER_HZ) / nyquist;
    const highShare = Math.max(0.01, 1 - HIGH_CROSSOVER_HZ / nyquist);
    // Band weights put roughly 30 % / 55 % / 15 % of the tail's starting energy in low / mid / high, so the tail
    // reads as a hard room whose top end dies first rather than as hiss.
    const lowWeight = Math.sqrt(0.30 / lowShare);
    const midWeight = Math.sqrt(0.55 / midShare);
    const highWeight = Math.sqrt(0.15 / highShare);
    const aLow = 1 - Math.exp(-2 * Math.PI * LOW_CROSSOVER_HZ / sampleRate);
    const aHigh = 1 - Math.exp(-2 * Math.PI * HIGH_CROSSOVER_HZ / sampleRate);
    const decay = Math.log(1000); // 60 dB in amplitude
    const kLow = decay / (rt.low * sampleRate);
    const kMid = decay / (rt.mid * sampleRate);
    const kHigh = decay / (rt.high * sampleRate);
    const predelay = Math.floor(profile.predelaySeconds * sampleRate);
    const attack = Math.max(1, Math.floor(profile.attackSeconds * sampleRate));
    const fade = Math.max(1, Math.floor(length * 0.06));
    let lpLow = 0, lpHigh = 0;
    for (let i = 0; i < length; i++) {
        const white = random() * 2 - 1;
        lpLow += (white - lpLow) * aLow;
        lpHigh += (white - lpHigh) * aHigh;
        // Decay is measured from the start of the tail, not from sample zero.
        const t = Math.max(0, i - predelay);
        const low = lpLow * lowWeight * Math.exp(-kLow * t);
        const mid = (lpHigh - lpLow) * midWeight * Math.exp(-kMid * t);
        const high = (white - lpHigh) * highWeight * Math.exp(-kHigh * t);
        let envelope = 0;
        if (i >= predelay) {
            const x = Math.min(1, (i - predelay) / attack);
            envelope = x * x * (3 - 2 * x);
        }
        if (i > length - 1 - fade) {
            const x = (length - 1 - i) / fade;
            envelope *= x * x * (3 - 2 * x);
        }
        data[i] = (low + mid + high) * envelope * 0.25;
    }
    const skew = channel === 0 ? 1 : 1.04;
    const paths = profile.earlyPaths;
    for (let p = 0; p < paths.length; p++) {
        const index = Math.floor((paths[p] * skew / ROOM_SPEED_OF_SOUND) * sampleRate);
        if (index >= length) continue;
        data[index] += (profile.earlyGain - p * 0.07) * (channel === 0 ? 1 : -1);
    }
}

/**
 * Early-reflection planes for the PA's image sources. Each plane mirrors the PA's centre point, which fixes where
 * the reflection is HEARD from; its delay is worked out per listener. Gashouder's round wall is approximated by
 * tangent planes and its sloping roof by one plane at a representative height. Floor and the wall right behind
 * the PA are omitted: their reflections arrive within a few milliseconds of the direct sound and only comb it.
 */
function earlyReflectionPlan(venueId, interior, source) {
    const plan = [];
    const add = (name, axis, at, reflect) => {
        const point = { name, x: source.x, y: source.y, z: source.z, reflect };
        point[axis] = 2 * at - source[axis];
        plan.push(point);
    };
    if (!interior) return plan;
    if (venueId === 'gashouder') {
        add('wallLeft', 'x', interior.x.min, 0.4);
        add('wallRight', 'x', interior.x.max, 0.4);
        add('wallRear', 'z', interior.z.max, 0.35);
        add('roof', 'y', Math.min(12.5, interior.y.max), 0.35);
    } else {
        add('wallLeft', 'x', interior.x.min, 0.5);
        add('wallRight', 'x', interior.x.max, 0.5);
        add('ceiling', 'y', interior.y.max, 0.4);
        add('wallFront', 'z', interior.z.max, 0.4);
    }
    return plan;
}

/** Seconds by which the path via `image` is longer than the direct path from `source`, for a listener. */
function reflectionDelay(listener, image, source) {
    const via = Math.hypot(image.x - listener.x, image.y - listener.y, image.z - listener.z);
    const direct = Math.hypot(source.x - listener.x, source.y - listener.y, source.z - listener.z);
    return Math.max(0, via - direct) / ROOM_SPEED_OF_SOUND;
}

/** Propagation delay of each point relative to the nearest one, so the nearest stack is never delayed. */
function relativeDelays(listener, points, out) {
    let nearest = Infinity;
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        out[i] = Math.hypot(p.x - listener.x, p.y - listener.y, p.z - listener.z);
        if (out[i] < nearest) nearest = out[i];
    }
    for (let i = 0; i < points.length; i++) out[i] = (out[i] - nearest) / ROOM_SPEED_OF_SOUND;
    return out;
}

/**
 * Move a delay toward its target no faster than `maxRate` seconds of delay per second. A delay that changes at rate r
 * shifts pitch by r (Doppler), so 0.02 keeps a sprint or a teleport under about 35 cents.
 */
function approachDelay(current, target, dt, maxRate) {
    const step = Math.max(0, maxRate * dt);
    return current + clamp(target - current, -step, step);
}

/**
 * How one remote voice reaches one listener. `listener` and `source` carry x, y, z and the club's own
 * `enclosure` (1 in the room, 0 up the stair), `exterior` (1 on the street) and `cover` (under a deck, in the
 * restroom). A voice across a wall is dull and quieter; a distant one loses top end and gains reverb.
 */
function voiceAcoustics(listener, source, out) {
    const distance = Math.hypot(source.x - listener.x, source.y - listener.y, source.z - listener.z);
    const separation = clamp(Math.abs(listener.enclosure - source.enclosure) +
        Math.abs(listener.exterior - source.exterior) + 0.6 * Math.abs(listener.cover - source.cover), 0, 1);
    const air = clamp(17000 - distance * 550, 4500, 17000);
    out.occlusion = separation;
    out.cutoff = logMix(air, Math.min(air, 650), separation);
    out.level = 1 - 0.55 * separation;
    out.wet = clamp(distance / 30, 0.04, 0.2) * listener.enclosure * (1 - listener.exterior) * (1 - 0.5 * separation) *
        source.enclosure * (1 - source.exterior);
    out.distance = distance;
    return out;
}

/** A short footfall into `data`: `dance` is a floor thump, `step` a shoe on concrete. Peak-normalised. */
function fillFoley(data, sampleRate, kind, seed) {
    const random = mulberry32(seed);
    const length = data.length;
    const thump = kind === 'step' ? 90 : 120;
    const thumpTail = kind === 'step' ? 0.03 : 0.045;
    const click = kind === 'step' ? 0.7 : 0.45;
    const clickTail = kind === 'step' ? 0.016 : 0.02;
    let lp = 0, peak = 1e-9, phase = 0;
    for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const frequency = thump * (1 - 0.45 * Math.min(1, t / 0.06));
        phase += 2 * Math.PI * frequency / sampleRate;
        const noise = random() * 2 - 1;
        lp += (noise - lp) * (kind === 'step' ? 0.55 : 0.25);
        const body = Math.sin(phase) * Math.exp(-t / thumpTail) * 0.8;
        const tick = lp * Math.exp(-t / clickTail) * click;
        data[i] = body + tick;
        peak = Math.max(peak, Math.abs(data[i]));
    }
    const edge = Math.max(1, Math.floor(length * 0.1));
    for (let i = 0; i < length; i++) {
        let v = data[i] / peak;
        if (i > length - 1 - edge) v *= (length - 1 - i) / edge;
        data[i] = v;
    }
}

const RoomAcoustics = Object.freeze({
    SPEED_OF_SOUND: ROOM_SPEED_OF_SOUND,
    PROFILES: ROOM_PROFILES,
    roomProfile,
    mulberry32,
    logMix,
    fillImpulseResponse,
    earlyReflectionPlan,
    reflectionDelay,
    relativeDelays,
    approachDelay,
    voiceAcoustics,
    fillFoley
});

if (typeof window !== 'undefined') window.RoomAcoustics = RoomAcoustics;
