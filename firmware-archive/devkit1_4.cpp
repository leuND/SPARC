#include "config.h"

Adafruit_SH1106G display(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);
bool oledOk = false;

// ---------- Distance Measurement Functions ----------

// Ultrasonic HC-SR04 for Hand Detection
float readCm(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  long duration = pulseIn(echoPin, HIGH, 30000);
  if (duration == 0) {
    return -1;
  }
  return duration * 0.0343 / 2.0;
}

// ---------- Weight (HX711 load cell) ----------

// Zero the scale and the package count. Do it with the box empty, lid closed.
void tareScale() {
  if (!scaleOk) {
    Serial.println("HX711 not found, cannot tare.");
    return;
  }
  scale.tare(10);   // average 10 readings as the new zero
  weightG = 0;
  countedG = 0;
  packageCount = 0;
  Serial.println("Scale tared: 0 g, 0 packages.");
}

// Takes one new sample whenever the HX711 has one (about 10 per second) and
// smooths it, so the loop never waits on the scale.
void updateWeight() {
  if (!scaleOk || !scale.is_ready()) {
    return;
  }
  float g = scale.get_units(1);
  weightG = 0.7 * weightG + 0.3 * g;
}

// Counts packages from the weight, using the same moment the VL53L0X is read:
// only while the lid is closed, and only after it has been closed for
// SETTLE_MS, so a hand pushing the parcel in doesn't disturb the reading.
void checkPackage(bool lidOpen) {
  static unsigned long closedSince = 0;

  if (!scaleOk || lidOpen) {
    closedSince = 0;
    return;
  }
  if (closedSince == 0) {
    closedSince = millis();
  }
  if (millis() - closedSince < SETTLE_MS) {
    return;
  }

  float delta = weightG - countedG;
  if (delta >= MIN_PACKAGE_G) {
    // Weight went up -> new package
    packageCount++;
    lastPackageG = delta;
    countedG = weightG;
    Serial.printf("Package #%d: +%.0f g, total %.0f g, fill %d%% (%d mm)\n",
                  packageCount, delta, weightG, fillPerc, fillMm);
  } else if (delta <= -MIN_PACKAGE_G) {
    // Weight went down -> something was taken out
    countedG = weightG;
    packageCount = (weightG < MIN_PACKAGE_G) ? 0 : max(packageCount - 1, 0);
    Serial.printf("Package removed: %.0f g, total %.0f g, %d package(s) left\n",
                  delta, weightG, packageCount);
  }
}

// ---------- Serial Monitor Commands (press Enter after typing) ----------
//   t         tare the scale (box empty, lid closed)
//   21, 15.5  (simulation only) set the fake VL53L0X distance, in cm
#ifdef SIMULATE_FILL
// The "reading" that readFillMm() returns, in mm. Starts at empty.
int simMm = EMPTY_MM;
#endif

void handleSerial() {
  if (!Serial.available()) {
    return;
  }

  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0) {
    return;
  }

  if (line == "t" || line == "T") {
    tareScale();
    return;
  }

#ifdef SIMULATE_FILL
  // Only accept digits and at most one '.', so typos aren't silently read as 0
  bool valid = true;
  int dots = 0;
  for (unsigned int i = 0; i < line.length(); i++) {
    if (line[i] == '.') {
      dots++;
    } else if (!isDigit(line[i])) {
      valid = false;
    }
  }
  if (!valid || dots > 1 || line == ".") {
    Serial.println("Type the distance in cm, e.g. 21 or 15.5");
    return;
  }

  float cm = line.toFloat();
  simMm = (int)(cm * 10);   // the sensor works in mm, the input is in cm
  Serial.printf("Distance set to %.1f cm (%d mm)\n", cm, simMm);
#else
  Serial.println("Unknown command. Type t to tare the scale.");
#endif
}

// VL53L0X Time-of-Flight Laser Sensor for Fill Measurement
int readFillMm() {
#ifdef SIMULATE_FILL
  return simMm;
#else
  if (!loxOk) {
    return -1;
  }
  VL53L0X_RangingMeasurementData_t measure;
  lox.rangingTest(&measure, false);
  if (measure.RangeStatus == 4) {
    return -1; // Out of range / error
  }
  return measure.RangeMilliMeter;
#endif
}

// Convert Millimeters to Fill Percentage (0% - 100%)
int toPercent(int mm) {
  if (mm < 0 || mm >= EMPTY_MM) {
    return 0;
  }
  int perc = (EMPTY_MM - mm) * 100 / (EMPTY_MM - TOP_MM);
  return constrain(perc, 0, 100);
}

// ---------- Actuator Control ----------
void setLid(bool open) { lidServo.write(open ? LID_OPEN : LID_CLOSED); }

void setFlag(bool up) { flagServo.write(up ? FLAG_UP : FLAG_DOWN); }

// // ---------- I2C Diagnostic Scanner ----------
// void scanI2CBus() {
//   Serial.println("--- Scanning I2C Bus ---");
//   byte count = 0;
//   for (byte address = 1; address < 127; address++) {
//     Wire.beginTransmission(address);
//     byte error = Wire.endTransmission();
//     if (error == 0) {
//       Serial.printf("  [OK] Found I2C device at address 0x%02X", address);
//       if (address == FILL_I2C_ADDR)
//         Serial.print(" (VL53L0X ToF Sensor)");
//       else if (address == OLED_I2C_ADDR)
//         Serial.print(" (SH1106 OLED Display)");
//       Serial.println();
//       count++;
//     }
//   }
//   if (count == 0) {
//     Serial.println(
//         "  [!] No I2C devices found! Check SDA/SCL wiring and power.");
//   } else {
//     Serial.printf("  Total %d device(s) found on I2C bus.\n", count);
//   }
//   Serial.println("------------------------");
// }

