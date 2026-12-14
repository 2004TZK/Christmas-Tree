import type { LayoutMode } from '../config';

export interface MobilePhoto {
  id: string;
  width: number;
  height: number;
  preview: Blob;
  display: Blob;
}

export interface TreeWork {
  version: 1;
  revision: number;
  updatedAt: number;
  photos: MobilePhoto[];
  coverId: string;
  greeting: string;
  layout: LayoutMode;
}

export const limit = 12;
export const defaultGreeting = '愿所有美好如期而至';
export function characters(text: string) {
  return typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('zh').segment(text), item => item.segment)
    : Array.from(text);
}

export function edit(work: TreeWork | null): TreeWork {
  return work ? { ...work, photos: [...work.photos] } : {
    version: 1, revision: 0, updatedAt: 0, photos: [], coverId: '', greeting: '', layout: 'TREE',
  };
}

export function repairCover(work: TreeWork) {
  if (!work.photos.some(p => p.id === work.coverId)) work.coverId = work.photos[0]?.id ?? '';
}

export function commit(copy: TreeWork) {
  if (!copy.photos.length || copy.photos.length > limit || new Set(copy.photos.map(p => p.id)).size !== copy.photos.length)
    throw new Error('照片数量或顺序无效');
  const result = edit(copy);
  repairCover(result);
  result.greeting = characters(copy.greeting.trim()).slice(0, 36).join('') || defaultGreeting;
  result.updatedAt = Date.now();
  result.revision++;
  return result;
}

export function validDraft(value: unknown): TreeWork | null {
  const w = value as TreeWork;
  if (!w || w.version !== 1 || !Number.isSafeInteger(w.revision) || w.revision < 1 ||
    !Number.isFinite(w.updatedAt) || typeof w.greeting !== 'string' || characters(w.greeting).length > 36 ||
    !['TREE', 'SCATTER'].includes(w.layout) || !Array.isArray(w.photos) || w.photos.length > limit) return null;
  const ids = new Set<string>();
  const photos = w.photos.filter(p => {
    if (!p || typeof p.id !== 'string' || !p.id || ids.has(p.id) ||
      ![p.width, p.height].every(n => Number.isInteger(n) && n > 0 && n <= 1024) ||
      ![p.preview, p.display].every(b => b instanceof Blob && b.size && b.type === 'image/jpeg')) return false;
    ids.add(p.id);
    return true;
  });
  if (!photos.length) return null;
  const result = { ...w, photos };
  repairCover(result);
  return result;
}
