import { GESTURE_CONFIG as C } from './config';
import type { CameraState, GestureFeedback, GestureFrame, Point } from './types';

const edges = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const poseNames = { UNKNOWN: '等待动作', POINT: '指向', PINCH: '捏合', OPEN: '张掌', FIST: '握拳' };

export class GestureView {
  readonly video: HTMLVideoElement;
  private readonly panel: HTMLElement;
  private readonly cursor: HTMLElement;
  private readonly abort = new AbortController();
  private readonly status: HTMLElement;
  private readonly action: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly preview: HTMLElement;
  private readonly skeleton: SVGSVGElement;
  private readonly bones: SVGPolylineElement[] = [];
  private previewSize = '';
  private previewVisible = true;

  constructor(private readonly root: HTMLElement, toggle: () => void, saveDiagnostics: () => void) {
    this.panel = document.createElement('section');
    this.panel.className = 'gesture-panel'; this.panel.setAttribute('aria-label', '手势控制');
    this.panel.innerHTML = `<div class="gesture-heading"><span>✧ 手势控制</span><button id="toggle-gesture" type="button" aria-pressed="false">开启手势</button></div>
      <p class="gesture-privacy">摄像头画面仅用于本机识别，不录制、不上传。</p>
      <p id="gesture-status" role="status">手势未开启 · 可直接使用键鼠</p>
      <div class="gesture-live" hidden><span class="camera-light"></span><span id="gesture-action">等待动作</span><button id="toggle-gesture-preview" type="button" aria-expanded="true">隐藏预览</button></div>
      <div class="gesture-preview" hidden><video id="gesture-video" muted autoplay playsinline aria-label="镜像摄像头预览"></video>
        <svg id="gesture-skeleton" viewBox="0 0 640 480" aria-hidden="true" preserveAspectRatio="xMidYMid meet"><rect class="gesture-active-area" x="64" y="48" width="512" height="384" /></svg>
        <span class="preview-caption">镜像预览 · 手掌完整入框</span></div>
      <div class="gesture-guide" hidden><span>🖐 展开后平移旋转</span><span>拇指与食指分开呈 C 形，移动光标选图</span><span>出现“已选中” → 🤏 捏住查看</span><span>也可伸食指、其余三指收起选图</span><span>松开归位 · ✊ 收拢后平移转树</span></div>
      <details class="gesture-help"><summary>识别后没有反应？</summary><p>保持动作3秒后保存诊断，仅含判定数值与状态，不含摄像头画面。</p><button id="save-gesture-diagnostics" type="button">保存诊断</button><span> ${C.version}</span></details>`;
    root.querySelector('.album')!.append(this.panel);
    this.cursor = document.createElement('div'); this.cursor.className = 'gesture-cursor'; this.cursor.hidden = true;
    this.cursor.innerHTML = '<i></i><span></span>'; this.cursor.setAttribute('aria-hidden', 'true');
    root.querySelector('.album')!.append(this.cursor);
    this.video = this.panel.querySelector('video')!;
    this.status = this.panel.querySelector('#gesture-status')!;
    this.action = this.panel.querySelector('#gesture-action')!;
    this.button = this.panel.querySelector('#toggle-gesture')!;
    this.preview = this.panel.querySelector('.gesture-preview')!;
    this.skeleton = this.panel.querySelector('svg')!;
    const options = { signal: this.abort.signal };
    this.button.addEventListener('click', toggle, options);
    this.panel.querySelector('#save-gesture-diagnostics')!.addEventListener('click', saveDiagnostics, options);
    this.panel.querySelector('#toggle-gesture-preview')!.addEventListener('click', (event) => {
      this.previewVisible = !this.previewVisible; this.preview.hidden = !this.previewVisible;
      const button = event.currentTarget as HTMLButtonElement;
      button.textContent = this.previewVisible ? '隐藏预览' : '显示预览';
      button.setAttribute('aria-expanded', String(this.previewVisible));
    }, options);
  }

  state(state: CameraState, message: string) {
    const live = state === 'RUNNING';
    this.root.dataset.gestureState = state;
    this.panel.dataset.state = state;
    this.status.textContent = message;
    this.button.textContent = state === 'STARTING' ? '取消启动' : live ? '关闭手势'
      : state === 'PAUSED' ? '恢复手势' : state === 'ERROR' ? '重试手势' : '开启手势';
    this.button.setAttribute('aria-pressed', String(live || state === 'STARTING'));
    this.panel.querySelector<HTMLElement>('.gesture-live')!.hidden = !live;
    this.panel.querySelector<HTMLElement>('.gesture-guide')!.hidden = !live;
    this.preview.hidden = !live || !this.previewVisible;
    if (!live) {
      this.cursor.hidden = true;
      for (const bone of this.bones) bone.remove();
      this.bones.length = 0;
    }
  }

