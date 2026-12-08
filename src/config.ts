export type LayoutMode = 'TREE' | 'SCATTER';

export const CONFIG = {
  colors: {
    background: '#071b32',
    gold: '#eac371',
    champagne: '#fff0bd',
    red: '#b8273d',
  },
  camera: { fov: 38, near: 0.1, far: 100, distance: 23 },
  tree: { height: 10.5, radius: 4.15, bottom: -5.1 },
  scatter: { width: 6.4, height: 5.2, depth: 3.6 },
  particles: { count: 6000, seed: 251225 },
  ornaments: { balls: 155, cubes: 38, seed: 1224 },
  snow: { count: 800, width: 36, height: 26, depth: 24, seed: 1225 },
  photos: { maxDimension: 1.35, border: 0.085, thickness: 0.055, seed: 2026 },
  animation: { transition: 1.2, autoRotate: 0.075, maxDelta: 0.05 },
  bloom: { strength: 0.5, radius: 0.35, threshold: 1.2 },
  renderer: { maxPixelRatio: 1, exposure: 1.08 },
} as const;

export const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path}`;
