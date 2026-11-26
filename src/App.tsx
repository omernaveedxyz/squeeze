import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { CompareSlider } from './components/CompareSlider';
import { Dropzone } from './components/Dropzone';
import { SizeSlider } from './components/SizeSlider';
import type { SizeSliderConfig } from './components/SizeSlider';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CompareIcon,
  DownloadIcon,
  FileIcon,
  LockIcon,
  LogoIcon,
  SlidersIcon,
  Spinner,
  SplitIcon,
} from './components/Icons';
import { StaleJobError } from './lib/errors';
import {
  baseName,
  clamp,
  defaultOutputFormat,
  extensionForMime,
  formatBytes,
  MAX_FILE_BYTES,
  mimeFromName,
  niceStep,
  snap,
} from './lib/format';
import type { ImageOutputFormat } from './lib/imageCore';
import { compressPdf, destroyPdf, MAX_PDF_PAGES, openPdf, renderOriginalPreview } from './lib/pdf';
import type { PdfSession } from './lib/pdf';
import type { ImageWorkerJob, ImageWorkerRequest, ImageWorkerResponse } from './lib/workerTypes';

type Source =
  | {
      file: File;
      kind: 'image';
      url: string;
      width?: number;
      height?: number;
    }
  | {
      file: File;
      kind: 'pdf';
      url: string;
      pageSizes: { width: number; height: number }[];
    };

type Result = {
  blob: Blob;
  bytes: number;
  urls: string[];
  hit: boolean;
  passthrough?: boolean;
  note?: string;
  requestedBytes?: number;
  width?: number;
  height?: number;
  scale?: number;
  quality?: number;
  pageUrls?: string[];
};

type Phase = 'idle' | 'analyzing' | 'compressing' | 'done' | 'error';

interface Pending {
  resolve: (response: ImageWorkerResponse) => void;
  reject: (error: Error) => void;
}

const FORMAT_OPTIONS: { value: ImageOutputFormat; label: string; hint: string }[] = [
  { value: 'image/webp', label: 'WebP', hint: 'Best overall' },
  { value: 'image/jpeg', label: 'JPEG', hint: 'Photos' },
  { value: 'image/png', label: 'PNG', hint: 'Lossless' },
];

function revokeUrls(urls?: string[]): void {
  urls?.forEach((url) => URL.revokeObjectURL(url));
}

function validateFile(file: File): string | null {
  const type = file.type || mimeFromName(file.name);
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(type)) {
    return 'Unsupported file type. Choose a JPEG, PNG, WebP, or PDF file.';
  }
  if (file.size > MAX_FILE_BYTES) {
    return `That file is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_FILE_BYTES)}.`;
  }
  return null;
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name.includes('Password') || /password/i.test(error.message)) {
      return 'This PDF is password-protected. Remove the password and try again.';
    }
    if (error.name === 'InvalidPDFException') {
      return 'This PDF appears to be damaged or invalid.';
    }
    if (error.message) return error.message;
  }
  return 'Something went wrong while processing this file.';
}

function buildSlider(minRaw: number, maxRaw: number, preferred?: number): SizeSliderConfig {
  const max = Math.max(1, Math.round(maxRaw));
  let min = Math.max(1, Math.min(Math.round(minRaw), max));
  const span = max - min;
  if (span <= 0) {
    return { min: max, max, step: 1, initial: max };
  }
  const step = Math.max(1, Math.min(niceStep(min, max), span));
  const desired = preferred ?? Math.round(max * 0.5);
  const initial = clamp(snap(desired, min, step), min, max);
  return { min, max, step, initial };
}

function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div className="error-banner" role="alert">
      <span>{message}</span>
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

