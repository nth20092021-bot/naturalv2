import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { STUDENTS_DATA } from './studentsData.js';
import { bayToWorld } from './island.js';

const TARGET_HEIGHT = 1.85;
const HEAD_BONE_REGEX = /head/i;
const HAIR_NAME_REGEX = /(hair|toc|tóc|bangs|ponytail|fringe|scalp)/i;

// Fallback high-res PBR texture sets from existing GLB assets in case Mixamo FBX omits textures
const FALLBACK_TEXTURE_SETS = {
  male: {
    diff: './models/student_male/textures/Material_0.001_baseColor.png',
    nor: './models/student_male/textures/Material_0.001_normal.jpeg',
    rough: './models/student_male/textures/Material_0.001_metallicRoughness.png',
  },
  female: {
    diff: './models/student_female/textures/Material_0_baseColor.jpeg',
    nor: './models/student_female/textures/Material_0_normal.jpeg',
    rough: './models/student_female/textures/Material_0_metallicRoughness.png',
  },
};

const GLB_FALLBACK_PATHS = {
  female: './models/student_female/scene.gltf',
  male: './models/student_male/scene.gltf',
};

// Eight unobstructed showcase camera viewpoints rotating every 3.0s across beach, villages, islets & hilltop vista
export function getShowcaseShots() {
  const shotAt = (camU, camV, camY, lookU, lookV, lookY, orbitRadius = 1.6) => {
    const c = bayToWorld(camU, camV);
    const l = bayToWorld(lookU, lookV);
    return {
      camPos: new THREE.Vector3(c.x, camY, c.z),
      lookAt: new THREE.Vector3(l.x, lookY, l.z),
      orbitRadius,
    };
  };

  return [
    shotAt(1.8, 19.8, 3.1, 2.0, 12.2, 1.45, 1.6),
    shotAt(-12.2, 22.8, 4.1, -11.8, 14.8, 1.45, 1.7),
    shotAt(14.5, 23.2, 3.6, 15.6, 14.2, 1.65, 1.6),
    shotAt(-24.8, 8.8, 4.2, -26.5, -0.5, 1.85, 1.5),
    shotAt(34.0, 12.5, 6.2, 25.5, -0.3, 2.2, 2.0),
    shotAt(-26.0, 54.0, 7.5, -4.0, 14.0, 3.5, 2.4),
    shotAt(-22.0, -34.0, 24.5, 4.0, -18.0, 14.0, 2.8),
    shotAt(28.0, 92.0, 34.0, 0.0, 8.0, 5.5, 4.5),
  ];
}

// Categorize an animation filename (case-insensitive) into semantic clip slots
function classifyClipRoles(filename) {
  const n = filename.toLowerCase();
  const roles = [];
  if (/swim|tread(?!mill)/i.test(n)) roles.push('swim');
  if (/lay/i.test(n)) roles.push('lay');
  if (/run|treadmill/i.test(n)) roles.push('run');
  if (/walk/i.test(n)) roles.push('walk');
  if (/argu/i.test(n)) roles.push('talk2');
  if (/talk/i.test(n)) roles.push('talk');
  if (/samba|cheer|victory/i.test(n)) roles.push('cheer');
  if (/hip\s*hop.*\(1\)/i.test(n)) roles.push('dance2');
  else if (/hip\s*hop|dance/i.test(n)) roles.push('dance');
  if (/crouch|hide/i.test(n)) roles.push('crouch');
  if (/idle|breath/i.test(n) && !/lay/i.test(n)) roles.push('idle');
  return roles;
}

// Prevent Mixamo horizontal root displacement / turn drift so locomotion matches world movement
function sanitizeMixamoClip(clip, role) {
  const cloned = clip.clone();
  cloned.name = `${role}_${clip.name || 'anim'}`;

  for (const track of cloned.tracks) {
    if (role !== 'lay' && /hips\.position$/i.test(track.name) && track.values.length >= 3) {
      const x0 = track.values[0];
      const z0 = track.values[2];
      for (let i = 0; i < track.values.length; i += 3) {
        track.values[i] = x0;
        track.values[i + 2] = z0;
      }
    }

    // Lock accumulated yaw turn on Walking Left Turn / Run so locomotion follows world path cleanly
    if ((role === 'walk' || role === 'run') && /hips\.quaternion$/i.test(track.name) && track.values.length >= 4) {
      const q0 = new THREE.Quaternion(track.values[0], track.values[1], track.values[2], track.values[3]);
      const e0 = new THREE.Euler().setFromQuaternion(q0, 'YXZ');
      const qi = new THREE.Quaternion();
      const ei = new THREE.Euler(0, 0, 0, 'YXZ');
      for (let i = 0; i < track.values.length; i += 4) {
        qi.set(track.values[i], track.values[i + 1], track.values[i + 2], track.values[i + 3]);
        ei.setFromQuaternion(qi, 'YXZ');
        ei.y = e0.y;
        qi.setFromEuler(ei);
        track.values[i] = qi.x;
        track.values[i + 1] = qi.y;
        track.values[i + 2] = qi.z;
        track.values[i + 3] = qi.w;
      }
    }
  }
  return cloned;
}

function findHeadBone(root) {
  let found = null;
  root.traverse((obj) => {
    if (obj.isBone && !found && HEAD_BONE_REGEX.test(obj.name) && !/end|top|nub/i.test(obj.name)) {
      found = obj;
    }
  });
  return found;
}

