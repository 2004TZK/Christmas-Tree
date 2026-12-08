import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GESTURE_CONFIG as C } from '../src/gesture/config';
import { GestureController, associateHand } from '../src/gesture/controller';
import { classifyPose, extractFeatures, jointAngle, mirrorToArea, smooth } from '../src/gesture/features';
import { InputCoordinator } from '../src/interaction/coordinator';
import type { GestureScene } from '../src/interaction/coordinator';
import type { SceneState } from '../src/scene/christmas-scene';
import type { GestureFeedback, GestureFrame, HandSample, Pose } from '../src/gesture/types';
import { handSample, closedFistSample, layoutBoundarySample, naturalOpenSample, naturalPointSample, pinchApproachSample, pinchAimSample } from './helpers/gesture-samples';

function harness() {
  const calls: string[] = [];
  const state: SceneState = { layout: 'TREE', autoRotate: false, transitioning: false, photoCount: 2,
    photoMode: 'BROWSE', selectedId: null, focusId: null, photoAnimating: false, focusedTitle: '',
    focusedIndex: 0, panelVisible: true, quality: 'STANDARD' };
  let target: string | null = 'a', paused = false;
  const scene: GestureScene = {
    state, get canBrowse() { return !state.focusId; },
    getPhoto: (id) => ['a', 'b'].includes(id) ? { id } : undefined,
    hoverAt: () => { state.selectedId = target; }, pickPhoto: () => target,
    clearPointer: () => { state.selectedId = null; },
    focusPhoto: (id) => { calls.push(`focus:${id}`); state.focusId = id; state.photoMode = 'FOCUS'; state.photoAnimating = true; },
    returnPhoto: () => { calls.push('return'); state.photoMode = 'RETURNING'; state.photoAnimating = true; },
    setLayout: (layout) => { calls.push(layout); state.layout = layout; state.transitioning = true; },
    rotate: (x, y) => calls.push(`rotate:${x.toFixed(3)},${y.toFixed(3)}`),
    setRotationPaused: (value) => { paused = value; },
  };
  const coordinator = new InputCoordinator(scene);
  let feedback: GestureFeedback | undefined;
  const controller = new GestureController(coordinator, { map: (point) => point, feedback: (value) => { feedback = value; } });
  coordinator.setActive(true); controller.reset(1);
  let time = 0, frameId = 0;
  const frame = (hands: HandSample[], delta = 50, overrides: Partial<GestureFrame> = {}, deliveryMs = 0) => {
    time += delta;
    const sample = { session: 1, frame: ++frameId, sampledAt: time, width: 640, height: 480,
      hands, inferenceMs: 10, workerReceivedAt: time, workerSentAt: time + 10, ...overrides };
    controller.process(sample, time + deliveryMs); return sample;
  };
  const send = (pose: Pose, duration = 500, offsetX = 0) => {
    for (let i = 0; i < duration; i += 50) frame([handSample(pose, 'Right', offsetX)]);
  };
  const finishReturn = () => { state.focusId = null; state.photoMode = 'BROWSE'; state.photoAnimating = false; };
  return { calls, scene, coordinator, controller, state, frame, send, finishReturn,
    get time() { return time; }, get paused() { return paused; }, get feedback() { return feedback; },
    target: (value: string | null) => { target = value; } };
}

test('geometry recognizes synthetic poses on both hands; mirror and aspect scaling are applied once', () => {
  for (const side of ['Left', 'Right']) {
    for (const pose of ['OPEN', 'POINT', 'FIST', 'PINCH'] as const) {
      const hand = handSample(pose, side);
      if (side === 'Left') hand.landmarks.forEach((p) => { p.x = 1 - p.x; });
      assert.equal(extractFeatures(hand, 640, 480)?.pose, pose, `${side} ${pose}`);
    }
  }
  const sample = handSample('POINT');
  const landscape = extractFeatures(sample, 640, 480)!;
  const remapped = { ...sample, landmarks: sample.landmarks.map((p) => ({ x: p.x * 640 / 960, y: p.y, z: 0 })) };
  assert.equal(extractFeatures(remapped, 960, 480)!.pinchRatio, landscape.pinchRatio);
  assert.deepEqual(mirrorToArea({ x: 0.1, y: 0.5 }), { x: 1, y: 0.5 });
  assert.equal(mirrorToArea({ x: 0.01, y: 0.5 }), null);
  assert.equal(jointAngle({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }), 180);
  assert.ok(Math.abs(smooth(smooth(0, 1, 30, 50), 1, 70, 50) - smooth(0, 1, 100, 50)) < 1e-12);
});

