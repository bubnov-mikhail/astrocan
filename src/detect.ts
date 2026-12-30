export type TrackTarget = "planet" | "star" | "satellite" | "region";

export type Detection = {
  id: number;
  kind: TrackTarget;
  cx: number;
  cy: number;
  w: number;
  h: number;
  area: number;
  peak: number;
};

export type CropRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  frameW: number;
  frameH: number;
};

type Blob = {
  cx: number;
  cy: number;
  w: number;
  h: number;
  area: number;
  peak: number;
};

type History = {
  id: number;
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  missed: number;
};

const DETECT_WIDTH = 320;
const MAX_DETECTIONS = 5;
const DETECT_BUDGET_MS = 100;

let detectCanvas: HTMLCanvasElement | null = null;

function detectionCanvas(width: number, height: number): CanvasRenderingContext2D | null {
  if (!detectCanvas) detectCanvas = document.createElement("canvas");
  if (detectCanvas.width !== width) detectCanvas.width = width;
  if (detectCanvas.height !== height) detectCanvas.height = height;
  return detectCanvas.getContext("2d", { willReadFrequently: true });
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function even(value: number) {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function detectSources(
  source: CanvasImageSource,
  frameW: number,
  frameH: number,
  target?: TrackTarget,
): Detection[] {
  if (!frameW || !frameH) return [];
  const scale = Math.min(1, DETECT_WIDTH / frameW);
  const w = Math.max(8, Math.round(frameW * scale));
  const h = Math.max(8, Math.round(frameH * scale));
  const ctx = detectionCanvas(w, h);
  if (!ctx) return [];
  ctx.drawImage(source, 0, 0, w, h);
  const deadline = performance.now() + DETECT_BUDGET_MS;
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    const v = (pixels[p] * 3 + pixels[p + 1] * 4 + pixels[p + 2]) >> 3;
    gray[i] = v;
    hist[v] += 1;
  }

  const total = w * h;
  const percentile = (q: number) => {
    let seen = 0;
    const need = Math.floor(total * q);
    for (let v = 0; v < 256; v += 1) {
      seen += hist[v];
      if (seen >= need) return v;
    }
    return 255;
  };
  const p50 = percentile(0.5);
  const peak = percentile(0.999);
  const threshold = Math.max(p50 + 18, Math.round(p50 + 0.22 * (peak - p50)));
  const starPeak = Math.max(threshold + 24, Math.round(p50 + 0.45 * (peak - p50)));

  const seen = new Uint8Array(w * h);
  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let y = 0; y < h; y += 1) {
    if (performance.now() >= deadline) break;
    for (let x = 0; x < w; x += 1) {
      const start = y * w + x;
      if (seen[start] || gray[start] < threshold) continue;
      stack.length = 0;
      stack.push(start);
      seen[start] = 1;
      let area = 0;
      let weightSum = 0;
      let sx = 0;
      let sy = 0;
      let minx = x;
      let maxx = x;
      let miny = y;
      let maxy = y;
      let blobPeak = 0;
      const consider = (next: number, cx: number, cy: number) => {
        if (next < 0 || next >= gray.length || seen[next] || gray[next] < threshold) return;
        const nx = next % w;
        if (Math.abs(nx - cx) + Math.abs(((next / w) | 0) - cy) !== 1) return;
        seen[next] = 1;
        stack.push(next);
      };
      while (stack.length) {
        if (performance.now() >= deadline) break;
        const idx = stack.pop() as number;
        const cx = idx % w;
        const cy = (idx / w) | 0;
        const weight = Math.max(1, gray[idx] - p50);
        area += 1;
        weightSum += weight;
        sx += cx * weight;
        sy += cy * weight;
        blobPeak = Math.max(blobPeak, gray[idx]);
        if (cx < minx) minx = cx;
        if (cx > maxx) maxx = cx;
        if (cy < miny) miny = cy;
        if (cy > maxy) maxy = cy;
        consider(idx - 1, cx, cy);
        consider(idx + 1, cx, cy);
        consider(idx - w, cx, cy);
        consider(idx + w, cx, cy);
      }
      if (area < 3) continue;
      blobs.push({
        cx: sx / weightSum,
        cy: sy / weightSum,
        w: maxx - minx + 1,
        h: maxy - miny + 1,
        area,
        peak: blobPeak,
      });
    }
  }

  const minSide = Math.min(w, h);
  const planetMin = Math.max(8, minSide * 0.03);
  const detections: Detection[] = [];
  blobs
    .sort((a, b) => b.peak - a.peak || b.area - a.area)
    .forEach((blob) => {
      if (detections.length >= MAX_DETECTIONS) return;
      const span = Math.max(blob.w, blob.h);
      const compact = blob.area / Math.max(1, blob.w * blob.h);
      let kind: TrackTarget = "star";
      if (span >= planetMin || blob.area >= planetMin * planetMin * 0.35) {
        kind = "planet";
      } else if (blob.peak < starPeak || compact < 0.28) {
        return;
      }
      if (target && kind !== target && !(target === "satellite" && kind === "star")) return;
      detections.push({
        id: detections.length + 1,
        kind,
        cx: blob.cx / scale,
        cy: blob.cy / scale,
        w: blob.w / scale,
        h: blob.h / scale,
        area: blob.area / (scale * scale),
        peak: blob.peak,
      });
    });
  return detections;
}

