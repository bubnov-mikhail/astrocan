export function measureSharpness(
  source: CanvasImageSource,
  crop?: { x: number; y: number; w: number; h: number },
): number {
  const canvas = document.createElement("canvas");
  const width = 160;
  const height = 120;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 0;

  if (crop) {
    ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  } else {
    ctx.drawImage(source, 0, 0, width, height);
  }

  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const lap =
        gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (!count) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

const MIN_BEEP_HZ = 0.5 / 3;
const MAX_BEEP_HZ = 10 * 3;
export const REFERENCE_BEEP_HZ = (MIN_BEEP_HZ + MAX_BEEP_HZ) / 2;

export function beepIntervalMs(sharpness: number, reference: number): number {
  if (reference <= 0) return 1000 / REFERENCE_BEEP_HZ;
  const ratio = sharpness / reference;
  let hz: number;
  if (ratio >= 1) {
    hz = REFERENCE_BEEP_HZ + (MAX_BEEP_HZ - REFERENCE_BEEP_HZ) * Math.min(1, ratio - 1);
  } else {
    hz = MIN_BEEP_HZ + (REFERENCE_BEEP_HZ - MIN_BEEP_HZ) * Math.max(0, ratio);
  }
  hz = Math.min(MAX_BEEP_HZ, Math.max(MIN_BEEP_HZ, hz));
  return 1000 / hz;
}

export class FocusBeeper {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private intervalMs = 1000 / REFERENCE_BEEP_HZ;

  async start() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();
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

  private schedule() {
    this.stop();
    this.beep();
    this.timer = window.setTimeout(() => this.schedule(), this.intervalMs);
  }

  private beep() {
    if (!this.ctx) return;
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
