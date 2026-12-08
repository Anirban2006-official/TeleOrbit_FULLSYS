# BIHONGO — DeTerrA 2027 Ground Control Station

**Team:** Team Bihongo — RUET CanSat Team  
**Mission:** DeTerrA — CanSat World Course-Contest 2027  
**Frontend:** React + TypeScript  
**Backend:** Python + FastAPI  
**Communication:** WebSocket  
**Operating principle:** Passive telemetry reception (RX-only)

---

## 1. Quick Access — Clone and Launch from GitHub

You can download and run the BIHONGO Ground Control Station directly from GitHub using Windows Command Prompt (CMD).

No manual ZIP download is required.

### Step 1 — Install the required software

Before cloning, make sure you have installed:

- Git: https://git-scm.com/downloads
- Python 3.10 or newer: https://www.python.org/downloads/
- Node.js 18 or newer: https://nodejs.org/

During Python installation, enable **Add Python to PATH**.

### Step 2 — Open Command Prompt

Press:

```text
Windows + R
```

Type:

```text
cmd
```

Press Enter.

### Step 3 — Choose a location for the project

For example, to keep the project inside `C:\MY_GITHUB`, run:

```cmd
mkdir C:\MY_GITHUB
cd /d C:\MY_GITHUB
```

If the folder already exists, simply run:

```cmd
cd /d C:\MY_GITHUB
```

### Step 4 — Clone the GitHub repository

Run:

```cmd
git clone --branch Siyam_UI --single-branch https://github.com/Anirban2006-official/TeleOrbit_FULLSYS.git Bihongo_Siyam_UI
```

This command downloads the `Siyam_UI` branch into:

```text
C:\MY_GITHUB\Bihongo_Siyam_UI
```

### Step 5 — Enter the project folder

```cmd
cd Bihongo_Siyam_UI
```

### Step 6 — Launch the Ground Control Station

Run:

```cmd
launch_gcs.bat
```

The launcher automatically prepares the Python environment, installs the required dependencies, builds the frontend, and starts the backend.

The first launch requires an internet connection.

### Step 7 — Access the UI

Once the backend has started, open:

```text
http://127.0.0.1:8080
```

The BIHONGO Ground Control Station interface will appear in your default web browser.

**Important:**

- Keep the CMD window open while using the application.
- Closing the CMD window stops the backend.
- For subsequent launches, open the project folder and run `launch_gcs.bat` again.
- If you want the latest changes from GitHub later, open CMD inside the cloned folder and run:

```cmd
git pull origin Siyam_UI
```

Do not run `git pull` while you have uncommitted local changes that you have not backed up.

---

## 2. Project Overview

BIHONGO is a desktop-operated CanSat Ground Control Station application that runs locally on a Windows computer.

It combines a React-based ground-station interface with a Python backend. The frontend displays telemetry, mission information, charts, GPS tracking, camera feeds, and session records. The backend receives and processes telemetry from hardware or the built-in simulator.

### Main Features

- Live CanSat telemetry monitoring.
- Serial, UDP, and TCP telemetry connections.
- Mission status and flight-phase monitoring.
- Acceleration, GPS, altitude, pressure, temperature, and battery monitoring.
- Live telemetry graphs and packet inspection.
- Camera feed display and video recording.
- Automatic CSV, JSONL, and Excel session logging.
- Previous-session browsing, exporting, and replay.
- Simulator-based testing without physical hardware.

**Important:** The application is designed for passive telemetry reception. The ground station does not transmit RF commands to the CanSat.

---

## 3. Project Structure

After extracting the project ZIP, the folder structure will look like this:

```text
BIHONGO_GCS/
│
├── backend/
│   ├── ingest.py
│   ├── main.py
│   ├── mission_engine.py
│   ├── models.py
│   ├── parser.py
│   ├── requirements.txt
│   └── storage.py
│
├── frontend/
│   ├── public/
│   ├── src/
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   └── vite.config.ts
│
├── firmware_examples/
│   ├── bihongo_telemetry_tx_example.ino
│   ├── cansat_onboard_tx/
│   ├── ground_station_rx/
│   └── test_udp_hardware_feed.py
│
├── design_reference/
│
├── data/
│   └── sessions/
│
├── .gitignore
├── CHANGELOG.md
├── GITHUB_SUBMISSION.md
├── README.md
├── INTERFACE_GUIDE.md
├── launch_gcs.bat
└── start_gcs.ps1
```

