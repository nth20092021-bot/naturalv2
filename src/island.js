import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Exact scanned assets in public/textures/ and public/models/
const SCANNED_TEXTURES = {
  rockDiff: './textures/rocky_terrain_02_diff_1k.jpg',
  rockNor: './textures/rocky_terrain_02_nor_gl_1k.exr',
  rockRoughExr: './textures/rocky_terrain_02_rough_1k.exr',
  rockSpecPng: './textures/rocky_terrain_02_spec_1k.png',
  trailDiff: './textures/rocky_trail_02_diff_1k.jpg',
  trailNor: './textures/rocky_trail_02_nor_gl_1k.exr',
  trailRoughExr: './textures/rocky_trail_02_rough_1k.exr',
  trailDispPng: './textures/rocky_trail_02_disp_1k.png',
};

// public/models/ was scanned and is currently empty — no guessed filenames (prevents 404s).
// If .glb files are placed in public/models/, register their exact paths here.
const SCANNED_MODELS = {
  palm: null,
  broadleaf: null,
  bush: null,
  rock: null,
};

export const TERRAIN_SIZE = 280;
export const TERRAIN_HALF_SIZE = TERRAIN_SIZE * 0.5; // 140m
const TERRAIN_SEGMENTS = 256;

// Orthonormal bay coordinate frame aligned with SE ocean & tsunami direction (-0.6, -0.8):
// u: across the bay (screen-left < 0 < screen-right)
// v: depth from rear hills (v < 0) toward main beach (v ~ 12..22) and open SE sea (v > 25)
export function bayToWorld(u, v) {
  return {
    x: u * 0.8 + v * 0.6,
    z: -u * 0.6 + v * 0.8,
  };
}

export function worldToBay(x, z) {
  return {
    u: x * 0.8 - z * 0.6,
    v: x * 0.6 + z * 0.8,
  };
}

// Landmark front islets & right headland promontory in (u, v) bay coordinates
export const BAY_LANDMARKS = {
  isletLeft: { u: -16.5, v: 44.5, radius: 11.4, peak: 4.1 },
  isletCenter: { u: 6.5, v: 47.0, radius: 7.8, peak: 3.3 },
  isletRight: { u: 45.0, v: 30.5, radius: 11.2, peak: 4.3 },
  isletOuterRight: { u: 66.5, v: 32.0, radius: 9.2, peak: 3.3 },
  rightPromontory: { u: 47.5, v: 7.5 },
  lighthouseIslet: bayToWorld(-16.5, 44.5),
  lighthousePromontory: bayToWorld(47.5, 7.5),
  windmillWest: bayToWorld(-13, -27),
  windmillEast: bayToWorld(18, -28),
};

const lodgePos = bayToWorld(8.8, 12.2);
const towerPos = bayToWorld(3.5, -14.5);

// Two physics-destructible architectural compound sites:
// - Lodge (Phân khu 1): sole timber building on the open sandy beach beside Main Pier
// - Watchtower (Phân khu 3): high hillside terrace overlooking the bay
export const BUILDING_SITES = {
  lodge: { x: lodgePos.x, z: lodgePos.z, flatRadius: 5.2, blendRadius: 9.2 },
  watchtower: { x: towerPos.x, z: towerPos.z, flatRadius: 4.2, blendRadius: 8.2 },
};

// Deterministic 2D gradient/value noise for smooth, natural island topography
function hash2(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uz = fz * fz * (3.0 - 2.0 * fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x, z, octaves = 5) {
  let value = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (valueNoise2D(x * freq, z * freq) * 2.0 - 1.0);
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx;
    z = nz;
    freq *= 2.03;
    amp *= 0.5;
  }
  return value;
}

function ridgeFbm2D(x, z, octaves = 4) {
  let sum = 0.0;
  let amp = 0.55;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2D(x * freq, z * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    freq *= 2.1;
    amp *= 0.5;
  }
  return sum;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Smooth stylized terrace quantizer: flat-ish grassy shelves separated by rocky cliff risers
function terraceElevation(h, stepHeight = 3.5, plateauSlope = 0.24) {
  if (h <= 0.0) return h;
  const scaled = h / stepHeight;
  const tier = Math.floor(scaled);
  const f = scaled - tier;
  const riser = smoothstep(0.68, 0.98, f);
  return (tier + f * plateauSlope + riser * (1.0 - plateauSlope)) * stepHeight;
}

// Helper: elliptical mound height above sea/seabed
function evalIsletHeight(u, v, cu, cv, rx, rz, peakH) {
  const warp = fbm2D(u * 0.08 + cu * 0.3, v * 0.08 + cv * 0.5, 2) * 1.4;
  const dist = Math.hypot((u - cu) / rx, (v - cv) / rz) + warp * 0.045;
  if (dist >= 1.55) return -16.5;
  if (dist >= 1.0) {
    const t = smoothstep(1.0, 1.55, dist);
    return -7.5 * Math.pow(t, 0.85);
  }
  const core = 1.0 - dist;
  const beach = smoothstep(0.0, 0.42, core) * 1.65;
  const dome = Math.pow(smoothstep(0.28, 1.0, core), 0.92) * (peakH - 1.65);
  const detail = fbm2D(u * 0.14 - 2.1, v * 0.14 + 4.3, 2) * 0.35 * core;
  return beach + dome + detail;
}

/**
 * Analytical wide crescent bay terrain height function (y = 0 is sea level).
 * Matches the stylized low-poly crescent sandy beach, flanking stepped green hills,
 * grey rocky cliff risers, and shallow front islets with bridges & lighthouses (no volcano).
 */
function computeRawTerrainHeight(x, z) {
  // Project into bay frame (u: left..right, v: rear hills < 0 < open sea)
  const u = x * 0.8 - z * 0.6;
  const v = x * 0.6 + z * 0.8;

  // Hard ocean seabed boundary well inside TERRAIN_HALF_SIZE (140m)
  const worldR = Math.hypot(x, z);
  if (worldR > 134.0) {
    return -16.5;
  }

  // Organic coastline warp for natural sandy spits & cove scallops
  const warpU = fbm2D(u * 0.02 + 2.7, v * 0.02 + 6.1, 3) * 6.5;
  const warpV = fbm2D(u * 0.022 - 4.3, v * 0.022 + 1.8, 3) * 5.2;
  const wu = u + warpU * 0.55;
  const wv = v + warpV * 0.55;

  // Crescent shoreline opening South-East:
  // Center beach reaches v ~ 21m, sweeping smoothly forward at left headland (u ~ -55.. -75)
  // and curving past right bay promontory (u ~ 48, v ~ 12)
  const absU = Math.abs(wu);
  const bayCurve = 20.5 - 0.0022 * Math.min(wu * wu, 3400);
  const leftArmBoost = smoothstep(-28, -68, wu) * 16.5 * (1.0 - smoothstep(68, 92, -wu));
  const rightCoveIndent = -Math.exp(-Math.pow((wu - 52) / 14.0, 2)) * 8.5;
  const frontShoreV = bayCurve + leftArmBoost + rightCoveIndent;

  // Outer perimeter ellipse enclosing the wide crescent island (~188m wide x ~105m deep)
  const backEdgeV = -44.0 + Math.pow(absU / 84.0, 2.0) * 18.0 + warpV * 0.4;
  const radialX = absU / 90.0;
  const halfDepth = Math.max(12.0, (frontShoreV - backEdgeV) * 0.5);
  const centerV = (frontShoreV + backEdgeV) * 0.5;
  const radialV = (wv - centerV) / halfDepth;
  const mainDist = Math.hypot(radialX * 0.92, radialV);

  // Main island height
  let mainH = -16.5;
  if (mainDist < 1.55) {
    if (mainDist >= 1.0) {
      // Shallow lagoon & reef shelf around bay & islets (-0.2m .. -16.5m)
      const seaT = smoothstep(1.0, 1.55, mainDist);
      const shallowLagoon = v > 10.0 && Math.abs(u) < 76.0 ? 0.42 : 1.0;
      const reef = fbm2D(u * 0.06, v * 0.06, 3) * 0.55 * (1.0 - seaT);
      mainH = -16.5 * Math.pow(seaT, 0.85) * (1.0 - (1.0 - shallowLagoon) * (1.0 - seaT)) + reef;
    } else {
      const inlandDist = 1.0 - mainDist; // 0 at shore -> ~1 inside hills
      // 1. Wide golden crescent sandy beach floor across central bay (v > -11, |u| < 46)
      const distFromShoreV = Math.max(0.0, frontShoreV - wv);
      const beachSlope = smoothstep(0.0, 18.0, distFromShoreV) * smoothstep(0.0, 0.22, inlandDist);
      const flatBaySand = beachSlope * 2.45 + smoothstep(0.0, 0.14, inlandDist) * 0.95;

      // 2. Horse-shoe terraced green hill & grey cliff frame (left arm + back range + right hillside)
      const leftArmMask = smoothstep(-32.0, -52.0, wu) * smoothstep(-48.0, 26.0, wv);
      const backHillMask = smoothstep(-6.0, -24.0, wv);
      const rightHillMask = smoothstep(32.0, 50.0, wu) * smoothstep(-42.0, 12.0, wv);
      // Slight gentle grassy saddle pass behind center-right bay for scenic depth
      const valleyPass = 1.0 - 0.35 * Math.exp(-Math.pow((wu - 6.0) / 14.0, 2) - Math.pow((wv + 24.0) / 16.0, 2));

      const cliffFrame = Math.max(leftArmMask, backHillMask * valleyPass, rightHillMask * 0.84);
      const perimeterFade = smoothstep(0.06, 0.32, inlandDist);

      const ridgeNoise =
        fbm2D(u * 0.032 + 5.1, v * 0.032 - 3.4, 4) * 3.1 +
        ridgeFbm2D(u * 0.045 - 1.2, v * 0.045 + 7.7, 3) * 2.6;

      const hillRaw = cliffFrame * perimeterFade * (10.2 + ridgeNoise);
      const terracedHills = hillRaw > 0.2 ? terraceElevation(hillRaw, 3.6, 0.22) : 0.0;

      // Prominent stepped plateau on left headland foreground (matches reference image)
      const leftPromontory =
        Math.exp(-Math.pow((wu + 66.0) / 20.0, 2) - Math.pow((wv - 14.0) / 15.0, 2)) *
        perimeterFade *
        7.5;
      const terracedLeft = leftPromontory > 0.1 ? terraceElevation(leftPromontory, 3.2, 0.2) : 0.0;

      // Rocky promontory bluff on right side of bay holding Lighthouse #2 (u = 48.5, v = 11)
      const dProm = Math.hypot(u - BAY_LANDMARKS.rightPromontory.u, v - BAY_LANDMARKS.rightPromontory.v);
      const rightBluff = Math.exp(-(dProm * dProm) / (11.5 * 11.5)) * 5.6;

      const microSand = fbm2D(u * 0.11, v * 0.11, 2) * 0.22 * smoothstep(0.05, 0.25, inlandDist);
      mainH = flatBaySand + Math.max(terracedHills, terracedLeft) + rightBluff + microSand;
    }
  }

  // Front shallow-bay islets (max-blended smoothly onto the main bay seabed)
  const hIslet1 = evalIsletHeight(
    u,
    v,
    BAY_LANDMARKS.isletLeft.u,
    BAY_LANDMARKS.isletLeft.v,
    BAY_LANDMARKS.isletLeft.radius,
    10.2,
    BAY_LANDMARKS.isletLeft.peak
  );
  const hIslet2 = evalIsletHeight(
    u,
    v,
    BAY_LANDMARKS.isletCenter.u,
    BAY_LANDMARKS.isletCenter.v,
    BAY_LANDMARKS.isletCenter.radius,
    7.2,
    BAY_LANDMARKS.isletCenter.peak
  );
  const hIslet3 = evalIsletHeight(
    u,
    v,
    BAY_LANDMARKS.isletRight.u,
    BAY_LANDMARKS.isletRight.v,
    BAY_LANDMARKS.isletRight.radius,
    10.0,
    BAY_LANDMARKS.isletRight.peak
  );
  const hIslet4 = evalIsletHeight(
    u,
    v,
    BAY_LANDMARKS.isletOuterRight.u,
    BAY_LANDMARKS.isletOuterRight.v,
    BAY_LANDMARKS.isletOuterRight.radius,
    8.2,
    BAY_LANDMARKS.isletOuterRight.peak
  );
  // Ensure right bay promontory forms a crisp dry rocky bluff above water for Lighthouse #2
  const hRightBluff = evalIsletHeight(
    u,
    v,
    BAY_LANDMARKS.rightPromontory.u,
    BAY_LANDMARKS.rightPromontory.v,
    10.8,
    9.5,
    6.4
  );

  let h = Math.max(mainH, hIslet1, hIslet2, hIslet3, hIslet4, hRightBluff);

  // Outer worldR gentle ocean drop-off near 122..134m
  if (worldR > 116.0) {
    const fade = smoothstep(116.0, 134.0, worldR);
    h = h + (-16.5 - h) * fade;
  }
  return h;
}

const LODGE_PAD_Y = computeRawTerrainHeight(BUILDING_SITES.lodge.x, BUILDING_SITES.lodge.z);
const TOWER_PAD_Y = computeRawTerrainHeight(
  BUILDING_SITES.watchtower.x,
  BUILDING_SITES.watchtower.z
);

export function getBuildingPadHeights() {
  return { lodgeY: LODGE_PAD_Y, watchtowerY: TOWER_PAD_Y };
}

export function getTerrainHeight(x, z) {
  let h = computeRawTerrainHeight(x, z);

  // Smoothly level natural terraces for the Coastal Lodge and Watchtower foundations
  const dLodge = Math.hypot(x - BUILDING_SITES.lodge.x, z - BUILDING_SITES.lodge.z);
  if (dLodge < BUILDING_SITES.lodge.blendRadius) {
    const t = smoothstep(BUILDING_SITES.lodge.flatRadius, BUILDING_SITES.lodge.blendRadius, dLodge);
    h = LODGE_PAD_Y + (h - LODGE_PAD_Y) * t;
  }

  const dTower = Math.hypot(x - BUILDING_SITES.watchtower.x, z - BUILDING_SITES.watchtower.z);
  if (dTower < BUILDING_SITES.watchtower.blendRadius) {
    const t = smoothstep(
      BUILDING_SITES.watchtower.flatRadius,
      BUILDING_SITES.watchtower.blendRadius,
      dTower
    );
    h = TOWER_PAD_Y + (h - TOWER_PAD_Y) * t;
  }

  return h;
}

export function getTerrainNormal(x, z, eps = 0.45) {
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return new THREE.Vector3(hL - hR, 2.0 * eps, hD - hU).normalize();
}

/**
 * Generates an RGBA16F DataTexture of island elevation over [-TERRAIN_HALF_SIZE, +TERRAIN_HALF_SIZE]
 * for exact shoreline depth & surf foam in oceanShader.js.
 * RGBAFormat + HalfFloatType is guaranteed linearly filterable in WebGL2 across all GPUs.
 */
export function createTerrainHeightTexture(resolution = 256) {
  const data = new Uint16Array(resolution * resolution * 4);
  for (let iz = 0; iz < resolution; iz++) {
    const z = -TERRAIN_HALF_SIZE + (iz / (resolution - 1)) * TERRAIN_SIZE;
    for (let ix = 0; ix < resolution; ix++) {
      const x = -TERRAIN_HALF_SIZE + (ix / (resolution - 1)) * TERRAIN_SIZE;
      const h = getTerrainHeight(x, z);
      const halfH = THREE.DataUtils.toHalfFloat(h);
      const idx = (iz * resolution + ix) * 4;
      data[idx] = halfH;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = THREE.DataUtils.toHalfFloat(1.0);
    }
  }

  const texture = new THREE.DataTexture(
    data,
    resolution,
    resolution,
    THREE.RGBAFormat,
    THREE.HalfFloatType
  );
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return {
    texture,
    halfSize: TERRAIN_HALF_SIZE,
  };
}

// ============================================================================
// Procedural PBR CanvasTexture Fallbacks (Sand, Grass, Bark, Foliage)
// ============================================================================

function configureRepeatingTexture(tex, repeat, isSRGB, maxAnisotropy = 4) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (!tex.isDataTexture) {
    tex.anisotropy = maxAnisotropy;
  }
  tex.needsUpdate = true;
  return tex;
}

