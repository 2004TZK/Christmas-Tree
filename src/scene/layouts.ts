import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from '../config';
import type { LayoutAnchor, PhotoAnchor } from '../types';

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function createAnchors(count: number, seed: number, prefix: string, surface = false): LayoutAnchor[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const height = 1 - Math.pow(random(), 0.7);
    const angle = random() * Math.PI * 2;
    const shell = surface ? 0.8 + random() * 0.2 : Math.sqrt(random());
    const radius = CONFIG.tree.radius * (1 - height) * shell;
    const tree = new Vector3(
      Math.cos(angle) * radius,
      CONFIG.tree.bottom + height * CONFIG.tree.height,
      Math.sin(angle) * radius,
    );
    const azimuth = random() * Math.PI * 2;
    const vertical = random() * 2 - 1;
    const ring = Math.sqrt(1 - vertical * vertical);
    const volume = 0.35 + Math.cbrt(random()) * 0.65;
    const scatter = new Vector3(
      Math.cos(azimuth) * ring * volume * CONFIG.scatter.width,
      vertical * volume * CONFIG.scatter.height,
      Math.sin(azimuth) * ring * volume * CONFIG.scatter.depth,
    );
    return { id: `${prefix}-${index}`, tree, scatter, phase: random() * Math.PI * 2 };
  });
}

export function createPhotoAnchors(ids: string[]): PhotoAnchor[] {
  const random = seededRandom(CONFIG.photos.seed);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  return ids.map((id, index) => {
    const height = 0.12 + (index / Math.max(1, ids.length - 1)) * 0.7;
    const angle = index * goldenAngle + 0.6;
    const radius = CONFIG.tree.radius * (1 - height) + 0.42;
    const tree = new Vector3(Math.sin(angle) * radius,
      CONFIG.tree.bottom + height * CONFIG.tree.height, Math.cos(angle) * radius);
    // Most fronts face the initial view; the back-facing minority makes depth visible.
    const wrappedAngle = Math.atan2(Math.sin(angle), Math.cos(angle));
    const facing = index === 5 || index === 9 ? Math.PI + wrappedAngle * 0.12 : wrappedAngle * 0.16;
    const treeRotation = new Quaternion().setFromEuler(new Euler(
      (random() - 0.5) * 0.15, facing, (random() - 0.5) * 0.24,
    ));
    const scatterAngle = index * goldenAngle + 0.35;
    const scatter = new Vector3(
      Math.sin(scatterAngle) * (3.6 + random() * 1.5),
      MathUtils.lerp(-4.3, 4.3, index / Math.max(1, ids.length - 1)),
      Math.cos(scatterAngle) * 2.2 + 0.6,
    );
    const scatterRotation = new Quaternion().setFromEuler(new Euler(
      (random() - 0.5) * 0.4, facing * 0.6, (random() - 0.5) * 0.45,
    ));
    return { id, tree, scatter, treeRotation, scatterRotation, phase: random() * Math.PI * 2 };
  });
}

export function layoutProgress(progress: number, phase: number) {
  // Endpoints remain exactly 0/1; per-object variation adds gentle stagger.
  const offset = Math.sin(phase) * 0.055 * Math.sin(progress * Math.PI);
  const adjusted = MathUtils.clamp(progress + offset, 0, 1);
  return adjusted * adjusted * (3 - 2 * adjusted);
}
