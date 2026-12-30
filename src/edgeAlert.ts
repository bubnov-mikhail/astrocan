export type EdgeSide = "left" | "right" | "top" | "bottom";
export type EdgeLevel = "calm" | "urgent" | "lost";

export type EdgeCrop = {
  x: number;
  y: number;
  w: number;
  h: number;
  frameW: number;
  frameH: number;
};

export type EdgeAlertView = {
  level: EdgeLevel | null;
  sides: Partial<Record<EdgeSide, number>>;
};

export type EdgeMemory = {
  left: number[];
  right: number[];
  top: number[];
  bottom: number[];
};

const MOVE_PX = 1.5;
const TREND_FRAMES = 5;

export const emptyEdgeAlert: EdgeAlertView = { level: null, sides: {} };

function gaps(crop: EdgeCrop): Record<EdgeSide, number> {
  return {
    left: crop.x,
    right: crop.frameW - (crop.x + crop.w),
    top: crop.y,
    bottom: crop.frameH - (crop.y + crop.h),
  };
}

function remember(previous: EdgeMemory | null, current: Record<EdgeSide, number>): EdgeMemory {
  const next = (side: EdgeSide) => {
    const samples = [...(previous?.[side] ?? []), current[side]];
    if (samples.length > TREND_FRAMES) samples.shift();
    return samples;
  };
  return {
    left: next("left"),
    right: next("right"),
    top: next("top"),
    bottom: next("bottom"),
  };
}

function closingIn(samples: number[]): boolean {
  if (samples.length < 3) return false;
  const current = samples[samples.length - 1];
  const previous = samples[samples.length - 2];
  if (current > previous + MOVE_PX) return false;
  return current < samples[0] - MOVE_PX;
}

function intensity(gap: number, size: number): number {
  if (gap < 0) return Math.min(1, 0.62 + (-gap / Math.max(size, 1)) * 0.38);
  if (gap >= size) return 0;
  return Math.max(0.28, 1 - gap / Math.max(size, 1));
}

export function evaluateEdgeAlert(
  crop: EdgeCrop,
  guidedW: number,
  guidedH: number,
  previous: EdgeMemory | null,
  lost: boolean,
): { view: EdgeAlertView; memory: EdgeMemory } {
  const current = gaps(crop);
  const memory = remember(previous, current);
  if (lost) {
    return { view: { level: "lost", sides: { left: 1, right: 1, top: 1, bottom: 1 } }, memory };
  }

  const sizeX = Math.max(8, guidedW);
  const sizeY = Math.max(8, guidedH);
  const sides: Partial<Record<EdgeSide, number>> = {};
  let urgent = false;
  let calm = false;

  const consider = (side: EdgeSide, size: number) => {
    const gap = current[side];
    const approaching = closingIn(memory[side]);
    const inRange = gap < 0 || gap <= size;
    if (approaching && inRange) sides[side] = intensity(gap, size);
    if (approaching && gap < 0) urgent = true;
    else if (approaching && gap <= size) calm = true;
  };

  consider("left", sizeX);
  consider("right", sizeX);
  consider("top", sizeY);
  consider("bottom", sizeY);

  const level: EdgeLevel | null = urgent ? "urgent" : calm ? "calm" : null;
  return { view: { level, sides }, memory };
}

export function sameEdgeAlert(a: EdgeAlertView, b: EdgeAlertView): boolean {
  if (a.level !== b.level) return false;
  const keys: EdgeSide[] = ["left", "right", "top", "bottom"];
  return keys.every((key) => Math.abs((a.sides[key] ?? 0) - (b.sides[key] ?? 0)) < 0.04);
}

type Voice = {
  osc: OscillatorNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  gain: GainNode;
};

export class EdgeSiren {
  private ctx: AudioContext | null = null;
  private voice: Voice | null = null;
  private mode: EdgeLevel | null = null;

  async unlock() {
    if (!this.ctx || this.ctx.state === "closed") this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  setMode(mode: EdgeLevel | null) {
    if (mode === this.mode && (mode === null || this.voice)) return;
    this.mode = mode;
    this.stopVoice();
    if (mode) this.startVoice(mode);
  }

  close() {
    this.stopVoice();
    this.mode = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private stopVoice() {
    if (!this.voice) return;
    const now = this.ctx?.currentTime ?? 0;
    try {
      this.voice.gain.gain.cancelScheduledValues(now);
      this.voice.gain.gain.setTargetAtTime(0.0001, now, 0.03);
      this.voice.osc.stop(now + 0.08);
      this.voice.lfo.stop(now + 0.08);
    } catch {
      /* already stopped */
    }
    this.voice = null;
  }

  private startVoice(mode: EdgeLevel) {
    if (!this.ctx || this.ctx.state === "closed") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    const gain = this.ctx.createGain();
    const peak = mode === "calm" ? 0.02 : mode === "urgent" ? 0.042 : 0.048;
    osc.type = mode === "lost" ? "triangle" : "sine";
    osc.frequency.value = mode === "calm" ? 392 : mode === "urgent" ? 523 : 466;
    lfo.type = "sine";
    lfo.frequency.value = mode === "calm" ? 1.15 : mode === "urgent" ? 4.2 : 6.4;
    lfoGain.gain.value = mode === "calm" ? 36 : mode === "urgent" ? 110 : 150;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.04);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    lfo.start(now);
    this.voice = { osc, lfo, lfoGain, gain };
  }
}
