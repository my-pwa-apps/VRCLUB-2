import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function load(...paths) {
    const window = {};
    const context = vm.createContext({ window, console, performance, URLSearchParams });
    for (const path of paths) vm.runInContext(read(path), context, { filename: path });
    return window;
}

const layout = load('js/paradisoLayout.js');
const L = layout.ParadisoLayout, P = layout.PARADISO_VENUE;
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('venue registry keeps Paradiso rooms in their own namespace and falls back to NOCTURNE', () => {
    const { Venues } = load('js/venues.js');
    assert.deepEqual(Array.from(Venues.ids), ['nocturne', 'gashouder', 'paradiso']);
    assert.equal(Venues.resolve('constructor'), 'nocturne');
    assert.equal(Venues.relayRoom('nocturne', 'lobby'), 'lobby');
    assert.equal(Venues.relayRoom('paradiso', 'lobby'), 'lobby~paradiso');
    assert.ok(Venues.relayRoom('paradiso', 'x'.repeat(80)).length <= 64);
    assert.equal(Venues.localRoom('paradiso', 'lobby~paradiso'), 'lobby');
    assert.equal(Venues.localRoom('paradiso', 'lobby'), null);
    assert.equal(Venues.localRoom('nocturne', 'lobby~paradiso'), null);
    // A live event's root room belongs to one venue; its overflow rooms are venue-neutral.
    assert.equal(Venues.acceptsRoom('nocturne', 'lobby~paradiso'), false);
    assert.equal(Venues.acceptsRoom('paradiso', 'lobby'), false);
    assert.equal(Venues.acceptsRoom('paradiso', 'private-live-abc-1'), true);
});

test('walking levels follow the floor plan: keyhole floor, steps, raised sides, stage and two galleries', () => {
    assert.equal(L.floorHeight(0, -3), 0);
    near(L.floorHeight(P.hall.halfWidth - 0.3, 0), P.sideFloor.height);
    near(L.floorHeight(P.sideFloor.inner + 0.05, 0), P.sideFloor.stepHeight);
    // The stage is not climbable from the floor, but walking on it keeps you there.
    assert.equal(L.walkLevel(0, -7, 0), 0);
    assert.equal(L.walkLevel(0, -7, P.stage.height), P.stage.height);
    // Under a gallery the floor stays; on the gallery you stay on the gallery.
    const [first, second] = P.balconies;
    near(L.walkLevel(first.edgeX + 1, 0, P.sideFloor.height), P.sideFloor.height);
    near(L.walkLevel(first.edgeX + 1, 0, first.y), first.y);
    near(L.walkLevel(second.edgeX + 1, 0, second.y), second.y);
});

test('every travel point, dancer, guest and audience figure stands on a real surface', () => {
    const onSurface = (x, z, y, label) => near(L.walkLevel(x, z, y), y, 0.01, label);
    for (const [key, view] of Object.entries(L.viewpoints())) {
        assert.ok(Math.abs(view.x) < P.hall.halfWidth && view.z < P.hall.rearZ && view.z > L.apseWallZ(view.x), key);
        onSurface(view.x, view.z, view.level, key);
    }
    const id = () => 0;
    for (const slot of [...L.crowdSlots(id), ...L.guestSlots(id)]) onSurface(slot.x, slot.z, slot.y, 'slot');
    const views = Object.values(L.viewpoints());
    const spots = L.audienceSpots();
    assert.ok(spots.length >= 30);
    for (const spot of spots) {
        onSurface(spot.x, spot.z, spot.y, 'audience');
        for (const view of views) {
            if (Math.abs(view.level - spot.y) < 1) assert.ok(Math.hypot(view.x - spot.x, view.z - spot.z) >= 2.4);
        }
    }
});