test('invalid, tiny, out-of-bounds and degenerate hands cannot produce features', () => {
  for (const mutate of [
    (hand: HandSample) => { hand.landmarks[8].x = NaN; },
    (hand: HandSample) => { hand.landmarks[9].y = Infinity; },
    (hand: HandSample) => { hand.landmarks[0].x = -0.1; },
    (hand: HandSample) => { hand.landmarks = hand.landmarks.map(() => ({ x: 0.5, y: 0.5, z: 0 })); },
    (hand: HandSample) => { hand.landmarks.forEach((p) => { p.x = 0.5 + (p.x - 0.5) * 0.02; p.y = 0.5 + (p.y - 0.5) * 0.02; }); },
  ]) { const hand = handSample('OPEN'); mutate(hand); assert.equal(extractFeatures(hand, 640, 480), null); }
});

test('natural joint bends and a shorter little finger recognize open hands without accepting curled, pinching or partial poses', () => {
  // Rounded geometry from a local user diagnostic, with no image or landmarks.
  const fingers = [
    { pip: 173, dip: 134.5, radius: 1.344 }, { pip: 155.5, dip: 165, radius: 1.375 },
    { pip: 160, dip: 169, radius: 1.151 }, { pip: 149.8, dip: 171.5, radius: 0.884 },
  ];
  assert.equal(classifyPose(fingers, true, 1.065, true).pose, 'OPEN');
  assert.equal(classifyPose(fingers, false, 1.065, true).pose, 'UNKNOWN');
  assert.equal(classifyPose(fingers, true, 0.20, true).pose, 'PINCH');
  for (const changed of [
    { pip: 120, dip: 175, radius: 1.3 }, // One straight joint does not rescue a bent finger.
    { pip: 140, dip: 150, radius: 1.3 }, // No clearly straight joint.
    { pip: 150, dip: 170, radius: 0.65 }, // Fingertip has not reached out from the palm.
  ]) {
    const partial = fingers.map((finger, i) => i === 1 ? changed : finger);
    assert.equal(classifyPose(partial, true, 1.065, true).pose, 'UNKNOWN');
  }
  const fist = fingers.map(() => ({ pip: 95, dip: 105, radius: 0.4 }));
  assert.equal(classifyPose(fist, false, 0.2, false).pose, 'FIST');
  assert.equal(classifyPose([fingers[0], ...fist.slice(1)], true, 1.0, true).pose, 'POINT');
});

test('a pointing index accepts naturally folded fingers while open, two-finger and fist poses stay distinct', () => {
  assert.equal(extractFeatures(naturalPointSample(), 640, 480)?.pose, 'POINT');
  const extended = { pip: 173, dip: 140, radius: 1.35 };
  const folded = { pip: 130, dip: 145, radius: 0.65 };
  assert.equal(classifyPose([extended, folded, folded, folded], true, 1, true).pose, 'POINT');
  assert.equal(classifyPose([extended, extended, folded, folded], true, 1, true).pose, 'UNKNOWN');
  assert.equal(classifyPose([extended, { ...folded, radius: 1.4 }, folded, folded], true, 1, true).pose, 'UNKNOWN');
  assert.equal(classifyPose([extended, folded, folded, folded], true, 0.2, true).pose, 'PINCH');
});

test('an open thumb-index aiming shape accepts relaxed remaining fingers without treating a spread palm or fist as pointing', () => {
  // Rounded decision geometry from the .4 diagnostic, without images or landmarks.
  const fingers = [
    { pip: 154.7, dip: 149.1, radius: 1.227 }, { pip: 148.5, dip: 172.5, radius: 1.503 },
    { pip: 157.7, dip: 169.1, radius: 1.414 }, { pip: 157.9, dip: 153.3, radius: 1.258 },
  ];
  assert.equal(classifyPose(fingers, true, 0.96, true).pose, 'POINT');
  assert.equal(classifyPose(fingers, true, 0.75, true).pose, 'POINT');
  assert.equal(classifyPose([{ ...fingers[0], pip: 156 }, ...fingers.slice(1)], true, 0.75, true).pose, 'POINT');
  assert.equal(classifyPose(fingers, true, 0.20, true).pose, 'PINCH');
  assert.equal(classifyPose(fingers, true, 1.8, true).pose, 'UNKNOWN');
  assert.equal(classifyPose(fingers, true, 0.75, false).pose, 'UNKNOWN');
  assert.equal(classifyPose(fingers.map(() => ({ pip: 95, dip: 105, radius: 0.4 })), false, 0.2, false).pose, 'FIST');
});

