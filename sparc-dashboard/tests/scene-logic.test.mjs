import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const sceneLogic = require('../scene-logic.js');

test('pickApiBase uses the local backend for local and test hosts', () => {
    for (const hostname of ['localhost', '127.0.0.1', 'demo.test']) {
        assert.equal(
            sceneLogic.pickApiBase({ hostname, search: '' }, 'https://api.example.com'),
            'http://localhost:8000'
        );
    }
});

test('pickApiBase uses the configured backend for deployed hosts', () => {
    assert.equal(
        sceneLogic.pickApiBase(
            { hostname: 'dashboard.example.com', search: '' },
            'https://api.example.com/'
        ),
        'https://api.example.com'
    );
});

test('pickApiBase lets the api query parameter override either backend', () => {
    assert.equal(
        sceneLogic.pickApiBase(
            { hostname: 'localhost', search: '?api=https%3A%2F%2Ftunnel.example.com%2F' },
            'https://api.example.com'
        ),
        'https://tunnel.example.com'
    );
});

test('isStoredEvent follows save_log and excludes unsaved telemetry by default', () => {
    assert.equal(sceneLogic.isStoredEvent({ event: 'PACKAGE_DEPOSITED' }), true);
    assert.equal(sceneLogic.isStoredEvent({ event: 'TELEMETRY' }), false);
    assert.equal(sceneLogic.isStoredEvent({ event: 'TELEMETRY', save_log: true }), true);
    assert.equal(sceneLogic.isStoredEvent({ event: 'PACKAGE_DEPOSITED', save_log: false }), false);
    assert.equal(sceneLogic.isStoredEvent({ event: 'PACKAGE_DEPOSITED', save_log: '0' }), false);
});

test('tamperBanner accepts boolean, numeric, and string contract values', () => {
    for (const value of [true, 1, '1', 'true', ' TRUE ']) {
        assert.equal(sceneLogic.tamperBanner(value), true);
    }
    for (const value of [false, 0, '0', 'false', null]) {
        assert.equal(sceneLogic.tamperBanner(value), false);
    }
});

test('pickUnlockSource returns the row with the newest id', () => {
    const locked = { id: 8, event_type: 'LOCKED' };
    const keypad = { id: 11, event_type: 'UNLOCK_KEYPAD' };
    const dashboard = { id: 14, event_type: 'UNLOCK_DASHBOARD' };

    assert.equal(sceneLogic.pickUnlockSource([
        { status: 'ok', data: [locked] },
        { status: 'ok', data: [keypad] },
        { status: 'ok', data: [dashboard] }
    ]), dashboard);
});

test('pickUnlockSource returns null when responses fail or contain no matching rows', () => {
    assert.equal(sceneLogic.pickUnlockSource([
        { status: 'error', data: [{ id: 9, event_type: 'UNLOCK_KEYPAD' }] },
        { status: 'ok', data: [{ id: 12, event_type: 'PIN_WRONG' }] }
    ]), null);
});

test('pinCounter seeds from wrong-PIN rows after the newest unlock', () => {
    assert.equal(sceneLogic.pinCounter({ logs: [
        { id: 8, event_type: 'PIN_WRONG' },
        { id: 7, event_type: 'UNLOCK_KEYPAD' },
        { id: 6, event_type: 'PIN_WRONG' },
        { id: 5, event_type: 'UNLOCK_DASHBOARD' }
    ] }), 1);
});

test('pinCounter seeds all loaded wrong-PIN rows when there is no unlock', () => {
    assert.equal(sceneLogic.pinCounter({ logs: [
        { id: 8, event_type: 'PIN_WRONG' },
        { id: 7, event_type: 'PACKAGE_DEPOSITED' },
        { id: 6, event_type: 'PIN_WRONG' }
    ] }), 2);
});