The `.venv` and `frontend/node_modules` folders are generated automatically during setup. You do not need to download or create them manually.

---

## 4. System Requirements

| Software | Requirement | Purpose |
|---|---|---|
| Windows | Windows 10 or 11 | Operating system |
| Python | 3.10 or newer | Backend |
| Node.js | 18 or newer | Frontend |
| npm | Included with Node.js | Frontend dependencies |
| Git | Recommended | GitHub submission |

### Verify the installations

Open Command Prompt and run:

```cmd
python --version
node --version
npm --version
git --version
```

Python, Node.js, and npm are required to run the application. Git is only required if you want to clone or upload changes to GitHub.

---

## 5. First-Time Installation from ZIP

If you downloaded the project as a ZIP instead of cloning it:

1. Extract the ZIP using Windows File Explorer.
2. Open the extracted project folder.
3. Make sure you can see `launch_gcs.bat`, `backend`, and `frontend`.
4. Double-click `launch_gcs.bat`.

Do not run the launcher from inside the compressed ZIP file.

### Automatic setup

On the first launch, the launcher automatically:

1. Checks whether Python is installed.
2. Checks whether Node.js and npm are installed.
3. Creates the Python virtual environment (`.venv`).
4. Installs the Python backend dependencies.
5. Installs frontend dependencies using npm.
6. Builds the React frontend.
7. Starts the Python FastAPI backend.
8. Opens the Ground Control Station in your default browser.

The first launch requires an internet connection because Python and npm dependencies must be downloaded.

The application runs at:

```text
http://127.0.0.1:8080
```

Keep the Command Prompt window open while using the application. Closing it stops the backend server.

---

## 6. Manual Installation (Alternative)

If you prefer to run each setup command manually, open Command Prompt inside the project folder.

Create the Python environment:

```cmd
python -m venv .venv
```

Install backend dependencies:

```cmd
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

Install frontend dependencies:

```cmd
cd frontend
npm install
```

Build the frontend:

```cmd
npm run build
```

Return to the project root:

```cmd
cd ..
```

Start the backend:

```cmd
.venv\Scripts\python.exe backend\main.py
```

Open your browser and visit:

```text
http://127.0.0.1:8080
```

---

## 7. System Architecture

```text
       CanSat Sensors
             |
             v
   Onboard ESP32 + LoRa
       Transmitter
             |
             | Wireless Telemetry
             v
    Ground ESP32 + LoRa
        Receiver
             |
             | USB Serial / UDP / TCP
             v
       Python Backend
          FastAPI
             |
      +------+------+
      |             |
      v             v
 Telemetry       Session
 Processing      Storage
      |             |
      v             v
 Mission        CSV / JSONL
 Calculations    / Excel
      |
      v
   WebSocket
      |
      v
 React Ground Control Station
      |
      v
 Browser Dashboard
