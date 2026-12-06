import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { AttitudeGForceWidget } from './components/AttitudeGForceWidget';
import { CommsAndCertPanel } from './components/CommsAndCertPanel';
import { RamReportPanel } from './components/RamReportPanel';
import { RoverScorecard } from './components/RoverScorecard';
import { TacticalMap } from './components/TacticalMap';
import { TelemetryChart } from './components/TelemetryChart';
import { TopBar } from './components/TopBar';
import { VideoBroadcastStudio } from './components/VideoBroadcastStudio';
import { createTelemetrySocket, gcsApi } from './services/api';
import type { ActiveTab, MissionPhase, MissionSummary, TelemetryFrame } from './types/telemetry';

const INITIAL_SUMMARY: MissionSummary = {
  session_id: null,
  team_name: 'Team Bihongo',
  institution: 'RUET CanSat Team',
  contest: 'CanSat World Contest 2027 — PEU UNAM (DeTerrA Mission)',
  phase: 'PRE_LAUNCH',
  started_at: null,
  met_s: 0,
  source_connected: false,
  source_type: 'IDLE',
  source_label: 'Disconnected',
  rx_only_compliant: true,
  tx_bytes_sent: 0,
  packet_count: 0,
  malformed_packets: 0,
  expected_packets: 0,
  packet_loss_pct: 0,
  telemetry_rate_hz: 0,
  link_alive: false,
  seconds_since_last_pkt: null,
  interference_alert: false,
  ref_pressure_hpa: null,
  max_baro_alt_m: 0,
  release_alt_m: null,
  in_release_window_30_50m: null,
  free_fall_duration_s: 0,
  max_descent_speed_ms: 0,
  peak_impact_g: 0,
  impact_met_s: null,
  egg_impact_status: 'PENDING',
  min_temp_c: null,
  max_temp_c: null,
  min_pressure_hpa: null,
  max_pressure_hpa: null,
  avg_rssi_dbm: null,
  min_rssi_dbm: null,
  avg_snr_db: null,
  rover: {
    touchdown_lat: null,
    touchdown_lon: null,
    initial_dist_to_gs_m: null,
    current_dist_to_gs_m: null,
    min_dist_to_gs_m: null,
    distance_traveled_m: 0,
    net_progress_m: 0,
    net_progress_pct: 0,
    avg_heading_error_deg: null,
    current_heading_error_deg: null,
    bearing_to_gs_deg: null,
    rover_heading_deg: null,
    operative_continuity_pct: 100,
    active_moving_s: 0,
    rover_elapsed_s: 0,
    rover_remaining_s: 180,
    within_180s_limit: true,
    arrived: false,
    avg_speed_ms: 0,
  },
  rf_config: {
    telemetry_freq_mhz: 433.0,
    telemetry_modulation: 'LoRa',
    bandwidth_khz: 125.0,
    spreading_factor: 7,
    coding_rate: '4/5',
    sync_word: '0x12',
    channel_id: 'CH-01 (433.000 MHz)',
    antenna_type: '433 MHz 5-Element Yagi (Telemetry Dedicated)',
    video_freq_mhz: 5800.0,
    video_channel: '5.8 GHz Raceband R1 (5658 MHz)',
    video_antenna_type: '5.8 GHz Helical + Omni Diversity (Video Dedicated)',
    locked_for_mission: false,
    interference_log: [],
  },
  gs_config: {
    gs_lat: 19.332608,
    gs_lon: -99.18695,
    gs_alt_m: 2280.0,
    ref_pressure_hpa: null,
    egg_shock_warn_g: 25.0,
    egg_shock_crit_g: 40.0,
    rover_arrival_radius_m: 1.5,
    rover_time_limit_s: 180.0,
    drop_alt_min_m: 30.0,
    drop_alt_max_m: 50.0,
    operator_name: 'GS Operator — Team Bihongo',
    satellite_handler_name: 'CanSat Handler — Team Bihongo',
  },
  parser_config: {
    format_mode: 'auto',
    accel_unit: 'g',
    pressure_unit: 'auto',
    csv_delimiter: ',',
    custom_columns: {},
  },
  egg_post_inspection: 'PENDING',
  structural_inspection: 'PENDING',
  video_received: false,
  video_broadcasted: false,
  ram_conclusions: '',
  checklist_state: {},
  success_criteria: [],
  events: [],
};

