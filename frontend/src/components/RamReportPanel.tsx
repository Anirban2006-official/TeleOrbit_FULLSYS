import React, { useEffect, useState } from 'react';
import { Download, Pause, Play, Printer, RefreshCw, Upload } from 'lucide-react';
import { gcsApi } from '../services/api';
import type { MissionSummary, SavedSessionInfo } from '../types/telemetry';

interface RamReportPanelProps {
  summary: MissionSummary;
  onRefreshSummary: () => void;
}

export const RamReportPanel: React.FC<RamReportPanelProps> = ({ summary, onRefreshSummary }) => {
  const [sessions, setSessions] = useState<SavedSessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(3);
  const [replayPaused, setReplayPaused] = useState<boolean>(false);
  const [conclusions, setConclusions] = useState<string>(summary.ram_conclusions || '');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setConclusions(summary.ram_conclusions || '');
  }, [summary.session_id]);

  const loadSessions = async () => {
    setLoadingSessions(true);
    try {
      setSessions((await gcsApi.getSessions()).sessions);
    } catch {
      // ignore
    } finally {
      setLoadingSessions(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, [summary.session_id]);

  const handleSaveInspection = async (patch: {
    egg_post_inspection?: 'PENDING' | 'SURVIVED' | 'CRACKED';
    structural_inspection?: 'PENDING' | 'INTACT' | 'DAMAGED';
    ram_conclusions?: string;
  }) => {
    try {
      await gcsApi.updateInspection(patch);
      onRefreshSummary();
      setStatusMsg('Inspection and RAM Phase B data saved.');
      setTimeout(() => setStatusMsg(null), 2500);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : 'Save failed');
    }
  };

  const handleStartReplay = async (sid: string) => {
    try {
      setReplayPaused(false);
      await gcsApi.startReplay(sid, replaySpeed);
      setStatusMsg(`Replaying ${sid} at ${replaySpeed}x.`);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : 'Replay failed');
    }
  };

  const handleToggleReplayPause = async () => {
    const next = !replayPaused;
    setReplayPaused(next);
    await gcsApi.controlReplay({ paused: next });
  };

  const handleChangeReplaySpeed = async (spd: number) => {
    setReplaySpeed(spd);
    if (summary.source_type === 'REPLAY') {
      await gcsApi.controlReplay({ speed_multiplier: spd });
    }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await gcsApi.importSessionFile(file);
      await loadSessions();
      await gcsApi.startReplay(res.session_id, replaySpeed);
      setStatusMsg(`Imported and replaying ${file.name}.`);
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'CSV import failed');
    }
    e.target.value = '';
  };

  const activeSid = summary.session_id || 'current';

  return (
    <div className="stack">
      {/* Controls & Inspection Panel */}
      <div className="panel no-print">
        <div className="panel-head">
          <div className="panel-label">
            <strong>RAM PHASE B REPORT & EXPORT</strong>
            <span className="mono">TEAMBIHONGO-MC2027-RAM-II.PDF</span>
          </div>
          <div className="panel-actions">
            {statusMsg && <span className="tag tag-ok">{statusMsg}</span>}
            <button className="btn btn-sm btn-accent" onClick={() => window.print()}>
              <Printer size={12} /> PRINT / SAVE PDF
            </button>
            <a className="btn btn-sm" href={`/api/export/${encodeURIComponent(activeSid)}/csv`}>
              <Download size={12} /> CSV
            </a>
            <a className="btn btn-sm" href={`/api/export/${encodeURIComponent(activeSid)}/ram-markdown`}>
              <Download size={12} /> MARKDOWN
            </a>
            <a
              className="btn btn-sm"
              href={`/api/export/${encodeURIComponent(activeSid)}/ram-json`}
              target="_blank"
              rel="noreferrer"
            >
              JSON
            </a>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="grid-3">
            <div style={{ background: 'var(--bg-canvas)', padding: 10, border: '1px solid var(--border-hairline)' }}>
              <span className="field-label">CM-01 · EGG SURVIVAL INSPECTION</span>
              <div className="seg-group">
                {(['PENDING', 'SURVIVED', 'CRACKED'] as const).map((st) => (
                  <button
                    key={st}
                    className={`seg-btn ${summary.egg_post_inspection === st ? 'active' : ''}`}
                    onClick={() => void handleSaveInspection({ egg_post_inspection: st })}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ background: 'var(--bg-canvas)', padding: 10, border: '1px solid var(--border-hairline)' }}>
              <span className="field-label">CM-02 · STRUCTURAL INTEGRITY</span>
              <div className="seg-group">
                {(['PENDING', 'INTACT', 'DAMAGED'] as const).map((st) => (
                  <button
                    key={st}
                    className={`seg-btn ${summary.structural_inspection === st ? 'active' : ''}`}
                    onClick={() => void handleSaveInspection({ structural_inspection: st })}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ background: 'var(--bg-canvas)', padding: 10, border: '1px solid var(--border-hairline)' }}>
              <span className="field-label">REPLAY CONTROLS & CSV IMPORT</span>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <div className="seg-group">
                  {[1, 2, 5, 10].map((s) => (
                    <button
                      key={s}
                      className={`seg-btn mono ${replaySpeed === s ? 'active' : ''}`}
                      onClick={() => void handleChangeReplaySpeed(s)}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
                {summary.source_type === 'REPLAY' && (
                  <button className="btn btn-xs btn-ok" onClick={() => void handleToggleReplayPause()}>
                    {replayPaused ? <Play size={10} /> : <Pause size={10} />}
                  </button>
                )}
                <label className="btn btn-xs" style={{ cursor: 'pointer' }}>
                  <Upload size={10} /> IMPORT CSV
                  <input type="file" accept=".csv,.txt,.log" onChange={handleUploadCsv} style={{ display: 'none' }} />
                </label>
              </div>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span className="field-label" style={{ marginBottom: 0 }}>
                SECTION VI · ENGINEERING CONCLUSIONS
              </span>
              <button
                className="btn btn-xs btn-ok"
                onClick={() => void handleSaveInspection({ ram_conclusions: conclusions })}
              >
                SAVE CONCLUSIONS
              </button>
            </div>
            <textarea
              className="textarea"
              rows={3}
              value={conclusions}
              onChange={(e) => setConclusions(e.target.value)}
              placeholder="Document impact damping performance, egg integrity findings, rover terrain traction behavior, and mission conclusions..."
            />
          </div>
        </div>
      </div>

      {/* Flight Session Archive */}
      <div className="panel no-print">
        <div className="panel-head">
          <div className="panel-label">
            <strong>RECORDED SESSIONS</strong>
            <span className="mono">{sessions.length} ARCHIVED</span>
          </div>
          <button className="btn btn-xs" onClick={() => void loadSessions()}>
            <RefreshCw size={10} /> {loadingSessions ? 'LOADING' : 'REFRESH'}
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Session ID</th>
                <th>Source</th>
                <th>Phase</th>
                <th>Packets</th>
                <th>Max Alt</th>
                <th>Peak G</th>
                <th>Final Range</th>
                <th>Size</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', color: 'var(--ink-muted)', padding: 16 }}>
                    No archived flight logs yet.
                  </td>
                </tr>
              ) : (
                sessions.slice(0, 15).map((s) => (
                  <tr key={s.session_id}>
                    <td className="mono">{s.session_id}</td>
                    <td className="mono">{s.source_type || 'IMPORT'}</td>
                    <td>
                      <span className="tag">{s.phase || 'LOGGED'}</span>
                    </td>
                    <td className="mono">{s.packet_count ?? '—'}</td>
                    <td className="mono">{s.max_baro_alt_m !== undefined ? `${s.max_baro_alt_m.toFixed(1)} m` : '—'}</td>
                    <td className="mono">{s.peak_impact_g !== undefined ? `${s.peak_impact_g.toFixed(1)} g` : '—'}</td>
                    <td className="mono">
                      {s.rover_final_dist_m !== null && s.rover_final_dist_m !== undefined
                        ? `${s.rover_final_dist_m.toFixed(2)} m`
                        : '—'}
                    </td>
                    <td className="mono">{s.size_kb} KB</td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button className="btn btn-xs btn-accent" onClick={() => void handleStartReplay(s.session_id)}>
                          <Play size={10} /> REPLAY
                        </button>
                        {s.has_csv && (
                          <a className="btn btn-xs" href={`/api/export/${encodeURIComponent(s.session_id)}/csv`}>
                            CSV
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Formal Technical RAM Phase B Document Preview */}
      <div className="panel ram-printable">
        <div className="panel-body" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: '2px solid var(--accent)',
              paddingBottom: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <img
                src="/team-bihongo-logo.jpg"
                alt="Team Bihongo"
                style={{ width: 72, height: 72, borderRadius: 2, border: '1px solid var(--border-mid)' }}
              />
              <div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.08em' }}>
                  TEAMBIHONGO-MC2027-RAM-II · POST-LAUNCH REPORT (PHASE B)
                </div>
                <h2 style={{ margin: '3px 0', fontSize: 18, fontWeight: 700 }}>
                  Results and Mission Analysis Report (RAM)
                </h2>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {summary.team_name} ({summary.institution}) — {summary.contest}
                </div>
              </div>
            </div>
            <div className="mono" style={{ textAlign: 'right', fontSize: 10.5, color: 'var(--ink-secondary)', lineHeight: 1.6 }}>
              <div>SESSION: {summary.session_id || 'ACTIVE'}</div>
              <div>GS OPERATOR (RQ-19): {summary.gs_config.operator_name}</div>
              <div>HANDLER (RQ-18): {summary.gs_config.satellite_handler_name}</div>
              <div style={{ color: 'var(--ok)', fontWeight: 700 }}>RS-08 PASSIVE RX-ONLY ({summary.tx_bytes_sent} TX)</div>
            </div>
          </div>

          {/* Section IV */}
          <div>
            <h3 style={{ margin: '0 0 8px', fontSize: 13, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ink-primary)' }}>
              IV. Analysis of the Information Obtained from the CanSat
            </h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Subsystem / Parameter</th>
                  <th>Measured Value</th>
                  <th>Specification / Reference</th>
                </tr>
              </thead>
              <tbody className="mono">
                <tr>
                  <td>Maximum Altitude AGL / Release Altitude</td>
                  <td>{summary.max_baro_alt_m.toFixed(2)} m / {summary.release_alt_m !== null ? `${summary.release_alt_m.toFixed(2)} m` : '—'}</td>
                  <td>30.0–50.0 m release window ({summary.in_release_window_30_50m === null ? 'PENDING' : summary.in_release_window_30_50m ? 'IN SPEC' : 'OUT OF SPEC'})</td>
                </tr>
                <tr>
                  <td>Unbraked Free-Fall Duration / Max Descent Speed</td>
                  <td>{summary.free_fall_duration_s.toFixed(2)} s / {summary.max_descent_speed_ms.toFixed(2)} m/s</td>
                  <td>RQ-10 pure free-fall (no aerobraking)</td>
                </tr>
                <tr>
                  <td>Peak Touchdown Impact Acceleration</td>
                  <td>{summary.peak_impact_g.toFixed(2)} g ({(summary.peak_impact_g * 9.80665).toFixed(1)} m/s²)</td>
                  <td>Threshold status: {summary.egg_impact_status}</td>
                </tr>
                <tr>
                  <td>Pressure Range / Reference QNH</td>
                  <td>{summary.min_pressure_hpa ?? '—'} – {summary.max_pressure_hpa ?? '—'} hPa (QNH {summary.ref_pressure_hpa ?? '—'})</td>
                  <td>RQ-13 barometric telemetry</td>
                </tr>
                <tr>
                  <td>Temperature Range</td>
                  <td>{summary.min_temp_c ?? '—'} – {summary.max_temp_c ?? '—'} °C</td>
                  <td>RQ-13 thermal telemetry</td>
                </tr>
                <tr>
                  <td>Telemetry Link & RF Separation</td>
                  <td>{summary.packet_count} pkts · {summary.packet_loss_pct.toFixed(1)}% loss · RSSI {summary.avg_rssi_dbm ?? '—'} dBm</td>
                  <td>TEL {summary.rf_config.telemetry_freq_mhz.toFixed(2)} MHz ({summary.rf_config.telemetry_modulation}) · VID {(summary.rf_config.video_freq_mhz / 1000).toFixed(2)} GHz</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section V */}
          <div>
            <h3 style={{ margin: '0 0 8px', fontSize: 13, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ink-primary)' }}>
              V. Performance During the Mission (RQ-14 Rover & CM-01–CM-07)
            </h3>
            <div className="kv-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 10 }}>
              <div className="kv-cell">
                <div className="kv-label">INITIAL / FINAL RANGE</div>
                <div className="kv-value mono">
                  {summary.rover.initial_dist_to_gs_m ?? '—'} m → {summary.rover.current_dist_to_gs_m ?? '—'} m
                </div>
              </div>
              <div className="kv-cell">
                <div className="kv-label">NET PROGRESS / ODOMETER</div>
                <div className="kv-value mono">
                  {summary.rover.net_progress_m.toFixed(2)} m ({summary.rover.net_progress_pct.toFixed(1)}%) · {summary.rover.distance_traveled_m.toFixed(2)} m
                </div>
              </div>
              <div className="kv-cell">
                <div className="kv-label">CONTINUITY / ELAPSED / Δθ</div>
                <div className="kv-value mono">
                  {summary.rover.operative_continuity_pct.toFixed(1)}% · {summary.rover.rover_elapsed_s.toFixed(1)}s · ±{summary.rover.avg_heading_error_deg ?? '—'}°
                </div>
              </div>
            </div>

            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 70 }}>Code</th>
                  <th>Criterion (Section 7)</th>
                  <th style={{ width: 90 }}>Status</th>
                  <th>Telemetry / Inspection Evidence</th>
                </tr>
              </thead>
              <tbody>
                {summary.success_criteria.map((c) => (
                  <tr key={c.code}>
                    <td className="mono" style={{ fontWeight: 700 }}>{c.code}</td>
                    <td>{c.label}</td>
                    <td><span className={`tag tag-${c.status}`}>{c.status}</span></td>
                    <td style={{ color: 'var(--ink-secondary)' }}>{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Section VI */}
          <div>
            <h3 style={{ margin: '0 0 6px', fontSize: 13, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ink-primary)' }}>
              VI. Conclusions
            </h3>
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.65, color: 'var(--ink-primary)', whiteSpace: 'pre-wrap' }}>
              {conclusions.trim() ||
                'Engineering conclusions pending post-launch review. Enter conclusions above prior to printing TEAMBIHONGO-MC2027-RAM-II.pdf.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