```

### Frontend

The frontend is located in:

```text
frontend/src/
```

It is responsible for displaying telemetry, rendering charts, showing GPS tracking information, managing the interface, and requesting operations from the backend.

### Backend

The backend is located in:

```text
backend/
```

It is responsible for receiving telemetry packets, parsing and validating packet data, calculating mission metrics, managing sessions, saving files, and broadcasting updates.

### WebSocket

The frontend receives live updates through:

```text
/ws/telemetry
```

---

## 8. Testing Without Hardware

You can test the application without connecting an ESP32 or LoRa module.

1. Start the application using `launch_gcs.bat`.
2. Open the dashboard.
3. Click **START SIM** in the top bar or open the Simulator section from the menu.
4. Select a simulation scenario.

Available scenarios include:

- `nominal`
- `hard-landing`
- `rough-terrain`
- `rf-interference`

Use `nominal` for your first test.

Observe the mission phase, timer, acceleration, GPS coordinates, altitude, pressure, temperature, telemetry charts, rover track, latest packet table, and mission events.

Open:

```text
Menu → Previous Files
```

Check whether the simulated session has been saved.

**Note:** Simulator values are generated test data, not actual flight measurements.

---

## 9. Connecting Real CanSat Hardware

The included firmware examples are located in:

```text
firmware_examples/
```

Ground receiver:

```text
firmware_examples/ground_station_rx/ground_station_rx.ino
```

Onboard transmitter:

```text
firmware_examples/cansat_onboard_tx/cansat_onboard_tx.ino
```

### Receiver setup

1. Open the ground receiver sketch in Arduino IDE.
2. Select the correct ESP32 board and COM port.
3. Configure the LoRa frequency and radio parameters to match the onboard transmitter.
4. Upload the receiver firmware.
5. Connect the ground ESP32 to your computer using USB.
6. Start BIHONGO.

### Connect from the dashboard

1. Open the menu.
2. Select **Connection**.
3. Choose **SERIAL**.
4. Refresh the available COM ports.
5. Select the correct ESP32 COM port.
6. Select the receiver's baud rate (115200 by default in the example).
7. Click **CONNECT RECEIVER**.

The backend also supports UDP and TCP connections.

### Default Team Bihongo CSV packet format

```text
TEAM_ID,MISSION_TIME,PACKET_ID,AX,AY,AZ,LAT,LON,GPS_ALT,SATS,PRESSURE,TEMP,BATTERY,RSSI,SNR,STATE,HDOP,HEADING,SPEED
```

Example:

```text
BIHONGO,00:12.4,42,0.02,-0.01,1.01,19.3328000,-99.1865000,2285.2,9,773.20,24.5,8.12,-68,9.5,ASCENT,1.1,225.0,0.42
```

The example values are illustrative. Your actual transmitter must send data in the expected format.

---

## 10. Telemetry Menu and Data Export

The Telemetry menu provides access to:

- Graphs.
- All packets.
- Last 50 packets.
- Last 200 packets.
- All available packets.
- Excel export.
- CSV export.
- Raw packet log export.
- Packet-format and unit options.
- Packet and communication statistics.

### Excel export

The Excel workbook contains two worksheets.

**Telemetry**

- Session information.
- Recording profile and timing.
- Full descriptive telemetry column headings.
- Short field names in brackets.
- Vertically rotated headings.
- Centered telemetry values.
- Automatically adjusted column sizing.

**Info**

- Session information.
- Recording configuration.
- Parser profile information.
- Packet reception information.

The workbook is named:

```text
telemetry.xlsx
```

### Automatic Excel generation

The backend generates the Excel workbook when:

- The simulator finishes its mission naturally.
- The operator presses **STOP SOURCE**.
- The mission is reset.
- The backend shuts down normally.

The Excel file is saved in the corresponding session directory.

CSV and JSONL files are written continuously during the session.

---

## 11. Session Storage and Previous Files

All runtime data is stored locally on the computer running the backend.

The main directory is:

```text
data/sessions/
```

Each recording gets its own session folder:

```text
data/
└── sessions/
    ├── serial_COM3_20261208_120000/
    │   ├── telemetry.csv
    │   ├── telemetry.jsonl
    │   ├── telemetry.xlsx
    │   ├── metadata.json
    │   └── video.webm
    │
    └── simulator_20261208_130000/
        ├── telemetry.csv
        ├── telemetry.jsonl
        ├── telemetry.xlsx
        └── metadata.json
