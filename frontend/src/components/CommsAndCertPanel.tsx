import React, { useEffect, useState } from 'react';
import { Lock, Play, RefreshCw } from 'lucide-react';
import { gcsApi } from '../services/api';
import type {
  GroundStationConfig,
  MissionSummary,
  ParserConfig,
  RFConfig,
  SerialPortInfo,
} from '../types/telemetry';

interface CommsAndCertPanelProps {
  summary: MissionSummary;
  onRefreshSummary: () => void;
}

const STAGE5_CHECKLIST: Array<{ id: string; code: string; text: string }> = [
  { id: 'rq01', code: 'RQ-01/02', text: 'DeTerrA envelope verified ≤ 150 mm × 150 mm × 200 mm' },
  { id: 'rq03', code: 'RQ-03/04', text: 'Astronaut (60±10 g unmodified chicken egg, RS-05/06) integrated within 15 min' },
  { id: 'rq05', code: 'RQ-05', text: 'Satellite total mass ≤ 900 g (excluding chicken egg)' },
  { id: 'rq06', code: 'RQ-06/07', text: 'Drone attachment eyebolt secure & Center of Mass within ±15 mm sphere (Fig. 2)' },
  { id: 'rq08', code: 'RQ-08/09', text: 'Commercial unmodified battery (RS-07) & tool-free external master ON/OFF switch tested' },
  { id: 'rq10', code: 'RQ-10', text: 'Pure free-fall verified (no aerobraking / deceleration system installed)' },
  { id: 'rq12', code: 'RQ-12', text: 'Telemetry frequency documented, interference-checked, & backup channel prepared' },
  { id: 'rq15', code: 'RQ-15', text: 'Bonus video operates on separate frequency band & antenna from telemetry' },
  { id: 'rq18', code: 'RQ-18/19', text: 'Dedicated single Satellite Handler & separate single GS Operator assigned' },
  { id: 'rs04', code: 'RS-04/10/11', text: 'No fluids in egg suspension, no compressed gases, no pyrotechnics/explosives' },
  { id: 'rs08', code: 'RS-08/RQ-16', text: 'Ground Station passive RX-ONLY compliance confirmed (0 outbound TX)' },
];

const RF_PRESETS = [
  { freq: 433.0, ch: 'CH-01 (433.000 MHz)' },
  { freq: 433.92, ch: 'CH-02 (433.920 MHz)' },
  { freq: 434.5, ch: 'CH-03 (434.500 MHz)' },
  { freq: 868.1, ch: 'CH-04 (868.100 MHz)' },
  { freq: 915.0, ch: 'CH-05 (915.000 MHz)' },
  { freq: 923.2, ch: 'CH-06 (923.200 MHz)' },
];

const LOCATION_PRESETS = [
  { label: 'UNAM Ciudad Universitaria (MX)', lat: 19.332608, lon: -99.18695, alt: 2280 },
  { label: 'RUET Campus, Rajshahi (BD)', lat: 24.363589, lon: 88.628377, alt: 23 },
];

