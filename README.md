# Team Bihongo — DeTerrA 2027 Ground Control Station

**UI edition:** V13 · V11-inspired React interface
**Team:** Team Bihongo · RUET CanSat Team
**Mission:** DeTerrA — CanSat World Course-Contest 2027
**Operating principle:** Passive telemetry reception (RX-only)

This package combines Siyam's V11 ground-station layout with the FastAPI/React architecture used by the team's GitHub project. The UI is no longer a single standalone HTML file: it is a React application that receives mission data from the Python backend over a WebSocket.

## 1. What is included

- **V11-style frontend:** compact flight-deck header, mission phase strip, camera panel, telemetry readouts, offline rover-track plot, latest-packet table, telemetry charts, event list, and a section-based side menu.
- **Python backend:** FastAPI server, telemetry parsing, mission-state calculations, serial/UDP/TCP receivers, simulator, replay, and session storage.
- **Live communication:** the browser connects to `/ws/telemetry`; telemetry frames are pushed to the interface as they are received.
- **Automatic logging:** accepted frames are saved on the computer running the backend as CSV and JSONL files under `data/sessions/`. When a run is stopped, the simulator reaches mission completion, or the backend shuts down normally, a formatted Excel workbook (`telemetry.xlsx`) is generated automatically in the same session folder. The workbook uses compact wrapped headings with the short variable key in brackets, centered values, and a profile/recording-time block above the telemetry table. When the Broadcast Studio is open during an active telemetry session, its selected video feed is automatically saved as WebM in that session folder.
- **Excel workbook:** the workbook has separate `Telemetry` and `Info` sheets, full descriptive column names with field keys in brackets, vertically rotated telemetry headings, centered values, readable merged profile/timing cells, and no frozen profile rows. Reception timestamps are real Excel date-time values. CSV remains available as a lightweight interchange format; a raw packet log can also be exported as TXT.
- **Exports and replay:** current/saved session Excel, CSV, raw packet log, video, RAM Phase B Markdown and JSON exports, saved-session list, and replay controls.
- **Hardware examples:** ESP32/LoRa onboard transmitter and passive ground receiver sketches in `firmware_examples/`.
- **Design references:** the original `V7.html` and `V11.html` supplied for this integration are kept in `design_reference/`.

## 2. Windows first-time setup

Install these once:

1. **Python 3.10 or newer** and make sure Python is available in Command Prompt (`python --version`).
2. **Node.js 18 or newer** (npm is included; check with `node --version` and `npm --version`).
3. **Git for Windows** only if you will submit changes to GitHub.

Then extract this folder and double-click:

```text
launch_gcs.bat
```

The launcher creates a local Python virtual environment, installs backend dependencies, installs frontend packages if needed, builds the React UI, starts the local server, and opens:

```text
http://127.0.0.1:8080
```

The first setup needs an internet connection to download Python and npm packages. After installation, the simulator and normal local dashboard run on the same computer. No cloud service is required.

### Manual start (optional)

From the project root:

```bat
python -m venv .venv
.venv\Scripts\activate
python -m pip install -r backend\requirements.txt
cd frontend
npm install
npm run build
cd ..
python backend\main.py
```

Open `http://127.0.0.1:8080` in Chrome or Edge.

## 3. How the software is connected

```text
CanSat sensors
   ↓
Onboard ESP32 + LoRa transmitter
   ↓  radio telemetry (one-way)
Ground ESP32 + LoRa receiver
   ↓  USB serial / UDP / TCP
Python FastAPI backend
   ├─ parses incoming packets
   ├─ calculates mission and rover metrics
   ├─ logs CSV + JSONL sessions
   └─ broadcasts new frames over WebSocket
          ↓
React V11 dashboard in the browser
```

**Frontend:** `frontend/src/` contains the React UI, theme, API client, and telemetry types. It displays data and sends configuration/receiver requests to the backend.

**Backend:** `backend/` receives packets, validates and normalizes them, calculates derived values (such as barometric altitude and distance to the ground-station marker), updates the mission summary, and writes session files.

**WebSocket:** `/ws/telemetry` sends an initial snapshot and then live frame/summary updates. The frontend reconnects automatically if the connection drops.

**Hardware:** the ESP32 receiver sends serial text lines to the backend. The receiver firmware does not send RF commands to the CanSat.

## 4. Main UI areas

| V11 UI area | What it does |
|---|---|
| Header + phase strip | Shows backend/source status and current mission phase; offers simulator/stop, theme, and menu controls. |
| Camera / flight view | Shows a configured MJPEG or video URL. The Broadcast Studio can also open in a separate window for local camera capture, HUD, and WebM recording. |
| Mission readouts | Shows mission time, range to marker, XYZ acceleration, GPS, pressure, temperature, and altitude. |
| Rover track | Plots received GPS fixes relative to the configured ground-station marker. It is an offline local plot, not a map-tile service. |
| Latest 20 packets | Shows the newest received telemetry frames. |
| Graphs | Plots altitude, acceleration magnitude, pressure, temperature, and distance to marker. |
| Mission menu | Shows pre-flight data checks, mission events, success criteria, egg verdict, structural inspection, and rover scorecard. |
| Telemetry menu | Contains nested Graphs, All packets (last 50 / last 200 / all), Download (Excel / CSV / Raw log), packet-format and unit options, and packet/link statistics. |
| Connection menu | Connects a serial receiver, UDP receiver, or TCP source. |
| Launch signal and marker | Configures ground-station latitude/longitude, altitude, arrival radius, drop window, impact thresholds, and barometer tare. |
| RF configuration | Stores ground-station RF settings. Saving these values does **not** remotely reconfigure the CanSat radio. |
| Saving | Shows the local `data/sessions/` save location and explains the automatic CSV/JSONL/Excel/video storage behaviour. |
| Previous Files | Lists saved sessions, downloads Excel/CSV/raw-log/video/RAM exports, and replays stored telemetry. |
| Simulator | Runs nominal, hard-landing, rough-terrain, and RF-interference telemetry scenarios through the same backend pipeline. |