export class SourceTracker {
  private nextId = 1;
  private history: History[] = [];

  reset() {
    this.history = [];
    this.nextId = 1;
  }

  update(detections: Detection[], frameW: number): Detection[] {
    const maxDist = Math.max(18, frameW * 0.06);
    const used = new Set<number>();
    const nextHistory: History[] = [];
    const tracked = detections.map((det) => {
      let best: History | null = null;
      let bestDist = maxDist;
      for (const item of this.history) {
        if (used.has(item.id)) continue;
        const dist = Math.hypot(det.cx - item.cx, det.cy - item.cy);
        if (dist < bestDist) {
          best = item;
          bestDist = dist;
        }
      }
      const id = best?.id ?? this.nextId++;
      used.add(id);
      const vx = best ? det.cx - best.cx : 0;
      const vy = best ? det.cy - best.cy : 0;
      nextHistory.push({
        id,
        cx: det.cx,
        cy: det.cy,
        vx: best ? best.vx * 0.6 + vx * 0.4 : 0,
        vy: best ? best.vy * 0.6 + vy * 0.4 : 0,
        missed: 0,
      });
      return { ...det, id, vx, vy };
    });

    for (const item of this.history) {
      if (used.has(item.id) || item.missed >= 6) continue;
      nextHistory.push({ ...item, missed: item.missed + 1 });
    }
    this.history = nextHistory;

    const compact = tracked.filter((det) => det.kind !== "planet");
    const median = (values: number[]) => {
      if (!values.length) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[(sorted.length / 2) | 0];
    };
    const mvx = median(compact.map((det) => det.vx));
    const mvy = median(compact.map((det) => det.vy));
    const speedCut = Math.max(1.8, frameW * 0.004);

    return tracked.map((det) => {
      if (det.kind === "planet") return det;
      const rel = Math.hypot(det.vx - mvx, det.vy - mvy);
      const abs = Math.hypot(det.vx, det.vy);
      const kind: TrackTarget =
        compact.length >= 2
          ? rel > speedCut
            ? "satellite"
            : "star"
          : abs > speedCut * 2.4
            ? "satellite"
            : "star";
      return { ...det, kind };
    });
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[(sorted.length / 2) | 0];
}

export class TrackStabilizer {
  cx = 0;
  cy = 0;
  ow = 0;
  oh = 0;
  ready = false;
  private vx = 0;
  private vy = 0;
  private missed = 0;
  private histX: number[] = [];
  private histY: number[] = [];
  private histW: number[] = [];
  private histH: number[] = [];
  private cropW = 0;
  private cropH = 0;

  reset() {
    this.ready = false;
    this.vx = 0;
    this.vy = 0;
    this.missed = 0;
    this.histX = [];
    this.histY = [];
    this.histW = [];
    this.histH = [];
    this.cropW = 0;
    this.cropH = 0;
  }

  releaseCropSize() {
    this.cropW = 0;
    this.cropH = 0;
  }

  lead(): { cx: number; cy: number } {
    return { cx: this.cx + this.vx, cy: this.cy + this.vy };
  }

  holdCropSize(width: number, height: number): { w: number; h: number } {
    if (!this.cropW || !this.cropH) {
      this.cropW = width;
      this.cropH = height;
      return { w: width, h: height };
    }
    if (Math.abs(width - this.cropW) >= 6) this.cropW = width;
    if (Math.abs(height - this.cropH) >= 6) this.cropH = height;
    return { w: this.cropW, h: this.cropH };
  }