function createProceduralSandTextures(maxAnisotropy) {
  const size = 256;
  // Albedo
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const ctx = diffCanvas.getContext('2d');
  ctx.fillStyle = '#dec89b';
  ctx.fillRect(0, 0, size, size);

  // Subtle wind-rippled sand bands + fine coral/shell grains (tileable modulo wrap)
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const ripple =
        Math.sin(v * 6.0 + Math.sin(u * 2.0) * 1.1) * 0.35 +
        Math.sin(v * 12.0 - Math.cos(u * 3.0) * 0.8) * 0.18;
      const grain = hash2(x * 1.7, y * 1.7) - 0.5;
      const speck = hash2(x * 3.1 + 19, y * 3.1 + 47);

      const h = 0.5 + ripple * 0.25 + grain * 0.22;
      heightField[y * size + x] = h;

      let r = 236 + ripple * 10 + grain * 18;
      let g = 216 + ripple * 9 + grain * 17;
      let b = 162 + ripple * 7 + grain * 14;

      if (speck > 0.96) {
        r += 18;
        g += 16;
        b += 14;
      } else if (speck < 0.03) {
        r -= 24;
        g -= 22;
        b -= 18;
      }

      const idx = (y * size + x) * 4;
      d[idx] = Math.max(0, Math.min(255, r));
      d[idx + 1] = Math.max(0, Math.min(255, g));
      d[idx + 2] = Math.max(0, Math.min(255, b));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Normal & Roughness from heightField
  const norCanvas = document.createElement('canvas');
  norCanvas.width = size;
  norCanvas.height = size;
  const nCtx = norCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heightField[y * size + ((x - 1 + size) % size)];
      const hR = heightField[y * size + ((x + 1) % size)];
      const hD = heightField[((y - 1 + size) % size) * size + x];
      const hU = heightField[((y + 1) % size) * size + x];

      const nx = (hL - hR) * 1.9;
      const ny = (hD - hU) * 1.9;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rough = Math.round((0.82 + (hash2(x + 9, y + 3) - 0.5) * 0.12) * 255);
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    diff: configureRepeatingTexture(new THREE.CanvasTexture(diffCanvas), 28, true, maxAnisotropy),
    nor: configureRepeatingTexture(new THREE.CanvasTexture(norCanvas), 28, false, maxAnisotropy),
    rough: configureRepeatingTexture(new THREE.CanvasTexture(roughCanvas), 28, false, maxAnisotropy),
  };
}

function createProceduralGrassTextures(maxAnisotropy) {
  const size = 256;
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const ctx = diffCanvas.getContext('2d');
  ctx.fillStyle = '#486b2d';
  ctx.fillRect(0, 0, size, size);

  const heightField = new Float32Array(size * size);
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const patch =
        Math.sin(u * 2.0 + Math.cos(v * 2.0)) * 0.5 +
        Math.cos(u * 4.0 - v * 3.0) * 0.3;
      const blade = hash2(x * 2.3, y * 1.1) - 0.5;
      heightField[y * size + x] = 0.5 + patch * 0.18 + blade * 0.35;

      const r = 82 + patch * 16 + blade * 20;
      const g = 142 + patch * 22 + blade * 24;
      const b = 46 + patch * 10 + blade * 14;

      const idx = (y * size + x) * 4;
      d[idx] = Math.max(0, Math.min(255, r));
      d[idx + 1] = Math.max(0, Math.min(255, g));
      d[idx + 2] = Math.max(0, Math.min(255, b));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const norCanvas = document.createElement('canvas');
  norCanvas.width = size;
  norCanvas.height = size;
  const nCtx = norCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heightField[y * size + ((x - 1 + size) % size)];
      const hR = heightField[y * size + ((x + 1) % size)];
      const hD = heightField[((y - 1 + size) % size) * size + x];
      const hU = heightField[((y + 1) % size) * size + x];

      const nx = (hL - hR) * 2.2;
      const ny = (hD - hU) * 2.2;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rough = Math.round((0.84 + (hash2(x + 31, y + 17) - 0.5) * 0.14) * 255);
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    diff: configureRepeatingTexture(new THREE.CanvasTexture(diffCanvas), 26, true, maxAnisotropy),
    nor: configureRepeatingTexture(new THREE.CanvasTexture(norCanvas), 26, false, maxAnisotropy),
    rough: configureRepeatingTexture(new THREE.CanvasTexture(roughCanvas), 26, false, maxAnisotropy),
  };
}

