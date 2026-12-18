import RAPIER from '@dimforge/rapier3d-compat';
import { TERRAIN_SIZE } from './island.js';

/**
 * Rapier physics world with a terrain heightfield matching the rendered island.
 * Fixed 60 Hz stepping with an accumulator; `onSubStep` runs before each solver step
 * (used for hydrodynamic forces).
 */
export async function createPhysicsWorld(getTerrainHeight) {
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const fixedDt = 1 / 60;
  world.timestep = fixedDt;
  world.integrationParameters.numSolverIterations = 4;

  // Terrain heightfield matched to TERRAIN_SIZE (280m x 280m, ~1.27m cells)
  const size = TERRAIN_SIZE;
  const n = 220;
  const cell = size / n;
  const heights = new Float32Array((n + 1) * (n + 1));
  for (let xi = 0; xi <= n; xi++) {
    const x = -size / 2 + xi * cell;
    for (let zi = 0; zi <= n; zi++) {
      const z = -size / 2 + zi * cell;
      heights[zi + xi * (n + 1)] = getTerrainHeight(x, z);
    }
  }
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const groundCollider = world.createCollider(
    RAPIER.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size })
      .setFriction(0.85)
      .setRestitution(0.05),
    groundBody
  );

  let accumulator = 0;
  let simTime = 0;

  function step(dt, onSubStep) {
    accumulator += Math.min(dt, 0.1);
    let steps = 0;
    while (accumulator >= fixedDt && steps < 3) {
      if (onSubStep) onSubStep(fixedDt, simTime);
      world.step();
      accumulator -= fixedDt;
      simTime += fixedDt;
      steps++;
    }
    if (steps === 3) accumulator = 0; // avoid spiral of death on slow frames
    return steps;
  }

  return {
    RAPIER,
    world,
    groundBody,
    groundCollider,
    step,
    get time() {
      return simTime;
    },
  };
}
