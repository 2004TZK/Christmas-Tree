import { GESTURE_CONFIG as C } from './config';

export function cameraError(error: unknown, mobile = false): string {
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError': case 'SecurityError':
      if (mobile) return '未获得摄像头权限，请在手机设置中允许微信或浏览器使用摄像头后重试。';
      return '摄像头权限被拒绝或受系统策略限制。请在地址栏的站点权限和 Windows 隐私设置中允许摄像头，再点击重试。';
    case 'NotFoundError': return '未找到摄像头。请连接摄像头，再点击重试。';
    case 'NotReadableError': case 'AbortError': return '摄像头被占用、断开或无法读取。请关闭其他使用摄像头的程序并检查连接，再点击重试。';
    case 'OverconstrainedError': return '摄像头不支持当前采集设置，请检查设备后重试。';
    default: return error instanceof Error ? error.message : '摄像头未能启动，请检查设备及浏览器权限后重试。';
  }
}

export class GestureCamera {
  private generation = 0;
  private stream: MediaStream | null = null;
  private listeners?: AbortController;
  constructor(readonly video: HTMLVideoElement, private readonly disconnected: () => void) {
    video.muted = true; video.autoplay = true; video.playsInline = true;
  }

  async start(mobile = false): Promise<boolean> {
    this.stop();
    const generation = this.generation;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      if (mobile) throw new Error(window.isSecureContext
        ? '当前浏览器无法访问摄像头，请用系统浏览器打开，或继续触摸操作。'
        : '手机摄像头需要 HTTPS 链接，当前页面可继续触摸操作。');
      throw new Error('摄像头需要安全上下文，请使用 localhost / 127.0.0.1 本地服务或 HTTPS 打开页面。');
    }
    const profile = mobile ? C.mobileCamera : C.camera;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { width: { ideal: profile.width }, height: { ideal: profile.height },
        frameRate: { ideal: profile.fps, max: profile.fps }, facingMode: 'user' } });
    if (generation !== this.generation) { stream.getTracks().forEach((track) => track.stop()); return false; }
    this.stream = stream;
    this.listeners = new AbortController();
    stream.getVideoTracks().forEach((track) => track.addEventListener('ended', this.disconnected, { signal: this.listeners!.signal }));
    this.video.srcObject = stream;
    try { await this.video.play(); } catch (error) {
      if (generation !== this.generation) return false;
      this.stop(); throw error;
    }
    return generation === this.generation;
  }

  get settings() { return this.stream?.getVideoTracks()[0]?.getSettings() ?? null; }

  stop() {
    this.generation++;
    this.listeners?.abort(); this.listeners = undefined;
    this.stream?.getTracks().forEach((track) => track.stop()); this.stream = null;
    this.video.pause(); this.video.srcObject = null;
  }
}
