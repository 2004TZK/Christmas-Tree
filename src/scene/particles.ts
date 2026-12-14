import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial,
} from 'three';
import { CONFIG } from '../config';
import { createAnchors, seededRandom } from './layouts';

export class TreeParticles {
  readonly points: Points<BufferGeometry, ShaderMaterial>;

  constructor(count: number = CONFIG.particles.count, output: 'bloom' | 'direct' = 'bloom') {
    const anchors = createAnchors(count, CONFIG.particles.seed, 'light');
    const random = seededRandom(CONFIG.particles.seed + 1);
    const tree = new Float32Array(count * 3);
    const scatter = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const gold = new Color(CONFIG.colors.gold);
    const champagne = new Color(CONFIG.colors.champagne);

    anchors.forEach((anchor, index) => {
      // A brighter spiral sits around the volume of finer lights.
      if (index % 5 === 0) {
        const height = index / count;
        const angle = height * Math.PI * 2 * 6;
        const radius = CONFIG.tree.radius * (1 - height) + 0.035;
        anchor.tree.set(Math.cos(angle) * radius,
          CONFIG.tree.bottom + height * CONFIG.tree.height, Math.sin(angle) * radius);
      }
      anchor.tree.toArray(tree, index * 3);
      anchor.scatter.toArray(scatter, index * 3);
      gold.clone().lerp(champagne, random()).toArray(colors, index * 3);
      sizes[index] = random() > 0.96 ? 0.12 + random() * 0.1 : 0.022 + random() * 0.047;
      phases[index] = anchor.phase;
    });

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(tree, 3));
    geometry.setAttribute('aScatter', new BufferAttribute(scatter, 3));
    geometry.setAttribute('aColor', new BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new BufferAttribute(phases, 1));
    const material = new ShaderMaterial({
      defines: output === 'direct' ? { DIRECT_LIGHTS: 1 } : {},
      uniforms: {
        uProgress: { value: 0 }, uTime: { value: 0 }, uScale: { value: 1000 },
      },
      vertexShader: `
        attribute vec3 aScatter;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;
        uniform float uProgress;
        uniform float uTime;
        uniform float uScale;
        varying vec3 vColor;
        varying float vBrightness;
        void main() {
          float t = clamp(uProgress + sin(aPhase) * 0.055 * sin(uProgress * 3.14159265), 0.0, 1.0);
          t = t * t * (3.0 - 2.0 * t);
          vec3 p = mix(position, aScatter, t);
          p.x += sin(uTime * 0.38 + aPhase) * 0.045;
          p.y += sin(uTime * 0.55 + aPhase) * 0.055;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          #ifdef DIRECT_LIGHTS
            gl_PointSize = clamp(aSize * uScale / -mv.z, 3.0, 48.0);
          #else
            gl_PointSize = clamp(aSize * uScale / -mv.z, 1.0, 24.0);
          #endif
          vColor = aColor;
          vBrightness = 0.8 + 0.2 * sin(uTime * 0.85 + aPhase);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vBrightness;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          #ifdef DIRECT_LIGHTS
          // A defined centre with a narrow, antialiased edge and a faint warm halo.
          float edge = clamp(fwidth(r) * 0.5, 0.03, 0.28);
          float core = 1.0 - smoothstep(0.31 - edge, 0.31 + edge, r);
          float halo = 0.25 * exp(-5.0 * r * r);
          gl_FragColor = vec4(vColor * (1.5 + core) * vBrightness, core * 0.82 + halo);
          #else
          float core = exp(-r * r * 9.0);
          float halo = pow(1.0 - r, 2.0);
          gl_FragColor = vec4(vColor * (1.7 + core * 2.7) * vBrightness, (core + halo * 0.35) * 0.9);
          #endif
        }
      `,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.name = 'golden-tree-lights';
  }

  update(progress: number, time: number) {
    this.points.material.uniforms.uProgress.value = progress;
    this.points.material.uniforms.uTime.value = time;
  }

  resize(projectionScale: number) {
    this.points.material.uniforms.uScale.value = projectionScale;
  }

  setCount(count: number) { this.points.geometry.setDrawRange(0, count); }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