test('the gallery stair climbs from the floor to both balconies and back, one step at a time', () => {
    const s = P.stairs;
    const walk = (points, feet) => {
        for (let i = 1; i < points.length; i++) {
            const [ax, az] = points[i - 1], [bx, bz] = points[i];
            const count = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.08);
            for (let k = 1; k <= count; k++) {
                const x = ax + (bx - ax) * k / count, z = az + (bz - az) * k / count;
                const next = L.walkLevel(x, z, feet);
                assert.ok(Math.abs(next - feet) < 0.2, `jump ${feet} -> ${next} at ${x.toFixed(2)}, ${z.toFixed(2)}`);
                feet = next;
            }
        }
        return feet;
    };
    const A = 8.45, B = 6, nearZ = 13.15, farZ = 17.15;
    const [first, second] = P.balconies;
    let feet = walk([[A, 11], [A, nearZ], [A, farZ], [B, farZ], [B, nearZ], [A, nearZ], [A, 11], [6, 9]], P.sideFloor.height);
    near(feet, first.y, 0.01);
    feet = walk([[6, 9], [A, 11], [A, farZ], [B, farZ], [B, nearZ], [A, nearZ], [A, 11]], feet);
    near(feet, second.y, 0.01);
    // Down again the same way.
    feet = walk([[A, 11], [A, nearZ], [B, nearZ], [B, farZ], [A, farZ], [A, nearZ], [B, nearZ], [B, farZ], [A, farZ],
        [A, nearZ], [A, 11]], feet);
    near(feet, P.sideFloor.height, 0.01);
    assert.ok(s.doorX0 > P.riser.x1 && s.doorX1 < P.hall.halfWidth, 'the door clears the FOH riser and the side wall');
});

test('optics stop at the apse, the vault and the galleries', () => {
    const hit = (ox, oy, oz, dx, dy, dz) => {
        const out = {};
        assert.ok(L.intersect(ox, oy, oz, dx, dy, dz, out));
        return out;
    };
    near(hit(0, 8, 0, 0, 0, -1).pz, L.apseWallZ(0), 0.05);
    near(hit(0, 8, 0, 0, 1, 0).py, P.vault.apexY, 0.05);
    near(hit(0, 8, -7, 0, -1, 0).py, P.stage.height, 0.05);
});

test('the five Paradiso light shows use only known look keys, and the architectural one never strobes', () => {
    const window = load('js/paradisoShow.js', 'js/showDirector.js');    const programs = window.ShowDirector.programsForVenue('paradiso');
    assert.deepEqual(Array.from(programs), ['paradisoClassic', 'amsterdamTechno', 'houseDisco', 'trance', 'architectural']);
    const club = { venueId: 'paradiso', vjManualMode: false, photosensitiveSafeMode: false, vjDirector: { paletteMode: 'analogous' } };
    const show = new window.ShowDirector(club);
    assert.equal(show.program, 'paradisoClassic');
    // A look key must be something the club actually reads: a property it initialises, or a meta key.
    const known = new Set([...window.ShowDirector.META_KEYS, ...window.ParadisoShow.META_KEYS,
        ...readdirSync(new URL('../js/club/', import.meta.url)).filter(name => /^0\d-.*\.js$/.test(name))
            .flatMap(name => [...read(`js/club/${name}`).matchAll(/this\.(\w+)\s*=[^=]/g)].map(match => match[1]))]);
    for (const program of programs) {
        show.setProgram(program);
        for (const movement of Object.values(show.movements)) {
            for (const cue of movement.cues) {
                const look = show.looks[cue.look];
                assert.ok(look, `${program} ${cue.look}`);
                for (const key of Object.keys(look)) assert.ok(known.has(key) || /^spotHead[0-5]Color$/.test(key), `${program}.${cue.look}.${key}`);
                if (program === 'architectural') assert.equal(look.strobesActive, false);
            }
        }
    }
    assert.equal(window.ShowDirector.remoteProgram('paradiso', 'trance'), 'trance');
    assert.equal(window.ShowDirector.remoteProgram('paradiso', 'nocturne'), 'paradisoClassic');
});

test('the Paradiso detail governor steps down quickly and recovers only after sustained health', () => {
    const { ParadisoDetail } = load('js/paradisoExperience.js');
    const detail = new ParadisoDetail({ evalSeconds: 1, holdSeconds: 1, recovery: 3 });
    const bad = { frames: 100, overBudgetShare: 0.5, p95: 30, budgetMs: 13.9 };
    const good = { frames: 100, overBudgetShare: 0, p95: 12, budgetMs: 13.9 };
    let now = 1;
    assert.equal(detail.evaluate(bad, now), 1);
    assert.equal(detail.evaluate(bad, now += 0.5), null);
    assert.equal(detail.evaluate(bad, now += 1), 2);
    for (let i = 0; i < 2; i++) assert.equal(detail.evaluate(good, now += 1.1), null);
    assert.equal(detail.evaluate(good, now += 1.1), 1);
});
