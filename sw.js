// 앱 화면을 기기에 저장해 두어, 현장에서 신호가 약해도 바로 열리게 합니다.
const C = 'app1501-v3';
const SHELL = ['./', 'index.html', 'boot.js', 'firebase-config.js', 'manifest.webmanifest', 'seed.json', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // 새 버전을 먼저 받아 보고, 안 되면 저장해 둔 화면을 씁니다.
  e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
