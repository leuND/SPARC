#include "config.h"
#include <ArduinoJson.h>
#include <Keypad.h>
#include "mqtt.h"

#ifndef KEYPAD_PIN
#define KEYPAD_PIN "1234" // shortcut: fallback jika secrets.h belum mendefinisikan KEYPAD_PIN
#endif

static char keypadKeys[4][4] = {
    {'1', '2', '3', 'A'},
    {'4', '5', '6', 'B'},
    {'7', '8', '9', 'C'},
    {'*', '0', '#', 'D'}
};
static Keypad keypad = Keypad(makeKeymap(keypadKeys), KEYPAD_ROW_PINS, KEYPAD_COL_PINS, 4, 4);
static String pinBuffer;

Adafruit_SH1106G display(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);
bool oledOk = false;
int countedMm = EMPTY_MM;

// ---------------------------------------------------------------------------
// MQTT glue (permanent): builds the CONTRACT.md payload and handles commands.
// ---------------------------------------------------------------------------
void publishEvent(const char *event) {
  char buf[256];
  snprintf(buf, sizeof(buf),
           "{\"event\":\"%s\",\"isi_persen\":%d,\"berat_g\":%.1f,"
           "\"jumlah_paket\":%d,\"status_kunci\":\"%s\",\"tamper_alert\":%s}",
           event, constrain(fillPerc, 0, 100), fmaxf(weightG, 0.0f),
           packageCount, locked ? "LOCKED" : "UNLOCKED",
           tamperAlert ? "true" : "false");
  bool sent = mqttPublish(TOPIC_TELEMETRY, buf); // [MQTT-TEMP] transport call
  if (strcmp(event, "TELEMETRY") != 0) {
    Serial.printf("[MQTT] %s %s: %s\n", sent ? "sent" : "DROPPED (offline)",
                  event, buf);
  }
}

void tareScale();

// Called by the MQTT transport for every message on TOPIC_COMMAND.
void onMqttMessage(const char *payload, unsigned int length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) {
    Serial.printf("[MQTT] bad command JSON: %.*s\n", length, payload);
    return;
  }
  const char *cmd = doc["command"] | "";

  if (strcmp(cmd, "LOCK") == 0) {
    locked = true;
    publishEvent("LOCKED");
  } else if (strcmp(cmd, "UNLOCK") == 0) {
    locked = false;
    tamperAlert = false; // opening the cabinet ends the tamper latch
    publishEvent("UNLOCK_DASHBOARD");
  } else if (strcmp(cmd, "TARE") == 0) {
    tareScale();
    publishEvent("TELEMETRY");
  } else if (strcmp(cmd, "MUTE_ALARM") == 0) {
    tamperAlert = false;
    publishEvent("TELEMETRY");
  } else {
    Serial.printf("[MQTT] unknown command: %s\n", cmd);
  }
}

float readCm(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  long duration = pulseIn(echoPin, HIGH, 30000);
  if (duration == 0)
    return -1;
  return duration * 0.0343 / 2.0;
}

int readFillMm() {
  if (!loxOk)
    return -1;
  VL53L0X_RangingMeasurementData_t measure;
  lox.rangingTest(&measure, false);
  if (measure.RangeStatus != 0)
    return -1;
  return max((int)lroundf(measure.RangeMilliMeter * VL_SLOPE + VL_INTERCEPT),
             0);
}

int toPercent(int mm) {
  if (mm < 0 || mm >= EMPTY_MM)
    return 0;
  int perc = (EMPTY_MM - mm) * 100 / (EMPTY_MM - TOP_MM);
  return constrain(perc, 0, 100);
}

void tareScale() {
  if (!scaleOk) {
    Serial.println("HX711 not found.");
    return;
  }
#if SIMULATE_LOADCELL
  simWeightG = 0;
#else
  scale.tare(10);
#endif
  weightG = 0;
  countedG = 0;
  packageCount = 0;
  fillMm = EMPTY_MM;
  countedMm = EMPTY_MM;
  fillPerc = 0;
  full = false;
  Serial.println("Scale tared: 0 g, 0 packages, 0%.");
}

