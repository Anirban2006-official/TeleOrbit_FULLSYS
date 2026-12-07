import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createTelemetrySocket,
  gcsApi,
} from './services/api';
import { VideoBroadcastStudio } from './components/VideoBroadcastStudio';
import type {
  GroundStationConfig,
  MissionPhase,
  MissionSummary,
  ParserConfig,
  RFConfig,
  SavedSessionInfo,
  SerialPortInfo,
  TelemetryFrame,
} from './types/telemetry';

type ConnectionKind = 'serial' | 'udp' | 'tcp';
type Scenario = 'nominal' | 'hard_landing' | 'rough_terrain' | 'rf_interference';
type CameraKind = 'mjpeg' | 'video';

const PHASES: { key: MissionPhase; label: string; short: string }[] = [
  { key: 'PRE_LAUNCH', label: 'Pre-launch', short: 'PRE' },
  { key: 'ASCENT', label: 'Ascent', short: 'ASC' },
  { key: 'FREE_FALL', label: 'Free fall', short: 'FF' },
  { key: 'IMPACT', label: 'Impact', short: 'IMP' },
  { key: 'ROVER_NAV', label: 'Rover navigation', short: 'ROVER' },
  { key: 'MISSION_COMPLETE', label: 'Mission complete', short: 'DONE' },
];

const PHASE_COLORS: Record<MissionPhase, string> = {
  PRE_LAUNCH: 'var(--accent)',
  ASCENT: 'var(--blue)',
  FREE_FALL: 'var(--warn)',
  IMPACT: 'var(--crit)',
  ROVER_NAV: 'var(--ok)',
  MISSION_COMPLETE: 'var(--ok)',
};

const fmt = (value: number | null | undefined, digits = 1, suffix = '') =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : `${value.toFixed(digits)}${suffix}`;

const fmtClock = (seconds: number | null | undefined) => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '00:00';
  const safe = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

const fmtDate = (seconds: number) => new Date(seconds * 1000).toLocaleString();

function statusText(summary: MissionSummary | null, backendOnline: boolean) {
  if (!backendOnline) return 'BACKEND OFFLINE';
  if (!summary?.source_connected) return 'OFFLINE';
  return summary.link_alive ? 'LIVE TELEMETRY' : 'CONNECTED · WAITING';
}

function phaseIndex(phase: MissionPhase | undefined) {
  return Math.max(0, PHASES.findIndex((p) => p.key === phase));
}

function makeInitialParser(): ParserConfig {
  return {
    format_mode: 'auto',
    accel_unit: 'g',
    pressure_unit: 'auto',
    csv_delimiter: ',',
    custom_columns: {},
  };
}

function useToast() {
  const [message, setMessage] = useState('');
  const timer = useRef<number | null>(null);
  const show = useCallback((next: string) => {
    setMessage(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(''), 4200);
  }, []);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  return { message, show };
}

function Metric({ label, value, sub, wide = false }: { label: string; value: React.ReactNode; sub?: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`metric ${wide ? 'metric-wide' : ''}`}>
      <span className="metric-label">{label}</span>
      <strong className="metric-value mono">{value}</strong>
      <small className="metric-sub mono">{sub || ' '}</small>
    </div>
  );
}