test('small open-hand joint variation stays open while a clearly bent index remains unknown', () => {
  const fingers = [
    { pip: 164, dip: 135, radius: 1.44 }, { pip: 150, dip: 175, radius: 1.52 },
    { pip: 157, dip: 168, radius: 1.40 }, { pip: 153, dip: 163, radius: 1.29 },
  ];
  assert.equal(classifyPose(fingers, true, 1.84, true).pose, 'OPEN');
  assert.equal(classifyPose([{ ...fingers[0], dip: 130 }, ...fingers.slice(1)], true, 1.84, true).pose, 'UNKNOWN');
});

test('initial acquisition and layout evidence run together without issuing commands before either is ready', () => {
  for (const pose of ['OPEN', 'FIST'] as const) {
    const h = harness(); h.state.layout = pose === 'OPEN' ? 'TREE' : 'SCATTER';
    h.frame([handSample(pose)]);
    const duration = Math.max(C.acquireMs, pose === 'OPEN' ? C.openMs : C.fistMs);
    for (let elapsed = 50; elapsed < duration; elapsed += 50) {
      h.frame([handSample(pose)]); assert.deepEqual(h.calls, []);
    }
    h.frame([handSample(pose)]);
    assert.deepEqual(h.calls, [pose === 'OPEN' ? 'SCATTER' : 'TREE']);
  }
});

test('one near-boundary layout sample pauses confirmation without throwing away the preceding strong evidence', () => {
  for (const pose of ['OPEN', 'FIST'] as const) {
    const h = harness(); h.state.layout = pose === 'OPEN' ? 'TREE' : 'SCATTER'; h.send('POINT', 700);
    const hand = handSample(pose), uncertain = layoutBoundarySample(pose);
    assert.equal(extractFeatures(uncertain, 640, 480)?.pose, 'UNKNOWN');
    h.frame([hand]); h.frame([hand]); h.frame([hand]);
    h.frame([uncertain]);
    assert.deepEqual(h.calls, []); // An ambiguous sample never commits or rotates.
    const required = pose === 'OPEN' ? C.openMs : C.fistMs;
    for (let supported = 100; supported < required; supported += 50) {
      h.frame([hand]); assert.deepEqual(h.calls, []);
    }
    h.frame([hand]);
    assert.deepEqual(h.calls, [pose === 'OPEN' ? 'SCATTER' : 'TREE']);
  }
});

test('frequent ambiguity, clearly different poses and missing samples cannot build layout evidence', () => {
  for (const kind of ['frequent', 'repeated', 'different', 'invalid', 'no-hand', 'gap'] as const) {
    const h = harness(); h.send('POINT', 700); h.send('OPEN', 200);
    if (kind === 'frequent') {
      for (let i = 0; i < 20; i++) h.frame([i % 2 ? layoutBoundarySample('OPEN') : handSample('OPEN')]);
    } else if (kind === 'repeated') {
      h.frame([layoutBoundarySample('OPEN')]); h.send('OPEN', 100);
      h.frame([layoutBoundarySample('OPEN')]); h.send('OPEN', 250);
    } else {
      if (kind === 'different') h.frame([handSample('POINT')]);
      else if (kind === 'invalid') {
        const hand = handSample('OPEN'); hand.landmarks[8].x = NaN; h.frame([hand]);
      }
      else if (kind === 'no-hand') h.frame([]);
      else h.frame([handSample('OPEN')], C.continuityMs + 1);
      h.send('OPEN', 250);
    }
    assert.deepEqual(h.calls, [], kind);
  }
});

test('an isolated boundary wobble retains evidence at the low profile cadence without counting either adjoining interval', () => {
  const h = harness(); h.send('POINT', 700);
  h.frame([handSample('OPEN')], 67); h.frame([handSample('OPEN')], 67); h.frame([handSample('OPEN')], 67);
  h.frame([layoutBoundarySample('OPEN')], 67);
  for (let i = 0; i < 3; i++) { h.frame([handSample('OPEN')], 67); assert.deepEqual(h.calls, []); }
  h.frame([handSample('OPEN')], 67);
  assert.deepEqual(h.calls, ['SCATTER']);
});

