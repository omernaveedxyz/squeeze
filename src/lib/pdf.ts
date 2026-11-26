import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { PDFDocument } from 'pdf-lib';
import { StaleJobError } from './errors';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_PDF_PAGES = 30;
const MAX_RENDER_PIXELS = 70_000_000;

export interface PdfSession {
  file: File;
  doc: pdfjs.PDFDocumentProxy;
  pageCount: number;
  pageSizes: { width: number; height: number }[];
  renderScale: number;
  bitmaps: ImageBitmap[] | null;
  previews: Map<number, Blob>;
}

export interface PdfCompression {
  bytes: Uint8Array;
  pageBlobs: Blob[];
  quality: number;
  pageCount: number;
  hit: boolean;
}

export interface PdfProgress {
  phase: 'render' | 'encode' | 'assemble';
  page: number;
  total: number;
}

export async function openPdf(file: File): Promise<PdfSession> {
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new Error(
        `This PDF has ${doc.numPages} pages. The local compressor supports up to ${MAX_PDF_PAGES} pages.`,
      );
    }
    const pageSizes: { width: number; height: number }[] = [];
    let totalPixels = 0;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      pageSizes.push({ width: viewport.width, height: viewport.height });
      totalPixels += viewport.width * viewport.height;
    }
    let renderScale = 1.5;
    if (totalPixels * renderScale * renderScale > MAX_RENDER_PIXELS) renderScale = 1;
    if (totalPixels * renderScale * renderScale > MAX_RENDER_PIXELS) {
      throw new Error('This PDF is too large to compress in the browser. Try a smaller document.');
    }
    return {
      file,
      doc,
      pageCount: doc.numPages,
      pageSizes,
      renderScale,
      bitmaps: null,
      previews: new Map(),
    };
  } catch (error) {
    await doc.loadingTask.destroy();
    throw error;
  }
}

export async function destroyPdf(session: PdfSession): Promise<void> {
  session.bitmaps?.forEach((bitmap) => bitmap.close());
  session.bitmaps = null;
  await session.doc.loadingTask.destroy();
}

async function renderPage(
  doc: pdfjs.PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Could not create a 2D canvas.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport, background: '#ffffff' }).promise;
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The browser could not encode a page from this PDF.'));
      },
      type,
      quality,
    );
  });
}

export async function renderOriginalPreview(session: PdfSession, pageNumber: number): Promise<Blob> {
  const cached = session.previews.get(pageNumber);
  if (cached) return cached;
  const canvas = await renderPage(session.doc, pageNumber, session.renderScale);
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
  session.previews.set(pageNumber, blob);
  return blob;
}

async function ensureBitmaps(
  session: PdfSession,
  onProgress: (update: PdfProgress) => void,
  isStale: () => boolean,
): Promise<ImageBitmap[]> {
  if (session.bitmaps) return session.bitmaps;
  const bitmaps: ImageBitmap[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
      if (isStale()) throw new StaleJobError();
      onProgress({ phase: 'render', page: pageNumber, total: session.pageCount });
      const canvas = await renderPage(session.doc, pageNumber, session.renderScale);
      if (isStale()) throw new StaleJobError();
      bitmaps.push(await createImageBitmap(canvas));
    }
  } catch (error) {
    bitmaps.forEach((bitmap) => bitmap.close());
    throw error;
  }
  session.bitmaps = bitmaps;
  return bitmaps;
}

async function encodePages(
  bitmaps: ImageBitmap[],
  quality: number,
  onProgress: (update: PdfProgress) => void,
  isStale: () => boolean,
): Promise<{ blobs: Blob[]; total: number }> {
  const blobs: Blob[] = [];
  let total = 0;
  for (let index = 0; index < bitmaps.length; index += 1) {
    if (isStale()) throw new StaleJobError();
    onProgress({ phase: 'encode', page: index + 1, total: bitmaps.length });
    const bitmap = bitmaps[index];
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create a 2D canvas.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    blobs.push(blob);
    total += blob.size;
  }
  return { blobs, total };
}

async function assemble(
  session: PdfSession,
  pageBlobs: Blob[],
  isStale: () => boolean,
): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  for (let index = 0; index < pageBlobs.length; index += 1) {
    if (isStale()) throw new StaleJobError();
    const jpeg = new Uint8Array(await pageBlobs[index].arrayBuffer());
    const image = await output.embedJpg(jpeg);
    const { width, height } = session.pageSizes[index];
    const page = output.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
  }
  return output.save();
}

export async function compressPdf(
  session: PdfSession,
  targetBytes: number,
  onProgress: (update: PdfProgress) => void,
  isStale: () => boolean,
): Promise<PdfCompression> {
  const bitmaps = await ensureBitmaps(session, onProgress, isStale);
  const overhead = session.pageCount * 2000 + 4000;

  let low = 0.08;
  let high = 0.95;
  let best: { quality: number; blobs: Blob[] } | null = null;

  for (let step = 0; step < 6; step += 1) {
    if (isStale()) throw new StaleJobError();
    const quality = (low + high) / 2;
    const { blobs, total } = await encodePages(bitmaps, quality, onProgress, isStale);
    if (total + overhead <= targetBytes) {
      best = { quality, blobs };
      low = quality;
    } else {
      high = quality;
    }
  }

  if (!best) {
    const { blobs } = await encodePages(bitmaps, 0.08, onProgress, isStale);
    best = { quality: 0.08, blobs };
  }

  let quality = best.quality;
  let pageBlobs = best.blobs;
  if (isStale()) throw new StaleJobError();
  onProgress({ phase: 'assemble', page: session.pageCount, total: session.pageCount });
  let bytes = await assemble(session, pageBlobs, isStale);

  let guard = 0;
  while (bytes.length > targetBytes && quality > 0.081 && guard < 2) {
    quality = Math.max(0.08, quality * 0.8);
    const encoded = await encodePages(bitmaps, quality, onProgress, isStale);
    pageBlobs = encoded.blobs;
    bytes = await assemble(session, pageBlobs, isStale);
    guard += 1;
  }

  return {
    bytes,
    pageBlobs,
    quality,
    pageCount: session.pageCount,
    hit: bytes.length <= targetBytes,
  };
}