test('pinCounter increments wrong PINs, resets on unlock, and preserves unrelated events', () => {
    assert.equal(sceneLogic.pinCounter({ event: 'PIN_WRONG', current: 2 }), 3);
    assert.equal(sceneLogic.pinCounter({ event: 'UNLOCK_DASHBOARD', current: 2 }), 0);
    assert.equal(sceneLogic.pinCounter({ event: 'TELEMETRY', current: 2 }), 2);
});

test('toastFor uses the total when there is no previous package weight', () => {
    assert.equal(
        sceneLogic.toastFor({ event: 'PACKAGE_DEPOSITED', berat_g: 1250 }),
        'Paket masuk, +1.3 kg'
    );
});

test('toastFor calculates package weight changes in kilograms', () => {
    assert.equal(
        sceneLogic.toastFor({ event: 'PACKAGE_DEPOSITED', berat_g: 1250 }, 250),
        'Paket masuk, +1.0 kg'
    );
    assert.equal(
        sceneLogic.toastFor({ event: 'PACKAGE_REMOVED', berat_g: 250 }, 1250),
        'Paket diambil, -1.0 kg'
    );
});

test('toastFor ignores non-package events and invalid weights', () => {
    assert.equal(sceneLogic.toastFor({ event: 'PIN_WRONG', berat_g: 1250 }), null);
    assert.equal(sceneLogic.toastFor({ event: 'PACKAGE_DEPOSITED', berat_g: 'not-a-number' }), null);
});

test('scene logic also exposes its browser global when CommonJS is unavailable', () => {
    const source = readFileSync(new URL('../scene-logic.js', import.meta.url), 'utf8');
    const browserContext = {};
    vm.runInNewContext(source, browserContext);

    assert.deepEqual(Object.keys(browserContext.SceneLogic).sort(), [
        'buildTopics',
        'isStoredEvent',
        'parseSetupQr',
        'pickApiBase',
        'pickUnlockSource',
        'pinCounter',
        'resolveRuntimeConfig',
        'sanitizeDeviceId',
        'tamperBanner',
        'toastFor'
    ]);
});

test('config uses SceneLogic to select the local API base', () => {
    const sceneSource = readFileSync(new URL('../scene-logic.js', import.meta.url), 'utf8');
    const configSource = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
    const browserContext = {
        URLSearchParams,
        location: { hostname: 'localhost', search: '' },
        SPARC_LOCAL_CONFIG: {
            MQTT_USERNAME: 'test-user',
            MQTT_PASSWORD: 'test-password'
        }
    };
    browserContext.window = browserContext;

    vm.runInNewContext(sceneSource, browserContext);
    vm.runInNewContext(configSource, browserContext);

    assert.equal(browserContext.SPARC_CONFIG.API_BASE, 'http://localhost:8000');
    assert.equal(
        browserContext.SPARC_CONFIG.MQTT_URL,
        'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt'
    );
    assert.equal(browserContext.SPARC_CONFIG.MQTT_USERNAME, 'test-user');
    assert.equal(browserContext.SPARC_CONFIG.MQTT_PASSWORD, 'test-password');
});

test('index loads scene logic before config and app', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const sceneLogicIndex = html.indexOf('<script src="scene-logic.js"></script>');
    const localConfigIndex = html.indexOf('<script src="config.local.js"></script>');
    const configIndex = html.indexOf('<script src="config.js"></script>');
    const appIndex = html.indexOf('<script src="app.js"></script>');

    assert.ok(sceneLogicIndex >= 0);
    assert.ok(sceneLogicIndex < configIndex);
    assert.ok(localConfigIndex > sceneLogicIndex);
    assert.ok(localConfigIndex < configIndex);
    assert.ok(configIndex < appIndex);
});

test('sanitizeDeviceId normalizes valid IDs and rejects MQTT wildcards/separators', () => {
    assert.equal(sceneLogic.sanitizeDeviceId('  SPARC-A1b2 '), 'sparc-a1b2');
    assert.equal(sceneLogic.sanitizeDeviceId('nuel_01'), 'nuel_01');
    assert.equal(sceneLogic.sanitizeDeviceId('sparc/nuel'), '');
    assert.equal(sceneLogic.sanitizeDeviceId('nuel+#'), '');
    assert.equal(sceneLogic.sanitizeDeviceId('   '), '');
});

