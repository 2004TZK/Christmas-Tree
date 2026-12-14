import { CONFIG } from '../config';
import type { LayoutMode, QualityMode } from '../config';
import type { ChristmasScene, SceneState } from '../scene/christmas-scene';
import type { ImportProgress, ImportResult } from '../photos/import';

const star = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 2 2.6 6.8L22 12l-7.4 3.2L12 22l-2.6-6.8L2 12l7.4-3.2L12 2Z" stroke="currentColor" stroke-width="1.1"/><path d="M12 7v10M7 12h10" stroke="currentColor" stroke-width=".6"/></svg>';
const tree = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 3 5 6h-3l5 6h-4l5 5H4l5-5H5l5-6H7l5-6Z" stroke="currentColor" stroke-linejoin="round" stroke-width="1.2"/></svg>';
const scatter = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 9-5-5m11 5 5-5M9 15l-5 5m11-5 5 5M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const rotate = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1.1 6.2M20 4v6h-6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const pause = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6v12M15 6v12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const plus = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const reset = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 9a8 8 0 1 1 .7 7.6M5 4v5h5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const menu = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const fullscreen = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 4H4v4M16 4h4v4M20 16v4h-4M4 16v4h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export type ViewActions = Pick<ChristmasScene, 'setLayout' | 'setAutoRotate' | 'setGlow' | 'setQuality'
  | 'reset' | 'returnPhoto' | 'selectNext' | 'setPanelVisible'> & {
    importFiles: (files: File[]) => void;
    restoreExamples: () => void;
    cancelImport: () => void;
    focusCanvas: () => void;
    setFilePicker: (open: boolean) => void;
  };

