'use strict';

const CLUB_OPTICAL_SLABS = (() => {
    const deck = window.MezzanineLayout?.deck || { x0: -12.2, x1: -9.5, z0: -19, z1: -10.4, top: 3, thickness: 0.08 };
    const bar = window.VenueLayout?.bar?.counter || { xFront: 9.7, xBack: 10.5, z0: -13.6, z1: -6.2, top: 1.1 };
    return [
        { x0: deck.x0, x1: deck.x1, z0: deck.z0, z1: deck.z1, top: deck.top, bottom: deck.top - deck.thickness },
        { x0: -2, x1: 2, z0: -19, z1: -18, top: 1.42, bottom: 0.5 },
        { x0: bar.xFront - 0.08, x1: bar.xBack, z0: bar.z0, z1: bar.z1, top: bar.top, bottom: bar.top - 0.06 },
        { x0: -3, x1: 3, z0: -20, z1: -16, top: 0.5, bottom: 0 }
    ];
})();
window.VRClubOpticalSlabs = CLUB_OPTICAL_SLABS;
const MIRROR_CANDIDATES_PER_DRAW = 3;

/**
 * A ray that has reached the left wall's club face (x -12.25): if it goes through the restroom doorway it does not
 * stop there (there is no wall in an opening, so a spot drawn on that plane floats in mid-air). It carries on into the
 * restroom and lands on whichever face of that room it reaches first. Writes `out` and returns true, or returns false
 * when the ray misses the opening. Allocates nothing.
 */
function _mirrorRayIntoRestroom(ox, oy, oz, dx, dy, dz, out) {
    const door = ROOM_INTERIOR.restroomDoor;
    const room = typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.restroom;
    if (!door || !room || dx > -1e-6) return false;
    const z0 = door.z0 + door.frame, z1 = door.z1 - door.frame, top = door.height - door.frame * 0.5;
    // Both faces of the 0.5 m wall bound the opening.
    for (const planeX of [ROOM_INTERIOR.x.min, room.wallX]) {
        const k = (planeX - ox) / dx;
        const y = oy + dy * k, z = oz + dz * k;
        if (k <= 0 || y < 0 || y > top || z < z0 || z > z1) return false;
    }
    const inset = 0.02;
    let t = (room.farX + inset - ox) / dx;
    let nx = 1, ny = 0, nz = 0;
    if (dy > 1e-6) { const k = (room.height - inset - oy) / dy; if (k < t) { t = k; nx = 0; ny = -1; nz = 0; } }
    else if (dy < -1e-6) { const k = (inset - oy) / dy; if (k < t) { t = k; nx = 0; ny = 1; nz = 0; } }
    if (dz > 1e-6) { const k = (room.z1 - inset - oz) / dz; if (k < t) { t = k; nx = 0; ny = 0; nz = -1; } }
    else if (dz < -1e-6) { const k = (room.z0 + inset - oz) / dz; if (k < t) { t = k; nx = 0; ny = 0; nz = 1; } }
    if (!(t > 0)) return false;
    out.t = t;
    out.px = ox + dx * t; out.py = oy + dy * t; out.pz = oz + dz * t;
    out.nx = nx; out.ny = ny; out.nz = nz;
    return true;
}

/** Is this z on one of the concrete columns (which stand proud of the side walls)? */
function _onWallColumn(z) {
    const columns = ROOM_INTERIOR.columns;
    if (!columns) return false;
    for (let i = 0; i < columns.z.length; i++) if (Math.abs(z - columns.z[i]) <= columns.halfWidth) return true;
    return false;
}

class VRClubEffects extends VRClubFixtures {
    createLights() {
        
        // Ambient light - brighter for better visibility in VR and desktop
        this.lightFactory.getPreset('ambient', 'ambient');
        
        // Skip inline spotlight creation if using modular system
        if (this.useModularSystems && this.systems.spotlight && this.venueId !== 'gashouder') {
            log.info('⏭️ Skipping inline spotlight creation (using modular SpotlightSystem)');
            
            // Initialize color tracking (still needed for VJ controls)
            const spotColors = [
                new BABYLON.Color3(1, 0, 0),      // Red
                new BABYLON.Color3(0, 0, 1),      // Blue
                new BABYLON.Color3(0, 1, 0),      // Green
                new BABYLON.Color3(1, 0, 1),      // Magenta
                new BABYLON.Color3(1, 1, 0),      // Yellow
                new BABYLON.Color3(0, 1, 1),      // Cyan
                new BABYLON.Color3(1, 0.5, 0),    // Orange
                new BABYLON.Color3(0.5, 0, 1),    // Purple
                new BABYLON.Color3(1, 1, 1)       // White
            ];
            this.currentSpotColor.copyFrom(spotColors[0]);
            this.previousSpotColor.copyFrom(spotColors[0]);
            this.targetSpotColor = spotColors[0];
            this.spotColorIndex = 0;
            this.lastColorChange = 0;
            this.spotColorList = spotColors;
            
            // LED wall backlight
            const ledLight = new BABYLON.PointLight("ledLight", new BABYLON.Vector3(0, 4, -25), this.scene);
            ledLight.diffuse = new BABYLON.Color3(0.8, 0.8, 1.0);
            ledLight.intensity = 10;
            ledLight.range = 25;
            ledLight.setEnabled(false);
            
            return; // Skip rest of inline spotlight creation
        }
        
        // === LEGACY INLINE SPOTLIGHT CREATION (when modular systems disabled) ===
        // Spotlights mounted on truss (moving heads)
        this.spotlights = [];
        // NOCTURNE's six heads use the three main trusses; venue-specific rigs provide
        // their own positions and counts through gashouderLighting.
        const sideX = CLUB_POSITIONS.sideTrussX;
        const mountY = (this.gashouderLighting || this.paradisoRig)?.mountY ?? 7.8;
        const spotPositions = (this.gashouderLighting || this.paradisoRig)?.fixturePositions || [
            { x: -sideX, z: -8 },   // Left on truss1 (front)
            { x: -sideX, z: -12 },  // Left on truss2 (middle)
            { x: -sideX, z: -16 },  // Left on truss3 (back)
            { x: sideX, z: -8 },    // Right on truss1 (front)
            { x: sideX, z: -12 },   // Right on truss2 (middle)
            { x: sideX, z: -16 }    // Right on truss3 (back)
        ];
        
        const spotColors = [
            new BABYLON.Color3(1, 0, 0),      // Red
            new BABYLON.Color3(0, 0, 1),      // Blue
            new BABYLON.Color3(0, 1, 0),      // Green
            new BABYLON.Color3(1, 0, 1),      // Magenta
            new BABYLON.Color3(1, 1, 0),      // Yellow
            new BABYLON.Color3(0, 1, 1),      // Cyan
            new BABYLON.Color3(1, 0.5, 0),    // Orange
            new BABYLON.Color3(0.5, 0, 1),    // Purple
            new BABYLON.Color3(1, 1, 1)       // White
        ];
        
        // Track current color for all lights (changes periodically)
        this.currentSpotColor.copyFrom(spotColors[0]);
        this.previousSpotColor.copyFrom(spotColors[0]);
        this.targetSpotColor = spotColors[0];
        this.spotColorIndex = 0;
        this.lastColorChange = 0;
        
        // Shared source-to-surface opacity falloff for a clean shaft through haze.
        if (!this._beamGradientTexture) {
            const gradH = 256;
            const gradCanvas = document.createElement('canvas');
            gradCanvas.width = 64;
            gradCanvas.height = gradH;
            const gCtx = gradCanvas.getContext('2d');
            
            const beamGrad = gCtx.createLinearGradient(0, 0, 0, gradH);
            beamGrad.addColorStop(0.0, 'rgba(255,255,255,0.35)');
            beamGrad.addColorStop(0.18, 'rgba(255,255,255,0.25)');
            beamGrad.addColorStop(0.55, 'rgba(255,255,255,0.42)');
            beamGrad.addColorStop(1.0, 'rgba(255,255,255,1)');
            
            gCtx.fillStyle = beamGrad;
            gCtx.fillRect(0, 0, gradCanvas.width, gradH);
            
            this._beamGradientTexture = new BABYLON.DynamicTexture("beamGradient", gradCanvas, this.scene, false);
            this._beamGradientTexture.hasAlpha = true;
            this._beamGradientTexture.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
            this._beamGradientTexture.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
            this._beamGradientTexture.update();
        }
        
        spotPositions.forEach((pos, i) => {
            // Get fixture data if available
            const fixtureData = this.trussLights ? this.trussLights[i] : null;
            const head = fixtureData ? fixtureData.head : null;
            const yoke = fixtureData ? fixtureData.yoke : null;
            const posMountY = Number.isFinite(pos.y) ? pos.y : mountY;
            const spotRange = this.gashouderLighting ? 46 : 25;
            const beamFloorDiameter = this.gashouderLighting ? 2.6 : 2.0;

            // Spotlight from truss position - MATCH FIXTURE POSITION (y: 7.3)
            const spot = new BABYLON.SpotLight("spot" + i,
                new BABYLON.Vector3(pos.x, posMountY - 0.5, pos.z),
                new BABYLON.Vector3(0, -1, 0),           // Initial direction
                Math.PI / 6,                              // Narrower cone for focused beams
                5,                                        // Sharper falloff
                this.scene
            );
            // Keep enough chroma in the real light to illuminate materials, not only the
            // additive beam mesh. Intensity remains the photometric dimmer.
            spot.diffuse = this.currentSpotColor.scale(0.40);
            spot.specular = this.currentSpotColor; // Specular for floor reflections
            spot.intensity = 30;
            spot.range = spotRange;

            // No shadow generator. With maxSimultaneousLights = 3 (4 on Quest), every lit
            // material takes ambient + spot0 + spot1 from `scene.lights` order, so the
            // shadow maps this file used to give spot2/spot5 were rendered every frame
            // (1024², ~134 casters each) and sampled by no material at all.
            
            // Enabled for life and dimmed by intensity. Enabling or disabling a light
            // changes the light slots of every lit material: each cue change recompiled
            // 17-20 shader variants (measured 0.4-1.1 s freezes), and each toggle walked
            // the scene. The animation loop drives intensity to 0 when a spot is off.
            spot.intensity = 0;
            
            // Create physics-accurate radial gradient texture (reuse across all pools)
            if (!this._poolGradientTexture) {
                const gradientSize = 512; // High resolution for smooth physics-based falloff
                const gradientCanvas = document.createElement('canvas');
                gradientCanvas.width = gradientSize;
                gradientCanvas.height = gradientSize;
                const ctx = gradientCanvas.getContext('2d');
                
                const gradient = ctx.createRadialGradient(
                    gradientSize/2, gradientSize/2, 0,
                    gradientSize/2, gradientSize/2, gradientSize/2
                );
                
                const hotSpotSize = 0.12; // 12% of radius is hot spot
                const fieldSize = 0.55;   // 55% is field angle
                
                gradient.addColorStop(0, 'rgba(255, 255, 255, 1.0)');      // Center peak
                gradient.addColorStop(hotSpotSize * 0.5, 'rgba(255, 255, 255, 0.98)'); // Gaussian plateau
                gradient.addColorStop(hotSpotSize, 'rgba(255, 255, 255, 0.85)');  // Hot spot edge
                gradient.addColorStop(0.25, 'rgba(255, 255, 255, 0.55)');  // Field region (1/r² starts)
                gradient.addColorStop(fieldSize, 'rgba(255, 255, 255, 0.22)');  // Field edge
                gradient.addColorStop(0.75, 'rgba(255, 255, 255, 0.08)');  // Penumbra (soft scatter)
                gradient.addColorStop(0.90, 'rgba(255, 255, 255, 0.02)');  // Fresnel edge scatter
                gradient.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');    // Full transparency
                
                ctx.fillStyle = gradient;
                ctx.fillRect(0, 0, gradientSize, gradientSize);
                
                this._poolGradientTexture = new BABYLON.DynamicTexture("poolGradient", gradientCanvas, this.scene, false);
                this._poolGradientTexture.hasAlpha = true;
                this._poolGradientTexture.update();
            }

            const batchedSpots = Boolean(this.gashouderLighting);
            let beam, beamMat;
            if (batchedSpots) {
                beamMat = {
                    emissiveColor: this.currentSpotColor.clone(),
                    alpha: 0.18,
                    clipPlane4: new BABYLON.Plane(0, -1, 0, 0.01)
                };
                beam = new BABYLON.TransformNode("spotBeam" + i, this.scene);
                beam.position = new BABYLON.Vector3(pos.x, 4, pos.z);
                beam.rotationQuaternion = BABYLON.Quaternion.Identity();
                beam.material = beamMat;
                beam.visibility = 1.0;
                beam.renderingGroupId = 1;

            } else {
                // SPOTLIGHT BEAM - Cone that extends FROM fixture DOWN to floor/wall
                beam = BABYLON.MeshBuilder.CreateCylinder("spotBeam" + i, {
                    diameterTop: beamFloorDiameter,
                    diameterBottom: 0.25,
                    height: 1,
                    tessellation: 12,
                    cap: BABYLON.Mesh.NO_CAP
                }, this.scene);
                beam.position = new BABYLON.Vector3(pos.x, 4, pos.z);
                beam.rotationQuaternion = BABYLON.Quaternion.Identity();
                beam.isPickable = false;

                beamMat = new BABYLON.StandardMaterial("spotBeamMat" + i, this.scene);
                beamMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
                beamMat.specularColor = new BABYLON.Color3(0, 0, 0);
                beamMat.emissiveColor = this.currentSpotColor.clone();
                if (this._beamGradientTexture) beamMat.opacityTexture = this._beamGradientTexture;
                beamMat.alpha = 0.18;
                beamMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
                beamMat.backFaceCulling = false;
                beamMat.disableLighting = true;
                beamMat.useAlphaFromDiffuseTexture = false;
                beamMat.emissiveFresnelParameters = new BABYLON.FresnelParameters();
                beamMat.emissiveFresnelParameters.leftColor = BABYLON.Color3.Black();
                beamMat.emissiveFresnelParameters.rightColor = BABYLON.Color3.White();
                beamMat.emissiveFresnelParameters.bias = 0;
                beamMat.emissiveFresnelParameters.power = 2;
                beamMat.disableDepthWrite = true;
                beamMat.fogEnabled = false;
                beamMat.separateCullingPass = false;
                beamMat.needDepthPrePass = false;
                beamMat.zOffset = 0;
                beamMat.clipPlane4 = new BABYLON.Plane(0, -1, 0, 0.01);
                beam.material = beamMat;
                beam.visibility = 1.0;
                beam.renderingGroupId = 1;
            }

            const lightPool = BABYLON.MeshBuilder.CreateDisc("lightPool" + i, {
                radius: 1.0,
                tessellation: 32
            }, this.scene);
            lightPool.rotation.x = Math.PI / 2;
            lightPool.position = new BABYLON.Vector3(pos.x, 0.01, pos.z - 5);
            lightPool.isPickable = false;

            const poolMat = new BABYLON.StandardMaterial("poolMat" + i, this.scene);
            poolMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
            poolMat.specularColor = new BABYLON.Color3(0, 0, 0);
            poolMat.emissiveColor = this.currentSpotColor.clone();
            poolMat.opacityTexture = this._poolGradientTexture;
            poolMat.alpha = 0.9;
            poolMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
            poolMat.disableLighting = true;
            poolMat.backFaceCulling = false;
            poolMat.disableDepthWrite = true;
            poolMat.fogEnabled = false;
            poolMat.depthFunction = BABYLON.Constants.LEQUAL;
            lightPool.material = poolMat;
            lightPool.renderingGroupId = 0;

            const lightPoolGlow = BABYLON.MeshBuilder.CreateDisc("lightPoolGlow" + i, {
                radius: 1.5,
                tessellation: 32
            }, this.scene);
            lightPoolGlow.rotation.x = Math.PI / 2;
            lightPoolGlow.position = new BABYLON.Vector3(pos.x, 0.005, pos.z - 5);
            lightPoolGlow.isPickable = false;

            const poolGlowMat = new BABYLON.StandardMaterial("poolGlowMat" + i, this.scene);
            poolGlowMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
            poolGlowMat.emissiveColor = this.currentSpotColor.scale(0.5);
            poolGlowMat.opacityTexture = this._poolGradientTexture;
            poolGlowMat.alpha = 0.25;
            poolGlowMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
            poolGlowMat.disableLighting = true;
            poolGlowMat.backFaceCulling = false;
            poolGlowMat.disableDepthWrite = true;
            poolGlowMat.fogEnabled = false;
            lightPoolGlow.material = poolGlowMat;
            lightPoolGlow.renderingGroupId = 1;

            const beamGlow = null;
            const beamGlowMat = null;
            const lightPoolCore = null;
            const poolCoreMat = null;
            
            // Crossed ribbons form one fan in the same local space as the ordinary cone.
            let prism, prismMat;
            if (batchedSpots) {
                prismMat = {
                    emissiveColor: this.currentSpotColor.clone(),
                    alpha: 0,
                    clipPlane4: beamMat.clipPlane4
                };
                prism = new BABYLON.TransformNode("spotPrism" + i, this.scene);
                prism.position = new BABYLON.Vector3(pos.x, 4, pos.z);
                prism.rotationQuaternion = BABYLON.Quaternion.Identity();
                prism.material = prismMat;
                prism.isVisible = false;
                prism.visibility = 0;
                prism.renderingGroupId = beam.renderingGroupId;
            } else {
                prism = new BABYLON.Mesh("spotPrism" + i, this.scene);
                VRClubEffects._buildSpotPrismVertexData().applyToMesh(prism);
                prism.hasVertexAlpha = true;
                prismMat = new BABYLON.StandardMaterial("spotPrismMat" + i, this.scene);
                prismMat.diffuseColor = BABYLON.Color3.Black();
                prismMat.specularColor = BABYLON.Color3.Black();
                prismMat.emissiveColor = this.currentSpotColor.clone();
                prismMat.opacityTexture = this._beamGradientTexture;
                prismMat.alpha = 0;
                prismMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
                prismMat.backFaceCulling = false;
                prismMat.disableLighting = true;
                prismMat.disableDepthWrite = true;
                prismMat.fogEnabled = false;
                prismMat.clipPlane4 = beamMat.clipPlane4;
                prism.material = prismMat;
                prism.rotationQuaternion = BABYLON.Quaternion.Identity();
                prism.isPickable = false;
                prism.isVisible = false;
                prism.renderingGroupId = beam.renderingGroupId;
            }
            
            // === HYPERREALISTIC POOL LIGHT ===
            // DISABLED: Pool lights (PointLights) caused shader uniform buffer overflow
            // With 6 spotlights + 6 pool lights + ambient + LED = 14+ lights
            // WebGL2 only supports ~12 uniform buffers for PBR materials
            // The visual pool meshes still create the light pool effect on the floor
            // Real illumination comes from the SpotLights which are more efficient
            const poolLight = null; // Disabled for performance - was causing shader compilation errors
            
            // PERFORMANCE: Shadows and pool lights disabled for better FPS
            
            this.spotlights.push({
                light: spot,
                beam: beam,
                beamMat: beamMat,
                beamGlow: beamGlow,
                beamGlowMat: beamGlowMat,
                lightPool: lightPool,
                poolMat: poolMat,
                poolLight: poolLight, // NEW: Actual light for surface illumination
                lightPoolCore: lightPoolCore,
                poolCoreMat: poolCoreMat,
                lightPoolGlow: lightPoolGlow,
                poolGlowMat: poolGlowMat,
                prism: prism,
                prismMat: prismMat,
                fixture: fixtureData ? fixtureData.fixture : null,
                head: head,
                yoke: yoke,
                lens: fixtureData ? fixtureData.lens : null,
                bezel: fixtureData ? fixtureData.bezel : null,
                lensMat: fixtureData ? fixtureData.lensMat : null,
                basePos: new BABYLON.Vector3(pos.x, posMountY - 0.5, pos.z),
                beamFloorDiameter,
                rigRole: pos.role || 'ring',
                rigAngle: Number.isFinite(pos.angle) ? pos.angle : Math.atan2(pos.x, pos.z),
                rigGroup: Number.isInteger(pos.group) ? pos.group : (i % 6),
                phase: i * (Math.PI * 2 / spotPositions.length),
                speed: 0.8,
                color: this.currentSpotColor,
                index: i
            });
        });
        
        this.spotColorList = spotColors;
        if (this.gashouderLighting && this.spotlights.length > 0) {
            this._createSpotRenderBatch(this.spotlights.length, this.spotlights[0].beamFloorDiameter || 2.6);
        }
        
        // LED wall backlight
        const ledLight = new BABYLON.PointLight("ledLight", new BABYLON.Vector3(0, 4, -25), this.scene);
        ledLight.diffuse = new BABYLON.Color3(0.8, 0.8, 1.0);
        ledLight.intensity = 10;
        ledLight.range = 25;
        ledLight.setEnabled(false); // Start disabled - LED wall light controlled by ledWallActive
        
    }