```

A video file is present when video recording has been performed.

### Previous Files

Open:

```text
Menu → Previous Files
```

From there, you can access saved sessions and use the available export and replay controls.

### Video recording

The Broadcast Studio can display a configured camera feed and record video as WebM.

1. Start an active telemetry session.
2. Open the Broadcast Studio.
3. Select the camera or video source.
4. Start recording.
5. Keep the studio open while recording.

Video recording depends on browser support and camera-stream permissions. Network camera feeds may require CORS permission from the camera server.

---

## 12. Local Data and GitHub Storage

Every computer running BIHONGO stores its own telemetry and video recordings locally.

For example:

```text
C:\BIHONGO_GCS\data\sessions\
```

GitHub stores the application source code, not everyone's live telemetry recordings.

The `.gitignore` file excludes runtime session data and generated dependencies from Git submission.

Therefore:

- Downloading the ZIP does not download other users' telemetry.
- Pushing code to GitHub does not automatically upload local recordings.
- Each computer has its own session history.
- Shared session access requires a separately hosted backend, database, video storage, and user authentication.

Do not upload private telemetry, credentials, API keys, or Wi-Fi passwords to a public repository.

---

## 13. GitHub Repository and Submission

**Repository:**

https://github.com/Anirban2006-official/TeleOrbit_FULLSYS

**Target branch:**

```text
Siyam_UI
```

### Clone the repository

```cmd
git clone --branch Siyam_UI --single-branch https://github.com/Anirban2006-official/TeleOrbit_FULLSYS.git Bihongo_Siyam_UI
```

Enter the repository folder:

```cmd
cd Bihongo_Siyam_UI
```

### Verify the branch

```cmd
git branch --show-current
```

Expected:

```text
Siyam_UI
```

### Check project changes

```cmd
git status
```

### Stage the changes

```cmd
git add .
```

Review what will be committed:

```cmd
git status
git diff --cached --stat
```

Make sure `.venv`, `frontend/node_modules`, generated build files, private credentials, and runtime session recordings are not being added.

### Commit the changes

```cmd
git commit -m "Update BIHONGO ground station UI and telemetry tools"
```

### Push to GitHub

```cmd
git push origin Siyam_UI
```

If GitHub asks for authentication, complete the browser or device authorization using the GitHub account that has permission to write to the repository.

Never share your password or personal access token.

### Verify the upload

```cmd
git status
```

Expected when everything is synchronized and clean:

```text
On branch Siyam_UI
Your branch is up to date with 'origin/Siyam_UI'.

nothing to commit, working tree clean
```

Open the branch:

https://github.com/Anirban2006-official/TeleOrbit_FULLSYS/tree/Siyam_UI

### Create a Pull Request

After pushing:

1. Open the GitHub repository.
2. Select **Compare & pull request**, if offered.
3. Set the base branch to `main`.
4. Set the compare branch to `Siyam_UI`.
5. Use the title:

```text
Update BIHONGO Ground Control Station
```

6. Describe the frontend integration, backend changes, telemetry tools, and automatic Excel export.
7. Submit the Pull Request for review.

Do not merge into `main` without the team's approval.

---

## 14. Troubleshooting

### Python is not recognized

Install Python 3.10 or newer and enable **Add Python to PATH** during installation.

Close and reopen CMD, then check:

```cmd
python --version
```

### npm is not recognized

Install Node.js 18 or newer.

Close and reopen CMD, then check:

```cmd
node --version
npm --version
```

### Frontend build fails

Open CMD inside the project folder and run:

```cmd
cd frontend
npm install
npm run build
```

If the build succeeds, return to the root directory and run `launch_gcs.bat` again.

### Backend dependency error

Run:

```cmd
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

### Dashboard does not open

Check that the backend is running and visit:

```text
http://127.0.0.1:8080
```

Keep the launcher CMD window open.

### COM port is not visible

- Check the USB cable.
- Install the appropriate ESP32 USB-to-serial driver.
- Check Windows Device Manager.
- Refresh the COM-port list in the application.
- Ensure another program is not using the same COM port.

### Git push says Everything up-to-date

This means there are no new local commits waiting to be pushed. Check:

```cmd
git status
```

If there are uncommitted changes, stage and commit them before pushing again.

---

## 15. Safety and Operational Limitations

- Real hardware operation requires compatible ESP32 and LoRa modules.
- Radio frequency and communication parameters must match the onboard transmitter.
- Physical flight testing and hardware validation must be performed separately.
- The simulator generates artificial telemetry and must not be confused with actual flight data.
- Ground-station RF configuration values do not remotely reconfigure the CanSat.
- The Force Launch Phase control is a display/analysis override, not an RF launch command.
- The application binds to `127.0.0.1` by default and is intended for local use.
- Do not expose the local backend directly to the public internet.

---

## 16. Project Documentation

Additional documentation is available in the project directory:

- `CHANGELOG.md` — project changes and improvements.
- `GITHUB_SUBMISSION.md` — GitHub submission instructions.
- `INTERFACE_GUIDE.md` — interface structure and usage guide.

---

**Team Bihongo — RUET CanSat Team**  
**BIHONGO Ground Control Station**  
**DeTerrA 2027**
