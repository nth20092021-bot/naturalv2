import * as THREE from 'three';

/**
 * Generates a 2x2 organic spray/foam atlas (512x512, 256px cells):
 *  cell 0 = dense boiling whitewater clump
 *  cell 1 = soft drifting sea-mist plume
 *  cell 2 = wispy wind-torn spray veil
 *  cell 3 = fine spray droplet cluster
 */
function createCloudFoamAtlas() {
  const cell = 256;
  const size = cell * 2;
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

  const cellOrigin = (idx) => [(idx % 2) * cell, Math.floor(idx / 2) * cell];

  const softPuff = (ox, oy, px, py, rad, alpha, stretchX = 1, stretchY = 1, rot = 0) => {
    ctx.save();
    ctx.translate(ox + px, oy + py);
    ctx.rotate(rot);
    ctx.scale(stretchX, stretchY);
    const g = ctx.createRadialGradient(0, 0, rad * 0.05, 0, 0, rad);
    g.addColorStop(0.0, `rgba(252, 255, 255, ${alpha})`);
    g.addColorStop(0.42, `rgba(238, 248, 253, ${alpha * 0.72})`);
    g.addColorStop(0.74, `rgba(220, 238, 248, ${alpha * 0.3})`);
    g.addColorStop(1.0, 'rgba(208, 230, 244, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const erode = (ox, oy, count, radMin, radMax, alphaMin, alphaMax) => {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.7) * cell * 0.36;
      const px = ox + cell * 0.5 + Math.cos(ang) * dist;
      const py = oy + cell * 0.5 + Math.sin(ang) * dist * 0.85;
      const rad = radMin + rand() * (radMax - radMin);
      const a = alphaMin + rand() * (alphaMax - alphaMin);
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, `rgba(0, 0, 0, ${a})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // Cell 0: dense boiling whitewater clump (crisp cauliflower silhouette)
  {
    const [ox, oy] = cellOrigin(0);
    for (let i = 0; i < 34; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.72) * 66;
      const px = cell * 0.5 + Math.cos(ang) * dist;
      const py = cell * 0.5 + Math.sin(ang) * dist * 0.86;
      const rad = 20 + rand() * 34;
      softPuff(ox, oy, px, py, rad, 0.34 + rand() * 0.3);
    }
    erode(ox, oy, 46, 5, 16, 0.16, 0.4);
  }

  // Cell 1: soft atmospheric mist plume
  {
    const [ox, oy] = cellOrigin(1);
    for (let i = 0; i < 26; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.8) * 60;
      const px = cell * 0.5 + Math.cos(ang) * dist;
      const py = cell * 0.5 + Math.sin(ang) * dist * 0.78;
      const rad = 26 + rand() * 36;
      softPuff(ox, oy, px, py, rad, 0.05 + rand() * 0.06);
    }
  }

  // Cell 2: wind-torn wispy spray veil (diagonal stretched streaks)
  {
    const [ox, oy] = cellOrigin(2);
    for (let i = 0; i < 20; i++) {
      const dx = (rand() - 0.5) * 90;
      const dy = (rand() - 0.5) * 70;
      const rad = 14 + rand() * 16;
      const len = 2.4 + rand() * 2.8;
      softPuff(
        ox,
        oy,
        cell * 0.5 + dx,
        cell * 0.5 + dy,
        rad,
        0.2 + rand() * 0.22,
        len,
        0.6,
        0.5 + (rand() - 0.5) * 0.5
      );
    }
    for (let i = 0; i < 42; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.6) * 82;
      softPuff(
        ox,
        oy,
        cell * 0.5 + Math.cos(ang) * dist,
        cell * 0.5 + Math.sin(ang) * dist * 0.7,
        3 + rand() * 5,
        0.22 + rand() * 0.3
      );
    }
    erode(ox, oy, 30, 5, 14, 0.12, 0.3);
  }

  // Cell 3: fine spray droplet cluster
  {
    const [ox, oy] = cellOrigin(3);
    for (let i = 0; i < 72; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.62) * 86;
      const px = cell * 0.5 + Math.cos(ang) * dist;
      const py = cell * 0.5 + Math.sin(ang) * dist * 0.9;
      const rad = 2.5 + rand() * 6.5;
      softPuff(ox, oy, px, py, rad, 0.3 + rand() * 0.45);
    }
    for (let i = 0; i < 10; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.7) * 52;
      softPuff(
        ox,
        oy,
        cell * 0.5 + Math.cos(ang) * dist,
        cell * 0.5 + Math.sin(ang) * dist,
        18 + rand() * 18,
        0.12 + rand() * 0.14
      );
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 2;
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
        float a = clamp(pow(max(tex.a, 0.0), 1.12) * 1.25, 0.0, 1.0);
        float alpha = a * vAlpha;
        if (alpha <= 0.004) discard;

        // Soft top-light shading so spray reads volumetric (bright sunlit crown, cool sea-shadow underside)
        float localY = fract(vUv.y * 2.0);
        float topLight = mix(0.84, 1.08, smoothstep(0.12, 0.92, localY));
        vec3 col = uTint * tex.rgb * vec3(topLight * 0.99, topLight, topLight * 1.015);

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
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
  // Simulation-time based emission debts keep density consistent at any frame rate
  let toeDebt = 0;
  let crestDebt = 0;
  let mistDebt = 0;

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
    frame = -1,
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

    frames[idx] = frame >= 0 ? frame : Math.floor(Math.random() * 4);
    ages[idx] = 0;
    lifetimes[idx] = life;
    spinRates[idx] = (Math.random() - 0.5) * spin;
    growthRates[idx] = growth;
    maxAlphas[idx] = maxAlpha;
    kinds[idx] = kind;
  }

  function spawnImpactBurst(origin, count = 110, dirX = -0.6, dirZ = -0.8) {
    for (let i = 0; i < count; i++) {
      const roll = i % 3;
      if (roll === 0) {
        // High-energy upward splash columns
        emit({
          x: origin.x + (Math.random() - 0.5) * 6.5,
          y: origin.y + Math.random() * 2.2,
          z: origin.z + (Math.random() - 0.5) * 6.5,
          vx: dirX * (3 + Math.random() * 9) + (Math.random() - 0.5) * 8.5,
          vy: 7.0 + Math.random() * 12.5,
          vz: dirZ * (3 + Math.random() * 9) + (Math.random() - 0.5) * 8.5,
          sizeX: 3.0 + Math.random() * 3.8,
          sizeY: 3.6 + Math.random() * 4.4,
          life: 1.1 + Math.random() * 1.0,
          maxAlpha: 0.72 + Math.random() * 0.16,
          growth: 2.4,
          spin: 0.9,
          kind: 1,
          frame: Math.random() < 0.55 ? 2 : 3,
        });
      } else if (roll === 1) {
        // Boiling whitewater foam chunks
        emit({
          x: origin.x + (Math.random() - 0.5) * 8.0,
          y: origin.y + Math.random() * 2.4,
          z: origin.z + (Math.random() - 0.5) * 8.0,
          vx: dirX * (4 + Math.random() * 8) + (Math.random() - 0.5) * 7.0,
          vy: 3.2 + Math.random() * 6.5,
          vz: dirZ * (4 + Math.random() * 8) + (Math.random() - 0.5) * 7.0,
          sizeX: 3.6 + Math.random() * 5.0,
          sizeY: 3.2 + Math.random() * 4.4,
          life: 1.3 + Math.random() * 1.1,
          maxAlpha: 0.66 + Math.random() * 0.16,
          growth: 3.2,
          spin: 0.8,
          kind: 3,
          frame: 0,
        });
      } else {
        // Expanding sea-mist plume
        emit({
          x: origin.x + (Math.random() - 0.5) * 9.0,
          y: origin.y + 1.0 + Math.random() * 4.0,
          z: origin.z + (Math.random() - 0.5) * 9.0,
          vx: dirX * (2 + Math.random() * 5) + (Math.random() - 0.5) * 5.0,
          vy: 2.4 + Math.random() * 4.5,
          vz: dirZ * (2 + Math.random() * 5) + (Math.random() - 0.5) * 5.0,
          sizeX: 5.5 + Math.random() * 6.0,
          sizeY: 4.8 + Math.random() * 5.4,
          life: 2.0 + Math.random() * 1.4,
          maxAlpha: 0.16 + Math.random() * 0.12,
          growth: 2.8,
          spin: 0.5,
          kind: 2,
          frame: 1,
        });
      }
    }
  }

  const tmpPos = new THREE.Vector3();

  function emitToeFoam(tsunami, hRatio) {
    // Dense turbulent whitewater boiling along the wave toe corridor
    const v = (Math.random() - 0.5) * (Math.random() < 0.8 ? 200 : 430);
    tsunami.toePoint(v, tmpPos);
    const groundY = getTerrainHeight(tmpPos.x, tmpPos.z);
    const shallow = groundY > -3.2 && groundY < tsunami.state.height * 0.9;
    const baseH = Math.max(groundY + 0.9, tmpPos.y + 0.5);
    const w = (2.4 + Math.random() * 3.0) * (0.72 + 0.28 * hRatio) * (shallow ? 1.15 : 1.0);

    emit({
      x: tmpPos.x + (Math.random() - 0.5) * 3.0,
      y: baseH + Math.random() * 1.6,
      z: tmpPos.z + (Math.random() - 0.5) * 3.0,
      vx: tsunami.dir.x * (tsunami.state.speed * 0.35 + 2.6) + (Math.random() - 0.5) * 3.4,
      vy: 1.2 + Math.random() * (shallow ? 5.6 : 3.0),
      vz: tsunami.dir.y * (tsunami.state.speed * 0.35 + 2.6) + (Math.random() - 0.5) * 3.4,
      sizeX: w * 1.35,
      sizeY: w * 0.95,
      life: 0.7 + Math.random() * 0.65,
      maxAlpha: 0.52 + Math.random() * 0.14,
      growth: 2.4,
      spin: 0.8,
      kind: 3,
      frame: Math.random() < 0.72 ? 0 : 2,
    });

    // Shoreline / islet collision: violent upward splash plumes where the bore slams land
    if (shallow && Math.random() < 0.55) {
      const splashCount = 1 + Math.floor(Math.random() * 2);
      for (let s = 0; s < splashCount; s++) {
        const plume = Math.random() < 0.4;
        emit({
          x: tmpPos.x + (Math.random() - 0.5) * 4.0,
          y: baseH + 0.4 + Math.random() * 1.5,
          z: tmpPos.z + (Math.random() - 0.5) * 4.0,
          vx: tsunami.dir.x * (2.0 + Math.random() * 5.0) + (Math.random() - 0.5) * 5.5,
          vy: (plume ? 4.5 : 7.5) + Math.random() * 8.0,
          vz: tsunami.dir.y * (2.0 + Math.random() * 5.0) + (Math.random() - 0.5) * 5.5,
          sizeX: plume ? 4.0 + Math.random() * 3.6 : 1.6 + Math.random() * 2.0,
          sizeY: plume ? 3.6 + Math.random() * 3.0 : 2.2 + Math.random() * 2.6,
          life: plume ? 1.6 + Math.random() * 1.0 : 0.75 + Math.random() * 0.6,
          maxAlpha: plume ? 0.16 + Math.random() * 0.1 : 0.6 + Math.random() * 0.16,
          growth: plume ? 2.8 : 1.7,
          spin: 0.95,
          kind: plume ? 2 : 1,
          frame: plume ? 1 : Math.random() < 0.55 ? 2 : 3,
        });
      }
    }
  }

  function emitCrestSpray(tsunami) {
    const v = (Math.random() - 0.5) * (Math.random() < 0.78 ? 185 : 390);
    tsunami.crestPoint(v, tmpPos);
    const fwdSpeed = tsunami.state.speed * 0.42 + 3.0 + Math.random() * 6.5;
    const lift = 0.45 + Math.random() * 0.3;
    emit({
      x: tmpPos.x + (Math.random() - 0.5) * 3.0,
      y: tmpPos.y + (Math.random() - 0.35) * 2.0,
      z: tmpPos.z + (Math.random() - 0.5) * 3.0,
      vx: tsunami.dir.x * fwdSpeed + (Math.random() - 0.5) * 4.0,
      vy: 1.8 + Math.random() * 4.8,
      vz: tsunami.dir.y * fwdSpeed + (Math.random() - 0.5) * 4.0,
      sizeX: 1.0 + Math.random() * 1.7,
      sizeY: (1.0 + Math.random() * 1.7) * (0.85 + lift * 0.6),
      life: 0.7 + Math.random() * 0.75,
      maxAlpha: 0.48 + Math.random() * 0.22,
      growth: 1.8,
      spin: 1.1,
      kind: 1,
      frame: Math.random() < 0.5 ? 2 : 3,
    });

    // Occasional dense whitewater clumps breaking off the lip
    if (Math.random() < 0.28) {
      emit({
        x: tmpPos.x + (Math.random() - 0.5) * 2.6,
        y: tmpPos.y - 0.6 + Math.random() * 1.2,
        z: tmpPos.z + (Math.random() - 0.5) * 2.6,
        vx: tsunami.dir.x * (fwdSpeed * 0.75) + (Math.random() - 0.5) * 2.6,
        vy: 1.2 + Math.random() * 2.8,
        vz: tsunami.dir.y * (fwdSpeed * 0.75) + (Math.random() - 0.5) * 2.6,
        sizeX: 2.2 + Math.random() * 2.6,
        sizeY: 2.0 + Math.random() * 2.2,
        life: 0.8 + Math.random() * 0.65,
        maxAlpha: 0.5 + Math.random() * 0.16,
        growth: 2.2,
        spin: 0.9,
        kind: 3,
        frame: 0,
      });
    }
  }

  function emitCrestMist(tsunami) {
    // Wind-sheared spindrift plumes ripped back off the crest
    const v = (Math.random() - 0.5) * (Math.random() < 0.76 ? 180 : 380);
    tsunami.crestPoint(v, tmpPos);
    const sz = 3.4 + Math.random() * 4.2;
    emit({
      x: tmpPos.x + (Math.random() - 0.5) * 4.5,
      y: tmpPos.y + 0.4 + Math.random() * 2.4,
      z: tmpPos.z + (Math.random() - 0.5) * 4.5,
      vx: tsunami.dir.x * (tsunami.state.speed * 0.22 + 0.6 + Math.random() * 2.4) + (Math.random() - 0.5) * 2.6,
      vy: 1.1 + Math.random() * 2.6,
      vz: tsunami.dir.y * (tsunami.state.speed * 0.22 + 0.6 + Math.random() * 2.4) + (Math.random() - 0.5) * 2.6,
      sizeX: sz * 1.35,
      sizeY: sz * 0.78,
      life: 1.6 + Math.random() * 1.2,
      maxAlpha: 0.13 + Math.random() * 0.11,
      growth: 2.6,
      spin: 0.5,
      kind: 2,
      frame: 1,
    });
  }

  function update(dt, tsunami, fogColor, fogDensity = 0.005) {
    if (fogColor) {
      uniforms.uFogColor.value.copy(fogColor);
      uniforms.uTint.value.setRGB(0.92, 0.96, 0.985).lerp(fogColor, 0.22);
    }
    uniforms.uFogDensity.value = fogDensity;

    if (tsunami && tsunami.state.active && tsunami.state.height > 2.0) {
      const hRatio = Math.min(1.25, tsunami.state.height / 20.0);
      const step = Math.max(0.0001, dt);

      toeDebt += step * (55 + 30 * hRatio);
      while (toeDebt >= 1) {
        toeDebt -= 1;
        emitToeFoam(tsunami, hRatio);
      }

      crestDebt += step * (65 + 40 * hRatio);
      while (crestDebt >= 1) {
        crestDebt -= 1;
        emitCrestSpray(tsunami);
      }

      mistDebt += step * (10 + 8 * hRatio);
      while (mistDebt >= 1) {
        mistDebt -= 1;
        emitCrestMist(tsunami);
      }
    } else {
      toeDebt = 0;
      crestDebt = 0;
      mistDebt = 0;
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
        // Plunging spray sheets & droplets
        velocities[i3 + 1] -= 11.8 * dt;
        velocities[i3] *= 1 - 0.7 * dt;
        velocities[i3 + 2] *= 1 - 0.7 * dt;
      } else if (kind === 3) {
        // Rolling churning whitewater foam (hugs water/ground and billows outward)
        velocities[i3 + 1] -= 3.4 * dt;
        velocities[i3] *= 1 - 1.2 * dt;
        velocities[i3 + 2] *= 1 - 1.2 * dt;
      } else {
        // Drifting sea-mist plume
        velocities[i3 + 1] -= 0.5 * dt;
        velocities[i3] *= 1 - 1.1 * dt;
        velocities[i3 + 2] *= 1 - 1.1 * dt;
      }

      offsets[i3] += velocities[i3] * dt;
      offsets[i3 + 1] += velocities[i3 + 1] * dt;
      offsets[i3 + 2] += velocities[i3 + 2] * dt;

      params[i4] += growthRates[i] * dt * 1.15;
      params[i4 + 1] += growthRates[i] * dt * 0.9;
      params[i4 + 3] += spinRates[i] * dt;

      const fadeIn = Math.min(1.0, normAge * 6.0);
      const fadeOut = Math.pow(1.0 - normAge, 1.4);
      params[i4 + 2] = fadeIn * fadeOut * maxAlphas[i];
    }

    offsetAttr.needsUpdate = true;
    paramAttr.needsUpdate = true;
    frameAttr.needsUpdate = true;
  }

  function reset() {
    toeDebt = 0;
    crestDebt = 0;
    mistDebt = 0;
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

