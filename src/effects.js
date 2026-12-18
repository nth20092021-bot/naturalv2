import * as THREE from 'three';

/**
 * Generates a 2x2 organic multi-puff cloud/foam sprite atlas (256x256)
 * so overlapping billboards form continuous volumetric sea-foam & mist curtains
 * instead of uniform round dots.
 */
function createCloudFoamAtlas() {
  const size = 256;
  const half = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * half + half * 0.5;
    const oy = Math.floor(cell / 2) * half + half * 0.5;

    // Layer 14 soft off-center puffs inside each quadrant with strict edge falloff
    for (let p = 0; p < 16; p++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.8) * 24;
      const px = ox + Math.cos(ang) * dist;
      const py = oy + Math.sin(ang) * dist * 0.82;
      const rad = 18 + rand() * 24;
      const alpha = 0.12 + rand() * 0.16;

      const g = ctx.createRadialGradient(px, py, rad * 0.08, px, py, rad);
      g.addColorStop(0.0, `rgba(248, 253, 255, ${alpha})`);
      g.addColorStop(0.45, `rgba(232, 244, 250, ${alpha * 0.62})`);
      g.addColorStop(0.8, `rgba(212, 230, 242, ${alpha * 0.22})`);
      g.addColorStop(1.0, 'rgba(200, 222, 236, 0.0)');

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Multi-layer GPU Instanced Billboard Spray & Mist System (unlimited world-space quad size!):
 * - Layer 1 (kind 3): Dense rolling whitewater foam & mist curtain hugging the wave base/toe (hides base seam completely!)
 * - Layer 2 (kind 1 & 2): Plunging crest lip spray plumes, impact bursts & thick drifting atmospheric mist clouds
 */
export function createParticleEffects(scene, getTerrainHeight) {
  const MAX_PARTICLES = 1500;

  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;

  const offsets = new Float32Array(MAX_PARTICLES * 3);
  const params = new Float32Array(MAX_PARTICLES * 4); // [sizeX, sizeY, alpha, rotation]
  const frames = new Float32Array(MAX_PARTICLES); // 0..3 atlas quadrant

  const velocities = new Float32Array(MAX_PARTICLES * 3);
  const ages = new Float32Array(MAX_PARTICLES);
  const lifetimes = new Float32Array(MAX_PARTICLES);
  const spinRates = new Float32Array(MAX_PARTICLES);
  const growthRates = new Float32Array(MAX_PARTICLES);
  const maxAlphas = new Float32Array(MAX_PARTICLES);
  const kinds = new Uint8Array(MAX_PARTICLES); // 0=dead, 1=crest spray, 2=atmospheric mist, 3=toe foam curtain

  for (let i = 0; i < MAX_PARTICLES; i++) {
    offsets[i * 3 + 1] = -500;
  }

  const offsetAttr = new THREE.InstancedBufferAttribute(offsets, 3);
  const paramAttr = new THREE.InstancedBufferAttribute(params, 4);
  const frameAttr = new THREE.InstancedBufferAttribute(frames, 1);
  offsetAttr.setUsage(THREE.DynamicDrawUsage);
  paramAttr.setUsage(THREE.DynamicDrawUsage);

  instGeo.setAttribute('aOffset', offsetAttr);
  instGeo.setAttribute('aParam', paramAttr);
  instGeo.setAttribute('aFrame', frameAttr);
  instGeo.instanceCount = MAX_PARTICLES;

  const uniforms = {
    uAtlas: { value: createCloudFoamAtlas() },
    uTint: { value: new THREE.Color(0xe6f1f7) },
    uFogColor: { value: new THREE.Color(0x556b78) },
    uFogDensity: { value: 0.0058 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec4 aParam;
      attribute float aFrame;

      varying vec2 vUv;
      varying float vAlpha;
      varying float vFogDepth;

      void main() {
        float sizeX = aParam.x;
        float sizeY = aParam.y;
        vAlpha = aParam.z;
        float rot = aParam.w;

        // Sub-UV selection inside 2x2 cloud atlas
        float col = mod(aFrame, 2.0);
        float row = floor(aFrame * 0.5);
        vUv = uv * 0.5 + vec2(col * 0.5, row * 0.5);

        if (vAlpha <= 0.002) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vFogDepth = 0.0;
          return;
        }

        float c = cos(rot);
        float s = sin(rot);
        vec2 rotated = vec2(
          position.x * c - position.y * s,
          position.x * s + position.y * c
        ) * vec2(sizeX, sizeY);

        // Camera-aligned billboard axes extracted from viewMatrix
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

        vec3 worldPos = aOffset + camRight * rotated.x + camUp * rotated.y;
        vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform vec3 uTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vAlpha;
      varying float vFogDepth;

      void main() {
        if (vAlpha <= 0.003) discard;
        vec4 tex = texture2D(uAtlas, vUv);
        float alpha = tex.a * vAlpha;
        if (alpha <= 0.004) discard;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        vec3 col = mix(uTint * tex.rgb, uFogColor, clamp(fogFactor, 0.0, 1.0));
        col = clamp(col, vec3(0.0), vec3(8.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(instGeo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  scene.add(mesh);

  let cursor = 0;

  function emit({
    x,
    y,
    z,
    vx,
    vy,
    vz,
    sizeX,
    sizeY,
    life,
    maxAlpha,
    growth = 3.0,
    spin = 0.4,
    kind = 1,
  }) {
    const idx = cursor;
    cursor = (cursor + 1) % MAX_PARTICLES;

    offsets[idx * 3] = x;
    offsets[idx * 3 + 1] = y;
    offsets[idx * 3 + 2] = z;

    velocities[idx * 3] = vx;
    velocities[idx * 3 + 1] = vy;
    velocities[idx * 3 + 2] = vz;

    params[idx * 4] = sizeX;
    params[idx * 4 + 1] = sizeY;
    params[idx * 4 + 2] = 0.005;
    params[idx * 4 + 3] = Math.random() * Math.PI * 2;

    frames[idx] = Math.floor(Math.random() * 4);
    ages[idx] = 0;
    lifetimes[idx] = life;
    spinRates[idx] = (Math.random() - 0.5) * spin;
    growthRates[idx] = growth;
    maxAlphas[idx] = maxAlpha;
    kinds[idx] = kind;
  }

  function spawnImpactBurst(origin, count = 110, dirX = -0.6, dirZ = -0.8) {
    for (let i = 0; i < count; i++) {
      const isMist = i % 2 === 0;
      const fwd = 4.0 + Math.random() * 12.0;
      const sz = isMist ? 7.5 + Math.random() * 9.5 : 3.2 + Math.random() * 4.5;
      emit({
        x: origin.x + (Math.random() - 0.5) * 7.5,
        y: origin.y + Math.random() * 3.0,
        z: origin.z + (Math.random() - 0.5) * 7.5,
        vx: dirX * fwd + (Math.random() - 0.5) * 9.5,
        vy: (isMist ? 3.5 : 6.0) + Math.random() * (isMist ? 6.5 : 10.5),
        vz: dirZ * fwd + (Math.random() - 0.5) * 9.5,
        sizeX: sz * 1.2,
        sizeY: sz,
        life: isMist ? 2.1 + Math.random() * 1.5 : 1.0 + Math.random() * 0.85,
        maxAlpha: isMist ? 0.52 : 0.72,
        growth: isMist ? 4.8 : 2.2,
        spin: 0.9,
        kind: isMist ? 2 : 1,
      });
    }
  }

  const tmpPos = new THREE.Vector3();

  function update(dt, tsunami, fogColor, fogDensity = 0.005) {
    if (fogColor) {
      uniforms.uFogColor.value.copy(fogColor);
      uniforms.uTint.value.setRGB(0.90, 0.95, 0.98).lerp(fogColor, 0.25);
    }
    uniforms.uFogDensity.value = fogDensity;

    if (tsunami && tsunami.state.active && tsunami.state.height > 2.0) {
      const hRatio = Math.min(1.25, tsunami.state.height / 20.0);

      // 1. DENSE TOE-FOAM & BASE-MIST CURTAIN: completely masks the wave-foot / sea / beach intersection!
      const toeCount = Math.floor(20 * hRatio);
      for (let i = 0; i < toeCount; i++) {
        // Dense concentration across visible corridor (-110m..+110m), wider coverage out to +-230m
        const v = (Math.random() - 0.5) * (Math.random() < 0.78 ? 190 : 420);
        tsunami.toePoint(v, tmpPos);
        const groundY = getTerrainHeight(tmpPos.x, tmpPos.z);
        const baseH = Math.max(groundY + 1.2, tmpPos.y + 0.8);
        const w = (12.0 + Math.random() * 13.0) * (0.7 + 0.3 * hRatio);

        emit({
          x: tmpPos.x + (Math.random() - 0.5) * 4.5,
          y: baseH + Math.random() * 2.4,
          z: tmpPos.z + (Math.random() - 0.5) * 4.5,
          vx: tsunami.dir.x * (tsunami.state.speed * 0.55 + 3.5) + (Math.random() - 0.5) * 3.0,
          vy: 1.4 + Math.random() * 3.2,
          vz: tsunami.dir.y * (tsunami.state.speed * 0.55 + 3.5) + (Math.random() - 0.5) * 3.0,
          sizeX: w * 1.35,
          sizeY: w * 0.85,
          life: 1.25 + Math.random() * 0.95,
          maxAlpha: 0.68,
          growth: 5.5,
          spin: 0.75,
          kind: 3,
        });
      }

      // 2. CURLING CREST LIP SPRAY & WIND-SHEARED ATMOSPHERIC MIST PLUMES
      const crestCount = Math.floor(14 * hRatio);
      for (let i = 0; i < crestCount; i++) {
        const v = (Math.random() - 0.5) * (Math.random() < 0.76 ? 180 : 380);
        tsunami.crestPoint(v, tmpPos);
        const isMist = i % 3 === 0;
        const sz = isMist ? 9.0 + Math.random() * 11.0 : 3.4 + Math.random() * 4.8;

        // Spray whips off the curling lip both forward (plunging) and backward (wind-sheared spindrift!)
        const fwd = isMist
          ? -2.0 + Math.random() * 5.0
          : tsunami.state.speed * 0.35 + 3.0 + Math.random() * 6.0;

        emit({
          x: tmpPos.x + (Math.random() - 0.5) * 3.5,
          y: tmpPos.y + (Math.random() - 0.35) * 2.2,
          z: tmpPos.z + (Math.random() - 0.5) * 3.5,
          vx: tsunami.dir.x * fwd + (Math.random() - 0.5) * 4.2,
          vy: (isMist ? 1.8 : 2.5) + Math.random() * 4.5,
          vz: tsunami.dir.y * fwd + (Math.random() - 0.5) * 4.2,
          sizeX: sz * 1.25,
          sizeY: sz * 0.95,
          life: isMist ? 2.2 + Math.random() * 1.4 : 0.95 + Math.random() * 0.8,
          maxAlpha: isMist ? 0.38 : 0.62,
          growth: isMist ? 5.2 : 2.8,
          spin: 0.65,
          kind: isMist ? 2 : 1,
        });
      }
    }

    // Integrate active billboards
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const kind = kinds[i];
      if (kind === 0) continue;

      ages[i] += dt;
      const life = lifetimes[i];
      if (ages[i] >= life) {
        kinds[i] = 0;
        params[i * 4 + 2] = 0;
        offsets[i * 3 + 1] = -500;
        continue;
      }

      const normAge = ages[i] / life;
      const i3 = i * 3;
      const i4 = i * 4;

      if (kind === 1) {
        // Plunging spray droplets
        velocities[i3 + 1] -= 11.5 * dt;
        velocities[i3] *= 1 - 0.65 * dt;
        velocities[i3 + 2] *= 1 - 0.65 * dt;
      } else if (kind === 3) {
        // Rolling toe-foam boil (hugs water/ground surface and billows outward)
        velocities[i3 + 1] -= 3.2 * dt;
        velocities[i3] *= 1 - 1.15 * dt;
        velocities[i3 + 2] *= 1 - 1.15 * dt;
      } else {
        // High atmospheric sea-mist cloud
        velocities[i3 + 1] -= 0.6 * dt;
        velocities[i3] *= 1 - 1.25 * dt;
        velocities[i3 + 2] *= 1 - 1.25 * dt;
      }

      offsets[i3] += velocities[i3] * dt;
      offsets[i3 + 1] += velocities[i3 + 1] * dt;
      offsets[i3 + 2] += velocities[i3 + 2] * dt;

      params[i4] += growthRates[i] * dt * 1.15;
      params[i4 + 1] += growthRates[i] * dt * 0.9;
      params[i4 + 3] += spinRates[i] * dt;

      const fadeIn = Math.min(1.0, normAge * 5.0);
      const fadeOut = Math.pow(1.0 - normAge, 1.45);
      params[i4 + 2] = fadeIn * fadeOut * maxAlphas[i];
    }

    offsetAttr.needsUpdate = true;
    paramAttr.needsUpdate = true;
    frameAttr.needsUpdate = true;
  }

  function reset() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      kinds[i] = 0;
      params[i * 4 + 2] = 0;
      offsets[i * 3 + 1] = -500;
    }
    offsetAttr.needsUpdate = true;
    paramAttr.needsUpdate = true;
  }

  return {
    mesh,
    spawnImpactBurst,
    update,
    reset,
  };
}

