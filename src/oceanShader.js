import * as THREE from 'three';

// Shared tsunami profile constants (must match src/tsunami.js)
export const TSU_WF = 13.5; // scooping hollow barrel + curling lip parameter span (m)
export const TSU_WB = 42.0; // crest -> flood bore decay length (m)
export const TSU_U_MIN = -58.0; // high-res strip coverage in wave-relative coordinate u
export const TSU_U_MAX = 22.0;
export const TSU_V_MAX = 318.0;

const TSUNAMI_GLSL = /* glsl */ `
  uniform float uTsuActive;
  uniform vec2 uTsuDir;
  uniform float uTsuFront;
  uniform float uTsuHeight;
  uniform float uTsuFlood;
  uniform float uTsuSeaOffset;
  uniform float uTsuCurl;

  const float TSU_WF = ${TSU_WF.toFixed(1)};
  const float TSU_WB = ${TSU_WB.toFixed(1)};

  // 4-octave lateral FBM wave undulation so the tsunami crest rolls & peaks organically (never flat horizontal)
  float tsuCrestFbm(float v, float t) {
    return 0.48 * sin(v * 0.031 + t * 0.35 + sin(v * 0.014) * 1.6)
         + 0.26 * sin(v * 0.073 - t * 0.48 + 1.9)
         + 0.16 * sin(v * 0.148 + t * 0.62 + 3.7)
         + 0.10 * sin(v * 0.285 - t * 0.82 + 0.8);
  }

  float tsuFrontWarp(float v, float t) {
    return 6.2 * sin(v * 0.019 + 1.1)
         + 3.6 * sin(v * 0.051 - t * 0.22 + 0.4)
         + 1.8 * sin(v * 0.112 + 2.3);
  }

  // Parametric plunging / curling wave cross-section:
  // Scoops inward into a concave hollow tube at mid-height, then pitches & overhangs forward at the upper lip
  void tsunamiEval(
    vec2 xz,
    float timeVal,
    out float h,
    out float dS,
    out float u,
    out float v,
    out float hLocal,
    out float thinness
  ) {
    vec2 perp = vec2(-uTsuDir.y, uTsuDir.x);
    float s = dot(xz, uTsuDir);
    v = dot(xz, perp);
    if (uTsuActive < 0.5) {
      h = uTsuSeaOffset;
      dS = 0.0;
      u = 1000.0;
      hLocal = 0.0;
      thinness = 0.0;
      return;
    }

    float fOff = tsuFrontWarp(v, timeVal);
    float undulate = tsuCrestFbm(v, timeVal);
    float hMul = clamp(0.86 + 0.22 * undulate, 0.60, 1.16)
      * (1.0 - smoothstep(220.0, 316.0, abs(v)));

    u = s - (uTsuFront + fOff);
    float H = uTsuHeight * hMul;
    hLocal = H;

    // Smooth concave lead-in toe + steep S-curve barrel rise
    float p = clamp(-u / TSU_WF, 0.0, 1.0);
    float rise = pow(p * p * (3.0 - 2.0 * p), 1.28);

    // Back-slope decay from peak crest H down to sustained flood bore uTsuFlood
    float t2 = clamp((-u - TSU_WF) / TSU_WB, 0.0, 1.0);
    float s2 = t2 * t2 * (3.0 - 2.0 * t2);
    float back = mix(H, uTsuFlood, s2);
    h = mix(uTsuSeaOffset, back, rise);

    // Parametric horizontal displacement along uTsuDir:
    // Negative scoop in lower belly (-2.5m) + positive forward pitch at upper lip (+6.8m) -> true hollow C-barrel!
    float curlAmp = clamp(H / 21.0, 0.0, 1.25) * (0.85 + 0.25 * undulate);
    float concaveScoop = -2.5 * sin(p * 3.14159265) * (1.0 - p);
    float lipThrow = uTsuCurl * exp(-pow((u + TSU_WF * 0.76) / 3.45, 2.0));
    dS = curlAmp * (concaveScoop + lipThrow);

    // Thinness metric (high in the upper translucent pitching crest, zero in deep lower water)
    thinness = smoothstep(0.48, 0.94, p) * (1.0 - smoothstep(0.0, 11.0, -u - TSU_WF));
  }
`;

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveAmplitude;
  uniform float uWaveSpeed;
  uniform float uWaveChoppy;
  uniform sampler2D uTerrainMap;
  uniform float uTerrainHalfSize;

  ${TSUNAMI_GLSL}

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vTerrainY;
  varying float vRadialDist;
  varying float vBaseU;
  varying float vBaseV;
  varying float vTsuFoam;
  varying float vTsuLip;
  varying float vTsuBehind;
  varying float vTsuThinness;
  varying float vTsuWallMask;

  float sampleTerrainHeight(vec2 xz) {
    vec2 uv = (xz + uTerrainHalfSize) / (2.0 * uTerrainHalfSize);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return -18.0;
    }
    return texture2D(uTerrainMap, uv).r;
  }

  vec3 gerstnerWave(
    vec2 posXZ, vec2 dir, float steepness, float wavelength, float amplitude, float speedMul,
    inout vec3 tangent, inout vec3 binormal, inout float jacobianCrest
  ) {
    float k = 6.28318530718 / wavelength;
    float c = sqrt(9.81 / k) * speedMul;
    vec2 d = normalize(dir);
    float f = k * (dot(d, posXZ) - c * uTime * uWaveSpeed);
    float a = amplitude;
    float q = clamp(steepness * uWaveChoppy, 0.0, 0.85);
    float cosF = cos(f);
    float sinF = sin(f);
    float wa = k * a;
    tangent += vec3(-d.x * d.x * q * wa * sinF, d.x * wa * cosF, -d.x * d.y * q * wa * sinF);
    binormal += vec3(-d.x * d.y * q * wa * sinF, d.y * wa * cosF, -d.y * d.y * q * wa * sinF);
    jacobianCrest += sinF * (0.5 + 0.5 * q);
    return vec3(d.x * (q * a * cosF), a * sinF, d.y * (q * a * cosF));
  }

  void main() {
    vec3 basePos = (modelMatrix * vec4(position, 1.0)).xyz;
    float terrainY = sampleTerrainHeight(basePos.xz);
    vTerrainY = terrainY;

    float radialDist = length(basePos.xz);
    vRadialDist = radialDist;

    // --- Parametric Curling Tsunami Profile & 2D Partial-Derivative Surface Normal ---
    float tH, tS, tU, tV, tHL, tThin;
    tsunamiEval(basePos.xz, uTime, tH, tS, tU, tV, tHL, tThin);
    vBaseU = tU;
    vBaseV = tV;
    vTsuThinness = tThin;

    vec3 tsuNormal = vec3(0.0, 1.0, 0.0);
    vTsuFoam = 0.0;
    vTsuLip = 0.0;
    vTsuBehind = 0.0;
    vTsuWallMask = 0.0;

    if (uTsuActive > 0.5) {
      vec2 perp = vec2(-uTsuDir.y, uTsuDir.x);
      float eps = 0.45;
      float hA, sA, uA, vA, lA, thA;
      float hB, sB, uB, vB, lB, thB;
      float hC, sC, uC, vC, lC, thC;
      float hD, sD, uD, vD, lD, thD;

      tsunamiEval(basePos.xz - uTsuDir * eps, uTime, hA, sA, uA, vA, lA, thA);
      tsunamiEval(basePos.xz + uTsuDir * eps, uTime, hB, sB, uB, vB, lB, thB);
      tsunamiEval(basePos.xz - perp * eps, uTime, hC, sC, uC, vC, lC, thC);
      tsunamiEval(basePos.xz + perp * eps, uTime, hD, sD, uD, vD, lD, thD);

      // True 3D parametric tangent vectors along uTsuDir and lateral perp
      float ds_du = 1.0 + (sB - sA) / (2.0 * eps);
      float dh_du = (hB - hA) / (2.0 * eps);
      vec3 tangS = vec3(uTsuDir.x * ds_du, dh_du, uTsuDir.y * ds_du);

      float ds_dv = (sD - sC) / (2.0 * eps);
      float dh_dv = (hD - hC) / (2.0 * eps);
      vec3 tangV = vec3(perp.x + uTsuDir.x * ds_dv, dh_dv, perp.y + uTsuDir.y * ds_dv);

      // Right-handed cross product: perp x dir = (0, +1, 0)
      tsuNormal = normalize(cross(tangV, tangS));

      float heightFactor = clamp(tHL / 7.0, 0.0, 1.0);
      // Curling plunging lip zone (concentrated right around the pitching upper lip)
      float lip = exp(-pow((tU + TSU_WF * 0.82) / 2.2, 2.0));
      // Churning toe turbulence at base of barrel
      float toeBoil = exp(-pow((tU + 1.2) / 2.6, 2.0));
      float barrelFace = (1.0 - smoothstep(-TSU_WF * 0.95, 0.5, tU)) * smoothstep(-TSU_WF - 4.0, -TSU_WF * 0.5, tU);
      float behind = -tU - TSU_WF * 0.92;
      float bore = behind > 0.0 ? exp(-behind / 9.0) : 0.0;

      vTsuLip = lip * heightFactor;
      vTsuFoam = clamp(lip * 0.95 + toeBoil * 0.65 + bore * 0.36, 0.0, 1.0) * heightFactor;
      vTsuBehind = clamp(-tU / 14.0, 0.0, 1.0);
      vTsuWallMask = clamp(barrelFace + lip + toeBoil * 0.5, 0.0, 1.0) * heightFactor;
    }

    // --- Regular Gerstner swells (damped cleanly on the hollow barrel face) ---
    float shoreDamping = smoothstep(-0.15, 4.8, -terrainY);
    shoreDamping = mix(0.06, 1.0, shoreDamping);
    float farDamping = 1.0 - smoothstep(220.0, 294.0, radialDist);
    float ampScale = uWaveAmplitude * shoreDamping * farDamping * mix(1.0, 0.18, vTsuWallMask);

    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);
    float crestAccum = 0.0;

    vec3 disp = vec3(0.0);
    disp += gerstnerWave(basePos.xz, vec2(0.82, 0.57), 0.14, 38.0, 0.22 * ampScale, 0.96, tangent, binormal, crestAccum);
    disp += gerstnerWave(basePos.xz, vec2(0.42, -0.91), 0.13, 24.0, 0.14 * ampScale, 1.04, tangent, binormal, crestAccum);
    disp += gerstnerWave(basePos.xz, vec2(0.95, -0.31), 0.12, 14.0, 0.08 * ampScale, 1.12, tangent, binormal, crestAccum);
    disp += gerstnerWave(basePos.xz, vec2(0.58, 0.81), 0.10, 7.2, 0.045 * ampScale, 1.20, tangent, binormal, crestAccum);

    vec3 worldPos = basePos + disp + vec3(uTsuDir.x * tS, tH, uTsuDir.y * tS);
    vWorldPos = worldPos;

    vec3 rawGN = cross(binormal, tangent);
    vec3 gN = length(rawGN) > 1e-5 ? normalize(rawGN) : vec3(0.0, 1.0, 0.0);
    vec3 rawN = tsuNormal + vec3(gN.x, gN.y - 1.0, gN.z) * (1.0 - vTsuWallMask * 0.75);
    vNormal = length(rawN) > 1e-5 ? normalize(rawN) : vec3(0.0, 1.0, 0.0);
    vCrest = clamp(crestAccum * 0.28 * farDamping, -1.0, 1.5);

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveSpeed;
  uniform vec3 uShallowColor;
  uniform vec3 uMidColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizonColor;
  uniform vec3 uSkyHorizonSunColor;
  uniform vec3 uSkyMidColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uCrestFoamStrength;
  uniform float uSpecularStrength;
  uniform sampler2D uTerrainMap;
  uniform float uTerrainHalfSize;
  uniform float uTsuActive;
  uniform vec2 uTsuDir;
  uniform float uTsuFloodMix;
  uniform vec3 uTsuMurkColor;
  uniform vec3 uTsuMudColor;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vTerrainY;
  varying float vRadialDist;
  varying float vBaseU;
  varying float vBaseV;
  varying float vTsuFoam;
  varying float vTsuLip;
  varying float vTsuBehind;
  varying float vTsuThinness;
  varying float vTsuWallMask;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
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

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.05 + vec2(9.2, 5.7);
      a *= 0.5;
    }
    return v;
  }

  // True 3D lattice value noise & 3D FBM — completely immune to UV/vertical stretching on overhanging wave faces!
  float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0, 0, 0));
    float n100 = hash31(i + vec3(1, 0, 0));
    float n010 = hash31(i + vec3(0, 1, 0));
    float n110 = hash31(i + vec3(1, 1, 0));
    float n001 = hash31(i + vec3(0, 0, 1));
    float n101 = hash31(i + vec3(1, 0, 1));
    float n011 = hash31(i + vec3(0, 1, 1));
    float n111 = hash31(i + vec3(1, 1, 1));

    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);

    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);

    return mix(nxy0, nxy1, u.z);
  }

  float fbm3D(vec3 p) {
    float sum = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      sum += amp * noise3D(p);
      // 3D axis mix rotation prevents grid alignment
      p = vec3(
        p.x * 1.62 + p.y * 0.94 - p.z * 0.78,
        -p.x * 0.88 + p.y * 1.54 + p.z * 0.96,
        p.x * 0.82 - p.y * 0.92 + p.z * 1.60
      ) + vec3(7.3, 11.9, 5.1);
      amp *= 0.5;
    }
    return sum;
  }

  vec3 safeNormalize(vec3 v) {
    float len = length(v);
    return len > 1e-5 ? (v / len) : vec3(0.0, 1.0, 0.0);
  }

  vec2 safeNormalize2(vec2 v) {
    float len = length(v);
    return len > 1e-5 ? (v / len) : vec2(0.0);
  }

  // True 3D world-space normal perturbation (smooth even calm sea, turbulent tsunami face)
  vec3 perturbWaterNormal3D(vec3 worldPos, vec3 baseN, float distToCam) {
    float fade = 1.0 - smoothstep(24.0, 125.0, distToCam);
    if (fade <= 0.001) return baseN;

    float t = uTime * uWaveSpeed;
    // Advect 3D turbulence along wave travel & upward curl
    vec3 flow3 = vec3(uTsuDir.x * 1.6, 0.85, uTsuDir.y * 1.6) * (t * mix(0.24, 1.45, vTsuWallMask));
    vec3 q = worldPos * mix(0.38, 0.34, vTsuWallMask) - flow3;

    float eps = 0.22;
    float f0 = fbm3D(q);
    vec3 grad = vec3(
      fbm3D(q + vec3(eps, 0.0, 0.0)) - f0,
      fbm3D(q + vec3(0.0, eps, 0.0)) - f0,
      fbm3D(q + vec3(0.0, 0.0, eps)) - f0
    ) / eps;

    // Project 3D gradient onto surface tangent plane
    vec3 surfGrad = grad - baseN * dot(grad, baseN);
    float strength = mix(0.07, 0.28, vTsuWallMask) * fade;
    return safeNormalize(baseN - surfGrad * strength);
  }

  float sampleTerrainExact(vec2 xz) {
    vec2 uv = (xz + uTerrainHalfSize) / (2.0 * uTerrainHalfSize);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return -18.0;
    }
    return texture2D(uTerrainMap, uv).r;
  }

  void main() {
    // Seamless 1.8m overlap partition between 3m ocean grid and 0.45m curling tsunami strip
    #ifdef TSUNAMI_STRIP
      if (vBaseU <= ${(TSU_U_MIN - 1.5).toFixed(1)} || vBaseU >= ${(TSU_U_MAX + 1.5).toFixed(1)}) discard;
    #else
      if (uTsuActive > 0.5 && vBaseU > ${(TSU_U_MIN + 1.0).toFixed(1)} && vBaseU < ${(TSU_U_MAX - 1.0).toFixed(1)} && abs(vBaseV) < ${(TSU_V_MAX - 3.0).toFixed(1)}) discard;
    #endif

    vec3 viewVec = cameraPosition - vWorldPos;
    float distToCam = length(viewVec);
    vec3 V = viewVec / max(distToCam, 0.0001);

    float terrainY = sampleTerrainExact(vWorldPos.xz);
    float waterDepth = vWorldPos.y - terrainY;
    if (waterDepth <= 0.002) {
      discard;
    }
    float clampedDepth = max(waterDepth, 0.0);

    vec3 baseN = safeNormalize(vNormal);
    vec3 N = perturbWaterNormal3D(vWorldPos, baseN, distToCam);

    // 1. Depth & offshore color absorption
    float shallowToMid = 1.0 - exp(-clampedDepth * 0.58);
    float midToDeep = 1.0 - exp(-max(clampedDepth - 1.6, 0.0) * 0.20);
    float offshoreFactor = smoothstep(55.0, 210.0, vRadialDist);
    vec3 baseWater = mix(uShallowColor, uMidColor, shallowToMid);
    baseWater = mix(baseWater, uDeepColor, clamp(midToDeep * 0.82 + offshoreFactor * 0.35, 0.0, 1.0));

    vec3 sunDir = safeNormalize(uSunDir);
    float backLit = pow(clamp(dot(V, -sunDir), 0.0, 1.0), 2.8);
    float crestLift = clamp(vCrest * 0.6 + 0.35, 0.0, 1.0);
    baseWater += uShallowColor * (0.26 * backLit * crestLift + 0.07 * max(dot(N, sunDir), 0.0));

    // Tsunami realistic water body:
    // - Dense abyssal blue-black lower belly (#041622)
    // - Luminous turquoise-emerald subsurface scattering through the thin upper curling crest!
    float floodLand = 0.0;
    if (uTsuActive > 0.5 || uTsuFloodMix > 0.001) {
      vec3 abyssalBelly = vec3(0.016, 0.082, 0.135);
      float bellyDark = clamp(vTsuWallMask * (1.0 - vTsuThinness * 0.65) + vTsuBehind * 0.45, 0.0, 1.0) * uTsuActive;
      baseWater = mix(baseWater, mix(abyssalBelly, uTsuMurkColor, 0.35), bellyDark * 0.82);

      // Emerald-turquoise Subsurface Scattering (SSS) glowing inside the thin pitching upper wave crest
      vec3 emeraldSSS = vec3(0.11, 0.68, 0.64);
      float sssView = 0.45 + 0.55 * pow(max(1.0 - abs(dot(N, V)), 0.0), 1.6) + 0.5 * backLit;
      baseWater += emeraldSSS * vTsuThinness * sssView * 0.62 * uTsuActive;

      floodLand = smoothstep(-1.2, 0.6, terrainY) * uTsuFloodMix;
      baseWater = mix(baseWater, uTsuMudColor, floodLand * 0.58);
    }

    // 2. Fresnel sky reflection (strongly attenuated inside the concave tsunami barrel so dark deep water & emerald SSS dominate!)
    float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 0.0), 4.6);
    float shallowClarity = smoothstep(0.0, 2.2, clampedDepth);
    fresnel *= mix(0.42, 0.72, shallowClarity) * mix(1.0, 0.18, vTsuWallMask * uTsuActive);

    vec3 R = reflect(-V, N);
    float reflElev = clamp(R.y, 0.0, 1.0);
    vec3 skyRefl = mix(uSkyHorizonColor, uSkyMidColor, smoothstep(0.0, 0.22, reflElev));
    skyRefl = mix(skyRefl, uSkyZenithColor, smoothstep(0.18, 0.65, reflElev));
    vec2 reflXZ = safeNormalize2(R.xz);
    vec2 sunXZ = safeNormalize2(sunDir.xz);
    float reflSunAlign = pow(max(dot(reflXZ, sunXZ), 0.0), 2.4);
    float lowAngleRefl = 1.0 - smoothstep(0.0, 0.42, reflElev);
    skyRefl = mix(skyRefl, uSkyHorizonSunColor, reflSunAlign * lowAngleRefl * 0.72);

    vec3 waterColor = mix(baseWater, skyRefl, fresnel * (1.0 - floodLand * 0.4));

    // 3. Softened specular highlight
    vec3 halfVec = sunDir + V;
    vec3 H = length(halfVec) > 1e-5 ? normalize(halfVec) : N;
    float NdotH = max(dot(N, H), 0.0);
    float specCore = pow(NdotH, 240.0) * 0.92;
    float specSheen = pow(NdotH, 28.0) * 0.12;
    vec3 specTint = mix(uSunColor, uSkyHorizonSunColor, 0.45);
    vec3 rawSpec = specTint * (specCore + specSheen) * uSpecularStrength;
    vec3 specular = rawSpec / (1.0 + rawSpec * 0.55);
    waterColor += specular * smoothstep(0.08, 0.6, clampedDepth);

    // 4. Patchy, organic 3D world-space whitewater foam (ZERO vertical UV stripes!)
    float t = uTime * uWaveSpeed;
    vec3 pFoam3 = vWorldPos - vec3(uTsuDir.x, 0.42, uTsuDir.y) * (t * 2.2);
    float f3Large = fbm3D(pFoam3 * 0.18);
    float f3Detail = fbm3D(pFoam3 * 0.62 + vec3(14.2, 5.8, 9.1));
    float f3Fine = noise3D(pFoam3 * 1.85);
    float foamClump3D = clamp(f3Large * 0.52 + f3Detail * 0.34 + f3Fine * 0.24, 0.0, 1.0);

    // Regular gentle shoreline surf foam
    float nLarge2 = fbm2(vWorldPos.xz * 0.52 + vec2(t * 0.12, -t * 0.09));
    float nMid2 = fbm2(vWorldPos.xz * 1.75 - vec2(t * 0.19, t * 0.15));
    float bubbleLace = clamp(nLarge2 * 0.52 + nMid2 * 0.58, 0.0, 1.0);

    float shoreEnvelope = 1.0 - smoothstep(0.15, 2.6, clampedDepth);
    float leadingFade = smoothstep(0.01, 0.16, clampedDepth);
    float contactFroth = (1.0 - smoothstep(0.06, 0.52 + nLarge2 * 0.35, clampedDepth)) * leadingFade;
    float waveTrain1 = sin(clampedDepth * 7.5 - t * 2.4 + nLarge2 * 4.8);
    float waveTrain2 = sin(clampedDepth * 13.5 - t * 3.1 - nMid2 * 3.2);
    float surfLines = (smoothstep(0.42, 0.96, waveTrain1) * 0.72 + smoothstep(0.55, 0.98, waveTrain2) * 0.38)
      * shoreEnvelope * smoothstep(0.10, 0.35, clampedDepth);
    float shoreFoam = smoothstep(0.28, 0.78, (contactFroth * 0.78 + surfLines * 0.75) * (0.35 + 0.95 * bubbleLace)) * 0.84;
    // Suppress 2D shoreline surf rings on the steep 3D tsunami barrel face
    shoreFoam *= (1.0 - vTsuWallMask * uTsuActive);

    float crestThreshold = mix(0.65, 0.16, clamp(uCrestFoamStrength, 0.0, 1.0));
    float crestSignal = smoothstep(crestThreshold, crestThreshold + 0.48, vCrest + (nLarge2 - 0.5) * 0.42);
    float crestFoam = crestSignal * smoothstep(0.30, 0.76, bubbleLace) * uCrestFoamStrength * smoothstep(0.9, 3.4, clampedDepth);

    // Patchy, mottled 3D whitewater strictly clumped by 3D FBM on the curling lip & toe boil
    float mottledMask = smoothstep(0.44, 0.76, foamClump3D);
    float lipFroth = smoothstep(0.36, 0.80, vTsuLip * (0.25 + 1.15 * foamClump3D));
    float barrelPatches = vTsuFoam * mottledMask * 0.72;
    float tsuFoam = clamp(max(lipFroth, barrelPatches), 0.0, 0.90);

    float floodFoam = floodLand * smoothstep(0.42, 0.78, foamClump3D) * 0.55;

    float totalFoam = clamp(max(max(shoreFoam, crestFoam), max(tsuFoam, floodFoam)), 0.0, 0.92);
    float foamSun = 0.74 + 0.26 * max(dot(N, sunDir), 0.0);
    waterColor = mix(waterColor, uFoamColor * foamSun, totalFoam);

    // 5. FogExp2 + far-boundary horizon dissolve
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distToCam * distToCam);
    float boxDist = max(max(abs(vWorldPos.x), abs(vWorldPos.z)), vRadialDist * 0.92);
    float edgeHorizonFade = smoothstep(185.0, 292.0, boxDist);
    float combinedFog = clamp(fogFactor + edgeHorizonFade * (1.0 - fogFactor), 0.0, 1.0);
    waterColor = mix(waterColor, uFogColor, combinedFog);

    float shoreAlpha = clamp(smoothstep(0.0, 0.42, clampedDepth) + shoreFoam * 0.45, 0.0, 1.0);
    shoreAlpha *= smoothstep(0.0, 0.06, clampedDepth);
    float alpha = mix(shoreAlpha, 1.0, combinedFog);

    waterColor = clamp(waterColor, vec3(0.0), vec3(12.0));
    gl_FragColor = vec4(waterColor, alpha);
  }
