(()=>{'use strict';
const $=id=>document.getElementById(id);
const labels={sempre:'Sempre / normal',aprovado:'Aprovado',pendencia:'Pendência',alternativa:'Alternativa',retorno:'Retorno'};
let request=null,state=null,active=null,serial=0,pauseSerial=0,pauseTimer=null,pauseBusy=false;
function selectOutcome(){
 const select=$('workflowOutcome');if(!active){select.replaceChildren(new Option(labels.sempre,'sempre'));return}
 const target=$('transferService').value,edges=active.transitions.filter(e=>String(e.to)===target),previous=select.value;
 select.replaceChildren(...edges.map(e=>new Option(labels[e.outcome]+(e.approval?' · exige aprovação':''),e.outcome)));
 if(edges.some(e=>e.outcome===previous))select.value=previous;
 $('transfer').disabled=!edges.length;
}
async function refreshPause(){
 if(!request||!$('unit').value||!$('destination').value)return;
 const unit=$('unit').value,dest=$('destination').value,n=++pauseSerial;
 try{
  const j=await request('/api/workflows?unit='+encodeURIComponent(unit)+'&pauses=1');if(n!==pauseSerial||unit!==$('unit').value||dest!==$('destination').value)return;
  const p=j.pauses.find(x=>String(x.destination_id)===dest),current=state?.currents?.[String(dest)];
  $('pauseStatus').textContent=p?'Guichê em pausa até '+new Date(p.expires_at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'. Motivo: '+p.reason+'.':'Guichê disponível para chamadas.';
  $('pauseDesk').disabled=!!current||!!p||pauseBusy;$('resumeDesk').disabled=!p||pauseBusy;$('call').disabled=!!p;
  clearTimeout(pauseTimer);if(p)pauseTimer=setTimeout(refreshPause,Math.max(1000,new Date(p.expires_at)-Date.now()+1000));
 }catch(e){if(n===pauseSerial)$('pauseStatus').textContent=e.message}
}
async function render(call,s,routes){
 request=call;state=s;const unit=$('unit').value,dest=$('destination').value,c=s.currents?.[String(dest)],n=++serial;active=null;
 $('workflowStep').hidden=true;for(const o of $('transferService').options)o.disabled=false;selectOutcome();refreshPause();
 if(!c?.journeyId)return;
 try{
  const j=await request('/api/workflows?unit='+encodeURIComponent(unit)+'&journey='+encodeURIComponent(c.journeyId));
  if(n!==serial||unit!==$('unit').value||dest!==$('destination').value)return;
  const f=j.workflow;if(!f||f.status!=='running')return;active=f;$('workflowStep').hidden=false;
  const desc=f.deadlineMinutes>0?' · Prazo orientativo '+f.deadlineMinutes+' min'+(Date.now()-new Date(f.enteredAt)>f.deadlineMinutes*60000?' (excedido).':'.'):'';
  const names=Array.from($('transferService').options),targets=f.transitions.map(e=>(names.find(o=>String(o.value)===String(e.to))?.textContent||('Serviço '+e.to))+' ('+labels[e.outcome]+(e.approval?', aprovação necessária':'')+')');
  $('workflowInfo').textContent='Fluxo '+f.name+' · versão '+f.version+desc+'. '+(f.canFinish?'Etapa final: atendimento pode ser concluído.':'Próximas transições: '+targets.join('; ')+'.');
  for(const o of names)o.disabled=!f.transitions.some(e=>String(e.to)===String(o.value));
  if(!f.transitions.some(e=>String(e.to)===$('transferService').value)){const first=names.find(o=>!o.disabled);if(first)$('transferService').value=first.value}
  $('finish').disabled=!f.canFinish;$('centerTransfer').disabled=true;$('centerTransferBox').hidden=true;selectOutcome();
 }catch(e){if(n===serial){$('workflowStep').hidden=false;$('workflowInfo').textContent='Não foi possível consultar as regras do fluxo; o servidor ainda valida as transições.'}}
}
$('transferService').addEventListener('change',selectOutcome);
$('destination').addEventListener('change',refreshPause);
async function pause(action){if(!request||pauseBusy||!$('destination').value)return;const unit=$('unit').value,destinationId=Number($('destination').value);if(!confirm(action==='pause'?'Pausar este guichê? Novas chamadas serão bloqueadas.':'Retomar as chamadas neste guichê?'))return;pauseBusy=true;$('pauseDesk').disabled=$('resumeDesk').disabled=true;try{await request('/api/workflows?unit='+encodeURIComponent(unit),{action,destinationId,reason:$('pauseReason').value,minutes:Number($('pauseMinutes').value)});await refreshPause()}catch(e){$('pauseStatus').textContent=e.message}finally{pauseBusy=false;refreshPause()}}
$('pauseDesk').onclick=()=>pause('pause');$('resumeDesk').onclick=()=>pause('resume');
window.flowOperatorWorkflow={render};
})();
