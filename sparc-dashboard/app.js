let CFG = window.SPARC_CONFIG || {};
let API_BASE = String(CFG.API_BASE !== undefined ? CFG.API_BASE : 'http://localhost:8000').replace(/\/+$/, '');
let TOPIC_TELEMETRY = CFG.TOPIC_TELEMETRY || 'sparc/nuel/telemetry';
let TOPIC_COMMAND = CFG.TOPIC_COMMAND || 'sparc/nuel/command';
const LOG_LIMIT = CFG.LOG_LIMIT || 30;
const DEVICE_OFFLINE_MS = 10000;

// Event yang disimpan backend (lihat docs/CONTRACT.md). TELEMETRY tidak disimpan.
const SAVED_EVENTS = [
    'PACKAGE_DEPOSITED', 'PACKAGE_REMOVED',
    'LOCKED', 'UNLOCK_KEYPAD', 'UNLOCK_DASHBOARD',
    'TAMPER_ALERT', 'PIN_WRONG'
];

const LABEL_KUNCI = { LOCKED: 'Terkunci', UNLOCKED: 'Terbuka' };
const LABEL_EVENT = {
    PACKAGE_DEPOSITED: 'Paket Masuk',
    PACKAGE_REMOVED: 'Paket Diambil',
    LOCKED: 'Dikunci',
    UNLOCK_KEYPAD: 'Dibuka via Keypad',
    UNLOCK_DASHBOARD: 'Dibuka via Dashboard',
    LOCK_CHANGED: 'Status Kunci (lama)', // baris lama sebelum kontrak diganti; firmware tidak mengirimnya lagi
    TAMPER_ALERT: 'Peringatan Tamper',
    PIN_WRONG: 'PIN Salah'
};

const LABEL_SUMBER = {
    LOCKED: 'Dikunci',
    UNLOCK_KEYPAD: 'Dibuka via Keypad',
    UNLOCK_DASHBOARD: 'Dibuka via Dashboard'
};

const mqttStatus = document.querySelector('#mqtt-status');
const deviceStatusEl = document.querySelector('#device-status');
const deviceStatusText = deviceStatusEl ? deviceStatusEl.querySelector('.device-status-text') : null;
const themeToggleBtn = document.querySelector('#theme-toggle');
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const tamperBannerEl = document.querySelector('#tamper-banner'); // bukan "tamperBanner": bentrok dengan fungsi global di scene-logic.js
const liveToastEl = document.querySelector('#live-toast');
const liveToastText = document.querySelector('#live-toast-text');
const filterEvent = document.querySelector('#filter-event');
const statusTeks = document.querySelector('#status-teks');
const valIsi = document.querySelector('#val-isi');
const barIsi = document.querySelector('#bar-isi');
const barIsiTrack = document.querySelector('#bar-isi-track');
const flagBadgeEl = document.querySelector('#flag-badge');
const valBerat = document.querySelector('#val-berat');
const weightDeltaEl = document.querySelector('#weight-delta');
const valPaket = document.querySelector('#val-paket');
const valKunci = document.querySelector('#val-kunci');
const lockPanelEl = document.querySelector('.lock-panel');
const lockSourceEl = document.querySelector('#lock-source');
const mobileLockSourceEl = document.querySelector('#mobile-lock-source');
const pinWrongBadgeEl = document.querySelector('#pin-wrong-badge');
const btnLock = document.querySelector('#btn-lock');
const btnUnlock = document.querySelector('#btn-unlock');
const btnFabLock = document.querySelector('#btn-fab-lock');
const btnTare = document.querySelector('#btn-tare');
const btnMute = document.querySelector('#btn-mute');
const logRows = document.querySelector('#log-rows');
const logEmptyEl = document.querySelector('#log-empty');
const homeRecentList = document.querySelector('#home-recent-list');

const controlButtons = [btnLock, btnUnlock, btnFabLock, btnTare, btnMute].filter(Boolean);

let semuaLogs = [];
let liveRecentLogs = [];
let timerMuatLog = null;
let timerToast = null;
let timerMobileLockSource = null;
let timerTareConfirm = null;
let tareConfirming = false;
let lastTelemetryAt = null;
let onlineSinceAt = null;
let pinWrongCount = 0;
let pendingLivePinWrong = false;
let previousWeightG = null;
let newestKnownLogId = null;
let highlightedLogId = null;

// Kontrak: tamper_alert boolean, tapi terima juga 0/1 dan "0"/"1"/"true"/"false".
function keBoolean(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v === 1;
    if (typeof v === 'string') return ['1', 'true'].includes(v.trim().toLowerCase());
    return false;
}

