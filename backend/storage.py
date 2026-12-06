from __future__ import annotations

import csv
import datetime as dt
import io
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from models import MissionSummary, TelemetryFrame

CSV_HEADERS = [
    "seq",
    "received_at",
    "met_s",
    "packet_id",
    "team_id",
    "mission_time_str",
    "phase",
    "ax_g",
    "ay_g",
    "az_g",
    "accel_mag_g",
    "accel_mag_ms2",
    "lat",
    "lon",
    "gps_alt_m",
    "gps_sats",
    "gps_fix",
    "gps_hdop",
    "pressure_hpa",
    "baro_alt_m",
    "vert_vel_ms",
    "temperature_c",
    "battery_v",
    "rssi_dbm",
    "snr_db",
    "onboard_state",
    "dist_to_gs_m",
    "bearing_to_gs_deg",
    "rover_track_heading_deg",
    "heading_error_deg",
    "rover_dist_traveled_m",
    "rover_net_progress_m",
    "rover_elapsed_s",
    "rover_remaining_s",
]


class SessionStorage:
    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir
        self.sessions_dir = base_dir / "sessions"
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        self._active_session_id: Optional[str] = None
        self._csv_file: Optional[io.TextIOWrapper] = None
        self._csv_writer: Optional[csv.writer] = None
        self._jsonl_file: Optional[io.TextIOWrapper] = None

    def create_session(self, tag: str = "mission") -> str:
        self.close_active()
        ts = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_tag = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in tag)[:28]
        session_id = f"BIHONGO_{ts}_{safe_tag}"
        sdir = self.sessions_dir / session_id
        sdir.mkdir(parents=True, exist_ok=True)

        csv_path = sdir / "telemetry.csv"
        jsonl_path = sdir / "telemetry.jsonl"

        self._csv_file = open(csv_path, "w", newline="", encoding="utf-8")
        self._csv_writer = csv.writer(self._csv_file)
        self._csv_writer.writerow(CSV_HEADERS)
        self._csv_file.flush()

        self._jsonl_file = open(jsonl_path, "w", encoding="utf-8")
        self._active_session_id = session_id
        return session_id

    def append_frame(self, frame: TelemetryFrame) -> None:
        if not self._active_session_id or self._csv_writer is None or self._csv_file is None or self._jsonl_file is None:
            return
        row = [getattr(frame, col) for col in CSV_HEADERS]
        self._csv_writer.writerow(row)
        self._csv_file.flush()

        self._jsonl_file.write(frame.model_dump_json() + "\n")
        self._jsonl_file.flush()

    def save_metadata(self, summary: MissionSummary, session_id: Optional[str] = None) -> None:
        sid = session_id or self._active_session_id or summary.session_id
        if not sid:
            return
        sdir = self.sessions_dir / sid
        sdir.mkdir(parents=True, exist_ok=True)
        meta_path = sdir / "metadata.json"
        meta_path.write_text(summary.model_dump_json(indent=2), encoding="utf-8")

    def close_active(self) -> None:
        for handle in (self._csv_file, self._jsonl_file):
            if handle is not None:
                try:
                    handle.flush()
                    handle.close()
                except Exception:
                    pass
        self._csv_file = None
        self._csv_writer = None
        self._jsonl_file = None
        self._active_session_id = None

    def list_sessions(self) -> List[Dict[str, Any]]:
        results: List[Dict[str, Any]] = []
        if not self.sessions_dir.exists():
            return results
        for sdir in sorted(self.sessions_dir.iterdir(), reverse=True):
            if not sdir.is_dir():
                continue
            meta_path = sdir / "metadata.json"
            csv_path = sdir / "telemetry.csv"
            jsonl_path = sdir / "telemetry.jsonl"
            item: Dict[str, Any] = {
                "session_id": sdir.name,
                "has_csv": csv_path.exists(),
                "has_jsonl": jsonl_path.exists(),
                "size_kb": round(
                    sum(p.stat().st_size for p in sdir.glob("*") if p.is_file()) / 1024.0, 1
                ),
                "created_at": sdir.stat().st_mtime,
            }
            if meta_path.exists():
                try:
                    meta = json.loads(meta_path.read_text(encoding="utf-8"))
                    item.update(
                        {
                            "source_type": meta.get("source_type"),
                            "source_label": meta.get("source_label"),
                            "phase": meta.get("phase"),
                            "packet_count": meta.get("packet_count", 0),
                            "max_baro_alt_m": meta.get("max_baro_alt_m", 0.0),
                            "peak_impact_g": meta.get("peak_impact_g", 0.0),
                            "rover_final_dist_m": (meta.get("rover") or {}).get("current_dist_to_gs_m"),
                            "rover_elapsed_s": (meta.get("rover") or {}).get("rover_elapsed_s", 0.0),
                            "egg_post_inspection": meta.get("egg_post_inspection", "PENDING"),
                        }
                    )
                except Exception:
                    pass
            results.append(item)
        return results

    def load_session_frames(self, session_id: str) -> List[Dict[str, Any]]:
        sdir = self.sessions_dir / session_id
        jsonl_path = sdir / "telemetry.jsonl"
        frames: List[Dict[str, Any]] = []
        if jsonl_path.exists():
            with open(jsonl_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        frames.append(json.loads(line))
                    except json.JSONDecodeError:
                        pass
            return frames

        csv_path = sdir / "telemetry.csv"
        if csv_path.exists():
            with open(csv_path, "r", encoding="utf-8") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    frames.append(dict(row))
        return frames

    def load_session_metadata(self, session_id: str) -> Optional[Dict[str, Any]]:
        meta_path = self.sessions_dir / session_id / "metadata.json"
        if meta_path.exists():
            try:
                return json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                return None
        return None

    def get_csv_path(self, session_id: str) -> Optional[Path]:
        p = self.sessions_dir / session_id / "telemetry.csv"
        return p if p.exists() else None

    def import_raw_csv(self, filename: str, raw_text: str) -> str:
        """Save an uploaded raw telemetry CSV/text log as a replayable session."""
        ts = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        stem = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in Path(filename).stem)[:24]
        session_id = f"IMPORT_{ts}_{stem}"
        sdir = self.sessions_dir / session_id
        sdir.mkdir(parents=True, exist_ok=True)
        (sdir / "raw_import.txt").write_text(raw_text, encoding="utf-8")
        return session_id

    def get_raw_import_lines(self, session_id: str) -> Optional[List[str]]:
        p = self.sessions_dir / session_id / "raw_import.txt"
        if p.exists():
            return [ln.strip() for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()]
        return None


