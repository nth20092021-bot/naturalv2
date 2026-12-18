import * as THREE from 'three';

export const WEATHER_PRESETS = {
  Sunny: {
    // Pink Sunrise gradient matching pink_sunrise_1k reference:
    // Zenith: soft periwinkle-lavender blue (#5f7bb3)
    // Mid-sky: rosy pink / pastel mauve (#e39ab9)
    // Base Horizon (synced with FogExp2): warm rosy-peach (#eda89c)
    // Sunrise Horizon Glow: warm cream-gold -> coral peach (#ffd2a6 / #ff9e8a)
    zenithColor: new THREE.Color(0x5b77b3),
    midSkyColor: new THREE.Color(0xd996be),
    horizonColor: new THREE.Color(0xf0a598),
    horizonSunColor: new THREE.Color(0xffbe94),
    sunColor: new THREE.Color(0xffd8ad),
    sunLightColor: new THREE.Color(0xffd5bc),
    // Low early-morning sunrise elevation (~6.3 degrees) matching pink_sunrise reference
    sunDirection: new THREE.Vector3(-0.35, 0.11, -0.930).normalize(),
    sunDiscIntensity: 1.15,
    // Moderated key sunlight intensity so golden beach sand never blows out
    sunLightIntensity: 2.05,
    // Soft lavender-blue sky fill + warm rosy-earth bounce for soft, deep shadows
    hemiSkyColor: new THREE.Color(0xa9b8e0),
    hemiGroundColor: new THREE.Color(0xc49a80),
    hemiIntensity: 0.92,
    envIntensity: 0.60,
    fogDensity: 0.0023,
    // Sculpted sunrise FBM clouds with coral-pink sunlit rims & violet-grey undersides
    cloudCoverage: 0.45,
    cloudSpeed: 0.85,
    cloudLitColor: new THREE.Color(0xff9ca8),
    cloudRimColor: new THREE.Color(0xffcaa0),
    cloudMidColor: new THREE.Color(0xd992b8),
    cloudShadowColor: new THREE.Color(0x66648f),
    // Ocean colors harmonized with pink sunrise reflections
    oceanShallowColor: new THREE.Color(0x2cb5ad),
    oceanMidColor: new THREE.Color(0x1e5c87),
    oceanDeepColor: new THREE.Color(0x1a2f59),
    oceanFoamColor: new THREE.Color(0xfbeae4),
    waveAmplitude: 0.84,
    waveSpeed: 0.95,
    waveChoppy: 0.86,
    crestFoamStrength: 0.28,
    oceanSpecularStrength: 0.78,
  },
  'Storm Incoming': {
    zenithColor: new THREE.Color(0x14202b),
    midSkyColor: new THREE.Color(0x293c4d),
    horizonColor: new THREE.Color(0x556b78),
    horizonSunColor: new THREE.Color(0x6c8290),
    sunColor: new THREE.Color(0xb8ccd9),
    sunLightColor: new THREE.Color(0xb5c9d6),
    sunDirection: new THREE.Vector3(-0.48, 0.22, -0.849).normalize(),
    sunDiscIntensity: 0.35,
    sunLightIntensity: 1.35,
    hemiSkyColor: new THREE.Color(0x7691a3),
    hemiGroundColor: new THREE.Color(0x4a5559),
    hemiIntensity: 1.05,
    envIntensity: 0.36,
    fogDensity: 0.0058,
    cloudCoverage: 0.82,
    cloudSpeed: 2.4,
    cloudLitColor: new THREE.Color(0x93a8b8),
    cloudRimColor: new THREE.Color(0xaabeca),
    cloudMidColor: new THREE.Color(0x607485),
    cloudShadowColor: new THREE.Color(0x273642),
    // Ocean parameters coupled to storm
    oceanShallowColor: new THREE.Color(0x296b6b),
    oceanMidColor: new THREE.Color(0x113b52),
    oceanDeepColor: new THREE.Color(0x071a29),
    oceanFoamColor: new THREE.Color(0xd9e7ee),
    waveAmplitude: 2.05,
    waveSpeed: 1.65,
    waveChoppy: 1.28,
    crestFoamStrength: 0.92,
    oceanSpecularStrength: 0.42,
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;

  void main() {
    vWorldDir = position;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uZenithColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uHorizonSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunDiscIntensity;
  uniform float uCloudCoverage;
  uniform float uCloudSpeed;
  uniform vec3 uCloudLitColor;
  uniform vec3 uCloudRimColor;
  uniform vec3 uCloudMidColor;
  uniform vec3 uCloudShadowColor;

  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // 6-octave sculpted FBM for dimensional billowing & streaky sunrise clouds
  float fbmClouds(vec2 p) {
    float sum = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 6; i++) {
      float n = noise2D(p);
      // Slight billow shaping for crisp volumetric cloud lobes
      float billow = mix(n, 1.0 - abs(n * 2.0 - 1.0), 0.28);
      sum += amp * billow;
      p = rot * p * 2.06 + vec2(13.7, 7.3);
      amp *= 0.5;
    }
    return sum;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float elev = clamp(dir.y, 0.0, 1.0);
    vec3 sunDir = normalize(uSunDir);

    // Azimuthal alignment toward the rising sun
    float dirLenXZ = length(dir.xz);
    vec2 flatDir = dirLenXZ > 1e-5 ? (dir.xz / dirLenXZ) : vec2(0.0);
    float sunLenXZ = length(sunDir.xz);
    vec2 flatSun = sunLenXZ > 1e-5 ? (sunDir.xz / sunLenXZ) : vec2(0.0, -1.0);
    float sunAzimuth = clamp(dot(flatDir, flatSun) * 0.5 + 0.5, 0.0, 1.0);
    float sunCos = max(dot(dir, sunDir), 0.0);

    // 1. Pink Sunrise vertical gradient:
    // Anchored strictly to uHorizonColor right at elev == 0 so FogExp2 matches 100%,
    // transitioning through rosy-lavender mid-sky into serene periwinkle-violet zenith (#5b77b3)
    float midMix = smoothstep(0.005, 0.085, elev);
    float zenithMix = smoothstep(0.065, 0.25, elev);

    vec3 skyColor = mix(uHorizonColor, uMidSkyColor, midMix);
    skyColor = mix(skyColor, uZenithColor, zenithMix);

    // Warm cream-gold -> peach-coral sunrise belt near the rising sun (#ffd2a6 -> #ff9e8a)
    // Tapers gently to 0 at elev == 0 so the horizon hairline stays unified with FogExp2
    float horizonAnchor = smoothstep(0.004, 0.038, elev);
    float sunriseBelt = pow(sunAzimuth, 3.2) * (1.0 - smoothstep(0.015, 0.24, elev)) * horizonAnchor;
    vec3 peachCoral = mix(vec3(1.0, 0.60, 0.54), vec3(1.0, 0.83, 0.65), pow(sunCos, 2.2));
    skyColor = mix(skyColor, peachCoral, sunriseBelt * 0.78);

    // 2. Crisp low sunrise solar glow & soft disc (contained radius so blue-lavender upper sky stays rich)
    float mieWide = pow(sunCos, 12.0) * 0.16;
    float mieTight = pow(sunCos, 55.0) * 0.34;
    float sunDisc = smoothstep(0.9990, 0.99975, sunCos) * 0.85;
    skyColor += uSunColor * (mieWide + mieTight + sunDisc) * uSunDiscIntensity * horizonAnchor;

    // 3. Dimensional FBM Sunrise Clouds with glowing coral-pink rims & violet-grey undersides
    if (dir.y > 0.008) {
      vec2 skyUV = dir.xz / (dir.y + 0.14);
      vec2 wind = vec2(0.016, 0.008) * uTime * uCloudSpeed;

      vec2 bandUV = vec2(skyUV.x * 0.76, skyUV.y * 1.22);
      float macroForm = fbmClouds(bandUV * 0.88 + wind);
      float wispyStreak = fbmClouds(bandUV * vec2(1.55, 2.85) - wind * 0.55 + vec2(5.4, 8.7));
      float cloudField = macroForm * 0.66 + wispyStreak * 0.40;

      float threshold = mix(0.66, 0.31, uCloudCoverage);
      float softness = mix(0.17, 0.25, uCloudCoverage);
      float rawDensity = smoothstep(threshold, threshold + softness, cloudField);
      float cloudDensity = pow(rawDensity, 0.78);

      // Directional self-shadowing offset toward sun for crisp 3D cloud relief
      vec2 sunStep = flatSun * 0.18;
      float occluder = fbmClouds((bandUV + sunStep) * 0.88 + wind);
      float slopeLight = clamp(0.46 + (macroForm - occluder) * 3.8, 0.0, 1.0);

      // Rim transmittance: cloud edges facing the low sun glow coral-orange & peach!
      float edgeMask = smoothstep(0.03, 0.36, cloudDensity) * (1.0 - smoothstep(0.42, 0.90, cloudDensity));
      float sunFacing = 0.22 + 0.78 * pow(sunCos, 1.6);

      vec3 cloudCol = mix(uCloudShadowColor, uCloudMidColor, smoothstep(0.16, 0.58, slopeLight));
      cloudCol = mix(cloudCol, uCloudLitColor, smoothstep(0.50, 0.92, slopeLight) * (0.40 + 0.60 * sunFacing));
      cloudCol += uCloudRimColor * edgeMask * sunFacing * (0.62 + 0.42 * uSunDiscIntensity);

      float cloudHorizonMask = smoothstep(0.012, 0.085, elev);
      float cloudAlpha = clamp(cloudDensity * cloudHorizonMask * mix(0.80, 0.93, uCloudCoverage), 0.0, 0.94);

      skyColor = mix(skyColor, cloudCol, cloudAlpha);
    }

    if (dir.y < 0.0) {
      skyColor = uHorizonColor;
    }

    skyColor = clamp(skyColor, vec3(0.0), vec3(12.0));
    gl_FragColor = vec4(skyColor, 1.0);
  }
`;

export function createSkySystem(scene) {
  const s = WEATHER_PRESETS.Sunny;
  const uniforms = {
    uTime: { value: 0 },
    uZenithColor: { value: s.zenithColor.clone() },
    uMidSkyColor: { value: s.midSkyColor.clone() },
    uHorizonColor: { value: s.horizonColor.clone() },
    uHorizonSunColor: { value: s.horizonSunColor.clone() },
    uSunDir: { value: s.sunDirection.clone() },
    uSunColor: { value: s.sunColor.clone() },
    uSunDiscIntensity: { value: s.sunDiscIntensity },
    uCloudCoverage: { value: s.cloudCoverage },
    uCloudSpeed: { value: s.cloudSpeed },
    uCloudLitColor: { value: s.cloudLitColor.clone() },
    uCloudRimColor: { value: s.cloudRimColor.clone() },
    uCloudMidColor: { value: s.cloudMidColor.clone() },
    uCloudShadowColor: { value: s.cloudShadowColor.clone() },
  };

  const skyGeo = new THREE.SphereGeometry(1400, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // Interpolated weather state (0 = Sunny, 1 = Storm Incoming)
  const state = {
    currentMix: 0.0,
    targetMix: 0.0,
    presetName: 'Sunny',
  };

  const current = {
    horizonColor: s.horizonColor.clone(),
    horizonSunColor: s.horizonSunColor.clone(),
    zenithColor: s.zenithColor.clone(),
    midSkyColor: s.midSkyColor.clone(),
    sunDir: s.sunDirection.clone(),
    sunColor: s.sunColor.clone(),
    sunLightColor: s.sunLightColor.clone(),
    oceanShallowColor: s.oceanShallowColor.clone(),
    oceanMidColor: s.oceanMidColor.clone(),
    oceanDeepColor: s.oceanDeepColor.clone(),
    oceanFoamColor: s.oceanFoamColor.clone(),
    waveAmplitude: s.waveAmplitude,
    waveSpeed: s.waveSpeed,
    waveChoppy: s.waveChoppy,
    crestFoamStrength: s.crestFoamStrength,
    oceanSpecularStrength: s.oceanSpecularStrength,
    fogDensity: s.fogDensity,
  };

  function applyMix(mixVal, sceneCtx, oceanSystem) {
    const a = WEATHER_PRESETS.Sunny;
    const b = WEATHER_PRESETS['Storm Incoming'];
    const t = THREE.MathUtils.clamp(mixVal, 0, 1);

    current.zenithColor.copy(a.zenithColor).lerp(b.zenithColor, t);
    current.midSkyColor.copy(a.midSkyColor).lerp(b.midSkyColor, t);
    current.horizonColor.copy(a.horizonColor).lerp(b.horizonColor, t);
    current.horizonSunColor.copy(a.horizonSunColor).lerp(b.horizonSunColor, t);
    current.sunDir.copy(a.sunDirection).lerp(b.sunDirection, t).normalize();
    current.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
    current.sunLightColor.copy(a.sunLightColor).lerp(b.sunLightColor, t);

    uniforms.uZenithColor.value.copy(current.zenithColor);
    uniforms.uMidSkyColor.value.copy(current.midSkyColor);
    uniforms.uHorizonColor.value.copy(current.horizonColor);
    uniforms.uHorizonSunColor.value.copy(current.horizonSunColor);
    uniforms.uSunDir.value.copy(current.sunDir);
    uniforms.uSunColor.value.copy(current.sunColor);
    uniforms.uSunDiscIntensity.value = THREE.MathUtils.lerp(a.sunDiscIntensity, b.sunDiscIntensity, t);
    uniforms.uCloudCoverage.value = THREE.MathUtils.lerp(a.cloudCoverage, b.cloudCoverage, t);
    uniforms.uCloudSpeed.value = THREE.MathUtils.lerp(a.cloudSpeed, b.cloudSpeed, t);
    uniforms.uCloudLitColor.value.copy(a.cloudLitColor).lerp(b.cloudLitColor, t);
    uniforms.uCloudRimColor.value.copy(a.cloudRimColor).lerp(b.cloudRimColor, t);
    uniforms.uCloudMidColor.value.copy(a.cloudMidColor).lerp(b.cloudMidColor, t);
    uniforms.uCloudShadowColor.value.copy(a.cloudShadowColor).lerp(b.cloudShadowColor, t);

    // Sync FogExp2 color & density strictly to Sky Dome horizon
    current.fogDensity = THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, t);
    sceneCtx.fog.color.copy(current.horizonColor);
    sceneCtx.fog.density = current.fogDensity;

    // Sync DirectionalLight & HemisphereLight & HDRI environmentIntensity
    sceneCtx.sunLight.color.copy(current.sunLightColor);
    sceneCtx.sunLight.intensity = THREE.MathUtils.lerp(a.sunLightIntensity, b.sunLightIntensity, t);
    sceneCtx.sunLight.position.copy(current.sunDir).multiplyScalar(155);

    sceneCtx.hemiLight.color.copy(a.hemiSkyColor).lerp(b.hemiSkyColor, t);
    sceneCtx.hemiLight.groundColor.copy(a.hemiGroundColor).lerp(b.hemiGroundColor, t);
    sceneCtx.hemiLight.intensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, t);

    sceneCtx.scene.environmentIntensity = THREE.MathUtils.lerp(a.envIntensity, b.envIntensity, t);

    // Sync coupled ocean parameters
    current.oceanShallowColor.copy(a.oceanShallowColor).lerp(b.oceanShallowColor, t);
    current.oceanMidColor.copy(a.oceanMidColor).lerp(b.oceanMidColor, t);
    current.oceanDeepColor.copy(a.oceanDeepColor).lerp(b.oceanDeepColor, t);
    current.oceanFoamColor.copy(a.oceanFoamColor).lerp(b.oceanFoamColor, t);
    current.waveAmplitude = THREE.MathUtils.lerp(a.waveAmplitude, b.waveAmplitude, t);
    current.waveSpeed = THREE.MathUtils.lerp(a.waveSpeed, b.waveSpeed, t);
    current.waveChoppy = THREE.MathUtils.lerp(a.waveChoppy, b.waveChoppy, t);
    current.crestFoamStrength = THREE.MathUtils.lerp(a.crestFoamStrength, b.crestFoamStrength, t);
    current.oceanSpecularStrength = THREE.MathUtils.lerp(
      a.oceanSpecularStrength,
      b.oceanSpecularStrength,
      t
    );

    if (oceanSystem) {
      oceanSystem.syncWeather(current);
    }
  }

  function setWeather(presetName, immediate = false, sceneCtx = null, oceanSystem = null) {
    state.presetName = presetName === 'Storm Incoming' ? 'Storm Incoming' : 'Sunny';
    state.targetMix = state.presetName === 'Storm Incoming' ? 1.0 : 0.0;
    if (immediate) {
      state.currentMix = state.targetMix;
      if (sceneCtx) {
        applyMix(state.currentMix, sceneCtx, oceanSystem);
      }
    }
  }

  function update(elapsedTime, deltaTime, camera, sceneCtx, oceanSystem) {
    uniforms.uTime.value = elapsedTime;
    skyMesh.position.copy(camera.position);

    const diff = state.targetMix - state.currentMix;
    if (Math.abs(diff) > 0.0005) {
      const lerpSpeed = 1.0 - Math.exp(-deltaTime * 2.6);
      state.currentMix += diff * lerpSpeed;
    } else {
      state.currentMix = state.targetMix;
    }

    applyMix(state.currentMix, sceneCtx, oceanSystem);
  }

  return {
    skyMesh,
    uniforms,
    state,
    current,
    setWeather,
    applyMix,
    update,
  };
}