void updateWeight() {
#if SIMULATE_LOADCELL
  weightG = simWeightG; // [SIM] replaces HX711 reading
#else
  if (!scaleOk || !scale.is_ready())
    return;
  float g = scale.get_units(1);
  weightG = 0.7 * weightG + 0.3 * g;
#endif
}

void checkPackage(bool lidOpen, int liveMm) {
  static unsigned long closedSince = 0;
  static bool waitingForStabilization = false;

  if (!scaleOk || lidOpen) {
    closedSince = 0;
    waitingForStabilization = true;
    return;
  }

  if (closedSince == 0) {
    closedSince = millis();
  }

  if (waitingForStabilization && (millis() - closedSince < SETTLE_MS)) {
    return;
  }

  if (waitingForStabilization) {
    // ToF read failed this tick: retry next tick instead of using garbage.
    if (!loxOk || liveMm < 0)
      return;
    float deltaG = weightG - countedG;
    int deltaMm = countedMm - liveMm;
    int MIN_MM_CHANGE = 5;

#if SIMULATE_LOADCELL
    if (deltaMm >= MIN_MM_CHANGE && deltaG < MIN_PACKAGE_G) {
      simWeightG = countedG + SIMULATED_PACKAGE_WEIGHT_G;
      updateWeight();
      deltaG = weightG - countedG;
      Serial.printf("[SIM] estimated package weight: +%.0f g\n", deltaG);
    } else if (deltaMm <= -MIN_MM_CHANGE && deltaG > -MIN_PACKAGE_G) {
      simWeightG =
          fmaxf(countedG - SIMULATED_PACKAGE_WEIGHT_G, 0.0f);
      updateWeight();
      deltaG = weightG - countedG;
      Serial.printf("[SIM] estimated package removal: %.0f g\n", deltaG);
    }
#endif

    if (deltaMm >= MIN_MM_CHANGE && deltaG >= MIN_PACKAGE_G) {
      packageCount++;
      countedG = weightG;
      countedMm = liveMm;

      fillMm = liveMm;
      int vlPerc = toPercent(fillMm);
      int weightPerc =
          (int)constrain((weightG / MAX_WEIGHT_G) * 100.0f, 0.0f, 100.0f);
      fillPerc = max(vlPerc, weightPerc);
      full = (fillPerc >= FULL_ON);

      Serial.printf("Package IN: +%d mm, +%.0f g. Total pkgs: %d, Fill: %d%%\n",
                    deltaMm, deltaG, packageCount, fillPerc);
      publishEvent("PACKAGE_DEPOSITED");
    } else if (deltaMm <= -MIN_MM_CHANGE && deltaG <= -MIN_PACKAGE_G) {
      countedG = weightG;
      countedMm = liveMm;
      packageCount = (weightG < MIN_PACKAGE_G) ? 0 : max(packageCount - 1, 0);

      fillMm = liveMm;
      int vlPerc = toPercent(fillMm);
      int weightPerc =
          (int)constrain((weightG / MAX_WEIGHT_G) * 100.0f, 0.0f, 100.0f);
      fillPerc = max(vlPerc, weightPerc);
      full =
          (fillPerc >= FULL_ON) ? true : (fillPerc < FULL_OFF ? false : full);

      Serial.printf("Package OUT: %d mm, %.0f g. %d package(s) left\n", deltaMm,
                    deltaG, packageCount);
      publishEvent("PACKAGE_REMOVED");
    }
    waitingForStabilization = false;
  }
}

void handleSerial() {
  if (!Serial.available())
    return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0)
    return;
  if (line == "t" || line == "T") {
    tareScale();
    return;
  }
#if SIMULATE_LOADCELL
  // [SIM] "+120" adds 120 g, "-120" removes 120 g, "r" resets to 0 g.
  if (line == "r" || line == "R") {
    simWeightG = 0;
    Serial.println("[SIM] weight reset to 0 g");
    return;
  }
  if (line[0] == '+' || line[0] == '-') {
    simWeightG = fmaxf(simWeightG + line.toFloat(), 0.0f);
    Serial.printf("[SIM] weight now %.0f g\n", simWeightG);
    return;
  }
  Serial.println("Unknown command. t = tare, +N / -N = add/remove N grams, "
                 "r = reset.");
#else
  Serial.println("Unknown command. Type t to tare.");
#endif
}

