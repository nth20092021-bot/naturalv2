import * as THREE from 'three';
import { BUILDING_SITES, getBuildingPadHeights } from './island.js';

// Stylized procedural wood, plank, terracotta shingle, and stone materials
function createStructureMaterials() {
  // Wood plank CanvasTexture
  const plankCanvas = document.createElement('canvas');
  plankCanvas.width = 128;
  plankCanvas.height = 128;
  const pCtx = plankCanvas.getContext('2d');
  pCtx.fillStyle = '#8b6340';
  pCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 16) {
    pCtx.fillStyle = y % 32 === 0 ? 'rgba(52, 34, 18, 0.34)' : 'rgba(175, 134, 92, 0.18)';
    pCtx.fillRect(0, y, 128, 2);
  }
  for (let i = 0; i < 90; i++) {
    pCtx.fillStyle = i % 2 === 0 ? 'rgba(48, 30, 16, 0.16)' : 'rgba(165, 125, 84, 0.14)';
    pCtx.fillRect((i * 37) % 128, (i * 53) % 128, 22, 2);
  }
  const plankTex = new THREE.CanvasTexture(plankCanvas);
  plankTex.wrapS = THREE.RepeatWrapping;
  plankTex.wrapT = THREE.RepeatWrapping;
  plankTex.colorSpace = THREE.SRGBColorSpace;

  // Roof tile CanvasTexture
  const roofCanvas = document.createElement('canvas');
  roofCanvas.width = 128;
  roofCanvas.height = 128;
  const rCtx = roofCanvas.getContext('2d');
  rCtx.fillStyle = '#9c4732';
  rCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 14) {
    rCtx.fillStyle = 'rgba(48, 18, 12, 0.35)';
    rCtx.fillRect(0, y, 128, 3);
  }
  for (let x = 0; x < 128; x += 16) {
    rCtx.fillStyle = 'rgba(210, 125, 92, 0.16)';
    rCtx.fillRect(x, 0, 2, 128);
  }
  const roofTex = new THREE.CanvasTexture(roofCanvas);
  roofTex.wrapS = THREE.RepeatWrapping;
  roofTex.wrapT = THREE.RepeatWrapping;
  roofTex.colorSpace = THREE.SRGBColorSpace;

  return {
    foundation: new THREE.MeshStandardMaterial({
      color: 0x6f6b66,
      roughness: 0.92,
      metalness: 0.04,
    }),
    beam: new THREE.MeshStandardMaterial({
      map: plankTex,
      color: 0x734f30,
      roughness: 0.84,
      metalness: 0.02,
    }),
    plank: new THREE.MeshStandardMaterial({
      map: plankTex,
      color: 0xa67b50,
      roughness: 0.80,
      metalness: 0.02,
    }),
    wall: new THREE.MeshStandardMaterial({
      map: plankTex,
      color: 0xc29a6c,
      roughness: 0.78,
      metalness: 0.02,
    }),
    roof: new THREE.MeshStandardMaterial({
      map: roofTex,
      color: 0xb35239,
      roughness: 0.74,
      metalness: 0.04,
    }),
    barrel: new THREE.MeshStandardMaterial({
      map: plankTex,
      color: 0x8b5b34,
      roughness: 0.76,
      metalness: 0.08,
    }),
  };
}

/**
 * Destructible architectural compounds:
 * 1. Watchtower (Tháp canh 3 tầng) on hillside ridge
 * 2. Coastal Lodge (Nhà nghỉ chân ven biển 2 tầng + barrels + perimeter fence)
 */
