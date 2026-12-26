import {sessionActor,freshSdkToken,createBoundCredential,watchSession} from './master-session-binding.mjs?v=1.0';
const $=id=>document.getElementById(id),say=s=>$('status').textContent=s;
const BASE='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev/v1/nexus/context';
const NEXUS='https://nexus.annaone.com.br';
let auth,credential,actor;
function clear(message){$('choices').hidden=true;$('scope-summary').textContent='';$('enter').disabled=true;$('login').hidden=false;say(message);}
async function ensureActor(){
 const current=sessionActor(await auth.getSession());if(current?.id!==actor.id||current.email!==actor.email){credential.invalidate();throw Error('Sessão central alterada. Entre novamente pelo Portal.');}
 if(credential.invalid())throw Error('Sessão central encerrada. Entre novamente pelo Portal.');
}
async function enter(){
 $('enter').disabled=true;let authorized=false;
 try{
  const token=await credential.get();
  const c=await fetch(WORKER,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)}),data=await c.json();
  if(!c.ok||data.scope!=='nexus-context-v1'||data.authenticated!==true||typeof data.master!=='boolean')throw Error('Autorização Nexus não validada.');
  if(!data.master&&(!Array.isArray(data.institutions)||!data.institutions.length))throw Error('AnnA Nexus não liberado para sua conta. Solicite autorização no Portal.');
  await ensureActor();authorized=true;
  $('scope-summary').textContent=data.master?'Master autorizado.':data.institutions.length+' organização(ões) autorizada(s).';
  $('choices').hidden=false;say('Confirmando sua sessão segura do Nexus…');
  const r=await fetch(NEXUS+'/api/portal-nexus/session',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),body:'{}'});
  const d=await r.json();if(!r.ok){authorized=false;throw Error('Sessão Nexus não autorizada.');}if(d.redirect!=='/')throw Error('Destino Nexus indisponível.');
  await ensureActor();location.replace(NEXUS+'/');
 }catch(e){clear(e.message);if(authorized&&!credential.invalid()){$('choices').hidden=false;$('enter').disabled=false;}}
}
$('enter').onclick=()=>{if(credential&&!credential.invalid())void enter()};
try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');auth=createAuthClient(BASE);
 const params=new URLSearchParams(location.search);
 if(params.get('trocar')==='1'||params.get('sair')==='1'){
  const r=await auth.signOut();if(r?.error)throw r.error;
  const remaining=await auth.getSession();if(remaining?.error||remaining?.data?.user||remaining?.data?.session?.user)throw Error('Encerramento não confirmado. Volte ao Portal.');
  try{const bus=new BroadcastChannel('anna-portal-session-v1');bus.postMessage('signed-out');setTimeout(()=>bus.close(),100)}catch{}
  location.replace(params.get('trocar')==='1'?'login-neon.html?next=nexus':'login-neon.html?signed_out=1');
 }else{
  actor=sessionActor(await auth.getSession());if(!actor){location.replace('login-neon.html?next=nexus');throw Error('Entre pelo Portal.');}
  credential=createBoundCredential({expectedSubject:actor.id,read:()=>freshSdkToken(auth,actor),onInvalidate:clear});watchSession(credential);await enter();
 }
}catch(e){clear(e.message||'Não foi possível acessar o Portal.')}
