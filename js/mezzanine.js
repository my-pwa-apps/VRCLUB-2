'use strict';
// The mezzanine: a steel balcony along the left wall above the dance floor, reached by a steel stair that
// climbs along the same wall. Mixed into VRClub.prototype by club_hyperrealistic.js (it borrows the merge
// builder and accent-light helpers from js/venueDressing.js). Nothing here runs per frame except the cheap
// walking-surface follow below.
//
// Built from Poly Haven "Metal Plate" (tread plate) and "Metal Plate 02" (worn panels), both CC0, plus the
// project's own `steelGirder` preset for rails and braces; the two stools and the table are the bar's stool
// model and procedural geometry. Boxes are merged per material: the whole structure is five draw calls.

const MEZZANINE = {
    deck: { x0: -12.2, x1: -9.5, z0: -19.0, z1: -10.4, top: 3.0, thickness: 0.08 },
    // Fifteen treads and a sixteenth riser up to the deck: 0.1875 m rise, 0.28 m run.
    stairs: { x0: -12.1, x1: -10.7, zBottom: -6.2, zTop: -10.4, steps: 16 },
    railHeight: 1.08,
    columnZ: [-18.8, -14.7, -10.6],
    table: { x: -11.3, z: -16.6 },
    stools: [{ x: -11.3, z: -17.55, face: -Math.PI / 2 }, { x: -11.3, z: -15.65, face: Math.PI / 2 }],
    guest: { x: -10.1, z: -13.9 },

    /**
     * Height of the surface a walker stands on at (x, z), given the surface they stood on a frame ago.
     * Walkers follow the stairs and the deck but are never snapped onto them from the floor beneath: under the
     * deck and under the stair the level stays 0, because the candidate surface is more than a step away.
     */
    walkLevel(x, z, level) {
        const S = this.stairs, D = this.deck;
        const margin = 0.04;
        const onStairs = x >= S.x0 - margin && x <= S.x1 + margin && z <= S.zBottom && z >= S.zTop;
        if (onStairs) {
            const rise = D.top * (S.zBottom - z) / (S.zBottom - S.zTop);
            if (Math.abs(rise - level) <= 0.5) return rise;
        }
        const onDeck = x >= D.x0 && x <= D.x1 + margin && z >= D.z0 - margin && z <= D.z1 + margin;
        if (onDeck && level >= D.top - 0.5) return D.top;
        // Not on anything that can carry this height (stepped off the edge, or walking beneath): the floor.
        return 0;
    },

    /**
     * How the flown PA reaches this ear. `cover` is 1 when the deck or stair soffit is between the
     * listener and the boxes; `onDeck` is 1 when the ear is on the open balcony, near the horns.
     * Both are 0 on the dance floor. Writes `out` so the listener can call it every frame.
     */
    paZones(x, y, z, out) {
        const D = this.deck, S = this.stairs;
        const result = out || { cover: 0, onDeck: 0 };
        const edge = (outer, inner, value) => {
            const t = Math.min(1, Math.max(0, (value - outer) / (inner - outer)));
            return t * t * (3 - 2 * t);
        };
        const soffit = D.top - D.thickness;
        // Room-facing edges ramp over more than two metres. The filter closes about 4.7 octaves,
        // and a smoothstep's steepest 10 cm step must stay under a third of an octave.
        const deckFoot = edge(D.x1 + 1.7, D.x1 - 0.7, x)
            * edge(D.x0 - 0.2, D.x0 + 0.05, x)
            * edge(D.z0 - 0.3, D.z0 + 0.15, z)
            * edge(D.z1 + 1.5, D.z1 - 0.8, z);
        const underDeck = deckFoot * edge(soffit + 0.9, soffit - 1.3, y);
        const span = S.zBottom - S.zTop;
        const stairFoot = edge(S.x1 + 1.5, S.x1 - 0.7, x)
            * edge(S.x0 - 0.2, S.x0 + 0.05, x)
            * edge(S.zBottom + 1.2, S.zBottom - 0.8, z)
            * edge(S.zTop - 0.4, S.zTop + 0.2, z);
        const rise = D.top * (S.zBottom - z) / span;
        const underStair = stairFoot * edge(rise + 0.9, rise - 1.2, y);
        const headroom = edge(D.top + 0.2, D.top + 0.85, y) * edge(D.top + 2.3, D.top + 1.5, y);
        result.cover = Math.max(underDeck, underStair);
        result.onDeck = deckFoot * headroom;
        return result;
    }
};
window.MezzanineLayout = MEZZANINE;

