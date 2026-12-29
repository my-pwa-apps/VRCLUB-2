'use strict';
class VRClubLifecycle extends VRClubCore {
    async _createXRExperience(options) {
        if (!navigator.xr || typeof navigator.xr.isSessionSupported !== 'function') return null;
        const supported = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
        if (!supported) return null;
        return this.scene.createDefaultXRExperienceAsync(options);
    }

    async init() {
        this._reportInitProgress(0.04, 'Preparing renderer...');
        // Create scene with hyperrealistic atmosphere
        this.scene = new BABYLON.Scene(this.engine);
        this.scene.setRenderingAutoClearDepthStencil(1, false);
        this.scene.setRenderingAutoClearDepthStencil(2, false);
        this.scene.clearColor = new BABYLON.Color3(0.003, 0.003, 0.008); // Near-black with subtle blue - real clubs are DARK
        
        // PERFORMANCE OPTIMIZATIONS - Scene-level settings
        this.scene.skipFrustumClipping = false; // Keep frustum culling for VR (important)
        this.scene.blockMaterialDirtyMechanism = true; // Reduce material updates
        this.scene.useGeometryIdsMap = true; // Faster mesh lookups
        this.scene.useClonedMeshMap = true; // Faster instance lookups
        
        // Physics DISABLED - not needed without avatars (massive CPU savings)
        // this.scene.enablePhysics(
        //     new BABYLON.Vector3(0, -9.81, 0), // Gravity
        //     new BABYLON.CannonJSPlugin()       // Physics engine
        // );
        // log.info('⚽ Physics engine enabled (avatars won\'t sink through floor)');
        log.info('⚡ Physics disabled - single-player mode (better performance)');
        
        // Set scene reference in material factory
        this.materialFactory.scene = this.scene;
        
        // Initialize light factory. maxLights lets it report a budget overrun rather
        // than leaving "Too many lights" to surface as a black mesh on a headset.
        this.lightFactory = new LightFactory(this.scene, log, this.maxLights);
        
        // Initialize Ready Player Me loader (optional, with fallback)
        // this.readyPlayerMeLoader = new ReadyPlayerMeLoader(this.scene);
        // await this.readyPlayerMeLoader.testConnection(); // Check if RPM is available
        this.readyPlayerMeLoader = null;
        
        // Multiplayer disabled - single-player only
        this.networkManager = null;
        this.avatarManager = null;
        this.isMultiplayer = false;
        
        // NPC avatars for atmosphere
        this.npcAvatars = [];
        this.npcDancePositions = [];
        this._npcBeatBoost = 1.0; // last applied crowd tempo multiplier
        // AssetContainers holding the source avatar GLBs. These are deliberately NOT
        // added to the scene - every dancer is instantiated from them - so
        // scene.dispose() will not reclaim them and dispose() has to do it by hand.
        this._avatarContainers = [];
        this._initCharacterStyles();
        
        // Load environment for PBR reflections.
        // Vendored under js/vendor/ for the same reason the Babylon runtime is: a CDN
        // outage here silently strips every PBR reflection in the scene, and it is the
        // last third-party origin that would otherwise sit in the critical path.
        // The environment is Poly Haven's "Empty Warehouse 01" (CC0, Sergej Majboroda), a dim industrial interior,
        // prefiltered to a 256 px .env: a room like this one reflects a room, not Babylon's generic sample sky,
        // which gave the truss, speakers and mirror ball a blue-purple cast. See ASSETS.md for how it is made.
        this.scene.environmentTexture = BABYLON.CubeTexture.CreateFromPrefilteredData(
            "./textures/environment/empty_warehouse_01_256.env",
            this.scene
        );
        // One source of truth with applyDesktopSettings(): the desktop value is what the club starts with and returns to after VR.
        this.scene.environmentIntensity = this.vrSettings.desktop.environmentIntensity;
        
        // Atmospheric fog for depth and haze machine simulation
        // Real clubs have warm-gray smoke machine haze that scatters light beams
        this.scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
        this.scene.fogDensity = this.vrSettings.desktop.fogDensity;
        this.scene.fogColor = new BABYLON.Color3(0.015, 0.012, 0.018); // Warm dark haze (smoke machines)
        
        // Initialize texture loader and load local surface textures (IndexedDB-cached).
        log.info('🎨 Loading floor, wall and ceiling textures...');
        this.textureLoader = new TextureLoader(this.scene, log);
        await this.textureLoader.init();
        this._reportInitProgress(0.14, 'Loading surface textures...');
        
        try {
            this.concreteTextures = await this.textureLoader.loadAllTextures();
            if (this.venueId === 'paradiso') {
                for (const key of ['paradisoFloor', 'paradisoStage', 'paradisoPlaster']) {
                    this.concreteTextures[key] = await this.textureLoader.loadTextureSet(key)
                        .catch(error => { log.warn(`⚠️ Paradiso texture set ${key} unavailable:`, error); return null; });
                }
            }
            log.info('✅ All textures loaded and cached');
        } catch (error) {
            log.warn('⚠️ Failed to load some textures, using fallback materials:', error);
            this.concreteTextures = null; // Will use procedural materials as fallback
        }
        this._reportInitProgress(0.30, 'Preparing 3D models...');
        
        // Initialize model loader for DJ equipment and PA speakers
        log.info('🎸 Initializing 3D model loader...');
        this.modelLoader = new ModelLoader(this.scene, this.materialFactory, log, null, {
            lightFactory: this.lightFactory,
            textureLoader: this.textureLoader
        });
        if (this.venueId === 'gashouder') {
            this.modelLoader.modelConfigs = this.configureGashouderModelConfigs(this.modelLoader.modelConfigs);
        } else if (this.venueId === 'paradiso') {
            this.modelLoader.modelConfigs = this.configureParadisoModelConfigs(this.modelLoader.modelConfigs);
        }
        await this.modelLoader.init();
        this._reportInitProgress(0.38, 'Building the club...');
        
        // Load all models in the background (they'll load asynchronously)
        log.info('📦 Loading DJ equipment and PA speaker models...');
        this.modelLoadPromise = this.modelLoader.loadAllModels().then(() => {
            // A ~15 MB GLB can still be in flight when the host disposes the club.
            if (this._disposed) return;
            this._blockBassBins();
            this._refreshShadowCasters();
            // Meshes that only exist once the GLB lands: drop caches keyed on them,
            // and sweep anisotropy over the textures the loader just created.
            this._subGrillRefs = null;
            this._applyAnisotropicFiltering();
            log.info('✅ All 3D models loaded successfully');
        }).catch(error => {
            log.warn('⚠️ Some models failed to load, using procedural fallbacks:', error);
        }).then(() => {
            // The street outside loads last and never blocks anything: if it fails the street door stays shut.
            if (this._disposed || this.venueId !== 'nocturne' || typeof this.createCityDistrict !== 'function') return;
            return this.createCityDistrict();
        });
        
        this._createDesktopCamera();

        this._createGlowLayer();

        // Add post-processing for cinematic realism
        this.addPostProcessing();
        
        // Build hyperrealistic club (need floor first for VR setup)
        this.createFloor();
        
        const vrHelper = await this._initXRHelper();
        this._reportInitProgress(0.52, 'Configuring WebXR...');
        
        // Configure VR rendering for better quality
        if (vrHelper && vrHelper.baseExperience) {
            // Optimize rendering for VR (applies immediately)
            this.scene.autoClear = false; // Better performance
            this.scene.autoClearDepthAndStencil = true; // Proper depth handling
            
            // Set render state ONLY when XR session is active (not during initialization)
            // This will be configured when user enters VR via onStateChangedObservable
        }
        
        // Store VR helper for later use
        this.vrHelper = vrHelper;
        this.setVRComfortMode(this.vrComfortMode);
        if (vrHelper?.input && !this._xrSocialRemovalObserver) {
            this._xrSocialRemovalObserver = vrHelper.input.onControllerRemovedObservable.add(controller => {
                if (controller.inputSource.handedness !== 'right') return;
                this._closeVRSocialWheel(true);
            });
        }

        this._setupXRSession(vrHelper);
        
        this._buildVenue();
        if (this.venueId === 'nocturne' && window.VenueBranding?.requested()) {
            this._venueBranding = new window.VenueBranding(this);
            const artworkReady = this._venueBranding.mount().catch(error => {
                this._venueBranding.dispose();
                if (!this._disposed) {
                    log.warn('Optional venue artwork unavailable:', error);
                    this.showToast('ADE artwork could not load; the NOCTURNE venue remains available.');
                }
            });
            this.modelLoadPromise = Promise.all([this.modelLoadPromise, artworkReady]);
        }
        this._reportInitProgress(0.72, 'Loading performers...');
        
        // Setup UI
        this.setupUI(vrHelper);
        this.setupPerformanceMonitor();
        this.setupVJControlInteraction(); // Add VJ control button clicks
        
        // Create dancing NPC avatars on the dancefloor
        await this.createDancingNPCs();
        this._reportInitProgress(0.92, 'Finalizing lighting...');

        // === VJ DIRECTOR ===
        // Beat-locked palette engine + macros. Conducts the existing rig like
        // a touring VJ would. Reads audioData, writes to existing color/state
        // vars (spotColorIndex, currentSpotColor, vjDropActive, etc.) so the
        // existing render code keeps working unchanged.
        if (typeof VJDirector !== 'undefined') {
            this.vjDirector = new VJDirector(this);
        }

        // "NOCTURNE" — the composed light show. A beat-locked cue engine that
        // becomes the single source of truth for fixture state, replacing the
        // legacy wall-clock 12-phase cycler and the director's energy-threshold
        // scene picker (both of which stand down while showDirector.isDriving()).
        // Depends on the beat grid VJDirector publishes, so it is created after it.
        if (typeof ShowDirector !== 'undefined' && this.vjDirector) {
            this.showDirector = new ShowDirector(this);
        }
        
        this._finalizeRenderQuality();

        // Compile the base scene behind the splash instead of letting the first visible
        // frames pay the shader cost. Background GLBs still have their own hidden,
        // deduplicated pre-warm in ModelLoader.
        this._reportInitProgress(0.94, 'Compiling the first view...');
        await this._waitForBaseSceneReady();

        // Verify scene is ready
        log.info('🎬 Scene initialization complete:');
        log.info(`  📷 Camera: ${this.camera.position.toString()}`);
        log.info(`  🎯 Active camera: ${this.scene.activeCamera ? 'Set' : 'MISSING!'}`);
        log.info(`  💡 Lights: ${this.scene.lights.length}`);
        log.info(`  📦 Meshes: ${this.scene.meshes.length}`);
        log.info(`  🎨 Materials: ${this.scene.materials.length}`);
        
        // Start render loop.
        //
        // Order matters: updateAnimations() must run BEFORE scene.render(). With
        // render first, every beam position, spotlight quaternion, LED colour,
        // head-bob offset and exposure value computed this frame was not seen by the
        // GPU until the NEXT frame - a permanent one-frame lag (~14 ms at 72 Hz on a
        // Quest, on top of the compositor's own) and a guaranteed phase error between
        // the camera matrix and the head-bob written into it.
        this._renderLoop = () => {
            // Babylon briefly exposes zero-sized XR attachments while swapping render targets.
            // Rendering during ENTERING/EXITING_XR produced hundreds of incomplete-framebuffer
            // warnings and no useful frame, so skip only that transition window.
            if (this._xrTransitioning) return;
            // A minimised or collapsed window gives the canvas no size, and every post-process target with it: each draw
            // then fails with an incomplete framebuffer. Wait for the next resize to give it a size back.
            if (!this.isInVRMode && this.canvas && (!this.canvas.clientWidth || !this.canvas.clientHeight)) return;
            const t0 = performance.now();
            this.updateAnimations();
            const t1 = performance.now();
            this.scene.render();
            const t2 = performance.now();
            if (this._frameStats) this._frameStats.add(t0, t1 - t0, t2 - t1);
            if (this.autoQuality) this._updateAutoQuality(t0 / 1000);
            this.updatePerformanceMonitor();
        };
        this.engine.runRenderLoop(this._renderLoop);

        this._setupLifecycleListeners();

        this.ready = true;
        this._reportInitProgress(1, 'Ready');
    }

