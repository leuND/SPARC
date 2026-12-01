// Tombol ikon untuk filter aktivitas. <select id="filter-event"> tetap menjadi sumber
// nilai (app.js membacanya); tombol hanya mengisi select lalu memicu event "change".
(function () {
    const select = document.querySelector('#filter-event');
    const group = document.querySelector('#filter-chips');
    if (!select || !group) return;

    const chips = Array.from(group.querySelectorAll('.chip'));

    function tandai(value) {
        chips.forEach(chip => {
            const aktif = chip.dataset.value === value;
            chip.classList.toggle('is-active', aktif);
            chip.setAttribute('aria-pressed', String(aktif));
        });
    }

    chips.forEach(chip => {
        chip.addEventListener('click', () => {
            select.value = chip.dataset.value;
            tandai(select.value);
            select.dispatchEvent(new Event('change'));
        });
    });

    tandai(select.value);
})();
