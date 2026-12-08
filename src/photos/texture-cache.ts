import type { Texture } from 'three';
import { CONFIG } from '../config';
import type { QualityMode } from '../config';
import type { LoadedPhoto } from '../types';
import { decodeTexture } from './images';

export class FocusTextureCache {
  private readonly cache = new Map<string, Texture>();
  private readonly pending = new Map<string, Promise<Texture | undefined>>();
  private generation = 0;
  private activeId: string | null = null;
  private queue = Promise.resolve();

  setActive(id: string | null) { this.activeId = id; }
  get size() { return this.cache.size; }

  get(photo: LoadedPhoto, quality: QualityMode): Promise<Texture | undefined> {
    const cached = this.cache.get(photo.id);
    if (cached) {
      this.cache.delete(photo.id);
      this.cache.set(photo.id, cached);
      return Promise.resolve(cached);
    }
    const pending = this.pending.get(photo.id);
    if (pending) return pending;
    const generation = this.generation;
    const request = this.queue.then(async () => {
      if (generation !== this.generation) return;
      const { texture } = await decodeTexture(photo, quality === 'LOW' ? CONFIG.images.lowFocus : CONFIG.images.focus);
      if (generation !== this.generation) { texture.dispose(); return; }
      this.cache.set(photo.id, texture);
      for (const [id, old] of this.cache) {
        if (this.cache.size <= CONFIG.images.cacheSize) break;
        if (id === this.activeId) continue;
        this.cache.delete(id);
        old.dispose();
      }
      return texture;
    });
    this.queue = request.then(() => {}, () => {});
    this.pending.set(photo.id, request);
    void request.finally(() => {
      if (this.pending.get(photo.id) === request) this.pending.delete(photo.id);
    }).catch(() => {});
    return request;
  }

  clear() {
    this.generation++;
    this.activeId = null;
    this.pending.clear();
    this.cache.forEach((texture) => texture.dispose());
    this.cache.clear();
  }
}
