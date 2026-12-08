export type LayoutMode = 'TREE' | 'SCATTER';
export type QualityMode = 'STANDARD' | 'LOW';
export type PhotoMode = 'BROWSE' | 'HOVER' | 'FOCUS' | 'RETURNING';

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
  interaction: { dragThreshold: 5, rotateSpeed: 0.006, maxPitch: 0.55,
    minZoom: 0.78, maxZoom: 1.6, resumeDelay: 1.2, focusDuration: 0.65 },
  images: { limit: 24, thumbnail: 512, lowThumbnail: 256, focus: 2048, lowFocus: 1024, cacheSize: 3 },
  quality: {
    STANDARD: { particles: 6000, snow: 800, renderScale: 1 },
    LOW: { particles: 2500, snow: 300, renderScale: 0.75 },
  },
} as const;

export const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path}`;