function createBarkTexture(maxAnisotropy) {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6d5743';
  ctx.fillRect(0, 0, w, h);

  // Horizontal palm trunk growth rings + vertical fibrous streaks
  for (let y = 0; y < h; y += 10) {
    ctx.fillStyle = y % 20 === 0 ? 'rgba(42, 31, 22, 0.38)' : 'rgba(155, 132, 106, 0.25)';
    ctx.fillRect(0, y, w, 3);
  }
  for (let i = 0; i < 240; i++) {
    const x = Math.floor(hash2(i, 3) * w);
    const y = Math.floor(hash2(i, 9) * h);
    const len = 10 + Math.floor(hash2(i, 15) * 28);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(38, 28, 19, 0.25)' : 'rgba(130, 108, 86, 0.22)';
    ctx.fillRect(x, y, 2, len);
  }
  return configureRepeatingTexture(new THREE.CanvasTexture(canvas), 1, true, maxAnisotropy);
}

function createFoliageTexture(maxAnisotropy) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#365e22');
  grad.addColorStop(0.55, '#4d7f2c');
  grad.addColorStop(1, '#6c9c38');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Fine leaf veins
  ctx.strokeStyle = 'rgba(28, 52, 16, 0.24)';
  ctx.lineWidth = 1.5;
  for (let x = 0; x < size; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 3, size);
    ctx.stroke();
  }
  return configureRepeatingTexture(new THREE.CanvasTexture(canvas), 1, true, maxAnisotropy);
}

/**
 * Loads scanned PBR maps from public/textures/ (JPG via TextureLoader, EXR via EXRLoader)
 * with graceful procedural fallback if any map fails to load.
 */
async function loadTerrainTextures(renderer) {
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const texLoader = new THREE.TextureLoader();
  const fileLoader = new THREE.FileLoader();
  fileLoader.setResponseType('arraybuffer');
  const exrLoader = new EXRLoader();

  const sand = createProceduralSandTextures(maxAniso);
  const grass = createProceduralGrassTextures(maxAniso);

  async function safeLoadImage(url, isSRGB, repeat, fallbackTex) {
    if (!url) return fallbackTex;
    try {
      const tex = await texLoader.loadAsync(url);
      return configureRepeatingTexture(tex, repeat, isSRGB, maxAniso);
    } catch {
      return fallbackTex;
    }
  }

  // Safely parses EXR via ArrayBuffer and converts to an anisotropic mipmapped RGBA8 DataTexture
  // Eliminates distance normal-map Nyquist sparkle AND single-channel RedFormat roughness=0 bugs!
  async function safeLoadEXR(url, repeat, isRoughnessMap, fallbackLoader) {
    if (!url) return fallbackLoader();
    try {
      const buffer = await fileLoader.loadAsync(url);
      const texData = exrLoader.parse(buffer);
      if (!texData || !texData.data) return fallbackLoader();

      const w = texData.width;
      const h = texData.height;
      const src = texData.data;
      const isHalf = texData.type === THREE.HalfFloatType;
      const channels = Math.round(src.length / (w * h));
      const rgba = new Uint8Array(w * h * 4);

      const readVal = (idx) => (isHalf ? THREE.DataUtils.fromHalfFloat(src[idx]) : src[idx]);

      for (let i = 0; i < w * h; i++) {
        const sIdx = i * channels;
        const dIdx = i * 4;
        if (isRoughnessMap || channels === 1) {
          const raw = readVal(sIdx);
          const calibrated = THREE.MathUtils.clamp(0.72 + raw * 0.26, 0.70, 0.98);
          const b = Math.round(calibrated * 255);
          rgba[dIdx] = b;
          rgba[dIdx + 1] = b;
          rgba[dIdx + 2] = b;
          rgba[dIdx + 3] = 255;
        } else {
          // Linear OpenEXR normal map [0..1] -> RGBA8 with full trilinear mipmaps
          const r = THREE.MathUtils.clamp(readVal(sIdx), 0, 1);
          const g = THREE.MathUtils.clamp(readVal(sIdx + 1), 0, 1);
          const b = channels >= 3 ? THREE.MathUtils.clamp(readVal(sIdx + 2), 0, 1) : 1.0;
          rgba[dIdx] = Math.round(r * 255);
          rgba[dIdx + 1] = Math.round(g * 255);
          rgba[dIdx + 2] = Math.round(b * 255);
          rgba[dIdx + 3] = 255;
        }
      }

      const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = maxAniso;
      tex.flipY = true;
      return configureRepeatingTexture(tex, repeat, false, maxAniso);
    } catch {
      return fallbackLoader();
    }
  }

  // Converts a real scanned specular/displacement PNG into a calibrated PBR roughness CanvasTexture
  async function buildRoughnessFromScannedPng(pngUrl, repeat, invertSpec, fallbackTex) {
    try {
      const baseTex = await texLoader.loadAsync(pngUrl);
      const img = baseTex.image;
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);
      const imgData = ctx.getImageData(0, 0, size, size);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] / 255;
        const rough = invertSpec
          ? THREE.MathUtils.clamp(0.96 - v * 0.45, 0.42, 0.98)
          : THREE.MathUtils.clamp(0.72 + (0.5 - v) * 0.34, 0.48, 0.98);
        const byteVal = Math.round(rough * 255);
        d[i] = byteVal;
        d[i + 1] = byteVal;
        d[i + 2] = byteVal;
      }
      ctx.putImageData(imgData, 0, 0);
      baseTex.dispose();
      return configureRepeatingTexture(new THREE.CanvasTexture(canvas), repeat, false, maxAniso);
    } catch {
      return fallbackTex;
    }
  }

  const [rockDiff, rockNor, rockRough, trailDiff, trailNor, trailRough] = await Promise.all([
    safeLoadImage(SCANNED_TEXTURES.rockDiff, true, 18, sand.diff),
    safeLoadEXR(SCANNED_TEXTURES.rockNor, 18, false, () => Promise.resolve(sand.nor)),
    safeLoadEXR(SCANNED_TEXTURES.rockRoughExr, 18, true, () =>
      buildRoughnessFromScannedPng(SCANNED_TEXTURES.rockSpecPng, 18, true, sand.rough)
    ),
    safeLoadImage(SCANNED_TEXTURES.trailDiff, true, 22, grass.diff),
    safeLoadEXR(SCANNED_TEXTURES.trailNor, 22, false, () => Promise.resolve(grass.nor)),
    safeLoadEXR(SCANNED_TEXTURES.trailRoughExr, 22, true, () =>
      buildRoughnessFromScannedPng(SCANNED_TEXTURES.trailDispPng, 22, false, grass.rough)
    ),
  ]);

  return {
    sand,
    grass,
    rock: { diff: rockDiff, nor: rockNor, rough: rockRough },
    trail: { diff: trailDiff, nor: trailNor, rough: trailRough },
    barkDiff: createBarkTexture(maxAniso),
    foliageDiff: createFoliageTexture(maxAniso),
  };
}

/**
 * Creates a MeshStandardMaterial enhanced via onBeforeCompile to splat-blend
 * Sand (wet & dry), Rocky Trail (real PBR), Tropical Grass, and Cliff Rock (real PBR)
 * based on world elevation, terrain slope, and organic FBM noise while keeping
 * full Three.js PBR shadows, PMREM IBL, normal mapping, and FogExp2.
 */
