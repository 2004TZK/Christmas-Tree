import { CanvasTexture, SRGBColorSpace } from 'three';
import { decodeCanvas, type ImageSource } from './prepare';
export { validateImage, type ImageSource } from './prepare';

export async function decodeTexture(source: ImageSource, maxEdge: number) {
  const { canvas, width, height } = await decodeCanvas(source, maxEdge);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, width, height };
}
