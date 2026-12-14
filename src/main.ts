import { useMobile } from './mobile/mode';

type Desktop = typeof import('./desktop/start');
export let scene: Desktop['scene'];
export let gestures: Desktop['gestures'];
export let coordinator: Desktop['coordinator'];
export let focusTextures: Desktop['focusTextures'] | undefined;
let disposed = false;
let cleanup: (() => void) | undefined;

async function boot() {
  const mobile = useMobile(new URLSearchParams(location.search).get('mode'), Math.min(innerWidth,innerHeight),
    matchMedia('(pointer: coarse)').matches, navigator.maxTouchPoints, matchMedia('(hover: hover)').matches);
  if (mobile) {
    const app = await import('./mobile/start');
    if (!disposed) cleanup = app.start();
    return;
  }
  const desktop = await import('./desktop/start');
  if (disposed) { desktop.dispose(); return; }
  cleanup = desktop.dispose;
  await desktop.start().catch(desktop.startupError);
  if (!disposed) ({ scene, gestures, coordinator, focusTextures } = desktop);
}

void boot().catch(() => {
  if (!disposed) document.querySelector('#app')!.textContent = '页面加载失败，请刷新重试。';
});

if (import.meta.hot) import.meta.hot.dispose(() => {
  disposed = true;
  cleanup?.();
  scene = gestures = coordinator = focusTextures = undefined;
});