test('cursor filtering reduces stationary jitter and follows a deliberate movement within one sample', () => {
  const h = harness(); h.send('POINT', 700);
  const center = mirrorToArea(extractFeatures(handSample('POINT'), 640, 480)!.tip)!.x;
  const errors: number[] = [];
  for (let i = 0; i < 60; i++) {
    h.frame([handSample('POINT', 'Right', i % 2 ? -0.002 : 0.002)]);
    if (i >= 20) errors.push(h.feedback!.cursor!.x - center);
  }
  const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
  assert.ok(rms < 0.00085, `stationary cursor RMS: ${rms}`);
  h.frame([handSample('POINT', 'Right', 0.12)]);
  const target = mirrorToArea(extractFeatures(handSample('POINT', 'Right', 0.12), 640, 480)!.tip)!.x;
  assert.ok(Math.abs(h.feedback!.cursor!.x - target) < 0.015, 'fast movement must not retain the stationary smoothing lag');
  const reentered = handSample('POINT', 'Right', -0.06);
  h.frame([reentered], C.continuityMs + 1);
  const resetTarget = mirrorToArea(extractFeatures(reentered, 640, 480)!.tip)!;
  assert.ok(Math.hypot(h.feedback!.cursor!.x - resetTarget.x, h.feedback!.cursor!.y - resetTarget.y) < 1e-12,
    'a sampling gap must reset filter history instead of pulling the cursor toward its old position');
});

test('C-shaped aiming tolerates index extension jitter and variable sampling through focus, hold and release', () => {
  for (const mirror of [false, true]) {
    const h = harness();
    const sample = (ratio = 0.75, extended = false) => {
      const hand = pinchAimSample(ratio);
      if (extended) hand.worldLandmarks = naturalOpenSample().worldLandmarks;
      if (mirror) { hand.handedness = 'Left'; hand.landmarks.forEach((point) => { point.x = 1 - point.x; }); }
      return hand;
    };
    for (let i = 0; i < 9; i++) h.frame([sample(0.75, Boolean(i % 2))], i % 2 ? 110 : 80);
    assert.equal(h.feedback?.cursor?.progress, 1);
    assert.equal(h.state.selectedId, 'a');
    for (const gap of [90, 110, 80]) h.frame([sample(0.15)], gap);
    assert.deepEqual(h.calls, ['focus:a']);
    for (let i = 0; i < 30; i++) h.frame([sample(0.15)], 100);
    assert.deepEqual(h.calls, ['focus:a']);
    for (let i = 0; i < 3; i++) h.frame([sample()], 80);
    assert.deepEqual(h.calls, ['focus:a', 'return']);
  }
});

test('a confirmed natural point survives the gradual approach to pinch and opens only its original photo', () => {
  for (const interval of [80, 90, 100, 120, 140]) {
    const h = harness();
    for (let i = 0; i < 14; i++) h.frame([naturalPointSample()]);
    assert.equal(h.feedback?.cursor?.progress, 1);
    // At 140ms, two approach samples would already exceed the 250ms
    // candidate window before the locking threshold is reached.
    for (const ratio of interval === 140 ? [0.45] : [0.65, 0.45]) {
      const sample = pinchApproachSample(ratio);
      sample.landmarks.forEach((point) => { point.x -= 0.02; });
      h.frame([sample], interval);
    }
    for (let i = 0; i < 3; i++) h.frame([handSample('PINCH', 'Right', -0.03)], interval);
    assert.deepEqual(h.calls, ['focus:a'], `${interval}ms sample interval`);
    h.send('PINCH', 600); assert.deepEqual(h.calls, ['focus:a']);
  }
});

test('a pinch that starts before candidate expiry gets its full confirmation window', () => {
  const h = harness(); h.send('POINT', 700);
  h.frame([pinchApproachSample(0.45)], 100); // Lock at t=800.
  h.frame([pinchApproachSample(0.45)], 150); // t=950, still in the 250ms approach window.
  h.frame([handSample('PINCH')], 50); // Starts confirmation at t=1000.
  h.frame([handSample('PINCH')], 100); // Confirms at t=1100, after the lock's old expiry.
  assert.deepEqual(h.calls, ['focus:a']);
});

