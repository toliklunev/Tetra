// Offline support. Every file is served from the cache right away and
// refreshed from the network in the background, so an update reaches the
// player on the next visit.
"use strict";

var CACHE = "tetra-v1";

var FILES = [
  "./",
  "index.html",
  "inicialization.json",
  "manifest.webmanifest",
  "favicon.ico",
  "style/main.css",
  "style/fonts/clear-sans.css",
  "style/fonts/ClearSans-Light-webfont.woff",
  "style/fonts/ClearSans-Regular-webfont.woff",
  "style/fonts/ClearSans-Bold-webfont.woff",
  "js/game_logic.js",
  "js/local_storage_manager.js",
  "js/keyboard_input_manager.js",
  "js/sound_manager.js",
  "js/html_actuator.js",
  "js/game_manager.js",
  "js/application.js",
  "meta/icon.svg",
  "meta/icon-192.png",
  "meta/icon-512.png",
  "meta/icon-maskable-512.png",
  "meta/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(FILES); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (key) { return key !== CACHE; })
          .map(function (key) { return caches.delete(key); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;

  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (cached) {
      var fresh = fetch(request, { cache: "no-cache" }).then(function (response) {
        if (response.ok) cache.put(request, response.clone());
        return response;
      });
      if (cached) {
        fresh.catch(function () { /* offline: the cached copy is fine */ });
        event.waitUntil(fresh.then(function () {}, function () {}));
        return cached;
      }
      return fresh;
    });
  }));
});
