'use strict';
const CACHE='anna-flow-contingency-v1530';
const FILES=['/contingency.html','/contingency.js','/contingency-local.js','/anna-institutional.css','/flow-pages.css','/anna-symbol.svg','/anna-institutional.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('anna-flow-contingency-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search||!FILES.includes(u.pathname))return;e.respondWith(caches.open(CACHE).then(async c=>(await c.match(u.pathname))||fetch(e.request)))});
