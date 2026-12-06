from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class MissionPhase(str, Enum):
    PRE_LAUNCH = "PRE_LAUNCH"
    ASCENT = "ASCENT"
    FREE_FALL = "FREE_FALL"
    IMPACT = "IMPACT"
    ROVER_NAV = "ROVER_NAV"
    MISSION_COMPLETE = "MISSION_COMPLETE"


class ParserConfig(BaseModel):
    format_mode: Literal["auto", "csv", "json", "kv", "custom_csv"] = "auto"
    accel_unit: Literal["g", "ms2"] = "g"
    pressure_unit: Literal["auto", "hpa", "pa"] = "auto"
    csv_delimiter: str = ","
    # Custom 0-based column indices when format_mode == "custom_csv"
    custom_columns: Dict[str, int] = Field(
        default_factory=lambda: {
            "team_id": 0,
            "mission_time": 1,
            "packet_id": 2,
            "ax": 3,
            "ay": 4,
            "az": 5,
            "lat": 6,
            "lon": 7,
            "gps_alt": 8,
            "sats": 9,
            "pressure": 10,
            "temperature": 11,
            "battery": 12,
            "rssi": 13,
            "snr": 14,
            "state": 15,
        }
    )


class RFConfig(BaseModel):
    # RQ-12: Telemetry communication module with adjustable frequency in case of interference
    telemetry_freq_mhz: float = 433.0
    telemetry_modulation: str = "LoRa"
    bandwidth_khz: float = 125.0
    spreading_factor: int = 7
    coding_rate: str = "4/5"
    sync_word: str = "0x12"
    channel_id: str = "CH-01 (433.000 MHz)"
    antenna_type: str = "433 MHz 5-Element Yagi (Telemetry Dedicated)"
    # RQ-15: Bonus video must use a separate frequency band and antenna from telemetry
    video_freq_mhz: float = 5800.0
    video_channel: str = "5.8 GHz Raceband R1 (5658 MHz)"
    video_antenna_type: str = "5.8 GHz Helical + Omni Diversity (Video Dedicated)"
    locked_for_mission: bool = False
    interference_log: List[Dict[str, Any]] = Field(default_factory=list)


class GroundStationConfig(BaseModel):
    # Default coordinates: Estadio / Ciudad Universitaria, UNAM, Mexico City (Stage 5 Launch Site)
    gs_lat: float = 19.332608
    gs_lon: float = -99.186950
    gs_alt_m: float = 2280.0
    ref_pressure_hpa: Optional[float] = None
    egg_shock_warn_g: float = 25.0
    egg_shock_crit_g: float = 40.0
    rover_arrival_radius_m: float = 1.5
    rover_time_limit_s: float = 180.0  # RQ-14 / CM-03: 180 seconds
    drop_alt_min_m: float = 30.0       # Mission Overview: 30 to 50 meters
    drop_alt_max_m: float = 50.0
    operator_name: str = "GS Operator — Team Bihongo"      # RQ-19
    satellite_handler_name: str = "CanSat Handler — Team Bihongo"  # RQ-18


class TelemetryFrame(BaseModel):
    seq: int
    received_at: float
    met_s: float
    packet_id: int
    team_id: str = "BIHONGO"
    mission_time_str: str = "00:00.0"

    # Mandatory sensors (RQ-12, RQ-13, CM-04)
    ax_g: float
    ay_g: float
    az_g: float
    accel_mag_g: float
    accel_mag_ms2: float

    lat: float
    lon: float
    gps_alt_m: float = 0.0
    gps_sats: int = 0
    gps_fix: bool = True
    gps_hdop: float = 1.2

    pressure_hpa: float
    temperature_c: float

    # Optional diagnostic telemetry
    battery_v: Optional[float] = None
    rssi_dbm: Optional[float] = None
    snr_db: Optional[float] = None
    onboard_state: Optional[str] = None
    rover_heading_deg: Optional[float] = None
    rover_speed_ms: Optional[float] = None

    # Derived real-time flight & rover metrics
    baro_alt_m: float = 0.0
    vert_vel_ms: float = 0.0
    phase: MissionPhase = MissionPhase.PRE_LAUNCH

    dist_to_gs_m: Optional[float] = None
    bearing_to_gs_deg: Optional[float] = None
    rover_track_heading_deg: Optional[float] = None
    heading_error_deg: Optional[float] = None
    rover_dist_traveled_m: float = 0.0
    rover_net_progress_m: float = 0.0
    rover_elapsed_s: float = 0.0
    rover_remaining_s: float = 180.0

    raw_line: str = ""


class MissionEvent(BaseModel):
    id: str
    timestamp: float
    met_s: float
    severity: Literal["info", "success", "warning", "critical"] = "info"
    category: str
    title: str
    detail: str


