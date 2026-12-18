import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bayToWorld, BAY_LANDMARKS } from './island.js';

const SCANNED_VILLAGE_MODELS = {
  tikiHut: './models/tiki_hut/scene.gltf',
  surfboards: './models/surfboards/scene.gltf',
};

// 3-Tier Bay Village Zoning in bay coordinates (u: left..right, v: rear hills < 0 < sea):
// - Zone 1 (v > 6): Open sandy beach — only 1 Coastal Lodge (structures.js) + 2 compact umbrella clusters
// - Zone 2 (v in -6..-1): 2 symmetric foothill village clusters (Left & Right), alternating house models
// - Zone 3 (v in -23..-11): Upper green hill terrace houses + Watchtower + 2 Windmills
const VILLAGE_LAYOUT = {
  tikiHuts: [
    // Zone 2 Left Foothill Cluster (west edge)
    { u: -33.0, v: -2.5, yawOffset: 0.34, scale: 0.98, destructible: true },
    // Zone 2 Right Foothill Cluster (center-right)
    { u: 28.5, v: -5.2, yawOffset: -0.16, scale: 1.0, destructible: true },
    // Zone 3 Left-High Headland Terrace accent (>20m from Zone 2)
    { u: -50.0, v: -11.5, yawOffset: 0.42, scale: 0.96, destructible: false },
  ],
  bungalows: [
    // Zone 2 Left Foothill Cluster (center)
    { u: -23.5, v: -5.5, yawOffset: 0.14, scale: 1.04, roofColor: 0x2e8b99, destructible: true },
    // Zone 2 Right Foothill Cluster (inner & outer)
    { u: 19.5, v: -2.2, yawOffset: 0.18, scale: 1.02, roofColor: 0xc95a3d, destructible: true },
    { u: 36.5, v: -1.2, yawOffset: -0.36, scale: 0.96, roofColor: 0xd48b3b, destructible: true },
    // Zone 3 Upper Hilltop Terrace (between Watchtower & West Windmill)
    { u: -7.5, v: -22.5, yawOffset: 0.08, scale: 1.02, roofColor: 0xd48b3b, destructible: false },
  ],
  cottages: [
    // Zone 2 Left Foothill Cluster (east edge facing bay/courtyard)
    { u: -16.0, v: -1.8, yawOffset: -0.18, scale: 0.98, roofColor: 0xb84c35, destructible: true },
    // Zone 3 Upper Hilltop Terraces (beside West & East Windmills)
    { u: -26.5, v: -20.5, yawOffset: 0.22, scale: 1.04, roofColor: 0xb84c35, destructible: false },
    { u: 27.5, v: -20.0, yawOffset: -0.24, scale: 1.02, roofColor: 0xa84430, destructible: false },
  ],
  umbrellas: [
    // Cluster 1: West-Center Sandy Beach
    { u: -20.0, v: 14.2, colorA: 0x2e87d6, colorB: 0xf7f5ef },
    { u: -15.8, v: 14.8, colorA: 0xdd4b39, colorB: 0xf7f5ef },
    // Cluster 2: Mid-Center Sandy Beach (clean separation before Main Pier & Coastal Lodge)
    { u: -7.8, v: 14.5, colorA: 0x29a398, colorB: 0xf7f5ef },
    { u: -3.8, v: 15.0, colorA: 0x2e87d6, colorB: 0xf7f5ef },
  ],
  surfboardClusters: [
    { u: -23.2, v: 13.8 },
    { u: -0.2, v: 14.4 },
    { u: 17.2, v: 15.0 },
    { u: -12.5, v: 41.5 },
  ],
};

// Exported footprint clearances so island.js never plants trees inside village buildings/bridges/landmarks
// or directly in front of Zone 3 hilltop buildings (preserving clear 3-tier panoramic sightlines)
export const VILLAGE_CLEARANCES = (() => {
  const list = [];
  const pushBay = (u, v, r) => {
    const p = bayToWorld(u, v);
    list.push({ x: p.x, z: p.z, r });
  };
  for (const h of VILLAGE_LAYOUT.tikiHuts) {
    pushBay(h.u, h.v, 4.6);
    if (!h.destructible) pushBay(h.u, h.v + 5.8, 4.4);
  }
  for (const h of VILLAGE_LAYOUT.bungalows) {
    pushBay(h.u, h.v, 4.8);
    if (!h.destructible) pushBay(h.u, h.v + 5.8, 4.6);
  }
  for (const h of VILLAGE_LAYOUT.cottages) {
    pushBay(h.u, h.v, 4.6);
    if (!h.destructible) pushBay(h.u, h.v + 5.8, 4.6);
  }
  for (const um of VILLAGE_LAYOUT.umbrellas) pushBay(um.u, um.v, 2.2);
  for (const sb of VILLAGE_LAYOUT.surfboardClusters) pushBay(sb.u, sb.v, 2.0);
  // Beach BBQ station & village chatting courtyard clearances
  pushBay(2.0, 12.2, 3.6);
  pushBay(-26.5, -0.3, 3.2);
  pushBay(25.5, -0.3, 3.0);
  // Watchtower front sightline window
  pushBay(3.5, -8.5, 4.6);
  // Lighthouses & Windmills (+ hilltop windmill sightlines)
  pushBay(BAY_LANDMARKS.isletLeft.u, BAY_LANDMARKS.isletLeft.v, 4.6);
  pushBay(BAY_LANDMARKS.rightPromontory.u, BAY_LANDMARKS.rightPromontory.v, 4.8);
  pushBay(-13, -27, 4.8);
  pushBay(-13, -21, 4.5);
  pushBay(18, -28, 4.8);
  pushBay(18, -22, 4.5);
  // Bridge landings & piers
  pushBay(-9, 44.5, 3.0);
  pushBay(0, 46.5, 3.0);
  pushBay(27, 18, 3.0);
  pushBay(39, 27, 3.0);
  pushBay(52.5, 30.5, 2.8);
  pushBay(60.5, 31.5, 2.8);
  pushBay(14.5, 16.5, 3.0);
  pushBay(-29.0, 15.8, 3.0);
  return list;
})();

function normalizeGLTFToBase(root, targetMaxDim, targetHeight = null) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const scale = targetHeight
    ? targetHeight / Math.max(0.001, size.y)
    : targetMaxDim / Math.max(0.001, Math.max(size.x, size.y, size.z));

  const wrapper = new THREE.Group();
  root.scale.multiplyScalar(scale);
  root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  root.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      if (child.material?.map) {
        child.material.map.colorSpace = THREE.SRGBColorSpace;
        child.material.map.needsUpdate = true;
      }
    }
  });
  wrapper.add(root);
  return wrapper;
}

function buildFallbackTikiHut() {
  const g = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x7a5435, roughness: 0.85 });
  const thatchMat = new THREE.MeshStandardMaterial({ color: 0xc29752, roughness: 0.9 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x997047, roughness: 0.82 });

  const deck = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.2, 0.35, 8), deckMat);
  deck.position.y = 0.25;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.4, 7), postMat);
    post.position.set(Math.cos(a) * 1.65, 1.5, Math.sin(a) * 1.65);
    post.castShadow = true;
    g.add(post);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.75, 2.0, 8), thatchMat);
  roof.position.y = 3.55;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);
  return g;
}

