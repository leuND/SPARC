#pragma once
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
#include <Adafruit_VL53L0X.h>
#include <Arduino.h>
#include <ESP32Servo.h>
#include <HX711.h>
#include <SPI.h>
#include <Wire.h>

const int HAND_TRIG = 13;  // HC-SR04 Trigger (Hand detection)
const int HAND_ECHO = 14;  // HC-SR04 Echo
const int I2C_SDA = 21;    // Dedicated I2C SDA (OLED & VL53L0X)
const int I2C_SCL = 22;    // Dedicated I2C SCL (OLED & VL53L0X)
const int HX711_DOUT = 32; // HX711 data (DT)
const int HX711_SCK = 33;  // HX711 clock (SCK)
const int LID_PIN = 4;     // Lid Servo
const int FLAG_PIN = 16;   // Flag Servo
byte KEYPAD_ROW_PINS[4] = {25, 26, 27, 5};  // Keypad Baris 1-4 (pin 8-5)
byte KEYPAD_COL_PINS[4] = {17, 18, 19, 23}; // Keypad Kolom 1-4 (pin 4-1)

// ---------- I2C & OLED Settings ----------
const int FILL_I2C_ADDR = 0x29; // VL53L0X default I2C address
const int OLED_I2C_ADDR = 0x3C; // OLED default I2C address
const int OLED_WIDTH = 128;     // OLED width in pixels
const int OLED_HEIGHT = 64;     // OLED height in pixels
const int OLED_RESET = -1;      // OLED reset pin

// ---------- Configurations ----------
const int LID_CLOSED = 175; // reversed: servo moves down as angle increases
const int LID_OPEN = 60;
const int FLAG_DOWN = 0;
const int FLAG_UP = 90;

const float HAND_CM = 15;
const int EMPTY_MM = 210; // TODO: re-measure with the new VL calibration
const int TOP_MM = 50;    // TODO: re-measure with the new VL calibration
const int FULL_ON = 80;
const int FULL_OFF = 75;
const float CALIBRATION_FACTOR_HC = 0.7;     // HC-SR04 calibration factor
const float VL_SLOPE = 1.0749;      // VL53L0X: actual_mm = raw * slope + intercept
const float VL_INTERCEPT = -26.53  ;
const float CALIBRATION_FACTOR_LC = -130.51; // Loadcell calibration factor
const float MIN_PACKAGE_G = 20; // weight change that counts as a package
const float MAX_WEIGHT_G = 500; // weight (g) at which box is considered 100% full
const unsigned long SETTLE_MS = 2000; // lid closed this long before weighing
const unsigned long LID_CLOSE_DELAY_MS =
    5000; // keep lid open this long after hand leaves

// ---------- Simulation ----------
// 1 = estimate package weight from ToF changes; serial commands remain available
// ("+100", "-100", "r"). 0 = use the real HX711.
#define SIMULATE_LOADCELL 1
const float SIMULATED_PACKAGE_WEIGHT_G = 100.0f;

// ---------- Timing ----------
const unsigned long SENSOR_TICK_MS = 100; // sensors + OLED refresh period
const unsigned long DEBUG_PRINT_MS = 500; // serial status line period
const unsigned long LID_MOVE_MS = 600;    // lid swing time (non-blocking)
const unsigned long FLAG_MOVE_MS = 500;   // flag swing time (non-blocking)

// ---------- MQTT topics / timing (see docs/CONTRACT.md) ----------
const char TOPIC_TELEMETRY[] = "sparc/nuel/telemetry";
const char TOPIC_COMMAND[] = "sparc/nuel/command";
const unsigned long TELEMETRY_MS = 2000; // periodic TELEMETRY event

Servo lidServo;
Servo flagServo;
Adafruit_VL53L0X lox = Adafruit_VL53L0X();
bool loxOk = false;

bool full = false;
int fillMm = -1;
int fillPerc = 0;

HX711 scale;
bool scaleOk = false;
float weightG = 0;      // smoothed weight in the box, in grams
float countedG = 0;     // weight already accounted for by counted packages
float lastPackageG = 0; // weight of the most recent package
int packageCount = 0;

// Logical lock state (dashboard LOCK / UNLOCK). While locked the lid stays shut.
bool locked = false;
// Tamper latch (CONTRACT.md "Siklus alarm tamper"). Nothing triggers it yet:
// there is no tamper sensor / keypad / buzzer wired up. MUTE_ALARM clears it.
bool tamperAlert = false;

#if SIMULATE_LOADCELL
float simWeightG = 0; // simulated weight, changed via serial commands
#endif
