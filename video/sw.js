// سرویس‌ورکر ادیتور Amifit Video: همیشه اول نسخه‌ی تازه را از اینترنت می‌گیرد (برای به‌روزرسانی خودکار)
// و اگر اینترنت نبود، آخرین نسخه‌ی ذخیره‌شده را نشان می‌دهد تا برنامه آفلاین هم باز شود.
const CACHE = 'amy-video-v1';
const SHELL = ['/video/', '/video/manifest.webmanifest', '/video/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && url.pathname.startsWith('/video')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/video/'))),
  );
});
