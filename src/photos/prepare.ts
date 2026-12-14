import type { PhotoSource } from '../types';

export interface ImageSource extends PhotoSource { blob?: Blob }

// Read only a small header for the mobile decode hint. Leave orientation and
// unfamiliar containers to the native decoder, including JPEGs with EXIF.
export async function decodeHint(file: Blob, edge: number): Promise<ImageBitmapOptions> {
  const bytes = new DataView(await file.slice(0, 65536).arrayBuffer());
  if (bytes.byteLength < 24 || bytes.getUint16(0) !== 0xffd8) return {};
  for (let pos = 2; pos + 9 < bytes.byteLength;) {
    const marker = bytes.getUint16(pos);
    if (marker === 0xffe1 || marker === 0xffda || marker < 0xff00) break;
    const size = bytes.getUint16(pos + 2);
    if (size < 2) break;
    if (marker === 0xffc0 || marker === 0xffc2) {
      const width = bytes.getUint16(pos + 7), height = bytes.getUint16(pos + 5);
      if (!width || !height || Math.max(width, height) <= edge) break;
      return width >= height ? { resizeWidth: edge } : { resizeHeight: edge };
    }
    pos += 2 + size;
  }
  return {};
}

export async function decodeCanvas(source: ImageSource, maxEdge: number, hint: ImageBitmapOptions = {}) {
  let bitmap: ImageBitmap | undefined;
  let image: HTMLImageElement | undefined;
  let objectUrl: string | undefined;
  try {
    if (source.blob && typeof createImageBitmap === 'function') {
      // Browser decoding applies EXIF exactly once. Canvas receives oriented pixels.
      try { bitmap = await createImageBitmap(source.blob, { ...hint, imageOrientation: 'from-image' }); }
      catch { /* Some system codecs are only available through HTMLImageElement. */ }
    }
    if (!bitmap) {
      image = new Image();
      image.decoding = 'async';
      image.src = source.blob ? (objectUrl = URL.createObjectURL(source.blob)) : source.url;
      await image.decode();
    }
    const pixels = bitmap ?? image!;
    const width = bitmap?.width ?? image!.naturalWidth;
    const height = bitmap?.height ?? image!.naturalHeight;
    if (!width || !height) throw new Error('图片尺寸无效');
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建图片画布');
    context.fillStyle = '#faf0d5';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(pixels, 0, 0, canvas.width, canvas.height);
    return { canvas, width, height };
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export async function validateImage(file: File) {
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error('仅支持 JPG、PNG 和静态 WEBP');
  const data = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const text = (offset: number, size: number) => String.fromCharCode(...data.subarray(offset, offset + size));
  if (data[0] === 0xff && data[1] === 0xd8) return;
  if (text(0, 8) === '\u0089PNG\r\n\u001a\n') {
    // Skip ancillary payloads without loading them, including large EXIF/ICC chunks.
    for (let offset = 8; offset + 12 <= file.size;) {
      const chunk = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer());
      const length = new DataView(chunk.buffer).getUint32(0);
      const type = String.fromCharCode(...chunk.subarray(4));
      if (offset + 12 + length > file.size) throw new Error('PNG 文件不完整');
      if (type === 'acTL') throw new Error('暂不支持动态 PNG');
      if (type === 'IDAT' || type === 'IEND') return;
      offset += 12 + length;
    }
    throw new Error('PNG 文件缺少图像数据');
  }
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    if (text(12, 4) === 'VP8X' && (data[20] & 2)) throw new Error('暂不支持动态 WEBP');
    return;
  }
  throw new Error('文件内容无效或格式不受支持');
}
