/* Tavelle's background worker. It does two small jobs and nothing else:
   show a plain "you're offline" screen when a page can't be reached, and
   turn a push from the server into a notification. It keeps no copy of the
   app or of anyone's data, so there is never a stale version to clear. */

const OFFLINE = "tavelle-offline-v1";
const OFFLINE_FILES = ["/offline.html", "/tavelle-symbol.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE)
      .then((cache) => cache.addAll(OFFLINE_FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== OFFLINE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // Only whole-page loads get the offline screen; everything else goes straight to the network.
  if (request.mode !== "navigate") return;
  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(OFFLINE);
      return (await cache.match("/offline.html")) ?? Response.error();
    }),
  );
});

/* A push carries no content: it only says "there is something new". The
   worker asks the server what it is, as the signed-in person, so nothing
   about a customer ever travels through the phone maker's push service. */
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let note = { title: "Tavelle", body: "There’s something new on your account.", url: "/portal" };
      try {
        const res = await fetch("/api/portal/notifications/latest", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.notification) note = data.notification;
        }
      } catch {
        // Offline or signed out: the plain notice still tells them to look.
      }
      await self.registration.showNotification(note.title, {
        body: note.body,
        icon: "/icons/tavelle-192.png",
        badge: "/icons/tavelle-192.png",
        tag: note.id || "tavelle",
        data: { url: note.url || "/portal" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/portal", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows[0];
      // Use the app that is already open rather than starting a second one.
      if (open) {
        await open.navigate(url).catch(() => undefined);
        return open.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});
