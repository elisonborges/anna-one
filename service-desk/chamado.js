'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const params=new URLSearchParams(location.search),raw=(params.get('protocolo')||'').trim().toUpperCase();
 const protocol=/^[A-Z0-9_-]{1,80}$/.test(raw)?raw:'';
 const official='https://annaone.com.br/service-desk/';
 const query=new URLSearchParams({protocolo:protocol});
 const loginUrl=official+'login.html?'+query;
 const retryKey='anna_sd_view_retry:'+protocol;
 const labels={created:'Abertura',assigned:'Encaminhado',open:'Aberto / reaberto',in_progress:'Em atendimento',pending:'Pendente',resolved:'Resolvido',closed:'Encerrado',requester_reply:'Resposta do solicitante'};
 const fmt=value=>{const d=new Date(value);return Number.isNaN(d.valueOf())?'—':d.toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});};
 const node=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
 function fail(text,canLogin=false){$('feedback').textContent=text;$('ticket').hidden=true;$('open-ticket').hidden=true;$('login').hidden=!canLogin;$('login').href=loginUrl+'&revoked=1';}
 function session(){try{const s=JSON.parse(sessionStorage.getItem('anna_sd_session')||'null');return s&&typeof s.token==='string'&&typeof s.portalToken==='string'&&s.expiresAt>Date.now()?s:null;}catch(_){return null;}}
 function loadLogin(){location.replace(loginUrl);}
 async function load(){
  if(location.origin!=='https://annaone.com.br'){location.replace(official+'chamado.html'+(protocol?'?'+query:''));return;}
  if(!protocol){fail('Protocolo inválido. Abra o Service Desk para localizar o chamado.');$('open-ticket').href=official;$('open-ticket').hidden=false;return;}
  const s=session();if(!s){loadLogin();return;}
  try{
   const response=await fetch('https://anna-service-desk-api.elisonborg.workers.dev/api/v1/ticket-view?'+new URLSearchParams({protocol}),{headers:{Authorization:'Bearer '+s.token,'X-Portal-Authorization':'Bearer '+s.portalToken},cache:'no-store'});
   if(response.status===401){const prev=Number(sessionStorage.getItem(retryKey)||0);sessionStorage.removeItem('anna_sd_session');if(Date.now()-prev>120000){sessionStorage.setItem(retryKey,String(Date.now()));loadLogin();return;}fail('Sessão indisponível. Entre novamente pelo Portal.',true);return;}
   if(response.status===403){fail('Seu acesso ao Service Desk não está autorizado nesta conta. Entre pelo Portal ou solicite liberação.',true);return;}
   if(response.status===404){fail('Chamado não localizado ou indisponível para esta conta. Confira o protocolo ou entre pelo Portal com a conta autorizada.',true);return;}
   if(!response.ok){fail('Não foi possível carregar a atualização. Atualize a página e tente novamente.');return;}
   const d=await response.json();if(!d||typeof d.protocol!=='string')throw Error('invalid');
   sessionStorage.removeItem(retryKey);
   $('heading').textContent='Chamado '+d.protocol;
   $('ticket-status').textContent=(labels[d.status]||'Situação indisponível')+(d.is_test?' · HOMOLOGAÇÃO':'');$('ticket-status').dataset.current=d.status;
   const fields=[['Assunto',d.title],['Organização / unidade',[d.tenant_name,d.unit_name].filter(Boolean).join(' · ')],['Categoria',d.category],['Abertura',fmt(d.created_at)]];
   for(const [label,value] of fields){const box=node('div','');box.append(node('dt',label),node('dd',value||'—'));$('ticket-meta').append(box);}
   $('ticket-description').textContent=d.description||'—';
   const history=[...(d.events||[]),...(d.replies||[]).map(r=>({kind:'requester_reply',public_message:r.message,created_at:r.created_at}))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
   for(const e of history){const li=node('li','');li.append(node('strong',labels[e.kind]||'Atualização'),node('small',fmt(e.created_at)));if(e.public_message){const p=node('p',e.public_message);p.className='event-message';li.append(p);}$('ticket-events').append(li);}
   if(!history.length)$('ticket-events').append(node('li','Nenhuma atualização pública registrada.'));
   $('feedback').hidden=true;$('ticket').hidden=false;
   const open=$('open-ticket');open.href=official+'?'+new URLSearchParams({protocolo:d.protocol});open.hidden=false;
   open.onclick=()=>{if(/^[0-9a-f-]{36}$/i.test(d.unit_id||''))sessionStorage.setItem('anna_sd_scope',d.unit_id);};
  }catch(_){fail('Não foi possível consultar o chamado. Tente atualizar a página.');}
 }
 load();
})();
