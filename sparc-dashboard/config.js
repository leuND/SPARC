// Konfigurasi dashboard SPARC. Ubah API_BASE ke URL backend produksi saat deploy
// (mis. 'https://sparc-backend.onrender.com'), tanpa garis miring di akhir.
window.SPARC_CONFIG = {
    API_BASE: 'http://localhost:8000',
    MQTT_URL: 'wss://broker.emqx.io:8084/mqtt',
    TOPIC_TELEMETRY: 'sparc/nuel/telemetry',
    TOPIC_COMMAND: 'sparc/nuel/command',
    LOG_LIMIT: 30
};
