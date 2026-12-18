import * as THREE from 'three';
import { TSU_WF, TSU_WB, TSU_U_MIN, TSU_U_MAX } from './oceanShader.js';

const smooth01 = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Authoritative JS mirror of the parametric curling tsunami profile in oceanShader.js.
 * Exposes crestPoint, toePoint, surfaceHeight, and flowVelocity (including seaward undertow!).
 */
export function createTsunamiSystem(oceanSystem) {
  // Wave travels from South-East (+X, +Z) toward North-West (-X, -Z)
  const dir = new THREE.Vector2(-0.6, -0.8).normalize();
  const perp = new THREE.Vector2(-dir.y, dir.x);

  const state = {
    active: false,
    front: -400,
    height: 0,
    flood: 0,
    seaOffset: 0,
    curl: 6.8,
    floodMix: 0,
    speed: 0,
    recedeFlow: 0,
    time: 0,
  };

  const uniforms = oceanSystem.uniforms;
  uniforms.uTsuDir.value.copy(dir);

  const stripCenterOffset = (TSU_U_MIN + TSU_U_MAX) * 0.5;
  const stripYaw = Math.atan2(dir.x, dir.y);

  function crestFbm(v, t) {
    return (
      0.48 * Math.sin(v * 0.031 + t * 0.35 + Math.sin(v * 0.014) * 1.6) +
      0.26 * Math.sin(v * 0.073 - t * 0.48 + 1.9) +
      0.16 * Math.sin(v * 0.148 + t * 0.62 + 3.7) +
      0.10 * Math.sin(v * 0.285 - t * 0.82 + 0.8)
    );
  }

  function lateralOffset(v, t = state.time) {
    return (
      6.2 * Math.sin(v * 0.019 + 1.1) +
      3.6 * Math.sin(v * 0.051 - t * 0.22 + 0.4) +
      1.8 * Math.sin(v * 0.112 + 2.3)
    );
  }

  // Lateral lip-curl variation (mirrors tsuLipVar in oceanShader.js)
  function lipVar(v, t = state.time) {
    return (
      0.8 +
      0.26 * Math.sin(v * 0.052 + t * 0.24) +
      0.14 * Math.sin(v * 0.137 - t * 0.37 + 1.7)
    );
  }

  function heightMul(v, t = state.time) {
    const taper = 1 - THREE.MathUtils.smoothstep(Math.abs(v), 220, 316);
    const und = crestFbm(v, t);
    return clamp(0.86 + 0.22 * und, 0.60, 1.16) * taper;
  }

  const evalOut = { h: 0, u: 1000, v: 0, H: 0, dS: 0 };
  function evalAt(x, z) {
    const s = x * dir.x + z * dir.y;
    const v = x * perp.x + z * perp.y;
    evalOut.v = v;
    if (!state.active) {
      evalOut.h = state.seaOffset;
      evalOut.u = 1000;
      evalOut.H = 0;
      evalOut.dS = 0;
      return evalOut;
    }
    const t = state.time;
    const fOff = lateralOffset(v, t);
    const und = crestFbm(v, t);
    const hM = clamp(0.86 + 0.22 * und, 0.60, 1.16) * (1 - THREE.MathUtils.smoothstep(Math.abs(v), 220, 316));

    const u = s - (state.front + fOff);
    const H = state.height * hM;
    const p = clamp(-u / TSU_WF, 0, 1);
    const rise = Math.pow(smooth01(p), 1.45);
    const t2 = clamp((-u - TSU_WF) / TSU_WB, 0, 1);
    const back = H + (state.flood - H) * smooth01(t2);

    evalOut.h = state.seaOffset + (back - state.seaOffset) * rise;
    evalOut.u = u;
    evalOut.H = H;

    const curlAmp = clamp(H / 21, 0, 1.25) * (0.85 + 0.25 * und);
    const concaveScoop = -3.2 * Math.sin(p * Math.PI) * (1 - p);
    const lipThrow = state.curl * lipVar(v, t) * Math.exp(-Math.pow((u + TSU_WF * 0.76) / 3.8, 2));
    evalOut.dS = curlAmp * (concaveScoop + lipThrow);
    return evalOut;
  }

  function surfaceHeight(x, z) {
    return evalAt(x, z).h;
  }

  /** Horizontal water flow velocity (m/s) written into out {x, z}; positive flow = inland, negative = seaward undertow. */
  function flowVelocity(x, z, out) {
    const e = evalAt(x, z);
    let flow = 0;
    if (state.active && e.u < 3.0) {
      const crestFlow = state.speed * 0.8 * clamp(e.H / 10, 0.25, 1.25);
      const uBehindCrest = e.u + TSU_WF + 4;
      if (uBehindCrest > 0) flow = crestFlow;
      else flow = crestFlow * Math.exp(uBehindCrest / 20) + 2.8 * state.floodMix;
    } else if (state.active && state.seaOffset < -1 && e.u < 160) {
      flow = -1.5;
    }
    // Strong seaward undertow during receding phase carries debris out to sea!
    flow -= state.recedeFlow;
    out.x = dir.x * flow;
    out.z = dir.y * flow;
    return Math.abs(flow);
  }

  /** World position of the overhanging plunging lip at lateral coordinate v. */
  function crestPoint(v, out = new THREE.Vector3()) {
    const t = state.time;
    const uLip = -TSU_WF * 0.80;
    const p = clamp(-uLip / TSU_WF, 0, 1);
    const und = crestFbm(v, t);
    const H = state.height * heightMul(v, t);
    const curlAmp = clamp(H / 21, 0, 1.25) * (0.85 + 0.25 * und);
    const dS =
      curlAmp *
      (-3.2 * Math.sin(p * Math.PI) * (1 - p) +
        state.curl * lipVar(v, t) * Math.exp(-Math.pow((uLip + TSU_WF * 0.76) / 3.8, 2)));
    const s = state.front + lateralOffset(v, t) + uLip + dS;
    const hf = clamp(H / 19, 0, 1.25);
    const latMask = 1 - THREE.MathUtils.smoothstep(Math.abs(v), 150, 262);
    const serr =
      (Math.sin(v * 0.41 + t * 1.05 + Math.sin(v * 0.13 + t * 0.2) * 1.8) * 0.42 +
        Math.sin(v * 0.92 - t * 1.62 + 1.3) * 0.30 +
        (1 - 2 * Math.abs(Math.sin(v * 0.19 + t * 0.55 + Math.sin(v * 0.07) * 1.4))) * 0.42) *
      0.40 *
      latMask *
      hf;
    const y =
      state.seaOffset +
      (H - state.seaOffset) * Math.pow(smooth01(p), 1.45) +
      serr;
    out.set(dir.x * (s + serr * 0.6) + perp.x * v, y, dir.y * (s + serr * 0.6) + perp.y * v);
    return out;
  }

  /** World position of the boiling wave toe / base (where barrel meets sea/shore) at lateral coordinate v. */
  function toePoint(v, out = new THREE.Vector3()) {
    const t = state.time;
    const s = state.front + lateralOffset(v, t) - 2.2;
    out.set(dir.x * s + perp.x * v, state.seaOffset + 1.2, dir.y * s + perp.y * v);
    return out;
  }

  function set(params, dt = 0) {
    const prevFront = state.front;
    Object.assign(state, params);
    if (dt > 0) {
      state.time += dt;
      if (state.active) {
        const inst = (state.front - prevFront) / dt;
        state.speed += (inst - state.speed) * Math.min(1, dt * 6);
      }
    }
    if (!state.active) state.speed = 0;
  }

  function applyUniforms() {
    uniforms.uTsuActive.value = state.active ? 1 : 0;
    uniforms.uTsuFront.value = state.front;
    uniforms.uTsuHeight.value = state.height;
    uniforms.uTsuFlood.value = state.flood;
    uniforms.uTsuSeaOffset.value = state.seaOffset;
    uniforms.uTsuCurl.value = state.curl;
    uniforms.uTsuTime.value = state.time;
    uniforms.uTsuFloodMix.value = state.floodMix;

    const strip = oceanSystem.stripMesh;
    strip.visible = state.active;
    if (state.active) {
      const sCenter = state.front + stripCenterOffset;
      strip.position.set(dir.x * sCenter, 0, dir.y * sCenter);
      strip.rotation.set(0, stripYaw, 0);
      strip.updateMatrixWorld();
    }
  }

  function reset() {
    Object.assign(state, {
      active: false,
      front: -400,
      height: 0,
      flood: 0,
      seaOffset: 0,
      curl: 6.8,
      floodMix: 0,
      speed: 0,
      recedeFlow: 0,
      time: 0,
    });
    applyUniforms();
  }

  return {
    dir,
    perp,
    state,
    evalAt,
    surfaceHeight,
    flowVelocity,
    crestPoint,
    toePoint,
    lateralOffset,
    set,
    applyUniforms,
    reset,
  };
}
