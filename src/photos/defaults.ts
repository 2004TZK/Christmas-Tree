import { SRGBColorSpace, TextureLoader } from 'three';
import { assetUrl } from '../config';
import type { LoadedPhoto, PhotoSource } from '../types';

const entries = [
  ['winter-lights', '冬日灯火'],
  ['christmas-morning', '圣诞清晨'],
  ['little-gifts', '小小心意'],
  ['golden-season', '金色时节'],
  ['december-evening', '十二月的夜'],
  ['festive-details', '节日片刻'],
  ['holiday-wishes', '温暖祝愿'],
  ['quiet-moments', '安静时光'],
  ['evergreen', '常青之森'],
  ['into-the-woods', '走进森林'],
  ['the-long-way-home', '回家的路'],
  ['a-place-to-remember', '记忆中的地方'],
] as const;

export const DEFAULT_PHOTOS: PhotoSource[] = entries.map(([id, title]) => ({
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