function stampNormalizedHeightAndMaterials(wrapper, fallbackMaps) {
  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);

  const scale = TARGET_HEIGHT / Math.max(0.01, size.y);
  const inner = wrapper.children[0];
  inner.scale.multiplyScalar(scale);

  wrapper.updateMatrixWorld(true);
  const normBox = new THREE.Box3().setFromObject(wrapper);
  normBox.getCenter(center);
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.y -= normBox.min.y;
  wrapper.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  const modelH = Math.max(0.5, finalSize.y);

  const bones = [];
  const meshNames = [];
  const hairMeshes = [];
  const materialNames = new Set();
  const headBone = findHeadBone(wrapper);

  const vTmp = new THREE.Vector3();

  wrapper.traverse((obj) => {
    if (obj.isBone) bones.push(obj);
    if (!obj.isMesh) return;

    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false; // Prevent skinned bounds clipping while swimming/running/dancing
    meshNames.push(obj.name || '(unnamed)');

    // Stamp bind-pose upright normalized height & head-bone skin weight for hair-only recoloring
    if (obj.geometry?.attributes?.position) {
      const pos = obj.geometry.attributes.position;
      const yNorm = new Float32Array(pos.count);
      const headWeight = new Float32Array(pos.count);

      const headBoneIndices = new Set();
      if (obj.isSkinnedMesh && obj.skeleton && headBone) {
        const collectHeadSubtree = (node) => {
          const bIdx = obj.skeleton.bones.indexOf(node);
          if (bIdx >= 0) headBoneIndices.add(bIdx);
          for (const ch of node.children) collectHeadSubtree(ch);
        };
        collectHeadSubtree(headBone);
      }

      const skinIdxAttr = obj.geometry.attributes.skinIndex;
      const skinWAttr = obj.geometry.attributes.skinWeight;
      const hasSkinWeights = headBoneIndices.size > 0 && skinIdxAttr && skinWAttr;

      for (let i = 0; i < pos.count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        const yn = THREE.MathUtils.clamp(vTmp.y / modelH, 0, 1);
        yNorm[i] = yn;

        if (hasSkinWeights) {
          let hw = 0;
          if (headBoneIndices.has(skinIdxAttr.getX(i))) hw += skinWAttr.getX(i);
          if (headBoneIndices.has(skinIdxAttr.getY(i))) hw += skinWAttr.getY(i);
          if (headBoneIndices.has(skinIdxAttr.getZ(i))) hw += skinWAttr.getZ(i);
          if (headBoneIndices.has(skinIdxAttr.getW(i))) hw += skinWAttr.getW(i);
          headWeight[i] = THREE.MathUtils.clamp(hw, 0, 1);
        } else {
          headWeight[i] = THREE.MathUtils.smoothstep(yn, 0.81, 0.85);
        }
      }
      obj.geometry.setAttribute('aStudentYNorm', new THREE.BufferAttribute(yNorm, 1));
      obj.geometry.setAttribute('aHeadWeight', new THREE.BufferAttribute(headWeight, 1));
    }

    const isArray = Array.isArray(obj.material);
    const upgraded = (isArray ? obj.material : [obj.material]).map((m) => {
      if (!m) return m;
      materialNames.add(m.name || '(unnamed)');
      const hasEmbeddedMap = Boolean(m.map && m.map.image);
      const diffMap = hasEmbeddedMap ? m.map : fallbackMaps.diff;
      if (diffMap) {
        diffMap.colorSpace = THREE.SRGBColorSpace;
        diffMap.needsUpdate = true;
      }

      return new THREE.MeshStandardMaterial({
        name: m.name,
        map: diffMap || null,
        normalMap: m.normalMap?.image ? m.normalMap : fallbackMaps.nor || null,
        roughnessMap: m.roughnessMap?.image ? m.roughnessMap : fallbackMaps.rough || null,
        color: 0xffffff,
        roughness: 0.74,
        metalness: 0.04,
      });
    });

    obj.material = isArray ? upgraded : upgraded[0];
    if (HAIR_NAME_REGEX.test(obj.name || '')) hairMeshes.push(obj.name || '(unnamed)');
  });

  return {
    prefab: wrapper,
    height: modelH,
    width: finalSize.x,
    depth: finalSize.z,
    headY: modelH * 0.88,
    headHalfWidth: THREE.MathUtils.clamp(finalSize.x * 0.18, 0.13, 0.22),
    meta: {
      hasSkeleton: bones.length > 0,
      boneCount: bones.length,
      headBoneName: headBone?.name || null,
      meshNames,
      hairMeshes,
      materialNames: Array.from(materialNames),
    },
  };
}

function applyStudentHairColor(root, student, hasSeparateHairMesh, matPool = null) {
  const targetColor = new THREE.Color(student.hairColor);
  const isLightened = student.hairType === 'brown' || student.hairType === 'blonde';

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const isArray = Array.isArray(obj.material);
    const clonedMats = (isArray ? obj.material : [obj.material]).map((srcMat) => {
      const matName = srcMat.name || '';
      const meshIsHair = HAIR_NAME_REGEX.test(obj.name || '') || HAIR_NAME_REGEX.test(matName);
      const poolKey = matPool
        ? `${student.gender}:${student.hairType}:${srcMat.uuid}:${hasSeparateHairMesh && meshIsHair ? 'H' : 'B'}`
        : null;
      if (poolKey && matPool.has(poolKey)) {
        return matPool.get(poolKey);
      }

      if (hasSeparateHairMesh && meshIsHair) {
        const hairMat = new THREE.MeshStandardMaterial({
          name: `${matName}_${student.hairType}`,
          color: targetColor,
          roughness: student.hairType === 'black' ? 0.58 : 0.46,
          metalness: 0.05,
        });
        if (poolKey) matPool.set(poolKey, hairMat);
        return hairMat;
      }

      const cloned = srcMat.clone();
      if (cloned.map) cloned.map.colorSpace = THREE.SRGBColorSpace;

      if (!hasSeparateHairMesh && isLightened) {
        const uniforms = {
          uHairTarget: { value: targetColor.clone() },
        };

        cloned.onBeforeCompile = (shader) => {
          shader.uniforms.uHairTarget = uniforms.uHairTarget;

          shader.vertexShader = shader.vertexShader
            .replace(
              '#include <common>',
              /* glsl */ `
              #include <common>
              attribute float aStudentYNorm;
              attribute float aHeadWeight;
              varying float vStudentYNorm;
              varying float vHeadWeight;
              `
            )
            .replace(
              '#include <begin_vertex>',
              /* glsl */ `
              #include <begin_vertex>
              vStudentYNorm = aStudentYNorm;
              vHeadWeight = aHeadWeight;
              `
            );

          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              /* glsl */ `
              #include <common>
              uniform vec3 uHairTarget;
              varying float vStudentYNorm;
              varying float vHeadWeight;
              `
            )
            .replace(
              '#include <map_fragment>',
              /* glsl */ `
              #include <map_fragment>
              float hairLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
              float headBoneMask = smoothstep(0.18, 0.52, vHeadWeight);
              float heightMask = smoothstep(0.74, 0.78, vStudentYNorm);
              float darkMask = 1.0 - smoothstep(0.08, 0.28, hairLuma);
              float hairMask = headBoneMask * heightMask * darkMask;
              float texDetail = mix(0.84, 1.16, clamp(hairLuma * 6.5, 0.0, 1.0));
              diffuseColor.rgb = mix(diffuseColor.rgb, uHairTarget * texDetail, hairMask);
              `
            )
            .replace(
              '#include <roughnessmap_fragment>',
              /* glsl */ `
              #include <roughnessmap_fragment>
              roughnessFactor = mix(roughnessFactor, 0.48, hairMask * 0.65);
              `
            );
        };
        cloned.customProgramCacheKey = () => 'student-baked-hair-v5';
      }

      if (poolKey) matPool.set(poolKey, cloned);
      return cloned;
    });

    obj.material = isArray ? clonedMats : clonedMats[0];
  });
}

