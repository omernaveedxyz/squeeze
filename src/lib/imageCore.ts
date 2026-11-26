import { StaleJobError } from './errors';

export type ImageOutputFormat = 'image/jpeg' | 'image/webp' | 'image/png';

export interface ImageAnalysis {
  width: number;
  height: number;
  floorBytes: number;
}

export interface ImageCompression {
  blob: Blob;
  width: number;
  height: number;
  scale: number;
  quality: number;
  hit: boolean;
}

const SCALES: { scale: number; minQuality: number }[] = [
  { scale: 1, minQuality: 0.4 },
  { scale: 0.85, minQuality: 0.35 },
  { scale: 0.7, minQuality: 0.3 },
  { scale: 0.55, minQuality: 0.25 },
  { scale: 0.42, minQuality: 0.2 },
  { scale: 0.32, minQuality: 0.14 },
  { scale: 0.24, minQuality: 0.08 },
];

export async function decodeImageBlob(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

function makeCanvas(bitmap: ImageBitmap, scale: number, format: ImageOutputFormat): OffscreenCanvas {
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create a 2D canvas.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  if (format === 'image/jpeg') {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

async function encode(
  canvas: OffscreenCanvas,
  format: ImageOutputFormat,
  quality?: number,
): Promise<Blob> {
  return quality === undefined
    ? canvas.convertToBlob({ type: format })
    : canvas.convertToBlob({ type: format, quality });
}

export async function analyzeImage(
  bitmap: ImageBitmap,
  format: ImageOutputFormat,
): Promise<ImageAnalysis> {
  const probe = makeCanvas(bitmap, 0.24, format);
  const blob = await encode(probe, format, format === 'image/png' ? undefined : 0.08);
  return { width: bitmap.width, height: bitmap.height, floorBytes: blob.size };
}

export async function compressImageToTarget(
  bitmap: ImageBitmap,
  format: ImageOutputFormat,
  targetBytes: number,
  isStale: () => boolean,
): Promise<ImageCompression> {
  let smallest: ImageCompression | null = null;

  for (const { scale, minQuality } of SCALES) {
    if (isStale()) throw new StaleJobError();
    const canvas = makeCanvas(bitmap, scale, format);
    const width = canvas.width;
    const height = canvas.height;

    if (format === 'image/png') {
      const blob = await encode(canvas, format);
      const candidate: ImageCompression = {
        blob,
        width,
        height,
        scale,
        quality: 1,
        hit: blob.size <= targetBytes,
      };
      if (!smallest || blob.size < smallest.blob.size) smallest = candidate;
      if (candidate.hit) return candidate;
      continue;
    }

    let low = minQuality;
    let high = 0.96;
    let fit: ImageCompression | null = null;

    for (let step = 0; step < 7; step += 1) {
      if (isStale()) throw new StaleJobError();
      const quality = (low + high) / 2;
      const blob = await encode(canvas, format, quality);
      if (blob.size <= targetBytes) {
        fit = { blob, width, height, scale, quality, hit: true };
        low = quality;
      } else {
        high = quality;
      }
    }

    if (!fit) {
      const blob = await encode(canvas, format, minQuality);
      if (blob.size <= targetBytes) {
        fit = { blob, width, height, scale, quality: minQuality, hit: true };
      } else if (!smallest || blob.size < smallest.blob.size) {
        smallest = { blob, width, height, scale, quality: minQuality, hit: false };
      }
    }

    if (fit) return fit;
  }

  if (!smallest) throw new Error('The image could not be encoded.');
  return smallest;
}
