from __future__ import annotations

import json
import math
import re
from typing import Any, Dict, Optional

from models import ParserConfig

G_STANDARD = 9.80665

# Flexible key alias maps for JSON and Key=Value packets
KEY_ALIASES: Dict[str, list[str]] = {
    "team_id": ["team_id", "team", "id", "callsign"],
    "mission_time": ["mission_time", "time", "met", "ts", "timestamp"],
    "packet_id": ["packet_id", "pkt", "packet", "cnt", "count", "seq"],
    "ax": ["ax", "ax_g", "accel_x", "acc_x", "gx"],
    "ay": ["ay", "ay_g", "accel_y", "acc_y", "gy"],
    "az": ["az", "az_g", "accel_z", "acc_z", "gz"],
    "lat": ["lat", "latitude", "gps_lat"],
    "lon": ["lon", "lng", "longitude", "gps_lon", "gps_lng"],
    "gps_alt": ["gps_alt", "gps_alt_m", "alt_gps", "altitude_gps", "alt"],
    "sats": ["sats", "gps_sats", "satellites", "num_sats"],
    "hdop": ["hdop", "gps_hdop"],
    "pressure": ["pressure", "pressure_hpa", "press", "press_hpa", "baro", "p"],
    "temperature": ["temperature", "temperature_c", "temp", "temp_c", "t"],
    "battery": ["battery", "battery_v", "batt", "vbat", "voltage", "v"],
    "rssi": ["rssi", "rssi_dbm"],
    "snr": ["snr", "snr_db"],
    "state": ["state", "onboard_state", "phase", "mode", "status"],
    "heading": ["heading", "rover_heading", "rover_heading_deg", "yaw", "mag_heading"],
    "speed": ["speed", "rover_speed", "rover_speed_ms", "vel"],
}

KV_PATTERN = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\s*[:=]\s*([^\s,;]+)")


