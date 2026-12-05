function normalizeBaseUrl(value) {
    return String(value || '').replace(/\/+$/, '');
}

function parseFlag(value) {
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === '1') return true;
    if (value === 0 || value === '0') return false;
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true') return true;
        if (normalized === 'false') return false;
    }
    return false;
}

function sanitizeDeviceId(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw || /[\/+#]/.test(raw)) return '';
    return raw.replace(/[^a-z0-9_-]/g, '');
}

function buildTopics(deviceId) {
    const cleanId = sanitizeDeviceId(deviceId) || 'nuel';
    return {
        telemetry: `sparc/${cleanId}/telemetry`,
        command: `sparc/${cleanId}/command`
    };
}

function pickApiBase(location, configuredBase, localBase = 'http://localhost:8000', options = {}) {
    const hostname = String(location && location.hostname || '').toLowerCase();
    const search = String(location && location.search || '');
    const override = new URLSearchParams(search).get('api');
    if (override) return normalizeBaseUrl(override);

    const savedApiBase = normalizeBaseUrl(options && options.savedApiBase);
    if (savedApiBase) return savedApiBase;

    if (options && options.isNativeApp) return '';

    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.test')) {
        return normalizeBaseUrl(localBase);
    }
    return normalizeBaseUrl(configuredBase || localBase);
}

function isValidMqttUrl(url) {
    return /^wss?:\/\/\S+$/i.test(String(url || '').trim());
}

function isCompleteSavedConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return false;
    return isValidMqttUrl(cfg.mqttUrl) &&
        String(cfg.mqttUsername || '').trim().length > 0 &&
        String(cfg.mqttPassword || '').length > 0 &&
        sanitizeDeviceId(cfg.deviceId).length > 0;
}

function resolveRuntimeConfig({
    savedConfig = null,
    defaultConfig = {},
    localConfig = {},
    isNativeApp = false,
    location = null
} = {}) {
    const apiBase = pickApiBase(
        location,
        defaultConfig.apiBase,
        defaultConfig.localApiBase || 'http://localhost:8000',
        { isNativeApp, savedApiBase: savedConfig && savedConfig.apiBase }
    );

    if (isCompleteSavedConfig(savedConfig)) {
        const deviceId = sanitizeDeviceId(savedConfig.deviceId);
        const topics = buildTopics(deviceId);
        return {
            needsSetup: false,
            deviceId,
            API_BASE: apiBase,
            MQTT_URL: String(savedConfig.mqttUrl).trim(),
            MQTT_USERNAME: String(savedConfig.mqttUsername).trim(),
            MQTT_PASSWORD: String(savedConfig.mqttPassword),
            TOPIC_TELEMETRY: topics.telemetry,
            TOPIC_COMMAND: topics.command,
            LOG_LIMIT: defaultConfig.logLimit || 30
        };
    }

    if (isNativeApp) {
        const deviceId = sanitizeDeviceId(defaultConfig.deviceId) || 'nuel';
        const topics = buildTopics(deviceId);
        return {
            needsSetup: true,
            deviceId,
            API_BASE: apiBase,
            MQTT_URL: String(defaultConfig.mqttUrl || '').trim(),
            MQTT_USERNAME: '',
            MQTT_PASSWORD: '',
            TOPIC_TELEMETRY: topics.telemetry,
            TOPIC_COMMAND: topics.command,
            LOG_LIMIT: defaultConfig.logLimit || 30
        };
    }

    const deviceId = sanitizeDeviceId(defaultConfig.deviceId) || 'nuel';
    const topics = buildTopics(deviceId);
    return {
        needsSetup: false,
        deviceId,
        API_BASE: apiBase,
        MQTT_URL: String(defaultConfig.mqttUrl || '').trim(),
        MQTT_USERNAME: String(localConfig && localConfig.MQTT_USERNAME || '').trim(),
        MQTT_PASSWORD: String(localConfig && localConfig.MQTT_PASSWORD || ''),
        TOPIC_TELEMETRY: defaultConfig.topicTelemetry || topics.telemetry,
        TOPIC_COMMAND: defaultConfig.topicCommand || topics.command,
        LOG_LIMIT: defaultConfig.logLimit || 30
    };
}

