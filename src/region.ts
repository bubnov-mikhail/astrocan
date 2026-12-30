import type { Detection } from "./detect";

export type RegionRect = {
  x: number;
  y: number;
  w: number;
  h: number;
};

const WORK_WIDTH = 480;
const TEMPLATE_SIDE = 120;
const REGION_ID = 1;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function clampRegionAspect(
  rect: RegionRect,
  frameW: number,
  frameH: number,
  aspect = rect.w / Math.max(1, rect.h),
): RegionRect {
  let w = Math.max(1, rect.w);
  let h = w / Math.max(0.01, aspect);
  const minW = Math.max(48, frameW * 0.12);
  const minH = Math.max(48, frameH * 0.12);
  if (w < minW || h < minH) {
    const grow = Math.max(minW / w, minH / h);
    w *= grow;
    h *= grow;
  }
  const fit = Math.min(1, frameW / w, frameH / h);
  w *= fit;
  h *= fit;
  return {
    x: clamp(rect.x, 0, Math.max(0, frameW - w)),
    y: clamp(rect.y, 0, Math.max(0, frameH - h)),
    w,
    h,
  };
}

export function clampRegion(rect: RegionRect, frameW: number, frameH: number): RegionRect {
  const minW = Math.max(48, frameW * 0.12);
  const minH = Math.max(48, frameH * 0.12);
  let { x, y, w, h } = rect;
  if (w < minW) {
    x -= (minW - w) / 2;
    w = minW;
  }
  if (h < minH) {
    y -= (minH - h) / 2;
    h = minH;
  }
  w = Math.min(w, frameW);
  h = Math.min(h, frameH);
  return {
    x: clamp(x, 0, Math.max(0, frameW - w)),
    y: clamp(y, 0, Math.max(0, frameH - h)),
    w,
    h,
  };
}

export function defaultRegion(frameW: number, frameH: number): RegionRect {
  const w = frameW * 0.36;
  const h = frameH * 0.36;
  return clampRegion(
    { x: (frameW - w) / 2, y: (frameH - h) / 2, w, h },
    frameW,
    frameH,
  );
}

/** Slider center keeps the size fixed at activation. Ends are 0.2× and 2×. */
export function regionScale(margin: number): number {
  const t = clamp(margin, 0, 1);
  if (t <= 0.5) return 0.2 + (t / 0.5) * 0.8;
  return 1 + ((t - 0.5) / 0.5);
}

export function scaledRegion(
  baseW: number,
  baseH: number,
  cx: number,
  cy: number,
  scale: number,
  frameW: number,
  frameH: number,
): RegionRect {
  const aspect = baseW / Math.max(1, baseH);
  let w = Math.max(1, baseW * scale);
  let h = w / Math.max(0.01, aspect);
  const fit = Math.min(1, frameW / w, frameH / h);
  w *= fit;
  h *= fit;
  return {
    x: clamp(cx - w / 2, 0, Math.max(0, frameW - w)),
    y: clamp(cy - h / 2, 0, Math.max(0, frameH - h)),
    w,
    h,
  };
}

type WorkFrame = {
  feature: Float32Array;
  w: number;
  h: number;
  scale: number;
};

let workCanvas: HTMLCanvasElement | null = null;

function readWorkFrame(source: CanvasImageSource, frameW: number, frameH: number): WorkFrame | null {
  if (!frameW || !frameH) return null;
  const scale = Math.min(1, WORK_WIDTH / frameW);
  const w = Math.max(16, Math.round(frameW * scale));
  const h = Math.max(16, Math.round(frameH * scale));
  if (!workCanvas) workCanvas = document.createElement("canvas");
  if (workCanvas.width !== w) workCanvas.width = w;
  if (workCanvas.height !== h) workCanvas.height = h;
  const ctx = workCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = (pixels[p] * 3 + pixels[p + 1] * 4 + pixels[p + 2]) / 8;
  }
  return { feature: surfaceFeature(gray, w, h), w, h, scale };
}

/** High-pass plus gradient: clouds change brightness, surface texture stays. */
function surfaceFeature(gray: Float32Array, w: number, h: number): Float32Array {
  const blur = boxBlur(gray, w, h, 2);
  const feature = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + w] - gray[i - w];
      const high = gray[i] - blur[i];
      feature[i] = high * 0.55 + Math.hypot(gx, gy) * 0.45;
    }
  }
  return feature;
}

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const span = radius * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / span;
      const leave = clamp(x - radius, 0, w - 1);
      const enter = clamp(x + radius + 1, 0, w - 1);
      sum += src[y * w + enter] - src[y * w + leave];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / span;
      const leave = clamp(y - radius, 0, h - 1);
      const enter = clamp(y + radius + 1, 0, h - 1);
      sum += tmp[enter * w + x] - tmp[leave * w + x];
    }
  }
  return out;
}

