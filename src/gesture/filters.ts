import { GESTURE_CONFIG as C } from './config';
import { smooth } from './features';
import type { Point } from './types';

interface MotionFilterOptions {
  minCutoffHz: number;
  maxCutoffHz: number;
  beta: number;
  derivativeCutoffHz: number;
}

/** One Euro filtering: quiet at rest, less lag during deliberate movement. */
export class AdaptivePointFilter {
  private value: Point | null = null;
  private raw: Point | null = null;
  private velocity: Point = { x: 0, y: 0 };
  private lastAt = -Infinity;

  constructor(private readonly options: MotionFilterOptions) {}

  reset() { this.value = null; this.raw = null; this.velocity = { x: 0, y: 0 }; this.lastAt = -Infinity; }

  update(point: Point, at: number): Point {
    const delta = at - this.lastAt;
    if (!this.value || !this.raw || delta <= 0 || delta > C.continuityMs) {
      this.reset(); this.lastAt = at; this.raw = { ...point }; this.value = { ...point };
      return { ...point };
    }
    const derivativeTau = 1000 / (2 * Math.PI * this.options.derivativeCutoffHz);
    this.velocity = {
      x: smooth(this.velocity.x, (point.x - this.raw.x) * 1000 / delta, delta, derivativeTau),
      y: smooth(this.velocity.y, (point.y - this.raw.y) * 1000 / delta, delta, derivativeTau),
    };
    const cutoff = Math.min(this.options.maxCutoffHz,
      this.options.minCutoffHz + this.options.beta * Math.hypot(this.velocity.x, this.velocity.y));
    const tau = 1000 / (2 * Math.PI * cutoff);
    this.value = { x: smooth(this.value.x, point.x, delta, tau), y: smooth(this.value.y, point.y, delta, tau) };
    this.raw = { ...point }; this.lastAt = at;
    return { ...this.value };
  }
}