test('pickApiBase avoids localhost fallback inside Capacitor native app', () => {
    const capLoc = { hostname: 'localhost', search: '' };
    assert.equal(
        sceneLogic.pickApiBase(capLoc, 'https://fallback.example', 'http://localhost:8000', { isNativeApp: true }),
        ''
    );
    assert.equal(
        sceneLogic.pickApiBase(capLoc, 'https://fallback.example', 'http://localhost:8000', {
            isNativeApp: true,
            savedApiBase: 'https://envshare.example/'
        }),
        'https://envshare.example'
    );
    assert.equal(
        sceneLogic.pickApiBase(
            { hostname: 'localhost', search: '?api=https://override.example/' },
            'https://fallback.example',
            'http://localhost:8000',
            { isNativeApp: true, savedApiBase: 'https://envshare.example/' }
        ),
        'https://override.example'
    );
});

test('resolveRuntimeConfig requires setup on native app when saved config is empty', () => {
    const res = sceneLogic.resolveRuntimeConfig({
        savedConfig: null,
        defaultConfig: { mqttUrl: 'wss://broker.example:8084/mqtt', apiBase: 'http://localhost:8000' },
        localConfig: { MQTT_USERNAME: 'secret', MQTT_PASSWORD: 'pw' },
        isNativeApp: true,
        location: { hostname: 'localhost', search: '' }
    });
    assert.equal(res.needsSetup, true);
    assert.equal(res.MQTT_USERNAME, '');
    assert.equal(res.MQTT_PASSWORD, '');
    assert.equal(res.API_BASE, '');
});

test('resolveRuntimeConfig uses saved config and derives topics from deviceId', () => {
    const res = sceneLogic.resolveRuntimeConfig({
        savedConfig: {
            mqttUrl: 'wss://custom.example:8084/mqtt',
            mqttUsername: 'u1',
            mqttPassword: 'p1',
            deviceId: 'SPARC-01',
            apiBase: 'https://api.example/'
        },
        defaultConfig: { mqttUrl: 'wss://default.example:8084/mqtt' },
        isNativeApp: true,
        location: { hostname: 'localhost', search: '' }
    });
    assert.equal(res.needsSetup, false);
    assert.equal(res.deviceId, 'sparc-01');
    assert.equal(res.TOPIC_TELEMETRY, 'sparc/sparc-01/telemetry');
    assert.equal(res.TOPIC_COMMAND, 'sparc/sparc-01/command');
    assert.equal(res.API_BASE, 'https://api.example');
});

test('parseSetupQr validates JSON, mqttUrl, credentials, and deviceId safely', () => {
    const valid = sceneLogic.parseSetupQr(JSON.stringify({
        v: 1,
        mqttUrl: 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt',
        mqttUsername: 'usr',
        mqttPassword: 'pwd',
        deviceId: 'Cabinet_1',
        apiBase: 'https://demo.envshare.dev/'
    }));
    assert.equal(valid.ok, true);
    assert.deepEqual(valid.config, {
        mqttUrl: 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt',
        mqttUsername: 'usr',
        mqttPassword: 'pwd',
        deviceId: 'cabinet_1',
        apiBase: 'https://demo.envshare.dev'
    });

    assert.equal(sceneLogic.parseSetupQr('not-json').ok, false);
    assert.equal(sceneLogic.parseSetupQr(JSON.stringify({ mqttUrl: 'http://bad', mqttUsername: 'u', mqttPassword: 'p', deviceId: 'a' })).ok, false);
    assert.equal(sceneLogic.parseSetupQr(JSON.stringify({ mqttUrl: 'wss://ok', mqttUsername: 'u', mqttPassword: 'p', deviceId: 'bad/id' })).ok, false);
});