  update(det: Detection | null, frameW: number): boolean {
    if (!det) {
      this.missed += 1;
      if (this.ready && this.missed < 10) {
        this.cx += this.vx;
        this.cy += this.vy;
        return true;
      }
      return this.ready && this.missed < 10;
    }

    if (this.ready) {
      const jump = Math.hypot(det.cx - this.cx, det.cy - this.cy);
      if (jump > frameW * 0.18) {
        this.missed += 1;
        if (this.missed < 4) {
          this.cx += this.vx;
          this.cy += this.vy;
          return true;
        }
        this.histX = [];
        this.histY = [];
        this.histW = [];
        this.histH = [];
      }
    }

    this.histX.push(det.cx);
    this.histY.push(det.cy);
    this.histW.push(det.w);
    this.histH.push(det.h);
    if (this.histX.length > 3) {
      this.histX.shift();
      this.histY.shift();
      this.histW.shift();
      this.histH.shift();
    }
    const mx = median(this.histX);
    const my = median(this.histY);
    const mw = median(this.histW);
    const mh = median(this.histH);

    if (!this.ready) {
      this.cx = mx;
      this.cy = my;
      this.ow = mw;
      this.oh = mh;
      this.vx = 0;
      this.vy = 0;
      this.ready = true;
      this.missed = 0;
      return true;
    }

    const predX = this.cx + this.vx;
    const predY = this.cy + this.vy;
    const rx = mx - predX;
    const ry = my - predY;
    const residual = Math.hypot(rx, ry);
    const deadzone = Math.max(0.45, frameW * 0.0005);
    if (residual <= deadzone) {
      this.cx = predX + rx * 0.35;
      this.cy = predY + ry * 0.35;
      if (Math.hypot(this.vx, this.vy) < 0.2) {
        this.vx *= 0.75;
        this.vy *= 0.75;
      }
      this.ow = this.ow * 0.94 + mw * 0.06;
      this.oh = this.oh * 0.94 + mh * 0.06;
      this.missed = 0;
      return true;
    }

    const follow = clamp((residual - deadzone) / Math.max(8, frameW * 0.01), 0, 1);
    const alpha = 0.48 + 0.22 * follow;
    const beta = 0.16 + 0.12 * follow;
    this.cx = predX + alpha * rx;
    this.cy = predY + alpha * ry;
    this.vx += beta * rx;
    this.vy += beta * ry;
    this.ow = this.ow * 0.9 + mw * 0.1;
    this.oh = this.oh * 0.9 + mh * 0.1;
    this.missed = 0;
    return true;
  }
}

export function clampCrop(crop: CropRect): CropRect {
  const w = Math.min(crop.w, crop.frameW);
  const h = Math.min(crop.h, crop.frameH);
  return {
    ...crop,
    w,
    h,
    x: clamp(crop.x, 0, Math.max(0, crop.frameW - w)),
    y: clamp(crop.y, 0, Math.max(0, crop.frameH - h)),
  };
}

/** Locked region, expanded only as much as needed to keep the frame aspect. */
export function regionViewCrop(
  cx: number,
  cy: number,
  regionW: number,
  regionH: number,
  frameW: number,
  frameH: number,
): CropRect {
  const aspect = frameW / Math.max(1, frameH);
  let w = Math.max(8, regionW);
  let h = Math.max(8, regionH);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  if (w > frameW || h > frameH) {
    const fit = Math.min(frameW / w, frameH / h);
    w *= fit;
    h *= fit;
  }
  w = Math.min(frameW, even(w));
  h = Math.min(frameH, even(h));
  return clampCrop({
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
    frameW,
    frameH,
  });
}

export function trackingCrop(
  cx: number,
  cy: number,
  objectW: number,
  objectH: number,
  frameW: number,
  frameH: number,
  margin: number,
): CropRect {
  const t = clamp(margin, 0, 1);
  const span = Math.max(objectW, objectH, 8);
  const aspect = frameW / Math.max(1, frameH);
  let minW: number;
  let minH: number;
  if (aspect >= 1) {
    minH = span;
    minW = span * aspect;
  } else {
    minW = span;
    minH = span / aspect;
  }
  if (minW > frameW || minH > frameH) {
    const fit = Math.min(frameW / minW, frameH / minH);
    minW *= fit;
    minH *= fit;
  }
  const w = even(minW + t * (frameW - minW));
  const h = even(minH + t * (frameH - minH));
  if (t >= 0.999) {
    return { x: 0, y: 0, w: even(frameW), h: even(frameH), frameW, frameH };
  }
  return {
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
    frameW,
    frameH,
  };
}

export function drawCrop(canvas: HTMLCanvasElement, source: CanvasImageSource, crop: CropRect) {
  if (canvas.width !== crop.w) canvas.width = crop.w;
  if (canvas.height !== crop.h) canvas.height = crop.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, crop.w, crop.h);
  const sx = Math.max(0, crop.x);
  const sy = Math.max(0, crop.y);
  const ex = Math.min(crop.frameW, crop.x + crop.w);
  const ey = Math.min(crop.frameH, crop.y + crop.h);
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw > 0 && sh > 0) {
    ctx.drawImage(source, sx, sy, sw, sh, sx - crop.x, sy - crop.y, sw, sh);
  }
}
