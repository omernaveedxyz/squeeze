import { useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import { UploadIcon } from './Icons';

interface DropzoneProps {
  onBrowse: () => void;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

export function Dropzone({ onBrowse, onFiles, disabled = false }: DropzoneProps) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    depth.current += 1;
    setActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    depth.current -= 1;
    if (depth.current <= 0) {
      depth.current = 0;
      setActive(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    depth.current = 0;
    setActive(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onFiles(files);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onBrowse();
    }
  }

  return (
    <div
      className={`dropzone${active ? ' is-active' : ''}${disabled ? ' is-disabled' : ''}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label="Drop an image or PDF, or browse files"
      onClick={() => {
        if (!disabled) onBrowse();
      }}
      onKeyDown={handleKeyDown}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="dropzone-icon">
        <UploadIcon />
      </div>
      <div className="dropzone-title">Drop an image or PDF</div>
      <div className="dropzone-sub">
        or <span className="dropzone-link">browse files</span>
      </div>
      <div className="dropzone-meta">JPEG · PNG · WebP · PDF &nbsp;·&nbsp; up to 50 MB</div>
    </div>
  );
}
