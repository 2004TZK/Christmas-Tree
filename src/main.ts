import './styles.css';
import { loadDefaultPhotos } from './photos/defaults';
import { ChristmasScene } from './scene/christmas-scene';
import { AlbumView } from './ui/view';

const view = new AlbumView(document.querySelector<HTMLElement>('#app')!);
let scene: ChristmasScene | undefined;
let disposed = false;

async function start() {
  const result = await loadDefaultPhotos((done, total) => view.loading(done, total));
  if (disposed) {
    result.photos.forEach((photo) => photo.texture.dispose());
    return;
  }
  try {
    scene = new ChristmasScene(view.stage, result.photos, (state) => view.update(state));
  } catch (error) {
    result.photos.forEach((photo) => photo.texture.dispose());
    throw error;
  }
  view.bind({
    setLayout: (layout) => scene?.setLayout(layout),
    setAutoRotate: (enabled) => scene?.setAutoRotate(enabled),
    setGlow: (strength) => scene?.setGlow(strength),
  });
  view.ready(result.failed);
}

void start().catch((error: unknown) => {
  console.error(error);
  view.error(error instanceof Error && error.message.includes('示例照片')
    ? error.message : '场景暂时无法启动，请使用支持 WebGL2 的 Chrome 或 Edge，并开启图形加速后重试。');
});

function dispose() {
  disposed = true;
  scene?.dispose();
  view.dispose();
}

if (import.meta.hot) import.meta.hot.dispose(dispose);
