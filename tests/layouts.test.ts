import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG } from '../src/config';
import { createAnchors, createPhotoAnchors, layoutProgress, seededRandom } from '../src/scene/layouts';

test('layout seeds preserve identity, cone and ellipsoid bounds over 10,000 anchors', () => {
  const anchors = createAnchors(10000, 123, 'probe');
  assert.deepEqual(anchors, createAnchors(10000, 123, 'probe'));
  assert.equal(new Set(anchors.map((anchor) => anchor.id)).size, anchors.length);
  assert.notDeepEqual(anchors.slice(0, 2), createAnchors(2, 124, 'probe'));
  for (const { tree, scatter } of anchors) {
    const height = (tree.y - CONFIG.tree.bottom) / CONFIG.tree.height;
    assert.ok(height >= 0 && height <= 1);
    assert.ok(Math.hypot(tree.x, tree.z) <= CONFIG.tree.radius * (1 - height) + 1e-10);
    assert.ok((scatter.x / CONFIG.scatter.width) ** 2 + (scatter.y / CONFIG.scatter.height) ** 2 +
      (scatter.z / CONFIG.scatter.depth) ** 2 <= 1 + 1e-10);
  }
});

test('staggered layout endpoints and monotonic progress hold for many phases', () => {
  for (let phase = -20; phase <= 20; phase += 0.13) {
    assert.equal(layoutProgress(0, phase), 0);
    assert.equal(layoutProgress(1, phase), 1);
    let previous = 0;
    for (let step = 0; step <= 100; step++) {
      const current = layoutProgress(step / 100, phase);
      assert.ok(current >= previous && current <= 1);
      previous = current;
    }
  }
});

test('empty, singleton, and full photo albums have stable finite anchors', () => {
  for (const count of [0, 1, 12, 24]) {
    const ids = Array.from({ length: count }, (_, i) => `photo-${i}`);
    const anchors = createPhotoAnchors(ids);
    assert.deepEqual(anchors.map((anchor) => anchor.id), ids);
    assert.deepEqual(anchors, createPhotoAnchors(ids));
    for (const anchor of anchors) {
      assert.ok([...anchor.tree, ...anchor.scatter, ...anchor.treeRotation, ...anchor.scatterRotation].every(Number.isFinite));
      assert.ok(Math.abs(anchor.treeRotation.length() - 1) < 1e-10);
    }
  }
  assert.deepEqual(Array.from({ length: 20 }, seededRandom(1)), Array.from({ length: 20 }, seededRandom(1)));
});
