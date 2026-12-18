import * as THREE from 'three';
import { bayToWorld } from './island.js';
import { getShowcaseShots } from './students.js';

const bayVec = (u, v, y) => {
  const wp = bayToWorld(u, v);
  return new THREE.Vector3(wp.x, y, wp.z);
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth01 = (t) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/**
 * 4-Phase Cinematic Auto-Camera & Tsunami Disaster Director (0 - 29s)
 * Idle Showcase: 3.0s rotating viewpoints across 8 beach, village, islet & hilltop perspectives.
 * Mode states: 'idle' | 'playing' | 'ended' | 'free'
 */
export function createDirector({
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
  uiCallbacks,
}) {
  const TOTAL_DURATION = 29.0;
  const SHOT_HOLD_SECONDS = 3.0;
  const SHOT_TRANSITION_SECONDS = 0.55;
  const showcaseShots = getShowcaseShots();

  // Dynamic Phase 1 curve starting from the active close-up showcase shot -> wide panoramic island pull-out -> SE drawback gaze
  const zoomStartPos = showcaseShots[0].camPos.clone();
  const zoomStartLook = showcaseShots[0].lookAt.clone();
  const p1WidePos = bayVec(5, 114, 38.5);
  const p1WideLook = bayVec(0, 8, 6.0);
  const p1EndPos = bayVec(-14, 34, 5.2);
  const p1EndLook = bayVec(4, 118, 3.2);

  let p1PosCurve = new THREE.CatmullRomCurve3([zoomStartPos.clone(), p1WidePos.clone(), p1EndPos.clone()]);
  let p1LookCurve = new THREE.CatmullRomCurve3([zoomStartLook.clone(), p1WideLook.clone(), p1EndLook.clone()]);

  function rebuildPhase1CurvesFromCurrent() {
    p1PosCurve = new THREE.CatmullRomCurve3([
      zoomStartPos.clone(),
      zoomStartPos.clone().lerp(p1WidePos, 0.72),
      p1WidePos.clone(),
      p1EndPos.clone(),
    ]);
    p1LookCurve = new THREE.CatmullRomCurve3([
      zoomStartLook.clone(),
      p1WideLook.clone(),
      bayVec(2, 68, 3.8),
      p1EndLook.clone(),
    ]);
  }

  // Phase 2a (4.0-9.2s): Slow glide left along west flank watching giant curling tsunami approach
  const p2LeftPosCurve = new THREE.CatmullRomCurve3([
    bayVec(-14, 34, 5.2),
    bayVec(-42, 28, 15.5),
    bayVec(-62, 12, 21.5),
    bayVec(-66, -4, 24.5),
  ]);

  // Phase 2b (9.2-13.6s): Hard cinematic cut to right flank framing wave smashing bay, Lodge & Watchtower
  const p2RightPosCurve = new THREE.CatmullRomCurve3([
    bayVec(62, 22, 21.5),
    bayVec(58, 2, 25.0),
    bayVec(46, -22, 28.0),
  ]);
  const p2RightLookCurve = new THREE.CatmullRomCurve3([
    bayVec(-2, 14, 8.5),
    bayVec(2, 4, 9.5),
    bayVec(0, -2, 10.5),
  ]);

  // Phase 3 (13.6-18.0s): Slow glide around back of island over windmills, hilltop & ruins
  const p3BackPosCurve = new THREE.CatmullRomCurve3([
    bayVec(46, -22, 28.0),
    bayVec(24, -54, 31.5),
    bayVec(-4, -68, 34.0),
    bayVec(-18, -58, 32.5),
  ]);
  const p3BackLookCurve = new THREE.CatmullRomCurve3([
    bayVec(0, -2, 10.5),
    bayVec(0, -6, 11.0),
    bayVec(0, 4, 9.0),
    bayVec(0, 10, 7.5),
  ]);

  // Phase 4 (18-29s): High sweeping panoramic overview of entire aftermath map (land ruins + offshore drifting debris), then survivor close-up
  const p4PosCurve = new THREE.CatmullRomCurve3([
    bayVec(-18, -58, 32.5),
    bayVec(44, 38, 52.0),
    bayVec(4, 128, 62.0),
    bayVec(-52, 84, 52.0),
  ]);
  const p4LookCurve = new THREE.CatmullRomCurve3([
    bayVec(0, 6, 8.0),
    bayVec(0, 14, 4.5),
    bayVec(0, 20, 2.5),
    bayVec(0, 14, 3.5),
  ]);

  const state = {
    mode: 'idle', // 'idle' | 'playing' | 'ended' | 'free'
    timeline: 0,
    idleClock: 0,
    impactShake: 0,
    localFogBoost: 0,
    slowMoTimer: 0,
    slowMoDuration: 1.2,
    timeScale: 1.0,
    bannerShownWarning: false,
    bannerShownPassed: false,
    cutToRightDone: false,
  };

  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const currentPos = showcaseShots[0].camPos.clone();
  const currentLook = showcaseShots[0].lookAt.clone();
  const shotDesiredPos = new THREE.Vector3();
  const shotDesiredLook = new THREE.Vector3();
  const crestTarget = new THREE.Vector3();
  const shakeOffset = new THREE.Vector3();

  // Compute showcase close-up camera pos + look at idle clock t
  function evalShowcaseFrame(idleClock, outPos, outLook) {
    const count = showcaseShots.length;
    const totalCycle = count * SHOT_HOLD_SECONDS;
    const wrapped = ((idleClock % totalCycle) + totalCycle) % totalCycle;
    const shotIdx = Math.floor(wrapped / SHOT_HOLD_SECONDS);
    const localT = wrapped - shotIdx * SHOT_HOLD_SECONDS;
    const shot = showcaseShots[shotIdx];
    const prevShot = showcaseShots[(shotIdx - 1 + count) % count];

    const uX = 0.8;
    const uZ = -0.6;
    const orbitProgress = localT / SHOT_HOLD_SECONDS;
    const pan = (orbitProgress - 0.5) * 2.0 * shot.orbitRadius;
    const targetPosX = shot.camPos.x + uX * pan;
    const targetPosY = shot.camPos.y + Math.sin(orbitProgress * Math.PI) * 0.25;
    const targetPosZ = shot.camPos.z + uZ * pan;

    if (localT < SHOT_TRANSITION_SECONDS && idleClock > SHOT_TRANSITION_SECONDS) {
      const prevPan = prevShot.orbitRadius;
      const blend = easeInOutCubic(localT / SHOT_TRANSITION_SECONDS);
      outPos.set(
        THREE.MathUtils.lerp(prevShot.camPos.x + uX * prevPan, targetPosX, blend),
        THREE.MathUtils.lerp(prevShot.camPos.y, targetPosY, blend),
        THREE.MathUtils.lerp(prevShot.camPos.z + uZ * prevPan, targetPosZ, blend)
      );
      outLook.lerpVectors(prevShot.lookAt, shot.lookAt, blend);
    } else {
      outPos.set(targetPosX, targetPosY, targetPosZ);
      outLook.copy(shot.lookAt);
    }
  }

  sceneCtx.controls.enabled = false;

  function triggerImpactShake(amount, burstOrigin = null, buildingName = '') {
    state.impactShake = Math.min(1.6, state.impactShake + amount);
    if (burstOrigin && particles) {
      particles.spawnImpactBurst(burstOrigin, 155, tsunami.dir.x, tsunami.dir.y);
    }
    if (lensOverlay) {
      lensOverlay.spawnImpactSplash(buildingName === 'watchtower' ? 30 : 22);
    }
    if (audio) {
      audio.triggerCrashImpulse(Math.min(1.2, amount), buildingName);
    }
  }

  function triggerSlowMo() {
    state.slowMoTimer = state.slowMoDuration;
  }

  function getTimeScale(rawDt) {
    if (state.mode !== 'playing' || state.slowMoTimer <= 0) {
      state.timeScale = 1.0;
      return 1.0;
    }
    state.slowMoTimer = Math.max(0, state.slowMoTimer - rawDt);
    // Drop smoothly to 0.55x then ease back to 1.0x over the final 0.35s
    const recovery = Math.min(1.0, state.slowMoTimer / 0.35);
    state.timeScale = THREE.MathUtils.lerp(1.0, 0.55, smooth01(recovery));
    return state.timeScale;
  }

  function startSequence() {
    // Capture current close-up camera pose so pressing "Bắt đầu" zooms smoothly out to panoramic overview
    zoomStartPos.copy(currentPos);
    zoomStartLook.copy(currentLook);
    rebuildPhase1CurvesFromCurrent();

    resetAllToPristine();
    state.mode = 'playing';
    state.timeline = 0;
    state.impactShake = 0;
    state.slowMoTimer = 0;
    state.timeScale = 1.0;
    state.bannerShownWarning = false;
    state.bannerShownPassed = false;
    state.cutToRightDone = false;
    sceneCtx.controls.enabled = false;

    students?.triggerEvacuation();

    if (audio) audio.ensureContext();
    if (uiCallbacks?.onModeChange) uiCallbacks.onModeChange('playing');
  }

  function returnToIdleShowcase() {
    resetAllToPristine();
    state.mode = 'idle';
    state.idleClock = 0;
    state.timeline = 0;
    state.impactShake = 0;
    state.cutToRightDone = false;
    sceneCtx.controls.enabled = false;
    currentPos.copy(showcaseShots[0].camPos);
    currentLook.copy(showcaseShots[0].lookAt);
    sceneCtx.camera.position.copy(currentPos);
    sceneCtx.camera.lookAt(currentLook);
    if (uiCallbacks?.onModeChange) uiCallbacks.onModeChange('idle');
  }

  function enterFreeMode() {
    state.mode = 'free';
    village?.setSurvivorFocus(null, 0);
    sceneCtx.camera.position.copy(currentPos);
    sceneCtx.controls.target.copy(currentLook);
    sceneCtx.controls.enabled = true;
    sceneCtx.controls.update();
    if (uiCallbacks?.onModeChange) uiCallbacks.onModeChange('free');
  }

  function resetAllToPristine() {
    tsunami.reset();
    structures.reset();
    village?.setSurvivorFocus(null, 0);
    village?.reset();
    students?.reset();
    islandSystem.resetVegetation();
    particles.reset();
    lensOverlay?.reset();
    audio?.reset();
    skySystem.state.currentMix = 0;
    skySystem.state.targetMix = 0;
    state.localFogBoost = 0;
    state.slowMoTimer = 0;
    state.timeScale = 1.0;
    state.cutToRightDone = false;
    skySystem.applyMix(0, sceneCtx, oceanSystem);
    if (uiCallbacks?.onBanner) uiCallbacks.onBanner('');
  }

  function evaluateTsunamiAndWeather(t, dt) {
    // 1. Weather progression: Pink Sunrise (0) -> Storm Incoming (1) in Phase 1, softening in Phase 4
    let targetWeatherMix = 1.0;
    if (t < 4.2) {
      targetWeatherMix = smooth01(t / 4.0);
    } else if (t > 18.0) {
      targetWeatherMix = THREE.MathUtils.lerp(1.0, 0.28, smooth01((t - 18.0) / 6.5));
    }
    skySystem.state.currentMix = targetWeatherMix;
    skySystem.state.targetMix = targetWeatherMix;

    // Local dense atmospheric sea-mist boost as the colossal tsunami nears & crashes ashore (t = 5..17.5s)
    const surgeMist =
      t > 4.5 && t < 18.5
        ? Math.sin(clamp01((t - 4.5) / 14.0) * Math.PI) * 0.0028
        : 0.0;
    state.localFogBoost = surgeMist;

    // 2. Tsunami wave profile across 4 phases (0 - 24s)
    if (t < 4.0) {
      // Phase 1: Dramatic shoreline drawback & offshore swell build
      const p = t / 4.0;
      const draw = smooth01(p);
      tsunami.set(
        {
          active: true,
          front: THREE.MathUtils.lerp(-220, -172, p),
          height: THREE.MathUtils.lerp(0.5, 19.5, smooth01(Math.max(0, (p - 0.25) / 0.75))),
          flood: 0.0,
          seaOffset: THREE.MathUtils.lerp(0.0, -4.2, draw),
          curl: 6.4,
          floodMix: 0.0,
          recedeFlow: 0.0,
        },
        dt
      );
    } else if (t < 11.0) {
      // Phase 2: 23.8m curling plunging wave charges rapidly from open sea to SE beach
      const p = (t - 4.0) / 7.0;
      const easeRun = Math.pow(p, 0.94);
      tsunami.set(
        {
          active: true,
          front: THREE.MathUtils.lerp(-172, -47, easeRun),
          height: THREE.MathUtils.lerp(19.5, 23.8, smooth01(p * 1.3)),
          flood: THREE.MathUtils.lerp(2.0, 10.8, smooth01(p)),
          seaOffset: THREE.MathUtils.lerp(-4.2, -3.4, p),
          curl: 6.8,
          floodMix: THREE.MathUtils.lerp(0.0, 0.25, p),
          recedeFlow: 0.0,
        },
        dt
      );
    } else if (t < 18.0) {
      // Phase 3: Slams Coastal Lodge (s=-36) & Watchtower (s=-21), sweeps across island
      const p = (t - 11.0) / 7.0;
      const peakDecay = 1.0 - smooth01(Math.max(0, (p - 0.32) / 0.68)) * 0.48;
      // Undertow starts pulling loose coastal assets seaward during late Phase 3 (15.5s+)
      const earlyRecede = p > 0.62 ? smooth01((p - 0.62) / 0.38) * 5.5 : 0.0;
      tsunami.set(
        {
          active: true,
          front: THREE.MathUtils.lerp(-47, 108, p),
          height: 24.0 * peakDecay,
          flood: THREE.MathUtils.lerp(11.2, 6.4, smooth01(p)),
          seaOffset: THREE.MathUtils.lerp(-3.4, -0.8, smooth01(p)),
          curl: 6.8 * peakDecay,
          floodMix: THREE.MathUtils.lerp(0.3, 0.95, smooth01(p * 1.5)),
          recedeFlow: earlyRecede,
        },
        dt
      );
    } else {
      // Phase 4: Surge exits & receding undertow sweeps ~30% of loose trees & building debris visibly offshore
      const p = clamp01((t - 18.0) / 6.5);
      const drain = smooth01(p);
      tsunami.set(
        {
          active: p < 0.96,
          front: THREE.MathUtils.lerp(108, 225, p),
          height: THREE.MathUtils.lerp(12.4, 0.0, drain),
          flood: THREE.MathUtils.lerp(6.4, 0.0, drain),
          seaOffset: THREE.MathUtils.lerp(-0.8, 0.0, drain),
          curl: THREE.MathUtils.lerp(3.2, 0.0, drain),
          floodMix: THREE.MathUtils.lerp(0.95, 0.0, drain),
          recedeFlow: (1.0 - p * 0.75) * 8.5,
        },
        dt
      );
    }

    // Post-wave wet sand darkening & specular sheen as tsunami washes ashore and recedes
    const wetAmount =
      t < 12.0
        ? 0.0
        : t < 17.5
          ? smooth01((t - 12.0) / 5.5)
          : THREE.MathUtils.lerp(1.0, 0.88, smooth01((t - 17.5) / 11.5));
    islandSystem.setPostWaveWetness(wetAmount);

    tsunami.applyUniforms();
  }

  function evaluateAutoCamera(t, dt, elapsedTime) {
    let baseShake = 0;
    let hardCutNow = false;

    if (t < 4.0) {
      const p = easeInOutCubic(t / 4.0);
      p1PosCurve.getPoint(p, desiredPos);
      p1LookCurve.getPoint(p, desiredLook);
      // Subtle seismic tremor as ocean recedes
      baseShake = 0.09 + 0.12 * smooth01(t / 4.0);
    } else if (t < 9.2) {
      // Slow glide left watching curling wave build & approach bay
      const p = easeInOutCubic((t - 4.0) / 5.2);
      p2LeftPosCurve.getPoint(p, desiredPos);
      tsunami.crestPoint(-4, crestTarget);
      crestTarget.y = Math.max(5.5, crestTarget.y * 0.58);
      const buildingAim = bayVec(0, 12, 8.5);
      desiredLook.copy(crestTarget).lerp(buildingAim, smooth01((p - 0.35) / 0.65));
      baseShake = 0.14 + 0.16 * p;
    } else if (t < 13.6) {
      // Fast cinematic cut across to right flank as tsunami slams bay, Lodge & Watchtower
      const p = easeInOutCubic((t - 9.2) / 4.4);
      p2RightPosCurve.getPoint(p, desiredPos);
      p2RightLookCurve.getPoint(p, desiredLook);
      if (!state.cutToRightDone) {
        state.cutToRightDone = true;
        hardCutNow = true;
      }
      const impactEnv = Math.exp(-Math.pow((t - 12.3) / 1.8, 2.0));
      baseShake = 0.18 + 0.52 * impactEnv;
    } else if (t < 18.0) {
      // Slow glide behind back of island looking forward across hills, windmills & surging flood
      const p = easeInOutCubic((t - 13.6) / 4.4);
      p3BackPosCurve.getPoint(p, desiredPos);
      p3BackLookCurve.getPoint(p, desiredLook);
      const impactEnv = Math.exp(-Math.pow((t - 12.3) / 2.2, 2.0));
      baseShake = 0.12 + 0.34 * impactEnv;
    } else {
      const p = easeInOutCubic(clamp01((t - 18.0) / 6.5));
      p4PosCurve.getPoint(p, desiredPos);
      p4LookCurve.getPoint(p, desiredLook);

      // Blend final 4.5s cleanly into celebrating survivor close-up after full-map aftermath sweep
      if (t >= 24.5 && students?.getSurvivor) {
        students.triggerSurvivorCelebration();
        const surv = students.getSurvivor();
        const rawCamX = surv.position.x + 0.6 * 4.5;
        const rawCamZ = surv.position.z + 0.8 * 4.5;
        const camGroundY = islandSystem.getExactMeshHeight(rawCamX, rawCamZ);
        const survCamPos = new THREE.Vector3(
          rawCamX,
          Math.max(surv.position.y + 2.25, camGroundY + 1.45),
          rawCamZ
        );
        const survLook = new THREE.Vector3(surv.position.x, surv.position.y + 1.15, surv.position.z);
        const survBlend = easeInOutCubic(clamp01((t - 24.5) / 3.4));
        village?.setSurvivorFocus(surv.position, survBlend);
        desiredPos.lerp(survCamPos, survBlend);
        desiredLook.lerp(survLook, survBlend);
      } else {
        village?.setSurvivorFocus(null, 0);
      }

      baseShake = 0.1 * (1.0 - p);
    }

    // Hard cut snaps immediately; otherwise use smooth exponential damping
    if (hardCutNow) {
      currentPos.copy(desiredPos);
      currentLook.copy(desiredLook);
    } else {
      const blend = 1.0 - Math.exp(-dt * 4.2);
      currentPos.lerp(desiredPos, blend);
      currentLook.lerp(desiredLook, blend);
    }

    // Keep camera safely above rising water surface & terrain
    const groundY = islandSystem.getExactMeshHeight(currentPos.x, currentPos.z);
    const waterY = tsunami.surfaceHeight(currentPos.x, currentPos.z);
    const safeFloor = Math.max(groundY + 1.6, waterY + 2.2, 1.8);
    if (currentPos.y < safeFloor) {
      currentPos.y = THREE.MathUtils.lerp(currentPos.y, safeFloor, 0.35);
    }

    // Apply organic multi-frequency camera shake
    state.impactShake = Math.max(0, state.impactShake - dt * 1.45);
    const totalShake = baseShake + state.impactShake;
    if (totalShake > 0.002) {
      shakeOffset.set(
        (Math.sin(elapsedTime * 29.3) * 0.6 + Math.cos(elapsedTime * 47.1) * 0.4) * totalShake * 0.55,
        (Math.cos(elapsedTime * 33.7) * 0.6 + Math.sin(elapsedTime * 53.9) * 0.4) * totalShake * 0.45,
        (Math.sin(elapsedTime * 24.9) * 0.5 + Math.cos(elapsedTime * 41.3) * 0.5) * totalShake * 0.55
      );
    } else {
      shakeOffset.set(0, 0, 0);
    }

    sceneCtx.camera.position.copy(currentPos).add(shakeOffset);
    sceneCtx.camera.lookAt(
      currentLook.x + shakeOffset.x * 0.35,
      currentLook.y + shakeOffset.y * 0.35,
      currentLook.z + shakeOffset.z * 0.35
    );
  }

  function updateBanners(t) {
    if (!uiCallbacks?.onBanner) return;
    // Banner 1: "Sóng thần đang ập đến" (fades in at 0.5s, fades out at 6.8s)
    if (t >= 0.5 && t < 6.8 && !state.bannerShownWarning) {
      state.bannerShownWarning = true;
      uiCallbacks.onBanner('Sóng thần đang ập đến');
    } else if (t >= 6.8 && t < 18.2 && state.bannerShownWarning) {
      state.bannerShownWarning = false;
      uiCallbacks.onBanner('');
    }

    // Banner 2: "Thảm họa đã qua" (fades in at 18.5s during full-map aftermath sweep, fades out at 24.2s)
    if (t >= 18.5 && t < 24.2 && !state.bannerShownPassed) {
      state.bannerShownPassed = true;
      uiCallbacks.onBanner('Thảm họa đã qua');
    } else if (t >= 24.2 && state.bannerShownPassed) {
      state.bannerShownPassed = false;
      uiCallbacks.onBanner('');
    }
  }

  function update(dt, elapsedTime) {
    if (state.mode === 'idle') {
      state.idleClock += dt;
      evalShowcaseFrame(state.idleClock, shotDesiredPos, shotDesiredLook);
      currentPos.copy(shotDesiredPos);
      currentLook.copy(shotDesiredLook);

      sceneCtx.camera.position.copy(currentPos);
      sceneCtx.camera.lookAt(currentLook);
      audio?.update(elapsedTime, 0, 'idle');
      return;
    }

    if (state.mode === 'playing') {
      state.timeline += dt;
      const t = state.timeline;

      evaluateTsunamiAndWeather(t, dt);
      updateBanners(t);
      evaluateAutoCamera(t, dt, elapsedTime);

      audio?.update(elapsedTime, t, 'playing');

      if (t >= TOTAL_DURATION) {
        state.mode = 'ended';
        tsunami.reset();
        if (uiCallbacks?.onBanner) uiCallbacks.onBanner('');
        if (uiCallbacks?.onModeChange) uiCallbacks.onModeChange('ended');
      }
      return;
    }

    if (state.mode === 'ended') {
      // Gentle post-disaster hover while waiting for user choice ("Xem lại" / "Chế độ tự do")
      state.idleClock += dt;
      sceneCtx.camera.position.set(
        currentPos.x + Math.sin(state.idleClock * 0.22) * 1.8,
        currentPos.y + Math.cos(state.idleClock * 0.18) * 0.6,
        currentPos.z + Math.cos(state.idleClock * 0.22) * 1.8
      );
      sceneCtx.camera.lookAt(currentLook);
      audio?.update(elapsedTime, TOTAL_DURATION, 'ended');
      return;
    }

    if (state.mode === 'free') {
      sceneCtx.controls.update();
      const camPos = sceneCtx.camera.position;
      const groundY = islandSystem.getExactMeshHeight(camPos.x, camPos.z);
      const minSafeY = Math.max(1.5, groundY + 1.2);
      if (camPos.y < minSafeY) camPos.y = minSafeY;
      audio?.update(elapsedTime, TOTAL_DURATION, 'free');
    }
  }

  return {
    state,
    startSequence,
    returnToIdleShowcase,
    enterFreeMode,
    resetAllToPristine,
    triggerImpactShake,
    triggerSlowMo,
    getTimeScale,
    update,
  };
}