// Collapse the 124k-triangle Mixamo skinned meshes down to a game-ready budget while
// keeping bind-pose UVs, normals and skin weights intact (huge win for 29 clones + shadow pass).
async function optimizePrefabSkinnedMeshes(root, targetTriangles) {
  const stats = { before: 0, after: 0, simplified: [] };
  if (!MeshoptSimplifier.supported) return stats;
  await MeshoptSimplifier.ready;

  root.traverse((obj) => {
    if (!obj.isSkinnedMesh || !obj.geometry) return;
    const geo = obj.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr) return;
    const srcIndex = geo.index ? geo.index.array : null;
    const srcTris = Math.floor((srcIndex ? srcIndex.length : posAttr.count) / 3);
    stats.before += srcTris;
    if (srcTris <= targetTriangles * 1.25) {
      stats.after += srcTris;
      return;
    }

    let indexed = geo;
    try {
      if (!geo.index) indexed = mergeVertices(geo, 1e-4);
    } catch (err) {
      console.warn('[students] mergeVertices skipped:', err);
      stats.after += srcTris;
      return;
    }

    const pos = indexed.attributes.position;
    const vertCount = pos.count;
    const indices = new Uint32Array(indexed.index.array);
    const uvAttr = indexed.attributes.uv;
    const normAttr = indexed.attributes.normal;

    // Attribute-aware simplification protects UV seams and surface shading while decimating
    const attrs = new Float32Array(vertCount * 5);
    for (let i = 0; i < vertCount; i++) {
      const o = i * 5;
      attrs[o] = uvAttr ? uvAttr.getX(i) : 0;
      attrs[o + 1] = uvAttr ? uvAttr.getY(i) : 0;
      attrs[o + 2] = normAttr ? normAttr.getX(i) : 0;
      attrs[o + 3] = normAttr ? normAttr.getY(i) : 1;
      attrs[o + 4] = normAttr ? normAttr.getZ(i) : 0;
    }

    const targetIndexCount = Math.min(indices.length, targetTriangles * 3);
    let simplifiedIndex;
    try {
      const [result] = MeshoptSimplifier.simplifyWithAttributes(
        indices,
        new Float32Array(pos.array),
        3,
        attrs,
        5,
        [0.6, 0.6, 0.25, 0.25, 0.25],
        null,
        targetIndexCount,
        0.03,
        ['LockBorder']
      );
      simplifiedIndex = result;
    } catch (err) {
      console.warn('[students] simplifyWithAttributes skipped:', err);
      stats.after += srcTris;
      return;
    }

    if (!simplifiedIndex || simplifiedIndex.length === 0 || simplifiedIndex.length >= indices.length * 0.92) {
      stats.after += srcTris;
      return;
    }

    // Compact referenced vertices into fresh attribute buffers
    const newVertCount = new Uint32Array(simplifiedIndex.length);
    const remap = new Int32Array(vertCount).fill(-1);
    let nextVert = 0;
    for (let i = 0; i < simplifiedIndex.length; i++) {
      const oldIdx = simplifiedIndex[i];
      let ni = remap[oldIdx];
      if (ni === -1) {
        ni = nextVert++;
        remap[oldIdx] = ni;
      }
      newVertCount[i] = ni;
    }

    const newGeo = new THREE.BufferGeometry();
    for (const name of Object.keys(indexed.attributes)) {
      const attr = indexed.attributes[name];
      const itemSize = attr.itemSize;
      const out = new attr.array.constructor(nextVert * itemSize);
      for (let oldIdx = 0; oldIdx < vertCount; oldIdx++) {
        const ni = remap[oldIdx];
        if (ni === -1) continue;
        const srcOff = oldIdx * itemSize;
        const dstOff = ni * itemSize;
        for (let k = 0; k < itemSize; k++) out[dstOff + k] = attr.array[srcOff + k];
      }
      newGeo.setAttribute(name, new THREE.BufferAttribute(out, itemSize, attr.normalized));
    }
    newGeo.setIndex(new THREE.BufferAttribute(newVertCount, 1));
    newGeo.computeBoundingBox();
    newGeo.computeBoundingSphere();

    obj.geometry = newGeo;
    if (indexed !== geo) indexed.dispose();
    geo.dispose();

    const finalTris = Math.floor(newVertCount.length / 3);
    stats.after += finalTris;
    stats.simplified.push({ name: obj.name, from: srcTris, to: finalTris });
  });

  return stats;
}

async function loadGenderRigAndAnimations(genderKey, fileList, fbxLoader, gltfLoader, fallbackMapsPromise) {
  const clips = {};
  const loadedFiles = [];
  let baseScene = null;

  // Fast path: load single base FBX + pre-baked compact clips.json + fallback PBR maps in parallel
  try {
    const [clipsRes, fallbackMaps] = await Promise.all([
      fetch(`./models/${genderKey}/clips.json`),
      fallbackMapsPromise,
    ]);

    if (clipsRes.ok) {
      const clipsData = await clipsRes.json();
      const baseFile = clipsData?.baseFile || 'Talking.fbx';
      const baseUrl = `./models/${genderKey}/${encodeURIComponent(baseFile)}`;
      const fbx = await fbxLoader.loadAsync(baseUrl);

      let hasMesh = false;
      fbx.traverse((c) => {
        if (c.isMesh) hasMesh = true;
      });
      if (hasMesh) baseScene = fbx;

      if (clipsData?.clips) {
        for (const [role, clipJson] of Object.entries(clipsData.clips)) {
          clips[role] = THREE.AnimationClip.parse(clipJson);
        }
      }
      if (Array.isArray(clipsData?.loadedFiles)) {
        loadedFiles.push(...clipsData.loadedFiles);
      } else {
        loadedFiles.push(baseFile);
      }

      if (baseScene) {
        const wrapper = new THREE.Group();
        wrapper.add(baseScene);
        const simplifyStats = await optimizePrefabSkinnedMeshes(baseScene, genderKey === 'girl' ? 15000 : 9000);
        const normalized = stampNormalizedHeightAndMaterials(wrapper, fallbackMaps);
        normalized.meta.simplify = simplifyStats;
        return {
          ...normalized,
          clips,
          loadedFiles,
          clipKeys: Object.keys(clips),
        };
      }
    }
  } catch (err) {
    console.warn(`[students] Fast clips.json load fallback for ${genderKey}:`, err);
  }

  const fallbackMaps = await fallbackMapsPromise;

  // Fallback: load individual FBXs from manifest
  const ordered = [...fileList].sort((a, b) => {
    const score = (name) => (/talking/i.test(name) ? 0 : /argu/i.test(name) ? 1 : 2);
    return score(a) - score(b);
  });

  for (const filename of ordered) {
    const url = `./models/${genderKey}/${encodeURIComponent(filename)}`;
    try {
      const fbx = await fbxLoader.loadAsync(url);
      loadedFiles.push(filename);

      if (!baseScene) {
        let hasMesh = false;
        fbx.traverse((c) => {
          if (c.isMesh) hasMesh = true;
        });
        if (hasMesh) baseScene = fbx;
      }

      if (fbx.animations && fbx.animations.length > 0) {
        const rawClip = fbx.animations[0];
        const roles = classifyClipRoles(filename);
        for (const role of roles) {
          if (!clips[role]) {
            clips[role] = sanitizeMixamoClip(rawClip, role);
          }
        }
        if (roles.includes('talk') && !clips.idle) {
          clips.idle = sanitizeMixamoClip(rawClip, 'idle');
        }
      }
    } catch (err) {
      console.warn(`[students] Skipping FBX ${url}:`, err);
    }
  }

  if (baseScene) {
    const wrapper = new THREE.Group();
    wrapper.add(baseScene);
    const simplifyStats = await optimizePrefabSkinnedMeshes(baseScene, genderKey === 'girl' ? 15000 : 9000);
    const normalized = stampNormalizedHeightAndMaterials(wrapper, fallbackMaps);
    normalized.meta.simplify = simplifyStats;
    return {
      ...normalized,
      clips,
      loadedFiles,
      clipKeys: Object.keys(clips),
    };
  }

  // Fallback to GLTF if FBX folder is missing
  const gltf = await gltfLoader.loadAsync(GLB_FALLBACK_PATHS[genderKey]);
  const wrapper = new THREE.Group();
  wrapper.add(gltf.scene);
  const simplifyStats = await optimizePrefabSkinnedMeshes(gltf.scene, genderKey === 'girl' ? 15000 : 9000);
  const normalized = stampNormalizedHeightAndMaterials(wrapper, fallbackMaps);
  normalized.meta.simplify = simplifyStats;
  return {
    ...normalized,
    clips: {},
    loadedFiles: [],
    clipKeys: [],
  };
}