## 5. Connect the real ground receiver

1. Flash `firmware_examples/ground_station_rx/ground_station_rx.ino` to the ground ESP32 + LoRa receiver.
2. Confirm its LoRa frequency, spreading factor, bandwidth, coding rate, and sync word match the onboard transmitter.
3. Connect the receiver ESP32 to the laptop by USB.
4. Open the GCS menu → **Connection** → select **SERIAL**.
5. Refresh the COM-port list, select the ESP32 port, choose the baud rate used by the receiver firmware (115200 by default), and click **CONNECT RECEIVER**.
6. Confirm the status changes and new packets appear in the dashboard.

The included ground receiver sketch prints telemetry to USB serial. It is intended to be receive-only over RF. Review the sketch and verify that its radio configuration matches your actual modules before flashing.

### Supported default Team Bihongo CSV shape

The backend recognizes the following team CSV field order in automatic mode:

```text
TEAM_ID,MISSION_TIME,PACKET_ID,AX,AY,AZ,LAT,LON,GPS_ALT,SATS,PRESSURE,TEMP,BATTERY,RSSI,SNR,STATE,HDOP,HEADING,SPEED
```

Example shape (the values below are illustrative, not live hardware data):

```text
BIHONGO,00:12.4,42,0.02,-0.01,1.01,19.3328000,-99.1865000,2285.2,9,773.20,24.5,8.12,-68,9.5,ASCENT,1.1,225.0,0.42
```

Use **Menu → Telemetry** to select a different packet mode if your firmware sends JSON, key/value, or custom CSV columns. The field names/order must match the real firmware output.

## 6. Test before connecting hardware

1. Start the application.
2. Click **START SIM** in the top bar, or open Menu → Simulator.
3. Select a scenario. `nominal` is the usual first test; the other scenarios exercise different mission conditions.
4. Watch the phase, readouts, charts, GPS track, and event list update.
5. Open Menu → Previous Files to verify that a session was logged and can be exported/replayed.

The simulator is backend-generated. It passes through the same parser, mission engine, WebSocket and storage code used for hardware input. Simulated readings must not be reported as measured flight data.

## 7. Files and data

- `backend/` — Python API, telemetry parser, mission engine, ingestion, and storage.
- `frontend/src/` — V11 React interface and client-side integration.
- `frontend/public/` — Team Bihongo logo/emblem.
- `firmware_examples/` — ESP32/LoRa examples and a UDP test emitter.
- `data/sessions/` — runtime telemetry and video sessions (kept local and ignored by Git).
- `design_reference/` — original V7 and V11 HTML snapshots for comparison.
- `launch_gcs.bat` — Windows launcher.

## 8. Important boundaries / not yet hardware-verified

- This package can be tested with the backend simulator without hardware.
- Real operation still requires the correct ESP32/LoRa hardware, wiring, radio settings, firmware, COM port, and packet format. No physical flight test has been performed as part of this software packaging work.
- The receiver path is designed as passive RX. The UI's **Force launch phase** action is a ground-station display/analysis override only; it is not an RF command to arm or launch the CanSat.
- The camera panel can display a configured stream URL. Open the Broadcast Studio during an active telemetry session to automatically save the selected camera feed (or, for simulator runs, the simulated studio feed) as `video.webm` inside that session folder. The studio must remain open while recording; video capture depends on browser support and, for network streams, CORS permission from the camera server. The simulator does not create real onboard camera footage.
- The app binds to `127.0.0.1` by default. It is intended for local ground-station use, not public internet exposure.
- The old V11 HTML used a browser-side access-code check. This integrated build does not treat that as real authentication; the local server is restricted to loopback instead. Do not put real passwords, API keys, Wi-Fi passwords, or personal credentials into Git.

## 9. GitHub submission

This package is prepared for the repository and branch:

```text
Repository: https://github.com/Anirban2006-official/TeleOrbit_FULLSYS
Branch:     Siyam_UI
```

Follow `GITHUB_SUBMISSION.md` to copy the package into a clean clone of `Siyam_UI`, commit it, push that branch, and open a Pull Request. Do not push directly to `main` unless your guide/team lead asks you to.


## 10. Local session data versus GitHub

Each downloaded or cloned copy of this application saves sessions on the computer running it, under that copy's `data/sessions/` directory. The folder is next to `launch_gcs.bat` and contains each run's telemetry CSV/JSONL, metadata, and (when recorded) `video.webm`. The `.gitignore` deliberately excludes runtime session files, so pushing the code to GitHub does not upload a user's telemetry or video.

GitHub is used here to distribute and version the application, not as a shared live database. To let all team members browse one another's runs from different computers, the application would need a separately hosted shared backend with a database and video-file storage, plus user authentication and upload permissions. Do not place access tokens or private CanSat logs in a public repository.

The automatic Broadcast Studio recording uses approximately 1.5 Mbit/s; actual file size varies with the video content, but plan for roughly 675 MB per hour of recording.

## V13 Excel finalization notes
The telemetry workbook is created automatically after a simulator completes naturally, when an operator presses **STOP SOURCE** for a live receiver, after a mission reset, or during normal backend shutdown. It is saved as `data/sessions/<session-id>/telemetry.xlsx` beside the CSV, JSONL, and metadata files. The Telemetry sheet has an unfrozen profile/timing block, readable merged metadata cells, full rotated column headings with short keys in brackets, and centered values.
