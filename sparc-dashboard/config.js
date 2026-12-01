// Set this to the deployed backend URL before publishing the dashboard.
const CONFIGURED_API_BASE = 'http://localhost:8000';

window.SPARC_CONFIG = {
    API_BASE: window.SceneLogic.pickApiBase(window.location, CONFIGURED_API_BASE),
    MQTT_URL: 'wss://broker.emqx.io:8084/mqtt',
    TOPIC_TELEMETRY: 'sparc/nuel/telemetry',
    TOPIC_COMMAND: 'sparc/nuel/command',
    LOG_LIMIT: 30
};
