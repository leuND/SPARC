const CFG = window.SPARC_CONFIG || {};
const API_BASE = (CFG.API_BASE || 'http://localhost:8000').replace(/\/+$/, '');
const TOPIC_TELEMETRY = CFG.TOPIC_TELEMETRY || 'sparc/nuel/telemetry';
const TOPIC_COMMAND = CFG.TOPIC_COMMAND || 'sparc/nuel/command';
const LOG_LIMIT = CFG.LOG_LIMIT || 30;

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

const mqttStatus = document.querySelector('#mqtt-status');
const tamperBannerEl = document.querySelector('#tamper-banner'); // bukan "tamperBanner": bentrok dengan fungsi global di scene-logic.js
const filterEvent = document.querySelector('#filter-event');
const statusTeks = document.querySelector('#status-teks');
const valIsi = document.querySelector('#val-isi');
const barIsi = document.querySelector('#bar-isi');
const valBerat = document.querySelector('#val-berat');
const valPaket = document.querySelector('#val-paket');
const valKunci = document.querySelector('#val-kunci');
const logRows = document.querySelector('#log-rows');

let semuaLogs = [];
let timerMuatLog = null;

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

function tampilkanStatusKunci(status) {
    valKunci.textContent = labelKunci(status);
    valKunci.dataset.status = status || '';
}

// Nilai awal sebelum ada data: anggap UNLOCKED sampai perangkat melapor.
tampilkanStatusKunci('UNLOCKED');

// ----- MQTT (real-time + perintah langsung ke broker) -----
const client = mqtt.connect(CFG.MQTT_URL, {
    clientId: 'sparc-dashboard-' + Math.random().toString(16).slice(2, 10),
    username: CFG.MQTT_USERNAME || undefined,
    password: CFG.MQTT_PASSWORD || undefined,
    reconnectPeriod: 3000
});

// Broker menolak (user/pass salah atau ACL): tampilkan alasannya, jangan cuma "Terputus".
client.on('error', err => {
    console.warn('MQTT error:', err && err.message);
    statusTeks.textContent = `MQTT ditolak broker: ${err && err.message ? err.message : err}`;
});

client.on('connect', () => {
    mqttStatus.textContent = 'MQTT: Terhubung';
    mqttStatus.className = 'badge online';
    client.subscribe(TOPIC_TELEMETRY);
});

client.on('close', () => {
    mqttStatus.textContent = 'MQTT: Terputus';
    mqttStatus.className = 'badge offline';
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

    const isi = Number(data.isi_persen || 0);
    valIsi.textContent = `${isi.toFixed(0)}%`;
    barIsi.style.width = `${Math.min(100, Math.max(0, isi))}%`;
    barIsi.style.backgroundColor = isi >= 80 ? '#E54335' : '#1D56B5';

    valBerat.textContent = `${Number(data.berat_g || 0).toFixed(1)} g`;
    valPaket.textContent = String(data.jumlah_paket || 0);
    if (data.status_kunci) tampilkanStatusKunci(data.status_kunci);

    tamperBannerEl.classList.toggle('hidden', !keBoolean(data.tamper_alert));

    // Hanya event yang tersimpan di DB yang perlu memicu muat ulang log.
    const disimpan = data.save_log !== undefined ? keBoolean(data.save_log) : SAVED_EVENTS.includes(data.event);
    if (disimpan) {
        clearTimeout(timerMuatLog);
        timerMuatLog = setTimeout(muatLogs, 1000);
    }
});

function kirimPerintah(cmd) {
    if (!client.connected) {
        statusTeks.textContent = 'MQTT belum terhubung, perintah tidak terkirim.';
        return;
    }
    client.publish(TOPIC_COMMAND, JSON.stringify({ command: cmd }));
}

document.querySelector('#btn-lock').addEventListener('click', () => kirimPerintah('LOCK'));
document.querySelector('#btn-unlock').addEventListener('click', () => kirimPerintah('UNLOCK'));
document.querySelector('#btn-tare').addEventListener('click', () => kirimPerintah('TARE'));
document.querySelector('#btn-mute').addEventListener('click', () => kirimPerintah('MUTE_ALARM'));
filterEvent.addEventListener('change', renderTabel);

// ----- Tabel log dari backend FastAPI -----
// Backend mengirim ISO 8601 WIB (mis. "2026-11-13T21:48:13+07:00"). Selalu tampilkan
// dalam WIB, apa pun zona waktu perangkat pengguna.
const FORMAT_WIB = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
});

function formatWaktu(w) {
    if (!w) return '-';
    const d = new Date(w);
    return isNaN(d) ? String(w) : `${FORMAT_WIB.format(d)} WIB`;
}

function renderTabel() {
    const dipilih = filterEvent.value;
    const hasil = dipilih ? semuaLogs.filter(row => row.event_type === dipilih) : semuaLogs;

    statusTeks.textContent = `Menampilkan ${hasil.length} catatan aktivitas.`;
    logRows.replaceChildren();

    for (const row of hasil) {
        const tr = document.createElement('tr');
        if (keBoolean(row.tamper_alert)) tr.className = 'row-tamper';
        tr.dataset.event = row.event_type || ''; // dipakai CSS untuk ikon baris
        const cols = [
            row.id,
            LABEL_EVENT[row.event_type] || row.event_type,
            `${row.isi_persen}%`,
            `${row.berat_g} g`,
            row.jumlah_paket,
            labelKunci(row.status_kunci),
            formatWaktu(row.waktu)
        ];
        for (const val of cols) {
            const td = document.createElement('td');
            td.textContent = String(val ?? '-');
            tr.append(td);
        }
        logRows.append(tr);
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
        semuaLogs = json.data;
        renderTabel();
    } catch (err) {
        statusTeks.textContent = 'Gagal memuat catatan aktivitas (backend tidak terjangkau).';
        console.error('Gagal memuat log:', err);
    }
}

// Muat log sekali saat halaman dibuka.
muatLogs();
