// Set this to the deployed backend URL before publishing the dashboard.
const CONFIGURED_API_BASE = 'http://localhost:8000';
const DEFAULT_MQTT_URL = 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt';
const SPARC_STORAGE_KEY = 'sparc_config_v1';

function isNativeAppRuntime() {
    const cap = window.Capacitor;
    if (!cap) return false;
    if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
    return Boolean(cap.isNative);
}

function readSavedSparcConfig() {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(SPARC_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function buildSparcConfig(savedOverride) {
    const savedConfig = savedOverride !== undefined ? savedOverride : readSavedSparcConfig();
    return window.SceneLogic.resolveRuntimeConfig({
        savedConfig,
        defaultConfig: {
            apiBase: CONFIGURED_API_BASE,
            localApiBase: 'http://localhost:8000',
            mqttUrl: DEFAULT_MQTT_URL,
            deviceId: 'nuel',
            logLimit: 30
        },
        localConfig: window.SPARC_LOCAL_CONFIG || {},
        isNativeApp: isNativeAppRuntime(),
        location: window.location
    });
}

window.SPARC_STORAGE_KEY = SPARC_STORAGE_KEY;
window.SPARC_IS_NATIVE = isNativeAppRuntime();
window.buildSparcConfig = buildSparcConfig;
window.SPARC_CONFIG = buildSparcConfig();
