import { GESTURE_CONFIG as C } from './config';
import type { HandSample, Landmark, Point, Pose } from './types';

export interface FingerGeometry { pip: number; dip: number; radius: number }

export interface HandFeatures {
  palm: Point;
  scale: number;
  handedness: string;
  pinchRatio: number;
  pinchEligible: boolean;
  pose: Pose;
  extended: boolean[];
  curled: boolean[];
  geometry: { fingers: FingerGeometry[]; thumbAngle: number; thumbSpread: number; thumbOpen: boolean;
    angleSource: 'world' | 'image'; projectedPinchRatio: number };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const distance3D = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const valid = (p: Landmark) => p && [p.x, p.y, p.z].every(Number.isFinite);
const palmIndices = [0, 5, 9, 13, 17];
const fingerBases = [1, 5, 9, 13, 17];

function palmScale(points: Landmark[], measure: typeof distance3D) {
  return (measure(points[0], points[9]) + measure(points[5], points[17])) / 2;
}

function validBones(points: Landmark[], scale: number) {
  if (!(scale > 1e-5 && Number.isFinite(scale))) return false;
  for (const base of fingerBases) {
    for (let i = base; i < base + 3; i++) {
      const ratio = distance3D(points[i], points[i + 1]) / scale;
      if (ratio < C.geometry.minSegmentRatio || ratio > C.geometry.maxSegmentRatio) return false;
    }
  }
  return true;
}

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
  let pose: Pose = 'UNKNOWN';
  if (pinchEligible && pinchRatio <= C.pinchEnter) pose = 'PINCH';
  // A loose thumb-index C shape is intentionally not an action. It is close
  // enough to a pinch to be ambiguous, so require a clearly separated pair
  // before accepting an open hand.
  else if (extended.length === 4 && extended.every(Boolean) && thumbOpen && pinchRatio >= C.pinchExit
    && (!pinchEligible || pinchRatio > g.openMinPinchRatio)) pose = 'OPEN';
  else if (curled.length === 4 && curled.every(Boolean) && !pinchEligible) pose = 'FIST';
  return { pose, extended, curled };
}

export function extractFeatures(hand: HandSample, width: number, height: number): HandFeatures | null {
  const points = hand.landmarks;
  const g = C.geometry;
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) || points.length !== 21 || !points.every(valid)
    || points.some((p) => p.x < g.minCoordinate || p.x > g.maxCoordinate || p.y < g.minCoordinate || p.y > g.maxCoordinate)) return null;
  // MediaPipe z is relative depth in x's units. Use width for both x and z,
  // height for y; flattening depth changes poses under rigid hand rotation and
  // makes separated tips look like a pinch when their projections overlap.
  const q = points.map((p) => ({ x: p.x * width, y: p.y * height, z: p.z * width }));
  const projectedScale = palmScale(q, distance), scale = palmScale(q, distance3D);
  // Image size still guards against tiny/edge-on detections. Estimated depth
  // must never make an unreadable projected hand pass the visibility check.
  if (projectedScale < C.minPalmPixels || scale > Math.min(width, height) * g.maxPalmFraction || !validBones(q, scale)) return null;
  if (palmIndices.some((i) => points[i].x < g.palmMargin || points[i].x > 1 - g.palmMargin
    || points[i].y < g.palmMargin || points[i].y > 1 - g.palmMargin)) return null;
  const palmPixels = palmIndices.reduce((sum, i) => ({ x: sum.x + q[i].x / 5, y: sum.y + q[i].y / 5,
    z: sum.z + q[i].z / 5 }), { x: 0, y: 0, z: 0 });
  const world = hand.worldLandmarks;
  // Finite world coordinates alone are insufficient: a collapsed or stretched
  // bone must not override a readable image skeleton with bogus joint angles.
  const useWorld = world?.length === 21 && world.every(valid) && validBones(world, palmScale(world, distance3D));
  const angles = useWorld ? world : q;
  const fingers: HandFeatures['geometry']['fingers'] = [];
  for (const base of [5, 9, 13, 17]) {
    const pip = jointAngle(angles[base], angles[base + 1], angles[base + 2]);
    const dip = jointAngle(angles[base + 1], angles[base + 2], angles[base + 3]);
    const radius = distance3D(q[base + 3], palmPixels) / scale;
    fingers.push({ pip, dip, radius });
  }
  const pinchRatio = distance3D(q[4], q[8]) / scale;
  const projectedPinchRatio = distance(q[4], q[8]) / projectedScale;
  const pinchEligible = distance3D(q[8], palmPixels) / scale > g.pinchTipRadius
    && distance3D(q[5], q[8]) / scale > g.pinchTipReach
    // A fist can place the thumb and index tips close together. A true pinch
    // still needs a readable index bend and enough fingertip reach.
    && fingers[0].pip >= g.pinchIndexMinAngle && fingers[0].dip >= g.pinchIndexDipAngle
    && fingers[0].radius >= g.pinchIndexTipRadius;
  const thumbSpread = distance3D(q[4], q[5]) / scale;
  const thumbAngle = jointAngle(angles[1], angles[2], angles[3]);
  const thumbOpen = thumbSpread > g.thumbSpread && thumbAngle > g.thumbAngle;
  const { pose, extended, curled } = classifyPose(fingers, thumbOpen, pinchRatio, pinchEligible);
  return { palm: { x: palmPixels.x / width, y: palmPixels.y / height },
    scale: scale / Math.max(width, height), handedness: hand.handedness, pinchRatio, pinchEligible, pose, extended, curled,
    geometry: { fingers, thumbAngle, thumbSpread, thumbOpen, angleSource: useWorld ? 'world' : 'image', projectedPinchRatio } };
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
