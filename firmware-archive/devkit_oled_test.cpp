// OLED-only test of the friend's air-quality screens, for a 1.3" SH1106.
// WiFi / MQTT / SGP30 are removed: the readings below are fake.
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
#include <Arduino.h>
#include <Wire.h>

#define OLED_W    128
#define OLED_H    64
#define OLED_ADDR 0x3C
#define LED_PIN   2

Adafruit_SH1106G display(OLED_W, OLED_H, &Wire, -1);

uint16_t tvoc = 0, eco2 = 400;
const char* statusUdara = "PEMANASAN";
bool deviceOn = true;

unsigned long lastRead = 0, lastToggle = 0;

const char* getStatus(uint16_t t, uint16_t c) {
  if (millis() < 5000) return "PEMANASAN";  // shortened warm-up for testing
  if (t > 660 || c > 1500) return "BURUK";
  if (t > 220 || c > 800)  return "SEDANG";
  return "BAIK";
}

void tampilOLED() {
  display.clearDisplay();
  display.setTextColor(SH110X_WHITE);

  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("Kualitas Udara");
  display.setCursor(100, 0);
  display.print("----");   // original shows "WiFi" when MQTT is connected

  display.setCursor(0, 14);
  display.print("TVOC: ");
  display.print(tvoc);
  display.print(" ppb");

  display.setCursor(0, 26);
  display.print("eCO2: ");
  display.print(eco2);
  display.print(" ppm");

  display.setTextSize(2);
  display.setCursor(0, 44);
  display.print(statusUdara);
  display.display();
}

void tampilOff() {
  display.clearDisplay();
  display.setTextColor(SH110X_WHITE);
  display.setTextSize(2);
  display.setCursor(10, 14);
  display.print("ALAT OFF");
  display.setTextSize(1);
  display.setCursor(10, 40);
  display.print("Nyalakan dari web");
  display.display();
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  Wire.begin(21, 22);

  if (!display.begin(OLED_ADDR, true)) {
    Serial.println("OLED tidak terdeteksi!");
    while (true) delay(1000);
  }
  display.clearDisplay();
  display.setTextColor(SH110X_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("Memulai...");
  display.display();
  delay(1000);
}

void loop() {
  unsigned long now = millis();

  // Switch between the normal screen (8 s) and the OFF screen (3 s)
  if (now - lastToggle >= (deviceOn ? 8000UL : 3000UL)) {
    lastToggle = now;
    deviceOn = !deviceOn;
    digitalWrite(LED_PIN, deviceOn ? HIGH : LOW);
  }

  if (now - lastRead >= 1000) {
    lastRead = now;
    if (deviceOn) {
      // Fake sensor values drifting up and down
      tvoc = constrain((int)tvoc + random(-60, 90), 0, 1000);
      eco2 = constrain((int)eco2 + random(-100, 150), 400, 2000);
      statusUdara = getStatus(tvoc, eco2);
      tampilOLED();
    } else {
      tampilOff();
    }
  }
}
