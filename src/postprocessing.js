import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function createPostProcessing(renderer, scene, camera) {
  const pixelRatio = renderer.getPixelRatio();
  const width = window.innerWidth;
  const height = window.innerHeight;

  // HalfFloatType linear HDR target with 2x WebGL2 MSAA for crisp edges & high FPS
  const renderTarget = new THREE.WebGLRenderTarget(
    Math.floor(width * pixelRatio),
    Math.floor(height * pixelRatio),
    {
      type: THREE.HalfFloatType,
      samples: 2,
    }
  );

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Requirement 2: UnrealBloomPass (strength: 0.25, radius: 0.4, threshold: 0.85)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.25,
    0.4,
    0.85
  );
  // Prevent NaN/Infinity HDR pixels from downsampling into flashing black squares inside Bloom mips
  if (bloomPass.materialHighPassFilter?.fragmentShader) {
    bloomPass.materialHighPassFilter.fragmentShader = bloomPass.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      /* glsl */ `
      vec4 texel = texture2D( tDiffuse, vUv );
      if (any(isnan(texel.rgb)) || any(isinf(texel.rgb))) texel.rgb = vec3(0.0);
      texel.rgb = clamp(texel.rgb, vec3(0.0), vec3(16.0));
      `
    );
    bloomPass.materialHighPassFilter.needsUpdate = true;
  }
  composer.addPass(bloomPass);

  // OutputPass applies renderer.toneMapping (ACESFilmic 1.05) + sRGB output encoding
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  function setBloomEnabled(enabled) {
    bloomPass.enabled = Boolean(enabled);
  }

  function resize(newWidth, newHeight, newPixelRatio) {
    composer.setPixelRatio(newPixelRatio);
    composer.setSize(newWidth, newHeight);
  }

  function render() {
    composer.render();
  }

  return {
    composer,
    renderPass,
    bloomPass,
    outputPass,
    setBloomEnabled,
    resize,
    render,
  };
}