// Servos are non-blocking: setLid/setFlag start the move and updateServos()
// (called every loop) detaches them once the swing time has passed.
static bool lidMoving = false, flagMoving = false;
static bool lidDetachWhenDone = false;
static unsigned long lidMoveStartMs = 0, flagMoveStartMs = 0;

void setLid(bool open) {
  static int lastLid = -1;
  if (lastLid == (int)open)
    return;
  lastLid = open;
  if (!lidServo.attached())
    lidServo.attach(LID_PIN, 500, 2400);
  lidServo.write(open ? LID_OPEN : LID_CLOSED);
  lidMoving = true;
  lidDetachWhenDone = false; // jangan detach saat tertutup agar tutup tidak terdorong naik oleh paket
  lidMoveStartMs = millis();
}

void setFlag(bool up) {
  static int lastFlag = -1;
  if (lastFlag == (int)up)
    return;
  lastFlag = up;
  if (!flagServo.attached())
    flagServo.attach(FLAG_PIN, 500, 2400);
  flagServo.write(up ? FLAG_UP : FLAG_DOWN);
  flagMoving = true;
  flagMoveStartMs = millis();
}

void updateServos() {
  unsigned long now = millis();
  if (lidMoving && now - lidMoveStartMs >= LID_MOVE_MS) {
    lidMoving = false;
    if (lidDetachWhenDone)
      lidServo.detach();
  }
  if (flagMoving && now - flagMoveStartMs >= FLAG_MOVE_MS) {
    flagMoving = false;
    flagServo.detach();
  }
}

// Only for setup(): block until both servos finished their swing.
void waitServosIdle() {
  while (lidMoving || flagMoving) {
    updateServos();
    delay(10);
  }
}

void updateOled(int perc, int mm, bool isFull, bool isLidOpen) {
  if (!oledOk)
    return;

  display.clearDisplay();

  int safePerc = constrain(perc, 0, 100);
  int fillHeight = map(safePerc, 0, 100, 0, OLED_HEIGHT);

  if (fillHeight > 0) {
    display.fillRect(0, OLED_HEIGHT - fillHeight, OLED_WIDTH, fillHeight,
                     SH110X_WHITE);
  }

  String percStr = String(safePerc) + "%";
  int textW = percStr.length() * 18;
  int textH = 24;
  int textX = (OLED_WIDTH - textW) / 2;
  int textY = (OLED_HEIGHT - textH) / 2;

  display.setTextSize(3);
  display.setTextColor(SH110X_INVERSE);
  display.setCursor(textX, textY);
  display.print(percStr);

  display.setTextSize(1);
  display.setCursor(2, 2);
  if (scaleOk) {
    display.printf("%.0f g   %d pkg", fmaxf(weightG, 0.0f), packageCount);
  } else {
    display.print("no scale");
  }

  display.display();
}

void drawIdleMouth() {
  if (!oledOk)
    return;
  display.clearDisplay();
  int breath = sin(millis() / 400.0) * 8;

  int mouthW = 86;
  int mouthH = 38 + breath;
  int cx = OLED_WIDTH / 2;
  int startY = (OLED_HEIGHT - mouthH) / 2;
  int halfW = mouthW / 2;
  int topDip = 5;

  for (int x = -halfW; x <= halfW; x++) {
    float nx = (float)x / halfW;
    int yTop = startY + topDip * (1.0 - (nx * nx));
    float bottomCurve = sqrt(1.0 - (nx * nx));
    int yBottom = startY + (mouthH * bottomCurve);
    display.drawFastVLine(cx + x, yTop, yBottom - yTop, SH110X_WHITE);
  }

  display.display();
}

void handleKeypad() {
  char key = keypad.getKey();
  if (!key) return;

  if (key >= '0' && key <= '9') {
    if (pinBuffer.length() < 8) pinBuffer += key;
  } else if (key == '*') {
    pinBuffer = "";
    Serial.println("[KEYPAD] input cleared");
  } else if (key == '#') {
    if (pinBuffer.length() == 0) return;
    if (pinBuffer == KEYPAD_PIN) {
      locked = false;
      tamperAlert = false;
      publishEvent("UNLOCK_KEYPAD");
      Serial.println("[KEYPAD] PIN OK -> UNLOCK_KEYPAD");
    } else {
      publishEvent("PIN_WRONG");
      Serial.println("[KEYPAD] PIN salah -> PIN_WRONG");
    }
    pinBuffer = "";
  } else if (key == 'D') {
    pinBuffer = "";
    if (!locked) {
      locked = true;
      publishEvent("LOCKED");
      Serial.println("[KEYPAD] terkunci -> LOCKED");
    }
  }
}

