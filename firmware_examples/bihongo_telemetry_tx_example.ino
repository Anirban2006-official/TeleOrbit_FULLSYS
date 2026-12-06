/*
 * Team Bihongo (RUET CanSat Team) — DeTerrA 2027 Onboard Telemetry Format Example
 * Competition: CanSat World Contest 2027 (PEU-UNAM)
 *
 * IMPORTANT RS-08 COMPLIANCE:
 *   The DeTerrA CanSat MUST NOT receive RF commands from the Ground Station
 *   during the mission. Transmit telemetry one-way (TX on CanSat -> RX on Ground Station).
 *
 * Recommended CSV Packet Format (5 Hz):
 *   BIHONGO,MM:SS.d,PKT,AX,AY,AZ,LAT,LON,GPS_ALT,SATS,PRESS_HPA,TEMP_C,BATT_V,RSSI,SNR,STATE,HDOP,HEADING,SPEED
 *
 * Ground Receiver (Arduino/ESP32 connected via USB to Bihongo GCS laptop):
 *   Simply forward every received LoRa packet as one newline-terminated line over Serial (115200 baud),
 *   optionally appending RSSI and SNR from your LoRa module before Serial.println().
 */

unsigned long packetId = 0;
unsigned long missionStartMs = 0;

void setup() {
  Serial.begin(115200);
  missionStartMs = millis();
  // Initialize BMP280/BME280, MPU6050/ICM-20948/ADXL375, GPS (NEO-M8N), LoRa SX1278/SX1262 here
}

void loop() {
  packetId++;
  float metSec = (millis() - missionStartMs) / 1000.0f;
  int mins = (int)(metSec / 60.0f);
  float rem = metSec - (mins * 60.0f);

  // Replace placeholders with live sensor readings (RQ-12 & RQ-13 mandatory fields):
  float ax_g = 0.02f;          // Acceleration X (g)
  float ay_g = -0.01f;         // Acceleration Y (g)
  float az_g = 1.00f;          // Acceleration Z (g)
  double lat = 19.332608;      // GPS Latitude (deg)
  double lon = -99.186950;     // GPS Longitude (deg)
  float gps_alt = 2280.5f;     // GPS Altitude MSL (m)
  int sats = 9;                // Satellites in fix
  float press_hpa = 773.20f;   // Barometric Pressure (hPa or Pa — GCS auto-detects both!)
  float temp_c = 23.8f;        // Temperature (Celsius)
  float batt_v = 8.15f;        // Commercial Battery Voltage (V)
  float rssi = -68.0f;         // Populated by Ground Receiver LoRa.packetRssi()
  float snr = 9.5f;            // Populated by Ground Receiver LoRa.packetSnr()
  const char* state = "PRE_LAUNCH"; // PRE_LAUNCH | ASCENT | FREE_FALL | IMPACT | ROVER_NAV | MISSION_COMPLETE
  float hdop = 1.1f;
  float heading_deg = 225.0f;  // Rover magnetometer heading (0-360 deg)
  float speed_ms = 0.0f;       // Rover ground speed (m/s)

  char buf[220];
  snprintf(
    buf, sizeof(buf),
    "BIHONGO,%02d:%04.1f,%lu,%.4f,%.4f,%.4f,%.7f,%.7f,%.2f,%d,%.3f,%.2f,%.2f,%.1f,%.1f,%s,%.2f,%.1f,%.2f",
    mins, rem, packetId,
    ax_g, ay_g, az_g,
    lat, lon, gps_alt, sats,
    press_hpa, temp_c,
    batt_v, rssi, snr,
    state, hdop, heading_deg, speed_ms
  );

  // Transmit packet via LoRa (one-way downlink) or test directly over USB Serial:
  Serial.println(buf);
  delay(200); // 5 Hz telemetry rate
}
