#pragma once
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include "secrets.h"   // WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, MQTT_USER, MQTT_PASS

// config.h sudah di-include main.cpp sebelum mqtt.h, jadi TOPIC_TELEMETRY
// dan TOPIC_COMMAND tersedia di sini. Definisinya ada di main.cpp.
void onMqttMessage(const char *payload, unsigned int length);

static WiFiClientSecure espClient;
static PubSubClient client(espClient);
static unsigned long last_reconnect_time = 0;

static void mqttCallback(char *topic, byte *payload, unsigned int length) {
  onMqttMessage((const char *)payload, length);
}

inline void mqttBegin() {
  espClient.setInsecure();          // demo only, belum verifikasi cert
  espClient.setHandshakeTimeout(5); // detik
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  client.setServer(MQTT_HOST, MQTT_PORT);
  client.setCallback(mqttCallback);
  client.setBufferSize(512);
}

static void reconnect_nonblocking() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi offline. Trying to connect...");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  } else if (!client.connected()) {
    Serial.println("MQTT offline. Trying to connect...");
    String client_id = "esp32-sparc-" + WiFi.macAddress();
    if (client.connect(client_id.c_str(), MQTT_USER, MQTT_PASS)) {
      Serial.println("MQTT connected!");
      client.subscribe(TOPIC_COMMAND);
    } else {
      Serial.print("MQTT failed, rc=");
      Serial.println(client.state());
    }
  }
}

inline void mqttLoop() {
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED || !client.connected()) {
    if (now - last_reconnect_time >= 5000) {
      last_reconnect_time = now;
      reconnect_nonblocking();
    }
  } else {
    client.loop();
  }
}

inline bool mqttPublish(const char *topic, const char *payload) {
  return client.connected() && client.publish(topic, payload);
}

inline void mqttSetup() { mqttBegin(); }
inline bool mqttConnected() { return client.connected(); }