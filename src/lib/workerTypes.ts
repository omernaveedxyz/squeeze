import type { ImageOutputFormat } from './imageCore';

export type ImageWorkerJob =
  | { kind: 'analyze'; file: File; format: ImageOutputFormat }
  | {
      kind: 'compress';
      file: File;
      format: ImageOutputFormat;
      targetBytes: number;
    };

export type ImageWorkerRequest = ImageWorkerJob & { id: number };

export type ImageWorkerResponse =
  | { id: number; ok: true; kind: 'analyze'; width: number; height: number; floorBytes: number }
  | {
      id: number;
      ok: true;
      kind: 'compress';
      blob: Blob;
      width: number;
      height: number;
      scale: number;
      quality: number;
      hit: boolean;
    }
  | {
      id: number;
      ok: false;
      kind: 'analyze' | 'compress';
      error: string;
      stale: boolean;
    };