export const CommsAndCertPanel: React.FC<CommsAndCertPanelProps> = ({ summary, onRefreshSummary }) => {
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [selectedPort, setSelectedPort] = useState<string>('');
  const [baudrate, setBaudrate] = useState<number>(115200);
  const [udpPort, setUdpPort] = useState<number>(5005);
  const [tcpHost, setTcpHost] = useState<string>('127.0.0.1');
  const [tcpPort, setTcpPort] = useState<number>(5006);

  const [simScenario, setSimScenario] = useState<'nominal' | 'hard_landing' | 'rough_terrain' | 'rf_interference'>('nominal');
  const [simRate, setSimRate] = useState<number>(5);
  const [simSpeed, setSimSpeed] = useState<number>(2);

  const [gsCfg, setGsCfg] = useState<GroundStationConfig>(summary.gs_config);
  const [rfCfg, setRfCfg] = useState<RFConfig>(summary.rf_config);
  const [parserCfg, setParserCfg] = useState<ParserConfig>(summary.parser_config);
  const [testLine, setTestLine] = useState<string>(
    'BIHONGO,00:08.5,101,0.02,-0.01,1.01,19.33280,-99.18665,2284.5,9,773.15,23.8,8.12,-66,9.5,PRE_LAUNCH',
  );
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const [eggTimerSec, setEggTimerSec] = useState<number>(900);
  const [eggTimerRunning, setEggTimerRunning] = useState<boolean>(false);

  useEffect(() => {
    setGsCfg(summary.gs_config);
    setRfCfg(summary.rf_config);
    setParserCfg(summary.parser_config);
  }, [
    summary.gs_config.gs_lat,
    summary.gs_config.gs_lon,
    summary.rf_config.telemetry_freq_mhz,
    summary.rf_config.locked_for_mission,
  ]);

  useEffect(() => {
    if (!eggTimerRunning) return;
    const t = window.setInterval(() => setEggTimerSec((p) => (p > 0 ? p - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [eggTimerRunning]);

  const scanPorts = async () => {
    try {
      const res = await gcsApi.getPorts();
      setPorts(res.ports);
      if (res.ports.length > 0 && !selectedPort) setSelectedPort(res.ports[0].device);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void scanPorts();
  }, []);

  const flash = (kind: 'ok' | 'err', msg: string) => {
    setNotice({ kind, msg });
    setTimeout(() => setNotice(null), 4000);
  };

  const handleConnectSerial = async () => {
    if (!selectedPort) return flash('err', 'No COM port selected. Connect USB receiver and refresh.');
    try {
      await gcsApi.connectSerial(selectedPort, baudrate);
      flash('ok', `Connected RX-ONLY on ${selectedPort} @ ${baudrate} baud.`);
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'Serial error');
    }
  };

  const handleConnectUDP = async () => {
    try {
      await gcsApi.connectUDP('0.0.0.0', udpPort);
      flash('ok', `Listening RX-ONLY on UDP :${udpPort}.`);
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'UDP error');
    }
  };

  const handleConnectTCP = async () => {
    try {
      await gcsApi.connectTCP(tcpHost, tcpPort);
      flash('ok', `Connected RX-ONLY to TCP ${tcpHost}:${tcpPort}.`);
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'TCP error');
    }
  };

  const handleStartSim = async () => {
    try {
      await gcsApi.startSimulator(simScenario, simRate, simSpeed);
      flash('ok', `Simulation started (${simScenario}, ${simSpeed}x).`);
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'Simulation error');
    }
  };

  const handleSaveGS = async () => {
    try {
      await gcsApi.updateGSConfig(gsCfg);
      onRefreshSummary();
      flash('ok', 'Ground Station coordinates and limits updated.');
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'Save failed');
    }
  };

  const handleSaveRF = async () => {
    try {
      const res = await gcsApi.updateRFConfig(rfCfg);
      onRefreshSummary();
      flash('ok', res.message);
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'RF update blocked');
    }
  };

  const handleSaveParser = async () => {
    try {
      await gcsApi.updateParserConfig(parserCfg);
      onRefreshSummary();
      flash('ok', 'Parser configuration saved.');
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'Parser error');
    }
  };

  const handleInjectTest = async () => {
    try {
      const res = await gcsApi.injectTestLine(testLine);
      if (res.ok) flash('ok', `Packet parsed: Alt=${res.parsed?.baro_alt_m}m, |A|=${res.parsed?.accel_mag_g}g.`);
      else flash('err', 'Failed to parse line with active format settings.');
    } catch (e: unknown) {
      flash('err', e instanceof Error ? e.message : 'Inject error');
    }
  };

  const toggleCheck = async (id: string) => {
    const next = { ...summary.checklist_state, [id]: !summary.checklist_state[id] };
    await gcsApi.updateInspection({ checklist_state: next });
    onRefreshSummary();
  };

  const checkedCount = STAGE5_CHECKLIST.filter((c) => summary.checklist_state[c.id]).length;
  const eggMin = Math.floor(eggTimerSec / 60);
  const eggSec = eggTimerSec % 60;

  return (
    <div className="stack">
      {notice && (
        <div className={`tag ${notice.kind === 'ok' ? 'tag-ok' : 'tag-crit'}`} style={{ alignSelf: 'flex-start', padding: '5px 10px' }}>
          {notice.msg}
        </div>
      )}

      {/* Row 1: Hardware Receiver & Simulator */}
      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>HARDWARE TELEMETRY LINK</strong>
              <span className="mono">RS-08 PASSIVE RX-ONLY</span>
            </div>
            <span className="tag tag-ok">0 TX BYTES</span>
          </div>

          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <span className="field-label">USB / SERIAL RECEIVER (LORA · XBEE · SIK · ESP32 · ARDUINO)</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 98px auto auto', gap: 6 }}>
                <select className="select mono" value={selectedPort} onChange={(e) => setSelectedPort(e.target.value)}>
                  {ports.length === 0 && <option value="">No COM ports detected</option>}
                  {ports.map((p) => (
                    <option key={p.device} value={p.device}>
                      {p.device} — {p.description}
                    </option>
                  ))}
                </select>
                <select className="select mono" value={baudrate} onChange={(e) => setBaudrate(Number(e.target.value))}>
                  {[9600, 19200, 38400, 57600, 115200, 230400].map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
                <button className="btn btn-sm" onClick={() => void scanPorts()} title="Rescan COM ports">
                  <RefreshCw size={11} />
                </button>
                <button className="btn btn-sm btn-accent" onClick={() => void handleConnectSerial()}>
                  CONNECT
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ paddingTop: 6, borderTop: '1px solid var(--border-hairline)' }}>
              <div>
                <span className="field-label">UDP SOCKET RX PORT</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input mono"
                    type="number"
                    value={udpPort}
                    onChange={(e) => setUdpPort(Number(e.target.value))}
                  />
                  <button className="btn btn-sm" onClick={() => void handleConnectUDP()}>LISTEN</button>
                </div>
              </div>
              <div>
                <span className="field-label">TCP STREAM RX</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input mono" value={tcpHost} onChange={(e) => setTcpHost(e.target.value)} />
                  <input
                    className="input mono"
                    type="number"
                    style={{ width: 76 }}
                    value={tcpPort}
                    onChange={(e) => setTcpPort(Number(e.target.value))}
                  />
                  <button className="btn btn-sm" onClick={() => void handleConnectTCP()}>OPEN</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>MISSION PHYSICS SIMULATOR</strong>
              <span className="mono">DETERR-A TEST BENCH</span>
            </div>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px 84px', gap: 8 }}>
              <div>
                <span className="field-label">PROFILE SCENARIO</span>
                <select
                  className="select"
                  value={simScenario}
                  onChange={(e) => setSimScenario(e.target.value as typeof simScenario)}
                >
                  <option value="nominal">Nominal (42.5m · 21g · Clean Arrival)</option>
                  <option value="hard_landing">Hard Landing (48.6m · 34g Caution)</option>
                  <option value="rough_terrain">Rough Terrain Rover Slip (RS-02)</option>
                  <option value="rf_interference">RF Interference Burst (RQ-12)</option>
                </select>
              </div>
              <div>
                <span className="field-label">RATE (HZ)</span>
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  max={10}
                  value={simRate}
                  onChange={(e) => setSimRate(Number(e.target.value))}
                />
              </div>
              <div>
                <span className="field-label">TIME SCALE</span>
                <select className="select mono" value={simSpeed} onChange={(e) => setSimSpeed(Number(e.target.value))}>
                  <option value={1}>1.0x</option>
                  <option value={1.5}>1.5x</option>
                  <option value={2}>2.0x</option>
                  <option value={4}>4.0x</option>
                  <option value={8}>8.0x</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                Generates realistic barometric ascent, unbraked free-fall, impact pulse, and autonomous rover track.
              </span>
              <button className="btn btn-accent" onClick={() => void handleStartSim()}>
                <Play size={11} /> START SIM
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: RF Frequency Manager & Ground Station Coordinates */}
      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>RF CHANNEL & INTERFERENCE CONFIG</strong>
              <span className="mono">RQ-12 / RQ-15</span>
            </div>
            {rfCfg.locked_for_mission ? (
              <span className="tag tag-warn">
                <Lock size={10} /> FLIGHT LOCKED
              </span>
            ) : (
              <span className="tag tag-ok">PRE-LAUNCH UNLOCKED</span>
            )}
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div className="seg-group" style={{ flexWrap: 'wrap' }}>
              {RF_PRESETS.map((pr) => (
                <button
                  key={pr.ch}
                  disabled={rfCfg.locked_for_mission}
                  className={`seg-btn mono ${Math.abs(rfCfg.telemetry_freq_mhz - pr.freq) < 0.01 ? 'active' : ''}`}
                  onClick={() => setRfCfg({ ...rfCfg, telemetry_freq_mhz: pr.freq, channel_id: pr.ch })}
                >
                  {pr.freq} MHz
                </button>
              ))}
            </div>

            <div className="grid-3">
              <div>
                <span className="field-label">TELEMETRY (MHZ)</span>
                <input
                  className="input mono"
                  type="number"
                  step="0.01"
                  disabled={rfCfg.locked_for_mission}
                  value={rfCfg.telemetry_freq_mhz}
                  onChange={(e) => setRfCfg({ ...rfCfg, telemetry_freq_mhz: Number(e.target.value) })}
                />
              </div>
              <div>
                <span className="field-label">MODULATION / SF</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <input
                    className="input"
                    disabled={rfCfg.locked_for_mission}
                    value={rfCfg.telemetry_modulation}
                    onChange={(e) => setRfCfg({ ...rfCfg, telemetry_modulation: e.target.value })}
                  />
                  <input
                    className="input mono"
                    type="number"
                    style={{ width: 58 }}
                    disabled={rfCfg.locked_for_mission}
                    value={rfCfg.spreading_factor}
                    onChange={(e) => setRfCfg({ ...rfCfg, spreading_factor: Number(e.target.value) })}
                  />
                </div>
              </div>
              <div>
                <span className="field-label">VIDEO BAND (MHZ)</span>
                <input
                  className="input mono"
                  type="number"
                  disabled={rfCfg.locked_for_mission}
                  value={rfCfg.video_freq_mhz}
                  onChange={(e) => setRfCfg({ ...rfCfg, video_freq_mhz: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="grid-2">
              <div>
                <span className="field-label">TELEMETRY ANTENNA</span>
                <input
                  className="input"
                  disabled={rfCfg.locked_for_mission}
                  value={rfCfg.antenna_type}
                  onChange={(e) => setRfCfg({ ...rfCfg, antenna_type: e.target.value })}
                />
              </div>
              <div>
                <span className="field-label">VIDEO ANTENNA (ISOLATED)</span>
                <input
                  className="input"
                  disabled={rfCfg.locked_for_mission}
                  value={rfCfg.video_antenna_type}
                  onChange={(e) => setRfCfg({ ...rfCfg, video_antenna_type: e.target.value })}
                />
              </div>
            </div>

            <button
              className="btn btn-sm btn-accent"
              style={{ alignSelf: 'flex-start' }}
              disabled={rfCfg.locked_for_mission}
              onClick={() => void handleSaveRF()}
            >
              APPLY & LOG RF CHANNEL
            </button>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>GROUND STATION & THRESHOLDS</strong>
              <span className="mono">RQ-18 / RQ-19</span>
            </div>
            <div className="panel-actions">
              {LOCATION_PRESETS.map((loc) => (
                <button
                  key={loc.label}
                  className="btn btn-xs"
                  onClick={() => setGsCfg({ ...gsCfg, gs_lat: loc.lat, gs_lon: loc.lon, gs_alt_m: loc.alt })}
                >
                  {loc.label}
                </button>
              ))}
            </div>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div className="grid-3">
              <div>
                <span className="field-label">GS LATITUDE</span>
                <input
                  className="input mono"
                  type="number"
                  step="0.000001"
                  value={gsCfg.gs_lat}
                  onChange={(e) => setGsCfg({ ...gsCfg, gs_lat: Number(e.target.value) })}
                />
              </div>
              <div>
                <span className="field-label">GS LONGITUDE</span>
                <input
                  className="input mono"
                  type="number"
                  step="0.000001"
                  value={gsCfg.gs_lon}
                  onChange={(e) => setGsCfg({ ...gsCfg, gs_lon: Number(e.target.value) })}
                />
              </div>
              <div>
                <span className="field-label">ELEVATION (M MSL)</span>
                <input
                  className="input mono"
                  type="number"
                  value={gsCfg.gs_alt_m}
                  onChange={(e) => setGsCfg({ ...gsCfg, gs_alt_m: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="grid-2">
              <div>
                <span className="field-label">GS OPERATOR (RQ-19)</span>
                <input
                  className="input"
                  value={gsCfg.operator_name}
                  onChange={(e) => setGsCfg({ ...gsCfg, operator_name: e.target.value })}
                />
              </div>
              <div>
                <span className="field-label">CANSAT HANDLER (RQ-18)</span>
                <input
                  className="input"
                  value={gsCfg.satellite_handler_name}
                  onChange={(e) => setGsCfg({ ...gsCfg, satellite_handler_name: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-3">
              <div>
                <span className="field-label">SHOCK WARN (G)</span>
                <input
                  className="input mono"
                  type="number"
                  value={gsCfg.egg_shock_warn_g}
                  onChange={(e) => setGsCfg({ ...gsCfg, egg_shock_warn_g: Number(e.target.value) })}
                />
              </div>
              <div>
                <span className="field-label">SHOCK CRIT (G)</span>
                <input
                  className="input mono"
                  type="number"
                  value={gsCfg.egg_shock_crit_g}
                  onChange={(e) => setGsCfg({ ...gsCfg, egg_shock_crit_g: Number(e.target.value) })}
                />
              </div>
              <div>
                <span className="field-label">ARRIVAL RADIUS (M)</span>
                <input
                  className="input mono"
                  type="number"
                  step="0.1"
                  value={gsCfg.rover_arrival_radius_m}
                  onChange={(e) => setGsCfg({ ...gsCfg, rover_arrival_radius_m: Number(e.target.value) })}
                />
              </div>
            </div>

            <button className="btn btn-sm btn-accent" style={{ alignSelf: 'flex-start' }} onClick={() => void handleSaveGS()}>
              SAVE PARAMETERS
            </button>
          </div>
        </div>
      </div>

      {/* Row 3: Protocol Parser & Stage 5 Certification Checklist */}
      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>TELEMETRY PROTOCOL & PARSER</strong>
            </div>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div className="grid-3">
              <div>
                <span className="field-label">FORMAT</span>
                <select
                  className="select"
                  value={parserCfg.format_mode}
                  onChange={(e) => setParserCfg({ ...parserCfg, format_mode: e.target.value as ParserConfig['format_mode'] })}
                >
                  <option value="auto">Auto (CSV / JSON / KV)</option>
                  <option value="csv">Standard CSV</option>
                  <option value="json">JSON Lines</option>
                  <option value="kv">Key=Value</option>
                </select>
              </div>
              <div>
                <span className="field-label">ACCEL UNIT</span>
                <select
                  className="select"
                  value={parserCfg.accel_unit}
                  onChange={(e) => setParserCfg({ ...parserCfg, accel_unit: e.target.value as ParserConfig['accel_unit'] })}
                >
                  <option value="g">g (9.81 m/s²)</option>
                  <option value="ms2">m/s²</option>
                </select>
              </div>
              <div>
                <span className="field-label">PRESSURE UNIT</span>
                <select
                  className="select"
                  value={parserCfg.pressure_unit}
                  onChange={(e) => setParserCfg({ ...parserCfg, pressure_unit: e.target.value as ParserConfig['pressure_unit'] })}
                >
                  <option value="auto">Auto (Pa / hPa)</option>
                  <option value="hpa">hPa</option>
                  <option value="pa">Pa (÷100)</option>
                </select>
              </div>
            </div>

            <button className="btn btn-xs" style={{ alignSelf: 'flex-start' }} onClick={() => void handleSaveParser()}>
              APPLY PARSER SETTINGS
            </button>

            <div style={{ background: '#06090e', padding: 8, border: '1px solid var(--border-hairline)' }}>
              <span className="field-label">RECOMMENDED CSV PAYLOAD FORMAT</span>
              <code className="mono" style={{ fontSize: 10.5, color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                BIHONGO,MM:SS.d,PKT,AX,AY,AZ,LAT,LON,GPS_ALT,SATS,PRESS_HPA,TEMP_C,BATT_V,RSSI,SNR,STATE
              </code>
            </div>

            <div>
              <span className="field-label">PARSER TEST INJECTOR</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="input mono" value={testLine} onChange={(e) => setTestLine(e.target.value)} />
                <button className="btn btn-sm btn-ok" onClick={() => void handleInjectTest()}>TEST</button>
              </div>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div className="panel-label">
              <strong>STAGE 5 CERTIFICATION CHECKLIST</strong>
              <span className="mono">{checkedCount}/{STAGE5_CHECKLIST.length}</span>
            </div>
            <div className="panel-actions">
              <span className={`tag ${eggTimerSec < 180 ? 'tag-crit' : 'tag-accent'}`} title="RQ-04: 15-minute maximum egg integration window">
                EGG RQ-04 {String(eggMin).padStart(2, '0')}:{String(eggSec).padStart(2, '0')}
              </span>
              <button className="btn btn-xs" onClick={() => setEggTimerRunning((r) => !r)}>
                {eggTimerRunning ? 'PAUSE' : 'START 15M'}
              </button>
              <button
                className="btn btn-xs"
                onClick={() => {
                  setEggTimerRunning(false);
                  setEggTimerSec(900);
                }}
              >
                RESET
              </button>
            </div>
          </div>
          <div style={{ maxHeight: 285, overflowY: 'auto' }}>
            <table className="data-table">
              <tbody>
                {STAGE5_CHECKLIST.map((item) => {
                  const checked = !!summary.checklist_state[item.id];
                  return (
                    <tr key={item.id} onClick={() => void toggleCheck(item.id)} style={{ cursor: 'pointer' }}>
                      <td style={{ width: 26 }}>
                        <input type="checkbox" checked={checked} onChange={() => {}} />
                      </td>
                      <td className="mono" style={{ width: 84, color: 'var(--accent)', fontWeight: 600 }}>
                        {item.code}
                      </td>
                      <td style={{ color: checked ? 'var(--ink-muted)' : 'var(--ink-primary)', textDecoration: checked ? 'line-through' : 'none' }}>
                        {item.text}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
