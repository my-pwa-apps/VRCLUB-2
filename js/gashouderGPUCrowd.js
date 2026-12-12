'use strict';

class GashouderGPUCrowd {
    static FPS = 20;
    static MAX_BYTES = 48 * 1024 * 1024;
    static CAPACITY = 16;
    static BUFFERS = Object.freeze(['matrix', 'bakedVertexAnimationSettingsInstanced', 'gashouderPrevious']);

    static unsupported(engine) {
        const caps = engine.getCaps();
        return engine.webGLVersion !== 2 || !caps.instancedArrays || !caps.textureHalfFloat
            || caps.maxVertexTextureImageUnits < 1 || caps.maxVertexAttribs < 16
            ? 'GPU dancers need WebGL 2, instancing and vertex half-float textures.' : '';
    }

    static activeGroupOf(npc) {
        return npc.dance ? npc.dance.current : (npc.animations?.length === 1 ? npc.animations[0] : null);
    }

    static clipNameOf(npc, group) {
        if (!group?.name) return '';
        const prefix = `${npc.name}_`;
        return group.name.startsWith(prefix) ? group.name.slice(prefix.length) : group.name;
    }

    static eligible(npc) {
        if (!npc?.characterSourceId || npc.mingle || npc.rig) return false;
        if (npc.dance && npc.name?.startsWith('dancer')) return true;
        return Boolean((npc.name?.startsWith('dancer') || npc.name?.startsWith('guest'))
            && npc.animations?.length === 1);
    }

    static movesOf(npc) {
        if (npc.dance) return npc.dance.groups.keys();
        const group = npc.animations?.[0];
        const clip = GashouderGPUCrowd.clipNameOf(npc, group);
        return clip ? [clip] : [];
    }

    constructor(club) {
        this.club = club;
        this.records = new Map();
        this.actors = new Set();
        this.bytes = 0;
        this.pending = null;
        this.disposed = false;
        this.error = '';
        this.report = '';
        this.nextReport = 0;
        this.time = 0;
        this.cancel = { cancelled: false };
        this.animationObserver = club.scene.onAfterAnimationsObservable.add(() => {
            if (this.disposed || !club.scene.animationsEnabled || !Number.isFinite(club.scene.deltaTime)) return;
            try {
                const dt = club.scene.deltaTime / 1000;
                this.time += dt;
                // Bound shader float error without resetting anyone's authoritative phase.
                const rebase = this.time >= 32;
                if (rebase) this.time = 0;
                for (const npc of this.actors) {
                    const state = npc._gpuCrowd;
                    const group = GashouderGPUCrowd.activeGroupOf(npc);
                    const speed = group ? group.speedRatio : 1;
                    state.phase = (state.phase + dt * speed / state.clip.duration) % 1;
                    state.blend = Math.min(1, state.blend + dt / 0.2);
                    if (rebase) state.anchorDirty = state.previousDirty = true;
                }
                this.flush();
            } catch (error) {
                this.fail(error);
            }
        });
    }

