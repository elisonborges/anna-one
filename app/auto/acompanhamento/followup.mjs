const $=id=>document.getElementById(id),labels={received:'Veículo recebido',quote_pending:'Aguardando aprovação do orçamento',quote_approved:'Orçamento aprovado',quote_rejected:'Orçamento recusado',waiting:'Aguardando início do serviço',working:'Serviço em execução',ready:'Pronto para retirada',delivered:'Veículo entregue',canceled:'Atendimento cancelado'};
let token=location.hash.match(/^#chave=([a-f0-9]{64})$/)?.[1]||null,busy=false;
history.replaceState(null,'',location.pathname);
const date=x=>new Date(x).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
async function load(){
 if(busy)return;
 $('followup').hidden=true;$('retry').hidden=true;
 if(!token){$('message').textContent='Link indisponível. Solicite um novo link à oficina.';return}
 busy=true;$('message').textContent='Consultando situação…';
 try{
  const r=await fetch('https://anna-auto.elisonborg.workers.dev/v1/followup/view',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
  if(r.status===404){token=null;throw Error('Link indisponível. Solicite um novo link à oficina.')}
  if(!r.ok)throw Error('Não foi possível consultar. Tente novamente.');
  const d=await r.json(),f=d.followup;
  if(d.pilot!==true||!f||!Object.hasOwn(labels,f.status)||!(/^(AU|OS)-[A-F0-9]{8}$/.test(f.protocol))||!Number.isFinite(Date.parse(f.updatedAt))||!Number.isFinite(Date.parse(d.expiresAt)))throw Error('Consulta não confirmada.');
  $('expected').hidden=!f.expectedAt||!Number.isFinite(Date.parse(f.expectedAt));$('expected').textContent=$('expected').hidden?'':'Previsão estimada de retirada: '+date(f.expectedAt)+' (sujeita a confirmação)';$('protocol').textContent=f.protocol;$('status').textContent=labels[f.status];$('updated').textContent='Última atualização: '+date(f.updatedAt);$('expiry').textContent='Link válido até '+date(d.expiresAt);$('message').textContent='Situação atual do atendimento';$('followup').hidden=false;
 }catch(e){$('message').textContent=token?'Consulta não concluída. Tente novamente.':'Link indisponível. Solicite um novo link à oficina.'}
 finally{busy=false;$('retry').hidden=!token}
}
$('retry').onclick=()=>void load();void load();