    async _waitForBaseSceneReady(timeoutMs = 20000) {
        if (!this.scene || typeof this.scene.whenReadyAsync !== 'function') return;
        let timeoutId;
        try {
            await Promise.race([
                this.scene.whenReadyAsync(),
                new Promise((_, reject) => {
                    timeoutId = setTimeout(() => reject(new Error(`Base scene compile exceeded ${timeoutMs} ms`)), timeoutMs);
                })
            ]);
        } catch (error) {
            const message = error && error.message ? error.message : String(error);
            log.warn('Base scene did not finish compiling behind the splash:', message);
            this.recordDiagnostic('render', 'Base scene compile wait ended early', { error: message });
        } finally {
            if (timeoutId) clearTimeout(timeoutId);
        }
    }

    /** WebXR default experience for Quest; resolves to null (desktop mode) when XR is unavailable. */
    async _initXRHelper() {
        // Enable VR with teleportation on floor - optimized for Quest 3S
        const helper = await this._createXRExperience({
            floorMeshes: [this.floorMesh],
            optionalFeatures: true,
            disableTeleportation: false,
            // Controller rays drive the quick menu. Babylon otherwise enables hand
            // tracking by default and downloads hand meshes from third-party URLs,
            // which violates this app's same-origin CSP and creates noisy XR errors.
            disableHandTracking: true,
            // The quick menu uses far pointer rays. Near interaction creates a
            // decorative touch orb by fetching a material from snippet.babylonjs.com.
            disableNearInteraction: true,
            // Both hands point and click. Babylon otherwise routes clicks through ONE controller (the first it sees) and the other
            // hand's first trigger pull only switches the pointer to it, so a menu press with the "wrong" hand did nothing.
            pointerSelectionOptions: {
                enablePointerSelectionOnAllControllers: true,
                customLasterPointerMeshGenerator: () => {
                    const laser = BABYLON.MeshBuilder.CreateCylinder('laserPointer', {
                        height: 1, diameterTop: 0.0002, diameterBottom: 0.004, tessellation: 20, subdivisions: 1
                    }, this.scene);
                    (this._xrPointerVisuals || (this._xrPointerVisuals = [])).push({ laser, cursor: null });
                    return laser;
                },
                customSelectionMeshGenerator: () => {
                    const cursor = BABYLON.MeshBuilder.CreateTorus('gazeTracker', {
                        diameter: 0.0105, thickness: 0.0075, tessellation: 20
                    }, this.scene);
                    const visuals = this._xrPointerVisuals;
                    visuals[visuals.length - 1].cursor = cursor;
                    return cursor;
                }
            },
            // #vrButton is the single entry point: it feature-detects, explains
            // failures and waits for background loading. Babylon's overlay icon
            // would bypass all three.
            disableDefaultUI: true,
            inputOptions: {
                // Input components, poses and pointer rays remain active;
                // only the decorative controller GLB from Babylon's snippet server
                // is skipped so XR remains entirely same-origin.
                doNotLoadControllerMeshes: true
            },
            outputCanvasOptions: {
                canvasOptions: {
                    antialias: true,
                    depth: true,
                    stencil: true,
                    alpha: true,
                    framebufferScaleFactor: this.vrSettings.vr.framebufferScaleFactor
                }
            }
        }).catch((error) => {
            // VR not available - continue with desktop mode
            const message = error && error.message ? error.message : String(error);
            log.warn('WebXR helper unavailable; continuing in desktop mode:', message);
            this.recordDiagnostic('xr', 'WebXR helper initialization failed', { error: message });
            return null;
        });
        if (this.xrMultiviewProbe && this.xrMultiviewProbe.requested) {
            const abandonProbe = () => {
                this.xrMultiviewProbe.enabled = false;
                const caps = this.engine && typeof this.engine.getCaps === 'function'
                    ? this.engine.getCaps()
                    : null;
                if (caps && this.xrMultiviewProbe.originalOculusMultiview) {
                    caps.oculusMultiview = this.xrMultiviewProbe.originalOculusMultiview;
                }
            };
            if (!helper) {
                const reason = 'WebXR helper is unavailable';
                log.warn(`XR multiview probe unavailable: ${reason}`);
                this.recordDiagnostic('xr', 'Multiview probe unavailable', { reason });
                abandonProbe();
            } else if (!this.xrMultiviewProbe.enabled) {
                this.recordDiagnostic('xr', 'Multiview probe unavailable', { reason: this.xrMultiviewProbe.reason });
            } else {
                const featureManager = helper.baseExperience && helper.baseExperience.featuresManager;
                const layersFeature = BABYLON.WebXRFeatureName && BABYLON.WebXRFeatureName.LAYERS;
                if (!featureManager || typeof featureManager.enableFeature !== 'function' || !layersFeature) {
                    const reason = 'Babylon WebXR Layers feature is unavailable';
                    log.warn(`XR multiview probe unavailable: ${reason}`);
                    this.recordDiagnostic('xr', 'Multiview probe unavailable', { reason });
                    abandonProbe();
                } else {
                    try {
                        this.xrMultiviewLayerFeature = featureManager.enableFeature(
                            layersFeature,
                            'latest',
                            { preferMultiviewOnInit: true },
                            true,
                            false
                        );
                        log.warn('XR multiview probe configured for OVR_multiview2 with MSAA disabled.');
                        this.recordDiagnostic('xr', 'Opt-in OVR_multiview2 probe configured', {
                            extension: this.xrMultiviewProbe.extension,
                            msaaSamples: 1
                        });
                    } catch (error) {
                        const reason = error && error.message ? error.message : String(error);
                        log.warn(`XR multiview probe could not enable WebXR Layers: ${reason}`);
                        this.recordDiagnostic('xr', 'Multiview probe setup failed', { error: reason });
                        abandonProbe();
                    }
                }
            }
        }
        return helper;
    }