function samplePatch(
  feature: Float32Array,
  frameW: number,
  frameH: number,
  x: number,
  y: number,
  tw: number,
  th: number,
): Float32Array {
  const patch = new Float32Array(tw * th);
  for (let row = 0; row < th; row += 1) {
    const sy = clamp(y + row, 0, frameH - 1);
    for (let col = 0; col < tw; col += 1) {
      const sx = clamp(x + col, 0, frameW - 1);
      patch[row * tw + col] = feature[sy * frameW + sx];
    }
  }
  return patch;
}

function resizePatch(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return src;
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y += 1) {
    const sy = ((y + 0.5) * sh) / dh - 0.5;
    const y0 = clamp(Math.floor(sy), 0, sh - 1);
    const y1 = clamp(y0 + 1, 0, sh - 1);
    const fy = sy - y0;
    for (let x = 0; x < dw; x += 1) {
      const sx = ((x + 0.5) * sw) / dw - 0.5;
      const x0 = clamp(Math.floor(sx), 0, sw - 1);
      const x1 = clamp(x0 + 1, 0, sw - 1);
      const fx = sx - x0;
      const a = src[y0 * sw + x0];
      const b = src[y0 * sw + x1];
      const c = src[y1 * sw + x0];
      const d = src[y1 * sw + x1];
      out[y * dw + x] = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
    }
  }
  return out;
}

function ncc(template: Float32Array, patch: Float32Array): number {
  const n = template.length;
  let sumT = 0;
  let sumP = 0;
  for (let i = 0; i < n; i += 1) {
    sumT += template[i];
    sumP += patch[i];
  }
  const meanT = sumT / n;
  const meanP = sumP / n;
  let dot = 0;
  let normT = 0;
  let normP = 0;
  for (let i = 0; i < n; i += 1) {
    const a = template[i] - meanT;
    const b = patch[i] - meanP;
    dot += a * b;
    normT += a * a;
    normP += b * b;
  }
  const denom = Math.sqrt(normT * normP);
  return denom > 1e-3 ? dot / denom : 0;
}

function textureEnergy(patch: Float32Array): number {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < patch.length; i += 1) {
    sum += patch[i];
    sumSq += patch[i] * patch[i];
  }
  const mean = sum / patch.length;
  return Math.sqrt(Math.max(0, sumSq / patch.length - mean * mean));
}

export class RegionTracker {
  private template: Float32Array | null = null;
  private tw = 0;
  private th = 0;
  private srcW = 0;
  private srcH = 0;
  private cx = 0;
  private cy = 0;
  private vx = 0;
  private vy = 0;
  lockedW = 0;
  lockedH = 0;

  center(): { cx: number; cy: number } {
    return { cx: this.cx, cy: this.cy };
  }

  coast(frameW = 0, frameH = 0) {
    if (!this.template) return;
    this.cx += this.vx;
    this.cy += this.vy;
    if (frameW && frameH) this.contain(frameW, frameH);
  }

  private contain(frameW: number, frameH: number) {
    const halfW = this.lockedW / 2;
    const halfH = this.lockedH / 2;
    this.cx = clamp(this.cx, halfW, Math.max(halfW, frameW - halfW));
    this.cy = clamp(this.cy, halfH, Math.max(halfH, frameH - halfH));
  }

  reset() {
    this.template = null;
    this.tw = 0;
    this.th = 0;
    this.srcW = 0;
    this.srcH = 0;
    this.cx = 0;
    this.cy = 0;
    this.vx = 0;
    this.vy = 0;
    this.lockedW = 0;
    this.lockedH = 0;
  }

  lock(source: CanvasImageSource, rect: RegionRect, frameW: number, frameH: number): boolean {
    const work = readWorkFrame(source, frameW, frameH);
    if (!work) return false;
    const x = Math.round(rect.x * work.scale);
    const y = Math.round(rect.y * work.scale);
    const w = Math.max(8, Math.round(rect.w * work.scale));
    const h = Math.max(8, Math.round(rect.h * work.scale));
    if (x + w > work.w + 2 || y + h > work.h + 2) return false;
    const raw = samplePatch(work.feature, work.w, work.h, x, y, w, h);
    const side = Math.max(w, h);
    const tw = Math.max(8, Math.round((w * Math.min(TEMPLATE_SIDE, side)) / side));
    const th = Math.max(8, Math.round((h * Math.min(TEMPLATE_SIDE, side)) / side));
    const template = resizePatch(raw, w, h, tw, th);
    if (textureEnergy(template) < 1.2) return false;
    this.template = template;
    this.tw = tw;
    this.th = th;
    this.srcW = w;
    this.srcH = h;
    this.cx = rect.x + rect.w / 2;
    this.cy = rect.y + rect.h / 2;
    this.vx = 0;
    this.vy = 0;
    this.lockedW = rect.w;
    this.lockedH = rect.h;
    return true;
  }

