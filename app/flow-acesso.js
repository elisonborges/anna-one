const $=id=>document.getElementById(id),say=s=>$('status').textContent=s;
const BASE='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev/v1/flow/context';
const FLOW='https://flow.annaone.com.br';
const validToken=v=>typeof v==='string'&&v.split('.').length===3;
let jwt='',context;
async function portalToken(auth,session){
 let token=session?.data?.session?.access_token||session?.data?.session?.token;
 if(validToken(token))return token;
 const r=await fetch(BASE+'/token',{credentials:'include',cache:'no-store'});if(!r.ok)throw Error('Renove sua sessão no Portal AnnA One.');
 const j=await r.json();token=typeof j==='string'?j:j?.token||j?.data?.token||j?.access_token;
 if(!validToken(token))throw Error('Não foi possível obter a credencial do Portal.');return token
}
async function enter(){
 if(!context||$('enter').disabled)return;$('enter').disabled=true;say('Confirmando autorização específica do Flow…');
 try{
  const institutionId=context.master?null:$('institution').value;if(!context.master&&!institutionId)throw Error('Selecione sua instituição autorizada.');
  const r=await fetch(FLOW+'/api/portal-flow/session',{method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},credentials:'include',cache:'no-store',body:JSON.stringify({institutionId})});
  const d=await r.json();if(!r.ok)throw Error(d.error||'Acesso não autorizado.');
  const allowed=['/admin.html#overview','/operator.html'];if(!allowed.includes(d.redirect))throw Error('Destino não autorizado.');
  location.replace(FLOW+d.redirect)
 }catch(e){say(e.message);$('enter').disabled=false}
}
$('enter').onclick=enter;
try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');
 const auth=createAuthClient(BASE),session=await auth.getSession();
 if(!session?.data?.user&&!session?.data?.session?.user){location.replace('login-neon.html?next=flow');throw Error('Entre pelo Portal.')}
 jwt=await portalToken(auth,session);
 const r=await fetch(WORKER,{headers:{Authorization:'Bearer '+jwt},cache:'no-store'}),data=await r.json();
 if(!r.ok||data.authenticated!==true||data.scope!=='flow-context-v1')throw Error(data.error||'Acesso não validado.');
 context=data;
 if(data.master){$('institutionField').hidden=true;say('Master do Portal autorizado.');$('choices').hidden=false}
 else if(data.institutions?.length){$('institution').replaceChildren(...data.institutions.map(x=>new Option(x.name,x.institution_id)));$('institution').disabled=data.institutions.length===1;$('choices').hidden=false;say('Selecione sua instituição liberada.')}
 else say('AnnA Flow não está liberado para sua conta. Solicite a autorização no Portal AnnA One.');
}catch(e){say(e.message);$('login').hidden=false}