function labelKunci(status) {
    return LABEL_KUNCI[status] || status || '-';
}

// ----- Format Waktu WIB -----
const FORMAT_WIB = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
});

const FORMAT_JAM_WIB = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit', minute: '2-digit',
    hour12: false
});

function formatWaktu(w) {
    if (!w) return '-';
    const d = new Date(w);
    return isNaN(d) ? String(w) : `${FORMAT_WIB.format(d)} WIB`;
}

function formatJam(w) {
    if (!w) return '';
    const d = w instanceof Date ? w : new Date(w);
    return isNaN(d) ? '' : `${FORMAT_JAM_WIB.format(d).replace('.', ':')} WIB`;
}

// ----- Toggle Tema Light / Dark (Opsi C) -----
function terapkanTema(tema) {
    const aktif = tema === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = aktif;
    if (themeToggleBtn) {
        themeToggleBtn.setAttribute('aria-pressed', String(aktif === 'dark'));
    }
    if (themeColorMeta) {
        themeColorMeta.setAttribute('content', aktif === 'dark' ? '#0F172A' : '#E54335');
    }
    try {
        localStorage.setItem('sparc-theme', aktif);
    } catch (e) {}
}

terapkanTema(document.documentElement.dataset.theme || 'light');

if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
        const sekarang = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
        terapkanTema(sekarang === 'dark' ? 'light' : 'dark');
    });
}

// ----- Status Kunci, Sumber Buka, & PIN Salah -----
function tampilkanStatusKunci(status) {
    valKunci.textContent = labelKunci(status);
    valKunci.dataset.status = status || '';
    if (lockPanelEl) {
        lockPanelEl.classList.toggle('is-locked', status === 'LOCKED');
    }
    if (btnFabLock) {
        const locked = status === 'LOCKED';
        btnFabLock.dataset.status = locked ? 'LOCKED' : 'UNLOCKED';
        btnFabLock.setAttribute('aria-label', locked ? 'Kabinet Terkunci — Ketuk untuk Buka' : 'Kabinet Terbuka — Ketuk untuk Kunci');
    }
}

function tampilkanSumberKunci(eventType, waktu) {
    const label = LABEL_SUMBER[eventType];
    if (!label) {
        if (lockSourceEl) lockSourceEl.classList.add('hidden');
        if (mobileLockSourceEl) mobileLockSourceEl.classList.add('hidden');
        return;
    }
    const jam = formatJam(waktu);
    const teks = jam ? `${label} · ${jam}` : label;
    if (lockSourceEl) {
        lockSourceEl.textContent = teks;
        lockSourceEl.classList.remove('hidden');
    }
    if (mobileLockSourceEl) {
        mobileLockSourceEl.textContent = teks;
        mobileLockSourceEl.classList.remove('hidden');
        clearTimeout(timerMobileLockSource);
        timerMobileLockSource = setTimeout(() => {
            mobileLockSourceEl.classList.add('hidden');
        }, 4500);
    }
}

if (mobileLockSourceEl) {
    mobileLockSourceEl.addEventListener('click', () => {
        clearTimeout(timerMobileLockSource);
        mobileLockSourceEl.classList.add('hidden');
    });
}

function tampilkanPinSalah(jumlah) {
    pinWrongCount = Math.max(0, Number(jumlah) || 0);
    if (!pinWrongBadgeEl) return;
    pinWrongBadgeEl.textContent = `PIN salah: ${pinWrongCount}x`;
    pinWrongBadgeEl.classList.toggle('hidden', pinWrongCount === 0);
    pinWrongBadgeEl.classList.toggle('pill-danger', pinWrongCount > 0);
    pinWrongBadgeEl.classList.toggle('pill-muted', pinWrongCount === 0);
}

// Nilai awal sebelum ada data: anggap UNLOCKED sampai perangkat melapor.
tampilkanStatusKunci('UNLOCKED');

// ----- Toast Notifikasi Live -----
function tampilkanToast(pesan) {
    if (!liveToastEl || !liveToastText || !pesan) return;
    liveToastText.textContent = pesan;
    liveToastEl.classList.remove('hidden');
    clearTimeout(timerToast);
    timerToast = setTimeout(() => {
        liveToastEl.classList.add('hidden');
    }, 4500);
}