export function createStructuresSystem(scene, physics, getTerrainHeight, callbacks = {}) {
  const { RAPIER, world } = physics;
  const mats = createStructureMaterials();
  const { lodgeY, watchtowerY } = getBuildingPadHeights();

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const staticFoundations = [];
  const parts = []; // All destructible physical parts
  const boxGeoCache = new Map();
  const cylGeoCache = new Map();

  function getBoxGeo(w, h, d) {
    const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`;
    if (!boxGeoCache.has(key)) {
      boxGeoCache.set(key, new THREE.BoxGeometry(w, h, d));
    }
    return boxGeoCache.get(key);
  }

  function getCylGeo(r, h) {
    const key = `${r.toFixed(3)}_${h.toFixed(3)}`;
    if (!cylGeoCache.has(key)) {
      cylGeoCache.set(key, new THREE.CylinderGeometry(r * 0.92, r, h, 10, 1));
    }
    return cylGeoCache.get(key);
  }

  // Adds a permanent stone foundation block (stays intact as ruins after tsunami)
  function addFoundationBox(cx, cy, cz, w, h, d, yaw = 0) {
    const mesh = new THREE.Mesh(getBoxGeo(w, h, d), mats.foundation);
    mesh.position.set(cx, cy, cz);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    rootGroup.add(mesh);

    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz).setRotation(q)
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w * 0.5, h * 0.5, d * 0.5).setFriction(0.9),
      body
    );
    staticFoundations.push({ mesh, body });
  }

  /**
   * Registers an individual destructible rigid-body part.
   */
  function addPart({
    building,
    tier = 0,
    role = 'plank',
    shape = 'box',
    size, // [w, h, d] for box, [radius, h, radius] for cylinder
    pos, // [x, y, z]
    euler = [0, 0, 0],
    material,
    density = 560,
    threshold = 18,
    isSmallDebris = true,
  }) {
    const [w, h, d] = size;
    const geo = shape === 'cylinder' ? getCylGeo(w * 0.5, h) : getBoxGeo(w, h, d);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const initPos = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const initQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(euler[0], euler[1], euler[2])
    );

    mesh.position.copy(initPos);
    mesh.quaternion.copy(initQuat);
    rootGroup.add(mesh);

    const part = {
      id: parts.length,
      building,
      tier,
      role,
      shape,
      size,
      halfH: Math.max(w, h, d) * 0.5,
      area: Math.max(0.18, (w + d) * 0.5 * h),
      density,
      threshold,
      isSmallDebris,
      // Barrels, fences, wall planks, railings & half of light debris float out to sea with the receding undertow
      sweepToSea:
        isSmallDebris &&
        (role === 'barrel' ||
          role === 'fence' ||
          role === 'wall' ||
          role === 'railing' ||
          parts.length % 2 === 0),
      mesh,
      initPos,
      initQuat,
      body: null,
      broken: false,
      removed: false,
      brokenAge: 0,
      groundedTimer: 0,
      seaSweepTimer: 0,
    };

    createBodyForPart(part);
    parts.push(part);
    return part;
  }

  function createBodyForPart(part) {
    const [w, h, d] = part.size;
    // Shrink physics collider slightly (94%) so tight-fitting architectural joints never pre-pop
    const s = 0.94;
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(part.initPos.x, part.initPos.y, part.initPos.z)
      .setRotation(part.initQuat)
      .setLinearDamping(part.isSmallDebris ? 0.35 : 1.55)
      .setAngularDamping(part.isSmallDebris ? 0.45 : 1.35);

    const body = world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(w * 0.5 * s, h * 0.5 * s, d * 0.5 * s)
      .setDensity(part.density)
      .setFriction(0.68)
      .setRestitution(0.14);

    world.createCollider(colDesc, body);
    part.body = body;
  }

  // Helper to place local building parts rotated around building center (bx, by, bz, yaw)
  function createBuildingHelper(buildingName, bx, by, bz, yaw) {
    const baseQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const localVec = new THREE.Vector3();
    const localQuat = new THREE.Quaternion();
    const finalQuat = new THREE.Quaternion();
    const finalEuler = new THREE.Euler();

    return function place(lx, ly, lz, size, opts = {}) {
      localVec.set(lx, ly, lz).applyQuaternion(baseQuat);
      localQuat.setFromEuler(
        new THREE.Euler(opts.rx || 0, opts.ry || 0, opts.rz || 0)
      );
      finalQuat.multiplyQuaternions(baseQuat, localQuat);
      finalEuler.setFromQuaternion(finalQuat);

      return addPart({
        building: buildingName,
        tier: opts.tier ?? 0,
        role: opts.role ?? 'plank',
        shape: opts.shape ?? 'box',
        size,
        pos: [bx + localVec.x, by + localVec.y, bz + localVec.z],
        euler: [finalEuler.x, finalEuler.y, finalEuler.z],
        material: opts.material ?? mats.plank,
        density: opts.density ?? 560,
        threshold: opts.threshold ?? 18,
        isSmallDebris: opts.isSmallDebris ?? true,
      });
    };
  }

  // ==========================================================================
  // 1. WATCHTOWER (Tháp canh 3 tầng — columns, decks, railings, stairs, cabin roof)
  // ==========================================================================
  function buildWatchtower() {
    const { x: tx, z: tz } = BUILDING_SITES.watchtower;
    const yaw = Math.atan2(0.6, 0.8); // Oriented facing SE ocean
    const baseY = watchtowerY;

    // 4 heavy stone corner footings (remain as permanent foundation ruins)
    const footSpan = 1.45;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * footSpan;
        const lz = sz * footSpan;
        const wx = tx + lx * cosY + lz * sinY;
        const wz = tz - lx * sinY + lz * cosY;
        addFoundationBox(wx, baseY + 0.15, wz, 0.72, 0.65, 0.72, yaw);
      }
    }

    const place = createBuildingHelper('watchtower', tx, baseY + 0.46, tz, yaw);
    const storyHeights = [2.45, 2.35, 2.25];
    const spans = [1.42, 1.32, 1.22];

    let curY = 0;
    for (let tier = 0; tier < 3; tier++) {
      const sh = storyHeights[tier];
      const sp = spans[tier];
      const deckW = sp * 2 + 0.55;

      // 4 structural corner posts
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          place(sx * sp, curY + sh * 0.5, sz * sp, [0.24, sh, 0.24], {
            tier,
            role: 'column',
            material: mats.beam,
            density: 680,
            threshold: 22 - tier * 3,
            // Keep lower columns as persistent wreckage tumbled around tower foundation
            isSmallDebris: tier > 0,
          });
        }
      }

      // Cross-braces on 2 sides for structural silhouette
      for (const sx of [-1, 1]) {
        place(sx * sp, curY + sh * 0.5, 0, [0.12, 0.14, sp * 1.85], {
          tier,
          role: 'brace',
          rx: sx * 0.62,
          material: mats.beam,
          threshold: 12,
          isSmallDebris: true,
        });
      }

      const deckY = curY + sh + 0.1;
      // Split floor deck into 2 plank slabs so decks fracture dramatically
      for (const half of [-1, 1]) {
        place(0, deckY, half * deckW * 0.25, [deckW, 0.18, deckW * 0.49], {
          tier,
          role: 'deck',
          material: mats.plank,
          density: 620,
          threshold: 20 - tier * 2,
          isSmallDebris: tier > 0,
        });
      }

      // Wooden railings around the deck (leave stair opening on -Z back side)
      const railY = deckY + 0.52;
      place(0, railY, sp + 0.18, [deckW - 0.1, 0.78, 0.1], {
        tier,
        role: 'railing',
        material: mats.wall,
        threshold: 9,
      });
      for (const sx of [-1, 1]) {
        place(sx * (sp + 0.18), railY, 0, [0.1, 0.78, deckW - 0.2], {
          tier,
          role: 'railing',
          material: mats.wall,
          threshold: 9,
        });
      }
      place(-deckW * 0.24, railY, -(sp + 0.18), [deckW * 0.46, 0.78, 0.1], {
        tier,
        role: 'railing',
        material: mats.wall,
        threshold: 9,
      });

      // Angled wooden staircase run climbing to this deck
      const stairLen = Math.hypot(sh, sp * 1.55);
      const stairPitch = Math.atan2(sh, sp * 1.55);
      place(sp * 0.48, curY + sh * 0.5, 0, [0.68, 0.16, stairLen], {
        tier,
        role: 'stair',
        rx: -stairPitch,
        material: mats.plank,
        threshold: 11,
      });

      curY = deckY + 0.09;
    }

    // Tier 3: Top Lookout Chòi Mái (4 cabin posts + 2 pitched roof slopes + ridge cap)
    const cabH = 1.95;
    const cabSp = 1.14;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        place(sx * cabSp, curY + cabH * 0.5, sz * cabSp, [0.2, cabH, 0.2], {
          tier: 3,
          role: 'column',
          material: mats.beam,
          threshold: 14,
        });
      }
    }

    const roofBaseY = curY + cabH + 0.28;
    for (const side of [-1, 1]) {
      place(side * 0.82, roofBaseY, 0, [1.95, 0.16, 3.15], {
        tier: 3,
        role: 'roof',
        rz: -side * 0.48,
        material: mats.roof,
        density: 590,
        threshold: 14,
        isSmallDebris: side === 1,
      });
    }
    place(0, roofBaseY + 0.46, 0, [0.34, 0.24, 3.25], {
      tier: 3,
      role: 'roof',
      material: mats.beam,
      threshold: 13,
      isSmallDebris: false,
    });
  }

  // ==========================================================================
  // 2. COASTAL LODGE (Nhà nghỉ chân ven biển 2 tầng + barrels + wooden fence)
  // ==========================================================================
  function buildCoastalLodge() {
    const { x: lx, z: lz } = BUILDING_SITES.lodge;
    const yaw = Math.atan2(0.6, 0.8); // Front porch faces SE ocean
    const baseY = lodgeY;

    // Permanent stone plinth foundation (5.4m x 4.2m) so clear ruins remain after tsunami
    addFoundationBox(lx, baseY + 0.14, lz, 5.4, 0.56, 4.2, yaw);

    const place = createBuildingHelper('lodge', lx, baseY + 0.42, lz, yaw);

    // --- Ground Floor (Tier 0): 6 frame posts + 6 detachable plank wall panels ---
    const h1 = 2.45;
    const pxCoords = [-2.35, 0, 2.35];
    const pzCoords = [-1.75, 1.75];

    for (const px of pxCoords) {
      for (const pz of pzCoords) {
        place(px, h1 * 0.5, pz, [0.24, h1, 0.24], {
          tier: 0,
          role: 'column',
          material: mats.beam,
          density: 690,
          threshold: 18,
          isSmallDebris: px === 0,
        });
      }
    }

    // Detachable ground-floor timber wall panels (front leaves central doorway open)
    place(-1.22, h1 * 0.48, 1.75, [1.95, h1 * 0.9, 0.14], {
      tier: 0,
      role: 'wall',
      material: mats.wall,
      threshold: 10,
    });
    place(1.22, h1 * 0.48, 1.75, [1.95, h1 * 0.9, 0.14], {
      tier: 0,
      role: 'wall',
      material: mats.wall,
      threshold: 10,
    });
    // Back wall (2 panels) & Side walls (2 panels)
    place(-1.18, h1 * 0.48, -1.75, [2.05, h1 * 0.9, 0.14], {
      tier: 0,
      role: 'wall',
      material: mats.wall,
      threshold: 11,
    });
    place(1.18, h1 * 0.48, -1.75, [2.05, h1 * 0.9, 0.14], {
      tier: 0,
      role: 'wall',
      material: mats.wall,
      threshold: 11,
    });
    for (const sx of [-1, 1]) {
      place(sx * 2.35, h1 * 0.48, 0, [0.14, h1 * 0.9, 3.2], {
        tier: 0,
        role: 'wall',
        material: mats.wall,
        threshold: 11,
      });
    }

    // --- Second Floor Deck & Balcony (Tier 1) ---
    const f2Y = h1 + 0.11;
    for (const half of [-1, 1]) {
      place(half * 1.32, f2Y, 0.2, [2.6, 0.2, 4.55], {
        tier: 1,
        role: 'deck',
        material: mats.plank,
        density: 640,
        threshold: 16,
        isSmallDebris: half === 1,
      });
    }

    // Ocean-facing 2nd floor balcony railings
    place(0, f2Y + 0.52, 2.38, [5.1, 0.78, 0.1], {
      tier: 1,
      role: 'railing',
      material: mats.wall,
      threshold: 8,
    });
    for (const sx of [-1, 1]) {
      place(sx * 2.5, f2Y + 0.52, 0.2, [0.1, 0.78, 4.35], {
        tier: 1,
        role: 'railing',
        material: mats.wall,
        threshold: 8,
      });
    }

    // Upper floor columns & cabin walls
    const h2 = 2.15;
    const uBase = f2Y + 0.1;
    for (const px of pxCoords) {
      for (const pz of [-1.65, 1.45]) {
        place(px, uBase + h2 * 0.5, pz, [0.22, h2, 0.22], {
          tier: 1,
          role: 'column',
          material: mats.beam,
          threshold: 15,
        });
      }
    }
    place(-1.18, uBase + h2 * 0.48, -1.65, [2.05, h2 * 0.9, 0.13], {
      tier: 1,
      role: 'wall',
      material: mats.wall,
      threshold: 9,
    });
    place(1.18, uBase + h2 * 0.48, -1.65, [2.05, h2 * 0.9, 0.13], {
      tier: 1,
      role: 'wall',
      material: mats.wall,
      threshold: 9,
    });
    for (const sx of [-1, 1]) {
      place(sx * 2.35, uBase + h2 * 0.48, -0.1, [0.13, h2 * 0.9, 2.85], {
        tier: 1,
        role: 'wall',
        material: mats.wall,
        threshold: 9,
      });
    }

    // --- Pitched Shingle Roof (Tier 2: 4 roof slabs + heavy ridge beam) ---
    const roofY = uBase + h2 + 0.48;
    for (const halfX of [-1, 1]) {
      for (const sideZ of [-1, 1]) {
        place(halfX * 1.42, roofY, sideZ * 1.05, [2.82, 0.16, 2.58], {
          tier: 2,
          role: 'roof',
          rx: sideZ * 0.44,
          material: mats.roof,
          density: 610,
          threshold: 13,
          isSmallDebris: !(halfX === -1 && sideZ === 1),
        });
      }
    }
    place(0, roofY + 0.56, 0, [5.75, 0.24, 0.28], {
      tier: 2,
      role: 'roof',
      material: mats.beam,
      threshold: 13,
      isSmallDebris: false,
    });

    // --- Wooden Barrels & Perimeter Fence around the Lodge ---
    const barrelOffsets = [
      [-3.15, 1.65],
      [-3.45, 0.85],
      [3.15, 1.85],
      [2.85, 2.45],
      [-2.15, 2.75],
    ];
    for (const [bxOff, bzOff] of barrelOffsets) {
      place(bxOff, 0.08, bzOff, [0.64, 0.86, 0.64], {
        tier: 0,
        role: 'barrel',
        shape: 'cylinder',
        material: mats.barrel,
        density: 430,
        threshold: 4.5,
        isSmallDebris: true,
      });
    }

    // Perimeter wooden post-and-rail fence sections
    const fenceDefs = [
      { lx: -3.2, lz: 3.35, w: 2.3, ry: 0 },
      { lx: 3.2, lz: 3.35, w: 2.3, ry: 0 },
      { lx: -4.35, lz: 1.5, w: 2.6, ry: Math.PI * 0.5 },
      { lx: -4.35, lz: -1.5, w: 2.6, ry: Math.PI * 0.5 },
      { lx: 4.35, lz: 1.5, w: 2.6, ry: Math.PI * 0.5 },
      { lx: 4.35, lz: -1.5, w: 2.6, ry: Math.PI * 0.5 },
    ];
    for (const f of fenceDefs) {
      place(f.lx, 0.16, f.lz, [f.w, 0.86, 0.12], {
        tier: 0,
        role: 'fence',
        ry: f.ry,
        material: mats.plank,
        density: 460,
        threshold: 4.0,
        isSmallDebris: true,
      });
    }
  }

  buildWatchtower();
  buildCoastalLodge();

  // Impact tracking so each building fires a major spray/shake burst once upon structural collapse
  const buildingBurstFired = {
    lodge: false,
    watchtower: false,
  };

  const flowVec = { x: 0, z: 0 };

  function breakPart(part, impulseX, impulseY, impulseZ) {
    if (part.broken || part.removed || !part.body) return;
    part.broken = true;
    part.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    part.body.recomputeMassPropertiesFromColliders();

    const mass = Math.max(25, part.body.mass());
    part.body.applyImpulse(
      {
        x: impulseX * mass,
        y: impulseY * mass,
        z: impulseZ * mass,
      },
      true
    );

    // Random tumbling torque
    const spin = ((part.id * 73) % 19) / 19 - 0.5;
    part.body.applyTorqueImpulse(
      {
        x: (impulseZ * 0.45 + spin * 3.5) * mass,
        y: spin * 2.8 * mass,
        z: (-impulseX * 0.45 + spin * 3.2) * mass,
      },
      true
    );
  }

  // Use sub-step impulses (`applyImpulse`) so hydrodynamic forces never accumulate across steps
  function stepHydrodynamics(subDt, tsunami) {
    if (!tsunami) return;

    const brokenCols = {
      lodge: [0, 0, 0, 0],
      watchtower: [0, 0, 0, 0],
    };

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p.removed && p.broken && p.role === 'column') {
        brokenCols[p.building][p.tier]++;
      }
    }

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.removed || !p.body) continue;

      const t = p.body.translation();
      const e = tsunami.evalAt(t.x, t.z);
      const waterY = e.h;
      const bottomY = t.y - p.size[1] * 0.5;
      const submerged = waterY - bottomY;

      if (!p.broken) {
        let lowerCollapsed = false;
        for (let lt = 0; lt <= p.tier; lt++) {
          const need = lt < p.tier ? 2 : 3;
          if (brokenCols[p.building][lt] >= need) {
            lowerCollapsed = true;
            break;
          }
        }

        if (tsunami.state.active && e.u < 2.2 && submerged > 0.12) {
          const flowSpeed = tsunami.flowVelocity(t.x, t.z, flowVec);
          const subRatio = Math.min(1.3, submerged / Math.max(0.35, p.size[1]));
          const waveForce = 0.24 * p.area * subRatio * (flowSpeed * flowSpeed + e.H * 3.4);

          if (waveForce >= p.threshold) {
            const pushBase = p.isSmallDebris ? 4.4 + flowSpeed * 0.46 : 2.2 + flowSpeed * 0.18;
            const push = Math.min(p.isSmallDebris ? 16.0 : 6.2, pushBase);
            const lift = (p.isSmallDebris ? 1.5 : 0.8) + ((p.id * 29) % 11) * 0.18;
            breakPart(p, tsunami.dir.x * push, lift, tsunami.dir.y * push);

            if (!buildingBurstFired[p.building] && (p.role === 'column' || p.role === 'wall')) {
              buildingBurstFired[p.building] = true;
              if (callbacks.onBuildingImpact) {
                callbacks.onBuildingImpact(p.building, new THREE.Vector3(t.x, t.y + 1.6, t.z));
              }
            }
            continue;
          }
        }

        if (lowerCollapsed) {
          const flowSpeed = tsunami.flowVelocity(t.x, t.z, flowVec);
          const push = tsunami.state.active ? Math.min(10.5, 2.4 + flowSpeed * 0.3) : 1.1;
          breakPart(p, tsunami.dir.x * push, 0.45, tsunami.dir.y * push);
        }
      } else {
        const recede = tsunami.state.recedeFlow || 0;
        const effectiveWaterY =
          p.sweepToSea && recede > 0.35 ? Math.max(waterY, 0.25) : waterY;
        const effSub = effectiveWaterY - bottomY;

        if (effSub > 0.05 || (p.sweepToSea && recede > 0.5)) {
          tsunami.flowVelocity(t.x, t.z, flowVec);
          const subFrac = Math.max(
            p.sweepToSea && recede > 0.5 ? 0.55 : 0.0,
            Math.min(1.0, effSub / Math.max(0.3, p.size[1]))
          );
          const mass = Math.max(20, p.body.mass());
          const vel = p.body.linvel();

          // Buoyant lift + seaward undertow pull during receding phase so barrels/walls wash out to sea
          const buoyAcc = p.sweepToSea && recede > 0.5 ? 12.6 : p.isSmallDebris ? 11.2 : 5.8;
          const ay = buoyAcc * subFrac - vel.y * 2.1 * subFrac;
          const dragRate = (p.sweepToSea && recede > 0.5 ? 3.8 : p.isSmallDebris ? 3.2 : 0.55) * subFrac;
          const ax = (flowVec.x - vel.x) * dragRate;
          const az = (flowVec.z - vel.z) * dragRate;

          p.body.applyImpulse(
            {
              x: ax * mass * subDt,
              y: ay * mass * subDt,
              z: az * mass * subDt,
            },
            true
          );
        }
      }
    }
  }

  /**
   * Syncs Three.js meshes from Rapier rigid bodies and fades out small grounded debris after 4s.
   */
  function syncVisuals(dt, tsunami) {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.removed || !p.broken || !p.body) continue;

      const tr = p.body.translation();
      const rot = p.body.rotation();
      p.mesh.position.set(tr.x, tr.y, tr.z);
      p.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

      p.brokenAge += dt;

      // Remove anything washed far out to deep sea
      if (tr.y < -14 || Math.abs(tr.x) > 175 || Math.abs(tr.z) > 175) {
        removeDebrisPart(p);
        continue;
      }

      if (p.isSmallDebris) {
        const groundY = getTerrainHeight(tr.x, tr.z);
        const vel = p.body.linvel();
        const speed = Math.hypot(vel.x, vel.y, vel.z);
        const recede = tsunami ? tsunami.state.recedeFlow || 0 : 0;

        // Floating debris swept out over open water bobs on waves, shrinks & disappears naturally
        if (p.sweepToSea && (groundY < 0.9 || recede > 0.5) && p.brokenAge > 2.2) {
          if (groundY < 0.4) {
            const bob = Math.sin(p.brokenAge * 3.6 + p.id) * 0.14;
            p.mesh.position.y = Math.max(p.mesh.position.y, bob + 0.08);
          }
          p.seaSweepTimer += dt * (groundY < 0.6 ? 1.35 : 0.75);
          if (p.seaSweepTimer > 1.6) {
            const shrinkT = Math.min(1.0, (p.seaSweepTimer - 1.6) / 1.8);
            p.mesh.scale.setScalar(Math.max(0.001, 1.0 - shrinkT));
            if (shrinkT >= 1.0) {
              removeDebrisPart(p);
              continue;
            }
          }
        }

        const waterY = tsunami ? tsunami.surfaceHeight(tr.x, tr.z) : 0;
        const onGround = tr.y <= groundY + p.halfH + 0.55 && (speed < 2.2 || tr.y >= waterY - 0.3);

        if (onGround || p.brokenAge > 6.5) {
          p.groundedTimer += dt;
        }

        if (p.groundedTimer >= 4.0) {
          const shrinkT = Math.min(1.0, (p.groundedTimer - 4.0) / 0.65);
          const s = Math.max(0.001, 1.0 - shrinkT);
          p.mesh.scale.setScalar(Math.min(p.mesh.scale.x, s));
          if (shrinkT >= 1.0) {
            removeDebrisPart(p);
          }
        }
      }
    }
  }

  function removeDebrisPart(p) {
    if (p.removed) return;
    p.removed = true;
    rootGroup.remove(p.mesh);
    if (p.body) {
      world.removeRigidBody(p.body);
      p.body = null;
    }
  }

  function reset() {
    buildingBurstFired.lodge = false;
    buildingBurstFired.watchtower = false;

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.body) {
        world.removeRigidBody(p.body);
        p.body = null;
      }
      p.broken = false;
      p.removed = false;
      p.brokenAge = 0;
      p.groundedTimer = 0;
      p.seaSweepTimer = 0;
      p.mesh.scale.set(1, 1, 1);
      p.mesh.position.copy(p.initPos);
      p.mesh.quaternion.copy(p.initQuat);
      if (!p.mesh.parent) {
        rootGroup.add(p.mesh);
      }
      createBodyForPart(p);
    }
  }

  function getStats() {
    let brokenCount = 0;
    let removedCount = 0;
    for (const p of parts) {
      if (p.broken) brokenCount++;
      if (p.removed) removedCount++;
    }
    return {
      total: parts.length,
      broken: brokenCount,
      removed: removedCount,
      foundations: staticFoundations.length,
    };
  }

  return {
    sites: BUILDING_SITES,
    padHeights: { lodgeY, watchtowerY },
    stepHydrodynamics,
    syncVisuals,
    reset,
    getStats,
  };
}