test('a stale approach cannot renew a candidate lock and a lost visible target never focuses', () => {
  const h = harness(); h.send('POINT', 700);
  for (let i = 0; i < 3; i++) h.frame([pinchApproachSample(0.65)], 80);
  h.frame([pinchApproachSample(0.45)], 80);
  h.send('PINCH', 200);
  assert.deepEqual(h.calls, []);
  assert.equal(h.controller.getDiagnostics(h.time).candidateId, null);
  const hidden = harness(); hidden.send('POINT', 700); hidden.target(null);
  hidden.frame([pinchApproachSample(0.65)]); hidden.send('PINCH', 250);
  assert.deepEqual(hidden.calls, []);
  const confirming = harness(); confirming.send('POINT', 700);
  confirming.frame([pinchApproachSample(0.45)], 100);
  confirming.frame([handSample('PINCH')], 100);
  confirming.target(null); confirming.frame([handSample('PINCH')], 120);
  assert.deepEqual(confirming.calls, []);
  const interrupted = harness(); interrupted.send('POINT', 700);
  interrupted.frame([pinchApproachSample(0.45)], 100);
  interrupted.frame([handSample('PINCH')], 100);
  interrupted.frame([handSample('PINCH')], 170); interrupted.send('PINCH', 300);
  assert.deepEqual(interrupted.calls, []);
});

test('point, pinch, hold and quick release operate once on the stable photo and consume release layouts', () => {
  const h = harness();
  h.send('POINT', 650); assert.equal(h.paused, true);
  h.send('PINCH', 250); assert.deepEqual(h.calls, ['focus:a']);
  h.send('PINCH', 3000); assert.deepEqual(h.calls, ['focus:a']);
  h.send('OPEN', 200); assert.deepEqual(h.calls, ['focus:a', 'return']);
  assert.equal(h.state.photoMode, 'RETURNING');
  h.finishReturn(); h.send('OPEN', 1000); assert.deepEqual(h.calls, ['focus:a', 'return']);
  h.send('POINT', 300); h.send('OPEN', 400); assert.equal(h.calls.at(-1), 'SCATTER');
});

test('pinching on entry, pinching empty space and fist proximity do not open a random photo', () => {
  const h = harness(); h.send('PINCH', 1000); assert.deepEqual(h.calls, []);
  h.target(null); h.send('POINT', 650); h.send('PINCH', 300); assert.deepEqual(h.calls, []);
  h.send('FIST', 500); assert.ok(h.calls.every((call) => !call.startsWith('focus')));
});

test('candidate drift locks the old target briefly, then cancels on expiry or invisibility', () => {
  const h = harness(); h.send('POINT', 650); h.target('b'); h.send('PINCH', 250);
  assert.deepEqual(h.calls, []); // The locked ray no longer sees its original photo.
  const empty = harness(); empty.send('POINT', 650); empty.target(null); empty.send('PINCH', 300);
  assert.deepEqual(empty.calls, []);
});

test('a brief pinch drift keeps the original ray while hysteresis absorbs intermediate distances', () => {
  const h = harness();
  h.scene.pickPhoto = (x) => x < 0.61 ? 'a' : 'b';
  h.send('POINT', 650); h.send('PINCH', 250, -0.045);
  assert.deepEqual(h.calls, ['focus:a']);
  const intermediate = handSample('PINCH', 'Right', -0.045);
  const scale = extractFeatures(intermediate, 640, 480)!.scale;
  intermediate.landmarks[4] = { ...intermediate.landmarks[8], x: intermediate.landmarks[8].x + scale * 0.32 };
  for (let i = 0; i < 40; i++) h.frame([intermediate]);
  assert.deepEqual(h.calls, ['focus:a']);
  h.send('POINT', 100, -0.045); // shorter than the release confirmation time
  h.send('PINCH', 250, -0.045); assert.deepEqual(h.calls, ['focus:a']);
  h.send('POINT', 200, -0.045); assert.deepEqual(h.calls, ['focus:a', 'return']);
});

test('manual keyboard selections survive incoming gesture frames throughout the two-second handover', () => {
  const h = harness(); h.send('POINT', 650); h.coordinator.manual(h.time);
  h.state.selectedId = 'b'; h.coordinator.manual(h.time + 1);
  h.send('PINCH', 1000); assert.equal(h.state.selectedId, 'b');
  assert.deepEqual(h.calls, []);
});

test('short gaps preserve owned focus; long loss returns only the matching gesture session', () => {
  const h = harness(); h.send('POINT', 650); h.send('PINCH', 250);
  h.controller.tick(h.time + 250); assert.deepEqual(h.calls, ['focus:a']);
  h.controller.tick(h.time + 801); h.controller.tick(h.time + 1200);
  assert.deepEqual(h.calls, ['focus:a', 'return']);
  const manual = harness(); manual.state.focusId = 'b'; manual.state.photoMode = 'FOCUS';
  manual.send('OPEN', 600); manual.controller.tick(manual.time + 1000);
  assert.deepEqual(manual.calls, []);
});

