const $=id=>document.getElementById(id);let epoch=0;
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0));
const same=(a,b)=>a&&b&&a.byteLength===b.byteLength&&new Uint8Array(a).every((x,i)=>x===new Uint8Array(b)[i]);
export async function refreshPush({req,key,confirmed}){
 const n=++epoch,panel=$('push-panel'),note=$('push-state'),enable=$('push-enroll'),revoke=$('push-revoke');
 panel.hidden=true;enable.hidden=true;revoke.hidden=true;enable.onclick=null;revoke.onclick=null;enable.disabled=false;revoke.disabled=false;if(!key||!confirmed)return;
 let r;try{r=await req('/push-reminder',{...key,action:'status'})}catch{return}if(n!==epoch||(!r.available&&!['active','finished','revoked'].includes(r.state)))return;
 panel.hidden=false;note.textContent=r.state==='active'?'Notificações autorizadas neste atendimento.':r.state==='finished'?'Notificação já processada pelo sistema.':r.state==='revoked'?'Notificações desta reserva desativadas.':'Receber um lembrete neste dispositivo é opcional.';
 if(r.state==='active'){revoke.hidden=false;revoke.onclick=async()=>{if(!confirm('Desativar somente as notificações desta reserva?'))return;revoke.disabled=true;try{await req('/push-reminder',{...key,action:'revoke'});if(n===epoch)await refreshPush({req,key,confirmed})}catch(e){note.textContent=e.message;revoke.disabled=false}};return;}
 if(!r.available||r.state==='finished')return;
 if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)||!window.isSecureContext){note.textContent='Notificações indisponíveis neste navegador. Você pode usar a agenda ou o e-mail quando disponível.';return;}
 if(Notification.permission==='denied'){note.textContent='Notificações bloqueadas no dispositivo. Você pode alterá-las nas configurações do navegador.';return;}
 let reg,publicKey,existing;try{reg=await navigator.serviceWorker.register('./push-sw.js',{scope:'./'});if(!reg.active)reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Timeout')),10000))]);publicKey=decode(r.publicKey);existing=await reg.pushManager.getSubscription()}catch{if(n===epoch)note.textContent='Não foi possível preparar notificações. Use outro canal disponível.';return}if(n!==epoch)return;
 enable.hidden=false;enable.onclick=async()=>{if(n!==epoch||enable.disabled)return;enable.disabled=true;try{
 if(existing&&!same(existing.options.applicationServerKey,publicKey))throw Error('A chave do dispositivo mudou. Remova a permissão nas configurações e tente novamente.');
 const sub=existing||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
 const j=sub.toJSON();if(!j.endpoint||!j.keys?.p256dh||!j.keys?.auth)throw Error('Notificação não suportada.');
 await req('/push-reminder',{...key,action:'enroll',consent:true,subscription:{endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth}});if(n===epoch)await refreshPush({req,key,confirmed});
 }catch(e){if(n===epoch){note.textContent=Notification.permission==='denied'?'Permissão não concedida; a reserva continua válida.':e.message||'Não foi possível ativar notificações.';enable.disabled=false}}};
}
