/*
 * LearnBridge service worker (tracker P10-07).
 *
 * It keeps only the app's own static files and the Offline page, so a learner
 * can open their saved files without internet. It never stores API answers,
 * pages with data, exams or anything from another site: everything else goes
 * straight to the network.
 */
const CACHE = "learnbridge-shell-v1";
const OFFLINE_PAGE = "/learn/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_PAGE, { credentials: "same-origin" })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Built files have content hashes in their names, so they never change. */
const isStaticAsset = (url) =>
  url.pathname.startsWith("/assets/") || /\.(?:css|js|mjs|woff2?|svg|png|ico)$/.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }

  if (request.mode === "navigate") {
    // Pages always come from the network. Only when there's no connection is
    // the saved Offline page shown instead; no other page is ever stored.
    event.respondWith(
      fetch(request).catch(() =>
        caches
          .match(OFFLINE_PAGE)
          .then((hit) => hit || new Response("You're offline.", { status: 503 })),
      ),
    );
  }
});