// The DJ riser's walkable top (djPlatform in createDJBooth: 6 x 4 m centred on z -18, 0.5 m high).
const DJ_RISER = { x0: -3, x1: 3, z0: -20, z1: -16, top: 0.5 };
// How fast a guest steps up onto, or down off, the riser (m/s): 0.5 m in about a sixth of a second.
const RISER_STEP_SPEED = 3;

const Mezzanine = {
    _steelMaterial(name, textures, fallback) {
        const mat = this.materialFactory.createPBRMaterial(name, {
            baseColor: [1, 1, 1], metallic: 1, roughness: 1, mutable: true
        });
        if (textures && this.textureLoader) {
            this.textureLoader.applyTexturesToMaterial(mat, textures);
        } else {
            mat.baseColor = new BABYLON.Color3(...fallback);
            mat.metallic = 0.85;
            mat.roughness = 0.5;
        }
        return mat;
    },

    createMezzanine() {
        log.info('🪜 Creating mezzanine...');
        const { deck: D, stairs: S, railHeight: RH } = MEZZANINE;
        const scene = this.scene;
        const b = this._dressingBuilder('mezz');
        const textures = this.concreteTextures || {};
        const deckGroup = b.group('Deck', this._steelMaterial('mezzDeckMat', textures.steelDeck, [0.14, 0.15, 0.15]));
        const panel = b.group('Panel', this._steelMaterial('mezzPanelMat', textures.steelPanel, [0.12, 0.1, 0.09]));
        const steel = b.group('Rails', this.materialFactory.getPreset('steelGirder'));
        const cyan = b.group('GlowCyan', this._emissive('mezzCyanMat', [0.1, 0.65, 1.0]));

        const scaleOf = key => (this.textureLoader && this.textureLoader.textureConfigs[key].scale) || { u: 1, v: 1 };
        const deckUV = mesh => this._applyWorldUVs(mesh, 1.0, scaleOf('steelDeck'));
        const panelUV = mesh => this._applyWorldUVs(mesh, 1.5, scaleOf('steelPanel'));

        // A box from point `a` to point `to`, `w` wide and `h` thick. Its long axis is local z, aimed at `to` with lookAt.
        const beam = (group, a, to, w, h, prepare) => {
            const length = Math.hypot(to[0] - a[0], to[1] - a[1], to[2] - a[2]);
            const mesh = BABYLON.MeshBuilder.CreateBox(`${group.key}_beam`, { width: w, height: h, depth: length }, scene);
            if (prepare) prepare(mesh);
            mesh.position.set((a[0] + to[0]) / 2, (a[1] + to[1]) / 2, (a[2] + to[2]) / 2);
            mesh.lookAt(new BABYLON.Vector3(to[0], to[1], to[2]));
            group.meshes.push(mesh);
            return mesh;
        };

        const deckLength = D.z1 - D.z0;
        const deckWidth = D.x1 - D.x0;
        const midZ = (D.z0 + D.z1) / 2;

        // Deck plate, edge beams and joists underneath.
        b.box(deckGroup, deckWidth, D.thickness, deckLength, (D.x0 + D.x1) / 2, D.top - D.thickness / 2, midZ, deckUV);
        const beamY = D.top - D.thickness - 0.11;
        b.box(panel, 0.1, 0.22, deckLength, D.x1 - 0.05, beamY, midZ, panelUV);
        b.box(panel, deckWidth, 0.22, 0.1, (D.x0 + D.x1) / 2, beamY, D.z0 + 0.05, panelUV);
        b.box(panel, S.x1 - D.x0 + 0.05, 0.22, 0.1, (D.x0 + S.x1) / 2, beamY, D.z1 - 0.05, panelUV);
        for (let z = D.z0 + 0.8; z < D.z1 - 0.3; z += 1.05) b.box(panel, deckWidth - 0.2, 0.16, 0.06, (D.x0 + D.x1) / 2, beamY + 0.03, z, panelUV);

        // Columns on the dance-floor edge, with base plates and an X of bracing between each pair.
        const columnX = D.x1 - 0.06;
        const columnTop = beamY - 0.11;
        for (const z of MEZZANINE.columnZ) {
            b.box(panel, 0.14, columnTop, 0.14, columnX, columnTop / 2, z, panelUV);
            b.box(panel, 0.34, 0.025, 0.34, columnX, 0.0125, z, panelUV);
        }
        // The X-bracing is visual only: a walker under the deck passes between the columns without the diagonals
        // sliding the camera up.
        const braces = b.group('Braces', this.materialFactory.getPreset('steelGirder'));
        for (let i = 0; i < MEZZANINE.columnZ.length - 1; i++) {
            const za = MEZZANINE.columnZ[i], zb = MEZZANINE.columnZ[i + 1];
            beam(braces, [columnX, 0.25, za], [columnX, columnTop - 0.1, zb], 0.05, 0.05);
            beam(braces, [columnX, 0.25, zb], [columnX, columnTop - 0.1, za], 0.05, 0.05);
        }

        // Stairs: two stringers, open risers, tread plates with a cyan nosing strip on each.
        const run = S.zBottom - S.zTop;
        const riser = D.top / S.steps;
        const tread = run / (S.steps - 1);
        const yNose = z => riser + (S.zBottom - z) * (riser / tread);
        const stairCentre = (S.x0 + S.x1) / 2;
        const stairWidth = S.x1 - S.x0;
        for (const x of [S.x0 + 0.02, S.x1 - 0.02]) {
            beam(panel, [x, yNose(S.zBottom + 0.12) - 0.24, S.zBottom + 0.12], [x, yNose(S.zTop) - 0.24, S.zTop], 0.05, 0.3, panelUV);
        }
        const treadCentres = [];
        for (let i = 1; i < S.steps; i++) {
            const zFront = S.zBottom - (i - 1) * tread;
            const zc = zFront - tread / 2;
            treadCentres.push({ z: zc, y: i * riser });
            b.box(deckGroup, stairWidth, 0.05, tread, stairCentre, i * riser - 0.025, zc, deckUV);
            b.box(cyan, stairWidth - 0.04, 0.012, 0.02, stairCentre, i * riser + 0.006, zFront - 0.014);
        }

        // Rails: deck edge, deck ends, and both sides of the stair. Posts, a top rail and two lower rails.
        const post = (x, y0, z, height = RH) => b.box(steel, 0.05, height, 0.05, x, y0 + height / 2, z);
        const rails = (from, to, yOf) => {
            [RH, RH * 2 / 3, RH / 3].forEach((lift, k) => {
                beam(steel, [from[0], yOf(from) + lift, from[1]], [to[0], yOf(to) + lift, to[1]], k === 0 ? 0.06 : 0.03, k === 0 ? 0.05 : 0.03);
            });
        };
        const flat = () => D.top;
        const edgeX = D.x1 - 0.04;
        const edgePosts = 9;
        for (let i = 0; i < edgePosts; i++) post(edgeX, D.top, D.z0 + 0.05 + (deckLength - 0.1) * i / (edgePosts - 1));
        rails([edgeX, D.z0 + 0.05], [edgeX, D.z1 - 0.05], flat);
        b.box(panel, 0.02, 0.16, deckLength - 0.1, edgeX, D.top + 0.08, midZ, panelUV);
        for (const x of [D.x0 + 0.05, (D.x0 + D.x1) / 2, edgeX]) post(x, D.top, D.z0 + 0.05);
        rails([D.x0 + 0.05, D.z0 + 0.05], [edgeX, D.z0 + 0.05], flat);
        for (const x of [S.x1 + 0.02, (S.x1 + edgeX) / 2, edgeX]) post(x, D.top, D.z1 - 0.05);
        rails([S.x1 + 0.02, D.z1 - 0.05], [edgeX, D.z1 - 0.05], flat);
        for (const x of [S.x0 + 0.02, S.x1 - 0.02]) {
            for (const index of [0, 3, 6, 9, 12, 14]) {
                const c = treadCentres[index];
                post(x, c.y, c.z, RH + (yNose(c.z) - c.y));
            }
            rails([x, S.zBottom + 0.1], [x, S.zTop], point => yNose(point[1]));
        }

        // Tread-plate collision matters only for the deck and the rails; the LED strip under the deck edge.
        b.box(cyan, 0.03, 0.015, deckLength - 0.3, D.x1 - 0.015, beamY - 0.125, midZ);

        // A high table with two stools on the deck.
        const table = MEZZANINE.table;
        const tableY = D.top;
        b.cylinder(panel, 0.78, 0.04, table.x, tableY + 1.05, table.z, 'y', 24);
        b.cylinder(panel, 0.09, 1.03, table.x, tableY + 0.53, table.z, 'y', 12);
        b.cylinder(panel, 0.5, 0.03, table.x, tableY + 0.015, table.z, 'y', 20);

        const built = b.finish({ collide: ['Deck', 'Panel', 'Rails'] });
        this._mezzMeshes = Object.values(built);
        // Deck plate and every stair tread, in one mesh: the VR teleport accepts it as a floor (see
        // VRClubUI._teleportFloorMeshes), so the balcony and the stair can be reached from the headset.
        this._mezzDeck = built.Deck || null;
        // Reserve bit 2 for walk surfaces: desktop collides with the treads, but XR
        // follows their height without catching its horizontal collider on each riser.
        if (this._mezzDeck) this._mezzDeck.collisionGroup = 2;
        this._mezzLight = this._createScopedAccent('balconyLight', new BABYLON.Vector3(-10.9, 4.7, -14.7),
            { intensity: 1.2, range: 8, diffuse: [1, 0.92, 0.8], group: 'mezzanine' }, this._mezzMeshes);

        // Walkers follow the stair and the deck, on the desktop and in the headset alike.
        this._walkLevel = this._walkLevel || 0;
        this._walkSurfaceObserver = scene.onBeforeRenderObservable.add(() => this._updateWalkSurface());

        // Furniture and guest-side blockers.
        this._collisionBlock('mezzTableBlock', 0.8, 1.1, 0.8, table.x, D.top + 0.55, table.z);
        for (const [i, stool] of MEZZANINE.stools.entries()) this._collisionBlock(`mezzStoolBlock${i}`, 0.46, 1.1, 0.46, stool.x, D.top + 0.55, stool.z);
        if (this.modelLoadPromise) this.modelLoadPromise.then(() => { if (!this._disposed) this._furnishMezzanine(); });
        log.info('🪜 Mezzanine created');
    },

    /** Stand the bar's stool model on the deck (instances of the same GLB: no extra draw calls or downloads). */
    _furnishMezzanine() {
        const record = this.modelLoader && this.modelLoader.loadedModels && this.modelLoader.loadedModels.bar_stool;
        if (!record || !record.rootMesh) return;
        const { container, rootMesh } = record;
        const placed = [];
        MEZZANINE.stools.forEach((stool, index) => {
            const entry = container.instantiateModelsToScene(name => `mezzStool${index}_${name}`, false, { doNotInstantiate: false });
            const root = entry.rootNodes[0];
            if (!root) return;
            root.position.x = stool.x;
            root.position.y = rootMesh.position.y + MEZZANINE.deck.top;
            root.position.z = stool.z;
            root.rotation.y = rootMesh.rotation.y + stool.face;
            root.computeWorldMatrix(true);
            const meshes = root.getChildMeshes();
            const facing = index === 0 ? 0 : Math.PI;
            const fx = Math.sin(facing), fz = Math.cos(facing);
            const seat = this._seat('a balcony stool', `balcony-${index}`, stool.x, stool.z,
                MEZZANINE.deck.top, MEZZANINE.deck.top + 0.76, facing, stool.x - fx * 0.45, stool.z - fz * 0.45);
            this._tagSeatMeshes(meshes, [seat]);
            meshes.forEach(mesh => placed.push(mesh));
        });
        this._extendAccentLight(this._mezzLight, placed);
        this._mezzStools = placed;
    },

    /**
     * The surface under (x, z) anywhere a guest can walk: the entrance stair, its galleries and the street (outward of
     * the club's front wall, VenueLayout.vestibule.walkLevel), otherwise the DJ riser, the balcony, its stair or the floor.
     * The riser is stepped onto from any side, on foot, from the floor (`level` is the walker's feet): it is 0.5 m, one
     * stage step. It used to count only for a walker already within 0.3 m of its top, which in a headset meant walking
     * straight into the stage at floor level and being inside it until a jump landed on top.
     */
    _walkSurfaceLevel(x, z, level) {
        if (this.venueId === 'paradiso') return window.ParadisoLayout.walkLevel(x, z, level);
        if (this.venueId === 'gashouder') {
            const stage = window.GASHOUDER_VENUE.stage;
            const frontEdge = stage.z + stage.depth / 2;
            const stair = window.GashouderVenue.gashouderStairHeight(x, z);
            if (stair !== null && Math.abs(stair - level) <= 0.5) return stair;
            if (level >= stage.height - 0.45 &&
                x >= stage.x - stage.width / 2 && x <= stage.x + stage.width / 2 &&
                z >= stage.z - stage.depth / 2 && z <= frontEdge) {
                return stage.height;
            }
            return 0;
        }
        const layout = typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.vestibule;
        const entrance = layout && layout.walkLevel ? layout.walkLevel(x, z) : null;
        if (entrance !== null) return entrance;
        const R = DJ_RISER;
        if (x >= R.x0 && x <= R.x1 && z >= R.z0 && z <= R.z1 && level < R.top + 0.35) return R.top;
        return MEZZANINE.walkLevel(x, z, level);
    },

    /**
     * Ease a change between the floor and the riser instead of snapping 0.5 m in one frame (a step, not a teleport). Only
     * the riser's own band is eased: stair ramps are already continuous, and a teleport or preset travel to the deck must
     * land at once. `current` and `target` are feet levels.
     */
    _easeRiserLevel(x, z, current, target, dt) {
        if (this.venueId === 'gashouder') return target;
        if (this.venueId === 'paradiso') {
            // Ease the 0.2 m side steps; balcony and preset changes land at once.
            if (Math.abs(target - current) > window.ParadisoLayout.STEP_UP) return target;
            const step = RISER_STEP_SPEED * Math.min(0.1, Math.max(0.001, dt));
            return current + Math.max(-step, Math.min(step, target - current));
        }
        const R = DJ_RISER;
        const near = x > R.x0 - 0.8 && x < R.x1 + 0.8 && z > R.z0 - 0.8 && z < R.z1 + 0.8;
        if (!near || current < -1e-6 || current > R.top + 1e-6 || target < -1e-6 || target > R.top + 1e-6) return target;
        const step = RISER_STEP_SPEED * Math.min(0.1, Math.max(0.001, dt));
        return current + Math.max(-step, Math.min(step, target - current));
    },

    _guardDesktopCameraSteps(camera) {
        const club = this;
        const updatePosition = camera._updatePosition;
        camera._updatePosition = function () {
            const direction = this.cameraDirection;
            const speed = Math.hypot(direction.x, direction.y, direction.z);
            const horizontal = Math.hypot(direction.x, direction.z);
            direction.y = 0;
            if (horizontal > 1e-6) {
                const scale = speed / horizontal;
                direction.x *= scale;
                direction.z *= scale;
            }
            updatePosition.call(this);
            club._containLEDWall(this);
        };
    },

    // Tracked XR poses bypass camera collisions. Keep both the eye and deferred locomotion on the room side.
    _containLEDWall(camera) {
        if (this.venueId === 'gashouder') {
            const radius = Math.max(0.25, camera.ellipsoid?.z || 0);
            const limit = window.GASHOUDER_VENUE.dimensions.innerRadius - 0.35 - 0.09 - radius - 0.01;
            if (Math.abs(camera.position.x) <= 1.5 + radius) {
                camera.position.z = Math.max(-limit, Math.min(limit, camera.position.z));
            }
            if (camera._deferOnly && camera._deferredUpdated && Math.abs(camera._deferredPositionUpdate.x) <= 1.5 + radius) {
                const queued = camera._deferredPositionUpdate;
                queued.z = Math.max(-limit, Math.min(limit, queued.z));
            }
        }
        const wall = this._ledWallCollider;
        if (!wall || !wall.isEnabled()) return;
        const radius = Math.max(0.25, camera.ellipsoid?.z || 0);
        const curve = wall._curveMeta;
        if (curve && curve.curveRadius > 0) {
            const halfW = curve.width / 2 + radius;
            const zFrontAt = x => curve.centerZ + curve.curveRadius -
                Math.sqrt(Math.max(0, curve.curveRadius * curve.curveRadius - Math.min(curve.curveRadius * 0.98, Math.abs(x)) ** 2)) +
                radius + 0.05;
            const pos = camera.position;
            if (Math.abs(pos.x) <= halfW) {
                const front = zFrontAt(pos.x);
                if (pos.z < front) {
                    pos.z = front;
                    if (camera.cameraDirection?.z < 0) camera.cameraDirection.z = 0;
                }
            }
            if (camera._deferOnly && camera._deferredUpdated) {
                const queued = camera._deferredPositionUpdate;
                if (Math.abs(queued.x) <= halfW) {
                    const front = zFrontAt(queued.x);
                    if (queued.z < front) queued.z = front;
                }
            }
            return;
        }
        const box = wall.getBoundingInfo().boundingBox;
        const front = box.maximumWorld.z + radius + 0.01;
        const position = camera.position;
        if (position.x >= box.minimumWorld.x - radius && position.x <= box.maximumWorld.x + radius &&
            position.z < front) {
            position.z = front;
            if (camera.cameraDirection?.z < 0) camera.cameraDirection.z = 0;
        }
        if (camera._deferOnly && camera._deferredUpdated) {
            const queued = camera._deferredPositionUpdate;
            if (queued.x >= box.minimumWorld.x - radius && queued.x <= box.maximumWorld.x + radius &&
                queued.z < front) queued.z = front;
        }
    },

    jumpDesktop() {
        if (!this.ready || this.isInVRMode || !this.camera || this._desktopJump?.active) return false;
        this._desktopJump = this._desktopJump || { active: false, velocity: 0, height: 0 };
        this._desktopJump.active = true;
        this._desktopJump.velocity = Math.sqrt(2 * 9.81 * 0.45);
        this._desktopJump.height = 0;
        return true;
    },

    _updateWalkSurface() {
        const camera = this.isInVRMode && this.vrHelper && this.vrHelper.baseExperience
            ? this.vrHelper.baseExperience.camera : this.camera;
        if (!camera) return;
        if (this.isInVRMode) {
            if (this._desktopJump) this._desktopJump.active = false;
            this._updateVRWalkSurface(camera);
            return;
        }
        this._containLEDWall(camera);
        if (this._paradisoSpectator) return;
        const level = this._walkLevel || 0;
        const frameDt = this.engine && this.engine.getDeltaTime ? this.engine.getDeltaTime() / 1000 : 1 / 60;
        let next = this._walkSurfaceLevel(camera.position.x, camera.position.z, level);
        next = this._easeRiserLevel(camera.position.x, camera.position.z, level, next, frameDt);
        this._walkLevel = next;
        const jump = this._desktopJump;
        if (jump?.active) {
            const dt = Math.min(0.1, Math.max(0, this.engine.getDeltaTime() / 1000));
            jump.height += jump.velocity * dt - 0.5 * 9.81 * dt * dt;
            jump.velocity -= 9.81 * dt;
            if (jump.height <= 0) { jump.height = 0; jump.active = false; }
        }
        camera.position.y = next + 1.7 + (jump?.active ? jump.height : 0);
    },

    /**
     * The headset stands on whatever is under its feet. Nothing else carries an XR camera up a stair or holds it on
     * a deck (its collision ellipsoid hangs from the eye and the teleport only knows the surface it landed on), so
     * this owns the height: smooth locomotion climbs the stair tread by tread, a teleport onto the deck or the stair
     * is kept there, and walking off the edge drops the headset to the floor.
     *
     * The surface is looked up from where the FEET are now (eye minus tracked eye height), not stepped from the
     * last recorded level, because a teleport moves the feet a whole storey in one frame. Crouching lowers the eye
     * and the tracked height together, so it leaves the feet, and this, alone. A jump owns the height in flight.
     */
    _updateVRWalkSurface(camera) {
        this._guardVRCameraSteps(camera);
        this._containLEDWall(camera);
        if (this.jumpState && this.jumpState.active) return;
        const eye = this._xrHeadHeight();
        if (!Number.isFinite(eye)) return;
        const feet = camera.position.y - eye;
        const x = camera.position.x, z = camera.position.z;
        let next = this._walkSurfaceLevel(x, z, feet);
        // Up a stair or a riser: step onto it. Down more than a stair's step in one frame (off an edge, not a
        // slow frame on the stair, which walkLevel allows up to 0.5 m): fall, under gravity. The riser's own 0.5 m step
        // up is eased (a quick climb rather than a 0.5 m jump of the viewpoint, which a headset feels as a lurch).
        if (next > feet && next <= DJ_RISER.top + 1e-6 && feet >= -1e-6) {
            const frameMs = this.engine && this.engine.getDeltaTime ? this.engine.getDeltaTime() : 16.667;
            next = this._easeRiserLevel(x, z, feet, next, frameMs / 1000);
        }
        let target = next;
        if (next < feet - 0.45) {
            const frameMs = this.engine && this.engine.getDeltaTime ? this.engine.getDeltaTime() : 16.667;
            const dt = Math.min(0.1, Math.max(0.001, frameMs / 1000));
            this._vrFallSpeed = (this._vrFallSpeed || 0) + 9.81 * dt;
            target = Math.max(next, feet - this._vrFallSpeed * dt);
        } else {
            this._vrFallSpeed = 0;
        }
        if (this._vrFallSpeed > 0 || this._seatLiftMoving || Math.abs(feet - target) > 0.02) camera.position.y = target + eye;
        // Babylon queues XR locomotion until the next XR frame. Its queued transform
        // must carry this correction too, otherwise it overwrites the floor height.
        if (camera._deferOnly && camera._deferredUpdated) camera._deferredPositionUpdate.y = camera.position.y;
        this._walkLevel = target;
    },

    /**
     * Shape every smooth-locomotion step of the XR camera, at the one point it is applied: the camera's own position
     * update, which consumes `cameraDirection` (the movement feature fills it before any scene observer runs).
     *  - Level: Babylon includes head pitch in its movement vector; looking up/down must not create flight.
     *  - At most 25 cm: the step scales with frame time, so a hitch (shader compile, model landing) took metres at once.
     *    A normal 72 Hz walking step is about 2 cm.
     *  - No vertical slide: with gravity off, the collision solver slid a walker up the stair's slope and into the
     *    ceiling. Collisions still stop the walker at rails and walls; the surface underfoot sets the height.
     * Wrapped once per camera instance; the desktop camera is untouched.
     */
    _guardVRCameraSteps(camera) {
        if (!camera || camera._vrclubStepGuard || typeof camera._updatePosition !== 'function') return;
        camera._vrclubStepGuard = true;
        const club = this;
        const update = camera._updatePosition;
        camera._updatePosition = function () {
            club._shapeVRStep(this.cameraDirection);
            club._fitVRCollisionBody(this);
            const y = this.position.y;
            update.call(this);
            club._containLEDWall(this);
            if (club.isInVRMode) {
                this.position.y = y;
                if (this._deferOnly && this._deferredUpdated) this._deferredPositionUpdate.y = y;
            }
        };
    },

    /**
     * Size the XR camera's collider to a body, whatever the headset's height. Babylon hangs the ellipsoid from the
     * EYE (it spans eye - 2 * radius.y up to the eye), so a fixed 0.8 m radius reached the floor only at exactly
     * 1.6 m: any lower headset (a shorter player, sitting, crouching) pushed it through the floor and the floor mesh
     * blocked every step, "an invisible wall" everywhere. The collider now covers knee-to-chest height above the
     * feet (0.3 m up to 1.3 m, never above the eye), so the floor and the tread-high clutter underfoot are cleared
     * and rails, walls, furniture and the bar still stop the walker.
     */
    _fitVRCollisionBody(camera) {
        const tracked = this._xrHeadHeight();
        const head = Number.isFinite(tracked) && tracked > 0.3 ? tracked : camera.position.y - (this._walkLevel || 0);
        if (!Number.isFinite(head) || !camera.ellipsoid || !camera.ellipsoidOffset) return;
        const bottom = 0.3;
        const top = Math.max(bottom + 0.3, Math.min(1.3, head - 0.05));
        camera.ellipsoid.set(0.25, (top - bottom) / 2, 0.25);
        // The solver's centre is position - ellipsoid.y + offset; it must sit halfway between bottom and top above the feet.
        camera.ellipsoidOffset.y = top - head;
    },

    /** Level the head-directed step (keeping its length) and cap it at 25 cm. */
    _shapeVRStep(step) {
        if (!step) return;
        if (step.y !== 0) {
            const length = Math.hypot(step.x, step.y, step.z);
            const flat = Math.hypot(step.x, step.z);
            if (flat > 1e-6) { step.x *= length / flat; step.z *= length / flat; }
            step.y = 0;
        }
        const flat = Math.hypot(step.x, step.z);
        if (flat > 0.25) { step.x *= 0.25 / flat; step.z *= 0.25 / flat; }
    },

    /**
     * The headset's height above the physical floor. WebXRCamera.realWorldHeight reads the XR frame and throws
     * (InvalidStateError) when read outside the frame callback, which a scene observer can be: it threw on every
     * frame and the balcony follow never ran. Sample it inside the XR frame instead and keep the last value.
     */
    _xrHeadHeight() {
        const sessionManager = this.vrHelper && this.vrHelper.baseExperience && this.vrHelper.baseExperience.sessionManager;
        if (sessionManager && this._xrHeightSource !== sessionManager) {
            if (this._xrHeightSource) {
                this._xrHeightSource.onXRFrameObservable.remove(this._xrHeightObserver);
                this._xrHeightSource.onXRSessionInit.remove(this._xrHeightResetObserver);
            }
            this._xrHeightSource = sessionManager;
            this._xrEyeHeight = null;
            this._xrHeightResetObserver = sessionManager.onXRSessionInit.add(() => {
                this._xrEyeHeight = null;
                this._vrFallSpeed = 0;
                this._resetPlayerHeightTracking();
            });
            // Sample before the camera/locomotion observers, so crouching and recentering
            // use this frame's physical height rather than the previous frame's.
            this._xrHeightObserver = sessionManager.onXRFrameObservable.add(frame => {
                try {
                    const pose = frame.getViewerPose(sessionManager.baseReferenceSpace);
                    if (!pose) return;
                    const height = pose.transform.position.y * sessionManager.worldScalingFactor;
                    if (!Number.isFinite(height)) throw new Error('Non-finite XR head height');
                    this._xrEyeHeight = height;
                    this._xrHeightError = false;
                    this._trackPlayerHeight(height);
                } catch (error) {
                    if (!this._xrHeightError) log.warn('Could not sample XR head height:', error);
                    this._xrHeightError = true;
                }
            }, -1, true);
        }
        // The tracked height plus Seated mode's lift (zero otherwise): every caller treats it as "head above the feet".
        return Number.isFinite(this._xrEyeHeight) ? this._xrEyeHeight + (this._seatLift ? this._seatLift.lift : 0) : null;
    },

    _resetPlayerHeightTracking() {
        if (this._seatLift) this._seatLift.reset();
        if (this._heightEstimator) this._heightEstimator.reset();
        this._heightAt = null;
        this._seatLiftMoving = false;
        this._heightMeasure = null;
    },

    /**
     * Per XR frame: feed the player's real head height to the seated-mode lift, the standing-height estimator and the
     * MEASURE HEIGHT countdown. Allocation-free except when a measurement finishes.
     */
    _trackPlayerHeight(real) {
        const H = window.PlayerHeight;
        if (!H) return;
        const now = performance.now() / 1000;
        const dt = this._heightAt == null ? 0 : now - this._heightAt;
        this._heightAt = now;
        const lift = this._seatLift || (this._seatLift = new H.SeatedLift());
        const before = lift.lift;
        lift.update(real, dt, !!this.vrSeatedMode, this._bodyEyeHeight(), !!this._activeSeat);
        this._seatLiftMoving = Math.abs(lift.lift - before) > 1e-6;

        const measure = this._heightMeasure;
        if (measure) {
            measure.samples.push(real, now);
            if (now >= measure.until) {
                this._heightMeasure = null;
                this._finishHeightMeasure(measure, now);
            }
            return;
        }
        // Standing mode: the body follows the player's height. Seated mode, and a seat in the room, never sample.
        if (this.vrSeatedMode || this._activeSeat) return;
        const estimator = this._heightEstimator || (this._heightEstimator = new H.HeightEstimator());
        estimator.add(real, now);
        if (now - (this._heightAppliedAt || 0) < 2) return;
        this._heightAppliedAt = now;
        const estimate = estimator.estimate();
        if (estimate !== null && estimate >= H.AUTO_MIN_EYE && Math.abs(estimate - (this.playerEyeHeight || H.DEFAULT_EYE)) >= 0.03) {
            this.setPlayerEyeHeight(estimate);
        }
    },

    /** Remember the player's standing eye height; the local body and every other guest's view of it follow. */
    setPlayerEyeHeight(height) {
        const H = window.PlayerHeight;
        if (!H || !Number.isFinite(height)) return null;
        this.playerEyeHeight = Math.round(H.clampEye(height) * 100) / 100;
        try { localStorage.setItem('vrclub.playerEyeHeight', String(this.playerEyeHeight)); } catch (_) { /* private mode */ }
        this._refreshVRQuickMenu();
        return this.playerEyeHeight;
    },

    /** Measure floor-to-headset eye height, not crown-to-floor stature. */
    startHeightMeasure() {
        if (!this.isInVRMode || !Number.isFinite(this._xrEyeHeight)) {
            this.showErrorMessage('Height can be measured in the headset.');
            return false;
        }
        const now = performance.now() / 1000;
        this._heightMeasure = { until: now + 3, samples: [] };
        this.showErrorMessage('Stand up straight and look ahead: measuring eye height for 3 seconds (not body height).');
        return true;
    },

    _finishHeightMeasure(measure, now) {
        const H = window.PlayerHeight;
        const recent = [];
        for (let i = 0; i < measure.samples.length; i += 2) {
            if (measure.samples[i + 1] >= now - 1) recent.push(measure.samples[i]);
        }
        const value = H.median(recent);
        if (value === null || value < H.MIN_EYE || value > H.MAX_EYE) {
            this.showErrorMessage('Could not measure your height. Try again, standing up straight.');
            return;
        }
        this.setPlayerEyeHeight(value);
        if (this._heightEstimator) this._heightEstimator.reset();
        this.showErrorMessage(`Eye height: ${value.toFixed(2)} m (not body height). If too low, reset your headset floor level and measure again.`);
    }
};
window.Mezzanine = Mezzanine;