    static async bake(container, moves, scene, cancel, reserve) {
        const entry = container.instantiateModelsToScene(name => `gpuBake_${name}`, false, { doNotInstantiate: true });
        try {
            entry.rootNodes.forEach(root => root.setEnabled(false));
            const body = entry.rootNodes.flatMap(root => root.getChildMeshes()).find(mesh => mesh.skeleton);
            if (!body) throw new Error('The dancer has no skinned body to bake.');
            const skeleton = body.skeleton;
            skeleton.useTextureToStoreBoneMatrices = false;
            const clips = new Map();
            let rows = 0;
            for (const name of moves) {
                const group = entry.animationGroups.find(group => group.name === `gpuBake_${name}`);
                if (!group || !group.targetedAnimations.length) throw new Error(`Missing GPU dancer move: ${name}`);
                const fps = group.targetedAnimations[0].animation.framePerSecond;
                const duration = (group.to - group.from) / fps;
                const steps = Math.max(1, Math.round(duration * this.FPS));
                clips.set(name, { group, start: rows, steps, duration });
                rows += steps + 1;
            }
            const width = (skeleton.bones.length + 1) * 4;
            if (Math.max(rows, width) > scene.getEngine().getCaps().maxTextureSize) throw new Error('GPU dancer animation exceeds the texture limit.');
            const byteLength = width * rows * 8;
            reserve(byteLength);
            const data = new Uint16Array(byteLength / 2);
            let sliceStart = performance.now();
            for (const clip of clips.values()) {
                const group = clip.group;
                group.enableBlending = false;
                group.start(true, 1, group.from, group.to);
                group.pause();
                for (let frame = 0; frame <= clip.steps; frame++) {
                    if (cancel.cancelled) throw new Error('GPU dancer preparation cancelled.');
                    group.goToFrame(group.from + frame / clip.steps * (group.to - group.from));
                    skeleton.prepare(true);
                    const matrices = skeleton.getTransformMatrices(body);
                    const offset = (clip.start + frame) * width * 4;
                    for (let i = 0; i < width * 4; i++) data[offset + i] = BABYLON.ToHalfFloat(matrices[i]);
                    if (performance.now() - sliceStart >= 4) {
                        await new Promise(resolve => setTimeout(resolve, 0));
                        sliceStart = performance.now();
                    }
                }
                group.stop();
                delete clip.group;
            }
            return { data, width, rows, clips, byteLength };
        } finally {
            entry.dispose();
        }
    }

    static plugin(material, clock = { time: 0 }) {
        return new class extends BABYLON.MaterialPluginBase {
            constructor() {
                super(material, 'GashouderGPUInterpolation', 210, undefined, true, true);
                this.doNotSerialize = true;
            }
            getAttributes(attributes) {
                attributes.push('gashouderPrevious');
            }
            getUniforms() {
                return { externalUniforms: ['gashouderCrowdTime'] };
            }
            bindForSubMesh(_buffer, _scene, _engine, subMesh) {
                subMesh.effect.setFloat('gashouderCrowdTime', clock.time);
            }
            getCustomCode(shaderType) {
                if (shaderType !== 'vertex') return null;
                return {
                    CUSTOM_VERTEX_DEFINITIONS: `
                        #define gashouderFrames bakedVertexAnimationSettingsInstanced
                        attribute vec4 gashouderPrevious;
                        uniform float gashouderCrowdTime;
                        vec3 gashouderCurrentFrame;
                        vec3 gashouderPreviousFrame;
                        float gashouderBlend;
                        vec3 gashouderFrame(float start, float steps, float phase) {
                            float frame = clamp(phase, 0.0, 1.0) * steps;
                            float base = min(steps - 1.0, floor(frame));
                            return vec3(start + base, start + base + 1.0, frame - base);
                        }
                        mat4 gashouderBone(float index) {
                            mat4 current = readMatrixFromRawSamplerVAT(bakedVertexAnimationTexture, index, gashouderCurrentFrame.x) * (1.0-gashouderCurrentFrame.z)
                                + readMatrixFromRawSamplerVAT(bakedVertexAnimationTexture, index, gashouderCurrentFrame.y) * gashouderCurrentFrame.z;
                            if (gashouderBlend >= 1.0) return current;
                            mat4 previous = readMatrixFromRawSamplerVAT(bakedVertexAnimationTexture, index, gashouderPreviousFrame.x) * (1.0-gashouderPreviousFrame.z)
                                + readMatrixFromRawSamplerVAT(bakedVertexAnimationTexture, index, gashouderPreviousFrame.y) * gashouderPreviousFrame.z;
                            return previous * (1.0-gashouderBlend) + current * gashouderBlend;
                        }`,
                    CUSTOM_VERTEX_MAIN_BEGIN: `
                        gashouderCurrentFrame = gashouderFrame(gashouderFrames.x, gashouderFrames.y,
                            fract(gashouderFrames.z + gashouderCrowdTime * gashouderFrames.w));
                        gashouderPreviousFrame = gashouderFrame(gashouderPrevious.x, gashouderPrevious.y, gashouderPrevious.z);
                        gashouderBlend = clamp((gashouderCrowdTime - gashouderPrevious.w) * 5.0, 0.0, 1.0);`,
                    '!readMatrixFromRawSamplerVAT\\(bakedVertexAnimationTexture,matricesIndices\\[([0-3])\\],VATFrameNum\\)':
                        'gashouderBone(matricesIndices[$1])'
                };
            }
        }();
    }

