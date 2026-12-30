type Sample = { t: number; cx: number; cy: number };

const WINDOW_MS = 1400;
const MIN_SAMPLES = 6;
const MIN_SPAN_MS = 350;

function fit(samples: Sample[], axis: "cx" | "cy"): { speed: number; rms: number } {
  const n = samples.length;
  let sumT = 0;
  let sumV = 0;
  let sumTT = 0;
  let sumTV = 0;
  for (const sample of samples) {
    const t = sample.t / 1000;
    const v = sample[axis];
    sumT += t;
    sumV += v;
    sumTT += t * t;
    sumTV += t * v;
  }
  const denom = n * sumTT - sumT * sumT;
  if (Math.abs(denom) < 1e-6) return { speed: 0, rms: Number.POSITIVE_INFINITY };
  const speed = (n * sumTV - sumT * sumV) / denom;
  const intercept = (sumV - speed * sumT) / n;
  let err = 0;
  for (const sample of samples) {
    const delta = sample[axis] - (intercept + speed * (sample.t / 1000));
    err += delta * delta;
  }
  return { speed, rms: Math.sqrt(err / n) };
}

/** Constant-velocity fit of the locked target. Speed is zero unless the path is steady. */
export class MotionTracker {
  private samples: Sample[] = [];

  reset() {
    this.samples = [];
  }

  push(now: number, cx: number, cy: number, frameW: number) {
    const prev = this.samples[this.samples.length - 1];
    if (prev && Math.hypot(cx - prev.cx, cy - prev.cy) > frameW * 0.18) {
      this.samples = [];
    }
    this.samples.push({ t: now, cx, cy });
    const cutoff = now - WINDOW_MS;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift();
  }

  velocity(): { vx: number; vy: number } {
    if (this.samples.length < MIN_SAMPLES) return { vx: 0, vy: 0 };
    const span = this.samples[this.samples.length - 1].t - this.samples[0].t;
    if (span < MIN_SPAN_MS) return { vx: 0, vy: 0 };
    const x = fit(this.samples, "cx");
    const y = fit(this.samples, "cy");
    const speed = Math.hypot(x.speed, y.speed);
    const travel = speed * (span / 1000);
    const limit = Math.max(1.6, travel * 0.22);
    if (speed < 1.2 || x.rms > limit || y.rms > limit) return { vx: 0, vy: 0 };
    return { vx: x.speed, vy: y.speed };
  }
}