void setup() {
  Serial.begin(115200);
  Serial.println("\n=== Smart Mail Box Starting ===");

  pinMode(HAND_TRIG, OUTPUT);
  pinMode(HAND_ECHO, INPUT);

  Wire.begin(I2C_SDA, I2C_SCL);

  oledOk = display.begin(OLED_I2C_ADDR, true);
  if (!oledOk) {
    Serial.printf("OLED not found at 0x%02X!\n", OLED_I2C_ADDR);
  } else {
    display.clearDisplay();
    display.display();
  }

  loxOk = lox.begin(FILL_I2C_ADDR, false, &Wire);
  if (!loxOk) {
    Serial.printf("VL53L0X not found at 0x%02X\n", FILL_I2C_ADDR);
  }

#if SIMULATE_LOADCELL
  scaleOk = true; // [SIM] no HX711 needed
  Serial.println("[SIM] load cell simulated. +N / -N = add/remove N grams.");
#else
  scale.begin(HX711_DOUT, HX711_SCK);
  scaleOk = scale.wait_ready_timeout(1000);
  if (!scaleOk) {
    Serial.println("HX711 not found.");
  } else {
    scale.set_scale(CALIBRATION_FACTOR_LC);
    scale.tare(10);
  }
#endif

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  lidServo.setPeriodHertz(50);
  flagServo.setPeriodHertz(50);

  // Boot wiggle (setup only, so blocking here is fine).
  setLid(true);
  setFlag(true);
  waitServosIdle();
  setLid(false);
  setFlag(false);
  waitServosIdle();

  mqttSetup(); // [MQTT-TEMP] WiFi + broker (non-blocking start)
}

void loop() {
  // Runs every pass (no delay): serial, keypad, servo timers, MQTT.
  handleSerial();
  handleKeypad();
  updateServos();
  mqttLoop(); // [MQTT-TEMP] reconnect + incoming commands

  unsigned long now = millis();

  // ---- Periodic MQTT telemetry ----
  static unsigned long lastTelemetryMs = 0;
  if (now - lastTelemetryMs >= TELEMETRY_MS) {
    lastTelemetryMs = now;
    publishEvent("TELEMETRY");
  }

  // ---- Sensors / OLED tick ----
  static unsigned long lastTickMs = 0;
  if (now - lastTickMs >= SENSOR_TICK_MS) {
    lastTickMs = now;

    float hand = readCm(HAND_TRIG, HAND_ECHO) - CALIBRATION_FACTOR_HC;
    bool handDetected = (hand > 0 && hand <= HAND_CM);

    static unsigned long lastHandMs = 0;
    static bool handEverSeen = false; // else the lid pops open ~5 s after boot
    if (handDetected) {
      lastHandMs = now;
      handEverSeen = true;
    }
    bool lidOpen =
        handDetected || (handEverSeen && now - lastHandMs < LID_CLOSE_DELAY_MS);
    if (locked)
      lidOpen = false; // LOCK from dashboard keeps the lid shut
    setLid(lidOpen);

    int liveMm = readFillMm();

    setFlag(full);
    updateWeight();
    checkPackage(lidOpen, liveMm);
    if (!lidOpen && packageCount == 0) {
      drawIdleMouth();
    } else {
      updateOled(fillPerc, fillMm, full, lidOpen);
    }

    static unsigned long lastDebugMs = 0;
    if (now - lastDebugMs >= DEBUG_PRINT_MS) {
      lastDebugMs = now;
      Serial.printf("hand: %.1f cm|lid: %d mm|weight: %.0f g|fill: %d%%|pkgs: "
                    "%d|full: %d|lock: %d|mqtt: %d\n",
                    hand, liveMm, weightG, fillPerc, packageCount, full, locked,
                    mqttConnected());
    }
  }

  delay(1); // yield to WiFi/RTOS
}