    static _buildSpotPrismVertexData() {
        const positions = [], uvs = [], indices = [], colors = [], rayCenters = [];
        for (let ray = 0; ray < 13; ray++) {
            const ring = ray === 0 ? 0 : (ray <= 4 ? 0.38 : 0.8);
            const count = ray <= 4 ? 4 : 8;
            const angle = ray === 0 ? 0 : ((ray <= 4 ? ray - 1 : ray - 5) * Math.PI * 2 / count);
            const x = ring * Math.cos(angle), z = ring * Math.sin(angle);
            rayCenters.push([x, z]);
            for (let plane = 0; plane < 2; plane++) {
                const wx = plane === 0 ? 0.045 : 0;
                const wz = plane === 1 ? 0.045 : 0;
                const base = positions.length / 3;
                positions.push(x * 0.14 - wx * 0.33, -0.5, z * 0.14 - wz * 0.33,
                    x * 0.14 + wx * 0.33, -0.5, z * 0.14 + wz * 0.33,
                    x + wx, 0.5, z + wz, x - wx, 0.5, z - wz);
                uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
                for (let vertex = 0; vertex < 4; vertex++) colors.push(1, 1, 1, 1);
                indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            }
        }
        // Feather each shaft into its neighbours without another mesh or material.
        for (const [x, z] of rayCenters) {
            for (let plane = 0; plane < 2; plane++) {
                const base = positions.length / 3;
                for (let column = 0; column < 5; column++) {
                    const across = (column - 2) / 2;
                    const dx = plane === 0 ? across * 0.45 : 0;
                    const dz = plane === 1 ? across * 0.45 : 0;
                    const alpha = 0.6 * (1 - Math.abs(across));
                    positions.push(x * 0.14 + dx * 0.035, -0.5, z * 0.14 + dz * 0.035,
                        x + dx, 0.5, z + dz);
                    uvs.push(column / 4, 0, column / 4, 1);
                    colors.push(1, 1, 1, alpha, 1, 1, 1, alpha);
                }
                for (let column = 0; column < 4; column++) {
                    const v = base + column * 2;
                    indices.push(v, v + 2, v + 3, v, v + 3, v + 1);
                }
            }
        }
        const prismData = new BABYLON.VertexData();
        prismData.positions = positions;
        prismData.uvs = uvs;
        prismData.indices = indices;
        prismData.colors = colors;
        prismData.normals = [];
        BABYLON.VertexData.ComputeNormals(positions, indices, prismData.normals);
        return prismData;
    }

    _configureLaserBeamGPU(batch) {
        const engine = this.scene.getEngine();
        if (!(engine.webGLVersion >= 2) || !engine.getCaps().instancedArrays || !BABYLON.MaterialPluginBase) return;
        try {
            const count = batch.count, segments = batch.segments;
            const data = new BABYLON.VertexData();
            data.positions = []; data.normals = []; data.uvs = []; data.colors = []; data.indices = [];
            for (let segment = 0; segment < segments; segment++) {
                const v = segment * 4, t0 = segment / segments, t1 = (segment + 1) / segments;
                data.positions.push(-1, t0, 0, 1, t0, 0, 1, t1, 0, -1, t1, 0);
                data.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
                data.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
                data.colors.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
                data.indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
            }
            data.applyToMesh(batch.mesh);
            const matrices = new Float32Array(count * 16);
            for (let i = 0; i < count; i++) matrices[i * 16] = matrices[i * 16 + 5] = matrices[i * 16 + 10] = matrices[i * 16 + 15] = 1;
            const gpu = batch.gpu = {
                origins: new Float32Array(count * 4), directions: new Float32Array(count * 4),
                base: 0, pixelAngle: 0, error: null
            };
            batch.mesh.thinInstanceSetBuffer('matrix', matrices, 16, true);
            batch.mesh.thinInstanceSetBuffer('gashouderLaserOrigin', gpu.origins, 4, false);
            batch.mesh.thinInstanceSetBuffer('gashouderLaserDirection', gpu.directions, 4, false);
            batch.mesh.thinInstanceCount = count;
            new class extends BABYLON.MaterialPluginBase {
                constructor() {
                    super(batch.material, 'GashouderLaserRibbon', 215, undefined, true, true);
                    this.doNotSerialize = true;
                }
                getAttributes(attributes) {
                    attributes.push('gashouderLaserOrigin', 'gashouderLaserDirection');
                }
                getUniforms() {
                    return { externalUniforms: ['gashouderLaserView', 'gashouderLaserLevel'] };
                }
                bindForSubMesh(_buffer, scene, _engine, subMesh) {
                    const camera = scene._forcedViewPosition || scene._mirroredCameraPosition ||
                        scene.activeCamera?.globalPosition || scene.activeCamera?.position;
                    subMesh.effect.setFloat4('gashouderLaserView', camera?.x || 0, camera?.y || 0, camera?.z || 0, gpu.pixelAngle);
                    subMesh.effect.setFloat2('gashouderLaserLevel', gpu.base, camera ? 1 : 0);
                }
                getCustomCode(shaderType) {
                    if (shaderType !== 'vertex') return null;
                    return {
                        CUSTOM_VERTEX_DEFINITIONS: `
                            attribute vec4 gashouderLaserOrigin;
                            attribute vec4 gashouderLaserDirection;
                            uniform vec4 gashouderLaserView;
                            uniform vec2 gashouderLaserLevel;
                            float gashouderLaserAlpha;
                        `,
                        CUSTOM_VERTEX_UPDATE_POSITION: `
                            vec3 laserDir = gashouderLaserDirection.xyz;
                            float laserLength = gashouderLaserOrigin.w * position.y;
                            vec3 laserPoint = gashouderLaserOrigin.xyz + laserDir * laserLength;
                            float laserCore = (0.004 + 0.0015 * laserLength) * 8.0;
                            float laserWidth = laserCore;
                            float laserAlpha = gashouderLaserLevel.x *
                                exp(-clamp(gashouderLaserDirection.w, 0.0, 3.0) * 0.28 - 0.011 * laserLength);
                            vec3 laserSide = vec3(laserDir.z, 0.0, -laserDir.x);
                            if (gashouderLaserLevel.y > 0.5) {
                                vec3 ray = laserPoint - gashouderLaserView.xyz;
                                float distanceToEye = max(0.05, length(ray));
                                laserWidth = max(laserCore, distanceToEye * gashouderLaserView.w * 7.0);
                                laserAlpha *= sqrt(max(0.12, laserCore / laserWidth));
                                float cosine = -dot(laserDir, ray) / distanceToEye;
                                float denominator = 1.2025 - 0.9 * cosine;
                                float phase = (1.2025 * sqrt(1.2025)) / (denominator * sqrt(denominator));
                                laserAlpha *= clamp(0.45 + 0.55 * phase, 0.6, 2.4);
                                laserSide = cross(laserDir, ray);
                            }
                            float sideLength = length(laserSide);
                            laserSide = sideLength < 0.000001 ? vec3(1.0, 0.0, 0.0) : laserSide / sideLength;
                            positionUpdated = laserPoint + laserSide * (position.x * laserWidth * 0.5);
                            gashouderLaserAlpha = min(1.0, laserAlpha);
                        `,
                        CUSTOM_VERTEX_MAIN_END: 'vColor = vec4(1.0, 1.0, 1.0, gashouderLaserAlpha);'
                    };
                }
            }();
            batch.material.onError = (_effect, errors) => { gpu.error = new Error(errors); };
        } catch (error) {
            this._restoreLaserBeamCPU(batch, error);
        }
    }

    _restoreLaserBeamCPU(batch, error) {
        const old = batch.material;
        const mat = this.materialFactory.createStandardMaterial('laser_beamsMat', {
            mutable: true, diffuseColor: [0, 0, 0], specularColor: [0, 0, 0],
            emissiveColor: old.emissiveColor, opacityTexture: old.opacityTexture, disableLighting: true
        });
        mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        mat.backFaceCulling = false;
        mat.disableDepthWrite = true;
        mat.fogEnabled = false;
        for (const kind of ['matrix', 'gashouderLaserOrigin', 'gashouderLaserDirection']) batch.mesh.thinInstanceSetBuffer(kind, null);
        batch.mesh.thinInstanceCount = 0;
        batch.cpuGeometry.applyToMesh(batch.mesh, true);
        batch.mesh.material = batch.material = mat;
        batch.gpu = null;
        if (!batch.isCanopy) {
            for (const laser of this.lasers || []) for (const beam of laser.beams) {
                beam.mesh = batch.mesh;
                beam.material = mat;
            }
        }
        old.dispose(false, false);
        this._laserGeometryReady = false;
        console.warn('Gashouder GPU laser ribbons unavailable; standard ribbons restored.', error);
        if (this.showErrorMessage) this.showErrorMessage('GPU lasers unavailable. Standard laser lighting restored.');
    }

    _ensureLaserFlareTexture() {
        if (this._laserFlareTex) return this._laserFlareTex;
        const flareTex = new BABYLON.DynamicTexture('laserApertureFlareTex', { width: 128, height: 128 }, this.scene, false);
        const fctx = flareTex.getContext();
        const img = fctx.createImageData(128, 128);
        for (let y = 0; y < 128; y++) {
            const dy = (y + 0.5) / 64 - 1;
            for (let x = 0; x < 128; x++) {
                const dx = (x + 0.5) / 64 - 1;
                const r = Math.hypot(dx, dy);
                // Smoothly taper to exact 0 at r = 1 so billboard quad edges never clip or show a boundary
                const edgeFade = r >= 1 ? 0 : (1 - r * r) * (1 - r * r);
                const radial = Math.exp(-r * r * 20) + 0.28 * Math.exp(-r * r * 6.2);
                const hSpike = Math.exp(-Math.abs(dy) * 28) * Math.exp(-Math.abs(dx) * 3.4) * 0.68;
                const vSpike = Math.exp(-Math.abs(dx) * 30) * Math.exp(-Math.abs(dy) * 4.0) * 0.50;
                const dSpike = (Math.exp(-Math.abs(dx - dy) * 26) + Math.exp(-Math.abs(dx + dy) * 26)) *
                    Math.exp(-r * 4.8) * 0.24;
                const a = Math.min(1, (radial + hSpike + vSpike + dSpike) * edgeFade);
                const o = (y * 128 + x) * 4;
                // Pure neutral white-luminance starburst so material emissiveColor tints any diode wavelength cleanly
                const hot = Math.min(1, 0.72 + 0.28 * Math.exp(-r * r * 24));
                const v = Math.round(255 * hot);
                img.data[o] = v;
                img.data[o + 1] = v;
                img.data[o + 2] = v;
                img.data[o + 3] = Math.round(255 * a);
            }
        }
        fctx.putImageData(img, 0, 0);
        flareTex.update();
        flareTex.hasAlpha = true;
        this._laserFlareTex = flareTex;
        return flareTex;
    }

