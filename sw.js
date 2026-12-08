/* 長文リーディング Service Worker */
'use strict';
const APP_VERSION = 'v2026.12.08b';
const CACHE = 'longread-' + APP_VERSION;
const AUDIO_CACHE = 'longread-audio-v1';
const SHELL = [
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/common.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(SHELL.map((u) => cache.add(new Request(u, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith('longread-') && k !== CACHE && k !== AUDIO_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function networkFirst(req) {
  return fetch(req).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => {
    if (hit) return hit;
    if (req.mode === 'navigate') return caches.match('./index.html').then((idx) => idx || Response.error());
    return Response.error();
  }));
}

function cacheFirst(req) {
  return caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  }));
}

/* Range ヘッダー "bytes=START-END" / "bytes=START-" を解析 */
function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  let start = m[1] === '' ? null : parseInt(m[1], 10);
  let end = m[2] === '' ? null : parseInt(m[2], 10);
  if (start === null && end === null) return null;
  if (start === null) { start = size - end; end = size - 1; }
  else if (end === null || end >= size) end = size - 1;
  if (start < 0 || start > end || start >= size) return null;
  return { start, end };
}

async function respondAudio(req) {
  const cache = await caches.open(AUDIO_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (!hit) {
    try { return await fetch(req); } catch (e) { return Response.error(); }
  }
  const rangeHeader = req.headers.get('range');
  if (!rangeHeader) return hit;
  const buf = await hit.clone().arrayBuffer();
  const size = buf.byteLength;
  const range = parseRange(rangeHeader, size);
  if (!range) return hit;
  const slice = buf.slice(range.start, range.end + 1);
  const headers = new Headers(hit.headers);
  headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size);
  headers.set('Content-Length', String(slice.byteLength));
  headers.set('Accept-Ranges', 'bytes');
  if (!headers.get('Content-Type')) headers.set('Content-Type', 'audio/mpeg');
  return new Response(slice, { status: 206, statusText: 'Partial Content', headers });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = decodeURIComponent(url.pathname);

  if (path.endsWith('.mp3')) { event.respondWith(respondAudio(req)); return; }
  if (/\/audio\/.+\.json$/.test(path)) { event.respondWith(cacheFirst(req)); return; }
  if (req.mode === 'navigate' || path.endsWith('.html') || path.endsWith('passages.json')) {
    event.respondWith(networkFirst(req));
    return;
  }
  event.respondWith(cacheFirst(req));
});
