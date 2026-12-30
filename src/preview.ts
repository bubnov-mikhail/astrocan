let previewCanvas: HTMLCanvasElement | null = null;

export function makePreviewFrame(tick: number, gain = 1): HTMLCanvasElement {
  if (!previewCanvas) previewCanvas = document.createElement("canvas");
  const canvas = previewCanvas;
  if (canvas.width !== 960) canvas.width = 960;
  if (canvas.height !== 640) canvas.height = 640;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const level = Math.max(0.2, Math.min(2.4, gain));
  const shade = Math.round(5 * level);
  ctx.fillStyle = `rgb(${shade}, ${Math.round(7 * level)}, ${Math.round(12 * level)})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 180; i += 1) {
    const x = (i * 97 + tick * 3) % canvas.width;
    const y = (i * 53 + tick) % canvas.height;
    const r = 0.6 + (i % 5) * 0.35;
    ctx.fillStyle = `rgba(230, 236, 255, ${Math.min(1, (0.35 + (i % 7) * 0.08) * level)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const cx = 480 + Math.sin(tick / 18) * 40;
  const cy = 320 + Math.cos(tick / 22) * 24;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
  glow.addColorStop(0, `rgba(255,255,255,${Math.min(1, 0.95 * level)})`);
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 28, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}
