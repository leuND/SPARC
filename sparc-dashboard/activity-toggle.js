// Bagian Aktivitas di HP: default hanya aktivitas terbaru; "Lihat semua" membuka
// filter dan daftar lengkap. Di layar lebar (tabel) semuanya selalu tampil (diatur CSS).
(function () {
    const section = document.querySelector('.activity');
    const btn = document.querySelector('#btn-activity-toggle');
    const title = document.querySelector('#activity-title');
    const status = document.querySelector('#status-teks');
    if (!section || !btn || !title || !status) return;

    const layarHP = window.matchMedia('(max-width: 600px)');

    function render() {
        const expanded = section.classList.contains('is-expanded');
        const ringkas = layarHP.matches && !expanded;
        btn.textContent = expanded ? 'Sembunyikan' : 'Lihat semua';
        btn.setAttribute('aria-expanded', String(expanded));
        title.textContent = ringkas ? 'Aktivitas terakhir' : 'Aktivitas';
    }
    layarHP.addEventListener('change', render);

    btn.addEventListener('click', () => {
        section.classList.toggle('is-expanded');
        render();
    });

    // Teks status rutin ("Memuat...", "Menampilkan N catatan...") disembunyikan saat ringkas;
    // pesan lain (gagal memuat, MQTT belum terhubung) tetap harus terlihat.
    function sinkronStatus() {
        const rutin = /^(Menampilkan|Memuat)/.test(status.textContent || '');
        status.toggleAttribute('data-notice', !rutin);
    }
    new MutationObserver(sinkronStatus).observe(status, { childList: true, characterData: true, subtree: true });

    sinkronStatus();
    render();
})();
