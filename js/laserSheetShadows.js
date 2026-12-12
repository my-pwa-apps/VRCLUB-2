'use strict';

// Projector-space depth maps use the dancers' own materials so their normal
// skinning and the GPU crowd's interpolated VAT deformation are identical.
class LaserSheetShadows {
    static SIZE = 512;
    static RANGE = 64;
    static TAN_HALF_FOV = 0.65;
    static READ_INTERVAL_MS = 125;
    static VR_READ_INTERVAL_MS = 250;
    static VR_REFRESH_RATE = 3;

    constructor(club) {
        this.club = club;
        this.scene = club.scene;
        this.engine = club.engine;
        this.writing = null;
        this.disposed = false;
        this.failedReadback = false;
        this.error = null;
        this.plugins = new Map();
        this.clearColor = new BABYLON.Color4(1, 1, 1, 1);
        this.targets = [];
        try {
            for (const key of ['ceilingLeft', 'ceilingRight']) {
                const housing = club._laserSheetMounts[key].housing;
                const camera = new BABYLON.FreeCamera(`sheetShadowCamera_${key}`, BABYLON.Vector3.Zero(), this.scene);
                const entry = { housing, camera, target: null, liveSheet: null, sheet: null, pixels: null, snapshot: null,
                    pending: false, timedOut: false, lastRead: 0, receivedAt: 0, generation: 0, active: false };
                this.targets.push(entry);
                camera.minZ = 0.1;
                camera.maxZ = LaserSheetShadows.RANGE;
                camera.fov = 2 * Math.atan(LaserSheetShadows.TAN_HALF_FOV);
                const target = new BABYLON.RenderTargetTexture(
                    `sheetShadow_${key}`, LaserSheetShadows.SIZE, this.scene, false, true,
                    BABYLON.Engine.TEXTURETYPE_UNSIGNED_BYTE, false, BABYLON.Texture.NEAREST_SAMPLINGMODE);
                entry.target = target;
                target.activeCamera = camera;
                target.noPrePassRenderer = true;
                target.useCameraPostProcesses = false;
                target.renderParticles = false;
                target.renderSprites = false;
                target.renderList = [];
                target.onClearObservable.add(engine => engine.clear(this.clearColor, true, true, true));
                const baseRender = target._render.bind(target);
                const baseIsReady = target.isReadyForRendering.bind(target);
                const baseDispose = target.dispose.bind(target);
                target.dispose = () => { if (this.disposed) baseDispose(); };
                target._render = (useCameraPostProcess, dumpForDebug) =>
                    this._runTargetPass(entry, true, () => baseRender(useCameraPostProcess, dumpForDebug));
                target.isReadyForRendering = () =>
                    this._runTargetPass(entry, false, baseIsReady);
            }
            this.observer = this.scene.onBeforeRenderObservable.add(() => this.update());
        } catch (error) {
            this.dispose();
            throw error;
        }
    }

    _runTargetPass(entry, allowReadback, fn) {
        const scene = this.scene;
        if (allowReadback && entry.liveSheet) {
            entry.sheet = Object.assign(entry.sheet || {}, entry.liveSheet);
            entry.camera.position.copyFrom(entry.housing.position);
            entry.camera.rotation.copyFrom(entry.housing.rotation);
        }
        // Babylon's `scene.prePassRenderer` setter ignores falsy values (`e && e.isSupported`),
        // so suspend the backing `_prePassRenderer` slot directly during projector shadow passes.
        const hasBackingPrePass = '_prePassRenderer' in scene;
        const prevPrePass = hasBackingPrePass ? scene._prePassRenderer : scene.prePassRenderer;
        const prevNeedsPrevMatrices = scene.needsPreviousWorldMatrices;
        const prevWriting = this.writing;
        if (hasBackingPrePass) scene._prePassRenderer = null;
        else scene.prePassRenderer = undefined;
        scene.needsPreviousWorldMatrices = false;
        this.writing = allowReadback ? entry.sheet : null;
        try {
            return fn();
        } finally {
            this.writing = prevWriting;
            if (hasBackingPrePass) scene._prePassRenderer = prevPrePass;
            else scene.prePassRenderer = prevPrePass;
            scene.needsPreviousWorldMatrices = prevNeedsPrevMatrices;
            if (allowReadback) this.read(entry);
        }
    }

