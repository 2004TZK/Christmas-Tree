import './styles.css';
import { loadDefaultPhotos } from './photos/defaults';
import { ChristmasScene } from './scene/christmas-scene';
import { AlbumView } from './ui/view';
import { SceneInput } from './interaction/input';
import { importPhotos } from './photos/import';
import { FocusTextureCache } from './photos/texture-cache';
import { decodeTexture } from './photos/images';
import { CONFIG } from './config';
import { InputCoordinator } from './interaction/coordinator';
import { GestureRuntime } from './gesture/runtime';
import type { QualityMode } from './config';
import type { SceneState } from './scene/christmas-scene';
import type { LoadedPhoto } from './types';

const view = new AlbumView(document.querySelector<HTMLElement>('#app')!);
export let scene: ChristmasScene | undefined;
export const focusTextures = new FocusTextureCache();
export let gestures: GestureRuntime | undefined;
export let coordinator: InputCoordinator | undefined;
let input: SceneInput | undefined;
let disposed = false;
let requestedFocus: string | null = null;
let resourcesVersion = 0;
let importController: AbortController | undefined;
let qualityRequest = 0;

function onState(state: SceneState) {
  view.update(state);
  const focusId = state.photoMode === 'FOCUS' ? state.focusId : null;
  if (focusId === requestedFocus) return;
  requestedFocus = focusId;
  focusTextures.setActive(focusId);
  const photo = focusId ? scene?.getPhoto(focusId) : undefined;
  if (!photo) return;
  const version = resourcesVersion;
  void focusTextures.get(photo, state.quality).then((texture) => {
    if (texture && !disposed && version === resourcesVersion && requestedFocus === photo.id) {
      scene?.setFocusTexture(photo.id, texture);
    }
  }).catch(() => {
    if (version === resourcesVersion && requestedFocus === photo.id) view.notice('高清图片未能加载，继续使用预览图。');
  });
}

function commitAlbum(photos: LoadedPhoto[]) {
  coordinator?.invalidate(true);
  input?.cancel();
  scene?.restoreThumbnail();
  focusTextures.clear();
  requestedFocus = null;
  resourcesVersion++;
  scene?.replacePhotos(photos);
}

async function choosePhotos(files: File[]) {
  if (!scene || importController || !files.length) return;
  const controller = importController = new AbortController();
  coordinator?.setBlocked('import', true);
  view.importing(true);
  try {
    const result = await importPhotos(files, scene.state.quality, (progress) => view.importProgress(progress), controller.signal);
    if (disposed || controller.signal.aborted) { result.photos.forEach((photo) => photo.texture.dispose()); return; }
    if (result.photos.length) commitAlbum(result.photos);
    view.importResult(result);
  } catch (error) {
    if (!disposed) view.notice(controller.signal.aborted ? '已取消导入，保留原相册。'
      : `导入未完成，保留原相册。${error instanceof Error ? error.message : ''}`);
  } finally {
    if (importController === controller) { importController = undefined; view.importing(false); coordinator?.setBlocked('import', false); }
  }
}

async function restoreExamples() {
  if (!scene || importController) return;
  const controller = importController = new AbortController();
  coordinator?.setBlocked('import', true);
  view.importing(true);
  try {
    const result = await loadDefaultPhotos((done, total) => view.importProgress({ total, completed: done,
      imported: done, excluded: 0, failed: 0 }),
      scene.state.quality === 'LOW' ? CONFIG.images.lowThumbnail : CONFIG.images.thumbnail);
    if (disposed || controller.signal.aborted) { result.photos.forEach((photo) => photo.texture.dispose()); return; }
    if (result.photos.length) commitAlbum(result.photos);
    view.notice(result.photos.length ? `已恢复 ${result.photos.length} 张示例照片。${result.failed ? `${result.failed} 张加载失败，可重试。` : ''}`
      : '示例照片加载失败，保留原相册；可重新选择照片或重试。', Boolean(result.failed));
  } catch {
    if (!disposed) view.notice('示例图集未能加载，保留原相册，请重试。');
  } finally {
    if (importController === controller) { importController = undefined; view.importing(false); coordinator?.setBlocked('import', false); }
  }
}

