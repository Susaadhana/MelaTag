// Runs in the background on the parent's phone and shows the alert.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  const d = e.data.json();
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, tag: d.code, renotify: true, requireInteraction: true, vibrate: [300, 150, 300, 150, 300], data: d.code }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const page = '/g/' + e.notification.data;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => {
    const open = all.find((c) => new URL(c.url).pathname === page);
    return open ? open.focus() : self.clients.openWindow(page); // the page finds its private key on this phone
  }));
});
