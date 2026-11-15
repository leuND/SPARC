#include "config.h"

Adafruit_SH1106G display(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);
bool oledOk = false;
int countedMm = EMPTY_MM;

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
  scale.tare(10);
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
  if (!scaleOk || !scale.is_ready())
    return;
  float g = scale.get_units(1);
  weightG = 0.7 * weightG + 0.3 * g;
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
    float deltaG = weightG - countedG;
    int deltaMm = countedMm - liveMm;
    int MIN_MM_CHANGE = 5;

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
  Serial.println("Unknown command. Type t to tare.");
}

const unsigned long LID_MOVE_MS = 600;  // wait for the lid swing to finish
const unsigned long FLAG_MOVE_MS = 500; // wait for the flag swing to finish

void setLid(bool open) {
  static int lastLid = -1;
  if (lastLid == (int)open)
    return;
  lastLid = open;
  if (!lidServo.attached())
    lidServo.attach(LID_PIN, 500, 2400);
  lidServo.write(open ? LID_OPEN : LID_CLOSED);
  delay(LID_MOVE_MS);
  if (!open)
    lidServo.detach();
}

void setFlag(bool up) {
  static int lastFlag = -1;
  if (lastFlag == (int)up)
    return;
  lastFlag = up;
  if (!flagServo.attached())
    flagServo.attach(FLAG_PIN, 500, 2400);
  flagServo.write(up ? FLAG_UP : FLAG_DOWN);
  delay(FLAG_MOVE_MS);
  flagServo.detach();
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

  scale.begin(HX711_DOUT, HX711_SCK);
  scaleOk = scale.wait_ready_timeout(1000);
  if (!scaleOk) {
    Serial.println("HX711 not found.");
  } else {
    scale.set_scale(CALIBRATION_FACTOR_LC);
    scale.tare(10);
  }

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  lidServo.setPeriodHertz(50);
  lidServo.attach(LID_PIN, 500, 2400);

  flagServo.setPeriodHertz(50);
  flagServo.attach(FLAG_PIN, 500, 2400);

  setLid(true);
  setFlag(true);
  delay(400);
  setLid(false);
  setFlag(false);
}

void loop() {
  handleSerial();

  float hand = readCm(HAND_TRIG, HAND_ECHO) - CALIBRATION_FACTOR_HC;
  bool handDetected = (hand > 0 && hand <= HAND_CM);

  static unsigned long lastHandMs = 0;
  if (handDetected) {
    lastHandMs = millis();
  }
  bool lidOpen = handDetected || (millis() - lastHandMs < LID_CLOSE_DELAY_MS);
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

  Serial.printf(
      "hand: %.1f cm|lid: %d mm|weight: %.0f g|fill: %d%%|pkgs: %d|full: %d\n",
      hand, liveMm, weightG, fillPerc, packageCount, full);
  delay(100);
}