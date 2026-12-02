// Set this to the deployed backend URL before publishing the dashboard.
const CONFIGURED_API_BASE = 'http://localhost:8000';

window.SPARC_CONFIG = {
    API_BASE: window.SceneLogic.pickApiBase(window.location, CONFIGURED_API_BASE),
    MQTT_URL: 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt',
    MQTT_USERNAME: (window.SPARC_LOCAL_CONFIG || {}).MQTT_USERNAME || '',
    MQTT_PASSWORD: (window.SPARC_LOCAL_CONFIG || {}).MQTT_PASSWORD || '',
    TOPIC_TELEMETRY: 'sparc/nuel/telemetry',
    TOPIC_COMMAND: 'sparc/nuel/command',
    LOG_LIMIT: 30
};
