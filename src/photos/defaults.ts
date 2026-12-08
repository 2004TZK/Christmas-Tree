import { SRGBColorSpace, TextureLoader } from 'three';
import { assetUrl } from '../config';
import type { LoadedPhoto, PhotoSource } from '../types';
import catalog from './catalog.json';

export const DEFAULT_PHOTOS: PhotoSource[] = catalog.map(({ id, title }) => ({
  id,
  title,
  filename: `${id}.jpg`,
  url: assetUrl(`photos/${id}.jpg`),
}));

export async function loadDefaultPhotos(onProgress: (done: number, total: number) => void) {
  const loader = new TextureLoader();
  let done = 0;
  const results = await Promise.allSettled(DEFAULT_PHOTOS.map(async (source): Promise<LoadedPhoto> => {
    try {
      const texture = await loader.loadAsync(source.url);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      const image = texture.image as HTMLImageElement;
      return { ...source, texture, width: image.naturalWidth, height: image.naturalHeight };
    } finally {
      onProgress(++done, DEFAULT_PHOTOS.length);
    }
  }));
  const photos = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  if (!photos.length) throw new Error('示例照片加载失败，请刷新页面重试。');
  return { photos, failed: results.length - photos.length };
}
