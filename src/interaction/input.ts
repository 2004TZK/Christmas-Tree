import { CONFIG } from '../config';
import type { ChristmasScene } from '../scene/christmas-scene';
import type { InputCoordinator } from './coordinator';

export interface PageActions { togglePanel: () => void; toggleFullscreen: () => void }

export class SceneInput {
  private readonly abort = new AbortController();
  private pointer: { id: number; x: number; y: number; lastX: number; lastY: number; dragging: boolean } | null = null;

  constructor(private readonly scene: ChristmasScene, actions: PageActions, coordinator?: InputCoordinator) {
    const canvas = scene.canvas;
    const options = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.pointer) return;
      canvas.focus({ preventScroll: true });
      this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY,
        lastX: event.clientX, lastY: event.clientY, dragging: false };
      canvas.setPointerCapture(event.pointerId);
    }, options);
    canvas.addEventListener('pointermove', (event) => {
      const pointer = this.pointer;
      if (!pointer) { if (!coordinator?.allowsGesture(performance.now())) scene.hoverAt(event.clientX, event.clientY); return; }
      if (pointer.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= CONFIG.interaction.dragThreshold) {
        if (!pointer.dragging && scene.canBrowse) scene.setDragging(true);
        pointer.dragging = true;
      }
      if (pointer.dragging) scene.rotate(event.clientX - pointer.lastX, event.clientY - pointer.lastY);
      pointer.lastX = event.clientX;
      pointer.lastY = event.clientY;
    }, options);
    canvas.addEventListener('pointerup', (event) => {
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
      this.cancel();
      if (!pointer.dragging && distance < CONFIG.interaction.dragThreshold) scene.clickAt(event.clientX, event.clientY);
    }, options);
    canvas.addEventListener('pointerleave', () => { if (!this.pointer && !coordinator?.allowsGesture(performance.now())) scene.clearPointer(); }, options);
    canvas.addEventListener('pointercancel', () => this.cancel(), options);
    canvas.addEventListener('lostpointercapture', () => this.cancel(), options);
    window.addEventListener('blur', () => this.cancel(), options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancel(); }, options);
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      coordinator?.manual(performance.now());
      scene.zoom(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1));
    }, { ...options, passive: false });
    document.addEventListener('keydown', (event) => {
      if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('input, textarea, select, button, a, [role="slider"]')) return;
      const onScene = target === canvas;
      if (!['ArrowLeft', 'ArrowRight', 'Enter', 'Space', 'KeyR', 'KeyH', 'KeyF', 'Escape'].includes(event.code)) return;
      if (['ArrowLeft', 'ArrowRight', 'Enter'].includes(event.code) && !onScene) return;
      if (event.code === 'Escape' && document.fullscreenElement) return;
      coordinator?.manual(performance.now(), ['KeyR', 'KeyH', 'KeyF', 'Space'].includes(event.code) ? 'end' : 'adopt');
      switch (event.code) {
        case 'ArrowLeft': if (!onScene) return; scene.selectNext(-1); break;
        case 'ArrowRight': if (!onScene) return; scene.selectNext(1); break;
        case 'Enter': if (!onScene) return; scene.focusSelected(); break;
        case 'Space': scene.setLayout(scene.state.layout === 'TREE' ? 'SCATTER' : 'TREE'); break;
        case 'KeyR': this.cancel(); scene.reset(); break;
        case 'KeyH': actions.togglePanel(); break;
        case 'KeyF': actions.toggleFullscreen(); break;
        case 'Escape': if (document.fullscreenElement) return; scene.returnPhoto(); break;
        default: return;
      }
      event.preventDefault();
    }, options);
  }

  cancel() {
    const pointer = this.pointer;
    this.pointer = null;
    if (pointer && this.scene.canvas.hasPointerCapture(pointer.id)) this.scene.canvas.releasePointerCapture(pointer.id);
    if (pointer?.dragging) this.scene.setDragging(false);
  }

  dispose() { this.cancel(); this.abort.abort(); }
}