// ---------- Full-Screen Fill Level on OLED ----------
void updateOled(int perc, int mm, bool isFull, bool isLidOpen) {
  if (!oledOk)
    return;

  display.clearDisplay();

  // Fill the whole width; the height rises with the percentage
  int safePerc = constrain(perc, 0, 100);
  int fillHeight = map(safePerc, 0, 100, 0, OLED_HEIGHT);

  if (fillHeight > 0) {
    display.fillRect(0, OLED_HEIGHT - fillHeight, OLED_WIDTH, fillHeight,
                     SH110X_WHITE);
  }

  // Centered percentage. SH110X_INVERSE keeps it readable on both the white
  // fill and the black background.
  String percStr = String(safePerc) + "%";
  int textW = percStr.length() * 18; // Text size 3 is 18px wide per character
  int textH = 24;                    // Text size 3 is 24px tall
  int textX = (OLED_WIDTH - textW) / 2;
  int textY = (OLED_HEIGHT - textH) / 2;

  display.setTextSize(3);
  display.setTextColor(SH110X_INVERSE);
  display.setCursor(textX, textY);
  display.print(percStr);

  // Weight and package count along the top (INVERSE stays readable on the fill)
  display.setTextSize(1);
  display.setCursor(2, 2);
  if (scaleOk) {
    display.printf("%.0f g   %d pkg", fmaxf(weightG, 0.0f), packageCount);
  } else {
    display.print("no scale");
  }

  display.display();
}

// ---------- Main Setup ----------
void setup() {
  Serial.begin(115200);
  Serial.println("\n=== Smart Mail Box Starting ===");

  pinMode(HAND_TRIG, OUTPUT);
  pinMode(HAND_ECHO, INPUT);
  pinMode(FULL_LED, OUTPUT);

  // Initialize I2C on GPIO 21 (SDA) and GPIO 22 (SCL)
  Wire.begin(I2C_SDA, I2C_SCL);

  // Diagnostic I2C bus scan
  // scanI2CBus();

  // Initialize SH1106 OLED Display
  oledOk = display.begin(OLED_I2C_ADDR, true);
  if (!oledOk) {
    Serial.printf("SH1106 OLED not found at address 0x%02X!\n", OLED_I2C_ADDR);
  } else {
    Serial.println("SH1106 OLED initialized successfully.");
    display.clearDisplay();
    display.display();
  }

  // Initialize VL53L0X Time-of-Flight Sensor
#ifdef SIMULATE_FILL
  Serial.println("Fill sensor SIMULATED: type the distance in cm (e.g. 21) + Enter.");
#else
  loxOk = lox.begin(FILL_I2C_ADDR, false, &Wire);
  if (!loxOk) {
    Serial.printf("VL53L0X not found at address 0x%02X, fill level disabled\n",
                  FILL_I2C_ADDR);
  } else {
    Serial.println("VL53L0X ToF sensor initialized successfully.");
  }
#endif

  // Initialize HX711 load cell amplifier
  scale.begin(HX711_DOUT, HX711_SCK);
  scaleOk = scale.wait_ready_timeout(1000);
  if (!scaleOk) {
    Serial.println("HX711 not found, weight disabled. Check wiring and 3.3V.");
  } else {
    scale.set_scale(CALIBRATION_FACTOR);
    scale.tare(10);   // the box must be empty with the lid closed
    Serial.println("HX711 ready and tared. Type t to tare again.");
  }

  // Allocate PWM Timers for Servos on ESP32
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  lidServo.setPeriodHertz(50);
  lidServo.attach(LID_PIN, 500, 2400);

  flagServo.setPeriodHertz(50);
  flagServo.attach(FLAG_PIN, 500, 2400);

  // Startup test: brief wiggle of servos to verify power and movement
  Serial.println("Testing servos...");
  setLid(true);
  setFlag(true);
  delay(400);
  setLid(false);
  setFlag(false);
  Serial.println("Servos initialized. Entering main loop.");
}

// ---------- Main Loop ----------
void loop() {
  handleSerial();

  float hand = readCm(HAND_TRIG, HAND_ECHO);
  bool lidOpen = (hand > 0 && hand <= HAND_CM);
  setLid(lidOpen);

  if (!lidOpen) {
    fillMm = readFillMm();
    fillPerc = toPercent(fillMm);

    if (fillPerc >= FULL_ON) {
      full = true;
    } else if (fillPerc < FULL_OFF) {
      full = false;
    }
  }

  setFlag(full);
  digitalWrite(FULL_LED, full ? HIGH : LOW);

  updateWeight();
  checkPackage(lidOpen);

  // Update OLED display with the fill level, weight and package count
  updateOled(fillPerc, fillMm, full, lidOpen);

  Serial.printf("hand: %.1f cm   dist: %d mm   fill: %d%%   full: %d   "
                "weight: %.0f g   pkgs: %d\n",
                hand, fillMm, fillPerc, full, weightG, packageCount);
  delay(100);
}
