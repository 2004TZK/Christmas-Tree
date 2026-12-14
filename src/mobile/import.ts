import { decodeCanvas, decodeHint, validateImage } from '../photos/prepare';
import catalog from '../photos/catalog.json';
import { assetUrl } from '../config';
import type { MobilePhoto } from './model';

export function jpeg(canvas: HTMLCanvasElement, quality = 0.85) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('编码失败')), 'image/jpeg', quality));
}

export const examples = () => catalog.map(({ id }) => assetUrl('photos/' + id + '.jpg'));
let serial = 0;

async function prepare(file: File | string, signal: AbortSignal): Promise<MobilePhoto> {
  if (typeof file !== 'string' && !/\.hei[cf]$/i.test(file.name)) await validateImage(file);
  const hint = typeof file !== 'string' && /\.jpe?g$/i.test(file.name) ? await decodeHint(file,1024) : {};
  signal.throwIfAborted();
  const { canvas } = await decodeCanvas({ id: '', title: '', filename: '',
    ...(typeof file === 'string' ? { url: file } : { url: '', blob: file }) }, 1024, hint);
  const thumb = document.createElement('canvas');
  try {
    signal.throwIfAborted();
    const { width, height } = canvas;
    const scale = Math.min(1, 256 / Math.max(width, height));
    thumb.width = Math.max(1, Math.round(width * scale));
    thumb.height = Math.max(1, Math.round(height * scale));
    thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const display = await jpeg(canvas);
    signal.throwIfAborted();
    const preview = await jpeg(thumb);
    return { id: Date.now() + '-' + ++serial, width, height, preview, display };
  } finally {
    canvas.width = thumb.width = 0;
  }
}

export async function batch(files: (File | string)[], capacity: number, signal: AbortSignal,
  progress: (count: number) => void) {
  const photos: MobilePhoto[] = [];
  let failed = 0;
  for (const file of files) {
    signal.throwIfAborted();
    if (photos.length === capacity) break;
    progress(photos.length + failed + 1);
    try { photos.push(await prepare(file, signal)); }
    catch { failed++; }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  const excess = files.length - photos.length - failed;
  return { photos, message: '成功 ' + photos.length + '，失败 ' + failed + '，超量 ' + excess +
    (failed ? '。无法读取或格式不支持，请改选 JPEG 图片或截图。' : '') };
}
