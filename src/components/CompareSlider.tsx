import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { CollapseIcon, ExpandIcon, LogoIcon, Spinner } from './Icons';

interface CompareSliderProps {
  originalUrl: string | null;
  compressedUrl: string | null;
  aspectRatio: number;
  loading: boolean;
  hasResult: boolean;
}

export function CompareSlider({
  originalUrl,
  compressedUrl,
  aspectRatio,
  loading,
  hasResult,
}: CompareSliderProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const hadExpanded = useRef(false);
  const dragging = useRef(false);
  const [position, setPosition] = useState(50);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) {
      if (hadExpanded.current) {
        hadExpanded.current = false;
        expandButtonRef.current?.focus();
      }
      return;
    }

    hadExpanded.current = true;
    expandButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleEscape);
    };
  }, [expanded]);

  function updateFromClientX(clientX: number) {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const next = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.min(100, Math.max(0, next)));
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!compressedUrl) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateFromClientX(event.clientX);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current) updateFromClientX(event.clientX);
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      setPosition((value) => Math.max(0, value - 2));
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      setPosition((value) => Math.min(100, value + 2));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setPosition(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setPosition(100);
    }
  }

  const style = {
    '--ar': String(Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 4 / 3),
  } as CSSProperties;

  const compareNode = (
    <div
      ref={frameRef}
      className={`compare${compressedUrl ? ' is-comparable' : ''}${expanded ? ' is-expanded' : ''}`}
      style={style}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? true : undefined}
      aria-label={expanded ? 'Full-screen comparison' : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {compressedUrl && originalUrl ? (
        <>
          <img className="compare-image" src={compressedUrl} alt="Compressed preview" draggable={false} />
          <div
            className="compare-original"
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
          >
            <img className="compare-image" src={originalUrl} alt="Original preview" draggable={false} />
          </div>
          <div className="compare-divider" style={{ left: `${position}%` }}>
            <button
              type="button"
              className="compare-handle"
              role="slider"
              aria-label="Before and after comparison"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(position)}
              aria-valuetext={`${Math.round(position)} percent original`}
              onKeyDown={handleKeyDown}
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="m10 8-4 4 4 4M14 8l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <span className="compare-tag compare-tag-left">Original</span>
          <span className="compare-tag compare-tag-right">Compressed</span>
        </>
      ) : originalUrl ? (
        <img className="compare-image" src={originalUrl} alt="Original preview" draggable={false} />
      ) : (
        <div className="compare-placeholder">
          <LogoIcon />
        </div>
      )}

      {originalUrl && (
        <button
          ref={expandButtonRef}
          type="button"
          className="compare-expand"
          aria-label={expanded ? 'Close full-screen comparison' : 'Open full-screen comparison'}
          aria-expanded={expanded}
          title={expanded ? 'Close full-screen comparison (Esc)' : 'Full-screen comparison'}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((value) => !value);
          }}
        >
          {expanded ? <CollapseIcon /> : <ExpandIcon />}
          <span>{expanded ? 'Close' : 'Expand'}</span>
        </button>
      )}

      {expanded && <span className="compare-esc">Esc to close</span>}

      {loading && (
        <div className="compare-loading" role="status">
          <Spinner />
          <span>{hasResult ? 'Recompressing…' : 'Compressing…'}</span>
        </div>
      )}
    </div>
  );

  if (expanded) {
    return (
      <>
        <div className="compare-frame" aria-hidden="true">
          <div className="compare is-placeholder" style={style} />
        </div>
        {createPortal(compareNode, document.body)}
      </>
    );
  }

  return <div className="compare-frame">{compareNode}</div>;
}