function createIslandTerrainMaterial(textures, wetUniform) {
  const material = new THREE.MeshStandardMaterial({
    map: textures.rock.diff,
    normalMap: textures.rock.nor,
    roughnessMap: textures.rock.rough,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 1.0,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSandDiff = { value: textures.sand.diff };
    shader.uniforms.uSandNor = { value: textures.sand.nor };
    shader.uniforms.uSandRough = { value: textures.sand.rough };
    shader.uniforms.uGrassDiff = { value: textures.grass.diff };
    shader.uniforms.uGrassNor = { value: textures.grass.nor };
    shader.uniforms.uGrassRough = { value: textures.grass.rough };
    shader.uniforms.uTrailDiff = { value: textures.trail.diff };
    shader.uniforms.uTrailNor = { value: textures.trail.nor };
    shader.uniforms.uTrailRough = { value: textures.trail.rough };
    shader.uniforms.uPostWaveWet = wetUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uSandDiff;
        uniform sampler2D uSandNor;
        uniform sampler2D uSandRough;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uGrassRough;
        uniform sampler2D uTrailDiff;
        uniform sampler2D uTrailNor;
        uniform sampler2D uTrailRough;
        uniform float uPostWaveWet;

        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        float tHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float tNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
            mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void computeBiomeWeights(
          vec3 worldPos,
          vec3 worldNor,
          out float wSand,
          out float wTrail,
          out float wGrass,
          out float wRock,
          out float wetFactor,
          out float macroVar
        ) {
          float h = worldPos.y;
          float slope = 1.0 - clamp(worldNor.y, 0.0, 1.0);
          float n1 = tNoise(worldPos.xz * 0.065);
          float n2 = tNoise(worldPos.xz * 0.19 + vec2(17.3, 9.1));
          float jitter = (n1 - 0.5) * 1.15 + (n2 - 0.5) * 0.45;
          macroVar = n1 * 0.65 + n2 * 0.35;

          // Steep cliff risers & upper crags -> Stylized Grey Cliff Rock (rocky_terrain_02)
          float cliffBySlope = smoothstep(0.17, 0.34, slope + (n2 - 0.5) * 0.06);
          float highCrag = smoothstep(16.5, 20.5, h + jitter);
          wRock = clamp(max(cliffBySlope, highCrag * 0.72), 0.0, 1.0);

          float remain = 1.0 - wRock;

          // Wide coastal sandy bay & front islets -> Bright Golden Beach Sand
          float sandMask = 1.0 - smoothstep(2.65, 3.85, h + jitter * 0.45);
          wSand = sandMask * remain;

          float inlandRemain = remain - wSand;

          // Thin subtle path transition between sand and stepped lush green grass hills
          float coastalBelt = smoothstep(2.6, 3.2, h + jitter * 0.4) * (1.0 - smoothstep(3.4, 4.4, h + jitter * 0.4));
          float trailPatch = smoothstep(0.76, 0.94, n1 * 0.55 + slope * 0.9);
          float trailRatio = clamp(max(coastalBelt * 0.38, trailPatch * 0.32), 0.0, 1.0);

          wTrail = inlandRemain * trailRatio;
          wGrass = max(0.0, inlandRemain - wTrail);

          // Wet sand darkening & gloss along surf line, expanding across flooded low beach after tsunami
          float wetTop = mix(0.68, 4.6, uPostWaveWet);
          wetFactor = (1.0 - smoothstep(-0.15, wetTop, h + (n2 - 0.5) * 0.35)) * smoothstep(0.15, 0.7, wSand + wRock * 0.5);
        }
        `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float wSand, wTrail, wGrass, wRock, wetFactor, macroVar;
        computeBiomeWeights(vTerrainWorldPos, normalize(vTerrainWorldNormal), wSand, wTrail, wGrass, wRock, wetFactor, macroVar);

        // Dual-scale world-projected UVs eliminate texture tiling artifacts
        vec2 uvFine = vTerrainWorldPos.xz * 0.115;
        vec2 uvMacro = vTerrainWorldPos.xz * 0.033 + vec2(0.37, 0.61);

        // Only sample biome texture sets that actually contribute (16 -> ~4-6 fetches per pixel)
        vec3 blendedAlbedo = vec3(0.0);
        if (wSand > 0.004) {
          vec3 sandCol = mix(texture2D(uSandDiff, uvFine * 1.15).rgb, texture2D(uSandDiff, uvMacro).rgb, 0.35);
          blendedAlbedo += sandCol * wSand;
        }
        if (wTrail > 0.004) {
          vec3 trailCol = mix(texture2D(uTrailDiff, uvFine).rgb, texture2D(uTrailDiff, uvMacro).rgb, 0.35);
          blendedAlbedo += trailCol * wTrail;
        }
        if (wGrass > 0.004) {
          vec3 grassCol = mix(texture2D(uGrassDiff, uvFine).rgb, texture2D(uGrassDiff, uvMacro).rgb, 0.42);
          // Subtle sun-kissed variation across grassy hills
          grassCol *= mix(0.84, 1.14, macroVar);
          blendedAlbedo += grassCol * wGrass;
        }
        if (wRock > 0.004) {
          vec3 rockCol = mix(texture2D(map, uvFine * 0.85).rgb, texture2D(map, uvMacro * 0.9).rgb, 0.38);
          blendedAlbedo += rockCol * wRock;
        }
        // Wet shoreline sand/rock darkens realistically from water saturation
        blendedAlbedo *= mix(1.0, 0.50, wetFactor);

        diffuseColor.rgb *= blendedAlbedo;
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float blendedRough = 0.0;
        if (wSand > 0.004) blendedRough += texture2D(uSandRough, uvFine * 1.15).r * wSand;
        if (wTrail > 0.004) blendedRough += texture2D(uTrailRough, uvFine).r * wTrail;
        if (wGrass > 0.004) blendedRough += texture2D(uGrassRough, uvFine).r * wGrass;
        if (wRock > 0.004) blendedRough += texture2D(roughnessMap, uvFine * 0.85).r * wRock;

        // Wet sand drops roughness after tsunami recedes for subtle sky/light reflection
        float wetRough = mix(0.58, 0.24, uPostWaveWet);
        float roughnessFactor = roughness * mix(clamp(blendedRough, 0.76, 0.98), wetRough, wetFactor);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec3 mapN = vec3(0.0);
        if (wSand > 0.004) mapN += (texture2D(uSandNor, uvFine * 1.15).xyz * 2.0 - 1.0) * wSand;
        if (wTrail > 0.004) mapN += (texture2D(uTrailNor, uvFine).xyz * 2.0 - 1.0) * wTrail;
        if (wGrass > 0.004) mapN += (texture2D(uGrassNor, uvFine).xyz * 2.0 - 1.0) * wGrass;
        if (wRock > 0.004) mapN += (texture2D(normalMap, uvFine * 0.85).xyz * 2.0 - 1.0) * wRock;
        mapN = normalize(length(mapN) > 1e-5 ? mapN : vec3(0.0, 0.0, 1.0));
        mapN.xy *= normalScale * mix(1.0, 0.45, wetFactor);
        normal = normalize(tbn * mapN);
        `
      );
  };

  material.customProgramCacheKey = () => 'island-multibiome-pbr-v1';
  return material;
}

// ============================================================================
// Procedural Fallback 3D Geometries for InstancedMesh (Palms, Trees, Bushes, Rocks)
// Built with deep roots below y = 0 so trunks/bases NEVER float on slopes
// ============================================================================

// Helper to stamp subtle AO & sun-gradient vertex colors onto foliage geometries
function applyFoliageVertexColors(geometry, lowColorHex, highColorHex, minY, maxY) {
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const lowC = new THREE.Color(lowColorHex);
  const highC = new THREE.Color(highColorHex);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const tY = THREE.MathUtils.clamp((y - minY) / Math.max(0.01, maxY - minY), 0, 1);
    const radial = Math.min(1, Math.hypot(x, z) * 0.32);
    const shade = THREE.MathUtils.clamp(tY * 0.72 + radial * 0.28, 0, 1);
    tmp.copy(lowC).lerp(highC, shade);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function buildProceduralPalmGeometries() {
  // 1. Curved segmented coconut palm trunk (root starts at y = -0.65m below ground!)
  const trunkSegs = 11;
  const radialSegs = 9;
  const trunkParts = [];

  let prevX = 0;
  let prevY = -0.65;
  const totalHeight = 7.4;

  for (let i = 0; i < trunkSegs; i++) {
    const t0 = i / trunkSegs;
    const t1 = (i + 1) / trunkSegs;
    const y0 = -0.65 + t0 * (totalHeight + 0.65);
    const y1 = -0.65 + t1 * (totalHeight + 0.65);
    // Natural coastal wind lean curve
    const x0 = Math.pow(Math.max(0, t0), 1.65) * 1.35;
    const x1 = Math.pow(Math.max(0, t1), 1.65) * 1.35;

    const rBottom = THREE.MathUtils.lerp(0.34, 0.14, t0) * (i === 0 ? 1.28 : 1.0);
    const rTop = THREE.MathUtils.lerp(0.34, 0.13, t1);

    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const cyl = new THREE.CylinderGeometry(rTop, rBottom, segLen + 0.04, radialSegs, 1);
    const angle = Math.atan2(x1 - x0, y1 - y0);
    cyl.rotateZ(-angle);
    cyl.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
    trunkParts.push(cyl);

    prevX = x1;
    prevY = y1;
  }

  // Add 3 coconuts tucked under the crown apex
  for (let c = 0; c < 3; c++) {
    const ang = (c / 3) * Math.PI * 2 + 0.4;
    const nut = new THREE.SphereGeometry(0.15, 7, 6);
    nut.scale(0.9, 1.15, 0.9);
    nut.translate(prevX + Math.cos(ang) * 0.18, prevY - 0.16, Math.sin(ang) * 0.18);
    trunkParts.push(nut);
  }

  const trunkGeo = mergeGeometries(trunkParts, false);
  trunkGeo.computeVertexNormals();

  // 2. Lush 3-tier feathery palm frond crown (15 fronds x 14 overlapping V-folded leaflets)
  const frondParts = [];
  const crownX = prevX;
  const crownY = prevY - 0.04;
  const tiers = [
    { count: 5, pitchBase: 0.46, droop: 1.15, length: 2.85, yOff: 0.14, phase: 0.2 },
    { count: 6, pitchBase: 0.18, droop: 1.55, length: 3.35, yOff: 0.04, phase: 0.0 },
    { count: 5, pitchBase: -0.08, droop: 1.85, length: 2.75, yOff: -0.08, phase: 0.52 },
  ];

  for (const tier of tiers) {
    for (let f = 0; f < tier.count; f++) {
      const azim = (f / tier.count) * Math.PI * 2 + tier.phase;
      const spineSegs = 7;
      const leafletsPerSide = 14;

      for (let s = 0; s < leafletsPerSide; s++) {
        const u = (s + 0.45) / leafletsPerSide;
        const dist = u * tier.length;
        const archY =
          Math.sin(u * Math.PI * 0.55) * tier.pitchBase * 1.4 - Math.pow(u, 1.85) * tier.droop;
        const tangentSlope =
          Math.cos(u * Math.PI * 0.55) * tier.pitchBase * 0.7 -
          1.85 * Math.pow(Math.max(0.001, u), 0.85) * tier.droop * 0.35;

        const leafEnvelope = Math.sin(Math.pow(u, 0.6) * Math.PI);
        const leafLen = (0.34 + 0.88 * leafEnvelope) * 1.02;
        const leafWidth = 0.11 + 0.085 * leafEnvelope;

        for (const side of [-1, 1]) {
          const blade = new THREE.PlaneGeometry(leafWidth, leafLen, 1, 2);
          const pos = blade.attributes.position;
          for (let k = 0; k < pos.count; k++) {
            const bx = pos.getX(k);
            const ly = Math.max(0, pos.getY(k) + leafLen * 0.5);
            const lt = Math.min(1, ly / leafLen);
            // Taper leaflet to a natural pointed palm tip
            const widthTaper = 1.0 - Math.pow(lt, 1.45) * 0.88;
            pos.setX(k, bx * widthTaper);
            pos.setY(k, ly);
            pos.setZ(k, -Math.pow(lt, 2.0) * 0.24);
          }
          blade.computeVertexNormals();

          const localFrame = new THREE.Object3D();
          localFrame.position.set(
            crownX + Math.cos(azim) * dist,
            crownY + tier.yOff + archY,
            Math.sin(azim) * dist
          );
          localFrame.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -azim);
          localFrame.rotateZ(tangentSlope * 0.45);
          localFrame.rotateX(side * 1.02);
          localFrame.rotateZ(-0.38);
          localFrame.updateMatrix();

          blade.applyMatrix4(localFrame.matrix);
          frondParts.push(blade);
        }
      }

      // Slim central rachis (midrib) of the frond
      for (let r = 0; r < spineSegs; r++) {
        const u0 = r / spineSegs;
        const u1 = (r + 1) / spineSegs;
        const d0 = u0 * tier.length;
        const d1 = u1 * tier.length;
        const y0 =
          Math.sin(u0 * Math.PI * 0.55) * tier.pitchBase * 1.4 - Math.pow(u0, 1.85) * tier.droop;
        const y1 =
          Math.sin(u1 * Math.PI * 0.55) * tier.pitchBase * 1.4 - Math.pow(u1, 1.85) * tier.droop;

        const p0 = new THREE.Vector3(
          crownX + Math.cos(azim) * d0,
          crownY + tier.yOff + y0,
          Math.sin(azim) * d0
        );
        const p1 = new THREE.Vector3(
          crownX + Math.cos(azim) * d1,
          crownY + tier.yOff + y1,
          Math.sin(azim) * d1
        );
        const segVec = new THREE.Vector3().subVectors(p1, p0);
        const len = segVec.length();
        const rib = new THREE.CylinderGeometry(
          THREE.MathUtils.lerp(0.05, 0.012, u1),
          THREE.MathUtils.lerp(0.05, 0.012, u0),
          len + 0.02,
          4,
          1,
          true
        );
        const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          segVec.clone().normalize()
        );
        rib.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
        frondParts.push(rib);
      }
    }
  }

  const canopyGeo = mergeGeometries(frondParts, false);
  canopyGeo.computeVertexNormals();
  applyFoliageVertexColors(canopyGeo, 0x5c8c34, 0xc0e682, 5.4, 8.6);

  return { trunkGeo, canopyGeo };
}

