import type { Quaternion, Texture, Vector3 } from 'three';

export interface PhotoSource {
  id: string;
  title: string;
  filename: string;
  url: string;
}

export interface LoadedPhoto extends PhotoSource {
  texture: Texture;
  width: number;
  height: number;
  blob?: Blob;
}

export interface LayoutAnchor {
  id: string;
  tree: Vector3;
  scatter: Vector3;
  phase: number;
}

export interface PhotoAnchor extends LayoutAnchor {
  treeRotation: Quaternion;
  scatterRotation: Quaternion;
}
