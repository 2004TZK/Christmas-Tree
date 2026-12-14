import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry } from 'three';
import { CONFIG } from '../config';
import type { LoadedPhoto, PhotoAnchor } from '../types';
import { createPhotoAnchors, layoutProgress } from './layouts';

export interface PhotoCard {
  id: string;
  group: Group;
  face: Mesh<PlaneGeometry, MeshBasicMaterial>;
  backFace: Mesh<PlaneGeometry, MeshBasicMaterial>;
  anchor: PhotoAnchor;
  photo: LoadedPhoto;
  frame: MeshStandardMaterial;
  width: number;
  height: number;
}

export class PhotoCards {
  readonly group = new Group();
  readonly cards: PhotoCard[];
  private readonly gold = new MeshStandardMaterial({ color: '#d6ae62', metalness: 0.72, roughness: 0.3 });
  private readonly mat = new MeshBasicMaterial({ color: '#faf0d5' });

  constructor(photos: LoadedPhoto[]) {
    const anchors = createPhotoAnchors(photos.map((photo) => photo.id));
    this.cards = photos.map((photo, index) => {
      const aspect = photo.width / photo.height;
      const width = CONFIG.photos.maxDimension * Math.min(1, aspect);
      const height = CONFIG.photos.maxDimension / Math.max(1, aspect);
      const { border, thickness } = CONFIG.photos;
      const group = new Group();
      group.name = `photo-${photo.id}`;
      group.userData.photoId = photo.id;
      const frame = this.gold.clone();
      const backing = new Mesh(new BoxGeometry(width + border * 2, height + border * 2, thickness), frame);
      const mat = new Mesh(new PlaneGeometry(width + 0.035, height + 0.035), this.mat);
      mat.position.z = thickness / 2 + 0.002;
      const backMat = new Mesh(mat.geometry.clone(), this.mat);
      backMat.position.z = -mat.position.z;
      backMat.rotation.y = Math.PI;
      const face = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ map: photo.texture }));
      face.position.z = thickness / 2 + 0.004;
      face.userData.photoId = photo.id;
      const backFace = new Mesh(face.geometry.clone(), face.material);
      backFace.position.z = -face.position.z;
      backFace.rotation.y = Math.PI;
      backFace.userData.photoId = photo.id;
      group.add(backing, mat, backMat, face, backFace);
      this.group.add(group);
      return { id: photo.id, group, face, backFace, anchor: anchors[index], photo, frame,
        width: width + border * 2, height: height + border * 2 };
    });
    this.group.name = 'photo-cards';
    this.update(0, 0);
  }

  update(progress: number, time: number, skipId?: string | null) {
    for (const card of this.cards) {
      if (card.id === skipId) continue;
      const { anchor, group } = card;
      const t = layoutProgress(progress, anchor.phase);
      group.position.lerpVectors(anchor.tree, anchor.scatter, t);
      group.position.y += Math.sin(time * 0.45 + anchor.phase) * 0.04;
      group.quaternion.slerpQuaternions(anchor.treeRotation, anchor.scatterRotation, t);
    }
  }

  highlight(id: string | null) {
    for (const card of this.cards) {
      card.frame.emissive.set(id === card.id ? '#deb967' : '#000000');
      card.frame.emissiveIntensity = id === card.id ? 0.65 : 0;
    }
  }

  dispose() {
    for (const card of this.cards) {
      card.group.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
      card.face.material.dispose();
      card.frame.dispose();
      card.photo.texture.dispose();
    }
    this.gold.dispose();
    this.mat.dispose();
  }
}
