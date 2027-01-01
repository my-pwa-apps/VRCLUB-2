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
        stage: { halfWidth: 5.25, frontZ: -6.44, rearZ: -9.64, height: 1.2, rearHeight: 1.5, wingHalfWidth: 7.83,
            // Steps up from the raised side floor at each end of the stage front, between the column and the wing.
            steps: { x0: 6.8, x1: 7.8, run: 1.2, count: 4 } },
        // Wide and deep enough for the console, monitors and the VJ desk's three touch panels.
        dj: { x: 0, tableZ: -7.6, tableWidth: 4.2, tableDepth: 1.0, tableHeight: 0.95 },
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
        truss: { y: 10.2, sideX: 5.0, frontZ: 6.2, midZ: -0.5, rearZ: -7.2, crossZ: [-7.6, -4.2, -0.5, 3.0, 6.6] },
        bar: { frontX: -7.44, startZ: 5.14, turnZ: 9.83, endX: -3.65, height: 1.12, depth: 0.6 },
        foh: { x0: 2.78, x1: 6.46, z0: 8.57, z1: 9.72 },
        riser: { x0: 2.79, x1: 7.5, z0: 10.99, z1: 12.19, height: 0.4 },
        stools: [5.95, 7.05, 8.15].map(z => ({ x: -6.9, z })),
        // Entrance wing behind the hall, from G.B. Salm's 1879 plans (Stadsarchief Amsterdam 010056918964/965):
        // a vestibule about 9 m deep to the front doors, a straight stair climbing outward on each side to the first
        // gallery, and a long flight along the hall's rear wall to the second. The street level and steps follow the
        // front elevation (010056918968).
        foyer: {
            wallZ: 12.59, halfX: 4.0, corridorHalfX: 2.5, stairZ0: 16.35, stairZ1: 18.0, stairTopX: 8.2,
            frontZ: 21.6, frontDepth: 0.4, frontDoorHalf: 1.75, frontDoorHeight: 3.2, ceilingY: 4.1, roofY: 10.0,
            flight: { x0: -5.9, x1: 4.4, z0: 14.6, z1: 16.0 }, landingX0: -8.2,
            firstDoor: { x0: 8.2, x1: 9.4 }, secondDoor: { x0: -7.6, x1: -6.4 }, doorHeight: 2.3
        },
        street: { y: -0.75, stepsZ0: 22.0, stepsZ1: 23.2, stepsHalfX: 2.2, pavementZ: 26.5, roadZ: 34, housesZ: 37, halfX: 24 },
        spawn: { x: 0, z: 6.4 },
        vrEntry: { x: 0, z: 5.4 },
        clearances: { stageWidth: 10.5, betweenBalconies: 10.25, betweenSubs: 10.73 },
        // One person per spot: 31 distinct character models exist, and Ultra shows exactly all of them.
        crowd: { ultra: { dancers: 14, guests: 17 }, high: { dancers: 12, guests: 13 }, balanced: { dancers: 7, guests: 8 } },
        // The dancer count can be raised by hand (vrclub.paradisoCrowdCount); beyond fourteen, looks repeat.
        maxDancers: 80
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

    /** Height of the steps from the raised floor up to the stage, or null off them. */
    function stageStepHeight(x, z) {
        const stage = P.stage, s = stage.steps, ax = Math.abs(x);
        if (ax < s.x0 || ax > s.x1 || z < stage.frontZ || z > stage.frontZ + s.run) return null;
        return P.sideFloor.height + (stage.height - P.sideFloor.height) * (stage.frontZ + s.run - z) / s.run;
    }

    /**
     * Walkable surfaces behind the hall's rear wall (z > rearZ): flats (y0 = y1) and ramps along x or z, rising from
     * y0 at the low coordinate to y1 at the high one. The highest one within a step of the walker wins.
     */
    const OUTDOOR_SURFACES = Object.freeze((() => {
        const f = P.foyer, s = P.street, [first, second] = P.balconies, back = P.hall.rearZ;
        const flat = (x0, x1, z0, z1, y) => ({ x0, x1, z0, z1, y0: y, y1: y, axis: 'x' });
        const ramp = (x0, x1, z0, z1, y0, y1, axis) => ({ x0, x1, z0, z1, y0, y1, axis });
        const half = P.hall.halfWidth;
        return [
            flat(-f.halfX, f.halfX, back, f.stairZ0, 0),
            flat(-f.corridorHalfX, f.corridorHalfX, f.stairZ0, f.frontZ + f.frontDepth, 0),
            ramp(f.corridorHalfX, f.stairTopX, f.stairZ0, f.stairZ1, 0, first.y, 'x'),
            ramp(-f.stairTopX, -f.corridorHalfX, f.stairZ0, f.stairZ1, first.y, 0, 'x'),
            flat(-half, half, back, f.stairZ0, first.y),
            flat(f.stairTopX, half, f.stairZ0, f.stairZ1, first.y),
            flat(-half, -f.stairTopX, f.stairZ0, f.stairZ1, first.y),
            ramp(f.flight.x0, f.flight.x1, f.flight.z0, f.flight.z1, second.y, first.y, 'x'),
            flat(f.landingX0, f.flight.x0, back, f.flight.z1, second.y),
            ramp(-s.stepsHalfX, s.stepsHalfX, s.stepsZ0, s.stepsZ1, 0, s.y, 'z'),
            flat(-s.halfX, s.halfX, f.frontZ + f.frontDepth, s.housesZ, s.y)
        ].map(surface => Object.freeze(surface));
    })());

    /** Height of the surface to stand on behind the rear wall, or `feet` when nothing is within reach. */
    function outsideLevel(x, z, feet, reach) {
        let best = -Infinity;
        for (let i = 0; i < OUTDOOR_SURFACES.length; i++) {
            const surface = OUTDOOR_SURFACES[i];
            if (x < surface.x0 || x > surface.x1 || z < surface.z0 || z > surface.z1) continue;
            const t = surface.axis === 'x' ? (x - surface.x0) / (surface.x1 - surface.x0) : (z - surface.z0) / (surface.z1 - surface.z0);
            const height = surface.y0 + (surface.y1 - surface.y0) * t;
            if (height <= reach && height > best) best = height;
        }
        return best === -Infinity ? feet : best;
    }

    /** The surface a walker whose feet are at `feet` stands on at (x, z). */
    function walkLevel(x, z, feet) {
        const level = Number.isFinite(feet) ? feet : 0;
        const reach = level + STEP_UP;
        if (z > P.hall.rearZ) return outsideLevel(x, z, level, reach);
        let best = floorHeight(x, z);
        const stage = stageHeight(x, z);
        if (stage !== null && stage <= reach && stage > best) best = stage;
        const step = stageStepHeight(x, z);
        if (step !== null && step <= reach && step > best) best = step;
        for (const balcony of P.balconies) {
            if (balcony.y <= reach && balcony.y > best && inBalcony(balcony, x, z)) best = balcony.y;
        }
        return best;
    }

    /** 0 inside the building, easing to 1 just outside the front doors. */
    function outdoorAmount(x, z) {
        const t = Math.min(1, Math.max(0, (z - P.foyer.frontZ) / 1.0));
        return t * t * (3 - 2 * t);
    }

    /** How open the hall's sound is at z: 1 in the hall, muffled through the rear wall into the entrance wing. */
    function enclosure(z) {
        if (z <= P.hall.rearZ) return 1;
        const t = Math.min(1, (z - P.hall.rearZ) / 1.8);
        return 1 - 0.7 * t * t * (3 - 2 * t);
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
            stairs: at('Gallery stairs', 0, 0, 13.6, 5, 2.6, 17.2),
            foyer: at('Entrance hall', 0, 0, 20.6, 0, 2.0, 12),
            street: at('Weteringschans', 6.5, P.street.y, 32.5, -1.5, 5, 22),
            lightingGallery: at('Architectural overview', 8.0, 7.2, 6.2, -1.5, 3.0, -7)
        };
    }

    /** Spots kept free for the optional Rocketbox guests (vrclub.realisticGuests). */
    const REALISTIC_SPOTS = Object.freeze([[-3.2, -2.3], [3.0, -3.7], [-0.6, -5.4], [3.2, -0.9], [-4.6, 1.3], [0.0, 1.9]]
        .map(spot => Object.freeze(spot)));
    let fillSpots = null;

    /** Free floor positions beyond the hand-placed fourteen, ordered so the first N are spread out. */
    function fillDancerSpots(hand) {
        const distanceToSegment = (ax, az, bx, bz, x, z) => {
            const vx = bx - ax, vz = bz - az, length2 = vx * vx + vz * vz;
            const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / length2)) : 0;
            return Math.hypot(ax + vx * t - x, az + vz * t - z);
        };
        const columns = P.columns.z.flatMap(z => [-P.columns.x, P.columns.x].map(x => [x, z]))
            .concat([[-P.columns.rearX, P.columns.rearZ], [P.columns.rearX, P.columns.rearZ]]);
        const inRect = (r, x, z, pad) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
        const people = guestSlots(id => id).filter(slot => !slot.walker && slot.y < 1);
        const legs = guestSlots(id => id).filter(slot => slot.walker && slot.y < 1)
            .flatMap(slot => slot.walker.nodes.slice(1).map((node, i) => [slot.walker.nodes[i], node]));
        const views = Object.values(viewpoints()).filter(view => view.level < 1).concat([P.spawn, P.vrEntry]);
        const steps = P.stage.steps;
        const blocked = (x, z) => {
            const level = floorHeight(x, z);
            for (const [dx, dz] of [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]) {
                if (floorHeight(x + dx, z + dz) !== level) return true;
            }
            return columns.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 0.6)
                || inRect(P.foh, x, z, 0.45) || inRect(P.riser, x, z, 0.45)
                || (x < P.bar.frontX + 0.9 && z > P.bar.startZ - 0.5) || (x < P.bar.endX + 0.5 && z > P.bar.turnZ - 0.8)
                || P.stools.some(stool => Math.hypot(x - stool.x, z - stool.z) < 0.8)
                || (Math.abs(x) > steps.x0 - 0.5 && Math.abs(x) < steps.x1 + 0.5 && z < P.stage.frontZ + steps.run + 0.5)
                || people.some(person => Math.hypot(x - person.x, z - person.z) < 1.0)
                || legs.some(([a, b]) => distanceToSegment(a.x, a.z, b.x, b.z, x, z) < 0.75)
                || views.some(view => Math.hypot(x - view.x, z - view.z) < 1.0);
        };
        const taken = hand.concat(REALISTIC_SPOTS);
        const candidates = [];
        for (let x = -8.6; x <= 8.6; x += 0.3) {
            for (let z = P.stage.frontZ + 0.8; z <= 9.0; z += 0.3) {
                if (blocked(x, z)) continue;
                const nearest = Math.min(...taken.map(([px, pz]) => Math.hypot(x - px, z - pz)));
                if (nearest >= 1.05) candidates.push({ x, z, nearest });
            }
        }
        const points = [];
        while (hand.length + points.length < P.maxDancers && candidates.length) {
            let best = 0, score = -Infinity;
            for (let i = 0; i < candidates.length; i++) {
                const c = candidates[i];
                const value = Math.min(c.nearest, 2.2) - 0.06 * Math.hypot(c.x, c.z + 2);
                if (value > score) { score = value; best = i; }
            }
            const chosen = candidates.splice(best, 1)[0];
            points.push([Math.round(chosen.x * 100) / 100, Math.round(chosen.z * 100) / 100]);
            for (let i = candidates.length - 1; i >= 0; i--) {
                const c = candidates[i];
                c.nearest = Math.min(c.nearest, Math.hypot(c.x - chosen.x, c.z - chosen.z));
                if (c.nearest < 1.05) candidates.splice(i, 1);
            }
        }
        return points;
    }

    function slotAt(sourceIndex, x, z, id, index) {
        return {
            x, z, y: floorHeight(x, z), src: sourceIndex(id), height: 1.62 + (index % 5) * 0.055,
            facing: Math.atan2(P.dj.x - x, P.dj.tableZ - z) - Math.PI
        };
    }

    /** Desktop and XR dancer slots, ordered so the first N of any tier are spread out. */
    function crowdSlots(sourceIndex) {
        const spots = [
            [-1.9, -4.9, 'f1'], [2.2, -4.4, 'm2'], [0.2, -3.0, 'vm1'], [-3.9, -3.6, 'm1'], [3.9, -2.4, 'f3'],
            [-1.5, -1.6, 'f2'], [1.7, -5.3, 'm3'], [-4.4, -5.2, 'f4'], [4.6, -5.0, 'vf1'], [-3.0, -0.6, 'm7'],
            [2.8, 0.3, 'f5'], [-4.7, -1.9, 'vm2'], [1.0, -1.1, 'm5'], [-0.8, 0.9, 'm9']
        ];
        fillSpots = fillSpots || fillDancerSpots(spots.map(([x, z]) => [x, z]));
        const cast = spots.map(spot => spot[2]);
        // Beyond the fourteen original dancers, their looks repeat (only those files carry every dance move).
        return spots.concat(fillSpots.map(([x, z], i) => [x, z, cast[(i * 5) % cast.length]]))
            .map(([x, z, id], index) => slotAt(sourceIndex, x, z, id, index));
    }

    function realisticSlots(sourceIndex, ids) {
        return ids.slice(0, REALISTIC_SPOTS.length)
            .map((id, index) => slotAt(sourceIndex, ...REALISTIC_SPOTS[index], id, index));
    }

    /**
     * Guests who are not dancing: spectators spread over both galleries, the floor, the vestibule and the street,
     * and a few who wander their own round (`walker`). Ordered so a lower tier's first N are still spread out.
     * Each uses a different character model, and none shares one with the dancers.
     */
    function guestSlots(sourceIndex) {
        const b1 = P.balconies[0].y, b2 = P.balconies[1].y, street = P.street.y;
        const toward = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
        const slot = (id, x, y, z, yaw, height, clip = 'Idle_Loop') => ({
            src: sourceIndex(id), clip, x, y, z, yaw, height,
            ambient: clip === 'Idle_Loop'
                ? { yawRange: 0.14, speedVariation: 0.045, period: 17 + Math.abs(Math.round(x * 3)), phase: x + z }
                : { speedVariation: 0.025, period: 23 + Math.abs(Math.round(z)), phase: x - z }
        });
        // A walker's round: [x, z] points; one with a yaw is a stop where they stand and look that way.
        const walker = (id, y, height, points) => {
            const nodes = points.map(([x, z, yaw]) => (yaw === undefined ? { x, z }
                : { x, z, yaw, activity: 'watch', clip: 'Idle', dwell: { min: 6, max: 16 } }));
            const start = nodes[0];
            return {
                src: sourceIndex(id), clip: 'Idle', clips: ['Walk', 'Idle'], x: start.x, y, z: start.z,
                yaw: start.yaw || 0, height,
                walker: { nodes, home: 0, speed: 0.85, dwell: { min: 6, max: 16 } }
            };
        };
        return [
            slot('f7', 5.5, b1, -3.4, toward(5.5, -3.4, -2, -7), 1.66, 'Idle_Railing_Loop'),
            walker('vf2', b1, 1.69, [[-7.0, -7.5, toward(-7, -7.5, 0, -8)], [-6.8, -3.2], [-6.8, 1.0, Math.PI / 2], [-6.9, 5.4]]),
            slot('m6', -5.5, b1, 2.4, toward(-5.5, 2.4, 1, -6), 1.84, 'Idle_Railing_Loop'),
            walker('vm3', 0, 1.78, [[1.1, 13.6, Math.PI], [1.2, 17.0], [0.9, 20.6], [0.9, 23.6], [3.6, 25.4, Math.PI], [8.5, 25.6]]),
            slot('vf5', 7.2, b2, -2.2, toward(7.2, -2.2, -1, -6), 1.68),
            slot('f8', -0.45, b1, 7.4, Math.PI, 1.68),
            slot('bouncer', 2.45, street, 23.7, -0.15, 1.92),
            walker('vf3', 0.4, 1.66, [[-8.3, 1.0, Math.PI], [-8.2, -0.8], [-8.3, -2.6, Math.PI / 2], [-8.4, -5.4]]),
            slot('vf6', 5.5, b1, 1.8, toward(5.5, 1.8, -1, -7), 1.7, 'Idle_Railing_Loop'),
            slot('m4', -8.25, 0.4, 7.6, Math.PI / 2, 1.8),
            slot('m8', 6.05, floorHeight(6.05, -1.4), -1.4, toward(6.05, -1.4, 0, -7), 1.77),
            walker('vm4', b2, 1.8, [[-5.8, 10.0, Math.PI], [-1.6, 10.2], [2.8, 9.9, Math.PI], [6.6, 10.1]]),
            slot('vm5', 4.2, 0.4, 10.25, Math.PI, 1.77),
            slot('f6', -2.55, 0, 13.3, Math.PI / 2, 1.66),
            slot('vm6', -1.8, 0, 13.85, toward(-1.8, 13.85, -2.55, 13.3), 1.79),
            slot('vf7', -2.7, street, 24.0, toward(-2.7, 24, 0, 21.6), 1.7),
            walker('vm7', b1, 1.76, [[-6.8, 9.6, Math.PI], [-2.4, 9.8], [2.2, 9.5, Math.PI], [6.4, 9.6], [6.8, 4.2, -Math.PI / 2]])
        ];
    }

    /** Lighting rig positions: six heads on two side trusses, floor spots, strobes, ceiling lasers, fog and pinspots. */
    function rigLayout() {
        const t = P.truss;
        const heads = [];
        for (const side of [-1, 1]) {
            for (const z of [t.frontZ, t.midZ, t.rearZ]) heads.push({ x: side * t.sideX, y: t.y, z });
        }
        // The dance-floor pars: 4 rows (row 0 nearest the stage) by 6 columns, on the cross bars and side trusses.
        const parSpots = t.crossZ.slice(1).flatMap((z, row) => [-t.sideX, -3.6, -2.0, 2.0, 3.6, t.sideX].map((x, col) => {
            const side = Math.abs(x) === t.sideX;
            const tx = side ? x * 0.45 : x * 1.15, tz = z + (side ? 0.2 : 0.4);
            return {
                x, y: t.y + 0.2, z, tx, tz, row, col, index: row * 6 + col,
                sector: Math.floor((Math.atan2(tx, tz - 1) + Math.PI) / (Math.PI * 2) * 6) % 6,
                ring: Math.min(2, Math.round(Math.max(Math.abs(col - 2.5) - 0.5, Math.abs(row - 1.5) - 0.5)))
            };
        }));
        // Stage wash: pars on the front bar over the stage lip and on the first cross truss, crossing onto the stage.
        const stagePars = Array.from({ length: 9 }, (_, i) => -4.8 + i * 1.2).flatMap(x => [
            { x, y: t.y - 0.75, z: P.pa.z, tx: x * 0.75, ty: P.stage.height, tz: P.dj.tableZ - 0.6, row: 0, stage: true },
            { x, y: t.y + 0.2, z: t.crossZ[0], tx: x * 0.75, ty: P.stage.height, tz: P.stage.frontZ - 0.4, row: 1, stage: true }
        ]);
        return {
            mountY: t.y,
            fixturePositions: heads,
            parSpots,
            stagePars,
            strobePositions: [
                { x: -4.2, y: t.y, z: 3.6, aimZ: 1 }, { x: 4.2, y: t.y, z: 3.6, aimZ: 1 },
                { x: -4.2, y: t.y, z: -5.4, aimZ: -3 }, { x: 4.2, y: t.y, z: -5.4, aimZ: -3 }
            ],
            laserPositions: [
                { x: -t.sideX, z: -5.0, trussY: t.y - 0.25, type: 'multi' },
                { x: 0, z: t.rearZ, trussY: t.y - 0.25, type: 'multi' },
                { x: t.sideX, z: -5.0, trussY: t.y - 0.25, type: 'multi' },
                { x: -t.sideX, z: 3.0, trussY: t.y - 0.25, type: 'multi' },
                { x: t.sideX, z: 3.0, trussY: t.y - 0.25, type: 'multi' }
            ],
            fogMachinePositions: [-4.6, 4.6].map(x => ({
                region: 'stage', x, y: P.stage.height + 0.25, z: P.stage.frontZ - 0.3, rotY: 0,
                directionX: x < 0 ? 0.18 : -0.18, directionZ: 0.98
            })),
            // Stage projectors on totems in front of the backdrop, visible from the floor and the galleries.
            canopyMounts: [-3.6, 0, 3.6].map(x => {
                const deckY = P.stage.rearHeight + 0.02, z = -10.4, totemH = 2.3 + (x === 0 ? 0.25 : 0);
                const y = deckY + totemH + 0.14;
                return { x, deckY, z, totemH, housingY: y, apertureY: y, apertureZ: z + 0.21 };
            }),
            canopyPitch: 0.08,
            mirrorBall: { x: 0, y: 8.7, z: -1.0 },
            mirrorPinspotPositions: [
                { x: -t.sideX, y: t.y - 0.35, z: 1.2 }, { x: t.sideX, y: t.y - 0.35, z: 1.2 },
                { x: -t.sideX, y: t.y - 0.35, z: -3.0 }, { x: t.sideX, y: t.y - 0.35, z: -3.0 }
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
        // The stairwells and vestibule are behind the rear wall: fully sheltered at every height.
        if (z > P.hall.rearZ) {
            out.cover = z <= P.foyer.frontZ ? 1 : 0;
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
        ceilingY, apseWallZ, inBalcony, floorHeight, stageHeight, stageStepHeight, walkLevel, viewpoints, crowdSlots, realisticSlots,
        guestSlots,
        rigLayout, acousticZones, intersect, outdoorAmount, enclosure, OUTDOOR_SURFACES,
        vault: Object.freeze({ radius: VAULT_RADIUS, centreY: VAULT_CENTRE_Y }),
        STEP_UP
    });
})();
