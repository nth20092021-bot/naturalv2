import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

// Exact scanned HDRI asset inside public/hdri/
const SCANNED_HDRI_PATH = './hdri/pink_sunrise_1k.exr';

/**
 * Fallback procedural equirectangular HDR environment texture
 * in case public/hdri/ is empty or fails to load.
 */
function createFallbackEnvironmentTexture() {
  const width = 256;
  const height = 128;
  const data = new Float32Array(width * height * 4);

  const zenith = new THREE.Color(0x5f7bb3);
  const horizon = new THREE.Color(0xeda89c);
  const ground = new THREE.Color(0x5e4c4a);
  const temp = new THREE.Color();

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1); // 0 bottom -> 1 top
    const elevation = (v - 0.5) * 2.0; // -1 .. +1
    if (elevation >= 0) {
      temp.copy(horizon).lerp(zenith, Math.pow(elevation, 0.65));
    } else {
      temp.copy(horizon).lerp(ground, Math.min(1.0, Math.abs(elevation) * 1.8));
    }

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = temp.r * 1.25;
      data[idx + 1] = temp.g * 1.25;
      data[idx + 2] = temp.b * 1.25;
      data[idx + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Loads the HDRI file into scene.environment via PMREMGenerator
 * WITHOUT overwriting scene.background (preserving the custom Sky Dome).
 */
export async function loadEnvironmentHDRI(renderer, scene, hdriUrl = SCANNED_HDRI_PATH) {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();

  let equirectTexture = null;
  try {
    if (hdriUrl) {
      const lower = hdriUrl.toLowerCase();
      const loader = lower.endsWith('.exr') ? new EXRLoader() : new RGBELoader();
      equirectTexture = await loader.loadAsync(hdriUrl);
    } else {
      equirectTexture = createFallbackEnvironmentTexture();
    }
  } catch (err) {
    console.warn('[scene] HDRI load fallback triggered:', err);
    equirectTexture = createFallbackEnvironmentTexture();
  }

  equirectTexture.mapping = THREE.EquirectangularReflectionMapping;
  const envRenderTarget = pmremGenerator.fromEquirectangular(equirectTexture);

  // IMPORTANT: Only set scene.environment, keep scene.background = null for custom Sky Dome
  scene.environment = envRenderTarget.texture;
  scene.environmentIntensity = 0.62;

  equirectTexture.dispose();
  pmremGenerator.dispose();

  return envRenderTarget;
}

export function createSceneContext(container) {
  const scene = new THREE.Scene();

  // FogExp2 initialized with Pink Sunrise rosy-peach horizon color (synced dynamically with Sky Dome)
  const fog = new THREE.FogExp2(0xeda89c, 0.0024);
  scene.fog = fog;

  // WebGLRenderer with antialias, high-performance, capped DPR <= 1.5, ACES Filmic 1.05
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  // Soft shadows (PCFSoftShadowMap, 2048x2048)
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  container.appendChild(renderer.domElement);

  // Camera
  const camera = new THREE.PerspectiveCamera(
    46,
    window.innerWidth / window.innerHeight,
    0.4,
    2400
  );
  camera.position.set(74, 39.5, 98);

  // OrbitControls with damping and polar angle clamp above water
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.target.set(3.6, 6.0, 4.8);
  controls.minPolarAngle = 0.08;
  controls.maxPolarAngle = Math.PI * 0.482; // Strictly prevents diving below sea level
  controls.minDistance = 8.0;
  controls.maxDistance = 300.0;
  controls.panSpeed = 0.75;
  controls.rotateSpeed = 0.75;
  controls.update();

  // Key Directional Sunlight (#ffd8c0 warm rosy-peach sunrise, expanded shadow frustum for wide bay)
  const sunLight = new THREE.DirectionalLight(0xffd8c0, 2.15);
  sunLight.position.set(-55.8, 22.8, -142.9);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 420;
  const shadowExtent = 126;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.00038;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.radius = 2.2;
  scene.add(sunLight);
  scene.add(sunLight.target);
  sunLight.target.position.set(0, 2, 0);

  // Hemisphere fill light: soft lavender-periwinkle sky (#b4c4ec) & warm sand bounce (#cca484)
  const hemiLight = new THREE.HemisphereLight(0xb4c4ec, 0xcca484, 0.98);
  hemiLight.position.set(0, 80, 0);
  scene.add(hemiLight);

  return {
    scene,
    renderer,
    camera,
    controls,
    fog,
    sunLight,
    hemiLight,
  };
}