def build_ram_phase_b_markdown(summary: MissionSummary) -> str:
    """
    Generate the RAM Phase B (Post-launch) quantitative report draft aligned with
    Section 8.6.1.2 of the 2027 CanSat World Course-Contest Mission Guide:
    TEAMBIHONGO-MC2027-RAM-II.pdf
    """
    now_str = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    rover = summary.rover
    rf = summary.rf_config
    gs = summary.gs_config

    criteria_rows = "\n".join(
        f"| **{c.code}** | {c.label} | **{c.status}** | {c.detail} |"
        for c in summary.success_criteria
    )
    event_rows = "\n".join(
        f"| T+{e.met_s:06.2f} s | `{e.category}` | **{e.title}** | {e.detail} |"
        for e in summary.events[-40:]
    )

    return f"""# TEAMBIHONGO-MC2027-RAM-II — Results and Mission Analysis Report (Phase B)

**Team:** {summary.team_name} ({summary.institution})  
**Contest:** {summary.contest}  
**Session ID:** `{summary.session_id or 'ACTIVE'}`  
**Generated:** {now_str}  
**Ground Station Operator (RQ-19):** {gs.operator_name}  
**Satellite Handler (RQ-18):** {gs.satellite_handler_name}  

---

## IV. Analysis of the Information Obtained from the CanSat

### 4.1 Telemetry Link & RS-08 Compliance Summary
- **Receive-Only Compliance (RS-08 / RQ-16):** `{'VERIFIED PASSIVE RX-ONLY' if summary.rx_only_compliant else 'CHECK'}` (`{summary.tx_bytes_sent}` outbound TX bytes)
- **Telemetry RF Configuration (RQ-12):** `{rf.telemetry_freq_mhz:.3f} MHz` | Modulation: `{rf.telemetry_modulation}` | BW: `{rf.bandwidth_khz} kHz` | SF: `{rf.spreading_factor}` | CR: `{rf.coding_rate}` | Antenna: `{rf.antenna_type}`
- **Bonus Video RF Separation (RQ-15):** `{rf.video_freq_mhz:.1f} MHz` ({rf.video_channel}) | Antenna: `{rf.video_antenna_type}`
- **Total Valid Telemetry Packets Logged:** `{summary.packet_count}` (Expected: `{summary.expected_packets}`, Packet Loss: `{summary.packet_loss_pct:.1f}%`, Malformed: `{summary.malformed_packets}`)
- **Average Reception Rate:** `{summary.telemetry_rate_hz:.2f} Hz`
- **RF Link Quality:** Mean RSSI `{summary.avg_rssi_dbm if summary.avg_rssi_dbm is not None else 'N/A'} dBm` (Min: `{summary.min_rssi_dbm if summary.min_rssi_dbm is not None else 'N/A'} dBm`), Mean SNR `{summary.avg_snr_db if summary.avg_snr_db is not None else 'N/A'} dB`

### 4.2 Atmospheric, Altitude & Free-Fall Dynamics (RQ-10, RQ-11, RQ-13)
- **Launch Pad Reference Pressure (QNH):** `{summary.ref_pressure_hpa if summary.ref_pressure_hpa is not None else 'N/A'} hPa`
- **Pressure Range Recorded:** `{summary.min_pressure_hpa if summary.min_pressure_hpa is not None else 'N/A'} – {summary.max_pressure_hpa if summary.max_pressure_hpa is not None else 'N/A'} hPa`
- **Temperature Range Recorded:** `{summary.min_temp_c if summary.min_temp_c is not None else 'N/A'} – {summary.max_temp_c if summary.max_temp_c is not None else 'N/A'} °C`
- **Maximum Altitude Reached (AGL):** `{summary.max_baro_alt_m:.2f} m`
- **Detected Free-Fall Release Altitude:** `{summary.release_alt_m if summary.release_alt_m is not None else 'N/A'} m` (Required 30–50 m window: `{('IN SPEC' if summary.in_release_window_30_50m else 'OUT OF SPEC') if summary.in_release_window_30_50m is not None else 'PENDING'}`)
- **Unbraked Free-Fall Duration:** `{summary.free_fall_duration_s:.2f} s`
- **Peak Vertical Descent Speed:** `{summary.max_descent_speed_ms:.2f} m/s`
- **Peak Touchdown Impact Acceleration:** `{summary.peak_impact_g:.2f} G` (`{summary.peak_impact_g * 9.80665:.1f} m/s²`) — Telemetry Shock Assessment: `{summary.egg_impact_status}`

---

## V. Performance During the Mission

### 5.1 Autonomous DeTerrA Rover Performance (RQ-14 & CM-03)
- **Ground Station Target Coordinates:** `{gs.gs_lat:.6f}, {gs.gs_lon:.6f}` (Elev: `{gs.gs_alt_m:.1f} m`)
- **Touchdown Coordinates:** `{rover.touchdown_lat if rover.touchdown_lat is not None else 'N/A'}, {rover.touchdown_lon if rover.touchdown_lon is not None else 'N/A'}`
- **Initial Touchdown Distance to GS:** `{rover.initial_dist_to_gs_m if rover.initial_dist_to_gs_m is not None else 'N/A'} m`
- **Total Distance Traveled:** `{rover.distance_traveled_m:.2f} m`
- **Net Progress Toward Ground Station:** `{rover.net_progress_m:.2f} m` (`{rover.net_progress_pct:.1f}%` of initial offset)
- **Final Proximity to Ground Station Marker:** `{rover.current_dist_to_gs_m if rover.current_dist_to_gs_m is not None else 'N/A'} m` (Closest approach: `{rover.min_dist_to_gs_m if rover.min_dist_to_gs_m is not None else 'N/A'} m`)
- **General Direction / Heading Alignment Error:** Mean `Δθ = {rover.avg_heading_error_deg if rover.avg_heading_error_deg is not None else 'N/A'}°`
- **Operative Continuity of Mobile System:** `{rover.operative_continuity_pct:.1f}%` (Mean Ground Speed: `{rover.avg_speed_ms:.2f} m/s`)
- **Displacement Time vs. 180 s Limit:** `{rover.rover_elapsed_s:.1f} s / {gs.rover_time_limit_s:.0f} s` (`{'WITHIN LIMIT' if rover.within_180s_limit else 'TIME LIMIT REACHED'}`)

### 5.2 Success Criteria Verification Matrix (Section 7 — CM-01 to CM-07)
| Code | Criterion | Status | Evidence / Telemetry Detail |
|---|---|---|---|
{criteria_rows}

### 5.3 Post-Landing Physical Inspection
- **Crewmember (Chicken Egg) Survival (CM-01):** `{summary.egg_post_inspection}`
- **DeTerrA Structural Integrity (CM-02):** `{summary.structural_inspection}`

### 5.4 Mission Event Timeline
| MET | Category | Event | Details |
|---|---|---|---|
{event_rows}

---

## VI. Conclusions

{summary.ram_conclusions.strip() if summary.ram_conclusions.strip() else '_Enter Team Bihongo post-launch engineering conclusions, lessons learned, egg protection performance analysis, and autonomous rover terrain behavior prior to exporting TEAMBIHONGO-MC2027-RAM-II.pdf._'}
"""
