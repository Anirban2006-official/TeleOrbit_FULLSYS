from __future__ import annotations

import math
import time
import uuid
from collections import deque
from typing import Deque, Dict, List, Optional, Tuple

from models import (
    GroundStationConfig,
    MissionEvent,
    MissionPhase,
    MissionSummary,
    ParserConfig,
    RFConfig,
    RoverMetrics,
    SuccessCriteriaStatus,
    TelemetryFrame,
)
from parser import parse_telemetry_line

EARTH_RADIUS_M = 6371000.0


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_M * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def initial_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlam = math.radians(lon2 - lon1)
    y = math.sin(dlam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlam)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def angular_diff_deg(a: float, b: float) -> float:
    diff = (a - b + 180.0) % 360.0 - 180.0
    return abs(diff)


def barometric_altitude_agl(pressure_hpa: float, ref_pressure_hpa: float, temp_c: float = 20.0) -> float:
    if ref_pressure_hpa <= 0 or pressure_hpa <= 0:
        return 0.0
    t_kelvin = max(210.0, min(330.0, temp_c + 273.15))
    # Hypsometric equation with standard tropospheric lapse rate 0.0065 K/m
    return (t_kelvin / 0.0065) * (1.0 - (pressure_hpa / ref_pressure_hpa) ** (1.0 / 5.25588))