  /** Capture a new template into the same work canvas after the region size changes. */
  recapture(source: CanvasImageSource, width: number, height: number, frameW: number, frameH: number): boolean {
    if (!this.template) return false;
    const cx = this.cx;
    const cy = this.cy;
    const vx = this.vx;
    const vy = this.vy;
    const aspect = width / Math.max(1, height);
    let w = Math.max(1, width);
    let h = w / Math.max(0.01, aspect);
    const fit = Math.min(1, frameW / w, frameH / h);
    w *= fit;
    h *= fit;
    const rect = {
      x: clamp(cx - w / 2, 0, Math.max(0, frameW - w)),
      y: clamp(cy - h / 2, 0, Math.max(0, frameH - h)),
      w,
      h,
    };
    if (!this.lock(source, rect, frameW, frameH)) return false;
    this.cx = cx;
    this.cy = cy;
    this.vx = vx;
    this.vy = vy;
    this.lockedW = rect.w;
    this.lockedH = rect.h;
    return true;
  }

  locate(source: CanvasImageSource, frameW: number, frameH: number): Detection | null {
    if (!this.template || !this.lockedW || !this.lockedH) return null;
    const work = readWorkFrame(source, frameW, frameH);
    if (!work) return null;
    const predX = (this.cx + this.vx) * work.scale - this.srcW / 2;
    const predY = (this.cy + this.vy) * work.scale - this.srcH / 2;
    const radius = Math.max(16, Math.round(Math.max(work.w, work.h) * 0.05));
    const coarse = this.search(work, predX, predY, radius, 2);
    const fine = this.search(work, coarse.x, coarse.y, 2, 1);
    const best = fine.score >= coarse.score ? fine : coarse;
    if (best.score < 0.42) return null;

    const refined = this.refine(work, best);
    const nextCx = (refined.x + this.srcW / 2) / work.scale;
    const nextCy = (refined.y + this.srcH / 2) / work.scale;
    const jump = Math.hypot(nextCx - this.cx, nextCy - this.cy);
    if (best.score < 0.55 && jump > Math.max(this.lockedW, this.lockedH) * 0.18) return null;

    this.vx = this.vx * 0.65 + (nextCx - this.cx) * 0.35;
    this.vy = this.vy * 0.65 + (nextCy - this.cy) * 0.35;
    this.cx = nextCx;
    this.cy = nextCy;
    this.contain(frameW, frameH);
    return {
      id: REGION_ID,
      kind: "region",
      cx: this.cx,
      cy: this.cy,
      w: this.lockedW,
      h: this.lockedH,
      area: this.lockedW * this.lockedH,
      peak: best.score,
    };
  }

  private search(
    work: WorkFrame,
    originX: number,
    originY: number,
    radius: number,
    step: number,
  ): { x: number; y: number; score: number } {
    const template = this.template;
    if (!template) return { x: originX, y: originY, score: 0 };
    let best = { x: originX, y: originY, score: -1 };
    const minX = 0;
    const minY = 0;
    const maxX = Math.max(0, work.w - this.srcW);
    const maxY = Math.max(0, work.h - this.srcH);
    for (let dy = -radius; dy <= radius; dy += step) {
      for (let dx = -radius; dx <= radius; dx += step) {
        const x = clamp(Math.round(originX + dx), minX, maxX);
        const y = clamp(Math.round(originY + dy), minY, maxY);
        const raw = samplePatch(work.feature, work.w, work.h, x, y, this.srcW, this.srcH);
        const patch = resizePatch(raw, this.srcW, this.srcH, this.tw, this.th);
        const score = ncc(template, patch);
        const nearer =
          Math.hypot(x - originX, y - originY) < Math.hypot(best.x - originX, best.y - originY);
        if (score > best.score + 0.003 || (Math.abs(score - best.score) <= 0.003 && nearer)) {
          best = { x, y, score };
        }
      }
    }
    return best;
  }

  private refine(
    work: WorkFrame,
    best: { x: number; y: number; score: number },
  ): { x: number; y: number } {
    const maxX = Math.max(0, work.w - this.srcW);
    const maxY = Math.max(0, work.h - this.srcH);
    const dx =
      best.x > 0 && best.x < maxX
        ? parabola(this.scoreAt(work, best.x - 1, best.y), best.score, this.scoreAt(work, best.x + 1, best.y))
        : 0;
    const dy =
      best.y > 0 && best.y < maxY
        ? parabola(this.scoreAt(work, best.x, best.y - 1), best.score, this.scoreAt(work, best.x, best.y + 1))
        : 0;
    return { x: best.x + dx, y: best.y + dy };
  }

  private scoreAt(work: WorkFrame, x: number, y: number): number {
    const template = this.template;
    if (!template) return 0;
    const raw = samplePatch(work.feature, work.w, work.h, x, y, this.srcW, this.srcH);
    const patch = resizePatch(raw, this.srcW, this.srcH, this.tw, this.th);
    return ncc(template, patch);
  }
}

function parabola(left: number, center: number, right: number): number {
  const denom = left - 2 * center + right;
  if (Math.abs(denom) < 1e-6) return 0;
  return clamp((0.5 * (left - right)) / denom, -1, 1);
}
