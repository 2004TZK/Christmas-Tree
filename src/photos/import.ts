import { CONFIG } from '../config';
import type { QualityMode } from '../config';
import type { LoadedPhoto } from '../types';
import { decodeTexture, validateImage } from './images';

export interface ImportProgress {
  total: number;
  completed: number;
  failed: number;
  excluded: number;
  imported: number;
}

export interface ImportResult extends ImportProgress {
  photos: LoadedPhoto[];
  failures: string[];
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function sortPhotoFiles(files: File[]) {
  return files.map((file, index) => ({ file, index }))
    .sort((a, b) => collator.compare(a.file.name, b.file.name) || a.index - b.index)
    .map(({ file }) => file);
}

export async function importPhotos(
  files: File[], quality: QualityMode, onProgress: (progress: ImportProgress) => void, signal?: AbortSignal,
): Promise<ImportResult> {
  const result: ImportResult = { photos: [], failures: [], total: files.length,
    completed: 0, failed: 0, excluded: 0, imported: 0 };
  onProgress({ ...result });
  try {
    // One decode at a time bounds peak CPU memory even for large camera photos.
    for (const file of sortPhotoFiles(files)) {
      signal?.throwIfAborted();
      if (result.photos.length >= CONFIG.images.limit) {
        result.excluded++;
      } else {
        try {
          await validateImage(file);
          const id = crypto.randomUUID();
          const source = { id, filename: file.name, title: file.name.replace(/\.[^.]+$/, ''), url: '', blob: file };
          const decoded = await decodeTexture(source,
            quality === 'LOW' ? CONFIG.images.lowThumbnail : CONFIG.images.thumbnail);
          if (signal?.aborted) { decoded.texture.dispose(); signal.throwIfAborted(); }
          result.photos.push({ ...source, ...decoded });
          result.imported++;
        } catch (error) {
          if (signal?.aborted) throw error;
          result.failed++;
          result.failures.push(`${file.name}：${error instanceof Error ? error.message : '无法解码'}`);
        }
      }
      result.completed++;
      onProgress({ ...result });
      // Yield between files so the UI can paint progress and accept cancellation.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    result.photos.forEach((photo) => photo.texture.dispose());
    throw error;
  }
}