export class AlbumView {
  readonly stage: HTMLElement;
  private readonly loader: HTMLElement;
  private readonly abort = new AbortController();
  private state: SceneState = { layout: 'TREE', autoRotate: true, transitioning: false, photoCount: 0,
    photoMode: 'BROWSE', selectedId: null, focusId: null, photoAnimating: false,
    focusedTitle: '', focusedIndex: 0, panelVisible: true, quality: 'STANDARD' };
  private boundActions?: ViewActions;
  private noticeTimer = 0;
  private importBusy = false;
  private changingQuality = false;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <main class="album">
        <div class="stage" id="scene"></div>
        <a class="brand" href="./" aria-label="圣诞粒子相册首页">
          <span class="brand-mark">${star}</span>
          <span>THE CHRISTMAS<br><b>COLLECTION</b></span>
        </a>
        <header class="masthead">
          <p class="eyebrow"><span></span> A WINTER TO REMEMBER <span></span></p>
          <h1>MERRY CHRISTMAS</h1>
          <p class="subtitle">把每一个温暖瞬间，珍藏在星光之间</p>
        </header>
        <aside class="settings" aria-label="场景设置">
           <div class="panel-heading"><span class="tiny-label">THE LITTLE DETAILS</span><span class="panel-star">${star}</span></div>
          <h2>布置你的冬日</h2>
          <div class="field-label"><span>场景形态</span><span class="field-note">ARRANGEMENT</span></div>
          <div class="segmented" role="group" aria-label="场景形态">
            <button type="button" data-layout="TREE" aria-pressed="true">${tree}<span>圣诞树</span></button>
            <button type="button" data-layout="SCATTER" aria-pressed="false">${scatter}<span>星光散落</span></button>
          </div>
          <div class="photo-import">
             <button class="import-button" id="choose-photos" type="button">${plus}<span>选择我的照片</span></button>
            <input id="photo-files" type="file" accept=".jpg,.jpeg,.png,.webp" multiple hidden />
            <div class="import-meta"><span>JPG · PNG · WEBP / 最多 24 张</span><button id="restore-examples" type="button">恢复示例</button></div>
            <p id="import-progress" role="status" hidden></p>
            <progress id="import-meter" max="100" value="0" hidden aria-label="照片导入进度"></progress>
            <button id="cancel-import" class="text-button" type="button" hidden>取消导入</button>
            <details id="import-details" hidden><summary>查看导入详情</summary><p id="import-summary"></p><ul id="import-failures"></ul></details>
          </div>
          <div class="setting-row">
            <div><label for="auto-rotate">缓缓自转</label><p>让回忆慢慢流转</p></div>
            <input class="switch" type="checkbox" id="auto-rotate" checked role="switch" />
          </div>
          <div class="light-field">
            <div class="field-label"><label for="glow">星光亮度</label><output for="glow" id="glow-value">${Math.round(CONFIG.bloom.strength * 100)}%</output></div>
            <input id="glow" type="range" min="0" max="1.5" step="0.05" value="${CONFIG.bloom.strength}" aria-label="星光亮度" />
            <div class="range-labels"><span>微光</span><span>璀璨</span></div>
          </div>
          <div class="quality-field field-label"><label for="quality">画面质量</label><select id="quality"><option value="STANDARD">标准</option><option value="LOW">低配</option></select></div>
          <div class="collection-note"><span class="collection-symbol">${star}</span><div><span class="tiny-label">MOMENTS, KEPT CLOSE</span><p><strong id="photo-count">12</strong> 张冬日回忆</p></div></div>
          <p class="panel-footnote">照片仅在本次页面中使用，刷新后重新选择。</p>
        </aside>
        <div class="poem" aria-hidden="true"><span class="poem-line"></span><p>Some moments<br>are a little more <em>golden.</em></p><span class="poem-caption">留住这一刻的温柔</span></div>
        <div class="scene-controls" aria-label="场景预览操作">
          <span class="scene-indicator" aria-live="polite"><i></i><span id="layout-status">圣诞树</span></span>
          <span class="control-divider"></span>
          <button class="layout-toggle" id="toggle-layout" type="button">${scatter}<span>展开回忆</span></button>
          <button class="rotation-button" id="toggle-rotation" type="button" aria-label="暂停自转" aria-pressed="true">${pause}</button>
           <button class="dock-button" id="reset-scene" type="button" title="重置 · R" aria-label="重置场景"><span class="icon">${reset}</span></button>
           <button class="dock-button" id="toggle-panel" type="button" title="面板 · H" aria-label="隐藏设置面板" aria-expanded="true" aria-controls="settings-panel"><span class="icon">${menu}</span></button>
           <button class="dock-button" id="toggle-fullscreen" type="button" title="全屏 · F" aria-label="进入全屏" aria-pressed="false"><span class="icon">${fullscreen}</span></button>
        </div>
        <div class="focus-caption" id="focus-caption" hidden>
          <button type="button" id="previous-photo" aria-label="上一张照片">←</button>
          <div><span id="focus-counter"></span><p id="focus-title"></p></div>
          <button type="button" id="next-photo" aria-label="下一张照片">→</button>
          <button type="button" id="return-photo">返回相册 <kbd>Esc</kbd></button>
        </div>
        <p class="scene-help" id="scene-help">点击照片查看 · 拖动旋转 · 滚轮缩放 · 空格切换形态 · ← → 选图 / Enter 查看</p>
        <footer class="footer"><span>MADE OF LIGHT & LITTLE MEMORIES</span><span class="local-note"><i></i> 本地珍藏 · 冬日相册</span></footer>
        <div class="loading" id="loading" role="status"><div class="loading-star">${star}</div><p id="loading-message">正在点亮你的圣诞树</p><div class="loading-track"><span id="loading-progress"></span></div><span class="loading-caption">A LITTLE MAGIC IS ON ITS WAY</span></div>
        <div class="toast" id="notice" role="status" hidden><span id="notice-message"></span><button id="dismiss-notice" type="button" aria-label="关闭提示">×</button></div>
        <div class="recovery" id="graphics-recovery" role="alert" hidden><p id="recovery-message"></p><button id="reload-scene" type="button">刷新恢复</button></div>
      </main>`;
    this.stage = this.find('#scene');
    this.loader = this.find('#loading');
    this.find('.settings').id = 'settings-panel';
  }

  private find<T extends Element = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  bind(actions: ViewActions) {
    this.boundActions = actions;
    const options = { signal: this.abort.signal };
    const sceneAction = (action: () => void) => { action(); actions.focusCanvas(); };
    this.root.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((button) => {
      button.addEventListener('click', () => sceneAction(() => actions.setLayout(button.dataset.layout as LayoutMode)), options);
    });
    this.find('#toggle-layout').addEventListener('click', () => {
      actions.setLayout(this.state.layout === 'TREE' ? 'SCATTER' : 'TREE');
      actions.focusCanvas();
    }, options);
    this.find<HTMLInputElement>('#auto-rotate').addEventListener('change', (event) => {
      actions.setAutoRotate((event.target as HTMLInputElement).checked);
    }, options);
    this.find('#toggle-rotation').addEventListener('click', () => actions.setAutoRotate(!this.state.autoRotate), options);
    this.find('#reset-scene').addEventListener('click', () => sceneAction(() => actions.reset()), options);
    this.find('#toggle-panel').addEventListener('click', () => sceneAction(() => this.togglePanel()), options);
    this.find('#toggle-fullscreen').addEventListener('click', () => { this.toggleFullscreen(); }, options);
    this.find('#return-photo').addEventListener('click', () => sceneAction(() => actions.returnPhoto()), options);
    this.find('#previous-photo').addEventListener('click', () => sceneAction(() => actions.selectNext(-1)), options);
    this.find('#next-photo').addEventListener('click', () => sceneAction(() => actions.selectNext(1)), options);
    this.find('#choose-photos').addEventListener('click', () => {
      actions.setFilePicker(true); this.find<HTMLInputElement>('#photo-files').click();
    }, options);
    this.find('#photo-files').addEventListener('cancel', () => actions.setFilePicker(false), options);
    this.find<HTMLInputElement>('#photo-files').addEventListener('change', (event) => {
      const input = event.target as HTMLInputElement;
      actions.setFilePicker(false);
      const files = Array.from(input.files ?? []);
      input.value = '';
      if (files.length) actions.importFiles(files);
    }, options);
    this.find('#restore-examples').addEventListener('click', () => actions.restoreExamples(), options);
    this.find('#cancel-import').addEventListener('click', () => actions.cancelImport(), options);
    this.find<HTMLSelectElement>('#quality').addEventListener('change', (event) => {
      actions.setQuality((event.target as HTMLSelectElement).value as QualityMode);
    }, options);
    this.find('#dismiss-notice').addEventListener('click', () => { this.find('#notice').hidden = true; }, options);
    this.find('#reload-scene').addEventListener('click', () => window.location.reload(), options);
    document.addEventListener('fullscreenchange', this.updateFullscreen, options);
    this.find<HTMLInputElement>('#glow').addEventListener('input', (event) => {
      const strength = Number((event.target as HTMLInputElement).value);
      actions.setGlow(strength);
      this.find('#glow-value').textContent = `${Math.round(strength * 100)}%`;
    }, options);
    this.find('.settings').addEventListener('pointerdown', (event) => event.stopPropagation(), options);
  }

  update(state: SceneState) {
    this.state = state;
    this.root.dataset.layout = state.layout;
    this.root.dataset.transitioning = String(state.transitioning);
    this.root.dataset.photoMode = state.photoMode;
    this.root.dataset.selectedId = state.selectedId ?? '';
    this.root.dataset.focusId = state.focusId ?? '';
    this.root.dataset.photoAnimating = String(state.photoAnimating);
    this.root.dataset.quality = state.quality;
    this.root.dataset.panel = String(state.panelVisible);
    this.root.style.setProperty('--panel-space', state.panelVisible ? '326px' : '0px');
    const focused = state.photoMode === 'FOCUS' || state.photoMode === 'RETURNING';
    this.root.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.layout === state.layout));
      button.disabled = focused;
    });
    this.find<HTMLInputElement>('#auto-rotate').checked = state.autoRotate;
    this.find('#photo-count').textContent = String(state.photoCount);
    this.find<HTMLSelectElement>('#quality').value = state.quality;
    this.find<HTMLButtonElement>('#toggle-layout').disabled = focused;
    this.find('#focus-caption').hidden = !focused;
    this.find('#focus-title').textContent = state.focusedTitle;
    this.find('#focus-counter').textContent = `${state.focusedIndex} / ${state.photoCount}`;
    for (const selector of ['#previous-photo', '#next-photo']) {
      this.find<HTMLButtonElement>(selector).disabled = state.photoAnimating || state.photoCount < 2;
    }
    this.find<HTMLButtonElement>('#return-photo').disabled = state.photoMode === 'RETURNING';
    this.find('#scene-help').textContent = focused
      ? '← → 浏览照片 · 点击空白处或按 Esc 返回 · R 重置'
      : state.photoMode === 'HOVER' ? '已选中照片 · 点击或按 Enter 查看 · ← → 切换选择'
        : '点击照片查看 · 拖动旋转 · 滚轮缩放 · 空格切换形态 · ← → 选图 / Enter 查看';
    this.find('.settings').hidden = !state.panelVisible;
    const panelButton = this.find('#toggle-panel');
    panelButton.setAttribute('aria-label', state.panelVisible ? '隐藏设置面板' : '显示设置面板');
    panelButton.setAttribute('aria-expanded', String(state.panelVisible));
    this.find('#layout-status').textContent = state.transitioning
      ? (state.layout === 'TREE' ? '正在汇聚' : '正在散落')
      : (state.layout === 'TREE' ? '圣诞树' : '星光散落');
    this.find('#toggle-layout').innerHTML = `${state.layout === 'TREE' ? scatter : tree}<span>${state.layout === 'TREE' ? '展开回忆' : '汇聚成树'}</span>`;
    const rotationButton = this.find('#toggle-rotation');
    rotationButton.innerHTML = state.autoRotate ? pause : rotate;
    rotationButton.setAttribute('aria-label', state.autoRotate ? '暂停自转' : '开启自转');
    rotationButton.setAttribute('aria-pressed', String(state.autoRotate));
  }

  togglePanel() { this.boundActions?.setPanelVisible(!this.state.panelVisible); }

  async toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (this.root.requestFullscreen) await this.root.requestFullscreen();
      else this.notice('当前浏览器未提供页面全屏，可使用浏览器全屏功能。');
      this.boundActions?.focusCanvas();
    } catch {
      this.notice('全屏请求未完成，请通过页面按钮重试。');
    }
    this.updateFullscreen();
  }

  private readonly updateFullscreen = () => {
    const active = Boolean(document.fullscreenElement);
    const button = this.find('#toggle-fullscreen');
    button.setAttribute('aria-label', active ? '退出全屏' : '进入全屏');
    button.setAttribute('aria-pressed', String(active));
  };

  importing(busy: boolean) {
    this.importBusy = busy;
    this.root.dataset.importing = String(busy);
    for (const selector of ['#choose-photos', '#restore-examples', '#quality']) {
      this.find<HTMLButtonElement>(selector).disabled = busy;
    }
    this.find<HTMLSelectElement>('#quality').disabled = busy || this.changingQuality;
    this.find('#cancel-import').hidden = !busy;
    this.find('#import-progress').hidden = !busy;
    this.find('#import-meter').hidden = !busy;
  }

  importProgress(progress: ImportProgress) {
    this.find('#import-progress').textContent = `处理中 ${progress.completed}/${progress.total} · 成功 ${progress.imported} · 失败 ${progress.failed} · 超量 ${progress.excluded}`;
    this.find<HTMLProgressElement>('#import-meter').value = progress.total ? progress.completed / progress.total * 100 : 0;
  }

  importResult(result: ImportResult) {
    const message = `${result.imported ? `已导入 ${result.imported} 张照片` : '没有有效照片，保留原相册'}${result.failed ? `；${result.failed} 个文件失败` : ''}${result.excluded ? `；达到 24 张上限，跳过 ${result.excluded} 个文件` : ''}。`;
    this.find('#import-details').hidden = false;
    this.find('#import-summary').textContent = message;
    const list = this.find('#import-failures');
    list.replaceChildren(...result.failures.map((failure) => {
      const item = document.createElement('li');
      item.textContent = failure;
      return item;
    }));
    this.notice(message, result.failed > 0 || result.excluded > 0);
  }

  qualityBusy(busy: boolean) {
    this.changingQuality = busy;
    this.find<HTMLSelectElement>('#quality').disabled = busy || this.importBusy;
  }

  loading(done: number, total: number) {
    this.find('#loading-progress').style.width = `${done / total * 100}%`;
    this.find('#loading-message').textContent = `正在收藏冬日片刻 · ${done} / ${total}`;
  }

  ready(failed: number) {
    this.root.dataset.ready = 'true';
    this.loader.classList.add('is-ready');
    this.loader.setAttribute('aria-hidden', 'true');
    if (failed) this.notice(`${failed} 张示例照片未能加载，其余照片已准备好。刷新页面可重试。`);
  }

  notice(message: string, persistent = false) {
    window.clearTimeout(this.noticeTimer);
    const notice = this.find('#notice');
    this.find('#notice-message').textContent = message;
    notice.hidden = false;
    if (!persistent) this.noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 6000);
  }

  graphicsError(message: string) {
    this.find('#graphics-recovery').hidden = false;
    this.find('#recovery-message').textContent = message;
  }

  error(message: string) {
    this.loader.classList.add('has-error');
    this.find('#loading-message').textContent = message;
    const reload = document.createElement('button');
    reload.className = 'retry-button';
    reload.textContent = '刷新重试';
    reload.addEventListener('click', () => window.location.reload(), { signal: this.abort.signal });
    this.loader.append(reload);
  }

  dispose() { this.abort.abort(); window.clearTimeout(this.noticeTimer); }
}
