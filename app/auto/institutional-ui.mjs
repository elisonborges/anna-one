const $=id=>document.getElementById(id),el=(tag,text)=>{const x=document.createElement(tag);x.textContent=text;return x},money=x=>(x/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),date=x=>x.split('-').reverse().join('/'),civil=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x)),latest=(a,k)=>Object.values(Object.fromEntries((a||[]).map(x=>[x[k],x]))),statuses={draft:'Em preparação',reviewed:'Conferido internamente',closed:'Encerrado',cancelled:'Cancelado'},caseLabels={scope:'Escopo e condições de atendimento conferidos',conditions:'Prazos e condições comerciais conferidos',documents:'Referências documentais conferidas'},billingLabels={acceptance:'Entrega e aceite interno conferidos',amount:'Valor e vínculo com contrato conferidos',documentReference:'Referências para conferência fiscal verificadas'};
const initial=keys=>Object.fromEntries(Object.keys(keys).map(k=>[k,false]));
export function institutionalUi({getUnit,submit,canWrite}){
 let state,data,contracts;
 const options=(id,arr,label,value)=>{const s=$(id),old=s.value;s.replaceChildren(new Option('Selecione…',''),...arr.map(x=>new Option(label(x),value(x))));if([...s.options].some(x=>x.value===old))s.value=old};
 const cs=()=>latest(data?.cases,'caseId'),bs=()=>latest(data?.billing,'billingId'),chosen=()=>cs().find(x=>x.caseId===$('institutional-select').value),bill=()=>bs().find(x=>x.billingId===$('billing-select').value);
 function customerOptions(){const k=$('institutional-kind').value;options('institutional-customer',(state?.customers||[]).filter(x=>x.kind==='public_body'||(x.kind==='company'&&k==='institutional')),x=>x.label,x=>x.id);contractOptions()}
 function contractOptions(){const c=$('institutional-customer').value;options('institutional-contract',latest(contracts?.contracts,'contractId').filter(x=>state?.fleets.find(f=>f.id===x.fleetId)?.customerId===c),x=>x.label,x=>x.contractId);controls()}
 function workflow(container,x,keys,type,idKey){
  container.replaceChildren();if(!x)return;
  container.append(el('h3',x.label?x.label+' · '+statuses[x.status]:x.orderCode+' · '+statuses[x.status]));
  if(x.label){container.append(el('p','Prazo de referência: '+date(x.deadline)+' · '+(x.kind==='tender'?'Licitação fictícia':'Atendimento institucional')));}
  else container.append(el('p','Entrega: '+date(x.deliveredOn)+' · orçamento aprovado: '+money(x.totalCents)));
  const inputs={},field=el('fieldset','');field.append(el('legend','Conferência interna'));
  for(const [k,label] of Object.entries(keys)){const l=el('label',''),i=document.createElement('input');l.className='inline';i.type='checkbox';i.checked=!!x.checklist[k];i.disabled=!canWrite()||x.status!=='draft';l.append(i,document.createTextNode(' '+label));field.append(l);inputs[k]=i}
  container.append(field);
  const actions=el('div','');actions.className='auto-actions';
  const run=(status)=>{if(!canWrite())return;const checklist=Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.checked]));submit(type,{id:crypto.randomUUID(),unitId:getUnit().id,[idKey]:x[idKey],revision:x.revision,status,checklist})};
  const button=(label,status)=>{const b=el('button',label);b.type='button';b.disabled=!canWrite();b.onclick=()=>{if(status==='closed'||status==='cancelled'){if(!confirm('Confirmar '+label.toLowerCase()+'? O histórico permanecerá.'))return;}run(status)};actions.append(b);return b};
  if(x.status==='draft'){button('Salvar conferência','draft');const review=button('Concluir conferência','reviewed');const update=()=>review.disabled=!canWrite()||!Object.values(inputs).every(i=>i.checked);for(const i of Object.values(inputs))i.onchange=update;update();button('Cancelar registro','cancelled')}
  if(x.status==='reviewed'){button('Encerrar registro','closed');button('Cancelar registro','cancelled')}
  container.append(actions);
  if(!x.label&&['reviewed','closed'].includes(x.status)){
   const b=el('button','Baixar resumo de conferência');b.type='button';b.className='secondary';b.onclick=()=>{
    const c=cs().find(z=>z.caseId===x.caseId);if(!c)return;
    const body=['ANNA AUTO — RESUMO INTERNO FICTÍCIO','SEM VALOR FISCAL — NÃO É NOTA FISCAL, RECIBO OU AUTORIZAÇÃO DE PAGAMENTO',c.label,'OS: '+x.orderCode,'Entrega: '+date(x.deliveredOn),'Valor aprovado: '+money(x.totalCents),'Processo: '+statuses[c.status],'Conferência: '+statuses[x.status],...Object.entries(billingLabels).map(([k,l])=>(x.checklist[k]?'Conferido: ':'Pendente: ')+l),'Nenhum documento foi transmitido. Encaminhamento real depende de conferência contábil e autorização.'].join('\n');
    const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='AnnA-Auto-conferencia-'+x.orderCode+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
   };container.append(b);
  }
 }
 function detail(){
  const c=chosen();workflow($('institutional-detail'),c,caseLabels,'institutional-case','caseId');
  options('billing-service',c?.status==='reviewed'?(contracts?.services||[]).filter(x=>x.contractId===c.contractId&&!bs().some(b=>b.serviceId===x.id)):[],x=>x.orderCode+' · '+money(x.totalCents),x=>x.id);
  options('billing-select',bs().filter(x=>x.caseId===c?.caseId),x=>x.orderCode+' · '+statuses[x.status],x=>x.billingId);
  workflow($('billing-detail'),bill(),billingLabels,'institutional-billing','billingId');controls();
 }
 function controls(){const writable=!!data&&canWrite();for(const e of $('institutional-form').querySelectorAll('button,input,select'))e.disabled=!writable;
 $('institutional-save').disabled=!writable||!$('institutional-customer').value;$('billing-create').disabled=!writable||!$('billing-service').value||chosen()?.status!=='reviewed';
 for(const id of ['institutional-detail','billing-detail'])for(const b of $(id).querySelectorAll('button,input[type=checkbox]'))if(!writable&&b.textContent!=='Baixar resumo de conferência')b.disabled=true;
 }
 $('institutional-kind').onchange=customerOptions;$('institutional-customer').onchange=contractOptions;$('institutional-select').onchange=detail;$('billing-select').onchange=detail;$('billing-service').onchange=controls;
 $('institutional-form').onsubmit=e=>{e.preventDefault();if(!data||!canWrite())return;const id=crypto.randomUUID();submit('institutional-case',{id,caseId:id,unitId:getUnit().id,revision:0,customerId:$('institutional-customer').value,contractId:$('institutional-contract').value||null,label:'Processo fictício '+Number($('institutional-number').value),kind:$('institutional-kind').value,deadline:$('institutional-deadline').value,status:'draft',checklist:initial(caseLabels)})};
 $('billing-create').onclick=()=>{const c=chosen();if(c?.status==='reviewed'&&canWrite()){const id=crypto.randomUUID();submit('institutional-billing',{id,billingId:id,unitId:getUnit().id,revision:0,caseId:c.caseId,caseRevision:c.revision,serviceId:$('billing-service').value,status:'draft',checklist:initial(billingLabels)})}};
 function render(s,cd,d){state=s;contracts=cd;data=d;$('institutional-unavailable').hidden=!!d||!s;if(!$('institutional-deadline').value)$('institutional-deadline').value=civil(Date.now());customerOptions();options('institutional-select',cs(),x=>x.label+' · '+statuses[x.status],x=>x.caseId);detail()}
 return {render,controls,refreshControls:detail,clear:()=>render(null,null,null)};
}
