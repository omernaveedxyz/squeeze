import { analyzeImage, compressImageToTarget, decodeImageBlob } from '../lib/imageCore';
import { StaleJobError } from '../lib/errors';
import type { ImageWorkerRequest, ImageWorkerResponse } from '../lib/workerTypes';

let latestId = 0;
let cachedKey = '';
let cachedBitmap: ImageBitmap | null = null;

function post(message: ImageWorkerResponse): void {
  (self as unknown as { postMessage(value: ImageWorkerResponse): void }).postMessage(message);
}

async function bitmapFor(file: File): Promise<ImageBitmap> {
  const key = `${file.name}:${file.size}:${file.lastModified}`;
  if (cachedKey === key && cachedBitmap) return cachedBitmap;
  cachedBitmap?.close();
  cachedBitmap = await decodeImageBlob(file);
  cachedKey = key;
  return cachedBitmap;
}

async function handle(request: ImageWorkerRequest): Promise<void> {
  latestId = request.id;
  try {
    const bitmap = await bitmapFor(request.file);
    if (latestId !== request.id) {
      post({ id: request.id, ok: false, kind: request.kind, error: 'superseded', stale: true });
      return;
    }

    if (request.kind === 'analyze') {
      const analysis = await analyzeImage(bitmap, request.format);
      if (latestId !== request.id) {
        post({ id: request.id, ok: false, kind: request.kind, error: 'superseded', stale: true });
        return;
      }
      post({ id: request.id, ok: true, kind: 'analyze', ...analysis });
      return;
    }

    const compression = await compressImageToTarget(
      bitmap,
      request.format,
      request.targetBytes,
      () => latestId !== request.id,
    );
    if (latestId !== request.id) {
      post({ id: request.id, ok: false, kind: request.kind, error: 'superseded', stale: true });
      return;
    }
    post({
      id: request.id,
      ok: true,
      kind: 'compress',
      blob: compression.blob,
      width: compression.width,
      height: compression.height,
      scale: compression.scale,
      quality: compression.quality,
      hit: compression.hit,
    });
  } catch (error) {
    const stale = error instanceof StaleJobError || latestId !== request.id;
    post({
      id: request.id,
      ok: false,
      kind: request.kind,
      error: stale ? 'superseded' : error instanceof Error ? error.message : String(error),
      stale,
    });
  }
}

self.addEventListener('message', (event: MessageEvent<ImageWorkerRequest>) => {
  void handle(event.data);
});