    _isXRPointerTarget(mesh) {
        if (!mesh) return false;
        if (mesh.metadata?.vrclubSeats || mesh.metadata?.vrclubGashouderExperience || mesh.metadata?.vrclubDoor !== undefined || mesh.metadata?.vrclubRestroom ||
            mesh.metadata?.vrclubGuestAction || mesh.metadata?.vrclubSession) return true;
        for (let node = mesh; node; node = node.parent) {
            if (node === this._vrQuickMenuRoot) return true;
        }
        const panels = this._vjDesk?.panels;
        if (panels) {
            for (const panel of panels) if (panel.mesh === mesh) return true;
        }
        return false;
    }

    _updateXRPointerVisibility() {
        const visuals = this._xrPointerVisuals;
        const selection = this.vrHelper?.pointerSelection;
        if (!visuals || !selection || !this.isInVRMode) return;
        for (let i = visuals.length - 1; i >= 0; i--) {
            const visual = visuals[i];
            if (visual.laser.isDisposed()) {
                visuals.splice(i, 1);
                continue;
            }
            let controller = null;
            for (const candidate of this._xrControllers) {
                if (candidate.pointer === visual.laser.parent || candidate.grip === visual.laser.parent) {
                    controller = candidate;
                    break;
                }
            }
            // Gaze-based XR input has no controller and retains Babylon's default.
            if (!controller) {
                visual.laser.visibility = 1;
                if (visual.cursor) visual.cursor.visibility = 1;
                continue;
            }
            const trigger = controller.motionController?.getComponent?.('xr-standard-trigger');
            const button = controller.inputSource?.gamepad?.buttons?.[0];
            const pressed = !!(trigger?.pressed || trigger?.value > 0.1 || button?.pressed || button?.value > 0.1);
            const target = selection.getMeshUnderPointer(controller.uniqueId);
            const visible = pressed || this._isXRPointerTarget(target);
            visual.laser.visibility = visible ? 1 : 0;
            if (visual.cursor) visual.cursor.visibility = visible ? 1 : 0;
        }
    }

    /** Room, booth, speakers, LED wall, lasers, fixtures, haze, mirror ball and signage (after the floor and XR helper). */
    _buildVenue() {
        if (this.venueId === 'gashouder') {
            this.createGashouderVenue();
            return;
        }
        if (this.venueId === 'paradiso') {
            this.createParadisoVenue();
            return;
        }
        // Continue building club
        this.createWalls();
        this.createCollisionBoundaries(); // Add invisible collision walls
        this.createCeiling();
        this.createDJBooth();
        this.createPASpeakers();
        
        // Use modular LED wall system
        if (this.useModularSystems && this.systems.ledWall) {
            this.systems.ledWall.createLEDWall();
            log.info('🎨 LED Wall created via LEDWallSystem module');
        } else {
            this.createLEDWall(); // Fallback to legacy method
        }
        
        this.createLasers();
        this.createLaserSheet();
        this.createTrussMountedLights(); // MUST be before createLights() so fixtures exist
        
        // Use modular spotlight system if enabled
        if (this.useModularSystems && this.systems.spotlight) {
            this.systems.spotlight.setTrussLights(this.trussLights);
            this.systems.spotlight.createSpotlights();
            // Store reference for compatibility with VJ controls
            this.spotlights = this.systems.spotlight.spotlights;
            log.info('🔦 Spotlights created via SpotlightSystem module');
        }
        
        this.createLights(); // Creates other lights (ambient, etc.) - skips spotlights if modular
        this.createHyperrealisticSmoke(); // Add volumetric smoke/fog
        this.createMirrorBall(); // Add disco/mirror ball with spotlight
        this.createSafetyDetails(); // Exit signs only
        this.createEntranceArea(); // Door, vestibule and street door (after createLights: its accent light sorts first)
        this.createBar(); // Counter, back bar, bottles, stools (the bartender joins with the crowd)
        this.createLoungeCouch(); // Two-seat sofa on the entrance wall, facing the DJ (loads with the models)
        this.createDJMonitors(); // Nearfield monitor speakers on the left and right ends of the DJ table
        this.createRestroom(); // Underground club restroom off the front-left hall
        this.createMezzanine(); // Steel balcony and stair along the left wall
        this.createGuestExperience?.();
        this.createSessionExperience?.();
        this._syncRestroomMirrorRenderList?.();
        if (typeof this.createVenueContactShadows === 'function') this.createVenueContactShadows();
    }

