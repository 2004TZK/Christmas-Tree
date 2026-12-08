import {
  ACESFilmicToneMapping, AmbientLight, CanvasTexture, DirectionalLight, Group,
  MathUtils, PerspectiveCamera, PMREMGenerator, Scene, SRGBColorSpace, Vector2,
  WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG } from '../config';
import type { LayoutMode } from '../config';
import type { LoadedPhoto } from '../types';
import { Ornaments } from './ornaments';
import { TreeParticles } from './particles';
import { PhotoCards } from './photo-cards';
import { Snowfall } from './snow';

export interface SceneState {
  layout: LayoutMode;
  autoRotate: boolean;
  transitioning: boolean;
  photoCount: number;
}

export class ChristmasScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CONFIG.camera.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
  private readonly subject = new Group();
  private readonly particles = new TreeParticles();
  private readonly ornaments = new Ornaments();
  private readonly snow = new Snowfall();
  private readonly photos: PhotoCards;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly output: OutputPass;
  private readonly environment;
  private readonly background: CanvasTexture;
  private readonly resizeObserver: ResizeObserver;
  private layout: LayoutMode = 'TREE';
  private progress = 0;
  private velocity = 0;
  private autoRotate = true;
  private rotationPaused = false;
  private transitioning = false;
  private time = 0;
  private previousTime = 0;
  private animationId = 0;
  private disposed = false;

  constructor(
    private readonly container: HTMLElement,
    photos: LoadedPhoto[],
    private readonly onStateChange: (state: SceneState) => void,
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = CONFIG.renderer.exposure;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.renderer.maxPixelRatio));
    this.renderer.domElement.setAttribute('aria-label', '金色粒子圣诞树与默认照片相册');
    this.renderer.domElement.setAttribute('role', 'img');
    this.container.append(this.renderer.domElement);

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(440, 440, 30, 512, 512, 720);
    gradient.addColorStop(0, '#153858');
    gradient.addColorStop(0.55, '#0a2340');
    gradient.addColorStop(1, '#040e20');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 1024, 1024);
    this.background = new CanvasTexture(canvas);
    this.background.colorSpace = SRGBColorSpace;
    this.scene.background = this.background;

    const generator = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = generator.fromScene(room, 0.04);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.65;
    room.dispose();
    generator.dispose();
    const key = new DirectionalLight('#fff0cc', 2.1);
    key.position.set(-4, 6, 9);
    const fill = new DirectionalLight('#90bdec', 1.2);
    fill.position.set(7, 2, -3);
    this.scene.add(new AmbientLight('#d6e5ff', 0.65), key, fill);

    this.photos = new PhotoCards(photos);
    this.subject.add(this.particles.points, this.ornaments.group, this.photos.group);
    this.subject.name = 'christmas-subject';
    this.scene.add(this.subject, this.snow.points);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(1, 1),
      CONFIG.bloom.strength, CONFIG.bloom.radius, CONFIG.bloom.threshold);
    this.composer.addPass(this.bloom);
    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.resize();
    this.emitState();
    this.animationId = requestAnimationFrame(this.animate);
  }

  get state(): SceneState {
    return { layout: this.layout, autoRotate: this.autoRotate,
      transitioning: this.transitioning, photoCount: this.photos.cards.length };
  }

  setLayout(layout: LayoutMode) {
    if (this.layout === layout) return;
    this.layout = layout;
    this.transitioning = true;
    // Keep both position and velocity when the target changes mid-flight.
    this.emitState();
  }

  setAutoRotate(enabled: boolean) {
    this.autoRotate = enabled;
    this.emitState();
  }

  setRotationPaused(paused: boolean) { this.rotationPaused = paused; }

  setGlow(strength: number) {
    this.bloom.strength = MathUtils.clamp(strength, 0, 1.5);
  }

  private emitState() { this.onStateChange(this.state); }

  private readonly resize = () => {
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    const panelSpace = width >= 1000 ? 290 : 0;
    this.camera.aspect = width / height;
    const fov = MathUtils.degToRad(CONFIG.camera.fov);
    const safeHeight = Math.max(height * 0.5, height - 270);
    const verticalDistance = 12.8 / (2 * Math.tan(fov / 2)) * height / safeHeight;
    const horizontalDistance = 15 / (2 * Math.tan(fov / 2) * (width - panelSpace) / height);
    this.camera.position.set(0, 0.25, Math.max(CONFIG.camera.distance, verticalDistance, horizontalDistance));
    this.camera.lookAt(0, 0.25, 0);
    this.camera.setViewOffset(width, height, panelSpace / 2, -10, width, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    const scale = height * this.renderer.getPixelRatio() / (2 * Math.tan(fov / 2));
    this.particles.resize(scale);
    this.snow.resize(scale);
  };

  private readonly onVisibilityChange = () => {
    this.previousTime = 0;
    if (document.hidden) {
      cancelAnimationFrame(this.animationId);
    } else if (!this.disposed) {
      this.animationId = requestAnimationFrame(this.animate);
    }
  };

  private readonly animate = (timestamp: number) => {
    if (this.disposed) return;
    const delta = this.previousTime ? Math.min((timestamp - this.previousTime) / 1000, CONFIG.animation.maxDelta) : 0;
    this.previousTime = timestamp;
    this.time += delta;
    if (this.transitioning) {
      const target = this.layout === 'TREE' ? 0 : 1;
      const omega = 8 / CONFIG.animation.transition;
      const displacement = this.progress - target;
      const c = this.velocity + omega * displacement;
      const decay = Math.exp(-omega * delta);
      this.progress = target + (displacement + c * delta) * decay;
      this.velocity = (this.velocity - omega * c * delta) * decay;
      if (Math.abs(this.progress - target) < 0.003 && Math.abs(this.velocity) < 0.02) {
        this.progress = target;
        this.velocity = 0;
        this.transitioning = false;
        this.emitState();
      }
    }
    if (this.autoRotate && !this.rotationPaused) this.subject.rotation.y += delta * CONFIG.animation.autoRotate;
    this.particles.update(this.progress, this.time);
    this.ornaments.update(this.progress, this.time);
    this.photos.update(this.progress, this.time);
    this.snow.update(this.time);
    this.composer.render();
    this.animationId = requestAnimationFrame(this.animate);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.animationId);
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.particles.dispose();
    this.ornaments.dispose();
    this.snow.dispose();
    this.photos.dispose();
    this.background.dispose();
    this.environment.dispose();
    this.bloom.dispose();
    this.output.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
