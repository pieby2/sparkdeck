// Tiny zero-dependency canvas confetti burst for streaks & solved puzzles
export function burstConfetti(originX = window.innerWidth / 2, originY = window.innerHeight * 0.35) {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100vw';
  canvas.style.height = '100vh';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '9999';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.scale(dpr, dpr);

  const palette = ['#38BDF8', '#34D399', '#FBBF24', '#FB7185', '#A78BFA', '#2DD4BF'];
  const particles = Array.from({ length: 34 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 34 + (Math.random() - 0.5) * 0.4;
    const speed = 3.2 + Math.random() * 5.8;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 3.2,
      size: 4 + Math.random() * 5,
      color: palette[i % palette.length],
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.28,
      life: 1,
    };
  });

  let frame = 0;
  function tick() {
    frame += 1;
    ctx!.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let alive = 0;
    for (const p of particles) {
      p.vy += 0.22;
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.985;
      p.rot += p.vr;
      p.life -= 0.024;
      if (p.life > 0) {
        alive += 1;
        ctx!.save();
        ctx!.globalAlpha = Math.max(0, p.life);
        ctx!.translate(p.x, p.y);
        ctx!.rotate(p.rot);
        ctx!.fillStyle = p.color;
        ctx!.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx!.restore();
      }
    }
    if (alive > 0 && frame < 75) {
      requestAnimationFrame(tick);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(tick);
}
