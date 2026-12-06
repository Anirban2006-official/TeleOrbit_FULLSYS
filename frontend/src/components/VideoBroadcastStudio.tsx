import React, { useEffect, useRef, useState } from 'react';
import { Circle, Download, ExternalLink, RefreshCw } from 'lucide-react';
import type { MissionSummary, TelemetryFrame } from '../types/telemetry';

interface VideoBroadcastStudioProps {
  summary: MissionSummary;
  latest: TelemetryFrame | null;
  compact?: boolean;
  fullscreenBroadcast?: boolean;
  onToggleVideoFlags?: (flags: { video_received?: boolean; video_broadcasted?: boolean }) => void;
}

type VideoSourceMode = 'simulated' | 'usb_fpv' | 'network_url';

function fmtClock(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}

export const VideoBroadcastStudio: React.FC<VideoBroadcastStudioProps> = ({
  summary,
  latest,
  compact = false,
  fullscreenBroadcast = false,
  onToggleVideoFlags,
}) => {
  const [sourceMode, setSourceMode] = useState<VideoSourceMode>('simulated');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [streamUrl, setStreamUrl] = useState<string>('http://192.168.4.1:81/stream');
  const [urlActive, setUrlActive] = useState<boolean>(false);
  const [showHud, setShowHud] = useState<boolean>(true);
  const [camError, setCamError] = useState<string | null>(null);
  const [recording, setRecording] = useState<boolean>(false);
  const [recordedBlobUrl, setRecordedBlobUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const imgElRef = useRef<HTMLImageElement | null>(null);
  const logoImgRef = useRef<HTMLImageElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const summaryRef = useRef(summary);
  const latestRef = useRef(latest);
  const showHudRef = useRef(showHud);
  const sourceModeRef = useRef(sourceMode);
  const urlActiveRef = useRef(urlActive);

  summaryRef.current = summary;
  latestRef.current = latest;
  showHudRef.current = showHud;
  sourceModeRef.current = sourceMode;
  urlActiveRef.current = urlActive;

  useEffect(() => {
    const img = new Image();
    img.src = '/team-bihongo-emblem.png';
    img.onload = () => {
      logoImgRef.current = img;
    };
  }, []);

  const refreshDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === 'videoinput');
      setDevices(cams);
      if (cams.length > 0 && !selectedDeviceId) setSelectedDeviceId(cams[0].deviceId);
    } catch {
      // ignore
    }
  };

  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoElRef.current) videoElRef.current.srcObject = null;
  };

  const startUsbCamera = async (devId?: string) => {
    setCamError(null);
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera capture API unavailable in this browser context.');
      return;
    }
    try {
      const constraints: MediaStreamConstraints = {
        video: devId
          ? { deviceId: { exact: devId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      if (videoElRef.current) {
        videoElRef.current.srcObject = stream;
        await videoElRef.current.play();
      }
      await refreshDevices();
      onToggleVideoFlags?.({ video_received: true });
    } catch (err: unknown) {
      setCamError(err instanceof Error ? err.message : 'Unable to open USB FPV / capture device.');
    }
  };

  useEffect(() => {
    if (sourceMode === 'usb_fpv') void startUsbCamera(selectedDeviceId || undefined);
    else stopCamera();
    return () => stopCamera();
  }, [sourceMode, selectedDeviceId]);

  useEffect(() => {
    let rafId = 0;
    const W = 1280;
    const H = 720;

    const renderFrame = (ts: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        if (canvas.width !== W || canvas.height !== H) {
          canvas.width = W;
          canvas.height = H;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const sum = summaryRef.current;
          const lat = latestRef.current;
          const mode = sourceModeRef.current;

          ctx.fillStyle = '#06090e';
          ctx.fillRect(0, 0, W, H);

          if (mode === 'usb_fpv' && videoElRef.current && videoElRef.current.readyState >= 2) {
            ctx.drawImage(videoElRef.current, 0, 0, W, H);
          } else if (
            mode === 'network_url' &&
            urlActiveRef.current &&
            imgElRef.current &&
            imgElRef.current.complete &&
            imgElRef.current.naturalWidth > 0
          ) {
            ctx.drawImage(imgElRef.current, 0, 0, W, H);
          } else if (mode === 'simulated') {
            drawSimulatedOnboardCamera(ctx, W, H, ts / 1000, sum, lat);
          } else {
            ctx.fillStyle = '#090d14';
            ctx.fillRect(0, 0, W, H);
            ctx.fillStyle = '#5f6d82';
            ctx.font = '600 20px "JetBrains Mono", Consolas, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              mode === 'usb_fpv' ? 'AWAITING 5.8 GHZ USB UVC VIDEO INPUT' : 'ENTER HTTP / MJPEG STREAM URL',
              W / 2,
              H / 2,
            );
          }

          if (showHudRef.current) {
            drawWebcastHud(ctx, W, H, sum, lat, logoImgRef.current);
          }
        }
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const toggleRecording = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = canvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_500_000 });
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        setRecordedBlobUrl(URL.createObjectURL(blob));
      };
      rec.start(500);
      recorderRef.current = rec;
      setRecording(true);
      onToggleVideoFlags?.({ video_received: true });
    } catch {
      setCamError('MediaRecorder not supported in this browser.');
    }
  };

  const openCleanBroadcastPopup = () => {
    window.open(
      `${window.location.origin}/?mode=broadcast`,
      'TeamBihongoBroadcastHUD',
      'width=1280,height=720,menubar=no,toolbar=no,location=no,status=no',
    );
  };

  if (fullscreenBroadcast) {
    return (
      <div className="broadcast-fullscreen">
        <video ref={videoElRef} muted playsInline style={{ display: 'none' }} />
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-label">
          <strong>{compact ? 'ONBOARD VIDEO' : 'BONUS VIDEO & BROADCAST STUDIO'}</strong>
          <span className="mono">{(summary.rf_config.video_freq_mhz / 1000).toFixed(1)} GHZ · RQ-15</span>
        </div>

        <div className="panel-actions">
          <button className="btn btn-xs" onClick={() => setShowHud((h) => !h)}>
            HUD {showHud ? 'ON' : 'OFF'}
          </button>
          <button
            className={`btn btn-xs ${recording ? 'btn-danger' : ''}`}
            onClick={toggleRecording}
            title="Record video with telemetry overlay (.webm)"
          >
            <Circle size={8} fill={recording ? '#ef4444' : 'none'} /> {recording ? 'STOP' : 'REC'}
          </button>
          <button
            className="btn btn-xs btn-accent"
            onClick={openCleanBroadcastPopup}
            title="Open borderless 16:9 broadcast output window for OBS Studio / YouTube / Facebook Live"
          >
            <ExternalLink size={10} /> OBS OUT
          </button>
        </div>
      </div>

      <div className="panel-body" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <video ref={videoElRef} muted playsInline style={{ display: 'none' }} />
        {sourceMode === 'network_url' && urlActive && (
          <img ref={imgElRef} src={streamUrl} crossOrigin="anonymous" alt="Stream" style={{ display: 'none' }} />
        )}

        <div
          style={{
            width: '100%',
            aspectRatio: '16 / 9',
            background: '#05070b',
            border: '1px solid var(--border-hairline)',
            overflow: 'hidden',
          }}
        >
          <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="seg-group">
            <button
              className={`seg-btn ${sourceMode === 'simulated' ? 'active' : ''}`}
              onClick={() => setSourceMode('simulated')}
            >
              SIM CAM
            </button>
            <button
              className={`seg-btn ${sourceMode === 'usb_fpv' ? 'active' : ''}`}
              onClick={() => setSourceMode('usb_fpv')}
            >
              USB FPV
            </button>
            <button
              className={`seg-btn ${sourceMode === 'network_url' ? 'active' : ''}`}
              onClick={() => setSourceMode('network_url')}
            >
              HTTP / MJPEG
            </button>
          </div>

          {recordedBlobUrl && (
            <a href={recordedBlobUrl} download="TEAMBIHONGO-MC2027-LIVE-VIDEO.webm" className="btn btn-xs btn-ok">
              <Download size={10} /> SAVE WEBM
            </a>
          )}
        </div>

        {sourceMode === 'usb_fpv' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              className="select"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
            >
              {devices.length === 0 && <option value="">Default UVC Capture Device</option>}
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Video Input ${i + 1}`}
                </option>
              ))}
            </select>
            <button className="btn btn-sm" onClick={() => void refreshDevices()}>
              <RefreshCw size={11} />
            </button>
          </div>
        )}

        {sourceMode === 'network_url' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input mono"
              value={streamUrl}
              onChange={(e) => setStreamUrl(e.target.value)}
              placeholder="http://192.168.4.1:81/stream"
            />
            <button
              className={`btn btn-sm ${urlActive ? 'btn-danger' : 'btn-accent'}`}
              onClick={() => {
                const next = !urlActive;
                setUrlActive(next);
                if (next) onToggleVideoFlags?.({ video_received: true });
              }}
            >
              {urlActive ? 'STOP' : 'CONNECT'}
            </button>
          </div>
        )}

        {camError && (
          <div className="tag tag-crit" style={{ justifyContent: 'flex-start', padding: '5px 8px' }}>
            {camError}
          </div>
        )}

        {!compact && (
          <div className="grid-2">
            <div className="panel">
              <div className="panel-head">
                <div className="panel-label">
                  <strong>BONUS COMPLIANCE</strong>
                  <span className="mono">CM-06 / CM-07 / RQ-15</span>
                </div>
              </div>
              <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={summary.video_received}
                    onChange={(e) => onToggleVideoFlags?.({ video_received: e.target.checked })}
                  />
                  <span>
                    <strong className="mono">CM-06</strong> — Onboard live video received at Ground Station
                  </span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={summary.video_broadcasted}
                    onChange={(e) => onToggleVideoFlags?.({ video_broadcasted: e.target.checked })}
                  />
                  <span>
                    <strong className="mono">CM-07</strong> — Livestream active on Team Bihongo social media
                  </span>
                </label>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ok)', paddingTop: 4, borderTop: '1px solid var(--border-hairline)' }}>
                  BAND ISOLATION: TEL {summary.rf_config.telemetry_freq_mhz.toFixed(1)} MHz · VID {(summary.rf_config.video_freq_mhz / 1000).toFixed(2)} GHz
                </div>
              </div>
            </div>

            <div className="panel">
              <div className="panel-head">
                <div className="panel-label">
                  <strong>OBS STUDIO STREAMING PROCEDURE</strong>
                </div>
              </div>
              <div className="panel-body" style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
                1. Connect your 5.8 GHz USB UVC receiver (separate antenna from telemetry) and select <strong style={{ color: 'var(--ink-primary)' }}>USB FPV</strong>.<br />
                2. Click <strong style={{ color: 'var(--ink-primary)' }}>OBS OUT</strong> to spawn the frameless 16:9 webcast output window.<br />
                3. In OBS Studio, add <span className="mono">Window Capture → TeamBihongoBroadcastHUD</span> and broadcast live to YouTube / Facebook / Instagram.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------- SYNTHETIC ONBOARD CAMERA ----------------
function drawSimulatedOnboardCamera(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  timeS: number,
  summary: MissionSummary,
  latest: TelemetryFrame | null,
) {
  const phase = summary.phase;
  const alt = Math.max(0, latest?.baro_alt_m ?? 0);
  const dist = latest?.dist_to_gs_m ?? 36;
  const hdgErr = latest?.heading_error_deg ?? 0;

  if (phase === 'PRE_LAUNCH' || phase === 'ASCENT' || phase === 'FREE_FALL') {
    const tumble = phase === 'FREE_FALL' ? Math.sin(timeS * 10) * 0.36 : Math.sin(timeS * 1.2) * 0.03;
    const horizonY =
      phase === 'FREE_FALL'
        ? H * 0.2 + (1 - Math.min(1, alt / 45)) * 110
        : H * (0.34 - Math.min(0.18, alt / 260));

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(tumble);
    ctx.translate(-W / 2, -H / 2);

    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, '#0f1c2e');
    sky.addColorStop(1, '#365575');
    ctx.fillStyle = sky;
    ctx.fillRect(-200, -200, W + 400, horizonY + 220);

    const grd = ctx.createLinearGradient(0, horizonY, 0, H + 200);
    grd.addColorStop(0, '#2a332b');
    grd.addColorStop(1, '#141915');
    ctx.fillStyle = grd;
    ctx.fillRect(-200, horizonY, W + 400, H - horizonY + 400);

    const scale = Math.max(0.18, 1.7 / (1 + alt * 0.08));
    ctx.strokeStyle = 'rgba(234, 230, 225, 0.09)';
    ctx.lineWidth = 1;
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + i * 35 * scale, horizonY);
      ctx.lineTo(W / 2 + i * 250 * scale, H + 120);
      ctx.stroke();
    }
    for (let r = 1; r <= 7; r++) {
      const y = horizonY + Math.pow(r / 7, 1.9) * (H - horizonY);
      ctx.beginPath();
      ctx.moveTo(-100, y);
      ctx.lineTo(W + 100, y);
      ctx.stroke();
    }

    const targetSize = Math.max(7, 46 * scale);
    ctx.fillStyle = '#e86b1a';
    ctx.beginPath();
    ctx.arc(W * 0.56, horizonY + (H - horizonY) * 0.46, targetSize * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#eae6e1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(W * 0.56, horizonY + (H - horizonY) * 0.46, targetSize * 0.58, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else if (phase === 'IMPACT') {
    ctx.fillStyle = '#241c16';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#eae6e1';
    ctx.font = '700 32px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`TOUCHDOWN IMPACT · ${summary.peak_impact_g.toFixed(1)} G`, W / 2, H / 2);
  } else {
    const bounce = phase === 'ROVER_NAV' ? Math.sin(timeS * 13) * 4 : 0;
    const horizonY = H * 0.42 + bounce;

    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, '#101d2e');
    sky.addColorStop(1, '#3b5c7c');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, horizonY);

    const terrain = ctx.createLinearGradient(0, horizonY, 0, H);
    terrain.addColorStop(0, '#322d26');
    terrain.addColorStop(1, '#161411');
    ctx.fillStyle = terrain;
    ctx.fillRect(0, horizonY, W, H - horizonY);

    const scroll = phase === 'ROVER_NAV' ? (timeS * 1.3) % 1 : 0;
    ctx.strokeStyle = 'rgba(234, 230, 225, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      const t = (i + scroll) / 8;
      const y = horizonY + t * t * (H - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const prox = Math.max(0.18, Math.min(1.5, 14 / Math.max(2, dist)));
    const targetX = W / 2 + Math.max(-220, Math.min(220, (hdgErr - 8) * 3.2));
    const beaconH = 115 * prox;
    const beaconW = 54 * prox;
    const baseY = horizonY + 18 + prox * 58;

    ctx.strokeStyle = '#eae6e1';
    ctx.lineWidth = 3 * prox;
    ctx.beginPath();
    ctx.moveTo(targetX, baseY);
    ctx.lineTo(targetX, baseY - beaconH);
    ctx.stroke();

    ctx.fillStyle = '#e86b1a';
    ctx.fillRect(targetX, baseY - beaconH, beaconW, beaconH * 0.34);

    // Subtle target tracker box
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1.5;
    const rx = targetX - 34 * prox;
    const ry = baseY - beaconH - 10;
    ctx.strokeRect(rx, ry, 68 * prox, beaconH + 24);
    ctx.fillStyle = '#4ade80';
    ctx.font = '600 13px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`GS ${dist.toFixed(1)}m`, targetX, ry - 8);
  }
}

// ---------------- CLEAN LAUNCH-WEBCAST LOWER-THIRD HUD ----------------
function drawWebcastHud(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  summary: MissionSummary,
  latest: TelemetryFrame | null,
  logoImg: HTMLImageElement | null,
) {
  // Minimal Top-Left Broadcast Bug (Unobtrusive)
  ctx.fillStyle = 'rgba(7, 10, 15, 0.82)';
  ctx.fillRect(20, 18, 304, 50);
  ctx.fillStyle = '#e86b1a';
  ctx.fillRect(20, 18, 3, 50);

  if (logoImg) {
    ctx.drawImage(logoImg, 31, 25, 36, 36);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#eae6e1';
  ctx.font = '700 16px "Inter", "Segoe UI", sans-serif';
  ctx.fillText('TEAM BIHONGO', 76, 41);
  ctx.fillStyle = '#8e9bae';
  ctx.font = '600 10.5px "JetBrains Mono", Consolas, monospace';
  ctx.fillText('RUET · DETERR-A 2027 · UNAM', 76, 58);

  // Minimal Top-Right Phase & Live Tag
  ctx.fillStyle = 'rgba(7, 10, 15, 0.82)';
  ctx.fillRect(W - 252, 18, 232, 36);
  ctx.strokeStyle = '#253042';
  ctx.lineWidth = 1;
  ctx.strokeRect(W - 251.5, 18.5, 231, 35);

  ctx.fillStyle = summary.link_alive ? '#ef4444' : '#5f6d82';
  ctx.beginPath();
  ctx.arc(W - 234, 36, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#eae6e1';
  ctx.font = '700 12px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(summary.link_alive ? 'LIVE' : 'STBY', W - 222, 40);

  ctx.fillStyle = '#e86b1a';
  ctx.textAlign = 'right';
  ctx.fillText(summary.phase.replace('_', ' '), W - 32, 40);

  // Sleek Lower-Third Telemetry Strip (SpaceX Webcast Style)
  const barH = 66;
  const barY = H - barH;
  ctx.fillStyle = 'rgba(7, 10, 15, 0.88)';
  ctx.fillRect(0, barY, W, barH);
  ctx.fillStyle = '#253042';
  ctx.fillRect(0, barY, W, 1);

  const cells = [
    { k: 'MET', v: fmtClock(summary.met_s), c: '#eae6e1' },
    { k: 'ALTITUDE AGL', v: `${(latest?.baro_alt_m ?? 0).toFixed(1)} m`, c: '#eae6e1' },
    { k: 'ACCEL / PEAK', v: `${(latest?.accel_mag_g ?? 1).toFixed(2)} / ${summary.peak_impact_g.toFixed(1)} g`, c: '#e86b1a' },
    { k: 'PRESS / TEMP', v: `${(latest?.pressure_hpa ?? 0).toFixed(1)} hPa · ${(latest?.temperature_c ?? 0).toFixed(1)}°C`, c: '#eae6e1' },
    { k: 'GS RANGE', v: summary.rover.current_dist_to_gs_m !== null ? `${summary.rover.current_dist_to_gs_m.toFixed(1)} m` : '—', c: '#22c55e' },
    { k: 'ROVER 180S', v: fmtClock(summary.rover.rover_remaining_s), c: summary.rover.rover_remaining_s < 30 ? '#ef4444' : '#eae6e1' },
  ];

  const colW = W / cells.length;
  cells.forEach((item, idx) => {
    const x = idx * colW;
    if (idx > 0) {
      ctx.fillStyle = '#1e2736';
      ctx.fillRect(x, barY + 10, 1, barH - 20);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6c7a90';
    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(item.k, x + 16, barY + 23);
    ctx.fillStyle = item.c;
    ctx.font = '700 19px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(item.v, x + 16, barY + 50);
  });
}
