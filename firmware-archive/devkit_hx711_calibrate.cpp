// HX711 load cell calibration (cleaned-up version of the template).
//
// How to use: copy this over src/main.cpp, upload, open the Serial Monitor at
// 115200 baud, then:
//   1. Keep the scale empty until it says "Tare done".
//   2. Put a known weight on it and type its weight in grams, then press Enter.
//   3. Copy the printed CALIBRATION_FACTOR into config.h.
//   4. Put your main code back in src/main.cpp (devkit1_4.cpp).
// The readings that follow are in grams, so you can check them with other weights.
#include <Arduino.h>
#include <HX711.h>

const int HX711_DOUT = 32;   // same pins as config.h
const int HX711_SCK  = 33;

HX711 scale;

void setup() {
  Serial.begin(115200);
  scale.begin(HX711_DOUT, HX711_SCK);

  if (!scale.wait_ready_timeout(2000)) {
    Serial.println("HX711 not found. Check wiring (DT, SCK, 3.3V, GND).");
    while (true) {
      delay(1000);
    }
  }

  scale.set_scale();   // factor 1, so readings are raw until you calibrate
  Serial.println("Remove everything from the scale. Taring in 5 seconds...");
  delay(5000);
  scale.tare(20);
  Serial.println("Tare done.");
  Serial.println("Place a known weight, then type its weight in grams + Enter.");
}

void loop() {
  if (scale.is_ready()) {
    Serial.printf("reading: %.1f\n", scale.get_units(10));
  } else {
    Serial.println("HX711 not found.");
  }

  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    float known = line.toFloat();

    if (known <= 0) {
      Serial.println("Type the known weight in grams, e.g. 500");
    } else {
      // The reading is still raw here (or from the previous calibration), so
      // convert it back to raw before dividing by the known weight.
      float raw = scale.get_units(20) * scale.get_scale();
      float factor = raw / known;
      scale.set_scale(factor);
      Serial.printf("\nCALIBRATION_FACTOR = %.2f   (put this in config.h)\n\n",
                    factor);
    }
  }

  delay(1000);
}