    async prepare(npc) {
        const key = npc.characterSourceId;
        const record = { key, batches: [], ready: false, bytes: 0 };
        this.records.set(key, record);
        const container = this.club._crowdSourceContainers.find(source => source?.characterSourceId === key);
        if (!container) throw new Error(`GPU dancer source is unavailable: ${key}`);
        const baked = await GashouderGPUCrowd.bake(container, GashouderGPUCrowd.movesOf(npc), this.club.scene, this.cancel, bytes => {
            if (this.bytes + bytes > GashouderGPUCrowd.MAX_BYTES) throw new Error('GPU dancer animation memory limit reached.');
            this.bytes += bytes;
            record.bytes = bytes;
        });
        if (this.disposed) return;
        if (npc.root.isDisposed() || !npc.root.isEnabled()) {
            this.bytes -= record.bytes;
            this.records.delete(key);
            return;
        }
        record.clips = baked.clips;
        record.texture = BABYLON.RawTexture.CreateRGBATexture(baked.data, baked.width, baked.rows,
            this.club.scene, false, false, BABYLON.Texture.NEAREST_SAMPLINGMODE, BABYLON.Engine.TEXTURETYPE_HALF_FLOAT);
        record.texture.name = `gashouderGPU_${key}`;
        record.texture.gammaSpace = false;
        record.manager = new BABYLON.BakedVertexAnimationManager(this.club.scene);
        record.manager.texture = record.texture;
        const skeleton = npc.meshes.find(mesh => mesh.skeleton)?.skeleton;
        for (const original of npc.meshes) {
            if (!original.getTotalVertices() || !original.isEnabled()) continue;
            if (original.skeleton !== skeleton || original.numBoneInfluencers > 4 || original.morphTargetManager?.numTargets) {
                throw new Error('GPU dancers need one shared skeleton, at most four bone weights and no morph targets.');
            }
            const mesh = original.clone(`gashouderGPU_${key}_${record.batches.length}`, null, true);
            const batch = { mesh, originalIndex: npc.meshes.indexOf(original), material: null, skeleton: null };
            record.batches.push(batch);
            mesh.material = null;
            mesh.skeleton = null;
            mesh.parent = null;
            mesh.position.setAll(0);
            mesh.scaling.setAll(1);
            mesh.rotationQuaternion = null;
            mesh.rotation.setAll(0);
            mesh.material = batch.material = this.club.materialFactory.createCrowdBatchMaterial(original.material, mesh.name);
            mesh.material.allowShaderHotSwapping = false;
            GashouderGPUCrowd.plugin(mesh.material, this);
            this.club._attachLaserSheetSurface?.(mesh.material);
            mesh.skeleton = batch.skeleton = original.skeleton.clone(`${mesh.name}_carrier`);
            mesh.skeleton.bones.forEach(bone => bone.linkTransformNode(null));
            mesh.bakedVertexAnimationManager = record.manager;
            mesh.isPickable = false;
            mesh.checkCollisions = false;
            mesh.isVisible = true;
            mesh.alwaysSelectAsActiveMesh = false;
            mesh.freezeWorldMatrix();
            mesh.doNotSyncBoundingInfo = true;
            mesh.setEnabled(false);
            const capacity = GashouderGPUCrowd.CAPACITY;
            const matrices = new Float32Array(capacity * 16);
            const frames = new Float32Array(capacity * 4);
            const previous = new Float32Array(capacity * 4);
            mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
            // Reuse VAT's attribute for clip/clock anchors to fit Ultra's previous-world attributes.
            mesh.thinInstanceSetBuffer('bakedVertexAnimationSettingsInstanced', frames, 4, false);
            mesh.thinInstanceSetBuffer('gashouderPrevious', previous, 4, false);
            mesh.thinInstanceCount = 1;
            mesh.isInFrustum = function (frustumPlanes) {
                const n = this.thinInstanceCount | 0;
                if (n <= 0) return false;
                if (!frustumPlanes || frustumPlanes.length < 6) return true;
                const m = batch.matrices;
                let minX = Infinity, maxX = -Infinity;
                let minY = Infinity, maxY = -Infinity;
                let minZ = Infinity, maxZ = -Infinity;
                for (let i = 0; i < n; i++) {
                    const o = i * 16;
                    const x = m[o + 12], y = m[o + 13], z = m[o + 14];
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    if (z < minZ) minZ = z;
                    if (z > maxZ) maxZ = z;
                }
                minX -= 1.5; maxX += 1.5;
                minY -= 0.5; maxY += 2.5;
                minZ -= 1.5; maxZ += 1.5;
                for (let p = 0; p < 6; p++) {
                    const plane = frustumPlanes[p];
                    const normal = plane.normal;
                    const px = normal.x >= 0 ? maxX : minX;
                    const py = normal.y >= 0 ? maxY : minY;
                    const pz = normal.z >= 0 ? maxZ : minZ;
                    if (normal.x * px + normal.y * py + normal.z * pz + plane.d < 0) return false;
                }
                return true;
            };
            Object.assign(record.batches[record.batches.length - 1], { capacity, matrices, frames, previous });
        }
        const deadline = performance.now() + 30_000;
        for (const { mesh, skeleton } of record.batches) {
            let ready = false;
            while (!ready) {
                if (this.disposed) return;
                ready = true;
                for (const subMesh of mesh.subMeshes) {
                    if (mesh.material.isReadyForSubMesh(mesh, subMesh, true)) continue;
                    const error = subMesh.effect?.getCompilationError();
                    if (error) throw new Error(`GPU dancer shader failed: ${error}`);
                    ready = false;
                }
                if (ready) break;
                if (performance.now() > deadline) throw new Error('GPU dancer shader preparation timed out.');
                await new Promise(resolve => setTimeout(resolve, 16));
            }
            if (skeleton) {
                skeleton.prepare(true);
                skeleton.prepare = () => {};
                skeleton.getTransformMatrices = () => null;
            }
        }
        if (this.disposed) return;
        record.ready = true;
    }

