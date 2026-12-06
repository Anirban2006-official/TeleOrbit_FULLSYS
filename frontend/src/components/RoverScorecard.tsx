import React from 'react';
import type { MissionSummary } from '../types/telemetry';

interface RoverScorecardProps {
  summary: MissionSummary;
}

export const RoverScorecard: React.FC<RoverScorecardProps> = ({ summary }) => {
  const r = summary.rover;
  const limit = summary.gs_config.rover_time_limit_s;
  const timePct = Math.min(100, (r.rover_elapsed_s / Math.max(1, limit)) * 100);
  const progressPct = Math.max(0, Math.min(100, r.net_progress_pct));

  const bearing = r.bearing_to_gs_deg ?? 0;
  const heading = r.rover_heading_deg ?? bearing;
  const errDeg = r.current_heading_error_deg;

  const ticks = Array.from({ length: 24 }, (_, i) => i * 15);

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-label">
          <strong>ROVER TELEMETRY</strong>
          <span className="mono">RQ-14 / CM-03</span>
        </div>
        <span
          className={`tag ${
            r.arrived ? 'tag-PASS' : summary.phase === 'ROVER_NAV' ? 'tag-accent' : 'tag-PENDING'
          }`}
        >
          {r.arrived ? 'ARRIVED' : summary.phase === 'ROVER_NAV' ? 'ACTIVE NAV' : 'STANDBY'}
        </span>
      </div>

      <div className="panel-body" style={{ padding: 0 }}>
        {/* 180s Window Bar */}
        <div style={{ padding: '7px 10px', borderBottom: '1px solid var(--border-hairline)' }}>
          <div
            className="mono"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 10.5,
              marginBottom: 4,
              color: 'var(--ink-secondary)',
            }}
          >
            <span>SURFACE WINDOW ({limit.toFixed(0)}s LIMIT)</span>
            <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
              {r.rover_elapsed_s.toFixed(1)}s ELAPSED · {r.rover_remaining_s.toFixed(1)}s REM
            </span>
          </div>
          <div className="bar-track">
            <div
              className="bar-fill"
              style={{
                width: `${timePct}%`,
                background:
                  r.rover_remaining_s < 30
                    ? 'var(--crit)'
                    : r.rover_remaining_s < 60
                      ? 'var(--warn)'
                      : 'var(--accent)',
              }}
            />
          </div>
        </div>

        {/* Metrics Grid + Aviation HSI Heading/Bearing Indicator */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 142px' }}>
          <div className="kv-grid" style={{ borderTop: 'none', borderLeft: 'none' }}>
            <div className="kv-cell">
              <div className="kv-label">GS PROXIMITY</div>
              <div
                className="kv-value mono"
                style={{ color: r.arrived ? 'var(--ok)' : 'var(--ink-primary)' }}
              >
                {r.current_dist_to_gs_m !== null ? `${r.current_dist_to_gs_m.toFixed(2)} m` : '—'}
              </div>
              <div className="kv-sub mono">
                INIT {r.initial_dist_to_gs_m !== null ? `${r.initial_dist_to_gs_m.toFixed(1)}m` : '—'} · MIN{' '}
                {r.min_dist_to_gs_m !== null ? `${r.min_dist_to_gs_m.toFixed(1)}m` : '—'}
              </div>
            </div>

            <div className="kv-cell">
              <div className="kv-label">NET PROGRESS</div>
              <div className="kv-value mono">
                {r.net_progress_m.toFixed(1)} m{' '}
                <span style={{ fontSize: 11, color: 'var(--accent)' }}>({progressPct.toFixed(0)}%)</span>
              </div>
              <div className="bar-track" style={{ marginTop: 4, height: 3 }}>
                <div className="bar-fill" style={{ width: `${progressPct}%`, background: 'var(--ok)' }} />
              </div>
            </div>

            <div className="kv-cell" style={{ borderBottom: 'none' }}>
              <div className="kv-label">ODOMETER / SPEED</div>
              <div className="kv-value mono">{r.distance_traveled_m.toFixed(2)} m</div>
              <div className="kv-sub mono">AVG {r.avg_speed_ms.toFixed(2)} m/s</div>
            </div>

            <div className="kv-cell" style={{ borderBottom: 'none' }}>
              <div className="kv-label">CONTINUITY / ALIGN</div>
              <div
                className="kv-value mono"
                style={{ color: r.operative_continuity_pct >= 80 ? 'var(--ok)' : 'var(--warn)' }}
              >
                {r.operative_continuity_pct.toFixed(1)}%
              </div>
              <div className="kv-sub mono">
                MEAN Δθ {r.avg_heading_error_deg !== null ? `${r.avg_heading_error_deg.toFixed(0)}°` : '—'}
              </div>
            </div>
          </div>

          {/* Precision HSI Compass Rose */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 8,
              background: '#06090e',
            }}
          >
            <svg width="114" height="114" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="52" fill="#090d14" stroke="#222c3c" strokeWidth="1.2" />
              <circle cx="60" cy="60" r="34" fill="none" stroke="#18202d" strokeDasharray="2 3" />

              {ticks.map((deg) => {
                const rad = ((deg - 90) * Math.PI) / 180;
                const major = deg % 45 === 0;
                const r1 = major ? 44 : 48;
                return (
                  <line
                    key={deg}
                    x1={60 + Math.cos(rad) * r1}
                    y1={60 + Math.sin(rad) * r1}
                    x2={60 + Math.cos(rad) * 52}
                    y2={60 + Math.sin(rad) * 52}
                    stroke={major ? '#5f6d82' : '#263144'}
                    strokeWidth={major ? 1.2 : 0.8}
                  />
                );
              })}

              <text x="60" y="21" textAnchor="middle" fill="#eae6e1" fontSize="8.5" fontFamily="monospace" fontWeight="700">N</text>
              <text x="101" y="63" textAnchor="middle" fill="#5f6d82" fontSize="8" fontFamily="monospace">E</text>
              <text x="60" y="104" textAnchor="middle" fill="#5f6d82" fontSize="8" fontFamily="monospace">S</text>
              <text x="19" y="63" textAnchor="middle" fill="#5f6d82" fontSize="8" fontFamily="monospace">W</text>

              {/* Target Bearing Bug (Green) */}
              {r.bearing_to_gs_deg !== null && (
                <g transform={`rotate(${bearing} 60 60)`}>
                  <line x1="60" y1="60" x2="60" y2="14" stroke="#22c55e" strokeWidth="1.2" strokeDasharray="3 2" />
                  <polygon points="60,8 64,15 56,15" fill="#22c55e" />
                </g>
              )}

              {/* Live Rover Heading Pointer (Orange) */}
              {r.rover_heading_deg !== null && (
                <g transform={`rotate(${heading} 60 60)`}>
                  <polygon points="60,22 64,60 60,54 56,60" fill="#e86b1a" />
                </g>
              )}

              <circle cx="60" cy="60" r="3" fill="#eae6e1" />
            </svg>
            <div className="mono" style={{ fontSize: 10, color: 'var(--ink-secondary)', marginTop: 2 }}>
              BRG {bearing.toFixed(0)}° · Δθ{' '}
              <span style={{ color: errDeg !== null && errDeg < 25 ? 'var(--ok)' : 'var(--warn)' }}>
                {errDeg !== null ? `${errDeg.toFixed(0)}°` : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
