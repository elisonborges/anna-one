// No caching, no fetch interception, no appointment identifiers or personal data.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let data;try{data=event.data?.json()}catch{return}
 if(data?.type!=='appointment-reminder'||!/^[0-9a-f-]{36}$/i.test(data.id||''))return;
 event.waitUntil(self.registration.showNotification('AnnA Beauty Pro',{body:'Você tem um atendimento agendado. Consulte o link privado da sua reserva.',tag:'anna-beauty-'+data.id,renotify:false}));
});
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});const target=clients.find(c=>new URL(c.url).origin===self.location.origin&&new URL(c.url).pathname.startsWith('/app/barber/agendar/'));if(target)return target.focus();return self.clients.openWindow('/app/barber/')})())});