class RoverMetrics(BaseModel):
    touchdown_lat: Optional[float] = None
    touchdown_lon: Optional[float] = None
    initial_dist_to_gs_m: Optional[float] = None
    current_dist_to_gs_m: Optional[float] = None
    min_dist_to_gs_m: Optional[float] = None
    distance_traveled_m: float = 0.0
    net_progress_m: float = 0.0
    net_progress_pct: float = 0.0
    avg_heading_error_deg: Optional[float] = None
    current_heading_error_deg: Optional[float] = None
    bearing_to_gs_deg: Optional[float] = None
    rover_heading_deg: Optional[float] = None
    operative_continuity_pct: float = 100.0
    active_moving_s: float = 0.0
    rover_elapsed_s: float = 0.0
    rover_remaining_s: float = 180.0
    within_180s_limit: bool = True
    arrived: bool = False
    avg_speed_ms: float = 0.0


class SuccessCriteriaStatus(BaseModel):
    code: str
    label: str
    status: Literal["PENDING", "PASS", "WARN", "FAIL", "OPTIONAL"]
    detail: str


class MissionSummary(BaseModel):
    session_id: Optional[str] = None
    team_name: str = "Team Bihongo"
    institution: str = "RUET CanSat Team"
    contest: str = "CanSat World Contest 2027 — PEU UNAM (DeTerrA Mission)"
    phase: MissionPhase = MissionPhase.PRE_LAUNCH
    started_at: Optional[float] = None
    met_s: float = 0.0

    source_connected: bool = False
    source_type: str = "IDLE"
    source_label: str = "Disconnected"

    # RS-08 Strict Compliance Audit
    rx_only_compliant: bool = True
    tx_bytes_sent: int = 0

    # Telemetry link statistics
    packet_count: int = 0
    malformed_packets: int = 0
    expected_packets: int = 0
    packet_loss_pct: float = 0.0
    telemetry_rate_hz: float = 0.0
    link_alive: bool = False
    seconds_since_last_pkt: Optional[float] = None
    interference_alert: bool = False

    # Flight profile statistics
    ref_pressure_hpa: Optional[float] = None
    max_baro_alt_m: float = 0.0
    release_alt_m: Optional[float] = None
    in_release_window_30_50m: Optional[bool] = None
    free_fall_duration_s: float = 0.0
    max_descent_speed_ms: float = 0.0
    peak_impact_g: float = 0.0
    impact_met_s: Optional[float] = None
    egg_impact_status: Literal["PENDING", "NOMINAL", "CAUTION", "CRITICAL"] = "PENDING"

    # Environmental ranges
    min_temp_c: Optional[float] = None
    max_temp_c: Optional[float] = None
    min_pressure_hpa: Optional[float] = None
    max_pressure_hpa: Optional[float] = None
    avg_rssi_dbm: Optional[float] = None
    min_rssi_dbm: Optional[float] = None
    avg_snr_db: Optional[float] = None

    # Rover evaluation (RQ-14 / CM-03)
    rover: RoverMetrics = Field(default_factory=RoverMetrics)

    # Configurations
    rf_config: RFConfig = Field(default_factory=RFConfig)
    gs_config: GroundStationConfig = Field(default_factory=GroundStationConfig)
    parser_config: ParserConfig = Field(default_factory=ParserConfig)

    # Post-launch inspection & RAM Phase B fields
    egg_post_inspection: Literal["PENDING", "SURVIVED", "CRACKED"] = "PENDING"
    structural_inspection: Literal["PENDING", "INTACT", "DAMAGED"] = "PENDING"
    video_received: bool = False
    video_broadcasted: bool = False
    ram_conclusions: str = ""
    checklist_state: Dict[str, bool] = Field(default_factory=dict)

    # Success criteria CM-01..CM-07
    success_criteria: List[SuccessCriteriaStatus] = Field(default_factory=list)
    events: List[MissionEvent] = Field(default_factory=list)


class ConnectSerialRequest(BaseModel):
    port: str
    baudrate: int = 115200


class ConnectUDPRequest(BaseModel):
    host: str = "0.0.0.0"
    port: int = 5005


class ConnectTCPRequest(BaseModel):
    host: str = "127.0.0.1"
    port: int = 5006


class StartSimulatorRequest(BaseModel):
    scenario: Literal["nominal", "hard_landing", "rough_terrain", "rf_interference"] = "nominal"
    rate_hz: float = 5.0
    speed_multiplier: float = 1.0


class ReplayStartRequest(BaseModel):
    session_id: str
    speed_multiplier: float = 2.0


class PostInspectionRequest(BaseModel):
    egg_post_inspection: Optional[Literal["PENDING", "SURVIVED", "CRACKED"]] = None
    structural_inspection: Optional[Literal["PENDING", "INTACT", "DAMAGED"]] = None
    video_received: Optional[bool] = None
    video_broadcasted: Optional[bool] = None
    ram_conclusions: Optional[str] = None
    checklist_state: Optional[Dict[str, bool]] = None