    begin() {
        if (this.disposed || this.error) return;
        const club = this.club;
        const compatible = !club._characterStyles?.loading;
        const camera = club.scene.activeCamera;
        const eye = camera?.globalPosition || camera?.position;
        if (!eye) return;
        let candidate = null;
        for (const record of this.records.values()) record.wanted = false;
        for (const npc of club.npcAvatars) {
            if (!GashouderGPUCrowd.eligible(npc)) continue;
            const key = npc.characterSourceId;
            const record = this.records.get(key);
            const dx = npc.root.position.x - eye.x, dz = npc.root.position.z - eye.z;
            const distance2 = dx * dx + dz * dz;
            const wanted = compatible && npc.root.isEnabled()
                && distance2 > (npc._gpuCrowd ? 100 : 144);
            if (wanted && record) record.wanted = true;
            if (npc._gpuCrowd && (!wanted || npc._gpuCrowd.record !== record)) this.release(npc);
            if (!wanted || npc._gpuCrowd) continue;
            if (record?.ready) {
                const group = GashouderGPUCrowd.activeGroupOf(npc);
                const clipName = GashouderGPUCrowd.clipNameOf(npc, group);
                if (!record.clips || record.clips.has(clipName)) this.acquire(npc, record);
            } else if (!record && !candidate) {
                candidate = npc;
            }
        }
        for (const record of this.records.values()) {
            if (record.ready && !record.wanted) {
                this.disposeRecord(record);
                this.bytes -= record.bytes;
                this.records.delete(record.key);
            }
        }
        if (candidate && !this.pending) {
            this.pending = this.prepare(candidate).catch(error => {
                if (!this.disposed) this.fail(error);
            }).finally(() => { this.pending = null; });
        }
        if (performance.now() >= this.nextReport) {
            this.nextReport = performance.now() + 500;
            this.publish(compatible
                ? `${this.actors.size} background dancers on GPU${this.pending ? '; preparing animations' : ''}. Nearby dancers stay full detail.`
                : 'GPU dancers paused while the character style changes.');
        }
    }

