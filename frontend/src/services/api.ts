import type {
  GroundStationConfig,
  MissionPhase,
  MissionSummary,
  ParserConfig,
  RFConfig,
  SavedSessionInfo,
  SerialPortInfo,
  TelemetryFrame,
} from '../types/telemetry';

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const gcsApi = {
  getSummary: () => apiFetch<MissionSummary>('/api/summary'),
  getFrames: (limit = 1500) => apiFetch<{ frames: TelemetryFrame[] }>(`/api/frames?limit=${limit}`),
  getAllFrames: () => apiFetch<{ frames: TelemetryFrame[] }>('/api/frames/all'),
  getPorts: () => apiFetch<{ ports: SerialPortInfo[] }>('/api/ports'),
  getSessions: () => apiFetch<{ sessions: SavedSessionInfo[] }>('/api/sessions'),

  connectSerial: (port: string, baudrate: number) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/connect/serial', {
      method: 'POST',
      body: JSON.stringify({ port, baudrate }),
    }),

  connectUDP: (host: string, port: number) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/connect/udp', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    }),

  connectTCP: (host: string, port: number) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/connect/tcp', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    }),

  startSimulator: (
    scenario: 'nominal' | 'hard_landing' | 'rough_terrain' | 'rf_interference',
    rate_hz = 5,
    speed_multiplier = 1.5,
  ) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/simulator/start', {
      method: 'POST',
      body: JSON.stringify({ scenario, rate_hz, speed_multiplier }),
    }),

  disconnect: () => apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/disconnect', { method: 'POST' }),
  resetMission: () => apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/mission/reset', { method: 'POST' }),

  updateGSConfig: (cfg: GroundStationConfig) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/config/gs', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  calibrateGSFromCanSat: () =>
    apiFetch<{ ok: boolean; lat: number; lon: number; summary: MissionSummary }>(
      '/api/config/gs/calibrate-from-cansat',
      { method: 'POST' },
    ),

  tareBarometer: () =>
    apiFetch<{ ok: boolean; ref_pressure_hpa: number; summary: MissionSummary }>('/api/config/tare-baro', {
      method: 'POST',
    }),

  updateRFConfig: (cfg: RFConfig) =>
    apiFetch<{ ok: boolean; message: string; summary: MissionSummary }>('/api/config/rf', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  updateParserConfig: (cfg: ParserConfig) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/config/parser', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  overridePhase: (phase: MissionPhase) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>(`/api/mission/phase/${phase}`, {
      method: 'POST',
    }),

  updateInspection: (payload: {
    egg_post_inspection?: 'PENDING' | 'SURVIVED' | 'CRACKED';
    structural_inspection?: 'PENDING' | 'INTACT' | 'DAMAGED';
    video_received?: boolean;
    video_broadcasted?: boolean;
    ram_conclusions?: string;
    checklist_state?: Record<string, boolean>;
  }) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/mission/inspection', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  injectTestLine: (line: string) =>
    apiFetch<{ ok: boolean; parsed: TelemetryFrame | null; summary: MissionSummary }>('/api/telemetry/inject', {
      method: 'POST',
      body: JSON.stringify({ line }),
    }),

  startReplay: (session_id: string, speed_multiplier = 2.0) =>
    apiFetch<{ ok: boolean; summary: MissionSummary }>('/api/replay/start', {
      method: 'POST',
      body: JSON.stringify({ session_id, speed_multiplier }),
    }),

  controlReplay: (payload: { paused?: boolean; speed_multiplier?: number }) =>
    apiFetch<{ ok: boolean; source_label: string }>('/api/replay/control', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importSessionFile: async (file: File): Promise<{ ok: boolean; session_id: string }> => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/sessions/import', { method: 'POST', body: fd });
    if (!res.ok) throw new Error(`Import failed (HTTP ${res.status})`);
    return res.json();
  },
};

export interface TelemetryWSHandlers {
  onBootstrap: (summary: MissionSummary, frames: TelemetryFrame[]) => void;
  onFrame: (frame: TelemetryFrame, summary: MissionSummary) => void;
  onSummary: (summary: MissionSummary) => void;
  onReset: (summary: MissionSummary) => void;
  onConnectionChange: (wsConnected: boolean) => void;
}

export function createTelemetrySocket(handlers: TelemetryWSHandlers): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;
  let pingTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/telemetry`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      handlers.onConnectionChange(true);
      pingTimer = window.setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send('ping');
        }
      }, 15000);
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'bootstrap') {
          handlers.onBootstrap(msg.summary, msg.frames || []);
        } else if (msg.type === 'frame') {
          handlers.onFrame(msg.frame, msg.summary);
        } else if (msg.type === 'summary') {
          handlers.onSummary(msg.summary);
        } else if (msg.type === 'reset') {
          handlers.onReset(msg.summary);
        }
      } catch {
        // ignore malformed ws message
      }
    };

    ws.onclose = () => {
      handlers.onConnectionChange(false);
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (!closed) {
        retryTimer = window.setTimeout(connect, 1800);
      }
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) clearTimeout(retryTimer);
    if (pingTimer !== null) clearInterval(pingTimer);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}
