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

function pickApiBase(location, configuredBase, localBase = 'http://localhost:8000') {
    const hostname = String(location && location.hostname || '').toLowerCase();
    const search = String(location && location.search || '');
    const override = new URLSearchParams(search).get('api');
    if (override) return normalizeBaseUrl(override);

    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.test')) {
        return normalizeBaseUrl(localBase);
    }
    return normalizeBaseUrl(configuredBase || localBase);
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
    pickApiBase,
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
