import json
import paho.mqtt.client as mqtt
import mysql.connector

# Konfigurasi Broker MQTT (samakan nanti dengan ESP32 & Web)
BROKER = "broker.emqx.io"
PORT = 1883
TOPIC_TELEMETRY = "sparc/nuel/telemetry"

# Konfigurasi MySQL XAMPP
DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "",
    "database": "sparc_db"
}

def simpan_ke_mysql(data):
    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor()
        sql = """
            INSERT INTO sparc_logs 
            (event_type, isi_persen, berat_g, jumlah_paket, status_kunci, tamper_alert)
            VALUES (%s, %s, %s, %s, %s, %s)
        """
        val = (
            data.get("event", "UPDATE"),
            float(data.get("isi_persen", 0)),
            float(data.get("berat_g", 0)),
            int(data.get("jumlah_paket", 0)),
            data.get("status_kunci", "TERBUKA"),
            int(data.get("tamper_alert", 0))
        )
        cursor.execute(sql, val)
        conn.commit()
        print(f"[DB SAVED] {val}")
    except Exception as e:
        print(f"[DB ERROR] {e}")
    finally:
        if conn.is_connected():
            cursor.close()
            conn.close()

def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"Terhubung ke Broker MQTT ({BROKER})! Subscribe ke: {TOPIC_TELEMETRY}")
    client.subscribe(TOPIC_TELEMETRY)

def on_message(client, userdata, msg):
    payload_str = msg.payload.decode("utf-8")
    print(f"\n[MQTT IN] {payload_str}")
    try:
        data = json.loads(payload_str)
        # Simpan ke MySQL hanya jika ada event penting (bukan ping rutin biasa)
        if data.get("save_log", True):
            simpan_ke_mysql(data)
    except json.JSONDecodeError:
        print("[WARNING] Format payload bukan JSON valid")

client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
client.on_connect = on_connect
client.on_message = on_message

client.connect(BROKER, PORT, 60)
client.loop_forever()