export async function createStudentsSystem(scene, hidingSpots, islandSystem) {
  const fbxLoader = new FBXLoader();
  const gltfLoader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();
  const { getExactMeshHeight } = islandSystem;
  const spotMap = new Map(hidingSpots.map((s) => [s.id, s]));

  // Load animations manifest auto-scanned from public/models/boy & girl
  let manifest = { boy: [], girl: [] };
  const manifestPromise = fetch('./models/animations.json')
    .then((res) => (res.ok ? res.json() : manifest))
    .catch(() => manifest);

  async function loadFallbackMaps(urls) {
    const safeTex = async (url, isSRGB) => {
      try {
        const t = await texLoader.loadAsync(url);
        t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        return t;
      } catch {
        return null;
      }
    };
    const [diff, nor, rough] = await Promise.all([
      safeTex(urls.diff, true),
      safeTex(urls.nor, false),
      safeTex(urls.rough, false),
    ]);
    return { diff, nor, rough };
  }

  const maleMapsPromise = loadFallbackMaps(FALLBACK_TEXTURE_SETS.male);
  const femaleMapsPromise = loadFallbackMaps(FALLBACK_TEXTURE_SETS.female);
  manifest = await manifestPromise;

  const [boyRig, girlRig] = await Promise.all([
    loadGenderRigAndAnimations('boy', manifest.boy || [], fbxLoader, gltfLoader, maleMapsPromise),
    loadGenderRigAndAnimations('girl', manifest.girl || [], fbxLoader, gltfLoader, femaleMapsPromise),
  ]);

  const genderRigs = {
    male: boyRig,
    female: girlRig,
  };

  const group = new THREE.Group();
  scene.add(group);
  const bayYaw = Math.atan2(0.6, 0.8);

  // ============================================================================
  // Shared Resort Activity Props (BBQ Grill + Cooler, Headphones, Swim Rings)
  // ============================================================================
  const propIronMat = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.55, metalness: 0.45 });
  const propWoodMat = new THREE.MeshStandardMaterial({ color: 0x8d5b35, roughness: 0.8 });
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff5a1f,
    emissive: new THREE.Color(0xff5a1f),
    emissiveIntensity: 2.2,
    roughness: 0.4,
  });
  const flameMat = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: new THREE.Color(0xff8c24),
    emissiveIntensity: 2.0,
    transparent: true,
    opacity: 0.85,
  });
  const meatMat = new THREE.MeshStandardMaterial({ color: 0xa6462b, roughness: 0.65 });
  const vegMat = new THREE.MeshStandardMaterial({ color: 0x67a338, roughness: 0.7 });
  const coolerMat = new THREE.MeshStandardMaterial({ color: 0x2b7de0, roughness: 0.45 });
  const whiteTrimMat = new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.5 });
  const smokeMat = new THREE.MeshBasicMaterial({
    color: 0xf5f5f5,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const ringMats = [
    new THREE.MeshStandardMaterial({ color: 0xff4d6d, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0x2ec4b6, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0xff9f1c, roughness: 0.35 }),
  ];
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const phoneBandMat = new THREE.MeshStandardMaterial({ color: 0x22242a, roughness: 0.45, metalness: 0.3 });
  const phoneCupMats = [
    new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0x06d6a0, roughness: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.35 }),
  ];

  const sweepableProps = [];
  function registerSweepProp(obj, groundY, massFactor = 0.65) {
    sweepableProps.push({
      obj,
      initPos: obj.position.clone(),
      initQuat: obj.quaternion.clone(),
      initScale: obj.scale.clone(),
      groundY,
      massFactor,
      broken: false,
      swept: false,
      hidden: false,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      age: 0,
      fadeScale: 1,
    });
  }

  // BBQ Grill & Cooler
  const bbqWorld = bayToWorld(2.0, 12.2);
  const bbqGroundY = getExactMeshHeight(bbqWorld.x, bbqWorld.z);
  const bbqGroup = new THREE.Group();
  bbqGroup.position.set(bbqWorld.x, bbqGroundY - 0.04, bbqWorld.z);
  bbqGroup.rotation.y = bayYaw;

  for (const sx of [-0.42, 0.42]) {
    for (const sz of [-0.28, 0.28]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.78, 6), propIronMat);
      leg.position.set(sx, 0.38, sz);
      leg.castShadow = true;
      bbqGroup.add(leg);
    }
  }
  const grillTub = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.28, 0.72), propIronMat);
  grillTub.position.y = 0.84;
  grillTub.castShadow = true;
  bbqGroup.add(grillTub);

  const coalBed = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.56), emberMat);
  coalBed.position.y = 0.96;
  bbqGroup.add(coalBed);

  const flameGlow = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.28, 5), flameMat);
  flameGlow.position.set(0, 1.08, 0);
  bbqGroup.add(flameGlow);

  const bbqLight = new THREE.PointLight(0xff7b29, 1.2, 6.5);
  bbqLight.position.set(0, 1.35, 0);
  bbqGroup.add(bbqLight);

  for (let s = -2; s <= 2; s++) {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.62, 5), propWoodMat);
    stick.rotation.x = Math.PI * 0.5;
    stick.position.set(s * 0.18, 1.03, 0);
    bbqGroup.add(stick);
    const skewerItem = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.18), s % 2 === 0 ? meatMat : vegMat);
    skewerItem.position.set(s * 0.18, 1.04, (s % 2) * 0.08);
    bbqGroup.add(skewerItem);
  }
  group.add(bbqGroup);
  registerSweepProp(bbqGroup, bbqGroundY, 0.75);

  const coolerWp = bayToWorld(3.35, 12.6);
  const coolerY = getExactMeshHeight(coolerWp.x, coolerWp.z);
  const coolerGroup = new THREE.Group();
  coolerGroup.position.set(coolerWp.x, coolerY - 0.02, coolerWp.z);
  coolerGroup.rotation.y = bayYaw - 0.35;
  const coolerBox = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.48, 0.48), coolerMat);
  coolerBox.position.y = 0.24;
  coolerBox.castShadow = true;
  coolerGroup.add(coolerBox);
  const coolerLid = new THREE.Mesh(new THREE.BoxGeometry(0.79, 0.09, 0.52), whiteTrimMat);
  coolerLid.position.y = 0.51;
  coolerLid.castShadow = true;
  coolerGroup.add(coolerLid);
  group.add(coolerGroup);
  registerSweepProp(coolerGroup, coolerY, 0.55);

  const smokePuffs = [];
  const smokeGeo = new THREE.SphereGeometry(0.18, 7, 6);
  for (let i = 0; i < 12; i++) {
    const puff = new THREE.Mesh(smokeGeo, smokeMat);
    group.add(puff);
    smokePuffs.push({ mesh: puff, phase: i / 12, speed: 0.45 + (i % 3) * 0.09 });
  }

  // Attach over-ear headphones directly onto the rigged Head bone (compensating for ~0.01x Mixamo bone scale)
  function attachHeadphonesToHead(charRoot, modelClone, rig, colorIdx) {
    const hp = new THREE.Group();
    const cupMat = phoneCupMats[colorIdx % phoneCupMats.length];
    const hw = 0.125;

    const band = new THREE.Mesh(new THREE.TorusGeometry(hw, 0.018, 6, 14, Math.PI), phoneBandMat);
    band.position.y = 0.09;
    hp.add(band);

    const cupGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.042, 10);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(cupGeo, cupMat);
      cup.rotation.z = Math.PI * 0.5;
      cup.position.set(side * (hw + 0.012), 0.065, 0);
      hp.add(cup);
    }

    const headBone = findHeadBone(modelClone);
    if (headBone) {
      charRoot.updateMatrixWorld(true);
      const ws = new THREE.Vector3();
      headBone.getWorldScale(ws);
      const invScale = 1.0 / Math.max(0.001, ws.y);
      hp.scale.setScalar(invScale);
      headBone.add(hp);
    } else {
      hp.position.y = rig.headY - 0.07;
      modelClone.add(hp);
    }
    return hp;
  }

  function createNameTagSprite(name) {
    const w = 256;
    const h = 60;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    ctx.font = '500 24px "Segoe UI", "Inter", system-ui, sans-serif';
    const textW = ctx.measureText(name).width;
    const pillW = Math.min(w - 8, Math.max(96, textW + 30));
    const pillH = 38;
    const px = (w - pillW) * 0.5;
    const py = (h - pillH) * 0.5;
    const r = pillH * 0.5;

    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, r);
    ctx.fillStyle = 'rgba(14, 21, 35, 0.58)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, w * 0.5, h * 0.5 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;

    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      depthTest: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.96, 0.225, 1);
    sprite.position.set(0, TARGET_HEIGHT + 0.24, 0);
    return sprite;
  }

  // ============================================================================
  // 5 Onshore Activity Cluster Definitions for all 29 Students (zero ocean swimmers)
  // ============================================================================
  // 0..5 (6): bbq | 6..10 (5): umbrella shade relax (standing/chatting, zero female lying poses)
  // 11..15 (5): music | 16..22 (7): village chatting | 23..28 (6): walking
  const BBQ_RING_RADIUS = 1.7;
  const SHADE_SPOTS = [
    { u: -17.6, v: 12.8, targetU: -17.4, targetV: 14.4 },
    { u: -16.4, v: 17.1, targetU: -17.4, targetV: 14.4 },
    { u: -12.4, v: 15.2, targetU: -14.2, targetV: 14.8 },
    { u: -5.6, v: 13.0, targetU: -5.8, targetV: 14.8 },
    { u: -4.8, v: 17.2, targetU: -5.8, targetV: 14.8 },
  ];

  const MUSIC_SPOTS = [
    { u: 12.6, v: 15.4, yawOffset: 0.25 },
    { u: 16.0, v: 14.5, yawOffset: -0.4 },
    { u: 18.8, v: 13.8, yawOffset: -0.65 },
    { u: -26.2, v: 14.6, yawOffset: 0.35 },
    { u: -10.6, v: 14.4, yawOffset: 0.15 },
  ];

  const CHATTING_SPOTS = [
    // Left Foothill Courtyard (4 students)
    { u: -28.0, v: -1.3, centerU: -26.5, centerV: -0.3 },
    { u: -25.1, v: -1.2, centerU: -26.5, centerV: -0.3 },
    { u: -27.2, v: 1.0, centerU: -26.5, centerV: -0.3 },
    { u: -24.8, v: 0.8, centerU: -26.5, centerV: -0.3 },
    // Right Foothill Courtyard (3 students)
    { u: 24.3, v: -1.0, centerU: 25.5, centerV: -0.3 },
    { u: 26.8, v: -0.6, centerU: 25.5, centerV: -0.3 },
    { u: 25.4, v: 1.1, centerU: 25.5, centerV: -0.3 },
  ];

  const WALK_ROUTES = [
    { uA: -28.0, vA: 8.5, uB: -16.0, vB: 10.5, speed: 1.55 },
    { uA: -13.5, vA: 10.2, uB: -4.0, vB: 9.0, speed: 1.45 },
    { uA: 12.5, vA: 9.5, uB: 23.0, vB: 13.2, speed: 1.6 },
    { uA: 15.5, vA: 19.5, uB: 15.5, vB: 27.5, speed: 1.35 },
    { uA: -19.5, vA: 42.5, uB: -12.5, vB: 43.8, speed: 1.4 },
    { uA: 29.0, vA: 18.2, uB: 36.5, vB: 24.8, speed: 1.4 },
  ];

  // Designate the 1 survivor: prioritize a high-zone surviving house spot (cottages/bungalows/tiki)
  let survivorStudentId = STUDENTS_DATA[0].id;
  let bestScore = -Infinity;
  for (const s of STUDENTS_DATA) {
    const sp = spotMap.get(s.spotId);
    if (!sp) continue;
    const isIntactHillHouse = sp.zone === 'high' && sp.isHouse && sp.id >= 30 && sp.id <= 33 ? 100 : 0;
    const score = isIntactHillHouse + (sp.zone === 'high' ? 40 : 0) + sp.position.y;
    if (score > bestScore) {
      bestScore = score;
      survivorStudentId = s.id;
    }
  }

  const instances = [];
  const hairCounts = { black: 0, brown: 0, blonde: 0 };

  function resolveClip(rig, role) {
    const fallbackChain = {
      swim: ['swim', 'idle', 'talk'],
      lay: ['lay', 'idle', 'talk'],
      run: ['run', 'walk', 'talk'],
      walk: ['walk', 'run', 'talk'],
      talk2: ['talk2', 'talk', 'idle'],
      talk: ['talk', 'talk2', 'idle'],
      dance2: ['dance2', 'dance', 'cheer', 'talk'],
      dance: ['dance', 'dance2', 'cheer', 'talk'],
      cheer: ['cheer', 'dance', 'dance2', 'talk'],
      crouch: ['crouch', 'idle', 'talk'],
      idle: ['idle', 'talk'],
    };
    const chain = fallbackChain[role] || [role, 'talk'];
    for (const k of chain) {
      if (rig.clips[k]) return { key: k, clip: rig.clips[k] };
    }
    const anyKey = Object.keys(rig.clips)[0];
    return anyKey ? { key: anyKey, clip: rig.clips[anyKey] } : null;
  }

  function fadeToAction(st, role, fadeSec = 0.25, timeScale = 1.0) {
    if (!st.mixer) return;
    const found = resolveClip(st.rig, role);
    if (!found) return;
    const nextAction = st.mixer.clipAction(found.clip);
    nextAction.enabled = true;
    nextAction.setEffectiveTimeScale(timeScale);
    nextAction.setEffectiveWeight(1.0);
    if (st.activeAction && st.activeAction !== nextAction) {
      nextAction.reset().play();
      st.activeAction.crossFadeTo(nextAction, fadeSec, false);
    } else if (!st.activeAction) {
      nextAction.play();
    }
    st.activeAction = nextAction;
    st.activeRole = found.key;
  }

  const sharedHairMatPool = new Map();

  for (let idx = 0; idx < STUDENTS_DATA.length; idx++) {
    const student = STUDENTS_DATA[idx];
    const rig = genderRigs[student.gender] || genderRigs.female;
    const hideSpot = spotMap.get(student.spotId) || hidingSpots[0];

    const modelClone = rig.meta.hasSkeleton ? cloneSkeleton(rig.prefab) : rig.prefab.clone();
    applyStudentHairColor(modelClone, student, rig.meta.hairMeshes.length > 0, sharedHairMatPool);

    const charRoot = new THREE.Group();
    charRoot.add(modelClone);
    const nameSprite = createNameTagSprite(student.name);
    charRoot.add(nameSprite);
    group.add(charRoot);

    const mixer = rig.clipKeys.length > 0 ? new THREE.AnimationMixer(modelClone) : null;

    let activity = 'walking';
    let initialClipRole = 'walk';
    let initPos = new THREE.Vector3();
    let initQuat = new THREE.Quaternion();
    let extraCfg = {};

    if (idx < 6) {
      activity = 'bbq';
      initialClipRole = idx % 2 === 0 ? 'talk' : 'talk2';
      const k = idx;
      const ang = (k / 6) * Math.PI * 2 + 0.35;
      const wx = bbqWorld.x + Math.cos(ang) * BBQ_RING_RADIUS;
      const wz = bbqWorld.z + Math.sin(ang) * BBQ_RING_RADIUS;
      const wy = getExactMeshHeight(wx, wz);
      initPos.set(wx, wy, wz);
      initQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(bbqWorld.x - wx, bbqWorld.z - wz));
    } else if (idx < 11) {
      // Shade cluster under umbrellas: standing/chatting gracefully (zero inappropriate lying poses)
      activity = 'shade';
      initialClipRole = idx % 2 === 0 ? 'talk' : 'talk2';
      const k = idx - 6;
      const sh = SHADE_SPOTS[k];
      const wp = bayToWorld(sh.u, sh.v);
      const tWp = bayToWorld(sh.targetU, sh.targetV);
      const wy = getExactMeshHeight(wp.x, wp.z);
      initPos.set(wp.x, wy, wp.z);
      initQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(tWp.x - wp.x, tWp.z - wp.z));
    } else if (idx < 16) {
      activity = 'music';
      initialClipRole = idx % 2 === 0 ? 'dance' : 'dance2';
      const k = idx - 11;
      const ms = MUSIC_SPOTS[k];
      const wp = bayToWorld(ms.u, ms.v);
      const wy = getExactMeshHeight(wp.x, wp.z);
      initPos.set(wp.x, wy, wp.z);
      initQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), bayYaw + ms.yawOffset);
      const headphones = attachHeadphonesToHead(charRoot, modelClone, rig, k);
      extraCfg = { headphones };
    } else if (idx < 23) {
      activity = 'chatting';
      initialClipRole = idx % 2 === 0 ? 'talk' : 'talk2';
      const k = idx - 16;
      const ch = CHATTING_SPOTS[k];
      const wp = bayToWorld(ch.u, ch.v);
      const centerWp = bayToWorld(ch.centerU, ch.centerV);
      const wy = getExactMeshHeight(wp.x, wp.z);
      initPos.set(wp.x, wy, wp.z);
      initQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(centerWp.x - wp.x, centerWp.z - wp.z));
    } else {
      activity = 'walking';
      initialClipRole = 'walk';
      const k = idx - 23;
      const wr = WALK_ROUTES[k];
      const wA = bayToWorld(wr.uA, wr.vA);
      const wB = bayToWorld(wr.uB, wr.vB);
      const wyA = getExactMeshHeight(wA.x, wA.z);
      initPos.set(wA.x, wyA, wA.z);
      initQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(wB.x - wA.x, wB.z - wA.z));
      extraCfg = {
        walkA: new THREE.Vector3(wA.x, 0, wA.z),
        walkB: new THREE.Vector3(wB.x, 0, wB.z),
        walkSpeed: wr.speed,
        walkPhase: k * 1.1,
      };
    }

    charRoot.position.copy(initPos);
    charRoot.quaternion.copy(initQuat);

    const targetPos = new THREE.Vector3(hideSpot.position.x, hideSpot.position.y, hideSpot.position.z);

    hairCounts[student.hairType]++;
    const st = {
      ...student,
      rig,
      isSurvivor: student.id === survivorStudentId,
      activity,
      initialClipRole,
      charRoot,
      modelClone,
      nameSprite,
      mixer,
      activeAction: null,
      activeRole: null,
      initPos,
      initQuat,
      targetPos,
      evacuating: false,
      arrived: false,
      swept: false,
      hidden: false,
      celebrating: false,
      sweptVel: new THREE.Vector3(),
      sweptAngVel: new THREE.Vector3(),
      sweptAge: 0,
      fadeScale: 1,
      runSpeed: 8.0 + (idx % 4) * 0.55,
      ...extraCfg,
    };

    if (mixer) {
      fadeToAction(st, initialClipRole, 0.0, activity === 'idle' ? 0.45 : 1.0);
      mixer.setTime(Math.random() * 2.5); // Stagger phase so 29 students never animate in lockstep
    }

    instances.push(st);
  }

  let evacuated = false;

  function triggerEvacuation() {
    if (evacuated) return;
    evacuated = true;

    for (const st of instances) {
      st.evacuating = true;
      st.arrived = false;
      st.celebrating = false;
      fadeToAction(st, 'run', 0.25, 1.15);
    }
  }

  function updateNameTagVisibility(st, cameraPos) {
    if (!st.nameSprite) return;
    if (st.hidden || !st.charRoot.visible) {
      st.nameSprite.visible = false;
      return;
    }
    if (st.isSurvivor && st.celebrating) {
      st.nameSprite.visible = true;
      st.nameSprite.material.opacity = 0.94;
      return;
    }
    if (!cameraPos) {
      st.nameSprite.visible = true;
      st.nameSprite.material.opacity = 0.84;
      return;
    }
    const dist = st.charRoot.position.distanceTo(cameraPos);
    const fade = 1.0 - THREE.MathUtils.smoothstep(dist, 16.0, 29.0);
    if (fade <= 0.03) {
      st.nameSprite.visible = false;
    } else {
      st.nameSprite.visible = true;
      st.nameSprite.material.opacity = 0.85 * fade;
    }
  }

  const workDir = new THREE.Vector3();
  const targetQuat = new THREE.Quaternion();
  const yUp = new THREE.Vector3(0, 1, 0);
  const flowVec = { x: 0, z: 0 };
  const spinEuler = new THREE.Euler();
  const deltaQuat = new THREE.Quaternion();

  function updateStudentMixer(st, dt, cameraPos) {
    if (!st.mixer) return;
    const totalDt = dt + (st.mixerAccumDt || 0);
    if (!cameraPos || (st.isSurvivor && st.celebrating) || st.charRoot.position.distanceToSquared(cameraPos) <= 1156) {
      st.mixerAccumDt = 0;
      st.mixer.update(totalDt);
      return;
    }
    st.mixerAccumDt = totalDt;
    st.mixerFrame = ((st.mixerFrame || 0) + 1) & 1;
    if (st.mixerFrame === 0) {
      st.mixer.update(st.mixerAccumDt);
      st.mixerAccumDt = 0;
    }
  }

  function updateResortAnimations(dt, elapsedTime, cameraPos) {
    const pulse = 1.0 + Math.sin(elapsedTime * 11.5) * 0.25 + Math.cos(elapsedTime * 17.3) * 0.15;
    bbqLight.intensity = 1.1 * pulse;
    flameGlow.scale.set(1.0, 0.85 + 0.3 * Math.sin(elapsedTime * 14.0), 1.0);

    for (const sp of smokePuffs) {
      const t = (elapsedTime * sp.speed + sp.phase) % 1.0;
      sp.mesh.visible = true;
      sp.mesh.position.set(
        bbqWorld.x + Math.sin(t * 5.0 + sp.phase * 12.0) * 0.22,
        bbqGroundY + 1.12 + t * 2.1,
        bbqWorld.z + Math.cos(t * 4.2 + sp.phase * 9.0) * 0.18
      );
      sp.mesh.scale.setScalar(0.45 + t * 1.35);
    }

    for (let i = 0; i < instances.length; i++) {
      const st = instances[i];
      updateStudentMixer(st, dt, cameraPos);

      if (st.activity === 'walking') {
        const pingPong = 0.5 - 0.5 * Math.cos(elapsedTime * (st.walkSpeed * 0.18) + st.walkPhase);
        const wx = THREE.MathUtils.lerp(st.walkA.x, st.walkB.x, pingPong);
        const wz = THREE.MathUtils.lerp(st.walkA.z, st.walkB.z, pingPong);
        const wy = getExactMeshHeight(wx, wz);

        const movingForward = Math.sin(elapsedTime * (st.walkSpeed * 0.18) + st.walkPhase) >= 0;
        const dx = movingForward ? st.walkB.x - st.walkA.x : st.walkA.x - st.walkB.x;
        const dz = movingForward ? st.walkB.z - st.walkA.z : st.walkA.z - st.walkB.z;
        const yaw = Math.atan2(dx, dz);

        st.charRoot.position.set(wx, wy, wz);
        st.charRoot.quaternion.setFromAxisAngle(yUp, yaw);
      }

      updateNameTagVisibility(st, cameraPos);
    }
  }

  function updateEvacuationAndTsunami(dt, elapsedTime, tsunami, cameraPos) {
    for (const sp of smokePuffs) sp.mesh.visible = false;
    const recede = tsunami?.state?.recedeFlow || 0;

    for (let i = 0; i < instances.length; i++) {
      const st = instances[i];
      if (st.hidden) continue; // Skip mixer & transform updates once hidden to keep FPS high

      updateStudentMixer(st, dt, cameraPos);
      updateNameTagVisibility(st, cameraPos);

      // Check tsunami sweep-away for the 28 non-survivors
      if (!st.isSurvivor && !st.swept && tsunami?.state?.active) {
        const pos = st.charRoot.position;
        const e = tsunami.evalAt(pos.x, pos.z);
        if (e.u < 2.2 && e.h > pos.y + 0.65) {
          st.swept = true;
          const speed = tsunami.flowVelocity(pos.x, pos.z, flowVec);
          const push = Math.min(16.0, 5.2 + speed * 0.45);
          st.sweptVel.set(
            tsunami.dir.x * push + ((i % 5) - 2) * 0.5,
            2.4 + (i % 3) * 0.45,
            tsunami.dir.y * push + ((i % 3) - 1) * 0.5
          );
          st.sweptAngVel.set(2.4, 1.8, -2.1);
          fadeToAction(st, 'swim', 0.25, 1.2);
          continue;
        }
      }

      if (st.swept) {
        st.sweptAge += dt;
        const pos = st.charRoot.position;
        const wY = tsunami ? Math.max(0.0, tsunami.surfaceHeight(pos.x, pos.z)) : 0.0;
        const gY = getExactMeshHeight(pos.x, pos.z);

        if (recede > 0.35 || st.sweptAge > 2.4) {
          const pull = Math.max(recede * 0.85, 4.2);
          st.sweptVel.x = THREE.MathUtils.lerp(st.sweptVel.x, -tsunami.dir.x * pull, Math.min(1, dt * 2.8));
          st.sweptVel.z = THREE.MathUtils.lerp(st.sweptVel.z, -tsunami.dir.y * pull, Math.min(1, dt * 2.8));
        } else {
          st.sweptVel.y -= 13.5 * dt;
        }

        pos.x += st.sweptVel.x * dt;
        pos.y += st.sweptVel.y * dt;
        pos.z += st.sweptVel.z * dt;

        const floorY = Math.max(gY, wY - 0.55);
        if (pos.y < floorY) {
          pos.y = floorY;
          st.sweptVel.y = 0;
        }

        spinEuler.set(st.sweptAngVel.x * dt, st.sweptAngVel.y * dt, st.sweptAngVel.z * dt);
        deltaQuat.setFromEuler(spinEuler);
        st.charRoot.quaternion.premultiply(deltaQuat);
        st.sweptAngVel.multiplyScalar(Math.exp(-dt * 1.4));

        if (st.sweptAge > 2.6 || gY < 0.8) {
          st.fadeScale = Math.max(0, st.fadeScale - dt * 0.55);
          st.charRoot.scale.setScalar(Math.max(0.001, st.fadeScale));
          if (st.fadeScale <= 0.002) {
            st.charRoot.visible = false;
            st.hidden = true;
          }
        }
        continue;
      }

      if (!st.evacuating) continue;

      if (st.arrived) {
        // Survivor faces camera and dances in celebration when danger passes
        if (st.isSurvivor && st.celebrating) {
          if (cameraPos) {
            const yaw = Math.atan2(cameraPos.x - st.charRoot.position.x, cameraPos.z - st.charRoot.position.z);
            targetQuat.setFromAxisAngle(yUp, yaw);
            st.charRoot.quaternion.slerp(targetQuat, Math.min(1, dt * 5.0));
          }
          st.modelClone.scale.y = 1.0;
        }
        continue;
      }

      const goal = st.targetPos;
      workDir.set(goal.x - st.charRoot.position.x, 0, goal.z - st.charRoot.position.z);
      const dist = workDir.length();

      if (dist <= 0.45) {
        st.arrived = true;
        // Preserve targetPos.y (includes indoor house deck height floorOffset)
        st.charRoot.position.copy(st.targetPos);
        fadeToAction(st, 'crouch', 0.25, 0.7);
        if (!st.rig.clips.crouch) {
          st.modelClone.scale.y = 0.86;
        }
        continue;
      }

      workDir.normalize();
      const step = Math.min(dist, st.runSpeed * dt);
      const nx = st.charRoot.position.x + workDir.x * step;
      const nz = st.charRoot.position.z + workDir.z * step;
      const groundY = getExactMeshHeight(nx, nz);
      const safeY = groundY < 0.0 ? THREE.MathUtils.lerp(st.charRoot.position.y, 0.0, Math.min(1, dt * 4.0)) : groundY;
      st.charRoot.position.set(nx, safeY, nz);

      const moveYaw = Math.atan2(workDir.x, workDir.z);
      targetQuat.setFromAxisAngle(yUp, moveYaw);
      st.charRoot.quaternion.slerp(targetQuat, Math.min(1, dt * 10.0));
    }
  }

  function triggerSurvivorCelebration() {
    for (const st of instances) {
      if (st.isSurvivor && !st.celebrating) {
        st.celebrating = true;
        st.arrived = true;
        st.modelClone.scale.y = 1.0;
        fadeToAction(st, 'cheer', 0.25, 1.0);
      }
    }
  }

  function updateSweepProps(dt, elapsedTime, tsunami) {
    if (!tsunami) return;
    const recede = tsunami.state.recedeFlow || 0;

    for (let i = 0; i < sweepableProps.length; i++) {
      const p = sweepableProps[i];
      if (p.hidden || !p.obj.visible) continue;

      const pos = p.obj.position;
      const e = tsunami.evalAt(pos.x, pos.z);

      if (!p.broken) {
        if (tsunami.state.active && e.u < 2.2 && e.h > pos.y + 0.35) {
          p.broken = true;
          const speed = tsunami.flowVelocity(pos.x, pos.z, flowVec);
          const push = Math.min(16.0, (4.6 + speed * 0.42) / p.massFactor);
          p.vel.set(tsunami.dir.x * push, 2.0 + (i % 3) * 0.5, tsunami.dir.y * push);
          p.angVel.set(2.2, 1.5, -2.1);
        }
        continue;
      }

      p.age += dt;
      const wY = Math.max(0.0, tsunami.surfaceHeight(pos.x, pos.z));
      const gY = getExactMeshHeight(pos.x, pos.z);

      if ((recede > 0.35 || p.swept) && p.age > 0.8) {
        p.swept = true;
        const pull = Math.max(recede * 0.9, 4.2);
        p.vel.x = THREE.MathUtils.lerp(p.vel.x, -tsunami.dir.x * pull, Math.min(1, dt * 2.8));
        p.vel.z = THREE.MathUtils.lerp(p.vel.z, -tsunami.dir.y * pull, Math.min(1, dt * 2.8));
      } else {
        p.vel.y -= 14.0 * dt;
      }

      pos.x += p.vel.x * dt;
      pos.y += p.vel.y * dt;
      pos.z += p.vel.z * dt;

      const floorY = p.swept ? Math.max(gY + 0.1, wY + 0.06 + Math.sin(elapsedTime * 3.5 + i) * 0.12) : gY + 0.1;
      if (pos.y < floorY) {
        pos.y = floorY;
        p.vel.y = 0;
      }

      spinEuler.set(p.angVel.x * dt, p.angVel.y * dt, p.angVel.z * dt);
      deltaQuat.setFromEuler(spinEuler);
      p.obj.quaternion.premultiply(deltaQuat);
      p.angVel.multiplyScalar(Math.exp(-dt * 1.5));

      if (p.swept && (gY < 1.0 || p.age > 3.0)) {
        p.fadeScale = Math.max(0, p.fadeScale - dt * 0.45);
        p.obj.scale.copy(p.initScale).multiplyScalar(Math.max(0.001, p.fadeScale));
        if (p.fadeScale <= 0.002) {
          p.obj.visible = false;
          p.hidden = true;
        }
      }
    }
  }

  function update(dt, elapsedTime, mode, tsunami, cameraPos = null) {
    if (mode === 'idle') {
      updateResortAnimations(dt, elapsedTime, cameraPos);
    } else {
      updateEvacuationAndTsunami(dt, elapsedTime, tsunami, cameraPos);
      if (tsunami) {
        updateSweepProps(dt, elapsedTime, tsunami);
      }
    }
  }

  function reset() {
    evacuated = false;
    for (const st of instances) {
      st.evacuating = false;
      st.arrived = false;
      st.swept = false;
      st.hidden = false;
      st.celebrating = false;
      st.fadeScale = 1;
      st.sweptAge = 0;
      st.sweptVel.set(0, 0, 0);
      st.sweptAngVel.set(0, 0, 0);

      st.charRoot.visible = true;
      st.charRoot.scale.set(1, 1, 1);
      st.charRoot.position.copy(st.initPos);
      st.charRoot.quaternion.copy(st.initQuat);
      st.modelClone.scale.set(1, 1, 1);
      st.modelClone.rotation.set(0, 0, 0);

      if (st.mixer) {
        st.mixer.stopAllAction();
        st.activeAction = null;
        fadeToAction(st, st.initialClipRole, 0.0, st.initialClipRole === 'idle' ? 0.45 : 1.0);
        st.mixer.setTime(Math.random() * 2.5);
      }
    }

    for (const p of sweepableProps) {
      p.broken = false;
      p.swept = false;
      p.hidden = false;
      p.age = 0;
      p.fadeScale = 1;
      p.vel.set(0, 0, 0);
      p.angVel.set(0, 0, 0);
      p.obj.position.copy(p.initPos);
      p.obj.quaternion.copy(p.initQuat);
      p.obj.scale.copy(p.initScale);
      p.obj.visible = true;
    }

    for (const sp of smokePuffs) {
      sp.mesh.visible = true;
    }
  }

  function getSurvivor() {
    const s = instances.find((x) => x.isSurvivor) || instances[0];
    return {
      id: s.id,
      name: s.name,
      gender: s.gender,
      position: s.charRoot.position.clone(),
    };
  }

  return {
    group,
    instances,
    report: {
      boy: {
        ...boyRig.meta,
        loadedFiles: boyRig.loadedFiles,
        mappedClips: boyRig.clipKeys,
      },
      girl: {
        ...girlRig.meta,
        loadedFiles: girlRig.loadedFiles,
        mappedClips: girlRig.clipKeys,
      },
    },
    hairCounts,
    triggerEvacuation,
    triggerSurvivorCelebration,
    getSurvivor,
    update,
    reset,
    getStats: () => ({
      total: instances.length,
      genderCounts: {
        male: instances.filter((s) => s.gender === 'male').length,
        female: instances.filter((s) => s.gender === 'female').length,
      },
      sweptCount: instances.filter((s) => s.swept).length,
      hiddenCount: instances.filter((s) => s.hidden).length,
      survivorCelebrating: instances.some((s) => s.isSurvivor && s.celebrating),
      evacuated,
      arrivedCount: instances.filter((s) => s.arrived).length,
      activities: {
        swimming: 0,
        bbq: instances.filter((s) => s.activity === 'bbq').length,
        shade: instances.filter((s) => s.activity === 'shade').length,
        music: instances.filter((s) => s.activity === 'music').length,
        chatting: instances.filter((s) => s.activity === 'chatting').length,
        walking: instances.filter((s) => s.activity === 'walking').length,
      },
    }),
  };
}
