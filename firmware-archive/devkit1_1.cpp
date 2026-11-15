#include "config.h"
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_VL53L0X.h>
#include <Arduino.h>
#include <ESP32Servo.h>
#include <Wire.h>

Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);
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

// VL53L0X Time-of-Flight Laser Sensor for Fill Measurement
int readFillMm() {
#ifdef SIMULATE_FILL
  // Fake reading: random walk between TOP_MM and EMPTY_MM
  static int simMm = EMPTY_MM;
  simMm = constrain(simMm + random(-8, 8), TOP_MM, EMPTY_MM);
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
//         Serial.print(" (SSD1306 OLED Display)");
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

// ---------- Progressive Battery Fill on OLED ----------
void updateOled(int perc, int mm, bool isFull, bool isLidOpen) {
  if (!oledOk)
    return;

  display.clearDisplay();

  // 1. Battery Top Terminal
  display.fillRoundRect(52, 1, 24, 4, 2, SSD1306_WHITE);

  // 2. Battery Outer Case (Double border for crisp appearance)
  display.drawRoundRect(14, 5, 100, 57, 4, SSD1306_WHITE);
  display.drawRoundRect(15, 6, 98, 55, 3, SSD1306_WHITE);

  // 3. Side Level Tick Marks (0%, 25%, 50%, 75%, 100%)
  // Left side
  display.drawFastHLine(8, 9, 5, SSD1306_WHITE);  // 100%
  display.drawFastHLine(9, 21, 4, SSD1306_WHITE); // 75%
  display.drawFastHLine(8, 33, 5, SSD1306_WHITE); // 50%
  display.drawFastHLine(9, 45, 4, SSD1306_WHITE); // 25%
  display.drawFastHLine(8, 57, 5, SSD1306_WHITE); // 0%

  // Right side
  display.drawFastHLine(115, 9, 5, SSD1306_WHITE);  // 100%
  display.drawFastHLine(115, 21, 4, SSD1306_WHITE); // 75%
  display.drawFastHLine(115, 33, 5, SSD1306_WHITE); // 50%
  display.drawFastHLine(115, 45, 4, SSD1306_WHITE); // 25%
  display.drawFastHLine(115, 57, 5, SSD1306_WHITE); // 0%

  // 4. Progressive Battery Fill going UP from bottom
  const int innerX = 18;
  const int innerW = 92;
  const int innerH = 49;
  const int innerBottom = 58;

  int safePerc = constrain(perc, 0, 100);
  int fillHeight = map(safePerc, 0, 100, 0, innerH);

  if (fillHeight > 0) {
    int fillY = innerBottom - fillHeight;
    display.fillRect(innerX, fillY, innerW, fillHeight, SSD1306_WHITE);
  }

  // 5. Center Readable Percentage
  // SSD1306_INVERSE ensures pixels invert automatically (white on black, black
  // on white)
  String percStr = String(safePerc) + "%";
  int textW = percStr.length() * 18; // Text size 3 is 18px wide per character
  int textH = 24;                    // Text size 3 is 24px tall
  int textX = (OLED_WIDTH - textW) / 2;
  int textY = (OLED_HEIGHT - textH) / 2 + 1; // Centered at Y=21

  display.setTextSize(3);
  display.setTextColor(SSD1306_INVERSE);
  display.setCursor(textX, textY);
  display.print(percStr);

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

  // Initialize SSD1306 OLED Display
  oledOk = display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR);
  if (!oledOk) {
    Serial.printf("SSD1306 OLED not found at address 0x%02X!\n", OLED_I2C_ADDR);
  } else {
    Serial.println("SSD1306 OLED initialized successfully.");
    display.clearDisplay();
    display.display();
  }

  // Initialize VL53L0X Time-of-Flight Sensor
#ifdef SIMULATE_FILL
  Serial.println("Fill sensor SIMULATED (random readings).");
#else
  loxOk = lox.begin(FILL_I2C_ADDR, false, &Wire);
  if (!loxOk) {
    Serial.printf("VL53L0X not found at address 0x%02X, fill level disabled
",
                  FILL_I2C_ADDR);
  } else {
    Serial.println("VL53L0X ToF sensor initialized successfully.");
  }
#endif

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

  // Update OLED display with battery graphic and percentage
  updateOled(fillPerc, fillMm, full, lidOpen);

  Serial.printf("hand: %.1f cm   dist: %d mm   fill: %d%%   full: %d\n", hand,
                fillMm, fillPerc, full);
  delay(100);
}