    attachCaster(material) {
        if (!material || material._laserSheetShadowCaster) return;
        const owner = this;
        material._laserSheetShadowCaster = new class extends BABYLON.MaterialPluginBase {
            constructor() {
                super(material, 'LaserSheetShadowCaster', 230, { LASERSHEETSHADOWS: true }, true, true);
                this.doNotSerialize = true;
                this.disabled = false;
            }
            prepareDefines(defines) {
                defines.LASERSHEETSHADOWS = !this.disabled;
            }
            getUniforms() {
                return { externalUniforms: ['laserShadowWriteOrigin', 'laserShadowWriteForward'] };
            }
            bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                if (this.disabled) return;
                const s = owner.writing;
                subMesh.effect.setFloat4('laserShadowWriteOrigin', s?.ox || 0, s?.oy || 0, s?.oz || 0, s ? 1 : 0);
                subMesh.effect.setFloat4('laserShadowWriteForward', s?.fx || 0, s?.fy || 0, s?.fz || 0, 0);
            }
            getCustomCode(type) {
                if (this.disabled || type !== 'fragment') return null;
                return {
                    CUSTOM_FRAGMENT_DEFINITIONS: `
                        uniform vec4 laserShadowWriteOrigin, laserShadowWriteForward;
                    `,
                    CUSTOM_FRAGMENT_MAIN_END: `
                        if (laserShadowWriteOrigin.w > 0.5) {
                            float d = clamp(dot(vPositionW - laserShadowWriteOrigin.xyz,
                                laserShadowWriteForward.xyz) / 64.0, 0.0, 0.99999);
                            vec2 packedDepth = fract(d * vec2(1.0, 255.0));
                            packedDepth.x -= packedDepth.y / 255.0;
                            gl_FragColor = vec4(packedDepth, 0.0, 1.0);
                        }
                    `
                };
            }
        }();
        this.track(material, material._laserSheetShadowCaster);
    }

    attachFan(material) {
        const owner = this;
        const origins = ['laserShadowOrigin0', 'laserShadowOrigin1'];
        const forwards = ['laserShadowForward0', 'laserShadowForward1'];
        const rights = ['laserShadowRight0', 'laserShadowRight1'];
        const ups = ['laserShadowUp0', 'laserShadowUp1'];
        const maps = ['laserShadowMap0', 'laserShadowMap1'];
        material._laserSheetShadowReceiver = new class extends BABYLON.MaterialPluginBase {
            constructor() {
                super(material, 'LaserSheetShadowReceiver', 230, { LASERSHEETSHADOWS: true }, true, true);
                this.doNotSerialize = true;
                this.disabled = false;
            }
            prepareDefines(defines) {
                defines.LASERSHEETSHADOWS = !this.disabled;
            }
            getSamplers(samplers) {
                samplers.push('laserShadowMap0', 'laserShadowMap1');
            }
            getUniforms() {
                return { externalUniforms: [
                    'laserShadowOrigin0', 'laserShadowForward0', 'laserShadowRight0', 'laserShadowUp0',
                    'laserShadowOrigin1', 'laserShadowForward1', 'laserShadowRight1', 'laserShadowUp1'
                ] };
            }
            bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                if (this.disabled) return;
                const effect = subMesh.effect;
                for (let i = 0; i < 2; i++) {
                    const entry = owner.targets[i], s = entry.active ? entry.sheet : null;
                    effect.setTexture(maps[i], entry.target);
                    effect.setFloat4(origins[i], s?.ox || 0, s?.oy || 0, s?.oz || 0, s ? 1 : 0);
                    effect.setFloat4(forwards[i], s?.fx || 0, s?.fy || 0, s?.fz || 0, 0);
                    effect.setFloat4(rights[i], s?.rx || 0, s?.ry || 0, s?.rz || 0, 0);
                    effect.setFloat4(ups[i], s?.nx || 0, s?.ny || 0, s?.nz || 0, 0);
                }
            }
            getCustomCode(type) {
                if (this.disabled || type !== 'fragment') return null;
                return {
                    CUSTOM_FRAGMENT_DEFINITIONS: `
                        uniform sampler2D laserShadowMap0, laserShadowMap1;
                        uniform vec4 laserShadowOrigin0, laserShadowForward0, laserShadowRight0, laserShadowUp0;
                        uniform vec4 laserShadowOrigin1, laserShadowForward1, laserShadowRight1, laserShadowUp1;
                        float sheetShadow(sampler2D map, vec4 origin, vec4 forward, vec4 right, vec4 up) {
                            if (origin.w < 0.5) return 1.0;
                            vec3 p = vPositionW - origin.xyz;
                            float z = dot(p, forward.xyz);
                            if (z <= 0.1) return 1.0;
                            vec2 uv = vec2(dot(p, right.xyz), dot(p, up.xyz)) / (z * 1.3) + 0.5;
                            if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
                            vec2 d = texture2D(map, uv).rg;
                            return z - 0.06 <= (d.x + d.y / 255.0) * 64.0 ? 1.0 : 0.0;
                        }
                    `,
                    CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
                        float plane0 = laserShadowOrigin0.w > 0.5
                            ? abs(dot(vPositionW - laserShadowOrigin0.xyz, laserShadowUp0.xyz)) : 1e6;
                        float plane1 = laserShadowOrigin1.w > 0.5
                            ? abs(dot(vPositionW - laserShadowOrigin1.xyz, laserShadowUp1.xyz)) : 1e6;
                        float sheetVisibility = plane0 <= plane1
                            ? sheetShadow(laserShadowMap0, laserShadowOrigin0, laserShadowForward0, laserShadowRight0, laserShadowUp0)
                            : sheetShadow(laserShadowMap1, laserShadowOrigin1, laserShadowForward1, laserShadowRight1, laserShadowUp1);
                        color.rgb *= sheetVisibility;
                    `
                };
            }
        }();
        this.track(material, material._laserSheetShadowReceiver);
    }

    track(material, plugin) {
        const previous = material.onError;
        const handler = (effect, errors) => {
            if (previous) previous(effect, errors);
            if (!this.disposed) this.error = new Error(errors || 'Laser-sheet shadow shader compilation failed.');
        };
        material.onError = handler;
        const entry = { plugin, previous, handler, disposeObserver: null };
        entry.disposeObserver = material.onDisposeObservable.addOnce(() => this.plugins.delete(material));
        this.plugins.set(material, entry);
    }

    update() {
        if (this.disposed) return;
        if (this.error) {
            const error = this.error;
            this.dispose();
            if (this.club._laserSheetShadows === this) this.club._laserSheetShadows = null;
            console.error('Laser-sheet shadows unavailable:', error);
            this.club.showErrorMessage?.('Laser-sheet shadows are unavailable; standard laser lighting restored.');
            return;
        }
        const sheets = this.club._gatherAirSheets();
        const count = this.club._airSheetCount || 0;
        for (const entry of this.targets) {
            let sheet = null;
            for (let i = 0; i < count; i++) if (sheets[i].housing === entry.housing) sheet = sheets[i];
            const active = !!sheet;
            const refreshRate = this.club.isInVRMode ? LaserSheetShadows.VR_REFRESH_RATE : 1;
            if (entry.target.refreshRate !== refreshRate) entry.target.refreshRate = refreshRate;
            if (entry.active !== active) {
                entry.active = active;
                entry.generation++;
                entry.pixels = entry.snapshot = null;
                entry.sheet = null;
                if (active) entry.target.resetRefreshCounter();
            }
            const targetList = this.scene.customRenderTargets;
            const targetIndex = targetList.indexOf(entry.target);
            if (active && targetIndex < 0) targetList.push(entry.target);
            if (!active && targetIndex >= 0) targetList.splice(targetIndex, 1);
            const rigs = this.scene.activeCamera?.rigCameras;
            if (rigs) for (let i = 0; i < rigs.length; i++) {
                const rigList = rigs[i].customRenderTargets;
                const rigIndex = rigList ? rigList.indexOf(entry.target) : -1;
                if (rigIndex >= 0) rigList.splice(rigIndex, 1);
            }
            entry.liveSheet = sheet;
            if (!sheet) continue;
            const now = performance.now();
            if (entry.pixels && now - entry.receivedAt > 500) entry.pixels = entry.snapshot = null;
            if (entry.pending && now - entry.lastRead > 1000 && !entry.timedOut) {
                entry.timedOut = true;
                entry.generation++;
                entry.pixels = entry.snapshot = null;
                this.reportReadbackFailure(new Error('Projector depth readback timed out.'));
            }
            const list = entry.target.renderList;
            list.length = 0;
            for (const npc of this.club.npcAvatars || []) {
                if (!npc.root?.isEnabled() || npc._gpuCrowd) continue;
                for (const mesh of npc.meshes || []) if (mesh.isVisible && mesh.material) list.push(mesh);
            }
            const gpu = this.club._gashouderGPUCrowd;
            if (gpu) for (const record of gpu.records.values()) {
                for (const batch of record.batches) if (batch.mesh.isEnabled()) list.push(batch.mesh);
            }
        }
    }

    read(entry) {
        const now = performance.now();
        const interval = this.club.isInVRMode
            ? LaserSheetShadows.VR_READ_INTERVAL_MS : LaserSheetShadows.READ_INTERVAL_MS;
        if (!entry.active || entry.pending || now - entry.lastRead < interval) return;
        entry.lastRead = now;
        entry.pending = true;
        entry.timedOut = false;
        const generation = entry.generation;
        const snapshot = { ...entry.sheet };
        let result;
        try {
            result = entry.target.readPixels();
        } catch (error) {
            entry.pending = false;
            entry.pixels = entry.snapshot = null;
            this.reportReadbackFailure(error);
            return;
        }
        if (!result) {
            entry.pending = false;
            entry.pixels = entry.snapshot = null;
            this.reportReadbackFailure(new Error('Projector depth texture could not be read.'));
            return;
        }
        Promise.resolve(result).then(pixels => {
            if (!this.disposed && entry.active && generation === entry.generation) {
                if (!(pixels instanceof Uint8Array) || pixels.length !== LaserSheetShadows.SIZE ** 2 * 4) {
                    throw new Error('Projector depth readback returned invalid pixels.');
                }
                entry.pixels = pixels;
                entry.snapshot = snapshot;
                entry.receivedAt = performance.now();
            }
        }).catch(error => {
            entry.pixels = entry.snapshot = null;
            this.reportReadbackFailure(error);
        }).finally(() => { entry.pending = false; });
    }

    reportReadbackFailure(error) {
        if (this.disposed || this.failedReadback) return;
        this.failedReadback = true;
        console.error('Laser sheet smoke shadows unavailable:', error);
        this.club.showErrorMessage?.('Laser-sheet smoke shadows are unavailable on this device.');
    }

    visibility(pos, sheet) {
        const entry = this.targets[0].housing === sheet.housing ? this.targets[0]
            : this.targets[1].housing === sheet.housing ? this.targets[1] : null;
        if (!entry?.active || !entry.pixels || !entry.snapshot) return 1;
        const s = entry.snapshot;
        const x = pos.x - s.ox, y = pos.y - s.oy, z = pos.z - s.oz;
        const depth = x * s.fx + y * s.fy + z * s.fz;
        if (depth <= 0.1) return 1;
        const u = (x * s.rx + y * s.ry + z * s.rz) / (depth * 2 * LaserSheetShadows.TAN_HALF_FOV) + 0.5;
        const v = (x * s.nx + y * s.ny + z * s.nz) / (depth * 2 * LaserSheetShadows.TAN_HALF_FOV) + 0.5;
        if (u < 0 || u >= 1 || v < 0 || v >= 1) return 1;
        const index = (Math.floor(v * LaserSheetShadows.SIZE) * LaserSheetShadows.SIZE +
            Math.floor(u * LaserSheetShadows.SIZE)) * 4;
        const nearest = (entry.pixels[index] / 255 + entry.pixels[index + 1] / 65025) * LaserSheetShadows.RANGE;
        return depth - 0.06 <= nearest ? 1 : 0;
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        if (this.observer) this.scene.onBeforeRenderObservable.remove(this.observer);
        for (const [material, entry] of this.plugins) {
            entry.plugin.disabled = true;
            if (material.onError === entry.handler) material.onError = entry.previous;
            material.onDisposeObservable.remove(entry.disposeObserver);
            material.markAsDirty(BABYLON.Material.MiscDirtyFlag);
        }
        this.plugins.clear();
        for (const entry of this.targets) {
            const index = this.scene.customRenderTargets.indexOf(entry.target);
            if (index >= 0) this.scene.customRenderTargets.splice(index, 1);
            const rigs = this.scene.activeCamera?.rigCameras;
            if (rigs) for (let i = 0; i < rigs.length; i++) {
                const rigList = rigs[i].customRenderTargets;
                const rigIndex = rigList ? rigList.indexOf(entry.target) : -1;
                if (rigIndex >= 0) rigList.splice(rigIndex, 1);
            }
            entry.target?.dispose();
            entry.camera.dispose();
            entry.pixels = entry.snapshot = null;
        }
    }
}

if (typeof window !== 'undefined') window.LaserSheetShadows = LaserSheetShadows;
