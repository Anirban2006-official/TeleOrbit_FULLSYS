from __future__ import annotations

import asyncio
import math
import random
import threading
import time
from typing import Awaitable, Callable, List, Optional

try:
    import serial
    import serial.tools.list_ports
    HAS_PYSERIAL = True
except ImportError:
    HAS_PYSERIAL = False

from mission_engine import EARTH_RADIUS_M, initial_bearing_deg

LineCallback = Callable[[str, Optional[float]], Awaitable[None]]


def list_serial_ports() -> List[dict]:
    if not HAS_PYSERIAL:
        return []
    ports = []
    for p in serial.tools.list_ports.comports():
        ports.append(
            {
                "device": p.device,
                "description": p.description,
                "hwid": p.hwid,
                "manufacturer": getattr(p, "manufacturer", None),
            }
        )
    return ports


class BaseReceiver:
    """Strictly RX-ONLY receiver interface (RS-08 compliant — zero TX methods)."""

    source_type: str = "IDLE"
    source_label: str = "Disconnected"

    async def start(self) -> None:
        raise NotImplementedError

    async def stop(self) -> None:
        raise NotImplementedError


class SerialReceiver(BaseReceiver):
    """
    Passive Serial COM port telemetry receiver.
    RS-08 STRICT COMPLIANCE: Never calls serial.write() at any point.
    """

    source_type = "SERIAL"

    def __init__(self, port: str, baudrate: int, on_line: LineCallback, loop: asyncio.AbstractEventLoop) -> None:
        self.port = port
        self.baudrate = baudrate
        self.source_label = f"Serial RX {port} @ {baudrate} baud"
        self._on_line = on_line
        self._loop = loop
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._ser = None

    async def start(self) -> None:
        if not HAS_PYSERIAL:
            raise RuntimeError("pyserial is not installed. Run: pip install pyserial")
        # Open port immediately to surface connection errors cleanly
        self._ser = serial.Serial(self.port, self.baudrate, timeout=0.4)
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._read_loop, name="BihongoSerialRX", daemon=True)
        self._thread.start()

    def _read_loop(self) -> None:
        ser = self._ser
        while not self._stop_event.is_set() and ser is not None and ser.is_open:
            try:
                raw = ser.readline()
                if not raw:
                    continue
                text = raw.decode("utf-8", errors="ignore").strip()
                if text:
                    asyncio.run_coroutine_threadsafe(self._on_line(text, None), self._loop)
            except Exception:
                time.sleep(0.2)

    async def stop(self) -> None:
        self._stop_event.set()
        if self._ser is not None:
            try:
                self._ser.close()
            except Exception:
                pass
            self._ser = None
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.0)
            self._thread = None


class _UDPProtocol(asyncio.DatagramProtocol):
    def __init__(self, on_line: LineCallback, loop: asyncio.AbstractEventLoop) -> None:
        self._on_line = on_line
        self._loop = loop

    def datagram_received(self, data: bytes, addr) -> None:
        text = data.decode("utf-8", errors="ignore")
        for line in text.splitlines():
            line = line.strip()
            if line:
                self._loop.create_task(self._on_line(line, None))


class UDPReceiver(BaseReceiver):
    """Strictly passive UDP socket listener (RS-08 compliant)."""

    source_type = "UDP"

    def __init__(self, host: str, port: int, on_line: LineCallback, loop: asyncio.AbstractEventLoop) -> None:
        self.host = host
        self.port = port
        self.source_label = f"UDP RX {host}:{port}"
        self._on_line = on_line
        self._loop = loop
        self._transport: Optional[asyncio.DatagramTransport] = None

    async def start(self) -> None:
        transport, _ = await self._loop.create_datagram_endpoint(
            lambda: _UDPProtocol(self._on_line, self._loop),
            local_addr=(self.host, self.port),
        )
        self._transport = transport

    async def stop(self) -> None:
        if self._transport is not None:
            self._transport.close()
            self._transport = None


class TCPReceiver(BaseReceiver):
    """Strictly passive TCP client stream reader (RS-08 compliant — never writes)."""

    source_type = "TCP"

    def __init__(self, host: str, port: int, on_line: LineCallback) -> None:
        self.host = host
        self.port = port
        self.source_label = f"TCP RX {host}:{port}"
        self._on_line = on_line
        self._task: Optional[asyncio.Task] = None
        self._writer: Optional[asyncio.StreamWriter] = None

    async def start(self) -> None:
        reader, writer = await asyncio.open_connection(self.host, self.port)
        self._writer = writer
        self._task = asyncio.create_task(self._read_loop(reader))

    async def _read_loop(self, reader: asyncio.StreamReader) -> None:
        try:
            while True:
                raw = await reader.readline()
                if not raw:
                    break
                text = raw.decode("utf-8", errors="ignore").strip()
                if text:
                    await self._on_line(text, None)
        except asyncio.CancelledError:
            pass

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except Exception:
                pass
            self._task = None
        if self._writer:
            self._writer.close()
            self._writer = None