    _createLaserCoreAndFlares(totalBeams) {
        if (this.laserCoreBatch || !this.lasers?.length) return;
        const gashouder = Boolean(this.gashouderLighting);
        const coreBatch = this._createLaserBeamBatch(totalBeams, gashouder ? 3 : 1);
        coreBatch.mesh.name = 'laser_beams_core';
        coreBatch.material.name = 'laser_beams_coreMat';
        this.laserCoreBatch = coreBatch;
        this._laserCoreColorBuf = new BABYLON.Color3(1, 1, 1);

        const flareTex = this._ensureLaserFlareTexture();
        const flareMat = this.materialFactory.createStandardMaterial('laserApertureFlareMat', {
            mutable: true,
            diffuseColor: [0, 0, 0],
            specularColor: [0, 0, 0],
            emissiveColor: [0, 0, 0],
            emissiveTexture: flareTex,
            opacityTexture: flareTex,
            disableLighting: true
        });
        flareMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        flareMat.backFaceCulling = false;
        flareMat.disableDepthWrite = true;
        flareMat.fogEnabled = false;

        const flareSource = BABYLON.MeshBuilder.CreatePlane('laserApertureFlare0', {
            size: gashouder ? 1.1 : 0.8
        }, this.scene);
        flareSource.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
        flareSource.isPickable = false;
        flareSource.renderingGroupId = 1;
        flareSource.material = flareMat;
        if (this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(flareSource);

        const flares = [];
        for (let i = 0; i < this.lasers.length; i++) {
            const flare = i === 0 ? flareSource : flareSource.createInstance(`laserApertureFlare${i}`);
            flare.position.copyFrom(this.lasers[i].originPos);
            flare.position.y -= 0.02;
            flare.isPickable = false;
            flare.renderingGroupId = 1;
            flare.setEnabled(false);
            if (i > 0 && this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(flare);
            flares.push(flare);
        }
        this._laserFlares = flares;
        this._laserFlareMat = flareMat;
        this._laserFlareColorBuf = new BABYLON.Color3(0, 0, 0);
    }

    _laserCanopyMounts() {
        // A venue with its own stage publishes where its projectors stand.
        if (this.paradisoRig?.canopyMounts) return this.paradisoRig.canopyMounts;
        const gashouder = Boolean(this.gashouderLighting);
        if (gashouder) {
            const stage = this.venueConfig?.stage || window.GASHOUDER_VENUE?.stage
                || { height: 1.8, z: -19.5, depth: 9 };
            const deckY = stage.height + 0.025;
            const totemZ = stage.z - stage.depth / 2 + 0.65;
            const xs = [-7.8, -3.9, 0, 3.9, 7.8];
            const heights = [2.05, 2.2, 2.38, 2.2, 2.05];
            return xs.map((x, i) => ({
                x,
                deckY,
                z: totemZ,
                totemH: heights[i],
                housingY: deckY + heights[i] + 0.14,
                apertureY: deckY + heights[i] + 0.14,
                apertureZ: totemZ + 0.21
            }));
        }
        const deckY = 0.52;
        const totemZ = -19.65;
        const xs = [-2.75, 0, 2.75];
        const heights = [2.1, 2.42, 2.1];
        return xs.map((x, i) => ({
            x,
            deckY,
            z: totemZ,
            totemH: heights[i],
            housingY: deckY + heights[i] + 0.14,
            apertureY: deckY + heights[i] + 0.14,
            apertureZ: totemZ + 0.21
        }));
    }

    _gashouderLaserSheetMounts() {
        const mounts = this._laserCanopyMounts();
        return [mounts[0], mounts[mounts.length - 1]].map(m => {
            const x = m.x + Math.sign(m.x) * 0.56;
            return {
                x,
                y: m.deckY + m.totemH + 0.20,
                z: m.z + 0.40,
                yaw: Math.atan2(-x, -(m.z + 0.40))
            };
        });
    }

    _ensureLaserCanopyStageHardware() {
        if (this._laserCanopyStageHardware || !this.scene) return null;
        if ((this.venueId === 'gashouder' || this.gashouderLighting) && !this.scene.getMeshByName('gashouderMainStage') &&
            this.gashouderPreset === 'architectural') return null;
        const mounts = this._laserCanopyMounts();
        const metalParts = [];
        const trussParts = [];
        const housingParts = [];
        const emitterMat = this.materialFactory.createStandardMaterial('stageCanopyLaserLensMat', {
            mutable: true,
            diffuseColor: [0.02, 0.03, 0.02],
            specularColor: [0.2, 0.25, 0.2],
            emissiveColor: [0, 0, 0],
            disableLighting: true
        });
        const emitters = [];

        mounts.forEach((m, i) => {
            // Heavy steel base plate bolted onto the stage deck
            const basePlate = BABYLON.MeshBuilder.CreateBox(`stageLaserBase_${i}`, {
                width: 0.52, height: 0.028, depth: 0.52
            }, this.scene);
            basePlate.position.set(m.x, m.deckY + 0.014, m.z);
            metalParts.push(basePlate);

            // Vertical dual-upright box-truss totem column (4 corner chords + top cap plate)
            const colHalf = 0.11;
            for (const cx of [-colHalf, colHalf]) {
                for (const cz of [-colHalf, colHalf]) {
                    const chord = BABYLON.MeshBuilder.CreateCylinder(`stageLaserChord_${i}_${cx}_${cz}`, {
                        diameter: 0.036, height: m.totemH, tessellation: 8
                    }, this.scene);
                    chord.position.set(m.x + cx, m.deckY + 0.028 + m.totemH / 2, m.z + cz);
                    trussParts.push(chord);
                }
            }
            const rungCount = Math.max(3, Math.round(m.totemH / 0.48));
            for (let r = 1; r <= rungCount; r++) {
                const ry = m.deckY + 0.028 + (m.totemH * r) / (rungCount + 0.4);
                for (const cz of [-colHalf, colHalf]) {
                    const hRung = BABYLON.MeshBuilder.CreateBox(`stageLaserRungX_${i}_${r}_${cz}`, {
                        width: colHalf * 2, height: 0.022, depth: 0.022
                    }, this.scene);
                    hRung.position.set(m.x, ry, m.z + cz);
                    trussParts.push(hRung);
                }
                for (const cx of [-colHalf, colHalf]) {
                    const dRung = BABYLON.MeshBuilder.CreateBox(`stageLaserRungZ_${i}_${r}_${cx}`, {
                        width: 0.022, height: 0.022, depth: colHalf * 2
                    }, this.scene);
                    dRung.position.set(m.x + cx, ry, m.z);
                    trussParts.push(dRung);
                }
            }

            const topPlate = BABYLON.MeshBuilder.CreateBox(`stageLaserTopPlate_${i}`, {
                width: 0.34, height: 0.024, depth: 0.34
            }, this.scene);
            topPlate.position.set(m.x, m.deckY + 0.028 + m.totemH + 0.012, m.z);
            metalParts.push(topPlate);

            if (this.venueId === 'gashouder' && (i === 0 || i === mounts.length - 1)) {
                const side = Math.sign(m.x);
                const bracket = BABYLON.MeshBuilder.CreateBox(`stageSheetBracket_${i}`, {
                    width: 1, height: 0.028, depth: 0.20
                }, this.scene);
                bracket.position.set(m.x + side * 0.4, m.deckY + m.totemH + 0.014, m.z + 0.10);
                metalParts.push(bracket);
                const rail = BABYLON.MeshBuilder.CreateBox(`stageSheetRail_${i}`, {
                    width: 0.16, height: 0.028, depth: 0.55
                }, this.scene);
                rail.position.set(m.x + side * 0.56, m.deckY + m.totemH + 0.014, m.z + 0.275);
                metalParts.push(rail);
                const pad = BABYLON.MeshBuilder.CreateBox(`stageSheetPad_${i}`, {
                    width: 0.28, height: 0.07, depth: 0.25
                }, this.scene);
                pad.position.set(m.x + side * 0.56, m.deckY + m.totemH + 0.063, m.z + 0.40);
                metalParts.push(pad);
            }

            // U-yoke bracket straddling the laser projector housing
            for (const sx of [-0.19, 0.19]) {
                const arm = BABYLON.MeshBuilder.CreateBox(`stageLaserYoke_${i}_${sx}`, {
                    width: 0.026, height: 0.20, depth: 0.06
                }, this.scene);
                arm.position.set(m.x + sx, m.housingY - 0.02, m.z);
                metalParts.push(arm);
            }

            // Matte-black show-laser projector body + front optical aperture bezel aimed out over the crowd (+Z)
            const body = BABYLON.MeshBuilder.CreateBox(`stageLaserBody_${i}`, {
                width: 0.34, height: 0.20, depth: 0.38
            }, this.scene);
            body.position.set(m.x, m.housingY, m.z);
            housingParts.push(body);

            const hood = BABYLON.MeshBuilder.CreateBox(`stageLaserHood_${i}`, {
                width: 0.22, height: 0.11, depth: 0.05
            }, this.scene);
            hood.position.set(m.x, m.housingY, m.z + 0.205);
            housingParts.push(hood);

            // Recessed galvo scanner glass window on the front (+Z) face
            const lens = i === 0
                ? BABYLON.MeshBuilder.CreatePlane('stageLaserWindow0', { width: 0.16, height: 0.068 }, this.scene)
                : emitters[0].createInstance(`stageLaserWindow${i}`);
            lens.position.set(m.x, m.apertureY, m.apertureZ + 0.022);
            lens.rotation.y = Math.PI; // Plane front normal faces +Z toward the dance floor
            lens.isPickable = false;
            if (i === 0) {
                lens.material = emitterMat;
                lens.backFaceCulling = false;
            }
            lens.computeWorldMatrix(true);
            lens.freezeWorldMatrix();
            lens.doNotSyncBoundingInfo = true;
            emitters.push(lens);
        });

        const trussMat = this.materialFactory.getPreset('steelGirder');
        const housingMat = this.materialFactory.createPBRMaterial('stageCanopyHousingMat', {
            baseColor: [0.045, 0.048, 0.055],
            metallic: 0.78,
            roughness: 0.34
        }, true);
        if (this.venueId !== 'gashouder') metalParts.push(...trussParts);
        const totemsMesh = BABYLON.Mesh.MergeMeshes(metalParts, true, true, undefined, false, false);
        if (totemsMesh) {
            totemsMesh.name = 'stageLaserTotems';
            totemsMesh.material = trussMat;
            totemsMesh.isPickable = false;
            totemsMesh.checkCollisions = false;
            totemsMesh.freezeWorldMatrix();
            totemsMesh.doNotSyncBoundingInfo = true;
        }
        const fallbackTrusses = this.venueId === 'gashouder'
            ? BABYLON.Mesh.MergeMeshes(trussParts, true, true, undefined, false, false)
            : null;
        if (fallbackTrusses) {
            fallbackTrusses.name = 'stageLaserFallbackTrusses';
            fallbackTrusses.material = trussMat;
            fallbackTrusses.isPickable = false;
            fallbackTrusses.checkCollisions = false;
            fallbackTrusses.freezeWorldMatrix();
        }
        const housingsMesh = BABYLON.Mesh.MergeMeshes(housingParts, true, true, undefined, false, false);
        if (housingsMesh) {
            housingsMesh.name = 'stageLaserHousings';
            housingsMesh.material = housingMat;
            housingsMesh.isPickable = false;
            housingsMesh.checkCollisions = false;
            housingsMesh.freezeWorldMatrix();
            housingsMesh.doNotSyncBoundingInfo = true;
        }

        this._laserCanopyStageHardware = {
            mounts,
            totemsMesh,
            fallbackTrusses,
            housingsMesh,
            emitters,
            emitterMat,
            lensColorBuf: new BABYLON.Color3(0, 0, 0)
        };
        if (this.venueId === 'gashouder' && this.modelLoader?.loadAssetContainer) {
            const loading = this._loadLaserCanopyTrusses(this._laserCanopyStageHardware);
            this.modelLoadPromise = Promise.all([this.modelLoadPromise, loading]);
        }
        return this._laserCanopyStageHardware;
    }

    async _loadLaserCanopyTrusses(hw) {
        let container;
        const instances = [];
        try {
            container = await this.modelLoader.loadAssetContainer('./js/models/stage-truss/stage-truss.glb');
            if (this._disposed || this._laserCanopyStageHardware !== hw) {
                container.dispose();
                return;
            }
            const meshes = container.meshes.filter(mesh => mesh.getTotalVertices?.() > 0);
            if (meshes.length !== 1) throw new Error('The stage truss must contain one visible mesh.');
            const source = meshes[0];
            const bounds = source.getBoundingInfo().boundingBox;
            const length = bounds.maximum.x - bounds.minimum.x;
            if (!(length > 0)) throw new Error('The stage truss has invalid bounds.');
            container.addAllToScene();
            source.parent = null;
            source.rotationQuaternion = null;
            source.rotation.set(0, 0, Math.PI / 2);
            source.isPickable = false;
            source.checkCollisions = false;
            if (source.material) {
                source.material.maxSimultaneousLights = this.maxLights;
                source.material.alpha = 1;
                source.material.transparencyMode = 0;
                source.material.needAlphaBlending = () => false;
                source.material.disableDepthWrite = false;
            }
            for (let i = 0; i < hw.mounts.length; i++) {
                const m = hw.mounts[i];
                const mesh = i === 0 ? source : source.createInstance(`stageLaserTruss${i}`);
                mesh.name = `stageLaserTruss${i}`;
                mesh.rotation.set(0, 0, Math.PI / 2);
                mesh.scaling.set(m.totemH / length, 1, 1);
                mesh.position.set(m.x + (bounds.minimum.y + bounds.maximum.y) / 2,
                    m.deckY + 0.028 - bounds.minimum.x * m.totemH / length, m.z);
                mesh.isPickable = false;
                mesh.checkCollisions = false;
                mesh.computeWorldMatrix(true);
                mesh.freezeWorldMatrix();
                instances.push(mesh);
            }
            this._restoreLightBudgets?.();
            this._applyAnisotropicFiltering?.();
            hw.trussContainer = container;
            hw.trussInstances = instances;
            hw.fallbackTrusses?.setEnabled(false);
        } catch (error) {
            for (const mesh of instances.slice(1)) mesh.dispose();
            container?.dispose();
            if (!this._disposed && this._laserCanopyStageHardware === hw) {
                log.warn('Stage laser truss model unavailable:', error);
                this.showToast?.('Stage truss model could not load; using the original stands.');
            }
        }
    }

    _configureCanopyBeamGPU(batch, smokeTex, isCore = false) {
        const engine = this.scene.getEngine();
        if (!(engine.webGLVersion >= 2) || !engine.getCaps().instancedArrays || !BABYLON.MaterialPluginBase) return;
        try {
            const count = batch.count, segments = batch.segments;
            const data = new BABYLON.VertexData();
            data.positions = []; data.normals = []; data.uvs = []; data.colors = []; data.indices = [];
            for (let segment = 0; segment < segments; segment++) {
                const v = segment * 4, t0 = segment / segments, t1 = (segment + 1) / segments;
                data.positions.push(-1, t0, 0, 1, t0, 0, 1, t1, 0, -1, t1, 0);
                data.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
                data.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
                data.colors.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
                data.indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
            }
            data.applyToMesh(batch.mesh);
            const matrices = new Float32Array(count * 16);
            for (let i = 0; i < count; i++) matrices[i * 16] = matrices[i * 16 + 5] = matrices[i * 16 + 10] = matrices[i * 16 + 15] = 1;
            const gpu = batch.gpu = {
                origins: new Float32Array(count * 4),
                directions: new Float32Array(count * 4),
                base: 0,
                pixelAngle: 0,
                smokeClock: 0,
                smokeContrast: 0,
                smokeFloor: 1,
                apertureBloom: 0,
                error: null
            };
            batch.mesh.thinInstanceSetBuffer('matrix', matrices, 16, true);
            batch.mesh.thinInstanceSetBuffer('gashouderLaserOrigin', gpu.origins, 4, false);
            batch.mesh.thinInstanceSetBuffer('gashouderLaserDirection', gpu.directions, 4, false);
            batch.mesh.thinInstanceCount = count;
            const plumeBoost = isCore ? '0.55' : '1.15';
            const knotGain = isCore ? '1.35' : '2.35';
            const useTex = Boolean(smokeTex);
            new class extends BABYLON.MaterialPluginBase {
                constructor() {
                    super(batch.material, isCore ? 'GashouderCanopyCoreRibbon' : 'GashouderCanopyRibbon', 215, undefined, true, true);
                    this.doNotSerialize = true;
                }
                getAttributes(attributes) {
                    attributes.push('gashouderLaserOrigin', 'gashouderLaserDirection');
                }
                getSamplers(samplers) {
                    if (useTex) samplers.push('canopySmokeSampler');
                }
                getUniforms() {
                    return { externalUniforms: ['gashouderLaserView', 'gashouderLaserLevel', 'gashouderCanopySmoke'] };
                }
                bindForSubMesh(_buffer, scene, _engine, subMesh) {
                    const camera = scene._forcedViewPosition || scene._mirroredCameraPosition ||
                        scene.activeCamera?.globalPosition || scene.activeCamera?.position;
                    subMesh.effect.setFloat4('gashouderLaserView', camera?.x || 0, camera?.y || 0, camera?.z || 0, gpu.pixelAngle);
                    subMesh.effect.setFloat2('gashouderLaserLevel', gpu.base, camera ? 1 : 0);
                    subMesh.effect.setFloat4('gashouderCanopySmoke',
                        gpu.smokeClock, gpu.smokeContrast, gpu.smokeFloor, gpu.apertureBloom);
                    if (useTex) subMesh.effect.setTexture('canopySmokeSampler', smokeTex);
                }
                getCustomCode(shaderType) {
                    if (shaderType === 'vertex') {
                        return {
                            CUSTOM_VERTEX_DEFINITIONS: `
                                attribute vec4 gashouderLaserOrigin;
                                attribute vec4 gashouderLaserDirection;
                                uniform vec4 gashouderLaserView;
                                uniform vec2 gashouderLaserLevel;
                                varying vec3 vCanopyWorldPos;
                                varying float vCanopyAlong;
                                float gashouderLaserAlpha;
                            `,
                            CUSTOM_VERTEX_UPDATE_POSITION: `
                                vec3 laserDir = gashouderLaserDirection.xyz;
                                float laserLength = gashouderLaserOrigin.w * position.y;
                                vec3 laserPoint = gashouderLaserOrigin.xyz + laserDir * laserLength;
                                float laserCore = (0.004 + 0.0015 * laserLength) * 8.0;
                                float laserWidth = laserCore;
                                float plumeMed = clamp(gashouderLaserDirection.w, 0.0, 2.5);
                                float mediumScatter = (1.0 + plumeMed * ${plumeBoost}) *
                                    exp(-plumeMed * 0.16 * position.y - 0.0095 * laserLength);
                                float laserAlpha = gashouderLaserLevel.x * mediumScatter;
                                vec3 laserSide = vec3(laserDir.z, 0.0, -laserDir.x);
                                if (gashouderLaserLevel.y > 0.5) {
                                    vec3 ray = laserPoint - gashouderLaserView.xyz;
                                    float distanceToEye = max(0.05, length(ray));
                                    laserWidth = max(laserCore, distanceToEye * gashouderLaserView.w * 7.0);
                                    laserAlpha *= sqrt(max(0.12, laserCore / laserWidth));
                                    float cosine = -dot(laserDir, ray) / distanceToEye;
                                    // Anisotropic Mie aerosol forward scatter (g = 0.60)
                                    float denominator = 1.36 - 1.20 * cosine;
                                    float phase = (1.36 * sqrt(1.36)) / (denominator * sqrt(denominator));
                                    laserAlpha *= clamp(0.36 + 0.64 * phase, 0.50, 2.95);
                                    laserSide = cross(laserDir, ray);
                                }
                                float sideLength = length(laserSide);
                                laserSide = sideLength < 0.000001 ? vec3(1.0, 0.0, 0.0) : laserSide / sideLength;
                                positionUpdated = laserPoint + laserSide * (position.x * laserWidth * 0.5);
                                vCanopyWorldPos = laserPoint;
                                vCanopyAlong = laserLength;
                                gashouderLaserAlpha = min(1.0, laserAlpha);
                            `,
                            CUSTOM_VERTEX_MAIN_END: 'vColor = vec4(1.0, 1.0, 1.0, gashouderLaserAlpha);'
                        };
                    }
                    if (shaderType === 'fragment') {
                        return {
                            CUSTOM_FRAGMENT_DEFINITIONS: `
                                uniform vec4 gashouderCanopySmoke;
                                ${useTex ? 'uniform sampler2D canopySmokeSampler;' : ''}
                                varying vec3 vCanopyWorldPos;
                                varying float vCanopyAlong;
                            `,
                            CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: useTex ? `
                                float st = gashouderCanopySmoke.x;
                                // Two counter-advected 3D world-space slices of 4-octave fractal club smoke (13m billows + 3.8m curling wisps)
                                vec2 uvMacro = vCanopyWorldPos.xz * vec2(0.072, 0.064)
                                             + vec2(vCanopyWorldPos.y * 0.035 + st * 0.024, -st * 0.042);
                                vec2 uvWisp = vec2(vCanopyWorldPos.x * 0.23 - vCanopyWorldPos.y * 0.19,
                                                   vCanopyWorldPos.z * 0.21 + vCanopyWorldPos.y * 0.15)
                                            + vec2(-st * 0.048, -st * 0.076);
                                float nMacro = texture2D(canopySmokeSampler, uvMacro).r;
                                float nWisp = texture2D(canopySmokeSampler, uvWisp).r;
                                float cloud = clamp(nMacro * 0.60 + nWisp * 0.56, 0.0, 1.35);
                                float wisp = smoothstep(0.14, 0.88, cloud);
                                float knot = wisp * (0.28 + ${knotGain} * wisp * (0.38 + 0.62 * nWisp));
                                float aperturePlume = 1.0 + gashouderCanopySmoke.w * exp(-vCanopyAlong * 0.30) * (0.45 + 0.95 * wisp);
                                float smokeScatter = mix(1.0, gashouderCanopySmoke.z + knot, gashouderCanopySmoke.y) * aperturePlume;
                                color.rgb *= smokeScatter;
                            ` : `
                                float st = gashouderCanopySmoke.x;
                                vec3 sp = vCanopyWorldPos * vec3(0.42, 0.52, 0.38) + vec3(st * 0.22, -st * 0.34, -st * 0.44);
                                sp += 0.62 * sin(sp.yzx * 1.55 + vec3(-st * 0.27, st * 0.21, st * 0.33));
                                float f1 = 0.5 + 0.5 * sin(sp.x * 1.7 + sin(sp.z * 1.4 + sp.y * 1.6));
                                vec3 sp2 = sp * 2.6 + vec3(-st * 0.38, -st * 0.52, st * 0.31);
                                float f2 = 0.5 + 0.5 * sin(sp2.z * 1.7 + cos(sp2.x * 1.9 - sp2.y * 1.5));
                                float wisp = smoothstep(0.20, 0.85, f1 * 0.56 + f2 * 0.44);
                                float knot = wisp * (0.28 + ${knotGain} * wisp);
                                float aperturePlume = 1.0 + gashouderCanopySmoke.w * exp(-vCanopyAlong * 0.30) * (0.45 + 0.90 * wisp);
                                color.rgb *= mix(1.0, gashouderCanopySmoke.z + knot, gashouderCanopySmoke.y) * aperturePlume;
                            `
                        };
                    }
                    return null;
                }
            }();
            batch.material.onError = (_effect, errors) => { gpu.error = new Error(errors); };
        } catch (error) {
            this._restoreLaserBeamCPU(batch, error);
        }
    }

    _createCanopyBeamBatch(name, count, segments, profileTex, smokeTex, isCore = false) {
        const mesh = new BABYLON.Mesh(name, this.scene);
        const quadCount = count * segments;
        const positions = new Float32Array(quadCount * 12);
        const colors = new Float32Array(quadCount * 16);
        const normals = new Float32Array(quadCount * 12);
        const uvs = new Float32Array(quadCount * 8);
        const indices = new Uint16Array(quadCount * 6);
        for (let i = 0; i < quadCount; i++) {
            uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
            for (let k = 0; k < 4; k++) {
                normals[(i * 4 + k) * 3 + 1] = 1;
                colors.set([1, 1, 1, 0], (i * 4 + k) * 4);
            }
            const v = i * 4;
            indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
        }
        const data = new BABYLON.VertexData();
        data.positions = positions;
        data.normals = normals;
        data.uvs = uvs;
        data.colors = colors;
        data.indices = indices;
        data.applyToMesh(mesh, true);
        mesh.hasVertexAlpha = true;
        mesh.isPickable = false;
        mesh.alwaysSelectAsActiveMesh = true;
        mesh.renderingGroupId = 2;
        mesh.setEnabled(false);

        const mat = new BABYLON.StandardMaterial(`${name}Mat`, this.scene);
        mat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        mat.specularColor = new BABYLON.Color3(0, 0, 0);
        mat.emissiveColor = new BABYLON.Color3(0, 0, 0);
        mat.opacityTexture = profileTex;
        mat.disableLighting = true;
        mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        mat.backFaceCulling = false;
        mat.disableDepthWrite = true;
        mat.fogEnabled = false;
        mesh.material = mat;
        if (this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(mesh);

        const batch = {
            count,
            segments,
            isCanopy: true,
            isCore,
            mesh,
            material: mat,
            positions,
            colors,
            cpuGeometry: data,
            hit: { t: 0, px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 0 }
        };
        if (this._configureCanopyBeamGPU) this._configureCanopyBeamGPU(batch, smokeTex, isCore);
        return batch;
    }

    _createCanopyVeilMesh(name, bankCount, beamsPerBank, rings, noiseTex) {
        const mesh = new BABYLON.Mesh(name, this.scene);
        const vertsPerBank = beamsPerBank * rings;
        const totalVerts = bankCount * vertsPerBank;
        const quadsPerBank = (beamsPerBank - 1) * (rings - 1);
        const positions = new Float32Array(totalVerts * 3);
        const normals = new Float32Array(totalVerts * 3);
        const uvs = new Float32Array(totalVerts * 2);
        const colors = new Float32Array(totalVerts * 4);
        const indices = new Uint16Array(bankCount * quadsPerBank * 6);
        const ringFracs = [0.0, 0.045, 0.12, 0.24, 0.42, 0.68, 1.0];

        let idxOut = 0;
        for (let b = 0; b < bankCount; b++) {
            const vBase = b * vertsPerBank;
            for (let r = 0; r < rings; r++) {
                const rf = ringFracs[r] ?? (r / (rings - 1));
                for (let k = 0; k < beamsPerBank; k++) {
                    const u = beamsPerBank > 1 ? k / (beamsPerBank - 1) : 0.5;
                    const vi = vBase + r * beamsPerBank + k;
                    normals[vi * 3 + 1] = 1;
                    // Offset UV phase slightly per bank so neighbouring fans don't mirror identical smoke wisps
                    uvs[vi * 2] = u + b * 0.37;
                    uvs[vi * 2 + 1] = rf;
                    colors[vi * 4] = 1;
                    colors[vi * 4 + 1] = 1;
                    colors[vi * 4 + 2] = 1;
                    colors[vi * 4 + 3] = 0;
                }
            }
            for (let r = 0; r < rings - 1; r++) {
                for (let k = 0; k < beamsPerBank - 1; k++) {
                    const a = vBase + r * beamsPerBank + k;
                    const b1 = a + 1;
                    const c = a + beamsPerBank;
                    const d = c + 1;
                    indices[idxOut++] = a;
                    indices[idxOut++] = c;
                    indices[idxOut++] = d;
                    indices[idxOut++] = a;
                    indices[idxOut++] = d;
                    indices[idxOut++] = b1;
                }
            }
        }

        const vd = new BABYLON.VertexData();
        vd.positions = positions;
        vd.normals = normals;
        vd.uvs = uvs;
        vd.colors = colors;
        vd.indices = indices;
        vd.applyToMesh(mesh, true);
        mesh.hasVertexAlpha = true;
        mesh.isPickable = false;
        mesh.alwaysSelectAsActiveMesh = true;
        mesh.renderingGroupId = 1;
        mesh.setEnabled(false);

        const mat = new BABYLON.StandardMaterial(`${name}Mat`, this.scene);
        mat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        mat.specularColor = new BABYLON.Color3(0, 0, 0);
        mat.emissiveColor = new BABYLON.Color3(0, 1, 0);
        mat.opacityTexture = noiseTex;
        mat.disableLighting = true;
        mat.alpha = 0;
        mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        mat.backFaceCulling = false;
        mat.disableDepthWrite = true;
        mat.fogEnabled = false;
        // Grazing-angle volumetric Fresnel: visible smoky veil from the floor, blazing along folded wave ridges & tunnel tangents
        mat.emissiveFresnelParameters = new BABYLON.FresnelParameters();
        mat.emissiveFresnelParameters.leftColor = new BABYLON.Color3(1, 1, 1);
        mat.emissiveFresnelParameters.rightColor = new BABYLON.Color3(0.52, 0.52, 0.52);
        mat.emissiveFresnelParameters.bias = 0;
        mat.emissiveFresnelParameters.power = 1.2;
        mesh.material = mat;
        if (this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(mesh);

        return { mesh, material: mat, positions, normals, colors, rings, ringFracs, vertsPerBank };
    }

    _createLaserCanopy() {
        if (this._laserCanopy) return this._laserCanopy;
        const gashouder = Boolean(this.gashouderLighting);
        const hardware = this._ensureLaserCanopyStageHardware();
        const mounts = hardware ? hardware.mounts : this._laserCanopyMounts();
        const beamsPerBank = 11;
        const priBankCount = Math.ceil(mounts.length / 2);
        const altBankCount = mounts.length - priBankCount;
        const innerTotal = priBankCount * beamsPerBank;
        const outerTotal = altBankCount * beamsPerBank;

        // Shared transverse Gaussian + forward-scatter profile across all three canopy ribbon batches
        let profileTex;
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
            const raw = new Uint8Array(64 * 4 * 4);
            for (let y = 0; y < 4; y++) {
                for (let x = 0; x < 64; x++) {
                    const s = 2 * ((x + 0.5) / 64) - 1;
                    const a = Math.min(1, Math.exp(-(s / 0.11) * (s / 0.11)) + 0.24 * Math.exp(-(s / 0.48) * (s / 0.48)));
                    const o = (y * 64 + x) * 4;
                    raw[o] = raw[o + 1] = raw[o + 2] = 255;
                    raw[o + 3] = Math.round(255 * a);
                }
            }
            profileTex = new BABYLON.RawTexture(raw, 64, 4, BABYLON.Constants.TEXTUREFORMAT_RGBA, this.scene, false, false);
            profileTex.name = 'laserCanopyBeamProfile';
        } else {
            profileTex = new BABYLON.DynamicTexture('laserCanopyBeamProfile', { width: 64, height: 4 }, this.scene, false);
            const pCtx = profileTex.getContext();
            const pImg = pCtx.createImageData(64, 4);
            for (let y = 0; y < 4; y++) {
                for (let x = 0; x < 64; x++) {
                    const s = 2 * ((x + 0.5) / 64) - 1;
                    const a = Math.min(1, Math.exp(-(s / 0.11) * (s / 0.11)) + 0.24 * Math.exp(-(s / 0.48) * (s / 0.48)));
                    const o = (y * 64 + x) * 4;
                    pImg.data[o] = pImg.data[o + 1] = pImg.data[o + 2] = 255;
                    pImg.data[o + 3] = Math.round(255 * a);
                }
            }
            pCtx.putImageData(pImg, 0, 0);
            profileTex.update();
        }
        profileTex.hasAlpha = true;
        profileTex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
        profileTex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;

        // Shared 4-octave periodic fractal smoke field sampled by both the beams (3D world-space) and the ruled fan veil
        const noiseSize = this.tierSettings?.laserSheetNoiseSize || 128;
        const veilNoiseTex = typeof this._createLaserSheetNoiseTexture === 'function'
            ? this._createLaserSheetNoiseTexture('laserCanopyVeilNoise', noiseSize, 3, 6, 73)
            : null;

        const segs = gashouder ? 4 : 5;
        // Primary banks (outer wings + centre: 0, 2, 4 -> 33 beams)
        const batch = this._createCanopyBeamBatch('laserCanopy_beams', innerTotal, segs, profileTex, veilNoiseTex, false);
        batch.material.name = 'laserCanopyMat';

        // Secondary harmony banks (flanking pairs: 1, 3 -> 22 beams)
        const altBatch = this._createCanopyBeamBatch('laserCanopyAlt_beams', outerTotal, segs, profileTex, veilNoiseTex, false);
        altBatch.material.name = 'laserCanopyAltMat';

        // Coherent white-hot inner core shared across all beams
        const coreBatch = this._createCanopyBeamBatch('laserCanopy_core', innerTotal + outerTotal, segs, profileTex, veilNoiseTex, true);
        coreBatch.material.name = 'laserCanopyCoreMat';
        for (const part of [batch, altBatch, coreBatch]) this.attachParadisoHaze?.(part.material);

        const veil = veilNoiseTex ? this._createCanopyVeilMesh('laserCanopy_veil', priBankCount, beamsPerBank, 7, veilNoiseTex) : null;
        const altVeil = veilNoiseTex && altBankCount > 0
            ? this._createCanopyVeilMesh('laserCanopyAlt_veil', altBankCount, beamsPerBank, 7, veilNoiseTex)
            : null;

        const flareTex = this._ensureLaserFlareTexture();
        const makeFlareMat = name => {
            const mat = this.materialFactory.createStandardMaterial(name, {
                mutable: true,
                diffuseColor: [0, 0, 0],
                specularColor: [0, 0, 0],
                emissiveColor: [0.55, 1.0, 0.68],
                emissiveTexture: flareTex,
                opacityTexture: flareTex,
                disableLighting: true
            });
            mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
            mat.backFaceCulling = false;
            mat.disableDepthWrite = true;
            mat.fogEnabled = false;
            return mat;
        };
        const flareMat = makeFlareMat('laserCanopyFlareMat');
        const altFlareMat = makeFlareMat('laserCanopyAltFlareMat');

        const makeFlareSource = (name, mat) => {
            const src = BABYLON.MeshBuilder.CreatePlane(name, { size: gashouder ? 1.12 : 0.84 }, this.scene);
            src.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
            src.isPickable = false;
            src.renderingGroupId = 1;
            src.material = mat;
            if (this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(src);
            return src;
        };
        const flareSource = makeFlareSource('laserCanopyFlare', flareMat);
        const altFlareSource = makeFlareSource('laserCanopyAltFlare', altFlareMat);

        const banks = [];
        const flares = [];
        let priSlot = 0;
        let altSlot = 0;
        let coreSlot = 0;
        let priFlareCount = 0;
        let altFlareCount = 0;
        let priBankIdx = 0;
        let altBankIdx = 0;
        for (let b = 0; b < mounts.length; b++) {
            const m = mounts[b];
            const isAlt = (b & 1) === 1;
            const originPos = new BABYLON.Vector3(m.x, m.apertureY, m.apertureZ + 0.03);
            const flare = isAlt
                ? (altFlareCount++ === 0 ? altFlareSource : altFlareSource.createInstance(`laserCanopyAltFlare_${b}`))
                : (priFlareCount++ === 0 ? flareSource : flareSource.createInstance(`laserCanopyFlare_${b}`));
            flare.position.copyFrom(originPos);
            flare.isPickable = false;
            flare.renderingGroupId = 1;
            flare.setEnabled(false);
            if (flare.isAnInstance && this.glowLayer && this.glowLayer.addExcludedMesh) this.glowLayer.addExcludedMesh(flare);
            flares.push(flare);
            const beams = [];
            for (let k = 0; k < beamsPerBank; k++) {
                beams.push({
                    slot: isAlt ? altSlot++ : priSlot++,
                    coreSlot: coreSlot++,
                    isAlt,
                    beamIndex: k,
                    bankIndex: b,
                    mediumDensity: 0.25,
                    length: 32,
                    _yaw: null,
                    _pitch: null,
                    _gain: 1,
                    _airDirX: 0,
                    _airDirY: 0.02,
                    _airDirZ: 1
                });
            }
            banks.push({
                index: b,
                isAlt,
                veilBankIndex: isAlt ? altBankIdx++ : priBankIdx++,
                normX: mounts.length > 1 ? (b / (mounts.length - 1)) * 2 - 1 : 0,
                originPos,
                beams,
                phase: b * 1.15
            });
        }

        this._laserCanopy = {
            banks,
            beamsPerBank,
            profileTex,
            veilNoiseTex,
            veil,
            altVeil,
            batch,
            altBatch,
            coreBatch,
            flares,
            flareMat,
            altFlareMat,
            haloColor: new BABYLON.Color3(0.10, 1.0, 0.34),
            altHaloColor: new BABYLON.Color3(0.08, 0.85, 1.0),
            coreColor: new BABYLON.Color3(0.76, 1.0, 0.84),
            flareColor: new BABYLON.Color3(0.55, 1.0, 0.68),
            altFlareColor: new BABYLON.Color3(0.45, 0.90, 1.0),
            clock: 0,
            smokeClock: 0,
            activePattern: 0
        };
        return this._laserCanopy;
    }

    _disposeLaserCanopy() {
        if (this.laserCoreBatch) {
            const cTex = this.laserCoreBatch.material?.opacityTexture;
            this.laserCoreBatch.mesh?.dispose?.();
            this.laserCoreBatch.material?.dispose?.(false, false);
            cTex?.dispose?.();
            this.laserCoreBatch = null;
        }
        if (this._laserFlares) {
            for (let i = this._laserFlares.length - 1; i >= 0; i--) this._laserFlares[i]?.dispose?.();
            this._laserFlares = null;
        }
        this._laserFlareMat?.dispose?.(false, false);
        this._laserFlareMat = null;

        const hw = this._laserCanopyStageHardware;
        if (hw) {
            this._laserCanopyStageHardware = null;
            for (let i = hw.emitters.length - 1; i >= 0; i--) hw.emitters[i]?.dispose?.();
            hw.emitterMat?.dispose?.(false, false);
            hw.totemsMesh?.dispose?.();
            hw.fallbackTrusses?.dispose?.();
            for (const mesh of hw.trussInstances?.slice(1) || []) mesh.dispose();
            hw.trussContainer?.dispose();
            hw.housingsMesh?.dispose?.();
        }

        const canopy = this._laserCanopy;
        if (canopy) {
            this._laserCanopy = null;
            for (let i = canopy.flares.length - 1; i >= 0; i--) canopy.flares[i]?.dispose?.();
            canopy.flareMat?.dispose?.(false, false);
            canopy.altFlareMat?.dispose?.(false, false);
            for (const v of [canopy.veil, canopy.altVeil]) {
                if (!v) continue;
                v.mesh?.dispose?.();
                v.material?.dispose?.(false, false);
            }
            canopy.veilNoiseTex?.dispose?.();
            for (const b of [canopy.batch, canopy.altBatch, canopy.coreBatch]) {
                if (!b) continue;
                b.mesh?.dispose?.();
                b.material?.dispose?.(false, false);
            }
            canopy.profileTex?.dispose?.();
        }
        this._laserFlareTex?.dispose?.();
        this._laserFlareTex = null;
    }

    static _attachSpotBeamClipPlugin(mat) {
        return new class extends BABYLON.MaterialPluginBase {
            constructor() {
                super(mat, 'GashouderSpotBeamClip', 205, undefined, true, true);
                this.doNotSerialize = true;
            }
            getAttributes(attributes) {
                attributes.push('gashouderSpotClip');
            }
            getCustomCode(shaderType) {
                if (shaderType === 'vertex') {
                    return {
                        CUSTOM_VERTEX_DEFINITIONS: `
                            attribute vec4 gashouderSpotClip;
                            varying vec4 vGashouderSpotClip;
                        `,
                        CUSTOM_VERTEX_MAIN_END: `
                            vGashouderSpotClip = gashouderSpotClip;
                        `
                    };
                }
                if (shaderType === 'fragment') {
                    return {
                        CUSTOM_FRAGMENT_DEFINITIONS: `
                            varying vec4 vGashouderSpotClip;
                        `,
                        CUSTOM_FRAGMENT_MAIN_BEGIN: `
                            if (dot(vPositionW, vGashouderSpotClip.xyz) + vGashouderSpotClip.w > 0.0) discard;
                        `
                    };
                }
                return null;
            }
        }();
    }

    _attachLaserSheetSurface(material) {
        if (!this.gashouderLighting || !material || material._laserSheetSurface) return;
        const isPBR = material instanceof BABYLON.PBRBaseMaterial;
        if (!isPBR && !(material instanceof BABYLON.StandardMaterial)) {
            throw new Error(`Laser-sheet illumination does not support material ${material.name}.`);
        }
        const club = this;
        const origins = ['sheetSurfaceOrigin0', 'sheetSurfaceOrigin1'];
        const forwards = ['sheetSurfaceForward0', 'sheetSurfaceForward1'];
        const normals = ['sheetSurfaceNormal0', 'sheetSurfaceNormal1'];
        const rights = ['sheetSurfaceRight0', 'sheetSurfaceRight1'];
        material._laserSheetSurface = new class extends BABYLON.MaterialPluginBase {
            constructor() {
                super(material, 'GashouderSheetSurface', 220, undefined, true, true);
                this.doNotSerialize = true;
            }
            getUniforms() {
                return { externalUniforms: [
                    'sheetSurfaceOrigin0', 'sheetSurfaceForward0', 'sheetSurfaceNormal0', 'sheetSurfaceRight0',
                    'sheetSurfaceOrigin1', 'sheetSurfaceForward1', 'sheetSurfaceNormal1', 'sheetSurfaceRight1',
                    'sheetSurfaceColor'
                ] };
            }
            bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                const effect = subMesh.effect;
                const sheets = club._gatherAirSheets();
                const count = club._airSheetCount || 0;
                const master = Math.max(0, Math.min(1, club.masterIntensity ?? 1));
                const brightness = Math.max(0, Math.min(club.photosensitiveSafeMode ? 1 : 3,
                    Number.isFinite(club.laserSheetBrightness) ? club.laserSheetBrightness : 1));
                for (let i = 0; i < 2; i++) {
                    const s = i < count ? sheets[i] : null;
                    effect.setFloat4(origins[i], s?.ox || 0, s?.oy || 0, s?.oz || 0, s ? 1 : 0);
                    effect.setFloat4(forwards[i], s?.fx || 0, s?.fy || 0, s?.fz || 0, club._laserSheetLength || 64);
                    effect.setFloat4(normals[i], s?.nx || 0, s?.ny || 0, s?.nz || 0, 0);
                    effect.setFloat4(rights[i], s?.rx || 0, s?.ry || 0, s?.rz || 0, 0);
                }
                const color = count && master && brightness ? club._laserColor() : null;
                effect.setFloat4('sheetSurfaceColor', color?.r || 0, color?.g || 0, color?.b || 0,
                    master * brightness);
            }
            getCustomCode(shaderType) {
                if (shaderType !== 'fragment') return null;
                const lighting = `
                    vec3 sheetSurfaceLight = sheetSurfaceColor.rgb * sheetSurfaceColor.a *
                        (sheetSurfaceAt(sheetSurfaceOrigin0, sheetSurfaceForward0, sheetSurfaceNormal0, sheetSurfaceRight0) +
                         sheetSurfaceAt(sheetSurfaceOrigin1, sheetSurfaceForward1, sheetSurfaceNormal1, sheetSurfaceRight1));
                `;
                return {
                    CUSTOM_FRAGMENT_DEFINITIONS: `
                        uniform vec4 sheetSurfaceOrigin0, sheetSurfaceForward0, sheetSurfaceNormal0, sheetSurfaceRight0;
                        uniform vec4 sheetSurfaceOrigin1, sheetSurfaceForward1, sheetSurfaceNormal1, sheetSurfaceRight1;
                        uniform vec4 sheetSurfaceColor;
                        float sheetSurfaceAt(vec4 origin, vec4 forward, vec4 plane, vec4 right) {
                            vec3 delta = vPositionW - origin.xyz;
                            float along = dot(delta, forward.xyz);
                            float across = abs(dot(delta, right.xyz));
                            float distanceToPlane = abs(dot(delta, plane.xyz));
                            if (origin.w < 0.5 || along < 0.3 || along > forward.w ||
                                across > along * (11.0 / 24.0)) return 0.0;
                            float band = 1.0 - smoothstep(0.012, 0.065, distanceToPlane);
                            float attenuation = min(1.0, pow(3.5 / max(along, 1.5), 0.42)) * exp(-0.0085 * along);
                            return band * attenuation;
                        }
                    `,
                    ...(isPBR
                        ? { CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `${lighting} finalEmissive += sheetSurfaceLight * max(surfaceAlbedo, vec3(0.04)) * 2.0;` }
                        : { CUSTOM_FRAGMENT_BEFORE_FOG: `${lighting} color.rgb += sheetSurfaceLight * baseColor.rgb * 2.0;` })
                };
            }
        }();
        this._laserSheetShadows?.attachCaster(material);
    }

    _createSpotRenderBatch(count, beamFloorDiameter) {
        const scene = this.scene;
        const makeBatch = (mesh, mat, groupId, withAlpha = true, extraClip = false) => {
            mesh.material = mat;
            mesh.isPickable = false;
            mesh.alwaysSelectAsActiveMesh = true;
            mesh.renderingGroupId = groupId;
            mesh.useVertexColors = true;
            mesh.hasVertexAlpha = withAlpha;
            const matrices = new Float32Array(count * 16);
            const colors = new Float32Array(count * 4);
            mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
            mesh.thinInstanceSetBuffer('color', colors, 4, false);
            let clips = null;
            if (extraClip) {
                clips = new Float32Array(count * 4);
                mesh.thinInstanceSetBuffer('gashouderSpotClip', clips, 4, false);
            }
            mesh.thinInstanceCount = 0;
            mesh.setEnabled(false);
            return { mesh, material: mat, matrices, colors, clips };
        };

        const lensMat = this.materialFactory.createStandardMaterial('spotlightLensBatchMat', {
            mutable: true,
            diffuseColor: [0, 0, 0],
            specularColor: [0, 0, 0],
            emissiveColor: [1, 1, 1],
            disableLighting: true
        });
        lensMat.backFaceCulling = false;
        const lensMesh = BABYLON.MeshBuilder.CreateCylinder('spotlightLensBatch', {
            diameter: 0.34, height: 0.02, tessellation: 20
        }, scene);
        if (this.glowLayer) this.glowLayer.addIncludedOnlyMesh(lensMesh);

        const beamMat = new BABYLON.StandardMaterial('spotBeamBatchMat', scene);
        beamMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        beamMat.specularColor = new BABYLON.Color3(0, 0, 0);
        beamMat.emissiveColor = new BABYLON.Color3(1, 1, 1);
        if (this._beamGradientTexture) beamMat.opacityTexture = this._beamGradientTexture;
        beamMat.alpha = 1.0;
        beamMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        beamMat.backFaceCulling = false;
        beamMat.disableLighting = true;
        beamMat.useAlphaFromDiffuseTexture = false;
        beamMat.emissiveFresnelParameters = new BABYLON.FresnelParameters();
        beamMat.emissiveFresnelParameters.leftColor = BABYLON.Color3.Black();
        beamMat.emissiveFresnelParameters.rightColor = BABYLON.Color3.White();
        beamMat.emissiveFresnelParameters.bias = 0;
        beamMat.emissiveFresnelParameters.power = 2;
        beamMat.disableDepthWrite = true;
        beamMat.separateCullingPass = false;
        beamMat.needDepthPrePass = false;
        beamMat.zOffset = 0;
        beamMat.fogEnabled = false;
        VRClubEffects._attachSpotBeamClipPlugin(beamMat);
        const beamMesh = BABYLON.MeshBuilder.CreateCylinder('spotBeamBatch', {
            diameterTop: beamFloorDiameter, diameterBottom: 0.25, height: 1, tessellation: 12, cap: BABYLON.Mesh.NO_CAP
        }, scene);

        const prismMat = new BABYLON.StandardMaterial('spotPrismBatchMat', scene);
        prismMat.diffuseColor = BABYLON.Color3.Black();
        prismMat.specularColor = BABYLON.Color3.Black();
        prismMat.emissiveColor = new BABYLON.Color3(1, 1, 1);
        if (this._beamGradientTexture) prismMat.opacityTexture = this._beamGradientTexture;
        prismMat.alpha = 1.0;
        prismMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        prismMat.backFaceCulling = false;
        prismMat.disableLighting = true;
        prismMat.useAlphaFromDiffuseTexture = false;
        prismMat.disableDepthWrite = true;
        prismMat.separateCullingPass = false;
        prismMat.needDepthPrePass = false;
        prismMat.zOffset = 0;
        VRClubEffects._attachSpotBeamClipPlugin(prismMat);
        const prismMesh = new BABYLON.Mesh('spotPrismBatch', scene);
        VRClubEffects._buildSpotPrismVertexData().applyToMesh(prismMesh);

        this._spotRenderBatch = {
            lens: makeBatch(lensMesh, lensMat, 2, false, false),
            beam: makeBatch(beamMesh, beamMat, 1, true, true),
            prism: makeBatch(prismMesh, prismMat, 1, true, true)
        };
    }


    createLaserSheet() {
        // === LASER SHEET EFFECT ===
        // Two projectors, one each side. By default BOTH emit
        // a fan together (see configureLaserSheetVariant()); a look may select one.
        // Hyperrealistic implementation: Triangle fan geometry with smoke texture
        
        // 1. Create the projector housings. The left mesh keeps its historical name.
        const createMount = (housingName, apertureName, position) => {
            const housing = BABYLON.MeshBuilder.CreateBox(housingName, {
                width: 0.5, height: 0.2, depth: 0.4
            }, this.scene);
            housing.position.set(position.x, position.y, position.z);
            housing.rotation.y = position.yaw || 0;
            housing.material = this.materialFactory.getPreset('cdjBody'); // Dark metal

            // Aperture (glowing slit), dark while this projector is idle
            const aperture = BABYLON.MeshBuilder.CreateBox(apertureName, {
                width: 0.4, height: 0.05, depth: 0.02
            }, this.scene);
            aperture.parent = housing;
            aperture.position.z = 0.21; // Front face

            const apertureMat = new BABYLON.StandardMaterial(`${apertureName}Mat`, this.scene);
            apertureMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
            apertureMat.disableLighting = true;
            aperture.material = apertureMat;
            return { housing, aperture };
        };
        const mountPositions = this.gashouderLighting
            ? this._gashouderLaserSheetMounts()
            : this.paradisoRig?.laserSheetPositions || [{ x: -6, y: 7.55, z: -16 }, { x: 6, y: 7.55, z: -16 }];
        if (this.gashouderLighting) this.gashouderLighting.laserSheetPositions = mountPositions;
        this._laserSheetMounts = {
            ceilingLeft: createMount('laserSheetSource', 'laserSheetAperture', mountPositions[0]),
            ceilingRight: createMount('laserSheetSourceRight', 'laserSheetApertureRight', mountPositions[1])
        };
        this._laserApertureOff = new BABYLON.Color3(0, 0, 0);
        this.laserSheetSource = this._laserSheetMounts.ceilingLeft.housing;
        this.laserAperture = this._laserSheetMounts.ceilingLeft.aperture;
        
        // 2. The fan. A light sheet is one beam swept by a galvo, so it is subdivided to carry two real
        // properties in its vertex alpha: power spreads over the arc it sweeps (dimming ~1/r away from
        // the projector, softened for the eye, plus Beer-Lambert scatter loss), and the mirror slows to
        // turn at each end of the scan, so the fan's two edges are brighter than its middle.
        const sheet = new BABYLON.Mesh("laserSheet", this.scene);
        
        // Fan dimensions. Longer than the room on purpose: a swept beam runs on until it meets a surface,
        // and the opaque shell's depth test ends the fan exactly on the floor, walls or ceiling. A fan that
        // stopped short drew a hard straight edge across mid-air. Same opening angle as before (22 m at 24 m).
        const gashouderSheet = Boolean(this.gashouderLighting);
        const length = gashouderSheet ? 64 : 40;
        const widthEnd = 22 * length / 24;
        this._laserSheetLength = length;
        this._laserSheetWidthEnd = widthEnd;
        
        const RINGS = gashouderSheet ? 28 : 20, COLS = 24;
        const positions = [], normals = [], uvs = [], colors = [], indices = [];
        for (let i = 0; i <= RINGS; i++) {
            const t = i / RINGS;
            const r = t * length;
            const falloff = gashouderSheet
                ? Math.min(1, Math.pow(3.5 / Math.max(r, 1e-3), 0.52)) * Math.exp(-0.0085 * r)
                : Math.min(1, Math.pow(2 / Math.max(r, 1e-3), 0.7)) * Math.exp(-0.02 * r);
            for (let j = 0; j <= COLS; j++) {
                const u = j / COLS;
                const edge = (0.7 + 0.9 * Math.pow(Math.abs(2 * u - 1), 8)) / 1.6;
                positions.push((u - 0.5) * widthEnd * t, 0, r);
                normals.push(0, 1, 0);
                uvs.push(u, t);
                colors.push(1, 1, 1, falloff * edge);
            }
        }
        for (let i = 0; i < RINGS; i++) {
            for (let j = 0; j < COLS; j++) {
                const a = i * (COLS + 1) + j, b = a + 1, c = a + COLS + 1, d = c + 1;
                indices.push(a, c, d, a, d, b);
            }
        }
        
        const vertexData = new BABYLON.VertexData();
        vertexData.positions = positions;
        vertexData.indices = indices;
        vertexData.uvs = uvs;
        vertexData.normals = normals;
        vertexData.colors = colors;
        vertexData.applyToMesh(sheet);
        sheet.hasVertexAlpha = true;
        sheet.isPickable = false;
        
        // Parent to source for easy rotation/scanning
        sheet.parent = this.laserSheetSource;
        sheet.position = new BABYLON.Vector3(0, 0, 0.25); // Start at aperture
        
        // 3. Material. The plane is a few millimetres thick, so seen edge-on the line of sight crosses far
        // more lit haze than seen face-on: the emissive Fresnel term (|cos| between view and normal) makes
        // the sheet a bright line edge-on and a faint veil face-on.
        const sheetMat = new BABYLON.StandardMaterial("laserSheetMat", this.scene);
        sheetMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        sheetMat.specularColor = new BABYLON.Color3(0, 0, 0);
        sheetMat.emissiveColor = new BABYLON.Color3(0, 1, 0); // Default green
        sheetMat.disableLighting = true;
        sheetMat.alpha = 0.1;
        sheetMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        sheetMat.backFaceCulling = false;
        sheetMat.disableDepthWrite = true;
        sheetMat.fogEnabled = false;
        sheetMat.emissiveFresnelParameters = new BABYLON.FresnelParameters();
        sheetMat.emissiveFresnelParameters.leftColor = new BABYLON.Color3(1, 1, 1);      // edge-on
        sheetMat.emissiveFresnelParameters.rightColor = new BABYLON.Color3(0.25, 0.25, 0.25); // face-on
        sheetMat.emissiveFresnelParameters.bias = 0;
        sheetMat.emissiveFresnelParameters.power = 1;
        
        // Haze density drifting through the plane. Uses VRCLUB-UNITY's high-contrast tileable 4-octave
        // fractal value noise with 3x6 tiling so smoke clouds visibly billow and drift across the sheet.
        const noiseSize = this.tierSettings.laserSheetNoiseSize;
        const noiseTexture = this._createLaserSheetNoiseTexture("laserSheetNoise", noiseSize, 3, 6, 0);
        sheetMat.opacityTexture = noiseTexture;
        
        sheet.material = sheetMat;
        this.laserSheet = sheet;

        // A second, slightly offset scatter layer gives the plane visible depth where
        // it intersects uneven haze instead of reading as one uniformly transparent
        // triangle. It reuses the same geometry and adds only one draw call. The offset is
        // kept small: further apart, the two planes read as a doubled line edge-on.
        const hazeSheet = sheet.clone("laserSheetHaze");
        hazeSheet.parent = this.laserSheetSource;
        hazeSheet.position.set(0, 0.012, 0.25);
        hazeSheet.scaling.set(0.985, 1, 0.985);

        const hazeMat = sheetMat.clone("laserSheetHazeMat");
        const hazeNoise = this._createLaserSheetNoiseTexture(
            "laserSheetHazeNoise", Math.max(64, noiseSize >> 1), 2, 4, 17);
        hazeMat.opacityTexture = hazeNoise;
        hazeMat.emissiveTexture = null;
        hazeMat.alpha = 0.065;
        hazeSheet.material = hazeMat;
        this.laserSheetHaze = hazeSheet;

        if (gashouderSheet && window.LaserSheetShadows) {
            try {
                if (this.engine.webGLVersion !== 2 || this.engine.getCaps().maxTextureSize < window.LaserSheetShadows.SIZE) {
                    throw new Error('Projector shadows need WebGL 2 and a 512-pixel render target.');
                }
                this._laserSheetShadows = new window.LaserSheetShadows(this);
                this._laserSheetShadows.attachFan(sheetMat);
                this._laserSheetShadows.attachFan(hazeMat);
            } catch (error) {
                this._laserSheetShadows?.dispose();
                this._laserSheetShadows = null;
                console.error('Laser-sheet shadows unavailable:', error);
                this.showErrorMessage?.('Laser-sheet shadows are unavailable on this device.');
            }
        }

        // The second truss projector's fan. Hardware instances share the source
        // geometry and materials, so colour, alpha and smoke flow stay in lockstep
        // and both projectors cost the two source draws, not two more noise textures.
        // Visibility stays independent through isVisible; the source is never hidden
        // while this follower is meant to draw.
        const sheetB = sheet.createInstance("laserSheetRight");
        sheetB.parent = this._laserSheetMounts.ceilingRight.housing;
        sheetB.position.set(0, 0, 0.25);
        const hazeB = hazeSheet.createInstance("laserSheetHazeRight");
        hazeB.parent = this._laserSheetMounts.ceilingRight.housing;
        hazeB.position.set(0, 0.012, 0.25);
        hazeB.scaling.set(0.985, 1, 0.985);
        sheetB.isVisible = false;
        hazeB.isVisible = false;
        this._laserSheetFanB = { sheet: sheetB, haze: hazeB };

        
        // 4. Light Source (Actual light projection) - DISABLED for performance
        // DISABLED: Laser sheet SpotLight adds to uniform buffer count
        // Visual effect from emissive laser sheet mesh is sufficient
        this.laserLight = null; // Disabled - visual sheet provides the effect
        
        // Remove old fan if it exists (cleanup)
        this.laserFan = null;
        
        // Add to glow layer for bloom effect
        if (this.glowLayer) {
            this.glowLayer.addIncludedOnlyMesh(this.laserSheet);
            this.glowLayer.addIncludedOnlyMesh(this.laserSheetHaze);
            this.glowLayer.addIncludedOnlyMesh(sheetB);
            this.glowLayer.addIncludedOnlyMesh(hazeB);
            for (const mount of Object.values(this._laserSheetMounts)) {
                this.glowLayer.addIncludedOnlyMesh(mount.aperture);
            }
        }

        this.configureLaserSheetVariant();
        
        log.info('✨ Laser sheet effect created with hyperrealistic source');
    }

    /**
     * Periodically tileable 4-octave fractal value noise ported from VRCLUB-UNITY (`LightingRigBuilder.Common.cs: NoiseTexture`).
     * Unlike `BABYLON.NoiseProceduralTexture` (which is non-periodic on [0..1] and low-contrast at brightness 0.62),
     * this tiles seamlessly under UV scrolling and has crisp dark voids + bright smoke wisps (`uScale` x `vScale`).
     */
    _createLaserSheetNoiseTexture(name, size, uScale, vScale, seed = 0) {
        const n = Math.max(64, size | 0);
        if (typeof document === 'undefined' || !BABYLON.DynamicTexture) {
            const fallback = new BABYLON.NoiseProceduralTexture(name, n, this.scene);
            fallback.getAlphaFromRGB = true;
            fallback.uScale = uScale;
            fallback.vScale = vScale;
            return fallback;
        }
        const tex = new BABYLON.DynamicTexture(name, { width: n, height: n }, this.scene, false);
        const ctx = tex.getContext();
        const img = ctx.createImageData(n, n);
        const data = img.data;
        const hash = (x, y) => {
            let h = (Math.imul(x + seed, 374761393) + Math.imul(y + seed * 31, 668265263)) >>> 0;
            h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
            return ((h ^ (h >>> 16)) & 0xffff) / 65535;
        };
        const valueNoise = (x, y, period) => {
            const x0 = Math.floor(x), y0 = Math.floor(y);
            let fx = x - x0, fy = y - y0;
            fx = fx * fx * (3 - 2 * fx);
            fy = fy * fy * (3 - 2 * fy);
            const xa = ((x0 % period) + period) % period, xb = (xa + 1) % period;
            const ya = ((y0 % period) + period) % period, yb = (ya + 1) % period;
            const a = hash(xa, ya) + (hash(xb, ya) - hash(xa, ya)) * fx;
            const b = hash(xa, yb) + (hash(xb, yb) - hash(xa, yb)) * fx;
            return a + (b - a) * fy;
        };
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                let v = 0, amp = 0.5, norm = 0;
                for (let o = 0; o < 4; o++) {
                    const cells = 4 << o;
                    v += amp * valueNoise((x * cells) / n, (y * cells) / n, cells);
                    norm += amp;
                    amp *= 0.5;
                }
                // High-contrast smoke curve from VRCLUB-UNITY so dark air gaps and bright smoke wisps read clearly
                const c = Math.max(0, Math.min(1, (v / norm) * 1.48 - 0.18));
                const byte = Math.round(c * 255);
                const idx = (y * n + x) * 4;
                data[idx] = byte;
                data[idx + 1] = byte;
                data[idx + 2] = byte;
                data[idx + 3] = 255;
            }
        }
        ctx.putImageData(img, 0, 0);
        tex.update(false);
        tex.wrapU = BABYLON.Texture ? BABYLON.Texture.WRAP_ADDRESSMODE : 1;
        tex.wrapV = BABYLON.Texture ? BABYLON.Texture.WRAP_ADDRESSMODE : 1;
        tex.uScale = uScale;
        tex.vScale = vScale;
        tex.getAlphaFromRGB = true;
        return tex;
    }

    /**
     * Which truss projectors emit, per `laserSheetOrigin`:
     *   'both' (default) - the left fan leads and the right fan mirrors it, together;
     *   'ceilingLeft' / 'ceilingRight' - that projector alone, the other stays dark.
     * `laserSheetSource` / `laserSheet` always describe the LEAD projector;
     * `_laserSheetFollower` is the second one in 'both' and null otherwise.
     */
    configureLaserSheetVariant() {
        if (!this.laserSheetSource) return;

        const origin = this.laserSheetOrigin;
        const both = origin !== 'ceilingLeft' && origin !== 'ceilingRight';
        const leadSide = origin === 'ceilingRight' ? 'ceilingRight' : 'ceilingLeft';
        // NOCTURNE geometry is tuned against the two planes' CROSSING, which is what the eye follows.
        // Each plane only turns ~2 deg/s, but where two near-parallel planes meet the
        // crossing line runs far faster (measured median 1.6 m/s, 7.5 m/s peak, 3-5 m over
        // the floor with the old 0.10 rad inward aim and 0.9 rad trail). A wider inward aim
        // and a smaller phase trail make the crossing a slow drift (~0.4 m/s, under 1 m/s)
        // that stays just above head height (2.0-3.6 m at mid-room). test/sheet.test.mjs
        // measures both venues on real Babylon maths; retune against that, not by eye.
        const gashouderSheet = Boolean(this.gashouderLighting?.laserSheetPositions);
        const restYaw = mountSide => gashouderSheet
            ? this.gashouderLighting.laserSheetPositions[mountSide === 'ceilingRight' ? 1 : 0].yaw
            : (mountSide === 'ceilingRight' ? -0.20 : 0.20);
        this._laserSheetBasePitch = gashouderSheet ? 0.12 : this.paradisoRig?.laserSheetPitch ?? 0.53;
        this._laserSheetBaseYaw = restYaw(leadSide);
        this._laserSheetPitchRange = gashouderSheet ? 0.10 : this.paradisoRig?.laserSheetPitchRange ?? 0.06;
        this._laserSheetYawRange = 0.12;
        this._laserSheetTrail = gashouderSheet ? 0.08 : 0.5;

        const mounts = this._laserSheetMounts;
        this._laserSheetFollower = null;
        if (mounts && mounts[leadSide]) {
            const lead = mounts[leadSide];
            this.laserSheetSource = lead.housing;
            this.laserAperture = lead.aperture;
            if (this.laserSheet) this.laserSheet.parent = lead.housing;
            if (this.laserSheetHaze) this.laserSheetHaze.parent = lead.housing;

            const fanB = this._laserSheetFanB;
            const followerSide = both ? 'ceilingRight' : null;
            if (followerSide) this._laserSheetFollower = { mount: mounts[followerSide], fan: fanB };
            if (fanB && !both) { fanB.sheet.isVisible = false; fanB.haze.isVisible = false; }

            // A projector that is not emitting parks at its rest aim with a dark slit.
            for (const [mountSide, mount] of Object.entries(mounts)) {
                if (mountSide === leadSide || mountSide === followerSide) continue;
                mount.housing.rotation.x = this._laserSheetBasePitch;
                mount.housing.rotation.y = restYaw(mountSide);
                mount.aperture.material.emissiveColor = this._laserApertureOff;
            }
            if (followerSide) {
                mounts[followerSide].housing.rotation.x = this._laserSheetBasePitch;
                mounts[followerSide].housing.rotation.y = restYaw(followerSide);
            }
        }

        this.laserSheetSource.rotation.x = this._laserSheetBasePitch;
        this.laserSheetSource.rotation.y = this._laserSheetBaseYaw;
    }

    createMirrorBall() {
        // === DRAMATIC MIRROR/DISCO BALL EFFECT ===
        // Professional mirror ball suspended from center truss with dedicated spotlight
        
        const rigBall = this.paradisoRig?.mirrorBall;
        const ballY = rigBall ? rigBall.y : this.gashouderLighting ? this.gashouderLighting.mountY - 1.5 : 6.5;
        const ballZ = rigBall ? rigBall.z : this.gashouderLighting ? 0 : -12;
        const ballPosition = new BABYLON.Vector3(0, ballY, ballZ);
        
        // === MIRROR BALL SPHERE ===
        const mirrorBall = BABYLON.MeshBuilder.CreateSphere("mirrorBall", {
            diameter: 1.2, // Professional club-size mirror ball
            segments: 32   // High detail for reflections
        }, this.scene);
        mirrorBall.position = ballPosition;
        
        // Highly reflective material with FACETED appearance (like real disco balls)
        const mirrorBallMat = new BABYLON.PBRMetallicRoughnessMaterial("mirrorBallMat", this.scene);
        mirrorBallMat.baseColor = new BABYLON.Color3(0.95, 0.95, 0.95); // Bright silver
        mirrorBallMat.metallic = 1.0;  // Fully metallic
        mirrorBallMat.roughness = 0.15; // Increased roughness for faceted mirror appearance (was 0.05)
        mirrorBallMat.reflectivityColor = new BABYLON.Color3(1, 1, 1);
        mirrorBallMat.maxSimultaneousLights = this.maxLights;

        // VR FIX: a pure-metallic surface only renders via environment reflection,
        // and VR drops scene.environmentIntensity to 0.15 (vs 0.5 desktop), making
        // the ball nearly invisible. We give it a faint silver emissive floor so
        // the geometry always has presence, plus we boost the material-level env
        // intensity to compensate for the dimmer scene-level multiplier.
        mirrorBallMat.emissiveColor = new BABYLON.Color3(0.12, 0.12, 0.14);
        mirrorBallMat.environmentIntensity = 6.0; // was 1.8 — compensates for VR's dim scene env

        // Use environment reflection for realistic mirror effect
        if (this.scene.environmentTexture) {
            // (intensity already set above; kept for clarity if env texture loads later)
            mirrorBallMat.environmentIntensity = 6.0;
        }
        
        // Add bump map for faceted appearance (using vertex normals)
        // This makes it look like many small square mirrors instead of one smooth sphere
        mirrorBall.convertToFlatShadedMesh(); // Creates hard edges between faces = disco ball facets!
        
        mirrorBall.material = mirrorBallMat;
        mirrorBall.isPickable = false;

        // Actual tile highlights: 24 x 12 thin-instance mirror squares follow the ball's
        // rotation and sit slightly outside the flat-shaded sphere. This keeps the sphere
        // inexpensive while giving the hardware visible silver/colour tile boundaries.
        const mirrorTileMat = new BABYLON.PBRMetallicRoughnessMaterial("mirrorBallTileMat", this.scene);
        mirrorTileMat.baseColor = new BABYLON.Color3(0.82, 0.84, 0.88);
        mirrorTileMat.metallic = 1.0;
        mirrorTileMat.roughness = 0.08;
        mirrorTileMat.reflectivityColor = new BABYLON.Color3(1, 1, 1);
        mirrorTileMat.emissiveColor = new BABYLON.Color3(0.12, 0.12, 0.14);
        mirrorTileMat.environmentIntensity = 6.0;
        mirrorTileMat.maxSimultaneousLights = this.maxLights;

        const mirrorTileColumns = 24;
        const mirrorTileRows = 12;
        const mirrorTileCount = mirrorTileColumns * mirrorTileRows;
        const mirrorTileMatrices = new Float32Array(mirrorTileCount * 16);
        const facetNormals = new Float32Array(mirrorTileCount * 3);
        const facetCenters = new Float32Array(mirrorTileCount * 3);
        const mirrorTiles = BABYLON.MeshBuilder.CreatePlane("mirrorBallTiles", { size: 1 }, this.scene);
        mirrorTiles.parent = mirrorBall;
        mirrorTiles.position.setAll(0);
        mirrorTiles.material = mirrorTileMat;
        mirrorTiles.isPickable = false;
        mirrorTiles.alwaysSelectAsActiveMesh = true;
        mirrorTiles.thinInstanceSetBuffer('matrix', mirrorTileMatrices, 16, false);
        mirrorTiles.thinInstanceCount = mirrorTileCount;
        mirrorTiles.setEnabled(false);

        for (let row = 0; row < mirrorTileRows; row++) {
            const phi = ((row + 0.5) / mirrorTileRows) * Math.PI;
            const sinPhi = Math.sin(phi);
            const cosPhi = Math.cos(phi);
            const tileHeight = (Math.PI * 0.6 / mirrorTileRows) * 0.82;
            const tileWidth = (Math.PI * 2 * 0.6 * Math.max(0.12, sinPhi) / mirrorTileColumns) * 0.82;
            for (let column = 0; column < mirrorTileColumns; column++) {
                const theta = ((column + 0.5) / mirrorTileColumns) * Math.PI * 2;
                const cosTheta = Math.cos(theta);
                const sinTheta = Math.sin(theta);
                const nx = sinPhi * cosTheta;
                const ny = cosPhi;
                const nz = sinPhi * sinTheta;
                const ux = cosPhi * cosTheta;
                const uy = -sinPhi;
                const uz = cosPhi * sinTheta;
                const vx = sinTheta;
                const vy = 0;
                const vz = -cosTheta;
                const cx = nx * 0.606;
                const cy = ny * 0.606;
                const cz = nz * 0.606;
                const offset = (row * mirrorTileColumns + column) * 16;
                mirrorTileMatrices[offset] = ux * tileHeight;
                mirrorTileMatrices[offset + 1] = uy * tileHeight;
                mirrorTileMatrices[offset + 2] = uz * tileHeight;
                mirrorTileMatrices[offset + 3] = 0;
                mirrorTileMatrices[offset + 4] = vx * tileWidth;
                mirrorTileMatrices[offset + 5] = vy * tileWidth;
                mirrorTileMatrices[offset + 6] = vz * tileWidth;
                mirrorTileMatrices[offset + 7] = 0;
                mirrorTileMatrices[offset + 8] = nx;
                mirrorTileMatrices[offset + 9] = ny;
                mirrorTileMatrices[offset + 10] = nz;
                mirrorTileMatrices[offset + 11] = 0;
                mirrorTileMatrices[offset + 12] = cx;
                mirrorTileMatrices[offset + 13] = cy;
                mirrorTileMatrices[offset + 14] = cz;
                mirrorTileMatrices[offset + 15] = 1;
                const facetOffset = (row * mirrorTileColumns + column) * 3;
                facetNormals[facetOffset] = nx;
                facetNormals[facetOffset + 1] = ny;
                facetNormals[facetOffset + 2] = nz;
                facetCenters[facetOffset] = cx;
                facetCenters[facetOffset + 1] = cy;
                facetCenters[facetOffset + 2] = cz;
            }
        }
        mirrorTiles.thinInstanceBufferUpdated('matrix');
        this.mirrorTileBatch = {
            mesh: mirrorTiles,
            material: mirrorTileMat,
            matrices: mirrorTileMatrices,
            count: mirrorTileCount
        };
        
        // === HANGING CABLE/CHAIN ===
        const cableTop = this.gashouderLighting ? window.GASHOUDER_VENUE.dimensions.centreHeight - 0.35
            : rigBall ? window.ParadisoLayout.ceilingY(0) - 0.1 : ballY + 1.5;
        const cableHeight = cableTop - ballY;
        const cable = BABYLON.MeshBuilder.CreateCylinder("mirrorBallCable", {
            diameter: 0.02,
            height: cableHeight,
            tessellation: 8
        }, this.scene);
        cable.position = new BABYLON.Vector3(0, ballY + cableHeight / 2, ballZ);
        cable.setPivotPoint(new BABYLON.Vector3(0, cableHeight / 2, 0));
        
        const cableMat = this.materialFactory.createPBRMaterial("cableMat", {
            baseColor: [0.1, 0.1, 0.1],
            metallic: 0.7,
            roughness: 0.4
        });
        cable.material = cableMat;
        cable.isPickable = false;
        this.mirrorBallCable = cable;
        
        // === MULTIPLE VISUAL SPOTLIGHTS FOR MIRROR BALL ===
        // These remain emissive optics only. Enabling a real SpotLight when the cue starts
        // changes the light UBO layout after static PBR materials have been frozen, which
        // invalidates unrelated avatar, DJ and truss draws on WebGL. Surface spots and the
        // fixture-driven ambient bounce provide the reflected illumination instead.
        this.mirrorBallSpotlights = [];
        this.mirrorBallBeams = [];
        this.mirrorBallHousings = [];
        
        // UPGRADE: Create shared gradient texture for all mirror ball beams (was 4 separate 512px textures)
        // Longitudinal + radial pinspot profile: U across the beam (tight Gaussian core + soft penumbra edge),
        // V along the shaft from lens aperture (hot collimated exit) to the mirror ball (inverse-square spread).
        if (!this._mirrorBeamGradientTexture) {
            const mbGradTex = new BABYLON.DynamicTexture("sharedMirrorBeamGradient", { width: 256, height: 256 }, this.scene, false);
            const mbCtx = mbGradTex.getContext();
            const img = mbCtx.createImageData(256, 256);
            const data = img.data;
            for (let y = 0; y < 256; y++) {
                // V=0 at bottom (-Y, lens aperture), V=1 at top (+Y, mirror ball) in cylinder UV space
                const v = y / 255;
                const entryFade = Math.min(1, v / 0.04); // crisp exit from lens face without hard clipping
                const inverseSq = 1 / (1 + 1.15 * v * v);
                const ballSoftFade = v > 0.88 ? Math.max(0, 1 - (v - 0.88) / 0.12) : 1;
                const axial = entryFade * (0.38 + 0.62 * inverseSq) * (0.55 + 0.45 * ballSoftFade);
                for (let x = 0; x < 256; x++) {
                    const u = (x / 255) * 2 - 1;
                    const r = Math.abs(u);
                    // Collimated pinspot core + soft field penumbra
                    const core = Math.exp(-(r * r) / 0.14);
                    const halo = 0.35 * Math.exp(-(r * r) / 0.52) * Math.max(0, 1 - r);
                    const a = Math.min(1, Math.max(0, (core * 0.78 + halo) * axial));
                    const idx = (y * 256 + x) * 4;
                    data[idx] = 255;
                    data[idx + 1] = 255;
                    data[idx + 2] = 255;
                    data[idx + 3] = Math.round(a * 255);
                }
            }
            mbCtx.putImageData(img, 0, 0);
            mbGradTex.update();
            mbGradTex.hasAlpha = true;
            mbGradTex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
            mbGradTex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
            this._mirrorBeamGradientTexture = mbGradTex;
        }
        
        // UPGRADE: Share housing materials across all 4 mirror ball fixtures
        const sharedMirrorHousingMat = this.materialFactory.createPBRMaterial("sharedMirrorHousingMat", {
            mutable: true,
            baseColor: [0.08, 0.08, 0.10],
            metallic: 0.88,
            roughness: 0.28,
            emissiveColor: [0, 0, 0],
            detail: 'castMetal',
            detailScale: 5
        });
        
        const sharedMirrorBezelMat = this.materialFactory.createPBRMaterial("pinspotBezelMatShared", {
            baseColor: [0.15, 0.15, 0.16],
            metallic: 0.95,
            roughness: 0.16,
            detail: 'brushedMetal',
            detailScale: 4
        }, true);

        const sharedMirrorClampMat = this.materialFactory.createPBRMaterial("pinspotClampMatShared", {
            baseColor: [0.1, 0.1, 0.1],
            metallic: 0.9,
            roughness: 0.4,
            detail: 'castMetal',
            detailScale: 4
        }, true);
        
        const rigPinspots = (this.gashouderLighting || this.paradisoRig)?.mirrorPinspotPositions;
        const spotlightConfigs = rigPinspots
            ? rigPinspots.map((position, index) => {
                return {
                    pos: new BABYLON.Vector3(position.x, position.y, position.z),
                    name: `Ring-${index + 1}`
                };
            })
            : [
            { pos: new BABYLON.Vector3(4, 7.5, -8), name: "Front-Right" },
            { pos: new BABYLON.Vector3(-4, 7.5, -8), name: "Front-Left" },
            { pos: new BABYLON.Vector3(4, 7.5, -16), name: "Back-Right" },
            { pos: new BABYLON.Vector3(-4, 7.5, -16), name: "Back-Left" }
        ];

        const baseMat = this.materialFactory.getPreset('lightFixture');
        const sharedMirrorLensMat = new BABYLON.StandardMaterial('mirrorLensMatShared', this.scene);
        sharedMirrorLensMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorLensMat.specularColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorLensMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorLensMat.disableLighting = true;
        sharedMirrorLensMat.backFaceCulling = false;

        const sharedMirrorSourceMat = new BABYLON.StandardMaterial('mirrorSourceMatShared', this.scene);
        sharedMirrorSourceMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorSourceMat.specularColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorSourceMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorSourceMat.disableLighting = true;
        sharedMirrorSourceMat.backFaceCulling = false;

        const sharedMirrorFlareMat = new BABYLON.StandardMaterial('mirrorFlareMatShared', this.scene);
        sharedMirrorFlareMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorFlareMat.specularColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorFlareMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorFlareMat.opacityTexture = this._mirrorSpotFalloffTexture || this._mirrorBeamGradientTexture;
        sharedMirrorFlareMat.alpha = 0.4;
        sharedMirrorFlareMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        sharedMirrorFlareMat.disableLighting = true;
        sharedMirrorFlareMat.disableDepthWrite = true;
        sharedMirrorFlareMat.backFaceCulling = false;

        const sharedMirrorBeamMat = new BABYLON.PBRMaterial('mirrorSpotBeamMatShared', this.scene);
        sharedMirrorBeamMat.albedoColor = new BABYLON.Color3(0, 0, 0);
        sharedMirrorBeamMat.metallic = 0;
        sharedMirrorBeamMat.roughness = 1;
        sharedMirrorBeamMat.maxSimultaneousLights = this.maxLights;
        sharedMirrorBeamMat.emissiveTexture = this._mirrorBeamGradientTexture;
        sharedMirrorBeamMat.emissiveColor = this.mirrorBallSpotlightColor.scale(0.6);
        sharedMirrorBeamMat.emissiveIntensity = 1.35;
        sharedMirrorBeamMat.opacityTexture = this._mirrorBeamGradientTexture;
        sharedMirrorBeamMat.alpha = 0.07;
        sharedMirrorBeamMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
        sharedMirrorBeamMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        sharedMirrorBeamMat.disableDepthWrite = true;
        sharedMirrorBeamMat.fogEnabled = false;
        sharedMirrorBeamMat.opacityFresnel = new BABYLON.FresnelParameters();
        sharedMirrorBeamMat.opacityFresnel.leftColor = new BABYLON.Color3(0.04, 0.04, 0.04);
        sharedMirrorBeamMat.opacityFresnel.rightColor = new BABYLON.Color3(0.95, 0.95, 0.95);
        sharedMirrorBeamMat.opacityFresnel.bias = 0.08;
        sharedMirrorBeamMat.opacityFresnel.power = 1.8;
        sharedMirrorBeamMat.backFaceCulling = false;
        sharedMirrorBeamMat.disableLighting = true;
        sharedMirrorBeamMat.unlit = true;

        const riggingClampParts = [];
        const riggingMountParts = [];
        const bezelParts = [];
        
        spotlightConfigs.forEach((config, index) => {
            const toBall = ballPosition.subtract(config.pos);
            const direction = toBall.clone().normalize();
            
            this.mirrorBallSpotlights.push(null);
            
            // === HYPERREALISTIC PINSPOT / MOVING-HEAD FIXTURE ON TRUSS ===
            // Cylinder/Torus primitives have their barrel/ring axis along local +Y.
            // Align local +Y with `direction` (from fixture to mirror ball) so the barrel,
            // recessed cowling, chrome bezel and optical lens aim straight at the ball.
            const up = BABYLON.Vector3.Up();
            const rotAxis = BABYLON.Vector3.Cross(up, direction).normalize();
            const rotAngle = Math.acos(Math.min(1, Math.max(-1, BABYLON.Vector3.Dot(up, direction))));
            const barrelQuat = BABYLON.Quaternion.RotationAxis(rotAxis, rotAngle);
            // Disc primitives lie in local XY with normal along ±Z; align local +Z with `direction`.
            const zAxis = new BABYLON.Vector3(0, 0, 1);
            const discAxis = BABYLON.Vector3.Cross(zAxis, direction).normalize();
            const discAngle = Math.acos(Math.min(1, Math.max(-1, BABYLON.Vector3.Dot(zAxis, direction))));
            const discQuat = BABYLON.Quaternion.RotationAxis(discAxis, discAngle);
            const panYaw = Math.atan2(direction.x, direction.z);

            const trussChordY = config.pos.y + 0.5;
            // Truss C-clamp on the lower chord and safety cable loop
            const clamp = BABYLON.MeshBuilder.CreateTorus(`mirrorClamp${index}`, {
                diameter: 0.12,
                thickness: 0.02,
                tessellation: 14,
                arc: 0.85
            }, this.scene);
            clamp.position.set(config.pos.x, trussChordY, config.pos.z);
            clamp.rotation.x = Math.PI / 2;
            clamp.rotation.z = Math.PI;
            riggingClampParts.push(clamp);

            const clampBolt = BABYLON.MeshBuilder.CreateCylinder(`mirrorClampBolt${index}`, {
                diameter: 0.028,
                height: 0.075,
                tessellation: 8
            }, this.scene);
            clampBolt.position.set(config.pos.x + (config.pos.x >= 0 ? 0.055 : -0.055), trussChordY, config.pos.z);
            clampBolt.rotation.z = Math.PI / 2;
            riggingClampParts.push(clampBolt);

            const safetyCable = BABYLON.MeshBuilder.CreateTorus(`mirrorSafetyCable${index}`, {
                diameter: 0.15,
                thickness: 0.005,
                tessellation: 14
            }, this.scene);
            safetyCable.position.set(config.pos.x, trussChordY - 0.05, config.pos.z);
            safetyCable.rotation.x = Math.PI / 2;
            riggingClampParts.push(safetyCable);

            // Vertical drop pipe from truss down to the horizontal fixture base
            const dropPipe = BABYLON.MeshBuilder.CreateCylinder(`mirrorDropPipe${index}`, {
                diameter: 0.04,
                height: 0.28,
                tessellation: 12
            }, this.scene);
            dropPipe.position.set(config.pos.x, config.pos.y + 0.36, config.pos.z);
            riggingMountParts.push(dropPipe);
            
            // Base mount (hangs level under the truss drop pipe, panned toward the mirror ball)
            const base = BABYLON.MeshBuilder.CreateBox(`mirrorFixtureBase${index}`, {
                width: 0.36,
                height: 0.09,
                depth: 0.36
            }, this.scene);
            base.position.set(config.pos.x, config.pos.y + 0.20, config.pos.z);
            base.rotation.y = panYaw;
            riggingMountParts.push(base);

            // U-bracket yoke arms connecting the level base to the tilted barrel pivot at config.pos
            const yokeCross = BABYLON.MeshBuilder.CreateBox(`mirrorYokeCross${index}`, {
                width: 0.42,
                height: 0.045,
                depth: 0.12
            }, this.scene);
            yokeCross.position.set(config.pos.x, config.pos.y + 0.14, config.pos.z);
            yokeCross.rotation.y = panYaw;
            riggingMountParts.push(yokeCross);

            const cosYaw = Math.cos(panYaw), sinYaw = Math.sin(panYaw);
            for (const side of [-0.185, 0.185]) {
                const arm = BABYLON.MeshBuilder.CreateBox(`mirrorYokeArm${index}_${side < 0 ? 'L' : 'R'}`, {
                    width: 0.042,
                    height: 0.20,
                    depth: 0.11
                }, this.scene);
                arm.position.set(config.pos.x + side * cosYaw, config.pos.y + 0.05, config.pos.z - side * sinYaw);
                arm.rotation.y = panYaw;
                riggingMountParts.push(arm);
            }
            
            // Main fixture body (tapered cylindrical pinspot barrel aimed along `direction`, instanced across all 4 pinspots)
            const barrelOffset = 0.05;
            const barrelLength = 0.56;
            const frontApertureDist = barrelOffset + barrelLength * 0.5; // 0.33m forward of pivot
            const housing = index
                ? this.mirrorBallHousings[0].mesh.createInstance(`mirrorSpotHousing${index}`)
                : BABYLON.MeshBuilder.CreateCylinder(`mirrorSpotHousing${index}`, {
                    diameterTop: 0.34,     // Front aperture end (+Y along direction)
                    diameterBottom: 0.40,  // Rear heatsink end (-Y)
                    height: barrelLength,
                    tessellation: 24
                }, this.scene);
            housing.position = config.pos.add(direction.scale(barrelOffset));
            housing.rotationQuaternion = barrelQuat;
            if (!index) housing.material = sharedMirrorHousingMat;
            housing.isPickable = false;

            // Rear cooling heatsink cap
            const rearCap = BABYLON.MeshBuilder.CreateCylinder(`mirrorRearCap${index}`, {
                diameterTop: 0.38,
                diameterBottom: 0.30,
                height: 0.08,
                tessellation: 20
            }, this.scene);
            rearCap.position = config.pos.add(direction.scale(barrelOffset - barrelLength * 0.5 - 0.04));
            rearCap.rotationQuaternion = barrelQuat;
            riggingMountParts.push(rearCap);
            
            // Front bezel/cowling rim (chrome ring around the front lens aperture, axis along `direction`)
            const bezel = BABYLON.MeshBuilder.CreateTorus(`mirrorBezel${index}`, {
                diameter: 0.33,
                thickness: 0.032,
                tessellation: 28
            }, this.scene);
            bezel.position = config.pos.add(direction.scale(frontApertureDist));
            bezel.rotationQuaternion = barrelQuat;
            bezelParts.push(bezel);
            
            // Recessed glass condenser lens (cylindrical element flush inside the front bezel)
            const lensDist = frontApertureDist - 0.015;
            const lens = index
                ? this.mirrorBallHousings[0].lens.createInstance(`mirrorSpotLens${index}`)
                : BABYLON.MeshBuilder.CreateCylinder(`mirrorSpotLens${index}`, {
                    diameter: 0.30,
                    height: 0.024,
                    tessellation: 28
                }, this.scene);
            lens.position = config.pos.add(direction.scale(lensDist));
            lens.rotationQuaternion = barrelQuat;
            if (!index) lens.material = sharedMirrorLensMat;
            lens.renderingGroupId = 2;
            lens.isPickable = false;
            
            // Deep recessed LED/discharge emitter die inside the reflector barrel (smaller than barrel so it never pokes through)
            const lightSource = index
                ? this.mirrorBallHousings[0].lightSource.createInstance(`mirrorLightSource${index}`)
                : BABYLON.MeshBuilder.CreateSphere(`mirrorLightSource${index}`, {
                    diameter: 0.16,
                    segments: this.isQuestBrowser ? 6 : 12
                }, this.scene);
            lightSource.position = config.pos.add(direction.scale(lensDist - 0.04));
            if (!index) lightSource.material = sharedMirrorSourceMat;
            lightSource.renderingGroupId = 2;
            lightSource.isPickable = false;
            
            // Soft optical aperture bloom disc just outside the front lens face
            const emissionPos = config.pos.add(direction.scale(frontApertureDist + 0.012));
            const flare = index
                ? this.mirrorBallHousings[0].flare.createInstance(`mirrorFlare${index}`)
                : BABYLON.MeshBuilder.CreateDisc(`mirrorFlare${index}`, {
                    radius: 0.20,
                    tessellation: 28
                }, this.scene);
            flare.position = emissionPos.clone();
            flare.rotationQuaternion = discQuat;
            if (!index) flare.material = sharedMirrorFlareMat;
            flare.renderingGroupId = 2;
            flare.isPickable = false;

            if (this.glowLayer) {
                this.glowLayer.addIncludedOnlyMesh(lens);
                this.glowLayer.addIncludedOnlyMesh(lightSource);
                this.glowLayer.addIncludedOnlyMesh(flare);
            }
            
            this.mirrorBallHousings.push({ 
                mesh: housing, 
                material: sharedMirrorHousingMat,
                lens: lens,
                lensMaterial: sharedMirrorLensMat,
                lightSource: lightSource,
                sourceMaterial: sharedMirrorSourceMat,
                flare: flare,
                flareMaterial: sharedMirrorFlareMat
            });
            
            // === COLLIMATED INCIDENT PINSPOT BEAM ===
            const targetPoint = ballPosition.subtract(direction.scale(0.18));
            const beamLength = BABYLON.Vector3.Distance(emissionPos, targetPoint);
            const beam = index
                ? this.mirrorBallBeams[0].mesh.createInstance(`mirrorSpotBeam${index}`)
                : BABYLON.MeshBuilder.CreateCylinder(`mirrorSpotBeam${index}`, {
                    diameterTop: 1.18,     // Envelopes the 1.20m mirror ball at the target end (+Y)
                    diameterBottom: 0.26,  // Matches the 0.30m front lens aperture at the fixture end (-Y)
                    height: 1,
                    tessellation: 24,
                    cap: BABYLON.Mesh.NO_CAP
                }, this.scene);
            
            beam.position = BABYLON.Vector3.Center(emissionPos, targetPoint);
            beam.rotationQuaternion = barrelQuat.clone();
            beam.scaling.y = beamLength;
            if (!index) beam.material = sharedMirrorBeamMat;
            beam.isPickable = false;
            beam.visibility = 1.0;
            beam.renderingGroupId = 1;
            beam.computeWorldMatrix(true);
            beam.freezeWorldMatrix();
            beam.doNotSyncBoundingInfo = true;
            beam.setEnabled(false);
            
            this.mirrorBallBeams.push({
                mesh: beam,
                material: sharedMirrorBeamMat,
                texture: this._mirrorBeamGradientTexture,
                origin: emissionPos.clone(),
                direction: direction.clone(),
                length: beamLength,
                isIncidentLight: config.isRealLight
            });
            
            // UPGRADE: Freeze static fixture hardware (housing, base, bezel, lens, source, flare don't move)
            housing.computeWorldMatrix(true);
            housing.freezeWorldMatrix();
            housing.doNotSyncBoundingInfo = true;
            lens.computeWorldMatrix(true);
            lens.freezeWorldMatrix();
            lens.doNotSyncBoundingInfo = true;
            lightSource.computeWorldMatrix(true);
            lightSource.freezeWorldMatrix();
            lightSource.doNotSyncBoundingInfo = true;
            flare.computeWorldMatrix(true);
            flare.freezeWorldMatrix();
            flare.doNotSyncBoundingInfo = true;
        });

        for (const [name, parts, mat] of [
            ['mirrorSpotTrussClamps', riggingClampParts, sharedMirrorClampMat],
            ['mirrorSpotRiggingMounts', riggingMountParts, baseMat],
            ['mirrorSpotBezelMerged', bezelParts, sharedMirrorBezelMat]
        ]) {
            if (!parts.length) continue;
            const merged = BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, false);
            if (merged) {
                merged.name = name;
                merged.material = mat;
                merged.isPickable = false;
                merged.freezeWorldMatrix();
                merged.doNotSyncBoundingInfo = true;
            }
        }
        
        const maxSpots = this.qualityTiers.ultra.mirrorSpots;
        const maxRays = this.qualityTiers.ultra.mirrorRays;

        const spotTexture = new BABYLON.DynamicTexture(
            'mirrorSpotFalloff',
            { width: 64, height: 64 },
            this.scene,
            false
        );
        const spotContext = spotTexture.getContext();
        const spotGradient = spotContext.createRadialGradient(32, 32, 0, 32, 32, 32);
        spotGradient.addColorStop(0, 'rgba(255,255,255,1)');
        spotGradient.addColorStop(0.35, 'rgba(255,255,255,0.9)');
        spotGradient.addColorStop(0.75, 'rgba(255,255,255,0.25)');
        spotGradient.addColorStop(1, 'rgba(255,255,255,0)');
        spotContext.fillStyle = spotGradient;
        spotContext.fillRect(0, 0, 64, 64);
        spotTexture.hasAlpha = true;
        spotTexture.update();
        this._mirrorSpotFalloffTexture = spotTexture;

        const spotMat = new BABYLON.StandardMaterial('sharedMirrorSpotMat', this.scene);
        spotMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        spotMat.specularColor = new BABYLON.Color3(0, 0, 0);
        spotMat.emissiveColor = this.mirrorBallSpotlightColor.clone();
        spotMat.alpha = 0.9;
        spotMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        spotMat.opacityTexture = spotTexture;
        spotMat.disableLighting = true;
        spotMat.disableDepthWrite = true;
        spotMat.fogEnabled = false;
        spotMat.backFaceCulling = false;
        const spots = BABYLON.MeshBuilder.CreatePlane('mirrorReflectionSpots', { size: 1 }, this.scene);
        spots.material = spotMat;
        spots.isPickable = false;
        spots.alwaysSelectAsActiveMesh = true;
        spots.setEnabled(false);
        const spotMatrices = new Float32Array(maxSpots * 16);
        const spotColors = new Float32Array(maxSpots * 4);
        spots.thinInstanceSetBuffer('matrix', spotMatrices, 16, false);
        spots.thinInstanceSetBuffer('color', spotColors, 4, false);
        spots.useVertexColors = true;
        spots.hasVertexAlpha = true;

        const rayMat = new BABYLON.StandardMaterial('sharedMirrorRayMat', this.scene);
        rayMat.diffuseColor = new BABYLON.Color3(0, 0, 0);
        rayMat.specularColor = new BABYLON.Color3(0, 0, 0);
        rayMat.emissiveColor = this.mirrorBallSpotlightColor.clone();
        rayMat.alpha = 0.18;
        rayMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
        rayMat.opacityTexture = this._mirrorBeamGradientTexture;
        rayMat.disableLighting = true;
        rayMat.disableDepthWrite = true;
        rayMat.fogEnabled = false;
        rayMat.backFaceCulling = false;
        const rays = BABYLON.MeshBuilder.CreateCylinder('mirrorOutgoingRays', {
            diameterTop: 0.25,
            diameterBottom: 0.03,
            height: 1,
            tessellation: 4,
            cap: BABYLON.Mesh.NO_CAP
        }, this.scene);
        rays.material = rayMat;
        rays.isPickable = false;
        rays.alwaysSelectAsActiveMesh = true;
        rays.setEnabled(false);
        const rayMatrices = new Float32Array(maxRays * 16);
        const rayColors = new Float32Array(maxRays * 4);
        rays.thinInstanceSetBuffer('matrix', rayMatrices, 16, false);
        rays.thinInstanceSetBuffer('color', rayColors, 4, false);
        rays.useVertexColors = true;
        rays.hasVertexAlpha = true;

        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        const directions = new Float32Array(maxSpots * 2);
        for (let i = 0; i < maxSpots; i++) {
            directions[i * 2] = goldenAngle * i;
            let latitude = 0.5 / maxSpots;
            let weight = 0.5;
            for (let index = i; index > 0; index = Math.floor(index / 2)) {
                latitude += (index % 2) * weight;
                weight *= 0.5;
            }
            directions[i * 2 + 1] = Math.acos(1 - 2 * latitude);
        }
        this.mirrorReflectionBatch = {
            spots,
            spotMat,
            spotMatrices,
            spotColors,
            rays,
            rayMat,
            rayMatrices,
            rayColors,
            rayOrigins: new Float32Array(maxRays * MIRROR_CANDIDATES_PER_DRAW * 3),
            rayDirections: new Float32Array(maxRays * MIRROR_CANDIDATES_PER_DRAW * 3),
            rayLengths: new Float32Array(maxRays * MIRROR_CANDIDATES_PER_DRAW),
            rayStrengths: new Float32Array(maxRays * MIRROR_CANDIDATES_PER_DRAW),
            rayCount: 0,
            directions,
            facetNormals,
            facetCenters,
            facetCount: mirrorTileCount,
            facetIndices: new Uint16Array(maxSpots * MIRROR_CANDIDATES_PER_DRAW),
            sourceIndices: new Uint8Array(maxSpots * MIRROR_CANDIDATES_PER_DRAW),
            spotFade: new Float32Array(maxSpots * MIRROR_CANDIDATES_PER_DRAW),
            rayFade: new Float32Array(maxRays * MIRROR_CANDIDATES_PER_DRAW),
            rotation: BABYLON.Matrix.Identity(),
            trace: { source: -1, strength: 0, dx: 0, dy: 0, dz: 0 },
            hit: { t: 0, px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 0 }
        };
        this.mirrorBallFacetNormals = facetNormals;
        this.mirrorBallFacetCenters = facetCenters;
        this.mirrorBallFacetCount = mirrorTileCount;
        // Keep each sampled tile paired with every pinspot; a source never steals another's path.
        const sourceCount = this.mirrorBallBeams.length;
        for (let i = 0; i < this.mirrorReflectionBatch.facetIndices.length; i++) {
            this.mirrorReflectionBatch.facetIndices[i] = (Math.floor(i / sourceCount) * 137) % mirrorTileCount;
            this.mirrorReflectionBatch.sourceIndices[i] = i % sourceCount;
        }
        
        // Store references for animation and color updates
        this.mirrorBall = mirrorBall;
        this.mirrorBallRotation = 0; // Track rotation for animation
        this.mirrorBallCachedColors = {
            housingGlow: new BABYLON.Color3(),
            lensBright: new BABYLON.Color3(),
            sourceVeryBright: new BABYLON.Color3(),
            flareMedium: new BABYLON.Color3()
        };
        this.mirrorBallCachedColorSource = null;
        log.info(`✨ Mirror ball reflections batched into two draws (${maxSpots} spots, ${maxRays} rays)`);
    }