`;

export function createOceanSystem(scene, terrainMapResult) {
  const uniforms = {
    uTime: { value: 0 },
    uWaveAmplitude: { value: 0.92 },
    uWaveSpeed: { value: 1.0 },
    uWaveChoppy: { value: 0.9 },
    uShallowColor: { value: new THREE.Color(0x20cbb8) },
    uMidColor: { value: new THREE.Color(0x0c6b9e) },
    uDeepColor: { value: new THREE.Color(0x052a4f) },
    uFoamColor: { value: new THREE.Color(0xf2fbff) },
    uSunDir: { value: new THREE.Vector3(-0.54, 0.39, -0.745).normalize() },
    uSunColor: { value: new THREE.Color(0xfff2d6) },
    uSkyHorizonColor: { value: new THREE.Color(0xeda89c) },
    uSkyHorizonSunColor: { value: new THREE.Color(0xffb494) },
    uSkyMidColor: { value: new THREE.Color(0xe39ab9) },
    uSkyZenithColor: { value: new THREE.Color(0x5f7bb3) },
    uFogColor: { value: new THREE.Color(0xeda89c) },
    uFogDensity: { value: 0.0024 },
    uCrestFoamStrength: { value: 0.28 },
    uSpecularStrength: { value: 0.78 },
    uTerrainMap: { value: terrainMapResult.texture },
    uTerrainHalfSize: { value: terrainMapResult.halfSize },
    // Tsunami uniforms (driven by src/tsunami.js)
    uTsuActive: { value: 0 },
    uTsuDir: { value: new THREE.Vector2(-0.6, -0.8) },
    uTsuFront: { value: -400 },
    uTsuHeight: { value: 0 },
    uTsuFlood: { value: 0 },
    uTsuSeaOffset: { value: 0 },
    uTsuCurl: { value: 6.8 },
    uTsuFloodMix: { value: 0 },
    uTsuMurkColor: { value: new THREE.Color(0x123842) },
    uTsuMudColor: { value: new THREE.Color(0x524838) },
  };

  const geometry = new THREE.PlaneGeometry(600, 600, 200, 200);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  const oceanMesh = new THREE.Mesh(geometry, material);
  oceanMesh.position.y = 0;
  oceanMesh.renderOrder = 2;
  oceanMesh.frustumCulled = false;
  scene.add(oceanMesh);

  // High-density moving strip (0.38m longitudinal resolution) sculpted into the hollow curling barrel
  const stripSpanU = TSU_U_MAX - TSU_U_MIN + 14.0;
  const stripGeometry = new THREE.PlaneGeometry(640, stripSpanU, 360, 240);
  stripGeometry.rotateX(-Math.PI / 2);
  // Opaque depth-tested rendering on the overhanging 3D barrel eliminates transparent self-overlap streaks!
  const stripMaterial = new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    uniforms,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    defines: { TSUNAMI_STRIP: 1 },
  });
  const stripMesh = new THREE.Mesh(stripGeometry, stripMaterial);
  stripMesh.renderOrder = 2;
  stripMesh.frustumCulled = false;
  stripMesh.visible = false;
  scene.add(stripMesh);

  function syncWeather(weatherCurrent) {
    uniforms.uWaveAmplitude.value = weatherCurrent.waveAmplitude;
    uniforms.uWaveSpeed.value = weatherCurrent.waveSpeed;
    uniforms.uWaveChoppy.value = weatherCurrent.waveChoppy;
    uniforms.uShallowColor.value.copy(weatherCurrent.oceanShallowColor);
    uniforms.uMidColor.value.copy(weatherCurrent.oceanMidColor);
    uniforms.uDeepColor.value.copy(weatherCurrent.oceanDeepColor);
    uniforms.uFoamColor.value.copy(weatherCurrent.oceanFoamColor);
    uniforms.uSunDir.value.copy(weatherCurrent.sunDir);
    uniforms.uSunColor.value.copy(weatherCurrent.sunColor);
    uniforms.uSkyHorizonColor.value.copy(weatherCurrent.horizonColor);
    uniforms.uSkyHorizonSunColor.value.copy(weatherCurrent.horizonSunColor);
    uniforms.uSkyMidColor.value.copy(weatherCurrent.midSkyColor);
    uniforms.uSkyZenithColor.value.copy(weatherCurrent.zenithColor);
    uniforms.uFogColor.value.copy(weatherCurrent.horizonColor);
    uniforms.uFogDensity.value = weatherCurrent.fogDensity;
    uniforms.uCrestFoamStrength.value = weatherCurrent.crestFoamStrength;
    uniforms.uSpecularStrength.value = weatherCurrent.oceanSpecularStrength;
  }

  function update(elapsedTime) {
    uniforms.uTime.value = elapsedTime;
  }

  return {
    oceanMesh,
    stripMesh,
    uniforms,
    syncWeather,
    update,
  };
}
