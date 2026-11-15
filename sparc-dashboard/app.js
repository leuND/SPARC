const TOPIC_TELEMETRY = 'sparc/nuel/telemetry';
const TOPIC_COMMAND = 'sparc/nuel/command';

const client = mqtt.connect('wss://broker.emqx.io:8084/mqtt');

const mqttStatus = document.querySelector('#mqtt-status');
const tamperBanner = document.querySelector('#tamper-banner');
const filterEvent = document.querySelector('#filter-event');
const statusTeks = document.querySelector('#status-teks');
const valIsi = document.querySelector('#val-isi');
const barIsi = document.querySelector('#bar-isi');
const valBerat = document.querySelector('#val-berat');
const valPaket = document.querySelector('#val-paket');
const valKunci = document.querySelector('#val-kunci');
const logRows = document.querySelector('#log-rows');

let semuaLogs = [];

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
    try {
        const data = JSON.parse(message.toString());
        const isi = Number(data.isi_persen || 0);

        valIsi.textContent = `${isi.toFixed(0)}%`;
        barIsi.style.width = `${Math.min(100, Math.max(0, isi))}%`;
        barIsi.style.backgroundColor = isi >= 80 ? '#E54335' : '#1D56B5';

        valBerat.textContent = `${Number(data.berat_g || 0).toFixed(1)} g`;
        valPaket.textContent = String(data.jumlah_paket || 0);
        valKunci.textContent = data.status_kunci || 'TERBUKA';

        if (Number(data.tamper_alert) === 1) {
            tamperBanner.classList.remove('hidden');
        } else {
            tamperBanner.classList.add('hidden');
        }

        setTimeout(muatLogsMySQL, 500);
    } catch (e) {
        console.error('Payload tidak valid:', e);
    }
});

function kirimPerintah(cmd) {
    client.publish(TOPIC_COMMAND, JSON.stringify({ command: cmd }));
}

document.querySelector('#btn-lock').addEventListener('click', () => kirimPerintah('LOCK'));
document.querySelector('#btn-unlock').addEventListener('click', () => kirimPerintah('UNLOCK'));
document.querySelector('#btn-tare').addEventListener('click', () => kirimPerintah('TARE'));
document.querySelector('#btn-mute').addEventListener('click', () => kirimPerintah('MUTE_ALARM'));
filterEvent.addEventListener('change', renderTabel);

function renderTabel() {
    const dipilih = filterEvent.value;
    const hasil = dipilih ? semuaLogs.filter(row => row.event_type === dipilih) : semuaLogs;

    statusTeks.textContent = `Menampilkan ${hasil.length} catatan aktivitas.`;
    logRows.replaceChildren();

    for (const row of hasil) {
        const tr = document.createElement('tr');
        const cols = [
            row.id,
            row.event_type,
            `${row.isi_persen}%`,
            `${row.berat_g} g`,
            row.jumlah_paket,
            row.status_kunci,
            row.waktu
        ];
        for (const val of cols) {
            const td = document.createElement('td');
            td.textContent = String(val);
            tr.append(td);
        }
        logRows.append(tr);
    }
}

async function muatLogsMySQL() {
    try {
        const res = await fetch('api/logs.php');
        const json = await res.json();
        if (!json.ok) return;
        semuaLogs = json.data;
        renderTabel();
    } catch (err) {
        statusTeks.textContent = 'Gagal memuat catatan aktivitas.';
        console.error('Gagal memuat log MySQL:', err);
    }
}

muatLogsMySQL();