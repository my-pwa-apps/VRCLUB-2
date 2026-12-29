'use strict';
// Paradiso beyond the main hall: the entrance wing from G.B. Salm's 1879 plans (vestibule, the two stairs to the first
// gallery, the long flight to the second), the front doors and steps, and a stretch of the Weteringschans at night.
// Walking heights come from ParadisoLayout.OUTDOOR_SURFACES; dimensions from PARADISO_VENUE.foyer and .street.

(function () {
    const V3 = (x, y, z) => new BABYLON.Vector3(x, y, z);

    const ParadisoBuilding = {
        _createParadisoBuilding() {
            this._paradisoFoyerRoot = new BABYLON.TransformNode('paradisoFoyerRoot', this.scene);
            this._paradisoStreetRoot = new BABYLON.TransformNode('paradisoStreetRoot', this.scene);
            this._createParadisoEntranceWing();
            this._createParadisoFacade();
            this._createParadisoStreet();
        },

        /** Box builder, merger and finisher shared by the two building parts; merged meshes hang under `root`. */
        _paradisoBuilder(root) {
            const scene = this.scene;
            const lists = new Map();
            const add = (key, mesh) => {
                if (!lists.has(key)) lists.set(key, []);
                lists.get(key).push(mesh);
                return mesh;
            };
            const box = (key, x0, x1, y0, y1, z0, z1) => {
                const mesh = BABYLON.MeshBuilder.CreateBox('pBuildingPart', {
                    width: x1 - x0, height: y1 - y0, depth: z1 - z0
                }, scene);
                mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
                return add(key, mesh);
            };
            const finish = (key, name, material, { collide = false, pickable = false, uv = 0 } = {}) => {
                const parts = lists.get(key);
                if (!parts?.length) return null;
                lists.delete(key);
                const mesh = parts.length === 1 ? parts[0] : BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, false);
                if (!mesh) throw new Error(`Could not create ${name}.`);
                mesh.name = name;
                mesh.material = material;
                if (uv) this._applyWorldUVs(mesh, uv, { u: 1, v: 1 });
                mesh.checkCollisions = collide;
                mesh.isPickable = pickable;
                mesh.freezeWorldMatrix();
                mesh.doNotSyncBoundingInfo = true;
                mesh.parent = root;
                return mesh;
            };
            return { add, box, finish };
        },

        _createParadisoEntranceWing() {
            const P = window.PARADISO_VENUE, f = P.foyer, [first, second] = P.balconies;
            const mats = this._paradisoMaterials();
            const { add, box, finish } = this._paradisoBuilder(this._paradisoFoyerRoot);
            const half = P.hall.halfWidth, back = P.hall.rearZ, rail = P.railHeight;
            const u1 = first.y, u2 = second.y;

            // Floors: vestibule and front corridor, the first-floor gallery corridor, stair tops and second landing.
            box('floor', -f.halfX, f.halfX, -0.05, 0, back, f.stairZ0);
            box('floor', -f.corridorHalfX, f.corridorHalfX, -0.05, 0, f.stairZ0, f.frontZ + f.frontDepth);
            box('floor', -half, half, u1 - 0.2, u1, f.wallZ, f.stairZ0);
            for (const side of [-1, 1]) {
                const x = side * f.stairTopX;
                box('floor', Math.min(x, side * half), Math.max(x, side * half), u1 - 0.2, u1, f.stairZ0, f.stairZ1);
                box('floor', Math.min(side * f.firstDoor.x0, side * f.firstDoor.x1), Math.max(side * f.firstDoor.x0, side * f.firstDoor.x1),
                    u1 - 0.05, u1 + 0.001, back, f.wallZ);
            }
            box('floor', f.landingX0, f.flight.x0, u2 - 0.15, u2, f.wallZ, f.flight.z1);
            box('floor', f.secondDoor.x0, f.secondDoor.x1, u2 - 0.05, u2 + 0.001, back, f.wallZ);
            // Ceilings, also the underside of the unmodelled front rooms.
            box('wall', -f.corridorHalfX, f.corridorHalfX, f.ceilingY, f.ceilingY + 0.1, f.stairZ0, f.frontZ);
            box('wall', -half - 0.2, half + 0.2, f.roofY, f.roofY + 0.2, back, f.stairZ1 + 0.2);

            // The two stairs climbing outward from the front corridor, and the long flight to the second gallery.
            const flight = (xLow, xHigh, z0, z1, base, top, steps) => {
                const rise = (top - base) / steps, run = (xHigh - xLow) / steps;
                for (let i = 0; i < steps; i++) {
                    const a = xLow + i * run, b = xLow + (i + 1) * run, y = base + (i + 1) * rise - rise / 2;
                    box('stair', Math.min(a, b), Math.max(a, b), base, y, z0, z1);
                    box('nose', Math.min(a, a + Math.sign(run) * 0.04), Math.max(a, a + Math.sign(run) * 0.04), y - 0.02, y + 0.012, z0, z1);
                }
            };
            for (const side of [-1, 1]) flight(side * f.corridorHalfX, side * f.stairTopX, f.stairZ0, f.stairZ1, 0, u1, 24);
            flight(f.flight.x1, f.flight.x0, f.flight.z0, f.flight.z1, u1, u2, 17);

            // Walls: the vestibule's sides, the outer walls, the front rooms (closed) and the front wall with its doors.
            for (const side of [-1, 1]) {
                const x = side * f.halfX;
                box('wall', Math.min(x, x + side * 0.2), Math.max(x, x + side * 0.2), 0, u1 - 0.2, back + 0.4, f.stairZ0 - 0.02);
                const c = side * f.corridorHalfX;
                box('wall', Math.min(c, c + side * 0.2), Math.max(c, c + side * 0.2), 0, f.ceilingY, f.stairZ1, f.frontZ);
                box('wall', Math.min(side * half, side * (half + 0.4)), Math.max(side * half, side * (half + 0.4)), 0, f.roofY,
                    back + 0.4, f.stairZ1 + 0.2);
                box('wall', Math.min(c, side * half), Math.max(c, side * half), 0, f.roofY, f.stairZ1, f.stairZ1 + 0.2);
                box('wall', Math.min(side * f.frontDoorHalf, side * (f.corridorHalfX + 0.2)),
                    Math.max(side * f.frontDoorHalf, side * (f.corridorHalfX + 0.2)), 0, f.ceilingY, f.frontZ, f.frontZ + f.frontDepth);
                // Door leaves, opened back against the corridor walls.
                const d = side * (f.frontDoorHalf - 0.06);
                box('door', d - 0.04, d + 0.04, 0, f.frontDoorHeight - 0.05, f.frontZ - f.frontDoorHalf + 0.05, f.frontZ);
                box('trim', d - 0.05, d + 0.05, f.frontDoorHeight - 0.05, f.frontDoorHeight + 0.1,
                    f.frontZ - f.frontDoorHalf, f.frontZ);
            }
            box('wall', -f.frontDoorHalf, f.frontDoorHalf, f.frontDoorHeight, f.ceilingY, f.frontZ, f.frontZ + f.frontDepth);
            box('trim', -f.frontDoorHalf - 0.15, f.frontDoorHalf + 0.15, f.frontDoorHeight, f.frontDoorHeight + 0.15,
                f.frontZ - 0.05, f.frontZ);
            // Upper floor: the front of the gallery corridor, open only where the stairs arrive.
            box('wall', -f.corridorHalfX, f.corridorHalfX, u1 - 0.2, u1 - 0.0, f.stairZ0, f.stairZ1);
            // Above the front corridor the unmodelled front rooms start: close it off up to the roof.
            box('wall', -f.corridorHalfX - 0.2, f.corridorHalfX + 0.2, u1 - 0.2, f.roofY, f.stairZ1, f.stairZ1 + 0.2);

            // Balustrades: a guard wherever the next surface is more than a step below.
            const guards = [];
            const guard = (ax, az, bx, bz, y) => guards.push([ax, az, bx, bz, y]);
            guard(-f.stairTopX, f.stairZ0, f.stairTopX, f.stairZ0, u1);
            guard(f.flight.x0, f.flight.z0 - 0.05, f.flight.x1, f.flight.z0 - 0.05, u1);
            guard(f.flight.x0, f.flight.z1 + 0.05, f.flight.x1, f.flight.z1 + 0.05, u1);
            guard(f.landingX0, f.wallZ, f.landingX0, f.flight.z1, u2);
            guard(f.landingX0, f.flight.z1, f.flight.x0, f.flight.z1, u2);
            guard(f.flight.x0, f.wallZ, f.flight.x0, f.flight.z0, u2);
            for (const [ax, az, bx, bz, y] of guards) {
                const length = Math.hypot(bx - ax, bz - az), count = Math.max(1, Math.round(length / 0.22));
                const thick = 0.06, along = Math.abs(bx - ax) > Math.abs(bz - az);
                box('iron', Math.min(ax, bx) - (along ? 0 : thick / 2), Math.max(ax, bx) + (along ? 0 : thick / 2),
                    y + rail - 0.06, y + rail, Math.min(az, bz) - (along ? thick / 2 : 0), Math.max(az, bz) + (along ? thick / 2 : 0));
                for (let i = 0; i <= count; i++) {
                    const x = ax + (bx - ax) * i / count, z = az + (bz - az) * i / count;
                    box('iron', x - 0.018, x + 0.018, y, y + rail - 0.05, z - 0.018, z + 0.018);
                }
                const block = this._collisionBlock('paradisoStairGuardBlock',
                    Math.abs(bx - ax) + 0.08, rail + 0.05, Math.abs(bz - az) + 0.08, (ax + bx) / 2, y + rail / 2, (az + bz) / 2);
                block.computeWorldMatrix(true);
            }
            // The flight's underside is closed at its high end, so nobody walks in under it.
            box('wall', f.flight.x0 - 0.1, f.flight.x0, u1, u2 - 0.15, f.flight.z0, f.flight.z1);
            // Handrails on the walls beside the ground stairs.
            for (const side of [-1, 1]) {
                add('iron', BABYLON.MeshBuilder.CreateTube('pWingRail', {
                    path: [V3(side * f.corridorHalfX, 0.95, f.stairZ1 - 0.08), V3(side * f.stairTopX, u1 + 0.95, f.stairZ1 - 0.08)],
                    radius: 0.028, tessellation: 6
                }, this.scene));
            }
            // Doorway frames in the rear wall, on the hall side.
            for (const [x0, x1, y] of [[f.firstDoor.x0, f.firstDoor.x1, u1], [-f.firstDoor.x1, -f.firstDoor.x0, u1],
                [f.secondDoor.x0, f.secondDoor.x1, u2]]) {
                box('trim', x0 - 0.1, x0, y, y + f.doorHeight, back - 0.03, back);
                box('trim', x1, x1 + 0.1, y, y + f.doorHeight, back - 0.03, back);
                box('trim', x0 - 0.1, x1 + 0.1, y + f.doorHeight, y + f.doorHeight + 0.12, back - 0.03, back);
            }
            for (const [x, y, z] of [[0, 3.6, 13.6], [0, 3.6, 19.5], [-6.5, u1 + 2.4, f.wallZ + 0.1], [6.5, u1 + 2.4, f.wallZ + 0.1],
                [-9.3, 3.0, 17.2], [9.3, 3.0, 17.2], [0, u2 + 2.0, f.wallZ + 0.1]]) {
                const lamp = BABYLON.MeshBuilder.CreateSphere('pWingLamp', { diameter: 0.18, segments: 8 }, this.scene);
                lamp.position.set(x, y, z);
                add('lamp', lamp);
            }

            finish('wall', 'paradisoFoyerWalls', mats.plaster, { collide: true, uv: 2.4 });
            const floor = finish('floor', 'paradisoFoyerFloors', mats.deck, { pickable: true, uv: 2 });
            const stair = finish('stair', 'paradisoStairs', mats.deck, { collide: true, pickable: true, uv: 2 });
            finish('nose', 'paradisoStairNosings', mats.trim);
            finish('iron', 'paradisoStairRails', mats.iron);
            finish('trim', 'paradisoFoyerTrim', mats.trim);
            finish('door', 'paradisoFoyerDoors', this._barWoodMaterial());
            finish('lamp', 'paradisoFoyerLamps', this._paradisoBulbMaterial());
            this._paradisoWingFloors = [floor, stair];

            for (const side of [-1, 1]) {
                const sign = this._paradisoSignPlane(`paradisoStairSign${side}`, 'BALKON \u2191', 1.0, 0.25);
                sign.position.set(side * (f.corridorHalfX - 0.02), 2.6, (f.stairZ0 + f.stairZ1) / 2);
                sign.rotation.y = side * Math.PI / 2;
                sign.parent = this._paradisoFoyerRoot;
            }
        },

        _paradisoSignPlane(name, text, width, height) {
            const sign = BABYLON.MeshBuilder.CreatePlane(name, { width, height }, this.scene);
            const texture = this._paradisoCanvasTexture(`${name}Art`, 512, 128, ctx => window.ParadisoArt.paintSign(ctx, 512, 128, text));
            // Babylon adds emissiveColor to the texture, so it stays black and the texture alone is shown.
            const material = this.materialFactory.createStandardMaterial(`${name}Mat`, {
                mutable: true, emissiveColor: [0, 0, 0], disableLighting: true
            });
            material.emissiveTexture = texture;
            sign.material = material;
            sign.isPickable = false;
            return sign;
        },

        /** An unlit, alpha-tested material for night-time exterior art. */
        _paradisoNightMaterial(name, width, height, paint, level = 0.9) {
            const texture = this._paradisoCanvasTexture(`${name}Art`, width, height, paint);
            texture.hasAlpha = true;
            const material = new BABYLON.StandardMaterial(name, this.scene);
            material.disableLighting = true;
            material.diffuseColor = BABYLON.Color3.White();
            material.diffuseTexture = texture;
            material.emissiveColor = new BABYLON.Color3(level, level, level);
            material.specularColor = BABYLON.Color3.Black();
            material.transparencyMode = BABYLON.Material.MATERIAL_ALPHATEST;
            material.alphaCutOff = 0.5;
            material.backFaceCulling = false;
            return material;
        },

        /** A vertical quad facing +z (towards the street), textured with the part of an image it covers. */
        _paradisoFacadeQuad(x0, x1, y0, y1, z, image) {
            const u = x => (image.x1 - x) / (image.x1 - image.x0);
            const v = y => (y - image.y0) / (image.y1 - image.y0);
            const mesh = new BABYLON.Mesh('pFacadeQuad', this.scene);
            const data = new BABYLON.VertexData();
            data.positions = [x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z];
            data.indices = [0, 2, 1, 0, 3, 2];
            data.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
            data.uvs = [u(x0), v(y0), u(x1), v(y0), u(x1), v(y1), u(x0), v(y1)];
            data.applyToMesh(mesh);
            return mesh;
        },

        _createParadisoFacade() {
            const P = window.PARADISO_VENUE, f = P.foyer, s = P.street;
            const { add, box, finish } = this._paradisoBuilder(this._paradisoStreetRoot);
            const z = f.frontZ + f.frontDepth + 0.02, door = f.frontDoorHalf;
            const image = { x0: -10.3, x1: 10.3, y0: s.y, y1: 20.5 };
            const material = this._paradisoNightMaterial('paradisoFacadeMat', 1024, 1056,
                ctx => window.ParadisoArt.paintFacade(ctx, 1024, 1056, image));
            add('front', this._paradisoFacadeQuad(image.x0, -door, image.y0, image.y1, z, image));
            add('front', this._paradisoFacadeQuad(door, image.x1, image.y0, image.y1, z, image));
            add('front', this._paradisoFacadeQuad(-door, door, f.frontDoorHeight, image.y1, z, image));
            add('front', this._paradisoFacadeQuad(-door, door, image.y0, 0, z - 0.01, image));
            finish('front', 'paradisoFacade', material, { collide: false });

            // Stone portal: columns, lintel and gable over the doors, plus the plinth and cornices that catch light.
            const stone = this.materialFactory.createStandardMaterial('paradisoStoneMat', {
                mutable: true, emissiveColor: [0.34, 0.28, 0.21], disableLighting: true
            });
            const dark = this.materialFactory.createStandardMaterial('paradisoBrickShadowMat', {
                mutable: true, emissiveColor: [0.12, 0.06, 0.04], disableLighting: true
            });
            for (const side of [-1, 1]) {
                const column = BABYLON.MeshBuilder.CreateCylinder('pPortalColumn', { diameter: 0.34, height: 3.2, tessellation: 10 }, this.scene);
                column.position.set(side * (door + 0.35), 1.6, z + 0.3);
                add('stone', column);
                box('stone', side * (door + 0.35) - 0.24, side * (door + 0.35) + 0.24, 3.2, 3.45, z, z + 0.55);
                box('stone', side * (door + 0.35) - 0.28, side * (door + 0.35) + 0.28, s.y, 0, z, z + 0.62);
                box('stone', side * 10.3 - (side > 0 ? 0.3 : 0), side * 10.3 + (side < 0 ? 0.3 : 0), s.y, 16.9, z - 0.05, z + 0.12);
                // The building's long side walls, seen from the street.
                box('side', side * 10.0 - 0.05, side * 10.0 + 0.05, s.y, 12.5, -12, z - 0.05);
            }
            box('stone', -door - 0.6, door + 0.6, 3.45, 3.85, z, z + 0.45);
            for (const side of [-1, 1]) {
                const slope = BABYLON.MeshBuilder.CreateBox('pGable', { width: 2.9, height: 0.22, depth: 0.45 }, this.scene);
                slope.position.set(side * 1.17, 5.05, z + 0.22);
                slope.rotation.z = -side * 0.62;
                add('stone', slope);
            }
            const arch = [];
            for (let i = 0; i <= 16; i++) {
                const a = Math.PI * i / 16;
                arch.push(V3(Math.cos(a) * (door - 0.05), 3.85 + Math.sin(a) * 1.55, z + 0.18));
            }
            add('stone', BABYLON.MeshBuilder.CreateTube('pPortalArch', { path: arch, radius: 0.14, tessellation: 8 }, this.scene));
            for (const y of [5.7, 11.4]) {
                box('stone', -10.3, -door - 1.3, y, y + 0.18, z - 0.02, z + 0.14);
                box('stone', door + 1.3, 10.3, y, y + 0.18, z - 0.02, z + 0.14);
            }
            finish('stone', 'paradisoStonework', stone);
            finish('side', 'paradisoSideBrick', dark);

            const sign = this._paradisoSignPlane('paradisoFrontSign', 'PARADISO', 3.4, 0.62);
            sign.position.set(0, 6.25, z + 0.06);
            sign.rotation.y = Math.PI;
            sign.parent = this._paradisoStreetRoot;
        },

        _createParadisoStreet() {
            const P = window.PARADISO_VENUE, f = P.foyer, s = P.street;
            const { add, box, finish } = this._paradisoBuilder(this._paradisoStreetRoot);
            const front = f.frontZ + f.frontDepth, y = s.y, half = s.halfX;

            // Entrance steps with stone cheeks.
            const steps = 4;
            for (let i = 0; i < steps; i++) {
                const z0 = s.stepsZ0 + i * (s.stepsZ1 - s.stepsZ0) / steps;
                const top = -(i + 0.5) * -y / steps;
                box('step', -s.stepsHalfX, s.stepsHalfX, y, top, z0, z0 + (s.stepsZ1 - s.stepsZ0) / steps);
            }
            for (const side of [-1, 1]) {
                box('cheek', side * s.stepsHalfX - 0.15, side * s.stepsHalfX + 0.15, y, 0.25, front, s.stepsZ1);
                const block = this._collisionBlock('paradisoStoopBlock', 0.3, 1.4, s.stepsZ1 - front, side * s.stepsHalfX,
                    y + 0.7, (front + s.stepsZ1) / 2);
                block.computeWorldMatrix(true);
            }

            const pavement = this._paradisoNightMaterial('paradisoPavementMat', 512, 512,
                ctx => window.ParadisoArt.paintPavement(ctx, 512), 0.75);
            const road = this._paradisoNightMaterial('paradisoRoadMat', 1024, 512,
                ctx => window.ParadisoArt.paintRoad(ctx, 1024, 512), 0.75);
            const tile = (key, z0, z1, uTiles, vTiles) => {
                const mesh = BABYLON.MeshBuilder.CreateGround('pStreetPart', { width: half * 2, height: z1 - z0 }, this.scene);
                mesh.position.set(0, y, (z0 + z1) / 2);
                const uvs = mesh.getVerticesData(BABYLON.VertexBuffer.UVKind);
                for (let i = 0; i < uvs.length; i += 2) { uvs[i] *= uTiles; uvs[i + 1] *= vTiles; }
                mesh.setVerticesData(BABYLON.VertexBuffer.UVKind, uvs);
                add(key, mesh);
            };
            for (const material of [pavement, road]) {
                material.diffuseTexture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
                material.diffuseTexture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            }
            tile('pavement', front, s.pavementZ, 16, 2);
            tile('road', s.pavementZ, s.roadZ, 4, 1);
            tile('pavement', s.roadZ, s.housesZ, 16, 1);

            const houses = this._paradisoNightMaterial('paradisoHousesMat', 1024, 1024,
                ctx => window.ParadisoArt.paintCanalHouses(ctx, 1024, 1024));
            // Four house designs side by side in one image, repeated along the far side of the street.
            let x = -half;
            for (let i = 0; x < half - 1; i++) {
                const design = (i * 3 + 1) % 4, width = 4.4 + (i % 3) * 0.5, height = 11.5 + ((i * 5) % 4) * 0.9;
                const quad = new BABYLON.Mesh('pHouseQuad', this.scene);
                const data = new BABYLON.VertexData();
                const u0 = design / 4, u1 = (design + 1) / 4;
                data.positions = [x, y, s.housesZ, x + width, y, s.housesZ, x + width, y + height, s.housesZ, x, y + height, s.housesZ];
                data.indices = [0, 1, 2, 0, 2, 3];
                data.normals = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
                data.uvs = [u0, 0, u1, 0, u1, 1, u0, 1];
                data.applyToMesh(quad);
                add('houses', quad);
                x += width;
            }

            const iron = this.materialFactory.createStandardMaterial('paradisoStreetIronMat', {
                mutable: true, emissiveColor: [0.035, 0.038, 0.042], disableLighting: true
            });
            const globe = this.materialFactory.createStandardMaterial('paradisoStreetGlobeMat', {
                mutable: true, emissiveColor: [1, 0.74, 0.42], disableLighting: true
            });
            for (const [lx, lz] of [[-14, 25.6], [-4.8, 25.9], [6.2, 25.9], [15, 25.6], [-10, 35], [11, 35]]) {
                const post = BABYLON.MeshBuilder.CreateCylinder('pLampPost', { diameterTop: 0.08, diameterBottom: 0.16, height: 3.6, tessellation: 8 }, this.scene);
                post.position.set(lx, y + 1.8, lz);
                add('iron', post);
                const lamp = BABYLON.MeshBuilder.CreateSphere('pStreetLamp', { diameter: 0.36, segments: 8 }, this.scene);
                lamp.position.set(lx, y + 3.75, lz);
                add('globe', lamp);
                const block = this._collisionBlock('paradisoLampBlock', 0.2, 2, 0.2, lx, y + 1, lz);
                block.computeWorldMatrix(true);
            }
            // Parked bicycles along the kerb.
            for (let i = 0; i < 9; i++) {
                const bx = (i < 5 ? -12 + i * 1.3 : 7.5 + (i - 5) * 1.35), bz = s.pavementZ - 0.45;
                for (const wx of [-0.52, 0.52]) {
                    const wheel = BABYLON.MeshBuilder.CreateTorus('pBikeWheel', { diameter: 0.66, thickness: 0.045, tessellation: 16 }, this.scene);
                    wheel.position.set(bx + wx, y + 0.34, bz);
                    wheel.rotation.x = Math.PI / 2;
                    add('iron', wheel);
                }
                for (const path of [[V3(-0.52, 0.34, 0), V3(-0.14, 0.82, 0), V3(0.34, 0.8, 0), V3(0.52, 0.34, 0)],
                    [V3(-0.14, 0.82, 0), V3(0.02, 0.34, 0), V3(0.34, 0.8, 0), V3(0.42, 1.02, 0)],
                    [V3(-0.52, 0.34, 0), V3(0.02, 0.34, 0)], [V3(-0.14, 0.82, 0), V3(-0.18, 0.96, 0)]]) {
                    add('iron', BABYLON.MeshBuilder.CreateTube('pBikeFrame', {
                        path: path.map(p => p.add(V3(bx, y, bz))), radius: 0.018, tessellation: 5
                    }, this.scene));
                }
            }
            for (const side of [-1, 1]) {
                box('iron', side * half - 0.05, side * half + 0.05, y, y + 1.1, front, s.housesZ);
                const block = this._collisionBlock('paradisoStreetEndBlock', 0.2, 2.2, s.housesZ - front, side * half, y + 1.1,
                    (front + s.housesZ) / 2);
                block.computeWorldMatrix(true);
            }
            const houseBlock = this._collisionBlock('paradisoHouseBlock', half * 2, 4, 0.2, 0, y + 2, s.housesZ + 0.1);
            houseBlock.computeWorldMatrix(true);

            const stoneMat = this.materialFactory.createStandardMaterial('paradisoStepMat', {
                mutable: true, emissiveColor: [0.2, 0.18, 0.16], disableLighting: true
            });
            const step = finish('step', 'paradisoEntranceSteps', stoneMat, { pickable: true });
            finish('cheek', 'paradisoStoopCheeks', this.materialFactory.createStandardMaterial('paradisoCheekMat', {
                mutable: true, emissiveColor: [0.27, 0.23, 0.18], disableLighting: true
            }));
            const paving = finish('pavement', 'paradisoPavement', pavement, { pickable: true });
            const roadMesh = finish('road', 'paradisoRoad', road, { pickable: true });
            finish('houses', 'paradisoCanalHouses', houses);
            finish('iron', 'paradisoStreetIron', iron);
            finish('globe', 'paradisoStreetGlobes', globe);
            this._paradisoStreetFloors = [step, paving, roadMesh];

            const sky = BABYLON.MeshBuilder.CreateSphere('paradisoSky', {
                diameter: 160, segments: 16, sideOrientation: BABYLON.Mesh.BACKSIDE
            }, this.scene);
            const skyMaterial = this._paradisoNightMaterial('paradisoSkyMat', 64, 512,
                ctx => window.ParadisoArt.paintNightSky(ctx, 64, 512), 1);
            skyMaterial.fogEnabled = false;
            sky.material = skyMaterial;
            sky.infiniteDistance = true;
            sky.isPickable = false;
            sky.applyFog = false;
            sky.parent = this._paradisoStreetRoot;

            // Light for the people on the pavement; the facade and street are unlit art.
            const light = this._createScopedAccent('paradisoStreetLight', V3(0, 3.4, 25.5),
                { intensity: 14, range: 16, diffuse: new BABYLON.Color3(1, 0.76, 0.52), group: 'paradiso' }, []);
            this._paradisoState.streetLight = light;
        }
    };

    window.ParadisoBuilding = ParadisoBuilding;
})();
