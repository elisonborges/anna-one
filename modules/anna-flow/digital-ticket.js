(()=>{'use strict';
const $=id=>document.getElementById(id),token=location.hash.slice(1),valid=/^[A-Za-z0-9_-]{43}$/;
const labels={em_espera:'Aguardando atendimento',chamada:'Senha chamada',encaminhada:'Encaminhada a outro serviço',nao_comparecimento:'Não comparecimento registrado',concluida:'Atendimento concluído',cancelada:'Senha cancelada'};
const eventLabels={issue:'Senha emitida',call:'Senha chamada',recall:'Senha chamada novamente',transfer:'Encaminhamento',return_queue:'Retorno à fila',no_show:'Não compareceu',finish:'Atendimento concluído',cancel:'Cancelamento pelo cidadão'};
let timer=null,request=null,stopped=false;
const set=(id,t)=>{$(id).textContent=t||'Não informado'};
function time(x){try{return new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(x))}catch{return 'Horário indisponível'}}
function render(x){
 $('ticket').hidden=false;$('history').hidden=false;set('code',x.code);set('priority',x.priority==='preferencial'?'Preferencial':'Normal');set('status',labels[x.status]||'Estado indisponível');$('status').dataset.state=x.status;
 for(const id of ['institution','unit','service','destination'])set(id,x[id]||'A definir');
 window.flowReportRender?.(x,token);window.flowExperienceRender?.(x,token);
 set('updated','Última atualização: '+time(x.updatedAt));set('expiry','Acesso válido até '+time(x.expiresAt));
 $('limited').hidden=!x.timelineLimited;
 const rows=x.timeline.map(e=>{const li=document.createElement('li'),title=document.createElement('strong'),when=document.createElement('time'),desc=document.createElement('span');title.textContent=eventLabels[e.kind]||'Evento';when.textContent=time(e.at);desc.textContent=[e.institution,e.unit,e.service,e.destination].filter(Boolean).join(' · ');li.append(title,when,desc);return li}).reverse();
 $('timeline').replaceChildren(...rows);set('notice',x.status==='concluida'?'Atendimento finalizado.':x.status==='cancelada'?'Senha cancelada.':'Atualização automática enquanto esta página estiver aberta.');
}
async function load(){
 if(stopped||request||document.hidden)return;
 clearTimeout(timer);$('refresh').disabled=true;request=new AbortController();const controller=request;const timeout=setTimeout(()=>controller.abort(),12000);let delay=15000;
 try{const r=await fetch('/api/digital-ticket',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',referrerPolicy:'no-referrer',body:JSON.stringify({token}),signal:controller.signal});const j=await r.json();
 if(r.status===404){stopped=true;$('ticket').hidden=$('history').hidden=true;$('protocolSection').hidden=true;window.flowExperienceClear?.();$('timeline').replaceChildren();set('notice',j.error||'Senha digital indisponível.');return}
 if(r.status===429){delay=60000;throw Error(j.error)}
 if(!r.ok)throw Error(j.error||'Consulta indisponível.');
 render(j);if(['concluida','cancelada'].includes(j.status)){delay=60000;}
 }catch(e){set('notice','Não foi possível atualizar agora. A informação anterior pode estar desatualizada; acompanhe o painel.');if(!navigator.onLine)delay=30000}
 finally{clearTimeout(timeout);request=null;$('refresh').disabled=false;if(!stopped&&!document.hidden)timer=setTimeout(load,delay)}
}
$('refresh').onclick=load;document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)load()});
if(!valid.test(token)){stopped=true;set('notice','Abra o QR Code individual impresso ou recebido na emissão da senha.')}else load();
})();
