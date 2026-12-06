/*
 * ============================================================================
 * TEAM BIHONGO (RUET CANSAT TEAM) — DeTerrA 2027 GROUND STATION RECEIVER (USB)
 * Competition: CanSat World Course-Contest 2027 (PEU - UNAM)
 * Target MCU:  ESP32 (or Arduino Uno/Nano/Mega with LoRa SX1278/SX1276)
 *
 * STRICT RS-08 COMPLIANCE:
 *   This Ground Station receiver is 100% PASSIVE RX-ONLY.
 *   It NEVER transmits a single RF byte (zero LoRa.beginPacket() calls).
 *
 * HOW IT CONNECTS TO BIHONGO GCS SOFTWARE:
 *   1. Flash this sketch to your Ground Station ESP32 + LoRa module.
 *   2. Match the 2-bit frequency DIP switch (GPIO 32 & 33) with the CanSat.
 *   3. Plug the ESP32 into your Ground Station laptop via USB.
 *   4. In Bihongo GCS -> "COMMS & CERT" tab:
 *        - Click Refresh next to Serial COM port
 *        - Select the ESP32 COM port @ 115200 baud
 *        - Click CONNECT
 *   5. Live telemetry, RSSI, SNR, altitude, acceleration, GPS track, and 180s
 *      rover metrics will immediately stream into the Flight Deck!
 * ============================================================================
 */

#include <SPI.h>
#include <LoRa.h>

// -------- PIN DEFINITIONS (ESP32) --------
#define LORA_SS     5
#define LORA_RST    14
#define LORA_DIO0   2
#define CH_SW_BIT0  32   // Pre-launch frequency switch bit 0 (to GND)
#define CH_SW_BIT1  33   // Pre-launch frequency switch bit 1 (to GND)

// Must match cansat_onboard_tx.ino!
// Change to {915.0E6, 915.6E6, 916.2E6, 916.8E6} if using 915 MHz SX1276 hardware!
const long CHANNELS_HZ[4] = {
  433000000L,  // Switch 00: 433.000 MHz (CH-01)
  433920000L,  // Switch 01: 433.920 MHz (CH-02)
  434500000L,  // Switch 10: 434.500 MHz (CH-03)
  433500000L   // Switch 11: 433.500 MHz (CH-04 Backup)
};
const uint8_t LORA_SYNC_WORD = 0x12;

int readFrequencyChannel() {
  int b0 = (digitalRead(CH_SW_BIT0) == LOW) ? 1 : 0;
  int b1 = (digitalRead(CH_SW_BIT1) == LOW) ? 1 : 0;
  return (b1 << 1) | b0;
}

void setup() {
  Serial.begin(115200);
  pinMode(CH_SW_BIT0, INPUT_PULLUP);
  pinMode(CH_SW_BIT1, INPUT_PULLUP);

  int ch = readFrequencyChannel();
  long freqHz = CHANNELS_HZ[ch];

  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  while (!LoRa.begin(freqHz)) {
    Serial.println("# ERROR: LoRa radio init failed — check SPI wiring!");
    delay(1500);
  }

  LoRa.setSpreadingFactor(7);
  LoRa.setSignalBandwidth(125E3);
  LoRa.setCodingRate4(5);
  LoRa.setSyncWord(LORA_SYNC_WORD);
  LoRa.enableCrc();
  LoRa.receive(); // Continuous passive RX mode

  Serial.printf("# BIHONGO GROUND STATION RX READY (RS-08 RX-ONLY) | CH=%d (%.3f MHz)\n",
                ch, freqHz / 1e6);
}

void loop() {
  int packetSize = LoRa.parsePacket();
  if (packetSize <= 0) return;

  String payload = "";
  payload.reserve(packetSize + 24);
  while (LoRa.available()) {
    char c = (char)LoRa.read();
    if (c != '\r' && c != '\n') payload += c;
  }

  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();

  // Inject real measured RF RSSI & SNR where CanSat placed '|'
  int sep = payload.indexOf('|');
  if (sep > 0) {
    String head = payload.substring(0, sep);
    String tail = payload.substring(sep + 1);
    Serial.print(head);
    Serial.print(',');
    Serial.print(rssi);
    Serial.print(',');
    Serial.print(snr, 1);
    Serial.print(',');
    Serial.println(tail);
  } else {
    // Fallback if CanSat sent full CSV without '|'
    Serial.println(payload);
  }
}
