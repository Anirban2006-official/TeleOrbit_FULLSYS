from __future__ import annotations

import csv
import datetime as dt
import io
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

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

# Human-readable Excel headings. The short field key is kept in brackets so
# operators can connect a spreadsheet column to the telemetry model/parser.
EXCEL_COLUMNS = [
    ('seq', 'Ground Station Sequence Number (seq)'),
    ('received_at', 'Ground Station Packet Reception Time (received_at)'),
    ('met_s', 'Mission Elapsed Time Since Launch in Seconds (met_s)'),
    ('packet_id', 'CanSat Telemetry Packet Identifier (packet_id)'),
    ('team_id', 'CanSat Team Identifier (team_id)'),
    ('mission_time_str', 'CanSat Onboard Mission Time String (mission_time_str)'),
    ('phase', 'Ground Station Mission Phase (phase)'),
    ('ax_g', 'Acceleration Along X-Axis in g (ax_g)'),
    ('ay_g', 'Acceleration Along Y-Axis in g (ay_g)'),
    ('az_g', 'Acceleration Along Z-Axis in g (az_g)'),
    ('accel_mag_g', 'Acceleration Magnitude in g (accel_mag_g)'),
    ('accel_mag_ms2', 'Acceleration Magnitude in Metres per Second Squared (accel_mag_ms2)'),
    ('lat', 'GPS Latitude in Decimal Degrees (lat)'),
    ('lon', 'GPS Longitude in Decimal Degrees (lon)'),
    ('gps_alt_m', 'GPS Altitude in Metres (gps_alt_m)'),
    ('gps_sats', 'Number of GPS Satellites Used (gps_sats)'),
    ('gps_fix', 'GPS Position Fix Available (gps_fix)'),
    ('gps_hdop', 'GPS Horizontal Dilution of Precision (gps_hdop)'),
    ('pressure_hpa', 'Atmospheric Pressure in Hectopascals (pressure_hpa)'),
    ('baro_alt_m', 'Barometric Altitude in Metres (baro_alt_m)'),
    ('vert_vel_ms', 'Vertical Velocity in Metres per Second (vert_vel_ms)'),
    ('temperature_c', 'Onboard Temperature in Degrees Celsius (temperature_c)'),
    ('battery_v', 'Onboard Battery Voltage in Volts (battery_v)'),
    ('rssi_dbm', 'Received Signal Strength in dBm (rssi_dbm)'),
    ('snr_db', 'Signal-to-Noise Ratio in dB (snr_db)'),
    ('onboard_state', 'CanSat Onboard Flight or Rover State (onboard_state)'),
    ('dist_to_gs_m', 'Distance from CanSat or Rover to Ground Station in Metres (dist_to_gs_m)'),
    ('bearing_to_gs_deg', 'Bearing from CanSat or Rover to Ground Station in Degrees (bearing_to_gs_deg)'),
    ('rover_track_heading_deg', 'Rover Track Heading in Degrees (rover_track_heading_deg)'),
    ('heading_error_deg', 'Rover Heading Error in Degrees (heading_error_deg)'),
    ('rover_dist_traveled_m', 'Total Rover Distance Travelled in Metres (rover_dist_traveled_m)'),
    ('rover_net_progress_m', 'Rover Net Progress toward Ground Station in Metres (rover_net_progress_m)'),
    ('rover_elapsed_s', 'Rover Mission Elapsed Time in Seconds (rover_elapsed_s)'),
    ('rover_remaining_s', 'Rover Remaining Mission Time in Seconds (rover_remaining_s)'),
]


def _workbook_value(value: Any) -> Any:
    """Convert model/dict values to Excel-compatible scalar values."""
    if value is None:
        return None
    if hasattr(value, "value"):
        value = value.value
    if isinstance(value, (str, int, float, bool, dt.datetime, dt.date)):
        return value
    return str(value)


def _apply_v11_sheet_dimensions(worksheet) -> None:
    """Apply the original V11 HTML export's exact row/column sizing rules.

    V11 sets a 34-point header, 24-point data rows, and each column to
    max(11, longest displayed cell text) + 4 character units.  There is no
    arbitrary maximum width: long descriptive field names remain readable.
    """
    worksheet.sheet_format.defaultRowHeight = 24
    if worksheet.max_row:
        worksheet.row_dimensions[1].height = 34
        for row_index in range(2, worksheet.max_row + 1):
            worksheet.row_dimensions[row_index].height = 24

    for col_index in range(1, worksheet.max_column + 1):
        lengths = []
        for row_index in range(1, worksheet.max_row + 1):
            value = worksheet.cell(row=row_index, column=col_index).value
            text = "" if value is None else str(value)
            lengths.append(len(text))
        longest = max(lengths, default=0)
        worksheet.column_dimensions[get_column_letter(col_index)].width = max(11, longest) + 4