function buildProceduralSurfboard(colorHex) {
  const geo = new THREE.BoxGeometry(0.42, 2.05, 0.08);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.abs(y / 1.025);
    const taper = Math.max(0.28, 1.0 - t * t * 0.68);
    pos.setX(i, pos.getX(i) * taper);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35, metalness: 0.05 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 1.02;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const grp = new THREE.Group();
  grp.add(mesh);
  return grp;
}

export async function createVillageSystem(scene, islandSystem) {
  const { getExactMeshHeight } = islandSystem;
  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const bayYaw = Math.atan2(0.6, 0.8); // Faces +v (SE ocean / open bay)
  const gltfLoader = new GLTFLoader();

  // Shared materials for procedural houses, landmarks, bridges, piers & beach props
  const woodDarkMat = new THREE.MeshStandardMaterial({ color: 0x6b472b, roughness: 0.84 });
  const woodPlankMat = new THREE.MeshStandardMaterial({ color: 0xa67c52, roughness: 0.78 });
  const creamWallMat = new THREE.MeshStandardMaterial({ color: 0xf0e4cf, roughness: 0.76 });
  const warmStoneMat = new THREE.MeshStandardMaterial({ color: 0x7c7872, roughness: 0.9 });
  const redPaintMat = new THREE.MeshStandardMaterial({ color: 0xd63b33, roughness: 0.52 });
  const whitePaintMat = new THREE.MeshStandardMaterial({ color: 0xf4efe8, roughness: 0.54 });
  const darkIronMat = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.6, metalness: 0.35 });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c4,
    emissive: new THREE.Color(0xffbe66),
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });
  const sailClothMat = new THREE.MeshStandardMaterial({ color: 0xf3ead8, roughness: 0.78 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0xffd78a,
    emissive: new THREE.Color(0xffb454),
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });

  // 1. Load real GLTF models (Tiki Hut & Surfboards)
  let tikiPrefab = null;
  const surfboardPrefabs = [];
  let loadedGltfMeshCount = 0;

  try {
    const tikiGltf = await gltfLoader.loadAsync(SCANNED_VILLAGE_MODELS.tikiHut);
    tikiGltf.scene.traverse((c) => {
      if (c.isMesh) loadedGltfMeshCount++;
    });
    tikiPrefab = normalizeGLTFToBase(tikiGltf.scene, 6.2, 6.0);
  } catch (err) {
    console.warn('[village] Tiki Hut GLTF fallback:', err);
    tikiPrefab = buildFallbackTikiHut();
  }

  try {
    const surfGltf = await gltfLoader.loadAsync(SCANNED_VILLAGE_MODELS.surfboards);
    surfGltf.scene.updateMatrixWorld(true);
    surfGltf.scene.traverse((child) => {
      if (child.isMesh && child.geometry) {
        loadedGltfMeshCount++;
        const geo = child.geometry.clone();
        geo.computeBoundingBox();
        const b = geo.boundingBox;
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        b.getSize(size);
        b.getCenter(center);

        // Boards lie along Z; stand each board upright vertically along +Y anchored at min.y = 0
        const length = Math.max(size.z, size.x, 0.001);
        const s = 2.05 / length;
        const m = child.material.clone();
        if (m.map) {
          m.map.colorSpace = THREE.SRGBColorSpace;
          m.map.needsUpdate = true;
        }
        const mesh = new THREE.Mesh(geo, m);
        mesh.rotation.x = Math.PI * 0.5;
        mesh.scale.setScalar(s);
        mesh.position.set(-center.x * s, length * 0.5 * s, center.y * s);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const holder = new THREE.Group();
        holder.add(mesh);
        surfboardPrefabs.push(holder);
      }
    });
  } catch (err) {
    console.warn('[village] Surfboards GLTF fallback:', err);
  }

  if (surfboardPrefabs.length === 0) {
    for (const c of [0xff6b4a, 0x2cb5b0, 0xf2c14e, 0x3b82f6]) {
      surfboardPrefabs.push(buildProceduralSurfboard(c));
    }
  }

  // Tracked destructible & sweeping props (low-lying structures, bridges, piers, umbrellas, chairs, surfboards, boats)
  const destructibles = [];
  const fadeableBuildings = [];
  const windmillRotors = [];
  const windmills = [];
  const redTowers = [];
  const umbrellaCaps = [];

  function registerFadeableBuilding(group, wallMeshes) {
    fadeableBuildings.push({
      group,
      pos: group.position.clone(),
      wallMeshes,
      faded: false,
    });
  }

  function setMeshGroupOpacity(meshes, opacity) {
    const isFade = opacity < 0.99;
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (!m || !m.material) continue;
      const isArr = Array.isArray(m.material);
      const mats = isArr ? m.material : [m.material];
      const nextMats = mats.map((mat) => {
        if (!mat) return mat;
        if (!mat.userData.__fadeClone) {
          const cloned = mat.clone();
          cloned.userData.__fadeClone = true;
          cloned.userData.__origTransparent = Boolean(mat.transparent);
          cloned.userData.__origOpacity = mat.opacity ?? 1.0;
          cloned.userData.__origDepthWrite = mat.depthWrite ?? true;
          return cloned;
        }
        return mat;
      });
      m.material = isArr ? nextMats : nextMats[0];
      for (const mat of nextMats) {
        if (!mat) continue;
        if (isFade) {
          mat.transparent = true;
          mat.opacity = opacity;
          mat.depthWrite = false;
        } else {
          mat.transparent = mat.userData.__origTransparent;
          mat.opacity = mat.userData.__origOpacity;
          mat.depthWrite = mat.userData.__origDepthWrite;
        }
        mat.needsUpdate = true;
      }
    }
  }

  function setSurvivorFocus(worldPos, strength = 0) {
    const s = THREE.MathUtils.clamp(strength, 0, 1);
    for (let i = 0; i < fadeableBuildings.length; i++) {
      const b = fadeableBuildings[i];
      const shouldFade = worldPos && s > 0.02 && b.pos.distanceTo(worldPos) < 8.5;
      if (shouldFade) {
        b.faded = true;
        setMeshGroupOpacity(b.wallMeshes, THREE.MathUtils.lerp(1.0, 0.16, s));
      } else if (b.faded) {
        b.faded = false;
        setMeshGroupOpacity(b.wallMeshes, 1.0);
      }
    }
  }

  function registerDestructible(group, { groundY, massFactor = 1.0, isBoat = false }) {
    // Only ~30% of collapsed village/beach pieces drift seaward; ~70% settle visibly on land
    const canSweep = (destructibles.length * 3) % 10 < 3;
    destructibles.push({
      group,
      initPos: group.position.clone(),
      initQuat: group.quaternion.clone(),
      initScale: group.scale.clone(),
      groundY,
      massFactor,
      canSweep,
      isBoat,
      broken: false,
      swept: false,
      hidden: false,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      age: 0,
      fadeScale: 1,
    });
  }

  function getMinGroundUnder(x, z, r) {
    const hc = getExactMeshHeight(x, z);
    const h1 = getExactMeshHeight(x + r, z);
    const h2 = getExactMeshHeight(x - r, z);
    const h3 = getExactMeshHeight(x, z + r);
    const h4 = getExactMeshHeight(x, z - r);
    return Math.min(hc, h1, h2, h3, h4);
  }

  // 2. Place GLTF Tiki Huts with recessed stone foundation skirts so sloped terraces never expose gaps
  const tikiPlinthGeo = new THREE.BoxGeometry(3.8, 1.35, 3.6);
  for (let i = 0; i < VILLAGE_LAYOUT.tikiHuts.length; i++) {
    const cfg = VILLAGE_LAYOUT.tikiHuts[i];
    const wp = bayToWorld(cfg.u, cfg.v);
    const hCenter = getExactMeshHeight(wp.x, wp.z);
    const gy = getMinGroundUnder(wp.x, wp.z, 1.7);
    const baseY = hCenter * 0.55 + gy * 0.45;

    const hut = new THREE.Group();
    const modelClone = tikiPrefab.clone();
    const hutWalls = [];
    modelClone.traverse((c) => {
      if (c.isMesh) hutWalls.push(c);
    });
    hut.add(modelClone);

    const skirt = new THREE.Mesh(tikiPlinthGeo, warmStoneMat);
    skirt.position.y = -0.58;
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    hut.add(skirt);

    hut.position.set(wp.x, baseY, wp.z);
    hut.rotation.y = bayYaw + cfg.yawOffset;
    hut.scale.setScalar(cfg.scale);
    rootGroup.add(hut);
    registerFadeableBuilding(hut, hutWalls);

    if (cfg.destructible) {
      registerDestructible(hut, {
        groundY: baseY,
        massFactor: 1.55,
        canSweep: i % 2 === 0,
      });
    }
  }

  // 3. House Style 2: Stylized Coastal Bungalows (deepened stilts down to -1.0m + bright painted roof)
  function createBungalowGroup(roofHex, yaw, scale = 1.0) {
    const g = new THREE.Group();
    const wallMeshes = [];
    const roofMat = new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.65 });

    // Foundation stilts & deck extending down to -1.0m (stays solid opaque even when walls fade)
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 3.6), woodPlankMat);
    deck.position.y = 0.52;
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);

    for (const sx of [-1.7, 0, 1.7]) {
      for (const sz of [-1.45, 1.45]) {
        const stilt = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 2.15, 7), woodDarkMat);
        stilt.position.set(sx, -0.35, sz);
        stilt.castShadow = true;
        g.add(stilt);
      }
    }

    const body = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.05, 2.7), creamWallMat);
    body.position.set(0, 1.7, -0.2);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    wallMeshes.push(body);

    // Front porch posts & glowing windows
    for (const sx of [-1.5, 1.5]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.1, 7), woodDarkMat);
      post.position.set(sx, 1.7, 1.55);
      post.castShadow = true;
      g.add(post);
      wallMeshes.push(post);
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.45, 0.12), woodDarkMat);
    door.position.set(0, 1.42, 1.15);
    g.add(door);
    wallMeshes.push(door);
    for (const sx of [-1.05, 1.05]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.65, 0.14), windowMat);
      win.position.set(sx, 1.8, 1.15);
      g.add(win);
      wallMeshes.push(win);
    }

    // Hip/pitched roof
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.65, 4), roofMat);
    roof.rotation.y = Math.PI * 0.25;
    roof.position.set(0, 3.45, 0.05);
    roof.castShadow = true;
    roof.receiveShadow = true;
    g.add(roof);
    wallMeshes.push(roof);

    g.rotation.y = yaw;
    g.scale.setScalar(scale);
    g.userData.wallMeshes = wallMeshes;
    return g;
  }

  for (let i = 0; i < VILLAGE_LAYOUT.bungalows.length; i++) {
    const cfg = VILLAGE_LAYOUT.bungalows[i];
    const wp = bayToWorld(cfg.u, cfg.v);
    const hCenter = getExactMeshHeight(wp.x, wp.z);
    const gy = getMinGroundUnder(wp.x, wp.z, 1.8);
    const baseY = hCenter * 0.65 + gy * 0.35;
    const bGroup = createBungalowGroup(cfg.roofColor, bayYaw + cfg.yawOffset, cfg.scale);
    bGroup.position.set(wp.x, baseY, wp.z);
    rootGroup.add(bGroup);
    registerFadeableBuilding(bGroup, bGroup.userData.wallMeshes);

    if (cfg.destructible) {
      registerDestructible(bGroup, {
        groundY: baseY,
        massFactor: 1.75,
        canSweep: i % 2 === 1,
      });
    }
  }

  // 4. House Style 3: Timber Cottages (deepened stone plinth down to -1.1m for steep hill shelves)
  function createHillsideCottage(roofHex, yaw, scale = 1.0) {
    const g = new THREE.Group();
    const wallMeshes = [];
    const roofMat = new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.7 });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.2, 3.4), warmStoneMat);
    plinth.position.y = -0.62;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.0, 2.9), woodPlankMat);
    cabin.position.y = 1.4;
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    g.add(cabin);
    wallMeshes.push(cabin);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.85, 1.75, 4), roofMat);
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = 3.22;
    roof.castShadow = true;
    roof.receiveShadow = true;
    g.add(roof);
    wallMeshes.push(roof);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.2, 0.45), warmStoneMat);
    chimney.position.set(0.85, 3.45, -0.5);
    chimney.castShadow = true;
    g.add(chimney);
    wallMeshes.push(chimney);

    for (const sx of [-0.95, 0.95]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.12), windowMat);
      win.position.set(sx, 1.55, 1.46);
      g.add(win);
      wallMeshes.push(win);
    }

    g.rotation.y = yaw;
    g.scale.setScalar(scale);
    g.userData.wallMeshes = wallMeshes;
    return g;
  }

  for (let i = 0; i < VILLAGE_LAYOUT.cottages.length; i++) {
    const cfg = VILLAGE_LAYOUT.cottages[i];
    const wp = bayToWorld(cfg.u, cfg.v);
    const hCenter = getExactMeshHeight(wp.x, wp.z);
    const gy = getMinGroundUnder(wp.x, wp.z, 1.8);
    const baseY = hCenter * 0.65 + gy * 0.35;
    const cottage = createHillsideCottage(cfg.roofColor, bayYaw + cfg.yawOffset, cfg.scale);
    cottage.position.set(wp.x, baseY, wp.z);
    rootGroup.add(cottage);
    registerFadeableBuilding(cottage, cottage.userData.wallMeshes);

    if (cfg.destructible) {
      registerDestructible(cottage, {
        groundY: baseY,
        massFactor: 1.7,
        canSweep: i % 2 === 0,
      });
    }
  }

  // 5. Two Iconic Red-and-White Striped Lighthouses (1 Front-Left Islet, 1 Right Promontory)
  function buildLighthouse(wp, totalHeight = 11.5) {
    const gy = getMinGroundUnder(wp.x, wp.z, 1.9);
    const g = new THREE.Group();
    g.position.set(wp.x, gy - 0.2, wp.z);

    // Embedded stone plinth (-1.4m deep so cliff/islet edges show zero gaps)
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.45, 2.1, 12), warmStoneMat);
    plinth.position.y = 0.05;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    // 6 alternating red & white tapered tower rings
    const bands = 6;
    const shaftH = totalHeight - 3.0;
    const bandH = shaftH / bands;
    for (let i = 0; i < bands; i++) {
      const t0 = i / bands;
      const t1 = (i + 1) / bands;
      const rBot = THREE.MathUtils.lerp(1.55, 0.96, t0);
      const rTop = THREE.MathUtils.lerp(1.55, 0.96, t1);
      const mat = i % 2 === 0 ? whitePaintMat : redPaintMat;
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, bandH + 0.02, 14), mat);
      ring.position.y = 1.05 + bandH * (i + 0.5);
      ring.castShadow = true;
      ring.receiveShadow = true;
      g.add(ring);
    }

    const topY = 1.05 + shaftH;
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.1, 0.26, 14), darkIronMat);
    gallery.position.y = topY + 0.1;
    gallery.castShadow = true;
    g.add(gallery);

    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 1.15, 12), lanternMat);
    lantern.position.y = topY + 0.8;
    g.add(lantern);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.02, 1.15, 14), redPaintMat);
    cap.position.y = topY + 1.92;
    cap.castShadow = true;
    g.add(cap);

    rootGroup.add(g);
    redTowers.push({
      group: g,
      initPos: g.position.clone(),
      initQuat: g.quaternion.clone(),
      baseY: g.position.y,
      broken: false,
      age: 0,
      axis: new THREE.Vector3(1, 0, 0),
      slideDir: new THREE.Vector3(0, 0, 1),
    });
  }

  buildLighthouse(BAY_LANDMARKS.lighthouseIslet, 11.4);
  buildLighthouse(BAY_LANDMARKS.lighthousePromontory, 12.2);

  // 6. Two Wooden Windmills on Rear Green Hilltops (destructible: blades shear off, tower collapses)
  function buildWindmill(wp, yaw, speed) {
    const gy = getMinGroundUnder(wp.x, wp.z, 1.8);

    // Stone base stays upright as a static stump; the wooden tower above tears loose in the tsunami
    const stoneBase = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 2.05, 1.8, 8), warmStoneMat);
    stoneBase.position.set(wp.x, gy - 0.15 + 0.25, wp.z);
    stoneBase.castShadow = true;
    stoneBase.receiveShadow = true;
    rootGroup.add(stoneBase);

    const g = new THREE.Group();
    g.position.set(wp.x, gy - 0.15, wp.z);
    g.rotation.y = yaw;

    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.62, 4.4, 8), woodPlankMat);
    body.position.y = 3.25;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const capGroup = new THREE.Group();
    capGroup.position.y = 6.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.42, 1.75, 8), redPaintMat);
    cap.castShadow = true;
    capGroup.add(cap);
    g.add(capGroup);

    const rotor = new THREE.Group();
    rotor.position.set(0, 5.15, 1.24);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.55, 8), woodDarkMat);
    hub.rotation.x = Math.PI * 0.5;
    rotor.add(hub);

    const arms = [];
    for (let b = 0; b < 4; b++) {
      const armPivot = new THREE.Group();
      armPivot.rotation.z = (b / 4) * Math.PI * 2 + 0.35;
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.85, 0.1), woodDarkMat);
      spar.position.y = 1.95;
      spar.castShadow = true;
      armPivot.add(spar);

      const sail = new THREE.Mesh(new THREE.BoxGeometry(0.82, 2.85, 0.04), sailClothMat);
      sail.position.set(0.42, 2.35, 0.03);
      sail.castShadow = true;
      armPivot.add(sail);

      rotor.add(armPivot);
      arms.push({
        obj: armPivot,
        initPos: armPivot.position.clone(),
        initQuat: armPivot.quaternion.clone(),
        initRotZ: armPivot.rotation.z,
      });
    }

    g.add(rotor);
    rootGroup.add(g);

    const wm = {
      group: g,
      initPos: g.position.clone(),
      initQuat: g.quaternion.clone(),
      capGroup,
      capInitPos: capGroup.position.clone(),
      capInitQuat: capGroup.quaternion.clone(),
      rotor,
      arms,
      speed,
      phase: speed * 10,
      broken: false,
      age: 0,
      leanDir: new THREE.Vector3(0, 0, 1),
      leanAxis: new THREE.Vector3(1, 0, 0),
      debris: [],
    };
    windmills.push(wm);
    windmillRotors.push({ rotor, speed, phase: speed * 10, wm });
  }

  buildWindmill(BAY_LANDMARKS.windmillWest, bayYaw + 0.18, 0.95);
  buildWindmill(BAY_LANDMARKS.windmillEast, bayYaw - 0.16, 1.08);

  // 7. Three Wooden Bridges Connecting Islets & Main Beach + Two Wooden Piers
  function buildWoodenBridge(u0, v0, u1, v1, sag = -0.35, plankCount = 14) {
    const p0 = bayToWorld(u0, v0);
    const p1 = bayToWorld(u1, v1);
    const y0 = Math.max(1.25, getExactMeshHeight(p0.x, p0.z) + 0.35);
    const y1 = Math.max(1.25, getExactMeshHeight(p1.x, p1.z) + 0.35);
    const spanVec = new THREE.Vector3(p1.x - p0.x, 0, p1.z - p0.z);
    const spanLen = spanVec.length();
    const bridgeYaw = Math.atan2(spanVec.x, spanVec.z);

    // Anchoring end pilings remain upright; bridge planks tear away on tsunami impact
    for (const end of [
      { p: p0, y: y0 },
      { p: p1, y: y1 },
    ]) {
      for (const side of [-0.95, 0.95]) {
        const px = end.p.x + Math.cos(bridgeYaw) * side;
        const pz = end.p.z - Math.sin(bridgeYaw) * side;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 3.2, 7), woodDarkMat);
        post.position.set(px, end.y - 0.35, pz);
        post.castShadow = true;
        rootGroup.add(post);
      }
    }

    const stepLen = spanLen / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const t = (i + 0.5) / plankCount;
      const arc = 4 * t * (1 - t) * sag;
      const x = THREE.MathUtils.lerp(p0.x, p1.x, t);
      const z = THREE.MathUtils.lerp(p0.z, p1.z, t);
      const y = THREE.MathUtils.lerp(y0, y1, t) + arc;

      const plankGrp = new THREE.Group();
      plankGrp.position.set(x, y, z);
      plankGrp.rotation.y = bridgeYaw;

      const slab = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.14, stepLen * 0.86), woodPlankMat);
      slab.castShadow = true;
      slab.receiveShadow = true;
      plankGrp.add(slab);

      if (i % 3 === 0) {
        for (const side of [-0.95, 0.95]) {
          const rPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 0.1), woodDarkMat);
          rPost.position.set(side, 0.42, 0);
          plankGrp.add(rPost);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, stepLen * 2.95), woodDarkMat);
          rail.position.set(side, 0.78, 0);
          plankGrp.add(rail);
        }
      }

      rootGroup.add(plankGrp);
      registerDestructible(plankGrp, {
        groundY: Math.max(0.4, getExactMeshHeight(x, z)),
        massFactor: 0.72,
        canSweep: i % 3 !== 0,
      });
    }
  }

  // Bridge 1: Front-Left Lighthouse Islet <-> Front-Center-Left Islet
  buildWoodenBridge(-7.8, 44.8, 0.4, 46.8, -0.45, 13);
  // Bridge 2: Right Main Beach <-> Front-Right Islet
  buildWoodenBridge(26.5, 16.5, 38.0, 26.8, 0.25, 15);
  // Bridge 3: Front-Right Islet <-> Outer-Right Sandbar Islet
  buildWoodenBridge(52.2, 30.8, 60.0, 31.8, 0.15, 10);

  function buildWoodenPier(uBase, vBase, length = 12.5, deckY = 1.42) {
    const pStart = bayToWorld(uBase, vBase);
    const dirX = 0.6;
    const dirZ = 0.8; // Extends SE out into bay (+v)
    const pierYaw = Math.atan2(dirX, dirZ);

    // Driven submerged timber pilings (persist as broken posts after tsunami!)
    for (let d = 1.5; d <= length; d += 3.0) {
      for (const side of [-1.0, 1.0]) {
        const px = pStart.x + dirX * d + Math.cos(pierYaw) * side;
        const pz = pStart.z + dirZ * d - Math.sin(pierYaw) * side;
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 4.2, 7), woodDarkMat);
        pile.position.set(px, deckY - 1.55, pz);
        pile.castShadow = true;
        rootGroup.add(pile);
      }
    }

    const deckSections = 6;
    const secLen = length / deckSections;
    for (let i = 0; i < deckSections; i++) {
      const d = (i + 0.5) * secLen;
      const gx = pStart.x + dirX * d;
      const gz = pStart.z + dirZ * d;
      const secGrp = new THREE.Group();
      secGrp.position.set(gx, deckY, gz);
      secGrp.rotation.y = pierYaw;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, secLen * 0.94), woodPlankMat);
      deck.castShadow = true;
      deck.receiveShadow = true;
      secGrp.add(deck);

      rootGroup.add(secGrp);
      registerDestructible(secGrp, {
        groundY: Math.max(0.2, getExactMeshHeight(gx, gz)),
        massFactor: 0.78,
        canSweep: true,
      });
    }
  }

  buildWoodenPier(14.5, 16.5, 13.5, 1.44);
  buildWoodenPier(-29.0, 15.8, 12.5, 1.40);

  // Two Moored Wooden Rowboats gently floating in the bay
  function buildRowboat(u, v, yaw) {
    const wp = bayToWorld(u, v);
    const g = new THREE.Group();
    g.position.set(wp.x, 0.18, wp.z);
    g.rotation.y = yaw;

    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.55, 3.3), woodPlankMat);
    hull.castShadow = true;
    hull.receiveShadow = true;
    g.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.1, 4), woodDarkMat);
    bow.rotation.x = Math.PI * 0.5;
    bow.rotation.y = Math.PI * 0.25;
    bow.position.z = 2.0;
    bow.castShadow = true;
    g.add(bow);

    rootGroup.add(g);
    registerDestructible(g, {
      groundY: 0.0,
      massFactor: 0.65,
      canSweep: true,
      isBoat: true,
    });
  }

  buildRowboat(16.8, 30.8, bayYaw + 0.45);
  buildRowboat(-27.0, 42.5, bayYaw - 0.55);

  // 8. Beach Umbrellas, Lounge Chairs & Real GLTF Surfboard Clusters
  function createUmbrella(colorA, colorB) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.35, 7), woodDarkMat);
    pole.position.y = 1.08;
    pole.castShadow = true;
    g.add(pole);

    const canA = new THREE.MeshStandardMaterial({ color: colorA, roughness: 0.62, side: THREE.DoubleSide });
    const canB = new THREE.MeshStandardMaterial({ color: colorB, roughness: 0.62, side: THREE.DoubleSide });

    const capGrp = new THREE.Group();
    capGrp.position.y = 2.15;
    capGrp.rotation.z = 0.12;
    const segs = 8;
    for (let s = 0; s < segs; s++) {
      const wedge = new THREE.Mesh(
        new THREE.ConeGeometry(1.38, 0.52, 3, 1, true, (s / segs) * Math.PI * 2, (Math.PI * 2) / segs),
        s % 2 === 0 ? canA : canB
      );
      wedge.castShadow = true;
      wedge.receiveShadow = true;
      capGrp.add(wedge);
    }
    g.add(capGrp);
    umbrellaCaps.push(capGrp);
    return g;
  }

  const chairMatColors = [0x9c4dcc, 0x2ca6a4, 0xe05d44];
  function createLoungeChair(colorHex) {
    const g = new THREE.Group();
    const cushionMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.7 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 1.75), woodPlankMat);
    frame.position.y = 0.16;
    frame.castShadow = true;
    g.add(frame);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 1.12), cushionMat);
    pad.position.set(0, 0.28, 0.26);
    pad.castShadow = true;
    g.add(pad);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.74), cushionMat);
    back.position.set(0, 0.48, -0.52);
    back.rotation.x = 0.55;
    back.castShadow = true;
    g.add(back);
    return g;
  }

  for (let i = 0; i < VILLAGE_LAYOUT.umbrellas.length; i++) {
    const uCfg = VILLAGE_LAYOUT.umbrellas[i];
    const wp = bayToWorld(uCfg.u, uCfg.v);
    const gy = getExactMeshHeight(wp.x, wp.z);

    const umb = createUmbrella(uCfg.colorA, uCfg.colorB);
    umb.position.set(wp.x, gy - 0.08, wp.z);
    umb.rotation.y = (i * 1.1) % (Math.PI * 2);
    rootGroup.add(umb);
    registerDestructible(umb, { groundY: gy, massFactor: 0.42, canSweep: true });

    // Place 1-2 lounge chairs right beside each beach umbrella
    const chairOffsets = i % 2 === 0 ? [-1.15, 1.15] : [1.1];
    for (let c = 0; c < chairOffsets.length; c++) {
      const cp = bayToWorld(uCfg.u + chairOffsets[c], uCfg.v + 0.85);
      const cy = getExactMeshHeight(cp.x, cp.z);
      const chair = createLoungeChair(chairMatColors[(i + c) % chairMatColors.length]);
      chair.position.set(cp.x, cy - 0.04, cp.z);
      chair.rotation.y = bayYaw + ((c === 0 ? -0.15 : 0.15));
      rootGroup.add(chair);
      registerDestructible(chair, { groundY: cy, massFactor: 0.45, canSweep: true });
    }
  }

  // Plant colorful Surfboards upright in sand clusters near huts & piers
  for (let i = 0; i < VILLAGE_LAYOUT.surfboardClusters.length; i++) {
    const sc = VILLAGE_LAYOUT.surfboardClusters[i];
    for (let k = 0; k < 2; k++) {
      const sp = bayToWorld(sc.u + (k - 0.5) * 0.72, sc.v + k * 0.2);
      const gy = getExactMeshHeight(sp.x, sp.z);
      const prefab = surfboardPrefabs[(i * 2 + k) % surfboardPrefabs.length];
      const board = prefab.clone();
      board.position.set(sp.x, gy - 0.14, sp.z);
      board.rotation.set(0.18 * (k === 0 ? 1 : -1), bayYaw + 0.35 * (k - 0.5), 0.12);
      rootGroup.add(board);
      registerDestructible(board, { groundY: gy, massFactor: 0.38, canSweep: true });
    }
  }

  // 9. Low-poly Seagull Flock circling serenely high above the crescent bay
  const seagulls = [];
  const gullBodyMat = new THREE.MeshStandardMaterial({ color: 0xf6f6f4, roughness: 0.7 });
  const gullWingMat = new THREE.MeshStandardMaterial({ color: 0xdce2ea, roughness: 0.7, side: THREE.DoubleSide });
  const gullWingGeo = new THREE.BoxGeometry(0.68, 0.03, 0.22);
  gullWingGeo.translate(0.34, 0, 0);

  for (let b = 0; b < 5; b++) {
    const bird = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.48, 5), gullBodyMat);
    body.rotation.x = Math.PI * 0.5;
    bird.add(body);

    const wingL = new THREE.Mesh(gullWingGeo, gullWingMat);
    const wingR = new THREE.Mesh(gullWingGeo, gullWingMat);
    wingR.scale.x = -1;
    bird.add(wingL, wingR);

    rootGroup.add(bird);
    const center = bayToWorld((b - 2) * 14, 10 + (b % 2) * 12);
    seagulls.push({
      bird,
      wingL,
      wingR,
      cx: center.x,
      cz: center.z,
      rx: 18 + (b % 3) * 7,
      rz: 14 + ((b + 1) % 3) * 6,
      alt: 22.5 + (b % 3) * 2.6,
      speed: 0.26 + (b % 3) * 0.05,
      phase: b * 1.35,
    });
  }

  // 10. Merge static village geometry per material + dynamic unit (draw call reduction, identical visuals)
  rootGroup.updateMatrixWorld(true);
  const mergeUnits = [];
  const dynamicRoots = new Set();
  for (const d of destructibles) {
    if (!mergeUnits.includes(d.group)) mergeUnits.push(d.group);
    dynamicRoots.add(d.group);
  }
  for (const b of fadeableBuildings) {
    if (!mergeUnits.includes(b.group)) mergeUnits.push(b.group);
    dynamicRoots.add(b.group);
  }
  for (const cap of umbrellaCaps) {
    mergeUnits.push(cap);
    dynamicRoots.add(cap);
  }
  for (const wr of windmillRotors) {
    mergeUnits.push(wr.rotor);
    dynamicRoots.add(wr.rotor);
  }
  for (const wm of windmills) {
    mergeUnits.push(wm.group);
    dynamicRoots.add(wm.group);
    dynamicRoots.add(wm.capGroup);
    for (const arm of wm.arms) dynamicRoots.add(arm.obj);
  }
  for (const tw of redTowers) {
    mergeUnits.push(tw.group);
    dynamicRoots.add(tw.group);
  }
  for (const g of seagulls) dynamicRoots.add(g.bird);

  const meshAttrSig = (geo) =>
    Object.keys(geo.attributes)
      .filter((n) => n !== 'tangent')
      .sort()
      .join(',');

  function mergeStaticUnit(unit, wallOrigins = null) {
    unit.updateMatrixWorld(true);
    const invUnit = unit.matrixWorld.clone().invert();
    const buckets = new Map();

    const visit = (node) => {
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (dynamicRoots.has(child) && child !== unit) continue;
        if (
          child.isMesh &&
          !child.isInstancedMesh &&
          !child.isSkinnedMesh &&
          child.material &&
          !Array.isArray(child.material) &&
          child.geometry
        ) {
          const geo = child.geometry;
          if (geo.attributes.position && geo.attributes.normal && geo.attributes.uv) {
            const isWall = wallOrigins ? wallOrigins.has(child) : false;
            const key = `${child.material.uuid}|${child.castShadow ? 1 : 0}|${child.receiveShadow ? 1 : 0}|${isWall ? 'W' : 'N'}|${meshAttrSig(geo)}`;
            let bucket = buckets.get(key);
            if (!bucket) {
              bucket = {
                material: child.material,
                cast: child.castShadow,
                receive: child.receiveShadow,
                wall: isWall,
                meshes: [],
              };
              buckets.set(key, bucket);
            }
            bucket.meshes.push(child);
          }
        }
        if (child.children.length > 0) visit(child);
      }
    };
    visit(unit);

    const mergedWalls = [];
    const meshesToRemove = [];
    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 2) {
        if (bucket.wall) mergedWalls.push(bucket.meshes[0]);
        continue;
      }
      const geoms = [];
      for (const mesh of bucket.meshes) {
        let g = mesh.geometry.clone();
        if (g.index) g = g.toNonIndexed();
        if (g.attributes.tangent) g.deleteAttribute('tangent');
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(invUnit, mesh.matrixWorld));
        geoms.push(g);
      }
      const mergedGeo = mergeGeometries(geoms, false);
      if (!mergedGeo) {
        if (bucket.wall) for (const m of bucket.meshes) mergedWalls.push(m);
        continue;
      }
      const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
      mergedMesh.castShadow = bucket.cast;
      mergedMesh.receiveShadow = bucket.receive;
      mergedMesh.name = 'merged-static';
      unit.add(mergedMesh);
      if (bucket.wall) mergedWalls.push(mergedMesh);
      for (const mesh of bucket.meshes) meshesToRemove.push(mesh);
    }
    for (const mesh of meshesToRemove) {
      if (mesh.parent) mesh.parent.remove(mesh);
    }
    return mergedWalls;
  }

  const fadeableByGroup = new Map(fadeableBuildings.map((b) => [b.group, b]));
  const mergedUnitSet = new Set();
  for (const unit of mergeUnits) {
    if (mergedUnitSet.has(unit)) continue;
    mergedUnitSet.add(unit);
    const fb = fadeableByGroup.get(unit);
    if (fb) {
      fb.wallMeshes = mergeStaticUnit(unit, new Set(fb.wallMeshes));
    } else {
      mergeStaticUnit(unit, null);
    }
  }
  mergeStaticUnit(rootGroup, null);

  // Dynamic wave destruction, tumbling bounce & seaward sweep-away for village props
  const flowVec = { x: 0, z: 0 };
  const spinEuler = new THREE.Euler();
  const deltaQuat = new THREE.Quaternion();
  const debrisCom = new THREE.Vector3();

  function stepLandmarkDebris(debris, dt) {
    for (let i = 0; i < debris.length; i++) {
      const d = debris[i];
      if (d.rest) continue;
      d.vel.y -= 14.5 * dt;
      d.obj.position.addScaledVector(d.vel, dt);
      spinEuler.set(d.angVel.x * dt, d.angVel.y * dt, d.angVel.z * dt);
      deltaQuat.setFromEuler(spinEuler);
      d.obj.quaternion.premultiply(deltaQuat);

      debrisCom.copy(d.comOffset).applyQuaternion(d.obj.quaternion).add(d.obj.position);
      const floorY = Math.max(getExactMeshHeight(debrisCom.x, debrisCom.z), 0.25) + d.radius;
      if (debrisCom.y < floorY) {
        d.obj.position.y += floorY - debrisCom.y;
        if (d.vel.y < -1.4) {
          d.vel.y = -d.vel.y * 0.24;
          d.vel.x *= 0.55;
          d.vel.z *= 0.55;
          d.angVel.multiplyScalar(0.5);
        } else {
          d.vel.set(0, 0, 0);
          d.angVel.multiplyScalar(Math.exp(-dt * 7.0));
          if (d.angVel.lengthSq() < 0.04) {
            d.angVel.set(0, 0, 0);
            d.rest = true;
          }
        }
      }
    }
  }

  function breakWindmill(wm, idx, tsunami) {
    wm.broken = true;
    wm.age = 0;
    const dx = tsunami.dir.x;
    const dz = tsunami.dir.y;
    wm.leanDir.set(dx + (idx === 0 ? 0.22 : -0.18), 0, dz).normalize();
    wm.leanAxis.set(wm.leanDir.z, 0, -wm.leanDir.x).normalize();

    rootGroup.updateMatrixWorld(true);

    // Red cap rips off and tumbles down the hillside
    rootGroup.attach(wm.capGroup);
    wm.debris.push({
      obj: wm.capGroup,
      vel: new THREE.Vector3(
        wm.leanDir.x * (4.5 + idx * 0.8) + (idx === 0 ? -1.4 : 1.2),
        3.2 + idx * 0.5,
        wm.leanDir.z * (4.5 + idx * 0.8) + (idx === 0 ? 1.1 : -0.9)
      ),
      angVel: new THREE.Vector3((idx === 0 ? 1 : -1) * 2.2, 1.5, (idx === 0 ? -1 : 1) * 2.8),
      comOffset: new THREE.Vector3(0, 0, 0),
      radius: 0.85,
      rest: false,
    });

    // All four blades shear off the hub and are flung with the storm gust
    for (let b = 0; b < wm.arms.length; b++) {
      const arm = wm.arms[b];
      const spinSign = b % 2 === 0 ? 1 : -1;
      const side = (((b * 2 + idx) % 3) - 1) * 1.6;
      rootGroup.attach(arm.obj);
      wm.debris.push({
        obj: arm.obj,
        vel: new THREE.Vector3(
          dx * (5.0 + b * 1.1 + idx * 0.6) + wm.leanDir.z * side + spinSign * 0.8,
          3.6 + ((b + idx) % 3) * 1.3,
          dz * (5.0 + b * 1.1 + idx * 0.6) - wm.leanDir.x * side + spinSign * 1.1
        ),
        angVel: new THREE.Vector3(spinSign * (2.8 + b * 0.5), ((b + idx) % 2 ? 1 : -1) * 1.2, -spinSign * (3.2 + b * 0.4)),
        comOffset: new THREE.Vector3(0, 2.0, 0),
        radius: 0.85,
        rest: false,
      });
    }
  }

  function update(dt, elapsedTime, tsunami) {
    // 1. Rotate hilltop Windmill sails smoothly (accelerating slightly during storm/tsunami)
    const stormBoost = tsunami?.state?.active ? 1.85 : 1.0;
    for (let i = 0; i < windmillRotors.length; i++) {
      const wr = windmillRotors[i];
      if (wr.wm && wr.wm.broken) continue;
      wr.rotor.rotation.z = -(elapsedTime * wr.speed * stormBoost + wr.phase);
    }

    // 1b. Red-white striped beacon towers topple & windmills collapse when the wave front hits them
    if (tsunami) {
      const tsuState = tsunami.state;
      for (let i = 0; i < redTowers.length; i++) {
        const tw = redTowers[i];
        if (!tw.broken) {
          if (tsuState.active) {
            const e = tsunami.evalAt(tw.group.position.x, tw.group.position.z);
            if (e.u < 2.4 && e.h > tw.baseY + 1.0) {
              tw.broken = true;
              tw.age = 0;
              tw.axis.set(tsunami.dir.y, 0, -tsunami.dir.x).normalize();
              tw.slideDir.set(tsunami.dir.x, 0, tsunami.dir.y);
            }
          }
        } else {
          tw.age += dt;
          const k = Math.min(1, tw.age / 1.05);
          const fall = 1 - Math.pow(1 - k, 3);
          const rebound = k >= 1 ? Math.exp(-(tw.age - 1.05) * 5.0) * Math.sin((tw.age - 1.05) * 17.0) * 0.045 : 0;
          const ang = Math.min(1.40, fall * 1.40 + rebound);
          tw.group.quaternion.setFromAxisAngle(tw.axis, ang).multiply(tw.initQuat);
          tw.group.position.set(
            tw.initPos.x + tw.slideDir.x * fall * 1.3,
            tw.initPos.y - fall * 0.45,
            tw.initPos.z + tw.slideDir.z * fall * 1.3
          );
        }
      }

      for (let i = 0; i < windmills.length; i++) {
        const wm = windmills[i];
        if (!wm.broken) {
          if (tsuState.active) {
            const e = tsunami.evalAt(wm.initPos.x, wm.initPos.z);
            if (e.u < 3.0) breakWindmill(wm, i, tsunami);
          }
        } else {
          wm.age += dt;
          const k = Math.min(1, wm.age / 1.3);
          const ease = 1 - Math.pow(1 - k, 3);
          wm.group.quaternion.setFromAxisAngle(wm.leanAxis, ease * 0.44).multiply(wm.initQuat);
          wm.group.position.set(
            wm.initPos.x + wm.leanDir.x * ease * 0.45,
            wm.initPos.y - ease * 0.6,
            wm.initPos.z + wm.leanDir.z * ease * 0.45
          );
          stepLandmarkDebris(wm.debris, dt);
        }
      }
    }

    // 2. Subtle sea-breeze umbrella flutter & soaring seagull flock
    for (let i = 0; i < umbrellaCaps.length; i++) {
      umbrellaCaps[i].rotation.z = 0.12 + Math.sin(elapsedTime * 2.1 + i * 1.4) * 0.04;
    }
    for (let i = 0; i < seagulls.length; i++) {
      const g = seagulls[i];
      const ang = elapsedTime * g.speed + g.phase;
      const nx = g.cx + Math.cos(ang) * g.rx;
      const nz = g.cz + Math.sin(ang) * g.rz;
      const dx = -Math.sin(ang) * g.rx;
      const dz = Math.cos(ang) * g.rz;
      g.bird.position.set(nx, g.alt + Math.sin(ang * 2.0) * 1.1, nz);
      g.bird.rotation.y = Math.atan2(dx, dz);
      const flap = Math.sin(elapsedTime * 6.8 + g.phase * 2.0) * 0.48;
      g.wingL.rotation.z = flap;
      g.wingR.rotation.z = -flap;
    }

    if (!tsunami) return;
    const recede = tsunami.state.recedeFlow || 0;

    for (let i = 0; i < destructibles.length; i++) {
      const d = destructibles[i];
      if (d.hidden) continue;

      const p = d.group.position;
      const e = tsunami.evalAt(p.x, p.z);

      if (!d.broken) {
        // Gentle moored bobbing on calm ocean before tsunami arrives
        if (d.isBoat) {
          const wY = tsunami.surfaceHeight(p.x, p.z);
          d.group.position.y = wY + 0.18 + Math.sin(elapsedTime * 2.2 + i) * 0.08;
        }

        if (tsunami.state.active && e.u < 2.2 && e.h > p.y + 0.48) {
          d.broken = true;
          const speed = tsunami.flowVelocity(p.x, p.z, flowVec);
          const push = Math.min(18.0, (4.8 + speed * 0.45) / d.massFactor);
          d.vel.set(
            tsunami.dir.x * push + ((i % 5) - 2) * 0.65,
            (2.2 + ((i * 7) % 5) * 0.45) / Math.sqrt(d.massFactor),
            tsunami.dir.y * push + ((i % 3) - 1) * 0.65
          );
          d.angVel.set(
            ((i % 2 === 0 ? 1 : -1) * 2.6) / d.massFactor,
            ((i % 3) - 1) * 1.9,
            ((i % 2 === 1 ? 1 : -1) * 2.4) / d.massFactor
          );
        }
        continue;
      }

      // Dynamic projectile + buoyancy + receding seaward sweep
      d.age += dt;
      const wY = Math.max(0.0, tsunami.surfaceHeight(p.x, p.z));
      const gY = getExactMeshHeight(p.x, p.z);

      if (d.canSweep && (recede > 0.35 || d.swept) && d.age > 0.9) {
        d.swept = true;
        const driftDist = p.distanceTo(d.initPos);
        const maxDrift = 26 + (i % 6) * 8;
        const brake = Math.max(0.0, 1.0 - driftDist / maxDrift);
        const basePull = recede > 0.1 ? Math.max(recede * 0.88, 4.4) : 1.6;
        const pull = basePull * brake;
        d.vel.x = THREE.MathUtils.lerp(d.vel.x, -tsunami.dir.x * pull, Math.min(1, dt * 2.8));
        d.vel.z = THREE.MathUtils.lerp(d.vel.z, -tsunami.dir.y * pull, Math.min(1, dt * 2.8));
        d.vel.y -= 12.0 * dt;
      } else {
        d.vel.y -= 14.5 * dt;
        const drag = Math.exp(-dt * 1.25);
        d.vel.x *= drag;
        d.vel.z *= drag;
      }

      p.x += d.vel.x * dt;
      p.y += d.vel.y * dt;
      p.z += d.vel.z * dt;

      const floorY = d.swept ? Math.max(gY + 0.12, wY + 0.08 + Math.sin(elapsedTime * 3.0 + i) * 0.14) : gY + 0.12;
      if (p.y < floorY) {
        p.y = floorY;
        if (!d.swept && d.vel.y < -0.5) {
          d.vel.y = -d.vel.y * 0.28;
          d.vel.x *= 0.65;
          d.vel.z *= 0.65;
          d.angVel.multiplyScalar(0.55);
        } else {
          d.vel.y = 0;
        }
      }

      spinEuler.set(d.angVel.x * dt, d.angVel.y * dt, d.angVel.z * dt);
      deltaQuat.setFromEuler(spinEuler);
      d.group.quaternion.premultiply(deltaQuat);
      d.angVel.multiplyScalar(Math.exp(-dt * (d.swept ? 1.8 : 0.7)));
    }
  }

  function reset() {
    setSurvivorFocus(null, 0);
    for (let i = 0; i < destructibles.length; i++) {
      const d = destructibles[i];
      d.broken = false;
      d.swept = false;
      d.hidden = false;
      d.age = 0;
      d.fadeScale = 1;
      d.vel.set(0, 0, 0);
      d.angVel.set(0, 0, 0);
      d.group.visible = true;
      d.group.position.copy(d.initPos);
      d.group.quaternion.copy(d.initQuat);
      d.group.scale.copy(d.initScale);
    }

    for (let i = 0; i < redTowers.length; i++) {
      const tw = redTowers[i];
      tw.broken = false;
      tw.age = 0;
      tw.group.position.copy(tw.initPos);
      tw.group.quaternion.copy(tw.initQuat);
    }

    for (let i = 0; i < windmills.length; i++) {
      const wm = windmills[i];
      wm.broken = false;
      wm.age = 0;
      wm.group.position.copy(wm.initPos);
      wm.group.quaternion.copy(wm.initQuat);
      wm.debris.length = 0;

      wm.capGroup.removeFromParent();
      wm.group.add(wm.capGroup);
      wm.capGroup.position.copy(wm.capInitPos);
      wm.capGroup.quaternion.copy(wm.capInitQuat);
      wm.capGroup.scale.set(1, 1, 1);
      wm.capGroup.visible = true;

      for (let b = 0; b < wm.arms.length; b++) {
        const arm = wm.arms[b];
        arm.obj.removeFromParent();
        wm.rotor.add(arm.obj);
        arm.obj.position.copy(arm.initPos);
        arm.obj.quaternion.copy(arm.initQuat);
        arm.obj.rotation.set(0, 0, arm.initRotZ);
        arm.obj.scale.set(1, 1, 1);
        arm.obj.visible = true;
      }
      wm.rotor.rotation.set(0, 0, -wm.phase);
    }
  }

  return {
    rootGroup,
    setSurvivorFocus,
    update,
    reset,
    getStats: () => ({
      loadedGltfMeshCount,
      destructibleTotal: destructibles.length,
      broken: destructibles.filter((d) => d.broken).length,
      sweptOrHidden: destructibles.filter((d) => d.swept || d.hidden).length,
      fadedBuildingCount: fadeableBuildings.filter((b) => b.faded).length,
      towersFallen: redTowers.filter((t) => t.broken).length,
      towersTotal: redTowers.length,
      windmillsDamaged: windmills.filter((w) => w.broken).length,
      windmillsTotal: windmills.length,
      windmillDebris: windmills.reduce((n, w) => n + w.debris.length, 0),
    }),
  };
}