    acquire(npc, record) {
        const group = GashouderGPUCrowd.activeGroupOf(npc);
        const name = GashouderGPUCrowd.clipNameOf(npc, group);
        const clip = record.clips.get(name);
        if (!clip) throw new Error(`GPU dancer move is unavailable: ${name}`);
        npc._gpuCrowd = {
            record, clip, phase: window.VRClubAudioCrowd._loopFraction(group) || 0,
            previous: clip, previousPhase: 0, blend: 1,
            anchorDirty: true, previousDirty: true,
            visible: npc.meshes.map(mesh => mesh.isVisible)
        };
        group.stop();
        npc.meshes.forEach(mesh => { mesh.isVisible = false; });
        this.actors.add(npc);
    }

    apply(npc, decision, changing) {
        const state = npc._gpuCrowd;
        let group = npc.dance.current;
        if (changing) {
            state.previous = state.clip;
            state.previousPhase = state.phase;
            state.blend = 0;
            state.previousDirty = true;
            group.stop();
            group = npc.dance.groups.get(decision.move);
            npc.dance.current = group;
            npc.animations = [group];
            state.clip = state.record.clips.get(decision.move);
        }
        if (decision.switched || decision.snap || changing) {
            state.phase = changing && !decision.switched && !decision.snap
                ? Number.isFinite(decision.target) ? decision.target : Math.random()
                : decision.frac;
            if (!Number.isFinite(state.phase)) throw new Error('GPU dancer received an invalid animation phase.');
            state.anchorDirty = true;
        }
        group.speedRatio = decision.speed;
    }

    static writeAnchor(buffer, offset, clip, phase, rate, time) {
        buffer[offset] = clip.start;
        buffer[offset + 1] = clip.steps;
        buffer[offset + 2] = phase - time * rate;
        buffer[offset + 3] = rate;
    }

