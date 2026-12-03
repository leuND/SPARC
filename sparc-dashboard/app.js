const CFG = window.SPARC_CONFIG || {};
const API_BASE = (CFG.API_BASE || 'http://localhost:8000').replace(/\/+$/, '');
const TOPIC_TELEMETRY = CFG.TOPIC_TELEMETRY || 'sparc/nuel/telemetry';
const TOPIC_COMMAND = CFG.TOPIC_COMMAND || 'sparc/nuel/command';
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
const pinWrongBadgeEl = document.querySelector('#pin-wrong-badge');
const btnLock = document.querySelector('#btn-lock');
const btnUnlock = document.querySelector('#btn-unlock');
const btnTare = document.querySelector('#btn-tare');
const btnMute = document.querySelector('#btn-mute');
const logRows = document.querySelector('#log-rows');
const logEmptyEl = document.querySelector('#log-empty');

const controlButtons = [btnLock, btnUnlock, btnTare, btnMute].filter(Boolean);

let semuaLogs = [];
let timerMuatLog = null;
let timerToast = null;
let timerTareConfirm = null;
let tareConfirming = false;
let lastTelemetryAt = null;
let pinWrongCount = 0;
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
}

function tampilkanSumberKunci(eventType, waktu) {
    if (!lockSourceEl) return;
    const label = LABEL_SUMBER[eventType];
    if (!label) {
        lockSourceEl.classList.add('hidden');
        return;
    }
    const jam = formatJam(waktu);
    lockSourceEl.textContent = jam ? `${label} · ${jam}` : label;
    lockSourceEl.classList.remove('hidden');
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
        const detik = Math.max(0, Math.floor(selisihMs / 1000));
        deviceStatusEl.className = 'badge device-badge online';
        deviceStatusText.textContent = detik <= 1 ? 'ESP32 Aktif · Baru saja' : `ESP32 Aktif · ${detik} dtk lalu`;
    } else {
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

setTombolKontrolAktif(false);

// ----- MQTT (real-time + perintah langsung ke broker) -----
const client = mqtt.connect(CFG.MQTT_URL || 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt', {
    clientId: 'sparc-dashboard-' + Math.random().toString(16).slice(2, 10),
    username: CFG.MQTT_USERNAME,
    password: CFG.MQTT_PASSWORD,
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

    lastTelemetryAt = Date.now();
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
            }
        }
    }
    previousWeightG = beratBaru;

    // Hanya event yang tersimpan di DB yang perlu memicu muat ulang log.
    const disimpan = data.save_log !== undefined ? keBoolean(data.save_log) : SAVED_EVENTS.includes(data.event);
    if (disimpan) {
        clearTimeout(timerMuatLog);
        timerMuatLog = setTimeout(muatLogs, 1000);
    }
});

function kirimPerintah(cmd, pesanToast) {
    if (!client.connected) {
        statusTeks.textContent = 'MQTT belum terhubung, perintah tidak terkirim.';
        tampilkanToast('MQTT belum terhubung, perintah tidak terkirim.');
        return false;
    }
    client.publish(TOPIC_COMMAND, JSON.stringify({ command: cmd }));
    if (pesanToast) tampilkanToast(pesanToast);
    return true;
}

btnLock.addEventListener('click', () => kirimPerintah('LOCK', 'Perintah kunci kabinet dikirim.'));
btnUnlock.addEventListener('click', () => kirimPerintah('UNLOCK', 'Perintah buka kabinet dikirim.'));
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

// ----- Tabel log dari backend FastAPI -----
function renderTabel() {
    const dipilih = filterEvent.value;
    const hasil = dipilih ? semuaLogs.filter(row => row.event_type === dipilih) : semuaLogs;

    statusTeks.textContent = `Menampilkan ${hasil.length} catatan aktivitas.`;
    logRows.replaceChildren();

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
            td.textContent = String(val ?? '-');
            if (idx === 1 && highlightedLogId !== null && Number(row.id) === Number(highlightedLogId)) {
                const badge = document.createElement('span');
                badge.className = 'badge-new';
                badge.textContent = 'BARU';
                td.append(badge);
            }
            tr.append(td);
        });
        logRows.append(tr);
    }
}

async function muatSumberKunciAwal() {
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
            tampilkanPinSalah(window.SceneLogic.pinCounter({ logs: semuaLogs }));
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