test('manual adoption and album invalidation revoke old focus ownership and require neutral handover', () => {
  const h = harness(); h.send('POINT', 650); h.send('PINCH', 250);
  h.coordinator.manual(h.time, 'adopt'); h.state.focusId = 'b'; h.state.photoAnimating = false;
  h.send('OPEN', 3000); h.controller.tick(h.time + 1000);
  assert.deepEqual(h.calls, ['focus:a']);
  assert.equal(h.coordinator.allowsGesture(h.time), false);
  h.send('POINT', 300); assert.equal(h.coordinator.allowsGesture(h.time), true);
  h.coordinator.invalidate(true); assert.equal(h.state.focusId, 'b');
  const end = harness(); end.send('POINT', 650); end.send('PINCH', 250);
  end.coordinator.manual(end.time, 'end'); assert.deepEqual(end.calls, ['focus:a', 'return']);
});

test('old sessions, reordered frames and results older than 200ms cannot mutate the scene', () => {
  const h = harness(); h.send('POINT', 650);
  for (const overrides of [{ session: 0 }, { frame: 1 }, { sampledAt: h.time - 300 }]) h.frame([handSample('PINCH')], 50, overrides);
  assert.deepEqual(h.calls, []);
});

test('open and fist set explicit layouts once per entry, and animations discard new commands', () => {
  const h = harness(); h.send('OPEN', 1000);
  assert.deepEqual(h.calls, ['SCATTER']); h.state.transitioning = false;
  h.send('OPEN', 1500); assert.deepEqual(h.calls.filter((call) => call === 'SCATTER'), ['SCATTER']);
  h.send('FIST', 500); assert.equal(h.calls.at(-1), 'TREE');
  h.send('FIST', 1000); assert.equal(h.calls.filter((call) => call === 'TREE').length, 1);
  h.send('OPEN', 700); h.state.transitioning = false; h.send('OPEN', 500);
  assert.equal(h.calls.filter((call) => call === 'SCATTER').length, 1);
});

test('twenty open/fist round trips still work after withdrawing and reacquiring the hand', () => {
  const h = harness();
  for (let round = 0; round < 20; round++) {
    h.send('OPEN', 900); h.state.transitioning = false;
    h.send('OPEN', 500);
    for (let i = 0; i < 12; i++) h.frame([closedFistSample()]);
    h.state.transitioning = false;
    for (let i = 0; i < 12; i++) h.frame([]);
  }
  assert.deepEqual(h.calls.filter((call) => call === 'SCATTER' || call === 'TREE'),
    Array.from({ length: 20 }, () => ['SCATTER', 'TREE']).flat());
});

test('a reacquired closed fist can restore the tree layout without arming a new pinch', () => {
  const h = harness(); h.send('OPEN', 1000); h.state.transitioning = false;
  for (let i = 0; i < 12; i++) h.frame([]);
  const fist = closedFistSample();
  assert.equal(extractFeatures(fist, 640, 480)?.pose, 'FIST');
  assert.ok(extractFeatures(fist, 640, 480)!.pinchRatio < C.pinchEnter);
  for (let i = 0; i < 16; i++) h.frame([fist]);
  assert.deepEqual(h.calls, ['SCATTER', 'TREE']);
  assert.equal(h.controller.getDiagnostics(h.time).releaseObserved, false);
});

test('photo release consumes its held pose but a fresh opposite pose can perform the next layout', () => {
  for (const released of ['OPEN', 'FIST'] as const) {
    const h = harness(); h.state.layout = released === 'OPEN' ? 'SCATTER' : 'TREE';
    h.send('POINT', 700); h.send('PINCH', 250); h.send(released, 200);
    h.finishReturn(); h.send(released, 1000);
    assert.deepEqual(h.calls, ['focus:a', 'return']);
    h.send(released === 'OPEN' ? 'FIST' : 'OPEN', 600);
    assert.deepEqual(h.calls, ['focus:a', 'return', released === 'OPEN' ? 'TREE' : 'SCATTER']);
  }
});