def _offset_lat_lon(lat: float, lon: float, north_m: float, east_m: float) -> tuple[float, float]:
    dlat = north_m / EARTH_RADIUS_M
    dlon = east_m / (EARTH_RADIUS_M * math.cos(math.radians(lat)))
    return (lat + math.degrees(dlat), lon + math.degrees(dlon))


class DeTerrASimulator(BaseReceiver):
    """
    Physics-based 2027 CanSat World Contest (DeTerrA) Mission Simulator:
      1. Pre-launch staging at Ciudad Universitaria (UNAM, 2280 m MSL, ~773.2 hPa)
      2. Drone ascent to 36–49 m AGL (within 30–50 m window)
      3. Pure unbraked free-fall (RQ-10, a = 9.81 m/s^2, accelerometer ~0 g)
      4. High-G touchdown impact (egg survival dynamics)
      5. Autonomous DeTerrA rover deployment & navigation toward GS marker (< 180 s)
    """

    source_type = "SIMULATOR"

    def __init__(
        self,
        scenario: str,
        rate_hz: float,
        speed_multiplier: float,
        gs_lat: float,
        gs_lon: float,
        gs_alt_m: float,
        on_line: LineCallback,
    ) -> None:
        self.scenario = scenario
        self.rate_hz = max(1.0, min(15.0, rate_hz))
        self.speed_multiplier = max(0.5, min(10.0, speed_multiplier))
        self.gs_lat = gs_lat
        self.gs_lon = gs_lon
        self.gs_alt_m = gs_alt_m
        self.source_label = f"DeTerrA Simulator ({scenario.replace('_', ' ').title()} · {self.speed_multiplier:.1f}x)"
        self._on_line = on_line
        self._task: Optional[asyncio.Task] = None
        self._running = False

    async def start(self) -> None:
        self._running = True
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except Exception:
                pass
            self._task = None

    async def _run(self) -> None:
        # Scenario parameters
        if self.scenario == "hard_landing":
            drop_alt = 48.6
            impact_peak_g = 33.8
            start_north, start_east = 32.0, -24.0
            rover_base_speed = 0.34
            detour_amp = 4.0
            rf_drop_window = None
        elif self.scenario == "rough_terrain":
            drop_alt = 36.4
            impact_peak_g = 19.4
            start_north, start_east = -28.0, 29.0
            rover_base_speed = 0.29
            detour_amp = 9.5
            rf_drop_window = None
        elif self.scenario == "rf_interference":
            drop_alt = 41.2
            impact_peak_g = 22.1
            start_north, start_east = 25.0, 26.0
            rover_base_speed = 0.42
            detour_amp = 3.5
            rf_drop_window = (48.0, 66.0)
        else:  # nominal
            drop_alt = 42.5
            impact_peak_g = 21.4
            start_north, start_east = 26.0, 24.0
            rover_base_speed = 0.44
            detour_amp = 3.0
            rf_drop_window = None

        # Base atmospheric pressure at UNAM (~2280 m MSL) or custom altitude
        p0_hpa = 1013.25 * (1.0 - (0.0065 * self.gs_alt_m) / 288.15) ** 5.25588
        base_temp_c = 23.4

        dt_sim = 1.0 / self.rate_hz
        sleep_real = dt_sim / self.speed_multiplier

        # Phase timing (seconds of simulated MET)
        t_prelaunch_end = 4.0
        ascent_rate = 2.8  # m/s drone climb
        t_ascent_end = t_prelaunch_end + (drop_alt / ascent_rate) + 2.0  # includes 2s hover before drop
        t_ff_dur = math.sqrt(2.0 * drop_alt / 9.80665)
        t_impact = t_ascent_end + t_ff_dur
        t_deploy_end = t_impact + 2.4

        # Dynamic rover position relative to GS (meters North, East)
        pos_n = start_north
        pos_e = start_east
        pkt_id = 0
        sim_t = 0.0
        battery_v = 8.28
        arrived_hold = 0.0
        impact_first_sample_t: Optional[float] = None

        try:
            while self._running:
                pkt_id += 1
                battery_v = max(7.2, battery_v - 0.00045 * dt_sim)

                # Determine kinematics for current simulated timestamp
                if sim_t < t_prelaunch_end:
                    alt = 0.0 + random.gauss(0, 0.06)
                    ax, ay, az = random.gauss(0, 0.015), random.gauss(0, 0.015), 1.0 + random.gauss(0, 0.02)
                    state = "PRE_LAUNCH"
                    hdg = 0.0
                    spd = 0.0
                elif sim_t < t_ascent_end:
                    climb_t = sim_t - t_prelaunch_end
                    alt = min(drop_alt, climb_t * ascent_rate) + random.gauss(0, 0.12)
                    # Slight horizontal drift during drone climb
                    pos_n = start_north + math.sin(climb_t * 0.25) * 0.9
                    pos_e = start_east + math.cos(climb_t * 0.2) * 0.9
                    ax = random.gauss(0, 0.06)
                    ay = random.gauss(0, 0.06)
                    az = 1.02 + random.gauss(0, 0.05)
                    state = "ASCENT"
                    hdg = 0.0
                    spd = 0.0
                elif sim_t < t_impact:
                    ff_t = sim_t - t_ascent_end
                    alt = max(0.0, drop_alt - 0.5 * 9.80665 * ff_t * ff_t)
                    # Unbraked free-fall: accelerometer reads near 0 G + tiny tumble vibration
                    ax = random.gauss(0, 0.05)
                    ay = random.gauss(0, 0.05)
                    az = random.gauss(0.06, 0.05)
                    state = "FREE_FALL"
                    hdg = (ff_t * 110.0) % 360.0
                    spd = 0.0
                elif sim_t < t_impact + 0.65:
                    # Sharp high-G touchdown shock impulse (anchor first sample to true peak G)
                    if impact_first_sample_t is None:
                        impact_first_sample_t = sim_t
                    alt = max(0.0, random.gauss(0.05, 0.08))
                    dt_imp = max(0.0, sim_t - impact_first_sample_t)
                    decay = math.exp(-dt_imp * 5.0)
                    peak = impact_peak_g * decay
                    ax = peak * 0.28 * random.choice([-1, 1]) + random.gauss(0, 0.25)
                    ay = peak * 0.24 * random.choice([-1, 1]) + random.gauss(0, 0.25)
                    az = peak * 0.92 + 1.0
                    state = "IMPACT"
                    hdg = 0.0
                    spd = 0.0
                elif sim_t < t_deploy_end:
                    # Rover chassis unfolding / self-righting post-impact
                    alt = random.gauss(0.0, 0.07)
                    ax = random.gauss(0.05, 0.08)
                    ay = random.gauss(-0.04, 0.08)
                    az = 1.0 + random.gauss(0, 0.09)
                    state = "IMPACT"
                    lat_c, lon_c = _offset_lat_lon(self.gs_lat, self.gs_lon, pos_n, pos_e)
                    hdg = initial_bearing_deg(lat_c, lon_c, self.gs_lat, self.gs_lon)
                    spd = 0.0
                else:
                    # Autonomous DeTerrA rover driving toward GS (0, 0)
                    alt = random.gauss(0.0, 0.08)
                    rover_t = sim_t - t_deploy_end
                    dist_now = math.hypot(pos_n, pos_e)

                    if dist_now > 1.05 and rover_t < 178.0:
                        # Compute direction to GS (0, 0)
                        dir_n = -pos_n / dist_now
                        dir_e = -pos_e / dist_now
                        # Terrain wobble / obstacle avoidance steer offset
                        steer_angle = math.radians(
                            detour_amp * 2.6 * math.sin(rover_t * 0.22)
                            + random.gauss(0, 4.5)
                        )
                        # Brief terrain slip pause in rough_terrain scenario
                        stall = (
                            self.scenario == "rough_terrain"
                            and (35.0 <= rover_t <= 43.0 or 85.0 <= rover_t <= 91.0)
                        )
                        spd = 0.02 if stall else max(0.12, rover_base_speed + random.gauss(0, 0.05))
                        move_n = dir_n * math.cos(steer_angle) - dir_e * math.sin(steer_angle)
                        move_e = dir_n * math.sin(steer_angle) + dir_e * math.cos(steer_angle)
                        pos_n += move_n * spd * dt_sim
                        pos_e += move_e * spd * dt_sim
                        hdg = (math.degrees(math.atan2(move_e, move_n)) + 360.0) % 360.0
                        # Terrain vibration on IMU while rover drives
                        vib = 0.14 if self.scenario == "rough_terrain" else 0.07
                        ax = random.gauss(0.04, vib)
                        ay = random.gauss(0.0, vib)
                        az = 1.0 + random.gauss(0, vib * 1.1)
                        state = "ROVER_NAV"
                    else:
                        spd = 0.0
                        ax, ay, az = random.gauss(0, 0.015), random.gauss(0, 0.015), 1.0 + random.gauss(0, 0.015)
                        hdg = 0.0
                        state = "MISSION_COMPLETE"
                        arrived_hold += dt_sim

                # Convert local meters to realistic GPS lat/lon + subtle GPS noise
                gps_noise = 0.16 if state == "ROVER_NAV" else 0.25
                lat, lon = _offset_lat_lon(
                    self.gs_lat,
                    self.gs_lon,
                    pos_n + random.gauss(0, gps_noise),
                    pos_e + random.gauss(0, gps_noise),
                )
                gps_alt = self.gs_alt_m + max(0.0, alt) + random.gauss(0, 0.4)
                sats = 10 if alt > 10 else random.choice([8, 9, 9, 10])
                hdop = round(random.uniform(0.85, 1.35), 2)

                # Barometric pressure corresponding to altitude + sensor noise
                temp_c = base_temp_c - 0.0065 * max(0.0, alt) + (0.9 if state == "ROVER_NAV" else 0.0) + random.gauss(0, 0.08)
                t_k = temp_c + 273.15
                press_hpa = p0_hpa * (1.0 - (0.0065 * alt) / t_k) ** 5.25588 + random.gauss(0, 0.025)

                # RF link quality (with optional interference burst)
                dist_3d = math.sqrt(pos_n * pos_n + pos_e * pos_e + alt * alt)
                rssi = -58.0 - 12.0 * math.log10(max(1.0, dist_3d)) + random.gauss(0, 1.8)
                snr = 10.5 - 0.06 * dist_3d + random.gauss(0, 0.7)
                drop_pkt = False
                if rf_drop_window and rf_drop_window[0] <= sim_t <= rf_drop_window[1]:
                    rssi -= 34.0 + random.uniform(0, 8.0)
                    snr -= 12.0
                    drop_pkt = random.random() < 0.28

                if not drop_pkt:
                    mins = int(sim_t // 60)
                    rem = sim_t - mins * 60
                    met_str = f"{mins:02d}:{rem:04.1f}"
                    line = (
                        f"BIHONGO,{met_str},{pkt_id},"
                        f"{ax:.4f},{ay:.4f},{az:.4f},"
                        f"{lat:.7f},{lon:.7f},{gps_alt:.2f},{sats},"
                        f"{press_hpa:.3f},{temp_c:.2f},"
                        f"{battery_v:.2f},{rssi:.1f},{snr:.1f},"
                        f"{state},{hdop:.2f},{hdg:.1f},{spd:.2f}"
                    )
                    await self._on_line(line, sim_t)

                sim_t += dt_sim
                if arrived_hold >= 5.0 or sim_t > 240.0:
                    break
                await asyncio.sleep(sleep_real)
        except asyncio.CancelledError:
            pass


class ReplayDriver(BaseReceiver):
    """Replays a previously saved session from disk at selectable speed."""

    source_type = "REPLAY"

    def __init__(
        self,
        session_id: str,
        lines: List[tuple[str, Optional[float]]],
        speed_multiplier: float,
        on_line: LineCallback,
    ) -> None:
        self.session_id = session_id
        self.lines = lines
        self.speed_multiplier = max(0.25, min(20.0, speed_multiplier))
        self.source_label = f"Replay: {session_id} ({self.speed_multiplier:.1f}x)"
        self._on_line = on_line
        self._task: Optional[asyncio.Task] = None
        self._paused = False
        self._running = False

    def set_paused(self, paused: bool) -> None:
        self._paused = paused

    def set_speed(self, speed: float) -> None:
        self.speed_multiplier = max(0.25, min(20.0, speed))
        self.source_label = f"Replay: {self.session_id} ({self.speed_multiplier:.1f}x)"

    async def start(self) -> None:
        self._running = True
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except Exception:
                pass
            self._task = None

    async def _run(self) -> None:
        prev_met: Optional[float] = None
        try:
            for line, met in self.lines:
                if not self._running:
                    break
                while self._paused and self._running:
                    await asyncio.sleep(0.1)
                if not self._running:
                    break
                if prev_met is not None and met is not None:
                    dt_s = max(0.02, min(2.0, met - prev_met))
                    await asyncio.sleep(dt_s / self.speed_multiplier)
                else:
                    await asyncio.sleep(0.2 / self.speed_multiplier)
                prev_met = met
                await self._on_line(line, met)
        except asyncio.CancelledError:
            pass
