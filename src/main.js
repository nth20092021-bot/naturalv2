import * as THREE from 'three';
import { createSceneContext, loadEnvironmentHDRI } from './scene.js';
import { createSkySystem } from './skyShader.js';
import { createOceanSystem } from './oceanShader.js';
import { createIslandSystem, createTerrainHeightTexture, getTerrainHeight } from './island.js';
import { createPostProcessing } from './postprocessing.js';
import { createTsunamiSystem } from './tsunami.js';
import { createPhysicsWorld } from './physics.js';
import { createStructuresSystem } from './structures.js';
import { createParticleEffects } from './effects.js';
import { createAudioSystem } from './audio.js';
import { createLensOverlay } from './lensOverlay.js';
import { createVillageSystem, VILLAGE_CLEARANCES } from './village.js';
import { createHidingSpots } from './hidingSpots.js';
import { createStudentsSystem } from './students.js';
import { createDirector } from './director.js';

async function initApp() {
  const container = document.getElementById('app');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const loadingPercent = document.getElementById('loading-percent');
  const loadingBarFill = document.getElementById('loading-bar-fill');

  let currentPct = 0;
  let stageMin = 0;
  let stageMax = 12;

  const setLoadingProgress = (pct, msg) => {
    currentPct = Math.max(currentPct, Math.min(100, Math.round(pct)));
    if (loadingBarFill) loadingBarFill.style.width = `${currentPct}%`;
    if (loadingPercent) loadingPercent.textContent = `${currentPct}%`;
    if (msg && loadingStatus) loadingStatus.textContent = msg;
  };

  const setStageRange = (min, max, msg) => {
    stageMin = min;
    stageMax = max;
    setLoadingProgress(min, msg);
  };

  const updateStatus = (msg) => {
    if (loadingStatus && msg) loadingStatus.textContent = msg;
  };

  THREE.DefaultLoadingManager.onProgress = (_url, itemsLoaded, itemsTotal) => {
    if (itemsTotal > 0) {
      const ratio = Math.min(1, itemsLoaded / itemsTotal);
      setLoadingProgress(stageMin + (stageMax - stageMin) * ratio);
    }
  };

  setStageRange(0, 12, 'Đang khởi tạo đồ họa 3D...');

  const btnStart = document.getElementById('btn-start');
  const btnReplay = document.getElementById('btn-replay');
  const btnFree = document.getElementById('btn-free');
  const btnAudio = document.getElementById('btn-audio');
  const btnQuality = document.getElementById('btn-quality');
  const startBar = document.getElementById('start-bar');
  const endBar = document.getElementById('end-bar');
  const topRightControls = document.getElementById('top-right-controls');
  const btnSettings = document.getElementById('btn-settings');
  const settingsPanel = document.getElementById('settings-panel');
  const settingsWrap = document.getElementById('settings-wrap');

  // 1. Core renderer, camera, lights, shadows, fog & OrbitControls
  const sceneCtx = createSceneContext(container);

  // 2. Post-processing (EffectComposer + RenderPass + UnrealBloomPass + OutputPass)
  const postFx = createPostProcessing(sceneCtx.renderer, sceneCtx.scene, sceneCtx.camera);

  // 3. Custom Pink-Sunrise / Storm Sky Dome
  const skySystem = createSkySystem(sceneCtx.scene);

  // 4. Seabed heightmap (512x512) & Custom Gerstner + Tsunami GLSL Ocean
  const terrainMapResult = createTerrainHeightTexture(512);
  const oceanSystem = createOceanSystem(sceneCtx.scene, terrainMapResult);
  const tsunami = createTsunamiSystem(oceanSystem);

  skySystem.setWeather('Sunny', true, sceneCtx, oceanSystem);
  setStageRange(12, 50, 'Đang tải địa hình, bầu trời & vật lý...');

  // 5. Load HDRI, PBR Island + InstancedMesh vegetation, and Rapier WASM physics in parallel
  const [, islandSystem, physics] = await Promise.all([
    loadEnvironmentHDRI(sceneCtx.renderer, sceneCtx.scene).then((r) => {
      setLoadingProgress(Math.max(currentPct, 24));
      return r;
    }),
    createIslandSystem(sceneCtx.scene, sceneCtx.renderer, updateStatus, VILLAGE_CLEARANCES).then((r) => {
      setLoadingProgress(Math.max(currentPct, 38));
      return r;
    }),
    createPhysicsWorld(getTerrainHeight).then((r) => {
      setLoadingProgress(Math.max(currentPct, 48));
      return r;
    }),
  ]);

  // 5b. Load GLTF village houses & bay landmarks and 29 rigged students in parallel
  setStageRange(50, 94, 'Đang tải công trình & 29 học sinh...');
  const hidingSpots = createHidingSpots(islandSystem.getExactMeshHeight);
  const [village, students] = await Promise.all([
    createVillageSystem(sceneCtx.scene, islandSystem).then((r) => {
      setLoadingProgress(Math.max(currentPct, 72));
      return r;
    }),
    createStudentsSystem(sceneCtx.scene, hidingSpots, islandSystem).then((r) => {
      setLoadingProgress(Math.max(currentPct, 92));
      return r;
    }),
  ]);

  setStageRange(94, 99, 'Đang hoàn tất hiệu ứng & âm thanh...');
  skySystem.applyMix(skySystem.state.currentMix, sceneCtx, oceanSystem);

  // 6. Sea-spray mist particle system, 2D lens droplet overlay & scripted Web Audio
  const particles = createParticleEffects(sceneCtx.scene, getTerrainHeight);
  const lensOverlay = createLensOverlay(document.getElementById('lens-overlay'));
  const audio = createAudioSystem();

  // 7. Destructible Watchtower (3-story) & Coastal Lodge (2-story)
  let director = null;
  const structures = createStructuresSystem(sceneCtx.scene, physics, getTerrainHeight, {
    onBuildingImpact: (buildingName, worldOrigin) => {
      const isTower = buildingName === 'watchtower';
      const shakePower = isTower ? 0.95 : 0.85;
      director?.triggerImpactShake(shakePower, worldOrigin, buildingName);
      if (isTower) {
        director?.triggerSlowMo();
      }
    },
  });

  // 8. Minimalist text-only UI state synchronization
  function handleModeChange(mode) {
    closeSettings();
    if (mode === 'idle') {
      startBar.classList.remove('ui-hidden');
      endBar.classList.add('ui-hidden');
      topRightControls.classList.remove('ui-hidden');
    } else if (mode === 'playing') {
      startBar.classList.add('ui-hidden');
      endBar.classList.add('ui-hidden');
      topRightControls.classList.add('ui-hidden');
    } else if (mode === 'ended') {
      startBar.classList.add('ui-hidden');
      endBar.classList.remove('ui-hidden');
      btnFree.classList.remove('ui-hidden');
      topRightControls.classList.remove('ui-hidden');
    } else if (mode === 'free') {
      startBar.classList.add('ui-hidden');
      endBar.classList.remove('ui-hidden');
      btnFree.classList.add('ui-hidden');
      topRightControls.classList.remove('ui-hidden');
    }
  }

  // 9. Cinematic Auto-Camera & Tsunami Director
  director = createDirector({
    sceneCtx,
    skySystem,
    oceanSystem,
    tsunami,
    islandSystem,
    structures,
    village,
    students,
    particles,
    lensOverlay,
    audio,
    uiCallbacks: {
      onModeChange: handleModeChange,
    },
  });

  // Settings gear: audio & graphics controls collapse into one menu
  function closeSettings() {
    settingsPanel.classList.add('ui-hidden');
    btnSettings.classList.remove('open');
  }
  btnSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = settingsPanel.classList.contains('ui-hidden');
    if (opening) {
      settingsPanel.classList.remove('ui-hidden');
      btnSettings.classList.add('open');
    } else {
      closeSettings();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!settingsWrap.contains(e.target)) closeSettings();
  });

  // Wire minimalist UI buttons
  btnStart.addEventListener('click', () => {
    director.startSequence();
  });

  btnReplay.addEventListener('click', () => {
    director.returnToIdleShowcase();
  });

  btnFree.addEventListener('click', () => {
    director.enterFreeMode();
  });

  btnAudio.addEventListener('click', () => {
    const isOn = audio.setEnabled(!audio.isEnabled());
    btnAudio.textContent = isOn ? 'Âm thanh: Bật' : 'Âm thanh: Tắt';
  });

  let highQuality = true;
  btnQuality.addEventListener('click', () => {
    highQuality = !highQuality;
    postFx.setBloomEnabled(highQuality);
    const dpr = highQuality ? Math.min(window.devicePixelRatio || 1, 1.5) : 1.0;
    sceneCtx.renderer.setPixelRatio(dpr);
    sceneCtx.renderer.setSize(window.innerWidth, window.innerHeight);
    postFx.resize(window.innerWidth, window.innerHeight, dpr);
    btnQuality.textContent = highQuality ? 'Chất lượng: Cao' : 'Chất lượng: Thấp';
  });

  // Responsive resize
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = highQuality ? Math.min(window.devicePixelRatio || 1, 1.5) : 1.0;
    sceneCtx.camera.aspect = w / h;
    sceneCtx.camera.updateProjectionMatrix();
    sceneCtx.renderer.setPixelRatio(dpr);
    sceneCtx.renderer.setSize(w, h);
    postFx.resize(w, h, dpr);
    lensOverlay.resize();
  });

  // Fast-forward helper for automated Playwright timeline inspection
  const clock = new THREE.Clock();
  let simElapsed = 0;

  function stepFrame(rawDt) {
    const simDt = rawDt * director.getTimeScale(rawDt);
    simElapsed += simDt;
    director.update(simDt, simElapsed);

    if (director.state.mode !== 'idle') {
      physics.step(simDt, (subDt) => {
        structures.stepHydrodynamics(subDt, tsunami);
      });
      structures.syncVisuals(simDt, tsunami);
    }
    islandSystem.updateVegetation(simDt, simElapsed, director.state.mode !== 'idle' ? tsunami : null);
    village.update(simDt, simElapsed, director.state.mode !== 'idle' ? tsunami : null);
    students.update(
      simDt,
      simElapsed,
      director.state.mode,
      director.state.mode !== 'idle' ? tsunami : null,
      sceneCtx.camera.position
    );

    skySystem.update(simElapsed, simDt, sceneCtx.camera, sceneCtx, oceanSystem);
    // Apply localized atmospheric mist boost as the giant tsunami approaches & hits shore
    if (director.state.localFogBoost > 0) {
      sceneCtx.fog.density += director.state.localFogBoost;
      oceanSystem.uniforms.uFogDensity.value = sceneCtx.fog.density;
    }
    particles.update(simDt, tsunami, sceneCtx.fog.color, sceneCtx.fog.density);
    oceanSystem.update(simElapsed);
    lensOverlay.update(rawDt, director.state.timeline, director.state.mode, sceneCtx.fog.color);
  }

  function advanceSimulationSeconds(seconds, stepSize = 1 / 30) {
    const steps = Math.max(1, Math.ceil(seconds / stepSize));
    const dt = seconds / steps;
    for (let i = 0; i < steps; i++) {
      stepFrame(dt);
    }
    postFx.render();
  }

  window.__ISLAND_APP__ = {
    sceneCtx,
    skySystem,
    oceanSystem,
    tsunami,
    physics,
    islandSystem,
    structures,
    village,
    hidingSpots,
    students,
    particles,
    lensOverlay,
    audio,
    director,
    postFx,
    advanceSimulationSeconds,
    ready: true,
  };

  setLoadingProgress(100, 'Sẵn sàng');
  await new Promise((resolve) => setTimeout(resolve, 180));

  if (loadingOverlay) {
    loadingOverlay.classList.add('hidden');
  }

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    stepFrame(dt);
    postFx.render();
  }

  animate();
}

initApp().catch((err) => {
  console.error('[main] Fatal initialization error:', err);
});