test('confirmed no-hand results end a release pose while invalid or interrupted results cannot', () => {
  for (const kind of ['invalid', 'stale-absence', 'interrupted-absence', 'confirmed-absence'] as const) {
    const h = harness(); h.send('POINT', 700); h.send('PINCH', 250); h.send('OPEN', 200);
    h.finishReturn(); h.send('OPEN', 600);
    if (kind === 'invalid') {
      const invalid = handSample('OPEN'); invalid.landmarks = [];
      for (let i = 0; i < 12; i++) h.frame([invalid]);
    } else if (kind === 'stale-absence') {
      for (let i = 0; i < 12; i++) h.frame([], 50, {}, C.maxResultAgeMs + 1);
    } else if (kind === 'interrupted-absence') {
      h.frame([]); h.frame([], 170); h.frame([]);
    } else for (let i = 0; i < 12; i++) h.frame([]);
    h.send('OPEN', 900);
    assert.deepEqual(h.calls, kind === 'confirmed-absence' ? ['focus:a', 'return', 'SCATTER'] : ['focus:a', 'return'], kind);
  }
});

test('an opposite release pose started during the return animation is consumed until a fresh entry', () => {
  const h = harness(); h.state.layout = 'SCATTER';
  h.send('POINT', 700); h.send('PINCH', 250); h.send('OPEN', 200);
  h.send('FIST', 1000); h.finishReturn(); h.send('FIST', 1000);
  assert.deepEqual(h.calls, ['focus:a', 'return']);
  h.send('OPEN', 500); h.send('FIST', 500);
  assert.deepEqual(h.calls, ['focus:a', 'return', 'TREE']);
});

test('a stopped result stream returns its photo and accepts a fresh fist without reopening a held pinch', () => {
  const h = harness(); h.state.layout = 'SCATTER';
  h.send('POINT', 700); h.send('PINCH', 250);
  h.controller.tick(h.time + 1000); h.finishReturn();
  h.frame([handSample('PINCH')], 1000); h.send('PINCH', 800);
  assert.deepEqual(h.calls, ['focus:a', 'return']);
  for (let i = 0; i < 14; i++) h.frame([closedFistSample()]);
  assert.deepEqual(h.calls, ['focus:a', 'return', 'TREE']);
});

test('valid delayed results survive watchdog ticks and still confirm layouts, focus and release', () => {
  const h = harness();
  const send = (pose: Pose, duration: number, offsetX = 0) => {
    for (let elapsed = 0; elapsed < duration; elapsed += 140) {
      // One frame in flight: 120ms delivery, then 20ms until the next sample.
      // The watchdog runs while that next result is still pending.
      h.controller.tick(h.time + 140 + 110);
      h.frame([handSample(pose, 'Right', offsetX)], 140, {}, 120);
    }
  };
  send('OPEN', 1400);
  assert.deepEqual(h.calls, ['SCATTER']);
  h.state.transitioning = false;
  send('OPEN', 420); send('OPEN', 280, 0.03);
  assert.ok(h.calls.some((call) => call.startsWith('rotate:')));
  send('POINT', 840); send('PINCH', 280);
  assert.equal(h.calls.filter((call) => call === 'focus:a').length, 1);
  send('PINCH', 840); send('OPEN', 280);
  assert.equal(h.calls.filter((call) => call === 'return').length, 1);
  h.finishReturn(); send('POINT', 420); send('FIST', 560);
  assert.equal(h.calls.at(-1), 'TREE');
});

test('delivery-aware watchdog still expires a stopped stream and rejects slow sample continuity', () => {
  const h = harness();
  for (let i = 0; i < 8; i++) {
    h.controller.tick(h.time + 250);
    h.frame([handSample('POINT')], 140, {}, 120);
  }
  assert.equal(h.feedback?.tracking, 'TRACKING');
  h.controller.tick(h.time + 120 + C.continuityMs + 1);
  assert.equal(h.feedback?.tracking, 'LOST');
  h.frame([handSample('PINCH')], 400, {}, 120);
  assert.deepEqual(h.calls, []);
  const slow = harness();
  for (let i = 0; i < 20; i++) slow.frame([handSample('OPEN')], 170, {}, 120);
  assert.deepEqual(slow.calls, []);
  assert.equal(slow.feedback?.tracking, 'ACQUIRING');
});

test('a short sampling gap clears pending gestures without adding another capture delay to an associated control hand', () => {
  const h = harness(); h.send('POINT', 700);
  h.frame([handSample('OPEN')], 170);
  assert.equal(h.feedback?.tracking, 'TRACKING');
  assert.deepEqual(h.calls, []);
  h.send('OPEN', 250); assert.deepEqual(h.calls, []);
  h.send('OPEN', 100); assert.deepEqual(h.calls, ['SCATTER']);
  const pinch = harness(); pinch.send('POINT', 700);
  pinch.frame([handSample('PINCH')], 170); pinch.send('PINCH', 250);
  assert.deepEqual(pinch.calls, []);
});