def _safe_float(val: Any, default: Optional[float] = None) -> Optional[float]:
    if val is None or val == "":
        return default
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return default
        return f
    except (ValueError, TypeError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    f = _safe_float(val)
    if f is None:
        return default
    return int(round(f))


def _lookup_dict(d: Dict[str, Any], field: str) -> Any:
    lower_map = {str(k).lower(): v for k, v in d.items()}
    for alias in KEY_ALIASES.get(field, [field]):
        if alias in lower_map:
            return lower_map[alias]
    return None


def _normalize_packet(raw: Dict[str, Any], cfg: ParserConfig, raw_line: str) -> Optional[Dict[str, Any]]:
    ax = _safe_float(raw.get("ax"))
    ay = _safe_float(raw.get("ay"))
    az = _safe_float(raw.get("az"))
    pressure = _safe_float(raw.get("pressure"))
    temperature = _safe_float(raw.get("temperature"))

    # Require at least core physical telemetry to consider packet valid
    if ax is None or ay is None or az is None or pressure is None or temperature is None:
        return None

    # Convert acceleration from m/s^2 to g if configured
    if cfg.accel_unit == "ms2":
        ax /= G_STANDARD
        ay /= G_STANDARD
        az /= G_STANDARD

    # Convert pressure Pa -> hPa automatically when pressure_unit == "auto" or "pa"
    if cfg.pressure_unit == "pa" or (cfg.pressure_unit == "auto" and pressure > 2000.0):
        pressure = pressure / 100.0

    # Basic physical sanity bounds (filter extreme RF corruption)
    if not (100.0 <= pressure <= 1300.0):
        return None
    if not (-60.0 <= temperature <= 120.0):
        return None

    lat = _safe_float(raw.get("lat"), 0.0) or 0.0
    lon = _safe_float(raw.get("lon"), 0.0) or 0.0
    gps_alt = _safe_float(raw.get("gps_alt"), 0.0) or 0.0
    sats = _safe_int(raw.get("sats"), 0)
    hdop = _safe_float(raw.get("hdop"), 1.2) or 1.2
    gps_fix = (abs(lat) > 0.001 or abs(lon) > 0.001) and (-90.0 <= lat <= 90.0) and (-180.0 <= lon <= 180.0)

    packet_id = _safe_int(raw.get("packet_id"), -1)
    team_id = str(raw.get("team_id") or "BIHONGO").strip()
    mission_time_str = str(raw.get("mission_time") or "").strip()

    accel_mag_g = math.sqrt(ax * ax + ay * ay + az * az)

    return {
        "team_id": team_id,
        "mission_time_str": mission_time_str,
        "packet_id": packet_id,
        "ax_g": round(ax, 4),
        "ay_g": round(ay, 4),
        "az_g": round(az, 4),
        "accel_mag_g": round(accel_mag_g, 4),
        "accel_mag_ms2": round(accel_mag_g * G_STANDARD, 3),
        "lat": round(lat, 7),
        "lon": round(lon, 7),
        "gps_alt_m": round(gps_alt, 2),
        "gps_sats": sats,
        "gps_fix": gps_fix,
        "gps_hdop": round(hdop, 2),
        "pressure_hpa": round(pressure, 3),
        "temperature_c": round(temperature, 2),
        "battery_v": _safe_float(raw.get("battery")),
        "rssi_dbm": _safe_float(raw.get("rssi")),
        "snr_db": _safe_float(raw.get("snr")),
        "onboard_state": str(raw.get("state")).strip().upper() if raw.get("state") not in (None, "") else None,
        "rover_heading_deg": _safe_float(raw.get("heading")),
        "rover_speed_ms": _safe_float(raw.get("speed")),
        "raw_line": raw_line,
    }


def _strip_radio_prefix(line: str) -> str:
    cleaned = line.replace("\x00", "").strip()
    # Strip common receiver prefixes like "RX:", "[LORA]", "DATA>"
    for prefix in ("RX:", "DATA:", "TEL:", "[LORA]", "[RX]", ">>"):
        if cleaned.upper().startswith(prefix):
            cleaned = cleaned[len(prefix):].strip()
    return cleaned


def parse_telemetry_line(line: str, cfg: Optional[ParserConfig] = None) -> Optional[Dict[str, Any]]:
    """Parse a single telemetry line from Serial / UDP / TCP / Simulator / Replay."""
    if not line:
        return None
    cfg = cfg or ParserConfig()
    cleaned = _strip_radio_prefix(line)
    if not cleaned or cleaned.startswith("#") or cleaned.lower().startswith("team_id,"):
        return None

    mode = cfg.format_mode

    # 1. JSON format
    if mode in ("auto", "json") and cleaned.startswith("{") and cleaned.endswith("}"):
        try:
            obj = json.loads(cleaned)
            if isinstance(obj, dict):
                extracted = {field: _lookup_dict(obj, field) for field in KEY_ALIASES}
                parsed = _normalize_packet(extracted, cfg, cleaned)
                if parsed:
                    return parsed
        except json.JSONDecodeError:
            if mode == "json":
                return None

    # 2. Custom CSV mapping
    if mode == "custom_csv":
        parts = [p.strip() for p in cleaned.split(cfg.csv_delimiter)]
        extracted: Dict[str, Any] = {}
        for field, idx in cfg.custom_columns.items():
            if isinstance(idx, int) and 0 <= idx < len(parts):
                extracted[field] = parts[idx]
        return _normalize_packet(extracted, cfg, cleaned)

    # 3. Key=Value format
    if mode in ("auto", "kv") and ("=" in cleaned or ":" in cleaned) and not cleaned.startswith("{"):
        matches = KV_PATTERN.findall(cleaned)
        if len(matches) >= 5:
            kv_dict = {k: v for k, v in matches}
            extracted = {field: _lookup_dict(kv_dict, field) for field in KEY_ALIASES}
            parsed = _normalize_packet(extracted, cfg, cleaned)
            if parsed:
                return parsed
        if mode == "kv":
            return None

    # 4. Standard CSV formats
    if mode in ("auto", "csv"):
        # Support optional '|' delimiter between onboard fields (0..12) and state/nav fields
        # so direct USB bench testing works even without a LoRa RX injecting RSSI/SNR.
        csv_line = cleaned.replace("|", ",,,") if "|" in cleaned else cleaned
        parts = [p.strip() for p in csv_line.split(cfg.csv_delimiter)]
        # Full Team Bihongo CSV (12+ fields):
        # TEAM_ID, TIME, PKT, AX, AY, AZ, LAT, LON, GPS_ALT, SATS, PRESS, TEMP [, BATT, RSSI, SNR, STATE, HDOP, HEADING]
        if len(parts) >= 12 and _safe_float(parts[0]) is None:
            extracted = {
                "team_id": parts[0],
                "mission_time": parts[1],
                "packet_id": parts[2],
                "ax": parts[3],
                "ay": parts[4],
                "az": parts[5],
                "lat": parts[6],
                "lon": parts[7],
                "gps_alt": parts[8],
                "sats": parts[9],
                "pressure": parts[10],
                "temperature": parts[11],
                "battery": parts[12] if len(parts) > 12 else None,
                "rssi": parts[13] if len(parts) > 13 else None,
                "snr": parts[14] if len(parts) > 14 else None,
                "state": parts[15] if len(parts) > 15 else None,
                "hdop": parts[16] if len(parts) > 16 else None,
                "heading": parts[17] if len(parts) > 17 else None,
                "speed": parts[18] if len(parts) > 18 else None,
            }
            parsed = _normalize_packet(extracted, cfg, cleaned)
            if parsed:
                return parsed

        # Compact numeric CSV (10+ fields without TEAM_ID prefix):
        # PKT, AX, AY, AZ, LAT, LON, GPS_ALT, SATS, PRESS, TEMP [, BATT, RSSI, SNR, STATE]
        if len(parts) >= 10 and _safe_float(parts[0]) is not None:
            extracted = {
                "team_id": "BIHONGO",
                "mission_time": "",
                "packet_id": parts[0],
                "ax": parts[1],
                "ay": parts[2],
                "az": parts[3],
                "lat": parts[4],
                "lon": parts[5],
                "gps_alt": parts[6],
                "sats": parts[7],
                "pressure": parts[8],
                "temperature": parts[9],
                "battery": parts[10] if len(parts) > 10 else None,
                "rssi": parts[11] if len(parts) > 11 else None,
                "snr": parts[12] if len(parts) > 12 else None,
                "state": parts[13] if len(parts) > 13 else None,
            }
            parsed = _normalize_packet(extracted, cfg, cleaned)
            if parsed:
                return parsed

    return None
