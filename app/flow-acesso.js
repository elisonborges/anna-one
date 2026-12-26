import {sessionActor,tokenSubject,freshSdkToken,watchSession,createBoundCredential} from './master-session-binding.mjs?v=1.0';
const $=id=>document.getElementById(id),say=s=>$('status').textContent=s;
const BASE='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev/v1/flow/context';
const FLOW='https://flow.annaone.com.br';
let credential,context,actor,auth;
function clear(message){context=null;$('choices').hidden=true;$('institution').replaceChildren();$('enter').disabled=true;$('login').hidden=false;say(message);}
async function readContext(token){
 const r=await fetch(WORKER,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)}),d=await r.json();
 if(!r.ok||d.authenticated!==true||d.scope!=='flow-context-v1'||typeof d.master!=='boolean')throw Error('Acesso ao Flow não validado.');
 if(!d.master&&(!Array.isArray(d.institutions)||!d.institutions.length||d.institutions.some(i=>typeof i?.institution_id!=='string'||!i.institution_id||typeof i.name!=='string'||!i.name)||new Set(d.institutions.map(i=>i.institution_id)).size!==d.institutions.length))throw Error('AnnA Flow não está liberado para sua conta. Solicite autorização no Portal AnnA One.');
 return d;
}
async function ensureActor(){
 const current=sessionActor(await auth.getSession());if(current?.id!==actor.id||current.email!==actor.email){credential.invalidate();throw Error('Sessão central alterada. Entre novamente pelo Portal.');}
 if(credential.invalid())throw Error('Sessão central encerrada. Entre novamente pelo Portal.');
}
async function enter(){
 if(!context||$('enter').disabled)return;
 const previous=context,institutionId=previous.master?null:$('institution').value;
 $('enter').disabled=true;say('Confirmando autorização específica do Flow…');
 try{
  const token=await credential.get(),fresh=await readContext(token);
  if(fresh.master!==previous.master||(!fresh.master&&!fresh.institutions.some(i=>i.institution_id===institutionId)))throw Error('Permissão ou instituição alterada. Reabra o acesso pelo Portal.');
  await ensureActor();
  const r=await fetch(FLOW+'/api/portal-flow/session',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),body:JSON.stringify({institutionId})});
  const d=await r.json();if(!r.ok)throw Error('Acesso ao Flow não autorizado.');
  if(!['/admin.html#overview','/operator.html'].includes(d.redirect))throw Error('Destino não autorizado.');
  await ensureActor();location.replace(FLOW+d.redirect);
 }catch(e){clear(e.message);}
}
$('enter').onclick=enter;
try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');auth=createAuthClient(BASE);
 const session=await auth.getSession();actor=sessionActor(session);
 if(!actor){location.replace('login-neon.html?next=flow');throw Error('Entre pelo Portal.');}
 credential=createBoundCredential({expectedSubject:actor.id,read:()=>freshSdkToken(auth,actor),onInvalidate:clear});
 watchSession(credential);
 const token=await credential.get(),data=await readContext(token);await ensureActor();context=data;
 if(data.master){$('institutionField').hidden=true;say('Master do Portal autorizado.');}
 else {$('institution').replaceChildren(...data.institutions.map(x=>new Option(x.name,x.institution_id)));$('institution').disabled=data.institutions.length===1;say('Selecione sua instituição liberada.');}
 $('choices').hidden=false;$('enter').disabled=false;
}catch(e){clear(e.message||'Não foi possível confirmar a sessão.');}
