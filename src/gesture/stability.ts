import { GESTURE_CONFIG as C } from './config';
import type { HandFeatures } from './features';
import type { Pose } from './types';

// Extra clearance is required to speed up a layout. The outer margin can
// only pause existing evidence, never start or confirm a gesture.
function matchesLayout(hand: HandFeatures, pose: 'OPEN' | 'FIST', mode: 'clear' | 'near') {
  const g = C.geometry, m = C.poseStability;
  const sign = mode === 'clear' ? 1 : -1;
  const angle = sign * m.angleMargin, reach = sign * m.radiusMargin;
  if (pose === 'FIST') return !hand.pinchEligible && hand.geometry.fingers.every(({ pip, dip, radius }) =>
    Math.min(pip, dip) < C.curledAngle - angle && radius < g.curledRadius - reach);
  return hand.pinchRatio > g.openMinPinchRatio + Math.max(0, reach)
    && hand.geometry.thumbAngle > g.thumbAngle + angle && hand.geometry.thumbSpread > g.thumbSpread + reach
    && hand.geometry.fingers.every(({ pip, dip, radius }, i) => Math.max(pip, dip) > C.extendedAngle + angle
      && Math.min(pip, dip) > g.extendedMinAngle + angle && pip + dip > g.extendedAngleSum + sign * m.angleSumMargin
      && radius > (i === 3 ? g.pinkyExtendedRadius : g.extendedRadius) + reach);
}

function nearPose(hand: HandFeatures, pose: Exclude<Pose, 'UNKNOWN'>) {
  if (pose === 'PINCH') return hand.pinchEligible && hand.pinchRatio <= C.pinchEnter + C.pinchFilteredTolerance;
  return matchesLayout(hand, pose, 'near');
}

/** Only strong samples add evidence. A small, bounded boundary wobble pauses it. */
export class PoseEvidence {
  private pose: Exclude<Pose, 'UNKNOWN'> | null = null;
  private evidenceMs = 0;
  private uncertainMs = 0;
  private lastAt = -Infinity;
  private strong = false;

  private clearSamples = 0;
  private clearSince = 0;

  reset() {
    this.clearSamples = 0;
    this.pose = null; this.evidenceMs = 0; this.uncertainMs = 0; this.lastAt = -Infinity; this.strong = false;
  }

  observe(hand: HandFeatures, at: number, allowFastLayout = false) {
    const delta = at - this.lastAt;
    if (!(delta > 0 && delta <= C.continuityMs)) this.reset();
    if (hand.pose !== 'UNKNOWN') {
      if (hand.pose !== this.pose) this.reset();
      else if (this.strong) this.evidenceMs += delta;
      else {
        this.uncertainMs += delta;
        if (this.uncertainMs > C.poseStability.maxUncertainMs) this.reset();
      }
      if (allowFastLayout && hand.pose !== 'PINCH' && matchesLayout(hand, hand.pose, 'clear')) {
        if (!this.clearSamples) this.clearSince = at;
        this.clearSamples++;
      } else this.clearSamples = 0;
      this.pose = hand.pose; this.strong = true; this.lastAt = at;
    } else if (this.pose && nearPose(hand, this.pose)
      && this.uncertainMs + delta <= C.poseStability.maxUncertainMs) {
      this.uncertainMs += delta; this.clearSamples = 0; this.strong = false; this.lastAt = at;
    } else this.reset();
  }

  duration(pose: Pose) { return this.strong && this.pose === pose ? this.evidenceMs : 0; }

  layoutReady(pose: 'OPEN' | 'FIST') {
    if (!this.strong || this.pose !== pose) return false;
    const fast = C.fastLayout;
    return this.evidenceMs >= (pose === 'OPEN' ? C.openMs : C.fistMs)
      || (this.clearSamples >= fast.minSamples && this.lastAt - this.clearSince >= (pose === 'OPEN' ? fast.openMs : fast.fistMs));
  }

  getDiagnostics() { return { pose: this.pose, evidenceMs: this.evidenceMs, uncertainMs: this.uncertainMs }; }
}
