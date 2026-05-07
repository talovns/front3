const APP_SHELL_CACHE_NAME = 'app-shell-v4';
const DYNAMIC_CACHE_NAME = 'dynamic-content-v2';

const APP_SHELL_ASSETS = [
    '/',
    '/index.html',
    '/styles.css',
    '/app.js',
    '/manifest.json',
    '/socket.io/socket.io.js',
    '/icons/apple-touch-icon.png',
    '/icons/favicon.ico',
    '/icons/favicon-16x16.png',
    '/icons/favicon-32x32.png',
    '/icons/favicon-48x48.png',
    '/icons/favicon-64x64.png',
    '/icons/favicon-128x128.png',
    '/icons/favicon-256x256.png',
    '/icons/favicon-512x512.png',
    '/icons/icon-192x192.png'
];

const DYNAMIC_CONTENT_ASSETS = [
    '/content/home.html',
    '/content/about.html'
];

self.addEventListener('install', event => {
    event.waitUntil(
        Promise.all([
            caches.open(APP_SHELL_CACHE_NAME).then(cache => cache.addAll(APP_SHELL_ASSETS)),
            caches.open(DYNAMIC_CACHE_NAME).then(cache => cache.addAll(DYNAMIC_CONTENT_ASSETS))
        ]).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(key => key !== APP_SHELL_CACHE_NAME && key !== DYNAMIC_CACHE_NAME)
                    .map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') {
        return;
    }

    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) {
        return;
    }

    if (url.pathname === '/socket.io/' || (url.pathname.startsWith('/socket.io/') && url.pathname !== '/socket.io/socket.io.js')) {
        return;
    }

    if (url.pathname.startsWith('/content/')) {
        event.respondWith(networkFirst(event.request));
        return;
    }

    event.respondWith(cacheFirst(event.request));
});

async function cacheFirst(request) {
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
        return cachedResponse;
    }

    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            const cache = await caches.open(APP_SHELL_CACHE_NAME);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        if (request.mode === 'navigate') {
            return caches.match('/index.html');
        }

        throw error;
    }
}

async function networkFirst(request) {
    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            const cache = await caches.open(DYNAMIC_CACHE_NAME);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch {
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }

        return caches.match('/content/home.html');
    }
}

self.addEventListener('push', event => {
    let data = {
        title: 'Новое уведомление',
        body: '',
        reminderId: null
    };

    if (event.data) {
        try {
            data = event.data.json();
        } catch {
            data.body = event.data.text();
        }
    }

    const options = {
        body: data.body,
        icon: '/icons/favicon-128x128.png',
        badge: '/icons/favicon-48x48.png',
        data: {
            url: '/',
            reminderId: data.reminderId || null
        }
    };

    if (data.reminderId) {
        options.actions = [
            {
                action: 'snooze',
                title: 'Отложить на 5 минут'
            }
        ];
    }

    event.waitUntil(
        self.registration.showNotification(data.title, options)
    );
});

self.addEventListener('notificationclick', event => {
    event.notification.close();

    const reminderId = event.notification.data?.reminderId;
    const appUrl = event.notification.data?.url || '/';

    if (event.action === 'snooze' && reminderId) {
        event.waitUntil(
            fetch(`/snooze?reminderId=${encodeURIComponent(reminderId)}`, {
                method: 'POST',
                keepalive: true
            }).catch(error => {
                console.error('Snooze request failed:', error);
            })
        );
        return;
    }

    event.waitUntil(
        clients.matchAll({
            type: 'window',
            includeUncontrolled: true
        }).then(clientList => {
            for (const client of clientList) {
                if ('focus' in client) {
                    return client.focus();
                }
            }

            if (clients.openWindow) {
                return clients.openWindow(appUrl);
            }

            return null;
        })
    );
});
