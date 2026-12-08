import type { HandSample, Pose } from '../../src/gesture/types';

// Synthetic geometry only. These fixtures do not measure model recognition.
export function handSample(pose: Pose, handedness = 'Right', offsetX = 0): HandSample {
  const pixels = Array.from({ length: 21 }, () => [320, 320]);
  pixels[0] = [320, 400];
  pixels[1] = [270, 360]; pixels[2] = [230, 320]; pixels[3] = [200, 285]; pixels[4] = [170, 250];
  const bases = [[275, 300], [310, 280], [345, 295], [380, 320]];
  bases.forEach(([x, y], finger) => {
    const base = 5 + finger * 4;
    pixels[base] = [x, y];
    const extended = pose === 'OPEN' || ((pose === 'POINT' || pose === 'PINCH') && finger === 0);
    pixels[base + 1] = [x, y - (extended ? 55 : 35)];
    pixels[base + 2] = extended ? [x, y - 100] : [x + 10, y - 12];
    pixels[base + 3] = extended ? [x, y - 155] : [x + 15, y + 15];
  });
  if (pose === 'PINCH') { pixels[3] = [230, 220]; pixels[4] = [pixels[8][0] + 2, pixels[8][1] + 2]; }
  return { handedness, landmarks: pixels.map(([x, y]) => ({ x: x / 640 + offsetX, y: y / 480, z: 0 })) };
}

export function closedFistSample(offsetX = 0): HandSample {
  const hand = handSample('FIST', 'Right', offsetX);
  const scale = (Math.hypot((hand.landmarks[0].x - hand.landmarks[9].x) * 640,
    (hand.landmarks[0].y - hand.landmarks[9].y) * 480)
    + Math.hypot((hand.landmarks[5].x - hand.landmarks[17].x) * 640,
      (hand.landmarks[5].y - hand.landmarks[17].y) * 480)) / 2;
  // A closed thumb can sit close to the curled index without being a pinch.
  hand.landmarks[4] = { ...hand.landmarks[8], x: hand.landmarks[8].x + 0.09 * scale / 640 };
  hand.landmarks[3] = { x: (hand.landmarks[2].x + hand.landmarks[4].x) / 2,
    y: (hand.landmarks[2].y + hand.landmarks[4].y) / 2, z: 0 };
  return hand;
}

export function naturalOpenSample(offsetX = 0): HandSample {
  const hand = handSample('OPEN', 'Right', offsetX);
  // Keep image geometry for reach, while modelling naturally bent distal joints
  // in metric landmarks. Previously the index DIP alone rejected this hand.
  const world = hand.landmarks.map((point) => ({ ...point }));
  [[173, 134.5], [155.5, 165], [160, 169], [149.8, 171.5]].forEach(([pip, dip], finger) => {
    const base = 5 + finger * 4;
    let direction = -Math.PI / 2;
    for (let joint = 1; joint <= 3; joint++) {
      if (joint === 2) direction += (180 - pip) * Math.PI / 180;
      if (joint === 3) direction += (180 - dip) * Math.PI / 180;
      world[base + joint] = { x: world[base + joint - 1].x + Math.cos(direction) * 0.05,
        y: world[base + joint - 1].y + Math.sin(direction) * 0.05, z: 0 };
    }
  });
  return { ...hand, worldLandmarks: world };
}

export function layoutBoundarySample(pose: 'OPEN' | 'FIST'): HandSample {
  const hand = pose === 'OPEN' ? naturalOpenSample() : closedFistSample();
  const world = hand.worldLandmarks ?? hand.landmarks.map((point) => ({ ...point }));
  const angles = pose === 'OPEN' ? [164, 129] : [117, 130];
  let direction = -Math.PI / 2;
  for (let joint = 1; joint <= 3; joint++) {
    if (joint >= 2) direction += (180 - angles[joint - 2]) * Math.PI / 180;
    world[5 + joint] = { x: world[4 + joint].x + Math.cos(direction) * 0.05,
      y: world[4 + joint].y + Math.sin(direction) * 0.05, z: 0 };
  }
  return { ...hand, worldLandmarks: world };
}

export function naturalPointSample(): HandSample {
  const hand = handSample('POINT');
  const world = naturalOpenSample().worldLandmarks!;
  // Resting fingers can be folded toward the palm without the tight curl of a fist.
  for (const base of [9, 13, 17]) {
    let direction = -Math.PI / 2;
    for (let joint = 1; joint <= 3; joint++) {
      if (joint === 2) direction += 50 * Math.PI / 180;
      if (joint === 3) direction += 35 * Math.PI / 180;
      world[base + joint] = { x: world[base + joint - 1].x + Math.cos(direction) * 0.05,
        y: world[base + joint - 1].y + Math.sin(direction) * 0.05, z: 0 };
    }
  }
  return { ...hand, worldLandmarks: world };
}

export function pinchApproachSample(ratio: number): HandSample {
  const hand = handSample('PINCH');
  const points = hand.landmarks;
  const scale = (Math.hypot((points[0].x - points[9].x) * 640, (points[0].y - points[9].y) * 480)
    + Math.hypot((points[5].x - points[17].x) * 640, (points[5].y - points[17].y) * 480)) / 2;
  points[4] = { ...points[8], x: points[8].x + ratio * scale / 640 };
  const world = naturalPointSample().worldLandmarks!;
  world[7] = { x: world[6].x + 0.035, y: world[6].y - 0.035, z: 0 };
  world[8] = { x: world[7].x + 0.05, y: world[7].y, z: 0 };
  return { ...hand, worldLandmarks: world };
}

export function pinchAimSample(ratio = 0.75): HandSample {
  const hand = handSample('OPEN');
  const scale = (Math.hypot((hand.landmarks[0].x - hand.landmarks[9].x) * 640,
    (hand.landmarks[0].y - hand.landmarks[9].y) * 480)
    + Math.hypot((hand.landmarks[5].x - hand.landmarks[17].x) * 640,
      (hand.landmarks[5].y - hand.landmarks[17].y) * 480)) / 2;
  hand.landmarks[4] = { ...hand.landmarks[8], x: hand.landmarks[8].x + ratio * scale / 640 };
  // Move the thumb's distal joint with its tip so the fixture keeps valid bone
  // lengths instead of stretching the last segment across the entire palm.
  hand.landmarks[3] = { x: (hand.landmarks[2].x + hand.landmarks[4].x) / 2,
    y: (hand.landmarks[2].y + hand.landmarks[4].y) / 2, z: 0 };
  const world = naturalOpenSample().worldLandmarks!;
  let direction = -Math.PI / 2;
  for (let joint = 1; joint <= 3; joint++) {
    if (joint === 2) direction += (180 - 154.7) * Math.PI / 180;
    if (joint === 3) direction += (180 - 149.1) * Math.PI / 180;
    world[5 + joint] = { x: world[4 + joint].x + Math.cos(direction) * 0.05,
      y: world[4 + joint].y + Math.sin(direction) * 0.05, z: 0 };
  }
  return { ...hand, worldLandmarks: world };
}
