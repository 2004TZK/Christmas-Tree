export const profiles = {
  normal: { particles: 1500, snow: 100, maxRatio: 2.5, maxPixels: 1_600_000, fps: 30 },
  economy: { particles: 900, snow: 0, maxRatio: 1.25, maxPixels: 500_000, fps: 24 },
  flat: { maxRatio: 2, maxPixels: 1_000_000 },
};

// Keep phone-sized canvases sharp without allocating tablet-sized buffers at full DPR.
export function renderRatio(width: number, height: number, dpr: number, mode: keyof typeof profiles) {
  const { maxRatio, maxPixels } = profiles[mode];
  return Math.min(dpr, maxRatio, Math.sqrt(maxPixels / (width * height)));
}

export class FrameMonitor {
  private start?: number;
  private frames = 0;
  private slow = 0;

  reset() {
    this.start = undefined;
    this.frames = this.slow = 0;
  }

  sample(now: number, economy: boolean) {
    this.start ??= now + 3000;
    if (now < this.start) return;
    this.frames++;
    const elapsed = now - this.start;
    if (elapsed < 3000) return;
    this.slow = this.frames * 1000 / elapsed < (economy ? 18 : 22) ? this.slow + 1 : 0;
    this.start = now;
    this.frames = 0;
    if (this.slow < 2) return;
    this.reset();
    return economy ? 'suggest' : 'economy';
  }
}