// ----- Heartbeat Status Perangkat ESP32 -----
function perbaruiStatusPerangkat() {
    if (!deviceStatusEl || !deviceStatusText) return;
    if (lastTelemetryAt === null) {
        deviceStatusEl.className = 'badge device-badge waiting';
        deviceStatusText.textContent = 'ESP32: Menunggu...';
        return;
    }
    const selisihMs = Date.now() - lastTelemetryAt;
    if (selisihMs <= DEVICE_OFFLINE_MS) {
        const detikOnline = onlineSinceAt ? Math.max(1, Math.floor((Date.now() - onlineSinceAt) / 1000)) : 1;
        deviceStatusEl.className = 'badge device-badge online';
        deviceStatusText.textContent = detikOnline < 3 ? `ESP32 Aktif · ${detikOnline} dtk lalu` : 'ESP32 Aktif';
    } else {
        onlineSinceAt = null;
        deviceStatusEl.className = 'badge device-badge offline';
        deviceStatusText.textContent = 'ESP32 Offline';
    }
}

setInterval(perbaruiStatusPerangkat, 1000);

function setTombolKontrolAktif(aktif) {
    for (const btn of controlButtons) {
        btn.disabled = !aktif;
    }
}

function getLocalNotifPlugin() {
    return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications
        ? window.Capacitor.Plugins.LocalNotifications
        : null;
}

const NOTIF_CHANNEL_ID = 'sparc-alerts';
let notifSiap = false;

async function siapkanNotifLokal() {
    const ln = getLocalNotifPlugin();
    if (!ln) return false;
    try {
        if (typeof ln.checkPermissions === 'function') {
            const perm = await ln.checkPermissions();
            if (perm.display !== 'granted' && typeof ln.requestPermissions === 'function') {
                const req = await ln.requestPermissions();
                if (req.display !== 'granted') return false;
            }
        } else if (typeof ln.requestPermissions === 'function') {
            const req = await ln.requestPermissions();
            if (req.display !== 'granted') return false;
        }
        if (typeof ln.createChannel === 'function') {
            await ln.createChannel({
                id: NOTIF_CHANNEL_ID,
                name: 'Peringatan SPARC',
                importance: 4,
                vibration: true
            });
        }
        notifSiap = true;
        return true;
    } catch (err) {
        console.warn('Inisialisasi notifikasi gagal:', err);
        return false;
    }
}

siapkanNotifLokal();

async function kirimNotifLokal(title, body) {
    const ln = getLocalNotifPlugin();
    if (!ln || typeof ln.schedule !== 'function') return;
    if (!notifSiap) {
        const ok = await siapkanNotifLokal();
        if (!ok) return;
    }
    ln.schedule({
        notifications: [{
            id: (Date.now() % 2147483647) || 1,
            title,
            body,
            channelId: NOTIF_CHANNEL_ID
        }]
    }).catch(err => console.warn('Notifikasi lokal gagal:', err));
}

setTombolKontrolAktif(false);

// ----- MQTT (real-time + perintah langsung ke broker) -----
let client = null;

