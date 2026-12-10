const CACHE_NAME = 'delivery-assistant-cache-v12119'; // Keep in sync with release appVersion
const ASSETS_TO_CACHE = [
    '/',
    '/manifest.json'
];

// Install event: cache the core assets of the app shell
self.addEventListener('install', event => {
    self.skipWaiting(); // Activate worker immediately
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            console.log('Service Worker: Caching app shell');
            return cache.addAll(ASSETS_TO_CACHE);
        })
    );
});

// Activate event: clean up old caches
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cacheName => {
                    // Delete any caches that are not our current one
                    if (cacheName !== CACHE_NAME) {
                        console.log('Service Worker: Clearing old cache:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => {
            console.log('Service Worker: Claiming clients');
            return self.clients.claim(); // Take control of all open pages
        })
    );
});

// Fetch event: Apply a "stale-while-revalidate" strategy
self.addEventListener('fetch', event => {
    // We only want to handle GET requests
    if (event.request.method !== 'GET') {
        return;
    }
    
    event.respondWith(
        caches.open(CACHE_NAME).then(async (cache) => {
            // 1. Try to get the response from the cache.
            const cachedResponse = await cache.match(event.request);
            
            // 2. Fetch the latest version from the network.
            const fetchPromise = fetch(event.request).then(networkResponse => {
                // If the fetch is successful, update the cache.
                if (networkResponse && networkResponse.status === 200) {
                    cache.put(event.request, networkResponse.clone());
                }
                return networkResponse;
            }).catch(error => {
                // The network request failed, probably because of no network.
                // The user is offline.
                console.warn('Service Worker: Network request failed, user is likely offline.', error);
            });

            // Return the cached response if it exists, otherwise wait for the network.
            // This makes the app "offline-first".
            return cachedResponse || fetchPromise;
        })
    );
});