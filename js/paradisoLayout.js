'use strict';
// Paradiso Amsterdam main hall: dimensions and pure layout maths (no Babylon, no DOM).
// World frame: +x is the guest's LEFT when facing the stage, +z points to the entrance, the stage is at -z.
// Plan coordinates come from Paradiso's 1:100 "Main Hall Layout" (Oct 2022), heights from G.B. Salm's 1879
// sections and the technical clearances. Provenance and confidence: docs/paradiso/architectural-references.md

(function () {
    function deepFreeze(value) {
        if (value && typeof value === 'object') {
            Object.values(value).forEach(deepFreeze);
            Object.freeze(value);
        }
        return value;
    }

    const PARADISO_VENUE = deepFreeze({
        id: 'paradiso',
        // Interior faces. The entrance doors sit in a shallow porch in the centre of the rear wall.
        hall: { halfWidth: 9.55, rearZ: 12.19, porchHalfWidth: 2.79, porchZ: 10.78 },
        // The far (stage) wall is a shallow apse arc; outside |x| <= halfChord it is flat.
        apse: { centreZ: -1.81, radius: 10.37, halfChord: 6.8 },
        vault: { halfSpan: 6.56, springY: 11.3, apexY: 13.5, aisleCeilingY: 11.0 },
        columns: { x: 6.56, z: [-6.23, -2.53, 1.16, 4.85, 8.55], rearX: 2.68, rearZ: 8.55, diameter: 0.18 },
        // Raised side areas: two 0.2 m steps with the rounded corners drawn on the plan.
        sideFloor: { stepHeight: 0.2, height: 0.4, inner: 5.57, upper: 5.97, outerEndZ: 1.89, upperEndZ: 1.49,
            cornerX: 6.57, cornerZ: 0.89, outerRadius: 1.0, upperRadius: 0.6 },
        rearFloor: { cornerX: 4.26, cornerZ: 6.38, outerRadius: 2.24, upperRadius: 1.84 },
        stage: { halfWidth: 5.25, frontZ: -6.44, rearZ: -9.64, height: 1.2, rearHeight: 1.5, wingHalfWidth: 7.83 },
        dj: { x: 0, tableZ: -7.75, tableWidth: 2.4, tableDepth: 0.8, tableHeight: 0.95 },
        balconies: [
            // edgeX 5.125 gives the plan's 10.25 m clearance between the balconies.
            { level: 1, y: 4.3, soffitY: 3.9, edgeX: 5.125, startZ: -9.64, rearZ: 6.8, bulgeRadius: 0.85 },
            { level: 2, y: 7.2, soffitY: 6.92, edgeX: 6.75, startZ: -9.64, rearZ: 8.7, bulgeRadius: 0 }
        ],
        railHeight: 1.05,
        frieze: { y0: 4.55, y1: 5.55 },
        windows: [
            { x: -4.5, width: 1.65, sillY: 6.1, topY: 10.1, lancets: 2 },
            { x: 0, width: 2.5, sillY: 6.1, topY: 10.5, lancets: 3 },
            { x: 4.5, width: 1.65, sillY: 6.1, topY: 10.1, lancets: 2 }
        ],
        sideWindows: { sillY: 5.2, topY: 6.6, upperSillY: 8.1, upperTopY: 10.4 },
        backdrop: { height: 2.7 },
        pa: { x: 5.7, topY: 8.0, z: -6.9, subX: 5.97, subZ: -6.95 },
        truss: { y: 10.2, sideX: 5.0, frontZ: 1.2, midZ: -3.0, rearZ: -7.2 },
        bar: { frontX: -7.44, startZ: 5.14, turnZ: 9.83, endX: -3.65, height: 1.12, depth: 0.6 },
        foh: { x0: 2.78, x1: 6.46, z0: 8.57, z1: 9.72 },
        riser: { x0: 2.79, x1: 7.5, z0: 10.99, z1: 12.19, height: 0.4 },
        stools: [5.95, 7.05, 8.15].map(z => ({ x: -6.9, z })),
        // Switchback stair to both galleries in the entrance wing behind the rear wall, where the 1879 plan has the
        // gallery stairs; position and size are estimates. Lane A (x > spineX) climbs away from the hall, lane B back.
        stairs: { x0: 4.9, x1: 9.55, spineX: 7.25, backZ: 12.59, landingZ: 13.75, farZ: 16.55, endZ: 17.75,
            doorX0: 7.6, doorX1: 9.35, doorHeight: 2.3, ceilingY: 10.0 },
        spawn: { x: 0, z: 6.4 },
        vrEntry: { x: 0, z: 5.4 },
        clearances: { stageWidth: 10.5, betweenBalconies: 10.25, betweenSubs: 10.73 },
        crowd: { ultra: { dancers: 16, guests: 10 }, high: { dancers: 12, guests: 7 }, balanced: { dancers: 7, guests: 4 } }
    });

    const P = PARADISO_VENUE;
    const STEP_UP = 0.45;

    const vaultRise = P.vault.apexY - P.vault.springY;
    const VAULT_RADIUS = (P.vault.halfSpan ** 2 + vaultRise ** 2) / (2 * vaultRise);
    const VAULT_CENTRE_Y = P.vault.apexY - VAULT_RADIUS;

    /** Height of the barrel vault at |x|; the flat aisle ceiling outside it. */
    function ceilingY(x) {
        const ax = Math.abs(x);
        if (ax > P.vault.halfSpan) return P.vault.aisleCeilingY;
        return VAULT_CENTRE_Y + Math.sqrt(VAULT_RADIUS ** 2 - ax * ax);
    }

    /** z of the far wall's inner face at x. */
    function apseWallZ(x) {
        const ax = Math.min(Math.abs(x), P.apse.halfChord);
        return P.apse.centreZ - Math.sqrt(P.apse.radius ** 2 - ax * ax);
    }

    function inBalcony(balcony, x, z) {
        const ax = Math.abs(x);
        if (ax > P.hall.halfWidth || z > P.hall.rearZ) return false;
        if (ax >= balcony.edgeX && z >= balcony.startZ) return true;
        if (z >= balcony.rearZ) return true;
        return balcony.bulgeRadius > 0 && Math.hypot(x, z - balcony.rearZ) <= balcony.bulgeRadius;
    }

    function roundedSide(ax, z, inner, endZ, radius) {
        const s = P.sideFloor;
        if (ax < inner || z < P.stage.frontZ || z > endZ) return false;
        return !(ax < s.cornerX && z > s.cornerZ && Math.hypot(s.cornerX - ax, z - s.cornerZ) > radius);
    }

    function roundedRear(ax, z, radius) {
        const r = P.rearFloor;
        if (ax < r.cornerX - radius || z < r.cornerZ - radius) return false;
        return !(ax < r.cornerX && z < r.cornerZ && Math.hypot(r.cornerX - ax, r.cornerZ - z) > radius);
    }

    /** The permanent hall floor: 0, or the 0.2 / 0.4 m raised side and rear areas. */
    function floorHeight(x, z) {
        const ax = Math.abs(x);
        const s = P.sideFloor, r = P.rearFloor;
        if (roundedSide(ax, z, s.upper, s.upperEndZ, s.upperRadius) || roundedRear(ax, z, r.upperRadius)) return s.height;
        if (roundedSide(ax, z, s.inner, s.outerEndZ, s.outerRadius) || roundedRear(ax, z, r.outerRadius)) return s.stepHeight;
        return 0;
    }

    /** Stage surface at (x, z), or null off the stage. */
    function stageHeight(x, z) {
        const stage = P.stage;
        if (z > stage.frontZ) return null;
        if (z >= stage.rearZ) return Math.abs(x) <= stage.wingHalfWidth ? stage.height : null;
        return Math.abs(x) <= P.apse.halfChord && z >= apseWallZ(x) ? stage.rearHeight : null;
    }

    /** Walking heights of the stair: hall floor, half landing, gallery 1, half landing, gallery 2. */
    const STAIR_LEVELS = Object.freeze({
        ground: P.sideFloor.height, half1: (P.sideFloor.height + P.balconies[0].y) / 2, first: P.balconies[0].y,
        half2: (P.balconies[0].y + P.balconies[1].y) / 2, second: P.balconies[1].y
    });

    const step = (height, reach, best) => (height <= reach && height > best ? height : best);

    /** Highest stair surface at (x, z) within reach, or `best`. Allocation-free: this runs every frame. */
    function stairLevel(x, z, reach, best) {
        const s = P.stairs, h = STAIR_LEVELS;
        if (z <= P.hall.rearZ || z > s.endZ || x < s.x0 || x > s.x1) return best;
        if (z <= s.backZ) {
            // The thickness of the rear wall: only the doorway column.
            if (x < s.doorX0 || x > s.doorX1) return best;
            return step(h.second, reach, step(h.first, reach, step(h.ground, reach, best)));
        }
        if (z <= s.landingZ) return step(h.second, reach, step(h.first, reach, step(h.ground, reach, best)));
        if (z >= s.farZ) return step(h.half2, reach, step(h.half1, reach, step(h.ground, reach, best)));
        const t = (z - s.landingZ) / (s.farZ - s.landingZ);
        if (x > s.spineX) {
            return step(h.first + t * (h.half2 - h.first), reach, step(h.ground + t * (h.half1 - h.ground), reach, best));
        }
        return step(h.second - t * (h.second - h.half2), reach, step(h.first - t * (h.first - h.half1), reach,
            step(h.ground, reach, best)));
    }

    /** The surface a walker whose feet are at `feet` stands on at (x, z). */
    function walkLevel(x, z, feet) {
        let best = floorHeight(x, z);
        const reach = (Number.isFinite(feet) ? feet : 0) + STEP_UP;
        const stage = stageHeight(x, z);
        if (stage !== null && stage <= reach && stage > best) best = stage;
        for (const balcony of P.balconies) {
            if (balcony.y <= reach && balcony.y > best && inBalcony(balcony, x, z)) best = balcony.y;
        }
        return stairLevel(x, z, reach, best);
    }

    /** Named travel points; `level` is the walking surface under the eye. */
    function viewpoints() {
        const stage = P.stage.height;
        const eye = 1.7;
        const at = (label, x, level, z, tx, ty, tz) => ({ label, x, y: level + eye, z, tx, ty, tz, level });
        return {
            arrival: at('Main entrance', 0, 0, 10.1, 0, 4.6, -9),
            danceFloor: at('Centre floor', 0, 0, -0.6, 0, 3.6, -9),
            frontStage: at('Front of stage', -1.8, 0, -4.7, 1.0, 4.6, -10),
            djBooth: at('DJ view', 0, stage, P.dj.tableZ - 1.6, 0, 2.4, 4),
            rear: at('Rear of hall', 4.4, 0.4, 7.7, -1.5, 3.5, -9),
            balconyLeft: at('Left balcony', 5.55, 4.3, -0.4, -1.5, 2.6, -7),
            balconyRight: at('Right balcony', -5.55, 4.3, -0.4, 1.5, 2.6, -7),
            balcony: at('First balcony centre', 0, 4.3, 6.6, 0, 3.4, -8),
            balcony2: at('Second balcony centre', 0, 7.2, 9.1, 0, 3.8, -8),
            foh: at('FOH desk', 4.6, 0.4, 10.4, 0, 3.0, -9),
            stairs: at('Gallery stairs', 8.45, 0.4, 10.4, 8.45, 2.4, 15),
            lightingGallery: at('Architectural overview', 8.0, 7.2, 6.2, -1.5, 3.0, -7)
        };
    }

    /** Desktop and XR dancer slots, ordered so the first N of any tier are spread out. */
    function crowdSlots(sourceIndex) {
        const spots = [
            [-1.9, -4.9, 'f1'], [2.2, -4.4, 'm2'], [0.2, -3.0, 'vm1'], [-3.9, -3.6, 'm1'], [3.9, -2.4, 'f3'],
            [-1.5, -1.6, 'f2'], [1.7, -5.3, 'm3'], [-4.4, -5.2, 'f4'], [4.6, -5.0, 'vf1'], [-3.0, -0.6, 'm7'],
            [2.8, 0.3, 'f5'], [-4.7, -1.9, 'vm2'], [1.0, -1.1, 'm5'], [-0.8, 0.9, 'm9'], [4.5, 0.9, 'vf2'],
            [-2.0, 2.6, 'vf3'], [1.6, 2.7, 'vf6'], [-6.9, -2.9, 'vm3']
        ];
        return spots.map(([x, z, id], index) => ({
            x, z, y: floorHeight(x, z), src: sourceIndex(id), height: 1.62 + (index % 5) * 0.055,
            facing: Math.atan2(P.dj.x - x, P.dj.tableZ - z) - Math.PI
        }));
    }

    /** Guests who are not dancing: balcony rails, the bar, the side aisles, FOH and the rear. */
    function guestSlots(sourceIndex) {
        const b1 = P.balconies[0].y, b2 = P.balconies[1].y;
        const toward = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
        const slot = (id, x, y, z, yaw, height, clip = 'Idle_Loop', extra = {}) => ({
            src: sourceIndex(id), clip, x, y, z, yaw, height,
            ambient: clip === 'Idle_Loop'
                ? { yawRange: 0.14, speedVariation: 0.045, period: 17 + Math.abs(Math.round(x * 3)), phase: x + z }
                : { speedVariation: 0.025, period: 23 + Math.abs(Math.round(z)), phase: x - z },
            ...extra
        });
        return [
            slot('f7', 5.55, b1, -3.4, toward(5.55, -3.4, -2, -6), 1.66, 'Idle_Railing_Loop'),
            slot('m4', -6.85, 0.4, 6.4, -Math.PI / 2, 1.8),
            slot('m6', -5.55, b1, 2.4, toward(-5.55, 2.4, 1, -6), 1.84, 'Idle_Railing_Loop'),
            slot('f8', -0.45, b1, 6.35, Math.PI, 1.68),
            slot('m8', 6.05, floorHeight(6.05, -1.4), -1.4, toward(6.05, -1.4, 0, -7), 1.77),
            slot('vf5', 7.2, b2, -2.2, toward(7.2, -2.2, -1, -6), 1.68),
            slot('f6', -8.25, 0.4, 7.6, Math.PI / 2, 1.66),
            slot('vm5', 4.2, 0.4, 10.25, Math.PI, 1.77),
            slot('vf4', 1.3, 0, 8.6, toward(1.3, 8.6, 0, -7), 1.7),
            slot('vm4', -5.55, b1, -5.6, toward(-5.55, -5.6, 1, -7), 1.82)
        ];
    }

    /** Cheap audience silhouettes that fill the balconies behind the animated guests (x, y, z, yaw). */
    function audienceSpots() {
        const spots = [];
        const [first, second] = P.balconies;
        const push = (x, y, z) => spots.push({ x, y, z, yaw: Math.atan2(-x, -7.5 - z) });
        // Deterministic jitter so rows never read as a fence.
        const jitter = (i, k) => (((i * 7 + k * 13) % 11) / 11 - 0.5) * 0.3;
        for (let i = 0; i < 16; i++) {
            const z = -8.6 + i * 0.95;
            for (const side of [-1, 1]) {
                push(side * (first.edgeX + 1.35 + jitter(i, 1)), first.y, z + jitter(i, side));
                push(side * (second.edgeX + 0.45 + jitter(i, 2)), second.y, z + 0.35 + jitter(i, side + 3));
            }
        }
        for (let i = 0; i < 12; i++) {
            const x = -6.6 + i * 1.2;
            push(x + jitter(i, 4), first.y, first.rearZ + 1.1 + jitter(i, 5));
            if (i % 2 === 0) push(x + jitter(i, 6), second.y, second.rearZ + 0.45);
        }
        // Nobody stands where a guest arrives by a travel point, or fills the view just in front of one.
        const views = Object.values(viewpoints());
        const clear = spot => !views.some(view => {
            if (Math.abs(view.level - spot.y) >= 1) return false;
            const dx = spot.x - view.x, dz = spot.z - view.z, near = Math.hypot(dx, dz);
            if (near < 2.4) return true;
            const fx = view.tx - view.x, fz = view.tz - view.z;
            return near < 6.5 && (dx * fx + dz * fz) / (near * Math.hypot(fx, fz)) > 0.82;
        });
        // Spread so a lower tier's prefix still covers every gallery.
        const free = spots.filter(clear);
        return free.map((spot, i) => ({ spot, key: (i * 37) % free.length })).sort((a, b) => a.key - b.key)
            .map(entry => entry.spot);
    }

    /** Lighting rig positions: six heads on two side trusses, strobes, ceiling lasers, fog and pinspots. */
    function rigLayout() {
        const t = P.truss;
        const heads = [];
        for (const side of [-1, 1]) {
            for (const z of [t.frontZ, t.midZ, t.rearZ]) heads.push({ x: side * t.sideX, y: t.y, z });
        }
        return {
            mountY: t.y,
            fixturePositions: heads,
            strobePositions: [
                { x: -4.2, y: t.y, z: -0.4, aimZ: -3 }, { x: 4.2, y: t.y, z: -0.4, aimZ: -3 },
                { x: -4.2, y: t.y, z: -5.4, aimZ: -3 }, { x: 4.2, y: t.y, z: -5.4, aimZ: -3 }
            ],
            laserPositions: [
                { x: -t.sideX, z: -5.0, trussY: t.y - 0.25, type: 'multi' },
                { x: 0, z: t.rearZ, trussY: t.y - 0.25, type: 'multi' },
                { x: t.sideX, z: -5.0, trussY: t.y - 0.25, type: 'multi' }
            ],
            laserSheetPositions: [{ x: -3.8, y: t.y - 0.6, z: t.rearZ, yaw: 0.2 }, { x: 3.8, y: t.y - 0.6, z: t.rearZ, yaw: -0.2 }],
            fogMachinePositions: [-4.6, 4.6].map(x => ({
                region: 'stage', x, y: P.stage.height + 0.25, z: P.stage.frontZ - 0.3, rotY: 0,
                directionX: x < 0 ? 0.18 : -0.18, directionZ: 0.98
            })),
            // Stage projectors on totems in front of the backdrop, visible from the floor and the galleries.
            canopyMounts: [-3.6, -1.8, 0, 1.8, 3.6].map(x => {
                const deckY = P.stage.rearHeight + 0.02, z = -10.4, totemH = 2.3 + (x === 0 ? 0.25 : Math.abs(x) < 2 ? 0.12 : 0);
                const y = deckY + totemH + 0.14;
                return { x, deckY, z, totemH, housingY: y, apertureY: y, apertureZ: z + 0.21 };
            }),
            canopyPitch: 0.08,
            mirrorBall: { x: 0, y: 8.7, z: -1.0 },
            mirrorPinspotPositions: [
                { x: -t.sideX, y: t.y - 0.35, z: t.frontZ }, { x: t.sideX, y: t.y - 0.35, z: t.frontZ },
                { x: -t.sideX, y: t.y - 0.35, z: t.midZ }, { x: t.sideX, y: t.y - 0.35, z: t.midZ }
            ]
        };
    }

    /**
     * Listener shelter at a point: `cover` is the balcony overhead (0..1), `onDeck` the open front of a balcony.
     * Writes into `out` so the per-frame listener path allocates nothing.
     */
    function acousticZones(x, y, z, out) {
        out.cover = 0;
        out.onDeck = 0;
        const [first, second] = P.balconies;
        const depthInto = balcony => {
            const side = Math.abs(x) - balcony.edgeX;
            const rear = z - balcony.rearZ;
            return Math.max(side, rear, 0);
        };
        if (y < first.soffitY) {
            if (inBalcony(first, x, z)) out.cover = 0.7 * Math.min(1, depthInto(first) / 1.5);
        } else if (y < second.soffitY) {
            if (inBalcony(second, x, z)) out.cover = 0.45 * Math.min(1, depthInto(second) / 1.2);
            if (inBalcony(first, x, z)) out.onDeck = 1 - 0.6 * Math.min(1, depthInto(first) / 2);
        } else if (inBalcony(second, x, z)) {
            out.onDeck = 1 - 0.6 * Math.min(1, depthInto(second) / 2);
        }
        // The entrance porch is shallow and screened by the side walls.
        if (y < 3 && Math.abs(x) < P.hall.porchHalfWidth && z > P.hall.porchZ - 1.2) {
            out.cover = Math.max(out.cover, 0.35);
        }
        // The stairwell is behind the rear wall: fully sheltered at every height.
        if (z > P.stairs.backZ) {
            out.cover = 1;
            out.onDeck = 0;
        }
        return out;
    }

    // Scratch state for intersect(): it runs for every laser beam and mirror ray each frame, so it allocates nothing.
    const ray = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0, t: Infinity, nx: 0, ny: 0, nz: 0 };

    function take(k, x, y, z) {
        if (k > 1e-4 && k < ray.t) { ray.t = k; ray.nx = x; ray.ny = y; ray.nz = z; }
    }

    /** A horizontal slab at `level`: a balcony deck or soffit, or the stage when `balcony` is null. */
    function slab(level, facing, balcony) {
        if (Math.abs(ray.dy) < 1e-6) return;
        const k = (level - ray.oy) / ray.dy;
        if (k <= 1e-4 || k >= ray.t) return;
        const x = ray.ox + ray.dx * k, z = ray.oz + ray.dz * k;
        if (balcony ? inBalcony(balcony, x, z) : stageHeight(x, z) === level) take(k, 0, facing, 0);
    }

    /**
     * First interior surface hit by a ray from inside the hall, for laser and mirror-ball optics. Balcony slabs,
     * stage, vault and apse are included; columns and fittings are ignored.
     */
    function intersect(ox, oy, oz, dx, dy, dz, out) {
        ray.ox = ox; ray.oy = oy; ray.oz = oz; ray.dx = dx; ray.dy = dy; ray.dz = dz;
        ray.t = Infinity; ray.nx = 0; ray.ny = 0; ray.nz = 0;
        const inset = 0.02;
        const halfWidth = P.hall.halfWidth - inset;
        if (dx > 1e-6) take((halfWidth - ox) / dx, -1, 0, 0);
        else if (dx < -1e-6) take((-halfWidth - ox) / dx, 1, 0, 0);
        if (dz > 1e-6) take((P.hall.rearZ - inset - oz) / dz, 0, 0, -1);
        else if (dz < -1e-6) {
            const radius = P.apse.radius - inset;
            const rz = oz - P.apse.centreZ;
            const a = dx * dx + dz * dz;
            const b = 2 * (ox * dx + rz * dz);
            const c = ox * ox + rz * rz - radius * radius;
            const disc = b * b - 4 * a * c;
            let apseHit = false;
            if (disc >= 0) {
                const k = (-b + Math.sqrt(disc)) / (2 * a);
                const x = ox + dx * k, z = oz + dz * k;
                if (Math.abs(x) <= P.apse.halfChord && z < P.apse.centreZ) {
                    take(k, -x / radius, 0, (P.apse.centreZ - z) / radius);
                    apseHit = true;
                }
            }
            if (!apseHit) {
                const k = (apseWallZ(P.apse.halfChord) + inset - oz) / dz;
                if (Math.abs(ox + dx * k) > P.apse.halfChord) take(k, 0, 0, 1);
            }
        }
        if (dy < -1e-6) take((inset - oy) / dy, 0, 1, 0);
        const stage = P.stage;
        if (dy < 0 && oy > stage.height) slab(stage.height, 1, null);
        if (dy < 0 && oy > stage.rearHeight) slab(stage.rearHeight, 1, null);
        for (let i = 0; i < P.balconies.length; i++) {
            const balcony = P.balconies[i];
            if (dy < 0 && oy > balcony.y) slab(balcony.y, 1, balcony);
            if (dy > 0 && oy < balcony.soffitY) slab(balcony.soffitY, -1, balcony);
        }
        if (dy > 1e-6) {
            const k = (P.vault.aisleCeilingY - oy) / dy;
            if (Math.abs(ox + dx * k) > P.vault.halfSpan) take(k, 0, -1, 0);
            const ry = oy - VAULT_CENTRE_Y;
            const a = dx * dx + dy * dy;
            const b = 2 * (ox * dx + ry * dy);
            const c = ox * ox + ry * ry - VAULT_RADIUS * VAULT_RADIUS;
            const disc = b * b - 4 * a * c;
            if (disc >= 0) {
                const v = (-b + Math.sqrt(disc)) / (2 * a);
                const x = ox + dx * v, y = oy + dy * v;
                if (Math.abs(x) <= P.vault.halfSpan && y >= P.vault.springY - 0.05) {
                    take(v, -x / VAULT_RADIUS, -(y - VAULT_CENTRE_Y) / VAULT_RADIUS, 0);
                }
            }
        }
        const t = ray.t;
        if (!Number.isFinite(t)) return false;
        out.t = t;
        out.px = ox + dx * t; out.py = oy + dy * t; out.pz = oz + dz * t;
        out.nx = ray.nx; out.ny = ray.ny; out.nz = ray.nz;
        return out;
    }

    window.PARADISO_VENUE = PARADISO_VENUE;
    window.ParadisoLayout = Object.freeze({
        ceilingY, apseWallZ, inBalcony, floorHeight, stageHeight, walkLevel, viewpoints, crowdSlots, guestSlots,
        audienceSpots, rigLayout, acousticZones, intersect, STAIR_LEVELS,
        vault: Object.freeze({ radius: VAULT_RADIUS, centreY: VAULT_CENTRE_Y }),
        STEP_UP
    });
})();
