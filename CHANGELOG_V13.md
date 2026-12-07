# BIHONGO V13 — Excel export correction

## Excel workbook corrections
- The Telemetry worksheet no longer freezes the profile block. The profile/timing section scrolls away normally with the data.
- The profile header uses merged label/value regions so session ID, parser profile, source, start/end times, packet count, mission elapsed time, and telemetry rate remain readable.
- Full descriptive column names are preserved with the short model key in brackets, rotated vertically (90 degrees) instead of shortening the text.
- The header row is 380 points tall to accommodate the full vertical headings. Data columns remain compact.
- Packet reception timestamps are exported as Excel date-time values, not raw Unix epoch numbers.
- All telemetry data cells are horizontally and vertically centered.
- The separate Info worksheet remains, and now includes parser profile settings and readable packet reception times.

## Automatic XLSX generation
- A simulator completion watcher now detects when DeTerrA simulation finishes naturally (MISSION_COMPLETE / mission end), stops the receiver, writes final metadata, closes CSV/JSONL, and generates `telemetry.xlsx` automatically.
- Manual STOP SOURCE, mission reset, and normal backend shutdown continue to finalize `telemetry.xlsx`.
- Finalization is serialized to prevent a race between simulator completion and a manual stop.
- The backend logs the actual saved workbook path or a clear finalization error.

## Preserved
- Local session folders under `data/sessions/<session-id>/`.
- Continuous CSV and JSONL packet writes.
- Previous Files and session exports/replay.
- Video chunks stored per session when Broadcast Studio recording is active.
- V11 React interface and menu styling.
