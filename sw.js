// Bizim Dijital Planlayıcı - Arka Plan Service Worker (Bildirim & Çevrimdışı Önbellek)
const CACHE_NAME = 'bizim-planlayici-v31';
const ASSETS_TO_CACHE = ['./', './index.html', './manifest.json'];

let cachedConfig = {
  supabaseUrl: '',
  supabaseKey: '',
  accessToken: '',
  userEmail: '',
  userId: ''
};

let bgNotifiedSet = new Set();

function getSwLocalTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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
      accessToken: event.data.accessToken || cachedConfig.accessToken || event.data.supabaseKey,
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
      requireInteraction: true,
      tag: 'planner-push-' + Date.now()
    })
  );
});

// Periyodik Arka Plan Senkronizasyonu (Destekleyen PWA tarayıcılarda uygulama kapalıyken kontrol)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'planner-daily-check') {
    event.waitUntil(checkBackgroundAlerts());
  }
});

async function checkBackgroundAlerts() {
  if (!cachedConfig.supabaseUrl || !cachedConfig.supabaseKey) return;
  try {
    const authToken = cachedConfig.accessToken || cachedConfig.supabaseKey;
    const res = await fetch(`${cachedConfig.supabaseUrl}/rest/v1/planner_data?select=*`, {
      headers: {
        apikey: cachedConfig.supabaseKey,
        Authorization: `Bearer ${authToken}`
      }
    });
    if (!res.ok) return;
    const rows = await res.json();
    const todayStr = getSwLocalTodayStr();

    const dueEvents = rows.filter((r) => {
      if (r.module !== 'events' || !r.data || !r.data.date) return false;
      const isVisible = r.is_shared === true || r.user_email === cachedConfig.userEmail || r.user_id === cachedConfig.userId;
      if (!isVisible) return false;
      return r.data.date === todayStr || (r.data.repeat === 'yearly' && r.data.date.slice(5) === todayStr.slice(5));
    });

    const key = `events-${todayStr}`;
    if (dueEvents.length > 0 && !bgNotifiedSet.has(key)) {
      bgNotifiedSet.add(key);
      await self.registration.showNotification('📅 Bugün Takvimde Etkinlik Var!', {
        body: dueEvents.map((e) => `${e.data.title}${e.data.time ? ' (' + e.data.time + ')' : ''}`).join(', '),
        vibrate: [250, 120, 250],
        renotify: true,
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
