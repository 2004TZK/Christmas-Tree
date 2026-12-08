import {
  BoxGeometry, Color, DynamicDrawUsage, ExtrudeGeometry, Group, InstancedMesh,
  Mesh, MeshStandardMaterial, Object3D, Shape, SphereGeometry,
} from 'three';
import { CONFIG } from '../config';
import type { LayoutAnchor } from '../types';
import { createAnchors, layoutProgress, seededRandom } from './layouts';

interface OrnamentBatch {
  mesh: InstancedMesh;
  anchors: LayoutAnchor[];
  sizes: number[];
}

export class Ornaments {
  readonly group = new Group();
  private readonly batches: OrnamentBatch[] = [];
  private readonly dummy = new Object3D();
  private readonly star: Mesh<ExtrudeGeometry, MeshStandardMaterial>;

  constructor() {
    const random = seededRandom(CONFIG.ornaments.seed);
    const material = new MeshStandardMaterial({ metalness: 0.76, roughness: 0.26 });
    const definitions = [
      { count: CONFIG.ornaments.balls, geometry: new SphereGeometry(1, 16, 12), prefix: 'bauble' },
      { count: CONFIG.ornaments.cubes, geometry: new BoxGeometry(1.4, 1.4, 1.4), prefix: 'gift' },
    ];
    for (const definition of definitions) {
      const mesh = new InstancedMesh(definition.geometry, material, definition.count);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      const anchors = createAnchors(definition.count, CONFIG.ornaments.seed + definition.count,
        definition.prefix, true);
      const sizes = anchors.map((_, index) => {
        mesh.setColorAt(index, new Color(random() < 0.32 ? CONFIG.colors.red : CONFIG.colors.gold));
        return 0.075 + random() * 0.13;
      });
      this.batches.push({ mesh, anchors, sizes });
      this.group.add(mesh);
    }
    const shape = new Shape();
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI / 2 + i * Math.PI / 5;
      const radius = i % 2 === 0 ? 0.43 : 0.2;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const geometry = new ExtrudeGeometry(shape, {
      depth: 0.08, bevelEnabled: true, bevelSegments: 2, steps: 1,
      bevelSize: 0.025, bevelThickness: 0.025,
    });
    geometry.center();
    this.star = new Mesh(geometry, new MeshStandardMaterial({
      color: '#e7be65', metalness: 0.62, roughness: 0.2,
      emissive: '#ffd578', emissiveIntensity: 0.75,
    }));
    this.star.position.y = CONFIG.tree.bottom + CONFIG.tree.height + 0.45;
    this.star.name = 'tree-top-star';
    this.group.add(this.star);
    this.update(0, 0);
  }

  update(progress: number, time: number) {
    for (const batch of this.batches) {
      batch.anchors.forEach((anchor, index) => {
        const t = layoutProgress(progress, anchor.phase);
        this.dummy.position.lerpVectors(anchor.tree, anchor.scatter, t);
        this.dummy.position.y += Math.sin(time * 0.5 + anchor.phase) * 0.035;
        this.dummy.rotation.set(anchor.phase * 0.2 + time * 0.04, anchor.phase + time * 0.06, anchor.phase * 0.3);
        this.dummy.scale.setScalar(batch.sizes[index]);
        this.dummy.updateMatrix();
        batch.mesh.setMatrixAt(index, this.dummy.matrix);
      });
      batch.mesh.instanceMatrix.needsUpdate = true;
    }
    this.star.rotation.y = Math.sin(time * 0.35) * 0.22;
    this.star.material.emissiveIntensity = 0.75 + Math.sin(time * 0.75) * 0.08;
  }

  dispose() {
    for (const { mesh } of this.batches) mesh.geometry.dispose();
    const material = this.batches[0].mesh.material as MeshStandardMaterial;
    material.dispose();
    this.star.geometry.dispose();
    this.star.material.dispose();
  }
}
