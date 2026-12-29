'use strict';
// Paradiso Amsterdam main hall: geometry, materials and venue setup, mixed into VRClub.prototype.
// All measurements come from window.PARADISO_VENUE (js/paradisoLayout.js).

(function () {
    const V3 = (x, y, z) => new BABYLON.Vector3(x, y, z);

    /** Indexed triangle mesh from vertex arrays; normals are computed. */
    function customMesh(scene, name, positions, indices, uvs, colors) {
        const mesh = new BABYLON.Mesh(name, scene);
        const data = new BABYLON.VertexData();
        data.positions = positions;
        data.indices = indices;
        if (uvs) data.uvs = uvs;
        if (colors) data.colors = colors;
        const normals = [];
        BABYLON.VertexData.ComputeNormals(positions, indices, normals);
        data.normals = normals;
        data.applyToMesh(mesh);
        if (colors) mesh.hasVertexAlpha = true;
        return mesh;
    }

    /** A grid surface: point(u, v) returns [x, y, z, texU, texV]. */
    function surface(scene, name, nu, nv, point) {
        const positions = [], uvs = [], indices = [];
        for (let j = 0; j <= nv; j++) {
            for (let i = 0; i <= nu; i++) {
                const [x, y, z, tu, tv] = point(i / nu, j / nv);
                positions.push(x, y, z);
                uvs.push(tu, tv);
            }
        }
        for (let j = 0; j < nv; j++) {
            for (let i = 0; i < nu; i++) {
                const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
                indices.push(a, c, b, b, c, d);
            }
        }
        return customMesh(scene, name, positions, indices, uvs);
    }

    function finishStatic(mesh, material, { collide = false, pickable = false } = {}) {
        mesh.material = material;
        mesh.isPickable = pickable;
        mesh.checkCollisions = collide;
        mesh.receiveShadows = false;
        mesh.freezeWorldMatrix();
        mesh.doNotSyncBoundingInfo = true;
        return mesh;
    }

    function merge(parts, name, material, options) {
        if (!parts.length) return null;
        const mesh = parts.length === 1 ? parts[0] : BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, false);
        if (!mesh) throw new Error(`Could not create ${name}.`);
        mesh.name = name;
        return finishStatic(mesh, material, options);
    }

    /** Matrices for thin instances of one module placed along a polyline at `spacing`. */
    function alongPolyline(points, y, spacing) {
        const out = [];
        for (let i = 0; i + 1 < points.length; i++) {
            const [ax, az] = points[i], [bx, bz] = points[i + 1];
            const length = Math.hypot(bx - ax, bz - az);
            const count = Math.max(1, Math.round(length / spacing));
            const yaw = Math.atan2(bx - ax, bz - az);
            for (let k = 0; k < count; k++) {
                const t = (k + 0.5) / count;
                out.push({ x: ax + (bx - ax) * t, y, z: az + (bz - az) * t, yaw, step: length / count });
            }
        }
        return out;
    }

    function thinInstances(mesh, placements, scaleZ = false) {
        const buffer = new Float32Array(placements.length * 16);
        const scale = V3(1, 1, 1), position = V3(0, 0, 0), rotation = BABYLON.Quaternion.Identity();
        const matrix = BABYLON.Matrix.Identity();
        placements.forEach((p, i) => {
            position.set(p.x, p.y, p.z);
            scale.z = scaleZ ? p.step : 1;
            BABYLON.Quaternion.RotationYawPitchRollToRef(p.yaw, 0, 0, rotation);
            BABYLON.Matrix.ComposeToRef(scale, rotation, position, matrix);
            matrix.copyToArray(buffer, i * 16);
        });
        mesh.thinInstanceSetBuffer('matrix', buffer, 16, true);
        mesh.thinInstanceRefreshBoundingInfo?.(false);
        mesh.freezeWorldMatrix();
        return mesh;
    }

    /** The open front edge of a balcony, from the stage end on the +x side round to the -x side. */
    function balconyEdge(balcony) {
        const rearZ = balcony.rearZ, x = balcony.edgeX;
        const points = [[x, balcony.startZ], [x, rearZ]];
        if (balcony.bulgeRadius > 0) {
            const r = balcony.bulgeRadius;
            points.push([r, rearZ]);
            for (let i = 1; i < 10; i++) {
                const a = (i / 10) * Math.PI;
                points.push([r * Math.cos(a), rearZ - r * Math.sin(a)]);
            }
            points.push([-r, rearZ]);
        }
        points.push([-x, rearZ], [-x, balcony.startZ]);
        return points;
    }

    const ParadisoVenue = {
        configureParadisoCamera() {
            if (!this.camera) return;
            const spawn = window.PARADISO_VENUE.spawn;
            this.camera.position.set(spawn.x, 1.65, spawn.z);
            this.camera.setTarget(V3(0, 4.4, window.PARADISO_VENUE.stage.frontZ - 2));
        },

        /** Keep only the hall's fixtures and hang them to the Paradiso rig and stage. */
        configureParadisoModelConfigs(configs) {
            const P = window.PARADISO_VENUE;
            const keys = ['bar_stool', 'dj_console', 'dj_monitor', 'pa_speaker_left', 'pa_speaker_right',
                'bass_bin_left', 'bass_bin_right'];
            const selected = Object.fromEntries(keys.filter(key => configs[key]).map(key => [key, {
                ...configs[key],
                placement: configs[key].placement ? { ...configs[key].placement } : undefined,
                rigging: configs[key].rigging ? { ...configs[key].rigging } : undefined
            }]));
            const deckY = P.stage.height + P.dj.tableHeight;
            if (selected.dj_console) {
                Object.assign(selected.dj_console.placement, { centerX: P.dj.x, centerZ: P.dj.tableZ - 0.1, bottomY: deckY });
            }
            if (selected.dj_monitor) {
                Object.assign(selected.dj_monitor.placement, { centerX: -0.78, centerZ: P.dj.tableZ + 0.14, bottomY: deckY });
            }
            for (const [key, x] of [['pa_speaker_left', -P.pa.x], ['pa_speaker_right', P.pa.x]]) {
                const speaker = selected[key];
                if (!speaker) continue;
                Object.assign(speaker.placement, { centerX: x, centerZ: P.pa.z, topY: P.pa.topY });
                speaker.rigging.anchorY = P.truss.y;
            }
            // Subs stand on the stage, inner faces 10.73 m apart as on the technical plan.
            for (const [key, x] of [['bass_bin_left', -P.pa.subX], ['bass_bin_right', P.pa.subX]]) {
                const bin = selected[key];
                if (!bin) continue;
                delete bin.hangFrom;
                delete bin.hangGap;
                bin.placement = { ...bin.placement, centerX: x, centerZ: P.pa.subZ, bottomY: P.stage.height };
            }
            if (selected.bar_stool) {
                const first = P.stools[0];
                Object.assign(selected.bar_stool.placement, { centerX: first.x, centerZ: first.z, bottomY: P.sideFloor.height });
                selected.bar_stool.rotation = V3(0, -Math.PI, 0);
            }
            return selected;
        },

        _paradisoMaterials() {
            if (this._paradisoMats) return this._paradisoMats;
            const factory = this.materialFactory;
            const textures = this.concreteTextures || {};
            const textured = (name, key, color, roughness, fallback) => {
                const material = factory.createPBRMaterial(name, {
                    baseColor: textures[key] ? color : fallback, metallic: textures[key] ? 1 : 0.02,
                    roughness: textures[key] ? 1 : roughness, mutable: true
                });
                if (textures[key]) this.textureLoader.applyTexturesToMaterial(material, textures[key]);
                material.doubleSided = true;
                return material;
            };
            const solid = (name, color, metallic, roughness, emissive) => factory.createPBRMaterial(name, {
                baseColor: color, metallic, roughness, emissiveColor: emissive || null, mutable: true
            });
            const painted = (name, width, height, paint, { alpha = false, uScale = 1, vScale = 1, roughness = 0.8 } = {}) => {
                const texture = this._paradisoCanvasTexture(`${name}Art`, width, height, paint);
                texture.hasAlpha = alpha;
                texture.uScale = uScale;
                texture.vScale = vScale;
                const material = solid(name, [1, 1, 1], 0, roughness);
                material.baseTexture = texture;
                material.doubleSided = true;
                if (alpha) {
                    material.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHATEST;
                    material.alphaCutOff = 0.45;
                }
                return material;
            };
            const Art = window.ParadisoArt;
            this._paradisoMats = {
                floor: textured('paradisoFloorMat', 'paradisoFloor', [0.78, 0.7, 0.62], 0.6, [0.2, 0.13, 0.08]),
                stage: textured('paradisoStageMat', 'paradisoStage', [0.34, 0.3, 0.27], 0.55, [0.05, 0.04, 0.035]),
                deck: textured('paradisoDeckMat', 'paradisoStage', [0.62, 0.5, 0.4], 0.6, [0.12, 0.08, 0.05]),
                plaster: textured('paradisoPlasterMat', 'paradisoPlaster', [0.92, 0.86, 0.74], 0.85, [0.7, 0.66, 0.57]),
                trim: solid('paradisoTrimMat', [0.64, 0.57, 0.45], 0.05, 0.7),
                rail: solid('paradisoRailMat', [0.82, 0.76, 0.62], 0.1, 0.5),
                iron: solid('paradisoIronMat', [0.12, 0.1, 0.085], 0.55, 0.42),
                rib: solid('paradisoRibMat', [0.13, 0.09, 0.06], 0.1, 0.6),
                gear: solid('paradisoGearMat', [0.025, 0.025, 0.028], 0.35, 0.5),
                metal: solid('paradisoMetalMat', [0.42, 0.43, 0.45], 0.9, 0.35),
                vault: painted('paradisoVaultMat', 512, 512, ctx => Art.paintVaultBoards(ctx, 512, 7), { roughness: 0.75 }),
                frieze: painted('paradisoFriezeMat', 256, 256, ctx => Art.paintFriezePanel(ctx, 256)),
                wainscot: painted('paradisoWainscotMat', 512, 1024, ctx => Art.paintWainscot(ctx, 512, 1024)),
                drape: painted('paradisoDrapeMat', 1024, 512, ctx => Art.paintDrape(ctx, 1024, 512), { roughness: 0.96 }),
                spandrel: painted('paradisoSpandrelMat', 512, 256, ctx => Art.paintSpandrel(ctx, 512, 256), { alpha: true }),
                valance: painted('paradisoValanceMat', 256, 64, ctx => Art.paintValance(ctx, 256, 64), { alpha: true })
            };
            this._paradisoMats.trim.doubleSided = true;
            return this._paradisoMats;
        },

        _paradisoCanvasTexture(name, width, height, paint) {
            const texture = new BABYLON.DynamicTexture(name, { width, height }, this.scene, true);
            paint(texture.getContext());
            texture.update();
            texture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
            texture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            return texture;
        },

        createParadisoFloor() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout;
            const mats = this._paradisoMaterials();
            // Lower dance floor, following the apse under the rear stage.
            const floor = BABYLON.MeshBuilder.CreateGround('paradisoFloor', {
                width: P.hall.halfWidth * 2, height: P.hall.rearZ - P.apse.centreZ + P.apse.radius, subdivisions: 4
            }, this.scene);
            floor.position.z = (P.hall.rearZ + L.apseWallZ(0)) / 2;
            floor.bakeCurrentTransformIntoVertices();
            this._applyWorldUVs(floor, 2, { u: 1, v: 1 });
            finishStatic(floor, mats.floor, { collide: true, pickable: true });
            this.floorMesh = floor;
        },

        createParadisoVenue() {
            // No LED wall in this hall; the show cues still expect its properties to exist.
            this.ledPanels = [];
            this.ledPattern = 0;
            this.ledWallActive = false;
            const P = window.PARADISO_VENUE;
            this._paradisoState = { washes: [], glass: [], bulbs: [], shafts: [] };
            this._createParadisoShell();
            this._createParadisoRaisedFloors();
            this._createParadisoVault();
            this._createParadisoColumns();
            for (const balcony of P.balconies) this._createParadisoBalcony(balcony);
            this._createParadisoApse();
            this._createParadisoSideWindows();
            this._createParadisoStage();
            this._createParadisoRig();
            this._createParadisoBar();
            this._createParadisoFurniture();
            this._createParadisoStairs();
            this._createParadisoCollision();
            this._createParadisoAtmosphere();

            if (this.scene?.onBeforeRenderObservable && !this._walkSurfaceObserver) {
                this._walkLevel = this._walkLevel || 0;
                this._walkSurfaceObserver = this.scene.onBeforeRenderObservable.add(() => this._updateWalkSurface());
            }
            const rig = window.ParadisoLayout.rigLayout();
            this.paradisoRig = rig;
            // Raised surfaces the moving-head pools land on: stage, rear stage and both galleries.
            const stageTop = P.stage, hallHalf = P.hall.halfWidth;
            this.opticalSlabs = [
                { x0: -stageTop.wingHalfWidth, x1: stageTop.wingHalfWidth, z0: stageTop.rearZ, z1: stageTop.frontZ, top: stageTop.height },
                { x0: -P.apse.halfChord, x1: P.apse.halfChord, z0: window.ParadisoLayout.apseWallZ(0), z1: stageTop.rearZ,
                    top: stageTop.rearHeight },
                ...P.balconies.flatMap(b => [
                    { x0: b.edgeX, x1: hallHalf, z0: b.startZ, z1: b.rearZ, top: b.y },
                    { x0: -hallHalf, x1: -b.edgeX, z0: b.startZ, z1: b.rearZ, top: b.y },
                    { x0: -hallHalf, x1: hallHalf, z0: b.rearZ, z1: P.hall.rearZ, top: b.y }
                ])
            ];
            this.horizontalTrusses = [];
            this.sideTrusses = {};
            this.createLasers();
            this.createLaserSheet();
            this.createTrussMountedLights();
            this.createLights();
            this.createHyperrealisticSmoke();
            this.createMirrorBall();
            this.createDJMonitors();
            this._createParadisoFillLight();
            this._createParadisoStageLight();
            this._createParadisoAudience();
            this.createGuestExperience?.();
            this.createSessionExperience?.();
            this._createParadisoSeats();
            this.configureParadisoCamera();
        },

        _createParadisoShell() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout, mats = this._paradisoMaterials();
            const walls = [], trims = [];
            const box = (list, name, w, h, d, x, y, z) => {
                const mesh = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                list.push(mesh);
                return mesh;
            };
            const { halfWidth, rearZ, porchHalfWidth, porchZ } = P.hall;
            const farZ = L.apseWallZ(P.apse.halfChord);
            const top = P.vault.aisleCeilingY;
            for (const side of [-1, 1]) {
                box(walls, 'pWall', 0.4, top, rearZ - farZ + 0.4, side * (halfWidth + 0.2), top / 2, (rearZ + farZ) / 2);
                // Flat shoulders beside the apse.
                const width = halfWidth - P.apse.halfChord;
                box(walls, 'pShoulder', width, top, 0.3, side * (P.apse.halfChord + width / 2), top / 2, farZ - 0.15);
                const back = halfWidth - porchHalfWidth;
                if (side < 0) {
                    box(walls, 'pRear', back, top, 0.4, side * (porchHalfWidth + back / 2), top / 2, rearZ + 0.2);
                } else {
                    // The left side of the rear wall opens onto the gallery stair at every level.
                    const s = P.stairs, rise = L.STAIR_LEVELS;
                    const panel = (x0, x1, y0, y1) =>
                        box(walls, 'pRear', x1 - x0, y1 - y0, 0.4, (x0 + x1) / 2, (y0 + y1) / 2, rearZ + 0.2);
                    panel(porchHalfWidth, s.doorX0, 0, top);
                    panel(s.doorX1, halfWidth, 0, top);
                    let from = 0;
                    for (const level of [rise.ground, rise.first, rise.second]) {
                        panel(s.doorX0, s.doorX1, from, level);
                        from = level + s.doorHeight;
                        for (const x of [s.doorX0 - 0.05, s.doorX1 + 0.05]) {
                            box(trims, 'pStairDoorFrame', 0.1, s.doorHeight, 0.06, x, level + s.doorHeight / 2, rearZ - 0.02);
                        }
                        box(trims, 'pStairDoorFrame', s.doorX1 - s.doorX0 + 0.2, 0.12, 0.06,
                            (s.doorX0 + s.doorX1) / 2, level + s.doorHeight + 0.06, rearZ - 0.02);
                    }
                    panel(s.doorX0, s.doorX1, from, top);
                }
                box(walls, 'pPorchSide', 0.2, 3.9, rearZ - porchZ, side * (porchHalfWidth + 0.1), 1.95, (rearZ + porchZ) / 2);
                // Plinth and dado mouldings along the side walls, skirting the raised floor.
                box(trims, 'pDado', 0.06, 0.12, rearZ - farZ, side * (halfWidth - 0.02), 1.5, (rearZ + farZ) / 2);
                for (const y of [P.balconies[0].soffitY - 0.05, top - 0.12]) {
                    box(trims, 'pCornice', 0.14, 0.16, rearZ - farZ, side * (halfWidth - 0.05), y, (rearZ + farZ) / 2);
                }
            }
            // Upper part of the rear wall over the porch and entrance doors.
            box(walls, 'pRearHead', porchHalfWidth * 2, top - 3.3, 0.4, 0, (top + 3.3) / 2, rearZ + 0.2);
            box(walls, 'pPorchHead', porchHalfWidth * 2, 0.6, 0.2, 0, 3.0, porchZ + 0.1);
            // Three double doors: the main entrance, closed during the night.
            const doors = [];
            for (const [x, width] of [[-2.1, 0.95], [0, 1.9], [2.1, 0.95]]) {
                for (const leaf of width > 1 ? [-0.5, 0.5] : [0]) {
                    box(doors, 'pDoor', width > 1 ? width / 2 - 0.03 : width, 2.7, 0.08, x + leaf * width / 2, 1.35, porchZ + 0.05);
                    box(doors, 'pDoorPanel', width > 1 ? width / 2 - 0.25 : width - 0.25, 1.1, 0.04, x + leaf * width / 2, 1.8, porchZ);
                }
                box(trims, 'pDoorFrame', width + 0.16, 0.14, 0.14, x, 2.77, porchZ);
            }
            // Side emergency exits (1.65 m wide, 2.15 m high) where the lower floor reaches the walls.
            for (const side of [-1, 1]) {
                box(doors, 'pExit', 0.08, 2.15, 1.65, side * (halfWidth - 0.04), 1.075, 3.0);
                box(trims, 'pExitFrame', 0.12, 0.16, 1.85, side * (halfWidth - 0.05), 2.23, 3.0);
            }
            merge(walls, 'paradisoWalls', mats.plaster, { collide: true });
            merge(trims, 'paradisoTrim', mats.trim);
            merge(doors, 'paradisoDoors', this._barWoodMaterial());
            this._applyWorldUVs(this.scene.getMeshByName('paradisoWalls'), 2.4, { u: 1, v: 1 });

            const exit = this.materialFactory.createStandardMaterial('paradisoExitSignMat', {
                emissiveColor: [0.05, 0.75, 0.3], disableLighting: true
            });
            const signs = [];
            for (const side of [-1, 1]) box(signs, 'pExitSign', 0.02, 0.14, 0.42, side * (halfWidth - 0.09), 2.45, 3.0);
            box(signs, 'pEntranceSign', 0.5, 0.14, 0.02, 0, 3.0, porchZ - 0.02);
            merge(signs, 'paradisoExitSigns', exit);
        },

        _createParadisoRaisedFloors() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout, mats = this._paradisoMaterials();
            const tops = [], risers = [];
            // Sample the plan's rounded two-step outline on a fine grid; each cell is one flat top plus its risers.
            const cell = 0.1;
            const nx = Math.round(P.hall.halfWidth * 2 / cell), nz = Math.round((P.hall.rearZ - P.stage.frontZ) / cell);
            const heightAt = (i, j) => {
                if (i < 0 || j < 0 || i >= nx || j >= nz) return null;
                const x = -P.hall.halfWidth + (i + 0.5) * cell;
                const z = P.stage.frontZ + (j + 0.5) * cell;
                return Math.abs(x) < P.hall.porchHalfWidth && z > P.hall.porchZ ? null : L.floorHeight(x, z);
            };
            const positions = [], indices = [], uvs = [];
            const quad = (list, a, b, c, d, uva, uvb, uvc, uvd) => {
                const base = list.positions.length / 3;
                list.positions.push(...a, ...b, ...c, ...d);
                list.uvs.push(...uva, ...uvb, ...uvc, ...uvd);
                list.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            };
            const topData = { positions, indices, uvs };
            const riserData = { positions: [], indices: [], uvs: [] };
            for (let j = 0; j < nz; j++) {
                // Merge runs of equal height into one quad per row.
                let start = 0;
                for (let i = 1; i <= nx; i++) {
                    const h = heightAt(start, j);
                    if (i < nx && heightAt(i, j) === h) continue;
                    if (h > 0) {
                        const x0 = -P.hall.halfWidth + start * cell, x1 = -P.hall.halfWidth + i * cell;
                        const z0 = P.stage.frontZ + j * cell, z1 = z0 + cell;
                        quad(topData, [x0, h, z0], [x0, h, z1], [x1, h, z1], [x1, h, z0],
                            [x0 / 2, z0 / 2], [x0 / 2, z1 / 2], [x1 / 2, z1 / 2], [x1 / 2, z0 / 2]);
                    }
                    start = i;
                }
                for (let i = 0; i < nx; i++) {
                    const h = heightAt(i, j) || 0;
                    if (!h) continue;
                    const x0 = -P.hall.halfWidth + i * cell, x1 = x0 + cell;
                    const z0 = P.stage.frontZ + j * cell, z1 = z0 + cell;
                    const edge = (ni, nj, ax, az, bx, bz) => {
                        const low = heightAt(ni, nj);
                        if (low === null || low >= h) return;
                        quad(riserData, [ax, low, az], [ax, h, az], [bx, h, bz], [bx, low, bz],
                            [0, low], [0, h], [cell / 2, h], [cell / 2, low]);
                    };
                    edge(i - 1, j, x0, z0, x0, z1);
                    edge(i + 1, j, x1, z1, x1, z0);
                    edge(i, j - 1, x1, z0, x0, z0);
                    edge(i, j + 1, x0, z1, x1, z1);
                }
            }
            tops.push(customMesh(this.scene, 'pRaisedTop', topData.positions, topData.indices, topData.uvs));
            risers.push(customMesh(this.scene, 'pRaisedRiser', riserData.positions, riserData.indices, riserData.uvs));
            const top = merge(tops, 'paradisoRaisedFloor', mats.floor, { pickable: true });
            top.collisionGroup = 2;
            this._paradisoRaisedFloor = top;
            merge(risers, 'paradisoRaisedSteps', mats.deck);
            // Brass nosings catch the light on each step.
            const nosing = [];
            const positionsOfRiser = riserData.positions;
            for (let v = 0; v + 11 < positionsOfRiser.length; v += 12) {
                const [ax, , az] = positionsOfRiser.slice(v, v + 3);
                const [bx, by, bz] = positionsOfRiser.slice(v + 6, v + 9);
                const length = Math.hypot(bx - ax, bz - az);
                const mesh = BABYLON.MeshBuilder.CreateBox('pNosing', { width: 0.025, height: 0.015, depth: length + 0.005 }, this.scene);
                mesh.position.set((ax + bx) / 2, by + 0.005, (az + bz) / 2);
                mesh.rotation.y = Math.atan2(bx - ax, bz - az);
                nosing.push(mesh);
            }
            merge(nosing, 'paradisoNosings', this.materialFactory.createPBRMaterial('paradisoBrassMat', {
                baseColor: [0.75, 0.58, 0.28], metallic: 0.95, roughness: 0.3, mutable: true
            }));
        },

        _createParadisoVault() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout, mats = this._paradisoMaterials();
            const half = P.vault.halfSpan, spring = P.vault.springY;
            const junctionZ = L.apseWallZ(half);
            const rearZ = P.hall.rearZ;
            const vault = surface(this.scene, 'pVaultBarrel', 24, 12, (u, v) => {
                const x = -half + u * half * 2;
                const z = junctionZ + v * (rearZ - junctionZ);
                return [x, L.ceilingY(x), z, u * 3, z / 4];
            });
            // Ribbed half dome closing the vault over the apse.
            const dome = surface(this.scene, 'pVaultDome', 24, 10, (u, v) => {
                const x = -half + u * half * 2;
                const wall = L.apseWallZ(x), blend = v * Math.PI / 2;
                const rise = Math.max(0, L.ceilingY(x) - spring);
                return [x, spring + rise * Math.sin(blend), wall + (junctionZ - wall) * (1 - Math.cos(blend)), u * 3, v];
            });
            merge([vault, dome], 'paradisoVault', mats.vault);

            const ribs = [];
            const tube = (path, radius) => ribs.push(BABYLON.MeshBuilder.CreateTube('pRib', {
                path, radius, tessellation: 6, cap: BABYLON.Mesh.CAP_ALL
            }, this.scene));
            const arcAt = z => Array.from({ length: 17 }, (_, i) => {
                const x = -half + (i / 16) * half * 2;
                return V3(x, L.ceilingY(x) - 0.08, z);
            });
            const bays = [junctionZ, ...P.columns.z, rearZ - 0.05];
            for (const z of bays) tube(arcAt(z), 0.09);
            for (let i = 0; i < bays.length - 1; i++) tube(arcAt((bays[i] + bays[i + 1]) / 2), 0.045);
            for (const fraction of [-0.66, -0.33, 0, 0.33, 0.66]) {
                const x = fraction * half;
                tube([V3(x, L.ceilingY(x) - 0.07, junctionZ), V3(x, L.ceilingY(x) - 0.07, rearZ)], 0.055);
            }
            for (let k = -3; k <= 3; k++) {
                const x = (k / 3) * half * 0.98;
                const path = Array.from({ length: 9 }, (_, i) => {
                    const blend = (i / 8) * Math.PI / 2;
                    const wall = L.apseWallZ(x), rise = L.ceilingY(x) - spring;
                    return V3(x * (1 - 0.0 * i), spring + rise * Math.sin(blend) - 0.06,
                        wall + (junctionZ - wall) * (1 - Math.cos(blend)) + 0.04);
                });
                tube(path, 0.05);
            }
            merge(ribs, 'paradisoVaultRibs', mats.rib);

            // Iron tie rods across the springing, and the flat aisle ceilings.
            const rods = [];
            for (const z of P.columns.z) {
                const rod = BABYLON.MeshBuilder.CreateCylinder('pTie', { diameter: 0.035, height: half * 2, tessellation: 6 }, this.scene);
                rod.rotation.z = Math.PI / 2;
                rod.position.set(0, spring + 0.05, z);
                rods.push(rod);
            }
            merge(rods, 'paradisoTieRods', mats.iron);
            const aisle = [];
            const width = P.hall.halfWidth - half;
            for (const side of [-1, 1]) {
                const mesh = BABYLON.MeshBuilder.CreateBox('pAisleCeiling', {
                    width, height: 0.1, depth: rearZ - junctionZ
                }, this.scene);
                mesh.position.set(side * (half + width / 2), P.vault.aisleCeilingY + 0.05, (rearZ + junctionZ) / 2);
                aisle.push(mesh);
            }
            merge(aisle, 'paradisoAisleCeiling', mats.vault);

            const cornice = [];
            for (const side of [-1, 1]) {
                const beam = BABYLON.MeshBuilder.CreateBox('pSpringBeam', { width: 0.22, height: 0.34, depth: rearZ - junctionZ }, this.scene);
                beam.position.set(side * half, spring - 0.05, (rearZ + junctionZ) / 2);
                cornice.push(beam);
                for (let z = junctionZ + 0.15; z < rearZ; z += 0.3) {
                    const tooth = BABYLON.MeshBuilder.CreateBox('pDentil', { width: 0.1, height: 0.11, depth: 0.14 }, this.scene);
                    tooth.position.set(side * (half - 0.13), spring - 0.27, z);
                    cornice.push(tooth);
                }
            }
            merge(cornice, 'paradisoCornices', mats.trim);
        },

        _createParadisoColumns() {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const parts = [];
            const spring = P.vault.springY;
            const [first, second] = P.balconies;
            const cylinder = (x, y0, y1, bottom, top = bottom, tessellation = 12) => {
                const mesh = BABYLON.MeshBuilder.CreateCylinder('pColumn', {
                    diameterBottom: bottom, diameterTop: top, height: y1 - y0, tessellation
                }, this.scene);
                mesh.position.set(x, (y0 + y1) / 2, 0);
                return mesh;
            };
            const column = (x, z, topY) => {
                const base = window.ParadisoLayout.floorHeight(x, z);
                const d = P.columns.diameter;
                const pieces = [
                    cylinder(x, base, base + 0.12, 0.42), cylinder(x, base + 0.12, base + 0.45, 0.3, 0.22),
                    cylinder(x, base + 0.45, topY, d, d * 0.86),
                    cylinder(x, base + 1.15, base + 1.2, d * 1.35),
                    cylinder(x, first.soffitY - 0.34, first.soffitY, d * 1.05, d * 2.1),
                    cylinder(x, first.y, first.y + 0.22, 0.3), cylinder(x, second.soffitY - 0.3, second.soffitY, d, d * 1.9)
                ];
                if (topY > second.y + 1) {
                    pieces.push(cylinder(x, second.y, second.y + 0.18, 0.26), cylinder(x, topY - 0.4, topY, d, d * 2.2));
                }
                for (const piece of pieces) { piece.position.z = z; parts.push(piece); }
            };
            for (const side of [-1, 1]) {
                for (const z of P.columns.z) column(side * P.columns.x, z, spring - 0.2);
                column(side * P.columns.rearX, P.columns.rearZ, second.y + 0.05);
            }
            merge(parts, 'paradisoColumns', mats.iron);

            // Openwork iron arches between the column heads, and across the aisles to the walls.
            const arches = [];
            const arch = (x0, z0, x1, z1, y0, y1) => {
                const mesh = customMesh(this.scene, 'pArch',
                    [x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0], [0, 1, 2, 0, 2, 3],
                    [0, 0, 1, 0, 1, 1, 0, 1]);
                arches.push(mesh);
            };
            const junction = window.ParadisoLayout.apseWallZ(P.vault.halfSpan);
            const stops = [junction, ...P.columns.z, P.hall.rearZ];
            for (const side of [-1, 1]) {
                const x = side * P.columns.x;
                for (let i = 0; i < stops.length - 1; i++) arch(x, stops[i], x, stops[i + 1], spring - 1.9, spring - 0.2);
                for (const z of P.columns.z) arch(x, z, side * P.hall.halfWidth, z, spring - 1.9, spring - 0.2);
            }
            merge(arches, 'paradisoArcade', mats.spandrel);
        },

        _createParadisoBalcony(balcony) {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const level = balcony.level;
            const { halfWidth, rearZ } = P.hall;
            const tops = [], soffits = [], structure = [], fascia = [], valance = [];
            const slab = (x0, x1, z0, z1) => {
                const top = BABYLON.MeshBuilder.CreateGround('pDeckTop', { width: x1 - x0, height: z1 - z0 }, this.scene);
                top.position.set((x0 + x1) / 2, balcony.y, (z0 + z1) / 2);
                tops.push(top);
                const soffit = BABYLON.MeshBuilder.CreateBox('pSoffit', {
                    width: x1 - x0, height: balcony.y - balcony.soffitY - 0.02, depth: z1 - z0
                }, this.scene);
                soffit.position.set((x0 + x1) / 2, (balcony.y + balcony.soffitY) / 2 - 0.02, (z0 + z1) / 2);
                soffits.push(soffit);
                for (let z = z0 + 0.4; z < z1; z += 1.2) {
                    const joist = BABYLON.MeshBuilder.CreateBox('pJoist', { width: x1 - x0, height: 0.14, depth: 0.1 }, this.scene);
                    joist.position.set((x0 + x1) / 2, balcony.soffitY - 0.05, z);
                    structure.push(joist);
                }
            };
            slab(balcony.edgeX, halfWidth, balcony.startZ, balcony.rearZ);
            slab(-halfWidth, -balcony.edgeX, balcony.startZ, balcony.rearZ);
            slab(-halfWidth, halfWidth, balcony.rearZ, rearZ);
            if (balcony.bulgeRadius > 0) {
                const r = balcony.bulgeRadius;
                const positions = [0, balcony.y, balcony.rearZ], indices = [];
                for (let i = 0; i <= 12; i++) {
                    const a = (i / 12) * Math.PI;
                    positions.push(r * Math.cos(a), balcony.y, balcony.rearZ - r * Math.sin(a));
                    if (i) indices.push(0, i + 1, i);
                }
                const uvs = [];
                for (let v = 0; v < positions.length; v += 3) uvs.push(positions[v], positions[v + 2]);
                tops.push(customMesh(this.scene, 'pBulgeTop', positions, indices, uvs));
                const lower = positions.map((value, i) => (i % 3 === 1 ? balcony.soffitY : value));
                soffits.push(customMesh(this.scene, 'pBulgeSoffit', lower, indices, uvs));
            }
            const deck = merge(tops, `paradisoDeck${level}`, mats.deck, { pickable: true });
            this._applyWorldUVs(deck, 1.6, { u: 1, v: 1 });
            deck.collisionGroup = 2;
            (this._paradisoDecks || (this._paradisoDecks = [])).push(deck);
            const soffit = merge(soffits, `paradisoSoffit${level}`, mats.trim, { collide: true });
            soffit.collisionGroup = 2;

            // Brackets reaching from each column under the gallery front.
            for (const side of [-1, 1]) {
                for (const z of P.columns.z) {
                    const reach = P.columns.x - balcony.edgeX;
                    const brace = BABYLON.MeshBuilder.CreateBox('pBrace', {
                        width: Math.max(0.5, Math.abs(reach) * 1.3), height: 0.07, depth: 0.07
                    }, this.scene);
                    brace.position.set(side * (P.columns.x - reach / 2), balcony.soffitY - 0.3, z);
                    brace.rotation.z = -side * Math.sign(reach || 1) * 0.5;
                    structure.push(brace);
                }
            }
            merge(structure, `paradisoJoists${level}`, mats.rib);

            const path = balconyEdge(balcony);
            const segments = alongPolyline(path, 0, 20);
            for (const segment of segments) {
                const face = BABYLON.MeshBuilder.CreateBox('pFascia', {
                    width: 0.09, height: balcony.y - balcony.soffitY + 0.08, depth: segment.step + 0.02
                }, this.scene);
                face.position.set(segment.x, (balcony.y + balcony.soffitY) / 2, segment.z);
                face.rotation.y = segment.yaw;
                fascia.push(face);
                for (const [y, h] of [[balcony.y + 0.02, 0.07], [balcony.soffitY + 0.02, 0.05]]) {
                    const moulding = BABYLON.MeshBuilder.CreateBox('pMoulding', { width: 0.15, height: h, depth: segment.step + 0.04 }, this.scene);
                    moulding.position.set(segment.x, y, segment.z);
                    moulding.rotation.y = segment.yaw;
                    fascia.push(moulding);
                }
                const half = segment.step / 2;
                const dx = Math.sin(segment.yaw) * half, dz = Math.cos(segment.yaw) * half;
                const top = balcony.soffitY, low = balcony.soffitY - 0.22, repeat = segment.step / 1.2;
                valance.push(customMesh(this.scene, 'pValance',
                    [segment.x - dx, low, segment.z - dz, segment.x + dx, low, segment.z + dz,
                        segment.x + dx, top, segment.z + dz, segment.x - dx, top, segment.z - dz],
                    [0, 1, 2, 0, 2, 3], [0, 0, repeat, 0, repeat, 1, 0, 1]));
            }
            // End caps closing each side gallery at the stage end.
            for (const side of [-1, 1]) {
                const length = halfWidth - balcony.edgeX;
                const cap = BABYLON.MeshBuilder.CreateBox('pEndCap', { width: length, height: balcony.y - balcony.soffitY + 0.08, depth: 0.09 }, this.scene);
                cap.position.set(side * (balcony.edgeX + length / 2), (balcony.y + balcony.soffitY) / 2, balcony.startZ);
                fascia.push(cap);
            }
            merge(fascia, `paradisoFascia${level}`, mats.rail);
            merge(valance, `paradisoValance${level}`, mats.valance);

            const railPath = [[balcony.edgeX + 0.02, halfWidth], ...path, [-halfWidth, balcony.startZ]];
            railPath[0] = [halfWidth, balcony.startZ];
            this._createParadisoBalustrade(balcony, railPath);

            // Warm bulbs beading the gallery front, as in the hall.
            const bulb = BABYLON.MeshBuilder.CreateSphere(`paradisoBulbs${level}`, { diameter: 0.055, segments: 4 }, this.scene);
            bulb.material = this._paradisoBulbMaterial();
            bulb.isPickable = false;
            const offset = 0.085;
            const bulbs = alongPolyline(path, balcony.y - 0.12, 0.36).map(p => {
                // Offset each bulb toward the hall (left of the path direction).
                const nx = -Math.cos(p.yaw), nz = Math.sin(p.yaw);
                const sign = (p.x * nx + (p.z - 1) * nz) > 0 ? -1 : 1;
                return { ...p, x: p.x + nx * offset * sign, z: p.z + nz * offset * sign };
            });
            thinInstances(bulb, bulbs);
            this._paradisoState.bulbs.push(bulb);
        },

        _paradisoBulbMaterial() {
            if (!this._paradisoBulbMat) {
                this._paradisoBulbMat = this.materialFactory.createStandardMaterial('paradisoBulbMat', {
                    mutable: true, emissiveColor: [1, 0.72, 0.38], disableLighting: true
                });
            }
            return this._paradisoBulbMat;
        },

        /** Arcaded balustrade: thin-instanced baluster-and-arch modules under a continuous handrail. */
        _createParadisoBalustrade(balcony, path) {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const height = P.railHeight, spacing = 0.24;
            const post = BABYLON.MeshBuilder.CreateCylinder('pBaluster', { diameter: 0.04, height: height - 0.2, tessellation: 6 }, this.scene);
            post.position.set(0, (height - 0.2) / 2 + 0.08, -spacing / 2);
            const arch = [];
            for (let i = 0; i <= 8; i++) {
                const a = (i / 8) * Math.PI;
                arch.push(V3(0, height - 0.16 + Math.sin(a) * 0.09, -Math.cos(a) * spacing / 2));
            }
            const arc = BABYLON.MeshBuilder.CreateTube('pBalusterArch', { path: arch, radius: 0.018, tessellation: 5 }, this.scene);
            const module = BABYLON.Mesh.MergeMeshes([post, arc], true, true, undefined, false, false);
            module.name = `paradisoBalusters${balcony.level}`;
            module.material = mats.rail;
            module.isPickable = false;
            const placements = alongPolyline(path, balcony.y, spacing).map(p => ({ ...p }));
            thinInstances(module, placements);

            const rails = [];
            for (const segment of alongPolyline(path, 0, 20)) {
                for (const [y, w, h] of [[balcony.y + height, 0.11, 0.07], [balcony.y + 0.08, 0.08, 0.09]]) {
                    const rail = BABYLON.MeshBuilder.CreateBox('pRail', { width: w, height: h, depth: segment.step + 0.04 }, this.scene);
                    rail.position.set(segment.x, y, segment.z);
                    rail.rotation.y = segment.yaw;
                    rails.push(rail);
                }
            }
            for (const [x, z] of path) {
                const newel = BABYLON.MeshBuilder.CreateBox('pNewel', { width: 0.11, height: height + 0.1, depth: 0.11 }, this.scene);
                newel.position.set(x, balcony.y + (height + 0.1) / 2, z);
                rails.push(newel);
            }
            merge(rails, `paradisoHandrail${balcony.level}`, mats.rail);
            (this._paradisoRailPaths || (this._paradisoRailPaths = [])).push({ y: balcony.y, path });
        },

        _createParadisoApse() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout, mats = this._paradisoMaterials();
            const half = P.apse.halfChord, spring = P.vault.springY;
            const band = (name, y0, y1, inset, tileWidth, tileHeight, material) => {
                const mesh = surface(this.scene, name, 40, 1, (u, v) => {
                    const x = -half + u * half * 2;
                    const y = y0 + v * (y1 - y0);
                    return [x, y, L.apseWallZ(x) + inset, (x + half) / tileWidth, (y - y0) / tileHeight];
                });
                return finishStatic(mesh, material);
            };
            band('paradisoApseWall', 0, spring, 0, 2.4, 2.4, mats.plaster);
            band('paradisoWainscot', 0, P.frieze.y0 - 0.1, 0.03, 2.4, P.frieze.y0 - 0.1, mats.wainscot);
            band('paradisoFrieze', P.frieze.y0, P.frieze.y1, 0.05, 1.0, 1.0, mats.frieze);

            const trim = [];
            const onWall = (x, y, depth, w, h, extra = 0) => {
                const mesh = BABYLON.MeshBuilder.CreateBox('pApseTrim', { width: w, height: h, depth }, this.scene);
                const z = L.apseWallZ(x);
                mesh.position.set(x, y, z + depth / 2 + extra);
                mesh.rotation.y = Math.atan2(-x, P.apse.centreZ - z);
                trim.push(mesh);
                return mesh;
            };
            const curve = (y, radius, depth) => {
                const path = Array.from({ length: 41 }, (_, i) => {
                    const x = -half + (i / 40) * half * 2;
                    return V3(x, y, L.apseWallZ(x) + depth);
                });
                trim.push(BABYLON.MeshBuilder.CreateTube('pApseMoulding', { path, radius, tessellation: 6 }, this.scene));
            };
            curve(P.frieze.y0 - 0.06, 0.07, 0.06);
            curve(P.frieze.y1 + 0.06, 0.09, 0.08);
            curve(spring - 0.32, 0.1, 0.09);
            curve(spring - 0.04, 0.14, 0.12);
            // Paired colonnettes with an ornament panel frame the window bays.
            for (const x of [-6.45, -2.25, 2.25, 6.45]) {
                for (const offset of [-0.22, 0.22]) {
                    const px = x + offset;
                    const z = L.apseWallZ(px) + 0.12;
                    const shaft = BABYLON.MeshBuilder.CreateCylinder('pColonnette', {
                        diameter: 0.12, height: spring - 0.4 - P.frieze.y1, tessellation: 10
                    }, this.scene);
                    shaft.position.set(px, (spring - 0.4 + P.frieze.y1) / 2, z);
                    trim.push(shaft);
                    for (const y of [P.frieze.y1 + 0.14, spring - 0.46, 8.6]) {
                        const ring = BABYLON.MeshBuilder.CreateCylinder('pCapital', { diameter: 0.2, height: 0.12, tessellation: 10 }, this.scene);
                        ring.position.set(px, y, z);
                        trim.push(ring);
                    }
                }
                for (let y = P.frieze.y1 + 0.5; y < spring - 0.8; y += 0.55) onWall(x, y, 0.04, 0.16, 0.36, 0.01);
            }

            // Glass atlas: three apse windows side by side.
            const atlasW = 1536, atlasH = 1024;
            const atlas = this._paradisoCanvasTexture('paradisoGlassAtlas', atlasW, atlasH, ctx => {
                ctx.clearRect(0, 0, atlasW, atlasH);
                P.windows.forEach((window_, i) => {
                    const height = atlasH - 8;
                    const width = Math.min(504, height * window_.width / (window_.topY - window_.sillY));
                    window.ParadisoArt.paintStainedGlass(ctx, i * 512 + (512 - width) / 2, 4, width, height, window_.lancets, 31 + i * 17);
                });
            });
            atlas.hasAlpha = true;
            P.windows.forEach((opening, i) => {
                const height = opening.topY - opening.sillY;
                const z = L.apseWallZ(opening.x);
                const yaw = Math.atan2(-opening.x, P.apse.centreZ - z);
                const painted = Math.min(504, (atlasH - 8) * opening.width / height);
                const u0 = (i * 512 + (512 - painted) / 2) / atlasW, u1 = u0 + painted / atlasW;
                const plane = BABYLON.MeshBuilder.CreatePlane(`paradisoWindow${i}`, {
                    width: opening.width, height, sideOrientation: BABYLON.Mesh.DOUBLESIDE,
                    frontUVs: new BABYLON.Vector4(u0, 4 / atlasH, u1, 1 - 4 / atlasH),
                    backUVs: new BABYLON.Vector4(u0, 4 / atlasH, u1, 1 - 4 / atlasH)
                }, this.scene);
                plane.position.set(opening.x, opening.sillY + height / 2, z + 0.09);
                plane.rotation.y = Math.PI + yaw;
                const material = this._paradisoGlassMaterial(`paradisoGlassMat${i}`, atlas);
                finishStatic(plane, material);
                this._paradisoState.glass.push({ mesh: plane, material, x: opening.x });
                // Stone frame: jambs, round archivolt and sill.
                const radius = opening.width / 2;
                const springLine = opening.topY - radius;
                const tx = Math.cos(yaw), tz = -Math.sin(yaw);
                const arc = [V3(opening.x - tx * (radius + 0.08), opening.sillY, z + 0.14 - tz * (radius + 0.08))];
                for (let k = 0; k <= 16; k++) {
                    const a = Math.PI - (k / 16) * Math.PI;
                    arc.push(V3(opening.x + tx * Math.cos(a) * (radius + 0.08), springLine + Math.sin(a) * (radius + 0.08),
                        z + 0.14 + tz * Math.cos(a) * (radius + 0.08)));
                }
                arc.push(V3(opening.x + tx * (radius + 0.08), opening.sillY, z + 0.14 + tz * (radius + 0.08)));
                trim.push(BABYLON.MeshBuilder.CreateTube('pArchivolt', { path: arc, radius: 0.09, tessellation: 8 }, this.scene));
                const outer = arc.slice(1, -1).map((p, k) => {
                    const a = Math.PI - (k / 16) * Math.PI;
                    return V3(p.x + tx * Math.cos(a) * 0.32, p.y + Math.sin(a) * 0.32, p.z + tz * Math.cos(a) * 0.32 - 0.03);
                });
                trim.push(BABYLON.MeshBuilder.CreateTube('pHoodMould', { path: outer, radius: 0.055, tessellation: 6 }, this.scene));
                onWall(opening.x, opening.sillY - 0.08, 0.2, opening.width + 0.34, 0.14, 0);
            });
            merge(trim, 'paradisoApseTrim', mats.trim);
        },

        _paradisoGlassMaterial(name, texture) {
            const material = new BABYLON.PBRMaterial(name, this.scene);
            material.unlit = true;
            material.albedoTexture = texture;
            material.useAlphaFromAlbedoTexture = true;
            material.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHATEST;
            material.alphaCutOff = 0.5;
            material.albedoColor = new BABYLON.Color3(0.9, 0.9, 0.9);
            material.fogEnabled = true;
            return material;
        },

        /** Quieter glass in the side walls: tall arched windows upstairs, paired lights at ground level. */
        _createParadisoSideWindows() {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const texture = this._paradisoCanvasTexture('paradisoSideGlass', 256, 512, ctx => {
                ctx.clearRect(0, 0, 256, 512);
                window.ParadisoArt.paintStainedGlass(ctx, 24, 4, 208, 504, 2, 97);
            });
            texture.hasAlpha = true;
            const material = this._paradisoGlassMaterial('paradisoSideGlassMat', texture);
            material.albedoColor.set(0.28, 0.24, 0.22);
            this._paradisoState.sideGlass = material;
            const glass = [], frames = [];
            const s = P.sideWindows;
            const bays = [-4.4, -0.7, 3.0 + 1.9, 6.7];
            const windowAt = (side, z, width, sillY, topY) => {
                const plane = BABYLON.MeshBuilder.CreatePlane('pSideWindow', { width, height: topY - sillY }, this.scene);
                plane.position.set(side * (P.hall.halfWidth - 0.01), (sillY + topY) / 2, z);
                plane.rotation.y = side * Math.PI / 2;
                glass.push(plane);
                const sill = BABYLON.MeshBuilder.CreateBox('pSideSill', { width: 0.12, height: 0.1, depth: width + 0.2 }, this.scene);
                sill.position.set(side * (P.hall.halfWidth - 0.05), sillY - 0.05, z);
                frames.push(sill);
                const radius = width / 2;
                const path = [];
                for (let k = 0; k <= 12; k++) {
                    const a = Math.PI - (k / 12) * Math.PI;
                    path.push(V3(side * (P.hall.halfWidth - 0.05), topY - radius + Math.sin(a) * (radius + 0.05),
                        z + Math.cos(a) * (radius + 0.05)));
                }
                frames.push(BABYLON.MeshBuilder.CreateTube('pSideArch', { path, radius: 0.05, tessellation: 6 }, this.scene));
            };
            for (const side of [-1, 1]) {
                for (const z of bays) {
                    windowAt(side, z, 1.3, s.upperSillY, s.upperTopY);
                    for (const dz of [-0.55, 0.55]) windowAt(side, z + dz, 0.75, s.sillY, s.topY);
                }
            }
            merge(glass, 'paradisoSideWindows', material);
            merge(frames, 'paradisoSideFrames', mats.trim);
        },

        _createParadisoStage() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout, mats = this._paradisoMaterials();
            const stage = P.stage;
            const front = BABYLON.MeshBuilder.CreateGround('paradisoStageTop', {
                width: stage.wingHalfWidth * 2, height: stage.frontZ - stage.rearZ
            }, this.scene);
            front.position.set(0, stage.height, (stage.frontZ + stage.rearZ) / 2);
            front.bakeCurrentTransformIntoVertices();
            const rear = surface(this.scene, 'pRearStageTop', 24, 1, (u, v) => {
                const x = -P.apse.halfChord + u * P.apse.halfChord * 2;
                const wall = L.apseWallZ(x) + 0.08;
                return [x, stage.rearHeight, stage.rearZ + v * (wall - stage.rearZ), 0, 0];
            });
            const top = merge([front, rear], 'paradisoStageDeck', mats.stage, { pickable: true });
            this._applyWorldUVs(top, 2, { u: 1, v: 1 });
            top.collisionGroup = 2;
            this._paradisoStageDeck = top;

            const black = [], wings = [];
            const box = (name, w, h, d, x, y, z, list = black) => {
                const mesh = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                list.push(mesh);
                return mesh;
            };
            box('pStageFace', stage.wingHalfWidth * 2, stage.height - 0.04, 0.06, 0, stage.height / 2 - 0.02, stage.frontZ - 0.03);
            box('pStageLip', stage.halfWidth * 2, 0.07, 0.05, 0, stage.height - 0.035, stage.frontZ + 0.015);
            box('pRearStep', P.apse.halfChord * 2, stage.rearHeight - stage.height, 0.05, 0,
                (stage.rearHeight + stage.height) / 2, stage.rearZ);
            for (const side of [-1, 1]) {
                box('pWingSide', 0.06, stage.height, stage.frontZ - stage.rearZ, side * stage.wingHalfWidth, stage.height / 2,
                    (stage.frontZ + stage.rearZ) / 2);
                // Monitor wedges at the front edge and side fills, as on the technical plan.
                const wedge = box('pWedge', 0.62, 0.26, 0.45, side * 2.1, stage.height + 0.13, stage.frontZ - 0.35);
                wedge.rotation.x = 0.35;
                box('pSideFill', 0.62, 0.9, 0.55, side * 5.55, stage.height + 0.45, -7.75);
                // Flight cases and racks in the wings stay out of the stage light so they read as dark gear.
                box('pFlightCase', 1.1, 0.75, 0.7, side * 6.95, stage.height + 0.375, -8.6, wings);
                box('pFlightCase', 0.8, 0.55, 0.6, side * 7.0, stage.height + 1.03, -8.55, wings);
                box('pRack', 0.6, 1.25, 0.6, side * 7.35, stage.height + 0.625, -7.1, wings);
            }
            // DJ table: a draped riser carrying the decks, mixer and monitors.
            const dj = P.dj;
            box('pDjTable', dj.tableWidth, dj.tableHeight - 0.05, dj.tableDepth, dj.x, stage.height + (dj.tableHeight - 0.05) / 2, dj.tableZ);
            box('pDjFascia', dj.tableWidth + 0.1, 0.7, 0.04, dj.x, stage.height + 0.4, dj.tableZ + dj.tableDepth / 2 + 0.03);
            merge(black, 'paradisoStageBlack', mats.gear);
            merge(wings, 'paradisoWingGear', mats.gear);

            const worktop = BABYLON.MeshBuilder.CreateBox('paradisoDJWorktop', {
                width: dj.tableWidth, height: 0.05, depth: dj.tableDepth
            }, this.scene);
            worktop.position.set(dj.x, stage.height + dj.tableHeight - 0.025, dj.tableZ);
            finishStatic(worktop, this._barWoodMaterial());

            const metal = [];
            const trimStrip = (w, h, d, x, y, z) => {
                const mesh = BABYLON.MeshBuilder.CreateBox('pCaseEdge', { width: w, height: h, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                metal.push(mesh);
            };
            for (const side of [-1, 1]) {
                for (const y of [0.02, 0.73]) trimStrip(1.12, 0.03, 0.72, side * 6.95, stage.height + y, -8.6);
                trimStrip(0.62, 0.02, 0.02, side * 2.1, stage.height + 0.27, stage.frontZ - 0.13);
            }
            merge(metal, 'paradisoCaseEdges', mats.metal);

            // Cable runs across the deck and down to the front edge.
            const cables = [];
            const run = points => cables.push(BABYLON.MeshBuilder.CreateTube('pCable', {
                path: points.map(([x, y, z]) => V3(x, y, z)), radius: 0.018, tessellation: 5
            }, this.scene));
            const y = stage.height + 0.02;
            run([[-0.9, y, -8.2], [-2.2, y, -8.3], [-3.8, y, -7.6], [-5.4, y, -7.3], [-5.9, y, -7.0]]);
            run([[0.9, y, -8.2], [2.4, y, -8.5], [4.1, y, -8.1], [5.5, y, -7.2], [5.9, y, -6.9]]);
            run([[2.1, y, -7.2], [2.3, y, -6.6], [2.35, stage.height - 0.2, -6.41], [2.4, 0.1, -6.4]]);
            merge(cables, 'paradisoCables', mats.gear);

            const leds = [];
            for (const side of [-1, 1]) {
                for (let i = 0; i < 4; i++) {
                    const led = BABYLON.MeshBuilder.CreateBox('pRackLed', { width: 0.025, height: 0.025, depth: 0.01 }, this.scene);
                    led.position.set(side * 7.35 - 0.18 + i * 0.12, stage.height + 1.05, -6.79);
                    leds.push(led);
                }
            }
            merge(leds, 'paradisoRackLeds', this.materialFactory.createStandardMaterial('paradisoRackLedMat', {
                emissiveColor: [0.1, 0.9, 0.5], disableLighting: true
            }));

            // Black drapes: the fixed backdrop, three straight panels as drawn on the plan (2.7 m above the rear stage).
            const drapes = [];
            const height = P.backdrop.height;
            for (const [x0, z0, x1, z1] of [[5.3, -10.85, 2.52, -11.84], [2.3, -11.9, -2.3, -11.9], [-2.52, -11.84, -5.3, -10.85],
                [6.75, -9.7, 5.34, -10.83], [-5.34, -10.83, -6.75, -9.7], [7.83, -9.55, 5.45, -9.55], [-5.45, -9.55, -7.83, -9.55]]) {
                const length = Math.hypot(x1 - x0, z1 - z0);
                const base = Math.abs(x0) > 6 ? stage.height : stage.rearHeight;
                drapes.push(customMesh(this.scene, 'pDrape',
                    [x0, base, z0, x1, base, z1, x1, base + height, z1, x0, base + height, z0], [0, 1, 2, 0, 2, 3],
                    [0, 0, length / 4, 0, length / 4, 1, 0, 1]));
                const pipe = BABYLON.MeshBuilder.CreateTube('pDrapePipe', {
                    path: [V3(x0, base + height + 0.05, z0), V3(x1, base + height + 0.05, z1)], radius: 0.03, tessellation: 6
                }, this.scene);
                pipe.material = mats.metal;
                pipe.freezeWorldMatrix();
                pipe.isPickable = false;
            }
            merge(drapes, 'paradisoDrapes', mats.drape);

            if (typeof this.createVJDesk === 'function') {
                this.createVJDesk({ top: stage.height + dj.tableHeight, frontZ: dj.tableZ - dj.tableDepth / 2 });
            }
        },

        _createParadisoRig() {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const t = P.truss, parts = [];
            const size = 0.29;
            const bar = (a, b, diameter) => {
                const delta = b.subtract(a);
                const length = delta.length();
                const mesh = BABYLON.MeshBuilder.CreateCylinder('pTrussBar', { diameter, height: length, tessellation: 5 }, this.scene);
                mesh.position = a.add(b).scale(0.5);
                const rotation = BABYLON.Quaternion.Identity();
                BABYLON.Quaternion.FromUnitVectorsToRef(BABYLON.Axis.Y, delta.scale(1 / length), rotation);
                mesh.rotationQuaternion = rotation;
                parts.push(mesh);
            };
            const truss = (from, to) => {
                const axis = to.subtract(from);
                const length = axis.length();
                const dir = axis.scale(1 / length);
                const side = Math.abs(dir.x) > 0.5 ? V3(0, 0, size / 2) : V3(size / 2, 0, 0);
                const up = V3(0, size / 2, 0);
                const corner = (p, a, b) => p.add(side.scale(a)).add(up.scale(b));
                for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) bar(corner(from, a, b), corner(to, a, b), 0.05);
                const step = 0.6;
                const count = Math.floor(length / step);
                for (let i = 0; i < count; i++) {
                    const p0 = from.add(dir.scale(i * step)), p1 = from.add(dir.scale((i + 1) * step));
                    const flip = i % 2 ? 1 : -1;
                    bar(corner(p0, 1, flip), corner(p1, 1, -flip), 0.022);
                    bar(corner(p0, -1, flip), corner(p1, -1, -flip), 0.022);
                    bar(corner(p0, flip, -1), corner(p1, -flip, -1), 0.022);
                }
            };
            const y = t.y + 0.25;
            for (const side of [-t.sideX, t.sideX]) truss(V3(side, y, t.rearZ - 0.4), V3(side, y, t.frontZ + 0.4));
            for (const z of [t.frontZ + 0.4, t.midZ, t.rearZ - 0.4]) truss(V3(-t.sideX, y + 0.3, z), V3(t.sideX, y + 0.3, z));
            // Steel wires from the vault.
            for (const x of [-t.sideX, 0, t.sideX]) {
                for (const z of [t.frontZ + 0.4, t.midZ, t.rearZ - 0.4]) {
                    bar(V3(x, y + 0.45, z), V3(x, window.ParadisoLayout.ceilingY(x) - 0.1, z), 0.012);
                }
            }
            // Front-of-house bar over the stage lip, carrying the PA motors and washes.
            truss(V3(-6.2, t.y - 0.4, P.pa.z), V3(6.2, t.y - 0.4, P.pa.z));
            merge(parts, 'paradisoTruss', this.materialFactory.getPreset('truss'));

            const cans = [], lenses = [];
            const can = (x, yy, z, yaw) => {
                const body = BABYLON.MeshBuilder.CreateCylinder('pPar', { diameterTop: 0.26, diameterBottom: 0.2, height: 0.3, tessellation: 10 }, this.scene);
                body.position.set(x, yy, z);
                body.rotation.x = Math.PI / 2 + 0.55;
                body.rotation.y = yaw;
                cans.push(body);
                const lens = BABYLON.MeshBuilder.CreateDisc('pParLens', { radius: 0.11, tessellation: 10, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, this.scene);
                lens.position.set(x + Math.sin(yaw) * 0.13, yy - 0.08, z + Math.cos(yaw) * 0.13);
                lens.rotation.x = 0.55;
                lens.rotation.y = yaw;
                lenses.push(lens);
            };
            for (let x = -4.8; x <= 4.81; x += 1.2) {
                can(x, t.y - 0.75, P.pa.z, 0);
                can(x, y - 0.05, t.rearZ - 0.4, 0);
            }
            for (const side of [-1, 1]) for (let z = -5.8; z <= 0.2; z += 2) can(side * t.sideX, y - 0.05, z, -side * 0.6);
            merge(cans, 'paradisoPars', mats.gear);
            const lensMaterial = this.materialFactory.createStandardMaterial('paradisoParLensMat', {
                mutable: true, emissiveColor: [0.8, 0.5, 0.25], disableLighting: true
            });
            merge(lenses, 'paradisoParLenses', lensMaterial);
            this._paradisoState.parLens = lensMaterial;
        },

        _createParadisoBar() {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const bar = P.bar, base = P.sideFloor.height, top = base + bar.height;
            const wood = [], worktop = [], glow = [], shelves = [];
            const box = (list, w, h, d, x, y, z) => {
                const mesh = BABYLON.MeshBuilder.CreateBox('pBarPart', { width: w, height: h, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                list.push(mesh);
            };
            const sideLength = bar.turnZ - bar.startZ;
            box(wood, bar.depth, bar.height - 0.05, sideLength, bar.frontX - bar.depth / 2, base + (bar.height - 0.05) / 2, bar.startZ + sideLength / 2);
            box(worktop, bar.depth + 0.14, 0.06, sideLength + 0.1, bar.frontX - bar.depth / 2 + 0.02, top - 0.03, bar.startZ + sideLength / 2);
            const endLength = bar.endX - bar.frontX + bar.depth;
            box(wood, endLength, bar.height - 0.05, bar.depth, bar.frontX - bar.depth + endLength / 2, base + (bar.height - 0.05) / 2, bar.turnZ + bar.depth / 2);
            box(worktop, endLength + 0.1, 0.06, bar.depth + 0.14, bar.frontX - bar.depth + endLength / 2, top - 0.03, bar.turnZ + bar.depth / 2 - 0.02);
            box(glow, 0.02, 0.04, sideLength - 0.2, bar.frontX + 0.012, base + 0.14, bar.startZ + sideLength / 2);
            box(glow, endLength - 0.4, 0.04, 0.02, bar.frontX - bar.depth + endLength / 2 + 0.2, base + 0.14, bar.turnZ - 0.012);
            const backX = -P.hall.halfWidth + 0.18;
            for (const y of [1.35, 1.78, 2.2]) box(shelves, 0.32, 0.035, sideLength - 0.2, backX, base + y - 0.02, bar.startZ + sideLength / 2);
            box(wood, 0.06, 2.4, sideLength - 0.1, -P.hall.halfWidth + 0.04, base + 1.2, bar.startZ + sideLength / 2);
            merge(wood, 'paradisoBarBody', this._barWoodMaterial());
            merge(worktop, 'paradisoBarTop', this.materialFactory.createPBRMaterial('paradisoBarTopMat', {
                baseColor: [0.09, 0.06, 0.045], metallic: 0.2, roughness: 0.18, mutable: true
            }));
            merge(shelves, 'paradisoBarShelves', mats.metal);
            merge(glow, 'paradisoBarGlow', this.materialFactory.createStandardMaterial('paradisoBarGlowMat', {
                emissiveColor: [0.85, 0.42, 0.12], disableLighting: true
            }));
            this._createParadisoBottles(backX, base);
        },

        _createParadisoBottles(backX, base) {
            const P = window.PARADISO_VENUE, Props = window.BarProps;
            if (!Props) return;
            const styles = Object.keys(Props.STYLES);
            const placements = [];
            [1.35, 1.78, 2.2].forEach((y, i) => {
                const pick = [styles[i % styles.length], styles[(i + 3) % styles.length], styles[(i + 6) % styles.length]];
                placements.push(...Props.stockShelf({
                    x: backX + 0.02, y: base + y, z0: P.bar.startZ + 0.3, z1: P.bar.turnZ - 0.3, styles: pick,
                    yaw: -Math.PI / 2, seed: 101 + i * 7, gap: 0.3
                }));
            });
            const data = Props.mergePlacements(placements);
            const mesh = new BABYLON.Mesh('paradisoBottles', this.scene);
            const vertexData = new BABYLON.VertexData();
            Object.assign(vertexData, data);
            vertexData.applyToMesh(mesh);
            const size = Props.ATLAS;
            const albedo = new BABYLON.DynamicTexture('paradisoBottleAtlas', { width: size, height: size }, this.scene, true);
            const orm = new BABYLON.DynamicTexture('paradisoBottleOrm', { width: size, height: size }, this.scene, true);
            Props.paintAtlas(albedo.getContext(), orm.getContext());
            albedo.update();
            orm.update();
            orm.gammaSpace = false;
            const material = this.materialFactory.createPBRMaterial('paradisoBottleMat', {
                baseColor: [1, 1, 1], metallic: 1, roughness: 1, mutable: true
            });
            material.baseTexture = albedo;
            material.metallicRoughnessTexture = orm;
            material.occlusionTexture = orm;
            material._useAmbientInGrayScale = true;
            mesh.useVertexColors = true;
            finishStatic(mesh, material);
        },

        _createParadisoFurniture() {
            const P = window.PARADISO_VENUE, mats = this._paradisoMaterials();
            const desks = [], screens = [];
            const box = (list, w, h, d, x, y, z, rx = 0) => {
                const mesh = BABYLON.MeshBuilder.CreateBox('pFoh', { width: w, height: h, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                mesh.rotation.x = rx;
                list.push(mesh);
            };
            const { x0, x1, z0, z1 } = P.foh, base = P.sideFloor.height;
            const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            box(desks, x1 - x0, 0.95, z1 - z0, cx, base + 0.475, cz);
            for (const offset of [-0.95, 0.9]) {
                box(desks, 1.45, 0.14, 0.75, cx + offset, base + 1.02, cz - 0.05, -0.12);
                box(screens, 0.42, 0.26, 0.03, cx + offset - 0.35, base + 1.3, cz - 0.42, 0.15);
                box(screens, 0.42, 0.26, 0.03, cx + offset + 0.3, base + 1.3, cz - 0.42, 0.15);
            }
            // Low riser against the back wall behind FOH, a standing spot for the crew.
            const r = P.riser;
            box(desks, r.x1 - r.x0, r.height, r.z1 - r.z0, (r.x0 + r.x1) / 2, base + r.height / 2, (r.z0 + r.z1) / 2);
            merge(desks, 'paradisoFOH', mats.gear);
            merge(screens, 'paradisoFOHScreens', this.materialFactory.createStandardMaterial('paradisoFOHScreenMat', {
                emissiveColor: [0.035, 0.085, 0.12], disableLighting: true
            }));
            // Ventilation grilles under the galleries.
            const grilles = [];
            for (const side of [-1, 1]) {
                for (const z of [-3.6, 6.0]) {
                    for (let i = 0; i < 6; i++) {
                        const slat = BABYLON.MeshBuilder.CreateBox('pGrille', { width: 0.03, height: 0.035, depth: 0.9 }, this.scene);
                        slat.position.set(side * (P.hall.halfWidth - 0.02), 2.9 + i * 0.07, z);
                        grilles.push(slat);
                    }
                }
            }
            merge(grilles, 'paradisoGrilles', mats.metal);
        },

        /** The switchback stair to both galleries, in its own well behind the rear wall (walk heights: ParadisoLayout). */
        _createParadisoStairs() {
            const P = window.PARADISO_VENUE, s = P.stairs, h = window.ParadisoLayout.STAIR_LEVELS;
            const mats = this._paradisoMaterials();
            const steps = [], nosings = [], walls = [], rails = [], lamps = [];
            const box = (list, name, w, height, d, x, y, z) => {
                const mesh = BABYLON.MeshBuilder.CreateBox(name, { width: w, height, depth: d }, this.scene);
                mesh.position.set(x, y, z);
                list.push(mesh);
                return mesh;
            };
            const slab = (x0, x1, z0, z1, top) => box(steps, 'pStairSlab', x1 - x0, 0.15, z1 - z0, (x0 + x1) / 2, top - 0.075, (z0 + z1) / 2);

            slab(s.x0, s.x1, s.backZ, s.endZ, h.ground);
            for (const level of [h.ground, h.first, h.second]) slab(s.doorX0, s.doorX1, P.hall.rearZ, s.backZ, level + 0.002);
            for (const level of [h.first, h.second]) slab(s.x0, s.x1, s.backZ, s.landingZ, level);
            for (const level of [h.half1, h.half2]) slab(s.x0, s.x1, s.farZ, s.endZ, level);

            const laneA = [s.spineX + 0.05, s.x1], laneB = [s.x0, s.spineX - 0.05];
            const flights = [[laneA, h.ground, h.half1], [laneB, h.first, h.half1], [laneA, h.first, h.half2], [laneB, h.second, h.half2]];
            for (const [[x0, x1], nearY, farY] of flights) {
                const count = Math.ceil(Math.abs(farY - nearY) / 0.18);
                const run = (s.farZ - s.landingZ) / count;
                for (let i = 0; i < count; i++) {
                    const t = (i + 0.5) / count;
                    const top = nearY + t * (farY - nearY), z = s.landingZ + t * (s.farZ - s.landingZ);
                    box(steps, 'pStairStep', x1 - x0, 0.2, run + 0.02, (x0 + x1) / 2, top - 0.1, z);
                    const nose = farY > nearY ? z - run / 2 : z + run / 2;
                    box(nosings, 'pStairNose', x1 - x0, 0.035, 0.035, (x0 + x1) / 2, top - 0.015, nose);
                }
                const wallX = x0 < s.spineX ? x0 + 0.08 : x1 - 0.08;
                rails.push(BABYLON.MeshBuilder.CreateTube('pStairRail', {
                    path: [V3(wallX, nearY + 0.95, s.landingZ), V3(wallX, farY + 0.95, s.farZ)], radius: 0.028, tessellation: 6
                }, this.scene));
            }

            // Guard at the top: below it is only the flight from the first gallery.
            const guardZ = s.landingZ + 0.03, guardWidth = s.x1 - s.spineX - 0.05;
            box(rails, 'pStairGuard', guardWidth, 0.07, 0.07, s.spineX + 0.05 + guardWidth / 2, h.second + P.railHeight, guardZ);
            for (let x = s.spineX + 0.2; x < s.x1; x += 0.25) {
                box(rails, 'pStairGuardPost', 0.035, P.railHeight, 0.035, x, h.second + P.railHeight / 2, guardZ);
            }
            const block = this._collisionBlock('paradisoStairGuardBlock', guardWidth, P.railHeight + 0.05, 0.08,
                s.spineX + 0.05 + guardWidth / 2, h.second + P.railHeight / 2, guardZ);
            block.computeWorldMatrix(true);

            const depth = s.endZ - P.hall.rearZ, midZ = (s.endZ + P.hall.rearZ) / 2, width = s.x1 - s.x0;
            box(walls, 'pStairSide', 0.4, s.ceilingY, depth, s.x1 + 0.2, s.ceilingY / 2, midZ);
            box(walls, 'pStairSide', 0.2, s.ceilingY, s.endZ - s.backZ, s.x0 - 0.1, s.ceilingY / 2, (s.endZ + s.backZ) / 2);
            box(walls, 'pStairEnd', width + 0.4, s.ceilingY, 0.2, (s.x0 + s.x1) / 2, s.ceilingY / 2, s.endZ + 0.1);
            box(walls, 'pStairCeiling', width + 0.4, 0.2, s.endZ - s.backZ + 0.2, (s.x0 + s.x1) / 2, s.ceilingY + 0.1, (s.endZ + s.backZ) / 2);
            box(walls, 'pStairSpine', 0.1, s.ceilingY, s.farZ - s.landingZ, s.spineX, s.ceilingY / 2, (s.farZ + s.landingZ) / 2);
            // Store cupboard under the flight from the first half landing.
            const closetTop = h.first - 0.2;
            box(walls, 'pStairCloset', s.spineX - s.x0 - 0.05, closetTop - h.ground, 0.1, (s.x0 + s.spineX - 0.05) / 2,
                (closetTop + h.ground) / 2, s.landingZ + 0.05);

            for (const level of [h.ground, h.half1, h.first, h.half2]) {
                const lamp = BABYLON.MeshBuilder.CreateSphere('pStairLamp', { diameter: 0.14, segments: 8 }, this.scene);
                lamp.position.set((s.x0 + s.x1) / 2 + (level === h.first ? 2.1 : 0), level + 2.45, s.endZ - 0.08);
                lamps.push(lamp);
            }

            merge(walls, 'paradisoStairWalls', mats.plaster, { collide: true });
            this._applyWorldUVs(this.scene.getMeshByName('paradisoStairWalls'), 2.4, { u: 1, v: 1 });
            const stairs = merge(steps, 'paradisoStairs', mats.deck, { pickable: true });
            this._applyWorldUVs(stairs, 2, { u: 1, v: 1 });
            this._paradisoStairs = stairs;
            merge(nosings, 'paradisoStairNosings', mats.trim);
            merge(rails, 'paradisoStairRails', mats.iron);
            merge(lamps, 'paradisoStairLamps', this._paradisoBulbMaterial());

            const sign = BABYLON.MeshBuilder.CreatePlane('paradisoStairSign', { width: 1.0, height: 0.25 }, this.scene);
            sign.position.set((s.doorX0 + s.doorX1) / 2, h.ground + s.doorHeight + 0.32, P.hall.rearZ - 0.06);
            const texture = this._paradisoCanvasTexture('paradisoStairSignArt', 512, 128, ctx => {
                ctx.fillStyle = '#14100c';
                ctx.fillRect(0, 0, 512, 128);
                ctx.fillStyle = '#f1dfb4';
                ctx.font = 'bold 64px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('BALCONY \u2191', 256, 68);
            });
            // Babylon adds emissiveColor to the texture, so it stays black and the texture alone is shown.
            const signMat = this.materialFactory.createStandardMaterial('paradisoStairSignMat', {
                mutable: true, emissiveColor: [0, 0, 0], disableLighting: true
            });
            signMat.emissiveTexture = texture;
            finishStatic(sign, signMat);
        },

        /** Invisible blockers: walls, apse, stage face, columns, rails, bar, FOH and speakers. */
        _createParadisoCollision() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout;
            let index = 0;
            const block = (w, h, d, x, y, z, yaw = 0) => {
                const mesh = this._collisionBlock(`paradisoBlock${index++}`, w, h, d, x, y, z);
                if (yaw) {
                    mesh.unfreezeWorldMatrix();
                    mesh.rotation.y = yaw;
                    mesh.freezeWorldMatrix();
                }
                return mesh;
            };
            const segment = (ax, az, bx, bz, y, height, thickness = 0.12) => {
                block(thickness, height, Math.hypot(bx - ax, bz - az) + thickness, (ax + bx) / 2, y + height / 2, (az + bz) / 2,
                    Math.atan2(bx - ax, bz - az));
            };
            const half = P.apse.halfChord;
            for (let i = 0; i < 12; i++) {
                const a = -half + (i / 12) * half * 2, b = -half + ((i + 1) / 12) * half * 2;
                segment(a, L.apseWallZ(a) - 0.1, b, L.apseWallZ(b) - 0.1, 0, 10, 0.2);
            }
            const stage = P.stage;
            block(stage.wingHalfWidth * 2, stage.height - 0.05, 0.14, 0, (stage.height - 0.05) / 2, stage.frontZ - 0.07);
            for (const side of [-1, 1]) {
                block(0.14, stage.height - 0.05, stage.frontZ - stage.rearZ, side * stage.wingHalfWidth, (stage.height - 0.05) / 2,
                    (stage.frontZ + stage.rearZ) / 2);
                for (const z of P.columns.z) block(0.24, 11, 0.24, side * P.columns.x, 5.5, z);
                block(0.24, 7.6, 0.24, side * P.columns.rearX, 3.8, P.columns.rearZ);
                block(1.3, 1.6, 1.0, side * P.pa.subX, stage.height + 0.8, P.pa.subZ);
                block(0.7, 1.0, 0.65, side * 5.55, stage.height + 0.5, -7.75);
                block(1.2, 1.5, 0.8, side * 7.0, stage.height + 0.75, -8.6);
                block(0.7, 1.4, 0.7, side * 7.35, stage.height + 0.7, -7.1);
            }
            block(P.dj.tableWidth, P.dj.tableHeight, P.dj.tableDepth, P.dj.x, stage.height + P.dj.tableHeight / 2, P.dj.tableZ);
            const bar = P.bar, base = P.sideFloor.height;
            block(bar.depth, 1.25, bar.turnZ - bar.startZ, bar.frontX - bar.depth / 2, base + 0.62, (bar.startZ + bar.turnZ) / 2);
            block(bar.endX - bar.frontX + bar.depth, 1.25, bar.depth, (bar.frontX - bar.depth + bar.endX) / 2, base + 0.62, bar.turnZ + bar.depth / 2);
            block(P.foh.x1 - P.foh.x0, 1.2, P.foh.z1 - P.foh.z0, (P.foh.x0 + P.foh.x1) / 2, base + 0.6, (P.foh.z0 + P.foh.z1) / 2);
            const r = P.riser;
            block(r.x1 - r.x0, 0.5, r.z1 - r.z0, (r.x0 + r.x1) / 2, base + 0.25, (r.z0 + r.z1) / 2);
            for (const { y, path } of this._paradisoRailPaths || []) {
                for (let i = 0; i + 1 < path.length; i++) {
                    segment(path[i][0], path[i][1], path[i + 1][0], path[i + 1][1], y, P.railHeight + 0.05);
                }
            }
            for (const stool of P.stools) block(0.46, 1.0, 0.46, stool.x, base + 0.5, stool.z);
        },

        /** Additive washes, window light shafts and floor spill: the architecture's own light. */
        _createParadisoAtmosphere() {
            const P = window.PARADISO_VENUE, L = window.ParadisoLayout;
            const wash = this._paradisoCanvasTexture('paradisoWash', 128, 256, ctx => window.ParadisoArt.paintWash(ctx, 128, 256));
            wash.hasAlpha = true;
            wash.getAlphaFromRGB = false;
            const material = (name, alpha) => {
                const mat = new BABYLON.StandardMaterial(name, this.scene);
                mat.disableLighting = true;
                mat.diffuseColor = BABYLON.Color3.Black();
                mat.specularColor = BABYLON.Color3.Black();
                mat.emissiveColor = new BABYLON.Color3(1, 0.6, 0.3);
                mat.opacityTexture = wash;
                mat.alpha = alpha;
                mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
                mat.disableDepthWrite = true;
                mat.backFaceCulling = false;
                return mat;
            };
            const quad = (corners) => customMesh(this.scene, 'pWash', corners.flat(), [0, 1, 2, 0, 2, 3], [0, 0, 1, 0, 1, 1, 0, 1]);
            const group = (name, alpha, quads, role) => {
                const mat = material(`${name}Mat`, alpha);
                const mesh = merge(quads, name, mat);
                mesh.alphaIndex = 5;
                this._paradisoState.washes.push({ material: mat, role, baseAlpha: alpha });
                return mesh;
            };
            const wallQuad = (x, width, y0, y1) => {
                const z0 = L.apseWallZ(x - width / 2) + 0.2, z1 = L.apseWallZ(x + width / 2) + 0.2;
                return quad([[x - width / 2, y0, z0], [x + width / 2, y0, z1], [x + width / 2, y1, z1], [x - width / 2, y1, z0]]);
            };
            group('paradisoPilasterWash', 0.5, [-6.45, -2.25, 2.25, 6.45].map(x => wallQuad(x, 1.1, P.frieze.y1, 11.2)), 'pilaster');
            const parapet = [];
            for (let x = -6.4; x < 6.4; x += 1.6) parapet.push(wallQuad(x + 0.8, 1.6, 5.55, 4.3));
            group('paradisoParapetWash', 0.6, parapet, 'parapet');
            const sides = [];
            for (const side of [-1, 1]) {
                const x = side * (P.hall.halfWidth - 0.08);
                for (const z of [-4.4, -0.7, 2.9, 6.7]) {
                    sides.push(quad([[x, 0.4, z - 0.9], [x, 0.4, z + 0.9], [x, 3.7, z + 0.9], [x, 3.7, z - 0.9]]));
                    sides.push(quad([[x, 4.35, z - 1.1], [x, 4.35, z + 1.1], [x, 6.9, z + 1.1], [x, 6.9, z - 1.1]]));
                }
            }
            group('paradisoSideWash', 0.28, sides, 'side');
            // Soft shafts from the windows down toward the floor, seen through the haze.
            const shafts = P.windows.map(opening => {
                const z = L.apseWallZ(opening.x) + 0.3, w = opening.width / 2;
                return quad([[opening.x * 0.55 - w * 1.9, P.stage.height + 0.05, -3.2], [opening.x * 0.55 + w * 1.9, P.stage.height + 0.05, -3.2],
                    [opening.x + w, opening.topY - 0.6, z], [opening.x - w, opening.topY - 0.6, z]]);
            });
            group('paradisoWindowShafts', 0.07, shafts, 'shaft');
            const spill = P.windows.map(opening => quad([
                [opening.x * 0.6 - 1.3, 0.012, -1.0], [opening.x * 0.6 + 1.3, 0.012, -1.0],
                [opening.x * 0.6 + 0.8, 0.012, -6.3], [opening.x * 0.6 - 0.8, 0.012, -6.3]]));
            group('paradisoWindowSpill', 0.1, spill, 'spill');
            // Stage wash on the backdrop behind the DJ.
            group('paradisoStageWash', 0.35, [-3.6, -1.2, 1.2, 3.6].map(x => quad([
                [x - 0.9, P.stage.rearHeight, -11.75], [x + 0.9, P.stage.rearHeight, -11.75],
                [x + 0.9, P.stage.rearHeight + 2.6, -11.75], [x - 0.9, P.stage.rearHeight + 2.6, -11.75]])), 'stage');
        },

        /** A warm front light for the stage and DJ that touches nothing else. */
        _createParadisoStageLight() {
            const P = window.PARADISO_VENUE;
            const meshes = this.scene.meshes.filter(mesh =>
                /^(paradisoStage(Deck|Black)|paradisoDJWorktop|paradisoDrapes|paradisoCaseEdges|paradisoCables)$/.test(mesh.name));
            const light = this._createScopedAccent('paradisoStageLight',
                V3(0, P.stage.height + 3.2, P.stage.frontZ + 0.4),
                { intensity: 14, range: 11, diffuse: new BABYLON.Color3(1, 0.72, 0.5), group: 'paradiso' }, meshes);
            this._paradisoState.stageLight = light;
        },

        _createParadisoFillLight() {
            const fill = this.lightFactory.createHemisphericLight('paradisoFill', V3(0.25, -0.75, 0.55), {
                intensity: 0.5, diffuse: [1, 0.78, 0.55], groundColor: [0.35, 0.22, 0.16]
            });
            fill.renderPriority = 1;
            const excluded = /^(paradisoWindow|paradisoWash|paradisoPilaster|paradisoParapetWash|paradisoSideWash|paradisoStage)/;
            const architecture = this.scene.meshes.filter(mesh =>
                /^paradiso/.test(mesh.name) && !excluded.test(mesh.name) && !mesh.material?.disableLighting && !mesh.material?.unlit);
            this._extendAccentLight(fill, architecture);
            this._paradisoState.fill = fill;
        },

        _createParadisoSeats() {
            const P = window.PARADISO_VENUE;
            this.modelLoadPromise = this.modelLoadPromise.then(() => {
                if (this._disposed) return;
                const record = this.modelLoader.loadedModels.bar_stool;
                if (!record?.rootMesh || !record.container) throw new Error('The bar stool model did not load.');
                const { rootMesh, container } = record;
                const base = container.meshes.filter(mesh => mesh.getTotalVertices && mesh.getTotalVertices() > 0);
                if (!base.length) throw new Error('The bar stool model has no visible meshes.');
                const first = P.stools[0];
                P.stools.forEach((stool, index) => {
                    let meshes = base;
                    if (index > 0) {
                        const entry = container.instantiateModelsToScene(name => `paradisoStool${index}_${name}`, false,
                            { doNotInstantiate: false });
                        const root = entry.rootNodes[0];
                        if (!root) throw new Error(`Could not create bar stool ${index + 1}.`);
                        root.position.x = rootMesh.position.x + stool.x - first.x;
                        root.position.z = rootMesh.position.z + stool.z - first.z;
                        root.computeWorldMatrix(true);
                        meshes = root.getChildMeshes().filter(mesh => mesh.getTotalVertices && mesh.getTotalVertices() > 0);
                    }
                    const floorY = P.sideFloor.height;
                    const facing = -Math.PI / 2;
                    const seat = this._seat('a Paradiso bar stool', `paradiso-stool-${index}`, stool.x, stool.z, floorY,
                        floorY + 0.76, facing, stool.x + 0.5, stool.z);
                    this._tagSeatMeshes(meshes, [seat]);
                });
            }).catch(error => {
                if (this._disposed) return;
                log.warn('Paradiso bar seating could not be finished:', error);
                this.showToast('Some bar seating could not be loaded.');
            });
        }
    };

    ParadisoVenue.paradisoBalconyEdge = balconyEdge;
    window.ParadisoVenue = ParadisoVenue;
})();