function hubungkanMqtt(cfg) {
    if (client) {
        try { client.end(true); } catch (e) {}
        client = null;
    }
    setTombolKontrolAktif(false);
    if (cfg.needsSetup) {
        mqttStatus.textContent = 'MQTT: Perlu Setup';
        mqttStatus.className = 'badge offline';
        return;
    }

    mqttStatus.textContent = 'MQTT: Menghubungkan...';
    mqttStatus.className = 'badge offline';
    client = mqtt.connect(cfg.MQTT_URL || 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt', {
        clientId: 'sparc-dashboard-' + Math.random().toString(16).slice(2, 10),
        username: cfg.MQTT_USERNAME,
        password: cfg.MQTT_PASSWORD,
        reconnectPeriod: 3000
    });

    client.on('connect', () => {
        mqttStatus.textContent = 'MQTT: Terhubung';
        mqttStatus.className = 'badge online';
        setTombolKontrolAktif(true);
        client.subscribe(TOPIC_TELEMETRY);
    });

    client.on('close', () => {
        mqttStatus.textContent = 'MQTT: Terputus';
        mqttStatus.className = 'badge offline';
        setTombolKontrolAktif(false);
    });

    client.on('message', (topic, message) => {
        if (topic !== TOPIC_TELEMETRY) return;
        let data;
        try {
            data = JSON.parse(message.toString());
        } catch (e) {
        console.warn('Payload telemetri bukan JSON:', e);
        return;
    }
    if (!data || typeof data !== 'object') return;

    const now = Date.now();
    if (lastTelemetryAt === null || (now - lastTelemetryAt) > DEVICE_OFFLINE_MS || onlineSinceAt === null) {
        onlineSinceAt = now;
    }
    lastTelemetryAt = now;
    perbaruiStatusPerangkat();

    const isi = Math.min(100, Math.max(0, Number(data.isi_persen || 0)));
    const isiBulat = Math.round(isi);
    valIsi.textContent = `${isiBulat}%`;
    barIsi.style.width = `${isi}%`;
    barIsi.dataset.level = isi >= 80 ? 'full' : (isi >= 60 ? 'warn' : 'normal');
    if (barIsiTrack) barIsiTrack.setAttribute('aria-valuenow', String(isiBulat));
    if (flagBadgeEl) flagBadgeEl.classList.toggle('hidden', isi < 80);

    const beratBaru = Number(data.berat_g || 0);
    valBerat.textContent = `${beratBaru.toFixed(1)} g`;
    valPaket.textContent = String(data.jumlah_paket || 0);
    if (data.status_kunci) tampilkanStatusKunci(data.status_kunci);

    tamperBannerEl.classList.toggle('hidden', !keBoolean(data.tamper_alert));

    // Sumber buka/kunci live + counter PIN salah
    if (LABEL_SUMBER[data.event]) {
        tampilkanSumberKunci(data.event, new Date());
    }
    if (window.SceneLogic && typeof window.SceneLogic.pinCounter === 'function') {
        const nextPin = window.SceneLogic.pinCounter({ event: data.event, current: pinWrongCount });
        if (data.event === 'PIN_WRONG') pendingLivePinWrong = true;
        else if (data.event === 'UNLOCK_KEYPAD' || data.event === 'UNLOCK_DASHBOARD') pendingLivePinWrong = false;
        if (nextPin !== pinWrongCount) tampilkanPinSalah(nextPin);
    }

    // Toast & delta berat untuk event paket masuk / diambil
    if (data.event === 'PACKAGE_DEPOSITED' || data.event === 'PACKAGE_REMOVED') {
        const prev = previousWeightG !== null
            ? previousWeightG
            : (semuaLogs.length ? Number(semuaLogs[0].berat_g) : null);
        const deltaG = prev !== null && Number.isFinite(prev) ? beratBaru - prev : beratBaru;
        if (weightDeltaEl && Number.isFinite(deltaG) && Math.abs(deltaG) > 0.05) {
            const tanda = deltaG >= 0 ? '+' : '-';
            weightDeltaEl.textContent = `${tanda}${Math.abs(deltaG).toFixed(0)} g terakhir`;
            weightDeltaEl.classList.remove('hidden');
        }
        if (window.SceneLogic && typeof window.SceneLogic.toastFor === 'function') {
            const teksToast = window.SceneLogic.toastFor(data, prev);
            if (teksToast) {
                const tanda = deltaG >= 0 ? '+' : '-';
                const gramInfo = Number.isFinite(deltaG) ? ` (${tanda}${Math.abs(deltaG).toFixed(0)} g)` : '';
                tampilkanToast(`${teksToast}${gramInfo}`);
                if (data.event === 'PACKAGE_DEPOSITED') {
                    kirimNotifLokal('Paket Masuk ke SPARC', `${teksToast}${gramInfo}`);
                }
            } else if (data.event === 'PACKAGE_DEPOSITED') {
                kirimNotifLokal('Paket Masuk ke SPARC', 'Ada paket baru masuk ke kabinet.');
            }
        }
    }
    if (data.event === 'TAMPER_ALERT') {
        kirimNotifLokal('Peringatan Tamper SPARC!', 'Terdeteksi akses paksa pada kabinet terkunci.');
    }
    previousWeightG = beratBaru;

        // Hanya event yang tersimpan di DB yang perlu memicu muat ulang log & ringkasan Beranda.
        const disimpan = data.save_log !== undefined ? keBoolean(data.save_log) : SAVED_EVENTS.includes(data.event);
        if (disimpan) {
            liveRecentLogs.unshift({
                event_type: data.event,
                isi_persen: Math.round(isi),
                berat_g: beratBaru.toFixed(0),
                jumlah_paket: data.jumlah_paket || 0,
                status_kunci: data.status_kunci,
                waktu: new Date().toISOString()
            });
            liveRecentLogs = liveRecentLogs.slice(0, 3);
            renderRecentHome();
            clearTimeout(timerMuatLog);
            timerMuatLog = setTimeout(muatLogs, 1000);
        }
    });
}

hubungkanMqtt(CFG);

function kirimPerintah(cmd, pesanToast) {
    if (!client || !client.connected) {
        statusTeks.textContent = 'MQTT belum terhubung, perintah tidak terkirim.';
        tampilkanToast('MQTT belum terhubung, perintah tidak terkirim.');
        return false;
    }
    client.publish(TOPIC_COMMAND, JSON.stringify({ command: cmd }));
    if (pesanToast) tampilkanToast(pesanToast);
    return true;
}

