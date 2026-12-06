"""
Hardware Link Bench Tester (UDP -> Bihongo GCS)
Use this script to verify the live UDP hardware ingest pipeline without needing
physical LoRa boards connected yet:
  1. Open Bihongo GCS -> COMMS & CERT -> UDP SOCKET RX PORT = 5005 -> Click LISTEN
  2. Run: python firmware_examples\test_udp_hardware_feed.py
"""
import math
import socket
import time

HOST = "127.0.0.1"
PORT = 5005

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
print(f"Sending live test packets to Bihongo GCS UDP RX {HOST}:{PORT} (Ctrl+C to stop)...")

pkt = 0
t0 = time.time()
try:
    while True:
        pkt += 1
        met = time.time() - t0
        mins = int(met // 60)
        rem = met - mins * 60
        # Mimic exact output of ground_station_rx.ino (CSV with real RSSI/SNR)
        alt_wave = max(0.0, 2.0 * math.sin(met * 0.5))
        press = 773.20 - alt_wave * 0.09
        line = (
            f"BIHONGO,{mins:02d}:{rem:04.1f},{pkt},"
            f"0.012,-0.008,1.004,"
            f"19.3326800,-99.1868800,2281.2,9,"
            f"{press:.2f},23.60,8.14,-64.0,9.8,PRE_LAUNCH,1.05,215.0,0.00\n"
        )
        sock.sendto(line.encode("utf-8"), (HOST, PORT))
        print("TX ->", line.strip())
        time.sleep(0.2)
except KeyboardInterrupt:
    print("Stopped.")
