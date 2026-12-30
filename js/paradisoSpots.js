'use strict';
// Paradiso's floor spots: the par cans on the cross bars and side trusses that light the dance floor. Each has a
// beam, a pool on the floor and a lens, chased on the musical beat. All cans share three thin-instanced draws with
// per-can colour; no real lights are added.

(function () {
    const PATTERN_NAMES = Object.freeze(['CHECKERBOARD', 'WAVE TO STAGE', 'LEFT / RIGHT', 'DIAGONAL',
        'ORBIT', 'CONVERGE', 'SPARKLE', 'BREATHE']);
    const RATES = Object.freeze([1, 2, 4, 8]);

    const hash = (a, b) => {
        const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
        return x - Math.floor(x);
    };

    /**
     * Target brightness (0..1) of one can. `can` carries row (0 nearest the stage), col (0..5), sector (0..5 around
     * the floor centre), ring (0 inner .. 2 outer) and index; `step` counts chase steps, `beat` is continuous.
     * Unlit cans are fully off, so their beams cost no fill.
     */
    function level(pattern, can, step, beat) {
        switch (pattern) {
            case 0: return (can.row + can.col + step) % 2 === 0 ? 1 : 0;
            case 1: {
                // Rear row first, travelling toward the stage, with a short tail behind it.
                const row = 3 - (step % 4);
                return can.row === row ? 1 : can.row === (row + 1) % 4 ? 0.3 : 0;
            }
            case 2: return (can.col < 3 ? 0 : 1) === step % 2 ? 1 : 0;
            case 3: return (can.row + can.col + step) % 3 === 0 ? 1 : 0;
            case 4: {
                const behind = (step % 6 - can.sector + 6) % 6;
                return behind === 0 ? 1 : behind === 1 ? 0.4 : 0;
            }
            case 5: return can.ring === 2 - (step % 3) ? 1 : 0;
            case 6: return hash(can.index + 1, step) < 0.3 ? 1 : 0;
            default: return 0.3 + 0.7 * (0.5 - 0.5 * Math.cos(beat * Math.PI / 8 + can.row * 0.8));
        }
    }

    /** Beats between chase steps: never faster than 2.5 steps a second, and at most once per 4 beats in Safe Mode. */
    function interval(rate, bpm, safe) {
        const beats = RATES.includes(rate) ? rate : 2;
        const stride = Math.max(1, Math.ceil(0.4 * bpm / (60 * beats)));
        return safe ? Math.max(4, beats * stride) : beats * stride;
    }

    const COPY = ['x', 'y', 'z'];

    const ParadisoFloorSpots = {
        createParadisoParSpots() {
            const rig = window.ParadisoLayout.rigLayout();
            const floorCount = rig.parSpots.length;
            const cans = rig.parSpots.concat(rig.stagePars);
            const scene = this.scene, n = cans.length;
            const material = (name) => {
                const mat = new BABYLON.StandardMaterial(name, scene);
                mat.disableLighting = true;
                mat.diffuseColor = BABYLON.Color3.Black();
                mat.specularColor = BABYLON.Color3.Black();
                mat.emissiveColor = BABYLON.Color3.White();
                mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
                mat.disableDepthWrite = true;
                mat.backFaceCulling = false;
                mat.fogEnabled = false;
                return mat;
            };
            const fade = (mesh, alphaAt) => {
                const positions = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
                const colors = new Float32Array(positions.length / 3 * 4);
                for (let i = 0; i < positions.length / 3; i++) {
                    colors.set([1, 1, 1, alphaAt(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])], i * 4);
                }
                mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);
                mesh.hasVertexAlpha = true;
            };

            // Beam: a cone from the can (origin) along -Y, unit length, brightest at the source.
            const beam = BABYLON.MeshBuilder.CreateCylinder('paradisoFloorSpotBeams', {
                height: 1, diameterTop: 0.18, diameterBottom: 1.1, tessellation: 16, subdivisions: 3,
                cap: BABYLON.Mesh.NO_CAP
            }, scene);
            beam.bakeTransformIntoVertices(BABYLON.Matrix.Translation(0, -0.5, 0));
            fade(beam, (x, y) => 0.2 + 0.8 * Math.pow(1 + y, 2));

            // Pool: a soft disc on the floor, fading to nothing at its rim.
            const pool = BABYLON.MeshBuilder.CreateDisc('paradisoFloorSpotPools', { radius: 0.8, tessellation: 24 }, scene);
            fade(pool, (x, y) => Math.max(0, 1 - Math.hypot(x, y) / 0.8));
            pool.bakeTransformIntoVertices(BABYLON.Matrix.RotationX(Math.PI / 2));

            const lens = BABYLON.MeshBuilder.CreateDisc('paradisoFloorSpotLenses', { radius: 0.11, tessellation: 14 }, scene);
            fade(lens, () => 1);

            const parts = [[beam, material('paradisoFloorBeamMat')], [pool, material('paradisoFloorPoolMat')],
                [lens, material('paradisoFloorLensMat')]];
            // Soft, volumetric edges, as on the moving-head beams.
            const soft = new BABYLON.FresnelParameters();
            soft.leftColor = BABYLON.Color3.Black();
            soft.rightColor = BABYLON.Color3.White();
            soft.bias = 0;
            soft.power = 2;
            parts[0][1].emissiveFresnelParameters = soft;
            parts[0][1].backFaceCulling = true;   // one translucent layer per beam: half the fill cost on a headset
            const spots = { cans, meshes: [], matrices: [], colors: [] };
            for (const [mesh, mat] of parts) {
                const matrices = new Float32Array(16 * n), colors = new Float32Array(4 * n);
                mesh.material = mat;
                mesh.isPickable = false;
                mesh.alwaysSelectAsActiveMesh = true;
                mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
                mesh.thinInstanceSetBuffer('color', colors, 4, false);
                mesh.alphaIndex = 6;
                spots.meshes.push(mesh);
                spots.matrices.push(matrices);
                spots.colors.push(colors);
            }
            spots.levels = new Float32Array(n);
            // The lit floor cans of this frame, for the light on people and the smoke.
            spots.lit = {
                count: 0, origin: new Float32Array(4 * floorCount), direction: new Float32Array(4 * floorCount),
                color: new Float32Array(4 * floorCount), tint: new Array(floorCount), level: new Float32Array(floorCount)
            };
            spots.floorY = cans.map(can => (can.stage ? can.ty : window.ParadisoLayout.floorHeight(can.tx, can.tz)));
            spots.scratch = {
                down: new BABYLON.Vector3(0, -1, 0), back: new BABYLON.Vector3(0, 0, -1), dir: new BABYLON.Vector3(),
                position: new BABYLON.Vector3(), scale: new BABYLON.Vector3(), rotation: new BABYLON.Quaternion(),
                identity: BABYLON.Quaternion.Identity(), matrix: new BABYLON.Matrix()
            };
            this._paradisoParSpots = spots;
        },

        /** Per frame: step the chase on the beat and ease each can toward its target. Allocates nothing. */
        updateParadisoParSpots(dt, parColor, hallLevel) {
            const spots = this._paradisoParSpots;
            if (!spots) return;
            const safe = !!this.photosensitiveSafeMode;
            const bpm = this.vjDirector?.remoteDriven && this._spotRemoteBpm ? this._spotRemoteBpm : this.vjBPM || 120;
            const now = performance.now() / 1000;
            const beat = typeof this.spotRigBeat === 'function' ? this.spotRigBeat(now) : now * bpm / 60;
            const pattern = Number.isInteger(this.parPattern) ? this.parPattern : 0;
            const step = Math.floor(Math.max(0, beat) / interval(this.parRate, bpm, safe));
            const active = this.parSpotsActive !== false;
            // The stage pars are spots too: dark in laser scenes and whenever the spot rig is off.
            const stageOn = !this.lasersActive && !this.laserCanopyActive && (!!this.lightsActive || active);
            const trim = Number.isFinite(this.parBrightness) ? Math.min(safe ? 1 : 2, Math.max(0, this.parBrightness)) : 1;
            const master = Math.max(0, Math.min(1, Number.isFinite(this.masterIntensity) ? this.masterIntensity : 1));
            const blackout = this.vjDirector?.blackoutUntil > performance.now() || this.showDirector?._blackoutBeats > 0;
            const output = blackout ? 0 : master * trim * Math.max(0, hallLevel) * (safe ? 1 : 1 + 0.25 * (this.kickPulse || 0));
            const smoke = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive === false ? 0 : 1);
            const beamAlpha = 0.18 + 0.28 * Math.min(1.5, smoke);
            const attack = 1 - Math.exp(-dt / (safe ? 0.35 : 0.04));
            const release = 1 - Math.exp(-dt / (safe ? 0.7 : 0.2));
            const spotColor = this.currentSpotColor || parColor;
            const s = spots.scratch;
            const litCans = spots.lit;
            litCans.count = 0;
            const [beamM, poolM, lensM] = spots.matrices, [beamC, poolC, lensC] = spots.colors;

            for (let i = 0; i < spots.cans.length; i++) {
                const can = spots.cans[i];
                const target = can.stage ? (stageOn ? 1 : 0) : active ? level(pattern, can, step, beat) : 0;
                const current = spots.levels[i];
                const eased = current + (target - current) * (target > current ? attack : release);
                spots.levels[i] = eased;
                const lit = eased * output;
                // Two colours split by row, so a moving chase never flips colour over the whole floor.
                const color = can.row % 2 ? spotColor : parColor;

                // Slow eight-beat sway of the aim point, offset per can; the stage pars stay still.
                const tx = can.stage ? can.tx : can.tx + 0.45 * Math.sin(beat * Math.PI / 4 + can.col * 1.1);
                const tz = can.stage ? can.tz : can.tz + 0.35 * Math.cos(beat * Math.PI / 4 + can.row * 1.3);
                const floorY = spots.floorY[i] + 0.012;
                s.dir.set(tx - can.x, floorY - can.y, tz - can.z);
                const length = s.dir.length();
                s.dir.scaleInPlace(1 / length);

                BABYLON.Quaternion.FromUnitVectorsToRef(s.down, s.dir, s.rotation);
                s.scale.set(1, length, 1);
                for (let k = 0; k < 3; k++) s.position[COPY[k]] = can[COPY[k]] + s.dir[COPY[k]] * 0.16;
                if (lit < 0.03) s.scale.setAll(0);
                BABYLON.Matrix.ComposeToRef(s.scale, s.rotation, s.position, s.matrix);
                s.matrix.copyToArray(beamM, i * 16);

                s.scale.setAll(lit < 0.03 || can.stage ? 0 : 1);
                s.position.set(tx, floorY, tz);
                BABYLON.Matrix.ComposeToRef(s.scale, s.identity, s.position, s.matrix);
                s.matrix.copyToArray(poolM, i * 16);

                BABYLON.Quaternion.FromUnitVectorsToRef(s.back, s.dir, s.rotation);
                for (let k = 0; k < 3; k++) s.position[COPY[k]] = can[COPY[k]] + s.dir[COPY[k]] * 0.17;
                s.scale.setAll(1);
                BABYLON.Matrix.ComposeToRef(s.scale, s.rotation, s.position, s.matrix);
                s.matrix.copyToArray(lensM, i * 16);

                if (lit >= 0.03 && !can.stage) {
                    const k = litCans.count++, q = k * 4;
                    litCans.origin[q] = can.x; litCans.origin[q + 1] = can.y; litCans.origin[q + 2] = can.z;
                    litCans.direction[q] = s.dir.x; litCans.direction[q + 1] = s.dir.y; litCans.direction[q + 2] = s.dir.z;
                    litCans.direction[q + 3] = length;
                    litCans.color[q] = color.r * lit * 2.4; litCans.color[q + 1] = color.g * lit * 2.4;
                    litCans.color[q + 2] = color.b * lit * 2.4;
                    litCans.tint[k] = color;
                    litCans.level[k] = lit;
                }
                const o = i * 4;
                beamC[o] = poolC[o] = color.r; beamC[o + 1] = poolC[o + 1] = color.g; beamC[o + 2] = poolC[o + 2] = color.b;
                beamC[o + 3] = Math.min(1, lit * beamAlpha * (can.stage ? 0.4 : 1));
                poolC[o + 3] = Math.min(1, lit * 0.7);
                const glow = can.stage ? (lit >= 0.03 ? Math.min(1, 0.25 + lit) : 0)
                    : output > 0 ? Math.min(1, 0.12 * hallLevel + lit) : 0;
                lensC[o] = color.r; lensC[o + 1] = color.g; lensC[o + 2] = color.b; lensC[o + 3] = glow;
            }
            for (const mesh of spots.meshes) {
                mesh.thinInstanceBufferUpdated('matrix');
                mesh.thinInstanceBufferUpdated('color');
            }
        }
    };

    window.ParadisoSpots = Object.freeze({ PATTERN_NAMES, RATES, level, interval });
    window.ParadisoFloorSpots = ParadisoFloorSpots;
})();