btnLock.addEventListener('click', () => kirimPerintah('LOCK'));
btnUnlock.addEventListener('click', () => kirimPerintah('UNLOCK'));
if (btnFabLock) {
    btnFabLock.addEventListener('click', () => {
        const isLocked = valKunci.dataset.status === 'LOCKED';
        kirimPerintah(isLocked ? 'UNLOCK' : 'LOCK');
    });
}
btnMute.addEventListener('click', () => kirimPerintah('MUTE_ALARM', 'Perintah matikan alarm dikirim.'));

// Pengaman 2-tap untuk Tare supaya tidak tidak sengaja mereset berat & paket
function resetTombolTare() {
    tareConfirming = false;
    clearTimeout(timerTareConfirm);
    if (btnTare) {
        btnTare.textContent = 'Tare';
        btnTare.classList.remove('is-confirming');
    }
}

btnTare.addEventListener('click', () => {
    if (!tareConfirming) {
        tareConfirming = true;
        btnTare.textContent = 'Yakin reset?';
        btnTare.classList.add('is-confirming');
        clearTimeout(timerTareConfirm);
        timerTareConfirm = setTimeout(resetTombolTare, 3000);
        return;
    }
    resetTombolTare();
    if (weightDeltaEl) weightDeltaEl.classList.add('hidden');
    kirimPerintah('TARE', 'Perintah Tare dikirim.');
});

filterEvent.addEventListener('change', renderTabel);

