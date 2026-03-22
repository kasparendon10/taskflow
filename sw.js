/* ============================================================
   TASKFLOW FOCUS — sw.js  (Service Worker)
   Estrategia: Cache-first para assets, Network-first para API
   ============================================================ */

const CACHE_NAME = 'taskflow-v2';

// Archivos que se cachean al instalar la app
const PRECACHE = [
    './',
    './index.html',
    './styles.css',
    './script.js',
    './manifest.json',
    'https://cdn.jsdelivr.net/npm/chart.js',
    'https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=DM+Sans:wght@300;400;500;600&display=swap',
];

// ── INSTALL: precachear todo ──────────────────────────────
self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(PRECACHE))
            .then(() => self.skipWaiting())   // Activar inmediatamente
    );
});

// ── ACTIVATE: limpiar caches viejas ──────────────────────
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
            )
        ).then(() => self.clients.claim())
    );
});

// ── FETCH: estrategia según tipo de recurso ───────────────
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);

    // Llamadas a Google Apps Script → siempre red (no cachear datos)
    if (url.hostname.includes('script.google.com')) {
        event.respondWith(
            fetch(event.request).catch(() =>
                new Response(JSON.stringify({ status:'error', message:'Sin conexión' }), {
                    headers: { 'Content-Type': 'application/json' }
                })
            )
        );
        return;
    }

    // Assets propios y CDN → Cache-first
    event.respondWith(
        caches.match(event.request).then(cached => {
            if (cached) return cached;

            return fetch(event.request).then(response => {
                // Solo cachear respuestas válidas
                if (!response || response.status !== 200 || response.type === 'error') {
                    return response;
                }
                const toCache = response.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(event.request, toCache));
                return response;
            }).catch(() => {
                // Si falla la red y no hay cache, mostrar página offline básica
                if (event.request.destination === 'document') {
                    return caches.match('./index.html');
                }
            });
        })
    );
});
