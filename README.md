# TEAM BIHONGO — DeTerrA 2027 Ground Control Station (GCS)

**Team:** Team Bihongo (RUET CanSat Team)  
**Competition:** CanSat World Course-Contest 2027 — Programa Espacial Universitario (PEU), UNAM  
**Mission Paradigm:** **DeTerrA** (*CanSat with Autonomous Terrestrial Displacement*)

---

## First-Time Setup (After Cloning)

**Prerequisites:** Python 3.10+ and Node.js 18+

```bash
# 1. Install Python backend dependencies
pip install -r backend/requirements.txt

# 2. Install & build the React TypeScript frontend
cd frontend
npm install
npm run build
cd ..

# 3. Start the Ground Control Station
python backend/main.py
```

Or on Windows, after installing Python requirements, simply double-click **`launch_gcs.bat`** (it automatically builds the frontend on first run and opens **`http://127.0.0.1:8080`**).

---

## Mission Guide Compliance Matrix (`GUIA_DE_MISION_MUNDIAL_CANSAT2027_ENG.pdf`)

| Code | Missionbook Requirement | Implementation in Bihongo GCS |
|---|---|---|
| **RS-08 / RQ-16** | CanSat must NOT receive transmissions from GS or operators during the mission | Hardwired **Passive RX-Only** ingestion across Serial, UDP, and TCP (`0 TX bytes` guaranteed & audited in header + RAM report); RF config auto-locks in flight. |
| **RQ-12** | Telemetry module (accel, geoposition, pressure, temp) with adjustable frequency for interference | **RF Channel & Interference Config** (433/868/915 MHz presets, LoRa SF/BW/CR, interference change log, RSSI/SNR alert threshold) + 2-bit hardware DIP-switch channel selector in firmware examples. |
| **RQ-13 / CM-04** | Real-time telemetry throughout the mission | High-FPS Flight Deck, 3-axis acceleration + pressure + altitude AGL + temperature + GPS plots, packet-loss & reception-rate monitors, continuous auto-logging to CSV/JSONL. |
| **RQ-10 / RQ-11 / CM-01 / CM-02** | Pure free-fall from 30–50 m (no aerobraking); egg survival & structural integrity | 30–50 m release-window overlay on Altitude chart, 0 G free-fall duration tracker, Peak Impact G capture vs. Egg Caution/Critical shock limits, post-landing inspection logger. |
| **RQ-14 / CM-03** | Autonomous rover displacement to GS marker within 180 s (evaluated on distance traveled, net progress, direction, proximity, operative continuity) | Automatic **180.0 s Countdown Clock** triggered on touchdown, **100% Offline 360° Azimuth Radar + Online Satellite/OSM Map**, Aviation HSI heading/bearing dial, and full 5-metric RQ-14 scorecard. |
| **RQ-15 / CM-06 / CM-07** | Optional Bonus (+10%): Live video on separate frequency band & antenna, streamed to team social media | **Video & Broadcast Studio** supporting USB 5.8 GHz UVC FPV receivers, HTTP/MJPEG streams, and simulated onboard cam; live webcast lower-third HUD compositor; **1-Click OBS Out (`/?mode=broadcast`)**; `.webm` local recorder. |
| **RQ-18 / RQ-19** | Dedicated single GS operator separate from CanSat handler | Single-operator Flight Deck layout with optional audible phase chimes and operator/handler logging in RAM reports. |
| **RQ-04 & Stage 5** | Egg integration < 15 min; Certification checks (`RQ-01..19`, `RS-01..11`) | Built-in **15-Minute Egg Integration Countdown Timer** and interactive Stage 5 Flight Certification Checklist. |
| **Sec. 8.6.1.2 (RAM Phase B)** | Same-day post-launch submission `TEAMBIHONGO-MC2027-RAM-II.pdf` (Sections IV, V, VI) | Auto-archived flights (`data/sessions/`), **Mission Replay**, high-res PNG chart snapshots, atomic CSV/JSON/Markdown exports, and printable **RAM Phase B PDF generator**. |

---

## Hardware Integration (Real-Life Operation)

Ready-to-flash ESP32/Arduino sketches are included in `firmware_examples/`:
- **`firmware_examples/cansat_onboard_tx/cansat_onboard_tx.ino`** — Reads BMP280, MPU6050 (100 Hz peak-G latch), NEO-M8N GPS, battery voltage, and 2-bit RQ-12 frequency DIP switch; transmits one-way 5 Hz LoRa telemetry (`RS-08` compliant).
- **`firmware_examples/ground_station_rx/ground_station_rx.ino`** — Passive RX-only ESP32 + LoRa USB receiver; injects live RSSI/SNR and streams CSV packets to Bihongo GCS at `115200 baud`.
- **`firmware_examples/test_udp_hardware_feed.py`** — Local UDP bench-test emitter to test the live socket ingest path on port `5005`.

**Recommended CSV format (JSON and Key=Value formats are also auto-detected):**
```text
BIHONGO,00:12.4,42,0.02,-0.01,1.01,19.3328000,-99.1865000,2285.2,9,773.20,24.5,8.12,-68,9.5,ASCENT,1.1,225.0,0.42
```

---

## Folder Structure

- `backend/` — Python FastAPI + WebSocket + PySerial RX-only telemetry server, DeTerrA physics engine, simulator, session logger, and RAM exporter
- `frontend/` — React + TypeScript + Vite aerospace Flight Deck UI branded for Team Bihongo
- `firmware_examples/` — Onboard CanSat LoRa TX sketch, Ground Station passive USB RX sketch, and UDP bench tester
- `data/sessions/` — Auto-logged CSV, JSONL, and metadata archives for every flight (gitignored locally)
- `launch_gcs.bat` / `start_gcs.ps1` — One-click Windows launchers
