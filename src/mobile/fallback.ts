import { frame, imageOf, lights } from './art';
import { renderRatio } from './quality';
import type { TreeWork } from './model';
import type { LayoutMode } from '../config';

export interface Renderer {
  apply(work: TreeWork | null, layout: LayoutMode): Promise<void>;
  readonly transitioning?: boolean;
  hit(x: number, y: number): number;
  rotate?(x: number, y: number): void;
  zoom?(delta: number): void;
  dragging?(active: boolean): void;
  economy?(enabled: boolean): void;
  pause?(paused: boolean): void;
  dispose(): void;
}

export function flat(canvas: HTMLCanvasElement): Renderer {
  const background = document.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) throw new Error('Canvas 不可用');
  let images: HTMLImageElement[] = [];
  let rects: ReturnType<typeof frame>[] = [];
  let scatter = false, version = 0;
  let lastWidth = 0, lastHeight = 0;
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = renderRatio(w, h, devicePixelRatio, 'flat');
    const width = Math.floor(w * ratio), height = Math.floor(h * ratio);
    if (background.width !== width || background.height !== height || lastWidth !== w || lastHeight !== h) {
      lastWidth = w;
      lastHeight = h;
      canvas.width = background.width = width;
      canvas.height = background.height = height;
      const bg = background.getContext('2d')!;
      bg.scale(width/w, height/h);
      c!.setTransform(width/w, 0, 0, height/h, 0, 0);
      lights(bg, w, h, !scatter);
    }
    c!.clearRect(0, 0, w, h);
    c!.drawImage(background, 0, 0, w, h);
    rects = [];
    const n = images.length;
    if (!n) return;
    const columns = Math.min(n, Math.ceil(Math.sqrt(n*w/h)));
    const rows: number[] = [];
    let left = n;
    for (let row = 0; left; row++) {
      const count = Math.min(left, scatter ? columns : [1, 2, 4, 5][row]);
      rows.push(count);
      left -= count;
    }
    const size = Math.min(w/0.8, h);
    const cell = scatter ? Math.min(w/columns, h/rows.length)*0.84 :
      Math.min(size*0.24, size*0.67/Math.max(...rows), size*0.73/rows.length);
    rows.forEach((count, row) => {
      const y = scatter ? h*(row+0.5)/rows.length :
        h/2 + size*(0.08 + ((row+0.5)/rows.length-0.5)*0.76);
      for (let i=0; i<count; i++) {
        const x = w/2 + (i-(count-1)/2)*cell*1.15;
        rects.push(frame(c!, images[rects.length], x, y, cell, cell));
      }
    });
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  return {
    async apply(work, layout) {
      const token = ++version;
      const next = await Promise.all((work?.photos ?? []).map(photo => imageOf(photo.preview)));
      if (token !== version) return;
      images = next;
      if (scatter !== (layout === 'SCATTER')) background.width = 0;
      scatter = layout === 'SCATTER';
      draw();
    },
    hit(x, y) {
      for (let i=rects.length-1; i>=0; i--) {
        const r = rects[i];
        if (x>=r.left && x<=r.right && y>=r.top && y<=r.bottom) return i;
      }
      return -1;
    },
    dispose() { version++; observer.disconnect(); background.width = canvas.width = 0; },
  };
}
