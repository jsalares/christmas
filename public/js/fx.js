// Snowfall and confetti, both on full-screen canvases.

export function startSnow(canvas, count = 140) {
  const c = canvas.getContext('2d');
  let w, h, flakes;
  const resize = () => {
    w = canvas.width = innerWidth * devicePixelRatio;
    h = canvas.height = innerHeight * devicePixelRatio;
  };
  resize();
  addEventListener('resize', resize);
  const make = (top = false) => ({
    x: Math.random() * w,
    y: top ? -10 : Math.random() * h,
    r: (Math.random() * 2.6 + 0.8) * devicePixelRatio,
    vy: (Math.random() * 0.6 + 0.35) * devicePixelRatio,
    sway: Math.random() * Math.PI * 2,
    o: Math.random() * 0.5 + 0.4,
  });
  flakes = Array.from({ length: count }, () => make());
  const tick = () => {
    c.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy;
      f.sway += 0.01;
      f.x += Math.sin(f.sway) * 0.4 * devicePixelRatio;
      if (f.y > h + 10) Object.assign(f, make(true));
      c.globalAlpha = f.o;
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      c.fill();
    }
    requestAnimationFrame(tick);
  };
  tick();
}

const COLORS = ['#c8102e', '#e8b931', '#17654c', '#fff8e7', '#f6dc8a', '#2e9e6e'];
let confettiCanvas, cctx, pieces = [], running = false;

export function confetti(canvas, { count = 220, spread = 1 } = {}) {
  if (!confettiCanvas) {
    confettiCanvas = canvas;
    cctx = canvas.getContext('2d');
  }
  const w = (confettiCanvas.width = innerWidth * devicePixelRatio);
  const h = (confettiCanvas.height = innerHeight * devicePixelRatio);
  for (let i = 0; i < count; i++) {
    const fromLeft = i % 2 === 0;
    pieces.push({
      x: fromLeft ? 0 : w,
      y: h * (0.55 + Math.random() * 0.2),
      vx: (fromLeft ? 1 : -1) * (Math.random() * 14 + 6) * spread * devicePixelRatio,
      vy: -(Math.random() * 22 + 14) * devicePixelRatio,
      s: (Math.random() * 8 + 6) * devicePixelRatio,
      rot: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.4,
      color: COLORS[i % COLORS.length],
      life: 0,
    });
  }
  if (!running) {
    running = true;
    requestAnimationFrame(step);
  }
}

function step() {
  const w = confettiCanvas.width, h = confettiCanvas.height;
  cctx.clearRect(0, 0, w, h);
  for (const p of pieces) {
    p.vy += 0.45 * devicePixelRatio;
    p.vx *= 0.985;
    p.vy *= 0.985;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life++;
    cctx.save();
    cctx.translate(p.x, p.y);
    cctx.rotate(p.rot);
    cctx.fillStyle = p.color;
    cctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
    cctx.restore();
  }
  pieces = pieces.filter((p) => p.y < h + 40 && p.life < 600);
  if (pieces.length) requestAnimationFrame(step);
  else {
    running = false;
    cctx.clearRect(0, 0, w, h);
  }
}
