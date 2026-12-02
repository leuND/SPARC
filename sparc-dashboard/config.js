// Set this to the deployed backend URL before publishing the dashboard.
const CONFIGURED_API_BASE = 'http://localhost:8000';

// Nilai rahasia (URL broker + user/pass MQTT) dibaca dari config.local.js yang
// TIDAK di-commit. Lihat config.local.example.js.
const LOCAL = window.SPARC_LOCAL || {};

window.SPARC_CONFIG = {
    API_BASE: window.SceneLogic.pickApiBase(window.location, CONFIGURED_API_BASE),
    MQTT_URL: LOCAL.MQTT_URL || 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt',
    MQTT_USERNAME: LOCAL.MQTT_USERNAME || '',
    MQTT_PASSWORD: LOCAL.MQTT_PASSWORD || '',
    TOPIC_TELEMETRY: 'sparc/nuel/telemetry',
    TOPIC_COMMAND: 'sparc/nuel/command',
    LOG_LIMIT: 30
};

if (!window.SPARC_CONFIG.MQTT_PASSWORD) {
    console.warn('config.local.js tidak ada / MQTT_PASSWORD kosong: broker EMQX akan menolak koneksi.');
}
