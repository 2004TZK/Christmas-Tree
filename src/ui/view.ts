import { CONFIG } from '../config';
import type { LayoutMode } from '../config';
import type { SceneState } from '../scene/christmas-scene';

const star = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 2 2.6 6.8L22 12l-7.4 3.2L12 22l-2.6-6.8L2 12l7.4-3.2L12 2Z" stroke="currentColor" stroke-width="1.1"/><path d="M12 7v10M7 12h10" stroke="currentColor" stroke-width=".6"/></svg>';
const tree = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 3 5 6h-3l5 6h-4l5 5H4l5-5H5l5-6H7l5-6Z" stroke="currentColor" stroke-linejoin="round" stroke-width="1.2"/></svg>';
const scatter = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 9-5-5m11 5 5-5M9 15l-5 5m11-5 5 5M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const rotate = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1.1 6.2M20 4v6h-6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const pause = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6v12M15 6v12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

export interface ViewActions {
  setLayout: (layout: LayoutMode) => void;
  setAutoRotate: (enabled: boolean) => void;
  setGlow: (strength: number) => void;
}

export class AlbumView {
  readonly stage: HTMLElement;
  private readonly loader: HTMLElement;
  private readonly abort = new AbortController();
  private state: SceneState = { layout: 'TREE', autoRotate: true, transitioning: false, photoCount: 0 };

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
          <div class="panel-heading"><span class="tiny-label">THE LITTLE DETAILS</span><span class="panel-star">✧</span></div>
          <h2>布置你的冬日</h2>
          <div class="field-label"><span>场景形态</span><span class="field-note">ARRANGEMENT</span></div>
          <div class="segmented" role="group" aria-label="场景形态">
            <button type="button" data-layout="TREE" aria-pressed="true">${tree}<span>圣诞树</span></button>
            <button type="button" data-layout="SCATTER" aria-pressed="false">${scatter}<span>星光散落</span></button>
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
          <div class="collection-note"><span class="collection-symbol">${star}</span><div><span class="tiny-label">MOMENTS, KEPT CLOSE</span><p><strong id="photo-count">12</strong> 张冬日回忆</p></div></div>
          <p class="panel-footnote">愿平凡的日子，也有值得收藏的光。</p>
        </aside>
        <div class="poem" aria-hidden="true"><span class="poem-line"></span><p>Some moments<br>are a little more <em>golden.</em></p><span class="poem-caption">留住这一刻的温柔</span></div>
        <div class="scene-controls" aria-label="场景预览操作">
          <span class="scene-indicator" aria-live="polite"><i></i><span id="layout-status">圣诞树</span></span>
          <span class="control-divider"></span>
          <button class="layout-toggle" id="toggle-layout" type="button">${scatter}<span>展开回忆</span></button>
          <button class="rotation-button" id="toggle-rotation" type="button" aria-label="暂停自转" aria-pressed="true">${pause}</button>
        </div>
        <footer class="footer"><span>MADE OF LIGHT & LITTLE MEMORIES</span><span class="local-note"><i></i> 本地珍藏 · 冬日相册</span></footer>
        <div class="loading" id="loading" role="status"><div class="loading-star">${star}</div><p id="loading-message">正在点亮你的圣诞树</p><div class="loading-track"><span id="loading-progress"></span></div><span class="loading-caption">A LITTLE MAGIC IS ON ITS WAY</span></div>
        <div class="toast" id="notice" role="status" hidden></div>
      </main>`;
    this.stage = this.find('#scene');
    this.loader = this.find('#loading');
  }

  private find<T extends Element = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  bind(actions: ViewActions) {
    const options = { signal: this.abort.signal };
    this.root.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((button) => {
      button.addEventListener('click', () => actions.setLayout(button.dataset.layout as LayoutMode), options);
    });
    this.find('#toggle-layout').addEventListener('click', () => {
      actions.setLayout(this.state.layout === 'TREE' ? 'SCATTER' : 'TREE');
    }, options);
    this.find<HTMLInputElement>('#auto-rotate').addEventListener('change', (event) => {
      actions.setAutoRotate((event.target as HTMLInputElement).checked);
    }, options);
    this.find('#toggle-rotation').addEventListener('click', () => actions.setAutoRotate(!this.state.autoRotate), options);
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
    this.root.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.layout === state.layout));
    });
    this.find<HTMLInputElement>('#auto-rotate').checked = state.autoRotate;
    this.find('#photo-count').textContent = String(state.photoCount);
    this.find('#layout-status').textContent = state.transitioning
      ? (state.layout === 'TREE' ? '正在汇聚' : '正在散落')
      : (state.layout === 'TREE' ? '圣诞树' : '星光散落');
    this.find('#toggle-layout').innerHTML = `${state.layout === 'TREE' ? scatter : tree}<span>${state.layout === 'TREE' ? '展开回忆' : '汇聚成树'}</span>`;
    const rotationButton = this.find('#toggle-rotation');
    rotationButton.innerHTML = state.autoRotate ? pause : rotate;
    rotationButton.setAttribute('aria-label', state.autoRotate ? '暂停自转' : '开启自转');
    rotationButton.setAttribute('aria-pressed', String(state.autoRotate));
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

  notice(message: string) {
    const notice = this.find('#notice');
    notice.textContent = message;
    notice.hidden = false;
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

  dispose() { this.abort.abort(); }
}
