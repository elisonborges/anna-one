const $=id=>document.getElementById(id),say=s=>$('status').textContent=s;
const BASE='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev/v1/nexus/context';
const NEXUS='https://nexus.annaone.com.br';
const tokenOK=v=>typeof v==='string'&&v.split('.').length===3;
let auth;
async function tokenOf(session){
 let token=session?.data?.session?.access_token;
 if(tokenOK(token))return token;
 const r=await fetch(BASE+'/token',{credentials:'include',cache:'no-store'});if(!r.ok)throw Error('Renove a sessão no Portal AnnA One.');
 const j=await r.json();token=typeof j==='string'?j:j?.token||j?.data?.token||j?.access_token;
 if(!tokenOK(token))throw Error('Credencial do Portal indisponível.');return token
}
async function enter(){
 $('enter').disabled=true;try{
  const session=await auth.getSession();
  if(!session?.data?.user&&!session?.data?.session?.user){location.replace('login-neon.html?next=nexus');return}
  const token=await tokenOf(session);
  const c=await fetch(WORKER,{headers:{Authorization:'Bearer '+token},cache:'no-store'}),data=await c.json();
  if(!c.ok||data.scope!=='nexus-context-v1'||data.authenticated!==true)throw Error(data.error||'Autorização não validada.');
  if(!data.master&&!data.institutions?.length)throw Error('AnnA Nexus não liberado para sua conta. Solicite autorização no Portal.');
  $('scope-summary').textContent=data.master?'Master autorizado.':data.institutions.length+' organização(ões) autorizada(s).';
  $('choices').hidden=false;say('Confirmando sua sessão segura do Nexus…');
  const r=await fetch(NEXUS+'/api/portal-nexus/session',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},credentials:'include',cache:'no-store',body:'{}'});
  const d=await r.json();if(!r.ok||d.redirect!=='/')throw Error(d.error||'Sessão Nexus indisponível.');
  location.replace(NEXUS+'/');
 }catch(e){say(e.message);$('login').hidden=false;$('choices').hidden=false;$('enter').disabled=false}
}
$('enter').onclick=()=>{if(auth)enter()};
try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');auth=createAuthClient(BASE);
 const params=new URLSearchParams(location.search);
 if(params.get('trocar')==='1'||params.get('sair')==='1'){
  const r=await auth.signOut();if(r?.error)throw r.error;
  location.replace(params.get('trocar')==='1'?'login-neon.html?next=nexus':'login-neon.html?signed_out=1');
 }else await enter();
}catch(e){say(e.message||'Não foi possível acessar o Portal.');$('login').hidden=false}
