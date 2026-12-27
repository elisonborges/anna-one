// No administrative login here: reuse the existing Portal identity, server validates Master every request.
export const AUTH='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
export const POLICY='https://anna-virtual-teste.elisonborg.workers.dev/admin/virtual-policy';
export const FLAGS=Object.freeze({chat:['Conversa com IA','Permitir novas mensagens públicas ao serviço de conversa.'],skills:['Consultas diretas','Clima, câmbio e Wikipédia quando a conversa estiver habilitada.'],webSearch:['Busca na internet','Consulta Google com fontes quando a conversa estiver habilitada.'],vision:['Visão IA','Análise de imagem enviada conscientemente pelo usuário.'],tts:['Voz neural','API de áudio Gemini, distinta da voz local do navegador.']});
const same=(a,b)=>Object.keys(FLAGS).every(k=>a?.[k]===b?.[k]);
const validFlags=x=>x&&Object.keys(x).length===Object.keys(FLAGS).length&&Object.keys(FLAGS).every(k=>typeof x[k]==='boolean');
function actor(raw){const u=raw?.data?.user||raw?.data?.session?.user;return !raw?.error&&typeof u?.id==='string'&&u.id?u.id:null}
export function tokenSubject(token,now=Date.now()){try{const pieces=token.split('.');if(pieces.length!==3||pieces.some(x=>!x))return null;const p=pieces[1].replace(/-/g,'+').replace(/_/g,'/'),c=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'=')));return typeof c.sub==='string'&&Number.isFinite(c.exp)&&c.exp>now/1000+5?c.sub:null}catch{return null}}
const tokenFrom=r=>typeof r==='string'?r:r?.token||r?.data?.token||r?.data?.jwt||r?.access_token||r?.data?.access_token||r?.data?.session?.access_token;
const timed=p=>new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Tempo excedido na sessão do Portal.')),12000);Promise.resolve(p).then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)})});
export function createPolicyClient({auth,fetcher=fetch}){
 let expected=null;
 async function credential(){const session=await timed(auth.getSession()),id=actor(session);if(!id)throw Error('Entre pelo Portal AnnA One.');if(expected&&expected!==id)throw Error('Conta alterada. Reabra a página pelo Portal.');expected=id;
  let jwt=session.data?.session?.access_token||session.data?.session?.token;
  if(tokenSubject(jwt)!==id)for(const method of ['getJWTToken','getJwtToken','token'])if(typeof auth[method]==='function'){try{jwt=tokenFrom(await timed(auth[method]()));if(tokenSubject(jwt)===id)break}catch{}}
  if(tokenSubject(jwt)!==id){const r=await fetcher(AUTH+'/token',{credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});if(r.ok)jwt=tokenFrom(await r.json())}
  if(tokenSubject(jwt)!==id||actor(await timed(auth.getSession()))!==id)throw Error('Sessão do Portal não confirmada.');return {jwt,id};
 }
 async function request(method='GET',payload){const {jwt,id}=await credential();
  const r=await fetcher(POLICY,{method,headers:{Authorization:'Bearer '+jwt,...(method==='PUT'?{'Content-Type':'application/json'}:{})},...(method==='PUT'?{body:JSON.stringify(payload)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  const data=await r.json();if(actor(await timed(auth.getSession()))!==id)throw Error('Conta alterada. Confira o estado antes de repetir.');
  if(!r.ok){const e=Error(typeof data.error==='string'?data.error:'Autorização ou política indisponível.');e.status=r.status;throw e}
  if(data.format!=='anna-virtual-policy-v1'||!Number.isSafeInteger(data.revision)||data.revision<0||!validFlags(data.flags)||!Array.isArray(data.history))throw Error('Resposta inválida da política.');return data;
 }
 return {request};
}
export function updatePayload(state,flags,reason,confirmed){if(!state||!validFlags(flags)||!Number.isSafeInteger(state.revision)||!confirmed||typeof reason!=='string'||reason.trim().length<3||reason.length>180||same(state.flags,flags))throw Error('Confira alterações e informe justificativa.');return {expectedRevision:state.revision,flags:{...flags},reason:reason.trim()}}
function init(doc,client){
 const $=id=>doc.getElementById(id),panel=$('virtualAdminPanel'),status=$('virtualAdminStatus'),saveStatus=$('policySaveStatus'),form=$('policyForm'),save=$('savePolicy'),confirm=$('policyConfirm'),reason=$('policyReason');let state=null,busy=false,generation=0;
 const flags=Object.fromEntries(Object.entries(FLAGS).map(([key,[label,hint]])=>{const node=doc.createElement('label');node.className='flag';const input=doc.createElement('input');input.type='checkbox';input.id='flag-'+key;const text=doc.createElement('span'),strong=doc.createElement('strong'),small=doc.createElement('span');strong.textContent=label;small.textContent=hint;text.append(strong,small);node.append(input,text);$('policyFlags').append(node);return [key,input]}));
 const currentFlags=()=>Object.fromEntries(Object.entries(flags).map(([k,input])=>[k,input.checked]));
 function sync(){for(const input of Object.values(flags))input.disabled=busy;reason.disabled=busy;confirm.disabled=busy;save.disabled=busy||!state||same(state.flags,currentFlags())||!confirm.checked||reason.value.trim().length<3;$('resetPolicy').disabled=busy;$('reloadPolicy').disabled=busy}
 function reset(){if(state)for(const k of Object.keys(flags))flags[k].checked=state.flags[k];reason.value='';confirm.checked=false;sync()}
 function hide(){generation++;state=null;panel.hidden=true;for(const i of Object.values(flags))i.checked=false;reason.value='';confirm.checked=false;$('policyHistory').replaceChildren();$('policyRevision').textContent='';saveStatus.textContent='';sync()}
 function render(data){state=data;panel.hidden=false;$('portalLogin').hidden=true;status.textContent='Autorização Master confirmada pelo servidor.';$('policyRevision').textContent='Revisão '+data.revision+(data.updatedAt?' · '+new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Fortaleza'}).format(new Date(data.updatedAt)):' · configuração inicial, preserva o comportamento existente.');
  reset();const history=$('policyHistory');history.replaceChildren();if(!data.history.length){const p=doc.createElement('p');p.textContent='Nenhuma alteração registrada.';history.append(p)}
  for(const row of data.history){const item=doc.createElement('article'),title=doc.createElement('strong'),p=doc.createElement('p'),detail=doc.createElement('p');title.textContent='Revisão '+row.revision+' · '+(row.updatedAt?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Fortaleza'}).format(new Date(row.updatedAt)):'Data indisponível');p.textContent=row.reason||'';detail.textContent=Object.keys(FLAGS).filter(k=>row.before?.[k]!==row.after?.[k]).map(k=>FLAGS[k][0]+': '+(row.after?.[k]?'disponível':'desabilitado')).join(' · ');item.append(title,p,detail);history.append(item)}
 }
 async function refresh(){if(busy)return;hide();const seq=generation;busy=true;sync();status.textContent='Consultando autorização Master…';$('portalLogin').hidden=false;try{const data=await client.request();if(seq===generation)render(data)}catch(e){if(seq===generation)status.textContent=e.message}finally{busy=false;sync()}}
 form.addEventListener('input',sync);$('resetPolicy').onclick=()=>{reset();saveStatus.textContent='Alterações locais descartadas.'};$('reloadPolicy').onclick=refresh;
 form.onsubmit=async e=>{e.preventDefault();if(busy||!state)return;let payload;try{payload=updatePayload(state,currentFlags(),reason.value,confirm.checked)}catch(e){saveStatus.textContent=e.message;return}
  busy=true;sync();const seq=generation;saveStatus.textContent='Aplicando política…';try{const data=await client.request('PUT',payload);if(seq===generation){render(data);saveStatus.textContent=data.changed?'Política atualizada e registrada.':'Nenhuma alteração necessária.'}}catch(e){if(seq===generation){hide();status.textContent='Não foi possível confirmar a alteração: '+e.message+' Confira o estado antes de repetir.';$('portalLogin').hidden=false}}finally{busy=false;sync()}
 };
 doc.addEventListener('visibilitychange',()=>{if(doc.hidden)hide();else refresh()});globalThis.addEventListener('pageshow',e=>{if(e.persisted)refresh()});refresh();
}
if(typeof document!=='undefined'){
 try{const sdk=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');init(document,createPolicyClient({auth:sdk.createAuthClient(AUTH)}))}
 catch{document.getElementById('virtualAdminStatus').textContent='Sessão do Portal indisponível. Reabra pelo login central.'}
}
