import { GESTURE_CONFIG as C } from './config';
import type { CameraState, GestureFeedback, GestureFrame } from './types';

const edges = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const poseNames = { UNKNOWN: '等待动作', PINCH: '捏合', OPEN: '张掌', FIST: '握拳' };

export class GestureView {
  readonly video: HTMLVideoElement;
  private readonly panel: HTMLElement;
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
      this.panel.innerHTML = `<div class="gesture-heading"><span><b class="gesture-mark">GESTURE</b> 手势控制</span><button id="toggle-gesture" type="button" aria-pressed="false">开启手势</button></div>
      <p class="gesture-privacy">摄像头画面仅用于本机识别，不录制、不上传。</p>
      <p id="gesture-status" role="status">手势未开启 · 可直接使用键鼠</p>
      <div class="gesture-live" hidden><span class="camera-light"></span><span id="gesture-action">等待动作</span><button id="toggle-gesture-preview" type="button" aria-expanded="true">隐藏预览</button></div>
      <div class="gesture-preview" hidden><video id="gesture-video" muted autoplay playsinline aria-label="镜像摄像头预览"></video>
        <svg id="gesture-skeleton" viewBox="0 0 640 480" aria-hidden="true" preserveAspectRatio="xMidYMid meet"><rect class="gesture-active-area" x="64" y="48" width="512" height="384" /></svg>
        <span class="preview-caption">镜像预览 · 手掌完整入框</span></div>
       <div class="gesture-guide" hidden><span><b class="gesture-key">PINCH</b> 捏合一次打开下一张照片</span><span>保持查看 · 松开归位 · 再捏合下一张</span><span><b class="gesture-key">OPEN</b> 张掌展开并平移旋转</span><span><b class="gesture-key">FIST</b> 握拳收拢并平移旋转树形</span></div>
      <details class="gesture-help"><summary>识别后没有反应？</summary><p>保持动作3秒后保存诊断，仅含判定数值与状态，不含摄像头画面。</p><button id="save-gesture-diagnostics" type="button">保存诊断</button><span> ${C.version}</span></details>`;
    root.querySelector('.album')!.append(this.panel);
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

  dispose() { this.abort.abort(); this.panel.remove(); }
}
