// Only the local PDV's static app shell. API calls, customer records, auth and payment data are never cached.
const CACHE='anna-commerce-local-shell-v0.2.53',PREFIX='anna-commerce-local-shell-';
const ASSETS=['/','/app.js','/style.css','/logo.svg','/backup.mjs','/weighted-label.mjs','/continuity.mjs','/commercial-draft.mjs'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(ASSETS.map(path=>new Request(path,{cache:'reload'})));})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin||!ASSETS.includes(u.pathname)||u.pathname.startsWith('/api/'))return;
 // Never cache request/response data; fallback only to the exact preinstalled static resource.
 event.respondWith((async()=>{const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),3000);try{const res=await fetch(req,{signal:ctl.signal});if(res.ok)return res;throw Error('static unavailable')}catch{const cached=await (await caches.open(CACHE)).match(u.pathname);return cached||Response.error()}finally{clearTimeout(timer)}})());
});
