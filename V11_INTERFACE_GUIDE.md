# Siyam V11 interface — operator guide

## What changed from the original V11 HTML

The original `V11.html` contained UI, packet parsing, simulation, serial/WebSocket receiver handling, plotting, and some local file handling inside one browser page. This version keeps the V11 visual arrangement and section-by-section menu, but moves telemetry reception, parsing, simulation, mission calculations, and permanent session logging into the existing Python backend.

That separation matters:

- **React frontend:** collects operator settings, displays values, draws charts and the local rover plot, and calls backend API endpoints.
- **FastAPI backend:** owns the active receiver, parses incoming data, updates the mission engine, broadcasts frames and writes files.
- **WebSocket:** carries live frames and mission summaries from the backend to the frontend.

## Main screen

### Header

- **Backend/source chip:** differentiates backend unavailable, source disconnected, connected-but-waiting, and live telemetry.
- **Phase strip:** shows the current backend mission phase.
- **START SIM:** starts the nominal backend simulation when no telemetry source is active.
- **STOP RX:** stops the current simulator or receiver.
- **Sun/moon button:** changes the day/night theme and remembers it in this browser.
- **Menu button:** opens the right-side section drawer.

### Camera / flight view

The central panel can show a configured MJPEG or video URL. Use Menu → Cameras to set that URL. **BROADCAST STUDIO** opens the existing video/HUD module in another window; that module can use a browser camera, an HTTP/MJPEG source, its simulated scene, and WebM recording. Actual onboard video still requires the real camera/receiver setup.

### Live readouts

The cards show mission time, distance to the ground-station marker, acceleration axes, GPS coordinates, pressure, temperature/battery, and barometric altitude. Values remain blank until the backend receives suitable packets; they are not fabricated placeholders.

### Rover track

This is an offline local coordinate plot. Received GPS positions are converted to approximate local east/north metres relative to the configured ground-station marker. It is useful to see the trajectory and rover progress without depending on internet map tiles.

### Packet table and graphs

The table shows the latest 20 frames. Five charts plot altitude, acceleration magnitude, pressure, temperature, and distance to the marker. These use the backend's processed telemetry frames.

### Recent events

The preview shows recent mission-engine events. Open Menu → Mission to inspect the longer event list, mission criteria, and inspection controls.

## Menu sections

- **Mission:** sensor/receiver readiness indicators, ground-station phase override, reset, egg and structural inspection, success criteria, rover scorecard, events.
- **Telemetry:** nested **Graphs**, **All packets** (last 50 / last 200 / all), and **Download** (Excel `.xlsx`, CSV, Raw log `.txt`) sections, plus parser mode, units, delimiter, link rate, packet count, malformed packet count, packet loss, RSSI and SNR.
- **Cameras:** camera URL/type and link to the separate broadcast studio.
- **Connection:** USB serial, UDP, or TCP receiver settings.
- **Launch signal and marker:** ground-station coordinates, altitude, arrival radius, allowed drop window and impact thresholds; barometer tare.
- **RF configuration:** frequency and LoRa configuration values stored in the ground-station software.
- **Saving:** shows the local `data/sessions/` folder and explains automatic file creation.
- **Previous Files:** session list, Excel/CSV/raw-log/video/report downloads, and replay.
- **Simulator:** scenario, packet rate, and speed.
- **System identity:** team name, mission label, RX-only status and backend connection.

## One important operational distinction

A ground-station software button cannot physically arm or launch the CanSat when the radio system is receive-only. The **FORCE LAUNCH PHASE** button changes the phase used by the ground-station analysis/display only. Actual launch/flight phases should normally be reported by the onboard telemetry firmware.

## What to verify with the team before flight

1. Actual sensor models and calibration.
2. Correct ESP32 pins and LoRa module wiring.
3. Radio band/frequency and all LoRa settings on both ends.
4. Ground receiver COM port and baud rate.
5. Actual CSV/JSON packet field order and units.
6. Ground-station marker coordinates for the test site.
7. GPS availability and position quality.
8. Camera protocol, if the video bonus path is being used.
9. A complete bench test using hardware, followed by a controlled field test.

## Excel and local session files

- While a run is active, telemetry is continuously appended to `telemetry.csv` and `telemetry.jsonl` inside its session folder.
- When the source is stopped, or the backend shuts down normally, the backend generates `telemetry.xlsx` automatically.
- The workbook has `Telemetry` and `Info` sheets. Telemetry headers are full descriptions followed by their concise model field in brackets; the sheet also has fitted column widths, taller rows, a frozen header row and filters.
- The Telemetry menu can create a workbook on demand during an active run as well. CSV is kept for lightweight data exchange, while Raw log downloads the original packet lines.
- Session files are local to the computer running `launch_gcs.bat`; they are not automatically uploaded to GitHub.
