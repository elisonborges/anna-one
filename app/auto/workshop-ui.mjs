const L={evaluation:'Avaliação administrativa',service:'Mão de obra (simulação)',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro item fictício'};
const catalogTitle=i=>i.code==='catalog_part'?i.catalog?.sku+' · '+i.catalog?.title:L[i.code];
const norm=v=>String(v||'').trim().toLocaleLowerCase('pt-BR');
const fits=(f,v)=>!!v&&f.vehicleType===v.vehicleType&&norm(f.brand)===norm(v.brand)&&norm(f.model)===norm(v.model)&&v.modelYear>=f.yearFrom&&v.modelYear<=f.yearTo;
const Q={awaiting:'Aguardando decisão',approved:'Aceite simulado',rejected:'Recusado'};
const quoteLabel=q=>q?.decision==='private_link_pilot'?(q.status==='approved'?'Aceito pelo link privado':'Recusado pelo link privado'):Q[q?.status];
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const O={waiting:'Aguardando box',working:'Em execução',ready:'Pronto para retirada',delivered:'Entregue',canceled:'Cancelada'};
const exceptionLabels={cancel_os:'OS cancelada',reopen_os:'OS reaberta',correct_task:'Item corrigido para pendente'},reasons={customer_request:'Solicitação do cliente',duplicate:'Registro duplicado',wrong_entry:'Erro de cadastro',unavailable_part:'Peça indisponível',checked_by_mistake:'Conclusão marcada por engano',redo_required:'Retrabalho necessário',administrative:'Ajuste administrativo'};
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const $=id=>document.getElementById(id),e=(tag,t)=>{const x=document.createElement(tag);if(t!==undefined)x.textContent=t;return x};
function label(t,x){const l=e('label',t);l.append(x);return l}
function select(entries){const s=e('select');for(const [k,v] of entries)s.append(new Option(v,k));return s}
function button(t,fn,secondary=false){const b=e('button',t);b.type='button';if(secondary)b.className='secondary';b.onclick=fn;return b}
export function workshopUi({getUnit,submit,submitLink,getHandoff,canWrite,openInspection}){
 let state=null,events=[],links=null,catalogData=null,teamData=null,current=null,generated=null,followups=null,followupGenerated=null,supplements=null,supplementGenerated=null,inspections=null;
 const root=$('workshop-detail'),yard=$('workshop-yard'),choice=$('workshop-intake');
 function clear(){state=null;events=[];links=null;followups=null;followupGenerated=null;supplements=null;supplementGenerated=null;inspections=null;catalogData=null;teamData=null;generated=null;current=null;choice.replaceChildren();root.replaceChildren();yard.replaceChildren()}
 function latest(i){return events.filter(x=>x.intakeId===i).at(-1)}
 function render(s,es,ls=null,cd=null,td=null,fs=null,ss=null,vs=null){
  state=s;events=es||[];inspections=Array.isArray(vs)?vs:null;supplements=Array.isArray(ss)?ss:null;if(supplementGenerated&&(!s?.unit?.active||!supplements?.some(g=>g.id===supplementGenerated.id&&g.status==='pending')))supplementGenerated=null;followups=Array.isArray(fs)?fs:null;if(followupGenerated&&(!s?.unit?.active||!followups?.some(g=>g.id===followupGenerated.id&&g.status==='active')))followupGenerated=null;catalogData=cd;teamData=td;links=Array.isArray(ls)?ls:null;if(generated&&(!s?.unit?.active||!links?.some(g=>g.id===generated.id&&g.status==='active')))generated=null;
  const old=current,arr=s?.intakes||[];choice.replaceChildren(...arr.map(i=>new Option(i.code+' · '+(s.vehicles.find(v=>v.id===i.vehicleId)?.plate||'Veículo'),i.id)));
  current=arr.some(x=>x.id===old)?old:(arr[0]?.id||null);if(current)choice.value=current;paint();
 }
 function action(a,extra={}){const u=getUnit(),v=latest(current);if(!u?.active||!current||!canWrite())return;return submit({id:crypto.randomUUID(),unitId:u.id,intakeId:current,revision:v?.revision||0,action:a,...extra})}
 function paint(){
  const u=getUnit();root.replaceChildren();yard.replaceChildren();
  for(const i of state?.intakes||[]){const v=latest(i.id)?.snapshot;const row=e('article');row.className='auto-row';row.append(e('strong',i.code+' · '+(state.vehicles.find(x=>x.id===i.vehicleId)?.plate||'Veículo')),e('small',v?.order?O[v.order.status]+(v.order.box?' · Box '+v.order.box:''):(v?.quote?quoteLabel(v.quote):'Aguardando orçamento')));yard.append(row)}
  if(!yard.childNodes.length)yard.append(e('p','Nenhuma entrada.'));
  const v=latest(current)?.snapshot||{},q=v.quote,o=v.order,extras=(supplements||[]).filter(x=>x.intakeId===current),unresolved=extras.some(x=>['pending','unavailable','approve'].includes(x.status));
  if(!current){root.append(e('p','Registre a entrada na Recepção para começar.'));return}
  const required=state?.intakes.find(i=>i.id===current)?.inspectionRequired===true,receipt=inspections?.some(x=>x.intakeId===current&&x.phase==='receipt'),delivery=inspections?.some(x=>x.intakeId===current&&x.phase==='delivery');
  if(required&&!q&&!receipt){root.append(e('p','Registre a vistoria de entrada antes de criar o orçamento.'),button('Abrir vistoria de entrada',()=>openInspection(current),true));controls();return}
  if(q){const h=e('h3','Orçamento nº '+q.number+' · '+quoteLabel(q));root.append(h);const list=e('ul');for(const i of q.items){const li=e('li',catalogTitle(i)+' · '+i.qty+' × '+money(i.unitCents));if(i.code==='catalog_part')li.append(e('small',' · A confirmar no estoque; nenhuma reserva.'));list.append(li)}root.append(list,e('p','Total estimado: '+money(q.totalCents)));}
  if(!o&&q?.status!=='approved'&&(q?.number||0)<8){
   const f=e('form');f.className='auto-quote-form';const fieldset=e('fieldset');fieldset.append(e('legend','Itens do orçamento fictício'));const rows=e('div');fieldset.append(rows);
   function add(item={code:'service',qty:1,unitCents:5000}){if(rows.children.length>=8)return;const r=e('div');r.className='auto-quote-line';
    const intake=state.intakes.find(x=>x.id===current),v=state.vehicles.find(x=>x.id===intake?.vehicleId),eligible=(catalogData?.parts||[]).filter(x=>x.enabled&&fits(x.fitment,v)),refs=new Map((catalogData?.reference?.packet?.products||[]).map(x=>[x.sku,x]));
    const code=select([...Object.entries(L),...eligible.map(x=>['cat:'+x.partId+':'+x.revision,x.sku+' · Peça fictícia '+x.sku.slice(-4)])]);
    const previous=item.code==='catalog_part'?'cat:'+item.partId+':'+item.partRevision:item.code;if(![...code.options].some(o=>o.value===previous))code.append(new Option(catalogTitle(item)+' (revisão antiga; selecione novamente)',previous));code.value=previous;
    const qty=e('input');qty.type='number';qty.min=1;qty.max=100;qty.value=item.qty;qty.required=true;const val=e('input');val.type='number';val.min='0.01';val.max='10000';val.step='0.01';val.value=(item.unitCents/100).toFixed(2);val.required=true;
    const note=e('small','');note.className='auto-quote-stock';function advisory(updatePrice){const p=eligible.find(x=>code.value==='cat:'+x.partId+':'+x.revision),ref=p?refs.get(p.sku):null;if(code.value.startsWith('cat:')){note.textContent=p?(ref?'Saldo de referência: '+ref.stockMillis/1000+' un. Confira no estoque; sem reserva.':'Sem referência de saldo; confira no estoque.'):'Revisão antiga; selecione peça compatível atual.';if(updatePrice&&ref&&ref.priceCents>=1&&ref.priceCents<=1000000)val.value=(ref.priceCents/100).toFixed(2)}else note.textContent=''}
    code.onchange=()=>advisory(true);advisory(false);const rm=button('Remover item',()=>{if(rows.children.length>1)r.remove()},true);r.append(label('Item',code),label('Qtd.',qty),label('Valor unitário (R$)',val),rm,note);rows.append(r)}
   for(const item of q?.items||[{code:'service',qty:1,unitCents:5000}])add(item);
   fieldset.append(button('Adicionar item',()=>add(),true));f.append(fieldset);const save=e('button',q?'Salvar nova revisão':'Criar orçamento');save.type='submit';f.append(save);f.onsubmit=ev=>{ev.preventDefault();let items=[...rows.children].map(r=>{const [qty,val]=r.querySelectorAll('input');const value=r.querySelector('select').value,amount={qty:Number(qty.value),unitCents:Math.round(Number(val.value)*100)};if(value.startsWith('cat:')){const [,partId,rev]=value.split(':');return {code:'catalog_part',partId,partRevision:Number(rev),...amount}}return {code:value,...amount}});void action('quote',{items})};root.append(f);
  }
  if(q?.status==='awaiting'&&!o){
   const a=e('div');a.className='auto-actions';a.append(button('Simular aceite do cliente',()=>{if(confirm('Registrar apenas um aceite fictício, sem contato com cliente real?'))void action('approve')}),button('Simular recusa',()=>{if(confirm('Registrar recusa fictícia?'))void action('reject')},true));root.append(e('p','A decisão pode ser simulada pelo Master ou registrada por um link privado de teste, sem envio real.'),a);
   if(links!==null){
    const active=links.find(g=>g.intakeId===current&&g.revision===latest(current)?.revision&&g.status==='active');
    const section=e('section');section.className='auto-private-link';section.append(e('h3','Link privado de aprovação'),e('p','Válido por 30 minutos, para uma única revisão. O teste não exige login nem identifica cliente real.'));
    if(active){
     section.append(e('p','Link ativo até '+new Date(active.expiresAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})),button('Revogar link',()=>{if(confirm('Revogar este link de teste?'))void submitLink('quote-link-revoke',{id:active.id,unitId:u.id},()=>{generated=null;paint()})},true));
     if(generated?.id===active.id){
      const linkStatus=e('p','Link pronto para copiar ou abrir no teste.');linkStatus.setAttribute('role','status');
      section.append(button('Copiar link privado',async()=>{try{await navigator.clipboard.writeText(generated.url);linkStatus.textContent='Link copiado.'}catch{linkStatus.textContent='Não foi possível copiar. Abra o link de teste ou revogue e gere novamente.'}},true),button('Abrir link privado',()=>window.open(generated.url,'_blank','noopener,noreferrer'),true),linkStatus);
     }else section.append(e('p','Por segurança, o endereço não é recuperado após fechar ou atualizar a página. Revogue e gere outro se necessário.'));
    }else{
     section.append(button('Gerar link privado de teste',async()=>{const intakeId=current,v=latest(intakeId),unitId=u.id;if(!canWrite())return;const token=hex(crypto.getRandomValues(new Uint8Array(32))),tokenHash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))),id=crypto.randomUUID();if(current!==intakeId||getUnit()?.id!==unitId||!canWrite())return;void submitLink('quote-link-issue',{id,unitId,intakeId,revision:v.revision,tokenHash},()=>{generated={id,url:new URL('./orcamento/#chave='+token,location.href).href};paint()})}));
    }
    root.append(section)
   }
  }
  if(q?.status==='approved'&&!o)root.append(button('Abrir ordem de serviço',()=>void action('open')));
  if(o){root.append(e('h3',o.code+' · '+O[o.status]));if(o.status!=='canceled'&&q.items.some(x=>x.code==='catalog_part'))root.append(e('p','Materiais vinculados ao orçamento. Nenhuma peça foi reservada ou baixada no Commerce pelo AnnA Auto. Importe o rascunho na aba Oficina do Commerce PDV local (v0.2.54), após habilitação fictícia pelo administrador.'),button('Exportar materiais da OS (rascunho)',()=>void getHandoff(current,'materialDraft'),true));if(['ready','delivered'].includes(o.status))root.append(button('Exportar rascunho de recebimento',()=>void getHandoff(current,'financialDraft'),true),button('Exportar prévia para Commerce',()=>void getHandoff(current,'orderDraft'),true),button('Conferência com unidade do Portal',()=>void getHandoff(current,'scopedOrderDraft'),true),e('p','Para receber no Commerce, importe o rascunho financeiro e confira os materiais já consumidos. Exportar não registra pagamento. Operação fictícia, não fiscal.'));if(o.status==='waiting'){const box=select(Array.from({length:u.boxes},(_,i)=>[String(i+1),'Box '+(i+1)]));root.append(label('Box de execução',box),button('Iniciar execução',()=>void action('start',{box:Number(box.value)})))}
   if(o.status==='working'){const tasks=e('ul');tasks.className='auto-task-list';q.items.forEach((i,n)=>{const li=e('li');li.append(e('span',catalogTitle(i)+' × '+i.qty+(o.done[n]?' — concluído':' — pendente')));if(!o.done[n]){const m=new Map();for(const x of teamData?.labor||[])m.set(x.assignmentId,x);const assigned=[...m.values()].find(x=>x.intakeId===current&&x.itemIndex===n&&['assigned','working','paused'].includes(x.status));if(assigned)li.append(e('small','Mão de obra pendente · '+assigned.snapshot.professionalLabel));else if(teamData===null)li.append(e('small','Equipe indisponível; atualize antes de concluir.'));const b=button('Concluir item '+(n+1),()=>void action('task',{index:n}),true);b.dataset.requiresComplete=String(!!assigned||teamData===null);li.append(b)}tasks.append(li)});root.append(e('p','Box '+o.box),tasks);const b=button('Registrar conferência e liberar retirada',()=>{if(confirm('Confirmar conferência administrativa fictícia?'))void action('review')});b.dataset.requiresComplete=String(!o.done.every(Boolean)||unresolved||supplements===null);root.append(b)}
   if(o.status==='ready'){if(required&&!delivery)root.append(e('p','Registre a vistoria de entrega antes de confirmar a retirada.'),button('Abrir vistoria de entrega',()=>openInspection(current),true));else root.append(button('Confirmar entrega',()=>{if(confirm('Registrar entrega fictícia sem pagamento?'))void action('deliver')}));}
  }
  if(o){
   const details=e('details');details.className='auto-private-link';details.append(e('summary','Exceções e correções da OS'));
   const m=new Map();for(const x of teamData?.labor||[])m.set(x.assignmentId,x);const labor=[...m.values()].filter(x=>x.intakeId===current),hasLabor=labor.some(x=>['assigned','working','paused','completed'].includes(x.status)),hasExtras=extras.some(x=>['pending','unavailable','approve','completed'].includes(x.status));
   const available=[];
   if(['waiting','working'].includes(o.status)&&o.done.every(x=>!x)&&!hasLabor&&!hasExtras&&teamData!==null&&supplements!==null)available.push(['cancel_os','Cancelar OS']);
   if(['canceled','ready'].includes(o.status)&&!delivery&&inspections!==null&&(latest(current)?.revision||0)<=45)available.push(['reopen_os','Reabrir OS']);
   if(o.status==='working'&&o.done.some(Boolean)&&(latest(current)?.revision||0)<=46)available.push(['correct_task','Corrigir item concluído']);
   if(o.status==='delivered')details.append(e('p','A entrega foi registrada. Use Pós-venda para retornos, e o Commerce para conciliação/estorno, sem reabrir a mesma cobrança.'));
   else if(!available.length)details.append(e('p','Nenhuma exceção segura nesta etapa. Confira mão de obra, adicionais e vistoria; após execução parcial, trate a ocorrência com o responsável e o caixa sem apagar registros.'));
   else{
    details.append(e('p','As operações preservam o orçamento, código e histórico. Não movimentam o caixa nem o estoque. Cancele somente antes de concluir serviços; reabra a OS antes da entrega e da vistoria final.'));
    const form=e('form'),fields=e('div');fields.className='auto-fields';
    const kind=select(available),reason=select(Object.entries(reasons)),item=select(q.items.flatMap((item,n)=>o.done[n]?[[String(n),('Item '+(n+1)+' · '+catalogTitle(item))]]:[])),itemLabel=label('Item a corrigir',item);
    fields.append(label('Operação excepcional',kind),label('Motivo',reason),itemLabel);form.append(fields);
    const checked=e('input');checked.type='checkbox';checked.required=true;const ack=label('Conferi o Commerce: não há recebimento/fiscal confirmado; descartei rascunho anterior e, se cancelar, liberei a reserva pendente manualmente.',checked);ack.className='inline';
    const save=e('button','Registrar exceção');save.type='submit';form.append(ack,save);
    const update=()=>{itemLabel.hidden=!(kind.value==='correct_task'||(kind.value==='reopen_os'&&o.status==='ready'));item.required=!itemLabel.hidden};kind.onchange=update;update();
    form.onsubmit=ev=>{ev.preventDefault();if(!canWrite()||!checked.checked||!confirm('Registrar a ocorrência fictícia, preservando todo o histórico?'))return;const a=kind.value,extra={reason:reason.value,commerceChecked:true};if(a!=='cancel_os')extra.index=itemLabel.hidden?null:Number(item.value);void action(a,extra)};
    details.append(form)
   }
   if(o.status==='canceled')details.append(e('p','OS cancelada: nenhum rascunho de recebimento ou materiais disponível. O orçamento original permanece somente no histórico.'));
   root.append(details);
  }
  if(o&&supplements!==null){
   const section=e('section');section.className='auto-private-link';section.append(e('h3','Serviços adicionais'),e('p','O orçamento original permanece inalterado. Somente serviços aprovados e concluídos entram nos valores finais. Limite do piloto: oito itens no total.'));
   const labels={pending:'Aguardando cliente',unavailable:'Link expirado ou indisponível',approve:'Aprovado — execução pendente',reject:'Recusado',cancel:'Cancelado',completed:'Concluído'};
   for(const g of extras){const row=e('article');row.className='auto-row';row.append(e('strong',L[g.code]+' · '+g.qty+' × '+money(g.unitCents)),e('small',labels[g.status]||'Não confirmado'));
    if(['pending','unavailable'].includes(g.status)){row.append(button('Cancelar proposta adicional',()=>{if(confirm('Cancelar a proposta sem alterar o orçamento original?'))void submitLink('supplement-action',{id:g.id,unitId:u.id,action:'cancel'},()=>{supplementGenerated=null;paint()})},true));
      if(g.status==='pending'&&supplementGenerated?.id===g.id){const info=e('p','Link privado de 30 minutos.');info.setAttribute('role','status');row.append(button('Copiar link do adicional',async()=>{try{await navigator.clipboard.writeText(supplementGenerated.url);info.textContent='Link do adicional copiado.'}catch{info.textContent='Abra o link de teste ou cancele e gere outro.'}},true),button('Abrir link do adicional',()=>window.open(supplementGenerated.url,'_blank','noopener,noreferrer'),true),info)}
     }else if(g.status==='approve')row.append(button('Concluir serviço adicional',()=>{if(confirm('Confirmar execução do adicional aprovado?'))void submitLink('supplement-action',{id:g.id,unitId:u.id,action:'complete'},()=>paint())}));section.append(row);
   }
   const approved=extras.filter(x=>['approve','completed'].includes(x.status)).reduce((n,x)=>n+x.qty*x.unitCents,0);section.append(e('p','Original: '+money(q.totalCents)+' · Adicionais aprovados: '+money(approved)+' · Total aprovado: '+money(q.totalCents+approved)));
   if(unresolved)section.append(e('p','Resolva a proposta ou conclua o adicional aprovado antes de liberar a retirada.'));
   if(o.status==='working'&&!unresolved&&extras.length<8&&q.items.length+extras.filter(x=>x.status==='completed').length<8){const f=e('form');f.className='auto-quote-form';const code=select([['service','Mão de obra'],['evaluation','Avaliação']]),qty=e('input'),val=e('input');qty.type='number';qty.min=1;qty.max=100;qty.value=1;qty.required=true;val.type='number';val.min='0.01';val.max='10000';val.step='0.01';val.required=true;val.value='25.00';const fields=e('div');fields.className='auto-fields';fields.append(label('Serviço adicional',code),label('Quantidade',qty),label('Valor unitário (R$)',val));const b=e('button','Gerar proposta adicional');b.type='submit';f.append(fields,b);f.onsubmit=async ev=>{ev.preventDefault();if(!canWrite()||!confirm('Gerar link fictício somente para destinatário autorizado?'))return;const intakeId=current,unitId=u.id,revision=latest(current).revision,item={code:code.value,qty:Number(qty.value),unitCents:Math.round(Number(val.value)*100)},token=hex(crypto.getRandomValues(new Uint8Array(32))),tokenHash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))),id=crypto.randomUUID();if(current!==intakeId||getUnit()?.id!==unitId||!canWrite())return;void submitLink('supplement-propose',{id,unitId,intakeId,revision,...item,tokenHash,consent:true},()=>{supplementGenerated={id,url:new URL('./adicional/#chave='+token,location.href).href};paint()})};section.append(f)}
   root.append(section);
  }
  if(followups!==null){
   const section=e('section');section.className='auto-private-link';section.append(e('h3','Acompanhamento do veículo'),e('p','Link de teste sem login, válido por 72 horas. Exibe somente protocolo, situação e última atualização. Não envia mensagens.'));
   const active=followups.find(g=>g.intakeId===current&&g.status==='active');
   if(active){
    section.append(e('p','Disponível até '+new Date(active.expiresAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})),button('Revogar acompanhamento',()=>{if(confirm('Desativar o link de acompanhamento?'))void submitLink('followup-link-revoke',{id:active.id,unitId:u.id},()=>{followupGenerated=null;paint()})},true));
    if(followupGenerated?.id===active.id){const info=e('p','Link disponível. Compartilhe apenas com o destinatário autorizado.');info.setAttribute('role','status');section.append(button('Copiar acompanhamento',async()=>{try{await navigator.clipboard.writeText(followupGenerated.url);info.textContent='Acompanhamento copiado.'}catch{info.textContent='Não foi possível copiar. Abra o link ou gere outro.'}},true),button('Abrir acompanhamento',()=>window.open(followupGenerated.url,'_blank','noopener,noreferrer'),true),info)}
    else section.append(e('p','Por segurança, o endereço não pode ser recuperado. Revogue e gere outro se necessário.'));
   }else section.append(button('Gerar link de acompanhamento',async()=>{const intakeId=current,unitId=u.id;if(!canWrite()||!confirm('Confirmar compartilhamento exclusivamente fictício, com autorização do destinatário?'))return;const token=hex(crypto.getRandomValues(new Uint8Array(32))),tokenHash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))),id=crypto.randomUUID();if(current!==intakeId||getUnit()?.id!==unitId||!canWrite())return;void submitLink('followup-link-issue',{id,unitId,intakeId,tokenHash,consent:true},()=>{followupGenerated={id,url:new URL('./acompanhamento/#chave='+token,location.href).href};paint()})}));
   root.append(section);
  }
  const hist=e('details');hist.append(e('summary','Histórico de revisões e etapas'));for(const event of events.filter(x=>x.intakeId===current)){const line=e('p','Rev. '+event.revision+' · '+(Object.hasOwn(exceptionLabels,event.action)?exceptionLabels[event.action]+' · '+(reasons[event.snapshot.lastException?.reason]||'Motivo registrado')+(Number.isInteger(event.snapshot.lastException?.index)?' · Item '+(event.snapshot.lastException.index+1):''):event.action==='quote'?'Orçamento nº '+event.snapshot.quote.number+' · '+money(event.snapshot.quote.totalCents):(['approve','reject'].includes(event.action)&&event.snapshot.quote.decision==='private_link_pilot'?quoteLabel(event.snapshot.quote):({approve:'Aceite simulado',reject:'Recusa simulada',open:'OS aberta',start:'Execução iniciada',task:'Item concluído',review:'Conferência administrativa',deliver:'Entrega registrada'}[event.action])))+' · '+new Date(event.createdAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}));hist.append(line)}root.append(hist);
  controls()
 }
 function controls(){for(const x of root.querySelectorAll('button,input,select'))x.disabled=!canWrite()||x.dataset.requiresComplete==='true';choice.disabled=!state?.intakes?.length}
 choice.onchange=()=>{current=choice.value;paint()};
 return {render,controls,clear,select:id=>{if((state?.intakes||[]).some(x=>x.id===id)){current=id;choice.value=id;paint()}}};
}