def build_telemetry_xlsx(
    frames: List[Dict[str, Any]],
    metadata: Optional[Dict[str, Any]],
    session_id: str,
) -> bytes:
    """Build the formatted two-sheet Excel workbook used by the original V11.

    Unlike CSV, the workbook retains readable full column labels, an Info
    sheet, frozen headings, and the same fitted row/column dimensions as V11.
    """
    meta = metadata or {}
    workbook = Workbook()
    telemetry = workbook.active
    telemetry.title = "Telemetry"
    info = workbook.create_sheet("Info")

    header_fill = PatternFill("solid", fgColor="DDE6F0")
    header_font = Font(name="Calibri", size=11, bold=True, color="1B2330")
    body_font = Font(name="Calibri", size=10, color="202630")
    header_alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    body_alignment = Alignment(horizontal="center", vertical="center")

    # Put the recording profile and exact session timing above the telemetry
    # table so a copied workbook remains self-describing.
    def _time_text(value: Any) -> str:
        if value in (None, ""):
            return ""
        try:
            return dt.datetime.fromtimestamp(float(value)).astimezone().isoformat(timespec="seconds")
        except (TypeError, ValueError, OSError):
            return str(value)

    started = meta.get("started_at")
    first_packet_raw = frames[0].get("received_at", "") if frames else ""
    last_packet_raw = frames[-1].get("received_at", "") if frames else ""
    first_packet = _time_text(first_packet_raw) if first_packet_raw != "" else ""
    last_packet = _time_text(last_packet_raw) if last_packet_raw != "" else ""
    exported_at = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    profile = meta.get("profile_name") or meta.get("profile") or meta.get("team_name") or "BIHONGO"
    # Give the session block generous merged value cells.  This avoids the
    # clipped metadata seen when the profile was squeezed into four narrow columns.
    telemetry.merge_cells("A1:J1")
    telemetry["A1"] = "BIHONGO · TELEMETRY SESSION RECORD"
    telemetry["A1"].font = Font(name="Calibri", size=14, bold=True, color="1B2330")
    telemetry["A1"].fill = header_fill
    telemetry["A1"].alignment = Alignment(horizontal="left", vertical="center")
    parser_profile = meta.get("parser_config") or {}
    if isinstance(parser_profile, dict):
        profile = meta.get("profile_name") or parser_profile.get("format_mode") or "Default parser"
    else:
        profile = meta.get("profile_name") or "Default parser"
    profile_rows = [
        ("Session ID", session_id, "Profile", profile),
        ("Team", meta.get("team_name", "Team Bihongo"), "Source", meta.get("source_label", meta.get("source_type", ""))),
        ("Recording started", _time_text(started) or first_packet, "First packet received", first_packet),
        ("Last packet received", last_packet, "Saved / exported at", exported_at),
        ("Mission elapsed time (s)", meta.get("met_s", ""), "Packets saved", meta.get("packet_count", len(frames))),
        ("Flight phase", meta.get("phase", ""), "Telemetry rate (Hz)", meta.get("telemetry_rate_hz", "")),
    ]
    for row_idx, (left_label, left_value, right_label, right_value) in enumerate(profile_rows, start=2):
        telemetry.merge_cells(start_row=row_idx, start_column=1, end_row=row_idx, end_column=2)
        telemetry.merge_cells(start_row=row_idx, start_column=3, end_row=row_idx, end_column=5)
        telemetry.merge_cells(start_row=row_idx, start_column=6, end_row=row_idx, end_column=7)
        telemetry.merge_cells(start_row=row_idx, start_column=8, end_row=row_idx, end_column=10)
        for col_idx, value in ((1, left_label), (3, left_value), (6, right_label), (8, right_value)):
            cell = telemetry.cell(row=row_idx, column=col_idx, value=_workbook_value(value))
            cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
            cell.font = Font(name="Calibri", size=10, bold=(col_idx in (1, 6)), color="344054" if col_idx in (1, 6) else "202630")
        for col_idx in (1, 6):
            telemetry.cell(row=row_idx, column=col_idx).fill = PatternFill("solid", fgColor="EEF2F7")
    telemetry.row_dimensions[1].height = 30
    for row_idx in range(2, 8):
        telemetry.row_dimensions[row_idx].height = 30
    telemetry.row_dimensions[8].height = 9
    header_row = 9
    telemetry.append([])
    telemetry.append([label for _, label in EXCEL_COLUMNS])
    for frame in frames:
        row_values = []
        for key, _ in EXCEL_COLUMNS:
            value = frame.get(key)
            if key == "received_at" and isinstance(value, (int, float)):
                try:
                    value = dt.datetime.fromtimestamp(float(value)).replace(tzinfo=None)
                except (ValueError, OSError, OverflowError):
                    pass
            row_values.append(_workbook_value(value))
        telemetry.append(row_values)

    # Do not freeze the profile block.  A9 would freeze rows 1–8 as well, which
    # is why the old profile stayed on screen while scrolling.  No frozen rows
    # lets the whole profile scroll naturally with the telemetry table.
    telemetry.freeze_panes = None
    telemetry.auto_filter.ref = f"A{header_row}:{get_column_letter(len(EXCEL_COLUMNS))}{telemetry.max_row}"
    for cell in telemetry[header_row]:
        cell.fill = header_fill
        cell.font = Font(name="Calibri", size=9, bold=True, color="1B2330")
        cell.alignment = Alignment(horizontal="center", vertical="center", text_rotation=90, wrap_text=True)
    for row in telemetry.iter_rows(min_row=header_row + 1):
        for cell in row:
            cell.font = body_font
            cell.alignment = body_alignment

    # Sensible numeric presentation without changing the stored values.
    number_formats = {
        "met_s": "0.00",
        "ax_g": "0.000", "ay_g": "0.000", "az_g": "0.000",
        "accel_mag_g": "0.000", "accel_mag_ms2": "0.00",
        "lat": "0.000000", "lon": "0.000000", "gps_hdop": "0.00",
        "pressure_hpa": "0.00", "baro_alt_m": "0.00", "vert_vel_ms": "0.00",
        "temperature_c": "0.00", "battery_v": "0.00", "rssi_dbm": "0.0",
        "snr_db": "0.0", "dist_to_gs_m": "0.00", "bearing_to_gs_deg": "0.0",
        "rover_track_heading_deg": "0.0", "heading_error_deg": "0.0",
        "rover_dist_traveled_m": "0.00", "rover_net_progress_m": "0.00",
        "rover_elapsed_s": "0.0", "rover_remaining_s": "0.0",
    }
    for col_index, (key, _) in enumerate(EXCEL_COLUMNS, start=1):
        fmt = "yyyy-mm-dd hh:mm:ss.000" if key == "received_at" else number_formats.get(key)
        if fmt:
            for row_index in range(header_row + 1, telemetry.max_row + 1):
                telemetry.cell(row=row_index, column=col_index).number_format = fmt

    # Compact column widths; multi-line headers grow vertically instead of
    # forcing exceptionally wide columns. Data cells remain centered.
    telemetry.sheet_format.defaultRowHeight = 22
    telemetry.row_dimensions[header_row].height = 380
    for row_index in range(header_row + 1, telemetry.max_row + 1):
        telemetry.row_dimensions[row_index].height = 22
    for col_index, (key, _) in enumerate(EXCEL_COLUMNS, start=1):
        # Rotated full headings fit into narrow, consistent columns. Give the
        # received-at column a little more room for its timestamp values.
        telemetry.column_dimensions[get_column_letter(col_index)].width = 22 if key == "received_at" else 15

    # Match the original V11's Info worksheet while using backend session data.
    info_rows = [
        ("Session ID", session_id),
        ("Team Name", meta.get("team_name", "Team Bihongo")),
        ("Institution", meta.get("institution", "RUET CanSat Team")),
        ("Mission", "DeTerrA 2027"),
        ("Source Type", meta.get("source_type", "")),
        ("Source Label", meta.get("source_label", "")),
        ("Flight Phase", meta.get("phase", "")),
        ("Packets Saved", meta.get("packet_count", len(frames))),
        ("Malformed Packets", meta.get("malformed_packets", "")),
        ("Packet Loss (%)", meta.get("packet_loss_pct", "")),
        ("Telemetry Rate (Hz)", meta.get("telemetry_rate_hz", "")),
        ("Maximum Barometric Altitude (m)", meta.get("max_baro_alt_m", "")),
        ("Peak Impact Acceleration (g)", meta.get("peak_impact_g", "")),
        ("Egg Post-Inspection", meta.get("egg_post_inspection", "")),
        ("Structural Inspection", meta.get("structural_inspection", "")),
        ("RX-Only Compliance", meta.get("rx_only_compliant", "")),
        ("First Packet Reception", dt.datetime.fromtimestamp(float(frames[0].get("received_at"))).astimezone().isoformat(timespec="seconds") if frames and frames[0].get("received_at") is not None else ""),
        ("Last Packet Reception", dt.datetime.fromtimestamp(float(frames[-1].get("received_at"))).astimezone().isoformat(timespec="seconds") if frames and frames[-1].get("received_at") is not None else ""),
        ("Exported At", dt.datetime.now().astimezone().isoformat(timespec="seconds")),
    ]
    gs_config = meta.get("gs_config") or {}
    if isinstance(gs_config, dict):
        info_rows.extend(
            (f"Ground Station · {key}", value)
            for key, value in gs_config.items()
            if isinstance(value, (str, int, float, bool)) or value is None
        )
    parser_config = meta.get("parser_config") or {}
    if isinstance(parser_config, dict):
        info_rows.extend(
            (f"Telemetry Profile · {key}", value)
            for key, value in parser_config.items()
            if isinstance(value, (str, int, float, bool)) or value is None
        )
    rf_config = meta.get("rf_config") or {}
    if isinstance(rf_config, dict):
        info_rows.extend(
            (f"RF Configuration · {key}", value)
            for key, value in rf_config.items()
            if isinstance(value, (str, int, float, bool)) or value is None
        )

    info.append(["Item", "Value"])
    for key, value in info_rows:
        info.append([key, _workbook_value(value)])
    info.freeze_panes = "A2"
    for cell in info[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_alignment
    for row in info.iter_rows(min_row=2):
        for cell in row:
            cell.font = body_font
            cell.alignment = body_alignment
    _apply_v11_sheet_dimensions(info)

    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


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
            video_path = sdir / "video.webm"
            xlsx_path = sdir / "telemetry.xlsx"
            item: Dict[str, Any] = {
                "session_id": sdir.name,
                "has_csv": csv_path.exists(),
                "has_jsonl": jsonl_path.exists(),
                "has_xlsx": xlsx_path.exists() and xlsx_path.stat().st_size > 0,
                "has_video": video_path.exists() and video_path.stat().st_size > 0,
                "video_size_kb": round(video_path.stat().st_size / 1024.0, 1) if video_path.exists() else 0.0,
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
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return []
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
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return None
        meta_path = sdir / "metadata.json"
        if meta_path.exists():
            try:
                return json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                return None
        return None

    def get_csv_path(self, session_id: str) -> Optional[Path]:
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return None
        p = sdir / "telemetry.csv"
        return p if p.exists() else None

    def get_session_dir(self, session_id: str) -> Optional[Path]:
        return self._safe_session_dir(session_id)

    def build_session_xlsx(
        self,
        session_id: str,
        metadata_override: Optional[Dict[str, Any]] = None,
    ) -> bytes:
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            raise FileNotFoundError("Session folder not found.")
        frames = self.load_session_frames(session_id)
        metadata = metadata_override or self.load_session_metadata(session_id) or {}
        return build_telemetry_xlsx(frames, metadata, session_id)

    def write_session_xlsx(
        self,
        session_id: str,
        metadata_override: Optional[Dict[str, Any]] = None,
    ) -> Optional[Path]:
        """Create/update telemetry.xlsx inside the session folder."""
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return None
        workbook = self.build_session_xlsx(session_id, metadata_override)
        path = sdir / "telemetry.xlsx"
        temporary_path = sdir / "telemetry.xlsx.tmp"
        temporary_path.write_bytes(workbook)
        temporary_path.replace(path)
        return path

    def build_raw_log_text(self, session_id: str) -> str:
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            raise FileNotFoundError("Session folder not found.")

        imported = sdir / "raw_import.txt"
        if imported.exists():
            return imported.read_text(encoding="utf-8", errors="replace")

        lines = ["received_at\tground_station_phase\traw_telemetry_packet"]
        for frame in self.load_session_frames(session_id):
            raw_line = str(frame.get("raw_line") or "").replace("\r", " ").replace("\n", " ")
            received_at = str(frame.get("received_at") or "")
            phase = str(frame.get("phase") or "")
            lines.append(f"{received_at}\t{phase}\t{raw_line}")
        return "\n".join(lines) + "\n"

    def _safe_session_dir(self, session_id: str) -> Optional[Path]:
        # Session IDs are generated by this application; still reject path traversal.
        if not session_id or Path(session_id).name != session_id or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in session_id):
            return None
        path = self.sessions_dir / session_id
        return path if path.is_dir() else None

    def start_video_recording(self, session_id: str) -> Optional[Path]:
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return None
        video_path = sdir / "video.webm"
        # One auto-recorded video per telemetry session.
        with open(video_path, "wb") as video_file:
            video_file.flush()
        return video_path

    def append_video_chunk(self, session_id: str, chunk: bytes) -> bool:
        sdir = self._safe_session_dir(session_id)
        if sdir is None or not chunk:
            return False
        video_path = sdir / "video.webm"
        if not video_path.exists():
            return False
        # Open/close for each chunk so received data is committed immediately.
        with open(video_path, "ab") as video_file:
            video_file.write(chunk)
            video_file.flush()
        return True

    def get_video_path(self, session_id: str) -> Optional[Path]:
        sdir = self._safe_session_dir(session_id)
        if sdir is None:
            return None
        p = sdir / "video.webm"
        return p if p.exists() and p.stat().st_size > 0 else None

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
