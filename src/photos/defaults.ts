import { assetUrl, CONFIG } from '../config';
import type { LoadedPhoto, PhotoSource } from '../types';
import catalog from './catalog.json';
import { decodeTexture } from './images';

export const DEFAULT_PHOTOS: PhotoSource[] = catalog.map(({ id, title }) => ({
  id,
  title,
  filename: `${id}.jpg`,
  url: assetUrl(`photos/${id}.jpg`),
}));

export async function loadDefaultPhotos(onProgress: (done: number, total: number) => void, maxEdge: number = CONFIG.images.thumbnail) {
  let done = 0;
  const results = await Promise.allSettled(DEFAULT_PHOTOS.map(async (source): Promise<LoadedPhoto> => {
    try {
      return { ...source, ...await decodeTexture(source, maxEdge) };
    } finally {
      onProgress(++done, DEFAULT_PHOTOS.length);
    }
  }));
  const photos = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  return { photos, failed: results.length - photos.length };
}
