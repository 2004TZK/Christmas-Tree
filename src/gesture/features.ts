import { GESTURE_CONFIG as C } from './config';
import type { HandSample, Landmark, Point, Pose } from './types';

export interface FingerGeometry { pip: number; dip: number; radius: number }

export interface HandFeatures {
  palm: Point;
  tip: Point;
  scale: number;
  handedness: string;
  pinchRatio: number;
  pinchEligible: boolean;
  pose: Pose;
  extended: boolean[];
  curled: boolean[];
  geometry: { fingers: FingerGeometry[]; thumbAngle: number; thumbSpread: number; thumbOpen: boolean };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const valid = (p: Landmark) => p && [p.x, p.y, p.z].every(Number.isFinite);

export function jointAngle(a: Landmark, b: Landmark, c: Landmark): number {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z];
  const v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const size = Math.hypot(...u) * Math.hypot(...v);
  if (size < 1e-10) return 0;
  return Math.acos(Math.max(-1, Math.min(1, u.reduce((sum, value, i) => sum + value * v[i], 0) / size))) * 180 / Math.PI;
}

export function classifyPose(fingers: FingerGeometry[], thumbOpen: boolean, pinchRatio: number, pinchEligible: boolean) {
  const g = C.geometry;
  // Natural extension need not straighten both joints to 155 degrees. Require
  // one clearly straight joint, a bounded bend at the other, and enough total
  // extension and reach. The shorter little finger has its own reach bound.
  const extended = fingers.map(({ pip, dip, radius }, i) => Math.max(pip, dip) > C.extendedAngle
    && Math.min(pip, dip) > g.extendedMinAngle && pip + dip > g.extendedAngleSum
    && radius > (i === 3 ? g.pinkyExtendedRadius : g.extendedRadius));
  const curled = fingers.map(({ pip, dip, radius }) => (pip < C.curledAngle || dip < C.curledAngle) && radius < g.curledRadius);
  // Pointing uses relaxed folded fingers, independently of the tighter fist rule.
  // Reach relative to the index prevents a partially open palm from becoming a pointer.
  const folded = fingers.map(({ pip, dip, radius }, i) => !extended[i] && (curled[i]
    || (Math.min(pip, dip) < g.pointFoldedAngle && radius < g.pointFoldedRadius
      && radius < fingers[0].radius * g.pointReachRatio)));
  const index = fingers[0];
  const readableIndex = index && Math.min(index.pip, index.dip) >= g.pointIndexMinAngle
    && index.pip + index.dip >= g.pointIndexAngleSum && index.radius >= g.pointIndexRadius;
  // Thumb-index spacing distinguishes a C-shaped aim from a spread palm. Do
  // not switch back to OPEN when a small joint variation straightens the index.
  // A pinch still requires a confirmed candidate before it can open a photo.
  const pinchAim = readableIndex && pinchEligible && pinchRatio <= g.aimMaxPinchRatio
    && extended.slice(1).filter(Boolean).length >= 2;
  let pose: Pose = 'UNKNOWN';
  if (pinchEligible && pinchRatio <= C.pinchEnter) pose = 'PINCH';
  else if (pinchAim && pinchRatio >= C.pinchExit) pose = 'POINT';
  else if (extended.length === 4 && extended.every(Boolean) && thumbOpen && pinchRatio >= C.pinchExit) pose = 'OPEN';
  else if (curled.length === 4 && curled.every(Boolean) && !pinchEligible) pose = 'FIST';
  else if ((extended[0] || readableIndex) && folded.slice(1).length === 3 && folded.slice(1).every(Boolean)
    && pinchRatio >= C.pinchExit) pose = 'POINT';
  return { pose, extended, curled };
}

export function extractFeatures(hand: HandSample, width: number, height: number): HandFeatures | null {
  const points = hand.landmarks;
  const g = C.geometry;
  if (!(width > 0 && height > 0) || points.length !== 21 || !points.every(valid)
    || points.some((p) => p.x < g.minCoordinate || p.x > g.maxCoordinate || p.y < g.minCoordinate || p.y > g.maxCoordinate)) return null;
  // Euclidean geometry uses equal-scale pixels, including in the 2D fallback.
  const q = points.map((p) => ({ x: p.x * width, y: p.y * height, z: 0 }));
  const scale = (distance(q[0], q[9]) + distance(q[5], q[17])) / 2;
  if (scale < C.minPalmPixels || scale > Math.min(width, height) * g.maxPalmFraction) return null;
  const palmIndices = [0, 5, 9, 13, 17];
  if (palmIndices.some((i) => points[i].x < g.palmMargin || points[i].x > 1 - g.palmMargin
    || points[i].y < g.palmMargin || points[i].y > 1 - g.palmMargin)) return null;
  for (const base of [1, 5, 9, 13, 17]) {
    for (let i = base; i < base + 3; i++) {
      const length = distance(q[i], q[i + 1]) / scale;
      if (length < g.minSegmentRatio || length > g.maxSegmentRatio) return null;
    }
  }
  const palmPixels = palmIndices.reduce((sum, i) => ({ x: sum.x + q[i].x / 5, y: sum.y + q[i].y / 5 }), { x: 0, y: 0 });
  const world = hand.worldLandmarks;
  const angles = world?.length === 21 && world.every(valid)
    && Math.hypot(world[0].x - world[9].x, world[0].y - world[9].y, world[0].z - world[9].z) > 1e-5 ? world : q;
  const fingers: HandFeatures['geometry']['fingers'] = [];
  for (const base of [5, 9, 13, 17]) {
    const pip = jointAngle(angles[base], angles[base + 1], angles[base + 2]);
    const dip = jointAngle(angles[base + 1], angles[base + 2], angles[base + 3]);
    const radius = distance(q[base + 3], palmPixels) / scale;
    fingers.push({ pip, dip, radius });
  }
  const pinchRatio = distance(q[4], q[8]) / scale;
  const pinchEligible = distance(q[8], palmPixels) / scale > g.pinchTipRadius
    && distance(q[5], q[8]) / scale > g.pinchTipReach
    && jointAngle(angles[5], angles[6], angles[7]) > g.pinchIndexAngle;
  const thumbSpread = distance(q[4], q[5]) / scale;
  const thumbAngle = jointAngle(angles[1], angles[2], angles[3]);
  const thumbOpen = thumbSpread > g.thumbSpread && thumbAngle > g.thumbAngle;
  const { pose, extended, curled } = classifyPose(fingers, thumbOpen, pinchRatio, pinchEligible);
  return { palm: { x: palmPixels.x / width, y: palmPixels.y / height }, tip: { x: points[8].x, y: points[8].y },
    scale: scale / Math.max(width, height), handedness: hand.handedness, pinchRatio, pinchEligible, pose, extended, curled,
    geometry: { fingers, thumbAngle, thumbSpread, thumbOpen } };
}

export function smooth(previous: number, value: number, deltaMs: number, tau: number) {
  return previous + (value - previous) * (1 - Math.exp(-Math.max(0, deltaMs) / tau));
}

export function mirrorToArea(point: Point) {
  const a = C.activeArea;
  const x = (1 - point.x - a.left) / (a.right - a.left);
  const y = (point.y - a.top) / (a.bottom - a.top);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
