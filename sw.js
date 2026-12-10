// Bizim Dijital Planlayıcı - Arka Plan Service Worker (Bildirim & Çevrimdışı Önbellek)
const CACHE_NAME = 'bizim-planlayici-v28';
const ASSETS_TO_CACHE = ['./', './index.html', './manifest.json'];

let cachedConfig = {
  supabaseUrl: '',
  supabaseKey: '',
  userEmail: '',
  userId: ''
};

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SYNC_PLANNER_STATE') {
    cachedConfig = {
      supabaseUrl: event.data.supabaseUrl || cachedConfig.supabaseUrl,
      supabaseKey: event.data.supabaseKey || cachedConfig.supabaseKey,
      userEmail: event.data.userEmail || cachedConfig.userEmail,
      userId: event.data.userId || cachedConfig.userId
    };
  }
});

// Bildirime tıklandığında açık sekmeyi öne getir veya uygulamayı aç
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./');
    })
  );
});

// Gerçek Sunucu Push Bildirimi (Web Push API) Alındığında
self.addEventListener('push', (event) => {
  let payload = { title: 'Bizim Planlayıcı', body: 'Yeni bir güncelleme veya hatırlatmanız var.' };
  try {
    if (event.data) payload = event.data.json();
  } catch (e) {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || 'Bizim Planlayıcı', {
      body: payload.body || '',
      vibrate: [250, 120, 250],
      renotify: true,
      tag: 'planner-push-' + Date.now()
    })
  );
});

// Periyodik Arka Plan Senkronizasyonu (Destekleyen PWA tarayıcılarda uygulama kapalıyken günlük kontrol)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'planner-daily-check') {
    event.waitUntil(checkBackgroundAlerts());
  }
});

async function checkBackgroundAlerts() {
  if (!cachedConfig.supabaseUrl || !cachedConfig.supabaseKey) return;
  try {
    const res = await fetch(`${cachedConfig.supabaseUrl}/rest/v1/planner_data?select=*`, {
      headers: {
        apikey: cachedConfig.supabaseKey,
        Authorization: `Bearer ${cachedConfig.supabaseKey}`
      }
    });
    if (!res.ok) return;
    const rows = await res.json();
    const todayStr = new Date().toISOString().split('T')[0];

    const dueEvents = rows.filter(
      (r) => r.module === 'events' && r.data && r.data.date && r.data.date.slice(5) === todayStr.slice(5)
    );
    if (dueEvents.length > 0) {
      await self.registration.showNotification('🎂 Bugün Özel Gün / Etkinlik Var!', {
        body: dueEvents.map((e) => e.data.title).join(', '),
        vibrate: [250, 120, 250],
        tag: 'planner-bg-event-' + todayStr
      });
    }
  } catch (e) {}
}

// Ağ öncelikli, çevrimdışı durumda önbellekten sunum
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith(self.location.origin)) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
