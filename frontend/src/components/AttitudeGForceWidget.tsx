import React from 'react';
import type { MissionSummary, TelemetryFrame } from '../types/telemetry';

interface AttitudeGForceWidgetProps {
  summary: MissionSummary;
  latest: TelemetryFrame | null;
}

export const AttitudeGForceWidget: React.FC<AttitudeGForceWidgetProps> = ({ summary, latest }) => {
  const ax = latest?.ax_g ?? 0;
  const ay = latest?.ay_g ?? 0;
  const az = latest?.az_g ?? 1;
  const mag = latest?.accel_mag_g ?? 1;
  const peakG = summary.peak_impact_g;
  const warnG = summary.gs_config.egg_shock_warn_g;
  const critG = summary.gs_config.egg_shock_crit_g;
  const scaleMax = Math.max(critG * 1.25, 50);
  const peakPct = Math.min(100, (peakG / scaleMax) * 100);
  const warnPct = Math.min(100, (warnG / scaleMax) * 100);

  const axisRow = (axis: string, val: number, color: string) => {
    const clamped = Math.max(-4, Math.min(4, val));
    const pct = (Math.abs(clamped) / 4) * 50;
    const left = clamped >= 0 ? 50 : 50 - pct;
    return (
      <div
        key={axis}
        style={{ display: 'grid', gridTemplateColumns: '22px 1fr 62px', alignItems: 'center', gap: 8 }}
      >
        <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-secondary)' }}>
          {axis}
        </span>
        <div style={{ position: 'relative', height: 6, background: '#141b26' }}>
          <div style={{ position: 'absolute', left: '50%', top: -1, bottom: -1, width: 1, background: '#36455c' }} />
          <div style={{ position: 'absolute', left: `${left}%`, width: `${pct}%`, top: 0, bottom: 0, background: color }} />
        </div>
        <span className="mono" style={{ fontSize: 11, textAlign: 'right', color: 'var(--ink-primary)' }}>
          {val >= 0 ? '+' : ''}
          {val.toFixed(2)} g
        </span>
      </div>
    );
  };

  const shockColor =
    summary.egg_impact_status === 'CRITICAL'
      ? 'var(--crit)'
      : summary.egg_impact_status === 'CAUTION'
        ? 'var(--warn)'
        : summary.egg_impact_status === 'NOMINAL'
          ? 'var(--ok)'
          : 'var(--ink-muted)';

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-label">
          <strong>IMU & IMPACT LOAD</strong>
          <span className="mono">CM-01 PAYLOAD</span>
        </div>
        <span
          className={`tag ${
            summary.egg_impact_status === 'NOMINAL'
              ? 'tag-PASS'
              : summary.egg_impact_status === 'CAUTION'
                ? 'tag-WARN'
                : summary.egg_impact_status === 'CRITICAL'
                  ? 'tag-FAIL'
                  : 'tag-PENDING'
          }`}
        >
          {summary.egg_impact_status}
        </span>
      </div>

      <div className="panel-body" style={{ padding: 0 }}>
        <div style={{ padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {axisRow('AX', ax, '#60a5fa')}
          {axisRow('AY', ay, '#9aa6b8')}
          {axisRow('AZ', az, '#e86b1a')}
        </div>

        <div className="kv-grid" style={{ borderLeft: 'none' }}>
          <div className="kv-cell" style={{ borderBottom: 'none' }}>
            <div className="kv-label">VECTOR MAGNITUDE</div>
            <div className="kv-value mono">
              {mag.toFixed(2)} g{' '}
              <span style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontWeight: 500 }}>
                ({(mag * 9.80665).toFixed(1)} m/s²)
              </span>
            </div>
            <div className="kv-sub mono">
              {mag < 0.35 && latest ? (
                <span style={{ color: 'var(--warn)', fontWeight: 700 }}>MICROGRAVITY FREE-FALL</span>
              ) : (
                `FALL DUR ${summary.free_fall_duration_s.toFixed(2)} s`
              )}
            </div>
          </div>

          <div className="kv-cell" style={{ borderBottom: 'none', borderRight: 'none' }}>
            <div className="kv-label">PEAK SHOCK</div>
            <div className="kv-value mono" style={{ color: shockColor }}>
              {peakG > 0 ? `${peakG.toFixed(1)} g` : '—'}
            </div>
            <div style={{ position: 'relative', height: 4, background: '#141b26', marginTop: 5 }}>
              <div style={{ width: `${peakPct}%`, height: '100%', background: shockColor }} />
              <div
                style={{
                  position: 'absolute',
                  left: `${warnPct}%`,
                  top: -2,
                  bottom: -2,
                  width: 1,
                  background: 'var(--warn)',
                }}
                title={`Caution threshold: ${warnG} g`}
              />
            </div>
            <div className="kv-sub mono" style={{ marginTop: 3 }}>
              WARN {warnG}g · CRIT {critG}g
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