function Panel({ title, action, children, className = '' }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function MiniChart({
  title,
  unit,
  frames,
  getValue,
  color,
}: {
  title: string;
  unit: string;
  frames: TelemetryFrame[];
  getValue: (frame: TelemetryFrame) => number | null | undefined;
  color: string;
}) {
  const points = useMemo(() => {
    return frames
      .map((frame) => ({ x: frame.met_s, y: getValue(frame) }))
      .filter((p): p is { x: number; y: number } => p.y !== null && p.y !== undefined && Number.isFinite(p.y));
  }, [frames, getValue]);

  const coords = useMemo(() => {
    if (points.length < 2) return '';
    const minX = points[0].x;
    const maxX = Math.max(minX + 0.1, points[points.length - 1].x);
    const values = points.map((p) => p.y);
    let minY = Math.min(...values);
    let maxY = Math.max(...values);
    if (Math.abs(maxY - minY) < 0.001) {
      maxY += 1;
      minY -= 1;
    }
    const pad = (maxY - minY) * 0.12;
    minY -= pad;
    maxY += pad;
    return points
      .map((p) => {
        const x = 42 + ((p.x - minX) / (maxX - minX)) * 446;
        const y = 104 - ((p.y - minY) / (maxY - minY)) * 82;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [points]);

  const latest = points.length ? points[points.length - 1].y : null;
  return (
    <Panel title={`${title} · ${unit}`} className="chart-panel">
      <div className="chart-current mono">{fmt(latest, 2, ` ${unit}`)}</div>
      <svg className="chart-svg" viewBox="0 0 520 126" role="img" aria-label={`${title} chart`}>
        {[22, 63, 104].map((y) => <line key={y} x1="42" x2="488" y1={y} y2={y} className="chart-gridline" />)}
        <line x1="42" x2="42" y1="18" y2="105" className="chart-axis" />
        <line x1="42" x2="488" y1="105" y2="105" className="chart-axis" />
        {coords ? <polyline points={coords} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" /> : null}
        {!coords ? <text x="54" y="67" className="chart-empty">Waiting for telemetry…</text> : null}
        <text x="42" y="120" className="chart-tick">T+ {fmtClock(points[0]?.x)}</text>
        <text x="488" y="120" textAnchor="end" className="chart-tick">T+ {fmtClock(points[points.length - 1]?.x)}</text>
      </svg>
    </Panel>
  );
}

function TrackMap({ frames, gs }: { frames: TelemetryFrame[]; gs: GroundStationConfig | null }) {
  const track = useMemo(() => {
    if (!gs) return [] as { x: number; y: number }[];
    const usable = frames.filter((f) => f.gps_fix && Number.isFinite(f.lat) && Number.isFinite(f.lon));
    return usable.map((f) => ({
      x: (f.lon - gs.gs_lon) * 111320 * Math.cos((gs.gs_lat * Math.PI) / 180),
      y: (f.lat - gs.gs_lat) * 111320,
    }));
  }, [frames, gs]);

  const geometry = useMemo(() => {
    const all = [{ x: 0, y: 0 }, ...track];
    const minX = Math.min(...all.map((p) => p.x), -8) - 5;
    const maxX = Math.max(...all.map((p) => p.x), 8) + 5;
    const minY = Math.min(...all.map((p) => p.y), -8) - 5;
    const maxY = Math.max(...all.map((p) => p.y), 8) + 5;
    const spanX = Math.max(20, maxX - minX);
    const spanY = Math.max(20, maxY - minY);
    const x = (v: number) => 18 + ((v - minX) / spanX) * 364;
    const y = (v: number) => 166 - ((v - minY) / spanY) * 148;
    return {
      polyline: track.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' '),
      marker: { x: x(0), y: y(0) },
      current: track.length ? { x: x(track[track.length - 1].x), y: y(track[track.length - 1].y) } : null,
    };
  }, [track]);

  return (
    <div className="track-map-wrap">
      <svg className="track-map" viewBox="0 0 400 184" role="img" aria-label="Offline rover track map">
        {Array.from({ length: 8 }, (_, i) => <line key={`v${i}`} x1={20 + i * 52} x2={20 + i * 52} y1="8" y2="174" className="map-grid" />)}
        {Array.from({ length: 4 }, (_, i) => <line key={`h${i}`} x1="12" x2="388" y1={18 + i * 48} y2={18 + i * 48} className="map-grid" />)}
        <circle cx={geometry.marker.x} cy={geometry.marker.y} r="22" className="map-radius" />
        <circle cx={geometry.marker.x} cy={geometry.marker.y} r="5" className="map-marker" />
        {geometry.polyline ? <polyline points={geometry.polyline} className="map-track-line" /> : null}
        {geometry.current ? <circle cx={geometry.current.x} cy={geometry.current.y} r="5" className="map-current" /> : null}
        <text x={geometry.marker.x + 9} y={geometry.marker.y - 8} className="map-label">GS MARKER</text>
        <text x="18" y="16" className="map-label">N ↑</text>
      </svg>
      <div className="map-legend mono">
        <span><i className="legend-dot marker-dot" /> Ground station</span>
        <span><i className="legend-dot rover-dot" /> CanSat / rover</span>
        <span>{track.length} GPS points</span>
      </div>
    </div>
  );
}

function DrawerSection({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="drawer-section" open={defaultOpen}>
      <summary>{title}</summary>
      <div className="drawer-section-body">{children}</div>
    </details>
  );
}

function DrawerSubsection({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="drawer-subsection" open={defaultOpen}>
      <summary>{title}</summary>
      <div className="drawer-subsection-body">{children}</div>
    </details>
  );
}

async function downloadFromApi(path: string, fallbackName: string) {
  const response = await fetch(path);
  if (!response.ok) {
    let reason = `Download failed (${response.status})`;
    try {
      const payload = await response.json();
      if (payload.detail) reason = String(payload.detail);
    } catch {
      // The server may have returned a plain-text response.
    }
    throw new Error(reason);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const name = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const App: React.FC = () => {
  const [summary, setSummary] = useState<MissionSummary | null>(null);
  const [frames, setFrames] = useState<TelemetryFrame[]>([]);
  const [allPacketFrames, setAllPacketFrames] = useState<TelemetryFrame[]>([]);
  const [packetViewLimit, setPacketViewLimit] = useState<'50' | '200' | 'all'>('200');
  const [allPacketsLoading, setAllPacketsLoading] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [theme, setTheme] = useState<'night' | 'day'>('night');
  const [busy, setBusy] = useState('');
  const [connectionKind, setConnectionKind] = useState<ConnectionKind>('serial');
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [serialPort, setSerialPort] = useState('');
  const [baudrate, setBaudrate] = useState(115200);
  const [udpHost, setUdpHost] = useState('0.0.0.0');
  const [udpPort, setUdpPort] = useState(5005);
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState(5006);
  const [parserDraft, setParserDraft] = useState<ParserConfig>(makeInitialParser());
  const [customColumnsText, setCustomColumnsText] = useState('{}');
  const [gsDraft, setGsDraft] = useState<GroundStationConfig | null>(null);
  const [rfDraft, setRfDraft] = useState<RFConfig | null>(null);
  const [scenario, setScenario] = useState<Scenario>('nominal');
  const [rateHz, setRateHz] = useState(5);
  const [speedMultiplier, setSpeedMultiplier] = useState(2);
  const [sessions, setSessions] = useState<SavedSessionInfo[]>([]);
  const [selectedSession, setSelectedSession] = useState('');
  const [cameraUrl, setCameraUrl] = useState('');
  const [cameraKind, setCameraKind] = useState<CameraKind>('mjpeg');
  const [showCamera, setShowCamera] = useState(false);
  const { message, show } = useToast();

  const latest = frames.length ? frames[frames.length - 1] : null;
  const popupMode = useMemo(() => new URLSearchParams(window.location.search).get('mode'), []);
  const isBroadcastPopup = popupMode === 'broadcast';
  const isStudioPopup = popupMode === 'studio';

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('bihongo_v11_theme');
    if (savedTheme === 'day' || savedTheme === 'night') setTheme(savedTheme);
    const savedCamera = window.localStorage.getItem('bihongo_v11_camera_url');
    if (savedCamera) { setCameraUrl(savedCamera); setShowCamera(Boolean(savedCamera)); }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('bihongo_v11_theme', theme);
  }, [theme]);

  const refreshSessions = useCallback(async () => {
    try {
      const result = await gcsApi.getSessions();
      setSessions(result.sessions);
      if (!selectedSession && result.sessions.length) setSelectedSession(result.sessions[0].session_id);
    } catch {
      // Keep the dashboard usable if there are no sessions yet.
    }
  }, [selectedSession]);

  const refreshPorts = useCallback(async () => {
    try {
      const result = await gcsApi.getPorts();
      setPorts(result.ports);
      if (!serialPort && result.ports.length) setSerialPort(result.ports[0].device);
      show(`Found ${result.ports.length} serial port(s).`);
    } catch (error) {
      show(error instanceof Error ? error.message : 'Could not scan serial ports.');
    }
  }, [serialPort, show]);

  useEffect(() => {
    void gcsApi.getSummary().then((s) => {
      setSummary(s);
      setParserDraft(s.parser_config);
      setCustomColumnsText(JSON.stringify(s.parser_config.custom_columns || {}, null, 2));
      setGsDraft(s.gs_config);
      setRfDraft(s.rf_config);
      setBackendOnline(true);
    }).catch(() => setBackendOnline(false));
    void gcsApi.getFrames(1500).then((result) => setFrames(result.frames)).catch(() => undefined);
    void refreshPorts();
    void refreshSessions();
  }, []);

  useEffect(() => {
    const cleanup = createTelemetrySocket({
      onBootstrap: (s, f) => {
        setSummary(s);
        setFrames(f);
        setParserDraft(s.parser_config);
        setCustomColumnsText(JSON.stringify(s.parser_config.custom_columns || {}, null, 2));
        setGsDraft(s.gs_config);
        setRfDraft(s.rf_config);
        setBackendOnline(true);
      },
      onFrame: (frame, s) => {
        setSummary(s);
        setBackendOnline(true);
        setFrames((previous) => {
          const next = [...previous, frame];
          return next.length > 1800 ? next.slice(-1800) : next;
        });
        setAllPacketFrames((previous) => previous.length ? [...previous, frame] : previous);
      },
      onSummary: (s) => setSummary(s),
      onReset: (s) => {
        setSummary(s);
        setFrames([]);
        setAllPacketFrames([]);
      },
      onConnectionChange: setBackendOnline,
    });
    return cleanup;
  }, []);

  const runAction = useCallback(async (label: string, task: () => Promise<unknown>, successMessage?: string) => {
    setBusy(label);
    try {
      await task();
      if (successMessage) show(successMessage);
    } catch (error) {
      show(error instanceof Error ? error.message : `${label} failed.`);
    } finally {
      setBusy('');
    }
  }, [show]);

  const connectSource = () => runAction('connect', async () => {
    if (connectionKind === 'serial') {
      if (!serialPort.trim()) throw new Error('Select a serial port first.');
      await gcsApi.connectSerial(serialPort, baudrate);
    } else if (connectionKind === 'udp') {
      await gcsApi.connectUDP(udpHost.trim() || '0.0.0.0', Number(udpPort));
    } else {
      await gcsApi.connectTCP(tcpHost.trim(), Number(tcpPort));
    }
    await gcsApi.getSummary().then(setSummary);
    await refreshSessions();
  }, 'Receiver connected. Waiting for telemetry packets.');

  const startSimulation = () => runAction('simulator', async () => {
    await gcsApi.startSimulator(scenario, rateHz, speedMultiplier);
    await gcsApi.getSummary().then(setSummary);
    await refreshSessions();
    setDrawerOpen(false);
  }, `Simulator started: ${scenario.replace('_', ' ')}.`);

  const handleDisconnect = () => runAction('disconnect', async () => {
    await gcsApi.disconnect();
    await gcsApi.getSummary().then(setSummary);
    await refreshSessions();
  }, 'Telemetry source disconnected and session files saved.');

  const handleReset = () => {
    if (!window.confirm('Reset the current mission view and stop the active receiver? Saved session files will remain on disk.')) return;
    void runAction('reset', async () => {
      await gcsApi.resetMission();
      const s = await gcsApi.getSummary();
      setSummary(s);
      setFrames([]);
      await refreshSessions();
    }, 'Current mission has been reset.');
  };

  const updatePhase = (phase: MissionPhase) => runAction('phase', async () => {
    await gcsApi.overridePhase(phase);
    await gcsApi.getSummary().then(setSummary);
  }, `Ground-station phase display set to ${phase.replace('_', ' ')}. This does not transmit a command to the CanSat.`);

  const saveParser = () => runAction('parser', async () => {
    let nextConfig = parserDraft;
    if (parserDraft.format_mode === 'custom_csv') {
      let columns: Record<string, number>;
      try { columns = JSON.parse(customColumnsText) as Record<string, number>; }
      catch { throw new Error('Custom CSV mapping must be valid JSON.'); }
      if (!columns || typeof columns !== 'object' || Array.isArray(columns) || Object.values(columns).some((v) => !Number.isInteger(v) || v < 0)) {
        throw new Error('Custom CSV mapping must be a JSON object of non-negative column indexes.');
      }
      nextConfig = { ...parserDraft, custom_columns: columns };
      setParserDraft(nextConfig);
    }
    await gcsApi.updateParserConfig(nextConfig);
    await gcsApi.getSummary().then(setSummary);
  }, 'Packet parser settings saved.');

  const saveGroundStation = () => {
    if (!gsDraft) return;
    void runAction('ground-station', async () => {
      await gcsApi.updateGSConfig(gsDraft);
      await gcsApi.getSummary().then(setSummary);
    }, 'Ground-station and marker settings saved.');
  };

  const saveRF = () => {
    if (!rfDraft) return;
    void runAction('rf', async () => {
      await gcsApi.updateRFConfig(rfDraft);
      await gcsApi.getSummary().then(setSummary);
    }, 'RF configuration saved.');
  };

  const updateInspection = (payload: Parameters<typeof gcsApi.updateInspection>[0], messageText: string) =>
    runAction('inspection', async () => {
      await gcsApi.updateInspection(payload);
      await gcsApi.getSummary().then(setSummary);
    }, messageText);

  const exportCurrent = (kind: 'xlsx' | 'csv' | 'raw-log' | 'ram-markdown' | 'ram-json') => {
    const ext = kind === 'xlsx' ? 'xlsx' : kind === 'csv' ? 'csv' : kind === 'raw-log' ? 'txt' : kind === 'ram-markdown' ? 'md' : 'json';
    const name = `BIHONGO-session-${kind}.${ext}`;
    void runAction('export', () => downloadFromApi(`/api/export/current/${kind}`, name), `${kind.toUpperCase()} export prepared.`);
  };

  const exportSession = (kind: 'xlsx' | 'csv' | 'raw-log' | 'ram-markdown' | 'ram-json') => {
    if (!selectedSession) return show('Choose a saved session first.');
    const ext = kind === 'xlsx' ? 'xlsx' : kind === 'csv' ? 'csv' : kind === 'raw-log' ? 'txt' : kind === 'ram-markdown' ? 'md' : 'json';
    void runAction('export-session', () => downloadFromApi(`/api/export/${encodeURIComponent(selectedSession)}/${kind}`, `${selectedSession}.${ext}`), 'Saved-session export prepared.');
  };

  const changePacketView = async (value: '50' | '200' | 'all') => {
    setPacketViewLimit(value);
    if (value !== 'all') return;
    setAllPacketsLoading(true);
    try {
      const result = await gcsApi.getAllFrames();
      setAllPacketFrames(result.frames);
    } catch (error) {
      show(error instanceof Error ? error.message : 'Could not load the complete packet history.');
    } finally {
      setAllPacketsLoading(false);
    }
  };

  const jumpToGraphs = () => {
    setDrawerOpen(false);
    window.setTimeout(() => document.getElementById('gr')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 180);
  };

  const exportSessionVideo = () => {
    if (!selectedSession) return show('Choose a saved session first.');
    void runAction('export-video', () => downloadFromApi(`/api/sessions/${encodeURIComponent(selectedSession)}/video`, `${selectedSession}.webm`), 'Saved session video prepared.');
  };

  const startReplay = () => {
    if (!selectedSession) return show('Choose a saved session first.');
    void runAction('replay', async () => {
      await gcsApi.startReplay(selectedSession, speedMultiplier);
      await gcsApi.getSummary().then(setSummary);
      setDrawerOpen(false);
    }, 'Session replay started.');
  };

  const saveCamera = () => {
    window.localStorage.setItem('bihongo_v11_camera_url', cameraUrl);
    setShowCamera(Boolean(cameraUrl.trim()));
    show(cameraUrl.trim() ? 'Camera source saved in this browser.' : 'Camera source cleared.');
  };

  const activePhase = summary?.phase || 'PRE_LAUNCH';
  const currentTime = latest?.met_s ?? summary?.met_s ?? 0;
  const backendStatus = statusText(summary, backendOnline);
  const canShowCamera = showCamera && cameraUrl.trim().length > 0;
  const canExportCurrent = Boolean(summary?.session_id && summary.source_type !== 'REPLAY');
  const preflightItems = [
    { name: 'Telemetry receiver', ok: Boolean(summary?.source_connected), detail: summary?.source_label || 'Not connected' },
    { name: 'GPS fix', ok: Boolean(latest?.gps_fix), detail: latest?.gps_fix ? `${latest.gps_sats} satellites` : 'Waiting for GPS fix' },
    { name: 'Accelerometer data', ok: Boolean(latest && Number.isFinite(latest.accel_mag_g)), detail: latest ? `${latest.accel_mag_g.toFixed(2)} g` : 'Waiting for IMU' },
    { name: 'Barometer data', ok: Boolean(latest && Number.isFinite(latest.pressure_hpa)), detail: latest ? `${latest.pressure_hpa.toFixed(1)} hPa` : 'Waiting for pressure sensor' },
    { name: 'Temperature data', ok: Boolean(latest && Number.isFinite(latest.temperature_c)), detail: latest ? `${latest.temperature_c.toFixed(1)} °C` : 'Waiting for temperature sensor' },
  ];

  if (isBroadcastPopup && summary) {
    return <VideoBroadcastStudio summary={summary} latest={latest} fullscreenBroadcast onToggleVideoFlags={(flags) => { void gcsApi.updateInspection(flags); }} />;
  }

  if (isStudioPopup && summary) {
    return <div className="studio-page"><div className="studio-page-head"><strong>TEAM BIHONGO · VIDEO & BROADCAST STUDIO</strong><button className="btn btn-small" onClick={() => window.close()}>CLOSE WINDOW</button></div><VideoBroadcastStudio summary={summary} latest={latest} onToggleVideoFlags={(flags) => { void gcsApi.updateInspection(flags); }} /></div>;
  }

  return (
    <div className="gcs-shell">
      <header className="topbar" id="top">
        <div className="brand-lockup">
          <img src="/team-bihongo-emblem.png" alt="Team Bihongo emblem" className="brand-emblem" />
          <div className="brand-title">
            <strong>DETERRA GROUND STATION</strong>
            <small>TEAM BIHONGO · RUET CANSAT · 2027</small>
          </div>
        </div>

        <div className={`connection-chip ${summary?.link_alive ? 'chip-live' : summary?.source_connected ? 'chip-wait' : backendOnline ? '' : 'chip-lost'}`}>
          <i className="status-led" />{backendStatus}
        </div>

        <div className="phase-strip" aria-label="Mission phase">
          {PHASES.map((phase, index) => {
            const activeIdx = phaseIndex(activePhase);
            const active = phase.key === activePhase;
            const done = index < activeIdx;
            return (
              <span key={phase.key} className={`phase-pill ${active ? 'active' : ''} ${done ? 'done' : ''}`} title={phase.label}>
                {phase.short}
              </span>
            );
          })}
        </div>

        <div className="topbar-actions">
          {!summary?.source_connected ? (
            <button className="btn btn-primary" disabled={!backendOnline || Boolean(busy)} onClick={startSimulation}>
              {busy === 'simulator' ? 'STARTING…' : 'START SIM'}
            </button>
          ) : (
            <button className="btn btn-danger" disabled={Boolean(busy)} onClick={handleDisconnect}>
              {busy === 'disconnect' ? 'STOPPING…' : 'STOP RX'}
            </button>
          )}
          <button className="icon-btn theme-toggle" title="Toggle day/night theme" onClick={() => setTheme((t) => t === 'night' ? 'day' : 'night')}>
            {theme === 'night' ? '☀' : '☾'}
          </button>
          <button className="icon-btn menu-toggle" aria-label="Open menu" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><span /><span /><span /></button>
        </div>
      </header>

      <main className="dashboard" id="main">
        <section className="hero-grid" id="row1">
          <Panel title="Mission camera / flight view" className="camera-panel" action={<span className="tiny-status">{canShowCamera ? 'SOURCE SET' : 'NO VIDEO SOURCE'}</span>}>
            <div className="camera-stage">
              {canShowCamera && cameraKind === 'mjpeg' ? <img src={cameraUrl} alt="CanSat camera stream" className="camera-feed" /> : null}
              {canShowCamera && cameraKind === 'video' ? <video src={cameraUrl} className="camera-feed" controls autoPlay muted playsInline /> : null}
              {!canShowCamera ? (
                <div className="camera-placeholder">
                  <div className="camera-reticle"><span /><i /><b /></div>
                  <strong>CAMERA FEED STANDBY</strong>
                  <small>Configure an MJPEG or video URL in Menu → Cameras</small>
                </div>
              ) : null}
              <div className="camera-overlay camera-top mono">
                <span>BIHONGO / DETERRA</span>
                <span>T+ {fmtClock(currentTime)}</span>
              </div>
              <div className="camera-overlay camera-bottom mono">
                <span>{activePhase.replace('_', ' ')}</span>
                <span>{fmt(latest?.baro_alt_m, 1, ' m AGL')}</span>
                <span>{fmt(latest?.accel_mag_g, 2, ' g')}</span>
              </div>
            </div>
            <div className="camera-toolbar">
              <span className="mono">PRIMARY VIEW · {summary?.source_label || 'NO SOURCE'}</span>
              <button className="btn btn-small" onClick={() => {
            const url = new URL(window.location.origin + '/');
            url.searchParams.set('mode', 'studio');
            if (canShowCamera) {
              url.searchParams.set('source', 'network_url');
              url.searchParams.set('url', cameraUrl);
              url.searchParams.set('kind', cameraKind);
              url.searchParams.set('active', '1');
            }
            window.open(url.toString(), 'bihongo-studio', 'width=1180,height=900');
          }}>BROADCAST STUDIO</button>
            </div>
          </Panel>

          <div className="right-hero">
            <div className="metric-grid" id="ln">
              <Metric label="MISSION TIME" value={`T+ ${fmtClock(currentTime)}`} sub={summary?.source_connected ? `SESSION ${summary.session_id || 'ACTIVE'}` : 'NO ACTIVE SESSION'} />
              <Metric label="DISTANCE TO MARKER" value={fmt(latest?.dist_to_gs_m, 1, ' m')} sub={summary?.rover.arrived ? 'MARKER REACHED' : `180 s clock · ${fmt(summary?.rover.rover_remaining_s, 0, ' s')}`} />
              <Metric label="ACCELERATION X / Y / Z" value={latest ? `${latest.ax_g.toFixed(2)}  ${latest.ay_g.toFixed(2)}  ${latest.az_g.toFixed(2)}` : '—'} sub={`PEAK ${fmt(summary?.peak_impact_g, 1, ' g')}`} />
              <Metric label="GEOPOSITION (GPS)" value={latest ? `${latest.lat.toFixed(5)}
${latest.lon.toFixed(5)}` : '—'} sub={`${latest?.gps_sats ?? 0} SAT · ${latest?.gps_fix ? 'FIX' : 'NO FIX'}`} />
              <Metric label="PRESSURE" value={fmt(latest?.pressure_hpa, 1, ' hPa')} sub={`BARO ALT ${fmt(latest?.baro_alt_m, 1, ' m')}`} />
              <Metric label="TEMPERATURE" value={fmt(latest?.temperature_c, 1, ' °C')} sub={`BATTERY ${fmt(latest?.battery_v, 2, ' V')}`} />
              <Metric label="ALTITUDE AGL" value={fmt(latest?.baro_alt_m, 1, ' m')} sub={`MAX ${fmt(summary?.max_baro_alt_m, 1, ' m')} · DROP WINDOW 30–50 m`} wide />
            </div>
            <Panel title="Rover track" className="map-panel">
              <TrackMap frames={frames} gs={gsDraft || summary?.gs_config || null} />
            </Panel>
          </div>
        </section>

        <Panel title="Latest 20 telemetry packets" action={<span className="tiny-status mono">{summary?.packet_count ?? 0} TOTAL PACKETS</span>}>
          <div className="table-wrap">
            <table className="telemetry-table">
              <thead><tr><th>MET</th><th>PKT</th><th>STATE</th><th>ACC X</th><th>ACC Y</th><th>ACC Z</th><th>LATITUDE</th><th>LONGITUDE</th><th>ALT</th><th>PRESSURE</th><th>TEMP</th><th>RSSI</th></tr></thead>
              <tbody>
                {[...frames].slice(-20).reverse().map((frame) => (
                  <tr key={`${frame.seq}-${frame.packet_id}`}>
                    <td className="mono">{fmtClock(frame.met_s)}</td>
                    <td className="mono">{frame.packet_id}</td>
                    <td><span className={`state-tag state-${frame.phase.toLowerCase()}`}>{frame.phase.replace('_', ' ')}</span></td>
                    <td className="mono">{frame.ax_g.toFixed(2)}</td><td className="mono">{frame.ay_g.toFixed(2)}</td><td className="mono">{frame.az_g.toFixed(2)}</td>
                    <td className="mono">{frame.lat.toFixed(5)}</td><td className="mono">{frame.lon.toFixed(5)}</td><td className="mono">{frame.baro_alt_m.toFixed(1)}</td><td className="mono">{frame.pressure_hpa.toFixed(1)}</td><td className="mono">{frame.temperature_c.toFixed(1)}</td><td className="mono">{fmt(frame.rssi_dbm, 0)}</td>
                  </tr>
                ))}
                {!frames.length ? <tr><td colSpan={12} className="empty-row">No telemetry received yet. Start the simulator or connect the receiver from the menu.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </Panel>

        <section className="chart-grid" id="gr">
          <MiniChart title="Altitude" unit="m" frames={frames} getValue={(f) => f.baro_alt_m} color="var(--blue)" />
          <MiniChart title="Acceleration magnitude" unit="g" frames={frames} getValue={(f) => f.accel_mag_g} color="var(--crit)" />
          <MiniChart title="Pressure" unit="hPa" frames={frames} getValue={(f) => f.pressure_hpa} color="var(--blue)" />
          <MiniChart title="Temperature" unit="°C" frames={frames} getValue={(f) => f.temperature_c} color="var(--warn)" />
          <MiniChart title="Distance to marker" unit="m" frames={frames} getValue={(f) => f.dist_to_gs_m} color="var(--ok)" />
        </section>

        <Panel title="Recent mission events" action={<button className="text-btn" onClick={() => setDrawerOpen(true)}>OPEN EVENT LOG ↗</button>}>
          <div className="event-preview">
            {(summary?.events || []).slice(0, 5).map((event) => (
              <div className="event-line" key={event.id}>
                <span className={`event-led event-${event.severity}`} />
                <span className="event-time mono">{fmtClock(event.met_s)}</span>
                <strong>{event.title}</strong>
                <span>{event.detail}</span>
              </div>
            ))}
            {!summary?.events.length ? <div className="empty-row">Mission events will appear here when telemetry or operator actions are recorded.</div> : null}
          </div>
        </Panel>
      </main>

      <>
        <button className={`drawer-scrim ${drawerOpen ? 'open' : ''}`} aria-label="Close menu" aria-hidden={!drawerOpen} tabIndex={drawerOpen ? 0 : -1} onClick={() => setDrawerOpen(false)} />
        <aside className={`drawer ${drawerOpen ? 'open' : ''}`} id="dr" aria-hidden={!drawerOpen}>
          <div className="drawer-head"><div><strong>GROUND STATION MENU</strong><small>Mission configuration & operations</small></div><button className="btn btn-small" onClick={() => setDrawerOpen(false)}>CLOSE ✕</button></div>
          <div className="drawer-body">
          <DrawerSection title="Mission" defaultOpen>
            <div className="section-caption">Pre-flight checks</div>
            <div className="check-list">
              {preflightItems.map((item) => <div className="check-row" key={item.name}><span className={`check-led ${item.ok ? 'ok' : 'wait'}`} /><span>{item.name}</span><small>{item.detail}</small></div>)}
            </div>
            <div className="button-row">
              <button className="btn btn-primary" onClick={() => updatePhase('ASCENT')} disabled={!backendOnline || Boolean(busy)}>FORCE LAUNCH PHASE</button>
              <button className="btn" onClick={handleReset} disabled={!backendOnline || Boolean(busy)}>RESET RUN</button>
            </div>
            <p className="hint-text">The phase override changes the ground-station display only. This software operates receive-only and does not send an arm or launch command to the CanSat.</p>
            <div className="section-caption">Egg and structural inspection</div>
            <div className="button-row">
              <button className={`btn ${summary?.egg_post_inspection === 'SURVIVED' ? 'btn-success' : ''}`} onClick={() => updateInspection({ egg_post_inspection: 'SURVIVED' }, 'Egg inspection saved: survived.')}>EGG SURVIVED</button>
              <button className={`btn ${summary?.egg_post_inspection === 'CRACKED' ? 'btn-danger' : ''}`} onClick={() => updateInspection({ egg_post_inspection: 'CRACKED' }, 'Egg inspection saved: cracked.')}>EGG CRACKED</button>
            </div>
            <div className="button-row">
              <button className="btn" onClick={() => updateInspection({ structural_inspection: 'INTACT' }, 'Structure inspection saved: intact.')}>STRUCTURE INTACT</button>
              <button className="btn" onClick={() => updateInspection({ structural_inspection: 'DAMAGED' }, 'Structure inspection saved: damaged.')}>STRUCTURE DAMAGED</button>
            </div>
            <div className="section-caption">Success criteria</div>
            <div className="criteria-list">
              {(summary?.success_criteria || []).map((item) => <div className="criteria-row" key={item.code}><b>{item.code}</b><span>{item.label}</span><em className={`criterion-${item.status.toLowerCase()}`}>{item.status}</em><small>{item.detail}</small></div>)}
              {!summary?.success_criteria.length ? <small className="muted">Success criteria will populate after the backend receives telemetry.</small> : null}
            </div>
            <div className="section-caption">Rover scorecard</div>
            <div className="score-grid">
              <Metric label="DISTANCE TRAVELLED" value={fmt(summary?.rover.distance_traveled_m, 1, ' m')} />
              <Metric label="NET PROGRESS" value={fmt(summary?.rover.net_progress_pct, 0, '%')} />
              <Metric label="CONTINUITY" value={fmt(summary?.rover.operative_continuity_pct, 0, '%')} />
              <Metric label="TIME REMAINING" value={fmt(summary?.rover.rover_remaining_s, 0, ' s')} />
            </div>
            <div className="section-caption">Alerts and events</div>
            <div className="drawer-events">
              {(summary?.events || []).slice(0, 30).map((event) => <div className="drawer-event" key={event.id}><span className={`event-led event-${event.severity}`} /><div><b>{event.title}</b><small>{event.detail}</small></div><time className="mono">{fmtClock(event.met_s)}</time></div>)}
              {!summary?.events.length ? <small className="muted">No events recorded.</small> : null}
            </div>
          </DrawerSection>

          <DrawerSection title="Telemetry">
            <DrawerSubsection title="Graphs">
              <p className="hint-text">Live telemetry graphs are also shown on the main dashboard. Open them directly from here.</p>
              <div className="button-row"><button className="btn btn-primary" onClick={jumpToGraphs}>OPEN DASHBOARD GRAPHS ↗</button></div>
              <div className="drawer-chart-list">
                <MiniChart title="Altitude" unit="m" frames={frames} getValue={(f) => f.baro_alt_m} color="var(--blue)" />
                <MiniChart title="Acceleration magnitude" unit="g" frames={frames} getValue={(f) => f.accel_mag_g} color="var(--crit)" />
                <MiniChart title="Pressure" unit="hPa" frames={frames} getValue={(f) => f.pressure_hpa} color="var(--blue)" />
                <MiniChart title="Temperature" unit="°C" frames={frames} getValue={(f) => f.temperature_c} color="var(--warn)" />
                <MiniChart title="Distance to marker" unit="m" frames={frames} getValue={(f) => f.dist_to_gs_m} color="var(--ok)" />
              </div>
            </DrawerSubsection>

            <DrawerSubsection title="All packets">
              <div className="form-grid packet-view-controls">
                <label>Show packets<select value={packetViewLimit} onChange={(e) => void changePacketView(e.target.value as '50' | '200' | 'all')}><option value="50">Last 50</option><option value="200">Last 200</option><option value="all">All packets</option></select></label>
                <div className="packet-view-count"><span>Packets in session</span><b className="mono">{summary?.packet_count ?? frames.length}</b></div>
              </div>
              <div className="data-row"><span>Malformed packets</span><b className="mono">{summary?.malformed_packets ?? 0}</b></div>
              <div className="data-row"><span>Packet loss</span><b className="mono">{fmt(summary?.packet_loss_pct, 1, '%')}</b></div>
              <div className="data-row"><span>Telemetry rate</span><b className="mono">{fmt(summary?.telemetry_rate_hz, 1, ' Hz')}</b></div>
              <div className="data-row"><span>Signal RSSI / SNR</span><b className="mono">{fmt(summary?.avg_rssi_dbm, 0, ' dBm')} / {fmt(summary?.avg_snr_db, 1, ' dB')}</b></div>
              <div className="packet-table-caption">{allPacketsLoading ? 'LOADING COMPLETE SESSION HISTORY…' : `${packetViewLimit === 'all' ? allPacketFrames.length : Math.min(Number(packetViewLimit), frames.length)} PACKETS DISPLAYED · NEWEST FIRST`}</div>
              <div className="packet-menu-wrap">
                <table className="telemetry-table packet-menu-table">
                  <thead><tr><th>MET</th><th>PKT</th><th>STATE</th><th>ACC X</th><th>ACC Y</th><th>ACC Z</th><th>LATITUDE</th><th>LONGITUDE</th><th>GPS ALT</th><th>BARO ALT</th><th>PRESSURE</th><th>TEMP</th><th>RSSI</th><th>SNR</th></tr></thead>
                  <tbody>
                    {(packetViewLimit === 'all' ? allPacketFrames : frames.slice(-Number(packetViewLimit))).slice().reverse().map((frame) => (
                      <tr key={`${frame.seq}-${frame.packet_id}`}>
                        <td className="mono">{fmtClock(frame.met_s)}</td><td className="mono">{frame.packet_id}</td><td>{frame.phase.replace('_', ' ')}</td>
                        <td className="mono">{frame.ax_g.toFixed(2)}</td><td className="mono">{frame.ay_g.toFixed(2)}</td><td className="mono">{frame.az_g.toFixed(2)}</td>
                        <td className="mono">{frame.lat.toFixed(5)}</td><td className="mono">{frame.lon.toFixed(5)}</td>
                        <td className="mono">{frame.gps_alt_m.toFixed(1)}</td><td className="mono">{frame.baro_alt_m.toFixed(1)}</td>
                        <td className="mono">{frame.pressure_hpa.toFixed(1)}</td><td className="mono">{frame.temperature_c.toFixed(1)}</td>
                        <td className="mono">{fmt(frame.rssi_dbm, 0)}</td><td className="mono">{fmt(frame.snr_db, 1)}</td>
                      </tr>
                    ))}
                    {!(packetViewLimit === 'all' ? allPacketFrames.length : frames.length) ? <tr><td colSpan={14} className="empty-row">No telemetry packets have been received yet.</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </DrawerSubsection>

            <DrawerSubsection title="Download">
              <p className="hint-text">Excel is the full formatted workbook. It contains separate Telemetry and Info sheets, readable column names, automatic column sizing, row heights, frozen headings, and filters. CSV remains available as a plain-text interchange format.</p>
              <div className="button-row export-button-row">
                <button className="btn btn-primary" onClick={() => exportCurrent('xlsx')} disabled={!canExportCurrent}>EXCEL (.XLSX)</button>
                <button className="btn" onClick={() => exportCurrent('csv')} disabled={!canExportCurrent}>CSV</button>
                <button className="btn" onClick={() => exportCurrent('raw-log')} disabled={!canExportCurrent}>RAW LOG (.TXT)</button>
              </div>
            </DrawerSubsection>

            <DrawerSubsection title="Packet format and units">
              <div className="form-grid">
                <label>Packet format<select value={parserDraft.format_mode} onChange={(e) => setParserDraft({ ...parserDraft, format_mode: e.target.value as ParserConfig['format_mode'] })}><option value="auto">Auto detect</option><option value="csv">CSV</option><option value="json">JSON</option><option value="kv">Key = Value</option><option value="custom_csv">Custom CSV columns</option></select></label>
                <label>Acceleration unit<select value={parserDraft.accel_unit} onChange={(e) => setParserDraft({ ...parserDraft, accel_unit: e.target.value as ParserConfig['accel_unit'] })}><option value="g">g</option><option value="ms2">m/s²</option></select></label>
                <label>Pressure unit<select value={parserDraft.pressure_unit} onChange={(e) => setParserDraft({ ...parserDraft, pressure_unit: e.target.value as ParserConfig['pressure_unit'] })}><option value="auto">Auto</option><option value="hpa">hPa</option><option value="pa">Pa</option></select></label>
                <label>CSV delimiter<input value={parserDraft.csv_delimiter} maxLength={1} onChange={(e) => setParserDraft({ ...parserDraft, csv_delimiter: e.target.value || ',' })} /></label>
              </div>
              {parserDraft.format_mode === 'custom_csv' ? <label>Custom column mapping (JSON)<textarea className="mapping-input mono" value={customColumnsText} onChange={(e) => setCustomColumnsText(e.target.value)} rows={7} spellCheck={false} /></label> : null}
              <button className="btn btn-primary" onClick={saveParser} disabled={Boolean(busy)}>SAVE PARSER SETTINGS</button>
            </DrawerSubsection>
          </DrawerSection>

          <DrawerSection title="Cameras">
            <p className="hint-text">Set a camera stream URL to show it in the main camera panel. Open the Broadcast Studio during an active telemetry session to auto-save that feed as WebM with the mission overlay. A real video link still depends on the camera hardware and its streaming protocol.</p>
            <label>Camera stream URL<input value={cameraUrl} onChange={(e) => setCameraUrl(e.target.value)} placeholder="http://192.168.4.1:81/stream" /></label>
            <label>Stream type<select value={cameraKind} onChange={(e) => setCameraKind(e.target.value as CameraKind)}><option value="mjpeg">MJPEG / image stream</option><option value="video">MP4 / WebM video URL</option></select></label>
            <div className="button-row"><button className="btn btn-primary" onClick={saveCamera}>SAVE CAMERA SOURCE</button><button className="btn" onClick={() => {
              const url = new URL(window.location.origin + '/');
              url.searchParams.set('mode', 'studio');
              if (cameraUrl.trim()) {
                url.searchParams.set('source', 'network_url');
                url.searchParams.set('url', cameraUrl.trim());
                url.searchParams.set('kind', cameraKind);
                url.searchParams.set('active', '1');
              }
              window.open(url.toString(), 'bihongo-studio', 'width=1180,height=900');
            }}>OPEN STUDIO ↗</button></div>
          </DrawerSection>

          <DrawerSection title="Connection">
            <div className="segmented-control">
              {(['serial', 'udp', 'tcp'] as ConnectionKind[]).map((kind) => <button key={kind} className={connectionKind === kind ? 'selected' : ''} onClick={() => setConnectionKind(kind)}>{kind.toUpperCase()}</button>)}
            </div>
            {connectionKind === 'serial' ? <>
              <label>ESP32 serial port<select value={serialPort} onChange={(e) => setSerialPort(e.target.value)}><option value="">Select COM port</option>{ports.map((port) => <option key={port.device} value={port.device}>{port.device} · {port.description}</option>)}</select></label>
              <label>Baud rate<select value={baudrate} onChange={(e) => setBaudrate(Number(e.target.value))}><option value={9600}>9600</option><option value={57600}>57600</option><option value={115200}>115200</option><option value={230400}>230400</option></select></label>
              <button className="btn" onClick={() => void refreshPorts()}>REFRESH SERIAL PORTS</button>
            </> : null}
            {connectionKind === 'udp' ? <div className="form-grid"><label>Bind host<input value={udpHost} onChange={(e) => setUdpHost(e.target.value)} /></label><label>UDP port<input type="number" value={udpPort} onChange={(e) => setUdpPort(Number(e.target.value))} /></label></div> : null}
            {connectionKind === 'tcp' ? <div className="form-grid"><label>TCP host<input value={tcpHost} onChange={(e) => setTcpHost(e.target.value)} /></label><label>TCP port<input type="number" value={tcpPort} onChange={(e) => setTcpPort(Number(e.target.value))} /></label></div> : null}
            <div className="button-row">
              <button className="btn btn-primary" disabled={!backendOnline || Boolean(busy) || Boolean(summary?.source_connected)} onClick={connectSource}>CONNECT RECEIVER</button>
              <button className="btn btn-danger" disabled={!summary?.source_connected || Boolean(busy)} onClick={handleDisconnect}>DISCONNECT</button>
            </div>
            <div className="connection-readout"><span className={`status-led ${summary?.link_alive ? 'led-live' : ''}`} /><b>{summary?.source_label || 'Not connected'}</b><small>{summary?.source_type || 'IDLE'} · {summary?.source_connected ? 'source open' : 'source closed'}</small></div>
            <p className="hint-text">The backend opens the serial / UDP / TCP receiver. The frontend only displays the parsed telemetry. No ground-to-CanSat transmission is implemented.</p>
          </DrawerSection>

          <DrawerSection title="Launch signal and marker">
            {gsDraft ? <>
              <div className="form-grid">
                <label>Ground station latitude<input type="number" step="0.000001" value={gsDraft.gs_lat} onChange={(e) => setGsDraft({ ...gsDraft, gs_lat: Number(e.target.value) })} /></label>
                <label>Ground station longitude<input type="number" step="0.000001" value={gsDraft.gs_lon} onChange={(e) => setGsDraft({ ...gsDraft, gs_lon: Number(e.target.value) })} /></label>
                <label>Ground station altitude (m)<input type="number" step="0.1" value={gsDraft.gs_alt_m} onChange={(e) => setGsDraft({ ...gsDraft, gs_alt_m: Number(e.target.value) })} /></label>
                <label>Arrival radius (m)<input type="number" step="0.1" value={gsDraft.rover_arrival_radius_m} onChange={(e) => setGsDraft({ ...gsDraft, rover_arrival_radius_m: Number(e.target.value) })} /></label>
                <label>Drop altitude min (m)<input type="number" value={gsDraft.drop_alt_min_m} onChange={(e) => setGsDraft({ ...gsDraft, drop_alt_min_m: Number(e.target.value) })} /></label>
                <label>Drop altitude max (m)<input type="number" value={gsDraft.drop_alt_max_m} onChange={(e) => setGsDraft({ ...gsDraft, drop_alt_max_m: Number(e.target.value) })} /></label>
                <label>Egg warning threshold (g)<input type="number" value={gsDraft.egg_shock_warn_g} onChange={(e) => setGsDraft({ ...gsDraft, egg_shock_warn_g: Number(e.target.value) })} /></label>
                <label>Egg critical threshold (g)<input type="number" value={gsDraft.egg_shock_crit_g} onChange={(e) => setGsDraft({ ...gsDraft, egg_shock_crit_g: Number(e.target.value) })} /></label>
              </div>
              <button className="btn btn-primary" onClick={saveGroundStation} disabled={Boolean(busy)}>SAVE MARKER SETTINGS</button>
              <button className="btn" onClick={() => void runAction('tare', async () => { await gcsApi.tareBarometer(); await gcsApi.getSummary().then(setSummary); }, 'Barometer reference pressure updated.')}>TARE BAROMETER</button>
            </> : <small className="muted">Waiting for the backend configuration.</small>}
          </DrawerSection>

          <DrawerSection title="RF configuration">
            {rfDraft ? <>
              <div className="form-grid">
                <label>Telemetry frequency (MHz)<input type="number" step="0.001" value={rfDraft.telemetry_freq_mhz} onChange={(e) => setRfDraft({ ...rfDraft, telemetry_freq_mhz: Number(e.target.value) })} /></label>
                <label>Modulation<input value={rfDraft.telemetry_modulation} onChange={(e) => setRfDraft({ ...rfDraft, telemetry_modulation: e.target.value })} /></label>
                <label>Bandwidth (kHz)<input type="number" value={rfDraft.bandwidth_khz} onChange={(e) => setRfDraft({ ...rfDraft, bandwidth_khz: Number(e.target.value) })} /></label>
                <label>Spreading factor<input type="number" min={5} max={12} value={rfDraft.spreading_factor} onChange={(e) => setRfDraft({ ...rfDraft, spreading_factor: Number(e.target.value) })} /></label>
                <label>Coding rate<input value={rfDraft.coding_rate} onChange={(e) => setRfDraft({ ...rfDraft, coding_rate: e.target.value })} /></label>
                <label>Sync word<input value={rfDraft.sync_word} onChange={(e) => setRfDraft({ ...rfDraft, sync_word: e.target.value })} /></label>
              </div>
              <div className="data-row"><span>RF settings lock</span><b>{rfDraft.locked_for_mission ? 'LOCKED' : 'UNLOCKED'}</b></div>
              <button className="btn btn-primary" onClick={saveRF} disabled={Boolean(busy) || rfDraft.locked_for_mission}>SAVE RF SETTINGS</button>
              <p className="hint-text">Saving these settings changes the ground-station configuration record. It does not remotely reconfigure the CanSat radio.</p>
            </> : <small className="muted">Waiting for the backend configuration.</small>}
          </DrawerSection>

          <DrawerSection title="Saving">
            <DrawerSubsection title="Save folder">
              <div className="data-row"><span>Automatic save location</span><b className="mono">data/sessions/</b></div>
              <p className="hint-text">Every run is stored beside the launcher in the local data/sessions folder. CSV and JSONL are written continuously while telemetry arrives. A formatted Excel (.xlsx) workbook and session information are generated automatically when the run is stopped or the backend closes normally.</p>
              <p className="hint-text">Video is saved as video.webm in the same session folder when the Broadcast Studio is open and recording an active session.</p>
              <div className="button-row"><button className="btn btn-primary" onClick={() => void refreshSessions()}>REFRESH SAVED FILES</button></div>
            </DrawerSubsection>
          </DrawerSection>

          <DrawerSection title="Previous Files">
            <p className="hint-text">Browse previous local runs. Each completed session contains telemetry files and, after normal stop, a formatted Excel workbook. Available video recordings are listed separately.</p>
            <div className="section-caption">Saved sessions</div>
            <button className="btn" onClick={() => void refreshSessions()}>REFRESH SESSION LIST</button>
            <label>Session<select value={selectedSession} onChange={(e) => setSelectedSession(e.target.value)}><option value="">Choose session</option>{sessions.map((session) => <option key={session.session_id} value={session.session_id}>{session.session_id} · {session.packet_count ?? 0} packets</option>)}</select></label>
            {selectedSession ? <div className="session-meta"><b>{selectedSession}</b><small>{sessions.find((s) => s.session_id === selectedSession)?.size_kb ?? 0} KB · {sessions.find((s) => s.session_id === selectedSession)?.has_xlsx ? 'EXCEL' : 'XLSX NOT FINALIZED'} · {sessions.find((s) => s.session_id === selectedSession)?.has_csv ? 'CSV' : 'No CSV'} · {sessions.find((s) => s.session_id === selectedSession)?.has_jsonl ? 'JSONL' : 'No JSONL'} · {sessions.find((s) => s.session_id === selectedSession)?.has_video ? `VIDEO ${sessions.find((s) => s.session_id === selectedSession)?.video_size_kb ?? 0} KB` : 'No video'}</small></div> : null}
            <div className="button-row">
              <button className="btn btn-primary" onClick={() => exportSession('xlsx')} disabled={!selectedSession}>EXPORT EXCEL</button>
              <button className="btn" onClick={() => exportSession('csv')} disabled={!selectedSession}>EXPORT CSV</button>
              <button className="btn" onClick={() => exportSession('raw-log')} disabled={!selectedSession}>RAW LOG</button>
              <button className="btn" onClick={() => exportSessionVideo()} disabled={!selectedSession || !sessions.find((s) => s.session_id === selectedSession)?.has_video}>EXPORT VIDEO</button>
              <button className="btn" onClick={() => exportSession('ram-markdown')} disabled={!selectedSession}>EXPORT REPORT</button>
              <button className="btn btn-primary" onClick={startReplay} disabled={!selectedSession || Boolean(busy)}>REPLAY SESSION</button>
            </div>
          </DrawerSection>

          <DrawerSection title="Simulator">
            <p className="hint-text">The backend simulator creates telemetry packets using the same parser, mission engine, WebSocket, and storage path as a real receiver.</p>
            <label>Mission scenario<select value={scenario} onChange={(e) => setScenario(e.target.value as Scenario)}><option value="nominal">Nominal mission</option><option value="hard_landing">Hard landing</option><option value="rough_terrain">Rough terrain</option><option value="rf_interference">RF interference</option></select></label>
            <div className="form-grid"><label>Telemetry rate (Hz)<select value={rateHz} onChange={(e) => setRateHz(Number(e.target.value))}><option value={1}>1 Hz</option><option value={2}>2 Hz</option><option value={5}>5 Hz</option><option value={10}>10 Hz</option></select></label><label>Simulation speed<select value={speedMultiplier} onChange={(e) => setSpeedMultiplier(Number(e.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option></select></label></div>
            <div className="button-row"><button className="btn btn-primary" disabled={Boolean(busy) || Boolean(summary?.source_connected)} onClick={startSimulation}>START BACKEND SIMULATOR</button><button className="btn btn-danger" disabled={!summary?.source_connected || Boolean(busy)} onClick={handleDisconnect}>STOP SOURCE</button></div>
          </DrawerSection>

          <DrawerSection title="System identity">
            <div className="data-row"><span>Team</span><b>{summary?.team_name || 'Team Bihongo'}</b></div>
            <div className="data-row"><span>Institution</span><b>{summary?.institution || 'RUET CanSat Team'}</b></div>
            <div className="data-row"><span>Mission</span><b>DeTerrA 2027</b></div>
            <div className="data-row"><span>RX-only audit</span><b className="good-text">{summary?.rx_only_compliant ? 'PASS · 0 TX bytes' : 'CHECK'}</b></div>
            <div className="data-row"><span>Backend WebSocket</span><b>{backendOnline ? 'CONNECTED' : 'DISCONNECTED'}</b></div>
          </DrawerSection>
          </div>
        </aside>
      </>

      {message ? <div className="toast" role="status">{message}</div> : null}
      {busy ? <div className="busy-indicator"><i /> {busy.replace('-', ' ').toUpperCase()}…</div> : null}
      <footer className="footer-line"><span>TEAM BIHONGO · DETERRA 2027</span><span>GROUND STATION SOFTWARE · PASSIVE RX MODE</span><span>BUILD: BIHONGO V13</span></footer>
    </div>
  );
};

export default App;