test('rotation accumulates small movements, stops on invalid frames and reacquires without jumps', () => {
  const h = harness(); h.send('OPEN', 800); h.state.transitioning = false; h.send('OPEN', 300);
  for (let i = 1; i <= 20; i++) h.frame([handSample('OPEN', 'Right', i * 0.001)]);
  assert.ok(h.calls.some((call) => call.startsWith('rotate:')));
  h.frame([]); assert.equal(h.paused, false);
  const before = h.calls.length;
  h.frame([handSample('OPEN', 'Right', 0.15)], 350);
  assert.equal(h.calls.length, before);
});

test('continuous open hands establish rotation immediately after a layout animation and stop on a new pose', () => {
  const h = harness(); h.send('OPEN', 800);
  h.send('OPEN', 1200); h.state.transitioning = false;
  h.frame([handSample('OPEN')]);
  assert.match(h.feedback!.message, /平移旋转/);
  h.frame([handSample('OPEN', 'Right', 0.04)]);
  assert.ok(h.calls.some((call) => call.startsWith('rotate:')));
  assert.equal(h.calls.filter((call) => call === 'SCATTER').length, 1);
  h.frame([handSample('POINT')]);
  const before = h.calls.length; h.send('POINT', 300);
  assert.equal(h.calls.length, before);
});

test('holding a fist can rotate the settled tree without opening the layout or selecting a photo', () => {
  const h = harness(); h.send('FIST', 850); h.state.transitioning = false;
  h.send('FIST', 400);
  for (let i = 1; i <= 5; i++) h.frame([handSample('FIST', 'Right', i * 0.012)]);
  assert.ok(h.calls.some((call) => call.startsWith('rotate:')));
  assert.equal(h.state.layout, 'TREE');
  assert.ok(h.calls.every((call) => call !== 'SCATTER' && !call.startsWith('focus:')));
  const before = h.calls.length; h.frame([]);
  assert.equal(h.paused, false);
  h.frame([handSample('FIST', 'Right', 0.18)], 350);
  assert.equal(h.calls.length, before);
});

test('control-hand association survives array reorder, excludes a newcomer and pauses ambiguous crossings', () => {
  const first = extractFeatures(handSample('OPEN'), 640, 480)!;
  const second = extractFeatures(handSample('OPEN', 'Left', 0.15), 640, 480)!;
  assert.equal(associateHand([second, first], first), first);
  assert.equal(associateHand([first, second], null), null);
  assert.equal(associateHand([second], first), null); // a second hand cannot replace the original immediately
  const crossing = { ...first, palm: { x: first.palm.x + 0.01, y: first.palm.y } };
  assert.equal(associateHand([first, crossing], first), null);
});

test('a gap over 150ms resets dwell and no-hand samples immediately cancel candidate and rotation', () => {
  const h = harness(); h.send('POINT', 500); h.frame([handSample('POINT')], 170);
  h.send('PINCH', 250); assert.deepEqual(h.calls, []);
  const stopped = harness(); stopped.send('POINT', 650); assert.equal(stopped.paused, true);
  stopped.frame([]); assert.equal(stopped.paused, false);
});

test('interrupted acquisition restarts its timer and a valid new pose rearms a layout after a brief loss', () => {
  const h = harness(); h.send('POINT', 250); h.frame([]); h.send('POINT', 250);
  assert.equal(h.feedback?.tracking, 'ACQUIRING');
  h.send('POINT', 350); assert.equal(h.feedback?.tracking, 'TRACKING');
  const layout = harness(); layout.send('OPEN', 800); layout.state.transitioning = false;
  layout.frame([]); layout.send('POINT', 500); layout.send('OPEN', 500);
  assert.equal(layout.calls.filter((call) => call === 'SCATTER').length, 1); // An already settled layout is not another command.
});

test('every shipped model and WASM file matches the locked version, size and SHA-256 manifest', () => {
  const manifest = JSON.parse(readFileSync('public/mediapipe/resources.json', 'utf8'));
  assert.equal(manifest.version, '0.10.32');
  assert.equal(manifest.resources.length, 7);
  for (const resource of manifest.resources) {
    const bytes = readFileSync(resource.path);
    assert.equal(bytes.length, resource.bytes, resource.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), resource.sha256, resource.path);
  }
  assert.ok(readFileSync(manifest.licenseFile, 'utf8').includes('Apache License'));
  assert.ok(C.pinchEnter < C.pinchExit);
});
