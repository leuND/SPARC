"""Uji E2E: publish ke broker lalu cek hasil lewat REST API backend yang sedang jalan.

Pakai:  python scripts/e2e_mqtt.py [http://localhost:8000]

Semua data uji memakai event_type CC_TEST. Hapus setelahnya dengan:
    DELETE FROM sparc_logs WHERE event_type = 'CC_TEST';
"""

import json
import os
import secrets
import sys
import time
import urllib.request

import paho.mqtt.client as mqtt
from dotenv import load_dotenv

load_dotenv()

API = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
BROKER = os.getenv("MQTT_BROKER", "broker.emqx.io")
TLS = os.getenv("MQTT_TLS", "false").strip().lower() in ("1", "true", "yes", "on")
PORT = int(os.getenv("MQTT_PORT") or (8883 if TLS else 1883))
USERNAME = os.getenv("MQTT_USERNAME") or None
PASSWORD = os.getenv("MQTT_PASSWORD") or None
CA_CERTS = os.getenv("MQTT_CA_CERTS") or None
TOPIC = os.getenv("MQTT_TOPIC_TELEMETRY", "sparc/nuel/telemetry")


def get(path):
    with urllib.request.urlopen(API + path, timeout=30) as r:
        return json.loads(r.read())


def count(event_type):
    return get(f"/api/logs?event_type={event_type}&limit=200")["count"]


def main():
    marker = secrets.randbelow(900) + 100  # berat unik untuk identifikasi baris uji
    base = {"isi_persen": 12, "berat_g": marker, "jumlah_paket": 1,
            "status_kunci": "UNLOCKED", "tamper_alert": "0"}

    before_cc = count("CC_TEST")
    before_all = get("/api/logs?limit=200")["count"]

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"sparc-e2e-{secrets.token_hex(4)}")
    if USERNAME:
        c.username_pw_set(USERNAME, PASSWORD)
    if TLS:
        c.tls_set(ca_certs=CA_CERTS)
    c.connect(BROKER, PORT, 30)
    c.loop_start()
    msgs = [
        ("TELEMETRY (tidak boleh tersimpan)", json.dumps({**base, "event": "TELEMETRY"})),
        ("bukan JSON", "ini bukan json {{{"),
        ("JSON skema salah", json.dumps({**base, "event": "CC_TEST", "status_kunci": "TERBUKA", "save_log": True})),
        ("biner", b"\xff\xfe\x00\x01"),
        ("CC_TEST save_log=true (harus tersimpan)", json.dumps({**base, "event": "CC_TEST", "save_log": True})),
    ]
    for label, payload in msgs:
        c.publish(TOPIC, payload, qos=1).wait_for_publish(10)
        print(f"published: {label}")
    time.sleep(6)
    c.loop_stop()
    c.disconnect()

    health = get("/")
    after_cc = get("/api/logs?event_type=CC_TEST&limit=200")
    after_tel = count("TELEMETRY")
    ours = [r for r in after_cc["data"] if float(r["berat_g"]) == marker]

    results = {
        "server_hidup": health["status"] == "online",
        "mqtt_connected": health["mqtt_connected"],
        "cc_test_bertambah_1": after_cc["count"] == before_cc + 1 and len(ours) == 1,
        "cc_test_tamper_false": bool(ours) and ours[0]["tamper_alert"] is False,
        "telemetry_tidak_tersimpan": not any(float(r["berat_g"]) == marker
                                             for r in get("/api/logs?event_type=TELEMETRY&limit=200")["data"]),
        "total_baris_naik_1": get("/api/logs?limit=200")["count"] == min(200, before_all + 1),
    }
    print(json.dumps({"marker_berat_g": marker, "telemetry_rows": after_tel, **results}, indent=2))
    sys.exit(0 if all(results.values()) else 1)


if __name__ == "__main__":
    main()