    flush() {
        if (this.disposed) return;
        for (const record of this.records.values()) {
            if (!record.ready) continue;
            const matching = record.matching || (record.matching = []);
            matching.length = 0;
            for (const npc of this.actors) {
                const state = npc._gpuCrowd;
                if (state.record === record && npc.root.isEnabled()) matching.push(npc);
            }
            const count = matching.length;
            if (count > 0 && count > record.batches[0].capacity) {
                const nextCap = Math.min(200, Math.max(count, record.batches[0].capacity * 2));
                for (const batch of record.batches) {
                    batch.capacity = nextCap;
                    batch.matrices = new Float32Array(nextCap * 16);
                    batch.frames = new Float32Array(nextCap * 4);
                    batch.previous = new Float32Array(nextCap * 4);
                    batch.mesh.thinInstanceSetBuffer('matrix', batch.matrices, 16, false);
                    batch.mesh.thinInstanceSetBuffer('bakedVertexAnimationSettingsInstanced', batch.frames, 4, false);
                    batch.mesh.thinInstanceSetBuffer('gashouderPrevious', batch.previous, 4, false);
                }
                record.lastOrder = null;
            }
            let orderDirty = record.lastCount !== count || !record.lastOrder;
            let matricesDirty = orderDirty;
            let framesDirty = orderDirty, previousDirty = orderDirty;
            for (let idx = 0; idx < count; idx++) {
                const npc = matching[idx];
                const state = npc._gpuCrowd;
                const yaw = npc.root.rotation?.y || 0;
                if (!orderDirty && (record.lastOrder[idx] !== npc || state.lastSlot !== idx)) orderDirty = true;
                if (Math.abs((state.lastYaw ?? NaN) - yaw) > 1e-4) matricesDirty = true;
                const rate = GashouderGPUCrowd.activeGroupOf(npc).speedRatio / state.clip.duration;
                if (state.anchorDirty || state.anchorRate !== rate) framesDirty = true;
                if (state.previousDirty) previousDirty = true;
            }
            matricesDirty ||= orderDirty;
            framesDirty ||= orderDirty;
            previousDirty ||= orderDirty;
            if (orderDirty) {
                record.lastOrder ||= [];
                record.lastOrder.length = count;
                for (let idx = 0; idx < count; idx++) record.lastOrder[idx] = matching[idx];
                record.lastCount = count;
            }
            for (let idx = 0; idx < count; idx++) {
                const npc = matching[idx];
                const state = npc._gpuCrowd;
                const yaw = npc.root.rotation?.y || 0;
                const rate = GashouderGPUCrowd.activeGroupOf(npc).speedRatio / state.clip.duration;
                for (let i = 0; i < record.batches.length; i++) {
                    const batch = record.batches[i];
                    // A batch part and its matching live part share identical mesh-local geometry.
                    const original = npc.meshes[batch.originalIndex];
                    if (!original) throw new Error('GPU dancer geometry no longer matches its source.');
                    if (matricesDirty) {
                        batch.matrices.set(original.computeWorldMatrix().m, idx * 16);
                    }
                    if (framesDirty) {
                        GashouderGPUCrowd.writeAnchor(batch.frames, idx * 4, state.clip, state.phase, rate, this.time);
                    }
                    if (previousDirty) {
                        const offset = idx * 4;
                        batch.previous[offset] = state.previous.start;
                        batch.previous[offset + 1] = state.previous.steps;
                        batch.previous[offset + 2] = state.previousPhase;
                        batch.previous[offset + 3] = this.time - state.blend * 0.2;
                    }
                }
                state.lastSlot = idx;
                state.lastYaw = yaw;
                state.anchorRate = rate;
                state.anchorDirty = state.previousDirty = false;
            }
            if (!count) record.lastCount = 0;
            for (const batch of record.batches) {
                const mesh = batch.mesh;
                mesh.thinInstanceCount = count;
                mesh.setEnabled(count > 0);
                if (!count) continue;
                if (matricesDirty) mesh.thinInstanceBufferUpdated('matrix');
                if (framesDirty) mesh.thinInstanceBufferUpdated('bakedVertexAnimationSettingsInstanced');
                if (previousDirty) {
                    mesh.thinInstanceBufferUpdated('gashouderPrevious');
                }
            }
        }
    }

    release(npc, restore = true) {
        const state = npc._gpuCrowd;
        if (!state) return;
        delete npc._gpuCrowd;
        this.actors.delete(npc);
        if (!restore || npc.root.isDisposed()) return;
        const group = GashouderGPUCrowd.activeGroupOf(npc);
        if (!group) return;
        group.enableBlending = false;
        group.start(true, group.speedRatio, group.from, group.to);
        group.goToFrame(group.from + state.phase * (group.to - group.from));
        group.enableBlending = true;
        npc.meshes.forEach((mesh, i) => { mesh.isVisible = state.visible[i]; });
        if (!npc.root.isEnabled()) group.pause();
    }

    publish(text) {
        if (this.report === text) return;
        this.report = text;
        window.dispatchEvent(new CustomEvent('gashoudercrowdchange'));
        if (this.club._vrQuickMenuPage === 'gashouderCrowd' && this.club._vrQuickMenuRoot?.isEnabled()) {
            this.club._refreshVRQuickMenu();
        }
    }

    fail(error) {
        this.error = error.message;
        console.error('Gashouder GPU dancers stopped.', error);
        this.dispose();
        this.publish(`GPU experiment stopped: ${error.message} Standard dancers restored.`);
        this.club.showErrorMessage(this.report);
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.cancel.cancelled = true;
        this.club.scene.onAfterAnimationsObservable.remove(this.animationObserver);
        for (const npc of this.actors) this.release(npc);
        for (const record of this.records.values()) {
            this.disposeRecord(record);
        }
        this.records.clear();
        this.bytes = 0;
    }

    disposeRecord(record) {
        for (const { mesh, skeleton, material } of record.batches) {
            skeleton?.dispose();
            material?.dispose(false, false);
            mesh.dispose();
        }
        record.manager?.dispose();
        record.texture?.dispose();
    }
}
window.GashouderGPUCrowd = GashouderGPUCrowd;