export default function App() {
  const [source, setSource] = useState<Source | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState(0);
  const [slider, setSlider] = useState<SizeSliderConfig | null>(null);
  const [outputFormat, setOutputFormat] = useState<ImageOutputFormat>('image/webp');
  const [page, setPage] = useState(1);
  const [originalPageUrl, setOriginalPageUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ label: string; value: number } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, Pending>());
  const requestIdRef = useRef(0);
  const loadTokenRef = useRef(0);
  const imageTokenRef = useRef(0);
  const sourceRef = useRef<Source | null>(null);
  const resultRef = useRef<Result | null>(null);
  const formatRef = useRef<ImageOutputFormat>('image/webp');
  const targetRef = useRef(0);
  const pdfSessionRef = useRef<PdfSession | null>(null);
  const pdfRunRef = useRef(false);
  const pdfPendingRef = useRef<{ target: number; token: number } | null>(null);
  const pdfTokenRef = useRef(0);
  const pageRef = useRef(1);
  const debounceRef = useRef<number | null>(null);
  const originalPageUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL('./workers/image.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<ImageWorkerResponse>) => {
      const message = event.data;
      const pending = pendingRef.current.get(message.id);
      if (!pending) return;
      pendingRef.current.delete(message.id);
      if (!message.ok) {
        pending.reject(message.stale ? new StaleJobError() : new Error(message.error));
        return;
      }
      pending.resolve(message);
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'The image compressor stopped unexpectedly.');
      pendingRef.current.forEach((pending) => pending.reject(error));
      pendingRef.current.clear();
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
      pendingRef.current.clear();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      if (pdfSessionRef.current) void destroyPdf(pdfSessionRef.current);
      if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
      revokeUrls(resultRef.current?.urls);
      if (originalPageUrlRef.current) URL.revokeObjectURL(originalPageUrlRef.current);
    };
  }, []);

  function callWorker(request: ImageWorkerJob): Promise<ImageWorkerResponse> {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error('The compressor is still loading. Try again.'));
    const id = ++requestIdRef.current;
    return new Promise<ImageWorkerResponse>((resolve, reject) => {
      pendingRef.current.set(id, { resolve, reject });
      worker.postMessage({ ...request, id } as ImageWorkerRequest);
    });
  }

  function resetAll(): void {
    loadTokenRef.current += 1;
    imageTokenRef.current += 1;
    pdfTokenRef.current += 1;
    pdfPendingRef.current = null;
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (pdfSessionRef.current) {
      void destroyPdf(pdfSessionRef.current);
      pdfSessionRef.current = null;
    }
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    revokeUrls(resultRef.current?.urls);
    if (originalPageUrlRef.current) URL.revokeObjectURL(originalPageUrlRef.current);
    originalPageUrlRef.current = null;
    sourceRef.current = null;
    resultRef.current = null;
    targetRef.current = 0;
    pageRef.current = 1;
    setSource(null);
    setResult(null);
    setSlider(null);
    setTarget(0);
    setPage(1);
    setOriginalPageUrl(null);
    setProgress(null);
    setPhase('idle');
    setError(null);
  }

  function applyPassthrough(src: Source, note?: string): void {
    revokeUrls(resultRef.current?.urls);
    const next: Result = {
      blob: src.file,
      bytes: src.file.size,
      urls: [],
      hit: true,
      passthrough: true,
      note,
    };
    resultRef.current = next;
    setResult(next);
    setProgress(null);
    setPhase('done');
  }

  async function compressImage(src: Source, format: ImageOutputFormat, bytes: number): Promise<void> {
    if (src.kind !== 'image') return;
    const token = ++imageTokenRef.current;
    setError(null);
    if (bytes >= src.file.size) {
      applyPassthrough(src, 'This target is the original size, so there is nothing to compress.');
      return;
    }
    setPhase('compressing');
    setProgress(null);
    try {
      const response = await callWorker({
        kind: 'compress',
        file: src.file,
        format,
        targetBytes: bytes,
      });
      if (token !== imageTokenRef.current) return;
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== 'compress') throw new Error('Unexpected response from the compressor.');
      if (response.blob.size >= src.file.size) {
        applyPassthrough(src, 'This image is already optimized. Keeping the original.');
        return;
      }
      const url = URL.createObjectURL(response.blob);
      const next: Result = {
        blob: response.blob,
        bytes: response.blob.size,
        urls: [url],
        hit: response.hit,
        requestedBytes: bytes,
        width: response.width,
        height: response.height,
        scale: response.scale,
        quality: response.quality,
      };
      revokeUrls(resultRef.current?.urls);
      resultRef.current = next;
      setResult(next);
      setPhase('done');
      setProgress(null);
    } catch (caught) {
      if (token !== imageTokenRef.current || caught instanceof StaleJobError) return;
      setError(friendlyError(caught));
      setProgress(null);
      setPhase('error');
    }
  }

  async function selectFile(file: File): Promise<void> {
    const validation = validateFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    resetAll();
    const token = ++loadTokenRef.current;
    const kind: 'image' | 'pdf' =
      file.type === 'application/pdf' || mimeFromName(file.name) === 'application/pdf'
        ? 'pdf'
        : 'image';
    const url = URL.createObjectURL(file);
    const nextSource: Source =
      kind === 'pdf'
        ? { file, kind, url, pageSizes: [] }
        : { file, kind, url };
    sourceRef.current = nextSource;
    setSource(nextSource);
    setPhase('analyzing');
    setError(null);
    pageRef.current = 1;
    setPage(1);

    if (kind === 'image') {
      const format = defaultOutputFormat(file.type || mimeFromName(file.name));
      formatRef.current = format;
      setOutputFormat(format);
      try {
        const response = await callWorker({ kind: 'analyze', file, format });
        if (token !== loadTokenRef.current) return;
        if (!response.ok) throw new Error(response.error);
        if (response.kind !== 'analyze') throw new Error('Unexpected response from the analyzer.');
        const withSize: Source = { file, kind: 'image', url, width: response.width, height: response.height };
        sourceRef.current = withSize;
        setSource(withSize);
        const config = buildSlider(Math.max(1024, Math.round(response.floorBytes)), file.size);
        setSlider(config);
        targetRef.current = config.initial;
        setTarget(config.initial);
        await compressImage(withSize, format, config.initial);
      } catch (caught) {
        if (token !== loadTokenRef.current || caught instanceof StaleJobError) return;
        setError(friendlyError(caught));
        setPhase('error');
      }
      return;
    }

    try {
      const session = await openPdf(file);
      if (token !== loadTokenRef.current) {
        await destroyPdf(session);
        return;
      }
      pdfSessionRef.current = session;
      const withPages: Source = { file, kind: 'pdf', url, pageSizes: session.pageSizes };
      sourceRef.current = withPages;
      setSource(withPages);
      void showOriginalPage(1, session);
      const config = buildSlider(Math.max(20 * 1024, Math.round(file.size * 0.03)), file.size);
      setSlider(config);
      targetRef.current = config.initial;
      setTarget(config.initial);
      requestPdfCompress(config.initial);
    } catch (caught) {
      if (token !== loadTokenRef.current) return;
      setError(friendlyError(caught));
      setPhase('error');
    }
  }

  async function showOriginalPage(pageNumber: number, session: PdfSession): Promise<void> {
    const token = loadTokenRef.current;
    try {
      const blob = await renderOriginalPreview(session, pageNumber);
      if (
        token !== loadTokenRef.current ||
        pdfSessionRef.current !== session ||
        pageRef.current !== pageNumber
      ) {
        return;
      }
      const url = URL.createObjectURL(blob);
      if (originalPageUrlRef.current) URL.revokeObjectURL(originalPageUrlRef.current);
      originalPageUrlRef.current = url;
      setOriginalPageUrl(url);
    } catch (caught) {
      if (token === loadTokenRef.current && pdfSessionRef.current === session) {
        setError(friendlyError(caught));
      }
    }
  }

  function goToPage(nextPage: number): void {
    const session = pdfSessionRef.current;
    if (!session) return;
    const clamped = Math.max(1, Math.min(session.pageCount, nextPage));
    pageRef.current = clamped;
    setPage(clamped);
    void showOriginalPage(clamped, session);
  }

  function requestPdfCompress(bytes: number): void {
    const src = sourceRef.current;
    const session = pdfSessionRef.current;
    if (!src || src.kind !== 'pdf' || !session) return;
    if (bytes >= src.file.size) {
      pdfTokenRef.current += 1;
      pdfPendingRef.current = null;
      applyPassthrough(src, 'This target is the original size, so there is nothing to compress.');
      return;
    }
    const token = ++pdfTokenRef.current;
    pdfPendingRef.current = { target: bytes, token };
    if (!pdfRunRef.current) void drainPdfQueue(session);
  }

  async function drainPdfQueue(session: PdfSession): Promise<void> {
    if (pdfRunRef.current) return;
    pdfRunRef.current = true;
    try {
      for (;;) {
        const job = pdfPendingRef.current;
        if (!job) break;
        pdfPendingRef.current = null;
        if (job.token !== pdfTokenRef.current || pdfSessionRef.current !== session) continue;
        const stale = (): boolean =>
          job.token !== pdfTokenRef.current || pdfSessionRef.current !== session;
        setPhase('compressing');
        setError(null);
        setProgress({ label: 'Preparing pages…', value: 0 });
        try {
          const compressed = await compressPdf(
            session,
            job.target,
            (update) => {
              if (stale()) return;
              const value = update.total > 0 ? update.page / update.total : 0;
              const label =
                update.phase === 'render'
                  ? `Rendering page ${update.page} of ${update.total}`
                  : update.phase === 'encode'
                    ? `Compressing page ${update.page} of ${update.total}`
                    : 'Assembling PDF';
              setProgress({ label, value });
            },
            stale,
          );
          if (stale()) continue;
          const src = sourceRef.current;
          if (!src || src.kind !== 'pdf') continue;
          if (compressed.bytes.length >= src.file.size) {
            applyPassthrough(src, 'This PDF is already optimized. Keeping the original.');
            continue;
          }
          const blob = new Blob([compressed.bytes as unknown as BlobPart], {
            type: 'application/pdf',
          });
          const pageUrls = compressed.pageBlobs.map((pageBlob) => URL.createObjectURL(pageBlob));
          const next: Result = {
            blob,
            bytes: blob.size,
            urls: pageUrls,
            pageUrls,
            hit: compressed.hit,
            requestedBytes: job.target,
            quality: compressed.quality,
          };
          if (!compressed.hit) {
            setSlider((current) => {
              if (!current || blob.size <= current.min) return current;
              const min = blob.size;
              const span = current.max - min;
              const step = span > 0 ? Math.max(1, Math.min(niceStep(min, current.max), span)) : 1;
              return { ...current, min, step };
            });
            if (targetRef.current < blob.size) {
              targetRef.current = blob.size;
              setTarget(blob.size);
            }
          }
          revokeUrls(resultRef.current?.urls);
          resultRef.current = next;
          setResult(next);
          setPhase('done');
          setProgress(null);
        } catch (caught) {
          if (caught instanceof StaleJobError || stale()) continue;
          setError(friendlyError(caught));
          setProgress(null);
          setPhase('error');
        }
      }
    } finally {
      pdfRunRef.current = false;
    }
  }

  function handleTargetChange(nextTarget: number): void {
    const src = sourceRef.current;
    if (!src) return;
    targetRef.current = nextTarget;
    setTarget(nextTarget);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      const current = sourceRef.current;
      if (!current) return;
      if (current.kind === 'image') {
        void compressImage(current, formatRef.current, targetRef.current);
      } else {
        requestPdfCompress(targetRef.current);
      }
    }, 220);
  }

  async function changeFormat(nextFormat: ImageOutputFormat): Promise<void> {
    const src = sourceRef.current;
    if (!src || src.kind !== 'image' || nextFormat === formatRef.current) return;
    formatRef.current = nextFormat;
    setOutputFormat(nextFormat);
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const token = ++imageTokenRef.current;
    setPhase('analyzing');
    setError(null);
    try {
      const response = await callWorker({ kind: 'analyze', file: src.file, format: nextFormat });
      if (token !== imageTokenRef.current) return;
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== 'analyze') throw new Error('Unexpected response from the analyzer.');
      const withSize: Source = { ...src, width: response.width, height: response.height };
      sourceRef.current = withSize;
      setSource(withSize);
      const config = buildSlider(
        Math.max(1024, Math.round(response.floorBytes)),
        src.file.size,
        targetRef.current,
      );
      setSlider(config);
      const nextTarget = clamp(snap(targetRef.current, config.min, config.step), config.min, config.max);
      targetRef.current = nextTarget;
      setTarget(nextTarget);
      await compressImage(withSize, nextFormat, nextTarget);
    } catch (caught) {
      if (token !== imageTokenRef.current || caught instanceof StaleJobError) return;
      setError(friendlyError(caught));
      setPhase('error');
    }
  }

  function downloadResult(): void {
    const src = sourceRef.current;
    const current = resultRef.current;
    if (!src) return;
    const blob = !current || current.passthrough ? src.file : current.blob;
    const extension =
      src.kind === 'pdf'
        ? 'pdf'
        : !current || current.passthrough
          ? src.file.name.split('.').pop()?.toLowerCase() || 'bin'
          : extensionForMime(formatRef.current);
    const name = `${baseName(src.file.name)}-squeezed.${extension}`;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function openPicker(): void {
    fileInputRef.current?.click();
  }

  function handleFiles(files: File[]): void {
    const file = files[0];
    if (file) void selectFile(file);
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void selectFile(file);
  }

  const isBusy = phase === 'analyzing' || phase === 'compressing';
  const canDownload = Boolean(result) && !isBusy && phase !== 'error';
  const pageCount = source?.kind === 'pdf' ? source.pageSizes.length : 0;
  const originalUrl = source ? (source.kind === 'image' ? source.url : originalPageUrl) : null;
  const compressedUrl = source
    ? source.kind === 'image'
      ? result?.passthrough
        ? source.url
        : (result?.urls[0] ?? null)
      : result?.passthrough
        ? originalPageUrl
        : (result?.pageUrls?.[page - 1] ?? null)
    : null;

  let aspectRatio = 4 / 3;
  if (source?.kind === 'image' && source.width && source.height) {
    aspectRatio = source.width / source.height;
  } else if (source?.kind === 'pdf' && source.pageSizes[page - 1]) {
    const size = source.pageSizes[page - 1];
    aspectRatio = size.width / size.height;
  }

  const savings =
    source && result && !result.passthrough
      ? Math.max(0, Math.round((1 - result.bytes / source.file.size) * 100))
      : null;
  const downloadExtension = source
    ? source.kind === 'pdf'
      ? 'pdf'
      : result?.passthrough
        ? source.file.name.split('.').pop()?.toLowerCase() || 'bin'
        : extensionForMime(outputFormat)
    : extensionForMime(outputFormat);

  return (
    <div className="app-shell">
      <div className="glow" aria-hidden="true" />
      <header className="site-header">
        <button
          type="button"
          className="brand"
          onClick={() => {
            if (source) resetAll();
            else window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <LogoIcon className="brand-mark" />
          <span>Squeeze</span>
        </button>
        <span className="privacy-pill">
          <LockIcon />
          100% on-device
        </span>
      </header>

      <main className="site-main">
        {!source ? (
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow">Local file compression</span>
              <h1>
                Shrink images and PDFs to <span className="accent">the exact size</span> you need.
              </h1>
              <p>
                Drop a file, drag the target-size slider, and compare the result side by side.
                Everything is processed in your browser — your files never leave your device.
              </p>
            </div>
            <Dropzone onBrowse={openPicker} onFiles={handleFiles} />
            {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
            <div className="feature-grid">
              <div className="feature">
                <div className="feature-icon">
                  <LockIcon />
                </div>
                <h3>Runs on your device</h3>
                <p>Files are decoded, compressed, and encoded in the browser. Nothing is uploaded.</p>
              </div>
              <div className="feature">
                <div className="feature-icon">
                  <SlidersIcon />
                </div>
                <h3>Pick the exact size</h3>
                <p>Drag the slider in file-size steps. The compressor finds the best quality that fits.</p>
              </div>
              <div className="feature">
                <div className="feature-icon">
                  <CompareIcon />
                </div>
                <h3>Compare before you save</h3>
                <p>A draggable divider reveals the original and compressed versions side by side.</p>
              </div>
            </div>
          </section>
        ) : (
          <section className="editor">
            <div className="file-bar">
              <div className="file-identity">
                <div className="file-icon">
                  <FileIcon />
                </div>
                <div className="file-text">
                  <div className="file-name" title={source.file.name}>
                    {source.file.name}
                  </div>
                  <div className="file-sub">
                    {source.kind === 'pdf'
                      ? `${pageCount} page${pageCount === 1 ? '' : 's'}`
                      : source.width && source.height
                        ? `${source.width} × ${source.height}`
                        : 'Image'}
                    <span className="dot">·</span>
                    {formatBytes(source.file.size)}
                    {source.kind === 'image' &&
                    result?.width &&
                    result?.height &&
                    (result.width !== source.width || result.height !== source.height) ? (
                      <span className="dim-change">
                        <span className="dot">·</span>
                        {result.width} × {result.height}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className="file-actions">
                <button type="button" className="ghost-button" onClick={openPicker}>
                  Replace
                </button>
                <button type="button" className="ghost-button danger" onClick={resetAll}>
                  Remove
                </button>
              </div>
            </div>

            {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

            <div className="editor-grid">
              <div className="preview-card">
                <CompareSlider
                  originalUrl={originalUrl}
                  compressedUrl={compressedUrl}
                  aspectRatio={aspectRatio}
                  loading={isBusy}
                  hasResult={Boolean(result)}
                />
                {source.kind === 'pdf' && (
                  <div className="pdf-pager">
                    <button
                      type="button"
                      className="pager-button"
                      onClick={() => goToPage(page - 1)}
                      disabled={page <= 1}
                      aria-label="Previous page"
                    >
                      <ChevronLeftIcon />
                    </button>
                    <span>
                      Page {page} of {pageCount}
                    </span>
                    <button
                      type="button"
                      className="pager-button"
                      onClick={() => goToPage(page + 1)}
                      disabled={page >= pageCount}
                      aria-label="Next page"
                    >
                      <ChevronRightIcon />
                    </button>
                  </div>
                )}
                <div className="preview-foot">
                  <SplitIcon />
                  {compressedUrl
                    ? 'Drag the handle to compare. Use the expand button for a full-screen view.'
                    : 'Generating a compressed preview…'}
                </div>
              </div>

              <aside className="controls-card">
                <div className="stats">
                  <div className="stat">
                    <span>Original</span>
                    <strong>{formatBytes(source.file.size)}</strong>
                  </div>
                  <div className="stat-arrow">→</div>
                  <div className="stat">
                    <span>Compressed</span>
                    <strong className="accent">{result ? formatBytes(result.bytes) : '—'}</strong>
                  </div>
                </div>

                {savings !== null && (
                  <div className={`savings-badge${result && !result.hit ? ' is-warn' : ''}`}>
                    {savings}% smaller
                  </div>
                )}

                {result && !result.hit && !result.passthrough && (
                  <p className="notice warn">
                    Couldn&apos;t reach {formatBytes(result.requestedBytes ?? target)}. The closest
                    this file gets is {formatBytes(result.bytes)}.
                  </p>
                )}
                {result?.note && <p className="notice">{result.note}</p>}

                {source.kind === 'image' && (
                  <div className="format-picker">
                    <span className="field-label">Output format</span>
                    <div className="segmented" role="group" aria-label="Output format">
                      {FORMAT_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={option.value === outputFormat ? 'is-active' : ''}
                          aria-pressed={option.value === outputFormat}
                          onClick={() => void changeFormat(option.value)}
                        >
                          <span>{option.label}</span>
                          <small>{option.hint}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {slider && (
                  <SizeSlider
                    config={slider}
                    value={target}
                    onChange={handleTargetChange}
                    disabled={isBusy && !result}
                  />
                )}

                {progress && (
                  <div className="progress">
                    <div className="progress-head">
                      <span>{progress.label}</span>
                      <span>{Math.round(progress.value * 100)}%</span>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.round(progress.value * 100)}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  className="primary-button"
                  onClick={downloadResult}
                  disabled={!canDownload}
                >
                  {isBusy ? <Spinner /> : <DownloadIcon />}
                  {isBusy
                    ? 'Compressing…'
                    : result?.passthrough
                      ? 'Download original'
                      : `Download ${downloadExtension.toUpperCase()}`}
                </button>

                <p className="privacy-note">
                  <LockIcon />
                  Processed locally. Nothing is uploaded.
                </p>
              </aside>
            </div>
          </section>
        )}
      </main>

      <footer className="site-footer">
        <span>Made for privacy. No uploads, no accounts, no tracking.</span>
        <span className="dot">·</span>
        <span>
          Images up to 50 MB · PDFs up to {MAX_PDF_PAGES} pages
        </span>
      </footer>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        className="visually-hidden"
        onChange={handleInputChange}
      />
    </div>
  );
}
