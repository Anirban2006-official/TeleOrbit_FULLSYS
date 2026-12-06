import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, LocateFixed, Minus, Plus } from 'lucide-react';
import type { MissionSummary, TelemetryFrame } from '../types/telemetry';

interface TacticalMapProps {
  summary: MissionSummary;
  frames: TelemetryFrame[];
  height?: number;
  onSetGSLocation?: (lat: number, lon: number) => void;
  onCalibrateFromCanSat?: () => void;
}

const EARTH_R = 6371000;

function latLonToLocalMeters(lat: number, lon: number, refLat: number, refLon: number) {
  const north = (((lat - refLat) * Math.PI) / 180) * EARTH_R;
  const east = (((lon - refLon) * Math.PI) / 180) * EARTH_R * Math.cos((refLat * Math.PI) / 180);
  return { east, north };
}

function localMetersToLatLon(east: number, north: number, refLat: number, refLon: number) {
  const lat = refLat + (north / EARTH_R) * (180 / Math.PI);
  const lon = refLon + (east / (EARTH_R * Math.cos((refLat * Math.PI) / 180))) * (180 / Math.PI);
  return { lat, lon };
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  summary,
  frames,
  height = 398,
  onSetGSLocation,
  onCalibrateFromCanSat,
}) => {
  const [mapMode, setMapMode] = useState<'radar' | 'satellite' | 'osm'>('radar');
  const [rangeMeters, setRangeMeters] = useState<number>(55);
  const [pickMode, setPickMode] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const leafletDivRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletLayersRef = useRef<L.LayerGroup | null>(null);
  const [canvasW, setCanvasW] = useState<number>(560);

  const gsLat = summary.gs_config.gs_lat;
  const gsLon = summary.gs_config.gs_lon;
  const validFrames = frames.filter((f) => f.gps_fix);
  const latest = validFrames.length > 0 ? validFrames[validFrames.length - 1] : null;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 50) setCanvasW(Math.floor(entry.contentRect.width));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mapMode]);

  // 100% OFFLINE Precision Range Radar & Cartesian Plot
  useEffect(() => {
    if (mapMode !== 'radar') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvasW * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#06090e';
    ctx.fillRect(0, 0, canvasW, height);

    const cx = canvasW / 2;
    const cy = height / 2;
    const bezelR = Math.min(canvasW, height) * 0.43;
    const pxPerMeter = bezelR / rangeMeters;

    const toScreen = (east: number, north: number) => ({
      x: cx + east * pxPerMeter,
      y: cy - north * pxPerMeter,
    });

    // Cartesian Metric Grid
    const step = rangeMeters <= 30 ? 5 : rangeMeters <= 90 ? 10 : 25;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 1;
    for (let m = -rangeMeters * 2; m <= rangeMeters * 2; m += step) {
      const x = Math.round(toScreen(m, 0).x) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();

      const y = Math.round(toScreen(0, m).y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvasW, y);
      ctx.stroke();
    }

    // Outer 360-deg Azimuth Bezel with 10-deg / 30-deg Ticks
    ctx.strokeStyle = '#1f2938';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, bezelR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
    for (let deg = 0; deg < 360; deg += 10) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const isMajor = deg % 30 === 0;
      const isCardinal = deg % 90 === 0;
      const rIn = bezelR - (isCardinal ? 8 : isMajor ? 5 : 3);
      ctx.strokeStyle = isCardinal ? '#5f6d82' : '#263144';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * rIn, cy + Math.sin(rad) * rIn);
      ctx.lineTo(cx + Math.cos(rad) * bezelR, cy + Math.sin(rad) * bezelR);
      ctx.stroke();

      if (isMajor) {
        const rLbl = bezelR + 11;
        const lbl =
          deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg).padStart(3, '0');
        ctx.fillStyle = isCardinal ? '#eae6e1' : '#4a576c';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, cx + Math.cos(rad) * rLbl, cy + Math.sin(rad) * rLbl);
      }
    }
    ctx.textBaseline = 'alphabetic';

    // Axis Crosshair inside Bezel
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - bezelR);
    ctx.lineTo(cx, cy + bezelR);
    ctx.moveTo(cx - bezelR, cy);
    ctx.lineTo(cx + bezelR, cy);
    ctx.stroke();

    // Concentric Proximity Rings
    const arrivalR = summary.gs_config.rover_arrival_radius_m;
    const rings =
      rangeMeters <= 25
        ? [arrivalR, 5, 10, 20]
        : rangeMeters <= 75
          ? [arrivalR, 10, 25, 50]
          : [arrivalR, 25, 50, 100, 150];

    for (const r of rings) {
      if (r >= rangeMeters) continue;
      const rPx = r * pxPerMeter;
      const isArrival = Math.abs(r - arrivalR) < 0.05;
      ctx.save();
      ctx.strokeStyle = isArrival ? 'rgba(34, 197, 94, 0.65)' : '#1d2636';
      ctx.lineWidth = isArrival ? 1.2 : 1;
      if (!isArrival) ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      if (isArrival) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
        ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = isArrival ? '#4ade80' : '#4c5a70';
      ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${r}m`, cx + 4, cy - rPx - 3);
    }

    // Phase-Colored CanSat & Rover Track
    if (validFrames.length > 1) {
      for (let i = 1; i < validFrames.length; i++) {
        const f0 = validFrames[i - 1];
        const f1 = validFrames[i];
        const m0 = latLonToLocalMeters(f0.lat, f0.lon, gsLat, gsLon);
        const m1 = latLonToLocalMeters(f1.lat, f1.lon, gsLat, gsLon);
        const p0 = toScreen(m0.east, m0.north);
        const p1 = toScreen(m1.east, m1.north);

        let col = '#60a5fa';
        let lw = 1.4;
        if (f1.phase === 'FREE_FALL') {
          col = '#eab308';
          lw = 1.8;
        } else if (f1.phase === 'IMPACT') {
          col = '#ef4444';
          lw = 2.0;
        } else if (f1.phase === 'ROVER_NAV' || f1.phase === 'MISSION_COMPLETE') {
          col = '#e86b1a';
          lw = 2.4;
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Touchdown Marker (Clean Red Cross)
    if (summary.rover.touchdown_lat !== null && summary.rover.touchdown_lon !== null) {
      const td = latLonToLocalMeters(summary.rover.touchdown_lat, summary.rover.touchdown_lon, gsLat, gsLon);
      const ptd = toScreen(td.east, td.north);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ptd.x - 5, ptd.y - 5);
      ctx.lineTo(ptd.x + 5, ptd.y + 5);
      ctx.moveTo(ptd.x + 5, ptd.y - 5);
      ctx.lineTo(ptd.x - 5, ptd.y + 5);
      ctx.stroke();
      ctx.fillStyle = '#f87171';
      ctx.font = '700 9px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('TD', ptd.x + 7, ptd.y + 3);
    }

    // Ground Station Target Reticle (Center)
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - 5, cy - 5, 10, 10);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    ctx.font = '700 9.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('GS', cx + 8, cy + 3);

    // Live Vehicle Position + Vector to GS
    if (latest) {
      const lm = latLonToLocalMeters(latest.lat, latest.lon, gsLat, gsLon);
      const pl = toScreen(lm.east, lm.north);

      // Dashed Bearing Line to GS
      ctx.save();
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(pl.x, pl.y);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.restore();

      const hdg = latest.rover_track_heading_deg ?? latest.rover_heading_deg;
      ctx.save();
      ctx.translate(pl.x, pl.y);
      if (hdg !== null && hdg !== undefined) {
        ctx.rotate((hdg * Math.PI) / 180);
        ctx.fillStyle = '#e86b1a';
        ctx.strokeStyle = '#eae6e1';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(5.5, 6);
        ctx.lineTo(0, 3);
        ctx.lineTo(-5.5, 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#e86b1a';
        ctx.strokeStyle = '#eae6e1';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      // Callout label
      const tag = `SAT ${latest.dist_to_gs_m !== null ? latest.dist_to_gs_m.toFixed(1) + 'm' : ''}`;
      ctx.font = '700 10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = '#eae6e1';
      ctx.textAlign = 'left';
      ctx.fillText(tag, pl.x + 10, pl.y - 6);
    }

    // Bottom-Left Metric Legend Strip
    ctx.font = '600 9.5px "JetBrains Mono", Consolas, monospace';
    const items = [
      { c: '#60a5fa', t: 'ASC' },
      { c: '#eab308', t: 'FALL' },
      { c: '#e86b1a', t: 'ROVER' },
      { c: '#22c55e', t: 'GS' },
    ];
    let lx = 10;
    const ly = height - 10;
    for (const it of items) {
      ctx.fillStyle = it.c;
      ctx.fillRect(lx, ly - 6, 8, 2.5);
      ctx.fillStyle = '#7c8a9e';
      ctx.textAlign = 'left';
      ctx.fillText(it.t, lx + 11, ly - 2);
      lx += 48;
    }

    // Bottom-Right Range Scale
    ctx.fillStyle = '#5f6d82';
    ctx.textAlign = 'right';
    ctx.fillText(`RNG ${rangeMeters}m · GRID ${step}m`, canvasW - 10, height - 10);
  }, [
    mapMode,
    canvasW,
    height,
    rangeMeters,
    validFrames,
    latest,
    gsLat,
    gsLon,
    summary.rover.touchdown_lat,
    summary.rover.touchdown_lon,
    summary.gs_config.rover_arrival_radius_m,
  ]);

  // Online Leaflet Map Lifecycle
  useEffect(() => {
    if (mapMode === 'radar') {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        leafletLayersRef.current = null;
      }
      return;
    }
    const container = leafletDivRef.current;
    if (!container) return;

    if (!leafletMapRef.current) {
      const m = L.map(container, { center: [gsLat, gsLon], zoom: 18, zoomControl: true });
      leafletMapRef.current = m;
      leafletLayersRef.current = L.layerGroup().addTo(m);
    }

    const map = leafletMapRef.current;
    map.eachLayer((layer) => {
      if (layer instanceof L.TileLayer) map.removeLayer(layer);
    });

    const tileUrl =
      mapMode === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    L.tileLayer(tileUrl, { maxZoom: 21 }).addTo(map);

    const onClick = (e: L.LeafletMouseEvent) => {
      if (pickMode && onSetGSLocation) {
        onSetGSLocation(e.latlng.lat, e.latlng.lng);
        setPickMode(false);
      }
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [mapMode, pickMode]);

  useEffect(() => {
    if (mapMode === 'radar' || !leafletLayersRef.current) return;
    const grp = leafletLayersRef.current;
    grp.clearLayers();

    L.circle([gsLat, gsLon], {
      radius: summary.gs_config.rover_arrival_radius_m,
      color: '#22c55e',
      fillColor: '#22c55e',
      fillOpacity: 0.16,
      weight: 1.5,
    }).addTo(grp);
    L.circle([gsLat, gsLon], {
      radius: 25,
      color: '#e86b1a',
      dashArray: '4 4',
      fill: false,
      weight: 1,
    }).addTo(grp);
    L.circleMarker([gsLat, gsLon], {
      radius: 5,
      color: '#eae6e1',
      fillColor: '#22c55e',
      fillOpacity: 1,
      weight: 1.5,
    })
      .bindTooltip('Ground Station Marker', { direction: 'top' })
      .addTo(grp);

    const flightPts: [number, number][] = [];
    const roverPts: [number, number][] = [];
    for (const f of validFrames) {
      if (f.phase === 'ROVER_NAV' || f.phase === 'MISSION_COMPLETE') roverPts.push([f.lat, f.lon]);
      else flightPts.push([f.lat, f.lon]);
    }
    if (flightPts.length > 1) L.polyline(flightPts, { color: '#60a5fa', weight: 2 }).addTo(grp);
    if (roverPts.length > 1) L.polyline(roverPts, { color: '#e86b1a', weight: 3 }).addTo(grp);

    if (summary.rover.touchdown_lat !== null && summary.rover.touchdown_lon !== null) {
      L.circleMarker([summary.rover.touchdown_lat, summary.rover.touchdown_lon], {
        radius: 4.5,
        color: '#ef4444',
        fillColor: '#ef4444',
        fillOpacity: 0.9,
      })
        .bindTooltip('Touchdown')
        .addTo(grp);
    }

    if (latest) {
      L.polyline(
        [
          [latest.lat, latest.lon],
          [gsLat, gsLon],
        ],
        { color: '#22c55e', weight: 1.3, dashArray: '4 4' },
      ).addTo(grp);
      L.circleMarker([latest.lat, latest.lon], {
        radius: 6,
        color: '#eae6e1',
        fillColor: '#e86b1a',
        fillOpacity: 1,
        weight: 1.5,
      })
        .bindTooltip(`BIHONGO (${latest.dist_to_gs_m?.toFixed(1) ?? '—'} m)`)
        .addTo(grp);
    }
  }, [
    mapMode,
    validFrames,
    latest,
    gsLat,
    gsLon,
    summary.rover.touchdown_lat,
    summary.rover.touchdown_lon,
    summary.gs_config.rover_arrival_radius_m,
  ]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  const handleRadarClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!pickMode || !onSetGSLocation) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = canvasW / 2;
    const cy = height / 2;
    const pxPerMeter = (Math.min(canvasW, height) * 0.43) / rangeMeters;
    const east = (e.clientX - rect.left - cx) / pxPerMeter;
    const north = -(e.clientY - rect.top - cy) / pxPerMeter;
    const ll = localMetersToLatLon(east, north, gsLat, gsLon);
    onSetGSLocation(ll.lat, ll.lon);
    setPickMode(false);
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-label">
          <strong>TACTICAL PLOT</strong>
          <span className="mono">{mapMode === 'radar' ? 'OFFLINE RADAR' : mapMode.toUpperCase()}</span>
        </div>

        <div className="panel-actions">
          <div className="seg-group">
            <button
              className={`seg-btn ${mapMode === 'radar' ? 'active' : ''}`}
              onClick={() => setMapMode('radar')}
            >
              RADAR
            </button>
            <button
              className={`seg-btn ${mapMode === 'satellite' ? 'active' : ''}`}
              onClick={() => setMapMode('satellite')}
            >
              SAT
            </button>
            <button
              className={`seg-btn ${mapMode === 'osm' ? 'active' : ''}`}
              onClick={() => setMapMode('osm')}
            >
              OSM
            </button>
          </div>

          {mapMode === 'radar' && (
            <>
              <button
                className="btn btn-xs"
                onClick={() => setRangeMeters((r) => Math.max(15, Math.round(r * 0.7)))}
                title="Decrease radar range"
              >
                <Plus size={11} />
              </button>
              <button
                className="btn btn-xs"
                onClick={() => setRangeMeters((r) => Math.min(250, Math.round(r * 1.4)))}
                title="Increase radar range"
              >
                <Minus size={11} />
              </button>
            </>
          )}

          {onSetGSLocation && (
            <button
              className={`btn btn-xs ${pickMode ? 'btn-ok' : ''}`}
              onClick={() => setPickMode((p) => !p)}
              title="Click plot to reposition Ground Station target marker"
            >
              <Crosshair size={11} /> {pickMode ? 'CLICK MAP' : 'SET GS'}
            </button>
          )}
          {onCalibrateFromCanSat && (
            <button
              className="btn btn-xs"
              onClick={onCalibrateFromCanSat}
              title="Average recent CanSat GPS fixes to set Ground Station marker"
            >
              <LocateFixed size={11} /> AVG GPS
            </button>
          )}
        </div>
      </div>

      <div ref={wrapRef} style={{ position: 'relative', width: '100%', height }}>
        {mapMode === 'radar' ? (
          <canvas
            ref={canvasRef}
            onClick={handleRadarClick}
            style={{ width: '100%', height, display: 'block', cursor: pickMode ? 'crosshair' : 'default' }}
          />
        ) : (
          <div ref={leafletDivRef} style={{ width: '100%', height }} />
        )}

        {/* Corner Coordinate Overlay */}
        <div
          className="mono"
          style={{
            position: 'absolute',
            top: 8,
            left: 8,
            zIndex: 500,
            background: 'rgba(6, 9, 14, 0.84)',
            border: '1px solid var(--border-hairline)',
            padding: '4px 7px',
            fontSize: 10,
            lineHeight: 1.45,
          }}
        >
          <div style={{ color: 'var(--ok)' }}>
            GS &nbsp;{gsLat.toFixed(6)}, {gsLon.toFixed(6)}
          </div>
          <div style={{ color: 'var(--ink-primary)' }}>
            SAT {latest ? `${latest.lat.toFixed(6)}, ${latest.lon.toFixed(6)}` : 'NO FIX'}
          </div>
        </div>
      </div>
    </div>
  );
};
