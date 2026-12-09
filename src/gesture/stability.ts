import { GESTURE_CONFIG as C } from './config';
import type { HandFeatures } from './features';
import type { Pose } from './types';

function nearLayoutPose(hand: HandFeatures, pose: 'OPEN' | 'FIST') {
  const g = C.geometry, margin = C.poseStability;
  if (pose === 'FIST') return !hand.pinchEligible && hand.geometry.fingers.every(({ pip, dip, radius }) =>
    Math.min(pip, dip) < C.curledAngle + margin.angleMargin && radius < g.curledRadius + margin.radiusMargin);
  return hand.pinchRatio > g.openMinPinchRatio && hand.geometry.thumbAngle > g.thumbAngle - margin.angleMargin
    && hand.geometry.thumbSpread > g.thumbSpread - margin.radiusMargin
    && hand.geometry.fingers.every(({ pip, dip, radius }, i) => Math.max(pip, dip) > C.extendedAngle - margin.angleMargin
      && Math.min(pip, dip) > g.extendedMinAngle - margin.angleMargin
      && pip + dip > g.extendedAngleSum - margin.angleSumMargin
      && radius > (i === 3 ? g.pinkyExtendedRadius : g.extendedRadius) - margin.radiusMargin);
}

/** Only strong samples add evidence. A small, bounded boundary wobble pauses it. */
export class LayoutEvidence {
  private pose: 'OPEN' | 'FIST' | null = null;
  private evidenceMs = 0;
  private uncertainMs = 0;
  private lastAt = -Infinity;
  private strong = false;

  reset() {
    this.pose = null; this.evidenceMs = 0; this.uncertainMs = 0; this.lastAt = -Infinity; this.strong = false;
  }

  observe(hand: HandFeatures, at: number) {
    const delta = at - this.lastAt;
    if (!(delta > 0 && delta <= C.continuityMs)) this.reset();
    if (hand.pose === 'OPEN' || hand.pose === 'FIST') {
      if (hand.pose !== this.pose) this.reset();
      else if (this.strong) this.evidenceMs += delta;
      else {
        this.uncertainMs += delta;
        if (this.uncertainMs > C.poseStability.maxUncertainMs) this.reset();
      }
      this.pose = hand.pose; this.strong = true; this.lastAt = at;
    } else if (hand.pose === 'UNKNOWN' && this.pose && nearLayoutPose(hand, this.pose)
      && this.uncertainMs + delta <= C.poseStability.maxUncertainMs) {
      this.uncertainMs += delta; this.strong = false; this.lastAt = at;
    } else this.reset();
  }

  duration(pose: Pose) { return this.strong && this.pose === pose ? this.evidenceMs : 0; }

  getDiagnostics() { return { pose: this.pose, evidenceMs: this.evidenceMs, uncertainMs: this.uncertainMs }; }
}
