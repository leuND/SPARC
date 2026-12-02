// Salin file ini jadi config.local.js (di folder yang sama), lalu isi nilai asli.
// config.local.js sudah di-.gitignore: JANGAN di-commit.
//
// Pakai user EMQX khusus dashboard (bukan user ESP32/backend), dan batasi lewat
// Authorization/ACL di console EMQX: hanya boleh subscribe sparc/nuel/telemetry
// dan publish sparc/nuel/command. Semua isi file JS bisa dibaca siapa pun yang
// membuka dashboard, jadi anggap password ini "semi-publik".
window.SPARC_LOCAL = {
    MQTT_URL: 'wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt',
    MQTT_USERNAME: 'sparc-dashboard',
    MQTT_PASSWORD: 'ganti-dengan-password-dashboard'
};
