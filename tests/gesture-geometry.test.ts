import assert from 'node:assert/strict';
import test from 'node:test';
import { extractFeatures } from '../src/gesture/features';
import type { HandSample } from '../src/gesture/types';
import { depthSeparatedSample, handSample, rotatedHandSample } from './helpers/gesture-samples';

test('rigid rotation preserves active poses and keeps former pointing inert across profiles and handedness', () => {
  for (const pose of ['OPEN', 'FIST', 'PINCH', 'POINT'] as const) {
    for (const yaw of [-60, -30, 0, 30, 60]) {
      for (const pitch of [-45, 0, 45]) {
        for (const roll of [-90, 0, 90]) {
          for (const [width, height] of [[640, 480], [480, 360], [960, 540]]) {
            for (const mirrored of [false, true]) {
              for (const withWorld of [false, true]) {
                const hand = rotatedHandSample(pose, yaw, pitch, roll);
                if (mirrored) {
                  hand.handedness = 'Left';
                  hand.landmarks.forEach((point) => { point.x = 1 - point.x; });
                }
                const scale = Math.min(width / 640, height / 480);
                hand.landmarks = hand.landmarks.map((point) => ({
                  x: 0.5 + (point.x - 0.5) * 640 * scale / width,
                  y: 0.5 + (point.y - 0.5) * 480 * scale / height,
                  z: point.z * 640 * scale / width,
                }));
                if (withWorld) hand.worldLandmarks = hand.landmarks.map((point) => ({
                  x: (point.x - 0.5) * width / 1000,
                  y: (point.y - 0.5) * height / 1000, z: point.z * width / 1000,
                }));
                const features = extractFeatures(hand, width, height);
                assert.equal(features?.pose, pose === 'POINT' ? 'UNKNOWN' : pose,
                  `${pose} yaw=${yaw} pitch=${pitch} roll=${roll} ${width}x${height} mirror=${mirrored} world=${withWorld}`);
                assert.equal(features.geometry.angleSource, withWorld ? 'world' : 'image');
              }
            }
          }
        }
      }
    }
  }
});

test('thumb and index overlapping in the image do not count as touching when separated in depth', () => {
  const features = extractFeatures(depthSeparatedSample(), 640, 480)!;
  assert.ok(features);
  assert.notEqual(features.pose, 'PINCH');
  assert.ok(features.pinchRatio > 0.6);
});

test('degenerate or corrupt world bones fall back to the valid image skeleton', () => {
  for (const corrupt of [
    (hand: HandSample) => { hand.worldLandmarks![6] = { ...hand.worldLandmarks![5] }; },
    (hand: HandSample) => { hand.worldLandmarks![8].z = 1000; },
    (hand: HandSample) => { hand.worldLandmarks![7].x = NaN; },
  ]) {
    const hand = handSample('OPEN');
    hand.worldLandmarks = hand.landmarks.map((point) => ({ ...point }));
    corrupt(hand);
    const features = extractFeatures(hand, 640, 480)!;
    assert.equal(features.pose, 'OPEN');
    assert.equal(features.geometry.angleSource, 'image');
  }
});

test('unusable image depth and non-finite image sizes cannot produce gesture evidence', () => {
  for (const depth of [10, -10, NaN, Infinity]) {
    const hand = handSample('OPEN'); hand.landmarks[8].z = depth;
    assert.equal(extractFeatures(hand, 640, 480), null);
  }
  for (const [width, height] of [[Infinity, Infinity], [640, NaN], [0, 480], [640, -480]]) {
    assert.equal(extractFeatures(handSample('OPEN'), width, height), null);
  }
  const tinyProjection = rotatedHandSample('OPEN', 60, 45);
  tinyProjection.landmarks.forEach((point) => {
    point.x = 0.5 + (point.x - 0.5) * 0.02;
    point.y = 0.5 + (point.y - 0.5) * 0.02;
  });
  assert.equal(extractFeatures(tinyProjection, 640, 480), null,
    'estimated depth cannot make a tiny projected hand readable');
});
