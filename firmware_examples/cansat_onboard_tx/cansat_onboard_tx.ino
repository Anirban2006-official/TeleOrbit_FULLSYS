/*
 * ============================================================================
 * TEAM BIHONGO (RUET CANSAT TEAM) — DeTerrA 2027 ONBOARD CANSAT TRANSMITTER
 * Competition: CanSat World Course-Contest 2027 (PEU - UNAM)
 * Target MCU:  ESP32 (or Arduino Mega/Teensy with pin adjustments)
 *
 * HARDWARE MODULES:
 *   - Barometer/Temp:  BMP280 (I2C: SDA=21, SCL=22)       [RQ-12, RQ-13]
 *   - IMU (Accel):     MPU6050 (I2C: SDA=21, SCL=22)      [RQ-12, RQ-13]
 *                      (Recommended: pair with ADXL375 ±200g for impact peak!)
 *   - GPS:             NEO-M8N / NEO-6M (UART2: RX=16, TX=17) [RQ-12, RQ-14]
 *   - Telemetry Radio: LoRa SX1278 433MHz / SX1276 915MHz (SPI: SCK=18, MISO=19, MOSI=23, SS=5, RST=14, DIO0=2)
 *   - Battery Sense:   Voltage divider on GPIO 34 (2S LiPo 7.4V -> max 3.3V)
 *   - RQ-12 Freq DIP:  2-bit channel selector on GPIO 32 & 33 (INPUT_PULLUP)
 *                      Allows instant pre-launch frequency change if UNAM requests it!
 *
 * STRICT RS-08 COMPLIANCE:
 *   This onboard firmware ONLY transmits telemetry (TX-only). It NEVER listens
 *   for or executes any RF commands from the Ground Station during the mission.
 *
 * LIBRARIES TO INSTALL IN ARDUINO IDE:
 *   1. "LoRa" by Sandeep Mistry
 *   2. "Adafruit BMP280 Library"
 *   3. "Adafruit MPU6050"
 *   4. "TinyGPSPlus" by Mikal Hart
 * ============================================================================
 */

#include <Wire.h>
#include <SPI.h>
#include <LoRa.h>
#include <Adafruit_BMP280.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <TinyGPSPlus.h>

// -------- PIN DEFINITIONS (ESP32) --------
#define LORA_SS     5
#define LORA_RST    14
#define LORA_DIO0   2
#define GPS_RX_PIN  16   // Connect to GPS TX
#define GPS_TX_PIN  17   // Connect to GPS RX
#define BATT_PIN    34
#define CH_SW_BIT0  32   // Pre-launch frequency switch bit 0 (to GND)
#define CH_SW_BIT1  33   // Pre-launch frequency switch bit 1 (to GND)

// -------- RQ-12 SELECTABLE TELEMETRY CHANNELS --------
// Change to {915.0E6, 915.6E6, 916.2E6, 916.8E6} if using 915 MHz SX1276 hardware!
const long CHANNELS_HZ[4] = {
  433000000L,  // Switch 00: 433.000 MHz (CH-01)
  433920000L,  // Switch 01: 433.920 MHz (CH-02)
  434500000L,  // Switch 10: 434.500 MHz (CH-03)
  433500000L   // Switch 11: 433.500 MHz (CH-04 Backup)
};
const uint8_t LORA_SYNC_WORD = 0x12;

// -------- TELEMETRY RATE --------
const unsigned long TX_INTERVAL_MS = 200; // 5 Hz downlink

// -------- OBJECTS --------
Adafruit_BMP280 bmp;
Adafruit_MPU6050 mpu;
TinyGPSPlus gps;
HardwareSerial gpsSerial(2);

bool hasBmp = false;
bool hasMpu = false;
unsigned long packetId = 0;
unsigned long bootMs = 0;
unsigned long lastTxMs = 0;
float refPressureHpa = 0.0f;

// Impact peak-latch between 5 Hz RF packets (so brief impact shocks are never missed!)
float latchedAx = 0.0f, latchedAy = 0.0f, latchedAz = 1.0f;
float latchedPeakMag = 0.0f;

// Simple onboard mission state
enum OnboardPhase { ST_PRE_LAUNCH, ST_ASCENT, ST_FREE_FALL, ST_IMPACT, ST_ROVER_NAV, ST_COMPLETE };
OnboardPhase phase = ST_PRE_LAUNCH;
unsigned long impactMs = 0;

const char* phaseName(OnboardPhase p) {
  switch (p) {
    case ST_PRE_LAUNCH: return "PRE_LAUNCH";
    case ST_ASCENT:     return "ASCENT";
    case ST_FREE_FALL:  return "FREE_FALL";
    case ST_IMPACT:     return "IMPACT";
    case ST_ROVER_NAV:  return "ROVER_NAV";
    case ST_COMPLETE:   return "MISSION_COMPLETE";
    default:            return "PRE_LAUNCH";
  }
}

int readFrequencyChannel() {
  int b0 = (digitalRead(CH_SW_BIT0) == LOW) ? 1 : 0;
  int b1 = (digitalRead(CH_SW_BIT1) == LOW) ? 1 : 0;
  return (b1 << 1) | b0;
}

float readBatteryVoltage() {
  // Adjust divider ratio to match your resistors (example: 100k + 33k => ratio ~4.03)
  int raw = analogRead(BATT_PIN);
  float vPin = (raw / 4095.0f) * 3.3f;
  return vPin * 4.03f;
}

