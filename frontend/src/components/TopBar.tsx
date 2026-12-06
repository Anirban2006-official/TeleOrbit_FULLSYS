import React from 'react';
import { Play, RotateCcw, Square } from 'lucide-react';
import type { ActiveTab, MissionPhase, MissionSummary } from '../types/telemetry';

interface TopBarProps {
  summary: MissionSummary;
  wsConnected: boolean;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onQuickSim: () => void;
  onDisconnect: () => void;
  onReset: () => void;
  onOverridePhase: (phase: MissionPhase) => void;
}

const PHASES: Array<{ key: MissionPhase; code: string; name: string }> = [
  { key: 'PRE_LAUNCH', code: '01', name: 'STAGING' },
  { key: 'ASCENT', code: '02', name: 'ASCENT' },
  { key: 'FREE_FALL', code: '03', name: 'FREE-FALL' },
  { key: 'IMPACT', code: '04', name: 'IMPACT' },
  { key: 'ROVER_NAV', code: '05', name: 'ROVER' },
  { key: 'MISSION_COMPLETE', code: '06', name: 'COMPLETE' },
];

const TABS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'mission', label: 'FLIGHT DECK' },
  { id: 'map', label: 'TACTICAL MAP' },
  { id: 'analytics', label: 'TELEMETRY' },
  { id: 'video', label: 'VIDEO / LIVE' },
  { id: 'ram', label: 'RAM REPORT' },
  { id: 'setup', label: 'COMMS & CERT' },
];

function fmtClock(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}

export const TopBar: React.FC<TopBarProps> = ({
  summary,
  wsConnected,
  activeTab,
  onSelectTab,
  onQuickSim,
  onDisconnect,
  onReset,
  onOverridePhase,
}) => {
  const activeIdx = PHASES.findIndex((p) => p.key === summary.phase);
  const roverRem = summary.rover.rover_remaining_s;
  const roverUrgent = summary.phase === 'ROVER_NAV' && roverRem <= 30;
  const roverWarn = summary.phase === 'ROVER_NAV' && roverRem > 30 && roverRem <= 60;

  return (
    <header className="cmd-bar no-print">
      {/* Row 1: Brand + Primary Navigation + Live Telemetry Clocks & RX Status */}
      <div className="cmd-primary">
        <div className="cmd-left">
          <div className="brand-mark">
            <img src="/team-bihongo-emblem.png" alt="Team Bihongo" />
            <div>
              <div className="brand-name">TEAM BIHONGO</div>
              <div className="brand-code">RUET · DETERR-A GCS</div>
            </div>
          </div>

          <nav className="deck-nav" aria-label="Primary sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`deck-tab ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => onSelectTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="cmd-right">
          {/* Mission Elapsed Time */}
          <div className="cmd-cell" title="Mission Elapsed Time">
            <div className="cmd-clock">
              <span className="cmd-clock-label">MET</span>
              <span className="cmd-clock-val mono">{fmtClock(summary.met_s)}</span>
            </div>
          </div>

          {/* 180s Rover Countdown */}
          <div className="cmd-cell" title="RQ-14 / CM-03 180-Second Autonomous Rover Window">
            <div className="cmd-clock">
              <span className="cmd-clock-label">ROV 180S</span>
              <span
                className="cmd-clock-val mono"
                style={{
                  color: roverUrgent
                    ? 'var(--crit)'
                    : roverWarn
                      ? 'var(--warn)'
                      : summary.phase === 'ROVER_NAV'
                        ? 'var(--accent)'
                        : 'var(--ink-primary)',
                }}
              >
                {fmtClock(roverRem)}
              </span>
            </div>
          </div>

          {/* Strict RS-08 RX-Only Hardware Indicator */}
          <div
            className="cmd-cell mono"
            style={{ fontSize: 11 }}
            title="Restriction RS-08: Ground Station operates in passive receive-only mode (0 TX bytes)."
          >
            <span className="led ok" />
            <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>RX-ONLY</span>
            <span style={{ color: 'var(--ink-muted)' }}>{summary.tx_bytes_sent} TX</span>
          </div>

          {/* RF Link Rate */}
          <div
            className="cmd-cell mono"
            style={{ fontSize: 11 }}
            title={`Source: ${summary.source_label} | WebSocket: ${wsConnected ? 'Online' : 'Reconnecting'}`}
          >
            <span
              className={`led ${
                summary.interference_alert ? 'crit' : summary.link_alive ? 'ok' : ''
              }`}
            />
            <span>{summary.telemetry_rate_hz.toFixed(1)} Hz</span>
            <span style={{ color: 'var(--ink-muted)' }}>{summary.packet_count} pkt</span>
          </div>

          {/* Primary Session Controls */}
          <div className="cmd-cell" style={{ gap: 6, paddingRight: 0 }}>
            {!summary.source_connected ? (
              <button className="btn btn-accent btn-sm" onClick={onQuickSim}>
                <Play size={11} /> SIMULATE
              </button>
            ) : (
              <button className="btn btn-danger btn-sm" onClick={onDisconnect}>
                <Square size={10} /> STOP RX
              </button>
            )}
            <button className="btn btn-sm" onClick={onReset} title="Clear active telemetry buffer">
              <RotateCcw size={11} />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Compact Mission Phase Sequencer + Active RF/Source Strip */}
      <div className="phase-ribbon">
        <div className="phase-track" title="Click a phase to manually override if required">
          {PHASES.map((p, idx) => {
            const isActive = p.key === summary.phase;
            const isDone = idx < activeIdx;
            const cls = isActive
              ? p.key === 'IMPACT'
                ? 'phase-node active-crit'
                : 'phase-node active'
              : isDone
                ? 'phase-node done'
                : 'phase-node';
            return (
              <React.Fragment key={p.key}>
                {idx > 0 && <span className="phase-sep">/</span>}
                <button className={cls} onClick={() => onOverridePhase(p.key)}>
                  <span className="phase-idx">{p.code}</span>
                  <span>{p.name}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="ribbon-meta mono">
          {summary.interference_alert && (
            <span className="tag tag-crit">RF INTERFERENCE · CHECK RQ-12</span>
          )}
          <span>
            TEL <strong style={{ color: 'var(--ink-primary)' }}>{summary.rf_config.telemetry_freq_mhz.toFixed(1)} MHz</strong>
          </span>
          <span>
            VID <strong style={{ color: 'var(--ink-primary)' }}>{(summary.rf_config.video_freq_mhz / 1000).toFixed(1)} GHz</strong>
          </span>
          <span style={{ color: 'var(--ink-muted)' }}>{summary.source_label}</span>
        </div>
      </div>
    </header>
  );
};
