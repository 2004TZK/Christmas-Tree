import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { GESTURE_CONFIG as C } from '../src/gesture/config';
import { extractFeatures, smooth } from '../src/gesture/features';
import { AdaptivePointFilter } from '../src/gesture/filters';
import { LayoutEvidence } from '../src/gesture/stability';
import type { Pose } from '../src/gesture/types';
import { handSample, layoutBoundarySample } from '../tests/helpers/gesture-samples';

const intervalMs = 50;
// Retain the .7 cursor settings only for reproducing that historical comparison.
const legacyCursorFilter = { minCutoffHz: 1.5, maxCutoffHz: 12, beta: 12, derivativeCutoffHz: 1 };

function layoutTrace(pose: 'OPEN' | 'FIST', acquisition: boolean, boundary: boolean) {
  const evidence = new LayoutEvidence();
  let previous: Pose = 'UNKNOWN', since = 0;
  let baselineMs: number | null = null, currentMs: number | null = null;
  const required = pose === 'OPEN' ? C.openMs : C.fistMs;
  for (let at = 0; at <= 1200; at += intervalMs) {
    const sample = boundary && at === 150 ? layoutBoundarySample(pose) : handSample(pose);
    const hand = extractFeatures(sample, 640, 480)!;
    evidence.observe(hand, at);
    if (acquisition && at < C.acquireMs) { previous = 'UNKNOWN'; continue; }
    if (hand.pose !== previous) { previous = hand.pose; since = at; }
    if (baselineMs === null && hand.pose === pose && at - since >= required) baselineMs = at;
    if (currentMs === null && hand.pose === pose && evidence.duration(pose) >= required) currentMs = at;
  }
  return { pose, baselineMs, currentMs };
}

function filterTrace(kind: 'cursor' | 'palm', baselineTauMs: number) {
  const filter = new AdaptivePointFilter(kind === 'cursor' ? legacyCursorFilter : C.motionFilter.palm);
  let baseline = 0.5, current = 0.5, at = 0;
  let baselineSquares = 0, currentSquares = 0;
  filter.update({ x: 0.5, y: 0.5 }, at);
  for (let i = 0; i < 120; i++) {
    at += intervalMs;
    const raw = 0.5 + (i % 2 ? -0.002 : 0.002);
    baseline = smooth(baseline, raw, intervalMs, baselineTauMs);
    current = filter.update({ x: raw, y: 0.5 }, at).x;
    if (i >= 20) { baselineSquares += (baseline - 0.5) ** 2; currentSquares += (current - 0.5) ** 2; }
  }
  const baselineRms = Math.sqrt(baselineSquares / 100), currentRms = Math.sqrt(currentSquares / 100);
  let baselineSamplesTo90Percent: number | null = null, currentSamplesTo90Percent: number | null = null;
  let baselineFirstStepError = 0, currentFirstStepError = 0;
  for (let sample = 1; sample <= 20; sample++) {
    at += intervalMs;
    baseline = smooth(baseline, 0.62, intervalMs, baselineTauMs);
    current = filter.update({ x: 0.62, y: 0.5 }, at).x;
    if (sample === 1) { baselineFirstStepError = Math.abs(0.62 - baseline); currentFirstStepError = Math.abs(0.62 - current); }
    if (baselineSamplesTo90Percent === null && Math.abs(0.62 - baseline) <= 0.012) baselineSamplesTo90Percent = sample;
    if (currentSamplesTo90Percent === null && Math.abs(0.62 - current) <= 0.012) currentSamplesTo90Percent = sample;
  }
  return { kind, baselineTauMs, baselineRms, currentRms, rmsReductionPercent: (1 - currentRms / baselineRms) * 100,
    baselineFirstStepError, currentFirstStepError, baselineSamplesTo90Percent, currentSamplesTo90Percent };
}

const record = {
  recordedAt: new Date().toISOString(), parameterVersion: C.version,
  mode: 'deterministic synthetic replay; no camera, model inference or visible-window measurements',
  baseline: 'Version .6 serial acquisition/dwell rules and fixed cursor 50ms / palm 65ms exponential filters',
  intervalMs, initialLayout: (['OPEN', 'FIST'] as const).map((pose) => layoutTrace(pose, true, false)),
  isolatedBoundarySample: (['OPEN', 'FIST'] as const).map((pose) => layoutTrace(pose, false, true)),
  motionFilters: [filterTrace('cursor', 50), filterTrace('palm', 65)],
  limitation: 'These traces isolate decision timing and filtering. They do not measure real-camera accuracy, cross-person success, model inference speed or visible feedback latency.',
};
const output = process.argv[2];
if (output) { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(record, null, 2) + '\n'); }
console.log(JSON.stringify(record, null, 2));