float estimateAltAgl(float pressHpa, float tempC) {
  if (refPressureHpa <= 0.0f || pressHpa <= 0.0f) return 0.0f;
  float tK = tempC + 273.15f;
  return (tK / 0.0065f) * (1.0f - powf(pressHpa / refPressureHpa, 1.0f / 5.25588f));
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);

  pinMode(CH_SW_BIT0, INPUT_PULLUP);
  pinMode(CH_SW_BIT1, INPUT_PULLUP);

  // Initialize BMP280 (try 0x76 then 0x77)
  hasBmp = bmp.begin(0x76) || bmp.begin(0x77);
  if (hasBmp) {
    bmp.setSampling(
      Adafruit_BMP280::MODE_NORMAL,
      Adafruit_BMP280::SAMPLING_X2,
      Adafruit_BMP280::SAMPLING_X16,
      Adafruit_BMP280::FILTER_X4,
      Adafruit_BMP280::STANDBY_MS_63
    );
    refPressureHpa = bmp.readPressure() / 100.0f;
  }

  // Initialize MPU6050 at max ±16G range (pair with ADXL375 ±200G for full impact capture!)
  hasMpu = mpu.begin();
  if (hasMpu) {
    mpu.setAccelerometerRange(MPU6050_RANGE_16_G);
    mpu.setFilterBandwidth(MPU6050_BAND_94_HZ);
  }

  // Initialize LoRa strictly for TX-only downlink (RS-08)
  int ch = readFrequencyChannel();
  long freqHz = CHANNELS_HZ[ch];
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (LoRa.begin(freqHz)) {
    LoRa.setSpreadingFactor(7);       // Fast 5 Hz link
    LoRa.setSignalBandwidth(125E3);
    LoRa.setCodingRate4(5);
    LoRa.setSyncWord(LORA_SYNC_WORD);
    LoRa.enableCrc();
    LoRa.setTxPower(17);              // 17 dBm (check local/UNAM power limits)
  }

  bootMs = millis();
  Serial.printf("# BIHONGO ONBOARD TX READY | CH=%d (%.3f MHz) | BMP=%d MPU=%d\n",
                ch, freqHz / 1e6, hasBmp, hasMpu);
}

void loop() {
  // 1. Continuously feed GPS parser
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  // 2. Sample IMU fast (~100 Hz) to latch peak impact G between 5 Hz radio packets
  if (hasMpu) {
    sensors_event_t a, g, tempEv;
    mpu.getEvent(&a, &g, &tempEv);
    float ax = a.acceleration.x / 9.80665f;
    float ay = a.acceleration.y / 9.80665f;
    float az = a.acceleration.z / 9.80665f;
    float mag = sqrtf(ax * ax + ay * ay + az * az);
    if (mag >= latchedPeakMag) {
      latchedPeakMag = mag;
      latchedAx = ax;
      latchedAy = ay;
      latchedAz = az;
    }
  }

  // 3. Transmit telemetry packet every TX_INTERVAL_MS (5 Hz)
  unsigned long now = millis();
  if (now - lastTxMs < TX_INTERVAL_MS) return;
  lastTxMs = now;
  packetId++;

  float pressHpa = hasBmp ? (bmp.readPressure() / 100.0f) : 1013.25f;
  float tempC    = hasBmp ? bmp.readTemperature() : 25.0f;
  float altAgl   = estimateAltAgl(pressHpa, tempC);
  float battV    = readBatteryVoltage();

  double lat     = gps.location.isValid() ? gps.location.lat() : 0.0;
  double lon     = gps.location.isValid() ? gps.location.lng() : 0.0;
  float gpsAlt   = gps.altitude.isValid() ? gps.altitude.meters() : 0.0f;
  int sats       = gps.satellites.isValid() ? (int)gps.satellites.value() : 0;
  float hdop     = gps.hdop.isValid() ? (gps.hdop.value() / 100.0f) : 9.9f;
  float hdgDeg   = gps.course.isValid() ? gps.course.deg() : 0.0f;
  float speedMs  = gps.speed.isValid() ? gps.speed.mps() : 0.0f;

  // Update simple onboard state machine
  if (phase == ST_PRE_LAUNCH && altAgl > 4.0f) {
    phase = ST_ASCENT;
  } else if (phase == ST_ASCENT && altAgl > 10.0f && latchedPeakMag < 0.45f) {
    phase = ST_FREE_FALL;
  } else if (phase == ST_FREE_FALL && (latchedPeakMag > 4.0f || altAgl < 3.0f)) {
    phase = ST_IMPACT;
    impactMs = now;
  } else if (phase == ST_IMPACT && (now - impactMs > 2000)) {
    phase = ST_ROVER_NAV;
    // TODO: Trigger Team Bihongo autonomous rover drive subsystem here (RQ-14)
  }

  float metSec = (now - bootMs) / 1000.0f;
  int mins = (int)(metSec / 60.0f);
  float rem = metSec - (mins * 60.0f);

  // Use '|' where the Ground Station Receiver will inject ",<RSSI>,<SNR>,"
  // (Also parses cleanly directly over USB Serial during bench testing!)
  char packet[210];
  snprintf(
    packet, sizeof(packet),
    "BIHONGO,%02d:%04.1f,%lu,%.3f,%.3f,%.3f,%.7f,%.7f,%.1f,%d,%.2f,%.2f,%.2f|%s,%.2f,%.1f,%.2f",
    mins, rem, packetId,
    latchedAx, latchedAy, latchedAz,
    lat, lon, gpsAlt, sats,
    pressHpa, tempC, battV,
    phaseName(phase), hdop, hdgDeg, speedMs
  );

  // Reset peak latch for next 200 ms window
  latchedPeakMag = 0.0f;

  // Send one-way over LoRa (RS-08 compliant — no RX receive calls on CanSat!)
  LoRa.beginPacket();
  LoRa.print(packet);
  LoRa.endPacket(true); // async non-blocking TX

  // Mirror to USB Serial for bench verification (you can plug CanSat directly into Bihongo GCS!)
  Serial.println(packet);
}
