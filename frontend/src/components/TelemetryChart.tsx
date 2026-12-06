import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { TelemetryFrame } from '../types/telemetry';

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  accessor: (f: TelemetryFrame) => number | null | undefined;
  lineWidth?: number;
  dashed?: boolean;
}

export interface ChartBand {
  yMin: number;
  yMax: number;
  color: string;
  label: string;
}

export interface ChartThreshold {
  y: number;
  color: string;
  label: string;
}

interface TelemetryChartProps {
  title: string;
  unit: string;
  frames: TelemetryFrame[];
  series: ChartSeries[];
  height?: number;
  band?: ChartBand;
  thresholds?: ChartThreshold[];
  verticalMarkerMet?: number | null;
  verticalMarkerLabel?: string;
  yMinFixed?: number;
  yMaxFixed?: number;
  maxPoints?: number;
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  title,
  unit,
  frames,
  series,
  height = 196,
  band,
  thresholds = [],
  verticalMarkerMet,
  verticalMarkerLabel = 'TD',
  yMinFixed,
  yMaxFixed,
  maxPoints = 600,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [width, setWidth] = useState<number>(520);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 40) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleFrames = frames.length > maxPoints ? frames.slice(frames.length - maxPoints) : frames;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#06090e';
    ctx.fillRect(0, 0, width, height);

    const padL = 44;
    const padR = 10;
    const padT = 10;
    const padB = 22;
    const plotW = Math.max(10, width - padL - padR);
    const plotH = Math.max(10, height - padT - padB);

    const activeSeries = series.filter((s) => !hiddenKeys[s.key]);

    let yMin = yMinFixed !== undefined ? yMinFixed : Infinity;
    let yMax = yMaxFixed !== undefined ? yMaxFixed : -Infinity;

    if (yMinFixed === undefined || yMaxFixed === undefined) {
      for (const f of visibleFrames) {
        for (const s of activeSeries) {
          const v = s.accessor(f);
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            if (yMinFixed === undefined && v < yMin) yMin = v;
            if (yMaxFixed === undefined && v > yMax) yMax = v;
          }
        }
      }
      if (band) {
        if (yMinFixed === undefined) yMin = Math.min(yMin, band.yMin);
        if (yMaxFixed === undefined) yMax = Math.max(yMax, band.yMax);
      }
      if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
        yMin = 0;
        yMax = 10;
      } else if (Math.abs(yMax - yMin) < 0.001) {
        yMin -= 1;
        yMax += 1;
      } else {
        const span = yMax - yMin;
        if (yMinFixed === undefined) yMin -= span * 0.08;
        if (yMaxFixed === undefined) yMax += span * 0.1;
      }
    }

    const xMin = visibleFrames.length > 0 ? visibleFrames[0].met_s : 0;
    const xMax =
      visibleFrames.length > 1
        ? Math.max(xMin + 1, visibleFrames[visibleFrames.length - 1].met_s)
        : xMin + 10;

    const toX = (met: number) => padL + ((met - xMin) / (xMax - xMin)) * plotW;
    const toY = (val: number) => padT + (1 - (val - yMin) / (yMax - yMin)) * plotH;

    // Plot frame border
    ctx.strokeStyle = '#18202d';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    // Fine oscilloscope gridlines
    ctx.font = '10px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
    ctx.fillStyle = '#5f6d82';

    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const ratio = i / yTicks;
      const yVal = yMax - ratio * (yMax - yMin);
      const py = Math.round(padT + ratio * plotH) + 0.5;
      if (i > 0 && i < yTicks) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
        ctx.restore();
      }
      ctx.textAlign = 'right';
      ctx.fillText(Math.abs(yVal) >= 100 ? yVal.toFixed(0) : yVal.toFixed(1), padL - 5, py + 3);
    }

    const xTicks = 5;
    for (let i = 0; i <= xTicks; i++) {
      const ratio = i / xTicks;
      const met = xMin + ratio * (xMax - xMin);
      const px = Math.round(padL + ratio * plotW) + 0.5;
      if (i > 0 && i < xTicks) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
        ctx.restore();
      }
      ctx.textAlign = 'center';
      ctx.fillText(`${met.toFixed(0)}s`, px, height - 6);
    }

    // Clip to data box
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL + 1, padT + 1, plotW - 2, plotH - 2);
    ctx.clip();

    // Target Altitude Window Band
    if (band) {
      const pyTop = toY(band.yMax);
      const pyBot = toY(band.yMin);
      ctx.fillStyle = band.color;
      ctx.fillRect(padL, pyTop, plotW, Math.max(1, pyBot - pyTop));
      ctx.strokeStyle = 'rgba(232, 107, 26, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, pyTop);
      ctx.lineTo(padL + plotW, pyTop);
      ctx.moveTo(padL, pyBot);
      ctx.lineTo(padL + plotW, pyBot);
      ctx.stroke();
      ctx.fillStyle = 'rgba(232, 107, 26, 0.72)';
      ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(band.label, padL + plotW - 6, pyTop + 11);
    }

    // Threshold horizontal rules
    for (const th of thresholds) {
      if (th.y >= yMin && th.y <= yMax) {
        const py = Math.round(toY(th.y)) + 0.5;
        ctx.save();
        ctx.strokeStyle = th.color;
        ctx.globalAlpha = 0.65;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = th.color;
        ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(th.label, padL + 5, py - 4);
        ctx.restore();
      }
    }

    // Touchdown Vertical Marker
    if (
      verticalMarkerMet !== null &&
      verticalMarkerMet !== undefined &&
      verticalMarkerMet >= xMin &&
      verticalMarkerMet <= xMax
    ) {
      const px = Math.round(toX(verticalMarkerMet)) + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.font = '700 9px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(verticalMarkerLabel, px + 4, padT + 11);
      ctx.restore();
    }

    // Traces
    for (const s of activeSeries) {
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth ?? 1.5;
      ctx.lineJoin = 'round';
      if (s.dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      let started = false;
      for (const f of visibleFrames) {
        const v = s.accessor(f);
        if (v === null || v === undefined || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const px = toX(f.met_s);
        const py = toY(v);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Precision Hover Crosshair + Readout Stamp
    if (hoverIdx !== null && visibleFrames[hoverIdx]) {
      const hf = visibleFrames[hoverIdx];
      const px = Math.round(toX(hf.met_s)) + 0.5;
      ctx.strokeStyle = 'rgba(234, 230, 225, 0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();

      for (const s of activeSeries) {
        const v = s.accessor(hf);
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          ctx.fillStyle = s.color;
          ctx.fillRect(px - 2.5, toY(v) - 2.5, 5, 5);
        }
      }

      // Time cursor badge
      const tag = `T+${hf.met_s.toFixed(1)}s`;
      ctx.font = '600 9.5px "JetBrains Mono", Consolas, monospace';
      const tw = ctx.measureText(tag).width + 10;
      const bx = px + 6 + tw > padL + plotW ? px - 6 - tw : px + 6;
      ctx.fillStyle = '#0c1017';
      ctx.fillRect(bx, padT + 4, tw, 16);
      ctx.strokeStyle = '#273244';
      ctx.strokeRect(bx + 0.5, padT + 4.5, tw - 1, 15);
      ctx.fillStyle = '#eae6e1';
      ctx.textAlign = 'left';
      ctx.fillText(tag, bx + 5, padT + 15);
    }

    ctx.restore();

    if (visibleFrames.length === 0) {
      ctx.fillStyle = '#475569';
      ctx.font = '11px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('NO TELEMETRY SIGNAL', padL + plotW / 2, padT + plotH / 2 + 3);
    }
  }, [
    visibleFrames,
    series,
    hiddenKeys,
    width,
    height,
    band,
    thresholds,
    verticalMarkerMet,
    verticalMarkerLabel,
    yMinFixed,
    yMaxFixed,
    hoverIdx,
  ]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (visibleFrames.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padL = 44;
    const padR = 10;
    const plotW = Math.max(10, width - padL - padR);
    const ratio = Math.max(0, Math.min(1, (x - padL) / plotW));
    setHoverIdx(Math.round(ratio * (visibleFrames.length - 1)));
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `TEAMBIHONGO-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    a.click();
  };

  const sample = hoverIdx !== null ? visibleFrames[hoverIdx] : visibleFrames[visibleFrames.length - 1];

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-label">
          <strong>{title}</strong>
          <span className="mono">{unit}</span>
        </div>
        <div className="panel-actions">
          {series.map((s) => {
            const val = sample ? s.accessor(sample) : null;
            const off = !!hiddenKeys[s.key];
            return (
              <button
                key={s.key}
                onClick={() => setHiddenKeys((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  height: 20,
                  padding: '0 6px',
                  border: '1px solid transparent',
                  borderRadius: 2,
                  background: off ? 'transparent' : 'rgba(255,255,255,0.03)',
                  color: off ? 'var(--ink-dim)' : 'var(--ink-secondary)',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
                title={`Toggle ${s.label} trace`}
              >
                <span style={{ width: 8, height: 2, background: off ? '#334155' : s.color }} />
                <span>{s.label}</span>
                {val !== null && val !== undefined && Number.isFinite(val) && (
                  <span className="mono" style={{ color: off ? 'var(--ink-dim)' : 'var(--ink-primary)', fontWeight: 600 }}>
                    {val.toFixed(2)}
                  </span>
                )}
              </button>
            );
          })}
          <button
            className="btn btn-xs btn-ghost"
            onClick={handleExportPng}
            title="Save PNG snapshot for RAM Phase B report"
          >
            <Download size={11} />
          </button>
        </div>
      </div>

      <div ref={wrapRef} style={{ width: '100%', lineHeight: 0 }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height, display: 'block', cursor: 'crosshair' }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        />
      </div>
    </div>
  );
};