function parseSetupQr(rawText) {
    let data;
    try {
        data = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
    } catch {
        return { ok: false, error: 'Format QR bukan JSON yang valid.' };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, error: 'Payload QR tidak valid.' };
    }

    const mqttUrl = String(data.mqttUrl || '').trim();
    const mqttUsername = String(data.mqttUsername || '').trim();
    const mqttPassword = String(data.mqttPassword || '');
    const deviceId = sanitizeDeviceId(data.deviceId);
    const apiBase = normalizeBaseUrl(data.apiBase || '');

    if (!isValidMqttUrl(mqttUrl)) {
        return { ok: false, error: 'mqttUrl harus diawali wss:// atau ws://.' };
    }
    if (!mqttUsername || !mqttPassword) {
        return { ok: false, error: 'Username dan password MQTT wajib ada di QR.' };
    }
    if (!deviceId) {
        return { ok: false, error: 'deviceId tidak valid.' };
    }

    return {
        ok: true,
        config: { mqttUrl, mqttUsername, mqttPassword, deviceId, apiBase }
    };
}

function isStoredEvent(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (payload.save_log !== undefined && payload.save_log !== null) {
        return parseFlag(payload.save_log);
    }
    return payload.event !== 'TELEMETRY';
}

function tamperBanner(value) {
    return parseFlag(value);
}

function pickUnlockSource(responses) {
    if (!Array.isArray(responses)) return null;

    const unlockEvents = new Set(['LOCKED', 'UNLOCK_KEYPAD', 'UNLOCK_DASHBOARD']);
    const rows = responses.flatMap(response => {
        if (Array.isArray(response)) return response;
        if (response && response.status === 'ok' && Array.isArray(response.data)) {
            return response.data;
        }
        return [];
    });

    return rows
        .filter(row => row && unlockEvents.has(row.event_type) &&
            row.id !== undefined && row.id !== null && Number.isFinite(Number(row.id)))
        .reduce((latest, row) => (
            !latest || Number(row.id) > Number(latest.id) ? row : latest
        ), null);
}

function pinCounter({ logs = [], event, current = 0 } = {}) {
    if (event !== undefined && event !== null) {
        if (event === 'UNLOCK_KEYPAD' || event === 'UNLOCK_DASHBOARD') return 0;
        if (event === 'PIN_WRONG') return Math.max(0, Number(current) || 0) + 1;
        return Math.max(0, Number(current) || 0);
    }

    if (!Array.isArray(logs)) return 0;
    const unlockIds = logs
        .filter(row => row && (
            row.event_type === 'UNLOCK_KEYPAD' || row.event_type === 'UNLOCK_DASHBOARD'
        ))
        .map(row => Number(row.id))
        .filter(Number.isFinite);
    const newestUnlockId = unlockIds.length ? Math.max(...unlockIds) : null;

    return logs.filter(row => row && row.event_type === 'PIN_WRONG' &&
        (newestUnlockId === null || Number(row.id) > newestUnlockId)).length;
}

function toastFor(payload, previousPackageWeight) {
    if (!payload || typeof payload !== 'object') return null;
    const isDeposit = payload.event === 'PACKAGE_DEPOSITED';
    const isRemoval = payload.event === 'PACKAGE_REMOVED';
    if (!isDeposit && !isRemoval) return null;

    const weight = Number(payload.berat_g);
    const previous = previousPackageWeight === undefined || previousPackageWeight === null
        ? null
        : Number(previousPackageWeight);
    if (!Number.isFinite(weight) || (previous !== null && !Number.isFinite(previous))) {
        return null;
    }

    const delta = previous === null ? weight : weight - previous;
    const amountKg = (Math.abs(delta) / 1000).toFixed(1);
    return isDeposit
        ? `Paket masuk, +${amountKg} kg`
        : `Paket diambil, -${amountKg} kg`;
}

const sceneLogic = {
    sanitizeDeviceId,
    buildTopics,
    pickApiBase,
    resolveRuntimeConfig,
    parseSetupQr,
    isStoredEvent,
    tamperBanner,
    pickUnlockSource,
    pinCounter,
    toastFor
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = sceneLogic;
} else {
    globalThis.SceneLogic = sceneLogic;
}