    /** Scene-wide quality passes that must see the finished scene (probe, light budgets, filtering, SSR fallback). */
    _finalizeRenderQuality() {
        // UPGRADE: Create frozen reflection probe for the dance floor
        // Must be called AFTER all geometry is created so the probe captures everything
        this.createFloorReflectionProbe();

        // Quality passes that must run AFTER all geometry, textures, lights and the
        // reflection probe exist, because they sweep the finished scene.
        this._clampMaterialLightBudgets();
        this._suppressUnlitSpecular();
        this._applyAnisotropicFiltering();
        this._applyShadowQuality();

        // Apply the tier's render scale. Below 1.0 this supersamples: the scene renders
        // above native resolution and is downsampled on present. applyDesktopSettings()
        // only runs when EXITING VR, so the initial desktop load has to set it here.
        this.engine.setHardwareScalingLevel(this.getDesktopRenderScale());

        // The SSR pipeline wants the probe cube map as its miss-fallback. The probe is
        // only available now, so wire it up (or build SSR if the pipeline was created
        // before the probe existed).
        if (this.ssrPipeline && this.floorReflectionProbe) {
            this.ssrPipeline.environmentTexture = this.floorReflectionProbe.cubeTexture;
            this.ssrPipeline.environmentTextureIsProbe = true;
        } else {
            this._createScreenSpaceReflections();
        }
        
        this.scene.blockMaterialDirtyMechanism = false;
    }

    /** Desktop FreeCamera: WASD/arrow input, look sensitivity and collision ellipsoid. */
    _createDesktopCamera() {
        // Setup camera for post-processing pipeline
        // Using FreeCamera (not UniversalCamera) for proper desktop mouse rotation
        // Spawn at dance floor entrance at standing height (1.7m)
        this.camera = new BABYLON.FreeCamera("camera", new BABYLON.Vector3(0, 1.7, -5), this.scene);
        this.camera.setTarget(new BABYLON.Vector3(0, 1.7, -15));
        
        // Movement controls - WASD + Arrow Keys
        this.camera.keysUp = [87, 38]; // W + Up Arrow
        this.camera.keysDown = [83, 40]; // S + Down Arrow
        this.camera.keysLeft = [65, 37]; // A + Left Arrow
        this.camera.keysRight = [68, 39]; // D + Right Arrow
        this.camera.keysUpward = [];
        this.camera.keysDownward = [];
        this._guardDesktopCameraSteps(this.camera);
        
        // ENHANCED Mouse rotation settings (must be set BEFORE attachControl)
        this.camera.angularSensibility = 900; // Enhanced sensitivity for responsive look controls
        this.camera.inertia = 0.1; // Reduced inertia to prevent "ice skating" feel
        
        // Attach controls AFTER setting up inputs
        this.camera.attachControl(this.canvas, true);
        
        // ENHANCED Camera properties for immersive experience
        this.camera.speed = 0.5; // Faster movement speed for responsive controls
        this.camera.applyGravity = false; // Walking surfaces and the jump arc own vertical motion.
        this.camera.checkCollisions = true; // Enable collision detection with invisible walls
        // Leave foot clearance: the surface follower owns height, and a floor-touching body catches stair risers.
        this.camera.ellipsoid = new BABYLON.Vector3(0.5, 0.5, 0.5);
        this.camera.ellipsoidOffset.y = -0.4;
        this.camera.fov = 1.2; // Enhanced FOV for more immersive peripheral vision
        this.camera.minZ = 0.1; // Near plane
        this.camera.maxZ = 100; // Reduced far plane for better performance
        
        this.scene.activeCamera = this.camera;
    }

    /** Compatibility glow layer and its per-mesh policy. Visible glow comes from the depth-correct camera bloom. */
    _createGlowLayer() {
        // A GlowLayer redraws only selected emissive meshes into its own render target. The opaque venue and
        // characters are absent from that depth buffer, so emitters and halos behind them appear to shine through.
        // Keep a lightweight descriptor for fixture registration and diagnostics without allocating the three unused
        // EffectLayer/GlowLayer render targets. The default rendering pipeline's bloom runs on the already depth-tested
        // camera image and supplies the same visible glow safely.
        const includedOnly = new Set();
        const excluded = new Set();
        this.glowLayer = {
            name: 'glow',
            isEnabled: false,
            intensity: this.vrSettings.desktop.glowIntensity,
            addIncludedOnlyMesh(mesh) { if (mesh) includedOnly.add(mesh); },
            addExcludedMesh(mesh) { if (mesh) { excluded.add(mesh); includedOnly.delete(mesh); } },
            hasMesh(mesh) { return Boolean(mesh) && !excluded.has(mesh) && (includedOnly.size === 0 || includedOnly.has(mesh)); },
            dispose: () => { includedOnly.clear(); excluded.clear(); }
        };
        
        // Custom glow intensity per mesh type - selective glow for realism
        // LED panels and strobes get strong glow, lasers get intense glow, structures get none
        this.glowLayer.customEmissiveColorSelector = (mesh, subMesh, material, result) => {
            const name = mesh.name || '';
            if (name === 'ledPanel_wall') {
                // The wall's colours live in its emissive texture, which the glow pass multiplies by this.
                result.set(2.0, 2.0, 2.0, 1.0);
            } else if (name === 'signageGlow') {
                // Neon and exit lettering live in the atlas; the glow pass multiplies it by this.
                result.set(1.0, 1.0, 1.0, 1.0);
            } else if (name.startsWith('ledPanel_') || name.startsWith('strobe')) {
                // LED panels and strobes: bright emissive glow (visible from across club)
                result.set(
                    material.emissiveColor.r * 2.0,
                    material.emissiveColor.g * 2.0,
                    material.emissiveColor.b * 2.0,
                    1.0
                );
            } else if (name.includes('Emitter') || (name.startsWith('laser') && name.includes('_beam'))) {
                // Fixture emitters: visible source glow without blooming laser beams across the LED wall
                result.set(
                    material.emissiveColor.r * 1.8,
                    material.emissiveColor.g * 1.8,
                    material.emissiveColor.b * 1.8,
                    1.0
                );
            } else if (name.includes('lens') || name.includes('lightSource') ||
                name.includes('Lens') || name.includes('Flare')) {
                // Fixture lenses: visible glow (like real stage lights)
                result.set(
                    material.emissiveColor.r * 1.5,
                    material.emissiveColor.g * 1.5,
                    material.emissiveColor.b * 1.5,
                    1.0
                );
            } else if (name.includes('exitSign') || name.includes('stepLight') || name.includes('danceFloorLED')) {
                // Safety and decorative LEDs: subtle glow
                result.set(
                    material.emissiveColor.r * 0.8,
                    material.emissiveColor.g * 0.8,
                    material.emissiveColor.b * 0.8,
                    1.0
                );
            } else {
                // Everything else: no glow (prevents unwanted bloom on structural meshes)
                result.set(0, 0, 0, 0);
            }
        };
    }