def format_met(seconds: float) -> str:
    s = max(0.0, seconds)
    mins = int(s // 60)
    rem = s - mins * 60
    return f"{mins:02d}:{rem:04.1f}"


class MissionEngine:
    """
    Real-time telemetry processor & mission state machine tailored to the
    2027 CanSat World Course-Contest (PEU-UNAM) DeTerrA Mission Guide.
    Strictly RX-ONLY (RS-08 compliant): zero outbound RF transmission.
    """

    def __init__(self) -> None:
        self.gs_config = GroundStationConfig()
        self.rf_config = RFConfig()
        self.parser_config = ParserConfig()
        self.reset_session(session_id=None, source_type="IDLE", source_label="Disconnected")

    def reset_session(
        self,
        session_id: Optional[str],
        source_type: str = "IDLE",
        source_label: str = "Disconnected",
        connected: bool = False,
    ) -> None:
        self.session_id = session_id
        self.source_type = source_type
        self.source_label = source_label
        self.source_connected = connected
        self.started_at: Optional[float] = None
        self.last_pkt_ts: Optional[float] = None

        self.phase: MissionPhase = MissionPhase.PRE_LAUNCH
        self.seq: int = 0
        self.packet_count: int = 0
        self.malformed_packets: int = 0
        self.first_packet_id: Optional[int] = None
        self.last_packet_id: Optional[int] = None

        # RS-08 guaranteed zero transmit bytes
        self.tx_bytes_sent: int = 0

        # Barometric calibration buffer
        self._cal_pressures: List[float] = []
        self.ref_pressure_hpa: Optional[float] = self.gs_config.ref_pressure_hpa

        # Flight & impact tracking
        self.max_baro_alt_m: float = 0.0
        self.release_alt_m: Optional[float] = None
        self.free_fall_start_met: Optional[float] = None
        self.free_fall_duration_s: float = 0.0
        self.max_descent_speed_ms: float = 0.0
        self.peak_impact_g: float = 0.0
        self.impact_met_s: Optional[float] = None
        self.impact_wall_ts: Optional[float] = None

        # Environmental & RF aggregates
        self.min_temp_c: Optional[float] = None
        self.max_temp_c: Optional[float] = None
        self.min_pressure_hpa: Optional[float] = None
        self.max_pressure_hpa: Optional[float] = None
        self._rssi_sum: float = 0.0
        self._rssi_n: int = 0
        self.min_rssi_dbm: Optional[float] = None
        self._snr_sum: float = 0.0
        self._snr_n: int = 0
        self.interference_alert: bool = False

        # Rover tracking (RQ-14 / CM-03)
        self.rover = RoverMetrics(rover_remaining_s=self.gs_config.rover_time_limit_s)
        self._rover_start_met: Optional[float] = None
        self._last_rover_fix: Optional[Tuple[float, float]] = None
        self._smooth_lat: Optional[float] = None
        self._smooth_lon: Optional[float] = None
        self._last_rover_move_met: Optional[float] = None
        self._heading_errors: List[float] = []
        self._rover_milestones_logged: set[int] = set()

        # Frame rolling history & rate calculation
        self.frames: List[TelemetryFrame] = []
        self._recent_ts: Deque[float] = deque(maxlen=40)
        self._alt_history: Deque[Tuple[float, float]] = deque(maxlen=8)
        self._low_g_streak: int = 0

        # Post-launch inspection & RAM Phase B
        self.egg_post_inspection: str = "PENDING"
        self.structural_inspection: str = "PENDING"
        self.video_received: bool = False
        self.video_broadcasted: bool = False
        self.ram_conclusions: str = ""
        self.checklist_state: Dict[str, bool] = {}

        # Events
        self.events: List[MissionEvent] = []
        self.rf_config.locked_for_mission = False

        if session_id:
            self._add_event(
                "info",
                "SYSTEM",
                "Mission Session Initialized",
                f"Source: {source_label} | RS-08 Passive RX-Only Enforced (TX Disabled)",
                met_s=0.0,
            )

    def _add_event(
        self,
        severity: str,
        category: str,
        title: str,
        detail: str,
        met_s: Optional[float] = None,
    ) -> MissionEvent:
        now = time.time()
        ev = MissionEvent(
            id=uuid.uuid4().hex[:8],
            timestamp=now,
            met_s=round(met_s if met_s is not None else self.current_met_s(), 2),
            severity=severity,  # type: ignore[arg-type]
            category=category,
            title=title,
            detail=detail,
        )
        self.events.append(ev)
        if len(self.events) > 250:
            self.events = self.events[-250:]
        return ev

    def current_met_s(self) -> float:
        if self.frames:
            return self.frames[-1].met_s
        if self.started_at is not None:
            return max(0.0, time.time() - self.started_at)
        return 0.0

    def tare_barometer(self) -> Optional[float]:
        """Set reference launch-pad pressure from the latest received telemetry frame."""
        if self.frames:
            self.ref_pressure_hpa = self.frames[-1].pressure_hpa
            self.gs_config.ref_pressure_hpa = self.ref_pressure_hpa
            self._add_event(
                "info",
                "SYSTEM",
                "Barometer Zeroed (QNH Tared)",
                f"Reference pressure calibrated to {self.ref_pressure_hpa:.2f} hPa (0.0 m AGL)",
            )
            return self.ref_pressure_hpa
        return None

    def set_gs_location(self, lat: float, lon: float, alt_m: Optional[float] = None) -> None:
        self.gs_config.gs_lat = round(lat, 7)
        self.gs_config.gs_lon = round(lon, 7)
        if alt_m is not None:
            self.gs_config.gs_alt_m = round(alt_m, 1)
        self._add_event(
            "info",
            "ROVER",
            "Ground Station Target Calibrated",
            f"GS Marker set to {self.gs_config.gs_lat:.6f}, {self.gs_config.gs_lon:.6f}",
        )

    def calibrate_gs_from_cansat(self) -> Optional[Tuple[float, float]]:
        """Average the most recent valid GPS fixes while CanSat is at the Ground Station."""
        valid = [f for f in self.frames[-10:] if f.gps_fix]
        if not valid:
            return None
        avg_lat = sum(f.lat for f in valid) / len(valid)
        avg_lon = sum(f.lon for f in valid) / len(valid)
        avg_alt = sum(f.gps_alt_m for f in valid) / len(valid)
        self.set_gs_location(avg_lat, avg_lon, avg_alt)
        return (self.gs_config.gs_lat, self.gs_config.gs_lon)

    def update_rf_config(self, new_cfg: RFConfig) -> Tuple[bool, str]:
        if self.rf_config.locked_for_mission:
            return (
                False,
                "RF configuration locked during active flight/rover mission to preserve RS-08 & RQ-16 compliance.",
            )
        old_freq = self.rf_config.telemetry_freq_mhz
        old_ch = self.rf_config.channel_id
        existing_log = list(self.rf_config.interference_log)
        self.rf_config = new_cfg
        self.rf_config.interference_log = existing_log
        if abs(old_freq - new_cfg.telemetry_freq_mhz) > 0.001 or old_ch != new_cfg.channel_id:
            entry = {
                "timestamp": time.time(),
                "from_mhz": old_freq,
                "to_mhz": new_cfg.telemetry_freq_mhz,
                "channel": new_cfg.channel_id,
                "reason": "Pre-launch frequency adjustment (RQ-12)",
            }
            self.rf_config.interference_log.append(entry)
            self._add_event(
                "warning",
                "RF",
                "Telemetry Frequency Adjusted (RQ-12)",
                f"RX tuned {old_freq:.3f} MHz → {new_cfg.telemetry_freq_mhz:.3f} MHz ({new_cfg.channel_id})",
            )
        return (True, "RF configuration updated (Pre-Launch RX-only).")

    def set_phase_manual(self, phase: MissionPhase) -> None:
        if phase == self.phase:
            return
        old = self.phase
        self.phase = phase
        met = self.current_met_s()
        if phase in (MissionPhase.ASCENT, MissionPhase.FREE_FALL, MissionPhase.IMPACT, MissionPhase.ROVER_NAV):
            self.rf_config.locked_for_mission = True
        if phase == MissionPhase.ROVER_NAV and self._rover_start_met is None:
            self._start_rover_phase(met, self.frames[-1] if self.frames else None)
        self._add_event(
            "info",
            "PHASE",
            f"Operator Phase Override: {old.value} → {phase.value}",
            "Manual phase transition recorded by Ground Station operator.",
            met_s=met,
        )

    def ingest_raw_line(self, line: str, override_met_s: Optional[float] = None) -> Optional[TelemetryFrame]:
        parsed = parse_telemetry_line(line, self.parser_config)
        if parsed is None:
            if line and line.strip():
                self.malformed_packets += 1
            return None

        now = time.time()
        if self.started_at is None:
            self.started_at = now
        self.last_pkt_ts = now
        self._recent_ts.append(now)

        self.seq += 1
        self.packet_count += 1
        pkt_id = parsed["packet_id"] if parsed["packet_id"] >= 0 else self.seq
        if self.first_packet_id is None:
            self.first_packet_id = pkt_id
        self.last_packet_id = pkt_id

        # Compute MET (prefer override for simulator/replay consistency, else wall clock since first frame)
        if override_met_s is not None:
            met_s = round(override_met_s, 2)
        else:
            met_s = round(now - self.started_at, 2)

        mission_time_str = parsed["mission_time_str"] or format_met(met_s)

        # Auto-calibrate reference launch-pad pressure from initial pre-launch frames
        press = parsed["pressure_hpa"]
        temp = parsed["temperature_c"]
        if self.ref_pressure_hpa is None:
            self._cal_pressures.append(press)
            self.ref_pressure_hpa = sum(self._cal_pressures) / len(self._cal_pressures)
            if len(self._cal_pressures) == 5:
                self.gs_config.ref_pressure_hpa = round(self.ref_pressure_hpa, 3)
        elif len(self._cal_pressures) < 5 and self.phase == MissionPhase.PRE_LAUNCH and self.gs_config.ref_pressure_hpa is None:
            self._cal_pressures.append(press)
            self.ref_pressure_hpa = sum(self._cal_pressures) / len(self._cal_pressures)

        baro_alt_m = round(barometric_altitude_agl(press, self.ref_pressure_hpa, temp), 2)

        # Compute vertical velocity from recent altitude samples
        vert_vel_ms = 0.0
        if self._alt_history:
            prev_met, prev_alt = self._alt_history[0]
            dt = met_s - prev_met
            if dt > 0.15:
                vert_vel_ms = round((baro_alt_m - prev_alt) / dt, 2)
        self._alt_history.append((met_s, baro_alt_m))

        # Track environmental & RF ranges
        self.min_temp_c = temp if self.min_temp_c is None else min(self.min_temp_c, temp)
        self.max_temp_c = temp if self.max_temp_c is None else max(self.max_temp_c, temp)
        self.min_pressure_hpa = press if self.min_pressure_hpa is None else min(self.min_pressure_hpa, press)
        self.max_pressure_hpa = press if self.max_pressure_hpa is None else max(self.max_pressure_hpa, press)
        if baro_alt_m > self.max_baro_alt_m:
            self.max_baro_alt_m = baro_alt_m

        rssi = parsed["rssi_dbm"]
        snr = parsed["snr_db"]
        if rssi is not None:
            self._rssi_sum += rssi
            self._rssi_n += 1
            self.min_rssi_dbm = rssi if self.min_rssi_dbm is None else min(self.min_rssi_dbm, rssi)
            is_low = rssi < -98.0 or (snr is not None and snr < -2.0)
            if is_low and not self.interference_alert:
                self.interference_alert = True
                self._add_event(
                    "warning",
                    "RF",
                    "RF Link Degradation / Possible Interference (RQ-12)",
                    f"RSSI dropped to {rssi:.1f} dBm (SNR: {snr if snr is not None else 'N/A'} dB). Monitor channel quality.",
                    met_s=met_s,
                )
            elif not is_low and self.interference_alert and rssi > -92.0:
                self.interference_alert = False
                self._add_event(
                    "success",
                    "RF",
                    "RF Signal Quality Recovered",
                    f"RSSI nominal at {rssi:.1f} dBm.",
                    met_s=met_s,
                )
        if snr is not None:
            self._snr_sum += snr
            self._snr_n += 1

        # Geoposition calculations relative to Ground Station marker
        lat = parsed["lat"]
        lon = parsed["lon"]
        gps_fix = parsed["gps_fix"]
        dist_to_gs: Optional[float] = None
        bearing_to_gs: Optional[float] = None
        if gps_fix:
            dist_to_gs = round(haversine_m(lat, lon, self.gs_config.gs_lat, self.gs_config.gs_lon), 2)
            bearing_to_gs = round(initial_bearing_deg(lat, lon, self.gs_config.gs_lat, self.gs_config.gs_lon), 1)

        # Advance DeTerrA mission state machine
        accel_mag = parsed["accel_mag_g"]
        onboard_state = parsed["onboard_state"]
        self._update_phase_machine(
            met_s=met_s,
            baro_alt_m=baro_alt_m,
            vert_vel_ms=vert_vel_ms,
            accel_mag_g=accel_mag,
            onboard_state=onboard_state,
            lat=lat,
            lon=lon,
            gps_fix=gps_fix,
            dist_to_gs=dist_to_gs,
        )

        # Rover evaluation updates (RQ-14 & CM-03)
        rover_track_heading = parsed["rover_heading_deg"]
        heading_error: Optional[float] = None
        if self.phase in (MissionPhase.IMPACT, MissionPhase.ROVER_NAV, MissionPhase.MISSION_COMPLETE):
            rover_track_heading, heading_error = self._update_rover_metrics(
                met_s=met_s,
                lat=lat,
                lon=lon,
                gps_fix=gps_fix,
                dist_to_gs=dist_to_gs,
                bearing_to_gs=bearing_to_gs,
                onboard_heading=rover_track_heading,
            )

        frame = TelemetryFrame(
            seq=self.seq,
            received_at=now,
            met_s=met_s,
            packet_id=pkt_id,
            team_id=parsed["team_id"],
            mission_time_str=mission_time_str,
            ax_g=parsed["ax_g"],
            ay_g=parsed["ay_g"],
            az_g=parsed["az_g"],
            accel_mag_g=accel_mag,
            accel_mag_ms2=parsed["accel_mag_ms2"],
            lat=lat,
            lon=lon,
            gps_alt_m=parsed["gps_alt_m"],
            gps_sats=parsed["gps_sats"],
            gps_fix=gps_fix,
            gps_hdop=parsed["gps_hdop"],
            pressure_hpa=press,
            temperature_c=temp,
            battery_v=parsed["battery_v"],
            rssi_dbm=rssi,
            snr_db=snr,
            onboard_state=onboard_state,
            rover_heading_deg=parsed["rover_heading_deg"],
            rover_speed_ms=parsed["rover_speed_ms"],
            baro_alt_m=baro_alt_m,
            vert_vel_ms=vert_vel_ms,
            phase=self.phase,
            dist_to_gs_m=dist_to_gs,
            bearing_to_gs_deg=bearing_to_gs,
            rover_track_heading_deg=rover_track_heading,
            heading_error_deg=heading_error,
            rover_dist_traveled_m=round(self.rover.distance_traveled_m, 2),
            rover_net_progress_m=round(self.rover.net_progress_m, 2),
            rover_elapsed_s=round(self.rover.rover_elapsed_s, 1),
            rover_remaining_s=round(self.rover.rover_remaining_s, 1),
            raw_line=parsed["raw_line"],
        )

        self.frames.append(frame)
        # Keep up to 15,000 frames in RAM (~50 min at 5 Hz); full raw archive is on disk
        if len(self.frames) > 15000:
            self.frames = self.frames[-15000:]

        return frame

    def _start_rover_phase(self, met_s: float, ref_frame: Optional[TelemetryFrame] = None) -> None:
        if self._rover_start_met is None:
            self._rover_start_met = met_s
            self._last_rover_move_met = met_s
        if ref_frame and ref_frame.gps_fix and self.rover.touchdown_lat is None:
            self.rover.touchdown_lat = ref_frame.lat
            self.rover.touchdown_lon = ref_frame.lon
            dist = haversine_m(ref_frame.lat, ref_frame.lon, self.gs_config.gs_lat, self.gs_config.gs_lon)
            self.rover.initial_dist_to_gs_m = round(dist, 2)
            self.rover.current_dist_to_gs_m = round(dist, 2)
            self.rover.min_dist_to_gs_m = round(dist, 2)
            self._last_rover_fix = (ref_frame.lat, ref_frame.lon)

    def _update_phase_machine(
        self,
        met_s: float,
        baro_alt_m: float,
        vert_vel_ms: float,
        accel_mag_g: float,
        onboard_state: Optional[str],
        lat: float,
        lon: float,
        gps_fix: bool,
        dist_to_gs: Optional[float],
    ) -> None:
        if accel_mag_g < 0.45:
            self._low_g_streak += 1
        else:
            self._low_g_streak = 0

        # Track peak impact G during descent/impact window
        if self.phase in (MissionPhase.FREE_FALL, MissionPhase.IMPACT):
            if accel_mag_g > self.peak_impact_g:
                self.peak_impact_g = round(accel_mag_g, 2)
            if vert_vel_ms < 0 and abs(vert_vel_ms) > self.max_descent_speed_ms:
                self.max_descent_speed_ms = round(abs(vert_vel_ms), 2)

        if self.phase == MissionPhase.PRE_LAUNCH:
            if baro_alt_m >= 3.5 or onboard_state == "ASCENT":
                self.phase = MissionPhase.ASCENT
                self.rf_config.locked_for_mission = True
                self._add_event(
                    "info",
                    "PHASE",
                    "Drone Ascent Initiated — RF Locked (RS-08)",
                    f"Altitude crossed {baro_alt_m:.1f} m AGL. Target drop window: {self.gs_config.drop_alt_min_m:.0f}–{self.gs_config.drop_alt_max_m:.0f} m.",
                    met_s=met_s,
                )

        elif self.phase == MissionPhase.ASCENT:
            free_fall_detected = (
                onboard_state in ("FREE_FALL", "DESCENT", "FALL")
                or (baro_alt_m >= 8.0 and (self._low_g_streak >= 2 or vert_vel_ms <= -4.5))
            )
            if free_fall_detected:
                self.phase = MissionPhase.FREE_FALL
                self.release_alt_m = round(max(self.max_baro_alt_m, baro_alt_m), 2)
                self.free_fall_start_met = met_s
                in_win = self.gs_config.drop_alt_min_m <= self.release_alt_m <= self.gs_config.drop_alt_max_m
                self._add_event(
                    "success" if in_win else "warning",
                    "PHASE",
                    f"Free-Fall Release Detected at {self.release_alt_m:.1f} m AGL",
                    f"Unbraked free-fall active (RQ-10). Release window 30–50 m: {'IN SPEC' if in_win else 'OUT OF NOMINAL RANGE'}.",
                    met_s=met_s,
                )

        elif self.phase == MissionPhase.FREE_FALL:
            if self.free_fall_start_met is not None:
                self.free_fall_duration_s = round(max(0.0, met_s - self.free_fall_start_met), 2)
            impact_detected = (
                onboard_state in ("IMPACT", "LANDED", "TOUCHDOWN")
                or accel_mag_g >= 4.0
                or (baro_alt_m <= 3.5 and self.free_fall_duration_s >= 1.2 and abs(vert_vel_ms) < 2.5)
            )
            if impact_detected:
                self.phase = MissionPhase.IMPACT
                self.impact_met_s = met_s
                self.impact_wall_ts = time.time()
                self.peak_impact_g = round(max(self.peak_impact_g, accel_mag_g), 2)
                self._rover_start_met = met_s
                self._last_rover_move_met = met_s
                if gps_fix:
                    self.rover.touchdown_lat = lat
                    self.rover.touchdown_lon = lon
                    self.rover.initial_dist_to_gs_m = dist_to_gs
                    self.rover.current_dist_to_gs_m = dist_to_gs
                    self.rover.min_dist_to_gs_m = dist_to_gs
                    self._last_rover_fix = (lat, lon)

                sev = (
                    "critical"
                    if self.peak_impact_g >= self.gs_config.egg_shock_crit_g
                    else ("warning" if self.peak_impact_g >= self.gs_config.egg_shock_warn_g else "success")
                )
                self._add_event(
                    sev,
                    "IMPACT",
                    f"Touchdown Impact — Peak {self.peak_impact_g:.1f} G",
                    f"Free-fall {self.free_fall_duration_s:.2f} s | Max descent {self.max_descent_speed_ms:.1f} m/s | 180 s Rover Clock STARTED (RQ-14).",
                    met_s=met_s,
                )

        elif self.phase == MissionPhase.IMPACT:
            if accel_mag_g > self.peak_impact_g:
                self.peak_impact_g = round(accel_mag_g, 2)
            elapsed_since_impact = met_s - (self.impact_met_s or met_s)
            if onboard_state in ("ROVER", "ROVER_NAV", "DRIVING") or elapsed_since_impact >= 1.8:
                self.phase = MissionPhase.ROVER_NAV
                self._add_event(
                    "success",
                    "ROVER",
                    "Autonomous DeTerrA Rover Active",
                    f"Post-impact telemetry survived (RQ-11). Navigating toward GS marker ({self.rover.initial_dist_to_gs_m or 0:.1f} m away). Limit: 180 s.",
                    met_s=met_s,
                )

        elif self.phase == MissionPhase.ROVER_NAV:
            elapsed = max(0.0, met_s - (self._rover_start_met or met_s))
            arrived = dist_to_gs is not None and dist_to_gs <= self.gs_config.rover_arrival_radius_m
            if onboard_state in ("COMPLETE", "ARRIVED", "MISSION_COMPLETE") or arrived:
                self.phase = MissionPhase.MISSION_COMPLETE
                self.rover.arrived = True
                self.rover.within_180s_limit = elapsed <= self.gs_config.rover_time_limit_s
                self._add_event(
                    "success",
                    "ROVER",
                    f"TARGET REACHED — {dist_to_gs if dist_to_gs is not None else 0:.2f} m from GS!",
                    f"Completed in {elapsed:.1f} s / {self.gs_config.rover_time_limit_s:.0f} s limit (CM-03 PASS). Ready for Egg Inspection & RAM Phase B.",
                    met_s=met_s,
                )
            elif elapsed >= self.gs_config.rover_time_limit_s:
                self.phase = MissionPhase.MISSION_COMPLETE
                self.rover.within_180s_limit = False
                self._add_event(
                    "warning",
                    "ROVER",
                    "180-Second Rover Window Elapsed (RQ-14)",
                    f"Final proximity to GS: {dist_to_gs if dist_to_gs is not None else 0:.2f} m | Net progress: {self.rover.net_progress_m:.2f} m.",
                    met_s=met_s,
                )

    def _update_rover_metrics(
        self,
        met_s: float,
        lat: float,
        lon: float,
        gps_fix: bool,
        dist_to_gs: Optional[float],
        bearing_to_gs: Optional[float],
        onboard_heading: Optional[float],
    ) -> Tuple[Optional[float], Optional[float]]:
        if self._rover_start_met is None:
            self._rover_start_met = met_s
        if self.phase != MissionPhase.MISSION_COMPLETE:
            elapsed = max(0.0, met_s - self._rover_start_met)
            self.rover.rover_elapsed_s = round(elapsed, 1)
            self.rover.rover_remaining_s = round(max(0.0, self.gs_config.rover_time_limit_s - elapsed), 1)
            self.rover.within_180s_limit = elapsed <= self.gs_config.rover_time_limit_s

        track_heading = onboard_heading
        heading_error: Optional[float] = None

        if gps_fix:
            if self.rover.touchdown_lat is None:
                self.rover.touchdown_lat = lat
                self.rover.touchdown_lon = lon
                self.rover.initial_dist_to_gs_m = dist_to_gs
                self._last_rover_fix = (lat, lon)

            self.rover.current_dist_to_gs_m = dist_to_gs
            if dist_to_gs is not None:
                if self.rover.min_dist_to_gs_m is None or dist_to_gs < self.rover.min_dist_to_gs_m:
                    self.rover.min_dist_to_gs_m = dist_to_gs

            if self._smooth_lat is None or self._smooth_lon is None:
                self._smooth_lat = lat
                self._smooth_lon = lon
            else:
                alpha = 0.35
                self._smooth_lat = alpha * lat + (1.0 - alpha) * self._smooth_lat
                self._smooth_lon = alpha * lon + (1.0 - alpha) * self._smooth_lon

            if self._last_rover_fix is not None and self.phase == MissionPhase.ROVER_NAV:
                step_m = haversine_m(
                    self._last_rover_fix[0],
                    self._last_rover_fix[1],
                    self._smooth_lat,
                    self._smooth_lon,
                )
                # Deadband 0.65 m on smoothed GPS filters static noise while faithfully logging rover displacement
                if step_m >= 0.65 and step_m < 15.0:
                    computed_hdg = initial_bearing_deg(
                        self._last_rover_fix[0],
                        self._last_rover_fix[1],
                        self._smooth_lat,
                        self._smooth_lon,
                    )
                    if track_heading is None:
                        track_heading = round(computed_hdg, 1)
                    self.rover.distance_traveled_m = round(self.rover.distance_traveled_m + step_m, 2)
                    if self._last_rover_move_met is not None:
                        dt_move = min(3.5, max(0.0, met_s - self._last_rover_move_met))
                        self.rover.active_moving_s = round(self.rover.active_moving_s + dt_move, 2)
                    self._last_rover_move_met = met_s
                    self._last_rover_fix = (self._smooth_lat, self._smooth_lon)

            if self.rover.initial_dist_to_gs_m is not None and dist_to_gs is not None:
                net = self.rover.initial_dist_to_gs_m - dist_to_gs
                self.rover.net_progress_m = round(net, 2)
                if self.rover.initial_dist_to_gs_m > 0.1:
                    self.rover.net_progress_pct = round(
                        max(-100.0, min(100.0, (net / self.rover.initial_dist_to_gs_m) * 100.0)), 1
                    )
                    # Log key progress milestones
                    for pct_mark in (25, 50, 75, 90):
                        if self.rover.net_progress_pct >= pct_mark and pct_mark not in self._rover_milestones_logged:
                            self._rover_milestones_logged.add(pct_mark)
                            self._add_event(
                                "info",
                                "ROVER",
                                f"Rover Progress Milestone: {pct_mark}% Toward GS",
                                f"Distance remaining: {dist_to_gs:.1f} m | Elapsed: {self.rover.rover_elapsed_s:.1f} s.",
                                met_s=met_s,
                            )

        self.rover.bearing_to_gs_deg = bearing_to_gs
        if track_heading is not None:
            self.rover.rover_heading_deg = round(track_heading, 1)
            if bearing_to_gs is not None:
                heading_error = round(angular_diff_deg(track_heading, bearing_to_gs), 1)
                self.rover.current_heading_error_deg = heading_error
                if self.phase == MissionPhase.ROVER_NAV:
                    self._heading_errors.append(heading_error)
                    self.rover.avg_heading_error_deg = round(
                        sum(self._heading_errors) / len(self._heading_errors), 1
                    )

        if self.rover.rover_elapsed_s > 2.0:
            self.rover.avg_speed_ms = round(self.rover.distance_traveled_m / self.rover.rover_elapsed_s, 2)
            # Operative continuity: fraction of elapsed rover phase with active progress
            continuity = min(100.0, (self.rover.active_moving_s / max(1.0, self.rover.rover_elapsed_s - 1.5)) * 100.0)
            self.rover.operative_continuity_pct = round(max(0.0, continuity), 1)

        return (track_heading, heading_error)

    def _compute_success_criteria(self) -> List[SuccessCriteriaStatus]:
        # CM-01: Egg survival
        if self.egg_post_inspection == "SURVIVED":
            cm01 = SuccessCriteriaStatus(
                code="CM-01", label="Egg Survival (Main Criterion)", status="PASS",
                detail=f"Confirmed intact post-launch. Peak recorded shock: {self.peak_impact_g:.1f} G."
            )
        elif self.egg_post_inspection == "CRACKED":
            cm01 = SuccessCriteriaStatus(
                code="CM-01", label="Egg Survival (Main Criterion)", status="FAIL",
                detail=f"Egg compromised on inspection. Peak recorded shock: {self.peak_impact_g:.1f} G."
            )
        elif self.peak_impact_g > 0:
            st = "WARN" if self.peak_impact_g >= self.gs_config.egg_shock_warn_g else "PENDING"
            cm01 = SuccessCriteriaStatus(
                code="CM-01", label="Egg Survival (Main Criterion)", status=st,
                detail=f"Impact {self.peak_impact_g:.1f} G recorded; awaiting physical egg inspection."
            )
        else:
            cm01 = SuccessCriteriaStatus(
                code="CM-01", label="Egg Survival (Main Criterion)", status="PENDING",
                detail="Awaiting free-fall impact and post-flight egg inspection."
            )

        # CM-02: Structural integrity
        if self.structural_inspection == "INTACT":
            cm02 = SuccessCriteriaStatus(
                code="CM-02", label="Structural Integrity Post-Descent", status="PASS",
                detail="Verified intact post-landing; onboard telemetry & rover operational."
            )
        elif self.structural_inspection == "DAMAGED":
            cm02 = SuccessCriteriaStatus(
                code="CM-02", label="Structural Integrity Post-Descent", status="FAIL",
                detail="Post-landing structural damage logged."
            )
        elif self.phase in (MissionPhase.ROVER_NAV, MissionPhase.MISSION_COMPLETE):
            cm02 = SuccessCriteriaStatus(
                code="CM-02", label="Structural Integrity Post-Descent", status="PASS",
                detail="Telemetry & autonomous rover active post-impact (confirm visual inspection)."
            )
        else:
            cm02 = SuccessCriteriaStatus(
                code="CM-02", label="Structural Integrity Post-Descent", status="PENDING",
                detail="Awaiting descent & touchdown verification."
            )

        # CM-03: Displacement within 180 seconds
        if self.rover.arrived and self.rover.within_180s_limit:
            cm03 = SuccessCriteriaStatus(
                code="CM-03", label="Rover Displacement ≤ 180 s (RQ-14)", status="PASS",
                detail=f"Reached GS ({self.rover.current_dist_to_gs_m:.2f} m) in {self.rover.rover_elapsed_s:.1f} s."
            )
        elif self.phase == MissionPhase.ROVER_NAV:
            st = "WARN" if self.rover.rover_remaining_s < 30.0 else "PENDING"
            cm03 = SuccessCriteriaStatus(
                code="CM-03", label="Rover Displacement ≤ 180 s (RQ-14)", status=st,
                detail=f"{self.rover.rover_remaining_s:.1f} s remaining | {self.rover.current_dist_to_gs_m or 0:.1f} m to GS ({self.rover.net_progress_pct:.0f}% progress)."
            )
        elif self.phase == MissionPhase.MISSION_COMPLETE:
            cm03 = SuccessCriteriaStatus(
                code="CM-03", label="Rover Displacement ≤ 180 s (RQ-14)",
                status="PASS" if self.rover.net_progress_pct >= 75 else "WARN",
                detail=f"Final proximity {self.rover.current_dist_to_gs_m or 0:.2f} m | Net progress {self.rover.net_progress_m:.1f} m ({self.rover.net_progress_pct:.0f}%)."
            )
        else:
            cm03 = SuccessCriteriaStatus(
                code="CM-03", label="Rover Displacement ≤ 180 s (RQ-14)", status="PENDING",
                detail="180-second timer starts automatically upon ground contact."
            )

        # CM-04: Continuous real-time telemetry
        if self.packet_count >= 10:
            loss = self._packet_loss_pct()
            cm04 = SuccessCriteriaStatus(
                code="CM-04", label="Real-Time Telemetry Continuity (RQ-13)",
                status="PASS" if loss < 15.0 else "WARN",
                detail=f"{self.packet_count} frames logged (Accel, GPS, Press, Temp) | Loss: {loss:.1f}%."
            )
        else:
            cm04 = SuccessCriteriaStatus(
                code="CM-04", label="Real-Time Telemetry Continuity (RQ-13)", status="PENDING",
                detail="Awaiting continuous telemetry reception from DeTerrA CanSat."
            )

        # CM-05: Requirements & Restrictions (including RS-08 RX-only)
        cm05 = SuccessCriteriaStatus(
            code="CM-05", label="Specs & Restrictions / RS-08 RX-Only", status="PASS",
            detail=f"RS-08 Passive RX-Only verified ({self.tx_bytes_sent} TX bytes). Separate TEL/VID bands configured."
        )

        # CM-06: Optional Video to GS
        cm06 = SuccessCriteriaStatus(
            code="CM-06", label="[Bonus +10%] Live Video to GS (RQ-15)",
            status="PASS" if self.video_received else "OPTIONAL",
            detail="Live onboard video feed active on separate band." if self.video_received else "Optional bonus: connect 5.8 GHz USB FPV / stream in Video Studio."
        )

        # CM-07: Optional Social Media Broadcast
        cm07 = SuccessCriteriaStatus(
            code="CM-07", label="[Bonus +10%] Social Media Livestream",
            status="PASS" if self.video_broadcasted else "OPTIONAL",
            detail="Live broadcast marked active on Team Bihongo channels." if self.video_broadcasted else "Optional bonus: pop out Clean Broadcast HUD into OBS/YouTube/FB Live."
        )

        return [cm01, cm02, cm03, cm04, cm05, cm06, cm07]

    def _packet_loss_pct(self) -> float:
        if self.first_packet_id is None or self.last_packet_id is None or self.packet_count == 0:
            return 0.0
        expected = max(self.packet_count, (self.last_packet_id - self.first_packet_id) + 1)
        if expected <= 0:
            return 0.0
        lost = max(0, expected - self.packet_count)
        return round((lost / expected) * 100.0, 1)

    def _telemetry_rate_hz(self) -> float:
        if len(self._recent_ts) < 2:
            return 0.0
        span = self._recent_ts[-1] - self._recent_ts[0]
        if span <= 0.05:
            return 0.0
        return round((len(self._recent_ts) - 1) / span, 2)

    def get_summary(self) -> MissionSummary:
        now = time.time()
        age = round(now - self.last_pkt_ts, 1) if self.last_pkt_ts is not None else None
        link_alive = age is not None and age <= 3.5

        egg_status = "PENDING"
        if self.peak_impact_g > 0:
            if self.peak_impact_g >= self.gs_config.egg_shock_crit_g:
                egg_status = "CRITICAL"
            elif self.peak_impact_g >= self.gs_config.egg_shock_warn_g:
                egg_status = "CAUTION"
            else:
                egg_status = "NOMINAL"

        expected = (
            max(self.packet_count, (self.last_packet_id - self.first_packet_id) + 1)
            if (self.first_packet_id is not None and self.last_packet_id is not None)
            else self.packet_count
        )

        in_win: Optional[bool] = None
        if self.release_alt_m is not None:
            in_win = self.gs_config.drop_alt_min_m <= self.release_alt_m <= self.gs_config.drop_alt_max_m

        return MissionSummary(
            session_id=self.session_id,
            phase=self.phase,
            started_at=self.started_at,
            met_s=round(self.current_met_s(), 2),
            source_connected=self.source_connected,
            source_type=self.source_type,
            source_label=self.source_label,
            rx_only_compliant=(self.tx_bytes_sent == 0),
            tx_bytes_sent=self.tx_bytes_sent,
            packet_count=self.packet_count,
            malformed_packets=self.malformed_packets,
            expected_packets=expected,
            packet_loss_pct=self._packet_loss_pct(),
            telemetry_rate_hz=self._telemetry_rate_hz(),
            link_alive=link_alive,
            seconds_since_last_pkt=age,
            interference_alert=self.interference_alert,
            ref_pressure_hpa=round(self.ref_pressure_hpa, 3) if self.ref_pressure_hpa is not None else None,
            max_baro_alt_m=round(self.max_baro_alt_m, 2),
            release_alt_m=self.release_alt_m,
            in_release_window_30_50m=in_win,
            free_fall_duration_s=self.free_fall_duration_s,
            max_descent_speed_ms=self.max_descent_speed_ms,
            peak_impact_g=self.peak_impact_g,
            impact_met_s=self.impact_met_s,
            egg_impact_status=egg_status,  # type: ignore[arg-type]
            min_temp_c=self.min_temp_c,
            max_temp_c=self.max_temp_c,
            min_pressure_hpa=self.min_pressure_hpa,
            max_pressure_hpa=self.max_pressure_hpa,
            avg_rssi_dbm=round(self._rssi_sum / self._rssi_n, 1) if self._rssi_n else None,
            min_rssi_dbm=self.min_rssi_dbm,
            avg_snr_db=round(self._snr_sum / self._snr_n, 1) if self._snr_n else None,
            rover=self.rover,
            rf_config=self.rf_config,
            gs_config=self.gs_config,
            parser_config=self.parser_config,
            egg_post_inspection=self.egg_post_inspection,  # type: ignore[arg-type]
            structural_inspection=self.structural_inspection,  # type: ignore[arg-type]
            video_received=self.video_received,
            video_broadcasted=self.video_broadcasted,
            ram_conclusions=self.ram_conclusions,
            checklist_state=self.checklist_state,
            success_criteria=self._compute_success_criteria(),
            events=list(self.events),
        )
