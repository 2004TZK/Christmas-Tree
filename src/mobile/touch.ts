import type { Renderer } from './fallback';

export const pinch = (before: number, after: number) => Math.log(before/after)/0.0015;
const threshold = 8;

export function touch(canvas: HTMLElement, renderer: Renderer, open: (index: number) => void, signal: AbortSignal) {
  const points = new Map<number, PointerEvent>();
  let start: PointerEvent, multi = false, dragging = false, distance = 0, pending = 0;
  function gap() {
    const [a,b] = points.values();
    return Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
  }
  function reset() {
    cancelAnimationFrame(pending);
    pending = 0;
    points.clear();
    multi = dragging = false;
    renderer.dragging?.(false);
  }
  function scale() {
    pending = 0;
    if (points.size !== 2) return;
    const next = gap();
    if (next > threshold && distance > threshold) renderer.zoom?.(pinch(distance, next));
    distance = next;
  }
  canvas.addEventListener('pointerdown', e => {
    if (points.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    points.set(e.pointerId, e);
    if (points.size === 1) start = e;
    else {
      multi = true;
      dragging = false;
      renderer.dragging?.(false);
      distance = gap();
    }
  }, { signal });
  canvas.addEventListener('pointermove', e => {
    const old = points.get(e.pointerId);
    if (!old) return;
    points.set(e.pointerId, e);
    if (points.size === 2) {
      pending ||= requestAnimationFrame(scale);
      return;
    }
    if (!dragging && Math.hypot(e.clientX-start.clientX, e.clientY-start.clientY) >= threshold) {
      dragging = true;
      renderer.dragging?.(true);
    }
    if (dragging) renderer.rotate?.(e.clientX-old.clientX, e.clientY-old.clientY);
  }, { signal });
  canvas.addEventListener('pointerup', e => {
    if (!points.has(e.pointerId)) return;
    if (pending) { cancelAnimationFrame(pending); scale(); }
    points.delete(e.pointerId);
    if (points.size) { start = [...points.values()][0]; return; }
    const tap = !multi && !dragging && e.timeStamp-start.timeStamp <= 300 &&
      Math.hypot(e.clientX-start.clientX, e.clientY-start.clientY) < threshold;
    reset();
    if (tap) {
      const box = canvas.getBoundingClientRect();
      const index = renderer.hit(e.clientX-box.left, e.clientY-box.top);
      if (index >= 0) open(index);
    }
  }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    canvas.addEventListener(type, e => { if (points.has(e.pointerId)) reset(); }, { signal });
  document.addEventListener('visibilitychange', reset, { signal });
  window.addEventListener('resize', reset, { signal });
  signal.addEventListener('abort', reset);
  return reset;
}
