import { sourceSize } from "./stream";

const MAX_ANALYSIS_SIDE = 320;
const SMOOTH_WINDOW = 5;
const MIN_MEAN_BRIGHTNESS = 3;
const BEEP_SPAN_OCTAVES = 3;
const REFERENCE_RAISE_RATIO = 4;
const REFERENCE_HOLD_RATIO = 2;

let analysisCanvas: HTMLCanvasElement | null = null;
let analysisCtx: CanvasRenderingContext2D | null = null;
let grayBuffer: Float32Array | null = null;
let blurBuffer: Float32Array | null = null;
let bufferCapacity = 0;

function analysisContext(): CanvasRenderingContext2D | null {
  if (!analysisCanvas) {
    analysisCanvas = document.createElement("canvas");
    analysisCtx = analysisCanvas.getContext("2d", { willReadFrequently: true });
  }
  return analysisCtx;
}

function ensureBuffers(width: number, height: number) {
  const needed = width * height;
  if (!grayBuffer || !blurBuffer || bufferCapacity < needed) {
    grayBuffer = new Float32Array(needed);
    blurBuffer = new Float32Array(needed);
    bufferCapacity = needed;
  }
}

function analysisSize(srcW: number, srcH: number): { w: number; h: number } {
  const side = Math.max(srcW, srcH);
  const scale = side > MAX_ANALYSIS_SIDE ? MAX_ANALYSIS_SIDE / side : 1;
  return {
    w: Math.max(3, Math.round(srcW * scale)),
    h: Math.max(3, Math.round(srcH * scale)),
  };
}

function boxBlur3(src: Float32Array, dst: Float32Array, width: number, height: number) {
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = Math.min(height - 1, Math.max(0, y + dy));
        const row = yy * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          sum += src[row + xx];
        }
      }
      dst[y * width + x] = sum / 9;
    }
  }
}

export function measureSharpness(
  source: CanvasImageSource,
  crop?: { x: number; y: number; w: number; h: number },
): number {
  const ctx = analysisContext();
  if (!ctx || !analysisCanvas) return 0;

  const srcW = crop ? crop.w : sourceSize(source).w;
  const srcH = crop ? crop.h : sourceSize(source).h;
  if (!(srcW > 0 && srcH > 0)) return 0;

  const { w: width, h: height } = analysisSize(srcW, srcH);
  if (analysisCanvas.width !== width || analysisCanvas.height !== height) {
    analysisCanvas.width = width;
    analysisCanvas.height = height;
  }

  ctx.imageSmoothingEnabled = width !== Math.round(srcW) || height !== Math.round(srcH);
  if (crop) {
    ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  } else {
    ctx.drawImage(source, 0, 0, width, height);
  }

  const { data } = ctx.getImageData(0, 0, width, height);
  ensureBuffers(width, height);
  const gray = grayBuffer;
  const blur = blurBuffer;
  if (!gray || !blur) return 0;

  let brightness = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const value = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    gray[p] = value;
    brightness += value;
  }
  const meanBrightness = brightness / (width * height);
  if (meanBrightness < MIN_MEAN_BRIGHTNESS) return 0;

  boxBlur3(gray, blur, width, height);

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const lap = blur[i - width] + blur[i + width] + blur[i - 1] + blur[i + 1] - 4 * blur[i];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (!count) return 0;
  const mean = sum / count;
  const variance = sumSq / count - mean * mean;
  return variance / (meanBrightness * meanBrightness);
}

export class SharpnessSmoother {
  private values: number[] = [];
  private readonly windowSize: number;

  constructor(windowSize = SMOOTH_WINDOW) {
    this.windowSize = windowSize;
  }

  push(value: number): number {
    this.values.push(value);
    if (this.values.length > this.windowSize) this.values.shift();
    let sum = 0;
    for (const sample of this.values) sum += sample;
    return sum / this.values.length;
  }

  reset() {
    this.values = [];
  }
}

const MIN_BEEP_HZ = 0.5 / 3;
const MAX_BEEP_HZ = 10 * 3;
export const REFERENCE_BEEP_HZ = (MIN_BEEP_HZ + MAX_BEEP_HZ) / 2;

export function liftFocusReference(sharpness: number, reference: number): number {
  if (!(reference > 0) || !(sharpness > reference * REFERENCE_RAISE_RATIO)) return reference;
  return Math.max(reference, sharpness / REFERENCE_HOLD_RATIO);
}

export function beepIntervalMs(sharpness: number, reference: number): number {
  if (reference <= 0) return 1000 / REFERENCE_BEEP_HZ;
  const ratio = Math.max(sharpness / reference, 1e-6);
  let hz: number;
  if (ratio >= 1) {
    const t = Math.min(1, Math.log2(ratio) / BEEP_SPAN_OCTAVES);
    hz = REFERENCE_BEEP_HZ + (MAX_BEEP_HZ - REFERENCE_BEEP_HZ) * t;
  } else {
    const t = Math.min(1, Math.log2(1 / ratio) / BEEP_SPAN_OCTAVES);
    hz = REFERENCE_BEEP_HZ - (REFERENCE_BEEP_HZ - MIN_BEEP_HZ) * t;
  }
  hz = Math.min(MAX_BEEP_HZ, Math.max(MIN_BEEP_HZ, hz));
  return 1000 / hz;
}

export class FocusBeeper {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private intervalMs = 1000 / REFERENCE_BEEP_HZ;

  async start() {
    if (!this.ctx || this.ctx.state === "closed") this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.intervalMs = 1000 / REFERENCE_BEEP_HZ;
    this.schedule();
  }

  setIntervalMs(ms: number) {
    this.intervalMs = ms;
  }

  stop() {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  close() {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private schedule() {
    this.stop();
    this.beep();
    this.timer = window.setTimeout(() => this.schedule(), this.intervalMs);
  }

  private beep() {
    if (!this.ctx || this.ctx.state === "closed") return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.035, this.ctx.currentTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.018);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.02);
  }
}