function buildProceduralBroadleafGeometries() {
  // Trunk + 3 primary branches, rooted deeply down to y = -0.65m
  const trunkParts = [];
  const mainTrunk = new THREE.CylinderGeometry(0.18, 0.36, 3.85, 8, 3);
  mainTrunk.translate(0, 1.28, 0); // spans -0.645 .. +3.205
  trunkParts.push(mainTrunk);

  const branches = [
    { rx: 0.42, rz: -0.35, y: 2.55, len: 1.65 },
    { rx: -0.38, rz: 0.44, y: 2.75, len: 1.55 },
    { rx: 0.12, rz: 0.48, y: 2.95, len: 1.45 },
  ];
  for (const b of branches) {
    const br = new THREE.CylinderGeometry(0.07, 0.14, b.len, 6, 1);
    br.translate(0, b.len * 0.5, 0);
    br.rotateX(b.rx);
    br.rotateZ(b.rz);
    br.translate(0, b.y, 0);
    trunkParts.push(br);
  }
  const trunkGeo = mergeGeometries(trunkParts, false);
  trunkGeo.computeVertexNormals();

  // Sculpted organic foliage puffs with subtle noise displacement
  const puffDefs = [
    { x: 0.0, y: 4.35, z: 0.0, rx: 1.85, ry: 1.35, rz: 1.85 },
    { x: 1.05, y: 3.75, z: 0.65, rx: 1.35, ry: 1.05, rz: 1.35 },
    { x: -1.0, y: 3.85, z: 0.55, rx: 1.3, ry: 1.05, rz: 1.25 },
    { x: 0.15, y: 3.7, z: -1.05, rx: 1.4, ry: 1.0, rz: 1.3 },
    { x: -0.45, y: 4.85, z: -0.3, rx: 1.25, ry: 1.0, rz: 1.25 },
  ];

  const canopyParts = [];
  for (let p = 0; p < puffDefs.length; p++) {
    const d = puffDefs[p];
    const ico = new THREE.IcosahedronGeometry(1.0, 2);
    const pos = ico.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const bump = 0.86 + 0.26 * valueNoise2D(vx * 2.4 + p * 7.1, vz * 2.4 + vy * 2.1);
      pos.setXYZ(i, vx * d.rx * bump + d.x, vy * d.ry * bump + d.y, vz * d.rz * bump + d.z);
    }
    ico.computeVertexNormals();
    canopyParts.push(ico);
  }

  const canopyGeo = mergeGeometries(canopyParts, false);
  canopyGeo.computeVertexNormals();
  applyFoliageVertexColors(canopyGeo, 0x4e7a30, 0xaddb74, 2.7, 5.9);
  return { trunkGeo, canopyGeo };
}

function buildProceduralBushGeometry() {
  // Multi-blade tropical fern/shrub cluster rooted at y = -0.20m
  const parts = [];
  const layers = [
    { count: 8, tilt: 0.88, len: 1.08, width: 0.28, yBase: -0.18, phase: 0.0 },
    { count: 6, tilt: 0.48, len: 0.88, width: 0.24, yBase: -0.14, phase: 0.45 },
  ];

  for (const layer of layers) {
    for (let i = 0; i < layer.count; i++) {
      const ang = (i / layer.count) * Math.PI * 2 + layer.phase;
      const blade = new THREE.PlaneGeometry(layer.width, layer.len, 2, 4);
      const pos = blade.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const bx = pos.getX(k);
        const by = Math.max(0, pos.getY(k) + layer.len * 0.5); // strictly >= 0 .. len
        const t = Math.min(1, Math.max(0, by / layer.len));
        // Taper tip & base, arch gracefully outward
        const taper = Math.sin(Math.pow(t, 0.65) * Math.PI * 0.96) + 0.12 * (1.0 - t);
        pos.setX(k, bx * taper);
        pos.setY(k, by);
        pos.setZ(k, Math.pow(t, 1.9) * 0.36 + Math.abs(bx) * 0.18);
      }
      blade.computeVertexNormals();
      blade.rotateX(layer.tilt);
      blade.rotateY(ang);
      blade.translate(0, layer.yBase, 0);
      parts.push(blade);
    }
  }

  const bushGeo = mergeGeometries(parts, false);
  bushGeo.computeVertexNormals();
  applyFoliageVertexColors(bushGeo, 0x4b752d, 0xb4e478, -0.15, 0.95);
  return bushGeo;
}

