import { AmbientLight, DirectionalLight, Group, MathUtils, PerspectiveCamera, Raycaster, Scene,
  Vector2, WebGLRenderer } from 'three';
import { Ornaments } from '../scene/ornaments';
import { TreeParticles } from '../scene/particles';
import { Snowfall } from '../scene/snow';
import { PhotoCards } from '../scene/photo-cards';
import { decodeTexture } from '../photos/images';
import type { LoadedPhoto } from '../types';
import { FrameMonitor, profiles, renderRatio } from './quality';
import type { Renderer } from './fallback';

export function create3D(canvas: HTMLCanvasElement, context: WebGL2RenderingContext,
  slow: (action: 'economy' | 'suggest') => void, failed: () => void): Renderer {
  const gl = new WebGLRenderer({ canvas, context, alpha: true, antialias: false });
  const scene = new Scene(), subject = new Group(), camera = new PerspectiveCamera(38, 1, 0.1, 300);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lights = new TreeParticles(profiles.normal.particles, 'direct');
  const snow = new Snowfall(reduced ? 0 : profiles.normal.snow);
  const ornaments = new Ornaments();
  const sun = new DirectionalLight('#ffe5a9', 4);
  sun.position.set(3, 6, 8);
  let cards = new PhotoCards([]);
  subject.add(lights.points, ornaments.group, cards.group);
  scene.add(subject, snow.points, new AmbientLight('#fff3d6', 2.8), sun);
  const monitor = new FrameMonitor();
  let economy = false, dragging = false, paused = true, disposed = false, suggested = false;
  let version = 0, progress = 0, target = 0, factor = 1, time = 0, resume = 0;
  let previous = 0, deadline = 0, animation = 0;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    monitor.reset();
    camera.aspect = w/h;
    const mode = economy ? 'economy' : 'normal';
    const profile = profiles[mode];
    lights.setCount(profile.particles);
    snow.setCount(reduced ? 0 : profile.snow);
    gl.setDrawingBufferSize(w, h, renderRatio(w, h, devicePixelRatio, mode));
    const scale = canvas.height / (2*Math.tan(camera.fov*Math.PI/360));
    lights.resize(scale*1.8);
    snow.resize(scale);
    camera.updateProjectionMatrix();
  }
  function draw(now: number) {
    if (disposed || paused) return;
    animation = requestAnimationFrame(draw);
    if (now + 0.5 < deadline) return;
    const step = 1000/(economy ? profiles.economy : profiles.normal).fps;
    deadline = Math.max(deadline + step, now + (now-deadline >= step ? step : 0));
    const dt = previous ? (now-previous)/1000 : 0;
    previous = now;
    time += Math.min(dt, 0.05);
    progress = MathUtils.damp(progress, target, 5, Math.min(dt, 0.25));
    if (Math.abs(progress-target)<0.001) progress = target;
    if (!reduced && !dragging && time > resume) subject.rotation.y += Math.min(dt, 0.05)*0.075;
    const extent = Math.max(6.65, (4.95+progress*2.35)/camera.aspect);
    camera.position.set(0, 0.42, (extent/Math.tan(camera.fov*Math.PI/360)+1.65)*factor);
    lights.update(progress, time);
    snow.update(time);
    ornaments.update(progress, time);
    cards.update(progress, time);
    try { gl.render(scene, camera); }
    catch { failed(); return; }
    if (!suggested) {
      const action = monitor.sample(now, economy);
      if (action === 'suggest') suggested = true;
      if (action) slow(action);
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    get transitioning() { return target !== progress; },
    async apply(work, layout) {
      const token = ++version;
      target = layout === 'SCATTER' ? 1 : 0;
      const photos = work?.photos ?? [];
      if (photos.length === cards.cards.length && photos.every((p,i) => cards.cards[i].id === p.id)) return;
      const loaded: LoadedPhoto[] = [];
      try {
        for (const p of photos) {
          const source = { id: p.id, filename: '', url: '', title: '', blob: p.preview };
          const { texture } = await decodeTexture(source, 256);
          loaded.push({ ...source, texture, width: p.width, height: p.height });
          if (token !== version) return;
        }
        const next = new PhotoCards(loaded);
        subject.remove(cards.group);
        cards.dispose();
        cards = next;
        subject.add(cards.group);
        loaded.length = 0;
        monitor.reset();
      } finally { loaded.forEach(p => p.texture.dispose()); }
    },
    hit(x,y) {
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(2*x/canvas.clientWidth-1, 1-2*y/canvas.clientHeight), camera);
      const hit = ray.intersectObject(cards.group, true)[0];
      return hit ? cards.cards.findIndex(c => c.group === hit.object.parent) : -1;
    },
    rotate(x,y) {
      subject.rotation.y += x*0.006;
      subject.rotation.x = MathUtils.clamp(subject.rotation.x + y*0.006, -0.55, 0.55);
    },
    dragging(active) { dragging = active; resume = time + 1.2; },
    zoom(delta) { factor = MathUtils.clamp(factor*Math.exp(MathUtils.clamp(delta,-200,200)*0.0015),0.78,1.6); },
    economy(enabled) { economy = enabled; resize(); },
    pause(value) {
      if (paused === value || disposed) return;
      paused = value;
      cancelAnimationFrame(animation);
      monitor.reset();
      previous = deadline = 0;
      if (!paused) animation = requestAnimationFrame(draw);
    },
    dispose() {
      disposed = true;
      version++;
      cancelAnimationFrame(animation);
      observer.disconnect();
      cards.dispose();
      lights.dispose();
      ornaments.dispose();
      snow.dispose();
      gl.dispose();
      if (!context.isContextLost()) gl.forceContextLoss();
    },
  };
}