const EVENT_ICON_SPEC = {
    PACKAGE_DEPOSITED: { cls: 'ev-in', svg: '<svg viewBox="0 0 24 24"><path d="M12 3v11M8 10l4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>' },
    PACKAGE_REMOVED: { cls: 'ev-out', svg: '<svg viewBox="0 0 24 24"><path d="M12 14V3M8 7l4-4 4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>' },
    LOCKED: { cls: 'ev-lock', svg: '<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' },
    UNLOCK_KEYPAD: { cls: 'ev-unlock', svg: '<svg viewBox="0 0 24 24"><path d="M6 5h.01M12 5h.01M18 5h.01M6 12h.01M12 12h.01M18 12h.01M6 19h.01M12 19h.01M18 19h.01" stroke-width="3"/></svg>' },
    UNLOCK_DASHBOARD: { cls: 'ev-unlock', svg: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>' },
    TAMPER_ALERT: { cls: 'ev-danger', svg: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18h.01"/></svg>' },
    PIN_WRONG: { cls: 'ev-danger', svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>' }
};

function buatIkonEvent(eventType) {
    const spec = EVENT_ICON_SPEC[eventType] || { cls: '', svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/></svg>' };
    const span = document.createElement('span');
    span.className = `ev-ico ${spec.cls}`.trim();
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = spec.svg;
    return span;
}

function renderRecentHome() {
    if (!homeRecentList) return;
    const sumber = semuaLogs.length ? semuaLogs.slice(0, 3) : liveRecentLogs.slice(0, 3);
    homeRecentList.replaceChildren();
    if (!sumber.length) {
        const li = document.createElement('li');
        li.className = 'recent-empty';
        li.textContent = API_BASE ? 'Belum ada aktivitas terbaru.' : 'Menunggu aktivitas live...';
        homeRecentList.append(li);
        return;
    }
    for (const row of sumber) {
        const li = document.createElement('li');
        li.className = 'recent-item';
        const main = document.createElement('div');
        main.className = 'recent-main';
        const title = document.createElement('strong');
        title.textContent = LABEL_EVENT[row.event_type] || row.event_type;
        const sub = document.createElement('span');
        sub.textContent = `${row.berat_g ?? 0} g · ${row.jumlah_paket ?? 0} paket · ${row.isi_persen ?? 0}%`;
        main.append(title, sub);
        const jam = document.createElement('span');
        jam.className = 'recent-time';
        jam.textContent = formatJam(row.waktu) || formatWaktu(row.waktu);
        li.append(buatIkonEvent(row.event_type), main, jam);
        homeRecentList.append(li);
    }
}

renderRecentHome();

// ----- Tabel log dari backend FastAPI -----
function renderTabel() {
    const dipilih = filterEvent.value;
    const hasil = dipilih ? semuaLogs.filter(row => row.event_type === dipilih) : semuaLogs;

    statusTeks.textContent = `Menampilkan ${hasil.length} catatan aktivitas.`;
    logRows.replaceChildren();
    renderRecentHome();

    if (logEmptyEl) {
        logEmptyEl.classList.toggle('hidden', hasil.length > 0);
    }

    for (const row of hasil) {
        const tr = document.createElement('tr');
        if (keBoolean(row.tamper_alert)) tr.classList.add('row-tamper');
        if (highlightedLogId !== null && Number(row.id) === Number(highlightedLogId)) {
            tr.classList.add('row-new');
        }
        tr.dataset.event = row.event_type || ''; // dipakai CSS untuk ikon baris

        const cols = [
            `#${row.id}`,
            LABEL_EVENT[row.event_type] || row.event_type,
            `${row.isi_persen}%`,
            `${row.berat_g} g`,
            row.jumlah_paket,
            labelKunci(row.status_kunci),
            formatWaktu(row.waktu)
        ];

        cols.forEach((val, idx) => {
            const td = document.createElement('td');
            if (idx === 1) {
                const wrap = document.createElement('span');
                wrap.className = 'cell-event';
                wrap.append(buatIkonEvent(row.event_type), document.createTextNode(String(val ?? '-')));
                td.append(wrap);
                if (highlightedLogId !== null && Number(row.id) === Number(highlightedLogId)) {
                    const badge = document.createElement('span');
                    badge.className = 'badge-new';
                    badge.textContent = 'BARU';
                    td.append(badge);
                }
            } else {
                td.textContent = String(val ?? '-');
            }
            tr.append(td);
        });
        logRows.append(tr);
    }
}

async function muatSumberKunciAwal() {
    if (!API_BASE) return;
    if (!window.SceneLogic || typeof window.SceneLogic.pickUnlockSource !== 'function') return;
    const types = ['LOCKED', 'UNLOCK_KEYPAD', 'UNLOCK_DASHBOARD'];
    try {
        const responses = await Promise.all(
            types.map(t =>
                fetch(`${API_BASE}/api/logs?event_type=${t}&limit=1`)
                    .then(r => (r.ok ? r.json() : null))
                    .catch(() => null)
            )
        );
        const latest = window.SceneLogic.pickUnlockSource(responses);
        if (latest) {
            tampilkanSumberKunci(latest.event_type, latest.waktu);
            if (latest.status_kunci && lastTelemetryAt === null) {
                tampilkanStatusKunci(latest.status_kunci);
            }
        }
    } catch (e) {
        // Non-kritis: sumber kunci tetap terisi saat event berikutnya masuk.
    }
}

async function muatLogs() {
    if (!API_BASE) {
        semuaLogs = [];
        renderTabel();
        statusTeks.textContent = 'Riwayat tidak tersedia (URL backend belum diatur).';
        return;
    }
    try {
        const res = await fetch(`${API_BASE}/api/logs?limit=${LOG_LIMIT}`);
        const json = await res.json();
        if (!res.ok || json.status !== 'ok') {
            statusTeks.textContent = 'Gagal memuat catatan aktivitas dari server.';
            return;
        }
        const rows = Array.isArray(json.data) ? json.data : [];
        const topId = rows.length ? Number(rows[0].id) : null;
        if (newestKnownLogId !== null && topId !== null && topId > newestKnownLogId) {
            highlightedLogId = topId;
        }
        if (topId !== null) newestKnownLogId = topId;

        semuaLogs = rows;
        if (window.SceneLogic && typeof window.SceneLogic.pinCounter === 'function') {
            const logPinCount = window.SceneLogic.pinCounter({ logs: semuaLogs });
            if (pendingLivePinWrong && logPinCount < pinWrongCount) {
                tampilkanPinSalah(pinWrongCount);
            } else {
                pendingLivePinWrong = false;
                tampilkanPinSalah(logPinCount);
            }
        }
        renderTabel();
    } catch (err) {
        statusTeks.textContent = 'Gagal memuat catatan aktivitas (backend tidak terjangkau).';
        console.error('Gagal memuat log:', err);
    }
}

// Muat log dan sumber buka kunci terakhir saat halaman dibuka.
muatLogs();
muatSumberKunciAwal();

// Resync log, status PIN salah, dan koneksi MQTT saat app/tab kembali aktif dari background.
function resyncSaatAktif() {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (client && !client.connected && !CFG.needsSetup && typeof client.reconnect === 'function') {
        try { client.reconnect(); } catch (e) {}
    }
    muatLogs();
    muatSumberKunciAwal();
}
document.addEventListener('visibilitychange', resyncSaatAktif);
document.addEventListener('resume', resyncSaatAktif);

// ----- Pengaturan Perangkat, Mobile Tabs, & QR Scanner -----
(function initSettingsModal() {
    const modal = document.getElementById('settings-modal');
    const form = document.getElementById('settings-form');
    const btnOpen = document.getElementById('btn-settings');
    const btnClose = document.getElementById('btn-cfg-close');
    const btnTest = document.getElementById('btn-cfg-test');
    const btnReset = document.getElementById('btn-cfg-reset');
    const btnQrApply = document.getElementById('btn-cfg-qr-apply');
    const btnQrScan = document.getElementById('btn-cfg-qr-scan');
    const titleEl = document.getElementById('settings-title');
    const statusEl = document.getElementById('cfg-status');
    const qrInput = document.getElementById('cfg-qr-input');
    const fUrl = document.getElementById('cfg-mqtt-url');
    const fUser = document.getElementById('cfg-mqtt-user');
    const fPass = document.getElementById('cfg-mqtt-pass');
    const fDev = document.getElementById('cfg-device-id');
    const fApi = document.getElementById('cfg-api-base');
    const previewEl = document.getElementById('cfg-topic-preview');
    const mobileTitleEl = document.getElementById('mobile-page-title');
    const tabButtons = document.querySelectorAll('#mobile-tabbar .tab-item');
    if (!modal || !form || !btnOpen) return;

    const storageKey = window.SPARC_STORAGE_KEY || 'sparc_config_v1';
    const TAB_TITLES = { home: 'Beranda', history: 'Riwayat', settings: 'Pengaturan' };

    function setMobileTab(tab) {
        const target = CFG.needsSetup ? 'settings' : (TAB_TITLES[tab] ? tab : 'home');
        document.body.dataset.mobileTab = target;
        if (mobileTitleEl) {
            mobileTitleEl.textContent = (target === 'settings' && CFG.needsSetup)
                ? 'Setup Perangkat'
                : TAB_TITLES[target];
        }
        tabButtons.forEach(btn => {
            const active = btn.dataset.tab === target;
            btn.classList.toggle('is-active', active);
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        });
        if (target === 'settings') isiFormDariConfig(CFG);
        if (target === 'history') {
            const act = document.querySelector('.activity');
            if (act) act.classList.add('is-expanded');
        }
    }

    function updateTopicPreview() {
        const clean = window.SceneLogic && window.SceneLogic.sanitizeDeviceId
            ? (window.SceneLogic.sanitizeDeviceId(fDev.value) || 'nuel')
            : (fDev.value.trim() || 'nuel');
        previewEl.textContent = `(sparc/${clean}/...)`;
    }

    function isiFormDariConfig(cfg) {
        fUrl.value = cfg.MQTT_URL || '';
        fUser.value = cfg.MQTT_USERNAME || '';
        fPass.value = cfg.MQTT_PASSWORD || '';
        fDev.value = cfg.deviceId || 'nuel';
        fApi.value = cfg.API_BASE || '';
        statusEl.textContent = '';
        updateTopicPreview();
    }

    function bukaModal(wajibSetup) {
        isiFormDariConfig(CFG);
        titleEl.textContent = wajibSetup ? 'Setup Perangkat' : 'Pengaturan Perangkat';
        btnClose.classList.toggle('hidden', Boolean(wajibSetup));
        if (window.matchMedia('(max-width: 767px)').matches) {
            setMobileTab('settings');
        } else {
            modal.classList.add('is-open');
        }
    }

    function tutupModal() {
        modal.classList.remove('is-open');
        if (window.matchMedia('(max-width: 767px)').matches && !CFG.needsSetup) {
            setMobileTab('home');
        }
    }

    function terapkanHasilQr(rawText) {
        const res = window.SceneLogic.parseSetupQr(rawText);
        if (!res.ok) {
            statusEl.textContent = res.error;
            return;
        }
        fUrl.value = res.config.mqttUrl;
        fUser.value = res.config.mqttUsername;
        fPass.value = res.config.mqttPassword;
        fDev.value = res.config.deviceId;
        fApi.value = res.config.apiBase;
        updateTopicPreview();
        statusEl.textContent = 'QR diterapkan. Klik Tes Koneksi atau Simpan.';
    }

    function terapkanConfigBaru(nextCfg) {
        CFG = nextCfg;
        window.SPARC_CONFIG = nextCfg;
        API_BASE = String(nextCfg.API_BASE || '').replace(/\/+$/, '');
        TOPIC_TELEMETRY = nextCfg.TOPIC_TELEMETRY;
        TOPIC_COMMAND = nextCfg.TOPIC_COMMAND;
        liveRecentLogs = [];
        semuaLogs = [];
        pendingLivePinWrong = false;
        renderRecentHome();
        hubungkanMqtt(nextCfg);
        muatLogs();
        muatSumberKunciAwal();
    }

    // Aktifkan tombol Scan QR kamera jika plugin MLKit tersedia di APK
    const qrPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.BarcodeScanner;
    if (btnQrScan && qrPlugin) {
        btnQrScan.classList.remove('hidden');
        btnQrScan.addEventListener('click', async () => {
            try {
                if (typeof qrPlugin.requestPermissions === 'function') {
                    const perm = await qrPlugin.requestPermissions();
                    if (perm && perm.camera && perm.camera !== 'granted' && perm.camera !== 'limited') {
                        statusEl.textContent = 'Izin kamera ditolak.';
                        return;
                    }
                }
                statusEl.textContent = 'Membuka kamera untuk scan QR...';
                const result = await qrPlugin.scan({ formats: ['QR_CODE'] });
                const first = result && Array.isArray(result.barcodes) ? result.barcodes[0] : null;
                const raw = first && (first.rawValue || first.displayValue);
                if (!raw) {
                    statusEl.textContent = 'QR tidak terbaca.';
                    return;
                }
                terapkanHasilQr(raw);
            } catch (err) {
                statusEl.textContent = `Scan QR dibatalkan/gagal: ${err && err.message ? err.message : 'error'}`;
            }
        });
    }

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => setMobileTab(btn.dataset.tab));
    });

    fDev.addEventListener('input', updateTopicPreview);
    btnOpen.addEventListener('click', () => bukaModal(CFG.needsSetup));
    btnClose.addEventListener('click', () => { if (!CFG.needsSetup) tutupModal(); });
    modal.addEventListener('click', e => {
        if (e.target === modal && !CFG.needsSetup) tutupModal();
    });

    btnQrApply.addEventListener('click', () => terapkanHasilQr(qrInput.value));

    btnTest.addEventListener('click', () => {
        const url = fUrl.value.trim();
        if (!/^wss?:\/\/\S+$/i.test(url) || !fUser.value.trim() || !fPass.value) {
            statusEl.textContent = 'Isi Broker URL (wss://), Username, dan Password dulu.';
            return;
        }
        statusEl.textContent = 'Menguji koneksi MQTT...';
        btnTest.disabled = true;
        const probe = mqtt.connect(url, {
            clientId: 'sparc-probe-' + Math.random().toString(16).slice(2, 8),
            username: fUser.value.trim(),
            password: fPass.value,
            reconnectPeriod: 0,
            connectTimeout: 6000
        });
        const selesai = pesan => {
            statusEl.textContent = pesan;
            btnTest.disabled = false;
            try { probe.end(true); } catch (e) {}
        };
        probe.on('connect', () => selesai('Koneksi MQTT berhasil!'));
        probe.on('error', err => selesai(`Gagal terhubung: ${err && err.message ? err.message : 'error'}`));
        setTimeout(() => { if (btnTest.disabled) selesai('Timeout: broker tidak merespons.'); }, 6500);
    });

    form.addEventListener('submit', e => {
        e.preventDefault();
        const deviceId = window.SceneLogic.sanitizeDeviceId(fDev.value);
        if (!deviceId) {
            statusEl.textContent = 'ID perangkat tidak valid (gunakan huruf, angka, - atau _).';
            return;
        }
        const payload = {
            mqttUrl: fUrl.value.trim(),
            mqttUsername: fUser.value.trim(),
            mqttPassword: fPass.value,
            deviceId,
            apiBase: fApi.value.trim().replace(/\/+$/, '')
        };
        try {
            localStorage.setItem(storageKey, JSON.stringify(payload));
        } catch (err) {
            statusEl.textContent = 'Gagal menyimpan ke penyimpanan lokal.';
            return;
        }
        terapkanConfigBaru(window.buildSparcConfig(payload));
        tutupModal();
        tampilkanToast('Pengaturan disimpan.');
    });

    btnReset.addEventListener('click', () => {
        try { localStorage.removeItem(storageKey); } catch (e) {}
        const nextCfg = window.buildSparcConfig(null);
        terapkanConfigBaru(nextCfg);
        isiFormDariConfig(nextCfg);
        if (nextCfg.needsSetup) {
            bukaModal(true);
            statusEl.textContent = 'Pengaturan direset. Silakan setup perangkat.';
        } else {
            tutupModal();
            tampilkanToast('Kembali ke pengaturan default.');
        }
    });

    setMobileTab(CFG.needsSetup ? 'settings' : 'home');
    if (CFG.needsSetup && !window.matchMedia('(max-width: 767px)').matches) {
        bukaModal(true);
    }
})();
