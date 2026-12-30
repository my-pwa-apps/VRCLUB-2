'use strict';
// Paradiso's light in the air and on people, without real scene lights (no light slots):
// - haze: a slowly drifting noise field breaks every beam into the streaks real haze shows;
// - floor spots light the people standing in them, and strobes flash people and architecture from their truss
//   positions, so only surfaces facing the truss light up.

(function () {
    const SIZE = 128, MAX_STROBES = 4, MAX_SPOTS = 24;
    const HAZE_MATERIALS = /^(spotBeamMat|spotPrismMat|paradisoFloorBeamMat|laser_beams|laserCanopy.*Mat$)/;
    // The entrance wing and street keep their own light; strobes do not reach them.
    const OUTSIDE = /^paradiso(Foyer|Stair|Street|Road|Pavement|Facade|Stonework|SideBrick|Canal|Sky|Entrance|Stoop|Front)/;

    /** Tileable value noise (three octaves) for the haze field. */
    function hazeNoise() {
        const data = new Uint8Array(SIZE * SIZE * 4);
        const hash = (x, y, seed) => {
            const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
            return v - Math.floor(v);
        };
        const ease = t => t * t * (3 - 2 * t);
        const layer = (px, py, cells, seed) => {
            const gx = px * cells / SIZE, gy = py * cells / SIZE;
            const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = ease(gx - x0), fy = ease(gy - y0);
            const at = (x, y) => hash((x + cells) % cells, (y + cells) % cells, seed);
            const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
            const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
            return a + (b - a) * fy;
        };
        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                const v = 0.55 * layer(x, y, 4, 1) + 0.3 * layer(x, y, 8, 2) + 0.15 * layer(x, y, 16, 3);
                const o = (y * SIZE + x) * 4;
                data[o] = data[o + 1] = data[o + 2] = Math.round(v * 255);
                data[o + 3] = 255;
            }
        }
        return data;
    }

    /** Strobe positions and level for this frame: only the fixtures that are flashing light anything. */
    function gatherStrobes(club, state) {
        const frame = club.scene.getFrameId();
        if (state.frame === frame) return state;
        state.frame = frame;
        const master = Math.max(0, Math.min(1, Number.isFinite(club.masterIntensity) ? club.masterIntensity : 1));
        const level = club.strobesActive && !club.photosensitiveSafeMode ? 4.5 * master : 0;
        let lit = 0;
        for (let i = 0; i < MAX_STROBES; i++) {
            const strobe = club.strobes?.[i];
            const on = level > 0 && strobe && strobe.flashDuration > 0 && strobe._burstOn;
            const at = on ? strobe.mesh.getAbsolutePosition() : null;
            state.strobePos[i * 4] = at ? at.x : 0;
            state.strobePos[i * 4 + 1] = at ? at.y : 0;
            state.strobePos[i * 4 + 2] = at ? at.z : 0;
            state.strobePos[i * 4 + 3] = on ? 1 : 0;
            if (on) lit = level;
        }
        state.strobeLevel = lit;
        const t = performance.now() / 1000;
        state.drift[0] = t * 0.019; state.drift[1] = -t * 0.011; state.drift[2] = t * 0.014;
        const smoke = Number.isFinite(club._smokeLevel) ? club._smokeLevel : (club.smokeActive === false ? 0 : 1);
        state.drift[3] = 0.85 * Math.max(0, Math.min(1, smoke));
        return state;
    }

    const ParadisoAir = {
        /** Call once after the hall and its fixtures exist, before the first draw. */
        createParadisoAir() {
            const noise = BABYLON.RawTexture.CreateRGBATexture(hazeNoise(), SIZE, SIZE, this.scene, true, false,
                BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
            noise.wrapU = noise.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            this._paradisoAir = {
                noise, frame: -1, strobePos: new Float32Array(MAX_STROBES * 4), strobeLevel: 0,
                drift: new Float32Array(4)
            };
            for (const mesh of this.scene.meshes) {
                if (/^paradiso/.test(mesh.name) && !OUTSIDE.test(mesh.name)) this.attachParadisoSurface(mesh.material, false);
            }
            for (const material of this.scene.materials) this.attachParadisoHaze(material);
        },

        attachParadisoHaze(material) {
            const state = this._paradisoAir;
            if (!state || !material || material._paradisoHaze || !HAZE_MATERIALS.test(material.name) ||
                material.getClassName() !== 'StandardMaterial') return;
            const club = this;
            if (material.isFrozen) material.unfreeze();
            material._paradisoHaze = new class extends BABYLON.MaterialPluginBase {
                constructor() {
                    super(material, 'ParadisoHaze', 210, { PARADISO_HAZE: false }, true, true);
                    this.doNotSerialize = true;
                }
                prepareDefines(defines) { defines.PARADISO_HAZE = true; }
                getSamplers(samplers) { samplers.push('paradisoHazeNoise'); }
                getUniforms() { return { externalUniforms: ['paradisoHazeDrift'] }; }
                bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                    const frame = gatherStrobes(club, state);
                    subMesh.effect.setTexture('paradisoHazeNoise', state.noise);
                    subMesh.effect.setFloatArray4('paradisoHazeDrift', frame.drift);
                }
                getCustomCode(shaderType) {
                    if (shaderType !== 'fragment') return null;
                    return {
                        CUSTOM_FRAGMENT_DEFINITIONS: `
                            #ifdef PARADISO_HAZE
                            uniform vec4 paradisoHazeDrift;
                            uniform sampler2D paradisoHazeNoise;
                            #endif`,
                        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
                            #ifdef PARADISO_HAZE
                            {
                                vec3 hp = vPositionW * 0.17 + paradisoHazeDrift.xyz;
                                float h1 = texture2D(paradisoHazeNoise, hp.xz + vec2(hp.y * 0.41, 0.0)).r;
                                float h2 = texture2D(paradisoHazeNoise, vec2(hp.x - hp.z, hp.y) * 2.1 - paradisoHazeDrift.zx * 1.6).r;
                                float thick = smoothstep(0.3, 0.7, h1 * 0.6 + h2 * 0.4);
                                color.a *= mix(1.0, 0.2 + 1.7 * thick, paradisoHazeDrift.w);
                            }
                            #endif`
                    };
                }
            }();
        },

        /** `people` also receive the floor spots; architecture only the strobes. */
        attachParadisoSurface(material, people) {
            const state = this._paradisoAir;
            if (!state || !material || material._paradisoLight || !material.getClassName().startsWith('PBR')) return;
            const club = this;
            if (material.isFrozen) material.unfreeze();
            material._paradisoLight = new class extends BABYLON.MaterialPluginBase {
                constructor() {
                    super(material, 'ParadisoLight', 230, { PARADISO_LIGHT: false, PARADISO_PEOPLE: false }, true, true);
                    this.doNotSerialize = true;
                }
                prepareDefines(defines) {
                    defines.PARADISO_LIGHT = true;
                    defines.PARADISO_PEOPLE = people;
                }
                getUniforms() {
                    return {
                        externalUniforms: ['paradisoStrobePos', 'paradisoStrobe',
                            'paradisoSpotA', 'paradisoSpotB', 'paradisoSpotC', 'paradisoSpotCount']
                    };
                }
                bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                    const effect = subMesh.effect;
                    const frame = gatherStrobes(club, state);
                    const level = frame.strobeLevel;
                    effect.setFloatArray4('paradisoStrobePos', frame.strobePos);
                    effect.setFloat4('paradisoStrobe', level, level, level * 1.05, level);
                    if (!people) return;
                    const lit = club._paradisoParSpots?.lit;
                    effect.setFloat('paradisoSpotCount', lit ? lit.count : 0);
                    if (!lit || !lit.count) return;
                    effect.setFloatArray4('paradisoSpotA', lit.origin);
                    effect.setFloatArray4('paradisoSpotB', lit.direction);
                    effect.setFloatArray4('paradisoSpotC', lit.color);
                }
                getCustomCode(shaderType) {
                    if (shaderType !== 'fragment') return null;
                    return {
                        CUSTOM_FRAGMENT_DEFINITIONS: `
                            #ifdef PARADISO_LIGHT
                            uniform vec4 paradisoStrobePos[${MAX_STROBES}];
                            uniform vec4 paradisoStrobe;
                            #ifdef PARADISO_PEOPLE
                            uniform vec4 paradisoSpotA[${MAX_SPOTS}];
                            uniform vec4 paradisoSpotB[${MAX_SPOTS}];
                            uniform vec4 paradisoSpotC[${MAX_SPOTS}];
                            uniform float paradisoSpotCount;
                            #endif
                            #endif`,
                        CUSTOM_FRAGMENT_BEFORE_FOG: `
                            #ifdef PARADISO_LIGHT
                            {
                                vec3 plNormal = dot(normalW, viewDirectionW) < 0.0 ? -normalW : normalW;
                                vec3 plLight = vec3(0.0);
                                if (paradisoStrobe.a > 0.0) {
                                    for (int i = 0; i < ${MAX_STROBES}; i++) {
                                        vec3 l = paradisoStrobePos[i].xyz - vPositionW;
                                        float d2 = max(dot(l, l), 0.01);
                                        plLight += paradisoStrobe.rgb * (paradisoStrobePos[i].w *
                                            max(dot(plNormal, l) * inversesqrt(d2), 0.0) / (1.0 + d2 * 0.025));
                                    }
                                }
                            #ifdef PARADISO_PEOPLE
                                for (int i = 0; i < ${MAX_SPOTS}; i++) {
                                    if (float(i) >= paradisoSpotCount) break;
                                    vec3 rel = vPositionW - paradisoSpotA[i].xyz;
                                    float along = dot(rel, paradisoSpotB[i].xyz);
                                    if (along <= 0.0 || along > paradisoSpotB[i].w + 0.3) continue;
                                    float radius = 0.09 + along / paradisoSpotB[i].w * 0.75;
                                    float inside = 1.0 - smoothstep(radius * 0.45, radius, length(rel - paradisoSpotB[i].xyz * along));
                                    plLight += paradisoSpotC[i].rgb * (inside *
                                        clamp(dot(plNormal, -paradisoSpotB[i].xyz) * 0.65 + 0.35, 0.0, 1.0));
                                }
                            #endif
                                finalColor.rgb += surfaceAlbedo * plLight;
                            }
                            #endif`
                    };
                }
            }();
        }
    };

    window.ParadisoAir = ParadisoAir;
})();