function buildProceduralRockGeometry() {
  // Faceted coastal boulder with flattened skirt below y = 0 so it sits embedded in slopes
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = fbm2D(x * 1.65 + 4.2, z * 1.65 + y * 1.4, 3);
    const facet = 0.84 + n1 * 0.32;
    x *= facet * 1.22;
    z *= facet * 1.05;
    y *= facet * 0.78;

    // Pull bottom vertices slightly flat & below y = 0 (-0.45m) so boulders never hover
    if (y < 0) {
      y = y * 0.58 - 0.12;
    } else {
      y += 0.22;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Attempts to load a .glb/.gltf model via GLTFLoader when a scanned file path exists;
 * otherwise returns the procedural fallback geometry cleanly with zero 404 requests.
 */
async function loadModelGeometryOrFallback(gltfLoader, url, fallbackBuilder) {
  if (!url) {
    return fallbackBuilder();
  }
  try {
    const gltf = await gltfLoader.loadAsync(url);
    const meshes = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((child) => {
      if (child.isMesh && child.geometry) {
        const cloned = child.geometry.clone();
        cloned.applyMatrix4(child.matrixWorld);
        meshes.push(cloned);
      }
    });
    if (meshes.length === 0) return fallbackBuilder();
    const merged = mergeGeometries(meshes, false);
    merged.computeBoundingBox();
    // Anchor base slightly below y = 0 (-0.15m) so loaded GLTF sits grounded on slopes
    const minY = merged.boundingBox.min.y;
    merged.translate(0, -minY - 0.15, 0);
    merged.computeVertexNormals();
    return merged;
  } catch (err) {
    console.warn(`[island] GLTFLoader fallback for ${url}:`, err);
    return fallbackBuilder();
  }
}

// ============================================================================
// Exact Barycentric Triangle Height Sampler on the Built Terrain Mesh
// Guarantees 0.0001m precision match with actual rendered terrain triangles!
// ============================================================================

function createExactMeshHeightSampler(heightGrid, segments, totalSize) {
  const half = totalSize * 0.5;
  const cellSize = totalSize / segments;
  const stride = segments + 1;

  return function getExactMeshHeight(x, z) {
    const gx = (x + half) / cellSize;
    const gz = (z + half) / cellSize;
    if (gx < 0 || gx >= segments || gz < 0 || gz >= segments) {
      return getTerrainHeight(x, z);
    }

    const ix = Math.min(segments - 1, Math.floor(gx));
    const iz = Math.min(segments - 1, Math.floor(gz));
    const fx = gx - ix;
    const fz = gz - iz;

    // Three.js PlaneGeometry splits cell (ix, iz) along diagonal from (1,0) [B] to (0,1) [C]:
    // Triangle 1: A(0,0), C(0,1), B(1,0) when fx + fz <= 1
    // Triangle 2: C(0,1), D(1,1), B(1,0) when fx + fz > 1
    const hA = heightGrid[iz * stride + ix];
    const hB = heightGrid[iz * stride + (ix + 1)];
    const hC = heightGrid[(iz + 1) * stride + ix];
    const hD = heightGrid[(iz + 1) * stride + (ix + 1)];

    if (fx + fz <= 1.0) {
      return hA + fx * (hB - hA) + fz * (hC - hA);
    } else {
      return hD + (1.0 - fx) * (hC - hD) + (1.0 - fz) * (hB - hD);
    }
  };
}

export async function createIslandSystem(scene, renderer, onProgress, extraClearances = []) {
  if (onProgress) onProgress('Đang nạp texture PBR & dựng địa hình đảo...');
  const textures = await loadTerrainTextures(renderer);

  // Build high-detail island terrain geometry
  const terrainGeo = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS
  );
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position;
  const heightGrid = new Float32Array(posAttr.count);

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = getTerrainHeight(x, z);
    posAttr.setY(i, y);
    heightGrid[i] = y;
  }
  terrainGeo.computeVertexNormals();

  const getExactMeshHeight = createExactMeshHeightSampler(
    heightGrid,
    TERRAIN_SEGMENTS,
    TERRAIN_SIZE
  );

  const wetUniform = { value: 0.0 };
  const terrainMat = createIslandTerrainMaterial(textures, wetUniform);
  const islandMesh = new THREE.Mesh(terrainGeo, terrainMat);
  islandMesh.castShadow = true;
  islandMesh.receiveShadow = true;
  scene.add(islandMesh);

  // Load models via GLTFLoader (or use procedural fallback geometries when public/models/ is empty)
  if (onProgress) onProgress('Đang dựng hệ sinh thái cây cối & đá bằng InstancedMesh...');
  const gltfLoader = new GLTFLoader();

  const palmFallback = buildProceduralPalmGeometries();
  const broadleafFallback = buildProceduralBroadleafGeometries();

  const [customPalmGeo, customBroadleafGeo, bushGeo, rockGeo] = await Promise.all([
    SCANNED_MODELS.palm
      ? loadModelGeometryOrFallback(gltfLoader, SCANNED_MODELS.palm, () => null)
      : Promise.resolve(null),
    SCANNED_MODELS.broadleaf
      ? loadModelGeometryOrFallback(gltfLoader, SCANNED_MODELS.broadleaf, () => null)
      : Promise.resolve(null),
    loadModelGeometryOrFallback(gltfLoader, SCANNED_MODELS.bush, buildProceduralBushGeometry),
    loadModelGeometryOrFallback(gltfLoader, SCANNED_MODELS.rock, buildProceduralRockGeometry),
  ]);

  // Materials for vegetation & boulders
  const barkMat = new THREE.MeshStandardMaterial({
    map: textures.barkDiff,
    roughness: 0.88,
    metalness: 0.0,
  });

  const palmLeafMat = new THREE.MeshStandardMaterial({
    map: textures.foliageDiff,
    vertexColors: true,
    roughness: 0.64,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const broadleafMat = new THREE.MeshStandardMaterial({
    map: textures.foliageDiff,
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.0,
  });

  const bushMat = new THREE.MeshStandardMaterial({
    map: textures.foliageDiff,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const rockMat = new THREE.MeshStandardMaterial({
    map: textures.rock.diff,
    normalMap: textures.rock.nor,
    roughnessMap: textures.rock.rough,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.92,
    metalness: 0.0,
  });

  // Deterministic pseudo-random generator for natural, non-overlapping placement
  let seed = 133742;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);

  // Sample exact lowest height across footprint radius so bases never show air gaps on slopes
  function getGroundedY(x, z, footprintRadius, sinkDepth = 0.06) {
    const hCenter = getExactMeshHeight(x, z);
    const h1 = getExactMeshHeight(x + footprintRadius, z);
    const h2 = getExactMeshHeight(x - footprintRadius, z);
    const h3 = getExactMeshHeight(x, z + footprintRadius);
    const h4 = getExactMeshHeight(x, z - footprintRadius);
    const minEdge = Math.min(hCenter, h1, h2, h3, h4);
    // Blend 65% center + 35% downhill edge minus sinkDepth (paired with deep geometry root skirt)
    return hCenter * 0.65 + minEdge * 0.35 - sinkDepth;
  }

  function isInsideBuildingSite(x, z, extraMargin = 1.5) {
    for (const site of Object.values(BUILDING_SITES)) {
      if (Math.hypot(x - site.x, z - site.z) < site.flatRadius + extraMargin) {
        return true;
      }
    }
    for (let i = 0; i < extraClearances.length; i++) {
      const c = extraClearances[i];
      if (Math.hypot(x - c.x, z - c.z) < c.r + extraMargin) {
        return true;
      }
    }
    return false;
  }

  const occupiedTrees = [];
  function isClearOfTrees(x, z, minDist) {
    if (isInsideBuildingSite(x, z, 2.4)) return false;
    for (let i = 0; i < occupiedTrees.length; i++) {
      const t = occupiedTrees[i];
      const dx = t.x - x;
      const dz = t.z - z;
      if (dx * dx + dz * dz < minDist * minDist) return false;
    }
    return true;
  }

  // Precompute tsunami travel direction (-0.6, -0.8) for terrain-conforming tree fall poses
  const tsuDirX = -0.6;
  const tsuDirZ = -0.8;

  // Builds a quaternion where local +Y lies flush along the 3D terrain chord and local +X (palm curve) lies sideways along the contour
  function computeTerrainFallenPose(x0, z0, scaleVec, jitter, curveSide) {
    const s = scaleVec.y;
    // Slight organic spread around tsunami travel direction
    const spread = jitter * 0.42;
    const cosS = Math.cos(spread);
    const sinS = Math.sin(spread);
    const fx = tsuDirX * cosS - tsuDirZ * sinS;
    const fz = tsuDirX * sinS + tsuDirZ * cosS;

    const h0 = getExactMeshHeight(x0, z0);
    const rootLiftY = h0 + 0.34 * s;
    const midDist = 3.5 * s;
    const tipDist = 6.8 * s;

    const hMid = getExactMeshHeight(x0 + fx * midDist, z0 + fz * midDist);
    const hTip = getExactMeshHeight(x0 + fx * tipDist, z0 + fz * tipDist);

    // Clear both convex mid-slope humps and crown frond thickness so trunk & fronds rest flush on ground
    const neededAtTipFromMid = rootLiftY + (hMid + 0.46 * s - rootLiftY) * (tipDist / midDist);
    const targetTipY = Math.max(hTip + 0.72 * s, neededAtTipFromMid);

    const yAxis = new THREE.Vector3(fx * tipDist, targetTipY - rootLiftY, fz * tipDist).normalize();
    // Lateral contour vector (perpendicular to fall direction, tilted slightly upward so trunk curve never digs into sand)
    const sideRaw = new THREE.Vector3(-fz * curveSide, 0.22, fx * curveSide).normalize();
    const zAxis = new THREE.Vector3().crossVectors(sideRaw, yAxis).normalize();
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();

    const rotMat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const fallenQuat = new THREE.Quaternion().setFromRotationMatrix(rotMat);
    const fallenPos = new THREE.Vector3(x0 + fx * 0.55 * s, rootLiftY, z0 + fz * 0.55 * s);

    return { fallenQuat, fallenPos, fx, fz };
  }

  // 1. Scatter Coconut Palms across the wide crescent sandy bay, islets & lower terraces
  const palmTransforms = [];
  const palmMeta = [];
  for (let attempt = 0; attempt < 3600 && palmTransforms.length < 126; attempt++) {
    const bu = (rand() - 0.5) * 168.0;
    const bv = -36.0 + rand() * 94.0;
    const wp = bayToWorld(bu, bv);
    const x = wp.x;
    const z = wp.z;
    const h = getExactMeshHeight(x, z);
    if (h < 1.15 || h > 9.4) continue;

    const normal = getTerrainNormal(x, z);
    const slope = 1.0 - normal.y;
    if (slope > 0.25) continue;
    if (!isClearOfTrees(x, z, 3.8)) continue;

    occupiedTrees.push({ x, z });
    const scale = 0.78 + rand() * 0.46;
    const groundedY = getGroundedY(x, z, 0.38 * scale, 0.08);

    dummy.position.set(x, groundedY, z);
    dummy.rotation.set(
      (rand() - 0.5) * 0.12,
      rand() * Math.PI * 2,
      (rand() - 0.5) * 0.12
    );
    dummy.scale.set(scale, scale * (0.92 + rand() * 0.22), scale);
    dummy.updateMatrix();
    const idx = palmTransforms.length;
    palmTransforms.push(dummy.matrix.clone());

    const jitter = (rand() - 0.5) * 0.8;
    const curveSide = idx % 2 === 0 ? 1 : -1;
    const { fallenQuat, fallenPos, fx, fz } = computeTerrainFallenPose(
      x,
      z,
      dummy.scale,
      jitter,
      curveSide
    );
    // ~30% of low fallen beach-edge palms (h < 4.35m) drift out onto the ocean surface without vanishing;
    // remaining fallen palms stay visible on the island; upper palms (> 8.0m) survive upright!
    const canFall = h < 8.0;
    const canSweep = h < 4.35 && (idx * 3) % 10 < 3;

    palmMeta.push({
      baseMatrix: dummy.matrix.clone(),
      pos: dummy.position.clone(),
      groundH: h,
      baseQuat: dummy.quaternion.clone(),
      baseScale: dummy.scale.clone(),
      fallenQuat,
      fallenPos,
      fx,
      fz,
      canFall,
      canSweep,
      hit: false,
      bounced: false,
      swept: false,
      fallProgress: 0,
      angVel: 0,
      driftX: 0,
      driftZ: 0,
      fadeScale: 1,
      sweepSpeed: 5.2 + rand() * 3.4,
    });
  }

  let palmTrunkInst = null;
  let palmCrownInst = null;
  let singlePalmInst = null;

  if (customPalmGeo) {
    const palmMesh = new THREE.InstancedMesh(customPalmGeo, palmLeafMat, palmTransforms.length);
    palmMesh.castShadow = true;
    palmMesh.receiveShadow = true;
    palmTransforms.forEach((m, idx) => palmMesh.setMatrixAt(idx, m));
    palmMesh.instanceMatrix.needsUpdate = true;
    scene.add(palmMesh);
    singlePalmInst = palmMesh;
  } else {
    const palmTrunks = new THREE.InstancedMesh(
      palmFallback.trunkGeo,
      barkMat,
      palmTransforms.length
    );
    const palmCrowns = new THREE.InstancedMesh(
      palmFallback.canopyGeo,
      palmLeafMat,
      palmTransforms.length
    );
    palmTrunks.castShadow = true;
    palmTrunks.receiveShadow = true;
    palmCrowns.castShadow = true;
    palmCrowns.receiveShadow = true;
    const tint = new THREE.Color();
    for (let i = 0; i < palmTransforms.length; i++) {
      palmTrunks.setMatrixAt(i, palmTransforms[i]);
      palmCrowns.setMatrixAt(i, palmTransforms[i]);
      tint.setHSL(0.24 + (rand() - 0.5) * 0.04, 0.38, 0.84 + (rand() - 0.5) * 0.16);
      palmCrowns.setColorAt(i, tint);
    }
    palmTrunks.instanceMatrix.needsUpdate = true;
    palmCrowns.instanceMatrix.needsUpdate = true;
    if (palmCrowns.instanceColor) palmCrowns.instanceColor.needsUpdate = true;
    scene.add(palmTrunks);
    scene.add(palmCrowns);
    palmTrunkInst = palmTrunks;
    palmCrownInst = palmCrowns;
  }

  // 2. Scatter Broadleaf Tropical Highland Trees on stepped green hills
  const treeTransforms = [];
  for (let attempt = 0; attempt < 2600 && treeTransforms.length < 64; attempt++) {
    const bu = (rand() - 0.5) * 168.0;
    const bv = -52.0 + rand() * 76.0;
    const wp = bayToWorld(bu, bv);
    const x = wp.x;
    const z = wp.z;
    const h = getExactMeshHeight(x, z);
    if (h < 4.6 || h > 16.8) continue;

    const normal = getTerrainNormal(x, z);
    const slope = 1.0 - normal.y;
    if (slope > 0.24) continue;
    if (!isClearOfTrees(x, z, 4.6)) continue;

    occupiedTrees.push({ x, z });
    const scale = 0.8 + rand() * 0.52;
    const groundedY = getGroundedY(x, z, 0.42 * scale, 0.1);

    dummy.position.set(x, groundedY, z);
    dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
    dummy.scale.set(scale, scale * (0.9 + rand() * 0.24), scale);
    dummy.updateMatrix();
    treeTransforms.push(dummy.matrix.clone());
  }

  if (customBroadleafGeo) {
    const treeMesh = new THREE.InstancedMesh(customBroadleafGeo, broadleafMat, treeTransforms.length);
    treeMesh.castShadow = true;
    treeMesh.receiveShadow = true;
    treeTransforms.forEach((m, idx) => treeMesh.setMatrixAt(idx, m));
    treeMesh.instanceMatrix.needsUpdate = true;
    scene.add(treeMesh);
  } else {
    const treeTrunks = new THREE.InstancedMesh(
      broadleafFallback.trunkGeo,
      barkMat,
      treeTransforms.length
    );
    const treeCrowns = new THREE.InstancedMesh(
      broadleafFallback.canopyGeo,
      broadleafMat,
      treeTransforms.length
    );
    treeTrunks.castShadow = true;
    treeTrunks.receiveShadow = true;
    treeCrowns.castShadow = true;
    treeCrowns.receiveShadow = true;
    const tint = new THREE.Color();
    for (let i = 0; i < treeTransforms.length; i++) {
      treeTrunks.setMatrixAt(i, treeTransforms[i]);
      treeCrowns.setMatrixAt(i, treeTransforms[i]);
      tint.setHSL(0.25 + (rand() - 0.5) * 0.05, 0.35, 0.82 + (rand() - 0.5) * 0.18);
      treeCrowns.setColorAt(i, tint);
    }
    treeTrunks.instanceMatrix.needsUpdate = true;
    treeCrowns.instanceMatrix.needsUpdate = true;
    if (treeCrowns.instanceColor) treeCrowns.instanceColor.needsUpdate = true;
    scene.add(treeTrunks);
    scene.add(treeCrowns);
  }

  // 3. Scatter Tropical Bushes & Coastal Ferns (with sweep-away metadata for low coastal bushes)
  const bushMatrices = [];
  const bushMeta = [];
  for (let attempt = 0; attempt < 4200 && bushMatrices.length < 340; attempt++) {
    const bu = (rand() - 0.5) * 176.0;
    const bv = -48.0 + rand() * 106.0;
    const wp = bayToWorld(bu, bv);
    const x = wp.x;
    const z = wp.z;
    const h = getExactMeshHeight(x, z);
    if (h < 1.35 || h > 16.5) continue;

    const normal = getTerrainNormal(x, z);
    const slope = 1.0 - normal.y;
    if (slope > 0.30) continue;
    if (isInsideBuildingSite(x, z, 0.8)) continue;

    const scale = 0.65 + rand() * 0.75;
    const groundedY = getGroundedY(x, z, 0.35 * scale, 0.07);

    const blendedNormal = upVec.clone().lerp(normal, 0.45).normalize();
    const tiltQuat = new THREE.Quaternion().setFromUnitVectors(upVec, blendedNormal);
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(upVec, rand() * Math.PI * 2);
    dummy.quaternion.multiplyQuaternions(tiltQuat, yawQuat);
    dummy.position.set(x, groundedY, z);
    dummy.scale.set(scale, scale * (0.85 + rand() * 0.3), scale);
    dummy.updateMatrix();

    const idx = bushMatrices.length;
    bushMatrices.push(dummy.matrix.clone());
    // ~30% of low coastal bushes (h < 6.8m) drift out onto the sea without disappearing
    bushMeta.push({
      baseMatrix: dummy.matrix.clone(),
      pos: dummy.position.clone(),
      baseQuat: dummy.quaternion.clone(),
      baseScale: dummy.scale.clone(),
      groundH: h,
      canSweep: h < 6.8 && (idx * 3) % 10 < 3,
      hit: false,
      swept: false,
      driftX: 0,
      driftZ: 0,
      fadeScale: 1,
      sweepSpeed: 6.0 + rand() * 4.2,
    });
  }

  const bushInstanced = new THREE.InstancedMesh(bushGeo, bushMat, bushMatrices.length);
  bushInstanced.castShadow = true;
  bushInstanced.receiveShadow = true;
  for (let i = 0; i < bushMatrices.length; i++) {
    bushInstanced.setMatrixAt(i, bushMatrices[i]);
  }
  bushInstanced.instanceMatrix.needsUpdate = true;
  scene.add(bushInstanced);

  // 4. Scatter Coastal & Cliff Boulders (smaller shoreline stones can sweep out with undertow)
  const rockMatrices = [];
  const rockMeta = [];
  for (let attempt = 0; attempt < 3600 && rockMatrices.length < 155; attempt++) {
    const bu = (rand() - 0.5) * 182.0;
    const bv = -48.0 + rand() * 108.0;
    const wp = bayToWorld(bu, bv);
    const x = wp.x;
    const z = wp.z;
    const h = getExactMeshHeight(x, z);
    if (h < -0.45 || h > 17.0) continue;

    const normal = getTerrainNormal(x, z);
    const slope = 1.0 - normal.y;
    const isShoreRock = h >= -0.45 && h <= 1.85;
    const isCliffRock = slope > 0.16 && slope < 0.62;
    if (!isShoreRock && !isCliffRock && rand() > 0.18) continue;
    if (isInsideBuildingSite(x, z, 1.2)) continue;

    const sx = 0.55 + rand() * 1.45;
    const sy = (0.45 + rand() * 0.95) * (isShoreRock ? 0.85 : 1.05);
    const sz = 0.55 + rand() * 1.35;
    const groundedY = getGroundedY(x, z, Math.max(sx, sz) * 0.5, 0.14 * sy);

    const blendedNormal = upVec.clone().lerp(normal, 0.55).normalize();
    const tiltQuat = new THREE.Quaternion().setFromUnitVectors(upVec, blendedNormal);
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(upVec, rand() * Math.PI * 2);
    dummy.quaternion.multiplyQuaternions(tiltQuat, yawQuat);
    dummy.position.set(x, groundedY, z);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();

    const idx = rockMatrices.length;
    rockMatrices.push(dummy.matrix.clone());
    // ~30% of small/medium beach rocks (h < 3.5m, size < 1.28) shift seaward without disappearing
    rockMeta.push({
      baseMatrix: dummy.matrix.clone(),
      pos: dummy.position.clone(),
      baseQuat: dummy.quaternion.clone(),
      baseScale: dummy.scale.clone(),
      canSweep: h < 3.5 && Math.max(sx, sz) < 1.28 && (idx * 3) % 10 < 3,
      hit: false,
      swept: false,
      driftX: 0,
      driftZ: 0,
      fadeScale: 1,
      sweepSpeed: 3.8 + rand() * 2.8,
    });
  }

  const rockInstanced = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
  rockInstanced.castShadow = true;
  rockInstanced.receiveShadow = true;
  for (let i = 0; i < rockMatrices.length; i++) {
    rockInstanced.setMatrixAt(i, rockMatrices[i]);
  }
  rockInstanced.instanceMatrix.needsUpdate = true;
  scene.add(rockInstanced);

  // 2-Stage Natural Tree Toppling (flush with terrain slope + bounce) & 40-60% Coastal Sweep-Away
  const swayAxis = new THREE.Vector3();
  const swayQuat = new THREE.Quaternion();
  const workQuat = new THREE.Quaternion();
  const workMat = new THREE.Matrix4();
  const workPos = new THREE.Vector3();
  const workScale = new THREE.Vector3();

  function setPalmMatrix(idx, mat) {
    if (singlePalmInst) {
      singlePalmInst.setMatrixAt(idx, mat);
    } else if (palmTrunkInst && palmCrownInst) {
      palmTrunkInst.setMatrixAt(idx, mat);
      palmCrownInst.setMatrixAt(idx, mat);
    }
  }

  let breezeAccum = 0;

  function updateVegetation(dt, elapsedTime, tsunami) {
    if (!tsunami) {
      breezeAccum += dt;
      if (breezeAccum < 1 / 30) return;
      breezeAccum = 0;
    } else {
      breezeAccum = 0;
    }
    const dir = tsunami ? tsunami.dir : { x: -0.6, y: -0.8 };
    const isActiveWave = Boolean(tsunami?.state?.active);
    const recede = tsunami?.state?.recedeFlow || 0;
    let palmDirty = false;
    let bushDirty = false;
    let rockDirty = false;

    swayAxis.set(dir.y, 0, -dir.x).normalize();

    // 1. Coconut Palms: Ambient sea breeze -> Storm bend -> Physical uproot -> Seaward sweep
    for (let i = 0; i < palmMeta.length; i++) {
      const m = palmMeta[i];
      if (m.fadeScale <= 0.001) continue;

      const e = tsunami ? tsunami.evalAt(m.pos.x, m.pos.z) : { h: -10, u: 999 };
      const submerge = e.h - m.pos.y;

      if (m.canFall && isActiveWave && e.u < 2.2 && submerge > 0.75) {
        if (!m.hit) {
          m.hit = true;
          m.angVel = 1.15;
        }
      }

      if (!m.hit) {
        if (isActiveWave) {
          const proximity = 1.0 - THREE.MathUtils.smoothstep(Math.max(0, e.u), 4.0, 95.0);
          const bend =
            (0.08 + 0.14 * proximity) +
            Math.sin(elapsedTime * (5.5 + (i % 4) * 0.7) + i * 1.3) * (0.05 + 0.07 * proximity);
          swayQuat.setFromAxisAngle(swayAxis, bend);
        } else {
          // Gentle tropical breeze sway during calm dawn & aftermath
          const breeze = Math.sin(elapsedTime * (1.35 + (i % 3) * 0.22) + i * 1.15) * 0.032;
          swayQuat.setFromAxisAngle(swayAxis, breeze);
        }
        workQuat.multiplyQuaternions(swayQuat, m.baseQuat);
        workMat.compose(m.pos, workQuat, m.baseScale);
        setPalmMatrix(i, workMat);
        palmDirty = true;
        continue;
      }

      // Stage 2: Uprooting fall trajectory with gravity + water torque and 1 soft ground-slap bounce
      if (m.fallProgress < 1.0 || Math.abs(m.angVel) > 0.02) {
        const accel = 3.4 + 4.4 * Math.sin(Math.max(0.15, Math.min(1.0, m.fallProgress) * 1.45));
        m.angVel += accel * dt;
        m.fallProgress += m.angVel * dt;

        if (m.fallProgress >= 1.0) {
          m.fallProgress = 1.0;
          if (!m.bounced && m.angVel > 0.45) {
            m.bounced = true;
            m.angVel = -m.angVel * 0.24; // Soft organic rebound on hitting sand/grass
          } else {
            m.angVel = 0;
          }
        }
      }

      // Stage 3: Beach-edge palms marked canSweep get pulled out to sea when water recedes!
      if (m.canSweep && m.fallProgress > 0.85 && recede > 0.4) {
        m.swept = true;
      }

      if (m.swept) {
        const driftDist = Math.hypot(m.driftX, m.driftZ);
        const maxDrift = 28 + (i % 5) * 9;
        const brake = Math.max(0.0, 1.0 - driftDist / maxDrift);
        const basePull = recede > 0.1 ? Math.max(recede * 0.85, 3.6) : 1.5;
        const pull = basePull * (m.sweepSpeed / 6.5) * brake;
        m.driftX -= dir.x * pull * dt;
        m.driftZ -= dir.y * pull * dt;

        const wx = m.fallenPos.x + m.driftX;
        const wz = m.fallenPos.z + m.driftZ;
        const gY = getExactMeshHeight(wx, wz);
        const wY = Math.max(0.0, tsunami.surfaceHeight(wx, wz));
        const bob = Math.sin(elapsedTime * 2.8 + i * 1.9) * 0.16;

        workPos.set(wx, Math.max(gY + 0.28, wY + 0.14 + bob), wz);
        // Gentle floating yaw spin on the ocean waves (retained visibly at full scale)
        swayQuat.setFromAxisAngle(upVec, Math.sin(elapsedTime * 0.7 + i) * 0.28);
        workQuat.multiplyQuaternions(swayQuat, m.fallenQuat);
        workScale.copy(m.baseScale);
      } else {
        const p = THREE.MathUtils.clamp(m.fallProgress, 0, 1);
        workPos.lerpVectors(m.pos, m.fallenPos, p);
        workQuat.slerpQuaternions(m.baseQuat, m.fallenQuat, p);
        workScale.copy(m.baseScale);
      }

      workMat.compose(workPos, workQuat, workScale);
      setPalmMatrix(i, workMat);
      palmDirty = true;
    }

    // 2. Bushes / Grass Tufts: ~55% of low coastal bushes wash out to sea & vanish
    for (let i = 0; i < bushMeta.length; i++) {
      const b = bushMeta[i];
      if (b.fadeScale <= 0.001) continue;

      const e = tsunami ? tsunami.evalAt(b.pos.x, b.pos.z) : { h: -10, u: 999 };
      if (isActiveWave && e.u < 2.0 && e.h > b.pos.y + 0.25) {
        b.hit = true;
      }
      if (!b.hit) {
        if (i % 2 === 0) {
          const flutter = Math.sin(elapsedTime * 2.1 + i * 0.9) * 0.045;
          swayQuat.setFromAxisAngle(swayAxis, flutter);
          workQuat.multiplyQuaternions(swayQuat, b.baseQuat);
          workMat.compose(b.pos, workQuat, b.baseScale);
          bushInstanced.setMatrixAt(i, workMat);
          bushDirty = true;
        }
        continue;
      }

      if (b.canSweep && (recede > 0.3 || b.swept)) {
        b.swept = true;
        const driftDist = Math.hypot(b.driftX, b.driftZ);
        const maxDrift = 22 + (i % 5) * 8;
        const brake = Math.max(0.0, 1.0 - driftDist / maxDrift);
        const basePull = recede > 0.1 ? Math.max(recede * 0.95, 4.2) : 1.5;
        const pull = basePull * (b.sweepSpeed / 7.5) * brake;
        b.driftX -= dir.x * pull * dt;
        b.driftZ -= dir.y * pull * dt;

        const wx = b.pos.x + b.driftX;
        const wz = b.pos.z + b.driftZ;
        const gY = getExactMeshHeight(wx, wz);
        const wY = Math.max(0.0, tsunami.surfaceHeight(wx, wz));
        const bob = Math.sin(elapsedTime * 3.4 + i) * 0.12;

        workPos.set(wx, Math.max(gY + 0.08, wY + 0.06 + bob), wz);
        swayQuat.setFromAxisAngle(upVec, elapsedTime * 0.35 * brake + i);
        workQuat.multiplyQuaternions(swayQuat, b.baseQuat);

        workScale.copy(b.baseScale);
        workMat.compose(workPos, workQuat, workScale);
        bushInstanced.setMatrixAt(i, workMat);
        bushDirty = true;
      } else if (b.groundH < 8.5) {
        // Surviving low bushes flatten slightly in flow direction
        swayQuat.setFromAxisAngle(swayAxis, 0.48);
        workQuat.multiplyQuaternions(swayQuat, b.baseQuat);
        workMat.compose(b.pos, workQuat, b.baseScale);
        bushInstanced.setMatrixAt(i, workMat);
        bushDirty = true;
      }
    }

    // 3. Small Shoreline Rocks: ~50% of smaller beach stones dragged out by undertow & vanish
    for (let i = 0; i < rockMeta.length; i++) {
      const r = rockMeta[i];
      if (!r.canSweep || r.fadeScale <= 0.001) continue;

      const e = tsunami ? tsunami.evalAt(r.pos.x, r.pos.z) : { h: -10, u: 999 };
      if (isActiveWave && e.u < 1.5 && e.h > r.pos.y + 0.35) {
        r.hit = true;
      }
      if (!r.hit || (recede <= 0.35 && !r.swept)) continue;

      r.swept = true;
      const driftDist = Math.hypot(r.driftX, r.driftZ);
      const maxDrift = 8 + (i % 4) * 3;
      const brake = Math.max(0.0, 1.0 - driftDist / maxDrift);
      const basePull = recede > 0.1 ? Math.max(recede * 0.65, 2.8) : 0.8;
      const pull = basePull * (r.sweepSpeed / 4.8) * brake;
      r.driftX -= dir.x * pull * dt;
      r.driftZ -= dir.y * pull * dt;

      const wx = r.pos.x + r.driftX;
      const wz = r.pos.z + r.driftZ;
      const gY = getExactMeshHeight(wx, wz);

      workPos.set(wx, gY + 0.06, wz);
      swayQuat.setFromAxisAngle(swayAxis, -driftDist * 0.85);
      workQuat.multiplyQuaternions(swayQuat, r.baseQuat);

      workScale.copy(r.baseScale);
      workMat.compose(workPos, workQuat, workScale);
      rockInstanced.setMatrixAt(i, workMat);
      rockDirty = true;
    }

    if (palmDirty) {
      if (singlePalmInst) singlePalmInst.instanceMatrix.needsUpdate = true;
      if (palmTrunkInst) palmTrunkInst.instanceMatrix.needsUpdate = true;
      if (palmCrownInst) palmCrownInst.instanceMatrix.needsUpdate = true;
    }
    if (bushDirty) bushInstanced.instanceMatrix.needsUpdate = true;
    if (rockDirty) rockInstanced.instanceMatrix.needsUpdate = true;
  }

  function resetVegetation() {
    wetUniform.value = 0.0;
    for (let i = 0; i < palmMeta.length; i++) {
      const m = palmMeta[i];
      m.hit = false;
      m.bounced = false;
      m.swept = false;
      m.fallProgress = 0;
      m.angVel = 0;
      m.driftX = 0;
      m.driftZ = 0;
      m.fadeScale = 1;
      setPalmMatrix(i, m.baseMatrix);
    }
    for (let i = 0; i < bushMeta.length; i++) {
      const b = bushMeta[i];
      b.hit = false;
      b.swept = false;
      b.driftX = 0;
      b.driftZ = 0;
      b.fadeScale = 1;
      bushInstanced.setMatrixAt(i, b.baseMatrix);
    }
    for (let i = 0; i < rockMeta.length; i++) {
      const r = rockMeta[i];
      r.hit = false;
      r.swept = false;
      r.driftX = 0;
      r.driftZ = 0;
      r.fadeScale = 1;
      rockInstanced.setMatrixAt(i, r.baseMatrix);
    }

    if (singlePalmInst) singlePalmInst.instanceMatrix.needsUpdate = true;
    if (palmTrunkInst) palmTrunkInst.instanceMatrix.needsUpdate = true;
    if (palmCrownInst) palmCrownInst.instanceMatrix.needsUpdate = true;
    bushInstanced.instanceMatrix.needsUpdate = true;
    rockInstanced.instanceMatrix.needsUpdate = true;
  }

  function getSweepStats() {
    return {
      palmsFallen: palmMeta.filter((m) => m.hit && !m.swept).length,
      palmsSwept: palmMeta.filter((m) => m.swept).length,
      palmsSurvived: palmMeta.filter((m) => !m.hit).length,
      bushesSwept: bushMeta.filter((b) => b.swept).length,
      rocksSwept: rockMeta.filter((r) => r.swept).length,
    };
  }

  function setPostWaveWetness(val) {
    wetUniform.value = THREE.MathUtils.clamp(val, 0, 1);
  }

  return {
    islandMesh,
    getExactMeshHeight,
    getTerrainHeight,
    getTerrainNormal,
    updateVegetation,
    resetVegetation,
    setPostWaveWetness,
    getSweepStats,
    counts: {
      palms: palmTransforms.length,
      trees: treeTransforms.length,
      bushes: bushMatrices.length,
      rocks: rockMatrices.length,
    },
  };
}