  feedback(value: GestureFeedback) {
    if (this.root.dataset.gestureTracking !== value.tracking) this.root.dataset.gestureTracking = value.tracking;
    if (this.root.dataset.gesturePose !== value.pose) this.root.dataset.gesturePose = value.pose;
    const action = `${poseNames[value.pose]} · ${value.tracking === 'TRACKING' ? '已追踪' : value.tracking === 'ACQUIRING' ? '捕获中' : '等待手部'}`;
    if (this.action.textContent !== action) this.action.textContent = action;
    if (this.status.textContent !== value.message) this.status.textContent = value.message;
    const point = value.cursor;
    this.cursor.hidden = !point;
    if (point) {
      const rect = this.root.getBoundingClientRect();
      this.cursor.style.left = `${point.x - rect.left}px`; this.cursor.style.top = `${point.y - rect.top}px`;
      this.cursor.style.setProperty('--dwell', `${point.progress * 360}deg`);
      this.cursor.dataset.candidate = String(point.candidate); this.cursor.dataset.holding = String(point.holding);
      this.cursor.querySelector('span')!.textContent = point.holding ? '捏住查看' : point.candidate ? '捏合确认' : '指向照片';
    }
  }

  frame(frame: GestureFrame) {
    if (this.preview.hidden) return;
    const size = `${frame.width}/${frame.height}`;
    if (this.previewSize !== size) {
      this.previewSize = size;
      this.skeleton.setAttribute('viewBox', `0 0 ${frame.width} ${frame.height}`);
      this.preview.style.aspectRatio = size;
      const a = C.activeArea, area = this.skeleton.querySelector('rect')!;
      for (const [key, value] of Object.entries({ x: a.left * frame.width, y: a.top * frame.height,
        width: (a.right - a.left) * frame.width, height: (a.bottom - a.top) * frame.height })) area.setAttribute(key, String(value));
    }
    let used = 0;
    for (const hand of frame.hands) {
      for (const edge of edges) {
        if (edge.some((i) => !hand.landmarks[i] || !Number.isFinite(hand.landmarks[i].x) || !Number.isFinite(hand.landmarks[i].y))) continue;
        let line = this.bones[used++];
        if (!line) {
          line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
          line.classList.add('hand-bone'); this.bones.push(line); this.skeleton.append(line);
        }
        line.removeAttribute('display');
        line.setAttribute('points', edge.map((i) => `${hand.landmarks[i].x * frame.width},${hand.landmarks[i].y * frame.height}`).join(' '));
      }
    }
    for (let i = used; i < this.bones.length; i++) this.bones[i].setAttribute('display', 'none');
  }

  map(point: Point, canvas: HTMLCanvasElement): Point | null {
    const rect = canvas.getBoundingClientRect();
    const settings = this.root.querySelector<HTMLElement>('.settings')!;
    const right = !settings.hidden && rect.width >= 1000 ? settings.getBoundingClientRect().left - 18 : rect.right - 24;
    const top = Math.max(rect.top + 145, this.root.querySelector('.masthead')!.getBoundingClientRect().bottom + 15);
    const bottom = this.root.querySelector('.scene-controls')!.getBoundingClientRect().top - 20;
    const left = rect.left + 24;
    if (right <= left || bottom <= top) return null;
    const result = { x: left + point.x * (right - left), y: top + point.y * (bottom - top) };
    // Include non-interactive titles and overlays in hit exclusion, even if their
    // CSS uses pointer-events:none. The moving gesture cursor is intentionally excluded.
    for (const selector of ['.settings', '.brand', '.masthead', '.gesture-panel', '.scene-controls', '.focus-caption', '.footer', '.recovery', '.toast']) {
      const element = this.root.querySelector<HTMLElement>(selector)!;
      if (element.hidden) continue;
      const box = element.getBoundingClientRect();
      if (result.x >= box.left && result.x <= box.right && result.y >= box.top && result.y <= box.bottom) return null;
    }
    return result;
  }

  dispose() { this.abort.abort(); this.panel.remove(); this.cursor.remove(); }
}