    _considerEntranceHit(k, minT, ox, oy, oz, dx, dy, dz,
        x0, x1, y0, y1, z0, z1, nx, ny, nz, out) {
        if (!(k > minT + 1e-5) || k >= out.t) return;
        const x = ox + dx * k, y = oy + dy * k, z = oz + dz * k;
        if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) return;
        out.t = k;
        out.px = x; out.py = y; out.pz = z;
        out.nx = nx; out.ny = ny; out.nz = nz;
    }

    _intersectEntranceInterior(ox, oy, oz, dx, dy, dz, minT, out) {
        const venue = typeof window !== 'undefined' && window.VenueLayout && window.VenueLayout.vestibule;
        if (!venue) return false;
        const stair = venue.stair;
        const rise = venue.streetLevel / stair.steps;
        const tread = (stair.zTop - stair.zBottom) / (stair.steps - 1);
        const ceilY = (venue.streetLevel || 2.8) + (venue.height || 3.7) - 0.02;
        out.t = Infinity;

        if (dy < -1e-6) {
            // Bottom landing including the 0.5 m doorway threshold (from z = -0.30 to stair.zBottom)
            this._considerEntranceHit((0.02 - oy) / dy, minT, ox, oy, oz, dx, dy, dz,
                -venue.halfWidth, venue.halfWidth, -Infinity, Infinity,
                -0.30, stair.zBottom + 0.012, 0, 1, 0, out);
            for (let i = 1; i < stair.steps; i++) {
                const y = i * rise + 0.012;
                const z0 = stair.zBottom + (i - 1) * tread;
                this._considerEntranceHit((y - oy) / dy, minT, ox, oy, oz, dx, dy, dz,
                    -stair.halfWidth, stair.halfWidth, -Infinity, Infinity,
                    z0 - 0.012, z0 + tread + 0.012, 0, 1, 0, out);
            }
            // Top landing and galleries at street level
            this._considerEntranceHit((venue.streetLevel + 0.03 - oy) / dy, minT,
                ox, oy, oz, dx, dy, dz, -venue.halfWidth, venue.halfWidth,
                -Infinity, Infinity, stair.zBottom - 0.012, venue.farZ + 0.3, 0, 1, 0, out);
        } else if (dy > 1e-6) {
            // Doorway lintel soffit and vestibule ceiling
            this._considerEntranceHit((3.24 - oy) / dy, minT, ox, oy, oz, dx, dy, dz,
                -venue.halfWidth, venue.halfWidth, -Infinity, Infinity,
                -0.30, venue.wallZ, 0, -1, 0, out);
            this._considerEntranceHit((ceilY - oy) / dy, minT, ox, oy, oz, dx, dy, dz,
                -venue.halfWidth, venue.halfWidth, -Infinity, Infinity,
                venue.wallZ, venue.farZ + 0.3, 0, -1, 0, out);
        }
        if (dz > 1e-6) {
            for (let i = 1; i <= stair.steps; i++) {
                const z = stair.zBottom + (i - 1) * tread - 0.012;
                this._considerEntranceHit((z - oz) / dz, minT, ox, oy, oz, dx, dy, dz,
                    -stair.halfWidth, stair.halfWidth, Math.max(0, (i - 1) * rise - 0.012), i * rise + 0.03,
                    -Infinity, Infinity, 0, 0, -1, out);
            }
            // Gallery front walls either side of the stairwell at z = stair.zBottom
            this._considerEntranceHit((stair.zBottom - 0.012 - oz) / dz, minT, ox, oy, oz, dx, dy, dz,
                -venue.halfWidth, -stair.halfWidth, 0, venue.streetLevel + 0.03,
                -Infinity, Infinity, 0, 0, -1, out);
            this._considerEntranceHit((stair.zBottom - 0.012 - oz) / dz, minT, ox, oy, oz, dx, dy, dz,
                stair.halfWidth, venue.halfWidth, 0, venue.streetLevel + 0.03,
                -Infinity, Infinity, 0, 0, -1, out);
            // Vestibule street wall / back plane
            this._considerEntranceHit((venue.farZ - 0.02 - oz) / dz, minT, ox, oy, oz, dx, dy, dz,
                -venue.halfWidth, venue.halfWidth, 0, ceilY,
                -Infinity, Infinity, 0, 0, -1, out);
        }
        // Doorway jambs and stairwell / gallery inner side walls at x = ±stair.halfWidth, plus outer vestibule walls
        if (dx > 1e-6) {
            this._considerEntranceHit((stair.halfWidth - 0.012 - ox) / dx, minT, ox, oy, oz, dx, dy, dz,
                -Infinity, Infinity, 0, venue.streetLevel + 0.46,
                -0.30, venue.farZ + 0.3, -1, 0, 0, out);
            this._considerEntranceHit((venue.halfWidth - 0.02 - ox) / dx, minT, ox, oy, oz, dx, dy, dz,
                -Infinity, Infinity, 0, ceilY,
                venue.wallZ, venue.farZ + 0.3, -1, 0, 0, out);
        } else if (dx < -1e-6) {
            this._considerEntranceHit((-stair.halfWidth + 0.012 - ox) / dx, minT, ox, oy, oz, dx, dy, dz,
                -Infinity, Infinity, 0, venue.streetLevel + 0.46,
                -0.30, venue.farZ + 0.3, 1, 0, 0, out);
            this._considerEntranceHit((-venue.halfWidth + 0.02 - ox) / dx, minT, ox, oy, oz, dx, dy, dz,
                -Infinity, Infinity, 0, ceilY,
                venue.wallZ, venue.farZ + 0.3, 1, 0, 0, out);
        }

        return Number.isFinite(out.t);
    }

    /**
     * Analytic ray vs the room's interior faces and entrance stair. Shared by the mirror-ball reflections and the
     * ceiling lasers. Writes distance, hit point and the inward surface normal into `out`; allocates nothing.
     */
    _intersectRoomInterior(ox, oy, oz, dx, dy, dz, out) {
        if (this.venueId === 'paradiso') return window.ParadisoLayout.intersect(ox, oy, oz, dx, dy, dz, out);
        if (this.venueId === 'gashouder') {
            const { dimensions } = window.GASHOUDER_VENUE;
            const radius = dimensions.innerRadius - 0.02;
            let t = Infinity, nx = 0, ny = 0, nz = 0;
            const horizontalLength = dx * dx + dz * dz;
            if (horizontalLength > 1e-8) {
                const b = 2 * (ox * dx + oz * dz);
                const c = ox * ox + oz * oz - radius * radius;
                const discriminant = b * b - 4 * horizontalLength * c;
                if (discriminant >= 0) {
                    const root = Math.sqrt(discriminant);
                    for (let i = 0; i < 2; i++) {
                        const candidate = (-b + (i ? root : -root)) / (2 * horizontalLength);
                        if (candidate <= 0 || candidate >= t) continue;
                        const x = ox + dx * candidate;
                        const z = oz + dz * candidate;
                        t = candidate;
                        nx = -x / radius; ny = 0; nz = -z / radius;
                    }
                }
            }

            const curve = this._ledWallCollider?._curveMeta;
            if (curve && horizontalLength > 1e-8) {
                const centerZ = curve.centerZ + curve.curveRadius;
                const relativeZ = oz - centerZ;
                const b = 2 * (ox * dx + relativeZ * dz);
                const c = ox * ox + relativeZ * relativeZ - curve.curveRadius * curve.curveRadius;
                const discriminant = b * b - 4 * horizontalLength * c;
                if (discriminant >= 0) {
                    const root = Math.sqrt(discriminant);
                    for (let i = 0; i < 2; i++) {
                        const candidate = (-b + (i ? root : -root)) / (2 * horizontalLength);
                        if (candidate <= 0 || candidate >= t) continue;
                        const x = ox + dx * candidate;
                        const y = oy + dy * candidate;
                        const z = oz + dz * candidate;
                        if (Math.abs(x) > curve.width / 2 || z > centerZ ||
                            y < curve.baseY || y > curve.baseY + curve.height) continue;
                        t = candidate;
                        nx = -x / curve.curveRadius; ny = 0; nz = (centerZ - z) / curve.curveRadius;
                    }
                }
            }

            if (dy < -1e-8) {
                const stage = window.GASHOUDER_VENUE.stage;
                if (curve && oy > stage.consoleTop) {
                    const tableHit = (stage.consoleTop - oy) / dy;
                    const x = ox + dx * tableHit;
                    const z = oz + dz * tableHit;
                    if (tableHit > 0 && tableHit < t && Math.abs(x) <= 2.25 &&
                        Math.abs(z - stage.consoleZ) <= 0.6) {
                        t = tableHit;
                        nx = 0; ny = 1; nz = 0;
                    }
                }
                if (oy > stage.height) {
                    const st = (stage.height - oy) / dy;
                    const sx = ox + dx * st;
                    const sz = oz + dz * st;
                    if (st > 0 && st < t &&
                        sx >= stage.x - stage.width / 2 && sx <= stage.x + stage.width / 2 &&
                        sz >= stage.z - stage.depth / 2 && sz <= stage.z + stage.depth / 2) {
                        t = st;
                        nx = 0; ny = 1; nz = 0;
                    }
                }
                const candidate = -oy / dy;
                const x = ox + dx * candidate;
                const z = oz + dz * candidate;
                if (candidate > 0 && candidate < t && x * x + z * z <= radius * radius) {
                    t = candidate;
                    nx = 0; ny = 1; nz = 0;
                }
            }

            const slope = (dimensions.centreHeight - dimensions.outerWallHeight) / dimensions.innerRadius;
            const apexOffset = dimensions.centreHeight - oy;
            const qa = dy * dy - slope * slope * horizontalLength;
            const qb = -2 * apexOffset * dy - 2 * slope * slope * (ox * dx + oz * dz);
            const qc = apexOffset * apexOffset - slope * slope * (ox * ox + oz * oz);
            let rootA = NaN, rootB = NaN;
            if (Math.abs(qa) < 1e-8) {
                if (Math.abs(qb) > 1e-8) rootA = -qc / qb;
            } else {
                const discriminant = qb * qb - 4 * qa * qc;
                if (discriminant >= 0) {
                    const root = Math.sqrt(discriminant);
                    rootA = (-qb - root) / (2 * qa);
                    rootB = (-qb + root) / (2 * qa);
                }
            }
            for (let i = 0; i < 2; i++) {
                const candidate = i ? rootB : rootA;
                if (candidate <= 0 || candidate >= t || apexOffset - dy * candidate < 0) continue;
                const x = ox + dx * candidate;
                const y = oy + dy * candidate;
                const z = oz + dz * candidate;
                const radial = Math.hypot(x, z);
                const roofY = dimensions.centreHeight
                    - (dimensions.centreHeight - dimensions.outerWallHeight) * radial / dimensions.innerRadius;
                if (radial > radius || Math.abs(y - roofY) > 0.05) continue;
                const normalLength = Math.hypot(slope * x / Math.max(radial, 1e-8), 1, slope * z / Math.max(radial, 1e-8));
                t = candidate;
                nx = -slope * x / Math.max(radial, 1e-8) / normalLength;
                ny = -1 / normalLength;
                nz = -slope * z / Math.max(radial, 1e-8) / normalLength;
            }

            if (!Number.isFinite(t)) return false;
            out.t = t;
            out.px = ox + dx * t; out.py = oy + dy * t; out.pz = oz + dz * t;
            out.nx = nx; out.ny = ny; out.nz = nz;
            return out;
        }
        const inset = 0.02;
        let t = Infinity;
        let nx = 0, ny = 0, nz = 0;
        const minX = ROOM_INTERIOR.x.min + inset;
        const maxX = ROOM_INTERIOR.x.max - inset;
        const minY = ROOM_INTERIOR.y.min + inset;
        const maxY = ROOM_INTERIOR.y.max - inset;
        const minZ = ROOM_INTERIOR.z.min + inset;
        const maxZ = ROOM_INTERIOR.z.max - inset;
        if (dx > 1e-6) { const k = (maxX - ox) / dx; if (k < t) { t = k; nx = -1; ny = 0; nz = 0; } }
        else if (dx < -1e-6) { const k = (minX - ox) / dx; if (k < t) { t = k; nx = 1; ny = 0; nz = 0; } }
        if (dy > 1e-6) { const k = (maxY - oy) / dy; if (k < t) { t = k; nx = 0; ny = -1; nz = 0; } }
        else if (dy < -1e-6) { const k = (minY - oy) / dy; if (k < t) { t = k; nx = 0; ny = 1; nz = 0; } }
        if (dz > 1e-6) { const k = (maxZ - oz) / dz; if (k < t) { t = k; nx = 0; ny = 0; nz = -1; } }
        else if (dz < -1e-6) { const k = (minZ - oz) / dz; if (k < t) { t = k; nx = 0; ny = 0; nz = 1; } }
        if (Math.abs(dy) > 1e-6) {
            for (const slab of CLUB_OPTICAL_SLABS) {
                const k = ((dy < 0 ? slab.top : slab.bottom) - oy) / dy;
                if (k <= 0 || k >= t) continue;
                const x = ox + dx * k, z = oz + dz * k;
                if (x < slab.x0 || x > slab.x1 || z < slab.z0 || z > slab.z1) continue;
                t = k; nx = 0; ny = dy < 0 ? 1 : -1; nz = 0;
            }
        }
        const frontX = ox + dx * t;
        const frontY = oy + dy * t;
        const opening = ROOM_INTERIOR.entrance;
        if (nz === -1 && opening && Math.abs(frontX) < opening.halfWidth && frontY > 0 && frontY < opening.height &&
            this._intersectEntranceInterior(ox, oy, oz, dx, dy, dz, t, out)) {
            return out;
        }
        if (nx === 1 && _mirrorRayIntoRestroom(ox, oy, oz, dx, dy, dz, out)) return out;
        out.t = Number.isFinite(t) && t > 0 ? t : 0;
        out.px = ox + dx * out.t;
        out.py = oy + dy * out.t;
        out.pz = oz + dz * out.t;
        out.nx = nx; out.ny = ny; out.nz = nz;
        // On a concrete column the surface is the column's face, 5 cm in front of the wall plane.
        if (nx !== 0 && ROOM_INTERIOR.columns && _onWallColumn(out.pz)) {
            const faceX = nx > 0 ? -ROOM_INTERIOR.columns.faceX : ROOM_INTERIOR.columns.faceX;
            const k = (faceX - ox) / dx;
            if (k > 0 && k < out.t) {
                out.t = k;
                out.px = faceX; out.py = oy + dy * k; out.pz = oz + dz * k;
            }
        }
        return out;
    }

    _writeMirrorSpotMatrix(buf, o, hit, dx, dy, dz, size) {
        const nx = hit.nx, ny = hit.ny, nz = hit.nz;
        const dn = dx * nx + dy * ny + dz * nz;
        let ux = dx - dn * nx, uy = dy - dn * ny, uz = dz - dn * nz;
        let ul = Math.hypot(ux, uy, uz);
        if (ul < 1e-4) {
            ux = Math.abs(ny) > 0.9 ? 1 : 0;
            uy = Math.abs(ny) > 0.9 ? 0 : 1;
            uz = 0;
            ul = 1;
        }
        ux /= ul; uy /= ul; uz /= ul;
        const vx = ny * uz - nz * uy;
        const vy = nz * ux - nx * uz;
        const vz = nx * uy - ny * ux;
        const incidence = Math.abs(dx * nx + dy * ny + dz * nz);
        const stretch = Math.min(2.5, 1 / Math.max(0.4, incidence));
        buf[o] = ux * size * stretch; buf[o + 1] = uy * size * stretch; buf[o + 2] = uz * size * stretch; buf[o + 3] = 0;
        buf[o + 4] = vx * size; buf[o + 5] = vy * size; buf[o + 6] = vz * size; buf[o + 7] = 0;
        buf[o + 8] = -nx; buf[o + 9] = -ny; buf[o + 10] = -nz; buf[o + 11] = 0;
        buf[o + 12] = hit.px + nx * 0.015; buf[o + 13] = hit.py + ny * 0.015; buf[o + 14] = hit.pz + nz * 0.015; buf[o + 15] = 1;
    }

    _writeMirrorRayMatrix(buf, o, ax, ay, az, dx, dy, dz, length) {
        let tx = 0, ty = 1, tz = 0;
        if (Math.abs(dy) >= 0.9) { tx = 1; ty = 0; tz = 0; }
        let xx = ty * dz - tz * dy;
        let xy = tz * dx - tx * dz;
        let xz = tx * dy - ty * dx;
        const xl = Math.hypot(xx, xy, xz) || 1;
        xx /= xl; xy /= xl; xz /= xl;
        const zx = xy * dz - xz * dy;
        const zy = xz * dx - xx * dz;
        const zz = xx * dy - xy * dx;
        buf[o] = xx; buf[o + 1] = xy; buf[o + 2] = xz; buf[o + 3] = 0;
        buf[o + 4] = dx * length; buf[o + 5] = dy * length; buf[o + 6] = dz * length; buf[o + 7] = 0;
        buf[o + 8] = zx; buf[o + 9] = zy; buf[o + 10] = zz; buf[o + 11] = 0;
        buf[o + 12] = ax + dx * length * 0.5; buf[o + 13] = ay + dy * length * 0.5; buf[o + 14] = az + dz * length * 0.5; buf[o + 15] = 1;
    }

    _traceMirrorFacet(px, py, pz, nx, ny, nz, out, sourceIndex = 0) {
        const beams = this.mirrorBallBeams;
        out.source = -1;
        out.strength = 0;
        if (!beams) return false;
        const beam = beams[sourceIndex];
        if (!beam || !beam.origin || !beam.direction || !(beam.length > 0)) return false;
        const vx = px - beam.origin.x, vy = py - beam.origin.y, vz = pz - beam.origin.z;
        const distanceSq = vx * vx + vy * vy + vz * vz;
        const distance = Math.sqrt(distanceSq) || 1;
        const ix = vx / distance, iy = vy / distance, iz = vz / distance;
        const facing = -(ix * nx + iy * ny + iz * nz);
        if (facing <= 0.015) return false;

        const along = vx * beam.direction.x + vy * beam.direction.y + vz * beam.direction.z;
        if (along <= 0 || along > beam.length * 1.12) return false;
        const radialSq = Math.max(0, distanceSq - along * along);
        const beamRadius = 0.15 + 0.5 * Math.min(1, along / beam.length);
        const q = radialSq / (beamRadius * beamRadius);
        if (q >= 1.2) return false;
        const edge = Math.max(0, Math.min(1, (1.2 - q) / 0.45));
        const coverage = edge * edge * (3 - 2 * edge);
        const strength = coverage * Math.pow(facing, 1.35) / (1 + distanceSq * 0.015);
        const dot = ix * nx + iy * ny + iz * nz;
        out.source = sourceIndex;
        out.strength = strength;
        out.dx = ix - 2 * dot * nx;
        out.dy = iy - 2 * dot * ny;
        out.dz = iz - 2 * dot * nz;
        const reflectedLength = Math.hypot(out.dx, out.dy, out.dz) || 1;
        out.dx /= reflectedLength;
        out.dy /= reflectedLength;
        out.dz /= reflectedLength;
        return true;
    }

    _updateMirrorReflectionBatch(dt = 1 / 60) {
        const batch = this.mirrorReflectionBatch;
        if (!batch || !this.mirrorBall) return;
        const questBalanced = this.isInVRMode && this.venueId === 'gashouder' && this.graphicsTier === 'balanced';
        const spotCount = questBalanced ? Math.floor(this.tierSettings.mirrorSpots * 0.75)
            : this.tierSettings.mirrorSpots;
        const rayCount = questBalanced ? Math.floor(this.tierSettings.mirrorRays * 0.75)
            : this.tierSettings.mirrorRays;
        const ox = this.mirrorBall.position.x;
        const oy = this.mirrorBall.position.y;
        const oz = this.mirrorBall.position.z;
        const spotScale = this.venueId === 'gashouder' ? 1.85 : 1.0;
        const useFacets = !!(batch.facetNormals && batch.facetCenters && batch.facetIndices &&
            this.mirrorBallBeams && this.mirrorBallBeams.length);
        let visibleSpots = 0;
        let visibleRays = 0;
        let sampledRays = rayCount;
        if (useFacets) {
            const candidateCount = Math.min(batch.facetIndices.length, spotCount * MIRROR_CANDIDATES_PER_DRAW);
            sampledRays = Math.min(candidateCount, rayCount * MIRROR_CANDIDATES_PER_DRAW);
            if (!batch.spotFade) batch.spotFade = new Float32Array(batch.facetIndices.length);
            if (!batch.rayFade) batch.rayFade = new Float32Array(sampledRays);
            // Keep illuminated paths when the budget is full; replacements use only free slots.
            let selectedSpots = 0, selectedRays = 0;
            for (let i = 0; i < batch.spotFade.length; i++) {
                if (i >= candidateCount || (batch.spotFade[i] && selectedSpots >= spotCount)) batch.spotFade[i] = 0;
                else if (batch.spotFade[i]) selectedSpots++;
            }
            for (let i = 0; i < batch.rayFade.length; i++) {
                if (i >= sampledRays || (batch.rayFade[i] && selectedRays >= rayCount)) batch.rayFade[i] = 0;
                else if (batch.rayFade[i]) selectedRays++;
            }
            const fadeStep = Math.min(1, Math.max(0.001, Number.isFinite(dt) ? dt : 1 / 60) / 0.18);
            const rotation = this.mirrorBall.rotation;
            if (!batch.rotation) batch.rotation = BABYLON.Matrix.Identity();
            BABYLON.Matrix.RotationYawPitchRollToRef(this.mirrorBallRotation || 0,
                rotation?.x || 0, rotation?.z || 0, batch.rotation);
            const m = batch.rotation.m;
            const trace = batch.trace;
            for (let i = 0; i < candidateCount; i++) {
                if (i >= sampledRays && !batch.spotFade[i] && selectedSpots >= spotCount) continue;
                const facet = batch.facetIndices[i];
                const offset = facet * 3;
                const nx0 = batch.facetNormals[offset], ny0 = batch.facetNormals[offset + 1];
                const nz0 = batch.facetNormals[offset + 2];
                const cx0 = batch.facetCenters[offset], cy0 = batch.facetCenters[offset + 1];
                const cz0 = batch.facetCenters[offset + 2];
                const nx = nx0 * m[0] + ny0 * m[4] + nz0 * m[8];
                const ny = nx0 * m[1] + ny0 * m[5] + nz0 * m[9];
                const nz = nx0 * m[2] + ny0 * m[6] + nz0 * m[10];
                const px = ox + cx0 * m[0] + cy0 * m[4] + cz0 * m[8];
                const py = oy + cx0 * m[1] + cy0 * m[5] + cz0 * m[9];
                const pz = oz + cx0 * m[2] + cy0 * m[6] + cz0 * m[10];
                const sourceIndex = batch.sourceIndices ? batch.sourceIndices[i] : 0;
                let valid = this._traceMirrorFacet(px, py, pz, nx, ny, nz, trace, sourceIndex);
                const hit = batch.hit;
                if (valid) {
                    valid = this._intersectRoomInterior(
                        px + nx * 0.008, py + ny * 0.008, pz + nz * 0.008,
                        trace.dx, trace.dy, trace.dz, hit
                    ) && hit.t > 0;
                }

                const attenuation = valid ? 1 / (1 + (hit.t / 16) ** 2) : 0;
                if (!valid && batch.spotFade[i]) {
                    batch.spotFade[i] = 0;
                    selectedSpots--;
                }
                if (valid && (batch.spotFade[i] || selectedSpots < spotCount)) {
                    if (!batch.spotFade[i]) selectedSpots++;
                    batch.spotFade[i] = Math.min(1, batch.spotFade[i] + fadeStep);
                    const drawOffset = visibleSpots * 4;
                    const matrixOffset = visibleSpots * 16;
                    const size = Math.min(0.28, 0.12 + hit.t * 0.006) * spotScale;
                    const incidence = Math.abs(trace.dx * hit.nx + trace.dy * hit.ny + trace.dz * hit.nz);
                    const stretch = Math.min(2.5, 1 / Math.max(0.4, incidence));
                    batch.spotColors[drawOffset] = 1;
                    batch.spotColors[drawOffset + 1] = 1;
                    batch.spotColors[drawOffset + 2] = 1;
                    batch.spotColors[drawOffset + 3] =
                        Math.min(1, trace.strength * 2.4) * attenuation / stretch * batch.spotFade[i];
                    this._writeMirrorSpotMatrix(batch.spotMatrices, matrixOffset, hit,
                        trace.dx, trace.dy, trace.dz, size);
                    visibleSpots++;
                }

                if (i < sampledRays) {
                    if (!valid && batch.rayFade[i]) {
                        batch.rayFade[i] = 0;
                        selectedRays--;
                    }
                    if (valid && (batch.rayFade[i] || selectedRays < rayCount)) {
                        if (!batch.rayFade[i]) selectedRays++;
                        batch.rayFade[i] = Math.min(1, batch.rayFade[i] + fadeStep);
                        const drawRayOffset = visibleRays * 4;
                        const drawMatrixOffset = visibleRays * 16;
                        const sx = px + nx * 0.008, sy = py + ny * 0.008, sz = pz + nz * 0.008;
                        this._writeMirrorRayMatrix(batch.rayMatrices, drawMatrixOffset,
                            sx, sy, sz, trace.dx, trace.dy, trace.dz, hit.t);
                        batch.rayColors[drawRayOffset] = 1;
                        batch.rayColors[drawRayOffset + 1] = 1;
                        batch.rayColors[drawRayOffset + 2] = 1;
                        batch.rayColors[drawRayOffset + 3] =
                            Math.min(1, trace.strength * 1.5) * attenuation * batch.rayFade[i];
                        visibleRays++;
                        if (batch.rayOrigins && batch.rayDirections && batch.rayLengths && batch.rayStrengths) {
                            const vectorOffset = i * 3;
                            batch.rayOrigins[vectorOffset] = sx;
                            batch.rayOrigins[vectorOffset + 1] = sy;
                            batch.rayOrigins[vectorOffset + 2] = sz;
                            batch.rayDirections[vectorOffset] = trace.dx;
                            batch.rayDirections[vectorOffset + 1] = trace.dy;
                            batch.rayDirections[vectorOffset + 2] = trace.dz;
                            batch.rayLengths[i] = hit.t;
                            batch.rayStrengths[i] = trace.strength * batch.rayFade[i];
                        }
                    } else {
                        if (batch.rayOrigins && batch.rayDirections && batch.rayLengths && batch.rayStrengths) {
                            const vectorOffset = i * 3;
                            batch.rayOrigins.fill(0, vectorOffset, vectorOffset + 3);
                            batch.rayDirections.fill(0, vectorOffset, vectorOffset + 3);
                            batch.rayLengths[i] = 0;
                            batch.rayStrengths[i] = 0;
                        }
                    }
                }
            }
        } else {
            visibleSpots = spotCount;
            visibleRays = rayCount;
            for (let i = 0; i < spotCount; i++) {
                const theta = batch.directions[i * 2] - this.mirrorBallRotation;
                const phi = batch.directions[i * 2 + 1];
                const sinPhi = Math.sin(phi);
                const dx = sinPhi * Math.cos(theta);
                const dy = Math.cos(phi);
                const dz = sinPhi * Math.sin(theta);
                const hit = this._intersectRoomInterior(ox, oy, oz, dx, dy, dz, batch.hit) || batch.hit;
                this._writeMirrorSpotMatrix(batch.spotMatrices, i * 16, hit, dx, dy, dz, (0.14 + (i % 7) * 0.012) * spotScale);
                if (batch.spotColors) batch.spotColors.fill(1, i * 4, i * 4 + 4);
                if (i < rayCount) {
                    this._writeMirrorRayMatrix(batch.rayMatrices, i * 16, ox, oy, oz, dx, dy, dz, hit.t || 0);
                    if (batch.rayColors) batch.rayColors.fill(1, i * 4, i * 4 + 4);
                    if (batch.rayOrigins && batch.rayDirections && batch.rayLengths && batch.rayStrengths) {
                        const vectorOffset = i * 3;
                        const validLength = Number.isFinite(hit.t) && hit.t > 0 ? hit.t : 0;
                        batch.rayOrigins[vectorOffset] = validLength > 0 ? ox : 0;
                        batch.rayOrigins[vectorOffset + 1] = validLength > 0 ? oy : 0;
                        batch.rayOrigins[vectorOffset + 2] = validLength > 0 ? oz : 0;
                        batch.rayDirections[vectorOffset] = validLength > 0 ? dx : 0;
                        batch.rayDirections[vectorOffset + 1] = validLength > 0 ? dy : 0;
                        batch.rayDirections[vectorOffset + 2] = validLength > 0 ? dz : 0;
                        batch.rayLengths[i] = validLength;
                        batch.rayStrengths[i] = validLength > 0 ? 1 : 0;
                    }
                }
            }
        }
        batch.rayCount = sampledRays;
        batch.spots.thinInstanceCount = visibleSpots;
        batch.rays.thinInstanceCount = visibleRays;
        // Zero thin instances otherwise fall back to drawing the source geometry.
        batch.spots.isVisible = visibleSpots > 0;
        batch.rays.isVisible = visibleRays > 0;
        batch.spots.thinInstanceBufferUpdated('matrix');
        if (batch.spotColors) batch.spots.thinInstanceBufferUpdated('color');
        batch.rays.thinInstanceBufferUpdated('matrix');
        if (batch.rayColors) batch.rays.thinInstanceBufferUpdated('color');
        this._updateMirrorReflectionColors();
    }

    _updateMirrorReflectionColors() {
        const batch = this.mirrorReflectionBatch;
        const master = this.masterIntensity == null ? 1 : Math.min(1, Math.max(0, this.masterIntensity));
        const brightness = Number.isFinite(this.mirrorBallBrightness)
            ? Math.min(this.photosensitiveSafeMode ? 1 : 2, Math.max(0, this.mirrorBallBrightness))
            : 1;
        const spotBoost = this.venueId === 'gashouder' ? 1.55 : 1.2;
        this.mirrorBallSpotlightColor.scaleToRef(spotBoost * master * brightness * (1 + (this.kickPulse || 0) * 0.35), batch.spotMat.emissiveColor);
        this.mirrorBallSpotlightColor.scaleToRef(master * brightness, batch.rayMat.emissiveColor);
        const smoke = Number.isFinite(this._smokeLevel) ? this._smokeLevel : (this.smokeActive ? 1 : 0);
        const haze = Math.min(1, smoke);
        // Reflected shafts are the mirror ball's signature; they need to hold their own against the room.
        batch.rayMat.alpha = (this.venueId === 'gashouder' ? 0.22 : 0.14) + 0.26 * haze;
    }
    
    /**
     * Per-frame entry point. Deliberately a thin orchestrator: each fixture
     * family owns its own update method and receives the same frame context,
     * so a change to one system can no longer perturb another by accident.
     */
}
window.VRClubEffects = VRClubEffects;
