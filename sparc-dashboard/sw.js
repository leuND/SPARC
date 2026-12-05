// Service worker SPARC: hanya cache file statis milik dashboard.
// Request ke API backend, broker MQTT (WSS), CDN, atau origin lain TIDAK di-cache.
const CACHE = 'sparc-static-v16';
const STATIC_FILES = [
    './',
    './index.html',
    './style.css',
    './vendor/mqtt.min.js',
    './scene-logic.js',
    './config.js',
    './app.js',
    './filter-chips.js',
    './activity-toggle.js',
    './manifest.json',
    './assets/SPARC_logo_icon.png',
    './assets/SPARC_logo_icon_square.png'
];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(c => c.addAll(STATIC_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

const STATIC_PATHS = new Set(STATIC_FILES.map(f => new URL(f, self.registration.scope).pathname));

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    // Hanya file statis same-origin yang terdaftar; selain itu biarkan lewat jaringan.
    if (url.origin !== self.location.origin || !STATIC_PATHS.has(url.pathname)) return;

    // Network-first supaya update dashboard langsung terlihat; cache dipakai saat offline.
    event.respondWith(
        fetch(req)
            .then(res => {
                if (res.ok) {
                    const copy = res.clone();
                    caches.open(CACHE).then(c => c.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req))
    );
});
