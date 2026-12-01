#pragma once
// ============================================================================
//  !!! TEMPORARY MQTT TRANSPORT - TO BE REPLACED BY TEAMMATE'S VERSION !!!
// ----------------------------------------------------------------------------
//  This whole file is a placeholder: WiFi + PubSubClient with a simple
//  "retry every N seconds" reconnect. The teammate's non-blocking reconnect
//  implementation should replace THIS FILE ONLY (main.cpp does not touch
//  PubSubClient/WiFi directly).
//
//  Contract that main.cpp relies on (keep these names/signatures):
//    void mqttSetup();                                   // call once in setup()
//    void mqttLoop();                                    // call every loop()
//    bool mqttConnected();                               // broker link is up
//    bool mqttPublish(const char *topic, const char *payload);
//    // implemented in main.cpp, called when a message arrives on TOPIC_COMMAND:
//    void onMqttMessage(const char *payload, unsigned int length);
//
//  The replacement must also (docs/CONTRACT.md):
//    - use a unique client ID: "sparc-esp32-<MAC>"
//    - re-subscribe to TOPIC_COMMAND on EVERY reconnect
//    - never block loop() for long (the lid/flag/sensors depend on it)
//
//  Known weak spots of this placeholder (why it should be replaced):
//    - PubSubClient::connect() still blocks up to the socket timeout (~2 s)
//      each time an attempt fails.
//    - Events published while disconnected are dropped (no queue).
//    - Plain TCP 1883, no auth/TLS (see TODOS.md "Broker security").
// ============================================================================
#include <PubSubClient.h>
#include <WiFi.h>

// Wi-Fi credentials: copy src/example_secrets.h to src/secrets.h (git-ignored)
// and fill it in. Without it we fall back to the Wokwi simulator network.
#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID "Wokwi-GUEST"
#define WIFI_PASSWORD ""
#endif
#ifndef MQTT_BROKER
#define MQTT_BROKER "broker.emqx.io"
#endif
#ifndef MQTT_PORT
#define MQTT_PORT 1883
#endif

// Implemented in main.cpp.
void onMqttMessage(const char *payload, unsigned int length);

static WiFiClient mqttNet;
static PubSubClient mqttClient(mqttNet);
static String mqttClientId;
static unsigned long mqttLastWifiTryMs = 0;
static unsigned long mqttLastTryMs = 0;
static const unsigned long MQTT_RETRY_MS = 5000;
static const unsigned long WIFI_RETRY_MS = 10000;

static void mqttCallback(char * /*topic*/, byte *payload, unsigned int length) {
  // PubSubClient does not null-terminate; copy into a local buffer.
  char buf[256];
  unsigned int n = length < sizeof(buf) - 1 ? length : sizeof(buf) - 1;
  memcpy(buf, payload, n);
  buf[n] = '\0';
  onMqttMessage(buf, n);
}

inline bool mqttConnected() { return mqttClient.connected(); }

inline void mqttSetup() {
  WiFi.mode(WIFI_STA); // before macAddress(), or older cores return 00:00..
  String mac = WiFi.macAddress();
  mac.replace(":", "");
  mqttClientId = "sparc-esp32-" + mac;

  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD); // returns immediately (non-blocking)
  mqttLastWifiTryMs = millis();

  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
  mqttClient.setBufferSize(512);
  mqttClient.setSocketTimeout(2); // seconds; bounds the blocking in connect()
  Serial.printf("[MQTT] client id %s, broker %s:%d\n", mqttClientId.c_str(),
                MQTT_BROKER, MQTT_PORT);
}

inline void mqttLoop() {
  unsigned long now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    if (now - mqttLastWifiTryMs >= WIFI_RETRY_MS) {
      mqttLastWifiTryMs = now;
      Serial.println("[MQTT] WiFi down, retrying...");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return;
  }

  if (!mqttClient.connected()) {
    if (now - mqttLastTryMs >= MQTT_RETRY_MS) {
      mqttLastTryMs = now;
      Serial.print("[MQTT] connecting... ");
      if (mqttClient.connect(mqttClientId.c_str())) {
        Serial.println("ok");
        mqttClient.subscribe(TOPIC_COMMAND); // re-subscribe on every reconnect
      } else {
        Serial.printf("failed, rc=%d\n", mqttClient.state());
      }
    }
    return;
  }

  mqttClient.loop();
}

inline bool mqttPublish(const char *topic, const char *payload) {
  if (!mqttClient.connected())
    return false;
  return mqttClient.publish(topic, payload);
}