    /** Visibility pause, WebGL context loss, resize and window drag/drop guards. Every handler is stored on the instance and removed in dispose(). */
    _setupLifecycleListeners() {
        // === LIFECYCLE: pause rendering when the page is hidden ===
        // On Quest the browser keeps a backgrounded tab's render loop alive, which
        // burns battery and GPU for content nobody can see. We never pause while an
        // immersive XR session is active (the headset owns the frame loop there).
        // Audio is deliberately left running: a backgrounded club should not silently
        // kill the music the user is listening to.
        this._onVisibilityChange = () => {
            if (document.hidden && !this.isInVRMode) {
                this.engine.stopRenderLoop(this._renderLoop);
                log.info('⏸️ Render loop paused (tab hidden)');
            } else if (!document.hidden) {
                this.engine.runRenderLoop(this._renderLoop);
            }
        };
        document.addEventListener('visibilitychange', this._onVisibilityChange);

        // === RELIABILITY: WebGL context loss ===
        // The engine is constructed with `doNotHandleContextLost: true` for
        // performance, which means Babylon will NOT rebuild GPU resources itself.
        // Under memory pressure (common on standalone Quest) the context can be
        // evicted; without this handler the user is left staring at a frozen black
        // canvas with no explanation.
        //
        // Both the observer and the timer handle are retained: a host that disposes
        // the club (SPA route change, unmount) must not have its document reloaded
        // out from under it two seconds later.
        if (this.engine.onContextLostObservable) {
            this._contextLostObserver = this.engine.onContextLostObservable.add(() => {
                log.error('❌ WebGL context lost — GPU resources were evicted.');
                this.showErrorMessage('Graphics context lost. Reloading the club…');
                this._contextLostReloadTimer = setTimeout(() => {
                    if (!this._disposed) window.location.reload();
                }, 2000);
            });
        }

        this._onResize = () => this.engine.resize();
        window.addEventListener('resize', this._onResize);

        // Prevent the browser's default "navigate to the dropped file" behaviour: a stray
        // drop would replace the whole club with the file. (Music files are chosen through
        // the Audio menu's file picker; nothing in the page is a drop target.)
        //
        // These handlers MUST be stored and removed in dispose(). They are registered
        // on `window`, so the closure's `this` reference pins the entire VRClub
        // instance - and therefore the whole Babylon scene graph and its GPU
        // resources - in memory for the lifetime of the document, even after
        // dispose() has run.
        this._onWindowDragOver = (e) => {
            e.preventDefault();
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'none';
                e.dataTransfer.dropEffect = 'none';
            }
        };
        this._onWindowDrop = (e) => {
            e.preventDefault();
            e.stopPropagation();
        };
        window.addEventListener('dragover', this._onWindowDragOver, false);
        window.addEventListener('drop', this._onWindowDrop, false);
    }

    /**
     * XR controller tracking, button bindings (sprint, jump, quick menu), comfort-mode
     * locomotion and the IN_XR / NOT_IN_XR state handlers. Extracted from init() so the
     * session wiring is readable on its own; behaviour is unchanged.
     */
    _setupXRSession(vrHelper) {
        if (vrHelper?.pointerSelection && this.scene?.onBeforeRenderObservable && !this._xrPointerVisibilityObserver) {
            this._xrPointerVisibilityObserver = this.scene.onBeforeRenderObservable.add(() => this._updateXRPointerVisibility());
        }
        if (vrHelper?.baseExperience) this._xrHeadHeight();
        if (vrHelper?.baseExperience) {
            vrHelper.baseExperience.onInitialXRPoseSetObservable.add(camera => {
                if (this.venueId === 'paradiso') {
                    const entry = window.PARADISO_VENUE.vrEntry;
                    this.standFromSeat(false);
                    this.stopParadisoSpectator?.();
                    camera.position.set(entry.x, window.ParadisoLayout.floorHeight(entry.x, entry.z), entry.z);
                    camera.rotationQuaternion.set(0, 1, 0, 0);
                    camera.cameraDirection.set(0, 0, 0);
                    camera.cameraRotation.set(0, 0);
                    camera._deferredUpdated = false;
                    this._walkLevel = camera.position.y;
                    this._vrFallSpeed = 0;
                    if (this.jumpState) this.jumpState.active = false;
                    return;
                }
                if (this.venueId === 'gashouder') {
                    this.standFromSeat(false);
                    camera.position.set(window.GASHOUDER_VENUE.vrEntry.x, 0, window.GASHOUDER_VENUE.vrEntry.z);
                    camera.rotationQuaternion.set(0, 1, 0, 0);
                    camera.cameraDirection.set(0, 0, 0);
                    camera.cameraRotation.set(0, 0);
                    camera._deferredUpdated = false;
                    this._walkLevel = 0;
                    this._vrFallSpeed = 0;
                    if (this.jumpState) this.jumpState.active = false;
                    return;
                }
                const street = this._streetDoor?.open ? window.CityLayout : null;
                this.standFromSeat(false);
                // Babylon adds the first tracked eye height to this floor offset.
                camera.position.set(street ? street.vrEntry.x : 0, street ? street.groundY : 0,
                    street ? street.vrEntry.z : -12);
                camera.rotationQuaternion.set(0, 1, 0, 0);
                camera.cameraDirection.set(0, 0, 0);
                camera.cameraRotation.set(0, 0);
                camera._deferredUpdated = false;
                this._walkLevel = street ? street.groundY : 0;
                this._vrFallSpeed = 0;
                if (this.jumpState) this.jumpState.active = false;
                if (!street) this.showErrorMessage('The street is unavailable. Starting inside the club.', 'info');
            });
            vrHelper.baseExperience.onStateChangedObservable.add(state => {
                if (state === BABYLON.WebXRState.ENTERING_XR || state === BABYLON.WebXRState.EXITING_XR) {
                    this._xrTransitioning = true;
                } else if (state === BABYLON.WebXRState.NOT_IN_XR) {
                    this._xrTransitioning = false;
                }
            });
        }
        // Subscribe before session entry. Some runtimes publish controller identities
        // between session creation and the IN_XR state callback below.
        if (vrHelper?.input) {
            const trackController = (controller) => {
                if (this._xrControllers.indexOf(controller) === -1) {
                    this._xrControllers.push(controller);
                }
                if (controller._vrclubTrackingBound) return;
                controller._vrclubTrackingBound = true;
                controller.onDisposeObservable.add(() => {
                    const index = this._xrControllers.indexOf(controller);
                    if (index >= 0) this._xrControllers.splice(index, 1);
                });
            };
            vrHelper.input.onControllerAddedObservable.add(trackController);
            vrHelper.input.controllers.forEach(trackController);
        }
        
        // VR controller bindings and locomotion. Button bindings (sprint, jump, quick
        // menu) are registered independently of the locomotion feature: the movement
        // feature used to be enabled first inside the same try block, and when Babylon
        // refused it (MOVEMENT and TELEPORTATION are mutually exclusive) every binding
        // after it - including the only Y/B quick-menu binding - silently never ran.
        if (vrHelper && vrHelper.baseExperience) {
            vrHelper.baseExperience.onStateChangedObservable.add((state) => {
                if (state === BABYLON.WebXRState.IN_XR) {
                    try {
                        // Surface following owns height; the camera's collision solver owns horizontal clearance.
                        const xrCamera = vrHelper.baseExperience.camera;
                        xrCamera.checkCollisions = true;
                        // Collision group 2 is the walk surfaces (balcony deck and treads, the entrance stair): followed, not collided with.
                        xrCamera.collisionMask = (this._mezzDeck || this._vestibuleStair || this._paradisoStageDeck) ? ~2 : -1;
                        // Body-sized collider; _fitVRCollisionBody() re-hangs it from the real head height every step.
                        xrCamera.ellipsoid = new BABYLON.Vector3(0.25, 0.5, 0.25);
                        xrCamera.inertia = 0.1; // Reduce sliding (default 0.9)
                        
                        // SPRINT FEATURE: Press thumbstick or Grip button to run
                        const registerController = (controller) => {
                            if (this._xrControllers.indexOf(controller) === -1) {
                                this._xrControllers.push(controller);
                            }
                            const bindMotionController = (motionController) => this._bindXRMotionController(
                                motionController, xrCamera, controller.inputSource.handedness);
                            controller.onMotionControllerInitObservable.add(bindMotionController);
                            if (controller.motionController) bindMotionController(controller.motionController);
                        };
                        if (!this._xrButtonBindingObserver) {
                            this._xrButtonBindingObserver = vrHelper.input.onControllerAddedObservable.add(registerController);
                        }
                        new Set([...vrHelper.input.controllers, ...this._xrControllers]).forEach(registerController);
                    } catch (e) {
                        log.error('Could not bind VR controller buttons:', e);
                        this.recordDiagnostic('xr', 'VR controller binding failed', { error: String(e && e.message || e) });
                    }
                    // Swaps teleportation <-> smooth movement per the comfort preference
                    // with camera gravity disabled; failures are reported, never thrown.
                    this.setVRComfortMode(this.vrComfortMode);
                }
            });
        }
        
        // `baseExperience` can be absent when session creation fails after the helper
        // object is constructed; without this guard init() throws on those platforms
        // and drops a plain desktop browser onto the fatal-error retry splash.
        if (vrHelper && vrHelper.baseExperience) {
            vrHelper.baseExperience.onStateChangedObservable.add((state) => {
                if (state === BABYLON.WebXRState.IN_XR) {
                    const xrCamera = vrHelper.baseExperience.camera;
                    if (xrCamera) {
                        // Configure depth range for better VR rendering (now that session is active)
                        if (vrHelper.baseExperience.sessionManager && vrHelper.baseExperience.sessionManager.session) {
                            vrHelper.baseExperience.sessionManager.updateRenderStateAsync({
                                depthNear: 0.1,
                                depthFar: 150
                            }).catch(err => {
                                log.warn('Could not update render state:', err);
                            });
                        }
                        
                        // Apply VR-optimized settings
                        this.applyVRSettings(xrCamera);
                        // Capture the session's own rate, then request the saved choice (Auto changes nothing).
                        this._applyVRRefreshRate();
                        this._xrTransitioning = false;
                        log.info('🥽 VR mode activated with optimized settings');
                    }
                } else if (state === BABYLON.WebXRState.NOT_IN_XR) {
                    this._closeVRSocialWheel(true);
                    this.avatarEditor?.closeVR();
                    // CRITICAL: Re-enable frame-skip optimizations on desktop
                    this.isInVRMode = false;

                    // Drop the session's movement handle; the IN_XR handler re-derives it
                    // from the features manager via setVRComfortMode() on the next entry.
                    this.movementFeature = null;
                    
                    // Remove Y-lock observer when exiting VR
                    if (this.vrYLockObserver) {
                        this.scene.onBeforeRenderObservable.remove(this.vrYLockObserver);
                        this.vrYLockObserver = null;
                    }

                    // Remove the per-frame VR jump physics observer (captures stale xrCamera otherwise)
                    if (this._jumpObserver) {
                        this.scene.onBeforeRenderObservable.remove(this._jumpObserver);
                        this._jumpObserver = null;
                        this.jumpState = null;
                    }
                    
                    // Restore desktop settings
                    this.applyDesktopSettings();
                    log.info('🖥️ Desktop mode restored');
                }
            });
        }
    }

    /** Sprint (thumbstick/grip), jump (A/X) and quick-menu (Y/B/menu) bindings for one controller. */
    _bindXRMotionController(motionController, xrCamera, handedness = motionController.handedness) {
        if (motionController._vrclubControlsBound) return;
        motionController._vrclubControlsBound = true;
        // 1. Thumbstick Press (Click)
        const thumbstick = motionController.getComponent("xr-standard-thumbstick");
        if (thumbstick) {
            if (handedness === 'right') {
                const axisObserver = thumbstick.onAxisValueChangedObservable.add((axes, eventState) => {
                    const wheelOpen = !!this._vrSocialWheel?.open;
                    this._moveVRSocialWheel(axes.x, axes.y);
                    if (wheelOpen) eventState.skipNextObservers = true;
                });
                // Babylon's movement/teleport features also observe this component. Run
                // the wheel first so a selection tilt cannot turn the guest underneath it.
                thumbstick.onAxisValueChangedObservable.makeObserverTopPriority(axisObserver);
            }
            thumbstick.onButtonStateChangedObservable.add((component) => {
                if (handedness === 'right') {
                    if (component.changes.pressed && component.pressed) {
                        this._pressVRSocialWheel(thumbstick.axes?.x || 0, thumbstick.axes?.y || 0);
                    }
                    return;
                }
                if (this.vrComfortMode) return;
                if (component.pressed) {
                    if (this.movementFeature) {
                        this.movementFeature.movementSpeed = 3.0; // Sprint (2x normal)
                        log.info('🏃 VR Sprint activated');
                    }
                } else {
                    if (this.movementFeature) {
                        this.movementFeature.movementSpeed = 1.5; // Normal walk
                    }
                }
            });
        }
        
        // 2. Squeeze/Grip Button (Alternative Sprint)
        const squeeze = motionController.getComponent("xr-standard-squeeze");
        if (squeeze) {
            squeeze.onButtonStateChangedObservable.add((component) => {
                if (this.vrComfortMode) return;
                if (component.pressed) {
                    if (this.movementFeature) {
                        this.movementFeature.movementSpeed = 4.5; // Fast sprint
                    }
                } else {
                    if (this.movementFeature) {
                        this.movementFeature.movementSpeed = 1.5; // Normal walk speed
                    }
                }
            });
        }

        // 3. JUMP FEATURE: Press A (Right) or X (Left) to jump. With the ray on a desk knob or the crossfader the same press
        // resets that control instead (the quick default of a real mixer) and never jumps.
        // Lazy-init the per-frame physics observer ONCE per VRClub instance
        // (previous bug: a new observer was added every first jump and never removed,
        // accumulating across XR sessions and continuing to raycast every frame.)
        if (!this.jumpState) {
            this.jumpState = { active: false, velocity: 0, eyeHeight: 1.7, startY: 1.7 };
            this._jumpRayDir = new BABYLON.Vector3(0, -1, 0);
            this._jumpRay = new BABYLON.Ray(BABYLON.Vector3.Zero(), this._jumpRayDir, 2.5);
            this._jumpObserver = this.scene.onBeforeRenderObservable.add(() => {
                if (!this.jumpState.active || !xrCamera) return;
                // Same clamped real-time step as the animation clock.
                const frameMs = this.engine && this.engine.getDeltaTime ? this.engine.getDeltaTime() : 16.667;
                this._stepVRJump(xrCamera, Math.min(4, Math.max(0.25, frameMs / 16.667)) / 60);
            });
        }
        const jumpBtnIds = ["a-button", "x-button"];
        jumpBtnIds.forEach(id => {
            const btn = motionController.getComponent(id);
            if (btn) {
                btn.onButtonStateChangedObservable.add((c) => {
                    if (!c.pressed) { c._vrclubDeskConsumed = false; return; }
                    if (c._vrclubDeskConsumed) return;
                    if (c.changes && c.changes.pressed && typeof this.resetVJDeskFromController === 'function'
                        && this.resetVJDeskFromController(motionController)) {
                        c._vrclubDeskConsumed = true;
                        return;
                    }
                    if (c.pressed && !this.vrComfortMode && !this.jumpState.active) {
                        log.info('🦘 VR Jump activated');
                        this._startVRJump(xrCamera);
                    }
                });
            }
        });

        // Quest exposes Y as the app-menu button. Some runtimes
        // also expose a generic menu component; bind either and
        // de-duplicate the press edge when both map to one input.
        ['y-button', 'b-button', 'menu'].forEach(id => {
            const menuButton = motionController.getComponent(id);
            if (menuButton) {
                menuButton.onButtonStateChangedObservable.add(component => {
                    if (component.pressed && !component._vrclubWasPressed) {
                        this.toggleVRQuickMenu();
                    }
                    component._vrclubWasPressed = component.pressed;
                });
            }
        });
    }

    /**
     * Begin a comfort-off VR jump from the player's CURRENT eye height, so a
     * seated or short player lands where they took off instead of at 1.7 m.
     */
    _startVRJump(xrCamera) {
        const state = this.jumpState;
        state.startY = xrCamera.position.y;
        state.eyeHeight = 1.7;
        const ground = this._pickJumpGround(xrCamera, 3);
        if (ground) state.eyeHeight = Math.max(0.5, xrCamera.position.y - ground.pickedPoint.y);
        // ~0.45 m apex under real gravity; the former per-frame constants produced a
        // ~1.2 m forced lift whose speed changed with the headset refresh rate.
        state.velocity = Math.sqrt(2 * 9.81 * 0.45);
        state.active = true;
        xrCamera.applyGravity = false;
    }

    /** Advance the jump arc by `dt` real seconds and land on collidable ground. */
    _stepVRJump(xrCamera, dt) {
        const state = this.jumpState;
        xrCamera.position.y += state.velocity * dt;
        state.velocity -= 9.81 * dt;
        if (state.velocity < 0) {
            const ground = this._pickJumpGround(xrCamera, state.eyeHeight + 0.8);
            if (ground && ground.distance <= state.eyeHeight + 0.05) {
                state.active = false;
                xrCamera.position.y = ground.pickedPoint.y + state.eyeHeight;
            } else if (xrCamera.position.y < state.startY - 1.0) {
                // No collidable ground below: never fall forever.
                state.active = false;
                xrCamera.position.y = state.startY;
            }
        }
        if (xrCamera._deferOnly && xrCamera._deferredUpdated) xrCamera._deferredPositionUpdate.y = xrCamera.position.y;
        // Gravity stays off after landing: the walking-surface follow owns the headset's height.
    }

    _pickJumpGround(xrCamera, length) {
        this._jumpRay.origin.copyFrom(xrCamera.position);
        this._jumpRay.direction.copyFrom(this._jumpRayDir);
        this._jumpRay.length = length;
        if (!this._jumpGroundPredicate) this._jumpGroundPredicate = (mesh) => mesh.checkCollisions;
        const pick = this.scene.pickWithRay(this._jumpRay, this._jumpGroundPredicate);
        return pick && pick.hit ? pick : null;
    }

    /**
     * Tear down every long-lived resource this instance owns.
     *
     * Previously there was no teardown path at all: the render loop, the
     * AudioContext, the WebGL context, the window/document listeners and the
     * whole Babylon scene graph all leaked for the lifetime of the document.
     * That is survivable for a single-page demo but makes the club impossible to
     * embed, hot-reload, or unmount from a SPA route — and it is the #1 reason
     * "reload the page" is currently the only recovery mechanism.
     */
    dispose() {
        this._avatarSharing?.dispose();
        this._customAvatarBytes = null;
        if (this._disposed) return;
        this.stopParadisoSpectator?.();
        this._restoreViewpoints?.();
        this._disposeGashouderLookahead?.();
        this._disposeLaserCanopy?.();
        this.disposeGashouderExperience?.();
        this._gashouderGPUCrowd?.dispose();
        this._gashouderGPUCrowd = null;
        this._laserSheetShadows?.dispose();
        this._laserSheetShadows = null;
        this.liveInput?.dispose();
        this.lightingPresets?.dispose();
        this.avatarEditor?.dispose();
        this.restroomInteractions?.dispose();
        this.disposeGuestExperience?.();
        this.disposeSessionExperience?.();
        this._restroomHandleInstances?.forEach(entry => entry.dispose());
        this._restroomHandleSource?.dispose();
        this._appearancePending?.reject('The club has closed.');
        if (this._wardrobeCleanupTimer) clearTimeout(this._wardrobeCleanupTimer);
        this._wardrobeCleanupTimer = null;
        this._wardrobeSources?.clear();
        this._disposed = true;
        this._venueBranding?.dispose();
        this._cancelDevSeatWait();
        window.VRPayment?.onXRStateChange?.(false);
        try { this._immersive?.dispose(); } catch (_) { /* launch state only */ }

        try {
            if (this._renderLoop) this.engine.stopRenderLoop(this._renderLoop);
        } catch (_) { /* engine may already be gone */ }

        if (this._onVisibilityChange) {
            document.removeEventListener('visibilitychange', this._onVisibilityChange);
            this._onVisibilityChange = null;
        }
        if (this._onResize) {
            window.removeEventListener('resize', this._onResize);
            this._onResize = null;
        }
        if (this._onWindowDragOver) {
            window.removeEventListener('dragover', this._onWindowDragOver, false);
            this._onWindowDragOver = null;
        }
        if (this._onWindowDrop) {
            window.removeEventListener('drop', this._onWindowDrop, false);
            this._onWindowDrop = null;
        }
        if (this._onKeyDown) {
            document.removeEventListener('keydown', this._onKeyDown);
            this._onKeyDown = null;
        }
        if (this._vrButtonEl && this._onVRButtonClick) {
            this._vrButtonEl.removeEventListener('click', this._onVRButtonClick);
            this._vrButtonEl = null;
        }
        this._onVRButtonClick = null;
        if (this._vrEntryTimer) {
            clearTimeout(this._vrEntryTimer);
            this._vrEntryTimer = null;
        }
        if (this._crowdSpawnTimer) {
            clearTimeout(this._crowdSpawnTimer);
            this._crowdSpawnTimer = null;
        }
        // The context-lost handler schedules a page reload. A host that disposes the
        // club must not have its document navigated two seconds later.
        if (this._contextLostReloadTimer) {
            clearTimeout(this._contextLostReloadTimer);
            this._contextLostReloadTimer = null;
        }
        if (this._contextLostObserver && this.engine && this.engine.onContextLostObservable) {
            try { this.engine.onContextLostObservable.remove(this._contextLostObserver); } catch (_) { /* ignore */ }
            this._contextLostObserver = null;
        }
        // Button-flash restore timers write to materials scene.dispose() is about to free.
        if (this._pendingTimers) {
            this._pendingTimers.forEach(clearTimeout);
            this._pendingTimers.clear();
        }
        // Per-frame observers registered against the scene during an XR session.
        if (this.scene && this.scene.onBeforeRenderObservable) {
            for (const key of ['_jumpObserver', 'vrYLockObserver', '_xrPointerVisibilityObserver',
                '_gashouderLedObserver', '_walkSurfaceObserver']) {
                if (this[key]) {
                    try { this.scene.onBeforeRenderObservable.remove(this[key]); } catch (_) { /* ignore */ }
                    this[key] = null;
                }
            }
        }
        if (this._vrButtonObservers && this.scene) {
            try {
                this.scene.onXRSessionInit.remove(this._vrButtonObservers[0]);
                this.scene.onXRSessionEnded.remove(this._vrButtonObservers[1]);
            } catch (_) { /* ignore */ }
            this._vrButtonObservers = null;
        }
        if (this._vrButtonStateObserver && this.vrHelper?.baseExperience) {
            try {
                this.vrHelper.baseExperience.onStateChangedObservable.remove(this._vrButtonStateObserver);
            } catch (_) { /* ignore */ }
            this._vrButtonStateObserver = null;
        }
        if (this._onCameraPresetToggle) {
            const toggle = document.getElementById('cameraPresetToggle');
            if (toggle) toggle.removeEventListener('click', this._onCameraPresetToggle);
            this._onCameraPresetToggle = null;
        }
        if (this._cameraPresetHandlers) {
            this._cameraPresetHandlers.forEach(({ btn, handler }) => btn.removeEventListener('click', handler));
            this._cameraPresetHandlers = null;
        }

        // Scene pointer callbacks are plain properties holding closures over `this`.
        // Null them before scene.dispose() so nothing can re-enter a torn-down instance
        // if a pointer event is already queued.
        if (this.scene) {
            this.scene.onPointerDown = null;
            this.scene.onPointerUp = null;
            this.scene.onPointerMove = null;
        }

        // Audio graph — an unclosed AudioContext keeps an audio thread alive.
        // Stream watchers first: clearing the src below raises an 'error' event.
        if (this._audioWatchdog) {
            clearInterval(this._audioWatchdog);
            this._audioWatchdog = null;
        }
        if (typeof this._stopVRMusicTicker === 'function') this._stopVRMusicTicker();
        if (this._streamRecovery) {
            clearTimeout(this._streamRecovery.timer);
            this._streamRecovery = null;
        }
        if (this.audioElement && this._onAudioFault) {
            this.audioElement.removeEventListener('waiting', this._onAudioWaiting);
            this.audioElement.removeEventListener('error', this._onAudioFault);
            this.audioElement.removeEventListener('playing', this._onAudioPlaying);
            this.audioElement.removeEventListener('seeking', this._onAudioSeeking);
            this._onAudioWaiting = null;
            this._onAudioFault = null;
            this._onAudioPlaying = null;
            this._onAudioSeeking = null;
        }
        if (this.audioElement) {
            try {
                this.audioElement.pause();
                const src = this.audioElement.src;
                if (src && src.startsWith('blob:')) URL.revokeObjectURL(src);
                this.audioElement.removeAttribute('src');
                this.audioElement.load();
            } catch (_) { /* ignore */ }
            this.audioElement = null;
        }
        if (typeof this._stopSoundCloudPlayer === 'function') this._stopSoundCloudPlayer();
        if (this.audioContext && this.audioContext.state !== 'closed') {
            if (this.djFxFlangerLfo) {
                try { this.djFxFlangerLfo.stop(); } catch (_) { /* already stopped */ }
            }
            if (this.djFxExtra) {
                for (const source of this.djFxExtra.sources) {
                    try { source.stop(); } catch (_) { /* already stopped */ }
                }
            }
            if (this.crowdAmbienceSource) {
                try { this.crowdAmbienceSource.stop(); } catch (_) { /* already stopped */ }
                this.crowdAmbienceSource = null;
            }
            this.audioContext.close().catch(() => { /* ignore */ });
        }
        this.audioContext = null;
        this.audioAnalyser = null;
        this.audioSource = null;
        this.audioPeakLimiter = null;
        this.audioOutputGain = null;
        this._djEffects = null;
        this.djFxInput = null;
        this.djFxOutput = null;
        this.djFxLowpass = null;
        this.djFxHighpass = null;
        this.djFxEchoFeedback = null;
        this.djFxEchoWet = null;
        this.djFxFlangerWet = null;
        this.djFxFlangerLfo = null;
        this.djFxChannel = null;
        this.djFxReverb = null;
        this.djFxGate = null;
        this.djFxExtra = null;

        if (this.vjDirector) this.vjDirector = null;
        if (this.showDirector) this.showDirector = null;

        // Multiplayer: closes the WebSocket, every RTCPeerConnection and the
        // microphone track, then removes every remote-guest mesh/audio node.
        // Must run before materialFactory.dispose() below frees the shared
        // remote-player material out from under a still-live avatar mesh.
        if (this.multiplayer) {
            try { this.multiplayer.dispose(); } catch (_) { /* ignore */ }
            this.multiplayer = null;
        }
        if (this.networkManager) {
            try { this.networkManager.dispose(); } catch (_) { /* ignore */ }
            this.networkManager = null;
        }
        if (typeof this._disposeMirrorDouble === 'function') this._disposeMirrorDouble();
        if (this._localRig) {
            try { this._localRig.dispose(); } catch (_) { /* ignore */ }
            this._localRig = null;
        }
        if (this._customAvatarContainer) {
            this._customAvatarContainer.dispose();
            this._customAvatarContainer = null;
        }
        this._customAvatarRevision = (this._customAvatarRevision || 0) + 1;
        this._fallbackAvatarCache?.close();
        if (this._bartenderRig) {
            try { this._bartenderRig.dispose(); } catch (_) { /* ignore */ }
            this._bartenderRig = null;
            this._bartenderNpc = null;
        }
        if (this.avatarManager) {
            try { this.avatarManager.dispose(); } catch (_) { /* ignore */ }
            this.avatarManager = null;
        }
        this.isMultiplayer = false;

        // The street's container, sky and skyline textures, and colliders (its two lights belong to lightFactory).
        if (typeof this._disposeCityDistrict === 'function') this._disposeCityDistrict();

        if (this._xrButtonBindingObserver && this.vrHelper?.input?.onControllerAddedObservable) {
            try { this.vrHelper.input.onControllerAddedObservable.remove(this._xrButtonBindingObserver); } catch (_) { /* ignore */ }
            this._xrButtonBindingObserver = null;
        }
        if (this._xrSocialRemovalObserver && this.vrHelper?.input?.onControllerRemovedObservable) {
            try { this.vrHelper.input.onControllerRemovedObservable.remove(this._xrSocialRemovalObserver); } catch (_) { /* ignore */ }
            this._xrSocialRemovalObserver = null;
        }
        if (typeof this._closeVRSocialWheel === 'function') this._closeVRSocialWheel(true);
        // The default experience owns input, pointer selection and teleportation as
        // well as the base experience; disposing only the latter left their observers
        // holding closures over this instance.
        if (this.vrHelper && typeof this.vrHelper.dispose === 'function') {
            try { this.vrHelper.dispose(); } catch (_) { /* ignore */ }
        } else if (this.vrHelper && this.vrHelper.baseExperience) {
            try { this.vrHelper.baseExperience.dispose(); } catch (_) { /* ignore */ }
        }
        this.vrHelper = null;

        // Loader/factory teardown: IndexedDB connections, in-flight downloads and
        // cached DynamicTextures are owned by these objects, not by the scene.
        for (const owner of [this.textureLoader, this.modelLoader, this.materialFactory, this.lightFactory]) {
            if (owner && typeof owner.dispose === 'function') {
                try { owner.dispose(); } catch (_) { /* ignore */ }
            }
        }

        // Post-process pipelines hold render targets and GL resources that scene.dispose()
        // does not always reclaim - release them explicitly. `_desktopRenderPipeline` is
        // the parked desktop chain while an XR session is active: disposing mid-session
        // without it leaks an entire second HDR pipeline.
        for (const key of ['ssrPipeline', 'motionBlur', 'renderPipeline', '_desktopRenderPipeline',
                           'ssaoPipeline', 'glowLayer', 'floorReflectionProbe', 'restroomMirrorTexture', 'strobeRetinalFlash']) {
            if (this[key]) {
                try { this[key].dispose(); } catch (_) { /* ignore */ }
                this[key] = null;
            }
        }

        // Release UI-layer timers and XR observers (ui-init.js).
        if (typeof window.teardownVJUI === 'function') {
            try { window.teardownVJUI(); } catch (_) { /* ignore */ }
        }

        // Avatar source containers were never added to the scene (every dancer is a
        // clone of them), so scene.dispose() below will not touch their geometry,
        // skeletons or textures. Roughly 120 MB of GPU/CPU buffers if skipped.
        if (this._avatarContainers) {
            this._avatarContainers.forEach(container => {
                try { container.dispose(); } catch (_) { /* ignore */ }
            });
            this._avatarContainers = [];
        }
        this._crowdSourceContainers = null;
        this._crowdSourcePending = null;
        this._crowdTopUp = null;
        this._availableCrowdSources = null;
        this._crowdSlots = null;
        this.npcAvatars = [];

        if (this.scene) {
            try { this.scene.dispose(); } catch (_) { /* ignore */ }
            this.scene = null;
        }
        if (this.engine) {
            try { this.engine.dispose(); } catch (_) { /* ignore */ }
            this.engine = null;
        }

        if (window.vrClub === this) window.vrClub = null;
        log.info('🧹 VRClub disposed');
    }

}
window.VRClubLifecycle = VRClubLifecycle;