async function changeQuality(quality: QualityMode) {
  if (!scene || importController || scene.state.quality === quality) return;
  const request = ++qualityRequest;
  scene.restoreThumbnail();
  focusTextures.clear();
  resourcesVersion++;
  const version = resourcesVersion;
  requestedFocus = null;
  scene.setQuality(quality);
  view.qualityBusy(true);
  const ids = scene.photoIds;
  try {
    for (const id of ids) {
      const photo = scene.getPhoto(id);
      if (!photo || disposed || version !== resourcesVersion) break;
      const decoded = await decodeTexture(photo, quality === 'LOW' ? CONFIG.images.lowThumbnail : CONFIG.images.thumbnail);
      if (disposed || version !== resourcesVersion) { decoded.texture.dispose(); break; }
      scene.setThumbnail(photo.id, decoded.texture);
    }
  } catch {
    if (!disposed) view.notice('画质已切换；部分照片保留原预览分辨率。');
  } finally {
    if (request === qualityRequest && !disposed) view.qualityBusy(false);
  }
}

async function start() {
  const result = await loadDefaultPhotos((done, total) => view.loading(done, total));
  if (disposed) {
    result.photos.forEach((photo) => photo.texture.dispose());
    return;
  }
  try {
    scene = new ChristmasScene(view.stage, result.photos, onState, (message) => view.graphicsError(message));
  } catch (error) {
    result.photos.forEach((photo) => photo.texture.dispose());
    throw error;
  }
  coordinator = new InputCoordinator(scene);
  gestures = new GestureRuntime(document.querySelector<HTMLElement>('#app')!, coordinator, scene.canvas, () => scene!.state.quality);
  input = new SceneInput(scene, { togglePanel: () => view.togglePanel(), toggleFullscreen: () => { void view.toggleFullscreen(); } }, coordinator);
  const manual = (action: () => void, behavior: 'adopt' | 'end' = 'end') => {
    coordinator?.manual(performance.now(), behavior); action();
  };
  view.bind({
    setLayout: (layout) => manual(() => scene?.setLayout(layout)),
    setAutoRotate: (enabled) => manual(() => scene?.setAutoRotate(enabled)),
    setGlow: (strength) => manual(() => scene?.setGlow(strength)),
    setQuality: (quality) => manual(() => { void changeQuality(quality); }),
    reset: () => manual(() => { input?.cancel(); scene?.reset(); }),
    returnPhoto: () => manual(() => scene?.returnPhoto(), 'adopt'),
    selectNext: (direction) => manual(() => scene?.selectNext(direction), 'adopt'),
    setPanelVisible: (visible) => manual(() => scene?.setPanelVisible(visible)),
    setFilePicker: (open) => coordinator?.setBlocked('file-picker', open),
    importFiles: (files) => { void choosePhotos(files); },
    restoreExamples: () => { void restoreExamples(); },
    cancelImport: () => importController?.abort(),
    focusCanvas: () => scene?.canvas.focus({ preventScroll: true }),
  });
  view.ready(result.failed);
  if (!result.photos.length) view.notice('未加载到示例照片，可通过“选择我的照片”导入本地图片，或点击“恢复示例”重试。', true);
  scene.canvas.focus({ preventScroll: true });
}

void start().catch((error: unknown) => {
  console.error(error);
  view.error(error instanceof Error && error.message.includes('示例照片')
    ? error.message : '场景暂时无法启动，请使用支持 WebGL2 的 Chrome 或 Edge，并开启图形加速后重试。');
});

function dispose() {
  disposed = true;
  gestures?.dispose();
  importController?.abort();
  resourcesVersion++;
  input?.dispose();
  scene?.restoreThumbnail();
  focusTextures.clear();
  scene?.dispose();
  view.dispose();
}

if (import.meta.hot) import.meta.hot.dispose(dispose);
