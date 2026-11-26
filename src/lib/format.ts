import type { ImageOutputFormat } from './imageCore';

const KB = 1024;
const MB = 1024 * KB;

export const MAX_FILE_BYTES = 50 * MB;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= KB && unit < units.length - 1) {
    value /= KB;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function niceStep(min: number, max: number): number {
  const span = Math.max(1, max - min);
  const ideal = span / 30;
  const steps = [
    100,
    250,
    500,
    KB,
    2 * KB,
    5 * KB,
    10 * KB,
    20 * KB,
    25 * KB,
    50 * KB,
    100 * KB,
    200 * KB,
    250 * KB,
    500 * KB,
    MB,
    2 * MB,
    5 * MB,
    10 * MB,
  ];
  for (const step of steps) {
    if (step >= ideal) return step;
  }
  return 10 * MB * Math.ceil(ideal / (10 * MB));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function snap(value: number, min: number, step: number): number {
  if (step <= 0) return value;
  return min + Math.round((value - min) / step) * step;
}

export function defaultOutputFormat(mime: string): ImageOutputFormat {
  if (mime === 'image/jpeg') return 'image/jpeg';
  return 'image/webp';
}

export function extensionForMime(format: ImageOutputFormat): string {
  if (format === 'image/jpeg') return 'jpg';
  if (format === 'image/png') return 'png';
  return 'webp';
}

export function mimeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return '';
}

export function baseName(name: string): string {
  const trimmed = name.replace(/\.[^./\\]+$/, '');
  return trimmed.length > 0 ? trimmed : 'file';
}
