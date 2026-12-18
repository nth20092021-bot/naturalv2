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
  uniform float uTsuTime;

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

  // Lateral lip-curl variation: some sections pitch into a deep hollow barrel, others crumble forward
  float tsuLipVar(float v, float t) {
    return 0.80 + 0.26 * sin(v * 0.052 + t * 0.24)
         + 0.14 * sin(v * 0.137 - t * 0.37 + 1.7);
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
    float rise = pow(p * p * (3.0 - 2.0 * p), 1.45);

    // Back-slope decay from peak crest H down to sustained flood bore uTsuFlood
    float t2 = clamp((-u - TSU_WF) / TSU_WB, 0.0, 1.0);
    float s2 = t2 * t2 * (3.0 - 2.0 * t2);
    float back = mix(H, uTsuFlood, s2);
    h = mix(uTsuSeaOffset, back, rise);

    // Parametric horizontal displacement along uTsuDir:
    // Negative scoop in lower belly (-3.2m) + positive forward pitch at upper lip (+6.8m) -> true hollow C-barrel!
    float curlAmp = clamp(H / 21.0, 0.0, 1.25) * (0.85 + 0.25 * undulate);
    float concaveScoop = -3.2 * sin(p * 3.14159265) * (1.0 - p);
    float lipThrow = uTsuCurl * tsuLipVar(v, timeVal) * exp(-pow((u + TSU_WF * 0.76) / 3.8, 2.0));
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
  varying float vTsuThinness;
  varying float vTsuWallMask;
  varying float vTsuP;
  varying float vTsuH;
  varying vec3 vTsuTangS;
  varying vec3 vTsuTangV;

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
    tsunamiEval(basePos.xz, uTsuTime, tH, tS, tU, tV, tHL, tThin);
    vBaseU = tU;
    vBaseV = tV;
    vTsuThinness = tThin;
    vTsuP = clamp(-tU / TSU_WF, 0.0, 1.0);
    vTsuH = tHL;

    vec3 tsuNormal = vec3(0.0, 1.0, 0.0);
    vTsuWallMask = 0.0;
    vTsuTangS = vec3(0.0);
    vTsuTangV = vec3(0.0);

    if (uTsuActive > 0.5) {
      vec2 perp = vec2(-uTsuDir.y, uTsuDir.x);
      float eps = 0.45;
      float hA, sA, uA, vA, lA, thA;
      float hB, sB, uB, vB, lB, thB;
      float hC, sC, uC, vC, lC, thC;
      float hD, sD, uD, vD, lD, thD;

      tsunamiEval(basePos.xz - uTsuDir * eps, uTsuTime, hA, sA, uA, vA, lA, thA);
      tsunamiEval(basePos.xz + uTsuDir * eps, uTsuTime, hB, sB, uB, vB, lB, thB);
      tsunamiEval(basePos.xz - perp * eps, uTsuTime, hC, sC, uC, vC, lC, thC);
      tsunamiEval(basePos.xz + perp * eps, uTsuTime, hD, sD, uD, vD, lD, thD);

      // True 3D parametric tangent vectors along uTsuDir and lateral perp
      float ds_du = 1.0 + (sB - sA) / (2.0 * eps);
      float dh_du = (hB - hA) / (2.0 * eps);
      vec3 tangS = vec3(uTsuDir.x * ds_du, dh_du, uTsuDir.y * ds_du);

      float ds_dv = (sD - sC) / (2.0 * eps);
      float dh_dv = (hD - hC) / (2.0 * eps);
      vec3 tangV = vec3(perp.x + uTsuDir.x * ds_dv, dh_dv, perp.y + uTsuDir.y * ds_dv);

      // Right-handed cross product: perp x dir = (0, +1, 0)
      tsuNormal = normalize(cross(tangV, tangS));
      vTsuTangS = length(tangS) > 1e-5 ? normalize(tangS) : vec3(0.0, 1.0, 0.0);
      vTsuTangV = length(tangV) > 1e-5 ? normalize(tangV) : vec3(0.0, 0.0, 1.0);

      float heightFactor = clamp(tHL / 7.0, 0.0, 1.0);
      // Curling plunging lip zone (concentrated right around the pitching upper lip)
      float lip = exp(-pow((tU + TSU_WF * 0.82) / 2.2, 2.0));
      // Churning toe turbulence at base of barrel
      float toeBoil = exp(-pow((tU + 1.2) / 2.6, 2.0));
      float barrelFace = (1.0 - smoothstep(-TSU_WF * 0.95, 0.5, tU)) * smoothstep(-TSU_WF - 4.0, -TSU_WF * 0.5, tU);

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
    // Sculpted crest serration + face ribs so the breaking lip silhouette feels carved & violent
    if (uTsuActive > 0.5) {
      float hf = clamp(tHL / 19.0, 0.0, 1.25);
      float latMask = 1.0 - smoothstep(150.0, 262.0, abs(tV));
      float pC = vTsuP;
      float crestMask = smoothstep(0.40, 0.92, pC);
      float serr = (sin(tV * 0.41 + uTsuTime * 1.05 + sin(tV * 0.13 + uTsuTime * 0.2) * 1.8) * 0.42
                  + sin(tV * 0.92 - uTsuTime * 1.62 + 1.3) * 0.30
                  + (1.0 - 2.0 * abs(sin(tV * 0.19 + uTsuTime * 0.55 + sin(tV * 0.07) * 1.4))) * 0.42)
                  * 0.40 * crestMask * latMask * hf;
      float rib = sin(tV * 0.33 + tU * 0.21 + uTsuTime * 0.75) * 0.38 * sin(pC * 3.14159) * hf * latMask;
      float frontFade = 1.0 - smoothstep(-0.6, 3.2, tU);
      worldPos += vec3(uTsuDir.x * serr * 0.6, (serr + rib) * frontFade, uTsuDir.y * serr * 0.6);
    }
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
  uniform float uTsuTime;

  const float TSU_WF = ${TSU_WF.toFixed(1)};
  const float TSU_WB = ${TSU_WB.toFixed(1)};

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vTerrainY;
  varying float vRadialDist;
  varying float vBaseU;
  varying float vBaseV;
  varying float vTsuThinness;
  varying float vTsuWallMask;
  varying float vTsuP;
  varying float vTsuH;
  varying vec3 vTsuTangS;
  varying vec3 vTsuTangV;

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

  // Crisp ridged noise for torn whitewater lace & cauliflower foam
  float ridged2(vec2 p) {
    float sum = 0.0;
    float amp = 0.55;
    float norm = 0.0;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      float n = noise2D(p);
      float r = 1.0 - abs(n * 2.0 - 1.0);
      sum += r * r * amp;
      norm += amp;
      p = rot * p * 2.07 + vec2(4.3, 9.1);
      amp *= 0.5;
    }
    return sum / max(norm, 0.0001);
  }

  // Stretched 2-octave noise for vertical drips & flow-aligned streaks
  float streak2(vec2 q) {
    return noise2D(q) * 0.64 + noise2D(q * vec2(2.3, 1.7) + vec2(5.2, 1.3)) * 0.36;
  }

  // Flowing organic ripples sculpted along the wave face (vv = lateral, pp = 0 toe .. 1 crest)
  // Wavy domain-warped value noise: irregular water swell & runnels, never periodic sine interference
  float faceRipple(float vv, float pp, float tt) {
    float warp = sin(vv * 0.09 + tt * 0.4) * 2.2 + sin(vv * 0.05 - pp * 2.5 - tt * 0.23) * 1.4;
    float n1 = noise2D(vec2(vv * 0.40 + warp, pp * 2.5 - tt * 0.5));
    float n2 = noise2D(vec2(vv * 0.92 - warp * 0.7 + 3.7, pp * 5.6 + tt * 0.75));
    return (n1 * 0.62 + n2 * 0.38) * 2.0 - 1.0;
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

    // --- Wave-local coordinates & masks (tsunami face / bore / flood) ---
    float waveOn = step(0.5, uTsuActive);
    float tU = vBaseU;
    float tV = vBaseV;
    float tsT = uTsuTime;
    float Hn = clamp(vTsuH / 20.0, 0.0, 1.25);
    float faceP = clamp(-tU / TSU_WF, 0.0, 1.0);
    float inFace = waveOn * (1.0 - smoothstep(-0.55, 0.35, tU)) * smoothstep(-TSU_WF - 2.2, -TSU_WF + 0.5, tU);
    float inBore = waveOn * smoothstep(0.4, 3.0, tU) * (1.0 - smoothstep(TSU_WB * 0.72, TSU_WB * 1.12, tU));
    float latFinite = 1.0 - smoothstep(150.0, 265.0, abs(tV));

    // Flowing face ripples sculpted directly on the wave surface (crisp moving ridges & troughs)
    if (waveOn > 0.5 && (inFace > 0.001 || inBore > 0.001)) {
      float r0 = faceRipple(tV, faceP, tsT);
      float rV = faceRipple(tV + 0.16, faceP, tsT);
      float rP = faceRipple(tV, faceP + 0.03, tsT);
      float dV = (rV - r0) / 0.16;
      float dP = (rP - r0) / 0.03;
      float ampV = (0.54 * inFace + 0.30 * inBore) * Hn * latFinite;
      float ampP = (0.072 * inFace + 0.042 * inBore) * Hn * latFinite;
      N = safeNormalize(N + vTsuTangV * (dV * ampV) + vTsuTangS * (dP * ampP));
    }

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
    // Deep glassy blue-black belly -> rich translucent teal -> luminous emerald SSS crest
    float floodLand = 0.0;
    if (waveOn > 0.5 || uTsuFloodMix > 0.001) {
      float tsuBackLit = pow(clamp(dot(V, -sunDir), 0.0, 1.0), 2.2);
      float rimTsu = pow(max(1.0 - abs(dot(N, V)), 0.0), 2.2);

      vec3 bellyCol = vec3(0.003, 0.011, 0.018);
      vec3 bodyCol = vec3(0.004, 0.036, 0.055);
      vec3 crestCol = vec3(0.014, 0.125, 0.148);
      float upT = smoothstep(0.45, 0.985, faceP);
      vec3 tsuBody = mix(bellyCol, bodyCol, smoothstep(0.0, 0.55, faceP));
      tsuBody = mix(tsuBody, crestCol, upT * 0.85);

      // Internal flowing veins & glassy vertical streaks (organic noise warped along flow, never periodic bands)
      float veinWarp = sin(tV * 0.11 + tsT * 0.35 + faceP * 3.2) * 1.6;
      float vein = fbm2(vec2(tV * 0.36 + veinWarp, faceP * 1.7 - tsT * 0.32));
      float glassStreak = streak2(vec2(tV * 0.62 + sin(tV * 0.09) * 1.5, faceP * 2.6 - tsT * 0.55));
      float glassVeins = smoothstep(0.30, 0.76, vein) * 0.62 + smoothstep(0.35, 0.85, glassStreak) * 0.38;
      tsuBody *= 0.80 + 0.44 * glassVeins;
      tsuBody += crestCol * (0.35 * upT * (0.25 + 0.75 * tsuBackLit));
      // Horizontal glassy swell bands flowing up the face (organic depth, never flat paint)
      float swellBands = 0.5 + 0.5 * sin(faceP * 38.0 - tsT * 2.4 + sin(tV * 0.14 + tsT * 0.45) * 2.6);
      tsuBody *= 0.9 + 0.16 * swellBands;

      // Deep shadowed cavity under the pitching lip (makes the barrel read concave & heavy)
      float hollow = exp(-pow((faceP - 0.70) / 0.16, 2.0)) * inFace;
      tsuBody *= 1.0 - 0.42 * hollow;

      // Bore / back slope: rushing sediment-laden flood water churning behind the crest
      vec3 boreBase = mix(bodyCol * 0.85, uTsuMudColor * 0.8 + bodyCol * 0.45, 0.38);
      tsuBody = mix(tsuBody, boreBase, inBore * 0.8);

      // Emerald-turquoise subsurface scattering through the thin curling upper crest
      float thinGlow = max(vTsuThinness, smoothstep(0.70, 0.99, faceP) * 0.75) * inFace;
      vec3 emeraldSSS = vec3(0.025, 0.36, 0.32);
      float sssView = 0.28 + 0.58 * rimTsu + 0.40 * tsuBackLit;
      float sssVein = 0.30 + 0.70 * smoothstep(0.2, 0.85, faceRipple(tV * 0.8, faceP * 2.2 + 0.6, tsT * 0.8) * 0.5 + 0.5);
      tsuBody += emeraldSSS * thinGlow * sssView * sssVein * (0.60 + 0.40 * Hn);

      float tsuWeight = clamp(vTsuWallMask * 0.97 + inBore * 0.85, 0.0, 1.0) * waveOn;
      floodLand = smoothstep(-1.2, 0.6, terrainY) * clamp(uTsuFloodMix + waveOn * 0.45, 0.0, 1.0) * (1.0 - inFace);
      vec3 muddy = mix(uTsuMudColor, uMidColor, 0.40) * (0.70 + 0.5 * glassStreak);
      tsuBody = mix(tsuBody, muddy, clamp(floodLand, 0.0, 1.0) * 0.62);
      tsuWeight = clamp(max(tsuWeight, floodLand * 0.72), 0.0, 1.0);
      baseWater = mix(baseWater, tsuBody, tsuWeight);
    }

    // 2. Fresnel sky reflection (strongly attenuated inside the concave tsunami barrel so dark deep water & emerald SSS dominate!)
    float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 0.0), 4.6);
    float shallowClarity = smoothstep(0.0, 2.2, clampedDepth);
    float wallAtten = clamp(vTsuWallMask * uTsuActive + inBore * 0.6, 0.0, 1.0);
    fresnel *= mix(0.42, 0.72, shallowClarity) * mix(1.0, 0.13, wallAtten);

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
    float specCore = pow(NdotH, 220.0) * 1.08;
    float specSheen = pow(NdotH, 26.0) * 0.16;
    vec3 specTint = mix(uSunColor, uSkyHorizonSunColor, 0.45);
    vec3 rawSpec = specTint * (specCore + specSheen) * uSpecularStrength;
    vec3 specular = rawSpec / (1.0 + rawSpec * 0.55);
    waterColor += specular * smoothstep(0.08, 0.6, clampedDepth) * mix(1.0, 0.5, wallAtten);
    if (waveOn > 0.5) {
      float faceGlint = pow(NdotH, 84.0) * 0.78 * inFace * (0.35 + 0.65 * Hn);
      float faceSheen = pow(NdotH, 20.0) * 0.13 * inFace * (0.35 + 0.65 * Hn);
      waterColor += specTint * (faceGlint + faceSheen) * (1.0 - 0.6 * clamp(floodLand, 0.0, 1.0));
    }

    // 4. Whitewater / foam system
    float t = uTime * uWaveSpeed;
    // Regular gentle shoreline surf foam (2D lacy bubble field)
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
    // Suppress calm shoreline surf on the tsunami face, bore & flooded land
    shoreFoam *= (1.0 - clamp(vTsuWallMask * uTsuActive + inBore + floodLand, 0.0, 1.0));

    float crestThreshold = mix(0.65, 0.16, clamp(uCrestFoamStrength, 0.0, 1.0));
    float crestSignal = smoothstep(crestThreshold, crestThreshold + 0.48, vCrest + (nLarge2 - 0.5) * 0.42);
    float crestFoam = crestSignal * smoothstep(0.30, 0.76, bubbleLace) * uCrestFoamStrength * smoothstep(0.9, 3.4, clampedDepth);
    crestFoam *= (1.0 - clamp(vTsuWallMask * uTsuActive + inBore, 0.0, 1.0));

    float tsuFoam = 0.0;
    float floodFoam = 0.0;
    if (waveOn > 0.5 || uTsuFloodMix > 0.001) {
      // 3D world-space clumpy whitewater (single fbm3D + noise3D keeps it cheaper & sharper)
      vec3 pF3 = vWorldPos - vec3(uTsuDir.x, 0.45, uTsuDir.y) * (t * 2.8);
      float f3Large = fbm3D(pF3 * 0.16);
      float f3Detail = noise3D(pF3 * 0.62 + vec3(4.2, 8.8, 2.9));
      float clump3D = clamp(f3Large * 0.64 + f3Detail * 0.42, 0.0, 1.0);
      // Torn lace ridges varying along the crest & drifting down-flow
      float lace = ridged2(vec2(tV * 0.24 + 3.1, faceP * 4.6 + tsT * 0.75)) * 0.68 + clump3D * 0.36;
      float laceSharp = smoothstep(0.30, 0.76, clamp(lace, 0.0, 1.2));

      // (a) Crest crown: patchy torn whitewater cap with dark glassy gaps
      float lipBand = smoothstep(0.78, 0.97, faceP) * inFace;
      float crownLace = clamp(ridged2(vec2(tV * 0.31 + 1.9, faceP * 5.0 + tsT * 0.9)) * 0.85 + clump3D * 0.42, 0.0, 1.35);
      float lipFoam = lipBand * smoothstep(0.46, 0.86, crownLace);
      float spillBand = smoothstep(-0.3, 2.0, tU) * (1.0 - smoothstep(2.8, 9.0, tU)) * waveOn * latFinite;
      float spillFoam = spillBand * smoothstep(0.25, 0.68, clump3D * 0.7 + crownLace * 0.45);
      // Broken bright crest cap so the silhouette pops against the storm sky
      float crestCap = smoothstep(0.90, 0.998, faceP) * inFace * smoothstep(0.25, 0.7, streak2(vec2(tV * 0.8, faceP * 4.0 + tsT * 0.5))) * 0.95;

      // Large-scale section break: keeps some stretches clean glass, others torn whitewater (no uniform motif tiling)
      float sectionBreak = smoothstep(0.30, 0.70, noise2D(vec2(tV * 0.042 + 2.7, faceP * 1.4 + tsT * 0.16)));

      // (b) Short cascading foam fingers below actively breaking lip sections (sparse, broken)
      float dripCluster = smoothstep(0.58, 0.86, noise2D(vec2(tV * 0.075 + 4.1, tsT * 0.04)));
      float dripField = streak2(vec2((tV + 2.2 * sin(faceP * 3.2 + tsT * 0.45)) * 1.35, faceP * 4.6 + tsT * 0.85));
      float dripFade = smoothstep(0.72, 0.94, faceP) * (1.0 - smoothstep(0.955, 0.995, faceP));
      float dripSeg = smoothstep(0.30, 0.64, noise2D(vec2(tV * 0.55 + 7.3, faceP * 7.5 - tsT * 1.5)));
      float dripFoam = dripFade * inFace * dripCluster * smoothstep(0.55, 0.86, dripField) * (0.15 + 0.85 * dripSeg) * (0.4 + 0.6 * smoothstep(0.2, 0.65, clump3D)) * (0.2 + 0.8 * sectionBreak) * 0.55;

      // (c) Cauliflower whitewater chunks scattered over the upper/mid glassy face
      float chunkLace = ridged2(vec2(tV * 0.17 + 7.0, faceP * 3.1 + tsT * 0.5));
      float chunkMask = smoothstep(0.64, 0.85, clump3D * 0.68 + chunkLace * 0.46);
      float chunkFoam = chunkMask * smoothstep(0.46, 0.82, faceP) * (1.0 - smoothstep(0.90, 0.975, faceP)) * inFace * (0.25 + 0.75 * sectionBreak) * 0.68;

      // (d) Sparse torn foam flecks across the glassy face
      float patchN = noise2D(vec2(tV * 0.21 + sin(tV * 0.05 + tsT * 0.2) * 2.0, faceP * 3.0 - tsT * 0.45));
      float patchN2 = noise2D(vec2(tV * 0.52 - 3.2, faceP * 6.2 + tsT * 0.7));
      float facePatch = smoothstep(0.76, 0.94, patchN * 0.62 + patchN2 * 0.42) * smoothstep(0.2, 0.5, faceP) * (1.0 - smoothstep(0.88, 0.97, faceP)) * inFace;
      float patchFoam = facePatch * (0.3 + 0.7 * smoothstep(0.25, 0.7, clump3D)) * (0.2 + 0.8 * sectionBreak) * 0.42;

      // (d) Toe churn: boiling whitewater surge at the base with ragged upper edge
      float toeEdge = 3.0 + 1.6 * sin(tV * 0.17 + tsT * 0.6) + 0.9 * sin(tV * 0.41 - tsT * 0.9);
      float toeBand = exp(-pow((tU + 0.7) / max(toeEdge, 1.2), 2.0)) * waveOn * latFinite;
      float toeFoam = toeBand * (0.42 + 0.62 * smoothstep(0.22, 0.68, clump3D * 0.5 + crownLace * 0.55));

      // (e) Rushing bore foam behind the crest + churning flood surge over land
      float boreFlow = (tU - t * 5.2) * 0.36;
      float boreStreak = streak2(vec2(tV * 0.42 + 2.3, boreFlow));
      float boreRidge = ridged2(vec2(tV * 0.30 + 1.1, boreFlow * 0.8));
      float boreCrisp = ridged2(vec2(tV * 0.72 + 4.6, tU * 0.9 - t * 2.0));
      float boreFoam = inBore * smoothstep(0.42, 0.86, boreStreak * 0.34 + boreRidge * 0.36 + clump3D * 0.26 + boreCrisp * 0.22) * (0.42 + 0.58 * smoothstep(0.25, 0.70, boreCrisp * 0.5 + clump3D * 0.5));
      float landChurn = clamp(floodLand, 0.0, 1.0) * smoothstep(0.38, 0.82, boreRidge * 0.46 + streak2(vec2(tV * 0.8 - t * 1.4, (tU + 4.0) * 0.5 + faceP * 2.0)) * 0.42 + clump3D * 0.26);

      tsuFoam = clamp(max(max(lipFoam * 0.95, crestCap * 0.9), max(chunkFoam, max(dripFoam, patchFoam))), 0.0, 0.95);
      tsuFoam = max(tsuFoam, max(toeFoam * 0.9, spillFoam * 0.8));
      tsuFoam = max(tsuFoam, boreFoam * 0.6);
      floodFoam = clamp(landChurn * 0.8, 0.0, 0.86);
    }

    // Foam relief: brighter crests, cooler shadowed troughs
    float foamShade = 0.76 + 0.26 * max(dot(N, sunDir), 0.0) + 0.10 * smoothstep(0.35, 0.85, bubbleLace);
    float totalFoam = clamp(max(max(shoreFoam, crestFoam), max(tsuFoam, floodFoam)), 0.0, 0.94);
    waterColor = mix(waterColor, uFoamColor * foamShade, totalFoam);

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
    uTsuTime: { value: 0 },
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
