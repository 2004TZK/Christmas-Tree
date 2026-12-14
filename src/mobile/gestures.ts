import { GestureRuntime } from '../gesture/runtime';
import { InputCoordinator, type GestureScene } from '../interaction/coordinator';

export function mobileGestures(root: HTMLElement, scene: GestureScene, lowPower: () => boolean) {
  const coordinator = new InputCoordinator(scene);
  const get = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
  const menu = get('gestureMenu'), preview = get('cameraPreview');
  const status = get('gesture-status'), stopFocus = get('stopFocusGesture');
  const video = root.querySelector<HTMLVideoElement>('#gesture-video')!;
  const events = new AbortController();
  const { signal } = events;
  let active = false;
  const runtime = new GestureRuntime(root, coordinator, root.querySelector('canvas')!,
    () => lowPower() ? 'LOW' : 'STANDARD', {
      video,
      state(state, message) {
        const live = state === 'RUNNING';
        active = live || state === 'STARTING';
        root.dataset.gestureState = state;
        menu.textContent = live ? '关闭手势' : active ? '取消启动' : '手势';
        menu.setAttribute('aria-pressed', String(active));
        preview.hidden = stopFocus.hidden = !active;
        status.hidden = state === 'OFF';
        status.textContent = state === 'PAUSED' ? '已关闭摄像头，点击「手势」可重新开启' : message;
        if (!live) delete root.dataset.gesturePose;
      },
      feedback(value) {
        if (root.dataset.gesturePose !== value.pose) root.dataset.gesturePose = value.pose;
        const message = root.dataset.renderer === '2d' && value.message.includes('旋转')
          ? '平面模式 · 张掌散开，握拳聚合' : value.message.replace('键鼠', '触摸');
        if (status.textContent !== message) status.textContent = message;
      },
      frame() { /* The mirrored video needs no landmark overlay. */ },
      dispose() { events.abort(); },
    });

  // A finger takes ownership of a gesture-opened photo before the next frame.
  // Keep gestures blocked throughout a long drag or a two-finger pinch.
  const pointers = new Set<number>();
  root.addEventListener('pointerdown', e => {
    if (!active || (e.target instanceof Element && e.target.closest('#gestureMenu,#stopFocusGesture'))) return;
    pointers.add(e.pointerId);
    coordinator.manual(performance.now(), 'adopt');
    coordinator.setBlocked('touch', true);
  }, { signal, capture: true });
  function release(e?: PointerEvent) {
    if (e && !pointers.delete(e.pointerId)) return;
    if (!e) pointers.clear();
    if (!pointers.size) {
      coordinator.setBlocked('touch', false);
      coordinator.manual(performance.now(), 'adopt');
    }
  }
  window.addEventListener('pointerup', release, { signal });
  window.addEventListener('pointercancel', release, { signal });
  window.addEventListener('blur', () => release(), { signal });
  document.addEventListener('visibilitychange', () => release(), { signal });
  return {
    get active() { return active; },
    start() { void runtime.start(); },
    stop() { runtime.stop(); release(); },
    dispose() { runtime.dispose(); },
  };
}
