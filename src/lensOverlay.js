/**
 * 2D Canvas Overlay for Camera Lens Water Droplets & Fine Atmospheric Rain/Mist.
 * Keeps center viewport unobstructed (edge/corner-biased spawns) and pointer-events: none.
 */
export function createLensOverlay(canvas) {
  const ctx = canvas.getContext('2d');
  const MAX_DROPLETS = 95;
  const MAX_RAIN = 55;

  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

  const droplets = [];
  const rain = [];
  let spawnTimer = 0;

  for (let i = 0; i < MAX_RAIN; i++) {
    rain.push({
      x: Math.random(),
      y: Math.random(),
      len: 12 + Math.random() * 18,
      speed: 0.95 + Math.random() * 0.55,
      alpha: 0.08 + Math.random() * 0.14,
    });
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();

  function pickPosition(edgeBias = 0.8) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const nx = Math.random() * 2 - 1;
      const ny = Math.random() * 2 - 1;
      const dist = Math.hypot(nx, ny);
      if (Math.random() > edgeBias || dist > 0.52) {
        return {
          x: (nx * 0.48 + 0.5) * width,
          y: (ny * 0.48 + 0.5) * height,
        };
      }
    }
    const edge = Math.random() < 0.5 ? Math.random() * 0.2 : 0.8 + Math.random() * 0.2;
    return { x: edge * width, y: Math.random() * height };
  }

  function addDroplet(r, edgeBias = 0.82, maxAlpha = 0.88, life = 5.5) {
    if (droplets.length >= MAX_DROPLETS) {
      droplets.shift();
    }
    const pos = pickPosition(edgeBias);
    droplets.push({
      x: pos.x,
      y: pos.y,
      startY: pos.y,
      r,
      stretch: 1.0 + Math.random() * 0.18,
      alpha: 0,
      maxAlpha,
      vy: r > 7.5 ? 10 + Math.random() * 16 : 3 + Math.random() * 7,
      trail: 0,
      age: 0,
      life: life + Math.random() * 2.2,
    });
  }

  function spawnImpactSplash(count = 26) {
    for (let i = 0; i < count; i++) {
      const isLarge = i % 3 === 0;
      const r = isLarge ? 7.5 + Math.random() * 9.5 : 2.5 + Math.random() * 4.2;
      addDroplet(r, 0.82, isLarge ? 0.9 : 0.76, isLarge ? 6.2 : 4.6);
    }
  }

  function reset() {
    droplets.length = 0;
    spawnTimer = 0;
    ctx.clearRect(0, 0, width, height);
  }

  function drawDroplet(d, skyTint) {
    const { x, y, r, stretch, alpha, trail } = d;
    if (alpha <= 0.01) return;

    const ry = r * stretch;

    // Faint wet slide trail left behind as droplet slides down the lens
    if (trail > 2) {
      const trailGrad = ctx.createLinearGradient(x, y - trail, x, y);
      trailGrad.addColorStop(0, 'rgba(220, 236, 246, 0)');
      trailGrad.addColorStop(1, `rgba(220, 236, 246, ${(alpha * 0.22).toFixed(3)})`);
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = Math.max(1.2, r * 0.42);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y - trail);
      ctx.lineTo(x, y - ry * 0.3);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, stretch);

    // 1. Translucent refracting body tinted by sky/fog color
    const bodyGrad = ctx.createRadialGradient(-r * 0.22, -r * 0.28, r * 0.08, 0, 0, r);
    bodyGrad.addColorStop(0, `rgba(240, 248, 255, ${(alpha * 0.26).toFixed(3)})`);
    bodyGrad.addColorStop(0.6, `rgba(${skyTint}, ${(alpha * 0.14).toFixed(3)})`);
    bodyGrad.addColorStop(0.88, `rgba(20, 34, 48, ${(alpha * 0.28).toFixed(3)})`);
    bodyGrad.addColorStop(1, `rgba(235, 246, 255, ${(alpha * 0.36).toFixed(3)})`);

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // 2. Soft lower internal caustic glow (simulated glass lens refraction)
    const causticGrad = ctx.createRadialGradient(r * 0.06, r * 0.46, r * 0.05, 0, r * 0.32, r * 0.62);
    causticGrad.addColorStop(0, `rgba(245, 252, 255, ${(alpha * 0.42).toFixed(3)})`);
    causticGrad.addColorStop(1, 'rgba(245, 252, 255, 0)');
    ctx.fillStyle = causticGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.fill();

    // 3. Crisp upper specular rim crescent
    ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.62).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.8, r * 0.11);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, Math.PI * 1.12, Math.PI * 1.72);
    ctx.stroke();

    // 4. Tiny bright specular glint dot
    if (r >= 4) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.78).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-r * 0.32, -r * 0.36, Math.max(0.9, r * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function update(dt, timeline, mode, fogColor) {
    ctx.clearRect(0, 0, width, height);

    const skyTint = fogColor
      ? `${Math.round(fogColor.r * 255)}, ${Math.round(fogColor.g * 255)}, ${Math.round(fogColor.b * 255)}`
      : '130, 155, 175';

    // 1. Subtle diagonal rain / mist streaks during storm approach & impact (t = 2.5..18.5s)
    if (mode === 'playing' && timeline > 2.5 && timeline < 19.0) {
      let rainEnv = 1.0;
      if (timeline < 5.0) rainEnv = (timeline - 2.5) / 2.5;
      else if (timeline > 16.0) rainEnv = Math.max(0, 1 - (timeline - 16.0) / 3.0);

      if (rainEnv > 0.01) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 0; i < rain.length; i++) {
          const s = rain[i];
          s.y += s.speed * dt;
          s.x -= s.speed * 0.24 * dt;
          if (s.y > 1.05) {
            s.y = -0.05;
            s.x = Math.random() * 1.15;
          }
          if (s.x < -0.05) s.x += 1.1;

          const px = s.x * width;
          const py = s.y * height;
          ctx.strokeStyle = `rgba(224, 238, 248, ${(s.alpha * rainEnv).toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - s.len * 0.24, py + s.len);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 2. Scripted droplet spawning (approaching mist -> impact splash -> stop on recede)
    if (mode === 'playing') {
      spawnTimer += dt;
      if (timeline >= 5.5 && timeline < 10.8 && spawnTimer > 0.22) {
        spawnTimer = 0;
        addDroplet(2.2 + Math.random() * 3.0, 0.78, 0.65, 4.2);
      } else if (timeline >= 10.8 && timeline < 16.2 && spawnTimer > 0.14) {
        spawnTimer = 0;
        const large = Math.random() < 0.35;
        addDroplet(
          large ? 7.0 + Math.random() * 8.5 : 2.6 + Math.random() * 3.8,
          0.84,
          large ? 0.88 : 0.74,
          5.8
        );
      }
    }

    // 3. Slide & fade droplets smoothly
    if (droplets.length === 0) return;

    const receding = mode !== 'playing' || timeline >= 16.5;
    for (let i = droplets.length - 1; i >= 0; i--) {
      const d = droplets[i];
      d.age += dt;
      if (d.age >= d.life || d.y - d.r > height + 20) {
        droplets.splice(i, 1);
        continue;
      }

      const fadeIn = Math.min(1, d.age * 5.0);
      const fadeOutStart = receding ? 0.45 : 0.68;
      const lifeRatio = d.age / d.life;
      const fadeOut =
        lifeRatio > fadeOutStart ? Math.max(0, 1 - (lifeRatio - fadeOutStart) / (1 - fadeOutStart)) : 1;
      d.alpha = d.maxAlpha * fadeIn * fadeOut;

      // Slide downward once mature or when receding
      if (d.r > 6 || receding) {
        const slideFactor = receding ? 1.35 : 0.65;
        d.y += d.vy * slideFactor * dt;
        d.trail = Math.min(28, d.y - d.startY);
      }

      drawDroplet(d, skyTint);
    }
  }

  return {
    spawnImpactSplash,
    update,
    resize,
    reset,
    getDropletCount: () => droplets.length,
  };
}
