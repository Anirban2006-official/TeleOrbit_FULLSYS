from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import List, Optional, Set

# Ensure local backend modules resolve cleanly regardless of cwd
BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import FastAPI, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

from ingest import (
    BaseReceiver,
    DeTerrASimulator,
    ReplayDriver,
    SerialReceiver,
    TCPReceiver,
    UDPReceiver,
    list_serial_ports,
)
from mission_engine import MissionEngine
from models import (
    ConnectSerialRequest,
    ConnectTCPRequest,
    ConnectUDPRequest,
    GroundStationConfig,
    MissionPhase,
    ParserConfig,
    PostInspectionRequest,
    RFConfig,
    ReplayStartRequest,
    StartSimulatorRequest,
)
from storage import SessionStorage, build_ram_phase_b_markdown


class GCSController:
    def __init__(self) -> None:
        self.engine = MissionEngine()
        self.storage = SessionStorage(PROJECT_ROOT / "data")
        self.receiver: Optional[BaseReceiver] = None
        self.clients: Set[WebSocket] = set()
        self._persist_counter = 0
        self._heartbeat_task: Optional[asyncio.Task] = None
        self._stop_lock = asyncio.Lock()
        self._simulator_watch_task: Optional[asyncio.Task] = None

    async def start_heartbeat(self) -> None:
        if self._heartbeat_task is None:
            self._heartbeat_task = asyncio.create_task(self._heartbeat_loop())

    async def _heartbeat_loop(self) -> None:
        try:
            while True:
                await asyncio.sleep(1.0)
                if self.clients:
                    await self.broadcast(
                        {"type": "summary", "summary": self.engine.get_summary().model_dump()}
                    )
        except asyncio.CancelledError:
            pass

    async def broadcast(self, payload: dict) -> None:
        if not self.clients:
            return
        msg = json.dumps(payload)
        dead: List[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    async def handle_line(self, line: str, override_met_s: Optional[float] = None) -> None:
        frame = self.engine.ingest_raw_line(line, override_met_s=override_met_s)
        if frame is None:
            return
        # Persist live sessions (skip re-logging during replay)
        if self.engine.source_type != "REPLAY":
            self.storage.append_frame(frame)
            self._persist_counter += 1
            if self._persist_counter % 15 == 0:
                self.storage.save_metadata(self.engine.get_summary())

        await self.broadcast(
            {
                "type": "frame",
                "frame": frame.model_dump(),
                "summary": self.engine.get_summary().model_dump(),
            }
        )

    async def _watch_simulator_completion(self, receiver: DeTerrASimulator) -> None:
        """Finalize the run automatically when the simulator finishes its mission."""
        task = getattr(receiver, "_task", None)
        if task is None:
            return
        try:
            await task
        except asyncio.CancelledError:
            return
        except Exception as exc:
            print(f"[BIHONGO] Simulator task ended with an error: {exc}")
        # Manual STOP clears self.receiver before cancelling the simulator task,
        # so this only finalizes after natural completion.
        if self.receiver is receiver:
            print("[BIHONGO] Simulator completed; finalizing telemetry files and Excel export.")
            await self.stop_source()

    async def stop_source(self) -> None:
        async with self._stop_lock:
            session_id = self.engine.session_id
            source_type = self.engine.source_type
            receiver = self.receiver
            # Clear first to prevent the completion watcher racing manual STOP.
            self.receiver = None
            if receiver is not None:
                await receiver.stop()

            self.engine.source_connected = False
            self.engine.rf_config.locked_for_mission = False
            final_summary = None
            if session_id and source_type != "REPLAY":
                final_summary = self.engine.get_summary()
                self.storage.save_metadata(final_summary)
            self.storage.close_active()

            # Generate the workbook after closing CSV/JSONL so every received
            # packet is included. This runs for manual STOP, auto-finished SIM,
            # mission reset, and normal backend shutdown.
            if session_id and source_type != "REPLAY" and final_summary is not None:
                try:
                    path = await asyncio.to_thread(
                        self.storage.write_session_xlsx,
                        session_id,
                        final_summary.model_dump(),
                    )
                    if path is None or not path.is_file() or path.stat().st_size == 0:
                        raise RuntimeError("Excel finalizer did not create telemetry.xlsx")
                    print(f"[BIHONGO] Excel export saved: {path}")
                except Exception as exc:
                    print(f"[BIHONGO] Could not finalize {session_id} Excel workbook: {exc}")

            self.engine.source_type = "IDLE"
            self.engine.source_label = "Disconnected"
            await self.broadcast({"type": "summary", "summary": self.engine.get_summary().model_dump()})

    async def start_receiver(self, receiver: BaseReceiver, session_tag: str, create_log: bool = True) -> None:
        await self.stop_source()
        session_id = self.storage.create_session(session_tag) if create_log else f"REPLAY_{session_tag}"
        self.engine.reset_session(
            session_id=session_id,
            source_type=receiver.source_type,
            source_label=receiver.source_label,
            connected=True,
        )
        try:
            await receiver.start()
        except Exception:
            self.storage.close_active()
            self.engine.reset_session(session_id=None, source_type="IDLE", source_label="Disconnected", connected=False)
            raise
        self.receiver = receiver
        if create_log:
            self.storage.save_metadata(self.engine.get_summary())
        if isinstance(receiver, DeTerrASimulator):
            self._simulator_watch_task = asyncio.create_task(
                self._watch_simulator_completion(receiver),
                name=f"bihongo-simulator-finalizer-{session_id}",
            )
        if isinstance(receiver, DeTerrASimulator):
            self._simulator_watch_task = asyncio.create_task(
                self._watch_simulator_completion(receiver),
                name=f"bihongo-simulator-finalizer-{session_id}",
            )
        await self.broadcast(
            {
                "type": "reset",
                "summary": self.engine.get_summary().model_dump(),
            }
        )


controller = GCSController()

app = FastAPI(
    title="Team Bihongo — DeTerrA 2027 Ground Control Station API",
    version="13.0.0",
    description="Strictly RX-Only (RS-08) Ground Station Server for CanSat World Contest 2027 (PEU-UNAM).",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def _on_startup() -> None:
    await controller.start_heartbeat()


@app.on_event("shutdown")
async def _on_shutdown() -> None:
    await controller.stop_source()


# ------------------- LIVE WEBSOCKET -------------------
@app.websocket("/ws/telemetry")
async def ws_telemetry(ws: WebSocket) -> None:
    await ws.accept()
    controller.clients.add(ws)
    try:
        # Send immediate full bootstrap snapshot so newly opened / broadcast tabs sync instantly
        await ws.send_text(
            json.dumps(
                {
                    "type": "bootstrap",
                    "summary": controller.engine.get_summary().model_dump(),
                    "frames": [f.model_dump() for f in controller.engine.frames[-600:]],
                }
            )
        )
        while True:
            # Passive keepalive read
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        controller.clients.discard(ws)


# ------------------- STATUS & TELEMETRY -------------------
@app.get("/api/health")
async def health() -> dict:
    return {
        "status": "ok",
        "team": "Team Bihongo (RUET CanSat Team)",
        "mission": "DeTerrA — CanSat World Contest 2027 (PEU-UNAM)",
        "rx_only_compliant": controller.engine.tx_bytes_sent == 0,
    }


@app.get("/api/summary")
async def get_summary() -> dict:
    return controller.engine.get_summary().model_dump()


@app.get("/api/frames")
async def get_frames(limit: int = 1200) -> dict:
    limit = max(1, min(15000, limit))
    return {"frames": [f.model_dump() for f in controller.engine.frames[-limit:]]}


@app.get("/api/frames/all")
async def get_all_active_session_frames() -> dict:
    """Read every flushed frame for the active session, beyond the RAM window."""
    session_id = controller.engine.session_id
    if not session_id or controller.engine.source_type == "REPLAY":
        return {"frames": [f.model_dump() for f in controller.engine.frames]}
    return {"frames": controller.storage.load_session_frames(session_id)}


@app.get("/api/ports")
async def get_serial_ports() -> dict:
    return {"ports": list_serial_ports()}


# ------------------- RX-ONLY SOURCE CONNECTIONS -------------------
@app.post("/api/connect/serial")
async def connect_serial(req: ConnectSerialRequest) -> dict:
    loop = asyncio.get_running_loop()
    receiver = SerialReceiver(req.port, req.baudrate, controller.handle_line, loop)
    try:
        await controller.start_receiver(receiver, f"serial_{req.port}")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to open serial port {req.port}: {exc}")
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/connect/udp")
async def connect_udp(req: ConnectUDPRequest) -> dict:
    loop = asyncio.get_running_loop()
    receiver = UDPReceiver(req.host, req.port, controller.handle_line, loop)
    try:
        await controller.start_receiver(receiver, f"udp_{req.port}")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to bind UDP {req.host}:{req.port}: {exc}")
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/connect/tcp")
async def connect_tcp(req: ConnectTCPRequest) -> dict:
    receiver = TCPReceiver(req.host, req.port, controller.handle_line)
    try:
        await controller.start_receiver(receiver, f"tcp_{req.port}")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to connect TCP {req.host}:{req.port}: {exc}")
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/simulator/start")
async def start_simulator(req: StartSimulatorRequest) -> dict:
    gs = controller.engine.gs_config
    sim = DeTerrASimulator(
        scenario=req.scenario,
        rate_hz=req.rate_hz,
        speed_multiplier=req.speed_multiplier,
        gs_lat=gs.gs_lat,
        gs_lon=gs.gs_lon,
        gs_alt_m=gs.gs_alt_m,
        on_line=controller.handle_line,
    )
    await controller.start_receiver(sim, f"sim_{req.scenario}")
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/disconnect")
async def disconnect_source() -> dict:
    await controller.stop_source()
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/mission/reset")
async def reset_mission() -> dict:
    await controller.stop_source()
    controller.engine.reset_session(None, "IDLE", "Disconnected", False)
    await controller.broadcast({"type": "reset", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


# ------------------- CALIBRATION & CONFIGURATION -------------------
@app.post("/api/config/gs")
async def update_gs_config(cfg: GroundStationConfig) -> dict:
    controller.engine.gs_config = cfg
    if cfg.ref_pressure_hpa is not None:
        controller.engine.ref_pressure_hpa = cfg.ref_pressure_hpa
    controller.engine._add_event(
        "info",
        "SYSTEM",
        "Ground Station Configuration Updated",
        f"GS Target: {cfg.gs_lat:.6f}, {cfg.gs_lon:.6f} | Drop Window: {cfg.drop_alt_min_m:.0f}-{cfg.drop_alt_max_m:.0f} m",
    )
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/config/gs/calibrate-from-cansat")
async def calibrate_gs_from_cansat() -> dict:
    res = controller.engine.calibrate_gs_from_cansat()
    if res is None:
        raise HTTPException(status_code=400, detail="No valid CanSat GPS fixes available yet to average.")
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "lat": res[0], "lon": res[1], "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/config/tare-baro")
async def tare_barometer() -> dict:
    p = controller.engine.tare_barometer()
    if p is None:
        raise HTTPException(status_code=400, detail="No barometer telemetry received yet.")
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "ref_pressure_hpa": p, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/config/rf")
async def update_rf_config(cfg: RFConfig) -> dict:
    ok, msg = controller.engine.update_rf_config(cfg)
    if not ok:
        raise HTTPException(status_code=409, detail=msg)
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "message": msg, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/config/parser")
async def update_parser_config(cfg: ParserConfig) -> dict:
    controller.engine.parser_config = cfg
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/mission/phase/{phase}")
async def override_phase(phase: MissionPhase) -> dict:
    controller.engine.set_phase_manual(phase)
    await controller.broadcast({"type": "summary", "summary": controller.engine.get_summary().model_dump()})
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/mission/inspection")
async def update_post_inspection(req: PostInspectionRequest) -> dict:
    eng = controller.engine
    if req.egg_post_inspection is not None:
        eng.egg_post_inspection = req.egg_post_inspection
        eng._add_event(
            "success" if req.egg_post_inspection == "SURVIVED" else ("critical" if req.egg_post_inspection == "CRACKED" else "info"),
            "COMPLIANCE",
            f"CM-01 Egg Inspection Logged: {req.egg_post_inspection}",
            f"Peak descent impact recorded: {eng.peak_impact_g:.1f} G.",
        )
    if req.structural_inspection is not None:
        eng.structural_inspection = req.structural_inspection
    if req.video_received is not None:
        eng.video_received = req.video_received
    if req.video_broadcasted is not None:
        eng.video_broadcasted = req.video_broadcasted
    if req.ram_conclusions is not None:
        eng.ram_conclusions = req.ram_conclusions
    if req.checklist_state is not None:
        eng.checklist_state = req.checklist_state

    if eng.session_id and eng.source_type != "REPLAY":
        controller.storage.save_metadata(eng.get_summary())
    await controller.broadcast({"type": "summary", "summary": eng.get_summary().model_dump()})
    return {"ok": True, "summary": eng.get_summary().model_dump()}


@app.post("/api/telemetry/inject")
async def inject_test_line(payload: dict) -> dict:
    """Manual test line injection for parser verification (RX-only test harness)."""
    line = str(payload.get("line", "")).strip()
    if not line:
        raise HTTPException(status_code=400, detail="Empty telemetry line")
    if controller.engine.session_id is None:
        sid = controller.storage.create_session("manual_test")
        controller.engine.reset_session(sid, "TEST_INJECT", "Manual Parser Test", True)
    before = controller.engine.packet_count
    await controller.handle_line(line)
    parsed_ok = controller.engine.packet_count > before
    return {
        "ok": parsed_ok,
        "parsed": controller.engine.frames[-1].model_dump() if parsed_ok else None,
        "summary": controller.engine.get_summary().model_dump(),
    }


# ------------------- SESSIONS, REPLAY & RAM PHASE B EXPORTS -------------------
@app.get("/api/sessions")
async def list_sessions() -> dict:
    return {"sessions": controller.storage.list_sessions()}


@app.post("/api/sessions/{session_id}/video/start")
async def start_session_video_recording(session_id: str) -> dict:
    if session_id != controller.engine.session_id or not controller.engine.source_connected:
        raise HTTPException(status_code=409, detail="Video recording requires the active telemetry session.")
    if controller.engine.source_type == "REPLAY":
        raise HTTPException(status_code=409, detail="Video auto-recording is disabled during replay.")
    if controller.storage.get_video_path(session_id) is not None:
        raise HTTPException(status_code=409, detail="This session already has a video file. One video recording is kept per session.")
    path = controller.storage.start_video_recording(session_id)
    if path is None:
        raise HTTPException(status_code=404, detail="Session folder not found.")
    return {"ok": True, "session_id": session_id, "filename": path.name}


@app.post("/api/sessions/{session_id}/video/chunk")
async def append_session_video_chunk(session_id: str, request: Request) -> dict:
    # Accept already-started session uploads even if a new telemetry session has begun;
    # this lets a final browser chunk finish flushing after a rapid reconnect.
    chunk = await request.body()
    if len(chunk) > 8 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Video chunk exceeds the 8 MB upload limit.")
    if not chunk:
        return {"ok": True, "bytes_written": 0}
    if not controller.storage.append_video_chunk(session_id, chunk):
        raise HTTPException(status_code=404, detail="Video file was not initialized for this session.")
    return {"ok": True, "bytes_written": len(chunk)}


@app.post("/api/sessions/{session_id}/video/finish")
async def finish_session_video_recording(session_id: str) -> dict:
    path = controller.storage.get_video_path(session_id)
    return {"ok": True, "has_video": path is not None}


@app.get("/api/sessions/{session_id}/video")
async def export_session_video(session_id: str):
    path = controller.storage.get_video_path(session_id)
    if path is None:
        raise HTTPException(status_code=404, detail="No recorded video exists for this session.")
    return FileResponse(
        str(path),
        media_type="video/webm",
        filename=f"TEAMBIHONGO-MC2027-VIDEO-{session_id}.webm",
    )


@app.post("/api/sessions/import")
async def import_session_file(file: UploadFile) -> dict:
    content = (await file.read()).decode("utf-8", errors="ignore")
    if not content.strip():
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    sid = controller.storage.import_raw_csv(file.filename or "uploaded.csv", content)
    return {"ok": True, "session_id": sid}


@app.post("/api/replay/start")
async def start_replay(req: ReplayStartRequest) -> dict:
    raw_lines = controller.storage.get_raw_import_lines(req.session_id)
    pairs: List[tuple[str, Optional[float]]] = []
    if raw_lines is not None:
        pairs = [(ln, None) for ln in raw_lines]
    else:
        frames = controller.storage.load_session_frames(req.session_id)
        if not frames:
            raise HTTPException(status_code=404, detail=f"Session {req.session_id} has no telemetry frames.")
        for fr in frames:
            raw = fr.get("raw_line")
            met = fr.get("met_s")
            if raw:
                pairs.append((str(raw), float(met) if met is not None else None))
            else:
                # Reconstruct CSV from stored frame columns
                reconstructed = (
                    f"{fr.get('team_id','BIHONGO')},{fr.get('mission_time_str','')},{fr.get('packet_id',0)},"
                    f"{fr.get('ax_g',0)},{fr.get('ay_g',0)},{fr.get('az_g',1)},"
                    f"{fr.get('lat',0)},{fr.get('lon',0)},{fr.get('gps_alt_m',0)},{fr.get('gps_sats',0)},"
                    f"{fr.get('pressure_hpa',773)},{fr.get('temperature_c',22)},"
                    f"{fr.get('battery_v','')},{fr.get('rssi_dbm','')},{fr.get('snr_db','')},{fr.get('onboard_state','')}"
                )
                pairs.append((reconstructed, float(met) if met is not None else None))

    # Restore GS target config from metadata if available
    meta = controller.storage.load_session_metadata(req.session_id)
    if meta and meta.get("gs_config"):
        try:
            controller.engine.gs_config = GroundStationConfig(**meta["gs_config"])
        except Exception:
            pass

    driver = ReplayDriver(req.session_id, pairs, req.speed_multiplier, controller.handle_line)
    await controller.start_receiver(driver, req.session_id, create_log=False)
    return {"ok": True, "summary": controller.engine.get_summary().model_dump()}


@app.post("/api/replay/control")
async def control_replay(payload: dict) -> dict:
    if not isinstance(controller.receiver, ReplayDriver):
        raise HTTPException(status_code=400, detail="No active replay session.")
    if "paused" in payload:
        controller.receiver.set_paused(bool(payload["paused"]))
    if "speed_multiplier" in payload:
        controller.receiver.set_speed(float(payload["speed_multiplier"]))
        controller.engine.source_label = controller.receiver.source_label
    return {"ok": True, "source_label": controller.engine.source_label}


@app.get("/api/export/{session_id}/csv")
async def export_session_csv(session_id: str):
    if session_id == "current":
        session_id = controller.engine.session_id or ""
    p = controller.storage.get_csv_path(session_id)
    if p is None:
        raise HTTPException(status_code=404, detail="CSV log not found for session.")
    # Read an atomic byte snapshot so mid-flight CSV downloads never race with active appends
    csv_bytes = p.read_bytes()
    return Response(
        content=csv_bytes,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="TEAMBIHONGO-MC2027-TELEMETRY-{session_id}.csv"'
        },
    )


@app.get("/api/export/{session_id}/xlsx")
async def export_session_xlsx(session_id: str):
    if session_id == "current":
        session_id = controller.engine.session_id or ""
        if controller.engine.source_connected:
            metadata = controller.engine.get_summary().model_dump()
        else:
            metadata = controller.storage.load_session_metadata(session_id) or controller.engine.get_summary().model_dump()
    else:
        metadata = controller.storage.load_session_metadata(session_id) or {}

    if controller.storage.get_session_dir(session_id) is None:
        raise HTTPException(status_code=404, detail="Saved telemetry session not found.")
    try:
        workbook_bytes = await asyncio.to_thread(
            controller.storage.build_session_xlsx,
            session_id,
            metadata,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not prepare Excel workbook: {exc}")

    return Response(
        content=workbook_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="TEAMBIHONGO-MC2027-TELEMETRY-{session_id}.xlsx"'
        },
    )


@app.get("/api/export/{session_id}/raw-log")
async def export_session_raw_log(session_id: str):
    if session_id == "current":
        session_id = controller.engine.session_id or ""
    if controller.storage.get_session_dir(session_id) is None:
        raise HTTPException(status_code=404, detail="Saved telemetry session not found.")
    try:
        raw_text = await asyncio.to_thread(controller.storage.build_raw_log_text, session_id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not prepare raw log: {exc}")
    return Response(
        content=raw_text.encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="TEAMBIHONGO-MC2027-RAWLOG-{session_id}.txt"'
        },
    )


@app.get("/api/export/{session_id}/ram-markdown")
async def export_ram_markdown(session_id: str):
    if session_id == "current" or session_id == controller.engine.session_id:
        summary = controller.engine.get_summary()
    else:
        meta = controller.storage.load_session_metadata(session_id)
        if not meta:
            raise HTTPException(status_code=404, detail="Session metadata not found.")
        from models import MissionSummary
        summary = MissionSummary(**meta)
    md = build_ram_phase_b_markdown(summary)
    return PlainTextResponse(
        content=md,
        media_type="text/markdown",
        headers={
            "Content-Disposition": f'attachment; filename="TEAMBIHONGO-MC2027-RAM-II-{session_id}.md"'
        },
    )


@app.get("/api/export/{session_id}/ram-json")
async def export_ram_json(session_id: str) -> dict:
    if session_id == "current" or session_id == controller.engine.session_id:
        summary = controller.engine.get_summary()
        frames = [f.model_dump() for f in controller.engine.frames]
    else:
        meta = controller.storage.load_session_metadata(session_id)
        if not meta:
            raise HTTPException(status_code=404, detail="Session metadata not found.")
        summary = meta
        frames = controller.storage.load_session_frames(session_id)
    return {
        "document": "TEAMBIHONGO-MC2027-RAM-II",
        "summary": summary.model_dump() if hasattr(summary, "model_dump") else summary,
        "frame_count": len(frames),
        "frames": frames,
    }


# ------------------- STATIC FRONTEND SERVING -------------------
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8080, log_level="info")
