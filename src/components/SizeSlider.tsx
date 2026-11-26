import type { CSSProperties } from 'react';
import { formatBytes } from '../lib/format';

export interface SizeSliderConfig {
  min: number;
  max: number;
  step: number;
  initial: number;
}

interface SizeSliderProps {
  config: SizeSliderConfig;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

export function SizeSlider({ config, value, onChange, disabled = false }: SizeSliderProps) {
  const rangeDisabled = disabled || config.min >= config.max;
  const progress =
    config.max > config.min
      ? ((value - config.min) / (config.max - config.min)) * 100
      : 100;

  return (
    <div className="size-slider">
      <div className="size-slider-head">
        <label htmlFor="target-size">Target size</label>
        <output htmlFor="target-size">{formatBytes(value)}</output>
      </div>
      <div className="size-slider-track">
        <input
          id="target-size"
          type="range"
          min={config.min}
          max={config.max}
          step={config.step}
          value={value}
          disabled={rangeDisabled}
          aria-valuetext={`Target ${formatBytes(value)}`}
          style={{ '--fill': `${progress}%` } as CSSProperties}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
      </div>
      <div className="size-slider-scale">
        <span>{formatBytes(config.min)}</span>
        <span className="size-slider-step">steps of {formatBytes(config.step)}</span>
        <span>{formatBytes(config.max)}</span>
      </div>
    </div>
  );
}