function playPhaseTone(freqHz: number, durationMs = 160) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freqHz;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  } catch {
    // ignore
  }
}

export const App: React.FC = () => {
  const isBroadcastPopup = useMemo(
    () => new URLSearchParams(window.location.search).get('mode') === 'broadcast',
    [],
  );

  const [summary, setSummary] = useState<MissionSummary>(INITIAL_SUMMARY);
  const [frames, setFrames] = useState<TelemetryFrame[]>([]);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('mission');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);
  const prevPhaseRef = useRef<MissionPhase>('PRE_LAUNCH');

  useEffect(() => {
    const cleanup = createTelemetrySocket({
      onBootstrap: (s, f) => {
        setSummary(s);
        setFrames(f);
        prevPhaseRef.current = s.phase;
      },
      onFrame: (frame, s) => {
        setSummary(s);
        setFrames((prev) => {
          const next = [...prev, frame];
          return next.length > 1800 ? next.slice(next.length - 1800) : next;
        });
      },
      onSummary: (s) => setSummary(s),
      onReset: (s) => {
        setSummary(s);
        setFrames([]);
        prevPhaseRef.current = s.phase;
      },
      onConnectionChange: setWsConnected,
    });
    return cleanup;
  }, []);

  useEffect(() => {
    if (prevPhaseRef.current !== summary.phase) {
      if (soundEnabled) {
        if (summary.phase === 'FREE_FALL') playPhaseTone(660, 180);
        else if (summary.phase === 'IMPACT') playPhaseTone(440, 260);
        else if (summary.phase === 'MISSION_COMPLETE') playPhaseTone(880, 300);
      }
      prevPhaseRef.current = summary.phase;
    }
  }, [summary.phase, soundEnabled]);

  const latest = frames.length > 0 ? frames[frames.length - 1] : null;

  const refreshSummary = useCallback(async () => {
    try {
      setSummary(await gcsApi.getSummary());
    } catch {
      // ignore
    }
  }, []);

  if (isBroadcastPopup) {
    return <VideoBroadcastStudio summary={summary} latest={latest} fullscreenBroadcast />;
  }

  return (
    <div className="gcs-shell">
      <TopBar
        summary={summary}
        wsConnected={wsConnected}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onQuickSim={() => void gcsApi.startSimulator('nominal', 5, 2.0)}
        onDisconnect={() => void gcsApi.disconnect()}
        onReset={() => void gcsApi.resetMission()}
        onOverridePhase={(p) => void gcsApi.overridePhase(p)}
      />

      {/* Docked Primary Flight Telemetry Strip (Always visible on Flight Deck) */}
      {activeTab === 'mission' && (
        <section className="telem-strip no-print" aria-label="Primary telemetry readouts">
          <div className="telem-cell">
            <div className="telem-k">
              <span>ALTITUDE AGL</span>
              <button
                className="btn btn-xs btn-ghost"
                style={{ height: 16, padding: '0 4px', fontSize: 9.5 }}
                onClick={() => void gcsApi.tareBarometer()}
                title="Zero barometric altitude to current ground pressure"
              >
                TARE
              </button>
            </div>
            <div className="telem-v mono">
              {latest ? latest.baro_alt_m.toFixed(1) : '0.0'}
              <span className="telem-u">m</span>
            </div>
            <div className="telem-sub mono">
              MAX {summary.max_baro_alt_m.toFixed(1)} m · WIN 30–50 m
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>VERTICAL VEL</span>
            </div>
            <div className="telem-v mono">
              {latest ? (latest.vert_vel_ms >= 0 ? '+' : '') + latest.vert_vel_ms.toFixed(1) : '0.0'}
              <span className="telem-u">m/s</span>
            </div>
            <div className="telem-sub mono">
              FF {summary.free_fall_duration_s.toFixed(2)} s · MAX {summary.max_descent_speed_ms.toFixed(1)} m/s
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>ACCEL |A|</span>
              <span
                className="mono"
                style={{
                  color:
                    summary.egg_impact_status === 'CRITICAL'
                      ? 'var(--crit)'
                      : summary.egg_impact_status === 'CAUTION'
                        ? 'var(--warn)'
                        : summary.egg_impact_status === 'NOMINAL'
                          ? 'var(--ok)'
                          : 'var(--ink-muted)',
                }}
              >
                {summary.egg_impact_status}
              </span>
            </div>
            <div className="telem-v mono">
              {latest ? latest.accel_mag_g.toFixed(2) : '1.00'}
              <span className="telem-u">g</span>
            </div>
            <div className="telem-sub mono">
              PEAK {summary.peak_impact_g > 0 ? `${summary.peak_impact_g.toFixed(1)} g` : '—'}
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>GS RANGE</span>
              <span className="mono">{latest?.gps_sats ?? 0} SAT</span>
            </div>
            <div
              className="telem-v mono"
              style={{ color: summary.rover.arrived ? 'var(--ok)' : 'var(--ink-primary)' }}
            >
              {latest?.dist_to_gs_m !== null && latest?.dist_to_gs_m !== undefined
                ? latest.dist_to_gs_m.toFixed(1)
                : '—'}
              <span className="telem-u">m</span>
            </div>
            <div className="telem-sub mono">
              NET {summary.rover.net_progress_pct.toFixed(0)}% · TRV {summary.rover.distance_traveled_m.toFixed(1)} m
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>PRESSURE</span>
            </div>
            <div className="telem-v mono">
              {latest ? latest.pressure_hpa.toFixed(1) : '—'}
              <span className="telem-u">hPa</span>
            </div>
            <div className="telem-sub mono">
              QNH {summary.ref_pressure_hpa !== null ? summary.ref_pressure_hpa.toFixed(1) : 'AUTO'} hPa
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>TEMPERATURE</span>
            </div>
            <div className="telem-v mono">
              {latest ? latest.temperature_c.toFixed(1) : '—'}
              <span className="telem-u">°C</span>
            </div>
            <div className="telem-sub mono">
              {summary.min_temp_c !== null
                ? `${summary.min_temp_c.toFixed(1)} – ${summary.max_temp_c?.toFixed(1)} °C`
                : 'RANGE —'}
            </div>
          </div>

          <div className="telem-cell">
            <div className="telem-k">
              <span>RF / BATTERY</span>
              <span className="mono">{summary.packet_loss_pct.toFixed(1)}% LOSS</span>
            </div>
            <div className="telem-v mono">
              {latest?.rssi_dbm !== null && latest?.rssi_dbm !== undefined
                ? latest.rssi_dbm.toFixed(0)
                : '—'}
              <span className="telem-u">dBm</span>
            </div>
            <div className="telem-sub mono">
              SNR {latest?.snr_db !== null && latest?.snr_db !== undefined ? `${latest.snr_db.toFixed(1)} dB` : '—'} ·{' '}
              {latest?.battery_v !== null && latest?.battery_v !== undefined ? `${latest.battery_v.toFixed(2)} V` : '—'}
            </div>
          </div>
        </section>
      )}

      <main className="workspace">
        {/* ================= 01: FLIGHT DECK ================= */}
        {activeTab === 'mission' && (
          <section className="cockpit-grid">
            {/* LEFT: Flight Recorder Traces + IMU Shock */}
            <div className="stack">
              <TelemetryChart
                title="ALTITUDE AGL"
                unit="m"
                frames={frames}
                height={196}
                band={{
                  yMin: summary.gs_config.drop_alt_min_m,
                  yMax: summary.gs_config.drop_alt_max_m,
                  color: 'rgba(232, 107, 26, 0.08)',
                  label: 'RELEASE WINDOW 30–50m',
                }}
                verticalMarkerMet={summary.impact_met_s}
                verticalMarkerLabel="TD"
                series={[
                  { key: 'alt', label: 'AGL', color: '#e86b1a', accessor: (f) => f.baro_alt_m, lineWidth: 1.8 },
                ]}
              />

              <TelemetryChart
                title="3-AXIS ACCELERATION"
                unit="g"
                frames={frames}
                height={196}
                verticalMarkerMet={summary.impact_met_s}
                verticalMarkerLabel="IMP"
                thresholds={[
                  { y: summary.gs_config.egg_shock_warn_g, color: '#eab308', label: `WARN ${summary.gs_config.egg_shock_warn_g}g` },
                ]}
                series={[
                  { key: 'mag', label: '|A|', color: '#eae6e1', accessor: (f) => f.accel_mag_g, lineWidth: 1.8 },
                  { key: 'ax', label: 'X', color: '#60a5fa', accessor: (f) => f.ax_g, lineWidth: 1.1 },
                  { key: 'ay', label: 'Y', color: '#9aa6b8', accessor: (f) => f.ay_g, lineWidth: 1.1 },
                  { key: 'az', label: 'Z', color: '#e86b1a', accessor: (f) => f.az_g, lineWidth: 1.2 },
                ]}
              />

              <AttitudeGForceWidget summary={summary} latest={latest} />
            </div>

            {/* CENTER: Tactical Rover Map + RQ-14 Evaluation */}
            <div className="stack">
              <TacticalMap
                summary={summary}
                frames={frames}
                height={398}
                onSetGSLocation={(lat, lon) =>
                  void gcsApi.updateGSConfig({ ...summary.gs_config, gs_lat: lat, gs_lon: lon })
                }
                onCalibrateFromCanSat={() => void gcsApi.calibrateGSFromCanSat()}
              />
              <RoverScorecard summary={summary} />
            </div>

            {/* RIGHT: Video Monitor + Mission Criteria + Flight Log */}
            <div className="stack">
              <VideoBroadcastStudio
                summary={summary}
                latest={latest}
                compact
                onToggleVideoFlags={(flags) => void gcsApi.updateInspection(flags)}
              />

              {/* Compact Criteria Matrix */}
              <div className="panel">
                <div className="panel-head">
                  <div className="panel-label">
                    <strong>SUCCESS CRITERIA</strong>
                    <span>CM-01 – CM-07</span>
                  </div>
                  <div className="panel-actions">
                    <button
                      className="btn btn-xs btn-ghost"
                      onClick={() => setSoundEnabled((s) => !s)}
                      title="Toggle phase audio tone alerts"
                    >
                      {soundEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
                    </button>
                  </div>
                </div>
                <table className="data-table">
                  <tbody>
                    {summary.success_criteria.map((c) => (
                      <tr key={c.code} title={c.detail}>
                        <td className="mono" style={{ width: 54, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                          {c.code}
                        </td>
                        <td style={{ fontSize: 11 }}>{c.label.replace('[Bonus +10%] ', '')}</td>
                        <td style={{ width: 72, textAlign: 'right' }}>
                          <span className={`tag tag-${c.status}`}>{c.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Flight Director Syslog */}
              <div className="panel">
                <div className="panel-head">
                  <div className="panel-label">
                    <strong>EVENT LOG</strong>
                    <span className="mono">{summary.events.length}</span>
                  </div>
                </div>
                <div className="syslog-list">
                  {summary.events.length === 0 ? (
                    <div style={{ padding: 14, color: 'var(--ink-muted)', textAlign: 'center' }}>
                      No events recorded. Connect receiver or start simulation.
                    </div>
                  ) : (
                    [...summary.events].reverse().map((ev) => (
                      <div key={ev.id} className={`syslog-row ${ev.severity}`}>
                        <span className="mono" style={{ color: 'var(--ink-muted)' }}>
                          +{ev.met_s.toFixed(1)}s
                        </span>
                        <span className="mono" style={{ color: 'var(--ink-secondary)', fontWeight: 600 }}>
                          {ev.category}
                        </span>
                        <div>
                          <div style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>{ev.title}</div>
                          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{ev.detail}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================= 02: TACTICAL MAP ================= */}
        {activeTab === 'map' && (
          <div className="stack">
            <TacticalMap
              summary={summary}
              frames={frames}
              height={540}
              onSetGSLocation={(lat, lon) =>
                void gcsApi.updateGSConfig({ ...summary.gs_config, gs_lat: lat, gs_lon: lon })
              }
              onCalibrateFromCanSat={() => void gcsApi.calibrateGSFromCanSat()}
            />
            <div className="grid-2">
              <RoverScorecard summary={summary} />
              <TelemetryChart
                title="RANGE TO GROUND STATION"
                unit="m"
                frames={frames}
                height={224}
                verticalMarkerMet={summary.impact_met_s}
                verticalMarkerLabel="TD"
                thresholds={[
                  {
                    y: summary.gs_config.rover_arrival_radius_m,
                    color: '#22c55e',
                    label: `ARRIVAL ${summary.gs_config.rover_arrival_radius_m}m`,
                  },
                ]}
                series={[
                  { key: 'dist', label: 'GS Range', color: '#22c55e', accessor: (f) => f.dist_to_gs_m, lineWidth: 1.8 },
                  { key: 'trav', label: 'Odometer', color: '#e86b1a', accessor: (f) => f.rover_dist_traveled_m, lineWidth: 1.3, dashed: true },
                ]}
              />
            </div>
          </div>
        )}

        {/* ================= 03: TELEMETRY PLOTS ================= */}
        {activeTab === 'analytics' && (
          <div className="stack">
            <div className="grid-2">
              <TelemetryChart
                title="ALTITUDE AGL & VERTICAL VELOCITY"
                unit="m | m/s"
                frames={frames}
                height={230}
                band={{
                  yMin: summary.gs_config.drop_alt_min_m,
                  yMax: summary.gs_config.drop_alt_max_m,
                  color: 'rgba(232, 107, 26, 0.08)',
                  label: '30–50m WINDOW',
                }}
                verticalMarkerMet={summary.impact_met_s}
                series={[
                  { key: 'alt', label: 'Alt (m)', color: '#e86b1a', accessor: (f) => f.baro_alt_m, lineWidth: 1.8 },
                  { key: 'vz', label: 'Vz (m/s)', color: '#60a5fa', accessor: (f) => f.vert_vel_ms, lineWidth: 1.3 },
                ]}
              />

              <TelemetryChart
                title="3-AXIS ACCELERATION"
                unit="g"
                frames={frames}
                height={230}
                verticalMarkerMet={summary.impact_met_s}
                thresholds={[
                  { y: summary.gs_config.egg_shock_warn_g, color: '#eab308', label: `WARN ${summary.gs_config.egg_shock_warn_g}g` },
                  { y: summary.gs_config.egg_shock_crit_g, color: '#ef4444', label: `CRIT ${summary.gs_config.egg_shock_crit_g}g` },
                ]}
                series={[
                  { key: 'mag', label: '|A|', color: '#eae6e1', accessor: (f) => f.accel_mag_g, lineWidth: 1.8 },
                  { key: 'ax', label: 'X', color: '#60a5fa', accessor: (f) => f.ax_g, lineWidth: 1.1 },
                  { key: 'ay', label: 'Y', color: '#9aa6b8', accessor: (f) => f.ay_g, lineWidth: 1.1 },
                  { key: 'az', label: 'Z', color: '#e86b1a', accessor: (f) => f.az_g, lineWidth: 1.2 },
                ]}
              />

              <TelemetryChart
                title="BAROMETRIC PRESSURE"
                unit="hPa"
                frames={frames}
                height={210}
                series={[
                  { key: 'press', label: 'Pressure', color: '#eae6e1', accessor: (f) => f.pressure_hpa, lineWidth: 1.7 },
                ]}
              />

              <TelemetryChart
                title="TEMPERATURE"
                unit="°C"
                frames={frames}
                height={210}
                series={[
                  { key: 'temp', label: 'Temp', color: '#e86b1a', accessor: (f) => f.temperature_c, lineWidth: 1.7 },
                ]}
              />

              <TelemetryChart
                title="RF LINK — RSSI & SNR"
                unit="dBm / dB"
                frames={frames}
                height={210}
                thresholds={[{ y: -98, color: '#ef4444', label: 'INTERFERENCE -98 dBm' }]}
                series={[
                  { key: 'rssi', label: 'RSSI', color: '#22c55e', accessor: (f) => f.rssi_dbm, lineWidth: 1.7 },
                  { key: 'snr', label: 'SNR', color: '#60a5fa', accessor: (f) => f.snr_db, lineWidth: 1.3 },
                ]}
              />

              <TelemetryChart
                title="ROVER RANGE & NET PROGRESS"
                unit="m"
                frames={frames}
                height={210}
                verticalMarkerMet={summary.impact_met_s}
                series={[
                  { key: 'dist', label: 'GS Range', color: '#22c55e', accessor: (f) => f.dist_to_gs_m, lineWidth: 1.8 },
                  { key: 'net', label: 'Net Progress', color: '#e86b1a', accessor: (f) => f.rover_net_progress_m, lineWidth: 1.5 },
                ]}
              />
            </div>

            {/* Raw Serial/RF Packet Stream */}
            <div className="panel">
              <div className="panel-head">
                <div className="panel-label">
                  <strong>RAW RX PACKET MONITOR</strong>
                  <span className="mono">
                    VALID {summary.packet_count} · MALFORMED {summary.malformed_packets}
                  </span>
                </div>
              </div>
              <div
                className="mono"
                style={{
                  background: '#06090e',
                  padding: '8px 10px',
                  maxHeight: 210,
                  overflowY: 'auto',
                  fontSize: 11,
                  lineHeight: 1.5,
                  color: 'var(--ink-secondary)',
                }}
              >
                {frames.length === 0 ? (
                  <div style={{ color: 'var(--ink-muted)' }}>Awaiting incoming RX packets…</div>
                ) : (
                  frames
                    .slice(-40)
                    .reverse()
                    .map((f) => (
                      <div key={f.seq} style={{ borderBottom: '1px solid rgba(255,255,255,0.025)', padding: '1px 0' }}>
                        <span style={{ color: 'var(--ink-muted)', marginRight: 8 }}>#{String(f.seq).padStart(4, '0')}</span>
                        <span style={{ color: 'var(--accent)', marginRight: 8 }}>{f.phase.padEnd(10, ' ')}</span>
                        <span style={{ color: 'var(--ink-primary)' }}>{f.raw_line}</span>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= 04: VIDEO & LIVE BROADCAST ================= */}
        {activeTab === 'video' && (
          <VideoBroadcastStudio
            summary={summary}
            latest={latest}
            onToggleVideoFlags={(flags) => void gcsApi.updateInspection(flags)}
          />
        )}

        {/* ================= 05: RAM PHASE B & ARCHIVE ================= */}
        {activeTab === 'ram' && (
          <RamReportPanel summary={summary} onRefreshSummary={() => void refreshSummary()} />
        )}

        {/* ================= 06: COMMS, RF & CERTIFICATION ================= */}
        {activeTab === 'setup' && (
          <CommsAndCertPanel summary={summary} onRefreshSummary={() => void refreshSummary()} />
        )}
      </main>
    </div>
  );
};

export default App;
